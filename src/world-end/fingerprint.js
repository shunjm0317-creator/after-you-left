/**
 * 「世界的尽头 v2.0」0-Token 语言指纹工具与 PMI 黑话预筛器 (src/world-end/fingerprint.js)
 *
 * v2.0 升级要点：
 * 1. 彻底废除用最近 40 条消息自行计算的假“高频活跃窗口”——作息窗口唯一采信 circadian-engine 真相源；
 * 2. 句长指标升级为基于 49 桶 TD-LLH 的 P25 / P50 / P75 / P90 鲁棒分位数分布，淘汰失真的“先结论后步骤%”；
 * 3. 完整保留 0-Token PMI + 左右信息熵 + 缩写黑话预筛能力，供 slang-runtime 零开销调用。
 */
import { discoverVocab } from '../word-graph.js';
import { toBeijingYmd } from '../lunar-days.js';
import { bucketIndexForLength, makeEmptyBins, quantileFromBins } from './stats-engine.js';

const CQ_RE = /\[CQ:[^\]]+\]/gi;
const URL_RE = /https?:\/\/\S+/gi;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu;
const SOFT_FILLER_RE = /(?:哈哈|嘿嘿|呜呜|嘛|呀|呢|啦|~|～|\.\.\.|……)/g;
const ASCII_SLANG_STOPWORDS = new Set([
  'ok', 'yes', 'no', 'hi', 'hey', 'the', 'and', 'for', 'you', 'are', 'not', 'but',
  'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him',
  'his', 'how', 'man', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did', 'its',
  'let', 'put', 'say', 'she', 'too', 'use', 'http', 'https', 'www', 'com', 'org', 'net',
  'cn', 'js', 'ts', 'mjs', 'json', 'html', 'css', 'png', 'jpg', 'gif', 'mp3', 'mp4',
  'api', 'url', 'utf', 'true', 'false', 'null', 'none', 'test', 'dev', 'src', 'app',
]);

function stripNoise(raw) {
  return String(raw ?? '')
    .replace(CQ_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatHour(h) {
  const normalized = ((Math.floor(Number(h) || 0) % 24) + 24) % 24;
  return `${String(normalized).padStart(2, '0')}:00`;
}

/**
 * 唯一作息真相源渲染：绝不再用 40 条短消息瞎算活跃窗口，严格只读 circadian-engine。
 */
export function formatCircadianTruthWindow(circadianStatus = null) {
  const sStart = Number(circadianStatus?.learnedSleepStartHour ?? circadianStatus?.sleepStartHour);
  const sEnd = Number(circadianStatus?.learnedSleepEndHour ?? circadianStatus?.sleepEndHour);
  if (Number.isFinite(sStart) && Number.isFinite(sEnd)) {
    return `${formatHour(sStart)} – ${formatHour(sEnd)}`;
  }
  return '作息校准中';
}

export function formatBeijingHHMM(tsMs = Date.now()) {
  const n = Number(tsMs);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const d = new Date(n + 8 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function formatBeijingHHMMSS(tsMs = Date.now()) {
  const n = Number(tsMs);
  if (!Number.isFinite(n) || n <= 0) return '--:--:--';
  const d = new Date(n + 8 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

export function formatBeijingDate(tsMs = Date.now()) {
  const ymd = toBeijingYmd(Number(tsMs) || Date.now());
  return `${ymd.year}-${String(ymd.month).padStart(2, '0')}-${String(ymd.day).padStart(2, '0')}`;
}

/**
 * 0-Token 离线语言指纹分析（兼容单测与轻量调用；采用 TD-LLH 鲁棒分位数 + 唯一 circadian 作息真源）。
 */
export function analyzeOwnerFingerprint(messages = [], circadianStatus = null) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.isSelf && !m.is_self)
    .map((m) => ({
      text: stripNoise(m.plain ?? m.text ?? ''),
      ts: Number(m.ts ?? m.time ?? m.createdAt) || 0,
    }))
    .filter((m) => m.text.length >= 2 && !m.text.startsWith('/'));

  const sleepWindow = formatCircadianTruthWindow(circadianStatus);
  if (!list.length) {
    return {
      avgChars: 0,
      p25: 0,
      p50: 0,
      p75: 0,
      p90: 0,
      structuredPct: 0,
      punctuationStyle: '待采样 · 积累对话后生成',
      peakWindow: sleepWindow,
      metricsCount: 6,
      sampleCount: 0,
      topBigrams: [],
    };
  }

  const bins = makeEmptyBins();
  let emojiMsgs = 0;
  let softFillerMsgs = 0;
  let questionMsgs = 0;

  for (const m of list) {
    const t = m.text;
    bins[bucketIndexForLength(t.length)] += 1;
    if (EMOJI_RE.test(t)) emojiMsgs += 1;
    EMOJI_RE.lastIndex = 0;
    const fillerHits = (t.match(SOFT_FILLER_RE) || []).length;
    if (fillerHits >= 2 || /[~～]|……|\.\.\./.test(t)) softFillerMsgs += 1;
    if (/[?？]/.test(t)) questionMsgs += 1;
  }

  const n = list.length;
  const p25 = quantileFromBins(bins, 0.25);
  const p50 = quantileFromBins(bins, 0.50);
  const p75 = quantileFromBins(bins, 0.75);
  const p90 = quantileFromBins(bins, 0.90);
  const emojiRatio = emojiMsgs / n;
  const softRatio = softFillerMsgs / n;
  const questionRatio = questionMsgs / n;

  const tonePart = softRatio >= 0.45
    ? '温和口语'
    : (p50 <= 12 ? '短句利落' : '自然随性');
  const ornamentPart = emojiRatio >= 0.3
    ? '善用 Emoji'
    : (softRatio >= 0.45
      ? '偏好语气词'
      : (questionRatio >= 0.35 ? '善用追问' : '低 Emoji'));

  const vocab = discoverVocab(list.map((m) => m.text), {
    minFreq: 2,
    minPmi: 2.0,
    minEntropy: 0.4,
  });
  const topBigrams = [...vocab.entries()]
    .sort((a, b) => (b[1].freq - a[1].freq) || (b[1].pmi - a[1].pmi))
    .slice(0, 8)
    .map(([word]) => word);

  const confPct = Math.round((Number(circadianStatus?.learnedConfidence) || 0) * 100);

  return {
    avgChars: p50,
    p25,
    p50,
    p75,
    p90,
    structuredPct: confPct,
    punctuationStyle: `${tonePart} · ${ornamentPart}`,
    peakWindow: sleepWindow,
    metricsCount: 6,
    sampleCount: n,
    topBigrams,
  };
}

/**
 * 0-Token 本地黑话候选预筛（PMI + 左右熵 + 高频英文/数字缩写）。
 */
export function prescreenSlangCandidatesZeroToken(messages = [], existingTerms = new Set()) {
  const existingLower = new Set(
    [...(existingTerms instanceof Set ? existingTerms : (Array.isArray(existingTerms) ? existingTerms : []))]
      .map((x) => String(x ?? '').trim().toLowerCase())
      .filter(Boolean),
  );

  const cleaned = (Array.isArray(messages) ? messages : [])
    .map((m, idx) => ({
      idx,
      sender: String(m?.sender || '未知').trim().slice(0, 24) || '未知',
      text: stripNoise(m?.text ?? m?.plain ?? ''),
      time: Number(m?.time ?? m?.ts) || Date.now(),
    }))
    .filter((m) => m.text.length >= 2 && !m.text.startsWith('/'));

  if (!cleaned.length) return [];

  const candidates = new Map();
  const recordHit = (term, scoreDelta, msg) => {
    const cleanTerm = String(term ?? '').trim();
    if (cleanTerm.length < 2 || cleanTerm.length > 16) return;
    const low = cleanTerm.toLowerCase();
    if (existingLower.has(low) || ASCII_SLANG_STOPWORDS.has(low)) return;
    if (/^\d+$/.test(low)) return;
    let cur = candidates.get(low);
    if (!cur) {
      cur = {
        content: cleanTerm,
        freq: 0,
        score: 0,
        sourceId: String(msg.idx + 1),
        evidence: [],
      };
      candidates.set(low, cur);
    }
    cur.freq += 1;
    cur.score += scoreDelta;
    if (cur.evidence.length < 2 && !cur.evidence.some((e) => e.text === msg.text.slice(0, 80))) {
      cur.evidence.push({ sender: msg.sender, text: msg.text.slice(0, 80), time: msg.time });
    }
  };

  const vocab = discoverVocab(cleaned.map((m) => m.text), {
    minFreq: 2,
    minPmi: 2.2,
    minEntropy: 0.55,
  });
  for (const [word, meta] of vocab.entries()) {
    for (const msg of cleaned) {
      if (msg.text.includes(word)) {
        recordHit(word, 2 + Math.min(4, meta.pmi * 0.5), msg);
      }
    }
  }

  const asciiCounts = new Map();
  for (const msg of cleaned) {
    const seenInMsg = new Set();
    for (const m of msg.text.matchAll(/(?:^|[^a-z0-9])([a-z][a-z0-9]{1,9})(?=[^a-z0-9]|$)/gi)) {
      const tok = m[1];
      const low = tok.toLowerCase();
      if (seenInMsg.has(low) || ASCII_SLANG_STOPWORDS.has(low) || existingLower.has(low)) continue;
      seenInMsg.add(low);
      let list = asciiCounts.get(low);
      if (!list) { list = []; asciiCounts.set(low, list); }
      list.push({ tok, msg });
    }
  }
  for (const [, hits] of asciiCounts.entries()) {
    if (hits.length < 2) continue;
    for (const h of hits) recordHit(h.tok, 3, h.msg);
  }

  for (const msg of cleaned) {
    for (const m of msg.text.matchAll(/[「『“"]([^「」『』“”"\s]{2,8})[」』”"]/g)) {
      const phrase = m[1].trim();
      if (phrase && !existingLower.has(phrase.toLowerCase())) {
        recordHit(phrase, 2.5, msg);
      }
    }
  }

  return [...candidates.values()]
    .filter((c) => c.freq >= 2 || c.score >= 2.5)
    .sort((a, b) => (b.score - a.score) || (b.freq - a.freq))
    .slice(0, 12);
}
