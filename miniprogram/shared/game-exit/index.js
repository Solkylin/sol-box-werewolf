const { stopAllAudio } = require("../../utils/audio");
const { getLanguage } = require("../../utils/i18n");
const { clearGame, loadGame } = require("../../utils/session");
const { closeRoom, isCompanionGame } = require("../../utils/companion");

Component({
  data: {
    isEnglish: false,
    confirming: false,
  },

  lifetimes: {
    attached() {
      this.setData({ isEnglish: getLanguage() === "en" });
    },
  },

  methods: {
    confirmExit() {
      if (this.data.confirming) return;
      this.setData({ confirming: true });
      wx.showModal({
        title: this.data.isEnglish ? "Abandon this game?" : "放弃本局游戏？",
        content: this.data.isEnglish
          ? "Roles, secret word and current timing progress will be cleared. This cannot be undone."
          : "当前身份、谜底和计时进度都会被清除，此操作无法撤销。",
        cancelText: this.data.isEnglish ? "Keep playing" : "继续游戏",
        confirmText: this.data.isEnglish ? "Abandon" : "放弃本局",
        confirmColor: "#ee3f63",
        success: async ({ confirm }) => {
          if (!confirm) {
            this.setData({ confirming: false });
            return;
          }
          try {
            const game = loadGame();
            if (isCompanionGame(game) && game.roomCode) {
              try {
                await closeRoom(game.roomCode, game.roomRevision);
              } catch (error) {
                console.warn("关闭多人房间失败", error);
                this.setData({ confirming: false });
                wx.showToast({ title: this.data.isEnglish ? "Could not close the room. Try again." : "房间尚未关闭，请重试", icon: "none" });
                return;
              }
            }
            clearGame();
            stopAllAudio();
            if (wx.setKeepScreenOn) wx.setKeepScreenOn({ keepScreenOn: false });
            wx.reLaunch({
              url: "/subpackages/werewolf/index",
              fail: () => this.setData({ confirming: false }),
            });
          } catch (error) {
            console.error("退出本局游戏失败", error);
            this.setData({ confirming: false });
            wx.showToast({
              title: this.data.isEnglish ? "Unable to leave game" : "暂时无法退出游戏",
              icon: "none",
            });
          }
        },
        fail: () => this.setData({ confirming: false }),
      });
    },
  },
});


