const { applyAudioSettings } = require("../../utils/audio");
const { loadAdvancedSettings, saveAdvancedSettings } = require("../../utils/preferences");
const { getLanguage } = require("../../utils/i18n");

const PLAYBACK_FEEDBACK_TIMEOUT_MS = 4500;

Component({
  properties: {
    inline: { type: Boolean, value: false },
  },

  data: {
    enabled: false,
    busy: false,
    isEnglish: false,
  },

  lifetimes: {
    attached() {
      this.syncState(true);
    },
    detached() {
      this.clearBusyTimer();
    },
  },

  pageLifetimes: {
    show() {
      // A hidden page may release its InnerAudioContext on some WeChat
      // runtimes. Re-apply the preference whenever the page is visible so
      // the icon and the actual mixer state cannot drift apart.
      this.syncState(true);
    },
  },

  methods: {
    clearBusyTimer() {
      if (!this.busyTimer) return;
      clearTimeout(this.busyTimer);
      this.busyTimer = null;
    },

    startBusyTimer() {
      this.clearBusyTimer();
      if (typeof setTimeout !== "function") return;
      this.busyTimer = setTimeout(() => {
        this.busyTimer = null;
        if (!this.data.busy) return;
        const settings = loadAdvancedSettings();
        this.setData({ enabled: settings.bgmEnabled, busy: false });
        // This is only a health check. The audio manager keeps a pending play
        // request idempotent, so a slow decoder is never started twice.
        applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
      }, PLAYBACK_FEEDBACK_TIMEOUT_MS);
    },

    syncState(ensurePlaying) {
      const settings = loadAdvancedSettings();
      if (!settings.bgmEnabled) this.clearBusyTimer();
      this.setData({
        enabled: settings.bgmEnabled,
        busy: settings.bgmEnabled ? this.data.busy : false,
        isEnglish: getLanguage() === "en",
      });
      if (!ensurePlaying) return;
      // Page/component visibility is an idempotent health check. The audio
      // manager already retries when the context reports paused/stopped;
      // forcing play here races the page's own onLoad/onShow hook and can
      // leave an InnerAudioContext silent while the preference stays on.
      const options = { startBgm: settings.bgmEnabled };
      if (settings.bgmEnabled) {
        options.onError = () => {
          const reverted = saveAdvancedSettings({ ...settings, bgmEnabled: false });
          this.setData({ enabled: reverted.bgmEnabled, busy: false });
        };
      }
      applyAudioSettings(settings, options);
    },

    toggleMusic() {
      if (this.data.busy) return;
      const settings = saveAdvancedSettings({
        ...loadAdvancedSettings(),
        bgmEnabled: !this.data.enabled,
      }, { bgmExplicit: true });
      this.setData({ enabled: settings.bgmEnabled, busy: settings.bgmEnabled });
      if (settings.bgmEnabled) this.startBusyTimer();
      applyAudioSettings(settings, {
        startBgm: settings.bgmEnabled,
        forceResume: settings.bgmEnabled,
        onPlay: (track) => {
          this.clearBusyTimer();
          this.setData({ busy: false });
          wx.showToast({ title: `${this.data.isEnglish ? "Playing" : "正在播放"}：${this.data.isEnglish ? track.labelEn : track.label}`, icon: "none" });
        },
        onError: () => {
          this.clearBusyTimer();
          const reverted = saveAdvancedSettings({ ...settings, bgmEnabled: false });
          this.setData({ enabled: reverted.bgmEnabled, busy: false });
          wx.showToast({ title: this.data.isEnglish ? "Music unavailable; choose another track" : "音乐不可用，请选择其他曲目", icon: "none" });
        },
      });
      if (!settings.bgmEnabled) {
        this.clearBusyTimer();
        this.setData({ busy: false });
        wx.showToast({ title: this.data.isEnglish ? "Music off" : "背景音乐已关闭", icon: "none" });
      }
    },
  },
});


