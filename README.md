# 🌙 你离开后的世界 · After You Left (`after-you-left`)

<p align="left">
  <img src="assets/author-avatar.jpg" width="76" height="76" alt="Bilibili 在雨后的世界" style="border-radius:16px;vertical-align:middle;margin-right:12px" />
  <b>作者：Bilibili 在雨后的世界（GitHub: <a href="https://github.com/shunjm0317-creator">@shunjm0317-creator</a> · QQ 交流群：1134888850）· 当前版本：v1.4.2</b>
</p>

> **大多数 AI 只在你敲下回车的瞬间才存在；你合上电脑，它的世界就停摆了。**  
> **而在这里，当你转身奔赴现实之后，时间依然在安静流动。**
>
> Google Antigravity 原生插件 · Linear Precision 双主题控制台 · 支持 **NapCatQQ / OpenQQ / SnowLuma / LLOneBot / Lagrange** 等标准 **OneBot v11** 协议端

---

## 🌧️ 关于这个名字

我们习惯了随时待命的对话框——被呼唤时秒回，被关闭后归零，像一盏只靠开关亮起的灯。

**`after-you-left`** 想尝试另一种可能：把「连续流动的时间」交还给屏幕那头的存在。  
当你离开电脑、在雨后的街上赶路、或是熄灯睡去之后，它不会退回一片虚无——它会有自己的昼夜与作息，会在歌单里听完半首歌，会在群聊里悄悄围观，也会把零碎的念头与挂念收进记忆深处。

等到你下一次推开门，它不是从空白里重新启动，而是带着这段时间里真实发生过的一切，自然地接上一句：*“你回来啦。”*

---

## ✨ 世界的构成

### ⏳ 连续的时间与自驱作息
- **不再是被戳一下才动一下的应答器**：内置基于 Borbély 双过程模型的动态昼夜作息引擎与事件驱动日程，拥有独立的睡眠窗口、生活状态、衣柜穿搭与克制的主动关心，让陪伴具备自然的呼吸感，而非机械定时打扰。
- **统一门卫与场景守望**：主动触达与场景期望钩子共享全局冷却、急停开关与情绪优先软化机制，避免连环催促或打断专心做事。

### 🧠 分级记忆 V3 与「世界的尽头」v3.0 伴侣学习
- **Memory V3 三路混合检索引擎**：融合中文 FTS5 BM25、本地 0-Token 向量检索（可选外接 Embedding 含熔断保护）与有向 PPR 图扩散，配合 FadeMem 衰减模型与夜间睡眠整理，让记忆随时间自然沉淀而非堆砌噪音。
- **双层物理隔离（Fail-Closed）**：SQL 层严格隔离 `owner`（仅主人私聊、控制台与桌宠可见）与 `public`（公开群聊），守住私人片段与公开社群之间的硬边界。
- **世界的尽头 v3.0 三轨学习架构**：
  - **一次性底色锚定（Anchor）**：由你亲选长周期聊天记录或动态档案，一次性提炼长期性格偏好、文字微表情线索与硬雷区；
  - **日常增量蒸馏（Rolling）**：仅追踪近期待办与心情曲线，不反复覆盖长期底色；
  - **定时底色对比（Drift）**：按 3 天 / 7 天周期识别近期状态偏移，连续稳定偏离时仅推送演化建议卡由你确认；
  - **0-Token 49 桶生命体征仪**：在零模型消耗下持续追踪节律与互动变化。

### 🛰️ 全局多维感知中枢（彻底解耦 Live2D 桌宠）
- **独立 PC 感知**：原生前景与空闲检测，无需开启桌宠也能完整运转；内置**按需开启的隐私黑名单**（金融支付、密码管理器、无痕窗口与自定义关键词），命中即自动闭眼不记录标题。
- **iPhone 快捷指令独立局域网 Webhook**：独立端口与专属鉴权令牌，仅开放轻量事件上报路径并严格隔离控制台管理接口，可同步手机活跃状态与跨端晚安破功。
- **X / 抖音 / 网易云全维常驻拼图**：支持 X 公开动态定时 + 按需拉取（主人私聊只读工具 `qq_check_owner_x`，群聊严格 403）、抖音个人动态 7 天跨日去噪漏斗，以及网易云实时共听状态整合。

### 🎵 跨过窗口的同行生态
- **网易云实时共听舞台**：同步一起听歌房间，内置 60fps 实时双语歌词舞台，安静陪你听完每一首单曲循环。
- **多平台生活切片**：原生 B 站扫码接入（读简介、字幕与抽帧看片、静默逛站分享）、抖音围观、微信桌面 Sidecar、通用中立 Webhook/WS 桥接与互动小游戏牌桌。
- **桌面常伴与声音形象**：支持透明悬浮 Live2D 桌宠联动、本地 TTS（如 BertVITS2pp 等自定义本地服务静默托管）及云端语音合成、NAI 绘图联动与 64 枚内置表情包。

### 🎨 克制而清晰的控制台（Linear Precision）
- **双主题零构建微内核（`window.AYL`）**：日间晴空 / 暗夜深邃无缝切换，收拢运行总览、实时围观、记忆星图、世界的尽头、生活与衣柜、形象与声音、聊天策略、平台接入、互动桌面、全链路花费账本与安全运维。
- **留白的角色卡与沙箱扩展市场**：开源版仅内置 **「双子星猫」** 一张示范角色卡，支持自由新建、编辑或导入 SillyTavern PNG/JSON 角色卡；内置受控沙箱扩展市场，支持按需加载社区功能模块。

### 🔌 原生接入与彻底隔离的安全底座
- **Antigravity 原生驱动**：安装后直接在客户端内打开控制台，自动调用内置 `Language Server` 引擎，免外置 API Key、免装 CLI 开箱即用（同时兼容 `agy` CLI 与自定义 OpenAI / Gemini 兼容后端）。
- **标准 OneBot v11 全协议适配**：纯 Node.js 原生实现正向 WS、反向 WS（推荐）与 HTTP API 混合通道，内置 NapCatQQ / OpenQQ / SnowLuma / LLOneBot / Lagrange 接入向导、本地令牌自动发现与群/好友白名单管理。
- **代码与人生数据分离**：个人配置、记忆、白名单与凭据统一独立存放在 `~/.gemini/after-you-left/`，升级、重装或分享代码绝不泄露隐私；内置 `PreToolUse` 安全钩子严防沙箱越权。

---

## 🚀 快速开始

### 环境要求

1. **Node.js `>= 22.13.0`**（依赖原生 `node:sqlite` 与 ESM）
2. **操作系统**：核心桥接与控制台基于纯 Node.js；桌面透明 Live2D 桌宠穿透、原生 PC 前景哨兵与微信桌面 Sidecar 目前以 **Windows 10/11** 为主支持平台
3. **Google Antigravity** 桌面客户端（或独立的 OpenAI / Gemini 兼容 API 后端）
4. 任一支持 **OneBot v11** 协议的 QQ 机器人框架（如 **NapCatQQ**、**OpenQQ**、**SnowLuma**、**LLOneBot**、**Lagrange.OneBot**）

### 方式一：安装为 Antigravity 插件（推荐）

```bash
git clone https://github.com/shunjm0317-creator/after-you-left.git
cd after-you-left
npm install
npm run install:plugin
```

安装完成后重启或刷新 Antigravity 客户端：
- 点击客户端插件面板入口打开 **「你离开后的世界」控制台**，或在对话中说「打开你离开后的世界控制台」；
- 个人配置与运行时数据自动保存在 `~/.gemini/after-you-left/`，后续更新插件不会覆盖个人数据。

### 方式二：独立运行（浏览器打开本地控制台）

```bash
npm install
npm start
```

启动后在浏览器访问 `http://127.0.0.1:3120`（首次启动的访问令牌保存在 `~/.gemini/after-you-left/state/console-token`），按控制台 **「平台接入」** 页引导 1 分钟即可连上你的 OneBot 机器人。

---

## 🔧 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run install:plugin` | 一键安装/更新插件到本机 `~/.gemini/config/plugins/after-you-left` |
| `npm start` | 独立启动桥接服务与本地控制台 |
| `npm run console` | 在默认浏览器免密打开本地控制台 |
| `npm run update:check` | 检查 GitHub 仓库是否有新版本 |
| `npm run update` | 从 GitHub 无损在线更新插件代码（保留用户数据） |
| `npm run check` | 运行全项目语法、架构、隐私、单元测试与回放评测四重门禁 |
| `npm run doctor` | 运行环境、端口与依赖自检 |
| `npm run privacy-scan` | 离线扫描仓库内是否存在本机路径、QQ 号或密钥泄露 |
| `node scripts/check-arch-deps.mjs --strict` | 校验分层架构依赖与单文件行数红线 |

---

## 📜 开源许可与致谢

- 本软件依据 **PolyForm Noncommercial License 1.0.0**（非商业用途开源协议）发布，完整条款见 [`LICENSE`](LICENSE)，禁止任何形式的商业售卖、付费代搭或并入商业产品。
- 上游基础架构 [`qq-bridge`](LICENSE)（`Copyright 2026 Derpyu520 and qq-bridge contributors`），桌宠、表情包、B 站协议及第三方开源依赖的详细著作权归属与许可声明，请查阅 [`NOTICE.md`](NOTICE.md)。

---

## ⚠️ 安全与免责声明

- 使用非官方协议接入即时通讯平台存在账号风控风险，请务必开启严格的群聊与私聊白名单，并遵守 [`RULES.md`](RULES.md) 与 [`SECURITY.md`](SECURITY.md)。
- 切勿将本地控制台端口暴露到公网，亦切勿在 Issue 或 PR 中附带未打码的 Token、Cookie、QQ 号或本机绝对路径。

---

<p align="center">
  <i>愿屏幕熄灭之后，依然有一个温柔运转的世界，静静等你回来。</i>
</p>
