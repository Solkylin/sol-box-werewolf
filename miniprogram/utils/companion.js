const PLAYER_SESSION_KEY = "werewolf:companion-player-session";
const { hasPrivacyAuthorizationSupport, isPrivacyAuthorizationError, requirePrivacyAuthorize } = require("./privacy");
const roomSyncChains = Object.create(null);
let lastSyncWarningAt = 0;
const LOCAL_PHASES = Object.freeze({
  lobby: "onlineLobby",
  roles: "onlineRoles",
  night: "night",
  play: "play",
  seerHunt: "seerHunt",
  wolfHunt: "wolfHunt",
  result: "result",
});

function ensureCloud() {
  if (!wx.cloud || !wx.cloud.callFunction) throw new Error("当前微信版本不支持云端房间");
}

function errorMessage(error, fallback = "云端房间暂时不可用") {
  const raw = String((error && (error.message || error.errMsg)) || "");
  const known = [
    "房间号格式不正确", "房间已结束", "房间已过期", "没有找到这个房间", "只有村长可以执行此操作",
    "暂时无法分配房间号，请重试", "无法取得微信身份，请稍后重试", "游戏人数无效", "狼人数量无效",
    "玩家身份数据不完整", "请选择村长座位", "请先选择本局谜底", "本局已经开始，不能加入新玩家",
    "房间人数已满", "还有玩家没有加入房间", "当前身份不参与这一轮投票", "投票目标无效",
    "云端房间暂时不可用，请稍后重试", "房间状态已更新，请重试", "当前阶段不能执行此操作", "夜间流程已推进，请重试",
    "本轮投票已结束", "本轮投票尚未结束", "阵容必须包含一名先知", "狼人数量与阵容不一致", "请选择唯一的村长座位",
    "当前人数不足以组成有效阵容", "猜词时间必须在 1 到 15 分钟之间，并以 30 秒为单位", "指认目标无效", "请选择一名玩家",
    "阶段参数无效", "回答参数无效", "夜间步骤参数无效",
    "请输入要向村长提出的问题", "本局没有开启提问记录", "当前阶段不能提交问题", "游戏暂停时不能提交问题", "游戏暂停时不能回答问题",
    "猜词时间已经结束", "回答撤销已超过 3 秒", "只有客机玩家可以提交问题", "本局提问数量已达上限", "问题提交失败，请重试",
    "当前阶段不能确认身份", "请先加入房间", "身份确认失败，请重试", "当前阶段不能结束投票", "投票时间尚未结束", "还有玩家没有投票",
    "提问记录不存在，请刷新后重试", "该问题已经获得回答", "请等待客机提交问题",
    "请选择本次回答对应的问题编号", "该问题已由提问者撤回", "该问题已被村长打回", "你已有一个待回答的问题",
    "提问操作参数无效", "当前阶段不能操作提问", "只能撤回自己尚未回答的问题", "该问题已处理，不能撤回",
    "该问题已处理，不能再次操作", "提问操作失败，请重试",
  ];
  return known.find((message) => raw.includes(message)) || fallback;
}

async function callRoom(action, data = {}) {
  ensureCloud();
  if (hasPrivacyAuthorizationSupport()) {
    try {
      await requirePrivacyAuthorize();
    } catch (error) {
      if (isPrivacyAuthorizationError(error)) {
        const normalized = new Error("请先阅读并同意《用户隐私保护指引》后再使用多人功能");
        normalized.code = "PRIVACY_NOT_AUTHORIZED";
        normalized.cause = error;
        throw normalized;
      }
      throw error;
    }
  }
  try {
    const response = await wx.cloud.callFunction({
      name: "companionRoom",
      data: { action, ...data },
    });
    return response.result || {};
  } catch (error) {
    const normalized = new Error(errorMessage(error));
    normalized.code = error && (error.code || error.errCode);
    normalized.cause = error;
    throw normalized;
  }
}

function isCompanionGame(game) {
  return Boolean(game && game.mode === "companion");
}

function createRoom(game) {
  let envVersion = "develop";
  try {
    envVersion = wx.getAccountInfoSync().miniProgram.envVersion || "develop";
  } catch (error) {
    envVersion = "develop";
  }
  return callRoom("createRoom", {
    envVersion,
    game: {
      config: game.config,
      players: game.players,
      selectedWord: game.selectedWord,
    },
  });
}

function joinRoom(roomCode, nickname) {
  return callRoom("joinRoom", { roomCode, nickname });
}

function getRoomState(roomCode) {
  return callRoom("getState", { roomCode });
}

function refreshRoomQr(roomCode) {
  let envVersion = "develop";
  try {
    envVersion = wx.getAccountInfoSync().miniProgram.envVersion || "develop";
  } catch (error) {
    envVersion = "develop";
  }
  return callRoom("refreshRoomQr", { roomCode, envVersion });
}

function setRoomPhase(roomCode, phase, patch = {}) {
  return callRoom("setPhase", { roomCode, phase, ...patch });
}

function applyRoomRevision(game, state) {
  if (!game || !state || !Number.isInteger(Number(state.revision))) return state;
  const incomingRevision = Number(state.revision);
  const currentRevision = Number(game.roomRevision);
  if (Number.isInteger(currentRevision) && incomingRevision < currentRevision) return state;
  game.roomRevision = incomingRevision;
  // Keep the server's transition audit marker in the durable local snapshot.
  // This is public phase metadata, not a host-only secret.
  game.transitionReason = String(state.transitionReason || "");
  if (LOCAL_PHASES[state.phase]) game.phase = LOCAL_PHASES[state.phase];
  if (Number.isFinite(Number(state.serverNow))) {
    game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
  }
  if (Number.isInteger(Number(state.voteRound))) game.voteRound = Number(state.voteRound);
  if (Array.isArray(state.revoteCandidateIds)) game.revoteCandidateIds = state.revoteCandidateIds;
  if (Array.isArray(state.voteHistory)) game.voteHistory = state.voteHistory;
  game.revoteRequired = Boolean(state.revoteRequired);
  game.voteSettlement = state.voteSettlement || null;
  game.voteSummary = state.voteSummary || null;
  if (state.phase === "play") {
    game.deadline = Number(state.deadline) || 0;
    game.paused = Boolean(state.paused);
    if (state.paused) game.pauseRemainingSec = Number(state.pauseRemainingSec) || 0;
    else delete game.pauseRemainingSec;
    game.questionTrackingEnabled = Boolean(state.questionTrackingEnabled);
    game.questionLog = Array.isArray(state.questionLog) ? state.questionLog : [];
    game.pendingQuestion = state.pendingQuestion || null;
    game.pendingQuestions = Array.isArray(state.pendingQuestions) ? state.pendingQuestions : (game.pendingQuestion ? [game.pendingQuestion] : []);
    game.activeQuestion = state.activeQuestion || game.pendingQuestion || null;
    game.questionStats = Array.isArray(state.questionStats) ? state.questionStats : [];
  } else if (state.phase === "seerHunt") {
    game.huntDeadline = Number(state.deadline) || 0;
    game.questionStats = Array.isArray(state.questionStats) ? state.questionStats : [];
  } else if (state.phase === "wolfHunt") {
    game.discussionDeadline = Number(state.deadline) || 0;
    game.questionStats = Array.isArray(state.questionStats) ? state.questionStats : [];
    game.discussionDone = Boolean(state.discussionDone);
  } else if (state.phase === "result" && state.outcome) {
    game.outcome = state.outcome;
    game.questionStats = Array.isArray(state.questionStats) ? state.questionStats : [];
    game.voteSettlement = state.voteSettlement || null;
  }
  try {
    require("./session").saveGame(game);
  } catch (error) {
    console.warn("保存房间同步版本失败", error);
  }
  return state;
}

function showSyncWarning() {
  if (!wx.showToast || Date.now() - lastSyncWarningAt < 5000) return;
  lastSyncWarningAt = Date.now();
  let english = false;
  try { english = require("./i18n").getLanguage() === "en"; } catch (error) { english = false; }
  wx.showToast({ title: english ? "Live sync failed. Retrying..." : "联机同步失败，正在重试…", icon: "none" });
}

function syncGame(game, patch = {}) {
  if (!isCompanionGame(game) || !game.roomCode) return Promise.resolve(null);
  const roomCode = game.roomCode;
  const phase = patch.phase || game.phase;
  const payload = { ...patch };
  delete payload.phase;
  if (phase === "night" && payload.nightStep === undefined) payload.nightStep = game.nightStep;
  // Play updates are intentionally sparse. An answer or phase-health update
  // must not carry a stale local pause flag and accidentally resume a room
  // that another queued operation has already paused. Pause controls pass
  // their complete fields explicitly.

  const previous = roomSyncChains[roomCode] || Promise.resolve();
  const task = previous.then(async () => {
    const expectedRevision = Number.isInteger(Number(game.roomRevision)) ? Number(game.roomRevision) : undefined;
    const state = await setRoomPhase(roomCode, phase, { ...payload, expectedRevision });
    return applyRoomRevision(game, state);
  });
  const recovered = task.catch(async (error) => {
    console.warn("伴侣屏同步失败", error);
    showSyncWarning();
    try {
      const state = await getRoomState(roomCode);
      applyRoomRevision(game, state);
      const retryState = await setRoomPhase(roomCode, phase, {
        ...payload,
        expectedRevision: Number.isInteger(Number(state.revision)) ? Number(state.revision) : undefined,
      });
      return applyRoomRevision(game, retryState);
    } catch (stateError) {
      console.warn("读取最新房间状态失败", stateError);
    }
    return null;
  });
  roomSyncChains[roomCode] = recovered;
  const clearChain = () => {
    if (roomSyncChains[roomCode] === recovered) delete roomSyncChains[roomCode];
  };
  recovered.then(clearChain, clearChain);
  return recovered;
}

function submitVote(roomCode, targetId) {
  return callRoom("submitVote", { roomCode, targetId });
}

function confirmRole(roomCode) {
  return callRoom("confirmRole", { roomCode });
}

function finalizeVote(roomCode, reason = "host", expectedRevision) {
  return callRoom("finalizeVote", { roomCode, reason, expectedRevision });
}

function submitQuestion(roomCode, question, clientQuestionId, quick = false) {
  return callRoom("submitQuestion", { roomCode, question, clientQuestionId, quick: Boolean(quick) });
}

function manageQuestion(roomCode, questionId, operation) {
  return callRoom("manageQuestion", { roomCode, questionId, operation });
}

function rejectQuestion(roomCode, questionId) {
  return manageQuestion(roomCode, questionId, "reject");
}

function selectQuestion(roomCode, questionId) {
  return manageQuestion(roomCode, questionId, "select");
}

function withdrawQuestion(roomCode, questionId) {
  return manageQuestion(roomCode, questionId, "withdraw");
}

function closeRoom(roomCode, expectedRevision) {
  if (!roomCode) return Promise.resolve({ ok: true });
  const staleMessage = "房间状态已更新，请重试";
  const terminalMessages = ["房间已结束", "房间已过期", "没有找到这个房间"];
  const isTerminalRoomError = (error) => {
    const code = error && error.code;
    const message = String(error && error.message || "");
    return ["ROOM_CLOSED", "ROOM_EXPIRED", "ROOM_NOT_FOUND"].includes(code)
      || terminalMessages.some((text) => message.includes(text));
  };
  let attempt = 0;
  const closeWithLatestRevision = async (revision) => {
    try {
      return await callRoom("closeRoom", { roomCode, expectedRevision: revision });
    } catch (error) {
      // A room that has expired or has already been removed cannot keep
      // receiving updates, so the local game can be released safely.
      if (isTerminalRoomError(error)) return { ok: true, alreadyClosed: true };
      const isStale = error && (error.code === "ROOM_STATE_STALE" || String(error.message || "").includes(staleMessage));
      if (!isStale || attempt >= 2) throw error;
      attempt += 1;
      let latest;
      try {
        latest = await getRoomState(roomCode);
      } catch (stateError) {
        if (isTerminalRoomError(stateError)) return { ok: true, alreadyClosed: true };
        throw stateError;
      }
      if (latest.phase === "closed") return { ok: true, state: latest };
      return closeWithLatestRevision(latest.revision);
    }
  };
  return closeWithLatestRevision(expectedRevision);
}

function savePlayerSession(session) {
  try {
    wx.setStorageSync(PLAYER_SESSION_KEY, session || {});
    return true;
  } catch (error) {
    console.warn("保存玩家重连信息失败", error);
    return false;
  }
}

function loadPlayerSession() {
  try {
    const session = wx.getStorageSync(PLAYER_SESSION_KEY);
    return session && typeof session === "object" && !Array.isArray(session) ? session : {};
  } catch (error) {
    console.warn("读取玩家重连信息失败", error);
    return {};
  }
}

function clearPlayerSession() {
  try {
    wx.removeStorageSync(PLAYER_SESSION_KEY);
  } catch (error) {
    console.warn("清除玩家重连信息失败", error);
  }
}

module.exports = {
  clearPlayerSession,
  closeRoom,
  confirmRole,
  createRoom,
  errorMessage,
  getRoomState,
  finalizeVote,
  isCompanionGame,
  joinRoom,
  loadPlayerSession,
  manageQuestion,
  refreshRoomQr,
  rejectQuestion,
  savePlayerSession,
  selectQuestion,
  setRoomPhase,
  submitQuestion,
  submitVote,
  syncGame,
  withdrawQuestion,
};


