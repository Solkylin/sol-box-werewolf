const { DIFFICULTIES, THEMES } = require("../../../utils/constants");
const { sampleWords } = require("../../../utils/wordBank");
const { loadGame, loadRecentWords, loadWordFeedback, rememberWord, saveGame } = require("../../../utils/session");
const { applyAudioSettings, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { WORD_SOURCES, getEligibleCustomWords, loadCustomWords } = require("../../../utils/customWords");
const { createRoom, isCompanionGame } = require("../../../utils/companion");

Page({
  data: {
    game: null,
    mayor: null,
    difficultyName: "",
    themeName: "",
    wordMetaText: "",
    candidates: [],
    selectedWord: "",
    ready: false,
    isEnglish: false,
    creatingRoom: false,
  },

  onLoad() {
    const game = loadGame();
    if (!game || game.phase !== "word") {
      wx.redirectTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    const settings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    setBgmMode("normal", settings);
    applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
    const mayor = game.players.find((player) => player.isMayor);
    const difficulty = DIFFICULTIES.find((item) => item.id === game.config.difficulty);
    const theme = THEMES.find((item) => item.id === game.config.theme);
    const isEnglish = getLanguage() === "en";
    const wordSource = game.config.wordSource || "builtin";
    const source = WORD_SOURCES.find((item) => item.id === wordSource) || WORD_SOURCES[0];
    const difficultyName = difficulty ? (isEnglish ? difficulty.nameEn : difficulty.name) : (isEnglish ? "Medium" : "中等");
    const themeName = theme ? (isEnglish ? theme.nameEn : theme.name) : (isEnglish ? "Mixed" : "综合混合");
    const sourceName = isEnglish ? source.nameEn : source.name;
    setNavigationTitle("选择谜底", "Choose Secret Word");
    this.setData({
      game,
      mayor,
      difficultyName,
      themeName,
      wordMetaText: wordSource === "custom"
        ? `${sourceName} · ${themeName}`
        : `${sourceName} · ${difficultyName} · ${themeName}`,
      isEnglish,
    });
  },

  showCandidates() {
    this.refreshCandidates();
    this.setData({ ready: true });
  },

  refreshCandidates() {
    const sourceMode = this.data.game.config.wordSource || "builtin";
    const candidates = sampleWords(
      this.data.game.config.difficulty,
      6,
      loadRecentWords(),
      Math.random,
      {
        theme: this.data.game.config.theme,
        feedback: loadWordFeedback(),
        sourceMode,
        language: this.data.game.config.language || "zh",
        customWords: getEligibleCustomWords(
          loadCustomWords(),
          this.data.game.config.theme,
          this.data.game.config.language || "zh",
        ),
      },
    );
    this.setData({
      candidates,
      selectedWord: "",
    });
    if (!candidates.length) {
      wx.showToast({ title: this.data.isEnglish ? "No matching custom words" : "当前主题没有可用的自建词", icon: "none" });
    }
  },

  selectWord(event) {
    this.setData({ selectedWord: event.currentTarget.dataset.word });
  },

  async confirmWord() {
    const word = this.data.selectedWord;
    if (!word) {
      wx.showToast({ title: this.data.isEnglish ? "Choose a secret word first" : "请先选择一个谜底", icon: "none" });
      return;
    }
    const game = this.data.game;
    game.selectedWord = word;
    rememberWord(word);
    if (!isCompanionGame(game)) {
      game.phase = "night";
      game.nightStep = 0;
      saveGame(game);
      wx.redirectTo({ url: "/subpackages/werewolf/night/index" });
      return;
    }
    if (this.data.creatingRoom) return;
    this.setData({ creatingRoom: true });
    wx.showLoading({ title: this.data.isEnglish ? "Creating room" : "正在创建房间", mask: true });
    try {
      const state = await createRoom(game);
      game.roomCode = state.roomCode;
      game.roomRevision = Number(state.revision) || 0;
      game.roomClockOffsetMs = Number.isFinite(Number(state.serverNow)) ? Number(state.serverNow) - Date.now() : 0;
      game.qrFileId = state.qrFileId || "";
      game.questionTrackingEnabled = Boolean(state.questionTrackingEnabled);
      game.phase = "onlineLobby";
      saveGame(game);
      wx.redirectTo({ url: `/subpackages/werewolf/online-host/index?room=${state.roomCode}` });
    } catch (error) {
      game.phase = "word";
      saveGame(game);
      wx.showModal({ title: this.data.isEnglish ? "Room creation failed" : "创建房间失败", content: error.message, showCancel: false });
    } finally {
      wx.hideLoading();
      this.setData({ creatingRoom: false });
    }
  },
});


