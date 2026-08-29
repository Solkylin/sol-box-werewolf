const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const gameConstants = require("../miniprogram/utils/constants");

function loadPlayerPage(session, {
  getRoomState = () => {},
  joinRoom = () => {},
  confirmRole = () => {},
  submitQuestion = () => {},
  submitVote = () => {},
  withdrawQuestion = () => {},
  loadAdvancedSettings = () => ({ keepScreenOn: true }),
  applyAudioSettings = () => {},
} = {}) {
  let page = null;
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/online-player/index.js", "utf8");
  const modules = {
    "../../../utils/constants": gameConstants,
    "../../../utils/audio": { applyAudioSettings, setBgmMode() {} },
    "../../../utils/companion": {
      clearPlayerSession: () => { session.cleared += 1; },
      getRoomState,
      joinRoom,
      confirmRole,
      loadPlayerSession: () => ({}),
      savePlayerSession() {},
      submitVote,
      submitQuestion,
      withdrawQuestion,
    },
    "../../../utils/i18n": { getLanguage: () => "zh", setNavigationTitle() {} },
    "../../../utils/preferences": { loadAdvancedSettings },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    Date,
    Math,
    Number,
    String,
    Boolean,
    Set,
    console,
    setInterval() { return 1; },
    clearInterval() {},
    wx: { setKeepScreenOn() {}, redirectTo() {}, showToast() {}, reLaunch() {} },
  });
  const applyState = page.applyState;
  const syncMusicForState = page.syncMusicForState;
  page.applyState = function applyStateWithPageMethods(...args) {
    if (typeof this.syncMusicForState !== "function") {
      this.syncMusicForState = syncMusicForState.bind(this);
    }
    return applyState.apply(this, args);
  };
  return page;
}

test("a closed companion room stops player polling and clears reconnect state", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  let stopped = 0;
  let awake = null;
  let clockUpdates = 0;
  const instance = {
    data: { isEnglish: false, state: { phase: "play" }, selectedVoteId: "" },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() { stopped += 1; },
    setScreenAwake(value) { awake = value; },
    updateClock() { clockUpdates += 1; },
  };

  page.applyState.call(instance, {
    phase: "closed",
    joined: true,
    serverNow: Date.now(),
    nightStep: 0,
  });

  assert.equal(session.cleared, 1);
  assert.equal(stopped, 1);
  assert.equal(awake, false);
  assert.equal(clockUpdates, 1);

  let started = 0;
  page.onShow.call({
    data: { state: { phase: "closed" }, joined: true },
    startTimers() { started += 1; },
    setScreenAwake(value) { awake = value; },
  });
  assert.equal(started, 0);
  assert.equal(awake, false);
});

test("saved player sessions recover a closed room state without attempting to join again", async () => {
  const session = { cleared: 0 };
  let stateCalls = 0;
  let joinCalls = 0;
  const page = loadPlayerPage(session, {
    getRoomState: async () => {
      stateCalls += 1;
      return { phase: "closed", joined: true, nightStep: 0, serverNow: Date.now() };
    },
    joinRoom: () => { joinCalls += 1; },
  });
  const instance = {
    data: { roomCode: "123456", nickname: "Player", isEnglish: false, state: null, selectedVoteId: "" },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  await page.reconnect.call(instance);
  assert.equal(stateCalls, 1);
  assert.equal(joinCalls, 0);
  assert.equal(instance.data.state.phase, "closed");
  assert.equal(session.cleared, 1);
});

test("stale player reconnect data is cleared when the room no longer contains that player", async () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session, {
    getRoomState: async () => ({ phase: "lobby", joined: false, canJoin: true, nightStep: 0, serverNow: Date.now() }),
  });
  const instance = {
    data: { roomCode: "123456", nickname: "Player", isEnglish: false, state: null, selectedVoteId: "" },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  await page.reconnect.call(instance);
  assert.equal(instance.data.joined, false);
  assert.equal(session.cleared, 1);
});

test("a transient reconnect failure keeps the saved session for the next poll", async () => {
  const session = { cleared: 0 };
  let calls = 0;
  const page = loadPlayerPage(session, {
    getRoomState: async () => {
      calls += 1;
      if (calls === 1) throw new Error("network temporarily unavailable");
      return {
        phase: "lobby",
        revision: 2,
        joined: true,
        joinedCount: 2,
        playerCount: 4,
        self: { id: "player-2", seat: 2, name: "Player", role: "" },
        players: [],
        serverNow: Date.now(),
      };
    },
  });
  const instance = {
    data: { roomCode: "123456", nickname: "Player", isEnglish: false, state: null, selectedVoteId: "", reconnecting: true },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  await page.reconnect.call(instance);
  assert.equal(session.cleared, 0);
  assert.equal(instance.data.reconnecting, true);
  await page.reconnect.call(instance);
  assert.equal(session.cleared, 0);
  assert.equal(instance.data.joined, true);
  assert.equal(instance.data.reconnecting, false);
});

test("an older reconnect response cannot clear a newly joined player session", async () => {
  const session = { cleared: 0 };
  let releaseReconnect;
  const pendingReconnect = new Promise((resolve) => { releaseReconnect = resolve; });
  const page = loadPlayerPage(session, {
    getRoomState: () => pendingReconnect,
    joinRoom: async () => ({
      phase: "lobby",
      revision: 3,
      joined: true,
      self: { id: "player-2", seat: 2, name: "P2" },
      serverNow: Date.now(),
    }),
  });
  const instance = {
    data: {
      roomCode: "123456",
      nickname: "P2",
      isEnglish: false,
      state: null,
      selectedVoteId: "",
      joining: false,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  const reconnect = page.reconnect.call(instance);
  await page.confirmJoin.call(instance);
  releaseReconnect({
    phase: "lobby",
    revision: 3,
    joined: false,
    canJoin: true,
    serverNow: Date.now(),
  });
  await reconnect;

  assert.equal(session.cleared, 0);
  assert.equal(instance.data.joined, true);
  assert.equal(instance.data.self.id, "player-2");
});

test("a new judgement phase clears an unsubmitted vote selection", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: { isEnglish: false, state: { phase: "seerHunt" }, selectedVoteId: "player-1" },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  page.applyState.call(instance, {
    phase: "wolfHunt",
    joined: true,
    nightStep: 0,
    serverNow: Date.now(),
  });

  assert.equal(instance.data.selectedVoteId, "");
});

test("player reconnect preserves the public host transition reason in its latest snapshot", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: { isEnglish: false, state: { phase: "wolfHunt" }, selectedVoteId: "" },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };

  const applied = page.applyState.call(instance, {
    phase: "wolfHunt",
    revision: 12,
    joined: true,
    transitionReason: "hostSkip",
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    serverNow: Date.now(),
  });

  assert.equal(applied, true);
  assert.equal(instance.data.state.transitionReason, "hostSkip");
});

test("guest question entry submits a stable client id and closes after cloud acknowledgement", async () => {
  const session = { cleared: 0 };
  const calls = [];
  const page = loadPlayerPage(session, {
    submitQuestion: async (roomCode, question, clientQuestionId) => {
      calls.push({ roomCode, question, clientQuestionId });
      return {
        phase: "play",
        joined: true,
        self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
        questionTrackingEnabled: true,
        questionLog: [{ id: "q-1", number: 1, playerId: "player-2", seat: 2, name: "P2", text: question }],
        serverNow: Date.now(),
      };
    },
  });
  const instance = {
    data: {
      roomCode: "123456",
      isEnglish: false,
      state: { phase: "play", questionTrackingEnabled: true, paused: false },
      joined: true,
      remainingSec: 120,
      nickname: "P2",
      selectedVoteId: "",
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    canSubmitQuestion() { return page.canSubmitQuestion.call(this); },
    sendQuestion(question, quick) { return page.sendQuestion.call(this, question, quick); },
    setScreenAwake() {},
    updateClock() {},
  };
  page.openQuestionComposer.call(instance);
  page.inputQuestion.call(instance, { detail: { value: "  它是建筑吗？  " } });
  await page.confirmQuestion.call(instance);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].roomCode, "123456");
  assert.equal(calls[0].question, "它是建筑吗？");
  assert.ok(calls[0].clientQuestionId);
  assert.equal(instance.data.questionComposerOpen, false);
  assert.equal(instance.data.questionDraft, "");
});

test("guest quick question registers the seat immediately without requiring text", async () => {
  const session = { cleared: 0 };
  const calls = [];
  const page = loadPlayerPage(session, {
    submitQuestion: async (roomCode, question, clientQuestionId, quick) => {
      calls.push({ roomCode, question, clientQuestionId, quick });
      return {
        phase: "play",
        joined: true,
        self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
        questionTrackingEnabled: true,
        questionLog: [{ id: "q-quick", number: 7, playerId: "player-2", seat: 2, name: "P2", text: "" }],
        serverNow: Date.now(),
      };
    },
  });
  const instance = {
    data: {
      roomCode: "123456",
      isEnglish: false,
      state: { phase: "play", questionTrackingEnabled: true, paused: false },
      joined: true,
      remainingSec: 120,
      nickname: "P2",
      selectedVoteId: "",
      submittingQuestion: false,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    canSubmitQuestion() { return page.canSubmitQuestion.call(this); },
    sendQuestion(question, quick) { return page.sendQuestion.call(this, question, quick); },
    setScreenAwake() {},
    updateClock() {},
  };
  await page.submitQuickQuestion.call(instance);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].question, "");
  assert.equal(calls[0].quick, true);
  assert.ok(calls[0].clientQuestionId);
  assert.equal(instance.data.visibleQuestions[0].number, 7);
  assert.equal(instance.data.hasVisibleQuestions, true);
});

test("every companion sees the selected caller and only the owner can withdraw its pending number", async () => {
  const template = fs.readFileSync("miniprogram/subpackages/werewolf/online-player/index.wxml", "utf8");
  assert.match(template, /wx:if="\{\{hasVisibleQuestions\}\}" class="question-feed"/);
  const session = { cleared: 0 };
  const calls = [];
  const own = { id: "q-own", number: 4, playerId: "player-2", seat: 2, name: "P2", text: "Own question", status: "pending" };
  const other = { id: "q-other", number: 5, playerId: "player-3", seat: 3, name: "P3", text: "Other question", status: "pending" };
  const page = loadPlayerPage(session, {
    withdrawQuestion: async (roomCode, questionId) => {
      calls.push({ roomCode, questionId });
      return {
        phase: "play",
        revision: 9,
        joined: true,
        self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
        questionTrackingEnabled: true,
        questionLog: [{ ...own, status: "withdrawn", withdrawnAt: Date.now() }, other],
        pendingQuestions: [other],
        pendingQuestion: other,
        activeQuestion: other,
        serverNow: Date.now(),
      };
    },
  });
  const instance = {
    data: {
      roomCode: "123456",
      isEnglish: false,
      state: null,
      selectedVoteId: "",
      remainingSec: 120,
      withdrawingQuestion: false,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    setScreenAwake() {},
    updateClock() {},
  };
  page.applyState.call(instance, {
    phase: "play",
    revision: 8,
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    questionTrackingEnabled: true,
    questionLog: [own, other],
    pendingQuestions: [own, other],
    pendingQuestion: other,
    activeQuestion: other,
    serverNow: Date.now(),
  });

  assert.equal(instance.data.currentQuestion.id, other.id);
  assert.equal(instance.data.ownPendingQuestion.id, own.id);
  assert.equal(instance.data.hasVisibleQuestions, true);
  assert.equal(instance.data.visibleQuestions.find((question) => question.id === own.id).canWithdraw, true);
  assert.equal(instance.data.visibleQuestions.find((question) => question.id === other.id).canWithdraw, false);

  await page.performWithdrawQuestion.call(instance, own.id);
  assert.deepEqual(calls, [{ roomCode: "123456", questionId: own.id }]);
  assert.equal(instance.data.ownPendingQuestion, null);
  assert.equal(instance.data.currentQuestion.id, other.id);
  assert.equal(instance.data.visibleQuestions.find((question) => question.id === own.id).status, "withdrawn");
});

test("guest vote cards expand the selected player's numbered-question statistics", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: {
      isEnglish: false,
      questionStatsByPlayer: {
        "player-3": {
          playerId: "player-3",
          seat: 3,
          name: "P3",
          questionCount: 3,
          answerCounts: { yes: 0, no: 2, unknown: 0, close: 1, far: 0 },
        },
      },
    },
    setData(update) { this.data = { ...this.data, ...update }; },
  };
  page.selectVote.call(instance, { currentTarget: { dataset: { id: "player-3" } } });
  assert.equal(instance.data.selectedVoteId, "player-3");
  assert.equal(instance.data.selectedQuestionStat.questionCount, 3);
  assert.equal(instance.data.selectedQuestionStat.answerItems.find((item) => item.id === "no").count, 2);
  assert.equal(instance.data.selectedQuestionStat.answerItems.find((item) => item.id === "close").count, 1);
});

test("player polling honors a music toggle changed after page load", () => {
  const session = { cleared: 0 };
  const calls = [];
  const currentSettings = { bgmEnabled: false, bgmType: "mystery", bgmVolume: 0.25 };
  const page = loadPlayerPage(session, {
    loadAdvancedSettings: () => currentSettings,
    applyAudioSettings(settings, options) { calls.push({ settings, options }); },
  });
  const instance = {
    data: {},
    audioSettings: { bgmEnabled: true, bgmType: "suspense", bgmVolume: 0.65 },
  };

  page.syncMusicForState.call(instance, { phase: "play" }, 120);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].settings, currentSettings);
  assert.equal(calls[0].options.startBgm, false);
  assert.equal(instance.audioSettings, currentSettings);
});

test("player role stays hidden in guessing phase until explicitly revealed", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: { isEnglish: false, state: { phase: "roles" }, selectedVoteId: "" },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };
  page.applyState.call(instance, {
    phase: "play",
    revision: 4,
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "werewolf" },
    secretWord: "故宫",
    serverNow: Date.now(),
  });
  assert.equal(instance.data.roleRevealed, false);
  page.toggleRoleSecret.call(instance);
  assert.equal(instance.data.roleRevealed, true);
  page.toggleRoleSecret.call(instance);
  assert.equal(instance.data.roleRevealed, false);
});

test("player can confirm a role once and receives the server acknowledgement", async () => {
  const session = { cleared: 0 };
  let calls = 0;
  const page = loadPlayerPage(session, {
    confirmRole: async () => {
      calls += 1;
      return {
        phase: "roles",
        revision: 5,
        joined: true,
        roleConfirmed: true,
        self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
        serverNow: Date.now(),
      };
    },
  });
  const instance = {
    data: { roomCode: "123456", isEnglish: false, state: { phase: "roles" }, confirmingRole: false },
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    setScreenAwake() {},
    updateClock() {},
  };
  await page.confirmRole.call(instance);
  assert.equal(calls, 1);
  assert.equal(instance.data.roleConfirmed, true);
  await page.confirmRole.call(instance);
  assert.equal(calls, 1);
});

test("player companion state ignores an out-of-order lower revision", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: { isEnglish: false, state: { phase: "result", revision: 9 }, selectedVoteId: "" },
    lastAppliedRevision: 9,
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };
  const applied = page.applyState.call(instance, {
    phase: "play",
    revision: 8,
    joined: true,
    serverNow: Date.now(),
    questionTrackingEnabled: true,
    questionLog: [],
  });
  assert.equal(applied, false);
  assert.equal(instance.data.state.phase, "result");
  assert.equal(instance.lastAppliedRevision, 9);
});

test("reconnecting to a submitted vote restores both the selected card and its statistics", () => {
  const session = { cleared: 0 };
  const page = loadPlayerPage(session);
  const instance = {
    data: { isEnglish: false, state: { phase: "seerHunt" }, selectedVoteId: "", nickname: "P2" },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopTimers() {},
    setScreenAwake() {},
    updateClock() {},
  };
  page.applyState.call(instance, {
    phase: "wolfHunt",
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    selfVoteId: "player-3",
    questionTrackingEnabled: true,
    questionStatsByPlayer: {
      "player-3": {
        playerId: "player-3",
        seat: 3,
        name: "P3",
        questionCount: 5,
        answerCounts: { yes: 2, no: 2, unknown: 0, close: 1, far: 0 },
      },
    },
    candidates: [{ id: "player-3", seat: 3, name: "P3" }],
    nightStep: 0,
    serverNow: Date.now(),
  });
  assert.equal(instance.data.selectedVoteId, "player-3");
  assert.equal(instance.data.selectedQuestionStat.questionCount, 5);
  assert.equal(instance.data.selectedQuestionStat.answerItems.find((item) => item.id === "yes").count, 2);
});

test("a question acknowledgement cannot be overwritten by an older same-revision poll", async () => {
  const session = { cleared: 0 };
  let releasePoll;
  const pendingPoll = new Promise((resolve) => { releasePoll = resolve; });
  const page = loadPlayerPage(session, {
    getRoomState: () => pendingPoll,
    submitQuestion: async () => ({
      phase: "play",
      revision: 7,
      joined: true,
      self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
      questionTrackingEnabled: true,
      questionLog: [{ id: "q-1", number: 1, playerId: "player-2", seat: 2, name: "P2", text: "Question" }],
      serverNow: Date.now(),
    }),
  });
  const instance = {
    data: {
      roomCode: "123456",
      isEnglish: false,
      state: { phase: "play", revision: 7, questionTrackingEnabled: true, paused: false },
      joined: true,
      remainingSec: 120,
      nickname: "P2",
      selectedVoteId: "",
      submittingQuestion: false,
    },
    lastAppliedRevision: 7,
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    canSubmitQuestion() { return page.canSubmitQuestion.call(this); },
    setScreenAwake() {},
    updateClock() {},
  };

  const refresh = page.refreshState.call(instance);
  await page.sendQuestion.call(instance, "Question", false);
  releasePoll({
    phase: "play",
    revision: 7,
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    questionTrackingEnabled: true,
    questionLog: [],
    serverNow: Date.now(),
  });
  await refresh;

  assert.equal(instance.data.state.questionLog.length, 1);
  assert.equal(instance.data.visibleQuestions[0].id, "q-1");
  assert.equal(instance.lastAppliedStateRequestId, 2);
});

test("vote submission blocks new polls and rejects an older same-revision poll", async () => {
  const session = { cleared: 0 };
  let releasePoll;
  let releaseVote;
  let pollCalls = 0;
  const pendingPoll = new Promise((resolve) => { releasePoll = resolve; });
  const pendingVote = new Promise((resolve) => { releaseVote = resolve; });
  const page = loadPlayerPage(session, {
    getRoomState: () => {
      pollCalls += 1;
      return pendingPoll;
    },
    submitVote: () => pendingVote,
  });
  const instance = {
    data: {
      roomCode: "123456",
      isEnglish: false,
      state: { phase: "wolfHunt", revision: 11 },
      joined: true,
      nickname: "P2",
      selectedVoteId: "player-3",
      submittingVote: false,
    },
    lastAppliedRevision: 11,
    setData(update) { this.data = { ...this.data, ...update }; },
    applyState(state, requestId) { return page.applyState.call(this, state, requestId); },
    setScreenAwake() {},
    updateClock() {},
  };

  const oldRefresh = page.refreshState.call(instance);
  const vote = page.confirmVote.call(instance);
  await page.refreshState.call(instance);
  assert.equal(pollCalls, 1);

  releaseVote({
    phase: "wolfHunt",
    revision: 11,
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    selfVoteId: "player-3",
    candidates: [{ id: "player-3", seat: 3, name: "P3" }],
    serverNow: Date.now(),
  });
  await vote;
  releasePoll({
    phase: "wolfHunt",
    revision: 11,
    joined: true,
    self: { id: "player-2", seat: 2, name: "P2", role: "villager" },
    selfVoteId: "",
    candidates: [{ id: "player-3", seat: 3, name: "P3" }],
    serverNow: Date.now(),
  });
  await oldRefresh;

  assert.equal(instance.data.state.selfVoteId, "player-3");
  assert.equal(instance.data.selectedVoteId, "player-3");
  assert.equal(instance.lastAppliedStateRequestId, 2);
});


