/**
 * 按群说话风格（Expression Style）自主学习与控制台审核管理器 (src/group-style.js)
 *
 * 借鉴 astrbot_plugin_self_learning & MaiBot 风格学习设计：
 * 1. 从真实群聊上下文中提取「情境 → 群友表达风格」样本（自动过滤机器人自身、卡片/JSON 与系统噪声）。
 * 2. 提取出的新风格一律先进入待审队列（pending），必须经管理员在控制台「批准」后才按群注入（绝不污染主干人设）。
 * 3. 单群注入严格限长（默认 <= 220 字符），不同群各自长出不同“群友画风”。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const STYLE_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

export const GROUP_VIBES = Object.freeze(['quiet_work', 'casual', 'meme_chaos']);
export const CHIME_NICHES = Object.freeze(['lurk_low', 'dry_wit', 'active_chime']);

export const DEFAULT_GROUP_NICHE = Object.freeze({
  groupVibe: 'casual',
  chimeNiche: 'dry_wit',
});

const GROUP_NICHE_ENUMS = Object.freeze({
  groupVibe: GROUP_VIBES,
  chimeNiche: CHIME_NICHES,
});

const VIBE_THRESHOLD_DELTAS = Object.freeze({
  quiet_work: 0.08,
  casual: 0,
  meme_chaos: -0.04,
});

const NICHE_THRESHOLD_DELTAS = Object.freeze({
  lurk_low: 0.07,
  dry_wit: 0,
  active_chime: -0.04,
});

function toBeijingDateStr(ms = Date.now()) {
  const d = new Date((Number(ms) || Date.now()) + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeGroupNicheEntry(raw = {}, ts = Date.now()) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const groupVibe = GROUP_VIBES.includes(src.groupVibe) ? src.groupVibe : DEFAULT_GROUP_NICHE.groupVibe;
  const chimeNiche = CHIME_NICHES.includes(src.chimeNiche) ? src.chimeNiche : DEFAULT_GROUP_NICHE.chimeNiche;
  const pendingSrc = src.pending && typeof src.pending === 'object' && !Array.isArray(src.pending) ? src.pending : {};
  const pending = {};
  for (const slot of Object.keys(GROUP_NICHE_ENUMS)) {
    const p = pendingSrc[slot];
    if (p && typeof p === 'object' && (p.dir === 1 || p.dir === -1) && Array.isArray(p.days)) {
      const days = [...new Set(p.days.map((d) => String(d || '').trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(-5);
      if (days.length > 0) pending[slot] = { dir: p.dir, days };
    }
  }
  return {
    groupVibe,
    chimeNiche,
    pending,
    updatedAt: Number(src.updatedAt) || ts,
  };
}

export const DEFAULT_GROUP_STYLE_CONFIG = Object.freeze({
  enabled: true,
  autoLearn: false,
  maxInjectItems: 6,
  maxInjectChars: 220,
});

function cleanText(val, max = 120) {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normalizeGroupStyleScope(raw = '') {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{1,20}$/.test(s)) return `group:${s}`;
  const mw = /^wechat:group:(\d{1,20})$/i.exec(s);
  if (mw) return `wechat:group:${mw[1]}`;
  const m = /^(?:qq:)?group:(\d{1,20})$/i.exec(s);
  return m ? `group:${m[1]}` : '';
}

export function normalizeGroupStyleConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const clamp = (v, min, max, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
  };
  return {
    enabled: src.enabled !== false,
    autoLearn: src.autoLearn === true,
    maxInjectItems: clamp(src.maxInjectItems, 1, 12, DEFAULT_GROUP_STYLE_CONFIG.maxInjectItems),
    maxInjectChars: clamp(src.maxInjectChars, 80, 480, DEFAULT_GROUP_STYLE_CONFIG.maxInjectChars),
  };
}

export function filterHumanMessagesForStyle(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  const out = [];
  for (const m of list) {
    if (!m || m.isSelf || m.is_self) continue;
    const rawBody = String(m.plain ?? m.text ?? '');
    const stripped = rawBody
      .replace(/\[CQ:[^\]]+\]/g, ' ')
      .replace(/https?:\/\/\S+/gi, ' ')
      .trim();
    if (!stripped || /^[\[{]/.test(stripped) || /^(?:\[图片\]|\[表情\]|\[语音\]|\[视频\]|\[转发\])+$/.test(stripped)) {
      continue;
    }
    const text = cleanText(stripped, 120);
    if (text.length < 2) continue;
    const sender = cleanText(m.sender || m.nickname || '群友', 24) || '群友';
    out.push({ sender, text });
  }
  return out.slice(-40);
}

/**
 * 创建按群风格学习与审核管理器。
 */
export function createGroupStyleManager({
  stateDir = '',
  getConfig = () => DEFAULT_GROUP_STYLE_CONFIG,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const storePath = stateDir ? path.join(stateDir, 'group-styles.json') : '';
  let items = [];
  let groupNiches = {};
  const autoMsgCounts = new Map();
  const autoLearnCooldowns = new Map();
  const autoLearnRunning = new Set();

  function save() {
    if (!storePath) return;
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      const tmp = `${storePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ items, groupNiches }, null, 2), 'utf8');
      fs.renameSync(tmp, storePath);
    } catch {}
  }

  function load() {
    if (!storePath) return;
    try {
      if (!fs.existsSync(storePath)) return;
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      const rawList = Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed) ? parsed : []);
      const validStatuses = new Set(Object.values(STYLE_STATUS));
      items = rawList
        .filter((it) => it && typeof it === 'object')
        .map((it) => ({
          id: String(it.id || `gs_${crypto.randomBytes(5).toString('hex')}`),
          scope: normalizeGroupStyleScope(it.scope) || String(it.scope || '').trim(),
          situation: cleanText(it.situation, 48),
          expression: cleanText(it.expression, 90),
          sample: cleanText(it.sample, 80),
          status: validStatuses.has(it.status) ? it.status : STYLE_STATUS.PENDING,
          source: cleanText(it.source || 'auto', 20),
          createdAt: Number(it.createdAt) || now(),
          updatedAt: Number(it.updatedAt) || now(),
        }))
        .filter((it) => it.scope && it.situation && it.expression)
        .slice(0, 300);
      const rawNiches = parsed?.groupNiches && typeof parsed.groupNiches === 'object' && !Array.isArray(parsed.groupNiches)
        ? parsed.groupNiches
        : {};
      groupNiches = {};
      for (const [k, v] of Object.entries(rawNiches)) {
        const sc = normalizeGroupStyleScope(k);
        if (sc) groupNiches[sc] = normalizeGroupNicheEntry(v, now());
      }
    } catch {}
  }

  load();

  function dedupeKey(scope, situation, expression) {
    return `${scope}::${situation.toLowerCase()}::${expression.toLowerCase()}`;
  }

  function insertEntry({ scope, situation, expression, sample = '', status = STYLE_STATUS.PENDING, source = 'auto' }) {
    const normScope = normalizeGroupStyleScope(scope);
    const sit = cleanText(situation, 48);
    const exp = cleanText(expression, 90);
    if (!normScope || !sit || !exp) return null;
    const key = dedupeKey(normScope, sit, exp);
    if (items.some((it) => dedupeKey(it.scope, it.situation, it.expression) === key)) {
      return null;
    }
    const ts = now();
    const entry = {
      id: `gs_${ts.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      scope: normScope,
      situation: sit,
      expression: exp,
      sample: cleanText(sample, 80),
      status: Object.values(STYLE_STATUS).includes(status) ? status : STYLE_STATUS.PENDING,
      source: cleanText(source, 20) || 'auto',
      createdAt: ts,
      updatedAt: ts,
    };
    items.unshift(entry);
    if (items.length > 300) items = items.slice(0, 300);
    return entry;
  }

  function addManual({ scope = '', situation = '', expression = '', sample = '', autoApprove = false } = {}) {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) return { ok: false, error: '请选择有效的 QQ 群作用域 (group:群号)' };
    const sit = cleanText(situation, 48);
    const exp = cleanText(expression, 90);
    if (!sit || !exp) return { ok: false, error: '触发情境与表达风格均不能为空' };
    const entry = insertEntry({
      scope: normScope,
      situation: sit,
      expression: exp,
      sample,
      status: autoApprove ? STYLE_STATUS.APPROVED : STYLE_STATUS.PENDING,
      source: 'manual',
    });
    if (!entry) return { ok: false, error: '该群已存在相同风格条目' };
    save();
    return { ok: true, item: entry };
  }

  async function learnFromMessages({ scope = '', messages = [], chatJsonFn = null, roleName = '哈基米' } = {}) {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) {
      return { ok: false, error: '请选择有效的 QQ 群作用域 (group:群号)', added: [] };
    }
    const humanMsgs = filterHumanMessagesForStyle(messages);
    if (humanMsgs.length < 3) {
      return { ok: false, error: '有效群友发言不足 3 条，暂无法提炼群画风', added: [] };
    }
    if (typeof chatJsonFn !== 'function') {
      return { ok: false, error: '未配置语义辅助模型，无法自动分析群聊风格', added: [] };
    }

    const transcript = humanMsgs.map((m) => `${m.sender}: ${m.text}`).join('\n');
    const sys = [
      '你是语言风格分析助手。请从下方真实 QQ 群友聊天记录里提炼 2~4 条最具代表性的「说话氛围 / 接话分寸」（不要照抄人名、隐私、链接、或任何机器人客服腔）。',
      `这些条目将先进入待审列表，审核通过后帮助「${roleName}」听懂群内语境与笑点（遵守角色距离原则：只懂规矩和分寸，不机械照搬群友标点或句长变成变色龙）。`,
      '每条包含：situation（什么情境，<=16字）、expression（本群常用的接话分寸/语境习惯，<=42字）、sample（简短原话参考，<=30字）。',
      '严格返回 JSON：{"styles":[{"situation":"...","expression":"...","sample":"..."}]}',
    ].join('\n');
    const usr = `群作用域：${normScope}\n近期真实群聊：\n${transcript}`;

    const parsed = await chatJsonFn({ systemPrompt: sys, userPrompt: usr, timeoutMs: 25000 }).catch(() => null);
    const rawStyles = Array.isArray(parsed?.styles) ? parsed.styles : [];
    const added = [];
    for (const s of rawStyles.slice(0, 6)) {
      if (!s || typeof s !== 'object') continue;
      const entry = insertEntry({
        scope: normScope,
        situation: s.situation,
        expression: s.expression,
        sample: s.sample || '',
        status: STYLE_STATUS.PENDING,
        source: 'llm',
      });
      if (entry) added.push(entry);
    }
    if (added.length > 0) {
      save();
      log(`[group-style] 从 ${normScope} 学习提取 ${added.length} 条待审群画风`);
    }
    return {
      ok: true,
      scope: normScope,
      sampledCount: humanMsgs.length,
      added,
    };
  }

  function setStatus(id, nextStatus) {
    const cleanId = String(id || '').trim();
    if (!Object.values(STYLE_STATUS).includes(nextStatus)) {
      return { ok: false, error: '无效的审核状态' };
    }
    const hit = items.find((it) => it.id === cleanId);
    if (!hit) return { ok: false, error: '未找到指定风格条目' };
    hit.status = nextStatus;
    hit.updatedAt = now();
    save();
    return { ok: true, item: { ...hit } };
  }

  function remove(id) {
    const cleanId = String(id || '').trim();
    const before = items.length;
    items = items.filter((it) => it.id !== cleanId);
    if (items.length === before) return { ok: false, error: '未找到指定风格条目' };
    save();
    return { ok: true };
  }

  function list({ scope = '', status = '' } = {}) {
    const normScope = scope ? normalizeGroupStyleScope(scope) : '';
    const cleanStatus = String(status || '').trim();
    return items
      .filter((it) => (!normScope || it.scope === normScope) && (!cleanStatus || it.status === cleanStatus))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((it) => ({ ...it }));
  }

  function getStats() {
    const stats = { total: items.length, pending: 0, approved: 0, rejected: 0, byScope: {} };
    for (const it of items) {
      if (it.status === STYLE_STATUS.APPROVED) stats.approved += 1;
      else if (it.status === STYLE_STATUS.REJECTED) stats.rejected += 1;
      else stats.pending += 1;
      if (!stats.byScope[it.scope]) stats.byScope[it.scope] = { pending: 0, approved: 0, rejected: 0 };
      stats.byScope[it.scope][it.status] = (stats.byScope[it.scope][it.status] || 0) + 1;
    }
    return stats;
  }

  function getGroupNiche(scope = '') {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) return { ...DEFAULT_GROUP_NICHE, pending: {}, updatedAt: 0 };
    const hit = groupNiches[normScope];
    return hit ? { ...hit, pending: { ...hit.pending } } : { ...DEFAULT_GROUP_NICHE, pending: {}, updatedAt: 0 };
  }

  function setGroupNiche(scope = '', patch = {}) {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) return { ok: false, error: '无效群作用域' };
    const cur = normalizeGroupNicheEntry(groupNiches[normScope], now());
    if (GROUP_VIBES.includes(patch.groupVibe)) {
      cur.groupVibe = patch.groupVibe;
      delete cur.pending.groupVibe;
    }
    if (CHIME_NICHES.includes(patch.chimeNiche)) {
      cur.chimeNiche = patch.chimeNiche;
      delete cur.pending.chimeNiche;
    }
    cur.updatedAt = now();
    groupNiches[normScope] = cur;
    save();
    return { ok: true, scope: normScope, niche: getGroupNiche(normScope) };
  }

  /**
   * 跨 >=2 个不同北京时间自然日同向证据才推动群生态位挪动 1 档。
   */
  function recordGroupNicheEvidence(scope = '', signals = {}, nowMs = now()) {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) return { ok: false, changed: false, promotedSlots: [] };
    const ts = Number(nowMs) || now();
    const today = toBeijingDateStr(ts);
    const cur = normalizeGroupNicheEntry(groupNiches[normScope], ts);
    const promotedSlots = [];
    let changed = false;

    for (const [slot, values] of Object.entries(GROUP_NICHE_ENUMS)) {
      const target = signals?.[slot];
      if (!values.includes(target)) continue;
      const curIdx = values.indexOf(cur[slot]);
      const targetIdx = values.indexOf(target);
      if (curIdx === targetIdx) {
        if (cur.pending[slot]) {
          delete cur.pending[slot];
          changed = true;
        }
        continue;
      }
      const dir = targetIdx > curIdx ? 1 : -1;
      const prev = cur.pending[slot];
      const days = (prev && prev.dir === dir)
        ? [...new Set([...prev.days, today])].slice(-5)
        : [today];
      if (days.length >= 2) {
        cur[slot] = values[curIdx + dir];
        delete cur.pending[slot];
        promotedSlots.push(slot);
        changed = true;
      } else {
        cur.pending[slot] = { dir, days };
        changed = true;
      }
    }

    if (changed) {
      cur.updatedAt = ts;
      groupNiches[normScope] = cur;
      save();
    }
    return { ok: true, scope: normScope, changed, promotedSlots, niche: getGroupNiche(normScope) };
  }

  function getSilenceThresholdDelta(scope = '') {
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope || !groupNiches[normScope]) return 0;
    const n = groupNiches[normScope];
    const delta = (VIBE_THRESHOLD_DELTAS[n.groupVibe] || 0) + (NICHE_THRESHOLD_DELTAS[n.chimeNiche] || 0);
    return Math.max(-0.08, Math.min(0.15, Number(delta.toFixed(2))));
  }

  function buildNichePromptLine(normScope) {
    const n = groupNiches[normScope];
    if (!n) return '';
    if (n.groupVibe === DEFAULT_GROUP_NICHE.groupVibe && n.chimeNiche === DEFAULT_GROUP_NICHE.chimeNiche) return '';
    const vibeLabel = n.groupVibe === 'quiet_work'
      ? '安静/正事群（克制少水话）'
      : (n.groupVibe === 'meme_chaos' ? '高玩梗热闹群（懂梗接茬自然）' : '日常熟人闲聊群');
    const nicheLabel = n.chimeNiche === 'lurk_low'
      ? '低频潜水，非点名不抢话'
      : (n.chimeNiche === 'active_chime' ? '可积极参与话题接茬' : '适度冷吐槽接话');
    return `【本群生态位（遵守角色距离：仅调插话分寸，保持本人设底色不模仿群友标点句长）】${vibeLabel} · ${nicheLabel}`;
  }

  function buildPromptInjection(scope = '', { maxItems, maxChars } = {}) {
    const cfg = normalizeGroupStyleConfig(getConfig());
    if (!cfg.enabled) return '';
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope) return '';
    const limItems = Math.min(12, Math.max(1, Number(maxItems ?? cfg.maxInjectItems) || 6));
    const limChars = Math.min(480, Math.max(80, Number(maxChars ?? cfg.maxInjectChars) || 220));
    const approved = list({ scope: normScope, status: STYLE_STATUS.APPROVED }).slice(0, limItems);
    const nicheLine = buildNichePromptLine(normScope);

    const blocks = [];
    if (nicheLine) blocks.push(nicheLine);
    if (approved.length > 0) {
      const lines = ['【本群语境参考 —— 保持本人设底色，懂分寸不机械照搬】'];
      for (const it of approved) {
        const candidate = `- ${it.situation} → ${it.expression}`;
        const nextBody = `${lines.join('\n')}\n${candidate}`;
        if (nextBody.length > limChars) break;
        lines.push(candidate);
      }
      if (lines.length > 1) blocks.push(lines.join('\n'));
    }
    return blocks.join('\n');
  }

  function maybeAutoLearnFromIncoming({
    scope = '',
    messages = [],
    chatJsonFn = null,
    roleName = '哈基米',
    worldEndEnabled = true,
    minHumanMessages = 20,
    cooldownMs = 30 * 60_000,
  } = {}) {
    if (worldEndEnabled !== true) return false;
    const cfg = normalizeGroupStyleConfig(getConfig());
    if (!cfg.enabled || !cfg.autoLearn) return false;
    const normScope = normalizeGroupStyleScope(scope);
    if (!normScope || typeof chatJsonFn !== 'function') return false;
    const nextCount = (autoMsgCounts.get(normScope) || 0) + 1;
    autoMsgCounts.set(normScope, nextCount);
    const threshold = Math.max(3, Math.round(Number(minHumanMessages) || 20));
    if (nextCount < threshold) return false;
    const ts = now();
    const lastAt = autoLearnCooldowns.get(normScope) || 0;
    if (ts - lastAt < cooldownMs || autoLearnRunning.has(normScope)) return false;

    autoMsgCounts.set(normScope, 0);
    autoLearnCooldowns.set(normScope, ts);
    autoLearnRunning.add(normScope);
    Promise.resolve()
      .then(() => learnFromMessages({ scope: normScope, messages, chatJsonFn, roleName }))
      .catch(() => {})
      .finally(() => { autoLearnRunning.delete(normScope); });
    return true;
  }

  return {
    addManual,
    learnFromMessages,
    maybeAutoLearnFromIncoming,
    setStatus,
    remove,
    list,
    getStats,
    getGroupNiche,
    setGroupNiche,
    recordGroupNicheEvidence,
    getSilenceThresholdDelta,
    buildPromptInjection,
  };
}
