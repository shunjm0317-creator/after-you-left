// ── 「自驱中心 v3.0」统一脏状态 Draft Store (public/views/autonomy-store.js) ──
(function initAutonomyV3Store() {
  'use strict';

  const ns = (window.__AYL_AUTONOMY__ = window.__AYL_AUTONOMY__ || {});

  function deepClone(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch { return obj; }
  }

  function getByPath(obj, pathStr) {
    if (!obj || !pathStr) return undefined;
    return String(pathStr).split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
  }

  function setByPath(obj, pathStr, value) {
    const keys = String(pathStr).split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const k = keys[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    cur[keys[keys.length - 1]] = value;
  }

  function flattenLeaves(obj, prefix = '', out = {}) {
    if (!obj || typeof obj !== 'object') {
      out[prefix] = obj;
      return out;
    }
    if (Array.isArray(obj)) {
      out[prefix] = JSON.stringify(obj);
      return out;
    }
    for (const [k, v] of Object.entries(obj)) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        flattenLeaves(v, nextKey, out);
      } else {
        out[nextKey] = Array.isArray(v) ? JSON.stringify(v) : v;
      }
    }
    return out;
  }

  function countDirtyDiff(baseObj, draftObj) {
    if (!baseObj || !draftObj) return 0;
    const a = flattenLeaves(baseObj);
    const b = flattenLeaves(draftObj);
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let count = 0;
    for (const k of keys) {
      if (k === 'version') continue;
      if (a[k] !== b[k]) count += 1;
    }
    return count;
  }

  let baseConfig = null;
  let draftConfig = null;
  let version = 1;
  let dirtyCount = 0;
  let saving = false;
  const listeners = new Set();

  function notify() {
    const state = getState();
    for (const fn of listeners) {
      try { fn(state); } catch {}
    }
  }

  function getState() {
    return {
      version,
      baseConfig,
      draftConfig,
      dirtyCount,
      saving,
      isDirty: dirtyCount > 0,
    };
  }

  function hydrateFromServer(nextConfig, nextVersion, { force = false } = {}) {
    if (!nextConfig || typeof nextConfig !== 'object') return;
    if (!force && dirtyCount > 0) {
      // 有未保存草稿时保留用户本地编辑，仅更新版本号记录
      if (Number.isFinite(Number(nextVersion))) version = Number(nextVersion);
      notify();
      return;
    }
    baseConfig = deepClone(nextConfig);
    draftConfig = deepClone(nextConfig);
    if (Number.isFinite(Number(nextVersion))) version = Number(nextVersion);
    dirtyCount = 0;
    notify();
  }

  function setField(pathStr, value) {
    if (!draftConfig) return;
    setByPath(draftConfig, pathStr, value);
    dirtyCount = countDirtyDiff(baseConfig, draftConfig);
    notify();
  }

  function getField(pathStr, fallback) {
    const v = getByPath(draftConfig, pathStr);
    return v === undefined ? fallback : v;
  }

  function discardDraft() {
    if (!baseConfig) return;
    draftConfig = deepClone(baseConfig);
    dirtyCount = 0;
    notify();
  }

  async function saveDraft(apiFn) {
    if (!draftConfig || saving) return { ok: false, skipped: true };
    saving = true;
    notify();
    try {
      const res = await apiFn('/api/v3/autonomy/config', 'PATCH', {
        expectedVersion: version,
        config: draftConfig,
      });
      if (!res?.ok) {
        return res || { ok: false, error: '保存失败' };
      }
      baseConfig = deepClone(res.config || draftConfig);
      draftConfig = deepClone(res.config || draftConfig);
      version = Number(res.savedVersion || res.version || version + 1);
      dirtyCount = 0;
      notify();
      return res;
    } finally {
      saving = false;
      notify();
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  ns.store = {
    getState,
    hydrateFromServer,
    setField,
    getField,
    discardDraft,
    saveDraft,
    subscribe,
    deepClone,
  };
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('services/autonomy-store', () => ({ registered: true }));
}
