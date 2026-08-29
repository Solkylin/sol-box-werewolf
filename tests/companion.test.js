const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const COMPANION_MODULE = path.resolve(__dirname, "../miniprogram/utils/companion.js");

test("same-phase recovery resubmits fields that were not persisted", async () => {
  const previousWx = global.wx;
  const previousWarn = console.warn;
  console.warn = () => {};
  const requests = [];
  const storage = {};
  let setPhaseCalls = 0;
  global.wx = {
    cloud: {
      async callFunction({ data }) {
        requests.push(data);
        if (data.action === "setPhase") {
          setPhaseCalls += 1;
          if (setPhaseCalls === 1) throw new Error("temporary network failure");
          return { result: { roomCode: data.roomCode, phase: "play", revision: 3, paused: true, pauseRemainingSec: 120, deadline: 123000, serverNow: 3000 } };
        }
        if (data.action === "getState") {
          return { result: { roomCode: data.roomCode, phase: "play", revision: 2, paused: false, deadline: 125000, serverNow: 2000 } };
        }
        throw new Error(`Unexpected action ${data.action}`);
      },
    },
    getStorageSync: (key) => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { syncGame } = require(COMPANION_MODULE);
  const game = { mode: "companion", roomCode: "123456", roomRevision: 1, phase: "play", paused: true, pauseRemainingSec: 120, deadline: 123000 };

  const state = await syncGame(game, { phase: "play", paused: true, pauseRemainingSec: 120 });

  assert.equal(state.revision, 3);
  assert.equal(setPhaseCalls, 2);
  assert.equal(requests.filter((request) => request.action === "getState").length, 1);
  assert.equal(requests.filter((request) => request.action === "setPhase")[1].paused, true);
  assert.equal(game.roomRevision, 3);
  assert.equal(game.paused, true);
  console.warn = previousWarn;
  global.wx = previousWx;
});

test("answer-only play sync never carries an implicit pause mutation", async () => {
  const previousWx = global.wx;
  const requests = [];
  global.wx = {
    cloud: {
      async callFunction({ data }) {
        requests.push(data);
        return { result: { roomCode: data.roomCode, phase: "play", revision: 2, paused: true, pauseRemainingSec: 90, deadline: 123000 } };
      },
    },
    getStorageSync() { return {}; },
    setStorageSync() {},
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { syncGame } = require(COMPANION_MODULE);
  const game = { mode: "companion", roomCode: "123456", roomRevision: 1, phase: "play", paused: false, deadline: 100000 };
  try {
    await syncGame(game, { phase: "play", latestAnswer: { id: "yes", entryId: "answer-1" } });
    assert.equal(Object.prototype.hasOwnProperty.call(requests[0], "paused"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(requests[0], "pauseRemainingSec"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(requests[0], "deadline"), false);
    assert.equal(game.paused, true);
  } finally {
    global.wx = previousWx;
  }
});

test("player reconnect storage failures do not break multiplayer state", () => {
  const previousWx = global.wx;
  const previousWarn = console.warn;
  console.warn = () => {};
  global.wx = {
    getStorageSync() { throw new Error("storage unavailable"); },
    setStorageSync() { throw new Error("storage unavailable"); },
    removeStorageSync() { throw new Error("storage unavailable"); },
  };
  delete require.cache[COMPANION_MODULE];
  const { clearPlayerSession, loadPlayerSession, savePlayerSession } = require(COMPANION_MODULE);
  try {
    assert.equal(savePlayerSession({ roomCode: "123456" }), false);
    assert.deepEqual(loadPlayerSession(), {});
    assert.doesNotThrow(() => clearPlayerSession());
  } finally {
    console.warn = previousWarn;
    global.wx = previousWx;
  }
});

test("phase transitions persist the authoritative cloud phase and deadline immediately", async () => {
  const previousWx = global.wx;
  const storage = {};
  global.wx = {
    cloud: {
      async callFunction({ data }) {
        assert.equal(data.action, "setPhase");
        assert.equal(data.phase, "seerHunt");
        return { result: { roomCode: data.roomCode, phase: "seerHunt", revision: 8, deadline: 456000, serverNow: 6000 } };
      },
    },
    getStorageSync: (key) => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { syncGame } = require(COMPANION_MODULE);
  const game = { mode: "companion", roomCode: "123456", roomRevision: 7, phase: "play", config: {} };
  try {
    await syncGame(game, { phase: "seerHunt" });
    assert.equal(game.phase, "seerHunt");
    assert.equal(game.huntDeadline, 456000);
    assert.equal(game.roomRevision, 8);
  } finally {
    global.wx = previousWx;
  }
});

test("a delayed sync response cannot lower a revision already advanced by polling", async () => {
  const previousWx = global.wx;
  let releaseResponse;
  global.wx = {
    cloud: {
      callFunction() {
        return new Promise((resolve) => { releaseResponse = resolve; });
      },
    },
    getStorageSync() { return {}; },
    setStorageSync() {},
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { syncGame } = require(COMPANION_MODULE);
  const game = { mode: "companion", roomCode: "123456", roomRevision: 5, phase: "play", config: {} };
  try {
    const pending = syncGame(game, { phase: "play" });
    await Promise.resolve();
    game.roomRevision = 7;
    game.phase = "wolfHunt";
    releaseResponse({ result: { roomCode: "123456", phase: "play", revision: 6, deadline: 123000, serverNow: 6000 } });
    await pending;
    assert.equal(game.roomRevision, 7);
    assert.equal(game.phase, "wolfHunt");
  } finally {
    global.wx = previousWx;
  }
});

test("closing a stale room revision refreshes once before giving up", async () => {
  const previousWx = global.wx;
  const requests = [];
  let closeCalls = 0;
  global.wx = {
    cloud: {
      async callFunction({ data }) {
        requests.push(data);
        if (data.action === "closeRoom") {
          closeCalls += 1;
          if (closeCalls === 1) {
            const error = new Error("房间状态已更新，请重试");
            throw error;
          }
          return { result: { ok: true } };
        }
        if (data.action === "getState") return { result: { phase: "lobby", revision: 6 } };
        throw new Error(`Unexpected action ${data.action}`);
      },
    },
    getStorageSync() { return {}; },
    setStorageSync() {},
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { closeRoom } = require(COMPANION_MODULE);
  try {
    await assert.doesNotReject(closeRoom("123456", 5));
    assert.equal(closeCalls, 2);
    assert.equal(requests[1].action, "getState");
    assert.equal(requests[2].expectedRevision, 6);
  } finally {
    global.wx = previousWx;
  }
});

test("closing an expired or already removed room releases the local game without retrying", async () => {
  const previousWx = global.wx;
  const requests = [];
  global.wx = {
    cloud: {
      async callFunction({ data }) {
        requests.push(data);
        throw new Error("房间已过期");
      },
    },
    getStorageSync() { return {}; },
    setStorageSync() {},
    showToast() {},
  };
  delete require.cache[COMPANION_MODULE];
  const { closeRoom } = require(COMPANION_MODULE);
  try {
    const result = await closeRoom("123456", 5);
    assert.equal(result.ok, true);
    assert.equal(result.alreadyClosed, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, "closeRoom");
  } finally {
    global.wx = previousWx;
  }
});


