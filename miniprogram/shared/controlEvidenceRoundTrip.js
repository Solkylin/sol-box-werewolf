"use strict";

const { createEvidenceSession, parseEvidenceSession, validateEvidenceSession } = require("./controlEvidenceSession");
const { bytesOf, sha256 } = require("./controlSourceProcessing");

function rejectionCode(run) {
  try { run(); return "NOT_REJECTED"; } catch (error) { return error.code || "UNCLASSIFIED_ERROR"; }
}

function row(id, label, expected, actual, detail) {
  return { id, label, expected, actual, passed: expected === actual, detail };
}

function runEvidenceRoundTripMatrix(manifest, now = Date.now()) {
  const validation = validateEvidenceSession(manifest, { now });
  if (!validation.valid) throw new Error(validation.errors[0].message);
  const serialized = JSON.stringify(manifest);
  const imported = parseEvidenceSession(serialized, { now });
  const v0 = {
    schema: { name: "control-atlas-evidence-session", version: 0, producer: manifest.schema.producer, createdAt: manifest.schema.createdAt },
    scope: manifest.scope, inputs: manifest.inputs, model: manifest.model, execution: manifest.execution, results: manifest.results,
    sources: manifest.sources, attachments: manifest.attachments, replay: manifest.replay, note: manifest.note,
  };
  const migrated = parseEvidenceSession(JSON.stringify(v0), { now });
  const corrupted = JSON.parse(serialized); corrupted.scope.title = `${corrupted.scope.title} · tampered`;
  const expiring = createEvidenceSession({ producer: "control-atlas/stage-7r-expiry-probe", createdAt: new Date(now).toISOString(), scope: { page: "/subpackages/control-evidence/index", module: "stage-7r", title: "过期拒绝探针", productBoundary: "只用于本地契约测试", disclosureState: "not-applicable" }, lifecycle: { expiresAt: new Date(now + 1).toISOString() }, replay: { pageRoute: "/subpackages/control-evidence/index" } }, now);
  const attachment = "probe";
  const attachmentProbe = createEvidenceSession({ producer: "control-atlas/stage-7r-attachment-probe", createdAt: new Date(now).toISOString(), scope: { page: "/subpackages/control-evidence/index", module: "stage-7r", title: "附件拒绝探针", productBoundary: "只用于本地契约测试", disclosureState: "not-applicable" }, attachments: [{ id: "probe", name: "probe.txt", mediaType: "text/plain", role: "integrity-probe", byteLength: bytesOf(attachment).length, sha256: sha256(attachment), required: true }], replay: { pageRoute: "/subpackages/control-evidence/index", requiredAttachments: ["probe"] } }, now);
  const attachmentValidation = validateEvidenceSession(attachmentProbe, { now, attachmentBytes: { probe: "tampered" } });
  const rows = [
    row("v1-round-trip", "v1 导出 → 导入", "IDENTITY_PRESERVED", imported.manifest.integrity.manifestSha256 === manifest.integrity.manifestSha256 ? "IDENTITY_PRESERVED" : "IDENTITY_CHANGED", "序列化后重新解析，manifest SHA-256 必须不变。"),
    row("v0-migration", "v0 → v1 迁移", "MEANING_PRESERVED", migrated.migrated && migrated.manifest.schema.migrationFrom === "control-atlas-evidence-session@0" ? "MEANING_PRESERVED" : "MIGRATION_FAILED", "只迁移可保持字段含义的旧清单。"),
    row("corrupted", "内容损坏", "EVIDENCE_INTEGRITY_MISMATCH", rejectionCode(() => parseEvidenceSession(JSON.stringify(corrupted), { now })), "修改签名内容但不重签，必须拒绝。"),
    row("newer", "未知新版本", "EVIDENCE_VERSION_NEWER", rejectionCode(() => parseEvidenceSession(JSON.stringify({ schema: { name: "control-atlas-evidence-session", version: 99 } }), { now })), "未知新版本不猜测解释。"),
    row("expired", "过期清单", "EVIDENCE_EXPIRED", rejectionCode(() => parseEvidenceSession(JSON.stringify(expiring), { now: now + 2 })), "生命周期结束后拒绝回放。"),
    row("attachment", "附件篡改", "EVIDENCE_ATTACHMENT_MISMATCH", attachmentValidation.errors[0] && attachmentValidation.errors[0].code || "NOT_REJECTED", "附件字节数或 SHA-256 不一致时拒绝。"),
    row("oversized", "清单越界", "EVIDENCE_SIZE_LIMIT", rejectionCode(() => parseEvidenceSession(`{\"padding\":\"${"x".repeat(513 * 1024)}\"}`)), "超过 512 KiB 的 manifest 在解析前拒绝。"),
  ];
  return { schema: "control-atlas-evidence-round-trip-matrix-v1", generatedAt: new Date(now).toISOString(), manifestSha256: manifest.integrity.manifestSha256, rows, passed: rows.every((item) => item.passed) };
}

module.exports = { runEvidenceRoundTripMatrix };


