const CUSTOM_WORDS_KEY = "werewolf-village:custom-words:v1";
const WORD_SOURCE_KEY = "werewolf-village:word-source";
const MAX_CUSTOM_WORDS = 500;
const MAX_WORD_LENGTH_ZH = 12;
const MAX_WORD_LENGTH_EN = 40;
const MAX_IMPORT_SIZE = 128 * 1024;
const privacy = require("./privacy") || {};
const requirePrivacyAuthorize = privacy.requirePrivacyAuthorize || (() => Promise.resolve({ authorized: true, supported: false }));
const hasPrivacyAuthorizationSupport = privacy.hasPrivacyAuthorizationSupport || (() => false);

let volatileCustomWords = null;
let volatileWordSource = null;
let storageWarningShown = false;

function reportStorageFailure(error) {
  console.error("Custom word storage is unavailable", error);
  if (storageWarningShown) return;
  storageWarningShown = true;
  try {
    if (wx.showToast) wx.showToast({ title: "存储不可用，本次词库修改仅临时保留", icon: "none", duration: 3200 });
  } catch (toastError) {
    console.warn("Unable to show custom word storage warning", toastError);
  }
}

const CUSTOM_WORD_CATEGORIES = Object.freeze([
  { id: "general", name: "其他综合", nameEn: "General" },
  { id: "peopleHistory", name: "人物历史", nameEn: "People & History" },
  { id: "geography", name: "城市地理", nameEn: "Cities & Geography" },
  { id: "knowledge", name: "学科知识", nameEn: "Knowledge" },
  { id: "dailyLife", name: "生活百科", nameEn: "Daily Life" },
  { id: "internet", name: "互联网梗", nameEn: "Internet Culture" },
]);

const CATEGORY_IDS = CUSTOM_WORD_CATEGORIES.map((item) => item.id);
const WORD_SOURCES = Object.freeze([
  { id: "builtin", name: "内置词库", nameEn: "Built-in", description: "只使用官方内置题库", descriptionEn: "Use only the built-in library" },
  { id: "mixed", name: "混合抽取", nameEn: "Mixed", description: "每批优先混入最多 2 个自建词", descriptionEn: "Adds up to 2 custom words per set" },
  { id: "custom", name: "仅自建库", nameEn: "Custom Only", description: "候选词全部来自本机自建词库", descriptionEn: "Draw only from your local library" },
]);

function normalizeWordText(value) {
  return String(value == null ? "" : value)
    .replace(/^\uFEFF/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”']+|["“”']+$/g, "")
    .trim();
}

function parseCustomWordText(text) {
  return String(text || "")
    .split(/[\n\r\t,，;；]+/)
    .map(normalizeWordText)
    .filter(Boolean);
}

function utf8ByteLength(value) {
  const encoded = encodeURIComponent(String(value == null ? "" : value));
  return encoded.replace(/%[0-9A-F]{2}|./gi, "x").length;
}

function normalizeCategory(category) {
  return CATEGORY_IDS.includes(category) ? category : "general";
}

function normalizeLanguage(language) {
  return language === "en" ? "en" : "zh";
}

function getMaxWordLength(language) {
  return normalizeLanguage(language) === "en" ? MAX_WORD_LENGTH_EN : MAX_WORD_LENGTH_ZH;
}

function uniqueWordId(value, index, usedIds) {
  const base = String(value || `custom-${Date.now()}-${index}`);
  let id = base;
  let suffix = 1;
  while (usedIds.has(id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);
  return id;
}

function normalizeStoredWords(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const usedIds = new Set();
  const result = [];
  for (const item of value) {
    const word = normalizeWordText(item && item.word);
    const language = normalizeLanguage(item && item.language);
    const key = `${language}:${word.toLocaleLowerCase()}`;
    if (!word || Array.from(word).length > getMaxWordLength(language) || seen.has(key)) continue;
    seen.add(key);
    result.push({
      id: uniqueWordId(item && item.id, result.length, usedIds),
      word,
      category: normalizeCategory(item && item.category),
      language,
      createdAt: Number(item && item.createdAt) || Date.now(),
    });
    if (result.length >= MAX_CUSTOM_WORDS) break;
  }
  return result;
}

function loadCustomWords() {
  try {
    const storedWords = volatileCustomWords !== null ? volatileCustomWords : wx.getStorageSync(CUSTOM_WORDS_KEY);
    return normalizeStoredWords(storedWords || []);
  } catch (error) {
    console.error("读取自建词库失败", error);
    return normalizeStoredWords(volatileCustomWords || []);
  }
}

function saveCustomWords(words) {
  const normalized = normalizeStoredWords(words);
  try {
    wx.setStorageSync(CUSTOM_WORDS_KEY, normalized);
    volatileCustomWords = null;
  } catch (error) {
    volatileCustomWords = normalized;
    reportStorageFailure(error);
  }
  return normalized;
}

function addCustomWords(inputWords, category = "general", language = "zh") {
  const existing = loadCustomWords();
  const normalizedLanguage = normalizeLanguage(language);
  const seen = new Set(existing.map((item) => `${item.language}:${item.word.toLocaleLowerCase()}`));
  const usedIds = new Set(existing.map((item) => item.id));
  const candidates = Array.isArray(inputWords) ? inputWords : parseCustomWordText(inputWords);
  const added = [];
  let duplicates = 0;
  let invalid = 0;
  let overflow = 0;
  const normalizedCategory = normalizeCategory(category);
  const maxLength = getMaxWordLength(normalizedLanguage);

  candidates.forEach((value, index) => {
    const word = normalizeWordText(value);
    const key = `${normalizedLanguage}:${word.toLocaleLowerCase()}`;
    if (!word || Array.from(word).length > maxLength) {
      invalid += 1;
      return;
    }
    if (seen.has(key)) {
      duplicates += 1;
      return;
    }
    if (existing.length + added.length >= MAX_CUSTOM_WORDS) {
      overflow += 1;
      return;
    }
    seen.add(key);
    added.push({
      id: uniqueWordId(`custom-${Date.now()}-${index}-${Math.floor(Math.random() * 10000)}`, index, usedIds),
      word,
      category: normalizedCategory,
      language: normalizedLanguage,
      createdAt: Date.now(),
    });
  });

  const words = saveCustomWords(existing.concat(added));
  return { words, added: added.length, duplicates, invalid, overflow };
}

function deleteCustomWord(id) {
  return saveCustomWords(loadCustomWords().filter((item) => item.id !== id));
}

function updateCustomWordCategory(id, category) {
  const normalizedCategory = normalizeCategory(category);
  return saveCustomWords(loadCustomWords().map((item) => (
    item.id === id ? { ...item, category: normalizedCategory } : item
  )));
}

function updateCustomWordLanguage(id, language) {
  const normalizedLanguage = normalizeLanguage(language);
  const maxLength = getMaxWordLength(normalizedLanguage);
  const words = loadCustomWords();
  const target = words.find((item) => item.id === id);
  if (!target || Array.from(target.word).length > maxLength) return words;
  const duplicate = words.some((item) => (
    item.id !== id
    && item.language === normalizedLanguage
    && item.word.toLocaleLowerCase() === target.word.toLocaleLowerCase()
  ));
  if (duplicate) return words;
  return saveCustomWords(words.map((item) => (
    item.id === id && Array.from(item.word).length <= maxLength
      ? { ...item, language: normalizedLanguage }
      : item
  )));
}

function clearCustomWords() {
  volatileCustomWords = [];
  try {
    wx.removeStorageSync(CUSTOM_WORDS_KEY);
    volatileCustomWords = null;
  } catch (error) {
    reportStorageFailure(error);
  }
  return [];
}

function getEligibleCustomWords(words, theme = "mixed", language = "") {
  const normalized = normalizeStoredWords(words);
  return normalized.filter((item) => {
    const matchesLanguage = !language || item.language === normalizeLanguage(language);
    const matchesTheme = !theme || theme === "mixed" || item.category === "general" || item.category === theme;
    return matchesLanguage && matchesTheme;
  });
}

function loadWordSource() {
  try {
    const source = volatileWordSource || wx.getStorageSync(WORD_SOURCE_KEY);
    return WORD_SOURCES.some((item) => item.id === source) ? source : "mixed";
  } catch (error) {
    return WORD_SOURCES.some((item) => item.id === volatileWordSource) ? volatileWordSource : "mixed";
  }
}

function saveWordSource(source) {
  const normalized = WORD_SOURCES.some((item) => item.id === source) ? source : "mixed";
  try {
    wx.setStorageSync(WORD_SOURCE_KEY, normalized);
    volatileWordSource = null;
  } catch (error) {
    volatileWordSource = normalized;
    reportStorageFailure(error);
  }
  return normalized;
}

function chooseWordFile(callbacks = {}) {
  if (!wx.chooseMessageFile || !wx.getFileSystemManager) {
    if (callbacks.fail) callbacks.fail(new Error("当前微信版本不支持导入文本文件"));
    return;
  }
  const choose = () => {
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["txt", "csv"],
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file) {
          if (callbacks.fail) callbacks.fail(new Error("没有读取到文件"));
          return;
        }
        if (Number(file.size) > MAX_IMPORT_SIZE) {
          if (callbacks.fail) callbacks.fail(new Error("文本文件不能超过 128 KB"));
          return;
        }
        wx.getFileSystemManager().readFile({
          filePath: file.path || file.tempFilePath,
          encoding: "utf8",
          success: ({ data }) => {
            const text = String(data || "");
            if (utf8ByteLength(text) > MAX_IMPORT_SIZE) {
              if (callbacks.fail) callbacks.fail(new Error("文本文件不能超过 128 KB"));
              return;
            }
            if (callbacks.success) callbacks.success(text, file);
          },
          fail: (error) => callbacks.fail && callbacks.fail(new Error(error.errMsg || "读取词库文件失败")),
        });
      },
      fail: (error) => {
        if (String(error.errMsg || "").toLowerCase().includes("cancel")) {
          if (callbacks.cancel) callbacks.cancel();
          return;
        }
        if (callbacks.fail) callbacks.fail(new Error(error.errMsg || "选择词库文件失败"));
      },
    });
  };
  if (hasPrivacyAuthorizationSupport()) {
    requirePrivacyAuthorize().then(choose).catch((error) => {
      if (String(error && (error.errMsg || error.message || "")).toLowerCase().includes("cancel")) {
        if (callbacks.cancel) callbacks.cancel();
        return;
      }
      if (callbacks.fail) callbacks.fail(error instanceof Error ? error : new Error(String(error || "隐私授权未完成")));
    });
  } else choose();
}

module.exports = {
  CUSTOM_WORD_CATEGORIES,
  MAX_CUSTOM_WORDS,
  MAX_WORD_LENGTH_EN,
  MAX_WORD_LENGTH_ZH,
  WORD_SOURCES,
  addCustomWords,
  chooseWordFile,
  clearCustomWords,
  deleteCustomWord,
  getEligibleCustomWords,
  getMaxWordLength,
  loadCustomWords,
  loadWordSource,
  normalizeStoredWords,
  normalizeWordText,
  parseCustomWordText,
  saveCustomWords,
  saveWordSource,
  utf8ByteLength,
  updateCustomWordCategory,
  updateCustomWordLanguage,
};


