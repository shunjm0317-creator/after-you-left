/**
 * L4 同步 Prompt 编排器 (src/prompt/prompt-assembler.js)
 *
 * 本地修正后的冻结落地版：
 * 1. 纯同步执行（兼容全部现有 `buildWakePromptV2` 同步调用与 0-LLM 热路径零等待要求）
 * 2. Zone A 五重 KV-Cache 字节级冻结防护：
 *    - 能力剥夺：仅向 Zone A 贡献者暴露冻结的静态上下文（不含 nowMs/convKey/unread）
 *    - 恒定换行规范化 (\r\n -> \n) + 尾随硬双换行 \n\n 防 BPE 右侧边界漂移
 *    - 按 (chatClass, sessionEpoch, staticRevKey) 字节钉死缓存
 *    - 运行时纯度探针（拦截 ISO 时间戳、动态北京时间、已知令牌碎片）
 * 3. Zone B Fail-Closed 4 类隐私门控（owner_private | group | other_private | unknown）
 *    - unknown 拒绝全部 Zone B 注入（0 泄露）
 *    - owner_private_only 仅当 chatClass === 'owner_private' 放行
 * 4. Zone B 双阶段预算重排：Pass 1 优先锁定 reserved: true（含 circadian 12h 护栏 & tail_persona_anchor）；Pass 2 按 evictionRank DESC 分配剩余配额，最终恢复 priority ASC 顺序拼装
 */
import crypto from 'node:crypto';
import { EVENTS } from '../kernel/event-bus.js';

export const CHAT_PRIVACY_CLASSES = Object.freeze(['owner_private', 'group', 'other_private', 'unknown']);

const ZONE_A_IMPURE_TIME_RE = /(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}|当前时间[:：]\s*\d{1,2}:\d{2})/;
const DEFAULT_ZONE_B_CAPS = Object.freeze({
  owner_private: 3200,
  group: 1500,
  other_private: 1800,
  unknown: 0,
});
const MIN_TRUNCATE_TOKENS = 60;

export class ZoneAPurityViolationError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'ZoneAPurityViolationError';
    this.detail = detail;
  }
}

/** 轻量中英混合 Token 估算（纯同步、零依赖） */
export function estimatePromptTokens(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk * 0.68 + other * 0.28);
}

function truncateTextToTokens(text, maxTokens, strategy = 'tail') {
  const s = String(text ?? '');
  if (!s || maxTokens <= 0) return '';
  if (estimatePromptTokens(s) <= maxTokens) return s;
  if (strategy === 'drop') return '';
  // 按保守比例估算字符预算，确保截断后不超 maxTokens 且不劈开 UTF-16 代理对
  const ratio = maxTokens / Math.max(1, estimatePromptTokens(s));
  let targetChars = Math.max(16, Math.floor(s.length * ratio * 0.94));
  if (strategy === 'head') {
    let start = Math.max(0, s.length - targetChars);
    if (start > 0 && start < s.length) {
      const c = s.charCodeAt(start);
      if (c >= 0xdc00 && c <= 0xdfff) start += 1;
    }
    return `…${s.slice(start)}`;
  }
  if (targetChars < s.length) {
    const last = s.charCodeAt(targetChars - 1);
    if (last >= 0xd800 && last <= 0xdbff) targetChars -= 1;
  }
  return `${s.slice(0, targetChars)}…`;
}

function normalizeStaticChunk(raw) {
  const s = String(raw ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '');
  return s.trim();
}

/**
 * Fail-Closed 四类隐私分类器：
 * 任何缺失、畸形或未明确识别的会话键一律判为 `unknown`（拒绝所有 Zone B 注入）。
 */
export function classifyChatPrivacy(convKey, { isOwnerPrivateSessionKey = () => false, isGroupSessionKey = null, isPrivateSessionKey = null } = {}) {
  const k = String(convKey ?? '').trim();
  if (!k) return 'unknown';
  const groupMatch = typeof isGroupSessionKey === 'function'
    ? Boolean(isGroupSessionKey(k))
    : /^(?:qq:|wechat:)?group:\d{1,20}$/i.test(k);
  const privMatch = typeof isPrivateSessionKey === 'function'
    ? Boolean(isPrivateSessionKey(k))
    : /^(?:qq:|wechat:)?private:\d{1,20}$/i.test(k);
  if (groupMatch && !privMatch) return 'group';
  if (privMatch && !groupMatch) {
    try {
      if (isOwnerPrivateSessionKey(k) === true) return 'owner_private';
    } catch {
      return 'unknown';
    }
    return 'other_private';
  }
  return 'unknown';
}

function isPrivacyScopeAllowed(privacyScope, chatClass) {
  if (chatClass === 'unknown') return false;
  if (privacyScope === 'owner_private_only') return chatClass === 'owner_private';
  if (privacyScope === 'group_only') return chatClass === 'group';
  if (privacyScope === 'all') return true;
  return false;
}

function resolveContributorBudget(spec, chatClass) {
  const b = spec.tokenBudget;
  if (typeof b === 'number') return b > 0 ? b : 0;
  if (b && typeof b === 'object') {
    const val = Number(b[chatClass] ?? b.default ?? 0);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }
  return 0;
}

export function createPromptAssembler({
  registry,
  securityPort = {},
  hasKnownTokenFragment = () => false,
  eventBus = null,
  strictZoneAPurity = false,
  zoneBCaps = DEFAULT_ZONE_B_CAPS,
  log = () => {},
} = {}) {
  if (!registry || typeof registry.listByZone !== 'function') {
    throw new TypeError('createPromptAssembler requires a PromptContributorRegistry');
  }

  /** @type {Map<string, { text: string, sha256: string, createdAt: number, parts: number }>} */
  const zoneACache = new Map();
  let cacheHits = 0;
  let cacheMisses = 0;
  let purityViolations = 0;
  let lastValidZoneAByClass = new Map();

  if (eventBus && typeof eventBus.on === 'function') {
    eventBus.on(EVENTS.SESSION_RETIRED, () => {
      // 仅对后续新 epoch 生效，已钉死的旧 epoch 自动随新会话淘汰；超出 64 条时做简单清理
      if (zoneACache.size > 64) zoneACache.clear();
    });
  }

  function compileZoneA({ chatClass, sessionEpoch = 0, staticRevKey = '', staticCtx = {} }) {
    const cacheKey = `${chatClass}|ep:${sessionEpoch}|rev:${staticRevKey}`;
    const hit = zoneACache.get(cacheKey);
    if (hit) {
      cacheHits += 1;
      return hit;
    }
    cacheMisses += 1;

    // 能力剥夺：Zone A 贡献者严禁接触动态时间/会话未读对象
    const frozenZoneACtx = Object.freeze({
      chatClass,
      promptCfg: staticCtx.promptCfg || Object.freeze({}),
      roleCfg: staticCtx.roleCfg || Object.freeze({}),
      frozenMemoryBlock: String(staticCtx.frozenMemoryBlock || ''),
      staticRev: String(staticRevKey || ''),
      extraStatic: staticCtx.extraStatic || Object.freeze({}),
    });

    const parts = [];
    const contribs = registry.listByZone('A');
    for (const c of contribs) {
      if (!isPrivacyScopeAllowed(c.privacyScope, chatClass) && !(chatClass === 'unknown' && c.privacyScope === 'all')) {
        continue;
      }
      let out = '';
      try {
        const res = c.build(frozenZoneACtx);
        if (res && typeof res.then === 'function') {
          throw new ZoneAPurityViolationError(`Zone A contributor "${c.id}" returned a Promise (forbidden)`, { id: c.id });
        }
        out = typeof res === 'string' ? res : String(res?.text ?? '');
      } catch (err) {
        if (err instanceof ZoneAPurityViolationError && strictZoneAPurity) throw err;
        log(`[prompt-assembler] Zone A contributor "${c.id}" 异常: ${err?.message ?? err}`);
        out = c.fallbackText || '';
      }
      const norm = normalizeStaticChunk(out);
      if (norm) parts.push(norm);
    }

    // 恒定尾随双换行 \n\n 作为 BPE 硬分隔护栏
    const compiledText = parts.length > 0 ? `${parts.join('\n\n')}\n\n` : '\n\n';
    const impureTime = ZONE_A_IMPURE_TIME_RE.test(compiledText);
    const impureToken = Boolean(hasKnownTokenFragment(compiledText));
    if (impureTime || impureToken) {
      purityViolations += 1;
      const reason = impureToken ? 'known_token_fragment' : 'dynamic_timestamp';
      if (strictZoneAPurity) {
        throw new ZoneAPurityViolationError(`Zone A purity violation detected (${reason})`, { chatClass, reason });
      }
      log(`[prompt.zone_a_purity_violation] chatClass=${chatClass} reason=${reason}`);
      const prevGood = lastValidZoneAByClass.get(chatClass);
      if (prevGood) return prevGood;
    }

    const sha256 = crypto.createHash('sha256').update(compiledText, 'utf8').digest('hex');
    const record = Object.freeze({ text: compiledText, sha256, createdAt: Date.now(), parts: parts.length });
    if (zoneACache.size >= 128) {
      const oldestKey = zoneACache.keys().next().value;
      if (oldestKey) zoneACache.delete(oldestKey);
    }
    zoneACache.set(cacheKey, record);
    lastValidZoneAByClass.set(chatClass, record);
    return record;
  }

  function compileZoneB({ chatClass, dynamicCtx = {}, capOverride = null }) {
    const cap = capOverride !== null && capOverride !== undefined
      ? Math.max(0, Number(capOverride) || 0)
      : Number(zoneBCaps[chatClass] ?? DEFAULT_ZONE_B_CAPS[chatClass] ?? 0);

    const telemetry = [];
    if (chatClass === 'unknown' || cap <= 0) {
      return { text: '', usedTokens: 0, cap, telemetry, blockedByPrivacy: chatClass === 'unknown' };
    }

    const contribs = registry.listByZone('B');
    const candidates = [];

    for (const c of contribs) {
      if (!isPrivacyScopeAllowed(c.privacyScope, chatClass)) {
        telemetry.push({ id: c.id, status: 'blocked_privacy', tokens: 0 });
        continue;
      }
      const t0 = Date.now();
      let rawText = '';
      try {
        const res = c.build(dynamicCtx);
        rawText = typeof res === 'string' ? res : String(res?.text ?? '');
      } catch (err) {
        log(`[prompt-assembler] Zone B contributor "${c.id}" 异常降级: ${err?.message ?? err}`);
        rawText = c.fallbackText || '';
        telemetry.push({ id: c.id, status: 'fallback_error', ms: Date.now() - t0, tokens: estimatePromptTokens(rawText) });
      }
      const trimmed = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
      if (!trimmed) continue;

      // Pass 1a: 单贡献者独立上限裁剪
      const ownBudget = resolveContributorBudget(c, chatClass);
      const capped = ownBudget > 0 ? truncateTextToTokens(trimmed, ownBudget, c.truncateStrategy) : trimmed;
      const tok = estimatePromptTokens(capped);
      if (!capped || tok <= 0) continue;
      candidates.push({ spec: c, text: capped, tokens: tok, ms: Date.now() - t0 });
    }

    // Pass 1b: 优先锁定全部 reserved: true（如 circadian 12h 护栏 & tail_persona_anchor）
    let remaining = cap;
    const selected = [];
    const normal = [];
    for (const item of candidates) {
      if (item.spec.reserved) {
        const takeText = item.tokens <= remaining
          ? item.text
          : (remaining >= MIN_TRUNCATE_TOKENS ? truncateTextToTokens(item.text, remaining, item.spec.truncateStrategy) : item.text);
        const takeTok = estimatePromptTokens(takeText);
        remaining = Math.max(0, remaining - takeTok);
        selected.push({ ...item, finalText: takeText, finalTokens: takeTok, status: takeTok < item.tokens ? 'reserved_truncated' : 'reserved' });
      } else {
        normal.push(item);
      }
    }

    // Pass 2: 按 evictionRank DESC, priority ASC 分配剩余配额
    normal.sort((a, b) => (b.spec.evictionRank - a.spec.evictionRank) || (a.spec.priority - b.spec.priority) || a.spec.id.localeCompare(b.spec.id));
    for (const item of normal) {
      if (item.tokens <= remaining) {
        remaining -= item.tokens;
        selected.push({ ...item, finalText: item.text, finalTokens: item.tokens, status: 'kept' });
      } else if (remaining >= MIN_TRUNCATE_TOKENS && item.spec.truncateStrategy !== 'drop') {
        const cut = truncateTextToTokens(item.text, remaining, item.spec.truncateStrategy);
        const cutTok = estimatePromptTokens(cut);
        remaining = Math.max(0, remaining - cutTok);
        selected.push({ ...item, finalText: cut, finalTokens: cutTok, status: 'truncated' });
      } else {
        telemetry.push({ id: item.spec.id, status: 'evicted_budget', requestedTokens: item.tokens, allocatedTokens: 0, ms: item.ms });
      }
    }

    // 最终恢复 priority ASC, id ASC 稳定顺序输出
    selected.sort((a, b) => (a.spec.priority - b.spec.priority) || a.spec.id.localeCompare(b.spec.id));
    let usedTokens = 0;
    const chunks = [];
    for (const item of selected) {
      usedTokens += item.finalTokens;
      chunks.push(item.finalText);
      telemetry.push({ id: item.spec.id, status: item.status, requestedTokens: item.tokens, allocatedTokens: item.finalTokens, ms: item.ms });
    }

    // 恒定 ASCII 边界行 `---\n` 隔离 Zone A 尾部与 Zone B 首部防 BPE 合并
    const text = chunks.length > 0 ? `---\n${chunks.join('\n\n')}\n\n` : '';
    return { text, usedTokens, cap, telemetry, blockedByPrivacy: false };
  }

  function compileZoneC({ chatClass, snapshotCtx = {} }) {
    const contribs = registry.listByZone('C');
    const chunks = [];
    const telemetry = [];
    for (const c of contribs) {
      if (!isPrivacyScopeAllowed(c.privacyScope, chatClass) && !(chatClass === 'unknown' && c.privacyScope === 'all')) {
        continue;
      }
      try {
        const res = c.build(snapshotCtx);
        const raw = typeof res === 'string' ? res : String(res?.text ?? '');
        const trimmed = raw.replace(/\r\n/g, '\n').trim();
        if (trimmed) {
          chunks.push(trimmed);
          telemetry.push({ id: c.id, status: 'kept', tokens: estimatePromptTokens(trimmed) });
        }
      } catch (err) {
        log(`[prompt-assembler] Zone C contributor "${c.id}" 异常: ${err?.message ?? err}`);
        if (c.fallbackText) chunks.push(c.fallbackText);
      }
    }
    return { text: chunks.join('\n\n'), telemetry };
  }

  function assembleWakePrompt({
    key = '',
    reason = '',
    sessionEpoch = 0,
    staticRevKey = '',
    staticCtx = {},
    dynamicCtx = {},
    snapshotCtx = {},
    zoneBCapOverride = null,
  } = {}) {
    const chatClass = classifyChatPrivacy(key, securityPort);
    const zA = compileZoneA({ chatClass, sessionEpoch, staticRevKey, staticCtx });
    const zB = compileZoneB({
      chatClass,
      dynamicCtx: { ...dynamicCtx, key, reason, chatClass },
      capOverride: zoneBCapOverride,
    });
    const zC = compileZoneC({
      chatClass,
      snapshotCtx: { ...snapshotCtx, key, reason, chatClass },
    });
    const fullPrompt = `${zA.text}${zB.text}${zC.text}`;
    return Object.freeze({
      zoneA: zA.text,
      zoneB: zB.text,
      zoneC: zC.text,
      fullPrompt,
      zoneASha256: zA.sha256,
      chatClass,
      telemetry: Object.freeze({
        zoneAParts: zA.parts,
        zoneBUsedTokens: zB.usedTokens,
        zoneBCap: zB.cap,
        zoneBBlockedByPrivacy: zB.blockedByPrivacy,
        contributors: zB.telemetry,
        zoneC: zC.telemetry,
      }),
    });
  }

  function invalidateZoneA(reason = '') {
    const cleared = zoneACache.size;
    zoneACache.clear();
    if (reason) log(`[prompt-assembler] Zone A 缓存已失效 (${reason}, cleared=${cleared})`);
    return cleared;
  }

  function getZoneACacheStats() {
    return {
      size: zoneACache.size,
      hits: cacheHits,
      misses: cacheMisses,
      purityViolations,
    };
  }

  return Object.freeze({
    assembleWakePrompt,
    invalidateZoneA,
    getZoneACacheStats,
  });
}
