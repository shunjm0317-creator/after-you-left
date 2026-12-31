/**
 * 自驱系统中心 v3.0 · Zone C 尾部定性注入、30ms 本地快筛与边界态六维人格复核 (src/autonomy/compose-and-judge.js)
 *
 * 设计铁律：
 * 1. Zone C `<companion_scene>` 仅追加于主动唤醒 Prompt 最末尾，只用定性体感与模糊时间感，
 *    绝不塞入 energy=82.5 / timestamp=14:23:05 等冷数值，保护 AGY 主会话 Prompt Cache 前缀。
 * 2. 发前品控两级管线：
 *    - Level 1 (≤30ms 必跑)：道德绑架/客服腔规则清洗 + 近 24h 近义去重（LCS 近似 + 2-gram Jaccard 双阈值）；
 *    - Level 2 (仅边界态调用 semanticAux)：已 1 条未回 / 深夜 23-07 点 / 低买账 m_rec>=1.4，
 *      仅输出 pass | drop（严禁副模型代写/改写角色台词，避免 OOC 与破坏标点习惯）；未配置/超时/异常一律优雅降级 pass，绝不阻断发送。
 * 3. 冲浪高光提炼：优先调 semanticAux，未配置或失败自动回退纯本地 0-Token 打分提炼。
 */
import { cleanProactiveText } from '../autonomy-v20.js';
import { getBeijingParts } from './drive-engine.js';

function normalizeForDup(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

function buildBigrams(str) {
  const s = normalizeForDup(str);
  const set = new Set();
  if (s.length < 2) {
    if (s) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i += 1) {
    set.add(s.slice(i, i + 2));
  }
  return set;
}

export function computeBigramJaccard(a, b) {
  const sa = buildBigrams(a);
  const sb = buildBigrams(b);
  if (!sa.size || !sb.size) return 0;
  let hit = 0;
  for (const x of sa) if (sb.has(x)) hit += 1;
  return hit / (sa.size + sb.size - hit);
}

/**
 * 轻量字符级相似度（近似 Python SequenceMatcher.ratio，O(min(N,M)*max) 有界上限 240 字符）
 */
export function computeSeqSimilarity(a, b) {
  const sa = normalizeForDup(a).slice(0, 240);
  const sb = normalizeForDup(b).slice(0, 240);
  if (!sa || !sb) return 0;
  if (sa === sb) return 1;
  const n = sa.length;
  const m = sb.length;
  // 动态规划 LCS（比完整 diff 轻且稳定，上限 240×240）
  const prev = new Uint16Array(m + 1);
  const curr = new Uint16Array(m + 1);
  for (let i = 1; i <= n; i += 1) {
    const ch = sa.charCodeAt(i - 1);
    for (let j = 1; j <= m; j += 1) {
      if (ch === sb.charCodeAt(j - 1)) curr[j] = prev[j - 1] + 1;
      else curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
    }
    prev.set(curr);
    curr.fill(0);
  }
  return (2 * prev[m]) / (n + m);
}

function describeFuzzyElapsed(elapsedMin) {
  if (elapsedMin < 12) return '刚聊完没多久';
  if (elapsedMin < 32) return '隔了大概二十分来分钟';
  if (elapsedMin < 55) return '隔了快半个多小时';
  if (elapsedMin < 110) return '隔了一个来小时';
  if (elapsedMin < 210) return '隔了两三个小时';
  if (elapsedMin < 480) return '隔了大半天了';
  return '好久没说话了';
}

/**
 * Zone C 尾部定性上下文块（严格零冷数字，仅追加于主动 Prompt 最末尾）
 * 瘦身铁律：不灌输静态假日程/氛围/体感剧本提示，不强喂“不急着回我”式客套模板。
 */
export function buildZoneCCompanionScene({
  nowMs = Date.now(),
  driveState = {},
  cfg = {},
  candidateEvent = null,
  claimedThought = null,
  dailyScheduleSlot = null,
  liveMoodHint = '',
  sessionKey = '',
} = {}) {
  const lastChat = Math.max(Number(driveState?.last_user_chat_at_ms) || 0, Number(driveState?.last_ai_reply_at_ms) || 0);
  const elapsedMin = lastChat > 0 ? Math.max(0, (nowMs - lastChat) / 60_000) : 360;
  const unanswered = Math.max(0, Number(driveState?.unanswered_count) || 0);
  const cat = String(candidateEvent?.category || '');
  const hasRealCue = Boolean(
    candidateEvent?.summary
    && ['due_promise', 'special_day', 'follow_up', 'life_share', 'memory_echo', 'busy_guard'].includes(cat),
  );

  const lines = [
    '<companion_scene>',
    `离上次聊天${describeFuzzyElapsed(elapsedMin)}，目标会话：${sessionKey || '对方'}。`,
  ];

  if (dailyScheduleSlot?.summary) {
    lines.push(`${String(dailyScheduleSlot.summary).slice(0, 140)}。`);
  }
  if (liveMoodHint) {
    lines.push(`近况情绪参考：${String(liveMoodHint).slice(0, 110)}（自然顺着心意聊即可，切勿报监控数字）。`);
  }

  if (claimedThought?.title) {
    lines.push(`真实素材：${String(claimedThought.title).slice(0, 80)}${claimedThought.angle ? `（${String(claimedThought.angle).slice(0, 80)}）` : ''}。`);
  }
  if (hasRealCue) {
    lines.push(`触发线索：${String(candidateEvent.summary).slice(0, 120)}`);
    if (['follow_up', 'due_promise', 'special_day'].includes(cat) && candidateEvent.angleGuide) {
      lines.push(`聊法：${String(candidateEvent.angleGuide).slice(0, 120)}`);
    }
  } else {
    lines.push('聊法：没有特定正事。先看最近聊天记录——如果他话说到一半人跑了就直接追问他；否则完全按你的人设和当下心境自由发挥，随手发句手机短消息，也可以自然串联你们的共同记忆或私聊里的亲密称呼与习惯（比如随口问在干嘛/吃饭没、表达想念、撒娇粘人或顺着私聊氛围挑逗索要等，仅为举例不限死句式）。');
  }
  if (unanswered >= 1) {
    const exemptSoft = cfg?.sceneExpectation?.exemptSoftJudge !== false;
    lines.push(exemptSoft
      ? '上一条主动消息他还没回，按你的人设自然反应即可，不用加客套收尾。'
      : '上一条主动消息他还没回，别质问也别说“不急着回我”之类客套话，简短自然即可。');
  }
  if (candidateEvent?.recommendSilence) {
    lines.push(`静默建议：${candidateEvent.silenceReason || '此刻未必适合打扰'}，没有非说不可的话就直接安静收尾。`);
  }
  lines.push('表达要求：严格按角色人设用手机随手扣字的短句聊天，禁止写环境/动作报备和假日常独白（如刚倒温水/调暗灯/泡茶），禁止加“不急着回我/忙完了来抱我”式模板收尾；先核对最近几轮真实场景绝不跳戏，觉得不适合开口就直接安静收尾。');
  lines.push('</companion_scene>');
  return lines.join('\n');
}

function isBoundaryReviewState({ driveState, mRec = 1.0, nowMs = Date.now() }) {
  const unanswered = Math.max(0, Number(driveState?.unanswered_count) || 0);
  const bjHour = getBeijingParts(nowMs).hour;
  const isLateNight = bjHour >= 23 || bjHour < 7;
  return unanswered >= 1 || isLateNight || Number(mRec) >= 1.4;
}

/**
 * 轻量务实双轨 · 两级发前品控管线
 * 返回：{ decision: 'pass' | 'rewrite' | 'drop', text, reasonCode, reason, level, elapsedMs, degraded?, strippedGuiltHook?, strippedAiCliche? }
 */
export async function judgeProactiveDraft({
  draftText = '',
  recentSentTexts = [],
  cfg = {},
  driveState = {},
  mRec = 1.0,
  nowMs = Date.now(),
  semanticAux = null,
  candidateCategory = '',
  isSceneExpectation = false,
} = {}) {
  const startedAt = Date.now();
  const judgeCfg = cfg?.judge || {};
  const raw = String(draftText || '').trim();
  if (!raw) {
    return { decision: 'drop', text: '', reasonCode: 'judge_drop_empty', reason: '草稿为空', level: 1, elapsedMs: Date.now() - startedAt };
  }
  if (isSceneExpectation && cfg?.sceneExpectation?.exemptSoftJudge !== false) {
    return {
      decision: 'pass',
      text: raw,
      reasonCode: 'judge_exempt_scene_expectation',
      reason: '场景期望核验豁免温顺品控，保留人设原貌',
      level: 1,
      elapsedMs: Date.now() - startedAt,
    };
  }

  // ── Level 1：<=30ms 规则清洗 + 近 24h 近义去重
  const cleaned = cleanProactiveText(raw);
  const cleanText = String(cleaned.text || '').trim();
  if (!cleanText) {
    return {
      decision: 'drop',
      text: '',
      reasonCode: 'judge_drop_guilt_only',
      reason: '清洗道德绑架与客服腔后无有效正文',
      level: 1,
      elapsedMs: Date.now() - startedAt,
      strippedGuiltHook: cleaned.strippedGuiltHook,
      strippedAiCliche: cleaned.strippedAiCliche,
    };
  }

  const seqTh = Number(judgeCfg.dupSimilarityThreshold) || 0.72;
  const jacTh = Number(judgeCfg.dupJaccardThreshold) || 0.58;
  const pool = (Array.isArray(recentSentTexts) ? recentSentTexts : []).slice(-12);
  // 极短呼唤/单字词气泡（如单发名字「小明」、单发「？」）不做单条近义去重，避免多条连发时首条称呼被误吞
  const normCleanLen = normalizeForDup(cleanText).length;
  if (normCleanLen > 4) {
    for (const prev of pool) {
      const pText = typeof prev === 'string' ? prev : String(prev?.summary || prev?.text || '');
      if (!pText || pText.length < 3) continue;
      const seqSim = computeSeqSimilarity(cleanText, pText);
      const jacSim = computeBigramJaccard(cleanText, pText);
      if (seqSim >= seqTh || jacSim >= jacTh) {
        return {
          decision: 'drop',
          text: '',
          reasonCode: 'judge_drop_duplicate',
          reason: `与近期消息高度重复（seq=${seqSim.toFixed(2)}, jaccard=${jacSim.toFixed(2)}）`,
          level: 1,
          elapsedMs: Date.now() - startedAt,
        };
      }
    }
  }

  if (judgeCfg.enabled === false) {
    return {
      decision: cleaned.strippedGuiltHook || cleaned.strippedAiCliche ? 'rewrite' : 'pass',
      text: cleanText,
      reasonCode: 'judge_local_pass',
      reason: '仅本地快筛放行',
      level: 1,
      elapsedMs: Date.now() - startedAt,
      strippedGuiltHook: cleaned.strippedGuiltHook,
      strippedAiCliche: cleaned.strippedAiCliche,
    };
  }

  // ── Level 2：仅在边界态调用 semanticAux 做六维人格复核
  const isBoundary = isBoundaryReviewState({ driveState, mRec, nowMs });
  const auxCfg = semanticAux?.getConfig?.();
  const auxEnabled = Boolean(
    semanticAux
    && (
      (typeof semanticAux.chatJson === 'function' && (!auxCfg || auxCfg.enabled === true))
      || (typeof semanticAux.completeText === 'function' && (typeof semanticAux.isChatEnabled !== 'function' || semanticAux.isChatEnabled()))
    ),
  );
  const auxCanCall = Boolean(judgeCfg.boundaryLlmReview !== false && isBoundary && auxEnabled);

  if (!auxCanCall) {
    return {
      decision: cleaned.strippedGuiltHook || cleaned.strippedAiCliche ? 'rewrite' : 'pass',
      text: cleanText,
      reasonCode: isBoundary ? 'judge_boundary_degraded_pass' : 'judge_fast_pass',
      reason: isBoundary ? '边界态未启用/不可用副模型，已降级本地快筛放行' : '常规置信草稿本地快筛直通',
      level: 1,
      degraded: isBoundary,
      elapsedMs: Date.now() - startedAt,
      strippedGuiltHook: cleaned.strippedGuiltHook,
      strippedAiCliche: cleaned.strippedAiCliche,
    };
  }

  try {
    const prompt = `你是陪伴角色主动发消息的品控复核器。请从 timing(时机)、facts(不编造未发生的事实)、duplicate(不严重复读) 维度审查草稿。
铁律：严禁替角色改写台词，严禁以“措辞太冲/不够温顺”为由干涉角色原有情绪、吃醋或撒娇口吻；仅在明显复读、编造假事实或时机严重违和时返回 drop，其余一律 pass。
背景：未回复条数=${Number(driveState?.unanswered_count) || 0}，当前北京时间=${getBeijingParts(nowMs).hhmm}，切口=${candidateCategory || '日常'}。
近期已发：${pool.slice(-4).map((x) => (typeof x === 'string' ? x : (x?.summary || ''))).filter(Boolean).join(' ｜ ') || '无'}
待发草稿：${cleanText}
仅输出严格 JSON：{"decision":"pass"|"drop","reason":"一句话原因"}`;

    let parsed = null;
    if (typeof semanticAux.chatJson === 'function') {
      parsed = await semanticAux.chatJson({
        systemPrompt: '你是陪伴角色主动消息品控复核器，仅返回严格 JSON 对象（仅允许 pass 或 drop，禁止改写台词）。',
        userPrompt: prompt,
        timeoutMs: 12_000,
        usageModule: 'autonomy',
      });
    } else {
      const resp = await semanticAux.completeText({ prompt, timeoutMs: 12_000 });
      const jsonMatch = /\{[\s\S]*\}/.exec(String(resp || ''));
      if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
    }
    if (!parsed || typeof parsed !== 'object') {
      return {
        decision: 'pass',
        text: cleanText,
        reasonCode: 'judge_llm_parse_degraded',
        reason: '副模型返回非 JSON，降级放行',
        level: 2,
        degraded: true,
        elapsedMs: Date.now() - startedAt,
      };
    }
    const dec = parsed.decision === 'drop' ? 'drop' : 'pass';
    if (dec === 'drop') {
      return {
        decision: 'drop',
        text: '',
        reasonCode: 'judge_llm_drop',
        reason: String(parsed.reason || '边界复核建议本轮静默').slice(0, 120),
        level: 2,
        elapsedMs: Date.now() - startedAt,
      };
    }
    return {
      decision: 'pass',
      text: cleanText,
      reasonCode: 'judge_llm_pass',
      reason: String(parsed.reason || '边界复核通过').slice(0, 120),
      level: 2,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      decision: 'pass',
      text: cleanText,
      reasonCode: 'judge_llm_timeout_degraded',
      reason: `副模型复核异常已降级放行：${err?.message ?? err}`.slice(0, 120),
      level: 2,
      degraded: true,
      elapsedMs: Date.now() - startedAt,
    };
  }
}

/**
 * 冲浪高光提炼：优先用 semanticAux，未配置或异常时无缝降级纯本地 0-Token 打分提炼
 */
export async function summarizeSurfHighlight({ platform = 'douyin', items = [], semanticAux = null } = {}) {
  const pool = (Array.isArray(items) ? items : []).filter((it) => it && String(it.title || '').trim().length >= 4);
  if (!pool.length) return null;

  // 本地打分挑选最佳候选
  const scored = pool
    .map((item) => {
      let s = 10;
      if (item.signal === 'like') s += 40;
      if (String(item.comment || '').trim()) s += 25;
      if (Array.isArray(item.danmaku) && item.danmaku.length > 0) s += 15;
      if (String(item.topic || '').trim()) s += 10;
      return { item, s };
    })
    .sort((a, b) => b.s - a.s);
  const top = scored[0].item;

  let title = `${platform === 'bili' ? '逛 B 站看到' : '刚刷抖音看到'}「${String(top.title).slice(0, 42)}」${top.author ? `（${top.author}）` : ''}`;
  let angle = top.comment
    ? `随口聊聊感想：${String(top.comment).slice(0, 80)}`
    : (Array.isArray(top.danmaku) && top.danmaku.length
      ? `弹幕挺热闹（${top.danmaku.slice(0, 2).join(' / ')}），可以自然分享`
      : '刚刷到觉得挺有意思，顺手找主人聊两句');
  let usedAux = false;

  const surfAuxCfg = semanticAux?.getConfig?.();
  const surfAuxOn = Boolean(
    semanticAux
    && (
      (typeof semanticAux.chatJson === 'function' && (!surfAuxCfg || surfAuxCfg.enabled === true))
      || (typeof semanticAux.completeText === 'function' && (typeof semanticAux.isChatEnabled !== 'function' || semanticAux.isChatEnabled()))
    ),
  );
  if (surfAuxOn) {
    try {
      const prompt = `提炼这条刚刷到的短视频/投稿高光，输出严格 JSON {"title":"<=36字客观标题","angle":"<=60字口语化聊天切口"}，禁编造细节。\n素材：标题=${top.title}；作者=${top.author || '未知'}；评论=${top.comment || '无'}；弹幕=${(top.danmaku || []).slice(0, 3).join('/') || '无'}`;
      let parsed = null;
      if (typeof semanticAux.chatJson === 'function') {
        parsed = await semanticAux.chatJson({
          systemPrompt: '提炼客观短视频高光，仅输出严格 JSON。',
          userPrompt: prompt,
          timeoutMs: 8000,
          usageModule: 'autonomy',
        });
      } else {
        const resp = await semanticAux.completeText({ prompt, timeoutMs: 8000 });
        const m = /\{[\s\S]*\}/.exec(String(resp || ''));
        if (m) parsed = JSON.parse(m[0]);
      }
      if (parsed && typeof parsed === 'object') {
        if (parsed.title) title = String(parsed.title).slice(0, 60);
        if (parsed.angle) angle = String(parsed.angle).slice(0, 120);
        usedAux = true;
      }
    } catch {}
  }

  return {
    title,
    angle,
    evidence: {
      platform,
      rawTitle: String(top.title).slice(0, 80),
      author: String(top.author || '').slice(0, 40),
      signal: top.signal || '',
      usedAux,
    },
    sourceKey: `${platform}:${String(top.bvid || top.id || top.title).slice(0, 40)}`,
  };
}
