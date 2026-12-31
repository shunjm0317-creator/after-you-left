/**
 * L2 纯内存二阶段租约挂件槽位仓储 (src/domain/conversation/transient-slot-store.js)
 *
 * 彻底替代散落在会话持久化对象与顶层 Map 上的临时旁路字段：
 * - `autonomy:pendingAlarm`   替代 `st._pendingV3Alarm`
 * - `pet:pendingInput`        替代 `st._pendingPetInput`
 * - `pet:pendingTactile`      替代 `st._pendingPetTactile`
 * - `pet:pendingScreen`       替代 `st._pendingPetScreen`
 * - `ncm:pendingEvent`        替代 `pendingNcmEventByKey`
 * - `rollover:handoffCard`    替代换窗主观交接卡临时传递
 *
 * 生命周期：set -> claim(获得互斥租约 leaseToken) -> ack(永久清除) / release(失败归还供重试)。
 */
import crypto from 'node:crypto';

export const TRANSIENT_SLOTS = Object.freeze({
  AUTONOMY_PENDING_ALARM: 'autonomy:pendingAlarm',
  PET_PENDING_INPUT: 'pet:pendingInput',
  PET_PENDING_TACTILE: 'pet:pendingTactile',
  PET_PENDING_SCREEN: 'pet:pendingScreen',
  NCM_PENDING_EVENT: 'ncm:pendingEvent',
  ROLLOVER_HANDOFF_CARD: 'rollover:handoffCard',
  SCENE_HOOK_GROUP: 'autonomy:sceneHookGroup',
  SLEEP_BUST: 'autonomy:sleepBust',
  SCENE_SOCIAL_HOOK: 'perception:sceneSocialHook',
  SCENE_DRIFT_HOOK: 'perception:sceneDriftHook',
});

const DEFAULT_SLOT_POLICY = Object.freeze({
  [TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM]: { ttlMs: 300_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.PET_PENDING_INPUT]: { ttlMs: 180_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.PET_PENDING_TACTILE]: { ttlMs: 120_000, leaseMs: 30_000 },
  [TRANSIENT_SLOTS.PET_PENDING_SCREEN]: { ttlMs: 180_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.NCM_PENDING_EVENT]: { ttlMs: 120_000, leaseMs: 30_000 },
  [TRANSIENT_SLOTS.ROLLOVER_HANDOFF_CARD]: { ttlMs: 1_800_000, leaseMs: 60_000 },
  [TRANSIENT_SLOTS.SCENE_HOOK_GROUP]: { ttlMs: 180_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.SLEEP_BUST]: { ttlMs: 180_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.SCENE_SOCIAL_HOOK]: { ttlMs: 240_000, leaseMs: 45_000 },
  [TRANSIENT_SLOTS.SCENE_DRIFT_HOOK]: { ttlMs: 240_000, leaseMs: 45_000 },
});

export function createTransientSlotStore({ nowFn = () => Date.now() } = {}) {
  /** @type {Map<string, { slotId: string, key: string, slotName: string, payload: any, createdAt: number, expiresAt: number, leaseToken: string | null, claimerId: string | null, leaseExpiresAt: number }>} */
  const store = new Map();

  function compositeKey(key, slotName) {
    return `${String(key || '').trim()}::${String(slotName || '').trim()}`;
  }

  function isExpired(rec, nowMs) {
    return !rec || (rec.expiresAt > 0 && nowMs >= rec.expiresAt);
  }

  function isLeased(rec, nowMs) {
    return Boolean(rec && rec.leaseToken && rec.leaseExpiresAt > nowMs);
  }

  function set(key, slotName, payload, opts = {}) {
    const k = String(key || '').trim();
    const s = String(slotName || '').trim();
    if (!k || !s) return null;
    const nowMs = Number(opts.nowMs) || nowFn();
    const def = DEFAULT_SLOT_POLICY[s] || { ttlMs: 180_000, leaseMs: 45_000 };
    const ttlMs = Math.max(1000, Number(opts.ttlMs) || def.ttlMs);
    const slotId = `slot_${crypto.randomBytes(6).toString('hex')}`;
    const rec = {
      slotId,
      key: k,
      slotName: s,
      payload,
      createdAt: nowMs,
      expiresAt: nowMs + ttlMs,
      leaseToken: null,
      claimerId: null,
      leaseExpiresAt: 0,
    };
    store.set(compositeKey(k, s), rec);
    return { slotId, key: k, slotName: s, expiresAt: rec.expiresAt };
  }

  function peek(key, slotName, nowMs = nowFn()) {
    const ck = compositeKey(key, slotName);
    const rec = store.get(ck);
    if (!rec) return null;
    if (isExpired(rec, nowMs)) {
      store.delete(ck);
      return null;
    }
    return rec.payload;
  }

  function claim(key, slotName, claimerId = 'turn', opts = {}) {
    const ck = compositeKey(key, slotName);
    const nowMs = Number(opts.nowMs) || nowFn();
    const rec = store.get(ck);
    if (!rec) return null;
    if (isExpired(rec, nowMs)) {
      store.delete(ck);
      return null;
    }
    if (isLeased(rec, nowMs)) {
      // 并发抢占已被其他回合认领，互斥拒绝防止重复消费
      return null;
    }
    const def = DEFAULT_SLOT_POLICY[rec.slotName] || { ttlMs: 180_000, leaseMs: 45_000 };
    const leaseMs = Math.max(1000, Number(opts.leaseMs) || def.leaseMs);
    const leaseToken = `lease_${crypto.randomBytes(8).toString('hex')}`;
    rec.leaseToken = leaseToken;
    rec.claimerId = String(claimerId || 'turn');
    rec.leaseExpiresAt = nowMs + leaseMs;
    return {
      slotId: rec.slotId,
      slotName: rec.slotName,
      leaseToken,
      payload: rec.payload,
      leaseExpiresAt: rec.leaseExpiresAt,
    };
  }

  function ack(key, slotName, leaseToken = null) {
    const ck = compositeKey(key, slotName);
    const rec = store.get(ck);
    if (!rec) return false;
    if (leaseToken && rec.leaseToken && rec.leaseToken !== leaseToken) {
      return false;
    }
    store.delete(ck);
    return true;
  }

  function release(key, slotName, leaseToken = null) {
    const ck = compositeKey(key, slotName);
    const rec = store.get(ck);
    if (!rec) return false;
    if (leaseToken && rec.leaseToken && rec.leaseToken !== leaseToken) {
      return false;
    }
    rec.leaseToken = null;
    rec.claimerId = null;
    rec.leaseExpiresAt = 0;
    return true;
  }

  function clear(key, slotName = '') {
    const k = String(key || '').trim();
    if (!k) return 0;
    if (slotName) {
      return store.delete(compositeKey(k, slotName)) ? 1 : 0;
    }
    const prefix = `${k}::`;
    let removed = 0;
    for (const ck of [...store.keys()]) {
      if (ck.startsWith(prefix)) {
        store.delete(ck);
        removed += 1;
      }
    }
    return removed;
  }

  function sweepExpired(nowMs = nowFn()) {
    let removed = 0;
    for (const [ck, rec] of store.entries()) {
      if (isExpired(rec, nowMs)) {
        store.delete(ck);
        removed += 1;
      }
    }
    return removed;
  }

  function stats(nowMs = nowFn()) {
    sweepExpired(nowMs);
    let leased = 0;
    for (const rec of store.values()) {
      if (isLeased(rec, nowMs)) leased += 1;
    }
    return { total: store.size, leased };
  }

  return Object.freeze({
    SLOTS: TRANSIENT_SLOTS,
    set,
    peek,
    claim,
    ack,
    release,
    clear,
    sweepExpired,
    stats,
  });
}
