"use strict";

const { canonicalJson, serializedBytes } = require("./controlEvidenceSession");
const { sha256, utf8ByteLength } = require("./controlSourceProcessing");
const {
  PORTABLE_BUNDLE_SCHEMA,
  validatePortableEvidenceBundle,
} = require("./controlPortableEvidenceBundle");

const PORTABLE_SET_SCHEMA = "control-atlas-portable-evidence-set";
const PORTABLE_SET_VERSION = 1;
const MIN_SET_BUNDLES = 2;
const MAX_SET_BUNDLES = 4;
const MAX_SET_BYTES = 12 * 1024 * 1024;
const MAX_INTERACTIVE_SET_BYTES = 2 * 1024 * 1024;
const INTERACTIVE_SET_OVERHEAD_RESERVE = 64 * 1024;
const DEFAULT_MAX_SESSIONS = 40;
const DEFAULT_MAX_ARTIFACT_RECORDS = 40;
const DEFAULT_MAX_ATTACHMENT_FILES = 128;
const DEFAULT_MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;

class PortableEvidenceSetError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "PortableEvidenceSetError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new PortableEvidenceSetError(code, message, details); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsigned(value) { const copy = { ...value }; delete copy.integrity; return copy; }
function evidenceSetHash(value) { return sha256(canonicalJson(unsigned(value))); }
function interactiveEvidenceSetBytes(value) {
  if (typeof value === "string") return utf8ByteLength(value, MAX_INTERACTIVE_SET_BYTES);
  if (Array.isArray(value)) return INTERACTIVE_SET_OVERHEAD_RESERVE + value.reduce((sum, bundle) => sum + serializedBytes(bundle), 0);
  return serializedBytes(value);
}
function assertPortableEvidenceSetInteractiveBudget(value) {
  const byteLength = interactiveEvidenceSetBytes(value);
  if (byteLength > MAX_INTERACTIVE_SET_BYTES) fail("EVIDENCE_SET_INTERACTIVE_LIMIT", "端侧批量证据集不能超过 2 MiB；含大附件的会话请逐项使用 7T 证据包。12 MiB 是文件格式兼容上限，不是端侧内存或时延承诺。", [{ byteLength, limit: MAX_INTERACTIVE_SET_BYTES }]);
  return { byteLength, limit: MAX_INTERACTIVE_SET_BYTES };
}
function manifestIdentityKey(manifest) {
  const schema = manifest && manifest.schema || {};
  const replay = manifest && manifest.replay || {};
  return `${String(schema.producer || "")}\u0000${String(replay.pageRoute || "")}\u0000${String(schema.createdAt || "")}`;
}
function bundleSummary(validation) {
  const bundle = validation.bundle; const manifest = validation.manifest;
  return {
    manifestSha256: manifest.integrity.manifestSha256,
    bundleSha256: bundle.integrity.bundleSha256,
    producer: manifest.schema.producer,
    pageRoute: manifest.replay.pageRoute,
    createdAt: manifest.schema.createdAt,
    title: manifest.scope.title,
    disclosureState: manifest.scope.disclosureState,
    recoveryStatus: validation.recovery.status,
    attachmentCount: bundle.attachments.length,
    attachmentBytes: bundle.attachments.reduce((sum, item) => sum + item.byteLength, 0),
    recomputeReportIncluded: Boolean(bundle.recomputeReport),
  };
}

function validateBundles(bundles, now, minimum = MIN_SET_BUNDLES) {
  if (!Array.isArray(bundles) || bundles.length < minimum || bundles.length > MAX_SET_BUNDLES) {
    fail("EVIDENCE_SET_BUNDLE_COUNT", "批量证据集必须包含 " + minimum + "–" + MAX_SET_BUNDLES + " 个可移植证据包");
  }
  return bundles.map((bundle, index) => {
    const validation = validatePortableEvidenceBundle(bundle, { now });
    if (!validation.valid) fail(validation.errors[0].code || "EVIDENCE_SET_BUNDLE_INVALID", `第 ${index + 1} 个证据包无效：${validation.errors[0].message}`, validation.errors);
    return validation;
  });
}

function assertUnique(validations) {
  const hashes = new Set(); const identities = new Set();
  validations.forEach((validation) => {
    const hash = validation.manifest.integrity.manifestSha256;
    const identity = manifestIdentityKey(validation.manifest);
    if (hashes.has(hash)) fail("EVIDENCE_SET_DUPLICATE_MANIFEST", `批量证据集重复包含 manifest ${hash.slice(0, 12)}`);
    if (identities.has(identity)) fail("EVIDENCE_SET_IDENTITY_CONFLICT", "批量证据集包含生产者、路由和创建时间相同但内容不同的会话");
    hashes.add(hash); identities.add(identity);
  });
}

function buildPortableEvidenceSet({ bundles = [], retryOfSetSha256 = null } = {}, now = Date.now()) {
  const isRetry = retryOfSetSha256 != null;
  if (isRetry && !/^[a-f0-9]{64}$/.test(String(retryOfSetSha256))) fail("EVIDENCE_SET_LINEAGE_INVALID", "失败重试批量集必须引用有效的原始批量集 SHA-256");
  const validations = validateBundles(bundles, now, isRetry ? 1 : MIN_SET_BUNDLES).sort((left, right) => left.manifest.integrity.manifestSha256.localeCompare(right.manifest.integrity.manifestSha256));
  assertUnique(validations);
  const set = {
    schema: { name: PORTABLE_SET_SCHEMA, version: PORTABLE_SET_VERSION, createdAt: new Date(now).toISOString() },
    index: validations.map(bundleSummary),
    bundles: validations.map((item) => clone(item.bundle)),
    boundary: "批量集只封装经验证的 7T JSON 证据包并提供恢复预演；不覆盖已有会话，不是 ZIP、云备份、签名信封或任意代码容器。",
  };
  if (retryOfSetSha256 != null) {
    set.lineage = { kind: "failed-retry", retryOfSetSha256: String(retryOfSetSha256) };
  }
  set.integrity = { algorithm: "SHA-256", canonicalization: "control-atlas-json-c14n-v1", setSha256: evidenceSetHash(set) };
  if (serializedBytes(set) > MAX_SET_BYTES) fail("EVIDENCE_SET_SIZE_LIMIT", "批量证据集超过 12 MiB");
  return set;
}

function buildPortableEvidenceSetInteractive(input = {}, now = Date.now()) {
  assertPortableEvidenceSetInteractiveBudget(Array.isArray(input.bundles) ? input.bundles : []);
  const set = buildPortableEvidenceSet(input, now);
  assertPortableEvidenceSetInteractiveBudget(set);
  return set;
}

function validatePortableEvidenceSet(input, options = {}) {
  const errors = []; const add = (code, message) => errors.push({ code, message }); let set = input;
  try {
    if (serializedBytes(input) > MAX_SET_BYTES) return { valid: false, errors: [{ code: "EVIDENCE_SET_SIZE_LIMIT", message: "批量证据集超过 12 MiB" }] };
    if (typeof input === "string") set = JSON.parse(input);
  } catch (error) { return { valid: false, errors: [{ code: "EVIDENCE_SET_JSON_INVALID", message: "批量证据集 JSON 已损坏" }] }; }
  if (!set || typeof set !== "object" || Array.isArray(set)) return { valid: false, errors: [{ code: "EVIDENCE_SET_STRUCTURE_INVALID", message: "批量证据集不是 JSON 对象" }] };
  const schema = set.schema || {};
  if (schema.name !== PORTABLE_SET_SCHEMA) add("EVIDENCE_SET_SCHEMA_UNKNOWN", "批量证据集 schema 不受支持");
  else if (Number(schema.version) > PORTABLE_SET_VERSION) add("EVIDENCE_SET_VERSION_NEWER", `批量证据集版本 ${schema.version} 高于当前支持版本 ${PORTABLE_SET_VERSION}`);
  else if (Number(schema.version) !== PORTABLE_SET_VERSION) add("EVIDENCE_SET_VERSION_UNSUPPORTED", "批量证据集版本不受支持");
  if (set.lineage != null && (!set.lineage || set.lineage.kind !== "failed-retry" || !/^[a-f0-9]{64}$/.test(String(set.lineage.retryOfSetSha256 || "")))) add("EVIDENCE_SET_LINEAGE_INVALID", "批量证据集失败重试 lineage 无效");
  try {
    if (!set.integrity || set.integrity.algorithm !== "SHA-256" || set.integrity.canonicalization !== "control-atlas-json-c14n-v1" || set.integrity.setSha256 !== evidenceSetHash(set)) add("EVIDENCE_SET_INTEGRITY_MISMATCH", "批量证据集内容与整体摘要不一致");
  } catch (error) { add("EVIDENCE_SET_STRUCTURE_INVALID", "批量证据集无法规范化"); }
  if (!Array.isArray(set.index) || !Array.isArray(set.bundles) || set.index.length !== set.bundles.length) add("EVIDENCE_SET_INDEX_INVALID", "批量证据集索引与证据包数量不一致");
  const bundles = Array.isArray(set.bundles) ? set.bundles : [];
  const isRetry = set.lineage && set.lineage.kind === "failed-retry" && /^[a-f0-9]{64}$/.test(String(set.lineage.retryOfSetSha256 || ""));
  if (bundles.length < (isRetry ? 1 : MIN_SET_BUNDLES) || bundles.length > MAX_SET_BUNDLES) add("EVIDENCE_SET_BUNDLE_COUNT", "批量证据集必须包含 " + (isRetry ? 1 : MIN_SET_BUNDLES) + "–" + MAX_SET_BUNDLES + " 个证据包");
  const validations = [];
  bundles.forEach((bundle, index) => {
    if (!bundle || !bundle.schema || bundle.schema.name !== PORTABLE_BUNDLE_SCHEMA) { add("EVIDENCE_SET_BUNDLE_INVALID", `第 ${index + 1} 项不是 7T 可移植证据包`); return; }
    const validation = validatePortableEvidenceBundle(bundle, { now: options.now });
    if (!validation.valid) { add(validation.errors[0].code || "EVIDENCE_SET_BUNDLE_INVALID", `第 ${index + 1} 个证据包无效：${validation.errors[0].message}`); return; }
    validations.push(validation);
  });
  try { assertUnique(validations); } catch (error) { add(error.code, error.message); }
  if (validations.length === bundles.length && Array.isArray(set.index)) {
    const summaries = validations.map(bundleSummary);
    if (canonicalJson(set.index) !== canonicalJson(summaries)) add("EVIDENCE_SET_INDEX_MISMATCH", "批量证据集索引与包内 manifest/附件摘要不一致");
    const hashes = summaries.map((item) => item.manifestSha256);
    if (canonicalJson(hashes) !== canonicalJson([...hashes].sort())) add("EVIDENCE_SET_ORDER_INVALID", "批量证据集未按 manifest SHA-256 稳定排序");
  }
  return { valid: errors.length === 0, errors, set, validations, index: Array.isArray(set.index) ? set.index : [] };
}

function parsePortableEvidenceSet(serialized, options = {}) {
  const validation = validatePortableEvidenceSet(serialized, options);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return validation;
}

function parsePortableEvidenceSetInteractive(serialized, options = {}) {
  assertPortableEvidenceSetInteractiveBudget(serialized);
  return parsePortableEvidenceSet(serialized, options);
}

function boundedCount(value, fallback = 0) { const number = Number(value); return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback; }
function summarizePortableEvidenceSetRestoreContext(context = {}) {
  const existingSessions = Array.isArray(context.existingSessions) ? context.existingSessions : [];
  const capacity = context.capacity || {}; const storage = context.storage || {};
  const identityKeys = existingSessions.map((manifest) => manifestIdentityKey(manifest)).sort();
  const snapshot = {
    scanComplete: capacity.scanComplete === true,
    usedFiles: boundedCount(capacity.usedFiles), usedBytes: boundedCount(capacity.usedBytes),
    maxFiles: boundedCount(capacity.maxFiles, DEFAULT_MAX_ATTACHMENT_FILES), maxBytes: boundedCount(capacity.maxBytes, DEFAULT_MAX_ATTACHMENT_BYTES),
    existingManifestHashes: existingSessions.map((manifest) => manifest && manifest.integrity && manifest.integrity.manifestSha256).filter(Boolean).sort(),
    existingIdentityKeys: identityKeys,
    pathConflictManifestHashes: [...new Set(Array.isArray(context.pathConflictManifestHashes) ? context.pathConflictManifestHashes.filter(Boolean).map(String) : [])].sort(),
    artifactConflictManifestHashes: [...new Set(Array.isArray(context.artifactConflictManifestHashes) ? context.artifactConflictManifestHashes.filter(Boolean).map(String) : [])].sort(),
    storage: {
      safe: storage.safe === true,
      sessionRecords: boundedCount(storage.sessionRecords), archiveRecords: boundedCount(storage.archiveRecords), reportRecords: boundedCount(storage.reportRecords),
      maxSessions: boundedCount(storage.maxSessions, DEFAULT_MAX_SESSIONS), maxArtifactRecords: boundedCount(storage.maxArtifactRecords, DEFAULT_MAX_ARTIFACT_RECORDS),
    },
  };
  return { ...snapshot, stateFingerprint: sha256(canonicalJson(snapshot)) };
}
function planPortableEvidenceSetRestore(input, context = {}) {
  const validation = validatePortableEvidenceSet(input, { now: context.now });
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  const existingSessions = Array.isArray(context.existingSessions) ? context.existingSessions : [];
  const existingHashes = new Set(); const existingIdentities = new Map();
  existingSessions.forEach((manifest) => {
    const hash = manifest && manifest.integrity && manifest.integrity.manifestSha256;
    if (!hash) fail("EVIDENCE_SET_LOCAL_STATE_INVALID", "本地会话状态缺少 manifest SHA-256");
    existingHashes.add(hash);
    const identity = manifestIdentityKey(manifest);
    if (!existingIdentities.has(identity)) existingIdentities.set(identity, new Set());
    existingIdentities.get(identity).add(hash);
  });
  const capacity = context.capacity || {};
  const storage = context.storage || {};
  const pathConflicts = new Set(Array.isArray(context.pathConflictManifestHashes) ? context.pathConflictManifestHashes : []);
  const artifactConflicts = new Set(Array.isArray(context.artifactConflictManifestHashes) ? context.artifactConflictManifestHashes : []);
  let usedFiles = boundedCount(capacity.usedFiles); let usedBytes = boundedCount(capacity.usedBytes);
  const maxFiles = boundedCount(capacity.maxFiles, DEFAULT_MAX_ATTACHMENT_FILES); const maxBytes = boundedCount(capacity.maxBytes, DEFAULT_MAX_ATTACHMENT_BYTES);
  let sessionRecords = boundedCount(storage.sessionRecords); let archiveRecords = boundedCount(storage.archiveRecords); let reportRecords = boundedCount(storage.reportRecords);
  const maxSessions = boundedCount(storage.maxSessions, DEFAULT_MAX_SESSIONS); const maxArtifacts = boundedCount(storage.maxArtifactRecords, DEFAULT_MAX_ARTIFACT_RECORDS);
  const scanComplete = capacity.scanComplete === true; const storageSafe = storage.safe === true;
  const rows = validation.validations.map((item) => {
    const summary = bundleSummary(item); const hash = summary.manifestSha256; const identity = manifestIdentityKey(item.manifest);
    const row = { ...summary, shortHash: hash.slice(0, 12), action: "refuse", status: "blocked", message: "当前状态不允许恢复。" };
    if (existingHashes.has(hash)) return { ...row, action: "skip", status: "already-present", message: "本地已有完全相同的 manifest；保持现状，不覆盖附件或报告。" };
    if (existingIdentities.has(identity)) return { ...row, status: "identity-conflict", message: "本地已有相同生产者、路由与创建时间但哈希不同的会话；拒绝覆盖。" };
    if (pathConflicts.has(hash)) return { ...row, status: "path-conflict", message: "计划目标路径已存在；拒绝覆盖现有或孤儿文件。" };
    if (artifactConflicts.has(hash)) return { ...row, status: "metadata-conflict", message: "本地已有同 manifest 身份的附件或复算元数据；拒绝覆盖。" };
    if (!scanComplete) return { ...row, status: "scan-incomplete", message: "受管目录扫描不完整；本项失败关闭。" };
    if (!storageSafe) return { ...row, status: "storage-unsafe", message: "本地会话存储含隔离记录或状态不完整；先治理后重试。" };
    const needsReport = summary.recomputeReportIncluded ? 1 : 0;
    if (sessionRecords + 1 > maxSessions || archiveRecords + 1 > maxArtifacts || reportRecords + needsReport > maxArtifacts) return { ...row, status: "storage-capacity", message: "本地会话/归档槽位不足；不会驱逐已有记录。" };
    if (usedFiles + summary.attachmentCount > maxFiles || usedBytes + summary.attachmentBytes > maxBytes) return { ...row, status: "attachment-capacity", message: "恢复后将超过 128 文件或 16 MiB；本项不写入。" };
    sessionRecords += 1; archiveRecords += 1; reportRecords += needsReport; usedFiles += summary.attachmentCount; usedBytes += summary.attachmentBytes;
    return { ...row, action: "restore", status: summary.recoveryStatus, message: summary.recoveryStatus === "complete" ? "将完整恢复 manifest、已验收附件与可用报告。" : "将降级恢复并保留可选附件缺失清单。" };
  });
  const summary = {
    total: rows.length,
    restore: rows.filter((item) => item.action === "restore").length,
    skip: rows.filter((item) => item.action === "skip").length,
    refuse: rows.filter((item) => item.action === "refuse").length,
  };
  const state = summary.restore ? (summary.refuse ? "ready-with-refusals" : "ready") : (summary.refuse ? "blocked" : "no-op");
  const plan = {
    schema: "control-atlas-portable-evidence-set-restore-plan-v1",
    setSha256: validation.set.integrity.setSha256,
    state,
    applyAllowed: summary.restore > 0,
    summary,
    rows,
    projected: { usedFiles, usedBytes, sessionRecords, archiveRecords, reportRecords },
    contextFingerprint: summarizePortableEvidenceSetRestoreContext(context).stateFingerprint,
    boundary: "恢复只新增 dry-run 标记为 restore 的条目；相同项跳过，冲突/超限项拒绝，不覆盖或驱逐现有记录。",
  };
  plan.planSha256 = sha256(canonicalJson(plan));
  return plan;
}

function serializePortableEvidenceSet(set) {
  const validation = validatePortableEvidenceSet(set);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return `${JSON.stringify(set, null, 2)}\n`;
}

module.exports = {
  MAX_INTERACTIVE_SET_BYTES,
  MAX_SET_BUNDLES,
  MAX_SET_BYTES,
  MIN_SET_BUNDLES,
  PORTABLE_SET_SCHEMA,
  PORTABLE_SET_VERSION,
  PortableEvidenceSetError,
  assertPortableEvidenceSetInteractiveBudget,
  buildPortableEvidenceSet,
  buildPortableEvidenceSetInteractive,
  evidenceSetHash,
  manifestIdentityKey,
  parsePortableEvidenceSet,
  parsePortableEvidenceSetInteractive,
  planPortableEvidenceSetRestore,
  serializePortableEvidenceSet,
  summarizePortableEvidenceSetRestoreContext,
  validatePortableEvidenceSet,
};


