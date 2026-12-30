/**
 * 「世界的尽头」0-Token 本地语言指纹与 PMI 黑话预筛器 (src/world-end/fingerprint.js)
 *
 * 零模型调用开销：
 * 1. 基于主人真实消息统计句长均值、结构化/直白偏好、标点/Emoji 节奏、活跃时段窗与高频二字词；
 * 2. 复用 `word-graph.js` 的 PMI + 左右信息熵算法，结合高频短缩写统计，对聊天窗做 0-Token 黑话初筛。
 */
import { discoverVocab } from '../word-graph.js';
import { toBeijingYmd } from '../lunar-days.js';

const CQ_RE = /\[CQ:[^\]]+\]/gi;
const URL_RE = /https?:\/\/\S+/gi;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu;
const STRUCTURED_MARKER_RE = /(?:^|\s)(?:[1-9][.、）)]|首先|其次|最后|结论|重点|总结|第一|第二|step\s*\d|[-•]\s)/i;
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

function beijingHour(tsMs) {
  const n = Number(tsMs);
  if (!Number.isFinite(n) || n <= 0) return -1;
  return new Date(n + 8 * 3_600_000).getUTCHours();
}

function formatHour(h) {
  const normalized = ((Math.round(Number(h) || 0) % 24) + 24) % 24;
  return `${String(normalized).padStart(2, '0')}:00`;
}

function computePeakWindow(messages, circadianStatus) {
  const hourBuckets = new Array(24).fill(0);
  let counted = 0;
  for (const m of messages) {
    const h = beijingHour(m?.ts ?? m?.time ?? m?.createdAt);
    if (h >= 0 && h < 24) {
      hourBuckets[h] += 1;
      counted += 1;
    }
  }
  if (counted >= 4) {
    let bestStart = 20;
    let bestSum = -1;
    for (let start = 0; start < 24; start += 1) {
      let sum = 0;
      for (let off = 0; off < 4; off += 1) {
        sum += hourBuckets[(start + off) % 24];
      }
      if (sum > bestSum) {
        bestSum = sum;
        bestStart = start;
      }
    }
    if (bestSum > 0) {
      return `${formatHour(bestStart)} – ${formatHour((bestStart + 4) % 24)}`;
    }
  }
  const sleepStart = Number(circadianStatus?.learnedSleepStartHour ?? circadianStatus?.sleepStartHour);
  if (Number.isFinite(sleepStart)) {
    const peakStart = ((Math.floor(sleepStart) - 4) + 24) % 24;
    return `${formatHour(peakStart)} – ${formatHour(Math.floor(sleepStart))}`;
  }
  return '—';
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
 * 0-Token 分析主人语言指纹（平均字数、直白结构化倾向、标点/Emoji 风格、活跃高峰窗口、高频短词）。
 */
export function analyzeOwnerFingerprint(messages = [], circadianStatus = null) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.isSelf && !m.is_self)
    .map((m) => ({
      text: stripNoise(m.plain ?? m.text ?? ''),
      ts: Number(m.ts ?? m.time ?? m.createdAt) || 0,
    }))
    .filter((m) => m.text.length >= 2 && !m.text.startsWith('/'));

  const peakWindow = computePeakWindow(list, circadianStatus);
  if (!list.length) {
    return {
      avgChars: 0,
      structuredPct: 0,
      punctuationStyle: '待采样 · 积累对话后生成',
      peakWindow,
      metricsCount: 6,
      sampleCount: 0,
      topBigrams: [],
    };
  }

  let totalChars = 0;
  let emojiMsgs = 0;
  let structuredMsgs = 0;
  let softFillerMsgs = 0;
  let questionMsgs = 0;

  for (const m of list) {
    const t = m.text;
    totalChars += t.length;
    if (EMOJI_RE.test(t)) emojiMsgs += 1;
    EMOJI_RE.lastIndex = 0;
    const fillerHits = (t.match(SOFT_FILLER_RE) || []).length;
    if (fillerHits >= 2 || /[~～]|……|\.\.\./.test(t)) softFillerMsgs += 1;
    if (/[?？]/.test(t)) questionMsgs += 1;
    const isDirectClause = STRUCTURED_MARKER_RE.test(t)
      || (t.length >= 6 && t.length <= 42 && fillerHits === 0)
      || /[：:；;，,]/.test(t);
    if (isDirectClause) structuredMsgs += 1;
  }

  const n = list.length;
  const avgChars = Math.round((totalChars / n) * 10) / 10;
  const structuredPct = Math.min(99, Math.max(15, Math.round((structuredMsgs / n) * 100)));
  const emojiRatio = emojiMsgs / n;
  const softRatio = softFillerMsgs / n;
  const questionRatio = questionMsgs / n;

  const tonePart = softRatio >= 0.45
    ? '温和口语'
    : (structuredPct >= 72 ? '简洁直白' : (avgChars <= 14 ? '短句利落' : '自然随性'));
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

  return {
    avgChars,
    structuredPct,
    punctuationStyle: `${tonePart} · ${ornamentPart}`,
    peakWindow,
    metricsCount: 6,
    sampleCount: n,
    topBigrams,
  };
}

/**
 * 0-Token 本地黑话候选预筛（PMI + 左右熵 + 高频英文/数字缩写）。
 * 用于在调用轻量语义模型前过滤流水账，也可在模型不可用时直接作为 0-Token 兜底输出。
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

  const candidates = new Map(); // lower -> { content, freq, score, sourceId, evidence }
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

  // 1) PMI + 左右信息熵中文高凝聚度短词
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

  // 2) 高频字母/拼音缩写与网络短梗（如 yyds / xswl / 666 / giegie）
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
    for (const h of hits) {
      recordHit(h.tok, 3, h.msg);
    }
  }

  // 3) 引号/书名号内的群内特有梗短语（2~8字）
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
