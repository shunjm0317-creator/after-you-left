/**
 * L10 控制台 HTTP 服务器与 OneBot / WeChat 双通道启动器 (src/bootstrap/start-console-and-transports.js)
 *
 * 位于依赖图最顶层（严格无向下反指循环）：
 * - 构造 OneBotClient（QQ & 微信）与 Launcher / PortWatchdog 并注入 `transportHub`；
 * - 装配并启动内嵌 Sidecar 控制台 HTTP 服务器（`startConsoleServerRuntime`）；
 * - 拉起巡检定时任务与协议端连接。
 */
import http from 'node:http';
import { spawn as spawnDetached } from 'node:child_process';
import { OneBotClient } from '../onebot-client.js';
import { createOneBotLauncher, createOneBotPortWatchdog } from '../onebot-launcher.js';
import { createLocalTtsManager } from '../local-tts-launcher.js';
import { loadCustomPatchesConfig } from '../custom-patches.js';
import { unwrap } from '../turn-collector.js';
import { BiliAuthError, normalizeBiliConfig, parseRoamShareTargets } from '../bili-client.js';
import { normalizeGroupStyleConfig } from '../group-style.js';
import { normalizeDouyinConfig } from '../douyin-watch.js';
import { normalizeSharedMemoryConfig } from '../shared-memory.js';
import { normalizeGenericChannelConfig } from '../generic-adapter.js';
import { isVirtualSystemFriend, isVirtualSystemUid } from '../contacts-filter.js';
import { sanitizeDisplayName } from '../shared/text-utils.js';
import { getInstalledPluginDir, getLocalVersionInfo } from '../self-updater.js';
import { proxyAwareFetch } from '../system-proxy.js';
import { callClientLsRpc, discoverClientLanguageServer } from '../client-ls-runner.js';
import { normalizeOwnerProactiveSchedule, stripHiddenProactiveTags } from '../owner-proactive.js';
import {
  parsePlatformKey,
  makePlatformKey,
  contactCompositeKey,
  isGroupSessionKey,
  isPrivateSessionKey,
} from '../platform-key.js';
import { evaluateScopedMcpAccess } from '../v2-hybrid-speedup.js';
import { SENSITIVE_RE } from '../sensitive.js';
import { probeFfmpegExecutable } from '../voice-core.js';
import {
  DEFAULT_TTS_CONFIG,
  DOUBAO_TTS_VOICES,
  EDGE_TTS_VOICES,
  GOOGLECLOUD_TTS_VOICES,
  maskTtsConfig,
  normalizeTtsConfig,
  synthesizeSpeech,
} from '../tts-engine.js';
import { createBridgeRouter } from '../routes/index.js';
import { attachOneBotEventDispatch } from '../events/onebot-dispatch.js';
import { maskSemanticAuxConfig, normalizeSemanticAuxConfig } from '../semantic-backend.js';
import {
  ROLE_NAME_MAX,
  ROLE_CONTENT_MAX_BYTES,
  PRESET_NAMES,
  applyRoleInjectLimit,
} from '../bridge/role-preset-files.js';
import {
  VALID_MODES,
  normalizeModeInput,
  readJsonSafe,
  readConfigObject,
  atomicWriteText,
  atomicWriteJson,
  agyEffortOptions,
  normalizeReasoningEffort,
  escapeCqText,
  unquoteJsonString,
  sanitizeRoleName,
  normalizeOwnerQQ,
  normalizeWechatConfig,
  sleep,
  withTimeout,
} from '../bridge/bootstrap-fs-and-lock.js';
import { DSH_CONTROL_TIMEOUT_MS } from '../bridge/config-and-token-guard.js';
import { renderConsoleAuthHtml, handleConsoleDoctorRoutes } from '../bridge/console-shell.js';
import { startConsoleServerRuntime } from '../bridge/console-server-runtime.js';
import {
  ADMIN_ONLY_V2_PATHS,
  TOKENLESS_AGENT_ALLOWED_PREFIXES,
  createConsoleAuthAndTurnGuards,
} from '../bridge/aux-runtime-wiring.js';

export function startConsoleAndTransports(ctx) {
  const {
    ROOT, CODE_ROOT, PLUGIN_VERSION, paths, cfg, eventBus, lifecycle, services, configStore,
    transportHub, sessionStore, transientSlots, outboundGuards, promptRegistry, promptAssembler,
    rolePresetFiles, bootstrapFs, configGuard, core, plugins,
  } = ctx;

  const {
    STATE_DIR, USER_STICKERS_DIR, BUILTIN_STICKERS_DIR, ACTIVITY_LOG, FEEDBACK_FILE,
    ROLE_SNAPSHOTS_DIR, SOCIAL_V2_FILE, TOOL_LOG_FILE,
  } = paths;

  const {
    vars, reverse, collectors, sendToolSucceededSessions, v2TurnStartAt, toolCallNames,
    pendingSendToolCalls, pendingWakeKeys, activeTurnReadOnlyLeases, activeWaits, turnLeaseNoted,
    wakeConfigUpdatedKeys, markReadCalledKeys, wakeConfigMissCount, sessionPromises,
    pendingCarryoverReasons, messageMediaStore, seenForwardIds, forwardMediaRefs,
    modelAppliedSessions, sessionTransportMap, qqEntityIds, wechatEntityIds,
    slangWindows, slangExtractionCooldowns, slangSubmitTimes, feedbackTimes,
    slangResearchingIds, learnerCollectors, activeLiveSseStreams,
    social, socialV2, biliRuntime, memContactsCache, sessionRegistry,
  } = sessionStore;

  const {
    log, appendActivity, readActivityTail, getConsoleAssetVer, loadOrCreateConsoleToken,
    loadOrCreateDesktopOwnerToken, hardenStateDirAcl, safeResolveAgyBinary, readRoleState,
    writeRoleState, resolveSessionRole, setSessionRoleOverride, saveState, getStateWritable,
    releaseLock,
  } = bootstrapFs;

  const {
    KNOWN_AGENT_TOKENS, CONVERSATION_TOKENS, forgetAgentToken, rememberProtectedCredential,
    hasKnownTokenFragment, redactSensitiveText, allowed, canonicalV2Key,
  } = configGuard;

  const {
    ACTIVE_WAIT_LEASE_MS, isAgyBackend, api, fetchModelCatalog, extensionManager, sharedMemory,
    identity, isOwnerBiliSessionKey, v2ToolEnabled, biliClient, musicClient, trpgStore,
    factCheckStore, reminderStore, botPermissions, silenceJudge, runtimeMetrics, promptAudit,
    afterYouLife, sqliteMemory, runtimeDb, slowWorkerPool, semanticAndRollover, mediaPipeline,
    groupMemberResolver, auditAndToolLog, stickerLibrary, companionAndSlow, wakeAndRoleHelpers,
    refreshAllDefaultWakeConfigsV2, preSleepWaitBlockedV2, ensureWakeableV2, socialV2Persistence,
    conversationStore, deliveryCursors, tokenAndMode, sendChainAndQueue, burstAndSender,
    voiceAndMusic, mediaAndVoiceActions, stickerCollect, maybeQueueSlangResearch, slangRuntime,
    snapshotAndNotices, wakePromptAndScheduler, contactsAndRunner, incomingHandler, muxRuntime,
  } = core;

  const {
    perceptionHub, mobileWebhookHandler, sceneSocialHooks, xPersonalConnector, xWatchAndReader, douyinPersonalConnector,
    biliPoll, biliAndReminder, desktopPetRuntime, petSessionBridge, petTactileEngine,
    petScreenWatch, gameCenterRuntime, autonomyV3, autonomyKernel, ownerProactiveCompat,
    remoteTaskRunner, joinRequestManager,
  } = plugins;

  // ── 1. 启动器、守护进程与 QQ / 微信 OneBotClient ───────────────────────────
  const onebotLauncher = createOneBotLauncher({
    getConfig: () => cfg.onebotLauncher,
    log,
  });
  transportHub.setOnebotLauncher(onebotLauncher);

  const initCustomPatches = loadCustomPatchesConfig(ROOT);
  const onebotPortWatchdog = createOneBotPortWatchdog({
    getLauncher: () => onebotLauncher,
    getConfig: () => cfg.onebotLauncher,
    isConnected: transportHub.isOnebotOnline,
    getTargetPort: () => {
      try {
        const wsUrl = String(cfg?.onebot?.wsUrl || '').trim();
        if (wsUrl) {
          const u = new URL(wsUrl);
          if (u.port) return Number(u.port);
        }
      } catch {}
      return Number(cfg?.onebot?.port) || 3001;
    },
    intervalMs: initCustomPatches?.portWatchdog?.intervalMs || 5000,
    enabled: initCustomPatches?.portWatchdog?.enabled !== false,
    log,
  });
  transportHub.setOnebotPortWatchdog(onebotPortWatchdog);
  onebotPortWatchdog.start();
  lifecycle.register('onebot-launcher', () => {
    try { onebotPortWatchdog.stop(); } catch {}
    return onebotLauncher.stop();
  }, { priority: 20 });

  const localTtsManager = createLocalTtsManager({
    getLauncherConfig: () => loadCustomPatchesConfig(ROOT)?.localTtsLauncher,
    getTtsConfig: () => cfg?.socialV2?.voice?.tts,
    log,
  });
  void localTtsManager.sync({ reason: 'startup' }).catch((err) => {
    log(`[local-tts] 启动同步失败: ${err?.message ?? err}`);
  });
  lifecycle.register('local-tts-launcher', () => localTtsManager.stop(), { priority: 20 });

  const bot = new OneBotClient({
    ...cfg.onebot,
    reconnect: true,
  });
  transportHub.setBot(bot);

  attachOneBotEventDispatch(bot, {
    getCfg: () => cfg,
    handleIncoming: incomingHandler.handleIncoming,
    handlePokeNotice: incomingHandler.handlePokeNotice,
    handleGroupBanNotice: snapshotAndNotices.handleGroupBanNotice,
    handleGroupIncreaseNotice: snapshotAndNotices.handleGroupIncreaseNotice,
    handleRecallNotice: (event) => {
      incomingHandler.recallIncoming(event);
      return muxRuntime.handleRecallNotice(event);
    },
    handleRequestEvent: (ev) => joinRequestManager?.handleOneBotRequestEvent(ev),
    noteUpstreamPacket: contactsAndRunner.noteUpstreamPacket,
    noteReceiveHealth: contactsAndRunner.noteReceiveHealth,
    reportOnebotHealth: biliAndReminder.reportOnebotHealth,
    onebotHealth: transportHub.onebotHealth,
    runtimeMetrics,
    pollOnebotStatus: biliAndReminder.pollOnebotStatus,
    getSelfUserId: () => vars.selfUserId,
    setSelfUserId: (uid) => { vars.selfUserId = uid; },
    setSelfIdentity: (nick) => {
      vars.selfNickname = String(nick).toLowerCase();
      vars.selfDisplayName = String(nick).trim();
    },
    onOnebotConnected: () => {
      if (cfg.joinRequests?.enabled === true && cfg.joinRequests?.syncOnConnect !== false) {
        void joinRequestManager?.syncFromOneBot().catch(() => {});
      }
    },
    log,
  });

  const wechatLauncher = createOneBotLauncher({
    getConfig: () => contactsAndRunner.resolveWechatLauncherConfig(),
    log,
  });
  transportHub.setWechatLauncher(wechatLauncher);
  lifecycle.register('wechat-launcher', () => wechatLauncher.stop(), { priority: 20 });

  const wechatBot = new OneBotClient({
    mode: 'ws-reverse',
    reversePath: cfg.wechat?.reversePath || '/onebot/v11/wechat',
    strictReversePath: true,
    accessToken: cfg.onebot?.accessToken || '',
    reconnect: true,
  });
  transportHub.setWechatBot(wechatBot);
  lifecycle.register('wechat-bot', () => wechatBot?.close?.(), { priority: 20 });
  contactsAndRunner.attachWechatBotDispatch(wechatBot);

  // ── 2. 控制台 HTTP Sidecar 服务器 ──────────────────────────────────────────
  let getLiveConsoleToken = () => vars.liveConsoleToken;
  function startConsoleServer() {
    const port = cfg.consolePort ?? 3100;
    const configuredToken = String(cfg.consoleToken ?? '').trim();
    const tokenValid = configuredToken.length >= 16 && configuredToken.length <= 128 && /^[A-Za-z0-9_-]+$/.test(configuredToken);
    let consoleToken = tokenValid ? configuredToken : loadOrCreateConsoleToken();
    vars.liveConsoleToken = consoleToken;
    getLiveConsoleToken = () => consoleToken;
    desktopPetRuntime?.setConsoleTokenGetter?.(() => getLiveConsoleToken());
    const desktopOwnerToken = loadOrCreateDesktopOwnerToken();
    rememberProtectedCredential(consoleToken);
    rememberProtectedCredential(desktopOwnerToken);
    if (!consoleToken) throw new Error('控制台令牌为空：拒绝以无鉴权方式启动控制台 API');
    if (!tokenValid && configuredToken) log('控制台 config.consoleToken 长度/字符不合法，已忽略并回退到自动生成令牌');
    if (!configuredToken) log('控制台未配置 consoleToken，已自动生成并保存到 state/console-token');

    const {
      tokenEq, agentTokenOk, hasActiveNonOwnerCatTurn,
    } = createConsoleAuthAndTurnGuards({
      findSocialV2StateReadOnly: wakeAndRoleHelpers.findSocialV2StateReadOnly,
      reverse,
      getState: () => vars.state,
      hasActiveSemanticAuxTurns: semanticAndRollover.hasActiveSemanticAuxTurns,
      v2TurnStartAt,
      learnerCollectors,
      biliRuntime,
      isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
      isOwnerBiliSessionKey,
    });

    const resolveSessionDisplayMeta = (key, contacts = memContactsCache, overviewCacheRef = null) =>
      contactsAndRunner.resolveSessionDisplayMetaImpl(key, contacts, overviewCacheRef);
    const buildLiveSessionDisplayPayload = (rawStatus, history = [], contacts = memContactsCache) =>
      contactsAndRunner.buildLiveSessionDisplayPayloadImpl(rawStatus, history, contacts);
    const applyContactsSnapshot = (opts = {}) => contactsAndRunner.applyContactsSnapshotImpl(opts);
    const seedContactsCacheFromDisk = () => contactsAndRunner.seedContactsCacheFromDiskImpl();

    return startConsoleServerRuntime({
      PLUGIN_VERSION, ROOT, CODE_ROOT, STATE_DIR, USER_STICKERS_DIR, BUILTIN_STICKERS_DIR,
      ACTIVE_WAIT_LEASE_MS, ACTIVITY_LOG, CONVERSATION_TOKENS, DSH_CONTROL_TIMEOUT_MS,
      FEEDBACK_FILE, KNOWN_AGENT_TOKENS,
      MAX_MEDIA_COUNT: mediaPipeline.MAX_MEDIA_COUNT,
      MAX_MEDIA_PIXELS: mediaPipeline.MAX_MEDIA_PIXELS,
      PRESET_BACKUP_DIR: rolePresetFiles.PRESET_BACKUP_DIR,
      PRESET_NAMES, ROLE_CONTENT_MAX_BYTES, ROLE_NAME_MAX, ROLE_SNAPSHOTS_DIR, SOCIAL_V2_FILE,
      TOOL_LOG_FILE, VALID_MODES,
      VoiceRateLimitError: voiceAndMusic.VoiceRateLimitError,
      WAKE_TRIGGER_KEYS: wakeAndRoleHelpers.WAKE_TRIGGER_KEYS,
      EDGE_TTS_VOICES, DOUBAO_TTS_VOICES, GOOGLECLOUD_TTS_VOICES, DEFAULT_TTS_CONFIG, SENSITIVE_RE,
      port, tokenEq, agentTokenOk, desktopOwnerToken,
      getConsoleToken: () => consoleToken,
      setConsoleToken: (v) => { consoleToken = v; vars.liveConsoleToken = v; },
      hasActiveNonOwnerCatTurn, resolveSessionDisplayMeta, buildLiveSessionDisplayPayload,
      adminOnlyV2Paths: ADMIN_ONLY_V2_PATHS,
      tokenlessAgentAllowedPrefixes: TOKENLESS_AGENT_ALLOWED_PREFIXES,
      remoteTaskRunner, joinRequestManager, sessionRegistry,
      desktopPetRuntime, gameCenterRuntime, chatWithDesktopPet: null,
      resolveSelfAvatarPath: mediaAndVoiceActions.resolveSelfAvatarPath,
      isBlockedAvatarUid: (uid) => Boolean(isVirtualSystemUid(uid)),
      guardResponseAlive: (res) => { if (res.headersSent || res.writableEnded || res.destroyed) return; return true; },
      markConnectionClose: (res) => { res.setHeader('Connection', 'close'); },
      probeExistingBridgePort: (p, cb) => http.get(`http://127.0.0.1:${p}/api/status`, { timeout: 1200 }, cb),
      fetchImpl: proxyAwareFetch, proxyAwareFetch, createBridgeRouter, handleConsoleDoctorRoutes,
      evaluateScopedMcpAccess, probeFfmpegExecutable, renderConsoleAuthHtml, getConsoleAssetVer, isVirtualSystemFriend,
      getCfg: () => cfg,
      getState: () => vars.state, setState: (v) => { vars.state = v; }, getStateWritable,
      getStateDirHardened: () => vars.stateDirHardened, setStateDirHardened: (v) => { vars.stateDirHardened = v; },
      getApi: () => api, getIsAgyBackend: () => isAgyBackend,
      getBot: transportHub.getBot, getWechatBot: transportHub.getWechatBot, getWechatLauncher: transportHub.getWechatLauncher,
      wechatHealth: transportHub.wechatHealth, onebotHealth: transportHub.onebotHealth,
      getDshReady: () => vars.dshReady, setDshReady: (v) => { vars.dshReady = v; },
      getCurrentMode: () => vars.currentMode, setCurrentMode: (v) => { vars.currentMode = v; },
      getLastMode: tokenAndMode.getLastMode, setLastMode: tokenAndMode.setLastMode,
      getClosedAgentPreset: () => vars.closedAgentPreset, setClosedAgentPreset: (v) => { vars.closedAgentPreset = v; },
      getSessionEpoch: () => vars.sessionEpoch, setSessionEpoch: (v) => { vars.sessionEpoch = v; },
      getModelSelectionEpoch: () => vars.modelSelectionEpoch, setModelSelectionEpoch: (v) => { vars.modelSelectionEpoch = v; },
      getRoleInjectMaxChars: () => vars.roleInjectMaxChars, setRoleInjectMaxChars: (v) => { vars.roleInjectMaxChars = v; },
      getSelfDisplayName: () => vars.selfDisplayName, setSelfDisplayName: (v) => { vars.selfDisplayName = v; },
      getSelfNickname: () => vars.selfNickname, setSelfNickname: (v) => { vars.selfNickname = v; },
      getSelfUserId: () => vars.selfUserId, setSelfUserId: (v) => { vars.selfUserId = v; },
      getStickerEntries: () => vars.stickerEntries, setStickerEntries: (v) => { vars.stickerEntries = Array.isArray(v) ? v : []; },
      getStickerStoreWritable: () => vars.stickerStoreWritable, setStickerStoreWritable: (v) => { vars.stickerStoreWritable = v; },
      getStickerSyncedAt: stickerLibrary.getStickerSyncedAt, setStickerSyncedAt: stickerLibrary.setStickerSyncedAt,
      getSlangEntries: () => vars.slangEntries, setSlangEntries: (v) => { vars.slangEntries = Array.isArray(v) ? v : []; },
      getSlangStoreWritable: () => vars.slangStoreWritable, setSlangStoreWritable: (v) => { vars.slangStoreWritable = v; },
      getInitialPromptsWritable: socialV2Persistence.getInitialPromptsWritable,
      setInitialPromptsWritable: socialV2Persistence.setInitialPromptsWritable,
      getPending: () => vars.pending, setPending: (v) => { vars.pending = v; },
      setConsoleServerRef: transportHub.setConsoleServerRef,
      social, socialV2, biliRuntime, activeWaits, sessionTransportMap, qqEntityIds, wechatEntityIds,
      collectors, feedbackTimes, forwardMediaRefs,
      initialPrompts: socialV2Persistence.initialPrompts,
      markReadCalledKeys, memContactsCache, messageMediaStore, modelAppliedSessions,
      pendingCarryoverReasons, pendingSendToolCalls, pendingWakeKeys, activeTurnReadOnlyLeases,
      queued: tokenAndMode.queued, queuedHintAt: tokenAndMode.queuedHintAt,
      reverse, seenForwardIds, sendToolSucceededSessions,
      sessionModels: tokenAndMode.sessionModels, sessionPromises,
      slangExtractionCooldowns, slangResearchingIds, slangSubmitTimes, slangWindows,
      toolCallNames, turnLeaseNoted, v2TurnStartAt, wakeConfigMissCount, wakeConfigUpdatedKeys,
      selfRefShownSessions: mediaAndVoiceActions.selfRefShownSessions,
      botPermissions, silenceJudge, sqliteMemory,
      semanticAux: semanticAndRollover.semanticAux, sharedMemory,
      genericAdapter: companionAndSlow.genericAdapter, biliClient, BiliAuthError,
      afterYouLife, groupStyleManager: companionAndSlow.groupStyleManager,
      worldEndManager: companionAndSlow.worldEndManager,
      douyinCdp: companionAndSlow.douyinCdp, douyinWatch: companionAndSlow.douyinWatch,
      qzoneClient: companionAndSlow.qzoneClient,
      runAutonomousQzonePost: companionAndSlow.runAutonomousQzonePost,
      syncQzoneAutoScheduler: companionAndSlow.syncQzoneAutoScheduler,
      tokenLedger: tokenAndMode.tokenLedger, runtimeDb, slowWorkerPool,
      elasticRollover: semanticAndRollover.elasticRollover,
      promptAudit, runtimeMetrics, eventBus, configStore, lifecycle, services, activeLiveSseStreams,
      transportHub, sessionStore, transientSlots, conversationStore, outboundGuards, promptRegistry, promptAssembler,
      petBridge: petSessionBridge, petTactile: petTactileEngine, petScreen: petScreenWatch,
      perceptionHub, mobileWebhookHandler, sceneSocialHooks, xPersonalConnector, xWatchAndReader, douyinPersonalConnector,
      onebotLauncher, onebotPortWatchdog, localTtsManager, autonomyV3, autonomyKernel,
      priceTable: tokenAndMode.priceTable, extensionManager, trpgStore, factCheckStore,
      reminderStore, musicClient, ncmTogether: companionAndSlow.ncmTogether,
      autoHealWatchdog: companionAndSlow.autoHealWatchdog,
      drainSlowRuntimeQueue: companionAndSlow.drainSlowRuntimeQueue,
      readConfigObject, atomicWriteJson, atomicWriteText, readJsonSafe,
      normalizeSemanticAuxConfig, maskSemanticAuxConfig,
      runSleepWithSemantic: companionAndSlow.runSleepWithSemantic,
      embedSingleFactQuietly: companionAndSlow.embedSingleFactQuietly,
      currentEmbeddingModelLabel: companionAndSlow.currentEmbeddingModelLabel,
      getMemContactsCached: contactsAndRunner.getMemContactsCached,
      dismissFriendProfile: contactsAndRunner.dismissFriendProfile,
      undismissFriendProfile: contactsAndRunner.undismissFriendProfile,
      sanitizeDisplayName, normalizeSharedMemoryConfig, normalizeGenericChannelConfig,
      getAllowedBiliMids: biliPoll.getAllowedBiliMids,
      isOwnerBiliSessionKey,
      isOwnerQqSessionKey: identity.isOwnerQqSessionKey,
      isOwnerWechatSessionKey: identity.isOwnerWechatSessionKey,
      isOwnerChatSessionKey: identity.isOwnerChatSessionKey,
      isOwnerPrivateSessionKey: identity.isOwnerPrivateSessionKey,
      isOwnerUser: identity.isOwnerUser,
      resolveOwnerWechatUid: identity.resolveOwnerWechatUid,
      getResolvedIdentityLinks: identity.getResolvedIdentityLinks,
      resolveLinkedPeer: identity.resolveLinkedPeer,
      sendToQQ: sendChainAndQueue.sendToQQ, canonicalV2Key,
      normalizeBiliConfig, parseRoamShareTargets, normalizeGroupStyleConfig,
      getGroupRecentMessagesForStyle: biliAndReminder.getGroupRecentMessagesForStyle,
      getBiliShareCandidates: contactsAndRunner.getBiliShareCandidates,
      isSessionAllowedInCurrentMode: tokenAndMode.isSessionAllowedInCurrentMode,
      normalizeDouyinConfig,
      scheduleBiliWatch: biliAndReminder.scheduleBiliWatch,
      triggerBiliRoamShare: biliAndReminder.triggerBiliRoamShare,
      resolveBiliStickerFilePath: biliPoll.resolveBiliStickerFilePath,
      rememberProtectedCredential, hasKnownTokenFragment, redactSensitiveText,
      redactKnownTokensOnly: sendChainAndQueue.redactKnownTokensOnly,
      onebotHealthSnapshot: biliAndReminder.onebotHealthSnapshot,
      wechatHealthSnapshot: contactsAndRunner.wechatHealthSnapshot,
      isAgyEngineReady: tokenAndMode.isAgyEngineReady,
      getLocalVersionInfo, getInstalledPluginDir, discoverClientLanguageServer, callClientLsRpc,
      saveState,
      saveSocialV2State: socialV2Persistence.saveSocialV2State,
      syncStickerLibrary: stickerLibrary.syncStickerLibrary,
      scanLocalStickerEntries: stickerLibrary.scanLocalStickerEntries,
      saveStickerStoreSafe: stickerLibrary.saveStickerStoreSafe,
      readStickerImageBuffer: stickerLibrary.readStickerImageBuffer,
      getSelfAvatarThumbForSession: mediaAndVoiceActions.getSelfAvatarThumbForSession,
      releaseLock, spawnDetached, appendActivity, readActivityTail, log,
      acknowledgeMessagesV2: snapshotAndNotices.acknowledgeMessagesV2,
      agyEffortOptions, allowSlangSubmit: slangRuntime.allowSlangSubmit, allowed,
      appendFeedbackEntry: auditAndToolLog.appendFeedbackEntry,
      appendMemoryV2: sendChainAndQueue.appendMemoryV2,
      applyContactsSnapshot, applyRoleInjectLimit,
      applyStickerNoteV2: stickerCollect.applyStickerNoteV2,
      assertGroupMember: groupMemberResolver.assertGroupMember,
      backupPresetFile: rolePresetFiles.backupPresetFile,
      invalidateRolePresetCache: rolePresetFiles.invalidateRolePresetCache,
      resolveWechatLauncherConfig: contactsAndRunner.resolveWechatLauncherConfig,
      normalizeWechatConfig,
      isWechatKey: transportHub.isWechatKey,
      getBotForKey: transportHub.getBotForKey,
      resolveSessionPlatform: transportHub.resolveSessionPlatform,
      parsePlatformKey, makePlatformKey, contactCompositeKey, isGroupSessionKey, isPrivateSessionKey,
      buildV2TargetTokenHeader: wakePromptAndScheduler.buildV2TargetTokenHeader,
      isCliProcessIdentityBound: biliAndReminder.isCliProcessIdentityBound,
      cancelAllSocialTimers: () => {},
      cancelPendingEntry: muxRuntime.cancelPendingEntry,
      cancelProactiveCheckV2: wakePromptAndScheduler.cancelProactiveCheckV2,
      cancelReplyCheckV2: wakePromptAndScheduler.cancelReplyCheckV2,
      cancelSocialTimers: () => {},
      captureSendGuard: sendChainAndQueue.captureSendGuard,
      catAgentsMdPath: rolePresetFiles.catAgentsMdPath,
      checkDsh: tokenAndMode.checkDsh,
      cleanupSocialForModeChange: () => {},
      clearAllPendingWakeLeases: tokenAndMode.clearAllPendingWakeLeases,
      disarmPendingWakeLease: tokenAndMode.disarmPendingWakeLease,
      resetSendChain: sendChainAndQueue.resetSendChain,
      clearAllSocialV2Timers: wakePromptAndScheduler.clearAllSocialV2Timers,
      clearSocialV2Timers: wakePromptAndScheduler.clearSocialV2Timers,
      collectStickerV2: stickerCollect.collectStickerV2,
      computeGapsV2: burstAndSender.computeGapsV2,
      computeWakeSafetyV2: wakeAndRoleHelpers.computeWakeSafetyV2,
      confirmedSlangListV2: slangRuntime.confirmedSlangListV2,
      currentRoleHint: wakeAndRoleHelpers.currentRoleHint,
      currentRoleHintV2: sendChainAndQueue.currentRoleHintV2,
      deliverPrompt: sendChainAndQueue.deliverPrompt,
      dispatchBiliWakePrompt: biliAndReminder.dispatchBiliWakePrompt,
      drainAllPromptQueues: sendChainAndQueue.drainAllPromptQueues,
      drainPromptQueue: sendChainAndQueue.drainPromptQueue,
      ensureMissingGroupNames: contactsAndRunner.ensureMissingGroupNames,
      ensureSession: contactsAndRunner.ensureSession,
      ensureWakeableV2,
      enterActive: () => {},
      escapeCqText,
      fetchMediaData: mediaPipeline.fetchMediaData,
      fetchModelCatalog,
      fetchOneBotAvBuffer: mediaPipeline.fetchOneBotAvBuffer,
      findCjkSpaceWarning: wakeAndRoleHelpers.findCjkSpaceWarning,
      findMessageMedia: mediaPipeline.findMessageMedia,
      findSplitBoundaryWarning: wakeAndRoleHelpers.findSplitBoundaryWarning,
      flushSummaries: async () => {},
      forgetAgentToken,
      forgetDeliveryCursor: deliveryCursors.forgetDeliveryCursor,
      formatMemoryV2: wakeAndRoleHelpers.formatMemoryV2,
      formatParticipationV2: sendChainAndQueue.formatParticipationV2,
      resolveSessionPromptHintsV2: sendChainAndQueue.resolveSessionPromptHintsV2,
      resolveSessionWakeOverrideV2: wakeAndRoleHelpers.resolveSessionWakeOverrideV2,
      applySessionWakeOverrideNowV2: wakeAndRoleHelpers.applySessionWakeOverrideNowV2,
      defaultWakeConfigV2: wakeAndRoleHelpers.defaultWakeConfigV2,
      forwardMediaKey: wakeAndRoleHelpers.forwardMediaKey,
      getSocialV2State: wakeAndRoleHelpers.getSocialV2State,
      getStickerImageData: stickerLibrary.getStickerImageData,
      hardenStateDirAcl,
      initialPromptMaxChars: socialV2Persistence.initialPromptMaxChars,
      invalidateSlangLearnerSession: slangRuntime.invalidateSlangLearnerSession,
      isSelfSentMessageId: mediaAndVoiceActions.isSelfSentMessageId,
      isSleepingConfigV2: wakeAndRoleHelpers.isSleepingConfigV2,
      knownPresetName: rolePresetFiles.knownPresetName,
      leaveActive: () => {},
      listPresetBackups: rolePresetFiles.listPresetBackups,
      maybeQueueSlangResearch,
      modeAllowed: tokenAndMode.modeAllowed,
      normalizeModeInput, normalizeOwnerQQ, normalizeReasoningEffort,
      normalizeSpeakerIdsV2: wakeAndRoleHelpers.normalizeSpeakerIdsV2,
      noteModelMessagesV2: snapshotAndNotices.noteModelMessagesV2,
      pickWakeTriggersV2: wakeAndRoleHelpers.pickWakeTriggersV2,
      preSleepWaitBlockedV2,
      presetPromptWarnings: rolePresetFiles.presetPromptWarnings,
      presetStatus: rolePresetFiles.presetStatus,
      publicSlangEntry: slangRuntime.publicSlangEntry,
      queueSlangTask: slangRuntime.queueSlangTask,
      readFeedbackEntries: auditAndToolLog.readFeedbackEntries,
      readPresetPromptText: rolePresetFiles.readPresetPromptText,
      readRoleContent: rolePresetFiles.readRoleContent,
      readRoleState,
      readThroughSeqV2: snapshotAndNotices.readThroughSeqV2,
      readToolLog: auditAndToolLog.readToolLog,
      reconcileSessionPolicies: tokenAndMode.reconcileSessionPolicies,
      recordSentMessagesV2: snapshotAndNotices.recordSentMessagesV2,
      refreshAllDefaultWakeConfigsV2,
      rememberForwardMedia: wakeAndRoleHelpers.rememberForwardMedia,
      replyTimingV2: snapshotAndNotices.replyTimingV2,
      requestedReadThroughSeqV2: snapshotAndNotices.requestedReadThroughSeqV2,
      resolveReplyInfo: groupMemberResolver.resolveReplyInfo,
      resolveReplyTargetV2: groupMemberResolver.resolveReplyTargetV2,
      resolveVoicePathForOperator: voiceAndMusic.resolveVoicePathForOperator,
      resolveVoicePathForV2: voiceAndMusic.resolveVoicePathForV2,
      roleFilePath: rolePresetFiles.roleFilePath,
      roleForWake: sendChainAndQueue.roleForWake,
      roleSummaries: rolePresetFiles.roleSummaries,
      roleWarnings: rolePresetFiles.roleWarnings,
      runSlangExtraction: slangRuntime.runSlangExtraction,
      runSlangResearch: mediaAndVoiceActions.runSlangResearch,
      safeResolveAgyBinary, sanitizeRoleName,
      saveSlangStore: slangRuntime.saveSlangStore,
      scheduleProactiveCheckV2: wakePromptAndScheduler.scheduleProactiveCheckV2,
      scheduleReplyCheckV2: wakePromptAndScheduler.scheduleReplyCheckV2,
      seedContactsCacheFromDisk,
      selfIdentityTextV2: snapshotAndNotices.selfIdentityTextV2,
      sendGeneratedImageV2: mediaAndVoiceActions.sendGeneratedImageV2,
      sendMessagesV2: burstAndSender.sendMessagesV2,
      sendSelfImageV2: mediaAndVoiceActions.sendSelfImageV2,
      sendStickerV2: mediaAndVoiceActions.sendStickerV2,
      sendVoiceForV2: mediaAndVoiceActions.sendVoiceForV2,
      speakVoiceV2: mediaAndVoiceActions.speakVoiceV2,
      normalizeTtsConfig, maskTtsConfig, synthesizeSpeech,
      triggerReminderNow: biliAndReminder.triggerReminderNow,
      shareMusicCardV2: voiceAndMusic.shareMusicCardV2,
      sendVoiceV2: voiceAndMusic.sendVoiceV2,
      sendWakePromptV2: wakePromptAndScheduler.sendWakePromptV2,
      syncProactiveTimersV2: wakePromptAndScheduler.syncProactiveTimersV2,
      getOwnerProactiveStatusV2: ownerProactiveCompat.getOwnerProactiveStatusV2,
      scheduleOwnerProactiveV2: ownerProactiveCompat.scheduleOwnerProactiveV2,
      runOwnerProactiveCheckNowV2: ownerProactiveCompat.runOwnerProactiveCheckNowV2,
      enterOwnerSleepModeV2: ownerProactiveCompat.enterOwnerSleepModeV2,
      cancelOwnerSleepModeV2: ownerProactiveCompat.cancelOwnerSleepModeV2,
      wakeResetOwnerProactiveV2: ownerProactiveCompat.wakeResetOwnerProactiveV2,
      createOwnerEventAlarmV2: ownerProactiveCompat.createOwnerEventAlarmV2,
      cancelOwnerEventAlarmV2: ownerProactiveCompat.cancelOwnerEventAlarmV2,
      cancelSceneWatchHookV2: ownerProactiveCompat.cancelSceneWatchHookV2,
      adjustOwnerSlotByBotV2: ownerProactiveCompat.adjustOwnerSlotByBotV2,
      clearOwnerProactiveLogsV2: ownerProactiveCompat.clearOwnerProactiveLogsV2,
      onOwnerRawSleepTagV2: ownerProactiveCompat.onOwnerRawSleepTagV2,
      normalizeOwnerProactiveSchedule, stripHiddenProactiveTags,
      sendWebImageV2: mediaAndVoiceActions.sendWebImageV2,
      resolveSessionRole, setSessionRoleOverride,
      setInitialPrompt: socialV2Persistence.setInitialPrompt,
      setStickerRemarkV2: stickerCollect.setStickerRemarkV2,
      setupSleepTimerV2: wakePromptAndScheduler.setupSleepTimerV2,
      shouldBlockSilentReply: sendChainAndQueue.shouldBlockSilentReply,
      sleep,
      stickerEnabled: stickerLibrary.stickerEnabled,
      commitStickerEntries: stickerLibrary.commitStickerEntries,
      getVisibleStickerEntries: stickerLibrary.getVisibleStickerEntries,
      stopRetiredSessionWork: tokenAndMode.stopRetiredSessionWork,
      suggestQuietMsV2: sendChainAndQueue.suggestQuietMsV2,
      toModelMedia: mediaPipeline.toModelMedia,
      unquoteJsonString, unwrap, v2ToolEnabled,
      validateRoleContent: rolePresetFiles.validateRoleContent,
      validateRoleName: rolePresetFiles.validateRoleName,
      verifyVoiceMessageSent: mediaAndVoiceActions.verifyVoiceMessageSent,
      voiceBudgetCheck: voiceAndMusic.voiceBudgetCheck,
      voiceBudgetCommit: voiceAndMusic.voiceBudgetCommit,
      voiceCfg: voiceAndMusic.voiceCfg,
      voiceLibrary: voiceAndMusic.voiceLibrary,
      withTimeout,
      writeRoleContent: rolePresetFiles.writeRoleContent,
      writeRoleState,
    });
  }

  // ── 3. 启动控制台、后台巡检与协议端连接 ────────────────────────────────────
  startConsoleServer();
  if (isAgyBackend && cfg.remoteTask?.enabled === true && cfg.remoteTask?.bootPrewarm !== false) {
    setTimeout(() => { remoteTaskRunner.prewarmStandby().catch(() => {}); }, 1500).unref?.();
  }
  tokenAndMode.startDshWatch();
  biliAndReminder.startOnebotWatch();
  biliAndReminder.scheduleBiliWatch();
  biliAndReminder.scheduleReminderWatch();
  autonomyV3.start();

  if (cfg.onebotLauncher?.enabled && cfg.onebotLauncher?.executablePath) {
    onebotLauncher.start({ manual: false }).catch((err) => {
      log(`[onebot-launcher] 自动拉起协议端失败: ${err?.message ?? err}`);
    });
  }

  if (cfg.wechat?.enabled && cfg.wechat?.autoStart) {
    wechatLauncher.start({ manual: false }).catch((err) => {
      log(`[wechat] 自动拉起微信本地桥失败: ${err?.message ?? err}`);
    });
  }

  if (cfg.onebot?.mode !== 'ws-reverse') {
    bot.connect().catch((error) => {
      log(`OneBot 首次正向连接未成功（将在后台自动重连，也可在控制台切换接入方式）: ${error?.message ?? error}`);
    });
  } else {
    log('正在等待 OneBot 机器人通过反向 WebSocket 连入...');
  }

  if (cfg.socialV2?.sticker?.enabled !== false) {
    stickerLibrary.syncStickerLibrary(true).catch(() => {});
  }

  return ctx;
}
