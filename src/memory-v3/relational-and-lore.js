/**
 * 非主人 3 槽位关系脚本 & 三态私人暗号/共同典故引擎 (src/memory-v3/relational-and-lore.js)
 *
 * 设计铁律：
 * 1. 零新增 SQLite 文件、零新增热路径 LLM：全部寄生在现有 `profiles_l3` 与 `runtime.sqlite/private_lore` 中；
 * 2. 严格主权隔离：个人 3 槽位关系脚本仅作用于非主人/群友画像，绝不覆盖 `world-end` v2.0 对 `owner_private` 的深度建模；
 * 3. 稳态抗噪：关系脚本每槽位跨 >=2 个不同北京时间自然日同向证据才挪动 1 档，30 天无新证据软漂移回中性基线，用户明说偏好时立即重评；
 * 4. 私人暗号严格分态与作用域死锁：`seed`（禁主动提）-> `confirmed`（7天冷却 + 加密隐喻禁说破 + 苦水/低情绪一票否决）-> `dormant`（60天闲置或冷场永不删除，仅对方先提时被动接住），严禁跨 scope 串台。
 */
import crypto from 'node:crypto';
import { normalizePhysicalScope, oneLine, sanitizeForDisk, toBeijingDateParts } from './fs-safe.js';
import { evaluateSlangReaction, isDistressOrSeriousVenting } from '../turn-micro-tactics.js';

export const PLAY_MODES = Object.freeze(['polite', 'light_tease', 'banter']);
export const ADVICE_MODES = Object.freeze(['soothe', 'balanced', 'direct']);
export const DISTANCE_TIERS = Object.freeze(['respectful', 'peer']);

export const DEFAULT_RELATIONAL_SCRIPT = Object.freeze({
  playMode: 'polite',
  adviceMode: 'balanced',
  distanceTier: 'peer',
});

export const RELATIONAL_SOFT_DRIFT_MS = 30 * 24 * 60 * 60 * 1000;
export const LORE_SEED_COOLDOWN_MS = 48 * 60 * 60 * 1000;
export const LORE_PROACTIVE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const LORE_DORMANT_IDLE_MS = 60 * 24 * 60 * 60 * 1000;
export const LORE_REACTION_WINDOW_MS = 10 * 60 * 1000;

const SLOT_ENUMS = Object.freeze({
  playMode: PLAY_MODES,
  adviceMode: ADVICE_MODES,
  distanceTier: DISTANCE_TIERS,
});

const EXPLICIT_DIRECT_OVERRIDE_RE = /(?:别哄我了|说点真话|直接说实话|说实话吧|别安慰我了|别客套了?|直说吧|直接给方案|讲大实话|别给我灌鸡汤)/;
const EXPLICIT_SOOTHE_OVERRIDE_RE = /(?:别讲大道理|别给建议|别分析我?|哄哄我|我只想吐槽|我就想吐槽|听我说就好|别教我做事)/;
const EXPLICIT_POLITE_OVERRIDE_RE = /(?:别开玩笑了|认真点|别贫了|严肃点|别拿我开涮|别调侃我)/;
const LORE_COLD_RE = /(?:别提这(?:个)?梗|不好笑|尬死了?|好尬|啥梗|什么梗|别玩这梗|懒得理你|莫名其妙)/;

function parseJsonSafe(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function normalizeRelationalScript(raw = {}) {
  const src = parseJsonSafe(raw, {});
  const playMode = PLAY_MODES.includes(src.playMode) ? src.playMode : DEFAULT_RELATIONAL_SCRIPT.playMode;
  const adviceMode = ADVICE_MODES.includes(src.adviceMode) ? src.adviceMode : DEFAULT_RELATIONAL_SCRIPT.adviceMode;
  const distanceTier = DISTANCE_TIERS.includes(src.distanceTier) ? src.distanceTier : DEFAULT_RELATIONAL_SCRIPT.distanceTier;
  const pendingSrc = src.pending && typeof src.pending === 'object' && !Array.isArray(src.pending) ? src.pending : {};
  const pending = {};
  for (const slot of Object.keys(SLOT_ENUMS)) {
    const p = pendingSrc[slot];
    if (p && typeof p === 'object' && (p.dir === 1 || p.dir === -1) && Array.isArray(p.days)) {
      const days = [...new Set(p.days.map((d) => String(d || '').trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(-5);
      if (days.length > 0) pending[slot] = { dir: p.dir, days };
    }
  }
  return {
    playMode,
    adviceMode,
    distanceTier,
    pending,
    lastEvidenceMs: Math.max(0, Number(src.lastEvidenceMs) || 0),
    updatedAtMs: Math.max(0, Number(src.updatedAtMs) || 0),
  };
}

/**
 * 30 天无新证据软漂移回中性基线（每满 30 天向默认值靠近 1 档，防历史标签永久僵死）。
 */
export function applyRelationalSoftDrift(raw, nowMs = Date.now()) {
  const script = normalizeRelationalScript(raw);
  const ts = Number(nowMs) || Date.now();
  if (!script.lastEvidenceMs || ts <= script.lastEvidenceMs) {
    return { script, drifted: false, steps: 0 };
  }
  const intervals = Math.floor((ts - script.lastEvidenceMs) / RELATIONAL_SOFT_DRIFT_MS);
  if (intervals <= 0) {
    return { script, drifted: false, steps: 0 };
  }
  let drifted = false;
  for (const [slot, values] of Object.entries(SLOT_ENUMS)) {
    const curIdx = values.indexOf(script[slot]);
    const defIdx = values.indexOf(DEFAULT_RELATIONAL_SCRIPT[slot]);
    if (curIdx === defIdx || curIdx < 0 || defIdx < 0) continue;
    const diff = defIdx - curIdx;
    const move = Math.sign(diff) * Math.min(Math.abs(diff), intervals);
    if (move !== 0) {
      script[slot] = values[curIdx + move];
      delete script.pending[slot];
      drifted = true;
    }
  }
  return { script, drifted, steps: intervals };
}

/**
 * 离线蒸馏信号汇入（跨 >=2 个不同北京时间自然日同向证据才挪动 1 档）。
 */
export function applyRelationalScriptSignals(raw, signals = {}, nowMs = Date.now()) {
  const ts = Number(nowMs) || Date.now();
  const driftedRes = applyRelationalSoftDrift(raw, ts);
  const script = driftedRes.script;
  const src = signals && typeof signals === 'object' ? signals : {};
  const today = toBeijingDateParts(ts).dateStr;
  const promotedSlots = [];
  let changed = driftedRes.drifted;

  for (const [slot, values] of Object.entries(SLOT_ENUMS)) {
    const target = src[slot];
    if (!values.includes(target)) continue;
    const curIdx = values.indexOf(script[slot]);
    const targetIdx = values.indexOf(target);
    if (curIdx < 0 || targetIdx < 0) continue;

    if (curIdx === targetIdx) {
      // 同向巩固当前档位，刷新证据时间防止 30 天漂移
      if (script.pending[slot]) {
        delete script.pending[slot];
        changed = true;
      }
      script.lastEvidenceMs = ts;
      script.updatedAtMs = ts;
      continue;
    }

    const dir = targetIdx > curIdx ? 1 : -1;
    const prevPending = script.pending[slot];
    const days = (prevPending && prevPending.dir === dir)
      ? [...new Set([...prevPending.days, today])].slice(-5)
      : [today];

    if (days.length >= 2) {
      script[slot] = values[curIdx + dir];
      delete script.pending[slot];
      script.lastEvidenceMs = ts;
      script.updatedAtMs = ts;
      promotedSlots.push(slot);
      changed = true;
    } else {
      script.pending[slot] = { dir, days };
      script.updatedAtMs = ts;
      changed = true;
    }
  }

  return { script, changed, promotedSlots };
}

/**
 * 0-Token 显式偏好重评识别（如“别哄我了说点真话”立即解锁直给模式，不等 2 天收敛）。
 */
export function detectExplicitScriptOverride(text = '') {
  const compact = String(text || '').replace(/\s+/g, '');
  if (!compact) return null;
  if (EXPLICIT_DIRECT_OVERRIDE_RE.test(compact)) {
    return { patch: { adviceMode: 'direct' }, reason: 'explicit_direct_override' };
  }
  if (EXPLICIT_SOOTHE_OVERRIDE_RE.test(compact)) {
    return { patch: { adviceMode: 'soothe' }, reason: 'explicit_soothe_override' };
  }
  if (EXPLICIT_POLITE_OVERRIDE_RE.test(compact)) {
    return { patch: { playMode: 'polite' }, reason: 'explicit_polite_override' };
  }
  return null;
}

export function applyExplicitScriptOverride(raw, text = '', nowMs = Date.now()) {
  const hit = detectExplicitScriptOverride(text);
  if (!hit) return { matched: false, script: normalizeRelationalScript(raw), reason: '' };
  const ts = Number(nowMs) || Date.now();
  const script = normalizeRelationalScript(raw);
  for (const [slot, val] of Object.entries(hit.patch)) {
    if (SLOT_ENUMS[slot]?.includes(val)) {
      script[slot] = val;
      delete script.pending[slot];
    }
  }
  script.lastEvidenceMs = ts;
  script.updatedAtMs = ts;
  return { matched: true, script, reason: hit.reason, patch: hit.patch };
}

export function formatRelationalScriptHint(raw, {
  displayName = '',
  scope = '',
  isOwner = false,
  nowMs = Date.now(),
} = {}) {
  if (scope === 'owner_private' || isOwner === true) return '';
  const { script } = applyRelationalSoftDrift(raw, nowMs);
  const bits = [];
  if (script.playMode === 'light_tease') bits.push('可轻度调侃接梗');
  else if (script.playMode === 'banter') bits.push('熟人互损尺度放开');
  if (script.adviceMode === 'soothe') bits.push('情绪优先少讲大道理');
  else if (script.adviceMode === 'direct') bits.push('给建议偏直给坦诚不绕弯');
  if (script.distanceTier === 'respectful') bits.push('保持礼貌分寸感');
  if (bits.length === 0) return '';
  const who = oneLine(displayName || '对方', 16);
  return `- [相处分寸·${who}] ${bits.join(' · ')}`;
}

// ─────────────────────────────── 三态私人暗号 / 共同典故 (private_lore)

function normalizeLoreScope(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  return normalizePhysicalScope(s);
}

function normalizeCueKey(raw = '') {
  return oneLine(sanitizeForDisk(String(raw || '')), 20)
    .replace(/^[「『"“'‘\[【(（]+|[」』"”'’\]】)）]+$/g, '')
    .trim();
}

function extractBigrams(text = '') {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[\s，,。.！!？?、；;：:…~～"'“”‘’（）()\[\]【】《》<>*_\-—/\\]+/g, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i += 1) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

function hasTopicalOverlap(queryText = '', candidateText = '') {
  const q = String(queryText || '').trim().toLowerCase();
  const c = String(candidateText || '').trim().toLowerCase();
  if (!q || !c) return false;
  if (c.length >= 2 && q.includes(c)) return true;
  const qBi = extractBigrams(q);
  if (qBi.size === 0) return false;
  const cBi = extractBigrams(c);
  let hits = 0;
  for (const bg of cBi) {
    if (qBi.has(bg)) {
      hits += 1;
      if (hits >= 1) return true;
    }
  }
  return false;
}

/**
 * 离线提炼写入萌芽态暗号（严格门禁：必须 humanReciprocated === true，禁止 Bot 自说自话入库）。
 */
export function recordLoreSeed(runtimeDb, {
  scope = '',
  cueKey = '',
  originSummary = '',
  metaphorHint = '',
  humanReciprocated = false,
  nowMs = Date.now(),
} = {}) {
  if (!runtimeDb) return { ok: false, skipped: 'no_db' };
  const sc = normalizeLoreScope(scope);
  const cue = normalizeCueKey(cueKey);
  const origin = oneLine(sanitizeForDisk(originSummary || ''), 120);
  const metaphor = oneLine(sanitizeForDisk(metaphorHint || ''), 80);
  const ts = Number(nowMs) || Date.now();

  if (!sc || cue.length < 2 || origin.length < 4) {
    return { ok: false, skipped: 'invalid_payload' };
  }
  if (humanReciprocated !== true) {
    return { ok: false, skipped: 'no_human_reciprocation' };
  }

  const existing = runtimeDb.prepare('SELECT * FROM private_lore WHERE scope = ? AND cue_key = ?').get(sc, cue);
  if (existing) {
    let nextStage = existing.stage;
    let confirmedAt = Number(existing.confirmed_at_ms) || 0;
    const nextEcho = (Number(existing.human_echo_count) || 1) + 1;
    if (existing.stage === 'seed' && (ts - (Number(existing.created_at_ms) || 0)) >= LORE_SEED_COOLDOWN_MS) {
      nextStage = 'confirmed';
      confirmedAt = ts;
    }
    runtimeDb.prepare(`
      UPDATE private_lore
      SET stage = ?, human_echo_count = ?, confirmed_at_ms = ?, last_human_mention_ms = ?,
          origin_summary = CASE WHEN ? != '' THEN ? ELSE origin_summary END,
          metaphor_hint = CASE WHEN ? != '' THEN ? ELSE metaphor_hint END,
          updated_at_ms = ?
      WHERE lore_id = ?
    `).run(nextStage, nextEcho, confirmedAt, ts, origin, origin, metaphor, metaphor, ts, existing.lore_id);
    const updated = runtimeDb.prepare('SELECT * FROM private_lore WHERE lore_id = ?').get(existing.lore_id);
    return { ok: true, action: nextStage === 'confirmed' && existing.stage === 'seed' ? 'promoted' : 'reinforced', lore: updated };
  }

  const loreId = `lore_${ts.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  runtimeDb.prepare(`
    INSERT INTO private_lore (
      lore_id, scope, cue_key, origin_summary, metaphor_hint, stage,
      human_echo_count, proactive_count, cold_count,
      created_at_ms, confirmed_at_ms, last_human_mention_ms, last_proactive_ms, dormant_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, 'seed', 1, 0, 0, ?, 0, ?, 0, 0, ?)
  `).run(loreId, sc, cue, origin, metaphor, ts, ts, ts);
  const created = runtimeDb.prepare('SELECT * FROM private_lore WHERE lore_id = ?').get(loreId);
  return { ok: true, action: 'seeded', lore: created };
}

/**
 * 0-Token 监听人类自然发言是否再次提及本作用域暗号：
 * - `seed` 被对方再次自然提及（距萌芽 >= 60s）-> 晋升 `confirmed`；
 * - `confirmed` / `dormant` -> 刷新 `last_human_mention_ms` 与回响次数。
 */
export function observeHumanLoreMention(runtimeDb, { scope = '', text = '', nowMs = Date.now() } = {}) {
  if (!runtimeDb) return { matched: [], promoted: [] };
  const sc = normalizeLoreScope(scope);
  const lowText = String(text || '').toLowerCase();
  if (!sc || lowText.length < 2) return { matched: [], promoted: [] };

  const ts = Number(nowMs) || Date.now();
  const rows = runtimeDb.prepare('SELECT * FROM private_lore WHERE scope = ?').all(sc);
  const matched = [];
  const promoted = [];

  for (const row of rows) {
    const cueLow = String(row.cue_key || '').trim().toLowerCase();
    if (cueLow.length < 2 || !lowText.includes(cueLow)) continue;
    matched.push(row.lore_id);

    const nextEcho = (Number(row.human_echo_count) || 0) + 1;
    if (row.stage === 'seed' && (ts - (Number(row.created_at_ms) || 0)) >= 60_000) {
      runtimeDb.prepare(`
        UPDATE private_lore
        SET stage = 'confirmed', confirmed_at_ms = ?, human_echo_count = ?, last_human_mention_ms = ?, updated_at_ms = ?
        WHERE lore_id = ?
      `).run(ts, nextEcho, ts, ts, row.lore_id);
      promoted.push(row.lore_id);
    } else {
      runtimeDb.prepare(`
        UPDATE private_lore
        SET human_echo_count = ?, last_human_mention_ms = ?, updated_at_ms = ?
        WHERE lore_id = ?
      `).run(nextEcho, ts, ts, row.lore_id);
    }
  }
  return { matched, promoted };
}

/**
 * 主动调用暗号后的冷场监听：10 分钟内对方困惑/不悦 -> 自动退入 `dormant` 休眠态（绝不删除）。
 */
export function observeLoreReaction(runtimeDb, { scope = '', replyText = '', nowMs = Date.now() } = {}) {
  if (!runtimeDb) return { demoted: [] };
  const sc = normalizeLoreScope(scope);
  const txt = String(replyText || '').trim();
  if (!sc || !txt) return { demoted: [] };

  const isCold = evaluateSlangReaction(txt) === 'cold' || LORE_COLD_RE.test(txt);
  if (!isCold) return { demoted: [] };

  const ts = Number(nowMs) || Date.now();
  const recentActive = runtimeDb.prepare(`
    SELECT * FROM private_lore
    WHERE scope = ? AND stage = 'confirmed' AND last_proactive_ms > 0 AND (? - last_proactive_ms) <= ?
  `).all(sc, ts, LORE_REACTION_WINDOW_MS);

  const demoted = [];
  for (const row of recentActive) {
    runtimeDb.prepare(`
      UPDATE private_lore
      SET stage = 'dormant', cold_count = cold_count + 1, dormant_at_ms = ?, updated_at_ms = ?
      WHERE lore_id = ?
    `).run(ts, ts, row.lore_id);
    demoted.push(row.lore_id);
  }
  return { demoted };
}

/**
 * 60 天未提及自动沉睡扫描（confirmed -> dormant，永不物理删除）。
 */
export function sweepDormantPrivateLore(runtimeDb, { scope = '', nowMs = Date.now() } = {}) {
  if (!runtimeDb) return 0;
  const sc = normalizeLoreScope(scope);
  if (!sc) return 0;
  const ts = Number(nowMs) || Date.now();
  const confirmed = runtimeDb.prepare(`SELECT * FROM private_lore WHERE scope = ? AND stage = 'confirmed'`).all(sc);
  let moved = 0;
  for (const row of confirmed) {
    const lastTouch = Math.max(
      Number(row.last_human_mention_ms) || 0,
      Number(row.confirmed_at_ms) || 0,
      Number(row.last_proactive_ms) || 0,
      Number(row.created_at_ms) || 0,
    );
    if (lastTouch > 0 && (ts - lastTouch) >= LORE_DORMANT_IDLE_MS) {
      runtimeDb.prepare(`
        UPDATE private_lore
        SET stage = 'dormant', dormant_at_ms = ?, updated_at_ms = ?
        WHERE lore_id = ?
      `).run(ts, ts, row.lore_id);
      moved += 1;
    }
  }
  return moved;
}

export function listPrivateLore(runtimeDb, { scope = '', stage = '', limit = 40 } = {}) {
  if (!runtimeDb) return [];
  const sc = normalizeLoreScope(scope);
  const st = String(stage || '').trim();
  const lim = Math.min(200, Math.max(1, Number(limit) || 40));
  if (sc && st) {
    return runtimeDb.prepare('SELECT * FROM private_lore WHERE scope = ? AND stage = ? ORDER BY updated_at_ms DESC LIMIT ?').all(sc, st, lim);
  }
  if (sc) {
    return runtimeDb.prepare('SELECT * FROM private_lore WHERE scope = ? ORDER BY updated_at_ms DESC LIMIT ?').all(sc, lim);
  }
  if (st) {
    return runtimeDb.prepare('SELECT * FROM private_lore WHERE stage = ? ORDER BY updated_at_ms DESC LIMIT ?').all(st, lim);
  }
  return runtimeDb.prepare('SELECT * FROM private_lore ORDER BY updated_at_ms DESC LIMIT ?').all(lim);
}

/**
 * 构造单轮私人暗号注入块（严格 scope 隔离）：
 * 1. 对方主动提及 confirmed/dormant 暗号 -> 被动接住（dormant 永不丢失，只等你先提）；
 * 2. 否则仅对 confirmed 暗号检查：无苦水/负情绪一票否决 + 单条 >=7 天冷却 + 语境相关 -> 加密隐喻调用（严禁说破“还记得上次那个梗吗”）；
 * 3. `seed` 态永远禁止主动提及。
 */
export function buildPrivateLorePromptBlock(runtimeDb, {
  scope = '',
  latestText = '',
  recentHumanTexts = [],
  moodValence = 0,
  nowMs = Date.now(),
  markProactiveUsed = true,
} = {}) {
  if (!runtimeDb) return { text: '', mode: 'none', matchedIds: [], vetoedReason: '' };
  const sc = normalizeLoreScope(scope);
  if (!sc) return { text: '', mode: 'none', matchedIds: [], vetoedReason: '' };

  const ts = Number(nowMs) || Date.now();
  sweepDormantPrivateLore(runtimeDb, { scope: sc, nowMs: ts });

  const rows = runtimeDb.prepare(`
    SELECT * FROM private_lore
    WHERE scope = ? AND stage IN ('confirmed', 'dormant')
    ORDER BY last_human_mention_ms DESC, updated_at_ms DESC
    LIMIT 30
  `).all(sc);
  if (!rows.length) return { text: '', mode: 'none', matchedIds: [], vetoedReason: '' };

  const rawLatest = String(latestText || '').trim();
  const lowLatest = rawLatest.toLowerCase();

  // 1) 被动接梗：对方主动提起 confirmed 或 dormant 暗号 -> 立刻自然接住（绝不漏接旧典故）
  const passiveHits = rows.filter((r) => {
    const cueLow = String(r.cue_key || '').trim().toLowerCase();
    return cueLow.length >= 2 && lowLatest.includes(cueLow);
  }).slice(0, 2);

  if (passiveHits.length > 0) {
    const lines = [
      '【专属暗号（对方主动提起 · 自然会心接住）】',
      '对方提到了你们之间的老暗号，直接顺着默契接话，别像背档案一样科普来历：',
      ...passiveHits.map((r) => `- 「${r.cue_key}」：${r.origin_summary}${r.metaphor_hint ? `（暗喻方向：${r.metaphor_hint}）` : ''}`),
    ];
    return {
      text: lines.join('\n'),
      mode: 'passive',
      matchedIds: passiveHits.map((r) => r.lore_id),
      vetoedReason: '',
    };
  }

  // 2) 主动调用门禁：苦水/烦恼倾诉 或 负向情绪 一票否决
  const distress = isDistressOrSeriousVenting(rawLatest, recentHumanTexts);
  if (distress.blocked) {
    return { text: '', mode: 'none', matchedIds: [], vetoedReason: distress.reason };
  }
  if (Number.isFinite(Number(moodValence)) && Number(moodValence) < -0.35) {
    return { text: '', mode: 'none', matchedIds: [], vetoedReason: 'negative_mood_veto' };
  }

  // 仅从 confirmed 中筛选过 7 天冷却且与当前话头有自然语境关联的暗号（最多 1 条）
  const confirmed = rows.filter((r) => r.stage === 'confirmed');
  const candidate = confirmed.find((r) => {
    const lastPro = Number(r.last_proactive_ms) || 0;
    if (lastPro > 0 && (ts - lastPro) < LORE_PROACTIVE_COOLDOWN_MS) return false;
    return hasTopicalOverlap(rawLatest, `${r.cue_key} ${r.origin_summary} ${r.metaphor_hint}`);
  });

  if (!candidate) {
    return { text: '', mode: 'none', matchedIds: [], vetoedReason: '' };
  }

  if (markProactiveUsed) {
    runtimeDb.prepare(`
      UPDATE private_lore
      SET last_proactive_ms = ?, proactive_count = proactive_count + 1, updated_at_ms = ?
      WHERE lore_id = ?
    `).run(ts, ts, candidate.lore_id);
  }

  const lines = [
    '【专属暗号（加密隐喻调用 · 严禁说破）】',
    '仅在话头自然贴合时轻巧借用暗喻或会心一笑带过，严禁说“还记得我们上次那个梗吗”或翻旧账解释来历：',
    `- 「${candidate.cue_key}」：${candidate.metaphor_hint || candidate.origin_summary}`,
  ];
  return {
    text: lines.join('\n'),
    mode: 'proactive',
    matchedIds: [candidate.lore_id],
    vetoedReason: '',
  };
}
