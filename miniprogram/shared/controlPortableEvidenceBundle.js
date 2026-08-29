"use strict";

const { canonicalJson, serializedBytes, validateEvidenceSession } = require("./controlEvidenceSession");
const { bytesOf, sha256 } = require("./controlSourceProcessing");
const {
  EvidenceArtifactError,
  MAX_PAIRED_ATTACHMENTS,
  MAX_PAIRED_BYTES,
  pairEvidenceAttachments,
  safeName,
  validateEvidenceRecomputeReport,
} = require("./controlEvidenceArtifacts");

const PORTABLE_BUNDLE_SCHEMA = "control-atlas-portable-evidence-bundle";
const PORTABLE_BUNDLE_VERSION = 1;
const MAX_BUNDLE_BYTES = 6 * 1024 * 1024;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

class PortableEvidenceBundleError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "PortableEvidenceBundleError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new PortableEvidenceBundleError(code, message, details); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsigned(value) { const copy = { ...value }; delete copy.integrity; return copy; }
function bundleHash(value) { return sha256(canonicalJson(unsigned(value))); }

function encodeBase64(value) {
  const bytes = bytesOf(value); let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]; const b = index + 1 < bytes.length ? bytes[index + 1] : 0; const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
    output += BASE64_ALPHABET[a >> 2];
    output += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    output += index + 1 < bytes.length ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : "=";
    output += index + 2 < bytes.length ? BASE64_ALPHABET[c & 63] : "=";
  }
  return output;
}

function decodeBase64(value) {
  const text = String(value || "");
  if (!text.length) return new Uint8Array(0);
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text) || /=/.test(text.slice(0, -2))) fail("EVIDENCE_BUNDLE_BASE64_INVALID", "可移植证据包含无效 base64 附件");
  const bytes = [];
  for (let index = 0; index < text.length; index += 4) {
    const a = BASE64_ALPHABET.indexOf(text[index]); const b = BASE64_ALPHABET.indexOf(text[index + 1]);
    const c = text[index + 2] === "=" ? 0 : BASE64_ALPHABET.indexOf(text[index + 2]); const d = text[index + 3] === "=" ? 0 : BASE64_ALPHABET.indexOf(text[index + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) fail("EVIDENCE_BUNDLE_BASE64_INVALID", "可移植证据包含无效 base64 附件");
    bytes.push((a << 2) | (b >> 4));
    if (text[index + 2] !== "=") bytes.push(((b & 15) << 4) | (c >> 2));
    if (text[index + 3] !== "=") bytes.push(((c & 3) << 6) | d);
  }
  return Uint8Array.from(bytes);
}

function buildPortableEvidenceBundle({ manifest, files = [], recomputeReport = null } = {}, now = Date.now()) {
  const validation = validateEvidenceSession(manifest, { now });
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  let paired;
  try { paired = pairEvidenceAttachments(manifest, files, now); }
  catch (error) { if (error instanceof EvidenceArtifactError) fail(error.code, error.message, error.details); throw error; }
  if (recomputeReport) {
    const reportValidation = validateEvidenceRecomputeReport(recomputeReport);
    if (!reportValidation.valid) fail(reportValidation.errors[0].code, reportValidation.errors[0].message, reportValidation.errors);
    const identity = manifest.integrity.manifestSha256;
    if (recomputeReport.originalManifestSha256 !== identity && recomputeReport.recomputedManifestSha256 !== identity) fail("EVIDENCE_BUNDLE_REPORT_IDENTITY_MISMATCH", "复算差异报告不引用当前 manifest");
    if (recomputeReport.producer !== manifest.schema.producer || recomputeReport.pageRoute !== manifest.replay.pageRoute) fail("EVIDENCE_RECOMPUTE_SCOPE_MISMATCH", "复算差异报告的生产者或页面路由与当前 manifest 不一致");
  }
  const attachments = paired.archive.entries.map((item) => ({
    id: item.id, name: item.name, mediaType: item.mediaType, role: item.role, byteLength: item.byteLength, sha256: item.sha256, required: item.required,
    encoding: "base64", data: encodeBase64(paired.contents[item.id]),
  }));
  const bundle = {
    schema: { name: PORTABLE_BUNDLE_SCHEMA, version: PORTABLE_BUNDLE_VERSION, createdAt: new Date(now).toISOString() },
    manifest: clone(manifest),
    attachments,
    recomputeReport: recomputeReport ? clone(recomputeReport) : null,
    recovery: {
      status: paired.archive.status === "complete" ? "complete" : "degraded",
      missingOptional: paired.archive.missingOptional,
      restoredAttachmentCount: attachments.length,
      boundary: "完整恢复只表示 manifest 与所带附件通过字节/摘要契约；降级恢复保留缺失项且不补造内容。",
    },
  };
  bundle.integrity = { algorithm: "SHA-256", canonicalization: "control-atlas-json-c14n-v1", bundleSha256: bundleHash(bundle) };
  if (serializedBytes(bundle) > MAX_BUNDLE_BYTES) fail("EVIDENCE_BUNDLE_SIZE_LIMIT", "可移植证据包超过 6 MiB");
  return bundle;
}

function validatePortableEvidenceBundle(input, options = {}) {
  const errors = []; const warnings = []; const add = (code, message) => errors.push({ code, message });
  let bundle = input;
  try {
    if (serializedBytes(input) > MAX_BUNDLE_BYTES) return { valid: false, errors: [{ code: "EVIDENCE_BUNDLE_SIZE_LIMIT", message: "可移植证据包超过 6 MiB" }], warnings };
    if (typeof input === "string") bundle = JSON.parse(input);
  } catch (error) { return { valid: false, errors: [{ code: "EVIDENCE_BUNDLE_JSON_INVALID", message: "可移植证据包 JSON 已损坏" }], warnings }; }
  if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) return { valid: false, errors: [{ code: "EVIDENCE_BUNDLE_STRUCTURE_INVALID", message: "可移植证据包不是 JSON 对象" }], warnings };
  const schema = bundle.schema || {};
  if (schema.name !== PORTABLE_BUNDLE_SCHEMA) add("EVIDENCE_BUNDLE_SCHEMA_UNKNOWN", "可移植证据包 schema 不受支持");
  else if (Number(schema.version) > PORTABLE_BUNDLE_VERSION) add("EVIDENCE_BUNDLE_VERSION_NEWER", `证据包版本 ${schema.version} 高于当前支持版本 ${PORTABLE_BUNDLE_VERSION}`);
  else if (Number(schema.version) !== PORTABLE_BUNDLE_VERSION) add("EVIDENCE_BUNDLE_VERSION_UNSUPPORTED", "可移植证据包版本不受支持");
  if (!bundle.integrity || bundle.integrity.algorithm !== "SHA-256" || bundle.integrity.canonicalization !== "control-atlas-json-c14n-v1" || bundle.integrity.bundleSha256 !== bundleHash(bundle)) add("EVIDENCE_BUNDLE_INTEGRITY_MISMATCH", "可移植证据包内容与整体摘要不一致");
  const manifestValidation = validateEvidenceSession(bundle.manifest, { now: options.now });
  if (!manifestValidation.valid) add(manifestValidation.errors[0].code, manifestValidation.errors[0].message);
  if (!Array.isArray(bundle.attachments)) add("EVIDENCE_BUNDLE_STRUCTURE_INVALID", "可移植证据包的附件字段必须是数组");
  const attachmentItems = Array.isArray(bundle.attachments) ? bundle.attachments : [];
  if (attachmentItems.length > MAX_PAIRED_ATTACHMENTS) add("EVIDENCE_ATTACHMENT_PAIR_LIMIT", `证据包最多包含 ${MAX_PAIRED_ATTACHMENTS} 个附件`);
  const ids = new Set(); const names = new Set(); const files = []; let totalBytes = 0;
  attachmentItems.forEach((item) => {
    if (!item || ids.has(item.id) || names.has(item.name)) { add("EVIDENCE_BUNDLE_ATTACHMENT_DUPLICATE", "证据包含重复附件 ID 或文件名"); return; }
    ids.add(item.id); names.add(item.name);
    if (!safeName(item.name)) { add("EVIDENCE_ATTACHMENT_PATH_UNSAFE", `附件名 ${item.name || "<empty>"} 不安全`); return; }
    const expected = bundle.manifest && Array.isArray(bundle.manifest.attachments) && bundle.manifest.attachments.find((candidate) => candidate.id === item.id);
    if (!expected || expected.name !== item.name || expected.mediaType !== item.mediaType || expected.role !== item.role || (expected.required === true) !== (item.required === true) || item.encoding !== "base64") { add("EVIDENCE_BUNDLE_ATTACHMENT_UNEXPECTED", `附件 ${item.id || "<unknown>"} 未按 manifest 登记`); return; }
    try {
      const bytes = decodeBase64(item.data); totalBytes += bytes.length;
      if (bytes.length !== item.byteLength || sha256(bytes) !== item.sha256 || item.byteLength !== expected.byteLength || item.sha256 !== expected.sha256) add("EVIDENCE_ATTACHMENT_MISMATCH", `附件 ${item.name} 的字节数或 SHA-256 不匹配`);
      files.push({ name: item.name, bytes });
    } catch (error) { add(error.code || "EVIDENCE_BUNDLE_BASE64_INVALID", error.message || "附件编码无效"); }
  });
  if (totalBytes > MAX_PAIRED_BYTES) add("EVIDENCE_ATTACHMENT_PAIR_LIMIT", "证据包附件原始总量超过 4 MiB");
  let paired = null;
  if (manifestValidation.valid && !errors.some((item) => ["EVIDENCE_ATTACHMENT_MISMATCH", "EVIDENCE_BUNDLE_BASE64_INVALID", "EVIDENCE_ATTACHMENT_PATH_UNSAFE", "EVIDENCE_BUNDLE_ATTACHMENT_DUPLICATE", "EVIDENCE_BUNDLE_ATTACHMENT_UNEXPECTED"].includes(item.code))) {
    try { paired = pairEvidenceAttachments(bundle.manifest, files, options.now); }
    catch (error) { add(error.code || "EVIDENCE_BUNDLE_ATTACHMENT_INVALID", error.message || "证据包附件无法恢复"); }
  }
  const expectedRecovery = paired && paired.archive.status === "complete" ? "complete" : "degraded";
  if (paired && (!bundle.recovery || bundle.recovery.status !== expectedRecovery || bundle.recovery.restoredAttachmentCount !== attachmentItems.length || canonicalJson(bundle.recovery.missingOptional || []) !== canonicalJson(paired.archive.missingOptional))) add("EVIDENCE_BUNDLE_RECOVERY_STATUS_INVALID", "证据包恢复状态与实际附件不一致");
  if (paired && paired.archive.status === "degraded") warnings.push({ code: "EVIDENCE_BUNDLE_DEGRADED", message: `缺少可选附件：${paired.archive.missingOptional.join("、") || "未登记"}` });
  if (bundle.recomputeReport) {
    const reportValidation = validateEvidenceRecomputeReport(bundle.recomputeReport);
    if (!reportValidation.valid) add(reportValidation.errors[0].code, reportValidation.errors[0].message);
    const identity = bundle.manifest && bundle.manifest.integrity && bundle.manifest.integrity.manifestSha256;
    if (bundle.recomputeReport.originalManifestSha256 !== identity && bundle.recomputeReport.recomputedManifestSha256 !== identity) add("EVIDENCE_BUNDLE_REPORT_IDENTITY_MISMATCH", "复算差异报告不引用包内 manifest");
    if (!bundle.manifest || !bundle.manifest.schema || bundle.recomputeReport.producer !== bundle.manifest.schema.producer || !bundle.manifest.replay || bundle.recomputeReport.pageRoute !== bundle.manifest.replay.pageRoute) add("EVIDENCE_RECOMPUTE_SCOPE_MISMATCH", "复算差异报告的生产者或页面路由与包内 manifest 不一致");
  }
  return { valid: errors.length === 0, errors, warnings, bundle, manifest: bundle.manifest, files, archive: paired && paired.archive, contents: paired && paired.contents, recomputeReport: bundle.recomputeReport || null, recovery: paired ? { status: paired.archive.status, missingOptional: paired.archive.missingOptional } : null };
}

function parsePortableEvidenceBundle(serialized, options = {}) {
  const validation = validatePortableEvidenceBundle(serialized, options);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return validation;
}

function serializePortableEvidenceBundle(bundle) {
  const validation = validatePortableEvidenceBundle(bundle);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

module.exports = {
  MAX_BUNDLE_BYTES,
  PORTABLE_BUNDLE_SCHEMA,
  PORTABLE_BUNDLE_VERSION,
  PortableEvidenceBundleError,
  buildPortableEvidenceBundle,
  decodeBase64,
  encodeBase64,
  parsePortableEvidenceBundle,
  serializePortableEvidenceBundle,
  validatePortableEvidenceBundle,
};


