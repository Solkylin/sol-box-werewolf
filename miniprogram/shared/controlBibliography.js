"use strict";

// Runtime-safe bibliography snapshot for the Control Atlas workbench.
// The release test compares this compact shared copy with the reading catalog
// so a bibliography edit cannot silently drift across ordinary subpackages.
const REFERENCES = Object.freeze({
  "astromMurray": {
    "id": "R01",
    "short": "Feedback Systems",
    "title": "Feedback Systems: An Introduction for Scientists and Engineers, 2nd ed.",
    "authors": "Karl J. Astrom; Richard M. Murray",
    "year": "2021",
    "note": "开放教材；反馈、状态空间、频域与鲁棒性的统一入门。"
  },
  "franklin": {
    "id": "R02",
    "short": "Feedback Control",
    "title": "Feedback Control of Dynamic Systems, 8th ed.",
    "authors": "Gene F. Franklin; J. David Powell; Abbas Emami-Naeini",
    "year": "2019",
    "note": "经典控制、数字实现与设计案例。"
  },
  "skogestad": {
    "id": "R03",
    "short": "Multivariable Feedback Control",
    "title": "Multivariable Feedback Control: Analysis and Design, 2nd ed.",
    "authors": "Sigurd Skogestad; Ian Postlethwaite",
    "year": "2005",
    "note": "灵敏度、鲁棒性、环路整形与多变量系统。"
  },
  "rawlings": {
    "id": "R04",
    "short": "Model Predictive Control",
    "title": "Model Predictive Control: Theory, Computation, and Design, 2nd ed.",
    "authors": "James B. Rawlings; David Q. Mayne; Moritz M. Diehl",
    "year": "2022",
    "note": "MPC 建模、约束、稳定性与数值实现。"
  },
  "ljung": {
    "id": "R05",
    "short": "System Identification",
    "title": "System Identification: Theory for the User, 2nd ed.",
    "authors": "Lennart Ljung",
    "year": "1999",
    "note": "激励、模型结构、残差与独立验证。"
  },
  "kalman": {
    "id": "R06",
    "short": "Kalman 1960",
    "title": "A New Approach to Linear Filtering and Prediction Problems",
    "authors": "Rudolf E. Kalman",
    "year": "1960",
    "note": "Kalman 滤波的奠基论文。"
  },
  "ogata": {
    "id": "R07",
    "short": "Discrete-Time Control",
    "title": "Discrete-Time Control Systems, 2nd ed.",
    "authors": "Katsuhiko Ogata",
    "year": "1995",
    "note": "采样、Z 变换、离散状态空间与实现。"
  },
  "oppenheim": {
    "id": "R08",
    "short": "Discrete-Time Signal Processing",
    "title": "Discrete-Time Signal Processing, 3rd ed.",
    "authors": "Alan V. Oppenheim; Ronald W. Schafer",
    "year": "2010",
    "note": "采样、FFT、窗函数与数字滤波。"
  },
  "ewins": {
    "id": "R09",
    "short": "Modal Testing",
    "title": "Modal Testing: Theory, Practice and Application, 2nd ed.",
    "authors": "D. J. Ewins",
    "year": "2000",
    "note": "模态试验、FRF、相干度与结构辨识。"
  },
  "slocum": {
    "id": "R10",
    "short": "Precision Machine Design",
    "title": "Precision Machine Design",
    "authors": "Alexander H. Slocum",
    "year": "1992",
    "note": "精密机构、误差预算、Abbe 原理与设计映射。"
  },
  "butterworth": {
    "id": "R11",
    "short": "Dynamics of Machinery",
    "title": "Dynamics of Machinery",
    "authors": "Hans Dresig; Franz Holzweisig",
    "year": "2010",
    "note": "多体动力学、柔性与机械振动。"
  },
  "khalil": {
    "id": "R12",
    "short": "Nonlinear Systems",
    "title": "Nonlinear Systems, 3rd ed.",
    "authors": "Hassan K. Khalil",
    "year": "2002",
    "note": "非线性稳定性、Lyapunov 方法与局部/全局边界。"
  },
  "ioannou": {
    "id": "R13",
    "short": "Adaptive Control",
    "title": "Robust Adaptive Control",
    "authors": "Petros A. Ioannou; Jing Sun",
    "year": "1996",
    "note": "持续激励、参数投影与鲁棒自适应。"
  },
  "bristow": {
    "id": "R14",
    "short": "ILC Survey",
    "title": "A Survey of Iterative Learning Control",
    "authors": "Douglas A. Bristow; Marina Tharayil; Andrew G. Alleyne",
    "year": "2006",
    "note": "ILC 收敛、滤波与工程实现综述。"
  },
  "maxwell": {
    "id": "R15",
    "short": "On Governors",
    "title": "On Governors",
    "authors": "James Clerk Maxwell",
    "year": "1868",
    "note": "首次系统分析调速器稳定性。"
  },
  "routh": {
    "id": "R16",
    "short": "Routh Criterion",
    "title": "A Treatise on the Stability of a Given State of Motion",
    "authors": "Edward J. Routh",
    "year": "1877",
    "note": "无需显式求根的稳定性判据。"
  },
  "minorsky": {
    "id": "R17",
    "short": "Directional Stability",
    "title": "Directional Stability of Automatically Steered Bodies",
    "authors": "Nicolas Minorsky",
    "year": "1922",
    "note": "三项控制思想的早期系统表述。"
  },
  "nyquist": {
    "id": "R18",
    "short": "Regeneration Theory",
    "title": "Regeneration Theory",
    "authors": "Harry Nyquist",
    "year": "1932",
    "note": "Nyquist 稳定判据的原始工作。"
  },
  "bode": {
    "id": "R19",
    "short": "Network Analysis",
    "title": "Network Analysis and Feedback Amplifier Design",
    "authors": "Hendrik W. Bode",
    "year": "1945",
    "note": "频域设计、增益相位关系与灵敏度思想。"
  },
  "ziegler": {
    "id": "R20",
    "short": "Optimum Settings",
    "title": "Optimum Settings for Automatic Controllers",
    "authors": "John G. Ziegler; Nathaniel B. Nichols",
    "year": "1942",
    "note": "工业 PID 整定的里程碑文章。"
  },
  "bellman": {
    "id": "R21",
    "short": "Dynamic Programming",
    "title": "Dynamic Programming",
    "authors": "Richard Bellman",
    "year": "1957",
    "note": "动态规划与最优性原理。"
  },
  "pontryagin": {
    "id": "R22",
    "short": "Maximum Principle",
    "title": "The Mathematical Theory of Optimal Processes",
    "authors": "Lev Pontryagin et al.",
    "year": "1962",
    "note": "最优控制极大值原理。"
  },
  "richalet": {
    "id": "R23",
    "short": "Model Predictive Heuristic Control",
    "title": "Model Predictive Heuristic Control: Applications to Industrial Processes",
    "authors": "Jacques Richalet et al.",
    "year": "1978",
    "note": "工业 MPC 的早期代表工作。"
  },
  "cutler": {
    "id": "R24",
    "short": "Dynamic Matrix Control",
    "title": "Dynamic Matrix Control: A Computer Control Algorithm",
    "authors": "Charles R. Cutler; Brian L. Ramaker",
    "year": "1980",
    "note": "DMC 与过程工业预测控制。"
  },
  "ieee1588": {
    "id": "R25",
    "short": "IEEE 1588",
    "title": "IEEE 1588-2019 Precision Clock Synchronization Protocol",
    "authors": "IEEE",
    "year": "2019",
    "note": "分布式测量与控制的时间同步术语和机制。"
  },
  "guideGum": {
    "id": "R26",
    "short": "GUM",
    "title": "Evaluation of Measurement Data - Guide to the Expression of Uncertainty in Measurement",
    "authors": "JCGM",
    "year": "2008",
    "note": "测量不确定度、相关性与合成规则。"
  },
  "black": {
    "id": "R27",
    "short": "Stable Feedback",
    "title": "Stabilized Feedback Amplifiers",
    "authors": "Harold S. Black",
    "year": "1934",
    "note": "负反馈放大器与再生思想的早期工程来源。"
  },
  "lyapunov": {
    "id": "R28",
    "short": "Stability of Motion",
    "title": "The General Problem of the Stability of Motion",
    "authors": "Alexander M. Lyapunov",
    "year": "1892",
    "note": "直接法与非线性稳定性理论的奠基工作。"
  },
  "mayne": {
    "id": "R29",
    "short": "Constrained MPC",
    "title": "Constrained Model Predictive Control: Stability and Optimality",
    "authors": "David Q. Mayne; James B. Rawlings; Christopher V. Rao; Pierre O. M. Scokaert",
    "year": "2000",
    "note": "约束 MPC 稳定性与最优性综述。"
  },
  "mindell": {
    "id": "R30",
    "short": "Digital Apollo",
    "title": "Digital Apollo: Human and Machine in Spaceflight",
    "authors": "David A. Mindell",
    "year": "2008",
    "note": "阿波罗制导计算机、人机接口与实时约束的历史研究。"
  },
  "maciejowski": {
    "id": "R31",
    "short": "Predictive Control",
    "title": "Predictive Control with Constraints",
    "authors": "Jan M. Maciejowski",
    "year": "2002",
    "note": "受约束预测控制的经典教材。"
  },
  "boyd": {
    "id": "R32",
    "short": "Convex Optimization",
    "title": "Convex Optimization",
    "authors": "Stephen Boyd; Lieven Vandenberghe",
    "year": "2004",
    "note": "凸优化与二次规划的基础参考。"
  },
  "qin": {
    "id": "R33",
    "short": "Industrial MPC Review",
    "title": "A Survey of Industrial Model Predictive Control Technology",
    "authors": "S. Joe Qin; Thomas A. Badgwell",
    "year": "2003",
    "note": "工业 MPC 从研究到部署的综述。"
  },
  "bennett": {
    "id": "R34",
    "short": "History of Control Engineering",
    "title": "A History of Control Engineering, 1800-1930",
    "authors": "Stuart Bennett",
    "year": "1993",
    "note": "控制工程早期历史与调速器发展。"
  },
  "liu": {
    "id": "R35",
    "short": "现代控制理论",
    "title": "现代控制理论",
    "authors": "刘豹; 唐万生",
    "year": "2011",
    "note": "中文现代控制教材，覆盖状态空间与 LQR 推导。"
  },
  "kreyszig": {
    "id": "R36",
    "short": "Advanced Engineering Mathematics",
    "title": "Advanced Engineering Mathematics, 10th ed.",
    "authors": "Erwin Kreyszig",
    "year": "2011",
    "note": "工程数学参考：复数、常微分方程、拉普拉斯变换和数值方法。"
  },
  "strang": {
    "id": "R37",
    "short": "Introduction to Linear Algebra",
    "title": "Introduction to Linear Algebra, 5th ed.",
    "authors": "Gilbert Strang",
    "year": "2016",
    "note": "线性代数参考：线性映射、特征分解、SVD 与几何解释。"
  },
  "trefethen": {
    "id": "R38",
    "short": "Numerical Linear Algebra",
    "title": "Numerical Linear Algebra",
    "authors": "Lloyd N. Trefethen; David Bau III",
    "year": "1997",
    "note": "数值线性代数参考：条件数、QR/SVD、稳定算法与舍入误差。"
  },
  "papoulis": {
    "id": "R39",
    "short": "Probability, Random Variables and Stochastic Processes",
    "title": "Probability, Random Variables and Stochastic Processes, 4th ed.",
    "authors": "Athanasios Papoulis; S. Unnikrishna Pillai",
    "year": "2002",
    "note": "随机过程参考：协方差、相关函数、PSD 与线性随机系统。"
  },
  "hairer": {
    "id": "R40",
    "short": "Solving Ordinary Differential Equations I",
    "title": "Solving Ordinary Differential Equations I, 2nd ed.",
    "authors": "Ernst Hairer; Syvert P. Norsett; Gerhard Wanner",
    "year": "1993",
    "note": "数值微分方程参考：显式/隐式方法、稳定域和步长控制。"
  }
});

module.exports = { REFERENCES };



