/**
 * Memory V3.1 自主零 Token 动态作息感知引擎 (src/memory-v3/circadian-engine.js)
 *
 * 四大核心机制（全部 0 Token，原生本地运行）：
 * 1. Win 系统开机时间辅助判断：直接读取 os.uptime() 推算系统开机时刻，对比最后互动时间自动辅助判断主人刚开机醒来；
 * 2. 1 小时「待确认入睡记号 + 多渠道熬夜抓包」：
 *    - 主人口头说“晚安/睡了/先睡了”时不立刻标睡，而是打一个 60 分钟待确认记号（pending_sleep）；
 *    - 若 1 小时内主人在任何渠道（私聊/群聊/拍一拍/网易云/B站）均无活跃，则自动升级为正式已睡觉；
 *    - 若 1 小时内捕捉到主人任何活跃/唤醒行为，立即取消入睡记号，并返回抓包事件供桥接层唤醒一次猫猫自然拆穿；
 * 3. 「两天学习对齐 + 稳态省流锁定」：
 *    - 连续记录满 2 天有效作息后自动锁定（learning_mode='locked'），Bot 自动将自身作息与精力对齐到主人，不再频繁重算；
 *    - 仅当检测到作息大幅偏移（>=2.5h 连续出现）或主人提到日程/学业/工作/改作息关键词时，才自动重新唤醒 2 天校准；
 * 4. 12 小时清醒硬护栏（对话防误催睡，不覆盖自驱中心手动设置的静默窗）。
 */
import os from 'node:os';
import { toBeijingDateParts } from './fs-safe.js';
import { withImmediateTx } from './dual-db.js';

const WAKE_CUE_RE = /(?:刚醒|刚起床|睡醒了?|才醒|才起|起夜|刚睁眼|醒来啦?|刚起来|睡饱了)/;
const SLEEP_CUE_RE = /(?:晚安|(?<![不没别未难想])(?:我先睡了|先睡了|去睡了|我去睡了|睡觉了|睡觉去|准备睡了|要睡了|睡啦)|good\s*night|\bgn\b)/i;
const SCHEDULE_SHIFT_RE = /(?:开学|放假|上课|早八|上班|加班|倒班|夜班|调休|出差|考试|赶\s*ddl|写论文|改作息|调作息|以后早睡|以后晚睡|明天早起|这几天早起|作息变了|规律作息)/i;

export const PENDING_SLEEP_OBSERVE_MS = 60 * 60_000; // 1 小时观察窗
const BUST_GRACE_AFTER_GOODNIGHT_MS = 30_000; // 晚安后 30 秒内免误抓（防顺手补一句“对了明早叫我”）
const LEARNING_TARGET_DAYS = 2; // 至少 2 个有效采样日且跨度 >= 28h 后进入稳态自校准
const MIN_LOCK_SPAN_HOURS = 28; // 防止跨午夜 00:01 秒锁
const SLIDING_REFRESH_INTERVAL_MS = 12 * 3600_000; // 稳态后每 12h 低频滑动自校准一次
const DECAY_HALF_LIFE_DAYS = 4.0; // 14 天活跃直方图与睡眠区间 4 天半衰期指数衰减
const PRE_RECAL_WEIGHT = 0.15; // 重校准时对旧样本降权而非暴力删库

function wrapHour(h) {
  return ((Number(h) % 24) + 24) % 24;
}

function circularHourDiff(h1, h2) {
  const d = Math.abs(wrapHour(h1) - wrapHour(h2));
  return Math.min(d, 24 - d);
}

function isHourInRange(hour, startH, endH) {
  const h = wrapHour(hour);
  const s = wrapHour(startH);
  const e = wrapHour(endH);
  if (Math.abs(s - e) < 0.01) return false;
  if (s < e) return h >= s && h < e;
  return h >= s || h < e;
}

function parseSleepSpans(rawJson, nowMs = Date.now()) {
  if (!rawJson) return [];
  try {
    const arr = JSON.parse(String(rawJson));
    if (!Array.isArray(arr)) return [];
    const cutoff = nowMs - 14 * 86_400_000;
    return arr
      .filter((s) => s && Number.isFinite(Number(s.startH)) && Number.isFinite(Number(s.endH)) && Number(s.recordedAtMs || 0) >= cutoff)
      .slice(-10);
  } catch {
    return [];
  }
}

function appendObservedSleepSpan(rawJson, startMs, endMs, source, nowMs = Date.now()) {
  const list = parseSleepSpans(rawJson, nowMs);
  const sMs = Number(startMs) || 0;
  const eMs = Number(endMs) || 0;
  if (!(sMs > 0 && eMs > sMs)) return { list, added: false };
  const durationH = (eMs - sMs) / 3600_000;
  if (durationH < 3.5 || durationH > 15.0) return { list, added: false };
  const sBj = toBeijingDateParts(sMs);
  const eBj = toBeijingDateParts(eMs);
  const nextSpan = {
    startH: Math.round((sBj.hour + sBj.minute / 60) * 100) / 100,
    endH: Math.round((eBj.hour + eBj.minute / 60) * 100) / 100,
    durationH: Math.round(durationH * 100) / 100,
    recordedAtMs: nowMs,
    source: String(source || 'observed'),
  };
  const filtered = list.filter((item) => Math.abs((Number(item.recordedAtMs) || 0) - nowMs) >= 3 * 3600_000);
  filtered.push(nextSpan);
  return { list: filtered.slice(-10), added: true, span: nextSpan };
}

function dateHourToApproxMs(dateStr, hour) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return Date.UTC(parts[0], parts[1] - 1, parts[2], Number(hour) || 0, 0, 0) - 8 * 3600_000;
}

function daysBetweenDateStr(olderStr, newerStr) {
  const a = dateHourToApproxMs(olderStr, 0);
  const b = dateHourToApproxMs(newerStr, 0);
  if (!a || !b) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function formatWakeSourceLabel(src) {
  const s = String(src || '');
  if (s === 'win_boot_time') return 'Win 开机识别';
  if (s === 'explicit_wake_phrase') return '主动说刚醒';
  if (s === 'sleep_exit_message') return '休眠后重聊';
  if (s.startsWith('silence_gap_')) return `长沉默后重聊 (${s.replace('silence_gap_', '')})`;
  if (s.startsWith('history_')) return '历史记录反推';
  if (s === 'manual_override' || s === 'sleep_cancel_or_manual') return '手动重置';
  return '待首条消息锚定';
}

export function getSystemBootAtMs(nowMs = Date.now()) {
  try {
    const upSec = Number(os.uptime());
    if (Number.isFinite(upSec) && upSec > 0) {
      return Math.round(nowMs - upSec * 1000);
    }
  } catch {}
  return 0;
}

export function createCircadianEngine(runtimeDb, { log = () => {}, getBootAtMs = getSystemBootAtMs } = {}) {
  function ensureRow(nowMs = Date.now()) {
    let row = runtimeDb.prepare(`SELECT * FROM circadian_state WHERE owner_key = 'owner'`).get();
    if (!row) {
      const bootMs = Number(getBootAtMs(nowMs)) || 0;
      runtimeDb.prepare(`
        INSERT INTO circadian_state (
          owner_key, effective_wake_at_ms, wake_source, last_owner_msg_at_ms,
          last_sleep_enter_at_ms, is_owner_sleeping,
          pending_sleep_at_ms, pending_sleep_source, pending_sleep_busted_at_ms, pending_sleep_busted_action,
          learning_mode, aligned_days_count, locked_at_ms, recalibrate_reason, last_os_boot_ms, drift_streak,
          min_awake_hours_for_sleep, silence_wake_gap_hours, learned_sleep_start_hour, learned_sleep_end_hour,
          learned_confidence, ai_sleep_pressure_s, ai_is_sleeping, ai_last_tick_ms, updated_at_ms
        ) VALUES ('owner', 0, 'init', 0, 0, 0, 0, '', 0, '', 'learning', 0, 0, '', ?, 0, 12.0, 4.5, 1.5, 9.0, 0.0, 0.25, 0, ?, ?)
      `).run(bootMs, nowMs, nowMs);
      row = runtimeDb.prepare(`SELECT * FROM circadian_state WHERE owner_key = 'owner'`).get();
    }
    return row;
  }

  /**
   * 基于近 14 天指数衰减活跃分布 + 实测睡眠静默区间先验，寻找连续 7 小时真实睡眠谷底窗口。
   * - 防止跨午夜 00:01 仅 1 天零几分钟就草率锁定（要求 >=2 个有效采样日且跨度 >=28h）；
   * - 采用 log1p(衰减活跃度) 防止单小时刷屏消息盖过真实睡眠谷底；
   * - 融合 Win 开机 / 长沉默等实测睡眠区间作为先验，避免把白天工作沉默误判为睡觉。
   */
  function recomputeLearnedWindow(nowMs = Date.now(), { prune = false, sleepSpans = null, recalibrateAtMs = 0 } = {}) {
    const todayStr = toBeijingDateParts(nowMs).dateStr;
    const cutoffStr = toBeijingDateParts(nowMs - 14 * 86_400_000).dateStr;
    if (prune) {
      runtimeDb.prepare('DELETE FROM hourly_activity_14d WHERE date_str < ?').run(cutoffStr);
    }
    const rawRows = runtimeDb.prepare(`
      SELECT date_str, hour, msg_count, updated_at
      FROM hourly_activity_14d
      WHERE date_str >= ?
    `).all(cutoffStr);

    const hist = new Array(24).fill(0);
    const weightedHist = new Array(24).fill(0);
    let totalMsgs = 0;
    const dayMap = new Map();
    let minSampleMs = Infinity;
    let maxSampleMs = 0;
    let postRecalMsgs = 0;
    const recalAt = Number(recalibrateAtMs) || 0;

    for (const r of rawRows) {
      const h = Number(r.hour);
      const cnt = Number(r.msg_count) || 0;
      if (h < 0 || h >= 24 || cnt <= 0) continue;
      const dStr = String(r.date_str || '');
      const updMs = Number(r.updated_at) || dateHourToApproxMs(dStr, h);
      const ageDays = daysBetweenDateStr(dStr, todayStr);
      const decayW = Math.pow(0.5, ageDays / DECAY_HALF_LIFE_DAYS);
      const isPreRecal = recalAt > 0 && updMs < recalAt;
      const effW = isPreRecal ? decayW * PRE_RECAL_WEIGHT : decayW;

      hist[h] += cnt;
      weightedHist[h] += cnt * effW;
      totalMsgs += cnt;

      if (!isPreRecal) {
        postRecalMsgs += cnt;
        const approxMs = updMs > 0 ? updMs : dateHourToApproxMs(dStr, h);
        if (approxMs > 0) {
          if (approxMs < minSampleMs) minSampleMs = approxMs;
          if (approxMs > maxSampleMs) maxSampleMs = approxMs;
        }
        const st = dayMap.get(dStr) || { hours: new Set(), msgs: 0 };
        st.hours.add(h);
        st.msgs += cnt;
        dayMap.set(dStr, st);
      }
    }

    const activeDays = dayMap.size;
    let validDays = 0;
    for (const st of dayMap.values()) {
      if (st.hours.size >= 3 && st.msgs >= 4) validDays += 1;
    }

    const spans = Array.isArray(sleepSpans) ? sleepSpans : [];
    const sleepPrior = new Array(24).fill(0);
    let effectiveSpanCount = 0;
    for (const sp of spans) {
      const recMs = Number(sp.recordedAtMs) || 0;
      const ageDays = Math.max(0, (nowMs - recMs) / 86_400_000);
      const decayW = Math.pow(0.5, ageDays / DECAY_HALF_LIFE_DAYS);
      const isPreRecal = recalAt > 0 && recMs < recalAt;
      const w = isPreRecal ? decayW * PRE_RECAL_WEIGHT : decayW;
      if (!isPreRecal) {
        effectiveSpanCount += 1;
        if (recMs > maxSampleMs) maxSampleMs = recMs;
      }
      for (let h = 0; h < 24; h += 1) {
        if (isHourInRange(h + 0.5, sp.startH, sp.endH)) {
          sleepPrior[h] += w;
        }
      }
    }
    const maxPrior = Math.max(0, ...sleepPrior);
    const spanHours = (Number.isFinite(minSampleMs) && maxSampleMs > minSampleMs)
      ? Math.round(((maxSampleMs - minSampleMs) / 3600_000) * 10) / 10
      : 0;
    const effectiveMsgs = recalAt > 0 ? postRecalMsgs : totalMsgs;

    if (totalMsgs < 12 && effectiveSpanCount < 1) {
      return {
        hist,
        totalMsgs,
        activeDays,
        validDays,
        spanHours,
        sleepSpansCount: effectiveSpanCount,
        confidence: 0,
        sleepStartHour: 1.5,
        sleepEndHour: 9.0,
        canLock: false,
      };
    }

    const sleepSpan = 7;
    let bestStart = 1;
    let bestScore = Infinity;
    for (let start = 0; start < 24; start += 1) {
      let actCost = 0;
      let priorBonus = 0;
      let circadianPrior = 0;
      for (let off = 0; off < sleepSpan; off += 1) {
        const h = (start + off) % 24;
        actCost += Math.log1p(weightedHist[h]);
        if (maxPrior > 0) {
          priorBonus += (sleepPrior[h] / maxPrior) * 1.45;
        }
        // 温和生理昼夜先验：无实测睡眠区间时防傍晚/晚间聊天少被误判为睡眠；有实测区间时由 priorBonus 主导
        if (h >= 1 && h <= 9) circadianPrior -= 0.35;
        else if (h === 0 || h === 10 || h === 11) circadianPrior -= 0.15;
        else if (h >= 17 && h <= 23) circadianPrior += 0.30;
      }
      const startTieBreak = (start >= 1 && start <= 5) ? -0.12 : ((start === 0 || start === 6) ? -0.06 : 0);
      const score = actCost - priorBonus + circadianPrior + startTieBreak;
      if (score < bestScore) {
        bestScore = score;
        bestStart = start;
      }
    }
    const sleepEnd = (bestStart + sleepSpan) % 24;
    const canLock = validDays >= LEARNING_TARGET_DAYS && spanHours >= MIN_LOCK_SPAN_HOURS && effectiveMsgs >= 16;
    const dayScore = Math.min(1, validDays / LEARNING_TARGET_DAYS) * 0.45 + Math.min(1, spanHours / 36) * 0.25;
    const msgScore = Math.min(1, effectiveMsgs / 40) * 0.22;
    const priorScore = Math.min(1, effectiveSpanCount / 2) * 0.08;
    const confidence = Math.min(1, Number((dayScore + msgScore + priorScore + (effectiveSpanCount === 0 ? Math.min(0.08, dayScore * 0.12) : 0)).toFixed(3)));

    return {
      hist,
      totalMsgs,
      activeDays,
      validDays,
      spanHours,
      sleepSpansCount: effectiveSpanCount,
      confidence,
      sleepStartHour: bestStart,
      sleepEndHour: sleepEnd,
      canLock,
    };
  }

  /** 0-Token 检查 Win10/Win11 系统开机时间，对比上次互动时间辅助判定刚开机醒来，并记录真实睡眠区间 + 漂移检测 */
  function probeSystemBootWake(nowMs = Date.now()) {
    const bootMs = Number(getBootAtMs(nowMs)) || 0;
    if (!bootMs || bootMs > nowMs) return { updated: false, bootMs: 0 };
    const row = ensureRow(nowMs);
    const gapThresholdMs = Math.max(2.5, Number(row.silence_wake_gap_hours) || 4.5) * 3600_000;
    const lastMsgMs = Number(row.last_owner_msg_at_ms) || 0;
    const lastSleepMs = Number(row.last_sleep_enter_at_ms) || 0;
    const curWakeMs = Number(row.effective_wake_at_ms) || 0;

    // 条件：开机时间在近 16 小时内、晚于当前醒来锚点，且确实经历了「已入睡后开机」「长沉默后开机」或「运行时检测到重新开机」
    // 注意：冷启动完全无任何消息/睡眠记录时，不凭空伪造假醒来锚点，仅记录基准开机时间。
    const bootAgeMs = nowMs - bootMs;
    const prevBootMs = Number(row.last_os_boot_ms) || 0;
    const bootAfterLastSleep = lastSleepMs > 0 && bootMs > lastSleepMs + 10 * 60_000;
    const bootAfterLongGap = lastMsgMs > 0 && (bootMs - lastMsgMs) >= gapThresholdMs;
    const freshRebootDetected = prevBootMs > 0 && (bootMs - prevBootMs) >= 2.5 * 3600_000;

    if (bootAgeMs <= 16 * 3600_000 && bootMs > curWakeMs + 5 * 60_000 && (bootAfterLastSleep || bootAfterLongGap || freshRebootDetected)) {
      const spanStartMs = (lastSleepMs > lastMsgMs && lastSleepMs < bootMs) ? lastSleepMs : lastMsgMs;
      const spanRes = appendObservedSleepSpan(row.recent_sleep_spans_json, spanStartMs, bootMs, 'win_boot', nowMs);
      let nextMode = row.learning_mode || 'learning';
      let nextDrift = Number(row.drift_streak) || 0;
      let nextRecalReason = row.recalibrate_reason || '';
      let nextRecalAt = Number(row.recalibrate_at_ms) || 0;
      let nextLockedAt = Number(row.locked_at_ms) || 0;

      if (nextMode === 'locked') {
        const bootBj = toBeijingDateParts(bootMs);
        const bootH = bootBj.hour + bootBj.minute / 60;
        const diffW = circularHourDiff(bootH, Number(row.learned_sleep_end_hour) || 9.0);
        if (diffW >= 2.5) {
          nextDrift += 1;
          if (nextDrift >= 2) {
            nextMode = 'recalibrating';
            nextDrift = 0;
            nextLockedAt = 0;
            nextRecalReason = `开机醒来偏移 ${diffW.toFixed(1)}h`;
            nextRecalAt = nowMs;
            log(`[circadian] 检测到开机醒来持续偏移 (${nextRecalReason})，自动启动滑动重校准`);
          }
        } else {
          nextDrift = 0;
        }
      }

      const learned = recomputeLearnedWindow(nowMs, {
        prune: false,
        sleepSpans: spanRes.list,
        recalibrateAtMs: nextMode === 'recalibrating' ? nextRecalAt : 0,
      });
      const shouldRefresh = spanRes.added || nextMode !== 'locked' || (nowMs - Number(row.last_window_refresh_ms || 0)) >= SLIDING_REFRESH_INTERVAL_MS;
      const nextSleepStart = shouldRefresh && (learned.totalMsgs >= 12 || learned.sleepSpansCount >= 1)
        ? learned.sleepStartHour
        : Number(row.learned_sleep_start_hour) || 1.5;
      const nextSleepEnd = shouldRefresh && (learned.totalMsgs >= 12 || learned.sleepSpansCount >= 1)
        ? learned.sleepEndHour
        : Number(row.learned_sleep_end_hour) || 9.0;
      const nextConf = shouldRefresh ? learned.confidence : Number(row.learned_confidence) || 0;

      runtimeDb.prepare(`
        UPDATE circadian_state
        SET effective_wake_at_ms = ?, wake_source = 'win_boot_time',
            is_owner_sleeping = 0, pending_sleep_at_ms = 0, pending_sleep_source = '',
            last_os_boot_ms = ?, learning_mode = ?, drift_streak = ?,
            recalibrate_reason = ?, recalibrate_at_ms = ?, locked_at_ms = ?,
            recent_sleep_spans_json = ?, learned_sleep_start_hour = ?, learned_sleep_end_hour = ?,
            learned_confidence = ?, last_window_refresh_ms = ?,
            ai_is_sleeping = 0, ai_sleep_pressure_s = 0.16, updated_at_ms = ?
        WHERE owner_key = 'owner'
      `).run(
        bootMs, bootMs, nextMode, nextDrift,
        nextRecalReason, nextRecalAt, nextLockedAt,
        JSON.stringify(spanRes.list), nextSleepStart, nextSleepEnd,
        nextConf, shouldRefresh ? nowMs : Number(row.last_window_refresh_ms || 0), nowMs,
      );
      log(`[circadian] 通过系统开机时间辅助识别主人醒来 (${toBeijingDateParts(bootMs).fullStr})`);
      return { updated: true, wokeByBoot: true, bootMs };
    }

    if (Math.abs(prevBootMs - bootMs) > 60_000) {
      runtimeDb.prepare(`UPDATE circadian_state SET last_os_boot_ms = ? WHERE owner_key = 'owner'`).run(bootMs);
    }
    return { updated: false, wokeByBoot: false, bootMs };
  }

  /** 推进 AI 自身 Borbély 睡眠稳态压力 S(t) */
  function stepAiSleepPressure(row, nowMs = Date.now()) {
    const lastTick = Number(row.ai_last_tick_ms) || nowMs;
    const dtHours = Math.max(0, Math.min(24, (nowMs - lastTick) / 3600_000));
    if (dtHours < 0.05) return { S: Number(row.ai_sleep_pressure_s) || 0.25, aiSleeping: Boolean(row.ai_is_sleeping) };

    const bj = toBeijingDateParts(nowMs);
    const bjHour = bj.hour + bj.minute / 60;
    const awakeHours = row.effective_wake_at_ms > 0 ? Math.max(0, (nowMs - row.effective_wake_at_ms) / 3600_000) : 8;
    const silentHours = row.last_owner_msg_at_ms > 0 ? Math.max(0, (nowMs - row.last_owner_msg_at_ms) / 3600_000) : 0;

    const inLearnedSleep = isHourInRange(bjHour, row.learned_sleep_start_hour, row.learned_sleep_end_hour);
    const aiSleeping = Boolean(
      row.is_owner_sleeping === 1
      || (inLearnedSleep && silentHours >= 2.0 && awakeHours >= Number(row.min_awake_hours_for_sleep || 12)),
    );

    let S = Math.min(1, Math.max(0.05, Number(row.ai_sleep_pressure_s) || 0.25));
    if (aiSleeping) S = S * Math.exp(-dtHours / 4.2);
    else S = 1 - (1 - S) * Math.exp(-dtHours / 18.2);
    S = Math.min(0.98, Math.max(0.05, Number(S.toFixed(4))));

    runtimeDb.prepare(`
      UPDATE circadian_state
      SET ai_sleep_pressure_s = ?, ai_is_sleeping = ?, ai_last_tick_ms = ?, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(S, aiSleeping ? 1 : 0, nowMs, nowMs);

    return { S, aiSleeping };
  }

  /**
   * 打一个「待确认入睡记号」(pending_sleep)：
   * 1 小时内没有任何活跃/唤醒行为，才会升级为正式已睡觉！
   */
  function markPendingSleep(nowMs = Date.now(), source = 'owner_goodnight') {
    const row = ensureRow(nowMs);
    if (row.is_owner_sleeping === 1) return { alreadySleeping: true, status: getStatus(nowMs) };
    runtimeDb.prepare(`
      UPDATE circadian_state
      SET pending_sleep_at_ms = ?, pending_sleep_source = ?, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(nowMs, String(source || 'owner_goodnight'), nowMs);
    log(`[circadian] 已打入睡待确认记号 (${source})，进入 60 分钟观察窗（抓包监听开启）`);
    return { pending: true, confirmAtMs: nowMs + PENDING_SLEEP_OBSERVE_MS, status: getStatus(nowMs) };
  }

  /**
   * 检查 1 小时观察窗是否已满：满 60 分钟无任何活跃，自动升级为正式已睡觉！
   */
  function confirmPendingSleepIfDue(nowMs = Date.now()) {
    const row = ensureRow(nowMs);
    const pendingAt = Number(row.pending_sleep_at_ms) || 0;
    if (!pendingAt || row.is_owner_sleeping === 1) return { confirmed: false };
    if ((nowMs - pendingAt) < PENDING_SLEEP_OBSERVE_MS) {
      return { confirmed: false, remainingMs: PENDING_SLEEP_OBSERVE_MS - (nowMs - pendingAt) };
    }

    const sleepBj = toBeijingDateParts(pendingAt);
    const sleepHour = sleepBj.hour + sleepBj.minute / 60;
    let nextMode = row.learning_mode || 'learning';
    let nextDrift = Number(row.drift_streak) || 0;
    let nextRecalReason = row.recalibrate_reason || '';

    // 若已锁定但实际入睡时间连续大幅偏移 >=2.5h，自动重新唤醒 2 天学习校准
    if (nextMode === 'locked') {
      const diffH = circularHourDiff(sleepHour, Number(row.learned_sleep_start_hour) || 1.5);
      if (diffH >= 2.5) {
        nextDrift += 1;
        if (nextDrift >= 2) {
          nextMode = 'recalibrating';
          nextDrift = 0;
          nextRecalReason = `入睡时间大幅偏移 ${diffH.toFixed(1)}h`;
          log(`[circadian] 检测到作息大幅偏移 (${nextRecalReason})，自动重新唤醒 2 天学习校准`);
        }
      } else {
        nextDrift = 0;
      }
    }

    runtimeDb.prepare(`
      UPDATE circadian_state
      SET is_owner_sleeping = 1, last_sleep_enter_at_ms = ?,
          pending_sleep_at_ms = 0, pending_sleep_source = '',
          learning_mode = ?, drift_streak = ?, recalibrate_reason = ?,
          ai_is_sleeping = 1, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(pendingAt, nextMode, nextDrift, nextRecalReason, nowMs);

    log(`[circadian] 1 小时无任何活跃，入睡记号已升级为正式已睡觉 (入睡点 ${sleepBj.timeStr})`);
    return { confirmed: true, sleepAtMs: pendingAt, status: getStatus(nowMs) };
  }

  /**
   * 多渠道活跃抓包核心（群聊 / 私聊 / 拍一拍 / 网易云钩子 / B站）：
   * 若当前正处于 1 小时 pending_sleep 观察窗内，立刻取消记号并返回 { busted: true, actionText }！
   */
  function onOwnerActivityObserved({ channel = 'unknown', actionText = '还在活跃', text = '', nowMs = Date.now(), isGoodnightText = false } = {}) {
    const row = ensureRow(nowMs);
    const pendingAt = Number(row.pending_sleep_at_ms) || 0;

    // 先顺手检查是否已经超过 60 分钟（如果是，则说明真的睡了一觉刚醒，不算熬夜抓包）
    if (pendingAt > 0 && (nowMs - pendingAt) >= PENDING_SLEEP_OBSERVE_MS) {
      confirmPendingSleepIfDue(nowMs);
      // 刚确认完睡眠又活跃 -> 走正常醒来
      return { busted: false, wokeFromSleep: true };
    }

    // 处于 1 小时待确认入睡记号内，且不是主人在同一句话里再补一句晚安
    if (pendingAt > 0 && !isGoodnightText) {
      const elapsedMs = nowMs - pendingAt;
      // 30 秒内私聊顺手补一句不误抓（但切去群聊/打开网易云/刷B站/拍一拍无论几秒立刻抓包！）
      const isCrossChannel = channel !== 'private';
      if (!isCrossChannel && elapsedMs < BUST_GRACE_AFTER_GOODNIGHT_MS) {
        return { busted: false, inGrace: true };
      }

      const sleptAgoMin = Math.max(1, Math.round(elapsedMs / 60_000));
      const cleanAction = String(actionText || '还在活跃').trim();
      runtimeDb.prepare(`
        UPDATE circadian_state
        SET pending_sleep_at_ms = 0, pending_sleep_source = '',
            pending_sleep_busted_at_ms = ?, pending_sleep_busted_action = ?,
            is_owner_sleeping = 0, last_owner_msg_at_ms = ?, updated_at_ms = ?
        WHERE owner_key = 'owner'
      `).run(nowMs, cleanAction, nowMs, nowMs);

      log(`[circadian] 熬夜抓包！取消待睡记号：主人 ${sleptAgoMin} 分钟前说睡了，但现在却${cleanAction}`);
      return {
        busted: true,
        channel,
        actionText: cleanAction,
        sleptAgoMin,
        status: getStatus(nowMs),
      };
    }

    // 若主人说日程/学业/工作变动关键词，在 locked 模式下立即唤醒 2 天重校准
    if (text && SCHEDULE_SHIFT_RE.test(String(text))) {
      const m = SCHEDULE_SHIFT_RE.exec(String(text));
      const cue = m ? m[0] : '日程变化';
      if (row.learning_mode === 'locked') {
        runtimeDb.prepare(`
          UPDATE circadian_state
          SET learning_mode = 'recalibrating', recalibrate_reason = ?, drift_streak = 0, updated_at_ms = ?
          WHERE owner_key = 'owner'
        `).run(`日程/学业/工作变动：${cue}`, nowMs);
        log(`[circadian] 捕获作息变动词「${cue}」，自动唤醒 2 天作息重校准`);
      }
    }

    return { busted: false };
  }

  /** 记录主人发来一条消息：更新直方图（仅学习/重校准期重算窗口）+ 识别醒来/待睡/日程变动信号 */
  function recordOwnerMessage(text = '', nowMs = Date.now(), { channel = 'private', groupName = '' } = {}) {
    const clean = String(text || '').trim();
    const bj = toBeijingDateParts(nowMs);
    const isSleepCue = SLEEP_CUE_RE.test(clean);
    const isWakeCue = WAKE_CUE_RE.test(clean);
    const shiftMatch = SCHEDULE_SHIFT_RE.exec(clean);

    let wakeUpdated = false;
    let wakeReason = '';
    let bustResult = { busted: false };

    // 1. 先过 1 小时待睡抓包检查（私聊说睡了但跑去群聊发消息或又回来聊 -> 立即取消记号并抓包！）
    const preRow = ensureRow(nowMs);
    if (Number(preRow.pending_sleep_at_ms) > 0 && !isSleepCue) {
      const actionText = channel === 'group'
        ? `跑到群${groupName ? `「${groupName}」` : ''}里发消息聊天了`
        : '又回来发消息了';
      bustResult = onOwnerActivityObserved({ channel, actionText, text: clean, nowMs, isGoodnightText: false });
    }

    withImmediateTx(runtimeDb, () => {
      const row = ensureRow(nowMs);
      // 记录小时活跃直方图（始终轻量 +1，0-Token）
      runtimeDb.prepare(`
        INSERT INTO hourly_activity_14d (date_str, hour, msg_count, updated_at)
        VALUES (?, ?, 1, ?)
        ON CONFLICT(date_str, hour) DO UPDATE SET
          msg_count = hourly_activity_14d.msg_count + 1,
          updated_at = excluded.updated_at
      `).run(bj.dateStr, bj.hour, nowMs);

      const gapHours = row.last_owner_msg_at_ms > 0
        ? (nowMs - Number(row.last_owner_msg_at_ms)) / 3600_000
        : 0;
      const silenceThreshold = Math.max(2.5, Number(row.silence_wake_gap_hours) || 4.5);

      let nextWakeAt = Number(row.effective_wake_at_ms) || 0;
      let nextWakeSource = row.wake_source || 'init';
      let nextOwnerSleeping = Number(row.is_owner_sleeping) || 0;
      let nextPendingSleep = Number(row.pending_sleep_at_ms) || 0;
      let nextPendingSrc = row.pending_sleep_source || '';
      let nextMode = row.learning_mode || 'learning';
      let nextLockedAt = Number(row.locked_at_ms) || 0;
      let nextRecalReason = row.recalibrate_reason || '';
      let nextRecalAt = Number(row.recalibrate_at_ms) || 0;
      let nextDrift = Number(row.drift_streak) || 0;
      let nextSleepSpans = parseSleepSpans(row.recent_sleep_spans_json, nowMs);
      let sleepSpanAdded = false;

      // (A) 明确说出醒来词 -> 立即刷新真实醒来锚点，清零待睡/休眠
      if (isWakeCue) {
        nextWakeAt = nowMs;
        nextWakeSource = 'explicit_wake_phrase';
        nextOwnerSleeping = 0;
        nextPendingSleep = 0;
        nextPendingSrc = '';
        wakeUpdated = true;
        wakeReason = '主人明确说刚醒/起床';
      } else if (nextOwnerSleeping === 1 && !isSleepCue) {
        // (B) 处于已确认休眠状态后重新开口 -> 解除休眠并记录真实醒来锚点
        nextWakeAt = nowMs;
        nextWakeSource = 'sleep_exit_message';
        nextOwnerSleeping = 0;
        nextPendingSleep = 0;
        nextPendingSrc = '';
        wakeUpdated = true;
        wakeReason = '休眠后重新活跃';
      } else if (gapHours >= silenceThreshold && !isSleepCue) {
        // (C) 长沉默（默认 >=4.5h）后重新活跃 -> 判定睡醒，刷新醒来锚点
        nextWakeAt = nowMs;
        nextWakeSource = `silence_gap_${gapHours.toFixed(1)}h`;
        nextOwnerSleeping = 0;
        nextPendingSleep = 0;
        nextPendingSrc = '';
        wakeUpdated = true;
        wakeReason = `长沉默 ${gapHours.toFixed(1)}h 后重开口`;
      } else if (isSleepCue && channel === 'private') {
        // (D) 私聊说晚安/睡了 -> 打 1 小时待确认入睡记号，不立刻标睡！
        nextPendingSleep = nowMs;
        nextPendingSrc = 'owner_goodnight_msg';
      }

      // 若本次判定为睡醒且有真实长静默/休眠跨度，写入实测睡眠区间先验
      if (wakeUpdated) {
        const lastMsgMs = Number(row.last_owner_msg_at_ms) || 0;
        const lastSleepMs = Number(row.last_sleep_enter_at_ms) || 0;
        const spanStartMs = (lastSleepMs > lastMsgMs && lastSleepMs < nowMs) ? lastSleepMs : lastMsgMs;
        const spanRes = appendObservedSleepSpan(JSON.stringify(nextSleepSpans), spanStartMs, nowMs, nextWakeSource, nowMs);
        nextSleepSpans = spanRes.list;
        sleepSpanAdded = spanRes.added;
      }

      // 若触发作息变动关键词（开学/加班/倒班/改作息等），无损降权旧样本并唤醒滑动重校准
      let justStartedRecal = false;
      if (shiftMatch && nextMode === 'locked') {
        nextMode = 'recalibrating';
        nextRecalReason = `日程/学业/工作变动：${shiftMatch[0]}`;
        nextRecalAt = nowMs;
        nextDrift = 0;
        nextLockedAt = 0;
        justStartedRecal = true;
      }

      // 若已锁定且本次醒来时间大幅偏离已学习醒来点 >=2.5h，累计 2 次自动重校准
      if (wakeUpdated && nextMode === 'locked') {
        const wakeHour = bj.hour + bj.minute / 60;
        const diffW = circularHourDiff(wakeHour, Number(row.learned_sleep_end_hour) || 9.0);
        if (diffW >= 2.5) {
          nextDrift += 1;
          if (nextDrift >= 2) {
            nextMode = 'recalibrating';
            nextDrift = 0;
            nextLockedAt = 0;
            nextRecalReason = `醒来时间大幅偏移 ${diffW.toFixed(1)}h`;
            nextRecalAt = nowMs;
            justStartedRecal = true;
          }
        } else {
          nextDrift = 0;
        }
      }

      // 学习/重校准期每次更新；已对齐稳态模式每 12h 或捕获新睡眠区间时低频滑动自校准（0-Token）
      let nextSleepStart = Number(row.learned_sleep_start_hour) || 1.5;
      let nextSleepEnd = Number(row.learned_sleep_end_hour) || 9.0;
      let nextConf = Number(row.learned_confidence) || 0;
      let nextAlignedDays = Number(row.aligned_days_count) || 0;
      let nextLastRefresh = Number(row.last_window_refresh_ms) || 0;

      const dueSlidingRefresh = nextMode === 'locked' && (sleepSpanAdded || (nowMs - nextLastRefresh) >= SLIDING_REFRESH_INTERVAL_MS);
      if (nextMode !== 'locked' || dueSlidingRefresh) {
        const learned = recomputeLearnedWindow(nowMs, {
          prune: true,
          sleepSpans: nextSleepSpans,
          recalibrateAtMs: nextMode === 'recalibrating' ? nextRecalAt : 0,
        });
        if (learned.totalMsgs >= 12 || learned.sleepSpansCount >= 1) {
          nextSleepStart = learned.sleepStartHour;
          nextSleepEnd = learned.sleepEndHour;
        }
        nextConf = learned.confidence;
        nextAlignedDays = learned.validDays;
        nextLastRefresh = nowMs;
        if (nextMode !== 'locked' && learned.canLock) {
          nextMode = 'locked';
          nextLockedAt = nowMs;
          nextDrift = 0;
          nextRecalAt = 0;
          log(`[circadian] 已完成有效采样（${learned.validDays} 天 · 跨度 ${learned.spanHours}h · 睡眠窗 ${nextSleepStart}:00~${nextSleepEnd}:00），进入 14 天滑动自校准稳态`);
        }
      }

      runtimeDb.prepare(`
        UPDATE circadian_state
        SET effective_wake_at_ms = ?, wake_source = ?, last_owner_msg_at_ms = ?,
            is_owner_sleeping = ?, pending_sleep_at_ms = ?, pending_sleep_source = ?,
            learning_mode = ?, aligned_days_count = ?, locked_at_ms = ?,
            recalibrate_reason = ?, recalibrate_at_ms = ?, drift_streak = ?,
            recent_sleep_spans_json = ?, last_window_refresh_ms = ?,
            learned_sleep_start_hour = ?, learned_sleep_end_hour = ?, learned_confidence = ?,
            ai_is_sleeping = CASE WHEN ? = 1 THEN 0 ELSE ai_is_sleeping END,
            ai_sleep_pressure_s = CASE WHEN ? = 1 THEN 0.16 ELSE ai_sleep_pressure_s END,
            updated_at_ms = ?
        WHERE owner_key = 'owner'
      `).run(
        nextWakeAt,
        nextWakeSource,
        nowMs,
        nextOwnerSleeping,
        nextPendingSleep,
        nextPendingSrc,
        nextMode,
        nextAlignedDays,
        nextLockedAt,
        nextRecalReason,
        nextRecalAt,
        nextDrift,
        JSON.stringify(nextSleepSpans),
        nextLastRefresh,
        nextSleepStart,
        nextSleepEnd,
        nextConf,
        wakeUpdated ? 1 : 0,
        wakeUpdated ? 1 : 0,
        nowMs,
      );
    });

    if (wakeUpdated) {
      log(`[circadian] 已自动刷新主人醒来锚点 (${bj.timeStr}, 原因: ${wakeReason})`);
    }
    return { status: getStatus(nowMs), bust: bustResult };
  }

  /** 手动或正式确认进入睡眠 */
  function recordSleepEnter(nowMs = Date.now(), source = 'manual_or_confirmed') {
    ensureRow(nowMs);
    runtimeDb.prepare(`
      UPDATE circadian_state
      SET is_owner_sleeping = 1, last_sleep_enter_at_ms = ?,
          pending_sleep_at_ms = 0, pending_sleep_source = '',
          ai_is_sleeping = 1, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(nowMs, nowMs);
    log(`[circadian] 主人已确认进入休眠 (${source})`);
    return getStatus(nowMs);
  }

  function recordWakeNow(nowMs = Date.now(), source = 'sleep_cancel_or_manual') {
    ensureRow(nowMs);
    runtimeDb.prepare(`
      UPDATE circadian_state
      SET effective_wake_at_ms = ?, wake_source = ?, is_owner_sleeping = 0,
          pending_sleep_at_ms = 0, pending_sleep_source = '',
          ai_is_sleeping = 0, ai_sleep_pressure_s = 0.15, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(nowMs, source, nowMs);
    log(`[circadian] 主人已醒来 (${source})`);
    return getStatus(nowMs);
  }

  /** 手动触发重新学习作息（降权旧样本而不粗暴清空历史柱图，平滑过渡） */
  function triggerRecalibrate(reason = '手动重校准', nowMs = Date.now()) {
    ensureRow(nowMs);
    withImmediateTx(runtimeDb, () => {
      runtimeDb.prepare(`
        UPDATE circadian_state
        SET learning_mode = 'recalibrating', aligned_days_count = 0, recalibrate_reason = ?,
            recalibrate_at_ms = ?, drift_streak = 0, locked_at_ms = 0, last_window_refresh_ms = 0, updated_at_ms = ?
        WHERE owner_key = 'owner'
      `).run(String(reason || '手动重校准'), nowMs, nowMs);
    });
    log(`[circadian] 已启动平滑作息重校准 (${reason})`);
    return getStatus(nowMs);
  }

  /** 无损重算当前滑动窗口与睡眠区间（供运维或升级后纠偏，不删除任何历史记录） */
  function refreshLearnedWindowNow(nowMs = Date.now()) {
    const row = ensureRow(nowMs);
    let spans = parseSleepSpans(row.recent_sleep_spans_json, nowMs);
    const lastMsgMs = Number(row.last_owner_msg_at_ms) || 0;
    const wakeMs = Number(row.effective_wake_at_ms) || 0;
    if (wakeMs > lastMsgMs && (wakeMs - lastMsgMs) >= 3.5 * 3600_000) {
      const res = appendObservedSleepSpan(JSON.stringify(spans), lastMsgMs, wakeMs, row.wake_source || 'wake_gap', wakeMs);
      spans = res.list;
    } else if (spans.length === 0 && wakeMs > 0) {
      const gapMatch = /(?:silence|history)_gap_(\d+(?:\.\d+)?)h/.exec(String(row.wake_source || ''));
      if (gapMatch) {
        const gapH = Number(gapMatch[1]);
        if (Number.isFinite(gapH) && gapH >= 3.5 && gapH <= 15) {
          const res = appendObservedSleepSpan(JSON.stringify(spans), Math.round(wakeMs - gapH * 3600_000), wakeMs, row.wake_source, wakeMs);
          spans = res.list;
        }
      }
    }
    const learned = recomputeLearnedWindow(nowMs, { prune: false, sleepSpans: spans, recalibrateAtMs: 0 });
    const nextMode = learned.canLock ? 'locked' : 'learning';
    const nextLockedAt = nextMode === 'locked' ? (Number(row.locked_at_ms) || nowMs) : 0;
    runtimeDb.prepare(`
      UPDATE circadian_state
      SET learning_mode = ?, aligned_days_count = ?, locked_at_ms = ?,
          recalibrate_at_ms = 0, drift_streak = 0,
          recent_sleep_spans_json = ?, last_window_refresh_ms = ?,
          learned_sleep_start_hour = ?, learned_sleep_end_hour = ?, learned_confidence = ?,
          updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(
      nextMode, learned.validDays, nextLockedAt,
      JSON.stringify(spans), nowMs,
      learned.sleepStartHour, learned.sleepEndHour, learned.confidence,
      nowMs,
    );
    return getStatus(nowMs);
  }

  function updateConfig(patch = {}, nowMs = Date.now()) {
    const row = ensureRow(nowMs);
    const minAwake = patch.minAwakeHoursForSleep !== undefined
      ? Math.min(20, Math.max(4, Number(patch.minAwakeHoursForSleep) || 12))
      : Number(row.min_awake_hours_for_sleep || 12);
    const gapHours = patch.silenceWakeGapHours !== undefined
      ? Math.min(12, Math.max(2, Number(patch.silence_wake_gap_hours) || 4.5))
      : Number(row.silence_wake_gap_hours || 4.5);
    const nextWakeAt = patch.effectiveWakeAtMs !== undefined && Number(patch.effectiveWakeAtMs) > 0
      ? Math.round(Number(patch.effectiveWakeAtMs))
      : Number(row.effective_wake_at_ms);
    const nextWakeSrc = patch.effectiveWakeAtMs !== undefined ? 'manual_override' : row.wake_source;

    runtimeDb.prepare(`
      UPDATE circadian_state
      SET min_awake_hours_for_sleep = ?, silence_wake_gap_hours = ?,
          effective_wake_at_ms = ?, wake_source = ?, updated_at_ms = ?
      WHERE owner_key = 'owner'
    `).run(minAwake, gapHours, nextWakeAt, nextWakeSrc, nowMs);
    return getStatus(nowMs);
  }

  /** 从近 72h 历史主人消息 + Win 系统开机时间冷启动反推真实醒来锚点，并按 2 天规则判定是否直接对齐锁定 */
  function bootstrapFromRawHistory(shadowDb, nowMs = Date.now()) {
    const row = ensureRow(nowMs);
    if (row.wake_source && row.wake_source !== 'init') {
      probeSystemBootWake(nowMs);
      return getStatus(nowMs);
    }
    if (shadowDb) {
      try {
        const cutoff72h = nowMs - 72 * 3600_000;
        const msgs = shadowDb.prepare(`
          SELECT ts_ms, text FROM raw_history
          WHERE is_owner = 1 AND is_self = 0 AND ts_ms >= ? AND ts_ms <= ?
          ORDER BY ts_ms ASC
        `).all(cutoff72h, nowMs);
        if (msgs.length > 0) {
          const gapThresholdMs = Math.max(2.5, Number(row.silence_wake_gap_hours) || 4.5) * 3600_000;
          let inferredWakeMs = Number(msgs[0].ts_ms);
          let inferredSrc = 'history_bootstrap';
          let isSleeping = 0;
          let lastSleepMs = 0;
          let prevTs = 0;

          for (const m of msgs) {
            const ts = Number(m.ts_ms) || 0;
            const txt = String(m.text || '').trim();
            if (!ts) continue;
            if (WAKE_CUE_RE.test(txt)) {
              inferredWakeMs = ts;
              inferredSrc = 'history_explicit_wake';
              isSleeping = 0;
            } else if (prevTs > 0 && (ts - prevTs) >= gapThresholdMs && !SLEEP_CUE_RE.test(txt)) {
              inferredWakeMs = ts;
              inferredSrc = `history_gap_${((ts - prevTs) / 3600_000).toFixed(1)}h`;
              isSleeping = 0;
            } else if (SLEEP_CUE_RE.test(txt)) {
              isSleeping = 1;
              lastSleepMs = ts;
            } else if (isSleeping === 1) {
              inferredWakeMs = ts;
              inferredSrc = 'history_sleep_exit';
              isSleeping = 0;
            }
            prevTs = ts;
          }

          const lastMsgTs = Number(msgs[msgs.length - 1].ts_ms) || 0;
          const learned = recomputeLearnedWindow(nowMs, { prune: false });
          const mode = (learned.activeDays >= LEARNING_TARGET_DAYS && learned.totalMsgs >= 16) ? 'locked' : 'learning';
          runtimeDb.prepare(`
            UPDATE circadian_state
            SET effective_wake_at_ms = ?, wake_source = ?, last_owner_msg_at_ms = ?,
                last_sleep_enter_at_ms = ?, is_owner_sleeping = ?,
                learning_mode = ?, aligned_days_count = ?, locked_at_ms = ?,
                learned_sleep_start_hour = ?, learned_sleep_end_hour = ?, learned_confidence = ?,
                updated_at_ms = ?
            WHERE owner_key = 'owner'
          `).run(
            inferredWakeMs, inferredSrc, lastMsgTs, lastSleepMs, isSleeping,
            mode, learned.activeDays, mode === 'locked' ? nowMs : 0,
            learned.sleepStartHour, learned.sleepEndHour, learned.confidence, nowMs,
          );
          log(`[circadian] 已从近 72h 历史反推醒来锚点 (${toBeijingDateParts(inferredWakeMs).fullStr}, mode=${mode})`);
        }
      } catch {}
    }
    probeSystemBootWake(nowMs);
    return getStatus(nowMs);
  }

  /** 获取完整动态作息状态 */
  function getStatus(nowMs = Date.now()) {
    let row = ensureRow(nowMs);
    // 自动检查 1h 待睡记号是否到期升级
    const pendingAt = Number(row.pending_sleep_at_ms) || 0;
    if (pendingAt > 0 && (nowMs - pendingAt) >= PENDING_SLEEP_OBSERVE_MS && row.is_owner_sleeping !== 1) {
      confirmPendingSleepIfDue(nowMs);
      row = ensureRow(nowMs);
    }

    const { S, aiSleeping } = stepAiSleepPressure(row, nowMs);
    const sleepSpans = parseSleepSpans(row.recent_sleep_spans_json, nowMs);
    const recalAt = row.learning_mode === 'recalibrating' ? (Number(row.recalibrate_at_ms) || 0) : 0;
    const learned = recomputeLearnedWindow(nowMs, { prune: false, sleepSpans, recalibrateAtMs: recalAt });
    const bj = toBeijingDateParts(nowMs);
    const bjHourFloat = bj.hour + bj.minute / 60;
    const osBootMs = Number(getBootAtMs(nowMs)) || Number(row.last_os_boot_ms) || 0;

    const hasRealWakeAnchor = Boolean(row.wake_source && row.wake_source !== 'init' && Number(row.effective_wake_at_ms) > 0);
    const wakeAtMs = hasRealWakeAnchor ? Number(row.effective_wake_at_ms) : 0;
    const awakeHours = hasRealWakeAnchor ? Math.max(0, Number(((nowMs - wakeAtMs) / 3600_000).toFixed(2))) : 0;
    const minAwake = Number(row.min_awake_hours_for_sleep) || 12.0;

    const curPendingAt = Number(row.pending_sleep_at_ms) || 0;
    const pendingSleepActive = curPendingAt > 0 && row.is_owner_sleeping !== 1;
    const pendingSleepRemainMin = pendingSleepActive
      ? Math.max(0, Math.ceil((PENDING_SLEEP_OBSERVE_MS - (nowMs - curPendingAt)) / 60_000))
      : 0;

    const awakeGuardActive = hasRealWakeAnchor && awakeHours < minAwake && row.is_owner_sleeping !== 1 && !pendingSleepActive;
    const allowSleepNudge = !awakeGuardActive && (!hasRealWakeAnchor || awakeHours >= minAwake);
    const suppressBedtimeSchedule = awakeGuardActive;
    const allowEarlyMorningTomorrowHint = !awakeGuardActive && (!hasRealWakeAnchor || awakeHours >= minAwake - 1);

    let dynamicDayPhase = 'active';
    let dynamicPhaseLabel = '清醒活跃期';
    let scheduleOffsetHint = '';
    if (row.is_owner_sleeping === 1) {
      dynamicDayPhase = 'sleeping';
      dynamicPhaseLabel = '已确认入睡';
      scheduleOffsetHint = '主人已确认入睡休息，保持安静不打扰';
    } else if (pendingSleepActive) {
      dynamicDayPhase = 'pending_sleep';
      dynamicPhaseLabel = `入睡观察中（剩余 ${pendingSleepRemainMin} 分钟 · 抓包监听）`;
      scheduleOffsetHint = '主人刚说准备睡觉，正在 1 小时静默观察中，暂不主动打扰';
    } else if (!hasRealWakeAnchor) {
      dynamicDayPhase = 'learning';
      dynamicPhaseLabel = '自动感知校准中';
      scheduleOffsetHint = '等待系统开机/首条消息自动校准今日醒来锚点';
    } else if (awakeHours < 1.5) {
      dynamicDayPhase = 'just_woke';
      dynamicPhaseLabel = '刚醒缓冲期';
      scheduleOffsetHint = `主人刚醒约 ${Math.round(awakeHours * 60)} 分钟，绝不催睡也不聊早起计划`;
    } else if (awakeHours < minAwake) {
      dynamicDayPhase = 'awake_prime';
      dynamicPhaseLabel = `清醒活跃中（已醒 ${awakeHours.toFixed(1)}h）`;
      scheduleOffsetHint = `主人今天 ${toBeijingDateParts(wakeAtMs).timeStr} 醒来，目前仅清醒 ${awakeHours.toFixed(1)} 小时（低于 ${minAwake}h 护栏），严禁催睡`;
    } else if (awakeHours < minAwake + 4) {
      dynamicDayPhase = 'winding_down';
      dynamicPhaseLabel = `清醒偏久（已醒 ${awakeHours.toFixed(1)}h）`;
      scheduleOffsetHint = `主人已清醒 ${awakeHours.toFixed(1)} 小时，可温和关心累不累`;
    } else {
      dynamicDayPhase = 'drowsy_allowed';
      dynamicPhaseLabel = `熬夜偏久（已醒 ${awakeHours.toFixed(1)}h）`;
      scheduleOffsetHint = `主人已连续清醒 ${awakeHours.toFixed(1)} 小时，可轻声关心要不要休息`;
    }

    const learningMode = row.learning_mode || 'learning';
    const hasLockedCache = learningMode === 'locked' && Number(row.last_window_refresh_ms || 0) > 0;
    const sleepStartH = hasLockedCache ? Number(row.learned_sleep_start_hour) : learned.sleepStartHour;
    const sleepEndH = hasLockedCache ? Number(row.learned_sleep_end_hour) : learned.sleepEndHour;
    const conf = hasLockedCache ? Number(row.learned_confidence || learned.confidence) : learned.confidence;
    const alignedDays = Math.min(LEARNING_TARGET_DAYS, Math.max(Number(row.aligned_days_count) || 0, learned.validDays));

    const circadianPeakCos = Math.cos((2 * Math.PI * (awakeHours - 6)) / 24);
    const aiEnergy = Math.round(Math.min(98, Math.max(18, (1 - S * 0.72) * 75 + (circadianPeakCos + 1) * 14)));
    const inLearnedSleepWindow = isHourInRange(bjHourFloat, sleepStartH, sleepEndH);
    const isUnifiedSleepBlocked = row.is_owner_sleeping === 1 || (!awakeGuardActive && conf >= 0.35 && inLearnedSleepWindow);

    return {
      hasRealWakeAnchor,
      effectiveWakeAtMs: wakeAtMs,
      effectiveWakeTimeStr: hasRealWakeAnchor ? toBeijingDateParts(wakeAtMs).fullStr : '自动感知校准中',
      wakeSource: row.wake_source,
      wakeSourceLabel: formatWakeSourceLabel(row.wake_source),
      osBootAtMs: osBootMs,
      osBootTimeStr: osBootMs > 0 ? toBeijingDateParts(osBootMs).fullStr : '未知',
      awakeHours,
      minAwakeHoursForSleep: minAwake,
      silenceWakeGapHours: Number(row.silence_wake_gap_hours) || 4.5,
      isOwnerSleeping: row.is_owner_sleeping === 1,
      pendingSleepActive,
      pendingSleepAtMs: curPendingAt,
      pendingSleepTimeStr: pendingSleepActive ? toBeijingDateParts(curPendingAt).timeStr : '',
      pendingSleepRemainMin,
      pendingSleepSource: row.pending_sleep_source || '',
      lastBustedAtMs: Number(row.pending_sleep_busted_at_ms) || 0,
      lastBustedTimeStr: Number(row.pending_sleep_busted_at_ms) > 0 ? toBeijingDateParts(Number(row.pending_sleep_busted_at_ms)).fullStr : '',
      lastBustedAction: row.pending_sleep_busted_action || '',
      learningMode,
      learningModeLabel: learningMode === 'locked'
        ? '已对齐作息（14天滑动自校准）'
        : (learningMode === 'recalibrating'
          ? `作息变动重校准中（${alignedDays}/${LEARNING_TARGET_DAYS}有效日）`
          : `作息学习中（${alignedDays}/${LEARNING_TARGET_DAYS}有效日）`),
      alignedDaysCount: alignedDays,
      validDaysCount: learned.validDays,
      spanHours: learned.spanHours,
      sleepSpansCount: learned.sleepSpansCount,
      lockedAtMs: Number(row.locked_at_ms) || 0,
      lockedAtStr: Number(row.locked_at_ms) > 0 ? toBeijingDateParts(Number(row.locked_at_ms)).fullStr : '',
      lastWindowRefreshStr: Number(row.last_window_refresh_ms) > 0 ? toBeijingDateParts(Number(row.last_window_refresh_ms)).fullStr : '',
      learningTargetDays: LEARNING_TARGET_DAYS,
      recalibrateReason: row.recalibrate_reason || '',
      awakeGuardActive,
      allowSleepNudge,
      suppressBedtimeSchedule,
      allowEarlyMorningTomorrowHint,
      isUnifiedSleepBlocked,
      dynamicDayPhase,
      dynamicPhaseLabel,
      scheduleOffsetHint,
      learnedSleepStartHour: sleepStartH,
      learnedSleepEndHour: sleepEndH,
      learnedConfidence: conf,
      activeDays14d: learned.activeDays,
      totalMsgs14d: learned.totalMsgs,
      hourlyHistogram14d: learned.hist,
      aiSleepPressureS: S,
      aiIsSleeping: aiSleeping,
      aiEnergy,
      beijingNow: bj.fullStr,
    };
  }

  return {
    recordOwnerMessage,
    markPendingSleep,
    confirmPendingSleepIfDue,
    onOwnerActivityObserved,
    probeSystemBootWake,
    recordSleepEnter,
    recordWakeNow,
    triggerRecalibrate,
    refreshLearnedWindowNow,
    bootstrapFromRawHistory,
    updateConfig,
    getStatus,
  };
}
