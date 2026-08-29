const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const PAGE_PATH = "miniprogram/subpackages/werewolf/index.js";

function loadPage() {
  let definition = null;
  let stopCalls = 0;
  const modules = {
    "../../utils/session": { clearGame() {}, loadGame() { return null; } },
    "../../utils/audio": {
      applyAudioSettings() {},
      setBgmMode() {},
      stopAllAudio() { stopCalls += 1; },
    },
    "../../utils/preferences": { loadAdvancedSettings() { return {}; } },
    "../../utils/gameFlow": { getGameProgressLabel() { return ""; }, getGameRoute() { return ""; } },
    "../../utils/i18n": {
      getLanguage() { return "zh"; },
      setLanguage() { return "zh"; },
      setNavigationTitle() {},
    },
    "../../utils/layout": { getCustomNavigationMetrics() { return { top: 0, height: 0, reservedRight: 0 }; } },
    "../../utils/companion": { closeRoom() {}, isCompanionGame() { return false; } },
  };
  vm.runInNewContext(fs.readFileSync(PAGE_PATH, "utf8"), {
    Page(value) { definition = value; },
    Promise,
    console,
    require(name) { return modules[name]; },
    wx: {},
  }, { filename: PAGE_PATH });
  return { definition, getStopCalls: () => stopCalls };
}

test("system back unload stops game audio before returning to Sol.Box", () => {
  const { definition, getStopCalls } = loadPage();

  definition.onUnload();

  assert.equal(getStopCalls(), 1);
});


