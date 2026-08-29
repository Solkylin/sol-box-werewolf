const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { ANSWERS, ROLE } = require("../miniprogram/utils/constants");

function loadJudgementPage({ game = null, liveSettings = {}, isCompanionGame = () => false, submitVote = () => Promise.resolve(), finalizeVote = () => Promise.resolve(), syncGame = () => {}, getRoomState = () => Promise.resolve({}), getNow = () => 1000 } = {}) {
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/judgement/index.js", "utf8");
  let page = null;
  const events = { redirects: [], toasts: [], audioStarts: [], bgmModes: [] };
  const modules = {
    "../../../utils/constants": { ANSWERS, ROLE },
    "../../../utils/gameEngine": { resolveSeerHunt() {}, resolveWolfHunt() {} },
    "../../../utils/session": { loadGame() { return game; }, saveGame() {} },
    "../../../utils/audio": {
      applyAudioSettings(settings, options = {}) {
        events.audioStarts.push({ settings, options });
        if (options.mode) events.bgmModes.push(options.mode);
      },
      playVoice() {},
      setBgmMode(mode) { events.bgmModes.push(mode); },
    },
    "../../../utils/preferences": { loadAdvancedSettings() { return liveSettings; }, normalizeAdvancedSettings(value) { return value; } },
    "../../../utils/i18n": { getLanguage() { return "zh"; }, setNavigationTitle() {} },
    "../../../utils/companion": { getRoomState, isCompanionGame, submitVote, syncGame, finalizeVote },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    Date: { now: getNow },
    Math,
    Number,
    Set,
    console: { warn() {} },
    setInterval: () => 1,
    clearInterval() {},
    wx: {
      redirectTo(payload) { events.redirects.push(payload); },
      showToast(payload) { events.toasts.push(payload); },
    },
  });
  return { page, events };
}

function createPageContext(page) {
  const context = {
    data: { ...page.data },
    setData(update) { this.data = { ...this.data, ...update }; },
  };
  for (const [name, method] of Object.entries(page)) {
    if (typeof method === "function") context[name] = method.bind(context);
  }
  return context;
}

function runTick(page, seconds) {
  const context = {
    data: {
      game: { discussionDeadline: 1000 + seconds * 1000, roomClockOffsetMs: 0 },
      mode: "wolfHunt",
      discussionDone: false,
      advancedSettings: {},
    },
    spokenWarnings: new Set(),
    setData(update) { this.data = { ...this.data, ...update }; },
    finish() {},
  };
  page.tick.call(context);
  return context.data.timeText;
}

test("judgement countdown formats full minutes and seconds", () => {
  const { page } = loadJudgementPage();
  assert.equal(runTick(page, 60), "01:00");
  assert.equal(runTick(page, 15), "00:15");
});

test("seer and wolf judgement stages continue BGM in the judgement mode", () => {
  for (const phase of ["seerHunt", "wolfHunt"]) {
    const game = {
      phase,
      config: { advancedSettings: { bgmEnabled: true, bgmVolume: 0.4, dynamicBgmEnabled: true } },
      players: [
        { id: "wolf", role: ROLE.WEREWOLF },
        { id: "seer", role: ROLE.SEER },
        { id: "villager", role: ROLE.VILLAGER },
      ],
      huntDeadline: 16000,
      discussionDeadline: 61000,
      roomClockOffsetMs: 0,
    };
    const { page, events } = loadJudgementPage({ game });
    const context = createPageContext(page);

    page.onLoad.call(context);

    assert.ok(events.audioStarts.some(({ options }) => options.startBgm === true && options.mode === "judgement"));
    assert.ok(events.audioStarts.some(({ options }) => options.forceResume === true));
    assert.ok(events.bgmModes.includes("judgement"));
  }
});

test("judgement cannot revive music disabled after the game was created", () => {
  const game = {
    phase: "seerHunt",
    config: { advancedSettings: { bgmEnabled: true, bgmType: "suspense", bgmVolume: 0.45 } },
    players: [
      { id: "wolf", role: ROLE.WEREWOLF },
      { id: "seer", role: ROLE.SEER },
    ],
    huntDeadline: 16000,
    roomClockOffsetMs: 0,
  };
  const { page, events } = loadJudgementPage({ game, liveSettings: { bgmEnabled: false } });
  const context = createPageContext(page);

  page.onLoad.call(context);

  assert.equal(events.audioStarts.length, 1);
  assert.equal(events.audioStarts[0].settings.bgmEnabled, false);
  assert.equal(events.audioStarts[0].options.startBgm, false);
  assert.equal(events.audioStarts[0].options.mode, "judgement");
});

test("a failed companion result sync releases the judgement transition lock", async () => {
  const { page, events } = loadJudgementPage({
    isCompanionGame: () => true,
    syncGame: () => Promise.reject(new Error("network unavailable")),
  });
  const context = {
    data: {
      game: { mode: "companion", roomCode: "123456", roomClockOffsetMs: 0 },
      isEnglish: true,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };

  await assert.doesNotReject(page.finish.call(context, { winner: "village" }));
  assert.equal(context.finishing, false);
  assert.equal(events.redirects.length, 0);
  assert.equal(events.toasts.length, 1);
});

test("expired seer hunt throttles automatic result retries after a sync failure", () => {
  let now = 1000;
  const { page } = loadJudgementPage({ getNow: () => now });
  const finishCalls = [];
  const context = {
    data: {
      game: { huntDeadline: 1000, roomClockOffsetMs: 0 },
      mode: "seerHunt",
      advancedSettings: {},
    },
    spokenWarnings: new Set(),
    setData(update) { this.data = { ...this.data, ...update }; },
    finish(outcome) { finishCalls.push(outcome); },
  };

  page.tick.call(context);
  page.tick.call(context);
  now += 1499;
  page.tick.call(context);
  assert.equal(finishCalls.length, 1);

  now += 1;
  page.tick.call(context);
  assert.equal(finishCalls.length, 2);
  assert.equal(finishCalls[0].reason, "seerSafe");
});

test("selecting a final-judgement card expands that player's question and answer statistics", () => {
  const { page } = loadJudgementPage();
  const instance = {
    data: {
      game: { players: [{ id: "player-1", isMayor: true }] },
      mode: "wolfHunt",
      companionMode: false,
      isEnglish: false,
      questionStatsByPlayer: {
        "player-2": {
          playerId: "player-2",
          seat: 2,
          name: "P2",
          questionCount: 4,
          answerCounts: { yes: 2, no: 1, unknown: 1, close: 0, far: 0 },
        },
      },
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };
  page.selectPlayer.call(instance, { currentTarget: { dataset: { id: "player-2" } } });
  assert.equal(instance.data.selectedId, "player-2");
  assert.equal(instance.data.selectedQuestionStat.questionCount, 4);
  assert.equal(instance.data.selectedQuestionStat.answerItems.find((item) => item.id === "yes").count, 2);
  assert.equal(instance.data.selectedQuestionStat.answerItems.find((item) => item.id === "unknown").count, 1);
  instance.data.selectedId = "";
  instance.data.selectedQuestionStat = null;
  instance.data.leadingId = "player-2";
  page.useVoteLeader.call(instance);
  assert.equal(instance.data.selectedId, "player-2");
  assert.equal(instance.data.selectedQuestionStat.questionCount, 4);
});

test("rapid host vote changes are serialized so the last selected seat wins", async () => {
  const pending = [];
  const calls = [];
  const { page } = loadJudgementPage({
    submitVote(roomCode, targetId) {
      calls.push({ roomCode, targetId });
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  const instance = {
    data: {
      game: {
        roomCode: "123456",
        players: [{ id: "host", isMayor: true, role: ROLE.VILLAGER }],
      },
      mode: "wolfHunt",
      companionMode: true,
      isEnglish: false,
      questionStatsByPlayer: {},
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    refreshCompanionVotes() { return Promise.resolve(); },
    flushHostVote() { return page.flushHostVote.call(this); },
  };

  page.selectPlayer.call(instance, { currentTarget: { dataset: { id: "player-1" } } });
  page.selectPlayer.call(instance, { currentTarget: { dataset: { id: "player-2" } } });
  assert.deepEqual(calls, [{ roomCode: "123456", targetId: "player-1" }]);

  pending.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    { roomCode: "123456", targetId: "player-1" },
    { roomCode: "123456", targetId: "player-2" },
  ]);

  pending.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(instance.hostVoteSubmitting, false);
  assert.equal(instance.pendingHostVoteId, "");
  assert.equal(instance.data.selectedId, "player-2");
});

test("judgement polling follows a cloud result after the confirmation response is lost", async () => {
  const outcome = { winner: "werewolves", reason: "seerFound", targetId: "seer" };
  const state = {
    phase: "result",
    revision: 18,
    serverNow: 1000,
    outcome,
    questionStats: [{ playerId: "seer", questionCount: 2 }],
  };
  const game = {
    mode: "companion",
    phase: "seerHunt",
    roomCode: "123456",
    roomRevision: 17,
    roomClockOffsetMs: 0,
  };
  const { page, events } = loadJudgementPage({
    game,
    isCompanionGame: () => true,
    getRoomState: () => Promise.resolve(state),
  });
  const context = createPageContext(page);
  context.data.game = game;

  await page.refreshCompanionVotes.call(context);

  assert.equal(game.phase, "result");
  assert.deepEqual(game.outcome, outcome);
  assert.equal(game.roomRevision, 18);
  assert.deepEqual(game.questionStats, state.questionStats);
  assert.equal(context.finishing, true);
  assert.equal(events.redirects.length, 1);
  assert.equal(events.redirects[0].url, "/subpackages/werewolf/result/index");
});

test("settlement abstention count is precomputed for WXML compatibility", async () => {
  const state = {
    phase: "wolfHunt",
    revision: 4,
    serverNow: 1000,
    voteSummary: { total: 2, expected: 3, counts: { a: 2 } },
    candidates: [{ id: "a", seat: 1, name: "A" }],
    voteSettlement: { abstainedVoterIds: ["b"] },
    voteRound: 1,
    revoteCandidateIds: [],
    voteHistory: [],
    revoteRequired: false,
    questionTrackingEnabled: false,
  };
  const game = {
    mode: "companion",
    phase: "wolfHunt",
    roomCode: "123456",
    roomClockOffsetMs: 0,
    players: [{ id: "a", seat: 1, name: "A", role: ROLE.VILLAGER }],
  };
  const { page } = loadJudgementPage({
    game,
    isCompanionGame: () => true,
    getRoomState: () => Promise.resolve(state),
  });
  const context = createPageContext(page);
  context.data.game = game;
  await page.refreshCompanionVotes.call(context);
  assert.equal(context.data.voteAbstentionCount, 1);
});

test("werewolf result summary avoids post-parenthesis WXML property access", () => {
  const template = fs.readFileSync("miniprogram/subpackages/werewolf/result/index.wxml", "utf8");
  assert.match(template, /voteSubmittedCount/);
  assert.match(template, /voteAbstentionCount/);
  assert.doesNotMatch(template, /wx:else-if/);
  assert.doesNotMatch(template, /\)\s*\.\s*(length|[A-Za-z_])/);
});

