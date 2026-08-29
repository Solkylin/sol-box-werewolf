const test = require("node:test");
const assert = require("node:assert/strict");
const { ROLE } = require("../miniprogram/utils/constants");
const {
  createGame,
  recommendedWolfCount,
  resolveSeerHunt,
  resolveWolfHunt,
} = require("../miniprogram/utils/gameEngine");
const { CATEGORY_BANK, ENGLISH_CATEGORY_BANK, ENGLISH_WORD_BANK, WORD_BANK, sampleWords } = require("../miniprogram/utils/wordBank");
const {
  addCustomWords,
  chooseWordFile,
  deleteCustomWord,
  getEligibleCustomWords,
  loadCustomWords,
  parseCustomWordText,
  updateCustomWordCategory,
  updateCustomWordLanguage,
} = require("../miniprogram/utils/customWords");
const { isValidGame, loadGame, loadWordFeedback, rateWord } = require("../miniprogram/utils/session");
const { normalizeAdvancedSettings } = require("../miniprogram/utils/preferences");
const { applyAudioSettings, resolveBgmTrack, stopAllAudio } = require("../miniprogram/utils/audio");
const { getCustomNavigationMetrics } = require("../miniprogram/utils/layout");
const { getGameProgressLabel, getGameRoute } = require("../miniprogram/utils/gameFlow");

const fixedRandom = () => 0.42;

test("recommended wolf count follows the 4-6 / 7-10 rule", () => {
  assert.equal(recommendedWolfCount(4), 1);
  assert.equal(recommendedWolfCount(6), 1);
  assert.equal(recommendedWolfCount(7), 2);
  assert.equal(recommendedWolfCount(10), 2);
});

test("creates a valid four-player game", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
    durationSec: 240,
  }, fixedRandom);
  const roles = game.players.map((player) => player.role);
  assert.equal(roles.filter((role) => role === ROLE.SEER).length, 1);
  assert.equal(roles.filter((role) => role === ROLE.WEREWOLF).length, 1);
  assert.equal(roles.filter((role) => role === ROLE.VILLAGER).length, 2);
  assert.equal(game.players.filter((player) => player.isMayor).length, 1);
});

test("English games use English player labels", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
    language: "en",
  }, fixedRandom);
  assert.equal(game.config.language, "en");
  assert.equal(game.players[0].name, "Player 1");
});

test("uses five minutes when duration is omitted", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
  }, fixedRandom);
  assert.equal(game.config.durationSec, 300);
  assert.equal(game.config.wordSource, "mixed");
});

test("creates two werewolves for a seven-player configuration", () => {
  const game = createGame({
    playerCount: 7,
    wolfCount: 2,
    mayorIndex: 3,
    difficulty: "medium",
    durationSec: 240,
  }, fixedRandom);
  assert.equal(game.players.filter((player) => player.role === ROLE.WEREWOLF).length, 2);
  assert.equal(game.players.find((player) => player.isMayor).seat, 4);
});

test("accepts custom 30-second duration steps and rejects invalid durations", () => {
  const config = {
    playerCount: 6,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "medium",
  };
  assert.equal(createGame({ ...config, durationSec: 90 }, fixedRandom).config.durationSec, 90);
  assert.throws(() => createGame({ ...config, durationSec: 45 }, fixedRandom));
  assert.throws(() => createGame({ ...config, durationSec: 930 }, fixedRandom));
});

test("seer and wolf hunts resolve both victory paths", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
    durationSec: 240,
  }, fixedRandom);
  const seer = game.players.find((player) => player.role === ROLE.SEER);
  const wolf = game.players.find((player) => player.role === ROLE.WEREWOLF);
  assert.equal(resolveSeerHunt(game, seer.id).winner, "werewolves");
  assert.equal(resolveWolfHunt(game, wolf.id).winner, "village");
});

test("word sampling returns unique candidates and honors exclusions", () => {
  const words = sampleWords("superEasy", 6, ["苹果"], fixedRandom);
  assert.equal(words.length, 6);
  assert.equal(new Set(words).size, 6);
  assert.equal(words.includes("苹果"), false);
});

test("custom-only sampling respects custom categories and general entries", () => {
  const customWords = [
    { id: "1", word: "自定义人物", category: "peopleHistory" },
    { id: "2", word: "自定义热梗", category: "internet" },
    { id: "3", word: "自定义通用", category: "general" },
  ];
  const words = sampleWords("easy", 6, [], fixedRandom, {
    sourceMode: "custom",
    theme: "internet",
    customWords,
  });
  assert.deepEqual(new Set(words), new Set(["自定义热梗", "自定义通用"]));
});

test("custom sampling honors the requested language even when called without page pre-filtering", () => {
  const customWords = [
    { id: "zh-1", word: "中文暗号", category: "general", language: "zh" },
    { id: "en-1", word: "English clue", category: "general", language: "en" },
  ];
  const englishWords = sampleWords("easy", 6, [], fixedRandom, {
    sourceMode: "custom",
    theme: "mixed",
    language: "en",
    customWords,
  });
  const chineseWords = sampleWords("easy", 6, [], fixedRandom, {
    sourceMode: "custom",
    theme: "mixed",
    language: "zh",
    customWords,
  });
  assert.deepEqual(englishWords, ["English clue"]);
  assert.deepEqual(chineseWords, ["中文暗号"]);
});

test("custom sampling uses all fresh words before recently used fallbacks", () => {
  const customWords = [
    { id: "1", word: "新词一", category: "general" },
    { id: "2", word: "新词二", category: "general" },
    { id: "3", word: "最近用过", category: "general" },
  ];
  const words = sampleWords("easy", 2, ["最近用过"], () => 0.999, {
    sourceMode: "custom",
    theme: "mixed",
    customWords,
  });
  assert.deepEqual(new Set(words), new Set(["新词一", "新词二"]));
});

test("mixed sampling visibly includes up to two custom words", () => {
  const customWords = [
    { id: "1", word: "家庭暗号一", category: "general" },
    { id: "2", word: "家庭暗号二", category: "dailyLife" },
    { id: "3", word: "家庭暗号三", category: "internet" },
  ];
  const words = sampleWords("easy", 6, [], fixedRandom, {
    sourceMode: "mixed",
    theme: "mixed",
    customWords,
  });
  assert.equal(words.length, 6);
  assert.equal(words.filter((word) => word.startsWith("家庭暗号")).length, 2);
  assert.equal(new Set(words).size, 6);
});

test("custom library parses, categorizes, edits and deletes local entries", () => {
  const previousWx = global.wx;
  const storage = {};
  global.wx = {
    getStorageSync: (key) => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    removeStorageSync: (key) => { delete storage[key]; },
  };
  const parsed = parseCustomWordText("故宫\n兵马俑，故宫；量子猫");
  const result = addCustomWords(parsed, "peopleHistory");
  assert.equal(result.added, 3);
  assert.equal(result.duplicates, 1);
  let words = loadCustomWords();
  assert.equal(getEligibleCustomWords(words, "peopleHistory").length, 3);
  words = updateCustomWordCategory(words[0].id, "knowledge");
  assert.equal(words[0].category, "knowledge");
  words = deleteCustomWord(words[0].id);
  assert.equal(words.length, 2);
  addCustomWords(["break the ice"], "dailyLife", "en");
  addCustomWords(["same"], "dailyLife", "zh");
  addCustomWords(["same"], "dailyLife", "en");
  words = loadCustomWords();
  assert.equal(getEligibleCustomWords(words, "dailyLife", "en").length, 2);
  assert.equal(getEligibleCustomWords(words, "dailyLife", "zh").some((item) => item.word === "break the ice"), false);
  const sharedChinese = words.find((item) => item.word === "same" && item.language === "zh");
  words = updateCustomWordLanguage(sharedChinese.id, "en");
  assert.equal(words.filter((item) => item.word === "same").length, 2);
  assert.ok(words.some((item) => item.word === "same" && item.language === "zh"));
  global.wx = previousWx;
});

test("custom word import enforces the 128 KB limit using decoded text bytes", () => {
  const previousWx = global.wx;
  let failure;
  global.wx = {
    chooseMessageFile({ success }) {
      success({ tempFiles: [{ name: "words.txt", size: 1, path: "/tmp/words.txt" }] });
    },
    getFileSystemManager() {
      return {
        readFile({ success }) {
          success({ data: "词".repeat(Math.ceil(128 * 1024 / 3) + 1) });
        },
      };
    },
  };
  try {
    chooseWordFile({ fail: (error) => { failure = error; } });
  } finally {
    global.wx = previousWx;
  }
  assert.match(failure && failure.message, /128 KB/);
});

test("invalid saved games are rejected before pages can dereference them", () => {
  const previousWx = global.wx;
  const previousWarn = console.warn;
  console.warn = () => {};
  let stored = { phase: "play", config: {}, players: [] };
  let removed = false;
  global.wx = {
    getStorageSync: () => stored,
    removeStorageSync: () => { stored = null; removed = true; },
  };
  assert.equal(isValidGame(stored), false);
  assert.equal(loadGame(), null);
  assert.equal(removed, true);
  console.warn = previousWarn;
  global.wx = previousWx;
});

test("saved-game validation rejects unsafe phase-specific fields", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
  }, fixedRandom);
  assert.equal(isValidGame(game), true);

  const invalidReveal = { ...game, revealIndex: game.players.length };
  assert.equal(isValidGame(invalidReveal), false);

  const missingWord = { ...game, phase: "play", selectedWord: "" };
  assert.equal(isValidGame(missingWord), false);
  assert.equal(isValidGame({ ...game, config: { ...game.config, durationSec: undefined } }), false);
  assert.equal(isValidGame({ ...game, answerHistory: null }), false);
  assert.equal(isValidGame({ ...game, players: game.players.map((player) => ({ ...player, role: "villager" })) }), false);
  assert.equal(isValidGame({ ...game, phase: "play", selectedWord: "故宫", deadline: 0 }), false);
  assert.equal(isValidGame({ ...game, phase: "play", selectedWord: "故宫", deadline: Date.now() + 1000 }), true);

  const wolf = game.players.find((player) => player.role === ROLE.WEREWOLF);
  const validResult = {
    ...game,
    phase: "result",
    selectedWord: "故宫",
    outcome: { winner: "village", reason: "wolfFound", targetId: wolf.id },
  };
  assert.equal(isValidGame(validResult), true);
  assert.equal(isValidGame({ ...validResult, outcome: { ...validResult.outcome, winner: "werewolves" } }), false);
  assert.equal(isValidGame({ ...validResult, outcome: { ...validResult.outcome, targetId: "missing" } }), false);
});

test("theme packs constrain candidates while keeping them unique", () => {
  const internetWords = sampleWords("easy", 6, [], fixedRandom, { theme: "internet" });
  assert.equal(internetWords.length, 6);
  assert.equal(new Set(internetWords).size, 6);
  assert.ok(internetWords.every((word) => CATEGORY_BANK.easy.internetCulture.includes(word)));
});

test("each difficulty has a broad categorized bank and balanced candidates", () => {
  for (const [difficulty, categoryMap] of Object.entries(CATEGORY_BANK)) {
    const categories = Object.values(categoryMap);
    assert.ok(categories.flat().length >= 130);
    const words = sampleWords(difficulty, 6, [], fixedRandom);
    const representedCategories = categories.filter((category) => category.some((word) => words.includes(word)));
    assert.equal(representedCategories.length, 6);
  }
});

test("word bank contains at least 1000 globally unique, compact entries", () => {
  const words = Object.values(WORD_BANK).flat();
  assert.ok(words.length >= 1000);
  assert.equal(new Set(words).size, words.length);
  assert.ok(words.every((word) => Array.from(word).length <= 8));
});

test("English mode uses a large English-only categorized corpus", () => {
  const words = Object.values(ENGLISH_WORD_BANK).flat();
  assert.ok(words.length >= 500);
  assert.equal(new Set(words.map((word) => word.toLocaleLowerCase())).size, words.length);
  assert.equal(Object.keys(ENGLISH_CATEGORY_BANK).length, 5);
  const sample = sampleWords("medium", 6, [], fixedRandom, { language: "en", theme: "mixed" });
  assert.equal(sample.length, 6);
  assert.ok(sample.every((word) => /^[\x00-\x7F\u00C0-\u024F]+$/.test(word)));
});

test("advanced settings are normalized into safe ranges", () => {
  const settings = normalizeAdvancedSettings({
    autoNightEnabled: true,
    nightStepSec: 99,
    bgmVolume: 2,
    hapticsEnabled: false,
    keepScreenOn: false,
  });
  assert.equal(settings.nightRevealSec, 10);
  assert.equal(settings.nightTransitionSec, 3);
  assert.equal(settings.bgmVolume, 0.8);
  assert.equal(settings.bgmType, "suspense");
  assert.equal(settings.bgmTrack, "midnightPulse");
  assert.equal(settings.dynamicBgmEnabled, true);
  assert.equal(settings.easterEggEnabled, false);
  assert.equal(settings.questionTrackingEnabled, false);
  assert.equal(settings.hapticsEnabled, false);
  assert.equal(settings.keepScreenOn, false);
  assert.doesNotThrow(() => normalizeAdvancedSettings(null));
  assert.equal(normalizeAdvancedSettings(null).bgmTrack, "midnightPulse");
  assert.equal(normalizeAdvancedSettings({ questionTrackingEnabled: true }).questionTrackingEnabled, true);
});

test("custom music metadata and voice tone survive normalization", () => {
  const settings = normalizeAdvancedSettings({
    bgmType: "custom",
    bgmTrack: "user-1",
    voiceTone: "calm",
    userTracks: [{ id: "user-1", name: "Detective.mp3", path: "wxfile://user/detective.mp3", size: 1234 }],
  });
  assert.equal(settings.bgmTrack, "user-1");
  assert.equal(settings.userTracks.length, 1);
  assert.equal(settings.voiceTone, "calm");
});

test("missing custom music falls back to an enabled bundled track", () => {
  const settings = normalizeAdvancedSettings({
    bgmEnabled: true,
    bgmType: "custom",
    bgmTrack: "missing",
    userTracks: [],
  });
  assert.equal(settings.bgmEnabled, true);
  assert.equal(settings.bgmType, "suspense");
  assert.equal(settings.bgmTrack, "midnightPulse");
});

test("fixed music moods always use A normally and B in the final minute", () => {
  const settings = normalizeAdvancedSettings({
    bgmType: "mystery",
    bgmTrack: "fogCorridor",
    dynamicBgmEnabled: false,
  });
  assert.equal(settings.bgmTrack, "quietInvestigation");
  assert.equal(resolveBgmTrack(settings, "normal").id, "quietInvestigation");
  assert.equal(resolveBgmTrack(settings, "finalMinute").id, "fogCorridor");
  assert.equal(resolveBgmTrack(settings, "judgement").id, "fogCorridor");
});

test("starting fixed background music initializes without preview-only options", () => {
  const previousWx = global.wx;
  const context = {
    destroy() {},
    onCanplay(handler) { this.canplayHandler = handler; },
    onEnded() {},
    onError() {},
    onPlay() {},
    pause() {},
    play() {},
    stop() {},
  };
  global.wx = {
    createInnerAudioContext: () => context,
    setInnerAudioOption() {},
  };
  const settings = normalizeAdvancedSettings({ bgmEnabled: true, bgmType: "suspense" });
  assert.doesNotThrow(() => applyAudioSettings(settings, { startBgm: true }));
  assert.equal(context.src, "/subpackages/werewolf/assets/audio/bgm/midnight-pulse.mp3");
  stopAllAudio();
  global.wx = previousWx;
});

test("saved game phases map to resume routes and bilingual status text", () => {
  assert.equal(getGameRoute({ phase: "play" }), "/subpackages/werewolf/play/index");
  assert.equal(getGameRoute({ phase: "seerHunt" }), "/subpackages/werewolf/judgement/index");
  assert.equal(getGameRoute({ phase: "onlineLobby" }), "/subpackages/werewolf/online-host/index");
  assert.equal(getGameRoute({ phase: "onlineRoles" }), "/subpackages/werewolf/online-host/index");
  assert.equal(getGameProgressLabel({ phase: "night" }, "zh"), "正在进行夜间流程");
  assert.equal(getGameProgressLabel({ phase: "onlineLobby" }, "zh"), "正在等待玩家加入");
  assert.equal(getGameProgressLabel({ phase: "result" }, "en"), "Previous result is still available");
});

test("saved-game validation rejects malformed answer history before result rendering", () => {
  const game = createGame({
    playerCount: 4,
    wolfCount: 1,
    mayorIndex: 0,
    difficulty: "easy",
  }, fixedRandom);
  const wolf = game.players.find((player) => player.role === ROLE.WEREWOLF);
  const result = {
    ...game,
    phase: "result",
    selectedWord: "故宫",
    outcome: { winner: "village", reason: "wolfFound", targetId: wolf.id },
    answerHistory: [null],
  };
  assert.equal(isValidGame(result), false);
  assert.equal(isValidGame({ ...result, answerHistory: [{ answerId: "__proto__" }] }), false);
});

test("word feedback safely stores property-like custom words", () => {
  const previousWx = global.wx;
  const storage = {};
  global.wx = {
    getStorageSync: (key) => storage[key],
    setStorageSync: (key, value) => { storage[key] = JSON.parse(JSON.stringify(value)); },
  };
  try {
    assert.equal(rateWord("__proto__", "good").count, 1);
    assert.equal(rateWord("constructor", "tooHard").ratings.tooHard, 1);
    const feedback = loadWordFeedback();
    assert.equal(Object.prototype.hasOwnProperty.call(feedback, "__proto__"), true);
    assert.equal(feedback.__proto__.lastRating, "good");
    assert.equal(feedback.constructor.lastRating, "tooHard");
  } finally {
    global.wx = previousWx;
  }
});

test("custom navigation uses the real WeChat capsule rectangle", () => {
  const previousWx = global.wx;
  global.wx = {
    getWindowInfo: () => ({ windowWidth: 390, statusBarHeight: 47 }),
    getMenuButtonBoundingClientRect: () => ({ top: 54, left: 286, width: 87, height: 32 }),
  };
  const metrics = getCustomNavigationMetrics();
  global.wx = previousWx;
  assert.deepEqual(metrics, { top: 54, height: 32, reservedRight: 112 });
});

test("custom navigation falls back when device metrics are temporarily unavailable", () => {
  const previousWx = global.wx;
  global.wx = {
    getWindowInfo() { throw new Error("temporarily unavailable"); },
    getSystemInfoSync() { throw new Error("temporarily unavailable"); },
  };
  try {
    assert.deepEqual(getCustomNavigationMetrics(), { top: 26, height: 32, reservedRight: 104 });
  } finally {
    global.wx = previousWx;
  }
});


