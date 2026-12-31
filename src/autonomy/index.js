/**
 * 自驱系统中心 v3.0 · 统一装配入口 (src/autonomy/index.js)
 *
 * 将 SQLite WAL 同库仓储、威布尔驱动引擎、三层分级门卫与活动租约、
 * 事务型思绪信箱/闹钟/48h 话头闭环、Zone C 定性注入与两级复核、
 * 以及单核排他心跳调度器装配为一个高内聚对象。
 */
import {
  openAutonomyDb,
  migrateLegacyAutonomyOnce,
  createAutonomyRepository,
} from './autonomy-db.js';
import { createGatekeeper } from './gatekeeper.js';
import { createOutboxPlanner, rowToAlarmObj, rowToOutboxObj } from './outbox-planner.js';
import { createHeartbeatScheduler } from './heartbeat-scheduler.js';
import { createNightReflectionRunner } from './night-reflection.js';
import { resolveCurrentSlot, getBeijingParts, createDefaultAutonomyV3Config } from './drive-engine.js';

export function createAutonomySystemV3(opts = {}) {
  const {
    rootDir = '',
    stateDir = '',
    runtimeDb = null,
    legacyRuntimeDb = null,
    getCfg = () => ({}),
    getSocialV2 = () => ({ paused: false, conversations: new Map() }),
    getCurrentMode = () => 'reserved2',
    getDshReady = () => false,
    isOnebotOnline = () => false,
    isWechatOnline = () => false,
    resolveOwnerWechatUid = () => '',
    isOwnerChatSessionKey = () => false,
    getSocialV2State = () => null,
    isSessionAllowed = () => false,
    isConversationBusyV2 = () => false,
    ensureWakeableV2 = () => {},
    sendWakePromptV2 = async () => {},
    getDouyinWatch = () => null,
    getBiliRuntime = () => null,
    triggerBiliRoamShare = null,
    getNcmTogether = () => null,
    getCompanionState = () => null,
    getDailyScheduleSlot = () => null,
    getSqliteMemory = () => null,
    getRoleName = () => '',
    getPetScreenWatch = () => null,
    getPerceptionHub = () => null,
    transientSlots = null,
    semanticAux = null,
    pendingNcmEventByKey = null,
    convKey = (kind, id, plat = 'qq') => `${plat}:${kind}:${id}`,
    legacyOwnerProactiveState = null,
    randomFn = () => Math.random(),
    log = () => {},
  } = opts;

  const dbHandle = openAutonomyDb({ runtimeDb, legacyRuntimeDb, stateDir, log });
  const migration = migrateLegacyAutonomyOnce({
    db: dbHandle.db,
    rootDir,
    stateDir,
    liveMainCfg: getCfg(),
    legacyOwnerProactiveState,
    log,
  });
  const repo = createAutonomyRepository(dbHandle.db, 'owner');
  const getCirc = (nowMs = Date.now()) => {
    try { return getSqliteMemory()?.circadian?.getStatus?.(nowMs) || null; } catch { return null; }
  };

  const gatekeeper = createGatekeeper({ repo, getCircadianStatus: getCirc });

  let scheduler = null;
  const planner = createOutboxPlanner({
    repo,
    gatekeeper,
    getCfg,
    getSocialV2,
    convKey,
    resolveOwnerWechatUid,
    isOnebotOnline,
    isWechatOnline,
    semanticAux,
    onBroadcast: (ev, data) => scheduler?.broadcast?.(ev, data),
    onFireAlarm: (targetKey, alarmObj) => {
      if (transientSlots) {
        transientSlots.set(targetKey, transientSlots.SLOTS.AUTONOMY_PENDING_ALARM, alarmObj);
      }
      const st = getSocialV2State(targetKey);
      if (st) {
        if (!transientSlots) st._pendingV3Alarm = alarmObj;
        ensureWakeableV2(st, { key: targetKey });
      }
      if (scheduler) {
        const turn = scheduler.getActiveTurn();
        turn.pendingAlarmId = alarmObj.id;
      }
      void sendWakePromptV2(targetKey, alarmObj.kind === 'morning' ? 'ownerMorningAlarm' : 'ownerEventAlarm').catch((err) => {
        log(`[autonomy-v3] 闹钟唤醒异常: ${err?.message ?? err}`);
      });
    },
    log,
  });

  const nightReflection = createNightReflectionRunner({
    getSqliteMemory,
    repo,
    getCfg,
    getRoleName,
    onBroadcast: (ev, data) => scheduler?.broadcast?.(ev, data),
    semanticAux,
    log,
  });

  scheduler = createHeartbeatScheduler({
    repo,
    gatekeeper,
    planner,
    getCfg,
    getSocialV2,
    getCurrentMode,
    getDshReady,
    getSocialV2State,
    isSessionAllowed,
    isConversationBusyV2,
    ensureWakeableV2,
    sendWakePromptV2,
    getDouyinWatch,
    getBiliRuntime,
    triggerBiliRoamShare,
    getNcmTogether,
    getCompanionState,
    getDailyScheduleSlot,
    getSqliteMemory,
    getPetScreenWatch,
    getPerceptionHub,
    semanticAux,
    nightReflection,
    pendingNcmEventByKey,
    convKey,
    randomFn,
    log,
  });

  function getCompatOwnerStatus() {
    const snap = scheduler.getLiveSnapshot();
    const slotInfo = resolveCurrentSlot(snap.config, snap.nowTs);
    return {
      ok: true,
      configured: Boolean(planner.getOwnerCandidates().primaryKey),
      enabled: snap.config.enabled && snap.config.lanes.private.enabled,
      isSleeping: snap.channel.isSleeping,
      currentSlot: slotInfo.slot,
      effectiveTierKey: slotInfo.tierKey,
      eventAlarms: snap.alarms,
      sceneWatchHooks: snap.leases,
      thoughtOutbox: snap.outbox,
      receptivity: snap.prediction.receptivity,
      socialEnergy: snap.kernel.drives.socialEnergyPct / 100,
      localGate: { allowWake: snap.gateStatus.allowed, reason: snap.gateStatus.label },
      lastChatTime: Math.max(snap.channel.lastUserChatAt, snap.channel.lastAiReplyAt),
      lastOwnerAt: snap.channel.lastUserChatAt,
      unansweredProactiveCount: snap.channel.unansweredCount,
      maxUnanswered: snap.channel.maxUnanswered,
      logs: snap.auditLogs,
    };
  }

  function recordExternalProactive(source = 'reminder', nowMs = Date.now()) {
    repo.patchDriveState({ last_proactive_at_ms: nowMs }, nowMs);
    repo.appendAudit({
      eventType: 'external',
      lane: String(source),
      reasonCode: 'external_proactive_sync',
      message: `外部主动通道 (${source}) 已触发，同步刷新威布尔空闲锚点`,
      nowMs,
    });
  }

  function updateConfig(patch = {}, { expectedVersion = null } = {}) {
    const res = repo.updateConfig(patch, { expectedVersion });
    if (res.ok) {
      scheduler.start();
      scheduler.broadcast('heartbeat', scheduler.getLiveSnapshot());
      repo.appendAudit({
        eventType: 'config',
        lane: 'global',
        reasonCode: 'config_updated',
        message: `自驱配置已原子保存（v${res.version}）`,
      });
    }
    return res;
  }

  function resetConfigToDefault() {
    const rec = repo.getConfigRecord();
    return updateConfig(createDefaultAutonomyV3Config(), { expectedVersion: rec.version });
  }

  function enqueueOwnerThought(thoughtOpts = {}) {
    const row = repo.upsertThought({
      sourceKey: thoughtOpts.sourceKey || '',
      category: thoughtOpts.category || 'life_share',
      title: thoughtOpts.title || '',
      angle: thoughtOpts.angle || '',
      evidence: thoughtOpts.evidence || {},
      urgency: thoughtOpts.urgency ?? (thoughtOpts.category === 'due_promise' ? 1.0 : (thoughtOpts.category === 'music_share' ? 0.35 : 0.55)),
      priority: thoughtOpts.priority ?? 65,
      promiseId: thoughtOpts.promiseId || 0,
      factId: thoughtOpts.factId || 0,
      ttlMs: thoughtOpts.ttlMs || 8 * 3600_000,
    });
    if (row) scheduler.broadcast('outbox_delta', { action: 'upsert', thought: rowToOutboxObj(row) });
    return { ok: Boolean(row), thought: rowToOutboxObj(row) };
  }

  function handleOwnerAgentControl({ key, action, tier, title, delayMin, targetTime, alarmDelayMin, alarmId, slotIndex, name, reason } = {}) {
    if (!isOwnerChatSessionKey(key)) return { ok: false, error: '该工具仅限管理员私聊会话调用' };
    if (action === 'status') return { ok: true };
    if (action === 'enter_sleep') return scheduler.enterSleepMode(reason ? `模型开启休眠（${String(reason).slice(0, 60)}）` : '模型判断进入休眠', { alarmDelayMin, targetTime, tier, title });
    if (action === 'cancel_sleep') return scheduler.cancelSleepMode(reason ? `模型取消休眠（${String(reason).slice(0, 60)}）` : '模型判断取消休眠');
    if (action === 'create_alarm') return planner.createAlarm({ title, tier, delayMin, targetTime });
    if (action === 'cancel_alarm') return planner.cancelAlarm(String(alarmId || ''), reason || '模型确认完成/取消');
    if (action === 'adjust_slot') return planner.adjustSlotByBot({ slotIndex, tier, name, reason });
    return { ok: false, error: `未知 action: ${action}` };
  }

  function getMoodSnapshot(nowMs = Date.now()) {
    try {
      const ds = repo.getDriveState() || {};
      const circ = getCirc(nowMs) || {};
      const social = Math.max(0.05, Math.min(1, Number(ds.social_energy ?? 0.88)));
      const isSleeping = Number(ds.is_sleeping) === 1;
      const drowsiness = isSleeping ? 1 : Math.max(0, Math.min(1, Number(circ.drowsiness) || 0));
      const unanswered = Math.max(0, Math.min(5, Number(ds.unanswered_count) || 0));
      const arousal = Math.max(10, Math.min(95, Math.round(50 + (social - 0.5) * 34 - drowsiness * 30)));
      const valence = Math.max(-60, Math.min(65, Math.round(12 + (social - 0.65) * 36 - Math.min(3, unanswered) * 8 - drowsiness * 10)));
      let moodLabel = '安静';
      if (isSleeping || drowsiness >= 0.52) moodLabel = '犯困';
      else if (social < 0.3) moodLabel = '疲惫';
      else if (valence <= -15) moodLabel = '低落';
      else if (valence >= 18 && arousal >= 55) moodLabel = '轻快';
      return { valence, arousal, drowsiness, social, moodLabel };
    } catch {
      return null;
    }
  }

  return {
    db: dbHandle.db,
    repo,
    gatekeeper,
    planner,
    scheduler,
    migration,
    getMoodSnapshot,
    start: () => scheduler.start(),
    stop: () => { scheduler.stop(); dbHandle.close(); },
    close: () => { scheduler.stop(); dbHandle.close(); },
    getConfigRecord: () => repo.getConfigRecord(),
    updateConfig,
    resetConfigToDefault,
    getLiveSnapshot: (nowMs) => scheduler.getLiveSnapshot(nowMs),
    getCompatOwnerStatus,
    subscribe: (fn) => scheduler.subscribe(fn),
    evaluateHeartbeat: (o) => scheduler.evaluateHeartbeat(o),
    handleNcmEvent: (k, p) => scheduler.handleNcmEvent(k, p),
    onUserMessagePreempt: (k, t) => scheduler.onUserMessagePreempt(k, t),
    onOwnerPrivateIncoming: (k, st, txt, t) => scheduler.onOwnerPrivateIncoming(k, st, txt, t),
    onOwnerPrivateSent: (k, st, list, t) => scheduler.onOwnerPrivateSent(k, st, list, t),
    onOwnerProactiveTurnEnded: (k, replied, t) => scheduler.onOwnerProactiveTurnEnded(k, replied, t),
    onOwnerRawSleepTag: (k) => { if (isOwnerChatSessionKey(k)) scheduler.enterSleepMode('模型触发隐藏休眠标记 [SLEEP]'); },
    reportOwnerCrossChannelActivity: (o) => scheduler.reportOwnerCrossChannelActivity(o),
    recordGroupModelNotebookNote: (o) => scheduler.recordGroupModelNotebookNote(o),
    confirmPendingSleepIfDue: (t) => scheduler.confirmPendingSleepIfDue(t),
    enterSleepMode: (r, o, t) => scheduler.enterSleepMode(r, o, t),
    cancelSleepMode: (r, o, t) => scheduler.cancelSleepMode(r, o, t),
    setKillSwitch: (en) => scheduler.setKillSwitch(en),
    enqueueOwnerThought,
    recordExternalProactive,
    buildProactivePromptContext: (k, t) => scheduler.buildProactivePromptContext(k, t),
    buildNotebookContextLine: (t) => scheduler.buildNotebookContextLine(t),
    listNotebookEntries: (o) => scheduler.listNotebookEntries(o),
    resolveNotebookEntry: (id, st, t) => scheduler.resolveNotebookEntry(id, st, t),
    deleteNotebookEntry: (id) => scheduler.deleteNotebookEntry(id),
    clearNotebookEntries: () => scheduler.clearNotebookEntries(),
    expectationWatch: scheduler.expectationWatch,
    buildAlarmPromptForKey: (k, alarmObj) => planner.buildAlarmPromptForObj(k, alarmObj, getCirc()),
    judgeOutgoingProactiveDraft: (k, txt, t) => scheduler.judgeOutgoingProactiveDraft(k, txt, t),
    runDryRunDiagnostic: (t) => scheduler.runDryRunDiagnostic(t),
    buildHealthCheck: (t) => scheduler.buildHealthCheck(t),
    handleOwnerAgentControl,
    createAlarm: (o) => planner.createAlarm(o),
    cancelAlarm: (id, r) => planner.cancelAlarm(id, r),
    cancelLease: (id) => repo.cancelLease(id),
    deleteThought: (id) => repo.deleteThought(id),
    clearLogs: () => repo.clearAuditLogs(),
    resolveOwnerTargetKey: (h) => planner.resolveOwnerTargetKey(h),
    isProactiveTurnActive: (k) => scheduler.isProactiveTurnActive(k),
    isActive: () => scheduler.isActive(),
    isBusy: () => scheduler.isBusy(),
    isInUnifiedSleep: (t) => scheduler.isInUnifiedSleep(t),
    formatNowBj: () => getBeijingParts(Date.now()).full,
    listAlarms: () => repo.listActiveAlarms().map(rowToAlarmObj),
    listOutbox: (o) => repo.listOutbox(o).map(rowToOutboxObj),
    nightReflection,
    getNightReflectionStatus: () => nightReflection.getStatus(),
    listNightReflections: (o) => nightReflection.listNightReflections(o),
    runNightReflection: (o) => nightReflection.runNightReflection(o),
  };
}
