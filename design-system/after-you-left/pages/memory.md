# Memory Center V3 页面设计规范 — Tessera Daylight 覆盖契约

> **继承基座**：[MASTER.md](../MASTER.md)（Tessera Daylight 晴空极简 90 / 10 法则）
> **作用域**：`#section-memory-v3-center.mv3-ios-shell` 与 `#mv3ModalPortal.mv3-ios-portal`
> **对应文件**：`public/partials/06-cat-memory.html`、`public/styles/memory-v3-ios.css`、`public/views/memory-v3-center.js`、`public/views/memory-v3-panels.js`

---

## 1. 整体视觉迁移原则（修复 Wave 1 遗留深色壳）

- **100% 晴空浅色外框与业务面板**：彻底移除旧版 `#040509` / `#080A11` / `#030408` 极黑壳、`color-scheme: dark` 与重型 `backdrop-filter` 堆叠。
- 顶部指挥栏、指标计数条、`#memMainTabs` 二级标签栏、**今日记忆**、**长期与 L0**、**人物与账本**、**诊断与运维** 全部 4 个运维面板、以及 `#mv3ModalPortal` 全局弹窗统一遵循 Tessera Daylight：
  - 主画布与卡片底：`#FFFFFF`（`--bg-canvas`）
  - 次级底面 / 列表行 / 空态 / 弹窗页脚：`#F8F9FB`（`--bg-subtle`）
  - 分段轨道 / 标签芯片 / 搜索框：`#F3F4F6` / `#F5F6F8`（`--bg-muted` / `--bg-search`）
  - 发丝描边：`1px solid #EAECF0`（`--border-hairline`）；输入与按钮描边：`1px solid #E2E5EC`（`--border-control`）
  - 文字阶梯：`#111827`（主）/ `#4B5563`（次）/ `#6B7280`（弱），确保浅底对比度均 ≥ 4.5:1
  - 唯一主按钮 CTA：深炭黑实心 `#111827`（hover `#1F2937`），文字 `#FFFFFF`
  - 90 / 10 语义点缀（深字配浅柔底）：
    - 蓝（L1 / 活跃）：`#1D4ED8` on `#EFF6FF` (`#BFDBFE`)
    - 绿（L2 / 正常 / 完成）：`#047857` on `#ECFDF5` (`#A7F3D0`)
    - 琥珀（L0 / 警告 / 候选）：`#92400E` on `#FFFBEB` / `#FFF7ED` (`#FDE68A` / `#FED7AA`)
    - 紫（手账 / 实验室）：`#6D28D9` on `#F5F3FF` (`#DDD6FE`)
    - 玫红 / 红（HOT / 私聊 / 墓碑 / 危险）：`#BE123C` on `#FFF1F2` (`#FECDD3`) / `#B91C1C` on `#FEF2F2` (`#FECACA`)

---

## 2. 二级导航 `#memMainTabs`（平直下划线）

- 移除原 `#lgBottomDockHost` 悬浮液态玻璃胶囊表述，固定位于指挥栏正下方自然文档流，类名：`v2-main-tabs ts-subtabs`。
- 隐藏 `.lg-seg-thumb`，容器底边 `1px solid #EAECF0`，背景透明无圆角无投影。
- 默认项：`color: #6B7280; font-weight: 500;`；悬停：`#111827`。
- 激活项（`.is-active` / `[aria-selected="true"]`）：`color: #111827; font-weight: 600; border-bottom: 2px solid #111827;`。

---

## 3. 受控例外：3D 记忆星图深空视口（`#mv3StarMapWrap`）

仅在面板 1（`#mv3PanelStarmap`）内部保留**有意设计的深空圆角画框**，用于高对比度呈现发光星体节点与星座连线：

- **外框**：`background: #0F172A; border: 1px solid var(--border-control, #E2E5EC); border-radius: 12px; box-shadow: var(--shadow-xs);`
- **Canvas 天空渐变**：`#0F172A` → `#0B1120` → `#070C18`，与外框无缝衔接。
- **星体光谱**：`L0 #FDE8A6` · `HOT #FDA4BE` · `L1 #9BCCFF` · `L2 #67E8D6` · `沉睡 #A8B6C9`。
- **视口内浮动 HUD**：仅作用域限定于 `#mv3StarMapWrap` 内，采用高对比度半透明深石板色胶囊 `rgba(15, 23, 42, 0.86)` + `1px solid rgba(255, 255, 255, 0.16)` + 浅色文字 `#F8FAFC`，无重型 `backdrop-filter` 堆叠。
- **禁止外溢**：`#mv3StarMapWrap` 之外的任何控件、面板、抽屉、弹窗均严禁出现深色背景或 `color-scheme: dark`。

---

## 4. Z-Index、动效与无障碍护栏

- 全屏星图视口（`.mv3-star-stage.is-fullscreen`）：`z-index: 48`（高于壳层 `--z-rail: 30` 与 `--z-drawer: 40`，低于全局弹窗 `--z-modal: 50`）。
- 记忆中心模态弹层（`#mv3ModalPortal`）：`z-index: var(--z-modal, 50)`，浅色遮罩 `rgba(17, 24, 39, 0.34)`。
- 禁用 Emoji 作为功能图标，统一使用 `.lg-sf-ico` 单色矢量 SVG（`aria-hidden="true"`）。
- 数字与徽章统一 `font-variant-numeric: tabular-nums`；交互控件均保留清晰 `:focus-visible` 焦点环；完整支持 `prefers-reduced-motion: reduce`。
- 响应式：`<= 1120px` 双列栅格落为单列；`<= 560px` 模态多列表单落为单列，星图顶部控制栏与底部浮岛可平滑换行/滚动，无横向溢出。
