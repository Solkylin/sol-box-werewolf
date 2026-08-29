const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const ROOM_MODULE = path.resolve(__dirname, "../cloudfunctions/companionRoom/index.js");

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clone(entry)]));
  }
  return value;
}

function matches(document, query) {
  return Object.entries(query).every(([key, value]) => {
    if (value && value.__exists !== undefined) {
      return Object.prototype.hasOwnProperty.call(document, key) === value.__exists;
    }
    return document[key] === value;
  });
}

function createHarness({
  forcedRoomCollisions = 0,
  forcedRoomFailures = 0,
  qrFailureCalls = [],
  qrUploadDelayMs = 0,
  voteSetDelayMs = 0,
  voteSetBarrier = false,
  collectionFailures = [],
  collectionCreateDelayMs = 0,
} = {}) {
  const stores = new Map();
  const contexts = [];
  let qrCalls = 0;
  const qrRequests = [];
  let deletedFiles = [];
  let voteSetCalls = 0;
  let voteSetEnteredResolve;
  const voteSetEntered = new Promise((resolve) => { voteSetEnteredResolve = resolve; });
  let releaseVoteSet;
  const voteSetGate = voteSetBarrier
    ? new Promise((resolve) => { releaseVoteSet = resolve; })
    : Promise.resolve();
  let activeCollectionCreates = 0;
  let maxConcurrentCollectionCreates = 0;
  const collidedRoomCodes = [];
  const createdCollections = new Set();
  const collectionCreateCalls = [];
  const remainingCollectionFailures = new Set(collectionFailures);

  function getStore(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }

  const db = {
    command: { exists: (value) => ({ __exists: Boolean(value) }) },
    async createCollection(name) {
      collectionCreateCalls.push(name);
      activeCollectionCreates += 1;
      maxConcurrentCollectionCreates = Math.max(maxConcurrentCollectionCreates, activeCollectionCreates);
      try {
        if (collectionCreateDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, collectionCreateDelayMs));
        }
        if (remainingCollectionFailures.delete(name)) throw new Error("temporary collection service failure");
        if (createdCollections.has(name)) {
          const error = new Error("collection already exists");
          error.errCode = -502001;
          throw error;
        }
        createdCollections.add(name);
        getStore(name);
      } finally {
        activeCollectionCreates -= 1;
      }
    },
    collection(name) {
      const store = getStore(name);
      return {
        async add({ data }) {
          await Promise.resolve();
          const id = String(data && data._id || "");
          if (!id) throw new Error("document id required");
          if (name === "companion_rooms" && forcedRoomCollisions > 0) {
            forcedRoomCollisions -= 1;
            collidedRoomCodes.push(id);
            store.set(id, { _id: id, marker: "pre-existing-room" });
            const error = new Error("duplicate key: document already exists");
            error.errCode = -502001;
            throw error;
          }
          if (name === "companion_rooms" && forcedRoomFailures > 0) {
            forcedRoomFailures -= 1;
            const error = new Error("database write failed");
            error.errCode = -502001;
            throw error;
          }
          if (store.has(id)) {
            const error = new Error("duplicate key: document already exists");
            error.errCode = -502001;
            throw error;
          }
          store.set(id, clone(data));
          return { _id: id };
        },
        doc(id) {
          return {
            async get() {
              await Promise.resolve();
              if (!store.has(id)) {
                const error = new Error("document not found");
                error.errCode = -502005;
                error.code = "DATABASE_DOCUMENT_NOT_FOUND";
                throw error;
              }
              return { data: clone(store.get(id)) };
            },
            async set({ data }) {
              if (name === "companion_votes") {
                voteSetCalls += 1;
                voteSetEnteredResolve();
                await voteSetGate;
                if (voteSetDelayMs) await new Promise((resolve) => setTimeout(resolve, voteSetDelayMs));
              }
              store.set(id, { _id: id, ...clone(data) });
              return { _id: id };
            },
            async update({ data }) {
              if (!store.has(id)) throw new Error("document not found");
              store.set(id, { ...store.get(id), ...clone(data) });
              return { stats: { updated: 1 } };
            },
            async remove() {
              const removed = store.delete(id) ? 1 : 0;
              return { stats: { removed } };
            },
          };
        },
        where(query) {
          const selection = () => [...store.values()].filter((document) => matches(document, query));
          return {
            async update({ data }) {
              await Promise.resolve();
              const documents = selection();
              documents.forEach((document) => store.set(document._id, { ...document, ...clone(data) }));
              return { stats: { updated: documents.length } };
            },
            limit() { return this; },
            async get() { return { data: selection().map(clone) }; },
            async remove() {
              const documents = selection();
              documents.forEach((document) => store.delete(document._id));
              return { stats: { removed: documents.length } };
            },
          };
        },
      };
    },
  };

  const cloud = {
    DYNAMIC_CURRENT_ENV: "current",
    init() {},
    database: () => db,
    getWXContext: () => ({ OPENID: contexts.shift(), APPID: "test-app" }),
    openapi: { wxacode: { getUnlimited: async (options) => {
      qrCalls += 1;
      qrRequests.push(clone(options));
      if (qrFailureCalls.includes(qrCalls)) throw new Error("temporary QR service failure");
      return { buffer: Buffer.from("qr") };
    } } },
    uploadFile: async ({ cloudPath }) => {
      if (qrUploadDelayMs) await new Promise((resolve) => setTimeout(resolve, qrUploadDelayMs));
      return { fileID: `cloud://test/${cloudPath}` };
    },
    deleteFile: async ({ fileList }) => { deletedFiles = deletedFiles.concat(fileList); },
  };

  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === "wx-server-sdk") return cloud;
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[ROOM_MODULE];
  const roomFunction = require(ROOM_MODULE);
  Module._load = originalLoad;

  return {
    async call(openid, event) {
      contexts.push(openid);
      return roomFunction.main(event);
    },
    patchRoom(roomCode, patch) {
      const rooms = getStore("companion_rooms");
      const next = { ...rooms.get(roomCode), ...clone(patch) };
      Object.entries(patch).forEach(([key, value]) => { if (value === undefined) delete next[key]; });
      rooms.set(roomCode, next);
    },
    getVoteCount() { return getStore("companion_votes").size; },
    getVoteSetCalls() { return voteSetCalls; },
    waitForVoteSet() { return voteSetEntered; },
    releaseVoteSet() { if (releaseVoteSet) releaseVoteSet(); },
    getVoteIds() { return [...getStore("companion_votes").keys()]; },
    getRawVotes() { return [...getStore("companion_votes").values()].map(clone); },
    injectVote(vote) {
      const data = clone(vote);
      const id = String(data._id || `injected-${getStore("companion_votes").size + 1}`);
      getStore("companion_votes").set(id, { _id: id, ...data });
    },
    getQrCalls() { return qrCalls; },
    getQrRequests() { return qrRequests.map(clone); },
    getDeletedFiles() { return deletedFiles.slice(); },
    getCollidedRoomCodes() { return collidedRoomCodes.slice(); },
    getCollectionCreateCalls() { return collectionCreateCalls.slice(); },
    getMaxConcurrentCollectionCreates() { return maxConcurrentCollectionCreates; },
    getRawRoom(roomCode) { return clone(getStore("companion_rooms").get(roomCode)); },
  };
}

function game({ mayorRole = "werewolf", validRoles = true, questionTrackingEnabled = false } = {}) {
  return {
    config: { playerCount: 4, wolfCount: 1, durationSec: 300, advancedSettings: { questionTrackingEnabled } },
    selectedWord: "故宫",
    players: [
      { name: "Mayor", role: mayorRole, isMayor: true },
      { name: "Seer", role: validRoles ? "seer" : "villager", isMayor: false },
      { name: "Player 3", role: "villager", isMayor: false },
      { name: "Player 4", role: "villager", isMayor: false },
    ],
  };
}

function largeGame(questionTrackingEnabled = false) {
  return {
    config: { playerCount: 10, wolfCount: 2, durationSec: 300, advancedSettings: { questionTrackingEnabled } },
    selectedWord: "故宫",
    players: Array.from({ length: 10 }, (_, index) => ({
      name: `Player ${index + 1}`,
      role: index === 0 || index === 2 ? "werewolf" : (index === 1 ? "seer" : "villager"),
      isMayor: index === 0,
    })),
  };
}

async function createRoom(harness) {
  return harness.call("host", { action: "createRoom", game: game(), envVersion: "develop" });
}

test("room creation does not provision collections during a player request", async () => {
  const harness = createHarness({ collectionCreateDelayMs: 10 });
  const created = await createRoom(harness);
  assert.equal(created.phase, "lobby");
  assert.deepEqual(harness.getCollectionCreateCalls(), []);
  const room = harness.getRawRoom(created.roomCode);
  assert.equal(room.expireAt instanceof Date, true);
  assert.equal(room.expireAt.getTime(), room.expiresAt);
});

test("generic database failures are not mistaken for room-code collisions", async () => {
  const harness = createHarness({ forcedRoomFailures: 1 });
  await assert.rejects(
    createRoom(harness),
    (error) => error && error.code === "ROOM_UNAVAILABLE",
  );
});

test("companion room redacts non-member state and validates the roster", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  const visitorState = await harness.call("visitor", { action: "getState", roomCode: created.roomCode });

  assert.equal(visitorState.joined, false);
  assert.equal(visitorState.canJoin, true);
  assert.equal(visitorState.players, undefined);
  assert.equal(visitorState.secretWord, undefined);
  await assert.rejects(
    harness.call("host", { action: "createRoom", game: game({ validRoles: false }) }),
    /阵容必须包含一名先知/,
  );
});

test("question tracking is frozen from the host setting when roles are dealt", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(state.questionTrackingEnabled, false);

  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "roles",
    questionTrackingEnabled: true,
    expectedRevision: state.revision,
  });
  assert.equal(state.phase, "roles");
  assert.equal(state.questionTrackingEnabled, true);
  assert.equal(harness.getRawRoom(state.roomCode).config.questionTrackingEnabled, true);

  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "night",
      questionTrackingEnabled: false,
      expectedRevision: state.revision,
    }),
    (error) => error && error.code === "QUESTION_TRACKING_LOCKED",
  );
});

test("database error codes are normalized instead of leaking through the room contract", async () => {
  const harness = createHarness();
  await assert.rejects(
    harness.call("visitor", { action: "getState", roomCode: "123456" }),
    (error) => error && error.code === "ROOM_NOT_FOUND" && error.isRoomError === true,
  );
  assert.deepEqual(harness.getCollectionCreateCalls(), []);
});

test("room creation retries an atomic id collision without overwriting the existing room", async () => {
  const harness = createHarness({ forcedRoomCollisions: 1 });
  const created = await createRoom(harness);
  const [collidedCode] = harness.getCollidedRoomCodes();

  assert.ok(collidedCode);
  assert.notEqual(created.roomCode, collidedCode);
  assert.deepEqual(harness.getRawRoom(collidedCode), { _id: collidedCode, marker: "pre-existing-room" });
});

test("concurrent joins claim distinct seats instead of overwriting each other", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  const [first, second] = await Promise.all([
    harness.call("player-2", { action: "joinRoom", roomCode: created.roomCode, nickname: "P2" }),
    harness.call("player-3", { action: "joinRoom", roomCode: created.roomCode, nickname: "P3" }),
  ]);

  assert.equal(first.joined, true);
  assert.equal(second.joined, true);
  const hostState = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  assert.equal(hostState.joinedCount, 3);
  assert.deepEqual(hostState.players.filter((player) => player.joined).map((player) => player.name).sort(), ["Mayor", "P2", "P3"]);
});

test("a full room absorbs simultaneous guest joins and question writes", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: largeGame(true),
  });
  const guests = Array.from({ length: 9 }, (_, index) => ({
    openid: `player-${index + 2}`,
    nickname: `P${index + 2}`,
  }));
  const joined = await Promise.all(guests.map(({ openid, nickname }) => harness.call(openid, {
    action: "joinRoom",
    roomCode: state.roomCode,
    nickname,
  })));
  assert.equal(joined.filter((item) => item.joined).length, 9);

  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(state.joinedCount, 10);
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase,
      expectedRevision: state.revision,
    });
  }
  await Promise.all(guests.map(({ openid }, index) => harness.call(openid, {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: `Question ${index + 1}`,
    clientQuestionId: `full-room-q-${index + 1}`,
  })));
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.deepEqual(state.questionLog.map((question) => question.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(new Set(state.questionLog.map((question) => question.playerId)).size, 9);
});

test("a stale host close request cannot end a room after its state changed", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  await harness.call("player-2", { action: "joinRoom", roomCode: created.roomCode, nickname: "P2" });

  await assert.rejects(
    harness.call("host", { action: "closeRoom", roomCode: created.roomCode, expectedRevision: created.revision }),
    (error) => error && error.code === "ROOM_STATE_STALE",
  );

  const state = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  assert.equal(state.phase, "lobby");
  await assert.doesNotReject(
    harness.call("host", { action: "closeRoom", roomCode: created.roomCode, expectedRevision: state.revision }),
  );
  await assert.doesNotReject(
    harness.call("host", { action: "closeRoom", roomCode: created.roomCode, expectedRevision: created.revision }),
  );
});

test("legacy rooms migrate to revisions before accepting their first update", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  const originalExpiry = harness.getRawRoom(created.roomCode).expiresAt;
  harness.patchRoom(created.roomCode, { revision: undefined, expireAt: originalExpiry });
  const [first, second] = await Promise.all([
    harness.call("player-2", { action: "joinRoom", roomCode: created.roomCode, nickname: "P2" }),
    harness.call("player-3", { action: "joinRoom", roomCode: created.roomCode, nickname: "P3" }),
  ]);
  assert.equal(first.joined, true);
  assert.equal(second.joined, true);
  const hostState = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  assert.equal(hostState.joinedCount, 3);
  assert.equal(Number.isInteger(hostState.revision), true);
  const migratedRoom = harness.getRawRoom(created.roomCode);
  assert.equal(migratedRoom.expireAt instanceof Date, true);
  assert.equal(migratedRoom.expireAt.getTime(), originalExpiry);
});

test("reading a legacy room backfills TTL metadata without changing gameplay revision", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  const originalRoom = harness.getRawRoom(created.roomCode);
  harness.patchRoom(created.roomCode, { expireAt: undefined });

  const state = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  const migratedRoom = harness.getRawRoom(created.roomCode);
  assert.equal(state.revision, originalRoom.revision);
  assert.equal(migratedRoom.revision, originalRoom.revision);
  assert.equal(migratedRoom.expireAt instanceof Date, true);
  assert.equal(migratedRoom.expireAt.getTime(), originalRoom.expiresAt);
});

test("phase revisions reject stale writes and the server owns phase deadlines", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }

  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "roles", expectedRevision: state.revision });
  await assert.rejects(
    harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "night", expectedRevision: 0 }),
    /房间状态已更新，请重试/,
  );
  state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "night", nightStep: 0, expectedRevision: state.revision });
  state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "play", deadline: Date.now() + 1000, expectedRevision: state.revision });
  assert.ok(state.deadline - state.serverNow >= 299000);
  const paused = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: true,
    pauseRemainingSec: 9999,
    expectedRevision: state.revision,
  });
  assert.equal(paused.paused, true);
  assert.ok(paused.pauseRemainingSec <= 300 && paused.pauseRemainingSec >= 298);
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: false,
    expectedRevision: paused.revision,
  });
  assert.equal(state.paused, false);
  assert.ok(state.deadline - state.serverNow <= paused.pauseRemainingSec * 1000 + 1000);
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "wolfHunt", deadline: Date.now() - 1, expectedRevision: state.revision });
  assert.ok(state.deadline - state.serverNow >= 59000);

  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });

  await assert.rejects(
    harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" }),
    /本轮投票已结束/,
  );
});

test("the server enforces the guessing deadline for both final-judgement paths", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase,
      expectedRevision: state.revision,
    });
  }

  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "wolfHunt",
      expectedRevision: state.revision,
    }),
    (error) => error && error.code === "QUESTION_PHASE_OPEN",
  );

  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      paused: true,
      expectedRevision: state.revision,
    }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "seerHunt",
      expectedRevision: state.revision,
    }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );

  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "wolfHunt",
    expectedRevision: state.revision,
  });
  assert.equal(state.phase, "wolfHunt");
  assert.ok(state.deadline - state.serverNow >= 59000);
});

test("host discussion controls are authoritative and recoverable across clients", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  const playRevision = state.revision;
  const forced = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "wolfHunt",
    force: true,
    forceReason: "hostSkip",
    deadline: Date.now() - 1,
    expectedRevision: playRevision,
  });
  assert.equal(forced.phase, "wolfHunt");
  assert.equal(forced.discussionDone, false);
  assert.equal(forced.transitionReason, "hostSkip");
  assert.ok(forced.deadline - forced.serverNow >= 119000);

  await assert.rejects(
    harness.call("player-2", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "wolfHunt",
      discussionDone: true,
      expectedRevision: forced.revision,
    }),
    (error) => error && error.code === "HOST_ONLY",
  );

  const marked = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "wolfHunt",
    discussionDone: true,
    expectedRevision: forced.revision,
  });
  assert.equal(marked.discussionDone, true);
  const recovered = await harness.call("player-3", { action: "getState", roomCode: state.roomCode });
  assert.equal(recovered.phase, "wolfHunt");
  assert.equal(recovered.discussionDone, true);
  assert.equal(recovered.deadline, marked.deadline);
});

test("phase and answer inputs are validated and answer display metadata is server-owned", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  await assert.rejects(
    harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "made-up" }),
    /阶段参数无效/,
  );
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await assert.rejects(
    harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "play", nightStep: 2, expectedRevision: state.revision }),
    /夜间步骤参数无效/,
  );
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "invalid" },
    }),
    /回答参数无效/,
  );
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "yes", label: "伪造", icon: "!", tone: "fake", at: 1 },
  });
  assert.equal(state.latestAnswer.id, "yes");
  assert.equal(state.latestAnswer.label, "对");
  assert.equal(state.latestAnswer.icon, "✓");
  assert.equal(state.latestAnswer.tone, "green");
  assert.ok(state.latestAnswer.at > 1);
});

test("numbered companion questions stay linked to server-owned answers and player statistics", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }

  const [firstSubmission, secondSubmission] = await Promise.all([
    harness.call("player-2", { action: "submitQuestion", roomCode: state.roomCode, question: "它是一座建筑吗？", clientQuestionId: "client-p2-1" }),
    harness.call("player-3", { action: "submitQuestion", roomCode: state.roomCode, question: "它在北京吗？", clientQuestionId: "client-p3-1" }),
  ]);
  assert.equal(firstSubmission.questionTrackingEnabled, true);
  assert.equal(secondSubmission.questionTrackingEnabled, true);

  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.deepEqual(state.questionLog.map((question) => question.number), [1, 2]);
  const duplicate = await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "它是一座建筑吗？",
    clientQuestionId: "client-p2-1",
  });
  assert.equal(duplicate.questionLog.length, 2);
  assert.equal(duplicate.revision, state.revision);
  assert.equal(state.pendingQuestion.number, 1);
  const firstQuestion = state.questionLog[0];
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes", questionId: "missing-question" },
    }),
    (error) => error && error.code === "QUESTION_NOT_FOUND",
  );
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: {
      id: "yes",
      questionId: firstQuestion.id,
      entryId: "answer-client-1",
      questionerSeat: 99,
      label: "伪造",
    },
  });
  assert.equal(state.latestAnswer.questionNumber, 1);
  assert.equal(state.latestAnswer.questionerSeat, firstQuestion.seat);
  assert.equal(state.latestAnswer.questionText, firstQuestion.text);
  assert.equal(state.latestAnswer.label, "对");
  assert.equal(state.latestAnswer.entryId, "answer-client-1");
  assert.equal(state.pendingQuestion.number, 2);
  assert.equal(state.questionStatsByPlayer[firstQuestion.playerId].questionCount, 1);
  assert.equal(state.questionStatsByPlayer[firstQuestion.playerId].answerCounts.yes, 1);
  const observerState = await harness.call("player-4", { action: "getState", roomCode: state.roomCode });
  assert.equal(observerState.latestAnswer.questionNumber, 1);
  assert.equal(observerState.questionLog[0].answerId, "yes");

  const secondQuestion = state.pendingQuestion;
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "no", questionId: secondQuestion.id, entryId: "answer-client-2" },
  });
  assert.equal(state.questionStatsByPlayer[secondQuestion.playerId].answerCounts.no, 1);
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes" },
    }),
    (error) => error && error.code === "QUESTION_QUEUE_EMPTY",
  );
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    undoLatestAnswer: true,
    latestAnswer: { id: "yes", questionId: firstQuestion.id, entryId: "answer-client-1" },
  });
  assert.equal(state.latestAnswer.questionNumber, 1);
  assert.equal(state.pendingQuestion.number, 2);
  assert.equal(state.questionStatsByPlayer[secondQuestion.playerId].answerCounts.no, 0);
});

test("a single pending question remains compatible with hosts that omit its id", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "唯一问题",
    clientQuestionId: "single-legacy-answer",
  });
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "yes", entryId: "legacy-answer" },
  });
  assert.equal(state.latestAnswer.questionId, state.questionLog[0].id);
  assert.equal(state.latestAnswer.questionNumber, 1);
  assert.equal(state.questionLog[0].status, "answered");
});

test("the host-owned room setting drives every companion and cannot be changed by a guest", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: false }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  await assert.rejects(
    harness.call("player-2", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "roles",
      questionTrackingEnabled: true,
      expectedRevision: state.revision,
    }),
    (error) => error && error.code === "HOST_ONLY",
  );
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "roles",
    questionTrackingEnabled: true,
    expectedRevision: state.revision,
  });
  const playerState = await harness.call("player-2", { action: "getState", roomCode: state.roomCode });
  assert.equal(playerState.questionTrackingEnabled, true);
  assert.equal(harness.getRawRoom(state.roomCode).config.questionTrackingEnabled, true);
});

test("a shared question queue supports host selection, owner withdrawal and host rejection", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await Promise.all([
    harness.call("player-2", { action: "submitQuestion", roomCode: state.roomCode, question: "问题 A", clientQuestionId: "queue-a" }),
    harness.call("player-3", { action: "submitQuestion", roomCode: state.roomCode, question: "问题 B", clientQuestionId: "queue-b" }),
  ]);
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.deepEqual(state.pendingQuestions.map((question) => question.number), [1, 2]);
  assert.equal(state.activeQuestion.id, state.pendingQuestions[0].id);
  assert.equal(state.pendingQuestion.id, state.activeQuestion.id);

  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes", entryId: "answer-without-number" },
    }),
    (error) => error && error.code === "QUESTION_SELECTION_REQUIRED",
  );
  await assert.rejects(
    harness.call("player-2", {
      action: "manageQuestion",
      roomCode: state.roomCode,
      questionId: state.pendingQuestions[1].id,
      operation: "select",
    }),
    (error) => error && error.code === "HOST_ONLY",
  );

  const second = state.pendingQuestions[1];
  state = await harness.call("host", {
    action: "manageQuestion",
    roomCode: state.roomCode,
    questionId: second.id,
    operation: "select",
  });
  assert.equal(state.activeQuestion.id, second.id);
  const observerSelection = await harness.call("player-4", { action: "getState", roomCode: state.roomCode });
  assert.equal(observerSelection.activeQuestion.number, second.number);
  const visitorSelection = await harness.call("not-a-member", { action: "getState", roomCode: state.roomCode });
  assert.equal(visitorSelection.joined, false);
  assert.equal(visitorSelection.questionLog, undefined);
  assert.equal(visitorSelection.activeQuestion, undefined);

  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "no", questionId: second.id, entryId: "selected-answer" },
  });
  assert.equal(state.latestAnswer.questionId, second.id);
  assert.equal(state.activeQuestion.number, 1);
  const first = state.activeQuestion;

  await assert.rejects(
    harness.call("player-3", {
      action: "manageQuestion",
      roomCode: state.roomCode,
      questionId: first.id,
      operation: "withdraw",
    }),
    (error) => error && error.code === "QUESTION_WITHDRAW_OWN_ONLY",
  );
  state = await harness.call("player-2", {
    action: "manageQuestion",
    roomCode: state.roomCode,
    questionId: first.id,
    operation: "withdraw",
  });
  assert.equal(state.questionLog.find((question) => question.id === first.id).status, "withdrawn");
  assert.equal(state.activeQuestion, null);

  state = await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "修正后的问题",
    clientQuestionId: "queue-a-replacement",
  });
  const replacement = state.pendingQuestions[0];
  state = await harness.call("host", {
    action: "manageQuestion",
    roomCode: state.roomCode,
    questionId: replacement.id,
    operation: "reject",
  });
  const rejected = state.questionLog.find((question) => question.id === replacement.id);
  assert.equal(rejected.status, "rejected");
  assert.ok(rejected.rejectedAt > 0);
  assert.equal(state.pendingQuestions.length, 0);
});

test("one guest cannot flood the queue and concurrent terminal actions never revive a question", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "唯一待回答问题",
    clientQuestionId: "single-pending",
  });
  await assert.rejects(
    harness.call("player-2", {
      action: "submitQuestion",
      roomCode: state.roomCode,
      question: "抢占队列的问题",
      clientQuestionId: "pending-flood",
    }),
    (error) => error && error.code === "QUESTION_ALREADY_PENDING",
  );

  const question = state.pendingQuestions[0];
  const results = await Promise.allSettled([
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes", questionId: question.id, entryId: "racing-answer" },
    }),
    harness.call("player-2", {
      action: "manageQuestion",
      roomCode: state.roomCode,
      questionId: question.id,
      operation: "withdraw",
    }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  const finalQuestion = state.questionLog.find((item) => item.id === question.id);
  assert.ok(["answered", "withdrawn"].includes(finalQuestion.status));
  assert.equal(state.pendingQuestions.some((item) => item.id === question.id), false);
});

test("server bounds answer undo and makes a lost undo response replayable", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "yes", entryId: "undo-me" },
  });
  harness.patchRoom(state.roomCode, { latestAnswer: { ...harness.getRawRoom(state.roomCode).latestAnswer, at: Date.now() - 3001 } });
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      undoLatestAnswer: true,
      clearLatestAnswer: true,
    }),
    (error) => error && error.code === "ANSWER_UNDO_EXPIRED",
  );
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      clearLatestAnswer: true,
    }),
    (error) => error && error.code === "INVALID_ANSWER",
  );

  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "no", entryId: "undo-now" },
  });
  const undone = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    undoLatestAnswer: true,
    clearLatestAnswer: true,
  });
  assert.equal(undone.latestAnswer, null);
  const replay = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: undone.revision,
    undoLatestAnswer: true,
    clearLatestAnswer: true,
  });
  assert.equal(replay.revision, undone.revision);
  assert.equal(replay.latestAnswer, null);
});

test("a stale answer cannot overwrite a question that has moved past the queue", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "first",
    clientQuestionId: "q-1",
  });
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  const first = state.pendingQuestion;
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "yes", questionId: first.id, entryId: "answer-1" },
  });
  await harness.call("player-3", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "second",
    clientQuestionId: "q-2",
  });
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  const second = state.pendingQuestion;
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "no", questionId: second.id, entryId: "answer-2" },
  });
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes", questionId: first.id, entryId: "stale-answer" },
    }),
    (error) => error && error.code === "QUESTION_ALREADY_ANSWERED",
  );
});

test("question submission enforces the advanced setting, membership and play phase", async () => {
  const harness = createHarness();
  const disabled = await createRoom(harness);
  await harness.call("disabled-player", { action: "joinRoom", roomCode: disabled.roomCode, nickname: "P2" });
  await assert.rejects(
    harness.call("disabled-player", { action: "submitQuestion", roomCode: disabled.roomCode, question: "测试问题" }),
    (error) => error && error.code === "QUESTION_TRACKING_DISABLED",
  );

  let enabled = await harness.call("host-2", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["enabled-player-2", "P2"], ["enabled-player-3", "P3"], ["enabled-player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: enabled.roomCode, nickname });
  }
  await assert.rejects(
    harness.call("enabled-player-2", { action: "submitQuestion", roomCode: enabled.roomCode, question: "测试问题" }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
  enabled = await harness.call("host-2", { action: "getState", roomCode: enabled.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    enabled = await harness.call("host-2", { action: "setPhase", roomCode: enabled.roomCode, phase, expectedRevision: enabled.revision });
  }
  await assert.rejects(
    harness.call("visitor", { action: "submitQuestion", roomCode: enabled.roomCode, question: "测试问题" }),
    (error) => error && error.code === "QUESTION_PLAYER_ONLY",
  );
  await assert.rejects(
    harness.call("host-2", { action: "submitQuestion", roomCode: enabled.roomCode, question: "测试问题" }),
    (error) => error && error.code === "QUESTION_PLAYER_ONLY",
  );
  await assert.rejects(
    harness.call("enabled-player-2", { action: "submitQuestion", roomCode: enabled.roomCode, question: "" }),
    (error) => error && error.code === "QUESTION_EMPTY",
  );
  const quick = await harness.call("enabled-player-2", {
    action: "submitQuestion",
    roomCode: enabled.roomCode,
    question: "",
    quick: true,
    clientQuestionId: "quick-question",
  });
  assert.equal(quick.questionLog.length, 1);
  assert.equal(quick.questionLog[0].text, "");
  assert.equal(quick.questionLog[0].seat, 2);
});

test("numbered questions reject paused, expired and completed guessing rounds", async () => {
  const harness = createHarness();
  let state = await harness.call("host", {
    action: "createRoom",
    game: game({ questionTrackingEnabled: true }),
  });
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await harness.call("player-2", {
    action: "submitQuestion",
    roomCode: state.roomCode,
    question: "暂停前的问题",
    clientQuestionId: "before-pause",
  });
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: true,
    expectedRevision: state.revision,
  });
  await assert.rejects(
    harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "play",
      expectedRevision: state.revision,
      latestAnswer: { id: "yes", questionId: state.pendingQuestion.id },
    }),
    (error) => error && error.code === "QUESTION_PHASE_PAUSED",
  );
  await assert.rejects(
    harness.call("player-2", { action: "submitQuestion", roomCode: state.roomCode, question: "暂停时的问题" }),
    (error) => error && error.code === "QUESTION_PHASE_PAUSED",
  );
  // A long pause may pass the old wall-clock deadline, but the frozen
  // remaining time still keeps non-answer queue maintenance legal.
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  state = await harness.call("host", {
    action: "manageQuestion",
    roomCode: state.roomCode,
    questionId: state.pendingQuestion.id,
    operation: "select",
  });
  assert.equal(state.paused, true);
  assert.ok(state.pauseRemainingSec > 0);
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: false,
    expectedRevision: state.revision,
  });
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  await assert.rejects(
    harness.call("player-2", { action: "submitQuestion", roomCode: state.roomCode, question: "超时后的问题" }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
  await assert.rejects(
    harness.call("player-2", {
      action: "manageQuestion",
      roomCode: state.roomCode,
      questionId: state.pendingQuestion.id,
      operation: "withdraw",
    }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "wolfHunt",
    expectedRevision: state.revision,
  });
  await assert.rejects(
    harness.call("player-2", { action: "submitQuestion", roomCode: state.roomCode, question: "投票阶段的问题" }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
});

test("rooms with question tracking off keep the original answer contract", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    expectedRevision: state.revision,
    latestAnswer: { id: "unknown", questionId: "forged-question" },
  });
  assert.equal(state.questionTrackingEnabled, false);
  assert.deepEqual(state.questionLog, []);
  assert.deepEqual(state.questionStats, []);
  assert.equal(state.latestAnswer.id, "unknown");
  assert.equal(state.latestAnswer.questionId, undefined);
});

test("the server rejects late or paused answers even when question tracking is disabled", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play"]) {
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: true,
    expectedRevision: state.revision,
  });
  await assert.rejects(
    harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "play", expectedRevision: state.revision, latestAnswer: { id: "yes" } }),
    (error) => error && error.code === "QUESTION_PHASE_PAUSED",
  );
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "play",
    paused: false,
    expectedRevision: state.revision,
  });
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  await assert.rejects(
    harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "play", expectedRevision: state.revision, latestAnswer: { id: "no" } }),
    (error) => error && error.code === "QUESTION_PHASE_CLOSED",
  );
});

test("a vote written after close starts is removed by the post-write room check", async () => {
  const harness = createHarness({ voteSetBarrier: true });
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  const pendingVote = harness.call("player-2", {
    action: "submitVote",
    roomCode: state.roomCode,
    targetId: "player-1",
  }).then((value) => ({ value }), (error) => ({ error }));
  await harness.waitForVoteSet();
  await harness.call("host", { action: "closeRoom", roomCode: state.roomCode, expectedRevision: state.revision });
  assert.equal(harness.getRawRoom(state.roomCode).phase, "closed");
  harness.releaseVoteSet();
  const result = await pendingVote;
  assert.equal(result.value, undefined);
  assert.ok(result.error && ["ROOM_CLOSED", "VOTING_CLOSED"].includes(result.error.code));
  assert.equal(harness.getVoteCount(), 0);
});

test("a vote written after the deadline is removed by the post-write deadline check", async () => {
  const harness = createHarness({ voteSetBarrier: true });
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  harness.patchRoom(state.roomCode, { deadline: Date.now() + 100 });
  const pendingVote = harness.call("player-2", {
    action: "submitVote",
    roomCode: state.roomCode,
    targetId: "player-1",
  }).then((value) => ({ value }), (error) => ({ error }));
  await harness.waitForVoteSet();
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  harness.releaseVoteSet();
  const result = await pendingVote;
  assert.equal(result.value, undefined);
  assert.ok(result.error && result.error.code === "VOTING_CLOSED");
  assert.equal(harness.getVoteCount(), 0);
});

test("QR retries regenerate the file and closing a room removes transient artifacts", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  // Room creation is deliberately independent from the external QR pipeline.
  assert.equal(harness.getQrCalls(), 0);
  const refreshed = await harness.call("host", { action: "refreshRoomQr", roomCode: created.roomCode, envVersion: "release" });
  assert.equal(harness.getQrCalls(), 1);
  assert.deepEqual(harness.getQrRequests()[0], {
    page: "pages/online/index",
    scene: `room=${created.roomCode}`,
    checkPath: false,
    envVersion: "release",
    width: 430,
  });
  assert.ok(refreshed.qrFileId.startsWith("cloud://test/companion-room-codes/"));

  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: created.roomCode, nickname });
  }
  let state = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: created.roomCode, phase, expectedRevision: state.revision });
  }
  await harness.call("player-2", { action: "submitVote", roomCode: created.roomCode, targetId: "player-1" });
  assert.equal(harness.getVoteCount(), 1);
  assert.equal(harness.getVoteIds()[0].length, 32);
  assert.equal(harness.getVoteIds()[0].includes("player-2"), false);
  const [vote] = harness.getRawVotes();
  assert.equal(vote.expireAt instanceof Date, true);
  assert.equal(vote.expireAt.getTime(), vote.expiresAt);
  await harness.call("host", { action: "closeRoom", roomCode: created.roomCode });
  await harness.call("host", { action: "closeRoom", roomCode: created.roomCode });
  assert.equal(harness.getVoteCount(), 0);
  assert.equal(harness.getDeletedFiles().length, 1);
});

test("a failed QR refresh keeps the last usable room code image", async () => {
  const harness = createHarness({ qrFailureCalls: [2] });
  const created = await createRoom(harness);
  const firstRefresh = await harness.call("host", { action: "refreshRoomQr", roomCode: created.roomCode, envVersion: "release" });
  const previousFileId = firstRefresh.qrFileId;
  const refreshed = await harness.call("host", { action: "refreshRoomQr", roomCode: created.roomCode, envVersion: "release" });
  assert.equal(refreshed.qrFileId, previousFileId);
  assert.equal(refreshed.qrError, "QR_GENERATION_FAILED");
  await harness.call("host", { action: "closeRoom", roomCode: created.roomCode });
  assert.deepEqual(harness.getDeletedFiles(), [previousFileId]);
});

test("concurrent QR refreshes keep one current file and remove the replaced upload", async () => {
  const harness = createHarness({ qrUploadDelayMs: 5 });
  const created = await createRoom(harness);
  const refreshed = await Promise.all([
    harness.call("host", { action: "refreshRoomQr", roomCode: created.roomCode, envVersion: "release" }),
    harness.call("host", { action: "refreshRoomQr", roomCode: created.roomCode, envVersion: "release" }),
  ]);
  const state = await harness.call("host", { action: "getState", roomCode: created.roomCode });
  const uploadedFiles = refreshed.map((item) => item.qrFileId);
  assert.equal(harness.getQrCalls(), 2);
  assert.equal(state.revision, 2);
  assert.ok(uploadedFiles.includes(state.qrFileId));
  assert.equal(harness.getDeletedFiles().length, 1);
  assert.notEqual(harness.getDeletedFiles()[0], state.qrFileId);
});

test("an expired room can still be closed so its QR file is cleaned up", async () => {
  const harness = createHarness();
  const created = await createRoom(harness);
  const refreshed = await harness.call("host", {
    action: "refreshRoomQr",
    roomCode: created.roomCode,
    envVersion: "release",
  });
  harness.patchRoom(created.roomCode, { expiresAt: Date.now() - 1 });
  const result = await harness.call("host", {
    action: "closeRoom",
    roomCode: created.roomCode,
    expectedRevision: created.revision,
  });
  assert.equal(result.ok, true);
  const closedRoom = harness.getRawRoom(created.roomCode);
  assert.equal(closedRoom.phase, "closed");
  assert.equal(closedRoom.expireAt instanceof Date, true);
  assert.equal(closedRoom.expireAt.getTime(), closedRoom.expiresAt);
  assert.deepEqual(harness.getDeletedFiles(), [refreshed.qrFileId]);
});

test("closing a room while its QR is uploading cannot revive the room or leak the new file", async () => {
  const harness = createHarness({ qrUploadDelayMs: 20 });
  const created = await createRoom(harness);
  const refreshResult = harness.call("host", {
    action: "refreshRoomQr",
    roomCode: created.roomCode,
    envVersion: "release",
  }).then((value) => ({ value }), (error) => ({ error }));
  while (harness.getQrCalls() === 0) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  await harness.call("host", {
    action: "closeRoom",
    roomCode: created.roomCode,
    expectedRevision: created.revision,
  });
  const result = await refreshResult;
  assert.equal(result.value, undefined);
  assert.ok(result.error && ["ROOM_CLOSED", "ROOM_STATE_STALE"].includes(result.error.code));
  const rawRoom = harness.getRawRoom(created.roomCode);
  assert.equal(rawRoom.phase, "closed");
  assert.equal(rawRoom.qrFileId, "");
  assert.equal(harness.getDeletedFiles().length, 1);
  assert.match(harness.getDeletedFiles()[0], /^cloud:\/\/test\/companion-room-codes\//);
});

test("the server derives the result from the selected role", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  state = await harness.call("host", {
    action: "setPhase",
    roomCode: state.roomCode,
    phase: "result",
    expectedRevision: state.revision,
    outcome: { winner: "werewolves", reason: "wolfEscaped", targetId: "player-1" },
  });
  assert.deepEqual(state.outcome, { winner: "village", reason: "wolfFound", targetId: "player-1" });
});

test("seer hunt results cover a correct target, a wrong target and timeout", async () => {
  const cases = [
    { targetId: "player-2", expected: { winner: "werewolves", reason: "seerFound", targetId: "player-2" } },
    { targetId: "player-3", expected: { winner: "village", reason: "seerSafe", targetId: "player-3" } },
    { targetId: null, timedOut: true, expected: { winner: "village", reason: "seerSafe", targetId: null } },
  ];

  for (const scenario of cases) {
    const harness = createHarness();
    let state = await createRoom(harness);
    for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
      await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
    }
    state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
    for (const phase of ["roles", "night", "play", "seerHunt"]) {
      state = await harness.call("host", {
        action: "setPhase",
        roomCode: state.roomCode,
        phase,
        expectedRevision: state.revision,
      });
    }
    if (scenario.timedOut) harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase: "result",
      expectedRevision: state.revision,
      outcome: { winner: "village", reason: "client-value-is-ignored", targetId: scenario.targetId },
    });
    assert.deepEqual(state.outcome, scenario.expected);
  }
});

test("submitting a replacement vote updates one voter document without inflating totals", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", {
      action: "setPhase",
      roomCode: state.roomCode,
      phase,
      expectedRevision: state.revision,
    });
  }

  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  const replacement = await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-3" });

  assert.equal(harness.getVoteSetCalls(), 2);
  assert.equal(harness.getVoteCount(), 1);
  assert.equal(replacement.voteSummary.total, 1);
  assert.equal(replacement.voteSummary.counts["player-1"] || 0, 0);
  assert.equal(replacement.voteSummary.counts["player-3"], 1);
  assert.equal(harness.getRawVotes()[0].targetId, "player-3");
});

test("finale voting enforces phase-specific eligibility and candidate privacy", async () => {
  const prepare = async (finalPhase) => {
    const harness = createHarness();
    let state = await createRoom(harness);
    for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
      await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
    }
    state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
    for (const phase of ["roles", "night", "play", finalPhase]) {
      if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
      state = await harness.call("host", {
        action: "setPhase",
        roomCode: state.roomCode,
        phase,
        expectedRevision: state.revision,
      });
    }
    return { harness, state };
  };

  const seerRound = await prepare("seerHunt");
  assert.equal(seerRound.state.canVote, true);
  assert.deepEqual(seerRound.state.candidates.map((candidate) => candidate.id), ["player-2", "player-3", "player-4"]);
  const seerState = await seerRound.harness.call("player-2", {
    action: "getState",
    roomCode: seerRound.state.roomCode,
  });
  assert.equal(seerState.canVote, false);
  assert.deepEqual(seerState.candidates, []);
  await assert.rejects(
    seerRound.harness.call("player-2", { action: "submitVote", roomCode: seerRound.state.roomCode, targetId: "player-3" }),
    (error) => error.code === "NOT_ELIGIBLE",
  );
  await assert.rejects(
    seerRound.harness.call("host", { action: "submitVote", roomCode: seerRound.state.roomCode, targetId: "player-1" }),
    (error) => error.code === "INVALID_TARGET",
  );

  const wolfRound = await prepare("wolfHunt");
  const voterState = await wolfRound.harness.call("player-2", {
    action: "getState",
    roomCode: wolfRound.state.roomCode,
  });
  assert.equal(voterState.canVote, true);
  assert.deepEqual(voterState.candidates.map((candidate) => candidate.id), ["player-1", "player-2", "player-3", "player-4"]);
});

test("role confirmation is visible to the host but not to other players", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase: "roles", expectedRevision: state.revision });
  assert.equal(state.roleConfirmations.filter((item) => item.confirmed).length, 1);
  const confirmed = await harness.call("player-2", { action: "confirmRole", roomCode: state.roomCode });
  assert.equal(confirmed.roleConfirmed, true);
  const hostState = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(hostState.roleConfirmations.find((item) => item.id === "player-2").confirmed, true);
  assert.equal(hostState.roleConfirmations.filter((item) => item.confirmed).length, 2);
  const otherState = await harness.call("player-3", { action: "getState", roomCode: state.roomCode });
  assert.equal(otherState.roleConfirmations, undefined);
  const repeated = await harness.call("player-2", { action: "confirmRole", roomCode: state.roomCode });
  assert.equal(repeated.roleConfirmed, true);
});

test("host can settle an open vote and unsubmitted eligible players become abstentions", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  const settled = await harness.call("host", { action: "finalizeVote", roomCode: state.roomCode, reason: "host", expectedRevision: state.revision });
  assert.equal(settled.phase, "result");
  assert.equal(settled.voteSettlement.finalizeReason, "host");
  assert.deepEqual(settled.voteSettlement.abstainedVoterIds.sort(), ["player-3", "player-4", "player-1"].sort());
  assert.equal(settled.voteSettlement.targetId, "player-1");
  assert.equal(settled.outcome.reason, "wolfFound");
  const repeated = await harness.call("host", { action: "finalizeVote", roomCode: state.roomCode, reason: "host", expectedRevision: settled.revision });
  assert.equal(repeated.phase, "result");
  assert.equal(repeated.outcome.reason, "wolfFound");
});

test("automatic vote settlement ignores duplicate and invalid vote records", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() + 60_000 });
  }

  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  const room = harness.getRawRoom(state.roomCode);
  // These records are outside the current candidate set or duplicate a voter.
  // They must never satisfy the all-submitted fast path.
  harness.injectVote({
    roomCode: state.roomCode,
    roomInstanceId: room.roomInstanceId,
    phase: "wolfHunt",
    voteRound: 1,
    voterOpenId: "ghost",
    voterId: "ghost",
    targetId: "player-1",
    updatedAt: Date.now(),
  });
  harness.injectVote({
    roomCode: state.roomCode,
    roomInstanceId: room.roomInstanceId,
    phase: "wolfHunt",
    voteRound: 1,
    voterOpenId: "player-2",
    voterId: "player-2",
    targetId: "not-a-player",
    updatedAt: Date.now() + 1,
  });
  harness.injectVote({
    roomCode: state.roomCode,
    roomInstanceId: room.roomInstanceId,
    phase: "wolfHunt",
    voteRound: 1,
    voterOpenId: "player-3",
    voterId: "player-3",
    targetId: "player-1",
    updatedAt: Date.now(),
  });

  const stillOpen = await harness.call("player-3", { action: "getState", roomCode: state.roomCode });
  assert.equal(stillOpen.phase, "wolfHunt");
  assert.equal(stillOpen.voteSummary.settled, false);
  assert.equal(stillOpen.voteSummary.total, 2);

  await harness.call("player-4", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  const beforeLast = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(beforeLast.phase, "wolfHunt");
  assert.equal(beforeLast.voteSummary.total, 3);
  const settled = await harness.call("host", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  assert.equal(settled.phase, "result");
  assert.equal(settled.voteSettlement.submittedVoterIds.length, 4);
});

test("expired tied vote opens a scoped revote, then a unique second-round vote settles", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  await harness.call("player-3", { action: "submitVote", roomCode: state.roomCode, targetId: "player-2" });
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  const revote = await harness.call("player-4", { action: "getState", roomCode: state.roomCode });
  assert.equal(revote.phase, "wolfHunt");
  assert.equal(revote.voteRound, 2);
  assert.deepEqual(revote.revoteCandidateIds.sort(), ["player-1", "player-2"].sort());
  assert.equal(revote.revoteRequired, true);
  assert.equal(revote.voteHistory.length, 1);
  assert.equal(revote.voteHistory[0].finalizeReason, "timeout");
  assert.equal(revote.voteHistory[0].targetId, null);
  assert.deepEqual(revote.voteHistory[0].tiedTargetIds.sort(), ["player-1", "player-2"].sort());
  assert.equal(revote.voteHistory[0].abstainedVoterIds.length, 2);
  assert.deepEqual(revote.candidates.map((candidate) => candidate.id).sort(), ["player-1", "player-2"].sort());

  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  await harness.call("player-3", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  await harness.call("host", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  const beforeFinal = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  const settled = await harness.call("host", { action: "finalizeVote", roomCode: state.roomCode, reason: "host", expectedRevision: beforeFinal.revision });
  assert.equal(settled.phase, "result");
  assert.equal(settled.voteSettlement.round, 2);
  assert.equal(settled.voteSettlement.targetId, "player-1");
  assert.equal(settled.voteSettlement.abstainedVoterIds.length, 1);
  assert.equal(settled.outcome.reason, "wolfFound");
});

test("a second tie keeps narrowing the round and an all-abstention revote resolves with no target", async () => {
  const harness = createHarness();
  let state = await createRoom(harness);
  for (const [openid, nickname] of [["player-2", "P2"], ["player-3", "P3"], ["player-4", "P4"]]) {
    await harness.call(openid, { action: "joinRoom", roomCode: state.roomCode, nickname });
  }
  state = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  for (const phase of ["roles", "night", "play", "wolfHunt"]) {
    if (phase === "wolfHunt") harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
    state = await harness.call("host", { action: "setPhase", roomCode: state.roomCode, phase, expectedRevision: state.revision });
  }
  // Round 1: player-1 and player-2 tie.
  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  await harness.call("player-3", { action: "submitVote", roomCode: state.roomCode, targetId: "player-2" });
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  let revote = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(revote.voteRound, 2);

  // Round 2 ties again among the same two seats.
  await harness.call("player-2", { action: "submitVote", roomCode: state.roomCode, targetId: "player-1" });
  await harness.call("player-3", { action: "submitVote", roomCode: state.roomCode, targetId: "player-2" });
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  revote = await harness.call("host", { action: "getState", roomCode: state.roomCode });
  assert.equal(revote.phase, "wolfHunt");
  assert.equal(revote.voteRound, 3);
  assert.equal(revote.voteHistory.length, 2);
  assert.deepEqual(revote.revoteCandidateIds.sort(), ["player-1", "player-2"].sort());

  // Round 3: nobody votes. Timeout treats every eligible player as abstaining
  // and resolves without inventing a target.
  harness.patchRoom(state.roomCode, { deadline: Date.now() - 1 });
  const settled = await harness.call("player-4", { action: "getState", roomCode: state.roomCode });
  assert.equal(settled.phase, "result");
  assert.equal(settled.voteSettlement.round, 3);
  assert.equal(settled.voteSettlement.targetId, null);
  assert.equal(settled.voteSettlement.tiedTargetIds.length, 0);
  assert.equal(settled.voteSettlement.submittedVoterIds.length, 0);
  assert.equal(settled.voteSettlement.abstainedVoterIds.length, 4);
  assert.equal(settled.outcome.reason, "wolfEscaped");
});


