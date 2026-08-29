"use strict";

const { canonicalJson, serializedBytes, validateEvidenceSession } = require("./controlEvidenceSession");
const { sha256 } = require("./controlSourceProcessing");

const EVIDENCE_REPORT_SCHEMA = "control-atlas-evidence-report";
const EVIDENCE_REPORT_VERSION = 1;
const LEGACY_EVIDENCE_REPORT_SCHEMA = "control-atlas-evidence-report-v0";
const MIN_REPORT_SESSIONS = 2;
const MAX_REPORT_SESSIONS = 4;
const MAX_REPORT_BYTES = 512 * 1024;
const MAX_DIFFS_PER_SECTION = 48;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const FORBIDDEN_FIELD_PATTERN = /["'](?:truth|hidden|private|answer|solution|score|ranking|mastery|progress|streak|openid|unionid|accessToken|refreshToken)["']\s*:/i;

class EvidenceReportError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "EvidenceReportError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [details];
  }
}

function fail(code, message, details) { throw new EvidenceReportError(code, message, details); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsigned(value) { const copy = clone(value); delete copy.integrity; return copy; }
function reportHash(value) { return sha256(canonicalJson(unsigned(value))); }
function finiteDate(value) { const time = Date.parse(value || ""); return Number.isFinite(time); }
function cleanLabel(value, fallback) { const text = String(value == null ? "" : value).trim(); return text.slice(0, 200) || fallback; }
function stableHash(value) { return sha256(canonicalJson(value)); }

function resultSummary(manifest) {
  const results = manifest.results || {};
  return {
    conclusion: cleanLabel(results.conclusion, "未登记"),
    refusalReasons: Array.isArray(results.refusalReasons) ? results.refusalReasons.slice(0, 16).map((item) => cleanLabel(item, "未说明")) : [],
    metrics: results.metrics && typeof results.metrics === "object" ? clone(results.metrics) : {},
    chartCount: Array.isArray(results.chartSummaries) ? results.chartSummaries.length : 0,
    tableCount: Array.isArray(results.tableSummaries) ? results.tableSummaries.length : 0,
  };
}

function executionSummary(manifest) {
  const execution = manifest.execution && typeof manifest.execution === "object" ? manifest.execution : {};
  return {
    method: execution.method || "未登记",
    deterministic: execution.deterministic === true,
    preset: execution.preset || execution.settings && execution.settings.preset || null,
    seed: execution.seed == null ? null : execution.seed,
    sampleTime: execution.sampleTime || execution.samplePeriod || execution.dt || null,
    horizon: execution.horizon || execution.tracePointCount || null,
    trainValidation: execution.trainValidation || execution.split || null,
    settings: execution.settings && typeof execution.settings === "object" ? clone(execution.settings) : {},
  };
}

function modelSummary(manifest) {
  const model = manifest.model && typeof manifest.model === "object" ? manifest.model : {};
  return {
    family: model.family || model.modelId || "未登记",
    version: model.version || model.algorithmVersion || null,
    equations: model.equations || null,
    assumptions: Array.isArray(model.assumptions) ? model.assumptions.slice(0, 16).map((item) => cleanLabel(item, "未说明")) : [],
    parameterSnapshot: model.parameterSnapshot && typeof model.parameterSnapshot === "object" ? clone(model.parameterSnapshot) : {},
  };
}

function collectDiffs(left, right, path, output) {
  if (output.length >= MAX_DIFFS_PER_SECTION) return;
  if (Object.is(left, right)) return;
  if (typeof left === "number" && typeof right === "number" && Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 1e-12 + 1e-9 * Math.max(Math.abs(left), Math.abs(right))) return;
  if (Array.isArray(left) && Array.isArray(right)) {
    const length = Math.max(left.length, right.length);
    for (let index = 0; index < length && output.length < MAX_DIFFS_PER_SECTION; index += 1) collectDiffs(left[index], right[index], `${path}[${index}]`, output);
    return;
  }
  if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
    [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().forEach((key) => collectDiffs(left[key], right[key], `${path}.${key}`, output));
    return;
  }
  output.push({ path, before: left === undefined ? "<missing>" : left, after: right === undefined ? "<missing>" : right });
}

function compareSection(id, label, left, right) {
  const beforeSha256 = stableHash(left); const afterSha256 = stableHash(right); const differences = [];
  if (beforeSha256 !== afterSha256) collectDiffs(left, right, "$", differences);
  return { id, label, status: differences.length ? "different" : "equal", beforeSha256, afterSha256, differenceCount: differences.length, differences };
}

function validateSessionList(sessions, now) {
  if (!Array.isArray(sessions) || sessions.length < MIN_REPORT_SESSIONS || sessions.length > MAX_REPORT_SESSIONS) fail("EVIDENCE_REPORT_SESSION_COUNT", `跨运行报告必须包含 ${MIN_REPORT_SESSIONS}–${MAX_REPORT_SESSIONS} 个证据会话`);
  const hashes = new Set();
  sessions.forEach((manifest, index) => {
    const validation = validateEvidenceSession(manifest, { now });
    if (!validation.valid) fail(validation.errors[0].code || "EVIDENCE_REPORT_SESSION_INVALID", `第 ${index + 1} 个证据会话无效：${validation.errors[0].message}`, validation.errors);
    const hash = manifest.integrity && manifest.integrity.manifestSha256;
    if (!HASH_PATTERN.test(String(hash || ""))) fail("EVIDENCE_REPORT_SESSION_ID_INVALID", `第 ${index + 1} 个证据会话缺少 manifest SHA-256`);
    if (hashes.has(hash)) fail("EVIDENCE_REPORT_DUPLICATE_SESSION", "跨运行报告不能重复包含同一 manifest");
    hashes.add(hash);
  });
}

function buildEvidenceComparisonReport({ sessions = [], title = "Control Atlas 跨运行证据报告", baselineIndex = 0 } = {}, now = Date.now()) {
  validateSessionList(sessions, now);
  if (!Number.isInteger(Number(baselineIndex)) || Number(baselineIndex) < 0 || Number(baselineIndex) >= sessions.length) fail("EVIDENCE_REPORT_BASELINE_INVALID", "跨运行报告基线索引无效");
  const baseline = sessions[Number(baselineIndex)];
  const entries = sessions.map((manifest, index) => ({
    index,
    manifestSha256: manifest.integrity.manifestSha256,
    title: cleanLabel(manifest.scope && manifest.scope.title, "未命名会话"),
    producer: cleanLabel(manifest.schema && manifest.schema.producer, "control-atlas"),
    pageRoute: cleanLabel(manifest.replay && manifest.replay.pageRoute, "未登记路由"),
    createdAt: manifest.schema.createdAt,
    disclosureState: manifest.scope.disclosureState,
    model: modelSummary(manifest),
    execution: executionSummary(manifest),
    results: resultSummary(manifest),
    attachmentCount: Array.isArray(manifest.attachments) ? manifest.attachments.length : 0,
  }));
  const sections = entries.map((entry, index) => index === Number(baselineIndex) ? null : {
    index,
    manifestSha256: entry.manifestSha256,
    parameter: compareSection("parameter", "模型与参数", modelSummary(baseline).parameterSnapshot, entry.model.parameterSnapshot),
    execution: compareSection("execution", "执行与边界", executionSummary(baseline), entry.execution),
    results: compareSection("results", "结果摘要与拒绝原因", resultSummary(baseline), entry.results),
  }).filter(Boolean);
  const report = {
    schema: { name: EVIDENCE_REPORT_SCHEMA, version: EVIDENCE_REPORT_VERSION, createdAt: new Date(now).toISOString() },
    scope: { title: cleanLabel(title, "Control Atlas 跨运行证据报告"), baselineIndex: Number(baselineIndex), sessionCount: sessions.length, boundary: "只比较已验证 evidence-session 的模型/参数/执行/结果摘要；不重新运行数值内核，不把差异解释为因果、物理根因、设备性能或安全结论。" },
    sessions: entries,
    comparisons: sections,
    sources: [...new Set(sessions.flatMap((manifest) => Array.isArray(manifest.sources) ? manifest.sources.map((source) => source.id) : []))].sort(),
    replay: { routes: [...new Set(entries.map((entry) => entry.pageRoute))].sort(), supportedSessionVersions: [1], safeFailureReasons: ["会话版本/完整性无效", "会话已过期或超出大小上限", "报告篡改或未知版本", "输入会话重复或数量越界"] },
    attachments: [],
  };
  report.integrity = { algorithm: "SHA-256", canonicalization: "control-atlas-json-c14n-v1", reportSha256: reportHash(report) };
  if (serializedBytes(report) > MAX_REPORT_BYTES) fail("EVIDENCE_REPORT_SIZE_LIMIT", "跨运行证据报告超过 512 KiB");
  return report;
}

function validateEvidenceComparisonReport(input, options = {}) {
  const errors = []; const add = (code, message) => errors.push({ code, message }); let report = input;
  try {
    if (serializedBytes(input) > MAX_REPORT_BYTES) return { valid: false, errors: [{ code: "EVIDENCE_REPORT_SIZE_LIMIT", message: "跨运行证据报告超过 512 KiB" }] };
    if (typeof input === "string") report = JSON.parse(input);
  } catch (error) { return { valid: false, errors: [{ code: "EVIDENCE_REPORT_JSON_INVALID", message: "跨运行证据报告 JSON 已损坏" }] }; }
  if (!report || typeof report !== "object" || Array.isArray(report)) return { valid: false, errors: [{ code: "EVIDENCE_REPORT_STRUCTURE_INVALID", message: "跨运行证据报告不是 JSON 对象" }] };
  if (FORBIDDEN_FIELD_PATTERN.test(JSON.stringify(report))) add("EVIDENCE_REPORT_FORBIDDEN_FIELD", "跨运行报告含隐藏答案、监督或敏感字段");
  const schema = report.schema || {};
  if (schema.name !== EVIDENCE_REPORT_SCHEMA) add("EVIDENCE_REPORT_SCHEMA_UNKNOWN", "跨运行报告 schema 不受支持");
  else if (Number(schema.version) > EVIDENCE_REPORT_VERSION) add("EVIDENCE_REPORT_VERSION_NEWER", "跨运行报告版本高于当前支持版本");
  else if (Number(schema.version) !== EVIDENCE_REPORT_VERSION) add("EVIDENCE_REPORT_VERSION_UNSUPPORTED", "跨运行报告版本不受支持");
  if (!finiteDate(schema.createdAt)) add("EVIDENCE_REPORT_CREATED_AT_INVALID", "跨运行报告创建时间无效");
  try { if (!report.integrity || report.integrity.algorithm !== "SHA-256" || report.integrity.canonicalization !== "control-atlas-json-c14n-v1" || report.integrity.reportSha256 !== reportHash(report)) add("EVIDENCE_REPORT_INTEGRITY_MISMATCH", "跨运行报告整体摘要不一致"); } catch (error) { add("EVIDENCE_REPORT_STRUCTURE_INVALID", "跨运行报告无法规范化"); }
  const sessions = Array.isArray(report.sessions) ? report.sessions : [];
  if (sessions.length < MIN_REPORT_SESSIONS || sessions.length > MAX_REPORT_SESSIONS) add("EVIDENCE_REPORT_SESSION_COUNT", `跨运行报告必须包含 ${MIN_REPORT_SESSIONS}–${MAX_REPORT_SESSIONS} 个会话摘要`);
  const hashes = new Set();
  sessions.forEach((entry) => {
    if (!entry || !HASH_PATTERN.test(String(entry.manifestSha256 || "")) || !finiteDate(entry.createdAt) || !entry.producer || !entry.pageRoute || !entry.model || !entry.execution || !entry.results) add("EVIDENCE_REPORT_SESSION_SUMMARY_INVALID", "跨运行报告会话摘要无效");
    if (entry && hashes.has(entry.manifestSha256)) add("EVIDENCE_REPORT_DUPLICATE_SESSION", "跨运行报告含重复会话摘要");
    if (entry) hashes.add(entry.manifestSha256);
  });
  const baselineIndex = report.scope && Number(report.scope.baselineIndex);
  if (!Number.isInteger(baselineIndex) || baselineIndex < 0 || baselineIndex >= sessions.length) add("EVIDENCE_REPORT_BASELINE_INVALID", "跨运行报告基线索引无效");
  const comparisons = Array.isArray(report.comparisons) ? report.comparisons : [];
  if (comparisons.length !== Math.max(0, sessions.length - 1)) add("EVIDENCE_REPORT_COMPARISON_COUNT", "跨运行报告比较段数量与会话数不一致");
  comparisons.forEach((comparison) => {
    if (!comparison || !Number.isInteger(comparison.index) || comparison.index === baselineIndex || !hashes.has(comparison.manifestSha256) || !comparison.parameter || !comparison.execution || !comparison.results) add("EVIDENCE_REPORT_COMPARISON_INVALID", "跨运行报告比较段无效");
    [comparison && comparison.parameter, comparison && comparison.execution, comparison && comparison.results].filter(Boolean).forEach((section) => {
      if (!/^(equal|different)$/.test(section.status || "") || !HASH_PATTERN.test(section.beforeSha256 || "") || !HASH_PATTERN.test(section.afterSha256 || "") || !Number.isInteger(section.differenceCount) || !Array.isArray(section.differences) || section.differenceCount !== section.differences.length || section.differences.length > MAX_DIFFS_PER_SECTION) add("EVIDENCE_REPORT_SECTION_INVALID", "跨运行报告差异段无效");
    });
  });
  if (report.lifecycle && report.lifecycle.expiresAt && !finiteDate(report.lifecycle.expiresAt)) add("EVIDENCE_REPORT_EXPIRY_INVALID", "跨运行报告过期时间无效");
  if (report.lifecycle && finiteDate(report.lifecycle.expiresAt) && Number(options.now == null ? Date.now() : options.now) >= Date.parse(report.lifecycle.expiresAt)) add("EVIDENCE_REPORT_EXPIRED", "跨运行报告已过期");
  return { valid: errors.length === 0, errors, report };
}

function migrateEvidenceComparisonReport(input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("EVIDENCE_REPORT_STRUCTURE_INVALID", "旧版跨运行报告不是 JSON 对象");
  const schema = input.schema || {};
  if (schema.name === EVIDENCE_REPORT_SCHEMA && Number(schema.version) === EVIDENCE_REPORT_VERSION) {
    const validation = validateEvidenceComparisonReport(input, { now }); if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors); return { migrated: false, report: input };
  }
  if (schema.name !== LEGACY_EVIDENCE_REPORT_SCHEMA && !(schema.name === EVIDENCE_REPORT_SCHEMA && Number(schema.version) === 0)) fail("EVIDENCE_REPORT_SCHEMA_UNKNOWN", "旧版跨运行报告 schema 不受支持");
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  if (sessions.length < MIN_REPORT_SESSIONS || sessions.length > MAX_REPORT_SESSIONS) fail("EVIDENCE_REPORT_SESSION_COUNT", "旧版跨运行报告会话数量无法迁移");
  const migrated = buildEvidenceComparisonReport({ sessions: sessions.map((item) => item.manifest || item), title: input.title || input.scope && input.scope.title || "迁移的跨运行证据报告", baselineIndex: input.baselineIndex == null ? input.scope && input.scope.baselineIndex || 0 : input.baselineIndex }, now);
  migrated.schema.migrationFrom = `${schema.name}@${schema.version}`;
  migrated.integrity.reportSha256 = reportHash(migrated);
  return { migrated: true, report: migrated };
}

function escapeHtml(value) { return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function buildEvidenceComparisonMarkdown(report) {
  const validation = validateEvidenceComparisonReport(report); if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  const lines = [`# ${report.scope.title}`, "", `会话数：${report.sessions.length}；基线：${report.sessions[report.scope.baselineIndex].title}`, "", report.scope.boundary, "", "## 会话摘要", "", "| 序号 | 会话 | 生产者 | 结论 | manifest SHA-256 |", "| ---: | --- | --- | --- | --- |"];
  report.sessions.forEach((session) => lines.push(`| ${session.index + 1} | ${session.title} | ${session.producer} | ${session.results.conclusion} | ${session.manifestSha256} |`));
  lines.push("", "## 差异摘要", "");
  report.comparisons.forEach((comparison) => { lines.push(`### 会话 ${comparison.index + 1}`); [comparison.parameter, comparison.execution, comparison.results].forEach((section) => lines.push(`- ${section.label}：${section.status === "equal" ? "一致" : `差异 ${section.differenceCount} 项`}（${section.beforeSha256.slice(0, 12)}… → ${section.afterSha256.slice(0, 12)}…）`)); lines.push(""); });
  lines.push(`报告 SHA-256：${report.integrity.reportSha256}`, "", report.scope.boundary);
  return lines.join("\n");
}
function buildEvidenceComparisonHtml(report) {
  const validation = validateEvidenceComparisonReport(report); if (!validation.valid) fail(validation.errors[0].code, validation.errors[0].message, validation.errors);
  const rows = report.sessions.map((session) => `<tr><td>${session.index + 1}</td><td>${escapeHtml(session.title)}</td><td>${escapeHtml(session.producer)}</td><td>${escapeHtml(session.results.conclusion)}</td><td><code>${session.manifestSha256}</code></td></tr>`).join("");
  const diffs = report.comparisons.map((comparison) => `<section><h2>会话 ${comparison.index + 1}</h2>${[comparison.parameter, comparison.execution, comparison.results].map((section) => `<p>${escapeHtml(section.label)}：${section.status === "equal" ? "一致" : `差异 ${section.differenceCount} 项`}</p>`).join("")}</section>`).join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escapeHtml(report.scope.title)}</title><style>body{font-family:system-ui,sans-serif;line-height:1.6;max-width:960px;margin:2rem auto;padding:0 1rem;color:#20252b}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd2d8;padding:.5rem;text-align:left}code{word-break:break-all}section{border-top:1px solid #ccd2d8;margin-top:1.5rem}</style><h1>${escapeHtml(report.scope.title)}</h1><p>${escapeHtml(report.scope.boundary)}</p><p>会话数：${report.sessions.length}；基线：${escapeHtml(report.sessions[report.scope.baselineIndex].title)}</p><table><thead><tr><th>序号</th><th>会话</th><th>生产者</th><th>结论</th><th>manifest SHA-256</th></tr></thead><tbody>${rows}</tbody></table>${diffs}<p>报告 SHA-256：<code>${report.integrity.reportSha256}</code></p><p>${escapeHtml(report.scope.boundary)}</p></html>`;
}

module.exports = {
  EVIDENCE_REPORT_SCHEMA,
  EVIDENCE_REPORT_VERSION,
  LEGACY_EVIDENCE_REPORT_SCHEMA,
  MAX_REPORT_BYTES,
  MAX_REPORT_SESSIONS,
  MIN_REPORT_SESSIONS,
  EvidenceReportError,
  buildEvidenceComparisonHtml,
  buildEvidenceComparisonMarkdown,
  buildEvidenceComparisonReport,
  migrateEvidenceComparisonReport,
  validateEvidenceComparisonReport,
};


