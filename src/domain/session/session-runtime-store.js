/**
 * L2 会话运行时状态仓 (src/domain/session/session-runtime-store.js)
 *
 * 将原 `src/bridge.js` 中散落的 ~70 个裸 Map / Set / 标量状态与 `sessionRegistry`
 * 收敛到单一 L2 数据容器中，零向上业务依赖，供各层装配器按需只读/命令访问。
 */
import { createSessionRegistry } from '../../bridge/session-registry.js';
import { ROLE_INJECT_MAX_CHARS_DEFAULT } from '../../bridge/role-preset-files.js';

export function createSessionRuntimeStore({
  transportHub = null,
  lifecycle = null,
} = {}) {
  const sessionTransportMap = transportHub?.sessionTransportMap || new Map();
  const qqEntityIds = transportHub?.qqEntityIds || { groups: new Set(), friends: new Set() };
  const wechatEntityIds = transportHub?.wechatEntityIds || { groups: new Set(), friends: new Set() };

  // 可变标量状态（统一集中托管）
  const vars = {
    state: { sessions: {} },
    stateDirHardened: null,
    roleInjectMaxChars: ROLE_INJECT_MAX_CHARS_DEFAULT,
    modelSelectionEpoch: 0,
    dshReady: false,
    currentMode: 'chat',
    modeKnown: false,
    closedAgentPreset: '',
    dshPresetIds: [],
    dshDefaultPreset: '',
    sessionEpoch: 0,
    pending: new Map(),
    selfNickname: '',
    selfDisplayName: '',
    selfUserId: '',
    slangEntries: [],
    slangStoreWritable: true,
    slangLearnerSessionId: null,
    slangResearchCooldownAt: 0,
    stickerEntries: [],
    stickerStoreWritable: true,
    liveConsoleToken: '',
  };

  // 运行时容器集合
  const reverse = new Map();
  const collectors = new Map();
  const sendToolSucceededSessions = new Set();
  const v2TurnStartAt = new Map();
  const toolCallNames = new Map();
  const pendingSendToolCalls = new Map();
  const pendingWakeKeys = new Set();
  const activeTurnReadOnlyLeases = new Map();
  const hostLookupUsedKeys = new Set();
  const activeWaits = new Map();
  const turnLeaseNoted = new Set();
  const pendingWakeLeaseTimers = new Map();
  const wakeConfigUpdatedKeys = new Set();
  const markReadCalledKeys = new Set();
  const wakeConfigMissCount = new Map();
  const sessionPromises = new Map();
  const promptQueues = new Map();
  const pendingCarryoverReasons = new Map();
  const genericWakeCounter = new Map();
  const genericChannelLocks = new Map();
  const pendingNcmEventByKey = new Map();
  const messageMediaStore = new Map();
  const seenForwardIds = new Map();
  const seenMessageIds = new Set();
  const forwardMediaRefs = new Map();
  const modelAppliedSessions = new Map();

  const slangWindows = new Map();
  const slangExtractionCooldowns = new Map();
  const slangSubmitTimes = new Map();
  const feedbackTimes = new Map();
  const turnNoticeTimes = new Map();
  const slangResearchingIds = new Set();
  const learnerSessions = new Set();
  const learnerCollectors = new Map();
  const learnerWaiters = new Map();

  const factCheckAutoCooldown = new Map();
  const pendingFactCheckPrevCooldown = new Map();
  const pendingFactCheckByKey = new Map();
  const activeLiveSseStreams = new Set();

  const social = {
    states: new Map(),
    recentMessages: new Map(),
    pendingSummaries: new Map(),
    silentContext: new Map(),
    loopTimer: null,
    silentTurns: new Map(),
    pendingTimers: new Map(),
    exitingSessions: new Set(),
  };

  const socialV2 = {
    conversations: new Map(),
    quarantinedConversations: new Map(),
    paused: false,
  };

  const biliRuntime = {
    running: false,
    busy: false,
    roamBusy: false,
    lastPollAt: '',
    lastRoamCheckAt: 0,
    lastError: '',
    timer: null,
    wakeCounter: new Map(),
    sessionTokens: new Map(),
    activeTurns: new Map(),
    commentTargets: new Map(),
    pendingRoamCovers: new Map(),
  };

  const memContactsCache = {
    at: 0,
    hydrated: false,
    friends: [],
    groups: [],
    friendMap: new Map(),
    groupMap: new Map(),
    friendPlatformMap: new Map(),
    groupPlatformMap: new Map(),
    dismissedFriendUids: new Set(),
    quarantinedContacts: [],
  };

  const sessionRegistry = createSessionRegistry({
    byKeyMaps: [
      slangWindows, slangExtractionCooldowns, slangSubmitTimes, feedbackTimes, turnNoticeTimes,
      wakeConfigMissCount, sessionPromises, promptQueues, pendingCarryoverReasons, genericWakeCounter,
      genericChannelLocks, pendingNcmEventByKey, messageMediaStore, seenForwardIds,
      activeTurnReadOnlyLeases, forwardMediaRefs,
      { store: pendingWakeLeaseTimers, isTimerMap: true },
      { store: activeWaits, isWaitMap: true },
      { store: sessionTransportMap, isTransport: true },
      factCheckAutoCooldown, pendingFactCheckPrevCooldown, pendingFactCheckByKey,
      social.states, social.recentMessages, social.pendingSummaries, social.silentContext,
    ],
    byKeySets: [pendingWakeKeys, hostLookupUsedKeys, wakeConfigUpdatedKeys, markReadCalledKeys],
    bySessionIdMaps: [reverse, collectors, pendingSendToolCalls, v2TurnStartAt, toolCallNames, modelAppliedSessions, social.silentTurns],
    bySessionIdSets: [sendToolSucceededSessions, turnLeaseNoted, social.exitingSessions],
    boundedStores: [
      { name: 'sessionTransportMap', store: sessionTransportMap, maxEntries: 2000 },
      { name: 'feedbackTimes', store: feedbackTimes, maxEntries: 2000 },
      { name: 'turnNoticeTimes', store: turnNoticeTimes, maxEntries: 2000 },
      { name: 'factCheckAutoCooldown', store: factCheckAutoCooldown, maxEntries: 2000 },
      { name: 'pendingFactCheckPrevCooldown', store: pendingFactCheckPrevCooldown, maxEntries: 1000 },
      { name: 'pendingFactCheckByKey', store: pendingFactCheckByKey, maxEntries: 1000 },
      { name: 'slangExtractionCooldowns', store: slangExtractionCooldowns, maxEntries: 2000 },
      { name: 'slangSubmitTimes', store: slangSubmitTimes, maxEntries: 2000 },
      { name: 'wakeConfigMissCount', store: wakeConfigMissCount, maxEntries: 2000 },
      { name: 'modelAppliedSessions', store: modelAppliedSessions, maxEntries: 2000 },
      { name: 'seenMessageIds', store: seenMessageIds, maxEntries: 8000 },
      { name: 'activeTurnReadOnlyLeases', store: activeTurnReadOnlyLeases, maxEntries: 2000 },
      { name: 'forwardMediaRefs', store: forwardMediaRefs, maxEntries: 2000 },
    ],
  });

  const sweepTimer = setInterval(() => {
    sessionRegistry.sweepBoundedStores();
  }, 300_000);
  sweepTimer.unref?.();
  if (lifecycle && typeof lifecycle.register === 'function') {
    lifecycle.register('session-registry-sweep', () => clearInterval(sweepTimer), { priority: 10 });
  }

  function rollbackFactCheckAutoCooldown(key, reason) {
    if (String(reason ?? '').split(':')[0] !== 'fact_check_auto') return;
    if (!pendingFactCheckPrevCooldown.has(key)) return;
    const prev = pendingFactCheckPrevCooldown.get(key);
    pendingFactCheckPrevCooldown.delete(key);
    if (Number.isFinite(prev) && prev > 0) {
      factCheckAutoCooldown.set(key, prev);
    } else {
      factCheckAutoCooldown.delete(key);
    }
  }

  function clearPendingFactCheckCooldown(key, reason) {
    if (String(reason ?? '').split(':')[0] === 'fact_check_auto') {
      pendingFactCheckPrevCooldown.delete(key);
    }
  }

  function randInt(min, max) {
    if (min > max) [min, max] = [max, min];
    return Math.floor(min + Math.random() * (max - min + 1));
  }

  return Object.freeze({
    vars,
    reverse,
    collectors,
    sendToolSucceededSessions,
    v2TurnStartAt,
    toolCallNames,
    pendingSendToolCalls,
    pendingWakeKeys,
    activeTurnReadOnlyLeases,
    hostLookupUsedKeys,
    activeWaits,
    turnLeaseNoted,
    pendingWakeLeaseTimers,
    wakeConfigUpdatedKeys,
    markReadCalledKeys,
    wakeConfigMissCount,
    sessionPromises,
    promptQueues,
    pendingCarryoverReasons,
    genericWakeCounter,
    genericChannelLocks,
    pendingNcmEventByKey,
    messageMediaStore,
    seenForwardIds,
    seenMessageIds,
    forwardMediaRefs,
    modelAppliedSessions,
    sessionTransportMap,
    qqEntityIds,
    wechatEntityIds,
    slangWindows,
    slangExtractionCooldowns,
    slangSubmitTimes,
    feedbackTimes,
    turnNoticeTimes,
    slangResearchingIds,
    learnerSessions,
    learnerCollectors,
    learnerWaiters,
    factCheckAutoCooldown,
    pendingFactCheckPrevCooldown,
    pendingFactCheckByKey,
    activeLiveSseStreams,
    social,
    socialV2,
    biliRuntime,
    memContactsCache,
    sessionRegistry,
    rollbackFactCheckAutoCooldown,
    clearPendingFactCheckCooldown,
    randInt,
  });
}
