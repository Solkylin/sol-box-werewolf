// 词条按“认知难度 × 知识域”人工筛选。开放语料仅用于发现候选词和校对常见度，
// 不复制任何商业桌游卡牌；来源与维护规则见 docs/WORD_BANK.md。
const { ENGLISH_CATEGORY_BANK, ENGLISH_WORD_BANK } = require("./englishWordBank");
const BASE_CATEGORY_BANK = Object.freeze({
  superEasy: {
    animals: ["猫咪", "小狗", "熊猫", "兔子", "大象", "长颈鹿", "企鹅", "海豚", "老虎", "乌龟"],
    foods: ["苹果", "香蕉", "西瓜", "蛋糕", "面条", "饺子", "冰淇淋", "牛奶", "鸡蛋", "爆米花"],
    household: ["手机", "钥匙", "雨伞", "牙刷", "书包", "眼镜", "铅笔", "冰箱", "电视", "闹钟"],
    furniture: ["沙发", "床", "衣柜", "餐桌", "椅子", "书架", "茶几", "台灯", "窗帘", "镜子"],
    transport: ["汽车", "火车", "飞机", "自行车", "公交车", "地铁", "轮船", "出租车", "救护车", "红绿灯"],
    natureLandforms: ["太阳", "月亮", "星星", "大海", "高山", "沙滩", "河流", "森林", "瀑布", "彩虹"],
    citiesLandmarks: ["北京", "上海", "广州", "深圳", "成都", "西安", "长城", "故宫", "东方明珠", "天安门"],
    peopleCharacters: ["孔子", "李白", "孙悟空", "哪吒", "牛顿", "爱因斯坦", "鲁迅", "姚明", "成龙", "贝多芬"],
    actions: ["跑步", "跳舞", "唱歌", "睡觉", "刷牙", "洗澡", "拍照", "游泳", "鼓掌", "打喷嚏"],
    adjectives: ["开心", "难过", "勇敢", "害羞", "安静", "热闹", "干净", "聪明", "透明", "柔软"],
    schoolScience: ["地球", "太阳系", "恐龙", "火山", "磁铁", "细胞", "温度计", "显微镜", "望远镜", "机器人"],
    artsEntertainment: ["足球", "篮球", "钢琴", "电影", "魔术", "烟花", "风筝", "跷跷板", "旋转木马", "卡拉OK"],
    jobsPlaces: ["医生", "老师", "厨师", "警察", "消防员", "医院", "学校", "公园", "超市", "图书馆"],
    commonKnowledge: ["十二生肖", "四季", "星期天", "生日", "春节", "国旗", "人民币", "二维码", "快递", "导航"],
    internetCulture: ["点赞", "直播", "表情包", "短视频", "网红", "弹幕", "朋友圈", "红包", "扫码", "热搜"],
  },
  easy: {
    people: ["秦始皇", "诸葛亮", "苏轼", "李清照", "达芬奇", "莎士比亚", "居里夫人", "伽利略", "拿破仑", "马可波罗"],
    historicalEvents: ["丝绸之路", "郑和下西洋", "赤壁之战", "楚汉争霸", "虎门销烟", "辛亥革命", "文艺复兴", "工业革命", "阿波罗登月", "泰坦尼克号"],
    worldCities: ["东京", "巴黎", "伦敦", "纽约", "悉尼", "开罗", "罗马", "威尼斯", "迪拜", "莫斯科"],
    geography: ["珠穆朗玛峰", "撒哈拉沙漠", "亚马孙雨林", "青藏高原", "黄土高原", "长江三峡", "死海", "尼罗河", "富士山", "大堡礁"],
    toolsAppliances: ["扫地机器人", "空气炸锅", "洗衣机", "吹风机", "电饭锅", "保温杯", "遥控器", "充电宝", "订书机", "灭火器"],
    actions: ["犹豫", "排队", "打哈欠", "眨眼", "拥抱", "冲浪", "露营", "潜水", "搬家", "迷路"],
    adjectives: ["潮湿", "拥挤", "锋利", "熟练", "固执", "慷慨", "平坦", "模糊", "烫手", "刺眼"],
    naturalPhenomena: ["极光", "海市蜃楼", "潮汐", "流星雨", "日食", "月食", "龙卷风", "回南天", "雾凇", "沙尘暴"],
    basicScience: ["光合作用", "重力", "蒸发", "食物链", "摩擦力", "化石", "北极星", "氧气", "血型", "基因"],
    mathLanguage: ["勾股定理", "圆周率", "乘法口诀", "分数", "质数", "成语", "标点符号", "反义词", "比喻", "日记"],
    cultureArts: ["京剧", "书法", "剪纸", "围棋", "象棋", "皮影戏", "唐诗", "油画", "交响乐", "芭蕾舞"],
    concepts: ["记忆", "秘密", "运气", "规则", "习惯", "误会", "默契", "线索", "灵感", "选择"],
    commonKnowledge: ["二十四节气", "四大名著", "八大行星", "七大洲", "四大发明", "五线谱", "三原色", "北斗七星", "急救电话", "世界地图"],
    hobbiesSports: ["羽毛球", "乒乓球", "滑板", "滑雪", "马拉松", "攀岩", "钓鱼", "拼图", "摄影", "烘焙"],
    internetCulture: ["摸鱼", "社恐", "社牛", "破防", "种草", "拔草", "吃瓜", "上头", "带货", "云玩家"],
  },
  medium: {
    people: ["王羲之", "张衡", "司马迁", "王安石", "玄奘", "哥白尼", "梵高", "海明威", "图灵", "特斯拉"],
    historicalEvents: ["玄武门之变", "安史之乱", "靖康之变", "百家争鸣", "大航海时代", "启蒙运动", "法国大革命", "黑死病", "美国淘金热", "柏林墙倒塌"],
    citiesCivilizations: ["洛阳", "敦煌", "拉萨", "耶路撒冷", "伊斯坦布尔", "雅典", "佛罗伦萨", "里约热内卢", "马丘比丘", "庞贝古城"],
    geography: ["喀斯特地貌", "雅丹地貌", "丹霞地貌", "季风气候", "大陆架", "海沟", "冰川", "三角洲", "盆地", "活火山"],
    dailyLife: ["保质期", "目的地", "纪念品", "备忘录", "安全感", "边界感", "双面胶", "共享单车", "无糖饮料", "隐形眼镜"],
    actions: ["临时起意", "欲言又止", "故作镇定", "随机应变", "见机行事", "自圆其说", "争先恐后", "一拍即合", "半途而废", "反复横跳"],
    adjectives: ["漫不经心", "若有所思", "不知所措", "理直气壮", "小心翼翼", "势不可挡", "模棱两可", "恰到好处", "截然相反", "耐人寻味"],
    science: ["板块运动", "牛顿第一定律", "元素周期表", "生态系统", "DNA双螺旋", "声波", "折射", "惯性", "疫苗", "光年"],
    mathematics: ["概率", "平均数", "坐标系", "抛物线", "排列组合", "黄金分割", "等差数列", "二进制", "函数", "对称轴"],
    languageHumanities: ["象形文字", "通假字", "倒叙", "双关语", "修辞手法", "文化遗产", "口述历史", "地方方言", "神话体系", "民间传说"],
    societyEconomy: ["消费冲动", "刻板印象", "从众心理", "拖延症", "冷知识", "仪式感", "社交距离", "供求关系", "通货膨胀", "品牌效应"],
    technology: ["人工智能", "人脸识别", "云存储", "自动驾驶", "虚拟现实", "无人机", "区块链", "智能家居", "算法推荐", "数字人民币"],
    concepts: ["时间胶囊", "平行世界", "既视感", "盲区", "临界点", "归属感", "同理心", "潜意识", "身份认同", "因果关系"],
    commonKnowledge: ["世界时区", "公历闰年", "国际日期变更线", "诺贝尔奖", "文化遗产日", "赤道", "本初子午线", "南北回归线", "联合国", "奥林匹克精神"],
    internetCulture: ["电子榨菜", "情绪价值", "松弛感", "显眼包", "班味", "内卷", "躺平", "硬控", "反向旅游", "数字游民"],
  },
  hard: {
    people: ["墨子", "王阳明", "顾恺之", "沈括", "徐霞客", "阿基米德", "笛卡尔", "康德", "薛定谔", "维特根斯坦"],
    historicalEvents: ["商鞅变法", "王安石变法", "土木堡之变", "澶渊之盟", "凡尔登战役", "宗教改革", "明治维新", "光荣革命", "古巴导弹危机", "布雷顿森林会议"],
    civilizationsPlaces: ["良渚古城", "二里头遗址", "特洛伊古城", "吴哥窟", "佩特拉古城", "复活节岛", "撒马尔罕", "君士坦丁堡", "巴比伦空中花园", "亚历山大图书馆"],
    geography: ["板块俯冲", "海底扩张", "地磁倒转", "焚风效应", "雨影区", "热盐环流", "冻土层", "冲积扇", "断层湖", "离岸流"],
    psychology: ["幸存者偏差", "安慰剂效应", "集体潜意识", "条件反射", "认知失调", "确认偏误", "吊桥效应", "峰终定律", "自证预言", "旁观者效应"],
    economicsSystems: ["沉没成本", "机会成本", "路径依赖", "信息茧房", "马太效应", "长尾效应", "黑天鹅事件", "公地悲剧", "博弈论", "熵增"],
    physics: ["量子纠缠", "相对论", "非牛顿流体", "薛定谔的猫", "混沌理论", "多普勒效应", "暗物质", "费米悖论", "测不准原理", "引力波"],
    biologyChemistry: ["线粒体", "内质网", "孟德尔遗传", "自然选择", "共生关系", "催化剂", "同位素", "酸碱中和", "氧化还原", "蛋白质折叠"],
    logic: ["二律背反", "奥卡姆剃刀", "囚徒困境", "因果倒置", "循环论证", "电车难题", "归纳谬误", "必要条件", "反事实", "贝叶斯推断"],
    mathematics: ["黎曼猜想", "哥德尔不完备定理", "莫比乌斯环", "分形几何", "拓扑学", "蒙特卡洛方法", "傅里叶变换", "斐波那契数列", "非欧几何", "混沌映射"],
    philosophy: ["存在主义", "虚无主义", "决定论", "自由意志", "缸中之脑", "忒修斯之船", "永恒轮回", "功利主义", "不可知论", "第一性原理"],
    languageCulture: ["互文", "意识流", "陌生化", "符号学", "叙事视角", "集体记忆", "文化母题", "意象", "通感", "解构主义"],
    technology: ["图灵测试", "零知识证明", "联邦学习", "边缘计算", "数字孪生", "量子计算", "生成对抗网络", "神经网络", "同态加密", "拜占庭容错"],
    complexConcepts: ["涌现", "复杂系统", "范式转移", "生态位", "蜂群思维", "记忆宫殿", "乌合之众", "元认知", "反脆弱", "技术奇点"],
    internetCulture: ["赛博对账", "预制朋友圈", "具身智能", "村咖", "谷子经济", "活人感", "赛博朋克", "互联网嘴替", "信息差", "注意力经济"],
  },
  absurd: {
    objects: ["会做梦的计算器", "迷路的指南针", "失眠的枕头", "怕黑的手电筒", "会说谎的镜子", "喜欢安静的闹钟", "忘记密码的保险箱", "罢工的遥控器", "想退休的打印机", "有洁癖的垃圾桶"],
    animals: ["给企鹅打领带", "穿雨衣的鱼", "正在面试的章鱼", "不会飞的超人鸟", "在月球遛狗", "替猫咪写作业", "考驾照的蜗牛", "开咖啡店的北极熊", "直播带货的树懒", "学会潜水的骆驼"],
    nature: ["冰箱里的夏天", "害怕高度的云", "拒绝下雨的乌云", "倒着生长的树", "正在减肥的黑洞", "住在海底的火山", "会迟到的影子", "打喷嚏的月亮", "忘记发光的星星", "穿毛衣的太阳"],
    timeSpace: ["月亮的备用钥匙", "只在周二出现的门", "正在休假的时间", "没有结尾的故事", "昨天寄来的明天", "装进口袋的黄昏", "排队下班的星星", "迷路在原地", "过期的未来", "被折叠的星期三"],
    food: ["不愿融化的雪糕", "正在开会的薯条", "拥有秘密的蛋糕", "想当主食的草莓", "会打嗝的汽水", "害怕被吃的饺子", "研究哲学的泡面", "独自旅行的爆米花", "练瑜伽的烤鸭", "假装蔬菜的巧克力"],
    scenes: ["没有观众的掌声", "会唱歌的红绿灯", "不会游泳的潜水艇", "在沙漠里堆雪人", "给影子拍证件照", "向机器人借橡皮", "在梦里设置闹钟", "给回声打电话", "在图书馆办演唱会", "给空气寄快递"],
    concepts: ["情绪价值欠费", "运气忘带身份证", "灵感正在堵车", "秘密开了免提", "规则偷偷请假", "尴尬突然加班", "沉默说个不停", "记忆自动更新", "选择题拒绝选择", "常识离家出走"],
    internet: ["给WiFi讲道理", "表情包本人出庭", "热搜在冷宫排队", "弹幕迷失方向", "二维码长出刘海", "朋友圈开启隐身", "算法开始摸鱼", "直播间集体闭麦", "云玩家真的上云", "手机向充电器道歉"],
  },
});

// 扩展词包与基础词库分离，便于持续审阅、回滚和按类别维护。
const CATEGORY_ADDITIONS = Object.freeze({
  superEasy: {
    animals: ["松鼠", "斑马", "袋鼠", "海狮"],
    foods: ["草莓", "汉堡", "火锅", "薯条"],
    household: ["毛巾", "水杯", "剪刀", "梳子"],
    furniture: ["书桌", "枕头", "马桶", "鞋柜"],
    transport: ["摩托车", "直升机", "缆车", "校车"],
    natureLandforms: ["湖泊", "草原", "岛屿", "山洞"],
    citiesLandmarks: ["杭州", "重庆", "南京", "香港"],
    peopleCharacters: ["屈原", "花木兰", "关羽", "张飞"],
    actions: ["吃饭", "写字", "大笑", "哭泣"],
    adjectives: ["温暖", "寒冷", "明亮", "沉重"],
    schoolScience: ["植物", "动物", "水蒸气", "指南针"],
    artsEntertainment: ["排球", "小提琴", "漫画", "积木"],
    jobsPlaces: ["司机", "护士", "商场", "电影院"],
    commonKnowledge: ["交通规则", "天气预报", "身份证", "垃圾分类"],
    internetCulture: ["搜索", "网购", "外卖", "语音消息"],
    clothing: ["短袖", "外套", "毛衣", "裙子", "牛仔裤", "运动鞋", "拖鞋", "帽子", "手套", "袜子", "皮带", "背包"],
    bodySenses: ["眼睛", "耳朵", "鼻子", "嘴巴", "手掌", "脚趾", "心跳", "呼吸", "声音", "气味", "味道", "影子"],
    weatherTime: ["春天", "夏天", "秋天", "冬天", "清晨", "中午", "黄昏", "夜晚", "晴天", "阴天", "暴雨", "下雪"],
  },
  easy: {
    people: ["郑成功", "岳飞", "莫扎特", "毕加索"],
    historicalEvents: ["开元盛世", "鸦片战争", "五四运动", "诺曼底登陆"],
    worldCities: ["首尔", "柏林", "新加坡", "洛杉矶"],
    geography: ["黄河", "马里亚纳海沟", "乞力马扎罗山", "贝加尔湖"],
    toolsAppliances: ["微波炉", "吸尘器", "电磁炉", "榨汁机"],
    actions: ["迟到", "道歉", "求婚", "庆祝"],
    adjectives: ["苦涩", "光滑", "粗糙", "滚烫"],
    naturalPhenomena: ["雷暴", "台风", "霜冻", "彩霞"],
    basicScience: ["叶绿素", "二氧化碳", "电流", "水循环"],
    mathLanguage: ["平行线", "直角", "同音字", "主谓宾"],
    cultureArts: ["茶道", "陶瓷", "篆刻", "木偶戏"],
    concepts: ["责任", "公平", "自由", "耐心"],
    commonKnowledge: ["八大菜系", "五岳", "四大洋", "六大板块"],
    hobbiesSports: ["骑行", "瑜伽", "桌游", "园艺"],
    internetCulture: ["断舍离", "沉浸式", "氛围感", "搭子"],
    foodCooking: ["煎饼果子", "麻婆豆腐", "寿司", "披萨", "咖喱", "奶茶", "豆浆", "烤串", "红烧肉", "蛋炒饭", "包子", "粽子"],
    literatureMedia: ["西游记", "三国演义", "哈利波特", "小王子", "葫芦兄弟", "哆啦A梦", "狮子王", "功夫熊猫", "名侦探柯南", "流浪地球", "唐吉诃德", "鲁滨逊漂流记"],
    publicLife: ["博物馆", "体育馆", "游乐园", "火车站", "机场", "银行", "邮局", "菜市场", "停车场", "加油站", "酒店", "咖啡馆"],
  },
  medium: {
    people: ["曹雪芹", "祖冲之", "达尔文", "卓别林"],
    historicalEvents: ["三十年战争", "十月革命", "冷战格局", "苏伊士运河危机"],
    citiesCivilizations: ["布拉格", "卡萨布兰卡", "墨西哥城", "京都"],
    geography: ["洋流", "风化作用", "地震带", "温带海洋气候"],
    dailyLife: ["电子门锁", "空气净化器", "露营灯", "折叠屏"],
    actions: ["推陈出新", "旁敲侧击", "按部就班", "将计就计"],
    adjectives: ["波澜不惊", "错综复杂", "扑朔迷离", "举足轻重"],
    science: ["电磁感应", "半衰期", "碳循环", "神经元"],
    mathematics: ["标准差", "向量", "复数", "正态分布"],
    languageHumanities: ["叙事结构", "语义双关", "非物质文化遗产", "语言谱系"],
    societyEconomy: ["网络效应", "消费降级", "代际差异", "职业倦怠"],
    technology: ["大语言模型", "物联网", "增强现实", "生物识别"],
    concepts: ["边际效应", "时间感", "道德困境", "观察者效应"],
    commonKnowledge: ["世界卫生组织", "国际空间站", "碳中和", "可持续发展"],
    internetCulture: ["搭子文化", "数字分身", "算法焦虑", "情绪消费"],
    medicineHealth: ["免疫系统", "抗生素", "过敏反应", "血压", "胆固醇", "脑震荡", "生物钟", "近视", "脱水", "骨折", "新陈代谢", "肠道菌群"],
    civicsLaw: ["知识产权", "劳动合同", "消费者权益", "隐私权", "著作权", "交通法规", "公共秩序", "社会保险", "税收", "志愿服务", "无障碍设施", "文化多样性"],
    professionsIndustry: ["建筑师", "程序员", "记者", "翻译", "律师", "心理咨询师", "航天员", "考古学家", "导演", "摄影师", "产品经理", "数据分析师"],
  },
  hard: {
    people: ["梁启超", "费曼", "汉娜阿伦特", "卡尔波普尔"],
    historicalEvents: ["萨拉热窝事件", "马歇尔计划", "水门事件", "华沙条约"],
    civilizationsPlaces: ["摩亨佐达罗", "蒂亚瓦纳科", "奇琴伊察", "迦太基"],
    geography: ["科里奥利力", "热岛效应", "冰期旋回", "大陆漂移"],
    psychology: ["达克效应", "习得性无助", "虚假共识", "损失厌恶"],
    economicsSystems: ["逆向选择", "道德风险", "边际效用", "比较优势"],
    physics: ["量子隧穿", "宇称不守恒", "狭义相对论", "宇宙微波背景"],
    biologyChemistry: ["表观遗传", "群体免疫", "端粒", "自噬"],
    logic: ["诉诸权威", "稻草人谬误", "滑坡谬误", "可证伪性"],
    mathematics: ["素数分布", "群论", "纳什均衡", "拉普拉斯变换"],
    philosophy: ["现象学", "结构主义", "经验主义", "道德实在论"],
    languageCulture: ["元小说", "互文性", "后现代主义", "魔幻现实主义"],
    technology: ["差分隐私", "可解释人工智能", "脑机接口", "自主智能体"],
    complexConcepts: ["蝴蝶效应", "系统性风险", "自组织临界", "叙事经济学"],
    internetCulture: ["深度求索", "票根经济", "情绪劳动", "数字戒断"],
    astronomy: ["事件视界", "拉格朗日点", "引力透镜", "红移", "白矮星", "中子星", "超新星", "宜居带", "奥尔特云", "系外行星", "宇宙暴涨", "潮汐锁定"],
    medicineNeuro: ["神经递质", "血脑屏障", "镜像神经元", "免疫记忆", "炎症反应", "肠脑轴", "昼夜节律", "认知储备", "基因表达", "干细胞", "耐药性", "内稳态"],
    artDesign: ["印象主义", "超现实主义", "包豪斯", "表现主义", "十二平均律", "赋格", "蒙太奇", "景深", "负空间", "黄金时刻", "色彩互补", "建筑模数"],
  },
  absurd: {
    objects: ["加班的咖啡机", "怕冷的空调", "晕车的方向盘", "会害羞的门铃"],
    animals: ["背单词的金鱼", "写周报的熊猫", "追公交的考拉", "给狐狸讲童话"],
    nature: ["请病假的太阳", "沉迷自拍的闪电", "怕水的海浪", "需要充电的风"],
    timeSpace: ["凌晨三点的下午", "把昨天设为闹钟", "周末提前下班", "宇宙忘记保存"],
    food: ["薯片拒绝变脆", "火锅开始养生", "奶茶要求少糖", "米饭申请年假"],
    scenes: ["电梯停在云端", "雨伞躲进雨里", "路灯害怕天黑", "影子走在前面"],
    concepts: ["耐心开启飞行模式", "诚实忘记说实话", "自由申请请假", "逻辑临时掉线"],
    internet: ["路由器开始社恐", "弹幕召开家长会", "热搜拒绝营业", "AI请求人工客服"],
    workplace: ["会议室逃离会议", "周报自动写自己", "老板申请下班", "工位长出翅膀", "打印机拒绝加班", "咖啡代替我开会", "考勤机学会迟到", "文件夹开始摸鱼", "键盘要求年假", "邮件假装没看见", "加班申请被驳回", "同事住进表格"],
    villageMystery: ["狼人害怕满月", "先知忘记预言", "村长突然失忆", "谜底拒绝被猜", "村民集体装睡", "月亮开始说谎", "线索偷偷换班", "问题回答问题", "答案离家出走", "夜晚忘记天黑", "投票箱拒绝投票", "预言提前剧透"],
  },
});

const CATEGORY_BANK = Object.freeze(Object.keys(BASE_CATEGORY_BANK).reduce((result, difficulty) => {
  const base = BASE_CATEGORY_BANK[difficulty];
  const additions = CATEGORY_ADDITIONS[difficulty] || {};
  const categoryNames = Array.from(new Set([...Object.keys(base), ...Object.keys(additions)]));
  result[difficulty] = Object.freeze(categoryNames.reduce((categories, category) => {
    categories[category] = Object.freeze([...(base[category] || []), ...(additions[category] || [])]);
    return categories;
  }, {}));
  return result;
}, {}));

function shuffle(items, random = Math.random) {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function flattenCategories(categoryMap) {
  return Object.keys(categoryMap).reduce((words, key) => words.concat(categoryMap[key]), []);
}

const THEME_CATEGORY_KEYS = Object.freeze({
  peopleHistory: ["people", "peopleCharacters", "historicalEvents", "citiesCivilizations", "civilizationsPlaces", "cultureArts", "languageCulture", "literatureMedia", "artDesign"],
  geography: ["natureLandforms", "citiesLandmarks", "worldCities", "geography", "naturalPhenomena", "citiesCivilizations", "civilizationsPlaces", "weatherTime", "astronomy"],
  knowledge: ["schoolScience", "basicScience", "mathLanguage", "science", "mathematics", "languageHumanities", "physics", "biologyChemistry", "logic", "technology", "complexConcepts", "medicineHealth", "civicsLaw", "astronomy", "medicineNeuro", "artDesign"],
  dailyLife: ["animals", "foods", "household", "furniture", "transport", "toolsAppliances", "actions", "adjectives", "dailyLife", "jobsPlaces", "hobbiesSports", "commonKnowledge", "clothing", "bodySenses", "weatherTime", "foodCooking", "publicLife", "medicineHealth", "professionsIndustry"],
  internet: ["internetCulture", "internet"],
});

function feedbackWeight(word, feedback) {
  const rating = feedback[word] && feedback[word].lastRating;
  if (rating === "good") return 1.5;
  if (rating === "ambiguous") return 0.12;
  if (rating === "tooEasy" || rating === "tooHard") return 0.45;
  return 1;
}

function weightedPick(items, feedback, random) {
  const weighted = items.map((word) => ({ word, weight: feedbackWeight(word, feedback) }));
  const total = weighted.reduce((sum, item) => sum + item.weight, 0);
  let cursor = random() * total;
  for (const item of weighted) {
    cursor -= item.weight;
    if (cursor <= 0) return item.word;
  }
  return weighted[weighted.length - 1].word;
}

const WORD_BANK = Object.keys(CATEGORY_BANK).reduce((result, difficulty) => {
  result[difficulty] = flattenCategories(CATEGORY_BANK[difficulty]);
  return result;
}, {});

function sampleBuiltInWords(difficulty, count = 6, excludedWords = [], random = Math.random, options = {}) {
  const bank = options.language === "en" ? ENGLISH_CATEGORY_BANK : CATEGORY_BANK;
  const categoryMap = bank[difficulty] || bank.medium;
  const themeKeys = THEME_CATEGORY_KEYS[options.theme] || Object.keys(categoryMap);
  const themedCategoryNames = Object.keys(categoryMap).filter((key) => themeKeys.includes(key));
  const categoryNames = themedCategoryNames.length ? themedCategoryNames : Object.keys(categoryMap);
  const source = categoryNames.reduce((words, key) => words.concat(categoryMap[key]), []);
  const excluded = new Set(excludedWords);
  const feedback = options.feedback || {};
  const selected = [];
  const categories = shuffle(categoryNames, random);

  for (const category of categories) {
    if (selected.length >= count) break;
    const candidates = categoryMap[category]
      .filter((word) => !excluded.has(word) && !selected.includes(word));
    if (candidates.length) selected.push(weightedPick(candidates, feedback, random));
  }

  if (selected.length < count) {
    const fallback = source.filter((word) => !excluded.has(word) && !selected.includes(word));
    while (selected.length < count && fallback.length) {
      const word = weightedPick(fallback, feedback, random);
      selected.push(word);
      fallback.splice(fallback.indexOf(word), 1);
    }
  }

  if (selected.length < count) {
    const fallback = shuffle(source, random).filter((word) => !selected.includes(word));
    for (const word of fallback) {
      if (selected.length >= count) break;
      selected.push(word);
    }
  }

  return selected.slice(0, Math.min(count, source.length));
}

function eligibleCustomEntries(customWords, theme, language = "") {
  const seen = new Set();
  const languageFilter = language === "en" || language === "zh" ? language : "";
  return (Array.isArray(customWords) ? customWords : []).filter((item) => {
    const word = String(item && item.word || "").trim();
    const category = String(item && item.category || "general");
    const itemLanguage = item && item.language === "en" ? "en" : "zh";
    const key = word.toLocaleLowerCase();
    const matchesTheme = !theme || theme === "mixed" || category === "general" || category === theme;
    const matchesLanguage = !languageFilter || itemLanguage === languageFilter;
    if (!word || !matchesTheme || !matchesLanguage || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sampleCustomWords(customWords, count, excludedWords, random, options) {
  const entries = eligibleCustomEntries(customWords, options.theme, options.language);
  const feedback = options.feedback || {};
  const excluded = new Set(excludedWords);
  const fresh = entries.map((item) => item.word).filter((word) => !excluded.has(word));
  const fallback = entries.map((item) => item.word).filter((word) => !fresh.includes(word));
  const selected = [];

  for (const pool of [fresh, fallback]) {
    const available = pool.slice();
    while (selected.length < count && available.length) {
      const word = weightedPick(available, feedback, random);
      selected.push(word);
      available.splice(available.indexOf(word), 1);
    }
    if (selected.length >= count) break;
  }
  return selected;
}

function sampleWords(difficulty, count = 6, excludedWords = [], random = Math.random, options = {}) {
  const sourceMode = ["builtin", "mixed", "custom"].includes(options.sourceMode)
    ? options.sourceMode
    : "builtin";
  if (sourceMode === "builtin") {
    return sampleBuiltInWords(difficulty, count, excludedWords, random, options);
  }

  const customEntries = eligibleCustomEntries(options.customWords, options.theme, options.language);
  if (sourceMode === "custom") {
    return sampleCustomWords(customEntries, count, excludedWords, random, options);
  }

  if (!customEntries.length) {
    return sampleBuiltInWords(difficulty, count, excludedWords, random, options);
  }

  const customTarget = Math.min(customEntries.length, count, Math.max(1, Math.ceil(count / 3)));
  const customSelection = sampleCustomWords(customEntries, customTarget, excludedWords, random, options);
  const builtInSelection = sampleBuiltInWords(
    difficulty,
    count - customSelection.length,
    excludedWords.concat(customSelection),
    random,
    options,
  );
  const selected = shuffle(customSelection.concat(builtInSelection), random);
  if (selected.length < count) {
    const extraCustom = sampleCustomWords(
      customEntries,
      count - selected.length,
      excludedWords.concat(selected),
      random,
      options,
    );
    selected.push(...extraCustom.filter((word) => !selected.includes(word)));
  }
  return selected.slice(0, count);
}

module.exports = {
  CATEGORY_BANK,
  ENGLISH_CATEGORY_BANK,
  ENGLISH_WORD_BANK,
  THEME_CATEGORY_KEYS,
  WORD_BANK,
  eligibleCustomEntries,
  sampleBuiltInWords,
  sampleWords,
};


