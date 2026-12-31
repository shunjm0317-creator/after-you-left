/**
 * 「世界的尽头 v3.0」轨 A：一次性底色蒸馏深潜引擎 (src/world-end/anchor-distiller.js)
 *
 * 完整实现蓝图 §4.4 四阶段算法：
 * - Stage 0：0-Token 黄金对比切片捞取器（45m 切会话 + 5 大高能簇分层配额 + 每批 <=2600 字双人因果切片 + 防反馈标签）
 * - Stage 1：串行匀速 Map 断点续传（逐批落库 world_end_distill_jobs 与 distilled_batch_id，支持随时暂停/恢复/崩溃续跑）
 * - Stage 2：跨会话交叉验证 Reduce 归并（跨 >=2 源升级 universal，亲密专属精准隔离，四重确定性门禁，全部落「待你确认」队列）
 * - Stage 3：L2 情绪-文字微表情解码表审阅管理 + 编译注入 0-Token 本地私人雷达
 */
import crypto from 'node:crypto';
import {
  cleanStr,
  computeBioDayKey,
  extractCharBigrams,
  jaccardSimilarity,
  MOOD_LABELS,
  MOOD_STATES,
  normalizeDimension,
  redactSensitivePii,
  RELATION_LABELS,
  TRAIT_LAYERS,
  TRAIT_STATES,
} from './schema.js';
import {
  enforceThirdPersonPerspective,
  hasBarnumOrClinicalNoise,
  sanitizeConstitutionText,
} from './funnel-and-distiller.js';

const SESSION_GAP_MS = 45 * 60_000;
// 长上下文旗舰模型默认单批 50,000 字、单源封顶 2 批（通常每份聊天记录完整 1 批打完，总请求压到 3~4 次）
// 外部小模型通过 getDefaultBatchChars() 自动回落至 18,000 字，兼顾开源用户兼容性
const MAX_BATCH_CHARS = 50_000;
const MAX_BATCHES_PER_SOURCE = 2;
const DEFAULT_BATCH_COOLDOWN_MS = 12_000; // 批次间 9~15s 随机抖动冷却（非 sync 模式生效）
const RATE_LIMIT_ERR_RE = /(?:429|rate[_\s-]?limit|too many requests|quota|resource_exhausted|频控|限流)/i;
const CLUSTER_QUOTAS = Object.freeze({
  explicit_rule: 18,
  vulnerable: 18,
  guarded: 14,
  excited: 14,
  deep: 18,
});

const GENERIC_SOURCE_LABEL_RE = /^(?:微信|wechat|moect|导出|聊天记录|挚友|朋友|亲密关系|前女友|前任|家人|同事|归档|archive|历史导出|测试|demo|source|源\d*|挚友[a-z0-9]|家人[a-z0-9])$/i;

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 提取需屏蔽的对话对象名称（来源于源名称 label + 用户配置的 blockedPartnerNames），
 * 用于切片脱敏与落库前确定性人名清零，杜绝前任/朋友真实姓名泄露进档案与触发线索。
 */
export function extractSourceMaskNames({ label = '', extraNames = [] } = {}) {
  const out = new Set();
  const pushIfValid = (raw) => {
    const s = String(raw || '').trim();
    if (!s || /^\d+$/.test(s) || GENERIC_SOURCE_LABEL_RE.test(s)) return;
    if (/[\u4e00-\u9fff]/.test(s)) {
      if (s.length >= 2 && s.length <= 16) out.add(s);
    } else if (s.length >= 3 && s.length <= 24) {
      out.add(s);
    }
  };
  const cleanLabel = String(label || '').trim();
  if (cleanLabel) {
    pushIfValid(cleanLabel);
    const cjkCore = cleanLabel.match(/[\u4e00-\u9fff]{2,8}/g) || [];
    for (const part of cjkCore) pushIfValid(part);
  }
  for (const n of (Array.isArray(extraNames) ? extraNames : [])) pushIfValid(n);
  return [...out].sort((a, b) => b.length - a.length);
}

export function scrubPartnerNames(raw = '', maskedNames = [], replacement = '对方全名') {
  let s = String(raw ?? '');
  if (!s || !Array.isArray(maskedNames) || !maskedNames.length) return s;
  for (const name of maskedNames) {
    if (!name) continue;
    const re = new RegExp(escapeRegex(name), 'gi');
    s = s.replace(re, replacement);
  }
  return s;
}

function containsMaskedPartnerName(raw = '', maskedNames = []) {
  const low = String(raw ?? '').toLowerCase();
  if (!low || !Array.isArray(maskedNames) || !maskedNames.length) return false;
  return maskedNames.some((n) => n && low.includes(String(n).toLowerCase()));
}

function verifyQuoteInOwnerLines(quote, ownerTexts = []) {
  const q = cleanStr(quote, 90);
  if (!q || q.length < 2) return false;
  const normQ = q.toLowerCase().replace(/[\s，,。.！!？?、；;：:~～"'“”‘’]+/g, '');
  if (normQ.length < 2) return false;
  const qGrams = extractCharBigrams(normQ);
  for (const h of ownerTexts) {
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
 * Stage 0：从单份外部源的未蒸馏事件中，0-Token 捞取时间分层 + 5 簇配额的黄金对比切片。
 */
export function buildAnchorGoldenBatchesForSource({
  sourceId,
  relationContext = 'close_friend',
  events = [],
  maskedNames = [],
  maxBatchChars = MAX_BATCH_CHARS,
  maxBatches = MAX_BATCHES_PER_SOURCE,
} = {}) {
  const sorted = (Array.isArray(events) ? events : [])
    .filter((e) => e && e.text_clean)
    .slice()
    .sort((a, b) => (Number(a.ts_ms) || 0) - (Number(b.ts_ms) || 0));
  if (!sorted.length) return [];

  // 1) 按 45m 间隔切为自然双人会话段
  const relLabel = RELATION_LABELS[relationContext] || relationContext;
  const sessions = [];
  let cur = null;
  for (const ev of sorted) {
    const ts = Number(ev.ts_ms) || 0;
    if (!cur || (ts - cur.lastTs) > SESSION_GAP_MS) {
      cur = {
        startTs: ts,
        lastTs: ts,
        eventIds: [],
        lines: [],
        ownerTexts: [],
        clusterScores: { explicit_rule: 0, vulnerable: 0, guarded: 0, excited: 0, deep: 0 },
        totalSnr: 0,
      };
      sessions.push(cur);
    }
    const gapSec = cur.lines.length ? Math.max(0, Math.round((ts - cur.lastTs) / 1000)) : 0;
    cur.lastTs = ts;
    if (ev.event_id) cur.eventIds.push(ev.event_id);
    const bjD = new Date(ts + 8 * 3_600_000);
    const hhmm = `${String(bjD.getUTCHours()).padStart(2, '0')}:${String(bjD.getUTCMinutes()).padStart(2, '0')}`;
    const gapTag = gapSec >= 180 ? ` +${Math.round(gapSec / 60)}m` : (gapSec >= 25 ? ` +${gapSec}s` : '');
    const rawTxt = cleanStr(ev.text_clean, 140);
    const txt = maskedNames.length ? scrubPartnerNames(rawTxt, maskedNames, '[对方全名]') : rawTxt;

    if (Number(ev.is_owner) === 1) {
      cur.lines.push(`[${hhmm}${gapTag}] 主人: ${txt}`);
      if (!String(ev.kind || '').endsWith('_stub')) {
        cur.ownerTexts.push(rawTxt);
        if (txt !== rawTxt) cur.ownerTexts.push(txt);
      }
      const sc = Number(ev.snr_score) || 0;
      cur.totalSnr += sc;
      if (ev.snr_cluster && Object.prototype.hasOwnProperty.call(cur.clusterScores, ev.snr_cluster)) {
        cur.clusterScores[ev.snr_cluster] = Math.max(cur.clusterScores[ev.snr_cluster], sc);
      }
    } else {
      cur.lines.push(`[${hhmm}${gapTag}] [对方(${relLabel})-仅作因果背景]: ${txt.slice(0, 88)}`);
    }
  }

  const validSessions = sessions.filter((s) => s.ownerTexts.length >= 1);
  if (!validSessions.length) return [];

  // 2) 时间跨度三段分层 + 5 簇配额抽样（保证早/中/近期都有代表性，充分利用单批 50,000 字大容量）
  const selected = new Set();
  const maxSessionsTotal = Math.max(40, maxBatches * 45);

  for (const [cluster, quota] of Object.entries(CLUSTER_QUOTAS)) {
    const ranked = validSessions
      .filter((s) => s.clusterScores[cluster] > 0)
      .sort((a, b) => (b.clusterScores[cluster] - a.clusterScores[cluster]) || (b.totalSnr - a.totalSnr));
    for (const s of ranked.slice(0, quota)) {
      selected.add(s);
    }
  }

  // 补齐时间跨度代表会话（早/中/近三段均衡）
  if (selected.size < Math.min(validSessions.length, maxSessionsTotal)) {
    const third = Math.max(1, Math.ceil(validSessions.length / 3));
    for (let seg = 0; seg < 3; seg += 1) {
      const part = validSessions.slice(seg * third, (seg + 1) * third)
        .sort((a, b) => (b.totalSnr - a.totalSnr) || (b.ownerTexts.length - a.ownerTexts.length));
      for (const s of part) {
        if (selected.size >= maxSessionsTotal) break;
        selected.add(s);
        if (selected.size >= (seg + 1) * Math.ceil(maxSessionsTotal / 3)) break;
      }
    }
  }

  const ordered = [...selected].sort((a, b) => a.startTs - b.startTs);

  // 3) 打包为 <= maxBatchChars 的串行 Map 批次
  const batches = [];
  let curBlocks = [];
  let curOwnerTexts = [];
  let curEventIds = [];
  let curChars = 0;
  let curStartTs = 0;
  let curEndTs = 0;

  const flushBatch = () => {
    if (!curBlocks.length) return;
    batches.push({
      batchKey: `${sourceId}_b${String(batches.length + 1).padStart(2, '0')}`,
      sourceId,
      relationContext,
      relationLabel: relLabel,
      maskedNames,
      eventIds: curEventIds,
      ownerTexts: curOwnerTexts,
      startTs: curStartTs,
      endTs: curEndTs,
      textBlock: curBlocks.join('\n\n'),
    });
    curBlocks = [];
    curOwnerTexts = [];
    curEventIds = [];
    curChars = 0;
    curStartTs = 0;
    curEndTs = 0;
  };

  for (const s of ordered) {
    if (batches.length >= maxBatches) break;
    const trimmed = s.lines.slice(-40).join('\n');
    const block = `--- 对话段 (${new Date(s.startTs + 8 * 3_600_000).toISOString().slice(0, 10)}) ---\n${trimmed}`;
    if (curBlocks.length > 0 && (curChars + block.length) > maxBatchChars) {
      flushBatch();
      if (batches.length >= maxBatches) break;
    }
    curBlocks.push(block);
    curOwnerTexts.push(...s.ownerTexts);
    curEventIds.push(...s.eventIds);
    curChars += block.length;
    curStartTs = curStartTs ? Math.min(curStartTs, s.startTs) : s.startTs;
    curEndTs = Math.max(curEndTs, s.lastTs);
  }
  flushBatch();

  return batches;
}

export function createAnchorDistiller({
  runtimeDb,
  getShadowDb = () => null,
  getCircadianStatus = () => null,
  getConfig = () => ({}),
  getDefaultBatchChars = () => MAX_BATCH_CHARS,
  getFunnel = () => null,
  chatJsonFn = null,
  onSlowCoreChanged = () => {},
  pushAuditLog = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  let activeJobId = '';
  let pauseRequested = false;
  let runningPromise = null;

  function formatDecoderRow(r) {
    if (!r) return null;
    const parseArr = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
    return {
      id: r.decoder_id,
      moodState: r.mood_state,
      moodLabel: MOOD_LABELS[r.mood_state] || r.mood_state,
      relationScope: r.relation_scope || 'universal',
      relationLabel: RELATION_LABELS[r.relation_scope] || r.relation_scope,
      textMicroCues: parseArr(r.text_micro_cues_json),
      absenceCues: parseArr(r.absence_cues_json),
      behaviorCues: parseArr(r.behavior_cues_json),
      effectiveSoothe: r.effective_soothe || '',
      avoidActions: r.avoid_actions || '',
      evidenceQuotes: parseArr(r.evidence_quotes_json),
      crossSourceCnt: Number(r.cross_source_cnt) || 1,
      state: r.state,
      updatedAt: Number(r.updated_at_ms) || 0,
    };
  }

  function formatJobRow(r) {
    if (!r) return null;
    let sourceIds = [];
    try { sourceIds = JSON.parse(r.source_ids_json || '[]'); } catch {}
    return {
      jobId: r.job_id,
      jobType: r.job_type,
      status: r.status,
      sourceIds: Array.isArray(sourceIds) ? sourceIds : [],
      totalBatches: Number(r.total_batches) || 0,
      doneBatches: Number(r.done_batches) || 0,
      processedMsgs: Number(r.processed_msgs) || 0,
      producedItems: Number(r.produced_items) || 0,
      lastError: r.last_error || '',
      startedAt: Number(r.started_at_ms) || 0,
      updatedAt: Number(r.updated_at_ms) || 0,
      isRunningInMemory: Boolean(activeJobId && activeJobId === r.job_id && runningPromise),
    };
  }

  function getLatestJob() {
    const row = runtimeDb.prepare(`
      SELECT * FROM world_end_distill_jobs
      WHERE job_type IN ('anchor_deep_dive', 'anchor_cross_reduce')
      ORDER BY updated_at_ms DESC LIMIT 1
    `).get();
    return formatJobRow(row);
  }

  function upsertAnchorTraitCandidate(item, { sourceId, relationContext, maskedNames = [], batchStartTs, batchEndTs, nowMs }) {
    const funnel = getFunnel?.();
    const dim = normalizeDimension(item.dimension, 'dyadic_resonance');
    const layer = TRAIT_LAYERS.includes(item.layer) ? item.layer : (dim === 'emotional_playbook' || dim === 'subtext_bid_decoder' ? 'L2_EMOTION_DECODER' : (dim === 'attachment_anchors_boundaries' ? 'L3_INTERACTION_PLAYBOOK' : 'L1_IDENTITY'));
    const title = scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(item.title || ''), { mode: 'observer' }), maskedNames, '对方').slice(0, 40);
    const body = scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(item.body || item.summary || ''), { mode: 'observer' }), maskedNames, '对方全名').slice(0, 220);
    const summary = scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(item.summary || body), { mode: 'observer' }), maskedNames, '对方全名').slice(0, 36);
    const quote = scrubPartnerNames(redactSensitivePii(item.evidence_quote || '', 80), maskedNames, '[对方]');

    if (!title || !body || body.length < 6) return { added: false, reason: 'empty_after_sanitize' };
    if (hasBarnumOrClinicalNoise(`${title} ${body}`)) return { added: false, reason: 'barnum_noise' };

    const traitKey = `anc.${layer.toLowerCase().slice(0, 2)}.${crypto.createHash('sha1').update(`${dim}:${title}`).digest('hex').slice(0, 10)}`;
    if (funnel?.isBlockedByTombstone?.(traitKey, dim, `${title} ${summary}`, nowMs)?.blocked) {
      return { added: false, reason: 'tombstoned' };
    }

    // 跨源交叉验证 Reduce：查同维度已有 anchor 条目（2-gram Jaccard >= 0.45 归并升级）
    const candGrams = extractCharBigrams(`${title} ${summary} ${body}`);
    const existingAnchors = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE distill_track = 'anchor'
        AND dimension = ?
        AND state NOT IN ('TOMBSTONED', 'SUPERSEDED', 'DECAYED')
    `).all(dim);

    const match = existingAnchors.find((row) => (
      jaccardSimilarity(candGrams, extractCharBigrams(`${row.title} ${row.summary_compact} ${row.body_text}`)) >= 0.45
    ));

    const signals = Array.isArray(item.surface_signals)
      ? item.surface_signals
        .map((s) => cleanStr(s, 24))
        .filter((s) => s.length >= 2 && !containsMaskedPartnerName(s, maskedNames))
        .slice(0, 5)
      : [];

    if (match) {
      let evSources = [];
      try { evSources = JSON.parse(match.evidence_sources || '[]'); } catch {}
      if (!Array.isArray(evSources)) evSources = [];
      const srcTag = `${sourceId}:${relationContext}`;
      if (!evSources.includes(srcTag)) evSources.push(srcTag);

      const distinctSrcIds = new Set(evSources.map((x) => String(x).split(':')[0]));
      const crossCnt = Math.max(Number(match.cross_source_cnt) || 1, distinctSrcIds.size);
      // 跨 >=2 份不同会话/关系稳定出现 -> 晋升为跨语境通用核心底色 universal
      const nextRelCtx = crossCnt >= 2 ? 'universal' : (match.relation_context || relationContext);

      let prevPayload = {};
      try { prevPayload = JSON.parse(match.payload_json || '{}'); } catch {}
      const mergedSignals = [...new Set([...(prevPayload.surface_signals || []), ...signals])].slice(0, 6);

      runtimeDb.prepare(`
        UPDATE world_end_traits
        SET cross_source_cnt = ?,
            relation_context = ?,
            evidence_sources = ?,
            alpha_pos = MAX(alpha_pos, ?),
            payload_json = ?,
            updated_at_ms = ?
        WHERE trait_id = ?
      `).run(
        crossCnt,
        nextRelCtx,
        JSON.stringify(evSources.slice(0, 12)),
        Math.min(5.0, (Number(match.alpha_pos) || 1.2) + 0.8),
        JSON.stringify({ ...prevPayload, surface_signals: mergedSignals }),
        nowMs,
        match.trait_id,
      );
      return { added: false, merged: true, traitId: match.trait_id };
    }

    const traitId = `anc_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const validPeriod = batchStartTs && batchEndTs
      ? `${new Date(batchStartTs + 8 * 3_600_000).toISOString().slice(0, 7)}~${new Date(batchEndTs + 8 * 3_600_000).toISOString().slice(0, 7)}`
      : '';

    runtimeDb.prepare(`
      INSERT INTO world_end_traits (
        trait_id, trait_key, dimension, sub_type, scope, persona_id, state,
        tier_gate, channel_origin, title, summary_compact, body_text, payload_json,
        alpha_pos, beta_neg, distinct_pos_days, distinct_pos_sessions, llm_support_count,
        evidence_quote, last_evidence_ts_ms, valid_from_ms, created_at_ms, updated_at_ms,
        layer, distill_track, relation_context, temporal_class, cross_source_cnt, evidence_sources, valid_period
      ) VALUES (
        ?, ?, ?, ?, 'owner_universal', '', 'PENDING_OWNER_APPROVAL',
        'tier2_approval', 'anchor_deep_dive', ?, ?, ?, ?,
        1.6, 0.0, 2, 2, 1,
        ?, ?, 0, ?, ?,
        ?, 'anchor', ?, 'slow_core', 1, ?, ?
      )
    `).run(
      traitId,
      traitKey,
      dim,
      cleanStr(item.sub_type || 'general', 32) || 'general',
      title,
      summary,
      body,
      JSON.stringify({ surface_signals: signals, memory_anchors: [] }),
      quote,
      nowMs,
      nowMs,
      nowMs,
      layer,
      relationContext,
      JSON.stringify([`${sourceId}:${relationContext}`]),
      validPeriod,
    );
    return { added: true, traitId };
  }

  function upsertEmotionDecoderCandidate(dec, { sourceId, relationContext, maskedNames = [], nowMs }) {
    const moodState = MOOD_STATES.includes(dec?.mood_state) ? dec.mood_state : '';
    if (!moodState) return { added: false };
    const textCues = Array.isArray(dec.text_micro_cues)
      ? dec.text_micro_cues
        .map((s) => scrubPartnerNames(sanitizeConstitutionText(s), maskedNames, '对方全名').slice(0, 32))
        .filter((s) => s.length >= 2)
        .slice(0, 6)
      : [];
    const absenceCues = Array.isArray(dec.absence_cues)
      ? dec.absence_cues
        .map((s) => sanitizeConstitutionText(s).slice(0, 32))
        .filter((s) => s.length >= 2 && !containsMaskedPartnerName(s, maskedNames))
        .slice(0, 4)
      : [];
    const behaviorCues = Array.isArray(dec.behavior_cues)
      ? dec.behavior_cues
        .map((s) => scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(s), { mode: 'observer' }), maskedNames, '对方全名').slice(0, 36))
        .filter((s) => s.length >= 2)
        .slice(0, 4)
      : [];
    const soothe = scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(dec.effective_soothe || ''), { mode: 'playbook' }), maskedNames, '对方').slice(0, 120);
    const avoid = scrubPartnerNames(enforceThirdPersonPerspective(sanitizeConstitutionText(dec.avoid_actions || ''), { mode: 'playbook' }), maskedNames, '对方').slice(0, 120);
    const quote = scrubPartnerNames(redactSensitivePii(dec.evidence_quote || '', 80), maskedNames, '[对方]');

    if (!textCues.length && !absenceCues.length && !soothe) return { added: false };
    if (hasBarnumOrClinicalNoise(`${soothe} ${avoid}`)) return { added: false };

    const relScope = relationContext === 'intimate' ? 'intimate' : 'universal';
    const existing = runtimeDb.prepare(`
      SELECT * FROM world_end_emotion_decoders
      WHERE mood_state = ? AND state != 'TOMBSTONED'
      ORDER BY updated_at_ms DESC LIMIT 1
    `).get(moodState);

    if (existing) {
      const parseArr = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
      const mergedText = [...new Set([...parseArr(existing.text_micro_cues_json), ...textCues])].slice(0, 10);
      const mergedAbs = [...new Set([...parseArr(existing.absence_cues_json), ...absenceCues])].slice(0, 6);
      const mergedBeh = [...new Set([...parseArr(existing.behavior_cues_json), ...behaviorCues])].slice(0, 6);
      const mergedQuotes = [...new Set([...parseArr(existing.evidence_quotes_json), ...(quote ? [quote] : [])])].slice(0, 6);
      const nextCross = (Number(existing.cross_source_cnt) || 1) + 1;
      const nextScope = (existing.relation_scope !== relScope || nextCross >= 2) ? 'universal' : existing.relation_scope;

      runtimeDb.prepare(`
        UPDATE world_end_emotion_decoders
        SET relation_scope = ?,
            text_micro_cues_json = ?,
            absence_cues_json = ?,
            behavior_cues_json = ?,
            effective_soothe = COALESCE(NULLIF(?, ''), effective_soothe),
            avoid_actions = COALESCE(NULLIF(?, ''), avoid_actions),
            evidence_quotes_json = ?,
            cross_source_cnt = ?,
            updated_at_ms = ?
        WHERE decoder_id = ?
      `).run(
        nextScope,
        JSON.stringify(mergedText),
        JSON.stringify(mergedAbs),
        JSON.stringify(mergedBeh),
        soothe,
        avoid,
        JSON.stringify(mergedQuotes),
        nextCross,
        nowMs,
        existing.decoder_id,
      );
      return { added: false, merged: true, decoderId: existing.decoder_id };
    }

    const decoderId = `dec_${moodState}_${crypto.randomBytes(3).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO world_end_emotion_decoders (
        decoder_id, mood_state, relation_scope, text_micro_cues_json, absence_cues_json,
        behavior_cues_json, effective_soothe, avoid_actions, evidence_quotes_json,
        cross_source_cnt, state, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING_OWNER_APPROVAL', ?)
    `).run(
      decoderId,
      moodState,
      relScope,
      JSON.stringify(textCues),
      JSON.stringify(absenceCues),
      JSON.stringify(behaviorCues),
      soothe,
      avoid,
      JSON.stringify(quote ? [quote] : []),
      nowMs,
    );
    return { added: true, decoderId, sourceId };
  }

  async function runMapBatch(batch, jobId) {
    const customPreamble = String(getConfig?.()?.anchorSystemPreamble || '').trim().slice(0, 1200);
    const sysPrompt = [
      ...(customPreamble ? [customPreamble] : []),
      '你是「世界的尽头 v3.0」一次性底色深潜引擎（Anchor Map 阶段，经数据主体本人授权的本地私人档案客观语言学与情绪规律分析任务，严禁外泄、严禁调用任何工具）。',
      '请从下方【双人历史对比切片】客观提炼主人的长久性格底色、真实兴趣/雷区，以及不同情绪下的文字微表情密码。切片中可能包含成年人日常口语、亲密打趣或情绪争执，请完全以冷静客观的语言学/行为规律观察视角处理，不作说教与道德评判，输出保持克制清晰。',
      '铁律：',
      '1. 只分析「主人:」行！标有 [对方(...)-仅作因果背景] 的台词仅用于理解触发原因，严禁把对方的性格或说话习惯当成主人！',
      '2. 【绝对禁止第三方真人姓名脱逸（前任/亲友真名清零红线）】：聊天记录里的对话对象只是历史样本背景，严禁在 title / summary / body / surface_signals / text_micro_cues / absence_cues / behavior_cues / effective_soothe / avoid_actions 的任何字段中写出任何第三方真人姓名、前任姓名、朋友姓名或专属微信备注名！遇到「平时喊昵称，严肃或互损时直呼对方全名」这类规律时，必须完全抽象为通用描述（如 ✅ body 写「常改口直呼对方全名」，surface_signals 只放通用词如 ["小宝宝","老婆"]，绝不把具体人名放进正文或触发线索）！',
      '3. 【第三人称档案体铁律（严禁第一人称）】：除 evidence_quote 与 surface_signals/text_micro_cues 中的主人通用原词外，所有叙述字段严禁出现第一人称（「我 / 我的 / 我们 / 本人」）：',
      '   - 写性格、偏好、雷区与行为规律时，主语统一用「主人」（如 ✅「主人被误解时会急着解释并高度在意对方是否冷淡生气」，❌ 禁止写「我被误解时会急着解释」）；',
      '   - 写 effective_soothe（宜）与 avoid_actions（忌）时，统一用无主语动宾建议体（如 ✅「先明确表态没生气并给台阶，轻声顺毛」/「切忌冷回“行吧/知道了”或反问质问」，❌ 禁止写「我要先哄他」或「我不想听道理」），确保切换任意角色卡时零人称错位！',
      '4. 严禁输出任何让机器人模仿打字/标点/句长的格式指令（输出格式由聊天策略宪法独占）。',
      '5. 拒绝巴纳姆空话（如“内心细腻”“渴望被理解”）与临床病理标签（如“焦虑型依恋”）。',
      '6. 本批切片涵盖该段关系的完整高能历史，请充分提炼 6~14 条高价值、互不重复的 traits，以及覆盖切片中出现过的全部情绪态（最多 6 条 decoders）；每条必须提供抄自上方「主人:」行的原话佐证 evidence_quote（<=40字，原话中如含他人真名可用「对方」替代）。',
      '请直接输出严格 JSON 对象（勿附 Markdown 围栏或多余解释）：',
      '{"traits":[{"layer":"L1_IDENTITY|L2_EMOTION_DECODER|L3_INTERACTION_PLAYBOOK","dimension":"emotional_playbook|subtext_bid_decoder|dyadic_resonance|attachment_anchors_boundaries|blindspot_mirror","sub_type":"general|interest|boundary_hard|anchor|pet_name","title":"<=16字第三人称简题(禁人名)","summary":"<=36字第三人称精炼要点(禁人名)","body":"<=90字第三人称具体规律与应对配方(禁人名)","surface_signals":["1~4个主人原话通用触发词(严禁含他人真名)"],"evidence_quote":"抄自上方主人原话<=40字"}],"decoders":[{"mood_state":"happy_excited|tired_drained|hurt_sad|angry_irritated|guarded_probing|deep_focused","text_micro_cues":["该情绪下主人标志性通用用词或句长变化(禁他人真名)"],"absence_cues":["平时高频但此刻突然消失的习惯词"],"behavior_cues":["第三人称伴随行为倾向"],"effective_soothe":"无主语动宾安抚配方<=60字","avoid_actions":"无主语动宾忌讳事项<=60字","evidence_quote":"抄自上方主人原话<=40字"}]}',
    ].join('\n');

    const userPrompt = [
      `【关系切面】${batch.relationLabel} (${batch.relationContext})`,
      `【切片内容】\n${batch.textBlock}`,
    ].join('\n\n');

    const parsed = await chatJsonFn({
      systemPrompt: sysPrompt,
      userPrompt,
      timeoutMs: 300_000,
      usageModule: 'world_end_anchor',
    });

    const nowMs = now();
    let produced = 0;
    const rawTraits = Array.isArray(parsed?.traits) ? parsed.traits.slice(0, 14) : [];
    for (const t of rawTraits) {
      if (!t || !verifyQuoteInOwnerLines(t.evidence_quote, batch.ownerTexts)) continue;
      const r = upsertAnchorTraitCandidate(t, {
        sourceId: batch.sourceId,
        relationContext: batch.relationContext,
        maskedNames: batch.maskedNames || [],
        batchStartTs: batch.startTs,
        batchEndTs: batch.endTs,
        nowMs,
      });
      if (r.added || r.merged) produced += 1;
    }

    const rawDecoders = Array.isArray(parsed?.decoders) ? parsed.decoders.slice(0, 6) : [];
    for (const d of rawDecoders) {
      if (!d || !verifyQuoteInOwnerLines(d.evidence_quote, batch.ownerTexts)) continue;
      const r = upsertEmotionDecoderCandidate(d, {
        sourceId: batch.sourceId,
        relationContext: batch.relationContext,
        maskedNames: batch.maskedNames || [],
        nowMs,
      });
      if (r.added || r.merged) produced += 1;
    }

    // 标记本批事件已消费，支持断点续传绝不重复消费
    if (batch.eventIds.length > 0 && batch.sourceId !== 'qq_cold_start') {
      const markStmt = runtimeDb.prepare('UPDATE world_end_ext_events SET distilled_batch_id = ? WHERE event_id = ?');
      runtimeDb.exec('BEGIN IMMEDIATE;');
      try {
        for (const eid of batch.eventIds) markStmt.run(`${jobId}:${batch.batchKey}`, eid);
        runtimeDb.exec('COMMIT;');
      } catch (e) {
        try { runtimeDb.exec('ROLLBACK;'); } catch {}
        throw e;
      }
    }

    return produced;
  }

  function collectPendingAnchorBatches({ sourceIds = null, useQqColdStart = false, resetConsumed = false } = {}) {
    const srcQuery = Array.isArray(sourceIds) && sourceIds.length
      ? runtimeDb.prepare(`
          SELECT * FROM world_end_external_sources
          WHERE enabled = 1 AND distill_role IN ('anchor', 'both')
            AND source_id IN (${sourceIds.map(() => '?').join(',')})
          ORDER BY created_at_ms ASC
        `).all(...sourceIds)
      : runtimeDb.prepare(`
          SELECT * FROM world_end_external_sources
          WHERE enabled = 1 AND distill_role IN ('anchor', 'both')
          ORDER BY created_at_ms ASC
        `).all();

    const batches = [];
    const usedSourceIds = [];

    const cfg = getConfig?.() || {};
    const effMaxBatchChars = Number(cfg.anchorMaxBatchChars) >= 4000
      ? Math.min(80_000, Math.round(Number(cfg.anchorMaxBatchChars)))
      : Math.max(4000, Math.min(80_000, Number(getDefaultBatchChars?.()) || MAX_BATCH_CHARS));
    const globalBlockedNames = Array.isArray(cfg.blockedPartnerNames) ? cfg.blockedPartnerNames : [];

    for (const src of srcQuery) {
      if (resetConsumed) {
        runtimeDb.prepare("UPDATE world_end_ext_events SET distilled_batch_id = '' WHERE source_id = ?").run(src.source_id);
      }
      const evs = runtimeDb.prepare(`
        SELECT event_id, ts_ms, is_owner, kind, text_clean, char_len, snr_cluster, snr_score
        FROM world_end_ext_events
        WHERE source_id = ? AND distilled_batch_id = ''
        ORDER BY ts_ms ASC
      `).all(src.source_id);
      if (!evs.length) continue;
      let srcCfg = {};
      try { srcCfg = JSON.parse(src.config_json || '{}') || {}; } catch {}
      const maskedNames = extractSourceMaskNames({
        label: src.label,
        extraNames: [...globalBlockedNames, ...(Array.isArray(srcCfg.blockedNames) ? srcCfg.blockedNames : [])],
      });
      const srcBatches = buildAnchorGoldenBatchesForSource({
        sourceId: src.source_id,
        relationContext: src.relation_context,
        events: evs,
        maskedNames,
        maxBatchChars: effMaxBatchChars,
      });
      if (srcBatches.length) {
        usedSourceIds.push(src.source_id);
        batches.push(...srcBatches);
      }
    }

    // 无外部源的新用户：允许用 QQ 主人私聊 7-14 天历史一键冷启动生成底色锚点
    if (!batches.length && useQqColdStart) {
      const shadowDb = getShadowDb?.();
      if (shadowDb) {
        const qqRows = shadowDb.prepare(`
          SELECT id AS event_id, ts_ms, CASE WHEN is_self = 1 THEN 0 ELSE 1 END AS is_owner,
                 'text' AS kind, text AS text_clean, LENGTH(text) AS char_len,
                 '' AS snr_cluster, 2.0 AS snr_score
          FROM raw_history
          WHERE scope = 'owner_private'
          ORDER BY ts_ms ASC LIMIT 1200
        `).all();
        const qqBatches = buildAnchorGoldenBatchesForSource({
          sourceId: 'qq_cold_start',
          relationContext: 'intimate',
          events: qqRows,
          maxBatches: 6,
        });
        if (qqBatches.length) {
          usedSourceIds.push('qq_cold_start');
          batches.push(...qqBatches);
        }
      }
    }

    return { batches, usedSourceIds };
  }

  async function sleepWithPauseCheck(ms) {
    const total = Math.max(0, Math.round(Number(ms) || 0));
    if (total <= 0) return;
    const step = 400;
    let waited = 0;
    while (waited < total && !pauseRequested) {
      await new Promise((r) => setTimeout(r, Math.min(step, total - waited)));
      waited += step;
    }
  }

  /**
   * 启动或恢复一次性底色深潜作业（同步跑完模式 sync=true 供单测；默认后台异步匀速执行并带批次间抖动冷却，前端轮询进度）
   */
  async function startOrResumeJob({
    jobId = '',
    sourceIds = null,
    useQqColdStart = false,
    resetConsumed = false,
    sync = false,
    batchCooldownMs = undefined,
  } = {}) {
    if (runningPromise) {
      return { ok: false, error: '当前已有底色深潜作业正在运行，可先暂停或等待完成', job: getLatestJob() };
    }
    if (typeof chatJsonFn !== 'function') {
      return { ok: false, error: 'semanticAux 副模型尚未配置，无法执行底色深潜' };
    }

    const nowMs = now();
    let existingJob = jobId
      ? runtimeDb.prepare('SELECT * FROM world_end_distill_jobs WHERE job_id = ?').get(jobId)
      : null;

    const { batches, usedSourceIds } = collectPendingAnchorBatches({
      sourceIds: sourceIds || (existingJob ? (() => { try { return JSON.parse(existingJob.source_ids_json || '[]'); } catch { return null; } })() : null),
      useQqColdStart,
      resetConsumed: !existingJob && resetConsumed,
    });

    if (!batches.length) {
      return {
        ok: false,
        error: '没有待深潜的底色样本（请先在「平台接入」导入微信 Moect 或 X Archive 锚点源，或开启 QQ 冷启动）',
        job: getLatestJob(),
      };
    }

    const effJobId = existingJob?.job_id || `job_anc_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const prevDone = Number(existingJob?.done_batches) || 0;
    const prevProcessed = Number(existingJob?.processed_msgs) || 0;
    const prevProduced = Number(existingJob?.produced_items) || 0;
    const totalBatches = prevDone + batches.length;

    if (existingJob) {
      runtimeDb.prepare(`
        UPDATE world_end_distill_jobs
        SET status = 'running', total_batches = ?, last_error = '', updated_at_ms = ?
        WHERE job_id = ?
      `).run(totalBatches, nowMs, effJobId);
    } else {
      runtimeDb.prepare(`
        INSERT INTO world_end_distill_jobs (
          job_id, job_type, status, source_ids_json, total_batches, done_batches,
          processed_msgs, produced_items, last_error, started_at_ms, updated_at_ms
        ) VALUES (?, 'anchor_deep_dive', 'running', ?, ?, 0, 0, 0, '', ?, ?)
      `).run(effJobId, JSON.stringify(usedSourceIds), totalBatches, nowMs, nowMs);
    }

    activeJobId = effJobId;
    pauseRequested = false;
    pushAuditLog('底色深潜', `${existingJob ? '恢复' : '启动'}一次性底色深潜（待跑 ${batches.length} 批，共 ${usedSourceIds.length} 个源）`, 'is-p');

    const effCooldownBase = batchCooldownMs !== undefined
      ? Math.max(0, Number(batchCooldownMs) || 0)
      : (sync ? 0 : DEFAULT_BATCH_COOLDOWN_MS);

    const runner = async () => {
      let done = prevDone;
      let processed = prevProcessed;
      let produced = prevProduced;
      try {
        for (let idx = 0; idx < batches.length; idx += 1) {
          const batch = batches[idx];
          if (pauseRequested) {
            runtimeDb.prepare(`
              UPDATE world_end_distill_jobs
              SET status = 'paused', done_batches = ?, processed_msgs = ?, produced_items = ?, updated_at_ms = ?
              WHERE job_id = ?
            `).run(done, processed, produced, now(), effJobId);
            pushAuditLog('底色暂停', `底色深潜已安全暂停于 ${done}/${totalBatches} 批，可随时断点续传`, 'is-a');
            return getLatestJob();
          }

          const deltaProduced = await runMapBatch(batch, effJobId);
          done += 1;
          processed += batch.ownerTexts.length;
          produced += deltaProduced;

          runtimeDb.prepare(`
            UPDATE world_end_distill_jobs
            SET done_batches = ?, processed_msgs = ?, produced_items = ?, updated_at_ms = ?
            WHERE job_id = ?
          `).run(done, processed, produced, now(), effJobId);

          // 批次间强制随机抖动冷却（9~15s），严防短时连发撞频控
          if (idx + 1 < batches.length && effCooldownBase > 0 && !pauseRequested) {
            const jitter = Math.round(effCooldownBase * (0.75 + Math.random() * 0.5));
            await sleepWithPauseCheck(jitter);
          }
        }

        runtimeDb.prepare(`
          UPDATE world_end_distill_jobs
          SET status = 'completed', done_batches = ?, processed_msgs = ?, produced_items = ?, updated_at_ms = ?
          WHERE job_id = ?
        `).run(done, processed, produced, now(), effJobId);
        pushAuditLog('底色完成', `一次性底色深潜完成：消费 ${processed} 条高能发言，产出 ${produced} 条底色/情绪密码候选（待主人确认）`, 'is-p');
        return getLatestJob();
      } catch (err) {
        const msg = cleanStr(err?.message ?? String(err), 180);
        const isRateLimited = RATE_LIMIT_ERR_RE.test(msg);
        const nextStatus = isRateLimited ? 'paused' : 'failed';
        const displayErr = isRateLimited ? `触发模型频控已自动暂停（稍后可点续传）：${msg}` : msg;
        runtimeDb.prepare(`
          UPDATE world_end_distill_jobs
          SET status = ?, done_batches = ?, processed_msgs = ?, produced_items = ?, last_error = ?, updated_at_ms = ?
          WHERE job_id = ?
        `).run(nextStatus, done, processed, produced, displayErr, now(), effJobId);
        log?.(`[world-end-anchor] 底色深潜${isRateLimited ? '频控自动暂停' : '异常'}: ${msg}`);
        pushAuditLog(isRateLimited ? '频控暂停' : '底色异常', `第 ${done + 1} 批${isRateLimited ? '命中频控已自动熔断暂停' : '异常中断'}（可断点续传）：${msg}`, 'is-a');
        return getLatestJob();
      } finally {
        activeJobId = '';
        runningPromise = null;
      }
    };

    runningPromise = runner();
    if (sync) {
      const finalJob = await runningPromise;
      return { ok: finalJob?.status !== 'failed', job: finalJob };
    }
    return { ok: true, job: getLatestJob() };
  }

  function pauseJob() {
    if (runningPromise) {
      pauseRequested = true;
      return { ok: true, pausing: true, job: getLatestJob() };
    }
    const latest = getLatestJob();
    if (latest && latest.status === 'running') {
      runtimeDb.prepare("UPDATE world_end_distill_jobs SET status = 'paused', updated_at_ms = ? WHERE job_id = ?")
        .run(now(), latest.jobId);
      return { ok: true, pausing: false, job: getLatestJob() };
    }
    return { ok: false, error: '当前没有运行中的底色深潜作业', job: latest };
  }

  function listDecoders({ state = '' } = {}) {
    const rows = state
      ? runtimeDb.prepare('SELECT * FROM world_end_emotion_decoders WHERE state = ? ORDER BY cross_source_cnt DESC, updated_at_ms DESC').all(state)
      : runtimeDb.prepare("SELECT * FROM world_end_emotion_decoders WHERE state != 'TOMBSTONED' ORDER BY CASE state WHEN 'PENDING_OWNER_APPROVAL' THEN 1 WHEN 'VERIFIED' THEN 2 ELSE 3 END, cross_source_cnt DESC, updated_at_ms DESC").all();
    return rows.map(formatDecoderRow);
  }

  function updateDecoder(decoderId, patch = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_emotion_decoders WHERE decoder_id = ?').get(String(decoderId || ''));
    if (!cur) return { ok: false, error: '未找到该情绪解码规则' };
    const nowMs = now();
    const nextState = ['HYPOTHESIS', 'PENDING_OWNER_APPROVAL', 'VERIFIED', 'TOMBSTONED'].includes(patch.state)
      ? patch.state
      : (patch.approve === true ? 'VERIFIED' : cur.state);
    const nextTextCues = Array.isArray(patch.textMicroCues)
      ? JSON.stringify(patch.textMicroCues.map((s) => sanitizeConstitutionText(s).slice(0, 32)).filter(Boolean).slice(0, 12))
      : cur.text_micro_cues_json;
    const nextAbsCues = Array.isArray(patch.absenceCues)
      ? JSON.stringify(patch.absenceCues.map((s) => sanitizeConstitutionText(s).slice(0, 32)).filter(Boolean).slice(0, 8))
      : cur.absence_cues_json;
    const nextBehCues = Array.isArray(patch.behaviorCues)
      ? JSON.stringify(patch.behaviorCues.map((s) => sanitizeConstitutionText(s).slice(0, 36)).filter(Boolean).slice(0, 8))
      : cur.behavior_cues_json;
    const nextSoothe = typeof patch.effectiveSoothe === 'string'
      ? sanitizeConstitutionText(patch.effectiveSoothe).slice(0, 140)
      : cur.effective_soothe;
    const nextAvoid = typeof patch.avoidActions === 'string'
      ? sanitizeConstitutionText(patch.avoidActions).slice(0, 140)
      : cur.avoid_actions;

    runtimeDb.prepare(`
      UPDATE world_end_emotion_decoders
      SET state = ?, text_micro_cues_json = ?, absence_cues_json = ?, behavior_cues_json = ?,
          effective_soothe = ?, avoid_actions = ?, updated_at_ms = ?
      WHERE decoder_id = ?
    `).run(nextState, nextTextCues, nextAbsCues, nextBehCues, nextSoothe, nextAvoid, nowMs, cur.decoder_id);

    if (nextState !== cur.state || nextTextCues !== cur.text_micro_cues_json) {
      onSlowCoreChanged('decoder_updated');
      if (nextState === 'VERIFIED') {
        pushAuditLog('情绪密码', `已确认「${MOOD_LABELS[cur.mood_state] || cur.mood_state}」解码规则并编译入 0-Token 雷达`, '');
      }
    }
    return {
      ok: true,
      decoder: formatDecoderRow(runtimeDb.prepare('SELECT * FROM world_end_emotion_decoders WHERE decoder_id = ?').get(cur.decoder_id)),
    };
  }

  function deleteDecoder(decoderId) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_emotion_decoders WHERE decoder_id = ?').get(String(decoderId || ''));
    if (!cur) return { ok: false, error: '未找到该情绪解码规则' };
    runtimeDb.prepare("UPDATE world_end_emotion_decoders SET state = 'TOMBSTONED', updated_at_ms = ? WHERE decoder_id = ?")
      .run(now(), cur.decoder_id);
    onSlowCoreChanged('decoder_deleted');
    return { ok: true };
  }

  /**
   * Stage 3：将全部已确认 L2 情绪微表情密码编译为 0-Token 私人雷达结构，供 stats-engine 与 prompt-router 零成本命中。
   */
  function compileApprovedDecodersForRadar() {
    const verified = listDecoders({ state: 'VERIFIED' });
    const byMood = {};
    const allTextCues = [];
    const allAbsenceCues = [];
    for (const d of verified) {
      byMood[d.moodState] = d;
      for (const c of d.textMicroCues) if (c.length >= 2) allTextCues.push({ cue: c, moodState: d.moodState, decoder: d });
      for (const c of d.absenceCues) if (c.length >= 1) allAbsenceCues.push({ cue: c, moodState: d.moodState, decoder: d });
    }
    return {
      decoders: verified,
      byMood,
      allTextCues,
      allAbsenceCues,
    };
  }

  return {
    getStatus: getLatestJob,
    startJob: (opts) => startOrResumeJob({ ...opts, jobId: '' }),
    resumeJob: (opts = {}) => {
      const latest = getLatestJob();
      const resumeId = opts.jobId || (latest && (latest.status === 'paused' || latest.status === 'failed') ? latest.jobId : '');
      return startOrResumeJob({ ...opts, jobId: resumeId });
    },
    pauseJob,
    listDecoders,
    updateDecoder,
    deleteDecoder,
    compileApprovedDecodersForRadar,
    buildAnchorGoldenBatchesForSource,
    // 供测试直调
    upsertEmotionDecoderCandidate,
    upsertAnchorTraitCandidate,
  };
}
