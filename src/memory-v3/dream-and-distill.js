/**
 * Memory V3 当日热区(HOT)、滚动事件线、双时态演化、墓碑防复活、可回滚蒸馏与轻量日记 (src/memory-v3/dream-and-distill.js)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteFileSync,
  clipAtSentenceBoundary,
  detectPrivacyFlag,
  estTokens,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  scopeToSlug,
  sha256Hex,
  toBeijingDateParts,
  toBeijingIsoWeek,
} from './fs-safe.js';
import { buildFtsTokenString, tokenizeForIndex } from './tokenizer.js';
import { withImmediateTx } from './dual-db.js';
import {
  resolveCardDiskPath,
  writeCardToDiskAndShadow,
  writeDiaryEntryToDiskAndShadow,
} from './store-markdown.js';
import { computeFadeAvailability } from './card-math.js';
import { rebuildGraphEdges } from './graph-ppr.js';

const HOT_CHUNK_IDLE_MS = 25 * 60_000;
const HOT_CHUNK_MAX_MSGS = 35;

const TIMELINE_NOISE_RE = /^(?:\[语音\]|\[分享画面\]|\[图片\]|\[表情\]|\[动画表情\])/i;
const TRIVIAL_FILLER_RE = /^(?:[嗯啊哦哈嘿呵哇呀]+|好的?|行吧?|收到|知道了|晚安|早安|在吗|在呢|老婆|老公|难怪|嗯\s*在呢|在呢\s*老公|忙完了吗|怎么了(?:老公|老婆)?|[\s.,!?。，！？]+)$/i;

export function isNoiseForMemoryLine(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return true;
  if (TIMELINE_NOISE_RE.test(s)) return true;
  if (TRIVIAL_FILLER_RE.test(s)) return true;
  return false;
}

/** 将当日热区原始对话片段提炼为干净、完整的要点摘要（绝不原样整段塞入、绝不半句截断） */
export function summarizeHotExcerptToCardBody(rawExcerpt, maxLen = 260) {
  const lines = String(rawExcerpt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const picked = [];
  const seen = new Set();
  for (const line of lines) {
    const m = /^\[(\d{2}:\d{2})\]\s*([^:：]{1,24})[:：]\s*(.+)$/.exec(line);
    const speaker = m ? m[2].trim() : '';
    const content = (m ? m[3] : line).trim();
    if (!content || isNoiseForMemoryLine(content)) continue;
    if (content.length < 5) continue;
    const normKey = content.toLowerCase().replace(/\s+/g, '');
    if (seen.has(normKey)) continue;
    seen.add(normKey);
    const cleanBeat = clipAtSentenceBoundary(content, 72);
    picked.push(speaker ? `${speaker}提到：${cleanBeat}` : cleanBeat);
  }
  if (!picked.length) {
    const fallback = lines
      .map((l) => l.replace(/^\[\d{2}:\d{2}\]\s*/, '').trim())
      .filter((l) => l && !TIMELINE_NOISE_RE.test(l))
      .slice(-3)
      .join('；');
    return clipAtSentenceBoundary(fallback || rawExcerpt, maxLen);
  }
  // 优先保留后半段最有结论感的若干要点，并按完整要点边界拼接
  const recentBeats = picked.slice(-5);
  let out = '';
  for (const beat of recentBeats) {
    const candidate = out ? `${out}；${beat}` : beat;
    if (candidate.length > maxLen) {
      if (!out) out = clipAtSentenceBoundary(beat, maxLen);
      break;
    }
    out = candidate;
  }
  return clipAtSentenceBoundary(out, maxLen);
}

/** 规范化墓碑哈希（严格小写去空白，根治 dsh-soul mirror.js 大小写失配 Bug） */
export function normalizeTombstoneHash(text) {
  return sha256Hex(String(text || '').toLowerCase().replace(/\s+/g, ' ').trim());
}

/** 写入防复学墓碑（删除或用户明确要求“别再提”时落盘，防止夜间整理或后台任务复活） */
export function addTombstone(runtimeDb, { scope, text, reason = 'user_deleted', nowMs = Date.now() }) {
  const clean = oneLine(text, 240);
  if (!clean) return null;
  const hash = normalizeTombstoneHash(clean);
  const tokens = tokenizeForIndex(clean, { maxTokens: 32, includeTrigrams: false });
  const tombId = `tmb_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  runtimeDb.prepare(`
    INSERT OR IGNORE INTO tombstones (tomb_id, scope, text_hash, tokens_json, reason, created_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(tombId, String(scope || 'owner_private'), hash, JSON.stringify(tokens), String(reason || 'user_deleted'), nowMs);
  return { tombId, hash };
}

/** 精确哈希 + 词集 Jaccard >= 0.65 墓碑命中检测 */
export function matchesTombstone(runtimeDb, scope, text) {
  const clean = oneLine(text, 240);
  if (!clean) return false;
  const hash = normalizeTombstoneHash(clean);
  const exact = runtimeDb.prepare('SELECT 1 FROM tombstones WHERE scope = ? AND text_hash = ? LIMIT 1').get(scope, hash);
  if (exact) return true;

  const qToks = new Set(tokenizeForIndex(clean, { maxTokens: 32, includeTrigrams: false }));
  if (qToks.size < 2) return false;
  const recent = runtimeDb.prepare('SELECT tokens_json FROM tombstones WHERE scope = ? ORDER BY created_at_ms DESC LIMIT 200').all(scope);
  for (const r of recent) {
    try {
      const tToks = new Set(JSON.parse(r.tokens_json || '[]'));
      if (tToks.size < 2) continue;
      let inter = 0;
      for (const t of qToks) if (tToks.has(t)) inter += 1;
      const union = qToks.size + tToks.size - inter;
      if (union > 0 && inter / union >= 0.65) return true;
    } catch {}
  }
  return false;
}

/**
 * 0-Token 热路径写入当日热区（HOT）切片 + 磁盘 JSONL 原稿 + 当日滚动工作记忆事件线。
 * 彻底消除“私聊无当日情节、换窗就失忆”的系统断层。
 */
export function ingestHotEvent(memoryRoot, shadowDb, runtimeDb, ev) {
  const nowMs = Number(ev.ts_ms) || Date.now();
  const scope = String(ev.scope || 'owner_private').trim();
  const rawKey = String(ev.raw_key || scope).trim();
  const platform = String(ev.platform || 'qq').trim();
  const senderId = String(ev.sender_id || '').trim();
  const senderName = oneLine(ev.sender_name || senderId || (ev.is_self ? '我' : '对方'), 32);
  const isSelf = ev.is_self ? 1 : 0;
  const isOwner = ev.is_owner ? 1 : 0;
  const messageId = String(ev.message_id || '').trim();
  const cleanText = sanitizeForDisk(ev.text || '');
  if (!cleanText) return null;

  const { dateStr, timeStr } = toBeijingDateParts(nowMs);
  const slug = scopeToSlug(scope);
  const rawDir = scope.startsWith('group:')
    ? path.join(memoryRoot, 'L3', 'group_raw', slug)
    : path.join(memoryRoot, 'L1', 'raw', dateStr);
  const rawFilePath = scope.startsWith('group:')
    ? path.join(rawDir, `${dateStr}.jsonl`)
    : path.join(rawDir, `${slug}.jsonl`);

  // 1. 0-Token 追加磁盘 JSONL 原稿
  try {
    fs.mkdirSync(path.dirname(rawFilePath), { recursive: true });
    const line = JSON.stringify({
      ts_ms: nowMs,
      at: `${dateStr} ${timeStr}`,
      scope,
      raw_key: rawKey,
      platform,
      sender_id: senderId,
      sender_name: senderName,
      is_self: Boolean(isSelf),
      is_owner: Boolean(isOwner),
      message_id: messageId,
      text: cleanText,
    });
    fs.appendFileSync(rawFilePath, `${line}\n`, 'utf8');
  } catch {}

  let chunkId = '';
  withImmediateTx(shadowDb, () => {
    // 2. 写入全量可检索历史 raw_history + raw_history_fts
    const insRaw = shadowDb.prepare(`
      INSERT INTO raw_history (scope, raw_key, platform, ts_ms, sender_id, sender_name, is_self, is_owner, message_id, text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(scope, rawKey, platform, nowMs, senderId, senderName, isSelf, isOwner, messageId, cleanText);
    const rawId = Number(insRaw.lastInsertRowid) || 0;
    const rawToks = buildFtsTokenString(cleanText);
    if (rawToks) {
      shadowDb.prepare('INSERT INTO raw_history_fts (text_tokens, sender_name, scope, raw_id) VALUES (?, ?, ?, ?)')
        .run(rawToks, senderName, scope, String(rawId));
    }

    // 3. 当日热区切片（25 分钟静默或 >=35 条自动切新块）
    const latest = shadowDb.prepare(`
      SELECT * FROM today_hot_chunks WHERE scope = ? AND date_str = ?
      ORDER BY ended_at_ms DESC LIMIT 1
    `).get(scope, dateStr);

    const shouldReuse = Boolean(
      latest
      && (nowMs - Number(latest.ended_at_ms)) <= HOT_CHUNK_IDLE_MS
      && (Number(latest.msg_count) || 0) < HOT_CHUNK_MAX_MSGS,
    );

    const snippetLine = `[${timeStr}] ${isSelf ? '我' : senderName}: ${clipAtSentenceBoundary(cleanText, 120)}`;
    const skipHotNoise = TIMELINE_NOISE_RE.test(cleanText);
    if (!skipHotNoise && shouldReuse) {
      chunkId = latest.chunk_id;
      const participants = new Set(JSON.parse(latest.participants_json || '[]'));
      if (!isSelf && senderName) participants.add(senderName);
      const nextExcerpt = `${latest.raw_excerpt}\n${snippetLine}`.slice(-2200);
      const nextTitle = (latest.title_preview.length < 18 || isNoiseForMemoryLine(latest.title_preview)) && !isSelf && !isNoiseForMemoryLine(cleanText)
        ? clipAtSentenceBoundary(cleanText, 48)
        : latest.title_preview;
      const nextCount = (Number(latest.msg_count) || 0) + 1;
      const nextAmbient = (latest.ambient_only && !isSelf && !isOwner) ? 1 : 0;

      shadowDb.prepare(`
        UPDATE today_hot_chunks
        SET ended_at = ?, ended_at_ms = ?, msg_count = ?, ambient_only = ?,
            participants_json = ?, title_preview = ?, raw_excerpt = ?, token_est = ?
        WHERE chunk_id = ?
      `).run(
        new Date(nowMs).toISOString(),
        nowMs,
        nextCount,
        nextAmbient,
        JSON.stringify(Array.from(participants).slice(0, 12)),
        nextTitle,
        nextExcerpt,
        estTokens(nextExcerpt),
        chunkId,
      );
      shadowDb.prepare('DELETE FROM today_hot_fts WHERE chunk_id = ?').run(chunkId);
      shadowDb.prepare('INSERT INTO today_hot_fts (title_tokens, body_tokens, chunk_id, scope) VALUES (?, ?, ?, ?)')
        .run(buildFtsTokenString(nextTitle), buildFtsTokenString(nextExcerpt), chunkId, scope);
    } else if (!skipHotNoise) {
      chunkId = `hot_${dateStr.replace(/-/g, '')}_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const titlePreview = clipAtSentenceBoundary(cleanText, 48) || `${timeStr} 对话片段`;
      const participants = !isSelf && senderName ? [senderName] : [];
      const ambientOnly = (!isSelf && !isOwner && scope.startsWith('group:')) ? 1 : 0;
      shadowDb.prepare(`
        INSERT INTO today_hot_chunks (
          chunk_id, scope, date_str, started_at, started_at_ms, ended_at, ended_at_ms,
          msg_count, ambient_only, participants_json, title_preview, raw_excerpt, raw_file_path, token_est
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
      `).run(
        chunkId,
        scope,
        dateStr,
        new Date(nowMs).toISOString(),
        nowMs,
        new Date(nowMs).toISOString(),
        nowMs,
        ambientOnly,
        JSON.stringify(participants),
        titlePreview,
        snippetLine,
        rawFilePath,
        estTokens(snippetLine),
      );
      shadowDb.prepare('INSERT INTO today_hot_fts (title_tokens, body_tokens, chunk_id, scope) VALUES (?, ?, ?, ?)')
        .run(buildFtsTokenString(titlePreview), buildFtsTokenString(snippetLine), chunkId, scope);
    }

    // 4. 当日滚动事件线（过滤 [语音] 重复转录与图片占位噪音，按完整句边界收尾，永不因换窗覆盖丢失）
    const isMeaningful = cleanText.length >= 6 && !isNoiseForMemoryLine(cleanText);
    if (isMeaningful && (scope === 'owner_private' || isOwner || isSelf || cleanText.length >= 16)) {
      const entryId = `tl_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const imp = (isOwner && /(?:约定|记得|别忘|打算|准备|去|刚醒|睡醒|买了|做了|明天|今晚|待会|开心|难过|累|生病|发烧)/.test(cleanText))
        ? 0.85
        : (isOwner ? 0.68 : 0.55);
      const summary = clipAtSentenceBoundary(cleanText, 96);
      shadowDb.prepare(`
        INSERT OR IGNORE INTO today_timeline (entry_id, scope, date_str, ts_ms, time_str, speaker, summary, importance, source_kind)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(entryId, scope, dateStr, nowMs, timeStr, isSelf ? '我' : senderName, summary, imp, isSelf ? 'self' : 'user');

      // 同步追加到磁盘当日滚动事件线 JSONL
      try {
        const tlFile = path.join(memoryRoot, 'L1', 'timeline', `${dateStr}_${slug}.jsonl`);
        fs.mkdirSync(path.dirname(tlFile), { recursive: true });
        fs.appendFileSync(tlFile, `${JSON.stringify({ entry_id: entryId, ts_ms: nowMs, time: timeStr, speaker: isSelf ? '我' : senderName, summary, importance: imp })}\n`, 'utf8');
      } catch {}
    }
  });

  // 5. 对主人私聊做 0-Token 显式状态变更捕获（双时态 fact_key 演化，如当前状态/地点/在做什么）
  if (scope === 'owner_private' && isOwner && !isSelf) {
    tryCaptureRealtimeOwnerState(memoryRoot, shadowDb, runtimeDb, cleanText, nowMs);
  }

  return { chunkId, dateStr, rawFilePath };
}

/** 轻量 0-Token 实时状态槽位捕获（例如主人说“刚醒了”“今天改吃火锅”“换了新工作”） */
function tryCaptureRealtimeOwnerState(memoryRoot, shadowDb, runtimeDb, text, nowMs) {
  const rules = [
    {
      re: /(?:记住|别忘了|记一下|帮我记)[:：，,\s]*(.{4,100})/,
      factKey: null,
      kind: 'fact',
      tier: 'L1',
      importance: 0.86,
      tags: ['主人嘱咐'],
      titlePrefix: '主人嘱咐：',
    },
    {
      re: /(?:我现在|刚刚|刚)(?:搬到|去了|到了|在|换成|改用)(.{3,40})/,
      factKey: 'owner.current_state',
      kind: 'fact',
      tier: 'L1',
      importance: 0.76,
      tags: ['近况状态'],
      titlePrefix: '主人当前状态：',
    },
  ];
  for (const r of rules) {
    const m = r.re.exec(text);
    if (!m) continue;
    const detail = oneLine(m[1] || text, 100);
    if (detail.length < 4 || matchesTombstone(runtimeDb, 'owner_private', detail)) continue;
    upsertFactWithEvolution(memoryRoot, shadowDb, runtimeDb, {
      scope: 'owner_private',
      tier: r.tier,
      kind: r.kind,
      fact_key: r.factKey,
      title: `${r.titlePrefix}${detail.slice(0, 36)}`,
      body: detail,
      importance: r.importance,
      tags: r.tags,
      origin: 'realtime_0tok',
      event_ts_ms: nowMs,
    });
    break;
  }
}

/**
 * 双时态信念修正写入：
 * - 命中防复学墓碑直接拒绝；
 * - 同 scope + 同 fact_key 旧活跃卡自动关闭 valid_to_ms、标记 superseded 并建立因果替代链；
 * - 同文本高度重复则强化 reinforce_count 而不制造垃圾重复卡。
 */
export function upsertFactWithEvolution(memoryRoot, shadowDb, runtimeDb, cardInput) {
  const scope = String(cardInput.scope || 'owner_private').trim();
  const body = sanitizeForDisk(cardInput.body || cardInput.title || '');
  const title = oneLine(cardInput.title || body, 80);
  if (!body) return { ok: false, skipped: true, reason: '内容为空' };
  if (matchesTombstone(runtimeDb, scope, `${title} ${body}`)) {
    return { ok: false, skipped: true, reason: '命中防复学墓碑，已拒绝写入' };
  }

  const nowMs = Number(cardInput.event_ts_ms) || Date.now();
  const factKey = cardInput.fact_key ? oneLine(cardInput.fact_key, 80) : null;

  // 1. 精确正文去重强化（仅正文完全一致时强化，避免同标题新内容误吞演化更新）
  const exactDup = shadowDb.prepare(`
    SELECT * FROM memory_cards
    WHERE scope = ? AND lifecycle_status IN ('active','dormant') AND body = ?
    LIMIT 1
  `).get(scope, body);
  if (exactDup) {
    const nextCard = writeCardToDiskAndShadow(memoryRoot, shadowDb, {
      ...exactDup,
      tags: [...new Set([...(JSON.parse(JSON.stringify(cardInput.tags || []))), ...shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(exactDup.id).map((r) => r.tag)])],
      participants: shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(exactDup.id).map((r) => r.uin),
      reinforce_count: (Number(exactDup.reinforce_count) || 0) + 1,
      importance: Math.max(Number(exactDup.importance) || 0.6, Number(cardInput.importance ?? 0.6)),
      pinned: (Number(exactDup.pinned) === 1 || cardInput.pinned === true || Number(cardInput.pinned) === 1) ? 1 : 0,
      first_era: (Number(exactDup.first_era) === 1 || cardInput.first_era === true || Number(cardInput.first_era) === 1) ? 1 : 0,
      quote: exactDup.quote || cardInput.quote || '',
      last_referenced_ms: nowMs,
      lifecycle_status: 'active',
    });
    return { ok: true, reinforced: true, card: nextCard };
  }

  // 2. 新卡写入
  const newCard = writeCardToDiskAndShadow(memoryRoot, shadowDb, {
    ...cardInput,
    scope,
    title,
    body,
    fact_key: factKey,
    valid_from_ms: nowMs,
    event_ts_ms: nowMs,
    created_at_ms: Number(cardInput.created_at_ms) || nowMs,
    last_referenced_ms: nowMs,
    lifecycle_status: 'active',
  });

  // 3. 若带 fact_key，关闭同槽位旧活跃卡（双时态演化，不物理抹除）
  let supersededIds = [];
  if (factKey) {
    const oldCards = shadowDb.prepare(`
      SELECT * FROM memory_cards
      WHERE scope = ? AND fact_key = ? AND id != ? AND lifecycle_status IN ('active','dormant')
    `).all(scope, factKey, newCard.id);
    for (const old of oldCards) {
      const oldTags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(old.id).map((r) => r.tag);
      const oldParts = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(old.id).map((r) => r.uin);
      writeCardToDiskAndShadow(memoryRoot, shadowDb, {
        ...old,
        tags: oldTags,
        participants: oldParts,
        valid_to_ms: nowMs,
        superseded_by: newCard.id,
        lifecycle_status: 'superseded',
      });
      supersededIds.push(old.id);
    }
  }

  return { ok: true, card: newCard, supersededIds };
}

/** 读取当日滚动事件线摘要（专供 Zone A / 换窗接力，保证早上聊完中午晚上绝不失忆） */
export function getTodayTimelineDigest(shadowDb, scope, { dateStr = null, maxItems = 14, maxChars = 700 } = {}) {
  const targetDate = dateStr || toBeijingDateParts().dateStr;
  const rows = shadowDb.prepare(`
    SELECT entry_id, time_str, speaker, summary, importance, ts_ms
    FROM today_timeline
    WHERE scope = ? AND date_str = ?
    ORDER BY ts_ms ASC
  `).all(scope, targetDate);

  if (!rows.length) return { dateStr: targetDate, count: 0, entries: [], text: '' };

  // 保留首段（早上开场）+ 高重要度条目 + 最近动态，确保全天脉络完整不丢早间上下文
  let picked = rows;
  if (rows.length > maxItems) {
    const head = rows.slice(0, 3);
    const tail = rows.slice(-Math.max(5, Math.floor(maxItems * 0.55)));
    const usedIds = new Set([...head, ...tail].map((r) => r.entry_id));
    const midBudget = Math.max(0, maxItems - head.length - tail.length);
    const mid = rows
      .filter((r) => !usedIds.has(r.entry_id))
      .sort((a, b) => b.importance - a.importance)
      .slice(0, midBudget)
      .sort((a, b) => a.ts_ms - b.ts_ms);
    picked = [...head, ...mid, ...tail].sort((a, b) => a.ts_ms - b.ts_ms);
  }

  const lines = [];
  let chars = 0;
  for (const r of picked) {
    const line = `- [${r.time_str}] ${r.speaker}: ${r.summary}`;
    if (chars + line.length > maxChars && lines.length >= 3) break;
    lines.push(line);
    chars += line.length + 1;
  }

  return {
    dateStr: targetDate,
    count: rows.length,
    entries: picked,
    text: lines.join('\n'),
  };
}

/** 保存 / 读取跨会话交接指针（包含当日滚动摘要 + 最近 16 条原话） */
export function saveSessionHandoff(runtimeDb, { scope, sessionId = '', summaryText = '', recentTurns = [], nowMs = Date.now() }) {
  const dateStr = toBeijingDateParts(nowMs).dateStr;
  const cleanSummary = sanitizeForDisk(summaryText).slice(0, 1200);
  const safeTurns = (Array.isArray(recentTurns) ? recentTurns : []).slice(-16).map((t) => ({
    at: String(t.at || ''),
    sender: oneLine(t.sender || '', 24),
    isSelf: Boolean(t.isSelf),
    text: oneLine(t.text || '', 140),
  }));
  runtimeDb.prepare(`
    INSERT INTO session_handoffs (scope, last_session_id, date_str, summary_text, recent_turns_json, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET
      last_session_id=excluded.last_session_id,
      date_str=excluded.date_str,
      summary_text=CASE WHEN excluded.summary_text != '' THEN excluded.summary_text ELSE session_handoffs.summary_text END,
      recent_turns_json=CASE WHEN excluded.recent_turns_json != '[]' THEN excluded.recent_turns_json ELSE session_handoffs.recent_turns_json END,
      updated_at_ms=excluded.updated_at_ms
  `).run(scope, String(sessionId), dateStr, cleanSummary, JSON.stringify(safeTurns), nowMs);
}

export function getSessionHandoff(runtimeDb, scope) {
  const row = runtimeDb.prepare('SELECT * FROM session_handoffs WHERE scope = ?').get(scope);
  if (!row) return null;
  let recentTurns = [];
  try { recentTurns = JSON.parse(row.recent_turns_json || '[]'); } catch {}
  return { ...row, recentTurns };
}

/** 提前将当日 HOT 热区切片转正为 L1 长期记忆卡片（自动提炼核心要点并按完整句边界收尾，绝不原样硬截断） */
export function promoteHotChunkToL1(memoryRoot, shadowDb, runtimeDb, chunkId, edits = {}) {
  const hot = shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE chunk_id = ?').get(chunkId);
  if (!hot) throw new Error(`找不到热区切片：${chunkId}`);
  const title = clipAtSentenceBoundary(edits.title || hot.title_preview || '今日对话记忆', 60);
  const body = edits.body
    ? clipAtSentenceBoundary(sanitizeForDisk(edits.body), 380)
    : summarizeHotExcerptToCardBody(hot.raw_excerpt || hot.title_preview, 280);
  const importance = Math.max(0.84, Math.min(1, Number(edits.importance ?? 0.85) || 0.85));
  const tags = Array.isArray(edits.tags) ? edits.tags : ['今日转正'];
  const participants = (() => {
    try { return JSON.parse(hot.participants_json || '[]'); } catch { return []; }
  })();

  const card = writeCardToDiskAndShadow(memoryRoot, shadowDb, {
    scope: hot.scope,
    tier: 'L1',
    kind: edits.kind || 'narrative',
    title,
    body,
    importance,
    tags,
    participants,
    event_date: hot.date_str,
    event_ts_ms: hot.ended_at_ms,
    origin: 'hot_promote',
  });

  withImmediateTx(shadowDb, () => {
    shadowDb.prepare('DELETE FROM today_hot_fts WHERE chunk_id = ?').run(chunkId);
    shadowDb.prepare('DELETE FROM today_hot_chunks WHERE chunk_id = ?').run(chunkId);
  });
  withImmediateTx(runtimeDb, () => {
    runtimeDb.prepare(`
      INSERT OR REPLACE INTO processed_chunks (chunk_id, scope, raw_file_path, date_str, content_sha256, status, attempt_count, produced_cards_json, finished_at_ms, updated_at_ms)
      VALUES (?, ?, ?, ?, ?, 'done', 1, ?, ?, ?)
    `).run(chunkId, hot.scope, hot.raw_file_path, hot.date_str, sha256Hex(hot.raw_excerpt), JSON.stringify([card.id]), Date.now(), Date.now());
  });
  rebuildGraphEdges(shadowDb, { scope: hot.scope });
  return card;
}

/**
 * 0-LLM Auto-Dream & WAL-for-Markdown 可回滚蒸馏：
 * 1. L1 → L2 自动沉降（>7d 未引用且 importance < 0.80），操作前在 distill_ops 预写完整原文快照与 SHA-256；
 * 2. 敏感词自动收口为 private；
 * 3. FadeMem 软退役（helpful/reinforce=0 且 >=14 天且可用度 <0.12 标 retired，可随时恢复）；
 * 4. 昨日当日事件线归档为 1 条 L1 摘要卡（保证昨天白天的经历永远沉淀下来）；
 * 5. 重建预计算星图边与对称邻接表。
 */
export function runAutoDreamDistillation(memoryRoot, shadowDb, runtimeDb, {
  triggerSource = 'scheduled_daily',
  scope = null,
  dryRun = false,
  nowMs = Date.now(),
} = {}) {
  const batchId = `distill_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const summary = {
    batchId,
    dryRun: Boolean(dryRun),
    demotedCount: 0,
    retiredCount: 0,
    privacyFixed: 0,
    archivedTimelines: 0,
    promoSuggested: 0,
    ops: [],
  };

  if (!dryRun) {
    runtimeDb.prepare(`
      INSERT INTO distill_batches (batch_id, trigger_source, status, started_at_ms)
      VALUES (?, ?, 'running', ?)
    `).run(batchId, triggerSource, nowMs);
  }

  let seqNo = 0;
  const recordOpAndApply = (opKind, card, mutateFn, detailText) => {
    seqNo += 1;
    const beforePath = card.file_path;
    const beforeContent = readTextSafe(beforePath, '');
    const beforeSha = sha256Hex(beforeContent);
    const opId = `op_${nowMs.toString(36)}_${seqNo}_${crypto.randomBytes(2).toString('hex')}`;

    summary.ops.push({ opId, opKind, cardId: card.id, title: card.title, detailText });
    if (dryRun) return;

    const updatedCard = mutateFn(card);
    const afterPath = updatedCard.file_path;
    const afterContent = readTextSafe(afterPath, '');
    const afterSha = sha256Hex(afterContent);

    if (beforePath !== afterPath && fs.existsSync(beforePath)) {
      try { fs.unlinkSync(beforePath); } catch {}
    }

    runtimeDb.prepare(`
      INSERT INTO distill_ops (op_id, batch_id, seq_no, op_kind, scope, card_id, title_snapshot, detail_text, before_path, after_path, before_content, before_sha256, after_sha256, reverted, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(opId, batchId, seqNo, opKind, card.scope, card.id, card.title, detailText, beforePath, afterPath, beforeContent, beforeSha, afterSha, nowMs);
  };

  const whereScope = scope ? 'WHERE scope = ?' : '';
  const allCards = scope
    ? shadowDb.prepare(`SELECT * FROM memory_cards ${whereScope}`).all(scope)
    : shadowDb.prepare('SELECT * FROM memory_cards').all();

  const SEVEN_DAYS_MS = 7 * 86_400_000;
  const FOURTEEN_DAYS_MS = 14 * 86_400_000;

  try {
    for (const card of allCards) {
      if (card.lifecycle_status === 'archived' || card.lifecycle_status === 'superseded') continue;
      const tags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(card.id).map((r) => r.tag);
      const participants = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(card.id).map((r) => r.uin);
      const idleMs = nowMs - (Number(card.last_referenced_ms) || Number(card.created_at_ms) || nowMs);

      // (1) 敏感内容自动收口为 private
      const pFlag = detectPrivacyFlag(`${card.title} ${card.body}`);
      if (pFlag.sensitive && card.visibility !== 'private') {
        summary.privacyFixed += 1;
        recordOpAndApply('privacy_fix', card, (c) => writeCardToDiskAndShadow(memoryRoot, shadowDb, {
          ...c, tags, participants, visibility: 'private', privacy_flag: pFlag,
        }), `检测到${pFlag.label}，自动收口为 private`);
        continue;
      }

      // (2) L1 -> L2 自动沉降（严格遵守 importance < 0.80 且 >7d 未引用；pinned 与 first_era 豁免沉降）
      const isPinned = Number(card.pinned) === 1 || card.pinned === true;
      const isFirstEra = Number(card.first_era) === 1 || card.first_era === true;
      if (card.tier === 'L1' && card.lifecycle_status === 'active' && !isPinned && !isFirstEra && Number(card.importance) < 0.80 && idleMs > SEVEN_DAYS_MS) {
        summary.demotedCount += 1;
        recordOpAndApply('demote_l1_to_l2', card, (c) => {
          const nextPath = resolveCardDiskPath(memoryRoot, { ...c, tier: 'L2' });
          return writeCardToDiskAndShadow(memoryRoot, shadowDb, {
            ...c, tags, participants, tier: 'L2', lifecycle_status: 'dormant', file_path: nextPath,
          });
        }, '超过 7 天未引用且重要度 < 0.80，沉降为 L2 休眠卡');
        continue;
      }

      // (3) FadeMem 软退役（非 L0、非 pinned、非 first_era、importance < 0.70、无强化、>=14 天且可用度 < 0.12）
      if (
        card.tier === 'L2'
        && card.lifecycle_status === 'dormant'
        && !isPinned
        && !isFirstEra
        && Number(card.importance) < 0.70
        && (Number(card.reinforce_count) || 0) === 0
        && idleMs > FOURTEEN_DAYS_MS
      ) {
        const avail = computeFadeAvailability(card, nowMs);
        if (avail < 0.12) {
          summary.retiredCount += 1;
          recordOpAndApply('retire_fademem', card, (c) => writeCardToDiskAndShadow(memoryRoot, shadowDb, {
            ...c, tags, participants, lifecycle_status: 'retired',
          }), `FadeMem 可用度降至 ${avail.toFixed(3)}，软退役归档（可随时恢复）`);
        }
      }

      // (4) 高频 L2 卡片提议晋升 L1（仅入审批队列，绝不擅自提权）
      if (!dryRun && card.tier === 'L2' && (Number(card.reinforce_count) || 0) >= 3 && Number(card.importance) >= 0.72) {
        const exists = runtimeDb.prepare(`SELECT 1 FROM distill_promotions WHERE target_id = ? AND status = 'pending'`).get(card.id);
        if (!exists) {
          const promoId = `prm_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
          runtimeDb.prepare(`
            INSERT INTO distill_promotions (promo_id, batch_id, scope, target_type, target_id, from_tier, to_tier, reason, status, created_at_ms)
            VALUES (?, ?, ?, 'card', ?, 'L2', 'L1', ?, 'pending', ?)
          `).run(promoId, batchId, card.scope, card.id, `多次被反复提及（强化 ${card.reinforce_count} 次），建议晋升 L1`, nowMs);
          summary.promoSuggested += 1;
        }
      }
    }

    // (5) 将昨日未归档的当日滚动事件线沉淀为 L1 摘要卡
    if (!dryRun) {
      const todayStr = toBeijingDateParts(nowMs).dateStr;
      const oldDays = shadowDb.prepare(`
        SELECT DISTINCT scope, date_str FROM today_timeline WHERE date_str < ?
      `).all(todayStr);
      for (const d of oldDays) {
        if (scope && d.scope !== scope) continue;
        const digest = getTodayTimelineDigest(shadowDb, d.scope, { dateStr: d.date_str, maxItems: 10, maxChars: 520 });
        if (digest.count >= 2 && digest.text) {
          upsertFactWithEvolution(memoryRoot, shadowDb, runtimeDb, {
            scope: d.scope,
            tier: 'L1',
            kind: 'narrative',
            title: `${d.date_str} 日常对话要点`,
            body: digest.text,
            importance: d.scope === 'owner_private' ? 0.78 : 0.62,
            tags: ['当日汇总', d.date_str],
            event_date: d.date_str,
            origin: 'timeline_rollup',
          });
          summary.archivedTimelines += 1;
        }
        shadowDb.prepare('DELETE FROM today_timeline WHERE scope = ? AND date_str = ?').run(d.scope, d.date_str);
      }

      // 过期 7 天以上的群聊热区切片清理
      const cutoff7d = nowMs - SEVEN_DAYS_MS;
      const staleHot = shadowDb.prepare('SELECT chunk_id FROM today_hot_chunks WHERE ended_at_ms < ?').all(cutoff7d);
      if (staleHot.length > 0) {
        withImmediateTx(shadowDb, () => {
          for (const h of staleHot) {
            shadowDb.prepare('DELETE FROM today_hot_fts WHERE chunk_id = ?').run(h.chunk_id);
            shadowDb.prepare('DELETE FROM today_hot_chunks WHERE chunk_id = ?').run(h.chunk_id);
          }
        });
      }

      // 重建预计算星图边
      summary.graphStats = rebuildGraphEdges(shadowDb, { scope });

      runtimeDb.prepare(`
        UPDATE distill_batches
        SET status = 'completed', demoted_count = ?, retired_count = ?, privacy_fixed = ?, promo_suggested = ?, finished_at_ms = ?
        WHERE batch_id = ?
      `).run(summary.demotedCount, summary.retiredCount, summary.privacyFixed, summary.promoSuggested, Date.now(), batchId);
    }
  } catch (err) {
    if (!dryRun) {
      runtimeDb.prepare(`UPDATE distill_batches SET status = 'failed', error_msg = ?, finished_at_ms = ? WHERE batch_id = ?`)
        .run(err?.message || String(err), Date.now(), batchId);
    }
    throw err;
  }

  return { ok: true, opsCount: seqNo, ...summary };
}

/** 回滚单条蒸馏操作（校验当前磁盘 SHA-256，防止覆盖人工手改，未传 force 返 409） */
export function rollbackDistillOp(memoryRoot, shadowDb, runtimeDb, opId, { force = false } = {}) {
  const op = runtimeDb.prepare('SELECT * FROM distill_ops WHERE op_id = ?').get(opId);
  if (!op) return { ok: false, status: 404, error: '未找到该蒸馏操作记录' };
  if (op.reverted === 1) return { ok: true, alreadyReverted: true, opId };

  if (!force && op.after_sha256 && fs.existsSync(op.after_path)) {
    const currentSha = sha256Hex(readTextSafe(op.after_path, ''));
    if (currentSha !== op.after_sha256) {
      return {
        ok: false,
        status: 409,
        conflict: true,
        error: '该卡片在蒸馏后被手工编辑过，未强制覆盖（传 force: true 可强行回滚）',
        opId,
        cardId: op.card_id,
      };
    }
  }

  if (op.op_kind === 'sleep_llm_create' && !op.before_content) {
    if (op.after_path && fs.existsSync(op.after_path)) {
      try { fs.unlinkSync(op.after_path); } catch {}
    }
    try {
      withImmediateTx(shadowDb, () => {
        shadowDb.prepare('DELETE FROM memory_edges_adj WHERE src_id = ? OR dst_id = ?').run(op.card_id, op.card_id);
        shadowDb.prepare('DELETE FROM memory_edges WHERE from_id = ? OR to_id = ?').run(op.card_id, op.card_id);
        shadowDb.prepare('DELETE FROM card_tags WHERE card_id = ?').run(op.card_id);
        shadowDb.prepare('DELETE FROM card_participants WHERE card_id = ?').run(op.card_id);
        shadowDb.prepare('DELETE FROM card_entities WHERE card_id = ?').run(op.card_id);
        shadowDb.prepare('DELETE FROM memory_fts WHERE card_id = ?').run(op.card_id);
        shadowDb.prepare('DELETE FROM card_embeddings WHERE card_id = ?').run(op.card_id);
        shadowDb.prepare('DELETE FROM memory_cards WHERE id = ?').run(op.card_id);
        if (op.after_path) shadowDb.prepare('DELETE FROM indexed_files WHERE file_path = ?').run(op.after_path);
      });
    } catch {}
    runtimeDb.prepare('UPDATE distill_ops SET reverted = 1, reverted_at_ms = ? WHERE op_id = ?').run(Date.now(), opId);
    return { ok: true, opId, cardId: op.card_id, removedCreated: true, restoredPath: op.after_path };
  }

  atomicWriteFileSync(op.before_path, op.before_content);
  if (op.after_path !== op.before_path && fs.existsSync(op.after_path)) {
    try { fs.unlinkSync(op.after_path); } catch {}
  }

  // 重新索引回滚后的单张卡片
  const raw = readTextSafe(op.before_path, '');
  try {
    // 通过重读恢复索引
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw.replace(/^\uFEFF/, ''));
    if (m) {
      const meta = {};
      for (const line of m[1].split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        try { meta[line.slice(0, idx).trim()] = JSON.parse(line.slice(idx + 1).trim()); } catch {}
      }
      writeCardToDiskAndShadow(memoryRoot, shadowDb, { ...meta, body: m[2].trim(), file_path: op.before_path });
    }
  } catch {}

  runtimeDb.prepare('UPDATE distill_ops SET reverted = 1, reverted_at_ms = ? WHERE op_id = ?').run(Date.now(), opId);
  return { ok: true, opId, cardId: op.card_id, restoredPath: op.before_path };
}

/** 整批逆序回滚蒸馏批次 */
export function rollbackDistillBatch(memoryRoot, shadowDb, runtimeDb, batchId, { force = false } = {}) {
  const ops = runtimeDb.prepare('SELECT op_id FROM distill_ops WHERE batch_id = ? AND reverted = 0 ORDER BY seq_no DESC').all(batchId);
  const restored = [];
  const conflicts = [];
  for (const r of ops) {
    const res = rollbackDistillOp(memoryRoot, shadowDb, runtimeDb, r.op_id, { force });
    if (res.ok) restored.push(r.op_id);
    else if (res.conflict) conflicts.push(res);
  }
  const nextStatus = conflicts.length === 0 ? 'rolled_back' : 'partial_rollback';
  runtimeDb.prepare('UPDATE distill_batches SET status = ? WHERE batch_id = ?').run(nextStatus, batchId);
  rebuildGraphEdges(shadowDb);
  return { ok: conflicts.length === 0, status: nextStatus, restoredCount: restored.length, conflicts };
}

/**
 * 动态睡前 0-Token 自动一句话日记生成（若当天尚未写过日记，则从当日热区与事件线提炼一条简短日记）
 */
export function synthesizeDailyDiaryIfNeeded(memoryRoot, shadowDb, { scope = 'owner_private', mood = '安静', nowMs = Date.now() } = {}) {
  const { dateStr } = toBeijingDateParts(nowMs);
  const existing = shadowDb.prepare('SELECT 1 FROM diary_entries WHERE date_str = ?').get(dateStr);
  if (existing) return { ok: true, skipped: true, reason: '今日已有日记', dateStr };

  const tl = getTodayTimelineDigest(shadowDb, scope, { dateStr, maxItems: 6, maxChars: 260 });
  if (tl.count === 0) return { ok: true, skipped: true, reason: '今日暂无对话素材', dateStr };

  const highlights = tl.entries.slice(-3).map((e) => `${e.time_str} ${e.summary}`).join('；');
  const content = `今天和主人聊了 ${tl.count} 处要紧事：${highlights}`.slice(0, 280);
  const entry = writeDiaryEntryToDiskAndShadow(memoryRoot, shadowDb, {
    date_str: dateStr,
    scope,
    mood,
    content,
    source: 'auto_0tok',
    created_at_ms: nowMs,
  });
  return { ok: true, created: true, entry };
}

/**
 * 周结（小鲸鱼 V2.0.1 精华）：汇总近 7 天日记写进 diary/weekly/YYYY-Www.md，
 * 并挑出最多 3 条最像“真实经历”（正文 >= 35 字且命中事件动词）写入 L1 长期卡片。
 */
export function runWeeklyExperienceDigest(memoryRoot, shadowDb, runtimeDb, { scope = 'owner_private', nowMs = Date.now() } = {}) {
  const weekId = toBeijingIsoWeek(nowMs);
  const sevenDaysAgo = nowMs - 7 * 86_400_000;
  const rows = shadowDb.prepare(`
    SELECT * FROM diary_entries
    WHERE scope = ? AND created_at_ms >= ?
    ORDER BY date_str ASC
  `).all(scope, sevenDaysAgo);

  if (rows.length === 0) return { ok: true, skipped: true, weekId, count: 0 };

  const weeklyPath = path.join(memoryRoot, 'diary', 'weekly', `${weekId}.md`);
  const mdLines = [`# 周结 ${weekId}`, '', `共 ${rows.length} 条日记。`, ''];
  for (const r of rows) {
    mdLines.push(`- ${r.date_str} · ${r.mood || '平静'}｜${oneLine(r.content, 160)}`);
  }
  atomicWriteFileSync(weeklyPath, `${mdLines.join('\n')}\n`);

  // 挑最多 3 条最像真实“经历”的日记转写为 L1 经历卡片
  const EVENT_VERB_RE = /(?:第一次|陪|一起|去了|做了|买了|看了|决定|答应|约定|赢了|吵架|哄|生日|熬夜|生病|拍照|唱歌)/g;
  const ranked = rows
    .filter((r) => String(r.content || '').length >= 30)
    .map((r) => {
      const hits = (String(r.content).match(EVENT_VERB_RE) || []).length;
      return { row: r, score: hits * 40 + Math.min(200, String(r.content).length) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const promoted = [];
  for (const it of ranked) {
    const r = it.row;
    const res = upsertFactWithEvolution(memoryRoot, shadowDb, runtimeDb, {
      scope,
      tier: 'L1',
      kind: 'experience',
      title: `${r.date_str} 共同经历`,
      body: oneLine(r.content, 200),
      importance: 0.80,
      tags: ['周结经历', weekId],
      event_date: r.date_str,
      event_ts_ms: r.created_at_ms,
      origin: 'weekly_digest',
    });
    if (res.ok && res.card) promoted.push(res.card.id);
  }

  return { ok: true, weekId, weeklyPath, diaryCount: rows.length, promotedIds: promoted };
}

/**
 * 群聊防污染 L0 候选提议四道护栏：
 * 1. 非 owner_private 严禁提议 target='private'；
 * 2. 非主人发言直接拒绝；
 * 3. 群来源需跨日复现 (>=2 天或 >=3 次) 才标 ready，每日群来源配额 <=2，全局待审 <=20；
 */
export function proposeL0Candidate(runtimeDb, {
  factKey,
  proposedText,
  sourceScope = 'owner_private',
  sourcePlatform = 'qq',
  target = 'public',
  isOwnerSpeaker = undefined,
  isOwner = false,
  nowMs = Date.now(),
}) {
  const cleanKey = oneLine(factKey, 80);
  const cleanText = sanitizeForDisk(proposedText).slice(0, 200);
  if (!cleanKey || !cleanText) return { ok: false, reason: 'EMPTY' };

  const ownerOk = isOwnerSpeaker !== undefined ? Boolean(isOwnerSpeaker) : Boolean(isOwner);
  if (!ownerOk) {
    return { ok: false, blocked: true, reason: 'NON_OWNER_FORBIDDEN' };
  }
  if (sourceScope !== 'owner_private' && target === 'private') {
    return { ok: false, blocked: true, reason: 'GROUP_TARGET_PRIVATE_FORBIDDEN' };
  }

  const todayStr = toBeijingDateParts(nowMs).dateStr;
  const pendingTotal = Number(runtimeDb.prepare(`SELECT COUNT(*) AS n FROM l0_candidate_audit WHERE status = 'pending'`).get()?.n) || 0;
  const existing = runtimeDb.prepare('SELECT * FROM l0_candidate_audit WHERE fact_key = ?').get(cleanKey);

  if (!existing && pendingTotal >= 20) {
    return { ok: false, blocked: true, reason: 'PENDING_CAP_20' };
  }
  if (!existing && sourceScope !== 'owner_private') {
    const todayStart = nowMs - 86_400_000;
    const grpToday = Number(runtimeDb.prepare(`
      SELECT COUNT(*) AS n FROM l0_candidate_audit
      WHERE source_scope != 'owner_private' AND first_seen_ms >= ?
    `).get(todayStart)?.n) || 0;
    if (grpToday >= 2) {
      return { ok: false, blocked: true, reason: 'GROUP_DAILY_QUOTA_2' };
    }
  }

  if (existing) {
    const days = new Set(JSON.parse(existing.distinct_days || '[]'));
    days.add(todayStr);
    const nextHits = (Number(existing.hit_count) || 1) + 1;
    runtimeDb.prepare(`
      UPDATE l0_candidate_audit
      SET proposed_text = ?, hit_count = ?, distinct_days = ?, last_hit_ms = ?
      WHERE fact_key = ?
    `).run(cleanText, nextHits, JSON.stringify(Array.from(days)), nowMs, cleanKey);
    return { ok: true, factKey: cleanKey, hitCount: nextHits, distinctDays: days.size };
  }

  runtimeDb.prepare(`
    INSERT INTO l0_candidate_audit (fact_key, source_scope, source_platform, target, proposed_text, hit_count, distinct_days, first_seen_ms, last_hit_ms, status)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pending')
  `).run(cleanKey, sourceScope, sourcePlatform, target, cleanText, JSON.stringify([todayStr]), nowMs, nowMs);
  return { ok: true, factKey: cleanKey, hitCount: 1, distinctDays: 1 };
}
