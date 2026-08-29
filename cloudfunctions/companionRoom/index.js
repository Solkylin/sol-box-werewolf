const cloud = require("wx-server-sdk");
const crypto = require("crypto");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ROOMS = "companion_rooms";
const VOTES = "companion_votes";
const ROLE = Object.freeze({ SEER: "seer", WEREWOLF: "werewolf", VILLAGER: "villager" });
const PHASES = ["lobby", "roles", "night", "play", "seerHunt", "wolfHunt", "result", "closed"];
const VOTE_PHASES = ["seerHunt", "wolfHunt"];
const QUESTION_PHASES = ["play", "seerHunt", "wolfHunt", "result"];
const QUESTION_MAX_LENGTH = 120;
const QUESTION_LOG_LIMIT = 240;
const QUESTION_STATUS = Object.freeze({
  PENDING: "pending",
  ANSWERED: "answered",
  WITHDRAWN: "withdrawn",
  REJECTED: "rejected",
});
const QUESTION_OPERATIONS = Object.freeze({
  SELECT: "select",
  REJECT: "reject",
  WITHDRAW: "withdraw",
});
// At most nine guest devices can contend for a room write at once. Leave one
// extra attempt so a simultaneous scan or question burst does not exhaust the
// optimistic-concurrency retry loop before every seat has had a turn.
const MAX_GUEST_WRITE_ATTEMPTS = 10;
const SEER_HUNT_DURATION_MS = 15 * 1000;
const SEER_REVOTE_DURATION_MS = 15 * 1000;
// Wolf hunt keeps one minute for open discussion and one minute for the
// actual ballot. The room remains in one phase so every client can follow a
// single authoritative deadline while the host may start the ballot earlier.
const WOLF_HUNT_DURATION_MS = 120 * 1000;
const WOLF_REVOTE_DURATION_MS = 60 * 1000;
const ANSWER_META = Object.freeze({
  yes: { label: "对", labelEn: "Yes", icon: "✓", tone: "green" },
  no: { label: "错", labelEn: "No", icon: "×", tone: "red" },
  unknown: { label: "不知道", labelEn: "Unknown", icon: "?", tone: "blue" },
  close: { label: "接近了", labelEn: "Close", icon: "◎", tone: "orange" },
  far: { label: "差很远", labelEn: "Far", icon: "↘", tone: "purple" },
});
const PHASE_TRANSITIONS = Object.freeze({
  lobby: ["roles"],
  roles: ["night"],
  night: ["play"],
  play: ["seerHunt", "wolfHunt"],
  seerHunt: ["result"],
  wolfHunt: ["result"],
  result: [],
  closed: [],
});
function cleanText(value, maxLength = 20) {
  return Array.from(String(value || "").replace(/[<>\r\n]/g, "").trim()).slice(0, maxLength).join("");
}

function cleanCode(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 6);
}

function roomError(message, code = "ROOM_ERROR") {
  const error = new Error(message);
  error.code = code;
  error.isRoomError = true;
  return error;
}

function errorText(error) {
  return String(error && (error.errMsg || error.message || error.code) || "");
}

function errorDetails(error) {
  return {
    code: error && (error.code || error.errCode) || "",
    errCode: error && error.errCode,
    message: errorText(error).slice(0, 500),
    requestId: error && (error.requestId || error.requestID || error.traceId) || "",
  };
}

function isMissingResourceError(error) {
  const text = errorText(error);
  return Number(error && error.errCode) === -502005
    || /not\s*found|does not exist|不存在/i.test(text);
}

function isDuplicateDocumentError(error) {
  const text = errorText(error);
  return /duplicate|already exists|already exist|E11000|已存在|重复/i.test(text);
}

function isAlreadyExistsError(error) {
  // -502001 is the SDK's generic DATABASE_REQUEST_FAILED code. Retrying it
  // as if it were a duplicate would hide real storage failures.
  return isDuplicateDocumentError(error);
}

function roomRevision(room) {
  const revision = Number(room && room.revision);
  return Number.isInteger(revision) && revision >= 0 ? revision : 0;
}

function expirationDate(value) {
  const timestamp = Number(value);
  return new Date(Number.isFinite(timestamp) ? timestamp : Date.now());
}

function hasMatchingExpirationDate(value, expiresAt) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return false;
  const timestamp = Number(expiresAt);
  return !Number.isFinite(timestamp) || value.getTime() === timestamp;
}

async function migrateRoomExpirationDate(room) {
  if (hasMatchingExpirationDate(room.expireAt, room.expiresAt)) return room;
  const timestamp = Number(room.expiresAt);
  if (!Number.isFinite(timestamp)) return room;
  const expireAt = new Date(timestamp);
  try {
    await db.collection(ROOMS).doc(room._id).update({ data: { expireAt } });
    return { ...room, expireAt };
  } catch (error) {
    // TTL metadata is maintenance-only; a temporary backfill failure must not
    // make an otherwise valid room unavailable to its players.
    console.warn("Unable to migrate room TTL date", { roomCode: room._id, ...errorDetails(error) });
    return room;
  }
}

async function updateRoom(room, update) {
  const revision = roomRevision(room);
  const data = { ...update, revision: revision + 1, updatedAt: Date.now() };
  const expiresAtChanged = Object.prototype.hasOwnProperty.call(update, "expiresAt");
  const expiresAt = expiresAtChanged
    ? update.expiresAt
    : room.expiresAt;
  if (expiresAtChanged || !hasMatchingExpirationDate(room.expireAt, expiresAt)) {
    data.expireAt = expirationDate(expiresAt);
  }

  // Legacy rooms created before revisions are upgraded on their first update.
  if (!Object.prototype.hasOwnProperty.call(room, "revision")) {
    const migration = await db.collection(ROOMS).where({
      _id: room._id,
      revision: db.command.exists(false),
    }).update({ data: { revision: 0 } });
    if (!migration.stats || migration.stats.updated !== 1) {
      throw roomError("房间状态已更新，请重试", "ROOM_STATE_STALE");
    }
    return updateRoom({ ...room, revision: 0 }, update);
  }

  const response = await db.collection(ROOMS).where({ _id: room._id, revision }).update({ data });
  if (!response.stats || response.stats.updated !== 1) {
    throw roomError("房间状态已更新，请重试", "ROOM_STATE_STALE");
  }
  return { ...room, ...data };
}

function assertExpectedRevision(room, expectedRevision) {
  if (expectedRevision == null || expectedRevision === "") return;
  const expected = Number(expectedRevision);
  if (!Number.isInteger(expected) || expected !== roomRevision(room)) {
    throw roomError("房间状态已更新，请重试", "ROOM_STATE_STALE");
  }
}

function assertPhaseTransition(currentPhase, nextPhase) {
  if (currentPhase === nextPhase) return;
  const allowed = PHASE_TRANSITIONS[currentPhase] || [];
  if (!allowed.includes(nextPhase)) {
    throw roomError("当前阶段不能执行此操作", "INVALID_PHASE_TRANSITION");
  }
}

function hasRoomChanges(room, update) {
  return Object.keys(update).some((key) => JSON.stringify(room[key]) !== JSON.stringify(update[key]));
}

function isQuestionTrackingEnabled(room) {
  return Boolean(room && room.config && room.config.questionTrackingEnabled);
}

function isQuestionQueueWindowOpen(room, now = Date.now()) {
  if (!room || room.phase !== "play") return false;
  if (room.paused) return Number(room.pauseRemainingSec) > 0;
  return Boolean(Number(room.deadline) && now < Number(room.deadline));
}

function answerCountsTemplate() {
  return Object.keys(ANSWER_META).reduce((counts, answerId) => {
    counts[answerId] = 0;
    return counts;
  }, {});
}

function normalizeQuestionLog(room) {
  if (!isQuestionTrackingEnabled(room) || !Array.isArray(room.questionLog)) return [];
  return room.questionLog
    .filter((question) => question && typeof question === "object" && question.id && question.playerId)
    .slice(-QUESTION_LOG_LIMIT)
    .map((question) => {
      const answerId = ANSWER_META[question.answerId] ? question.answerId : "";
      const requestedStatus = cleanText(question.status, 20);
      const terminalStatus = [QUESTION_STATUS.WITHDRAWN, QUESTION_STATUS.REJECTED].includes(requestedStatus)
        ? requestedStatus
        : "";
      const status = answerId
        ? QUESTION_STATUS.ANSWERED
        : (terminalStatus || QUESTION_STATUS.PENDING);
      return {
        id: cleanText(question.id, 80),
        number: Math.max(1, Number(question.number) || 0),
        playerId: cleanText(question.playerId, 40),
        seat: Number(question.seat) || 0,
        name: cleanText(question.name, 16),
        text: cleanText(question.text, QUESTION_MAX_LENGTH),
        at: Number(question.at) || 0,
        status,
        answerId,
        answerLabel: cleanText(question.answerLabel, 20),
        answerIcon: cleanText(question.answerIcon, 4),
        answerTone: cleanText(question.answerTone, 12),
        answeredAt: Number(question.answeredAt) || 0,
        withdrawnAt: status === QUESTION_STATUS.WITHDRAWN ? Number(question.withdrawnAt || question.closedAt) || 0 : 0,
        rejectedAt: status === QUESTION_STATUS.REJECTED ? Number(question.rejectedAt || question.closedAt) || 0 : 0,
        closedAt: status === QUESTION_STATUS.PENDING ? 0 : Number(question.closedAt || question.answeredAt || question.withdrawnAt || question.rejectedAt) || 0,
      };
    });
}

function pendingQuestions(questionLog) {
  return questionLog.filter((question) => question.status === QUESTION_STATUS.PENDING && !question.answerId);
}

function activeQuestionForRoom(room, pending = pendingQuestions(normalizeQuestionLog(room))) {
  if (!pending.length) return null;
  const activeQuestionId = cleanText(room && room.activeQuestionId, 80);
  return pending.find((question) => question.id === activeQuestionId) || pending[0];
}

function buildQuestionStats(room, questionLog = normalizeQuestionLog(room)) {
  const byPlayer = {};
  (room.players || []).forEach((player) => {
    byPlayer[player.id] = {
      playerId: player.id,
      id: player.id,
      seat: player.seat,
      name: player.name,
      questionCount: 0,
      pendingCount: 0,
      answeredCount: 0,
      withdrawnCount: 0,
      rejectedCount: 0,
      answerCounts: answerCountsTemplate(),
      // Alias kept in the state contract for clients that use "answers".
      answers: answerCountsTemplate(),
    };
  });
  questionLog.forEach((question) => {
    const stat = byPlayer[question.playerId];
    if (!stat) return;
    stat.questionCount += 1;
    if (question.status === QUESTION_STATUS.PENDING) stat.pendingCount += 1;
    if (question.status === QUESTION_STATUS.ANSWERED) stat.answeredCount += 1;
    if (question.status === QUESTION_STATUS.WITHDRAWN) stat.withdrawnCount += 1;
    if (question.status === QUESTION_STATUS.REJECTED) stat.rejectedCount += 1;
    if (question.answerId && stat.answerCounts[question.answerId] !== undefined) {
      stat.answerCounts[question.answerId] += 1;
      stat.answers[question.answerId] += 1;
    }
  });
  return {
    list: Object.values(byPlayer),
    byPlayer,
  };
}

function questionState(room) {
  if (!isQuestionTrackingEnabled(room) || !QUESTION_PHASES.includes(room.phase)) {
    return {
      questionTrackingEnabled: isQuestionTrackingEnabled(room),
      questionLog: [],
      questions: [],
      pendingQuestion: null,
      pendingQuestions: [],
      activeQuestion: null,
      questionStats: [],
      questionStatsByPlayer: {},
    };
  }
  const questionLog = normalizeQuestionLog(room);
  const stats = buildQuestionStats(room, questionLog);
  const queuedQuestions = room.phase === "play" ? pendingQuestions(questionLog) : [];
  const activeQuestion = room.phase === "play" ? activeQuestionForRoom(room, queuedQuestions) : null;
  return {
    questionTrackingEnabled: true,
    questionLog,
    questions: questionLog,
    // pendingQuestion is retained for older clients; new clients use the full
    // queue plus activeQuestion so a host can explicitly choose among callers.
    pendingQuestion: activeQuestion,
    pendingQuestions: queuedQuestions,
    activeQuestion,
    questionStats: stats.list,
    questionStatsByPlayer: stats.byPlayer,
  };
}

async function getRoom(roomCode, { allowClosed = false, allowExpired = false } = {}) {
  const code = cleanCode(roomCode);
  if (code.length !== 6) throw roomError("房间号格式不正确", "INVALID_ROOM_CODE");
  try {
    const response = await db.collection(ROOMS).doc(code).get();
    let room = response.data;
    if (!room || (room.phase === "closed" && !allowClosed)) throw roomError("房间已结束", "ROOM_CLOSED");
    room = await migrateRoomExpirationDate(room);
    if (!allowExpired && Number(room.expiresAt) < Date.now()) throw roomError("房间已过期", "ROOM_EXPIRED");
    return room;
  } catch (error) {
    if (error.isRoomError) throw error;
    if (isMissingResourceError(error)) throw roomError("没有找到这个房间", "ROOM_NOT_FOUND");
    console.error("Unable to load companion room", { roomCode: code, ...errorDetails(error) });
    throw roomError("云端房间暂时不可用，请稍后重试", "ROOM_UNAVAILABLE");
  }
}

function assertHost(room, openid) {
  if (!openid || room.hostOpenId !== openid) throw roomError("只有村长可以执行此操作", "HOST_ONLY");
}

function publicPlayers(room) {
  return room.players.map((player) => ({
    id: player.id,
    seat: player.seat,
    name: player.name,
    isMayor: Boolean(player.isMayor),
    joined: Boolean(player.openid),
  }));
}

function roleConfirmationState(room) {
  return room.players.map((player) => ({
    id: player.id,
    seat: player.seat,
    name: player.name,
    isMayor: Boolean(player.isMayor),
    joined: Boolean(player.openid),
    confirmed: Boolean(player.roleConfirmedAt),
    confirmedAt: Number(player.roleConfirmedAt) || 0,
  }));
}

function currentVoteRound(room) {
  const round = Number(room && room.voteRound);
  return Number.isInteger(round) && round >= 1 ? round : 1;
}

function canKnowWord(room, player) {
  if (!player) return false;
  if (room.phase === "result") return true;
  if (![ROLE.SEER, ROLE.WEREWOLF].includes(player.role)) return false;
  if (["play", "seerHunt", "wolfHunt"].includes(room.phase)) return true;
  if (room.phase !== "night") return false;
  return (room.nightStep === 1 && player.role === ROLE.SEER)
    || (room.nightStep === 3 && player.role === ROLE.WEREWOLF);
}

async function loadVotes(room) {
  if (!VOTE_PHASES.includes(room.phase)) return [];
  const query = room.roomInstanceId ? { roomInstanceId: room.roomInstanceId } : { roomCode: room._id, phase: room.phase };
  const response = await db.collection(VOTES).where(query).limit(20).get();
  const votes = response.data || [];
  const round = currentVoteRound(room);
  return votes.filter((vote) => vote.phase === room.phase && currentVoteRound(vote) === round);
}

function voteSettlementFor(room, votes, finalizeReason) {
  const eligiblePlayers = room.players.filter((player) => voteEligibility(room, player));
  const expectedVoterIds = eligiblePlayers.map((player) => player.id);
  const candidateIds = new Set(voteCandidates(room).map((candidate) => candidate.id));
  const validVotes = normalizeVotesForSettlement(votes, expectedVoterIds, candidateIds);
  const submittedVoterIds = validVotes.map((vote) => vote.voterId);
  const uniqueSubmittedVoterIds = [...new Set(submittedVoterIds)];
  const abstainedVoterIds = expectedVoterIds.filter((id) => !uniqueSubmittedVoterIds.includes(id));
  const counts = {};
  validVotes.forEach((vote) => {
    counts[vote.targetId] = Number(counts[vote.targetId] || 0) + 1;
  });
  const maxVotes = Math.max(0, ...Object.values(counts).map((count) => Number(count) || 0));
  const tiedTargetIds = maxVotes > 0
    ? Object.keys(counts).filter((targetId) => Number(counts[targetId]) === maxVotes)
    : [];
  const targetId = tiedTargetIds.length === 1 ? tiedTargetIds[0] : null;
  const target = targetId ? room.players.find((player) => player.id === targetId) : null;
  const outcome = room.phase === "seerHunt"
    ? (target && target.role === ROLE.SEER
      ? { winner: "werewolves", reason: "seerFound", targetId }
      : { winner: "village", reason: "seerSafe", targetId })
    : (target && target.role === ROLE.WEREWOLF
      ? { winner: "village", reason: "wolfFound", targetId }
      : { winner: "werewolves", reason: "wolfEscaped", targetId });
  return {
    round: currentVoteRound(room),
    expectedVoters: expectedVoterIds.length,
    expectedVoterIds,
    submittedVoterIds: uniqueSubmittedVoterIds,
    abstainedVoterIds,
    counts,
    targetId,
    tiedTargetIds,
    finalizedAt: Date.now(),
    finalizeReason,
    outcome,
  };
}

// A room normally stores one document per voter/round. Keep the invariant
// explicit at every read so legacy or manually injected records cannot make
// an open vote appear complete or inflate a target count.
function normalizeVotesForSettlement(votes, expectedVoterIds, candidateIds) {
  const expected = new Set(expectedVoterIds);
  const latestByVoter = new Map();
  (Array.isArray(votes) ? votes : []).forEach((vote) => {
    if (!vote || !expected.has(vote.voterId) || !candidateIds.has(vote.targetId)) return;
    const previous = latestByVoter.get(vote.voterId);
    if (!previous || Number(vote.updatedAt) >= Number(previous.updatedAt)) latestByVoter.set(vote.voterId, vote);
  });
  return [...latestByVoter.values()];
}

function countValidVotes(room, votes) {
  const expectedVoterIds = room.players
    .filter((player) => voteEligibility(room, player))
    .map((player) => player.id);
  const candidateIds = new Set(voteCandidates(room).map((candidate) => candidate.id));
  return normalizeVotesForSettlement(votes, expectedVoterIds, candidateIds).length;
}

async function settleVoteRoom(room, finalizeReason) {
  if (!VOTE_PHASES.includes(room.phase)) return room;
  if (finalizeReason === "timeout" && (!Number(room.deadline) || Date.now() < Number(room.deadline))) return room;
  const votes = await loadVotes(room);
  const settlement = voteSettlementFor(room, votes, finalizeReason);
  if (settlement.tiedTargetIds.length > 1) {
    const nextRound = currentVoteRound(room) + 1;
    const revoteDuration = room.phase === "seerHunt" ? SEER_REVOTE_DURATION_MS : WOLF_REVOTE_DURATION_MS;
    try {
      return await updateRoom(room, {
        voteRound: nextRound,
        revoteCandidateIds: settlement.tiedTargetIds,
        voteHistory: [...(Array.isArray(room.voteHistory) ? room.voteHistory : []), settlement].slice(-12),
        voteSettlement: null,
        deadline: Date.now() + revoteDuration,
        transitionReason: "revote",
      });
    } catch (error) {
      if (error.code === "ROOM_STATE_STALE") return getRoom(room._id);
      throw error;
    }
  }
  try {
    return await updateRoom(room, {
      phase: "result",
      deadline: 0,
      paused: false,
      pauseRemainingSec: 0,
      activeQuestionId: "",
      outcome: settlement.outcome,
      voteSettlement: settlement,
      transitionReason: finalizeReason,
    });
  } catch (error) {
    if (error.code === "ROOM_STATE_STALE") return getRoom(room._id);
    throw error;
  }
}

async function settleExpiredVote(room) {
  return settleVoteRoom(room, "timeout");
}

function voteEligibility(room, player) {
  if (!player || !player.openid) return false;
  return room.phase === "wolfHunt" || (room.phase === "seerHunt" && player.role === ROLE.WEREWOLF);
}

function voteCandidates(room) {
  const players = room.phase === "seerHunt"
    ? room.players.filter((player) => player.role !== ROLE.WEREWOLF)
    : room.players;
  const revoteIds = Array.isArray(room.revoteCandidateIds) ? room.revoteCandidateIds : [];
  return players
    .filter((player) => !revoteIds.length || revoteIds.includes(player.id))
    .map((player) => ({ id: player.id, seat: player.seat, name: player.name, isMayor: Boolean(player.isMayor) }));
}

async function makeState(room, openid) {
  const self = room.players.find((player) => player.openid === openid) || null;
  const isHost = room.hostOpenId === openid;
  const joinedCount = room.players.filter((player) => player.openid).length;
  if (!self && !isHost) {
    return {
      roomCode: room._id,
      phase: room.phase,
      playerCount: room.config.playerCount,
      joinedCount,
      joined: false,
      canJoin: room.phase === "lobby" && joinedCount < room.config.playerCount,
    };
  }
  const votes = await loadVotes(room);
  const expectedVoterIds = room.players
    .filter((player) => voteEligibility(room, player))
    .map((player) => player.id);
  const candidateIds = new Set(voteCandidates(room).map((candidate) => candidate.id));
  const validVotes = normalizeVotesForSettlement(votes, expectedVoterIds, candidateIds);
  const counts = {};
  validVotes.forEach((vote) => { counts[vote.targetId] = Number(counts[vote.targetId] || 0) + 1; });
  const expectedVoters = expectedVoterIds.length;
  const selfVote = self ? validVotes.find((vote) => vote.voterId === self.id) : null;
  const canVote = voteEligibility(room, self);
  const voteRound = currentVoteRound(room);
  const revoteCandidateIds = Array.isArray(room.revoteCandidateIds) ? room.revoteCandidateIds : [];
  const voteHistory = Array.isArray(room.voteHistory) ? room.voteHistory : [];
  const revoteRequired = VOTE_PHASES.includes(room.phase) && revoteCandidateIds.length > 1;

  const state = {
    roomCode: room._id,
    phase: room.phase,
    revision: roomRevision(room),
    language: room.language || "zh",
    playerCount: room.config.playerCount,
    joinedCount,
    players: publicPlayers(room),
    roleConfirmed: Boolean(self && self.roleConfirmedAt),
    roleConfirmations: isHost ? roleConfirmationState(room) : undefined,
    qrFileId: room.qrFileId || "",
    qrError: room.qrError || "",
    nightStep: Number(room.nightStep) || 0,
    deadline: Number(room.deadline) || 0,
    paused: Boolean(room.paused),
    pauseRemainingSec: Number(room.pauseRemainingSec) || 0,
    latestAnswer: room.latestAnswer || null,
    ...questionState(room),
    isHost,
    joined: Boolean(self),
    canVote,
    candidates: canVote ? voteCandidates(room) : [],
    voteRound,
    revoteCandidateIds,
    voteHistory,
    revoteRequired,
    transitionReason: room.transitionReason || "",
    discussionDone: Boolean(room.discussionDone),
    voteSummary: room.voteSettlement && Array.isArray(room.voteSettlement.submittedVoterIds)
      ? {
        total: room.voteSettlement.submittedVoterIds.length,
        expected: Number(room.voteSettlement.expectedVoters) || expectedVoters,
        counts: room.voteSettlement.counts || {},
        abstainedVoterIds: room.voteSettlement.abstainedVoterIds || [],
        tiedTargetIds: room.voteSettlement.tiedTargetIds || [],
        settled: true,
        finalizeReason: room.voteSettlement.finalizeReason || "",
      }
      : {
        total: validVotes.length,
        expected: expectedVoters,
        counts,
        abstainedVoterIds: [],
        tiedTargetIds: [],
        settled: false,
        finalizeReason: "",
      },
    voteSettlement: room.voteSettlement || null,
    selfVoteId: selfVote ? selfVote.targetId : "",
    outcome: room.phase === "result" ? room.outcome || null : null,
    serverNow: Date.now(),
  };

  if (self) {
    state.self = {
      id: self.id,
      seat: self.seat,
      name: self.name,
      isMayor: Boolean(self.isMayor),
      role: room.phase === "lobby" ? "" : self.role,
    };
    if (canKnowWord(room, self)) state.secretWord = room.selectedWord;
  }

  if (room.phase === "result") {
    state.secretWord = room.selectedWord;
    state.resultPlayers = room.players.map((player) => ({
      id: player.id,
      seat: player.seat,
      name: player.name,
      isMayor: Boolean(player.isMayor),
      role: player.role,
    }));
  }
  return state;
}

async function persistQrMetadata(room, update) {
  let currentRoom = room;
  const roomInstanceId = room.roomInstanceId || "";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const replacedFileId = currentRoom.qrFileId || "";
    try {
      const updatedRoom = await updateRoom(currentRoom, update);
      Object.assign(room, updatedRoom);
      return { updatedRoom, replacedFileId };
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === 3) throw error;
      currentRoom = await getRoom(room._id);
      if ((currentRoom.roomInstanceId || "") !== roomInstanceId) {
        throw roomError("房间已结束", "ROOM_CLOSED");
      }
    }
  }
  throw roomError("房间状态已更新，请重试", "ROOM_STATE_STALE");
}

async function deleteQrFile(fileId, roomCode, context) {
  if (!fileId || !cloud.deleteFile) return;
  try {
    await cloud.deleteFile({ fileList: [fileId] });
  } catch (error) {
    console.warn(context, { roomCode, fileId, ...errorDetails(error) });
  }
}

async function generateRoomQr(room, envVersion, { force = false } = {}) {
  if (room.qrFileId && !force) return room.qrFileId;
  let uploadedFileId = "";
  try {
    const safeEnvVersion = ["develop", "trial", "release"].includes(envVersion) ? envVersion : "develop";
    const response = await cloud.openapi.wxacode.getUnlimited({
      page: "pages/online/index",
      scene: `room=${room._id}`,
      checkPath: false,
      envVersion: safeEnvVersion,
      width: 430,
    });
    if (!response || !response.buffer) throw roomError("QR code image was not returned", "QR_EMPTY_BUFFER");
    const upload = await cloud.uploadFile({
      cloudPath: `companion-room-codes/${room._id}-${room.roomInstanceId || room.createdAt}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.jpg`,
      fileContent: response.buffer,
    });
    if (!upload || !upload.fileID) throw roomError("QR code image upload failed", "QR_UPLOAD_FAILED");
    uploadedFileId = upload.fileID;

    const update = {
      qrFileId: uploadedFileId,
      qrError: "",
      qrGeneratedAt: Date.now(),
    };
    const persisted = await persistQrMetadata(room, update);
    if (persisted.replacedFileId && persisted.replacedFileId !== uploadedFileId) {
      await deleteQrFile(persisted.replacedFileId, room._id, "Unable to delete replaced room QR code");
    }
    return uploadedFileId;
  } catch (error) {
    if (uploadedFileId && uploadedFileId !== room.qrFileId) {
      await deleteQrFile(uploadedFileId, room._id, "Unable to delete an uncommitted room QR code");
    }
    if (["ROOM_CLOSED", "ROOM_EXPIRED", "ROOM_STATE_STALE"].includes(error.code)) throw error;
    const update = {
      qrError: "QR_GENERATION_FAILED",
      qrUpdatedAt: Date.now(),
    };
    try {
      await persistQrMetadata(room, update);
    } catch (updateError) {
      console.warn("Unable to record room QR generation failure", {
        roomCode: room._id,
        ...errorDetails(updateError),
      });
    }
    console.warn("Room QR code generation failed", {
      roomCode: room._id,
      ...errorDetails(error),
    });
    return "";
  }
}

function normalizeGame(eventGame, hostOpenId) {
  const source = eventGame || {};
  const config = source.config || {};
  const advancedSettings = config.advancedSettings && typeof config.advancedSettings === "object"
    ? config.advancedSettings
    : {};
  const questionTrackingEnabled = Object.prototype.hasOwnProperty.call(advancedSettings, "questionTrackingEnabled")
    ? Boolean(advancedSettings.questionTrackingEnabled)
    : Boolean(config.questionTrackingEnabled);
  const playerCount = Number(config.playerCount);
  const wolfCount = Number(config.wolfCount);
  if (!Number.isInteger(playerCount) || playerCount < 4 || playerCount > 10) throw roomError("游戏人数无效");
  if (!Number.isInteger(wolfCount) || wolfCount < 1 || wolfCount > 2) throw roomError("狼人数量无效");
  if (wolfCount + 1 >= playerCount) throw roomError("当前人数不足以组成有效阵容");
  const durationSec = Number(config.durationSec) || 300;
  if (!Number.isInteger(durationSec) || durationSec < 60 || durationSec > 900 || durationSec % 30 !== 0) {
    throw roomError("猜词时间必须在 1 到 15 分钟之间，并以 30 秒为单位");
  }
  const players = Array.isArray(source.players) ? source.players : [];
  if (players.length !== playerCount) throw roomError("玩家身份数据不完整");
  const validRoles = Object.values(ROLE);
  const normalizedPlayers = players.map((player, index) => {
    const sourcePlayer = player && typeof player === "object" ? player : {};
    return {
    id: `player-${index + 1}`,
    seat: index + 1,
    name: cleanText(sourcePlayer.name, 16) || `${index + 1}号玩家`,
    role: validRoles.includes(sourcePlayer.role) ? sourcePlayer.role : ROLE.VILLAGER,
    isMayor: Boolean(sourcePlayer.isMayor),
    openid: "",
    joinedAt: 0,
    };
  });
  const hostPlayer = normalizedPlayers.find((player) => player.isMayor);
  if (!hostPlayer || normalizedPlayers.filter((player) => player.isMayor).length !== 1) throw roomError("请选择唯一的村长座位");
  if (normalizedPlayers.filter((player) => player.role === ROLE.SEER).length !== 1) throw roomError("阵容必须包含一名先知");
  if (normalizedPlayers.filter((player) => player.role === ROLE.WEREWOLF).length !== wolfCount) throw roomError("狼人数量与阵容不一致");
  hostPlayer.openid = hostOpenId;
  hostPlayer.joinedAt = Date.now();
  return {
    config: {
      playerCount,
      wolfCount,
      durationSec,
      // This value is supplied only by the room creator and later may only be
      // confirmed by the authenticated host while roles are dealt.
      questionTrackingEnabled,
    },
    language: config.language === "en" ? "en" : "zh",
    players: normalizedPlayers,
    selectedWord: cleanText(source.selectedWord, 80),
  };
}

async function createRoom(event, openid) {
  if (!openid) throw roomError("无法取得微信身份，请稍后重试", "NO_OPENID");
  const game = normalizeGame(event.game, openid);
  if (!game.selectedWord) throw roomError("请先选择本局谜底");
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const roomCode = String(Math.floor(100000 + Math.random() * 900000));
    const now = Date.now();
    const expiresAt = now + 8 * 60 * 60 * 1000;
    const room = {
      _id: roomCode,
      hostOpenId: openid,
      phase: "lobby",
      config: game.config,
      language: game.language,
      players: game.players,
      selectedWord: game.selectedWord,
      nightStep: 0,
      deadline: 0,
      paused: false,
      latestAnswer: null,
      questionSequence: 0,
      questionLog: [],
      activeQuestionId: "",
      outcome: null,
      voteSettlement: null,
      transitionReason: "",
      voteRound: 1,
      revoteCandidateIds: [],
      voteHistory: [],
      qrFileId: "",
      roomInstanceId: crypto.randomBytes(8).toString("hex"),
      revision: 0,
      createdAt: now,
      updatedAt: now,
      expiresAt,
      expireAt: expirationDate(expiresAt),
    };
    try {
      // add with a caller-supplied _id is atomic in CloudBase. A duplicate
      // code can therefore be retried without overwriting the existing room.
      await db.collection(ROOMS).add({ data: room });
    } catch (error) {
      if (isAlreadyExistsError(error)) continue;
      console.error("Unable to create companion room", { roomCode, ...errorDetails(error) });
      throw roomError("云端房间暂时不可用，请稍后重试", "ROOM_UNAVAILABLE");
    }
    // QR generation calls an external OpenAPI and cloud storage. Keep it out
    // of room creation; the host page invokes refreshRoomQr after it receives
    // the durable room code, and can retry without recreating the room.
    return makeState(room, openid);
  }
  throw roomError("暂时无法分配房间号，请重试", "ROOM_CODE_BUSY");
}

async function refreshRoomQr(event, openid) {
  const room = await getRoom(event.roomCode);
  assertHost(room, openid);
  await generateRoomQr(room, event.envVersion, { force: true });
  return makeState(room, openid);
}

async function joinRoom(event, openid) {
  if (!openid) throw roomError("无法取得微信身份，请稍后重试", "NO_OPENID");
  for (let attempt = 0; attempt < MAX_GUEST_WRITE_ATTEMPTS; attempt += 1) {
    const room = await getRoom(event.roomCode);
    const existing = room.players.find((player) => player.openid === openid);
    if (existing) return makeState(room, openid);
    if (room.phase !== "lobby") throw roomError("本局已经开始，不能加入新玩家", "GAME_STARTED");
    const seat = room.players.find((player) => !player.openid);
    if (!seat) throw roomError("房间人数已满", "ROOM_FULL");
    const players = room.players.map((player) => (player.id === seat.id
      ? { ...player, openid, joinedAt: Date.now(), name: cleanText(event.nickname, 12) || player.name }
      : player));
    try {
      const updatedRoom = await updateRoom(room, { players });
      return makeState(updatedRoom, openid);
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === MAX_GUEST_WRITE_ATTEMPTS - 1) throw error;
    }
  }
  throw roomError("加入房间失败，请重试", "ROOM_JOIN_RETRY_EXHAUSTED");
}

async function getState(event, openid) {
  let room = await getRoom(event.roomCode, { allowClosed: true });
  if (VOTE_PHASES.includes(room.phase) && Number(room.deadline) && Date.now() >= Number(room.deadline)) {
    room = await settleExpiredVote(room);
  }
  return makeState(room, openid);
}

async function confirmRole(event, openid) {
  for (let attempt = 0; attempt < MAX_GUEST_WRITE_ATTEMPTS; attempt += 1) {
    const room = await getRoom(event.roomCode);
    if (room.phase !== "roles") throw roomError("当前阶段不能确认身份", "ROLE_CONFIRMATION_CLOSED");
    const player = room.players.find((item) => item.openid === openid);
    if (!player) throw roomError("请先加入房间", "PLAYER_NOT_JOINED");
    if (player.roleConfirmedAt) return makeState(room, openid);
    const now = Date.now();
    const players = room.players.map((item) => (item.id === player.id
      ? { ...item, roleConfirmedAt: now }
      : item));
    try {
      const updatedRoom = await updateRoom(room, { players });
      return makeState(updatedRoom, openid);
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === MAX_GUEST_WRITE_ATTEMPTS - 1) throw error;
    }
  }
  throw roomError("身份确认失败，请重试", "ROLE_CONFIRMATION_RETRY_EXHAUSTED");
}

async function finalizeVote(event, openid) {
  const reason = ["host", "timeout", "allSubmitted"].includes(cleanText(event.reason, 20))
    ? cleanText(event.reason, 20)
    : "host";
  const room = await getRoom(event.roomCode, { allowClosed: true });
  assertHost(room, openid);
  if (room.phase === "result") return makeState(room, openid);
  if (!VOTE_PHASES.includes(room.phase)) throw roomError("当前阶段不能结束投票", "VOTING_PHASE_CLOSED");
  assertExpectedRevision(room, event.expectedRevision);
  if (reason === "timeout" && (!Number(room.deadline) || Date.now() < Number(room.deadline))) {
    throw roomError("投票时间尚未结束", "VOTING_STILL_OPEN");
  }
  const votes = await loadVotes(room);
  const expectedVoters = room.players.filter((player) => voteEligibility(room, player)).length;
  if (reason === "allSubmitted" && countValidVotes(room, votes) < expectedVoters) {
    throw roomError("还有玩家没有投票", "VOTING_STILL_OPEN");
  }
  const settledRoom = await settleVoteRoom(room, reason);
  return makeState(settledRoom, openid);
}

function attachAnswerToQuestion(room, answerId, requestedQuestionId, requestedEntryId, allowAnsweredQuestion = false) {
  const questionLog = normalizeQuestionLog(room);
  if (!isQuestionTrackingEnabled(room)) return { questionLog, question: null };
  const requestedId = cleanText(requestedQuestionId, 80);
  const entryId = cleanText(requestedEntryId, 80);
  let question;
  if (!requestedId) {
    const pending = pendingQuestions(questionLog);
    // A single pending question is unambiguous and keeps older host builds
    // compatible. Once multiple callers are queued, the host must explicitly
    // select a question number so an answer can never land on the wrong seat.
    if (pending.length > 1) {
      throw roomError("请选择本次回答对应的问题编号", "QUESTION_SELECTION_REQUIRED");
    }
    question = pending[0] || null;
  } else {
    question = questionLog.find((item) => item.id === requestedId);
  }
  if (requestedId && !question) throw roomError("提问记录不存在，请刷新后重试", "QUESTION_NOT_FOUND");
  if (!question) return { questionLog, question: null };
  if (question.status === QUESTION_STATUS.WITHDRAWN) {
    throw roomError("该问题已由提问者撤回", "QUESTION_WITHDRAWN");
  }
  if (question.status === QUESTION_STATUS.REJECTED) {
    throw roomError("该问题已被村长打回", "QUESTION_REJECTED");
  }
  if (question.status === QUESTION_STATUS.ANSWERED || question.answerId) {
    if (question.answerId !== answerId) {
      throw roomError("该问题已经获得回答", "QUESTION_ALREADY_ANSWERED");
    }
    // Undoing the latest answer may restore the previous answer entry. That
    // question is already answered in the retained history by design.
    if (allowAnsweredQuestion) return { questionLog, question };
    // A lost response may cause the host to retry the same answer. Keep that
    // retry idempotent, but do not let an old client overwrite the latest
    // answer for a question that has already moved on.
    const latestAnswer = room.latestAnswer;
    if (!latestAnswer || latestAnswer.questionId !== question.id
      || (entryId && latestAnswer.entryId && entryId !== latestAnswer.entryId)) {
      throw roomError("该问题已经获得回答", "QUESTION_ALREADY_ANSWERED");
    }
    return { questionLog, question, idempotent: true };
  }
  const answer = ANSWER_META[answerId];
  const answeredAt = Date.now();
  const updatedQuestion = {
    ...question,
    status: QUESTION_STATUS.ANSWERED,
    answerId,
    answerLabel: room.language === "en" ? answer.labelEn : answer.label,
    answerIcon: answer.icon,
    answerTone: answer.tone,
    answeredAt,
    closedAt: answeredAt,
  };
  return {
    questionLog: questionLog.map((item) => (item.id === question.id ? updatedQuestion : item)),
    question: updatedQuestion,
  };
}

function clearAnsweredQuestion(room, questionId) {
  const id = cleanText(questionId, 80);
  if (!id || !isQuestionTrackingEnabled(room)) return normalizeQuestionLog(room);
  return normalizeQuestionLog(room).map((question) => (question.id === id
    ? {
      ...question,
      status: QUESTION_STATUS.PENDING,
      answerId: "",
      answerLabel: "",
      answerIcon: "",
      answerTone: "",
      answeredAt: 0,
      withdrawnAt: 0,
      rejectedAt: 0,
      closedAt: 0,
    }
    : question));
}

async function setPhase(event, openid) {
  const room = await getRoom(event.roomCode);
  assertHost(room, openid);
  const phase = cleanText(event.phase, 20);
  if (!PHASES.includes(phase)) throw roomError("阶段参数无效", "INVALID_PHASE");
  if (phase === "closed") throw roomError("请使用关闭房间操作", "INVALID_PHASE_TRANSITION");
  assertExpectedRevision(room, event.expectedRevision);
  assertPhaseTransition(room.phase, phase);
  if (phase === "roles" && room.players.some((player) => !player.openid)) {
    throw roomError("还有玩家没有加入房间", "WAITING_FOR_PLAYERS");
  }
  const now = Date.now();
  const phaseChanged = room.phase !== phase;
  const update = { phase };
  const forceTransition = event.force === true;
  if (forceTransition) update.transitionReason = cleanText(event.forceReason, 40) || "hostForce";
  else if (event.transitionReason !== undefined) update.transitionReason = cleanText(event.transitionReason, 40);
  // The host confirms whether a word was spoken correctly, but the server is
  // still authoritative for when that choice is legal. Without these guards a
  // delayed or replayed host request could move companion devices from an
  // expired/paused guessing round into the wrong final judgement.
  if (room.phase === "play" && phaseChanged && phase === "seerHunt") {
    if (!forceTransition && room.paused) throw roomError("游戏暂停时不能进入指认", "QUESTION_PHASE_PAUSED");
    if (!forceTransition && (!Number(room.deadline) || now >= Number(room.deadline))) {
      throw roomError("猜词时间已经结束", "QUESTION_PHASE_CLOSED");
    }
  }
  if (room.phase === "play" && phaseChanged && phase === "wolfHunt") {
    if (!forceTransition && room.paused) throw roomError("游戏暂停时不能进入指认", "QUESTION_PHASE_PAUSED");
    if (!forceTransition && (!Number(room.deadline) || now < Number(room.deadline))) {
      throw roomError("猜词时间尚未结束", "QUESTION_PHASE_OPEN");
    }
  }
  if (event.nightStep !== undefined) {
    const nightStep = Number(event.nightStep);
    if (phase !== "night" || !Number.isInteger(nightStep) || nightStep < 0 || nightStep > 5) {
      throw roomError("夜间步骤参数无效", "INVALID_NIGHT_STEP");
    }
    if (room.phase === "night" && nightStep < Number(room.nightStep || 0)) {
      throw roomError("夜间流程已推进，请重试", "ROOM_STATE_STALE");
    }
    update.nightStep = nightStep;
  }
  if (phaseChanged && phase === "play") {
    update.deadline = now + room.config.durationSec * 1000;
    update.paused = false;
    update.pauseRemainingSec = 0;
    update.activeQuestionId = "";
    update.voteSettlement = null;
    update.outcome = null;
    update.voteRound = 1;
    update.revoteCandidateIds = [];
    update.voteHistory = [];
  } else if (phaseChanged && phase === "seerHunt") {
    update.deadline = now + SEER_HUNT_DURATION_MS;
    update.paused = false;
    update.pauseRemainingSec = 0;
    update.activeQuestionId = "";
    update.voteSettlement = null;
    update.outcome = null;
    update.voteRound = 1;
    update.revoteCandidateIds = [];
    update.voteHistory = [];
  } else if (phaseChanged && phase === "wolfHunt") {
    update.deadline = now + WOLF_HUNT_DURATION_MS;
    update.paused = false;
    update.pauseRemainingSec = 0;
    update.activeQuestionId = "";
    update.voteSettlement = null;
    update.outcome = null;
    update.voteRound = 1;
    update.revoteCandidateIds = [];
    update.voteHistory = [];
    update.discussionDone = false;
  } else if (!phaseChanged && phase === "wolfHunt" && typeof event.discussionDone === "boolean"
    && event.discussionDone !== Boolean(room.discussionDone)) {
    update.discussionDone = event.discussionDone;
  } else if (!phaseChanged && phase === "play" && typeof event.paused === "boolean" && event.paused !== Boolean(room.paused)) {
    if (event.paused) {
      if (!Number(room.deadline) || now >= Number(room.deadline)) {
        throw roomError("猜词时间已经结束", "QUESTION_PHASE_CLOSED");
      }
      update.paused = true;
      update.pauseRemainingSec = Math.max(0, Math.ceil((Number(room.deadline) - now) / 1000));
    } else {
      const remainingSec = Math.max(0, Number(room.pauseRemainingSec) || 0);
      update.paused = false;
      update.pauseRemainingSec = 0;
      update.deadline = now + remainingSec * 1000;
    }
  } else if (!phaseChanged && VOTE_PHASES.includes(phase) && !Number(room.deadline)) {
    update.deadline = now + (phase === "seerHunt" ? SEER_HUNT_DURATION_MS : WOLF_HUNT_DURATION_MS);
  }
  if (phaseChanged && phase === "roles") {
    const confirmedAt = Date.now();
    update.players = room.players.map((player) => (player.isMayor
      ? { ...player, roleConfirmedAt: player.roleConfirmedAt || confirmedAt }
      : { ...player, roleConfirmedAt: 0 }));
    update.voteSettlement = null;
    update.outcome = null;
  }
  // The companion-question option belongs to the room, rather than to one
  // host device. It may be revised while everyone is still in the lobby, but
  // is frozen as roles are dealt so player and host screens cannot disagree
  // about whether questions should be queued during a live round.
  if (Object.prototype.hasOwnProperty.call(event, "questionTrackingEnabled")) {
    if (room.phase !== "lobby" || phase !== "roles") {
      throw roomError("提问记录只能在发放身份时确认", "QUESTION_TRACKING_LOCKED");
    }
    update.config = {
      ...room.config,
      questionTrackingEnabled: Boolean(event.questionTrackingEnabled),
    };
    if (!update.config.questionTrackingEnabled) update.activeQuestionId = "";
  }
  let workingRoom = room;
  if (event.undoLatestAnswer) {
    if (phase !== "play") throw roomError("回答参数无效", "INVALID_ANSWER");
    const requestedNextAnswer = event.latestAnswer && typeof event.latestAnswer === "object"
      ? event.latestAnswer
      : null;
    const currentAnswer = room.latestAnswer && typeof room.latestAnswer === "object"
      ? room.latestAnswer
      : null;
    const requestedNextEntryId = cleanText(requestedNextAnswer && requestedNextAnswer.entryId, 80);
    // syncGame may retry after the first undo was persisted but its response
    // was lost. In that case the current latest answer is already the
    // requested replacement (or empty when clearLatestAnswer was sent).
    const undoAlreadyApplied = (!currentAnswer && event.clearLatestAnswer)
      || (currentAnswer && requestedNextEntryId && currentAnswer.entryId === requestedNextEntryId);
    if (undoAlreadyApplied) {
      return makeState(room, openid);
    }
    const answeredAt = Number(currentAnswer && currentAnswer.at);
    if (!currentAnswer || !Number.isFinite(answeredAt) || Date.now() - answeredAt > 3000) {
      throw roomError("回答撤销已超过 3 秒", "ANSWER_UNDO_EXPIRED");
    }
    const previousQuestionId = cleanText(room.latestAnswer && room.latestAnswer.questionId, 80);
    if (previousQuestionId) {
      update.questionLog = clearAnsweredQuestion(room, previousQuestionId);
      update.activeQuestionId = previousQuestionId;
      workingRoom = { ...room, questionLog: update.questionLog };
    }
  }
  if (event.latestAnswer !== undefined) {
    if (phase !== "play" || !event.latestAnswer || typeof event.latestAnswer !== "object") {
      throw roomError("回答参数无效", "INVALID_ANSWER");
    }
    if (!event.undoLatestAnswer) {
      if (room.paused) throw roomError("游戏暂停时不能回答问题", "QUESTION_PHASE_PAUSED");
      if (!Number(room.deadline) || Date.now() >= Number(room.deadline)) {
        throw roomError("猜词时间已经结束", "QUESTION_PHASE_CLOSED");
      }
    }
    const answerId = cleanText(event.latestAnswer.id, 20);
    const answer = ANSWER_META[answerId];
    if (!answer) throw roomError("回答参数无效", "INVALID_ANSWER");
    const entryId = cleanText(event.latestAnswer.entryId, 80);
    // The normal game page keeps a stable entry id while a failed request is
    // retried. For games without question tracking this is the only server
    // side key available to make that retry a true no-op.
    if (!event.undoLatestAnswer && !isQuestionTrackingEnabled(workingRoom)
      && entryId && room.latestAnswer && room.latestAnswer.id === answerId
      && room.latestAnswer.entryId === entryId) {
      return makeState(room, openid);
    }
    const attached = attachAnswerToQuestion(
      workingRoom,
      answerId,
      event.latestAnswer.questionId,
      event.latestAnswer.entryId,
      Boolean(event.undoLatestAnswer),
    );
    if (isQuestionTrackingEnabled(workingRoom) && !attached.question) {
      throw roomError("请等待客机提交问题", "QUESTION_QUEUE_EMPTY");
    }
    if (attached.idempotent) return makeState(room, openid);
    if (attached.question) {
      update.questionLog = attached.questionLog;
      const nextQuestion = pendingQuestions(attached.questionLog)[0] || null;
      update.activeQuestionId = nextQuestion ? nextQuestion.id : "";
    }
    const latestAnswer = {
      id: answerId,
      label: room.language === "en" ? answer.labelEn : answer.label,
      icon: answer.icon,
      tone: answer.tone,
      at: Date.now(),
    };
    if (entryId) latestAnswer.entryId = entryId;
    if (attached.question) {
      latestAnswer.at = attached.question.answeredAt;
      latestAnswer.questionId = attached.question.id;
      latestAnswer.questionNumber = attached.question.number;
      latestAnswer.questionerId = attached.question.playerId;
      latestAnswer.questionerSeat = attached.question.seat;
      latestAnswer.questionerName = attached.question.name;
      latestAnswer.questionText = attached.question.text;
    }
    update.latestAnswer = latestAnswer;
  }
  if (event.clearLatestAnswer) {
    if (phase !== "play" || !event.undoLatestAnswer) throw roomError("回答参数无效", "INVALID_ANSWER");
    update.latestAnswer = null;
  }
  if (phase === "result") {
    update.deadline = 0;
    update.paused = false;
    update.pauseRemainingSec = 0;
    update.activeQuestionId = "";
    const targetId = cleanText(event.outcome && event.outcome.targetId, 30) || null;
    const target = targetId && room.players.find((player) => player.id === targetId);
    if (room.phase === "result") {
      update.outcome = room.outcome || null;
    } else if (room.phase === "seerHunt") {
      if (target && target.role === ROLE.WEREWOLF) throw roomError("指认目标无效", "INVALID_OUTCOME");
      if (!target && Date.now() < Number(room.deadline)) throw roomError("本轮投票尚未结束", "VOTING_STILL_OPEN");
      update.outcome = target && target.role === ROLE.SEER
        ? { winner: "werewolves", reason: "seerFound", targetId }
        : { winner: "village", reason: "seerSafe", targetId };
    } else {
      if (!target) throw roomError("请选择一名玩家", "INVALID_OUTCOME");
      update.outcome = target.role === ROLE.WEREWOLF
        ? { winner: "village", reason: "wolfFound", targetId }
        : { winner: "werewolves", reason: "wolfEscaped", targetId };
    }
  }
  if (!hasRoomChanges(room, update)) return makeState(room, openid);
  const updatedRoom = await updateRoom(room, update);
  return makeState(updatedRoom, openid);
}

async function submitQuestion(event, openid) {
  const text = cleanText(event.question, QUESTION_MAX_LENGTH);
  const quick = event.quick === true;
  if (!text && !quick) throw roomError("请输入要向村长提出的问题", "QUESTION_EMPTY");
  const clientQuestionId = cleanText(event.clientQuestionId, 80);
  for (let attempt = 0; attempt < MAX_GUEST_WRITE_ATTEMPTS; attempt += 1) {
    const room = await getRoom(event.roomCode);
    const player = room.players.find((item) => item.openid === openid);
    if (!player || player.isMayor) throw roomError("只有客机玩家可以提交问题", "QUESTION_PLAYER_ONLY");
    if (!isQuestionTrackingEnabled(room)) throw roomError("本局没有开启提问记录", "QUESTION_TRACKING_DISABLED");
    if (room.phase !== "play") throw roomError("当前阶段不能提交问题", "QUESTION_PHASE_CLOSED");
    if (room.paused) throw roomError("游戏暂停时不能提交问题", "QUESTION_PHASE_PAUSED");
    if (!Number(room.deadline) || Date.now() >= Number(room.deadline)) {
      throw roomError("猜词时间已经结束", "QUESTION_PHASE_CLOSED");
    }
    const questionLog = normalizeQuestionLog(room);
    const scopedKey = `${room.roomInstanceId || room._id}\0${openid}\0${clientQuestionId || crypto.randomBytes(8).toString("hex")}`;
    const questionId = `q_${crypto.createHash("sha256").update(scopedKey).digest("hex").slice(0, 30)}`;
    const existing = questionLog.find((question) => question.id === questionId);
    if (existing) return makeState(room, openid);
    if (pendingQuestions(questionLog).some((question) => question.playerId === player.id)) {
      throw roomError("你已有一个待回答的问题", "QUESTION_ALREADY_PENDING");
    }
    if (questionLog.length >= QUESTION_LOG_LIMIT) {
      throw roomError("本局提问数量已达上限", "QUESTION_LIMIT_REACHED");
    }
    const sequence = Math.max(
      Number(room.questionSequence) || 0,
      ...questionLog.map((question) => Number(question.number) || 0),
    ) + 1;
    const question = {
      id: questionId,
      number: sequence,
      playerId: player.id,
      seat: player.seat,
      name: player.name,
      text,
      at: Date.now(),
      status: QUESTION_STATUS.PENDING,
      answerId: "",
      answerLabel: "",
      answerIcon: "",
      answerTone: "",
      answeredAt: 0,
      withdrawnAt: 0,
      rejectedAt: 0,
      closedAt: 0,
    };
    const activeQuestion = activeQuestionForRoom(room, pendingQuestions(questionLog));
    try {
      const updatedRoom = await updateRoom(room, {
        questionSequence: sequence,
        questionLog: [...questionLog, question],
        activeQuestionId: activeQuestion ? activeQuestion.id : question.id,
      });
      return makeState(updatedRoom, openid);
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === MAX_GUEST_WRITE_ATTEMPTS - 1) throw error;
    }
  }
  throw roomError("问题提交失败，请重试", "QUESTION_RETRY_EXHAUSTED");
}

function closeQuestion(question, status, now) {
  return {
    ...question,
    status,
    answerId: "",
    answerLabel: "",
    answerIcon: "",
    answerTone: "",
    answeredAt: 0,
    withdrawnAt: status === QUESTION_STATUS.WITHDRAWN ? now : 0,
    rejectedAt: status === QUESTION_STATUS.REJECTED ? now : 0,
    closedAt: now,
  };
}

async function manageQuestion(event, openid) {
  const operation = cleanText(event.operation, 20);
  if (!Object.values(QUESTION_OPERATIONS).includes(operation)) {
    throw roomError("提问操作参数无效", "INVALID_QUESTION_OPERATION");
  }
  const questionId = cleanText(event.questionId, 80);
  if (!questionId) throw roomError("提问记录不存在，请刷新后重试", "QUESTION_NOT_FOUND");

  for (let attempt = 0; attempt < MAX_GUEST_WRITE_ATTEMPTS; attempt += 1) {
    const room = await getRoom(event.roomCode);
    if (!isQuestionTrackingEnabled(room)) throw roomError("本局没有开启提问记录", "QUESTION_TRACKING_DISABLED");
    if (!isQuestionQueueWindowOpen(room)) {
      throw roomError("当前阶段不能操作提问", "QUESTION_PHASE_CLOSED");
    }
    const questionLog = normalizeQuestionLog(room);
    const question = questionLog.find((item) => item.id === questionId);
    if (!question) throw roomError("提问记录不存在，请刷新后重试", "QUESTION_NOT_FOUND");

    if (operation === QUESTION_OPERATIONS.WITHDRAW) {
      const player = room.players.find((item) => item.openid === openid);
      if (!player || player.isMayor || question.playerId !== player.id) {
        throw roomError("只能撤回自己尚未回答的问题", "QUESTION_WITHDRAW_OWN_ONLY");
      }
      if (question.status === QUESTION_STATUS.WITHDRAWN) return makeState(room, openid);
      if (question.status !== QUESTION_STATUS.PENDING) {
        throw roomError("该问题已处理，不能撤回", "QUESTION_NOT_PENDING");
      }
    } else {
      assertHost(room, openid);
      if (operation === QUESTION_OPERATIONS.REJECT && question.status === QUESTION_STATUS.REJECTED) {
        return makeState(room, openid);
      }
      if (question.status !== QUESTION_STATUS.PENDING) {
        throw roomError("该问题已处理，不能再次操作", "QUESTION_NOT_PENDING");
      }
      if (operation === QUESTION_OPERATIONS.SELECT && room.activeQuestionId === question.id) {
        return makeState(room, openid);
      }
    }

    const now = Date.now();
    const updatedQuestionLog = operation === QUESTION_OPERATIONS.SELECT
      ? questionLog
      : questionLog.map((item) => (item.id === question.id
        ? closeQuestion(item, operation === QUESTION_OPERATIONS.WITHDRAW ? QUESTION_STATUS.WITHDRAWN : QUESTION_STATUS.REJECTED, now)
        : item));
    const remainingQuestions = pendingQuestions(updatedQuestionLog);
    const currentActive = operation === QUESTION_OPERATIONS.SELECT
      ? question
      : activeQuestionForRoom({ ...room, questionLog: updatedQuestionLog }, remainingQuestions);
    const update = {
      activeQuestionId: currentActive ? currentActive.id : "",
    };
    if (operation !== QUESTION_OPERATIONS.SELECT) update.questionLog = updatedQuestionLog;

    try {
      const updatedRoom = await updateRoom(room, update);
      return makeState(updatedRoom, openid);
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === MAX_GUEST_WRITE_ATTEMPTS - 1) throw error;
    }
  }
  throw roomError("提问操作失败，请重试", "QUESTION_ACTION_RETRY_EXHAUSTED");
}

async function submitVote(event, openid) {
  const room = await getRoom(event.roomCode);
  const voter = room.players.find((player) => player.openid === openid);
  if (!voteEligibility(room, voter)) throw roomError("当前身份不参与这一轮投票", "NOT_ELIGIBLE");
  if (!Number(room.deadline) || Date.now() >= Number(room.deadline)) throw roomError("本轮投票已结束", "VOTING_CLOSED");
  const candidate = voteCandidates(room).find((player) => player.id === event.targetId);
  if (!candidate) throw roomError("投票目标无效", "INVALID_TARGET");
  const voteRound = currentVoteRound(room);
  const voteKey = [room._id, room.roomInstanceId || "legacy", room.phase, voteRound, openid].join("\0");
  // Keep the document id below conservative CloudBase limits while retaining
  // the complete room/voter fields in the document for auditing and cleanup.
  const scopedVoteId = `v_${crypto.createHash("sha256").update(voteKey).digest("hex").slice(0, 30)}`;
  const voteExpiresAt = Number(room.expiresAt) || Date.now() + 8 * 60 * 60 * 1000;
  await db.collection(VOTES).doc(scopedVoteId).set({
    data: {
      roomCode: room._id,
      roomInstanceId: room.roomInstanceId || "",
      phase: room.phase,
      voteRound,
      voterOpenId: openid,
      voterId: voter.id,
      targetId: candidate.id,
      updatedAt: Date.now(),
      expiresAt: voteExpiresAt,
      expireAt: expirationDate(voteExpiresAt),
    },
  });
  let currentRoom;
  try {
    currentRoom = await getRoom(room._id, { allowClosed: true, allowExpired: true });
  } catch (error) {
    await removeVoteDocument(scopedVoteId, room._id);
    throw error;
  }
  const sameRoomInstance = (currentRoom.roomInstanceId || "") === (room.roomInstanceId || "");
  const roomExpired = Number(currentRoom.expiresAt) < Date.now();
  const votingClosed = !Number(currentRoom.deadline) || Date.now() >= Number(currentRoom.deadline);
  if (!sameRoomInstance || currentRoom.phase !== room.phase || roomExpired || votingClosed) {
    await removeVoteDocument(scopedVoteId, room._id);
    if (!sameRoomInstance || currentRoom.phase === "closed") throw roomError("房间已结束", "ROOM_CLOSED");
    if (roomExpired) throw roomError("房间已过期", "ROOM_EXPIRED");
    throw roomError("本轮投票已结束", "VOTING_CLOSED");
  }
  const expectedVoters = currentRoom.players.filter((player) => voteEligibility(currentRoom, player)).length;
  const votes = await loadVotes(currentRoom);
  if (expectedVoters > 0 && countValidVotes(currentRoom, votes) >= expectedVoters) {
    const settledRoom = await settleVoteRoom(currentRoom, "allSubmitted");
    return makeState(settledRoom, openid);
  }
  return makeState(currentRoom, openid);
}

async function closeRoom(event, openid) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const room = await getRoom(event.roomCode, { allowClosed: true, allowExpired: true });
    assertHost(room, openid);
    if (room.phase === "closed") return { ok: true };
    // Once a room has expired it can no longer accept gameplay updates. Let
    // its original host close it even with an old local revision so QR and
    // vote artifacts still receive an explicit cleanup attempt.
    if (Number(room.expiresAt) >= Date.now()) assertExpectedRevision(room, event.expectedRevision);
    try {
      await updateRoom(room, { phase: "closed", expiresAt: Date.now() + 15 * 60 * 1000 });
      try {
        await db.collection(VOTES).where({ roomCode: room._id }).remove();
      } catch (error) {
        console.warn("Unable to delete room votes", { roomCode: room._id, ...errorDetails(error) });
      }
      if (room.qrFileId && cloud.deleteFile) {
        try { await cloud.deleteFile({ fileList: [room.qrFileId] }); } catch (error) {
          console.warn("Unable to delete room QR code", { roomCode: room._id, ...errorDetails(error) });
        }
      }
      return { ok: true };
    } catch (error) {
      if (error.code !== "ROOM_STATE_STALE" || attempt === 2) throw error;
    }
  }
  throw roomError("关闭房间失败，请重试", "ROOM_CLOSE_RETRY_EXHAUSTED");
}

async function removeVoteDocument(voteId, roomCode, context = "Unable to remove a stale room vote") {
  if (!voteId) return;
  try {
    await db.collection(VOTES).doc(voteId).remove();
  } catch (error) {
    console.warn(context, { roomCode, voteId, ...errorDetails(error) });
  }
}

exports.main = async (event = {}) => {
  const context = cloud.getWXContext();
  const openid = context.OPENID;
  switch (event.action) {
    case "createRoom":
      return createRoom(event, openid);
    case "refreshRoomQr": return refreshRoomQr(event, openid);
    case "joinRoom": return joinRoom(event, openid);
    case "getState": return getState(event, openid);
    case "setPhase": return setPhase(event, openid);
    case "confirmRole": return confirmRole(event, openid);
    case "finalizeVote": return finalizeVote(event, openid);
    case "submitQuestion": return submitQuestion(event, openid);
    case "manageQuestion": return manageQuestion(event, openid);
    case "submitVote": return submitVote(event, openid);
    case "closeRoom": return closeRoom(event, openid);
    default: throw roomError("未知的房间操作", "UNKNOWN_ACTION");
  }
};


