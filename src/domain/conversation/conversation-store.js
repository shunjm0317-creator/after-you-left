/**
 * L2 会话状态单一真源仓储 (src/domain/conversation/conversation-store.js)
 *
 * 严格复用现役 `kv_session_states` + `social-v2.json` 持久化管线（零损兼容老数据），
 * 并施加四项核心契约：
 * 1. 只读查询 `getSnapshot(key)` 返回不可变冻结快照（隐藏明文 `agentToken`，仅暴露 `hasAgentToken`）
 * 2. 显式命令式状态跃迁（单调 `version++`、单调 `lastUnreadSeq` / `readThroughSeq`、`updateWakeConfig` 乐观锁）
 * 3. 托管二阶段租约临时挂件槽位（`transientSlots`）
 * 4. 暴露 `SocialPolicyEnginePort` 可插拔槽位，支撑未来整块热替换社交状态机
 */
import { EVENTS } from '../../kernel/event-bus.js';
import { createTransientSlotStore } from './transient-slot-store.js';

function deepFreezeShallowArray(arr) {
  if (!Array.isArray(arr)) return Object.freeze([]);
  return Object.freeze(arr.map((item) => (item && typeof item === 'object' ? Object.freeze({ ...item }) : item)));
}

function freezeWakeConfig(wc) {
  if (!wc || typeof wc !== 'object') return Object.freeze({});
  const triggers = wc.triggers && typeof wc.triggers === 'object'
    ? Object.freeze({
        ...wc.triggers,
        keywords: Array.isArray(wc.triggers.keywords) ? Object.freeze([...wc.triggers.keywords]) : Object.freeze([]),
        speakerIds: Array.isArray(wc.triggers.speakerIds) ? Object.freeze([...wc.triggers.speakerIds]) : Object.freeze([]),
      })
    : Object.freeze({});
  return Object.freeze({ ...wc, triggers });
}

export function createConversationStore({
  socialV2 = { conversations: new Map(), quarantinedConversations: new Map(), paused: false },
  transientSlots = null,
  canonicalV2Key = (k) => String(k || '').trim(),
  defaultWakeConfigV2 = () => ({ mode: 'diving', infinite: true, sleepUntil: null, triggers: {} }),
  getRawState = null,
  persistDirtyKeys = null,
  flushSync = null,
  eventBus = null,
  lifecycle = null,
  flushIntervalMs = 150,
  nowFn = () => Date.now(),
  log = () => {},
} = {}) {
  const slots = transientSlots || createTransientSlotStore({ nowFn });
  const dirtyKeys = new Set();
  const versions = new Map();
  let flushTimer = null;
  let flushCount = 0;

  function normKey(rawKey) {
    const ck = canonicalV2Key(rawKey);
    return ck || String(rawKey || '').trim();
  }

  function resolveRaw(key, create = true) {
    const k = normKey(key);
    if (!k) return null;
    if (create && typeof getRawState === 'function') {
      return getRawState(k);
    }
    let st = socialV2.conversations.get(k) || null;
    if (!st && create) {
      st = {
        key: k,
        wakeConfig: defaultWakeConfigV2(k),
        recentMessages: [],
        unread: [],
        lastUnreadSeq: 0,
        readThroughSeq: 0,
        lastWakeReason: '',
        lastIncomingAt: 0,
        wakeTimes: [],
        agentToken: '',
        version: 1,
        updatedAtMs: nowFn(),
      };
      socialV2.conversations.set(k, st);
    }
    return st;
  }

  function bumpVersion(key, st, nowMs = nowFn()) {
    const next = Math.max(Number(st.version) || 0, Number(versions.get(key)) || 0) + 1;
    st.version = next;
    st.updatedAtMs = nowMs;
    versions.set(key, next);
    return next;
  }

  function markDirty(key, { flush = false } = {}) {
    const k = normKey(key);
    if (!k) return;
    dirtyKeys.add(k);
    if (flush) {
      flushKeyNow(k);
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flushDirtyBatch();
      }, Math.max(20, Number(flushIntervalMs) || 150));
      flushTimer.unref?.();
    }
  }

  function buildSnapshot(key, st) {
    if (!st) return null;
    const version = Math.max(Number(st.version) || 1, Number(versions.get(key)) || 1);
    return Object.freeze({
      key,
      version,
      updatedAtMs: Number(st.updatedAtMs) || Number(st.lastIncomingAt) || 0,
      wakeConfig: freezeWakeConfig(st.wakeConfig),
      recentMessages: deepFreezeShallowArray(st.recentMessages),
      unread: deepFreezeShallowArray(st.unread),
      lastUnreadSeq: Number(st.lastUnreadSeq) || 0,
      readThroughSeq: Number(st.readThroughSeq) || 0,
      lastWakeReason: String(st.lastWakeReason || ''),
      lastIncomingAt: Number(st.lastIncomingAt) || 0,
      wakeTimes: Object.freeze(Array.isArray(st.wakeTimes) ? [...st.wakeTimes] : []),
      hasAgentToken: Boolean(st.agentToken),
    });
  }

  function has(key) {
    return socialV2.conversations.has(normKey(key));
  }

  function listKeys() {
    return Object.freeze([...socialV2.conversations.keys()]);
  }

  function getSnapshot(key) {
    const k = normKey(key);
    const st = resolveRaw(k, false);
    return buildSnapshot(k, st);
  }

  function ensureConversation(key, initPatch = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return null;
    if (initPatch && typeof initPatch === 'object') {
      if (initPatch.wakeConfig && typeof initPatch.wakeConfig === 'object') {
        st.wakeConfig = { ...(st.wakeConfig || defaultWakeConfigV2(k)), ...initPatch.wakeConfig };
      }
      bumpVersion(k, st);
    }
    return buildSnapshot(k, st);
  }

  function getGlobalPaused() {
    return Boolean(socialV2.paused);
  }

  function setGlobalPaused(paused, reason = '') {
    const next = Boolean(paused);
    const changed = Boolean(socialV2.paused) !== next;
    socialV2.paused = next;
    if (changed && eventBus) {
      eventBus.emit(EVENTS.CONFIG_CHANGED, { section: 'socialV2.paused', paused: next, reason, at: nowFn() });
    }
    return next;
  }

  function appendInboundMessage(key, msg = {}, { nowMs = nowFn(), maxRecent = 120, maxUnread = 60, flush = false } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    const nextSeq = Math.max(Number(st.lastUnreadSeq) || 0, Number(msg.seq) || 0) + (Number(msg.seq) > (Number(st.lastUnreadSeq) || 0) ? 0 : 1);
    const record = { ...msg, seq: nextSeq, time: Number(msg.time) || nowMs, isSelf: false };
    if (!Array.isArray(st.recentMessages)) st.recentMessages = [];
    if (!Array.isArray(st.unread)) st.unread = [];
    st.lastUnreadSeq = nextSeq;
    st.lastIncomingAt = Math.max(Number(st.lastIncomingAt) || 0, nowMs);
    st.recentMessages.push(record);
    if (st.recentMessages.length > maxRecent) st.recentMessages.splice(0, st.recentMessages.length - maxRecent);
    st.unread.push(record);
    if (st.unread.length > maxUnread) st.unread.splice(0, st.unread.length - maxUnread);
    const version = bumpVersion(k, st, nowMs);
    markDirty(k, { flush });
    const snapshot = buildSnapshot(k, st);
    return { ok: true, version, dirty: true, snapshot, seq: nextSeq };
  }

  function recordOutboundMessage(key, msg = {}, { nowMs = nowFn(), maxRecent = 120, flush = false } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    if (!Array.isArray(st.recentMessages)) st.recentMessages = [];
    st.recentMessages.push({ ...msg, time: Number(msg.time) || nowMs, isSelf: true });
    if (st.recentMessages.length > maxRecent) st.recentMessages.splice(0, st.recentMessages.length - maxRecent);
    const version = bumpVersion(k, st, nowMs);
    markDirty(k, { flush });
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function advanceReadCursor(key, upToSeq, { source = 'unknown', nowMs = nowFn(), flush = true } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    const prev = Number(st.readThroughSeq) || 0;
    const reqSeq = Number(upToSeq) || 0;
    const next = Math.max(prev, reqSeq);
    if (!Array.isArray(st.unread)) st.unread = [];
    const beforeUnread = st.unread.length;
    st.readThroughSeq = next;
    st.unread = st.unread.filter((m) => m && Number(m.seq) > next);
    const changed = next > prev || st.unread.length !== beforeUnread;
    const version = changed ? bumpVersion(k, st, nowMs) : (Number(st.version) || 1);
    if (changed) {
      markDirty(k, { flush });
      eventBus?.emit(EVENTS.DELIVERY_CURSOR_ADVANCED, { key: k, readThroughSeq: next, source, atMs: nowMs });
    }
    return { ok: true, version, dirty: changed, snapshot: buildSnapshot(k, st) };
  }

  function updateWakeConfig(key, patch = {}, { expectedVersion = null, nowMs = nowFn(), flush = true } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    const curVer = Math.max(Number(st.version) || 1, Number(versions.get(k)) || 1);
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== curVer) {
      return { ok: false, version: curVer, dirty: false, snapshot: buildSnapshot(k, st), error: 'version_conflict' };
    }
    const base = st.wakeConfig && typeof st.wakeConfig === 'object' ? st.wakeConfig : defaultWakeConfigV2(k);
    const nextTriggers = patch?.triggers && typeof patch.triggers === 'object'
      ? { ...(base.triggers || {}), ...patch.triggers }
      : base.triggers;
    st.wakeConfig = { ...base, ...patch, ...(nextTriggers ? { triggers: nextTriggers } : {}) };
    const version = bumpVersion(k, st, nowMs);
    markDirty(k, { flush });
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function ensureWakeable(key, { reason = '', nowMs = nowFn() } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, false);
    if (!st || !st.wakeConfig) return { ok: true, version: 0, dirty: false, snapshot: buildSnapshot(k, st) };
    const wc = st.wakeConfig;
    const tr = wc.triggers || {};
    const timed = !wc.infinite && wc.sleepUntil && Number.isFinite(Date.parse(wc.sleepUntil)) && Date.parse(wc.sleepUntil) > nowMs;
    const wakeable = wc.mode === 'active' || tr.anyMessage || tr.atMention || tr.nameMention || tr.poke
      || (Array.isArray(tr.keywords) && tr.keywords.length > 0) || tr.question || Number(tr.probability) > 0
      || (Array.isArray(tr.speakerIds) && tr.speakerIds.length > 0) || timed;
    if (wakeable) return { ok: true, version: Number(st.version) || 1, dirty: false, snapshot: buildSnapshot(k, st) };
    st.wakeConfig = defaultWakeConfigV2(k);
    const version = bumpVersion(k, st, nowMs);
    markDirty(k, { flush: true });
    log(`[conversation-store] ${k} 无唤醒条件已重置默认 (${reason || 'ensureWakeable'})`);
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function recordWakeAttempt(key, { reason = '', nowMs = nowFn(), windowMs = 3_600_000, maxHistory = 32 } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    const cutoff = nowMs - Math.max(60_000, Number(windowMs) || 3_600_000);
    const times = (Array.isArray(st.wakeTimes) ? st.wakeTimes : []).filter((t) => Number(t) >= cutoff);
    times.push(nowMs);
    st.wakeTimes = times.slice(-maxHistory);
    if (reason) st.lastWakeReason = String(reason);
    const version = bumpVersion(k, st, nowMs);
    markDirty(k, { flush: false });
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function trimUnread(key, predicateOrMaxKeep, { nowMs = nowFn() } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, false);
    if (!st || !Array.isArray(st.unread)) return { ok: true, version: 0, dirty: false, snapshot: buildSnapshot(k, st) };
    const before = st.unread.length;
    if (typeof predicateOrMaxKeep === 'function') {
      st.unread = st.unread.filter(predicateOrMaxKeep);
    } else if (Number.isFinite(Number(predicateOrMaxKeep))) {
      const keep = Math.max(0, Math.round(Number(predicateOrMaxKeep)));
      if (st.unread.length > keep) st.unread = st.unread.slice(-keep);
    }
    const dirty = st.unread.length !== before;
    const version = dirty ? bumpVersion(k, st, nowMs) : (Number(st.version) || 1);
    if (dirty) markDirty(k, { flush: false });
    return { ok: true, version, dirty, snapshot: buildSnapshot(k, st) };
  }

  function bindAgentToken(key, token, { issuedAtMs = nowFn(), flush = true } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, true);
    if (!st) return { ok: false, version: 0, dirty: false, snapshot: null, error: 'invalid_key' };
    st.agentToken = String(token || '');
    const version = bumpVersion(k, st, issuedAtMs);
    markDirty(k, { flush });
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function revokeAgentToken(key, { reason = '', flush = true } = {}) {
    const k = normKey(key);
    const st = resolveRaw(k, false);
    if (!st) return { ok: true, version: 0, dirty: false, snapshot: null };
    st.agentToken = '';
    const version = bumpVersion(k, st, nowFn());
    markDirty(k, { flush });
    if (reason) log(`[conversation-store] 已吊销 ${k} 令牌 (${reason})`);
    return { ok: true, version, dirty: true, snapshot: buildSnapshot(k, st) };
  }

  function resolveAgentTokenSecret(key) {
    const st = resolveRaw(normKey(key), false);
    return String(st?.agentToken || '');
  }

  function flushKeyNow(key) {
    const k = normKey(key);
    dirtyKeys.delete(k);
    flushCount += 1;
    if (typeof persistDirtyKeys === 'function') {
      persistDirtyKeys([k]);
    }
    return true;
  }

  function flushDirtyBatch({ maxKeys = 64 } = {}) {
    if (dirtyKeys.size === 0) return 0;
    const batch = [];
    for (const k of dirtyKeys) {
      batch.push(k);
      dirtyKeys.delete(k);
      if (batch.length >= maxKeys) break;
    }
    flushCount += 1;
    if (batch.length > 0 && typeof persistDirtyKeys === 'function') {
      persistDirtyKeys(batch);
    }
    if (dirtyKeys.size > 0 && !flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flushDirtyBatch({ maxKeys });
      }, 50);
      flushTimer.unref?.();
    }
    return batch.length;
  }

  function flushAllSync() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (dirtyKeys.size > 0) {
      const all = [...dirtyKeys];
      dirtyKeys.clear();
      if (typeof persistDirtyKeys === 'function') persistDirtyKeys(all, { sync: true });
    }
    if (typeof flushSync === 'function') flushSync();
    return true;
  }

  if (lifecycle && typeof lifecycle.register === 'function') {
    lifecycle.register('conversation-store-flush', () => flushAllSync(), { priority: 29, flushOnly: true });
  }

  function stats() {
    return {
      conversations: socialV2.conversations.size,
      dirtyPending: dirtyKeys.size,
      flushCount,
      paused: Boolean(socialV2.paused),
      transientSlots: slots.stats(),
    };
  }

  return Object.freeze({
    SLOTS: slots.SLOTS,
    has,
    listKeys,
    getSnapshot,
    ensureConversation,
    getGlobalPaused,
    setGlobalPaused,
    appendInboundMessage,
    recordOutboundMessage,
    advanceReadCursor,
    updateWakeConfig,
    ensureWakeable,
    recordWakeAttempt,
    trimUnread,
    bindAgentToken,
    revokeAgentToken,
    resolveAgentTokenSecret,
    // 二阶段租约临时挂件托管
    setTransientSlot: (k, s, p, o) => slots.set(normKey(k), s, p, o),
    peekTransientSlot: (k, s, t) => slots.peek(normKey(k), s, t),
    claimTransientSlot: (k, s, c, o) => slots.claim(normKey(k), s, c, o),
    ackTransientSlot: (k, s, lt) => slots.ack(normKey(k), s, lt),
    releaseTransientSlot: (k, s, lt) => slots.release(normKey(k), s, lt),
    clearTransientSlot: (k, s) => slots.clear(normKey(k), s),
    // 持久化控制
    flushKeyNow,
    flushDirtyBatch,
    flushAllSync,
    stats,
  });
}
