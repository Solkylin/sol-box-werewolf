const { ANSWERS } = require("../../../utils/constants");
const { loadGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, playAnswerVoice, playEasterEgg, playVoice, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { getRoomState, isCompanionGame, rejectQuestion, selectQuestion, syncGame } = require("../../../utils/companion");

function formatTime(totalSeconds) {
  const safeSeconds = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
  const minutesValue = Math.floor(safeSeconds / 60);
  const secondsValue = safeSeconds % 60;
  const minutes = minutesValue < 10 ? `0${minutesValue}` : String(minutesValue);
  const seconds = secondsValue < 10 ? `0${secondsValue}` : String(secondsValue);
  return `${minutes}:${seconds}`;
}

function roomNow(game) {
  return Date.now() + Number(game && game.roomClockOffsetMs || 0);
}

function remainingForGame(game) {
  if (!game) return 0;
  if (game.paused) {
    const durationSec = Number(game.config && game.config.durationSec) || 0;
    return Math.max(0, Math.min(durationSec, Number(game.pauseRemainingSec) || 0));
  }
  const deadline = Number(game.deadline);
  if (!Number.isFinite(deadline)) return 0;
  return Math.max(0, Math.ceil((deadline - roomNow(game)) / 1000));
}

function isPlayExpired(game) {
  return Boolean(game && !game.paused && remainingForGame(game) <= 0);
}

function isQuestionTrackingActive(game, advancedSettings) {
  if (!isCompanionGame(game)) return false;
  // A running companion room is authoritative. Advanced settings can change
  // music immediately, but its question-log toggle only applies to the next
  // room once roles have been dealt.
  if (typeof game.questionTrackingEnabled === "boolean") return game.questionTrackingEnabled;
  return Boolean(advancedSettings && advancedSettings.questionTrackingEnabled);
}

function liveAdvancedSettings(fallback = {}) {
  return normalizeAdvancedSettings({ ...fallback, ...loadAdvancedSettings() });
}

function pendingQuestionsFromState(state) {
  if (Array.isArray(state && state.pendingQuestions)) return state.pendingQuestions;
  const log = Array.isArray(state && state.questionLog) ? state.questionLog : [];
  return log.filter((question) => (!question.status || question.status === "pending") && !question.answerId);
}

function questionQueueUpdate(page, state) {
  const pendingQuestions = pendingQuestionsFromState(state);
  const currentQuestion = (state && (state.activeQuestion || state.pendingQuestion))
    || pendingQuestions[0]
    || null;
  let selectedQuestionId = String(page.hostSelectedQuestionId || "");
  if (!pendingQuestions.some((question) => question.id === selectedQuestionId)) selectedQuestionId = "";
  // A single caller is unambiguous. When two or more players are queued the
  // host must tap a number, which prevents an answer landing on the old head
  // of the queue simply because another question arrived between polls.
  const selectedQuestion = selectedQuestionId
    ? pendingQuestions.find((question) => question.id === selectedQuestionId) || null
    : (pendingQuestions.length === 1 ? pendingQuestions[0] : null);
  return {
    pendingQuestions,
    hasPendingQuestions: pendingQuestions.length > 0,
    hasMultiplePendingQuestions: pendingQuestions.length > 1,
    shouldScrollQuestionQueue: pendingQuestions.length > 2,
    currentQuestion,
    activeQuestion: selectedQuestion,
    selectedQuestionId: selectedQuestion ? selectedQuestion.id : "",
  };
}

function syncRoomSafely(game, patch) {
  try {
    return Promise.resolve(syncGame(game, patch)).catch((error) => {
      console.warn("Companion play sync failed", error);
      return null;
    });
  } catch (error) {
    console.warn("Companion play sync failed", error);
    return Promise.resolve(null);
  }
}

function recoverCompanionTerminalPhase(page, game, state) {
  if (!page || page.transitioning || !game || !state || !["seerHunt", "wolfHunt", "result"].includes(state.phase)) return false;
  page.transitioning = true;
  const playRemainingSec = remainingForGame(game);
  game.phase = state.phase;
  game.paused = false;
  game.roomRevision = Number.isInteger(Number(state.revision)) ? Number(state.revision) : game.roomRevision;
  if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
  if (typeof state.questionTrackingEnabled === "boolean") game.questionTrackingEnabled = state.questionTrackingEnabled;
  if (Array.isArray(state.questionStats)) game.questionStats = state.questionStats;
  delete game.undoDeadline;
  if (state.phase === "result") {
    game.outcome = state.outcome || game.outcome;
    game.voteSettlement = state.voteSettlement || game.voteSettlement || null;
    game.endedAt = roomNow(game);
    saveGame(game);
    wx.redirectTo({ url: "/subpackages/werewolf/result/index" });
    return true;
  }
  if (state.phase === "seerHunt") {
    game.huntDeadline = Number(state.deadline) || roomNow(game) + 15 * 1000;
    game.solvedAt = roomNow(game);
    game.playRemainingSec = playRemainingSec;
  } else {
    game.discussionDeadline = Number(state.deadline) || roomNow(game) + 60 * 1000;
    game.timeExpiredAt = roomNow(game);
    game.playRemainingSec = 0;
  }
  saveGame(game);

  const audioSettings = liveAdvancedSettings(page.data.advancedSettings);
  page.data.advancedSettings = audioSettings;
  setBgmMode("judgement", audioSettings);
  applyAudioSettings(audioSettings, { startBgm: audioSettings.bgmEnabled, mode: "judgement", forceResume: true });
  if (state.phase === "seerHunt") {
    if (!playEasterEgg("guessed", audioSettings)) playVoice("guessed", audioSettings);
  } else {
    playVoice("wolfHunt", audioSettings);
    if (audioSettings.easterEggEnabled) setTimeout(() => playEasterEgg("timeUp", audioSettings), 1200);
  }
  wx.redirectTo({ url: "/subpackages/werewolf/judgement/index" });
  return true;
}

Page({
  data: {
    game: null,
    answers: ANSWERS,
    remainingSec: 300,
    timeText: "05:00",
    paused: false,
    latestAnswer: null,
    advancedSettings: null,
    canUndo: false,
    undoSeconds: 0,
    isEnglish: false,
    secretWordVisible: false,
    questionTrackingEnabled: false,
    activeQuestion: null,
    currentQuestion: null,
    pendingQuestions: [],
    hasPendingQuestions: false,
    hasMultiplePendingQuestions: false,
    shouldScrollQuestionQueue: false,
    selectedQuestionId: "",
    questionActionId: "",
    visibleQuestions: [],
    answeringQuestion: false,
    undoingAnswer: false,
    pauseSyncing: false,
  },

  onLoad() {
    const game = loadGame();
    if (!game || game.phase !== "play") {
      const url = game && ["seerHunt", "wolfHunt"].includes(game.phase)
        ? "/subpackages/werewolf/judgement/index"
        : (game && game.phase === "result" ? "/subpackages/werewolf/result/index" : "/subpackages/werewolf/setup/index");
      wx.redirectTo({ url });
      return;
    }
    const remainingSec = remainingForGame(game);
    const advancedSettings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    const isEnglish = getLanguage() === "en";
    const answers = ANSWERS.map((answer) => ({ ...answer, label: isEnglish ? answer.labelEn : answer.label }));
    setNavigationTitle("猜词阶段", "Guessing Phase");
    this.spokenWarnings = new Set();
    const initialQueue = questionQueueUpdate(this, {
      pendingQuestions: game.pendingQuestions,
      questionLog: game.questionLog,
      activeQuestion: game.activeQuestion,
      pendingQuestion: game.pendingQuestion,
    });
    this.setData({
      game,
      advancedSettings,
      answers,
      isEnglish,
      paused: Boolean(game.paused),
      latestAnswer: game.recentAnswers[0] || null,
      questionTrackingEnabled: isQuestionTrackingActive(game, advancedSettings),
      ...initialQueue,
      visibleQuestions: Array.isArray(game.questionLog) ? game.questionLog.slice(-4).reverse() : [],
      remainingSec,
      timeText: formatTime(remainingSec),
    });
    syncRoomSafely(game, { phase: "play", deadline: game.deadline, paused: Boolean(game.paused), pauseRemainingSec: Number(game.pauseRemainingSec) || 0 });
    if (isCompanionGame(game) && typeof getRoomState === "function") {
      this.refreshCompanionState();
      this.questionPollTimer = setInterval(() => this.refreshCompanionState(), 1600);
    }
    applyAudioSettings(advancedSettings, { startBgm: advancedSettings.bgmEnabled });
    this.updateMusicMode(Boolean(game.paused), remainingSec);
    this.tick();
    this.timer = setInterval(() => this.tick(), 250);
  },

  onUnload() {
    if (this.timer) clearInterval(this.timer);
    if (this.secretWordTimer) clearTimeout(this.secretWordTimer);
    if (this.questionPollTimer) clearInterval(this.questionPollTimer);
  },

  async refreshCompanionState() {
    const game = this.data.game;
    if (!isCompanionGame(game) || !game.roomCode || typeof getRoomState !== "function" || this.refreshingCompanionState) return;
    this.refreshingCompanionState = true;
    try {
      const state = await getRoomState(game.roomCode);
      const incomingRevision = Number(state.revision);
      const currentRevision = Number(game.roomRevision);
      if (Number.isInteger(incomingRevision) && Number.isInteger(currentRevision) && incomingRevision < currentRevision) return;
      if (state.phase !== "play") {
        recoverCompanionTerminalPhase(this, game, state);
        return;
      }
      if (Number.isInteger(incomingRevision)) game.roomRevision = incomingRevision;
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      game.deadline = Number(state.deadline) || game.deadline;
      game.paused = Boolean(state.paused);
      if (state.paused) game.pauseRemainingSec = Number(state.pauseRemainingSec) || 0;
      else delete game.pauseRemainingSec;
      game.questionTrackingEnabled = Boolean(state.questionTrackingEnabled);
      game.questionLog = Array.isArray(state.questionLog) ? state.questionLog : [];
      game.pendingQuestion = state.pendingQuestion || null;
      game.pendingQuestions = pendingQuestionsFromState(state);
      game.activeQuestion = state.activeQuestion || game.pendingQuestion || null;
      if (Object.prototype.hasOwnProperty.call(state, "latestAnswer")) game.latestAnswer = state.latestAnswer;
      saveGame(game);
      const queueUpdate = questionQueueUpdate(this, state);
      this.setData({
        game,
        paused: game.paused,
        deadline: game.deadline,
        questionTrackingEnabled: game.questionTrackingEnabled,
        ...queueUpdate,
        visibleQuestions: game.questionLog.slice(-4).reverse(),
        latestAnswer: Object.prototype.hasOwnProperty.call(state, "latestAnswer") ? state.latestAnswer : this.data.latestAnswer,
      });
    } catch (error) {
      console.warn("Companion question state refresh failed", error);
    } finally {
      this.refreshingCompanionState = false;
    }
  },

  toggleSecretWord() {
    if (this.secretWordTimer) {
      clearTimeout(this.secretWordTimer);
      this.secretWordTimer = null;
    }
    if (this.data.secretWordVisible) {
      this.setData({ secretWordVisible: false });
      return;
    }
    this.setData({ secretWordVisible: true });
    this.secretWordTimer = setTimeout(() => {
      this.secretWordTimer = null;
      this.setData({ secretWordVisible: false });
    }, 4000);
  },

  tick() {
    const game = this.data.game;
    if (!game) return;
    this.updateUndoState();
    if (game.paused) return;
    const remainingSec = remainingForGame(game);
    this.setData({ remainingSec, timeText: formatTime(remainingSec) });
    this.updateMusicMode(false, remainingSec);
    this.announceTimeWarning(remainingSec);
    if (remainingSec === 0) this.startWolfHunt();
  },

  announceTimeWarning(remainingSec) {
    const warningKeys = { 60: "time60", 30: "time30", 10: "time10" };
    const voiceKey = warningKeys[remainingSec];
    if (!voiceKey || this.spokenWarnings.has(remainingSec)) return;
    this.spokenWarnings.add(remainingSec);
    playVoice(voiceKey, this.data.advancedSettings);
  },

  async answerQuestion(event) {
    const game = this.data.game;
    const displayedExpired = Number(this.data.remainingSec) <= 0;
    if (this.data.paused || this.data.pauseSyncing || this.transitioning || displayedExpired || isPlayExpired(game)) {
      if (!this.data.paused && isPlayExpired(game)) this.tick();
      return;
    }
    if (this.data.questionTrackingEnabled && !this.data.activeQuestion) {
      wx.showToast({ title: this.data.isEnglish ? "Wait for a numbered question" : "请等待客机提交带编号的问题", icon: "none" });
      return;
    }
    if (this.data.answeringQuestion) return;
    const answer = this.data.answers.find((item) => item.id === event.currentTarget.dataset.id);
    if (!answer) return;
    const now = Date.now();
    this.answerSequence = (this.answerSequence || 0) + 1;
    const activeQuestion = this.data.activeQuestion;
    const previousRecentAnswers = Array.isArray(game.recentAnswers) ? game.recentAnswers.slice() : [];
    const previousAnswerHistory = Array.isArray(game.answerHistory) ? game.answerHistory.slice() : [];
    const previousUndoDeadline = game.undoDeadline;
    const entry = {
      ...answer,
      answerId: answer.id,
      entryId: `answer-${now}-${this.answerSequence}`,
      at: now,
      ...(activeQuestion ? {
        questionId: activeQuestion.id,
        questionNumber: activeQuestion.number,
        questionerId: activeQuestion.playerId,
        questionerSeat: activeQuestion.seat,
        questionerName: activeQuestion.name,
        questionText: activeQuestion.text,
      } : {}),
    };
    game.recentAnswers.unshift(entry);
    game.recentAnswers = game.recentAnswers.slice(0, 8);
    game.answerHistory = game.answerHistory || [];
    game.answerHistory.push(entry);
    game.undoDeadline = Date.now() + 3000;
    saveGame(game);
    const companionAnswer = isCompanionGame(game);
    this.setData({ game, latestAnswer: entry, canUndo: true, undoSeconds: 3, answeringQuestion: companionAnswer });
    playAnswerVoice(answer.id, this.data.advancedSettings);
    if (this.data.advancedSettings.hapticsEnabled) wx.vibrateShort({ type: "light" });
    const state = await syncRoomSafely(game, { phase: "play", deadline: game.deadline, latestAnswer: entry });
    if (state) {
      this.hostSelectedQuestionId = "";
      this.applyCompanionAnswerState(state);
    } else if (companionAnswer) {
      game.recentAnswers = previousRecentAnswers;
      game.answerHistory = previousAnswerHistory;
      if (previousUndoDeadline) game.undoDeadline = previousUndoDeadline;
      else delete game.undoDeadline;
      const previousDeadlineValue = Number(previousUndoDeadline);
      const undoSeconds = Number.isFinite(previousDeadlineValue)
        ? Math.max(0, Math.ceil((previousDeadlineValue - Date.now()) / 1000))
        : 0;
      saveGame(game);
      this.setData({ game, latestAnswer: game.recentAnswers[0] || null, canUndo: undoSeconds > 0, undoSeconds });
      wx.showToast({ title: this.data.isEnglish ? "Answer sync failed. Try again." : "回答同步失败，请重试", icon: "none" });
    }
    if (companionAnswer) this.setData({ answeringQuestion: false });
  },

  updateUndoState() {
    const deadline = Number(this.data.game && this.data.game.undoDeadline) || 0;
    const undoSeconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    const canUndo = undoSeconds > 0;
    if (canUndo !== this.data.canUndo || undoSeconds !== this.data.undoSeconds) {
      this.setData({ canUndo, undoSeconds });
    }
  },

  async undoLastAnswer() {
    if (this.data.pauseSyncing || this.data.answeringQuestion || this.data.undoingAnswer || !this.data.canUndo || Date.now() >= Number(this.data.game && this.data.game.undoDeadline)) {
      this.updateUndoState();
      return;
    }
    const game = this.data.game;
    const latest = game.recentAnswers[0];
    if (!latest) return;
    const previousRecentAnswers = game.recentAnswers.slice();
    const previousAnswerHistory = (game.answerHistory || []).slice();
    const previousUndoDeadline = game.undoDeadline;
    const companionAnswer = isCompanionGame(game);
    game.recentAnswers = game.recentAnswers.slice(1);
    game.answerHistory = (game.answerHistory || []).slice(0, -1);
    delete game.undoDeadline;
    saveGame(game);
    if (companionAnswer) this.setData({ undoingAnswer: true });
    const state = await syncRoomSafely(game, {
      phase: "play",
      deadline: game.deadline,
      latestAnswer: game.recentAnswers[0] || undefined,
      clearLatestAnswer: !game.recentAnswers[0],
      undoLatestAnswer: true,
    });
    if (state) {
      this.applyCompanionAnswerState(state);
    } else if (companionAnswer) {
      game.recentAnswers = previousRecentAnswers;
      game.answerHistory = previousAnswerHistory;
      game.undoDeadline = previousUndoDeadline;
      saveGame(game);
      const restoredDeadline = Number(previousUndoDeadline);
      const undoSeconds = Number.isFinite(restoredDeadline)
        ? Math.max(0, Math.ceil((restoredDeadline - Date.now()) / 1000))
        : 0;
      this.setData({ game, latestAnswer: latest, canUndo: undoSeconds > 0, undoSeconds });
      wx.showToast({ title: this.data.isEnglish ? "Undo sync failed. Try again." : "撤销同步失败，请重试", icon: "none" });
      this.setData({ undoingAnswer: false });
      return;
    }
    this.setData({
      game,
      latestAnswer: game.recentAnswers[0] || null,
      canUndo: false,
      undoSeconds: 0,
    });
    if (companionAnswer) this.setData({ undoingAnswer: false });
    wx.showToast({ title: this.data.isEnglish ? `Undid “${latest.label}”` : `已撤销“${latest.label}”`, icon: "none" });
  },

  applyCompanionAnswerState(state) {
    const game = this.data.game;
    if (!game || !state || Number(state.revision) < Number(game.roomRevision || 0)) return;
    if (Number.isInteger(Number(state.revision))) game.roomRevision = Number(state.revision);
    if (typeof state.questionTrackingEnabled === "boolean") game.questionTrackingEnabled = state.questionTrackingEnabled;
    game.questionLog = Array.isArray(state.questionLog) ? state.questionLog : game.questionLog || [];
    game.pendingQuestion = state.pendingQuestion || null;
    game.pendingQuestions = pendingQuestionsFromState(state);
    game.activeQuestion = state.activeQuestion || game.pendingQuestion || null;
    if (Object.prototype.hasOwnProperty.call(state, "latestAnswer")) game.latestAnswer = state.latestAnswer;
    if (state.latestAnswer && Array.isArray(game.recentAnswers)) {
      const index = state.latestAnswer.entryId
        ? game.recentAnswers.findIndex((entry) => entry.entryId === state.latestAnswer.entryId)
        : -1;
      if (index >= 0) game.recentAnswers[index] = { ...game.recentAnswers[index], ...state.latestAnswer, answerId: state.latestAnswer.id };
    }
    saveGame(game);
    const queueUpdate = questionQueueUpdate(this, state);
    this.setData({
      game,
      ...queueUpdate,
      visibleQuestions: game.questionLog.slice(-4).reverse(),
      latestAnswer: Object.prototype.hasOwnProperty.call(state, "latestAnswer") ? state.latestAnswer : this.data.latestAnswer,
      questionTrackingEnabled: isQuestionTrackingActive(game, this.data.advancedSettings),
    });
  },

  async selectQueuedQuestion(event) {
    const questionId = String(event.currentTarget.dataset.id || "");
    const game = this.data.game;
    if (!questionId || !game || this.data.questionActionId || this.data.answeringQuestion || this.data.pauseSyncing) return;
    const question = this.data.pendingQuestions.find((item) => item.id === questionId);
    if (!question) return;
    this.setData({ questionActionId: questionId });
    try {
      const state = await selectQuestion(game.roomCode, questionId);
      this.hostSelectedQuestionId = questionId;
      this.applyCompanionAnswerState(state);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ questionActionId: "" });
    }
  },

  rejectQueuedQuestion(event) {
    const questionId = String(event.currentTarget.dataset.id || "");
    const question = this.data.pendingQuestions.find((item) => item.id === questionId);
    if (!question || this.data.questionActionId || this.data.answeringQuestion) return;
    wx.showModal({
      title: this.data.isEnglish ? `Return question #${question.number}?` : `打回问题 #${question.number}？`,
      content: this.data.isEnglish ? "It will stay in the record as returned and cannot be answered." : "该编号会保留为“已打回”，之后不能再回答。",
      confirmText: this.data.isEnglish ? "Return" : "打回",
      confirmColor: "#ee3f63",
      success: ({ confirm }) => {
        if (confirm) this.performRejectQuestion(questionId);
      },
    });
  },

  async performRejectQuestion(questionId) {
    const game = this.data.game;
    if (!game || this.data.questionActionId) return;
    this.setData({ questionActionId: questionId });
    try {
      const state = await rejectQuestion(game.roomCode, questionId);
      if (this.hostSelectedQuestionId === questionId) this.hostSelectedQuestionId = "";
      this.applyCompanionAnswerState(state);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ questionActionId: "" });
    }
  },

  updateMusicMode(_paused, remainingSec) {
    const mode = remainingSec <= 60 ? "finalMinute" : "normal";
    const modeChanged = this.musicMode !== mode;
    const now = Date.now();
    if (!modeChanged && now - Number(this.lastAudioEnsureAt || 0) < 1000) return;
    this.musicMode = mode;
    this.lastAudioEnsureAt = now;
    // The corner toggle persists music independently from this page's initial
    // game snapshot. Always use the live preference so the timer health check
    // cannot revive music that the user has just switched off.
    const settings = liveAdvancedSettings(this.data.advancedSettings);
    this.data.advancedSettings = settings;
    if (modeChanged) setBgmMode(mode, settings);
    applyAudioSettings(settings, { startBgm: settings.bgmEnabled, mode });
  },

  async togglePause() {
    const game = this.data.game;
    if (!game || this.transitioning || this.pauseSyncing || this.data.answeringQuestion || this.data.undoingAnswer) return;
    if (!game.paused && isPlayExpired(game)) {
      this.tick();
      return;
    }
    const wasPaused = Boolean(game.paused);
    const nextPauseRemainingSec = wasPaused ? 0 : remainingForGame(game);
    const nextDeadline = wasPaused
      ? roomNow(game) + Math.max(0, Number(game.pauseRemainingSec) || 0) * 1000
      : Number(game.deadline) || 0;

    if (!isCompanionGame(game)) {
      game.paused = !wasPaused;
      if (game.paused) {
        game.pauseRemainingSec = nextPauseRemainingSec;
      } else {
        game.deadline = nextDeadline;
        delete game.pauseRemainingSec;
      }
      saveGame(game);
      this.setData({ game, paused: game.paused });
      this.updateMusicMode(game.paused, game.paused ? game.pauseRemainingSec : this.data.remainingSec);
      if (!game.paused) this.tick();
      return;
    }

    // Do not optimistically pause a companion room. Questions are validated
    // server-side, so keeping the host UI on the confirmed state prevents a
    // failed write from leaving host and player screens in different phases.
    this.pauseSyncing = true;
    this.setData({ pauseSyncing: true });
    const state = await syncRoomSafely(game, {
      phase: "play",
      deadline: nextDeadline,
      paused: !wasPaused,
      pauseRemainingSec: nextPauseRemainingSec,
    });
    this.pauseSyncing = false;
    if (!state || state.phase !== "play") {
      this.setData({ pauseSyncing: false });
      wx.showToast({ title: this.data.isEnglish ? "Pause sync failed. Try again." : "暂停同步失败，请重试", icon: "none" });
      return;
    }
    // syncGame has already written the server-owned deadline, remaining time
    // and pause flag onto this game object through applyRoomRevision.
    const remainingSec = remainingForGame(game);
    this.setData({
      game,
      paused: Boolean(game.paused),
      remainingSec,
      timeText: formatTime(remainingSec),
      pauseSyncing: false,
    });
    this.updateMusicMode(game.paused, remainingSec);
    if (!game.paused) this.tick();
  },

  confirmSolved() {
    const game = this.data.game;
    const displayedExpired = Number(this.data.remainingSec) <= 0;
    if (!game || this.data.paused || this.data.pauseSyncing || this.transitioning || displayedExpired || isPlayExpired(game)) {
      if (game && !this.data.paused && isPlayExpired(game)) this.tick();
      return;
    }
    wx.showModal({
      title: this.data.isEnglish ? "Confirm the word was guessed?" : "确认猜中谜底？",
      content: this.data.isEnglish ? "A player must clearly say the complete secret word and receive the Mayor's confirmation." : "必须有人明确问出完整谜底，并得到村长确认。",
      confirmText: this.data.isEnglish ? "Confirm" : "确认猜中",
      success: async (result) => {
        if (!result.confirm || this.transitioning) return;
        this.transitioning = true;
        const game = this.data.game;
        const remainingSec = remainingForGame(game);
        if (!game || game.paused || Number(this.data.remainingSec) <= 0 || remainingSec <= 0) {
          this.transitioning = false;
          if (game && !game.paused && remainingSec <= 0) this.tick();
          return;
        }
        if (isCompanionGame(game)) {
          const state = await syncRoomSafely(game, { phase: "seerHunt" });
          if (!state || state.phase !== "seerHunt") {
            this.transitioning = false;
            wx.showToast({ title: this.data.isEnglish ? "Could not start judgement. Try again." : "未能同步进入指认，请重试", icon: "none" });
            return;
          }
        }
        game.phase = "seerHunt";
        game.paused = false;
        game.solvedAt = roomNow(game);
        game.playRemainingSec = remainingSec;
        delete game.undoDeadline;
        saveGame(game);
        // Switch to the judgement soundtrack before the transient guessed
        // cue starts; the next page then inherits an already-requested B track.
        const audioSettings = liveAdvancedSettings(this.data.advancedSettings);
        this.data.advancedSettings = audioSettings;
        setBgmMode("judgement", audioSettings);
        applyAudioSettings(audioSettings, { startBgm: audioSettings.bgmEnabled, mode: "judgement", forceResume: true });
        if (!playEasterEgg("guessed", audioSettings)) {
          playVoice("guessed", audioSettings);
        }
        wx.redirectTo({ url: "/subpackages/werewolf/judgement/index" });
      },
    });
  },

  async startWolfHunt(force = false) {
    if (this.transitioning || Date.now() - Number(this.lastTransitionAttemptAt || 0) < 1500) return;
    this.lastTransitionAttemptAt = Date.now();
    this.transitioning = true;
    const game = this.data.game;
    const proposedDeadline = roomNow(game) + 60 * 1000;
    if (isCompanionGame(game)) {
      const state = await syncRoomSafely(game, { phase: "wolfHunt", deadline: proposedDeadline, force: Boolean(force), forceReason: force ? "hostSkip" : undefined });
      if (!state || state.phase !== "wolfHunt") {
        this.transitioning = false;
        wx.showToast({ title: this.data.isEnglish ? "Could not start judgement. Retrying..." : "未能同步进入指认，正在重试", icon: "none" });
        return;
      }
    } else {
      game.discussionDeadline = proposedDeadline;
    }
    game.phase = "wolfHunt";
    game.paused = false;
    game.timeExpiredAt = roomNow(game);
    game.playRemainingSec = 0;
    delete game.undoDeadline;
    saveGame(game);
    const audioSettings = liveAdvancedSettings(this.data.advancedSettings);
    this.data.advancedSettings = audioSettings;
    setBgmMode("judgement", audioSettings);
    applyAudioSettings(audioSettings, { startBgm: audioSettings.bgmEnabled, mode: "judgement", forceResume: true });
    playVoice("wolfHunt", audioSettings);
    if (audioSettings.easterEggEnabled) {
      setTimeout(() => playEasterEgg("timeUp", audioSettings), 1200);
    }
    wx.redirectTo({ url: "/subpackages/werewolf/judgement/index" });
  },

  skipGuessing() {
    const game = this.data.game;
    if (!game || this.transitioning || this.data.pauseSyncing) return;
    this.startWolfHunt(true);
  },
});


