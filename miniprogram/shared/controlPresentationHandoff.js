"use strict";

const HANDOFF_KEY = "control_atlas_presentation_handoff_v1";
const HANDOFF_SCHEMA = "control-atlas-card-presentation-handoff-v1";
const MAX_AGE_MS = 10 * 60 * 1000;

function hashText(value) {
  let hash = 2166136261;
  const source = String(value == null ? "" : value);
  for (let index = 0; index < source.length; index += 1) { hash ^= source.charCodeAt(index); hash = Math.imul(hash, 16777619) >>> 0; }
  return hash >>> 0;
}

function createControlPresentationHandoff(card, experience, now = Date.now()) {
  const signature = `${card.id}-${hashText([card.id, card.title, card.formula, experience.workedExample, experience.failureCase].join("|")).toString(16).padStart(8, "0")}`;
  return {
    schema: HANDOFF_SCHEMA,
    createdAt: now,
    expiresAt: now + MAX_AGE_MS,
    card: {
      id: card.id, title: card.title, domain: card.domain, level: card.level, summary: card.summary, intuition: card.intuition,
      formula: card.formula, units: card.units, parameters: card.parameters, commonMistakes: card.commonMistakes,
      engineeringMapping: card.engineeringMapping, relatedTopics: card.relatedTopics, references: card.references, tags: card.tags,
    },
    experience: {
      specific: experience.specific === true, objective: experience.objective, workedExample: experience.workedExample,
      failureCase: experience.failureCase, verification: experience.verification, acceptance: experience.acceptance,
      experimentId: experience.experimentId, toolId: experience.toolId,
    },
    signature,
  };
}

module.exports = { HANDOFF_KEY, HANDOFF_SCHEMA, MAX_AGE_MS, createControlPresentationHandoff, hashText };


