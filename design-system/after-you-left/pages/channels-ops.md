# Channels, Ops & Model Studio — Tessera Daylight Page Contract

> **Inherits**: [`design-system/after-you-left/MASTER.md`](../MASTER.md) (`Tessera Daylight v1.0`)
> **Scope**: `public/partials/02-onboarding.html`, `public/partials/03-media-platforms.html`, `public/partials/08-access-ops-market.html`, `public/views/models.js`

---

## 1. Model Studio (`#section-engine`) — Primary Visual Specification

- **Layout Shell**: `.ms-studio-layout` uses a 2-column grid (`224px minmax(0, 1fr)`, `gap: 16px`, `align-items: start`), collapsing to `1fr` at `<= 960px` where `.ms-scope-list` converts to a responsive multi-column wrap grid.
- **Scope Sidebar (`.ms-scope-sidebar`)**: `#F8F9FB` (`--bg-subtle`) container with `1px solid var(--border-hairline)` and `12px` radius. Each `.ms-scope-item` is a `#FFFFFF` card (`10px` radius); active scope uses `#111827` `1px` border + `0 0 0 1px #111827` ring. `.ms-scope-sub` uses `display: flex; justify-content: space-between; gap: 8px` so `.ms-scope-meta` (`flex-shrink: 0`) and `.ms-scope-model` (`text-overflow: ellipsis`) never collide.
- **Vendor Groups & Brand Icons (`models.js`)**:
  - `.ms-vendor-group-head` displays a `14×14px` vendor SVG icon alongside the group label (`Google / Orchestrator` → 4-color Google Gemini sparkle; `Anthropic` → `#D97757` Claude starburst; `其他模型` → `#6B7280` geometric cube).
  - `.ms-vendor-group-grid` enforces equal-width cards: `repeat(3, minmax(0, 1fr))` on desktop, `repeat(2, minmax(0, 1fr))` under `1100px`, `1fr` under `560px`.
  - Every `button.ms-model-card` (`min-height: 74px`, `12px 14px` padding, `12px` radius) renders `.ms-card-top` containing `.ms-card-title-wrap` (`18×18px` `.ms-model-logo` + `.ms-model-name`) on the left and `.ms-check-dot` (`18×18px` `#111827` white check circle) on the right. `.ms-check-dot` stays `opacity: 0` on unselected cards and transitions to `opacity: 1; transform: scale(1)` only when `.is-selected`.
- **Thinking Effort Bar (`.ms-effort-row`)**:
  - Horizontal flex row separated by `1px solid var(--border-hairline)` top divider.
  - `.ms-effort-track` is a `#F3F4F6` trough (`border-radius: 10px`, `padding: 4px`, `1px solid var(--border-hairline)`). Legacy `.ms-lg-thumb` / `.lg-seg-thumb` overlays are hidden in Daylight.
  - `button.ms-effort-pill` (`height: 30px`, `padding: 0 12px`, `border-radius: 7px`) activates with pure `#FFFFFF` surface, `1px solid var(--border-control)`, `#111827` semibold text, and `--shadow-xs`. `.ms-effort-badge` (`慢速`) renders as a `#FFF7ED` / `#B45309` pill separated cleanly from the label.

---

## 2. Onboarding (`02-onboarding.html` · `#tsOnboardingStyles`)

- **Step Badges**: `.ob-step-pill` uses `#111827` circle (`22×22px`, `#FFFFFF` tabular numerals).
- **Status Header**: `#section-onboarding-status` pairs semantic status dots (`#22C55E` / `#F59E0B` / `#EF4444`) with flat `#F8F9FB` hairline chips and soft amber callouts (`#FFF7ED` / `#FDE68A`).
- **Auto-Detect & Adapter Grid**: `.ob-import-hero` uses `#F8F9FB` + `#EAECF0` hairline (replacing legacy purple tint). `.ob-preset-grid` renders 2 equal columns (`1fr` `< 640px`).
- **Connection Mode Cards (`#obModeTabs`)**: Overrides flat underline `.v2-main-tabs` into a 3-column selectable card grid (`2-col` `< 860px`, `1-col` `< 640px`), `min-height: 72px`, `#111827` active ring, and full multi-line subtext legibility.
- **Process Logs & Checklist**: Monospace `#F8F9FB` log panels, crisp `#111827` primary actions, flat hairline `<details class="settings-group">` accordions, and flat underline `#biliJumpNav`.

---

## 3. Media Platforms (`03-media-platforms.html` · `#tsMediaPlatformsStyles`)

- **Navigation**: `#biliJumpNav`, `#douyinJumpNav`, and `#ncmJumpNav` inherit Tessera Daylight flat underline tabs (`border-bottom: 1px solid #EAECF0`, `2px solid #111827` active bar).
- **QR Login Stages**: `.bili-qr-box` renders on `#F8F9FB` with `12px` radius and a crisp `#FFFFFF` `.bili-qr-img-frame` (`176×176px` QR image).
- **Douyin Monitor**: `.dy-live-monitor` uses `#F8F9FB` surface with high-contrast charcoal overlay pills (`rgba(17,24,39,0.78)`), grouped flat `.lg-media-capsule` transport controls, and zero `backdrop-filter`.
- **NetEase Cloud Music**: `.ncm-stage-grid` pairs a `240px` vinyl disc panel with a `#F8F9FB` scrolling lyrics pane (`1fr` `< 860px`). `.ncm-widget-rail` renders horizontal snap cards with crisp Daylight white metadata surfaces (zero dark blur overlays).

---

## 4. Access, Usage, Slang, After-You & Operations (`08-access-ops-market.html` · `#tsChannelsOpsStyles`)

- **Token & Cost Usage (`#section-usage`)**: KPI summary row with `tabular-nums`, flat `#FFFFFF` chart card, opaque flat `.usage-scrub-callout` (no `backdrop-filter`), `#F3F4F6` segmented filter toggles (`.lg-tag-seg`), and overflow-safe `min-width: 0` tables.
- **Slang Dictionary (`#section-slang`)**: Flat underline status tabs, `#EFF6FF` batch-action bar, sticky `#F8F9FB` table headers, and compact action pills.
- **After-You Customization (`#section-after-you-*`)**: Flat underline `#afterYouMainTabs`, `#F8F9FB` inset panels for daily life timeline and 6-tag wardrobe grid, Breeze multi-account pool list, and watchdog monitor.
- **Access & Ops**: Unified `.card-head-unified` headers, pill switches (`.v2-switch`), `.apple-check-chip` filter toggles, and `#F8F9FB` command/copy blocks.

---

## 5. Responsive & Accessibility Guardrails

- Breakpoints: `<= 1100px` (model grid 2-col), `<= 960px` (Model Studio sidebar stacks above main configurator), `<= 860px` (NCM stage & mode cards collapse), `<= 640px` (single-column forms/cards, `overflow-x: hidden`), `<= 560px` (model grid 1-col).
- Zero `backdrop-filter: blur(...)`, zero static `dashed` borders, zero Emoji functional icons, `prefers-reduced-motion: reduce` disables vinyl spin and non-essential transitions, and all focusable controls keep `2px` `--tone-blue` `:focus-visible` outlines.
