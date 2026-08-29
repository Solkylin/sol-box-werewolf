const NOTES_KEY = "sol-box:notes:v1";
const LEDGER_KEY = "sol-box:ledger:v1";
const FOCUS_LOG_KEY = "sol-box:focus-logs:v1";
const FOCUS_STATE_KEY = "sol-box:focus-state:v1";

const NOTE_TYPES = Object.freeze(["todo", "note", "knowledge", "journal"]);
const MONEY_DIRECTIONS = Object.freeze(["income", "expense"]);
const MEAL_TYPES = Object.freeze(["breakfast", "lunch", "dinner", "snack"]);
let idSequence = 0;

function pad(value) { return String(value).padStart(2, "0"); }

function dateKey(value = Date.now()) {
  if (typeof value === "string" && isDateKey(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return dateKey();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthKey(value = Date.now()) { return dateKey(value).slice(0, 7); }

function isDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(year, month, 0).getDate();
}

function cleanText(value, maxLength) {
  return Array.from(String(value == null ? "" : value).replace(/[\r\n]/g, " ").trim()).slice(0, maxLength).join("");
}

function cleanContent(value, maxLength) {
  return Array.from(String(value == null ? "" : value).replace(/\r/g, "").trim()).slice(0, maxLength).join("");
}

function safeNumber(value, min = 0, max = 10000000) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(max, Math.max(min, number));
}

function makeId(prefix) {
  idSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSequence.toString(36)}-${Math.floor(Math.random() * 1000000).toString(36)}`;
}

function makeStableId(prefix, values) {
  const source = (Array.isArray(values) ? values : [values]).map((value) => String(value == null ? "" : value)).join("\u001f");
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  }
  return `${prefix}-legacy-${(hash >>> 0).toString(36)}`;
}

function normalizeTimestamp(value, fallback = 1) {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= 8640000000000000
    ? Math.floor(timestamp)
    : fallback;
}

function normalizeTodoState(value) {
  return value === true || value === 1 || value === "true";
}

function ensureUniqueIds(records, prefix) {
  const used = new Set();
  return records.map((record, index) => {
    const baseId = cleanText(record.id, 80) || makeStableId(prefix, [index, record.createdAt, record.date, record.title, record.category, record.food, record.label, record.minutes]);
    let id = baseId;
    let suffixNumber = 1;
    while (used.has(id)) {
      suffixNumber += 1;
      const suffix = `-${suffixNumber}`;
      id = `${baseId.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
    }
    used.add(id);
    return id === record.id ? record : { ...record, id };
  });
}

function storageWriteError(error) {
  const storageError = new Error("Local storage is unavailable");
  storageError.code = "LOCAL_STORAGE_FAILED";
  storageError.cause = error;
  return storageError;
}

function readArray(key, normalize, prefix) {
  try {
    const value = wx.getStorageSync(key);
    return Array.isArray(value) ? ensureUniqueIds(value.map(normalize).filter(Boolean), prefix) : [];
  } catch (error) {
    console.warn("读取 Sol.Box 记录失败", error);
    return [];
  }
}

function writeArray(key, records) {
  const safe = Array.isArray(records) ? records : [];
  try {
    wx.setStorageSync(key, safe);
  } catch (error) {
    console.warn("保存 Sol.Box 记录失败", error);
    throw storageWriteError(error);
  }
  return safe;
}

function normalizeNote(item) {
  if (!item || typeof item !== "object") return null;
  const type = NOTE_TYPES.includes(item.type) ? item.type : "note";
  const title = cleanText(item.title, 80);
  const content = cleanContent(item.content, 2000);
  if (!title && !content) return null;
  const createdAt = normalizeTimestamp(item.createdAt);
  const updatedAt = normalizeTimestamp(item.updatedAt, createdAt);
  return {
    id: cleanText(item.id, 80) || makeStableId("note", [item.type, item.title, item.content, item.date, item.createdAt, item.updatedAt]),
    type,
    title: title || content.slice(0, 28),
    content,
    date: isDateKey(item.date) ? item.date : dateKey(),
    done: type === "todo" && normalizeTodoState(item.done),
    createdAt,
    updatedAt,
  };
}

function loadNotes() { return readArray(NOTES_KEY, normalizeNote, "note").sort((a, b) => b.updatedAt - a.updatedAt); }

function saveNotes(records) {
  const safe = Array.isArray(records) ? records : [];
  return writeArray(NOTES_KEY, ensureUniqueIds(safe.map(normalizeNote).filter(Boolean), "note").slice(0, 1000));
}

function addNote(input = {}) {
  const now = Date.now();
  const note = normalizeNote({ ...input, id: makeId("note"), createdAt: now, updatedAt: now });
  if (!note) return { record: null, records: loadNotes() };
  const records = saveNotes([note, ...loadNotes()]);
  return { record: note, records };
}

function updateNote(id, patch = {}) {
  const records = saveNotes(loadNotes().map((item) => {
    if (item.id !== id) return item;
    return normalizeNote({ ...item, ...patch, id, updatedAt: Date.now() }) || item;
  }));
  return records;
}

function removeNote(id) { return saveNotes(loadNotes().filter((item) => item.id !== id)); }

function normalizeMoney(item) {
  if (!item || typeof item !== "object") return null;
  const cents = Math.round((safeNumber(item.amount, 0, 10000000) + Number.EPSILON) * 100);
  if (!cents) return null;
  return {
    id: cleanText(item.id, 80) || makeStableId("money", [item.direction, item.amount, item.category, item.note, item.date, item.createdAt]),
    kind: "money",
    direction: MONEY_DIRECTIONS.includes(item.direction) ? item.direction : "expense",
    amount: cents / 100,
    category: cleanText(item.category, 24) || "其他",
    note: cleanText(item.note, 120),
    date: isDateKey(item.date) ? item.date : dateKey(),
    createdAt: normalizeTimestamp(item.createdAt),
  };
}

function normalizeMeal(item) {
  if (!item || typeof item !== "object") return null;
  const food = cleanText(item.food, 120);
  const calories = Math.round(safeNumber(item.calories, 0, 10000));
  if (!food && !calories) return null;
  return {
    id: cleanText(item.id, 80) || makeStableId("meal", [item.mealType, item.food, item.calories, item.note, item.date, item.createdAt]),
    kind: "meal",
    mealType: MEAL_TYPES.includes(item.mealType) ? item.mealType : "snack",
    food,
    calories,
    note: cleanText(item.note, 120),
    date: isDateKey(item.date) ? item.date : dateKey(),
    createdAt: normalizeTimestamp(item.createdAt),
  };
}

function normalizeLedger(item) {
  return item && item.kind === "meal" ? normalizeMeal(item) : normalizeMoney(item);
}

function loadLedger() { return readArray(LEDGER_KEY, normalizeLedger, "ledger").sort((a, b) => b.createdAt - a.createdAt); }

function saveLedger(records) {
  const safe = Array.isArray(records) ? records : [];
  return writeArray(LEDGER_KEY, ensureUniqueIds(safe.map(normalizeLedger).filter(Boolean), "ledger").slice(0, 2000));
}

function addMoney(input = {}) {
  const record = normalizeMoney({ ...input, id: makeId("money"), createdAt: Date.now() });
  if (!record) return { record: null, records: loadLedger() };
  const records = saveLedger([record, ...loadLedger()]);
  return { record, records };
}

function addMeal(input = {}) {
  const record = normalizeMeal({ ...input, id: makeId("meal"), createdAt: Date.now() });
  if (!record) return { record: null, records: loadLedger() };
  const records = saveLedger([record, ...loadLedger()]);
  return { record, records };
}

function removeLedger(id) { return saveLedger(loadLedger().filter((item) => item.id !== id)); }

function updateLedger(id, patch = {}) {
  const targetId = String(id || "");
  let updated = false;
  const records = saveLedger(loadLedger().map((item) => {
    if (item.id !== targetId) return item;
    updated = true;
    // Ledger entries cannot change between money and meal records while editing.
    return normalizeLedger({ ...item, ...patch, id: item.id, kind: item.kind, createdAt: item.createdAt }) || item;
  }));
  return { records, updated };
}

function filterByPeriod(records, view = "day", selectedDate = dateKey()) {
  const key = isDateKey(selectedDate) ? selectedDate : dateKey();
  return (Array.isArray(records) ? records : []).filter((item) => view === "month" ? String(item.date).startsWith(key.slice(0, 7)) : item.date === key);
}

function summarizeMoney(records) {
  const cents = (Array.isArray(records) ? records : []).reduce((summary, item) => {
    if (!item || item.kind !== "money") return summary;
    const amount = Math.round((safeNumber(item.amount, 0, 10000000) + Number.EPSILON) * 100);
    if (item.direction === "income") summary.income += amount;
    else summary.expense += amount;
    return summary;
  }, { income: 0, expense: 0 });
  return { income: cents.income / 100, expense: cents.expense / 100 };
}

function summarizeMeals(records) {
  return (Array.isArray(records) ? records : []).reduce((summary, item) => {
    if (!item || item.kind !== "meal") return summary;
    summary.calories += Number(item.calories) || 0;
    summary.meals += 1;
    return summary;
  }, { calories: 0, meals: 0 });
}

function normalizeFocusState(value) {
  const mode = value && value.mode === "break" ? "break" : "focus";
  const label = cleanText(value && value.label, 80);
  const requestedDuration = Number(value && value.durationMin);
  const focusDurationMin = [15, 25, 50].includes(Number(value && value.focusDurationMin))
    ? Number(value.focusDurationMin)
    : ([15, 25, 50].includes(requestedDuration) ? requestedDuration : 25);
  const durationMin = mode === "break" ? 5 : focusDurationMin;
  const maxSeconds = durationMin * 60;
  const requestedRemaining = Number(value && value.remainingSec);
  const remainingSec = Number.isFinite(requestedRemaining)
    ? Math.min(maxSeconds, Math.max(0, requestedRemaining))
    : maxSeconds;
  const requestedStartedAt = Number(value && value.startedAt);
  const startedAt = Number.isFinite(requestedStartedAt) && requestedStartedAt > 0
    ? Math.min(Math.floor(requestedStartedAt), Date.now())
    : 0;
  const running = Boolean(value && value.running && startedAt > 0);
  const rawPendingLogs = Array.isArray(value && value.pendingLogs)
    ? value.pendingLogs
    : (value && value.pendingLog ? [value.pendingLog] : []);
  const pendingLogs = ensureUniqueIds(rawPendingLogs.map(normalizeFocusLog).filter(Boolean), "focus").slice(0, 100);
  return {
    mode,
    label,
    durationMin,
    focusDurationMin,
    remainingSec,
    running,
    startedAt: running ? startedAt : 0,
    pendingLogs,
  };
}

function loadFocusState() {
  try { return normalizeFocusState(wx.getStorageSync(FOCUS_STATE_KEY) || {}); } catch (error) { return normalizeFocusState({}); }
}

function saveFocusState(state) {
  const normalized = normalizeFocusState(state);
  try {
    wx.setStorageSync(FOCUS_STATE_KEY, normalized);
  } catch (error) {
    console.warn("保存 Sol.Box 专注状态失败", error);
    throw storageWriteError(error);
  }
  return normalized;
}

function normalizeFocusLog(item) {
  if (!item || typeof item !== "object") return null;
  const rawMinutes = Number(item.minutes);
  if (!Number.isFinite(rawMinutes) || rawMinutes <= 0) return null;
  const minutes = Math.round(safeNumber(rawMinutes, 1, 240));
  return {
    id: cleanText(item.id, 80) || makeStableId("focus", [item.minutes, item.date, item.label, item.createdAt]),
    date: isDateKey(item.date) ? item.date : dateKey(),
    minutes,
    label: cleanText(item.label, 80),
    createdAt: normalizeTimestamp(item.createdAt),
  };
}

function loadFocusLogs() { return readArray(FOCUS_LOG_KEY, normalizeFocusLog, "focus").sort((a, b) => b.createdAt - a.createdAt); }

function createFocusLog(minutes, date = dateKey(), label = "") {
  return normalizeFocusLog({ id: makeId("focus"), minutes, date, label, createdAt: Date.now() });
}

function addFocusLog(minutesOrRecord, date = dateKey(), label = "") {
  const record = minutesOrRecord && typeof minutesOrRecord === "object"
    ? normalizeFocusLog(minutesOrRecord)
    : createFocusLog(minutesOrRecord, date, label);
  if (!record) return loadFocusLogs();
  const existing = loadFocusLogs();
  if (existing.some((item) => item.id === record.id)) return existing;
  return writeArray(FOCUS_LOG_KEY, ensureUniqueIds([record, ...existing], "focus").slice(0, 2000));
}

function sumFocusMinutes(records) { return (Array.isArray(records) ? records : []).reduce((total, item) => total + (Number(item.minutes) || 0), 0); }

module.exports = {
  MEAL_TYPES,
  MONEY_DIRECTIONS,
  NOTE_TYPES,
  addFocusLog,
  addMeal,
  addMoney,
  addNote,
  createFocusLog,
  dateKey,
  filterByPeriod,
  loadFocusLogs,
  loadFocusState,
  loadLedger,
  loadNotes,
  monthKey,
  removeLedger,
  removeNote,
  saveFocusState,
  sumFocusMinutes,
  summarizeMeals,
  summarizeMoney,
  updateLedger,
  updateNote,
};


