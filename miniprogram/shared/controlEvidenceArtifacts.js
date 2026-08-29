"use strict";

const { canonicalJson, validateEvidenceSession } = require("./controlEvidenceSession");
const { bytesOf, sha256 } = require("./controlSourceProcessing");

const ATTACHMENT_ARCHIVE_SCHEMA = "control-atlas-evidence-attachment-archive-v1";
const RECOMPUTE_REPORT_SCHEMA = "control-atlas-evidence-recompute-report-v1";
const MAX_PAIRED_ATTACHMENTS = 8;
const MAX_PAIRED_BYTES = 4 * 1024 * 1024;
const MAX_RECOMPUTE_DIFFS = 64;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

class EvidenceArtifactError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "EvidenceArtifactError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new EvidenceArtifactError(code, message, details); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function safeName(value) {
  const name = String(value || "").trim();
  return Boolean(name) && name.length <= 160 && !name.includes("/") && !name.includes("\\") && !name.includes("..") && !/[\u0000-\u001f]/.test(name);
}
function unsigned(value) { const copy = clone(value); delete copy.integrity; delete copy.contents; return copy; }
function integrityOf(value) { return sha256(canonicalJson(unsigned(value))); }
function manifestValidation(manifest, now) {
  const validation = validateEvidenceSession(manifest, { now });
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return validation;
}
function fileBytes(file) { return bytesOf(file && (file.bytes == null ? file.data : file.bytes)); }

function pairEvidenceAttachments(manifest, files = [], now = Date.now()) {
  manifestValidation(manifest, now);
  if (!Array.isArray(files)) fail("EVIDENCE_ATTACHMENT_SELECTION_INVALID", "附件选择结果无效");
  if (files.length > MAX_PAIRED_ATTACHMENTS || manifest.attachments.length > MAX_PAIRED_ATTACHMENTS) fail("EVIDENCE_ATTACHMENT_PAIR_LIMIT", `单次最多配对 ${MAX_PAIRED_ATTACHMENTS} 个附件`);
  const registeredNames = new Set();
  const registered = new Map();
  manifest.attachments.forEach((item) => {
    if (!safeName(item.name)) fail("EVIDENCE_ATTACHMENT_PATH_UNSAFE", `附件名 ${item.name || "<empty>"} 不安全`);
    if (registeredNames.has(item.name)) fail("EVIDENCE_ATTACHMENT_NAME_DUPLICATE", `manifest 中附件名重复：${item.name}`);
    registeredNames.add(item.name); registered.set(item.name, item);
  });
  const selectedNames = new Set(); const entries = []; const contents = {}; let totalBytes = 0;
  files.forEach((file) => {
    const name = String(file && file.name || "").trim();
    if (!safeName(name)) fail("EVIDENCE_ATTACHMENT_PATH_UNSAFE", `所选附件名 ${name || "<empty>"} 不安全`);
    if (selectedNames.has(name)) fail("EVIDENCE_ATTACHMENT_SELECTION_DUPLICATE", `重复选择附件：${name}`);
    selectedNames.add(name);
    const expected = registered.get(name);
    if (!expected) fail("EVIDENCE_ATTACHMENT_UNEXPECTED", `附件 ${name} 未登记在当前 manifest`);
    const bytes = fileBytes(file); totalBytes += bytes.length;
    if (totalBytes > MAX_PAIRED_BYTES) fail("EVIDENCE_ATTACHMENT_PAIR_LIMIT", "本次配对附件总量超过 4 MiB");
    const actualHash = sha256(bytes);
    if (bytes.length !== expected.byteLength || actualHash !== expected.sha256) fail("EVIDENCE_ATTACHMENT_MISMATCH", `附件 ${name} 的字节数或 SHA-256 不匹配`, [{ id: expected.id, expectedBytes: expected.byteLength, actualBytes: bytes.length, expectedSha256: expected.sha256, actualSha256: actualHash }]);
    entries.push({ id: expected.id, name: expected.name, mediaType: expected.mediaType, role: expected.role, byteLength: bytes.length, sha256: actualHash, required: expected.required === true, localPath: String(file.localPath || file.path || "") });
    contents[expected.id] = bytes;
  });
  entries.sort((left, right) => left.id.localeCompare(right.id));
  const pairedIds = new Set(entries.map((item) => item.id));
  const missingRequired = manifest.attachments.filter((item) => item.required && !pairedIds.has(item.id)).map((item) => item.id);
  if (missingRequired.length) fail("EVIDENCE_ATTACHMENT_MISSING", `缺少必需附件：${missingRequired.join("、")}`, missingRequired);
  const missingOptional = manifest.attachments.filter((item) => !item.required && !pairedIds.has(item.id)).map((item) => item.id);
  const archive = {
    schema: ATTACHMENT_ARCHIVE_SCHEMA,
    createdAt: new Date(now).toISOString(),
    manifestSha256: manifest.integrity.manifestSha256,
    status: missingOptional.length ? "degraded" : "complete",
    entries,
    missingOptional,
    totalBytes,
    boundary: "只归档经当前 manifest 字节数与 SHA-256 双重验收的附件；完整性不等于真实性、作者身份或数值内核已复算。",
  };
  archive.integrity = { algorithm: "SHA-256", archiveSha256: integrityOf(archive) };
  return { archive, contents };
}

function validateAttachmentArchive(archive, manifest, options = {}) {
  const errors = []; const add = (code, message) => errors.push({ code, message });
  if (!archive || archive.schema !== ATTACHMENT_ARCHIVE_SCHEMA) return { valid: false, errors: [{ code: "EVIDENCE_ARCHIVE_SCHEMA_UNKNOWN", message: "附件归档 schema 不受支持" }] };
  const manifestHash = manifest && manifest.integrity && manifest.integrity.manifestSha256;
  const manifestAttachments = manifest && Array.isArray(manifest.attachments) ? manifest.attachments : [];
  if (!manifestHash || archive.manifestSha256 !== manifestHash) add("EVIDENCE_ARCHIVE_IDENTITY_MISMATCH", "附件归档与当前 manifest 身份不一致");
  if (!Array.isArray(archive.entries) || archive.entries.length > MAX_PAIRED_ATTACHMENTS) add("EVIDENCE_ARCHIVE_ENTRY_INVALID", "附件归档条目不是数组或数量超限");
  const ids = new Set(); const names = new Set(); let totalBytes = 0;
  (Array.isArray(archive.entries) ? archive.entries : []).forEach((item) => {
    if (!item || ids.has(item.id) || names.has(item.name) || !safeName(item.name) || !HASH_PATTERN.test(item.sha256 || "") || !Number.isInteger(item.byteLength) || item.byteLength < 0) add("EVIDENCE_ARCHIVE_ENTRY_INVALID", "附件归档含重复或无效条目");
    ids.add(item && item.id); names.add(item && item.name); totalBytes += Number(item && item.byteLength) || 0;
    const expected = item && manifestAttachments.find((candidate) => candidate.id === item.id);
    if (!expected || expected.name !== item.name || expected.mediaType !== item.mediaType || expected.role !== item.role || expected.byteLength !== item.byteLength || expected.sha256 !== item.sha256 || (expected.required === true) !== (item.required === true)) add("EVIDENCE_ATTACHMENT_MISMATCH", `归档附件 ${item && item.id || "<unknown>"} 与 manifest 不一致`);
    if (item && options.contents && options.contents[item.id] != null) {
      const bytes = bytesOf(options.contents[item.id]);
      if (bytes.length !== item.byteLength || sha256(bytes) !== item.sha256) add("EVIDENCE_ATTACHMENT_MISMATCH", `归档附件 ${item.id} 的实际字节不一致`);
    }
  });
  if (totalBytes !== archive.totalBytes || totalBytes > MAX_PAIRED_BYTES) add("EVIDENCE_ARCHIVE_SIZE_INVALID", "附件归档总字节数无效或超限");
  const missingRequired = manifestAttachments.filter((item) => item.required && !ids.has(item.id));
  if (missingRequired.length) add("EVIDENCE_ATTACHMENT_MISSING", "附件归档缺少必需附件");
  const expectedMissingOptional = manifestAttachments.filter((item) => !item.required && !ids.has(item.id)).map((item) => item.id);
  if (!Array.isArray(archive.missingOptional) || canonicalJson(archive.missingOptional) !== canonicalJson(expectedMissingOptional)) add("EVIDENCE_ARCHIVE_STATUS_INVALID", "附件归档的可选缺失清单与实际内容不一致");
  const expectedStatus = expectedMissingOptional.length ? "degraded" : "complete";
  if (archive.status !== expectedStatus) add("EVIDENCE_ARCHIVE_STATUS_INVALID", "附件归档恢复状态与实际内容不一致");
  if (!archive.integrity || archive.integrity.algorithm !== "SHA-256" || archive.integrity.archiveSha256 !== integrityOf(archive)) add("EVIDENCE_ARCHIVE_INTEGRITY_MISMATCH", "附件归档元数据完整性不匹配");
  return { valid: errors.length === 0, errors };
}

function valuesEqual(left, right, absoluteTolerance, relativeTolerance) {
  if (typeof left === "number" && typeof right === "number") {
    if (!Number.isFinite(left) || !Number.isFinite(right)) return Object.is(left, right);
    return Math.abs(left - right) <= absoluteTolerance + relativeTolerance * Math.max(Math.abs(left), Math.abs(right));
  }
  return Object.is(left, right);
}
function collectDiffs(left, right, path, output, absoluteTolerance, relativeTolerance) {
  if (output.length >= MAX_RECOMPUTE_DIFFS) return;
  if (valuesEqual(left, right, absoluteTolerance, relativeTolerance)) return;
  if (Array.isArray(left) && Array.isArray(right)) {
    const length = Math.max(left.length, right.length);
    for (let index = 0; index < length && output.length < MAX_RECOMPUTE_DIFFS; index += 1) collectDiffs(left[index], right[index], `${path}[${index}]`, output, absoluteTolerance, relativeTolerance);
    return;
  }
  if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
    [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().forEach((key) => collectDiffs(left[key], right[key], `${path}.${key}`, output, absoluteTolerance, relativeTolerance));
    return;
  }
  output.push({ path, before: left === undefined ? "<missing>" : left, after: right === undefined ? "<missing>" : right });
}
function compareSection(id, label, left, right, absoluteTolerance, relativeTolerance) {
  const beforeSha256 = sha256(canonicalJson(left)); const afterSha256 = sha256(canonicalJson(right)); const diffs = [];
  if (beforeSha256 !== afterSha256) collectDiffs(left, right, "$", diffs, absoluteTolerance, relativeTolerance);
  return { id, label, status: diffs.length ? "different" : "equal", beforeSha256, afterSha256, differenceCount: diffs.length, differences: diffs };
}

function compareEvidenceRecompute(original, recomputed, options = {}, now = Date.now()) {
  manifestValidation(original, now); manifestValidation(recomputed, now);
  if (original.schema.name !== recomputed.schema.name || original.schema.version !== recomputed.schema.version || original.schema.producer !== recomputed.schema.producer || original.replay.pageRoute !== recomputed.replay.pageRoute) fail("EVIDENCE_RECOMPUTE_SCOPE_MISMATCH", "复算清单的契约、生产者或页面路由与原清单不一致");
  const absoluteTolerance = Number.isFinite(Number(options.absoluteTolerance)) ? Math.max(0, Number(options.absoluteTolerance)) : 1e-9;
  const relativeTolerance = Number.isFinite(Number(options.relativeTolerance)) ? Math.max(0, Number(options.relativeTolerance)) : 1e-9;
  const normalizeAttachments = (items) => [...items].map(({ id, name, mediaType, role, byteLength, sha256: hash, required }) => ({ id, name, mediaType, role, byteLength, sha256: hash, required })).sort((left, right) => left.id.localeCompare(right.id));
  const sections = [
    compareSection("inputs", "输入与列/单位映射", original.inputs, recomputed.inputs, absoluteTolerance, relativeTolerance),
    compareSection("model", "模型、假设与参数", original.model, recomputed.model, absoluteTolerance, relativeTolerance),
    compareSection("execution", "执行、种子与边界", original.execution, recomputed.execution, absoluteTolerance, relativeTolerance),
    compareSection("results", "结果、图表与拒绝原因", original.results, recomputed.results, absoluteTolerance, relativeTolerance),
    compareSection("attachments", "附件索引与摘要", normalizeAttachments(original.attachments), normalizeAttachments(recomputed.attachments), absoluteTolerance, relativeTolerance),
  ];
  const report = {
    schema: RECOMPUTE_REPORT_SCHEMA,
    createdAt: new Date(now).toISOString(),
    producer: original.schema.producer,
    pageRoute: original.replay.pageRoute,
    originalManifestSha256: original.integrity.manifestSha256,
    recomputedManifestSha256: recomputed.integrity.manifestSha256,
    tolerance: { absolute: absoluteTolerance, relative: relativeTolerance, policy: "|a-b| <= atol + rtol*max(|a|,|b|)；非数值字段严格相等" },
    conclusion: sections.every((item) => item.status === "equal") ? "matched" : "drifted",
    sections,
    boundary: "差异报告比较两个已验收 manifest；数值内核必须由原生产页面执行。相等不证明物理真实性、设备性能或未来版本兼容。",
  };
  report.integrity = { algorithm: "SHA-256", reportSha256: integrityOf(report) };
  return report;
}

function validateEvidenceRecomputeReport(report, manifests = {}) {
  const errors = []; const add = (code, message) => errors.push({ code, message });
  if (!report || report.schema !== RECOMPUTE_REPORT_SCHEMA) return { valid: false, errors: [{ code: "EVIDENCE_RECOMPUTE_REPORT_UNKNOWN", message: "复算差异报告 schema 不受支持" }] };
  if (!HASH_PATTERN.test(report.originalManifestSha256 || "") || !HASH_PATTERN.test(report.recomputedManifestSha256 || "")) add("EVIDENCE_RECOMPUTE_IDENTITY_INVALID", "复算差异报告缺少清单身份");
  if (!report.producer || !report.pageRoute || !report.tolerance || !Number.isFinite(report.tolerance.absolute) || report.tolerance.absolute < 0 || !Number.isFinite(report.tolerance.relative) || report.tolerance.relative < 0) add("EVIDENCE_RECOMPUTE_REPORT_INVALID", "复算差异报告缺少生产者、路由或有效容差");
  const expectedSections = ["inputs", "model", "execution", "results", "attachments"];
  const sections = Array.isArray(report.sections) ? report.sections : [];
  if (sections.length !== expectedSections.length) add("EVIDENCE_RECOMPUTE_REPORT_INVALID", "复算差异报告必须包含五个固定段落");
  sections.forEach((section, index) => {
    const differences = section && Array.isArray(section.differences) ? section.differences : [];
    const validDifferences = differences.every((item) => item && typeof item.path === "string" && item.path.startsWith("$"));
    if (!section || section.id !== expectedSections[index] || !/^(equal|different)$/.test(section.status || "") || !HASH_PATTERN.test(section.beforeSha256 || "") || !HASH_PATTERN.test(section.afterSha256 || "") || !Number.isInteger(section.differenceCount) || section.differenceCount !== differences.length || differences.length > MAX_RECOMPUTE_DIFFS || !validDifferences || (section.status === "equal" && differences.length !== 0) || (section.status === "different" && differences.length === 0)) add("EVIDENCE_RECOMPUTE_REPORT_INVALID", `复算差异报告第 ${index + 1} 段结构或状态不一致`);
  });
  const expectedConclusion = sections.length === expectedSections.length && sections.every((section) => section && section.status === "equal") ? "matched" : "drifted";
  if (!/^(matched|drifted)$/.test(report.conclusion || "") || report.conclusion !== expectedConclusion) add("EVIDENCE_RECOMPUTE_REPORT_INVALID", "复算差异报告结论与五段状态不一致");
  if (!report.integrity || report.integrity.algorithm !== "SHA-256" || report.integrity.reportSha256 !== integrityOf(report)) add("EVIDENCE_RECOMPUTE_INTEGRITY_MISMATCH", "复算差异报告完整性不匹配");
  if (manifests.original && manifests.original.integrity.manifestSha256 !== report.originalManifestSha256) add("EVIDENCE_RECOMPUTE_IDENTITY_MISMATCH", "原始清单身份与报告不一致");
  if (manifests.recomputed && manifests.recomputed.integrity.manifestSha256 !== report.recomputedManifestSha256) add("EVIDENCE_RECOMPUTE_IDENTITY_MISMATCH", "复算清单身份与报告不一致");
  [manifests.original, manifests.recomputed].filter(Boolean).forEach((manifest) => {
    if (!manifest.schema || manifest.schema.producer !== report.producer || !manifest.replay || manifest.replay.pageRoute !== report.pageRoute) add("EVIDENCE_RECOMPUTE_SCOPE_MISMATCH", "复算差异报告的生产者或页面路由与清单不一致");
  });
  return { valid: errors.length === 0, errors };
}

module.exports = {
  ATTACHMENT_ARCHIVE_SCHEMA,
  EvidenceArtifactError,
  MAX_PAIRED_ATTACHMENTS,
  MAX_PAIRED_BYTES,
  RECOMPUTE_REPORT_SCHEMA,
  compareEvidenceRecompute,
  pairEvidenceAttachments,
  safeName,
  validateAttachmentArchive,
  validateEvidenceRecomputeReport,
};


