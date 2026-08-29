const { ROLE_META } = require("../../../utils/constants");
const { loadGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");

Page({
  data: {
    game: null,
    player: null,
    roleMeta: null,
    revealed: false,
    progressText: "",
    progressPercent: 0,
    isEnglish: false,
  },

  onLoad() {
    this.refreshGame();
  },

  refreshGame() {
    const game = loadGame();
    if (!game || game.phase !== "reveal") {
      wx.redirectTo({ url: "/subpackages/werewolf/setup/index" });
      return;
    }
    if (!this.bgmPrepared) {
      const settings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
      setBgmMode("normal", settings);
      applyAudioSettings(settings, { startBgm: settings.bgmEnabled });
      this.bgmPrepared = true;
    }
    const player = game.players[game.revealIndex];
    const isEnglish = getLanguage() === "en";
    const meta = ROLE_META[player.role];
    setNavigationTitle("查看身份", "View Role");
    this.setData({
      game,
      player,
      roleMeta: { ...meta, name: isEnglish ? meta.nameEn : meta.name, description: isEnglish ? meta.descriptionEn : meta.description },
      isEnglish,
      revealed: false,
      progressText: `${game.revealIndex + 1} / ${game.players.length}`,
      progressPercent: Math.round(((game.revealIndex + 1) / game.players.length) * 100),
    });
  },

  revealRole() {
    this.setData({ revealed: true });
  },

  confirmRole() {
    const game = this.data.game;
    if (game.revealIndex >= game.players.length - 1) {
      game.phase = "word";
      saveGame(game);
      wx.redirectTo({ url: "/subpackages/werewolf/word/index" });
      return;
    }
    game.revealIndex += 1;
    saveGame(game);
    this.refreshGame();
  },
});


