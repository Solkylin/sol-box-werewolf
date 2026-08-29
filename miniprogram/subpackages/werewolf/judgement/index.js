const { ANSWERS, ROLE } = require("../../../utils/constants");
const { resolveSeerHunt, resolveWolfHunt } = require("../../../utils/gameEngine");
const { loadGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, playVoice, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { finalizeVote, getRoomState, isCompanionGame, submitVote, syncGame } = require("../../../utils/companion");

function formatTime(totalSeconds) {
  const safeSeconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes < 10 ? `0${minutes}` : minutes}:${seconds < 10 ? `0${seconds}` : seconds}`;
}

function roomNow(game) {
  return Date.now() + Number(game && game.roomClockOffsetMs || 0);
}

function syncRoomSafely(game, patch) {
  try {
    return Promise.resolve(syncGame(game, patch)).catch((error) => {
      console.warn("Companion judgement sync failed", error);
      return null;
    });
  } catch (error) {
    console.warn("Companion judgement sync failed", error);
    return Promise.resolve(null);
  }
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

function abstentionCountForSettlement(settlement) {
  return settlement && Array.isArray(settlement.abstainedVoterIds)
    ? settlement.abstainedVoterIds.length
    : 0;
}

Page({
  data: {
    game: null,
    mode: "",
    title: "",
    subtitle: "",
    candidates: [],
    wolves: [],
    selectedId: "",
    remainingSec: 0,
    timeText: "00:00",
    discussionDone: false,
    advancedSettings: null,
    isEnglish: false,
    companionMode: false,
    voteTotal: 0,
    voteExpected: 0,
    leadingId: "",
    voteSyncText: "",
    questionTrackingEnabled: false,
    questionStatsByPlayer: {},
    selectedQuestionStat: null,
    voteSettlement: null,
    voteAbstentionCount: 0,
    finalizingVote: false,
    voteRound: 1,
    revoteCandidateIds: [],
    voteHistory: [],
    revoteRequired: false,
  },

  onLoad() {
    const game = loadGame();
    if (!game || !["seerHunt", "wolfHunt"].includes(game.phase)) {
      wx.redirectTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    const isSeerHunt = game.phase === "seerHunt";
    if (isSeerHunt && !game.huntDeadline) game.huntDeadline = roomNow(game) + 15 * 1000;
    if (!isSeerHunt && !game.discussionDeadline) game.discussionDeadline = roomNow(game) + 60 * 1000;
    saveGame(game);
    const advancedSettings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    const isEnglish = getLanguage() === "en";
    setBgmMode("judgement", advancedSettings);
    applyAudioSettings(advancedSettings, { startBgm: advancedSettings.bgmEnabled, mode: "judgement", forceResume: true });
    setNavigationTitle("阵营指认", "Final Judgement");
    this.spokenWarnings = new Set();

    const companionMode = isCompanionGame(game);
    this.setData({
      game,
      advancedSettings,
      mode: game.phase,
      title: isSeerHunt ? (isEnglish ? "Werewolves Strike" : "狼人刀人环节") : (isEnglish ? "Find a Werewolf" : "找出狼人"),
      subtitle: isSeerHunt ? (isEnglish ? "The Werewolves must identify the Seer in time." : "狼人阵营在时间内指认先知") : (isEnglish ? "Discuss, then jointly identify one Werewolf." : "所有玩家讨论后，共同指认一名狼人"),
      isEnglish,
      candidates: (isSeerHunt
        ? game.players.filter((player) => player.role !== ROLE.WEREWOLF)
        : game.players).filter((player) => !Array.isArray(game.revoteCandidateIds)
          || !game.revoteCandidateIds.length
          || game.revoteCandidateIds.includes(player.id)),
      voteRound: Number(game.voteRound) || 1,
      revoteCandidateIds: Array.isArray(game.revoteCandidateIds) ? game.revoteCandidateIds : [],
      voteHistory: Array.isArray(game.voteHistory) ? game.voteHistory : [],
      revoteRequired: Boolean(game.revoteRequired),
      discussionDone: !isSeerHunt && Number(game.voteRound) > 1,
      wolves: game.players.filter((player) => player.role === ROLE.WEREWOLF),
      companionMode,
      questionTrackingEnabled: Boolean(companionMode && (typeof game.questionTrackingEnabled === "boolean"
        ? game.questionTrackingEnabled
        : advancedSettings.questionTrackingEnabled)),
    });
    syncRoomSafely(game, {
      phase: game.phase,
      deadline: isSeerHunt ? game.huntDeadline : game.discussionDeadline,
    });
    if (companionMode) {
      this.refreshCompanionVotes();
      this.voteTimer = setInterval(() => this.refreshCompanionVotes(), 1600);
    }
    this.tick();
    this.timer = setInterval(() => this.tick(), 250);
  },

  onUnload() {
    if (this.timer) clearInterval(this.timer);
    if (this.voteTimer) clearInterval(this.voteTimer);
  },

  async refreshCompanionVotes() {
    if (this.voteRefreshing || !this.data.game || !this.data.game.roomCode) return;
    this.voteRefreshing = true;
    try {
      const state = await getRoomState(this.data.game.roomCode);
      const incomingRevision = Number(state && state.revision);
      const currentRevision = Number(this.lastAppliedRevision);
      if (Number.isInteger(incomingRevision) && Number.isInteger(currentRevision) && incomingRevision < currentRevision) return;
      if (Number.isInteger(incomingRevision)) this.lastAppliedRevision = incomingRevision;
      if (state.phase === "result" && state.outcome) {
        const game = this.data.game;
        game.phase = "result";
        game.outcome = state.outcome;
        game.endedAt = roomNow(game);
        if (Number.isInteger(incomingRevision)) game.roomRevision = incomingRevision;
        game.transitionReason = String(state.transitionReason || "");
        if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
        if (Array.isArray(state.questionStats)) game.questionStats = state.questionStats;
        game.voteSettlement = state.voteSettlement || null;
        game.voteRound = Number(state.voteRound) || game.voteRound || 1;
        game.revoteCandidateIds = Array.isArray(state.revoteCandidateIds) ? state.revoteCandidateIds : [];
        game.voteHistory = Array.isArray(state.voteHistory) ? state.voteHistory : (game.voteHistory || []);
        game.revoteRequired = Boolean(state.revoteRequired);
        saveGame(game);
        this.finishing = true;
        if (this.timer) clearInterval(this.timer);
        if (this.voteTimer) clearInterval(this.voteTimer);
        wx.redirectTo({ url: "/subpackages/werewolf/result/index" });
        return state;
      }
      const summary = state.voteSummary || { total: 0, expected: 0, counts: {} };
      const counts = summary.counts || {};
      const voteRound = Number(state.voteRound) || 1;
      const revoteCandidateIds = Array.isArray(state.revoteCandidateIds) ? state.revoteCandidateIds : [];
      const voteHistory = Array.isArray(state.voteHistory) ? state.voteHistory : [];
      const revoteRequired = Boolean(state.revoteRequired);
      const game = this.data.game;
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      if (state.phase === "seerHunt") game.huntDeadline = Number(state.deadline) || game.huntDeadline;
      if (state.phase === "wolfHunt") game.discussionDeadline = Number(state.deadline) || game.discussionDeadline;
      game.voteRound = voteRound;
      game.revoteCandidateIds = revoteCandidateIds;
      game.voteHistory = voteHistory;
      game.revoteRequired = revoteRequired;
      game.voteSettlement = state.voteSettlement || null;
      game.transitionReason = String(state.transitionReason || "");
      if (this.data.mode === "wolfHunt" && state.discussionDone) this.setData({ discussionDone: true });
      saveGame(game);
      const questionStatsByPlayer = state.questionStatsByPlayer || (state.questionStats || []).reduce((result, stat) => {
        result[stat.playerId || stat.id] = stat;
        return result;
      }, {});
      const allowedCandidates = new Set((state.candidates || []).map((candidate) => candidate.id));
      const candidates = this.data.candidates
        .filter((player) => !allowedCandidates.size || allowedCandidates.has(player.id))
        .map((player) => ({
        ...player,
        voteCount: Number(counts[player.id] || 0),
        questionCount: Number(questionStatsByPlayer[player.id] && questionStatsByPlayer[player.id].questionCount || 0),
      }));
      const maxVotes = Math.max(0, ...candidates.map((player) => player.voteCount));
      const leaders = maxVotes > 0 ? candidates.filter((player) => player.voteCount === maxVotes) : [];
      this.setData({
        candidates,
        voteTotal: summary.total || 0,
        voteExpected: summary.expected || 0,
        leadingId: leaders.length === 1 ? leaders[0].id : "",
        voteSyncText: "",
        questionTrackingEnabled: Boolean(state.questionTrackingEnabled),
        questionStatsByPlayer,
        selectedQuestionStat: this.data.selectedId
          ? questionStatForDisplay(questionStatsByPlayer[this.data.selectedId], this.data.isEnglish)
          : null,
        voteSettlement: state.voteSettlement || null,
        voteAbstentionCount: abstentionCountForSettlement(state.voteSettlement),
        voteRound,
        revoteCandidateIds,
        voteHistory,
        revoteRequired,
        discussionDone: this.data.discussionDone || (this.data.mode === "wolfHunt" && voteRound > 1),
      });
      return state;
    } catch (error) {
      this.setData({ voteSyncText: this.data.isEnglish ? "Votes are reconnecting…" : "投票连接正在重试…" });
    } finally {
      this.voteRefreshing = false;
    }
  },

  tick() {
    const game = this.data.game;
    const deadline = this.data.mode === "seerHunt" ? game.huntDeadline : game.discussionDeadline;
    const remainingSec = Math.max(0, Math.ceil((deadline - roomNow(game)) / 1000));
      this.setData({ remainingSec, timeText: formatTime(remainingSec) });
    if ([30, 10].includes(remainingSec) && !this.spokenWarnings.has(remainingSec)) {
      this.spokenWarnings.add(remainingSec);
      playVoice(remainingSec === 30 ? "time30" : "time10", this.data.advancedSettings);
    }
      if (this.data.mode === "wolfHunt" && !this.data.discussionDone) {
      const ballotWindowOpen = this.data.companionMode ? remainingSec <= 60 : remainingSec === 0;
      if (ballotWindowOpen) {
        this.setData({ discussionDone: true });
        if (this.data.companionMode && !this.discussionSyncSent) {
          this.discussionSyncSent = true;
          syncRoomSafely(game, { phase: "wolfHunt", discussionDone: true }).then((state) => {
            if (!state) this.discussionSyncSent = false;
          });
        }
        if (remainingSec > 0) return;
      }
    }
    if (remainingSec !== 0) return;
    if (this.data.mode === "seerHunt") {
      const attemptedAt = roomNow(game);
      const lastAttemptedAt = Number(this.lastAutoFinishAttemptAt);
      if (Number.isFinite(lastAttemptedAt) && attemptedAt - lastAttemptedAt < 1500) return;
      this.lastAutoFinishAttemptAt = attemptedAt;
      if (this.data.companionMode) this.finalizeCompanionVote("timeout");
      else this.finish({ winner: "village", reason: "seerSafe", targetId: null });
    } else {
      const attemptedAt = roomNow(game);
      const lastAttemptedAt = Number(this.lastAutoFinishAttemptAt);
      if (Number.isFinite(lastAttemptedAt) && attemptedAt - lastAttemptedAt < 1500) return;
      this.lastAutoFinishAttemptAt = attemptedAt;
      if (this.data.companionMode) this.finalizeCompanionVote("timeout");
      else if (this.data.selectedId) this.finish({ winner: "village", reason: "wolfFound", targetId: this.data.selectedId });
      else this.finish({ winner: "werewolves", reason: "wolfEscaped", targetId: null });
    }
  },

  skipDiscussion() {
    this.setData({ discussionDone: true });
    if (this.data.companionMode && this.data.mode === "wolfHunt" && !this.discussionSyncSent) {
      this.discussionSyncSent = true;
      syncRoomSafely(this.data.game, { phase: "wolfHunt", discussionDone: true }).then((state) => {
        if (!state) this.discussionSyncSent = false;
      });
    }
  },

  async finalizeCompanionVote(reason = "host") {
    const game = this.data.game;
    if (!this.data.companionMode || !game || !game.roomCode || this.data.finalizingVote || this.finishing) return false;
    this.setData({ finalizingVote: true, voteSyncText: "" });
    try {
      if (this.hostVotePromise) await this.hostVotePromise;
      // New clients use the server-owned settlement contract. The fallback
      // keeps older test harnesses/clients functional while they update.
      if (typeof finalizeVote !== "function") {
        const fallbackOutcome = this.data.mode === "seerHunt"
          ? (this.data.selectedId ? resolveSeerHunt(game, this.data.selectedId) : { winner: "village", reason: "seerSafe", targetId: null })
          : (this.data.selectedId ? resolveWolfHunt(game, this.data.selectedId) : { winner: "werewolves", reason: "wolfEscaped", targetId: null });
        return this.finish(fallbackOutcome);
      }
      const state = await finalizeVote(game.roomCode, reason, Number.isInteger(Number(game.roomRevision)) ? game.roomRevision : undefined);
      if (!state || state.phase !== "result" || !state.outcome) throw new Error(this.data.isEnglish ? "The vote could not be settled" : "投票暂未完成结算");
      game.phase = "result";
      game.outcome = state.outcome;
      game.voteSettlement = state.voteSettlement || null;
      game.voteRound = Number(state.voteRound) || game.voteRound || 1;
      game.revoteCandidateIds = Array.isArray(state.revoteCandidateIds) ? state.revoteCandidateIds : [];
      game.voteHistory = Array.isArray(state.voteHistory) ? state.voteHistory : (game.voteHistory || []);
      game.revoteRequired = Boolean(state.revoteRequired);
      game.transitionReason = String(state.transitionReason || "");
      game.endedAt = roomNow(game);
      if (Number.isInteger(Number(state.revision))) game.roomRevision = Number(state.revision);
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      saveGame(game);
      this.finishing = true;
      wx.redirectTo({ url: "/subpackages/werewolf/result/index" });
      return true;
    } catch (error) {
      this.setData({ voteSyncText: this.data.isEnglish ? "Vote settlement failed. Try again." : "投票结算失败，请重试" });
      wx.showToast({ title: error.message || (this.data.isEnglish ? "Vote settlement failed" : "投票结算失败"), icon: "none" });
      return false;
    } finally {
      this.setData({ finalizingVote: false });
    }
  },

  finishVoteEarly() {
    if (!this.data.companionMode) {
      if (this.data.mode === "seerHunt") return this.finish(this.data.selectedId ? resolveSeerHunt(this.data.game, this.data.selectedId) : { winner: "village", reason: "seerSafe", targetId: null });
      return this.finish(this.data.selectedId ? resolveWolfHunt(this.data.game, this.data.selectedId) : { winner: "werewolves", reason: "wolfEscaped", targetId: null });
    }
    return this.finalizeCompanionVote("host");
  },

  selectPlayer(event) {
    const selectedId = event.currentTarget.dataset.id;
    this.setData({
      selectedId,
      selectedQuestionStat: questionStatForDisplay(this.data.questionStatsByPlayer[selectedId], this.data.isEnglish),
    });
    const mayor = this.data.game && this.data.game.players.find((player) => player.isMayor);
    const hostCanVote = this.data.mode === "wolfHunt" || (this.data.mode === "seerHunt" && mayor && mayor.role === ROLE.WEREWOLF);
    if (this.data.companionMode && hostCanVote) {
      this.pendingHostVoteId = selectedId;
      const votePromise = this.flushHostVote();
      this.hostVotePromise = votePromise;
      votePromise.finally(() => {
        if (this.hostVotePromise === votePromise) this.hostVotePromise = null;
      });
    }
  },

  async flushHostVote() {
    if (this.hostVoteSubmitting || !this.pendingHostVoteId) return;
    this.hostVoteSubmitting = true;
    let finalError = null;
    try {
      while (this.pendingHostVoteId) {
        const targetId = this.pendingHostVoteId;
        this.pendingHostVoteId = "";
        try {
          await submitVote(this.data.game.roomCode, targetId);
          finalError = null;
        } catch (error) {
          finalError = error;
          console.warn("村长投票同步失败", error);
        }
      }
      const latestState = await this.refreshCompanionVotes();
      if (finalError && !(latestState && latestState.phase === "result")) {
        const voteSyncText = this.data.isEnglish ? "Vote was not saved. Tap the seat again." : "投票未保存，请再次点击该号码";
        this.setData({ voteSyncText });
        wx.showToast({ title: voteSyncText, icon: "none" });
      }
    } finally {
      this.hostVoteSubmitting = false;
      if (this.pendingHostVoteId) await this.flushHostVote();
    }
  },

  useVoteLeader() {
    if (!this.data.leadingId) {
      wx.showToast({ title: this.data.isEnglish ? "No unique leading vote" : "当前最高票并列或尚未投票", icon: "none" });
      return;
    }
    this.setData({
      selectedId: this.data.leadingId,
      selectedQuestionStat: questionStatForDisplay(this.data.questionStatsByPlayer[this.data.leadingId], this.data.isEnglish),
    });
  },

  confirmSelection() {
    if (this.data.companionMode) return this.finalizeCompanionVote("host");
    if (!this.data.selectedId) {
      wx.showToast({ title: this.data.isEnglish ? "Choose a player first" : "请先选择一名玩家", icon: "none" });
      return;
    }
    const outcome = this.data.mode === "seerHunt"
      ? resolveSeerHunt(this.data.game, this.data.selectedId)
      : resolveWolfHunt(this.data.game, this.data.selectedId);
    this.finish(outcome);
  },

  async finish(outcome) {
    if (this.finishing) return;
    this.finishing = true;
    const game = this.data.game;
    if (isCompanionGame(game)) {
      const state = await syncRoomSafely(game, { phase: "result", deadline: 0, outcome });
      if (!state || state.phase !== "result") {
        this.finishing = false;
        wx.showToast({ title: this.data.isEnglish ? "Could not confirm the result. Try again." : "未能同步结算结果，请重试", icon: "none" });
        return;
      }
      outcome = state.outcome || outcome;
    }
    game.phase = "result";
    game.outcome = outcome;
    game.endedAt = roomNow(game);
    saveGame(game);
    wx.redirectTo({ url: "/subpackages/werewolf/result/index" });
  },
});


