const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const ANSWERS = [{ id: "yes", label: "Yes", icon: "Y", tone: "green" }];

function loadPlayPage(game, options = {}) {
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/play/index.js", "utf8");
  let page = null;
  const events = { modals: 0, saves: 0, toasts: [], bgmModes: [], audioStarts: [], redirects: [], sequence: [], lastModal: null };
  const modules = {
    "../../../utils/constants": { ANSWERS },
    "../../../utils/session": {
      loadGame: () => game,
      saveGame: () => { events.saves += 1; },
    },
    "../../../utils/audio": {
      applyAudioSettings(settings, audioOptions = {}) {
        events.audioStarts.push({ settings, options: audioOptions });
        events.sequence.push(`apply:${audioOptions.mode || "current"}`);
      },
      playAnswerVoice() {},
      playEasterEgg() { return false; },
      playVoice(key) { events.sequence.push(`voice:${key}`); },
      setBgmMode(mode) { events.bgmModes.push(mode); events.sequence.push(`mode:${mode}`); },
    },
    "../../../utils/preferences": { loadAdvancedSettings: options.loadAdvancedSettings || (() => ({})), normalizeAdvancedSettings(value) { return value; } },
    "../../../utils/i18n": { getLanguage() { return "en"; }, setNavigationTitle() {} },
    "../../../utils/companion": { isCompanionGame() { return false; }, syncGame() {} },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    Date: { now: () => 1000 },
    Math,
    Number,
    Boolean,
    String,
    Set,
    Promise,
    console: { warn() {} },
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    wx: {
      redirectTo(payload) { events.redirects.push(payload); events.sequence.push(`redirect:${payload.url}`); },
      showModal(payload) { events.modals += 1; events.lastModal = payload; },
      showToast(payload) { events.toasts.push(payload); },
      vibrateShort() {},
    },
  });
  return { page, events };
}

function createContext(page) {
  const context = {
    data: {
      game: {
        mode: "single",
        config: { durationSec: 300 },
        recentAnswers: [],
        answerHistory: [],
        deadline: Date.now() + 300000,
      },
      answers: ANSWERS,
      advancedSettings: { bgmEnabled: true, hapticsEnabled: false, easterEggEnabled: false },
      paused: false,
      remainingSec: 60,
      canUndo: false,
      undoSeconds: 0,
      isEnglish: true,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };
  for (const [name, method] of Object.entries(page)) {
    if (typeof method === "function") context[name] = method.bind(context);
  }
  return context;
}

test("a paused game at zero seconds resumes as expired instead of a full duration", () => {
  const game = {
    mode: "single",
    phase: "play",
    paused: true,
    pauseRemainingSec: 0,
    config: { durationSec: 300, advancedSettings: {} },
    recentAnswers: [],
    answerHistory: [],
    selectedWord: "secret",
  };
  const { page } = loadPlayPage(game);
  const context = createContext(page);

  page.onLoad.call(context);

  assert.equal(context.data.remainingSec, 0);
  assert.equal(context.data.timeText, "00:00");
});

test("undo removes only the most recent answer even when answers share a timestamp", () => {
  const { page } = loadPlayPage(null);
  const context = createContext(page);
  const event = { currentTarget: { dataset: { id: "yes" } } };

  page.answerQuestion.call(context, event);
  page.answerQuestion.call(context, event);
  assert.equal(context.data.game.recentAnswers.length, 2);
  assert.equal(context.data.game.answerHistory.length, 2);
  assert.notEqual(context.data.game.recentAnswers[0].entryId, context.data.game.recentAnswers[1].entryId);

  page.undoLastAnswer.call(context);
  assert.equal(context.data.game.recentAnswers.length, 1);
  assert.equal(context.data.game.answerHistory.length, 1);
});

test("expired play cannot accept answers or open a solved confirmation", () => {
  const { page, events } = loadPlayPage(null);
  const context = createContext(page);
  context.data.remainingSec = 0;
  const event = { currentTarget: { dataset: { id: "yes" } } };

  page.answerQuestion.call(context, event);
  page.confirmSolved.call(context);

  assert.equal(context.data.game.recentAnswers.length, 0);
  assert.equal(events.modals, 0);
});

test("play actions use the absolute deadline instead of a stale rendered second", () => {
  const { page, events } = loadPlayPage(null);
  const context = createContext(page);
  context.data.game.deadline = 999;
  context.data.remainingSec = 1;
  let timeoutTransitions = 0;
  context.startWolfHunt = () => { timeoutTransitions += 1; };

  page.answerQuestion.call(context, { currentTarget: { dataset: { id: "yes" } } });
  assert.equal(context.data.game.answerHistory.length, 0);

  context.transitioning = false;
  page.confirmSolved.call(context);
  assert.equal(events.modals, 0);
  assert.equal(timeoutTransitions, 2);
});

test("the companion question-log setting never blocks single-device answers", async () => {
  const game = {
    mode: "single",
    phase: "play",
    paused: false,
    config: { durationSec: 300, advancedSettings: { questionTrackingEnabled: true, hapticsEnabled: false } },
    recentAnswers: [],
    answerHistory: [],
    selectedWord: "secret",
    deadline: Date.now() + 300000,
  };
  const { page } = loadPlayPage(game);
  const context = createContext(page);
  page.onLoad.call(context);
  assert.equal(context.data.questionTrackingEnabled, false);
  await page.answerQuestion.call(context, { currentTarget: { dataset: { id: "yes" } } });
  assert.equal(game.answerHistory.length, 1);
});

test("play switches to the finale track at 60 seconds without a second 30-second boost", () => {
  const { page, events } = loadPlayPage(null);
  const context = createContext(page);

  page.updateMusicMode.call(context, false, 61);
  page.updateMusicMode.call(context, false, 60);
  page.updateMusicMode.call(context, false, 30);
  page.updateMusicMode.call(context, false, 10);

  assert.deepEqual(events.bgmModes, ["normal", "finalMinute"]);
});

test("play timer health checks honor a music toggle changed after page load", () => {
  const currentSettings = { bgmEnabled: false, bgmType: "minimal", bgmVolume: 0.25 };
  const { page, events } = loadPlayPage(null, { loadAdvancedSettings: () => currentSettings });
  const context = createContext(page);
  context.data.advancedSettings = { bgmEnabled: true, bgmType: "suspense", bgmVolume: 0.65 };

  page.updateMusicMode.call(context, false, 120);

  assert.equal(events.audioStarts.at(-1).settings.bgmEnabled, false);
  assert.equal(events.audioStarts.at(-1).settings.bgmType, "minimal");
  assert.equal(events.audioStarts.at(-1).settings.bgmVolume, 0.25);
  assert.equal(events.audioStarts.at(-1).options.startBgm, false);
  assert.equal(context.data.advancedSettings.bgmEnabled, false);
});

test("confirming a guessed word requests judgement BGM before voice and redirect", async () => {
  const { page, events } = loadPlayPage(null);
  const context = createContext(page);

  page.confirmSolved.call(context);
  await events.lastModal.success({ confirm: true });

  const judgementStart = events.audioStarts.find(({ options }) => options.mode === "judgement");
  assert.equal(judgementStart.options.startBgm, true);
  assert.equal(judgementStart.options.forceResume, true);
  assert.ok(events.sequence.indexOf("apply:judgement") < events.sequence.indexOf("voice:guessed"));
  assert.ok(events.sequence.indexOf("voice:guessed") < events.sequence.indexOf("redirect:/subpackages/werewolf/judgement/index"));
});

test("an immediate guessed-word transition cannot revive music just switched off", async () => {
  const currentSettings = { bgmEnabled: false, bgmType: "minimal", bgmVolume: 0.25, easterEggEnabled: false };
  const { page, events } = loadPlayPage(null, { loadAdvancedSettings: () => currentSettings });
  const context = createContext(page);
  context.data.advancedSettings = { bgmEnabled: true, bgmType: "suspense", bgmVolume: 0.65, easterEggEnabled: false };

  page.confirmSolved.call(context);
  await events.lastModal.success({ confirm: true });

  const judgementStart = events.audioStarts.find(({ options }) => options.mode === "judgement");
  assert.equal(judgementStart.settings.bgmEnabled, false);
  assert.equal(judgementStart.options.startBgm, false);
});


