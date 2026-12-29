(function initView_shell_toast(globalScope) {
  const __run = function (AYL) {
    let toastTimer = 0;
    let toastRevealRaf = 0;

    function inferConsoleToastKind(msg) {
      const s = String(msg || '').trim();
      if (/^(?:✅|🟢)/.test(s) || s.includes('成功') || s.includes('已保存') || s.includes('已复制') || s.includes('已完成')) return 'ok';
      if (s.startsWith('❌') || s.includes('失败') || s.includes('错误')) return 'err';
      if (/^(?:⚠️|⚠|🟡)/.test(s) || s.includes('警告')) return 'warn';
      return 'info';
    }

    function stripLeadingToastEmoji(msg) {
      const raw = String(msg ?? '');
      const cleaned = raw.replace(/^(?:[✅❌⚠ℹ🔔💡✨🎉🟢🟡🔴⚪⚫💤⏸⏹⏳⏰🔄🎨👗🔍📌🎵📺📱🚀⚡🧹🗑📂💾🔑🛡🐾👑🌐🔗📦])\uFE0F?\s*/u, '');
      return cleaned || raw;
    }

    function hideConsoleToast() {
      const toast = document.getElementById('consoleToast');
      if (!toast) return;
      clearTimeout(toastTimer);
      toastTimer = 0;
      if (toastRevealRaf) {
        cancelAnimationFrame(toastRevealRaf);
        toastRevealRaf = 0;
      }
      toast.classList.remove('is-toast-open', 'is-toast-bump', 'is-toast-closing');
      toast.setAttribute('aria-hidden', 'true');
    }

    function showConsoleToast(message, opts = {}) {
      const toast = document.getElementById('consoleToast');
      if (!toast) return;
      const wasOpen = toast.classList.contains('is-toast-open');
      clearTimeout(toastTimer);
      toastTimer = 0;
      if (toastRevealRaf) {
        cancelAnimationFrame(toastRevealRaf);
        toastRevealRaf = 0;
      }
      toast.hidden = false;
      toast.classList.remove('is-toast-closing');

      const kind = inferConsoleToastKind(message);
      const __lgAutoCtx = typeof window !== 'undefined' && window.__lgSilentAutoSaveCtx;
      if (__lgAutoCtx && Date.now() < __lgAutoCtx.expiresAt && kind !== 'err' && kind !== 'warn') {
        if (window.__lgAppleMotion && typeof window.__lgAppleMotion.showAutoSaveWhisper === 'function') {
          window.__lgAppleMotion.showAutoSaveWhisper(__lgAutoCtx.sectionId);
          return;
        }
      }

      if (toast.dataset) toast.dataset.toastKind = kind;
      toast.textContent = stripLeadingToastEmoji(message);
      toast.setAttribute('aria-hidden', 'false');

      if (wasOpen) {
        toast.classList.remove('is-toast-bump');
        void toast.offsetWidth;
        toast.classList.add('is-toast-bump');
      } else {
        toast.classList.remove('is-toast-bump');
        toastRevealRaf = requestAnimationFrame(() => {
          toastRevealRaf = 0;
          toast.classList.add('is-toast-open');
        });
      }

      const defaultMs = (kind === 'err' || kind === 'warn') ? 3600 : 2400;
      const durationMs = Number.isFinite(Number(opts && opts.duration))
        ? Math.max(900, Math.min(8000, Number(opts.duration)))
        : defaultMs;

      toastTimer = setTimeout(() => {
        toastTimer = 0;
        hideConsoleToast();
      }, durationMs);
    }

    const __pub = { inferConsoleToastKind, stripLeadingToastEmoji, showConsoleToast, hideConsoleToast };

    if (AYL) {
      AYL.exportGlobal(__pub, 'shell/toast');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/toast', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
