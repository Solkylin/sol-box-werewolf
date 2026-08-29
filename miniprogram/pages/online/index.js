const { getLanguage } = require("../../utils/i18n");

const ONLINE_ROUTE = "/subpackages/werewolf/online/index";

function buildTarget(options = {}) {
  const query = Object.keys(options)
    .sort()
    .filter((key) => options[key] !== undefined && options[key] !== null && String(options[key]) !== "")
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(options[key]))}`)
    .join("&");
  return query ? `${ONLINE_ROUTE}?${query}` : ONLINE_ROUTE;
}

Page({
  data: {
    failed: false,
    isEnglish: false,
  },

  onLoad(options = {}) {
    this.targetUrl = buildTarget(options);
    this.setData({ isEnglish: getLanguage() === "en" });
    this.forward();
  },

  forward() {
    this.setData({ failed: false });
    wx.redirectTo({
      url: this.targetUrl || ONLINE_ROUTE,
      fail: (error) => {
        console.warn("Unable to load the Werewolf subpackage", error);
        this.setData({ failed: true });
      },
    });
  },
});

