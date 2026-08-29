"use strict";

const READING_CONTEXT_SCHEMA = "control-atlas-reading-context-v1";
const READING_CONTEXT_VERSION = 1;
const MAX_CONTEXT_CHARS = 1800;
const MAX_TEXT_LENGTHS = Object.freeze({
  id: 120, title: 180, domain: 80, kind: 40, topicLabel: 100, track: 60,
  chapterTitle: 180, engineeringFocus: 360, guidingQuestion: 360, evidenceFocus: 420,
  formulaFocus: 420, sourceFocus: 420, sourceLocation: 240, transferPrompt: 360,
  boundary: 420, unitHint: 180, timeUnit: 40, returnRoute: 360,
});
const FORBIDDEN_KEYS = new Set([
  "answer", "answers", "hidden", "truth", "groundtruth", "mechanismid",
  "solution", "score", "ranking", "mastery", "progress", "streak",
  "evaluation", "private", "secret",
]);

function cleanText(value, key) {
  const limit = MAX_TEXT_LENGTHS[key] || 240;
  return String(value == null ? "" : value).replace(/\r/g, "").trim().slice(0, limit);
}

function finiteIndex(value, fallback = 0) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
}

function containsForbiddenKey(value) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) => {
    const normalized = String(key).toLowerCase().replace(/[^a-z]/g, "");
    return FORBIDDEN_KEYS.has(normalized) || containsForbiddenKey(child);
  });
}

function compactLocator(chapter) {
  const locator = chapter && Array.isArray(chapter.citationLocators) ? chapter.citationLocators[0] : null;
  return locator && (locator.locator || locator.sourceLabel) || "";
}

function buildReadingContext(input = {}) {
  const entry = input.entry || {};
  const chapter = input.chapter || (Array.isArray(entry.chapters) ? entry.chapters[input.chapterIndex] : {}) || {};
  const overview = entry.topicOverview || {};
  const contract = chapter.readingContract || {};
  const chapterIndex = finiteIndex(input.chapterIndex, finiteIndex(input.activeChapter, 0));
  const learningId = cleanText(input.learningId || entry.id, "id");
  const returnRoute = `/subpackages/control-reading/learning-detail/index?id=${encodeURIComponent(learningId)}&chapter=${chapterIndex}`;
  const temporal = Number.isFinite(Number(input.timeCursor))
    ? { timeCursor: Number(input.timeCursor), timeUnit: cleanText(input.timeUnit || "s", "timeUnit") || "s" }
    : null;
  const context = {
    schema: READING_CONTEXT_SCHEMA,
    version: READING_CONTEXT_VERSION,
    source: {
      learningId,
      title: cleanText(input.title || entry.title, "title"),
      domain: cleanText(input.domain || entry.domain, "domain"),
      kind: cleanText(input.kind || entry.kind, "kind"),
      chapterIndex,
      chapterTitle: cleanText(input.chapterTitle || chapter.title, "chapterTitle"),
      topicLabel: cleanText(input.topicLabel || overview.topicLabel, "topicLabel"),
      track: cleanText(input.track || overview.track, "track"),
      engineeringFocus: cleanText(input.engineeringFocus || contract.evidenceFocus || overview.mechanism, "engineeringFocus"),
      guidingQuestion: cleanText(input.guidingQuestion || contract.guidingQuestion || overview.editorialQuestion, "guidingQuestion"),
      evidenceFocus: cleanText(input.evidenceFocus || contract.evidenceFocus || overview.mechanism, "evidenceFocus"),
      formulaFocus: cleanText(input.formulaFocus || contract.formulaFocus || chapter.formulaMeta && chapter.formulaMeta.claim || chapter.formula, "formulaFocus"),
      sourceFocus: cleanText(input.sourceFocus || contract.sourceFocus || (chapter.citations || []).map((item) => item.label || item.id).join(" · "), "sourceFocus"),
      sourceLocation: cleanText(input.sourceLocation || contract.sourceLocation || compactLocator(chapter), "sourceLocation"),
      transferPrompt: cleanText(input.transferPrompt || contract.transferPrompt || overview.transferPrompt, "transferPrompt"),
      boundary: cleanText(input.boundary || contract.boundary || overview.boundary, "boundary"),
    },
    temporal,
    unitHint: cleanText(input.unitHint, "unitHint"),
    returnRoute,
  };
  const validation = validateReadingContext(context);
  if (!validation.valid) throw new Error(`阅读上下文契约失败：${validation.errors.join("；")}`);
  return context;
}

function validateReadingContext(context) {
  const errors = [];
  if (!context || typeof context !== "object") errors.push("context missing");
  if (context && context.schema !== READING_CONTEXT_SCHEMA) errors.push("schema mismatch");
  if (context && context.version !== READING_CONTEXT_VERSION) errors.push("version unsupported");
  if (context && containsForbiddenKey(context)) errors.push("forbidden learning-state field present");
  const source = context && context.source;
  if (!source || !source.learningId || !source.title || !source.chapterTitle) errors.push("source identity incomplete");
  if (source && (!Number.isInteger(source.chapterIndex) || source.chapterIndex < 0 || source.chapterIndex > 999)) errors.push("chapter index invalid");
  if (source) Object.entries(MAX_TEXT_LENGTHS).forEach(([key, limit]) => {
    if (key in source && String(source[key] || "").length > limit) errors.push(`${key} exceeds limit`);
  });
  if (context && context.temporal != null) {
    if (!context.temporal || !Number.isFinite(Number(context.temporal.timeCursor))) errors.push("time cursor invalid");
    if (!context.temporal.timeUnit) errors.push("time unit missing");
  }
  if (context && context.returnRoute && (!/^\/subpackages\/control-reading\/learning-detail\/index\?id=/.test(context.returnRoute) || context.returnRoute.includes(".."))) errors.push("return route unsafe");
  try {
    const serialized = JSON.stringify(context);
    if (serialized.length > MAX_CONTEXT_CHARS) errors.push("serialized context exceeds limit");
  } catch (error) { errors.push("context not serializable"); }
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

function serializeReadingContext(context) {
  const validation = validateReadingContext(context);
  if (!validation.valid) throw new Error(`阅读上下文契约失败：${validation.errors.join("；")}`);
  const serialized = JSON.stringify(context);
  if (serialized.length > MAX_CONTEXT_CHARS) throw new Error("阅读上下文过长");
  return serialized;
}

function parseReadingContext(raw) {
  if (raw == null || raw === "") return { ok: false, errors: ["context missing"] };
  if (raw && typeof raw === "object") {
    const validation = validateReadingContext(raw);
    return validation.valid ? { ok: true, context: raw } : { ok: false, errors: validation.errors };
  }
  let candidate = String(raw);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const parsed = JSON.parse(candidate);
      const validation = validateReadingContext(parsed);
      return validation.valid ? { ok: true, context: parsed } : { ok: false, errors: validation.errors };
    } catch (error) {
      try {
        const decoded = decodeURIComponent(candidate);
        if (decoded === candidate) break;
        candidate = decoded;
      } catch (decodeError) { break; }
    }
  }
  return { ok: false, errors: ["context parse failed"] };
}

function readingContextQuery(context, parameter = "readingContext") {
  return `${encodeURIComponent(parameter)}=${encodeURIComponent(serializeReadingContext(context))}`;
}

function appendReadingContext(url, context, parameter = "readingContext") {
  const separator = String(url).includes("?") ? "&" : "?";
  return `${url}${separator}${readingContextQuery(context, parameter)}`;
}

function contextSummary(context) {
  if (!context || !context.source) return null;
  const displayText = [
    context.source.guidingQuestion && "追问：" + context.source.guidingQuestion,
    (context.source.evidenceFocus || context.source.engineeringFocus) && "核对：" + (context.source.evidenceFocus || context.source.engineeringFocus),
    context.source.formulaFocus && "公式：" + context.source.formulaFocus,
    context.unitHint && "语义：" + context.unitHint,
    context.temporal && "时间游标 " + context.temporal.timeCursor + " " + context.temporal.timeUnit,
  ].filter(Boolean).join(" · ");
  return {
    title: context.source.title,
    chapter: `第 ${context.source.chapterIndex + 1} 章 · ${context.source.chapterTitle}`,
    topic: [context.source.topicLabel, context.source.track].filter(Boolean).join(" · "),
    guidingQuestion: context.source.guidingQuestion,
    evidenceFocus: context.source.evidenceFocus || context.source.engineeringFocus,
    formulaFocus: context.source.formulaFocus,
    sourceFocus: context.source.sourceFocus,
    sourceLocation: context.source.sourceLocation,
    transferPrompt: context.source.transferPrompt,
    boundary: context.source.boundary,
    unitHint: context.unitHint,
    displayText,
    timeCursor: context.temporal ? `${context.temporal.timeCursor} ${context.temporal.timeUnit}` : "",
  };
}

module.exports = {
  MAX_CONTEXT_CHARS,
  READING_CONTEXT_SCHEMA,
  READING_CONTEXT_VERSION,
  appendReadingContext,
  buildReadingContext,
  contextSummary,
  parseReadingContext,
  readingContextQuery,
  serializeReadingContext,
  validateReadingContext,
};


