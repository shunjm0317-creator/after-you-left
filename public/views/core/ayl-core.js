/**
 * 前端零构建模块化微内核 (public/views/ayl-core.js)
 *
 * 严格零打包器（兼容直连控制台、Sidecar 内嵌与 MCP App 单文件 HTML 内联压缩），
 * 为后续控制台全局布局重构、视觉换血与记忆/社交前端解耦提供统一底座：
 * - `AYL.define(name, factory)` / `AYL.use(name)`：隔离模块闭包与显式契约注册（热重载幂等）
 * - `AYL.exportGlobal(map)` / `AYL.exportLive(name, get, set)`：受控公开桥接，杜绝私有变量污染 window
 * - `AYL.bus`：跨视图松耦合事件总线（异常隔离）
 * - `AYL.state`：轻量响应式跨视图共享状态仓
 * - `AYL.api`：统一请求网关（自动适配 MCP App / Sidecar / 浏览器直连鉴权）
 * - `AYL.views`：可插拔页签视图生命周期注册表（mount / unmount / refresh）
 */
(function initAylFrontendKernel(globalObj) {
  if (!globalObj) return;
  const prev = globalObj.AYL;
  if (prev && prev.__isAylKernel) return;

  const modules = new Map();
  const moduleMeta = new Map();
  const globalExportsRegistry = new Set();
  const liveExportsRegistry = new Map();
  const busListeners = new Map();
  const stateData = Object.create(null);
  const stateWatchers = new Map();
  const viewRegistry = new Map();

  function normalizeId(raw, kind) {
    const id = String(raw ?? '').trim();
    if (!id || !/^[a-zA-Z0-9_.:/-]{1,80}$/.test(id)) {
      throw new TypeError(`[AYL] Invalid ${kind} id: "${raw}"`);
    }
    return id;
  }

  // ── 1. 跨视图事件总线 (AYL.bus) ─────────────────────────────────────────────
  const bus = Object.freeze({
    on(event, fn) {
      const ev = normalizeId(event, 'event');
      if (typeof fn !== 'function') throw new TypeError('[AYL.bus] listener must be a function');
      let set = busListeners.get(ev);
      if (!set) {
        set = new Set();
        busListeners.set(ev, set);
      }
      set.add(fn);
      return () => { set.delete(fn); };
    },
    once(event, fn) {
      if (typeof fn !== 'function') throw new TypeError('[AYL.bus] listener must be a function');
      const off = bus.on(event, (payload) => {
        off();
        fn(payload);
      });
      return off;
    },
    off(event, fn) {
      const set = busListeners.get(String(event ?? '').trim());
      if (set) set.delete(fn);
    },
    emit(event, payload) {
      const set = busListeners.get(String(event ?? '').trim());
      if (!set || set.size === 0) return 0;
      let delivered = 0;
      for (const fn of Array.from(set)) {
        try {
          fn(payload);
          delivered += 1;
        } catch (err) {
          try { console.error(`[AYL.bus] listener error on "${event}":`, err); } catch (_) {}
        }
      }
      return delivered;
    },
    listenerCount(event) {
      const set = busListeners.get(String(event ?? '').trim());
      return set ? set.size : 0;
    },
  });

  // ── 2. 轻量响应式共享状态仓 (AYL.state) ─────────────────────────────────────
  const state = Object.freeze({
    get(key, fallback) {
      const k = String(key ?? '').trim();
      return Object.prototype.hasOwnProperty.call(stateData, k) ? stateData[k] : fallback;
    },
    set(key, value) {
      const k = normalizeId(key, 'state key');
      const prevVal = stateData[k];
      if (Object.is(prevVal, value)) return value;
      stateData[k] = value;
      const watchers = stateWatchers.get(k);
      if (watchers && watchers.size > 0) {
        for (const fn of Array.from(watchers)) {
          try { fn(value, prevVal, k); } catch (_) {}
        }
      }
      return value;
    },
    patch(obj) {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) state.set(k, v);
    },
    subscribe(key, fn) {
      const k = normalizeId(key, 'state key');
      if (typeof fn !== 'function') throw new TypeError('[AYL.state] subscriber must be a function');
      let set = stateWatchers.get(k);
      if (!set) {
        set = new Set();
        stateWatchers.set(k, set);
      }
      set.add(fn);
      return () => { set.delete(fn); };
    },
    snapshot() {
      return Object.freeze({ ...stateData });
    },
  });

  // ── 3. 受控全局兼容导出 (AYL.exportGlobal / AYL.exportLive) ─────────────────
  function exportGlobal(exportsMap, moduleName = '') {
    if (!exportsMap || typeof exportsMap !== 'object') return exportsMap;
    for (const [key, val] of Object.entries(exportsMap)) {
      if (!key) continue;
      globalExportsRegistry.add(key);
      try {
        Object.defineProperty(globalObj, key, {
          value: val,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } catch (_) {
        try { globalObj[key] = val; } catch (__) {}
      }
    }
    if (moduleName) {
      const prevMeta = moduleMeta.get(moduleName) || { exports: [] };
      prevMeta.exports = Array.from(new Set([...prevMeta.exports, ...Object.keys(exportsMap)]));
      moduleMeta.set(moduleName, prevMeta);
    }
    return exportsMap;
  }

  function exportLive(name, getter, setter) {
    const k = normalizeId(name, 'live export');
    if (typeof getter !== 'function') throw new TypeError(`[AYL.exportLive] "${k}" requires a getter function`);
    liveExportsRegistry.set(k, { getter, setter: typeof setter === 'function' ? setter : null });
    globalExportsRegistry.add(k);
    Object.defineProperty(globalObj, k, {
      enumerable: true,
      configurable: true,
      get: getter,
      set: typeof setter === 'function'
        ? (v) => {
            setter(v);
            try { state.set(`live.${k}`, v); } catch (_) {}
          }
        : undefined,
    });
  }

  // ── 4. 统一 API 客户端 (AYL.api) ───────────────────────────────────────────
  async function apiRequest(url, method = 'GET', body = undefined, opts = undefined) {
    if (typeof globalObj.api === 'function') {
      return globalObj.api(url, method, body, opts);
    }
    const cleanUrl = String(url || '');
    const upperMethod = String(method || 'GET').toUpperCase();
    if (typeof globalObj.__catMcpApiCall === 'function') {
      return globalObj.__catMcpApiCall(cleanUrl, upperMethod, body);
    }
    const fetchFn = (globalObj.sidecar && typeof globalObj.sidecar.fetch === 'function')
      ? globalObj.sidecar.fetch.bind(globalObj.sidecar)
      : globalObj.fetch.bind(globalObj);
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const sidecarBoot = globalObj.__CAT_SIDECAR__ || null;
    let tok = (sidecarBoot && sidecarBoot.consoleToken && sidecarBoot.consoleToken !== 'mcp-app-managed') ? String(sidecarBoot.consoleToken) : '';
    if (!tok && typeof globalObj.getConsoleToken === 'function') tok = String(globalObj.getConsoleToken() || '');
    if (!tok) {
      try { tok = localStorage.getItem('consoleToken') || localStorage.getItem('qq_bridge_console_token') || ''; } catch (_) {}
    }
    if (tok) headers['x-console-token'] = tok;
    if (sidecarBoot && sidecarBoot.sidecarToken) headers['x-sidecar-token'] = sidecarBoot.sidecarToken;
    const res = await fetchFn(cleanUrl, {
      method: upperMethod,
      headers,
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      ...(opts && typeof opts === 'object' ? opts : {}),
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : {}; } catch (_) { parsed = { ok: res.ok, raw: text }; }
    if (!res.ok) {
      const err = new Error((parsed && parsed.error) || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  const apiClient = Object.freeze({
    request: apiRequest,
    get: (url, opts) => apiRequest(url, 'GET', undefined, opts),
    post: (url, body, opts) => apiRequest(url, 'POST', body, opts),
    put: (url, body, opts) => apiRequest(url, 'PUT', body, opts),
    del: (url, body, opts) => apiRequest(url, 'DELETE', body, opts),
  });

  // ── 5. 可插拔视图生命周期注册表 (AYL.views) ─────────────────────────────────
  const views = Object.freeze({
    register(viewId, spec) {
      const id = normalizeId(viewId, 'view');
      if (!spec || typeof spec !== 'object') throw new TypeError(`[AYL.views] "${id}" requires a lifecycle object`);
      const entry = Object.freeze({
        id,
        domain: String(spec.domain || 'console-admin'),
        title: String(spec.title || id),
        mount: typeof spec.mount === 'function' ? spec.mount : null,
        unmount: typeof spec.unmount === 'function' ? spec.unmount : null,
        refresh: typeof spec.refresh === 'function' ? spec.refresh : null,
      });
      viewRegistry.set(id, entry);
      return entry;
    },
    get(viewId) {
      return viewRegistry.get(String(viewId ?? '').trim()) || null;
    },
    has(viewId) {
      return viewRegistry.has(String(viewId ?? '').trim());
    },
    list() {
      return Array.from(viewRegistry.keys());
    },
    mount(viewId, containerEl) {
      const entry = viewRegistry.get(String(viewId ?? '').trim());
      if (!entry) return false;
      bus.emit('view:enter', { viewId: entry.id, domain: entry.domain });
      if (entry.mount) return entry.mount(containerEl, AYL);
      return true;
    },
    unmount(viewId) {
      const entry = viewRegistry.get(String(viewId ?? '').trim());
      if (!entry) return false;
      bus.emit('view:leave', { viewId: entry.id, domain: entry.domain });
      if (entry.unmount) return entry.unmount(AYL);
      return true;
    },
    refresh(viewId, opts) {
      const entry = viewRegistry.get(String(viewId ?? '').trim());
      if (!entry || !entry.refresh) return false;
      return entry.refresh(opts, AYL);
    },
  });

  // ── 6. 零构建模块定义与解析 (AYL.define / AYL.use) ──────────────────────────
  function define(name, factory) {
    const id = normalizeId(name, 'module');
    if (typeof factory !== 'function') {
      throw new TypeError(`[AYL.define] "${id}" requires a factory function`);
    }
    const exportsObj = factory(AYL) || {};
    modules.set(id, exportsObj);
    const meta = moduleMeta.get(id) || { exports: [] };
    meta.loadedAt = Date.now();
    moduleMeta.set(id, meta);
    if (globalObj.HakimiViews && typeof globalObj.HakimiViews.register === 'function') {
      try {
        globalObj.HakimiViews.register(id.replace(/[^a-zA-Z0-9_-]/g, '_'), exportsObj, { allowOverride: true });
      } catch (_) {}
    }
    return exportsObj;
  }

  function use(name) {
    return modules.get(String(name ?? '').trim()) || null;
  }

  function has(name) {
    return modules.has(String(name ?? '').trim());
  }

  function list() {
    return Array.from(modules.keys());
  }

  function stats() {
    return {
      modules: modules.size,
      moduleNames: Array.from(modules.keys()),
      views: viewRegistry.size,
      globalExports: globalExportsRegistry.size,
      liveExports: liveExportsRegistry.size,
    };
  }

  const AYL = Object.freeze({
    __isAylKernel: true,
    version: '1.0.0',
    define,
    use,
    has,
    list,
    exportGlobal,
    exportLive,
    bus,
    state,
    api: apiClient,
    views,
    stats,
  });

  globalObj.AYL = AYL;
})(typeof window !== 'undefined' ? window : globalThis);
