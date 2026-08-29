const { ROLE_META } = require("../../../utils/constants");
const { createGame } = require("../../../utils/gameEngine");
const { clearGame, loadGame, rateWord, saveGame } = require("../../../utils/session");
const { applyAudioSettings, playEasterEgg, setBgmMode, stopAllAudio } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { closeRoom, isCompanionGame, syncGame } = require("../../../utils/companion");

const REASON_TEXT = {
  zh: { seerFound: "狼人准确找出了先知", seerSafe: "先知成功隐藏了身份", wolfFound: "大家成功指认了狼人", wolfEscaped: "狼人成功隐藏到了最后" },
  en: { seerFound: "The Werewolves identified the Seer", seerSafe: "The Seer kept their identity hidden", wolfFound: "The group correctly identified a Werewolf", wolfEscaped: "The Werewolves stayed hidden to the end" },
};

const RATING_OPTIONS = [
  { id: "tooEasy", label: "太简单", labelEn: "Too Easy", icon: "↓" },
  { id: "good", label: "正合适", labelEn: "Just Right", icon: "✓" },
  { id: "tooHard", label: "太难", labelEn: "Too Hard", icon: "↑" },
  { id: "ambiguous", label: "有歧义", labelEn: "Ambiguous", icon: "!" },
];

const AWARD_TYPES = [
  { id: "bestGuide", label: "最佳引导", labelEn: "Best Guide", icon: "✦" },
  { id: "bestMisdirect", label: "最会带偏", labelEn: "Best Misdirect", icon: "↝" },
  { id: "soulMayor", label: "灵魂村长", labelEn: "Star Mayor", icon: "♛" },
];

function formatDuration(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${rest < 10 ? `0${rest}` : rest}`;
}

function buildReview(game, english) {
  const history = game.answerHistory || game.recentAnswers || [];
  const counts = history.reduce((result, item) => {
    const answerId = item.answerId || item.id;
    result[answerId] = Number(result[answerId] || 0) + 1;
    return result;
  }, {});
  const remaining = Math.max(0, Number(game.playRemainingSec) || 0);
  const used = Math.max(0, game.config.durationSec - remaining);
  let funTitle = game.outcome.winner === "werewolves" ? (english ? "Master of Misdirection" : "迷雾制造机") : (english ? "Clue Loop Closed" : "线索闭环");
  if (remaining >= 120) funTitle = english ? "Lightning Solve" : "闪电破案局";
  else if (history.length >= 15) funTitle = english ? "Twenty Questions" : "十万个为什么";
  else if ((counts.no || 0) >= Math.max(4, (counts.yes || 0) * 2)) funTitle = english ? "The Great Wall of No" : "否定三连现场";
  return {
    funTitle,
    stats: [
      { label: english ? "Answers" : "有效回答", value: String(history.length) },
      { label: english ? "Time used" : "猜词用时", value: formatDuration(used) },
      { label: english ? "Yes / No" : "对 / 错", value: `${counts.yes || 0} / ${counts.no || 0}` },
      { label: english ? "Close / Far" : "接近 / 很远", value: `${counts.close || 0} / ${counts.far || 0}` },
    ],
  };
}

function buildPlayers(game, english, awards = {}) {
  return game.players.map((player) => ({
    ...player,
    roleName: english ? ROLE_META[player.role].nameEn : ROLE_META[player.role].name,
    roleIcon: ROLE_META[player.role].icon,
    roleColor: ROLE_META[player.role].color,
    awardBadges: AWARD_TYPES
      .filter((award) => awards[award.id] === player.id)
      .map((award) => ({
        id: award.id,
        icon: award.icon,
        label: english ? award.labelEn : award.label,
      })),
  }));
}

function voteCountForSettlement(settlement, field) {
  return settlement && Array.isArray(settlement[field]) ? settlement[field].length : 0;
}

Page({
  data: {
    game: null,
    villageWins: false,
    winnerTitle: "",
    reasonText: "",
    targetName: "",
    players: [],
    stats: [],
    funTitle: "",
    ratingOptions: RATING_OPTIONS,
    wordRating: "",
    awardTypes: AWARD_TYPES,
    activeAward: "bestGuide",
    activeAwardLabel: "最佳引导",
    activeAwardPlayerId: "",
    pendingAwardPlayerId: "",
    awards: {},
    voteSettlement: null,
    voteSubmittedCount: 0,
    voteAbstentionCount: 0,
    voteHistory: [],
    isEnglish: false,
  },

  onLoad() {
    const game = loadGame();
    if (!game || game.phase !== "result" || !game.outcome) {
      wx.redirectTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    const target = game.players.find((player) => player.id === game.outcome.targetId);
    const isEnglish = getLanguage() === "en";
    const review = buildReview(game, isEnglish);
    setNavigationTitle("游戏结果", "Game Result");
    const advancedSettings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    game.config.advancedSettings = advancedSettings;
    setBgmMode("normal", advancedSettings);
    applyAudioSettings(advancedSettings, { startBgm: advancedSettings.bgmEnabled });
    const awards = game.awards || {};
    const localizedAwards = AWARD_TYPES.map((item) => ({ ...item, label: isEnglish ? item.labelEn : item.label }));
    const activeAwardPlayerId = awards.bestGuide || "";
    const players = buildPlayers(game, isEnglish, awards);
    this.setData({
      game,
      villageWins: game.outcome.winner === "village",
      winnerTitle: game.outcome.winner === "village" ? (isEnglish ? "Village Team Wins" : "好人阵营获胜") : (isEnglish ? "Werewolf Team Wins" : "狼人阵营获胜"),
      reasonText: REASON_TEXT[isEnglish ? "en" : "zh"][game.outcome.reason] || (isEnglish ? "The game is over" : "本局游戏已经结束"),
      targetName: target ? target.name : "",
      players,
      stats: review.stats,
      funTitle: review.funTitle,
      wordRating: game.wordRating || "",
      awards,
      voteSettlement: game.voteSettlement || null,
      voteSubmittedCount: voteCountForSettlement(game.voteSettlement, "submittedVoterIds"),
      voteAbstentionCount: voteCountForSettlement(game.voteSettlement, "abstainedVoterIds"),
      voteHistory: Array.isArray(game.voteHistory) ? game.voteHistory : [],
      activeAwardLabel: localizedAwards[0].label,
      activeAwardPlayerId,
      pendingAwardPlayerId: activeAwardPlayerId,
      ratingOptions: RATING_OPTIONS.map((item) => ({ ...item, label: isEnglish ? item.labelEn : item.label })),
      awardTypes: localizedAwards,
      isEnglish,
    });
    if (!game.resultSoundPlayed) {
      game.resultSoundPlayed = true;
      saveGame(game);
      playEasterEgg(game.outcome.winner === "village" ? "villageWin" : "wolvesWin", advancedSettings);
    }
    syncGame(game, { phase: "result", deadline: 0, outcome: game.outcome });
  },

  rateCurrentWord(event) {
    if (this.data.wordRating) {
      wx.showToast({ title: this.data.isEnglish ? "This word has already been rated" : "本局已经评价过该词", icon: "none" });
      return;
    }
    const rating = event.currentTarget.dataset.id;
    rateWord(this.data.game.selectedWord, rating);
    const game = this.data.game;
    game.wordRating = rating;
    saveGame(game);
    this.setData({ game, wordRating: rating });
    wx.showToast({ title: this.data.isEnglish ? "Saved for future word selection" : "已用于优化后续抽词", icon: "none" });
  },

  selectAwardType(event) {
    const activeAward = event.currentTarget.dataset.id;
    const award = this.data.awardTypes.find((item) => item.id === activeAward);
    const activeAwardPlayerId = this.data.awards[activeAward] || "";
    this.setData({
      activeAward,
      activeAwardLabel: award ? award.label : "",
      activeAwardPlayerId,
      pendingAwardPlayerId: activeAwardPlayerId,
    });
  },

  voteAward(event) {
    this.setData({ pendingAwardPlayerId: event.currentTarget.dataset.id });
  },

  confirmAwardVote() {
    const playerId = this.data.pendingAwardPlayerId;
    if (!playerId) {
      wx.showToast({ title: this.data.isEnglish ? "Choose a player first" : "请先选择一位玩家", icon: "none" });
      return;
    }
    const game = this.data.game;
    game.awards = { ...(game.awards || {}), [this.data.activeAward]: playerId };
    saveGame(game);
    this.setData({
      game,
      awards: game.awards,
      activeAwardPlayerId: playerId,
      players: buildPlayers(game, this.data.isEnglish, game.awards),
    });
    wx.showToast({ title: this.data.isEnglish ? "Award confirmed" : "称号已确认", icon: "success" });
  },

  async rematch() {
    if (isCompanionGame(this.data.game)) {
      try {
        await closeRoom(this.data.game.roomCode, this.data.game.roomRevision);
      } catch (error) {
        console.warn("关闭上一局房间失败", error);
        wx.showToast({ title: this.data.isEnglish ? "The previous room is still open. Try again." : "上一局房间尚未关闭，请重试", icon: "none" });
        return;
      }
    }
    const nextGame = createGame(this.data.game.config);
    if (isCompanionGame(this.data.game)) {
      nextGame.mode = "companion";
      nextGame.phase = "word";
    }
    saveGame(nextGame);
    wx.redirectTo({ url: isCompanionGame(nextGame) ? "/subpackages/werewolf/word/index" : "/subpackages/werewolf/reveal/index" });
  },

  async backHome() {
    if (isCompanionGame(this.data.game)) {
      try {
        await closeRoom(this.data.game.roomCode, this.data.game.roomRevision);
      } catch (error) {
        console.warn("关闭多人房间失败", error);
        wx.showToast({ title: this.data.isEnglish ? "The room is still open. Try again." : "房间尚未关闭，请重试", icon: "none" });
        return;
      }
    }
    clearGame();
    stopAllAudio();
    wx.setKeepScreenOn({ keepScreenOn: false });
    wx.reLaunch({ url: "/subpackages/werewolf/index" });
  },
});


