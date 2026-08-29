const { loadGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, playVoice, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { isCompanionGame, syncGame } = require("../../../utils/companion");
const { ROLE } = require("../../../utils/constants");

const STEPS = [
  { actor: "所有人", actorEn: "Everyone", title: "闭上眼睛", titleEn: "Close your eyes", tip: "村长把手机放在大家都能看到的位置。", tipEn: "The Mayor places the phone where everyone can see it.", action: "大家已闭眼", actionEn: "Everyone is ready", durationType: "transition", voiceKey: "allClose" },
  { actor: "先知", actorEn: "Seer", title: "请睁开眼睛", titleEn: "Open your eyes", tip: "先知查看并记住本局谜底。", tipEn: "View and remember the secret word.", action: "查看谜底", actionEn: "View the word", canReveal: true, durationType: "reveal", voiceKey: "seerOpen" },
  { actor: "先知", actorEn: "Seer", title: "请闭上眼睛", titleEn: "Close your eyes", tip: "记住谜底，不要留下身份线索。", tipEn: "Remember the word without revealing your role.", action: "先知已闭眼", actionEn: "Seer is ready", durationType: "transition", voiceKey: "seerClose" },
  { actor: "狼人", actorEn: "Werewolves", title: "请睁开眼睛", titleEn: "Open your eyes", tip: "所有狼人查看并记住本局谜底。", tipEn: "View and remember the secret word.", action: "查看谜底", actionEn: "View the word", canReveal: true, durationType: "reveal", voiceKey: "wolvesOpen" },
  { actor: "狼人", actorEn: "Werewolves", title: "请闭上眼睛", titleEn: "Close your eyes", tip: "你们需要暗中误导其他玩家。", tipEn: "You must quietly mislead the other players.", action: "狼人已闭眼", actionEn: "Werewolves are ready", durationType: "transition", voiceKey: "wolvesClose" },
  { actor: "所有人", actorEn: "Everyone", title: "请睁开眼睛", titleEn: "Open your eyes", tip: "村长准备好后即可开始提问。", tipEn: "The guessing round is ready to begin.", action: "开始猜词", actionEn: "Start guessing", durationType: "transition", voiceKey: "allOpen" },
];

function localizeStep(step, english) {
  if (!english) return step;
  return { ...step, actor: step.actorEn, title: step.titleEn, tip: step.tipEn, action: step.actionEn };
}

function secretWordSizeClass(word) {
  const length = Array.from(String(word || "")).length;
  if (length >= 28) return "word-extra-long";
  if (length >= 18) return "word-phrase";
  if (length >= 10) return "word-long";
  if (length >= 6) return "word-medium";
  return "word-short";
}

function hostCanViewWord(game, step) {
  const mayor = game && game.players && game.players.find((player) => player.isMayor);
  if (!mayor) return false;
  return (step === 1 && mayor.role === ROLE.SEER) || (step === 3 && mayor.role === ROLE.WEREWOLF);
}

function roomNow(game) {
  return Date.now() + Number(game && game.roomClockOffsetMs || 0);
}

function syncRoomSafely(game, patch) {
  try {
    return Promise.resolve(syncGame(game, patch)).catch((error) => {
      console.warn("Companion night sync failed", error);
      return null;
    });
  } catch (error) {
    console.warn("Companion night sync failed", error);
    return Promise.resolve(null);
  }
}

Page({
  data: {
    game: null,
    step: 0,
    stepNumber: 1,
    stepData: STEPS[0],
    showWord: false,
    advancedSettings: null,
    autoNightEnabled: false,
    autoRunning: false,
    countdown: 0,
    isEnglish: false,
    singleDeviceMode: true,
    companionMode: false,
    hostCanViewCurrentWord: false,
    secretWordSize: "word-short",
  },

  onLoad() {
    const game = loadGame();
    if (!game || game.phase !== "night") {
      wx.redirectTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    const step = Math.max(0, Math.min(STEPS.length - 1, game.nightStep || 0));
    const advancedSettings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    const isEnglish = getLanguage() === "en";
    setBgmMode("normal", advancedSettings);
    applyAudioSettings(advancedSettings, { startBgm: advancedSettings.bgmEnabled });
    setNavigationTitle("夜间阶段", "Night Phase");
    this.setData({
      game,
      step,
      stepNumber: step + 1,
      stepData: localizeStep(STEPS[step], isEnglish),
      advancedSettings,
      autoNightEnabled: advancedSettings.autoNightEnabled,
      isEnglish,
      singleDeviceMode: game.mode === "single",
      companionMode: isCompanionGame(game),
      hostCanViewCurrentWord: hostCanViewWord(game, step),
      secretWordSize: secretWordSizeClass(game.selectedWord),
    });
    syncRoomSafely(game, { phase: "night", nightStep: step });
    if (!advancedSettings.autoNightEnabled) playVoice(STEPS[step].voiceKey, advancedSettings);
  },

  onUnload() {
    this.clearAutoTimer();
  },

  onHide() {
    if (!this.data.autoRunning) return;
    this.autoPaused = true;
    this.clearAutoTimer();
  },

  onShow() {
    if (!this.autoPaused || !this.data.autoRunning) return;
    this.autoPaused = false;
    this.scheduleAutoStep(this.data.countdown || 1);
  },

  handleAction() {
    if (this.data.autoNightEnabled) {
      if (this.data.autoRunning) this.skipAutoStep();
      else this.startAutoNight();
      return;
    }
    if (this.data.stepData.canReveal && !this.data.showWord) {
      this.setData({ showWord: true });
      return;
    }
    this.advanceManual();
  },

  // The host controls the shared room. In a face-to-face game a missed cue
  // should never trap everyone on a night step, so expose a direct path to
  // the guessing phase alongside the normal step-by-step guide.
  skipNight() {
    if (this.transitioning || this.data.autoRunning) return;
    this.startPlay();
  },

  advanceManual() {
    if (this.data.step >= STEPS.length - 1) return this.startPlay();

    const step = this.data.step + 1;
    const game = this.data.game;
    game.nightStep = step;
    saveGame(game);
    syncRoomSafely(game, { phase: "night", nightStep: step });
    this.setData({
      game,
      step,
      stepNumber: step + 1,
      stepData: localizeStep(STEPS[step], this.data.isEnglish),
      showWord: false,
      hostCanViewCurrentWord: hostCanViewWord(game, step),
    });
    playVoice(STEPS[step].voiceKey, this.data.advancedSettings);
  },

  startAutoNight() {
    const stepData = STEPS[this.data.step];
    this.setData({
      autoRunning: true,
      showWord: Boolean(stepData.canReveal),
      hostCanViewCurrentWord: hostCanViewWord(this.data.game, this.data.step),
    });
    playVoice(stepData.voiceKey, this.data.advancedSettings);
    this.scheduleAutoStep();
  },

  scheduleAutoStep(remainingSeconds) {
    this.clearAutoTimer();
    const configuredSeconds = this.data.stepData.durationType === "reveal"
      ? this.data.advancedSettings.nightRevealSec
      : this.data.advancedSettings.nightTransitionSec;
    const seconds = Number.isInteger(Number(remainingSeconds)) && Number(remainingSeconds) > 0
      ? Number(remainingSeconds)
      : configuredSeconds;
    this.setData({ countdown: seconds });
    this.autoTimer = setInterval(() => {
      const countdown = this.data.countdown - 1;
      if (countdown > 0) {
        this.setData({ countdown });
        return;
      }
      this.clearAutoTimer();
      this.advanceAuto();
    }, 1000);
  },

  advanceAuto() {
    if (this.data.step >= STEPS.length - 1) {
      this.startPlay();
      return;
    }
    const step = this.data.step + 1;
    const stepData = localizeStep(STEPS[step], this.data.isEnglish);
    const game = this.data.game;
    game.nightStep = step;
    saveGame(game);
    syncRoomSafely(game, { phase: "night", nightStep: step });
    this.setData({
      game,
      step,
      stepNumber: step + 1,
      stepData,
      showWord: Boolean(stepData.canReveal),
      hostCanViewCurrentWord: hostCanViewWord(game, step),
    });
    playVoice(stepData.voiceKey, this.data.advancedSettings);
    this.scheduleAutoStep();
  },

  skipAutoStep() {
    if (!this.data.autoRunning || this.advancing) return;
    this.advancing = true;
    this.clearAutoTimer();
    this.advanceAuto();
    setTimeout(() => { this.advancing = false; }, 250);
  },

  clearAutoTimer() {
    if (this.autoTimer) clearInterval(this.autoTimer);
    this.autoTimer = null;
  },

  async startPlay() {
    if (this.transitioning) return;
    this.transitioning = true;
    this.clearAutoTimer();
    const game = this.data.game;
    game.startedAt = roomNow(game);
    game.deadline = game.startedAt + game.config.durationSec * 1000;
    if (isCompanionGame(game)) {
      const state = await syncRoomSafely(game, { phase: "play", deadline: game.deadline });
      if (!state || state.phase !== "play") {
        this.transitioning = false;
        this.setData({ autoRunning: false, countdown: 0 });
        wx.showToast({ title: this.data.isEnglish ? "Could not start play. Try again." : "未能同步开始猜词，请重试", icon: "none" });
        return;
      }
    }
    game.phase = "play";
    saveGame(game);
    wx.redirectTo({ url: "/subpackages/werewolf/play/index" });
  },
});


