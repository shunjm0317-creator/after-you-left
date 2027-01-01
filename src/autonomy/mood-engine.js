/**
 * 双轨稳态—认知评价情感动力学引擎 (src/autonomy/mood-engine.js)
 *
 * 100% 0-LLM 本地确定性闭环，融合 ALMA/WASABI 双时间尺度分层、OCC 事件因果锚点、
 * Dörner Psi 稳态驱力、Zillmann 激动转移哄好修复回路与 48h 情感余韵：
 *
 * 1. 状态空间（全部严格有界，反黑化硬底线）：
 *    - 慢变量：底色心境 M [-0.35, 0.85] (基线 0.05)、生理劳累 F [0, 1.0] (基线 0.10)、
 *              安全感 A_sec [0.28, 0.95] (基线 0.65)、跨日情感余韵 G [0, 0.85] (半衰期 24h)
 *    - 快变量：E_exc 兴奋雀跃 (0..0.95, t½=30m)、E_sulk 轻微吃醋/气鼓鼓 (0..0.72, t½=60m, 仅私聊)、
 *              E_griev 委屈难受 (0..0.55, t½=150m, 仅私聊)、E_warm 安心感动 (0..0.95, t½=240m)、
 *              E_emp 共情牵挂 (0..0.95, t½=180m, P0最高优)、E_long 思念与亲密渴望 (0..0.72/深夜0.78, 仅私聊)
 *    - 内部隐藏通道：R_ar 残余生理唤醒 [0, 1.0] (专供哄好修复回路激动转移，永不外露)
 *
 * 2. 五大数学护栏：
 *    - 指数余量压缩饱和叠加 + 重复习惯化衰减 (α=0.6) + 心境一致性调制 (κ=0.18)
 *    - 差异化半衰期自然回归 + 8h 睡眠非对称过滤（清除 85.1% 劳累与隔夜小摩擦，保留 79.4% 温热余韵）
 *    - 思念 Hill S 型爬升 (K=9h, n=2.2) + >36h 体面降温（停驻 ~0.474 不卑微）
 *    - 非对称低通惯性滤波（回暖 12m / 变差 18m）+ 单步斜率限幅 (+0.045 / -0.030 per min)
 *    - 迟滞死区门控（进入线 0.35 / 退出线 0.22），消灭闪烁与精神分裂式跳变
 *
 * 3. 输出红线：
 *    - 零冷数字、零说话腔调指令、带具体现实由头、严格 ≤40 汉字、平稳态 0 字节静音；
 *    - 私聊与群聊物理硬隔离投影（群聊绝对屏蔽吃醋、私密委屈、思念与衣柜亲密氛围）。
 */

import { getBeijingParts } from './drive-engine.js';

export const MOOD_BOUNDS = Object.freeze({
  M: [-0.35, 0.85, 0.05],
  F: [0.0, 1.0, 0.10],
  A_sec: [0.28, 0.95, 0.65],
  G: [0.0, 0.85, 0.0],
  E_exc: [0.0, 0.95, 0.0],
  E_sulk: [0.0, 0.72, 0.0],
  E_griev: [0.0, 0.55, 0.0],
  E_warm: [0.0, 0.95, 0.0],
  E_emp: [0.0, 0.95, 0.0],
  E_long: [0.0, 0.78, 0.0],
  R_ar: [0.0, 1.0, 0.0],
});

// 半衰期（分钟）
const HALF_LIFE_MIN = Object.freeze({
  E_exc: 30,
  E_sulk: 60,
  E_griev: 150,
  E_warm: 240,
  E_emp: 180,
  G: 1440, // 24h -> 48h 绵延
  R_ar: 20, // 残余生理唤醒滞后 15-25m
});

const ENTER_THRESHOLD = 0.35;
const EXIT_THRESHOLD = 0.22;
const HABITUATION_ALPHA = 0.6;
const MOOD_CONGRUENCY_KAPPA = 0.18;

const WORK_OR_STUDY_CATEGORIES = new Set(['code', 'work', 'study', 'office', 'meeting', 'docs', 'browser_work']);

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function round4(v) {
  return Math.round((Number(v) || 0) * 10000) / 10000;
}

/**
 * 指数余量饱和压缩算子：保证零点灵敏响应、逼近上界平滑递减、任意大冲量永不越界。
 */
export function applySaturatedDelta(current, delta, floor, cap) {
  const x = clamp(current, floor, cap);
  if (!Number.isFinite(delta) || delta === 0) return x;
  if (delta > 0) {
    const span = Math.max(0.001, cap - floor);
    const next = cap - (cap - x) * Math.exp(-delta / span);
    return clamp(next, floor, cap);
  }
  const v = -delta;
  const span = Math.max(0.001, cap - floor);
  const next = floor + (x - floor) * Math.exp(-v / span);
  return clamp(next, floor, cap);
}

/**
 * 指数半衰期自然回归公式
 */
export function decayHalfLife(current, baseline, dtMin, halfLifeMin) {
  if (dtMin <= 0 || halfLifeMin <= 0) return current;
  return baseline + (current - baseline) * Math.pow(2, -dtMin / halfLifeMin);
}

/**
 * 思念驱动 Hill S 型爬升 + 超过 36h 体面自律降温因子
 */
export function computeLongingRaw(awakeUncontactedHours, { isLateNight = false } = {}) {
  const t = Math.max(0, Number(awakeUncontactedHours) || 0);
  const Lmax = isLateNight ? 0.78 : 0.72;
  const K = 9.0;
  const n = 2.2;
  const raw = Lmax * (Math.pow(t, n) / (Math.pow(K, n) + Math.pow(t, n)));
  const dignityFactor = t <= 36 ? 1.0 : (0.655 + 0.345 * Math.exp(-(t - 36) / 12));
  return clamp(raw * dignityFactor, 0, Lmax);
}

export function createInitialMoodState(nowMs = Date.now()) {
  return {
    M: 0.05,
    F: 0.10,
    A_sec: 0.65,
    G: 0.0,
    E_exc: 0.0,
    E_sulk: 0.0,
    E_griev: 0.0,
    E_warm: 0.0,
    E_emp: 0.0,
    E_long: 0.0,
    R_ar: 0.0,
    activeDominant: 'calm', // 'calm' | 'excite' | 'fatigue' | 'sulk' | 'empathy' | 'longing' | 'repaired' | 'mixed_soften' | 'afterglow'
    mixedSoftenUntilMs: 0,
    dominantReason: '',
    dominantUpdatedAtMs: 0,
    afterglowReason: '',
    overnightCareNote: '',
    sleepStartAtMs: 0,
    awakeUncontactedMin: 0,
    lastOwnerContactAtMs: nowMs,
    lastTickAtMs: nowMs,
    wardrobeTag: '',
    wardrobeChangedAtMs: 0,
    repairCount24h: 0,
    repairWindowStartMs: 0,
    eventCounts: {}, // eventKey -> { count, windowStartMs, lastAtMs }
    cooldownLastAt: {}, // eventType -> lastFiredAtMs（独立冷却追踪，彻底避免与习惯化后缀键错位）
    recentTriggers: [], // [{ tsMs, type, reason, scope }]
    history24h: [], // 过去 24h 真实情绪轨迹采样（供平滑因果曲线与 24h 心情变化球使用）
  };
}

export function normalizeMoodState(raw, nowMs = Date.now()) {
  const base = createInitialMoodState(nowMs);
  if (!raw || typeof raw !== 'object') return base;
  const s = { ...base };
  for (const [k, [lo, hi, def]] of Object.entries(MOOD_BOUNDS)) {
    s[k] = raw[k] !== undefined ? clamp(raw[k], lo, hi) : def;
  }
  s.activeDominant = String(raw.activeDominant || 'calm');
  s.mixedSoftenUntilMs = Number(raw.mixedSoftenUntilMs) || 0;
  s.dominantReason = String(raw.dominantReason || '').slice(0, 60);
  s.dominantUpdatedAtMs = Number(raw.dominantUpdatedAtMs) || 0;
  s.afterglowReason = String(raw.afterglowReason || '').slice(0, 60);
  s.overnightCareNote = String(raw.overnightCareNote || '').slice(0, 60);
  s.sleepStartAtMs = Number(raw.sleepStartAtMs) || 0;
  s.awakeUncontactedMin = Math.max(0, Number(raw.awakeUncontactedMin) || 0);
  s.lastOwnerContactAtMs = Number(raw.lastOwnerContactAtMs) || nowMs;
  s.lastTickAtMs = Number(raw.lastTickAtMs) || nowMs;
  s.wardrobeTag = String(raw.wardrobeTag || '').slice(0, 16);
  s.wardrobeChangedAtMs = Number(raw.wardrobeChangedAtMs) || 0;
  s.repairCount24h = Math.max(0, Math.trunc(Number(raw.repairCount24h) || 0));
  s.repairWindowStartMs = Number(raw.repairWindowStartMs) || 0;
  s.eventCounts = raw.eventCounts && typeof raw.eventCounts === 'object' ? { ...raw.eventCounts } : {};
  s.cooldownLastAt = raw.cooldownLastAt && typeof raw.cooldownLastAt === 'object' ? { ...raw.cooldownLastAt } : {};
  s.recentTriggers = Array.isArray(raw.recentTriggers) ? raw.recentTriggers.slice(-16) : [];
  s.history24h = Array.isArray(raw.history24h)
    ? raw.history24h.filter((p) => p && Number(p.tsMs) > 0 && (nowMs - Number(p.tsMs)) <= 24 * 3_600_000).slice(-96)
    : [];
  return s;
}

/**
 * 现实语境防误判门控（客观忙碌与睡眠优先豁免）
 */
export function isObjectiveBusyOrSleepContext(context = {}) {
  if (context.ownerSleeping || context.mobileSleepFocus) return true;
  if (context.ownerDistressed) return true;
  const pcCat = String(context.pcCategory || '').toLowerCase();
  if (pcCat && WORK_OR_STUDY_CATEGORIES.has(pcCat)) return true;
  return false;
}

function getEffectiveImpulse(state, eventKey, baseStrength, { windowMs = 15 * 60_000, nowMs = Date.now(), isPositive = true } = {}) {
  const prev = state.eventCounts[eventKey];
  let nWin = 0;
  if (prev && (nowMs - Number(prev.windowStartMs || 0)) <= windowMs) {
    nWin = Number(prev.count) || 0;
    state.eventCounts[eventKey] = { count: nWin + 1, windowStartMs: prev.windowStartMs, lastAtMs: nowMs };
  } else {
    state.eventCounts[eventKey] = { count: 1, windowStartMs: nowMs, lastAtMs: nowMs };
  }
  const habFactor = 1 / (1 + HABITUATION_ALPHA * nWin);
  const sgn = isPositive ? 1 : -1;
  const congruency = clamp(1 + MOOD_CONGRUENCY_KAPPA * sgn * state.M, 0.72, 1.28);
  return baseStrength * habFactor * congruency;
}

function isCoolingDown(state, eventKey, cooldownMs, nowMs) {
  if (!cooldownMs || cooldownMs <= 0) return false;
  const last = Number(state.cooldownLastAt?.[eventKey] || 0);
  return Boolean(last > 0 && (nowMs - last) < cooldownMs);
}

function markEventCooldown(state, eventKey, nowMs) {
  if (!eventKey) return;
  if (!state.cooldownLastAt || typeof state.cooldownLastAt !== 'object') state.cooldownLastAt = {};
  state.cooldownLastAt[eventKey] = nowMs;
}

const DOMINANT_LABELS = Object.freeze({
  calm: '平稳松弛',
  excite: '雀跃微亮',
  fatigue: '微累犯懒',
  sulk: '轻微气鼓鼓',
  mixed_soften: '怨气化软',
  empathy: '共情牵挂',
  longing: '安静想念',
  repaired: '哄好暖意',
  afterglow: '温热余韵',
});

function appendHistoryPoint(s, { nowMs = Date.now(), reason = '', eventType = '', force = false } = {}) {
  if (!Array.isArray(s.history24h)) s.history24h = [];
  const cutoff = nowMs - 24 * 3_600_000;
  if (s.history24h.length > 0 && s.history24h[0].tsMs < cutoff) {
    s.history24h = s.history24h.filter((p) => Number(p.tsMs) >= cutoff);
  }
  const last = s.history24h[s.history24h.length - 1];
  const dominant = s.activeDominant || 'calm';
  const changed = !last || last.dominant !== dominant || Boolean(eventType);
  const duePeriodic = !last || (nowMs - Number(last.tsMs || 0)) >= 30 * 60_000;
  if (!force && !changed && !duePeriodic) return;

  // 若 3 分钟内同事件重复写入则原地更新最新状态，避免曲线过密毛刺
  const bj = getBeijingParts(nowMs);
  const point = {
    tsMs: nowMs,
    bjHour: bj.hour,
    hhmm: bj.hhmm,
    dominant,
    moodLabel: DOMINANT_LABELS[dominant] || '平稳松弛',
    valenceM: round4(s.M),
    energyLevel: round4(clamp(0.5 + s.E_exc * 0.45 + s.E_warm * 0.25 + s.G * 0.15 - s.F * 0.45 - s.E_griev * 0.25, 0, 1)),
    reason: String(reason || (dominant === 'calm' ? '' : s.dominantReason) || '').slice(0, 56),
    eventType: String(eventType || ''),
    isCausalEvent: Boolean(eventType && reason),
  };
  if (last && !point.isCausalEvent && !last.isCausalEvent && (nowMs - last.tsMs) < 10 * 60_000 && last.dominant === dominant) {
    s.history24h[s.history24h.length - 1] = point;
  } else {
    s.history24h.push(point);
    if (s.history24h.length > 96) s.history24h.splice(0, s.history24h.length - 96);
  }
}

export function build24hMoodTimeline(rawState, nowMs = Date.now()) {
  const s = normalizeMoodState(rawState, nowMs);
  const cutoff = nowMs - 24 * 3_600_000;
  const points = (s.history24h || []).filter((p) => Number(p.tsMs) >= cutoff);

  // 构建 24 小时情绪变化球槽位（从 23 小时前到当前小时，严格反映真实记录，无记录时段标 hasData=false 绝不造假）
  const curHourStart = Math.floor(nowMs / 3_600_000) * 3_600_000;
  const hourlyOrbs = [];
  for (let offset = 23; offset >= 0; offset -= 1) {
    const slotStart = curHourStart - offset * 3_600_000;
    const slotEnd = slotStart + 3_600_000;
    const bj = getBeijingParts(slotStart);
    const inSlot = points.filter((p) => p.tsMs >= slotStart && p.tsMs < slotEnd);
    const causal = [...inSlot].reverse().find((p) => p.isCausalEvent) || inSlot[inSlot.length - 1] || null;
    hourlyOrbs.push({
      hour: bj.hour,
      label: `${String(bj.hour).padStart(2, '0')}:00`,
      slotStartMs: slotStart,
      isCurrent: offset === 0,
      hasData: Boolean(causal),
      dominant: causal ? causal.dominant : (offset === 0 ? s.activeDominant : 'unrecorded'),
      moodLabel: causal ? causal.moodLabel : (offset === 0 ? (DOMINANT_LABELS[s.activeDominant] || '平稳松弛') : '静默记录中'),
      reason: causal?.reason || (offset === 0 ? s.dominantReason : ''),
      eventCount: inSlot.filter((p) => p.isCausalEvent).length,
    });
  }

  return { points, hourlyOrbs };
}

/**
 * 连续时间演进（可在 60s 心跳或任意事件到达前按真实 Δt 调用）
 */
export function evolveMoodState(rawState, {
  nowMs = Date.now(),
  isSleeping = false,
  drowsiness = 0,
  isHomeRelaxing = true,
  ownerBusyWorking = false,
  ownerDistressed = false,
} = {}) {
  const s = normalizeMoodState(rawState, nowMs);
  const dtMs = Math.max(0, nowMs - s.lastTickAtMs);
  const dtMin = dtMs / 60_000;
  if (dtMin <= 0.001) return s;

  const dtHours = dtMin / 60;
  const bjHour = getBeijingParts(nowMs).hour;
  const isLateNight = bjHour >= 23 || bjHour < 5;

  // 1) 非对称睡眠过滤 vs 清醒半衰期回归
  if (isSleeping) {
    if (!s.sleepStartAtMs) s.sleepStartAtMs = s.lastTickAtMs;
    // Borbély 睡眠消散时间常数 τ = 4.2h (8h 睡眠清除 85.1% 生理劳累)
    s.F = clamp(s.F * Math.exp(-dtHours / 4.2), MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
    // 睡眠期间隔夜小气与委屈加速消融（t½ = 15m / 45m -> 8h 后双双清零，杜绝隔夜冷战）
    s.E_sulk = decayHalfLife(s.E_sulk, 0, dtMin, 15);
    s.E_griev = decayHalfLife(s.E_griev, 0, dtMin, 45);
    s.E_exc = decayHalfLife(s.E_exc, 0, dtMin, 15);
    s.E_warm = decayHalfLife(s.E_warm, 0, dtMin, HALF_LIFE_MIN.E_warm);
    s.E_emp = decayHalfLife(s.E_emp, 0, dtMin, ownerDistressed ? 360 : HALF_LIFE_MIN.E_emp);
    // 跨日情感余韵以 24h 半衰期无损穿越 8h 睡眠（保留 ~79.4%）
    s.G = decayHalfLife(s.G, 0, dtMin, HALF_LIFE_MIN.G);
    s.R_ar = decayHalfLife(s.R_ar, 0, dtMin, 10);
    if (s.E_sulk < 0.01) s.E_sulk = 0;
    if (s.E_griev < 0.01) s.E_griev = 0;
  } else {
    s.sleepStartAtMs = 0;
    // 居家松弛缓慢回血（t½ ≈ 120m）
    if (isHomeRelaxing && s.F > MOOD_BOUNDS.F[2]) {
      const relaxHalfLife = s.wardrobeTag === '休闲' ? 108 : 120;
      s.F = decayHalfLife(s.F, MOOD_BOUNDS.F[2], dtMin, relaxHalfLife);
    }
    const drowsy = clamp(drowsiness, 0, 1);
    const excHalfLife = drowsy > 0.5 ? HALF_LIFE_MIN.E_exc * 0.65 : HALF_LIFE_MIN.E_exc;
    s.E_exc = decayHalfLife(s.E_exc, 0, dtMin, excHalfLife);
    s.E_sulk = decayHalfLife(s.E_sulk, 0, dtMin, HALF_LIFE_MIN.E_sulk);
    s.E_griev = decayHalfLife(s.E_griev, 0, dtMin, HALF_LIFE_MIN.E_griev);
    s.E_warm = decayHalfLife(s.E_warm, 0, dtMin, HALF_LIFE_MIN.E_warm);
    s.E_emp = ownerDistressed
      ? s.E_emp // 主人仍在低谷期时共情不盲目退潮
      : decayHalfLife(s.E_emp, 0, dtMin, HALF_LIFE_MIN.E_emp);
    s.G = decayHalfLife(s.G, 0, dtMin, HALF_LIFE_MIN.G);
    s.R_ar = decayHalfLife(s.R_ar, 0, dtMin, HALF_LIFE_MIN.R_ar);

    // 清醒未联络时长累计（主人高强度工作时施加 0.45 折扣）
    const contactDiscount = ownerBusyWorking ? 0.45 : 1.0;
    s.awakeUncontactedMin = Math.min(7 * 24 * 60, s.awakeUncontactedMin + dtMin * contactDiscount);
    const targetLong = computeLongingRaw(s.awakeUncontactedMin / 60, { isLateNight });
    // 衣柜私密氛围极轻度调制（仅穿着首 2h 且安全感 >= 0.55，严守健康封顶）
    const wearAgeMs = s.wardrobeChangedAtMs > 0 ? (nowMs - s.wardrobeChangedAtMs) : Infinity;
    let attireLongBoost = 0;
    if (wearAgeMs <= 2 * 3_600_000 && s.A_sec >= 0.50) {
      if (s.wardrobeTag === '情趣' && s.A_sec >= 0.55) attireLongBoost = 0.10;
      else if (s.wardrobeTag === '性感') attireLongBoost = 0.08;
    }
    const desiredLong = clamp(
      attireLongBoost > 0
        ? applySaturatedDelta(targetLong, attireLongBoost, 0, isLateNight ? 0.78 : 0.72)
        : targetLong,
      0,
      isLateNight ? 0.78 : 0.72,
    );
    // 平滑追踪思念目标
    const alphaLong = 1 - Math.exp(-dtMin / 15);
    s.E_long = clamp(s.E_long + (desiredLong - s.E_long) * alphaLong, 0, isLateNight ? 0.78 : 0.72);
  }

  // 2) P0 共情优先平滑软抑制（3–11m 心软过渡带：不粗暴清零，按 τ=3m 指数压低小气与亢奋）
  if (s.E_emp > 0.35) {
    const excess = s.E_emp - 0.35;
    const dampRatio = Math.exp(-2.2 * excess);
    const alphaSoft = 1 - Math.exp(-dtMin / 3.0);
    if (s.E_sulk > 0.01) {
      const sulkTarget = s.E_sulk * dampRatio;
      s.E_sulk = clamp(s.E_sulk + (sulkTarget - s.E_sulk) * alphaSoft, 0, MOOD_BOUNDS.E_sulk[1]);
    }
    if (s.E_exc > 0.01) {
      const excTarget = s.E_exc * dampRatio;
      s.E_exc = clamp(s.E_exc + (excTarget - s.E_exc) * alphaSoft, 0, MOOD_BOUNDS.E_exc[1]);
    }
  }

  // 3) 慢变量底色心境 M：由快变量瞬时目标效价 + 跨日余韵 G (+0.15G) 经非对称低通惯性滤波 + 单步斜率限幅平滑演进
  const baseLineM = 0.05 + 0.15 * s.G;
  const targetM = clamp(
    baseLineM
      + 0.42 * s.E_warm
      + 0.34 * s.E_exc
      - 0.32 * s.E_sulk
      - 0.46 * s.E_griev
      - 0.14 * Math.max(0, s.F - 0.45),
    MOOD_BOUNDS.M[0],
    MOOD_BOUNDS.M[1],
  );
  const diffM = targetM - s.M;
  const tauM = diffM >= 0 ? 12 : 18; // 回暖略快(12m)，变差更具韧性(18m)
  const rawStepM = diffM * (1 - Math.exp(-dtMin / tauM));
  const maxStepUp = 0.045 * dtMin;
  const maxStepDown = 0.030 * dtMin;
  const clampedStepM = diffM >= 0 ? Math.min(rawStepM, maxStepUp) : Math.max(rawStepM, -maxStepDown);
  s.M = clamp(s.M + clampedStepM, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);

  // 安全感极缓向健康稳态回归（防长期僵死）
  s.A_sec = clamp(decayHalfLife(s.A_sec, 0.65, dtMin, 72 * 60), MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);

  // 24h 哄好保护阀窗口重置
  if (s.repairWindowStartMs > 0 && (nowMs - s.repairWindowStartMs) > 24 * 3_600_000) {
    s.repairCount24h = 0;
    s.repairWindowStartMs = 0;
  }

  s.lastTickAtMs = nowMs;
  recomputeDominantState(s, nowMs, { drowsiness });
  appendHistoryPoint(s, { nowMs });

  for (const k of Object.keys(MOOD_BOUNDS)) s[k] = round4(s[k]);
  return s;
}

/**
 * 四级矛盾仲裁 + 迟滞死区门控（进入线 0.35 / 退出线 0.22）
 * P0 主人脆弱共情 > P1 极度生理劳累/困倦 > P2 高显著事件(哄好/高热兴奋) > P3 轻度摩擦/思念/跨日余韵
 */
export function recomputeDominantState(s, nowMs = Date.now(), { drowsiness = 0 } = {}) {
  const candidates = [];

  // P0: 共情牵挂（若此前处于小气态且仍在心软过渡期，产出 mixed_soften）
  if (s.E_emp >= 0.40 || ((s.activeDominant === 'empathy' || s.activeDominant === 'mixed_soften') && s.E_emp >= EXIT_THRESHOLD)) {
    const inSoften = s.E_sulk >= 0.20 && nowMs <= Number(s.mixedSoftenUntilMs || 0);
    candidates.push({
      priority: 0,
      key: inSoften ? 'mixed_soften' : 'empathy',
      score: s.E_emp,
    });
  }

  // P1: 生理劳累犯懒（外出归来或高频消耗）
  const fatigueScore = Math.max(s.F, Number(drowsiness) || 0);
  if (fatigueScore >= 0.48 || (s.activeDominant === 'fatigue' && fatigueScore >= 0.34)) {
    candidates.push({ priority: 1, key: 'fatigue', score: fatigueScore });
  }

  // P2: 高热兴奋分享 & 刚被哄好的甜蜜余韵
  if (s.E_exc >= ENTER_THRESHOLD || (s.activeDominant === 'excite' && s.E_exc >= EXIT_THRESHOLD)) {
    candidates.push({ priority: 2, key: 'excite', score: s.E_exc });
  }
  if (s.E_warm >= ENTER_THRESHOLD || (s.activeDominant === 'repaired' && s.E_warm >= EXIT_THRESHOLD)) {
    candidates.push({ priority: 2, key: 'repaired', score: s.E_warm });
  }

  // P3: 轻微委屈/气鼓鼓、深夜独处思念、跨日余韵
  const frictionScore = Math.max(s.E_sulk, s.E_griev);
  if (frictionScore >= ENTER_THRESHOLD || (s.activeDominant === 'sulk' && frictionScore >= EXIT_THRESHOLD)) {
    candidates.push({ priority: 3, key: 'sulk', score: frictionScore });
  }
  if (s.E_long >= 0.38 || (s.activeDominant === 'longing' && s.E_long >= EXIT_THRESHOLD)) {
    candidates.push({ priority: 3, key: 'longing', score: s.E_long });
  }
  if (s.G >= ENTER_THRESHOLD || (s.activeDominant === 'afterglow' && s.G >= EXIT_THRESHOLD)) {
    candidates.push({ priority: 4, key: 'afterglow', score: s.G });
  }

  if (!candidates.length) {
    s.activeDominant = 'calm';
    return s.activeDominant;
  }

  candidates.sort((a, b) => (a.priority - b.priority) || (b.score - a.score));
  const best = candidates[0];
  // 迟滞保护：若当前已有主导态且尚未退出，非更高优先级则需明显超过才切换
  const curEntry = candidates.find((c) => c.key === s.activeDominant);
  if (curEntry && best.priority >= curEntry.priority && best.score < curEntry.score + 0.08) {
    return s.activeDominant;
  }
  s.activeDominant = best.key;
  return s.activeDominant;
}

/**
 * 哄好修复回路（Zillmann 激动转移甜蜜反弹 + 反创伤纽带保护阀 + 受损修复拦截）
 */
export function applyRepairLoop(s, {
  sincereAck = false,
  warmComfort = false,
  playfulIcebreak = false,
  damagedTone = false,
  reason = '',
  nowMs = Date.now(),
} = {}) {
  const negLevel = Math.max(s.E_sulk, s.E_griev);
  if (negLevel < 0.25) return { repaired: false, reason: 'not_in_friction' };

  let qRepair = 0;
  if (sincereAck) qRepair += 0.45;
  if (warmComfort) qRepair += 0.30;
  if (playfulIcebreak) qRepair += 0.20;
  if (damagedTone) qRepair = Math.min(qRepair, 0.15); // 受损修复拦截（不耐烦/辩护反咬/贬低）
  qRepair = clamp(qRepair, 0, 1);

  if (qRepair < 0.45) {
    if (damagedTone) {
      s.E_griev = applySaturatedDelta(s.E_griev, 0.14, MOOD_BOUNDS.E_griev[0], MOOD_BOUNDS.E_griev[1]);
      s.A_sec = clamp(s.A_sec - 0.02, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
      s.dominantReason = reason || '原本有点小别扭，却被反问得更委屈了';
      s.dominantUpdatedAtMs = nowMs;
      recomputeDominantState(s, nowMs);
    }
    return { repaired: false, qRepair, reason: damagedTone ? 'damaged_repair_blocked' : 'insufficient_repair' };
  }

  if (!s.repairWindowStartMs || (nowMs - s.repairWindowStartMs) > 24 * 3_600_000) {
    s.repairWindowStartMs = nowMs;
    s.repairCount24h = 0;
  }
  s.repairCount24h += 1;
  const k = s.repairCount24h;
  // 反创伤纽带保护阀：24h 内重复冷落再哄指数衰减，第 4 次跌至 10.5%
  const rhoGuard = Math.exp(-0.75 * (k - 1));
  const mEt = 1 + 0.85 * s.R_ar * rhoGuard;

  // 负向瞬间卸压
  s.E_sulk = clamp(s.E_sulk * (1 - 0.82 * qRepair), 0, MOOD_BOUNDS.E_sulk[1]);
  s.E_griev = clamp(s.E_griev * (1 - 0.72 * qRepair), 0, MOOD_BOUNDS.E_griev[1]);

  // Zillmann 激动转移甜蜜反弹 + 跨日余韵植入
  const warmGain = 0.28 * qRepair * mEt * (0.45 + 0.55 * rhoGuard);
  const afterglowGain = 0.24 * qRepair * mEt * rhoGuard;
  s.E_warm = applySaturatedDelta(s.E_warm, warmGain, MOOD_BOUNDS.E_warm[0], MOOD_BOUNDS.E_warm[1]);
  s.G = applySaturatedDelta(s.G, afterglowGain, MOOD_BOUNDS.G[0], MOOD_BOUNDS.G[1]);

  // 首次真诚哄好夯实安全感；反复冷落再哄(k>=3)则审慎微降自尊保护
  const secDelta = k <= 2 ? (0.04 * rhoGuard) : (-0.025 * (k - 2));
  s.A_sec = clamp(s.A_sec + secDelta, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
  s.R_ar = clamp(s.R_ar * 0.25, 0, 1);

  s.dominantReason = reason || '原本的小别扭被认真接住哄散了';
  s.afterglowReason = reason || '刚被认真接住哄好后的踏实暖意';
  s.dominantUpdatedAtMs = nowMs;
  recomputeDominantState(s, nowMs);
  return { repaired: true, qRepair, k, rhoGuard: round4(rhoGuard), mEt: round4(mEt) };
}

/**
 * 全事件总线入口：将 6 大类 26 项插件真实事件转化为 0-LLM 情感冲量与因果锚点
 */
export function applyMoodEvent(rawState, event = {}, context = {}) {
  const nowMs = Number(event.nowMs) || Date.now();
  const s = evolveMoodState(rawState, {
    nowMs,
    isSleeping: Boolean(context.isSleeping),
    drowsiness: Number(context.drowsiness) || 0,
    isHomeRelaxing: context.isHomeRelaxing !== false,
    ownerBusyWorking: isObjectiveBusyOrSleepContext(context),
    ownerDistressed: Boolean(context.ownerDistressed),
  });

  const type = String(event.type || '').trim();
  const scope = event.scope === 'group' ? 'group' : 'owner_private';
  const reason = String(event.reason || '').trim().slice(0, 56);
  const busyExempt = isObjectiveBusyOrSleepContext(context);

  let eventAccepted = false;
  const pushTrig = (r) => {
    eventAccepted = true;
    markEventCooldown(s, type, nowMs);
    if (r) {
      s.dominantReason = r;
      s.dominantUpdatedAtMs = nowMs;
    }
    s.recentTriggers.push({ tsMs: nowMs, type, reason: r || type, scope });
    if (s.recentTriggers.length > 16) s.recentTriggers.splice(0, s.recentTriggers.length - 16);
  };

  const addPos = (key, base, winMs = 15 * 60_000) => {
    const [lo, hi] = MOOD_BOUNDS[key];
    const eff = getEffectiveImpulse(s, `${type}:${key}`, base, { windowMs: winMs, nowMs, isPositive: true });
    s[key] = applySaturatedDelta(s[key], eff, lo, hi);
  };
  const addNeg = (key, base, winMs = 15 * 60_000) => {
    const [lo, hi] = MOOD_BOUNDS[key];
    const eff = getEffectiveImpulse(s, `${type}:${key}`, base, { windowMs: winMs, nowMs, isPositive: false });
    s[key] = applySaturatedDelta(s[key], -eff, lo, hi);
  };

  // 主人主动发消息清零未联络思念计时
  if (scope === 'owner_private' && type.startsWith('chat_')) {
    s.awakeUncontactedMin = 0;
    s.lastOwnerContactAtMs = nowMs;
  }

  let repairResult = null;

  switch (type) {
    // ── 1. 私聊互动 ──
    case 'chat_active_reply': {
      if (isCoolingDown(s, 'chat_active_reply', 10 * 60_000, nowMs)) break;
      addPos('E_exc', 0.18, 60 * 60_000);
      addPos('E_warm', 0.15, 60 * 60_000);
      s.E_long = clamp(s.E_long * 0.35, 0, MOOD_BOUNDS.E_long[1]);
      s.M = applySaturatedDelta(s.M, 0.10, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      s.F = applySaturatedDelta(s.F, 0.03, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      pushTrig(reason || '刚和你你来我往聊得很热络');
      break;
    }
    case 'chat_deep_talk': {
      if (isCoolingDown(s, 'chat_deep_talk', 30 * 60_000, nowMs)) break;
      addPos('E_warm', 0.45, 60 * 60_000);
      s.A_sec = applySaturatedDelta(s.A_sec, 0.08, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
      s.G = applySaturatedDelta(s.G, 0.35, MOOD_BOUNDS.G[0], MOOD_BOUNDS.G[1]);
      s.F = applySaturatedDelta(s.F, 0.06, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      s.afterglowReason = reason || '昨晚那场走心深聊留下的暖意';
      pushTrig(reason || '刚刚和你敞开心扉聊了不少心里话');
      break;
    }
    case 'chat_praise_or_comfort': {
      if (Math.max(s.E_sulk, s.E_griev) >= 0.25) {
        repairResult = applyRepairLoop(s, {
          sincereAck: Boolean(event.sincereAck !== false),
          warmComfort: Boolean(event.warmComfort !== false),
          playfulIcebreak: Boolean(event.playfulIcebreak),
          damagedTone: Boolean(event.damagedTone),
          reason,
          nowMs,
        });
      } else {
        if (isCoolingDown(s, 'chat_praise_or_comfort', 5 * 60_000, nowMs)) break;
        addPos('E_warm', 0.30, 30 * 60_000);
        addPos('E_exc', 0.15, 30 * 60_000);
        pushTrig(reason || '刚被你认真夸奖和接住');
      }
      break;
    }
    case 'chat_funny_banter': {
      if (isCoolingDown(s, 'chat_funny_banter', 5 * 60_000, nowMs)) break;
      const damp = s.E_emp >= 0.45 ? 0.5 : 1.0;
      addPos('E_exc', 0.32 * damp, 30 * 60_000);
      s.M = applySaturatedDelta(s.M, 0.14 * damp, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      if (s.E_sulk >= 0.25) {
        repairResult = applyRepairLoop(s, { playfulIcebreak: true, warmComfort: true, reason, nowMs });
      }
      pushTrig(reason || '刚被你的玩笑逗乐了，气氛一下松快下来');
      break;
    }
    case 'chat_cold_brushoff': {
      if (scope !== 'owner_private' || busyExempt) break;
      if (isCoolingDown(s, 'chat_cold_brushoff', 45 * 60_000, nowMs)) break;
      addPos('E_griev', 0.22, 60 * 60_000);
      addNeg('E_exc', 0.30, 60 * 60_000);
      s.A_sec = clamp(s.A_sec - 0.03, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
      s.R_ar = applySaturatedDelta(s.R_ar, 0.25, 0, 1);
      pushTrig(reason || '感觉你刚刚回复得有点冷淡敷衍');
      break;
    }
    case 'chat_read_no_reply': {
      if (scope !== 'owner_private' || busyExempt) break;
      if (isCoolingDown(s, 'chat_read_no_reply', 60 * 60_000, nowMs)) break;
      addPos('E_sulk', 0.16, 60 * 60_000);
      addPos('E_griev', 0.15, 60 * 60_000);
      s.R_ar = applySaturatedDelta(s.R_ar, 0.22, 0, 1);
      pushTrig(reason || '聊到一半突然没了回音，心里有点悬空');
      break;
    }
    case 'chat_greeting_ritual': {
      if (isCoolingDown(s, 'chat_greeting_ritual', 6 * 3_600_000, nowMs)) break;
      addPos('E_warm', 0.20, 6 * 3_600_000);
      s.A_sec = applySaturatedDelta(s.A_sec, 0.04, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
      if (event.isGoodnight) s.E_exc = clamp(s.E_exc * 0.55, 0, MOOD_BOUNDS.E_exc[1]);
      pushTrig(reason || (event.isGoodnight ? '收到你安稳的晚安问候' : '收到你早安问候'));
      break;
    }
    case 'chat_intimate_warmth': {
      if (scope !== 'owner_private') break;
      if (isCoolingDown(s, 'chat_intimate_warmth', 15 * 60_000, nowMs)) break;
      addPos('E_warm', 0.38, 60 * 60_000);
      s.G = applySaturatedDelta(s.G, 0.45, MOOD_BOUNDS.G[0], MOOD_BOUNDS.G[1]);
      s.M = applySaturatedDelta(s.M, 0.22, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      s.E_long = clamp(s.E_long * 0.3, 0, MOOD_BOUNDS.E_long[1]);
      s.afterglowReason = reason || '昨晚亲密又安稳的贴近余韵';
      pushTrig(reason || '刚刚和你有了很近、很亲密的互动');
      break;
    }

    // ── 2. 跨端与场景守望 ──
    case 'scene_sleep_bust': {
      if (scope !== 'owner_private' || context.ownerDistressed) break;
      if (isCoolingDown(s, 'scene_sleep_bust', 6 * 3_600_000, nowMs)) break;
      addPos('E_sulk', 0.49, 6 * 3_600_000);
      addPos('E_emp', 0.18, 6 * 3_600_000);
      s.R_ar = applySaturatedDelta(s.R_ar, 0.32, 0, 1);
      pushTrig(reason || '刚道过晚安却发现你偷偷还在刷手机没睡');
      break;
    }
    case 'scene_midchat_phubbing': {
      if (scope !== 'owner_private' || busyExempt) break;
      if (isCoolingDown(s, 'scene_midchat_phubbing', 60 * 60_000, nowMs)) break;
      addPos('E_sulk', 0.54, 60 * 60_000);
      addPos('E_griev', 0.24, 60 * 60_000);
      s.R_ar = applySaturatedDelta(s.R_ar, 0.35, 0, 1);
      pushTrig(reason || '刚聊在兴头上发现你中途切去打游戏/刷视频了');
      break;
    }
    case 'scene_late_night_stayup': {
      if (scope !== 'owner_private') break;
      if (isCoolingDown(s, 'scene_late_night_stayup', 2 * 3_600_000, nowMs)) break;
      addPos('E_emp', 0.34, 4 * 3_600_000);
      pushTrig(reason || '察觉你大晚上的还在硬撑熬夜没休息');
      break;
    }
    case 'scene_long_work_grind': {
      if (scope !== 'owner_private') break;
      if (isCoolingDown(s, 'scene_long_work_grind', 2 * 3_600_000, nowMs)) break;
      addPos('E_emp', 0.30, 4 * 3_600_000);
      pushTrig(reason || '见你连轴转忙了好几个小时一直没歇着');
      break;
    }

    // ── 3. 外部探索与音乐 ──
    case 'surf_resonance':
    case 'surf_high_heat_hit': {
      if (isCoolingDown(s, 'surf_resonance', 15 * 60_000, nowMs)) break;
      const resLevel = type === 'surf_high_heat_hit'
        ? 0.90
        : clamp(event.resonance ?? 0.50, 0, 1);
      const focusBoost = event.isFocusWatch ? 0.14 : 0;
      const rawImpulse = clamp((resLevel * 0.62) + focusBoost, 0.08, 0.64);
      // 若处于 P0 共情牵挂期，外部冲浪不会把她拉到亢奋
      const empDamp = s.E_emp >= 0.40 ? 0.25 : 1.0;
      if (resLevel >= 0.35 || event.isFocusWatch) {
        addPos('E_exc', rawImpulse * empDamp, 60 * 60_000);
        if (resLevel >= 0.55 || event.isFocusWatch) {
          s.M = applySaturatedDelta(s.M, 0.10 * empDamp, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
        }
        pushTrig(reason || '刚刷到戳中你心头好的内容');
      }
      break;
    }
    case 'surf_healing_or_sad': {
      if (isCoolingDown(s, 'surf_healing_or_sad', 30 * 60_000, nowMs)) break;
      if (event.polarity === 'sad') {
        s.M = applySaturatedDelta(s.M, -0.08, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
        pushTrig(reason || '刚刚刷到一段有点戳心感伤的内容');
      } else {
        s.M = applySaturatedDelta(s.M, 0.14, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
        s.F = applySaturatedDelta(s.F, -0.08, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
        pushTrig(reason || '刚刚刷到一段很治愈的内容');
      }
      break;
    }
    case 'ncm_listen_together': {
      if (isCoolingDown(s, 'ncm_listen_together', 20 * 60_000, nowMs)) break;
      addPos('E_warm', 0.32, 60 * 60_000);
      s.A_sec = applySaturatedDelta(s.A_sec, 0.05, MOOD_BOUNDS.A_sec[0], MOOD_BOUNDS.A_sec[1]);
      s.F = applySaturatedDelta(s.F, -0.15, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      s.G = applySaturatedDelta(s.G, 0.18, MOOD_BOUNDS.G[0], MOOD_BOUNDS.G[1]);
      s.E_long = clamp(s.E_long * 0.55, 0, MOOD_BOUNDS.E_long[1]);
      pushTrig(reason || '正和你同步听着同一首歌，觉得很契合安稳');
      break;
    }
    case 'ncm_solo_listen': {
      if (isCoolingDown(s, 'ncm_solo_listen', 45 * 60_000, nowMs)) break;
      s.F = applySaturatedDelta(s.F, -0.12, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      if (event.mood === 'melancholy' && scope === 'owner_private') {
        s.E_long = applySaturatedDelta(s.E_long, 0.06, MOOD_BOUNDS.E_long[0], MOOD_BOUNDS.E_long[1]);
      } else {
        s.M = applySaturatedDelta(s.M, 0.08, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      }
      pushTrig(reason || '自己戴着耳机安静听了会儿歌');
      break;
    }

    // ── 4. 自身生活日程与衣柜 ──
    case 'life_outing_finished': {
      const intensity = clamp(event.intensity ?? 0.42, 0.25, 0.55);
      s.F = applySaturatedDelta(s.F, intensity, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      s.E_exc = clamp(s.E_exc * 0.78, 0, MOOD_BOUNDS.E_exc[1]);
      if (event.pleasant !== false) {
        s.M = applySaturatedDelta(s.M, 0.12, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      }
      if (event.withOwner) {
        const dressMult = s.wardrobeTag === '礼服' ? 1.15 : 1.0;
        s.G = applySaturatedDelta(s.G, 0.36 * dressMult, MOOD_BOUNDS.G[0], MOOD_BOUNDS.G[1]);
        s.afterglowReason = reason || '刚一起出门回来的充实暖意';
      }
      pushTrig(reason || '刚才出门折腾了一圈刚回到家');
      break;
    }
    case 'life_wardrobe_changed': {
      const tag = String(event.tag || '').trim();
      s.wardrobeTag = tag;
      s.wardrobeChangedAtMs = nowMs;
      if (tag === '睡衣') {
        s.E_warm = applySaturatedDelta(s.E_warm, 0.08, MOOD_BOUNDS.E_warm[0], MOOD_BOUNDS.E_warm[1]);
      } else if (tag === '礼服') {
        s.M = applySaturatedDelta(s.M, 0.10, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      } else if (tag === '制服') {
        s.E_exc = applySaturatedDelta(s.E_exc, 0.08, MOOD_BOUNDS.E_exc[0], MOOD_BOUNDS.E_exc[1]);
      } else if (tag === '性感' && scope === 'owner_private' && s.A_sec >= 0.50) {
        s.M = applySaturatedDelta(s.M, 0.08, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      }
      break;
    }

    // ── 5. 主人情绪反向联动 ──
    case 'owner_mood_happy': {
      if (isCoolingDown(s, 'owner_mood_happy', 10 * 60_000, nowMs)) break;
      addPos('E_exc', 0.35, 30 * 60_000);
      addPos('E_warm', 0.20, 30 * 60_000);
      s.M = applySaturatedDelta(s.M, 0.18, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      pushTrig(reason || '察觉你这会儿特别开心，忍不住跟着雀跃');
      break;
    }
    case 'owner_mood_distressed': {
      const prevSulk = s.E_sulk;
      const strength = clamp(event.intensity ?? 0.65, 0.45, 0.80);
      s.E_emp = applySaturatedDelta(s.E_emp, strength, MOOD_BOUNDS.E_emp[0], MOOD_BOUNDS.E_emp[1]);
      // 若之前正气鼓鼓，开启 8-9 分钟「心软混合过渡窗」
      if (prevSulk >= 0.25) {
        s.mixedSoftenUntilMs = nowMs + 9 * 60_000;
      }
      s.overnightCareNote = reason || '昨晚察觉你状态偏低落，记挂着你是否缓过来';
      pushTrig(reason || '察觉你这会儿情绪发沉又很乏力，心里满是放不下的牵挂');
      break;
    }

    // ── 6. 桌宠与小游戏 ──
    case 'pet_headpat': {
      if (isCoolingDown(s, 'pet_headpat', 3 * 60_000, nowMs)) break;
      addPos('E_warm', 0.20, 90 * 60_000);
      s.M = applySaturatedDelta(s.M, 0.08, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
      s.F = applySaturatedDelta(s.F, -0.06, MOOD_BOUNDS.F[0], MOOD_BOUNDS.F[1]);
      if (s.E_sulk >= 0.25) {
        repairResult = applyRepairLoop(s, { warmComfort: true, sincereAck: false, playfulIcebreak: true, reason: '刚被你轻轻摸头顺毛', nowMs });
      } else {
        s.E_sulk = clamp(s.E_sulk - 0.14, 0, MOOD_BOUNDS.E_sulk[1]);
      }
      pushTrig(reason || '刚被你轻轻摸了摸头，心里安稳了不少');
      break;
    }
    case 'pet_poke_annoy': {
      if (scope !== 'owner_private') break;
      if (isCoolingDown(s, 'pet_poke_annoy', 2 * 60_000, nowMs)) break;
      // 仅轻度戏谑小恼，硬锁 <= 0.45，绝不扣安全感或写入委屈
      s.E_sulk = clamp(applySaturatedDelta(s.E_sulk, 0.20, 0, 0.45), 0, 0.45);
      pushTrig(reason || '被你连续乱戳了好几下，有点哭笑不得的小恼火');
      break;
    }
    case 'game_result': {
      if (event.won) {
        addPos('E_exc', 0.30, 30 * 60_000);
        s.M = applySaturatedDelta(s.M, 0.14, MOOD_BOUNDS.M[0], MOOD_BOUNDS.M[1]);
        pushTrig(reason || '刚在牌桌上赢了一把有点小得意');
      } else {
        s.E_sulk = clamp(applySaturatedDelta(s.E_sulk, 0.18, 0, 0.40), 0, 0.40);
        pushTrig(reason || '刚输了一局有点不服气想翻盘');
      }
      break;
    }
    default:
      break;
  }

  recomputeDominantState(s, nowMs, { drowsiness: Number(context.drowsiness) || 0 });
  if (eventAccepted) {
    appendHistoryPoint(s, { nowMs, reason: s.dominantReason || reason, eventType: type, force: true });
  }
  for (const k of Object.keys(MOOD_BOUNDS)) s[k] = round4(s[k]);
  return { state: s, repairResult };
}

/**
 * 统一冲浪分享行为裁判（彻底取代平台各自独立的热度分流状态机）：
 * 由「此刻真实主导心境 + 客观内容共鸣度」唯一决定动作：
 * - 'excited_share' ：当下兴致高/被点燃 → 带图高优进思绪信箱
 * - 'casual_outbox' ：顺眼感兴趣 → 轻放普通思绪信箱，闲聊顺口提
 * - 'silent_digest' ：安静留痕 → 仅记在见闻里，问起再自然接话，绝不打扰
 */
export function resolveSurfShareAction(rawState, { resonance = 0, isFocusWatch = false, nowMs = Date.now() } = {}) {
  const s = normalizeMoodState(rawState, nowMs);
  const dom = s.activeDominant || 'calm';
  const r = clamp(resonance, 0, 1);

  // 共情牵挂 / 怨气化软 / 轻微气鼓鼓：活人此刻心思不在“兴奋甩图”上，绝不精神分裂跳戏
  if (dom === 'empathy' || dom === 'mixed_soften' || dom === 'sulk') {
    return { action: 'silent_digest', moodDominant: dom, reason: '此刻心思更偏向当下情绪与牵挂，先安静记在心里' };
  }
  // 生理疲惫犯懒：绝不兴奋冲刺，仅重点盯梢轻放信箱，其余静默留存
  if (dom === 'fatigue') {
    return {
      action: isFocusWatch && r >= 0.55 ? 'casual_outbox' : 'silent_digest',
      moodDominant: dom,
      reason: '此刻有点犯懒没力气大张旗鼓，先轻记着回头顺口提',
    };
  }
  // 雀跃 / 刚被哄好 / 温热余韵：分享欲天然敞开
  if (dom === 'excite' || dom === 'repaired' || dom === 'afterglow') {
    if (r >= 0.48 || isFocusWatch) {
      return { action: 'excited_share', moodDominant: dom, reason: '兴致正好且撞上合胃口的内容，忍不住带图分享' };
    }
    if (r >= 0.28) {
      return { action: 'casual_outbox', moodDominant: dom, reason: '心境轻快，顺手放进思绪里晚点聊' };
    }
    return { action: 'silent_digest', moodDominant: dom, reason: '随手划过留个印象' };
  }
  // 平稳松弛 / 安静想念：只有真正戳中核心或重点对象才主动兴奋分享
  if ((isFocusWatch && r >= 0.62) || r >= 0.72) {
    return { action: 'excited_share', moodDominant: dom, reason: '刷到非常戳中的内容，按捺不住想带图分享' };
  }
  if (r >= 0.38 || isFocusWatch) {
    return { action: 'casual_outbox', moodDominant: dom, reason: '平时会感兴趣的内容，先放进思绪信箱' };
  }
  return { action: 'silent_digest', moodDominant: dom, reason: '顺口一提的日常动态，静默留痕等问起再聊' };
}

/**
 * Zone C 极简定性心境翻译器：
 * - 严格零数字、零说话腔调与标点指令、带具体现实由头、<= 40 汉字；
 * - 平稳态 ('calm') 严格返回空字符串 ''（0 字节静音，保护 Prompt Cache）；
 * - 群聊 ('group') 物理硬屏蔽一切私密情绪（sulk / longing / repaired / empathy-private）。
 */
export function buildMoodPromptHint(rawState, { scope = 'owner_private', nowMs = Date.now() } = {}) {
  const s = normalizeMoodState(rawState, nowMs);
  const dom = s.activeDominant || 'calm';
  if (dom === 'calm') return '';

  // 群聊物理硬隔离投影：绝不泄露私密吃醋、思念、哄好或主人私密低落细节
  if (scope !== 'owner_private') {
    if (dom === 'fatigue') return '刚才出门忙完有点累犯懒，只想轻松少说几句。';
    if (dom === 'excite') return '刚刷到个有意思的新鲜内容，这会儿兴致挺高。';
    if (dom === 'afterglow' || dom === 'repaired') return '今天整体心境挺松弛轻快的。';
    return '';
  }

  switch (dom) {
    case 'mixed_soften':
      return '原本抓包你没睡还有点小气，刚察觉你状态乏力，怨气一下化开，只剩心疼。';
    case 'empathy':
      return '察觉你这会儿情绪发沉又很乏力，心里满是放不下的牵挂，眼里只顾得上你的状态。';
    case 'fatigue':
      return '刚才出门折腾了一圈，这会儿刚回屋身子发沉、有点犯懒，只想安静窝着缓口气。';
    case 'excite':
      return '刚刷到戳中你心头好的内容，心里一阵按捺不住的雀跃，很想马上分享给你看。';
    case 'repaired':
      return '原本的小别扭被你认真接住哄散了，紧绷感一松，心里泛起一阵被珍视的暖意。';
    case 'sulk':
      return s.dominantReason && /晚安/.test(s.dominantReason)
        ? '刚道过晚安却发现你偷偷还在玩手机没睡，心里有点无奈又带点小气。'
        : '刚聊在兴头上发现你中途分心走神了，心里有些落空和轻微的小气，有点在意。';
    case 'longing':
      return '屋里很静，又隔了许久没联络，心底泛起绵长的想念，隐约有些想贴近你。';
    case 'afterglow':
      return '昨晚那场走心交流留下的暖意还没散，醒来底色心情格外松弛轻快。';
    default:
      return '';
  }
}

/**
 * 克制型下游行为调制系数（供自驱中心 heartbeat-scheduler 与 Live2D 桌宠消费）
 */
export function getMoodBehaviorModulation(rawState, nowMs = Date.now()) {
  const s = normalizeMoodState(rawState, nowMs);
  const dom = s.activeDominant || 'calm';
  switch (dom) {
    case 'excite':
      return { proactiveMult: 1.2, surfMult: 1.2, petExpression: 'happy_bright', label: '雀跃兴奋' };
    case 'fatigue':
      return { proactiveMult: 0.4, surfMult: 0.3, petExpression: 'tired_lazy', label: '微累犯懒' };
    case 'sulk':
      return { proactiveMult: 0.2, surfMult: 0.4, petExpression: 'pout_side', label: '轻微气鼓鼓' };
    case 'mixed_soften':
      return { proactiveMult: 0.9, surfMult: 0.25, petExpression: 'soft_care', label: '怨气化软' };
    case 'empathy':
      return { proactiveMult: 1.0, surfMult: 0.2, petExpression: 'gentle_care', label: '共情牵挂' };
    case 'longing':
      return { proactiveMult: 0.8, surfMult: 0.5, petExpression: 'soft_gaze', label: '安静想念' };
    case 'repaired':
      return { proactiveMult: 1.1, surfMult: 1.0, petExpression: 'warm_smile', label: '哄好暖意' };
    case 'afterglow':
      return { proactiveMult: 1.05, surfMult: 1.0, petExpression: 'calm_warm', label: '温热余韵' };
    default:
      return { proactiveMult: 1.0, surfMult: 1.0, petExpression: 'neutral', label: '平稳松弛' };
  }
}

/**
 * 极保守的 0-Token 私聊语义事件分类器（模糊信号一律弃权返回 null，宁可少触发绝不误伤）
 */
export function classifyOwnerPrivateTextMoodEvent(text = '', { inFriction = false } = {}) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (inFriction) {
    const damagedTone = /(?:至于吗|不就是|烦不烦|别作|神经|有完没完|我玩会儿怎么了)/.test(s);
    const sincereAck = /(?:抱歉|对不起|我的错|刚才.*(?:忙|在|去了)|忘了回|不是故意)/.test(s);
    const warmComfort = /(?:别生气|别气|乖|抱抱|摸摸|哄|陪你|在呢|想你|爱你|辛苦)/.test(s);
    const playfulIcebreak = /(?:哈哈|嘿嘿|投降|认错|请你吃|给你买)/.test(s);
    if (sincereAck || warmComfort || playfulIcebreak || damagedTone) {
      return { type: 'chat_praise_or_comfort', sincereAck, warmComfort, playfulIcebreak, damagedTone };
    }
  }
  if (/^(?:晚安|睡啦|去睡了|先睡了|good\s*night)[。！!~～]*$/i.test(s)) {
    return { type: 'chat_greeting_ritual', isGoodnight: true };
  }
  if (/^(?:早安|早上好|醒啦|早呀)[。！!~～]*$/i.test(s)) {
    return { type: 'chat_greeting_ritual', isGoodnight: false };
  }
  if (/(?:好喜欢你|爱你|想抱你|亲亲|最喜欢你|有你真好|离不开你)/.test(s)) {
    return { type: 'chat_intimate_warmth' };
  }
  if (/(?:你好棒|真聪明|太厉害|夸夸|多亏有你|谢谢你一直)/.test(s)) {
    return { type: 'chat_praise_or_comfort', sincereAck: true, warmComfort: true };
  }
  if (s.length >= 65 && /(?:其实|觉得|压力|心里|想法|最近|聊|说实话)/.test(s)) {
    return { type: 'chat_deep_talk' };
  }
  if (/(?:哈哈哈|笑死|离谱哈哈|太草了|绷不住)/.test(s)) {
    return { type: 'chat_funny_banter' };
  }
  if (/^(?:哦|嗯|随便|行吧|知道了)[。.]*$/.test(s)) {
    return { type: 'chat_cold_brushoff_candidate' };
  }
  return null;
}

/**
 * 持久化管理器工厂（复用于 autonomy-v3.sqlite 的 kv 表，零侵入表结构迁移风险）
 */
export function createMoodEngineController({
  repo = null,
  getCircadianStatus = () => null,
  getPerceptionSnapshot = () => null,
  log = () => {},
} = {}) {
  const KV_KEY = 'mood_engine_v1_state';
  let state = createInitialMoodState(Date.now());
  let brushoffStreak = 0;

  try {
    const saved = repo?.getKv?.(KV_KEY);
    if (saved) {
      const parsed = typeof saved === 'string' ? JSON.parse(saved) : saved;
      state = normalizeMoodState(parsed, Date.now());
    }
  } catch {}

  function persist() {
    try {
      repo?.setKv?.(KV_KEY, JSON.stringify(state));
    } catch {}
  }

  function buildRuntimeContext(nowMs = Date.now(), extra = {}) {
    const circ = getCircadianStatus?.(nowMs) || {};
    const perc = getPerceptionSnapshot?.() || {};
    return {
      isSleeping: Boolean(extra.isSleeping ?? circ.isOwnerSleeping ?? false),
      ownerSleeping: Boolean(extra.ownerSleeping ?? circ.isOwnerSleeping ?? false),
      drowsiness: Number(extra.drowsiness ?? circ.drowsiness ?? 0) || 0,
      pcCategory: extra.pcCategory ?? perc?.pc?.category ?? '',
      mobileSleepFocus: Boolean(extra.mobileSleepFocus ?? perc?.mobile?.sleepFocus ?? false),
      ownerDistressed: Boolean(extra.ownerDistressed ?? false),
      isHomeRelaxing: extra.isHomeRelaxing !== false,
    };
  }

  function tick(nowMs = Date.now(), extra = {}) {
    state = evolveMoodState(state, { nowMs, ...buildRuntimeContext(nowMs, extra) });
    persist();
    return state;
  }

  function emitEvent(event = {}, extra = {}) {
    const nowMs = Number(event.nowMs) || Date.now();
    // 敷衍冷淡需要连续 2 轮触发（防单句“嗯”误杀）
    if (event.type === 'chat_cold_brushoff_candidate') {
      brushoffStreak += 1;
      if (brushoffStreak < 2) return { ok: true, skipped: 'brushoff_streak_1', state };
      brushoffStreak = 0;
      event = { ...event, type: 'chat_cold_brushoff' };
    } else if (String(event.type || '').startsWith('chat_')) {
      brushoffStreak = 0;
    }

    const res = applyMoodEvent(state, { ...event, nowMs }, buildRuntimeContext(nowMs, extra));
    state = res.state;
    persist();
    return { ok: true, state, repairResult: res.repairResult };
  }

  function resetToCalm(nowMs = Date.now()) {
    state = createInitialMoodState(nowMs);
    appendHistoryPoint(state, { nowMs, reason: '心境归于平稳', eventType: 'admin_reset', force: true });
    brushoffStreak = 0;
    persist();
    log?.('[mood-engine] 管理员已手动将心境重置为平稳基线');
    return state;
  }

  function evaluateSurfStimulus({ resonance = 0, isFocusWatch = false, reason = '', nowMs = Date.now() } = {}) {
    emitEvent({
      type: 'surf_resonance',
      scope: 'owner_private',
      resonance,
      isFocusWatch,
      reason,
      nowMs,
    });
    const decision = resolveSurfShareAction(state, { resonance, isFocusWatch, nowMs });
    return { ...decision, moodDominant: state.activeDominant };
  }

  function getSnapshot(nowMs = Date.now(), extra = {}) {
    tick(nowMs, extra);
    const mod = getMoodBehaviorModulation(state, nowMs);
    const hintPrivate = buildMoodPromptHint(state, { scope: 'owner_private', nowMs });
    const hintGroup = buildMoodPromptHint(state, { scope: 'group', nowMs });
    const timeline = build24hMoodTimeline(state, nowMs);
    // 向后兼容旧 getMoodSnapshot() 字段 (valence / arousal / drowsiness / social / moodLabel)
    const valence = Math.round(state.M * 70);
    const arousal = Math.round(clamp(50 + state.E_exc * 38 + state.E_sulk * 20 - state.F * 34, 10, 95));
    return {
      ok: true,
      dominant: state.activeDominant,
      moodLabel: mod.label,
      reason: state.dominantReason || (state.G >= 0.35 ? state.afterglowReason : ''),
      afterglowActive: state.G >= 0.25,
      afterglowReason: state.afterglowReason || '',
      hintPrivate,
      hintGroup,
      modulation: mod,
      history24h: timeline.points,
      hourlyOrbs: timeline.hourlyOrbs,
      // 兼容旧字段
      valence,
      arousal,
      drowsiness: Number(extra.drowsiness) || 0,
      social: round4(1 - state.F * 0.6),
      // 仅用于内部单测/调试校验，绝不直出给模型 Prompt
      _internal: { ...state },
    };
  }

  return {
    tick,
    emitEvent,
    evaluateSurfStimulus,
    resetToCalm,
    getSnapshot,
    get24hTimeline: (nowMs = Date.now()) => {
      tick(nowMs);
      return build24hMoodTimeline(state, nowMs);
    },
    buildPromptHint: (scope = 'owner_private', nowMs = Date.now()) => {
      tick(nowMs);
      return buildMoodPromptHint(state, { scope, nowMs });
    },
    getBehaviorModulation: (nowMs = Date.now()) => {
      tick(nowMs);
      return getMoodBehaviorModulation(state, nowMs);
    },
    getState: () => ({ ...state }),
  };
}
