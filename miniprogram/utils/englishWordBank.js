// English-only corpus for language-learning games. Entries are grouped by
// gameplay difficulty and the same knowledge domains used by the Chinese bank.
const ENGLISH_CATEGORY_BANK = Object.freeze({
  superEasy: {
    people: ["Albert Einstein", "William Shakespeare", "Taylor Swift", "Michael Jordan", "Marie Curie", "Leonardo da Vinci", "Charlie Chaplin", "Harry Potter", "Sherlock Holmes", "Santa Claus"],
    worldCities: ["New York", "London", "Paris", "Tokyo", "Sydney", "Beijing", "Shanghai", "Rome", "Cairo", "Singapore"],
    animals: ["butterfly", "dolphin", "elephant", "giraffe", "kangaroo", "penguin", "tiger", "rabbit", "panda", "turtle"],
    foods: ["sandwich", "chocolate", "ice cream", "hamburger", "spaghetti", "strawberry", "watermelon", "popcorn", "pancake", "dumpling"],
    household: ["toothbrush", "umbrella", "refrigerator", "television", "backpack", "mirror", "pillow", "scissors", "flashlight", "alarm clock"],
    actions: ["take a photo", "brush your teeth", "go swimming", "tell a joke", "make a wish", "shake hands", "fall asleep", "ride a bicycle", "sing a song", "open the door"],
    adjectives: ["happy", "brave", "quiet", "clever", "friendly", "hungry", "beautiful", "dangerous", "expensive", "comfortable"],
    schoolScience: ["the Earth", "the Moon", "the Sun", "rainbow", "volcano", "dinosaur", "magnet", "telescope", "temperature", "solar system"],
    commonKnowledge: ["birthday party", "New Year's Day", "traffic light", "phone number", "weather forecast", "credit card", "shopping list", "school uniform", "public holiday", "time zone"],
    internetCulture: ["selfie", "emoji", "hashtag", "livestream", "podcast", "video game", "social media", "online shopping", "group chat", "Wi-Fi"],
  },
  easy: {
    people: ["Isaac Newton", "Charles Darwin", "Pablo Picasso", "Wolfgang Mozart", "Jane Austen", "Mark Twain", "Nelson Mandela", "Steve Jobs", "Walt Disney", "Usain Bolt"],
    historicalEvents: ["the Renaissance", "the Industrial Revolution", "the Moon landing", "the Silk Road", "the Gold Rush", "the Cold War", "the Great Depression", "the Olympic Games", "the French Revolution", "the Berlin Wall"],
    worldCities: ["Los Angeles", "Berlin", "Moscow", "Venice", "Dubai", "Toronto", "Bangkok", "Seoul", "Amsterdam", "Mexico City"],
    geography: ["Mount Everest", "the Sahara Desert", "the Amazon rainforest", "the Pacific Ocean", "the North Pole", "the equator", "a tropical island", "a waterfall", "a coral reef", "a glacier"],
    toolsAppliances: ["washing machine", "microwave oven", "air conditioner", "vacuum cleaner", "coffee machine", "remote control", "power bank", "hair dryer", "electric fan", "fire extinguisher"],
    actions: ["make a decision", "keep a promise", "catch a cold", "miss the bus", "lose your way", "stand in line", "change your mind", "save money", "solve a problem", "take a break"],
    adjectives: ["confident", "patient", "curious", "generous", "crowded", "smooth", "ancient", "modern", "ordinary", "surprising"],
    basicScience: ["gravity", "oxygen", "carbon dioxide", "electricity", "photosynthesis", "food chain", "blood type", "water cycle", "DNA", "fossil"],
    mathLanguage: ["right angle", "prime number", "decimal point", "percentage", "metaphor", "synonym", "antonym", "pronunciation", "punctuation", "paragraph"],
    concepts: ["freedom", "friendship", "responsibility", "success", "failure", "memory", "secret", "choice", "luck", "habit"],
    literatureMedia: ["The Little Prince", "Romeo and Juliet", "Alice in Wonderland", "The Lion King", "The Old Man and the Sea", "Robinson Crusoe", "The Great Gatsby", "Forrest Gump", "Star Wars", "The Lord of the Rings"],
    internetCulture: ["go viral", "follow back", "content creator", "screen time", "digital detox", "clickbait", "meme", "influencer", "trending topic", "online course"],
  },
  medium: {
    people: ["Stephen Hawking", "Alan Turing", "Nikola Tesla", "Virginia Woolf", "Ernest Hemingway", "Frida Kahlo", "Martin Luther King", "Florence Nightingale", "Amelia Earhart", "Agatha Christie"],
    historicalEvents: ["the Enlightenment", "the Age of Exploration", "the American Civil War", "the Space Race", "the Black Death", "the Reformation", "the Cuban Missile Crisis", "the Boston Tea Party", "the Battle of Waterloo", "the fall of Rome"],
    citiesCivilizations: ["Machu Picchu", "Pompeii", "Jerusalem", "Istanbul", "Athens", "Florence", "Rio de Janeiro", "Petra", "Angkor Wat", "the Mayan civilization"],
    geography: ["continental drift", "monsoon climate", "tectonic plate", "ocean current", "river delta", "active volcano", "coastal erosion", "mountain range", "rain shadow", "natural habitat"],
    dailyLife: ["work-life balance", "comfort zone", "first impression", "personal space", "quality time", "daily routine", "emergency contact", "customer service", "carbon footprint", "sense of humor"],
    actions: ["take something for granted", "come to a conclusion", "make a difference", "draw attention to", "adapt to change", "reach an agreement", "overcome a challenge", "broaden your horizons", "take responsibility", "express an opinion"],
    adjectives: ["ambiguous", "innovative", "efficient", "sustainable", "significant", "controversial", "flexible", "independent", "competitive", "unpredictable"],
    science: ["renewable energy", "climate change", "genetic engineering", "artificial intelligence", "ecosystem", "biodiversity", "immune system", "electromagnetic wave", "natural selection", "greenhouse effect"],
    mathematics: ["probability", "coordinate system", "standard deviation", "binary number", "golden ratio", "linear equation", "data analysis", "random variable", "symmetry", "arithmetic sequence"],
    languageHumanities: ["body language", "cultural identity", "oral tradition", "figure of speech", "critical thinking", "historical context", "mother tongue", "cultural heritage", "point of view", "double meaning"],
    societyEconomy: ["consumer behavior", "supply and demand", "social distance", "peer pressure", "generation gap", "public opinion", "equal opportunity", "urbanization", "inflation", "remote work"],
    internetCulture: ["doomscrolling", "FOMO", "main character energy", "touch grass", "living rent-free", "plot twist", "hot take", "low-key", "high-key", "throwback"],
  },
  hard: {
    people: ["Socrates", "Aristotle", "Immanuel Kant", "René Descartes", "Ludwig Wittgenstein", "Hannah Arendt", "Richard Feynman", "Carl Jung"],
    historicalEvents: ["the Treaty of Versailles", "the Meiji Restoration", "the Glorious Revolution", "the Protestant Reformation", "the Bretton Woods Conference", "the Manhattan Project", "the Marshall Plan", "the Watergate scandal"],
    civilizationsPlaces: ["Mesopotamia", "Constantinople", "Alexandria Library", "Easter Island", "Samarqand", "Troy", "Babylon", "Mohenjo-daro"],
    geography: ["Coriolis effect", "thermal circulation", "permafrost", "plate subduction", "ocean trench", "geomagnetic reversal", "offshore current", "alluvial fan"],
    psychology: ["cognitive dissonance", "confirmation bias", "placebo effect", "survivorship bias", "bystander effect", "self-fulfilling prophecy", "collective unconscious", "loss aversion"],
    economicsSystems: ["opportunity cost", "sunk cost", "comparative advantage", "information asymmetry", "moral hazard", "network effect", "market equilibrium", "game theory"],
    physics: ["quantum entanglement", "special relativity", "gravitational wave", "dark matter", "uncertainty principle", "Doppler effect", "quantum tunneling", "event horizon"],
    biologyChemistry: ["epigenetics", "protein folding", "oxidation reaction", "cellular respiration", "gene expression", "antibiotic resistance", "neurotransmitter", "homeostasis"],
    logic: ["Occam's razor", "prisoner's dilemma", "circular reasoning", "false dilemma", "straw man argument", "necessary condition", "counterfactual", "Bayesian inference"],
    mathematics: ["Fibonacci sequence", "Fourier transform", "non-Euclidean geometry", "Möbius strip", "chaos theory", "topology", "Monte Carlo method", "normal distribution"],
    philosophy: ["existentialism", "utilitarianism", "free will", "determinism", "nihilism", "the ship of Theseus", "first principles", "the brain in a vat"],
    languageCulture: ["Knowledge is power", "Less is more", "Time is money", "To be or not to be", "Fortune favors the bold", "The truth will out", "Stay hungry, stay foolish", "Actions speak louder"],
    technology: ["federated learning", "zero-knowledge proof", "edge computing", "digital twin", "quantum computing", "neural network", "homomorphic encryption", "brain-computer interface"],
    complexConcepts: ["paradigm shift", "emergent behavior", "complex system", "collective intelligence", "technological singularity", "antifragility", "metacognition", "systemic risk"],
    internetCulture: ["algorithmic bubble", "attention economy", "parasocial relationship", "digital nomad", "rage bait", "chronically online", "virtual identity", "information overload"],
  },
  absurd: {
    objects: ["a jealous refrigerator", "an overthinking toaster", "a sleepy alarm clock", "a camera with stage fright", "a keyboard on vacation", "a dramatic umbrella", "a homesick suitcase", "a rebellious remote", "a philosophical spoon", "a Wi-Fi router in therapy"],
    animals: ["a penguin in a business suit", "a cat doing homework", "a goldfish with a diary", "a turtle running late", "a dolphin ordering coffee", "a panda writing emails", "a fox telling dad jokes", "a llama on social media", "a shark afraid of water", "an owl missing the night shift"],
    nature: ["the Sun calling in sick", "a cloud with trust issues", "the Moon losing its keys", "a rainbow in black and white", "a volcano taking a nap", "a snowman on summer break", "the wind asking for directions", "a star afraid of the dark", "the ocean running out of waves", "a mountain scared of heights"],
    timeSpace: ["Monday in disguise", "yesterday's tomorrow", "a weekend with overtime", "time stuck in traffic", "a shortcut to nowhere", "an expired future", "a borrowed memory", "a dream with subtitles", "midnight at noon", "a calendar skipping Monday"],
    food: ["a cookie with commitment issues", "a salad telling secrets", "a pizza applying for a job", "a nervous cup of coffee", "a cake afraid of birthdays", "a noodle solving a mystery", "ice cream refusing to melt", "a potato becoming famous", "a sandwich writing poetry", "popcorn at a quiet meeting"],
    scenes: ["spill the tea", "break the ice", "hit the books", "cost an arm and a leg", "when pigs fly", "barking up the wrong tree", "let the cat out of the bag", "under the weather", "once in a blue moon", "the elephant in the room"],
    concepts: ["common sense on holiday", "luck forgetting its password", "silence speaking too loudly", "patience in airplane mode", "logic leaving the group chat", "motivation hitting snooze", "confidence buffering", "curiosity opening every door", "honesty using a filter", "freedom asking permission"],
    internet: ["ghosted by my alarm", "main character syndrome", "delulu is the solulu", "my last brain cell", "the internet broke again", "an NPC with opinions", "plot armor", "a professional lurker", "replying in my head", "typing and deleting"],
  },
});

const ENGLISH_WORD_BANK = Object.keys(ENGLISH_CATEGORY_BANK).reduce((result, difficulty) => {
  result[difficulty] = Object.keys(ENGLISH_CATEGORY_BANK[difficulty])
    .reduce((words, category) => words.concat(ENGLISH_CATEGORY_BANK[difficulty][category]), []);
  return result;
}, {});

module.exports = {
  ENGLISH_CATEGORY_BANK,
  ENGLISH_WORD_BANK,
};


