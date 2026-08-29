const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadPlayPage(syncGame, getRoomState, { selectQuestion, rejectQuestion } = {}) {
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/play/index.js", "utf8");
  let page = null;
  const events = { redirects: [], toasts: [], audioStarts: [], voices: [], saves: [] };
  const modules = {
    "../../../utils/constants": { ANSWERS: [] },
    "../../../utils/session": { loadGame() {}, saveGame(game) { events.saves.push(game); } },
    "../../../utils/audio": {
      applyAudioSettings(settings, options) { events.audioStarts.push({ settings, options }); },
      playAnswerVoice() {},
      playEasterEgg() { return false; },
      playVoice(key) { events.voices.push(key); },
      setBgmMode() {},
    },
    "../../../utils/preferences": {
      loadAdvancedSettings() { return { bgmEnabled: true, bgmType: "suspense", bgmVolume: 0.45, easterEggEnabled: false }; },
      normalizeAdvancedSettings(value) { return value; },
    },
    "../../../utils/i18n": { getLanguage() { return "en"; }, setNavigationTitle() {} },
    "../../../utils/companion": { getRoomState, isCompanionGame() { return true; }, rejectQuestion, selectQuestion, syncGame },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    Date,
    Math,
    Number,
    Boolean,
    String,
    Set,
    Promise,
    console: { warn() {} },
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() {},
    clearTimeout() {},
    wx: {
      redirectTo(payload) { events.redirects.push(payload); },
      showToast(payload) { events.toasts.push(payload); },
    },
  });
  return { page, events };
}

test("a failed companion timeout transition releases the play transition lock", async () => {
  const { page, events } = loadPlayPage(() => Promise.reject(new Error("network unavailable")));
  const context = {
    data: {
      game: { mode: "companion", roomCode: "123456", roomClockOffsetMs: 0, deadline: Date.now() },
      isEnglish: true,
      advancedSettings: { easterEggEnabled: false },
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await assert.doesNotReject(page.startWolfHunt.call(context));
  assert.equal(context.transitioning, false);
  assert.equal(events.redirects.length, 0);
  assert.equal(events.toasts.length, 1);
});

test("an untracked companion answer rolls back when live sync fails", async () => {
  const { page, events } = loadPlayPage(() => Promise.reject(new Error("network unavailable")));
  const game = {
    mode: "companion",
    roomCode: "123456",
    roomClockOffsetMs: 0,
    deadline: Date.now() + 60_000,
    recentAnswers: [],
    answerHistory: [],
  };
  const context = {
    data: {
      game,
      answers: [{ id: "yes", label: "Yes" }],
      remainingSec: 60,
      paused: false,
      answeringQuestion: false,
      questionTrackingEnabled: false,
      activeQuestion: null,
      advancedSettings: { hapticsEnabled: false },
      isEnglish: true,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.answerQuestion.call(context, { currentTarget: { dataset: { id: "yes" } } });

  assert.deepEqual(game.recentAnswers, []);
  assert.deepEqual(game.answerHistory, []);
  assert.equal(game.undoDeadline, undefined);
  assert.equal(context.data.latestAnswer, null);
  assert.equal(context.data.canUndo, false);
  assert.equal(context.data.undoSeconds, 0);
  assert.equal(context.data.answeringQuestion, false);
  assert.equal(events.toasts.length, 1);
});

test("an untracked companion undo restores the answer when live sync fails", async () => {
  const { page, events } = loadPlayPage(() => Promise.reject(new Error("network unavailable")));
  const latest = { id: "yes", answerId: "yes", entryId: "answer-1-1", label: "Yes", at: Date.now() };
  const undoDeadline = Date.now() + 2_000;
  const game = {
    mode: "companion",
    roomCode: "123456",
    roomClockOffsetMs: 0,
    deadline: Date.now() + 60_000,
    undoDeadline,
    recentAnswers: [latest],
    answerHistory: [latest],
  };
  const context = {
    data: {
      game,
      canUndo: true,
      undoingAnswer: false,
      answeringQuestion: false,
      advancedSettings: {},
      isEnglish: true,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.undoLastAnswer.call(context);

  assert.deepEqual(game.recentAnswers, [latest]);
  assert.deepEqual(game.answerHistory, [latest]);
  assert.equal(game.undoDeadline, undoDeadline);
  assert.equal(context.data.latestAnswer, latest);
  assert.equal(context.data.canUndo, true);
  assert.ok(context.data.undoSeconds > 0);
  assert.equal(context.data.undoingAnswer, false);
  assert.equal(events.toasts.length, 1);
});

test("a companion pause remains on the confirmed state when live sync fails", async () => {
  const { page, events } = loadPlayPage(() => Promise.reject(new Error("network unavailable")));
  const deadline = Date.now() + 60_000;
  const game = {
    mode: "companion",
    roomCode: "123456",
    roomClockOffsetMs: 0,
    config: { durationSec: 300 },
    paused: false,
    deadline,
  };
  const context = {
    data: { game, paused: false, remainingSec: 60, advancedSettings: {}, isEnglish: true, pauseSyncing: false },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.togglePause.call(context);

  assert.equal(game.paused, false);
  assert.equal(game.deadline, deadline);
  assert.equal(context.data.paused, false);
  assert.equal(context.data.pauseSyncing, false);
  assert.equal(events.toasts.length, 1);
});

test("host polling recovers a cloud-committed seer hunt after its transition response was lost", async () => {
  const deadline = Date.now() + 15_000;
  const state = {
    phase: "seerHunt",
    revision: 9,
    deadline,
    serverNow: Date.now(),
    questionTrackingEnabled: true,
    questionStats: [{ playerId: "p1", questionCount: 2 }],
  };
  const { page, events } = loadPlayPage(() => Promise.resolve(null), () => Promise.resolve(state));
  const game = {
    mode: "companion",
    phase: "play",
    roomCode: "123456",
    roomRevision: 8,
    roomClockOffsetMs: 0,
    deadline: Date.now() + 30_000,
    undoDeadline: Date.now() + 1000,
  };
  const context = {
    data: { game, advancedSettings: { bgmEnabled: true, easterEggEnabled: false } },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.refreshCompanionState.call(context);

  assert.equal(game.phase, "seerHunt");
  assert.equal(game.huntDeadline, deadline);
  assert.equal(game.roomRevision, 9);
  assert.equal(game.undoDeadline, undefined);
  assert.ok(game.playRemainingSec > 0);
  assert.deepEqual(game.questionStats, state.questionStats);
  assert.equal(events.saves.length, 1);
  assert.equal(events.audioStarts.at(-1).options.mode, "judgement");
  assert.equal(events.audioStarts.at(-1).options.startBgm, true);
  assert.deepEqual(events.voices, ["guessed"]);
  assert.equal(events.redirects.length, 1);
  assert.equal(events.redirects[0].url, "/subpackages/werewolf/judgement/index");
});

test("host polling recovers a cloud-committed wolf hunt with its finale soundtrack", async () => {
  const deadline = Date.now() + 60_000;
  const state = { phase: "wolfHunt", revision: 12, deadline, serverNow: Date.now() };
  const { page, events } = loadPlayPage(() => Promise.resolve(null), () => Promise.resolve(state));
  const game = {
    mode: "companion",
    phase: "play",
    roomCode: "123456",
    roomRevision: 11,
    roomClockOffsetMs: 0,
    deadline: Date.now() - 100,
  };
  const context = {
    data: { game, advancedSettings: { bgmEnabled: true, easterEggEnabled: false } },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.refreshCompanionState.call(context);

  assert.equal(game.phase, "wolfHunt");
  assert.equal(game.discussionDeadline, deadline);
  assert.equal(game.playRemainingSec, 0);
  assert.equal(events.audioStarts.at(-1).options.mode, "judgement");
  assert.deepEqual(events.voices, ["wolfHunt"]);
  assert.equal(events.redirects.length, 1);
  assert.equal(events.redirects[0].url, "/subpackages/werewolf/judgement/index");
});

test("host polling skips a missed judgement response and follows the cloud result", async () => {
  const outcome = { winner: "village", reason: "wolfFound", targetId: "player-1" };
  const state = {
    phase: "result",
    revision: 15,
    serverNow: Date.now(),
    outcome,
    questionTrackingEnabled: true,
    questionStats: [{ playerId: "player-2", questionCount: 3 }],
  };
  const { page, events } = loadPlayPage(() => Promise.resolve(null), () => Promise.resolve(state));
  const game = {
    mode: "companion",
    phase: "play",
    roomCode: "123456",
    roomRevision: 12,
    roomClockOffsetMs: 0,
    deadline: Date.now() + 30_000,
    undoDeadline: Date.now() + 1000,
  };
  const context = {
    data: { game, advancedSettings: { bgmEnabled: true } },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await page.refreshCompanionState.call(context);

  assert.equal(game.phase, "result");
  assert.deepEqual(game.outcome, outcome);
  assert.equal(game.roomRevision, 15);
  assert.equal(game.undoDeadline, undefined);
  assert.deepEqual(game.questionStats, state.questionStats);
  assert.equal(events.audioStarts.length, 0);
  assert.equal(events.redirects.length, 1);
  assert.equal(events.redirects[0].url, "/subpackages/werewolf/result/index");
});

test("multiple queued callers require a host number selection and the answer keeps that id", async () => {
  const template = fs.readFileSync("miniprogram/subpackages/werewolf/play/index.wxml", "utf8");
  assert.match(template, /wx:if="\{\{hasPendingQuestions\}\}" class="host-question-queue"/);
  assert.match(template, /hasMultiplePendingQuestions && !activeQuestion/);
  const q1 = { id: "q-1", number: 1, playerId: "player-2", seat: 2, name: "P2", text: "First", status: "pending" };
  const q2 = { id: "q-2", number: 2, playerId: "player-3", seat: 3, name: "P3", text: "Second", status: "pending" };
  const syncPatches = [];
  const selectedState = {
    phase: "play",
    revision: 6,
    questionTrackingEnabled: true,
    questionLog: [q1, q2],
    pendingQuestions: [q1, q2],
    pendingQuestion: q2,
    activeQuestion: q2,
  };
  const answeredQ2 = { ...q2, status: "answered", answerId: "yes", answerLabel: "Yes", answeredAt: Date.now() };
  const { page } = loadPlayPage(
    async (_game, patch) => {
      syncPatches.push(patch);
      return {
        phase: "play",
        revision: 7,
        questionTrackingEnabled: true,
        questionLog: [q1, answeredQ2],
        pendingQuestions: [q1],
        pendingQuestion: q1,
        activeQuestion: q1,
        latestAnswer: { ...patch.latestAnswer, id: "yes", questionId: q2.id, questionNumber: q2.number },
      };
    },
    async () => ({
      phase: "play",
      revision: 5,
      deadline: Date.now() + 60_000,
      serverNow: Date.now(),
      paused: false,
      questionTrackingEnabled: true,
      questionLog: [q1, q2],
      pendingQuestions: [q1, q2],
      pendingQuestion: q1,
      activeQuestion: q1,
    }),
    { selectQuestion: async () => selectedState },
  );
  const game = {
    mode: "companion",
    phase: "play",
    roomCode: "123456",
    roomRevision: 4,
    roomClockOffsetMs: 0,
    deadline: Date.now() + 60_000,
    recentAnswers: [],
    answerHistory: [],
  };
  const context = {
    data: {
      game,
      advancedSettings: { hapticsEnabled: false },
      answers: [{ id: "yes", label: "Yes", icon: "✓", tone: "green" }],
      remainingSec: 60,
      paused: false,
      pauseSyncing: false,
      answeringQuestion: false,
      questionTrackingEnabled: true,
      activeQuestion: null,
      pendingQuestions: [],
      questionActionId: "",
      isEnglish: true,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyCompanionAnswerState(state) { return page.applyCompanionAnswerState.call(this, state); },
  };

  await page.refreshCompanionState.call(context);
  assert.equal(context.data.pendingQuestions.length, 2);
  assert.equal(context.data.hasPendingQuestions, true);
  assert.equal(context.data.hasMultiplePendingQuestions, true);
  assert.equal(context.data.currentQuestion.id, q1.id);
  assert.equal(context.data.activeQuestion, null);

  await page.answerQuestion.call(context, { currentTarget: { dataset: { id: "yes" } } });
  assert.equal(syncPatches.length, 0);

  await page.selectQueuedQuestion.call(context, { currentTarget: { dataset: { id: q2.id } } });
  assert.equal(context.data.activeQuestion.id, q2.id);
  assert.equal(context.data.currentQuestion.id, q2.id);
  await page.answerQuestion.call(context, { currentTarget: { dataset: { id: "yes" } } });

  assert.equal(syncPatches.length, 1);
  assert.equal(syncPatches[0].latestAnswer.questionId, q2.id);
  assert.equal(syncPatches[0].latestAnswer.questionNumber, 2);
  assert.equal(context.data.activeQuestion.id, q1.id);
});


