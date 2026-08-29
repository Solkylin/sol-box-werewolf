const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");

Page({
  data: { isEnglish: false },
  onShow() {
    const isEnglish = getLanguage() === "en";
    setNavigationTitle("游戏规则", "How to Play");
    this.setData({ isEnglish });
  },
});


