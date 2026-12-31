/**
 * 自驱系统中心 v3.0 · 事务型思绪信箱、切口规划、闹钟与 48h 话头闭环 (src/autonomy/outbox-planner.js)
 *
 * 负责：
 * 1. 网易云独自切歌原位聚合（source_key = 'ncm:solo_afterglow'，绝不塞爆信箱）
 * 2. 冲浪高光 / 到期约定 / 情感回访入箱（携带证据 JSON 与 TTL）
 * 3. 事件闹钟 CRUD + 定时触发 + 离线顺延 + 追催上限
 * 4. QQ / 微信双端主人目标选路（last_active / qq / wechat 自动降级）
 * 5. 48h 未完话头语义复核（followup_review：优先 semanticAux，未配置则规则兜底）
 * 6. 结合 owner-proactive.js 分类器与证据约束生成候选计划
 */
import {
  VALID_ALARM_TIERS,
  classifyOwnerProactiveEvent,
  getBeijingTimeParts,
  deriveOwnerSleepWindow,
  normalizeOwnerProactiveSchedule,
  normalizeOwnerEventAlarm,
} from '../owner-proactive.js';
import { getActiveTransientUserState } from '../autonomy-v20.js';
import { normalizeTierKey, clampInt } from './drive-engine.js';

const FOLLOWUP_RESOLVED_RE = /(?:好点了|没事了|弄完了|搞定了|到家了|吃完了|考完了|面完了|已经|结束啦|结束咯|退烧了|睡好了)/;
const FOLLOWUP_POSTPONED_RE = /(?:改天|推迟|明天再|下周|晚点再|还没开始|等会再)/;
const FOLLOWUP_CANCELLED_RE = /(?:取消了|不去了|算了|黄了|不用了)/;

export function rowToOutboxObj(row) {
  if (!row) return null;
  let evidence = {};
  try { evidence = JSON.parse(String(row.evidence_json || '{}')); } catch {}
  return {
    id: row.thought_id,
    thoughtId: row.thought_id,
    sourceKey: row.source_key || '',
    category: row.category || 'life_share',
    title: row.title || '',
    angle: row.angle || '',
    evidence,
    urgency: Number(row.urgency) || 0.5,
    priority: Number(row.priority) || 60,
    promiseId: Number(row.promise_id) || 0,
    factId: Number(row.fact_id) || 0,
    status: row.state || 'thought',
    state: row.state || 'thought',
    attempts: Number(row.attempts) || 0,
    followupStatus: row.followup_status || 'none',
    followupDueAt: Number(row.followup_due_at_ms) || 0,
    planHash: row.plan_hash || '',
    lastError: row.last_error || '',
    createdAt: Number(row.created_at_ms) || 0,
    updatedAt: Number(row.updated_at_ms) || 0,
    expiresAt: Number(row.ttl_at_ms) || 0,
    ttlAt: Number(row.ttl_at_ms) || 0,
  };
}

export function rowToAlarmObj(row) {
  if (!row) return null;
  return {
    id: row.alarm_id,
    alarmId: row.alarm_id,
    kind: row.kind === 'morning' ? 'morning' : 'event',
    tier: row.tier || 'mid',
    title: row.title || '提醒事项',
    createdAt: Number(row.created_at_ms) || 0,
    nextFireAt: Number(row.next_fire_at_ms) || 0,
    repeatMin: Number(row.repeat_min) || 15,
    nagCount: Number(row.nag_count) || 0,
    maxNagCount: Number(row.max_nag_count) || 3,
    lastFiredAt: Number(row.last_fired_at_ms) || 0,
    status: row.status || 'active',
  };
}

export function parseBeijingTargetTime(rawStr, nowMs = Date.now()) {
  const s = String(rawStr || '').trim();
  if (!s) return 0;
  const fullM = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})$/.exec(s);
  if (fullM) {
    const ts = Date.UTC(Number(fullM[1]), Number(fullM[2]) - 1, Number(fullM[3]), Number(fullM[4]) - 8, Number(fullM[5]), 0);
    return Number.isFinite(ts) ? ts : 0;
  }
  const hm = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (hm) {
    const h = Math.min(23, Math.max(0, Number(hm[1])));
    const m = Math.min(59, Math.max(0, Number(hm[2])));
    const bj = getBeijingTimeParts(nowMs);
    let ts = Date.UTC(bj.year, bj.month - 1, bj.day, h - 8, m, 0);
    if (ts <= nowMs + 30_000) ts += 86_400_000;
    return ts;
  }
  return 0;
}

/**
 * 将 v3 配置投影为旧版 owner-proactive.js 分类器兼容的 schedule 对象
 */
export function projectLegacyScheduleFromV3(cfg) {
  const slots = (Array.isArray(cfg?.slots) ? cfg.slots : []).map((s) => ({
    name: s.name,
    startHour: s.startHour,
    endHour: s.endHour,
    tier: s.tier === 'medium' ? 'mid' : (s.tier === 'quiet' ? 'low' : (s.tier || 'mid')),
  }));
  const sc = cfg?.tierScalesMin || {};
  return normalizeOwnerProactiveSchedule({
    preferredPlatform: cfg?.preferredPlatform || 'last_active',
    allowBotAdjustSlots: true,
    cooldownMs: Math.max(1, Number(cfg?.lanes?.private?.cooldownMin) || 8) * 60_000,
    sleepAlarmHours: Number(cfg?.sleepAndAlarms?.sleepAlarmHours) || 6,
    daytimeUnlockHours: Number(cfg?.tempUnlockHours) || 3,
    daytimeUnlockTier: 'mid',
    maxUnanswered: Number(cfg?.backoff?.maxUnansweredPause) || 3,
    goodnightKeywords: cfg?.sleepAndAlarms?.goodnightKeywords,
    tiers: {
      high: { label: '粘人档', minMs: (Number(sc.high) || 18) * 60_000, maxMs: (Number(sc.high) || 18) * 1.5 * 60_000 },
      mid: { label: '舒适档', minMs: (Number(sc.medium) || 55) * 60_000, maxMs: (Number(sc.medium) || 55) * 1.4 * 60_000 },
      low: { label: '佛系档', minMs: (Number(sc.low) || 145) * 60_000, maxMs: (Number(sc.low) || 145) * 1.3 * 60_000 },
      sleep: { label: '休眠', minMs: 0, maxMs: 0 },
    },
    alarms: cfg?.sleepAndAlarms?.alarms,
    slots,
  });
}

export function createOutboxPlanner({
  repo,
  gatekeeper,
  getCfg = () => ({}),
  getSocialV2 = () => ({ conversations: new Map() }),
  convKey = (kind, id, plat = 'qq') => `${plat}:${kind}:${id}`,
  resolveOwnerWechatUid = () => '',
  isOnebotOnline = () => false,
  isWechatOnline = () => false,
  semanticAux = null,
  onBroadcast = () => {},
  onFireAlarm = () => {},
  log = () => {},
}) {
  const alarmTimers = new Map();

  function getOwnerCandidates() {
    const liveCfg = getCfg();
    const ownerQq = liveCfg?.ownerQQ != null && String(liveCfg.ownerQQ).trim() !== '' ? String(liveCfg.ownerQQ).trim() : '';
    const ownerWx = typeof resolveOwnerWechatUid === 'function' ? String(resolveOwnerWechatUid() || '').trim() : '';
    const qqKey = ownerQq ? convKey('private', ownerQq, 'qq') : '';
    const wxKey = ownerWx ? convKey('private', ownerWx, 'wechat') : '';
    return { ownerQq, ownerWx, qqKey, wxKey, primaryKey: qqKey || wxKey };
  }

  function isTargetKeyOnline(targetKey) {
    if (String(targetKey || '').startsWith('wechat:')) return Boolean(isWechatOnline());
    return Boolean(isOnebotOnline());
  }

  function resolveOwnerTargetKey(hintKey = '') {
    const { qqKey, wxKey } = getOwnerCandidates();
    if (qqKey && !wxKey) return qqKey;
    if (wxKey && !qqKey) return wxKey;
    if (!qqKey && !wxKey) return '';
    const v3Cfg = repo.getConfigRecord().config;
    const pref = v3Cfg.preferredPlatform || 'last_active';
    const qqOn = Boolean(isOnebotOnline());
    const wxOn = Boolean(isWechatOnline());
    const convs = getSocialV2()?.conversations;
    const lastAct = (k) => {
      const s = k && convs?.get ? convs.get(k) : null;
      return s ? Math.max(Number(s.lastIncomingAt) || 0, Number(s.lastAiReplyAt) || 0) : 0;
    };
    let desired = 'qq';
    if (pref === 'wechat') desired = 'wechat';
    else if (pref === 'qq') desired = 'qq';
    else {
      const qt = lastAct(qqKey);
      const wt = lastAct(wxKey);
      if (wt > qt) desired = 'wechat';
      else if (qt > wt) desired = 'qq';
      else if (hintKey && String(hintKey).startsWith('wechat:')) desired = 'wechat';
      else if (!qqOn && wxOn) desired = 'wechat';
    }
    if (desired === 'wechat') return (wxOn || !qqOn) ? wxKey : qqKey;
    return (qqOn || !wxOn) ? qqKey : wxKey;
  }

  function getCombinedOwnerMessages() {
    const { qqKey, wxKey } = getOwnerCandidates();
    const convs = getSocialV2()?.conversations;
    const combined = [];
    for (const k of [qqKey, wxKey]) {
      const st = k && convs?.get ? convs.get(k) : null;
      if (Array.isArray(st?.recentMessages)) {
        for (const m of st.recentMessages.slice(-20)) if (m) combined.push(m);
      }
    }
    combined.sort((a, b) => (Number(a?.time || a?.at) || 0) - (Number(b?.time || b?.at) || 0));
    return combined.slice(-24);
  }

  // ── 网易云独自切歌原位聚合（固定 source_key，最多 1 条听歌余韵念头）
  function coalesceNcmAfterglow({ songTitle = '', artist = '', nowMs = Date.now() } = {}) {
    const cleanSong = String(songTitle || '').trim().slice(0, 40);
    if (!cleanSong) return null;
    const label = artist ? `《${cleanSong}》(${String(artist).slice(0, 16)})` : `《${cleanSong}》`;
    const row = repo.upsertThought({
      sourceKey: 'ncm:solo_afterglow',
      category: 'music_share',
      title: `听歌余韵：刚才听过 ${label}`,
      angle: '不用专门提系统检测，聊到兴头上可以随口聊聊这首歌或此刻听歌的氛围',
      evidence: { recentSongs: [label], source: 'ncm_passive', observedAt: nowMs },
      urgency: 0.35,
      priority: 52,
      ttlMs: 4 * 3600_000,
      nowMs,
    });
    onBroadcast('outbox_delta', { action: 'upsert', thought: rowToOutboxObj(row) });
    return rowToOutboxObj(row);
  }

  // ── 候选切口规划
  function planCandidateEvent({
    nowMs = Date.now(),
    cfg,
    driveState,
    circadianStatus = null,
    companionSnapshot = null,
    dailyScheduleSlot = null,
    duePromises = [],
    upcomingSpecialDays = [],
    dormantFact = null,
    memoryHint = '',
    claimedThought = null,
  } = {}) {
    const sched = projectLegacyScheduleFromV3(cfg);
    let recentEvents = [];
    try { recentEvents = JSON.parse(String(driveState?.recent_events_json || '[]')); } catch {}
    let transient = null;
    try { transient = driveState?.transient_state_json ? JSON.parse(String(driveState.transient_state_json)) : null; } catch {}

    const opLike = {
      isSleeping: Number(driveState?.is_sleeping) === 1,
      lastWokeUpAt: Number(driveState?.last_woke_up_at_ms) || 0,
      unansweredProactiveCount: Number(driveState?.unanswered_count) || 0,
      lastProactiveCategory: driveState?.last_proactive_cat || '',
      recentProactiveEvents: Array.isArray(recentEvents) ? recentEvents : [],
      lastSpecialDayGreetTag: driveState?.last_special_day_tag || '',
      transientUserState: getActiveTransientUserState(transient, nowMs),
    };

    const ev = classifyOwnerProactiveEvent({
      nowTs: nowMs,
      schedule: sched,
      op: opLike,
      lastChatTime: Math.max(Number(driveState?.last_user_chat_at_ms) || 0, Number(driveState?.last_ai_reply_at_ms) || 0),
      lastOwnerAt: Number(driveState?.last_user_chat_at_ms) || 0,
      recentMessages: getCombinedOwnerMessages(),
      companionSnapshot,
      circadianStatus,
      dailyScheduleSlot,
      memoryHint,
      duePromises,
      upcomingSpecialDays,
      claimedThought: claimedThought ? rowToOutboxObj(claimedThought) : null,
      dormantFact,
      transientUserState: opLike.transientUserState,
    });

    // 若命中 skip_streak 120m 冷却，标为低优先建议静默
    if (ev && !duePromises.length && gatekeeper?.isCategorySkipCooling?.(ev.category, driveState, nowMs)) {
      return {
        ...ev,
        recommendSilence: true,
        silenceReason: `该类目（${ev.label}）近期连续 2 次主动跳过，自动冷却中`,
      };
    }
    return ev;
  }

  // ── 48h 未完话头语义复核（followup_review）
  async function reviewPendingFollowupsOnOwnerReply(replyText, nowMs = Date.now()) {
    const clean = String(replyText || '').trim();
    if (!clean) return [];
    const pending = repo.listPendingFollowups(nowMs);
    if (!pending.length) return [];

    const results = [];
    for (const row of pending.slice(0, 2)) {
      let nextStatus = '';
      if (semanticAux) {
        const auxCfg = semanticAux.getConfig?.();
        try {
          let parsed = null;
          const prompt = `判断下面这条主人回复是否结束了此前的话题。\n原话题：${row.title}\n主人回复：${clean.slice(0, 180)}\n仅输出 JSON：{"status":"resolved"|"postponed"|"cancelled"|"open"}`;
          if (typeof semanticAux.chatJson === 'function' && (!auxCfg || auxCfg.enabled === true)) {
            parsed = await semanticAux.chatJson({
              systemPrompt: '你是未完话头闭环判定器，仅输出严格 JSON。',
              userPrompt: prompt,
              timeoutMs: 8000,
              usageModule: 'autonomy',
            });
          } else if (typeof semanticAux.completeText === 'function' && (typeof semanticAux.isChatEnabled !== 'function' || semanticAux.isChatEnabled())) {
            const raw = await semanticAux.completeText({ prompt, timeoutMs: 8000 });
            const m = /\{[\s\S]*\}/.exec(String(raw || ''));
            if (m) parsed = JSON.parse(m[0]);
          }
          const st = String(parsed?.status || '').toLowerCase();
          if (['resolved', 'postponed', 'cancelled'].includes(st)) nextStatus = st;
        } catch {}
      }
      if (!nextStatus) {
        if (FOLLOWUP_CANCELLED_RE.test(clean)) nextStatus = 'cancelled';
        else if (FOLLOWUP_POSTPONED_RE.test(clean)) nextStatus = 'postponed';
        else if (FOLLOWUP_RESOLVED_RE.test(clean)) nextStatus = 'resolved';
      }
      if (nextStatus) {
        repo.resolveFollowup(row.thought_id, nextStatus, nowMs);
        results.push({ thoughtId: row.thought_id, title: row.title, status: nextStatus });
        repo.appendAudit({
          eventType: 'followup',
          lane: 'private',
          reasonCode: `followup_${nextStatus}`,
          message: `48h 话头闭环：「${row.title.slice(0, 28)}」已判定为 ${nextStatus}`,
          nowMs,
        });
      }
    }
    return results;
  }

  // ── 事件闹钟管理与定时器同步
  function clearAlarmTimers() {
    for (const t of alarmTimers.values()) clearTimeout(t);
    alarmTimers.clear();
  }

  function scheduleAlarmTimer(alarmRow) {
    const id = alarmRow.alarm_id;
    const prev = alarmTimers.get(id);
    if (prev) {
      clearTimeout(prev);
      alarmTimers.delete(id);
    }
    if (!alarmRow || alarmRow.status !== 'active') return;
    const now = Date.now();
    if (Number(alarmRow.next_fire_at_ms) > 0 && now - Number(alarmRow.next_fire_at_ms) > 4 * 3600_000) {
      repo.cancelAlarm(id);
      if (alarmRow.kind === 'morning') {
        repo.patchDriveState({ is_sleeping: 0, wake_up_at_ms: 0 }, now);
      }
      repo.appendAudit({ eventType: 'alarm', lane: 'private', reasonCode: 'alarm_expired', message: `闹钟「${alarmRow.title}」过期超 4h 自动结束`, nowMs: now });
      return;
    }
    const delay = Math.max(2000, Number(alarmRow.next_fire_at_ms) - now);
    const timer = setTimeout(() => {
      alarmTimers.delete(id);
      fireAlarmNow(id);
    }, Math.min(delay, 2_147_483_647));
    timer.unref?.();
    alarmTimers.set(id, timer);
  }

  function syncAlarmTimers() {
    clearAlarmTimers();
    const list = repo.listActiveAlarms();
    for (const row of list) scheduleAlarmTimer(row);
  }

  function fireAlarmNow(alarmId) {
    const alarmRow = repo.getAlarm(alarmId);
    if (!alarmRow || alarmRow.status !== 'active') return { ok: false, error: '闹钟不存在或已结束' };
    const ds = repo.getDriveState();
    if (Number(ds.kill_switch) === 1) return { ok: false, skipped: true, reason: '急停生效中' };
    const targetKey = resolveOwnerTargetKey();
    if (!targetKey) return { ok: false, error: '未配置主人 QQ 或微信' };
    const now = Date.now();
    if (!isTargetKeyOnline(targetKey)) {
      const nextAt = now + 60_000;
      const updated = repo.updateAlarm(alarmId, { next_fire_at_ms: nextAt });
      if (alarmRow.kind === 'morning') repo.patchDriveState({ wake_up_at_ms: nextAt }, now);
      scheduleAlarmTimer(updated);
      repo.appendAudit({ eventType: 'alarm', lane: 'private', reasonCode: 'alarm_deferred_offline', message: `闹钟「${alarmRow.title}」通道离线，顺延 1m 重试`, nowMs: now });
      return { ok: true, deferred: true, alarm: rowToAlarmObj(updated) };
    }

    const nextNag = (Number(alarmRow.nag_count) || 0) + 1;
    const maxNag = Math.max(1, Number(alarmRow.max_nag_count) || 3);
    const reachedMax = nextNag >= maxNag;
    let updated;
    if (reachedMax) {
      updated = repo.updateAlarm(alarmId, { nag_count: nextNag, last_fired_at_ms: now, status: 'done', next_fire_at_ms: 0 });
      if (alarmRow.kind === 'morning') repo.patchDriveState({ morning_alarm_sent: 1, wake_up_at_ms: 0 }, now);
    } else {
      const nextAt = now + Math.max(1, Number(alarmRow.repeat_min) || 15) * 60_000;
      updated = repo.updateAlarm(alarmId, { nag_count: nextNag, last_fired_at_ms: now, next_fire_at_ms: nextAt });
      if (alarmRow.kind === 'morning') repo.patchDriveState({ morning_alarm_sent: 1, wake_up_at_ms: nextAt }, now);
      scheduleAlarmTimer(updated);
    }
    const alarmObj = rowToAlarmObj(updated);
    repo.appendAudit({
      eventType: 'triggered',
      lane: 'private',
      reasonCode: 'alarm_fired',
      message: `闹钟触发「${alarmObj.title}」（第 ${nextNag}/${maxNag} 次）`,
      nowMs: now,
    });
    onBroadcast('audit_event', { reasonCode: 'alarm_fired', alarm: alarmObj });
    onFireAlarm(targetKey, alarmObj);
    return { ok: true, alarm: alarmObj, targetKey };
  }

  function createAlarm({ title = '', tier = 'mid', delayMin = 0, targetTime = '', kind = 'event' } = {}) {
    const cfg = repo.getConfigRecord().config;
    const aCfg = cfg.sleepAndAlarms?.alarms || {};
    const now = Date.now();
    const cleanTier = VALID_ALARM_TIERS.includes(tier) ? tier : 'mid';
    const cleanTitle = String(title || (cleanTier === 'high' ? '约定来陪你' : '提醒事项')).trim().slice(0, 120);
    let fireAt = parseBeijingTargetTime(targetTime, now);
    if (!fireAt) {
      const d = Number(delayMin);
      if (Number.isFinite(d) && d > 0) fireAt = now + Math.round(d * 60_000);
      else if (cleanTier === 'high') fireAt = now + (Number(aCfg.highDelayMin) || 30) * 60_000;
      else if (cleanTier === 'mid') fireAt = now + (Number(aCfg.midRepeatMin) || 15) * 60_000;
      else fireAt = now + (Number(aCfg.lowRepeatMin) || 20) * 60_000;
    }
    const repeatMin = cleanTier === 'high' ? (Number(aCfg.highRepeatMin) || 10) : (cleanTier === 'mid' ? (Number(aCfg.midRepeatMin) || 15) : (Number(aCfg.lowRepeatMin) || 20));
    const row = repo.createAlarm({
      kind: kind === 'morning' ? 'morning' : 'event',
      tier: cleanTier,
      title: cleanTitle,
      createdAtMs: now,
      nextFireAtMs: fireAt,
      repeatMin,
      nagCount: 0,
      maxNagCount: clampInt(aCfg.maxNagCount, 1, 8, 3),
    }, now);
    gatekeeper?.registerAlarmLease?.(row, now);
    scheduleAlarmTimer(row);
    const bj = getBeijingTimeParts(fireAt);
    repo.appendAudit({
      eventType: 'alarm',
      lane: 'private',
      reasonCode: 'alarm_created',
      message: `已创建闹钟「${cleanTitle}」→ 预计 ${bj.hhmm} 首次提醒（上限 ${row.max_nag_count} 次）`,
      nowMs: now,
    });
    return { ok: true, alarm: rowToAlarmObj(row) };
  }

  function cancelAlarm(alarmId, reason = '已取消/完成') {
    const cleanId = String(alarmId || '').trim();
    const t = alarmTimers.get(cleanId);
    if (t) {
      clearTimeout(t);
      alarmTimers.delete(cleanId);
    }
    const removed = repo.cancelAlarm(cleanId);
    if (!removed) return { ok: false, error: '未找到对应闹钟' };
    if (removed.alreadyClosed) {
      return { ok: true, alreadyClosed: true, removed: rowToAlarmObj(removed), note: '该闹钟此前已自动结束，无需重复取消' };
    }
    if (removed.kind === 'morning') repo.patchDriveState({ wake_up_at_ms: 0 });
    repo.appendAudit({ eventType: 'alarm', lane: 'private', reasonCode: 'alarm_cancelled', message: `闹钟「${removed.title}」已结束（${reason}）` });
    return { ok: true, removed: rowToAlarmObj(removed) };
  }

  function adjustSlotByBot({ slotIndex, tier, name, reason = '' } = {}) {
    const rec = repo.getConfigRecord();
    const slots = rec.config.slots.map((s) => ({ ...s }));
    const idx = Math.round(Number(slotIndex));
    if (!Number.isFinite(idx) || idx < 0 || idx >= slots.length) {
      return { ok: false, error: `slotIndex 必须为 0 ~ ${slots.length - 1}` };
    }
    const nextTier = normalizeTierKey(tier, '');
    if (!nextTier) return { ok: false, error: 'tier 无效' };
    slots[idx] = { ...slots[idx], tier: nextTier, ...(name ? { name: String(name).trim().slice(0, 20) } : {}) };
    if (!slots.some((s) => s.tier !== 'sleep')) {
      return { ok: false, error: '不能将全部时段均设为休眠' };
    }
    const saved = repo.updateConfig({ slots }, { expectedVersion: rec.version });
    if (!saved.ok) return saved;
    const note = `Bot 将「${slots[idx].name}」调为 ${nextTier}${reason ? `（${String(reason).slice(0, 48)}）` : ''}`;
    repo.patchDriveState({ last_bot_slot_note: note });
    repo.appendAudit({ eventType: 'config', lane: 'private', reasonCode: 'bot_adjust_slot', message: note });
    return { ok: true, slot: slots[idx], config: saved.config, version: saved.version };
  }

  function buildAlarmPromptForObj(sessionKey, alarmObj, circadian = null) {
    const ds = repo.getDriveState();
    const norm = normalizeOwnerEventAlarm(alarmObj, projectLegacyScheduleFromV3(repo.getConfigRecord().config));
    const recentMessages = getCombinedOwnerMessages();
    const lastChat = Math.max(Number(ds.last_user_chat_at_ms) || 0, Number(ds.last_ai_reply_at_ms) || 0);
    const bj = getBeijingTimeParts(Date.now());
    const periodDesc = `事件闹钟 · ${norm.tier === 'high' ? '高档' : (norm.tier === 'mid' ? '中档' : '低档')}`;
    const histLines = recentMessages.slice(-12).map((m) => {
      const t = m?.time || m?.at ? getBeijingTimeParts(m.time || m.at).hhmm : '--:--';
      return `[${t}] ${m?.isSelf ? '我' : (m?.sender || '主人')}：${String(m?.plain || m?.text || '').slice(0, 140)}`;
    }).join('\n') || '（暂无最近聊天记录）';
    const isFirst = (norm.nagCount || 0) <= 1;
    const nagHint = isFirst
      ? '这是本次闹钟的首次提醒。'
      : `这是第 ${norm.nagCount} 次追催（未回则每 ${norm.repeatMin}m 追催，上限 ${norm.maxNagCount} 次），请换自然口吻避免复读。`;
    const circHint = (circadian && circadian.label && circadian.label !== '平稳清醒') ? `（此刻你处于：${circadian.label}）` : '';
    return `[系统指令 - 事件闹钟触发]
目标会话 key：${sessionKey}
当前北京时间：${bj.full}（${periodDesc}）
上次互动时间：${lastChat > 0 ? getBeijingTimeParts(lastChat).hhmm : '暂无'}
闹钟 ID：${norm.id}
事项内容：${norm.title}
提醒进度：${nagHint}

【最近聊天记录】
${histLines}

请用符合你人设的熟人语气自然提醒${norm.kind === 'morning' ? '早安或问醒了没' : `「${norm.title}」`}（1~2 句话）${circHint}。
使用 qq_send_message(key="${sessionKey}", ...) 发送（带 throughSeq 收尾）；若已完成则调用 qq_owner_proactive_control(key="${sessionKey}", action="cancel_alarm", alarmId="${norm.id}") 并 qq_mark_read(key="${sessionKey}")。`;
  }

  return {
    getOwnerCandidates,
    isTargetKeyOnline,
    resolveOwnerTargetKey,
    getCombinedOwnerMessages,
    coalesceNcmAfterglow,
    planCandidateEvent,
    reviewPendingFollowupsOnOwnerReply,
    syncAlarmTimers,
    clearAlarmTimers,
    fireAlarmNow,
    createAlarm,
    cancelAlarm,
    adjustSlotByBot,
    buildAlarmPromptForObj,
    deriveOwnerSleepWindow: (cfg) => deriveOwnerSleepWindow(projectLegacyScheduleFromV3(cfg)),
  };
}
