"use strict";

const { sha256 } = require("./controlSourceProcessing");

const HANDOFF_SCHEMA = "control-atlas-dataset-handoff-v1";
const STORAGE_KEY = "control_atlas_dataset_handoff_v1";
const HANDOFF_TTL_MS = 30 * 60 * 1000;
const MAX_CSV_BYTES = 1024 * 1024;
const DATA_CLASSES = Object.freeze(["synthetic-simulated-teaching-data", "public-measured-data-excerpt"]);
const FORBIDDEN_KEYS = Object.freeze([
  "answer", "answers", "mechanism", "mechanisms", "rootcause", "groundtruth", "truth", "truthseries",
  "counterfactual", "counterfactualseries", "private", "hidden", "solution", "score", "selectedhypothesis", "hypotheses",
]);

function utf8ByteLength(value) {
  const text = String(value || "");
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xD800 && code <= 0xDBFF && index + 1 < text.length) { bytes += 4; index += 1; }
    else bytes += 3;
  }
  return bytes;
}

function containsForbiddenKey(value) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) => FORBIDDEN_KEYS.includes(String(key).toLowerCase().replace(/[^a-z]/g, "")) || containsForbiddenKey(child));
}

function cleanText(value, limit = 120) { return String(value || "").trim().slice(0, limit); }

function validateDatasetHandoff(payload, now = Date.now()) {
  const errors = [];
  if (!payload || payload.schema !== HANDOFF_SCHEMA) errors.push("schema mismatch");
  if (!payload || !DATA_CLASSES.includes(payload.dataClass)) errors.push("data class mismatch");
  if (!payload || !payload.csv || utf8ByteLength(payload.csv) > MAX_CSV_BYTES) errors.push("CSV missing or exceeds 1 MiB");
  if (!payload || !payload.name || !payload.publicCode || !payload.originLabel) errors.push("public metadata incomplete");
  if (!payload || !Number.isFinite(payload.createdAtMs) || !Number.isFinite(payload.expiresAtMs)) errors.push("lifetime metadata invalid");
  if (payload && payload.expiresAtMs - payload.createdAtMs !== HANDOFF_TTL_MS) errors.push("TTL mismatch");
  if (payload && (Number(now) < payload.createdAtMs - 60 * 1000 || Number(now) > payload.expiresAtMs)) errors.push("handoff expired or not active");
  const mapping = payload && payload.mapping;
  if (!mapping || !mapping.timeHeader || !mapping.valueHeader || !mapping.inputHeader) errors.push("column mapping incomplete");
  if (mapping && new Set([mapping.timeHeader, mapping.valueHeader, mapping.inputHeader]).size !== 3) errors.push("column mapping must use three distinct headers");
  const headers = payload && payload.csv ? String(payload.csv).split(/\r?\n/, 1)[0].split(",") : [];
  if (mapping && [mapping.timeHeader, mapping.valueHeader, mapping.inputHeader].some((header) => !headers.includes(header))) errors.push("mapped header missing from CSV");
  if (payload && payload.dataClass === "public-measured-data-excerpt") {
    const provenance = payload.provenance;
    if (!provenance || !provenance.sourceId || !provenance.title || !/^https:\/\//.test(provenance.url || "") || !provenance.license || !provenance.sourceUse) errors.push("public provenance incomplete");
    if (!provenance || !/^[a-f0-9]{64}$/.test(provenance.excerptSha256 || "") || provenance.excerptSha256 !== sha256(payload.csv || "")) errors.push("public excerpt hash mismatch");
  }
  if (payload && payload.dataClass === "synthetic-simulated-teaching-data" && payload.provenance != null) errors.push("synthetic handoff must not carry public provenance");
  if (containsForbiddenKey(payload)) errors.push("private diagnostic field present");
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

function buildDatasetHandoff(input, now = Date.now()) {
  if (!input || containsForbiddenKey(input)) throw new Error("交接输入不得携带根因、隐藏真值、答案或评分");
  if (input.dataClass != null && !DATA_CLASSES.includes(input.dataClass)) throw new Error("数据交接类别不受支持");
  const createdAtMs = Number(now);
  const mapping = {
    timeHeader: cleanText(input.mapping && input.mapping.timeHeader, 80),
    valueHeader: cleanText(input.mapping && input.mapping.valueHeader, 80),
    inputHeader: cleanText(input.mapping && input.mapping.inputHeader, 80),
  };
  const dataClass = DATA_CLASSES.includes(input.dataClass) ? input.dataClass : "synthetic-simulated-teaching-data";
  const provenance = dataClass === "public-measured-data-excerpt" ? {
    sourceId: cleanText(input.provenance && input.provenance.sourceId, 120),
    title: cleanText(input.provenance && input.provenance.title, 180),
    url: cleanText(input.provenance && input.provenance.url, 500),
    license: cleanText(input.provenance && input.provenance.license, 300),
    sourceUse: cleanText(input.provenance && input.provenance.sourceUse, 40),
    excerptSha256: cleanText(input.provenance && input.provenance.excerptSha256, 64).toLowerCase(),
  } : null;
  const payload = {
    schema: HANDOFF_SCHEMA,
    handoffId: `${cleanText(input.publicCode, 32).replace(/[^A-Za-z0-9_-]/g, "-")}-${createdAtMs}`,
    dataClass,
    createdAtMs,
    expiresAtMs: createdAtMs + HANDOFF_TTL_MS,
    name: cleanText(input.name, 100),
    publicCode: cleanText(input.publicCode, 32),
    originLabel: cleanText(input.originLabel, 120),
    csv: String(input.csv || ""),
    mapping,
    provenance,
    disclosure: dataClass === "public-measured-data-excerpt"
      ? "仅交接已登记来源与 SHA-256 的公开实测摘录；不把它声明为本项目实测、设备验证、因果结论或安全结论。"
      : "仅交接公开合成 CSV 与列映射；不含根因、隐藏真值、答案、用户选择或评分。",
  };
  const validation = validateDatasetHandoff(payload, createdAtMs);
  if (!validation.valid) throw new Error(`数据交接契约失败：${validation.errors.join("; ")}`);
  return payload;
}

function storageApi(storage) {
  const api = storage || (typeof wx !== "undefined" ? wx : null);
  if (!api || !api.getStorageSync || !api.setStorageSync || !api.removeStorageSync) throw new Error("同步存储接口不可用");
  return api;
}

function saveDatasetHandoff(payload, storage, now = Date.now()) {
  const validation = validateDatasetHandoff(payload, now);
  if (!validation.valid) throw new Error(`数据交接契约失败：${validation.errors.join("; ")}`);
  storageApi(storage).setStorageSync(STORAGE_KEY, payload);
  return payload.handoffId;
}

function consumeDatasetHandoff(storage, now = Date.now()) {
  const api = storageApi(storage);
  const payload = api.getStorageSync(STORAGE_KEY);
  api.removeStorageSync(STORAGE_KEY);
  const validation = validateDatasetHandoff(payload, now);
  return validation.valid ? { ok: true, payload } : { ok: false, errors: validation.errors };
}

module.exports = {
  DATA_CLASSES, HANDOFF_SCHEMA, HANDOFF_TTL_MS, MAX_CSV_BYTES, STORAGE_KEY,
  buildDatasetHandoff, consumeDatasetHandoff, saveDatasetHandoff, utf8ByteLength, validateDatasetHandoff,
};


