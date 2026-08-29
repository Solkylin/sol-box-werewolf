"use strict";

// A2 keeps local material identity separate from the URL/source registry. The
// module is deliberately dependency-light; the hash helper is loaded lazily to
// avoid a cycle with controlSourceProcessing.
const SOURCE_MATERIAL_SCHEMA = "control-atlas-source-material-v1";
const MATERIAL_FORMATS = Object.freeze(["txt", "md", "json", "csv", "srt", "vtt", "pdf", "unknown"]);
const PARSE_STATUSES = Object.freeze(["未解析", "已解析", "仅元数据", "解析失败"]);
const CHANGE_STATUSES = Object.freeze(["unknown", "new", "unchanged", "changed"]);
const CONTENT_KINDS = Object.freeze(["card", "dive", "experiment", "tool"]);

function text(value, fallback = "", maxLength = 500) {
  const result = String(value == null ? "" : value).replace(/\r/g, "").trim();
  return result ? Array.from(result).slice(0, maxLength).join("") : fallback;
}

function unique(values, maxItems = 32, maxLength = 120) {
  const result = [];
  for (const value of Array.isArray(values) ? values : []) {
    const normalized = text(value, "", maxLength);
    if (normalized && !result.includes(normalized)) result.push(normalized);
    if (result.length >= maxItems) break;
  }
  return result;
}

function sha256(value) {
  // eslint-disable-next-line global-require
  return require("./controlSourceProcessing").sha256(value);
}

function basename(value) {
  const normalized = text(value, "未命名材料", 300).replace(/\\/g, "/");
  return normalized.split("/").filter(Boolean).pop() || "未命名材料";
}

function materialFormat(name, declaredFormat) {
  const declared = text(declaredFormat).toLowerCase().replace(/^\./, "");
  if (MATERIAL_FORMATS.includes(declared)) return declared;
  const match = basename(name).toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  const extension = match ? match[1] : "unknown";
  return MATERIAL_FORMATS.includes(extension) ? extension : "unknown";
}

function materialIdFor({ sourceId = "", sourceCandidateId = "", name = "", path = "" } = {}) {
  const source = text(sourceId || sourceCandidateId, "unlinked", 160).toLowerCase();
  // The local absolute path is intentionally excluded: moving a file must not
  // manufacture a new identity. File name remains a human-auditable locator.
  const stableName = basename(name || path).toLowerCase();
  return `material:${sha256(`${source}|${stableName}`).slice(0, 24)}`;
}

function compareMaterialHashes(previousHash, currentHash) {
  const previous = /^[a-f0-9]{64}$/i.test(String(previousHash || "")) ? String(previousHash).toLowerCase() : "";
  const current = /^[a-f0-9]{64}$/i.test(String(currentHash || "")) ? String(currentHash).toLowerCase() : "";
  if (!current) return { status: "unknown", previousHash: previous, currentHash: current };
  if (!previous) return { status: "new", previousHash: previous, currentHash: current };
  return { status: previous === current ? "unchanged" : "changed", previousHash: previous, currentHash: current };
}

function decodeUtf8(data) {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) {
    try {
      if (typeof TextDecoder === "function") return new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch (error) { return null; }
  }
  return null;
}

function assessParse(format, data, byteLength = 0) {
  if (format === "pdf") return { status: "仅元数据", warnings: ["PDF 仅记录文件身份和人工页码定位；本机层不执行 OCR 或正文解析。"], errors: [] };
  const source = decodeUtf8(data);
  if (data == null || (!source && byteLength > 0)) return { status: "仅元数据", warnings: ["材料字节已记录，但当前运行时未执行安全文本解析。"], errors: [] };
  if (format === "json") {
    try { JSON.parse(source || ""); return { status: "已解析", warnings: [], errors: [] }; }
    catch (error) { return { status: "解析失败", warnings: [], errors: ["JSON 语法无效，未提取正文。"] }; }
  }
  if (["csv", "srt", "vtt"].includes(format) && !(source || "").trim()) {
    return { status: "解析失败", warnings: [], errors: [`${format.toUpperCase()} 材料为空，未建立列或时间段。`] };
  }
  return { status: "已解析", warnings: [], errors: [] };
}

function normalizeLocator(value) {
  const item = value && typeof value === "object" ? value : {};
  return {
    kind: text(item.kind, "file", 40),
    location: text(item.location, "待补充", 300),
    page: text(item.page, "", 40),
    timestamp: text(item.timestamp, "", 80),
    note: text(item.note, "", 300),
  };
}

function normalizeMaterial(value) {
  const source = value && typeof value === "object" ? value : {};
  const name = basename(source.name || source.path);
  const sourceCandidateId = text(source.sourceCandidateId, "", 120);
  const sourceId = text(source.sourceId, sourceCandidateId, 160);
  const contentHash = /^[a-f0-9]{64}$/i.test(String(source.contentHash || "")) ? String(source.contentHash).toLowerCase() : "";
  const previousContentHash = /^[a-f0-9]{64}$/i.test(String(source.previousContentHash || "")) ? String(source.previousContentHash).toLowerCase() : "";
  const comparison = compareMaterialHashes(previousContentHash, contentHash);
  const parseStatus = PARSE_STATUSES.includes(source.parseStatus) ? source.parseStatus : (contentHash ? "仅元数据" : "未解析");
  const reviewStatus = text(source.reviewStatus, "未复核", 30);
  return {
    schema: SOURCE_MATERIAL_SCHEMA,
    materialId: /^material:[a-f0-9]{24}$/i.test(String(source.materialId || ""))
      ? String(source.materialId).toLowerCase()
      : materialIdFor({ sourceId, sourceCandidateId, name, path: source.path }),
    sourceId,
    sourceCandidateId,
    name,
    path: text(source.path, "", 500),
    format: materialFormat(name, source.format),
    sourceVersion: text(source.sourceVersion, "待核对", 120),
    contentHash,
    previousContentHash,
    hashAlgorithm: contentHash ? "SHA-256" : "未生成",
    byteLength: Number.isFinite(Number(source.byteLength)) && Number(source.byteLength) >= 0 ? Math.floor(Number(source.byteLength)) : 0,
    parseStatus,
    reviewStatus,
    changeStatus: CHANGE_STATUSES.includes(source.changeStatus) ? source.changeStatus : comparison.status,
    licenseEvidence: text(source.licenseEvidence, "待核对：需要人工查看原页面许可证或使用条款", 500),
    evidenceLocators: (Array.isArray(source.evidenceLocators) ? source.evidenceLocators : []).slice(0, 16).map(normalizeLocator),
    processingSteps: unique(source.processingSteps, 16, 160),
    warnings: unique(source.warnings, 12, 300),
    errors: unique(source.errors, 12, 300),
    importedAt: Number(source.importedAt) || 0,
    updatedAt: Number(source.updatedAt) || 0,
  };
}

function createOfflineMaterial({ sourceId = "", sourceCandidateId = "", name = "", path = "", data = null, byteLength = 0, sourceVersion = "", licenseEvidence = "", evidenceLocators = [], previousMaterial = null, reviewStatus = "待人工复核", processingSteps = [] } = {}) {
  const hasData = data !== null && data !== undefined;
  const bytes = hasData ? require("./controlSourceProcessing").bytesOf(data) : null;
  const contentHash = bytes ? sha256(bytes) : "";
  const comparison = compareMaterialHashes(previousMaterial && previousMaterial.contentHash, contentHash);
  const format = materialFormat(name || path);
  const parsed = assessParse(format, data, bytes ? bytes.length : byteLength);
  const now = Date.now();
  return normalizeMaterial({
    sourceId,
    sourceCandidateId,
    name,
    path,
    format,
    sourceVersion: sourceVersion || (contentHash ? `content-${contentHash.slice(0, 12)}` : "待核对"),
    contentHash,
    previousContentHash: previousMaterial && previousMaterial.contentHash,
    changeStatus: comparison.status,
    byteLength: bytes ? bytes.length : Number(byteLength) || 0,
    parseStatus: parsed.status,
    reviewStatus,
    licenseEvidence,
    evidenceLocators,
    processingSteps: [...processingSteps, hasData ? "离线读取并计算 SHA-256" : "未读取正文，仅登记材料元数据"],
    warnings: ["哈希只证明导入字节身份；许可证、事实和引用定位仍需人工复核。", ...parsed.warnings],
    errors: parsed.errors,
    importedAt: now,
    updatedAt: now,
  });
}

function contentRefs(record = {}) {
  const refs = [];
  for (const kind of CONTENT_KINDS) {
    const key = kind === "card" ? "mappedCards" : kind === "dive" ? "mappedDeepDives" : kind === "experiment" ? "mappedExperiments" : "mappedTools";
    for (const id of unique(record[key], 64, 120)) refs.push({ kind, id });
  }
  return refs;
}

function buildSourceImpactIndex(records = []) {
  const index = {};
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || !record.id) continue;
    const refs = contentRefs(record);
    index[String(record.id)] = {
      sourceId: String(record.id),
      verificationStatus: text(record.verificationStatus, "未核对", 30),
      refs,
    };
  }
  return index;
}

function queryMaterialImpact({ material = {}, sourceRecord = null, sourceRecords = [], candidate = null } = {}) {
  const normalized = normalizeMaterial(material);
  const index = buildSourceImpactIndex(sourceRecords);
  const matches = [];
  const possible = [sourceRecord, candidate].filter(Boolean);
  for (const item of possible) {
    const id = String(item.id || normalized.sourceId || normalized.sourceCandidateId || "");
    const indexed = index[id];
    const refs = indexed ? indexed.refs : contentRefs(item);
    matches.push({ sourceId: id, verificationStatus: text(item.verificationStatus, "未核对", 30), refs });
  }
  const refs = [];
  const sourceIds = [];
  for (const match of matches) {
    if (match.sourceId && !sourceIds.includes(match.sourceId)) sourceIds.push(match.sourceId);
    for (const ref of match.refs) if (!refs.some((item) => item.kind === ref.kind && item.id === ref.id)) refs.push(ref);
  }
  const sourceVerified = matches.length > 0 && matches.every((item) => item.verificationStatus === "已核对");
  const reviewVerified = normalized.reviewStatus === "已复核";
  return {
    schema: "control-atlas-source-impact-v1",
    materialId: normalized.materialId,
    sourceIds,
    changeStatus: normalized.changeStatus,
    affectedContent: refs,
    affectedCount: refs.length,
    relationStatus: sourceVerified && reviewVerified ? "formal-eligible" : "candidate-only",
    formalRelationsAllowed: sourceVerified && reviewVerified,
    boundary: "影响查询是只读映射；材料变化不会自动改写 supports/cites，未核对来源不能晋级正式关系。",
  };
}

function buildMaterialProcessingPatch(material, existingMaterials = [], impact = null) {
  const normalized = normalizeMaterial(material);
  const materials = [...(Array.isArray(existingMaterials) ? existingMaterials : [])]
    .filter((item) => normalizeMaterial(item).materialId !== normalized.materialId)
    .concat(normalized).slice(-16);
  return { material: normalized, materials, impact };
}

function queryCandidateMaterialImpact(material, item) {
  return queryMaterialImpact({ material, candidate: {
    id: item.id,
    verificationStatus: item.status || item.verificationStatus,
    mappedCards: item.mapped && item.mapped.cards || item.mappedCards,
    mappedDeepDives: item.mapped && item.mapped.dives || item.mappedDeepDives,
    mappedExperiments: item.mapped && item.mapped.experiments || item.mappedExperiments,
    mappedTools: item.mapped && item.mapped.tools || item.mappedTools,
  } });
}

function buildMaterialImportPatch(candidateId, item, file, bytes, previousMaterials = []) {
  const name = file && (file.name || file.path);
  const material = createOfflineMaterial({
    sourceCandidateId: candidateId,
    name,
    path: file && file.path,
    data: bytes && bytes.data,
    byteLength: bytes && bytes.size,
    previousMaterial: (Array.isArray(previousMaterials) ? previousMaterials : []).find((entry) => entry.name === name),
    processingSteps: [`用户主动选择本机材料：${file && (file.name || "未命名文件")}`],
    evidenceLocators: [{ kind: "file", location: name, note: "本机材料文件名；内容仍待人工复核" }],
  });
  return buildMaterialProcessingPatch(material, previousMaterials, queryCandidateMaterialImpact(material, item));
}

module.exports = {
  CHANGE_STATUSES,
  CONTENT_KINDS,
  MATERIAL_FORMATS,
  PARSE_STATUSES,
  SOURCE_MATERIAL_SCHEMA,
  assessParse,
  buildSourceImpactIndex,
  buildMaterialProcessingPatch,
  compareMaterialHashes,
  createOfflineMaterial,
  materialFormat,
  materialIdFor,
  normalizeMaterial,
  queryMaterialImpact,
  queryCandidateMaterialImpact,
  buildMaterialImportPatch,
};


