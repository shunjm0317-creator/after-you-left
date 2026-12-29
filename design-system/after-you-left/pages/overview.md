# 运行总览与右侧伴侣栏规范（`pages/overview.md`）

> 继承 [MASTER.md](../MASTER.md) 全部 Tessera Daylight 令牌与布局模数。本文件为 Phase B1（运行总览 + 右侧猫猫档案栏）局部覆盖契约。

---

## 1. 主画布纵向节奏（`#mainContent` · `section gap: 24px`）

1. **顶部页面抬头**：`18px/600` 标题「运行总览」+ 简洁描述 + 轻量状态指示，无冗余巨幅横幅。
2. **第 1 层 — 3 列核心 KPI（`.ts-kpi-grid`）**：
   - 活跃会话 / 今日花费 / 长期记忆总量（窄屏自动 2 列 → 1 列）。
   - 卡片 `16px 20px`、`1px solid var(--border-hairline)`、`radius: 12px`，无厚阴影。
3. **第 2 层 — 4 列通道与引擎微状态（`.ts-workload-grid`）**：
   - OneBot / B 站 / 抖音 / 网易云（使用 `TesseraCharts.renderRingBadge` 显示连接/配额进度）。
4. **第 3 层 — 双列微图表（`.ts-charts-grid` · 50/50）**：
   - 左卡：**上下文水位 / 配额水平分段容量条**（`TesseraCharts.renderCapacityBar`）。
   - 右卡：**近 7 天活跃度 / 回复率斜纹底槽柱状图**（`TesseraCharts.renderStripedBarChart`，带目标虚线与深炭黑气泡）。
5. **第 4 层 — 实时动态列表（`.ts-activity-card`）**：
   - 头部筛选胶囊（`全部 / 群聊 / 私聊 / 自驱`）+ `min-height: 52px` 紧凑动态行 + 右侧 `.ts-pill` 状态胶囊。

---

## 2. 右侧常驻猫猫档案栏（`#companionRail` · `296px`）

自上而下 6 段严格对齐 Tessera 基准比例：
1. **柔彩弥散封面（`.ts-cr-banner`）**：高度 `104px`，使用 `--mesh-banner`，右上角轻巧编辑按钮。
2. **头像与身份（`.ts-cr-profile`）**：`64px` 圆形头像向上重叠 `-32px` 带 `3px` 纯白描边环，角色名 + 蓝勾认证 + `@handle` + 状态小圆点文字。
3. **3 列微动作按钮（`.ts-cr-actions`）**：`实时围观` / `切换角色` / `唤起桌宠`（统一 `32px` 高、描边按钮）。
4. **2 列运行元信息浅灰卡（`.ts-cr-meta-box`）**：底色 `#F8F9FB`，展示运行时长/内存或当前模型/响应耗时。
5. **渐变进度条**：本小时唤醒配额或活跃度进度（`#F472B6 → #8B5CF6 → #3B82F6` 粉紫蓝线性渐变）。
6. **`即将发生 Upcoming` + 底部柔光 AI 摘要卡（`.ts-cr-ai-card`）**：自驱心跳/定时提醒列表，底部使用 `--mesh-ai-card` 右上角靛紫柔光卡片承载「猫猫今日动态小结」与 `#111827` 黑色主按钮。

---

## 3. DOM 兼容约束（Phase A → B1 衔接）

- 保留 `#onboardingQuickBanner`、`#overviewSummary`、`#metricOnebot`、`#metricOverviewRole`、`#metricOverviewCost`、`#metricSessions`、`#sidebarServiceMonitor`、`#companionRailToggle` 等既有挂点 ID，确保 `router.js` 零空指针报错。
- `router.js` 在 `lastKnownStatus = status;` 后广播 `AYL.bus.emit('status:updated', status)`，供 `companion-rail.js` 与 `overview-dashboard.js` 订阅驱动。
