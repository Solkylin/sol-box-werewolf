const { clearGame, loadGame } = require("../../utils/session");
const { applyAudioSettings, setBgmMode, stopAllAudio } = require("../../utils/audio");
const { loadAdvancedSettings } = require("../../utils/preferences");
const { getGameProgressLabel, getGameRoute } = require("../../utils/gameFlow");
const { getLanguage, setLanguage, setNavigationTitle } = require("../../utils/i18n");
const { getCustomNavigationMetrics } = require("../../utils/layout");
const { closeRoom, isCompanionGame } = require("../../utils/companion");
const privacyModule = require("../../utils/privacy") || {};
const requirePrivacyAuthorize = typeof privacyModule.requirePrivacyAuthorize === "function"
  ? privacyModule.requirePrivacyAuthorize
  : () => Promise.resolve({ authorized: true, supported: false });
const isPrivacyAuthorizationError = typeof privacyModule.isPrivacyAuthorizationError === "function"
  ? privacyModule.isPrivacyAuthorizationError
  : () => false;

async function closeSavedCompanionRoom(game) {
  if (!isCompanionGame(game) || !game.roomCode) return true;
  try {
    await closeRoom(game.roomCode, game.roomRevision);
    return true;
  } catch (error) {
    console.warn("关闭旧多人房间失败", error);
    return false;
  }
}

const CLOUD_TEXT = {
  zh: {
    bound: "云环境已绑定",
    checking: "正在检测云连接…",
    ready: "云连接正常",
    error: "基础库不支持云开发",
    abnormal: "云函数返回异常",
    undeployed: "环境已绑定，健康检查函数待部署",
    privacy: "请先同意用户隐私保护指引",
  },
  en: {
    bound: "Cloud environment linked",
    checking: "Checking cloud connection…",
    ready: "Cloud connection ready",
    error: "Cloud development unavailable",
    abnormal: "Unexpected cloud response",
    undeployed: "Cloud linked; health check not deployed",
    privacy: "Please agree to the privacy guide first",
  },
};

Page({
  data: {
    hasGame: false,
    gameFinished: false,
    savedGameLabel: "",
    cloudStatus: "bound",
    cloudStatusText: "云环境已绑定",
    language: "zh",
    isEnglish: false,
    navigationStyle: "",
  },

  onLoad() {
    this.updateNavigationMetrics();
  },

  onShow() {
    const language = getLanguage();
    const game = loadGame();
    const audioSettings = loadAdvancedSettings();
    setBgmMode("normal", audioSettings);
    applyAudioSettings(audioSettings, { startBgm: true });
    setNavigationTitle("人狼村之谜", "Mystery of Werewolf Village");
    this.setData({
      hasGame: Boolean(game),
      gameFinished: Boolean(game && game.phase === "result"),
      savedGameLabel: getGameProgressLabel(game, language),
      language,
      isEnglish: language === "en",
      cloudStatusText: CLOUD_TEXT[language][this.data.cloudStatus] || CLOUD_TEXT[language].bound,
    });
    this.updateNavigationMetrics();
  },

  onResize() {
    this.updateNavigationMetrics();
  },

  onUnload() {
    // Custom navigation has its own back button, but system back gestures can
    // unload this page directly and must not leave game audio in Sol.Box.
    stopAllAudio();
  },

  updateNavigationMetrics() {
    const metrics = getCustomNavigationMetrics();
    this.setData({
      navigationStyle: `margin-top:${metrics.top}px;height:${metrics.height}px;padding-right:${metrics.reservedRight}px`,
    });
  },

  toggleLanguage() {
    const language = setLanguage(this.data.isEnglish ? "zh" : "en");
    this.setData({
      language,
      isEnglish: language === "en",
      cloudStatusText: CLOUD_TEXT[language][this.data.cloudStatus] || CLOUD_TEXT[language].bound,
    });
  },

  backToToolbox() {
    stopAllAudio();
    wx.reLaunch({ url: "/pages/index/index" });
  },

  startSingleGame() {
    if (!this.data.hasGame) {
      wx.navigateTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    wx.showModal({
      title: this.data.isEnglish ? "Start a new game?" : "开始新游戏？",
      content: this.data.isEnglish
        ? "Starting a new game will clear the saved game first."
        : "开始新游戏会先清除当前保存的对局。",
      cancelText: this.data.isEnglish ? "Cancel" : "取消",
      confirmText: this.data.isEnglish ? "Start new" : "开始新局",
      confirmColor: "#ee3f63",
      success: async ({ confirm }) => {
        if (!confirm) return;
        if (!await closeSavedCompanionRoom(loadGame())) {
          wx.showToast({ title: this.data.isEnglish ? "The previous room is still open. Try again." : "上一局房间尚未关闭，请重试", icon: "none" });
          return;
        }
        clearGame();
        stopAllAudio();
        this.setData({ hasGame: false, gameFinished: false, savedGameLabel: "" });
        wx.navigateTo({ url: "/subpackages/werewolf/setup/index" });
      },
    });
  },

  continueGame() {
    const game = loadGame();
    if (!game) return;
    wx.navigateTo({ url: getGameRoute(game) });
  },

  abandonGame() {
    wx.showModal({
      title: this.data.gameFinished
        ? (this.data.isEnglish ? "Clear the previous result?" : "清除上局结果？")
        : (this.data.isEnglish ? "Abandon the saved game?" : "放弃当前游戏？"),
      content: this.data.isEnglish
        ? "The saved roles, secret word and progress will be permanently cleared."
        : "保存的身份、谜底和游戏进度将被永久清除。",
      cancelText: this.data.isEnglish ? "Cancel" : "取消",
      confirmText: this.data.gameFinished
        ? (this.data.isEnglish ? "Clear" : "清除")
        : (this.data.isEnglish ? "Abandon" : "放弃本局"),
      confirmColor: "#ee3f63",
      success: async ({ confirm }) => {
        if (!confirm) return;
        if (!await closeSavedCompanionRoom(loadGame())) {
          wx.showToast({ title: this.data.isEnglish ? "The previous room is still open. Try again." : "上一局房间尚未关闭，请重试", icon: "none" });
          return;
        }
        clearGame();
        stopAllAudio();
        wx.setKeepScreenOn({ keepScreenOn: false });
        this.setData({ hasGame: false, gameFinished: false, savedGameLabel: "" });
        wx.showToast({ title: this.data.isEnglish ? "Saved game cleared" : "本局已放弃", icon: "none" });
      },
    });
  },

  startOnlineGame() {
    wx.navigateTo({ url: "/subpackages/werewolf/online/index" });
  },

  openRules() {
    wx.navigateTo({ url: "/subpackages/werewolf/rules/index" });
  },

  openSettings() {
    wx.navigateTo({ url: "/subpackages/werewolf/advanced/index" });
  },

  checkCloud() {
    const texts = CLOUD_TEXT[this.data.language];
    if (!wx.cloud) {
      this.setData({ cloudStatus: "error", cloudStatusText: texts.error });
      return;
    }
    this.setData({ cloudStatus: "checking", cloudStatusText: texts.checking });
    requirePrivacyAuthorize().then(() => wx.cloud.callFunction({ name: "healthCheck" }))
      .then((response) => {
        const result = response.result || {};
        this.setData({
          cloudStatus: result.ok ? "ready" : "error",
          cloudStatusText: result.ok ? texts.ready : texts.abnormal,
        });
      })
      .catch((error) => {
        this.setData({
          cloudStatus: isPrivacyAuthorizationError(error) ? "privacy" : "undeployed",
          cloudStatusText: isPrivacyAuthorizationError(error) ? texts.privacy : texts.undeployed,
        });
      });
  },
});


