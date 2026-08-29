const { ROLE_META } = require("../../../utils/constants");
const { clearGame, loadGame, saveGame } = require("../../../utils/session");
const { applyAudioSettings, setBgmMode } = require("../../../utils/audio");
const { loadAdvancedSettings, normalizeAdvancedSettings } = require("../../../utils/preferences");
const { closeRoom, getRoomState, refreshRoomQr, setRoomPhase } = require("../../../utils/companion");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");
const { getGameRoute } = require("../../../utils/gameFlow");
const { setClipboardData = (options) => wx.setClipboardData(options) } = require("../../../utils/privacy") || {};

Page({
  data: {
    game: null,
    state: null,
    roomCode: "",
    qrFileId: "",
    qrUrl: "",
    qrError: "",
    qrRefreshing: false,
    players: [],
    joinedCount: 1,
    playerCount: 0,
    roleConfirmedCount: 0,
    allJoined: false,
    rolesStarted: false,
    hostRole: null,
    hostRoleVisible: false,
    hostKnowsWord: false,
    loading: true,
    acting: false,
    isEnglish: false,
    syncWarning: "",
  },

  onLoad(options = {}) {
    const game = loadGame();
    const roomCode = String(options.room || (game && game.roomCode) || "");
    const isEnglish = getLanguage() === "en";
    setNavigationTitle("村长房间", "Mayor Room");
    if (!game || game.mode !== "companion" || roomCode.length !== 6) {
      wx.redirectTo({ url: "/subpackages/werewolf/online/index" });
      return;
    }
    const audioSettings = normalizeAdvancedSettings({ ...(game.config.advancedSettings || {}), ...loadAdvancedSettings() });
    setBgmMode("normal", audioSettings);
    applyAudioSettings(audioSettings, { startBgm: audioSettings.bgmEnabled });
    const host = game.players.find((player) => player.isMayor);
    const meta = host ? ROLE_META[host.role] : null;
    this.setData({
      game,
      roomCode,
      playerCount: game.config.playerCount,
      isEnglish,
      hostRole: meta ? { ...meta, name: isEnglish ? meta.nameEn : meta.name, description: isEnglish ? meta.descriptionEn : meta.description } : null,
      hostKnowsWord: Boolean(host && ["seer", "werewolf"].includes(host.role)),
    });
    this.lastAppliedRevision = Number.isInteger(Number(game.roomRevision)) ? Number(game.roomRevision) : -1;
  },

  onShow() {
    if (!this.data.roomCode) return;
    this.stopPolling();
    this.refreshRoom();
    this.pollTimer = setInterval(() => this.refreshRoom(), 1800);
  },

  onHide() { this.stopPolling(); },
  onUnload() { this.stopPolling(); },

  onShareAppMessage() {
    return {
      title: this.data.isEnglish ? `Join room ${this.data.roomCode}` : `加入人狼村房间 ${this.data.roomCode}`,
      path: `/pages/online/index?room=${this.data.roomCode}`,
    };
  },

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  },

  async refreshRoom() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const state = await getRoomState(this.data.roomCode);
      if (!this.acceptRoomState(state)) return;
      const rolesStarted = state.phase !== "lobby" && state.phase !== "closed";
      const game = this.data.game;
      if (state.phase === "closed") {
        // The close request and the in-flight room poll can resolve in either
        // order. A host who just chose to close this room must not be told
        // that a different host session closed it.
        if (this.ownRoomClosePending) {
          this.finishOwnRoomClose();
          return;
        }
        if (this.roomClosedHandled) return;
        this.roomClosedHandled = true;
        this.stopPolling();
        clearGame();
        wx.showModal({
          title: this.data.isEnglish ? "Room closed" : "房间已关闭",
          content: this.data.isEnglish ? "This room was closed from another host session." : "该房间已由另一主持端关闭。",
          showCancel: false,
          complete: () => wx.reLaunch({ url: "/subpackages/werewolf/index" }),
        });
        return;
      }
      const roomPlayers = state.players || [];
      if (roomPlayers.length) {
        game.players = game.players.map((player) => {
          const roomPlayer = roomPlayers.find((item) => item.id === player.id);
          return roomPlayer ? { ...player, name: roomPlayer.name } : player;
        });
      }
      if (state.phase === "lobby") game.phase = "onlineLobby";
      if (state.phase === "roles") game.phase = "onlineRoles";
      if (typeof state.questionTrackingEnabled === "boolean") {
        game.questionTrackingEnabled = state.questionTrackingEnabled;
      }
      if (Number.isInteger(Number(state.revision))) game.roomRevision = Number(state.revision);
      game.transitionReason = String(state.transitionReason || "");
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      if (["night", "play", "seerHunt", "wolfHunt", "result"].includes(state.phase)) {
        game.phase = state.phase;
        if (state.phase === "night") game.nightStep = Number(state.nightStep) || 0;
        if (state.phase === "play") game.deadline = Number(state.deadline) || 0;
        if (state.phase === "play") {
          game.paused = Boolean(state.paused);
          if (state.paused) game.pauseRemainingSec = Number(state.pauseRemainingSec) || 0;
          else delete game.pauseRemainingSec;
        }
        if (state.phase === "seerHunt") game.huntDeadline = Number(state.deadline) || 0;
        if (state.phase === "wolfHunt") game.discussionDeadline = Number(state.deadline) || 0;
        if (state.phase === "result" && state.outcome) {
          game.outcome = state.outcome;
          game.voteSettlement = state.voteSettlement || null;
        }
        if (Number.isInteger(Number(state.voteRound))) game.voteRound = Number(state.voteRound);
        if (Array.isArray(state.revoteCandidateIds)) game.revoteCandidateIds = state.revoteCandidateIds;
        if (Array.isArray(state.voteHistory)) game.voteHistory = state.voteHistory;
        game.revoteRequired = Boolean(state.revoteRequired);
        saveGame(game);
        this.stopPolling();
        wx.redirectTo({ url: getGameRoute(game) });
        return;
      }
      saveGame(game);
      this.applyRoomState(state, game, rolesStarted);
      if (!state.qrFileId && !this.qrRestoreAttempted) {
        this.qrRestoreAttempted = true;
        this.refreshQrCode(true);
      }
    } catch (error) {
      this.setData({ loading: false, syncWarning: error.message });
    } finally {
      this.refreshing = false;
    }
  },

  acceptRoomState(state) {
    const incoming = Number(state && state.revision);
    if (!Number.isInteger(incoming)) return true;
    const current = Number(this.lastAppliedRevision);
    if (Number.isInteger(current) && incoming < current) return false;
    this.lastAppliedRevision = incoming;
    return true;
  },

  applyRoomState(state, game = this.data.game, rolesStarted = state.phase === "roles") {
    if (!this.acceptRoomState(state)) return false;
    if (game && Number.isInteger(Number(state.revision)) && game.roomRevision !== Number(state.revision)) {
      game.roomRevision = Number(state.revision);
    }
    game.transitionReason = String(state.transitionReason || "");
    saveGame(game);
    const confirmations = Array.isArray(state.roleConfirmations) ? state.roleConfirmations : [];
    const confirmationById = confirmations.reduce((map, item) => { map[item.id] = item; return map; }, {});
    const players = (state.players || []).map((player) => ({
      ...player,
      roleConfirmed: Boolean(confirmationById[player.id] && confirmationById[player.id].confirmed),
      roleConfirmedAt: Number(confirmationById[player.id] && confirmationById[player.id].confirmedAt) || 0,
    }));
    const roleConfirmedCount = confirmations.length
      ? confirmations.filter((item) => item.joined && item.confirmed).length
      : 0;
    this.setData({
      game,
      state,
      players,
      joinedCount: state.joinedCount || 0,
      playerCount: state.playerCount || this.data.playerCount,
      roleConfirmedCount,
      allJoined: state.joinedCount === state.playerCount,
      rolesStarted,
      qrError: state.qrError || "",
      loading: false,
      syncWarning: "",
    });
    this.updateQrUrl(state.qrFileId || "");
    return true;
  },

  async updateQrUrl(fileId) {
    if (!fileId) {
      this.setData({ qrFileId: "", qrUrl: "" });
      return;
    }
    if (fileId === this.data.qrFileId && this.data.qrUrl) return;
    this.setData({ qrFileId: fileId, qrUrl: "" });
    let qrUrl = "";
    try {
      const result = await wx.cloud.getTempFileURL({ fileList: [fileId] });
      const file = result.fileList && result.fileList[0];
      if (file && file.status === 0 && file.tempFileURL) qrUrl = file.tempFileURL;
      if (!qrUrl) throw new Error("QR file URL unavailable");
    } catch (error) {
      console.warn("Unable to resolve companion room QR image", error);
    }
    if (this.data.qrFileId === fileId) this.setData({ qrUrl });
  },

  handleQrImageError() {
    this.setData({ qrUrl: "", qrError: "QR_IMAGE_LOAD_FAILED" });
  },

  async refreshQrCode(silent = false) {
    if (this.data.qrRefreshing) return;
    this.setData({ qrRefreshing: true });
    try {
      const state = await refreshRoomQr(this.data.roomCode);
      this.applyRoomState(state);
      if (!state.qrFileId) throw new Error(this.data.isEnglish ? "QR code is temporarily unavailable" : "\u4e8c\u7ef4\u7801\u6682\u65f6\u65e0\u6cd5\u751f\u6210");
    } catch (error) {
      if (!silent) wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ qrRefreshing: false });
    }
  },

  copyRoomCode() {
    setClipboardData({ data: this.data.roomCode, success: () => wx.showToast({ title: this.data.isEnglish ? "Room code copied" : "房间号已复制", icon: "none" }) });
  },

  retryQrCode() {
    this.refreshQrCode();
  },

  toggleHostRole() {
    this.setData({ hostRoleVisible: !this.data.hostRoleVisible });
  },

  finishOwnRoomClose() {
    if (this.ownRoomCloseFinished) return;
    this.ownRoomCloseFinished = true;
    this.ownRoomClosePending = false;
    this.roomClosedHandled = true;
    this.stopPolling();
    clearGame();
    wx.reLaunch({ url: "/subpackages/werewolf/index" });
  },

  resumePollingAfterCloseFailure() {
    if (!this.data.roomCode || this.ownRoomCloseFinished) return;
    this.refreshRoom();
    if (!this.pollTimer) this.pollTimer = setInterval(() => this.refreshRoom(), 1800);
  },

  async reconcileOwnRoomClose() {
    try {
      const state = await getRoomState(this.data.roomCode);
      if (state && state.phase === "closed") {
        this.finishOwnRoomClose();
        return true;
      }
    } catch (error) {
      // The original close error remains the useful user-facing signal.
    }
    return false;
  },

  async startRoleDeal() {
    if (!this.data.allJoined || this.data.acting) {
      if (!this.data.allJoined) wx.showToast({ title: this.data.isEnglish ? "Wait for every player" : "请等待所有玩家加入", icon: "none" });
      return;
    }
    this.setData({ acting: true });
    try {
      const game = this.data.game;
      const state = await setRoomPhase(this.data.roomCode, "roles", {
        expectedRevision: game.roomRevision,
        questionTrackingEnabled: Boolean(game.config
          && game.config.advancedSettings
          && game.config.advancedSettings.questionTrackingEnabled),
      });
      if (!this.acceptRoomState(state)) return;
      if (Number.isInteger(Number(state.revision))) game.roomRevision = Number(state.revision);
      game.transitionReason = String(state.transitionReason || "");
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      if (typeof state.questionTrackingEnabled === "boolean") game.questionTrackingEnabled = state.questionTrackingEnabled;
      game.phase = "onlineRoles";
      saveGame(game);
      this.applyRoomState(state, game, true);
      this.setData({ hostRoleVisible: false });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ acting: false });
    }
  },

  async startNight() {
    if (this.data.acting) return;
    this.setData({ acting: true });
    try {
      const game = this.data.game;
      const state = await setRoomPhase(this.data.roomCode, "night", {
        nightStep: 0,
        expectedRevision: game.roomRevision,
      });
      const accepted = this.acceptRoomState(state);
      if (!accepted) {
        this.setData({ acting: false });
        this.refreshRoom();
        return;
      }
      if (Number.isInteger(Number(state.revision))) game.roomRevision = Number(state.revision);
      game.transitionReason = String(state.transitionReason || "");
      if (Number.isFinite(Number(state.serverNow))) game.roomClockOffsetMs = Number(state.serverNow) - Date.now();
      game.phase = "night";
      game.nightStep = 0;
      saveGame(game);
      wx.redirectTo({ url: "/subpackages/werewolf/night/index" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
      this.setData({ acting: false });
    }
  },

  cancelRoom() {
    wx.showModal({
      title: this.data.isEnglish ? "Close this room?" : "关闭这个房间？",
      content: this.data.isEnglish ? "Joined players will no longer receive game updates." : "已加入的玩家将无法继续收到游戏进度。",
      cancelText: this.data.isEnglish ? "Keep" : "继续等待",
      confirmText: this.data.isEnglish ? "Close" : "关闭房间",
      confirmColor: "#ee3f63",
      success: async ({ confirm }) => {
        if (!confirm || this.ownRoomClosePending || this.ownRoomCloseFinished) return;
        this.ownRoomClosePending = true;
        this.stopPolling();
        try {
          await closeRoom(this.data.roomCode, this.data.game && this.data.game.roomRevision);
        } catch (error) {
          // A concurrent host session may complete the closure after this
          // device started its request. If polling already handled that
          // terminal state as this device's intentional exit, do not revive
          // the page or show a misleading failure message.
          if (this.ownRoomCloseFinished) return;
          if (await this.reconcileOwnRoomClose()) return;
          this.ownRoomClosePending = false;
          console.warn("关闭多人房间失败", error);
          wx.showToast({ title: this.data.isEnglish ? "Could not close the room. Try again." : "房间尚未关闭，请重试", icon: "none" });
          this.resumePollingAfterCloseFailure();
          return;
        }
        this.finishOwnRoomClose();
      },
    });
  },
});


