"use strict";

const HANDOFF_SCHEMA = "control-atlas-uncertainty-handoff-v1";
const STORAGE_KEY = "control_atlas_uncertainty_handoff_v1";
const HANDOFF_TTL_MS = 30 * 60 * 1000;
const FORBIDDEN_KEYS = Object.freeze(["truth", "private", "answer", "hidden", "generatorcomparison", "sourceids", "score", "userrank", "learningprogress"]);

function cleanText(value, limit = 180) { return String(value == null ? "" : value).trim().slice(0, limit); }
function finite(value) { return Number.isFinite(Number(value)); }
function cleanNumber(value) { return finite(value) ? Number(value) : null; }
function containsForbiddenKey(value) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) => FORBIDDEN_KEYS.includes(String(key).toLowerCase().replace(/[^a-z]/g, "")) || containsForbiddenKey(child));
}
function cleanInterval(interval) { return Array.isArray(interval) && interval.length === 2 && interval.every(finite) ? interval.map(Number) : null; }
function cleanParameter(item) {
  return { key: cleanText(item.key, 60), label: cleanText(item.label || item.key, 80), unit: cleanText(item.unit || "unknown", 40), value: cleanNumber(item.value), standardError: cleanNumber(item.standardError), analyticInterval95: cleanInterval(item.interval95), bootstrapInterval95: cleanInterval(item.bootstrapInterval95), method: cleanText(item.method || "", 120) };
}
function cleanHyper(value) {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).slice(0, 12).map(([key, item]) => [cleanText(key, 60), Array.isArray(item) ? item.map((entry) => cleanText(entry, 60)).slice(0, 8) : finite(item) ? Number(item) : cleanText(item, 80)]));
}
function cleanCandidate(candidate) {
  return { familyId: cleanText(candidate.familyId, 60), hyper: cleanHyper(candidate.hyper), parameters: (candidate.parameters || []).map(cleanParameter), derivedParameters: (candidate.derivedParameters || []).map(cleanParameter), validationRmse: cleanNumber(candidate.validation && candidate.validation.rmse), predictionMode: cleanText(candidate.validation && candidate.validation.predictionMode, 40) };
}

function buildUncertaintyHandoff(result, now = Date.now()) {
  if (!result || result.schema !== "control-atlas-identification-result-v1" || !result.selected) throw new Error("7C 当前没有可传播的盲态候选");
  const familyIds = [...new Set([result.selected.familyId, ...(result.equivalentFamilies || [])])];
  const models = (result.candidates || []).filter((candidate) => candidate.valid && familyIds.includes(candidate.familyId)).slice(0, 7).map(cleanCandidate);
  if (!models.length) models.push(cleanCandidate(result.selected));
  const createdAtMs = Number(now); const payload = {
    schema: HANDOFF_SCHEMA, createdAtMs, expiresAtMs: createdAtMs + HANDOFF_TTL_MS,
    sourceSchema: result.schema, sourceVersion: cleanText(result.version, 30), sourceMode: "7c-blind-result",
    publicCode: cleanText(result.provenance && result.provenance.publicCode, 60), dataClass: cleanText(result.dataClass, 80),
    conclusion: cleanText(result.conclusion, 80), conclusionLabel: cleanText(result.conclusionLabel, 120), reasons: (result.reasons || []).map((item) => cleanText(item, 220)).slice(0, 8),
    selectedFamilyId: cleanText(result.selected.familyId, 60), models,
    bootstrap: result.bootstrap ? { method: cleanText(result.bootstrap.method, 160), seed: cleanNumber(result.bootstrap.seed), repetitions: cleanNumber(result.bootstrap.repetitions), intervals: (result.bootstrap.intervals || []).map((item) => ({ key: cleanText(item.key, 60), median: cleanNumber(item.median), interval95: cleanInterval(item.interval95) })).filter((item) => item.interval95) } : null,
    profiles: (result.profiles || []).slice(0, 12).map((profile) => ({ key: cleanText(profile.key, 60), label: cleanText(profile.label, 100), method: cleanText(profile.method, 180), points: (profile.points || []).filter((point) => finite(point.value) && finite(point.deltaSse)).slice(0, 16).map((point) => ({ value: Number(point.value), deltaSse: Number(point.deltaSse) })) })),
    settings: { bootstrapSeed: cleanNumber(result.settings && result.settings.bootstrapSeed), trainEndExclusive: cleanNumber(result.settings && result.settings.trainEndExclusive), validationStartInclusive: cleanNumber(result.settings && result.settings.validationStartInclusive) },
    dataDiagnostics: { dt: cleanNumber(result.dataDiagnostics && result.dataDiagnostics.dt), nyquistHz: cleanNumber(result.dataDiagnostics && result.dataDiagnostics.nyquistHz), inputStd: cleanNumber(result.dataDiagnostics && result.dataDiagnostics.inputStd), validRows: cleanNumber(result.dataDiagnostics && result.dataDiagnostics.validRows) },
    provenance: { sourceSchema: cleanText(result.provenance && result.provenance.sourceSchema, 80), deterministicSource: result.provenance && result.provenance.deterministicSource === true, boundary: cleanText(result.provenance && result.provenance.boundary, 240) },
    dependenceStatus: "unknown-marginals-only", disclosure: "只交接 7C 盲态候选、边缘区间、bootstrap 区间、条件剖面和等价模型簇；不含内置生成参数、揭示对照、答案或用户评价。",
  };
  const validation = validateUncertaintyHandoff(payload, createdAtMs); if (!validation.valid) throw new Error(`7C→7E 交接契约失败：${validation.errors.join("; ")}`); return payload;
}

function validateUncertaintyHandoff(payload, now = Date.now()) {
  const errors = [];
  if (!payload || payload.schema !== HANDOFF_SCHEMA) errors.push("schema mismatch");
  if (!payload || payload.sourceSchema !== "control-atlas-identification-result-v1") errors.push("source schema mismatch");
  if (!payload || !finite(payload.createdAtMs) || !finite(payload.expiresAtMs) || payload.expiresAtMs - payload.createdAtMs !== HANDOFF_TTL_MS) errors.push("lifetime invalid");
  if (payload && (now < payload.createdAtMs - 60000 || now > payload.expiresAtMs)) errors.push("handoff expired");
  if (!payload || !payload.selectedFamilyId || !Array.isArray(payload.models) || !payload.models.length) errors.push("model cluster missing");
  if (payload && payload.models && payload.models.some((model) => !model.familyId || !model.parameters.length || model.parameters.some((item) => !item.key || !finite(item.value)))) errors.push("model parameter contract invalid");
  if (payload && payload.dependenceStatus !== "unknown-marginals-only") errors.push("dependence status must remain unknown");
  if (containsForbiddenKey(payload)) errors.push("private or supervisory field present");
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

function storageApi(storage) { const api = storage || (typeof wx !== "undefined" ? wx : null); if (!api || !api.getStorageSync || !api.setStorageSync || !api.removeStorageSync) throw new Error("同步存储接口不可用"); return api; }
function saveUncertaintyHandoff(payload, storage, now = Date.now()) { const validation = validateUncertaintyHandoff(payload, now); if (!validation.valid) throw new Error(`7C→7E 交接契约失败：${validation.errors.join("; ")}`); storageApi(storage).setStorageSync(STORAGE_KEY, payload); return `${payload.selectedFamilyId}-${payload.createdAtMs}`; }
function consumeUncertaintyHandoff(storage, now = Date.now()) { const api = storageApi(storage); const payload = api.getStorageSync(STORAGE_KEY); api.removeStorageSync(STORAGE_KEY); const validation = validateUncertaintyHandoff(payload, now); return validation.valid ? { ok: true, payload } : { ok: false, errors: validation.errors }; }

module.exports = { HANDOFF_SCHEMA, HANDOFF_TTL_MS, STORAGE_KEY, buildUncertaintyHandoff, consumeUncertaintyHandoff, saveUncertaintyHandoff, validateUncertaintyHandoff };


