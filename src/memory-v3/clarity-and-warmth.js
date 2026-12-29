/**
 * Memory V3 记忆清晰度分级、主动回想升温、情绪同频与 MMR 多样性精排 (src/memory-v3/clarity-and-warmth.js)
 *
 * 复用 V2 经验证的认知科学组件（inferFactValence / computeMoodCongruentBoost），
 * 为现役 V3 补齐：
 * 1. 四档清晰度渐淡：vivid / clear / fuzzy (附 <lookup/> 回想线索) / trace (仅留标题残影)；
 * 2. 钉住 (pinned) 与初遇保护 (first_era)：pinned 归零永不删、最低停在 trace 留标题；
 * 3. 真实回想升温 (touchRecalledCardsV3)：reinforce_count +1、刷新引用时间、唤醒休眠/退役卡并原子写回 Markdown；
 * 4. 情绪同频轻加成 (1.15x) + 轻量字符 bigram MMR 多样性微调。
 */
import {
  clipAtSentenceBoundary,
  toBeijingDateParts,
} from './fs-safe.js';
import { writeCardToDiskAndShadow } from './store-markdown.js';
import {
  computeMoodCongruentBoost,
  inferFactValence,
} from '../cat-memory-v20.js';

/** 提取轻量字符 bigram 集合（供 MMR 多样性去重） */
function cardBigramSet(text = '') {
  const clean = String(text ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i += 1) {
    set.add(clean.slice(i, i + 2));
  }
  if (clean.length === 1) set.add(clean);
  return set;
}

function jaccardSet(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter += 1;
  }
  const uni = a.size + b.size - inter;
  return uni > 0 ? inter / uni : 0;
}

/** 从标题中抽取简短可查的 <lookup/> 提示词 */
function extractLookupHint(card) {
  const title = String(card?.title || '').replace(/[\r\n"'<>]+/g, ' ').trim();
  if (title) return title.slice(0, 14).trim();
  const body = String(card?.body || '').replace(/[\r\n"'<>]+/g, ' ').trim();
  return body.slice(0, 12).trim() || '那件事';
}

/**
 * 计算 V3 卡片当前清晰度分档（vivid / clear / fuzzy / trace）。
 * 新创建卡片默认 fadeA ≈ 1.0，叠加 importance 与 base 后自然落入 vivid（向下兼容全部既有测试）。
 */
export function computeV3CardClarity(card, { fadeA = 1.0, nowMs = Date.now() } = {}) {
  const tier = String(card?.tier || 'L1');
  const imp = Math.min(1, Math.max(0, Number(card?.importance ?? 0.6)));
  const reinforce = Math.max(0, Number(card?.reinforce_count) || 0);
  const pinned = Number(card?.pinned) === 1 || card?.pinned === true;
  const firstEra = Number(card?.first_era) === 1 || card?.first_era === true;

  if (tier === 'L0' || imp >= 0.90) {
    return { level: 'vivid', score: 1.0, pinned, firstEra };
  }

  const effFade = Math.min(1, Math.max(0, Number.isFinite(Number(fadeA)) ? Number(fadeA) : 1.0));
  const reinforceBoost = Math.min(0.28, reinforce * 0.07);
  const impBoost = imp * 0.20;
  // 综合衰减度 + 强化次数 + 重要度
  let score = effFade * 0.62 + impBoost + reinforceBoost;
  // 若卡片本身处于 dormant 或 retired 且未被强化，反映真实遗忘压低一点分数
  const status = String(card?.lifecycle_status || 'active');
  if (status === 'dormant' && reinforce === 0) {
    const anchor = Number(card?.last_referenced_ms) || Number(card?.event_ts_ms) || nowMs;
    const idleDays = Math.max(0, (nowMs - anchor) / 86_400_000);
    if (idleDays >= 7) score = Math.min(score, Math.max(0.18, effFade * 0.85 + reinforceBoost));
  }
  if (status === 'retired') {
    score = Math.min(score, 0.25);
  }
  // 初遇保护：30 天内记忆享最低 0.34 清晰度保底
  if (firstEra) score = Math.max(score, 0.34);
  // 钉住保护：最低停在 0.25（trace 残影档，永不彻底忘掉）
  if (pinned) score = Math.max(score, 0.25);

  score = Math.min(1.0, Math.max(0.0, Number(score.toFixed(4))));
  let level = 'trace';
  if (score >= 0.72) level = 'vivid';
  else if (score >= 0.50) level = 'clear';
  else if (score >= 0.30) level = 'fuzzy';
  return { level, score, pinned, firstEra };
}

/**
 * 按清晰度分档格式化单张注入行：
 * - vivid: 完整正文（若含原话 quote 且正文未出现且预算允许，末尾轻附原话）
 * - clear: 完整正文
 * - fuzzy: 保留标题 + 前 45% 主干印象 + <lookup/> 回想线索
 * - trace: 仅留 [模糊印象] 日期 + 标题 + <lookup/> 回想线索
 */
export function formatV3CardByClarity(card, clarity, {
  maxChars = 200,
  fmt = (s) => String(s ?? ''),
  disableClarityDegradation = false,
} = {}) {
  const effLevel = disableClarityDegradation ? 'vivid' : (clarity?.level || card?.clarity?.level || 'vivid');
  const hopTag = Number(card?.hop) > 0 ? `·${card.hop}跳联想` : '';
  const pinTag = (Number(card?.pinned) === 1 || card?.pinned === true) ? '📌' : '';
  const dateTag = card?.event_date ? `${card.event_date} ` : '';
  const body = String(fmt(card?.body || card?.content || '')).trim();
  const title = String(fmt(card?.title || '')).trim();
  const hint = extractLookupHint(card);

  if (effLevel === 'trace') {
    const label = title || clipAtSentenceBoundary(body, 22);
    return `- [${pinTag}模糊印象${hopTag}] ${dateTag}${label}（印象很淡了，如需回想可用 <lookup type="memory" query="${hint}"/>）`;
  }

  if (effLevel === 'fuzzy') {
    const targetLen = Math.min(Math.max(18, Math.round(body.length * 0.45)), Math.max(24, Math.round(maxChars * 0.55)));
    const stem = clipAtSentenceBoundary(body, targetLen);
    const prefix = title && !stem.includes(title.slice(0, Math.min(6, title.length))) ? `${title}：` : '';
    return `- [${pinTag}${card?.tier || 'L1'}·模糊${hopTag}] ${dateTag}${prefix}${stem}…（细节有点模糊，如需回想可用 <lookup type="memory" query="${hint}"/>）`;
  }

  let text = clipAtSentenceBoundary(body, maxChars);
  if (effLevel === 'vivid') {
    const rawQuote = String(fmt(card?.quote || '')).replace(/\s+/g, ' ').trim();
    if (rawQuote && rawQuote.length >= 4 && !body.includes(rawQuote.slice(0, Math.min(10, rawQuote.length)))) {
      const qBudget = Math.max(0, maxChars - text.length + 72);
      if (qBudget >= 20) {
        const clippedQ = rawQuote.length > Math.min(72, qBudget)
          ? `${rawQuote.slice(0, Math.min(72, qBudget) - 1)}…`
          : rawQuote;
        text = `${text}（原话：“${clippedQ}”）`;
      }
    }
  }
  return `- [${pinTag}${card?.tier || 'L1'}${hopTag}] ${dateTag}${text}`;
}

/**
 * 真正落实 V3 主动回想升温（供 <lookup type="memory|wiki"/> 与记忆查看命中时调用）：
 * - reinforce_count +1
 * - 刷新 last_referenced_at / last_referenced_ms
 * - 若原状态为 dormant / retired（非 archived / superseded），自动唤醒回 active
 * - 同步原子写回对应 Markdown Frontmatter，确保删索引重建不丢热度
 */
export function touchRecalledCardsV3(rootDir, shadowDb, cardIds = [], {
  nowMs = Date.now(),
  boostReinforce = true,
} = {}) {
  const uniqueIds = [...new Set((Array.isArray(cardIds) ? cardIds : [cardIds]).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!uniqueIds.length || !shadowDb) return { touched: 0, awakened: 0, ids: [] };

  let touched = 0;
  let awakened = 0;
  const updatedIds = [];

  for (const id of uniqueIds) {
    const row = shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(id);
    if (!row) continue;
    const tags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(row.id).map((r) => r.tag);
    const participants = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(row.id).map((r) => r.uin);
    const wasSleeping = row.lifecycle_status === 'dormant' || row.lifecycle_status === 'retired';
    const nextStatus = wasSleeping ? 'active' : row.lifecycle_status;
    const nextReinforce = Math.max(0, Number(row.reinforce_count) || 0) + (boostReinforce ? 1 : 0);

    writeCardToDiskAndShadow(rootDir, shadowDb, {
      ...row,
      tags,
      participants,
      reinforce_count: nextReinforce,
      last_referenced_at: new Date(nowMs).toISOString(),
      last_referenced_ms: nowMs,
      lifecycle_status: nextStatus,
    });
    touched += 1;
    if (wasSleeping) awakened += 1;
    updatedIds.push(row.id);
  }
  return { touched, awakened, ids: updatedIds };
}

/**
 * 情绪同频轻加成 (1.15x) + 轻量 MMR 多样性精排（不篡改证据门槛 C）
 */
export function applyMoodAndMmrPostRank(scoredCards = [], {
  moodValence = 0,
  mmrLambda = 0.78,
  dedupeThreshold = 0.65,
} = {}) {
  if (!Array.isArray(scoredCards) || scoredCards.length <= 1) return scoredCards;
  const mv = Number(moodValence) || 0;

  const adjusted = scoredCards.map((item) => {
    const valence = inferFactValence(`${item.card?.title || ''} ${item.card?.body || ''}`);
    const moodBoost = computeMoodCongruentBoost(valence, mv);
    const adjP = Number(item.P || 0) * moodBoost;
    return {
      ...item,
      P: adjP,
      moodBoost,
      _bg: cardBigramSet(`${item.card?.title || ''} ${item.card?.body || ''}`),
    };
  });

  adjusted.sort((a, b) => (b.P - a.P) || (b.C - a.C) || (b.hitCount - a.hitCount));

  // 轻量贪心 MMR：对与已入选卡片高度雷同（Jaccard >= dedupeThreshold）的条目施加惩罚
  const maxP = Math.max(1e-6, adjusted[0]?.P || 1e-6);
  const pool = [...adjusted];
  const ordered = [];
  while (pool.length > 0) {
    if (ordered.length === 0) {
      ordered.push(pool.shift());
      continue;
    }
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      const cand = pool[i];
      let maxSim = 0;
      for (const picked of ordered) {
        const sim = jaccardSet(cand._bg, picked._bg);
        if (sim > maxSim) maxSim = sim;
      }
      const normRel = cand.P / maxP;
      const redundancy = maxSim >= dedupeThreshold ? maxSim : maxSim * 0.45;
      const mmrScore = mmrLambda * normRel - (1 - mmrLambda) * redundancy;
      if (mmrScore > bestScore) {
        bestScore = mmrScore;
        bestIdx = i;
      }
    }
    ordered.push(pool.splice(bestIdx, 1)[0]);
  }

  return ordered.map(({ _bg, ...rest }) => rest);
}

/** 构造用于 frontmatter / API 的布尔标记 */
export function normalizeCardFlag(val) {
  return val === true || val === 1 || val === '1' || String(val).toLowerCase() === 'true' ? 1 : 0;
}

/** 为初遇日期判断 first_era（默认 30 天内可标记） */
export function formatDateTagForTrace(tsMs) {
  return toBeijingDateParts(tsMs || Date.now()).dateStr;
}
