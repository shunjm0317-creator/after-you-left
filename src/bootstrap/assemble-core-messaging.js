/**
 * L3–L6 核心消息引擎与运行时装配器 (src/bootstrap/assemble-core-messaging.js)
 *
 * 严格单向拓扑顺序构建，杜绝兄弟工厂间闭包成环：
 * - 所有跨层/后置回调一律经由 L1 `services`（ServiceContainer）端口与 `eventBus` 解耦；
 * - 所有出站品控与临时挂件一律经由 L2 `outboundGuards` 与 `transientSlots` 隔离；
 * - 所有通道路由一律经由 L2 `transportHub` 提供。
 */
import path from 'node:path';
import { selectRoleText } from '../role-card.js';
import { createPromptAuditStore } from '../prompt-audit.js';
import { text } from '../onebot-client.js';
import {
  AgyApiClient,
  inspectBotAgyHomeCredentials,
  normalizeContextGuardConfig,
  syncBotAgyHomeCredentials,
} from '../agy-client.js';
import { createBiliClient, normalizeBiliConfig } from '../bili-client.js';
import { createAfterYouLife } from '../after-you-life.js';
import { createSharedMemoryStore, normalizeSharedMemoryConfig } from '../shared-memory.js';
import { selectHybridMemories } from '../bm25-search.js';
import {
  createGroupWelcomeTracker,
  createRepeatChainTracker,
  recordSmartChimeReply,
  transcribeIncomingVoiceSegments,
} from '../group-enhancements.js';
import { detectAudioFormat } from '../native-media.js';
import { createBotPermissionsManager } from '../bot-permissions.js';
import { createSilenceJudge } from '../silence-judge.js';
import { loadMonitor } from '../load-monitor.js';
import { createRuntimeMetrics } from '../runtime-metrics.js';
import { sanitizeDisplayName, isDirectedAtAi } from '../shared/text-utils.js';
import { createMemoryV3Engine } from '../memory-v3/index.js';
import { createMusicClient } from '../music-client.js';
import { proxyAwareFetch } from '../system-proxy.js';
import { mdToPlain, truncateText } from '../md-to-plain.js';
import { normalizeOwnerProactiveState } from '../owner-proactive.js';
import {
  parsePlatformKey,
  isGroupSessionKey,
  isPrivateSessionKey,
} from '../platform-key.js';
import { isDefaultInternalSummaryOutput } from '../v2-hybrid-speedup.js';
import { computeMoodTypingScale } from '../autonomy-v20.js';
import { createRuntimeDb } from '../runtime-db.js';
import { createSlowWorkerPool } from '../slow-worker-pool.js';
import { compressImageForSticker } from '../media-normalize.js';
import {
  computeImageDHash,
  computeImageDHashAsync,
  importStickerBatch,
  importStickerBatchAsync,
} from '../sticker-ops.js';
import { SENSITIVE_RE } from '../sensitive.js';
import { compactModelMessage, describeAge, sanitizeUntrustedText } from '../qq-model-view.js';
import { safeFetchBuffer } from '../safe-fetch.js';
import { createMediaPipeline, getImageDimensions, mimeFromBuffer } from '../bridge/media-pipeline.js';
import { createFactCheckStore } from '../fact-check.js';
import { createReminderStore } from '../reminders.js';
import { createExtensionManager } from '../extensions-loader.js';
import { createIdentityResolver } from '../identity-links.js';
import { sanitizeForwardId } from '../forward.js';
import {
  saveStickerStore,
  normalizeStickerEntry,
  findSticker,
  stickerForScope,
  applyStickerNote,
  normalizeNoteScope,
  noteScopeVisible,
  getStickerPrivacyScope,
} from '../sticker-lib.js';
import {
  normalizeModeInput,
  settingFromDshNamespace,
  readJsonSafe,
  atomicWriteJson,
  SILENT_MARKER,
  isSilentMarker,
  isSendToolName,
  SPACE_SPLIT_HINT,
  DIRECTION_HINT,
  escapeCqText,
  sanitizeRoleName,
  normalizeOwnerQQ,
  ignoredSender,
  sleep,
  convKey,
  withTimeout,
  segmentsToText,
} from '../bridge/bootstrap-fs-and-lock.js';
import {
  SEND_TIMEOUT_MS,
  DSH_CONTROL_TIMEOUT_MS,
  BOUND_SESSION_ID_RE,
  APPROVE_WORDS,
  REJECT_WORDS,
} from '../bridge/config-and-token-guard.js';
import { createStickerLibraryRuntime } from '../bridge/sticker-library-runtime.js';
import { createVoiceAndMusicRuntime } from '../bridge/voice-and-music-runtime.js';
import { createMediaAndVoiceActions } from '../bridge/v2-media-and-voice-actions.js';
import { createStickerCollectAndNotesRuntime } from '../bridge/sticker-collect-and-notes.js';
import { createSlangRuntime } from '../bridge/slang-runtime.js';
import { createDeliveryCursorManager } from '../bridge/delivery-cursors.js';
import { createCompanionAndSlowRuntime } from '../bridge/companion-and-slow-runtime.js';
import { createTokenAndModeLifecycle } from '../bridge/token-and-mode-lifecycle.js';
import { createContactsAndSessionRunner } from '../bridge/contacts-and-session-runner.js';
import { createSendChainAndPromptQueue } from '../bridge/qq-send-chain-and-prompt-queue.js';
import { createBurstAndV2Sender } from '../bridge/burst-and-v2-sender.js';
import { createWakeAndRoleHelpers } from '../bridge/social-v2-wake-and-role-helpers.js';
import { createSocialV2Persistence } from '../bridge/social-v2-persistence.js';
import { createGroupMemberAndReplyResolver } from '../bridge/group-member-reply-resolver.js';
import { createSnapshotAndNoticesRuntime } from '../bridge/social-v2-snapshot-and-notices.js';
import { createAuditAndToolLogManager } from '../bridge/audit-and-tool-log.js';
import { createWakePromptAndScheduler } from '../bridge/wake-prompt-and-scheduler.js';
import { createIncomingCommandAndChatHandler } from '../bridge/incoming-command-and-chat-handler.js';
import { createMuxAndNoticeRuntime } from '../bridge/mux-and-notice-runtime.js';
import { createSemanticAndRolloverRuntime } from '../bridge/aux-runtime-wiring.js';
import { createConversationStore } from '../domain/conversation/conversation-store.js';
import { EVENTS } from '../kernel/event-bus.js';

const ACTIVE_WAIT_LEASE_MS = 15 * 60 * 1000;
const TURN_BUSY_LEASE_MS = 15 * 60 * 1000;
const RESTORED_TURN_GRACE_MS = 45 * 1000;
const SILENT_TURN_TIMEOUT_MS = 300000;
const MAX_SEEN_MESSAGE_IDS = 500;
const SLANG_RESEARCH_COOLDOWN_MS = 10 * 60 * 1000;

const SESSION_WAKE_PRESETS = Object.freeze({
  at_only: Object.freeze({ label: '仅@唤醒', mode: 'diving', atMention: true, nameMention: false, keywordsFromGlobal: false, question: false, poke: false, anyMessage: false, probability: 0, proactiveDisabled: true }),
  eco: Object.freeze({ label: '极简省流', mode: 'diving', atMention: true, nameMention: true, keywordsFromGlobal: false, question: false, poke: false, anyMessage: false, probability: 0.02, proactiveDisabled: true }),
  balanced: Object.freeze({ label: '日常均衡', mode: 'diving', atMention: true, nameMention: true, keywordsFromGlobal: true, question: false, poke: true, anyMessage: false, probability: 0.05, proactiveDisabled: false }),
  lively: Object.freeze({ label: '活跃群聊', mode: 'diving', atMention: true, nameMention: true, keywordsFromGlobal: true, question: true, poke: true, anyMessage: false, probability: 0.3, proactiveDisabled: false }),
});

export async function assembleCoreMessaging(ctx) {
  const {
    ROOT, CODE_ROOT, paths, cfg, eventBus, lifecycle, services, configStore,
    transportHub, sessionStore, transientSlots, outboundGuards, promptRegistry, promptAssembler,
    rolePresetFiles, bootstrapFs, configGuard, setOwnerWechatUidResolver,
  } = ctx;

  const {
    STATE_DIR, ROLE_STATE_FILE, SLANG_FILE, SLANG_SESSION_FILE, SOCIAL_V2_FILE,
    INITIAL_PROMPTS_FILE, STICKER_FILE, SHARED_MEMORY_FILE, FEEDBACK_FILE, TOOL_LOG_FILE,
    TOKEN_USAGE_FILE, BUILTIN_STICKERS_DIR, USER_STICKERS_DIR, ROLE_INJECT_FILE,
    CONTACTS_CACHE_FILE, WECHAT_ID_MAP_FILE,
  } = paths;

  const {
    vars, reverse, collectors, sendToolSucceededSessions, v2TurnStartAt, toolCallNames,
    pendingSendToolCalls, pendingWakeKeys, activeTurnReadOnlyLeases, hostLookupUsedKeys,
    activeWaits, turnLeaseNoted, pendingWakeLeaseTimers, wakeConfigUpdatedKeys, markReadCalledKeys,
    wakeConfigMissCount, sessionPromises, promptQueues, pendingCarryoverReasons, genericWakeCounter,
    genericChannelLocks, pendingNcmEventByKey, messageMediaStore, seenForwardIds, seenMessageIds,
    forwardMediaRefs, modelAppliedSessions, sessionTransportMap, qqEntityIds, wechatEntityIds,
    slangWindows, slangExtractionCooldowns, slangSubmitTimes, feedbackTimes, turnNoticeTimes,
    slangResearchingIds, learnerSessions, learnerCollectors, learnerWaiters,
    factCheckAutoCooldown, pendingFactCheckPrevCooldown, pendingFactCheckByKey,
    social, socialV2, biliRuntime, memContactsCache, sessionRegistry,
    rollbackFactCheckAutoCooldown, clearPendingFactCheckCooldown, randInt,
  } = sessionStore;

  const {
    log, appendActivity, createCappedLogger, readRoleState, writeRoleState,
    resolveSessionRole, saveState,
  } = bootstrapFs;

  const {
    KNOWN_AGENT_TOKENS, EXTRA_PROTECTED_TOKENS, rememberAgentToken, forgetAgentToken,
    rememberProtectedCredential, hasKnownTokenFragment, redactSensitiveText,
    extractMediaFromSegments, matchesPlatformScopedList, allowed, canonicalV2Key, encodeSelfKey,
  } = configGuard;

  // ── L3: 推理引擎客户端、基础存储与能力组件 ──────────────────────────────────
  const isAgyBackend = cfg.backend !== 'dsh';
  for (const [key, sessionId] of Object.entries(vars.state.sessions)) reverse.set(sessionId, key);
  if (isAgyBackend) {
    cfg.dsh.provider = 'antigravity';
    cfg.dsh.model = cfg.agy.model;
    cfg.dsh.reasoningEffort = cfg.agy.effort;
  }
  cfg.agy.contextGuard = normalizeContextGuardConfig(cfg.agy?.contextGuard);
  const startupBotAgyHome = String(cfg.agy?.botAgyHome || process.env.BOT_AGY_HOME || '').trim();
  if (startupBotAgyHome) {
    try {
      const preCreds = inspectBotAgyHomeCredentials(startupBotAgyHome);
      if (!preCreds.hasCredentials) {
        const bootSync = syncBotAgyHomeCredentials({
          targetHomeDir: startupBotAgyHome,
          dataDir: ROOT,
          workspaceDir: cfg.agy.workspaceDir,
        });
        if (bootSync.ok && bootSync.syncedCount > 0) {
          log(`[botAgyHome] 已自动为独立隔离目录同步桌面端登录凭据 (files=${bootSync.syncedCount}, hasCreds=${bootSync.hasCredentials})`);
        }
      }
    } catch {}
  }

  loadMonitor.enable(cfg.agy?.performance?.metrics !== false);
  const runtimeMetrics = createRuntimeMetrics();
  const promptAudit = createPromptAuditStore({ maxEntries: 40 });
  const afterYouLife = createAfterYouLife({ rootDir: ROOT, atomicWriteJson, log });

  const api = new AgyApiClient({
    backendMode: cfg.agy?.backendMode || 'auto',
    performance: cfg.agy?.performance,
    recordPerformance: (...args) => runtimeMetrics.recordPerformance(...args),
    binaryPath: cfg.agy.binaryPath,
    dataDir: ROOT,
    botAgyHome: startupBotAgyHome,
    workspaceDir: cfg.agy.workspaceDir,
    stateFile: path.join(STATE_DIR, 'agy-sessions.json'),
    defaultModel: cfg.agy.model,
    defaultEffort: cfg.agy.effort,
    turnTimeoutMs: cfg.agy.turnTimeoutMs,
    maxThinkingMs: cfg.agy.maxThinkingMs,
    maxThinkingChars: cfg.agy.maxThinkingChars,
    warmIdleTtlMs: cfg.agy.warmIdleTtlMs,
    maxConcurrentTurns: cfg.agy?.maxConcurrentTurns ?? 2,
    contextGuard: cfg.agy.contextGuard,
    externalApi: cfg.agy?.externalApi,
    log,
    resolveKey: (sid) => reverse.get(sid)
      || (String(sid || '').startsWith('bili-') ? String(sid) : '')
      || (learnerSessions.has(sid) || (vars.slangLearnerSessionId && sid === vars.slangLearnerSessionId) ? 'slang:learner' : ''),
    resolveSessionToken: (sid) => {
      const k = reverse.get(sid)
        || (String(sid || '').startsWith('bili-') ? String(sid) : '')
        || (learnerSessions.has(sid) || (vars.slangLearnerSessionId && sid === vars.slangLearnerSessionId) ? 'slang:learner' : '');
      if (!k) return '';
      const v2st = services.optional('social.wakeHelpers')?.findSocialV2StateReadOnly?.(k) || socialV2.conversations.get(k) || null;
      if (v2st?.agentToken) return String(v2st.agentToken);
      if (biliRuntime.sessionTokens.has(k)) return String(biliRuntime.sessionTokens.get(k) || '');
      if (/^(?:bili-dm:\d{1,20}|bili-inbox:\d{1,20}|bili-roam(?:-comment)?)$/.test(k)) {
        return services.optional('bili')?.getBiliSessionToken?.(k) || '';
      }
      return '';
    },
    resolveMcpProfile: (sid) => {
      const k = reverse.get(sid) || '';
      if (!k) return '';
      if (isGroupSessionKey(k)) {
        return cfg.socialV2?.fastPath?.scopedReadOnlyMcp === true ? 'group_readonly' : 'group_scoped';
      }
      return 'full';
    },
  });

  const extensionManager = createExtensionManager({
    extensionsDir: path.join(ROOT, 'extensions'),
    stateDir: STATE_DIR,
    sandboxHomeDir: path.join(STATE_DIR, 'plugin-sandbox-home'),
    log,
  });
  await extensionManager.init();
  extensionManager.startWatch();
  lifecycle.register('extensions', () => {
    extensionManager.close?.();
    extensionManager.stopWatch();
  }, { priority: 15 });
  lifecycle.register('agy-warm-procs', () => api.closeAllWarmProcesses?.(), { priority: 25 });
  void api.refreshClientLsStatus({ force: true }).catch(() => {});

  async function fetchModelCatalog() {
    try {
      return await api.callUnary('session.modelCatalog', {});
    } catch (error) {
      const message = String(error?.message ?? error);
      if (!/not.?found|unknown|unsupported|404|invalid server-response/i.test(message)) throw error;
      return api.callUnary('session.models', {});
    }
  }

  cfg.sharedMemory = normalizeSharedMemoryConfig(cfg.sharedMemory);
  const sharedMemory = createSharedMemoryStore({
    filePath: SHARED_MEMORY_FILE,
    getConfig: () => cfg.sharedMemory,
  });

  const identity = createIdentityResolver({
    getCfg: () => cfg,
    getWechatFriends: () => [
      ...(Array.isArray(memContactsCache?.friends) ? memContactsCache.friends : []),
      ...(Array.isArray(vars.state?.contacts?.friends) ? vars.state.contacts.friends : []),
    ],
    getWechatIdMap: () => {
      const raw = readJsonSafe(WECHAT_ID_MAP_FILE, null);
      return raw?.entries && typeof raw.entries === 'object' ? raw.entries : raw;
    },
    getWechatEntityIds: () => wechatEntityIds,
  });
  setOwnerWechatUidResolver(identity.resolveOwnerWechatUid);
  services.register('identity', identity);

  function isOwnerBiliSessionKey(sessionKey) {
    const ownerMid = String(cfg.bilibili?.ownerMid || '').trim();
    return Boolean(ownerMid && sessionKey === `bili-dm:${ownerMid}`);
  }
  function v2ToolEnabled(flag) {
    return cfg.socialV2?.tools?.[flag] !== false;
  }

  cfg.bilibili = normalizeBiliConfig(cfg.bilibili);
  const biliClient = createBiliClient({ dataDir: ROOT });
  const musicClient = createMusicClient({ dataDir: ROOT, log });
  const repeatChain = createRepeatChainTracker();
  const groupWelcomeTracker = createGroupWelcomeTracker();
  const factCheckStore = createFactCheckStore(STATE_DIR);
  const reminderStore = createReminderStore({ filePath: path.join(STATE_DIR, 'reminders.json'), log });
  const botPermissions = createBotPermissionsManager({ stateDir: STATE_DIR, atomicWriteJson });
  const silenceJudge = createSilenceJudge(cfg.socialV2?.silenceJudge);

  const sqliteMemory = createMemoryV3Engine({
    dataDir: ROOT,
    stateDir: STATE_DIR,
    affectionConfig: cfg.socialV2?.affection,
    getOwnerQq: () => cfg.ownerQQ,
    getOwnerWechatId: () => identity.resolveOwnerWechatUid(),
    getRoleName: () => String(readRoleState()?.role || '').trim(),
    getMoodState: () => services.optional('autonomy')?.getMoodSnapshot?.() ?? null,
    log,
  });
  lifecycle.register('sqlite-memory', () => sqliteMemory.close(), { priority: 40 });
  api.setSqliteMemory?.(sqliteMemory);

  const runtimeDb = createRuntimeDb({ stateDir: STATE_DIR, log });
  const slowWorkerPool = createSlowWorkerPool({
    enabled: cfg.socialV2?.fastPath?.workerOffload !== false,
    log,
  });

  const semanticAndRollover = createSemanticAndRolloverRuntime({
    ROOT,
    STATE_DIR,
    getCfg: () => cfg,
    getApi: () => api,
    getState: () => vars.state,
    getIsAgyBackend: () => isAgyBackend,
    runtimeDb,
    slowWorkerPool,
    proxyAwareFetch,
    compressPrivateSessionSummaryV2: (...a) => services.get('social.scheduler').compressPrivateSessionSummaryV2(...a),
    recordDirectUsage: (entry) => services.optional('tokenAndMode')?.recordDirectUsage?.(entry),
    sanitizeUntrustedText,
    truncateText,
    log,
  });

  const mediaPipeline = createMediaPipeline({
    getCfg: () => cfg,
    getCurrentMode: () => vars.currentMode,
    getBot: transportHub.getBot,
    getBotForMedia: transportHub.getBotForMedia,
    getSocialV2: () => socialV2,
    getSocialV2State: (k) => services.get('social.wakeHelpers').getSocialV2State(k),
    getMessageMediaStore: () => messageMediaStore,
    extractMediaFromSegments,
    log,
  });

  // ── L4: 辅助群/审计/表情/陪听与持久化组件 ──────────────────────────────────
  const groupMemberResolver = createGroupMemberAndReplyResolver({
    getBotForKey: transportHub.getBotForKey,
    segmentsToText,
    extractMediaFromSegments,
    rememberSeenForwardIds: (...a) => services.get('social.wakeHelpers').rememberSeenForwardIds(...a),
    log,
  });

  const auditAndToolLog = createAuditAndToolLogManager({
    feedbackFile: FEEDBACK_FILE,
    toolLogFile: TOOL_LOG_FILE,
    readJsonSafe,
    atomicWriteJson,
    createCappedLogger,
    redactSensitiveText,
    log,
  });

  const stickerLibrary = createStickerLibraryRuntime({
    cfg,
    stickerFile: STICKER_FILE,
    builtinStickersDir: BUILTIN_STICKERS_DIR,
    userStickersDir: USER_STICKERS_DIR,
    maxMediaBytes: mediaPipeline.MAX_MEDIA_BYTES,
    mediaFetchAllowPorts: mediaPipeline.MEDIA_FETCH_ALLOW_PORTS,
    getStickerEntries: () => vars.stickerEntries,
    getBotForKey: transportHub.getBotForKey,
    setStickerEntries: (list) => { vars.stickerEntries = Array.isArray(list) ? list : []; },
    isStickerStoreWritable: () => vars.stickerStoreWritable,
    getBot: transportHub.getBot,
    log,
  });
  vars.stickerEntries = stickerLibrary.mergeLocalStickersIntoLibrary(vars.stickerEntries);
  if (vars.stickerEntries.length > 0 && vars.stickerStoreWritable) {
    try { saveStickerStore(STICKER_FILE, vars.stickerEntries); } catch {}
  }

  const companionAndSlow = createCompanionAndSlowRuntime({
    ROOT,
    CODE_ROOT,
    STATE_DIR,
    getCfg: () => cfg,
    getApi: () => api,
    getBot: transportHub.getBot,
    getIsAgyBackend: () => isAgyBackend,
    getDshReady: () => vars.dshReady,
    getCurrentMode: () => vars.currentMode,
    getSocialV2: () => socialV2,
    getSelfDisplayName: () => vars.selfDisplayName,
    getSelfUserId: () => vars.selfUserId,
    getSemanticAux: () => semanticAndRollover.semanticAux,
    getFetchMediaData: () => mediaPipeline.fetchMediaData,
    proxyAwareFetch,
    genericWakeCounter,
    genericChannelLocks,
    pendingNcmEventByKey,
    learnerSessions,
    learnerCollectors,
    waitLearnerTurn: (...a) => services.get('slang').waitLearnerTurn(...a),
    ensureChatModel: (...a) => services.get('sessionRunner').ensureChatModel(...a),
    currentRoleHintV2: (...a) => services.get('sendChain').currentRoleHintV2(...a),
    sharedMemory,
    runtimeDb,
    slowWorkerPool,
    sqliteMemory,
    readRoleState,
    readRoleContent: rolePresetFiles.readRoleContent,
    readJsonSafe,
    atomicWriteJson,
    convKey,
    canonicalV2Key,
    isSessionAllowedInCurrentMode: (k) => services.get('tokenAndMode').isSessionAllowedInCurrentMode(k),
    ensureWakeableV2: (...a) => services.get('social.wakeControl').ensureWakeableV2(...a),
    getSocialV2State: (k) => services.get('social.wakeHelpers').getSocialV2State(k),
    saveSocialV2State: (...a) => services.get('social.persistence').saveSocialV2State(...a),
    getAutonomyKernel: () => services.optional('autonomy'),
    enqueueOwnerThought: (...a) => services.optional('autonomy')?.enqueueOwnerThought?.(...a),
    sendWakePromptV2: (...a) => services.get('social.scheduler').sendWakePromptV2(...a),
    isSilentMarker,
    hasKnownTokenFragment,
    rememberProtectedCredential,
    resolveSelfAvatarPath: (...a) => services.get('mediaActions').resolveSelfAvatarPath(...a),
    redactKnownTokensOnly: (t) => services.get('sendChain').redactKnownTokensOnly(t),
    isOwnerUpdateNotifyDisabled: () => cfg.updater?.notifyOwnerQQ !== true,
    appendActivity,
    log,
  });
  services.register('companion', companionAndSlow);

  lifecycle.register('qzone-auto-scheduler', () => companionAndSlow.stopQzoneAutoScheduler?.(), { priority: 15 });
  lifecycle.register('world-end-scheduler', () => companionAndSlow.stopWorldEndScheduler?.(), { priority: 15 });
  lifecycle.register('douyin-watch', () => {
    companionAndSlow.douyinWatch.stopChatPoller?.();
    return companionAndSlow.douyinWatch.stopAutonomousWatch('桥接退出', { pauseBrowser: true });
  }, { priority: 15 });
  lifecycle.register('ncm-together', () => companionAndSlow.ncmTogether.stopProcessHook?.(), { priority: 15 });
  lifecycle.register('auto-heal-watchdog', () => companionAndSlow.autoHealWatchdog.stop?.(), { priority: 15 });
  lifecycle.register('runtime-db', () => semanticAndRollover.closeRuntimeDbResources(), { priority: 40 });

  // ── L5: 会话状态辅助、持久化、ConversationStore、投递游标与模式生命周期 ────
  const wakeAndRoleHelpers = createWakeAndRoleHelpers({
    ROLES_DIR: rolePresetFiles.ROLES_DIR,
    ROLE_STATE_FILE,
    ROLE_INJECT_FILE,
    SESSION_WAKE_PRESETS,
    getCfg: () => cfg,
    getSocialV2: () => socialV2,
    seenForwardIds,
    forwardMediaRefs,
    getRoleInjectMaxChars: () => vars.roleInjectMaxChars,
    sanitizeForwardId,
    canonicalV2Key,
    parsePlatformKey,
    resolveSessionPlatform: transportHub.resolveSessionPlatform,
    normalizeOwnerProactiveState,
    rememberAgentToken,
    saveSocialV2State: (...a) => services.get('social.persistence').saveSocialV2State(...a),
    cancelReplyCheckV2: (k) => services.get('social.scheduler').cancelReplyCheckV2(k),
    cancelProactiveCheckV2: (k) => services.get('social.scheduler').cancelProactiveCheckV2(k),
    scheduleProactiveCheckV2: (k) => services.get('social.scheduler').scheduleProactiveCheckV2(k),
    setupSleepTimerV2: (k) => services.get('social.scheduler').setupSleepTimerV2(k),
    selectHybridMemories,
    sanitizeUntrustedText,
    readRoleState,
    resolveSessionRole,
    sanitizeRoleName,
    selectRoleText,
    truncateText,
    atomicWriteJson,
  });
  services.register('social.wakeHelpers', wakeAndRoleHelpers);
  lifecycle.register('role-inject-flush', () => wakeAndRoleHelpers.flushRoleInjectStoreIfPending(), { priority: 30, flushOnly: true });

  function refreshAllDefaultWakeConfigsV2() {
    let changed = false;
    for (const [key, st] of socialV2.conversations.entries()) {
      if (wakeAndRoleHelpers.refreshDefaultWakeConfigV2(st, key)) changed = true;
    }
    if (changed) services.get('social.persistence').saveSocialV2State();
    return changed;
  }

  function preSleepWaitBlockedV2(st, key = '') {
    if (!st) return false;
    const effectiveKey = String(key || st?.key || '').trim();
    if (effectiveKey && isPrivateSessionKey(effectiveKey)) return false;
    const w = cfg.socialV2?.wake ?? {};
    if (w.preSleepWaitEnabled === false) return false;
    if (wakeAndRoleHelpers.hasExplicitEndV2(st)) return false;
    const waitMs = Math.max(0, Number(w.preSleepWaitMs) || 300000);
    const now = Date.now();
    if ((st.lastIncomingAt || 0) && now - st.lastIncomingAt >= waitMs) return false;
    if (st.preSleepWaitSatisfiedAt && (!st.lastIncomingAt || st.lastIncomingAt <= st.preSleepWaitSatisfiedAt)) return false;
    if (st.preSleepWaitObservedAt && (!st.lastIncomingAt || st.lastIncomingAt <= st.preSleepWaitObservedAt)) return false;
    return true;
  }

  function ensureWakeableV2(st, opts = {}) {
    if (!st || !st.wakeConfig) return;
    const key = opts.key || st.key;
    const wc = st.wakeConfig;
    if (!wc.triggers || typeof wc.triggers !== 'object') wc.triggers = {};
    const tr = wc.triggers;
    tr.speakerIds = wakeAndRoleHelpers.normalizeSpeakerIdsV2(tr.speakerIds);
    const timed = !wc.infinite && wc.sleepUntil && Number.isFinite(Date.parse(wc.sleepUntil)) && Date.parse(wc.sleepUntil) > Date.now();
    const wakeable = wc.mode === 'active' || tr.anyMessage || tr.atMention || tr.nameMention || tr.poke
      || (Array.isArray(tr.keywords) && tr.keywords.length > 0) || tr.question || Number(tr.probability) > 0
      || tr.speakerIds.length > 0 || timed;
    if (!wakeable) {
      if (st.sleepTimer) {
        clearTimeout(st.sleepTimer);
        st.sleepTimer = null;
      }
      st.wakeConfig = wakeAndRoleHelpers.defaultWakeConfigV2(key);
      if (!opts.skipSave) services.get('social.persistence').saveSocialV2State(key ? { key } : undefined);
      if (key) services.get('social.scheduler').setupSleepTimerV2(key);
      log('[reserved2] 唤醒配置无任何触发条件，已重置为默认配置，避免永眠');
    }
  }
  services.register('social.wakeControl', {
    refreshAllDefaultWakeConfigsV2,
    preSleepWaitBlockedV2,
    ensureWakeableV2,
  });

  const socialV2Persistence = createSocialV2Persistence({
    cfg,
    socialV2,
    socialV2File: SOCIAL_V2_FILE,
    initialPromptsFile: INITIAL_PROMPTS_FILE,
    runtimeDb,
    slowWorkerPool,
    seenForwardIds,
    sessionTransportMap,
    qqEntityIds,
    wechatEntityIds,
    seedContactsCacheFromDisk: () => services.get('sessionRunner').seedContactsCacheFromDiskImpl(),
    readJsonSafe,
    atomicWriteJson,
    canonicalV2Key,
    defaultWakeConfigV2: wakeAndRoleHelpers.defaultWakeConfigV2,
    pickWakeTriggersV2: wakeAndRoleHelpers.pickWakeTriggersV2,
    normalizeSpeakerIdsV2: wakeAndRoleHelpers.normalizeSpeakerIdsV2,
    refreshDefaultWakeConfigV2: wakeAndRoleHelpers.refreshDefaultWakeConfigV2,
    rememberAgentToken,
    ensureWakeableV2,
    scheduleProactiveCheckV2: (k) => services.get('social.scheduler').scheduleProactiveCheckV2(k),
    log,
  });
  services.register('social.persistence', socialV2Persistence);
  lifecycle.register('social-v2-flush', () => socialV2Persistence.flushPendingSocialV2State(), { priority: 30, flushOnly: true });

  const conversationStore = createConversationStore({
    socialV2,
    transientSlots,
    canonicalV2Key,
    defaultWakeConfigV2: wakeAndRoleHelpers.defaultWakeConfigV2,
    getRawState: wakeAndRoleHelpers.getSocialV2State,
    persistDirtyKeys: (keys) => {
      for (const k of keys) socialV2Persistence.saveSocialV2State({ key: k });
    },
    flushSync: socialV2Persistence.flushPendingSocialV2State,
    eventBus,
    lifecycle,
    log,
  });
  services.register('conversationStore', conversationStore);

  const deliveryCursors = createDeliveryCursorManager({
    stateDir: STATE_DIR,
    reverse,
    readJsonSafe,
    atomicWriteJson,
    isSendToolName,
    getCurrentMode: () => vars.currentMode,
    getModeKnown: () => vars.modeKnown,
    isCurrentSession: (k, sid) => services.get('tokenAndMode').isCurrentSession(k, sid),
    mdToPlain,
    isSilentMarker,
    shouldBlockSilentReply: (k) => services.get('sendChain').shouldBlockSilentReply(k),
    shouldAuditKey: (k) => services.get('sendChain').shouldAuditKey(k),
    sensitiveRe: SENSITIVE_RE,
    hasKnownTokenFragment,
    sendToQQ: (...a) => services.get('sendChain').sendToQQ(...a),
    lastSendSucceeded: (k) => services.get('sendChain').lastSendSucceeded(k),
    appendActivity,
    recordSessionSnapshot: (sid, snap) => services.get('tokenAndMode').recordSessionSnapshot(sid, snap),
    log,
  });
  services.register('deliveryCursors', deliveryCursors);

  const tokenAndMode = createTokenAndModeLifecycle({
    STATE_DIR,
    TOKEN_USAGE_FILE,
    TURN_BUSY_LEASE_MS,
    RESTORED_TURN_GRACE_MS,
    DSH_CONTROL_TIMEOUT_MS,
    getCfg: () => cfg,
    getState: () => vars.state,
    getApi: () => api,
    getIsAgyBackend: () => isAgyBackend,
    reverse,
    learnerSessions,
    getSlangLearnerSessionId: () => vars.slangLearnerSessionId,
    runtimeDb,
    collectors,
    v2TurnStartAt,
    turnLeaseNoted,
    toolCallNames,
    pendingWakeKeys,
    pendingWakeLeaseTimers,
    getModelAppliedSessions: () => modelAppliedSessions,
    sendToolSucceededSessions,
    pendingSendToolCalls,
    getLastSendFailed: () => services.get('sendChain').lastSendFailed,
    activeWaits,
    slangSubmitTimes,
    feedbackTimes,
    turnNoticeTimes,
    wakeConfigMissCount,
    wakeConfigUpdatedKeys,
    markReadCalledKeys,
    getPending: () => vars.pending,
    slangWindows,
    getQqEntityIds: () => qqEntityIds,
    getWechatEntityIds: () => wechatEntityIds,
    getSocial: () => social,
    getSocialV2: () => socialV2,
    getDshReady: () => vars.dshReady,
    setDshReady: (v) => { vars.dshReady = v; },
    getCurrentMode: () => vars.currentMode,
    setCurrentMode: (v) => { vars.currentMode = v; },
    setModeKnown: (v) => { vars.modeKnown = v; },
    getClosedAgentPreset: () => vars.closedAgentPreset,
    setClosedAgentPreset: (v) => { vars.closedAgentPreset = v; },
    getDshPresetIds: () => vars.dshPresetIds,
    setDshPresetIds: (v) => { vars.dshPresetIds = v; },
    getDshDefaultPreset: () => vars.dshDefaultPreset,
    setDshDefaultPreset: (v) => { vars.dshDefaultPreset = v; },
    settingFromDshNamespace,
    normalizeModeInput,
    normalizeOwnerQQ,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    resolveOwnerWechatUid: identity.resolveOwnerWechatUid,
    allowed,
    readJsonSafe,
    withTimeout,
    forgetDeliveryCursor: deliveryCursors.forgetDeliveryCursor,
    cancelPendingEntry: (...a) => services.get('mux').cancelPendingEntry(...a),
    clearSocialV2Timers: (k) => services.get('social.scheduler').clearSocialV2Timers(k),
    cancelSocialTimers: () => {},
    rememberAgentToken,
    saveState,
    saveSocialV2State: (...a) => socialV2Persistence.saveSocialV2State(...a),
    sendToQQ: (...a) => services.get('sendChain').sendToQQ(...a),
    deliverPrompt: (...a) => services.get('sendChain').deliverPrompt(...a),
    setupSleepTimerV2: (k) => services.get('social.scheduler').setupSleepTimerV2(k),
    syncProactiveTimersV2: () => services.get('social.scheduler').syncProactiveTimersV2(),
    triggerOwnerStartupProactiveCheckV2: () => {},
    maybeQueueSlangExtraction: (k) => services.get('slang').maybeQueueSlangExtraction(k),
    cleanupSocialForModeChange: () => {},
    clearAllSocialV2Timers: () => services.get('social.scheduler').clearAllSocialV2Timers(),
    drainAllPromptQueues: (m) => services.get('sendChain').drainAllPromptQueues(m),
    replayDeferredDeliveries: deliveryCursors.replayDeferredDeliveries,
    onForgetConversation: (key) => {
      genericWakeCounter.delete(key);
      genericChannelLocks.delete(key);
    },
    stopSessionWorkFn: async (sessionId) => {
      await api.stopSessionWork?.(sessionId);
    },
    log,
  });
  services.register('tokenAndMode', tokenAndMode);

  // ── L6: 发送链、分条发送器、语音/媒体动作、黑话、快照、唤醒调度、入站与多路复用 ─
  const sendChainAndQueue = createSendChainAndPromptQueue({
    SEND_TIMEOUT_MS,
    QUEUE_MAX: tokenAndMode.QUEUE_MAX,
    KNOWN_AGENT_TOKENS,
    EXTRA_PROTECTED_TOKENS,
    cfg,
    api,
    isAgyBackend,
    social,
    socialV2,
    botPermissions,
    sqliteMemory,
    semanticAux: semanticAndRollover.semanticAux,
    sharedMemory,
    promptAudit,
    elasticRollover: semanticAndRollover.elasticRollover,
    wechatHealth: transportHub.wechatHealth,
    pendingWakeKeys,
    pendingCarryoverReasons,
    queued: tokenAndMode.queued,
    turnNoticeTimes,
    promptQueues,
    getBot: transportHub.getBot,
    getBotForKey: transportHub.getBotForKey,
    isWechatKey: transportHub.isWechatKey,
    getState: () => vars.state,
    getDshReady: () => vars.dshReady,
    getCurrentMode: () => vars.currentMode,
    getSelfUserId: () => vars.selfUserId,
    getSelfDisplayName: () => vars.selfDisplayName,
    getSelfNickname: () => vars.selfNickname,
    hasKnownTokenFragment,
    redactSensitiveText,
    canonicalV2Key,
    allowed,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    isOwnerPrivateSessionKey: identity.isOwnerPrivateSessionKey,
    getOwnerInteropContext: identity.getOwnerInteropContext,
    rememberSelfSentMessageId: (k, id) => services.get('mediaActions').rememberSelfSentMessageId(k, id),
    markGroupMuted: (...a) => services.get('snapshotAndNotices').markGroupMuted(...a),
    sessionPolicy: tokenAndMode.sessionPolicy,
    isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
    readRoleState,
    resolveSessionRole,
    isDirectedAtAi: (...a) => isDirectedAtAi(...a),
    saveSocialV2State: (...a) => socialV2Persistence.saveSocialV2State(...a),
    proactiveTargetEnabled: (k) => services.get('social.scheduler').proactiveTargetEnabled(k),
    disarmPendingWakeLease: tokenAndMode.disarmPendingWakeLease,
    ensureSession: (k) => services.get('sessionRunner').ensureSession(k),
    enqueueForRetry: tokenAndMode.enqueueForRetry,
    getSocialV2State: (k) => wakeAndRoleHelpers.getSocialV2State(k),
    extractContextQueryV2: (...a) => wakeAndRoleHelpers.extractContextQueryV2(...a),
    buildWakePromptV2: (...a) => services.get('social.scheduler').buildWakePromptV2(...a),
    buildWakeSnapshotV2: (...a) => services.get('snapshotAndNotices').buildWakeSnapshotV2(...a),
    preCacheWakeSnapshotImages: (...a) => services.get('snapshotAndNotices').preCacheWakeSnapshotImages(...a),
    wakeReasonSeq: (...a) => services.get('snapshotAndNotices').wakeReasonSeq(...a),
    currentRoleHint: (...a) => wakeAndRoleHelpers.currentRoleHint(...a),
    buildContextBlock: () => '',
    withSlangContext: (...a) => services.get('slang').withSlangContext(...a),
    resolveMediaList: mediaPipeline.resolveMediaList,
    isCurrentSession: tokenAndMode.isCurrentSession,
    noteModelMessagesV2: (...a) => services.get('snapshotAndNotices').noteModelMessagesV2(...a),
    auditAndSend: (...a) => services.get('sessionRunner').auditAndSend(...a),
    roleCardSignature: (...a) => wakeAndRoleHelpers.roleCardSignature(...a),
    roleInjectStore: () => wakeAndRoleHelpers.roleInjectStore(),
    saveRoleInjectStore: () => wakeAndRoleHelpers.saveRoleInjectStore(),
    roleHintForMode: (...a) => wakeAndRoleHelpers.roleHintForMode(...a),
    convertExampleSpacesToComma: (...a) => wakeAndRoleHelpers.convertExampleSpacesToComma(...a),
    beforeAiTextSend: (k) => eventBus.emit(EVENTS.AI_BEFORE_TEXT_SEND, { key: k }),
    scheduleSocialReplyImpl: () => {},
    appendActivity,
    log,
  });
  services.register('sendChain', sendChainAndQueue);

  const burstAndSender = createBurstAndV2Sender({
    SEND_TIMEOUT_MS,
    getCfg: () => cfg,
    getSocialV2: () => socialV2,
    getBotForKey: transportHub.getBotForKey,
    sendChainFor: sendChainAndQueue.sendChainFor,
    sendChainKey: sendChainAndQueue.sendChainKey,
    rememberSendChain: sendChainAndQueue.rememberSendChain,
    runInActiveSendChain: (activeKey, fn) => sendChainAndQueue.activeSendChainStore.run(activeKey, fn),
    captureSendGuard: sendChainAndQueue.captureSendGuard,
    redactKnownTokensOnly: sendChainAndQueue.redactKnownTokensOnly,
    hasKnownTokenFragment,
    escapeCqText,
    withTimeout,
    lastSendFailed: sendChainAndQueue.lastSendFailed,
    trySendGroupForward: sendChainAndQueue.trySendGroupForward,
    rememberSelfSentMessageId: (k, id) => services.get('mediaActions').rememberSelfSentMessageId(k, id),
    cancelProactiveCheckV2: (k) => services.get('social.scheduler').cancelProactiveCheckV2(k),
    markGroupMuted: (...a) => services.get('snapshotAndNotices').markGroupMuted(...a),
    getTypingScale: () => {
      const snap = services.optional('autonomy')?.getMoodSnapshot?.();
      return snap ? computeMoodTypingScale(snap) : 1;
    },
    beforeAiTextSend: (k) => eventBus.emit(EVENTS.AI_BEFORE_TEXT_SEND, { key: k }),
    outboundGuards,
    isProactiveSessionTurn: (k) => Boolean(wakeAndRoleHelpers.findSocialV2StateReadOnly(k)?.lastWakeReason === 'proactiveCheck'),
    getPetBridge: () => services.optional('pet.bridge'),
    sleep,
    randInt,
    log,
  });
  services.register('burstSender', burstAndSender);

  const voiceAndMusic = createVoiceAndMusicRuntime({
    ROOT,
    getCfg: () => cfg,
    getState: () => vars.state,
    getMusicClient: () => musicClient,
    getBotForKey: transportHub.getBotForKey,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    hasKnownTokenFragment,
    shouldAuditKey: sendChainAndQueue.shouldAuditKey,
    captureSendGuard: sendChainAndQueue.captureSendGuard,
    sendChainFor: sendChainAndQueue.sendChainFor,
    rememberSendChain: sendChainAndQueue.rememberSendChain,
    rememberSelfSentMessageId: (k, id) => services.get('mediaActions').rememberSelfSentMessageId(k, id),
    recordSentMessagesV2: (k, m) => services.get('snapshotAndNotices').recordSentMessagesV2(k, m),
    sendMessagesV2: burstAndSender.sendMessagesV2,
    getSendToolSucceededSessions: () => sendToolSucceededSessions,
    getMarkReadCalledKeys: () => markReadCalledKeys,
    requestedReadThroughSeqV2: (...a) => services.get('snapshotAndNotices').requestedReadThroughSeqV2(...a),
    acknowledgeMessagesV2: (...a) => services.get('snapshotAndNotices').acknowledgeMessagesV2(...a),
    isSleepingConfigV2: (...a) => wakeAndRoleHelpers.isSleepingConfigV2(...a),
    preSleepWaitBlockedV2,
    ensureWakeableV2,
    cancelReplyCheckV2: (k) => services.get('social.scheduler').cancelReplyCheckV2(k),
    scheduleReplyCheckV2: (k) => services.get('social.scheduler').scheduleReplyCheckV2(k),
    sleep,
    randInt,
    appendActivity,
    log,
  });

  const mediaAndVoiceActions = createMediaAndVoiceActions({
    ROOT,
    CODE_ROOT,
    STATE_DIR,
    MAX_MEDIA_BYTES: mediaPipeline.MAX_MEDIA_BYTES,
    MAX_MEDIA_PIXELS: mediaPipeline.MAX_MEDIA_PIXELS,
    MEDIA_FETCH_ALLOW_PORTS: mediaPipeline.MEDIA_FETCH_ALLOW_PORTS,
    cfg,
    saveConfig: (nextCfg) => {
      try {
        if (nextCfg?.socialV2?.voice?.tts) {
          configStore.patchSection('socialV2.voice.tts', nextCfg.socialV2.voice.tts, {
            syncLive: false,
            reason: 'breeze_key_rotated',
          });
        }
      } catch (e) {
        log(`[after-you] 保存切换后的 Breeze Key 失败: ${e?.message ?? e}`);
      }
    },
    getPetBridge: () => services.optional('pet.bridge'),
    api,
    isAgyBackend,
    sqliteMemory,
    semanticAux: semanticAndRollover.semanticAux,
    botPermissions,
    markReadCalledKeys,
    sendToolSucceededSessions,
    slangResearchingIds,
    activeSendChainStore: sendChainAndQueue.activeSendChainStore,
    getBot: transportHub.getBot,
    getBotForKey: transportHub.getBotForKey,
    getState: () => vars.state,
    getDshReady: () => vars.dshReady,
    getStickerEntries: () => vars.stickerEntries,
    setStickerEntries: (list) => { vars.stickerEntries = Array.isArray(list) ? list : []; },
    getSlangEntries: () => vars.slangEntries,
    getSelfDisplayName: () => vars.selfDisplayName,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    onOwnerPrivateSentV2: (...a) => {
      services.optional('autonomy')?.onOwnerPrivateSent?.(...a);
      try { companionAndSlow.worldEndManager?.observeCompanionReply?.({ isOwnerPrivate: true, text: Array.isArray(a[2]) ? a[2].join(' ') : '', ts: Date.now() }); } catch {}
    },
    onOwnerRawSleepTagV2: (k) => eventBus.emit(EVENTS.OWNER_RAW_SLEEP_TAG, { key: k }),
    voiceCfg: voiceAndMusic.voiceCfg,
    resolveVoicePathForV2: voiceAndMusic.resolveVoicePathForV2,
    voiceBudgetCheck: voiceAndMusic.voiceBudgetCheck,
    voiceBudgetCommit: voiceAndMusic.voiceBudgetCommit,
    sendVoiceV2: voiceAndMusic.sendVoiceV2,
    redactKnownTokensOnly: sendChainAndQueue.redactKnownTokensOnly,
    shouldAuditKey: sendChainAndQueue.shouldAuditKey,
    hasKnownTokenFragment,
    isSleepingConfigV2: wakeAndRoleHelpers.isSleepingConfigV2,
    preSleepWaitBlockedV2,
    onManualWebImageSent: (k) => eventBus.emit(EVENTS.MANUAL_WEB_IMAGE_SENT, { key: k }),
    acknowledgeMessagesV2: (...a) => services.get('snapshotAndNotices').acknowledgeMessagesV2(...a),
    ensureWakeableV2,
    cancelReplyCheckV2: (k) => services.get('social.scheduler').cancelReplyCheckV2(k),
    sendMessagesV2: burstAndSender.sendMessagesV2,
    recordSentMessagesV2: (k, m) => services.get('snapshotAndNotices').recordSentMessagesV2(k, m),
    captureSendGuard: sendChainAndQueue.captureSendGuard,
    assertGroupMember: groupMemberResolver.assertGroupMember,
    v2ToolEnabled,
    getStickerImageData: stickerLibrary.getStickerImageData,
    readStickerImageBuffer: stickerLibrary.readStickerImageBuffer,
    saveStickerStoreSafe: stickerLibrary.saveStickerStoreSafe,
    sendChainKey: sendChainAndQueue.sendChainKey,
    sendChainFor: sendChainAndQueue.sendChainFor,
    rememberSendChain: sendChainAndQueue.rememberSendChain,
    resolveSessionRole,
    canonicalV2Key,
    ensureSlangLearnerSession: (...a) => services.get('slang').ensureSlangLearnerSession(...a),
    waitLearnerTurn: (...a) => services.get('slang').waitLearnerTurn(...a),
    saveSlangStore: () => services.get('slang').saveSlangStore(),
    invalidateSlangLearnerSession: () => services.get('slang').invalidateSlangLearnerSession(),
    randInt,
    appendActivity,
    log,
  });
  services.register('mediaActions', mediaAndVoiceActions);

  const stickerCollect = createStickerCollectAndNotesRuntime({
    USER_STICKERS_DIR,
    MAX_MEDIA_PIXELS: mediaPipeline.MAX_MEDIA_PIXELS,
    MEDIA_FETCH_ALLOW_PORTS: mediaPipeline.MEDIA_FETCH_ALLOW_PORTS,
    getCfg: () => cfg,
    getBot: transportHub.getBot,
    getStickerEntries: () => vars.stickerEntries,
    setStickerEntries: (list) => { vars.stickerEntries = Array.isArray(list) ? list : []; },
    findSticker,
    getVisibleStickerEntries: stickerLibrary.getVisibleStickerEntries,
    applyStickerNote,
    normalizeStickerEntry,
    normalizeNoteScope,
    getStickerPrivacyScope,
    noteScopeVisible,
    stickerForScope,
    importStickerBatch,
    importStickerBatchAsync,
    mergeLocalStickersIntoLibrary: stickerLibrary.mergeLocalStickersIntoLibrary,
    syncStickerLibrary: stickerLibrary.syncStickerLibrary,
    saveStickerStoreSafe: stickerLibrary.saveStickerStoreSafe,
    canonicalV2Key,
    captureSendGuard: sendChainAndQueue.captureSendGuard,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    safeFetchBuffer,
    mimeFromBuffer,
    getImageDimensions,
    fetchOneBotImage: mediaPipeline.fetchOneBotImage,
    fetchFaceMedia: mediaPipeline.fetchFaceMedia,
    compressImageForSticker,
    computeImageDHash,
    computeImageDHashAsync,
    shouldForkScopedSticker: (existingScope, key) => existingScope === 'global' || !noteScopeVisible(existingScope, key),
    log,
  });

  function maybeQueueSlangResearch(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return;
    if (cfg.worldEnd && cfg.worldEnd.enabled !== true) return;
    if (cfg.slang?.enabled !== true || cfg.slang?.autoResearch !== true) return;
    const now = Date.now();
    if (now - vars.slangResearchCooldownAt < SLANG_RESEARCH_COOLDOWN_MS) return;
    vars.slangResearchCooldownAt = now;
    services.get('slang').queueSlangTask(() => mediaAndVoiceActions.runSlangResearch(candidates));
  }

  const slangRuntime = createSlangRuntime({
    STATE_DIR,
    SLANG_FILE,
    SLANG_SESSION_FILE,
    getCfg: () => cfg,
    getApi: () => api,
    getIsAgyBackend: () => isAgyBackend,
    getDshReady: () => vars.dshReady,
    getCurrentMode: () => vars.currentMode,
    getSlangEntries: () => vars.slangEntries,
    setSlangEntries: (list) => { vars.slangEntries = Array.isArray(list) ? list : []; },
    getSlangStoreWritable: () => vars.slangStoreWritable,
    getSlangLearnerSessionId: () => vars.slangLearnerSessionId,
    setSlangLearnerSessionId: (sid) => { vars.slangLearnerSessionId = sid; },
    slangWindows,
    slangExtractionCooldowns,
    slangSubmitTimes,
    learnerSessions,
    learnerCollectors,
    learnerWaiters,
    getModelAppliedSessions: () => modelAppliedSessions,
    resolvePresetName: tokenAndMode.resolvePresetName,
    stopRetiredSessionWork: tokenAndMode.stopRetiredSessionWork,
    ensureChatModel: (...a) => services.get('sessionRunner').ensureChatModel(...a),
    canonicalV2Key,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    maybeQueueSlangResearch,
    semanticAux: semanticAndRollover.semanticAux,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    readJsonSafe,
    atomicWriteJson,
    log,
  });
  services.register('slang', slangRuntime);

  const snapshotAndNotices = createSnapshotAndNoticesRuntime({
    STATE_DIR,
    SEND_TIMEOUT_MS,
    getCfg: () => cfg,
    getCurrentMode: () => vars.currentMode,
    getSocialV2: () => socialV2,
    getSelfUserId: () => vars.selfUserId,
    getSelfDisplayName: () => vars.selfDisplayName,
    getBot: transportHub.getBot,
    getBotForKey: transportHub.getBotForKey,
    getJoinRequestManager: () => services.optional('joinRequestManager'),
    wechatHealth: transportHub.wechatHealth,
    sqliteMemory,
    semanticAux: semanticAndRollover.semanticAux,
    extensionManager,
    factCheckStore,
    pendingFactCheckByKey,
    groupWelcomeTracker,
    parsePlatformKey,
    isGroupSessionKey,
    convKey,
    canonicalV2Key,
    allowed,
    modeAllowed: tokenAndMode.modeAllowed,
    shouldBlockSilentReply: sendChainAndQueue.shouldBlockSilentReply,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    recordSlangUsedOnSendV2: (key, st, list) => {
      slangRuntime.recordSlangUsedOnSendV2?.(key, st, list);
      try {
        if (st && st._lastNonDirectGroupWakeAt && (Date.now() - Number(st._lastNonDirectGroupWakeAt)) < 5 * 60_000) {
          st._lastNonDirectGroupWakeAt = 0;
          silenceJudge?.recordBotChime?.({ key, isDirect: false, nowMs: Date.now() });
        }
      } catch {}
      try {
        const joined = Array.isArray(list) ? list.map((x) => String(x ?? '')).join('\n') : '';
        if (joined) services.optional('autonomy')?.recordSurfMemeOutgoingReply?.({ sessionKey: key, replyText: joined });
      } catch {}
    },
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    onOwnerPrivateIncomingV2: (...a) => services.optional('autonomy')?.onOwnerPrivateIncoming?.(...a),
    onOwnerPrivateSentV2: (...a) => {
      services.optional('autonomy')?.onOwnerPrivateSent?.(...a);
      try { companionAndSlow.worldEndManager?.observeCompanionReply?.({ isOwnerPrivate: true, text: Array.isArray(a[2]) ? a[2].join(' ') : '', ts: Date.now() }); } catch {}
    },
    onOwnerActivityForSleepBust: (opts) => services.optional('autonomy')?.reportOwnerCrossChannelActivity?.(opts),
    onOwnerCrossChannelBubble: (k, dir, txt) => {
      eventBus.emit(EVENTS.OWNER_CROSS_CHANNEL_BUBBLE, { key: k, direction: dir, text: txt });
    },
    recordSmartChimeReply,
    redactKnownTokensOnly: sendChainAndQueue.redactKnownTokensOnly,
    resolveSessionRole,
    clearSocialV2Timers: (k) => services.get('social.scheduler').clearSocialV2Timers(k),
    cancelSocialTimers: () => {},
    drainPromptQueue: sendChainAndQueue.drainPromptQueue,
    resolveGroupMemberName: groupMemberResolver.resolveGroupMemberName,
    sanitizeDisplayName,
    appendSocialV2Message: (...a) => services.get('social.scheduler').appendSocialV2Message(...a),
    scheduleWakeV2: (...a) => services.get('social.scheduler').scheduleWakeV2(...a),
    captureSendGuard: sendChainAndQueue.captureSendGuard,
    text,
    withTimeout,
    rememberSelfSentMessageId: mediaAndVoiceActions.rememberSelfSentMessageId,
    describeAge,
    compactModelMessage,
    findMessageMedia: mediaPipeline.findMessageMedia,
    fetchMediaData: mediaPipeline.fetchMediaData,
    v2ToolEnabled,
    suggestQuietMsV2: sendChainAndQueue.suggestQuietMsV2,
    isLiftBanEvent: (sub, duration) => sub === 'lift_ban' || (sub !== 'ban' && duration <= 0),
    shouldWelcomeGroupSession: (welcomeCfg, key) => {
      if (!welcomeCfg?.enabled) return;
      if (wakeAndRoleHelpers.resolveSessionWakeOverrideV2(key)?.preset === 'at_only') return;
      return true;
    },
    appendActivity,
    log,
  });
  services.register('snapshotAndNotices', snapshotAndNotices);

  // 延迟端口代理：彻底切断 WakePromptAndScheduler -> AutonomyV3 构造期依赖
  const autonomyPortProxy = {
    buildNotebookContextLine: (...a) => services.optional('autonomy')?.buildNotebookContextLine?.(...a) || '',
    buildLiveWorldBriefLine: (o) => services.optional('perception.hub')?.buildLiveWorldBrief?.(o)?.text || '',
    buildSurfDigestContextLine: (...a) => services.optional('autonomy')?.buildSurfDigestContextLine?.(...a) || '',
    buildSurfMemePromptBlock: (...a) => services.optional('autonomy')?.buildSurfMemePromptBlock?.(...a) || '',
    getMoodSnapshot: (...a) => services.optional('autonomy')?.getMoodSnapshot?.(...a) || null,
    buildMoodPromptHint: (...a) => services.optional('autonomy')?.buildMoodPromptHint?.(...a) || '',
    getCompatOwnerStatus: (...a) => services.optional('autonomy')?.getCompatOwnerStatus?.(...a) || null,
    buildProactivePromptContext: (...a) => services.optional('autonomy')?.buildProactivePromptContext?.(...a) || { zoneC: '' },
    listAlarms: (...a) => services.optional('autonomy')?.listAlarms?.(...a) || [],
    buildAlarmPromptForKey: (...a) => services.optional('autonomy')?.buildAlarmPromptForKey?.(...a) || '',
    getConfigRecord: (...a) => services.optional('autonomy')?.getConfigRecord?.(...a) || null,
  };
  const ownerProactiveProxy = {
    getOwnerProactiveSchedule: (...a) => services.optional('ownerProactive')?.getOwnerProactiveSchedule?.(...a) || {},
    scheduleProactiveCheckV2: (...a) => services.optional('ownerProactive')?.scheduleProactiveCheckV2?.(...a) || 0,
  };

  const wakePromptAndScheduler = createWakePromptAndScheduler({
    STATE_DIR,
    TURN_BUSY_LEASE_MS,
    MAX_SEEN_MESSAGE_IDS,
    cfg,
    socialV2,
    sqliteMemory,
    runtimeDb,
    observeIncomingSlangReactionV2: (key, st, incomingText) => {
      const res = slangRuntime.observeIncomingSlangReactionV2?.(key, st, incomingText);
      try {
        services.optional('autonomy')?.observeSurfMemeFeedback?.({
          sessionKey: key,
          incomingText,
          isGroup: isGroupSessionKey(key),
        });
      } catch {}
      return res;
    },
    sharedMemory,
    afterYouLife,
    groupStyleManager: companionAndSlow.groupStyleManager,
    worldEndManager: companionAndSlow.worldEndManager,
    ncmTogether: companionAndSlow.ncmTogether,
    semanticAux: semanticAndRollover.semanticAux,
    extensionManager,
    ownerProactiveScheduler: ownerProactiveProxy,
    autonomyV3: autonomyPortProxy,
    seenMessageIds,
    selfRefShownSessions: mediaAndVoiceActions.selfRefShownSessions,
    activeTurnReadOnlyLeases,
    hostLookupUsedKeys,
    activeWaits,
    ACTIVE_WAIT_LEASE_MS,
    pendingFactCheckByKey,
    sessionRegistry,
    pendingNcmEventByKey,
    pendingWakeKeys,
    wakeConfigUpdatedKeys,
    markReadCalledKeys,
    wakeConfigMissCount,
    messageMediaStore,
    promptQueues,
    v2TurnStartAt,
    collectors,
    turnLeaseNoted,
    getState: () => vars.state,
    getCurrentMode: () => vars.currentMode,
    getSelfUserId: () => vars.selfUserId,
    getStickerEntries: () => vars.stickerEntries,
    canonicalV2Key,
    allowed,
    isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
    isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
    isOwnerPrivateSessionKey: identity.isOwnerPrivateSessionKey,
    isOwnerUser: identity.isOwnerUser,
    resolveLinkedPeer: identity.resolveLinkedPeer,
    getOwnerInteropContext: identity.getOwnerInteropContext,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    rememberSeenForwardIds: wakeAndRoleHelpers.rememberSeenForwardIds,
    onOwnerPrivateIncomingV2: (...a) => services.optional('autonomy')?.onOwnerPrivateIncoming?.(...a),
    onOwnerActivityForSleepBust: (opts) => services.optional('autonomy')?.reportOwnerCrossChannelActivity?.(opts),
    onOwnerUserPreempt: (k) => services.optional('autonomy')?.onUserMessagePreempt?.(k),
    onOwnerCrossChannelBubble: (k, dir, txt) => {
      eventBus.emit(EVENTS.OWNER_CROSS_CHANNEL_BUBBLE, { key: k, direction: dir, text: txt });
    },
    appendSocialV2PokeImpl: snapshotAndNotices.appendSocialV2PokeImpl,
    isGroupMutedNow: snapshotAndNotices.isGroupMutedNow,
    hasAtAllWithoutExplicitSelf: snapshotAndNotices.hasAtAllWithoutExplicitSelf,
    resolveSessionWakeOverrideV2: wakeAndRoleHelpers.resolveSessionWakeOverrideV2,
    getSelfNickCandidates: sendChainAndQueue.getSelfNickCandidates,
    isDirectedAtAi,
    confirmedSlangListV2: slangRuntime.confirmedSlangListV2,
    isCliProcessIdentityBound: () => services.optional('bili')?.isCliProcessIdentityBound?.() === true,
    resolveSessionRole,
    roleForWake: sendChainAndQueue.roleForWake,
    selfIdentityTextV2: snapshotAndNotices.selfIdentityTextV2,
    extractContextQueryV2: wakeAndRoleHelpers.extractContextQueryV2,
    formatMemoryV2: wakeAndRoleHelpers.formatMemoryV2,
    resolveSessionPromptHintsV2: sendChainAndQueue.resolveSessionPromptHintsV2,
    formatParticipationV2: sendChainAndQueue.formatParticipationV2,
    getVisibleStickerEntries: stickerLibrary.getVisibleStickerEntries,
    v2ToolEnabled,
    replyTimingV2: snapshotAndNotices.replyTimingV2,
    formatInitialPromptV2: socialV2Persistence.formatInitialPromptV2,
    buildTimeSenseLine: snapshotAndNotices.buildTimeSenseLine,
    ensureOwnerProactiveState: (st) => {
      if (st && (!st.ownerProactive || typeof st.ownerProactive !== 'object')) {
        st.ownerProactive = normalizeOwnerProactiveState();
      }
      return st?.ownerProactive || normalizeOwnerProactiveState();
    },
    wakeReasonSeq: snapshotAndNotices.wakeReasonSeq,
    findV2MessageBySeq: snapshotAndNotices.findV2MessageBySeq,
    rollbackFactCheckAutoCooldown,
    clearPendingFactCheckCooldown,
    isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
    armPendingWakeLease: tokenAndMode.armPendingWakeLease,
    disarmPendingWakeLease: tokenAndMode.disarmPendingWakeLease,
    clearAllPendingWakeLeases: tokenAndMode.clearAllPendingWakeLeases,
    deliverPrompt: sendChainAndQueue.deliverPrompt,
    ensureWakeableV2,
    resolveSelfAvatarPath: mediaAndVoiceActions.resolveSelfAvatarPath,
    scheduleOwnerProactiveV2: () => 0,
    clearOwnerAlarmTimers: () => services.optional('autonomy')?.planner?.clearAlarmTimers?.(),
    isIdleAgyGroup: (key) => isAgyBackend && vars.dshReady && !tokenAndMode.queued.has(key) && !vars.pending.has(key)
      && !sendChainAndQueue.sendChains.has(sendChainAndQueue.sendChainKey(key)) && !pendingSendToolCalls.get(vars.state.sessions[key])?.size
      && api.isIdleFixedBackendSession(vars.state.sessions[key]),
    prewarmWakeInputs: sendChainAndQueue.prewarmWakeInputs,
    getPetBridge: () => services.optional('pet.bridge'),
    getPetScreen: () => services.optional('pet.screen'),
    transientSlots,
    promptRegistry,
    promptAssembler,
    prewarmSessionForWake: (targetKey) => {
      if (!isAgyBackend || !vars.dshReady || cfg.socialV2?.fastPath?.debouncePrewarm === false) return;
      void (async () => {
        try {
          const ensureSession = (k) => services.get('sessionRunner').ensureSession(k);
          const sid = await ensureSession(targetKey);
          if (sid && typeof api.prewarmSessionForUpcomingTurn === 'function') {
            api.prewarmSessionForUpcomingTurn(sid, { reason: 'debounce_prewarm' });
          }
        } catch {}
      })();
    },
    log,
  });
  services.register('social.scheduler', wakePromptAndScheduler);

  const contactsAndRunner = createContactsAndSessionRunner({
    ROOT,
    CODE_ROOT,
    STATE_DIR,
    CONTACTS_CACHE_FILE,
    WECHAT_ID_MAP_FILE,
    DSH_CONTROL_TIMEOUT_MS,
    BOUND_SESSION_ID_RE,
    getCfg: () => cfg,
    getState: () => vars.state,
    getApi: () => api,
    getBot: transportHub.getBot,
    getWechatBot: transportHub.getWechatBot,
    getWechatLauncher: transportHub.getWechatLauncher,
    getConsoleServerRef: transportHub.getConsoleServerRef,
    getCurrentMode: () => vars.currentMode,
    getDshPresetIds: () => vars.dshPresetIds,
    getSessionEpoch: () => vars.sessionEpoch,
    getModelSelectionEpoch: () => vars.modelSelectionEpoch,
    getSocialV2: () => socialV2,
    sqliteMemory,
    reverse,
    sessionPromises,
    modelAppliedSessions,
    sessionTransportMap,
    qqEntityIds,
    wechatEntityIds,
    wechatHealth: transportHub.wechatHealth,
    onebotHealth: transportHub.onebotHealth,
    memContactsCache,
    readJsonSafe,
    atomicWriteJson,
    withTimeout,
    encodeSelfKey,
    modePreset: tokenAndMode.modePreset,
    sessionPolicy: tokenAndMode.sessionPolicy,
    isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
    isCurrentSession: tokenAndMode.isCurrentSession,
    retireSession: tokenAndMode.retireSession,
    saveState,
    hasKnownTokenFragment,
    redactSensitiveText,
    shouldAuditKey: sendChainAndQueue.shouldAuditKey,
    sendToQQ: sendChainAndQueue.sendToQQ,
    handleIncoming: (...a) => services.get('incoming').handleIncoming(...a),
    resolveOwnerWechatUid: identity.resolveOwnerWechatUid,
    onWechatConnected: () => {},
    sleep,
    appendActivity,
    log,
  });
  services.register('sessionRunner', contactsAndRunner);

  // 延迟端口代理：切断 Incoming -> RemoteTaskRunner / JoinRequestManager 构造期依赖
  const remoteTaskProxy = {
    tryHandleIncomingMessage: (...a) => services.optional('remoteTaskRunner')?.tryHandleIncomingMessage?.(...a) ?? { handled: false },
  };
  const joinRequestProxy = {
    tryHandleIncomingOwnerCommand: (...a) => services.optional('joinRequestManager')?.tryHandleIncomingOwnerCommand?.(...a) ?? { handled: false },
  };

  const incomingHandler = createIncomingCommandAndChatHandler({
    sessionRegistry,
    ROOT,
    MAX_MEDIA_COUNT: mediaPipeline.MAX_MEDIA_COUNT,
    MAX_MEDIA_STORE_PER_KEY: mediaPipeline.MAX_MEDIA_STORE_PER_KEY,
    DSH_CONTROL_TIMEOUT_MS,
    SILENT_MARKER,
    DIRECTION_HINT,
    SPACE_SPLIT_HINT,
    getCfg: () => cfg,
    getState: () => vars.state,
    getApi: () => api,
    getBot: transportHub.getBot,
    getWechatBot: transportHub.getWechatBot,
    getDshReady: () => vars.dshReady,
    getCurrentMode: () => vars.currentMode,
    getSelfUserId: () => vars.selfUserId,
    getSelfDisplayName: () => vars.selfDisplayName,
    wechatHealth: transportHub.wechatHealth,
    sessionTransportMap,
    qqEntityIds,
    wechatEntityIds,
    messageMediaStore,
    seenForwardIds,
    modelAppliedSessions,
    reverse,
    collectors,
    sendToolSucceededSessions,
    pendingSendToolCalls,
    v2TurnStartAt,
    turnLeaseNoted,
    toolCallNames,
    pending: vars.pending,
    queued: tokenAndMode.queued,
    queuedHintAt: tokenAndMode.queuedHintAt,
    sessionPromises,
    selfRefShownSessions: mediaAndVoiceActions.selfRefShownSessions,
    pendingWakeKeys,
    wakeConfigUpdatedKeys,
    markReadCalledKeys,
    wakeConfigMissCount,
    slangWindows,
    slangExtractionCooldowns,
    slangSubmitTimes,
    getSocial: () => social,
    getSocialV2: () => socialV2,
    bumpSessionEpoch: () => { vars.sessionEpoch += 1; },
    afterYouLife,
    groupStyleManager: companionAndSlow.groupStyleManager,
    worldEndManager: companionAndSlow.worldEndManager,
    ncmTogether: companionAndSlow.ncmTogether,
    extensionManager,
    remoteTaskRunner: remoteTaskProxy,
    joinRequestManager: joinRequestProxy,
    repeatChain,
    factCheckStore,
    factCheckAutoCooldown,
    pendingFactCheckPrevCooldown,
    pendingFactCheckByKey,
    silenceJudge,
    semanticAux: semanticAndRollover.semanticAux,
    convKey,
    matchesPlatformScopedList,
    modeAllowed: tokenAndMode.modeAllowed,
    allowed,
    ignoredSender,
    isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
    resolveGroupMemberName: groupMemberResolver.resolveGroupMemberName,
    resolveReplyInfo: groupMemberResolver.resolveReplyInfo,
    segmentsToText,
    extractMediaFromSegments,
    isQuoteTargetSelf: groupMemberResolver.isQuoteTargetSelf,
    transcribeIncomingVoiceSegments,
    fetchOneBotAvBuffer: mediaPipeline.fetchOneBotAvBuffer,
    detectAudioFormat,
    readRoleState,
    writeRoleState,
    resolveSessionRole,
    sanitizeRoleName,
    currentRoleHint: wakeAndRoleHelpers.currentRoleHint,
    handlePendingAnswer: (...a) => services.get('mux').handlePendingAnswer(...a),
    cancelPendingEntry: (...a) => services.get('mux').cancelPendingEntry(...a),
    forgetDeliveryCursor: deliveryCursors.forgetDeliveryCursor,
    drainPromptQueue: sendChainAndQueue.drainPromptQueue,
    cancelSocialTimers: () => {},
    clearSocialV2Timers: wakePromptAndScheduler.clearSocialV2Timers,
    disarmPendingWakeLease: tokenAndMode.disarmPendingWakeLease,
    forgetAgentToken,
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    saveState,
    withTimeout,
    sendToQQ: sendChainAndQueue.sendToQQ,
    lastSendSucceeded: sendChainAndQueue.lastSendSucceeded,
    recordSentMessagesV2: snapshotAndNotices.recordSentMessagesV2,
    appendSocialV2Message: wakePromptAndScheduler.appendSocialV2Message,
    resolveSessionWakeOverrideV2: wakeAndRoleHelpers.resolveSessionWakeOverrideV2,
    readThroughSeqV2: snapshotAndNotices.readThroughSeqV2,
    acknowledgeMessagesV2: snapshotAndNotices.acknowledgeMessagesV2,
    evaluateWakeTriggerV2: wakePromptAndScheduler.evaluateWakeTriggerV2,
    isDirectedWakeReason: wakePromptAndScheduler.isDirectedWakeReason,
    extendPendingMessageMergeV2: wakePromptAndScheduler.extendPendingMessageMergeV2,
    feedSlangWindow: slangRuntime.feedSlangWindow,
    sanitizeDisplayName,
    sanitizeUntrustedText,
    mediaHintFor: mediaPipeline.mediaHintFor,
    isGroupMutedNow: snapshotAndNotices.isGroupMutedNow,
    hasAtAllWithoutExplicitSelf: snapshotAndNotices.hasAtAllWithoutExplicitSelf,
    isSocialEnabled: () => false,
    appendRecentMessage: () => {},
    socialState: () => ({ phase: 'idle' }),
    appendSummary: () => {},
    triggerActiveDurationExit: () => false,
    scheduleSocialReply: sendChainAndQueue.scheduleSocialReply,
    isDirectAddress: () => false,
    enterActive: () => {},
    buildContextBlock: () => '',
    deliverPrompt: sendChainAndQueue.deliverPrompt,
    sendQueueHintOnce: tokenAndMode.sendQueueHintOnce,
    appendSocialV2Poke: wakePromptAndScheduler.appendSocialV2Poke,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    scheduleWakeV2: wakePromptAndScheduler.scheduleWakeV2,
    warmIncomingMediaForWake: snapshotAndNotices.warmIncomingMediaForWake,
    isOwnerUser: identity.isOwnerUser,
    handleAdminModelCommand: (...a) => services.optional('adminModelCommand')?.(...a) ?? false,
    isPokeBlockedByOverride: (a, b) => wakeAndRoleHelpers.resolveSessionWakeOverrideV2(b || a)?.preset === 'at_only',
    appendActivity,
    log,
  });
  services.register('incoming', incomingHandler);

  const v2SessionAllowed = (key) => {
    if (!tokenAndMode.isSessionAllowedInCurrentMode(key)) return false;
    if (vars.currentMode !== 'closed-agent') return true;
    const parsed = parsePlatformKey(key);
    return Boolean(parsed && allowed(parsed.kind, parsed.id, cfg, parsed.platform));
  };

  const muxRuntime = createMuxAndNoticeRuntime({
    APPROVE_WORDS,
    REJECT_WORDS,
    DSH_CONTROL_TIMEOUT_MS,
    SILENT_TURN_TIMEOUT_MS,
    SILENT_MARKER,
    getCfg: () => cfg,
    getState: () => vars.state,
    getApi: () => api,
    getIsAgyBackend: () => isAgyBackend,
    getCurrentMode: () => vars.currentMode,
    getSocial: () => social,
    getSocialV2: () => socialV2,
    getSlangEntries: () => vars.slangEntries,
    getStickerEntries: () => vars.stickerEntries,
    getVisibleStickerEntries: stickerLibrary.getVisibleStickerEntries,
    reverse,
    pending: vars.pending,
    collectors,
    v2TurnStartAt,
    turnLeaseNoted,
    sendToolSucceededSessions,
    pendingSendToolCalls,
    toolCallNames,
    learnerSessions,
    learnerCollectors,
    learnerWaiters,
    biliRuntime,
    replyInfoCache: groupMemberResolver.replyInfoCache,
    messageMediaStore,
    seenForwardIds,
    markReadCalledKeys,
    wakeConfigUpdatedKeys,
    wakeConfigMissCount,
    pendingWakeKeys,
    activeTurnReadOnlyLeases,
    hostLookupUsedKeys,
    activeWaits,
    sqliteMemory,
    elasticRollover: semanticAndRollover.elasticRollover,
    botPermissions,
    sessionRegistry,
    runtimeMetrics,
    withTimeout,
    convKey,
    canonicalV2Key,
    saveSocialV2State: socialV2Persistence.saveSocialV2State,
    getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
    sendToQQ: sendChainAndQueue.sendToQQ,
    sendBurstToQQ: burstAndSender.sendBurstToQQ,
    planSocialTimeline: burstAndSender.planSocialTimeline,
    lastSendSucceeded: sendChainAndQueue.lastSendSucceeded,
    markTurnStarted: deliveryCursors.markTurnStarted,
    markTurnDelivered: deliveryCursors.markTurnDelivered,
    refreshMode: tokenAndMode.refreshMode,
    refreshPresetList: tokenAndMode.refreshPresetList,
    reconcileSessionPolicies: tokenAndMode.reconcileSessionPolicies,
    handleSessionSnapshot: deliveryCursors.handleSessionSnapshot,
    recordSessionUsage: tokenAndMode.recordSessionUsage,
    isCurrentSession: tokenAndMode.isCurrentSession,
    isSendToolName,
    sanitizeToolArgs: auditAndToolLog.sanitizeToolArgs,
    appendToolLog: auditAndToolLog.appendToolLog,
    v2SessionAllowed,
    v2ToolEnabled,
    shouldBlockSilentReply: sendChainAndQueue.shouldBlockSilentReply,
    shouldAuditKey: sendChainAndQueue.shouldAuditKey,
    hasKnownTokenFragment,
    redactSensitiveText,
    isSleepingConfigV2: wakeAndRoleHelpers.isSleepingConfigV2,
    preSleepWaitBlockedV2,
    readThroughSeqV2: snapshotAndNotices.readThroughSeqV2,
    requestedReadThroughSeqV2: snapshotAndNotices.requestedReadThroughSeqV2,
    acknowledgeMessagesV2: snapshotAndNotices.acknowledgeMessagesV2,
    ensureWakeableV2,
    cancelReplyCheckV2: wakePromptAndScheduler.cancelReplyCheckV2,
    scheduleReplyCheckV2: wakePromptAndScheduler.scheduleReplyCheckV2,
    resolveReplyTargetV2: groupMemberResolver.resolveReplyTargetV2,
    sendStickerV2: mediaAndVoiceActions.sendStickerV2,
    sendFastPokeV2: mediaAndVoiceActions.sendFastPokeV2,
    speakVoiceV2: mediaAndVoiceActions.speakVoiceV2,
    computeGapsV2: burstAndSender.computeGapsV2,
    sendMessagesV2: burstAndSender.sendMessagesV2,
    recordSentMessagesV2: snapshotAndNotices.recordSentMessagesV2,
    armPendingWakeLease: tokenAndMode.armPendingWakeLease,
    disarmPendingWakeLease: tokenAndMode.disarmPendingWakeLease,
    clearAllPendingWakeLeases: tokenAndMode.clearAllPendingWakeLeases,
    deliverPrompt: sendChainAndQueue.deliverPrompt,
    buildWakeReminderPromptV2: wakePromptAndScheduler.buildWakeReminderPromptV2,
    defaultWakeConfigV2: wakeAndRoleHelpers.defaultWakeConfigV2,
    replayPendingWakeReasonsV2: wakePromptAndScheduler.replayPendingWakeReasonsV2,
    onOwnerProactiveTurnEndedV2: (k, replied) => services.optional('autonomy')?.onOwnerProactiveTurnEnded?.(k, replied),
    onOwnerRawSleepTagV2: (k) => eventBus.emit(EVENTS.OWNER_RAW_SLEEP_TAG, { key: k }),
    onGroupModelNoteV2: (opts) => eventBus.emit(EVENTS.GROUP_NOTEBOOK_NOTE, opts),
    isProactiveSessionTurn: (k) => Boolean(
      outboundGuards.isProactiveTurnActive(k)
      || wakeAndRoleHelpers.findSocialV2StateReadOnly(k)?.lastWakeReason === 'proactiveCheck',
    ),
    isSilentMarker,
    isSocialEnabled: () => false,
    socialState: () => ({ phase: 'idle' }),
    isTimerWakeReason: wakePromptAndScheduler.isTimerWakeReason,
    reportTurnFailure: sendChainAndQueue.reportTurnFailure,
    cleanupOrphanLearnerSession: (frame) => {
      if (frame.sessionId !== vars.slangLearnerSessionId && !(learnerWaiters.get(frame.sessionId)?.length > 0)) {
        learnerSessions.delete(frame.sessionId);
        api.events.forget?.(frame.sessionId);
        modelAppliedSessions.delete(frame.sessionId);
      }
    },
    resetThinkingGuardWakeConfig: (key) => {
      const guardSt = wakeAndRoleHelpers.getSocialV2State(key);
      snapshotAndNotices.acknowledgeMessagesV2(guardSt, snapshotAndNotices.readThroughSeqV2(guardSt));
      guardSt.wakeConfig = wakeAndRoleHelpers.defaultWakeConfigV2(key);
      socialV2Persistence.saveSocialV2State({ key });
    },
    isInternalSummaryOutput: (cleanedPrivate) => {
      const isPureFinishPunctuation = /^[。\.…·\s]+$/.test(cleanedPrivate);
      return isPureFinishPunctuation
        || /(?:^(?:已收尾|进入潜水|本轮唤醒|发送失败|调用失败|操作失败)|unreadCount|throughSeq|preSleepWait|qq_wait_for_messages|qq_set_wake_config|qq_mark_read|qq_send_message|私聊会话\s*(?:qq:|wechat:)?private:|保持不打扰|无需回复|agent\s*token|会话令牌|token\s*无效|未授权|Encountered error|403\s*Forbidden)/i.test(cleanedPrivate)
        || isDefaultInternalSummaryOutput(cleanedPrivate);
    },
    onStreamFinally: () => {
      biliRuntime.activeTurns.clear();
    },
    sleep,
    appendActivity,
    log,
  });
  services.register('mux', muxRuntime);
  api?.setInlineHostLookupHandler?.(muxRuntime.handleInlineHostLookup);

  Object.assign(ctx.core, {
    ACTIVE_WAIT_LEASE_MS,
    isAgyBackend,
    api,
    fetchModelCatalog,
    extensionManager,
    sharedMemory,
    identity,
    isOwnerBiliSessionKey,
    v2ToolEnabled,
    biliClient,
    musicClient,
    repeatChain,
    groupWelcomeTracker,
    factCheckStore,
    reminderStore,
    botPermissions,
    silenceJudge,
    runtimeMetrics,
    promptAudit,
    afterYouLife,
    sqliteMemory,
    runtimeDb,
    slowWorkerPool,
    semanticAndRollover,
    mediaPipeline,
    groupMemberResolver,
    auditAndToolLog,
    stickerLibrary,
    companionAndSlow,
    wakeAndRoleHelpers,
    refreshAllDefaultWakeConfigsV2,
    preSleepWaitBlockedV2,
    ensureWakeableV2,
    socialV2Persistence,
    conversationStore,
    deliveryCursors,
    tokenAndMode,
    sendChainAndQueue,
    burstAndSender,
    voiceAndMusic,
    mediaAndVoiceActions,
    stickerCollect,
    maybeQueueSlangResearch,
    slangRuntime,
    snapshotAndNotices,
    wakePromptAndScheduler,
    contactsAndRunner,
    incomingHandler,
    muxRuntime,
  });

  return ctx;
}
