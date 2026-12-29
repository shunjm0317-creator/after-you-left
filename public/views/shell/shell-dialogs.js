(function initView_shell_dialogs(globalScope) {
  const __run = function (AYL) {
// ── 全站模态弹窗 (.modal-overlay) 触发点锚定苹果弹簧绽放与可打断速度继承离场引擎 ─────────
(function mountAppleModalChoreography() {
  if (typeof MutationObserver !== 'function') return;
  let lastTriggerX = 0;
  let lastTriggerY = 0;
  let lastTriggerAt = 0;
  document.addEventListener?.('pointerdown', (ev) => {
    if (typeof ev?.clientX === 'number' && typeof ev?.clientY === 'number') {
      lastTriggerX = ev.clientX;
      lastTriggerY = ev.clientY;
      lastTriggerAt = Date.now();
    }
  }, { passive: true, capture: true });

  const modalCloseTimers = new WeakMap();
  const modalOpenTimestamps = new WeakMap();
  const modalWaapiMap = new WeakMap();

  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    if (!overlay || overlay.classList?.contains('lg-modal-bound')) return;
    overlay.classList?.add('lg-modal-bound');
    let wasOpen = overlay.classList.contains('open');
    new MutationObserver(() => {
      const isOpen = overlay.classList.contains('open');
      if (isOpen === wasOpen) return;
      wasOpen = isOpen;

      const modalEl = overlay.querySelector?.(':scope > .modal') || null;
      const prevTimer = modalCloseTimers.get(overlay);
      const wasClosingMidFlight = Boolean(prevTimer);
      const openedAt = modalOpenTimestamps.get(overlay) || 0;
      const wasOpeningMidFlight = !isOpen && (Date.now() - openedAt) < 250;

      let snapOp = '';
      let snapTf = '';
      if (modalEl && (wasClosingMidFlight || wasOpeningMidFlight) && typeof window.getComputedStyle === 'function') {
        const cs = window.getComputedStyle(modalEl);
        snapOp = cs && cs.opacity ? String(cs.opacity) : '';
        snapTf = cs && cs.transform && cs.transform !== 'none' ? String(cs.transform) : '';
      }
      const prevAnim = modalEl ? modalWaapiMap.get(modalEl) : null;
      if (prevAnim) {
        try { prevAnim.cancel(); } catch (_) {}
        modalWaapiMap.delete(modalEl);
        if (modalEl && modalEl.style) modalEl.style.animation = '';
      }

      if (prevTimer) {
        clearTimeout(prevTimer);
        modalCloseTimers.delete(overlay);
      }
      const reduced = Boolean((__reducedMotionQuery && __reducedMotionQuery.matches) || document.documentElement?.classList?.contains('spring-reduced-motion'));
      if (isOpen) {
        modalOpenTimestamps.set(overlay, Date.now());
        overlay.classList.remove('is-closing');
        if (!reduced && (Date.now() - lastTriggerAt) < 900 && window.innerWidth > 0 && window.innerHeight > 0) {
          const dx = Math.max(-44, Math.min(44, (lastTriggerX - window.innerWidth * 0.5) * 0.12));
          const dy = Math.max(-32, Math.min(32, (lastTriggerY - window.innerHeight * 0.5) * 0.12));
          overlay.style?.setProperty('--modal-ox', `${Math.round(dx)}px`);
          overlay.style?.setProperty('--modal-oy', `${Math.round(dy)}px`);
        } else {
          overlay.style?.setProperty('--modal-ox', '0px');
          overlay.style?.setProperty('--modal-oy', '12px');
        }
        if (!reduced && wasClosingMidFlight && modalEl && snapTf && typeof modalEl.animate === 'function') {
          modalEl.style.animation = 'none';
          const anim = modalEl.animate([
            { opacity: snapOp || '0.5', transform: snapTf },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ], { duration: 210, easing: 'cubic-bezier(0.22, 1.02, 0.36, 1)' });
          modalWaapiMap.set(modalEl, anim);
          anim.onfinish = () => {
            if (modalWaapiMap.get(modalEl) === anim) {
              modalWaapiMap.delete(modalEl);
              modalEl.style.animation = '';
            }
          };
        }
      } else if (!reduced) {
        overlay.classList.add('is-closing');
        if (wasOpeningMidFlight && modalEl && snapTf && typeof modalEl.animate === 'function') {
          modalEl.style.animation = 'none';
          const anim = modalEl.animate([
            { opacity: snapOp || '0.85', transform: snapTf },
            { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.96)' },
          ], { duration: 155, easing: 'cubic-bezier(0.32, 0, 0.67, 0)' });
          modalWaapiMap.set(modalEl, anim);
        }
        const t = setTimeout(() => {
          overlay.classList.remove('is-closing');
          modalCloseTimers.delete(overlay);
          if (modalEl) {
            const curA = modalWaapiMap.get(modalEl);
            if (curA) { try { curA.cancel(); } catch (_) {} modalWaapiMap.delete(modalEl); }
            if (modalEl.style) modalEl.style.animation = '';
          }
        }, 172);
        modalCloseTimers.set(overlay, t);
      }
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  });

  // ── Apple macOS 模态层与抽屉焦点闭环管理（Focus Trap + inert 背景隔离 + 触发源焦点归还）──
  const FOCUSABLE_SEL = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
  const activeDialogStack = [];
  const returnFocusMap = new WeakMap();
  let lastFocusedTrigger = null;

  document.addEventListener?.('pointerdown', (ev) => {
    const btn = ev?.target?.closest?.('button, a[href], summary, [role="button"], [tabindex]');
    if (btn) lastFocusedTrigger = btn;
  }, { passive: true, capture: true });

  function getBackgroundShellNodes() {
    return [
      document.querySelector?.('.ts-topbar'),
      document.querySelector?.('.ts-icon-rail'),
      document.querySelector?.('.sidebar'),
      document.querySelector?.('.workspace'),
      document.querySelector?.('.ts-companion-rail'),
    ].filter(Boolean);
  }

  function isDialogHostTrulyFloating(host) {
    if (!host || !host.isConnected || host.hidden || host.classList?.contains('is-closing')) return false;
    if (host.classList?.contains('modal-overlay') && !host.classList.contains('open')) return false;
    if (host.id === 'sessionDetailDrawer' && !host.classList.contains('is-open')) return false;
    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const pos = window.getComputedStyle(host).position;
        if (pos !== 'fixed' && pos !== 'absolute') return false;
      }
    } catch {}
    return true;
  }

  function syncBackgroundInertState() {
    for (let i = activeDialogStack.length - 1; i >= 0; i -= 1) {
      const host = activeDialogStack[i]?.host;
      if (!isDialogHostTrulyFloating(host)) activeDialogStack.splice(i, 1);
    }
    const shouldInert = activeDialogStack.length > 0;
    for (const node of getBackgroundShellNodes()) {
      if (shouldInert) {
        node.inert = true;
        node.setAttribute?.('aria-hidden', 'true');
      } else {
        node.inert = false;
        node.removeAttribute?.('aria-hidden');
      }
    }
  }

  function isElementVisibleForFocus(el) {
    if (!el || el.hidden || el.disabled) return false;
    if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
    return true;
  }

  function getFocusableWithin(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SEL)).filter(isElementVisibleForFocus);
  }

  function pushActiveDialog(hostEl, dialogContainer) {
    if (!hostEl) return;
    const prevIdx = activeDialogStack.findIndex((x) => x.host === hostEl);
    if (prevIdx !== -1) activeDialogStack.splice(prevIdx, 1);
    const activeEl = document.activeElement;
    const opener = (activeEl && activeEl !== document.body && activeEl !== document.documentElement && !hostEl.contains?.(activeEl))
      ? activeEl
      : lastFocusedTrigger;
    if (opener) returnFocusMap.set(hostEl, opener);
    activeDialogStack.push({ host: hostEl, container: dialogContainer || hostEl });
    syncBackgroundInertState();
    setTimeout(() => {
      if (!activeDialogStack.some((x) => x.host === hostEl)) return;
      const box = dialogContainer || hostEl;
      if (document.activeElement && box.contains?.(document.activeElement)) return;
      const focusables = getFocusableWithin(box);
      const preferred = box.querySelector?.('[autofocus]') || focusables[0] || box;
      if (preferred && typeof preferred.focus === 'function') {
        try { preferred.focus({ preventScroll: true }); } catch { preferred.focus(); }
      }
    }, 18);
  }

  function popActiveDialog(hostEl) {
    if (!hostEl) return;
    const idx = activeDialogStack.findIndex((x) => x.host === hostEl);
    if (idx === -1) return;
    activeDialogStack.splice(idx, 1);
    syncBackgroundInertState();
    const opener = returnFocusMap.get(hostEl);
    returnFocusMap.delete(hostEl);
    if (activeDialogStack.length === 0 && opener && opener.isConnected && typeof opener.focus === 'function') {
      setTimeout(() => {
        if (activeDialogStack.length > 0) return;
        try { opener.focus({ preventScroll: true }); } catch { opener.focus(); }
      }, 16);
    }
  }

  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    const dialogBox = overlay.querySelector?.(':scope > .modal') || overlay;
    let openState = overlay.classList.contains('open');
    if (openState) pushActiveDialog(overlay, dialogBox);
    new MutationObserver(() => {
      const nextOpen = overlay.classList.contains('open') && !overlay.classList.contains('is-closing');
      if (nextOpen === openState) return;
      openState = nextOpen;
      if (nextOpen) pushActiveDialog(overlay, dialogBox);
      else popActiveDialog(overlay);
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  });

  for (const extraId of ['sessionDetailDrawer', 'wpGalleryModal']) {
    const extraEl = document.getElementById(extraId);
    if (!extraEl) continue;
    const isExtraOpen = () => (
      extraId === 'sessionDetailDrawer'
        ? (!extraEl.hidden && extraEl.classList.contains('is-open') && !extraEl.classList.contains('is-closing'))
        : (!extraEl.hidden && !extraEl.classList.contains('is-closing'))
    );
    let extraOpen = isExtraOpen();
    if (extraOpen) pushActiveDialog(extraEl, extraEl);
    new MutationObserver(() => {
      const nextOpen = isExtraOpen();
      if (nextOpen === extraOpen) return;
      extraOpen = nextOpen;
      if (nextOpen) pushActiveDialog(extraEl, extraEl);
      else popActiveDialog(extraEl);
    }).observe(extraEl, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  document.addEventListener?.('keydown', (ev) => {
    if (activeDialogStack.length === 0) return;
    const top = activeDialogStack[activeDialogStack.length - 1];
    if (!top || !top.container) return;

    if (ev.key === 'Escape') {
      if (top.host.id === 'sessionDetailDrawer') {
        const closeBtn = document.getElementById('sdCloseBtn');
        if (closeBtn) { ev.preventDefault(); closeBtn.click(); }
      } else if (top.host.classList?.contains('modal-overlay')) {
        const closeTrigger = top.container.querySelector?.('[id$="CloseBtn"], [id$="Cancel"], .modal-close, button[aria-label*="关闭"]');
        ev.preventDefault();
        if (closeTrigger) closeTrigger.click();
        else top.host.classList.remove('open');
      }
      return;
    }

    if (ev.key !== 'Tab') return;
    const list = getFocusableWithin(top.container);
    if (list.length === 0) {
      ev.preventDefault();
      if (typeof top.container.focus === 'function') top.container.focus();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const cur = document.activeElement;
    if (ev.shiftKey) {
      if (cur === first || !top.container.contains?.(cur)) {
        ev.preventDefault();
        last.focus();
      }
    } else if (cur === last || !top.container.contains?.(cur)) {
      ev.preventDefault();
      first.focus();
    }
  }, true);

  window.__appleModalFocusController = {
    getStackSize: () => activeDialogStack.length,
    getFocusableWithin,
  };
})();

// Keyboard support for the existing editor dialog without replacing its save flow.
let modalPreviousFocus;
const slangOverlay = document.getElementById('slangModalOverlay');
new MutationObserver(() => {
  if (slangOverlay.classList.contains('open')) {
    modalPreviousFocus = document.activeElement;
    document.getElementById('slangModalMeaning').focus();
  } else modalPreviousFocus?.focus();
}).observe(slangOverlay, { attributes:true, attributeFilter:['class'] });
slangOverlay.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closeSlangModal(); }
  if (event.key === 'Tab') {
    const controls = [...slangOverlay.querySelectorAll('button,input,textarea,select')].filter(el => !el.disabled && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

  const __pub = {};

  if (AYL) {
    AYL.exportGlobal(__pub, 'shell/dialogs');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/dialogs', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
