# 自驱中心 V3 规范（`pages/autonomy.md`）

> 继承 [MASTER.md](../MASTER.md) 全部 Tessera Daylight 令牌、90/10 晴空极简法则与 4/8pt 空间模数。本文件为 Phase B4（自驱中心 V3 · 稳态威布尔驾驶舱）局部覆盖契约。

---

## 1. 主画布与导航结构

- **去嵌套画布**：`#section-autonomy-center.ac-v3-root` 去除外层 `.card` 边框、底色与阴影，直接落于 `#FFFFFF` 主画布，与运行总览（`pages/overview.md`）保持同一扁平发丝层级。
- **顶部全局状态栏（`.ac-v3-header`）**：左侧 `18px / 600` 标题「自驱中心 · 稳态威布尔驾驶舱」+ 状态胶囊（`.pill` 浅彩语义）；右侧总开关（`#acMasterEnabled`）及快捷动作按钮，主动作「立即触发一次」使用 `#111827` 实心按钮。
- **4 工作区下划线 Sub-Tab（`#acSubTabs`）**：
  - 覆盖 `.lg-tag-seg` 胶囊底色与滑块，对齐 `#ovMainTabs` / `#memMainTabs` / `#v2MainTabs`：全宽 `1px solid var(--border-hairline)` 底线，激活项 `#111827` 加粗 + `2px solid #111827` 实底线，`background: transparent`，`border-radius: 0`。
  - 右侧 `#acVersionBadge` 展示配置版本号与 `4am` 日界，采用 `tabular-nums`。
- **统一纵向节奏**：4 个面板（`[data-ac-panel]`）均采用 `display: flex; flex-direction: column; gap: 24px`，清除散落的 `.u-mt-12` 外边距覆盖，保证跨页签 24px 标准区块间距。

---

## 2. 四大工作区布局与微组件规则

### Tab 1 · 实时仪表盘与诊断（`dashboard`）
1. **Hero 预测卡与 3 列状态指标（`.ac-hero-grid`）**：
   - 左侧 `.ac-hero-primary`：纯白发丝卡片，`22px–24px` 加粗 `#111827` 独占状态标题；底部 `.ac-predict-strip` 为 `#F8F9FB` 浅灰圆角条带（`1px solid #EAECF0`），等宽数字展示威布尔预测窗口。
   - 右侧 `.ac-hero-metrics`：3 列 `.ac-mini-card`（门卫灯 / 当前时段 / 读空气与通道）；门卫灯使用纯色圆点 + 3px 柔彩外环，禁止重霓虹发光。`<= 1380px` 时 Hero 上下堆叠以留足 3 列指标宽度，`<= 680px` 降为单列。
2. **4 列稳态仪表（`.ac-drives-grid`）**：
   - 桌面 `>= 1101px` 为 4 列，`< 1100px` 为 2 列，`< 560px` 为 1 列。
   - **单行数值护栏（修复 Wave 1 换行缺陷）**：`.ac-drive-top` 采用 `display: flex; align-items: baseline; justify-content: space-between; gap: 8px;`；左侧名称 `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`（辅以 `title` 悬停全称）；右侧 `.ac-drive-card .ac-drive-top > strong` 强制 `white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; font-size: 16px; font-weight: 600; color: var(--text-primary);`，确保 `1.00×` 等指标恒定单行呈现。
   - 进度轨 `.ac-meter` 为 `6px` 胶囊圆角 `#F3F4F6` 底槽，4 条仪表对应语义纯色：`--tone-green`（社交精力）、`--tone-blue`（昼夜清醒度）、`--tone-amber`（买账度倍率）、`--tone-purple`（信箱念头加速）。
3. **多车道配额（`.ac-lanes-grid`）**：使用 `repeat(auto-fit, minmax(150px, 1fr))`，卡片内底色 `#F8F9FB`，冷却受限使用 `--tone-red`，启用中 `--tone-blue`，停用 `--border-strong`。
4. **期望本子（`#acNotebookCard`）与审计时间线**：
   - 列表项采用 `#F8F9FB` 平底行 + 浅彩状态胶囊（`记账中` / `已升级` / `已摊牌` / `已消气` / `已过期`）。
   - `#acAuditFilterBar` 转为浅灰分段筛选胶囊；审计日志行采用 `3px` 语义左描边（绿触发 / 橙门卫 / 紫复核 / 蓝租约）与等宽字体。

### Tab 2 · 节奏、作息与门卫（`rhythm`）
- **24h 节奏色带（`#acRhythmStrip`）**：仅使用 Tessera 5 大柔彩语义色：粘人（`purple`）、舒适（`blue`）、佛系（`green`）、轻扰（`amber`）、休眠（`neutral`），保持高可读深色文字。
- **14 天活跃柱状图 + Borbély 24h 曲线**：
  - 底槽 `#F8F9FB` + `1px solid #EAECF0` 发丝边框，SVG 叠加 3 条 `#EAECF0` 水平参考线（`non-scaling-stroke`）。
  - 活跃柱状图采用柔蓝 `rgba(59, 130, 246, 0.72)`，睡眠谷底 `#E2E5EC` / `#D0D5DD`，Borbély 清醒度曲线采用语义紫 `#8B5CF6` + `rgba(139, 92, 246, 0.10)` 填充与虚线当前时刻标尺，确保柱线对比清晰。
- **动态作息 / 买账度热力条 / 查岗策略**：统一双层平面层级（外卡 `#FFFFFF` → 内项 `#F8F9FB`），表单输入高度与圆角对齐 `32px / 8px`，窄屏下 `.setting-row` 自动纵排且 `min-width: 0` 防横向溢出。

### Tab 3 · 思绪信箱与日常生态（`ecosystem`）
- 思绪卡片与夜思草稿卡片使用双列网格（`<= 780px` 单列），标题允许自然换行（不受 `.ac-drive-card` 的 `16px nowrap` 数值规则影响）。
- 多车道开关列表复用 `.setting-list` 平整发丝分组行；闹钟与 48h 未完话头采用双列卡片。

### Tab 4 · 模型分工与运维体检（`ops`）
- 副模型热配置与发前品控清单统一在左侧卡片；急停框 `.ac-kill-box` 使用 `--tone-red-soft` 浅红底 + `#FECACA` 发丝描边（零荧光阴影）。
- **底部脏状态保存条（`#acDirtyBar`）**：彻底移除深色毛玻璃背景，改为 Daylight 浅暖琥珀底 `#FFFBEB` + `#FDE68A` 描边 + `--shadow-sm` 微影，`backdrop-filter: none`。

---

## 3. 兼容与工程护栏

- 100% 保留 `07b-autonomy-center.html` 全部既有 `#id`、`data-ac-*`、`data-audit-filter`、`role`、`aria-*` 绑定钩子。
- `public/views/autonomy.js` 保持 IIFE 封装（`frontendViewsGlobal === 0`），不改动任何数学计算、SSE、轮询定时器与 `/api/v3/autonomy/*` 接口逻辑。
- 仅使用系统原生字体栈与 CSS 变量，零 npm 新增依赖、零外部 CDN 资源、零新增 Emoji 功能图标、零静态 `dashed` 边框与重型 `backdrop-filter`。
- 遵守 `@media (prefers-reduced-motion: reduce)`，全部可交互控件提供清晰 `:focus-visible` 焦点环。
