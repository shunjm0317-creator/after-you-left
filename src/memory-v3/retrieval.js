/**
 * Memory V3 三路混合检索引擎 + 证据门控 + 防复读冷却 + 白盒召回诊断 (src/memory-v3/retrieval.js)
 *
 * 融合精华：
 * - Fail-Closed 物理 scope 前置（SQL 首行强制 WHERE scope = ?）
 * - 三路 RRF 融合：
 *     Ch1: 中文零单字 FTS5 BM25 (3:1 标题加权) + 短词同域 LIKE 兜底
 *     Ch2: 内存归一化 Float32Array 向量扫描（默认 0-Token 本地 128 维哈希向量，可选外接 Embedding 含 3 错 10m 熔断 + 私聊敏感禁外网）
 *     Ch3: 1/2/3 跳 4 视图有向 PPR 图扩散
 * - 证据分 C 与排序分 P 彻底解耦（dsh-fish-memory 饱和证据函数 + FadeMem 分类型拉伸指数衰减）
 * - 20m 卡片 / 10m 档案防复读冷却（仅实注登记，支持标题双词显式追问穿透）
 * - 整卡原子打包（私聊 900 tok / 群聊 450 tok，不拦腰截断）
 * - 白盒 recall_traces 记录每条候选的分项得分与标准原因码
 */
import crypto from 'node:crypto';
import {
  estTokens,
  isSafeForGroupSoftSandbox,
  oneLine,
  sanitizeForDisk,
  toBeijingDateParts,
} from './fs-safe.js';
import {
  blobToFloat32,
  buildQueryTerms,
  commonWordRarity,
  computeLocalHashEmbedding,
  cosineDot,
  extractEntities,
  isPureChitchat,
  LOCAL_EMBED_DIM,
} from './tokenizer.js';
import { runScopedDirectedPpr } from './graph-ppr.js';
import { withImmediateTx } from './dual-db.js';
import { applyMoodAndMmrPostRank, computeV3CardClarity } from './clarity-and-warmth.js';
import { computeCardContentHash, computeFadeAvailability } from './card-math.js';
export { computeFadeAvailability };
import { expandQueryWithRecentContext } from '../cat-memory-v20.js';

const RRF_K = 60;
const CARD_COOLDOWN_MS = 20 * 60_000;
const PROFILE_COOLDOWN_MS = 10 * 60_000;

/** 饱和证据分 C = s / (s + K)，与查询长度解耦，专卡相关性 */
function computeEvidenceScore(card, queryTerms, docFreqMap, totalDocs, rawQuery) {
  if (!queryTerms.length) return { C: 0, hitCount: 0, titleHitCount: 0 };
  const titleLower = String(card.title || '').toLowerCase();
  const bodyLower = String(card.body || '').toLowerCase();
  const normQ = String(rawQuery || '').trim().toLowerCase();

  let s = 0;
  let hitCount = 0;
  let titleHitCount = 0;
  const N = Math.max(2, totalDocs);

  for (const term of queryTerms) {
    const t = term.toLowerCase();
    const inTitle = titleLower.includes(t);
    const inBody = !inTitle && bodyLower.includes(t);
    if (!inTitle && !inBody) continue;
    hitCount += 1;
    if (inTitle) titleHitCount += 1;
    const df = docFreqMap.get(t) || 1;
    const idf = Math.min(1, Math.max(0.15, Math.log((N + 1) / (df + 1)) / Math.log((N + 1) / 2)));
    const commonR = commonWordRarity(t);
    const posWeight = inTitle ? 1.15 : 0.72;
    s += idf * (0.4 + 0.6 * commonR) * posWeight;
  }

  let C = s / (s + 0.75);
  if (normQ.length >= 4 && (titleLower.includes(normQ) || bodyLower.includes(normQ))) {
    C = Math.max(C, 0.88);
  }
  return { C: Number(C.toFixed(4)), hitCount, titleHitCount };
}

/** 检测时间词加成（只乘 P，绝不抬高证据门 C） */
function computeTimeWordBoost(rawQuery, eventTsMs, nowMs) {
  const q = String(rawQuery || '');
  const ageDays = (nowMs - Number(eventTsMs || nowMs)) / 86_400_000;
  if (/(?:今天|刚才|刚刚|早上|上午|中午|下午|今晚)/.test(q) && ageDays >= -0.2 && ageDays <= 1.2) return 1.32;
  if (/(?:昨天|昨晚)/.test(q) && ageDays >= 0.5 && ageDays <= 2.2) return 1.30;
  if (/(?:前天|前两天)/.test(q) && ageDays >= 1.5 && ageDays <= 3.5) return 1.25;
  if (/(?:上周|最近|前几天|这周|前阵子)/.test(q) && ageDays >= 0 && ageDays <= 10) return 1.20;
  // 近期轻量加成（小鲸鱼 2.0.1：越新越容易想起）
  if (ageDays >= 0 && ageDays <= 3) return 1.12;
  return 1.0;
}

/** 从 runtime.sqlite 读写 Embedding 3 错 10 分钟熔断器状态 */
export function getEmbeddingCircuitState(runtimeDb, nowMs = Date.now()) {
  try {
    const row = runtimeDb.prepare(`SELECT value_json FROM kv_state WHERE key = 'embedding_circuit'`).get();
    if (!row) return { open: false, failures: 0, openUntilMs: 0 };
    const st = JSON.parse(row.value_json);
    const open = Boolean(st.openUntilMs && nowMs < st.openUntilMs);
    return { open, failures: Number(st.failures) || 0, openUntilMs: Number(st.openUntilMs) || 0 };
  } catch {
    return { open: false, failures: 0, openUntilMs: 0 };
  }
}

export function recordEmbeddingCircuitResult(runtimeDb, ok, nowMs = Date.now()) {
  const cur = getEmbeddingCircuitState(runtimeDb, nowMs);
  const next = ok
    ? { failures: 0, openUntilMs: 0 }
    : (() => {
        const failures = cur.failures + 1;
        const openUntilMs = failures >= 3 ? nowMs + 10 * 60_000 : 0;
        return { failures, openUntilMs };
      })();
  runtimeDb.prepare(`
    INSERT INTO kv_state (key, value_json, updated_at_ms, expires_at_ms)
    VALUES ('embedding_circuit', ?, ?, NULL)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at_ms=excluded.updated_at_ms
  `).run(JSON.stringify(next), nowMs);
  return { open: Boolean(next.openUntilMs && nowMs < next.openUntilMs), ...next };
}

/**
 * 执行统一混合召回（同步高速路径，0 LLM，默认 3~15ms）。
 * 可选传入外部 `queryEmbedding`（已做过熔断与隐私门控的 Float32Array）。
 */
export function recallUnified({
  shadowDb,
  runtimeDb,
  scope,
  sessionId = '',
  turnNo = 0,
  query = '',
  sourcePlatform = 'qq',
  budgetTokens = 900,
  limit = 6,
  includeSuperseded = false,
  excludeL0 = false,
  bypassCooldown = false,
  disableExternalEmbeddingForOwnerPrivate = true,
  externalQueryVec = null,
  externalModelId = '',
  recentContext = null,
  moodValence = 0,
  recordTrace = true,
  nowMs = Date.now(),
} = {}) {
  const t0 = performance.now();
  const rawCleanQuery = oneLine(query, 320);
  const cleanQuery = recentContext
    ? oneLine(expandQueryWithRecentContext(rawCleanQuery, Array.isArray(recentContext) ? recentContext : [String(recentContext)]), 360)
    : rawCleanQuery;
  const effectiveBudget = Math.max(180, Math.round(Number(budgetTokens) || (scope === 'owner_private' ? 900 : 450)));
  const traceCandidates = [];

  const saveTrace = (routeUsed, usedTokens, queryTerms) => {
    if (!recordTrace) return null;
    const traceId = `tr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    try {
      runtimeDb.prepare(`
        INSERT INTO recall_traces (trace_id, session_id, turn_no, scope, query_text, query_tokens_json, route_used, budget_tokens, used_tokens, latency_ms, candidates_json, created_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        traceId,
        String(sessionId || scope),
        Number(turnNo) || 0,
        scope,
        sanitizeForDisk(cleanQuery).slice(0, 200),
        JSON.stringify(queryTerms || []),
        routeUsed,
        effectiveBudget,
        usedTokens,
        latencyMs,
        JSON.stringify(traceCandidates.slice(0, 30)),
        nowMs,
      );
      // 环形保留最近 1000 条诊断日志
      runtimeDb.prepare(`
        DELETE FROM recall_traces WHERE trace_id IN (
          SELECT trace_id FROM recall_traces ORDER BY created_at_ms DESC LIMIT -1 OFFSET 1000
        )
      `).run();
    } catch {}
    return { traceId, latencyMs, routeUsed };
  };

  // 1. 始终扫描临期/到期约定（有截止期优先且超过 72h 自动退场；无期限仅保留近 3 天内最新条目防旧话霸屏）
  const duePromises = shadowDb.prepare(`
    SELECT * FROM promises
    WHERE scope = ? AND status IN ('open','reminded')
      AND (
        (due_at_ms IS NOT NULL AND due_at_ms <= ? + 86400000 AND due_at_ms >= ? - 259200000)
        OR (due_at_ms IS NULL AND created_at_ms >= ? - 259200000)
      )
    ORDER BY CASE WHEN due_at_ms IS NOT NULL THEN 0 ELSE 1 END ASC,
      CASE WHEN due_at_ms IS NOT NULL THEN due_at_ms ELSE -created_at_ms END ASC
    LIMIT 4
  `).all(scope, nowMs, nowMs, nowMs);

  // 2. 纯闲聊短句跳过重检索（0-Token 省开销，但仍返回到期约定与当日热区最新 1 块供衔接）
  if (!cleanQuery || isPureChitchat(cleanQuery)) {
    const todayStr = toBeijingDateParts(nowMs).dateStr;
    const latestHot = shadowDb.prepare(`
      SELECT * FROM today_hot_chunks WHERE scope = ? AND date_str = ?
      ORDER BY ended_at_ms DESC LIMIT 1
    `).all(scope, todayStr);
    const tr = saveTrace('skipped_chitchat', 0, []);
    return {
      scope,
      query: cleanQuery,
      routeUsed: 'skipped_chitchat',
      cards: [],
      hotChunks: latestHot,
      selfFacts: [],
      duePromises,
      usedTokens: 0,
      budgetTokens: effectiveBudget,
      traceId: tr?.traceId || null,
      latencyMs: tr?.latencyMs || 0,
      candidates: traceCandidates,
    };
  }

  const { terms: queryTerms, ftsMatch } = buildQueryTerms(cleanQuery, { maxTerms: 16, expandSynonyms: true });
  const queryEntities = extractEntities(cleanQuery);

  // 加载墓碑集（按 scope 过滤）
  const tombRows = runtimeDb.prepare('SELECT text_hash FROM tombstones WHERE scope = ?').all(scope);
  const tombHashes = new Set(tombRows.map((r) => r.text_hash));

  // 加载当前会话 20m 防复读冷却表
  const cooldownMap = new Map();
  if (!bypassCooldown && sessionId) {
    const cdRows = runtimeDb.prepare(`
      SELECT entity_type, entity_id, cooldown_until_ms FROM injection_cooldowns
      WHERE session_id = ? AND cooldown_until_ms > ?
    `).all(sessionId, nowMs);
    for (const r of cdRows) {
      cooldownMap.set(`${r.entity_type}:${r.entity_id}`, r.cooldown_until_ms);
    }
  }

  // ── Channel 1: Fail-Closed FTS5 BM25 (3:1 title/body) + 同域 LIKE 兜底 ──
  const bm25RankMap = new Map();
  const cardById = new Map();
  const statusFilter = includeSuperseded
    ? `c.lifecycle_status IN ('active','dormant','superseded')`
    : `c.lifecycle_status IN ('active','dormant')`;
  const visFilter = scope.startsWith('group:')
    ? `AND c.visibility != 'private'`
    : (scope === 'owner_private' ? `AND (c.visibility != 'scope_only' OR c.source_platform = ?)` : '');
  const tierFilter = excludeL0 ? `AND c.tier != 'L0'` : '';

  const runCardQuery = (sql, params) => shadowDb.prepare(sql).all(...params);

  let bm25Rows = [];
  if (ftsMatch) {
    try {
      const baseParams = scope === 'owner_private'
        ? [scope, ftsMatch, sourcePlatform]
        : [scope, ftsMatch];
      bm25Rows = runCardQuery(`
        SELECT c.*, bm25(memory_fts, 3.0, 1.0) AS bm25_raw
        FROM memory_fts
        JOIN memory_cards c ON c.id = memory_fts.card_id
        WHERE c.scope = ? AND memory_fts MATCH ? AND ${statusFilter} ${visFilter} ${tierFilter}
        ORDER BY bm25_raw ASC
        LIMIT 28
      `, baseParams);
    } catch {}
  }

  let routeUsed = 'rrf_hybrid';
  // 短查询或 FTS5 0 命中走同域 LIKE 兜底
  if (bm25Rows.length === 0 && cleanQuery.length >= 2) {
    const likePat = `%${cleanQuery.slice(0, 16).replace(/[%_]/g, '')}%`;
    const baseParams = scope === 'owner_private'
      ? [scope, likePat, likePat, sourcePlatform]
      : [scope, likePat, likePat];
    bm25Rows = runCardQuery(`
      SELECT c.*, -1.0 AS bm25_raw
      FROM memory_cards c
      WHERE c.scope = ? AND (c.title LIKE ? OR c.body LIKE ?) AND ${statusFilter} ${visFilter} ${tierFilter}
      ORDER BY c.importance DESC, c.last_referenced_ms DESC
      LIMIT 16
    `, baseParams);
    if (bm25Rows.length > 0) routeUsed = 'like_fallback';
  }

  bm25Rows.forEach((row, idx) => {
    bm25RankMap.set(row.id, idx + 1);
    cardById.set(row.id, row);
  });

  // ── Channel 2: 内存归一化 Float32Array 向量检索（含熔断与私聊敏感保护） ──
  const circuit = getEmbeddingCircuitState(runtimeDb, nowMs);
  const useExternalVec = Boolean(
    externalQueryVec
    && externalModelId
    && !circuit.open
    && !(scope === 'owner_private' && disableExternalEmbeddingForOwnerPrivate),
  );
  if (circuit.open && externalModelId) routeUsed = 'bm25_only_circuit_open';
  else if (scope === 'owner_private' && disableExternalEmbeddingForOwnerPrivate && externalModelId) {
    routeUsed = 'bm25_only_owner_privacy';
  }

  const targetModel = useExternalVec ? externalModelId : 'local-hash-128';
  const qVec = useExternalVec ? externalQueryVec : computeLocalHashEmbedding(cleanQuery, LOCAL_EMBED_DIM);
  const vecRankMap = new Map();
  const vecSimMap = new Map();

  const embRows = shadowDb.prepare(`
    SELECT e.card_id, e.vec_blob, c.privacy_sensitive
    FROM card_embeddings e
    JOIN memory_cards c ON c.id = e.card_id
    WHERE e.scope = ? AND e.model_id = ? AND ${statusFilter} ${tierFilter}
  `).all(scope, targetModel);

  const vecHits = [];
  for (const r of embRows) {
    // 敏感卡片严禁参与外网向量匹配
    if (useExternalVec && r.privacy_sensitive === 1) continue;
    const vec = blobToFloat32(r.vec_blob);
    const sim = cosineDot(qVec, vec);
    if (sim > 0.18) vecHits.push({ id: r.card_id, sim });
  }
  vecHits.sort((a, b) => b.sim - a.sim);
  vecHits.slice(0, 24).forEach((h, idx) => {
    vecRankMap.set(h.id, idx + 1);
    vecSimMap.set(h.id, Number(h.sim.toFixed(4)));
  });

  // ── Channel 3: 1/2/3 跳有向 PPR 图扩散 ──
  const pprSeeds = new Map();
  bm25Rows.slice(0, 8).forEach((row, idx) => {
    pprSeeds.set(row.id, 1 / (1 + idx));
  });
  vecHits.slice(0, 4).forEach((h, idx) => {
    pprSeeds.set(h.id, (pprSeeds.get(h.id) || 0) + 0.6 / (1 + idx));
  });

  const pprRes = runScopedDirectedPpr(shadowDb, {
    scope,
    seedCardWeights: pprSeeds,
    queryEntities,
    queryText: cleanQuery,
    steps: 6,
    alpha: 0.50,
    maxResults: 28,
  });
  const pprRankMap = new Map();
  let pprIdx = 0;
  for (const id of pprRes.scores.keys()) {
    pprIdx += 1;
    pprRankMap.set(id, pprIdx);
  }

  // 水化所有候选卡
  const candidateIds = new Set([...bm25RankMap.keys(), ...vecRankMap.keys(), ...pprRankMap.keys()]);
  const missingIds = Array.from(candidateIds).filter((id) => !cardById.has(id));
  if (missingIds.length > 0) {
    const placeholders = missingIds.map(() => '?').join(',');
    const extraParams = scope === 'owner_private'
      ? [scope, ...missingIds, sourcePlatform]
      : [scope, ...missingIds];
    const extraRows = shadowDb.prepare(`
      SELECT c.* FROM memory_cards c
      WHERE c.scope = ? AND c.id IN (${placeholders}) AND ${statusFilter} ${visFilter} ${tierFilter}
    `).all(...extraParams);
    for (const r of extraRows) cardById.set(r.id, r);
  }

  // 计算库内总条数与词频（用于三层稀有度证据分 C）
  const totalDocs = Number(shadowDb.prepare(`SELECT COUNT(*) AS n FROM memory_cards WHERE scope = ? AND lifecycle_status IN ('active','dormant')`).get(scope)?.n) || 1;
  const docFreqMap = new Map();
  for (const t of queryTerms) {
    let df = 0;
    const tl = t.toLowerCase();
    for (const c of cardById.values()) {
      if (String(c.title || '').toLowerCase().includes(tl) || String(c.body || '').toLowerCase().includes(tl)) df += 1;
    }
    docFreqMap.set(tl, Math.max(1, df));
  }

  // ── RRF + 证据分 C + FadeMem 衰减 复合打分 ──
  const scoredCards = [];
  for (const id of candidateIds) {
    const card = cardById.get(id);
    if (!card) continue;

    // 墓碑拦截
    const normHash = crypto.createHash('sha256').update(`${card.title} ${card.body}`.toLowerCase().trim()).digest('hex');
    if (tombHashes.has(normHash)) {
      traceCandidates.push({ id, title: card.title, tier: card.tier, score: 0, status: 'TOMBSTONED' });
      continue;
    }

    const rBm25 = bm25RankMap.get(id);
    const rVec = vecRankMap.get(id);
    const rPpr = pprRankMap.get(id);
    const pprScore = pprRes.scores.get(id) || 0;
    const hop = pprRes.hopMap.get(id) ?? (rBm25 ? 0 : 1);

    const rrf = (rBm25 ? 1.0 / (RRF_K + rBm25) : 0)
      + (rVec ? 0.85 / (RRF_K + rVec) : 0)
      + (rPpr ? 0.80 / (RRF_K + rPpr) : 0);

    const { C: lexC, hitCount, titleHitCount } = computeEvidenceScore(card, queryTerms, docFreqMap, totalDocs, cleanQuery);
    const vecSim = vecSimMap.get(id) || 0;
    // 多跳 PPR 邻居（1/2/3 跳凹函数平滑）或高相似向量允许提供补充证据分，同时过滤弱游走噪声
    const pprEvidence = pprScore > 0 ? Math.min(0.68, Math.pow(pprScore, 0.38) * 0.65) : 0;
    const effectiveC = Math.max(lexC, vecSim * 0.82, pprEvidence);

    if (effectiveC < 0.22 && !rBm25) {
      traceCandidates.push({
        id, title: card.title, tier: card.tier, hop, C: effectiveC, rrf: Number(rrf.toFixed(5)),
        status: 'DROPPED_BELOW_THRESHOLD',
      });
      continue;
    }

    const fadeA = computeFadeAvailability(card, nowMs);
    const timeBoost = computeTimeWordBoost(cleanQuery, card.event_ts_ms, nowMs);
    const qVal = Math.min(1, Math.max(0.1, Number(card.q_value ?? 0.65)));
    const imp = Math.min(1, Math.max(0.1, Number(card.importance ?? 0.6)));
    const supPenalty = card.lifecycle_status === 'superseded' ? 0.55 : 1.0;

    // 排序分 P 与证据分 C 严格解耦
    const P = rrf * (0.45 + 0.55 * effectiveC) * (0.50 + 0.50 * fadeA) * (0.40 + 0.60 * qVal) * (0.65 + 0.35 * imp) * timeBoost * supPenalty;

    // 20 分钟防复读冷却（仅 BM25 排第 1 且标题命中 >= 2 词可穿透）
    const inCooldown = cooldownMap.has(`card:${id}`);
    const canPenetrate = rBm25 === 1 && titleHitCount >= 2;
    if (inCooldown && !canPenetrate) {
      traceCandidates.push({
        id, title: card.title, tier: card.tier, hop, C: effectiveC, P: Number(P.toFixed(5)),
        status: 'BLOCKED_COOLDOWN_20M',
      });
      continue;
    }

    scoredCards.push({
      card,
      C: effectiveC,
      P,
      rrf,
      fadeA,
      hop,
      bm25Rank: rBm25 || null,
      vecSim,
      pprScore: Number(pprScore.toFixed(4)),
      hitCount,
      titleHitCount,
    });
  }

  const rankedCards = applyMoodAndMmrPostRank(scoredCards, { moodValence });

  // 动态条数分档（源自 dsh-fish-memory：高证据多给，低证据少给不硬凑）
  const topC = rankedCards[0]?.C || 0;
  const dynamicCap = topC >= 0.60 ? limit : (topC >= 0.45 ? Math.min(limit, 4) : (topC >= 0.32 ? Math.min(limit, 3) : Math.min(limit, 2)));

  // ── 同步检索当日热区 HOT 切片（0-Token 毫秒级当天召回，覆盖私聊与群聊） ──
  let hotHits = [];
  if (ftsMatch) {
    try {
      hotHits = shadowDb.prepare(`
        SELECT h.*, bm25(today_hot_fts, 2.5, 1.0) AS bm25_raw
        FROM today_hot_fts
        JOIN today_hot_chunks h ON h.chunk_id = today_hot_fts.chunk_id
        WHERE h.scope = ? AND today_hot_fts MATCH ?
        ORDER BY bm25_raw ASC, h.ended_at_ms DESC
        LIMIT 3
      `).all(scope, ftsMatch);
    } catch {}
  }
  if (hotHits.length === 0) {
    const todayStr = toBeijingDateParts(nowMs).dateStr;
    hotHits = shadowDb.prepare(`
      SELECT * FROM today_hot_chunks WHERE scope = ? AND date_str = ?
      ORDER BY ended_at_ms DESC LIMIT 2
    `).all(scope, todayStr);
  }

  // ── 自指词触发猫猫自述账本（self_facts_fts） ──
  let selfFacts = [];
  if (/(?:你之前说|你以前说|你喜欢|你讨厌|你不是说|你说过|你自己说|你爱吃|你平时)/i.test(cleanQuery) && ftsMatch) {
    try {
      selfFacts = shadowDb.prepare(`
        SELECT sf.* FROM self_facts_fts
        JOIN self_facts sf ON sf.fact_id = self_facts_fts.fact_id
        WHERE sf.status = 'active' AND (sf.scope = 'global_self' OR sf.scope = ?) AND self_facts_fts MATCH ?
        LIMIT 3
      `).all(scope, ftsMatch);
    } catch {}
  }

  // ── 整卡原子打包（先留出约定与热区预算，卡片绝不拦腰截断） ──
  let usedTokens = 0;
  const selectedPromises = [];
  for (const p of duePromises) {
    const cost = estTokens(p.subject) + 12;
    if (usedTokens + cost <= Math.min(180, effectiveBudget)) {
      selectedPromises.push(p);
      usedTokens += cost;
    }
  }

  const selectedHot = [];
  for (const h of hotHits) {
    if (!bypassCooldown && cooldownMap.has(`hot_chunk:${h.chunk_id}`)) continue;
    const cost = Math.min(220, Number(h.token_est) || estTokens(h.raw_excerpt || h.title_preview));
    if (usedTokens + cost <= effectiveBudget * 0.45 || selectedHot.length === 0) {
      selectedHot.push(h);
      usedTokens += cost;
      if (selectedHot.length >= 2) break;
    }
  }

  const selectedCards = [];
  for (const item of rankedCards) {
    const clarity = computeV3CardClarity(item.card, { fadeA: item.fadeA, nowMs });
    if (selectedCards.length >= dynamicCap) {
      traceCandidates.push({
        id: item.card.id, title: item.card.title, tier: item.card.tier, hop: item.hop,
        C: item.C, P: Number(item.P.toFixed(5)), clarity: clarity.level, status: 'DROPPED_LIMIT_CAP',
      });
      continue;
    }
    const cost = Math.max(20, Number(item.card.token_est) || estTokens(`${item.card.title}\n${item.card.body}`));
    if (selectedCards.length > 0 && usedTokens + cost > effectiveBudget) {
      traceCandidates.push({
        id: item.card.id, title: item.card.title, tier: item.card.tier, hop: item.hop,
        C: item.C, P: Number(item.P.toFixed(5)), clarity: clarity.level, cost, status: 'DROPPED_BUDGET_ATOMIC',
      });
      continue;
    }
    selectedCards.push({ ...item, clarity });
    usedTokens += cost;
    traceCandidates.push({
      id: item.card.id, title: item.card.title, tier: item.card.tier, hop: item.hop,
      C: item.C, P: Number(item.P.toFixed(5)), bm25Rank: item.bm25Rank, vecSim: item.vecSim,
      pprScore: item.pprScore, fadeA: Number(item.fadeA.toFixed(3)), clarity: clarity.level, cost, status: 'SELECTED',
    });
  }

  // 仅真正装入 Zone C 的卡片才登记 20m 冷却、刷新 last_referenced_at 并在命中 dormant 时自动唤醒
  if (selectedCards.length > 0 || selectedHot.length > 0) {
    const isoNow = new Date(nowMs).toISOString();
    withImmediateTx(shadowDb, () => {
      const wakeStmt = shadowDb.prepare(`
        UPDATE memory_cards
        SET last_referenced_at = ?, last_referenced_ms = ?,
            lifecycle_status = CASE WHEN lifecycle_status = 'dormant' THEN 'active' ELSE lifecycle_status END
        WHERE id = ?
      `);
      for (const it of selectedCards) wakeStmt.run(isoNow, nowMs, it.card.id);
    });
    if (sessionId && !bypassCooldown) {
      withImmediateTx(runtimeDb, () => {
        const cdStmt = runtimeDb.prepare(`
          INSERT INTO injection_cooldowns (session_id, entity_type, entity_id, last_injected_ms, inject_count, cooldown_until_ms, injected_hash, injected_title)
          VALUES (?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(session_id, entity_type, entity_id) DO UPDATE SET
            last_injected_ms=excluded.last_injected_ms,
            inject_count=injection_cooldowns.inject_count + 1,
            cooldown_until_ms=excluded.cooldown_until_ms,
            injected_hash=excluded.injected_hash,
            injected_title=excluded.injected_title
        `);
        for (const it of selectedCards) {
          cdStmt.run(sessionId, 'card', it.card.id, nowMs, nowMs + CARD_COOLDOWN_MS, computeCardContentHash(it.card), String(it.card.title || ''));
        }
        for (const h of selectedHot) {
          cdStmt.run(sessionId, 'hot_chunk', h.chunk_id, nowMs, nowMs + CARD_COOLDOWN_MS, '', '');
        }
      });
    }
  }

  const tr = saveTrace(routeUsed, usedTokens, queryTerms);
  return {
    scope,
    query: cleanQuery,
    queryTerms,
    routeUsed,
    pprRoute: pprRes.route,
    cards: selectedCards.map((x) => ({
      ...x.card,
      pinned: Boolean(Number(x.card.pinned) === 1 || x.card.pinned === true),
      first_era: Boolean(Number(x.card.first_era) === 1 || x.card.first_era === true),
      quote: x.card.quote || '',
      score: Number(x.P.toFixed(5)),
      evidenceC: x.C,
      hop: x.hop,
      bm25Rank: x.bm25Rank,
      vecSim: x.vecSim,
      pprScore: x.pprScore,
      fadeA: Number(x.fadeA.toFixed(3)),
      clarity: x.clarity,
    })),
    hotChunks: selectedHot,
    selfFacts,
    duePromises: selectedPromises,
    usedTokens,
    budgetTokens: effectiveBudget,
    traceId: tr?.traceId || null,
    latencyMs: tr?.latencyMs || 0,
    candidates: traceCandidates,
  };
}

/** 继承换窗前 20 分钟内的防复读冷却记录到新会话 */
export function inheritSessionCooldowns(runtimeDb, oldSessionId, newSessionId, nowMs = Date.now()) {
  if (!oldSessionId || !newSessionId || oldSessionId === newSessionId) return 0;
  let moved = 0;
  withImmediateTx(runtimeDb, () => {
    const rows = runtimeDb.prepare(`
      SELECT entity_type, entity_id, last_injected_ms, inject_count, cooldown_until_ms, injected_hash, injected_title
      FROM injection_cooldowns
      WHERE session_id = ? AND cooldown_until_ms > ?
    `).all(oldSessionId, nowMs);
    const ins = runtimeDb.prepare(`
      INSERT OR REPLACE INTO injection_cooldowns (session_id, entity_type, entity_id, last_injected_ms, inject_count, cooldown_until_ms, injected_hash, injected_title)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      ins.run(newSessionId, r.entity_type, r.entity_id, r.last_injected_ms, r.inject_count, r.cooldown_until_ms, r.injected_hash || '', r.injected_title || '');
      moved += 1;
    }
  });
  return moved;
}

/**
 * 群聊「软沙箱」安全日常背景召回（仅用于 buildPromptInjection 的软默契区块，不影响硬隔离 recallUnified）：
 * - 物理排除 privacy_sensitive=1 与 visibility='private' 的私聊卡片；
 * - 二次通过 isSafeForGroupSoftSandbox 排除亲密称呼/调情/真名/暗号/凭据；
 * - 最多返回 2 条非敏感日常背景，让群聊模型「心里有数但绝不说破」。
 */
export function recallOwnerSoftContextForGroup({
  shadowDb,
  query = '',
  nowMs = Date.now(),
  limit = 2,
} = {}) {
  const cleanQuery = String(query || '').trim();
  const maxItems = Math.max(1, Math.min(3, Number(limit) || 2));
  const out = [];
  const seen = new Set();

  if (cleanQuery && !isPureChitchat(cleanQuery)) {
    const { ftsMatch } = buildQueryTerms(cleanQuery, { maxTerms: 12, expandSynonyms: true });
    let rows = [];
    if (ftsMatch) {
      try {
        rows = shadowDb.prepare(`
          SELECT c.*, bm25(memory_fts, 3.0, 1.0) AS bm25_raw
          FROM memory_fts
          JOIN memory_cards c ON c.id = memory_fts.card_id
          WHERE c.scope = 'owner_private'
            AND memory_fts MATCH ?
            AND c.lifecycle_status IN ('active','dormant')
            AND c.privacy_sensitive = 0
          ORDER BY bm25_raw ASC
          LIMIT 12
        `).all(ftsMatch);
      } catch {}
    }
    if (!rows.length && cleanQuery.length >= 2) {
      const likePat = `%${cleanQuery.slice(0, 14).replace(/[%_]/g, '')}%`;
      try {
        rows = shadowDb.prepare(`
          SELECT c.*
          FROM memory_cards c
          WHERE c.scope = 'owner_private'
            AND (c.title LIKE ? OR c.body LIKE ?)
            AND c.lifecycle_status IN ('active','dormant')
            AND c.privacy_sensitive = 0
          ORDER BY c.importance DESC, c.last_referenced_ms DESC
          LIMIT 10
        `).all(likePat, likePat);
      } catch {}
    }
    for (const c of rows) {
      if (out.length >= maxItems) break;
      if (seen.has(c.id)) continue;
      if (!isSafeForGroupSoftSandbox(`${c.title || ''} ${c.body || ''}`)) continue;
      const lockedTag = shadowDb.prepare(`SELECT 1 FROM card_tags WHERE card_id = ? AND tag IN ('仅私聊','私密锁定') LIMIT 1`).get(c.id);
      if (lockedTag) continue;
      seen.add(c.id);
      out.push({ kind: 'card', id: c.id, date: c.event_date || '', text: String(c.body || c.title || '').trim() });
    }
  }

  // 若卡片未满，补最多 1 条今日私聊非敏感普通事件（不含群同步回流条）
  if (out.length < maxItems && cleanQuery) {
    try {
      const todayStr = toBeijingDateParts(nowMs).dateStr;
      const tlRows = shadowDb.prepare(`
        SELECT entry_id, time_str, summary FROM today_timeline
        WHERE scope = 'owner_private' AND date_str = ? AND source_kind != 'group_mirror'
        ORDER BY ts_ms DESC LIMIT 8
      `).all(todayStr);
      const qToks = buildQueryTerms(cleanQuery, { maxTerms: 8, expandSynonyms: false }).terms || [];
      for (const t of tlRows) {
        if (out.length >= maxItems) break;
        const s = String(t.summary || '').trim();
        if (!s || !isSafeForGroupSoftSandbox(s)) continue;
        const hit = qToks.length > 0 && qToks.some((tk) => tk.length >= 2 && s.toLowerCase().includes(tk.toLowerCase()));
        if (!hit) continue;
        out.push({ kind: 'timeline', id: t.entry_id, date: t.time_str || '', text: s });
      }
    } catch {}
  }

  return out;
}

/**
 * 独立公共流行梗冷库（scope = 'public_memes', tier = 'L2'）0-Token 被动秒懂召回：
 * - 物理与 owner_private 隔离，私聊与群聊均可安全只读检索；
 * - 绝不修改 last_referenced_ms 或触发 L1 提权，杜绝「被用户提一嘴就误判全网翻红」；
 * - 沉淀超过 60 天的老梗自动切换为低置信历史旧义提示，防止语用反讽漂移踩雷。
 */
export function recallPublicMemeL2({
  shadowDb,
  query = '',
  nowMs = Date.now(),
  limit = 2,
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!shadowDb || cleanQuery.length < 2) return [];
  const qLow = cleanQuery.toLowerCase();
  const maxItems = Math.max(1, Math.min(4, Number(limit) || 2));
  let rows = [];
  try {
    rows = shadowDb.prepare(`
      SELECT id, title, body, created_at_ms, event_ts_ms, last_referenced_ms
      FROM memory_cards
      WHERE scope = 'public_memes'
        AND tier = 'L2'
        AND lifecycle_status IN ('active', 'dormant')
        AND privacy_sensitive = 0
      ORDER BY last_referenced_ms DESC
      LIMIT 200
    `).all();
  } catch {
    return [];
  }

  const hits = [];
  for (const r of rows) {
    if (hits.length >= maxItems) break;
    const rawTitle = String(r.title || '').trim();
    const term = rawTitle.replace(/^流行梗[：:]\s*/, '').trim();
    if (!term || term.length < 2) continue;
    if (!qLow.includes(term.toLowerCase())) continue;

    const anchorTs = Number(r.event_ts_ms || r.created_at_ms || r.last_referenced_ms || nowMs);
    const ageDays = Math.max(0, (nowMs - anchorTs) / 86_400_000);
    const staleOldMeaning = ageDays > 60;
    const body = String(r.body || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    const promptLine = staleOldMeaning
      ? `- ${term}：${body}（历史旧义参考，已沉淀 ${Math.floor(ageDays)} 天，网络热词可能已变味或反讽，请结合对方当下语气自然领会，切勿生搬旧义或主动玩梗）`
      : `- ${term}：${body}（仅听懂即可，不主动续命）`;
    hits.push({
      id: r.id,
      term,
      body,
      ageDays: Math.round(ageDays * 10) / 10,
      staleOldMeaning,
      promptLine,
    });
  }
  return hits;
}

export { PROFILE_COOLDOWN_MS };
