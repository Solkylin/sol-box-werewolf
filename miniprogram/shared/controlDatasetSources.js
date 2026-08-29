"use strict";

const ACCESSED_AT = "2026-08-23";

function record(id, type, title, author, url, version, date, topics, summary, keyIdeas, formulas, mappings, location, license) {
  return {
    id, type, title, author, url, version, date,
    license: license || "公开官方资料入口；应用仅保存书目、公式事实与自写解释，不复制原图、原表或大段正文",
    language: "英文",
    level: "进阶",
    topics,
    summary,
    keyIdeas,
    figures: [],
    formulas,
    interactiveIdeas: mappings.interactiveIdeas || [],
    mappedCards: mappings.mappedCards || [],
    mappedDeepDives: mappings.mappedDeepDives || [],
    mappedExperiments: mappings.mappedExperiments || [],
    mappedTools: mappings.mappedTools || [],
    verificationStatus: "已核对",
    evidence: [{ kind: "official-primary-source", location, url, accessedAt: ACCESSED_AT }],
    notes: ["仅用于约束教学模型的结构、量纲与边界；模型曲线由项目代码独立生成，不代表来源机构或真实装置的测量数据。"],
  };
}

const CONTROL_DATASET_SOURCE_RECORDS = Object.freeze([
  record(
    "stage7a-mathworks-friction", "article", "Translational Friction", "MathWorks",
    "https://www.mathworks.com/help/simscape/ref/translationalfriction.html", "在线文档（访问于 2026-08-23）", "2026-08-23",
    ["Stribeck friction", "Coulomb friction", "viscous friction", "precision motion"],
    "官方 Simscape 元件文档给出平滑 Stribeck、库仑与黏性摩擦的组合形式和参数含义。",
    ["低速脱离摩擦、库仑平台和高速黏性项应分项观察", "静态速度—力曲线不等于完整粘滑动力学"],
    ["F=F_Stribeck(v)+F_C*tanh(v/v_C)+b*v"],
    { mappedCards: ["PM-008"], mappedDeepDives: ["nonlinear-street"], mappedExperiments: ["following-error"], interactiveIdeas: ["分项绘制低速摩擦曲线并检查奇对称与零速平滑"] },
    "Translational Friction block equations and parameter definitions"
  ),
  record(
    "stage7a-mathworks-backlash", "article", "Backlash", "MathWorks",
    "https://ch.mathworks.com/help/simulink/slref/backlash.html", "在线文档（访问于 2026-08-23）", "2026-08-23",
    ["backlash", "play operator", "hysteresis", "precision motion"],
    "官方 Simulink 文档说明以输出为中心的死区、接合与脱开三种状态以及回差记忆。",
    ["同一输入在不同历史状态下可产生不同输出", "理想 play 算子不包含冲击、刚度和磨损"],
    ["y_k=play(x_k,width,y_(k-1))"],
    { mappedCards: ["PM-023"], mappedDeepDives: ["nonlinear-street"], mappedExperiments: ["following-error"], interactiveIdeas: ["三角/正弦换向输入下观察平台和滞回环"] },
    "Backlash block description, deadband and operating modes"
  ),
  record(
    "stage7a-nist-thermal-expansion", "paper", "The NIST Length Scale Interferometer", "J. A. Beers and W. B. Penzes · NIST",
    "https://nvlpubs.nist.gov/nistpubs/jres/104/3/html/j43bee.htm", "Journal of Research of NIST 104(3)", "1999",
    ["thermal expansion", "dimensional metrology", "temperature compensation"],
    "NIST 长度标尺干涉测量资料讨论温度测量与热膨胀修正，并给出钢标尺热膨胀系数量级示例。",
    ["长度测量的热修正必须同时记录材料系数、长度和温差", "单点温度与结构温度场之间存在模型边界"],
    ["Delta L=alpha*L_0*Delta T"],
    { mappedCards: ["PM-010", "WS-011", "PM-027"], mappedDeepDives: ["precision-motion"], mappedExperiments: ["thermal-system"], interactiveIdeas: ["结构热惯性和传感器滞后造成的瞬态补偿残差"] },
    "Temperature measurement and thermal expansion correction discussion"
  ),
  record(
    "stage7a-doe-npsh", "book", "DOE Fundamentals Handbook: Mechanical Science, Volume 3", "U.S. Department of Energy",
    "https://www.energy.gov/sites/default/files/2026-04/DOE-HDBK-1012-92_VOL3.pdf", "DOE-HDBK-1012-92, Volume 3", "1992",
    ["NPSH", "cavitation", "pump", "process control"],
    "DOE 教材说明净正吸入压头的可用/需要概念以及吸入条件与空化风险的关系。",
    ["NPSHA 与 NPSHR 必须分列", "厂商所需压头曲线不能由通用教学模型代替"],
    ["margin=NPSH_A-NPSH_R"],
    { mappedCards: ["CT-034", "CT-038"], mappedDeepDives: ["model-validation-workflow"], mappedExperiments: ["hydraulic-system"], interactiveIdeas: ["流量、蒸汽压与吸入损失共同侵蚀裕量"] },
    "Pump cavitation and net positive suction head sections",
    "美国政府公开技术教材；应用仅保存公式事实、自写摘要与页内定位"
  ),
  record(
    "stage7a-asme-water-hammer", "paper", "When the Joukowsky Equation Does Not Predict Maximum Water Hammer Pressures", "T. W. Walters and R. A. Leishear",
    "https://doi.org/10.1115/1.4044603", "ASME Journal of Pressure Vessel Technology", "2019",
    ["water hammer", "Joukowsky equation", "transient flow", "model boundary"],
    "论文讨论 Joukowsky 公式作为一阶近似时的适用限制，以及管网变化、线充和液柱分离可能导致的偏差。",
    ["一阶压力跃升不能静默替代完整管网瞬变", "分支、管径/材料变化和气穴需要更高保真模型"],
    ["Delta p=rho*a*Delta v", "t_r=2L/a"],
    { mappedCards: ["CT-034", "CT-038"], mappedDeepDives: ["model-validation-workflow"], mappedExperiments: ["hydraulic-system"], interactiveIdeas: ["比较关阀时间和波往返时间并显式显示模型失效边界"] },
    "Abstract and discussion of cases beyond the simple Joukowsky estimate"
  ),
  record(
    "stage7a-mit-second-order-response", "course", "Dynamics and Control II · Lecture 31: Frequency Response of Second-Order Systems", "MIT OpenCourseWare",
    "https://ocw.mit.edu/courses/2-004-dynamics-and-control-ii-spring-2008/3190f4188f0a7ce0f2aec565001e9978_lecture_31.pdf", "2.004 Spring 2008", "2008",
    ["second-order systems", "frequency response", "resonance", "damping"],
    "MIT 公开课讲义用标准二阶系统说明阻尼比与共振峰、相位和频率响应之间的关系。",
    ["静态柔度不能代表固有频率附近的动态放大", "阻尼降低会显著抬高共振峰"],
    ["|X/F|=1/sqrt((k-m*omega^2)^2+(c*omega)^2)"],
    { mappedCards: ["PM-015", "WS-010"], mappedDeepDives: ["flexible-systems-evidence"], mappedExperiments: ["flexible-mode"], interactiveIdeas: ["固定质量和刚度，仅改变阻尼观察共振峰"] },
    "Second-order frequency-response derivation and damping-ratio comparison",
    "MIT OpenCourseWare 公开课程资料；应用仅保存课程定位、公式事实与自写解释"
  ),
  record(
    "ca13-uci-hydraulic-condition-monitoring-447", "project", "Condition monitoring of hydraulic systems", "Nikolai Helwig · ZeMA gGmbH / UCI Machine Learning Repository",
    "https://archive.ics.uci.edu/dataset/447/condition%2Bmonitoring%2Bof%2Bhydraulic%2Bsystems", "UCI dataset 447 · DOI 10.24432/C5CW21", "2018 / accessed 2026-08-29",
    ["hydraulic condition monitoring", "multirate sensing", "pressure", "flow", "temperature", "fault severity"],
    "UCI 公开数据集记录液压试验台 2,205 个 60 秒周期的多速率传感器矩阵与公开 profile 条件编码；本项目只使用 12 个代表周期的统计摘要作为教学镜头。",
    ["100/10/1 Hz 传感器不能未经说明直接拼成同一采样率", "profile 条件列是公开工况/退化编码，不等于分类器性能", "统计摘要可展示尺度与条件变化，但不能替代原始波形或现场校准"],
    ["mean(x_cycle)", "sd(x_cycle)=sqrt(sum((x_i-mean)^2)/n)"],
    { mappedCards: ["CT-034"], mappedDeepDives: ["model-validation-workflow"], mappedExperiments: ["hydraulic-system"], interactiveIdeas: ["比较多速率传感器的周期均值/极值，并追问为什么不能把有限摘要当作故障诊断准确率"] },
    "description.txt / documentation.txt：实例数、传感器单位/采样率、profile 条件编码与稳定标志",
    "CC BY 4.0（数据集页面与许可证链接均保留；应用只内置派生统计摘要，不内置完整原始矩阵）"
  ),
]);

const CONTROL_DATASET_SOURCE_INDEX = Object.freeze(Object.fromEntries(CONTROL_DATASET_SOURCE_RECORDS.map((item) => [item.id, item])));

module.exports = { CONTROL_DATASET_SOURCE_INDEX, CONTROL_DATASET_SOURCE_RECORDS };


