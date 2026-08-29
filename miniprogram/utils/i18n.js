const LANGUAGE_KEY = "miyan-night:language";

let volatileLanguage = null;
let storageWarningShown = false;

function reportStorageFailure(error) {
  console.error("Language storage is unavailable", error);
  if (storageWarningShown) return;
  storageWarningShown = true;
  try {
    if (wx.showToast) wx.showToast({ title: "存储不可用，本次语言选择仅临时保留", icon: "none", duration: 3200 });
  } catch (toastError) {
    console.warn("Unable to show language storage warning", toastError);
  }
}

function getLanguage() {
  try {
    const language = volatileLanguage || wx.getStorageSync(LANGUAGE_KEY);
    return language === "en" ? "en" : "zh";
  } catch (error) {
    return volatileLanguage === "en" ? "en" : "zh";
  }
}

function setLanguage(language) {
  const normalized = language === "en" ? "en" : "zh";
  try {
    wx.setStorageSync(LANGUAGE_KEY, normalized);
    volatileLanguage = null;
  } catch (error) {
    volatileLanguage = normalized;
    reportStorageFailure(error);
  }
  return normalized;
}

function isEnglish() {
  return getLanguage() === "en";
}

function setNavigationTitle(zhTitle, enTitle) {
  wx.setNavigationBarTitle({ title: isEnglish() ? enTitle : zhTitle });
}

module.exports = {
  getLanguage,
  isEnglish,
  setLanguage,
  setNavigationTitle,
};


