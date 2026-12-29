/**
 * Studio Daylight v2.1 微交互与 AI 光效引擎 (public/views/studio-motion.js)
 *
 * 零外部依赖 · 原生 DOM/Canvas/CSS 驱动：
 * - beUI Pro 弹簧滑行下划线（所有 Sub-Tab / Jump-Nav 自动同步，首次零飞入）
 * - Libraries.dev Thinking Orbs（单 rAF 共享循环，后台自动休眠）
 * - Libraries.dev Voice Glow（自动联动网易云播放态与 TTS 试听音频）
 * - Libraries.dev Border Beam（右下动态小结卡 + 活跃思考态实时围观舞台）
 * - Bencho 轻陶瓷鼠标微光（单委托 rAF 节流）
 * - 轻量内联自动保存提示（兼容 router.js / social-v2-addons.js 的 showAutoSaveWhisper）
 */
(function initView_studio_motion(globalScope) {
  'use strict';

  const __run = function (AYL) {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return {};
    }

    const REDUCED_MOTION = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );

    const SUBTAB_SELECTOR = [
      '.ts-subtabs:not(.ts-sub-pills)',
      '#ovMainTabs',
      '#lifeMainTabs',
      '#channelsMainTabs',
      '#interactMainTabs',
      '#opsMainTabs',
      '#memMainTabs',
      '#personaMainTabs',
      '#v2MainTabs',
      '#slangMainTabs',
      '#gamesMainTabs',
      '#marketMainTabs',
      '.v2-main-tabs:not(.ts-sub-pills)',
    ].join(',');

    const ACTIVE_TAB_SELECTOR = ':scope > :is(button, a):is(.is-active, .active, [aria-selected="true"])';
    const SHEEN_TARGET_SELECTOR = '.ts-kpi-card, .ts-workload-card, .ts-ring-card, .ts-chart-card, .ts-bento-card.is-interactive, .ts-model-tile, .ms-model-card';

    // ── 1. Visibility Pause Guard ───────────────────────────────────────────
    function syncVisibilityClass() {
      if (document.body) {
        document.body.classList.toggle('is-page-hidden', Boolean(document.hidden));
      }
    }
    syncVisibilityClass();
    document.addEventListener('visibilitychange', syncVisibilityClass);

    // ── 2. beUI Pro Gliding Underline Ink Bar ───────────────────────────────
    const observedBars = new WeakSet();

    function syncBarInk(bar, animate) {
      if (!bar || !bar.isConnected) return;
      const rect = bar.getBoundingClientRect ? bar.getBoundingClientRect() : null;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      if (!bar.classList.contains('ts-has-ink-bar')) {
        bar.classList.add('ts-has-ink-bar');
      }
      let ink = bar.querySelector(':scope > .ts-subtabs-ink');
      if (!ink) {
        ink = document.createElement('span');
        ink.className = 'ts-subtabs-ink';
        ink.setAttribute('aria-hidden', 'true');
        bar.appendChild(ink);
      }

      let active = null;
      try {
        active = bar.querySelector(ACTIVE_TAB_SELECTOR);
      } catch {
        active = bar.querySelector('.is-active, .active, [aria-selected="true"]');
      }
      if (!active || active.hidden || active.offsetWidth <= 0) {
        if (ink.style.width !== '0px') ink.style.width = '0px';
        return;
      }

      const canAnimate = Boolean(animate && !REDUCED_MOTION && bar.__tsInkReady);
      if (ink.classList.contains('is-animated') !== canAnimate) {
        ink.classList.toggle('is-animated', canAnimate);
      }
      // Pure GPU transform (translate3d + scaleX) eliminates width layout reflow on every tab switch!
      if (ink.style.width !== '1px') ink.style.width = '1px';
      const nextTf = `translate3d(${active.offsetLeft}px, 0, 0) scaleX(${active.offsetWidth})`;
      if (ink.style.transform !== nextTf) ink.style.transform = nextTf;
      bar.__tsInkReady = true;
    }

    function bindSubtabBar(bar) {
      if (!bar || observedBars.has(bar)) return;
      observedBars.add(bar);
      syncBarInk(bar, false);

      if (typeof MutationObserver === 'function') {
        let rafPending = 0;
        const mo = new MutationObserver((mutations) => {
          let relevant = false;
          for (let i = 0; i < mutations.length; i += 1) {
            const target = mutations[i].target;
            if (!target || target === bar) continue;
            if (target.classList && (target.classList.contains('ts-subtabs-ink') || target.classList.contains('lg-seg-thumb'))) {
              continue;
            }
            if (target.tagName === 'BUTTON' || target.tagName === 'A') {
              relevant = true;
              break;
            }
          }
          if (!relevant || rafPending) return;
          rafPending = requestAnimationFrame(() => {
            rafPending = 0;
            syncBarInk(bar, true);
          });
        });
        mo.observe(bar, {
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'aria-selected'],
        });
      }
    }

    function syncStudioSubtabInks(opts) {
      const animate = Boolean(opts && opts.animate);
      document.querySelectorAll(SUBTAB_SELECTOR).forEach((bar) => {
        if (!observedBars.has(bar)) bindSubtabBar(bar);
        else syncBarInk(bar, animate);
      });
    }

    // ── 3. Libraries.dev 2D Canvas Thinking Orbs ────────────────────────────
    const orbCanvases = new Set();
    let orbRafId = 0;

    function scanThinkingOrbs() {
      document.querySelectorAll('canvas.ts-thinking-orb').forEach((c) => {
        orbCanvases.add(c);
      });
      if (!orbRafId && orbCanvases.size > 0 && typeof requestAnimationFrame === 'function') {
        orbRafId = requestAnimationFrame(renderOrbFrame);
      }
    }

    function drawSingleOrb(canvas, t) {
      if (!canvas.isConnected) {
        orbCanvases.delete(canvas);
        return;
      }
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (!ctx) return;
      const mode = canvas.dataset.orbMode || 'breathing';
      const color = canvas.dataset.orbColor || '#10B981';
      const w = canvas.width || 32;
      const h = canvas.height || 32;
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      const count = mode === 'thinking' ? 10 : mode === 'weaving' ? 9 : 7;
      const baseR = w * 0.27;
      for (let i = 0; i < count; i += 1) {
        const frac = (i / count) * Math.PI * 2;
        const speed = mode === 'thinking' ? 1.55 : mode === 'weaving' ? -1.05 : mode === 'idle' ? 0.25 : 0.72;
        const angle = frac + (REDUCED_MOTION ? 0 : t * speed);
        let r = baseR;
        if (!REDUCED_MOTION) {
          if (mode === 'breathing') r = baseR * (0.78 + 0.24 * Math.sin(t * 1.4 + i * 0.45));
          else if (mode === 'thinking') r = baseR * (0.70 + 0.32 * Math.sin(t * 2.5 + frac * 2));
          else if (mode === 'weaving') r = baseR * (0.66 + 0.36 * Math.cos(t * 1.9 + frac * 3));
          else r = baseR * 0.82;
        }
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        const dotR = (w / 32) * (1.75 + (REDUCED_MOTION ? 0.3 : 0.75 * Math.sin(t * 2.1 + frac)));
        ctx.globalAlpha = REDUCED_MOTION ? 0.8 : (0.36 + 0.64 * ((Math.sin(t * 2.2 + frac) + 1) / 2));
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.2, dotR), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    let lastOrbDrawTs = 0;
    let orbIdleTimer = 0;
    function scheduleNextOrbFrame(anyThinking) {
      if (REDUCED_MOTION || orbCanvases.size === 0 || orbRafId || orbIdleTimer) return;
      if (document.hidden) return;
      const delayMs = anyThinking ? 32 : 52;
      orbIdleTimer = setTimeout(() => {
        orbIdleTimer = 0;
        if (!document.hidden && !orbRafId && orbCanvases.size > 0) {
          orbRafId = requestAnimationFrame(renderOrbFrame);
        }
      }, delayMs);
    }
    function renderOrbFrame(ts) {
      orbRafId = 0;
      if (orbCanvases.size === 0) return;
      let anyThinking = false;
      if (!document.hidden) {
        const visibleOrbs = [];
        orbCanvases.forEach((c) => {
          if (!c.isConnected) {
            orbCanvases.delete(c);
            return;
          }
          if (c.offsetParent === null) return;
          visibleOrbs.push(c);
          if (c.dataset.orbMode === 'thinking' || c.dataset.orbMode === 'weaving') anyThinking = true;
        });
        const minInterval = anyThinking ? 28 : 48;
        if (visibleOrbs.length > 0 && (!lastOrbDrawTs || (ts - lastOrbDrawTs) >= minInterval)) {
          lastOrbDrawTs = ts;
          const t = ts * 0.0022;
          for (let i = 0; i < visibleOrbs.length; i += 1) {
            drawSingleOrb(visibleOrbs[i], t);
          }
        }
      }
      scheduleNextOrbFrame(anyThinking);
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && orbCanvases.size > 0) scheduleNextOrbFrame(false);
    });

    function mountStatusBadgeOrb() {
      const badge = document.getElementById('statusText');
      if (!badge || badge.querySelector('.ts-thinking-orb')) return;
      const orb = document.createElement('canvas');
      orb.className = 'ts-thinking-orb';
      orb.width = 32;
      orb.height = 32;
      orb.dataset.orbMode = 'breathing';
      orb.dataset.orbColor = '#94A3B8';
      orb.setAttribute('aria-hidden', 'true');
      badge.classList.add('has-orb');
      badge.prepend(orb);
      scanThinkingOrbs();

      let badgeSyncing = false;
      let badgeRaf = 0;
      const syncBadgeOrbState = () => {
        if (badgeSyncing) return;
        badgeSyncing = true;
        try {
          if (!badge.classList.contains('has-orb')) {
            badge.classList.add('has-orb');
          }
          if (!orb.isConnected) {
            badge.prepend(orb);
            scanThinkingOrbs();
          }
          if (badge.classList.contains('online')) {
            if (orb.dataset.orbColor !== '#10B981') orb.dataset.orbColor = '#10B981';
            if (orb.dataset.orbMode === 'idle') orb.dataset.orbMode = 'breathing';
          } else if (badge.classList.contains('offline')) {
            if (orb.dataset.orbColor !== '#EF4444') orb.dataset.orbColor = '#EF4444';
            if (orb.dataset.orbMode !== 'idle') orb.dataset.orbMode = 'idle';
          } else {
            if (orb.dataset.orbColor !== '#94A3B8') orb.dataset.orbColor = '#94A3B8';
            if (orb.dataset.orbMode !== 'breathing') orb.dataset.orbMode = 'breathing';
          }
        } finally {
          badgeSyncing = false;
        }
      };
      syncBadgeOrbState();

      if (typeof MutationObserver === 'function') {
        const mo = new MutationObserver(() => {
          if (badgeSyncing || badgeRaf) return;
          badgeRaf = requestAnimationFrame(() => {
            badgeRaf = 0;
            syncBadgeOrbState();
          });
        });
        mo.observe(badge, { attributes: true, attributeFilter: ['class'], childList: true });
      }
    }

    function updateLiveStatusVisuals(status) {
      const activeTurns = Number(status?.agy?.activeTurns) || 0;
      const liveSection = document.getElementById('section-live');
      if (liveSection) {
        liveSection.classList.toggle('ts-border-beam', activeTurns > 0);
      }
      const badgeOrb = document.querySelector('#statusText .ts-thinking-orb');
      if (badgeOrb) {
        if (activeTurns > 0) {
          badgeOrb.dataset.orbMode = 'thinking';
          badgeOrb.dataset.orbColor = '#3B82F6';
        } else if (document.getElementById('statusText')?.classList.contains('online')) {
          badgeOrb.dataset.orbMode = 'breathing';
          badgeOrb.dataset.orbColor = '#10B981';
        }
      }
    }

    // ── 4. Libraries.dev Voice Glow (NCM Vinyl & TTS Audition) ──────────────
    function ensureVoiceGlowAura(host) {
      if (!host) return null;
      host.classList.add('ts-voice-glow-host');
      let aura = host.querySelector(':scope > .ts-voice-glow-aura');
      if (!aura) {
        aura = document.createElement('div');
        aura.className = 'ts-voice-glow-aura';
        aura.setAttribute('aria-hidden', 'true');
        host.prepend(aura);
      }
      return aura;
    }

    function bindVoiceGlowHooks() {
      // NetEase Cloud Music stage
      const ncmStage = document.getElementById('section-ncm-stage');
      const ncmDisc = document.getElementById('ncmVinylDisc');
      if (ncmStage && ncmDisc) {
        ensureVoiceGlowAura(ncmStage);
        const syncNcmGlow = () => {
          const on = ncmDisc.classList.contains('is-playing');
          if (ncmStage.classList.contains('is-voice-glow-active') !== on) {
            ncmStage.classList.toggle('is-voice-glow-active', on);
          }
        };
        syncNcmGlow();
        if (typeof MutationObserver === 'function') {
          const mo = new MutationObserver(syncNcmGlow);
          mo.observe(ncmDisc, { attributes: true, attributeFilter: ['class'] });
        }
      }

      // TTS Voice Studio audition audio
      const ttsSection = document.getElementById('section-voice-tts');
      const ttsAudio = document.getElementById('v2TtsPreviewAudio');
      if (ttsSection && ttsAudio) {
        ensureVoiceGlowAura(ttsSection);
        ttsAudio.addEventListener('play', () => ttsSection.classList.add('is-voice-glow-active'));
        ttsAudio.addEventListener('pause', () => ttsSection.classList.remove('is-voice-glow-active'));
        ttsAudio.addEventListener('ended', () => ttsSection.classList.remove('is-voice-glow-active'));
      }
    }

    // ── 5. Cursor-Follow Sheen delegated to single unified zero-reflow loop in linear-motion.js ──

    // ── 6. Lightweight Inline Auto-Save Whisper (Restores dead callers) ─────
    function showAutoSaveWhisper(sectionId) {
      const host = sectionId ? document.getElementById(sectionId) : null;
      if (!host) return;
      let pill = host.querySelector(':scope > .ts-autosave-whisper');
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'ts-autosave-whisper';
        pill.setAttribute('role', 'status');
        pill.textContent = '已自动保存';
        host.appendChild(pill);
      }
      pill.classList.add('is-show');
      clearTimeout(pill.__tsHideTimer);
      pill.__tsHideTimer = setTimeout(() => {
        pill.classList.remove('is-show');
      }, 1700);
    }

    // ── 7. Watermelon Zero-Layout-Shift Copy-Confirm + Drawer Toggle ────────
    function flashCopyConfirm(btn) {
      if (!btn || btn.dataset.tsCopying === '1') return;
      btn.dataset.tsCopying = '1';
      const origHtml = btn.innerHTML;
      btn.classList.add('ts-copy-btn', 'is-copied');
      btn.textContent = '✓ 已复制';
      clearTimeout(btn.__tsCopyTimer);
      btn.__tsCopyTimer = setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.innerHTML = origHtml;
        delete btn.dataset.tsCopying;
      }, 1500);
    }

    document.addEventListener('click', (ev) => {
      const toggleBtn = ev.target && ev.target.closest ? ev.target.closest('[data-ts-drawer-toggle]') : null;
      if (toggleBtn) {
        const panelId = toggleBtn.getAttribute('data-ts-drawer-toggle');
        const panel = panelId ? document.getElementById(panelId) : null;
        if (panel) {
          const willOpen = panel.hidden;
          panel.hidden = !willOpen;
          toggleBtn.setAttribute('aria-expanded', String(willOpen));
          if (willOpen) {
            const firstInp = panel.querySelector('input:not([type="hidden"]), textarea, select');
            if (firstInp && typeof firstInp.focus === 'function') firstInp.focus({ preventScroll: true });
          }
        }
        return;
      }
      const copyBtn = ev.target && ev.target.closest ? ev.target.closest('[data-ts-copy-source], .ts-copy-btn') : null;
      if (copyBtn) {
        const srcId = copyBtn.getAttribute('data-ts-copy-source');
        if (srcId) {
          const srcEl = document.getElementById(srcId);
          const text = srcEl ? (srcEl.value !== undefined ? String(srcEl.value) : String(srcEl.textContent || '')).trim() : '';
          if (text && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(() => flashCopyConfirm(copyBtn)).catch(() => {});
          }
        } else {
          flashCopyConfirm(copyBtn);
        }
      }
    });

    // ── Boot & Event Bus ────────────────────────────────────────────────────
    const boot = () => {
      syncStudioSubtabInks({ animate: false });
      mountStatusBadgeOrb();
      bindVoiceGlowHooks();
      scanThinkingOrbs();
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }

    window.addEventListener('resize', () => {
      syncStudioSubtabInks({ animate: false });
    });

    if (AYL && AYL.bus && typeof AYL.bus.on === 'function') {
      AYL.bus.on('status:updated', updateLiveStatusVisuals);
    }

    if (typeof window !== 'undefined') {
      window.__lgAppleMotion = Object.assign(window.__lgAppleMotion || {}, {
        showAutoSaveWhisper,
      });
    }

    const __pub = {
      syncStudioSubtabInks,
      scanThinkingOrbs,
      showAutoSaveWhisper,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'studio-motion');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('studio-motion', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
