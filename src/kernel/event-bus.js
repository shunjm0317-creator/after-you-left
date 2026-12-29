/**
 * L1 进程内类型化事件总线 (src/kernel/event-bus.js)
 *
 * 用于替代跨子系统前向闭包回环与 globalThis.__* 隐式后门：
 * - 单向发布/订阅，异常隔离不阻断其他监听方
 * - 支持同步 emit（热路径低开销）与异步 emitAsync
 */

export const EVENTS = Object.freeze({
  CHAT_INCOMING: 'chat:incoming',
  CHAT_OUTBOUND_SENT: 'chat:outbound:sent',
  CHAT_TURN_STARTED: 'chat:turn:started',
  CHAT_TURN_ENDED: 'chat:turn:ended',
  OWNER_ACTIVITY: 'owner:activity',
  OWNER_CROSS_CHANNEL_BUBBLE: 'owner:cross-channel-bubble',
  OWNER_SLEEP_CHANGED: 'owner:sleep:changed',
  CONFIG_CHANGED: 'config:changed',
  MODE_CHANGED: 'mode:changed',
  SESSION_RETIRED: 'session:retired',
  // Phase 3 扩展事件契约（单向广播替代前向闭包环）
  TRANSPORT_MESSAGE_IN: 'transport:message:in',
  TRANSPORT_JOIN_REQUEST: 'transport:join-request',
  NCM_TOGETHER_EVENT: 'music:ncm-together:event',
  PROACTIVE_EXTERNAL_FIRED: 'proactive:external:fired',
  OWNER_RAW_SLEEP_TAG: 'owner:raw-sleep-tag',
  GROUP_NOTEBOOK_NOTE: 'group:notebook:note',
  DELIVERY_CURSOR_ADVANCED: 'delivery:cursor:advanced',
  MEMORY_ZONE_A_UPDATED: 'memory:zone-a:updated',
  AI_BEFORE_TEXT_SEND: 'outbound:before-ai-text-send',
  MANUAL_WEB_IMAGE_SENT: 'outbound:manual-web-image-sent',
});

export function createEventBus({ log = () => {} } = {}) {
  const listeners = new Map();
  let emittedCount = 0;

  function on(eventName, handler) {
    const key = String(eventName || '').trim();
    if (!key || typeof handler !== 'function') return () => {};
    let set = listeners.get(key);
    if (!set) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
      if (set.size === 0) listeners.delete(key);
    };
  }

  function once(eventName, handler) {
    if (typeof handler !== 'function') return () => {};
    let off = () => {};
    const wrapped = (payload) => {
      off();
      return handler(payload);
    };
    off = on(eventName, wrapped);
    return off;
  }

  function emit(eventName, payload) {
    const key = String(eventName || '').trim();
    if (!key) return 0;
    emittedCount += 1;
    const set = listeners.get(key);
    if (!set || set.size === 0) return 0;
    let invoked = 0;
    for (const fn of [...set]) {
      invoked += 1;
      try {
        const ret = fn(payload);
        if (ret && typeof ret.then === 'function') {
          ret.catch((err) => log(`[event-bus] 异步监听异常 (${key}): ${err?.message ?? err}`));
        }
      } catch (err) {
        log(`[event-bus] 监听异常 (${key}): ${err?.message ?? err}`);
      }
    }
    return invoked;
  }

  async function emitAsync(eventName, payload) {
    const key = String(eventName || '').trim();
    if (!key) return 0;
    emittedCount += 1;
    const set = listeners.get(key);
    if (!set || set.size === 0) return 0;
    let invoked = 0;
    for (const fn of [...set]) {
      invoked += 1;
      try {
        await fn(payload);
      } catch (err) {
        log(`[event-bus] 异步监听异常 (${key}): ${err?.message ?? err}`);
      }
    }
    return invoked;
  }

  function listenerCount(eventName = '') {
    if (eventName) return listeners.get(String(eventName))?.size || 0;
    let total = 0;
    for (const set of listeners.values()) total += set.size;
    return total;
  }

  function clear(eventName = '') {
    if (eventName) listeners.delete(String(eventName));
    else listeners.clear();
  }

  function stats() {
    return {
      emittedCount,
      topics: listeners.size,
      totalListeners: listenerCount(),
    };
  }

  return Object.freeze({
    EVENTS,
    on,
    once,
    emit,
    emitAsync,
    listenerCount,
    clear,
    stats,
  });
}
