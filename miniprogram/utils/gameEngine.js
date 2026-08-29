const { ROLE } = require("./constants");

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 10;
const GAME_VERSION = 2;

function recommendedWolfCount(playerCount) {
  return playerCount >= 7 ? 2 : 1;
}

function validateConfig(config) {
  const playerCount = Number(config.playerCount);
  const wolfCount = Number(config.wolfCount);
  const mayorIndex = Number(config.mayorIndex);
  const durationSec = config.durationSec == null ? 300 : Number(config.durationSec);

  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    throw new Error(`玩家人数必须在 ${MIN_PLAYERS}-${MAX_PLAYERS} 之间`);
  }
  if (!Number.isInteger(wolfCount) || wolfCount < 1 || wolfCount > 2) {
    throw new Error("狼人数量必须为 1 或 2");
  }
  if (wolfCount + 1 >= playerCount) {
    throw new Error("当前人数不足以组成有效阵容");
  }
  if (!Number.isInteger(mayorIndex) || mayorIndex < 0 || mayorIndex >= playerCount) {
    throw new Error("请选择有效的村长座位");
  }
  if (!Number.isInteger(durationSec) || durationSec < 60 || durationSec > 900 || durationSec % 30 !== 0) {
    throw new Error("猜词时间必须在 1–15 分钟之间，并以 30 秒为单位");
  }
}

function shuffle(items, random = Math.random) {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function buildPlayers(config, random = Math.random) {
  validateConfig(config);
  const roles = [ROLE.SEER];
  for (let index = 0; index < config.wolfCount; index += 1) roles.push(ROLE.WEREWOLF);
  while (roles.length < config.playerCount) roles.push(ROLE.VILLAGER);

  return shuffle(roles, random).map((role, index) => ({
    id: `player-${index + 1}`,
    seat: index + 1,
    name: config.language === "en" ? `Player ${index + 1}` : `${index + 1}号玩家`,
    role,
    isMayor: index === config.mayorIndex,
  }));
}

function createGame(config, random = Math.random) {
  validateConfig(config);
  const normalizedConfig = {
    playerCount: Number(config.playerCount),
    wolfCount: Number(config.wolfCount),
    mayorIndex: Number(config.mayorIndex),
    difficulty: config.difficulty || "medium",
    theme: config.theme || "mixed",
    wordSource: ["builtin", "mixed", "custom"].includes(config.wordSource) ? config.wordSource : "mixed",
    language: config.language === "en" ? "en" : "zh",
    durationSec: Number(config.durationSec) || 300,
    advancedSettings: config.advancedSettings || null,
  };

  return {
    version: GAME_VERSION,
    mode: "single",
    phase: "reveal",
    config: normalizedConfig,
    players: buildPlayers(normalizedConfig, random),
    revealIndex: 0,
    selectedWord: "",
    recentAnswers: [],
    answerHistory: [],
    awards: {},
    startedAt: null,
    deadline: null,
    outcome: null,
    createdAt: Date.now(),
  };
}

function findPlayer(game, playerId) {
  return game.players.find((player) => player.id === playerId);
}

function resolveSeerHunt(game, targetId) {
  const target = findPlayer(game, targetId);
  if (!target) throw new Error("被指认的玩家不存在");
  const wolvesWin = target.role === ROLE.SEER;
  return {
    winner: wolvesWin ? "werewolves" : "village",
    reason: wolvesWin ? "seerFound" : "seerSafe",
    targetId,
  };
}

function resolveWolfHunt(game, targetId) {
  const target = findPlayer(game, targetId);
  if (!target) throw new Error("被指认的玩家不存在");
  const villageWins = target.role === ROLE.WEREWOLF;
  return {
    winner: villageWins ? "village" : "werewolves",
    reason: villageWins ? "wolfFound" : "wolfEscaped",
    targetId,
  };
}

module.exports = {
  GAME_VERSION,
  MAX_PLAYERS,
  MIN_PLAYERS,
  buildPlayers,
  createGame,
  recommendedWolfCount,
  resolveSeerHunt,
  resolveWolfHunt,
  shuffle,
  validateConfig,
};


