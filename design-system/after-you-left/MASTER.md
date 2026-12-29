# 你离开后的世界（after-you-left）设计系统契约 — Tessera Daylight

> **版本**：Phase A · v1.0（一期锁定浅色 **Daylight** 极致还原；二期 Phase E 在预留的 `[data-theme="dark"]` 槽位平滑叠加 **Nightfall**）
> **适用范围**：`after-you-left` 控制台全部视图（`public/console.html` + `public/partials/*.html` + `public/views/*.js`）
> **零构建铁律**：纯原生 HTML / CSS / ES2022（无 npm 前端依赖、无打包器、无外部 CDN 字体或图标；兼容单文件 MCP App 内联打包）

---

## 1. 核心视觉气质（90 / 10 晴空极简法则）

- **90% 留白与中性发丝结构**：纯白主画布（`#FFFFFF`）、极淡灰左侧图标轨（`#FAFAFB`）与控件底色（`#F3F4F6` / `#F8F9FB`）、`1px solid #EAECF0` 发丝分隔线、深炭黑标题与唯一主按钮（`#111827`）。
- **10% 克制语义点缀**：仅在图标徽章底色、进度弧、分段容量条、斜纹柱状图填充、状态胶囊圆点与右侧伴侣栏柔彩弥散封面/AI 摘要角光上使用语义柔彩。
- **严禁旧视觉残留**：彻底禁止 WebGL 流光背景、SVG 位移折射滤镜、重型毛玻璃（`backdrop-filter` 堆叠）、大投影浮层与霓虹发光边框。

---

## 2. 4 栏应用壳尺寸与响应断点

### 桌面全屏比例（`>= 1280px`）
| 区域 | CSS 类名 | 固定尺寸 | 背景 / 边线 |
| :--- | :--- | :--- | :--- |
| **Top Header Bar** | `.ts-topbar` | `height: 52px`（fixed top） | `#FFFFFF` · `border-bottom: 1px solid #EAECF0` |
| **Icon Rail** | `.ts-icon-rail` | `width: 56px`（fixed left, `top: 52px`） | `#FAFAFB` · `border-right: 1px solid #EAECF0` |
| **Context Sidebar** | `.sidebar.ts-context-sidebar` | `width: 228px`（fixed left: `56px`, `top: 52px`） | `#FFFFFF` · `border-right: 1px solid #EAECF0` |
| **Main Canvas** | `.workspace.ts-main-workspace` | `1fr`（`margin-left: 284px; margin-right: 296px; margin-top: 52px`） | `#FFFFFF` · `#mainContent { padding: 20px 28px 36px }` |
| **Right Companion Rail** | `.ts-companion-rail` | `width: 296px`（fixed right, `top: 52px`） | `#FFFFFF` · `border-left: 1px solid #EAECF0` |

### 响应式降级断点
- **`>= 1280px`（桌面全屏）**：4 栏常驻（`56px + 228px + 1fr + 296px`）。
- **`960px – 1279px`（中等窗口）**：保留 `Icon Rail + Context Sidebar + Main Canvas`，右侧猫猫档案栏收纳为右上角按钮呼出的滑出抽屉（`.ts-companion-rail.is-open` + `.ts-rail-backdrop`）。
- **`640px – 959px`（Sidecar 宽栏）**：保留 `56px Icon Rail + 1fr Main Canvas`，Context Sidebar 变为从 `left: 56px` 滑出的覆盖抽屉；KPI 网格自动落为 2 列。
- **`< 640px`（Sidecar 窄栏）**：隐藏 Icon Rail 常驻态，顶栏展示菜单触发按钮，单列卡片流，`#mainContent` 外边距 `16px 16px 28px`，严禁横向溢出（`overflow-x: hidden`）。

---

## 3. 4 / 8pt 空间模数与圆角阶梯

| 语义 | 数值 |
| :--- | :--- |
| 画布外边距（桌面 / 窄屏） | `20px 28px 36px` / `16px 16px 28px` |
| 大区块垂直间距（Section Gap） | `24px` |
| 区块标题 → 内容间距 | `12px` |
| KPI 3 列 / 状态 4 列网格间隙 | `12px` |
| 双列图表 / 表单网格间隙 | `16px` |
| 标准卡片内边距 | `16px 20px` |
| 紧凑状态卡内边距 | `12px 14px` |
| 列表行内边距 / 最小行高 | `12px 16px` / `min-height: 52px` |
| 圆角阶梯 | 微徽章/快捷键 `6px` · 按钮/输入框 `8px` · 标准卡片 `12px` · 柔光/弹窗容器 `14px` · 胶囊 `999px` |

---

## 4. 色彩令牌（唯一真相源：`public/styles/tessera-tokens.css`）

| 角色 | Token | Daylight 值 |
| :--- | :--- | :--- |
| 画布纯底 | `--bg-canvas` | `#FFFFFF` |
| 次级底面 / 图标轨 | `--bg-subtle` | `#F8F9FB` |
| 搜索框 / 激活底 | `--bg-muted` | `#F3F4F6` |
| 悬停底面 | `--bg-hover` | `#F9FAFB` |
| 发丝边线 / 控件描边 / 强边线 | `--border-hairline` / `--border-control` / `--border-strong` | `#EAECF0` / `#E2E5EC` / `#D0D5DD` |
| 主文字 / 次文字 / 弱元信息 / 极弱占位 | `--text-primary` / `--text-secondary` / `--text-muted` / `--text-faint` | `#111827` / `#4B5563` / `#6B7280` / `#9CA3AF` |
| 主 CTA 按钮 | `--btn-primary-bg` / `-hover` / `-fg` | `#111827` / `#1F2937` / `#FFFFFF` |
| 语义蓝 | `--tone-blue` / `--tone-blue-soft` | `#3B82F6` / `#EFF6FF` |
| 语义绿 | `--tone-green` / `--tone-green-soft` | `#22C55E` / `#ECFDF3` |
| 语义橙 | `--tone-amber` / `--tone-amber-soft` | `#F59E0B` / `#FFF7ED` |
| 语义紫 | `--tone-purple` / `--tone-purple-soft` | `#8B5CF6` / `#F5F3FF` |
| 语义红 | `--tone-red` / `--tone-red-soft` | `#EF4444` / `#FEF2F2` |
| 微影层级 | `--shadow-xs` / `--shadow-sm` / `--shadow-pop` | `0 1px 2px rgba(16,24,40,.04)` / `0 2px 6px rgba(16,24,40,.06)` / `0 12px 32px rgba(16,24,40,.12)` |
| 伴侣栏顶部弥散封面 | `--mesh-banner` | 柔粉 `#F9A8D4` + 天蓝 `#93C5FD` + 淡桃 `#FDE68A` + 薰衣草紫 `#C4B5FD` 径向叠白 |
| 底部 AI 摘要卡角光 | `--mesh-ai-card` | 右上角靛紫 `#818CF8` / `#C4B5FD` / `#93C5FD` 柔雾淡出至 `#FFFFFF` |

---

## 5. 排版阶梯（系统原生无衬线 + 等宽数字）

- 字体栈：`--font-sans`（PingFang SC / SF Pro Text / Microsoft YaHei UI）与 `--font-mono`（SF Mono / Menlo / Consolas）。
- **页面主标题（`h1`）**：`18px / 600 / line-height: 1.35 / letter-spacing: -0.02em`
- **区块小标题（`.ts-section-title`）**：`13.5px / 600 / #111827`
- **KPI 核心数字（`.ts-kpi-val`）**：`26px / 600 / font-variant-numeric: tabular-nums / letter-spacing: -0.025em`
- **中文正文与列表主文案**：`13px / 400–500 / line-height: 1.5`
- **元数据、标签与时间戳**：`11.5px–12px / 500 / #6B7280`

---

## 6. 6 大标志性零依赖微组件（CSS + `tessera-charts.js`）

1. **KPI 趋势卡（`.ts-kpi-card`）**：顶栏标题 + `28px` 柔和方圆角图标块（`.ts-kpi-ico`）、`26px` 等宽大数字、底部带绿色/中性箭头的增量对比行。
2. **环形微状态卡（`.ts-workload-card`）**：左侧 `30px` SVG 进度环内嵌等宽数值（`TesseraCharts.renderRingBadge`）+ 标题/副标 + 右侧轻量状态指示。
3. **水平分段容量条（`TesseraCharts.renderCapacityBar`）**：上方大字总量 + 竖向虚线百分比标尺 + `10px` 圆角分段色条 + 彩点图例。
4. **斜纹底槽柱状图（`TesseraCharts.renderStripedBarChart`）**：45° 斜纹未满槽位（`repeating-linear-gradient(-45deg, #F3F4F6 0 4px, #FAFAFB 4px 8px)`）+ 圆角实柱填充 + 可选目标虚线 + `#111827` 深炭黑气泡指示。
5. **平直下划线 Sub-Tab（`.ts-subtabs`）**：`border-bottom: 1px solid var(--border-hairline)`，选中项 `#111827` 文字 + `2px solid #111827` 实底线；彻底取代底部悬浮玻璃 Dock。
6. **动态列表行（`.ts-activity-row`）**：`min-height: 52px`、`32px` 圆形头像 + 两行紧凑图文 + 右侧带 `6px` 圆点的浅彩胶囊（`.ts-pill`）。

---

## 7. Z-Index 阶梯与 UX / 无障碍护栏

- **Z-Index 阶梯**：`--z-base: 1` · `--z-sticky: 20`（Context Sidebar / 粘性表头） · `--z-rail: 30`（Top Bar / Icon Rail / Companion Rail） · `--z-drawer: 40`（移动端遮罩与滑出抽屉 / 弹出菜单） · `--z-modal: 50`（模态对话框 / 详情抽屉 / Toast）。禁止散落 `z-index: 9999`。
- **禁用 Emoji 当功能图标**：全站导航、按钮、状态卡一律使用统一 `1.8px` 线宽的单色矢量 SVG（`.lg-sf-ico` 基类保留在 `tessera-components.css` 兼容所有局部模板）。
- **无障碍底线**：
  - 装饰图标标记 `aria-hidden="true"`；纯图标按钮必带 `aria-label` 与 `title`。
  - 禁止仅靠颜色表达状态，必须搭配文字标签或圆点/图标语义。
  - 所有交互控件具备清晰的 `:focus-visible` 焦点环（`2px` 蓝色轮廓），按压反馈禁止改变布局尺寸。
  - 尊重 `@media (prefers-reduced-motion: reduce)`，仅动画 `transform` / `opacity`。
  - 动态数字与徽章一律启用 `font-variant-numeric: tabular-nums` 防止宽度跳动（Content Jumping）。
