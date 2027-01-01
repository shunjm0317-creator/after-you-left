/**
 * iOS 18 液态玻璃侧边栏滑动指示条 (public/views/shell/glass-scrollbar.js)
 * - 隐藏原生 Windows 粗灰滚动条与箭头，无轨道背景；
 * - 深色背景为液态小白条，浅色背景为液态小黑条；
 * - 2 秒无滑动后平滑缩短并收拢到轨道正中一小节（仿 iPhone iOS 18 Home Indicator）；
 * - 滚轮/悬停/拖拽瞬间丝滑恢复真实比例与位置，完整支持拖拽定位。
 */
(function initIosGlassNavScrollbar() {
  'use strict';

  function mount() {
    var navEl = document.getElementById('mainNav');
    var trackEl = document.getElementById('mainNavGlassScrollbar');
    var thumbEl = document.getElementById('mainNavGlassThumb');
    if (!navEl || !trackEl || !thumbEl || trackEl.__iosGlassBound) return;
    trackEl.__iosGlassBound = true;

    var IDLE_MS = 1000;
    var IDLE_PILL_H = 22;
    var MIN_ACTIVE_H = 28;
    var MAX_ACTIVE_H = 68;
    var idleTimer = null;
    var wakeTimer = null;
    var isIdle = true;
    var isHovering = false;
    var isDragging = false;
    var dragStartY = 0;
    var dragStartScrollTop = 0;
    var dragScrollRatio = 1;

    function getMetrics() {
      var viewH = navEl.clientHeight || 0;
      var fullH = navEl.scrollHeight || 0;
      var trackH = trackEl.clientHeight || Math.max(0, viewH - 16);
      var maxScroll = Math.max(0, fullH - viewH);
      return { viewH: viewH, fullH: fullH, trackH: trackH, maxScroll: maxScroll };
    }

    function applyThumbGeometry(idleMode) {
      var m = getMetrics();
      if (m.maxScroll <= 2 || m.trackH <= 24) {
        trackEl.classList.remove('is-scrollable', 'is-idle', 'is-waking', 'is-dragging');
        return;
      }
      trackEl.classList.add('is-scrollable');
      if (idleMode && !isDragging && !isHovering) {
        var pillH = Math.min(IDLE_PILL_H, Math.max(20, m.trackH * 0.25));
        var centerY = Math.max(0, (m.trackH - pillH) / 2);
        trackEl.classList.remove('is-waking');
        trackEl.classList.add('is-idle');
        thumbEl.style.height = pillH.toFixed(1) + 'px';
        thumbEl.style.transform = 'translate3d(0,' + centerY.toFixed(1) + 'px,0)';
        return;
      }
      var rawH = (m.viewH / m.fullH) * m.trackH * 0.38;
      var thumbH = Math.max(MIN_ACTIVE_H, Math.min(MAX_ACTIVE_H, Math.min(m.trackH - 12, rawH)));
      var travel = Math.max(0, m.trackH - thumbH);
      var topY = m.maxScroll > 0 ? (navEl.scrollTop / m.maxScroll) * travel : 0;
      trackEl.classList.remove('is-idle');
      thumbEl.style.height = thumbH.toFixed(1) + 'px';
      thumbEl.style.transform = 'translate3d(0,' + topY.toFixed(1) + 'px,0)';
    }

    function scheduleIdleShrink() {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () {
        idleTimer = null;
        if (isDragging || isHovering) return;
        isIdle = true;
        applyThumbGeometry(true);
      }, IDLE_MS);
    }

    function wakeScrollbar() {
      var wasIdle = isIdle;
      isIdle = false;
      if (wasIdle) {
        trackEl.classList.add('is-waking');
        if (wakeTimer) clearTimeout(wakeTimer);
        wakeTimer = setTimeout(function () {
          wakeTimer = null;
          trackEl.classList.remove('is-waking');
        }, 360);
      }
      applyThumbGeometry(false);
      scheduleIdleShrink();
    }

    navEl.addEventListener('scroll', function () {
      if (isDragging) {
        applyThumbGeometry(false);
        return;
      }
      wakeScrollbar();
    }, { passive: true });

    thumbEl.addEventListener('pointerenter', function () {
      isHovering = true;
      wakeScrollbar();
    });
    thumbEl.addEventListener('pointerleave', function () {
      isHovering = false;
      if (!isDragging) scheduleIdleShrink();
    });

    thumbEl.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      var m = getMetrics();
      if (m.maxScroll <= 2) return;
      ev.preventDefault();
      ev.stopPropagation();
      isDragging = true;
      isIdle = false;
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      trackEl.classList.remove('is-idle', 'is-waking');
      trackEl.classList.add('is-dragging');
      var rawH = (m.viewH / m.fullH) * m.trackH * 0.38;
      var thumbH = Math.max(MIN_ACTIVE_H, Math.min(MAX_ACTIVE_H, Math.min(m.trackH - 12, rawH)));
      var travel = Math.max(1, m.trackH - thumbH);
      dragStartY = ev.clientY;
      dragStartScrollTop = navEl.scrollTop;
      dragScrollRatio = m.maxScroll / travel;
      try { thumbEl.setPointerCapture(ev.pointerId); } catch (_) {}
      applyThumbGeometry(false);
    });

    thumbEl.addEventListener('pointermove', function (ev) {
      if (!isDragging) return;
      ev.preventDefault();
      var dy = ev.clientY - dragStartY;
      navEl.scrollTop = dragStartScrollTop + dy * dragScrollRatio;
      applyThumbGeometry(false);
    });

    function endThumbDrag(ev) {
      if (!isDragging) return;
      isDragging = false;
      trackEl.classList.remove('is-dragging');
      if (ev && ev.pointerId !== undefined) {
        try { thumbEl.releasePointerCapture(ev.pointerId); } catch (_) {}
      }
      scheduleIdleShrink();
    }
    thumbEl.addEventListener('pointerup', endThumbDrag);
    thumbEl.addEventListener('pointercancel', endThumbDrag);

    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () { applyThumbGeometry(isIdle); });
      ro.observe(navEl);
      ro.observe(trackEl);
    }
    if (typeof MutationObserver !== 'undefined') {
      var mo = new MutationObserver(function () { applyThumbGeometry(isIdle); });
      mo.observe(navEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    }
    window.addEventListener('resize', function () { applyThumbGeometry(isIdle); }, { passive: true });
    requestAnimationFrame(function () { applyThumbGeometry(true); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
