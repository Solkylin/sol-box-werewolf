# STAGE10E 主持控制与阶段恢复闭环验收

日期：2026-08-29

## 目标

验证多人房间在主持人跳过、提前结束或阶段切换后，云端状态中的公开阶段推进原因能够经过主持端、玩家端和判定页的轮询/重连恢复，且不会因为本地快照缺失而回退到旧阶段。

## 实现范围

- `cloudfunctions/companionRoom/index.js`：服务端阶段推进写入 `transitionReason`。
- `miniprogram/utils/companion.js`：统一 `applyRoomRevision` 保存版本、阶段、投票和 `transitionReason`。
- `miniprogram/subpackages/werewolf/online-host/index.js`：所有主持端恢复路径保存阶段原因。
- `miniprogram/subpackages/werewolf/online-player/index.js`：玩家端保留公开原因并继续隔离主持人专属字段。
- `miniprogram/subpackages/werewolf/judgement/index.js`：投票刷新、结果恢复和重连跳转保存阶段原因。

## 自动证据

- `onlineHost.test.js`：夜间与暂停猜词状态恢复分别保留 `hostSkip`、`hostResume`。
- `onlinePlayer.test.js`：玩家重连快照保留 `hostSkip`，阶段切换仍清除旧投票选择。
- `companionRoom.test.js`：主持控制权限、强制推进、完整截止时间重建和 `transitionReason` 服务端状态均通过。
- 定向人狼村/云函数测试：通过。
- 定向人狼村/云函数测试：75/75 通过。
- 全量 Node 测试：952/952 通过，0 失败、0 跳过。
- JS/WXML 静态检查：407/407、101/101 通过；云函数契约 2/2 通过。
- 集成、平台、性能和发行审计：全部通过，`releaseReady=true`。
- 最终发行快照：`sourceSha256=90e807eaf5b4988ace9074a1f1950170113c6aa332d60ec0f3e96b2b1d43e340`，`sourceFileCount=1038`，`sourceTotalBytes=12866236`；`release:verify.valid=true`。

## 验收结果

通过项：

1. 客户端拒绝低版本快照，避免主持跳过后被旧轮询覆盖。
2. 主持端恢复 `night`、`play`、`seerHunt`、`wolfHunt` 和 `result` 时保留阶段原因。
3. 玩家端重连保留公开阶段原因，不暴露主持专属角色或控制字段。
4. 判定页在投票刷新和结果跳转时保留阶段原因、轮次、重投候选和结算信息。
5. 强制推进后服务端重新生成完整截止时间，避免沿用旧倒计时。

## 边界与未覆盖

本验收基于源码、VM 页面测试、模拟数据库、Node 测试和静态审计。尚未覆盖微信真机后台恢复、真实弱网、多设备同时操作、系统屏幕阅读器、分享权限和触摸遮挡。实体闭环控制不属于本产品范围，也不作为缺口。

本阶段没有新增 npm 依赖、插件、MCP、云服务、网络请求或学习评分/进度/掌握度字段。


