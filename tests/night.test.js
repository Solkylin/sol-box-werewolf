const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadNightPage(syncGame = () => {}) {
  const source = fs.readFileSync("miniprogram/subpackages/werewolf/night/index.js", "utf8");
  let page = null;
  const modules = {
    "../../../utils/session": { loadGame() {}, saveGame() {} },
    "../../../utils/audio": { playVoice() {} },
    "../../../utils/preferences": { loadAdvancedSettings() { return {}; }, normalizeAdvancedSettings(value) { return value; } },
    "../../../utils/i18n": { getLanguage() { return "zh"; }, setNavigationTitle() {} },
    "../../../utils/companion": { isCompanionGame() { return true; }, syncGame },
    "../../../utils/constants": { ROLE: { SEER: "seer", WEREWOLF: "werewolf", VILLAGER: "villager" } },
  };
  vm.runInNewContext(source, {
    require: (name) => modules[name],
    Page: (definition) => { page = definition; },
    setInterval: () => 1,
    clearInterval() {},
    setTimeout() {},
    wx: { redirectTo() {}, showToast() {} },
  });
  return page;
}

function createPageContext(data) {
  return {
    data,
    setData(update) { this.data = { ...this.data, ...update }; },
    scheduleAutoStep() {},
    clearAutoTimer() {},
    startPlay() {},
  };
}

test("automatic night starts without a reference error and refreshes the host word permission", () => {
  const page = loadNightPage();
  const context = createPageContext({
    game: { players: [{ isMayor: true, role: "seer" }], nightStep: 0 },
    step: 0,
    stepData: { canReveal: false },
    isEnglish: false,
    advancedSettings: {},
    autoRunning: false,
    showWord: false,
    hostCanViewCurrentWord: false,
  });

  assert.doesNotThrow(() => page.startAutoNight.call(context));
  assert.equal(context.data.autoRunning, true);
  assert.equal(context.data.hostCanViewCurrentWord, false);

  page.advanceAuto.call(context);
  assert.equal(context.data.step, 1);
  assert.equal(context.data.hostCanViewCurrentWord, true);
});

test("automatic night pauses in the background and resumes with the remaining seconds", () => {
  const page = loadNightPage();
  let cleared = 0;
  let resumedWith = 0;
  const context = {
    data: { autoRunning: true, countdown: 4 },
    setData(update) { this.data = { ...this.data, ...update }; },
    clearAutoTimer() { cleared += 1; },
    scheduleAutoStep(seconds) { resumedWith = seconds; },
  };

  page.onHide.call(context);
  assert.equal(context.autoPaused, true);
  assert.equal(cleared, 1);

  page.onShow.call(context);
  assert.equal(context.autoPaused, false);
  assert.equal(resumedWith, 4);
});

test("a failed companion start-play sync releases the night transition lock", async () => {
  const page = loadNightPage(() => Promise.reject(new Error("network unavailable")));
  const context = {
    data: {
      game: { mode: "companion", phase: "night", config: { durationSec: 300 }, roomClockOffsetMs: 0 },
      isEnglish: true,
      autoRunning: true,
      countdown: 5,
    },
    setData(update) { this.data = { ...this.data, ...update }; },
    clearAutoTimer() {},
  };

  await assert.doesNotReject(page.startPlay.call(context));
  assert.equal(context.transitioning, false);
  assert.equal(context.data.autoRunning, false);
});

test("night reveal layout uses the available height and keeps the word readable", () => {
  const styles = fs.readFileSync("miniprogram/subpackages/werewolf/night/index.wxss", "utf8");

  assert.match(styles, /\.secret-word\s*\{[\s\S]*?flex:\s*1\s+1\s+auto;[\s\S]*?min-height:\s*360rpx;/);
  assert.match(styles, /\.online-secret\s*\{\s*min-height:\s*360rpx;\s*padding:/);
  assert.match(styles, /\.online-secret\s+\.word-short\s*\{\s*font-size:\s*112rpx;/);
  assert.match(styles, /\.online-secret\s+\.word-extra-long\s*\{\s*font-size:\s*34rpx;/);
  assert.match(styles, /overflow-wrap:\s*anywhere;/);
  assert.match(styles, /word-break:\s*break-all;/);

  assert.match(styles, /\.secret-columns\s*\{[\s\S]*?flex:\s*1\s+1\s+auto;[\s\S]*?min-height:\s*430rpx;/);
  assert.match(styles, /\.secret-facing\s*\{[\s\S]*?width:\s*360rpx;[\s\S]*?height:\s*210rpx;/);
  assert.match(styles, /\.secret-facing\s+\.word-short\s*\{\s*font-size:\s*70rpx;/);
  assert.match(styles, /\.secret-facing\s+\.word-extra-long\s*\{\s*font-size:\s*28rpx;/);

  const shortScreen = styles.slice(styles.indexOf("@media (max-height: 700px)"));
  assert.match(shortScreen, /\.online-secret\s+\.word-short\s*\{\s*font-size:\s*100rpx;/);
  assert.match(shortScreen, /\.secret-facing\s+\.word-extra-long\s*\{\s*font-size:\s*26rpx;/);
});


