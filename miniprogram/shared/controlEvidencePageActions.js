"use strict";

const { buildEvidenceNoteDraft } = require("./controlEvidenceSession");
const { buildEvidenceNoteHandoff, saveEvidenceNoteHandoff } = require("./controlEvidenceNoteHandoff");

function manifestText(manifest) { return `${JSON.stringify(manifest, null, 2)}\n`; }

function writeEvidenceNoteDraft(manifest, filename) {
  const draft = buildEvidenceNoteDraft(manifest);
  saveEvidenceNoteHandoff(buildEvidenceNoteHandoff(Object.assign({}, draft, { manifestJson: manifestText(manifest), manifestFilename: filename || "evidence-session.json" })));
  wx.navigateTo({ url: "/subpackages/control/notes/index" });
}

module.exports = { manifestText, writeEvidenceNoteDraft };


