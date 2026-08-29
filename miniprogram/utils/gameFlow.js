const PHASE_ROUTES = Object.freeze({
  reveal: "/subpackages/werewolf/reveal/index",
  onlineLobby: "/subpackages/werewolf/online-host/index",
  onlineRoles: "/subpackages/werewolf/online-host/index",
  word: "/subpackages/werewolf/word/index",
  night: "/subpackages/werewolf/night/index",
  play: "/subpackages/werewolf/play/index",
  seerHunt: "/subpackages/werewolf/judgement/index",
  wolfHunt: "/subpackages/werewolf/judgement/index",
  result: "/subpackages/werewolf/result/index",
});

const PHASE_LABELS = Object.freeze({
  zh: {
    reveal: "正在发放身份",
    onlineLobby: "正在等待玩家加入",
    onlineRoles: "玩家正在查看身份",
    word: "正在选择谜底",
    night: "正在进行夜间流程",
    play: "正在猜词",
    seerHunt: "正在寻找先知",
    wolfHunt: "正在指认狼人",
    result: "上局结果尚未关闭",
  },
  en: {
    reveal: "Dealing roles",
    onlineLobby: "Waiting for players",
    onlineRoles: "Players are viewing roles",
    word: "Choosing the secret word",
    night: "Night sequence in progress",
    play: "Guessing in progress",
    seerHunt: "Finding the Seer",
    wolfHunt: "Identifying a Werewolf",
    result: "Previous result is still available",
  },
});

function getGameRoute(game) {
  return (game && PHASE_ROUTES[game.phase]) || "/subpackages/werewolf/setup/index";
}

function getGameProgressLabel(game, language = "zh") {
  const labels = PHASE_LABELS[language === "en" ? "en" : "zh"];
  return (game && labels[game.phase]) || (language === "en" ? "Saved game" : "已保存的游戏");
}

module.exports = {
  PHASE_ROUTES,
  getGameProgressLabel,
  getGameRoute,
};


