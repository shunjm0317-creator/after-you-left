/**
 * L7–L9 领域插件装配器 (src/bootstrap/assemble-domain-plugins.js)
 *
 * 所有业务领域插件作为严格无环叶节点装配，仅消费 L1–L6 契约与 `services` 端口，
 * 并通过 `eventBus` / `outboundGuards` / `transientSlots` / `services` 反向挂接回核心：
 * - Bili 巡检/提醒/漫游封面
 * - DesktopPetSystem（桌宠 / 触碰 / 看屏）
 * - GameCenterSystem（联机小游戏）
 * - AutonomySystemV3（自驱引擎 + 出站品控守卫注册 + EventBus 订阅）
 * - RemoteTaskRunner / JoinRequestManager / AdminModelCommandHandler
 */
import { createDesktopPetSystem } from '../pet/index.js';
import { createGameCenterSystem } from '../games/index.js';
import { createAutonomySystemV3 } from '../autonomy/index.js';
import {
  createMobileWebhookHandler,
  createPerceptionHub,
  createSceneSocialHooksController,
  createXWatchAndReaderController,
  normalizePerceptionConfig,
} from '../perception/index.js';
import { ensureConfigStore } from '../kernel/config-store.js';
import { createXPersonalConnector, ingestXArchiveSource } from '../world-end/connectors/x-personal.js';
import { createXChromeCdpController } from '../world-end/connectors/x-cdp.js';
import { createDouyinPersonalConnector } from '../world-end/connectors/douyin-personal.js';
import { projectLegacyScheduleFromV3 } from '../autonomy/outbox-planner.js';
import { createBiliPollRuntime } from '../bridge/bili-poll-runtime.js';
import { createBiliAndReminderRuntime } from '../bridge/bili-and-reminder-scheduler.js';
import { createBiliRoamCoverRuntime } from '../bridge/aux-runtime-wiring.js';
import { createRemoteTaskRunner } from '../remote-task-runner.js';
import { createJoinRequestManager } from '../join-requests.js';
import { createAdminModelCommandHandler } from '../admin-model-command.js';
import { proxyAwareFetch } from '../system-proxy.js';
import { parsePlatformKey } from '../platform-key.js';
import { normalizeOwnerProactiveState } from '../owner-proactive.js';
import {
  readConfigObject,
  atomicWriteJson,
  agyEffortOptions,
  normalizeReasoningEffort,
  convKey,
} from '../bridge/bootstrap-fs-and-lock.js';
import { EVENTS } from '../kernel/event-bus.js';

export function assembleDomainPlugins(ctx) {
  const {
    ROOT, CODE_ROOT, paths, cfg, eventBus, lifecycle, services,
    transportHub, sessionStore, transientSlots, outboundGuards,
    rolePresetFiles, bootstrapFs, configGuard, core,
  } = ctx;

  const {
    STATE_DIR, STICKER_FILE, USER_STICKERS_DIR, BUILTIN_STICKERS_DIR,
  } = paths;

  const {
    vars, qqEntityIds, wechatEntityIds, pendingCarryoverReasons,
    socialV2, biliRuntime, memContactsCache,
  } = sessionStore;

  const { log, appendActivity, readRoleState, resolveSessionRole } = bootstrapFs;
  const { canonicalV2Key, rememberAgentToken } = configGuard;

  const {
    isAgyBackend, api, sharedMemory, identity, isOwnerBiliSessionKey, v2ToolEnabled,
    biliClient, reminderStore, botPermissions, afterYouLife, sqliteMemory, runtimeDb,
    semanticAndRollover, stickerLibrary, companionAndSlow, wakeAndRoleHelpers,
    socialV2Persistence, tokenAndMode, sendChainAndQueue, mediaAndVoiceActions,
    snapshotAndNotices, wakePromptAndScheduler, contactsAndRunner,
  } = core;

  // ── B站漫游封面、巡检与持久化提醒 ──────────────────────────────────────────
  const biliRoamCover = createBiliRoamCoverRuntime({
    biliRuntime,
    canonicalV2Key,
    parsePlatformKey,
    sendChainFor: sendChainAndQueue.sendChainFor,
    rememberSendChain: sendChainAndQueue.rememberSendChain,
    getSendWebImageV2: () => mediaAndVoiceActions.sendWebImageV2,
    log,
  });
  services.register('biliRoamCover', biliRoamCover);
  eventBus.on(EVENTS.AI_BEFORE_TEXT_SEND, ({ key }) => biliRoamCover.queuePendingRoamCoverIfAny(key));
  eventBus.on(EVENTS.MANUAL_WEB_IMAGE_SENT, ({ key }) => biliRoamCover.clearPendingRoamCoverByKey(key));

  const biliPoll = createBiliPollRuntime({
    STICKER_FILE,
    USER_STICKERS_DIR,
    BUILTIN_STICKERS_DIR,
    getCfg: () => cfg,
    biliRuntime,
    biliClient,
    getStickerEntries: () => vars.stickerEntries,
    mergeLocalStickersIntoLibrary: stickerLibrary.mergeLocalStickersIntoLibrary,
    getVisibleStickerEntries: stickerLibrary.getVisibleStickerEntries,
    triggerBiliRoamShare: (...a) => services.get('bili').triggerBiliRoamShare(...a),
    dispatchBiliWakePrompt: (...a) => services.get('bili').dispatchBiliWakePrompt(...a),
    isAutonomyKernelActive: () => Boolean(services.optional('autonomy')?.isActive?.()),
    onOwnerActivityForSleepBust: (opts) => services.optional('autonomy')?.reportOwnerCrossChannelActivity?.(opts),
    onOwnerBiliTimelineEvent: (ev) => sqliteMemory?.recordTimelineNote?.({
      scope: 'owner_private',
      speaker: ev.speaker,
      summary: ev.text,
      sourceKind: 'bilibili',
      nowMs: ev.nowMs,
    }),
    appendActivity,
    log,
  });

  const biliAndReminder = createBiliAndReminderRuntime({
    cfg,
    api,
    isAgyBackend,
    socialV2,
    sqliteMemory,
    biliRuntime,
    biliClient,
    sharedMemory,
    reminderStore,
    onebotHealth: transportHub.onebotHealth,
    qqEntityIds,
    wechatEntityIds,
    pendingCarryoverReasons,
    getBot: transportHub.getBot,
    getDshReady: () => vars.dshReady,
    getCurrentMode: () => vars.currentMode,
    getSelfUserId: () => vars.selfUserId,
    getSelfDisplayName: () => vars.selfDisplayName,
    rememberAgentToken,
    recordBiliCommentTarget: biliPoll.recordBiliCommentTarget,
    runBiliPollTickImpl: biliPoll.runBiliPollTickImpl,
    scheduleBiliWatchImpl: biliPoll.scheduleBiliWatch,
    isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
    sendWebImageV2: mediaAndVoiceActions.sendWebImageV2,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    buildV2TargetTokenHeader: wakePromptAndScheduler.buildV2TargetTokenHeader,
    deliverPrompt: sendChainAndQueue.deliverPrompt,
    resolvePresetName: tokenAndMode.resolvePresetName,
    currentRoleHintV2: sendChainAndQueue.currentRoleHintV2,
    isOwnerBiliSessionKey,
    ensureChatModel: contactsAndRunner.ensureChatModel,
    v2ToolEnabled,
    resolveSessionRole,
    roleForWake: sendChainAndQueue.roleForWake,
    currentRoleHint: wakeAndRoleHelpers.currentRoleHint,
    selfIdentityTextV2: snapshotAndNotices.selfIdentityTextV2,
    noteReceiveHealth: contactsAndRunner.noteReceiveHealth,
    onReminderTriggered: (src) => eventBus.emit(EVENTS.PROACTIVE_EXTERNAL_FIRED, { source: src }),
    appendActivity,
    log,
  });
  services.register('bili', biliAndReminder);
  lifecycle.register('reminders', () => biliAndReminder.stopReminderWatch(), { priority: 15 });

  // ── 全局感知与跨通道抓包仲裁中枢（零 Live2D 依赖，常驻主插件 Node 进程） ──
  cfg.perception = normalizePerceptionConfig(cfg.perception);
  const perceptionHub = createPerceptionHub({
    ROOT,
    CODE_ROOT,
    getConfig: () => cfg.perception,
    getCircadianStatus: (ts) => sqliteMemory?.circadian?.getStatus?.(ts || Date.now()) || null,
    getPetManager: () => services.optional('pet.manager'),
    getPetScreenWatch: () => services.optional('pet.screen'),
    getNcmTogether: () => companionAndSlow.ncmTogether,
    onUsageDelta: (delta) => companionAndSlow.worldEndManager?.rolling?.recordDeviceUsageHourly?.(delta),
    onCircadianActivity: ({ nowMs }) => {
      try { sqliteMemory?.circadian?.recordOwnerActivity?.(nowMs, { source: 'pc_perception' }); } catch {}
    },
    log,
  });
  services.register('perception.hub', perceptionHub);
  perceptionHub.start();
  lifecycle.register('perception-hub', () => perceptionHub.stop(), { priority: 14 });

  const mobileWebhookHandler = createMobileWebhookHandler({
    getConfig: () => normalizePerceptionConfig(cfg.perception).mobile,
    perceptionHub,
    onUsageDelta: (delta) => companionAndSlow.worldEndManager?.rolling?.recordDeviceUsageHourly?.(delta),
    onCircadianSignal: ({ kind, nowMs }) => {
      try {
        if (kind === 'sleep_focus_on') services.optional('autonomy')?.enterSleepMode?.('iPhone 睡眠专注模式开启');
        else if (kind === 'sleep_focus_off') services.optional('autonomy')?.cancelSleepMode?.('iPhone 睡眠专注模式关闭');
        else sqliteMemory?.circadian?.recordOwnerActivity?.(nowMs, { source: 'mobile_webhook' });
      } catch {}
    },
    onCrossChannelActivity: (opts) => services.optional('autonomy')?.reportOwnerCrossChannelActivity?.(opts),
    log,
  });
  services.register('perception.mobile', mobileWebhookHandler);
  void mobileWebhookHandler.syncLanServer?.().catch(() => {});
  lifecycle.register('perception-mobile-lan', () => mobileWebhookHandler.stopLanServer?.(), { priority: 14 });

  const sceneSocialHooks = createSceneSocialHooksController({
    ROOT,
    perceptionHub,
    transientSlots,
    getConfig: () => normalizePerceptionConfig(cfg.perception),
    getOwnerKey: () => (cfg.ownerQQ ? `qq:private:${String(cfg.ownerQQ).trim()}` : ''),
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    isOwnerChatActiveRecently: (key, windowMs, nowMs) => {
      const st = wakeAndRoleHelpers.getSocialV2State(key);
      return Boolean(st?.lastIncomingAt && (nowMs - Number(st.lastIncomingAt)) <= windowMs);
    },
    isOwnerSleepingOrBusy: (nowMs) => Boolean(services.optional('autonomy')?.isInUnifiedSleep?.(nowMs)),
    wakeOwnerSession: (k, r) => wakePromptAndScheduler.sendWakePromptV2(k, r),
    ensureWakeable: core.ensureWakeableV2,
    log,
  });
  services.register('perception.socialHooks', sceneSocialHooks);
  sceneSocialHooks.start();
  lifecycle.register('perception-social-hooks', () => sceneSocialHooks.stop(), { priority: 14 });

  const auxChatJsonForSocial = ({ systemPrompt, userPrompt, timeoutMs, usageModule }) => {
    const sc = cfg.semanticAux || {};
    const sem = semanticAndRollover.semanticAux;
    if (!sem || typeof sem.chatJson !== 'function') return Promise.resolve(null);
    if (sc.backend === 'openai-compatible' && !String(sc.openaiBaseUrl || '').trim()) return Promise.resolve(null);
    return sem.chatJson({ systemPrompt, userPrompt, timeoutMs, usageModule: usageModule || 'scene_social_eval' });
  };

  const xChromeCdp = createXChromeCdpController({
    stateDir: paths.STATE_DIR,
    log,
  });

  const xPersonalConnector = createXPersonalConnector({
    getConfig: () => normalizePerceptionConfig(cfg.perception),
    worldEndManager: companionAndSlow.worldEndManager,
    perceptionHub,
    sceneSocialHooks,
    xChromeCdp,
    fetchImpl: proxyAwareFetch,
    chatJsonFn: auxChatJsonForSocial,
    log,
  });
  services.register('perception.x', xPersonalConnector);
  xPersonalConnector.start();
  lifecycle.register('x-personal', () => xPersonalConnector.stop(), { priority: 14 });

  const douyinPersonalConnector = createDouyinPersonalConnector({
    runtimeDb: sqliteMemory?.runtimeDb || null,
    getConfig: () => normalizePerceptionConfig(cfg.perception),
    getDouyinCdp: () => companionAndSlow.douyinCdp,
    getDouyinWatch: () => companionAndSlow.douyinWatch,
    worldEndManager: companionAndSlow.worldEndManager,
    perceptionHub,
    sceneSocialHooks,
    getCircadianStatus: (ts) => sqliteMemory?.circadian?.getStatus?.(ts || Date.now()) || null,
    chatJsonFn: auxChatJsonForSocial,
    log,
  });
  services.register('perception.douyin', douyinPersonalConnector);
  douyinPersonalConnector.start();
  lifecycle.register('douyin-personal', () => douyinPersonalConnector.stop(), { priority: 14 });

  const xWatchAndReader = createXWatchAndReaderController({
    ROOT,
    getConfig: () => normalizePerceptionConfig(cfg.perception),
    saveWatchlist: async (nextList) => {
      const nextPerc = normalizePerceptionConfig({
        ...(cfg.perception || {}),
        socialWatch: {
          ...(cfg.perception?.socialWatch || {}),
          xWatchlist: nextList,
        },
      });
      cfg.perception = nextPerc;
      ensureConfigStore({ ROOT, getCfg: () => cfg, readConfigObject, atomicWriteJson }).patchSection('perception', nextPerc, { reason: 'x_watchlist_update' });
    },
    xChromeCdp,
    fetchImpl: proxyAwareFetch,
    getInterestSeeds: () => services.optional('autonomy')?.getPublicInterestSeeds?.()?.seeds || [],
    enqueueThought: (t) => services.optional('autonomy')?.enqueueOwnerThought?.(t),
    evaluateSurfWithMood: (o) => services.optional('autonomy')?.evaluateSurfWithMood?.(o),
    log,
  });
  services.register('perception.xWatch', xWatchAndReader);

  // 双向抖音防冲突：自主刷抖音结束后，自动补跑此前礼让挂起的 8h 个人点赞采集
  companionAndSlow.douyinWatch?.setOnWatchStopped?.(() => {
    void douyinPersonalConnector.onAutonomousWatchStopped?.().catch(() => {});
  });

  // 延迟绑定全维拼图与统一门卫提供者到 perceptionHub（零 DI 膨胀、零循环依赖）
  perceptionHub.setXConnectorProvider(() => xPersonalConnector);
  perceptionHub.setXWatchProvider(() => xWatchAndReader);
  perceptionHub.setDouyinConnectorProvider(() => douyinPersonalConnector);
  perceptionHub.setWorldEndProvider(() => companionAndSlow.worldEndManager);
  perceptionHub.setAutonomyProvider(() => services.optional('autonomy'));

  // 反向挂载全局感知与外部源同步处理器到 World-End v3.0
  if (companionAndSlow.worldEndManager) {
    const weMgr = companionAndSlow.worldEndManager;
    weMgr.setSoftLiveContextProvider?.((ts) => perceptionHub.getSoftLiveContextForPrompt(ts));
    weMgr.setPerceptionSnapshotProvider?.(() => perceptionHub.getSnapshot());
    weMgr.setSameDayDouyinProvider?.((ts) => douyinPersonalConnector.getRecentSameDayLikes?.(ts) || []);
    weMgr.setDriftHookCallback?.(({ report }) => {
      void sceneSocialHooks.triggerDriftOrTodoCare({ report }).catch(() => {});
    });
    weMgr.setMoodShiftCallback?.(({ polarity }) => {
      // 双向情绪大幅起伏 -> 同步输入心情动力学引擎（共情 P0 接管或同频雀跃）
      try {
        const pol = String(polarity || '').toLowerCase();
        if (pol === 'negative' || pol === 'distressed') {
          services.optional('autonomy')?.emitMoodEvent?.({ type: 'owner_mood_distressed', scope: 'owner_private', reason: '私聊中察觉你情绪偏低落或乏力' }, { ownerDistressed: true });
        } else if (pol === 'positive' || pol === 'happy') {
          services.optional('autonomy')?.emitMoodEvent?.({ type: 'owner_mood_happy', scope: 'owner_private', reason: '私聊中察觉你状态很开心雀跃' });
        }
      } catch {}
      // 私聊检测到正/负双向情绪大幅起伏 -> 20m 冷却外静默异步补拉一次最新推文（零阻塞首气泡，并重置 1h 定时）
      void xPersonalConnector.requestOnDemandPoll({
        reason: `mood_shift:${polarity || 'shift'}`,
        allowWait: false,
      }).catch(() => {});
    });
    const xSyncFn = ({ sourceRow, inlineTweets, nowMs }) => ingestXArchiveSource({
      runtimeDb: sqliteMemory?.runtimeDb || weMgr._internals?.runtimeDb,
      sourceRow,
      inlineTweets,
      getCircadianStatus: (ts) => sqliteMemory?.circadian?.getStatus?.(ts || Date.now()) || null,
      nowMs,
    });
    weMgr.sources?.registerSyncHandler?.('x_archive', xSyncFn);
    weMgr.sources?.registerSyncHandler?.('x_live', xSyncFn);
  }

  // ── 桌面桌宠系统 ───────────────────────────────────────────────────────────
  const {
    petManager: desktopPetRuntime,
    petSessionBridge,
    petTactileEngine,
    petScreenWatch,
  } = createDesktopPetSystem({
    ROOT,
    CODE_ROOT,
    getConsoleToken: () => vars.liveConsoleToken,
    getAffectionScore: () => (cfg.ownerQQ && sqliteMemory?.getMemberAffinity
      ? sqliteMemory.getMemberAffinity('private', String(cfg.ownerQQ).trim())
      : 40),
    getAutonomyV3: () => services.optional('autonomy'),
    getNcmTogether: () => companionAndSlow.ncmTogether,
    getSemanticAux: () => semanticAndRollover.semanticAux,
    getPerceptionHub: () => services.optional('perception.hub'),
    getOwnerKey: () => (cfg.ownerQQ ? `qq:private:${String(cfg.ownerQQ).trim()}` : ''),
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    wakeOwnerSession: (k, r) => wakePromptAndScheduler.sendWakePromptV2(k, r),
    transientSlots,
    log,
  });
  services.register('pet.manager', desktopPetRuntime);
  services.register('pet.bridge', petSessionBridge);
  services.register('pet.tactile', petTactileEngine);
  services.register('pet.screen', petScreenWatch);
  lifecycle.register('desktop-pet', () => desktopPetRuntime.shutdown(), { priority: 15 });

  eventBus.on(EVENTS.OWNER_CROSS_CHANNEL_BUBBLE, ({ key, direction, text: bubbleText }) => {
    if (identity.isOwnerQqSessionKey(key)) {
      desktopPetRuntime?.notifyCrossChannelOwnerMessage?.({ channel: 'qq', direction, text: bubbleText });
    } else if (identity.isOwnerWechatSessionKey(key)) {
      desktopPetRuntime?.notifyCrossChannelOwnerMessage?.({ channel: 'wechat', direction, text: bubbleText });
    }
  });

  // ── 联机游戏中心 ───────────────────────────────────────────────────────────
  const gameCenterRuntime = createGameCenterSystem({
    ROOT,
    STATE_DIR,
    getBoundBridgePort: () => Number(cfg.consolePort) || 3120,
    getAgyModel: () => String(cfg.agy?.model || 'gemini-4-neon-medium'),
    getSemanticAux: () => semanticAndRollover.semanticAux,
    getRoleInfo: () => {
      const roleName = String(readRoleState()?.role || '双子星猫').trim() || '双子星猫';
      let content = '';
      try { content = rolePresetFiles.readRoleContent(roleName) || ''; } catch {}
      return { name: roleName, content };
    },
    getSqliteMemory: () => sqliteMemory,
    getSocialV2: () => socialV2,
    getContactsCache: () => memContactsCache,
    getNcmTogether: () => companionAndSlow.ncmTogether,
    getBot: transportHub.getBot,
    fetchImpl: proxyAwareFetch,
    getOwnerQQ: () => String(cfg.ownerQQ || '').trim(),
    getPetBridge: () => services.optional('pet.bridge'),
    recordDirectUsage: tokenAndMode.recordDirectUsage,
    resolveSelfAvatarPath: mediaAndVoiceActions.resolveSelfAvatarPath,
    sendToQQ: sendChainAndQueue.sendToQQ,
    log,
  });
  services.register('gameCenter', gameCenterRuntime);
  lifecycle.register('game-center', () => { void gameCenterRuntime.shutdown(); }, { priority: 15 });

  // ── 自驱引擎 V3（独立 autonomy-v3.sqlite + 出站守卫注册 + EventBus 订阅） ──
  const autonomyV3 = createAutonomySystemV3({
    rootDir: ROOT,
    stateDir: STATE_DIR,
    runtimeDb: null,
    legacyRuntimeDb: sqliteMemory?.getRuntimeDb?.() || null,
    getCfg: () => cfg,
    getSocialV2: () => socialV2,
    getCurrentMode: () => vars.currentMode,
    getDshReady: () => vars.dshReady,
    isOnebotOnline: transportHub.isOnebotOnline,
    isWechatOnline: transportHub.isWechatOnline,
    resolveOwnerWechatUid: identity.resolveOwnerWechatUid,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    isSessionAllowed: tokenAndMode.isSessionAllowedInCurrentMode,
    isConversationBusyV2: wakePromptAndScheduler.isConversationBusyV2,
    ensureWakeableV2: core.ensureWakeableV2,
    sendWakePromptV2: wakePromptAndScheduler.sendWakePromptV2,
    getDouyinWatch: () => companionAndSlow.douyinWatch,
    getBiliRuntime: () => biliRuntime,
    getBiliClient: () => biliClient,
    triggerBiliRoamShare: biliAndReminder.triggerBiliRoamShare,
    getNcmTogether: () => companionAndSlow.ncmTogether,
    getDailyScheduleSlot: (ts) => afterYouLife?.buildAutonomyScheduleContext?.(ts) ?? null,
    getSqliteMemory: () => sqliteMemory,
    getRoleName: () => String(readRoleState()?.role || '').trim(),
    getRoleText: () => {
      try {
        const rn = String(readRoleState()?.role || '').trim();
        return rn && typeof rolePresetFiles?.readRoleContent === 'function' ? (rolePresetFiles.readRoleContent(rn) || '') : '';
      } catch {
        return '';
      }
    },
    getPetScreenWatch: () => services.optional('pet.screen'),
    getPerceptionHub: () => services.optional('perception.hub'),
    getXWatchAndReader: () => services.optional('perception.xWatch'),
    getDouyinPersonal: () => services.optional('perception.douyin'),
    getWorldEndManager: () => companionAndSlow.worldEndManager,
    getDesktopPetRuntime: () => services.optional('pet.manager'),
    semanticAux: semanticAndRollover.semanticAux,
    pendingNcmEventByKey: sessionStore.pendingNcmEventByKey,
    transientSlots,
    convKey,
    log,
  });
  services.register('autonomy', autonomyV3);
  lifecycle.register('autonomy-v3', () => autonomyV3?.stop?.(), { priority: 35 });

  // 公开记忆兴趣反哺挂载至抖音自主观看与 B 站漫游
  companionAndSlow.douyinWatch?.setInterestSeedsProvider?.(() => autonomyV3.getPublicInterestSeeds());
  biliAndReminder.setPublicInterestSeedsProvider?.(() => autonomyV3.getPublicInterestSeeds());

  // 反向注册出站守卫与事件订阅，彻底斩断 Core -> Autonomy 的直接依赖
  outboundGuards.registerProactiveTurnChecker('autonomy-v3', (k) => Boolean(autonomyV3?.isProactiveTurnActive?.(k)));
  outboundGuards.registerBeforeSendGuard('autonomy-v3-draft-judge', (k, txt) => autonomyV3?.judgeOutgoingProactiveDraft?.(k, txt), { priority: 50 });

  eventBus.on(EVENTS.OWNER_RAW_SLEEP_TAG, ({ key }) => autonomyV3?.onOwnerRawSleepTag?.(key));
  eventBus.on(EVENTS.GROUP_NOTEBOOK_NOTE, (opts) => autonomyV3?.recordGroupModelNotebookNote?.(opts));
  eventBus.on(EVENTS.PROACTIVE_EXTERNAL_FIRED, ({ source }) => autonomyV3?.recordExternalProactive?.(source));

  // 薄适配接口（对齐下游路由签名）
  const ownerProactiveCompat = {
    getOwnerProactiveSchedule: () => projectLegacyScheduleFromV3(autonomyV3.getConfigRecord().config),
    getCombinedOwnerContextV2: () => ({
      op: autonomyV3.getCompatOwnerStatus(),
      recentMessages: autonomyV3.planner.getCombinedOwnerMessages(),
    }),
    enqueueOwnerProactiveThoughtV2: (o) => autonomyV3.enqueueOwnerThought(o),
    resolveOwnerProactiveTargetKey: (h) => autonomyV3.resolveOwnerTargetKey(h),
    scheduleProactiveCheckV2: () => 0,
    ensureOwnerProactiveState: (st) => {
      if (st && (!st.ownerProactive || typeof st.ownerProactive !== 'object')) {
        st.ownerProactive = normalizeOwnerProactiveState();
      }
      return st?.ownerProactive || normalizeOwnerProactiveState();
    },
    clearOwnerAlarmTimers: () => autonomyV3.planner.clearAlarmTimers(),
    createOwnerEventAlarmV2: (_k, o) => autonomyV3.createAlarm(o),
    cancelOwnerEventAlarmV2: (_k, id, r) => autonomyV3.cancelAlarm(id, r),
    enterOwnerSleepModeV2: (_k, r, o) => autonomyV3.enterSleepMode(r, o),
    cancelOwnerSleepModeV2: (_k, r) => autonomyV3.cancelSleepMode(r),
    wakeResetOwnerProactiveV2: (_k, r) => autonomyV3.cancelSleepMode(r, { resetUnanswered: true }),
    confirmPendingSleepIfDueV2: (t) => autonomyV3.confirmPendingSleepIfDue(t),
    reportOwnerActivityForSleepBustV2: (o) => autonomyV3.reportOwnerCrossChannelActivity(o),
    cancelSceneWatchHookV2: (id) => ({ ok: autonomyV3.cancelLease(id) }),
    adjustOwnerSlotByBotV2: (_k, o) => autonomyV3.planner.adjustSlotByBot(o),
    clearOwnerProactiveLogsV2: () => { autonomyV3.clearLogs(); return { ok: true }; },
    onOwnerRawSleepTagV2: (k) => autonomyV3.onOwnerRawSleepTag(k),
    onOwnerPrivateIncomingV2: (k, st, txt) => autonomyV3.onOwnerPrivateIncoming(k, st, txt),
    onOwnerPrivateSentV2: (k, st, list) => autonomyV3.onOwnerPrivateSent(k, st, list),
    onOwnerProactiveTurnEndedV2: (k, replied) => autonomyV3.onOwnerProactiveTurnEnded(k, replied),
    triggerOwnerStartupProactiveCheckV2: () => {},
    runOwnerProactiveCheckNowV2: (_k, o) => autonomyV3.evaluateHeartbeat({ force: Boolean(o?.force) }),
    scheduleOwnerProactiveV2: () => 0,
    getOwnerProactiveStatusV2: () => autonomyV3.getCompatOwnerStatus(),
  };
  services.register('ownerProactive', ownerProactiveCompat);

  // ── 远程任务、加群审批与管理员切模型指令 ────────────────────────────────────
  const remoteTaskRunner = createRemoteTaskRunner({
    ROOT,
    stateDir: STATE_DIR,
    workspaceDir: ROOT,
    fetchImpl: proxyAwareFetch,
    getCfg: () => cfg,
    sendToQQ: sendChainAndQueue.sendToQQ,
    getSocialV2: () => socialV2,
    getBot: transportHub.getBot,
    sqliteMemory,
    recordDirectUsage: tokenAndMode.recordDirectUsage,
    redactSensitiveText: sendChainAndQueue.redactKnownTokensOnly,
    appendActivity,
    log,
  });
  services.register('remoteTaskRunner', remoteTaskRunner);

  const joinRequestManager = createJoinRequestManager({
    runtimeDb,
    getCfg: () => cfg,
    getBot: transportHub.getBot,
    getSelfUserId: () => vars.selfUserId,
    botPermissions,
    isOwnerUser: identity.isOwnerUser,
    sendToQQ: sendChainAndQueue.sendToQQ,
    convKey,
    appendActivity,
    log,
  });
  services.register('joinRequestManager', joinRequestManager);

  const handleAdminModelCommand = createAdminModelCommandHandler({
    ROOT,
    getCfg: () => cfg,
    getState: () => vars.state,
    getApi: () => api,
    getIsAgyBackend: () => isAgyBackend,
    readConfigObject,
    atomicWriteJson,
    agyEffortOptions,
    normalizeReasoningEffort,
    bumpModelSelectionEpoch: () => { vars.modelSelectionEpoch += 1; },
    log,
  });
  services.register('adminModelCommand', handleAdminModelCommand);

  // ── 加载持久化会话状态、回填记忆 V3 与初始提示词 ────────────────────────────
  socialV2Persistence.loadSocialV2State();
  if (cfg.socialV2?.memoryV2?.enabled !== false) {
    try {
      const bf = sqliteMemory.backfillFromSocialV2(socialV2.conversations);
      if (!bf.skipped && (bf.eventsAdded || bf.profilesAdded || bf.factsAdded)) {
        log(`[memory-sqlite] 已从存量 social-v2 自动回填历史记忆: 事件=${bf.eventsAdded}, 事实=${bf.factsAdded}, 画像=${bf.profilesAdded}`);
      }
    } catch (bfErr) {
      log(`[memory-sqlite] 历史记忆回填异常: ${bfErr?.message ?? bfErr}`);
    }
  }
  socialV2Persistence.loadInitialPrompts();

  Object.assign(ctx.plugins, {
    perceptionHub,
    mobileWebhookHandler,
    sceneSocialHooks,
    xPersonalConnector,
    xWatchAndReader,
    douyinPersonalConnector,
    biliRoamCover,
    biliPoll,
    biliAndReminder,
    desktopPetRuntime,
    petSessionBridge,
    petTactileEngine,
    petScreenWatch,
    gameCenterRuntime,
    autonomyV3,
    autonomyKernel: autonomyV3,
    ownerProactiveCompat,
    remoteTaskRunner,
    joinRequestManager,
    handleAdminModelCommand,
  });

  return ctx;
}
