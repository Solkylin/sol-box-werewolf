const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadHostPage(states, savedGames, overrides = {}) {
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/online-host/index.js", "utf8");
  let page = null;
  const events = { modals: [], toasts: [], relaunches: [], clearCalls: 0, closeCalls: [] };
  const modules = {
    "../../../utils/constants": { ROLE_META: {} },
    "../../../utils/session": {
      clearGame() { events.clearCalls += 1; },
      loadGame() {},
      saveGame(game) { savedGames.push({ ...game }); },
    },
    "../../../utils/audio": { applyAudioSettings() {}, setBgmMode() {} },
    "../../../utils/preferences": { loadAdvancedSettings() { return {}; }, normalizeAdvancedSettings(value) { return value; } },
    "../../../utils/companion": {
      closeRoom: async (...args) => {
        events.closeCalls.push(args);
        return overrides.closeRoom ? overrides.closeRoom(...args) : {};
      },
      getRoomState: async () => states.shift(),
      refreshRoomQr() {},
      setRoomPhase: overrides.setRoomPhase || (() => {}),
    },
    "../../../utils/i18n": { getLanguage() { return "en"; }, setNavigationTitle() {} },
    "../../../utils/gameFlow": { getGameRoute: () => "/subpackages/werewolf/restored/index" },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    Date,
    Math,
    Number,
    Boolean,
    String,
    console: { warn() {} },
    setInterval() { return 1; },
    clearInterval() {},
    wx: {
      redirectTo: overrides.redirectTo || (() => {}),
      showModal(options) { events.modals.push(options); },
      showToast(options) { events.toasts.push(options); },
      reLaunch(options) { events.relaunches.push(options); },
      cloud: { getTempFileURL() {} },
    },
  });
  return { page, events };
}

test("host room recovery persists cloud-authoritative night and paused play state", async () => {
  const savedGames = [];
  const { page } = loadHostPage([
    { phase: "night", nightStep: 3, revision: 4, transitionReason: "hostSkip", serverNow: Date.now(), players: [] },
    { phase: "play", deadline: Date.now() + 120000, paused: true, pauseRemainingSec: 42, revision: 5, transitionReason: "hostResume", serverNow: Date.now(), players: [] },
  ], savedGames);
  const game = { phase: "onlineRoles", players: [] };
  const instance = {
    data: { roomCode: "123456", game, isEnglish: true },
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    stopPolling() {},
    applyRoomState() {},
    refreshQrCode() {},
  };

  await page.refreshRoom.call(instance);
  assert.equal(game.phase, "night");
  assert.equal(game.nightStep, 3);
  assert.equal(game.roomRevision, 4);
  assert.equal(game.transitionReason, "hostSkip");

  await page.refreshRoom.call(instance);
  assert.equal(game.phase, "play");
  assert.equal(game.paused, true);
  assert.equal(game.pauseRemainingSec, 42);
  assert.equal(game.roomRevision, 5);
  assert.equal(game.transitionReason, "hostResume");
  assert.ok(savedGames.length >= 2);
});

test("delivering roles advances the host revision before an older lobby poll can apply", async () => {
  const savedGames = [];
  const roleState = {
    phase: "roles",
    revision: 4,
    serverNow: Date.now(),
    players: [],
    joinedCount: 4,
    playerCount: 4,
  };
  let rolePayload = null;
  const { page } = loadHostPage([], savedGames, {
    setRoomPhase: async (roomCode, phase, patch) => {
      rolePayload = { roomCode, phase, patch };
      return { ...roleState, questionTrackingEnabled: true };
    },
  });
  const game = { phase: "onlineLobby", roomRevision: 3, players: [], config: { advancedSettings: { questionTrackingEnabled: true } } };
  const instance = {
    data: { roomCode: "123456", game, isEnglish: true, allJoined: true, acting: false, playerCount: 4 },
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    applyRoomState(state, nextGame, rolesStarted) { return page.applyRoomState.call(this, state, nextGame, rolesStarted); },
    updateQrUrl() {},
  };

  await page.startRoleDeal.call(instance);
  assert.equal(instance.lastAppliedRevision, 4);
  assert.equal(instance.data.rolesStarted, true);
  assert.equal(game.roomRevision, 4);
  assert.equal(game.questionTrackingEnabled, true);
  assert.equal(rolePayload.patch.questionTrackingEnabled, true);
  assert.equal(page.acceptRoomState.call(instance, { phase: "lobby", revision: 3 }), false);
});

test("host merges per-player role confirmations and keeps start-night available", () => {
  const savedGames = [];
  const { page } = loadHostPage([], savedGames);
  const game = { phase: "onlineRoles", roomRevision: 4, players: [] };
  const instance = {
    data: { roomCode: "123456", game, isEnglish: false, playerCount: 4 },
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    updateQrUrl() {},
  };
  page.applyRoomState.call(instance, {
    phase: "roles",
    revision: 5,
    joinedCount: 4,
    playerCount: 4,
    players: [
      { id: "host", seat: 1, name: "Mayor", joined: true, isMayor: true },
      { id: "p2", seat: 2, name: "P2", joined: true, isMayor: false },
      { id: "p3", seat: 3, name: "P3", joined: true, isMayor: false },
      { id: "p4", seat: 4, name: "P4", joined: true, isMayor: false },
    ],
    roleConfirmations: [
      { id: "host", joined: true, confirmed: true },
      { id: "p2", joined: true, confirmed: true },
      { id: "p3", joined: true, confirmed: false },
      { id: "p4", joined: true, confirmed: false },
    ],
  }, game, true);
  assert.equal(instance.data.roleConfirmedCount, 2);
  assert.equal(instance.data.players.find((player) => player.id === "p2").roleConfirmed, true);
  assert.equal(instance.data.players.find((player) => player.id === "p3").roleConfirmed, false);
});

test("a stale start-night response waits for the newer room state instead of redirecting", async () => {
  const savedGames = [];
  const redirects = [];
  const { page } = loadHostPage([], savedGames, {
    setRoomPhase: async () => ({ phase: "night", revision: 4, serverNow: Date.now() }),
    redirectTo: (payload) => redirects.push(payload),
  });
  let refreshCalls = 0;
  const game = { phase: "onlineRoles", roomRevision: 5, players: [] };
  const instance = {
    data: { roomCode: "123456", game, acting: false },
    lastAppliedRevision: 5,
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    refreshRoom() { refreshCalls += 1; },
  };

  await page.startNight.call(instance);
  assert.equal(game.phase, "onlineRoles");
  assert.equal(game.roomRevision, 5);
  assert.equal(instance.data.acting, false);
  assert.equal(refreshCalls, 1);
  assert.equal(redirects.length, 0);
});

test("the host closing its own room cannot receive the other-host closure dialog from an in-flight poll", async () => {
  const savedGames = [];
  let resolvePoll;
  let resolveClose;
  const pendingPoll = new Promise((resolve) => { resolvePoll = resolve; });
  const pendingClose = new Promise((resolve) => { resolveClose = resolve; });
  const { page, events } = loadHostPage([pendingPoll], savedGames, {
    closeRoom: () => pendingClose,
  });
  const game = { mode: "companion", roomRevision: 7, players: [] };
  let stopped = 0;
  const instance = {
    data: { roomCode: "123456", game, isEnglish: true },
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    stopPolling() { stopped += 1; this.pollTimer = null; },
    applyRoomState() {},
    refreshQrCode() {},
    finishOwnRoomClose() { return page.finishOwnRoomClose.call(this); },
    resumePollingAfterCloseFailure() { return page.resumePollingAfterCloseFailure.call(this); },
    reconcileOwnRoomClose() { return page.reconcileOwnRoomClose.call(this); },
  };

  const poll = page.refreshRoom.call(instance);
  page.cancelRoom.call(instance);
  assert.equal(events.modals.length, 1);
  const close = events.modals[0].success({ confirm: true });
  assert.equal(instance.ownRoomClosePending, true);
  resolvePoll({ phase: "closed", revision: 8, players: [] });
  await poll;
  resolveClose({ ok: true });
  await close;

  assert.equal(events.modals.length, 1);
  assert.deepEqual(events.closeCalls, [["123456", 7]]);
  assert.equal(events.clearCalls, 1);
  assert.equal(events.relaunches.length, 1);
  assert.ok(stopped >= 2);
});

test("a room closed by another host session still shows the host closure dialog", async () => {
  const savedGames = [];
  const { page, events } = loadHostPage([
    { phase: "closed", revision: 8, players: [] },
  ], savedGames);
  const instance = {
    data: { roomCode: "123456", game: { mode: "companion", players: [] }, isEnglish: true },
    setData(update) { this.data = { ...this.data, ...update }; },
    acceptRoomState(state) { return page.acceptRoomState.call(this, state); },
    stopPolling() {},
    applyRoomState() {},
    refreshQrCode() {},
  };

  await page.refreshRoom.call(instance);

  assert.equal(events.modals.length, 1);
  assert.equal(events.modals[0].title, "Room closed");
  assert.match(events.modals[0].content, /another host session/);
  assert.equal(events.clearCalls, 1);
});

test("a lost close response reconciles a cloud-closed room without showing a false failure", async () => {
  const savedGames = [];
  const { page, events } = loadHostPage([
    { phase: "closed", revision: 8, players: [] },
  ], savedGames, {
    closeRoom: () => Promise.reject(new Error("network response lost")),
  });
  const instance = {
    data: { roomCode: "123456", game: { mode: "companion", roomRevision: 7, players: [] }, isEnglish: true },
    setData(update) { this.data = { ...this.data, ...update }; },
    stopPolling() { this.pollTimer = null; },
    refreshRoom() {},
    finishOwnRoomClose() { return page.finishOwnRoomClose.call(this); },
    resumePollingAfterCloseFailure() { return page.resumePollingAfterCloseFailure.call(this); },
    reconcileOwnRoomClose() { return page.reconcileOwnRoomClose.call(this); },
  };

  page.cancelRoom.call(instance);
  await events.modals[0].success({ confirm: true });

  assert.equal(events.toasts.length, 0);
  assert.equal(events.clearCalls, 1);
  assert.equal(events.relaunches.length, 1);
});


