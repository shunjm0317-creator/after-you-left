/**
 * Linear Precision Motion, Command Palette (⌘K), Dual-Theme & Spatial Shell Engine
 * (public/views/shell/linear-motion.js)
 *
 * 零外部依赖、120fps 纯 GPU 合成（transform / opacity）：
 * 1. Linear 双主题无缝切换（Obsidian Dark 默认 <-> Porcelain Light，支持 View Transition）
 * 2. 居中 ⌘K 命令面板（页面跳转 / 主题与布局动作 / 实时控制台功能检索 / 弹簧高亮滑块）
 * 3. 单侧栏折叠（[）与右侧档案抽屉滑出（]）
 * 4. 指针跟随微弱径向聚光灯（rAF 节流 + 后台/降动效自动休眠）
 * 5. 侧栏弹簧指示滑块 + Linear 和弦快捷键（G → O/L/M/S/C/U）
 */
(function initView_linear_motion(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const THEME_KEY = 'ayl-linear-theme';
    const SIDEBAR_COLLAPSE_KEY = 'ayl-linear-sidebar-collapsed';
    const COMPANION_OPEN_KEY = 'ayl-linear-companion-open';
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (!root) return {};

    const isReducedMotion = () => Boolean(
      root.classList?.contains('spring-reduced-motion')
      || (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );

    // ── 1. Dual Theme Engine: 0.5s Long-Press Charge + Optical Liquid-Glass Light Sweep ──
    const SUN_SVG = '<svg class="lg-sf-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
    const MOON_SVG = '<svg class="lg-sf-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
    const THEME_HOLD_MS = 500;
    const THEME_SWEEP_MS = 760;
    let themeSweepBusy = false;
    let themeHaloEl = null;
    let themeLensEl = null;

    function ensureThemeSweepNodes() {
      if (!themeHaloEl || !themeHaloEl.isConnected) {
        themeHaloEl = document.createElement('div');
        themeHaloEl.id = 'lnThemeChargeHalo';
        themeHaloEl.className = 'ln-theme-charge-halo';
        themeHaloEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(themeHaloEl);
      }
      if (!themeLensEl || !themeLensEl.isConnected) {
        themeLensEl = document.createElement('div');
        themeLensEl.id = 'lnThemeSweepLens';
        themeLensEl.className = 'ln-theme-sweep-lens';
        themeLensEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(themeLensEl);
      }
    }

    function resolveSweepOrigin(origin) {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      if (origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.y))) {
        return { x: Number(origin.x), y: Number(origin.y) };
      }
      const btn = document.getElementById('linearThemeToggle');
      if (btn) {
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
      }
      return { x: vw - 140, y: 24 };
    }

    function readSavedTheme() {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === 'light' || saved === 'dark') return saved;
      } catch {}
      return 'dark';
    }

    function syncThemeButton(theme) {
      const btn = document.getElementById('linearThemeToggle');
      if (!btn) return;
      const isDark = theme !== 'light';
      const slot = btn.querySelector('.ln-theme-ico-slot');
      if (slot) slot.innerHTML = isDark ? SUN_SVG : MOON_SVG;
      else btn.innerHTML = isDark ? SUN_SVG : MOON_SVG;
      btn.setAttribute('aria-label', isDark ? '长按 0.5 秒流光切换 Porcelain 浅色主题 (T)' : '长按 0.5 秒流光切换 Obsidian 暗黑主题 (T)');
      btn.setAttribute('title', isDark ? '长按 0.5 秒流光切换浅色 Porcelain (T)' : '长按 0.5 秒流光切换暗黑 Obsidian (T)');
    }

    function applyThemeDom(theme) {
      const next = theme === 'light' ? 'light' : 'dark';
      root.dataset.theme = next;
      root.dataset.design = 'linear-obsidian';
      root.style.colorScheme = next;
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      syncThemeButton(next);
      if (AYL && AYL.state) AYL.state.set('linearTheme', next);
      if (AYL && AYL.bus) AYL.bus.emit('theme:changed', { theme: next });
    }

    function setLinearTheme(nextTheme, { animate = true, origin = null } = {}) {
      const target = nextTheme === 'light' ? 'light' : 'dark';
      if (root.dataset.theme === target) {
        syncThemeButton(target);
        return null;
      }
      if (animate && !isReducedMotion() && typeof document.startViewTransition === 'function' && !themeSweepBusy) {
        try {
          ensureThemeSweepNodes();
          const pt = resolveSweepOrigin(origin);
          const vw = window.innerWidth || 1440;
          const vh = window.innerHeight || 900;
          const maxR = Math.ceil(Math.hypot(Math.max(pt.x, vw - pt.x), Math.max(pt.y, vh - pt.y))) + 260;

          if (typeof globalScope.hideConsoleToast === 'function') globalScope.hideConsoleToast();
          themeSweepBusy = true;
          root.style.setProperty('--ln-sweep-x', `${Math.round(pt.x)}px`);
          root.style.setProperty('--ln-sweep-y', `${Math.round(pt.y)}px`);
          root.style.setProperty('--ln-sweep-max', `${maxR}px`);
          root.dataset.lnThemeSweep = target === 'light' ? 'to-light' : 'to-dark';
          themeLensEl.classList.add('is-active');

          const vt = document.startViewTransition(() => applyThemeDom(target));
          const cleanup = () => {
            themeSweepBusy = false;
            delete root.dataset.lnThemeSweep;
            themeLensEl?.classList.remove('is-active');
          };

          vt.finished.then(cleanup, cleanup);
          return vt;
        } catch {
          themeSweepBusy = false;
          delete root.dataset.lnThemeSweep;
          themeLensEl?.classList.remove('is-active');
        }
      }
      applyThemeDom(target);
      return null;
    }

    function toggleLinearTheme(opts = {}) {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      const vt = setLinearTheme(next, { animate: opts.animate !== false, origin: opts.origin || null });
      const fireToast = () => {
        if (typeof globalScope.showConsoleToast === 'function') {
          globalScope.showConsoleToast(
            next === 'dark' ? '已切换至 Obsidian 暗黑主题' : '已切换至 Porcelain 浅色主题',
            { duration: 2000 }
          );
        }
      };
      if (vt && vt.finished && typeof vt.finished.then === 'function') {
        vt.finished.then(fireToast, fireToast);
      } else {
        fireToast();
      }
      return next;
    }

    // Override legacy stub so any older theme hook uses Linear dual-theme cleanly
    globalScope.__ayApplyInstantColorTheme = (t) => setLinearTheme(t, { animate: true });
    applyThemeDom(readSavedTheme());

    // ── 2. Sidebar Collapse ([) & Persistent Right Companion Rail (] + Edge Triangle) ──
    function setSidebarCollapsed(collapsed) {
      const on = Boolean(collapsed);
      root.dataset.sidebarCollapsed = on ? '1' : '0';
      try { localStorage.setItem(SIDEBAR_COLLAPSE_KEY, on ? '1' : '0'); } catch {}
      const btn = document.getElementById('lnSidebarCollapseBtn');
      if (btn) btn.setAttribute('aria-pressed', String(on));
      requestAnimationFrame(() => syncNavIndicator({ immediate: true }));
    }

    function toggleSidebarCollapsed() {
      setSidebarCollapsed(root.dataset.sidebarCollapsed !== '1');
    }

    function readSavedCompanionOpen() {
      try {
        return localStorage.getItem(COMPANION_OPEN_KEY) === '1';
      } catch {}
      return false;
    }

    function syncCompanionChrome(on) {
      const btn = document.getElementById('companionRailToggle');
      if (btn) {
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-expanded', String(on));
      }
      const edgeTab = document.getElementById('lnRailEdgeTab');
      if (edgeTab) {
        edgeTab.classList.toggle('is-open', on);
        edgeTab.setAttribute('aria-expanded', String(on));
        edgeTab.setAttribute('title', on ? '收起角色档案栏 (])' : '拉开角色档案栏 (])');
      }
      const railEl = document.getElementById('companionRail');
      if (railEl) {
        railEl.setAttribute('aria-hidden', String(!on));
        try { railEl.inert = !on; } catch {}
      }
      const bd = document.getElementById('companionRailBackdrop');
      if (bd) bd.hidden = false;
    }

    function setCompanionDrawerOpen(open, { persist = true } = {}) {
      const on = Boolean(open);
      root.dataset.companionOpen = on ? '1' : '0';
      if (persist) {
        try { localStorage.setItem(COMPANION_OPEN_KEY, on ? '1' : '0'); } catch {}
      }
      syncCompanionChrome(on);
      // 侧栏展开/收起完成后同步活动下划线几何（零首帧卡顿）
      setTimeout(() => {
        if (typeof globalScope.syncStudioSubtabInks === 'function') {
          globalScope.syncStudioSubtabInks({ animate: false });
        }
      }, 395);
      return on;
    }

    function toggleCompanionDrawer() {
      return setCompanionDrawerOpen(root.dataset.companionOpen !== '1', { persist: true });
    }

    // Restore persisted sidebar & right companion rail states before enabling transitions
    try {
      if (localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1') {
        root.dataset.sidebarCollapsed = '1';
        document.getElementById('lnSidebarCollapseBtn')?.setAttribute('aria-pressed', 'true');
      }
    } catch {}
    const restoredCompanion = readSavedCompanionOpen();
    root.dataset.companionOpen = restoredCompanion ? '1' : '0';
    syncCompanionChrome(restoredCompanion);

    // Release pre-paint boot lock cleanly via both rAF and guaranteed timer so background/headless tabs never stall
    let bootReleased = false;
    const releaseBootLock = () => {
      if (bootReleased) return;
      bootReleased = true;
      delete root.dataset.lnBooting;
    };
    requestAnimationFrame(() => requestAnimationFrame(releaseBootLock));
    setTimeout(releaseBootLock, 50);

    // Wire 0.5s long-press charge -> luminous radial light-sweep on #linearThemeToggle
    const themeToggleBtn = document.getElementById('linearThemeToggle');
    if (themeToggleBtn) {
      let holdTimer = 0;
      let holdPointerId = null;
      let holdTriggered = false;
      let holdOrigin = null;

      const cancelHoldCharge = ({ showHint = false } = {}) => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = 0;
        }
        const wasHolding = themeToggleBtn.classList.contains('is-holding');
        themeToggleBtn.classList.remove('is-holding');
        if (themeHaloEl) themeHaloEl.classList.remove('is-charging', 'is-to-light', 'is-to-dark');
        if (holdPointerId !== null) {
          try { themeToggleBtn.releasePointerCapture?.(holdPointerId); } catch {}
          holdPointerId = null;
        }
        if (showHint && wasHolding && !holdTriggered && !themeSweepBusy) {
          if (typeof globalScope.showConsoleToast === 'function') {
            globalScope.showConsoleToast('长按 0.5 秒触发流光切换主题（或按 T 键）', { duration: 1800 });
          }
        }
      };

      themeToggleBtn.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 && ev.pointerType === 'mouse') return;
        if (themeSweepBusy) return;
        ev.preventDefault();
        ensureThemeSweepNodes();
        if (typeof globalScope.hideConsoleToast === 'function') globalScope.hideConsoleToast();
        holdTriggered = false;
        holdPointerId = ev.pointerId;
        try { themeToggleBtn.setPointerCapture?.(ev.pointerId); } catch {}

        const rect = themeToggleBtn.getBoundingClientRect();
        holdOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        const nextIsLight = root.dataset.theme !== 'light';

        themeHaloEl.style.left = `${Math.round(holdOrigin.x)}px`;
        themeHaloEl.style.top = `${Math.round(holdOrigin.y)}px`;
        themeHaloEl.classList.remove('is-charging', 'is-to-light', 'is-to-dark', 'is-burst');
        void themeHaloEl.offsetWidth;
        themeHaloEl.classList.add('is-charging', nextIsLight ? 'is-to-light' : 'is-to-dark');

        themeToggleBtn.classList.remove('is-holding', 'is-hold-ignited');
        void themeToggleBtn.offsetWidth;
        themeToggleBtn.classList.add('is-holding');

        holdTimer = setTimeout(() => {
          holdTimer = 0;
          holdTriggered = true;
          themeToggleBtn.classList.remove('is-holding');
          themeToggleBtn.classList.add('is-hold-ignited');
          themeHaloEl.classList.remove('is-charging');
          themeHaloEl.classList.add('is-burst');
          setTimeout(() => {
            themeToggleBtn.classList.remove('is-hold-ignited');
            themeHaloEl?.classList.remove('is-burst', 'is-to-light', 'is-to-dark');
          }, 320);
          toggleLinearTheme({ animate: true, origin: holdOrigin });
        }, THEME_HOLD_MS);
      });

      themeToggleBtn.addEventListener('pointerup', (ev) => {
        if (holdPointerId !== null && ev.pointerId !== holdPointerId) return;
        const r = themeToggleBtn.getBoundingClientRect();
        const inside = ev.clientX >= r.left - 8 && ev.clientX <= r.right + 8 && ev.clientY >= r.top - 8 && ev.clientY <= r.bottom + 8;
        cancelHoldCharge({ showHint: inside });
      });
      themeToggleBtn.addEventListener('pointercancel', () => cancelHoldCharge({ showHint: false }));
      themeToggleBtn.addEventListener('lostpointercapture', () => cancelHoldCharge({ showHint: false }));
      themeToggleBtn.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          toggleLinearTheme({ animate: true });
        }
      });
    }
    document.getElementById('lnSidebarCollapseBtn')?.addEventListener('click', toggleSidebarCollapsed);
    document.getElementById('opsThemeToggleBtn')?.addEventListener('click', (ev) => {
      const r = ev.currentTarget?.getBoundingClientRect?.();
      const origin = r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      toggleLinearTheme({ animate: true, origin });
    });
    document.getElementById('opsOpenWallpaperBtn')?.addEventListener('click', () => {
      document.getElementById('simpleModeToggle')?.click();
    });
    document.getElementById('lnRailEdgeTab')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleCompanionDrawer();
    });
    document.getElementById('companionRailToggle')?.addEventListener('click', (ev) => {
      ev.stopImmediatePropagation();
      toggleCompanionDrawer();
    }, true);
    document.getElementById('companionRailBackdrop')?.addEventListener('click', () => setCompanionDrawerOpen(false));

    // ── 3. Spring Gliding Sidebar Indicator ──────────────────────────────────
    let navIndicatorEl = null;
    function ensureNavIndicator() {
      const nav = document.getElementById('mainNav');
      if (!nav) return null;
      nav.classList.add('has-ln-indicator');
      if (!navIndicatorEl || !nav.contains(navIndicatorEl)) {
        navIndicatorEl = document.createElement('div');
        navIndicatorEl.className = 'ln-nav-indicator';
        navIndicatorEl.setAttribute('aria-hidden', 'true');
        nav.prepend(navIndicatorEl);
      }
      return navIndicatorEl;
    }

    function syncNavIndicator({ immediate = false } = {}) {
      const nav = document.getElementById('mainNav');
      const ind = ensureNavIndicator();
      if (!nav || !ind) return;
      const activeBtn = nav.querySelector('.nav-item.active');
      if (!activeBtn || activeBtn.hidden || activeBtn.style.display === 'none') {
        ind.classList.remove('is-visible');
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      const y = (btnRect.top - navRect.top) + nav.scrollTop;
      const h = btnRect.height || 30;
      if (immediate || isReducedMotion()) {
        ind.style.transition = 'none';
        ind.style.height = `${h}px`;
        ind.style.transform = `translate3d(0, ${Math.round(y)}px, 0)`;
        ind.classList.add('is-visible');
        void ind.offsetWidth;
        ind.style.transition = '';
      } else {
        ind.style.height = `${h}px`;
        ind.style.transform = `translate3d(0, ${Math.round(y)}px, 0)`;
        ind.classList.add('is-visible');
      }
    }

    const bootQuietUntil = (typeof performance !== 'undefined' ? performance.now() : 0) + 900;
    let lastEnteredView = '';
    let lastSwitchAt = 0;

    function animateViewEnter(nextView, prevView, dirY) {
      if (isReducedMotion() || root.dataset.lnBooting === '1') return;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (nowMs < bootQuietUntil) return;
      if (!nextView || nextView === prevView) return;

      const stage = document.querySelector('#mainContent > .grid') || document.getElementById('mainContent');
      if (!stage || typeof stage.animate !== 'function') return;

      // Cancel any in-flight WAAPI immediately (zero teleport snap!)
      if (stage.__lnRouteAnim) {
        try { stage.__lnRouteAnim.cancel(); } catch {}
        stage.__lnRouteAnim = null;
      }

      // Adaptive damping: rapid up/down scrubbing (<160ms) disables vertical displacement for rock-solid zero shake!
      const isRapidScrub = (nowMs - lastSwitchAt) < 160;
      lastSwitchAt = nowMs;

      const dy = isRapidScrub ? 0 : (dirY < 0 ? -4 : 4);

      // Synchronous Frame-0 WAAPI right after DOM visibility flip (ZERO 1-frame flash!)
      const anim = stage.animate(
        [
          { opacity: isRapidScrub ? 0.88 : 0.76, transform: dy ? `translate3d(0, ${dy}px, 0)` : 'translate3d(0, 0, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: isRapidScrub ? 105 : 175,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      );
      stage.__lnRouteAnim = anim;
      const clearRef = () => { if (stage.__lnRouteAnim === anim) stage.__lnRouteAnim = null; };
      anim.onfinish = clearRef;
      anim.oncancel = clearRef;
    }

    if (AYL && AYL.bus) {
      AYL.bus.on('view:rendered', (payload) => {
        syncNavIndicator({ immediate: false });
        const nextView = payload?.viewId || globalScope.currentConsolePage || '';
        const prevView = payload?.prevViewId || lastEnteredView;
        if (!nextView) return;
        lastEnteredView = nextView;
        if (!payload?.changed || !prevView || (typeof performance !== 'undefined' && performance.now() < bootQuietUntil)) {
          return;
        }
        animateViewEnter(nextView, prevView, Number(payload?.dirY) || 1);
      });
    }
    window.addEventListener('resize', () => syncNavIndicator({ immediate: true }), { passive: true });
    requestAnimationFrame(() => syncNavIndicator({ immediate: true }));

    // ── 4. Zero-Reflow GPU Pointer Ambient Spotlight (Rect cached on pointerover!) ──
    let spotRaf = 0;
    let spotTarget = null;
    let spotRect = null;
    let spotX = 0;
    let spotY = 0;
    const SPOT_SEL = '.ts-bento-card, .ts-kpi-card, .ts-ring-card, .v2-preset-card, .ts-workload-card, .ms-model-card';

    const invalidateSpotRect = () => { spotRect = null; };
    window.addEventListener('scroll', invalidateSpotRect, { passive: true, capture: true });
    window.addEventListener('resize', invalidateSpotRect, { passive: true });

    document.addEventListener('pointerover', (ev) => {
      if (document.hidden || isReducedMotion()) return;
      const card = ev.target && ev.target.closest ? ev.target.closest(SPOT_SEL) : null;
      if (card !== spotTarget) {
        spotTarget = card;
        spotRect = card ? card.getBoundingClientRect() : null;
      }
    }, { passive: true });

    document.addEventListener('pointermove', (ev) => {
      if (document.hidden || isReducedMotion() || !spotTarget) return;
      spotX = ev.clientX;
      spotY = ev.clientY;
      if (!spotRaf) {
        spotRaf = requestAnimationFrame(() => {
          spotRaf = 0;
          if (!spotTarget || !spotTarget.isConnected) {
            spotTarget = null;
            spotRect = null;
            return;
          }
          if (!spotRect) spotRect = spotTarget.getBoundingClientRect();
          spotTarget.style.setProperty('--mx', `${Math.round(spotX - spotRect.left)}px`);
          spotTarget.style.setProperty('--my', `${Math.round(spotY - spotRect.top)}px`);
        });
      }
    }, { passive: true });

    // ── 5. First-Class Centered Linear ⌘K Command Palette ────────────────────
    const CMD_NAV_ITEMS = [
      { id: 'nav:overview', group: '页面导航', label: '猫的世界', tag: 'Overview', kbd: ['G', 'O'], run: () => globalScope.setConsolePage?.('overview', { focus: true }) },
      { id: 'nav:live', group: '页面导航', label: '猫猫围观', tag: 'Live Telemetry', kbd: ['G', 'L'], run: () => globalScope.setConsolePage?.('live', { focus: true }) },
      { id: 'nav:social-v2', group: '页面导航', label: '聊天策略', tag: 'Social Engine', kbd: ['G', 'S'], run: () => globalScope.setConsolePage?.('social-v2', { focus: true }) },
      { id: 'nav:memory', group: '页面导航', label: '记忆中心', tag: 'Memory Starfield', kbd: ['G', 'M'], run: () => globalScope.setConsolePage?.('memory', { focus: true }) },
      { id: 'nav:channels', group: '页面导航', label: '平台接入', tag: '微信 Moect 流 / B站 / 抖音 / 网易云 / 电脑 / iPhone / X', kbd: ['G', 'C'], run: () => globalScope.setConsolePage?.('channels', { focus: true }) },
      { id: 'nav:life', group: '页面导航', label: '自驱中心', tag: 'Autonomy & Thoughts', kbd: ['G', 'A'], run: () => globalScope.setConsolePage?.('life', { focus: true }) },
      { id: 'nav:persona', group: '页面导航', label: '形象与声音', tag: 'Persona & TTS', kbd: ['G', 'P'], run: () => globalScope.setConsolePage?.('persona', { focus: true }) },
      { id: 'nav:interact', group: '页面导航', label: '互动桌面', tag: 'Live2D & Games', kbd: ['G', 'I'], run: () => globalScope.setConsolePage?.('interact', { focus: true }) },
      { id: 'nav:onboarding', group: '页面导航', label: 'QQ 与微信', tag: 'OneBot & WeChat Bridge', kbd: ['G', 'Q'], run: () => globalScope.setConsolePage?.('onboarding', { focus: true }) },
      { id: 'nav:usage', group: '页面导航', label: '花费账本', tag: 'Token Ledger', kbd: ['G', 'U'], run: () => globalScope.setConsolePage?.('usage', { focus: true }) },
      { id: 'nav:ops', group: '页面导航', label: '安全与运维', tag: 'Permissions & Doctor', kbd: ['G', 'D'], run: () => globalScope.setConsolePage?.('ops', { focus: true }) },
    ];

    const CMD_ACTION_ITEMS = [
      { id: 'act:theme', group: '快捷动作', label: '切换深浅主题', tag: 'Obsidian Dark ↔ Porcelain Light', kbd: ['T'], run: () => toggleLinearTheme() },
      { id: 'act:sidebar', group: '快捷动作', label: '折叠 / 展开侧边栏', tag: '释放主画布空间', kbd: ['['], run: () => toggleSidebarCollapsed() },
      { id: 'act:drawer', group: '快捷动作', label: '打开 / 收起角色实时档案', tag: 'Inspector Drawer', kbd: [']'], run: () => toggleCompanionDrawer() },
      { id: 'act:engine', group: '快捷动作', label: '切换推理模型与思考强度', tag: 'Overview → Engine', kbd: [], run: () => { globalScope.setConsolePage?.('overview', { focus: true }); globalScope.setOvMainTab?.('engine'); } },
      { id: 'act:appearance', group: '快捷动作', label: '外观与壁纸设置', tag: 'Ops → 外观与壁纸', kbd: [], run: () => { globalScope.setConsolePage?.('ops', { focus: true }); globalScope.setBlueprintHubTab?.('ops', 'appearance'); } },
      { id: 'act:refresh', group: '快捷动作', label: '刷新运行状态', tag: 'Sync All Telemetry', kbd: [], run: () => document.getElementById('ovManualRefreshBtn')?.click() },
    ];

    let cmdkOpen = false;
    let cmdkItems = [];
    let cmdkIdx = 0;
    let cmdkOverlay = null;
    let cmdkInput = null;
    let cmdkList = null;
    let cmdkHl = null;

    function ensureCmdkDom() {
      if (cmdkOverlay) return cmdkOverlay;
      cmdkOverlay = document.createElement('div');
      cmdkOverlay.id = 'lnCmdkOverlay';
      cmdkOverlay.className = 'ln-cmdk-overlay';
      cmdkOverlay.setAttribute('role', 'dialog');
      cmdkOverlay.setAttribute('aria-modal', 'true');
      cmdkOverlay.setAttribute('aria-label', '命令面板');
      cmdkOverlay.hidden = true;
      cmdkOverlay.innerHTML = `
        <div class="ln-cmdk-dialog">
          <div class="ln-cmdk-head">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>
            <input id="lnCmdkInput" class="ln-cmdk-input" type="text" placeholder="搜索页面、具体设置项或执行命令…" autocomplete="off">
            <span class="ln-cmdk-esc">ESC</span>
          </div>
          <div id="lnCmdkList" class="ln-cmdk-list"></div>
          <div class="ln-cmdk-foot">
            <div class="ln-cmdk-foot-hints">
              <span>↑↓ 移动</span>
              <span>↵ 执行</span>
              <span>[ 折叠侧栏</span>
              <span>] 档案抽屉</span>
            </div>
            <span>Linear Precision</span>
          </div>
        </div>
      `;
      document.body.appendChild(cmdkOverlay);
      cmdkInput = cmdkOverlay.querySelector('#lnCmdkInput');
      cmdkList = cmdkOverlay.querySelector('#lnCmdkList');

      cmdkOverlay.addEventListener('click', (ev) => {
        if (ev.target === cmdkOverlay) closeCmdk();
      });
      cmdkInput.addEventListener('input', () => renderCmdkList(cmdkInput.value));
      cmdkInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); closeCmdk(); return; }
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          if (cmdkItems.length) { cmdkIdx = (cmdkIdx + 1) % cmdkItems.length; updateCmdkSelection(); }
          return;
        }
        if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          if (cmdkItems.length) { cmdkIdx = (cmdkIdx - 1 + cmdkItems.length) % cmdkItems.length; updateCmdkSelection(); }
          return;
        }
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const chosen = cmdkItems[cmdkIdx];
          if (chosen) executeCmdkItem(chosen);
        }
      });
      return cmdkOverlay;
    }

    function executeCmdkItem(item) {
      closeCmdk();
      try { item.run(); } catch {}
    }

    function updateCmdkSelection() {
      if (!cmdkList) return;
      const btns = Array.from(cmdkList.querySelectorAll('button.ln-cmdk-item'));
      btns.forEach((b, i) => b.classList.toggle('is-selected', i === cmdkIdx));
      const active = btns[cmdkIdx];
      if (!active || !cmdkHl) return;
      cmdkHl.style.height = `${active.offsetHeight || 38}px`;
      cmdkHl.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      cmdkHl.style.opacity = '1';
      active.scrollIntoView?.({ block: 'nearest' });
    }

    const CMDK_ICO_CHEVRON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
    const CMDK_ICO_SETTING = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.2"/><circle cx="15" cy="17" r="2.2"/></svg>';

    function renderCmdkList(rawQuery = '') {
      const q = String(rawQuery || '').trim().toLowerCase();
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const baseAll = [...CMD_NAV_ITEMS, ...CMD_ACTION_ITEMS];
      if (!q) {
        cmdkItems = baseAll;
      } else {
        const navAndActions = baseAll.filter((it) => {
          const hay = `${it.label} ${it.tag} ${it.group}`.toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });
        const featureMatches = typeof globalScope.searchConsoleFeatures === 'function'
          ? globalScope.searchConsoleFeatures(q, { limit: 24 })
          : [];
        const sectionItems = [];
        const settingItems = [];
        for (const entry of featureMatches) {
          const mapped = {
            id: `feat:${entry.page}:${entry.label}`,
            group: entry.kind === 'setting' ? '具体设置' : '功能板块',
            icon: entry.kind === 'setting' ? 'setting' : 'chevron',
            label: entry.label,
            tag: entry.caption || entry.pageName || entry.page || '',
            kbd: [],
            run: () => globalScope.activateConsoleFeatureEntry?.(entry),
          };
          if (entry.kind === 'setting') settingItems.push(mapped);
          else sectionItems.push(mapped);
        }
        cmdkItems = [...navAndActions, ...sectionItems, ...settingItems];
      }
      cmdkIdx = 0;

      cmdkList.innerHTML = '';
      cmdkHl = document.createElement('div');
      cmdkHl.className = 'ln-cmdk-hl';
      cmdkHl.style.opacity = '0';
      cmdkList.appendChild(cmdkHl);

      if (!cmdkItems.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:28px 12px;text-align:center;color:var(--ln-text-muted);font-size:12.5px';
        empty.textContent = '没有匹配的页面、设置项或命令';
        cmdkList.appendChild(empty);
        return;
      }

      let lastGroup = '';
      cmdkItems.forEach((item, idx) => {
        if (item.group !== lastGroup) {
          lastGroup = item.group;
          const gl = document.createElement('div');
          gl.className = 'ln-cmdk-group-label';
          gl.textContent = lastGroup;
          cmdkList.appendChild(gl);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ln-cmdk-item' + (idx === 0 ? ' is-selected' : '');

        const icoSpan = document.createElement('span');
        icoSpan.className = 'ln-cmdk-item-ico';
        icoSpan.setAttribute('aria-hidden', 'true');
        icoSpan.innerHTML = item.icon === 'setting' ? CMDK_ICO_SETTING : CMDK_ICO_CHEVRON;

        const lblSpan = document.createElement('span');
        lblSpan.className = 'ln-cmdk-item-label';
        lblSpan.textContent = item.label || '';

        const tagSpan = document.createElement('span');
        tagSpan.className = 'ln-cmdk-item-tag';
        tagSpan.textContent = item.tag || '';

        const hasKbd = Array.isArray(item.kbd) && item.kbd.length > 0;
        if (hasKbd) {
          const kbdSpan = document.createElement('span');
          kbdSpan.className = 'ln-cmdk-item-kbd';
          for (const k of item.kbd) {
            const kbdEl = document.createElement('kbd');
            kbdEl.textContent = k;
            kbdSpan.appendChild(kbdEl);
          }
          btn.append(icoSpan, lblSpan, tagSpan, kbdSpan);
        } else {
          tagSpan.style.marginLeft = 'auto';
          btn.append(icoSpan, lblSpan, tagSpan);
        }
        btn.addEventListener('pointerenter', () => { cmdkIdx = idx; updateCmdkSelection(); });
        btn.addEventListener('click', () => executeCmdkItem(item));
        cmdkList.appendChild(btn);
      });
      requestAnimationFrame(updateCmdkSelection);
    }

    function openCmdk() {
      const ov = ensureCmdkDom();
      cmdkOpen = true;
      ov.hidden = false;
      renderCmdkList('');
      requestAnimationFrame(() => {
        ov.classList.add('is-open');
        cmdkInput?.focus();
      });
    }

    function closeCmdk() {
      if (!cmdkOverlay || !cmdkOpen) return;
      cmdkOpen = false;
      cmdkOverlay.classList.remove('is-open');
      setTimeout(() => {
        if (!cmdkOpen && cmdkOverlay) cmdkOverlay.hidden = true;
      }, 170);
    }

    // Intercept topbar search click/focus to open the centered Linear ⌘K Command Palette
    const topSearch = document.getElementById('consoleSearch');
    if (topSearch) {
      topSearch.setAttribute('readonly', 'readonly');
      topSearch.addEventListener('mousedown', (ev) => { ev.preventDefault(); openCmdk(); });
      topSearch.addEventListener('focus', () => { topSearch.blur(); openCmdk(); });
    }

    // ── 6. Linear Chord Shortcuts (G + key, Ctrl+K, [, ], T, Esc) ────────────
    let chordTimer = 0;
    let chordActive = false;
    let chordHud = null;

    function showChordHud() {
      if (!chordHud) {
        chordHud = document.createElement('div');
        chordHud.className = 'ln-chord-hud';
        chordHud.innerHTML = '<kbd>G</kbd><span><kbd>O</kbd> 总览 · <kbd>L</kbd> 围观 · <kbd>S</kbd> 策略 · <kbd>M</kbd> 记忆 · <kbd>C</kbd> 频道 · <kbd>U</kbd> 账本</span>';
        document.body.appendChild(chordHud);
      }
      chordHud.classList.add('is-visible');
    }
    function hideChordHud() {
      chordActive = false;
      if (chordTimer) { clearTimeout(chordTimer); chordTimer = 0; }
      chordHud?.classList.remove('is-visible');
    }

    const CHORD_ROUTES = {
      o: 'overview',
      l: 'live',
      s: 'social-v2',
      m: 'memory',
      c: 'channels',
      a: 'life',
      p: 'persona',
      i: 'interact',
      q: 'onboarding',
      u: 'usage',
      d: 'ops',
    };

    document.addEventListener('keydown', (ev) => {
      const key = String(ev.key || '');
      const low = key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && low === 'k') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (cmdkOpen) closeCmdk(); else openCmdk();
        return;
      }
      if (key === 'Escape') {
        if (cmdkOpen) { ev.preventDefault(); ev.stopImmediatePropagation(); closeCmdk(); return; }
        if (root.dataset.companionOpen === '1' && (window.innerWidth || 1440) < 1180) {
          ev.preventDefault();
          setCompanionDrawerOpen(false);
          return;
        }
        if (chordActive) { hideChordHud(); return; }
      }

      const tag = document.activeElement?.tagName;
      const isEditing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
      if (isEditing || ev.ctrlKey || ev.metaKey || ev.altKey || cmdkOpen) return;

      if (chordActive) {
        const dest = CHORD_ROUTES[low];
        hideChordHud();
        if (dest) {
          ev.preventDefault();
          globalScope.setConsolePage?.(dest, { focus: true });
        }
        return;
      }

      if (low === 'g') {
        chordActive = true;
        showChordHud();
        chordTimer = setTimeout(hideChordHud, 1600);
      } else if (key === '[') {
        ev.preventDefault();
        toggleSidebarCollapsed();
      } else if (key === ']') {
        ev.preventDefault();
        toggleCompanionDrawer();
      } else if (low === 't') {
        ev.preventDefault();
        toggleLinearTheme();
      }
    }, true);

    const __pub = {
      setLinearTheme,
      toggleLinearTheme,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      setCompanionDrawerOpen,
      toggleCompanionDrawer,
      openLinearCmdk: openCmdk,
      closeLinearCmdk: closeCmdk,
      syncLinearNavIndicator: syncNavIndicator,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'shell/linear-motion');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/linear-motion', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
