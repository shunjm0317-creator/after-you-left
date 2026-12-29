# 日常工作台与交互域页面覆盖规范 — Tessera Daylight

> **继承基准**：[`../MASTER.md`](../MASTER.md)（90/10 晴空极简法则、`#FFFFFF` 纯白画布、`#F8F9FB` 次级底面、`#F3F4F6` 静音槽位、`1px solid #EAECF0` 发丝分隔线、`1px solid #E2E5EC` 控件描边、`#111827` 主字与唯一深炭黑主按钮）
> **作用范围**：
> - `public/partials/04-live-and-sessions.html`（`<style id="tsLiveSessionsStyles">`）
> - `public/partials/05-persona-studio.html`（`<style id="tsPersonaStudioStyles">`）
> - `public/partials/07c-pet-center.html`（`<style id="tsPetCenterStyles">`）
> - `public/partials/07d-game-center.html`（`<style id="tsGameCenterStyles">`）
> - 对应视图逻辑文件 `public/views/{live,sessions,persona,sticker-manager,pet,games}.js`（仅修复浅色模式硬编码深色底/低对比度错误色，不改业务流程与导出契约）

---

## 1. 实时围观与群聊白名单（`04-live-and-sessions.html`）

### 1.1 实时围观（`#section-live` & `#section-activity`）
- **工具栏与状态胶囊（`.live-toolbar`）**：`#liveConnBadge` 采用 90/10 柔彩胶囊 + `6px` 语义圆点（在线绿 / 连接中琥珀 / 离线红）；`#liveViewModeGroup` 作为行内紧凑分段切换器（`#F3F4F6` 底槽 + 选中项纯白微影卡片），不拉满整行宽度；`#liveCurrentModel` 为 `#F8F9FB` 发丝边框等宽微标签。
- **会话筛选与决策结果条（`#liveSessionChips` / `#liveOutcomeBar`）**：扁平发丝芯片（`#FFFFFF` / `#F8F9FB`），激活项为 `#111827` 炭黑描边或浅蓝语义强调；统计计数 `#liveOutcomeStats` 启用 `font-variant-numeric: tabular-nums`。
- **决策时间线流（`#liveTimeline`）**：`#F8F9FB` 圆角 `12px` 底槽 + `1px solid #EAECF0` 边框；每条 `.live-turn` 为 `#FFFFFF` 纯白卡片配 `3px` 语义左描边（运行中蓝 / 成功绿 / 异常红 / 中止琥珀）；思考折叠 `.live-block-thinking` 与工具卡 `.live-tool-card` 统一扁平发丝边框；决策结果盒 `.live-decision-box` 使用低饱和柔底（`--tone-green-soft` / `--bg-subtle` / `--tone-red-soft` / `--tone-blue-soft`），所有耗时与时间戳均使用 `tabular-nums`。
- **管理员插话输入栏（`.live-inject-bar.lg-imessage-composer`）**：彻底去除旧版悬浮气泡圆胶囊玻璃边框，改为 `#F8F9FB` 扁平圆角 `12px` 组合输入条（`1px solid #E2E5EC`，`:focus-within` 呈现蓝环），配 `#111827` 主发送按钮。
- **活动日志（`#section-activity`）**：与 `#section-live` 保持 `24px` 纵向间距，`pre#activity` 使用 `#F8F9FB` 等宽只读框 + `1px solid #EAECF0`。

### 1.2 群聊白名单与会话维护（`#sessionsJumpNav` / `#section-whitelist-hub` / `#section-sessions` / `#section-sessions-v2-tools` / `#wlSaveBar`）
- **一级导航（`#sessionsJumpNav`）**：Tessera 平直下划线 Sub-Tab（`1px solid #EAECF0` 底线 + `2px solid #111827` 选中指示）。
- **准入设置卡（`#section-whitelist-hub`）**：统一顶部头栏（`.card-head-unified`）+ 扁平 `.setting-list`；`#obQuotaGuardBanner` 采用浅琥珀柔底（`--tone-amber-soft` + `#FDE68A` 发丝描边）配 `#111827` 主按钮。
- **会话列表与上下文水位（`#section-sessions`）**：`#sessKindTabs` / `#sessFilterTabs` 为浅灰 `#F3F4F6` 紧凑分段组；`#sessionList` 外层支持 `min-width: 0; overflow-x: auto` 防止宽表截断，表头使用 `#F8F9FB` + `11.5px / 600` 弱文字，行首 `.v2-switch` 统一为 `38×22px` 炭黑扁平开关，`.sess-meter` 为 `6px` 胶囊容量条（正常蓝 / 预警琥珀 / 超限红），数字列均启用 `tabular-nums`。
- **全站工具流水与危险区（`#section-sessions-v2-tools`）**：`.tool-log-table` 为白底发丝框，`.danger-zone` 采用 `--tone-red-soft` 浅红底 + `#FECACA` 描边。
- **粘性保存条（`#wlSaveBar`）**：默认隐藏（仅 `.is-dirty` / `.is-saved` / `.is-closing` 显现，且受 `[hidden] { display: none !important; }` 保护），浅琥珀/纯白 Daylight 卡片配 `--shadow-sm` 微影与 `#111827` 主保存按钮。

---

## 2. 猫猫形象、声线与表情包工作室（`05-persona-studio.html`）

- **主下划线页签（`#personaMainTabs`）**：全宽平直下划线 Tab，彻底隐藏旧式滑块 thumb。
- **角色卡网格与提示词编辑器（`#section-persona`）**：
  - `.persona-list` 为自适应网格（`minmax(min(240px, 100%), 1fr)`，`gap: 12px`）；`.persona-item` 为白底发丝卡，当前启用项（`.active`）呈现 `#111827` 炭黑实环 + `#F8F9FB` 微底，正在编辑项（`.editing`）呈现柔蓝边框反馈。
  - `.role-editor-wrap` 彻底替换旧版深色毛玻璃与 `--jelly-well` 内阴影，使用 `#F8F9FB` 扁平底面 + `1px solid #E2E5EC` 边框，严格保持 `.role-editor-backdrop` 与 `textarea.role-editor` 相同字体、行高与内边距以防高亮错位。
  - 历史快照（`.sm-entry-item`）与专属世界书（`.v20-row-item` / `.lg-inset-box`）统一为 `#F8F9FB` 扁平内嵌卡。
- **声线与语音 TTS（`#section-voice-tts`）**：引擎子面板统一为 `#F8F9FB` 发丝内衬区块；语速/音调 `.lg-slider` 对齐 `6px` 蓝槽 + `16px` 白芯 `#111827` 描边旋钮，数值启用 `tabular-nums`；底部试听栏配次级试听按钮与 `#111827` 主保存按钮。
- **按群说话画风（`#section-group-styles`）**：状态筛选 `.mem-filter-pill` 采用圆角胶囊按钮，选中态为 `#111827` 实底反白；列表项（`.mem-fact-list`）采用整齐纵向卡片间距。
- **表情包与颜文字运维（`#section-sticker-ops`）**：
  - 颜文字配置框与官方扩展商店（`#officialStickerPacksGrid`）使用白底/淡灰两层平面层级，禁止重投影。
  - `#stickerDropZone` 采用 `#F8F9FB` 柔和拖放区（`1px solid #E2E5EC`，悬停/拖入变语义蓝边框，无静态杂乱虚线）。
  - `#stickerManageGrid` 缩略图卡（`.sticker-mgr-card`）采用 `1px solid #EAECF0` 边框、清晰悬停反馈与 `.is-selected` `#111827` 选中环；筛选栏与分页器在 `< 860px` / `< 640px` 自动换行不溢出。

---

## 3. Live2D 桌宠中心（`07c-pet-center.html` + `public/views/pet.js`）

- **顶栏与操作区**：`18px / 600` 页面标题 + 进程/舞台/运行时状态胶囊（绿/蓝/灰）+ 右侧总开关（`.v2-switch`）与 `#111827` 主按钮「口型自检」。
- **遥测与体感仪表**：4 列等宽 `.ac-mini-card` 遥测条与 4 维体感进度条，修复旧版不可见的 `rgba(255,255,255,0.08)` 深色轨道为 `#F3F4F6`（`--bg-muted`），所有 FPS / 数值 / 百分比启用 `tabular-nums`。
- **部位标定器与模型画廊**：
  - `#petCalibPartsList` 与 `#petDiagLog` 彻底移除旧版 `rgba(0,0,0,0.18)` / `rgba(0,0,0,0.22)` 脏灰底，改为 `#F8F9FB` + `1px solid #EAECF0`。
  - `#petModelGrid` 模型卡片（`pet.js`）将不可见的白色透明边线与黑灰图底修正为 Tessera Daylight 发丝边框、`#111827` 选中环与 `#F8F9FB` 预览底框；错误提示色由低对比度 `#f87171` 修正为 `var(--err, #B91C1C)`。
- **舞台参数与响应式**：参数行（`.setting-row`）收纳为统一发丝分组列表；`<= 860px` 时多列网格平滑降为 2 列 / 单列，`< 640px` 表单控件全宽自适应。

---

## 4. 小游戏中心（`07d-game-center.html` + `public/views/games.js`）

- **导航去旧化**：移除 `#lgBottomDockHost` / 液态玻璃陈旧注释，`#gamesMainTabs` 采用 Tessera Daylight 平直下划线 Sub-Tab。
- **顶栏、遥测与牌桌卡片**：`18px / 600` 标题 + 引擎/公网/护栏/443 状态胶囊 + `#111827` 「一键开斗地主」主 CTA；4 列遥测卡、游戏大厅卡（`#gcCatalogGrid`）与活跃牌桌卡（`#gcRoomsList`）采用纯白/极淡灰发丝层级与 `tabular-nums`。
- **名片头像与护栏进度条**：
  - 房主 / AI / 补位电脑 3 处头像预览圆框由 `rgba(255,255,255,0.08)` 修正为 `#F3F4F6` 底色 + `1px solid #E2E5EC` 描边。
  - `#gcHourlyBar` 进度槽由不可见透明白修正为 `#F3F4F6`，填充采用 `--grad-progress`。
  - `games.js` 历史战报分隔线由 `rgba(255,255,255,0.06)` 修正为 `var(--border-hairline, #EAECF0)`，错误提示色由 `#fb7185` 修正为 `var(--err, #B91C1C)`。
- **响应式护栏**：`<= 860px` 时名片双列卡片、护栏清单与战绩/日志双栏均自动降为单列（`1fr`），`<= 640px` 工具栏按钮与输入框自适应换行，严禁横向溢出。

---

## 5. 不变量与无障碍护栏

- **100% 保留既有 DOM `#id`、`data-*` 属性、ARIA role/label 与 JS 接口导出**，所有脚本保持 `AYL.define` / IIFE 零全局泄漏。
- **`[hidden]` 安全**：每个局部样式块均强制 `[hidden] { display: none !important; }`，防止内联布局样式击穿隐藏态。
- **零外部 CDN、零重型毛玻璃模糊、零新增 Emoji 功能图标、零 `z-index: 9999`**；完整支持 `:focus-visible` 焦点环与 `@media (prefers-reduced-motion: reduce)`。
