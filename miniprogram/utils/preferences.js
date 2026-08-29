const ADVANCED_SETTINGS_KEY = "miyan-night:advanced-settings";
const AUDIO_PREFERENCE_VERSION = 2;

let volatileAdvancedSettings = null;
let storageWarningShown = false;

function reportStorageFailure(error) {
  console.error("Advanced settings storage is unavailable", error);
  if (storageWarningShown) return;
  storageWarningShown = true;
  try {
    if (wx.showToast) wx.showToast({ title: "存储不可用，本次设置仅临时保留", icon: "none", duration: 3200 });
  } catch (toastError) {
    console.warn("Unable to show advanced settings storage warning", toastError);
  }
}

const DEFAULT_ADVANCED_SETTINGS = Object.freeze({
  autoNightEnabled: false,
  nightRevealSec: 5,
  nightTransitionSec: 3,
  voiceEnabled: false,
  voiceTone: "warm",
  bgmEnabled: true,
  bgmVolume: 0.45,
  bgmType: "suspense",
  bgmTrack: "midnightPulse",
  userTracks: [],
  dynamicBgmEnabled: true,
  easterEggEnabled: false,
  questionTrackingEnabled: false,
  hapticsEnabled: true,
  keepScreenOn: true,
  audioPreferenceVersion: AUDIO_PREFERENCE_VERSION,
  bgmEnabledExplicit: false,
});

const BGM_TYPE_TRACKS = Object.freeze({
  suspense: ["midnightPulse", "shadowClock"],
  mystery: ["quietInvestigation", "fogCorridor"],
  minimal: ["distantRoom", "softHeartbeat"],
  custom: [],
});

const VOICE_TONES = Object.freeze(["warm", "calm", "clear"]);

function normalizeUserTracks(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5).filter((item) => item && item.id && item.path).map((item) => ({
    id: String(item.id),
    name: String(item.name || "我的音乐").slice(0, 40),
    path: String(item.path),
    size: Math.max(0, Number(item.size) || 0),
    importedAt: Number(item.importedAt) || Date.now(),
  }));
}

function normalizeAdvancedSettings(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const legacyStep = Number(source.nightStepSec) || 0;
  const revealSec = Math.max(3, Math.min(10, Number(source.nightRevealSec) || legacyStep || 5));
  const transitionSec = Math.max(3, Math.min(10, Number(source.nightTransitionSec) || 3));
  const volume = Math.max(0.15, Math.min(0.8, Number(source.bgmVolume) || 0.45));
  const requestedBgmType = BGM_TYPE_TRACKS[source.bgmType] ? source.bgmType : "suspense";
  const userTracks = normalizeUserTracks(source.userTracks);
  const userTrackExists = userTracks.some((item) => item.id === source.bgmTrack);
  const requestedTrack = requestedBgmType === "custom"
    ? (userTrackExists ? source.bgmTrack : (userTracks[0] && userTracks[0].id) || "")
    : BGM_TYPE_TRACKS[requestedBgmType][0];
  // A deleted or unavailable local file must not silently turn off the global
  // music preference. Fall back to a bundled track so an existing game keeps
  // playing and the corner toggle remains truthful.
  const bgmType = requestedBgmType === "custom" && !requestedTrack ? "suspense" : requestedBgmType;
  const bgmTrack = bgmType === "custom" ? requestedTrack : BGM_TYPE_TRACKS[bgmType][0];
  const bgmEnabled = Boolean(source.bgmEnabled !== false);
  return {
    autoNightEnabled: Boolean(source.autoNightEnabled),
    nightRevealSec: Math.round(revealSec),
    nightTransitionSec: Math.round(transitionSec),
    voiceEnabled: Boolean(source.voiceEnabled),
    voiceTone: VOICE_TONES.includes(source.voiceTone) ? source.voiceTone : "warm",
    bgmEnabled,
    bgmVolume: volume,
    bgmType,
    bgmTrack,
    userTracks,
    dynamicBgmEnabled: source.dynamicBgmEnabled !== false,
    easterEggEnabled: Boolean(source.easterEggEnabled),
    questionTrackingEnabled: Boolean(source.questionTrackingEnabled),
    hapticsEnabled: source.hapticsEnabled !== false,
    keepScreenOn: source.keepScreenOn !== false,
    audioPreferenceVersion: AUDIO_PREFERENCE_VERSION,
    bgmEnabledExplicit: Boolean(source.bgmEnabledExplicit),
  };
}

function loadAdvancedSettings() {
  try {
    const storedSettings = volatileAdvancedSettings || wx.getStorageSync(ADVANCED_SETTINGS_KEY) || {};
    const legacyDefault = storedSettings
      && typeof storedSettings === "object"
      && !Array.isArray(storedSettings)
      && Number(storedSettings.audioPreferenceVersion || 0) < AUDIO_PREFERENCE_VERSION
      && storedSettings.bgmEnabledExplicit !== true;
    return normalizeAdvancedSettings({
      ...DEFAULT_ADVANCED_SETTINGS,
      ...storedSettings,
      // Older builds persisted `false` as a default when any advanced option
      // was saved. Migrate that ambiguous legacy value once; from this version
      // onward the music toggle records an explicit user choice.
      ...(legacyDefault ? { bgmEnabled: true } : {}),
    });
  } catch (error) {
    console.error("读取高级设置失败", error);
    return normalizeAdvancedSettings({ ...DEFAULT_ADVANCED_SETTINGS, ...(volatileAdvancedSettings || {}) });
  }
}

function saveAdvancedSettings(settings, options = {}) {
  const normalized = normalizeAdvancedSettings({
    ...settings,
    audioPreferenceVersion: AUDIO_PREFERENCE_VERSION,
    bgmEnabledExplicit: options.bgmExplicit === true || Boolean(settings && settings.bgmEnabledExplicit),
  });
  try {
    wx.setStorageSync(ADVANCED_SETTINGS_KEY, normalized);
    volatileAdvancedSettings = null;
  } catch (error) {
    volatileAdvancedSettings = normalized;
    reportStorageFailure(error);
  }
  try {
    const { loadGame, saveGame } = require("./session");
    const game = loadGame();
    if (game && game.config) {
      game.config.advancedSettings = normalized;
      saveGame(game);
    }
  } catch (error) {
    console.warn("同步当前游戏音频设置失败", error);
  }
  return normalized;
}

function summarizeAdvancedSettings(settings, language = "zh") {
  const english = language === "en";
  const items = [];
  if (settings.autoNightEnabled) items.push(`${english ? "Auto night" : "自动夜间"} ${settings.nightRevealSec}/${settings.nightTransitionSec}s`);
  if (settings.voiceEnabled) items.push(english ? "Voice" : "语音");
  if (settings.bgmEnabled) items.push(english ? "Music on" : "音乐已开");
  if (settings.questionTrackingEnabled) items.push(english ? "Question log" : "提问记录");
  return items.length ? items.join(" · ") : (english ? "Night flow, voice and music" : "自动流程、语音与氛围音乐");
}

module.exports = {
  BGM_TYPE_TRACKS,
  DEFAULT_ADVANCED_SETTINGS,
  VOICE_TONES,
  loadAdvancedSettings,
  normalizeAdvancedSettings,
  saveAdvancedSettings,
  summarizeAdvancedSettings,
};


