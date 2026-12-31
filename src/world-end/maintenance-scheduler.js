/**
 * 「世界的尽头 v2.0」Windows 三保险智能作息维护调度器 (src/world-end/maintenance-scheduler.js)
 *
 * 彻底解决两大现实痛点：
 * 1. 旧版记忆整理写死凌晨 03:30，正好撞上夜猫子主人高频活跃期；
 * 2. Windows 桌面端在主人真实睡眠谷底（如上午 06:00–13:00）常常已关机或休眠，纯靠中点定时必然漏跑。
 *
 * 三级调度优先级（全部按主人真实生物日切分，每天至多触发一次，绝不重复）：
 * - P1 手动定时覆盖：用户填写了每日固定时间 dailyDistillTime (HH:MM) 时，到点即跑（若关机错过则开机空闲补跑）；
 * - P2 睡眠谷底抢跑：未填固定时间时，优先在主人确认入睡后 45~120 分钟（趁电脑未休眠）抢跑，或在真实睡眠谷底且静默 >= 45m 时触发；
 * - P3 醒后/开机静默补跑：若上一个生物日因关机/休眠漏跑，在主人醒后 >= 15m 且当前空闲 >= 5m 时低优先级错峰补跑。
 */
import { computeBioDayKey, wrapHour24 } from './schema.js';

export function normalizeDailyTimeHHMM(raw = '') {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m) return '';
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function getBeijingClockParts(nowMs) {
  const d = new Date(Number(nowMs) + 8 * 3_600_000);
  return {
    dateStr: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    fractionalHour: d.getUTCHours() + d.getUTCMinutes() / 60,
    totalMin: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function isInHourWindow(h, startH, endH) {
  const x = wrapHour24(h);
  const s = wrapHour24(startH);
  const e = wrapHour24(endH);
  if (Math.abs(s - e) < 0.01) return false;
  if (s < e) return x >= s && x < e;
  return x >= s || x < e;
}

/**
 * 纯函数判定：当前时刻是否应当触发维护任务（便于确定性单元测试）。
 */
export function evaluateMaintenanceDecision({
  nowMs = Date.now(),
  dailyTimeHHMM = '',
  lastBioDayRan = '',
  circadian = null,
  lastOwnerMsgAtMs = 0,
  minCatchupIdleMin = 5,
} = {}) {
  const bioDayKey = computeBioDayKey(nowMs, circadian);
  const bj = getBeijingClockParts(nowMs);
  const cleanDaily = normalizeDailyTimeHHMM(dailyTimeHHMM);
  const idleMin = lastOwnerMsgAtMs > 0 ? Math.max(0, (nowMs - lastOwnerMsgAtMs) / 60_000) : 999;

  // P1: 用户显式配置每日固定时间（按自然日 YYYY-MM-DD 去重）
  if (cleanDaily) {
    const [hh, mm] = cleanDaily.split(':').map(Number);
    const targetMin = hh * 60 + mm;
    const calKey = `cal:${bj.dateStr}`;
    if (lastBioDayRan === calKey) {
      return { shouldRun: false, reason: 'already_ran_today_fixed', runKey: calKey };
    }
    if (bj.totalMin >= targetMin) {
      const diffMin = bj.totalMin - targetMin;
      // 准点窗口（<=20m）直接跑；错过窗口（例如开机后补跑）等主人空闲 >= 3m 静默补跑
      if (diffMin <= 20 || idleMin >= 3) {
        return {
          shouldRun: true,
          reason: diffMin <= 20 ? `fixed_time_${cleanDaily}` : `fixed_time_catchup_${cleanDaily}`,
          runKey: calKey,
        };
      }
      return { shouldRun: false, reason: 'fixed_catchup_waiting_idle', runKey: calKey };
    }
    return { shouldRun: false, reason: 'before_fixed_time', runKey: calKey };
  }

  // 自动对齐真实生物钟睡眠谷底（按 bioDayKey 去重）
  if (lastBioDayRan === bioDayKey) {
    return { shouldRun: false, reason: 'already_ran_bio_day', runKey: bioDayKey };
  }

  // P2a: 入睡确认后 45~120 分钟趁 Windows 电脑尚未休眠抢跑
  const isSleeping = Boolean(circadian?.isOwnerSleeping);
  const sleepEnterAt = Number(circadian?.lastSleepEnterAtMs) || 0;
  if (isSleeping && sleepEnterAt > 0) {
    const minsSinceSleep = (nowMs - sleepEnterAt) / 60_000;
    if (minsSinceSleep >= 45) {
      return { shouldRun: true, reason: 'sleep_confirmed_early_run', runKey: bioDayKey };
    }
  }

  // P2b: 处于真实学习的睡眠谷底窗口且静默 >= 45 分钟
  const sStart = Number(circadian?.learnedSleepStartHour);
  const sEnd = Number(circadian?.learnedSleepEndHour);
  if (Number.isFinite(sStart) && Number.isFinite(sEnd) && isInHourWindow(bj.fractionalHour, sStart, sEnd)) {
    if (idleMin >= 45) {
      return { shouldRun: true, reason: 'sleep_valley_idle_run', runKey: bioDayKey };
    }
    return { shouldRun: false, reason: 'in_valley_owner_still_chatting', runKey: bioDayKey };
  }

  // P3: Windows 睡眠/关机错过了睡眠谷底 -> 醒来 >= 15 分钟且当前空闲 >= minCatchupIdleMin 时错峰补跑
  const awakeHours = Number(circadian?.awakeHours) || 0;
  const hasPrevRun = Boolean(lastBioDayRan);
  if (hasPrevRun && lastBioDayRan !== bioDayKey && !isSleeping && awakeHours >= 0.25 && idleMin >= minCatchupIdleMin) {
    return { shouldRun: true, reason: 'windows_wake_catchup', runKey: bioDayKey };
  }

  return { shouldRun: false, reason: 'waiting_sleep_valley', runKey: bioDayKey };
}

export function createCircadianMaintenanceScheduler({
  getWorldEndConfig = () => ({}),
  isMemorySleepEnabled = () => true,
  getCircadianStatus = () => null,
  getLastOwnerMsgAtMs = () => 0,
  getLastRunKey = () => '',
  setLastRunKey = () => {},
  onRunWorldEndDistill = async () => {},
  onRunWorldEndRolling = null,
  shouldRunDriftCompare = null,
  onRunDriftCompare = null,
  onRunMemorySleep = async () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  let timer = null;
  let busy = false;

  async function tick(nowMs = now()) {
    if (busy) return { skipped: 'busy' };
    const weCfg = getWorldEndConfig() || {};
    const circ = getCircadianStatus?.(nowMs) || null;
    const lastOwnerMs = Number(getLastOwnerMsgAtMs?.()) || Number(circ?.lastOwnerMsgAtMs) || 0;
    const dailyTimeHHMM = normalizeDailyTimeHHMM(weCfg.dailyDistillTime || '');

    const results = { worldEnd: null, worldEndRolling: null, worldEndDrift: null, memorySleep: null };
    busy = true;
    try {
      // 1) 世界的尽头每日全景联合蒸馏（单次统一入口，内部已合一 QQ/外部流/抖音当日/App时长/待办/心情，并在到期时自动接力 3/7天对比）
      if (weCfg.enabled === true && weCfg.autoDistill === true) {
        const lastWe = getLastRunKey('world_end_maint');
        const decWe = evaluateMaintenanceDecision({
          nowMs,
          dailyTimeHHMM,
          lastBioDayRan: lastWe,
          circadian: circ,
          lastOwnerMsgAtMs: lastOwnerMs,
        });
        if (decWe.shouldRun) {
          setLastRunKey('world_end_maint', decWe.runKey, nowMs);
          log?.(`[world-end-sched] 触发智能每日全景蒸馏 (${decWe.reason}, key=${decWe.runKey})`);
          results.worldEnd = await onRunWorldEndDistill({ trigger: 'auto', reason: decWe.reason });
          if (typeof onRunWorldEndRolling === 'function' && results.worldEnd?.mode !== 'panorama') {
            try {
              results.worldEndRolling = await onRunWorldEndRolling({ trigger: 'auto', reason: decWe.reason });
            } catch (rErr) {
              log?.(`[world-end-sched] 长期增量待办/心情运行异常: ${rErr?.message ?? rErr}`);
            }
          }
          if (typeof shouldRunDriftCompare === 'function' && typeof onRunDriftCompare === 'function' && !results.worldEnd?.driftReport) {
            const driftInterval = Number(weCfg.driftCompareIntervalDays) === 3 ? 3 : 7;
            const driftDue = shouldRunDriftCompare({ intervalDays: driftInterval, nowMs });
            if (driftDue?.shouldRun) {
              try {
                log?.(`[world-end-sched] 触发 ${driftInterval} 天定时底色对比 (${driftDue.reason})`);
                results.worldEndDrift = await onRunDriftCompare({ intervalDays: driftInterval, trigger: 'auto' });
              } catch (dErr) {
                log?.(`[world-end-sched] 定时底色对比异常: ${dErr?.message ?? dErr}`);
              }
            }
          }
        }
      }

      // 2) 记忆 V3 夜间睡眠整理（即使 worldEnd 断电仍独立正常运转，共用真实睡眠谷底避免 03:30 撞车）
      if (isMemorySleepEnabled() !== false) {
        const lastMem = getLastRunKey('memory_sleep_maint');
        const decMem = evaluateMaintenanceDecision({
          nowMs,
          dailyTimeHHMM,
          lastBioDayRan: lastMem,
          circadian: circ,
          lastOwnerMsgAtMs: lastOwnerMs,
        });
        if (decMem.shouldRun) {
          setLastRunKey('memory_sleep_maint', decMem.runKey, nowMs);
          log?.(`[world-end-sched] 触发记忆 V3 睡眠谷底整理 (${decMem.reason}, key=${decMem.runKey})`);
          results.memorySleep = await onRunMemorySleep({ reason: decMem.reason, runKey: decMem.runKey });
        }
      }
    } catch (err) {
      log?.(`[world-end-sched] 智能维护调度异常: ${err?.message ?? err}`);
    } finally {
      busy = false;
    }
    return results;
  }

  function start(intervalMs = 5 * 60_000) {
    stop();
    timer = setInterval(() => { void tick().catch(() => {}); }, Math.max(30_000, Number(intervalMs) || 300_000));
    timer.unref?.();
    // 启动 90s 后做一次温和开机补跑检查（不拖慢冷启动）
    const bootProbe = setTimeout(() => { void tick().catch(() => {}); }, 90_000);
    bootProbe.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    tick,
    start,
    stop,
    evaluateMaintenanceDecision,
  };
}
