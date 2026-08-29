const { ANSWERS, ROLE_META } = require("../../../utils/constants");
const { clearPlayerSession, confirmRole: confirmRoleRemote, getRoomState, joinRoom, loadPlayerSession, savePlayerSession, submitQuestion, submitVote, withdrawQuestion } = require("../../../utils/companion");
const { applyAudioSettings, setBgmMode } = require("../../../utils/audio");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { loadAdvancedSettings } = require("../../../utils/preferences");

const NIGHT_TEXT = {
  zh: ["所有人闭上眼睛", "先知睁眼查看谜底", "先知闭上眼睛", "狼人睁眼查看谜底", "狼人闭上眼睛", "所有人睁开眼睛"],
  en: ["Everyone closes their eyes", "The Seer views the word", "The Seer closes their eyes", "Werewolves view the word", "Werewolves close their eyes", "Everyone opens their eyes"],
};

function formatTime(totalSeconds) {
  const safe = Math.max(0, Number(totalSeconds) || 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes < 10 ? `0${minutes}` : minutes}:${seconds < 10 ? `0${seconds}` : seconds}`;
}

function localizedRole(role, english) {
  const meta = ROLE_META[role];
  return meta ? { ...meta, id: role, name: english ? meta.nameEn : meta.name, description: english ? meta.descriptionEn : meta.description } : null;
}

function questionStatForDisplay(stat, english) {
  if (!stat) return null;
  const counts = stat.answerCounts || stat.answers || {};
  return {
    ...stat,
    answerItems: ANSWERS.map((answer) => ({
      id: answer.id,
      label: english ? answer.labelEn : answer.label,
      icon: answer.icon,
      tone: answer.tone,
      count: Number(counts[answer.id] || 0),
    })),
  };
}

function questionForDisplay(question, english, selfId) {
  const answerId = String(question && question.answerId || "");
  const rawStatus = String(question && question.status || "");
  const status = answerId
    ? "answered"
    : (["withdrawn", "rejected"].includes(rawStatus) ? rawStatus : "pending");
  const statusLabels = english
    ? { pending: "Waiting", answered: "Answered", withdrawn: "Withdrawn", rejected: "Returned" }
    : { pending: "待回答", answered: "已回答", withdrawn: "已撤回", rejected: "已打回" };
  return {
    ...question,
    status,
    statusLabel: statusLabels[status],
    canWithdraw: status === "pending" && Boolean(selfId) && question.playerId === selfId,
  };
}

function beginStateRequest(page) {
  const requestId = Number(page.stateRequestSequence || 0) + 1;
  page.stateRequestSequence = requestId;
  page.latestStateRequestId = requestId;
  return requestId;
}

function isCurrentStateRequest(page, requestId) {
  const incomingRequestId = Number(requestId);
  const latestRequestId = Number(page.latestStateRequestId);
  return !Number.isInteger(incomingRequestId)
    || !Number.isInteger(latestRequestId)
    || incomingRequestId === latestRequestId;
}

function isTerminalReconnectError(error) {
  const causes = [error, error && error.cause].filter(Boolean);
  const terminalCodes = new Set(["ROOM_NOT_FOUND", "ROOM_CLOSED", "ROOM_EXPIRED", "DATABASE_DOCUMENT_NOT_FOUND", "-502005"]);
  if (causes.some((cause) => terminalCodes.has(String(cause.code || cause.errCode || "")))) return true;
  const terminalMessages = ["房间已结束", "房间已过期", "没有找到这个房间", "ROOM_NOT_FOUND", "ROOM_CLOSED", "ROOM_EXPIRED"];
  return causes.some((cause) => {
    const message = String(cause.message || cause.errMsg || "");
    return terminalMessages.some((text) => message.includes(text));
  });
}

Page({
  data: {
    roomCode: "",
    nickname: "",
    joined: false,
    joining: false,
    state: null,
    self: null,
    roleMeta: null,
    roleRevealed: false,
    roleConfirmed: false,
    secretVisible: false,
    nightText: "",
    remainingSec: 0,
    timeText: "00:00",
    selectedVoteId: "",
    submittingVote: false,
    confirmingRole: false,
    questionDraft: "",
    questionReady: false,
    questionComposerOpen: false,
    submittingQuestion: false,
    visibleQuestions: [],
    hasVisibleQuestions: false,
    currentQuestion: null,
    ownPendingQuestion: null,
    withdrawingQuestion: false,
    questionStatsByPlayer: {},
    selectedQuestionStat: null,
    resultPlayers: [],
    voteSettlement: null,
    winnerTitle: "",
    connectionText: "正在连接…",
    reconnecting: false,
    isEnglish: false,
  },

  onLoad(options = {}) {
    const roomCode = String(options.room || "").replace(/\D/g, "").slice(0, 6);
    const session = loadPlayerSession();
    const isEnglish = getLanguage() === "en";
    setNavigationTitle("玩家伴侣屏", "Player Companion");
    if (roomCode.length !== 6) {
      wx.redirectTo({ url: "/subpackages/werewolf/online/index" });
      return;
    }
    this.audioSettings = loadAdvancedSettings();
    setBgmMode("normal", this.audioSettings);
    applyAudioSettings(this.audioSettings, { startBgm: true });
    this.musicMode = "normal";
    const nickname = session.roomCode === roomCode ? session.nickname || "" : "";
    const shouldReconnect = session.roomCode === roomCode;
    this.setData({ roomCode, nickname, isEnglish, reconnecting: shouldReconnect });
    if (shouldReconnect) this.reconnect();
    else this.probeRoom();
  },

  onShow() {
    if (this.data.state && this.data.state.phase === "closed") {
      this.setScreenAwake(false);
      return;
    }
    this.startTimers();
    this.setScreenAwake(Boolean(this.data.joined && this.data.state && !["closed", "result"].includes(this.data.state.phase)));
  },

  onHide() {
    this.stopTimers();
    // A companion screen may be visible to someone else when the app returns
    // from the background. Keep role and word disclosures local and hidden.
    this.setData({ roleRevealed: false, secretVisible: false });
  },
  onUnload() {
    this.stopTimers();
    this.setScreenAwake(false);
  },

  startTimers() {
    this.stopTimers();
    this.pollTimer = setInterval(() => {
      if (this.data.joined) this.refreshState();
      else if (this.data.reconnecting) this.reconnect();
    }, 1600);
    this.clockTimer = setInterval(() => this.updateClock(), 250);
  },

  stopTimers() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.pollTimer = null;
    this.clockTimer = null;
  },

  inputNickname(event) {
    this.setData({ nickname: String(event.detail.value || "").trim().slice(0, 12) });
  },

  async probeRoom() {
    const requestId = beginStateRequest(this);
    try {
      const state = await getRoomState(this.data.roomCode);
      this.applyState(state, requestId);
    } catch (error) {
      if (isCurrentStateRequest(this, requestId)) this.setData({ connectionText: error.message });
    }
  },

  async reconnect() {
    if (this.reconnectingRequest) return;
    this.reconnectingRequest = true;
    const requestId = beginStateRequest(this);
    try {
      const state = await getRoomState(this.data.roomCode);
      const applied = this.applyState(state, requestId);
      if (!applied) return;
      if (!state.joined) {
        clearPlayerSession();
        this.setData({ reconnecting: false });
      } else {
        this.setData({ reconnecting: false });
      }
    } catch (error) {
      if (!isCurrentStateRequest(this, requestId)) return;
      if (isTerminalReconnectError(error)) {
        clearPlayerSession();
        this.setData({ joined: false, reconnecting: false, connectionText: error.message });
      } else {
        // Keep the durable room/nickname pair. The page poll retries a transient
        // network or CloudBase failure without asking the player to re-enter it.
        this.setData({ reconnecting: true, connectionText: this.data.isEnglish ? "Reconnecting…" : "连接中断，正在重试…" });
      }
    } finally {
      this.reconnectingRequest = false;
    }
  },

  async confirmJoin() {
    if (!this.data.nickname) {
      wx.showToast({ title: this.data.isEnglish ? "Enter a nickname" : "请先输入玩家昵称", icon: "none" });
      return;
    }
    if (this.data.joining) return;
    this.setData({ joining: true, reconnecting: false });
    const requestId = beginStateRequest(this);
    try {
      const state = await joinRoom(this.data.roomCode, this.data.nickname);
      const applied = this.applyState(state, requestId);
      if (applied) savePlayerSession({ roomCode: this.data.roomCode, nickname: this.data.nickname });
    } catch (error) {
      if (isCurrentStateRequest(this, requestId)) wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ joining: false });
    }
  },

  async refreshState() {
    if (this.refreshing || this.submittingQuestionRequest || this.submittingVoteRequest || this.withdrawingQuestionRequest) return;
    this.refreshing = true;
    const requestId = beginStateRequest(this);
    try {
      const state = await getRoomState(this.data.roomCode);
      if (this.applyState(state, requestId)) this.failureCount = 0;
    } catch (error) {
      if (!isCurrentStateRequest(this, requestId)) return;
      this.failureCount = Number(this.failureCount || 0) + 1;
      this.setData({ connectionText: this.failureCount >= 2 ? (this.data.isEnglish ? "Reconnecting…" : "连接中断，正在重试…") : this.data.connectionText });
    } finally {
      this.refreshing = false;
    }
  },

  applyState(state, requestId) {
    const incomingRequestId = Number(requestId);
    if (Number.isInteger(incomingRequestId)) {
      if (!isCurrentStateRequest(this, incomingRequestId)) return false;
    }
    const incomingRevision = Number(state && state.revision);
    const currentRevisionValue = this.lastAppliedRevision != null
      ? this.lastAppliedRevision
      : this.data.state && this.data.state.revision;
    const currentRevision = currentRevisionValue == null ? NaN : Number(currentRevisionValue);
    if (Number.isInteger(incomingRevision)) {
      if (Number.isInteger(currentRevision) && incomingRevision < currentRevision) return false;
      this.lastAppliedRevision = incomingRevision;
    } else if (Number.isInteger(currentRevision)) {
      // A versionless response cannot safely replace an authoritative snapshot.
      return false;
    }
    if (Number.isInteger(incomingRequestId)) this.lastAppliedStateRequestId = incomingRequestId;
    const english = this.data.isEnglish;
    if (Number.isFinite(Number(state.serverNow))) this.clockOffsetMs = Number(state.serverNow) - Date.now();
    const answerMeta = state.latestAnswer && ANSWERS.find((answer) => answer.id === state.latestAnswer.id);
    let localizedState = answerMeta
      ? { ...state, latestAnswer: { ...state.latestAnswer, label: english ? answerMeta.labelEn : answerMeta.label, icon: answerMeta.icon, tone: answerMeta.tone } }
      : state;
    const selfId = state.self && state.self.id;
    const questionLog = (state.questionLog || state.questions || []).map((question) => {
      const meta = question.answerId && ANSWERS.find((answer) => answer.id === question.answerId);
      const localized = meta ? {
        ...question,
        answerLabel: english ? meta.labelEn : meta.label,
        answerIcon: meta.icon,
        answerTone: meta.tone,
      } : question;
      return questionForDisplay(localized, english, selfId);
    });
    const pendingQuestions = (state.pendingQuestions || questionLog.filter((question) => question.status === "pending"))
      .map((question) => questionLog.find((item) => item.id === question.id) || questionForDisplay(question, english, selfId));
    const currentQuestionId = state.activeQuestion && state.activeQuestion.id
      || state.pendingQuestion && state.pendingQuestion.id
      || pendingQuestions[0] && pendingQuestions[0].id;
    const currentQuestion = pendingQuestions.find((question) => question.id === currentQuestionId) || null;
    const ownPendingQuestion = pendingQuestions.find((question) => question.playerId === selfId) || null;
    localizedState = {
      ...localizedState,
      transitionReason: String(localizedState.transitionReason || ""),
      questionLog,
      questions: questionLog,
      pendingQuestions,
      pendingQuestion: currentQuestion,
      activeQuestion: currentQuestion,
    };
    const roleMeta = localizedState.self && localizedState.self.role ? localizedRole(localizedState.self.role, english) : null;
    const previousPhase = this.data.state && this.data.state.phase;
    const resultPlayers = (localizedState.resultPlayers || []).map((player) => ({ ...player, roleMeta: localizedRole(player.role, english) }));
    const questionStatsByPlayer = localizedState.questionStatsByPlayer || (localizedState.questionStats || []).reduce((result, stat) => {
      result[stat.playerId || stat.id] = stat;
      return result;
    }, {});
    localizedState = {
      ...localizedState,
      candidates: (localizedState.candidates || []).map((candidate) => ({
        ...candidate,
        questionCount: Number(questionStatsByPlayer[candidate.id] && questionStatsByPlayer[candidate.id].questionCount || 0),
      })),
    };
    const candidateIds = new Set((localizedState.candidates || []).map((candidate) => candidate.id));
    const requestedVoteId = localizedState.selfVoteId || this.data.selectedVoteId || "";
    const selectedVoteId = requestedVoteId && (!candidateIds.size || candidateIds.has(requestedVoteId))
      ? requestedVoteId
      : "";
    const winnerTitle = localizedState.outcome
      ? (localizedState.outcome.winner === "village" ? (english ? "Village Team Wins" : "好人阵营获胜") : (english ? "Werewolf Team Wins" : "狼人阵营获胜"))
      : "";
    const visibleQuestions = questionLog.slice(-6).reverse();
    const update = {
      state: localizedState,
      joined: Boolean(localizedState.joined),
      self: localizedState.self || null,
      roleConfirmed: Boolean(localizedState.roleConfirmed),
      roleMeta,
      nightText: NIGHT_TEXT[english ? "en" : "zh"][localizedState.nightStep || 0],
      selectedVoteId,
      resultPlayers,
      visibleQuestions,
      hasVisibleQuestions: visibleQuestions.length > 0,
      currentQuestion,
      ownPendingQuestion,
      questionStatsByPlayer,
      selectedQuestionStat: selectedVoteId
        ? questionStatForDisplay(questionStatsByPlayer[selectedVoteId], english)
        : null,
      winnerTitle,
      voteSettlement: localizedState.voteSettlement || null,
      voteRound: Number(localizedState.voteRound) || 1,
      revoteCandidateIds: Array.isArray(localizedState.revoteCandidateIds) ? localizedState.revoteCandidateIds : [],
      voteHistory: Array.isArray(localizedState.voteHistory) ? localizedState.voteHistory : [],
      revoteRequired: Boolean(localizedState.revoteRequired),
      connectionText: english ? "Live connection" : "实时连接中",
    };
    if (localizedState.joined) savePlayerSession({ roomCode: this.data.roomCode, nickname: (localizedState.self && localizedState.self.name) || this.data.nickname });
    if (previousPhase !== localizedState.phase) {
      update.secretVisible = false;
      update.selectedVoteId = localizedState.selfVoteId || "";
      update.selectedQuestionStat = update.selectedVoteId
        ? questionStatForDisplay(questionStatsByPlayer[update.selectedVoteId], english)
        : null;
      update.questionComposerOpen = false;
      update.questionDraft = "";
      update.questionReady = false;
      update.roleRevealed = false;
    }
    this.setData(update);
    if (localizedState.phase === "closed") {
      clearPlayerSession();
      this.stopTimers();
    }
    this.setScreenAwake(Boolean(localizedState.joined) && !["closed", "result"].includes(localizedState.phase));
    this.updateClock();
    this.syncMusicForState(localizedState, this.data.remainingSec);
    return true;
  },

  setScreenAwake(keepScreenOn) {
    if (!wx.setKeepScreenOn) return;
    const enabled = Boolean(keepScreenOn && loadAdvancedSettings().keepScreenOn);
    wx.setKeepScreenOn({ keepScreenOn: enabled });
  },

  updateClock() {
    const state = this.data.state;
    if (!state || !state.deadline) return;
    const remainingSec = state.paused
      ? Number(state.pauseRemainingSec) || 0
      : Math.max(0, Math.ceil((state.deadline - (Date.now() + Number(this.clockOffsetMs || 0))) / 1000));
    if (remainingSec !== this.data.remainingSec) this.setData({ remainingSec, timeText: formatTime(remainingSec) });
    this.syncMusicForState(state, remainingSec);
  },

  syncMusicForState(state, remainingSec = 0) {
    if (!state) return;
    let mode = "normal";
    if (["seerHunt", "wolfHunt"].includes(state.phase)) mode = "judgement";
    else if (state.phase === "play" && remainingSec <= 60) mode = "finalMinute";
    const modeChanged = this.musicMode !== mode;
    const now = Date.now();
    if (!modeChanged && now - Number(this.lastAudioEnsureAt || 0) < 1000) return;
    this.musicMode = mode;
    this.lastAudioEnsureAt = now;
    // The music toggle can change while polling remains on this page. Read the
    // current preference on every health check instead of reviving a cached
    // enabled setting from onLoad.
    const settings = loadAdvancedSettings();
    this.audioSettings = settings;
    if (modeChanged) setBgmMode(mode, settings);
    // Polling also acts as a recovery point if the platform paused the
    // context while the page remained visible.
    applyAudioSettings(settings, { startBgm: settings.bgmEnabled, mode });
  },

  revealRole() { this.setData({ roleRevealed: true }); },
  hideRole() { this.setData({ roleRevealed: false }); },
  async confirmRole() {
    if (this.data.confirmingRole || this.data.roleConfirmed || !this.data.roomCode || !this.data.state || this.data.state.phase !== "roles") return;
    this.setData({ confirmingRole: true });
    const requestId = beginStateRequest(this);
    try {
      const state = await confirmRoleRemote(this.data.roomCode);
      this.applyState(state, requestId);
      wx.showToast({ title: this.data.isEnglish ? "Role confirmed" : "身份已确认", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ confirmingRole: false });
    }
  },
  toggleRoleSecret() { this.setData({ roleRevealed: !this.data.roleRevealed }); },
  toggleSecret() { this.setData({ secretVisible: !this.data.secretVisible }); },
  selectVote(event) {
    const selectedVoteId = event.currentTarget.dataset.id;
    this.setData({
      selectedVoteId,
      selectedQuestionStat: questionStatForDisplay(this.data.questionStatsByPlayer[selectedVoteId], this.data.isEnglish),
    });
  },

  openQuestionComposer() {
    const state = this.data.state;
    if (!state || !state.questionTrackingEnabled || state.phase !== "play" || state.paused || this.data.remainingSec <= 0 || this.data.submittingQuestion || this.data.ownPendingQuestion) return;
    this.setData({ questionComposerOpen: true });
  },

  closeQuestionComposer() {
    if (this.data.submittingQuestion) return;
    this.pendingQuestionClientId = "";
    this.setData({ questionComposerOpen: false, questionDraft: "", questionReady: false });
  },

  inputQuestion(event) {
    this.pendingQuestionClientId = "";
    const draft = Array.from(String(event.detail.value || "")).slice(0, 120).join("");
    this.setData({ questionDraft: draft, questionReady: Boolean(draft.trim()) });
  },

  canSubmitQuestion() {
    const state = this.data.state;
    if (!state || !state.questionTrackingEnabled || state.phase !== "play" || state.paused || this.data.remainingSec <= 0) {
      wx.showToast({ title: this.data.isEnglish ? "Questions are not open right now" : "当前暂时不能提交问题", icon: "none" });
      return false;
    }
    if (this.data.ownPendingQuestion) {
      wx.showToast({ title: this.data.isEnglish ? "Withdraw or wait for your current question" : "请等待当前问题处理，或先撤回", icon: "none" });
      return false;
    }
    return !this.data.submittingQuestion;
  },

  async sendQuestion(question, quick = false) {
    if (!this.canSubmitQuestion()) return;
    if (this.submittingQuestionRequest) return;
    this.submittingQuestionRequest = true;
    const requestId = beginStateRequest(this);
    if (!this.pendingQuestionClientId) {
      this.pendingQuestionClientId = `question-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    this.setData({ submittingQuestion: true });
    try {
      const state = await submitQuestion(this.data.roomCode, question, this.pendingQuestionClientId, quick);
      const ownQuestions = (state.questionLog || []).filter((item) => item.playerId === (state.self && state.self.id));
      const submitted = ownQuestions[ownQuestions.length - 1];
      this.pendingQuestionClientId = "";
      this.setData({ questionComposerOpen: false, questionDraft: "", questionReady: false });
      this.applyState(state, requestId);
      wx.showToast({
        title: submitted
          ? (this.data.isEnglish ? `Question #${submitted.number} sent` : `问题 #${submitted.number} 已提交`)
          : (this.data.isEnglish ? "Question sent" : "问题已提交"),
        icon: "success",
      });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.submittingQuestionRequest = false;
      this.setData({ submittingQuestion: false });
    }
  },

  submitQuickQuestion() {
    return this.sendQuestion("", true);
  },

  confirmQuestion() {
    const question = String(this.data.questionDraft || "").trim();
    if (!question) {
      wx.showToast({ title: this.data.isEnglish ? "Enter a question first" : "请先输入要提的问题", icon: "none" });
      return Promise.resolve();
    }
    return this.sendQuestion(question, false);
  },

  withdrawOwnQuestion(event) {
    const questionId = String(event.currentTarget.dataset.id || "");
    const question = this.data.ownPendingQuestion;
    if (!question || question.id !== questionId || this.data.withdrawingQuestion) return;
    wx.showModal({
      title: this.data.isEnglish ? `Withdraw question #${question.number}?` : `撤回问题 #${question.number}？`,
      content: this.data.isEnglish ? "The number remains in the shared record as withdrawn." : "该编号会在所有人的记录中保留为“已撤回”。",
      confirmText: this.data.isEnglish ? "Withdraw" : "撤回",
      success: ({ confirm }) => {
        if (confirm) this.performWithdrawQuestion(questionId);
      },
    });
  },

  async performWithdrawQuestion(questionId) {
    if (this.withdrawingQuestionRequest || !questionId) return;
    this.withdrawingQuestionRequest = true;
    this.setData({ withdrawingQuestion: true });
    const requestId = beginStateRequest(this);
    try {
      const state = await withdrawQuestion(this.data.roomCode, questionId);
      this.applyState(state, requestId);
      wx.showToast({ title: this.data.isEnglish ? "Question withdrawn" : "问题已撤回", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.withdrawingQuestionRequest = false;
      this.setData({ withdrawingQuestion: false });
    }
  },

  async confirmVote() {
    if (!this.data.selectedVoteId) {
      wx.showToast({ title: this.data.isEnglish ? "Choose a player first" : "请先选择一名玩家", icon: "none" });
      return;
    }
    if (this.data.submittingVote || this.submittingVoteRequest) return;
    this.submittingVoteRequest = true;
    this.setData({ submittingVote: true });
    const requestId = beginStateRequest(this);
    try {
      const state = await submitVote(this.data.roomCode, this.data.selectedVoteId);
      this.applyState(state, requestId);
      wx.showToast({ title: this.data.isEnglish ? "Vote submitted" : "投票已提交", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.submittingVoteRequest = false;
      this.setData({ submittingVote: false });
    }
  },

  backHome() {
    clearPlayerSession();
    this.setScreenAwake(false);
    wx.reLaunch({ url: "/subpackages/werewolf/index" });
  },
});


