/**
 * 控制台与子路由领域上下文门面 + V1 空转循环按需休眠协调器 (src/bridge/domain-context-facade.js)
 *
 * Phase 4 增强：
 * - 自动将 `deps` 中的 `getXxx / setXxx` 实时访问器成对绑定为透明属性（取代 console-server-runtime 中 500+ 行手工解构重装）；
 * - 暴露 `ctx.domains`（按能力领域分组视图）及 Phase 3/4 核心契约对象（`conversationStore`、`transportHub`、`outboundGuards`、`promptRegistry`、`promptAssembler`、`transientSlots`）。
 */

const DOMAIN_KEY_GROUPS = Object.freeze({
  runtime: Object.freeze([
    'ROOT', 'CODE_ROOT', 'STATE_DIR', 'PLUGIN_VERSION', 'getCfg', 'cfg', 'configStore',
    'eventBus', 'lifecycle', 'services', 'activeLiveSseStreams', 'getApi', 'api',
    'getIsAgyBackend', 'isAgyBackend', 'runtimeDb', 'slowWorkerPool', 'runtimeMetrics',
    'autoHealWatchdog', 'drainSlowRuntimeQueue', 'readConfigObject', 'atomicWriteJson',
    'atomicWriteText', 'readJsonSafe', 'log', 'appendActivity', 'readActivityTail',
  ]),
  sessions: Object.freeze([
    'sessionRegistry', 'sessionStore', 'conversationStore', 'transientSlots',
    'getState', 'setState', 'state', 'reverse', 'collectors',
    'sessionModels', 'sessionPromises', 'modelAppliedSessions', 'pending', 'queued',
    'queuedHintAt', 'v2TurnStartAt', 'turnLeaseNoted', 'toolCallNames',
    'getSessionEpoch', 'setSessionEpoch', 'ensureSession', 'retireSession',
    'stopRetiredSessionWork', 'forgetDeliveryCursor', 'drainPromptQueue',
    'resolveSessionDisplayMeta', 'buildLiveSessionDisplayPayload',
  ]),
  socialV2: Object.freeze([
    'social', 'socialV2', 'conversationStore', 'outboundGuards', 'promptRegistry', 'promptAssembler',
    'getSocialV2State', 'saveSocialV2State', 'canonicalV2Key',
    'v2SessionAllowed', 'v2ToolEnabled', 'acknowledgeMessagesV2', 'readThroughSeqV2',
    'requestedReadThroughSeqV2', 'ensureWakeableV2', 'defaultWakeConfigV2',
    'sendMessagesV2', 'sendWakePromptV2', 'deliverPrompt', 'silenceJudge',
    'afterYouLife', 'groupStyleManager', 'factCheckStore',
    'trpgStore', 'reminderStore',
  ]),
  memory: Object.freeze([
    'sqliteMemory', 'sharedMemory', 'semanticAux', 'elasticRollover', 'worldEndManager',
    'runSleepWithSemantic', 'embedSingleFactQuietly', 'currentEmbeddingModelLabel',
    'slangWindows', 'slangExtractionCooldowns', 'slangSubmitTimes', 'saveSlangStore',
  ]),
  media: Object.freeze([
    'USER_STICKERS_DIR', 'BUILTIN_STICKERS_DIR', 'MAX_MEDIA_COUNT', 'MAX_MEDIA_PIXELS',
    'getStickerEntries', 'setStickerEntries', 'saveStickerStoreSafe', 'syncStickerLibrary',
    'sendStickerV2', 'collectStickerV2', 'sendVoiceForV2', 'speakVoiceV2', 'voiceCfg',
    'voiceLibrary', 'synthesizeSpeech', 'normalizeTtsConfig', 'maskTtsConfig',
    'sendGeneratedImageV2', 'sendSelfImageV2', 'sendWebImageV2',
    'musicClient', 'ncmTogether', 'shareMusicCardV2',
  ]),
  transports: Object.freeze([
    'transportHub', 'getBot', 'getWechatBot', 'getWechatLauncher', 'getBotForKey', 'onebotLauncher',
    'onebotHealth', 'wechatHealth', 'onebotHealthSnapshot', 'wechatHealthSnapshot',
    'biliClient', 'biliRuntime', 'douyinCdp', 'douyinWatch', 'qzoneClient',
    'genericAdapter', 'desktopPetRuntime', 'gameCenterRuntime', 'chatWithDesktopPet', 'joinRequestManager',
    'remoteTaskRunner',
  ]),
  security: Object.freeze([
    'getConsoleToken', 'setConsoleToken', 'tokenEq', 'agentTokenOk', 'isLiveAgentToken',
    'resolveAgentTokenIdentity', 'isOwnerAgentToken', 'verifyDesktopOwnerCall',
    'botPermissions', 'forgetAgentToken', 'hasKnownTokenFragment', 'redactSensitiveText',
    'redactKnownTokensOnly', 'isOwnerQqSessionKey', 'isOwnerWechatSessionKey',
    'isOwnerChatSessionKey', 'isOwnerPrivateSessionKey', 'isOwnerUser',
  ]),
});

const LIVE_ACCESSOR_TABLE = Object.freeze([
  ['cfg', 'getCfg', null],
  ['state', 'getState', 'setState'],
  ['stateDirHardened', 'getStateDirHardened', 'setStateDirHardened'],
  ['api', 'getApi', null],
  ['isAgyBackend', 'getIsAgyBackend', null],
  ['bot', 'getBot', null],
  ['wechatBot', 'getWechatBot', null],
  ['wechatLauncher', 'getWechatLauncher', null],
  ['dshReady', 'getDshReady', 'setDshReady'],
  ['currentMode', 'getCurrentMode', 'setCurrentMode'],
  ['lastMode', 'getLastMode', 'setLastMode'],
  ['closedAgentPreset', 'getClosedAgentPreset', 'setClosedAgentPreset'],
  ['sessionEpoch', 'getSessionEpoch', 'setSessionEpoch'],
  ['modelSelectionEpoch', 'getModelSelectionEpoch', 'setModelSelectionEpoch'],
  ['roleInjectMaxChars', 'getRoleInjectMaxChars', 'setRoleInjectMaxChars'],
  ['selfDisplayName', 'getSelfDisplayName', 'setSelfDisplayName'],
  ['selfNickname', 'getSelfNickname', 'setSelfNickname'],
  ['selfUserId', 'getSelfUserId', 'setSelfUserId'],
  ['stickerEntries', 'getStickerEntries', 'setStickerEntries'],
  ['stickerStoreWritable', 'getStickerStoreWritable', 'setStickerStoreWritable'],
  ['stickerSyncedAt', 'getStickerSyncedAt', 'setStickerSyncedAt'],
  ['slangEntries', 'getSlangEntries', 'setSlangEntries'],
  ['slangStoreWritable', 'getSlangStoreWritable', 'setSlangStoreWritable'],
  ['initialPromptsWritable', 'getInitialPromptsWritable', 'setInitialPromptsWritable'],
  ['pending', 'getPending', 'setPending'],
]);

export function createDomainContextFacade(rawCtx = {}) {
  if (!rawCtx || typeof rawCtx !== 'object') return rawCtx;
  if (rawCtx.__isDomainContextFacade) return rawCtx;

  const ctx = {};
  const descriptors = Object.getOwnPropertyDescriptors(rawCtx);
  Object.defineProperties(ctx, descriptors);

  const bindLiveAccessor = (prop, getter, setter) => {
    if (typeof getter !== 'function' || Object.getOwnPropertyDescriptor(rawCtx, prop)?.get) return;
    if (prop in rawCtx && !setter) return;
    Object.defineProperty(ctx, prop, {
      enumerable: true,
      configurable: true,
      get: () => getter(),
      set: typeof setter === 'function' ? (val) => { setter(val); } : undefined,
    });
  };

  for (const [prop, getKey, setKey] of LIVE_ACCESSOR_TABLE) {
    bindLiveAccessor(prop, rawCtx[getKey], setKey ? rawCtx[setKey] : null);
  }

  const domains = Object.create(null);
  for (const [domainName, keys] of Object.entries(DOMAIN_KEY_GROUPS)) {
    const view = Object.create(null);
    for (const key of keys) {
      Object.defineProperty(view, key, {
        enumerable: true,
        configurable: false,
        get: () => ctx[key],
        set: (val) => { ctx[key] = val; },
      });
    }
    domains[domainName] = Object.freeze(view);
  }

  Object.defineProperty(ctx, 'domains', {
    value: Object.freeze(domains),
    enumerable: false,
    configurable: false,
  });
  Object.defineProperty(ctx, '__isDomainContextFacade', {
    value: true,
    enumerable: false,
    configurable: false,
  });

  return ctx;
}

export function syncV1SocialLoopForMode({
  currentMode = '',
  socialEnabled = true,
  social = null,
  startSocialLoop = null,
} = {}) {
  if (!social || typeof social !== 'object') {
    return { active: false, action: 'noop' };
  }
  const shouldRunV1 = socialEnabled !== false && currentMode !== 'reserved2' && currentMode !== 'closed-agent';
  if (!shouldRunV1) {
    if (social.loopTimer) {
      clearInterval(social.loopTimer);
      clearTimeout(social.loopTimer);
      social.loopTimer = null;
      return { active: false, action: 'suspended' };
    }
    return { active: false, action: 'already_suspended' };
  }
  if (!social.loopTimer && typeof startSocialLoop === 'function') {
    startSocialLoop();
    return { active: true, action: 'resumed' };
  }
  return { active: Boolean(social.loopTimer), action: 'unchanged' };
}
