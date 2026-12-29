/**
 * 昼夜作息过渡与北京时间日期纯工具函数 (src/circadian-phase.js)
 *
 * 从旧 companion-state.js 与 agy-daily-schedule.js 抽离的零状态纯函数模块，
 * 供自驱 v3、主动搭话分类器、Live2D 桌宠生态联动及 HTTP 路由复用。
 */

export const CIRCADIAN_PHASES = Object.freeze(['waking', 'awake', 'drowsy', 'sleeping']);

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function getBeijingClock(nowMs = Date.now()) {
  const d = new Date(nowMs + 8 * 3600_000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

export function getBeijingParts(nowMs = Date.now(), offsetDays = 0) {
  const targetMs = nowMs + 8 * 3600_000 + (Number(offsetDays) || 0) * 86_400_000;
  const d = new Date(targetMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const dow = d.getUTCDay();
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const isWeekend = dow === 0 || dow === 6;
  return {
    dateStr,
    timeStr,
    hour,
    minute,
    dow,
    weekdayLabel: WEEKDAYS_ZH[dow] || '今天',
    isWeekend,
  };
}

function normDayMin(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return ((Math.round(n) % 1440) + 1440) % 1440;
}

function circularForwardMinutes(fromMin, toMin) {
  return ((toMin - fromMin) % 1440 + 1440) % 1440;
}

function isMinuteInCircularWindow(min, startMin, endMin) {
  if (startMin === endMin) return false;
  if (startMin < endMin) return min >= startMin && min < endMin;
  return min >= startMin || min < endMin;
}

function smoothStep01(t) {
  const x = Math.min(1, Math.max(0, Number(t) || 0));
  return Math.round((x * x * (3 - 2 * x)) * 1000) / 1000;
}

/**
 * 连续三态昼夜作息过渡计算（起床迷糊 waking ↔ 白昼清醒 awake ↔ 睡前犯困 drowsy + 熟睡半梦半醒 sleeping）：
 * - 支持显式休眠状态 (`isSleeping`) 与真实刚醒时间戳 (`lastWokeUpAt`) 覆盖固定钟点；
 * - 采用 Hermite S 曲线 (`3t^2 - 2t^3`) 平滑输出唤醒进度 `wakeProgress (0..1)` 与困意系数 `drowsiness (0..1)`。
 */
export function resolveCircadianPhase(nowMs = Date.now(), {
  sleepWindow = null,
  isSleeping = false,
  lastWokeUpAt = 0,
  wakeTransitionMin = 45,
  bedtimeTransitionMin = 60,
  awakeGuardActive = false,
  awakeHours = null,
} = {}) {
  const safeWakeSpan = Math.max(10, Math.min(180, Number(wakeTransitionMin) || 45));
  const safeBedSpan = Math.max(15, Math.min(180, Number(bedtimeTransitionMin) || 60));
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();

  if (isSleeping === true) {
    return {
      phase: 'sleeping',
      subPhase: 'asleep_woken',
      label: '半梦半醒',
      drowsiness: 1,
      wakeProgress: 0,
      arousalOffset: -22,
      shortHint: '睡梦中被叫醒，揉眼软糯简短',
      promptHint: '正缩在被窝睡梦中被叫醒，迷迷糊糊揉着眼睛、语气软糯简短，不写长段分析',
      source: 'explicit_sleep',
    };
  }

  const wokeAt = Number(lastWokeUpAt) || 0;
  if (wokeAt > 0 && ts >= wokeAt && (ts - wokeAt) < safeWakeSpan * 60_000) {
    const elapsedMin = (ts - wokeAt) / 60_000;
    const wakeProgress = smoothStep01(elapsedMin / safeWakeSpan);
    const drowsiness = Math.round((1 - wakeProgress) * 1000) / 1000;
    const isEarly = wakeProgress < 0.48;
    return {
      phase: 'waking',
      subPhase: isEarly ? 'just_woke' : 'warming_up',
      label: isEarly ? '刚醒迷糊' : '醒神缓劲',
      drowsiness,
      wakeProgress,
      arousalOffset: Math.round(-18 * drowsiness),
      shortHint: isEarly ? '刚醒脑子懵，软糯慢半拍' : '起床醒神中，语气慵懒松弛',
      promptHint: isEarly
        ? '刚睡醒脑子还有点懵，字句软糯慢半拍、带点揉眼睛赖床感'
        : '刚起床正慢慢缓过劲来，语气慵懒松弛、自然舒展',
      source: 'explicit_wakeup',
    };
  }

  // 动态作息 12h 清醒硬护栏：主人清醒不足 12h 时，绝不按静态挂钟进入犯困/睡眠态
  if (awakeGuardActive === true) {
    const hLabel = Number.isFinite(Number(awakeHours)) ? `（主人仅清醒 ${Number(awakeHours).toFixed(1)}h）` : '';
    return {
      phase: 'awake',
      subPhase: 'dynamic_awake_guard',
      label: '同步清醒活跃',
      drowsiness: 0,
      wakeProgress: 1,
      arousalOffset: 6,
      shortHint: `精力在线${hLabel}，不犯困不催睡`,
      promptHint: `当前与主人同步处于清醒活跃期${hLabel}，保持自然清醒状态，严禁犯困打盹或催主人睡觉`,
      source: 'dynamic_circadian_guard',
    };
  }

  const clock = getBeijingClock(ts);
  const hasCustomWindow = Boolean(
    sleepWindow
    && Number.isFinite(Number(sleepWindow.sleepStartMin))
    && Number.isFinite(Number(sleepWindow.sleepEndMin))
    && Number(sleepWindow.sleepStartMin) !== Number(sleepWindow.sleepEndMin),
  );
  const sleepStartMin = hasCustomWindow ? normDayMin(sleepWindow.sleepStartMin, 30) : 30;
  const sleepEndMin = hasCustomWindow ? normDayMin(sleepWindow.sleepEndMin, 450) : 450;
  const curMin = clock.totalMinutes;

  if (isMinuteInCircularWindow(curMin, sleepStartMin, sleepEndMin)) {
    return {
      phase: 'sleeping',
      subPhase: 'deep_night_sleep',
      label: '半梦半醒',
      drowsiness: 1,
      wakeProgress: 0,
      arousalOffset: -22,
      shortHint: '睡梦中被叫醒，揉眼软糯简短',
      promptHint: '处于休息熟睡时段被叫醒，迷迷糊糊揉着眼睛、语气软糯简短',
      source: hasCustomWindow ? 'custom_schedule' : 'default_clock',
    };
  }

  const minsAfterWake = circularForwardMinutes(sleepEndMin, curMin);
  if (minsAfterWake >= 0 && minsAfterWake < safeWakeSpan) {
    const wakeProgress = smoothStep01(minsAfterWake / safeWakeSpan);
    const drowsiness = Math.round((1 - wakeProgress) * 1000) / 1000;
    const isEarly = wakeProgress < 0.48;
    return {
      phase: 'waking',
      subPhase: isEarly ? 'just_woke' : 'warming_up',
      label: isEarly ? '刚醒迷糊' : '醒神缓劲',
      drowsiness,
      wakeProgress,
      arousalOffset: Math.round(-18 * drowsiness),
      shortHint: isEarly ? '刚醒脑子懵，软糯慢半拍' : '起床醒神中，语气慵懒松弛',
      promptHint: isEarly
        ? '刚到起床点脑子还有点懵，字句软糯慢半拍、带点赖床感'
        : '起床后正慢慢醒神，语气慵懒松弛',
      source: hasCustomWindow ? 'custom_schedule' : 'default_clock',
    };
  }

  const minsBeforeSleep = circularForwardMinutes(curMin, sleepStartMin);
  if (minsBeforeSleep > 0 && minsBeforeSleep <= safeBedSpan) {
    const drowsiness = smoothStep01(1 - minsBeforeSleep / safeBedSpan);
    const wakeProgress = Math.round((1 - drowsiness) * 1000) / 1000;
    const isHeavy = drowsiness >= 0.52;
    return {
      phase: 'drowsy',
      subPhase: isHeavy ? 'heavy_drowsy' : 'mild_drowsy',
      label: isHeavy ? '眼皮打架' : '夜深微困',
      drowsiness,
      wakeProgress,
      arousalOffset: Math.round(-18 * drowsiness),
      shortHint: isHeavy ? '困得眼皮打架，回复短促软糯' : '夜深有点微困，说话轻软松弛',
      promptHint: isHeavy
        ? '临近入睡困得眼皮打架想钻被窝，打着哈欠回复短促软糯、不展开长文'
        : '夜深开始泛起困意，精力回落、说话轻软慢悠悠',
      source: hasCustomWindow ? 'custom_schedule' : 'default_clock',
    };
  }

  const bedWindowStart = normDayMin(sleepStartMin - safeBedSpan, 0);
  if (hasCustomWindow && sleepStartMin > 90 && sleepStartMin <= 420 && isMinuteInCircularWindow(curMin, 30, bedWindowStart)) {
    const span = Math.max(1, circularForwardMinutes(30, bedWindowStart));
    const pos = circularForwardMinutes(30, curMin);
    const drowsiness = Math.round((0.2 + 0.25 * Math.min(1, pos / span)) * 1000) / 1000;
    return {
      phase: 'drowsy',
      subPhase: 'late_night_chill',
      label: '熬夜微困',
      drowsiness,
      wakeProgress: Math.round((1 - drowsiness) * 1000) / 1000,
      arousalOffset: Math.round(-14 * drowsiness),
      shortHint: '深夜熬夜微困，语气松弛轻软',
      promptHint: '已是深夜熬夜时段，带着一点慵懒微困感，说话轻软不端着',
      source: 'custom_schedule',
    };
  }

  return {
    phase: 'awake',
    subPhase: 'clear_awake',
    label: '清醒在线',
    drowsiness: 0,
    wakeProgress: 1,
    arousalOffset: 0,
    shortHint: '',
    promptHint: '',
    source: hasCustomWindow ? 'custom_schedule' : 'default_clock',
  };
}
