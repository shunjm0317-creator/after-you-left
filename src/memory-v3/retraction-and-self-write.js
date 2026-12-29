/**
 * Memory V3 会话内撤回提示与主人私聊第一人称主动记忆写入 (src/memory-v3/retraction-and-self-write.js)
 *
 * - collectSessionRetractions / renderRetractionNotice：检出本会话已注入卡片的删除/修改/归档/失效/替代变更，生成一次性 <memory-retraction> 提示；
 * - extractRememberTags / stripRememberTags：保护围栏代码块与行内反引号的前提下提取与出站兜底剥离 <remember ...>...</remember>；
 * - pickBestQuoteFromRecent：基于字符 bigram 重合度自动从近期实质对话挂载真实原话；
 * - commitBotSelfMemory：严限主人私聊、墓碑拦截、北京时间每日限流、隐私扫描与双时态演化落盘。
 */
import {
  clipAtSentenceBoundary,
  detectPrivacyFlag,
  oneLine,
  sanitizeForDisk,
  sha256Hex,
  toBeijingDateParts,
} from './fs-safe.js';
import { computeCardContentHash } from './card-math.js';
export { computeCardContentHash };
import { matchesTombstone, upsertFactWithEvolution } from './dream-and-distill.js';
import { rebuildGraphEdges } from './graph-ppr.js';

const VALID_REMEMBER_KINDS = new Set(['experience', 'fact', 'milestone', 'decision']);
const RETRACTION_STATUSES = new Set(['archived', 'retired', 'superseded']);
const RETRACTION_LABELS = {
  deleted: '已删除',
  modified: '已修改',
  archived: '已归档',
  retired: '已失效',
  superseded: '已被新信息替代',
};
const MAX_RETRACTED_STATE_KEYS = 500;
const PURE_MEDIA_PLACEHOLDER_RE = /^(?:\[(?:图片|表情|动画表情|语音|视频|文件|转发消息|分享卡片|商城表情|拍一拍)\]\s*)+$/i;
const CODE_MASK_RE = /```[\s\S]*?```|`[^`\r\n]+`/g;
const ATTR_PAT = '(?:\\s+[a-zA-Z_][\\w-]*(?:\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`/]+))?)*';
const CLOSED_REMEMBER_RE = new RegExp(`<remember(${ATTR_PAT})\\s*>([\\s\\S]*?)<\\/remember\\s*>`, 'gi');
const SELF_CLOSING_REMEMBER_RE = new RegExp(`<remember${ATTR_PAT}\\s*\\/>`, 'gi');
const UNCLOSED_REMEMBER_RE = /<remember\b[\s\S]*$/gi;
const ORPHAN_CLOSE_REMEMBER_RE = /<\/remember\s*>/gi;

function maskCodeSegments(text) {
  const placeholders = [];
  const masked = String(text ?? '').replace(CODE_MASK_RE, (m) => {
    const idx = placeholders.push(m) - 1;
    return `\u0000REMCODE_${idx}\u0000`;
  });
  return { masked, placeholders };
}

function restoreCodeSegments(text, placeholders) {
  if (!placeholders || placeholders.length === 0) return String(text ?? '');
  return String(text ?? '').replace(/\u0000REMCODE_(\d+)\u0000/g, (_m, i) => placeholders[Number(i)] ?? '');
}

function decodeXmlEntities(text) {
  return String(text ?? '')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function parseRememberAttrs(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z_][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`/]+)))?/g;
  let m;
  while ((m = re.exec(String(attrStr || ''))) !== null) {
    const key = String(m[1] || '').toLowerCase();
    if (!key) continue;
    if (m[2] !== undefined || m[3] !== undefined || m[4] !== undefined) {
      attrs[key] = decodeXmlEntities(m[2] ?? m[3] ?? m[4] ?? '');
    } else {
      attrs[key] = 'true';
    }
  }
  return attrs;
}

function parseTruthyPin(val) {
  if (val === true || val === 1) return true;
  const s = String(val ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function normalizeRememberKind(rawKind) {
  const k = String(rawKind ?? '').trim().toLowerCase();
  return VALID_REMEMBER_KINDS.has(k) ? k : 'experience';
}

function collapseExcessBlankLines(text) {
  return String(text ?? '')
    .replace(/[ \t]+\r?\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function readSeenRetractions(runtimeDb, kvKey, nowMs) {
  const seen = new Set();
  const row = runtimeDb.prepare('SELECT value_json, expires_at_ms FROM kv_state WHERE key = ?').get(kvKey);
  if (!row) return seen;
  if (row.expires_at_ms != null && Number(row.expires_at_ms) > 0 && Number(row.expires_at_ms) <= nowMs) {
    return seen;
  }
  try {
    const parsed = JSON.parse(row.value_json || '[]');
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item) seen.add(item);
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (k && v) seen.add(k);
      }
    }
  } catch {}
  return seen;
}

function extractBigramSet(text) {
  const compact = String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
  const set = new Set();
  if (compact.length < 2) {
    if (compact.length === 1) set.add(compact);
    return set;
  }
  for (let i = 0; i < compact.length - 1; i += 1) {
    set.add(compact.slice(i, i + 2));
  }
  return set;
}

/**
 * 检出会话内已注入记忆卡的变更（已删除 / 已修改 / 已归档 / 已失效 / 已被新信息替代）。
 * 同一卡片状态只返回一次（写入 kv_state 防重复刷屏），异常安全返回 []。
 */
export function collectSessionRetractions(shadowDb, runtimeDb, {
  sessionId,
  scope,
  nowMs = Date.now(),
  ttlMs = 6 * 3600_000,
} = {}) {
  try {
    const sid = String(sessionId ?? '').trim();
    const sc = String(scope ?? '').trim();
    if (!shadowDb || !runtimeDb || !sid || !sc) return [];

    const windowCutoff = (Number(nowMs) || Date.now()) - Math.max(60_000, Number(ttlMs) || 6 * 3600_000);
    const injectedRows = runtimeDb.prepare(`
      SELECT entity_id, injected_hash, injected_title
      FROM injection_cooldowns
      WHERE session_id = ? AND entity_type = 'card' AND injected_hash != '' AND last_injected_ms >= ?
      ORDER BY last_injected_ms DESC
      LIMIT 80
    `).all(sid, windowCutoff);
    if (!Array.isArray(injectedRows) || injectedRows.length === 0) return [];

    const kvKey = `retracted:${sid}`;
    const seen = readSeenRetractions(runtimeDb, kvKey, nowMs);
    const ids = [...new Set(injectedRows.map((r) => String(r?.entity_id || '').trim()).filter(Boolean))];
    if (!ids.length) return [];

    const placeholders = ids.map(() => '?').join(',');
    const cardRows = shadowDb.prepare(
      `SELECT id, scope, title, body, fact_key, lifecycle_status, frontmatter_hash FROM memory_cards WHERE id IN (${placeholders})`,
    ).all(...ids);
    const cardMap = new Map(cardRows.map((c) => [String(c.id), c]));

    const items = [];
    let stateChanged = false;

    for (const row of injectedRows) {
      const cardId = String(row?.entity_id || '').trim();
      const injectedHash = String(row?.injected_hash || '');
      if (!cardId || !injectedHash) continue;

      const card = cardMap.get(cardId);
      if (card && card.scope && String(card.scope) !== sc) continue;

      const curContentHash = card ? computeCardContentHash(card) : '';
      let reason = '';
      if (!card) {
        reason = 'deleted';
      } else if (RETRACTION_STATUSES.has(String(card.lifecycle_status || ''))) {
        reason = String(card.lifecycle_status);
      } else if (curContentHash !== injectedHash && String(card.frontmatter_hash || '') !== injectedHash) {
        reason = 'modified';
      } else {
        continue;
      }

      const stateKey = `${cardId}:${reason}:${curContentHash || 'none'}`;
      if (seen.has(stateKey)) continue;

      seen.add(stateKey);
      stateChanged = true;
      items.push({
        id: cardId,
        title: oneLine(card?.title || row?.injected_title || cardId, 80) || cardId,
        reason,
      });
    }

    if (stateChanged) {
      const trimmed = Array.from(seen).slice(-MAX_RETRACTED_STATE_KEYS);
      const safeTtlMs = Math.max(0, Number(ttlMs) || 0);
      runtimeDb.prepare(`
        INSERT OR REPLACE INTO kv_state (key, value_json, updated_at_ms, expires_at_ms)
        VALUES (?, ?, ?, ?)
      `).run(kvKey, JSON.stringify(trimmed), Number(nowMs) || Date.now(), (Number(nowMs) || Date.now()) + safeTtlMs);
    }

    return items;
  } catch {
    return [];
  }
}

/** 渲染轻量一次性记忆撤回提示标签块 */
export function renderRetractionNotice(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const lines = [];
  for (const item of items) {
    if (!item) continue;
    const title = oneLine(item.title || item.id || '未命名记忆', 80) || '未命名记忆';
    const label = RETRACTION_LABELS[item.reason] || '已变更';
    lines.push(`- 「${title}」（${label}）`);
  }
  if (lines.length === 0) return '';
  return [
    '<memory-retraction>',
    '以下你在本对话前几轮记得的旧记忆刚刚已被修正或作废，接下来请以当下最新信息为准，不要再沿用旧说法：',
    ...lines,
    '</memory-retraction>',
  ].join('\n');
}

/**
 * 提取并剥离 <remember title="..." pin="true|false" kind="...">...</remember> 标签。
 * 先以占位符保护围栏代码块与行内反引号，避免示例文本误触发或被误删。
 */
export function extractRememberTags(rawText, { maxItems = 3 } = {}) {
  if (typeof rawText !== 'string' || !rawText) {
    return { cleanedText: '', items: [] };
  }
  if (!/<remember\b|<\/remember\b/i.test(rawText)) {
    return { cleanedText: rawText, items: [] };
  }

  const limit = Number.isFinite(Number(maxItems)) ? Math.max(0, Math.floor(Number(maxItems))) : 3;
  const { masked, placeholders } = maskCodeSegments(rawText);
  const items = [];

  let stripped = masked.replace(CLOSED_REMEMBER_RE, (_m, attrStr, rawBody) => {
    if (items.length < limit) {
      const attrs = parseRememberAttrs(attrStr);
      const restoredBody = restoreCodeSegments(rawBody, placeholders);
      const summary = sanitizeForDisk(decodeXmlEntities(restoredBody)).trim();
      if (summary) {
        const rawTitle = restoreCodeSegments(attrs.title || '', placeholders);
        const title = oneLine(rawTitle.replace(/<\/?[a-z][\w-]*\b[^>]*>/gi, ''), 64);
        items.push({
          title,
          summary,
          pin: parseTruthyPin(attrs.pin),
          kind: normalizeRememberKind(attrs.kind),
        });
      }
    }
    return '';
  });

  stripped = stripped
    .replace(SELF_CLOSING_REMEMBER_RE, '')
    .replace(UNCLOSED_REMEMBER_RE, '')
    .replace(ORPHAN_CLOSE_REMEMBER_RE, '');

  const cleanedText = restoreCodeSegments(collapseExcessBlankLines(stripped), placeholders).trim();
  return { cleanedText, items };
}

/** 出站兜底剥离所有 <remember>...</remember> 及孤立未闭合 <remember... 标签（保护代码块与反引号） */
export function stripRememberTags(rawText) {
  if (typeof rawText !== 'string' || !rawText) return '';
  if (!/<remember\b|<\/remember\b/i.test(rawText)) return rawText;

  const { masked, placeholders } = maskCodeSegments(rawText);
  const stripped = masked
    .replace(CLOSED_REMEMBER_RE, '')
    .replace(SELF_CLOSING_REMEMBER_RE, '')
    .replace(UNCLOSED_REMEMBER_RE, '')
    .replace(ORPHAN_CLOSE_REMEMBER_RE, '');

  return restoreCodeSegments(collapseExcessBlankLines(stripped), placeholders).trim();
}

/**
 * 从近期消息中挑出与 summaryText 最贴切的真实原话：
 * 过滤空白与纯 [图片]/[表情] 等占位消息，按字符 bigram 重合度匹配；
 * 若无重叠则优先选最近 1 条非 Bot 对方实质原话。
 */
export function pickBestQuoteFromRecent(recentMessages = [], summaryText = '', { maxChars = 180 } = {}) {
  if (!Array.isArray(recentMessages) || recentMessages.length === 0) return '';
  const safeMax = Math.max(12, Math.floor(Number(maxChars) || 180));

  const candidates = [];
  for (let i = 0; i < recentMessages.length; i += 1) {
    const entry = recentMessages[i];
    const isObj = entry !== null && typeof entry === 'object';
    const raw = typeof entry === 'string'
      ? entry
      : (entry?.text ?? entry?.content ?? entry?.rawText ?? entry?.message ?? '');
    const cleaned = sanitizeForDisk(raw).replace(/\s+/g, ' ').trim();
    if (!cleaned || PURE_MEDIA_PLACEHOLDER_RE.test(cleaned)) continue;
    const isBot = Boolean(
      isObj && (
        entry.isSelf
        || entry.isBot
        || entry.fromSelf
        || entry.role === 'assistant'
        || entry.role === 'self'
        || entry.senderType === 'bot'
      ),
    );
    candidates.push({ idx: i, text: cleaned, isBot, bigrams: extractBigramSet(cleaned) });
  }
  if (candidates.length === 0) return '';

  const summaryBigrams = extractBigramSet(sanitizeForDisk(summaryText));
  let bestMatch = null;
  let bestScore = 0;

  if (summaryBigrams.size > 0) {
    for (const c of candidates) {
      if (c.bigrams.size === 0) continue;
      let inter = 0;
      for (const bg of c.bigrams) {
        if (summaryBigrams.has(bg)) inter += 1;
      }
      if (inter === 0) continue;
      const rawScore = inter / Math.sqrt(summaryBigrams.size * c.bigrams.size);
      const score = c.isBot ? rawScore * 0.85 : rawScore;
      const better = score > bestScore + 1e-9
        || (Math.abs(score - bestScore) <= 1e-9 && bestMatch && ((!c.isBot && bestMatch.isBot) || (c.isBot === bestMatch.isBot && c.idx > bestMatch.idx)));
      if (!bestMatch || better) {
        bestMatch = c;
        bestScore = score;
      }
    }
  }

  let chosen = bestMatch;
  if (!chosen) {
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      if (!candidates[i].isBot) {
        chosen = candidates[i];
        break;
      }
    }
    if (!chosen) chosen = candidates[candidates.length - 1];
  }

  return clipAtSentenceBoundary(sanitizeForDisk(chosen.text), safeMax);
}

function readDailySelfMemCount(runtimeDb, dailyKey, nowMs) {
  const row = runtimeDb.prepare('SELECT value_json, expires_at_ms FROM kv_state WHERE key = ?').get(dailyKey);
  if (!row) return 0;
  if (row.expires_at_ms != null && Number(row.expires_at_ms) > 0 && Number(row.expires_at_ms) <= nowMs) {
    return 0;
  }
  try {
    const parsed = JSON.parse(row.value_json || '0');
    if (typeof parsed === 'number') return Math.max(0, Math.floor(parsed));
    if (parsed && typeof parsed === 'object') return Math.max(0, Math.floor(Number(parsed.count) || 0));
  } catch {}
  return 0;
}

/**
 * 第一人称主动记忆写入（严格仅限主人私聊）。
 * 执行门禁、墓碑拦截、北京时间每日限流、原话自动挂载、隐私检测与星图边重建。
 */
export function commitBotSelfMemory({
  rootDir,
  shadowDb,
  runtimeDb,
  scope,
  isOwnerPrivate = false,
  title = '',
  summary = '',
  pin = false,
  kind = 'experience',
  recentMessages = [],
  maxDaily = 12,
  nowMs = Date.now(),
} = {}) {
  if (!isOwnerPrivate || scope !== 'owner_private') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_IN_GROUP',
      error: '第一人称记忆写入仅限主人私聊',
    };
  }

  const cleanTitle = oneLine(sanitizeForDisk(title || summary), 64);
  const cleanSummary = sanitizeForDisk(summary).slice(0, 420);
  if (!cleanSummary || cleanSummary.length < 4) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_SUMMARY',
      error: '记忆摘要为空或过短',
    };
  }

  const combinedText = `${cleanTitle} ${cleanSummary}`;
  if (matchesTombstone(runtimeDb, scope, combinedText)) {
    return {
      ok: false,
      status: 403,
      code: 'TOMBSTONED',
      error: '该内容命中防复学墓碑，已拒绝写入',
    };
  }

  const safeNowMs = Number(nowMs) || Date.now();
  const { dateStr } = toBeijingDateParts(safeNowMs);
  const dailyKey = `bot_self_mem_daily:${dateStr}`;
  const currentCount = readDailySelfMemCount(runtimeDb, dailyKey, safeNowMs);
  const limit = Number.isFinite(Number(maxDaily)) ? Math.max(0, Math.floor(Number(maxDaily))) : 12;
  if (currentCount >= limit) {
    return {
      ok: false,
      status: 429,
      code: 'DAILY_LIMIT_REACHED',
      error: `今日第一人称记忆写入已达上限（${limit} 条）`,
      dailyCount: currentCount,
    };
  }

  const validKind = normalizeRememberKind(kind);
  const isPinned = Boolean(pin);
  const quote = pickBestQuoteFromRecent(recentMessages, combinedText, { maxChars: 180 });
  const privacyFlag = detectPrivacyFlag(combinedText);

  const res = upsertFactWithEvolution(rootDir, shadowDb, runtimeDb, {
    scope: 'owner_private',
    tier: 'L1',
    kind: validKind,
    title: cleanTitle,
    body: cleanSummary,
    importance: isPinned ? 0.88 : 0.76,
    pinned: isPinned ? 1 : 0,
    quote,
    origin: 'bot_self',
    visibility: 'private',
    privacy_flag: privacyFlag,
    tags: ['第一人称记忆', ...(isPinned ? ['置顶回忆'] : [])],
    event_ts_ms: safeNowMs,
  });

  if (!res?.ok) {
    return {
      ok: false,
      status: res?.reason && String(res.reason).includes('墓碑') ? 403 : 400,
      code: res?.reason && String(res.reason).includes('墓碑') ? 'TOMBSTONED' : 'WRITE_FAILED',
      error: res?.reason || '记忆写入失败',
    };
  }

  const dailyCount = currentCount + 1;
  runtimeDb.prepare(`
    INSERT OR REPLACE INTO kv_state (key, value_json, updated_at_ms, expires_at_ms)
    VALUES (?, ?, ?, ?)
  `).run(dailyKey, JSON.stringify({ count: dailyCount, dateStr }), safeNowMs, safeNowMs + 3 * 86_400_000);

  rebuildGraphEdges(shadowDb, { scope: 'owner_private' });

  return {
    ok: true,
    id: res.card?.id,
    card: res.card,
    quote,
    dailyCount,
  };
}
