"use strict";

const { canonicalJson, serializedBytes } = require("./controlEvidenceSession");
const { sha256 } = require("./controlSourceProcessing");
const {
  validatePortableEvidenceSet,
  summarizePortableEvidenceSetRestoreContext,
} = require("./controlPortableEvidenceSet");

const PORTABLE_SET_AUDIT_SCHEMA = "control-atlas-evidence-set-recovery-audit";
const PORTABLE_SET_AUDIT_VERSION = 1;
const MAX_AUDIT_BYTES = 512 * 1024;
const OUTCOMES = new Set(["skipped", "refused", "failed", "restored-complete", "restored-degraded"]);

class PortableEvidenceSetAuditError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "PortableEvidenceSetAuditError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new PortableEvidenceSetAuditError(code, message, details); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsigned(value) { const copy = clone(value); delete copy.integrity; return copy; }
function auditHash(value) { return sha256(canonicalJson(unsigned(value))); }
function pickRow(row) {
  return {
    manifestSha256: row.manifestSha256, bundleSha256: row.bundleSha256, shortHash: row.shortHash,
    title: row.title, producer: row.producer, pageRoute: row.pageRoute, createdAt: row.createdAt,
    recoveryStatus: row.recoveryStatus, attachmentCount: row.attachmentCount, attachmentBytes: row.attachmentBytes,
    recomputeReportIncluded: Boolean(row.recomputeReportIncluded), action: row.action, status: row.status,
    message: row.message,
  };
}
function normalizeResult(result, attempt = 1) {
  const outcome = result.outcome || (result.resultLabel === "恢复失败" ? "failed" : result.action === "skip" ? "skipped" : result.action === "refuse" ? "refused" : result.recoveryStatus === "complete" ? "restored-complete" : "restored-degraded");
  const retryable = result.retryable === true || outcome === "failed";
  return {
    manifestSha256: result.manifestSha256, bundleSha256: result.bundleSha256, title: result.title,
    action: result.action, status: result.status, outcome, retryable,
    resultLabel: result.resultLabel || "未记录", message: result.message || "", attempt: Number(result.attempt) || attempt,
  };
}

function buildPortableEvidenceSetRecoveryAudit({ set, preflightPlan, results = [], beforeContext = null, afterContext = null, attempt = 1 } = {}, now = Date.now()) {
  const setValidation = validatePortableEvidenceSet(set, { now });
  if (!setValidation.valid) fail(setValidation.errors[0].code || "EVIDENCE_AUDIT_SET_INVALID", "审计报告引用的批量集无效", setValidation.errors);
  if (!preflightPlan || preflightPlan.setSha256 !== set.integrity.setSha256 || !/^[a-f0-9]{64}$/.test(String(preflightPlan.planSha256 || ""))) fail("EVIDENCE_AUDIT_PLAN_MISMATCH", "审计报告的预演计划与批量集不匹配");
  if (!Number.isInteger(Number(attempt)) || Number(attempt) < 1 || Number(attempt) > 99) fail("EVIDENCE_AUDIT_ATTEMPT_INVALID", "审计报告 attempt 必须是 1–99 的整数");
  const normalizedResults = (Array.isArray(results) ? results : []).map((item) => normalizeResult(item, Number(attempt)));
  const before = beforeContext ? summarizePortableEvidenceSetRestoreContext(beforeContext) : null;
  const after = afterContext ? summarizePortableEvidenceSetRestoreContext(afterContext) : null;
  const audit = {
    schema: { name: PORTABLE_SET_AUDIT_SCHEMA, version: PORTABLE_SET_AUDIT_VERSION, createdAt: new Date(now).toISOString() },
    set: { setSha256: set.integrity.setSha256, bundleCount: set.bundles.length, lineage: set.lineage || null },
    attempt: Number(attempt),
    preflight: {
      planSha256: preflightPlan.planSha256, state: preflightPlan.state, summary: clone(preflightPlan.summary),
      projected: clone(preflightPlan.projected), contextFingerprint: preflightPlan.contextFingerprint || (before && before.stateFingerprint) || null,
      rows: preflightPlan.rows.map(pickRow),
    },
    results: normalizedResults,
    state: { before, after },
    boundary: "本报告只记录批量恢复预演、用户确认后的逐项结果、失败原因与本地状态摘要；不嵌入证据包，不自动重试，不覆盖或回滚已有记录。",
  };
  audit.integrity = { algorithm: "SHA-256", canonicalization: "control-atlas-json-c14n-v1", auditSha256: auditHash(audit) };
  if (serializedBytes(audit) > MAX_AUDIT_BYTES) fail("EVIDENCE_AUDIT_SIZE_LIMIT", "批量恢复审计报告超过 512 KiB");
  return audit;
}

function validatePortableEvidenceSetRecoveryAudit(input, options = {}) {
  const errors = []; const add = (code, message) => errors.push({ code, message }); let audit = input;
  try {
    if (serializedBytes(input) > MAX_AUDIT_BYTES) return { valid: false, errors: [{ code: "EVIDENCE_AUDIT_SIZE_LIMIT", message: "批量恢复审计报告超过 512 KiB" }] };
    if (typeof input === "string") audit = JSON.parse(input);
  } catch (error) { return { valid: false, errors: [{ code: "EVIDENCE_AUDIT_JSON_INVALID", message: "批量恢复审计报告 JSON 已损坏" }] }; }
  if (!audit || typeof audit !== "object" || Array.isArray(audit)) return { valid: false, errors: [{ code: "EVIDENCE_AUDIT_STRUCTURE_INVALID", message: "批量恢复审计报告不是 JSON 对象" }] };
  const schema = audit.schema || {};
  if (schema.name !== PORTABLE_SET_AUDIT_SCHEMA) add("EVIDENCE_AUDIT_SCHEMA_UNKNOWN", "批量恢复审计报告 schema 不受支持");
  else if (Number(schema.version) > PORTABLE_SET_AUDIT_VERSION) add("EVIDENCE_AUDIT_VERSION_NEWER", "批量恢复审计报告版本高于当前支持版本");
  else if (Number(schema.version) !== PORTABLE_SET_AUDIT_VERSION) add("EVIDENCE_AUDIT_VERSION_UNSUPPORTED", "批量恢复审计报告版本不受支持");
  try {
    if (!audit.integrity || audit.integrity.algorithm !== "SHA-256" || audit.integrity.canonicalization !== "control-atlas-json-c14n-v1" || audit.integrity.auditSha256 !== auditHash(audit)) add("EVIDENCE_AUDIT_INTEGRITY_MISMATCH", "审计报告内容与整体摘要不一致");
  } catch (error) { add("EVIDENCE_AUDIT_STRUCTURE_INVALID", "审计报告无法规范化"); }
  if (!audit.set || !/^[a-f0-9]{64}$/.test(String(audit.set.setSha256 || ""))) add("EVIDENCE_AUDIT_SET_REFERENCE_INVALID", "审计报告缺少有效批量集 SHA-256");
  if (!audit.preflight || !/^[a-f0-9]{64}$/.test(String(audit.preflight.planSha256 || ""))) add("EVIDENCE_AUDIT_PREFLIGHT_INVALID", "审计报告缺少有效预演计划摘要");
  if (!Number.isInteger(Number(audit.attempt)) || Number(audit.attempt) < 1) add("EVIDENCE_AUDIT_ATTEMPT_INVALID", "审计报告 attempt 无效");
  const rows = audit.preflight && Array.isArray(audit.preflight.rows) ? audit.preflight.rows : [];
  const rowHashes = new Set(); const rowBundleHashes = new Set();
  rows.forEach((row) => {
    if (!row || !/^[a-f0-9]{64}$/.test(String(row.manifestSha256 || "")) || !/^[a-f0-9]{64}$/.test(String(row.bundleSha256 || ""))) add("EVIDENCE_AUDIT_ROW_REFERENCE_INVALID", "审计报告预演行缺少 manifest/bundle SHA-256");
    if (rowHashes.has(row.manifestSha256) || rowBundleHashes.has(row.bundleSha256)) add("EVIDENCE_AUDIT_ROW_DUPLICATE", "审计报告预演行存在重复引用");
    rowHashes.add(row.manifestSha256); rowBundleHashes.add(row.bundleSha256);
  });
  const expectedTotal = audit.preflight && audit.preflight.summary && Number(audit.preflight.summary.total);
  if (Number.isFinite(expectedTotal) && expectedTotal !== rows.length) add("EVIDENCE_AUDIT_ROW_COUNT_MISMATCH", "审计报告预演行数与摘要不一致");
  const results = Array.isArray(audit.results) ? audit.results : [];
  const resultHashes = new Set();
  results.forEach((result) => {
    if (!rowHashes.has(result.manifestSha256) || !rowBundleHashes.has(result.bundleSha256)) add("EVIDENCE_AUDIT_RESULT_ORPHAN", "审计报告结果引用了不在预演中的条目");
    if (resultHashes.has(result.manifestSha256)) add("EVIDENCE_AUDIT_RESULT_DUPLICATE", "审计报告逐项结果存在重复条目");
    resultHashes.add(result.manifestSha256);
    if (!OUTCOMES.has(result.outcome)) add("EVIDENCE_AUDIT_OUTCOME_INVALID", "审计结果 outcome 不受支持：" + result.outcome);
    if (result.retryable === true && !(result.outcome === "failed" && result.action === "restore")) add("EVIDENCE_AUDIT_RETRY_SCOPE_INVALID", "只有实际恢复失败的 restore 条目可以标记为可重试");
  });
  ["before", "after"].forEach((key) => {
    const state = audit.state && audit.state[key];
    if (state != null && !/^[a-f0-9]{64}$/.test(String(state.stateFingerprint || ""))) add("EVIDENCE_AUDIT_STATE_INVALID", key + " 本地状态摘要缺少指纹");
  });
  if (audit.set && audit.set.lineage != null && (!audit.set.lineage || audit.set.lineage.kind !== "failed-retry" || !/^[a-f0-9]{64}$/.test(String(audit.set.lineage.retryOfSetSha256 || "")))) add("EVIDENCE_AUDIT_LINEAGE_INVALID", "审计报告 lineage 无效");
  return { valid: errors.length === 0, errors, audit };
}

function parsePortableEvidenceSetRecoveryAudit(serialized, options = {}) {
  const validation = validatePortableEvidenceSetRecoveryAudit(serialized, options);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return validation;
}

function serializePortableEvidenceSetRecoveryAudit(audit) {
  const validation = validatePortableEvidenceSetRecoveryAudit(audit);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return JSON.stringify(audit, null, 2) + "\n";
}

module.exports = {
  MAX_AUDIT_BYTES,
  PORTABLE_SET_AUDIT_SCHEMA,
  PORTABLE_SET_AUDIT_VERSION,
  PortableEvidenceSetAuditError,
  auditHash,
  buildPortableEvidenceSetRecoveryAudit,
  parsePortableEvidenceSetRecoveryAudit,
  serializePortableEvidenceSetRecoveryAudit,
  validatePortableEvidenceSetRecoveryAudit,
};


