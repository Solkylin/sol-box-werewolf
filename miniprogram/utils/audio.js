const BGM_TRACKS = Object.freeze({
  midnightPulse: { id: "midnightPulse", label: "悬疑 A", labelEn: "Suspense A", type: "suspense", src: "/subpackages/werewolf/assets/audio/bgm/midnight-pulse.mp3" },
  shadowClock: { id: "shadowClock", label: "悬疑 B · 终局", labelEn: "Suspense B · Finale", type: "suspense", src: "/subpackages/werewolf/assets/audio/bgm/shadow-clock.mp3" },
  quietInvestigation: { id: "quietInvestigation", label: "推理 A", labelEn: "Mystery A", type: "mystery", src: "/subpackages/werewolf/assets/audio/bgm/quiet-investigation.mp3" },
  fogCorridor: { id: "fogCorridor", label: "推理 B · 终局", labelEn: "Mystery B · Finale", type: "mystery", src: "/subpackages/werewolf/assets/audio/bgm/fog-corridor.mp3" },
  distantRoom: { id: "distantRoom", label: "极简 A", labelEn: "Minimal A", type: "minimal", src: "/subpackages/werewolf/assets/audio/bgm/distant-room.mp3" },
  softHeartbeat: { id: "softHeartbeat", label: "极简 B · 终局", labelEn: "Minimal B · Finale", type: "minimal", src: "/subpackages/werewolf/assets/audio/bgm/soft-heartbeat.mp3" },
});

const DYNAMIC_FINALE_TRACKS = Object.freeze({
  suspense: "shadowClock",
  mystery: "fogCorridor",
  minimal: "softHeartbeat",
});

const NORMAL_BGM_TRACKS = Object.freeze({
  suspense: "midnightPulse",
  mystery: "quietInvestigation",
  minimal: "distantRoom",
});

const EASTER_EGG_PATHS = Object.freeze({
  guessed: "/subpackages/werewolf/assets/audio/easter-eggs/guessed.mp3",
  villageWin: "/subpackages/werewolf/assets/audio/easter-eggs/village-win.mp3",
  wolvesWin: "/subpackages/werewolf/assets/audio/easter-eggs/wolves-win.mp3",
  timeUp: "/subpackages/werewolf/assets/audio/easter-eggs/time-up.mp3",
});

const VOICE_FILES = Object.freeze({
  allClose: "all-close.mp3",
  seerOpen: "seer-open.mp3",
  seerClose: "seer-close.mp3",
  wolvesOpen: "wolves-open.mp3",
  wolvesClose: "wolves-close.mp3",
  allOpen: "all-open.mp3",
  time60: "time-60.mp3",
  time30: "time-30.mp3",
  time10: "time-10.mp3",
  answerYes: "answer-yes.mp3",
  answerNo: "answer-no.mp3",
  answerUnknown: "answer-unknown.mp3",
  answerClose: "answer-close.mp3",
  answerFar: "answer-far.mp3",
  guessed: "guessed.mp3",
  wolfHunt: "wolf-hunt.mp3",
});

const ANSWER_VOICE_KEYS = Object.freeze({
  yes: "answerYes",
  no: "answerNo",
  unknown: "answerUnknown",
  close: "answerClose",
  far: "answerFar",
});

// Audio stages are deliberately small and explicit. Judgement uses the B
// track and a slightly faster pulse, never a louder master volume.
const BGM_MODES = Object.freeze(["normal", "finalMinute", "judgement", "paused"]);
const DEFAULT_BGM_VOLUME = 0.45;
const VOICE_DUCK_MULTIPLIER = 0.28;
const JUDGEMENT_PLAYBACK_RATE = 1.06;
const BGM_HEALTH_INTERVAL_MS = 1500;
const BGM_STALL_THRESHOLD_MS = 4500;
const BGM_PROGRESS_PROBE_MS = 900;
const BGM_PROGRESS_EPSILON = 0.04;

let bgmContext = null;
let voiceContext = null;
let currentSettings = null;
let bgmStarted = false;
let bgmPlayIssued = false;
let bgmPlayIssuedAt = 0;
let audioOptionConfigured = false;
let activeTrackId = "";
let bgmRequested = false;
let pendingFeedback = null;
let previewContext = null;
let effectContext = null;
let bgmMode = "normal";
let lastActiveBgmMode = "normal";
let lastEasterAt = 0;
let previewRequestId = 0;
let resumeBgmOnShow = false;
let voicePlaybackId = 0;
let voiceDucking = false;
let previewDucking = false;
let effectDucking = false;
let bgmRestartAtStart = false;
let bgmHealthTimer = null;
let bgmLastPosition = NaN;
let bgmLastProgressAt = 0;
let bgmProbeGeneration = 0;

function configureAudioOption() {
  if (audioOptionConfigured || !wx.setInnerAudioOption) return;
  audioOptionConfigured = true;
  wx.setInnerAudioOption({
    obeyMuteSwitch: false,
    speakerOn: true,
    mixWithOther: true,
    fail: (error) => console.warn("音频播放选项设置失败", error),
  });
}

function canonicalBgmMode(mode = bgmMode) {
  return BGM_MODES.includes(mode) ? mode : "normal";
}

function effectiveBgmMode(mode = bgmMode) {
  const canonical = canonicalBgmMode(mode);
  return canonical === "paused" ? canonicalBgmMode(lastActiveBgmMode) : canonical;
}

function isFinaleMode(mode = bgmMode) {
  return ["finalMinute", "judgement"].includes(effectiveBgmMode(mode));
}

function resolveTrack(settings = {}, mode = bgmMode) {
  const safeSettings = settings && typeof settings === "object" ? settings : {};
  const userTracks = Array.isArray(safeSettings.userTracks) ? safeSettings.userTracks : [];
  const userTrack = userTracks.find((item) => item && item.id === safeSettings.bgmTrack);
  if (safeSettings.bgmType === "custom") {
    return userTrack ? { id: userTrack.id, label: userTrack.name, labelEn: userTrack.name, type: "custom", src: userTrack.path, user: true } : null;
  }
  const type = NORMAL_BGM_TRACKS[safeSettings.bgmType] ? safeSettings.bgmType : "suspense";
  const trackId = isFinaleMode(mode) ? DYNAMIC_FINALE_TRACKS[type] : NORMAL_BGM_TRACKS[type];
  return BGM_TRACKS[trackId];
}

function resolveVoicePath(key, settings = {}) {
  const file = VOICE_FILES[key];
  if (!file) return "";
  let language = "zh";
  try {
    language = require("./i18n").getLanguage();
  } catch (error) {
    language = "zh";
  }
  const tone = ["warm", "calm", "clear"].includes(settings.voiceTone) ? settings.voiceTone : "warm";
  return `/subpackages/werewolf/assets/audio/voice/${language}/${tone}/${file}`;
}

function readBgmPosition(context) {
  const position = Number(context && context.currentTime);
  return Number.isFinite(position) && position >= 0 ? position : NaN;
}

function hasBgmProgressed(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return false;
  return current > previous + BGM_PROGRESS_EPSILON
    || current < previous - 0.5;
}

function clearBgmHealthCheck() {
  if (bgmHealthTimer) clearInterval(bgmHealthTimer);
  bgmHealthTimer = null;
  bgmLastPosition = NaN;
  bgmLastProgressAt = 0;
  bgmProbeGeneration += 1;
}

function resetBgmHealthBaseline(context = bgmContext, now = Date.now()) {
  bgmLastPosition = readBgmPosition(context);
  bgmLastProgressAt = now;
}

function foregroundAudioActive() {
  return Boolean(voiceContext || previewContext || effectContext);
}

function recoverStalledBgm(context) {
  if (!context || bgmContext !== context || !bgmRequested || !currentSettings || !currentSettings.bgmEnabled) return false;
  const settings = currentSettings;
  destroyBgmContext();
  const replacement = ensureBgmContext(settings);
  if (!replacement) {
    bgmRequested = false;
    return false;
  }
  bgmRequested = true;
  updateBgmMix(settings);
  return requestBgmPlayback(replacement);
}

function checkBgmHealth(context = bgmContext, now = Date.now()) {
  if (!context || bgmContext !== context || !bgmRequested || !currentSettings || !currentSettings.bgmEnabled) {
    clearBgmHealthCheck();
    return;
  }
  if (foregroundAudioActive()) {
    resetBgmHealthBaseline(context, now);
    return;
  }
  if (!bgmStarted && bgmPlayIssued) {
    if (now - bgmPlayIssuedAt >= BGM_STALL_THRESHOLD_MS) recoverStalledBgm(context);
    return;
  }
  if (context.paused === true) {
    bgmStarted = false;
    bgmPlayIssued = false;
    bgmPlayIssuedAt = 0;
    requestBgmPlayback(context);
    resetBgmHealthBaseline(context, now);
    return;
  }
  if (!bgmStarted) return;
  const position = readBgmPosition(context);
  if (!Number.isFinite(position)) return;
  if (!Number.isFinite(bgmLastPosition) || hasBgmProgressed(bgmLastPosition, position)) {
    bgmLastPosition = position;
    bgmLastProgressAt = now;
    return;
  }
  if (now - bgmLastProgressAt >= BGM_STALL_THRESHOLD_MS) recoverStalledBgm(context);
}

function startBgmHealthCheck(context) {
  clearBgmHealthCheck();
  resetBgmHealthBaseline(context);
  bgmHealthTimer = setInterval(() => checkBgmHealth(context), BGM_HEALTH_INTERVAL_MS);
  if (bgmHealthTimer && typeof bgmHealthTimer.unref === "function") bgmHealthTimer.unref();
}

function scheduleBgmProgressProbe(context = bgmContext) {
  if (!context || bgmContext !== context || !bgmStarted || !bgmRequested) return;
  const initialPosition = readBgmPosition(context);
  if (!Number.isFinite(initialPosition)) return;
  const generation = ++bgmProbeGeneration;
  const timer = setTimeout(() => {
    if (generation !== bgmProbeGeneration || bgmContext !== context || foregroundAudioActive()) return;
    if (!bgmRequested || !currentSettings || !currentSettings.bgmEnabled || !bgmStarted) return;
    if (context.paused === true) {
      bgmStarted = false;
      bgmPlayIssued = false;
      requestBgmPlayback(context);
      return;
    }
    const currentPosition = readBgmPosition(context);
    if (Number.isFinite(currentPosition) && !hasBgmProgressed(initialPosition, currentPosition)) {
      recoverStalledBgm(context);
    }
  }, BGM_PROGRESS_PROBE_MS);
  if (timer && typeof timer.unref === "function") timer.unref();
}

function destroyBgmContext() {
  if (!bgmContext) return;
  const context = bgmContext;
  bgmContext = null;
  clearBgmHealthCheck();
  try { context.stop(); } catch (error) { console.warn("Unable to stop background music", error); }
  try { context.destroy(); } catch (error) { console.warn("Unable to destroy background music", error); }
  bgmStarted = false;
  bgmPlayIssued = false;
  bgmPlayIssuedAt = 0;
  bgmRestartAtStart = false;
  activeTrackId = "";
}

function requestBgmPlayback(context = bgmContext) {
  if (!context || bgmContext !== context || !currentSettings || !currentSettings.bgmEnabled || !bgmRequested) return false;
  // Do not compete for audio focus while a foreground clip is active. Its
  // completion handler will perform the single BGM recovery check.
  if (voiceContext || previewContext || effectContext) return false;
  // A page can call its resume hook several times while a source is loading.
  // `paused` may remain true until onPlay fires, so it cannot by itself mean
  // the prior request failed. Never issue a second play while one is pending.
  // Replaying an active or loading InnerAudioContext can mute it on WeChat.
  const restartAtStart = bgmRestartAtStart;
  if (!restartAtStart && context.paused === false) return false;
  if (bgmPlayIssued && !bgmStarted) return false;
  if (!restartAtStart && bgmStarted && context.paused !== true) return false;
  updateBgmMix(currentSettings);
  if (restartAtStart && typeof context.seek === "function") {
    try { context.seek(0); } catch (error) { console.warn("Unable to rewind background music", error); }
  }
  bgmStarted = false;
  bgmPlayIssued = true;
  bgmPlayIssuedAt = Date.now();
  try {
    context.play();
    startBgmHealthCheck(context);
    bgmRestartAtStart = false;
    return true;
  } catch (error) {
    bgmPlayIssued = false;
    bgmPlayIssuedAt = 0;
    if (restartAtStart) bgmRestartAtStart = true;
    console.warn("Unable to start background music", error);
    return false;
  }
}

function resumeRequestedBgm() {
  if (!bgmRequested || !currentSettings || !currentSettings.bgmEnabled) return;
  requestBgmPlayback();
}

function bgmModeValues(settings) {
  const mode = effectiveBgmMode();
  const judgement = mode === "judgement" && (!settings || settings.dynamicBgmEnabled !== false);
  return {
    multiplier: previewDucking ? 0 : ((voiceDucking || effectDucking) ? VOICE_DUCK_MULTIPLIER : 1),
    playbackRate: judgement ? JUDGEMENT_PLAYBACK_RATE : 1,
  };
}

function getBgmVolume(settings) {
  const value = Number(settings && settings.bgmVolume);
  if (!Number.isFinite(value)) return DEFAULT_BGM_VOLUME;
  return Math.max(0, Math.min(1, value));
}

function updateBgmMix(settings = currentSettings) {
  if (!bgmContext || !settings) return;
  const mode = bgmModeValues(settings);
  bgmContext.volume = Math.max(0, Math.min(1, getBgmVolume(settings) * mode.multiplier));
  bgmContext.playbackRate = mode.playbackRate;
}

function ensureBgmContext(settings = currentSettings) {
  if (!wx.createInnerAudioContext) return null;
  const track = resolveTrack(settings);
  if (!track) return null;
  const trackId = track.id;
  if (bgmContext && activeTrackId === trackId) return bgmContext;
  // Do not leave an old preview muting the newly selected soundtrack.
  stopBgmPreview(false);
  destroyBgmContext();
  configureAudioOption();
  const context = wx.createInnerAudioContext();
  bgmContext = context;
  // Several WeChat runtimes stop bundled tracks at their 28-second boundary
  // even when `loop` is true. Own the loop so every natural end follows one
  // observable, testable rewind-and-play path.
  context.loop = false;
  context.obeyMuteSwitch = false;
  bgmRestartAtStart = false;
  activeTrackId = trackId;
  context.onCanplay(() => {
    if (bgmRequested && bgmContext === context) requestBgmPlayback(context);
  });
  context.onEnded(() => {
    if (bgmContext !== context || (bgmPlayIssued && !bgmStarted)) return;
    bgmStarted = false;
    bgmPlayIssued = false;
    bgmPlayIssuedAt = 0;
    bgmRestartAtStart = true;
    requestBgmPlayback(context);
  });
  context.onPlay(() => {
    if (bgmContext !== context) return;
    if (!bgmRequested || !currentSettings || !currentSettings.bgmEnabled) {
      bgmStarted = false;
      bgmPlayIssued = false;
      try { context.pause(); } catch (error) { console.warn("Unable to pause stale background playback", error); }
      return;
    }
    bgmStarted = true;
    bgmPlayIssued = false;
    bgmPlayIssuedAt = 0;
    bgmRestartAtStart = false;
    resumeBgmOnShow = false;
    startBgmHealthCheck(context);
    if (pendingFeedback && pendingFeedback.onPlay) pendingFeedback.onPlay(track);
    pendingFeedback = null;
  });
  if (context.onPause) {
    context.onPause(() => {
      if (bgmContext !== context) return;
      bgmStarted = false;
      bgmPlayIssued = false;
      bgmPlayIssuedAt = 0;
      requestBgmPlayback(context);
    });
  }
  if (context.onStop) {
    context.onStop(() => {
      if (bgmContext !== context) return;
      bgmStarted = false;
      bgmPlayIssued = false;
      bgmPlayIssuedAt = 0;
      bgmRestartAtStart = true;
      requestBgmPlayback(context);
    });
  }
  context.onError((error) => {
    if (bgmContext !== context) return;
    bgmRequested = false;
    resumeBgmOnShow = false;
    const feedback = pendingFeedback;
    pendingFeedback = null;
    destroyBgmContext();
    console.warn("背景音乐播放失败", error);
    if (feedback && feedback.onError) feedback.onError(error);
  });
  updateBgmMix(settings);
  context.src = track.src;
  return context;
}

function finishVoicePlayback(context, playbackId, error) {
  if (error) console.warn("Voice guidance playback failed", error);
  if (voiceContext !== context || playbackId !== voicePlaybackId) return;
  voiceContext = null;
  try { context.destroy(); } catch (destroyError) { console.warn("Unable to destroy voice context", destroyError); }
  voiceDucking = false;
  updateBgmMix(currentSettings);
  // Resume a reported pause immediately, then verify that a context still
  // claiming to play has an advancing playhead before trusting it.
  resumeRequestedBgm();
  scheduleBgmProgressProbe();
}

function stopVoicePlayback() {
  voicePlaybackId += 1;
  const context = voiceContext;
  voiceContext = null;
  voiceDucking = false;
  if (context) {
    try { context.stop(); } catch (error) { console.warn("Unable to stop voice context", error); }
    try { context.destroy(); } catch (error) { console.warn("Unable to destroy voice context", error); }
  }
  updateBgmMix(currentSettings);
}

function normalizeRuntimeSettings(settings) {
  const source = settings && typeof settings === "object" ? settings : {};
  return { ...source, bgmVolume: getBgmVolume(source) };
}

function updateBgmModeState(mode) {
  bgmMode = canonicalBgmMode(mode);
  if (bgmMode !== "paused") lastActiveBgmMode = bgmMode;
}

function applyAudioSettings(settings, options = {}) {
  currentSettings = normalizeRuntimeSettings(settings);
  if (options.mode) updateBgmModeState(options.mode);
  if (!currentSettings.bgmEnabled) {
    stopBgmPreview(false);
    bgmRequested = false;
    resumeBgmOnShow = false;
    voiceDucking = false;
    destroyBgmContext();
    return;
  }
  // Music is on by default and every enabled settings update is also a
  // recovery point after a page/context transition. Callers can opt out only
  // with the explicit `startBgm: false` flag.
  const shouldContinue = options.startBgm !== false || bgmStarted || bgmRequested;
  if (shouldContinue) bgmRequested = true;
  const bgm = ensureBgmContext(currentSettings);
  if (!bgm) {
    bgmRequested = false;
    resumeBgmOnShow = false;
    destroyBgmContext();
    if (settings && settings.bgmEnabled && options.onError) options.onError({ errMsg: "请先导入并选择本地音乐" });
    return;
  }
  updateBgmMix(currentSettings);
  if (shouldContinue) {
    // Keep the toggle's error callback alive across page-level health checks.
    // Page hooks intentionally pass no callbacks; replacing a pending
    // callback there would leave the corner icon enabled after a decoder or
    // source error with no way for the UI to reconcile its state.
    if (options.onPlay || options.onError) pendingFeedback = options;
    requestBgmPlayback(bgm);
  }
}

function setBgmMode(mode, settings = currentSettings) {
  currentSettings = normalizeRuntimeSettings(settings || currentSettings);
  updateBgmModeState(mode);
  if (!currentSettings || !currentSettings.bgmEnabled) return;
  const nextTrack = resolveTrack(currentSettings);
  const needsRecovery = !bgmContext || !bgmStarted || (nextTrack && nextTrack.id !== activeTrackId);
  if (needsRecovery) {
    applyAudioSettings(currentSettings, { startBgm: true });
  }
  updateBgmMix(currentSettings);
}

function stopBgmPreview(resume = true) {
  previewRequestId += 1;
  const context = previewContext;
  previewContext = null;
  if (context) {
    try { context.stop(); } catch (error) { console.warn("Unable to stop music preview", error); }
    try { context.destroy(); } catch (error) { console.warn("Unable to destroy music preview", error); }
  }
  previewDucking = false;
  updateBgmMix(currentSettings);
  if (resume) {
    resumeRequestedBgm();
    scheduleBgmProgressProbe();
  }
}

function previewBgm(settings, options = {}) {
  if (!wx.createInnerAudioContext) {
    if (options.onError) options.onError({ errMsg: "当前基础库不支持音频播放" });
    return;
  }
  configureAudioOption();
  stopBgmPreview(false);
  const track = resolveTrack(settings, options.mode || "normal");
  if (!track) {
    resumeRequestedBgm();
    if (options.onError) options.onError({ errMsg: "请先导入并选择本地音乐" });
    return;
  }
  const requestId = ++previewRequestId;
  let settled = false;
  let playIssued = false;
  previewContext = wx.createInnerAudioContext();
  const context = previewContext;
  previewContext.obeyMuteSwitch = false;
  previewContext.volume = getBgmVolume(settings);
  previewDucking = true;
  updateBgmMix(currentSettings);
  previewContext.onCanplay(() => {
    if (playIssued || requestId !== previewRequestId || previewContext !== context) return;
    playIssued = true;
    context.play();
  });
  previewContext.onPlay(() => {
    if (settled || requestId !== previewRequestId) return;
    settled = true;
    if (options.onPlay) options.onPlay(track);
  });
  previewContext.onError((error) => {
    if (requestId !== previewRequestId || previewContext !== context) return;
    settled = true;
    console.warn("音乐试听失败", error);
    stopBgmPreview();
    if (options.onError) options.onError(error);
  });
  previewContext.onEnded(() => {
    if (requestId === previewRequestId && previewContext === context) stopBgmPreview();
  });
  previewContext.src = track.src;
  setTimeout(() => {
    if (settled || requestId !== previewRequestId) return;
    settled = true;
    if (previewContext === context) stopBgmPreview();
    if (options.onError) options.onError({ errMsg: "音频加载超时或本地文件不存在" });
  }, 4000);
  setTimeout(() => {
    if (requestId !== previewRequestId || previewContext !== context) return;
    stopBgmPreview();
  }, 12000);
}

function playVoice(key, settings = currentSettings) {
  const voicePath = resolveVoicePath(key, settings || {});
  if (!settings || !settings.voiceEnabled || !voicePath) return;
  currentSettings = normalizeRuntimeSettings(settings);
  stopVoicePlayback();
  if (!wx.createInnerAudioContext) return;
  configureAudioOption();
  const playbackId = ++voicePlaybackId;
  const context = wx.createInnerAudioContext();
  voiceContext = context;
  voiceDucking = Boolean(bgmContext && currentSettings.bgmEnabled);
  context.obeyMuteSwitch = false;
  context.onEnded(() => finishVoicePlayback(context, playbackId));
  if (context.onStop) context.onStop(() => finishVoicePlayback(context, playbackId));
  context.onError((error) => finishVoicePlayback(context, playbackId, error));
  context.src = voicePath;
  updateBgmMix(currentSettings);
  context.play();
}

function playAnswerVoice(answerId, settings) {
  playVoice(ANSWER_VOICE_KEYS[answerId], settings);
}

function playEasterEgg(key, settings = currentSettings) {
  if (!settings || !settings.easterEggEnabled || !EASTER_EGG_PATHS[key]) return false;
  const now = Date.now();
  if (now - lastEasterAt < 2500 || !wx.createInnerAudioContext) return false;
  lastEasterAt = now;
  currentSettings = normalizeRuntimeSettings(settings);
  configureAudioOption();
  if (effectContext) {
    stopEffectPlayback(false);
  }
  effectDucking = Boolean(bgmContext && currentSettings.bgmEnabled && bgmRequested);
  updateBgmMix(currentSettings);
  effectContext = wx.createInnerAudioContext();
  const context = effectContext;
  effectContext.obeyMuteSwitch = false;
  effectContext.volume = Math.min(0.9, Math.max(0.35, getBgmVolume(settings) + 0.2));
  effectContext.onEnded(() => {
    if (effectContext !== context) return;
    finishEffectPlayback(context);
  });
  if (effectContext.onStop) effectContext.onStop(() => finishEffectPlayback(context));
  effectContext.onError((error) => {
    console.warn("彩蛋音效播放失败", error);
    if (effectContext !== context) return;
    finishEffectPlayback(context);
  });
  effectContext.src = EASTER_EGG_PATHS[key];
  effectContext.play();
  return true;
}

function finishEffectPlayback(context) {
  if (effectContext !== context) return;
  effectContext = null;
  effectDucking = false;
  try { context.destroy(); } catch (error) { console.warn("Unable to destroy result effect", error); }
  updateBgmMix(currentSettings);
  resumeRequestedBgm();
  scheduleBgmProgressProbe();
}

function stopEffectPlayback(resume = true) {
  const context = effectContext;
  effectContext = null;
  effectDucking = false;
  if (context) {
    try { context.stop(); } catch (error) { console.warn("Unable to stop result effect", error); }
    try { context.destroy(); } catch (error) { console.warn("Unable to destroy result effect", error); }
  }
  updateBgmMix(currentSettings);
  if (resume) {
    resumeRequestedBgm();
    scheduleBgmProgressProbe();
  }
}

function pauseBgm() {
  resumeBgmOnShow = Boolean(bgmRequested || bgmStarted);
  bgmRequested = false;
  clearBgmHealthCheck();
  // onPlay can arrive after an application/page visibility transition. A
  // play-issued context must be paused too, otherwise it may begin playing
  // while the mini program is already in the background.
  if (bgmContext && (bgmStarted || bgmPlayIssued)) {
    try { bgmContext.pause(); } catch (error) { console.warn("Unable to pause background music", error); }
  }
  bgmStarted = false;
  bgmPlayIssued = false;
  bgmPlayIssuedAt = 0;
  stopVoicePlayback();
  stopBgmPreview(false);
  stopEffectPlayback(false);
}

function resumeBgm(settings = currentSettings) {
  if (!settings || !settings.bgmEnabled || !resumeBgmOnShow) return;
  currentSettings = normalizeRuntimeSettings(settings);
  const bgm = ensureBgmContext(currentSettings);
  if (!bgm) {
    resumeBgmOnShow = false;
    return;
  }
  bgmRequested = true;
  resumeBgmOnShow = false;
  updateBgmMix(currentSettings);
  requestBgmPlayback(bgm);
}

function stopAllAudio() {
  stopVoicePlayback();
  destroyBgmContext();
  activeTrackId = "";
  stopBgmPreview(false);
  stopEffectPlayback(false);
  bgmRequested = false;
  bgmStarted = false;
  bgmPlayIssued = false;
  bgmPlayIssuedAt = 0;
  resumeBgmOnShow = false;
  bgmMode = "normal";
  lastActiveBgmMode = "normal";
  voiceDucking = false;
  previewDucking = false;
  effectDucking = false;
}

module.exports = {
  ANSWER_VOICE_KEYS,
  BGM_TRACKS,
  EASTER_EGG_PATHS,
  applyAudioSettings,
  pauseBgm,
  playAnswerVoice,
  playEasterEgg,
  playVoice,
  previewBgm,
  resolveBgmTrack: resolveTrack,
  resumeBgm,
  setBgmMode,
  stopBgmPreview,
  stopAllAudio,
};


