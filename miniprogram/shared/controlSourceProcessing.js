"use strict";

const SOURCE_PROCESSING_SCHEMA = "control-atlas-source-processing-v1";
const PROCESSING_STATUSES = Object.freeze(["未导入", "仅元数据", "已导入待复核", "复核中", "已复核", "处理失败"]);
const REVIEW_STATUSES = Object.freeze(["未复核", "待人工复核", "部分复核", "已复核", "复核失败"]);
const HASH_ALGORITHM = "SHA-256";

function text(value, fallback = "", maxLength = 500) {
  const result = String(value == null ? "" : value).replace(/\r/g, "").trim();
  return result ? Array.from(result).slice(0, maxLength).join("") : fallback;
}

function unique(values, maxItems = 12, maxLength = 300) {
  const result = [];
  for (const value of Array.isArray(values) ? values : []) {
    const normalized = text(value, "", maxLength);
    if (normalized && !result.includes(normalized)) result.push(normalized);
    if (result.length >= maxItems) break;
  }
  return result;
}

function utf8ByteLength(value, limit = Infinity) {
  const input = String(value == null ? "" : value);
  const maximum = Number.isFinite(Number(limit)) && Number(limit) >= 0 ? Number(limit) : Infinity;
  let length = 0;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code < 0x80) length += 1;
    else if (code < 0x800) length += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < input.length) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { length += 4; index += 1; }
      else length += 3;
    } else length += 3;
    if (length > maximum) return length;
  }
  return length;
}

function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  const input = String(value == null ? "" : value);
  const bytes = new Uint8Array(utf8ByteLength(input));
  let offset = 0;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code < 0x80) bytes[offset++] = code;
    else if (code < 0x800) { bytes[offset++] = 0xc0 | (code >> 6); bytes[offset++] = 0x80 | (code & 0x3f); }
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < input.length) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const point = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes[offset++] = 0xf0 | (point >> 18); bytes[offset++] = 0x80 | ((point >> 12) & 0x3f); bytes[offset++] = 0x80 | ((point >> 6) & 0x3f); bytes[offset++] = 0x80 | (point & 0x3f);
        index += 1;
      } else { bytes[offset++] = 0xe0 | (code >> 12); bytes[offset++] = 0x80 | ((code >> 6) & 0x3f); bytes[offset++] = 0x80 | (code & 0x3f); }
    } else { bytes[offset++] = 0xe0 | (code >> 12); bytes[offset++] = 0x80 | ((code >> 6) & 0x3f); bytes[offset++] = 0x80 | (code & 0x3f); }
  }
  return bytes;
}

function rotr(value, bits) { return (value >>> bits) | (value << (32 - bits)); }

// Small dependency-free SHA-256 fallback for offline Mini Program file/text evidence.
function sha256(value) {
  const input = bytesOf(value);
  const bitLength = input.length * 8;
  const paddedLength = ((input.length + 9 + 63) >> 6) << 6;
  const bytes = new Uint8Array(paddedLength);
  bytes.set(input);
  bytes[input.length] = 0x80;
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  bytes[paddedLength - 8] = high >>> 24;
  bytes[paddedLength - 7] = high >>> 16;
  bytes[paddedLength - 6] = high >>> 8;
  bytes[paddedLength - 5] = high;
  bytes[paddedLength - 4] = low >>> 24;
  bytes[paddedLength - 3] = low >>> 16;
  bytes[paddedLength - 2] = low >>> 8;
  bytes[paddedLength - 1] = low;
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let h0 = 0x6a09e667; let h1 = 0xbb67ae85; let h2 = 0x3c6ef372; let h3 = 0xa54ff53a;
  let h4 = 0x510e527f; let h5 = 0x9b05688c; let h6 = 0x1f83d9ab; let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const position = offset + index * 4;
      w[index] = ((bytes[position] << 24) | (bytes[position + 1] << 16) | (bytes[position + 2] << 8) | bytes[position + 3]) >>> 0;
    }
    for (let index = 16; index < 64; index += 1) {
      const x = w[index - 15]; const y = w[index - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[index] = (w[index - 16] + s0 + w[index - 7] + s1) >>> 0;
    }
    let a = h0; let b = h1; let c = h2; let d = h3; let e = h4; let f = h5; let g = h6; let hh = h7;
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + k[index] + w[index]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + hh) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((value) => value.toString(16).padStart(8, "0")).join("");
}

function normalizeLocator(value) {
  const item = value && typeof value === "object" ? value : {};
  return {
    kind: text(item.kind, "manual-note", 40),
    location: text(item.location, "待补充", 300),
    page: text(item.page, "", 40),
    timestamp: text(item.timestamp, "", 80),
    url: text(item.url, "", 1000),
    note: text(item.note, "", 300),
  };
}

function normalizeProcessing(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const material = source.material && typeof source.material === "object"
    ? require("./controlSourceMaterialGovernance").normalizeMaterial(source.material) : null;
  const processingStatus = PROCESSING_STATUSES.includes(source.processingStatus) ? source.processingStatus : "未导入";
  const reviewStatus = REVIEW_STATUSES.includes(source.reviewStatus) ? source.reviewStatus : "未复核";
  const contentHash = /^[a-f0-9]{64}$/i.test(String(source.contentHash || "")) ? String(source.contentHash).toLowerCase() : "";
  return {
    schema: SOURCE_PROCESSING_SCHEMA,
    processingStatus,
    reviewStatus,
    hashAlgorithm: contentHash ? HASH_ALGORITHM : "未生成",
    contentHash: contentHash || (material && material.contentHash) || "",
    byteLength: Number.isFinite(Number(source.byteLength)) && Number(source.byteLength) >= 0 ? Math.floor(Number(source.byteLength)) : (material && material.byteLength) || 0,
    sourceVersion: text(source.sourceVersion || (material && material.sourceVersion), "待核对", 120),
    licenseEvidence: text(source.licenseEvidence, "待核对：需要人工查看原页面许可证或使用条款", 500),
    evidenceLocators: (Array.isArray(source.evidenceLocators) ? source.evidenceLocators : []).slice(0, 16).map(normalizeLocator),
    materialIds: unique(source.materialIds, 16, 120),
    processingSteps: unique(source.processingSteps, 16, 160),
    warnings: unique(source.warnings, 12, 300),
    errors: unique(source.errors, 12, 300),
    importedAt: Number(source.importedAt) || 0,
    processedAt: Number(source.processedAt) || 0,
    // A single canonical material record is retained alongside the legacy
    // materialIds list so old backups remain readable during A2 migration.
    material,
    materials: (Array.isArray(source.materials) ? source.materials : material ? [material] : [])
      .slice(0, 16)
      .map((item) => require("./controlSourceMaterialGovernance").normalizeMaterial(item)),
    materialId: text(source.materialId || (material && material.materialId), "", 80),
    parseStatus: text(source.parseStatus || (material && material.parseStatus), "未解析", 30),
    changeStatus: text(source.changeStatus || (material && material.changeStatus), "unknown", 20),
    impact: source.impact && typeof source.impact === "object" ? source.impact : null,
  };
}

function createOfflineProcessing({ data, byteLength, sourceVersion, licenseEvidence, evidenceLocators, materialIds, processingSteps, material } = {}) {
  const bytes = data == null ? null : bytesOf(data);
  const hash = bytes ? sha256(bytes) : "";
  const now = Date.now();
  return normalizeProcessing({
    processingStatus: bytes ? "已导入待复核" : "仅元数据",
    reviewStatus: "待人工复核",
    contentHash: hash,
    byteLength: bytes ? bytes.length : Number(byteLength) || 0,
    sourceVersion,
    licenseEvidence,
    evidenceLocators,
    materialIds,
    processingSteps: [...(processingSteps || []), bytes ? "离线读取并计算 SHA-256" : "未读取正文，仅登记元数据"],
    warnings: ["离线导入不等于内容、许可证或事实已核验。"],
    importedAt: now,
    processedAt: now,
    material,
    materialId: material && material.materialId,
    parseStatus: material && material.parseStatus,
    changeStatus: material && material.changeStatus,
  });
}

module.exports = {
  HASH_ALGORITHM,
  PROCESSING_STATUSES,
  REVIEW_STATUSES,
  SOURCE_PROCESSING_SCHEMA,
  bytesOf,
  createOfflineProcessing,
  normalizeLocator,
  normalizeProcessing,
  sha256,
  utf8ByteLength,
};


