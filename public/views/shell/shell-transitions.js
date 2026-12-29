(function initView_shell_transitions(globalScope) {
  const __run = function (AYL) {
// ── 全局界面卡片交错缓出级联弹出引擎（Staggered Card Cascade Engine）──────────────
const __staggerTimers = new WeakMap();
const isStreamlinedMotionTheme = () => {
  const v = document.documentElement.dataset.themeVariant;
  return typeof v === 'string' && v.startsWith('google-');
};

var PRIMARY_NAV_ORDER_FALLBACK = [
  'overview', 'live', 'memory',
  'life', 'persona', 'social-v2', 'channels', 'interact',
  'usage', 'ops',
];
var __lgPageStageGhosts = __lgPageStageGhosts || new WeakMap();

function resolvePrimaryNavDirection(prevPage, nextPage) {
  let order = [];
  const mainNavRoot = document.getElementById('mainNav');
  const hiddenNavRoot = document.getElementById('navHiddenPluginsList');
  const navBtns = [
    ...(mainNavRoot && typeof mainNavRoot.querySelectorAll === 'function' ? mainNavRoot.querySelectorAll('[data-view]') : []),
    ...(hiddenNavRoot && typeof hiddenNavRoot.querySelectorAll === 'function' ? hiddenNavRoot.querySelectorAll('[data-view]') : []),
  ];
  if (navBtns.length) {
    order = Array.from(navBtns)
      .filter((b) => b && b.style?.display !== 'none' && !b.hidden)
      .map((b) => b.dataset?.view)
      .filter(Boolean);
  }
  if (!order.length) order = PRIMARY_NAV_ORDER_FALLBACK;
  const prevIdx = order.indexOf(prevPage);
  const nextIdx = order.indexOf(nextPage);
  if (prevIdx < 0 || nextIdx < 0 || prevIdx === nextIdx) {
    return { dirY: 1, span: 1, changed: Boolean(prevPage && nextPage && prevPage !== nextPage) };
  }
  return {
    dirY: nextIdx > prevIdx ? 1 : -1,
    span: Math.max(1, Math.abs(nextIdx - prevIdx)),
    changed: true,
  };
}
window.resolvePrimaryNavDirection = resolvePrimaryNavDirection;

function spawnOutgoingPageGhosts() {
  // Linear Precision 120fps mode: zero DOM subtree cloning on route changes
}

function staggerRevealCards(nodeList, { baseDelay = 0, stepMs = 26, maxDelay = 160, sortVisual = true, shiftY = null } = {}) {
  if (__reducedMotionQuery && __reducedMotionQuery.matches) return;
  if (!nodeList) return;
  const hasNativeCssAnim = typeof window !== 'undefined' && typeof window.AnimationEvent === 'function';
  stepMs = Math.min(stepMs, 36);
  maxDelay = Math.min(maxDelay, hasNativeCssAnim ? 185 : 110);
  baseDelay = Math.min(baseDelay, 80);
  let items = Array.from(nodeList).filter((el) => el && !el.hidden && !el.classList?.contains('persona-tab-hidden') && el.offsetParent !== null);
  if (!items.length) return;

  if (sortVisual && items.length > 1) {
    const measured = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { el, row: Math.round(r.top / 24), left: r.left };
    });
    measured.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.left - b.left));
    items = measured.map((m) => m.el);
  }

  const interruptedSnaps = new Map();
  let hadActiveAnim = false;
  for (const el of items) {
    const prevTimer = __staggerTimers.get(el);
    if (prevTimer) clearTimeout(prevTimer);
    const wasRunning = el.classList.contains('is-stagger-pop') || Boolean(el.__appleSmoothWaapi);
    if (wasRunning && hasNativeCssAnim && typeof window.getComputedStyle === 'function' && typeof el.animate === 'function') {
      try {
        const cs = window.getComputedStyle(el);
        const tf = cs.transform;
        const op = parseFloat(cs.opacity);
        if (tf && tf !== 'none') {
          interruptedSnaps.set(el, {
            transform: tf,
            opacity: Number.isFinite(op) ? Math.max(0.18, Math.min(1, op)) : 0.85,
          });
        }
      } catch {}
    }
    if (el.__appleSmoothWaapi) {
      try { el.__appleSmoothWaapi.cancel(); } catch {}
      el.__appleSmoothWaapi = null;
    }
    if (el.classList.contains('is-stagger-pop')) {
      hadActiveAnim = true;
      el.classList.remove('is-stagger-pop');
    }
    el.style.removeProperty('--stagger-delay');
    el.style.removeProperty('--lg-page-shift-y');
  }
  // 仅当打断正在播出的级联动画且无 WAAPI 连续接管时才按需局部重排
  if (hadActiveAnim && interruptedSnaps.size === 0) {
    void document.body.offsetWidth;
  }

  const hasCustomY = Number.isFinite(shiftY);
  items.forEach((el, idx) => {
    const delay = Math.min(maxDelay, baseDelay + idx * stepMs);
    const snap = interruptedSnaps.get(el);
    if (snap && typeof el.animate === 'function') {
      if (hasCustomY) el.style.setProperty('--lg-page-shift-y', `${Math.round(shiftY)}px`);
      const waapi = el.animate(
        [
          { opacity: snap.opacity, transform: snap.transform },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );
      el.__appleSmoothWaapi = waapi;
      const clearWaapi = () => {
        if (el.__appleSmoothWaapi === waapi) {
          try { waapi.cancel(); } catch {}
          el.__appleSmoothWaapi = null;
        }
        el.style.removeProperty('--lg-page-shift-y');
      };
      waapi.onfinish = clearWaapi;
      waapi.oncancel = clearWaapi;
      return;
    }

    el.style.setProperty('--stagger-delay', `${delay}ms`);
    if (hasCustomY) el.style.setProperty('--lg-page-shift-y', `${Math.round(shiftY)}px`);
    el.classList.add('is-stagger-pop');

    const onAnimEnd = (ev) => {
      if (ev && ev.target !== el) return;
      cleanup();
    };
    const cleanup = () => {
      const t = __staggerTimers.get(el);
      if (t) {
        clearTimeout(t);
        __staggerTimers.delete(el);
      }
      el.removeEventListener?.('animationend', onAnimEnd);
      el.classList.remove('is-stagger-pop');
      el.style.removeProperty('--stagger-delay');
      el.style.removeProperty('--lg-page-shift-y');
    };
    el.addEventListener('animationend', onAnimEnd);
    const fallbackMs = hasNativeCssAnim ? (delay + 390) : Math.min(285, delay + 205);
    __staggerTimers.set(el, setTimeout(cleanup, fallbackMs));
  });
}
window.staggerRevealCards = staggerRevealCards;

var __dockPopTimer = 0;
function collectPageInnerCascadeItems(page, visibleSections) {
  if (!Array.isArray(visibleSections) || !visibleSections.length) return [];
  const collected = [];
  const seen = new Set(visibleSections);
  const pushValid = (el, cap = 10) => {
    if (!el || seen.has(el) || collected.length >= cap) return;
    if (el.hidden || el.offsetParent === null) return;
    if (el.classList?.contains('has-lg-thumb') || el.classList?.contains('ms-effort-track') || el.classList?.contains('lg-bottom-dock')) return;
    seen.add(el);
    collected.push(el);
  };

  if (page === 'overview') {
    document.querySelectorAll('#section-observability:not([hidden]) .ov-live-item').forEach((el) => pushValid(el, 12));
    document.querySelectorAll('#section-engine:not([hidden]) #msModelGrid > .ms-model-card, #section-engine:not([hidden]) .ms-scope-sidebar').forEach((el) => pushValid(el, 12));
    return collected;
  }

  const PRIMARY_INNER_SEL = [
    '.metrics:not([hidden]) > .metric',
    '.usage-ab-card',
    '#usageChartWrap',
    '.v2-preset-card',
    '#v2ReplySpeedBar',
    '.wake-monitor-item',
    '.sc-asr-card',
    '.sc-sliders-card',
    '.sc-rhythm-card',
    '.v2-feat',
    '.v2-tool-group',
    '.persona-item',
    '#petMasterBar',
    '.lg-pet-hero-card',
    '.official-pack-card',
    '.mem-topbar',
    '#memPanelStarmap',
    '.mem-sidebar-pane',
    '.mem-detail-pane',
    '.mem-sub-section',
    '.ob-status-card',
    '.ob-preset-card',
    '.bili-account-card',
    '.market-toolbar',
    '.market-card',
    '.market-dev-card',
    '.ext-subpanel',
    '.ext-guide-card',
  ].join(', ');

  for (const sec of visibleSections) {
    if (!sec || typeof sec.querySelectorAll !== 'function') continue;
    const beforeCount = collected.length;
    sec.querySelectorAll(PRIMARY_INNER_SEL).forEach((el) => pushValid(el, 10));
    if (collected.length === beforeCount) {
      sec.querySelectorAll(':scope > .setting-list, :scope > .bili-switch-grid, :scope > .lg-inset-group, :scope > details.settings-group, :scope > .tool-log-table, #liveToolbar, #liveSplitLayout > *').forEach((el) => pushValid(el, 8));
    }
    if (collected.length >= 10) break;
  }
  return collected;
}

function triggerPageCardCascade() {
  // Linear Precision 120fps mode: zero forced offsetWidth reflows; single composite reveal runs in linear-motion.js
}
window.triggerPageCardCascade = triggerPageCardCascade;

// ── 二级菜单核心控制器：纯 CSS transition 双向可打断 <details> 抽屉平滑开合 + 二级子面板联动缓出 ──
const __detailsState = new WeakMap();
const __subPanelTimers = new WeakMap();

function animateSubPanel(el) {
  if (!el || el.hidden || (__reducedMotionQuery && __reducedMotionQuery.matches)) return;
  const prev = __subPanelTimers.get(el);
  if (prev) clearTimeout(prev);
  el.classList.remove('is-subpanel-pop');
  void el.offsetWidth;
  el.classList.add('is-subpanel-pop');
  const onDoneAnimEnd = (ev) => {
    if (ev && ev.target !== el) return;
    done();
  };
  const done = () => {
    const t = __subPanelTimers.get(el);
    if (t) {
      clearTimeout(t);
      __subPanelTimers.delete(el);
    }
    el.removeEventListener?.('animationend', onDoneAnimEnd);
    el.classList.remove('is-subpanel-pop');
  };
  el.addEventListener('animationend', onDoneAnimEnd);
  __subPanelTimers.set(el, setTimeout(done, 360));
}
window.animateSubPanel = animateSubPanel;

// ── Apple iOS 26 / Emil Kowalski 液态玻璃二级分段空间同向衔接引擎 ──────────────
// 1) 空间矢量同频 (Spatial Vector Coupling)：面板滑入/滑出方向与上方液态水滴滑块移动方向严格一致，跨多档时位移按跨度自适应；
// 2) 双面板交叠溶解 (Outgoing Ghost Cross-Dissolve)：真实 DOM 同步切换 hidden（零逻辑竞态），离场残影以 0.32,0.72,0,1 曲线反向微移消融；
// 3) 液态焦平面凝结 (Optical Focal Condensation)：入场内容由 2.5px 光学微焦模糊在 170ms 内凝结对焦（避开 backdrop-filter 根节点以防闪烁）；
// 4) 外层玻璃卡高度弹性包络 (Liquid Platter Height Morph)：同卡内切换子标签时平滑过渡卡片外框高度，消除底部硬跳变。
var __lgSubTabStageGhosts = __lgSubTabStageGhosts || new WeakMap();
var __lgSubTabEnterTimers = __lgSubTabEnterTimers || new WeakMap();
var __lgHostMorphState = __lgHostMorphState || new WeakMap();
var __lgActivePopExits = __lgActivePopExits || new Map();
var __lgDragTugState = { els: [], track: null, active: false, tugPx: 0, writtenTugPx: 0, reboundTimers: new WeakMap() };
var __lgHandedOffTugPx = 0;

function finalizeSubTabPopExit(el) {
  const rec = __lgActivePopExits.get(el);
  if (!rec) return;
  __lgActivePopExits.delete(el);
  if (rec.timer) clearTimeout(rec.timer);
  el.classList?.remove('lg-tab-pop-exit');
  if (rec.prevInert !== undefined) {
    try { el.inert = rec.prevInert; } catch {}
  }
  if (el.style) {
    el.style.left = '';
    el.style.top = '';
    el.style.width = '';
    el.style.maxHeight = '';
    el.style.removeProperty?.('--lg-pop-display');
    el.style.removeProperty?.('--lg-tab-exit-start');
    el.style.removeProperty?.('--lg-tab-exit-glide');
  }
  if (rec.stage) {
    let stageStillUsed = false;
    __lgActivePopExits.forEach((other) => {
      if (other.stage === rec.stage) stageStillUsed = true;
    });
    if (!stageStillUsed) {
      if (rec.addedRel) rec.stage.classList?.remove('lg-tab-stage-rel');
      rec.stage.classList?.remove('lg-tab-stage-clip');
    }
  }
}

function flushActiveSubTabExits() {
  if (!__lgActivePopExits.size) return;
  for (const el of [...__lgActivePopExits.keys()]) {
    finalizeSubTabPopExit(el);
  }
}
window.flushActiveSubTabExits = flushActiveSubTabExits;

function resolveTabDirection(orderOrTrack, prevKey, nextKey, dataProp = '') {
  let keys = [];
  if (Array.isArray(orderOrTrack)) {
    keys = orderOrTrack;
  } else if (orderOrTrack && typeof orderOrTrack.querySelectorAll === 'function' && dataProp) {
    keys = Array.from(orderOrTrack.querySelectorAll('button,[role="tab"]'))
      .map((b) => b?.dataset?.[dataProp])
      .filter(Boolean);
  }
  const prevIdx = keys.indexOf(prevKey);
  const nextIdx = keys.indexOf(nextKey);
  if (prevIdx < 0 || nextIdx < 0 || prevIdx === nextIdx) {
    return { dir: 1, span: 1, changed: prevKey !== nextKey };
  }
  return {
    dir: nextIdx > prevIdx ? 1 : -1,
    span: Math.max(1, Math.abs(nextIdx - prevIdx)),
    changed: true,
  };
}
window.resolveTabDirection = resolveTabDirection;

function isSubTabElVisible(el) {
  return Boolean(
    el
    && !el.hidden
    && !el.classList?.contains('lg-tab-pop-exit')
    && !el.classList?.contains('persona-tab-hidden')
    && (!el.classList?.contains('slang-panel') || el.classList.contains('active'))
  );
}

function resolveActivePanelsForSubTabTrack(track) {
  if (!track) return [];
  const id = track.id || '';
  if (id === 'personaMainTabs') {
    return Array.from(document.querySelectorAll('[data-persona-panel]')).filter(isSubTabElVisible);
  }
  if (id === 'memMainTabs') {
    const v3Panels = Array.from(document.querySelectorAll('#section-memory-v3-center .mv3-panel')).filter(isSubTabElVisible);
    if (v3Panels.length) return v3Panels;
    return Array.from(document.querySelectorAll('#section-sqlite-memory .mem-panel')).filter(isSubTabElVisible);
  }
  if (id === 'v2MainTabs') {
    const inner = Array.from(document.querySelectorAll('#section-social-v2 [data-v2-panel]')).filter(isSubTabElVisible);
    for (const extId of [
      'sessionsJumpNav',
      'section-whitelist-hub',
      'section-sessions',
      'section-sessions-v2-tools',
      'wlSaveBar',
      'section-v2-factcheck',
      'section-v2-qzone',
      'section-v2-trpg',
      'section-slang',
    ]) {
      const el = document.getElementById(extId);
      if (isSubTabElVisible(el)) inner.push(el);
    }
    return inner;
  }
  if (id === 'slangMainTabs') {
    return Array.from(document.querySelectorAll('#section-slang .slang-panel')).filter(isSubTabElVisible);
  }
  if (id === 'v2OpTabs') {
    return Array.from(document.querySelectorAll('#v2OwnerProactivePage [data-op-panel]')).filter(isSubTabElVisible);
  }
  if (id === 'marketMainTabs') {
    return Array.from(document.querySelectorAll('#marketBody [data-market-panel]')).filter(isSubTabElVisible);
  }
  if (track.classList?.contains('page-jump-nav')) {
    const page = track.dataset?.page || '';
    if (page) {
      return Array.from(document.querySelectorAll(`section.card[data-page="${page}"]`)).filter(isSubTabElVisible);
    }
  }
  return [];
}

function applySubTabDragTug(track, dragDeltaPx = 0, active = false, willSwitch = false) {
  const reduced = Boolean((__reducedMotionQuery && __reducedMotionQuery.matches) || document.documentElement?.classList?.contains('spring-reduced-motion'));
  if (reduced) return;
  if (active) {
    if (!__lgDragTugState.active || __lgDragTugState.track !== track) {
      // v3.5.0-beta.40: 单次手势仅在起拖首帧解析面板，并跳过 >260 节点的超重巨型表格/60卡片墙层提升，消除首帧大纹理上传卡顿
      const candidates = resolveActivePanelsForSubTabTrack(track).filter((el) => {
        if (!el) return false;
        if (typeof el.querySelectorAll === 'function' && el.querySelectorAll('*').length > 260) return false;
        return true;
      });
      __lgDragTugState.els = candidates;
      __lgDragTugState.track = track;
      __lgDragTugState.active = true;
      __lgDragTugState.writtenTugPx = NaN;
      for (const el of candidates) {
        const rt = __lgDragTugState.reboundTimers.get(el);
        if (rt) { clearTimeout(rt); __lgDragTugState.reboundTimers.delete(el); }
        el.classList?.remove('is-lg-drag-rebound');
        el.classList?.add('is-lg-drag-tug');
      }
    }
    if (!__lgDragTugState.els.length) return;
    const sgn = dragDeltaPx >= 0 ? 1 : -1;
    const tugPx = -sgn * 22 * (1 - Math.exp(-Math.abs(dragDeltaPx) / 92));
    __lgDragTugState.tugPx = tugPx;
    if (!Number.isFinite(__lgDragTugState.writtenTugPx) || Math.abs(tugPx - __lgDragTugState.writtenTugPx) >= 0.15) {
      __lgDragTugState.writtenTugPx = tugPx;
      const val = `${tugPx.toFixed(2)}px`;
      for (const el of __lgDragTugState.els) {
        el.style?.setProperty('--lg-drag-tug-x', val);
      }
    }
    return;
  }
  const prevEls = __lgDragTugState.els;
  const lastTug = __lgDragTugState.tugPx || 0;
  __lgDragTugState.els = [];
  __lgDragTugState.track = null;
  __lgDragTugState.active = false;
  __lgDragTugState.tugPx = 0;
  __lgDragTugState.writtenTugPx = 0;
  if (!prevEls.length) return;
  if (willSwitch) {
    __lgHandedOffTugPx = lastTug;
    for (const el of prevEls) {
      el.classList?.remove('is-lg-drag-tug', 'is-lg-drag-rebound');
      el.style?.removeProperty('--lg-drag-tug-x');
    }
  } else {
    for (const el of prevEls) {
      el.classList?.remove('is-lg-drag-tug');
      el.classList?.add('is-lg-drag-rebound');
      el.style?.setProperty('--lg-drag-tug-x', '0px');
      const t = setTimeout(() => {
        el.classList?.remove('is-lg-drag-rebound');
        el.style?.removeProperty('--lg-drag-tug-x');
        __lgDragTugState.reboundTimers.delete(el);
      }, 300);
      __lgDragTugState.reboundTimers.set(el, t);
    }
  }
}
window.applySubTabDragTug = applySubTabDragTug;

let __lnLastSubTabAt = 0;
function transitionSubTabPanels({ nextEls = [], dir = 1, animate = true, applyVisibility } = {}) {
  if (typeof applyVisibility !== 'function') return;
  __lgHandedOffTugPx = 0;
  flushActiveSubTabExits();
  applyVisibility();
  const reduced = Boolean((__reducedMotionQuery && __reducedMotionQuery.matches) || document.documentElement?.classList?.contains('spring-reduced-motion'));
  if (!animate || reduced) return;
  const resolvedNext = (typeof nextEls === 'function' ? nextEls() : nextEls) || [];
  const liveNext = Array.from(resolvedNext).filter((el) => isSubTabElVisible(el));
  if (!liveNext.length) return;

  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const isRapid = (nowMs - __lnLastSubTabAt) < 140;
  __lnLastSubTabAt = nowMs;
  const dx = isRapid ? 0 : (dir < 0 ? -9 : 9);

  // Synchronous Frame-0 WAAPI on revealed sub-panels: ZERO 1-frame backwards flash!
  for (const el of liveNext) {
    if (el.__lnSubTabAnim) {
      try { el.__lnSubTabAnim.cancel(); } catch {}
      el.__lnSubTabAnim = null;
    }
    if (typeof el.animate === 'function') {
      const anim = el.animate(
        [
          { opacity: isRapid ? 0.85 : 0.68, transform: dx ? `translate3d(${dx}px, 0, 0)` : 'translate3d(0, 0, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: isRapid ? 110 : 175,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      );
      el.__lnSubTabAnim = anim;
      const clearRef = () => { if (el.__lnSubTabAnim === anim) el.__lnSubTabAnim = null; };
      anim.onfinish = clearRef;
      anim.oncancel = clearRef;
    }
  }
}
window.transitionSubTabPanels = transitionSubTabPanels;

function resolveDetailsBodyContainer(det) {
  let content = det.querySelector?.(':scope > .settings-content, :scope > .live-block-thinking-body, :scope > .live-tool-detail, :scope > .lg-details-body');
  if (content) return content;
  const kids = Array.from(det.children || []).filter((c) => c.tagName !== 'SUMMARY');
  if (kids.length === 1 && kids[0].tagName === 'DIV') return kids[0];
  if (kids.length > 0 && typeof document.createElement === 'function') {
    const wrap = document.createElement('div');
    wrap.className = 'lg-details-body';
    kids.forEach((k) => wrap.appendChild(k));
    det.appendChild(wrap);
    return wrap;
  }
  return null;
}

document.addEventListener('click', (ev) => {
  if ((__reducedMotionQuery && __reducedMotionQuery.matches) || document.documentElement?.classList?.contains('spring-reduced-motion')) return;
  const summary = ev.target && ev.target.closest ? ev.target.closest('details > summary') : null;
  if (!summary) return;
  const det = summary.parentElement;
  if (!det || det.tagName !== 'DETAILS') return;
  const content = resolveDetailsBodyContainer(det);
  if (!content) return;

  ev.preventDefault();
  const prev = __detailsState.get(det);
  const wasInFlight = Boolean(prev && prev.timer);
  if (prev && prev.timer) clearTimeout(prev.timer);

  const isClosing = det.open && !det.classList.contains('is-closing');
  const clearInline = () => {
    content.style.transition = '';
    content.style.height = '';
    content.style.opacity = '';
    content.style.transform = '';
    content.style.overflow = '';
    det.classList.remove('is-drawer-opening');
  };

  let liveOpacity = '';
  let liveTransform = '';
  if (wasInFlight && typeof window.getComputedStyle === 'function') {
    const cs = window.getComputedStyle(content);
    liveOpacity = cs && cs.opacity ? String(cs.opacity) : '';
    liveTransform = cs && cs.transform && cs.transform !== 'none' ? String(cs.transform) : '';
  }

  const fastMotion = isStreamlinedMotionTheme();
  if (isClosing) {
    const startH = content.offsetHeight;
    det.classList.remove('is-drawer-opening');
    det.classList.add('is-closing');
    content.style.overflow = 'hidden';
    content.style.transition = 'none';
    content.style.height = `${startH}px`;
    content.style.opacity = liveOpacity || '1';
    content.style.transform = liveTransform || 'translate3d(0, 0, 0)';
    void content.offsetHeight;
    const dur = fastMotion ? 115 : 170;
    content.style.transition = fastMotion
      ? `height ${dur}ms cubic-bezier(0.2, 0, 0, 1), opacity ${dur}ms ease`
      : 'height 0.17s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.15s ease, transform 0.17s cubic-bezier(0.32, 0.72, 0, 1)';
    content.style.height = '0px';
    content.style.opacity = '0';
    if (!fastMotion) content.style.transform = 'translate3d(0, -5px, 0)';

    const timer = setTimeout(() => {
      det.open = false;
      det.classList.remove('is-closing');
      clearInline();
      __detailsState.delete(det);
    }, dur + 14);
    __detailsState.set(det, { timer });
  } else {
    const curH = det.open ? content.offsetHeight : 0;
    det.classList.remove('is-closing');
    det.classList.add('is-drawer-opening');
    det.open = true;
    content.style.transition = 'none';
    content.style.height = 'auto';
    const endH = content.scrollHeight;
    content.style.overflow = 'hidden';
    content.style.height = `${curH}px`;
    content.style.opacity = liveOpacity || (curH > 0 ? '0.78' : '0');
    if (!fastMotion) {
      content.style.transform = liveTransform || (curH > 0 ? 'translate3d(0, -2px, 0)' : 'translate3d(0, -6px, 0)');
    }
    void content.offsetHeight;
    const dur = fastMotion ? 130 : 230;
    content.style.transition = fastMotion
      ? `height ${dur}ms cubic-bezier(0.2, 0, 0, 1), opacity ${dur}ms ease`
      : 'height 0.23s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.19s ease, transform 0.23s cubic-bezier(0.22, 1, 0.36, 1)';
    content.style.height = `${endH}px`;
    content.style.opacity = '1';
    content.style.transform = 'translate3d(0, 0, 0)';

    const timer = setTimeout(() => {
      clearInline();
      __detailsState.delete(det);
    }, dur + 16);
    __detailsState.set(det, { timer });

    if (!fastMotion && !wasInFlight) {
      const innerCards = det.querySelectorAll('.v2-tool-item');
      if (innerCards.length > 0) {
        staggerRevealCards(Array.from(innerCards).slice(0, 32), { baseDelay: 8, stepMs: 14, maxDelay: 84, sortVisual: true });
      } else if (det.classList.contains('settings-group')) {
        const rows = det.querySelectorAll(':scope > .settings-content > .row, :scope > .settings-content > pre, :scope > .settings-content > .tool-log-table');
        staggerRevealCards(Array.from(rows).slice(0, 14), { baseDelay: 8, stepMs: 16, maxDelay: 84, sortVisual: false });
      }
    }
  }
});

  const __pub = { resolvePrimaryNavDirection, staggerRevealCards, triggerPageCardCascade, animateSubPanel, flushActiveSubTabExits, resolveTabDirection, applySubTabDragTug, transitionSubTabPanels };

  if (AYL) {
    AYL.exportGlobal(__pub, 'shell/transitions');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/transitions', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
