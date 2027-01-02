/**
 * Memory V3 Phase M3：LLM 夜间睡眠增量提炼器、真因果边挖掘与 L3 人物画像归纳 (src/memory-v3/sleep-llm-distiller.js)
 *
 * 设计要点：
 * 1. 无语义辅助模型时零报错无感降级（`skipped: 'no_semantic_aux'`）；
 * 2. 基于 `today_hot_chunks` + `processed_chunks` 水位线增量取块，支持 3 次失败死信队列（`dead_letter`）；
 * 3. 前置防反馈防火墙（`filterEventsWithAntiFeedbackFirewall`）阻断 Bot 自言自语污染；
 * 4. 双重确定性防幻觉核验（`groundSleepFact` + `matchesTombstone` + `detectPrivacyFlag`）；
 * 5. WAL-for-Markdown：`distill_batches` + `distill_ops` 预写快照，兼容 `rollbackDistillOp` / `rollbackDistillBatch`；
 * 6. `causal_of_title` 命中已有卡片时写入真 `causal`（`is_causal = 1`）边及对称邻接表；
 * 7. `consolidateMemberProfileWithLlm` 基于最近 30 条非 Bot 发言原子更新 L3 人物档案。
 */
import crypto from 'node:crypto';
import { filterEventsWithAntiFeedbackFirewall } from './card-math.js';
import { groundSleepFact } from '../cat-memory-v20.js';
import {
  detectPrivacyFlag,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  sha256Hex,
  toBeijingDateParts,
} from './fs-safe.js';
import { withImmediateTx } from './dual-db.js';
import { matchesTombstone, upsertFactWithEvolution } from './dream-and-distill.js';
import { writeCardToDiskAndShadow, writeProfileToDiskAndShadow } from './store-markdown.js';
import {
  applyRelationalScriptSignals,
  normalizeRelationalScript,
  recordLoreSeed,
} from './relational-and-lore.js';

const ALLOWED_KINDS = new Set(['fact', 'experience', 'decision', 'milestone', 'narrative']);
const MAX_FACTS_PER_CHUNK = 3;
const MAX_DLQ_ATTEMPTS = 3;
const LLM_TIMEOUT_MS = 55_000;

const SLEEP_DISTILL_SYSTEM_PROMPT = [
  '你是长期记忆整理器，负责从一段对话片段中提炼值得长期保存的客观事实、偏好、决定或共同经历。',
  '规则：',
  '1. 每个片段最多提炼 3 条，宁缺毋滥；纯寒暄或无长期价值则返回 {"facts": []}。',
  '2. 严禁编造对话中未出现的数字、金额、年龄、日期、姓名或事实；若不确定请勿写入。',
  '3. 标记为 [Bot提问参考-严禁作为群友既定事实提炼] 的内容绝对不能当作对方事实提炼。',
  '4. 仅当对话里对方主动呼应/笑场/复述并形成了双方专属暗语或共同典故时，才可在 lore_seeds 中最多提炼 1~2 条（严禁把 Bot 自说自话无回应的梗塞入）。',
  '5. 仅输出严格 JSON，不要 markdown 代码块或额外解释。',
  '返回格式：',
  '{"facts": [{"title": "简洁标题(<=24字)", "summary": "客观准确的一句话长期事实/偏好/决定/经历", "kind": "fact|experience|decision|milestone|narrative", "fact_key": "可选槽位如 user.job", "importance": 0.65, "causal_of_title": "可选：若此事明确是已有哪条记忆的后续/原因，填其标题关键词"}], "lore_seeds": [{"cue_key": "2~12字暗号关键词", "origin_summary": "简述双方怎么形成这个典故(<=80字)", "metaphor_hint": "以后如何不点破地轻巧暗喻(<=48字)", "human_reciprocated": true}]}',
].join('\n');

const PROFILE_SYSTEM_PROMPT = [
  '你是人物画像归纳器，负责根据某位成员最近的真实发言（不含机器人发言），更新其简洁立体的长期画像。',
  '规则：',
  '1. summary 不超过 200 字，客观概括性格风格、常见话题、偏好与习惯，严禁编造原文未出现的数字或敏感凭据（密码/手机/住址等）。',
  '2. tags 最多 5 个简短标签（每个 2~6 字），避免泛用词。',
  '3. 可选返回 script_signals 推断近期相处边界（拿不准就省略）：playMode("polite"|"light_tease"|"banter")、adviceMode("soothe"|"balanced"|"direct")、distanceTier("respectful"|"peer")。',
  '4. 仅输出严格 JSON：{"summary": "不超过200字的立体性格/偏好/习惯画像", "tags": ["最多5个短标签"], "script_signals": {"playMode": "polite", "adviceMode": "balanced", "distanceTier": "peer"}}',
].join('\n');

function escapeSqlLike(str) {
  return String(str || '').replace(/[\\%_]/g, '\\$&');
}

function buildEventsFromChunk(shadowDb, scope, chunk, nowMs) {
  const startMs = Number(chunk.started_at_ms) || 0;
  const endMs = Number(chunk.ended_at_ms) || nowMs;
  const rawRows = shadowDb.prepare(`
    SELECT id, ts_ms, sender_id, sender_name, is_self, is_owner, text
    FROM raw_history
    WHERE scope = ? AND ts_ms >= ? AND ts_ms <= ?
    ORDER BY ts_ms ASC
  `).all(scope, startMs, endMs);

  if (rawRows.length > 0) {
    return rawRows.map((r) => ({
      id: r.id,
      text: String(r.text ?? ''),
      nickname: String(r.sender_name ?? ''),
      userId: String(r.sender_id ?? ''),
      isSelf: Number(r.is_self) === 1,
      isOwner: Number(r.is_owner) === 1,
      createdAt: Number(r.ts_ms) || endMs,
    }));
  }

  // 兜底：当 raw_history 无对应窗口记录时，按行拆解 today_hot_chunks.raw_excerpt
  const lines = String(chunk.raw_excerpt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const m = /^(?:\[(\d{2}:\d{2})\]\s*)?([^:：]{1,32})[:：]\s*(.+)$/.exec(line);
    if (m) {
      const speaker = m[2].trim();
      const text = m[3].trim();
      const isSelf = speaker === '我';
      return {
        text,
        nickname: isSelf ? '我' : speaker,
        userId: '',
        isSelf,
        isOwner: false,
        createdAt: endMs,
      };
    }
    return {
      text: line,
      nickname: '',
      userId: '',
      isSelf: false,
      isOwner: false,
      createdAt: endMs,
    };
  }).filter((ev) => ev.text);
}

function formatEventsForPrompt(events, chunk, existingTitles) {
  const lines = [
    `作用域: ${chunk.scope}`,
    `日期: ${chunk.date_str}`,
  ];
  if (existingTitles.length > 0) {
    lines.push(`已有近期记忆标题（供 causal_of_title 参考，无明确因果则留空）: ${existingTitles.join(' | ')}`);
  }
  lines.push('对话记录:');
  for (const ev of events) {
    const role = ev.isSelf ? 'Bot' : (ev.nickname || ev.userId || '用户');
    const timeStr = ev.createdAt ? toBeijingDateParts(ev.createdAt).timeStr : '';
    lines.push(`${timeStr ? `[${timeStr}] ` : ''}${role}: ${ev.text}`);
  }
  return lines.join('\n');
}

function recordWatermarkDone(runtimeDb, { chunk, scope, contentSha, attemptCount, producedCardIds, startedAtMs, nowMs }) {
  runtimeDb.prepare(`
    INSERT INTO processed_chunks (
      chunk_id, scope, raw_file_path, date_str, content_sha256,
      status, attempt_count, last_error, produced_cards_json,
      started_at_ms, finished_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, 'done', ?, NULL, ?, ?, ?, ?)
    ON CONFLICT(scope, chunk_id) DO UPDATE SET
      content_sha256=excluded.content_sha256,
      status='done',
      attempt_count=excluded.attempt_count,
      last_error=NULL,
      produced_cards_json=excluded.produced_cards_json,
      started_at_ms=excluded.started_at_ms,
      finished_at_ms=excluded.finished_at_ms,
      updated_at_ms=excluded.updated_at_ms
  `).run(
    chunk.chunk_id,
    scope,
    String(chunk.raw_file_path || ''),
    String(chunk.date_str || ''),
    contentSha,
    attemptCount,
    JSON.stringify(producedCardIds),
    startedAtMs,
    nowMs,
    nowMs,
  );
}

function recordWatermarkFailure(runtimeDb, { chunk, scope, contentSha, attemptCount, errorMsg, startedAtMs, nowMs }) {
  const status = attemptCount >= MAX_DLQ_ATTEMPTS ? 'dead_letter' : 'pending';
  runtimeDb.prepare(`
    INSERT INTO processed_chunks (
      chunk_id, scope, raw_file_path, date_str, content_sha256,
      status, attempt_count, last_error, produced_cards_json,
      started_at_ms, finished_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, NULL, ?)
    ON CONFLICT(scope, chunk_id) DO UPDATE SET
      content_sha256=excluded.content_sha256,
      status=excluded.status,
      attempt_count=excluded.attempt_count,
      last_error=excluded.last_error,
      started_at_ms=excluded.started_at_ms,
      updated_at_ms=excluded.updated_at_ms
  `).run(
    chunk.chunk_id,
    scope,
    String(chunk.raw_file_path || ''),
    String(chunk.date_str || ''),
    contentSha,
    status,
    attemptCount,
    String(errorMsg || 'unknown error').slice(0, 400),
    startedAtMs,
    nowMs,
  );
  return status;
}

function snapshotCardFile(card) {
  const beforePath = String(card.file_path || '');
  const beforeContent = beforePath ? readTextSafe(beforePath, '') : '';
  return {
    id: card.id,
    scope: card.scope,
    title: card.title,
    beforePath,
    beforeContent,
    beforeSha: sha256Hex(beforeContent),
  };
}

function insertCausalEdge(shadowDb, scope, fromCardId, toCardId) {
  const [u, v] = fromCardId < toCardId ? [fromCardId, toCardId] : [toCardId, fromCardId];
  const edgeKey = `${u}|${v}`;
  withImmediateTx(shadowDb, () => {
    shadowDb.prepare(`
      INSERT OR REPLACE INTO memory_edges (edge_key, scope, from_id, to_id, edge_kind, is_causal, reason, weight)
      VALUES (?, ?, ?, ?, 'causal', 1, 'LLM 因果关联', 0.95)
    `).run(edgeKey, scope, u, v);

    const insAdj = shadowDb.prepare(`
      INSERT OR REPLACE INTO memory_edges_adj (scope, src_id, dst_id, edge_kind, is_causal, reason, weight)
      VALUES (?, ?, ?, 'causal', 1, 'LLM 因果关联', 0.95)
    `);
    insAdj.run(scope, u, v);
    insAdj.run(scope, v, u);
  });
}

function findCausalTargetCard(shadowDb, scope, keyword, excludeCardId) {
  const cleanKw = oneLine(keyword, 48);
  if (!cleanKw || cleanKw.length < 2) return null;
  const pattern = `%${escapeSqlLike(cleanKw)}%`;

  const byTitle = shadowDb.prepare(`
    SELECT id, title FROM memory_cards
    WHERE scope = ? AND lifecycle_status IN ('active','dormant') AND id != ?
      AND title LIKE ? ESCAPE '\\'
    ORDER BY event_ts_ms DESC
    LIMIT 1
  `).get(scope, excludeCardId, pattern);
  if (byTitle) return byTitle;

  return shadowDb.prepare(`
    SELECT id, title FROM memory_cards
    WHERE scope = ? AND lifecycle_status IN ('active','dormant') AND id != ?
      AND body LIKE ? ESCAPE '\\'
    ORDER BY event_ts_ms DESC
    LIMIT 1
  `).get(scope, excludeCardId, pattern) || null;
}

/**
 * 增量运行 LLM 夜间睡眠提炼：
 * 从静默的 `today_hot_chunks` 切片提炼长期记忆卡片，经防反馈防火墙、原话/数字校验与墓碑过滤后
 * 以可回滚 `distill_batches`/`distill_ops` 落盘，并挖掘真 `causal` 因果边。
 */
export async function runSleepLlmDistillation({
  rootDir,
  shadowDb,
  runtimeDb,
  semanticAux = null,
  llmConsolidate = null,
  scope = 'owner_private',
  nowMs = Date.now(),
  maxChunks = 6,
  minIdleMs = 30 * 60_000,
} = {}) {
  const hasCustomFn = typeof llmConsolidate === 'function';
  const hasAuxChat = typeof semanticAux?.chatJson === 'function';
  if (!hasCustomFn && !hasAuxChat) {
    return { ok: true, skipped: 'no_semantic_aux', created: 0, causalEdges: 0, processedChunks: 0 };
  }

  const effScope = String(scope || 'owner_private').trim();
  const effMaxChunks = Math.max(1, Math.min(50, Math.round(Number(maxChunks) || 6)));
  const effIdleCutoffMs = Number(nowMs) - Math.max(0, Number(minIdleMs) || 0);
  const todayStr = toBeijingDateParts(nowMs).dateStr;

  const candidateChunks = shadowDb.prepare(`
    SELECT * FROM today_hot_chunks
    WHERE scope = ? AND (date_str < ? OR ended_at_ms <= ?)
    ORDER BY started_at_ms ASC
  `).all(effScope, todayStr, effIdleCutoffMs);

  const procRows = runtimeDb.prepare(`
    SELECT chunk_id, status, attempt_count FROM processed_chunks WHERE scope = ?
  `).all(effScope);
  const procMap = new Map(procRows.map((r) => [r.chunk_id, r]));

  const pendingChunks = candidateChunks
    .filter((ch) => {
      const prev = procMap.get(ch.chunk_id);
      return !prev || (prev.status !== 'done' && prev.status !== 'dead_letter');
    })
    .slice(0, effMaxChunks);

  let batchId = null;
  let seqNo = 0;
  let processedChunks = 0;
  let created = 0;
  let reinforced = 0;
  let supersededCount = 0;
  let causalEdges = 0;
  let rejectedHallucinations = 0;
  let rejectedTombstoned = 0;
  let loreSeedsAdded = 0;
  let dlqCount = 0;

  const ensureBatch = () => {
    if (batchId) return batchId;
    batchId = `distill_${Number(nowMs).toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO distill_batches (batch_id, trigger_source, status, started_at_ms)
      VALUES (?, 'sleep_llm_distill', 'running', ?)
    `).run(batchId, Number(nowMs));
    return batchId;
  };

  const insertDistillOp = ({ opKind, cardId, titleSnapshot, detailText, beforePath, afterPath, beforeContent, beforeSha, afterSha }) => {
    const activeBatchId = ensureBatch();
    seqNo += 1;
    const opId = `op_${Number(nowMs).toString(36)}_${seqNo}_${crypto.randomBytes(2).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO distill_ops (
        op_id, batch_id, seq_no, op_kind, scope, card_id, title_snapshot, detail_text,
        before_path, after_path, before_content, before_sha256, after_sha256, reverted, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      opId,
      activeBatchId,
      seqNo,
      opKind,
      effScope,
      cardId,
      titleSnapshot,
      detailText,
      beforePath,
      afterPath,
      beforeContent,
      beforeSha,
      afterSha,
      Number(nowMs),
    );
  };

  const loadExistingTitles = () => shadowDb.prepare(`
    SELECT title FROM memory_cards
    WHERE scope = ? AND lifecycle_status IN ('active','dormant')
    ORDER BY event_ts_ms DESC LIMIT 20
  `).all(effScope).map((r) => r.title);

  for (const chunk of pendingChunks) {
    const prev = procMap.get(chunk.chunk_id);
    const prevAttempt = Number(prev?.attempt_count) || 0;
    const chunkStartMs = Date.now();
    const contentSha = sha256Hex(chunk.raw_excerpt || chunk.title_preview || chunk.chunk_id);

    try {
      const rawEvents = buildEventsFromChunk(shadowDb, effScope, chunk, nowMs);
      const fw = filterEventsWithAntiFeedbackFirewall(rawEvents);
      const humanEvents = fw.events.filter((e) => e && !e.isSelf && !e.is_self && !e.firewallContextOnly);

      if (humanEvents.length === 0) {
        recordWatermarkDone(runtimeDb, {
          chunk,
          scope: effScope,
          contentSha,
          attemptCount: prevAttempt + 1,
          producedCardIds: [],
          startedAtMs: chunkStartMs,
          nowMs: Date.now(),
        });
        processedChunks += 1;
        continue;
      }

      const llmOut = hasCustomFn
        ? await llmConsolidate({ scope: effScope, events: fw.events, chunk })
        : await semanticAux.chatJson({
          systemPrompt: SLEEP_DISTILL_SYSTEM_PROMPT,
          userPrompt: formatEventsForPrompt(fw.events, chunk, loadExistingTitles()),
          timeoutMs: LLM_TIMEOUT_MS,
          usageModule: 'memory_sleep_distill',
        });

      const facts = Array.isArray(llmOut?.facts) ? llmOut.facts.slice(0, MAX_FACTS_PER_CHUNK) : [];
      const participants = [...new Set(
        humanEvents
          .map((ev) => oneLine(ev.userId || ev.nickname || '', 40))
          .filter(Boolean),
      )].slice(0, 12);
      const producedCardIds = [];

      for (const f of facts) {
        const rawSummary = String(f?.summary ?? f?.content ?? '').trim();
        const summary = sanitizeForDisk(rawSummary).replace(/\s+/g, ' ').trim().slice(0, 300);
        if (!summary || summary.length < 4) continue;
        const title = oneLine(f?.title || summary.slice(0, 24), 48);

        // 1) 确定性防幻觉数字/原话核验（仅用真实人类发言）
        const groundRes = groundSleepFact(summary, humanEvents);
        if (!groundRes.ok) {
          rejectedHallucinations += 1;
          continue;
        }
        if (title && title !== summary) {
          const titleGround = groundSleepFact(title, humanEvents);
          if (!titleGround.ok) {
            rejectedHallucinations += 1;
            continue;
          }
        }

        // 2) 防复学墓碑校验
        if (matchesTombstone(runtimeDb, effScope, `${title} ${summary}`)) {
          rejectedTombstoned += 1;
          continue;
        }

        // 3) 隐私敏感度标定
        const privacyFlag = detectPrivacyFlag(`${title} ${summary}`);
        const visibility = privacyFlag.sensitive
          ? 'private'
          : (effScope === 'owner_private' ? 'private' : 'scope_only');
        const rawKindOrCat = String(f?.kind || f?.category || '').trim();
        const LEGACY_CAT_KIND = { '偏好': 'fact', '习惯': 'fact', '事件': 'experience', '经历': 'experience', '约定': 'decision', '决定': 'decision', '里程碑': 'milestone' };
        const kind = ALLOWED_KINDS.has(rawKindOrCat) ? rawKindOrCat : (LEGACY_CAT_KIND[rawKindOrCat] || 'fact');
        const factKeyRaw = f?.fact_key ?? f?.factKey ?? null;
        const factKey = factKeyRaw ? oneLine(factKeyRaw, 80) : null;
        const importanceRaw = Number(f?.importance);
        const importance = Number.isFinite(importanceRaw)
          ? (importanceRaw > 1
            ? Math.min(0.95, Math.max(0.3, (importanceRaw - 0.5) / 4.8))
            : Math.min(0.95, Math.max(0.3, importanceRaw)))
          : 0.65;

        // 4) 落盘前预拍 WAL 快照（兼容 exactDup 强化与同 fact_key 演化替代）
        const exactDup = shadowDb.prepare(`
          SELECT * FROM memory_cards
          WHERE scope = ? AND lifecycle_status IN ('active','dormant') AND body = ?
          LIMIT 1
        `).get(effScope, summary);
        const dupSnap = exactDup ? snapshotCardFile(exactDup) : null;

        const oldSnapshots = new Map();
        if (!exactDup && factKey) {
          const oldRows = shadowDb.prepare(`
            SELECT * FROM memory_cards
            WHERE scope = ? AND fact_key = ? AND lifecycle_status IN ('active','dormant')
          `).all(effScope, factKey);
          for (const old of oldRows) {
            oldSnapshots.set(old.id, snapshotCardFile(old));
          }
        }

        const upsertRes = upsertFactWithEvolution(rootDir, shadowDb, runtimeDb, {
          scope: effScope,
          tier: 'L1',
          kind,
          fact_key: factKey,
          title,
          body: summary,
          importance,
          tags: ['夜间提炼'],
          participants,
          quote: groundRes.quote || '',
          visibility,
          privacy_flag: privacyFlag,
          origin: 'sleep_llm',
          event_date: chunk.date_str,
          event_ts_ms: Number(chunk.ended_at_ms) || Number(nowMs),
        });

        if (!upsertRes?.ok || !upsertRes?.card) continue;
        const savedCard = upsertRes.card;
        producedCardIds.push(savedCard.id);

        if (upsertRes.reinforced) {
          reinforced += 1;
          if (dupSnap) {
            const afterContent = readTextSafe(savedCard.file_path, '');
            insertDistillOp({
              opKind: 'sleep_llm_evolve',
              cardId: savedCard.id,
              titleSnapshot: savedCard.title,
              detailText: '夜间 LLM 强化已有记忆',
              beforePath: dupSnap.beforePath,
              afterPath: savedCard.file_path,
              beforeContent: dupSnap.beforeContent,
              beforeSha: dupSnap.beforeSha,
              afterSha: sha256Hex(afterContent),
            });
          }
        } else {
          created += 1;
          // 先记录被替代旧卡的 evolve op，再记录新卡的 create op，确保逆序回滚先撤销新卡再恢复旧卡
          if (Array.isArray(upsertRes.supersededIds) && upsertRes.supersededIds.length > 0) {
            for (const oldId of upsertRes.supersededIds) {
              supersededCount += 1;
              const snap = oldSnapshots.get(oldId);
              if (!snap) continue;
              const oldAfterRow = shadowDb.prepare('SELECT file_path FROM memory_cards WHERE id = ?').get(oldId);
              const oldAfterPath = oldAfterRow?.file_path || snap.beforePath;
              const oldAfterContent = readTextSafe(oldAfterPath, '');
              insertDistillOp({
                opKind: 'sleep_llm_evolve',
                cardId: oldId,
                titleSnapshot: snap.title,
                detailText: `被夜间 LLM 新记忆「${savedCard.title}」演化替代`,
                beforePath: snap.beforePath,
                afterPath: oldAfterPath,
                beforeContent: snap.beforeContent,
                beforeSha: snap.beforeSha,
                afterSha: sha256Hex(oldAfterContent),
              });
            }
          }

          const newAfterContent = readTextSafe(savedCard.file_path, '');
          insertDistillOp({
            opKind: 'sleep_llm_create',
            cardId: savedCard.id,
            titleSnapshot: savedCard.title,
            detailText: '夜间 LLM 提炼新记忆',
            beforePath: savedCard.file_path,
            afterPath: savedCard.file_path,
            beforeContent: '',
            beforeSha: sha256Hex(''),
            afterSha: sha256Hex(newAfterContent),
          });
        }

        // 5) 真因果边挖掘（同步持久化进卡片 Frontmatter causal_of，确保 rebuildGraphEdges / rebuildShadowIndex 不丢失）
        const causalTitle = f?.causal_of_title ?? f?.causalOfTitle ?? '';
        if (causalTitle) {
          const target = findCausalTargetCard(shadowDb, effScope, causalTitle, savedCard.id);
          if (target) {
            const curCardRow = shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(savedCard.id);
            if (curCardRow) {
              let existingCausal = [];
              try { existingCausal = JSON.parse(curCardRow.causal_of_json || '[]'); } catch {}
              const nextCausal = [...new Set([...(Array.isArray(existingCausal) ? existingCausal : []), target.id])];
              const cardTags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(savedCard.id).map((r) => r.tag);
              const cardParts = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(savedCard.id).map((r) => r.uin);
              writeCardToDiskAndShadow(rootDir, shadowDb, {
                ...curCardRow,
                tags: cardTags,
                participants: cardParts,
                causal_of: nextCausal,
              });
              // 更新刚写入的 distill_ops.after_sha256 以防回滚时误报 409 冲突
              const updatedSha = sha256Hex(readTextSafe(savedCard.file_path, ''));
              if (batchId) {
                runtimeDb.prepare('UPDATE distill_ops SET after_sha256 = ? WHERE batch_id = ? AND card_id = ? AND seq_no = ?')
                  .run(updatedSha, batchId, savedCard.id, seqNo);
              }
            }
            insertCausalEdge(shadowDb, effScope, target.id, savedCard.id);
            causalEdges += 1;
          }
        }
      }

      // 6) 私人暗号/共同典故萌芽抽取（严格校验人类双向呼应 + 禁止 Bot 自说自话）
      const rawLoreSeeds = Array.isArray(llmOut?.lore_seeds) ? llmOut.lore_seeds.slice(0, 2) : [];
      if (rawLoreSeeds.length > 0 && humanEvents.length > 0) {
        for (const ls of rawLoreSeeds) {
          if (!ls || typeof ls !== 'object') continue;
          const humanRecip = ls.human_reciprocated === true || ls.humanReciprocated === true;
          if (!humanRecip) continue;
          const cueKey = ls.cue_key ?? ls.cueKey ?? '';
          const originSummary = ls.origin_summary ?? ls.originSummary ?? '';
          const metaphorHint = ls.metaphor_hint ?? ls.metaphorHint ?? '';
          if (matchesTombstone(runtimeDb, effScope, `${cueKey} ${originSummary}`)) continue;
          const resLore = recordLoreSeed(runtimeDb, {
            scope: effScope,
            cueKey,
            originSummary,
            metaphorHint,
            humanReciprocated: true,
            nowMs: Number(chunk.ended_at_ms) || Number(nowMs),
          });
          if (resLore.ok) loreSeedsAdded += 1;
        }
      }

      recordWatermarkDone(runtimeDb, {
        chunk,
        scope: effScope,
        contentSha,
        attemptCount: prevAttempt + 1,
        producedCardIds,
        startedAtMs: chunkStartMs,
        nowMs: Date.now(),
      });
      processedChunks += 1;
    } catch (err) {
      const status = recordWatermarkFailure(runtimeDb, {
        chunk,
        scope: effScope,
        contentSha,
        attemptCount: prevAttempt + 1,
        errorMsg: err?.message || String(err),
        startedAtMs: chunkStartMs,
        nowMs: Date.now(),
      });
      if (status === 'dead_letter') dlqCount += 1;
    }
  }

  if (batchId) {
    runtimeDb.prepare(`
      UPDATE distill_batches
      SET status = 'completed', superseded_count = ?, finished_at_ms = ?
      WHERE batch_id = ?
    `).run(supersededCount, Date.now(), batchId);
  }

  return {
    ok: true,
    batchId,
    processedChunks,
    created,
    reinforced,
    causalEdges,
    loreSeedsAdded,
    rejectedHallucinations,
    rejectedTombstoned,
    dlqCount,
  };
}

/**
 * 基于成员最近 30 条非 Bot 真实发言调用 LLM 归纳并原子更新 L3 人物档案。
 */
export async function consolidateMemberProfileWithLlm({
  rootDir,
  shadowDb,
  semanticAux = null,
  scope = 'owner_private',
  uin,
  worldEndOwnedOwnerL3 = false,
  nowMs = Date.now(),
} = {}) {
  if (typeof semanticAux?.chatJson !== 'function') {
    return { ok: true, skipped: 'no_semantic_aux' };
  }

  const effScope = String(scope || 'owner_private').trim();
  if (effScope === 'owner_private' && worldEndOwnedOwnerL3 === true) {
    return { ok: true, skipped: 'owned_by_world_end_v2_projection' };
  }
  const effUin = String(uin || '').trim();
  if (!effUin) {
    return { ok: true, skipped: 'missing_uin' };
  }

  const existing = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(effScope, effUin);
  const recentRows = shadowDb.prepare(`
    SELECT ts_ms, sender_name, text
    FROM raw_history
    WHERE scope = ? AND sender_id = ? AND is_self = 0
    ORDER BY ts_ms DESC
    LIMIT 30
  `).all(effScope, effUin);

  if (recentRows.length < 3) {
    return { ok: true, skipped: 'insufficient_messages', messageCount: recentRows.length };
  }

  const chronological = recentRows.slice().reverse();
  let existingAliases = [];
  let existingTags = [];
  try { existingAliases = JSON.parse(existing?.aliases_json || '[]'); } catch {}
  try { existingTags = JSON.parse(existing?.tags_json || '[]'); } catch {}

  const displayName = existing?.display_name || chronological[chronological.length - 1]?.sender_name || effUin;
  const userPrompt = [
    `成员: ${displayName} (${effUin})`,
    `作用域: ${effScope}`,
    existing?.summary_body ? `原有画像: ${existing.summary_body}` : '原有画像: （暂无）',
    existingTags.length ? `原有标签: ${existingTags.join('、')}` : '',
    `最近 ${chronological.length} 条发言:`,
    ...chronological.map((r) => `- [${toBeijingDateParts(r.ts_ms).dateStr}] ${sanitizeForDisk(r.text)}`),
  ].filter(Boolean).join('\n');

  const parsed = await semanticAux.chatJson({
    systemPrompt: PROFILE_SYSTEM_PROMPT,
    userPrompt,
    timeoutMs: LLM_TIMEOUT_MS,
    usageModule: 'member_profile',
  });

  const summary = sanitizeForDisk(parsed?.summary || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  if (!summary) {
    return { ok: true, skipped: 'empty_summary' };
  }

  const llmTags = Array.isArray(parsed?.tags)
    ? [...new Set(parsed.tags.map((t) => oneLine(t, 16)).filter(Boolean))].slice(0, 5)
    : [];
  const nextTags = llmTags.length > 0 ? llmTags : existingTags.slice(0, 5);

  let nextRelationalScript = normalizeRelationalScript(existing?.relational_script_json);
  const rawScriptSignals = parsed?.script_signals ?? parsed?.scriptSignals;
  if (effScope !== 'owner_private' && rawScriptSignals && typeof rawScriptSignals === 'object') {
    nextRelationalScript = applyRelationalScriptSignals(existing?.relational_script_json, rawScriptSignals, Number(nowMs)).script;
  }

  const profile = writeProfileToDiskAndShadow(rootDir, shadowDb, {
    scope: effScope,
    uin: effUin,
    entity_id: existing?.entity_id || null,
    display_name: displayName,
    aliases: Array.isArray(existingAliases) ? existingAliases : [],
    relation: existing?.relation || '',
    color: existing?.color || '#38BDF8',
    summary_body: summary,
    tags: nextTags,
    relational_script: effScope === 'owner_private' ? {} : nextRelationalScript,
    affection_score: existing?.affection_score ?? 0,
    trust_score: existing?.trust_score ?? 0,
    intimacy_score: existing?.intimacy_score ?? 0,
    interaction_cnt: existing?.interaction_cnt ?? recentRows.length,
    updated_at_ms: Number(nowMs),
  });

  return { ok: true, mode: 'llm', profile };
}
