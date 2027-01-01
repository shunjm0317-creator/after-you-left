/**
 * 全局感知与跨通道抓包仲裁中枢 (src/perception/perception-hub.js)
 *
 * 蓝图 §2.4 核心底座（常驻主插件 Node 进程，零 Live2D 强制依赖）：
 * 1. 单一前景源：全局至多运行 1 个 win-watch.exe（由 pcActivityWatcher 托管），Live2D 桌宠降格为纯表现层订阅者；
 * 2. 统一截屏降级链：先过按需隐私黑名单 -> 桌宠在线优先复用其帧 -> 桌宠离线透明走原生 Win32 截屏；
 * 3. 四道跨通道仲裁锁：
 *    - singleForegroundSource（单实例采集）
 *    - eventDedupeRing（按 eventKey 跨通道去重防双发）
 *    - emotionalCheckinGuardUntilMs（QQ 触发第 11/12/13 号情绪关怀 -> 自动静音桌宠 auto 看屏吐槽 8 分钟）
 *    - attributionRouter（C 级数据源如 wechat_moect 物理禁入任何场景期望抓包钩子）
 * 4. B 级柔化生活背景槽：输出供 Zone D 引用的自然生活氛围提示（严禁报精确分钟数/切窗次数监控流水账）。
 */
import {
  createPcActivityWatcher,
  DEFAULT_PC_PERCEPTION_CONFIG,
  evaluatePrivacyBlacklist,
  normalizePcPerceptionConfig,
} from './pc-activity-watcher.js';
import {
  buildLiveWorldBrief as buildLiveWorldBriefImpl,
  classifyBriefTweetMood,
} from './live-world-brief.js';
import { normalizeXWatchlist } from './x-watch-and-reader.js';

export const EMOTIONAL_GUARD_DEFAULT_MS = 8 * 60_000;
export const CROSS_HOOK_COOLDOWN_DEFAULT_MS = 15 * 60_000;
const DEDUPE_RING_MAX = 128;

export const DEFAULT_PERCEPTION_CONFIG = Object.freeze({
  pc: DEFAULT_PC_PERCEPTION_CONFIG,
  mobile: Object.freeze({
    enabled: false,
    token: '',
    lanListenEnabled: true,
    lanListenPort: 3128,
    feedCircadian: true,
    crossChannelSleepBust: true,
  }),
  socialWatch: Object.freeze({
    xEnabled: false,
    xHandle: '',
    xFeedUrl: '',
    xProxyUrl: '',
    xPollIntervalMin: 60,
    xOnDemandCooldownMin: 20,
    xCardAttach: true,
    xMoodThreshold: 0.65,
    xCooldownMin: 90,
    xDailyCap: 3,
    xBrowseHome: true,
    xWatchlist: Object.freeze([]),
    douyinPersonalEnabled: false,
    douyinPollIntervalHours: 8,
    crossSignalEnabled: true,
    crossSignalCooldownMin: 180,
    crossSignalDailyCap: 1,
    driftHookEnabled: true,
    driftHookDailyCap: 1,
  }),
});

export function normalizePerceptionConfig(raw = {}, prev = DEFAULT_PERCEPTION_CONFIG) {
  const base = (prev && typeof prev === 'object') ? prev : DEFAULT_PERCEPTION_CONFIG;
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const srcMob = (src.mobile && typeof src.mobile === 'object') ? src.mobile : {};
  const baseMob = (base.mobile && typeof base.mobile === 'object') ? base.mobile : DEFAULT_PERCEPTION_CONFIG.mobile;
  const srcSoc = (src.socialWatch && typeof src.socialWatch === 'object') ? src.socialWatch : {};
  const baseSoc = (base.socialWatch && typeof base.socialWatch === 'object') ? base.socialWatch : DEFAULT_PERCEPTION_CONFIG.socialWatch;

  const clamp = (v, min, max, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  };

  return {
    pc: normalizePcPerceptionConfig(src.pc, base.pc),
    mobile: {
      enabled: srcMob.enabled !== undefined ? srcMob.enabled === true : baseMob.enabled === true,
      token: typeof srcMob.token === 'string' ? srcMob.token.trim().slice(0, 128) : String(baseMob.token || ''),
      lanListenEnabled: srcMob.lanListenEnabled !== undefined ? srcMob.lanListenEnabled !== false : baseMob.lanListenEnabled !== false,
      lanListenPort: Math.round(clamp(srcMob.lanListenPort ?? baseMob.lanListenPort, 1024, 65535, 3128)),
      feedCircadian: srcMob.feedCircadian !== undefined ? srcMob.feedCircadian !== false : baseMob.feedCircadian !== false,
      crossChannelSleepBust: srcMob.crossChannelSleepBust !== undefined ? srcMob.crossChannelSleepBust !== false : baseMob.crossChannelSleepBust !== false,
    },
    socialWatch: {
      xEnabled: srcSoc.xEnabled !== undefined ? srcSoc.xEnabled === true : baseSoc.xEnabled === true,
      xHandle: typeof srcSoc.xHandle === 'string' ? srcSoc.xHandle.trim().replace(/^@+/, '').slice(0, 40) : String(baseSoc.xHandle || ''),
      xFeedUrl: typeof srcSoc.xFeedUrl === 'string' ? srcSoc.xFeedUrl.trim().slice(0, 320) : String(baseSoc.xFeedUrl || ''),
      xProxyUrl: typeof srcSoc.xProxyUrl === 'string' ? srcSoc.xProxyUrl.trim().slice(0, 160) : String(baseSoc.xProxyUrl || ''),
      xPollIntervalMin: Math.round(clamp(srcSoc.xPollIntervalMin ?? baseSoc.xPollIntervalMin, 10, 360, 60)),
      xOnDemandCooldownMin: Math.round(clamp(srcSoc.xOnDemandCooldownMin ?? baseSoc.xOnDemandCooldownMin, 5, 120, 20)),
      xCardAttach: srcSoc.xCardAttach !== undefined ? srcSoc.xCardAttach !== false : baseSoc.xCardAttach !== false,
      xMoodThreshold: Math.round(clamp(srcSoc.xMoodThreshold ?? baseSoc.xMoodThreshold, 0.3, 0.95, 0.65) * 100) / 100,
      xCooldownMin: Math.round(clamp(srcSoc.xCooldownMin ?? baseSoc.xCooldownMin, 15, 480, 90)),
      xDailyCap: Math.round(clamp(srcSoc.xDailyCap ?? baseSoc.xDailyCap, 0, 10, 3)),
      xBrowseHome: srcSoc.xBrowseHome !== undefined ? srcSoc.xBrowseHome !== false : baseSoc.xBrowseHome !== false,
      xWatchlist: normalizeXWatchlist(srcSoc.xWatchlist !== undefined ? srcSoc.xWatchlist : baseSoc.xWatchlist),
      douyinPersonalEnabled: srcSoc.douyinPersonalEnabled !== undefined ? srcSoc.douyinPersonalEnabled === true : baseSoc.douyinPersonalEnabled === true,
      douyinPollIntervalHours: Math.round(clamp(srcSoc.douyinPollIntervalHours ?? baseSoc.douyinPollIntervalHours, 2, 24, 8)),
      crossSignalEnabled: srcSoc.crossSignalEnabled !== undefined ? srcSoc.crossSignalEnabled !== false : baseSoc.crossSignalEnabled !== false,
      crossSignalCooldownMin: Math.round(clamp(srcSoc.crossSignalCooldownMin ?? baseSoc.crossSignalCooldownMin, 30, 720, 180)),
      crossSignalDailyCap: Math.round(clamp(srcSoc.crossSignalDailyCap ?? baseSoc.crossSignalDailyCap, 0, 5, 1)),
      driftHookEnabled: srcSoc.driftHookEnabled !== undefined ? srcSoc.driftHookEnabled !== false : baseSoc.driftHookEnabled !== false,
      driftHookDailyCap: Math.round(clamp(srcSoc.driftHookDailyCap ?? baseSoc.driftHookDailyCap, 0, 3, 1)),
    },
  };
}

/**
 * 归因路由铁律（Axiom 4 & 禁区 1）：C 级数据源（wechat_moect 等）物理禁入场景抓包钩子。
 */
export function canRouteSourceToSceneWatch(provider = '') {
  const p = String(provider || '').trim().toLowerCase();
  if (!p) return false;
  if (p === 'wechat_moect' || p === 'wechat_private_other' || p === 'zero_token_curve') return false;
  return true;
}

export function createPerceptionHub({
  ROOT,
  CODE_ROOT = '',
  getConfig = () => DEFAULT_PERCEPTION_CONFIG,
  getCircadianStatus = () => null,
  getPetManager = () => null,
  getPetScreenWatch = () => null,
  getNcmTogether = () => null,
  onUsageDelta = () => {},
  onCircadianActivity = () => {},
  onCrossChannelEvent = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  // 四道仲裁锁状态 + 统一跨钩子防双发冷却窗
  const dedupeMap = new Map(); // eventKey -> expiresAtMs
  let emotionalCheckinGuardUntilMs = 0;
  let emotionalGuardReason = '';
  let crossHookCooldownUntilMs = 0;
  let lastCrossHookSource = '';
  let lastCrossHookKind = '';
  const listeners = new Set();

  // 延迟绑定的多维提供者（避免 DI 参数膨胀与循环引用）
  let xConnectorProvider = () => null;
  let xWatchProvider = () => null;
  let douyinConnectorProvider = () => null;
  let worldEndProvider = () => null;
  let autonomyProvider = () => null;

  // 手机实时状态槽 (mobile_slot)
  let mobileState = {
    activeApp: '',
    activeAppSinceMs: 0,
    category: '',
    sleepFocus: false,
    charging: false,
    lastEventType: '',
    lastEventAtMs: 0,
    recentEvents: [],
  };

  // X / 抖音最近动态状态槽
  let socialState = {
    xLastPollAtMs: 0,
    xLastPostId: '',
    xLastSource: '',
    xLastError: '',
    xNextScheduledPollAtMs: 0,
    xLastOnDemandAtMs: 0,
    xLastOnDemandReason: '',
    xRecentPosts: [],
    douyinLastPollAtMs: 0,
    douyinLastError: '',
  };

  const pcWatcher = createPcActivityWatcher({
    ROOT,
    CODE_ROOT,
    getConfig: () => normalizePerceptionConfig(getConfig()).pc,
    getCircadianStatus,
    onUsageDelta,
    onCircadianActivity,
    onForegroundChanged: (pcSnap, { heartbeat }) => {
      // 同步前景给可选 Live2D 桌宠，消除双 win-watch.exe 重复进程
      const petMgr = getPetManager?.();
      if (petMgr?.isOnline?.()) {
        try {
          petMgr.broadcast?.('pet_foreground_sync', {
            process: pcSnap.process,
            title: pcSnap.title,
            fullscreen: pcSnap.fullscreen,
            idleSec: pcSnap.idleSec,
            isLocked: pcSnap.isLocked,
            blocked: pcSnap.privacyBlocked,
            heartbeat: Boolean(heartbeat),
            ts: pcSnap.updatedAt,
          });
        } catch {}
      }
      const petSw = getPetScreenWatch?.();
      if (petSw?.reportForeground && !pcSnap.privacyBlocked) {
        try {
          petSw.reportForeground({
            process: pcSnap.process,
            title: pcSnap.title,
            fullscreen: pcSnap.fullscreen,
            idleSec: pcSnap.idleSec,
            isLocked: pcSnap.isLocked,
            heartbeat: Boolean(heartbeat),
            fromPerceptionHub: true,
          }, pcSnap.updatedAt);
        } catch {}
      }
      emitHubEvent('fg_changed', pcSnap);
    },
    now,
    log,
  });

  function emitHubEvent(type, payload) {
    for (const fn of listeners) {
      try { fn({ type, payload, ts: now() }); } catch {}
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // ── 仲裁锁 2：EventDedupeRing ──
  function tryClaimEventDedupe(eventKey, ttlMs = 10 * 60_000, nowMs = now()) {
    const key = String(eventKey || '').trim();
    if (!key) return true;
    for (const [k, exp] of dedupeMap.entries()) {
      if (exp <= nowMs) dedupeMap.delete(k);
    }
    const existingExp = dedupeMap.get(key);
    if (existingExp && existingExp > nowMs) return false;
    dedupeMap.set(key, nowMs + Math.max(5000, Number(ttlMs) || 600_000));
    if (dedupeMap.size > DEDUPE_RING_MAX) {
      const oldest = dedupeMap.keys().next().value;
      if (oldest) dedupeMap.delete(oldest);
    }
    return true;
  }

  // ── 仲裁锁 3：情绪关怀 8 分钟桌宠自动吐槽保护锁 ──
  function activateEmotionalGuard(durationMs = EMOTIONAL_GUARD_DEFAULT_MS, reason = 'emotional_checkin', nowMs = now()) {
    const dur = Math.max(60_000, Math.min(30 * 60_000, Number(durationMs) || EMOTIONAL_GUARD_DEFAULT_MS));
    emotionalCheckinGuardUntilMs = Math.max(emotionalCheckinGuardUntilMs, nowMs + dur);
    emotionalGuardReason = String(reason || 'emotional_checkin').slice(0, 48);
    log?.(`[perception-hub] 已激活 ${Math.round(dur / 60_000)}m 情绪氛围保护锁 (${emotionalGuardReason})，桌宠 auto 吐槽静默退让`);
    return { untilMs: emotionalCheckinGuardUntilMs, reason: emotionalGuardReason };
  }

  function isPetAutoCommentMuted(nowMs = now()) {
    return emotionalCheckinGuardUntilMs > nowMs;
  }

  // ── 跨钩子统一防双发静默窗（expectationWatch 与 sceneSocialHooks #11/#12/#13 共享） ──
  function recordCrossHookFired({ source = '', kind = '', cooldownMs = CROSS_HOOK_COOLDOWN_DEFAULT_MS, nowMs = now() } = {}) {
    const dur = Math.max(60_000, Math.min(60 * 60_000, Number(cooldownMs) || CROSS_HOOK_COOLDOWN_DEFAULT_MS));
    crossHookCooldownUntilMs = Math.max(crossHookCooldownUntilMs, nowMs + dur);
    lastCrossHookSource = String(source || '').slice(0, 32);
    lastCrossHookKind = String(kind || '').slice(0, 48);
    return { untilMs: crossHookCooldownUntilMs, source: lastCrossHookSource, kind: lastCrossHookKind };
  }

  function getCrossHookCooldownStatus(nowMs = now()) {
    const remainingSec = Math.max(0, Math.ceil((crossHookCooldownUntilMs - nowMs) / 1000));
    return {
      cooling: remainingSec > 0,
      remainingSec,
      untilMs: crossHookCooldownUntilMs,
      lastSource: lastCrossHookSource,
      lastKind: lastCrossHookKind,
    };
  }

  // ── 统一前景快照（彻底脱离 Live2D 依赖，严禁与 petScreenWatch 双向递归） ──
  let readingFgFromPet = false;
  function getForegroundSnapshot(nowMs = now(), { allowPetFallback = true } = {}) {
    const pcSnap = pcWatcher.getSnapshot(nowMs);
    if (pcSnap.enabled && (pcSnap.running || pcSnap.updatedAt > 0)) {
      return {
        online: pcSnap.online,
        source: 'perception_hub',
        process: pcSnap.process,
        title: pcSnap.title,
        appLabel: pcSnap.appLabel,
        category: pcSnap.category,
        fullscreen: pcSnap.fullscreen,
        idleSec: pcSnap.idleSec,
        isLocked: pcSnap.isLocked,
        privacyBlocked: pcSnap.privacyBlocked,
        matchedRule: pcSnap.matchedRule,
        startedAt: pcSnap.startedAt,
        windowStableSince: pcSnap.windowStableSince,
        updatedAt: pcSnap.updatedAt,
        behaviorSignals: pcSnap.behaviorSignals,
      };
    }
    // 降级兼容：若用户未开全局电脑感知但开了桌宠，则单向读取桌宠本地前景（skipHub=true 物理阻断双向回环）
    if (allowPetFallback && !readingFgFromPet) {
      readingFgFromPet = true;
      try {
        const petSw = getPetScreenWatch?.();
        const petFg = petSw?.getForegroundStateForExpectation?.(nowMs, { skipHub: true }) || null;
        if (petFg && petFg.online) {
          const bl = evaluatePrivacyBlacklist(petFg, normalizePerceptionConfig(getConfig()).pc);
          if (bl.blocked) {
            return {
              online: true,
              source: 'pet_fallback',
              process: '',
              title: '',
              appLabel: '',
              category: 'private_masked',
              fullscreen: false,
              idleSec: petFg.idleSec || 0,
              isLocked: Boolean(petFg.isLocked),
              privacyBlocked: true,
              matchedRule: bl.matchedRule,
              startedAt: 0,
              windowStableSince: 0,
              updatedAt: petFg.updatedAt || nowMs,
              behaviorSignals: [],
            };
          }
          return { ...petFg, source: 'pet_fallback', privacyBlocked: false, matchedRule: '', behaviorSignals: [] };
        }
      } finally {
        readingFgFromPet = false;
      }
    }
    return {
      online: false,
      source: 'none',
      process: '',
      title: '',
      appLabel: '',
      category: 'other',
      fullscreen: false,
      idleSec: 0,
      isLocked: false,
      privacyBlocked: false,
      matchedRule: '',
      startedAt: 0,
      windowStableSince: 0,
      updatedAt: 0,
      behaviorSignals: [],
    };
  }

  // ── 统一截屏降级链：黑名单拦截 -> 桌宠在线复帧 -> 桌宠离线原生 Win32 截屏 ──
  async function captureDesktopFrame(timeoutMs = 2600, opts = {}) {
    const fg = getForegroundSnapshot(now());
    if (fg.privacyBlocked) {
      return null;
    }
    const petMgr = getPetManager?.();
    const petSw = getPetScreenWatch?.();
    if (petMgr?.isOnline?.() && typeof petSw?.captureFreshFrameForInput === 'function') {
      const petFrame = await petSw.captureFreshFrameForInput(timeoutMs, opts);
      if (petFrame?.filePath) return petFrame;
    }
    const nativeRes = await pcWatcher.captureNativeFrame({
      maxWidth: opts?.maxWidth || 1280,
      quality: opts?.quality || 80,
      timeoutMs,
    });
    if (nativeRes?.ok && nativeRes.filePath) {
      return {
        filePath: nativeRes.filePath,
        ts: nativeRes.ts,
        appLabel: fg.appLabel,
        isCollage: false,
        frameCount: 1,
        blackFrame: Boolean(nativeRes.blackFrame),
        source: 'native_win_watch',
      };
    }
    return null;
  }

  // ── 手机状态槽更新（由 mobile-webhook.js 调用） ──
  function ingestMobileStateUpdate(update = {}, nowMs = now()) {
    const type = String(update.eventType || '').trim();
    mobileState.lastEventType = type;
    mobileState.lastEventAtMs = nowMs;
    if (type === 'app_open') {
      const nextApp = String(update.appName || '').slice(0, 48);
      const sameApp = nextApp && mobileState.activeApp && nextApp.toLowerCase() === mobileState.activeApp.toLowerCase() && mobileState.activeAppSinceMs > 0;
      mobileState.activeApp = nextApp;
      mobileState.activeAppSinceMs = sameApp ? mobileState.activeAppSinceMs : nowMs;
      mobileState.category = String(update.category || 'other').slice(0, 24);
    } else if (type === 'app_close') {
      if (!update.appName || mobileState.activeApp.toLowerCase() === String(update.appName).toLowerCase()) {
        mobileState.activeApp = '';
        mobileState.activeAppSinceMs = 0;
        mobileState.category = '';
      }
    } else if (type === 'focus_sleep_on') {
      mobileState.sleepFocus = true;
    } else if (type === 'focus_sleep_off') {
      mobileState.sleepFocus = false;
    } else if (type === 'charge_start') {
      mobileState.charging = true;
    } else if (type === 'charge_stop') {
      mobileState.charging = false;
    }
    mobileState.recentEvents.unshift({
      type,
      appName: String(update.appName || '').slice(0, 48),
      category: String(update.category || '').slice(0, 24),
      ts: nowMs,
    });
    if (mobileState.recentEvents.length > 20) mobileState.recentEvents.length = 20;

    emitHubEvent('mobile_event', { ...mobileState, update });
    try { onCrossChannelEvent({ source: 'mobile_webhook', ...update, nowMs }); } catch {}
    return { ...mobileState };
  }

  function updateSocialStatus(patch = {}) {
    socialState = { ...socialState, ...patch };
  }

  /**
   * B 级柔化生活背景（供 Zone D 瞬态直觉引用，绝不含任何精确分钟数/切窗次数监控流水账！）
   */
  function getSoftLiveContextForPrompt(nowMs = now()) {
    const parts = [];
    const fg = getForegroundSnapshot(nowMs);
    if (fg.online && !fg.privacyBlocked && !fg.isLocked && fg.idleSec < 180) {
      const sigs = Array.isArray(fg.behaviorSignals) ? fg.behaviorSignals : [];
      if (sigs.some((s) => s.kind === 'deep_grind')) {
        parts.push('对方刚才一直在电脑前埋头忙正事，可能有点累了');
      } else if (sigs.some((s) => s.kind === 'restless_switching')) {
        parts.push('感觉对方刚刚有点心神不宁、来回切东西看');
      } else if (sigs.some((s) => s.kind === 'late_night_active')) {
        parts.push('都这么晚了对方好像还在电脑前没去睡');
      } else if (fg.category === 'game') {
        parts.push('对方手头像是在打游戏放松');
      } else if (fg.category === 'code' || fg.category === 'work') {
        parts.push('对方好像正在电脑前忙工作或写东西');
      }
    }
    if (mobileState.lastEventAtMs > 0 && (nowMs - mobileState.lastEventAtMs) <= 25 * 60_000) {
      if (mobileState.sleepFocus) {
        parts.push('手机那边好像开了睡眠专注准备歇着');
      } else if (mobileState.activeApp && (mobileState.category === 'video' || mobileState.category === 'game')) {
        parts.push('刚刚好像在刷手机放松');
      }
    }
    return parts.slice(0, 2).join('；');
  }

  /**
   * 多路信号跨维度交叉共鸣评估（驱动第 12 号钩子 cross_signal_mood）：
   * 拆分为 5 个独立维度桶（pc_behavior / mobile_state / music_mood / chat_realtime / social_posts），
   * 必须跨 >=2 个不同维度桶共振才触发，彻底杜绝正常写代码单一维度误报。
   */
  function evaluateCrossSignalMood(nowMs = now()) {
    const fg = getForegroundSnapshot(nowMs);
    const sigs = Array.isArray(fg.behaviorSignals) ? fg.behaviorSignals : [];
    const buckets = new Set();
    const factors = [];

    // 维度 1：本机电脑行为态（已对开发办公切窗降噪）
    const pcParts = [];
    if (sigs.some((s) => s.kind === 'late_night_active')) pcParts.push('过了平时入睡点仍在电脑前活跃');
    if (sigs.some((s) => s.kind === 'restless_switching')) pcParts.push('高频跨娱乐切窗显得有点心神不宁');
    if (sigs.some((s) => s.kind === 'deep_grind')) pcParts.push('持续埋头工作很久');
    if (pcParts.length > 0) {
      buckets.add('pc_behavior');
      factors.push(pcParts[0]);
    }

    // 维度 2：网易云音乐情绪曲目
    const ncm = (() => { try { return getNcmTogether?.()?.getStatus?.() || null; } catch { return null; } })();
    if (ncm?.currentTrack?.name) {
      const tName = String(ncm.currentTrack.name || '');
      if (/(?:夜|雨|孤单|眼泪|难过|晚安|失眠|痛|伤|sad|alone|lonely|night)/i.test(tName)) {
        buckets.add('music_mood');
        factors.push(`网易云在放偏情绪向的歌《${tName.slice(0, 18)}》`);
      }
    }

    // 维度 3：iPhone 实时状态
    if (mobileState.lastEventAtMs > 0 && (nowMs - mobileState.lastEventAtMs) <= 20 * 60_000 && mobileState.category === 'video') {
      buckets.add('mobile_state');
      factors.push('手机也在断断续续刷短视频');
    }

    // 维度 4：私聊实时情绪突变 / 骤冷 / 称呼消失 / L2 微表情
    const weMgr = worldEndProvider?.() || null;
    try {
      const chatShift = weMgr?.getRecentMoodShiftRecord?.(45 * 60_000, nowMs) || null;
      if (chatShift && chatShift.polarity === 'negative' && chatShift.reasons?.length) {
        buckets.add('chat_realtime');
        factors.push(`刚才私聊流露出${chatShift.reasons[0]}`);
      } else {
        const vitals = weMgr?._internals?.statsEngine?.getVitalSignsSnapshot?.({ nowMs }) || null;
        if (vitals?.fastSnapshot?.acuteState === 'ACUTE_TERSE_DROP') {
          buckets.add('chat_realtime');
          factors.push('刚才聊天回复明显比平时骤冷');
        } else if (vitals?.fastSnapshot?.absenceAlert) {
          buckets.add('chat_realtime');
          factors.push('平时习惯的亲昵称呼突然消失了');
        }
      }
    } catch {}

    // 维度 5：近 6h 社交动态（X 情绪推文 / 抖音 24h 情绪点赞）
    try {
      const xConn = xConnectorProvider?.() || null;
      const matchDec = weMgr?.matchEmotionDecoders || weMgr?._internals?.statsEngine?.matchEmotionDecoders || null;
      const recentX = typeof xConn?.getRecentCachedPosts === 'function'
        ? xConn.getRecentCachedPosts({ limit: 3, maxAgeHours: 6, nowMs })
        : [];
      const negX = recentX.find((tw) => classifyBriefTweetMood(tw, matchDec).polarity === 'negative');
      if (negX) {
        buckets.add('social_posts');
        factors.push('近几小时在 X 发了透着低落或疲惫的动态');
      } else {
        const dyConn = douyinConnectorProvider?.() || null;
        const dyLikes = typeof dyConn?.getRecentSameDayLikes === 'function' ? dyConn.getRecentSameDayLikes(nowMs) : [];
        const emoDy = dyLikes.filter((x) => /(?:难过|失眠|孤独|疲惫|emo|崩溃|委屈|深夜|眼泪|太累)/i.test(String(x?.title || '')));
        if (emoDy.length >= 2) {
          buckets.add('social_posts');
          factors.push('今天刷抖音连着点过几条偏低落的视频');
        }
      }
    } catch {}

    const distinctBuckets = Array.from(buckets);
    return {
      triggered: distinctBuckets.length >= 2,
      factorCount: distinctBuckets.length,
      buckets: distinctBuckets,
      factors,
      softSummary: distinctBuckets.length >= 2 ? `隐约感觉对方此刻状态有点疲惫或心神不宁（${factors.slice(0, 3).join('、')}）` : '',
    };
  }

  function buildLiveWorldBrief(opts = {}) {
    return buildLiveWorldBriefImpl({
      perceptionHub: api,
      xConnector: xConnectorProvider?.() || null,
      xWatchAndReader: xWatchProvider?.() || null,
      douyinConnector: douyinConnectorProvider?.() || null,
      ncmTogether: getNcmTogether?.() || null,
      worldEndManager: worldEndProvider?.() || null,
      nowMs: opts.nowMs ?? now(),
      mode: opts.mode || 'ambient',
      maxTweets: opts.maxTweets ?? 3,
      maxTweetAgeHours: opts.maxTweetAgeHours ?? 72,
    });
  }

  function getRecentXTweets(opts = {}) {
    const xConn = xConnectorProvider?.() || null;
    if (typeof xConn?.getRecentCachedPosts === 'function') {
      return xConn.getRecentCachedPosts({ nowMs: now(), ...opts });
    }
    return Array.isArray(socialState.xRecentPosts) ? socialState.xRecentPosts.slice(0, opts.limit || 5) : [];
  }

  async function requestXOnDemandPoll(opts = {}) {
    const xConn = xConnectorProvider?.() || null;
    if (typeof xConn?.requestOnDemandPoll !== 'function') {
      return { ok: false, polled: false, reason: 'x_connector_unavailable', posts: [] };
    }
    return xConn.requestOnDemandPoll({ nowMs: now(), ...opts });
  }

  function getSnapshot(nowMs = now()) {
    const cfg = normalizePerceptionConfig(getConfig());
    const pcSnap = pcWatcher.getSnapshot(nowMs);
    const mobileFresh = Boolean(mobileState.lastEventAtMs > 0 && (nowMs - mobileState.lastEventAtMs) <= 30 * 60_000);
    const xConn = xConnectorProvider?.() || null;
    const xSched = typeof xConn?.getScheduleStatus === 'function' ? xConn.getScheduleStatus(nowMs) : null;
    const xRecentPosts = typeof xConn?.getRecentCachedPosts === 'function'
      ? xConn.getRecentCachedPosts({ limit: 5, maxAgeHours: 72, nowMs })
      : (Array.isArray(socialState.xRecentPosts) ? socialState.xRecentPosts : []);
    const crossHookCd = getCrossHookCooldownStatus(nowMs);
    return {
      ok: true,
      pc: pcSnap,
      mobile: {
        enabled: cfg.mobile.enabled,
        hasToken: Boolean(cfg.mobile.token),
        online: Boolean(cfg.mobile.enabled && mobileFresh),
        activeApp: mobileState.activeApp,
        activeAppSinceMs: mobileState.activeAppSinceMs,
        category: mobileState.category,
        sleepFocus: mobileState.sleepFocus,
        charging: mobileState.charging,
        lastEventType: mobileState.lastEventType,
        lastEventAtMs: mobileState.lastEventAtMs,
        recentEvents: mobileState.recentEvents.slice(0, 8),
      },
      socialWatch: {
        ...cfg.socialWatch,
        ...socialState,
        xLastPollAtMs: xSched?.lastPollAtMs || socialState.xLastPollAtMs || 0,
        xNextScheduledPollAtMs: xSched?.nextScheduledPollAtMs || socialState.xNextScheduledPollAtMs || 0,
        xLastOnDemandAtMs: xSched?.lastOnDemandAtMs || socialState.xLastOnDemandAtMs || 0,
        xLastOnDemandReason: xSched?.lastOnDemandReason || socialState.xLastOnDemandReason || '',
        xOnDemandCooldownRemainingSec: xSched?.onDemandCooldownRemainingSec ?? 0,
        xRecentPosts,
      },
      arbitration: {
        singleForegroundSource: pcSnap.running ? 'win-watch-hub' : (getPetManager?.()?.isOnline?.() ? 'pet-fallback' : 'idle'),
        emotionalGuardActive: isPetAutoCommentMuted(nowMs),
        emotionalGuardUntilMs: emotionalCheckinGuardUntilMs,
        emotionalGuardRemainingSec: Math.max(0, Math.round((emotionalCheckinGuardUntilMs - nowMs) / 1000)),
        emotionalGuardReason,
        crossHookCooling: crossHookCd.cooling,
        crossHookRemainingSec: crossHookCd.remainingSec,
        lastCrossHookSource: crossHookCd.lastSource,
        lastCrossHookKind: crossHookCd.lastKind,
        dedupeRingSize: dedupeMap.size,
      },
      crossSignals: evaluateCrossSignalMood(nowMs),
    };
  }

  function syncPcWatcherAndPet() {
    const res = pcWatcher.syncWithConfig();
    if (res?.running) {
      // 热切换防双哨兵：若用户先开了桌宠、后在控制台开启全局电脑感知，通知在线桌宠立刻关掉冗余本地 win-watch.exe
      try { getPetManager?.()?.sendCommand?.({ action: 'stop_local_win_watch' }); } catch {}
    }
    return res;
  }

  const api = {
    pcWatcher,
    start: () => syncPcWatcherAndPet(),
    stop: () => pcWatcher.stop(),
    syncConfig: () => syncPcWatcherAndPet(),
    subscribe,
    getForegroundSnapshot,
    captureDesktopFrame,
    ingestMobileStateUpdate,
    updateSocialStatus,
    getSoftLiveContextForPrompt,
    evaluateCrossSignalMood,
    tryClaimEventDedupe,
    activateEmotionalGuard,
    isPetAutoCommentMuted,
    recordCrossHookFired,
    getCrossHookCooldownStatus,
    canRouteSourceToSceneWatch,
    evaluatePrivacyBlacklist: (fgInfo) => evaluatePrivacyBlacklist(fgInfo, normalizePerceptionConfig(getConfig()).pc),
    buildLiveWorldBrief,
    getRecentXTweets,
    requestXOnDemandPoll,
    setXConnectorProvider: (fn) => { if (typeof fn === 'function') xConnectorProvider = fn; },
    setXWatchProvider: (fn) => { if (typeof fn === 'function') xWatchProvider = fn; },
    setDouyinConnectorProvider: (fn) => { if (typeof fn === 'function') douyinConnectorProvider = fn; },
    setWorldEndProvider: (fn) => { if (typeof fn === 'function') worldEndProvider = fn; },
    setAutonomyProvider: (fn) => { if (typeof fn === 'function') autonomyProvider = fn; },
    getAutonomy: () => autonomyProvider?.() || null,
    getSnapshot,
  };
  return api;
}
