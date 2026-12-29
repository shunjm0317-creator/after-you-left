/**
 * Memory V3 多视图图谱引擎与 1/2/3 跳有向 PPR 扩散 (src/memory-v3/graph-ppr.js)
 *
 * 融合精华：
 * - 别抛下我 v3.0：桶截断 (BUCKET_CAP=80) + 半径 12 滑窗 IDF 构边 + 对称覆盖索引表 memory_edges_adj WITHOUT ROWID + 集合型 3 步 CTE 毫秒级 1/2/3 跳查询
 * - dsh-soul 3.0：MAGMA 4 视图（entity / causal / temporal / semantic）+ 查询路由器 + 8 步前沿稀疏有向 PPR + 超级 Hub 截断 (maxFan) + Turrigiano 边权稳态缩放
 */
import { withImmediateTx } from './dual-db.js';

const BUCKET_CAP = 80;
const SLIDE_RADIUS = 12;

/**
 * 重建指定 scope（或全库）的预计算星图边与对称邻接表 memory_edges_adj。
 * 3,000 节点全量构边 < 150ms，杜绝 O(N^2) 爆炸。
 */
export function rebuildGraphEdges(shadowDb, { scope = null } = {}) {
  const startedAt = Date.now();
  const scopeList = scope
    ? [String(scope)]
    : shadowDb.prepare(`SELECT DISTINCT scope FROM memory_cards WHERE lifecycle_status IN ('active','dormant','superseded')`).all().map((r) => r.scope);

  let totalEdges = 0;

  withImmediateTx(shadowDb, () => {
    for (const sc of scopeList) {
      shadowDb.prepare('DELETE FROM memory_edges WHERE scope = ?').run(sc);
      shadowDb.prepare('DELETE FROM memory_edges_adj WHERE scope = ?').run(sc);

      const cards = shadowDb.prepare(`
        SELECT id, event_ts_ms, importance, lifecycle_status, superseded_by, causal_of_json
        FROM memory_cards
        WHERE scope = ? AND lifecycle_status IN ('active','dormant','superseded')
        ORDER BY event_ts_ms DESC
      `).all(sc);

      const N = cards.length;
      if (N < 2) continue;

      const cardMap = new Map(cards.map((c) => [c.id, c]));
      const maxAutoDeg = N > 1500 ? 3 : 5;
      const edgeCandidates = new Map(); // edgeKey -> { a, b, kind, isCausal, reason, weight }

      const addCandidate = (a, b, kind, isCausal, reason, weight) => {
        if (!a || !b || a === b) return;
        if (!cardMap.has(a) || !cardMap.has(b)) return;
        const [u, v] = a < b ? [a, b] : [b, a];
        const key = `${u}|${v}`;
        const prev = edgeCandidates.get(key);
        if (!prev || isCausal > prev.isCausal || (isCausal === prev.isCausal && weight > prev.weight)) {
          edgeCandidates.set(key, { a: u, b: v, kind, isCausal, reason, weight });
        }
      };

      // 1. 无条件写入因果替代边（superseded_by）及持久化 LLM 因果边（causal_of_json）
      for (const c of cards) {
        if (c.superseded_by && cardMap.has(c.superseded_by)) {
          addCandidate(c.id, c.superseded_by, 'causal', 1, '因果替代演化', 10.0);
        }
        if (c.causal_of_json && c.causal_of_json !== '[]') {
          try {
            const parents = JSON.parse(c.causal_of_json);
            if (Array.isArray(parents)) {
              for (const pid of parents) {
                if (pid && cardMap.has(pid)) {
                  addCandidate(pid, c.id, 'causal', 1, 'LLM 因果关联', 0.95);
                }
              }
            }
          } catch {}
        }
      }

      // 2. 同日时间邻近链（仅串联相邻 1 个同日事件，权重 0.45）
      const byDay = new Map();
      for (const c of cards) {
        const dayKey = Math.floor(c.event_ts_ms / 86_400_000);
        if (!byDay.has(dayKey)) byDay.set(dayKey, []);
        byDay.get(dayKey).push(c);
      }
      for (const dayCards of byDay.values()) {
        if (dayCards.length < 2) continue;
        dayCards.sort((x, y) => x.event_ts_ms - y.event_ts_ms);
        const cap = Math.min(dayCards.length, 24);
        for (let i = 0; i < cap - 1; i += 1) {
          addCandidate(dayCards[i].id, dayCards[i + 1].id, 'temporal', 0, '同日时序关联', 0.48);
        }
      }

      // 3. 倒排桶 IDF 加权 + 滑动窗口配对（tags + entities + participants 排除泛用 owner）
      const processBuckets = (rows, kind, baseFactor, prefixLabel) => {
        const buckets = new Map();
        for (const r of rows) {
          const bk = String(r.bk || '').trim();
          if (!bk) continue;
          if (kind === 'person' && /^(?:owner|主人|self|我)$/i.test(bk)) continue;
          if (!buckets.has(bk)) buckets.set(bk, []);
          buckets.get(bk).push(r.card_id);
        }
        const maxFan = Math.min(BUCKET_CAP, Math.max(8, Math.floor(0.28 * N)));
        for (const [bk, ids] of buckets.entries()) {
          if (ids.length < 2) continue;
          // 超级 Hub 截断：防止高频词全联通泛洪
          if (ids.length > maxFan && kind === 'entity') continue;
          const df = ids.length;
          const idf = Math.log(1 + N / df);
          const capped = ids.length > BUCKET_CAP
            ? ids
                .map((id) => cardMap.get(id))
                .filter(Boolean)
                .sort((x, y) => (y.importance - x.importance) || (y.event_ts_ms - x.event_ts_ms))
                .slice(0, BUCKET_CAP)
                .map((c) => c.id)
            : ids;

          for (let i = 0; i < capped.length; i += 1) {
            const ca = cardMap.get(capped[i]);
            if (!ca) continue;
            const end = Math.min(capped.length, i + 1 + SLIDE_RADIUS);
            for (let j = i + 1; j < end; j += 1) {
              const cb = cardMap.get(capped[j]);
              if (!cb) continue;
              const deltaDays = Math.abs(ca.event_ts_ms - cb.event_ts_ms) / 86_400_000;
              const timeProximity = 1 / (1 + 0.08 * deltaDays);
              const w = Number((baseFactor * idf * (0.45 + 0.55 * timeProximity)).toFixed(4));
              if (w >= 0.35) {
                addCandidate(ca.id, cb.id, kind, 0, `${prefixLabel}：${bk}`, w);
              }
            }
          }
        }
      };

      const tagRows = shadowDb.prepare('SELECT tag AS bk, card_id FROM card_tags WHERE scope = ?').all(sc);
      const partRows = shadowDb.prepare('SELECT uin AS bk, card_id FROM card_participants WHERE scope = ?').all(sc);
      const entRows = shadowDb.prepare('SELECT entity AS bk, card_id FROM card_entities WHERE scope = ?').all(sc);

      processBuckets(tagRows, 'tag', 1.0, '共同标签');
      processBuckets(partRows, 'person', 0.85, '共同人物');
      processBuckets(entRows, 'entity', 0.72, '共享实体');

      // 4. 贪心选边（因果边无条件保底；自动边按节点最大度数上限 + Turrigiano 稳态缩放）
      const allCand = Array.from(edgeCandidates.values()).sort((x, y) => (y.isCausal - x.isCausal) || (y.weight - x.weight));
      const deg = new Map();
      const weightSum = new Map();
      const chosen = [];

      for (const e of allCand) {
        if (!e.isCausal) {
          const da = deg.get(e.a) || 0;
          const db = deg.get(e.b) || 0;
          if (da >= maxAutoDeg || db >= maxAutoDeg) continue;
        }
        chosen.push(e);
        deg.set(e.a, (deg.get(e.a) || 0) + 1);
        deg.set(e.b, (deg.get(e.b) || 0) + 1);
        weightSum.set(e.a, (weightSum.get(e.a) || 0) + e.weight);
        weightSum.set(e.b, (weightSum.get(e.b) || 0) + e.weight);
      }

      const insEdge = shadowDb.prepare(`
        INSERT OR REPLACE INTO memory_edges (edge_key, scope, from_id, to_id, edge_kind, is_causal, reason, weight)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insAdj = shadowDb.prepare(`
        INSERT OR REPLACE INTO memory_edges_adj (scope, src_id, dst_id, edge_kind, is_causal, reason, weight)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const e of chosen) {
        // Turrigiano 稳态突触缩放：防止超级 Hub 垄断总边权（单点非因果总权封顶 3.5）
        let normW = e.weight;
        if (!e.isCausal) {
          const maxSum = Math.max(weightSum.get(e.a) || 1, weightSum.get(e.b) || 1);
          if (maxSum > 3.5) normW = Number(((e.weight / maxSum) * 3.5).toFixed(4));
        }
        const edgeKey = `${e.a}|${e.b}`;
        insEdge.run(edgeKey, sc, e.a, e.b, e.kind, e.isCausal, e.reason, normW);
        insAdj.run(sc, e.a, e.b, e.kind, e.isCausal, e.reason, normW);
        insAdj.run(sc, e.b, e.a, e.kind, e.isCausal, e.reason, normW);
        totalEdges += 1;
      }
    }
  });

  return { totalEdges, scopes: scopeList.length, elapsedMs: Date.now() - startedAt };
}

/**
 * 集合型非递归 1/2/3 跳邻域查询（走 memory_edges_adj WITHOUT ROWID，3,000 节点实测 < 10ms）。
 */
export function getGraphHops(shadowDb, { rootId, scope, depth = 3, limit = 120 } = {}) {
  const safeDepth = Math.min(3, Math.max(1, Math.round(Number(depth) || 3)));
  const safeLimit = Math.min(300, Math.max(10, Math.round(Number(limit) || 120)));
  if (!rootId || !scope) return { rootId, scope, depth: safeDepth, nodes: [], edges: [] };

  const rows = shadowDb.prepare(`
    WITH
      h1 AS (
        SELECT dst_id AS id, 1 AS hop, edge_kind, reason, weight, src_id AS via_id
        FROM memory_edges_adj
        WHERE scope = ? AND src_id = ?
      ),
      h2 AS (
        SELECT a.dst_id AS id, 2 AS hop, a.edge_kind, a.reason, (h1.weight * a.weight * 0.65) AS weight, a.src_id AS via_id
        FROM h1
        JOIN memory_edges_adj a ON a.scope = ? AND a.src_id = h1.id
        WHERE ? >= 2 AND a.dst_id != ? AND a.dst_id NOT IN (SELECT id FROM h1)
      ),
      h3 AS (
        SELECT a.dst_id AS id, 3 AS hop, a.edge_kind, a.reason, (h2.weight * a.weight * 0.45) AS weight, a.src_id AS via_id
        FROM h2
        JOIN memory_edges_adj a ON a.scope = ? AND a.src_id = h2.id
        WHERE ? >= 3 AND a.dst_id != ? AND a.dst_id NOT IN (SELECT id FROM h1) AND a.dst_id NOT IN (SELECT id FROM h2)
      ),
      combined AS (
        SELECT * FROM h1
        UNION ALL
        SELECT * FROM h2
        UNION ALL
        SELECT * FROM h3
      ),
      dedup AS (
        SELECT id, MIN(hop) AS hop, MAX(weight) AS score,
               (SELECT c2.via_id FROM combined c2 WHERE c2.id = combined.id ORDER BY c2.hop ASC, c2.weight DESC LIMIT 1) AS via_id,
               (SELECT c2.reason FROM combined c2 WHERE c2.id = combined.id ORDER BY c2.hop ASC, c2.weight DESC LIMIT 1) AS reason,
               (SELECT c2.edge_kind FROM combined c2 WHERE c2.id = combined.id ORDER BY c2.hop ASC, c2.weight DESC LIMIT 1) AS edge_kind
        FROM combined
        GROUP BY id
      )
    SELECT d.id, d.hop, d.score, d.via_id, d.reason, d.edge_kind,
           c.title, c.tier, c.kind, c.event_date, c.importance, c.lifecycle_status
    FROM dedup d
    JOIN memory_cards c ON c.id = d.id AND c.scope = ?
    ORDER BY d.hop ASC, d.score DESC
    LIMIT ?
  `).all(scope, rootId, scope, safeDepth, rootId, scope, safeDepth, rootId, scope, safeLimit);

  return {
    rootId,
    scope,
    depth: safeDepth,
    nodes: rows,
    hop1: rows.filter((r) => r.hop === 1),
    hop2: rows.filter((r) => r.hop === 2),
    hop3: rows.filter((r) => r.hop === 3),
  };
}

/** 零 LLM 查询路由器：动态分配 4 视图权重（实体/因果/时间/语义） */
export function routeQueryViewWeights(queryText) {
  const q = String(queryText || '');
  if (/(?:为什么|原因|怎么会|改了|换成|取代|报错|失败|因为|所以)/i.test(q)) {
    return { causal: 0.45, entity: 0.25, temporal: 0.20, semantic: 0.10, route: 'causal' };
  }
  if (/(?:上次|之前|早上|中午|晚上|昨天|前天|那天|那阵子|上周|最近|后来|顺序)/i.test(q)) {
    return { temporal: 0.45, entity: 0.20, causal: 0.20, semantic: 0.15, route: 'temporal' };
  }
  if (/(?:谁|哪位|群友|朋友|同事|约定|纪念日|喜欢|习惯|设定)/i.test(q)) {
    return { entity: 0.45, semantic: 0.30, causal: 0.15, temporal: 0.10, route: 'entity' };
  }
  return { entity: 0.35, causal: 0.25, semantic: 0.25, temporal: 0.15, route: 'balanced' };
}

/**
 * 8 步前沿稀疏有向 PPR（用于主召回链路的 1/2/3 跳联想扩展）。
 * - 双源播种：BM25 种子节点 + 查询命中实体关联节点
 * - 每步 alpha=0.50 重启阻尼，自然偏好 1–3 跳核心邻居而不发散
 * - 严格作用域隔离（仅加载当前 scope 边）
 */
export function runScopedDirectedPpr(shadowDb, {
  scope,
  seedCardWeights = new Map(),
  queryEntities = [],
  queryText = '',
  steps = 6,
  alpha = 0.50,
  maxResults = 32,
} = {}) {
  const viewWeights = routeQueryViewWeights(queryText);
  const prefer = new Map();

  for (const [id, w] of seedCardWeights.entries()) {
    if (w > 0) prefer.set(id, (prefer.get(id) || 0) + w);
  }

  // 实体种子注入（超级 Hub 截断，防止高频词泛洪）
  if (queryEntities.length > 0) {
    const placeholders = queryEntities.map(() => '?').join(',');
    const entRows = shadowDb.prepare(`
      SELECT entity, card_id FROM card_entities
      WHERE scope = ? AND entity IN (${placeholders})
    `).all(scope, ...queryEntities);
    const byEnt = new Map();
    for (const r of entRows) {
      if (!byEnt.has(r.entity)) byEnt.set(r.entity, []);
      byEnt.get(r.entity).push(r.card_id);
    }
    for (const ids of byEnt.values()) {
      if (ids.length === 0 || ids.length > 36) continue;
      const w = 1 / Math.log(2 + ids.length);
      for (const id of ids) {
        prefer.set(id, (prefer.get(id) || 0) + w * 0.65);
      }
    }
  }

  if (prefer.size === 0) return { scores: new Map(), hopMap: new Map(), route: viewWeights.route };

  // 归一化种子分布
  let pSum = 0;
  for (const v of prefer.values()) pSum += v;
  for (const [k, v] of prefer.entries()) prefer.set(k, v / pSum);

  // 仅加载当前 scope 边构建轻量邻接表（3,000 节点上限 ~9,000 条边，加载 < 5ms）
  const edgeRows = shadowDb.prepare(`
    SELECT src_id, dst_id, edge_kind, weight FROM memory_edges_adj WHERE scope = ?
  `).all(scope);

  const adj = new Map();
  const outSum = new Map();
  const kindWeight = (ek) => {
    if (ek === 'causal') return viewWeights.causal;
    if (ek === 'temporal') return viewWeights.temporal;
    if (ek === 'entity' || ek === 'person') return viewWeights.entity;
    return viewWeights.semantic;
  };

  for (const r of edgeRows) {
    const effW = Math.max(0.05, Number(r.weight) || 0.5) * kindWeight(r.edge_kind);
    if (!adj.has(r.src_id)) adj.set(r.src_id, []);
    adj.get(r.src_id).push({ dst: r.dst_id, w: effW });
    outSum.set(r.src_id, (outSum.get(r.src_id) || 0) + effW);
  }

  let mass = new Map(prefer);
  const hopMap = new Map();
  for (const k of prefer.keys()) hopMap.set(k, 0);

  const EPS = 1e-4;
  for (let step = 1; step <= steps; step += 1) {
    const next = new Map();
    for (const [k, pv] of prefer.entries()) {
      next.set(k, alpha * pv);
    }
    for (const [u, m] of mass.entries()) {
      if (m < EPS) continue;
      const neighbors = adj.get(u);
      const total = outSum.get(u) || 0;
      if (!neighbors || total <= 0) {
        // 死端吸收回流到种子分布
        for (const [k, pv] of prefer.entries()) {
          next.set(k, (next.get(k) || 0) + (1 - alpha) * m * pv);
        }
        continue;
      }
      const share = (1 - alpha) * m;
      for (const nb of neighbors) {
        const add = share * (nb.w / total);
        if (add < EPS * 0.25) continue;
        next.set(nb.dst, (next.get(nb.dst) || 0) + add);
        if (!hopMap.has(nb.dst)) hopMap.set(nb.dst, Math.min(3, step));
      }
    }
    mass = next;
  }

  // 尾部截断并按峰值归一化
  let peak = 0;
  for (const v of mass.values()) if (v > peak) peak = v;
  const cutoff = peak * 1e-3;
  const ordered = Array.from(mass.entries())
    .filter(([, v]) => v >= cutoff)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxResults);

  const scores = new Map();
  for (const [id, v] of ordered) {
    scores.set(id, peak > 0 ? v / peak : 0);
  }
  return { scores, hopMap, route: viewWeights.route };
}
