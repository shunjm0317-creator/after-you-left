/**
 * L1 统一配置真源服务 (src/kernel/config-store.js)
 *
 * 收口全仓分散在 35 个文件中的 config.json 读写与内存 cfg 同步：
 * - 提供单一原子写盘入口 patch / patchSection
 * - 自动同步内存 cfg 并通过 EventBus 广播 config:changed / config:changed:<section>
 */
import fs from 'node:fs';
import path from 'node:path';
import { EVENTS } from './event-bus.js';

function setNestedPath(rootObj, dotPath, value) {
  const parts = String(dotPath || '').split('.').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return;
  let cur = rootObj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object' || Array.isArray(cur[k])) {
      cur[k] = {};
    }
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function getNestedPath(rootObj, dotPath) {
  const parts = String(dotPath || '').split('.').map((s) => s.trim()).filter(Boolean);
  let cur = rootObj;
  for (const k of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = cur[k];
  }
  return cur;
}

export function createConfigStore({
  rootDir,
  configFile = '',
  getLiveConfig = () => ({}),
  readConfigObject,
  atomicWriteJson,
  eventBus = null,
  log = () => {},
} = {}) {
  const resolvedFile = configFile
    ? path.resolve(String(configFile))
    : path.join(path.resolve(String(rootDir || process.cwd())), 'config.json');

  function getPath() {
    return resolvedFile;
  }

  function get() {
    return getLiveConfig();
  }

  function readDisk() {
    if (!fs.existsSync(resolvedFile)) return {};
    const obj = readConfigObject(resolvedFile);
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  }

  /**
   * 原子读取磁盘 config.json -> 执行 mutator(diskObj, liveCfg) -> 原子写盘 -> 广播变更事件。
   * 若 mutator 显式返回 false，则跳过写盘与事件广播。
   */
  function patch(mutator, { section = '', reason = '' } = {}) {
    if (typeof mutator !== 'function') {
      throw new TypeError('configStore.patch requires a mutator function');
    }
    const disk = readDisk();
    const live = getLiveConfig();
    const res = mutator(disk, live);
    if (res === false) {
      return { ok: true, skipped: true, disk, live };
    }
    atomicWriteJson(resolvedFile, disk);
    const sec = String(section || '').trim();
    if (eventBus) {
      const payload = { section: sec || 'root', reason: String(reason || ''), at: Date.now() };
      eventBus.emit(EVENTS.CONFIG_CHANGED, payload);
      if (sec) eventBus.emit(`${EVENTS.CONFIG_CHANGED}:${sec}`, payload);
    }
    return { ok: true, skipped: false, disk, live };
  }

  /**
   * 快捷写入单个配置段（支持顶层键如 'bilibili' 或点分路径如 'socialV2.voice.tts'），
   * 默认同步写入磁盘与内存 liveCfg。
   */
  function patchSection(sectionPath, value, { syncLive = true, livePath = '', reason = '' } = {}) {
    const cleanPath = String(sectionPath || '').trim();
    if (!cleanPath) throw new TypeError('configStore.patchSection requires sectionPath');
    const targetLivePath = String(livePath || cleanPath).trim();
    return patch((disk, live) => {
      setNestedPath(disk, cleanPath, value);
      if (syncLive && live && typeof live === 'object') {
        setNestedPath(live, targetLivePath, value);
      }
    }, { section: cleanPath.split('.')[0], reason });
  }

  function readSection(sectionPath, fallback = undefined) {
    const val = getNestedPath(readDisk(), sectionPath);
    return val === undefined ? fallback : val;
  }

  function writeDisk(diskObj, { section = '', reason = '' } = {}) {
    atomicWriteJson(resolvedFile, diskObj);
    const sec = String(section || '').trim();
    if (eventBus) {
      const payload = { section: sec || 'root', reason: String(reason || ''), at: Date.now() };
      eventBus.emit(EVENTS.CONFIG_CHANGED, payload);
      if (sec) eventBus.emit(`${EVENTS.CONFIG_CHANGED}:${sec}`, payload);
    }
    return { ok: true };
  }

  return Object.freeze({
    getPath,
    get,
    readDisk,
    readSection,
    writeDisk,
    patch,
    patchSection,
    log,
  });
}

/**
 * 路由与命令层统一取用入口：优先复用 bridge 注入的单一 ConfigStore 实例；
 * 仅在独立单测构造 mock ctx 时自动降级包装，确保零单测破坏。
 */
export function ensureConfigStore(ctx = {}) {
  if (ctx?.configStore && typeof ctx.configStore.patch === 'function') {
    return ctx.configStore;
  }
  return createConfigStore({
    rootDir: ctx?.ROOT || '',
    getLiveConfig: () => (typeof ctx?.getCfg === 'function' ? ctx.getCfg() : (ctx?.cfg || {})),
    readConfigObject: ctx?.readConfigObject || (() => ({})),
    atomicWriteJson: ctx?.atomicWriteJson || (() => {}),
    eventBus: ctx?.eventBus || null,
    log: ctx?.log || (() => {}),
  });
}
