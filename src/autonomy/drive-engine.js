/**
 * 自驱系统中心 v3.0 · 数学驱动与改良 Borbély 昼夜节律引擎 (src/autonomy/drive-engine.js)
 *
 * 纯函数、零副作用、O(1) 解析闭式可预测：
 * - 6 时段基准尺度 T_slot 真正掌管粘人/舒适/佛系/轻扰/休眠档位
 * - 30 天买账度倍率 m_rec (0.55~2.20) 直连有效尺度 T_eff
 * - 社交精力 Hill 调制 g_energy(E)：E<=10 强制休整，其余平滑过渡
 * - 改良 Borbély 双过程昼夜清醒度曲线 c_circ(t) (0.25~1.20) + 夜猫子模式轻降频 + 谷底 3h 临时破锁 + 起床宽限期
 * - 思绪信箱米氏饱和加速 b_thought(U) ∈ [1.0, 2.6)
 * - 移位威布尔风险率 p_fire(t) 与闭式分位预测窗 [p25, p50, p75]（全分支除零防御，永不返回 NaN）
 */
import {
  get4amBeijingDayKey,
  computeReceptivityProfile,
  normalizeReceptivityHistory,
  recordProactiveSentAttempt,
  markProactiveRepliedOnIncoming,
} from '../autonomy-v20.js';

export {
  get4amBeijingDayKey,
  computeReceptivityProfile,
  normalizeReceptivityHistory,
  recordProactiveSentAttempt,
  markProactiveRepliedOnIncoming,
};

export const VALID_V3_TIERS = Object.freeze(['high', 'medium', 'low', 'quiet', 'sleep']);
export const DEFAULT_WEIBULL_SHAPE_K = 2.2;
export const THOUGHT_HALF_LIFE_HOURS = 6;

export const DEFAULT_GOODNIGHT_KEYWORDS = Object.freeze([
  '晚安', '睡了', '睡觉了', '去睡了', '先睡了', 'good night', 'goodnight', 'gn',
]);

export const VALID_SCENE_EXPECTATION_MODES = Object.freeze(['off', 'cross_channel', 'full']);

export const DEFAULT_WORK_WINDOW_KEYWORDS = Object.freeze([
  'workbuddy', 'code', 'cursor', 'antigravity', 'idea64', 'webstorm', 'pycharm',
  'devenv', 'neovim', 'nvim', 'windowsterminal', 'powershell', 'cmd',
  'wps', 'feishu', 'lark', 'notion', 'figma', 'obsidian',
]);

export const DEFAULT_DISTRACT_WINDOW_KEYWORDS = Object.freeze([
  'douyin', '抖音', 'bilibili', '哔哩哔哩', 'b站', 'youtube', 'weibo', '微博',
  'tieba', '贴吧', 'xiaohongshu', '小红书', 'twitch', 'huya', 'douyu', '虎牙', '斗鱼',
  'iqiyi', '爱奇艺', 'youku', '优酷', 'tencentvideo', '腾讯视频',
]);

export function clampNum(v, min, max, fallback = min) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampInt(v, min, max, fallback = min) {
  return Math.round(clampNum(v, min, max, fallback));
}

export function getBeijingParts(nowMs = Date.now()) {
  const d = new Date(Number(nowMs) + 8 * 3600_000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    fractionalHour: hour + minute / 60,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    hhmmss: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`,
    full: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`,
  };
}

export function wrapHour(h) {
  return ((Number(h) % 24) + 24) % 24;
}

export function isHourInRange(hour, startHour, endHour) {
  const h = wrapHour(hour);
  const s = wrapHour(startHour);
  const eRaw = Number(endHour);
  if (eRaw === 24 && s === 0) return true;
  if (eRaw === 24) return h >= s;
  const e = wrapHour(eRaw);
  if (Math.abs(s - e) < 0.001) return false;
  if (s < e) return h >= s && h < e;
  return h >= s || h < e;
}

export function normalizeTierKey(raw, fallback = 'medium') {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'mid') return 'medium';
  if (VALID_V3_TIERS.includes(s)) return s;
  return fallback;
}

export function createDefaultAutonomyV3Config() {
  return {
    version: 3,
    enabled: true,
    paused: false,
    heartbeatSec: 60,
    nightOwlMode: false,
    nightOwlCircFloor: 0.70,
    wakeGraceMin: 25,
    tempUnlockHours: 3,
    preemptOnUserMessage: true,
    preferredPlatform: 'last_active',
    tierScalesMin: {
      high: 18,
      medium: 55,
      low: 145,
      quiet: 260,
      sleep: 0,
    },
    slots: [
      { name: '深夜时段', startHour: 0, endHour: 4, tier: 'sleep' },
      { name: '清晨时段', startHour: 4, endHour: 8, tier: 'sleep' },
      { name: '上午时段', startHour: 8, endHour: 12, tier: 'medium' },
      { name: '午后时段', startHour: 12, endHour: 16, tier: 'high' },
      { name: '傍晚时段', startHour: 16, endHour: 20, tier: 'medium' },
      { name: '晚间时段', startHour: 20, endHour: 24, tier: 'high' },
    ],
    receptivity: {
      autoMode: true,
      manualMultiplier: 1.0,
    },
    backoff: {
      u0: { refractoryMin: 8, alpha: 1.00 },
      u1: { refractoryMin: 35, alpha: 0.25 },
      u2: { refractoryMin: 180, alpha: 0.05 },
      maxUnansweredPause: 3,
    },
    lanes: {
      private: {
        enabled: true,
        dailyCap: 30,
        cooldownMin: 8,
      },
      scene_expectation: {
        enabled: true,
        dailyCap: 8,
        cooldownMin: 30,
      },
      ncm_passive: {
        enabled: true,
        dailyCap: 2,
        cooldownMin: 45,
        debounceSec: 60,
        reactProb: 0.25,
        togetherBypass: true,
      },
      group: {
        enabled: false,
        dailyCap: 2,
        cooldownMin: 180,
        airGuardWindowSec: 60,
        airGuardMaxTurns: 3,
        airGuardCooldownSec: 150,
      },
      surf: {
        enabled: true,
        dailyCap: 10,
        cooldownMin: 40,
        allowGroupProactiveMeme: false,
        douyin: {
          enabled: true,
          dailyCap: 3,
          budgetPoints: 6,
          maxSkips: 8,
          maxMin: 12,
          weight: 0.9,
          window: [8, 23],
        },
        bili: {
          enabled: false,
          dailyCap: 3,
          budgetPoints: 6,
          maxSkips: 8,
          weight: 0.7,
          window: [10, 23],
        },
        x: {
          enabled: false,
          dailyCap: 3,
          maxPosts: 5,
          maxWatchPosts: 2,
          weight: 0.85,
          window: [9, 23],
          allowLike: false,
          dailyLikeCap: 6,
          allowComment: false,
          commentMode: 'draft',
          dailyCommentCap: 2,
        },
        douyinEnabled: true,
        douyinMaxMin: 12,
        douyinWeight: 0.9,
        douyinWindow: [8, 23],
        biliEnabled: false,
        biliMaxMin: 12,
        biliWeight: 0.7,
        biliWindow: [10, 23],
        xEnabled: false,
        xWeight: 0.85,
        xWindow: [9, 23],
        blockedInterestKeywords: [],
      },
    },
    judge: {
      enabled: true,
      boundaryLlmReview: true,
      dupSimilarityThreshold: 0.72,
      dupJaccardThreshold: 0.58,
      skipCooldownMin: 120,
      followupReviewHours: 48,
    },
    sleepAndAlarms: {
      sleepAlarmHours: 6,
      goodnightKeywords: [...DEFAULT_GOODNIGHT_KEYWORDS],
      sceneWatchEnabled: true,
      alarms: {
        lowRepeatMin: 20,
        midRepeatMin: 15,
        highDelayMin: 30,
        highRepeatMin: 10,
        maxNagCount: 3,
      },
    },
    sceneExpectation: {
      mode: 'full',
      notebookTtlHours: 6,
      addressedAfterOwnerTurns: 2,
      midChatWindowMin: 3,
      midChatGraceMin: 6,
      proactiveIgnoreGraceMin: 12,
      workInitialAction: 'silent_note',
      workRecheckCooldownMin: 20,
      workEscalateTotalMin: 40,
      workPromiseDurationMin: 120,
      brbDefaultMinutes: 30,
      brbOvertimeWatch: true,
      workSpotCheckEnabled: false,
      workSpotCheckDelayMin: 25,
      distractDwellMin: 5,
      watchWechatQq: true,
      attachScreenshot: true,
      awayIdleGuardMin: 3,
      videoIdleGuardMin: 15,
      groupFirstRemark: true,
      exemptSoftJudge: true,
      workKeywords: [...DEFAULT_WORK_WINDOW_KEYWORDS],
      distractKeywords: [...DEFAULT_DISTRACT_WINDOW_KEYWORDS],
    },
    ui: {
      performanceMode: false,
    },
  };
}

function normalizeWindow(raw, fallback) {
  const arr = Array.isArray(raw) ? raw : fallback;
  const s = clampInt(arr?.[0], 0, 23, fallback[0]);
  const e = clampInt(arr?.[1], 1, 24, fallback[1]);
  return [s, e];
}

function normalizeSlots(rawSlots, fallbackSlots) {
  const list = Array.isArray(rawSlots) && rawSlots.length > 0 ? rawSlots : fallbackSlots;
  return list.slice(0, 8).map((slot, idx) => {
    const fb = fallbackSlots[idx] || { name: `时段 ${idx + 1}`, startHour: (idx * 4) % 24, endHour: ((idx + 1) * 4) || 24, tier: 'medium' };
    const startHour = clampInt(slot?.startHour, 0, 23, fb.startHour);
    const endHour = clampInt(slot?.endHour, 1, 24, fb.endHour);
    return {
      name: String(slot?.name || fb.name).trim().slice(0, 20) || fb.name,
      startHour,
      endHour: endHour <= startHour && !(startHour === 0 && endHour === 24) ? fb.endHour : endHour,
      tier: normalizeTierKey(slot?.tier, fb.tier),
    };
  });
}

function deepMergeConfigBase(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMergeConfigBase(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function normalizeAutonomyV3Config(raw = {}, base = null) {
  const def = createDefaultAutonomyV3Config();
  const fb = base && typeof base === 'object' ? deepMergeConfigBase(def, base) : def;
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? deepMergeConfigBase(fb, raw) : fb;

  const pref = ['last_active', 'qq', 'wechat'].includes(String(src.preferredPlatform || ''))
    ? String(src.preferredPlatform)
    : 'last_active';

  const kwRaw = src.sleepAndAlarms?.goodnightKeywords;
  const kwList = Array.isArray(kwRaw)
    ? kwRaw.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 30)
    : (typeof kwRaw === 'string'
      ? kwRaw.split(/[,，、\n]+/).map((x) => x.trim()).filter(Boolean).slice(0, 30)
      : [...DEFAULT_GOODNIGHT_KEYWORDS]);

  const privCooldown = clampInt(src.lanes?.private?.cooldownMin, 1, 180, 8);
  const u0Refractory = clampInt(src.backoff?.u0?.refractoryMin, 1, 120, privCooldown);

  const parseKeywordList = (rawVal, fallbackArr) => {
    if (Array.isArray(rawVal)) {
      const cleaned = rawVal.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 60);
      return cleaned.length ? cleaned : [...fallbackArr];
    }
    if (typeof rawVal === 'string') {
      const cleaned = rawVal.split(/[,，、\n]+/).map((x) => x.trim()).filter(Boolean).slice(0, 60);
      return cleaned.length ? cleaned : [...fallbackArr];
    }
    return [...fallbackArr];
  };

  const rawSe = src.sceneExpectation && typeof src.sceneExpectation === 'object' ? src.sceneExpectation : {};
  const legacyWatchOff = src.sleepAndAlarms?.sceneWatchEnabled === false && raw?.sceneExpectation?.mode === undefined;
  const rawMode = String(rawSe.mode || '').trim().toLowerCase();
  const seMode = legacyWatchOff
    ? 'off'
    : (VALID_SCENE_EXPECTATION_MODES.includes(rawMode) ? rawMode : 'full');
  const workInitAct = rawSe.workInitialAction === 'wake_model' ? 'wake_model' : 'silent_note';

  return {
    version: 3,
    enabled: src.enabled !== false,
    paused: src.paused === true,
    heartbeatSec: clampInt(src.heartbeatSec, 15, 300, 60),
    nightOwlMode: src.nightOwlMode === true,
    nightOwlCircFloor: Math.round(clampNum(src.nightOwlCircFloor, 0.35, 1.0, 0.70) * 100) / 100,
    wakeGraceMin: clampInt(src.wakeGraceMin, 0, 120, 25),
    tempUnlockHours: Math.round(clampNum(src.tempUnlockHours, 0.5, 12, 3) * 10) / 10,
    preemptOnUserMessage: src.preemptOnUserMessage !== false,
    preferredPlatform: pref,
    tierScalesMin: {
      high: clampInt(src.tierScalesMin?.high, 6, 120, 18),
      medium: clampInt(src.tierScalesMin?.medium, 15, 240, 55),
      low: clampInt(src.tierScalesMin?.low, 40, 480, 145),
      quiet: clampInt(src.tierScalesMin?.quiet, 90, 720, 260),
      sleep: 0,
    },
    slots: normalizeSlots(src.slots, def.slots),
    receptivity: {
      autoMode: src.receptivity?.autoMode !== false,
      manualMultiplier: Math.round(clampNum(src.receptivity?.manualMultiplier, 0.55, 2.2, 1.0) * 100) / 100,
    },
    backoff: {
      u0: {
        refractoryMin: u0Refractory,
        alpha: Math.round(clampNum(src.backoff?.u0?.alpha, 0.01, 2.0, 1.0) * 100) / 100,
      },
      u1: {
        refractoryMin: clampInt(src.backoff?.u1?.refractoryMin, 5, 240, 35),
        alpha: Math.round(clampNum(src.backoff?.u1?.alpha, 0.01, 1.5, 0.25) * 100) / 100,
      },
      u2: {
        refractoryMin: clampInt(src.backoff?.u2?.refractoryMin, 15, 480, 180),
        alpha: Math.round(clampNum(src.backoff?.u2?.alpha, 0.005, 1.0, 0.05) * 1000) / 1000,
      },
      maxUnansweredPause: clampInt(src.backoff?.maxUnansweredPause, 1, 6, 3),
    },
    lanes: {
      private: {
        enabled: src.lanes?.private?.enabled !== false,
        dailyCap: clampInt(src.lanes?.private?.dailyCap, 0, 120, 30),
        cooldownMin: privCooldown,
      },
      scene_expectation: {
        enabled: src.lanes?.scene_expectation?.enabled !== false && seMode !== 'off',
        dailyCap: clampInt(src.lanes?.scene_expectation?.dailyCap, 0, 40, 8),
        cooldownMin: clampInt(src.lanes?.scene_expectation?.cooldownMin, 3, 240, 30),
      },
      ncm_passive: {
        enabled: src.lanes?.ncm_passive?.enabled !== false,
        dailyCap: clampInt(src.lanes?.ncm_passive?.dailyCap, 0, 20, 2),
        cooldownMin: clampInt(src.lanes?.ncm_passive?.cooldownMin, 1, 240, 45),
        debounceSec: clampInt(src.lanes?.ncm_passive?.debounceSec, 5, 300, 60),
        reactProb: Math.round(clampNum(src.lanes?.ncm_passive?.reactProb, 0, 1, 0.25) * 100) / 100,
        togetherBypass: src.lanes?.ncm_passive?.togetherBypass !== false,
      },
      group: {
        enabled: src.lanes?.group?.enabled === true,
        dailyCap: clampInt(src.lanes?.group?.dailyCap, 0, 20, 2),
        cooldownMin: clampInt(src.lanes?.group?.cooldownMin, 15, 720, 180),
        airGuardWindowSec: clampInt(src.lanes?.group?.airGuardWindowSec, 15, 300, 60),
        airGuardMaxTurns: clampInt(src.lanes?.group?.airGuardMaxTurns, 1, 10, 3),
        airGuardCooldownSec: clampInt(src.lanes?.group?.airGuardCooldownSec, 30, 600, 150),
      },
      surf: (() => {
        const rawSurf = src.lanes?.surf || {};
        const patchSurf = raw?.lanes?.surf && typeof raw.lanes.surf === 'object' ? raw.lanes.surf : {};
        const rawDy = rawSurf.douyin && typeof rawSurf.douyin === 'object' ? rawSurf.douyin : {};
        const rawBl = rawSurf.bili && typeof rawSurf.bili === 'object' ? rawSurf.bili : {};
        const rawX = rawSurf.x && typeof rawSurf.x === 'object' ? rawSurf.x : {};
        const dyEnabled = (patchSurf.douyin?.enabled === undefined && patchSurf.douyinEnabled !== undefined)
          ? patchSurf.douyinEnabled !== false
          : (rawDy.enabled !== undefined ? rawDy.enabled !== false : rawSurf.douyinEnabled !== false);
        const dyMaxMin = clampInt(rawDy.maxMin ?? rawSurf.douyinMaxMin, 1, 30, 12);
        const dyWeight = Math.round(clampNum(rawDy.weight ?? rawSurf.douyinWeight, 0.1, 3.0, 0.9) * 10) / 10;
        const dyWindow = normalizeWindow(rawDy.window ?? rawSurf.douyinWindow, [8, 23]);
        const blEnabled = (patchSurf.bili?.enabled === undefined && patchSurf.biliEnabled !== undefined)
          ? patchSurf.biliEnabled === true
          : (rawBl.enabled !== undefined ? rawBl.enabled === true : rawSurf.biliEnabled === true);
        const blMaxMin = clampInt(rawBl.maxMin ?? rawSurf.biliMaxMin, 1, 30, 12);
        const blWeight = Math.round(clampNum(rawBl.weight ?? rawSurf.biliWeight, 0.1, 3.0, 0.7) * 10) / 10;
        const blWindow = normalizeWindow(rawBl.window ?? rawSurf.biliWindow, [10, 23]);
        const xEnabled = (patchSurf.x?.enabled === undefined && patchSurf.xEnabled !== undefined)
          ? patchSurf.xEnabled === true
          : (rawX.enabled !== undefined ? rawX.enabled === true : rawSurf.xEnabled === true);
        const xWeight = Math.round(clampNum(rawX.weight ?? rawSurf.xWeight, 0.1, 3.0, 0.85) * 10) / 10;
        const xWindow = normalizeWindow(rawX.window ?? rawSurf.xWindow, [9, 23]);
        const commentMode = rawX.commentMode === 'auto' ? 'auto' : 'draft';
        return {
          enabled: rawSurf.enabled !== false,
          dailyCap: clampInt(rawSurf.dailyCap, 0, 30, 10),
          cooldownMin: clampInt(rawSurf.cooldownMin, 5, 360, 40),
          allowGroupProactiveMeme: rawSurf.allowGroupProactiveMeme === true,
          douyin: {
            enabled: dyEnabled,
            dailyCap: clampInt(rawDy.dailyCap, 0, 15, 3),
            budgetPoints: clampInt(rawDy.budgetPoints, 2, 16, 6),
            maxSkips: clampInt(rawDy.maxSkips, 3, 20, 8),
            maxMin: dyMaxMin,
            weight: dyWeight,
            window: dyWindow,
          },
          bili: {
            enabled: blEnabled,
            dailyCap: clampInt(rawBl.dailyCap, 0, 15, 3),
            budgetPoints: clampInt(rawBl.budgetPoints, 2, 16, 6),
            maxSkips: clampInt(rawBl.maxSkips, 3, 20, 8),
            weight: blWeight,
            window: blWindow,
          },
          x: {
            enabled: xEnabled,
            dailyCap: clampInt(rawX.dailyCap, 0, 15, 3),
            maxPosts: clampInt(rawX.maxPosts, 1, 10, 5),
            maxWatchPosts: clampInt(rawX.maxWatchPosts, 0, 5, 2),
            weight: xWeight,
            window: xWindow,
            allowLike: rawX.allowLike === true,
            dailyLikeCap: clampInt(rawX.dailyLikeCap, 0, 20, 6),
            allowComment: rawX.allowComment === true,
            commentMode,
            dailyCommentCap: clampInt(rawX.dailyCommentCap, 0, 10, 2),
          },
          douyinEnabled: dyEnabled,
          douyinMaxMin: dyMaxMin,
          douyinWeight: dyWeight,
          douyinWindow: dyWindow,
          biliEnabled: blEnabled,
          biliMaxMin: blMaxMin,
          biliWeight: blWeight,
          biliWindow: blWindow,
          xEnabled,
          xWeight,
          xWindow,
          blockedInterestKeywords: Array.isArray(rawSurf.blockedInterestKeywords)
            ? [...new Set(rawSurf.blockedInterestKeywords.map((x) => String(x || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 60)
            : [],
        };
      })(),
    },
    judge: {
      enabled: src.judge?.enabled !== false,
      boundaryLlmReview: src.judge?.boundaryLlmReview !== false,
      dupSimilarityThreshold: Math.round(clampNum(src.judge?.dupSimilarityThreshold, 0.4, 0.98, 0.72) * 100) / 100,
      dupJaccardThreshold: Math.round(clampNum(src.judge?.dupJaccardThreshold, 0.3, 0.95, 0.58) * 100) / 100,
      skipCooldownMin: clampInt(src.judge?.skipCooldownMin, 10, 720, 120),
      followupReviewHours: clampInt(src.judge?.followupReviewHours, 4, 96, 48),
    },
    sleepAndAlarms: {
      sleepAlarmHours: Math.round(clampNum(src.sleepAndAlarms?.sleepAlarmHours, 2, 14, 6) * 2) / 2,
      goodnightKeywords: kwList.length ? kwList : [...DEFAULT_GOODNIGHT_KEYWORDS],
      sceneWatchEnabled: seMode !== 'off',
      alarms: {
        lowRepeatMin: clampInt(src.sleepAndAlarms?.alarms?.lowRepeatMin, 5, 180, 20),
        midRepeatMin: clampInt(src.sleepAndAlarms?.alarms?.midRepeatMin, 5, 120, 15),
        highDelayMin: clampInt(src.sleepAndAlarms?.alarms?.highDelayMin, 5, 240, 30),
        highRepeatMin: clampInt(src.sleepAndAlarms?.alarms?.highRepeatMin, 3, 60, 10),
        maxNagCount: clampInt(src.sleepAndAlarms?.alarms?.maxNagCount, 1, 8, 3),
      },
    },
    sceneExpectation: {
      mode: seMode,
      notebookTtlHours: Math.round(clampNum(rawSe.notebookTtlHours, 1, 24, 6) * 2) / 2,
      addressedAfterOwnerTurns: clampInt(rawSe.addressedAfterOwnerTurns, 1, 6, 2),
      midChatWindowMin: clampInt(rawSe.midChatWindowMin, 1, 15, 3),
      midChatGraceMin: clampInt(rawSe.midChatGraceMin, 2, 60, 6),
      proactiveIgnoreGraceMin: clampInt(rawSe.proactiveIgnoreGraceMin, 3, 120, 12),
      workInitialAction: workInitAct,
      workRecheckCooldownMin: clampInt(rawSe.workRecheckCooldownMin, 5, 120, 20),
      workEscalateTotalMin: clampInt(rawSe.workEscalateTotalMin, 15, 240, 40),
      workPromiseDurationMin: clampInt(rawSe.workPromiseDurationMin, 30, 360, 120),
      brbDefaultMinutes: clampInt(rawSe.brbDefaultMinutes, 10, 180, 30),
      brbOvertimeWatch: rawSe.brbOvertimeWatch !== false,
      workSpotCheckEnabled: rawSe.workSpotCheckEnabled === true,
      workSpotCheckDelayMin: clampInt(rawSe.workSpotCheckDelayMin, 10, 90, 25),
      distractDwellMin: clampInt(rawSe.distractDwellMin, 1, 30, 5),
      watchWechatQq: rawSe.watchWechatQq !== false,
      attachScreenshot: rawSe.attachScreenshot !== false,
      awayIdleGuardMin: clampInt(rawSe.awayIdleGuardMin, 0, 30, 3),
      videoIdleGuardMin: clampInt(rawSe.videoIdleGuardMin, 5, 60, 15),
      groupFirstRemark: rawSe.groupFirstRemark !== false,
      exemptSoftJudge: rawSe.exemptSoftJudge !== false,
      workKeywords: parseKeywordList(rawSe.workKeywords, DEFAULT_WORK_WINDOW_KEYWORDS),
      distractKeywords: parseKeywordList(rawSe.distractKeywords, DEFAULT_DISTRACT_WINDOW_KEYWORDS),
    },
    ui: {
      performanceMode: src.ui?.performanceMode === true,
    },
  };
}

export function resolveCurrentSlot(cfg, nowMs = Date.now()) {
  const slots = Array.isArray(cfg?.slots) && cfg.slots.length ? cfg.slots : createDefaultAutonomyV3Config().slots;
  const bj = getBeijingParts(nowMs);
  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i];
    if (isHourInRange(bj.hour, s.startHour, s.endHour)) {
      return { slotIndex: i, slot: s, tierKey: normalizeTierKey(s.tier, 'medium') };
    }
  }
  return { slotIndex: 0, slot: slots[0], tierKey: normalizeTierKey(slots[0]?.tier, 'medium') };
}

export function getTierScaleMin(cfg, tierKey) {
  const k = normalizeTierKey(tierKey, 'medium');
  if (k === 'sleep') return 0;
  return clampNum(cfg?.tierScalesMin?.[k], 5, 720, 55);
}

/**
 * 1) Hill 社交精力调制因子 g_energy(E)：
 * E <= 10 返回 0（硬休整），其余按 E^2.2 / (E^2.2 + 20^2.2) 平滑调制。
 */
export function computeEnergyFactor(energyPct) {
  const E = clampNum(energyPct, 0, 100, 88);
  if (E <= 10) return 0;
  const num = Math.pow(E, 2.2);
  const den = num + Math.pow(20, 2.2);
  if (!(den > 0)) return 0;
  return Math.round((num / den) * 10000) / 10000;
}

function circularSignedHourDiff(h, target) {
  let d = wrapHour(h) - wrapHour(target);
  if (d > 12) d -= 24;
  if (d < -12) d += 24;
  return d;
}

function blendCircularHour(defaultH, learnedH, weight01) {
  const w = clampNum(weight01, 0, 1, 0);
  return wrapHour(defaultH + circularSignedHourDiff(learnedH, defaultH) * w);
}

/**
 * 相位平移改良 Borbély-Åkerstedt 清醒度核心计算：
 * - 锚定主人真实睡眠窗 [sleepStart, sleepEnd]：
 *   WMZ 清醒维持峰 = sleepStart - 2.5h；醒后轻倦谷 = sleepEnd + 6.5h；
 * - 按 circadian.confidence 在默认生物钟 (19.5 / 14.5) 与实测相位间圆周平滑融合，
 *   彻底解决昼夜颠倒作息下“刚醒 1.5h 被硬套 14:30 午后倦意、凌晨高峰被错判低谷”的 Bug。
 */
export function resolvePhaseShiftedMarkers({ sleepStart = 1.5, sleepEnd = 9.0, confidence = 0 } = {}) {
  const conf = clampNum(confidence, 0, 1, 0);
  const learnedWmz = wrapHour(Number(sleepStart) - 2.5);
  const learnedDip = wrapHour(Number(sleepEnd) + 6.5);
  const learnedCbtMin = wrapHour(Number(sleepEnd) - 2.0);
  return {
    wmzHour: Math.round(blendCircularHour(19.5, learnedWmz, conf) * 100) / 100,
    dipHour: Math.round(blendCircularHour(14.5, learnedDip, conf) * 100) / 100,
    cbtMinHour: Math.round(blendCircularHour(5.0, learnedCbtMin, conf) * 100) / 100,
    confidence: conf,
  };
}

function calcRawBorbelyClarity(bjHour, wakeHour, inSleepValley, phaseOpts = null) {
  if (inSleepValley) return { clarity: 0.0, processS: 0.2, processC: 0.3 };
  const awakeH = ((wrapHour(bjHour) - wrapHour(wakeHour)) + 24) % 24;
  // Process S: 18.2h 饱和攀升睡眠压力，醒后早期压力低清醒高，临睡前积累倦意
  const processS = 1 - Math.exp(-Math.min(20, awakeH) / 18.2);
  // Process C: 相位平移 24h 节律余弦（随真实睡眠窗平滑锚定 WMZ 峰与醒后 6.5h 轻倦谷）
  const markers = resolvePhaseShiftedMarkers(phaseOpts || {});
  const peakOffset = circularSignedHourDiff(bjHour, markers.wmzHour);
  const processC = 0.5 + 0.36 * Math.cos((2 * Math.PI * peakOffset) / 24);
  const dipOffset = circularSignedHourDiff(bjHour, markers.dipHour);
  const postLunchDip = 0.14 * Math.exp(-Math.pow(dipOffset / 1.5, 2));
  const raw = 0.72 + 0.55 * processC - 0.34 * processS - postLunchDip;
  return {
    clarity: clampNum(raw, 0.25, 1.20, 0.75),
    processS: Math.round(clampNum(processS, 0, 1, 0.3) * 1000) / 1000,
    processC: Math.round(clampNum(processC, 0, 1, 0.5) * 1000) / 1000,
    markers,
  };
}

/**
 * 2) 改良 Borbély 双过程昼夜清醒度曲线 c_circ(t)
 *    - 开夜猫子模式时睡眠谷底不硬截断，仅轻降频（保底 nightOwlCircFloor，默认 0.70）
 *    - 未开夜猫子但用户在谷底发过消息（temp_unlock_until_ms > nowMs）时临时破锁 3 小时（保底 0.65）
 */
export function computeBorbelyCircadian({
  nowMs = Date.now(),
  circadianStatus = null,
  cfg = createDefaultAutonomyV3Config(),
  driveState = null,
} = {}) {
  const bj = getBeijingParts(nowMs);
  const sleepStart = clampNum(circadianStatus?.learnedSleepStartHour, 0, 23.99, 1.5);
  const sleepEnd = clampNum(circadianStatus?.learnedSleepEndHour, 0, 23.99, 9.0);
  const circadianConf = clampNum(circadianStatus?.learnedConfidence, 0, 1, 0);
  const phaseOpts = { sleepStart, sleepEnd, confidence: circadianConf };
  const phaseMarkers = resolvePhaseShiftedMarkers(phaseOpts);
  const hasExplicitWake = Number(circadianStatus?.effectiveWakeAtMs) > 0;
  const wakeMs = hasExplicitWake
    ? Number(circadianStatus.effectiveWakeAtMs)
    : (Number(driveState?.last_woke_up_at_ms) || 0);
  const wakeHour = wakeMs > 0 ? getBeijingParts(wakeMs).fractionalHour : sleepEnd;

  const inRawValley = isHourInRange(bj.fractionalHour, sleepStart, sleepEnd);
  const tempUnlockUntil = Number(driveState?.temp_unlock_until_ms) || 0;
  const tempUnlocked = inRawValley && tempUnlockUntil > nowMs;
  const nightOwl = cfg?.nightOwlMode === true;
  const nightFloor = clampNum(cfg?.nightOwlCircFloor, 0.35, 1.0, 0.70);

  const wakeGraceMin = clampInt(cfg?.wakeGraceMin, 0, 120, 25);
  const elapsedSinceWakeMin = wakeMs > 0 ? Math.max(0, (nowMs - wakeMs) / 60_000) : Infinity;
  const inWakeGrace = wakeGraceMin > 0 && wakeMs > 0 && elapsedSinceWakeMin >= 0 && elapsedSinceWakeMin < wakeGraceMin;
  const wakeGraceRemainMin = inWakeGrace ? Math.max(1, Math.ceil(wakeGraceMin - elapsedSinceWakeMin)) : 0;

  let factor = 0;
  let processS = 0.2;
  let processC = 0.3;
  let blockedBySleepValley = false;

  if (inRawValley) {
    const simulated = calcRawBorbelyClarity(bj.fractionalHour, wakeHour, false, phaseOpts);
    processS = simulated.processS;
    processC = simulated.processC;
    if (nightOwl) {
      factor = Math.max(nightFloor, Math.round(simulated.clarity * 0.75 * 1000) / 1000);
    } else if (tempUnlocked) {
      factor = Math.max(0.65, Math.round(simulated.clarity * 0.85 * 1000) / 1000);
    } else {
      factor = 0;
      blockedBySleepValley = true;
    }
  } else {
    const calc = calcRawBorbelyClarity(bj.fractionalHour, wakeHour, false, phaseOpts);
    factor = Math.round(calc.clarity * 1000) / 1000;
    processS = calc.processS;
    processC = calc.processC;
  }

  const label = blockedBySleepValley
    ? '睡眠谷底（静默）'
    : (inRawValley && nightOwl
      ? '夜猫子轻降频'
      : (tempUnlocked
        ? '谷底临时破锁'
        : (inWakeGrace
          ? '起床宽限期'
          : (factor >= 0.92 ? '社交黄金峰' : (factor >= 0.65 ? '平稳清醒' : '柔和低谷')))));

  return {
    factor,
    label,
    processS,
    processC,
    inSleepValley: inRawValley,
    blockedBySleepValley,
    nightOwlActive: nightOwl,
    tempUnlocked,
    tempUnlockRemainMin: tempUnlocked ? Math.max(1, Math.ceil((tempUnlockUntil - nowMs) / 60_000)) : 0,
    inWakeGrace,
    wakeGraceRemainMin,
    sleepStartHour: sleepStart,
    sleepEndHour: sleepEnd,
    phaseMarkers,
    wakeHour: Math.round(wakeHour * 100) / 100,
    todayWakeHour: hasExplicitWake ? Math.round(wakeHour * 100) / 100 : null,
    currentHour: Math.round(bj.fractionalHour * 100) / 100,
    curve24h: computeBorbely24hCurve({ sleepStart, sleepEnd, wakeHour: sleepEnd, confidence: circadianConf, nightOwl, nightFloor }),
  };
}

export function computeBorbely24hCurve({
  sleepStart = 1.5,
  sleepEnd = 9.0,
  wakeHour = null,
  confidence = 0,
  nightOwl = false,
  nightFloor = 0.70,
} = {}) {
  const anchorWake = Number.isFinite(Number(wakeHour)) ? Number(wakeHour) : sleepEnd;
  const phaseOpts = { sleepStart, sleepEnd, confidence };
  const out = [];
  for (let h = 0; h < 24; h += 1) {
    const inValley = isHourInRange(h + 0.5, sleepStart, sleepEnd);
    const calc = calcRawBorbelyClarity(h + 0.5, anchorWake, false, phaseOpts);
    let clarity = calc.clarity;
    if (inValley) {
      clarity = nightOwl ? Math.max(nightFloor, Math.round(calc.clarity * 0.75 * 100) / 100) : 0;
    } else {
      clarity = Math.round(clarity * 100) / 100;
    }
    out.push({
      hour: h,
      clarity,
      processS: calc.processS,
      processC: calc.processC,
      inSleepValley: inValley,
    });
  }
  return out;
}

/**
 * 3) 思绪信箱米氏饱和加速 b_thought(U) = 1 + 1.6 * (U / (0.8 + U)) ∈ [1.0, 2.6)
 */
export function computeThoughtBoost(activeThoughts = [], nowMs = Date.now()) {
  const list = Array.isArray(activeThoughts) ? activeThoughts : [];
  let totalUrgency = 0;
  for (const t of list) {
    if (!t || (t.state && t.state !== 'thought')) continue;
    const ttl = Number(t.ttl_at_ms ?? t.expiresAt) || 0;
    if (ttl > 0 && nowMs > ttl) continue;
    const baseU = clampNum(t.urgency, 0.05, 1.5, 0.45);
    const createdAt = Number(t.created_at_ms ?? t.createdAt) || nowMs;
    const ageHours = Math.max(0, (nowMs - createdAt) / 3_600_000);
    const decay = Math.pow(0.5, ageHours / THOUGHT_HALF_LIFE_HOURS);
    totalUrgency += baseU * decay;
  }
  const boost = 1 + 1.6 * (totalUrgency / (0.8 + totalUrgency));
  return {
    totalUrgency: Math.round(totalUrgency * 1000) / 1000,
    boost: Math.round(clampNum(boost, 1.0, 2.6, 1.0) * 1000) / 1000,
  };
}

/**
 * 获取当前未回计数对应的软退避参数 (refractoryMin r, alpha)
 */
export function resolveBackoffParams(unansweredCount, cfg = createDefaultAutonomyV3Config()) {
  const u = Math.max(0, Math.round(Number(unansweredCount) || 0));
  const maxPause = clampInt(cfg?.backoff?.maxUnansweredPause, 1, 6, 3);
  if (u >= maxPause) {
    return { level: u, paused: true, refractoryMin: 0, alpha: 0 };
  }
  if (u <= 0) {
    return {
      level: 0,
      paused: false,
      refractoryMin: clampNum(cfg?.backoff?.u0?.refractoryMin, 1, 120, cfg?.lanes?.private?.cooldownMin ?? 8),
      alpha: clampNum(cfg?.backoff?.u0?.alpha, 0.01, 2.0, 1.0),
    };
  }
  if (u === 1) {
    return {
      level: 1,
      paused: false,
      refractoryMin: clampNum(cfg?.backoff?.u1?.refractoryMin, 5, 240, 35),
      alpha: clampNum(cfg?.backoff?.u1?.alpha, 0.01, 1.5, 0.25),
    };
  }
  return {
    level: 2,
    paused: false,
    refractoryMin: clampNum(cfg?.backoff?.u2?.refractoryMin, 15, 480, 180),
    alpha: clampNum(cfg?.backoff?.u2?.alpha, 0.005, 1.0, 0.05),
  };
}

function crossesNextSleepSlot(cfg, nowMs, waitMin) {
  if (!Number.isFinite(waitMin) || waitMin <= 0) return false;
  const futureSlot = resolveCurrentSlot(cfg, nowMs + waitMin * 60_000);
  return futureSlot.tierKey === 'sleep';
}

/**
 * 4) 移位威布尔风险率引擎 + O(1) 闭式预测窗 [p25, p50, p75]
 * t_idle 严格从 max(last_user_chat_at, last_proactive_at) 计起。
 * 任何零/负分母场景绝不返回 NaN。
 */
export function evaluateWeibullDrive({
  nowMs = Date.now(),
  cfg = createDefaultAutonomyV3Config(),
  driveState = {},
  circadianStatus = null,
  activeThoughts = [],
  receptivity = null,
  tierOverride = '',
  shapeK = DEFAULT_WEIBULL_SHAPE_K,
} = {}) {
  const slotInfo = resolveCurrentSlot(cfg, nowMs);
  const tierKey = normalizeTierKey(tierOverride || slotInfo.tierKey, slotInfo.tierKey);
  const tSlotMin = getTierScaleMin(cfg, tierKey);

  const energyPct = Math.round(clampNum((driveState.social_energy ?? 0.88) * 100, 0, 100, 88));
  const gEnergy = computeEnergyFactor(energyPct);
  const borbely = computeBorbelyCircadian({ nowMs, circadianStatus, cfg, driveState });
  const cCirc = borbely.factor;
  const thoughtRes = computeThoughtBoost(activeThoughts, nowMs);
  const bThought = thoughtRes.boost;

  const autoRec = receptivity || computeReceptivityProfile(
    parseJsonSafe(driveState.receptivity_json, []),
    nowMs,
    cfg.backoff?.maxUnansweredPause ?? 3,
  );
  const mRec = cfg?.receptivity?.autoMode === false
    ? clampNum(cfg?.receptivity?.manualMultiplier, 0.55, 2.2, 1.0)
    : clampNum(autoRec?.intervalMultiplier, 0.55, 2.2, 1.0);

  const backoff = resolveBackoffParams(driveState.unanswered_count, cfg);
  const lastUserAt = Number(driveState.last_user_chat_at_ms) || 0;
  const lastProAt = Number(driveState.last_proactive_at_ms) || 0;
  const anchorAt = Math.max(lastUserAt, lastProAt);
  const tIdleMin = anchorAt > 0 ? Math.max(0, (nowMs - anchorAt) / 60_000) : 0;

  const k = clampNum(shapeK, 1.0, 5.0, DEFAULT_WEIBULL_SHAPE_K);
  const denom = gEnergy * cCirc * bThought;
  const isBlocked = tierKey === 'sleep' || tSlotMin <= 0 || denom <= 0 || backoff.paused || backoff.alpha <= 0;

  // 用于展示的无聊度（0~100%）与表达冲动百分比（直观映射当前累计风险）
  const boredomPct = borbely.blockedBySleepValley || tierKey === 'sleep'
    ? 8
    : Math.round(clampNum(tIdleMin * 0.45 + (activeThoughts.length === 0 ? 12 : 0), 5, 100, 12));

  if (isBlocked) {
    let blockReason = 'blocked';
    if (tierKey === 'sleep') blockReason = 'tier_sleep';
    else if (gEnergy <= 0) blockReason = 'low_energy';
    else if (borbely.blockedBySleepValley) blockReason = 'sleep_valley';
    else if (backoff.paused) blockReason = 'unanswered_pause';

    return {
      blocked: true,
      blockReason,
      slotIndex: slotInfo.slotIndex,
      slotName: slotInfo.slot?.name || '当前时段',
      tierKey,
      tSlotMin,
      tEffectiveMin: Infinity,
      tIdleMin: Math.round(tIdleMin * 10) / 10,
      anchorAt,
      refractoryMin: backoff.refractoryMin,
      alpha: backoff.alpha,
      backoffLevel: backoff.level,
      shapeK: k,
      energyPct,
      gEnergy,
      cCirc,
      borbely,
      bThought,
      totalUrgency: thoughtRes.totalUrgency,
      mRec,
      receptivity: autoRec,
      boredomPct,
      expressUrgePct: 0,
      pFire: 0,
      cumulativeProb: 0,
      p25Min: null,
      p50Min: null,
      p75Min: null,
      etaMin: null,
      crossesSleepBoundary: false,
    };
  }

  const tEff = (tSlotMin * mRec) / denom;
  const safeTEff = Math.max(1, Number.isFinite(tEff) ? tEff : tSlotMin);
  const r = backoff.refractoryMin;
  const alpha = backoff.alpha;
  const tau0 = Math.max(0, tIdleMin - r);
  const basePow = Math.pow(tau0 / safeTEff, k);
  const nextPow = Math.pow((tau0 + 1) / safeTEff, k);

  const pFireRaw = tIdleMin < r ? 0 : (1 - Math.exp(-alpha * Math.max(0, nextPow - basePow)));
  const pFire = Math.round(clampNum(pFireRaw, 0, 1, 0) * 10000) / 10000;
  const cumRaw = tIdleMin < r ? 0 : (1 - Math.exp(-alpha * basePow));
  const cumulativeProb = Math.round(clampNum(cumRaw, 0, 1, 0) * 10000) / 10000;

  const waitToQuantile = (q) => {
    const inside = basePow - Math.log(1 - q) / alpha;
    if (!Number.isFinite(inside) || inside < 0) return null;
    const rem = Math.max(0, r - tIdleMin) + safeTEff * Math.pow(inside, 1 / k) - tau0;
    return Number.isFinite(rem) ? Math.max(0, Math.round(rem * 10) / 10) : null;
  };

  const p25Min = waitToQuantile(0.25);
  const p50Min = waitToQuantile(0.50);
  const p75Min = waitToQuantile(0.75);
  const expressUrgePct = Math.round(clampNum(Math.max(pFire * 100, cumulativeProb * 92 + (bThought - 1) * 18), 0, 100, 0));

  return {
    blocked: false,
    blockReason: '',
    slotIndex: slotInfo.slotIndex,
    slotName: slotInfo.slot?.name || '当前时段',
    tierKey,
    tSlotMin,
    tEffectiveMin: Math.round(safeTEff * 10) / 10,
    tIdleMin: Math.round(tIdleMin * 10) / 10,
    anchorAt,
    refractoryMin: r,
    alpha,
    backoffLevel: backoff.level,
    shapeK: k,
    energyPct,
    gEnergy,
    cCirc,
    borbely,
    bThought,
    totalUrgency: thoughtRes.totalUrgency,
    mRec,
    receptivity: autoRec,
    boredomPct,
    expressUrgePct,
    pFire,
    cumulativeProb,
    p25Min,
    p50Min,
    p75Min,
    etaMin: p50Min,
    crossesSleepBoundary: p50Min !== null ? crossesNextSleepSlot(cfg, nowMs, p50Min) : false,
  };
}

function parseJsonSafe(raw, fallback) {
  if (raw && typeof raw !== 'string') return raw;
  try {
    return JSON.parse(String(raw || ''));
  } catch {
    return fallback;
  }
}
