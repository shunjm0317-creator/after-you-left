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

export const EMOTIONAL_GUARD_DEFAULT_MS = 8 * 60_000;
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
    xPollIntervalMin: 20,
    xCardAttach: true,
    xMoodThreshold: 0.65,
    xCooldownMin: 90,
    xDailyCap: 3,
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
      xPollIntervalMin: Math.round(clamp(srcSoc.xPollIntervalMin ?? baseSoc.xPollIntervalMin, 10, 180, 20)),
      xCardAttach: srcSoc.xCardAttach !== undefined ? srcSoc.xCardAttach !== false : baseSoc.xCardAttach !== false,
      xMoodThreshold: Math.round(clamp(srcSoc.xMoodThreshold ?? baseSoc.xMoodThreshold, 0.3, 0.95, 0.65) * 100) / 100,
      xCooldownMin: Math.round(clamp(srcSoc.xCooldownMin ?? baseSoc.xCooldownMin, 15, 480, 90)),
      xDailyCap: Math.round(clamp(srcSoc.xDailyCap ?? baseSoc.xDailyCap, 0, 10, 3)),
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
  // 四道仲裁锁状态
  const dedupeMap = new Map(); // eventKey -> expiresAtMs
  let emotionalCheckinGuardUntilMs = 0;
  let emotionalGuardReason = '';
  const listeners = new Set();

  // 手机实时状态槽 (mobile_slot)
  let mobileState = {
    activeApp: '',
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
      mobileState.activeApp = String(update.appName || '').slice(0, 48);
      mobileState.category = String(update.category || 'other').slice(0, 24);
    } else if (type === 'app_close') {
      if (!update.appName || mobileState.activeApp === update.appName) {
        mobileState.activeApp = '';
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
   * 多路 B 级弱信号交叉共鸣评估（驱动第 12 号钩子 cross_signal_mood）
   */
  function evaluateCrossSignalMood(nowMs = now()) {
    const fg = getForegroundSnapshot(nowMs);
    const sigs = Array.isArray(fg.behaviorSignals) ? fg.behaviorSignals : [];
    const factors = [];

    if (sigs.some((s) => s.kind === 'late_night_active')) factors.push('过了平时入睡点仍在活跃');
    if (sigs.some((s) => s.kind === 'restless_switching')) factors.push('高频切窗显得有点心神不宁');
    if (sigs.some((s) => s.kind === 'deep_grind')) factors.push('持续埋头工作很久');

    const ncm = (() => { try { return getNcmTogether?.()?.getStatus?.() || null; } catch { return null; } })();
    if (ncm?.currentTrack?.name) {
      const tName = String(ncm.currentTrack.name || '');
      if (/(?:夜|雨|孤单|眼泪|难过|晚安|失眠|痛|伤|sad|alone|lonely|night)/i.test(tName)) {
        factors.push(`网易云在放偏情绪向的歌《${tName.slice(0, 18)}》`);
      }
    }

    if (mobileState.lastEventAtMs > 0 && (nowMs - mobileState.lastEventAtMs) <= 20 * 60_000 && mobileState.category === 'video') {
      factors.push('手机也在断断续续刷短视频');
    }

    return {
      triggered: factors.length >= 2,
      factorCount: factors.length,
      factors,
      softSummary: factors.length >= 2 ? `隐约感觉对方此刻状态有点疲惫或心神不宁（${factors.join('、')}）` : '',
    };
  }

  function getSnapshot(nowMs = now()) {
    const cfg = normalizePerceptionConfig(getConfig());
    const pcSnap = pcWatcher.getSnapshot(nowMs);
    const mobileFresh = Boolean(mobileState.lastEventAtMs > 0 && (nowMs - mobileState.lastEventAtMs) <= 30 * 60_000);
    return {
      ok: true,
      pc: pcSnap,
      mobile: {
        enabled: cfg.mobile.enabled,
        hasToken: Boolean(cfg.mobile.token),
        online: Boolean(cfg.mobile.enabled && mobileFresh),
        activeApp: mobileState.activeApp,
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
      },
      arbitration: {
        singleForegroundSource: pcSnap.running ? 'win-watch-hub' : (getPetManager?.()?.isOnline?.() ? 'pet-fallback' : 'idle'),
        emotionalGuardActive: isPetAutoCommentMuted(nowMs),
        emotionalGuardUntilMs: emotionalCheckinGuardUntilMs,
        emotionalGuardRemainingSec: Math.max(0, Math.round((emotionalCheckinGuardUntilMs - nowMs) / 1000)),
        emotionalGuardReason,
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

  return {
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
    canRouteSourceToSceneWatch,
    evaluatePrivacyBlacklist: (fgInfo) => evaluatePrivacyBlacklist(fgInfo, normalizePerceptionConfig(getConfig()).pc),
    getSnapshot,
  };
}
