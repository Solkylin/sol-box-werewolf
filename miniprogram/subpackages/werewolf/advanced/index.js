const { BGM_TRACKS, applyAudioSettings, playVoice, previewBgm, stopBgmPreview } = require("../../../utils/audio");
const { BGM_TYPE_TRACKS, loadAdvancedSettings, saveAdvancedSettings } = require("../../../utils/preferences");
const { MAX_USER_TRACKS, chooseUserTrack, deleteUserTrack: removeStoredUserTrack } = require("../../../utils/customAudio");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");

const VOLUME_OPTIONS = [
  { value: 0.25, label: "轻柔", labelEn: "Soft" },
  { value: 0.45, label: "标准", labelEn: "Standard" },
  { value: 0.65, label: "沉浸", labelEn: "Immersive" },
];

const BGM_TYPES = [
  { id: "suspense", label: "悬疑", labelEn: "Suspense", description: "脉冲与钟摆，压迫感较强", descriptionEn: "Pulses and clocks with stronger pressure" },
  { id: "mystery", label: "推理", labelEn: "Mystery", description: "克制、冷静，适合讨论", descriptionEn: "Restrained and calm for discussion" },
  { id: "minimal", label: "极简", labelEn: "Minimal", description: "存在感最低，不干扰说话", descriptionEn: "Low-profile ambience that stays out of the way" },
  { id: "custom", label: "本地", labelEn: "My Music", description: "从微信会话导入自己的音乐", descriptionEn: "Import music from a WeChat conversation" },
];

const VOICE_TONES = [
  { id: "warm", label: "温暖女声", labelEn: "Warm Female", description: "柔和、神秘，适合默认流程", descriptionEn: "Gentle and mysterious for the default flow" },
  { id: "calm", label: "沉稳男声", labelEn: "Calm Male", description: "低沉、克制，更有主持感", descriptionEn: "Deep and restrained, like a game host" },
  { id: "clear", label: "灵动女声", labelEn: "Lively Female", description: "明快、有活力，提示更醒目", descriptionEn: "Bright and lively for prominent cues" },
];

function localizeOptions(options, english) {
  return options.map((item) => ({
    ...item,
    displayLabel: english ? item.labelEn : item.label,
    displayDescription: english ? item.descriptionEn : item.description,
  }));
}

function tracksForType(type, settings, english) {
  if (type === "custom") {
    return (settings.userTracks || []).map((track) => ({
      ...track,
      label: track.name,
      displayLabel: track.name,
      user: true,
    }));
  }
  return [];
}

function fixedPairForType(type, english) {
  const ids = BGM_TYPE_TRACKS[type] || [];
  if (ids.length < 2) return null;
  const normal = BGM_TRACKS[ids[0]];
  const finale = BGM_TRACKS[ids[1]];
  return {
    normalLabel: english ? normal.labelEn : normal.label,
    finaleLabel: english ? finale.labelEn : finale.label,
  };
}

Page({
  data: {
    settings: loadAdvancedSettings(),
    volumeOptions: localizeOptions(VOLUME_OPTIONS, false),
    bgmTypes: localizeOptions(BGM_TYPES, false),
    voiceTones: localizeOptions(VOICE_TONES, false),
    trackOptions: tracksForType("suspense", loadAdvancedSettings(), false),
    fixedPair: fixedPairForType("suspense", false),
    isEnglish: false,
    importing: false,
    browsingCustom: false,
  },

  onShow() {
    const settings = loadAdvancedSettings();
    const isEnglish = getLanguage() === "en";
    // Keep this page self-sufficient when the previous page's audio context
    // was released while navigating here.
    applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
    setNavigationTitle("高级设置", "Advanced Settings");
    this.setData({
      settings,
      isEnglish,
      volumeOptions: localizeOptions(VOLUME_OPTIONS, isEnglish),
      bgmTypes: localizeOptions(BGM_TYPES, isEnglish),
      voiceTones: localizeOptions(VOICE_TONES, isEnglish),
      trackOptions: tracksForType(settings.bgmType, settings, isEnglish),
      fixedPair: fixedPairForType(settings.bgmType, isEnglish),
      browsingCustom: settings.bgmType === "custom",
    });
  },

  onUnload() {
    stopBgmPreview();
    wx.hideLoading();
  },

  updateSetting(key, value) {
    const settings = saveAdvancedSettings({
      ...this.data.settings,
      [key]: value,
    });
    this.setData({ settings });
    return settings;
  },

  toggleSetting(event) {
    const key = event.currentTarget.dataset.key;
    const settings = this.updateSetting(key, event.detail.value);
    if (key === "voiceEnabled" && settings.voiceEnabled) playVoice("allClose", settings);
    if (key === "keepScreenOn") {
      // This setting applies once an active game page is shown, not here.
      wx.setKeepScreenOn({ keepScreenOn: false });
    }
  },

  adjustNightDuration(event) {
    const key = event.currentTarget.dataset.key;
    const delta = Number(event.currentTarget.dataset.delta);
    this.updateSetting(key, this.data.settings[key] + delta);
  },

  selectVolume(event) {
    const settings = this.updateSetting("bgmVolume", Number(event.currentTarget.dataset.value));
    // Volume is a mixer-only update. Reissuing play on an already active
    // InnerAudioContext is not harmless on all WeChat runtimes and can mute
    // the soundtrack until the next toggle. applyAudioSettings updates the
    // live volume and only starts playback when the context is actually
    // paused/stopped.
    applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
  },

  selectBgmType(event) {
    const bgmType = event.currentTarget.dataset.id;
    const trackOptions = tracksForType(bgmType, this.data.settings, this.data.isEnglish);
    const fixedTracks = BGM_TYPE_TRACKS[bgmType] || [];
    const customTrackMissing = bgmType === "custom" && !trackOptions.length;
    if (customTrackMissing) {
      // Show the importer without changing the active bundled soundtrack or
      // the global music preference. Import success commits the custom type.
      this.setData({ browsingCustom: true, trackOptions: [], fixedPair: null });
      wx.showToast({ title: this.data.isEnglish ? "Import a track first" : "请先导入本地音乐", icon: "none" });
      return;
    }
    const settings = saveAdvancedSettings({
      ...this.data.settings,
      bgmType,
      bgmEnabled: this.data.settings.bgmEnabled,
      bgmTrack: bgmType === "custom"
        ? (trackOptions[0] ? trackOptions[0].id : "")
        : (fixedTracks[0] || "midnightPulse"),
    });
    this.setData({
      settings,
      trackOptions,
      fixedPair: fixedPairForType(bgmType, this.data.isEnglish),
      browsingCustom: bgmType === "custom",
    });
    applyAudioSettings(settings, {
      startBgm: settings.bgmEnabled,
      onError: () => wx.showToast({ title: this.data.isEnglish ? "Import a track first" : "请先导入一首本地音乐", icon: "none" }),
    });
  },

  selectTrack(event) {
    if (this.data.settings.bgmType !== "custom") return;
    const trackId = event.currentTarget.dataset.id;
    const settings = this.updateSetting("bgmTrack", trackId);
    applyAudioSettings(settings, {
      startBgm: settings.bgmEnabled,
      onError: () => wx.showToast({ title: this.data.isEnglish ? "This audio file is unavailable" : "该音频文件不可用", icon: "none" }),
    });
  },

  selectVoiceTone(event) {
    const settings = this.updateSetting("voiceTone", event.currentTarget.dataset.id);
    if (settings.voiceEnabled) playVoice("seerOpen", settings);
  },

  importUserMusic() {
    if (this.data.importing) return;
    if ((this.data.settings.userTracks || []).length >= MAX_USER_TRACKS) {
      wx.showToast({ title: this.data.isEnglish ? "You can keep up to 5 tracks" : "最多保留 5 首本地音乐", icon: "none" });
      return;
    }
    this.setData({ importing: true });
    chooseUserTrack({
      success: (track) => {
        const settings = saveAdvancedSettings({
          ...this.data.settings,
          bgmType: "custom",
          bgmTrack: track.id,
          userTracks: [...(this.data.settings.userTracks || []), track],
        });
        this.setData({
          importing: false,
          settings,
          trackOptions: tracksForType("custom", settings, this.data.isEnglish),
          fixedPair: null,
          browsingCustom: true,
        });
        applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
        wx.showToast({ title: this.data.isEnglish ? "Music imported" : "音乐已导入", icon: "success" });
      },
      fail: (error) => {
        this.setData({ importing: false });
        wx.showToast({ title: error.message, icon: "none" });
      },
      cancel: () => this.setData({ importing: false }),
    });
  },

  deleteUserMusic(event) {
    const track = (this.data.settings.userTracks || []).find((item) => item.id === event.currentTarget.dataset.id);
    if (!track) return;
    wx.showModal({
      title: this.data.isEnglish ? "Remove local music?" : "删除本地音乐？",
      content: track.name,
      confirmText: this.data.isEnglish ? "Remove" : "删除",
      confirmColor: "#ee3f63",
      success: ({ confirm }) => {
        if (!confirm) return;
        removeStoredUserTrack(track, {
          success: () => {
            const remaining = this.data.settings.userTracks.filter((item) => item.id !== track.id);
            const wasSelected = this.data.settings.bgmTrack === track.id;
            const settings = saveAdvancedSettings({
              ...this.data.settings,
              bgmType: remaining.length ? "custom" : "suspense",
              bgmTrack: wasSelected ? ((remaining[0] && remaining[0].id) || "midnightPulse") : this.data.settings.bgmTrack,
              userTracks: remaining,
            });
            this.setData({
              settings,
              trackOptions: tracksForType(settings.bgmType, settings, this.data.isEnglish),
              fixedPair: fixedPairForType(settings.bgmType, this.data.isEnglish),
              browsingCustom: !remaining.length || settings.bgmType === "custom",
            });
            applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
          },
          fail: () => wx.showToast({ title: this.data.isEnglish ? "Could not remove file" : "删除文件失败", icon: "none" }),
        });
      },
    });
  },

  previewMusic(event) {
    const mode = (event && event.currentTarget && event.currentTarget.dataset.mode) || "normal";
    wx.showLoading({ title: this.data.isEnglish ? "Loading" : "正在加载音轨" });
    previewBgm(this.data.settings, {
      mode,
      onPlay: (track) => {
        wx.hideLoading();
        wx.showToast({ title: `${this.data.isEnglish ? "Playing" : "试听"}：${this.data.isEnglish ? track.labelEn : track.label}`, icon: "none" });
      },
      onError: () => {
        wx.hideLoading();
        wx.showToast({ title: this.data.isEnglish ? "Preview failed or unsupported" : "试听失败：文件缺失或格式不支持", icon: "none" });
      },
    });
  },

  previewVoice() {
    if (!this.data.settings.voiceEnabled) {
      wx.showToast({ title: this.data.isEnglish ? "Enable voice guidance first" : "请先开启语音引导", icon: "none" });
      return;
    }
    playVoice("seerOpen", this.data.settings);
  },
});


