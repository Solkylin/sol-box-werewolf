"use strict";

const { canonicalJson, serializedBytes } = require("./controlEvidenceSession");
const { sha256 } = require("./controlSourceProcessing");
const { validatePortableEvidenceSetRecoveryAudit } = require("./controlPortableEvidenceSetAudit");

const PORTABLE_SET_AUDIT_LINEAGE_SCHEMA = "control-atlas-evidence-set-recovery-lineage";
const PORTABLE_SET_AUDIT_LINEAGE_VERSION = 1;
const MAX_LINEAGE_GROUPS = 8;
const MAX_LINEAGE_REPORTS = 32;
const MAX_LINEAGE_INDEX_BYTES = 256 * 1024;
const OUTCOMES = ["skipped", "refused", "failed", "restored-complete", "restored-degraded"];

class PortableEvidenceSetAuditLineageError extends Error {
  constructor(code, message) { super(message); this.name = "PortableEvidenceSetAuditLineageError"; this.code = code; }
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsigned(value) { const copy = clone(value); delete copy.integrity; return copy; }
function lineageHash(value) { return sha256(canonicalJson(unsigned(value))); }
function createdAtMs(audit) {
  const time = Date.parse(audit && audit.schema && audit.schema.createdAt || "");
  return Number.isFinite(time) ? time : 0;
}
function compareAudit(left, right) {
  return createdAtMs(right) - createdAtMs(left) || String(right.integrity.auditSha256).localeCompare(String(left.integrity.auditSha256));
}
function emptyOutcomeCounts() { return Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])); }
function reportOutcomeCounts(audit) {
  const counts = emptyOutcomeCounts();
  (Array.isArray(audit.results) ? audit.results : []).forEach((result) => { if (Object.prototype.hasOwnProperty.call(counts, result.outcome)) counts[result.outcome] += 1; });
  return counts;
}
function reportSummary(audit) {
  const outcomes = reportOutcomeCounts(audit);
  return {
    auditSha256: audit.integrity.auditSha256,
    setSha256: audit.set.setSha256,
    createdAt: audit.schema.createdAt,
    attempt: audit.attempt,
    lineage: audit.set.lineage ? "failed-retry" : "original",
    outcomeCounts: outcomes,
    retryableFailures: (Array.isArray(audit.results) ? audit.results : []).filter((result) => result.outcome === "failed" && result.retryable === true).length,
  };
}
function parentSetSha256(audit) {
  return audit && audit.set && audit.set.lineage && audit.set.lineage.kind === "failed-retry" ? audit.set.lineage.retryOfSetSha256 : null;
}
function resolveRoot(audit, bySetSha256) {
  let current = audit; let hops = 0; const visited = new Set();
  while (true) {
    const setSha256 = current.set.setSha256;
    if (visited.has(setSha256)) return { rootSetSha256: setSha256, status: "cycle", parentSetSha256: parentSetSha256(current) };
    visited.add(setSha256);
    const parent = parentSetSha256(current);
    if (!parent) return { rootSetSha256: setSha256, status: hops ? "resolved-retry" : "original", parentSetSha256: null };
    if (!bySetSha256.has(parent)) return { rootSetSha256: setSha256, status: "unresolved-parent", parentSetSha256: parent };
    current = bySetSha256.get(parent); hops += 1;
    if (hops > MAX_LINEAGE_REPORTS) return { rootSetSha256: setSha256, status: "cycle", parentSetSha256: parent };
  }
}
function lineageStatus(statuses) {
  if (statuses.has("cycle")) return "cycle";
  if (statuses.has("unresolved-parent")) return "unresolved-parent";
  if (statuses.has("resolved-retry")) return "resolved-retry";
  return "original";
}

function buildPortableEvidenceSetAuditLineageIndex(audits = [], { now = Date.now(), maxGroups = MAX_LINEAGE_GROUPS } = {}) {
  const rejections = []; const accepted = []; const seenAudits = new Set(); const source = Array.isArray(audits) ? audits : [];
  if (source.length > MAX_LINEAGE_REPORTS) rejections.push({ index: MAX_LINEAGE_REPORTS, errors: [{ code: "EVIDENCE_LINEAGE_INPUT_LIMIT", message: "恢复审计 lineage 输入超过 32 份，超出部分未参与汇总" }] });
  source.slice(0, MAX_LINEAGE_REPORTS).forEach((audit, index) => {
    const validation = validatePortableEvidenceSetRecoveryAudit(audit, { now });
    if (!validation.valid) { rejections.push({ index, errors: validation.errors }); return; }
    const auditSha256 = audit.integrity.auditSha256;
    if (seenAudits.has(auditSha256)) { rejections.push({ index, errors: [{ code: "EVIDENCE_LINEAGE_AUDIT_DUPLICATE", message: "重复恢复审计报告已忽略" }] }); return; }
    seenAudits.add(auditSha256); accepted.push(audit);
  });
  accepted.sort(compareAudit);
  const bySetSha256 = new Map();
  accepted.forEach((audit) => { if (!bySetSha256.has(audit.set.setSha256)) bySetSha256.set(audit.set.setSha256, audit); });
  const groupsByRoot = new Map();
  accepted.forEach((audit) => {
    const resolution = resolveRoot(audit, bySetSha256);
    if (!groupsByRoot.has(resolution.rootSetSha256)) groupsByRoot.set(resolution.rootSetSha256, { rootSetSha256: resolution.rootSetSha256, reports: [], outcomeCounts: emptyOutcomeCounts(), retryableFailures: 0, statuses: new Set() });
    const group = groupsByRoot.get(resolution.rootSetSha256); const summary = reportSummary(audit);
    summary.lineageStatus = resolution.status; summary.parentSetSha256 = resolution.parentSetSha256;
    group.reports.push(summary); group.statuses.add(resolution.status); group.retryableFailures += summary.retryableFailures;
    OUTCOMES.forEach((outcome) => { group.outcomeCounts[outcome] += summary.outcomeCounts[outcome]; });
  });
  const groups = [...groupsByRoot.values()].sort((left, right) => {
    const leftTime = left.reports.length ? Date.parse(left.reports[0].createdAt) || 0 : 0;
    const rightTime = right.reports.length ? Date.parse(right.reports[0].createdAt) || 0 : 0;
    return rightTime - leftTime || left.rootSetSha256.localeCompare(right.rootSetSha256);
  }).slice(0, Math.max(1, Math.min(MAX_LINEAGE_GROUPS, Number(maxGroups) || MAX_LINEAGE_GROUPS))).map((group) => {
    group.reports.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.auditSha256.localeCompare(left.auditSha256));
    return {
      rootSetSha256: group.rootSetSha256,
      reportCount: group.reports.length,
      latestCreatedAt: group.reports[0] ? group.reports[0].createdAt : null,
      latestAuditSha256: group.reports[0] ? group.reports[0].auditSha256 : null,
      lineageStatus: lineageStatus(group.statuses),
      outcomeCounts: group.outcomeCounts,
      retryableFailures: group.retryableFailures,
      reports: group.reports,
    };
  });
  const index = {
    schema: { name: PORTABLE_SET_AUDIT_LINEAGE_SCHEMA, version: PORTABLE_SET_AUDIT_LINEAGE_VERSION, createdAt: new Date(now).toISOString() },
    groups,
    rejections,
    boundary: "本索引只对已验证恢复审计报告做确定性 lineage 分组和结果计数，不修改报告、不推断恢复成功、不触发恢复或清理。",
  };
  index.integrity = { algorithm: "SHA-256", canonicalization: "control-atlas-json-c14n-v1", lineageSha256: lineageHash(index) };
  if (serializedBytes(index) > MAX_LINEAGE_INDEX_BYTES) throw new PortableEvidenceSetAuditLineageError("EVIDENCE_LINEAGE_SIZE_LIMIT", "恢复审计 lineage 索引超过 256 KiB");
  return { index, rejections };
}

function validatePortableEvidenceSetAuditLineageIndex(index) {
  const errors = [];
  if (!index || typeof index !== "object" || Array.isArray(index)) errors.push({ code: "EVIDENCE_LINEAGE_STRUCTURE_INVALID", message: "lineage 索引不是 JSON 对象" });
  else {
    if (!index.schema || index.schema.name !== PORTABLE_SET_AUDIT_LINEAGE_SCHEMA || Number(index.schema.version) !== PORTABLE_SET_AUDIT_LINEAGE_VERSION) errors.push({ code: "EVIDENCE_LINEAGE_SCHEMA_INVALID", message: "lineage 索引 schema/version 不受支持" });
    try { if (!index.integrity || index.integrity.lineageSha256 !== lineageHash(index)) errors.push({ code: "EVIDENCE_LINEAGE_INTEGRITY_MISMATCH", message: "lineage 索引整体摘要不一致" }); } catch (error) { errors.push({ code: "EVIDENCE_LINEAGE_STRUCTURE_INVALID", message: "lineage 索引无法规范化" }); }
    if (!Array.isArray(index.groups) || index.groups.length > MAX_LINEAGE_GROUPS) errors.push({ code: "EVIDENCE_LINEAGE_GROUP_LIMIT", message: "lineage 索引分组超限" });
  }
  return { valid: errors.length === 0, errors, index };
}

module.exports = {
  MAX_LINEAGE_GROUPS,
  MAX_LINEAGE_INDEX_BYTES,
  PORTABLE_SET_AUDIT_LINEAGE_SCHEMA,
  PORTABLE_SET_AUDIT_LINEAGE_VERSION,
  PortableEvidenceSetAuditLineageError,
  buildPortableEvidenceSetAuditLineageIndex,
  validatePortableEvidenceSetAuditLineageIndex,
};


