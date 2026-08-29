const { DIFFICULTIES, THEMES } = require("../../../utils/constants");
const { createGame, recommendedWolfCount } = require("../../../utils/gameEngine");
const { clearGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, summarizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const {
  WORD_SOURCES,
  getEligibleCustomWords,
  loadCustomWords,
  loadWordSource,
  saveWordSource,
} = require("../../../utils/customWords");

function makeSeats(playerCount, english = false) {
  return Array.from({ length: playerCount }, (_, index) => ({
    index,
    label: english ? `Seat ${index + 1}` : `${index + 1}号`,
  }));
}

function formatDuration(durationSec) {
  const minutes = Math.floor(durationSec / 60);
  const seconds = durationSec % 60;
  return `${minutes}:${seconds < 10 ? `0${seconds}` : seconds}`;
}

const DURATION_PRESETS = [
  { seconds: 180, label: "3 分钟", labelEn: "3 min" },
  { seconds: 240, label: "4 分钟", labelEn: "4 min" },
  { seconds: 300, label: "5 分钟", labelEn: "5 min" },
  { seconds: 360, label: "6 分钟", labelEn: "6 min" },
];

function localizeList(items, english) {
  return items.map((item) => ({
    ...item,
    displayName: english ? item.nameEn : item.name,
    displayDescription: english ? item.descriptionEn : item.description,
    displayLabel: english ? item.labelEn : item.label,
  }));
}

Page({
  data: {
    playerCount: 6,
    wolfCount: 1,
    villagerCount: 4,
    mayorIndex: 0,
    seats: makeSeats(6),
    difficulties: DIFFICULTIES,
    difficulty: "medium",
    themes: THEMES,
    theme: "mixed",
    wordSources: WORD_SOURCES,
    wordSource: "mixed",
    customWordCount: 0,
    customEligibleCount: 0,
    durationSec: 300,
    durationText: "5:00",
    durationPresets: DURATION_PRESETS,
    advancedSummary: "自动流程、语音与氛围音乐",
    isEnglish: false,
    companionMode: false,
  },

  onLoad(options = {}) {
    this.setData({ companionMode: options.mode === "companion" });
  },

  onShow() {
    const settings = loadAdvancedSettings();
    setBgmMode("normal", settings);
    applyAudioSettings(settings, { startBgm: true });
    const language = getLanguage();
    const isEnglish = language === "en";
    const customWords = loadCustomWords();
    const wordSource = loadWordSource();
    setNavigationTitle(this.data.companionMode ? "伴侣模式设置" : "游戏设置", this.data.companionMode ? "Companion Setup" : "Game Setup");
    this.setData({
      isEnglish,
      seats: makeSeats(this.data.playerCount, isEnglish),
      difficulties: localizeList(DIFFICULTIES, isEnglish),
      themes: localizeList(THEMES, isEnglish),
      wordSources: localizeList(WORD_SOURCES, isEnglish),
      wordSource,
      customWordCount: customWords.length,
      customEligibleCount: getEligibleCustomWords(customWords, this.data.theme, language).length,
      durationPresets: localizeList(DURATION_PRESETS, isEnglish),
      advancedSummary: summarizeAdvancedSettings(settings, language),
    });
  },

  changePlayers(event) {
    const delta = Number(event.currentTarget.dataset.delta);
    const playerCount = Math.max(4, Math.min(10, this.data.playerCount + delta));
    this.setData({
      playerCount,
      wolfCount: recommendedWolfCount(playerCount),
      villagerCount: playerCount - recommendedWolfCount(playerCount) - 1,
      mayorIndex: Math.min(this.data.mayorIndex, playerCount - 1),
      seats: makeSeats(playerCount, this.data.isEnglish),
    });
  },

  changeWolves(event) {
    const delta = Number(event.currentTarget.dataset.delta);
    const wolfCount = Math.max(1, Math.min(2, this.data.wolfCount + delta));
    this.setData({
      wolfCount,
      villagerCount: this.data.playerCount - wolfCount - 1,
    });
  },

  selectMayor(event) {
    this.setData({ mayorIndex: Number(event.currentTarget.dataset.index) });
  },

  selectDifficulty(event) {
    this.setData({ difficulty: event.currentTarget.dataset.id });
  },

  selectTheme(event) {
    const theme = event.currentTarget.dataset.id;
    this.setData({
      theme,
      customEligibleCount: getEligibleCustomWords(loadCustomWords(), theme, getLanguage()).length,
    });
  },

  selectWordSource(event) {
    const source = event.currentTarget.dataset.id;
    if (source === "custom" && !this.data.customEligibleCount) {
      wx.showToast({ title: this.data.isEnglish ? "Add a matching custom word first" : "请先添加符合当前主题的自建词", icon: "none" });
      return;
    }
    this.setData({ wordSource: saveWordSource(source) });
  },

  openCustomWords() {
    wx.navigateTo({ url: "/subpackages/werewolf/custom-words/index" });
  },

  adjustDuration(event) {
    const delta = Number(event.currentTarget.dataset.delta);
    this.setDuration(this.data.durationSec + delta);
  },

  selectDuration(event) {
    this.setDuration(Number(event.currentTarget.dataset.seconds));
  },

  setDuration(nextDuration) {
    const durationSec = Math.max(60, Math.min(900, nextDuration));
    this.setData({
      durationSec,
      durationText: formatDuration(durationSec),
    });
  },

  openAdvancedSettings() {
    wx.navigateTo({ url: "/subpackages/werewolf/advanced/index" });
  },

  startGame() {
    try {
      const advancedSettings = loadAdvancedSettings();
      const language = getLanguage();
      const eligibleCustomWords = getEligibleCustomWords(loadCustomWords(), this.data.theme, language);
      if (this.data.wordSource === "custom" && !eligibleCustomWords.length) {
        throw new Error(this.data.isEnglish ? "Add a custom word for this theme first" : "当前主题没有可用的自建词，请先添加词条");
      }
      const game = createGame({
        playerCount: this.data.playerCount,
        wolfCount: this.data.wolfCount,
        mayorIndex: this.data.mayorIndex,
        difficulty: this.data.difficulty,
        theme: this.data.theme,
        wordSource: this.data.wordSource,
        durationSec: this.data.durationSec,
        advancedSettings,
        language,
      });
      if (this.data.companionMode) {
        game.mode = "companion";
        game.phase = "word";
      }
      clearGame();
      saveGame(game);
      setBgmMode("normal", advancedSettings);
      applyAudioSettings(advancedSettings, { startBgm: true });
      if (advancedSettings.keepScreenOn) {
        wx.setKeepScreenOn({ keepScreenOn: true });
      }
      wx.redirectTo({ url: this.data.companionMode ? "/subpackages/werewolf/word/index" : "/subpackages/werewolf/reveal/index" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },
});


