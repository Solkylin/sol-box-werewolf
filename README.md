# Sol.Box · 人狼村之谜

这是 Sol.Box 微信小程序中“人狼村之谜”多人线下娱乐模块的公开源码镜像。（桌游原型为“狼人真言”，因线下太好玩了但是没有找到线上版所以开发之。）

体验方式：在微信中搜索 **Sol.Box**。本项目主要供熟人线下娱乐使用，支持村长主持、角色传阅、猜词、提问、先知/狼人指认、超时弃权、并列重投和断线恢复。

## 目录

- `miniprogram/subpackages/werewolf`：人狼村页面与游戏流程。
- `miniprogram/utils`：本地会话、音频、隐私、词库和云端伴侣屏桥接。
- `miniprogram/shared`：游戏退出与音乐开关组件，以及可复用的共享契约。
- `miniprogram/subpackages/werewolf/assets`：本模块使用的音频资源。
- `cloudfunctions/companionRoom`：多人房间、阶段状态、提问和投票结算云函数。
- `cloudfunctions/healthCheck`：云环境健康检查函数。
- `tests`：与本模块相关的确定性契约测试摘录。

## 公开化处理

本仓库是从 Sol.Box 发布候选导出的独立公开包。公开包只做去标识化处理，不改变原小程序工作目录中的任何文件：

- AppID、CloudBase 环境 ID、部署机路径和个人邮箱均已替换为示例值或移除。
- 私有项目配置、发行快照、构建缓存、`node_modules`、临时目录和本地审计产物不上传。
- 游戏规则、状态机、云函数接口和测试语义保持可读；没有把源码压缩成不可审查的混淆代码。

## 接入自己的微信项目

这个仓库是模块源码镜像，不承诺单独复制后即可构建完整 Sol.Box。接入时请在自己的微信项目中：

1. 将模块放入 `miniprogram/subpackages/werewolf`，并保留 `utils`、`shared` 与音频资源的相对路径。
2. 在 `app.json` 注册人狼村页面和普通分包。
3. 将 `cloudfunctions/companionRoom`、`healthCheck` 部署到自己的 CloudBase 环境。
4. 在本地私有配置中填写自己的 AppID 与 CloudBase 环境 ID；不要把它们提交到公开仓库。

## 产品边界

这是线下好友娱乐工具，不提供陌生人匹配、公开聊天、真实设备控制或安全认证。云端只承载多人房间的必要状态；个人记录与游戏本地状态仍以微信本地存储为主。

## License

MIT，见 [LICENSE](LICENSE)。音频等资源如有单独署名或授权要求，以资源旁的说明为准。


