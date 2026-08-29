const STORAGE_KEY = "miyan-night:single-game";
const RECENT_WORDS_KEY = "miyan-night:recent-words";
const WORD_FEEDBACK_KEY = "miyan-night:word-feedback";
const GAME_PHASES = new Set(["reveal", "onlineLobby", "onlineRoles", "word", "night", "play", "seerHunt", "wolfHunt", "result"]);
const PLAYER_ROLES = new Set(["seer", "werewolf", "villager"]);
const WORD_REQUIRED_PHASES = new Set(["onlineLobby", "onlineRoles", "night", "play", "seerHunt", "wolfHunt", "result"]);
const ANSWER_IDS = new Set(["yes", "no", "unknown", "close", "far"]);
const RESULT_RULES = Object.freeze({
  seerFound: { winner: "werewolves", role: "seer" },
  seerSafe: { winner: "village", role: "villager", allowNoTarget: true },
  wolfFound: { winner: "village", role: "werewolf" },
  wolfEscaped: { winner: "werewolves", excludedRole: "werewolf" },
});

let volatileGame = null;
let volatileRecentWords = null;
let volatileWordFeedback = null;
let ignorePersistedGame = false;
let lastStorageError = null;

function reportStorageFailure(error) {
  const shouldNotify = !lastStorageError;
  lastStorageError = error || new Error("Storage unavailable");
  console.error("Local storage is unavailable", lastStorageError);
  if (!shouldNotify) return;
  try {
    if (wx.showToast) {
      wx.showToast({
        title: "无法保存到本机，退出后本局进度会丢失",
        icon: "none",
        duration: 3500,
      });
    }
  } catch (toastError) {
    console.warn("Unable to show storage warning", toastError);
  }
}

function clearStorageFailure() {
  if (!volatileGame && !volatileRecentWords && !volatileWordFeedback) lastStorageError = null;
}

function removePersistedGameAfterFailure() {
  try {
    wx.removeStorageSync(STORAGE_KEY);
    ignorePersistedGame = false;
  } catch (error) {
    // Do not resume a stale snapshot while this app process remains alive.
    ignorePersistedGame = true;
  }
}

function isValidAnswerEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const answerId = entry.answerId || entry.id;
  return ANSWER_IDS.has(answerId);
}

function isValidOutcome(game) {
  const outcome = game.outcome;
  if (!outcome || typeof outcome !== "object") return false;
  const rule = RESULT_RULES[outcome.reason];
  if (!rule || outcome.winner !== rule.winner) return false;
  if (!outcome.targetId) return Boolean(rule.allowNoTarget);
  const target = game.players.find((player) => player.id === outcome.targetId);
  if (!target) return false;
  if (rule.role && target.role !== rule.role) return false;
  if (rule.excludedRole && target.role === rule.excludedRole) return false;
  return true;
}

function isValidGame(game) {
  if (!game || typeof game !== "object" || Array.isArray(game) || !game.config || Array.isArray(game.config) || !Array.isArray(game.players)) return false;
  const playerCount = Number(game.config.playerCount);
  if (!Number.isInteger(playerCount) || playerCount < 4 || playerCount > 10 || game.players.length !== playerCount) return false;
  if (!GAME_PHASES.has(game.phase)) return false;
  if (game.players.filter((player) => player && player.isMayor).length !== 1) return false;
  const seats = game.players.map((player) => Number(player && player.seat));
  const ids = game.players.map((player) => player && player.id);
  if (new Set(seats).size !== playerCount || seats.some((seat) => !Number.isInteger(seat) || seat < 1 || seat > playerCount)) return false;
  if (new Set(ids).size !== playerCount) return false;
  const wolfCount = Number(game.config.wolfCount);
  const durationSec = Number(game.config.durationSec);
  const mayorIndex = Number(game.config.mayorIndex);
  if (!Number.isInteger(wolfCount) || wolfCount < 1 || wolfCount > 2) return false;
  if (!Number.isInteger(durationSec) || durationSec < 60 || durationSec > 900 || durationSec % 30 !== 0) return false;
  if (!Number.isInteger(mayorIndex) || mayorIndex < 0 || mayorIndex >= playerCount || !game.players[mayorIndex].isMayor) return false;
  if (!game.players.every((player) => (
    player && typeof player.id === "string" && player.id.trim() && typeof player.name === "string" && player.name.trim() && PLAYER_ROLES.has(player.role)
  ))) return false;
  if (game.players.filter((player) => player.role === "seer").length !== 1) return false;
  if (game.players.filter((player) => player.role === "werewolf").length !== wolfCount) return false;
  if (!Array.isArray(game.recentAnswers) || !Array.isArray(game.answerHistory)) return false;
  if (!game.recentAnswers.every(isValidAnswerEntry) || !game.answerHistory.every(isValidAnswerEntry)) return false;
  if (game.phase === "reveal" && (!Number.isInteger(Number(game.revealIndex)) || Number(game.revealIndex) < 0 || Number(game.revealIndex) >= playerCount)) return false;
  if (WORD_REQUIRED_PHASES.has(game.phase) && (typeof game.selectedWord !== "string" || !game.selectedWord.trim())) return false;
  if (game.phase === "play") {
    if (game.paused) {
      const remainingSec = Number(game.pauseRemainingSec);
      if (!Number.isInteger(remainingSec) || remainingSec < 0 || remainingSec > durationSec) return false;
    } else if (!Number.isFinite(Number(game.deadline)) || Number(game.deadline) <= 0) return false;
  }
  if (game.phase === "result" && !isValidOutcome(game)) return false;
  return true;
}

function loadGame() {
  try {
    const game = volatileGame || (ignorePersistedGame ? null : wx.getStorageSync(STORAGE_KEY)) || null;
    if (!game || isValidGame(game)) return game;
    console.warn("已清除无法识别的游戏存档");
    volatileGame = null;
    removePersistedGameAfterFailure();
    return null;
  } catch (error) {
    console.error("读取游戏进度失败", error);
    return volatileGame && isValidGame(volatileGame) ? volatileGame : null;
  }
}

function saveGame(game) {
  try {
    wx.setStorageSync(STORAGE_KEY, game);
    volatileGame = null;
    ignorePersistedGame = false;
    clearStorageFailure();
  } catch (error) {
    // Keep the active game usable for this process and remove any older snapshot.
    volatileGame = game;
    removePersistedGameAfterFailure();
    reportStorageFailure(error);
  }
  return game;
}

function clearGame() {
  volatileGame = null;
  try {
    wx.removeStorageSync(STORAGE_KEY);
    ignorePersistedGame = false;
    clearStorageFailure();
    return true;
  } catch (error) {
    ignorePersistedGame = true;
    reportStorageFailure(error);
    return false;
  }
}

function loadRecentWords() {
  try {
    const words = volatileRecentWords || wx.getStorageSync(RECENT_WORDS_KEY);
    return Array.isArray(words) ? words.filter((word) => typeof word === "string").slice(0, 30) : [];
  } catch (error) {
    return Array.isArray(volatileRecentWords) ? volatileRecentWords.slice(0, 30) : [];
  }
}

function rememberWord(word) {
  if (typeof word !== "string" || !word) return;
  const words = loadRecentWords().filter((item) => item !== word);
  words.unshift(word);
  const nextWords = words.slice(0, 30);
  try {
    wx.setStorageSync(RECENT_WORDS_KEY, nextWords);
    volatileRecentWords = null;
    clearStorageFailure();
  } catch (error) {
    volatileRecentWords = nextWords;
    reportStorageFailure(error);
  }
  return nextWords;
}

function loadWordFeedback() {
  try {
    const feedback = volatileWordFeedback || wx.getStorageSync(WORD_FEEDBACK_KEY);
    return feedback && typeof feedback === "object" && !Array.isArray(feedback) ? feedback : {};
  } catch (error) {
    console.error("读取词条反馈失败", error);
    return volatileWordFeedback && typeof volatileWordFeedback === "object" ? volatileWordFeedback : {};
  }
}

function rateWord(word, rating) {
  const allowed = ["tooEasy", "good", "tooHard", "ambiguous"];
  if (!word || !allowed.includes(rating)) return null;
  const feedback = loadWordFeedback();
  const stored = Object.prototype.hasOwnProperty.call(feedback, word) ? feedback[word] : null;
  const previous = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  const previousRatings = previous.ratings && typeof previous.ratings === "object" && !Array.isArray(previous.ratings)
    ? previous.ratings
    : {};
  const next = {
    count: Math.max(0, Number(previous.count) || 0) + 1,
    ratings: {
      ...previousRatings,
      [rating]: Math.max(0, Number(previousRatings[rating]) || 0) + 1,
    },
    lastRating: rating,
    lastRatedAt: Date.now(),
  };
  Object.defineProperty(feedback, word, {
    value: next,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  try {
    wx.setStorageSync(WORD_FEEDBACK_KEY, feedback);
    volatileWordFeedback = null;
    clearStorageFailure();
  } catch (error) {
    volatileWordFeedback = feedback;
    reportStorageFailure(error);
  }
  return next;
}

module.exports = {
  clearGame,
  getLastStorageError: () => lastStorageError,
  isValidGame,
  loadGame,
  loadRecentWords,
  loadWordFeedback,
  rateWord,
  rememberWord,
  saveGame,
};


