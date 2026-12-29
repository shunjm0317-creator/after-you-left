/**
 * 自驱系统中心 v3.0 · 三层分级门卫与统一活动租约引擎 (src/autonomy/gatekeeper.js)
 *
 * 彻底收敛旧版 7 层重叠门卫与双重/三重冷却：
 * - Tier 1 硬安全物理层：急停 / 通道离线 / 平台熔断 / 会话正忙 / 主人发言 3 分钟硬让行 /
 *   显式晚安休眠 / 睡眠谷底（支持夜猫子轻降频 & 谷底 3h 临时破锁）/ 起床宽限期 / 社交精力<=10% / hard 专注租约
 * - Tier 2 多车道独立配额与单冷却：private(30/4am, 8m)、ncm_passive(2/4am, 45m, 60s防抖, 25%概率, 一起听豁免)、
 *   group(2/4am, 180m + 60s空气护栏)、surf(5/4am, 40m)
 * - Tier 3 软情商退避与活动租约：未回分级软退避、忙碌词 soft 租约、晚安 1h 抓包与 away/brb 跨通道钩子、skip_streak 120m 冷却
 */
import {
  buildSceneWatchFromAlarm,
  detectSceneWatchFromOwnerMessage,
  evaluateSceneWatchActivity,
  inferExpectedChannelsFromScene,
  isReturnFromBrbMessage,
  parseOwnerDurationMinutes,
} from '../scene-watch-hooks.js';
import {
  computeBorbelyCircadian,
  get4amBeijingDayKey,
  resolveBackoffParams,
  resolveCurrentSlot,
} from './drive-engine.js';

const SHORT_BUSY_LEASE_RE = /(?:去洗澡|洗澡去|洗个澡|先洗个澡)/;
const FOCUS_BUSY_LEASE_RE = /(?:去开会|开会去了|在开会|去上课|上课去了|在上课|在开车|开车中|赶ddl|赶工|面试去了|去考试)/i;

function safeJsonParse(raw, fallback) {
  if (raw && typeof raw !== 'string') return raw;
  try {
    return JSON.parse(String(raw || ''));
  } catch {
    return fallback;
  }
}

export function rowToLeaseObj(row) {
  if (!row) return null;
  return {
    id: row.lease_id,
    leaseId: row.lease_id,
    leaseKey: row.lease_key,
    kind: row.kind,
    busyHint: row.busy_hint,
    scene: row.scene,
    expectedChannels: safeJsonParse(row.expected_channels_json, []),
    linkedAlarmId: row.linked_alarm_id || '',
    source: row.source || 'owner_msg',
    triggerCount: Number(row.trigger_count) || 0,
    maxTriggers: Number(row.max_triggers) || 2,
    cooldownMs: Number(row.cooldown_ms) || 20 * 60_000,
    lastTriggeredAt: Number(row.last_triggered_at_ms) || 0,
    lastTriggeredAction: row.last_triggered_action || '',
    createdAt: Number(row.created_at_ms) || 0,
    expiresAt: Number(row.expires_at_ms) || 0,
    status: row.status || 'active',
  };
}

export function createGatekeeper({ repo, getCircadianStatus = () => null }) {
  // 群聊空气护栏滑动窗口（内存态，每群最近发消息时间戳列表）
  const groupTurnWindow = new Map();

  function evaluateTier1Hard({
    cfg,
    driveState,
    lane = 'private',
    nowMs = Date.now(),
    socialV2Paused = false,
    dshReady = true,
    isChannelOnline = true,
    isOwnerBusy = false,
    hasDueAlarm = false,
    isTogetherRoomActive = false,
    leases = null,
    circadianStatus = null,
  } = {}) {
    if (Number(driveState?.kill_switch) === 1) {
      return block('tier1', 'gate_t1_kill_switch', '全局急停已激活', false);
    }
    if (cfg?.enabled === false || cfg?.paused === true || socialV2Paused) {
      return block('tier1', 'gate_t1_paused', socialV2Paused ? '全局 AI 已暂停' : (cfg?.enabled === false ? '自驱总开关关闭' : '自驱已暂停'), false);
    }
    if (!dshReady) {
      return block('tier1', 'gate_t1_not_ready', '主对话引擎未就绪', false);
    }
    if ((lane === 'private' || lane === 'ncm_passive' || lane === 'ncm_together' || lane === 'group') && !isChannelOnline) {
      return block('tier1', 'gate_t1_channel_offline', '目标聊天通道离线', false);
    }
    if ((lane === 'private' || lane === 'ncm_passive' || lane === 'ncm_together') && isOwnerBusy) {
      return block('tier1', 'gate_t1_owner_busy', '主会话正在处理消息，暂不抢锁', false);
    }

    // 一起听活跃陪听豁免常规作息/冷却/谷底拦截，仅受急停、离线、会话忙保护
    if (lane === 'ncm_together' && isTogetherRoomActive) {
      return { allowed: true, tier: 'pass', reasonCode: 'pass_ncm_together', label: '一起听陪听通道放行', remainMin: 0, canBypassByAlarm: true };
    }

    const activeLeases = Array.isArray(leases) ? leases : repo.listActiveLeases(nowMs);
    const hardLease = activeLeases.find((l) => (l.busy_hint || l.busyHint) === 'hard' && Number(l.expires_at_ms || l.expiresAt) > nowMs);
    if (hardLease && !hasDueAlarm) {
      const rem = Math.max(1, Math.ceil((Number(hardLease.expires_at_ms || hardLease.expiresAt) - nowMs) / 60_000));
      return block('tier1', 'gate_t1_hard_lease', `硬免打扰租约生效：${hardLease.scene || hardLease.kind}（剩 ${rem}m）`, true, rem);
    }

    const lastUserAt = Number(driveState?.last_user_chat_at_ms) || 0;
    if (lane !== 'group' && lastUserAt > 0 && (nowMs - lastUserAt) < 3 * 60_000 && !hasDueAlarm) {
      const rem = Math.max(1, Math.ceil((3 * 60_000 - (nowMs - lastUserAt)) / 60_000));
      return block('tier1', 'gate_t1_user_chatting', `主人刚互动完，让行保护中（剩 ${rem}m）`, true, rem);
    }

    const isExplicitSleep = Number(driveState?.is_sleeping) === 1;
    if (isExplicitSleep && !hasDueAlarm) {
      return block('tier1', 'gate_t1_explicit_sleep', '晚安休眠模式中（显式入睡）', true);
    }

    const goodnightAt = Number(driveState?.owner_goodnight_at_ms) || 0;
    const goodnightGuardHours = Number(cfg?.sleepAndAlarms?.goodnightGuardHours ?? 3);
    const goodnightGuardMs = Number.isFinite(goodnightGuardHours) && goodnightGuardHours > 0 ? goodnightGuardHours * 3600_000 : 0;
    if (goodnightAt > 0 && goodnightGuardMs > 0 && (nowMs - goodnightAt) >= 0 && (nowMs - goodnightAt) < goodnightGuardMs && !hasDueAlarm) {
      const rem = Math.max(1, Math.ceil((goodnightGuardMs - (nowMs - goodnightAt)) / 60_000));
      return block('tier1', 'gate_t1_goodnight_guard', `晚安后短窗口静默保护中（剩 ${rem}m）`, true, rem);
    }

    const slot = resolveCurrentSlot(cfg, nowMs);
    const tempUnlocked = Number(driveState?.temp_unlock_until_ms) > nowMs;
    if (slot.tierKey === 'sleep' && !cfg?.nightOwlMode && !tempUnlocked && !hasDueAlarm) {
      return block('tier1', 'gate_t1_slot_sleep', `当前时段「${slot.slot?.name || '深夜'}」为休眠档`, true);
    }

    const circ = circadianStatus || getCircadianStatus(nowMs);
    const borbely = computeBorbelyCircadian({ nowMs, circadianStatus: circ, cfg, driveState });
    if (borbely.blockedBySleepValley && !hasDueAlarm) {
      return block('tier1', 'gate_t1_sleep_valley', `处于学习睡眠谷底（${Math.floor(borbely.sleepStartHour)}:00-${Math.floor(borbely.sleepEndHour)}:00）`, true);
    }
    if (borbely.inWakeGrace && !hasDueAlarm && lane === 'private') {
      return block('tier1', 'gate_t1_wake_grace', `起床宽限期剩余 ${borbely.wakeGraceRemainMin} 分钟`, true, borbely.wakeGraceRemainMin);
    }

    const energyPct = Math.round((Number(driveState?.social_energy ?? 0.88)) * 100);
    if (energyPct <= 10 && !hasDueAlarm) {
      return block('tier1', 'gate_t1_low_energy', `社交精力见底（${energyPct}%），强制休整回血`, true);
    }

    return { allowed: true, tier: 'pass', reasonCode: 'pass', label: 'Tier 1 硬安全放行', remainMin: 0, borbely, energyPct };
  }

  function evaluateTier2Lane({ cfg, lane, nowMs = Date.now(), hasDueAlarm = false } = {}) {
    const dk = get4amBeijingDayKey(nowMs);
    const q = repo.getQuotaRow(lane, dk);
    const laneCfg = cfg?.lanes?.[lane] || {};

    if (laneCfg.enabled === false) {
      return block('tier2', `gate_t2_${lane}_disabled`, `车道 ${lane} 已关闭`, false);
    }
    if (Number(q.platform_cooldown_until_ms) > nowMs) {
      const rem = Math.max(1, Math.ceil((q.platform_cooldown_until_ms - nowMs) / 60_000));
      return block('tier2', 'gate_t1_platform_cooldown', `平台拒收熔断保护中（剩 ${rem}m）`, false, rem);
    }
    if (hasDueAlarm && lane === 'private') {
      return { allowed: true, tier: 'pass', reasonCode: 'pass_due_alarm', label: '到期闹钟/约定直通', quota: q };
    }
    if (Number(q.cooldown_until_ms) > nowMs) {
      const rem = Math.max(1, Math.ceil((q.cooldown_until_ms - nowMs) / 60_000));
      return block('tier2', `gate_t2_${lane}_cooldown`, `${laneLabel(lane)}冷却中（剩 ${rem}m）`, false, rem);
    }
    const cap = Number(laneCfg.dailyCap) || 0;
    const used = (Number(q.sent_count) || 0) + (Number(q.inflight_count) || 0);
    if (cap > 0 && used >= cap) {
      return block('tier2', `gate_t2_${lane}_daily_cap`, `${laneLabel(lane)}已达今日配额上限（${used}/${cap}）`, false);
    }
    return { allowed: true, tier: 'pass', reasonCode: 'pass', label: `${laneLabel(lane)}配额充足（${used}/${cap || '不限'}）`, quota: q };
  }

  function evaluateTier3Soft({ cfg, driveState, lane = 'private', nowMs = Date.now(), hasDueAlarm = false, leases = null } = {}) {
    if (hasDueAlarm) {
      return { allowed: true, tier: 'pass', reasonCode: 'pass_due_alarm', label: '到期约定穿透软退避', remainMin: 0 };
    }
    if (lane === 'private') {
      const backoff = resolveBackoffParams(driveState?.unanswered_count, cfg);
      if (backoff.paused) {
        return block('tier3', 'gate_t3_unanswered_pause', `连续 ${backoff.level} 条未回，读空气软休眠中（等待主人开口或跨日自动清零）`, true);
      }
      const activeLeases = Array.isArray(leases) ? leases : repo.listActiveLeases(nowMs);
      const softLease = activeLeases.find((l) => (l.busy_hint || l.busyHint) === 'soft' && l.kind !== 'sleep' && Number(l.expires_at_ms || l.expiresAt) > nowMs);
      if (softLease) {
        const rem = Math.max(1, Math.ceil((Number(softLease.expires_at_ms || softLease.expiresAt) - nowMs) / 60_000));
        return block('tier3', 'gate_t3_soft_busy_lease', `软忙碌租约生效：${softLease.scene || softLease.kind}（剩 ${rem}m）`, true, rem);
      }
    }
    if (lane === 'surf') {
      const backoff = resolveBackoffParams(driveState?.unanswered_count, cfg);
      if (backoff.paused) {
        const pendingCount = repo.listOutbox({ includeDone: false, limit: 10, nowMs }).length;
        if (pendingCount >= 3) {
          return block('tier3', 'gate_t3_surf_outbox_full', `私聊已暂停且信箱已积压 ${pendingCount} 条念头，暂停冲浪防刷爆`, false);
        }
      }
    }
    return { allowed: true, tier: 'pass', reasonCode: 'pass', label: 'Tier 3 软门卫放行', remainMin: 0 };
  }

  function evaluateAll({
    cfg,
    driveState,
    lane = 'private',
    nowMs = Date.now(),
    socialV2Paused = false,
    dshReady = true,
    isChannelOnline = true,
    isOwnerBusy = false,
    hasDueAlarm = false,
    isTogetherRoomActive = false,
    circadianStatus = null,
  } = {}) {
    const leases = repo.listActiveLeases(nowMs);
    const t1 = evaluateTier1Hard({
      cfg, driveState, lane, nowMs, socialV2Paused, dshReady, isChannelOnline,
      isOwnerBusy, hasDueAlarm, isTogetherRoomActive, leases, circadianStatus,
    });
    if (!t1.allowed) return { ...t1, tier1: t1, tier2: null, tier3: null };

    if (lane === 'ncm_together') {
      return { ...t1, tier1: t1, tier2: { allowed: true, label: '一起听陪听豁免' }, tier3: { allowed: true, label: '放行' } };
    }

    const t2 = evaluateTier2Lane({ cfg, lane, nowMs, hasDueAlarm });
    if (!t2.allowed) return { ...t2, tier1: t1, tier2: t2, tier3: null };

    const t3 = evaluateTier3Soft({ cfg, driveState, lane, nowMs, hasDueAlarm, leases });
    if (!t3.allowed) return { ...t3, tier1: t1, tier2: t2, tier3: t3 };

    return {
      allowed: true,
      tier: 'pass',
      reasonCode: 'pass',
      label: '三层门卫全部放行',
      remainMin: 0,
      tier1: t1,
      tier2: t2,
      tier3: t3,
      borbely: t1.borbely,
      quota: t2.quota,
    };
  }

  // ── 群聊空气护栏（60s 内本群连发 >= maxTurns 轮则触发收口冷却 150s）
  function checkGroupAirGuard(groupKey, cfg, nowMs = Date.now()) {
    const gCfg = cfg?.lanes?.group || {};
    const winMs = (Number(gCfg.airGuardWindowSec) || 60) * 1000;
    const maxTurns = Math.max(1, Number(gCfg.airGuardMaxTurns) || 3);
    const cdMs = (Number(gCfg.airGuardCooldownSec) || 150) * 1000;

    const entry = groupTurnWindow.get(groupKey) || { tsList: [], cooldownUntil: 0 };
    if (entry.cooldownUntil > nowMs) {
      return { allowed: false, remainSec: Math.ceil((entry.cooldownUntil - nowMs) / 1000) };
    }
    entry.tsList = entry.tsList.filter((t) => (nowMs - t) <= winMs);
    if (entry.tsList.length >= maxTurns) {
      entry.cooldownUntil = nowMs + cdMs;
      groupTurnWindow.set(groupKey, entry);
      return { allowed: false, remainSec: Math.ceil(cdMs / 1000), triggered: true };
    }
    return { allowed: true, remainSec: 0 };
  }

  function recordGroupReplyTurn(groupKey, nowMs = Date.now()) {
    const entry = groupTurnWindow.get(groupKey) || { tsList: [], cooldownUntil: 0 };
    entry.tsList.push(nowMs);
    if (entry.tsList.length > 20) entry.tsList.splice(0, entry.tsList.length - 20);
    groupTurnWindow.set(groupKey, entry);
  }

  // ── skip_streak：模型连续 2 次主动放弃同一自愿类目 → 冷却 120 分钟
  function isCategorySkipCooling(category, driveState, nowMs = Date.now()) {
    if (!category) return false;
    const map = safeJsonParse(driveState?.skip_streak_json, {});
    const info = map?.[category];
    return Boolean(info && Number(info.cooldownUntil) > nowMs);
  }

  function recordCategoryDecision(category, chosenSilence, cfg, nowMs = Date.now()) {
    if (!category) return;
    const ds = repo.getDriveState();
    const map = safeJsonParse(ds?.skip_streak_json, {});
    if (!chosenSilence) {
      if (map[category]) {
        delete map[category];
        repo.patchDriveState({ skip_streak_json: JSON.stringify(map) }, nowMs);
      }
      return;
    }
    const prev = map[category] || { streak: 0, cooldownUntil: 0 };
    const streak = (Number(prev.streak) || 0) + 1;
    const cdMin = Number(cfg?.judge?.skipCooldownMin) || 120;
    map[category] = {
      streak,
      cooldownUntil: streak >= 2 ? (nowMs + cdMin * 60_000) : 0,
    };
    repo.patchDriveState({ skip_streak_json: JSON.stringify(map) }, nowMs);
  }

  // ── 活动租约 & 场景抓包（融合 scene-watch-hooks.js，保留群冷点 + 10s 私聊质问双阶段）
  function registerOwnerMessageLeases(msgText, cfg, nowMs = Date.now()) {
    const clean = String(msgText || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const created = [];

    const seMode = String(cfg?.sceneExpectation?.mode || (cfg?.sleepAndAlarms?.sceneWatchEnabled === false ? 'off' : 'full'));
    if (seMode !== 'off' && cfg?.sleepAndAlarms?.sceneWatchEnabled !== false) {
      const hook = detectSceneWatchFromOwnerMessage(clean, nowMs, {
        goodnightKeywords: cfg?.sleepAndAlarms?.goodnightKeywords || [],
        workDurationMin: Number(cfg?.sceneExpectation?.workPromiseDurationMin) || 120,
        brbDefaultMinutes: Number(cfg?.sceneExpectation?.brbDefaultMinutes) || 30,
      });
      if (hook) {
        const lease = repo.upsertLease({
          leaseKey: `scene:${hook.kind}`,
          kind: hook.kind,
          busyHint: hook.kind === 'sleep' ? 'soft' : (hook.kind === 'away' || hook.kind === 'work' ? 'soft' : 'none'),
          scene: hook.scene,
          expectedChannels: hook.expectedChannels,
          source: hook.source || 'owner_msg',
          maxTriggers: hook.maxTriggers,
          cooldownMs: hook.cooldownMs,
          createdAtMs: nowMs,
          expiresAtMs: hook.expiresAt,
        }, nowMs);
        created.push(rowToLeaseObj(lease));
      }
    }

    // 忙碌软租约（替代死板 50m/125m 硬截断，TTL 自动过期 + 发消息即刻提前释放）
    const shortHit = SHORT_BUSY_LEASE_RE.exec(clean);
    const focusHit = FOCUS_BUSY_LEASE_RE.exec(clean);
    if (shortHit) {
      created.push(rowToLeaseObj(repo.upsertLease({
        leaseKey: 'busy:short',
        kind: 'busy',
        busyHint: 'soft',
        scene: shortHit[0],
        expectedChannels: inferExpectedChannelsFromScene(clean, 'away'),
        source: 'busy_regex',
        maxTriggers: 1,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 45 * 60_000,
      }, nowMs)));
    } else if (focusHit) {
      created.push(rowToLeaseObj(repo.upsertLease({
        leaseKey: 'busy:focus',
        kind: 'busy',
        busyHint: 'soft',
        scene: focusHit[0],
        expectedChannels: inferExpectedChannelsFromScene(clean, 'away'),
        source: 'busy_regex',
        maxTriggers: 1,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 105 * 60_000,
      }, nowMs)));
    }

    return created;
  }

  /**
   * 5 分钟追问窗口防误删续期：
   * 若刚挂了 brb/work/away 报备，而主人紧接着回复了具体时长（如「半小时」「45分钟」「到四点」），
   * 原地更新租约过期时间并保留租约，避免被普通“主人回消息解绑租约”逻辑误删。
   */
  function tryExtendRecentLeaseDuration(msgText, nowMs = Date.now()) {
    const clean = String(msgText || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 60 || isReturnFromBrbMessage(clean)) {
      return { extended: false };
    }
    const durMin = parseOwnerDurationMinutes(clean, nowMs);
    if (!(durMin >= 5)) return { extended: false };
    const active = repo.listActiveLeases(nowMs)
      .filter((l) => (l.kind === 'brb' || l.kind === 'work' || l.kind === 'away') && (nowMs - Number(l.created_at_ms)) <= 5 * 60_000)
      .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms));
    const target = active[0];
    if (!target) return { extended: false };
    const baseAt = Number(target.created_at_ms) || nowMs;
    const nextExp = Math.max(nowMs + 5 * 60_000, baseAt + durMin * 60_000);
    const cleanSceneBase = String(target.scene || '').replace(/（约定约\d+分钟）$/, '');
    const nextScene = `${cleanSceneBase}（约定约${durMin}分钟）`.slice(0, 100);
    const updated = repo.extendLeaseDuration(target.lease_id, {
      expiresAtMs: nextExp,
      scene: nextScene,
      source: 'owner_confirmed',
    });
    return {
      extended: Boolean(updated),
      durationMin: durMin,
      lease: rowToLeaseObj(updated),
    };
  }

  function registerAlarmLease(alarmRow, nowMs = Date.now()) {
    const hook = buildSceneWatchFromAlarm({
      id: alarmRow.alarm_id,
      kind: alarmRow.kind,
      tier: alarmRow.tier,
      title: alarmRow.title,
      nextFireAt: alarmRow.next_fire_at_ms,
    }, nowMs);
    if (!hook) return null;
    const saved = repo.upsertLease({
      leaseKey: `alarm:${alarmRow.alarm_id}`,
      kind: hook.kind,
      busyHint: 'none',
      scene: hook.scene,
      expectedChannels: hook.expectedChannels,
      linkedAlarmId: alarmRow.alarm_id,
      source: 'bot_alarm',
      maxTriggers: hook.maxTriggers,
      cooldownMs: hook.cooldownMs,
      createdAtMs: nowMs,
      expiresAtMs: hook.expiresAt,
    }, nowMs);
    return rowToLeaseObj(saved);
  }

  function evaluateCrossChannelActivity({ channel = 'unknown', actionText = '', nowMs = Date.now(), isGoodnightText = false } = {}) {
    const rows = repo.listActiveLeases(nowMs).filter((r) => r.kind !== 'busy');
    if (!rows.length) return { matched: false, skippedReason: 'no_active_hook' };
    const hooks = rows.map(rowToLeaseObj);
    const res = evaluateSceneWatchActivity({
      hooks,
      channel,
      actionText,
      nowMs,
      isGoodnightText,
    });
    if (!res.matched || !res.hook) return { matched: false, skippedReason: res.skippedReason || 'no_match' };

    const nextStatus = res.isSleepBust ? 'cancelled' : 'active';
    repo.updateLeaseAfterTrigger(res.hook.id, { actionText: res.actionText, status: nextStatus, nowMs });
    return {
      matched: true,
      busted: true,
      isSleepBust: Boolean(res.isSleepBust),
      hook: res.hook,
      elapsedMin: res.elapsedMin,
      channel: res.channel,
      actionText: res.actionText,
    };
  }

  return {
    evaluateTier1Hard,
    evaluateTier2Lane,
    evaluateTier3Soft,
    evaluateAll,
    checkGroupAirGuard,
    recordGroupReplyTurn,
    isCategorySkipCooling,
    recordCategoryDecision,
    registerOwnerMessageLeases,
    tryExtendRecentLeaseDuration,
    registerAlarmLease,
    evaluateCrossChannelActivity,
  };
}

function block(tier, reasonCode, label, canBypassByAlarm = false, remainMin = 0) {
  return {
    allowed: false,
    tier,
    reasonCode,
    label,
    remainMin,
    canBypassByAlarm,
  };
}

function laneLabel(lane) {
  const map = {
    private: '私聊主动',
    scene_expectation: '场景期望查岗',
    ncm_passive: '网易云被动',
    ncm_together: '一起听陪听',
    group: '群聊主动',
    surf: '后台冲浪',
  };
  return map[lane] || lane;
}
