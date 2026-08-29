"use strict";

const { createEvidenceSession } = require("./controlEvidenceSession");
const { bytesOf, sha256 } = require("./controlSourceProcessing");

function scenarioId(result) {
  return result.presetId || result.experimentId || result.parameters && result.parameters.scenarioId || "custom";
}

function safeParameterSnapshot(value) {
  if (Array.isArray(value)) return value.map(safeParameterSnapshot);
  if (typeof value === "number" && !Number.isFinite(value)) return "auto-derived";
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    const safeKey = key.replace(/resolution/ig, "quantizationStep");
    return [safeKey, safeParameterSnapshot(child)];
  }));
}

function buildObjectEvidenceSession(options = {}) {
  const result = options.result;
  if (!result || !result.schema || !result.channels || !Array.isArray(result.channels.t)) throw new Error("对象证据结果无效");
  const csvFields = Array.isArray(options.csvFields) ? options.csvFields : [];
  const csv = String(options.csv || "");
  const evidenceJson = String(options.evidenceJson || "");
  const id = scenarioId(result);
  const version = result.version || result.schema;
  const boundaries = Array.isArray(result.boundaries) ? result.boundaries : [String(options.productBoundary || "有限教学模型；不是设备验证或安全证明。")];
  const passed = result.diagnosticPassed != null ? result.diagnosticPassed : result.acceptance && result.acceptance.passed;
  const stopReason = result.metrics && result.metrics.stopReason;
  const refusals = passed === false ? [stopReason || result.diagnosticText || "当前有限工况未通过既定验收"] : [];
  const snapshot = JSON.stringify({ schema: result.schema, version, scenarioId: id, parameters: result.parameters });
  const attachments = [];
  if (csv) attachments.push({ id: `${options.slug}-channels-csv`, name: `${options.slug}.csv`, mediaType: "text/csv", role: "full-simulation-channels", byteLength: bytesOf(csv).length, sha256: sha256(csv), required: false, description: `${csvFields.length} 个带单位通道；需另行导出并与 manifest 一起保留。` });
  if (evidenceJson) attachments.push({ id: `${options.slug}-evidence-json`, name: `${options.slug}-evidence.json`, mediaType: "application/json", role: "complete-legacy-evidence-export", byteLength: bytesOf(evidenceJson).length, sha256: sha256(evidenceJson), required: false, description: "完整旧格式结果包；保留用于兼容往返与独立审计。" });
  return createEvidenceSession({
    producer: options.producer,
    createdAt: options.createdAt,
    scope: { page: options.route, module: options.module, title: `${options.title} · ${id}`, productBoundary: boundaries.join(" "), disclosureState: "not-applicable" },
    inputs: [{
      id: `${options.slug}-parameter-contract`, name: `${options.slug}-parameter-contract.json`, mediaType: "application/json",
      byteLength: bytesOf(snapshot).length, sha256: sha256(snapshot), parser: { name: options.parser || options.slug, version },
      columnMappings: csvFields.map(([key, header, unit]) => ({ source: key, target: header || key, unit: unit || "declared-in-header" })),
      unitMappings: Object.fromEntries(csvFields.map(([, header, unit]) => [header, unit || "declared-in-header"])),
      warnings: ["输入是本页公开教学参数快照，不是设备配置、项目实测文件或厂商性能承诺。"],
    }],
    model: { family: options.modelFamily, version, assumptions: boundaries, parameterSnapshot: safeParameterSnapshot(result.parameters), equations: result.model && result.model.equations || result.model && result.model.formula || "见生产页面模型说明" },
    execution: { scenarioId: id, deterministic: result.deterministic !== false, sampleTimeSeconds: result.parameters && result.parameters.dt, sampleCount: result.channels.t.length, controllerSummary: result.controller || {}, validationBoundary: "有限确定性教学工况；任务判定与诊断边界以生产页为准。" },
    results: {
      conclusion: result.diagnosticText || result.metrics && result.metrics.result || (passed === false ? "finite-scenario-not-qualified" : "finite-scenario-recorded"),
      metrics: result.metrics || {}, acceptance: result.acceptance || { diagnosticPassed: result.diagnosticPassed, missionPassed: result.missionPassed },
      chartSummaries: [{ type: "multi-channel-time-series", pointCount: result.channels.t.length, channelCount: csvFields.length, timeUnit: "s" }],
      tableSummaries: [{ scenarioId: id, eventCount: Array.isArray(result.events) ? result.events.length : 0, finalMode: result.metrics && result.metrics.finalMode || "not-recorded" }],
      refusalReasons: refusals, validationBoundary: boundaries.join(" "),
    },
    sources: Array.isArray(result.sources) ? result.sources.map((source, index) => typeof source === "string" ? source : ({ id: source.id || `${options.slug}-source-${index + 1}`, title: source.title, url: source.url, license: source.license || "原始页面未登记许可；仅保留链接与用途，待复核", evidenceLocation: source.use || source.evidence || "生产页来源区", kind: "public-reference" })) : [],
    attachments,
    replay: { pageRoute: options.route, supportedVersions: { min: 1, max: 1 }, requiredAttachments: [], safeFailureReasons: ["CSV/旧证据 JSON 未与 manifest 一起保留", "模型版本、参数或列契约已变化", "附件哈希不匹配", "生产页面当前不可用"] },
    note: { suggestedTitle: `${options.title} · ${id}`, summary: "复核参数、单位、有限轨迹、事件、验收与产品边界后再保存工程笔记。" },
  });
}

module.exports = { buildObjectEvidenceSession };


