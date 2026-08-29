"use strict";

const HANDOFF_SCHEMA = "control-atlas-robust-performance-handoff-v1";
const STORAGE_KEY = "controlAtlasRobustPerformanceHandoffV1";
const TTL_MS = 15 * 60 * 1000;
const SOURCE_SCHEMA = "control-atlas-stage-8b-identification-result-v1";

function finite(value) { return Number.isFinite(Number(value)); }
function cleanText(value, limit = 100) { return String(value == null ? "" : value).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, limit); }
function forbidden(value) { return /"(?:private|truth|answer|score|rank|mastery|progress|streak|abilityRadar)"\s*:/i.test(JSON.stringify(value || {})); }
function cleanMap(value, limit = 12) { return Object.fromEntries(Object.entries(value || {}).slice(0, limit).filter(([, item]) => finite(item) || typeof item === "boolean").map(([key, item]) => [cleanText(key, 50), typeof item === "boolean" ? item : Number(item)])); }

function buildRobustPerformanceHandoff(result, now = Date.now()) {
  if (!result || result.schema !== SOURCE_SCHEMA || !result.selected) throw new Error("8B 当前没有通过门禁的模型可交给 8C");
  const joint = result.jointUncertainty; if (!joint || !Array.isArray(joint.samples) || joint.samples.length < 16) throw new Error("8B 有限联合样本不足");
  const createdAtMs = Number(now); const definitions = joint.parameterDefinitions.slice(0, 8).map((item) => ({ key: cleanText(item.key, 50), label: cleanText(item.label, 80), unit: cleanText(item.unit, 40), support: item.support.map(Number) })); const keys = definitions.map((item) => item.key);
  const payload = {
    schema: HANDOFF_SCHEMA, createdAtMs, expiresAtMs: createdAtMs + TTL_MS, sourceSchema: result.schema, sourceVersion: cleanText(result.version, 20), sourceMode: cleanText(result.mode, 30),
    selectedModelId: cleanText(result.selected.id, 80), modelFamily: cleanText(result.selected.family, 80), validation: cleanMap(result.selected.validation), residualDiagnostics: cleanMap(result.selected.residualDiagnostics),
    parameterDefinitions: definitions, jointSamples: joint.samples.slice(0, 32).map((sample, index) => ({ sampleId: cleanText(sample.sampleId || `J${index + 1}`, 30), parameters: Object.fromEntries(keys.map((key) => [key, Number(sample.parameters[key])])) })),
    probabilityCalibrated: false, formalCoverageGuarantee: false, eligibleForAnalyticCertificate: false,
    disclosure: "只交接 8B 已通过候选的验证/残差摘要和有限联合样本；8C 仅将其作为来源上下文，不把有限样本当概率分布或解析鲁棒证书。",
  };
  const validation = validateRobustPerformanceHandoff(payload, createdAtMs); if (!validation.valid) throw new Error(`8B→8C 交接拒绝：${validation.errors.join("; ")}`); return payload;
}

function validateRobustPerformanceHandoff(payload, now = Date.now()) {
  const errors = []; if (!payload || payload.schema !== HANDOFF_SCHEMA || payload.sourceSchema !== SOURCE_SCHEMA) errors.push("schema mismatch");
  if (!payload || !finite(payload.createdAtMs) || !finite(payload.expiresAtMs) || payload.expiresAtMs - payload.createdAtMs !== TTL_MS) errors.push("lifetime invalid");
  if (payload && (now < payload.createdAtMs - 60000 || now > payload.expiresAtMs)) errors.push("handoff expired");
  const count = payload && Array.isArray(payload.parameterDefinitions) ? payload.parameterDefinitions.length : 0; if (!count || !payload.selectedModelId) errors.push("model context missing");
  if (!payload || !Array.isArray(payload.jointSamples) || payload.jointSamples.length < 16 || payload.jointSamples.some((sample) => Object.keys(sample.parameters || {}).length !== count || Object.values(sample.parameters || {}).some((value) => !finite(value)))) errors.push("joint samples invalid");
  if (payload && (payload.probabilityCalibrated !== false || payload.formalCoverageGuarantee !== false || payload.eligibleForAnalyticCertificate !== false)) errors.push("claim boundary invalid");
  if (forbidden(payload)) errors.push("private or assessment field present"); return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

function saveRobustPerformanceHandoff(payload) { const validation = validateRobustPerformanceHandoff(payload); if (!validation.valid) throw new Error(validation.errors.join("; ")); wx.setStorageSync(STORAGE_KEY, payload); }
function consumeRobustPerformanceHandoff(now = Date.now()) { const payload = wx.getStorageSync(STORAGE_KEY); wx.removeStorageSync(STORAGE_KEY); const validation = validateRobustPerformanceHandoff(payload, now); return validation.valid ? { ok: true, payload } : { ok: false, errors: validation.errors }; }

module.exports = { HANDOFF_SCHEMA, STORAGE_KEY, TTL_MS, buildRobustPerformanceHandoff, validateRobustPerformanceHandoff, saveRobustPerformanceHandoff, consumeRobustPerformanceHandoff };


