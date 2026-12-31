/**
 * 「世界的尽头 v2.0」0-Token 三尺度 Burst-Turn 数学统计底座 (src/world-end/stats-engine.js)
 *
 * 核心升级（吸收 TD-LLH 并反驳重构单条消息缺陷）：
 * 1. 原子单位为「完整说话回合 (Burst Turn)」（25s 内连续气泡归并），同步刻画三维向量：
 *    (回合总字数 × 单回合连发气泡数 × 回复延迟)，彻底杜绝把“开心连发碎气泡”误判为冷场骤冷；
 * 2. 49 桶时间衰减对数线性直方图 (TD-LLH)：1..30 字 1 字精确零误差，31..512 字 18 桶对数扩展，512+ 溢出；
 * 3. 三尺度正交解耦：长期慢基线 (Slow 28d HL + 小时亚线性封顶)、近期快状态 (Fast 2d HL + 鲁棒 Z_med)、
 *    急性会话变点 (Acute CUSUM 3h HL，运行在 Burst-Turn 总字数上)；
 * 4. 4 互斥语境桶 + 习惯缺失检测器 (Baseline Absence Detector，察觉平时高频亲昵称呼突然消失)；
 * 5. 持久化 message-merge cadence，热路径写盘 < 1.5ms。
 */
import { cleanStr, REGIME_CODES } from './schema.js';

const CQ_RE = /\[CQ:[^\]]+\]/gi;
const URL_RE = /https?:\/\/\S+/gi;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu;

const PROBE_GUARDED_RE = /^(?:[?？]+|算了|随便|哦+|嗯+|行吧?|没事|好吧|是吗|那你不找我|不找我|懒得说|随你)[。.!！?？~～]*$/;
const PROBE_COMPARE_RE = /(?:以前(?:都|还)?会|现在(?:都)?不|那你不|你是不是不|嫌我|烦我了|不想理我)/;
const VULNERABLE_RE = /(?:好累|心累|乏力|烦死了|委屈|难过|难受|想哭|崩溃|抱抱|不想动|好难受|压力好大|睡不着|失眠|唉|呜呜|头疼|不舒服|麻了|撑不住)/;
const POSITIVE_SURGE_RE = /(?:太开心|好开心|超开心|开心死|太爽了|好爽|绝了|中奖|太棒了|终于搞定|成功了|赢了|哈哈哈哈|嘿嘿嘿|好耶|幸福|太好了|圆满|出片|excited|so\s*happy|awesome|yay|嬉しい|楽しすぎ|最高|やった)/i;
const DEEP_CONNECTOR_RE = /(?:其实|但是|因为|所以|觉得|不过|主要是|问题在于|我觉得|说实话|反思|复盘|规划|方案)/;
const DEFAULT_PET_NAME_CANDIDATES = ['老婆', '宝宝', '宝贝', '亲爱的', '小猫', '乖宝', '媳妇', '妈妈', '姐姐', '乖乖'];
const PET_NAME_VERB_PREFIX_RE = /^(?:叫|喊|称呼?|管)/;

export const TD_LLH_NUM_BINS = 49;
const EXACT_MAX = 30;
const LOG_BINS = 18;
const LOG_MIN = 31;
const LOG_MAX = 512;

// 预计算 49 桶边界：bins[0..29] 精确代表长度 1..30；bins[30..47] 对数等比覆盖 31..512；bins[48] >= 512
const BIN_LOWERS = (() => {
  const arr = new Array(TD_LLH_NUM_BINS).fill(1);
  for (let i = 0; i < EXACT_MAX; i += 1) arr[i] = i + 1;
  const ratio = Math.pow(LOG_MAX / LOG_MIN, 1 / LOG_BINS);
  for (let j = 0; j < LOG_BINS; j += 1) {
    arr[EXACT_MAX + j] = Math.round(LOG_MIN * Math.pow(ratio, j));
  }
  arr[TD_LLH_NUM_BINS - 1] = LOG_MAX;
  return arr;
})();

const BIN_UPPERS = (() => {
  const arr = new Array(TD_LLH_NUM_BINS).fill(1);
  for (let i = 0; i < EXACT_MAX; i += 1) arr[i] = i + 1;
  for (let j = 0; j < LOG_BINS - 1; j += 1) {
    arr[EXACT_MAX + j] = Math.max(BIN_LOWERS[EXACT_MAX + j], BIN_LOWERS[EXACT_MAX + j + 1] - 1);
  }
  arr[EXACT_MAX + LOG_BINS - 1] = LOG_MAX - 1;
  arr[TD_LLH_NUM_BINS - 1] = 1024;
  return arr;
})();

const SLOW_HALF_LIFE_MS = 28 * 86_400_000;
const FAST_HALF_LIFE_MS = 2 * 86_400_000;
const ACUTE_HALF_LIFE_MS = 3 * 3_600_000;
const BURST_TURN_GAP_MS = 25_000;
const HOUR_BURST_CAP_FREE = 12;
const CUSUM_SLACK = 0.35;
const CUSUM_THRESHOLD = 8.0;

export function stripStatsNoise(raw) {
  return String(raw ?? '')
    .replace(CQ_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function bucketIndexForLength(len) {
  const n = Math.max(1, Math.round(Number(len) || 1));
  if (n <= EXACT_MAX) return n - 1;
  if (n >= LOG_MAX) return TD_LLH_NUM_BINS - 1;
  const frac = Math.log(n / LOG_MIN) / Math.log(LOG_MAX / LOG_MIN);
  const idx = EXACT_MAX + Math.floor(frac * LOG_BINS);
  return Math.min(TD_LLH_NUM_BINS - 2, Math.max(EXACT_MAX, idx));
}

export function quantileFromBins(bins, q) {
  if (!Array.isArray(bins) || bins.length !== TD_LLH_NUM_BINS) return 0;
  let total = 0;
  for (let i = 0; i < TD_LLH_NUM_BINS; i += 1) total += Math.max(0, Number(bins[i]) || 0);
  if (total <= 1e-9) return 0;
  const target = Math.min(1, Math.max(0, Number(q) || 0.5)) * total;
  let acc = 0;
  for (let i = 0; i < TD_LLH_NUM_BINS; i += 1) {
    const c = Math.max(0, Number(bins[i]) || 0);
    if (acc + c >= target && c > 0) {
      if (i < EXACT_MAX) return i + 1;
      const within = (target - acc) / c;
      const lo = BIN_LOWERS[i];
      const hi = BIN_UPPERS[i];
      return Math.round((lo + within * (hi - lo)) * 10) / 10;
    }
    acc += c;
  }
  return BIN_LOWERS[TD_LLH_NUM_BINS - 1];
}

export function ratioBelowOrAboveFromBins(bins, threshold, mode = 'lte') {
  if (!Array.isArray(bins) || bins.length !== TD_LLH_NUM_BINS) return 0;
  let total = 0;
  let matched = 0;
  for (let i = 0; i < TD_LLH_NUM_BINS; i += 1) {
    const c = Math.max(0, Number(bins[i]) || 0);
    if (c <= 0) continue;
    total += c;
    const mid = (BIN_LOWERS[i] + BIN_UPPERS[i]) / 2;
    if (mode === 'lte' ? mid <= threshold : mid >= threshold) matched += c;
  }
  return total > 0 ? Math.round((matched / total) * 100) : 0;
}

export function makeEmptyBins() {
  return new Array(TD_LLH_NUM_BINS).fill(0);
}

function parseBins(raw) {
  try {
    const arr = JSON.parse(String(raw || '[]'));
    if (Array.isArray(arr) && arr.length === TD_LLH_NUM_BINS) {
      return arr.map((x) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Number(x) : 0));
    }
  } catch {}
  return makeEmptyBins();
}

function sumBins(bins) {
  let s = 0;
  for (let i = 0; i < bins.length; i += 1) s += bins[i];
  return s;
}

function decayBinsInPlace(bins, dtMs, halfLifeMs) {
  if (!(dtMs > 0) || !(halfLifeMs > 0)) return 1;
  const factor = Math.pow(0.5, dtMs / halfLifeMs);
  if (factor >= 0.999999) return 1;
  for (let i = 0; i < bins.length; i += 1) {
    bins[i] = bins[i] * factor;
    if (bins[i] < 1e-9) bins[i] = 0;
  }
  return factor;
}

function computeHourlyWeight(hourMsgCount) {
  const c = Math.max(0, Number(hourMsgCount) || 0);
  if (c <= HOUR_BURST_CAP_FREE) return 1.0;
  return 1.0 / (1.0 + (c - HOUR_BURST_CAP_FREE) / 6.0);
}

/**
 * 0-Token 确定性 4 语境桶分类（优先级：R4 试探 > R2 脆弱宣泄 > R3 深度讨论 > R1 日常闲聊）。
 * 同时支持挂载 LLM 编译的私人触发词表！
 */
export function classifyTurnRegime(turnText, {
  bubbleCount = 1,
  slowP75 = 18,
  acuteCusumNeg = 0,
  replyLatencyMs = 0,
  bioSleepPressureS = 0,
  compiledSignals = null,
  compiledDecoders = null,
} = {}) {
  const text = cleanStr(turnText, 600);
  const compact = text.replace(/\s+/g, '');
  if (!compact) return 'R1_CASUAL_BURST';

  const probeCustom = Array.isArray(compiledSignals?.subtext_bid_decoder) ? compiledSignals.subtext_bid_decoder : [];
  const vulnCustom = Array.isArray(compiledSignals?.emotional_playbook) ? compiledSignals.emotional_playbook : [];
  const decCues = Array.isArray(compiledDecoders?.allTextCues) ? compiledDecoders.allTextCues : [];
  const hitDecProbe = decCues.some((d) => d.moodState === 'guarded_probing' && d.cue.length >= 2 && compact.includes(d.cue));
  const hitDecVuln = decCues.some((d) => (d.moodState === 'tired_drained' || d.moodState === 'hurt_sad' || d.moodState === 'angry_irritated') && d.cue.length >= 2 && compact.includes(d.cue));

  const hitProbeCustom = probeCustom.some((s) => s.length >= 2 && compact.includes(s));
  if (
    PROBE_GUARDED_RE.test(compact)
    || PROBE_COMPARE_RE.test(compact)
    || hitProbeCustom
    || hitDecProbe
    || (bubbleCount === 1 && compact.length <= 3 && acuteCusumNeg >= CUSUM_THRESHOLD && replyLatencyMs > 0 && replyLatencyMs < 120_000)
  ) {
    return 'R4_PROBE_GUARDED';
  }

  const hitVulnCustom = vulnCustom.some((s) => s.length >= 2 && compact.includes(s));
  if (
    VULNERABLE_RE.test(compact)
    || hitVulnCustom
    || hitDecVuln
    || (bioSleepPressureS > 0.72 && compact.length >= Math.max(24, slowP75 * 1.5))
  ) {
    return 'R2_EMOTIONAL_VULNERABLE';
  }

  if (compact.length >= Math.max(18, slowP75) && (DEEP_CONNECTOR_RE.test(compact) || compact.length >= 42)) {
    return 'R3_DEEP_RANT_DISCUSS';
  }

  return 'R1_CASUAL_BURST';
}

export function createStatsEngine({
  runtimeDb,
  getCircadianStatus = () => null,
  now = () => Date.now(),
} = {}) {
  let compiledSignals = {};
  let compiledDecoders = { decoders: [], byMood: {}, allTextCues: [], allAbsenceCues: [] };
  let lastCompanionReplyTs = 0;
  let activeTurn = null; // { channelForm, bubbles: [{text, ts}], firstTs, lastTs, replyLatencyMs }

  function ensureHistRow(scale, regime) {
    let row = runtimeDb.prepare('SELECT * FROM world_end_stat_histograms WHERE scale = ? AND regime = ?').get(scale, regime);
    if (!row) {
      const empty = JSON.stringify(makeEmptyBins());
      runtimeDb.prepare(`
        INSERT OR IGNORE INTO world_end_stat_histograms (
          scale, regime, turn_bins_json, bubble_bins_json, effective_mass,
          hour_bucket, hour_msg_count, acute_cusum_pos, acute_cusum_neg, last_ts_ms
        ) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0)
      `).run(scale, regime, empty, empty);
      row = runtimeDb.prepare('SELECT * FROM world_end_stat_histograms WHERE scale = ? AND regime = ?').get(scale, regime);
    }
    return row;
  }

  function ensureCadenceRow(channelForm = 'ALL') {
    let row = runtimeDb.prepare('SELECT * FROM world_end_cadence_state WHERE channel_form = ?').get(channelForm);
    if (!row) {
      runtimeDb.prepare(`
        INSERT OR IGNORE INTO world_end_cadence_state (
          channel_form, burst_len_ewma, inter_gap_ms_ewma, reply_latency_ewma,
          pet_name_rate_ewma, pet_name_tokens_json, absence_streak, effective_turns, cadence_users_json, last_ts_ms
        ) VALUES (?, 1.5, 2200, 35000, 0, '{}', 0, 0, '{}', 0)
      `).run(channelForm);
      row = runtimeDb.prepare('SELECT * FROM world_end_cadence_state WHERE channel_form = ?').get(channelForm);
    }
    return row;
  }

  function updateHistogramBucket(scale, regime, turnChars, bubbleCharsList, tsMs, halfLifeMs, { updateCusum = false, slowP50 = 11, sigmaRob = 0.55 } = {}) {
    const row = ensureHistRow(scale, regime);
    const turnBins = parseBins(row.turn_bins_json);
    const bubbleBins = parseBins(row.bubble_bins_json);
    const lastTs = Number(row.last_ts_ms) || 0;
    const dtMs = lastTs > 0 && tsMs > lastTs ? (tsMs - lastTs) : 0;

    decayBinsInPlace(turnBins, dtMs, halfLifeMs);
    decayBinsInPlace(bubbleBins, dtMs, halfLifeMs);

    const hourBucket = Math.floor(tsMs / 3_600_000);
    const prevHourBucket = Number(row.hour_bucket) || 0;
    const nextHourCount = prevHourBucket === hourBucket ? ((Number(row.hour_msg_count) || 0) + 1) : 1;
    const w = computeHourlyWeight(nextHourCount);

    turnBins[bucketIndexForLength(turnChars)] += w;
    for (const bLen of bubbleCharsList) {
      bubbleBins[bucketIndexForLength(bLen)] += w / Math.max(1, bubbleCharsList.length);
    }

    let cusumPos = Number(row.acute_cusum_pos) || 0;
    let cusumNeg = Number(row.acute_cusum_neg) || 0;
    if (updateCusum) {
      const acuteDecay = dtMs > 0 ? Math.pow(0.5, dtMs / ACUTE_HALF_LIFE_MS) : 1;
      const baseP50 = slowP50 > 0 ? slowP50 : 11;
      const sig = Math.max(0.25, sigmaRob || 0.55);
      const zt = Math.max(-3.5, Math.min(3.5, (Math.log(1 + turnChars) - Math.log(1 + baseP50)) / sig));
      cusumPos = Math.max(0, acuteDecay * cusumPos + zt - CUSUM_SLACK);
      cusumNeg = Math.max(0, acuteDecay * cusumNeg - zt - CUSUM_SLACK);
    }

    const effMass = sumBins(turnBins);
    runtimeDb.prepare(`
      UPDATE world_end_stat_histograms
      SET turn_bins_json = ?, bubble_bins_json = ?, effective_mass = ?,
          hour_bucket = ?, hour_msg_count = ?, acute_cusum_pos = ?, acute_cusum_neg = ?, last_ts_ms = ?
      WHERE scale = ? AND regime = ?
    `).run(
      JSON.stringify(turnBins),
      JSON.stringify(bubbleBins),
      Math.round(effMass * 1000) / 1000,
      hourBucket,
      nextHourCount,
      Math.round(cusumPos * 1000) / 1000,
      Math.round(cusumNeg * 1000) / 1000,
      Math.max(lastTs, tsMs),
      scale,
      regime,
    );

    return { turnBins, bubbleBins, effMass, cusumPos, cusumNeg };
  }

  function updateCadenceAndAbsence(turn, tsMs, channelForm = 'ALL') {
    const row = ensureCadenceRow(channelForm);
    const alpha = 0.08;
    const prevTurns = Number(row.effective_turns) || 0;
    const nextTurns = prevTurns + 1;
    const w = prevTurns < 5 ? (1 / nextTurns) : alpha;

    const nextBurst = (Number(row.burst_len_ewma) || 1.5) * (1 - w) + turn.bubbleCount * w;
    let nextGap = Number(row.inter_gap_ms_ewma) || 2200;
    if (turn.interGaps.length > 0) {
      const meanGap = turn.interGaps.reduce((a, b) => a + b, 0) / turn.interGaps.length;
      nextGap = nextGap * (1 - w) + meanGap * w;
    }
    let nextLat = Number(row.reply_latency_ewma) || 35000;
    if (turn.replyLatencyMs >= 1000 && turn.replyLatencyMs <= 1800_000) {
      nextLat = nextLat * (1 - w) + turn.replyLatencyMs * w;
    }

    // 习惯缺失检测：统计主人高频亲昵称呼基线（如“老婆/妈妈”），连发多回合突然归零即预警
    let tokenCounts = {};
    try { tokenCounts = JSON.parse(row.pet_name_tokens_json || '{}') || {}; } catch {}
    const customPetNames = (Array.isArray(compiledSignals?.pet_names) ? compiledSignals.pet_names : [])
      .filter((s) => s && s.length <= 6 && !PET_NAME_VERB_PREFIX_RE.test(s));
    const watchTerms = [...new Set([...DEFAULT_PET_NAME_CANDIDATES, ...customPetNames])];
    let hitPetName = false;
    for (const term of watchTerms) {
      if (term && turn.joinedText.includes(term)) {
        tokenCounts[term] = (Number(tokenCounts[term]) || 0) + 1;
        hitPetName = true;
      }
    }
    const nextPetRate = (Number(row.pet_name_rate_ewma) || 0) * (1 - w) + (hitPetName ? 1 : 0) * w;
    const prevStreak = Number(row.absence_streak) || 0;
    const nextStreak = hitPetName ? 0 : (nextPetRate >= 0.16 && nextTurns >= 12 ? prevStreak + 1 : 0);

    runtimeDb.prepare(`
      UPDATE world_end_cadence_state
      SET burst_len_ewma = ?, inter_gap_ms_ewma = ?, reply_latency_ewma = ?,
          pet_name_rate_ewma = ?, pet_name_tokens_json = ?, absence_streak = ?,
          effective_turns = ?, last_ts_ms = ?
      WHERE channel_form = ?
    `).run(
      Math.round(nextBurst * 100) / 100,
      Math.round(nextGap),
      Math.round(nextLat),
      Math.round(nextPetRate * 1000) / 1000,
      JSON.stringify(tokenCounts),
      nextStreak,
      nextTurns,
      Math.max(Number(row.last_ts_ms) || 0, tsMs),
      channelForm,
    );

    const topPetNames = Object.entries(tokenCounts)
      .filter(([k]) => k && !PET_NAME_VERB_PREFIX_RE.test(k))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);
    return {
      burstLenEwma: nextBurst,
      interGapMsEwma: nextGap,
      replyLatencyEwma: nextLat,
      petNameRateEwma: nextPetRate,
      absenceStreak: nextStreak,
      topPetNames,
      absenceAlert: nextStreak >= 4 && nextPetRate >= 0.18 && nextTurns >= 16,
    };
  }

  function computeFastSnapshot(tsMs, absenceInfo = null, { persist = true } = {}) {
    const slowRow = ensureHistRow('slow_28d', 'ALL');
    const fastRow = ensureHistRow('fast_2d', 'ALL');
    const slowBins = parseBins(slowRow.turn_bins_json);
    const fastBins = parseBins(fastRow.turn_bins_json);

    // 读取前同步惰性衰减，避免久未聊天残留陈旧 Fast/Acute
    const slowDt = slowRow.last_ts_ms > 0 && tsMs > slowRow.last_ts_ms ? (tsMs - slowRow.last_ts_ms) : 0;
    const fastDt = fastRow.last_ts_ms > 0 && tsMs > fastRow.last_ts_ms ? (tsMs - fastRow.last_ts_ms) : 0;
    decayBinsInPlace(slowBins, slowDt, SLOW_HALF_LIFE_MS);
    decayBinsInPlace(fastBins, fastDt, FAST_HALF_LIFE_MS);

    const slowP25 = quantileFromBins(slowBins, 0.25);
    const slowP50 = quantileFromBins(slowBins, 0.50);
    const slowP75 = quantileFromBins(slowBins, 0.75);
    const slowP90 = quantileFromBins(slowBins, 0.90);
    const fastP50 = quantileFromBins(fastBins, 0.50);

    const nSlow = sumBins(slowBins);
    const nFast = sumBins(fastBins);
    const sigmaRob = Math.max((Math.log(1 + slowP75) - Math.log(1 + slowP25)) / 1.349, 0.25);
    const dEff = slowP50 > 0 && fastP50 > 0
      ? (Math.log(1 + fastP50) - Math.log(1 + slowP50)) / sigmaRob
      : 0;
    const seDelta = (nFast >= 6 && nSlow >= 12)
      ? Math.sqrt(Math.PI / 2) * sigmaRob * Math.sqrt((1 / nFast) + (1 / nSlow))
      : Infinity;
    const zMed = Number.isFinite(seDelta) && seDelta > 0
      ? (Math.log(1 + fastP50) - Math.log(1 + slowP50)) / seDelta
      : 0;

    let lengthState = 'STABLE';
    if (nSlow >= 20 && nFast >= 6 && Math.abs(zMed) >= 2.2 && Math.abs(dEff) >= 0.20) {
      lengthState = zMed > 0 ? 'LONGER_RECENTLY' : 'TERSER_RECENTLY';
    }

    const acuteDecay = fastDt > 0 ? Math.pow(0.5, fastDt / ACUTE_HALF_LIFE_MS) : 1;
    const cusumPos = (Number(fastRow.acute_cusum_pos) || 0) * acuteDecay;
    const cusumNeg = (Number(fastRow.acute_cusum_neg) || 0) * acuteDecay;
    let acuteState = 'NORMAL';
    if (cusumPos >= CUSUM_THRESHOLD) acuteState = 'ACUTE_VERBOSE_BURST';
    else if (cusumNeg >= CUSUM_THRESHOLD) acuteState = 'ACUTE_TERSE_DROP';

    const absenceAlert = Boolean(absenceInfo?.absenceAlert);
    const absenceDetail = absenceAlert
      ? `平时常叫「${(absenceInfo.topPetNames || []).slice(0, 2).join('/')}」，已连续 ${absenceInfo.absenceStreak} 轮未出现`
      : '';

    const snap = {
      computedAtMs: tsMs,
      slowP25,
      slowP50,
      slowP75,
      slowP90,
      fastP50,
      sigmaRob: Math.round(sigmaRob * 1000) / 1000,
      zMed: Math.round(zMed * 100) / 100,
      effectD: Math.round(dEff * 100) / 100,
      nSlow: Math.round(nSlow * 10) / 10,
      nFast: Math.round(nFast * 10) / 10,
      lengthState,
      acuteState,
      cusumPos: Math.round(cusumPos * 100) / 100,
      cusumNeg: Math.round(cusumNeg * 100) / 100,
      absenceAlert,
      absenceDetail,
    };

    if (persist) {
      runtimeDb.prepare(`
        INSERT INTO world_end_fast_snapshots (
          computed_at_ms, slow_p25, slow_p50, slow_p75, slow_p90, fast_p50,
          z_med, effect_d, length_state, acute_state, absence_alert, absence_detail
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        tsMs, slowP25, slowP50, slowP75, slowP90, fastP50,
        snap.zMed, snap.effectD, lengthState, acuteState,
        absenceAlert ? 1 : 0, absenceDetail,
      );
      // 仅保留近 48 条快照防止无限膨胀
      runtimeDb.prepare(`
        DELETE FROM world_end_fast_snapshots
        WHERE snapshot_id NOT IN (
          SELECT snapshot_id FROM world_end_fast_snapshots ORDER BY computed_at_ms DESC LIMIT 48
        )
      `).run();
    }
    return snap;
  }

  function commitTurn(turn, { persistSnapshot = true } = {}) {
    if (!turn || !turn.bubbles.length) return null;
    const bubbleLens = turn.bubbles.map((b) => Math.max(1, b.text.length));
    const totalChars = bubbleLens.reduce((a, b) => a + b, 0);
    const joinedText = turn.bubbles.map((b) => b.text).join(' ');
    const interGaps = [];
    for (let i = 1; i < turn.bubbles.length; i += 1) {
      const g = turn.bubbles[i].ts - turn.bubbles[i - 1].ts;
      if (g >= 80 && g <= BURST_TURN_GAP_MS) interGaps.push(g);
    }

    const slowAllBefore = ensureHistRow('slow_28d', 'ALL');
    const fastAllBefore = ensureHistRow('fast_2d', 'ALL');
    const slowBinsBefore = parseBins(slowAllBefore.turn_bins_json);
    const slowP25 = quantileFromBins(slowBinsBefore, 0.25) || 6;
    const slowP50 = quantileFromBins(slowBinsBefore, 0.50) || 11;
    const slowP75 = quantileFromBins(slowBinsBefore, 0.75) || 18;
    const sigmaRob = Math.max((Math.log(1 + slowP75) - Math.log(1 + slowP25)) / 1.349, 0.25);

    const circ = getCircadianStatus?.(turn.lastTs) || null;
    const regime = classifyTurnRegime(joinedText, {
      bubbleCount: turn.bubbles.length,
      slowP75,
      acuteCusumNeg: Number(fastAllBefore.acute_cusum_neg) || 0,
      replyLatencyMs: turn.replyLatencyMs || 0,
      bioSleepPressureS: Number(circ?.aiSleepPressureS) || 0,
      compiledSignals,
      compiledDecoders,
    });

    updateHistogramBucket('slow_28d', 'ALL', totalChars, bubbleLens, turn.lastTs, SLOW_HALF_LIFE_MS);
    updateHistogramBucket('fast_2d', 'ALL', totalChars, bubbleLens, turn.lastTs, FAST_HALF_LIFE_MS, {
      updateCusum: true,
      slowP50,
      sigmaRob,
    });
    updateHistogramBucket('slow_28d', regime, totalChars, bubbleLens, turn.lastTs, SLOW_HALF_LIFE_MS);
    updateHistogramBucket('fast_2d', regime, totalChars, bubbleLens, turn.lastTs, FAST_HALF_LIFE_MS);

    const cadenceOut = updateCadenceAndAbsence(
      { bubbleCount: turn.bubbles.length, interGaps, replyLatencyMs: turn.replyLatencyMs || 0, joinedText },
      turn.lastTs,
      'ALL',
    );
    if (turn.channelForm && turn.channelForm !== 'ALL') {
      updateCadenceAndAbsence(
        { bubbleCount: turn.bubbles.length, interGaps, replyLatencyMs: turn.replyLatencyMs || 0, joinedText },
        turn.lastTs,
        turn.channelForm,
      );
    }

    const snap = computeFastSnapshot(turn.lastTs, cadenceOut, { persist: persistSnapshot });
    return {
      regime,
      totalChars,
      bubbleCount: turn.bubbles.length,
      joinedText,
      cadence: cadenceOut,
      snapshot: snap,
    };
  }

  function flushPendingTurn({ persistSnapshot = true } = {}) {
    if (!activeTurn) return null;
    const t = activeTurn;
    activeTurn = null;
    return commitTurn(t, { persistSnapshot });
  }

  function observeOwnerMessage({ text = '', ts = now(), channelForm = 'qq' } = {}) {
    const cleaned = stripStatsNoise(text);
    if (!cleaned || cleaned.startsWith('/')) return { observed: false, reason: 'empty' };
    const tsMs = Number(ts) || now();
    let flushed = null;
    if (activeTurn && (tsMs - activeTurn.lastTs > BURST_TURN_GAP_MS || activeTurn.channelForm !== channelForm)) {
      flushed = flushPendingTurn({ persistSnapshot: true });
    }
    if (!activeTurn) {
      const replyLatencyMs = lastCompanionReplyTs > 0 && tsMs > lastCompanionReplyTs ? (tsMs - lastCompanionReplyTs) : 0;
      activeTurn = {
        channelForm: channelForm || 'qq',
        bubbles: [{ text: cleaned, ts: tsMs }],
        firstTs: tsMs,
        lastTs: tsMs,
        replyLatencyMs,
      };
    } else {
      activeTurn.bubbles.push({ text: cleaned, ts: tsMs });
      activeTurn.lastTs = tsMs;
    }
    return { observed: true, flushed, activeBubbles: activeTurn.bubbles.length };
  }

  function observeCompanionReply({ ts = now() } = {}) {
    const tsMs = Number(ts) || now();
    const flushed = flushPendingTurn({ persistSnapshot: true });
    if (tsMs > lastCompanionReplyTs) lastCompanionReplyTs = tsMs;
    return { flushed };
  }

  /**
   * 0-Token 全量历史流式重放（1,352 条消息耗时 < 100ms），一键重建精确 Slow/Fast TD-LLH 与连发节律基线。
   */
  function replayHistoricalMessages(rows = [], { reset = true } = {}) {
    if (reset) {
      runtimeDb.exec('DELETE FROM world_end_stat_histograms; DELETE FROM world_end_cadence_state; DELETE FROM world_end_fast_snapshots;');
    }
    activeTurn = null;
    lastCompanionReplyTs = 0;

    const sorted = (Array.isArray(rows) ? rows : [])
      .filter((r) => r && (r.text || r.plain))
      .slice()
      .sort((a, b) => (Number(a.ts_ms ?? a.ts ?? a.time) || 0) - (Number(b.ts_ms ?? b.ts ?? b.time) || 0));

    let ownerTurns = 0;
    let ownerMsgs = 0;
    let lastTs = now();

    for (const r of sorted) {
      const tsMs = Number(r.ts_ms ?? r.ts ?? r.time) || 0;
      if (!tsMs) continue;
      lastTs = Math.max(lastTs, tsMs);
      const isSelf = Number(r.is_self) === 1 || r.isSelf === true;
      if (isSelf) {
        if (activeTurn) {
          commitTurn(activeTurn, { persistSnapshot: false });
          activeTurn = null;
          ownerTurns += 1;
        }
        lastCompanionReplyTs = tsMs;
        continue;
      }
      const cleaned = stripStatsNoise(r.text ?? r.plain ?? '');
      if (!cleaned || cleaned.startsWith('/')) continue;
      ownerMsgs += 1;
      const ch = String(r.platform || 'qq').toLowerCase();
      if (activeTurn && (tsMs - activeTurn.lastTs > BURST_TURN_GAP_MS || activeTurn.channelForm !== ch)) {
        commitTurn(activeTurn, { persistSnapshot: false });
        activeTurn = null;
        ownerTurns += 1;
      }
      if (!activeTurn) {
        const lat = lastCompanionReplyTs > 0 && tsMs > lastCompanionReplyTs ? (tsMs - lastCompanionReplyTs) : 0;
        activeTurn = { channelForm: ch, bubbles: [{ text: cleaned, ts: tsMs }], firstTs: tsMs, lastTs: tsMs, replyLatencyMs: lat };
      } else {
        activeTurn.bubbles.push({ text: cleaned, ts: tsMs });
        activeTurn.lastTs = tsMs;
      }
    }
    if (activeTurn) {
      commitTurn(activeTurn, { persistSnapshot: false });
      activeTurn = null;
      ownerTurns += 1;
    }

    const cadenceRow = ensureCadenceRow('ALL');
    const snap = computeFastSnapshot(lastTs, {
      absenceAlert: Number(cadenceRow.absence_streak) >= 4 && Number(cadenceRow.pet_name_rate_ewma) >= 0.18,
      absenceStreak: Number(cadenceRow.absence_streak) || 0,
      topPetNames: Object.entries(JSON.parse(cadenceRow.pet_name_tokens_json || '{}')).filter(([k]) => k && !PET_NAME_VERB_PREFIX_RE.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k),
    }, { persist: true });

    return { ownerMsgs, ownerTurns, snapshot: snap };
  }

  function getLiveRegimeSnapshot(nowMs = now()) {
    const out = {};
    for (const r of REGIME_CODES) {
      const row = ensureHistRow('slow_28d', r);
      const bins = parseBins(row.turn_bins_json);
      const dt = row.last_ts_ms > 0 && nowMs > row.last_ts_ms ? (nowMs - row.last_ts_ms) : 0;
      decayBinsInPlace(bins, dt, SLOW_HALF_LIFE_MS);
      const mass = sumBins(bins);
      out[r] = {
        mass: Math.round(mass * 10) / 10,
        p25: quantileFromBins(bins, 0.25),
        p50: quantileFromBins(bins, 0.50),
        p75: quantileFromBins(bins, 0.75),
        p90: quantileFromBins(bins, 0.90),
        shortPct: ratioBelowOrAboveFromBins(bins, 10, 'lte'),
        longPct: ratioBelowOrAboveFromBins(bins, 30, 'gte'),
      };
    }
    return out;
  }

  /**
   * 构造控制台「懂主人的生命体征仪」全量快照 + 兼容旧字段。
   * 作息窗口 100% 只读自 circadian-engine 唯一真相源！
   */
  function getVitalSignsSnapshot({ circadian = null, receptivity = null, traitStats = null, nowMs = now() } = {}) {
    if (activeTurn && (nowMs - activeTurn.lastTs) > BURST_TURN_GAP_MS) {
      flushPendingTurn({ persistSnapshot: true });
    }
    const cadence = ensureCadenceRow('ALL');
    let petTokens = {};
    try { petTokens = JSON.parse(cadence.pet_name_tokens_json || '{}') || {}; } catch {}
    const topPetNames = Object.entries(petTokens).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
    const absenceInfo = {
      absenceAlert: Number(cadence.absence_streak) >= 4 && Number(cadence.pet_name_rate_ewma) >= 0.18 && Number(cadence.effective_turns) >= 16,
      absenceStreak: Number(cadence.absence_streak) || 0,
      topPetNames,
    };
    const fast = computeFastSnapshot(nowMs, absenceInfo, { persist: false });
    const regimes = getLiveRegimeSnapshot(nowMs);
    const allStats = regimes.ALL || { p25: 0, p50: 0, p75: 0, p90: 0, shortPct: 0, longPct: 0, mass: 0 };

    const fmtH = (h) => `${String(((Math.floor(Number(h) || 0) % 24) + 24) % 24).padStart(2, '0')}:00`;
    const sleepWindowLabel = (circadian && Number.isFinite(Number(circadian.learnedSleepStartHour)) && Number.isFinite(Number(circadian.learnedSleepEndHour)))
      ? `${fmtH(circadian.learnedSleepStartHour)} – ${fmtH(circadian.learnedSleepEndHour)}`
      : '作息校准中';

    const burstEwma = Math.round((Number(cadence.burst_len_ewma) || 1.5) * 10) / 10;
    const gapSec = Math.round(((Number(cadence.inter_gap_ms_ewma) || 2200) / 1000) * 10) / 10;
    const cadenceStyleLabel = burstEwma >= 2.2 ? '连发气泡党' : (burstEwma <= 1.25 ? '单句凝练党' : '自然混合节奏');

    const fastDriftLabel = fast.lengthState === 'LONGER_RECENTLY'
      ? `近期偏长谈 (Z=${fast.zMed > 0 ? '+' : ''}${fast.zMed})`
      : (fast.lengthState === 'TERSER_RECENTLY'
        ? `近期偏简短 (Z=${fast.zMed})`
        : (fast.acuteState === 'ACUTE_VERBOSE_BURST'
          ? '本轮正在长段倾诉'
          : (fast.acuteState === 'ACUTE_TERSE_DROP'
            ? '本轮回复明显骤冷'
            : (fast.absenceAlert ? '称呼习惯异常缺失' : '与长期基线平稳一致'))));

    const recPct = receptivity && Number.isFinite(Number(receptivity.score))
      ? Math.round(Number(receptivity.score) * 100)
      : null;

    return {
      // 新版 6 维生命体征仪真源
      vitals: {
        turnLengthRange: allStats.p50 > 0 ? `中位 ${allStats.p50} 字 (P25:${allStats.p25} ~ P75:${allStats.p75})` : '待采样校准',
        turnP25: allStats.p25,
        turnP50: allStats.p50,
        turnP75: allStats.p75,
        turnP90: allStats.p90,
        shortPct: allStats.shortPct,
        longPct: allStats.longPct,
        effectiveTurns: Math.round(Number(cadence.effective_turns) || 0),
        cadenceLabel: `${cadenceStyleLabel} · 均 ${burstEwma} 泡/轮 (${gapSec}s)`,
        burstLenEwma: burstEwma,
        interGapSec: gapSec,
        fastStateLabel: fastDriftLabel,
        lengthState: fast.lengthState,
        acuteState: fast.acuteState,
        zMed: fast.zMed,
        effectD: fast.effectD,
        absenceAlert: fast.absenceAlert,
        absenceDetail: fast.absenceDetail,
        circadianSleepWindow: sleepWindowLabel,
        circadianPhaseLabel: circadian?.dynamicPhaseLabel || '动态作息感知中',
        circadianConfidence: Math.round((Number(circadian?.learnedConfidence) || 0) * 100),
        receptivityPct: recPct,
        receptivityLabel: recPct !== null ? `30天买账度 ${recPct}%` : '积累主动互动中',
        verifiedCount: Number(traitStats?.verified) || 0,
        hypothesisCount: Number(traitStats?.hypothesis) || 0,
        pendingApprovalCount: Number(traitStats?.pending) || 0,
        tombstoneCount: Number(traitStats?.tombstones) || 0,
        regimes,
      },
      // 向下兼容旧版 fingerprint 契约字段（不再误导或跳变！）
      fingerprint: {
        avgChars: allStats.p50 || 0,
        p25: allStats.p25,
        p50: allStats.p50,
        p75: allStats.p75,
        p90: allStats.p90,
        structuredPct: recPct ?? Math.round((Number(circadian?.learnedConfidence) || 0) * 100),
        punctuationStyle: `${cadenceStyleLabel} · ${fastDriftLabel}`,
        peakWindow: sleepWindowLabel,
        metricsCount: 6,
      },
      fastSnapshot: fast,
    };
  }

  function exportCadenceUsers() {
    const row = ensureCadenceRow('ALL');
    try { return JSON.parse(row.cadence_users_json || '{}') || {}; } catch { return {}; }
  }

  function saveCadenceUsers(usersObj) {
    if (!usersObj || typeof usersObj !== 'object') return;
    ensureCadenceRow('ALL');
    runtimeDb.prepare('UPDATE world_end_cadence_state SET cadence_users_json = ? WHERE channel_form = ?')
      .run(JSON.stringify(usersObj), 'ALL');
  }

  function setCompiledSignals(map) {
    compiledSignals = (map && typeof map === 'object') ? map : {};
  }

  function setCompiledDecoders(radar) {
    compiledDecoders = (radar && typeof radar === 'object')
      ? radar
      : { decoders: [], byMood: {}, allTextCues: [], allAbsenceCues: [] };
  }

  function matchEmotionDecoders(text = '') {
    const compact = cleanStr(text, 400).toLowerCase();
    if (!compact || !Array.isArray(compiledDecoders?.decoders) || !compiledDecoders.decoders.length) {
      return [];
    }
    const hits = [];
    for (const d of compiledDecoders.decoders) {
      const matchedCues = (d.textMicroCues || []).filter((c) => c && c.length >= 2 && compact.includes(c.toLowerCase()));
      if (matchedCues.length > 0) {
        hits.push({ decoder: d, matchedCues, score: matchedCues.length + (d.crossSourceCnt >= 2 ? 0.5 : 0) });
      }
    }
    return hits.sort((a, b) => b.score - a.score);
  }

  let lastMoodShiftRecord = { tsMs: 0, polarity: 'neutral', reasons: [] };

  /**
   * 0-Token 双向情绪突变检测（负面/骤冷/称呼消失 + 正向突然开心/亢奋 + L2 私人微表情解码器）
   * 供私聊入站异步补拉 X 推文与 Hook #12 多维情绪融合共享。
   */
  function detectMoodShiftSignals(text = '', { nowMs = now() } = {}) {
    const compact = cleanStr(text, 400);
    if (!compact || compact.startsWith('/')) {
      return { shifted: false, polarity: 'neutral', score: 0, reasons: [], matchedDecoders: [] };
    }
    const matchedDecoders = matchEmotionDecoders(compact);
    const circ = getCircadianStatus?.(nowMs) || null;
    const vitals = getVitalSignsSnapshot({ circadian: circ, nowMs });
    const fast = vitals?.fastSnapshot || {};
    const regime = classifyTurnRegime(compact, {
      slowP75: fast.slowP75 || 18,
      bioSleepPressureS: Number(circ?.aiSleepPressureS) || 0,
      compiledSignals,
      compiledDecoders,
    });

    const negReasons = [];
    const posReasons = [];

    if (VULNERABLE_RE.test(compact) || regime === 'R2_EMOTIONAL_VULNERABLE') negReasons.push('情绪低落/疲惫表述');
    if (regime === 'R4_PROBE_GUARDED') negReasons.push('语气突然戒备试探');
    if (fast.acuteState === 'ACUTE_TERSE_DROP') negReasons.push('回复字数急性骤冷');
    if (fast.absenceAlert) negReasons.push(fast.absenceDetail || '高频亲昵称呼突然消失');

    for (const hit of matchedDecoders) {
      const ms = String(hit?.decoder?.moodState || '');
      if (['tired_drained', 'hurt_sad', 'angry_irritated', 'anxious_stressed', 'guarded_probing'].includes(ms)) {
        negReasons.push(`微表情(${hit.decoder.moodLabel})`);
      } else if (['happy_excited', 'warm_affectionate', 'proud_excited'].includes(ms)) {
        posReasons.push(`微表情(${hit.decoder.moodLabel})`);
      }
    }

    if (POSITIVE_SURGE_RE.test(compact)) posReasons.push('突然开心/兴奋表述');
    if (fast.acuteState === 'ACUTE_VERBOSE_BURST' && negReasons.length === 0 && posReasons.length > 0) {
      posReasons.push('突然话多分享欲爆发');
    }

    if (negReasons.length > 0) {
      const res = { shifted: true, polarity: 'negative', score: Math.min(1, 0.65 + negReasons.length * 0.12), reasons: [...new Set(negReasons)].slice(0, 3), matchedDecoders };
      lastMoodShiftRecord = { tsMs: nowMs, polarity: 'negative', reasons: res.reasons };
      return res;
    }
    if (posReasons.length > 0) {
      const res = { shifted: true, polarity: 'positive', score: Math.min(1, 0.62 + posReasons.length * 0.12), reasons: [...new Set(posReasons)].slice(0, 3), matchedDecoders };
      lastMoodShiftRecord = { tsMs: nowMs, polarity: 'positive', reasons: res.reasons };
      return res;
    }
    return { shifted: false, polarity: 'neutral', score: 0, reasons: [], matchedDecoders };
  }

  function getRecentMoodShiftRecord(maxAgeMs = 45 * 60_000, nowMs = now()) {
    if (!lastMoodShiftRecord.tsMs || (nowMs - lastMoodShiftRecord.tsMs) > maxAgeMs) return null;
    return { ...lastMoodShiftRecord };
  }

  return {
    observeOwnerMessage,
    observeCompanionReply,
    flushPendingTurn,
    replayHistoricalMessages,
    getVitalSignsSnapshot,
    getLiveRegimeSnapshot,
    exportCadenceUsers,
    saveCadenceUsers,
    setCompiledSignals,
    setCompiledDecoders,
    matchEmotionDecoders,
    detectMoodShiftSignals,
    getRecentMoodShiftRecord,
    classifyTurnRegime: (txt, opts = {}) => classifyTurnRegime(txt, { ...opts, compiledSignals, compiledDecoders }),
  };
}
