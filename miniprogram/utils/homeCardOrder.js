const STORAGE_KEY = "sol-box:home-card-order:v1";

const DEFAULT_CARD_ORDER = Object.freeze({
  projects: Object.freeze(["runyu", "petsense", "joyrevive"]),
  tools: Object.freeze(["control", "notes", "ledger", "focus"]),
  entertainment: Object.freeze(["werewolf"]),
});

let volatileOrder = null;

function cloneDefaultOrder() {
  return Object.keys(DEFAULT_CARD_ORDER).reduce((result, categoryId) => {
    result[categoryId] = DEFAULT_CARD_ORDER[categoryId].slice();
    return result;
  }, {});
}

function normalizeHomeCardOrder(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.keys(DEFAULT_CARD_ORDER).reduce((result, categoryId) => {
    const defaults = DEFAULT_CARD_ORDER[categoryId];
    const allowed = new Set(defaults);
    const seen = new Set();
    const stored = Array.isArray(source[categoryId]) ? source[categoryId] : [];
    const normalized = stored.filter((cardId) => {
      if (!allowed.has(cardId) || seen.has(cardId)) return false;
      seen.add(cardId);
      return true;
    });
    defaults.forEach((cardId) => {
      if (!seen.has(cardId)) normalized.push(cardId);
    });
    result[categoryId] = normalized;
    return result;
  }, {});
}

function loadHomeCardOrder() {
  try {
    const stored = volatileOrder || wx.getStorageSync(STORAGE_KEY);
    return normalizeHomeCardOrder(stored);
  } catch (error) {
    return normalizeHomeCardOrder(volatileOrder);
  }
}

function saveHomeCardOrder(value) {
  const normalized = normalizeHomeCardOrder(value);
  volatileOrder = normalized;
  try {
    wx.setStorageSync(STORAGE_KEY, normalized);
    volatileOrder = null;
  } catch (error) {
    // The in-memory copy keeps sorting usable until the app process exits.
  }
  return normalized;
}

module.exports = {
  DEFAULT_CARD_ORDER,
  STORAGE_KEY,
  cloneDefaultOrder,
  loadHomeCardOrder,
  normalizeHomeCardOrder,
  saveHomeCardOrder,
};


