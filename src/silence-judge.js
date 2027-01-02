/**
 * 沉默轮旁路判官 (src/silence-judge.js)
 *
 * 作用：
 *   当群聊里一条**非直接点名**消息命中随机概率或泛关键词时，不直接拉起主对话（动辄消耗 1.5w~3w tokens 上下文），
 *   先在网关层以极低延迟零成本判断「这条消息有没有搭话价值」：
 *   - off   ：关闭旁路判官（保持原唤醒流程）；
 *   - shadow：影子模式（仅统计命中率与可省流量，不实际拦截，安全观察期推荐）；
 *   - active：正式省流拦截模式（score < threshold 时直接 0 Token 静默跳过）。
 *
 * 铁律：凡私聊、`@`、引用猫猫、叫名字、拍一拍等直接点名唤醒，100% 旁路直放，永不误拦。
 */

export const DEFAULT_SILENCE_JUDGE_CONFIG = Object.freeze({
  mode: 'shadow', // 'off' | 'shadow' | 'active'
  threshold: 0.45,
});

export function normalizeSilenceJudgeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = ['off', 'shadow', 'active'].includes(src.mode) ? src.mode : DEFAULT_SILENCE_JUDGE_CONFIG.mode;
  const rawTh = Number(src.threshold);
  const threshold = Number.isFinite(rawTh) ? Math.min(0.95, Math.max(0.1, Number(rawTh.toFixed(2)))) : DEFAULT_SILENCE_JUDGE_CONFIG.threshold;
  return { mode, threshold };
}

const NOISE_ONLY_RE = /^(?:[哈啊哦嗯哼啧呃额呵嘿嘻呀哇草艹卧槽牛批nb6？?！!。.、,~～]+|\[(?:表情|动画表情|图片|语音|视频)[^\]]*\]|\d{1,6}|[a-zA-Z]{1,3}|[+＋]1|确实|好耶|收到|行吧|可以|懂了|乐|典|绷|急|寄|笑死|哈哈+|[123456]+)$/i;
const ENGAGING_TOPIC_RE = /[?？吗呢啥怎么为啥为什么谁哪推荐看看试试帮觉得意思好不好]/;
const POSITIVE_ECHO_RE = /(?:哈哈|hhh|233|笑死|确实|666|草|乐|绷|好耶|有道理|懂了)/i;

const DYAD_GAP_MS = 90 * 1000;
const DYAD_WINDOW_MS = 6 * 60 * 1000;
const BYPASS_WINDOW_MS = 5 * 60 * 1000;
const OFFLINE_SILENCE_MS = 15 * 60 * 1000;
const COLD_STRIKE_STEP = 0.05;
const COLD_MAX_DELTA = 0.15;
const COLD_DECAY_RESET_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeGroupKey(key = '') {
  return String(key || '').trim().toLowerCase();
}

function getMsgSpeakerId(m) {
  if (!m || typeof m !== 'object') return '';
  const id = m.userId ?? m.user_id ?? m.senderId ?? m.sender_id ?? m.sender ?? m.nickname ?? '';
  return String(id).trim();
}

/**
 * 0-Token 活跃双人子线检测：
 * 若最近 4~6 条群聊消息里不含猫猫近期发言（3 分钟内）、无人引用猫猫，
 * 且严格由 2 位不同人类发信人以 <90s 间隔交替对聊，判定为双人封闭子线。
 */
export function detectActiveDyadThread(recentMessages = [], nowMs = Date.now()) {
  const list = (Array.isArray(recentMessages) ? recentMessages : []).filter((m) => m && typeof m === 'object');
  if (list.length < 4) return { active: false, speakers: [], count: 0 };

  const hasRecentSelf = list.some((m) => m.isSelf && Number(m.time || 0) > 0 && (nowMs - Number(m.time)) < 3 * 60 * 1000);
  if (hasRecentSelf) return { active: false, speakers: [], count: 0 };

  const tail = list.slice(-6);
  const humanTail = [];
  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const m = tail[i];
    if (m.isSelf) break;
    const ts = Number(m.time || 0);
    if (ts <= 0 || (nowMs - ts) > DYAD_WINDOW_MS) break;
    if (m.quoteTargetIsSelf) return { active: false, speakers: [], count: 0 };
    const sp = getMsgSpeakerId(m);
    if (!sp) break;
    humanTail.unshift({ sp, ts });
  }

  if (humanTail.length < 4) return { active: false, speakers: [], count: humanTail.length };

  // 取尾部连续满足 <90s 间隔且发信人不超过 2 人的最长子段（至少 4 条）
  const dyadSeg = [humanTail[humanTail.length - 1]];
  const speakers = new Set([dyadSeg[0].sp]);
  for (let i = humanTail.length - 2; i >= 0; i -= 1) {
    const prev = humanTail[i];
    const next = dyadSeg[0];
    if (next.ts - prev.ts > DYAD_GAP_MS || next.ts < prev.ts) break;
    if (!speakers.has(prev.sp) && speakers.size >= 2) break;
    speakers.add(prev.sp);
    dyadSeg.unshift(prev);
  }

  if (dyadSeg.length < 4 || speakers.size !== 2) {
    return { active: false, speakers: [...speakers], count: dyadSeg.length };
  }

  let transitions = 0;
  for (let i = 1; i < dyadSeg.length; i += 1) {
    if (dyadSeg[i].sp !== dyadSeg[i - 1].sp) transitions += 1;
  }
  if (transitions < 2) {
    return { active: false, speakers: [...speakers], count: dyadSeg.length };
  }

  return { active: true, speakers: [...speakers], count: dyadSeg.length, transitions };
}

export function createSilenceJudge(initialConfig = DEFAULT_SILENCE_JUDGE_CONFIG) {
  let config = normalizeSilenceJudgeConfig(initialConfig);
  const groupColdState = new Map();
  const stats = {
    totalEvaluated: 0,
    directBypassed: 0,
    wouldSkip: 0,
    actuallyBlocked: 0,
    passed: 0,
    estimatedSavedTokens: 0,
    llmEvaluated: 0,
    llmOverrides: 0,
    llmFallbacks: 0,
    dyadBlocked: 0,
    bypassExclusions: 0,
    offlineAbstains: 0,
    recentDecisions: [], // 最近 20 条判定轨迹，供控制台抽检
  };

  function getOrCreateGroupCold(key) {
    const k = normalizeGroupKey(key);
    let st = groupColdState.get(k);
    if (!st) {
      st = {
        lastChimeAtMs: 0,
        lastChimeResolved: true,
        followHumanCount: 0,
        coldStrikes: 0,
        thresholdDelta: 0,
        lastStrikeAtMs: 0,
        offlineAbstains: 0,
      };
      groupColdState.set(k, st);
    }
    return st;
  }

  function refreshGroupColdDecay(key, nowMs = Date.now()) {
    const k = normalizeGroupKey(key);
    const st = groupColdState.get(k);
    if (!st) return 0;
    if (st.lastStrikeAtMs > 0 && (nowMs - st.lastStrikeAtMs) >= COLD_DECAY_RESET_MS) {
      st.coldStrikes = 0;
      st.thresholdDelta = 0;
      st.lastStrikeAtMs = 0;
    }
    return st.thresholdDelta;
  }

  function recordBotChime({ key = '', isDirect = false, nowMs = Date.now() } = {}) {
    const isPrivate = /^(?:(?:qq|wechat):)?private:/i.test(String(key || ''));
    if (isPrivate || isDirect || !key) return { tracked: false };
    const st = getOrCreateGroupCold(key);
    st.lastChimeAtMs = Number(nowMs) || Date.now();
    st.lastChimeResolved = false;
    st.followHumanCount = 0;
    return { tracked: true, key: normalizeGroupKey(key), lastChimeAtMs: st.lastChimeAtMs };
  }

  /**
   * 绕行排斥（Bypass Exclusion）vs 离线噪音归因：
   * - 5 分钟内群友继续聊了 >=2 句且完全跳过猫猫 -> 确认真冷场，动态抬高本群插嘴门槛（步进 +0.05，硬封顶 +0.15，7 天无新冷场自动清零）；
   * - 15 分钟内全群彻底静默无人发话 -> 判定对方忙/离线，0 惩罚弃权（abstain）；
   * - 对方直接 @/引用猫猫或 45 秒内正面起哄接梗 -> 视为接话成功，回落 1 档冷场惩罚。
   */
  function observeGroupPostChime({
    key = '',
    isSelf = false,
    isDirectToBot = false,
    quotedBot = false,
    text = '',
    nowMs = Date.now(),
  } = {}) {
    const isPrivate = /^(?:(?:qq|wechat):)?private:/i.test(String(key || ''));
    if (isPrivate || isSelf || !key) return { outcome: 'idle', thresholdDelta: 0 };
    const k = normalizeGroupKey(key);
    const st = groupColdState.get(k);
    const ts = Number(nowMs) || Date.now();
    refreshGroupColdDecay(k, ts);
    if (!st || st.lastChimeResolved || st.lastChimeAtMs <= 0) {
      return { outcome: 'idle', thresholdDelta: st?.thresholdDelta || 0 };
    }

    const dt = ts - st.lastChimeAtMs;
    if (dt < 0) return { outcome: 'idle', thresholdDelta: st.thresholdDelta };

    if (isDirectToBot || quotedBot) {
      st.lastChimeResolved = true;
      st.followHumanCount = 0;
      if (st.coldStrikes > 0) {
        st.coldStrikes = Math.max(0, st.coldStrikes - 1);
        st.thresholdDelta = Number(Math.min(COLD_MAX_DELTA, st.coldStrikes * COLD_STRIKE_STEP).toFixed(2));
        if (st.coldStrikes === 0) st.lastStrikeAtMs = 0;
      }
      return { outcome: 'engaged', coldStrikes: st.coldStrikes, thresholdDelta: st.thresholdDelta };
    }

    if (dt >= OFFLINE_SILENCE_MS) {
      st.lastChimeResolved = true;
      st.followHumanCount = 0;
      st.offlineAbstains += 1;
      stats.offlineAbstains += 1;
      return { outcome: 'offline_abstain', coldStrikes: st.coldStrikes, thresholdDelta: st.thresholdDelta };
    }

    if (dt <= BYPASS_WINDOW_MS) {
      const clean = String(text || '').trim();
      if (dt <= 45 * 1000 && clean.length <= 24 && POSITIVE_ECHO_RE.test(clean)) {
        st.lastChimeResolved = true;
        st.followHumanCount = 0;
        return { outcome: 'engaged_echo', coldStrikes: st.coldStrikes, thresholdDelta: st.thresholdDelta };
      }
      st.followHumanCount += 1;
      if (st.followHumanCount >= 2) {
        st.lastChimeResolved = true;
        st.followHumanCount = 0;
        st.coldStrikes += 1;
        st.lastStrikeAtMs = ts;
        st.thresholdDelta = Number(Math.min(COLD_MAX_DELTA, st.coldStrikes * COLD_STRIKE_STEP).toFixed(2));
        stats.bypassExclusions += 1;
        return { outcome: 'bypass_exclusion', coldStrikes: st.coldStrikes, thresholdDelta: st.thresholdDelta };
      }
      return { outcome: 'watching', followHumanCount: st.followHumanCount, thresholdDelta: st.thresholdDelta };
    }

    st.lastChimeResolved = true;
    st.followHumanCount = 0;
    return { outcome: 'neutral_timeout', coldStrikes: st.coldStrikes, thresholdDelta: st.thresholdDelta };
  }

  function getGroupPenaltyState(key = '', nowMs = Date.now()) {
    const k = normalizeGroupKey(key);
    refreshGroupColdDecay(k, nowMs);
    const st = groupColdState.get(k);
    if (!st) {
      return { coldStrikes: 0, thresholdDelta: 0, lastStrikeAtMs: 0, offlineAbstains: 0 };
    }
    return {
      coldStrikes: st.coldStrikes,
      thresholdDelta: st.thresholdDelta,
      lastStrikeAtMs: st.lastStrikeAtMs,
      offlineAbstains: st.offlineAbstains,
    };
  }

  function pushTrace(entry) {
    stats.recentDecisions.push(entry);
    if (stats.recentDecisions.length > 20) stats.recentDecisions.shift();
  }

  function getConfig() {
    return { ...config };
  }

  function updateConfig(next = {}) {
    config = normalizeSilenceJudgeConfig({ ...config, ...(next || {}) });
    return getConfig();
  }

  function evaluate({
    key = '',
    reason = '',
    text = '',
    recentMessages = [],
    isDirect = false,
    nowMs = Date.now(),
    groupThresholdDelta = 0,
  } = {}) {
    const cleanText = String(text ?? '').trim();
    const isPrivate = /^(?:(?:qq|wechat):)?private:/i.test(String(key || ''));

    // 直接点名唤醒、私聊与判官关闭时永远直通
    if (isDirect || isPrivate || config.mode === 'off') {
      stats.directBypassed += 1;
      return {
        speak: true,
        blocked: false,
        bypassed: true,
        wouldSkip: false,
        score: 1,
        reason: config.mode === 'off' ? 'judge_off' : 'direct_wake',
      };
    }

    stats.totalEvaluated += 1;

    // 5 维度轻量打分（满分 1.0）
    let score = 0.28;
    const reasons = [];

    // 1. 纯水词 / 单数字 / 复读短叹词直接大幅扣分
    if (!cleanText || NOISE_ONLY_RE.test(cleanText)) {
      score -= 0.25;
      reasons.push('纯水短句/感叹词');
    } else if (cleanText.length >= 16) {
      score += 0.28;
      reasons.push('信息量充足');
    } else if (cleanText.length >= 8) {
      score += 0.14;
      reasons.push('中等长度');
    }

    // 2. 含问号/求助/讨论意图的句子加分
    if (ENGAGING_TOPIC_RE.test(cleanText)) {
      score += 0.22;
      reasons.push('包含讨论/提问信号');
    }

    // 3. 对话连贯流检测：猫猫最近 3 分钟内发过言，则更像接着跟猫聊
    const recentSelf = (Array.isArray(recentMessages) ? recentMessages : [])
      .some((m) => m && m.isSelf && (nowMs - Number(m.time || 0)) < 3 * 60 * 1000);
    if (recentSelf) {
      score += 0.25;
      reasons.push('处于猫猫近期对话流');
    }

    // 4. 关键词触发比纯随机概率权重更高
    if (String(reason).startsWith('keyword:')) {
      score += 0.12;
      reasons.push('命中关键词');
    }

    // 5. 活跃双人封闭子线惩罚（4~6 条 2 人 <90s 间隔交替对聊，未带猫猫 -> -0.35 强抑制插嘴）
    const dyad = detectActiveDyadThread(recentMessages, nowMs);
    if (dyad.active) {
      score -= 0.35;
      stats.dyadBlocked += 1;
      reasons.push('活跃双人子线禁插嘴');
    }

    const coldDelta = refreshGroupColdDecay(key, nowMs);
    const nicheDeltaRaw = Number(groupThresholdDelta);
    const nicheDelta = Number.isFinite(nicheDeltaRaw) ? Math.max(-0.08, Math.min(0.15, Number(nicheDeltaRaw.toFixed(2)))) : 0;
    const effectiveThreshold = Math.min(0.95, Math.max(0.1, Number((config.threshold + coldDelta + nicheDelta).toFixed(2))));
    if (coldDelta > 0) reasons.push(`冷场自调+${coldDelta}`);
    if (nicheDelta !== 0) reasons.push(`群生态${nicheDelta > 0 ? '+' : ''}${nicheDelta}`);

    const boundedScore = Math.max(0, Math.min(1, Number(score.toFixed(2))));
    const shouldSkip = boundedScore < effectiveThreshold;
    const blocked = config.mode === 'active' && shouldSkip;

    if (shouldSkip) stats.wouldSkip += 1;
    else stats.passed += 1;

    if (blocked) {
      stats.actuallyBlocked += 1;
      stats.estimatedSavedTokens += 18000;
    }

    const summaryReason = reasons.join(' + ') || '常规评估';
    pushTrace({
      ts: nowMs,
      key,
      trigger: reason,
      text: cleanText.slice(0, 36),
      score: boundedScore,
      threshold: effectiveThreshold,
      verdict: blocked ? 'blocked' : (shouldSkip ? 'shadow_skip' : 'pass'),
      reason: summaryReason,
    });

    return {
      speak: !blocked,
      blocked,
      bypassed: false,
      wouldSkip: shouldSkip,
      score: boundedScore,
      effectiveThreshold,
      dyadActive: dyad.active,
      reason: summaryReason,
    };
  }

  /**
   * 异步增强评估：先过纯规则初筛，仅当分数落入灰区 [0.20, 0.68] 且传入 llmJudge 时触发轻量模型二审，
   * 异常或低置信度（< 0.6）时无感回退纯规则结论。
   */
  async function evaluateAsync({
    key = '',
    reason = '',
    text = '',
    recentMessages = [],
    isDirect = false,
    nowMs = Date.now(),
    groupThresholdDelta = 0,
    llmJudge = null,
    backgroundShadow = false,
  } = {}) {
    const base = evaluate({ key, reason, text, recentMessages, isDirect, nowMs, groupThresholdDelta });
    if (base.bypassed || typeof llmJudge !== 'function') {
      return base;
    }
    if (base.score < 0.20 || base.score > 0.68) {
      return base;
    }

    const mode = config.mode;
    const traces = stats.recentDecisions;
    const trace = traces.at(-1);
    const review = reviewWithLlm({ base, key, text, recentMessages, llmJudge, mode, traces, trace });
    if (backgroundShadow && mode === 'shadow') return base;
    return review;
  }

  async function reviewWithLlm({ base, key, text, recentMessages, llmJudge, mode, traces, trace }) {
    stats.llmEvaluated += 1;
    try {
      const llmRes = await llmJudge({ key, text, recentMessages });
      if (stats.recentDecisions !== traces) return base; // 已清空统计，丢弃迟到结果
      const conf = Number(llmRes?.confidence);
      if (!llmRes || typeof llmRes.speak !== 'boolean' || (Number.isFinite(conf) && conf < 0.6)) {
        stats.llmFallbacks += 1;
        return { ...base, llmFallback: true };
      }

      const nextWouldSkip = !llmRes.speak;
      const nextBlocked = mode === 'active' && nextWouldSkip;
      const changedDirection = nextWouldSkip !== base.wouldSkip;
      if (changedDirection) {
        stats.llmOverrides += 1;
        if (base.wouldSkip) stats.wouldSkip = Math.max(0, stats.wouldSkip - 1);
        else stats.passed = Math.max(0, stats.passed - 1);
        if (nextWouldSkip) stats.wouldSkip += 1;
        else stats.passed += 1;

        if (base.blocked && !nextBlocked) {
          stats.actuallyBlocked = Math.max(0, stats.actuallyBlocked - 1);
          stats.estimatedSavedTokens = Math.max(0, stats.estimatedSavedTokens - 18000);
        } else if (!base.blocked && nextBlocked) {
          stats.actuallyBlocked += 1;
          stats.estimatedSavedTokens += 18000;
        }
      }

      const finalReason = `${base.reason} -> LLM:${llmRes.reason || (llmRes.speak ? '建议接话' : '建议略过')}`;
      if (trace) {
        trace.verdict = nextBlocked ? 'blocked' : (nextWouldSkip ? 'shadow_skip' : 'pass');
        trace.reason = finalReason;
      }

      return {
        speak: !nextBlocked,
        blocked: nextBlocked,
        bypassed: false,
        wouldSkip: nextWouldSkip,
        score: base.score,
        reason: finalReason,
        llmUsed: true,
        llmOverride: changedDirection,
      };
    } catch {
      if (stats.recentDecisions === traces) stats.llmFallbacks += 1;
      return { ...base, llmFallback: true };
    }
  }

  function getStats() {
    const evalCnt = stats.totalEvaluated || 0;
    return {
      mode: config.mode,
      threshold: config.threshold,
      totalEvaluated: evalCnt,
      directBypassed: stats.directBypassed,
      wouldSkip: stats.wouldSkip,
      actuallyBlocked: stats.actuallyBlocked,
      passed: stats.passed,
      skipRatePct: evalCnt > 0 ? Math.round((stats.wouldSkip / evalCnt) * 100) : 0,
      estimatedSavedTokens: stats.estimatedSavedTokens,
      llmEvaluated: stats.llmEvaluated,
      llmOverrides: stats.llmOverrides,
      llmFallbacks: stats.llmFallbacks,
      dyadBlocked: stats.dyadBlocked,
      bypassExclusions: stats.bypassExclusions,
      offlineAbstains: stats.offlineAbstains,
      recentDecisions: [...stats.recentDecisions].reverse(),
    };
  }

  function resetStats() {
    stats.totalEvaluated = 0;
    stats.directBypassed = 0;
    stats.wouldSkip = 0;
    stats.actuallyBlocked = 0;
    stats.passed = 0;
    stats.estimatedSavedTokens = 0;
    stats.llmEvaluated = 0;
    stats.llmOverrides = 0;
    stats.llmFallbacks = 0;
    stats.dyadBlocked = 0;
    stats.bypassExclusions = 0;
    stats.offlineAbstains = 0;
    stats.recentDecisions = [];
    groupColdState.clear();
  }

  return {
    getConfig,
    updateConfig,
    evaluate,
    evaluateAsync,
    recordBotChime,
    observeGroupPostChime,
    getGroupPenaltyState,
    getStats,
    resetStats,
  };
}
