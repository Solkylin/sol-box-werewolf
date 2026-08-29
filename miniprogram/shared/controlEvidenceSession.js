"use strict";

const { bytesOf, sha256 } = require("./controlSourceProcessing");

const EVIDENCE_SESSION_SCHEMA = "control-atlas-evidence-session";
const EVIDENCE_SESSION_VERSION = 1;
const CANONICALIZATION = "control-atlas-json-c14n-v1";
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_ATTACHMENTS = 32;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_STRUCTURE_DEPTH = 12;
const MAX_STRUCTURE_NODES = 24000;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const SAFE_REPLAY_ROUTE = /^\/subpackages\/control(?:-[a-z0-9-]+)?\/[a-z0-9/-]+$/;
const FORBIDDEN_KEY_FRAGMENTS = Object.freeze([
  "truth", "hidden", "private", "answer", "solution", "generatorcomparison",
  "hiddenmechanism", "mechanismanswer", "score", "ranking", "userrank",
  "mastery", "progress", "learningprogress", "progressscore", "streak", "abilityradar",
  "credential", "accesstoken", "refreshtoken", "password", "openid", "unionid",
]);

class EvidenceSessionError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "EvidenceSessionError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new EvidenceSessionError(code, message, details); }
function cleanText(value, fallback = "", maxLength = 500) {
  const result = String(value == null ? "" : value).replace(/\r/g, "").trim();
  return result ? Array.from(result).slice(0, maxLength).join("") : fallback;
}
function finiteInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}
function isoDate(value, fallback = Date.now()) {
  const date = value == null || value === "" ? new Date(fallback) : new Date(value);
  if (!Number.isFinite(date.getTime())) fail("EVIDENCE_DATE_INVALID", "证据会话时间戳无效");
  return date.toISOString();
}
function normalizedKey(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
function forbiddenKey(value) {
  const key = normalizedKey(value);
  return key === "rank" || FORBIDDEN_KEY_FRAGMENTS.some((fragment) => key.includes(fragment));
}

function scanForbidden(value, path = "$", visited = new Set()) {
  if (!value || typeof value !== "object") return [];
  if (visited.has(value)) return [{ path, key: "<cycle>" }];
  visited.add(value);
  const findings = [];
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKey(key)) findings.push({ path: `${path}.${key}`, key });
    if (child && typeof child === "object") findings.push(...scanForbidden(child, `${path}.${key}`, visited));
  }
  visited.delete(value);
  return findings;
}

function cloneJson(value, state = { nodes: 0 }, depth = 0, path = "$") {
  state.nodes += 1;
  if (state.nodes > MAX_STRUCTURE_NODES) fail("EVIDENCE_STRUCTURE_LIMIT", "证据会话结构节点过多");
  if (depth > MAX_STRUCTURE_DEPTH) fail("EVIDENCE_STRUCTURE_LIMIT", "证据会话嵌套过深");
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("EVIDENCE_NUMBER_INVALID", `${path} 含非有限数值`);
    return value;
  }
  if (Array.isArray(value)) return value.map((item, index) => cloneJson(item, state, depth + 1, `${path}[${index}]`));
  if (typeof value !== "object") fail("EVIDENCE_STRUCTURE_INVALID", `${path} 含不可序列化值`);
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) fail("EVIDENCE_STRUCTURE_INVALID", `${path} 含危险键`);
    if (child !== undefined) result[key] = cloneJson(child, state, depth + 1, `${path}.${key}`);
  }
  return result;
}

function canonicalJson(value) {
  function encode(item) {
    if (item === null) return "null";
    if (typeof item === "string" || typeof item === "boolean") return JSON.stringify(item);
    if (typeof item === "number") {
      if (!Number.isFinite(item)) fail("EVIDENCE_NUMBER_INVALID", "证据会话含非有限数值");
      return JSON.stringify(item);
    }
    if (Array.isArray(item)) return `[${item.map(encode).join(",")}]`;
    if (!item || typeof item !== "object") fail("EVIDENCE_STRUCTURE_INVALID", "证据会话不可规范化");
    return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${encode(item[key])}`).join(",")}}`;
  }
  return encode(value);
}

function unsignedManifest(manifest) {
  const copy = cloneJson(manifest);
  delete copy.integrity;
  return copy;
}
function hashManifest(manifest) { return sha256(canonicalJson(unsignedManifest(manifest))); }
function serializedBytes(value) { return bytesOf(typeof value === "string" ? value : JSON.stringify(value)).length; }

function normalizeColumnMapping(value = {}) {
  return {
    source: cleanText(value.source, "", 120),
    target: cleanText(value.target, "", 120),
    unit: cleanText(value.unit, "", 80),
  };
}
function normalizeInput(value = {}, index = 0) {
  const hash = cleanText(value.sha256, "", 64).toLowerCase();
  if (hash && !HASH_PATTERN.test(hash)) fail("EVIDENCE_INPUT_INVALID", `输入 ${index + 1} 的 SHA-256 无效`);
  const parser = value.parser && typeof value.parser === "object" ? value.parser : {};
  return {
    id: cleanText(value.id, `input-${index + 1}`, 80),
    name: cleanText(value.name, `input-${index + 1}`, 160),
    mediaType: cleanText(value.mediaType, "application/octet-stream", 100),
    byteLength: finiteInteger(value.byteLength),
    sha256: hash,
    parser: { name: cleanText(parser.name, "unavailable", 100), version: cleanText(parser.version, "unavailable", 80) },
    columnMappings: (Array.isArray(value.columnMappings) ? value.columnMappings : []).slice(0, 128).map(normalizeColumnMapping),
    unitMappings: cloneJson(value.unitMappings && typeof value.unitMappings === "object" ? value.unitMappings : {}),
    warnings: (Array.isArray(value.warnings) ? value.warnings : []).slice(0, 24).map((item) => cleanText(item, "", 300)).filter(Boolean),
  };
}
function normalizeAttachment(value = {}, index = 0) {
  const hash = cleanText(value.sha256, "", 64).toLowerCase();
  if (!HASH_PATTERN.test(hash)) fail("EVIDENCE_ATTACHMENT_INVALID", `附件 ${index + 1} 缺少有效 SHA-256`);
  const byteLength = finiteInteger(value.byteLength, -1);
  if (byteLength < 0 || byteLength > MAX_ATTACHMENT_BYTES) fail("EVIDENCE_ATTACHMENT_LIMIT", `附件 ${index + 1} 超过 8 MiB 或字节数无效`);
  return {
    id: cleanText(value.id, `attachment-${index + 1}`, 80),
    name: cleanText(value.name, `attachment-${index + 1}.bin`, 160),
    mediaType: cleanText(value.mediaType, "application/octet-stream", 100),
    role: cleanText(value.role, "supporting-evidence", 80),
    byteLength,
    sha256: hash,
    required: value.required === true,
    description: cleanText(value.description, "", 300),
  };
}
function normalizeSource(value = {}, index = 0) {
  if (typeof value === "string") return { id: cleanText(value, `source-${index + 1}`, 100), title: cleanText(value, "", 200), url: "", license: "待核对", evidenceLocation: "", kind: "registered-id" };
  return {
    id: cleanText(value.id, `source-${index + 1}`, 100),
    title: cleanText(value.title, cleanText(value.id, "待核对来源", 100), 200),
    url: cleanText(value.url, "", 1000),
    license: cleanText(value.license, "待核对", 300),
    evidenceLocation: cleanText(value.evidenceLocation || value.location, "", 300),
    kind: cleanText(value.kind, "registered-source", 80),
  };
}

function createEvidenceSession(input = {}, now = Date.now()) {
  const findings = scanForbidden(input);
  if (findings.length) fail("EVIDENCE_FORBIDDEN_FIELD", "证据会话含隐藏答案、监督性或敏感字段", findings);
  const scope = input.scope && typeof input.scope === "object" ? input.scope : {};
  const replay = input.replay && typeof input.replay === "object" ? input.replay : {};
  const attachments = (Array.isArray(input.attachments) ? input.attachments : []);
  if (attachments.length > MAX_ATTACHMENTS) fail("EVIDENCE_ATTACHMENT_LIMIT", `附件索引不能超过 ${MAX_ATTACHMENTS} 项`);
  const createdAt = isoDate(input.createdAt || input.schema && input.schema.createdAt, now);
  const manifest = {
    schema: {
      name: EVIDENCE_SESSION_SCHEMA,
      version: EVIDENCE_SESSION_VERSION,
      producer: cleanText(input.producer || input.schema && input.schema.producer, "control-atlas", 120),
      createdAt,
    },
    scope: {
      page: cleanText(scope.page, "", 240),
      module: cleanText(scope.module, "control-atlas", 120),
      title: cleanText(scope.title, "未命名证据会话", 200),
      productBoundary: cleanText(scope.productBoundary, "个人学习与离线分析工具；不用于真实设备控制、安全认证、设备选型或数字孪生承诺。", 800),
      disclosureState: ["blind", "revealed", "not-applicable"].includes(scope.disclosureState) ? scope.disclosureState : "not-applicable",
    },
    inputs: (Array.isArray(input.inputs) ? input.inputs : []).slice(0, 32).map(normalizeInput),
    model: cloneJson(input.model && typeof input.model === "object" ? input.model : {}),
    execution: cloneJson(input.execution && typeof input.execution === "object" ? input.execution : {}),
    results: cloneJson(input.results && typeof input.results === "object" ? input.results : {}),
    sources: (Array.isArray(input.sources) ? input.sources : []).slice(0, 64).map(normalizeSource),
    attachments: attachments.map(normalizeAttachment),
    replay: {
      pageRoute: cleanText(replay.pageRoute || scope.page, "", 240),
      supportedVersions: {
        min: Math.max(1, finiteInteger(replay.supportedVersions && replay.supportedVersions.min, 1)),
        max: Math.max(1, finiteInteger(replay.supportedVersions && replay.supportedVersions.max, EVIDENCE_SESSION_VERSION)),
      },
      requiredAttachments: (Array.isArray(replay.requiredAttachments) ? replay.requiredAttachments : []).slice(0, MAX_ATTACHMENTS).map((item) => cleanText(item, "", 80)).filter(Boolean),
      safeFailureReasons: (Array.isArray(replay.safeFailureReasons) ? replay.safeFailureReasons : []).slice(0, 16).map((item) => cleanText(item, "", 300)).filter(Boolean),
    },
    note: cloneJson(input.note && typeof input.note === "object" ? input.note : {}),
  };
  if (input.migrationFrom) manifest.schema.migrationFrom = cleanText(input.migrationFrom, "", 160);
  if (input.lifecycle && input.lifecycle.expiresAt) manifest.lifecycle = { expiresAt: isoDate(input.lifecycle.expiresAt) };
  manifest.integrity = { algorithm: "SHA-256", canonicalization: CANONICALIZATION, manifestSha256: hashManifest(manifest) };
  const validation = validateEvidenceSession(manifest, { now });
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return manifest;
}

function validateEvidenceSession(manifest, options = {}) {
  const errors = [];
  const add = (code, message) => errors.push({ code, message });
  const now = Number(options.now == null ? Date.now() : options.now);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return { valid: false, errors: [{ code: "EVIDENCE_STRUCTURE_INVALID", message: "证据会话不是 JSON 对象" }], warnings: [] };
  let byteLength = 0;
  try { byteLength = serializedBytes(manifest); } catch (error) { add("EVIDENCE_STRUCTURE_INVALID", "证据会话无法序列化"); }
  if (byteLength > MAX_MANIFEST_BYTES) add("EVIDENCE_SIZE_LIMIT", "证据会话清单超过 512 KiB");
  const findings = scanForbidden(manifest);
  if (findings.length) add("EVIDENCE_FORBIDDEN_FIELD", `证据会话含禁止字段：${findings.slice(0, 3).map((item) => item.path).join("、")}`);
  if (!manifest.schema || manifest.schema.name !== EVIDENCE_SESSION_SCHEMA) add("EVIDENCE_SCHEMA_UNKNOWN", "证据会话 schema 不受支持");
  const version = Number(manifest.schema && manifest.schema.version);
  if (Number.isInteger(version) && version > EVIDENCE_SESSION_VERSION) add("EVIDENCE_VERSION_NEWER", `证据会话版本 ${version} 高于当前支持版本 ${EVIDENCE_SESSION_VERSION}`);
  else if (version !== EVIDENCE_SESSION_VERSION) add("EVIDENCE_VERSION_UNSUPPORTED", "证据会话版本缺失或不受支持");
  if (!manifest.scope || !cleanText(manifest.scope.title) || !cleanText(manifest.scope.productBoundary)) add("EVIDENCE_REQUIRED_FIELD", "证据会话缺少标题或产品边界");
  if (!manifest.schema || !cleanText(manifest.schema.producer) || !Number.isFinite(new Date(manifest.schema.createdAt).getTime())) add("EVIDENCE_REQUIRED_FIELD", "证据会话缺少生产者或有效创建时间");
  const route = cleanText(manifest.replay && manifest.replay.pageRoute);
  if (!route || !SAFE_REPLAY_ROUTE.test(route) || route.includes("..")) add("EVIDENCE_REPLAY_UNSAFE", "回放路由缺失或不在 Control Atlas 安全路由范围内");
  const attachments = Array.isArray(manifest.attachments) ? manifest.attachments : [];
  if (attachments.length > MAX_ATTACHMENTS) add("EVIDENCE_ATTACHMENT_LIMIT", `附件索引不能超过 ${MAX_ATTACHMENTS} 项`);
  const attachmentIds = new Set();
  attachments.forEach((item, index) => {
    const id = cleanText(item && item.id);
    if (!id || attachmentIds.has(id) || !HASH_PATTERN.test(cleanText(item && item.sha256).toLowerCase()) || !Number.isInteger(item && item.byteLength) || item.byteLength < 0 || item.byteLength > MAX_ATTACHMENT_BYTES) add("EVIDENCE_ATTACHMENT_INVALID", `附件 ${index + 1} 的 ID、字节数或哈希无效`);
    attachmentIds.add(id);
  });
  const inputs = Array.isArray(manifest.inputs) ? manifest.inputs : [];
  if (!Array.isArray(manifest.inputs) || inputs.length > 32) add("EVIDENCE_INPUT_INVALID", "输入索引缺失或超过 32 项");
  const inputIds = new Set();
  inputs.forEach((item, index) => {
    const id = cleanText(item && item.id);
    const hash = cleanText(item && item.sha256).toLowerCase();
    if (!id || inputIds.has(id) || !Number.isInteger(item && item.byteLength) || item.byteLength < 0 || hash && !HASH_PATTERN.test(hash)) add("EVIDENCE_INPUT_INVALID", `输入 ${index + 1} 的 ID、字节数或哈希无效`);
    if (!item || !item.parser || !cleanText(item.parser.name) || !cleanText(item.parser.version) || !Array.isArray(item.columnMappings)) add("EVIDENCE_INPUT_INVALID", `输入 ${index + 1} 缺少解析器或列映射契约`);
    inputIds.add(id);
  });
  const required = manifest.replay && Array.isArray(manifest.replay.requiredAttachments) ? manifest.replay.requiredAttachments : [];
  if (required.some((id) => !attachmentIds.has(id))) add("EVIDENCE_ATTACHMENT_MISSING", "回放所需附件未登记在附件索引中");
  const supported = manifest.replay && manifest.replay.supportedVersions;
  if (!supported || !Number.isInteger(supported.min) || !Number.isInteger(supported.max) || supported.min > EVIDENCE_SESSION_VERSION || supported.max < EVIDENCE_SESSION_VERSION || supported.min > supported.max) add("EVIDENCE_REPLAY_UNSUPPORTED", "回放版本范围不包含当前 manifest 版本");
  if (manifest.lifecycle && manifest.lifecycle.expiresAt) {
    const expiresAt = new Date(manifest.lifecycle.expiresAt).getTime();
    if (!Number.isFinite(expiresAt)) add("EVIDENCE_DATE_INVALID", "过期时间无效");
    else if (Number.isFinite(now) && now > expiresAt) add("EVIDENCE_EXPIRED", "证据会话已过期，拒绝回放");
  }
  if (!manifest.integrity || manifest.integrity.algorithm !== "SHA-256" || manifest.integrity.canonicalization !== CANONICALIZATION || !HASH_PATTERN.test(cleanText(manifest.integrity.manifestSha256).toLowerCase())) add("EVIDENCE_INTEGRITY_INVALID", "证据会话缺少受支持的完整性记录");
  else {
    try { if (hashManifest(manifest) !== manifest.integrity.manifestSha256.toLowerCase()) add("EVIDENCE_INTEGRITY_MISMATCH", "证据会话内容与清单哈希不一致"); }
    catch (error) { add(error.code || "EVIDENCE_STRUCTURE_INVALID", error.message || "证据会话无法校验"); }
  }
  if (options.attachmentBytes && typeof options.attachmentBytes === "object") {
    attachments.forEach((item) => {
      const data = options.attachmentBytes[item.id];
      if (data == null) { if (item.required) add("EVIDENCE_ATTACHMENT_MISSING", `缺少必需附件 ${item.id}`); return; }
      const bytes = bytesOf(data);
      if (bytes.length !== item.byteLength || sha256(bytes) !== item.sha256) add("EVIDENCE_ATTACHMENT_MISMATCH", `附件 ${item.id} 的字节数或哈希不匹配`);
    });
  }
  return { valid: errors.length === 0, errors: [...new Map(errors.map((item) => [`${item.code}:${item.message}`, item])).values()], warnings: [], byteLength, manifestHash: manifest.integrity && manifest.integrity.manifestSha256 || "" };
}

function migrateEvidenceSession(value, now = Date.now()) {
  if (!value || typeof value !== "object") fail("EVIDENCE_STRUCTURE_INVALID", "旧版证据会话不是对象");
  const schemaName = typeof value.schema === "string" ? value.schema : value.schema && value.schema.name;
  const version = typeof value.schema === "object" ? Number(value.schema.version) : schemaName === "control-atlas-evidence-session-v0" ? 0 : NaN;
  if (schemaName === EVIDENCE_SESSION_SCHEMA && version > EVIDENCE_SESSION_VERSION) fail("EVIDENCE_VERSION_NEWER", `未知的新版本 ${version}，为避免错误解释已拒绝`);
  if (!(version === 0 && [EVIDENCE_SESSION_SCHEMA, "control-atlas-evidence-session-v0"].includes(schemaName))) fail("EVIDENCE_VERSION_UNSUPPORTED", "旧版证据会话不能在不改变字段含义的前提下迁移");
  return createEvidenceSession({
    producer: value.producer || value.schema && value.schema.producer,
    createdAt: value.createdAt || value.schema && value.schema.createdAt,
    migrationFrom: `${schemaName}@0`,
    scope: value.scope || { page: value.page, module: value.module, title: value.title, productBoundary: value.boundary, disclosureState: value.disclosureState },
    inputs: value.inputs,
    model: value.model,
    execution: value.execution,
    results: value.results,
    sources: value.sources,
    attachments: value.attachments,
    replay: value.replay || { pageRoute: value.page },
    note: value.note,
    lifecycle: value.lifecycle,
  }, now);
}

function parseEvidenceSession(serialized, options = {}) {
  const byteLength = serializedBytes(serialized);
  if (byteLength > MAX_MANIFEST_BYTES) fail("EVIDENCE_SIZE_LIMIT", "证据会话清单超过 512 KiB");
  let parsed;
  try { parsed = typeof serialized === "string" ? JSON.parse(serialized) : cloneJson(serialized); }
  catch (error) { fail("EVIDENCE_JSON_INVALID", "证据会话 JSON 已损坏或无法解析"); }
  const schemaName = typeof parsed.schema === "string" ? parsed.schema : parsed.schema && parsed.schema.name;
  const version = parsed.schema && typeof parsed.schema === "object" ? Number(parsed.schema.version) : schemaName === "control-atlas-evidence-session-v0" ? 0 : NaN;
  let manifest = parsed;
  let migrated = false;
  if (schemaName === EVIDENCE_SESSION_SCHEMA && version === EVIDENCE_SESSION_VERSION) {
    // Current version; validate below without rewriting the signed content.
  } else if (version === 0 && [EVIDENCE_SESSION_SCHEMA, "control-atlas-evidence-session-v0"].includes(schemaName)) {
    manifest = migrateEvidenceSession(parsed, options.now);
    migrated = true;
  } else if (schemaName === EVIDENCE_SESSION_SCHEMA && version > EVIDENCE_SESSION_VERSION) fail("EVIDENCE_VERSION_NEWER", `未知的新版本 ${version}，为避免错误解释已拒绝`);
  else fail("EVIDENCE_SCHEMA_UNKNOWN", `不支持的证据 schema：${schemaName || "缺失"}`);
  const validation = validateEvidenceSession(manifest, options);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  return { manifest, migrated, validation };
}

function buildEvidenceNoteDraft(manifest) {
  const validation = validateEvidenceSession(manifest);
  if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  const refusals = Array.isArray(manifest.results.refusalReasons) ? manifest.results.refusalReasons : [];
  const charts = Array.isArray(manifest.results.chartSummaries) ? manifest.results.chartSummaries : [];
  const sourceIds = manifest.sources.map((item) => item.id).filter(Boolean);
  const markdown = [
    `# ${manifest.scope.title}`,
    "",
    `证据会话：${manifest.integrity.manifestSha256}`,
    `契约：${manifest.schema.name}@${manifest.schema.version}`,
    `生产者：${manifest.schema.producer}`,
    `创建时间：${manifest.schema.createdAt}`,
    `回放：${manifest.replay.pageRoute}`,
    "",
    "## 参数、单位与列映射复核",
    "",
    manifest.inputs.length ? manifest.inputs.map((item) => `- ${item.name} · ${item.byteLength} bytes · ${item.sha256 || "未提供哈希"}`).join("\n") : "未登记外部输入。",
    "",
    "## 图表与结果摘要",
    "",
    charts.length ? charts.map((item) => `- ${typeof item === "string" ? item : JSON.stringify(item)}`).join("\n") : "待补充人工解读。",
    "",
    "## 拒绝原因与验证边界",
    "",
    refusals.length ? refusals.map((item) => `- ${item}`).join("\n") : "未登记拒绝原因；仍须按产品边界解释。",
    "",
    manifest.scope.productBoundary,
    "",
    "## 来源",
    "",
    sourceIds.length ? sourceIds.map((id) => `- ${id}`).join("\n") : "待核对来源。",
    "",
    "## 我的复核结论",
    "",
  ].join("\n");
  return {
    title: `证据会话 · ${manifest.scope.title}`,
    category: "数据分析",
    tagsText: "证据会话, 可复现, 待复核",
    markdown,
    evidenceSessionRef: {
      schemaName: manifest.schema.name,
      schemaVersion: manifest.schema.version,
      manifestSha256: manifest.integrity.manifestSha256,
      producer: manifest.schema.producer,
      createdAt: manifest.schema.createdAt,
      replayRoute: manifest.replay.pageRoute,
      attachmentNames: manifest.attachments.map((item) => item.name),
    },
  };
}

module.exports = {
  CANONICALIZATION,
  EVIDENCE_SESSION_SCHEMA,
  EVIDENCE_SESSION_VERSION,
  EvidenceSessionError,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_MANIFEST_BYTES,
  buildEvidenceNoteDraft,
  canonicalJson,
  createEvidenceSession,
  hashManifest,
  migrateEvidenceSession,
  parseEvidenceSession,
  scanForbidden,
  serializedBytes,
  validateEvidenceSession,
};


