/**
 * Memory V3 主观余温换窗衔接卡 (src/memory-v3/handoff-card.js)
 *
 * 职责：
 * 1. 生成换窗前洗（Pre-Wash）Prompt（主人私聊提取主观余温 JSON，群聊保持紧凑客观 JSON）；
 * 2. 序列化与兼容解析换窗载荷（支持结构化 JSON、被 markdown 代码块包裹的 JSON 及旧版纯文本摘要）；
 * 3. 从 shadowDb 查询常驻记忆锚点标题（Top5 + 群聊隐私排除 + 严格 ≤ maxTokens + 老表无 pinned 列兜底）；
 * 4. 格式化低开销换窗衔接卡（owner_private 附连续性安抚与主观余温，严格控制在 maxChars 内）。
 */
import {
  oneLine,
  clipAtSentenceBoundary,
  estTokens,
  sanitizeForDisk,
} from './fs-safe.js';

const MAX_PAYLOAD_CHARS = 680;
const DEFAULT_ANCHOR_LIMIT = 5;
const DEFAULT_ANCHOR_MAX_TOKENS = 120;
const DEFAULT_CARD_MAX_CHARS = 760;
const REASSURANCE_LINE = '刚刚完成无感换窗，你的记忆与对话一直是连续的，直接顺着刚才那股劲接下去即可。';
const FENCE_BLOCK_RE = /```(?:json)?\s*([\s\S]*?)\s*```/i;
const STRUCTURED_KEYS = ['summary', 'atmosphere', 'unspoken', 'stance'];

function emptyParsed(isStructured = false, summary = '') {
  return {
    isStructured: Boolean(isStructured),
    summary,
    atmosphere: '',
    unspoken: '',
    stance: '',
  };
}

function normalizeDialogLines(dialogLines) {
  if (Array.isArray(dialogLines)) {
    return dialogLines
      .map((line) => sanitizeForDisk(String(line ?? '')).trim())
      .filter(Boolean);
  }
  if (typeof dialogLines === 'string') {
    return dialogLines
      .split(/\r?\n/)
      .map((line) => sanitizeForDisk(line).trim())
      .filter(Boolean);
  }
  return [];
}

function budgetAnchorTitles(rawTitles = [], maxTokens = DEFAULT_ANCHOR_MAX_TOKENS) {
  const tokenBudget = Math.max(1, Math.floor(Number(maxTokens) || DEFAULT_ANCHOR_MAX_TOKENS));
  const seen = new Set();
  const result = [];
  let usedTokens = 0;

  for (const raw of Array.isArray(rawTitles) ? rawTitles : []) {
    const title = oneLine(typeof raw === 'string' ? raw : '', 120);
    if (!title || seen.has(title)) continue;
    const titleTokens = estTokens(title);
    const nextJoinedTokens = estTokens([...result, title].join(' / '));
    if (usedTokens + titleTokens > tokenBudget || nextJoinedTokens > tokenBudget) continue;
    seen.add(title);
    result.push(title);
    usedTokens += titleTokens;
  }
  return result;
}

function clipField(rawVal, maxLen) {
  if (typeof rawVal !== 'string') return '';
  return clipAtSentenceBoundary(oneLine(rawVal, maxLen * 2), maxLen);
}

function parseJsonObjectCandidate(rawText) {
  const cleaned = sanitizeForDisk(rawText).trim();
  if (!cleaned) return { cleaned: '', parsed: null };

  const candidates = [];
  const fenced = FENCE_BLOCK_RE.exec(cleaned);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    candidates.push(cleaned);
  }

  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const hasKnownField = STRUCTURED_KEYS.some((k) => Object.prototype.hasOwnProperty.call(obj, k));
        if (hasKnownField) return { cleaned, parsed: obj };
      }
    } catch {
      // 非法 JSON 回退为纯文本摘要
    }
  }
  return { cleaned, parsed: null };
}

/**
 * 构建换窗前洗（Pre-Wash）Prompt。
 * @param {string} targetKey
 * @param {string[]|string} dialogLines
 * @param {{ isOwnerPrivate?: boolean }} [options]
 * @returns {{ systemPrompt: string, userPrompt: string }}
 */
export function buildSubjectivePreWashPrompt(targetKey, dialogLines = [], { isOwnerPrivate = true } = {}) {
  const safeKey = oneLine(targetKey || (isOwnerPrivate ? 'owner_private' : 'group'), 120);
  const lines = normalizeDialogLines(dialogLines);
  const userPrompt = `会话: ${safeKey}\n对话片段:\n${lines.join('\n')}`;

  if (isOwnerPrivate) {
    return {
      systemPrompt: [
        '你是私聊换窗前情提炼助手。请根据下方对话片段，只输出一行紧凑 JSON（不要输出 markdown 代码块或额外解释）：',
        '{"summary":"140字内客观话题与未完约定","atmosphere":"当前相处氛围与情绪余温（如：刚哄好带点余娇/有点吃醋试探/轻松拌嘴）","unspoken":"没直说的潜台词或正在意的事（无则留空）","stance":"你上一句的语气与态度落点"}',
        '严禁编造对话里没有出现过的事实；没有依据的主观字段留空字符串。',
      ].join('\n'),
      userPrompt,
    };
  }

  return {
    systemPrompt: [
      '你是群聊对话上下文压缩助手。请将下方群聊记录浓缩成简洁准确的中文前情摘要，只输出一行紧凑 JSON（不要输出 markdown 代码块或额外解释）：',
      '{"summary":"200字以内，重点保留当前未完结话题、活跃发言人、双方约定与猫猫刚才的态度"}',
      '严禁编造对话里没有出现过的事实。',
    ].join('\n'),
    userPrompt,
  };
}

/**
 * 序列化换窗摘要载荷：
 * - 结构化对象且含主观字段时返回紧凑 JSON 字符串（总长 ≤ 680 字符）；
 * - 仅含 summary 且无主观字段时直接返回纯文本 summary；
 * - 纯字符串安全清洗 trim 并截断至 ≤ 680 字符。
 * @param {string|object} input
 * @returns {string}
 */
export function serializeHandoffPayload(input) {
  if (input === null || input === undefined) return '';

  if (typeof input === 'string') {
    const text = sanitizeForDisk(input).trim();
    if (!text) return '';
    return text.length <= MAX_PAYLOAD_CHARS
      ? text
      : clipAtSentenceBoundary(text, MAX_PAYLOAD_CHARS).slice(0, MAX_PAYLOAD_CHARS);
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    return '';
  }

  const fields = {
    summary: clipField(input.summary, 360),
    atmosphere: clipField(input.atmosphere, 120),
    unspoken: clipField(input.unspoken, 120),
    stance: clipField(input.stance, 120),
  };

  const hasSubjective = Boolean(fields.atmosphere || fields.unspoken || fields.stance);
  if (!hasSubjective) {
    if (!fields.summary) return '';
    return fields.summary.length <= MAX_PAYLOAD_CHARS
      ? fields.summary
      : clipAtSentenceBoundary(fields.summary, MAX_PAYLOAD_CHARS).slice(0, MAX_PAYLOAD_CHARS);
  }

  const payload = {};
  if (fields.summary) payload.summary = fields.summary;
  if (fields.atmosphere) payload.atmosphere = fields.atmosphere;
  if (fields.unspoken) payload.unspoken = fields.unspoken;
  if (fields.stance) payload.stance = fields.stance;

  let json = JSON.stringify(payload);
  // 若 JSON 转义或字段叠加超出 680 字符，按最长字段渐进收敛直至满足上限
  for (let i = 0; i < 16 && json.length > MAX_PAYLOAD_CHARS; i += 1) {
    const keys = Object.keys(payload).filter((k) => payload[k].length > 16);
    if (!keys.length) break;
    keys.sort((a, b) => payload[b].length - payload[a].length);
    const k = keys[0];
    const overflow = json.length - MAX_PAYLOAD_CHARS;
    const targetLen = Math.max(12, payload[k].length - Math.max(8, Math.ceil(overflow * 0.75)));
    payload[k] = clipAtSentenceBoundary(payload[k], targetLen);
    json = JSON.stringify(payload);
  }

  if (json.length <= MAX_PAYLOAD_CHARS) return json;
  return fields.summary
    ? clipAtSentenceBoundary(fields.summary, MAX_PAYLOAD_CHARS).slice(0, MAX_PAYLOAD_CHARS)
    : '';
}

/**
 * 安全兼容解析换窗载荷（支持 JSON、markdown 代码块包裹的 JSON、旧版纯文本摘要）。
 * @param {string} rawText
 * @returns {{ isStructured: boolean, summary: string, atmosphere: string, unspoken: string, stance: string }}
 */
export function parseHandoffPayload(rawText) {
  if (typeof rawText !== 'string') return emptyParsed(false, '');
  const { cleaned, parsed } = parseJsonObjectCandidate(rawText);
  if (!cleaned) return emptyParsed(false, '');

  if (parsed) {
    return {
      isStructured: true,
      summary: typeof parsed.summary === 'string' ? oneLine(parsed.summary, MAX_PAYLOAD_CHARS) : '',
      atmosphere: typeof parsed.atmosphere === 'string' ? oneLine(parsed.atmosphere, 240) : '',
      unspoken: typeof parsed.unspoken === 'string' ? oneLine(parsed.unspoken, 240) : '',
      stance: typeof parsed.stance === 'string' ? oneLine(parsed.stance, 240) : '',
    };
  }

  const plain = cleaned.length <= MAX_PAYLOAD_CHARS
    ? cleaned
    : clipAtSentenceBoundary(cleaned, MAX_PAYLOAD_CHARS).slice(0, MAX_PAYLOAD_CHARS);
  return emptyParsed(false, plain);
}

/**
 * 查询当前 scope 排名最高的活跃记忆锚点标题（去重、群聊过滤敏感/私密、严格 ≤ maxTokens）。
 * 兼容无 pinned 列的老表。
 * @param {object} shadowDb
 * @param {string} [scope='owner_private']
 * @param {{ limit?: number, maxTokens?: number }} [options]
 * @returns {string[]}
 */
export function queryTopAnchorTitles(
  shadowDb,
  scope = 'owner_private',
  { limit = DEFAULT_ANCHOR_LIMIT, maxTokens = DEFAULT_ANCHOR_MAX_TOKENS } = {},
) {
  if (!shadowDb || typeof shadowDb.prepare !== 'function') return [];
  const targetScope = String(scope || 'owner_private').trim() || 'owner_private';
  const maxRows = Math.max(1, Math.min(20, Math.floor(Number(limit) || DEFAULT_ANCHOR_LIMIT)));
  const isGroup = targetScope.startsWith('group:');
  const privacyClause = isGroup
    ? "AND COALESCE(privacy_sensitive, 0) = 0 AND COALESCE(visibility, 'scope_only') != 'private'"
    : '';

  const primarySql = `
    SELECT title
    FROM memory_cards
    WHERE scope = ? AND lifecycle_status = 'active' ${privacyClause}
    ORDER BY pinned DESC, reinforce_count DESC, importance DESC, last_referenced_ms DESC
    LIMIT ?
  `;
  const fallbackSql = `
    SELECT title
    FROM memory_cards
    WHERE scope = ? AND lifecycle_status = 'active' ${privacyClause}
    ORDER BY reinforce_count DESC, importance DESC, last_referenced_ms DESC
    LIMIT ?
  `;

  let rows = [];
  try {
    rows = shadowDb.prepare(primarySql).all(targetScope, maxRows);
  } catch {
    try {
      rows = shadowDb.prepare(fallbackSql).all(targetScope, maxRows);
    } catch {
      return [];
    }
  }

  return budgetAnchorTitles(
    (Array.isArray(rows) ? rows : []).map((r) => r?.title),
    maxTokens,
  );
}

/**
 * 格式化换窗衔接卡，保证全文 ≤ maxChars，空内容返回 ''。
 * @param {string} rawSummary
 * @param {{ topAnchorTitles?: string[], rotatedReason?: string, isOwnerPrivate?: boolean, maxChars?: number }} [options]
 * @returns {string}
 */
export function formatSubjectiveHandoffCard(
  rawSummary,
  {
    topAnchorTitles = [],
    rotatedReason = '',
    isOwnerPrivate = true,
    maxChars = DEFAULT_CARD_MAX_CHARS,
  } = {},
) {
  const hardMax = Math.max(0, Math.floor(Number(maxChars) || DEFAULT_CARD_MAX_CHARS));
  if (hardMax === 0) return '';

  const parsed = parseHandoffPayload(rawSummary);
  const summaryLine = oneLine(parsed.summary, 420);
  const atmosphereLine = isOwnerPrivate ? oneLine(parsed.atmosphere, 180) : '';
  const unspokenLine = isOwnerPrivate ? oneLine(parsed.unspoken, 180) : '';
  const stanceLine = isOwnerPrivate ? oneLine(parsed.stance, 180) : '';
  const anchors = budgetAnchorTitles(topAnchorTitles, DEFAULT_ANCHOR_MAX_TOKENS);

  const hasContent = Boolean(summaryLine || atmosphereLine || unspokenLine || stanceLine || anchors.length);
  if (!hasContent) return '';

  const entries = [];
  if (isOwnerPrivate && String(rotatedReason || '').trim()) {
    entries.push({ key: 'reassurance', prefix: '', text: REASSURANCE_LINE, shrinkable: false });
  }
  if (summaryLine) {
    entries.push({ key: 'summary', prefix: '话题与约定：', text: summaryLine, shrinkable: true });
  }
  if (atmosphereLine) {
    entries.push({ key: 'atmosphere', prefix: '情绪余温：', text: atmosphereLine, shrinkable: true });
  }
  if (unspokenLine) {
    entries.push({ key: 'unspoken', prefix: '潜台词/在意的事：', text: unspokenLine, shrinkable: true });
  }
  if (stanceLine) {
    entries.push({ key: 'stance', prefix: '刚才态度落点：', text: stanceLine, shrinkable: true });
  }
  if (anchors.length) {
    entries.push({ key: 'anchors', prefix: '常驻记忆锚点：', text: anchors.join(' / '), shrinkable: false });
  }

  const render = () => entries.map((e) => `${e.prefix}${e.text}`).join('\n');
  let output = render();
  if (output.length <= hardMax) return output;

  // 优先渐进压缩可裁剪的正文字段，尽量保留安抚句与常驻记忆锚点
  for (let i = 0; i < 24 && output.length > hardMax; i += 1) {
    const candidates = entries.filter((e) => e.shrinkable && e.text.length > 16);
    if (!candidates.length) break;
    candidates.sort((a, b) => b.text.length - a.text.length);
    const target = candidates[0];
    const overflow = output.length - hardMax;
    const nextLen = Math.max(12, target.text.length - Math.max(8, overflow));
    target.text = clipAtSentenceBoundary(target.text, nextLen);
    output = render();
  }

  if (output.length <= hardMax) return output;
  return clipAtSentenceBoundary(output, hardMax).slice(0, hardMax);
}
