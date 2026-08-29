const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { clearGame, loadGame } = require("../../../utils/session");
const { closeRoom, isCompanionGame, loadPlayerSession } = require("../../../utils/companion");

function parseRoomCode(value) {
  let text = String(value || "");
  try { text = decodeURIComponent(text); } catch (error) { /* Keep the raw scan result. */ }
  const match = text.match(/(?:room=)?(\d{6})/);
  return match ? match[1] : "";
}

Page({
  data: {
    roomCode: "",
    savedRoomCode: "",
    isEnglish: false,
  },

  onLoad(options = {}) {
    const isEnglish = getLanguage() === "en";
    setNavigationTitle("多人伴侣模式", "Companion Mode");
    const roomCode = parseRoomCode(options.room || options.scene);
    const session = loadPlayerSession();
    this.setData({ isEnglish, savedRoomCode: parseRoomCode(session.roomCode) });
    if (roomCode) wx.redirectTo({ url: `/subpackages/werewolf/online-player/index?room=${roomCode}` });
  },

  startHost() {
    const game = loadGame();
    if (!game) {
      wx.navigateTo({ url: "/subpackages/werewolf/setup/index?mode=companion" });
      return;
    }
    wx.showModal({
      title: this.data.isEnglish ? "Start a new hosted game?" : "新建村长房间？",
      content: this.data.isEnglish
        ? "Starting a new hosted game will clear the currently saved game. Joining as a player will not affect it."
        : "新建村长房间会清除当前保存的对局；以玩家身份加入其他房间不会影响该进度。",
      cancelText: this.data.isEnglish ? "Keep game" : "保留进度",
      confirmText: this.data.isEnglish ? "Start new" : "继续新建",
      confirmColor: "#ee3f63",
      success: async ({ confirm }) => {
        if (!confirm) return;
        if (isCompanionGame(game) && game.roomCode) {
          try {
            await closeRoom(game.roomCode, game.roomRevision);
          } catch (error) {
            console.warn("关闭旧多人房间失败", error);
            wx.showToast({ title: this.data.isEnglish ? "The previous room is still open. Try again." : "上一局房间尚未关闭，请重试", icon: "none" });
            return;
          }
        }
        clearGame();
        wx.navigateTo({ url: "/subpackages/werewolf/setup/index?mode=companion" });
      },
    });
  },

  inputRoomCode(event) {
    this.setData({ roomCode: String(event.detail.value || "").replace(/\D/g, "").slice(0, 6) });
  },

  joinRoom() {
    if (this.data.roomCode.length !== 6) {
      wx.showToast({ title: this.data.isEnglish ? "Enter a 6-digit room code" : "请输入 6 位房间号", icon: "none" });
      return;
    }
    wx.navigateTo({ url: `/subpackages/werewolf/online-player/index?room=${this.data.roomCode}` });
  },

  rejoinRoom() {
    if (this.data.savedRoomCode) wx.navigateTo({ url: `/subpackages/werewolf/online-player/index?room=${this.data.savedRoomCode}` });
  },

  scanRoom() {
    wx.scanCode({
      scanType: ["qrCode"],
      success: ({ result, path }) => {
        const roomCode = parseRoomCode(path || result);
        if (roomCode) {
          wx.navigateTo({ url: `/subpackages/werewolf/online-player/index?room=${roomCode}` });
          return;
        }
        wx.showToast({ title: this.data.isEnglish ? "Room code not recognized" : "没有识别到房间号", icon: "none" });
      },
    });
  },
});


