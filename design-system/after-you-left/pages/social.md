# 发言模式（Social Engine V2）页面覆盖规范 — Tessera Daylight

> **继承基准**：[`../MASTER.md`](../MASTER.md)（90/10 晴空极简法则、`#FFFFFF` / `#F8F9FB` / `1px solid #EAECF0` / `#111827`）
> **作用范围**：`public/partials/07-social-engine.html` 内的 `<style id="tsSocialV2Styles">`，严格限定于 `#section-social-v2`、`#section-v2-factcheck`、`#section-v2-qzone`、`#section-v2-trpg` 与共享 `#slangQuickSwitches`（零全局污染）。

---

## 1. 页面布局与垂直节奏

- **顶部标题区（`.v2-head-bar`）**：左标题（`18px / 600 / -0.02em`），右侧 `#v2ActivityStatus` 状态胶囊（带 `6px` 语义圆点）与启停操作按钮。
- **一级导航（`#v2MainTabs`）**：沿用平直下划线 Sub-Tab（`border-bottom: 1px solid var(--border-hairline)` + `2px solid #111827` 选中底线），彻底隐藏旧式玻璃滑块 thumb。
- **主面板垂直节奏（`.v2-main-panel`）**：使用 `display: flex; flex-direction: column; gap: 24px` 统一驱动卡片间距；子区块自身清零外边距，消除旧版 `14px` 参差间距。
- **自动保存提示栏（`#v2SaveBar`）**：平时 `display: none`，仅在自动保存失败（`.is-dirty`）或刚保存（`.is-saved`）时以粘性浅色提示条浮出。

---

## 2. 关键重构组件

### 2.1 每轮提示词附加开销卡（`#v2PromptOverheadCard`）
- 双栏水平分段容量卡：`minmax(0, 1.25fr) minmax(256px, 1fr)`，`gap: 20px`，`padding: 18px 20px`，白底 + 发丝边框 + `12px` 圆角。
- 左栏 `.v2-oh-main`：标题 + 绿点 `已热生效` 胶囊、`26px / 600 / tabular-nums` 核心数字（`#v2OhTokens`）+ 浅蓝精简标签、`10px` 圆角水平容量条（`#F3F4F6` 底槽 + `#3B82F6` 当前占用填充）与彩点图例。
- 右栏 `.v2-oh-stats`：`2×2` 等宽指标磁贴（`#F8F9FB` 底色、`1px solid #EAECF0`、`10px` 圆角），展示 `已启用功能` / `会话初始化` / `工具 Schema` / `唤醒频控`。
- 窄屏（容器 `<= 520px` 或视口 `<= 980px`）自动落为单列，指标磁贴在 `<= 420px` 落为单列。

### 2.2 场景预设网格（`.eco-seg` / `.v2-preset-card`）
- 响应式 CSS Grid：`repeat(4, minmax(0, 1fr))`（宽桌面）→ 容器 `< 620px` 或视口 `<= 1100px` 为 `repeat(2, minmax(0, 1fr))` → 视口 `<= 560px` 为 `1fr`，`gap: 12px`。
- `.v2-preset-card` 强制采用纵向 Flex 正常流（`display: flex; flex-direction: column; justify-content: space-between; gap: 8px; min-height: 108px; height: auto; padding: 14px 16px`），严禁固定高度或绝对定位，彻底根除副标题与底部频控/操作栏重叠。
- 选中态（`.is-active` / `.primary`）：淡灰底 `#F8F9FB` + `1.5px solid #111827` 描边，底部 `生效中` 胶囊（及自定义预设状态徽章）反白 `#111827` 底 `#FFFFFF` 字。
- 动态自定义预设卡片（`.v2-preset-mini-actions`）：`更新 / 改名 / ×` 在底栏 `flex-wrap: wrap` 优雅换行。

### 2.3 功能与工具中心（`#v2PanelFeatures`）
- `#v2HubTabs` 采用浅灰底（`#F3F4F6`）平直分段胶囊条，选中项为纯白卡片（`#FFFFFF` + `shadow-xs` + `#111827`），与一级下划线 `#v2MainTabs` 形成清晰层级。
- `.v2-hub-grid` / `.v2-group-list` 为 `2` 列响应式卡片网格（`<= 860px` 单列），`gap: 12px`。
- `.v2-feat-cost` 统一映射为低饱和语义柔彩胶囊（`high` 红 / `mid` 橙 / `low` 蓝 / `zero` 绿）。
- `.v2-switch` 统一为 `38×22px` 扁平开关，开启态为 `#111827` 深炭黑底 + 白色圆滑块（仅动画 `transform` 与 `background-color`）。

### 2.4 滑块、折叠组与扩展卡片（`#v2PanelWake` / `#v2PanelAdvanced` / `addons`）
- 滑块 `.lg-slider`：`6px` 圆角轨迹 + `#3B82F6` 进度填充 + `16px` 白芯 `#111827` 描边旋钮，带 `:focus-visible` 蓝环。
- 唤醒监控、上下文护栏与水话过滤统一为纯白外框卡片，嵌套子面板采用 `#F8F9FB` 无阴影扁平内衬，避免盒中盒重阴影。
- 扩展三大卡片（`#section-v2-factcheck` / `#section-v2-qzone` / `#section-v2-trpg`）采用统一 `24px` 垂直间距、单列发丝分隔开关组（`.bili-switch-grid`）与对齐表单栅格。

---

## 3. 无障碍与兼容性护栏

- `[hidden]` 强制 `display: none !important`，防止内联 `display: flex/grid` 覆盖隐藏态。
- 全量保留 `07-social-engine.html` DOM `#id`、`data-v2-*` 属性、ARIA role/label、`AYL.define` 封装与 `mountLiquidSegmented` 导出。
- 尊重 `@media (prefers-reduced-motion: reduce)`；禁用外部 CDN、Emoji 功能图标与 `backdrop-filter` 堆叠。
