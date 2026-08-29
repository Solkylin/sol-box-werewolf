"use strict";

const MODULE_EXTENSIONS = Object.freeze([
  { id: "frequency-digital", code: "9D", title: "频域数字控制", subtitle: "L/S/T·Nyquist·裕量", meta: "ZOH/Tustin", route: "/subpackages/control-frequency-digital/index" },
  { id: "recursive-estimation", code: "9E", title: "递推辨识与估计", subtitle: "RLS·遗忘因子·未知输入观测", meta: "有限训练/验证隔离", route: "/subpackages/control-recursive-estimation/index" },
  { id: "nonlinear-multirate", code: "9F", title: "非线性与多率闭环", subtitle: "反馈线性化·滑模·采样保持", meta: "有限输入/事件/延迟边界", route: "/subpackages/control-nonlinear-multirate/index" },
  { id: "metrology-calibration", code: "9G", title: "精密运动计量与标定", subtitle: "误差预算·Abbe·热漂移·量化", meta: "有限坐标/校准边界", route: "/subpackages/control-metrology-calibration/index" },
  { id: "ws-integrated", code: "CA-16", title: "WS 工件台复合对象", subtitle: "X/Y/θz·粗微动·同步·热·柔性", meta: "9 个确定性工况", route: "/subpackages/control-ws-integrated/index" },
  { id: "state-space-mimo", code: "CA-14A", title: "一般状态空间与 MIMO 辨识", subtitle: "状态维度、结构选择、残差与自由运行验证", meta: "有限维度 · 严格训练/验证隔离", route: "/subpackages/control-state-space-mimo/index" },
]);

module.exports = { MODULE_EXTENSIONS };


