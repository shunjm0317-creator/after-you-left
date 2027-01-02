/**
 * 自驱系统中心 v3.0 · 单核排他心跳调度器与 SSE 遥测总线 (src/autonomy/heartbeat-scheduler.js)
 *
 * 职责：
 * - 60s（可配）0-Token 本地心跳 + 硬并发锁 = 1（绝不并发打架）
 * - 威布尔风险率随机抽签触发私聊主动关怀（高档中位 ~22m）
 * - 网易云双轨分流：一起听房间活跃陪听豁免 2 条/天限制；独自听歌走 60s 防抖 + 2 条/4am + 45m 冷却 + 25% 概率 + 余韵原位聚合
 * - 主人消息最高优即时抢占（立即中断后台抖音/B站 + 解除忙碌软租约 + 睡眠谷底临时破锁 3h）
 * - 内置轻量 SSE 发布订阅总线（heartbeat / gate_status / outbox_delta / audit_event）
 */
import {
  computeBorbelyCircadian,
  evaluateWeibullDrive,
  get4amBeijingDayKey,
  getBeijingParts,
  isHourInRange,
  markProactiveRepliedOnIncoming,
  recordProactiveSentAttempt,
} from './drive-engine.js';
import {
  detectFarewellSignal,
  evolveSocialEnergy,
  extractTransientUserState,
  getActiveTransientUserState,
} from '../autonomy-v20.js';
import { rowToAlarmObj, rowToOutboxObj } from './outbox-planner.js';
import { rowToLeaseObj } from './gatekeeper.js';
import {
  buildZoneCCompanionScene,
  judgeProactiveDraft,
  summarizeSurfHighlight,
} from './compose-and-judge.js';
import { createExpectationWatch, rowToNotebookObj } from './expectation-watch.js';
import { classifyOwnerPrivateTextMoodEvent } from './mood-engine.js';

export function createHeartbeatScheduler({
  repo,
  gatekeeper,
  planner,
  getCfg = () => ({}),
  getSocialV2 = () => ({ paused: false, conversations: new Map() }),
  getCurrentMode = () => 'reserved2',
  getDshReady = () => false,
  getSocialV2State = () => null,
  isSessionAllowed = () => false,
  isConversationBusyV2 = () => false,
  ensureWakeableV2 = () => {},
  sendWakePromptV2 = async () => {},
  getDouyinWatch = () => null,
  getBiliRuntime = () => null,
  getBiliClient = () => null,
  triggerBiliRoamShare = null,
  getNcmTogether = () => null,
  getCompanionState = () => null,
  getDailyScheduleSlot = () => null,
  getSqliteMemory = () => null,
  getPetScreenWatch = () => null,
  getPerceptionHub = () => null,
  getXWatchAndReader = () => null,
  getDouyinPersonal = () => null,
  moodEngine = null,
  unifiedSurfEngine = null,
  surfMemeEngine = null,
  getPublicInterestSeeds = () => ({ seeds: [] }),
  semanticAux = null,
  nightReflection = null,
  pendingNcmEventByKey = null,
  convKey = (kind, id, plat = 'qq') => `${plat}:${kind}:${id}`,
  randomFn = () => Math.random(),
  log = () => {},
} = {}) {
  let heartbeatTimer = null;
  let ncmDebounceTimer = null;
  let pendingNcmSoloPayload = null;
  let evaluating = false;
  let activeSlot = null; // { actionId, label, startedAt, abortController }
  let lastHeartbeatAt = 0;
  let lastMemeSweepAt = 0;
  let lastDecisionSummary = 'v3 单核引擎已就绪，等待首次节律评估';
  let lastInDayKey = get4amBeijingDayKey();

  // 当前待发主动回合内存上下文（不破坏旧 socialV2.conversations 对象结构）
  const silencedPromiseUntil = new Map();
  const activeProactiveTurn = {
    active: false,
    sessionKey: '',
    category: '',
    eventLabel: '',
    outboxId: '',
    promiseId: '',
    specialDayTag: '',
    quotaDayKey: '',
    lane: 'private',
    pendingAlarmId: '',
    forceTestWake: false,
    mRec: 1.0,
    startedAt: 0,
    initialUnansweredCount: null,
  };
  let activeExpectationWakeKey = '';
  let lastProactiveSentSnapshot = {
    sessionKey: '',
    unansweredCount: 0,
    hadExpectation: false,
    atMs: 0,
  };

  const expectationWatch = createExpectationWatch({
    repo,
    onBroadcast: (ev, payload) => broadcast(ev, payload),
  });

  function listTrulyDuePromises(scope, nowMs = Date.now()) {
    const mem = getSqliteMemory();
    if (!scope || typeof mem?.listDuePromises !== 'function') return [];
    const raw = mem.listDuePromises({ scope, nowMs, limit: 5 });
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => {
      if (!p) return false;
      const st = String(p.status || 'open').toLowerCase();
      if (st !== 'open' && st !== 'pending') return false;
      const dueMs = Number(p.due_at_ms ?? p.dueAtMs ?? p.due_at ?? p.dueAt ?? 0);
      if (!Number.isFinite(dueMs) || dueMs <= 0 || dueMs > nowMs) return false;
      const pid = String(p.promise_id ?? p.id ?? '');
      if (pid && (Number(silencedPromiseUntil.get(pid)) || 0) > nowMs) return false;
      return true;
    });
  }

  // SSE 实时推送订阅者
  const sseListeners = new Set();
  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    sseListeners.add(fn);
    return () => { sseListeners.delete(fn); };
  }
  function broadcast(event, payload) {
    for (const fn of sseListeners) {
      try { fn(event, payload); } catch {}
    }
  }

  function safeJson(raw, fb) {
    if (raw && typeof raw !== 'string') return raw;
    try { return JSON.parse(String(raw || '')); } catch { return fb; }
  }

  function getCircadianStatus(nowMs = Date.now()) {
    try { return getSqliteMemory()?.circadian?.getStatus?.(nowMs) || null; } catch { return null; }
  }

  function isOwnerBusy() {
    const k = planner.resolveOwnerTargetKey();
    if (!k) return false;
    const st = getSocialV2()?.conversations?.get?.(k);
    return Boolean(st && isConversationBusyV2(k, st));
  }

  function sleepWithAbort(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) { resolve('aborted'); return; }
      const timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve('timeout');
      }, Math.max(50, ms));
      timer.unref?.();
      function onAbort() {
        clearTimeout(timer);
        resolve('aborted');
      }
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }

  function maybeResetDailyUnanswered(nowMs) {
    const today = get4amBeijingDayKey(nowMs);
    if (today !== lastInDayKey) {
      lastInDayKey = today;
      const ds = repo.getDriveState();
      if ((Number(ds.unanswered_count) || 0) > 0) {
        repo.patchDriveState({ unanswered_count: 0, consecutive_silent: 0 }, nowMs);
        const ev = repo.appendAudit({
          eventType: 'reset',
          lane: 'private',
          reasonCode: 'daily_4am_soft_reset',
          message: '跨 4am 自然日界，自动清零昨日未回计数与软退避状态',
          nowMs,
        });
        broadcast('audit_event', ev);
      }
    }
  }

  function tickSocialEnergy(nowMs, isSleeping) {
    const ds = repo.getDriveState();
    const prevAt = Number(ds.last_energy_at_ms) || nowMs;
    if ((nowMs - prevAt) < 8 * 60_000) return ds;
    const nextE = evolveSocialEnergy({
      prevSocial: Number(ds.social_energy ?? 0.88),
      lastUpdatedAt: prevAt,
      nowTs: nowMs,
      isSleeping,
      onTurn: false,
    });
    return repo.patchDriveState({ social_energy: nextE, last_energy_at_ms: nowMs }, nowMs);
  }

  function confirmPendingSleepIfDue(nowMs = Date.now()) {
    const mem = getSqliteMemory();
    try { mem?.circadian?.probeSystemBootWake?.(nowMs); } catch {}
    const res = mem?.circadian?.confirmPendingSleepIfDue?.(nowMs);
    if (!res?.confirmed) return { ok: true, confirmed: false };
    repo.cancelLeasesByKind(['sleep']);
    enterSleepMode('1 小时无跨通道活跃，待确认入睡自动升级为正式已睡', {}, nowMs);
    return { ok: true, confirmed: true };
  }

  function enterSleepMode(reason = '进入休眠', { alarmDelayMin = 0, targetTime = '', tier = 'low', title = '早安催醒' } = {}, nowMs = Date.now()) {
    const cfg = repo.getConfigRecord().config;
    const prevDs = repo.getDriveState();
    const existingMorning = repo.listActiveAlarms().filter((a) => a.kind === 'morning');
    for (const a of existingMorning) repo.cancelAlarm(a.alarm_id);
    const prevGn = Number(prevDs?.owner_goodnight_at_ms) || 0;
    const keepGn = prevGn > 0 && (nowMs - prevGn) >= 0 && (nowMs - prevGn) < 3 * 3600_000 ? prevGn : nowMs;
    repo.patchDriveState({
      is_sleeping: 1,
      sleep_entered_at_ms: nowMs,
      owner_goodnight_at_ms: keepGn,
      morning_alarm_sent: 0,
      temp_unlock_until_ms: 0,
    }, nowMs);
    try { getSqliteMemory()?.circadian?.recordSleepEnter?.(nowMs, reason); } catch {}
    const delayMin = Number(alarmDelayMin) > 0 ? Number(alarmDelayMin) : Math.round((Number(cfg.sleepAndAlarms?.sleepAlarmHours) || 6) * 60);
    const created = planner.createAlarm({
      kind: 'morning',
      tier: ['low', 'mid', 'high'].includes(tier) ? tier : 'low',
      title: title || '早安催醒',
      delayMin: targetTime ? 0 : delayMin,
      targetTime,
    });
    repo.patchDriveState({ wake_up_at_ms: created.alarm?.nextFireAt || 0 }, nowMs);
    const ev = repo.appendAudit({ eventType: 'sleep', lane: 'private', reasonCode: 'enter_sleep', message: `${reason} → 早安闹钟已设`, nowMs });
    broadcast('audit_event', ev);
    broadcast('heartbeat', getLiveSnapshot(nowMs));
    return { ok: true, wakeUpAt: created.alarm?.nextFireAt || 0, alarm: created.alarm };
  }

  function cancelSleepMode(reason = '解除休眠', { resetUnanswered = false, clearGoodnightGuard = false } = {}, nowMs = Date.now()) {
    const existingMorning = repo.listActiveAlarms().filter((a) => a.kind === 'morning');
    for (const a of existingMorning) repo.cancelAlarm(a.alarm_id);
    repo.cancelLeasesByKind(['sleep']);
    const patch = {
      is_sleeping: 0,
      last_woke_up_at_ms: nowMs,
      wake_up_at_ms: 0,
      morning_alarm_sent: 0,
    };
    if (resetUnanswered || clearGoodnightGuard) {
      patch.owner_goodnight_at_ms = 0;
    }
    if (resetUnanswered) {
      patch.unanswered_count = 0;
      patch.consecutive_silent = 0;
      patch.kill_switch = 0;
    }
    repo.patchDriveState(patch, nowMs);
    try { getSqliteMemory()?.circadian?.recordWakeNow?.(nowMs, reason); } catch {}
    const ev = repo.appendAudit({ eventType: 'sleep', lane: 'private', reasonCode: resetUnanswered ? 'wake_reset' : 'cancel_sleep', message: `${reason} → 已恢复正常节律`, nowMs });
    broadcast('audit_event', ev);
    broadcast('heartbeat', getLiveSnapshot(nowMs));
    return { ok: true };
  }

  function setKillSwitch(enabled, nowMs = Date.now()) {
    const flag = enabled ? 1 : 0;
    repo.patchDriveState({ kill_switch: flag }, nowMs);
    if (flag && activeSlot) {
      try { activeSlot.abortController?.abort?.(); } catch {}
    }
    const ev = repo.appendAudit({
      eventType: 'gate',
      lane: 'global',
      reasonCode: flag ? 'kill_switch_on' : 'kill_switch_off',
      message: flag ? '已触发全局急停（Kill Switch），所有后台自主行为立即中止' : '已解除全局急停，恢复自驱调度',
      nowMs,
    });
    broadcast('audit_event', ev);
    broadcast('heartbeat', getLiveSnapshot(nowMs));
    return { ok: true, killSwitch: Boolean(flag) };
  }

  // ── 动作执行：私聊 / 抖音 / B站 / 群聊
  async function dispatchOwnerPrivateWake({ targetKey, cfg, force = false, duePromiseWake = false, specificThoughtId = '', nowMs = Date.now() }) {
    const ds = repo.getDriveState();
    const dayKey = get4amBeijingDayKey(nowMs);
    const laneCfg = cfg.lanes?.private || {};
    const isDueWake = Boolean(duePromiseWake && !force);

    let claimed = null;
    if (specificThoughtId) {
      const targetRow = repo.listOutbox({ includeDone: true, limit: 40, nowMs }).find((r) => r.thought_id === specificThoughtId);
      if (targetRow) {
        repo.transitionThought(targetRow.thought_id, 'attempted', { nowMs });
        claimed = targetRow;
      }
    } else if (!force) {
      claimed = repo.claimNextThought(nowMs);
    }

    const res = force
      ? { ok: true, dayKey }
      : repo.reserveQuota('private', { dailyCap: laneCfg.dailyCap, cooldownMin: laneCfg.cooldownMin, bypassCooldown: isDueWake, nowMs });
    if (!res.ok) {
      if (claimed) repo.transitionThought(claimed.thought_id, 'failed', { error: res.reasonCode, nowMs });
      return { ok: false, skipped: true, reasonCode: res.reasonCode, reason: res.reasonCode };
    }

    const duePromises = listTrulyDuePromises(targetKey, nowMs);
    const weibull = evaluateWeibullDrive({ nowMs, cfg, driveState: ds, circadianStatus: getCircadianStatus(nowMs), activeThoughts: repo.listOutbox({ includeDone: false, nowMs }) });
    const rawPid = duePromises[0]?.promise_id ?? duePromises[0]?.id ?? claimed?.promise_id ?? '';

    activeProactiveTurn.active = true;
    activeProactiveTurn.sessionKey = targetKey;
    activeProactiveTurn.outboxId = claimed?.thought_id || '';
    activeProactiveTurn.promiseId = (rawPid === '' || rawPid === 0 || rawPid === '0' || rawPid === null || rawPid === undefined) ? '' : String(rawPid);
    activeProactiveTurn.quotaDayKey = res.dayKey || dayKey;
    activeProactiveTurn.lane = 'private';
    activeProactiveTurn.forceTestWake = Boolean(force);
    activeProactiveTurn.mRec = weibull.mRec || 1.0;
    activeProactiveTurn.startedAt = nowMs;
    activeProactiveTurn.initialUnansweredCount = Math.max(0, Number(ds.unanswered_count) || 0);

    try {
      const st = getSocialV2State(targetKey);
      if (st) ensureWakeableV2(st, { key: targetKey });
      await sendWakePromptV2(targetKey, 'proactiveCheck');
      const reasonCode = force ? 'manual_wake_now' : (isDueWake ? 'due_promise_fired_private' : 'weibull_fired_private');
      const triggerMsg = force
        ? '手动触发 → 唤醒 AGY 主会话起草私聊'
        : (isDueWake
          ? '到期约定直通触发 → 唤醒 AGY 主会话起草私聊'
          : `威布尔抽签命中 (p=${(weibull.pFire * 100).toFixed(1)}%, T_eff=${weibull.tEffectiveMin}m) → 唤醒 AGY 主会话起草私聊`);
      repo.appendAudit({
        eventType: 'triggered',
        lane: 'private',
        reasonCode,
        message: triggerMsg,
        nowMs,
      });
      broadcast('audit_event', { lane: 'private', reasonCode });
      return { ok: true, triggered: true, targetKey, outboxId: activeProactiveTurn.outboxId };
    } catch (err) {
      if (!force) repo.rollbackQuota('private', { dayKey: res.dayKey, platformError: true, nowMs });
      if (claimed) repo.transitionThought(claimed.thought_id, 'failed', { error: err?.message ?? 'wake_error', nowMs });
      activeProactiveTurn.active = false;
      activeProactiveTurn.forceTestWake = false;
      activeProactiveTurn.outboxId = '';
      activeProactiveTurn.promiseId = '';
      log(`[autonomy-v3] 私聊唤醒异常: ${err?.message ?? err}`);
      return { ok: false, error: err?.message ?? String(err) };
    }
  }

  async function executeSurfAction(kind, cfg, signal, { manual = false } = {}) {
    const nowMs = Date.now();
    const surfCfg = cfg.lanes?.surf || {};
    const plat = ['douyin', 'bili', 'x'].includes(kind) ? kind : 'douyin';
    const platLane = `surf:${plat}`;
    const platCfg = surfCfg[plat] || {};
    const platDailyCap = Number(platCfg.dailyCap) || 3;

    let globalReserved = null;
    let platReserved = null;
    if (!manual) {
      globalReserved = repo.reserveQuota('surf', {
        dailyCap: Number(surfCfg.dailyCap) || 0,
        cooldownMin: surfCfg.cooldownMin,
        nowMs,
      });
      if (!globalReserved.ok) return { ok: false, skipped: true, reasonCode: globalReserved.reasonCode };

      platReserved = repo.reserveQuota(platLane, {
        dailyCap: platDailyCap,
        cooldownMin: 1,
        bypassCooldown: true,
        nowMs,
      });
      if (!platReserved.ok) {
        repo.rollbackQuota('surf', { dayKey: globalReserved.dayKey, nowMs });
        return { ok: false, skipped: true, reasonCode: platReserved.reasonCode };
      }
    }

    const rollbackAll = ({ platformError = false, platformCooldownMs = 30 * 60_000 } = {}) => {
      const ts = Date.now();
      if (globalReserved) {
        repo.rollbackQuota('surf', { dayKey: globalReserved.dayKey, platformError: false, nowMs: ts });
      }
      if (platReserved) {
        repo.rollbackQuota(platLane, {
          dayKey: platReserved.dayKey,
          platformError,
          immediatePlatformCooldown: platformError,
          platformCooldownMs,
          nowMs: ts,
        });
      } else if (platformError) {
        repo.rollbackQuota(platLane, {
          platformError: true,
          immediatePlatformCooldown: true,
          platformCooldownMs,
          nowMs: ts,
        });
      }
    };

    const commitAll = ({ countAsSent = true, cooldownMin = surfCfg.cooldownMin } = {}) => {
      const ts = Date.now();
      if (globalReserved) {
        repo.commitQuota('surf', { dayKey: globalReserved.dayKey, cooldownMin, countAsSent, nowMs: ts });
      }
      if (platReserved) {
        repo.commitQuota(platLane, { dayKey: platReserved.dayKey, cooldownMin: 1, countAsSent, nowMs: ts });
      }
    };

    const seeds = getPublicInterestSeeds?.(nowMs)?.seeds || [];

    try {
      if (plat === 'douyin') {
        const dy = getDouyinWatch();
        if (!dy || (typeof dy.runBudgetedDouyinSurf !== 'function' && typeof dy.startAutonomousWatch !== 'function')) {
          rollbackAll();
          return { ok: false, skipped: true, reason: '抖音模块未就绪' };
        }
        const budgetPoints = Math.max(2, Math.min(16, Number(platCfg.budgetPoints) || 6));
        const maxSkips = Math.max(3, Math.min(20, Number(platCfg.maxSkips) || 8));
        const maxMin = Math.max(1, Number(platCfg.maxMin ?? surfCfg.douyinMaxMin) || 12);
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'douyin_start',
          message: `独占槽启动「后台刷抖音」（${budgetPoints} 点预算 · 连跳 ${maxSkips} 条熔断）`,
          nowMs,
        });

        let watchedItems = [];
        if (typeof dy.runBudgetedDouyinSurf === 'function') {
          const dyRes = await dy.runBudgetedDouyinSurf({
            budgetPoints,
            maxSkips,
            maxDurationMs: maxMin * 60_000,
            signal,
            nowMs,
          });
          if (!dyRes?.ok && dyRes?.blocked) {
            rollbackAll({ platformError: true, platformCooldownMs: 30 * 60_000 });
            repo.appendAudit({
              eventType: 'surf',
              lane: platLane,
              reasonCode: 'douyin_backoff',
              message: `刷抖音遇阻（${dyRes.reason || 'blocked'}），仅抖音退避 30 分钟不扣配额`,
              nowMs: Date.now(),
            });
            return { ok: false, skipped: true, reason: dyRes.reason || 'douyin_blocked' };
          }
          if (!dyRes?.ok && !(dyRes?.items?.length)) {
            rollbackAll({ platformError: true, platformCooldownMs: 30 * 60_000 });
            return { ok: false, skipped: true, reason: dyRes?.reason || 'douyin_error' };
          }
          watchedItems = Array.isArray(dyRes?.items) ? dyRes.items : [];
        } else {
          const beforeLen = Array.isArray(dy.getWatchSnapshot?.()?.history) ? dy.getWatchSnapshot().history.length : 0;
          await dy.startAutonomousWatch(nowMs);
          const endAt = Date.now() + maxMin * 60_000;
          while (Date.now() < endAt && !signal.aborted) {
            if (!dy.getWatchSnapshot?.()?.runtime?.running) break;
            if ((await sleepWithAbort(Math.min(5000, Math.max(400, endAt - Date.now())), signal)) === 'aborted') break;
          }
          const stopReason = signal.aborted ? '主人发消息即时抢占' : '本轮刷抖音时间到';
          if (dy.getWatchSnapshot?.()?.runtime?.running) {
            await dy.stopAutonomousWatch(stopReason, { pauseBrowser: true }).catch(() => {});
          }
          const hist = Array.isArray(dy.getWatchSnapshot?.()?.history) ? dy.getWatchSnapshot().history : [];
          watchedItems = hist.slice(Math.max(0, beforeLen));
        }

        let pipeRes = null;
        if (unifiedSurfEngine && watchedItems.length > 0) {
          pipeRes = await unifiedSurfEngine.processSurfBatch({
            platform: 'douyin',
            items: watchedItems,
            seeds,
            nowMs: Date.now(),
          });
        } else if (watchedItems.length > 0) {
          const hl = await summarizeSurfHighlight({ platform: 'douyin', items: watchedItems, semanticAux });
          if (hl) {
            const saved = repo.upsertThought({
              sourceKey: hl.sourceKey,
              category: 'douyin_share',
              title: hl.title,
              angle: hl.angle,
              evidence: hl.evidence,
              urgency: 0.55,
              priority: 82,
              ttlMs: 8 * 3600_000,
              nowMs: Date.now(),
            });
            broadcast('outbox_delta', { action: 'upsert', thought: rowToOutboxObj(saved) });
          }
        }
        if (surfMemeEngine && watchedItems.length > 0) {
          void surfMemeEngine.ingestSurfItems({ platform: 'douyin', items: watchedItems, nowMs: Date.now() }).catch(() => {});
        }
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'douyin_done',
          message: `刷抖音完成（看 ${watchedItems.length} 条 · 裁决 ${pipeRes?.shareAction || 'silent_digest'}）`,
          nowMs: Date.now(),
        });
        commitAll({ countAsSent: watchedItems.length > 0, cooldownMin: surfCfg.cooldownMin });
        broadcast('heartbeat', getLiveSnapshot(Date.now()));
        return { ok: true, platform: 'douyin', watched: watchedItems.length, pipeRes };
      }

      if (plat === 'x') {
        const xWatcher = getXWatchAndReader?.();
        if (!xWatcher || typeof xWatcher.runAutonomousXSurf !== 'function') {
          rollbackAll();
          return { ok: false, skipped: true, reason: 'X 自主刷推模块未就绪' };
        }
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'x_surf_start',
          message: `独占槽启动「后台刷 X」（单轮上限 ${Number(platCfg.maxPosts) || 5} 贴）`,
          nowMs,
        });
        const xRes = await xWatcher.runAutonomousXSurf({
          nowMs,
          allowBrowseHome: getCfg?.()?.perception?.socialWatch?.xBrowseHome !== false,
          surfXConfig: platCfg,
          unifiedSurfEngine,
          repo,
          semanticAux,
          signal,
        });
        if (!xRes?.ok) {
          rollbackAll({ platformError: true, platformCooldownMs: 30 * 60_000 });
          repo.appendAudit({
            eventType: 'surf',
            lane: platLane,
            reasonCode: 'x_surf_backoff',
            message: `后台刷 X 受阻（${xRes?.reason || 'error'}），仅 X 退避 30 分钟不扣今日配额`,
            nowMs: Date.now(),
          });
          return { ok: false, skipped: true, reason: xRes?.reason || xRes?.error || 'x_surf_skipped' };
        }
        const actLabel = xRes.action === 'excited_share'
          ? '心境点燃·带图分享'
          : (xRes.action === 'casual_outbox' ? '轻放思绪信箱' : (xRes.action === 'silent_digest' ? '静默留痕' : '无新鲜动态'));
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'x_surf_done',
          message: `后台刷 X 完成（${xRes.sourceLabel || 'X'} · 读 ${xRes.scanned || 0} 贴 · ${actLabel}）`,
          nowMs: Date.now(),
        });
        const countAsSent = Boolean(xRes.scanned > 0 && xRes.action !== 'none');
        commitAll({
          countAsSent,
          cooldownMin: countAsSent ? surfCfg.cooldownMin : Math.min(Number(surfCfg.cooldownMin) || 40, 20),
        });
        broadcast('heartbeat', getLiveSnapshot(Date.now()));
        return { ok: true, platform: 'x', xRes };
      }

      // B 站后台统一预算冲浪（60% 兴趣搜索 + 40% 首页推荐/全站热门去偏 · 6 点预算）
      const biliClient = getBiliClient?.();
      if (biliClient && typeof biliClient.fetchBiliSurfBatch === 'function') {
        const budgetPoints = Math.max(2, Math.min(16, Number(platCfg.budgetPoints) || 6));
        const maxSkips = Math.max(3, Math.min(20, Number(platCfg.maxSkips) || 8));
        const roundIdx = Number(repo.getKv('bili_surf_round_index', nowMs)) || 0;
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'bili_start',
          message: `独占槽启动「后台逛 B 站」（${budgetPoints} 点预算 · 60/40 混合流${roundIdx % 3 === 2 ? ' · 全站热门去偏轮' : ''}）`,
          nowMs,
        });
        const blRes = await biliClient.fetchBiliSurfBatch({
          bCfg: getCfg()?.bilibili || {},
          seeds,
          budgetPoints,
          maxSkips,
          roundIndex: roundIdx,
          randomFn,
          signal,
        });
        if (!blRes?.ok) {
          rollbackAll({ platformError: true, platformCooldownMs: 30 * 60_000 });
          repo.appendAudit({
            eventType: 'surf',
            lane: platLane,
            reasonCode: 'bili_backoff',
            message: `后台逛 B 站受阻（${blRes?.reason || 'error'}），仅 B 站退避 30 分钟不扣配额`,
            nowMs: Date.now(),
          });
          return { ok: false, skipped: true, reason: blRes?.reason || 'bili_error' };
        }
        repo.setKv('bili_surf_round_index', roundIdx + 1, { nowMs: Date.now() });
        const watchedItems = Array.isArray(blRes.items) ? blRes.items : [];
        let pipeRes = null;
        if (unifiedSurfEngine && watchedItems.length > 0) {
          pipeRes = await unifiedSurfEngine.processSurfBatch({
            platform: 'bili',
            items: watchedItems,
            seeds,
            nowMs: Date.now(),
          });
        }
        if (surfMemeEngine && watchedItems.length > 0) {
          void surfMemeEngine.ingestSurfItems({ platform: 'bili', items: watchedItems, nowMs: Date.now() }).catch(() => {});
        }
        repo.appendAudit({
          eventType: 'surf',
          lane: platLane,
          reasonCode: 'bili_done',
          message: `逛 B 站完成（看 ${watchedItems.length} 条 · 耗 ${blRes.tracker?.spent || 0}/${budgetPoints} 点 · 裁决 ${pipeRes?.shareAction || 'silent_digest'}）`,
          nowMs: Date.now(),
        });
        commitAll({ countAsSent: watchedItems.length > 0, cooldownMin: surfCfg.cooldownMin });
        broadcast('heartbeat', getLiveSnapshot(Date.now()));
        return { ok: true, platform: 'bili', watched: watchedItems.length, usedPopularDebias: blRes.usedPopularDebias, pipeRes };
      }

      if (typeof triggerBiliRoamShare !== 'function') {
        rollbackAll();
        return { ok: false, skipped: true, reason: 'B站漫游模块未就绪' };
      }
      repo.appendAudit({ eventType: 'surf', lane: platLane, reasonCode: 'bili_start', message: '独占槽启动「后台逛 B 站」', nowMs });
      const res = await triggerBiliRoamShare(getCfg()?.bilibili || {}, { force: false });
      if (res?.triggered && res?.title) {
        const saved = repo.upsertThought({
          sourceKey: `bili:${String(res.bvid || res.title).slice(0, 40)}`,
          category: 'bili_share',
          title: `逛 B 站看到《${String(res.title).slice(0, 42)}》`,
          angle: '刚逛 B 站刷到个有意思的视频，可以顺口找主人聊聊',
          evidence: { platform: 'bili', rawTitle: res.title, bvid: res.bvid || '' },
          urgency: 0.55,
          priority: 80,
          ttlMs: 8 * 3600_000,
          nowMs: Date.now(),
        });
        broadcast('outbox_delta', { action: 'upsert', thought: rowToOutboxObj(saved) });
      }
      commitAll({ countAsSent: true, cooldownMin: surfCfg.cooldownMin });
      return { ok: true, platform: 'bili', res };
    } catch (err) {
      rollbackAll({ platformError: true, platformCooldownMs: 30 * 60_000 });
      throw err;
    }
  }

  async function triggerSurfNow(platform = 'douyin') {
    const plat = ['douyin', 'bili', 'x'].includes(platform) ? platform : 'douyin';
    const cfg = repo.getConfigRecord().config;
    const label = plat === 'x' ? '手动试刷 X' : (plat === 'douyin' ? '手动试刷抖音' : '手动试刷 B 站');
    return runExclusive(`surf:${plat}`, label, (sig) => executeSurfAction(plat, cfg, sig, { manual: true }));
  }

  async function runExclusive(actionId, label, fn) {
    if (activeSlot) return { ok: false, busy: true, reason: `slot_busy:${activeSlot.actionId}` };
    const ac = new AbortController();
    activeSlot = { actionId, label, startedAt: Date.now(), abortController: ac };
    lastDecisionSummary = `独占执行：${label}`;
    broadcast('heartbeat', getLiveSnapshot(Date.now()));
    try {
      return await fn(ac.signal);
    } catch (err) {
      repo.appendAudit({ eventType: 'error', lane: actionId, reasonCode: 'action_error', message: `${label}异常：${err?.message ?? err}` });
      return { ok: false, error: err?.message ?? String(err) };
    } finally {
      activeSlot = null;
      broadcast('heartbeat', getLiveSnapshot(Date.now()));
    }
  }

  async function evaluateHeartbeat({ force = false, specificThoughtId = '' } = {}) {
    if (activeSlot) return { ok: true, skipped: true, reason: `slot_busy:${activeSlot.actionId}` };
    if (evaluating) return { ok: true, skipped: true, reason: 'evaluating' };
    evaluating = true;
    const nowMs = Date.now();
    try {
      lastHeartbeatAt = nowMs;
      maybeResetDailyUnanswered(nowMs);
      confirmPendingSleepIfDue(nowMs);
      if (!force) {
        try { nightReflection?.maybeRun?.(nowMs); } catch {}
      }

      const cfg = repo.getConfigRecord().config;
      const ds = tickSocialEnergy(nowMs, Number(repo.getDriveState().is_sleeping) === 1);
      const targetKey = planner.resolveOwnerTargetKey();
      const online = targetKey ? planner.isTargetKeyOnline(targetKey) : false;
      const duePromises = targetKey ? listTrulyDuePromises(targetKey, nowMs) : [];
      const hasDuePromise = duePromises.length > 0;

      if (force) {
        if (!targetKey) return { ok: false, error: '未配置主人 QQ 或微信' };
        return await runExclusive('private', '手动测试私聊主动', () => dispatchOwnerPrivateWake({ targetKey, cfg, force: true, specificThoughtId, nowMs }));
      }

      const circ = getCircadianStatus(nowMs);
      try {
        moodEngine?.tick?.(nowMs, {
          isSleeping: Number(ds.is_sleeping) === 1,
          drowsiness: Number(circ?.drowsiness) || 0,
        });
      } catch {}
      const moodMod = moodEngine?.getBehaviorModulation?.(nowMs) || { proactiveMult: 1, surfMult: 1 };
      const gate = gatekeeper.evaluateAll({
        cfg,
        driveState: ds,
        lane: 'private',
        nowMs,
        socialV2Paused: Boolean(getSocialV2()?.paused),
        dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
        isChannelOnline: online,
        isOwnerBusy: isOwnerBusy(),
        hasDueAlarm: hasDuePromise,
        circadianStatus: circ,
      });

      if (gate.allowed) {
        const activeThoughts = repo.listOutbox({ includeDone: false, limit: 12, nowMs });
        const wb = evaluateWeibullDrive({ nowMs, cfg, driveState: ds, circadianStatus: circ, activeThoughts });
        const roll = randomFn();
        const effPFire = Math.min(1, wb.pFire * (Number(moodMod?.proactiveMult) || 1));
        if (hasDuePromise || (!wb.blocked && roll < effPFire)) {
          lastDecisionSummary = hasDuePromise
            ? '到期约定直通触发私聊'
            : `威布尔抽签命中（p=${(effPFire * 100).toFixed(1)}%, roll=${(roll * 100).toFixed(1)}%）`;
          return await runExclusive('private', '私聊主动联系', () => dispatchOwnerPrivateWake({ targetKey, cfg, force: false, duePromiseWake: hasDuePromise, nowMs }));
        }
        lastDecisionSummary = `私聊待机积蓄（当前概率 ${(wb.pFire * 100).toFixed(1)}%，中位 ${wb.p50Min ?? '--'}m 后）`;
      } else {
        lastDecisionSummary = `私聊拦截 [${gate.tier}]：${gate.label}`;
        if (gate.reasonCode === 'gate_t2_private_daily_cap') {
          const dayKey = get4amBeijingDayKey(nowMs);
          const cap = Number(cfg.lanes?.private?.dailyCap) || 0;
          const marker = `${dayKey}:${cap}`;
          const prevMarker = repo?.getKv?.('daily_cap_audit_private', nowMs);
          if (prevMarker !== marker) {
            repo?.setKv?.('daily_cap_audit_private', marker, { ttlMs: 30 * 3600_000, nowMs });
            const ev = repo.appendAudit({
              eventType: 'gate',
              lane: 'private',
              reasonCode: 'gate_t2_private_daily_cap',
              message: `${gate.label}，北京时间凌晨 04:00 自动重置`,
              nowMs,
            });
            broadcast('audit_event', ev);
          }
        }
      }

      // 评估场景期望与 PC+iPhone 双端核验（独立 scene_expectation 车道，共享跨钩子防双发冷却 + 查岗前情绪优先融合）
      if (targetKey && online && !isOwnerBusy() && getDshReady() && getCurrentMode() === 'reserved2' && !getSocialV2()?.paused) {
        const hub = typeof getPerceptionHub === 'function' ? getPerceptionHub() : null;
        const sw = typeof getPetScreenWatch === 'function' ? getPetScreenWatch() : null;
        const fgInfo = hub?.getForegroundSnapshot?.(nowMs) || sw?.getForegroundStateForExpectation?.(nowMs) || null;
        const mobileSnap = hub?.getSnapshot?.(nowMs)?.mobile || null;
        const captureFrameFn = hub?.captureDesktopFrame
          ? (ms, opts) => hub.captureDesktopFrame(ms, opts)
          : (sw?.captureFreshFrameForInput ? (ms, opts) => sw.captureFreshFrameForInput(ms, opts) : null);
        const activeLeasesNow = repo.listActiveLeases(nowMs);
        const deskRes = await expectationWatch.evaluateDesktopTick({
          nowMs,
          cfg,
          driveState: ds,
          fgInfo,
          mobileSnap,
          leases: activeLeasesNow,
          captureFrame: captureFrameFn,
        });
        if (deskRes?.action === 'silent_note') {
          const ev = repo.appendAudit({
            eventType: 'lease',
            lane: 'scene_expectation',
            reasonCode: 'expectation_work_silent_note',
            message: deskRes.auditMessage || '失联初查见工作窗口，已静默记入期望本子',
            nowMs,
          });
          broadcast('audit_event', ev);
          broadcast('heartbeat', getLiveSnapshot(nowMs));
          return { ok: true, silentNoted: true, entry: deskRes.entry };
        }
        if (deskRes?.action === 'wake_private') {
          const crossCd = hub?.getCrossHookCooldownStatus?.(nowMs);
          if (crossCd?.cooling) {
            const ev = repo.appendAudit({
              eventType: 'lease',
              lane: 'scene_expectation',
              reasonCode: 'expectation_cross_hook_suppressed',
              message: `刚触发过感知钩子 (${crossCd.lastKind || crossCd.lastSource})，本次查岗已转静默留痕防双发`,
              nowMs,
            });
            broadcast('audit_event', ev);
            return { ok: true, suppressedByCrossHook: true, entry: deskRes.entry };
          }
          // 查岗唤醒前：若距上次拉取 X >= 20m，先安静补拉一次并检查全维情绪拼图（情绪优先于普通失联查岗）
          if (typeof hub?.requestXOnDemandPoll === 'function') {
            await hub.requestXOnDemandPoll({ reason: 'expectation_precheck', allowWait: true, nowMs }).catch(() => {});
          }
          const liveBrief = hub?.buildLiveWorldBrief?.({ mode: 'hook', nowMs }) || null;
          const distress = liveBrief?.activeDistressSignal?.active ? liveBrief.activeDistressSignal : null;
          const hostSt = getSocialV2State(targetKey);
          if (hostSt) {
            hostSt._pendingSleepBust = {
              hook: deskRes.hook || { kind: 'custom', scene: '' },
              channel: deskRes.entry?.observedChannel || 'desktop',
              actionText: deskRes.observedDetail || '',
              causeSummary: deskRes.causeSummary || '',
              observedDetail: deskRes.observedDetail || '',
              screenshotPath: deskRes.screenshotPath || '',
              screenshotMode: deskRes.screenshotMode || 'optional',
              isWorkSpotCheck: Boolean(deskRes.isWorkSpotCheck),
              softenToCare: Boolean(distress),
              distressSummary: distress?.summary || '',
              elapsedMin: deskRes.elapsedMin || 1,
              isSleepBust: false,
              groupFirstSent: false,
              entryId: deskRes.entry?.id || '',
              at: nowMs,
            };
            activeExpectationWakeKey = targetKey;
            hub?.recordCrossHookFired?.({ source: 'expectation_watch', kind: deskRes.entry?.triggerKind || 'desktop_wake', nowMs });
            hub?.activateEmotionalGuard?.(undefined, 'expectation_wake', nowMs);
            ensureWakeableV2(hostSt, { key: targetKey });
            void sendWakePromptV2(targetKey, 'scene_hook_private').catch(() => {});
            const ev = repo.appendAudit({
              eventType: 'lease',
              lane: 'scene_expectation',
              reasonCode: distress
                ? 'expectation_softened_to_care'
                : (deskRes.isWorkSpotCheck ? 'expectation_work_spot_check' : 'expectation_desktop_wake'),
              message: distress
                ? `场景期望命中但检测到主人低落线索，已自动软化为情绪优先关怀：${distress.summary.slice(0, 72)}`
                : (deskRes.auditMessage || '双端场景期望核验命中，已唤醒私聊'),
              nowMs,
            });
            broadcast('audit_event', ev);
            broadcast('heartbeat', getLiveSnapshot(nowMs));
            return { ok: true, triggered: true, lane: 'scene_expectation', softenedToCare: Boolean(distress), entry: deskRes.entry };
          }
        }
      }

    if (surfMemeEngine && (nowMs - lastMemeSweepAt) >= 10 * 60_000) {
      lastMemeSweepAt = nowMs;
      try { surfMemeEngine.sweepDecayedMemes(nowMs); } catch {}
    }

    // 评估后台冲浪（抖音 / B站 / X，走独立 surf 车道，0 私聊额度消耗）
      const surfGate = gatekeeper.evaluateAll({
        cfg,
        driveState: ds,
        lane: 'surf',
        nowMs,
        socialV2Paused: Boolean(getSocialV2()?.paused),
        dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
        isChannelOnline: true,
        isOwnerBusy: isOwnerBusy(),
        circadianStatus: circ,
      });
      if (surfGate.allowed) {
        const bjHour = getBeijingParts(nowMs).hour;
        const surfCfg = cfg.lanes?.surf || {};
        const liveCfg = getCfg();
        const dy = getDouyinWatch();
        const dyPersonal = getDouyinPersonal?.();
        const biliRt = getBiliRuntime();
        const xWatcher = getXWatchAndReader?.();
        const surfMult = Number(moodMod?.surfMult) || 1;
        const activeCount = repo.listOutbox({ includeDone: false, limit: 10, nowMs }).length;
        const idleMin = Math.max(0, (nowMs - Math.max(Number(ds.last_user_chat_at_ms) || 0, Number(ds.last_proactive_at_ms) || 0)) / 60_000);
        const boredomBoost = activeCount === 0 ? 12 : 0;
        const dk = get4amBeijingDayKey(nowMs);
        const canRunPlatform = (plat, pCfg) => {
          const q = repo.getQuotaRow(`surf:${plat}`, dk);
          if (Number(q.platform_cooldown_until_ms) > nowMs) return false;
          const cap = Number(pCfg?.dailyCap) || 3;
          const used = (Number(q.sent_count) || 0) + (Number(q.inflight_count) || 0);
          return cap <= 0 || used < cap;
        };
        const dyCfg = surfCfg.douyin || {};
        const blCfg = surfCfg.bili || {};
        const xCfg = surfCfg.x || {};
        const dyReady = (dyCfg.enabled !== undefined ? dyCfg.enabled : surfCfg.douyinEnabled)
          && liveCfg?.douyin?.enabled !== false && dy
          && !dy.getWatchSnapshot?.()?.runtime?.running
          && !dyPersonal?.isPolling?.()
          && canRunPlatform('douyin', dyCfg)
          && isHourInRange(bjHour, (dyCfg.window || surfCfg.douyinWindow)?.[0] ?? 8, (dyCfg.window || surfCfg.douyinWindow)?.[1] ?? 23);
        const blReady = (blCfg.enabled !== undefined ? blCfg.enabled : surfCfg.biliEnabled) === true
          && !biliRt?.roamBusy
          && (Boolean(getBiliClient?.()?.fetchBiliSurfBatch) || liveCfg?.bilibili?.roamEnabled === true)
          && canRunPlatform('bili', blCfg)
          && isHourInRange(bjHour, (blCfg.window || surfCfg.biliWindow)?.[0] ?? 10, (blCfg.window || surfCfg.biliWindow)?.[1] ?? 23);
        const xReady = (xCfg.enabled !== undefined ? xCfg.enabled : surfCfg.xEnabled) === true
          && liveCfg?.perception?.socialWatch?.xEnabled === true && Boolean(xWatcher)
          && canRunPlatform('x', xCfg)
          && isHourInRange(bjHour, (xCfg.window || surfCfg.xWindow)?.[0] ?? 9, (xCfg.window || surfCfg.xWindow)?.[1] ?? 23);
        const dyScore = dyReady ? (idleMin * 0.45 + boredomBoost) * (Number(dyCfg.weight ?? surfCfg.douyinWeight) || 0.9) * surfMult : 0;
        const blScore = blReady ? (idleMin * 0.45 + 6) * (Number(blCfg.weight ?? surfCfg.biliWeight) || 0.7) * surfMult : 0;
        const xScore = xReady ? (idleMin * 0.45 + 8) * (Number(xCfg.weight ?? surfCfg.xWeight) || 0.85) * surfMult : 0;
        const bestScore = Math.max(dyScore, blScore, xScore);
        if (bestScore >= 24) {
          const picked = (xScore >= dyScore && xScore >= blScore)
            ? 'x'
            : (dyScore >= blScore ? 'douyin' : 'bili');
          const pickedLabel = picked === 'x' ? '后台刷 X' : (picked === 'douyin' ? '后台刷抖音' : '后台逛 B 站');
          return await runExclusive(`surf:${picked}`, pickedLabel, (sig) => executeSurfAction(picked, cfg, sig));
        }
      }

      // 评估群聊主动冒泡（独立车道）
      const rawGroups = Array.isArray(getCfg()?.proactiveGroupIds) ? getCfg().proactiveGroupIds : [];
      if (rawGroups.length > 0) {
        const gGate = gatekeeper.evaluateAll({
          cfg, driveState: ds, lane: 'group', nowMs,
          socialV2Paused: Boolean(getSocialV2()?.paused),
          dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
          isChannelOnline: true,
          circadianStatus: circ,
        });
        if (gGate.allowed) {
          for (const entry of rawGroups) {
            const s = String(entry ?? '').trim();
            if (!s) continue;
            const k = /^\d+$/.test(s) ? convKey('group', s, 'qq') : s;
            if (!isSessionAllowed(k)) continue;
            const gSt = getSocialV2State(k);
            if (!gSt || gSt.notInGroup) continue;
            if (!gatekeeper.checkGroupAirGuard(k, cfg, nowMs).allowed) continue;
            const gIdle = nowMs - (Number(gSt.lastIncomingAt) || 0);
            if (gIdle >= (Number(getCfg()?.socialV2?.proactive?.idleThresholdMs) || 15 * 60_000) && randomFn() < 0.08) {
              return await runExclusive('group', '群聊主动开话题', async () => {
                const qRes = repo.reserveQuota('group', { dailyCap: cfg.lanes.group.dailyCap, cooldownMin: cfg.lanes.group.cooldownMin, nowMs });
                if (!qRes.ok) return { ok: true, skipped: true };
                try {
                  ensureWakeableV2(gSt, { key: k });
                  await sendWakePromptV2(k, 'proactiveCheck');
                  repo.commitQuota('group', { dayKey: qRes.dayKey, cooldownMin: cfg.lanes.group.cooldownMin, countAsSent: true, nowMs: Date.now() });
                  repo.appendAudit({ eventType: 'triggered', lane: 'group', reasonCode: 'group_proactive_fired', message: `群聊主动开话题 → ${k}`, nowMs: Date.now() });
                  return { ok: true, targetKey: k };
                } catch (e) {
                  repo.rollbackQuota('group', { dayKey: qRes.dayKey, platformError: true, nowMs: Date.now() });
                  throw e;
                }
              });
            }
          }
        }
      }

      broadcast('heartbeat', getLiveSnapshot(nowMs));
      return { ok: true, skipped: true, reason: gate.allowed ? 'weibull_waiting' : gate.reasonCode };
    } finally {
      evaluating = false;
    }
  }

  // ── 网易云双轨分流（A3：一起听陪听豁免 vs 独自切歌 60s 防抖 + 2条/4am + 余韵原位聚合）
  function processNcmSoloDebounced() {
    const payload = pendingNcmSoloPayload;
    pendingNcmSoloPayload = null;
    if (!payload) return { ok: true, skipped: true };

    const nowMs = Date.now();
    const songTitle = String(payload?.track?.title || payload?.track?.name || payload?.room?.songName || payload?.cachedCard?.title || '').trim();
    const artist = String(payload?.track?.artist || payload?.room?.artist || '').trim();
    const cfg = repo.getConfigRecord().config;
    const ds = repo.getDriveState();
    const ncmCfg = cfg.lanes?.ncm_passive || {};
    const targetKey = planner.resolveOwnerTargetKey();

    // 原位聚合 1 条「听歌余韵」念头（无论是否直接唤醒）
    if (songTitle) {
      planner.coalesceNcmAfterglow({ songTitle, artist, nowMs });
      try { moodEngine?.emitEvent?.({ type: 'ncm_solo_listen', reason: `刚看到你在听《${songTitle.slice(0, 20)}》`, nowMs }); } catch {}
    }

    const gate = gatekeeper.evaluateAll({
      cfg,
      driveState: ds,
      lane: 'ncm_passive',
      nowMs,
      socialV2Paused: Boolean(getSocialV2()?.paused),
      dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
      isChannelOnline: targetKey ? planner.isTargetKeyOnline(targetKey) : false,
      isOwnerBusy: isOwnerBusy(),
    });
    if (!gate.allowed || !targetKey) {
      return { ok: true, skipped: true, reason: gate.reasonCode, coalesced: Boolean(songTitle) };
    }

    const prob = Number.isFinite(Number(ncmCfg.reactProb)) ? Number(ncmCfg.reactProb) : 0.25;
    if (randomFn() >= prob) {
      return { ok: true, skipped: true, reason: 'prob_skip_coalesced', coalesced: Boolean(songTitle) };
    }

    if (pendingNcmEventByKey instanceof Map) pendingNcmEventByKey.set(targetKey, payload);
    const st = getSocialV2State(targetKey);
    if (st) ensureWakeableV2(st, { key: targetKey });
    repo.recordLaneSent('ncm_passive', { cooldownMin: ncmCfg.cooldownMin || 45, nowMs });
    repo.appendAudit({
      eventType: 'triggered',
      lane: 'ncm_passive',
      reasonCode: 'ncm_passive_fired',
      message: `独自听歌防抖命中（25% 概率）→ 轻聊《${songTitle || '正在听的歌'}》`,
      nowMs,
    });
    void sendWakePromptV2(targetKey, payload._eventKind || 'ncmSoloOpen').catch(() => {});
    return { ok: true, triggered: true, lane: 'ncm_passive' };
  }

  function handleNcmEvent(kind, payload = {}) {
    const nowMs = Date.now();
    const songTitle = String(payload?.track?.title || payload?.track?.name || payload?.room?.name || payload?.room?.songName || payload?.cachedCard?.title || '').trim();
    const songArtist = String(payload?.track?.artist || payload?.room?.artist || '').trim();
    const mem = getSqliteMemory();
    if (songTitle && typeof mem?.recordTimelineNote === 'function') {
      try {
        const songLabel = songArtist ? `《${songTitle.slice(0, 28)}》(${songArtist.slice(0, 16)})` : `《${songTitle.slice(0, 28)}》`;
        mem.recordTimelineNote({
          scope: 'owner_private',
          sourceKind: 'lifestyle',
          speaker: '听歌',
          summary: kind === 'ncmTrackChange' ? `[网易云一起听] 播放了 ${songLabel}` : `[网易云] 主人打开听歌 ${songLabel}`,
          dedupeKey: `ncm:${songTitle.toLowerCase()}`,
          dedupeWindowMs: 30 * 60_000,
          nowMs,
        });
      } catch {}
    }

    // 场景抓包钩子优先（晚安说睡却开网易云听歌）
    const actionText = kind === 'ncmTrackChange'
      ? (songTitle ? `在网易云切歌放起了《${songTitle.slice(0, 28)}》` : '在网易云切歌听歌了')
      : (songTitle ? `打开了网易云音乐正在听《${songTitle.slice(0, 28)}》` : '打开了网易云音乐客户端');
    const bustRes = reportOwnerCrossChannelActivity({ channel: 'ncm', actionText, nowMs });
    if (bustRes?.busted) {
      return { ok: true, triggered: true, busted: true };
    }

    const cfg = repo.getConfigRecord().config;
    const ncmCfg = cfg.lanes?.ncm_passive || {};
    const targetKey = planner.resolveOwnerTargetKey();
    if (!targetKey || !isSessionAllowed(targetKey)) return { ok: false, skipped: true, reason: 'not_allowed' };

    // 判断是否为「一起听房间活跃陪听」
    const ncmState = getNcmTogether()?.getState?.();
    const isTogetherRoom = Boolean(
      ncmCfg.togetherBypass !== false
      && (kind === 'ncmTrackChange')
      && (payload?.room?.roomId || payload?.wakeStage || ncmState?.room?.roomId || ncmState?.room?.active),
    );

    if (isTogetherRoom) {
      const ds = repo.getDriveState();
      const tGate = gatekeeper.evaluateTier1Hard({
        cfg, driveState: ds, lane: 'ncm_together', nowMs,
        socialV2Paused: Boolean(getSocialV2()?.paused),
        dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
        isChannelOnline: planner.isTargetKeyOnline(targetKey),
        isOwnerBusy: isOwnerBusy(),
        isTogetherRoomActive: true,
      });
      if (!tGate.allowed) {
        return { ok: true, skipped: true, reason: tGate.reasonCode, lane: 'ncm_together' };
      }
      if (pendingNcmEventByKey instanceof Map) pendingNcmEventByKey.set(targetKey, payload);
      const st = getSocialV2State(targetKey);
      if (st) ensureWakeableV2(st, { key: targetKey });
      void sendWakePromptV2(targetKey, kind).catch(() => {});
      try { moodEngine?.emitEvent?.({ type: 'ncm_listen_together', reason: songTitle ? `一起听《${songTitle.slice(0, 20)}》` : '一起听歌中', nowMs }); } catch {}
      repo.appendAudit({
        eventType: 'triggered',
        lane: 'ncm_together',
        reasonCode: 'ncm_together_bypass',
        message: `一起听房间陪听豁免放行：《${songTitle || '当前歌曲'}》（${payload?.wakeStage || '切歌'}）`,
        nowMs,
      });
      return { ok: true, triggered: true, lane: 'ncm_together' };
    }

    // 独自听歌被动车道：60s 切歌防抖 + 余韵原位聚合 + 2 条/天 + 45m 冷却 + 25% 概率
    if (ncmCfg.enabled === false) {
      return { ok: true, skipped: true, reason: 'ncm_passive_disabled' };
    }
    pendingNcmSoloPayload = { ...payload, _eventKind: kind };
    const debounceMs = Math.max(5, Number(ncmCfg.debounceSec) || 60) * 1000;
    if (ncmDebounceTimer) clearTimeout(ncmDebounceTimer);
    ncmDebounceTimer = setTimeout(() => {
      ncmDebounceTimer = null;
      processNcmSoloDebounced();
    }, debounceMs);
    ncmDebounceTimer.unref?.();
    return { ok: true, debounced: true, debounceSec: Math.round(debounceMs / 1000), lane: 'ncm_passive' };
  }

  // ── 跨通道活动抓包（支持显式场景钩子 + 未报备失联跨通道撞线 + iPhone 停留防抖 + 期望本子留痕）
  function reportOwnerCrossChannelActivity({ channel = 'unknown', actionText = '', text = '', groupKey = '', nowMs = Date.now(), isGoodnightText = false, fromMobileAppOpen = false, triggerSeparateWake = true } = {}) {
    const cfg = repo.getConfigRecord().config;
    const seCfg = cfg.sceneExpectation || {};
    if (seCfg.mode === 'off') return { ok: true, busted: false, skippedReason: 'scene_expectation_off' };

    const evalRes = gatekeeper.evaluateCrossChannelActivity({ channel, actionText, nowMs, isGoodnightText });
    const circRes = getSqliteMemory()?.circadian?.onOwnerActivityObserved?.({ channel, actionText, text, nowMs, isGoodnightText }) || { busted: false };
    let matched = Boolean(evalRes.matched || circRes.busted);
    let dropHit = null;
    // iPhone 刚点开 App 的瞬间只立刻拦截「晚安/显式报备破功」；未报备失联交由 60s 心跳按等标停留防抖核验，杜绝 1 秒误点抓包
    if (!matched && !isGoodnightText && !fromMobileAppOpen) {
      dropHit = expectationWatch.evaluateCrossChannelDrop({ channel, actionText, cfg, nowMs });
      if (dropHit?.matched) matched = true;
      else if (dropHit?.silentNoted) {
        const noteEv = repo.appendAudit({
          eventType: 'lease',
          lane: 'scene_expectation',
          reasonCode: 'expectation_group_silent_note',
          message: `失联期间主人现身群聊 → 静默记入私聊期望本子（不打断正常群聊）：${dropHit.causeSummary}，${dropHit.observedDetail}`,
          nowMs,
        });
        broadcast('audit_event', noteEv);
        return { ok: true, busted: false, silentNoted: true, entry: dropHit.entry };
      }
    }
    if (!matched) return { ok: true, busted: false };

    const hub = typeof getPerceptionHub === 'function' ? getPerceptionHub() : null;
    const targetKey = planner.resolveOwnerTargetKey();
    const isSleepBust = Boolean(evalRes.isSleepBust || circRes.busted);
    const elapsedMin = Number(evalRes.elapsedMin || circRes.sleptAgoMin || dropHit?.elapsedMin) || 1;
    const cleanAct = String(evalRes.actionText || circRes.actionText || dropHit?.observedDetail || actionText || '有新动静');
    const hook = evalRes.hook || dropHit?.hook || { kind: 'sleep', scene: '准备睡觉' };
    const causeSummary = dropHit?.causeSummary || '';
    let notebookEntry = dropHit?.entry || null;

    if (!dropHit) {
      notebookEntry = expectationWatch.recordExplicitHookNotebook({
        hook,
        channel,
        elapsedMin,
        actionText: cleanAct,
        cfg,
        nowMs,
      });
    }

    if (isSleepBust) {
      repo.patchDriveState({ owner_goodnight_at_ms: 0, last_farewell_at_ms: 0, is_sleeping: 0, wake_up_at_ms: 0 }, nowMs);
      try { moodEngine?.emitEvent?.({ type: 'scene_sleep_bust', reason: `刚说去睡却${cleanAct.slice(0, 26)}`, nowMs }); } catch {}
    } else if (dropHit) {
      try { moodEngine?.emitEvent?.({ type: 'scene_midchat_phubbing', reason: `${causeSummary || '失联'}却${cleanAct.slice(0, 24)}`, nowMs }); } catch {}
    }
    const ev = repo.appendAudit({
      eventType: 'lease',
      lane: dropHit ? 'scene_expectation' : channel,
      reasonCode: isSleepBust ? 'sleep_bust_triggered' : (dropHit ? 'expectation_cross_channel_drop' : 'scene_hook_triggered'),
      message: dropHit
        ? `失联跨通道命中：${causeSummary}，却${cleanAct}`
        : `场景抓包命中：主人 ${elapsedMin}m 前说「${hook.scene}」，现在却${cleanAct}`,
      nowMs,
    });
    broadcast('audit_event', ev);

    const crossCd = !isSleepBust ? hub?.getCrossHookCooldownStatus?.(nowMs) : null;
    const canWakeNow = triggerSeparateWake && !crossCd?.cooling && targetKey && getDshReady() && getCurrentMode() === 'reserved2' && !getSocialV2()?.paused;
    const allowGroupFirst = seCfg.groupFirstRemark !== false;
    // 仅在明确说过「晚安/去睡觉」的强反差抓包时允许群里轻点一句，避免非睡眠/日常场景打断正常群聊
    const isGroupScene = Boolean(allowGroupFirst && isSleepBust && groupKey && (channel === 'group' || channel === 'poke'));
    if (isGroupScene) {
      const gSt = getSocialV2State(groupKey);
      if (gSt) {
        gSt._pendingSceneHookGroup = { hook, elapsedMin, actionText: cleanAct, causeSummary, channel, at: nowMs };
        if (canWakeNow) {
          ensureWakeableV2(gSt, { key: groupKey });
          void sendWakePromptV2(groupKey, 'scene_hook_group').catch(() => {});
        }
      }
    }
    if (targetKey) {
      const hostSt = getSocialV2State(targetKey);
      if (hostSt) {
        const liveBrief = !isSleepBust ? (hub?.buildLiveWorldBrief?.({ mode: 'hook', nowMs }) || null) : null;
        const distress = liveBrief?.activeDistressSignal?.active ? liveBrief.activeDistressSignal : null;
        hostSt._pendingSleepBust = {
          hook,
          channel,
          actionText: cleanAct,
          causeSummary,
          observedDetail: cleanAct,
          sleptAgoMin: elapsedMin,
          elapsedMin,
          isSleepBust,
          softenToCare: Boolean(distress),
          distressSummary: distress?.summary || '',
          groupFirstSent: isGroupScene,
          entryId: notebookEntry?.id || '',
          at: nowMs,
        };
        activeExpectationWakeKey = targetKey;
        if (canWakeNow) {
          hub?.recordCrossHookFired?.({ source: 'cross_channel_hook', kind: isSleepBust ? 'sleep_bust' : 'scene_hook_private', nowMs });
          const firePriv = () => {
            ensureWakeableV2(hostSt, { key: targetKey });
            void sendWakePromptV2(targetKey, isSleepBust ? 'sleep_bust' : 'scene_hook_private').catch(() => {});
          };
          if (isGroupScene) {
            const t = setTimeout(firePriv, 10_000);
            t.unref?.();
          } else firePriv();
        }
      }
    }
    return { ok: true, busted: true, matched: true, isSleepBust, hook, elapsedMin, actionText: cleanAct, entry: notebookEntry };
  }

  // ── 群聊模型语境自判记本子（方案 B：默认静默记账秋后算账，模型自选 mode='now' 时延迟唤醒私聊）
  function recordGroupModelNotebookNote({
    groupKey = '',
    groupName = '',
    noteText = '',
    mode = 'later',
    recentContext = '',
    nowMs = Date.now(),
    wakeDelayMs = 10_000,
    triggerSeparateWake = true,
  } = {}) {
    const cfg = repo.getConfigRecord().config;
    const res = expectationWatch.recordGroupModelNote({
      groupKey,
      groupName,
      noteText,
      mode,
      recentContext,
      cfg,
      nowMs,
    });
    if (!res.ok) return res;

    const ev = repo.appendAudit({
      eventType: 'lease',
      lane: 'scene_expectation',
      reasonCode: res.action === 'wake_private' ? 'group_note_wake_private' : 'group_note_recorded',
      message: res.action === 'wake_private'
        ? `群聊语境记本子（转私聊）：${res.causeSummary} — ${String(noteText).slice(0, 80)}`
        : `群聊语境记本子（秋后算账${res.downgradeReason ? ` · ${res.downgradeReason}` : ''}）：${res.causeSummary} — ${String(noteText).slice(0, 80)}`,
      nowMs,
    });
    broadcast('audit_event', ev);

    if (res.action === 'wake_private') {
      const targetKey = planner.resolveOwnerTargetKey();
      const canWakeNow = triggerSeparateWake && targetKey && getDshReady() && getCurrentMode() === 'reserved2' && !getSocialV2()?.paused;
      if (targetKey) {
        const hostSt = getSocialV2State(targetKey);
        if (hostSt) {
          hostSt._pendingSleepBust = {
            hook: { kind: 'custom', scene: res.causeSummary },
            channel: 'group',
            actionText: res.observedDetail,
            causeSummary: res.causeSummary,
            observedDetail: res.observedDetail,
            sleptAgoMin: 1,
            elapsedMin: 1,
            isSleepBust: false,
            groupFirstSent: true,
            entryId: res.entry?.id || '',
            at: nowMs,
          };
          activeExpectationWakeKey = targetKey;
          if (canWakeNow) {
            const firePriv = () => {
              ensureWakeableV2(hostSt, { key: targetKey });
              void sendWakePromptV2(targetKey, 'scene_hook_private').catch(() => {});
            };
            const delay = Math.max(0, Number(wakeDelayMs) || 0);
            if (delay > 0) {
              const t = setTimeout(firePriv, delay);
              t.unref?.();
            } else {
              firePriv();
            }
          }
        }
      }
    }
    return res;
  }

  // ── 主人发消息最高优抢占 + 状态更新 + 睡眠谷底临时破锁 3h
  function onUserMessagePreempt(key, nowMs = Date.now()) {
    const cfg = repo.getConfigRecord().config;
    if (cfg.preemptOnUserMessage === false) return false;
    if (activeSlot && activeSlot.actionId.startsWith('surf:')) {
      try { activeSlot.abortController?.abort?.(); } catch {}
      repo.appendAudit({
        eventType: 'preempt',
        lane: activeSlot.actionId,
        reasonCode: 'user_preempt_surf',
        message: `主人发消息 (${key}) → 即时抢占并中断「${activeSlot.label}」`,
        nowMs,
      });
      return true;
    }
    return false;
  }

  function onOwnerPrivateIncoming(key, _st, msgText, nowMs = Date.now()) {
    onUserMessagePreempt(key, nowMs);
    const cfg = repo.getConfigRecord().config;
    const ds = repo.getDriveState();
    const recHist = markProactiveRepliedOnIncoming(safeJson(ds.receptivity_json, []), nowMs);
    const transient = extractTransientUserState(msgText, nowMs) || getActiveTransientUserState(safeJson(ds.transient_state_json, null), nowMs);
    const farewell = detectFarewellSignal(msgText);

    // 优先检测是否为「回答刚挂休闲/工作报备的时长」（5 分钟窗口内不误删原租约，原地精准续期）
    const extRes = gatekeeper.tryExtendRecentLeaseDuration(msgText, nowMs);
    activeExpectationWakeKey = '';
    lastProactiveSentSnapshot.atMs = 0;
    if (extRes?.extended && extRes.lease) {
      expectationWatch.noteBrbLeaseExtended(extRes.lease);
      expectationWatch.onOwnerPrivateMessage(msgText, cfg, nowMs, { preserveBrb: true });
      const ev = repo.appendAudit({
        eventType: 'lease',
        lane: 'scene_expectation',
        reasonCode: 'lease_duration_confirmed',
        message: `主人确认报备时长（约 ${extRes.durationMin} 分钟），已原地续期「${extRes.lease.scene}」`,
        nowMs,
      });
      broadcast('audit_event', ev);
    } else {
      // 取消忙碌软租约与非睡眠场景钩子（含已报备去工作/休闲）
      repo.cancelLeasesByKind(['busy', 'away', 'brb', 'work']);
      expectationWatch.onOwnerPrivateMessage(msgText, cfg, nowMs);
    }
    const patch = {
      last_user_chat_at_ms: nowMs,
      unanswered_count: 0,
      consecutive_silent: 0,
      receptivity_json: JSON.stringify(recHist),
      transient_state_json: transient ? JSON.stringify(transient) : '',
      social_energy: evolveSocialEnergy({ prevSocial: Number(ds.social_energy ?? 0.88), lastUpdatedAt: Number(ds.last_energy_at_ms) || nowMs, nowTs: nowMs, onTurn: true }),
      last_energy_at_ms: nowMs,
    };

    // 若处于睡眠谷底且未开夜猫子模式 → 自动开启 3 小时临时破锁（A2）
    const circ = getCircadianStatus(nowMs);
    const borbely = computeBorbelyCircadian({ nowMs, circadianStatus: circ, cfg, driveState: ds });
    if (borbely.inSleepValley && !cfg.nightOwlMode && Number(ds.is_sleeping) !== 1) {
      const unlockHours = Math.max(0.5, Number(cfg.tempUnlockHours) || 3);
      patch.temp_unlock_until_ms = nowMs + unlockHours * 3600_000;
      repo.appendAudit({
        eventType: 'lease',
        lane: 'private',
        reasonCode: 'sleep_valley_temp_unlock',
        message: `睡眠谷底检测到主人主动发消息 → 开启 ${unlockHours}h 临时破锁`,
        nowMs,
      });
    }

    if (farewell.isFarewell) {
      patch.last_farewell_at_ms = nowMs;
      if (farewell.isNightSleep) {
        patch.owner_goodnight_at_ms = nowMs;
        try { getSqliteMemory()?.circadian?.markPendingSleep?.(nowMs, 'owner_private_goodnight'); } catch {}
      }
    } else {
      patch.last_farewell_at_ms = 0;
      if (isExplicitWakeOrInsomnia(msgText)) {
        patch.owner_goodnight_at_ms = 0;
      }
    }

    // 注册场景钩子与忙碌软租约（若刚原地续期则不重复覆盖）
    if (!extRes?.extended) {
      const createdLeases = gatekeeper.registerOwnerMessageLeases(msgText, cfg, nowMs);
      const brbCreated = createdLeases.find((l) => l && l.kind === 'brb');
      if (brbCreated) {
        expectationWatch.noteBrbLeaseRegistered(brbCreated, nowMs);
      }
    }

    // 取消已追催过的闹钟
    const activeAlarms = repo.listActiveAlarms();
    for (const a of activeAlarms) {
      if ((Number(a.nag_count) || 0) > 0) {
        planner.cancelAlarm(a.alarm_id, '主人已回复，自动结束追催');
      }
    }
    if (Number(ds.morning_alarm_sent) === 1) {
      patch.is_sleeping = 0;
      patch.last_woke_up_at_ms = nowMs;
      patch.wake_up_at_ms = 0;
      patch.morning_alarm_sent = 0;
    }
    repo.patchDriveState(patch, nowMs);

    // 情感动力学引擎：零 Token 更新私聊互动与语义修复事件
    try {
      const mState = moodEngine?.getState?.();
      const inFriction = Boolean(mState && Math.max(Number(mState.E_sulk) || 0, Number(mState.E_griev) || 0) >= 0.25);
      moodEngine?.emitEvent?.({ type: 'chat_active_reply', scope: 'owner_private', nowMs });
      const semEv = classifyOwnerPrivateTextMoodEvent(msgText, { inFriction });
      if (semEv) {
        moodEngine?.emitEvent?.({ ...semEv, scope: 'owner_private', nowMs });
      }
    } catch {}

    // 异步执行 48h 未完话头语义闭环（不阻塞回复）
    void planner.reviewPendingFollowupsOnOwnerReply(msgText, nowMs).catch(() => {});
    broadcast('heartbeat', getLiveSnapshot(nowMs));
  }

  function onOwnerPrivateSent(key, _st, sentList, nowMs = Date.now()) {
    const joined = (Array.isArray(sentList) ? sentList : []).map((x) => String(x ?? '')).join('\n');
    const ds = repo.getDriveState();
    const cfg = repo.getConfigRecord().config;
    const patch = { last_ai_reply_at_ms: nowMs };

    if (/\[sleep\]/i.test(joined) && Number(ds.is_sleeping) !== 1) {
      enterSleepMode('模型触发 [SLEEP] 休眠标记', {}, nowMs);
      return;
    }
    const ownerRecentlyGoodnight = Number(ds.owner_goodnight_at_ms) > 0 && (nowMs - Number(ds.owner_goodnight_at_ms)) <= 20 * 60_000;
    if (ownerRecentlyGoodnight && Number(ds.is_sleeping) !== 1 && containsGoodnight(joined, cfg.sleepAndAlarms?.goodnightKeywords)) {
      try { getSqliteMemory()?.circadian?.markPendingSleep?.(nowMs, 'mutual_goodnight'); } catch {}
    }

    const wasProactive = Boolean(activeProactiveTurn.active && (!activeProactiveTurn.sessionKey || activeProactiveTurn.sessionKey === key));
    const wasExpectationWake = Boolean(activeExpectationWakeKey && activeExpectationWakeKey === key && !wasProactive);
    if (wasExpectationWake) activeExpectationWakeKey = '';
    if (wasProactive) {
      // 先拍快照并立刻清零 activeProactiveTurn，防止任一子步骤抛错导致状态锁死并在后续正常回复中重复扣配额
      const turnSnap = {
        lane: activeProactiveTurn.lane || 'private',
        quotaDayKey: activeProactiveTurn.quotaDayKey,
        category: activeProactiveTurn.category || 'life_share',
        eventLabel: activeProactiveTurn.eventLabel || (activeProactiveTurn.category || 'life_share'),
        outboxId: activeProactiveTurn.outboxId || '',
        promiseId: activeProactiveTurn.promiseId || '',
        specialDayTag: activeProactiveTurn.specialDayTag || '',
        forceTestWake: Boolean(activeProactiveTurn.forceTestWake),
        initialUnansweredCount: activeProactiveTurn.initialUnansweredCount,
      };
      resetActiveTurn();

      const openNotebook = repo.listNotebookEntries({ includeExpired: false, statuses: ['noted', 'escalated'], limit: 1, nowMs });
      lastProactiveSentSnapshot = {
        sessionKey: key,
        unansweredCount: turnSnap.initialUnansweredCount !== null
          ? turnSnap.initialUnansweredCount
          : Math.max(0, Number(ds.unanswered_count) || 0),
        hadExpectation: Boolean(wasExpectationWake || openNotebook.length > 0),
        atMs: nowMs,
      };
      const cat = turnSnap.category;
      const label = turnSnap.eventLabel;
      patch.last_proactive_at_ms = nowMs;
      patch.last_proactive_cat = cat;
      patch.unanswered_count = (Number(ds.unanswered_count) || 0) + 1;
      patch.consecutive_silent = 0;
      const recHist = recordProactiveSentAttempt(safeJson(ds.receptivity_json, []), { nowTs: nowMs, category: cat });
      patch.receptivity_json = JSON.stringify(recHist);
      const events = safeJson(ds.recent_events_json, []);
      events.push({ category: cat, label, summary: joined.replace(/\s+/g, ' ').trim().slice(0, 80), ts: nowMs });
      patch.recent_events_json = JSON.stringify(events.slice(-16));
      if (turnSnap.specialDayTag) patch.last_special_day_tag = turnSnap.specialDayTag;

      if (!turnSnap.forceTestWake) {
        repo.commitQuota(turnSnap.lane, {
          dayKey: turnSnap.quotaDayKey,
          cooldownMin: cfg.lanes?.private?.cooldownMin || 8,
          countAsSent: true,
          nowMs,
        });
      }
      if (turnSnap.outboxId) {
        try {
          const isFollowup = cat === 'follow_up';
          const fuHours = Number(cfg.judge?.followupReviewHours) || 48;
          const tr = repo.transitionThought(turnSnap.outboxId, 'delivered', {
            followupStatus: isFollowup ? 'pending_review' : 'none',
            followupDueAtMs: isFollowup ? (nowMs + fuHours * 3600_000) : 0,
            nowMs,
          });
          if (tr?.promise_id > 0) {
            try { getSqliteMemory()?.markPromiseNotified?.(tr.promise_id, { nowMs }); } catch {}
          }
          broadcast('outbox_delta', { action: 'delivered', thoughtId: turnSnap.outboxId });
        } catch (err) {
          log(`[autonomy-v3] 更新思绪信箱 delivered 状态异常(${turnSnap.outboxId}): ${err?.message ?? err}`);
        }
      }
      if (turnSnap.promiseId) {
        try { getSqliteMemory()?.markPromiseNotified?.(turnSnap.promiseId, { nowMs }); } catch {}
      }
      gatekeeper.recordCategoryDecision(cat, false, cfg, nowMs);
      repo.appendAudit({
        eventType: 'triggered',
        lane: 'private',
        reasonCode: 'proactive_delivered',
        message: `主动私聊已送达 [${label}]（未回 ${patch.unanswered_count}/${cfg.backoff?.maxUnansweredPause ?? 3}）`,
        nowMs,
      });
    }

    repo.patchDriveState(patch, nowMs);
    expectationWatch.onAiPrivateReplySent({
      isProactive: wasProactive,
      isExpectationWake: wasExpectationWake,
      lastUserChatAtMs: Number(ds.last_user_chat_at_ms) || 0,
      cfg,
      nowMs,
    });
    broadcast('heartbeat', getLiveSnapshot(nowMs));
  }

  function onOwnerProactiveTurnEnded(key, turnReplied, nowMs = Date.now()) {
    if (activeExpectationWakeKey && activeExpectationWakeKey === key) {
      activeExpectationWakeKey = '';
      expectationWatch.onExpectationWakeEnded(Boolean(turnReplied), nowMs);
    }
    if (!activeProactiveTurn.active || (activeProactiveTurn.sessionKey && activeProactiveTurn.sessionKey !== key)) return;
    if (!turnReplied) {
      const turnSnap = {
        lane: activeProactiveTurn.lane || 'private',
        quotaDayKey: activeProactiveTurn.quotaDayKey,
        category: activeProactiveTurn.category || '',
        eventLabel: activeProactiveTurn.eventLabel || '默认',
        outboxId: activeProactiveTurn.outboxId || '',
        promiseId: activeProactiveTurn.promiseId || '',
        forceTestWake: Boolean(activeProactiveTurn.forceTestWake),
      };
      resetActiveTurn();

      const cfg = repo.getConfigRecord().config;
      const ds = repo.getDriveState();
      if (!turnSnap.forceTestWake) {
        repo.rollbackQuota(turnSnap.lane, {
          dayKey: turnSnap.quotaDayKey,
          cooldownMin: cfg.lanes?.private?.cooldownMin || 8,
          nowMs,
        });
      }
      if (turnSnap.promiseId) {
        silencedPromiseUntil.set(turnSnap.promiseId, nowMs + 30 * 60_000);
      }
      if (turnSnap.outboxId) {
        try {
          repo.transitionThought(turnSnap.outboxId, 'failed', { error: 'model_chose_silence', nowMs });
        } catch (err) {
          log(`[autonomy-v3] 更新思绪信箱 failed 状态异常(${turnSnap.outboxId}): ${err?.message ?? err}`);
        }
      }
      gatekeeper.recordCategoryDecision(turnSnap.category, true, cfg, nowMs);
      repo.patchDriveState({ consecutive_silent: (Number(ds.consecutive_silent) || 0) + 1 }, nowMs);
      repo.appendAudit({
        eventType: 'gate',
        lane: 'private',
        reasonCode: 'model_chose_silence',
        message: `主动回合 [${turnSnap.eventLabel}] 模型选择安静收尾`,
        nowMs,
      });
      broadcast('heartbeat', getLiveSnapshot(nowMs));
    }
  }

  function resetActiveTurn() {
    activeProactiveTurn.active = false;
    activeProactiveTurn.sessionKey = '';
    activeProactiveTurn.category = '';
    activeProactiveTurn.eventLabel = '';
    activeProactiveTurn.outboxId = '';
    activeProactiveTurn.promiseId = '';
    activeProactiveTurn.specialDayTag = '';
    activeProactiveTurn.forceTestWake = false;
    activeProactiveTurn.pendingAlarmId = '';
    activeProactiveTurn.initialUnansweredCount = null;
  }

  function buildProactivePromptContext(sessionKey, nowMs = Date.now()) {
    const cfg = repo.getConfigRecord().config;
    const ds = repo.getDriveState();
    const circ = getCircadianStatus(nowMs);
    const borbely = computeBorbelyCircadian({ nowMs, circadianStatus: circ, cfg, driveState: ds });
    const mem = getSqliteMemory();
    const duePromises = listTrulyDuePromises(sessionKey, nowMs);
    const upcomingSpecialDays = typeof mem?.listUpcomingSpecialDays === 'function' ? mem.listUpcomingSpecialDays({ scope: sessionKey, withinDays: 0, nowMs }) : [];
    const dormantFact = typeof mem?.pickDormantFact === 'function' ? mem.pickDormantFact({ scope: sessionKey, minIdleDays: 7, includeDm: true, nowMs }) : null;
    const dailySlot = getDailyScheduleSlot(nowMs);
    const liveBrief = typeof getPerceptionHub === 'function'
      ? (getPerceptionHub()?.buildLiveWorldBrief?.({ mode: 'proactive', nowMs }) || null)
      : null;
    const compSnap = liveBrief?.hasContent ? liveBrief : null;
    const selfMoodHint = moodEngine?.buildPromptHint?.('owner_private', nowMs) || '';
    const ownerMoodHint = liveBrief?.activeDistressSignal?.summary || liveBrief?.activePositiveSignal?.summary || '';
    const liveMoodHint = [selfMoodHint, ownerMoodHint].filter(Boolean).join('；');
    const claimedRow = activeProactiveTurn.outboxId
      ? repo.listOutbox({ includeDone: true, limit: 40, nowMs }).find((r) => r.thought_id === activeProactiveTurn.outboxId)
      : null;

    const candidateEvent = planner.planCandidateEvent({
      nowMs, cfg, driveState: ds, circadianStatus: circ, companionSnapshot: compSnap,
      dailyScheduleSlot: dailySlot, duePromises, upcomingSpecialDays, dormantFact, claimedThought: claimedRow,
    });
    activeProactiveTurn.category = candidateEvent.category;
    activeProactiveTurn.eventLabel = candidateEvent.label;
    if (candidateEvent.promiseId) activeProactiveTurn.promiseId = String(candidateEvent.promiseId);
    if (candidateEvent.specialDayGreetTag) activeProactiveTurn.specialDayTag = candidateEvent.specialDayGreetTag;

    const claimedObj = claimedRow ? rowToOutboxObj(claimedRow) : null;
    let zoneC = buildZoneCCompanionScene({
      nowMs,
      driveState: ds,
      cfg,
      borbely,
      candidateEvent,
      claimedThought: claimedObj,
      recentEvents: safeJson(ds.recent_events_json, []),
      dailyScheduleSlot: dailySlot,
      liveMoodHint,
      sessionKey,
    });
    const hotImgPath = claimedObj?.evidence?.cardImagePath ? String(claimedObj.evidence.cardImagePath) : '';
    if (hotImgPath && (claimedObj?.category === 'x_share_hot' || claimedObj?.category === 'x_share')) {
      zoneC += `\n【附带推文图片已就绪】若你要分享这条刚在 X 刷到的高热内容，可先用 read_file 查看 ${hotImgPath}（或用 qq_send_generated_image 直接把这张图一起甩给对方，像真人兴奋分享一样配 1~2 句短句）。`;
    }
    return { candidateEvent, zoneC, borbely };
  }

  async function judgeOutgoingProactiveDraft(sessionKey, draftText, nowMs = Date.now()) {
    const cfg = repo.getConfigRecord().config;
    const ds = repo.getDriveState();
    const recentEvents = safeJson(ds.recent_events_json, []);
    const sameActiveTurn = Boolean(activeProactiveTurn.active && (!activeProactiveTurn.sessionKey || activeProactiveTurn.sessionKey === sessionKey));
    const inTailWindow = Boolean(
      lastProactiveSentSnapshot.sessionKey
      && lastProactiveSentSnapshot.sessionKey === sessionKey
      && (nowMs - lastProactiveSentSnapshot.atMs) <= 30_000,
    );
    // 锁定本轮发送前的 unanswered_count，避免私聊流式多气泡发送时第 1 条已触发 unanswered+1 导致同轮第 2/3 条误触 L2 边界态
    const effectiveUnanswered = sameActiveTurn && activeProactiveTurn.initialUnansweredCount !== null
      ? activeProactiveTurn.initialUnansweredCount
      : (inTailWindow ? lastProactiveSentSnapshot.unansweredCount : (Number(ds.unanswered_count) || 0));
    const effectiveDriveState = effectiveUnanswered === (Number(ds.unanswered_count) || 0)
      ? ds
      : { ...ds, unanswered_count: effectiveUnanswered };
    // 场景期望抓包唤醒 OR 当前存在未摊牌期望本子（含同轮流式尾泡），均视为场景期望核验并按 exemptSoftJudge 豁免温顺品控
    const openNotebook = repo.listNotebookEntries({ includeExpired: false, statuses: ['noted', 'escalated'], limit: 1, nowMs });
    const isSceneExpectation = Boolean(
      (activeExpectationWakeKey && activeExpectationWakeKey === sessionKey)
      || openNotebook.length > 0
      || (inTailWindow && lastProactiveSentSnapshot.hadExpectation),
    );
    const res = await judgeProactiveDraft({
      draftText,
      recentSentTexts: recentEvents,
      cfg,
      driveState: effectiveDriveState,
      mRec: activeProactiveTurn.mRec || 1.0,
      nowMs,
      semanticAux,
      candidateCategory: activeProactiveTurn.category,
      isSceneExpectation,
    });
    if (res.decision !== 'pass') {
      const ev = repo.appendAudit({
        eventType: 'judge',
        lane: 'private',
        reasonCode: res.reasonCode,
        message: `发前品控 [L${res.level}·${res.decision}]：${res.reason}（${res.elapsedMs}ms）`,
        nowMs,
      });
      broadcast('audit_event', ev);
    }
    return res;
  }

  async function runDryRunDiagnostic(nowMs = Date.now()) {
    const cfg = repo.getConfigRecord().config;
    const ds = repo.getDriveState();
    const circ = getCircadianStatus(nowMs);
    const activeThoughts = repo.listOutbox({ includeDone: false, limit: 12, nowMs });
    const targetKey = planner.resolveOwnerTargetKey();
    const gate = gatekeeper.evaluateAll({
      cfg, driveState: ds, lane: 'private', nowMs,
      socialV2Paused: Boolean(getSocialV2()?.paused),
      dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
      isChannelOnline: targetKey ? planner.isTargetKeyOnline(targetKey) : false,
      isOwnerBusy: isOwnerBusy(),
      circadianStatus: circ,
    });
    const wb = evaluateWeibullDrive({ nowMs, cfg, driveState: ds, circadianStatus: circ, activeThoughts });
    const ctx = buildProactivePromptContext(targetKey || 'qq:private:owner', nowMs);
    resetActiveTurn();
    return {
      ok: true,
      dryRun: true,
      nowMs,
      targetKey,
      stages: [
        { step: '1. 三层门卫校验', status: gate.allowed ? 'pass' : 'blocked', detail: `${gate.label} (${gate.reasonCode})` },
        { step: '2. 威布尔驱动计算', status: wb.blocked ? 'blocked' : 'pass', detail: `T_eff=${wb.tEffectiveMin}m · p_fire=${(wb.pFire * 100).toFixed(2)}% · 预计 ${wb.p25Min ?? '--'}~${wb.p75Min ?? '--'}m (中位 ${wb.p50Min ?? '--'}m)` },
        { step: '3. 候选择口规划', status: ctx.candidateEvent.recommendSilence ? 'warn' : 'pass', detail: `[${ctx.candidateEvent.label}] ${ctx.candidateEvent.summary}` },
        { step: '4. Zone C 尾部定性注入', status: 'pass', detail: ctx.zoneC },
        { step: '5. 品控复核就绪度', status: 'pass', detail: semanticAux?.getConfig?.()?.enabled ? '30ms 本地快筛 + 边界态副模型六维复核' : '30ms 本地快筛（副模型未启用，将零报错降级）' },
      ],
      gate,
      weibull: wb,
      candidateEvent: ctx.candidateEvent,
      zoneC: ctx.zoneC,
    };
  }

  function buildHealthCheck(nowMs = Date.now()) {
    const rec = repo.getConfigRecord();
    const cfg = rec.config;
    const auxCfg = semanticAux?.getConfig?.() || {};
    const circ = getCircadianStatus(nowMs);
    const quotas = repo.listLaneQuotas(nowMs);
    const privQ = quotas.private || {};
    const qqOn = Boolean(planner.isTargetKeyOnline(planner.getOwnerCandidates().qqKey));
    const wxOn = Boolean(planner.getOwnerCandidates().wxKey && planner.isTargetKeyOnline(planner.getOwnerCandidates().wxKey));
    const dshOk = Boolean(getDshReady());
    let dbOk = false;
    try {
      const mode = repo.db.prepare('PRAGMA journal_mode;').get();
      dbOk = String(mode?.journal_mode || '').toLowerCase() === 'wal' || Boolean(mode);
    } catch {}
    return {
      ok: true,
      checkedAt: nowMs,
      items: [
        { id: 'sqlite_wal', name: 'SQLite WAL 同库底座', ok: dbOk, detail: dbOk ? '与 memory-v3 circadian_state 同库同事务运行正常' : '数据库异常' },
        { id: 'agy_main', name: 'AGY 主会话引擎', ok: dshOk, detail: dshOk ? '已就绪（Zone C 尾部定性注入保护缓存）' : '未就绪或离线' },
        { id: 'sidecar_llm', name: 'semanticAux 副模型', ok: true, warn: !auxCfg.enabled, detail: auxCfg.enabled ? `已启用（${auxCfg.backend || 'antigravity'}）` : '未启用（已安全降级为 0-Token 本地规则）' },
        { id: 'channel', name: 'QQ / 微信通道', ok: qqOn || wxOn, detail: `QQ:${qqOn ? '在线' : '离线'} · 微信:${wxOn ? '在线' : '未连'}` },
        { id: 'circadian', name: '动态作息校准', ok: true, detail: circ ? `${circ.learningModeLabel || '学习中'} · 睡眠谷底 ${Math.floor(circ.learnedSleepStartHour ?? 1)}:00-${Math.floor(circ.learnedSleepEndHour ?? 9)}:00` : '等待首条消息锚定' },
        { id: 'quota', name: '多车道配额健康', ok: Number(privQ.platform_cooldown_until_ms || 0) <= nowMs, detail: `私聊今日 ${Number(privQ.sent_count) || 0}/${cfg.lanes?.private?.dailyCap || '不限'}（4am 重置）` },
      ],
    };
  }

  const CATCH_DISPLAY_WINDOW_MS = 24 * 3600_000;
  const NOTEBOOK_CATCH_BADGES = {
    sleep_bust: '晚安抓包',
    cross_channel_drop: '失联抓包',
    group_context_note: '群聊记本子',
    work_deviation: '工作查岗',
    work_spot_check: '工作抽查',
    brb_deviation: '休闲核验',
    brb_overtime: '休闲超时',
    mid_chat_distract: '热聊失联抓包',
    proactive_distract: '未回桌面查岗',
    unannounced_work_note: '工作静默记账',
    unannounced_work_escalate: '工作失联查岗',
    scene_hook: '场景抓包',
  };
  const CATCH_AUDIT_CODES = new Set([
    'sleep_bust_triggered',
    'expectation_cross_channel_drop',
    'scene_hook_triggered',
    'expectation_desktop_wake',
    'group_note_recorded',
    'group_note_wake_private',
  ]);

  function resolveLatestCatch(circ, allNotebookRows, auditLogs, nowMs) {
    const candidates = [];
    const cutoffMs = nowMs - CATCH_DISPLAY_WINDOW_MS;

    const circBustAt = Number(circ?.lastBustedAtMs) || 0;
    if (circBustAt >= cutoffMs && circ?.lastBustedAction) {
      candidates.push({
        atMs: circBustAt,
        timeStr: circ.lastBustedTimeStr || getBeijingParts(circBustAt).full,
        kind: 'sleep_bust',
        badge: '晚安抓包',
        summary: `主人刚说睡却${circ.lastBustedAction}`,
        source: 'circadian',
        priority: 2,
      });
    }

    for (const r of (Array.isArray(allNotebookRows) ? allNotebookRows : [])) {
      const occMs = Number(r.created_at_ms) || 0;
      if (!(occMs >= cutoffMs)) continue;
      const kind = String(r.trigger_kind || 'scene_hook');
      const badge = NOTEBOOK_CATCH_BADGES[kind] || '场景抓包';
      const cause = String(r.cause_summary || '').trim();
      const detail = String(r.observed_detail || r.observed_app || '').trim();
      const summary = (cause && detail && !detail.includes(cause))
        ? `${cause}，${detail}`
        : (detail || cause || '触发场景期望核验');
      candidates.push({
        atMs: occMs,
        timeStr: getBeijingParts(occMs).full,
        kind,
        badge,
        summary: summary.slice(0, 140),
        status: r.status || 'noted',
        source: 'notebook',
        priority: 3,
      });
    }

    for (const logItem of (Array.isArray(auditLogs) ? auditLogs : [])) {
      if (!CATCH_AUDIT_CODES.has(String(logItem?.reasonCode || ''))) continue;
      const ts = Number(logItem.tsMs || logItem.ts) || 0;
      if (!(ts >= cutoffMs)) continue;
      candidates.push({
        atMs: ts,
        timeStr: getBeijingParts(ts).full,
        kind: String(logItem.reasonCode),
        badge: logItem.reasonCode === 'sleep_bust_triggered' ? '晚安抓包' : '场景抓包',
        summary: String(logItem.message || '').replace(/^[^：:]+[：:]\s*/, '').slice(0, 140),
        source: 'audit',
        priority: 1,
      });
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      if (Math.abs(b.atMs - a.atMs) <= 2000) return b.priority - a.priority;
      return b.atMs - a.atMs;
    });
    const best = candidates[0];
    return {
      atMs: best.atMs,
      timeStr: best.timeStr,
      kind: best.kind,
      badge: best.badge,
      summary: best.summary,
      source: best.source,
    };
  }

  function getLiveSnapshot(nowMs = Date.now()) {
    const rec = repo.getConfigRecord();
    const cfg = rec.config;
    const ds = repo.getDriveState();
    const circ = getCircadianStatus(nowMs);
    const outboxRows = repo.listOutbox({ includeDone: true, limit: 30, nowMs });
    const activeThoughts = outboxRows.filter((r) => r.state === 'thought');
    const wb = evaluateWeibullDrive({ nowMs, cfg, driveState: ds, circadianStatus: circ, activeThoughts });
    const targetKey = planner.resolveOwnerTargetKey();
    const online = targetKey ? planner.isTargetKeyOnline(targetKey) : false;
    const gate = gatekeeper.evaluateAll({
      cfg, driveState: ds, lane: 'private', nowMs,
      socialV2Paused: Boolean(getSocialV2()?.paused),
      dshReady: Boolean(getDshReady() && getCurrentMode() === 'reserved2'),
      isChannelOnline: online,
      isOwnerBusy: isOwnerBusy(),
      circadianStatus: circ,
    });
    const quotas = repo.listLaneQuotas(nowMs);
    const leases = repo.listActiveLeases(nowMs).map(rowToLeaseObj);
    const alarms = repo.listActiveAlarms().map(rowToAlarmObj);
    const followups = repo.listPendingFollowups(nowMs).map(rowToOutboxObj);
    const notebookRows = repo.listNotebookEntries({ includeExpired: false, limit: 40, nowMs });
    const allNotebookRows = repo.listNotebookEntries({ includeExpired: true, limit: 40, nowMs });
    const expectationNotebook = notebookRows.map(rowToNotebookObj);
    const cutoff24h = nowMs - CATCH_DISPLAY_WINDOW_MS;
    const expectationNotebookRecent = allNotebookRows
      .filter((r) => r.status === 'expired' && (Number(r.created_at_ms) || 0) >= cutoff24h)
      .sort((a, b) => (Number(b.created_at_ms) || 0) - (Number(a.created_at_ms) || 0))
      .slice(0, 12)
      .map(rowToNotebookObj);
    const auditLogs = repo.listAuditLogs({ limit: 80 });
    const latestCatch = resolveLatestCatch(circ, allNotebookRows, auditLogs, nowMs);
    const auxCfg = semanticAux?.getConfig?.() || {};

    let exclusiveState = 'IDLE';
    let exclusiveLabel = '待机观察中';
    if (Number(ds.kill_switch) === 1) { exclusiveState = 'KILL'; exclusiveLabel = '全局急停已激活'; }
    else if (!cfg.enabled || cfg.paused || getSocialV2()?.paused) { exclusiveState = 'PAUSED'; exclusiveLabel = '自驱已暂停'; }
    else if (Number(ds.is_sleeping) === 1 || wb.borbely.blockedBySleepValley) { exclusiveState = 'SLEEPING'; exclusiveLabel = Number(ds.is_sleeping) === 1 ? '晚安休眠中' : '睡眠谷底静默'; }
    else if (activeSlot) { exclusiveState = `DOING:${activeSlot.actionId}`; exclusiveLabel = `正在执行：${activeSlot.label}`; }
    else if (gate.reasonCode === 'gate_t1_user_chatting') { exclusiveState = 'CHATTING'; exclusiveLabel = '对话抢占中（最高优）'; }

    const candidate = planner.planCandidateEvent({
      nowMs, cfg, driveState: ds, circadianStatus: circ,
      dailyScheduleSlot: getDailyScheduleSlot(nowMs),
      claimedThought: activeThoughts[0] || null,
    });

    const lanesSummary = Object.entries(cfg.lanes || {}).map(([lane, lc]) => {
      const q = quotas[lane] || {};
      return {
        lane,
        enabled: lc.enabled !== false,
        sentCount: Number(q.sent_count) || 0,
        inflightCount: Number(q.inflight_count) || 0,
        dailyCap: Number(lc.dailyCap) || 0,
        cooldownMin: Number(lc.cooldownMin) || 0,
        cooldownUntil: Number(q.cooldown_until_ms) || 0,
        platformCooldownUntil: Number(q.platform_cooldown_until_ms) || 0,
      };
    });

    return {
      ok: true,
      engineVersion: 'v3',
      nowTs: nowMs,
      nowBj: getBeijingParts(nowMs).full,
      dayKey: get4amBeijingDayKey(nowMs),
      version: rec.version,
      config: cfg,
      kernel: {
        exclusiveState,
        exclusiveLabel,
        exclusiveDetail: lastDecisionSummary,
        activeActionId: activeSlot?.actionId || '',
        concurrencyUsed: activeSlot ? 1 : 0,
        concurrencyMax: 1,
        killSwitch: Number(ds.kill_switch) === 1,
        lastHeartbeatAt,
        drives: {
          socialEnergyPct: wb.energyPct,
          boredomPct: wb.boredomPct,
          expressUrgePct: wb.expressUrgePct,
          receptivityPct: Math.round((wb.receptivity?.score ?? 0.55) * 100),
          clarityPct: Math.round(Math.min(100, (wb.cCirc / 1.2) * 100)),
          pendingThoughts: activeThoughts.length,
        },
      },
      prediction: {
        blocked: wb.blocked,
        blockReason: wb.blockReason,
        slotName: wb.slotName,
        tierKey: wb.tierKey,
        tSlotMin: wb.tSlotMin,
        tEffectiveMin: Number.isFinite(wb.tEffectiveMin) ? wb.tEffectiveMin : null,
        tIdleMin: wb.tIdleMin,
        refractoryMin: wb.refractoryMin,
        alpha: wb.alpha,
        pFire: wb.pFire,
        cumulativeProb: wb.cumulativeProb,
        p25Min: wb.p25Min,
        p50Min: wb.p50Min,
        p75Min: wb.p75Min,
        crossesSleepBoundary: wb.crossesSleepBoundary,
        mRec: wb.mRec,
        receptivity: wb.receptivity,
        receptivityHistory: safeJson(ds.receptivity_json, []).slice(-40),
        gEnergy: wb.gEnergy,
        cCirc: wb.cCirc,
        bThought: wb.bThought,
        totalUrgency: wb.totalUrgency,
      },
      borbely: wb.borbely,
      borbelyCurve24h: wb.borbely.curve24h,
      gateStatus: gate,
      lanes: lanesSummary,
      circadian: circ,
      latestCatch,
      candidateEvent: candidate,
      outbox: outboxRows.map(rowToOutboxObj),
      followups,
      leases,
      alarms,
      expectationNotebook,
      expectationNotebookRecent,
      desktopWatch: expectationWatch.getDesktopSummary(),
      surfStatus: unifiedSurfEngine?.getSurfStatusSummary?.({ cfg, nowMs }) || null,
      mood: (() => {
        const ms = moodEngine?.getSnapshot?.(nowMs, { isSleeping: Number(ds.is_sleeping) === 1, drowsiness: Number(circ?.drowsiness) || 0 });
        if (!ms) return null;
        return {
          dominant: ms.dominant,
          moodLabel: ms.moodLabel,
          reason: ms.reason,
          afterglowActive: ms.afterglowActive,
          afterglowReason: ms.afterglowReason,
          modulation: ms.modulation,
        };
      })(),
      auditLogs,
      modelRouting: {
        mainBackend: getCfg()?.agy?.backendMode || 'auto',
        mainModel: getCfg()?.agy?.model || '',
        auxEnabled: Boolean(auxCfg.enabled),
        auxBackend: auxCfg.backend || 'antigravity',
        auxModel: auxCfg.backend === 'openai-compatible' ? (auxCfg.openaiChatModel || '') : (auxCfg.antigravityModel || ''),
      },
      channel: {
        activePlatform: targetKey.startsWith('wechat:') ? 'wechat' : 'qq',
        activeTargetKey: targetKey,
        qqOnline: Boolean(planner.getOwnerCandidates().qqKey && planner.isTargetKeyOnline(planner.getOwnerCandidates().qqKey)),
        wechatOnline: Boolean(planner.getOwnerCandidates().wxKey && planner.isTargetKeyOnline(planner.getOwnerCandidates().wxKey)),
        unansweredCount: Number(ds.unanswered_count) || 0,
        maxUnanswered: cfg.backoff?.maxUnansweredPause ?? 3,
        isSleeping: Number(ds.is_sleeping) === 1,
        wakeUpAt: Number(ds.wake_up_at_ms) || 0,
        lastUserChatAt: Number(ds.last_user_chat_at_ms) || 0,
        lastAiReplyAt: Number(ds.last_ai_reply_at_ms) || 0,
      },
    };
  }

  function start() {
    stop();
    const cfg = repo.getConfigRecord().config;
    const intervalMs = Math.max(15_000, (Number(cfg.heartbeatSec) || 60) * 1000);
    planner.syncAlarmTimers();
    heartbeatTimer = setInterval(() => {
      void evaluateHeartbeat({ force: false }).catch((err) => log(`[autonomy-v3] 心跳异常: ${err?.message ?? err}`));
    }, intervalMs);
    heartbeatTimer.unref?.();
    log(`[autonomy-v3] 单核稳态威布尔引擎已启动（心跳 ${Math.round(intervalMs / 1000)}s，同库 WAL）`);
  }

  function stop() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (ncmDebounceTimer) { clearTimeout(ncmDebounceTimer); ncmDebounceTimer = null; }
    planner.clearAlarmTimers();
    if (activeSlot) {
      try { activeSlot.abortController?.abort?.(); } catch {}
      activeSlot = null;
    }
  }

  return {
    start,
    stop,
    subscribe,
    broadcast,
    evaluateHeartbeat,
    handleNcmEvent,
    processNcmSoloDebounced,
    reportOwnerCrossChannelActivity,
    recordGroupModelNotebookNote,
    confirmPendingSleepIfDue,
    onUserMessagePreempt,
    onOwnerPrivateIncoming,
    onOwnerPrivateSent,
    onOwnerProactiveTurnEnded,
    enterSleepMode,
    cancelSleepMode,
    setKillSwitch,
    buildProactivePromptContext,
    judgeOutgoingProactiveDraft,
    runDryRunDiagnostic,
    buildHealthCheck,
    getLiveSnapshot,
    triggerSurfNow,
    expectationWatch,
    buildNotebookContextLine: (nowMs = Date.now()) => expectationWatch.buildContextLine(nowMs),
    listNotebookEntries: (o) => repo.listNotebookEntries(o).map(rowToNotebookObj),
    resolveNotebookEntry: (id, status = 'resolved', nowMs = Date.now()) => {
      const row = repo.updateNotebookStatus(id, status, { nowMs });
      if (row) broadcast('notebook_delta', { action: status, entry: rowToNotebookObj(row) });
      return rowToNotebookObj(row);
    },
    deleteNotebookEntry: (id) => {
      const ok = repo.deleteNotebookEntry(id);
      if (ok) broadcast('notebook_delta', { action: 'delete', entryId: id });
      return ok;
    },
    clearNotebookEntries: () => {
      const count = repo.clearNotebookEntries();
      broadcast('notebook_delta', { action: 'clear', count });
      return count;
    },
    isProactiveTurnActive: (key = '') => Boolean(activeProactiveTurn.active && (!key || !activeProactiveTurn.sessionKey || activeProactiveTurn.sessionKey === key)),
    getActiveTurn: () => activeProactiveTurn,
    isActive: () => {
      const c = repo.getConfigRecord().config;
      return Boolean(c.enabled && !c.paused && Number(repo.getDriveState().kill_switch) !== 1);
    },
    isBusy: () => Boolean(activeSlot),
    isInUnifiedSleep: (nowMs = Date.now()) => {
      const c = repo.getConfigRecord().config;
      const ds = repo.getDriveState();
      if (Number(ds.is_sleeping) === 1) return true;
      return computeBorbelyCircadian({ nowMs, circadianStatus: getCircadianStatus(nowMs), cfg: c, driveState: ds }).blockedBySleepValley;
    },
  };
}

function containsGoodnight(text, keywords = []) {
  const s = String(text || '').toLowerCase();
  const list = Array.isArray(keywords) && keywords.length ? keywords : ['晚安', '睡了', 'goodnight', 'gn'];
  return list.some((k) => k && s.includes(String(k).toLowerCase()));
}

const EXPLICIT_WAKE_OR_INSOMNIA_RE = /(?:早安|早上好|午安|醒了|起床了|睡醒了|刚醒|睡不着|失眠|不睡了|不想睡|起来了|爬起来了)/i;

function isExplicitWakeOrInsomnia(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 100) return false;
  return EXPLICIT_WAKE_OR_INSOMNIA_RE.test(s);
}
