const {
  CUSTOM_WORD_CATEGORIES,
  MAX_CUSTOM_WORDS,
  addCustomWords,
  chooseWordFile,
  clearCustomWords,
  deleteCustomWord,
  getMaxWordLength,
  loadCustomWords,
  parseCustomWordText,
  updateCustomWordCategory,
  updateCustomWordLanguage,
} = require("../../../utils/customWords");
const { getLanguage, setNavigationTitle } = require("../../../utils/i18n");

function localizeCategories(english) {
  return CUSTOM_WORD_CATEGORIES.map((item) => ({
    ...item,
    displayName: english ? item.nameEn : item.name,
  }));
}

Page({
  data: {
    categories: localizeCategories(false),
    selectedLanguage: "zh",
    filterLanguage: "all",
    maxWordLength: 12,
    selectedCategory: "general",
    filterCategory: "all",
    inputText: "",
    inputPlaceholder: "每行一个，也可用逗号分隔\n故宫\n兵马俑",
    words: [],
    visibleWords: [],
    totalCount: 0,
    remainingCount: MAX_CUSTOM_WORDS,
    isEnglish: false,
    importing: false,
  },

  onShow() {
    const isEnglish = getLanguage() === "en";
    const selectedLanguage = this.languageInitialized ? this.data.selectedLanguage : (isEnglish ? "en" : "zh");
    this.languageInitialized = true;
    setNavigationTitle("自建词库", "Custom Library");
    this.setData({
      isEnglish,
      categories: localizeCategories(isEnglish),
      selectedLanguage,
      maxWordLength: getMaxWordLength(selectedLanguage),
      inputPlaceholder: isEnglish
        ? "One per line, or separate with commas\nNew York\nEinstein"
        : "每行一个，也可用逗号分隔\n故宫\n兵马俑",
    });
    this.refreshWords();
  },

  refreshWords(words = loadCustomWords()) {
    const categoryNames = this.data.categories.reduce((result, item) => {
      result[item.id] = item.displayName;
      return result;
    }, {});
    const visibleWords = words
      .filter((item) => this.data.filterLanguage === "all" || item.language === this.data.filterLanguage)
      .filter((item) => this.data.filterCategory === "all" || item.category === this.data.filterCategory)
      .slice()
      .reverse()
      .map((item) => ({
        ...item,
        categoryName: categoryNames[item.category] || categoryNames.general,
        languageName: item.language === "en" ? "EN" : "中文",
      }));
    this.setData({
      words,
      visibleWords,
      totalCount: words.length,
      remainingCount: Math.max(0, MAX_CUSTOM_WORDS - words.length),
    });
  },

  selectCategory(event) {
    this.setData({ selectedCategory: event.currentTarget.dataset.id });
  },

  selectWordLanguage(event) {
    const selectedLanguage = event.currentTarget.dataset.id;
    this.setData({
      selectedLanguage,
      maxWordLength: getMaxWordLength(selectedLanguage),
    });
  },

  selectLanguageFilter(event) {
    this.setData({ filterLanguage: event.currentTarget.dataset.id }, () => this.refreshWords(this.data.words));
  },

  selectFilter(event) {
    this.setData({ filterCategory: event.currentTarget.dataset.id }, () => this.refreshWords(this.data.words));
  },

  updateInput(event) {
    this.setData({ inputText: event.detail.value });
  },

  addWords() {
    const candidates = parseCustomWordText(this.data.inputText);
    if (!candidates.length) {
      wx.showToast({ title: this.data.isEnglish ? "Enter at least one word" : "请先输入词语", icon: "none" });
      return;
    }
    const result = addCustomWords(candidates, this.data.selectedCategory, this.data.selectedLanguage);
    this.setData({ inputText: "" });
    this.refreshWords(result.words);
    const details = [];
    if (result.duplicates) details.push(this.data.isEnglish ? `${result.duplicates} duplicates` : `${result.duplicates} 个重复`);
    if (result.invalid) details.push(this.data.isEnglish ? `${result.invalid} invalid` : `${result.invalid} 个过长`);
    if (result.overflow) details.push(this.data.isEnglish ? `${result.overflow} over limit` : `${result.overflow} 个超出上限`);
    wx.showToast({
      title: this.data.isEnglish
        ? `Added ${result.added}${details.length ? ` · ${details.join(", ")}` : ""}`
        : `已添加 ${result.added} 个${details.length ? ` · ${details.join("、")}` : ""}`,
      icon: "none",
      duration: 2400,
    });
  },

  importWords() {
    if (this.data.importing) return;
    this.setData({ importing: true });
    chooseWordFile({
      success: (text) => {
        const imported = parseCustomWordText(text);
        this.setData({
          importing: false,
          inputText: [this.data.inputText, imported.join("\n")].filter(Boolean).join("\n"),
        });
        wx.showToast({
          title: this.data.isEnglish ? `Loaded ${imported.length} entries` : `已读取 ${imported.length} 条，请确认分类`,
          icon: "none",
        });
      },
      fail: (error) => {
        this.setData({ importing: false });
        wx.showToast({ title: error.message, icon: "none" });
      },
      cancel: () => this.setData({ importing: false }),
    });
  },

  deleteWord(event) {
    const words = deleteCustomWord(event.currentTarget.dataset.id);
    this.refreshWords(words);
  },

  changeCategory(event) {
    const id = event.currentTarget.dataset.id;
    wx.showActionSheet({
      itemList: this.data.categories.map((item) => item.displayName),
      success: ({ tapIndex }) => {
        const category = this.data.categories[tapIndex];
        if (!category) return;
        this.refreshWords(updateCustomWordCategory(id, category.id));
      },
    });
  },

  changeWordLanguage(event) {
    const id = event.currentTarget.dataset.id;
    const word = this.data.words.find((item) => item.id === id);
    wx.showActionSheet({
      itemList: ["中文", "English"],
      success: ({ tapIndex }) => {
        const language = tapIndex === 1 ? "en" : "zh";
        if (word && Array.from(word.word).length > getMaxWordLength(language)) {
          wx.showToast({ title: language === "zh" ? "该词超过中文 12 字限制" : "Entry is too long", icon: "none" });
          return;
        }
        const duplicate = word && this.data.words.some((item) => (
          item.id !== id && item.language === language && item.word.toLocaleLowerCase() === word.word.toLocaleLowerCase()
        ));
        if (duplicate) {
          wx.showToast({ title: this.data.isEnglish ? "That entry already exists in this language" : "该语言中已存在同名词条", icon: "none" });
          return;
        }
        this.refreshWords(updateCustomWordLanguage(id, language));
      },
    });
  },

  clearAll() {
    if (!this.data.totalCount) return;
    wx.showModal({
      title: this.data.isEnglish ? "Clear custom library?" : "清空自建词库？",
      content: this.data.isEnglish
        ? `All ${this.data.totalCount} local entries will be removed. This cannot be undone.`
        : `本机保存的 ${this.data.totalCount} 个词条将全部删除，此操作无法撤销。`,
      confirmText: this.data.isEnglish ? "Clear" : "全部清空",
      confirmColor: "#ee3f63",
      success: ({ confirm }) => {
        if (confirm) this.refreshWords(clearCustomWords());
      },
    });
  },

  showFormatHelp() {
    wx.showModal({
      title: this.data.isEnglish ? "Import format" : "导入格式",
      content: this.data.isEnglish
        ? `Use TXT or CSV. Separate words with new lines, commas or semicolons. The selected language currently allows up to ${this.data.maxWordLength} characters per entry.`
        : `支持 TXT 或 CSV。每行一个词，也可以用逗号、分号分隔；当前所选语言每个词最多 ${this.data.maxWordLength} 个字符。请先把文件发送到微信会话，再从这里选择。`,
      showCancel: false,
    });
  },
});


