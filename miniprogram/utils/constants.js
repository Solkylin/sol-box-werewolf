const ROLE = Object.freeze({
  SEER: "seer",
  WEREWOLF: "werewolf",
  VILLAGER: "villager",
});

const ROLE_META = Object.freeze({
  [ROLE.SEER]: {
    name: "先知",
    nameEn: "Seer",
    icon: "◉",
    color: "#58a6ff",
    description: "你知道谜底。暗中引导大家，但不要暴露身份。",
    descriptionEn: "You know the secret word. Guide the group without revealing yourself.",
  },
  [ROLE.WEREWOLF]: {
    name: "狼人",
    nameEn: "Werewolf",
    icon: "▲",
    color: "#ff506c",
    description: "你知道谜底。悄悄误导大家，并找出先知。",
    descriptionEn: "You know the word. Mislead the group and identify the Seer.",
  },
  [ROLE.VILLAGER]: {
    name: "村民",
    nameEn: "Villager",
    icon: "●",
    color: "#f4c95d",
    description: "你不知道谜底。通过提问找出正确答案。",
    descriptionEn: "You do not know the word. Find it by asking questions.",
  },
});

const DIFFICULTIES = Object.freeze([
  { id: "superEasy", name: "超级简单", nameEn: "Very Easy" },
  { id: "easy", name: "简单", nameEn: "Easy" },
  { id: "medium", name: "中等", nameEn: "Medium" },
  { id: "hard", name: "困难", nameEn: "Hard" },
  { id: "absurd", name: "荒谬", nameEn: "Absurd" },
]);

const THEMES = Object.freeze([
  { id: "mixed", name: "综合混合", nameEn: "Mixed", description: "各类别均衡出现", descriptionEn: "A balanced mix of all categories" },
  { id: "peopleHistory", name: "人物历史", nameEn: "People & History", description: "人物、事件与文明", descriptionEn: "People, events and civilizations" },
  { id: "geography", name: "城市地理", nameEn: "Cities & Geography", description: "城市、地貌与自然", descriptionEn: "Cities, landforms and nature" },
  { id: "knowledge", name: "学科知识", nameEn: "Knowledge", description: "科学、数学与人文", descriptionEn: "Science, maths and humanities" },
  { id: "dailyLife", name: "生活百科", nameEn: "Daily Life", description: "用品、动作与常识", descriptionEn: "Objects, actions and common knowledge" },
  { id: "internet", name: "互联网梗", nameEn: "Internet Culture", description: "热词、社交与数码", descriptionEn: "Memes, social media and digital life" },
]);

const ANSWERS = Object.freeze([
  { id: "yes", label: "对", labelEn: "Yes", icon: "✓", tone: "green" },
  { id: "no", label: "错", labelEn: "No", icon: "×", tone: "red" },
  { id: "unknown", label: "不知道", labelEn: "Unknown", icon: "?", tone: "blue" },
  { id: "close", label: "接近了", labelEn: "Close", icon: "◎", tone: "orange" },
  { id: "far", label: "差很远", labelEn: "Far", icon: "↘", tone: "purple" },
]);

module.exports = {
  ANSWERS,
  DIFFICULTIES,
  ROLE,
  ROLE_META,
  THEMES,
};


