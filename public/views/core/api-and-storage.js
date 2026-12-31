(function initView_core_api_and_storage(globalScope) {
  const __run = function (AYL) {
// 沙箱安全存储垫片（兼容 MCP App 不透明 Origin 下禁用 localStorage 的严格沙箱环境）
const __memStorage = new Map();
function safeStorageGet(k) {
  try { return window.localStorage.getItem(k); } catch (_) { return __memStorage.has(k) ? __memStorage.get(k) : null; }
}
function safeStorageSet(k, v) {
  const s = String(v ?? '');
  __memStorage.set(k, s);
  try { window.localStorage.setItem(k, s); } catch (_) {}
}
function safeStorageRemove(k) {
  __memStorage.delete(k);
  try { window.localStorage.removeItem(k); } catch (_) {}
}

function getConsoleToken() {
  const sidecarBoot = (typeof window !== 'undefined' && window.__CAT_SIDECAR__) || null;
  if (sidecarBoot && sidecarBoot.consoleToken && sidecarBoot.consoleToken !== 'mcp-app-managed') {
    return String(sidecarBoot.consoleToken);
  }
  return safeStorageGet('consoleToken') || safeStorageGet('qq_bridge_console_token') || '';
}
window.getConsoleToken = getConsoleToken;

(function () {
  // 仅在非客户端 Sidecar / MCP App 的独立浏览器模式下，才将 URL 上的 ?token= 作为 consoleToken 存入并清理 URL；
  // 客户端内嵌模式下 URL 上的 ?token= 是宿主网关令牌（ANTIGRAVITY_SIDECAR_UI_TOKEN），绝不能覆盖 consoleToken 或抹掉！
  if ((window.__CAT_SIDECAR__ && window.__CAT_SIDECAR__.embedded) || window.__CAT_MCP_APP__) return;
  const qs = new URLSearchParams(location.search);
  const token = qs.get('token');
  if (token) {
    safeStorageSet('consoleToken', token);
    safeStorageSet('qq_bridge_console_token', token);
    try { history.replaceState({}, '', location.pathname + location.hash); } catch (_) {}
  }
})();

// 内嵌异步模态对话框（兼容 Antigravity 客户端 Webview 沙箱，替代原生被禁用的 confirm/prompt/alert）
function ensureCatModalDom() {
  let backdrop = document.getElementById('catModalBackdrop');
  if (backdrop) return backdrop;
  backdrop = document.createElement('div');
  backdrop.id = 'catModalBackdrop';
  backdrop.className = 'cat-modal-backdrop';
  backdrop.hidden = true;
  backdrop.innerHTML = `
    <div class="cat-modal-card" role="dialog" aria-modal="true">
      <div class="cat-modal-title" id="catModalTitle"></div>
      <div id="catModalInputWrap" hidden>
        <input type="text" id="catModalInput" style="width:100%" autocomplete="off">
      </div>
      <div class="cat-modal-actions">
        <button type="button" id="catModalCancelBtn">取消</button>
        <button type="button" class="primary" id="catModalOkBtn">确定</button>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  return backdrop;
}

let __catModalCloseTimer = null;
function showCatDialog({ message, mode = 'confirm', defaultValue = '' }) {
  return new Promise((resolve) => {
    const returnFocusEl = (typeof document !== 'undefined' && document.activeElement && document.activeElement !== document.body)
      ? document.activeElement
      : null;
    const backdrop = ensureCatModalDom();
    if (__catModalCloseTimer) {
      clearTimeout(__catModalCloseTimer);
      __catModalCloseTimer = null;
    }
    backdrop.classList.remove('is-closing');
    const titleEl = document.getElementById('catModalTitle');
    const wrapEl = document.getElementById('catModalInputWrap');
    const inputEl = document.getElementById('catModalInput');
    const cancelBtn = document.getElementById('catModalCancelBtn');
    const okBtn = document.getElementById('catModalOkBtn');

    titleEl.textContent = String(message ?? '');
    wrapEl.hidden = mode !== 'prompt';
    cancelBtn.hidden = mode === 'alert';
    if (mode === 'prompt') {
      inputEl.value = String(defaultValue ?? '');
    }
    backdrop.hidden = false;

    let settled = false;
    const onDocKeyDown = (ev) => {
      if (settled) return;
      if (ev.key === 'Tab') {
        const focusList = [
          mode === 'prompt' ? inputEl : null,
          mode !== 'alert' ? cancelBtn : null,
          okBtn,
        ].filter((el) => el && !el.hidden && !el.disabled);
        if (focusList.length > 0) {
          const first = focusList[0];
          const last = focusList[focusList.length - 1];
          if (ev.shiftKey && (document.activeElement === first || !backdrop.contains?.(document.activeElement))) {
            ev.preventDefault();
            last.focus();
          } else if (!ev.shiftKey && (document.activeElement === last || !backdrop.contains?.(document.activeElement))) {
            ev.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (mode === 'alert') okBtn.click();
        else cancelBtn.click();
      } else if (ev.key === 'Enter' && mode !== 'prompt' && document.activeElement !== cancelBtn) {
        ev.preventDefault();
        okBtn.click();
      }
    };
    document.addEventListener('keydown', onDocKeyDown, true);

    const restoreCallerFocus = () => {
      if (returnFocusEl && returnFocusEl.isConnected && typeof returnFocusEl.focus === 'function') {
        try { returnFocusEl.focus({ preventScroll: true }); } catch { returnFocusEl.focus(); }
      }
    };

    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onDocKeyDown, true);
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      backdrop.onclick = null;
      inputEl.onkeydown = null;
      const reduced = document.documentElement?.classList?.contains('spring-reduced-motion');
      if (reduced) {
        backdrop.hidden = true;
        restoreCallerFocus();
      } else {
        backdrop.classList.add('is-closing');
        __catModalCloseTimer = setTimeout(() => {
          backdrop.classList.remove('is-closing');
          backdrop.hidden = true;
          __catModalCloseTimer = null;
          restoreCallerFocus();
        }, 150);
      }
      resolve(result);
    };

    okBtn.onclick = () => cleanup(mode === 'prompt' ? inputEl.value : true);
    cancelBtn.onclick = () => cleanup(mode === 'prompt' ? null : false);
    backdrop.onclick = (ev) => {
      if (ev.target === backdrop && mode !== 'alert') cancelBtn.click();
    };
    inputEl.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); okBtn.click(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); cancelBtn.click(); }
    };
    setTimeout(() => {
      if (mode === 'prompt') { inputEl.focus(); inputEl.select(); }
      else okBtn.focus();
    }, 10);
  });
}

function uiConfirm(message) { return showCatDialog({ message, mode: 'confirm' }); }
function uiPrompt(message, defaultValue = '') { return showCatDialog({ message, mode: 'prompt', defaultValue }); }
function uiAlert(message) {
  if (typeof showConsoleToast === 'function') {
    showConsoleToast(String(message ?? ''));
    return Promise.resolve(true);
  }
  return showCatDialog({ message, mode: 'alert' });
}

/**
 * 签名短路 + 滚动锚点保留的增量 HTML 更新器：
 * - 当渲染出的 HTML 字符串与上一次一致且节点树未被外部清空时直接短路返回 false，实现零 DOM 抖动；
 * - 有变更时保留容器自身的 scrollTop / scrollLeft，返回 true 供调用方按需补绑事件。
 */
function patchHtmlIfChanged(el, nextHtml) {
  if (!el) return false;
  const html = String(nextHtml ?? '');
  const hasDom = html === '' ? el.childNodes.length === 0 : el.childNodes.length > 0;
  if (el.__appleHtmlSig === html && hasDom) return false;
  const prevTop = el.scrollTop;
  const prevLeft = el.scrollLeft;
  el.innerHTML = html;
  el.__appleHtmlSig = html;
  if (prevTop > 0) el.scrollTop = prevTop;
  if (prevLeft > 0) el.scrollLeft = prevLeft;
  return true;
}
window.patchHtmlIfChanged = patchHtmlIfChanged;

const __APPLE_EMPTY_ICONS = {
  tray: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13h4.5l1.5 2.5h4L15.5 13H20"/><path d="M5.4 6h13.2a1.5 1.5 0 0 1 1.46 1.15L21.5 13v5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-5l1.44-5.85A1.5 1.5 0 0 1 5.4 6Z"/></svg>',
  clock: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 1.9"/></svg>',
  photo: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.8" cy="9.5" r="1.5"/><path d="m20.5 15.5-4.3-4.3a1.5 1.5 0 0 0-2.1 0L7 18.3"/></svg>',
  chart: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5h16"/><path d="M7.5 16v-4.5"/><path d="M12 16V8"/><path d="M16.5 16v-7"/></svg>',
  sparkle: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1-5.1-1.9 5.1-1.9Z"/></svg>',
  shield: '<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 5 6.5v5.2c0 4.5 3 7.9 7 8.8 4-.9 7-4.3 7-8.8V6.5Z"/><path d="m9.2 12.2 1.9 1.9 3.8-3.8"/></svg>',
};

function renderAppleEmptyState({ icon = 'tray', title = '暂无记录', hint = '', compact = true } = {}) {
  const safeTitle = String(title ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeHint = String(hint ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = __APPLE_EMPTY_ICONS[icon] || __APPLE_EMPTY_ICONS.tray;
  return `<div class="apple-empty-state${compact ? ' is-compact' : ''}" role="status">${svg}<div class="apple-empty-copy"><span class="apple-empty-title">${safeTitle}</span>${safeHint ? `<span class="apple-empty-hint">${safeHint}</span>` : ''}</div></div>`;
}
window.renderAppleEmptyState = renderAppleEmptyState;

function getMcpFrontendTimeoutMs(relPath) {
  if (relPath.startsWith('api/system/update-apply')) return 305_000;
  if (relPath.startsWith('api/world-end/distill') || relPath.startsWith('api/world-end/drift-compare') || relPath.startsWith('api/world-end/replay-migrate')) return 310_000;
  if (relPath.startsWith('api/world-end/pick-local-path')) return 125_000;
  if (relPath.includes('codex-generate-image')) return 125_000;
  if (relPath === 'api/status') return 6_500;
  return 34_000;
}

async function api(path, method, body, _retried = 0) {
  if (method && typeof method === 'object' && !Array.isArray(method)) {
    const rawOpts = method;
    const rawBody = rawOpts.body;
    method = rawOpts.method || 'GET';
    if (body === undefined && rawBody !== undefined) {
      if (typeof rawBody === 'string') {
        try { body = JSON.parse(rawBody); } catch { body = rawBody; }
      } else {
        body = rawBody;
      }
    }
  }
  const relPath = String(path || '').startsWith('/') ? String(path).replace(/^\/+/, '') : String(path || '');
  // 通道 1：官方 MCP App JSON-RPC 桥接（左侧主栏全屏视图 / Aux Pane MCP 视图，零端口依赖、无视 CSP）
  if (window.__CAT_MCP_APP__ && typeof window.__catMcpApiCall === 'function') {
    const timeoutMs = getMcpFrontendTimeoutMs(relPath);
    let rpcRes;
    try {
      rpcRes = await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          const tErr = new Error('客户端内嵌通道未响应，请点击右上角 🌐 在浏览器打开');
          tErr.isMcpChannelError = true;
          reject(tErr);
        }, timeoutMs);
        Promise.resolve(window.__catMcpApiCall(relPath, method || 'GET', body)).then(
          (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
          },
        );
      });
    } catch (mcpErr) {
      if (mcpErr && typeof mcpErr === 'object') mcpErr.isMcpChannelError = true;
      throw mcpErr;
    }
    if (!rpcRes) {
      const emptyErr = new Error('客户端内嵌通道未响应，请点击右上角 🌐 在浏览器打开');
      emptyErr.isMcpChannelError = true;
      throw emptyErr;
    }
    if (rpcRes.json !== undefined) {
      if (rpcRes.ok === false && Number(rpcRes.status) >= 502 && relPath === 'api/status') {
        throw new Error(rpcRes.json?.error || '连接本地桥接服务失败');
      }
      return rpcRes.json;
    }
    if (rpcRes.ok === false) {
      const failErr = new Error(rpcRes.error || '客户端内嵌通道未响应，请点击右上角 🌐 在浏览器打开');
      failErr.isMcpChannelError = true;
      throw failErr;
    }
    return rpcRes;
  }

  const headers = body ? {'content-type':'application/json'} : {};
  const sidecarBoot = window.__CAT_SIDECAR__ || null;
  const token = (sidecarBoot && sidecarBoot.consoleToken) || safeStorageGet('consoleToken') || safeStorageGet('qq_bridge_console_token');
  if (token) headers['x-console-token'] = token;
  if (sidecarBoot && sidecarBoot.sidecarToken) headers['x-sidecar-token'] = sidecarBoot.sidecarToken;
  const fetchFn = (window.sidecar && typeof window.sidecar.fetch === 'function')
    ? window.sidecar.fetch.bind(window.sidecar)
    : window.fetch.bind(window);
  let res;
  try {
    res = await fetchFn(relPath, { method: method || 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  } catch (netErr) {
    // 若客户端 Sidecar Gateway 因后台重启更换了随机端口，自动回退直连固定本地桥接端口（默认 3120）
    if (sidecarBoot && sidecarBoot.bridgePort && token) {
      res = await window.fetch(`http://127.0.0.1:${sidecarBoot.bridgePort}/${relPath}`, {
        method: method || 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } else {
      throw netErr;
    }
  }
  if (res.status === 401) {
    if (_retried >= 2) {
      safeStorageRemove('consoleToken');
      safeStorageRemove('qq_bridge_console_token');
      throw new Error('未授权');
    }
    const t = await uiPrompt('请输入控制台访问令牌：', '');
    if (t) {
      const cleanT = t.trim();
      safeStorageSet('consoleToken', cleanT);
      safeStorageSet('qq_bridge_console_token', cleanT);
      return api(path, method, body, _retried + 1);
    }
    safeStorageRemove('consoleToken');
    safeStorageRemove('qq_bridge_console_token');
    throw new Error('未授权');
  }
  const textBody = await res.text();
  try {
    return textBody ? JSON.parse(textBody) : { ok: res.ok };
  } catch {
    return { ok: false, error: `HTTP ${res.status}: ${textBody.slice(0, 160)}` };
  }
}
window.api = api;
var currentConsolePage = 'overview';
var usageIsFlatPricing = false;
var obLoadedGroupsMeta = new Map();
var obLoadedFriendsMeta = new Map();
var wlSavedState = { ownerQQ: '', groups: new Set(), privates: new Set(), loaded: false };
var wlDraftDirty = false;
var wlContactsAutoFetched = false;
var cgFormInitialized = false;
var smCurrentFilter = 'all';
var smFormInitialized = false;
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
// 上游静默时长的人话渲染：只用于 OneBot 网关 健康提示（秒 / 分钟 / 小时）。
function fmtAgoMs(ms) {
  if (ms === null || ms === undefined || ms === '') return '未知';
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '未知';
  if (n < 1000) return '刚刚';
  if (n < 60_000) return Math.round(n / 1000) + ' 秒';
  if (n < 3_600_000) return Math.round(n / 60_000) + ' 分钟';
  if (n < 86_400_000) return Math.round(n / 3_600_000) + ' 小时';
  return Math.round(n / 86_400_000) + ' 天';
}

async function clearConsoleFrontendCacheAndReload() {
  try {
    await api('/api/custom-patches/clear-frontend-cache', 'POST', {});
  } catch {}
  try {
    if (typeof window !== 'undefined' && window.caches && typeof window.caches.keys === 'function') {
      const names = await window.caches.keys();
      await Promise.all(names.map((n) => window.caches.delete(n).catch(() => false)));
    }
  } catch {}
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {}
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') {
      const keepRe = /(?:theme|bg|wallpaper|glass|appearance|motion|sidebar|companion|token)/i;
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && !keepRe.test(k)) toRemove.push(k);
      }
      for (const k of toRemove) localStorage.removeItem(k);
    }
  } catch {}
  if (typeof showConsoleToast === 'function') {
    showConsoleToast('🧹 前端缓存已清理，正在重载新版界面…');
  }
  if (typeof window.__catMcpReloadInPlace === 'function') {
    await window.__catMcpReloadInPlace();
    return;
  }
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('_cb', String(Date.now()));
    window.location.replace(u.toString());
  } catch {
    window.location.reload();
  }
}

(function bindClearFrontendCacheBtn() {
  const btn = document.getElementById('clearFrontendCacheBtn');
  if (!btn || btn.__cacheClearBound) return;
  btn.__cacheClearBound = true;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await clearConsoleFrontendCacheAndReload();
    } catch (err) {
      btn.disabled = false;
      if (typeof showConsoleToast === 'function') {
        showConsoleToast('⚠️ 清理缓存失败：' + (err?.message ?? err));
      }
    }
  });
})();



const __reducedMotionQuery = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

async function copyTextWithFallback(text) {
  const s = String(text ?? '');
  if (!s) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(s);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', 'readonly');
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = Boolean(document.execCommand && document.execCommand('copy'));
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && window.HakimiViews && typeof window.HakimiViews.register === 'function') {
  window.HakimiViews.register('core', {
    safeStorageGet,
    safeStorageSet,
    safeStorageRemove,
    api: typeof api === 'function' ? api : null,
    showToast: typeof showToast === 'function' ? showToast : null,
  }, { allowOverride: true });
}

  const __pub = { safeStorageGet, safeStorageSet, safeStorageRemove, getConsoleToken, uiConfirm, uiPrompt, uiAlert, patchHtmlIfChanged, renderAppleEmptyState, api, esc, fmtAgoMs, copyTextWithFallback, __reducedMotionQuery, clearConsoleFrontendCacheAndReload };
  const __live = [
    ['currentConsolePage', () => currentConsolePage, (v) => { currentConsolePage = v; }],
    ['usageIsFlatPricing', () => usageIsFlatPricing, (v) => { usageIsFlatPricing = v; }],
    ['obLoadedGroupsMeta', () => obLoadedGroupsMeta, (v) => { obLoadedGroupsMeta = v; }],
    ['obLoadedFriendsMeta', () => obLoadedFriendsMeta, (v) => { obLoadedFriendsMeta = v; }],
    ['wlSavedState', () => wlSavedState, (v) => { wlSavedState = v; }],
    ['wlDraftDirty', () => wlDraftDirty, (v) => { wlDraftDirty = v; }],
    ['wlContactsAutoFetched', () => wlContactsAutoFetched, (v) => { wlContactsAutoFetched = v; }],
    ['cgFormInitialized', () => cgFormInitialized, (v) => { cgFormInitialized = v; }],
    ['smCurrentFilter', () => smCurrentFilter, (v) => { smCurrentFilter = v; }],
    ['smFormInitialized', () => smFormInitialized, (v) => { smFormInitialized = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'core/api-and-storage');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('core/api-and-storage', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
