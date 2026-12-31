/**
 * 「世界的尽头 v2.0」双通道三阶证据漏斗、双人因果蒸馏器与 profiles_l3 单向投影 (src/world-end/funnel-and-distiller.js)
 *
 * 吸收并反驳升维后的核心机制：
 * 1. 双人因果交互切片 (Dyadic Episode Slices) + 防反馈防火墙：同时输入主人与伴侣台词及间隔Δt，真正从因果链学出安抚配方与潜台词；
 * 2. 双通道采集：显式边界/雷区宣言直通 Tier 2 待确认快车道；隐式推断严守生物日封顶 (+1.0/-1.2) + 跨 3 生物日/3 会话 Beta-LCB20 漏斗；
 * 3. 分维度差异化半衰期：硬雷区与核心安全感锚点零时间衰减（永不因久不踩雷而遗忘）；
 * 4. 四重确定性门禁：宪法净化器 + 巴纳姆/临床标签黑名单 + 真实人话原文 2-gram 锚定 + 同维 2-gram Jaccard 查重与 90 天墓碑防复活；
 * 5. 单向投影同步 shadow.sqlite/profiles_l3，彻底消灭两张皮主人画像。
 */
import crypto from 'node:crypto';
import {
  cleanStr,
  computeBioDayKey,
  DIMENSION_META,
  extractCharBigrams,
  jaccardSimilarity,
  normalizeDimension,
  resolveScopeForTrait,
  resolveTierGate,
  resolveVerifiedHalfLifeDays,
  TRAIT_STATES,
} from './schema.js';
import { writeProfileToDiskAndShadow } from '../memory-v3/store-markdown.js';

const SENSITIVE_REDACT_RE = /(?:sk-[a-zA-Z0-9_-]{12,}|验证码[:：\s]*\d{4,8}|密码[:：\s]*\S{4,}|(?:\+?86[-\s]?)?1[3-9]\d{9}|\b\d{17}[\dXx]\b)/i;

// 宪法净化器：从物理层拦截任何可能与聊天策略「发言与标点规则」冲突的输出格式指令
export const CONSTITUTION_FORBID_RE = /(?:(?:少用|不用|禁用|多用|不要用|去掉|保留)(?:标点|句号|逗号|顿号|问号|感叹号|省略号|波浪号|表情|emoji)|(?:用空格断句|空格代替逗号|句尾留白|每句不超过\d+字|控制字数在|模仿(?:主人|对方|Ta)?(?:打字|标点|句长)|多发短句|分段回复|均长约?\d+(?:\.\d+)?字))/gi;

// 巴纳姆空话与临床病理标签黑名单
const BARNUM_CLINICAL_RE = /(?:焦虑型依恋|回避型依恋|恐惧型依恋|紊乱型依恋|防御机制|心理创伤|童年阴影|边缘型人格|人格障碍|抑郁症|双相情感|内心细腻敏感且重视真诚|渴望被理解和认可|外表坚强内心柔软)/i;

// 显式边界/安全感宣言 0-Token 检测器（快车道）
const EXPLICIT_BOUNDARY_RE = /(?:(?:别|不要|千万别|以后别|最讨厌你?)(?:拿我和|跟我讲大道理|敷衍|冷暴力|已读不回|不回我|说这种话|提.{1,8}|那样说)|(?:我最(?:讨厌|怕|受不了|在意|喜欢你))|(?:每次.{1,16}(?:我就会很安心|就会好很多|最管用))|(?:出门前|睡前|忙之前).{0,10}(?:跟我说一声|报备一下))/;

const PRIOR_A0 = 0.6;
const PRIOR_B0 = 1.2;
const BIO_DAY_POS_CAP = 1.0;
const BIO_DAY_NEG_CAP = 1.2;
const HYPOTHESIS_HALF_LIFE_DAYS = 21;
const TOMBSTONE_COOLDOWN_MS = 90 * 86_400_000;
const SESSION_GAP_MS = 45 * 60_000;

export function sanitizeConstitutionText(raw = '') {
  return cleanStr(String(raw ?? '').replace(CONSTITUTION_FORBID_RE, '').replace(/\s{2,}/g, ' '), 240);
}

// 切分引号内原话与引号外叙述段（原话引号内一律保留原样，绝不篡改主人原话）
const QUOTED_SEGMENT_SPLIT_RE = /(“[^”]{1,80}”|"[^"\n]{1,80}"|「[^」]{1,80}」|『[^』]{1,80}』|‘[^’]{1,80}’)/g;
const UNQUOTED_FIRST_PERSON_RE = /(?<![自忘无真本超小大物敌你])(?:我们俩|咱们俩|我们|咱们|我自己|我本人|我的|我|俺|咱|本人)(?!方)/;

function rewriteUnquotedThirdPerson(seg, mode) {
  let s = seg;
  s = s.replace(/我们俩|咱们俩/g, '双方');
  s = s.replace(/我们|咱们/g, '双方');
  s = s.replace(/(?<![自忘无真本超小大物敌你])(?:我自己|我本人)/g, '主人自己');
  if (mode === 'playbook') {
    // 行动建议字段（宜/忌）：先剥离“我要/我应该/我不能”等角色第一人称前缀为无主语动宾体，适配任意角色卡切换
    s = s.replace(
      /(?<![自忘无真本超小大物敌你])我(?:应该|应当|需要|需|要|可以|可|最好|应|得)(?=(?:先|多|少|轻|柔|直|给|哄|抱|接|安|听|陪|问|说|表|顺|避|别|不|把|用|让|陪|留|放))/g,
      '',
    );
    s = s.replace(/(?<![自忘无真本超小大物敌你])我(?:不要|不能|不可|切忌|别|勿|忌)/g, '切忌');
    s = s.replace(/(?<![自忘无真本超小大物敌你])我没生气/g, '没生气');
  }
  s = s.replace(/(?<![自忘无真本超小大物敌你])我的/g, '主人的');
  s = s.replace(/(?<![自忘无真本超小大物敌你])(?:我|俺|咱|本人)(?!方)/g, '主人');
  return s;
}

/**
 * 确定性第三人称视角守卫：
 * - 严禁蒸馏档案与安抚配方以第一人称（「我/我的/我们/本人」）落库，避免与角色卡自称串台或让机器人身份错位；
 * - 完整保留引号内的主人原话（如 `说“我不是”时`）以及固定合成词（如 `自我消化`、`忘我`、`真我`）。
 * - mode='observer'（默认）：客观第三人称观察体（主语统一为「主人」）；
 * - mode='playbook'：安抚/忌讳配方体（无主语动宾建议体，兼容任意角色卡）。
 */
export function enforceThirdPersonPerspective(raw = '', { mode = 'observer' } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const parts = text.split(QUOTED_SEGMENT_SPLIT_RE);
  const out = parts.map((seg, idx) => (idx % 2 === 1 ? seg : rewriteUnquotedThirdPerson(seg, mode))).join('');
  return cleanStr(out.replace(/\s{2,}/g, ' '), 240);
}

/**
 * 检测引号外是否残留裸露第一人称（供单测与门禁自检）。
 */
export function hasUnquotedFirstPerson(raw = '') {
  const parts = String(raw ?? '').split(QUOTED_SEGMENT_SPLIT_RE);
  for (let i = 0; i < parts.length; i += 2) {
    if (UNQUOTED_FIRST_PERSON_RE.test(parts[i])) return true;
  }
  return false;
}

export function hasBarnumOrClinicalNoise(raw = '') {
  return BARNUM_CLINICAL_RE.test(String(raw ?? ''));
}

export function isExplicitBoundaryDeclaration(text = '') {
  return EXPLICIT_BOUNDARY_RE.test(String(text ?? '').trim());
}

/**
 * 闭式 Beta 20% 保守置信下界 (LCB_20) 与反证比 (r_contra)
 */
export function computeBetaStats(alphaPos = 0, betaNeg = 0) {
  const a = Math.max(0, Number(alphaPos) || 0);
  const b = Math.max(0, Number(betaNeg) || 0);
  const ap = PRIOR_A0 + a;
  const bp = PRIOR_B0 + b;
  const mean = ap / (ap + bp);
  const variance = (ap * bp) / (((ap + bp) ** 2) * (ap + bp + 1));
  const std = Math.sqrt(Math.max(0, variance));
  const lcb20 = Math.max(0, mean - 0.8416 * std);
  const rContra = b / (a + b + 1e-6);
  return {
    mean: Math.round(mean * 1000) / 1000,
    std: Math.round(std * 1000) / 1000,
    lcb20: Math.round(lcb20 * 1000) / 1000,
    rContra: Math.round(rContra * 1000) / 1000,
  };
}

function normalizeTraitKey(rawKey, dimension, title) {
  const dim = normalizeDimension(dimension);
  const prefix = DIMENSION_META[dim]?.prefix || 'dr';
  const cleaned = String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (/^(?:ep|sb|dr|ab|bm)\.[a-z0-9_]+\.[a-z0-9_]+$/.test(cleaned)) {
    return cleaned.slice(0, 48);
  }
  const slug = crypto.createHash('sha1').update(`${dim}:${title || cleaned}`).digest('hex').slice(0, 10);
  return `${prefix}.general.t_${slug}`;
}

function verifyQuoteAgainstHumanLines(quote, humanTexts = []) {
  const q = cleanStr(quote, 100);
  if (!q || q.length < 2) return false;
  const normQ = q.toLowerCase().replace(/[\s，,。.！!？?、；;：:~～"'“”‘’]+/g, '');
  if (normQ.length < 2) return false;
  const qGrams = extractCharBigrams(normQ);
  for (const h of humanTexts) {
    const normH = String(h || '').toLowerCase().replace(/[\s，,。.！!？?、；;：:~～"'“”‘’]+/g, '');
    if (!normH) continue;
    if (normH.includes(normQ)) return true;
    if (qGrams.length >= 2) {
      const hSet = new Set(extractCharBigrams(normH));
      let hit = 0;
      for (const g of qGrams) if (hSet.has(g)) hit += 1;
      if (hit / qGrams.length >= 0.55) return true;
    }
  }
  return false;
}

/**
 * 将历史或增量对话（含主人与伴侣双方！）切分为「双人因果交互切片 (Dyadic Episodes)」。
 * 伴侣发言严格打上防反馈防火墙标签，仅作为主人情绪/试探反应的因果背景，严禁当作主人性格提炼。
 */
export function buildDyadicEpisodes(rows = [], { maxEpisodes = 6, maxChars = 2400 } = {}) {
  const sorted = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && cleanStr(r.text ?? r.plain ?? '', 200))
    .slice()
    .sort((a, b) => (Number(a.ts_ms ?? a.ts ?? a.time) || 0) - (Number(b.ts_ms ?? b.ts ?? b.time) || 0));
  if (!sorted.length) return [];

  const sessions = [];
  let cur = null;
  for (const r of sorted) {
    const ts = Number(r.ts_ms ?? r.ts ?? r.time) || 0;
    const isSelf = Number(r.is_self) === 1 || r.isSelf === true;
    const txt = cleanStr(r.text ?? r.plain ?? '', 150);
    if (!txt || txt.startsWith('/')) continue;
    if (!cur || (ts - cur.lastTs) > SESSION_GAP_MS) {
      cur = { startTs: ts, lastTs: ts, lines: [], ownerLines: [], snr: 0, maxId: Number(r.id) || 0 };
      sessions.push(cur);
    }
    const gapSec = cur.lines.length ? Math.max(0, Math.round((ts - cur.lastTs) / 1000)) : 0;
    cur.lastTs = ts;
    cur.maxId = Math.max(cur.maxId, Number(r.id) || 0);
    const bjD = new Date(ts + 8 * 3_600_000);
    const hhmm = `${String(bjD.getUTCHours()).padStart(2, '0')}:${String(bjD.getUTCMinutes()).padStart(2, '0')}`;
    const gapTag = gapSec >= 120 ? ` +${Math.round(gapSec / 60)}m` : (gapSec >= 20 ? ` +${gapSec}s` : '');

    if (isSelf) {
      cur.lines.push(`[${hhmm}${gapTag}] [伴侣回应-仅作因果参考]: ${txt.slice(0, 90)}`);
    } else {
      cur.lines.push(`[${hhmm}${gapTag}] 主人: ${txt}`);
      cur.ownerLines.push({ text: txt, ts, id: Number(r.id) || 0 });
      // 高信噪比打分：显式边界/情绪词/反问/长段/深夜均加权
      if (isExplicitBoundaryDeclaration(txt)) cur.snr += 6;
      if (/(?:好累|委屈|难过|烦|抱抱|喜欢|老婆|生气|吃醋|担心|想你|唉|算了|随便|以前|那你不|是吗)/.test(txt)) cur.snr += 2.5;
      if (txt.length >= 22) cur.snr += 1.5;
      if (bjD.getUTCHours() >= 0 && bjD.getUTCHours() <= 5) cur.snr += 0.8;
    }
  }

  const valid = sessions.filter((s) => s.ownerLines.length >= 1);
  if (!valid.length) return [];

  // 优先挑高信噪比会话，保持时间正序拼接，严格控字数保轻量副模型 <= 25s 返回
  const ranked = valid.slice().sort((a, b) => (b.snr - a.snr) || (b.ownerLines.length - a.ownerLines.length));
  const chosen = ranked.slice(0, maxEpisodes).sort((a, b) => a.startTs - b.startTs);

  const episodes = [];
  let usedChars = 0;
  for (const s of chosen) {
    const trimmedLines = s.lines.slice(-18);
    const block = trimmedLines.join('\n');
    if (usedChars + block.length > maxChars && episodes.length >= 1) break;
    usedChars += block.length;
    episodes.push({
      sessionId: `sess_${s.startTs.toString(36)}`,
      startTs: s.startTs,
      lastTs: s.lastTs,
      maxId: s.maxId,
      ownerTexts: s.ownerLines.map((x) => x.text),
      textBlock: block,
    });
  }
  return episodes;
}

export function createFunnelAndDistiller({
  runtimeDb,
  getShadowDb = () => null,
  getMemoryRoot = () => '',
  getOwnerUin = () => '',
  getCircadianStatus = () => null,
  getActiveRoleName = () => '',
  getAutonomyWeakSignals = () => [],
  getWordGraphPairs = () => [],
  getPrivateSlangTerms = () => [],
  chatJsonFn = null,
  onSlowCoreChanged = () => {},
  pushAuditLog = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {

  function getWatermark(pipelineName = 'owner_world_end') {
    let row = runtimeDb.prepare('SELECT * FROM world_end_watermarks WHERE pipeline_name = ?').get(pipelineName);
    if (!row) {
      runtimeDb.prepare(`
        INSERT OR IGNORE INTO world_end_watermarks (pipeline_name, last_raw_msg_id, last_distilled_ts_ms, slow_core_version)
        VALUES (?, 0, 0, 0)
      `).run(pipelineName);
      row = runtimeDb.prepare('SELECT * FROM world_end_watermarks WHERE pipeline_name = ?').get(pipelineName);
    }
    return row;
  }

  function updateWatermark(pipelineName, patch = {}) {
    const cur = getWatermark(pipelineName);
    runtimeDb.prepare(`
      UPDATE world_end_watermarks
      SET last_raw_msg_id = ?, last_distilled_ts_ms = ?, slow_core_version = ?,
          slow_core_hash = ?, slow_core_text = ?, consecutive_failures = ?,
          next_retry_at_ms = ?, last_bio_day_ran = ?, meta_json = ?
      WHERE pipeline_name = ?
    `).run(
      patch.last_raw_msg_id ?? cur.last_raw_msg_id,
      patch.last_distilled_ts_ms ?? cur.last_distilled_ts_ms,
      patch.slow_core_version ?? cur.slow_core_version,
      patch.slow_core_hash ?? cur.slow_core_hash,
      patch.slow_core_text ?? cur.slow_core_text,
      patch.consecutive_failures ?? cur.consecutive_failures,
      patch.next_retry_at_ms ?? cur.next_retry_at_ms,
      patch.last_bio_day_ran ?? cur.last_bio_day_ran,
      patch.meta_json ?? cur.meta_json,
      pipelineName,
    );
  }

  /**
   * 对单条特质做惰性差异化半衰期衰减（硬雷区与核心安全感锚点永不时间衰减！）
   */
  function applyLazyDecayToTrait(trait, nowMs = now()) {
    if (!trait || trait.state === TRAIT_STATES.TOMBSTONED || trait.state === TRAIT_STATES.SUPERSEDED || trait.state === TRAIT_STATES.DECAYED) {
      return trait;
    }
    const lastTs = Number(trait.last_evidence_ts_ms) || Number(trait.updated_at_ms) || nowMs;
    const dtDays = Math.max(0, (nowMs - lastTs) / 86_400_000);
    if (dtDays < 0.05) return trait;

    const isVerifiedLike = trait.state === TRAIT_STATES.VERIFIED || trait.state === TRAIT_STATES.REVIEW_REQUIRED || trait.state === TRAIT_STATES.PENDING_OWNER_APPROVAL;
    const halfLife = isVerifiedLike
      ? resolveVerifiedHalfLifeDays(trait.dimension, trait.sub_type)
      : HYPOTHESIS_HALF_LIFE_DAYS;

    if (!Number.isFinite(halfLife) || halfLife <= 0) {
      return trait; // 零时间衰减（硬雷区 & 核心安全感锚点）
    }

    const factor = Math.pow(0.5, dtDays / halfLife);
    const nextAlpha = Math.round(Number(trait.alpha_pos || 0) * factor * 1000) / 1000;
    const nextBeta = Math.round(Number(trait.beta_neg || 0) * factor * 1000) / 1000;
    let nextState = trait.state;

    if ((trait.state === TRAIT_STATES.OBSERVATION || trait.state === TRAIT_STATES.HYPOTHESIS) && nextAlpha < 0.20) {
      nextState = TRAIT_STATES.DECAYED;
    } else if (trait.state === TRAIT_STATES.VERIFIED && nextAlpha < 0.85) {
      nextState = TRAIT_STATES.DECAYED;
    } else if (trait.state === TRAIT_STATES.REVIEW_REQUIRED && nextAlpha < 0.50) {
      nextState = TRAIT_STATES.DECAYED;
    }

    if (nextAlpha !== trait.alpha_pos || nextBeta !== trait.beta_neg || nextState !== trait.state) {
      runtimeDb.prepare(`
        UPDATE world_end_traits
        SET alpha_pos = ?, beta_neg = ?, state = ?, last_evidence_ts_ms = ?, updated_at_ms = ?
        WHERE trait_id = ?
      `).run(nextAlpha, nextBeta, nextState, nowMs, nowMs, trait.trait_id);
      return { ...trait, alpha_pos: nextAlpha, beta_neg: nextBeta, state: nextState, last_evidence_ts_ms: nowMs };
    }
    return trait;
  }

  function isBlockedByTombstone(traitKey, dimension, summaryText, nowMs = now(), { bioDayKey = '' } = {}) {
    const rows = runtimeDb.prepare('SELECT * FROM world_end_tombstones WHERE dimension = ? OR trait_key = ?').all(dimension, traitKey);
    const candGrams = extractCharBigrams(summaryText);
    for (const tb of rows) {
      let tbGrams = [];
      try { tbGrams = JSON.parse(tb.semantic_ngrams_json || '[]'); } catch {}
      const matched = tb.trait_key === traitKey || jaccardSimilarity(candGrams, tbGrams) >= 0.55;
      if (!matched) continue;
      if (nowMs < Number(tb.cooldown_until_ms || 0)) {
        return { blocked: true, tombstone: tb, reason: 'in_90d_cooldown' };
      }
      // 超过 90 天冷却期：静默累计复现生物日，满 >= 5 天才投递一次显式解封询问（绝不静默复活）
      const nextDays = (Number(tb.post_cooldown_bio_days) || 0) + (bioDayKey ? 1 : 0);
      runtimeDb.prepare('UPDATE world_end_tombstones SET post_cooldown_bio_days = ? WHERE tombstone_id = ?')
        .run(nextDays, tb.tombstone_id);
      return {
        blocked: true,
        tombstone: { ...tb, post_cooldown_bio_days: nextDays },
        canPromptResurrect: nextDays >= 5 && Number(tb.resurrection_prompted) === 0,
        reason: 'post_cooldown_guarded',
      };
    }
    return { blocked: false };
  }

  /**
   * 写入一条证据并推进 Beta-LCB20 状态机（严格实施生物日封顶 + 双通道晋升门禁）
   */
  function applyEvidence({
    traitId,
    source = 'llm_distill',
    polarity = 1,
    rawWeight = 1.0,
    bioDayKey = '',
    sessionId = '',
    quote = '',
    nowMs = now(),
  }) {
    let trait = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId);
    if (!trait) return null;
    trait = applyLazyDecayToTrait(trait, nowMs);
    if (trait.state === TRAIT_STATES.TOMBSTONED || trait.state === TRAIT_STATES.SUPERSEDED) return trait;

    const circ = getCircadianStatus?.(nowMs) || null;
    const effBioDay = bioDayKey || computeBioDayKey(nowMs, circ);
    const effSession = sessionId || `s_${Math.floor(nowMs / SESSION_GAP_MS)}`;
    const pol = polarity < 0 ? -1 : 1;

    // 防自证回音室：autonomy_signal(夜思) 单次权重封顶 0.35 且不计独立生物日与 LLM 支持
    let cappedRaw = Math.max(0.05, Math.min(1.2, Number(rawWeight) || 0.8));
    if (source === 'autonomy_signal') cappedRaw = Math.min(0.35, cappedRaw);

    // 生物日爆发封顶（同一生物日内单槽正证据 <= 1.0，负证据 <= 1.2）
    const dayUsed = Number(runtimeDb.prepare(`
      SELECT COALESCE(SUM(effective_weight), 0) AS s
      FROM world_end_evidence
      WHERE trait_id = ? AND bio_day_key = ? AND polarity = ?
    `).get(traitId, effBioDay, pol)?.s) || 0;
    const dayCap = pol > 0 ? BIO_DAY_POS_CAP : BIO_DAY_NEG_CAP;
    const effWeight = Math.max(0, Math.min(cappedRaw, dayCap - dayUsed));

    if (effWeight > 0.001) {
      runtimeDb.prepare(`
        INSERT INTO world_end_evidence (trait_id, source, polarity, raw_weight, effective_weight, bio_day_key, session_id, quote, created_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(traitId, source, pol, cappedRaw, Math.round(effWeight * 1000) / 1000, effBioDay, effSession, cleanStr(quote, 100), nowMs);
    }

    const nextAlpha = Math.round(((Number(trait.alpha_pos) || 0) + (pol > 0 ? effWeight : 0)) * 1000) / 1000;
    const nextBeta = Math.round(((Number(trait.beta_neg) || 0) + (pol < 0 ? effWeight : 0)) * 1000) / 1000;

    // 统计真实去重独立生物日 / 独立会话 / 副模型支持次数（排除 autonomy_signal 与纯隐式反馈凑数）
    const distinctPosDays = Number(runtimeDb.prepare(`
      SELECT COUNT(DISTINCT bio_day_key) AS n FROM world_end_evidence
      WHERE trait_id = ? AND polarity = 1 AND source != 'autonomy_signal'
    `).get(traitId)?.n) || 0;
    const distinctPosSessions = Number(runtimeDb.prepare(`
      SELECT COUNT(DISTINCT session_id) AS n FROM world_end_evidence
      WHERE trait_id = ? AND polarity = 1 AND source != 'autonomy_signal'
    `).get(traitId)?.n) || 0;
    const distinctNegDays = Number(runtimeDb.prepare(`
      SELECT COUNT(DISTINCT bio_day_key) AS n FROM world_end_evidence
      WHERE trait_id = ? AND polarity = -1
    `).get(traitId)?.n) || 0;
    const llmSupportCount = Number(runtimeDb.prepare(`
      SELECT COUNT(*) AS n FROM world_end_evidence
      WHERE trait_id = ? AND polarity = 1 AND source IN ('llm_distill', 'explicit_decl', 'legacy_replay', 'manual')
    `).get(traitId)?.n) || 0;

    const stats = computeBetaStats(nextAlpha, nextBeta);
    let nextState = trait.state;
    let validFromMs = Number(trait.valid_from_ms) || 0;

    // 状态机迁移判定
    if (nextState === TRAIT_STATES.OBSERVATION && nextAlpha >= 0.45) {
      nextState = TRAIT_STATES.HYPOTHESIS;
    }

    if (nextState === TRAIT_STATES.OBSERVATION || nextState === TRAIT_STATES.HYPOTHESIS) {
      const isExplicitFast = trait.channel_origin === 'explicit_fast_track' && llmSupportCount >= 1 && nextAlpha >= 0.75;
      const isManual = trait.channel_origin === 'manual';
      const isImplicitReady = (
        distinctPosDays >= 3
        && distinctPosSessions >= 3
        && llmSupportCount >= 2
        && nextAlpha >= 2.4
        && stats.lcb20 > 0.55
        && stats.rContra < 0.25
      );
      if (isManual) {
        nextState = TRAIT_STATES.VERIFIED;
        validFromMs = validFromMs || nowMs;
      } else if (isExplicitFast) {
        nextState = TRAIT_STATES.PENDING_OWNER_APPROVAL;
      } else if (isImplicitReady) {
        if (trait.tier_gate === 'tier2_approval') {
          nextState = TRAIT_STATES.PENDING_OWNER_APPROVAL;
          pushAuditLog('待审晋升', `「${trait.title}」跨 ${distinctPosDays} 生物日印证达标，进入待主人确认队列`, 'is-p', traitId);
        } else {
          nextState = TRAIT_STATES.VERIFIED;
          validFromMs = validFromMs || nowMs;
          pushAuditLog('静默默契', `跨 ${distinctPosDays} 天印证自然记住「${trait.title}」（可随时一键撤回入墓碑）`, '', traitId);
        }
      }
    } else if (nextState === TRAIT_STATES.VERIFIED) {
      if (distinctNegDays >= 2 && ((stats.rContra >= 0.32 && nextBeta > 1.6) || stats.lcb20 < 0.42)) {
        nextState = TRAIT_STATES.REVIEW_REQUIRED;
        pushAuditLog('反证复核', `「${trait.title}」连续 ${distinctNegDays} 天出现反证，已降权待复核`, 'is-a', traitId);
      }
    } else if (nextState === TRAIT_STATES.REVIEW_REQUIRED) {
      if (stats.rContra >= 0.52 || nextAlpha < 0.50) {
        nextState = TRAIT_STATES.DECAYED;
      }
    }

    runtimeDb.prepare(`
      UPDATE world_end_traits
      SET alpha_pos = ?, beta_neg = ?, distinct_pos_days = ?, distinct_pos_sessions = ?,
          distinct_neg_days = ?, llm_support_count = ?, state = ?, valid_from_ms = ?,
          last_evidence_ts_ms = ?, updated_at_ms = ?
      WHERE trait_id = ?
    `).run(
      nextAlpha, nextBeta, distinctPosDays, distinctPosSessions,
      distinctNegDays, llmSupportCount, nextState, validFromMs,
      nowMs, nowMs, traitId,
    );

    const changedCore = nextState !== trait.state && (nextState === TRAIT_STATES.VERIFIED || trait.state === TRAIT_STATES.VERIFIED);
    if (changedCore) onSlowCoreChanged('state_transition');

    return runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId);
  }

  function findSimilarActiveTrait(dimension, traitKey, summaryText, personaId = '') {
    const exact = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE trait_key = ? AND state NOT IN ('SUPERSEDED','DECAYED','TOMBSTONED')
        AND (scope = 'owner_universal' OR persona_id = ?)
      ORDER BY updated_at_ms DESC LIMIT 1
    `).get(traitKey, personaId);
    if (exact) return exact;

    const candGrams = extractCharBigrams(summaryText);
    if (candGrams.length < 2) return null;
    const peers = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE dimension = ? AND state NOT IN ('SUPERSEDED','DECAYED','TOMBSTONED')
        AND (scope = 'owner_universal' OR persona_id = ?)
    `).all(dimension, personaId);
    for (const p of peers) {
      if (jaccardSimilarity(candGrams, extractCharBigrams(`${p.title} ${p.summary_compact} ${p.body_text}`)) >= 0.50) {
        return p;
      }
    }
    return null;
  }

  function createTraitRecord({
    traitKey,
    dimension,
    subType = 'general',
    scope = '',
    personaId = '',
    title = '',
    summaryCompact = '',
    bodyText = '',
    payload = {},
    channelOrigin = 'implicit_funnel',
    initialState = TRAIT_STATES.OBSERVATION,
    evidenceQuote = '',
    supersedesTraitId = null,
    nowMs = now(),
  }) {
    const dim = normalizeDimension(dimension);
    const cleanTitle = sanitizeConstitutionText(title).slice(0, 40) || '观察条目';
    const cleanBody = sanitizeConstitutionText(bodyText).slice(0, 220);
    const cleanSummary = sanitizeConstitutionText(summaryCompact || cleanBody).slice(0, 36);
    if (!cleanBody || cleanBody.length < 4) return { ok: false, error: '内容为空或被宪法净化器拦截' };
    if (SENSITIVE_REDACT_RE.test(cleanBody) || SENSITIVE_REDACT_RE.test(cleanTitle)) {
      return { ok: false, error: '内容疑似包含敏感凭据，已拦截' };
    }

    const effKey = normalizeTraitKey(traitKey, dim, cleanTitle);
    const effScope = resolveScopeForTrait(dim, subType, scope);
    const effPersona = effScope === 'persona_bound' ? cleanStr(personaId || getActiveRoleName?.() || '默认角色', 32) : '';
    const tierGate = resolveTierGate(dim, subType, Boolean(supersedesTraitId));
    const traitId = `we2_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    runtimeDb.prepare(`
      INSERT INTO world_end_traits (
        trait_id, trait_key, dimension, sub_type, scope, persona_id, state,
        tier_gate, channel_origin, title, summary_compact, body_text, payload_json,
        evidence_quote, last_evidence_ts_ms, valid_from_ms, supersedes_trait_id,
        created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      traitId, effKey, dim, cleanStr(subType, 32) || 'general', effScope, effPersona, initialState,
      tierGate, channelOrigin, cleanTitle, cleanSummary, cleanBody, JSON.stringify(payload || {}),
      cleanStr(evidenceQuote, 100), nowMs,
      initialState === TRAIT_STATES.VERIFIED ? nowMs : 0,
      supersedesTraitId, nowMs, nowMs,
    );
    return { ok: true, trait: runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId) };
  }

  /**
   * 写入单条外部/手动条目（直接 VERIFIED 并支持可选进入待确认）
   */
  function addManualTrait({ category, dimension, subType = 'general', scope = '', title = '', text = '', status = 'confirmed', surfaceSignals = [] } = {}) {
    const nowMs = now();
    const dim = normalizeDimension(dimension || category || 'dyadic_resonance');
    const initState = status === 'pending' ? TRAIT_STATES.PENDING_OWNER_APPROVAL : TRAIT_STATES.VERIFIED;
    const res = createTraitRecord({
      traitKey: '',
      dimension: dim,
      subType,
      scope,
      title: title || '手动记录',
      summaryCompact: cleanStr(text, 36),
      bodyText: text,
      payload: { surface_signals: Array.isArray(surfaceSignals) ? surfaceSignals.slice(0, 5) : [] },
      channelOrigin: 'manual',
      initialState: initState,
      nowMs,
    });
    if (!res.ok) return res;
    if (initState === TRAIT_STATES.VERIFIED) {
      applyEvidence({
        traitId: res.trait.trait_id,
        source: 'manual',
        polarity: 1,
        rawWeight: 3.0,
        quote: text.slice(0, 80),
        nowMs,
      });
      onSlowCoreChanged('manual_add');
      pushAuditLog('手动录入', `已入库「${res.trait.title}」-> owner_private`, '', res.trait.trait_id);
    }
    return { ok: true, trait: runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(res.trait.trait_id) };
  }

  function approveTrait(traitId, { nowMs = now() } = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId);
    if (!cur) return { ok: false, error: '未找到条目' };
    // 若此条目是演化替代分支 (supersedes_trait_id)，原子将旧条目置 SUPERSEDED
    if (cur.supersedes_trait_id) {
      runtimeDb.prepare(`
        UPDATE world_end_traits SET state = 'SUPERSEDED', valid_to_ms = ?, updated_at_ms = ?
        WHERE trait_id = ?
      `).run(nowMs, nowMs, cur.supersedes_trait_id);
    }
    runtimeDb.prepare(`
      UPDATE world_end_traits
      SET state = 'VERIFIED', alpha_pos = MAX(alpha_pos, 2.8), valid_from_ms = CASE WHEN valid_from_ms = 0 THEN ? ELSE valid_from_ms END,
          cooldown_until_ms = 0, updated_at_ms = ?
      WHERE trait_id = ?
    `).run(nowMs, nowMs, traitId);
    onSlowCoreChanged('approve');
    pushAuditLog('档案确认', `主人已确认「${cur.title}」生效`, '', traitId);
    return { ok: true, trait: runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId) };
  }

  function editTrait(traitId, { title, text, status } = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId);
    if (!cur) return { ok: false, error: '未找到条目' };
    const nowMs = now();
    if (status === 'confirmed' || status === TRAIT_STATES.VERIFIED) {
      approveTrait(traitId, { nowMs });
    }
    const nextTitle = typeof title === 'string' && title.trim() ? sanitizeConstitutionText(title).slice(0, 40) : cur.title;
    let nextBody = cur.body_text;
    let nextSummary = cur.summary_compact;
    if (typeof text === 'string' && text.trim()) {
      const cleaned = sanitizeConstitutionText(text).slice(0, 220);
      if (!cleaned) return { ok: false, error: '内容含受限格式指令已被宪法净化器拦截' };
      if (SENSITIVE_REDACT_RE.test(cleaned)) return { ok: false, error: '内容疑似包含敏感凭据，已拦截' };
      nextBody = cleaned;
      nextSummary = cleaned.slice(0, 36);
    }
    runtimeDb.prepare(`
      UPDATE world_end_traits SET title = ?, body_text = ?, summary_compact = ?, updated_at_ms = ?
      WHERE trait_id = ?
    `).run(nextTitle, nextBody, nextSummary, nowMs, traitId);
    onSlowCoreChanged('edit');
    pushAuditLog('档案更新', `更新「${nextTitle}」`, '', traitId);
    return { ok: true, trait: runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId) };
  }

  /**
   * 删除或拒绝条目 -> 写入 90 天防复学墓碑（绝不反复重吐）
   */
  function deleteOrRejectToTombstone(traitId, { reason = 'owner_deleted', nowMs = now() } = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(traitId);
    if (!cur) return { ok: false, error: '未找到条目' };
    const ngrams = extractCharBigrams(`${cur.title} ${cur.summary_compact} ${cur.body_text}`).slice(0, 48);
    const tombId = `tmb_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO world_end_tombstones (
        tombstone_id, trait_key, dimension, semantic_ngrams_json,
        rejected_title, rejected_summary, rejected_at_ms, cooldown_until_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(tombId, cur.trait_key, cur.dimension, JSON.stringify(ngrams), cur.title, cur.summary_compact, nowMs, nowMs + TOMBSTONE_COOLDOWN_MS);

    runtimeDb.prepare(`
      UPDATE world_end_traits SET state = 'TOMBSTONED', valid_to_ms = ?, updated_at_ms = ?
      WHERE trait_id = ?
    `).run(nowMs, nowMs, traitId);

    onSlowCoreChanged('tombstone');
    pushAuditLog('移入墓碑', `已撤回「${cur.title}」并锁定 90 天防复学 (${reason})`, 'is-a', traitId);
    return { ok: true, tombstoneId: tombId };
  }

  function removeTombstone(tombstoneId) {
    const r = runtimeDb.prepare('DELETE FROM world_end_tombstones WHERE tombstone_id = ?').run(String(tombstoneId || ''));
    if (!r.changes) return { ok: false, error: '未找到该墓碑记录' };
    pushAuditLog('墓碑解封', `已解除防复学锁定 (${tombstoneId})`, '');
    return { ok: true };
  }

  /**
   * 核心增量蒸馏入口：严格按水位线消费双人因果切片，经 4 重确定性门禁写入三阶漏斗！
   * 当新消息未达门槛且未强制时，0-LLM 返回进度提示，彻底消灭“点一次变一次、重复吐垃圾卡”。
   */
  async function runIncrementalDistillation({
    trigger = 'manual',
    explicitRows = null,
    forceBatch = false,
    replayMode = false,
    nowMs = now(),
  } = {}) {
    const wm = getWatermark('owner_world_end');
    const shadowDb = getShadowDb?.();
    let rows = Array.isArray(explicitRows) ? explicitRows : null;

    if (!rows && shadowDb) {
      rows = shadowDb.prepare(`
        SELECT id, ts_ms, sender_id, sender_name, is_self, is_owner, platform, text
        FROM raw_history
        WHERE scope = 'owner_private' AND id > ?
        ORDER BY id ASC
        LIMIT 120
      `).all(Number(wm.last_raw_msg_id) || 0);
    }
    rows = Array.isArray(rows) ? rows : [];

    const ownerOnly = rows.filter((r) => !(Number(r.is_self) === 1 || r.isSelf === true) && cleanStr(r.text ?? r.plain ?? '', 200));
    const episodes = buildDyadicEpisodes(rows, { maxEpisodes: 6, maxChars: 2400 });
    const elapsedHours = wm.last_distilled_ts_ms > 0 ? (nowMs - Number(wm.last_distilled_ts_ms)) / 3_600_000 : 999;

    // 显式快车道扫描：即使总消息不足 20 条，只要出现明确边界/硬雷区宣言也允许触发！
    const hasExplicitFastSignal = ownerOnly.some((r) => isExplicitBoundaryDeclaration(r.text ?? r.plain ?? ''));
    const meetsThreshold = (
      forceBatch
      || replayMode
      || hasExplicitFastSignal
      || ownerOnly.length >= 20
      || (ownerOnly.length >= 10 && episodes.length >= 2 && elapsedHours >= 12)
    );

    if (!meetsThreshold) {
      return {
        ok: true,
        llmCalled: false,
        skippedByWatermark: true,
        deltaOwnerMsgs: ownerOnly.length,
        neededMsgs: 20,
        addedCount: 0,
        updatedCount: 0,
        summary: `新增 ${ownerOnly.length} 条主人对话（未达增量蒸馏门槛 20 条），已 0-Token 刷新生命体征仪，长期基线零抖动`,
      };
    }

    if (typeof chatJsonFn !== 'function' || !episodes.length) {
      return {
        ok: true,
        llmCalled: false,
        deltaOwnerMsgs: ownerOnly.length,
        addedCount: 0,
        updatedCount: 0,
        summary: `已 0-Token 刷新统计底座（待消费 ${ownerOnly.length} 条，副模型未就绪暂缓语义归并）`,
      };
    }

    const activeRole = cleanStr(getActiveRoleName?.() || '', 32);
    const circ = getCircadianStatus?.(nowMs) || null;
    const activeSlots = runtimeDb.prepare(`
      SELECT trait_id, trait_key, dimension, sub_type, state, summary_compact
      FROM world_end_traits
      WHERE state IN ('OBSERVATION','HYPOTHESIS','PENDING_OWNER_APPROVAL','VERIFIED','REVIEW_REQUIRED')
      ORDER BY updated_at_ms DESC LIMIT 40
    `).all();
    const slotCatalog = activeSlots.map((s) => `- ${s.trait_key} [${s.dimension}/${s.state}]: ${s.summary_compact}`).join('\n');

    const weakSignals = (getAutonomyWeakSignals?.() || []).slice(0, 5);
    const wgPairs = (getWordGraphPairs?.() || []).slice(0, 6);
    const privSlang = (getPrivateSlangTerms?.() || []).slice(0, 6);

    const sysPrompt = [
      '你是「世界的尽头 v2.0」伴侣长期认知归并引擎（仅服务于主人私聊的本地私人知己理解，严禁外泄）。',
      '请从下方【双人因果交互切片】提炼最多 4 条最具体、可操作、非通用的理解更新。',
      '铁律：',
      '1. 标记为 [伴侣回应-仅作因果参考] 的台词仅用于判断「伴侣做什么→主人回暖还是骤冷」的因果链，严禁把伴侣自己的话当成主人习惯！',
      '2. 严禁输出任何要求角色修改打字格式/标点/句长的指令（标点由聊天策略宪法独占）！',
      '3. 陌生人替换自检：如果一条观察换到随便一个陌生人身上也成立（如“内心细腻”“重视真诚”），严禁输出！禁止使用临床诊断标签（如“焦虑型依恋”）。',
      '4. 每条必须给出主人真实原话片段 evidence_quote（直接抄录自下方「主人:」行）。',
      '5. 第三人称档案体铁律：除 evidence_quote 与引号内原话外，title / summary / body 严禁使用第一人称（“我/我的/我们/本人”），主语统一写「主人」，建议句用无主语动宾短语（防切换角色卡时人称错位）。',
      '6. 五大维度：emotional_playbook（情绪触发与安抚配方）| subtext_bid_decoder（潜台词与试探解码）| dyadic_resonance（专属默契/称呼/共同兴趣）| attachment_anchors_boundaries（安全感锚点与硬雷区）| blindspot_mirror（善意视角盲区）。',
      '7. 五元操作 op：REINFORCE（印证已有槽位）| REFINE（补充细节）| SUPERSEDE（规律实质转向，替代旧槽）| CONTRADICT（与已有槽位明显相反）| NEW（全新规律）。',
      '请精简思考，直接输出严格 JSON 对象（勿附任何 Markdown 围栏或多余说明）：{"ops":[{"op":"NEW|REINFORCE|REFINE|SUPERSEDE|CONTRADICT","dimension":"五大维度之一","sub_type":"general|boundary_hard|anchor|pet_name|codeword|shared_topic|micro_habit","trait_key":"前缀.域.英文短名(如ep.tired.hug_first)","scope":"owner_universal|persona_bound","explicit_decl":false,"title":"<=16字简题","summary":"<=36字精炼要点","body":"<=90字具体触发与应对配方(纯白话)","surface_signals":["1~3个具体触发词或表现"],"memory_anchors":["可选0~2个关联共同记忆关键词"],"evidence_quote":"抄自上方主人原话<=40字"}]}',
    ].join('\n');

    const userParts = [
      slotCatalog ? `【已有认知槽位目录（务必优先复用 trait_key，勿同义分裂）】\n${slotCatalog}` : '',
      weakSignals.length ? `【辅助弱信号（买账度/期待本子/夜思参考，仅作背景）】\n${weakSignals.map((x) => `- ${cleanStr(x, 100)}`).join('\n')}` : '',
      wgPairs.length ? `【跨天高频共现词对】${wgPairs.join('、')}` : '',
      privSlang.length ? `【私聊高频默契梗】${privSlang.join('、')}` : '',
      `【双人因果交互切片（共 ${episodes.length} 段）】\n${episodes.map((ep, i) => `--- 会话 ${i + 1} (${ep.sessionId}) ---\n${ep.textBlock}`).join('\n\n')}`,
    ].filter(Boolean).join('\n\n');

    const allHumanTexts = episodes.flatMap((e) => e.ownerTexts);
    const maxConsumedId = Math.max(Number(wm.last_raw_msg_id) || 0, ...rows.map((r) => Number(r.id) || 0));

    let parsed;
    try {
      parsed = await chatJsonFn({ systemPrompt: sysPrompt, userPrompt: userParts, timeoutMs: 58_000 });
    } catch (err) {
      updateWatermark('owner_world_end', {
        consecutive_failures: (Number(wm.consecutive_failures) || 0) + 1,
        next_retry_at_ms: nowMs + Math.min(3_600_000, 60_000 * (2 ** Math.min(5, Number(wm.consecutive_failures) || 0))),
      });
      throw err;
    }

    const rawOps = Array.isArray(parsed?.ops) ? parsed.ops.slice(0, 5) : [];
    const { addedCount, updatedCount, rejectedByGuard } = ingestStructuredOps(rawOps, {
      episodes,
      allHumanTexts,
      replayMode,
      nowMs,
    });

    // 事务安全推进水位线（仅在成功落盘后推进，实现 Exactly-Once 消费）
    updateWatermark('owner_world_end', {
      last_raw_msg_id: maxConsumedId,
      last_distilled_ts_ms: nowMs,
      consecutive_failures: 0,
      next_retry_at_ms: 0,
    });

    const summaryText = `增量消费 ${ownerOnly.length} 条对话（${episodes.length} 段双人因果切片），新增观察 ${addedCount} 条、强化/演化 ${updatedCount} 条${rejectedByGuard ? `（门禁拦截 ${rejectedByGuard} 条低质项）` : ''}`;
    pushAuditLog(trigger === 'auto' ? '智能蒸馏' : (replayMode ? '历史重塑' : '增量蒸馏'), summaryText, 'is-p');

    return {
      ok: true,
      llmCalled: true,
      deltaOwnerMsgs: ownerOnly.length,
      episodesCount: episodes.length,
      addedCount,
      updatedCount,
      rejectedByGuard,
      lastRawMsgId: maxConsumedId,
      summary: summaryText,
    };
  }

  /**
   * 统一四重确定性门禁入库器（供旧版回放与 v3.0 每日全景联合蒸馏共用，零重复逻辑）
   */
  function ingestStructuredOps(rawOps = [], {
    episodes = [],
    allHumanTexts = [],
    replayMode = false,
    allowUnquotedBehavioral = false,
    nowMs = now(),
  } = {}) {
    const activeRole = cleanStr(getActiveRoleName?.() || '', 32);
    const circ = getCircadianStatus?.(nowMs) || null;
    let addedCount = 0;
    let updatedCount = 0;
    let rejectedByGuard = 0;

    for (const opObj of (Array.isArray(rawOps) ? rawOps.slice(0, 6) : [])) {
      if (!opObj || typeof opObj !== 'object') continue;
      const op = String(opObj.op || 'NEW').trim().toUpperCase();
      const dim = normalizeDimension(opObj.dimension);
      const subType = cleanStr(opObj.sub_type || 'general', 32).toLowerCase();
      const title = enforceThirdPersonPerspective(sanitizeConstitutionText(opObj.title || ''), { mode: 'observer' }).slice(0, 40);
      const body = enforceThirdPersonPerspective(sanitizeConstitutionText(opObj.body || opObj.summary || ''), { mode: 'observer' }).slice(0, 220);
      const summary = enforceThirdPersonPerspective(sanitizeConstitutionText(opObj.summary || body), { mode: 'observer' }).slice(0, 36);
      const quote = cleanStr(opObj.evidence_quote || '', 80);

      // 四重确定性门禁校验
      if (!title || !body || body.length < 6) { rejectedByGuard += 1; continue; }
      if (SENSITIVE_REDACT_RE.test(`${title} ${body}`) || hasBarnumOrClinicalNoise(`${title} ${body}`)) {
        rejectedByGuard += 1;
        continue;
      }
      const isBehavioralHobby = allowUnquotedBehavioral && dim === 'dyadic_resonance' && subType === 'shared_topic';
      if (!isBehavioralHobby && allHumanTexts.length > 0 && !verifyQuoteAgainstHumanLines(quote, allHumanTexts)) {
        rejectedByGuard += 1;
        continue;
      }

      const hitEp = episodes.find((e) => verifyQuoteAgainstHumanLines(quote, e.ownerTexts)) || episodes[episodes.length - 1];
      const evTs = hitEp?.lastTs || nowMs;
      const bioDayKey = computeBioDayKey(evTs, circ);
      const sessionId = hitEp?.sessionId || `sess_${evTs.toString(36)}`;

      const traitKey = normalizeTraitKey(opObj.trait_key, dim, title);
      const tombCheck = isBlockedByTombstone(traitKey, dim, `${title} ${summary}`, nowMs, { bioDayKey });
      if (tombCheck.blocked) {
        rejectedByGuard += 1;
        continue;
      }

      const signals = Array.isArray(opObj.surface_signals)
        ? opObj.surface_signals.map((s) => cleanStr(s, 24)).filter((s) => s.length >= 2).slice(0, 4)
        : [];
      const memAnchors = Array.isArray(opObj.memory_anchors)
        ? opObj.memory_anchors.map((s) => cleanStr(s, 20)).filter((s) => s.length >= 2).slice(0, 3)
        : [];
      const payload = { surface_signals: signals, memory_anchors: memAnchors };

      const isExplicit = opObj.explicit_decl === true || isExplicitBoundaryDeclaration(quote);
      const existing = findSimilarActiveTrait(dim, traitKey, `${title} ${summary} ${body}`, activeRole);
      const evSource = replayMode ? 'legacy_replay' : (isExplicit ? 'explicit_decl' : 'llm_distill');

      if (op === 'CONTRADICT' && existing) {
        applyEvidence({ traitId: existing.trait_id, source: evSource, polarity: -1, rawWeight: 0.9, bioDayKey, sessionId, quote, nowMs: evTs });
        updatedCount += 1;
        continue;
      }

      if ((op === 'REINFORCE' || op === 'REFINE' || op === 'NEW') && existing && op !== 'SUPERSEDE') {
        if (op === 'REFINE') {
          let prevPayload = {};
          try { prevPayload = JSON.parse(existing.payload_json || '{}'); } catch {}
          const mergedSignals = [...new Set([...(prevPayload.surface_signals || []), ...signals])].slice(0, 6);
          const mergedAnchors = [...new Set([...(prevPayload.memory_anchors || []), ...memAnchors])].slice(0, 4);
          runtimeDb.prepare('UPDATE world_end_traits SET body_text = ?, payload_json = ?, updated_at_ms = ? WHERE trait_id = ?')
            .run(body, JSON.stringify({ ...prevPayload, surface_signals: mergedSignals, memory_anchors: mergedAnchors }), nowMs, existing.trait_id);
        }
        applyEvidence({ traitId: existing.trait_id, source: evSource, polarity: 1, rawWeight: 0.95, bioDayKey, sessionId, quote, nowMs: evTs });
        updatedCount += 1;
        continue;
      }

      const channelOrigin = isExplicit ? 'explicit_fast_track' : (replayMode ? 'legacy_replay' : 'implicit_funnel');
      const created = createTraitRecord({
        traitKey: existing && op === 'SUPERSEDE' ? existing.trait_key : traitKey,
        dimension: dim,
        subType,
        scope: opObj.scope,
        personaId: activeRole,
        title,
        summaryCompact: summary,
        bodyText: body,
        payload,
        channelOrigin,
        initialState: TRAIT_STATES.OBSERVATION,
        evidenceQuote: quote,
        supersedesTraitId: op === 'SUPERSEDE' && existing ? existing.trait_id : null,
        nowMs: evTs,
      });
      if (created.ok) {
        applyEvidence({
          traitId: created.trait.trait_id,
          source: evSource,
          polarity: 1,
          rawWeight: isExplicit ? 1.0 : (isBehavioralHobby ? 0.8 : 0.95),
          bioDayKey,
          sessionId,
          quote,
          nowMs: evTs,
        });
        addedCount += 1;
      }
    }

    return { addedCount, updatedCount, rejectedByGuard };
  }

  /**
   * 同步刷新所有非终态特质的惰性衰减（清理过期假说与陈旧阶段梗，绝不触碰硬雷区）
   */
  function sweepDecayAll(nowMs = now()) {
    const active = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE state IN ('OBSERVATION','HYPOTHESIS','VERIFIED','REVIEW_REQUIRED')
    `).all();
    let decayed = 0;
    for (const t of active) {
      const after = applyLazyDecayToTrait(t, nowMs);
      if (after.state === TRAIT_STATES.DECAYED && t.state !== TRAIT_STATES.DECAYED) decayed += 1;
    }
    if (decayed > 0) onSlowCoreChanged('decay_sweep');
    return decayed;
  }

  /**
   * 单向投影：将「世界的尽头」已证实核心理解 + circadian 唯一作息真相源同步至 Memory V3 的 profiles_l3，
   * 彻底消灭两张皮主人画像！
   */
  function projectOwnerToProfilesL3({ nowMs = now() } = {}) {
    const shadowDb = getShadowDb?.();
    const memoryRoot = getMemoryRoot?.();
    const ownerUin = String(getOwnerUin?.() || '').trim();
    if (!shadowDb || !memoryRoot || !ownerUin) return { ok: false, skipped: 'missing_deps' };

    const existing = shadowDb.prepare("SELECT * FROM profiles_l3 WHERE scope = 'owner_private' AND uin = ?").get(ownerUin);
    const verified = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE state = 'VERIFIED'
      ORDER BY CASE dimension
        WHEN 'attachment_anchors_boundaries' THEN 1
        WHEN 'emotional_playbook' THEN 2
        WHEN 'subtext_bid_decoder' THEN 3
        WHEN 'dyadic_resonance' THEN 4
        ELSE 5
      END, alpha_pos DESC
      LIMIT 6
    `).all();

    if (!verified.length) return { ok: true, skipped: 'no_verified_traits' };

    const circ = getCircadianStatus?.(nowMs) || null;
    const fmtH = (h) => `${String(((Math.floor(Number(h) || 0) % 24) + 24) % 24).padStart(2, '0')}:00`;
    const sleepText = (circ && Number.isFinite(Number(circ.learnedSleepStartHour)) && Number.isFinite(Number(circ.learnedSleepEndHour)))
      ? `睡眠窗 ${fmtH(circ.learnedSleepStartHour)}–${fmtH(circ.learnedSleepEndHour)}`
      : '';

    const snippets = verified.slice(0, 4).map((t) => cleanStr(t.summary_compact || t.title, 36));
    const projectedSummary = cleanStr(
      [...snippets, sleepText].filter(Boolean).join('；'),
      195,
    );
    const tags = [...new Set(verified.slice(0, 5).map((t) => cleanStr(t.title, 12)).filter(Boolean))].slice(0, 5);

    let aliases = [];
    try { aliases = JSON.parse(existing?.aliases_json || '[]'); } catch {}

    const prof = writeProfileToDiskAndShadow(memoryRoot, shadowDb, {
      scope: 'owner_private',
      uin: ownerUin,
      entity_id: existing?.entity_id || 'owner',
      display_name: existing?.display_name || '主人',
      aliases: Array.isArray(aliases) ? aliases : [],
      relation: existing?.relation || '主人',
      color: existing?.color || '#38BDF8',
      summary_body: projectedSummary,
      tags: tags.length ? tags : ['世界的尽头投影'],
      affection_score: existing?.affection_score ?? 100,
      trust_score: existing?.trust_score ?? 100,
      intimacy_score: existing?.intimacy_score ?? 100,
      interaction_cnt: existing?.interaction_cnt ?? 0,
      updated_at_ms: nowMs,
    });
    return { ok: true, projectedSummary, profile: prof };
  }

  return {
    getWatermark,
    updateWatermark,
    applyEvidence,
    applyLazyDecayToTrait,
    addManualTrait,
    approveTrait,
    editTrait,
    deleteOrRejectToTombstone,
    removeTombstone,
    runIncrementalDistillation,
    ingestStructuredOps,
    sweepDecayAll,
    projectOwnerToProfilesL3,
    isBlockedByTombstone,
  };
}
