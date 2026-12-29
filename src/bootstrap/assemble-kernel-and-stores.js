/**
 * L0–L2 内核与领域状态仓装配器 (src/bootstrap/assemble-kernel-and-stores.js)
 *
 * 严格自底向上、零循环依赖装配：
 * - L1 内核基础设施：EventBus、LifecycleManager、ServiceContainer、TokenRedactor、ConfigStore
 * - L1 文件系统/锁/预设/配置守卫：RoleAndPresetFileManager、BootstrapFsAndLockManager、ConfigAndTokenGuard
 * - L2 领域状态仓与注册表：TransportHub、SessionRuntimeStore、TransientSlotStore、OutboundGuardRegistry、PromptContributorRegistry、PromptAssembler
 */
import fs from 'node:fs';
import path from 'node:path';
import { applySystemProxyToEnv } from '../system-proxy.js';
import { loadSlang } from '../slang-learner.js';
import { loadStickerStore } from '../sticker-lib.js';
import { isGroupSessionKey, isPrivateSessionKey } from '../platform-key.js';
import {
  createRoleAndPresetFileManager,
} from '../bridge/role-preset-files.js';
import {
  readConfigObject,
  atomicWriteText,
  atomicWriteJson,
  sanitizeRoleName,
  createBootstrapFsAndLockManager,
} from '../bridge/bootstrap-fs-and-lock.js';
import { createConfigAndTokenGuard } from '../bridge/config-and-token-guard.js';
import { createEventBus } from '../kernel/event-bus.js';
import { createConfigStore } from '../kernel/config-store.js';
import { createLifecycleManager } from '../kernel/lifecycle-manager.js';
import { createServiceContainer } from '../kernel/service-container.js';
import { createTokenRedactor } from '../kernel/token-redactor.js';
import { createTransportHub } from '../domain/transport/transport-hub.js';
import { createSessionRuntimeStore } from '../domain/session/session-runtime-store.js';
import { createTransientSlotStore } from '../domain/conversation/transient-slot-store.js';
import { createOutboundGuardRegistry } from '../domain/outbound/outbound-guard-registry.js';
import { createPromptContributorRegistry } from '../prompt/prompt-contributor-registry.js';
import { createPromptAssembler } from '../prompt/prompt-assembler.js';
import { registerCorePromptContributors } from '../prompt/contributors/core-contributors.js';

export function assembleKernelAndStores({
  ROOT,
  CODE_ROOT,
  PLUGIN_VERSION,
  paths,
}) {
  const {
    STATE_DIR,
    STATE_FILE,
    ROLE_STATE_FILE,
    SLANG_FILE,
    STICKER_FILE,
    ACTIVITY_LOG,
    BRIDGE_LOG,
  } = paths;

  // ── L1 零依赖底座 ──────────────────────────────────────────────────────────
  const services = createServiceContainer();
  const tokenRedactor = createTokenRedactor();
  const transportHub = createTransportHub();
  const sessionStore = createSessionRuntimeStore({ transportHub });
  const transientSlots = createTransientSlotStore();
  const { vars } = sessionStore;

  const rolePresetFiles = createRoleAndPresetFileManager({
    rootDir: ROOT,
    codeRoot: CODE_ROOT,
    stateDir: STATE_DIR,
    atomicWriteText,
    sanitizeRoleName: (raw) => sanitizeRoleName(raw),
    getRoleInjectMaxChars: () => vars.roleInjectMaxChars,
  });

  const bootstrapFs = createBootstrapFsAndLockManager({
    ROOT,
    CODE_ROOT,
    PLUGIN_VERSION,
    STATE_DIR,
    STATE_FILE,
    ROLE_STATE_FILE,
    ACTIVITY_LOG,
    BRIDGE_LOG,
    getRolesDir: () => rolePresetFiles.ROLES_DIR,
    canonicalV2Key: (k) => {
      const guard = services.optional('configGuard');
      return guard ? guard.canonicalV2Key(k) : String(k || '').trim();
    },
    redactSensitiveText: (t) => tokenRedactor.redactSensitiveText(t),
    setStateDirHardened: (v) => { vars.stateDirHardened = v; },
    getState: () => vars.state,
    setState: (s) => { vars.state = s; },
  });

  let lateResolveOwnerWechatUid = () => '';
  const configGuard = createConfigAndTokenGuard({
    ROOT,
    safeResolveAgyBinary: bootstrapFs.safeResolveAgyBinary,
    setRoleInjectMaxChars: (v) => { vars.roleInjectMaxChars = v; },
    resolveOwnerWechatUid: () => lateResolveOwnerWechatUid(),
    tokenRedactor,
    log: bootstrapFs.log,
  });
  services.register('configGuard', configGuard);

  // ── 代理、配置加载、目录硬化与单例锁 ────────────────────────────────────────
  const proxyBoot = applySystemProxyToEnv(process.env, { includeNodeUseEnvProxy: true });
  const cfg = configGuard.loadConfig();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  bootstrapFs.hardenStateDirAcl();
  bootstrapFs.acquireLock();
  if (proxyBoot?.applied && proxyBoot.proxyUrl) {
    bootstrapFs.log(`[proxy] 已自动继承系统代理 ${proxyBoot.proxyUrl}（来源=${proxyBoot.source}，本地回环与内网直连）`);
  }
  bootstrapFs.loadState();

  const eventBus = createEventBus({ log: bootstrapFs.log });
  const lifecycle = createLifecycleManager({ log: bootstrapFs.log });
  const configStore = createConfigStore({
    rootDir: ROOT,
    getLiveConfig: () => cfg,
    readConfigObject,
    atomicWriteJson,
    eventBus,
    log: bootstrapFs.log,
  });

  services.register('eventBus', eventBus);
  services.register('configStore', configStore);
  services.register('lifecycle', lifecycle);
  services.register('tokenRedactor', tokenRedactor);
  services.register('transportHub', transportHub);
  services.register('sessionStore', sessionStore);
  services.register('transientSlots', transientSlots);

  lifecycle.register('state-save', () => bootstrapFs.saveState(), { priority: 35, flushOnly: true });
  lifecycle.register('lock-release', () => bootstrapFs.releaseLock(), { priority: 50 });

  const outboundGuards = createOutboundGuardRegistry({ log: bootstrapFs.log });
  services.register('outboundGuards', outboundGuards);

  const promptRegistry = createPromptContributorRegistry({ log: bootstrapFs.log });
  registerCorePromptContributors(promptRegistry);
  const promptAssembler = createPromptAssembler({
    registry: promptRegistry,
    securityPort: {
      isOwnerPrivateSessionKey: (k) => services.optional('identity')?.isOwnerPrivateSessionKey?.(k) === true,
      isGroupSessionKey,
      isPrivateSessionKey,
    },
    hasKnownTokenFragment: tokenRedactor.hasKnownTokenFragment,
    eventBus,
    log: bootstrapFs.log,
  });
  services.register('promptRegistry', promptRegistry);
  services.register('promptAssembler', promptAssembler);

  // ── 静态黑话库与表情库初载 ──────────────────────────────────────────────────
  try {
    vars.slangEntries = loadSlang(SLANG_FILE, { onCorrupt: (message) => bootstrapFs.log(`⚠️ ${message}`) });
  } catch (error) {
    vars.slangStoreWritable = false;
    bootstrapFs.log(`⚠️ 黑话库加载失败，已暂停写入以免覆盖磁盘数据（修好后重启即可恢复）：${error?.message ?? error}`);
  }

  try {
    vars.stickerEntries = loadStickerStore(STICKER_FILE);
  } catch (error) {
    vars.stickerStoreWritable = false;
    bootstrapFs.log(`⚠️ 表情库读取失败，已降级为「只读不写」（不会覆盖原文件）：${error?.message ?? error}`);
  }

  // ── 启动配置告警提示 ────────────────────────────────────────────────────────
  if (!cfg.allow.private.length && !cfg.allow.groups.length && cfg.allowAllWhenEmpty) {
    bootstrapFs.log('⚠️  白名单为空且 allowAllWhenEmpty=true：将转发所有私聊/群聊消息给 agent');
  } else if (!cfg.allow.private.length && !cfg.allow.groups.length) {
    bootstrapFs.log(`⚠️  白名单为空且 allowAllWhenEmpty=false：不会响应任何 QQ 消息。请在 config.json 填 allow.private / allow.groups，或在控制台 http://127.0.0.1:${cfg.consolePort} 填写白名单`);
  }
  if (!cfg.ownerQQ) {
    bootstrapFs.log('⚠️  未配置 ownerQQ：审批/管理命令/封闭 agent 模式将全部不可用。请在 config.json 或控制台「访问与安全」页填写管理员 QQ');
  }
  if (cfg.socialV2?.voice?.allowAbsolutePath === true) {
    bootstrapFs.log('ℹ️  socialV2.voice.allowAbsolutePath=true 已不再放宽 AI 通道：AI 发的语音始终只允许来自语音库（库外文件请用语音工具/CLI 发送）');
  }

  return {
    ROOT,
    CODE_ROOT,
    PLUGIN_VERSION,
    paths: {
      ...paths,
      BUILTIN_STICKERS_DIR: path.join(CODE_ROOT, 'assets', 'stickers'),
      USER_STICKERS_DIR: path.join(ROOT, 'assets', 'stickers'),
      ROLE_SNAPSHOTS_DIR: path.join(STATE_DIR, 'role-snapshots'),
      ROLE_INJECT_FILE: path.join(STATE_DIR, 'role-inject.json'),
      CONTACTS_CACHE_FILE: path.join(STATE_DIR, 'contacts-cache.json'),
      WECHAT_ID_MAP_FILE: path.join(STATE_DIR, 'wechat-id-map.json'),
    },
    cfg,
    eventBus,
    lifecycle,
    services,
    configStore,
    tokenRedactor,
    transportHub,
    sessionStore,
    transientSlots,
    outboundGuards,
    promptRegistry,
    promptAssembler,
    rolePresetFiles,
    bootstrapFs,
    configGuard,
    setOwnerWechatUidResolver: (fn) => {
      if (typeof fn === 'function') lateResolveOwnerWechatUid = fn;
    },
    core: {},
    plugins: {},
  };
}
