const ALLOWED_EXTENSIONS = ["mp3", "m4a", "aac", "wav"];
const MAX_TRACK_SIZE = 6 * 1024 * 1024;
const MAX_USER_TRACKS = 5;
const privacy = require("./privacy") || {};
const requirePrivacyAuthorize = privacy.requirePrivacyAuthorize || (() => Promise.resolve({ authorized: true, supported: false }));
const hasPrivacyAuthorizationSupport = privacy.hasPrivacyAuthorizationSupport || (() => false);

function extensionOf(name = "") {
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "";
}

function validateTrackFile(file) {
  const extension = extensionOf(file.name || file.path || file.tempFilePath);
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    throw new Error("仅支持 MP3、M4A、AAC 或 WAV 音频");
  }
  if (!Number(file.size) || Number(file.size) > MAX_TRACK_SIZE) {
    throw new Error("单个音频不能超过 6 MB");
  }
  return extension;
}

function chooseUserTrack(callbacks = {}) {
  if (!wx.chooseMessageFile || !wx.getFileSystemManager || !wx.env || !wx.env.USER_DATA_PATH) {
    if (callbacks.fail) callbacks.fail(new Error("当前微信版本不支持导入本地音乐"));
    return;
  }
  const choose = () => {
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ALLOWED_EXTENSIONS,
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0];
        try {
          const extension = validateTrackFile(file || {});
          const id = `user-${Date.now()}`;
          const destination = `${wx.env.USER_DATA_PATH}/miyan-${id}.${extension}`;
          wx.getFileSystemManager().copyFile({
            srcPath: file.path || file.tempFilePath,
            destPath: destination,
            success: () => {
              if (callbacks.success) callbacks.success({
                id,
                name: String(file.name || `我的音乐.${extension}`).slice(0, 40),
                path: destination,
                size: Number(file.size),
                importedAt: Date.now(),
              });
            },
            fail: (error) => callbacks.fail && callbacks.fail(new Error(error.errMsg || "保存音乐失败")),
          });
        } catch (error) {
          if (callbacks.fail) callbacks.fail(error);
        }
      },
      fail: (error) => {
        if (String(error.errMsg || "").toLowerCase().includes("cancel")) {
          if (callbacks.cancel) callbacks.cancel();
          return;
        }
        if (callbacks.fail) callbacks.fail(new Error(error.errMsg || "选择音乐失败"));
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

function deleteUserTrack(track, callbacks = {}) {
  if (!track || !track.path || !wx.getFileSystemManager) {
    if (callbacks.success) callbacks.success();
    return;
  }
  wx.getFileSystemManager().unlink({
    filePath: track.path,
    success: () => callbacks.success && callbacks.success(),
    fail: (error) => {
      if (String(error.errMsg || "").includes("no such file")) {
        if (callbacks.success) callbacks.success();
        return;
      }
      if (callbacks.fail) callbacks.fail(error);
    },
  });
}

module.exports = {
  MAX_USER_TRACKS,
  chooseUserTrack,
  deleteUserTrack,
};


