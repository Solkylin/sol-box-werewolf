/*
 * WeChat privacy authorization compatibility layer.
 *
 * Newer base libraries expose wx.requirePrivacyAuthorize. Older runtimes do
 * not have the API; in that case the normal API call is left to the runtime
 * and the wrapper resolves so existing devices are not broken.
 */
let pendingAuthorization = null;

function getWxApi() {
  return typeof wx === "undefined" ? null : wx;
}

function isPrivacyAuthorizationError(error) {
  const raw = String(error && (error.errMsg || error.message || "")).toLowerCase();
  const code = String(error && (error.errCode || error.code || "")).toLowerCase();
  return code.includes("privacy") || raw.includes("privacy") || raw.includes("隐私");
}

function hasPrivacyAuthorizationSupport() {
  const wxApi = getWxApi();
  if (!wxApi) return false;
  return typeof (wxApi.requirePrivacyAuthorize || wxApi.requestPrivacyAuthorize) === "function";
}

function requestPrivacyAuthorize() {
  const wxApi = getWxApi();
  // The privacy APIs were added after the first supported mini-program base
  // libraries. Without them, preserve the pre-existing behavior.
  const authorize = wxApi && (wxApi.requirePrivacyAuthorize || wxApi.requestPrivacyAuthorize);
  if (typeof authorize !== "function") return Promise.resolve({ authorized: true, supported: false });
  if (pendingAuthorization) return pendingAuthorization;

  pendingAuthorization = new Promise((resolve, reject) => {
    try {
      authorize.call(wxApi, {
        success: (result) => resolve({ ...(result || {}), authorized: true, supported: true }),
        fail: reject,
      });
    } catch (error) {
      reject(error);
    }
  }).finally(() => {
    pendingAuthorization = null;
  });
  return pendingAuthorization;
}

/**
 * Clipboard writes are listed by WeChat as a clipboard privacy interface.
 * Keep the callback-shaped API used by the pages while ensuring the privacy
 * gate is completed before the platform call on newer base libraries.
 */
function setClipboardData(options = {}) {
  const wxApi = getWxApi();
  if (!wxApi || typeof wxApi.setClipboardData !== "function") {
    if (typeof options.fail === "function") options.fail(new Error("当前微信版本不支持剪切板"));
    return;
  }
  const run = () => wxApi.setClipboardData(options);
  if (!hasPrivacyAuthorizationSupport()) {
    run();
    return;
  }
  requestPrivacyAuthorize().then(run).catch((error) => {
    if (typeof options.fail === "function") options.fail(error);
  });
}

// Keep both names available: requestPrivacyAuthorize is the public wrapper,
// while requirePrivacyAuthorize reads naturally at each sensitive call site.
const requirePrivacyAuthorize = requestPrivacyAuthorize;

module.exports = {
  hasPrivacyAuthorizationSupport,
  isPrivacyAuthorizationError,
  requestPrivacyAuthorize,
  requirePrivacyAuthorize,
  setClipboardData,
};


