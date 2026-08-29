"use strict";

const { bytesOf, sha256 } = require("./controlSourceProcessing");
const { parseEvidenceSession } = require("./controlEvidenceSession");

const HANDOFF_SCHEMA = "control-atlas-evidence-note-handoff-v1";
const STORAGE_KEY = "control_atlas_evidence_note_handoff_v1";
const HANDOFF_TTL_MS = 30 * 60 * 1000;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

function cleanText(value, limit = 20000) { return Array.from(String(value == null ? "" : value).replace(/\r/g, "")).slice(0, limit).join(""); }
function cleanRef(value = {}) {
  return {
    schemaName: cleanText(value.schemaName, 120),
    schemaVersion: Math.floor(Number(value.schemaVersion) || 0),
    manifestSha256: cleanText(value.manifestSha256, 64).toLowerCase(),
    producer: cleanText(value.producer, 120),
    createdAt: cleanText(value.createdAt, 80),
    replayRoute: cleanText(value.replayRoute, 240),
    attachmentNames: (Array.isArray(value.attachmentNames) ? value.attachmentNames : []).slice(0, 32).map((item) => cleanText(item, 160)).filter(Boolean),
  };
}
function buildEvidenceNoteHandoff(noteDraft = {}, now = Date.now()) {
  const createdAtMs = Number(now);
  const manifestJson = typeof noteDraft.manifestJson === "string" ? noteDraft.manifestJson : "";
  if (manifestJson && bytesOf(manifestJson).length > 512 * 1024) throw new Error("证据 manifest 附件不能超过 512 KiB");
  const payload = {
    schema: HANDOFF_SCHEMA,
    createdAtMs,
    expiresAtMs: createdAtMs + HANDOFF_TTL_MS,
    noteDraft: {
      title: cleanText(noteDraft.title, 100),
      category: cleanText(noteDraft.category || "数据分析", 30),
      tagsText: cleanText(noteDraft.tagsText || "证据会话, 可复现, 待复核", 200),
      markdown: cleanText(noteDraft.markdown, 20000),
      evidenceSessionRef: cleanRef(noteDraft.evidenceSessionRef),
    },
    consentBoundary: "用户已在证据会话页主动选择写入；这里只打开未保存草稿，仍需用户点击保存。",
  };
  if (manifestJson) payload.manifestAttachment = {
    name: cleanText(noteDraft.manifestFilename || "evidence-session.json", 160),
    content: manifestJson,
    byteLength: bytesOf(manifestJson).length,
    sha256: sha256(manifestJson),
  };
  const validation = validateEvidenceNoteHandoff(payload, createdAtMs);
  if (!validation.valid) throw new Error(`证据笔记交接失败：${validation.errors.join("；")}`);
  return payload;
}
function validateEvidenceNoteHandoff(payload, now = Date.now()) {
  const errors = [];
  if (!payload || payload.schema !== HANDOFF_SCHEMA) errors.push("schema mismatch");
  if (!payload || !Number.isFinite(payload.createdAtMs) || !Number.isFinite(payload.expiresAtMs) || payload.expiresAtMs - payload.createdAtMs !== HANDOFF_TTL_MS) errors.push("lifetime invalid");
  if (payload && (Number(now) < payload.createdAtMs - 60000 || Number(now) > payload.expiresAtMs)) errors.push("handoff expired");
  const draft = payload && payload.noteDraft;
  const ref = draft && draft.evidenceSessionRef;
  if (!draft || (!draft.title && !draft.markdown)) errors.push("note draft missing");
  if (!ref || ref.schemaName !== "control-atlas-evidence-session" || ref.schemaVersion !== 1 || !HASH_PATTERN.test(ref.manifestSha256)) errors.push("evidence reference invalid");
  if (ref && (!/^\/subpackages\/control(?:-[a-z0-9-]+)?\/[a-z0-9/-]+$/.test(ref.replayRoute) || ref.replayRoute.includes(".."))) errors.push("replay route unsafe");
  const attachment = payload && payload.manifestAttachment;
  if (attachment && (!attachment.name || typeof attachment.content !== "string" || attachment.byteLength !== bytesOf(attachment.content).length || attachment.byteLength > 512 * 1024 || !HASH_PATTERN.test(attachment.sha256) || sha256(attachment.content) !== attachment.sha256)) errors.push("manifest attachment invalid");
  if (attachment && ref) {
    try { if (parseEvidenceSession(attachment.content, { now }).manifest.integrity.manifestSha256 !== ref.manifestSha256) errors.push("manifest attachment identity mismatch"); }
    catch (error) { errors.push("manifest attachment contract invalid"); }
  }
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}
function storageApi(storage) {
  const api = storage || (typeof wx !== "undefined" ? wx : null);
  if (!api || !api.getStorageSync || !api.setStorageSync || !api.removeStorageSync) throw new Error("同步存储接口不可用");
  return api;
}
function saveEvidenceNoteHandoff(payload, storage, now = Date.now()) {
  const validation = validateEvidenceNoteHandoff(payload, now);
  if (!validation.valid) throw new Error(`证据笔记交接失败：${validation.errors.join("；")}`);
  storageApi(storage).setStorageSync(STORAGE_KEY, payload);
  return payload.noteDraft.evidenceSessionRef.manifestSha256;
}
function consumeEvidenceNoteHandoff(storage, now = Date.now()) {
  const api = storageApi(storage);
  const payload = api.getStorageSync(STORAGE_KEY);
  api.removeStorageSync(STORAGE_KEY);
  if (!payload) return { ok: false, empty: true, errors: ["handoff missing"] };
  const validation = validateEvidenceNoteHandoff(payload, now);
  return validation.valid ? { ok: true, payload } : { ok: false, empty: false, errors: validation.errors };
}

module.exports = {
  HANDOFF_SCHEMA,
  HANDOFF_TTL_MS,
  STORAGE_KEY,
  buildEvidenceNoteHandoff,
  consumeEvidenceNoteHandoff,
  saveEvidenceNoteHandoff,
  validateEvidenceNoteHandoff,
};


