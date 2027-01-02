/**
 * Memory V3 纯文本唯一真源目录读写与无损索引重建 (src/memory-v3/store-markdown.js)
 *
 * 目录真源规范（<MEMORY_ROOT>）：
 * - L0/public.md, L0/private.md, L0/self_facts.md, L0/special_days.md
 * - L1/active_summary.md, L1/cards/<slug>/<id>.md, L1/ledgers/<slug>/promises.md
 * - L1/raw/YYYY-MM-DD/<slug>.jsonl, L1/timeline/YYYY-MM-DD/<slug>.jsonl
 * - L2/cards/<slug>/YYYY-MM/<id>.md
 * - L3/profiles/<slug>/<uin>.md, L3/group_raw/<slug>/YYYY-MM-DD.jsonl
 * - diary/YYYY-MM-DD.md, diary/weekly/YYYY-Www.md
 * - archive/owner/YYYY-MM/<date>.jsonl, .trash/
 *
 * 严防 YAML 别名炸弹：采用零外部依赖、严格扁平键值对 + JSON 行数组 Frontmatter，
 * 遇到 `&anchor` / `*alias` 立即标记 corrupt 隔离，不崩整个重建流程。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  atomicWriteFileSync,
  detectPrivacyFlag,
  estTokens,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  scopeToSlug,
  sha256Hex,
  toBeijingDateParts,
} from './fs-safe.js';
import {
  buildFtsTokenString,
  computeLocalHashEmbedding,
  extractEntities,
  float32ToBlob,
  LOCAL_EMBED_DIM,
} from './tokenizer.js';
import { withImmediateTx } from './dual-db.js';

const YAML_ALIAS_BOMB_RE = /(?:^|[\s\[,])&[A-Za-z0-9_-]+|(?:^|[\s\[,])\*[A-Za-z0-9_-]+/;

/** 序列化安全 Frontmatter + Markdown 正文（全字段 JSON 安全编码，杜绝注入与换行破坏） */
export function serializeFrontmatterMd(meta, body) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(meta || {})) {
    if (v === undefined) continue;
    lines.push(`${k}: ${JSON.stringify(v)}`);
  }
  lines.push('---', '', String(body ?? '').trim(), '');
  return lines.join('\n');
}

/** 解析安全 Frontmatter + Markdown 正文（拒收未引号包裹的 YAML 别名炸弹，允许合法 JSON 字符串内出现 &/*） */
export function parseFrontmatterMd(rawContent) {
  const text = String(rawContent ?? '').replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) {
    throw new Error('缺少标准 Frontmatter 区块');
  }
  const fmBlock = m[1];
  const body = m[2].trim();
  const meta = {};
  for (const rawLine of fmBlock.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      if (YAML_ALIAS_BOMB_RE.test(line)) {
        throw new Error('检测到非法 YAML 锚点/别名语法，已隔离');
      }
      continue;
    }
    const key = line.slice(0, colonIdx).trim();
    const valStr = line.slice(colonIdx + 1).trim();
    if (!key) continue;
    try {
      meta[key] = JSON.parse(valStr);
    } catch {
      // 非合法 JSON 值才检测 YAML 锚点/别名炸弹（如 &a [*a, *a]）
      if (YAML_ALIAS_BOMB_RE.test(valStr)) {
        throw new Error('检测到非法 YAML 锚点/别名语法，已隔离');
      }
      // 兼容手写未加引号的纯标量
      if (valStr === 'true') meta[key] = true;
      else if (valStr === 'false') meta[key] = false;
      else if (valStr === 'null') meta[key] = null;
      else if (/^-?\d+(?:\.\d+)?$/.test(valStr)) meta[key] = Number(valStr);
      else meta[key] = valStr.replace(/^['"]|['"]$/g, '');
    }
  }
  return { meta, body, frontmatterHash: sha256Hex(fmBlock) };
}

export function ensureMemoryStoreDirs(memoryRoot) {
  const dirs = [
    'L0',
    'L1/cards',
    'L1/ledgers',
    'L1/raw',
    'L1/timeline',
    'L2/cards',
    'L3/profiles',
    'L3/group_raw',
    'diary/weekly',
    'archive/owner',
    '.trash',
    '.shadow',
    '.state',
  ];
  for (const rel of dirs) {
    fs.mkdirSync(path.join(memoryRoot, rel), { recursive: true });
  }
  const initFiles = [
    ['L0/public.md', '# L0 公开核心事实\n'],
    ['L0/private.md', '# L0 主人私聊核心事实\n'],
    ['L1/active_summary.md', '# 跨周主线摘要\n'],
  ];
  for (const [rel, content] of initFiles) {
    const full = path.join(memoryRoot, rel);
    if (!fs.existsSync(full)) atomicWriteFileSync(full, content);
  }
}

export function resolveCardDiskPath(memoryRoot, card) {
  const slug = scopeToSlug(card.scope);
  const safeId = String(card.id || '').replace(/[^A-Za-z0-9_-]/g, '_');
  if (card.tier === 'L2') {
    const monthStr = String(card.event_date || '').slice(0, 7) || toBeijingDateParts(card.event_ts_ms || Date.now()).monthStr;
    return path.join(memoryRoot, 'L2', 'cards', slug, monthStr, `${safeId}.md`);
  }
  if (card.tier === 'L0') {
    return path.join(memoryRoot, 'L0', 'cards', slug, `${safeId}.md`);
  }
  return path.join(memoryRoot, 'L1', 'cards', slug, `${safeId}.md`);
}

export function resolveProfileDiskPath(memoryRoot, scope, uin) {
  const slug = scopeToSlug(scope);
  const safeUin = String(uin || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(memoryRoot, 'L3', 'profiles', slug, `${safeUin}.md`);
}

export function resolveDiaryDiskPath(memoryRoot, dateStr) {
  const safeDate = String(dateStr || toBeijingDateParts().dateStr).replace(/[^0-9-]/g, '');
  return path.join(memoryRoot, 'diary', `${safeDate}.md`);
}

/** 写入单张记忆卡片到磁盘并同步更新 .shadow 索引、FTS5、标签/实体与本地轻量向量 */
export function writeCardToDiskAndShadow(memoryRoot, shadowDb, rawCard) {
  const nowMs = Date.now();
  const title = oneLine(rawCard.title || rawCard.body || '未命名记忆', 90);
  const body = sanitizeForDisk(rawCard.body || title);
  const scope = String(rawCard.scope || 'owner_private').trim();
  const tier = ['L0', 'L1', 'L2'].includes(rawCard.tier) ? rawCard.tier : 'L1';
  const kind = ['core', 'narrative', 'milestone', 'decision', 'fact', 'diary', 'experience'].includes(rawCard.kind)
    ? rawCard.kind
    : 'fact';
  const importance = Math.min(1, Math.max(0, Number(rawCard.importance ?? 0.65) || 0.65));
  const eventTsMs = Number(rawCard.event_ts_ms) || Number(rawCard.created_at_ms) || nowMs;
  const createdAtMs = Number(rawCard.created_at_ms) || nowMs;
  const lastRefMs = Number(rawCard.last_referenced_ms) || nowMs;
  const eventDate = String(rawCard.event_date || toBeijingDateParts(eventTsMs).dateStr).slice(0, 10);
  const privacy = rawCard.privacy_flag && typeof rawCard.privacy_flag === 'object'
    ? rawCard.privacy_flag
    : detectPrivacyFlag(`${title} ${body}`);
  const visibility = (() => {
    const v = String(rawCard.visibility || (scope === 'owner_private' ? 'private' : 'scope_only'));
    if (scope.startsWith('group:') && v === 'global') return 'scope_only';
    return ['private', 'scope_only', 'global'].includes(v) ? v : 'scope_only';
  })();
  const lifecycle = ['active', 'dormant', 'superseded', 'retired', 'archived'].includes(rawCard.lifecycle_status)
    ? rawCard.lifecycle_status
    : 'active';
  const tags = Array.isArray(rawCard.tags)
    ? [...new Set(rawCard.tags.map((t) => oneLine(t, 28)).filter(Boolean))].slice(0, 12)
    : [];
  const participants = Array.isArray(rawCard.participants)
    ? [...new Set(rawCard.participants.map((p) => oneLine(p, 40)).filter(Boolean))].slice(0, 12)
    : [];

  const card = {
    id: String(rawCard.id || `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`),
    scope,
    tier,
    kind,
    title,
    body,
    fact_key: rawCard.fact_key ? oneLine(rawCard.fact_key, 80) : null,
    event_date: eventDate,
    event_ts_ms: eventTsMs,
    created_at: new Date(createdAtMs).toISOString(),
    created_at_ms: createdAtMs,
    last_referenced_at: new Date(lastRefMs).toISOString(),
    last_referenced_ms: lastRefMs,
    valid_from_ms: Number(rawCard.valid_from_ms) || eventTsMs,
    valid_to_ms: rawCard.valid_to_ms ? Number(rawCard.valid_to_ms) : null,
    importance,
    reinforce_count: Math.max(0, Math.round(Number(rawCard.reinforce_count) || 0)),
    q_value: Math.min(1, Math.max(0.05, Number(rawCard.q_value ?? 0.65) || 0.65)),
    pinned: rawCard.pinned === true || Number(rawCard.pinned) === 1 ? 1 : 0,
    first_era: rawCard.first_era === true || Number(rawCard.first_era) === 1 ? 1 : 0,
    quote: sanitizeForDisk(rawCard.quote || '').slice(0, 260),
    causal_of: (() => {
      if (Array.isArray(rawCard.causal_of)) return [...new Set(rawCard.causal_of.map((x) => oneLine(x, 64)).filter(Boolean))].slice(0, 8);
      if (typeof rawCard.causal_of_json === 'string' && rawCard.causal_of_json.trim()) {
        try {
          const parsed = JSON.parse(rawCard.causal_of_json);
          if (Array.isArray(parsed)) return [...new Set(parsed.map((x) => oneLine(x, 64)).filter(Boolean))].slice(0, 8);
        } catch {}
      }
      return [];
    })(),
    lifecycle_status: lifecycle,
    superseded_by: rawCard.superseded_by ? String(rawCard.superseded_by) : null,
    visibility,
    privacy_sensitive: privacy.sensitive ? 1 : 0,
    privacy_category: privacy.category || null,
    privacy_label: privacy.label || null,
    privacy_reasons_json: JSON.stringify(Array.isArray(privacy.reasons) ? privacy.reasons : []),
    privacy_auto: privacy.auto_detected ? 1 : 0,
    source_platform: String(rawCard.source_platform || 'qq'),
    origin: String(rawCard.origin || 'chat'),
    token_est: estTokens(`${title}\n${body}`),
    tags,
    participants,
  };

  const diskPath = rawCard.file_path && String(rawCard.file_path).startsWith(memoryRoot)
    ? String(rawCard.file_path)
    : resolveCardDiskPath(memoryRoot, card);

  const meta = {
    id: card.id,
    scope: card.scope,
    tier: card.tier,
    kind: card.kind,
    title: card.title,
    fact_key: card.fact_key,
    event_date: card.event_date,
    event_ts_ms: card.event_ts_ms,
    created_at: card.created_at,
    created_at_ms: card.created_at_ms,
    last_referenced_at: card.last_referenced_at,
    last_referenced_ms: card.last_referenced_ms,
    valid_from_ms: card.valid_from_ms,
    valid_to_ms: card.valid_to_ms,
    importance: card.importance,
    reinforce_count: card.reinforce_count,
    q_value: card.q_value,
    pinned: card.pinned,
    first_era: card.first_era,
    quote: card.quote,
    causal_of: card.causal_of,
    lifecycle_status: card.lifecycle_status,
    superseded_by: card.superseded_by,
    visibility: card.visibility,
    privacy_sensitive: card.privacy_sensitive,
    privacy_category: card.privacy_category,
    privacy_label: card.privacy_label,
    privacy_reasons: Array.isArray(privacy.reasons) ? privacy.reasons : [],
    privacy_auto: card.privacy_auto,
    source_platform: card.source_platform,
    origin: card.origin,
    tags: card.tags,
    participants: card.participants,
  };

  const mdContent = serializeFrontmatterMd(meta, card.body);
  atomicWriteFileSync(diskPath, mdContent);
  card.file_path = diskPath;
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(mdContent);
  card.frontmatter_hash = sha256Hex(fmMatch ? fmMatch[1] : JSON.stringify(meta));

  indexCardRowInShadow(shadowDb, card, mdContent);
  return card;
}

/** 将已解析的卡片索引进 .shadow/index.sqlite */
export function indexCardRowInShadow(shadowDb, card, mdContent = '') {
  const titleTokens = buildFtsTokenString(`${card.title} ${(card.tags || []).join(' ')}`);
  const bodyTokens = buildFtsTokenString(`${card.body} ${card.fact_key || ''} ${card.event_date || ''}`);
  const entities = extractEntities(`${card.title} ${card.body}`, { extraTags: card.tags || [] });
  const contentHash = sha256Hex(`${card.title}\n${card.body}`);
  const localVec = computeLocalHashEmbedding(`${card.title} ${(card.tags || []).join(' ')} ${card.body}`, LOCAL_EMBED_DIM);

  withImmediateTx(shadowDb, () => {
    shadowDb.prepare(`
      INSERT INTO memory_cards (
        id, scope, tier, kind, title, body, fact_key, event_date, event_ts_ms,
        created_at, created_at_ms, last_referenced_at, last_referenced_ms,
        valid_from_ms, valid_to_ms, importance, reinforce_count, q_value,
        pinned, first_era, quote, causal_of_json,
        lifecycle_status, superseded_by, visibility,
        privacy_sensitive, privacy_category, privacy_label, privacy_reasons_json, privacy_auto,
        source_platform, origin, token_est, file_path, frontmatter_hash
      ) VALUES (
        @id, @scope, @tier, @kind, @title, @body, @fact_key, @event_date, @event_ts_ms,
        @created_at, @created_at_ms, @last_referenced_at, @last_referenced_ms,
        @valid_from_ms, @valid_to_ms, @importance, @reinforce_count, @q_value,
        @pinned, @first_era, @quote, @causal_of_json,
        @lifecycle_status, @superseded_by, @visibility,
        @privacy_sensitive, @privacy_category, @privacy_label, @privacy_reasons_json, @privacy_auto,
        @source_platform, @origin, @token_est, @file_path, @frontmatter_hash
      )
      ON CONFLICT(id) DO UPDATE SET
        scope=excluded.scope, tier=excluded.tier, kind=excluded.kind,
        title=excluded.title, body=excluded.body, fact_key=excluded.fact_key,
        event_date=excluded.event_date, event_ts_ms=excluded.event_ts_ms,
        last_referenced_at=excluded.last_referenced_at, last_referenced_ms=excluded.last_referenced_ms,
        valid_from_ms=excluded.valid_from_ms, valid_to_ms=excluded.valid_to_ms,
        importance=excluded.importance, reinforce_count=excluded.reinforce_count, q_value=excluded.q_value,
        pinned=excluded.pinned, first_era=excluded.first_era, quote=excluded.quote, causal_of_json=excluded.causal_of_json,
        lifecycle_status=excluded.lifecycle_status, superseded_by=excluded.superseded_by,
        visibility=excluded.visibility,
        privacy_sensitive=excluded.privacy_sensitive, privacy_category=excluded.privacy_category,
        privacy_label=excluded.privacy_label, privacy_reasons_json=excluded.privacy_reasons_json,
        privacy_auto=excluded.privacy_auto, source_platform=excluded.source_platform,
        origin=excluded.origin, token_est=excluded.token_est,
        file_path=excluded.file_path, frontmatter_hash=excluded.frontmatter_hash
    `).run({
      id: card.id,
      scope: card.scope,
      tier: card.tier,
      kind: card.kind,
      title: card.title,
      body: card.body,
      fact_key: card.fact_key ?? null,
      event_date: card.event_date,
      event_ts_ms: card.event_ts_ms,
      created_at: card.created_at,
      created_at_ms: card.created_at_ms,
      last_referenced_at: card.last_referenced_at,
      last_referenced_ms: card.last_referenced_ms,
      valid_from_ms: card.valid_from_ms ?? card.event_ts_ms,
      valid_to_ms: card.valid_to_ms ?? null,
      importance: card.importance,
      reinforce_count: card.reinforce_count ?? 0,
      q_value: card.q_value ?? 0.65,
      pinned: card.pinned === true || Number(card.pinned) === 1 ? 1 : 0,
      first_era: card.first_era === true || Number(card.first_era) === 1 ? 1 : 0,
      quote: sanitizeForDisk(card.quote || '').slice(0, 260),
      causal_of_json: JSON.stringify(Array.isArray(card.causal_of) ? card.causal_of : []),
      lifecycle_status: card.lifecycle_status,
      superseded_by: card.superseded_by ?? null,
      visibility: card.visibility,
      privacy_sensitive: card.privacy_sensitive ? 1 : 0,
      privacy_category: card.privacy_category ?? null,
      privacy_label: card.privacy_label ?? null,
      privacy_reasons_json: card.privacy_reasons_json ?? '[]',
      privacy_auto: card.privacy_auto ? 1 : 0,
      source_platform: card.source_platform || 'qq',
      origin: card.origin || 'chat',
      token_est: card.token_est || estTokens(`${card.title}\n${card.body}`),
      file_path: card.file_path,
      frontmatter_hash: card.frontmatter_hash || '',
    });

    shadowDb.prepare('DELETE FROM memory_fts WHERE card_id = ?').run(card.id);
    shadowDb.prepare('INSERT INTO memory_fts (title_tokens, body_tokens, card_id, scope) VALUES (?, ?, ?, ?)')
      .run(titleTokens, bodyTokens, card.id, card.scope);

    shadowDb.prepare('DELETE FROM card_tags WHERE card_id = ?').run(card.id);
    const insTag = shadowDb.prepare('INSERT OR IGNORE INTO card_tags (scope, tag, card_id) VALUES (?, ?, ?)');
    for (const tag of (card.tags || [])) insTag.run(card.scope, tag, card.id);

    shadowDb.prepare('DELETE FROM card_participants WHERE card_id = ?').run(card.id);
    const insPart = shadowDb.prepare('INSERT OR IGNORE INTO card_participants (scope, uin, card_id) VALUES (?, ?, ?)');
    for (const uin of (card.participants || [])) insPart.run(card.scope, uin, card.id);

    shadowDb.prepare('DELETE FROM card_entities WHERE card_id = ?').run(card.id);
    const insEnt = shadowDb.prepare('INSERT OR IGNORE INTO card_entities (scope, entity, card_id) VALUES (?, ?, ?)');
    for (const ent of entities) insEnt.run(card.scope, ent, card.id);

    // 若尚未存在外部真语义向量，写入/刷新本地 128 维轻量哈希向量
    const existingEmb = shadowDb.prepare('SELECT model_id, content_hash FROM card_embeddings WHERE card_id = ?').get(card.id);
    if (!existingEmb || (existingEmb.model_id === 'local-hash-128' && existingEmb.content_hash !== contentHash)) {
      shadowDb.prepare(`
        INSERT INTO card_embeddings (card_id, scope, model_id, dim, content_hash, vec_blob, updated_at_ms)
        VALUES (?, ?, 'local-hash-128', ?, ?, ?, ?)
        ON CONFLICT(card_id) DO UPDATE SET
          scope=excluded.scope, model_id=excluded.model_id, dim=excluded.dim,
          content_hash=excluded.content_hash, vec_blob=excluded.vec_blob, updated_at_ms=excluded.updated_at_ms
      `).run(card.id, card.scope, LOCAL_EMBED_DIM, contentHash, float32ToBlob(localVec), Date.now());
    }

    try {
      const st = fs.existsSync(card.file_path) ? fs.statSync(card.file_path) : null;
      shadowDb.prepare(`
        INSERT INTO indexed_files (file_path, scope, file_kind, mtime_ms, size_bytes, sha256, parse_status, error_msg, indexed_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, 'ok', NULL, ?)
        ON CONFLICT(file_path) DO UPDATE SET
          mtime_ms=excluded.mtime_ms, size_bytes=excluded.size_bytes, sha256=excluded.sha256,
          parse_status='ok', error_msg=NULL, indexed_at_ms=excluded.indexed_at_ms
      `).run(
        card.file_path,
        card.scope,
        card.tier === 'L2' ? 'card_l2' : 'card_l1',
        st ? Math.round(st.mtimeMs) : Date.now(),
        st ? st.size : Buffer.byteLength(mdContent || card.body, 'utf8'),
        sha256Hex(mdContent || card.body),
        Date.now(),
      );
    } catch {}
  });
}

/** 写入 L3 分群人物档案 Markdown 并索引 */
export function writeProfileToDiskAndShadow(memoryRoot, shadowDb, rawProfile) {
  const scope = String(rawProfile.scope || 'owner_private').trim();
  const uin = String(rawProfile.uin || rawProfile.user_id || '').trim();
  if (!uin) throw new Error('人物档案缺少 uin');
  const nowMs = Date.now();
  const displayName = oneLine(rawProfile.display_name || rawProfile.nickname || uin, 48);
  const summaryBody = sanitizeForDisk(rawProfile.summary_body || rawProfile.summary || '').slice(0, 260);
  const aliases = Array.isArray(rawProfile.aliases) ? [...new Set(rawProfile.aliases.map((a) => oneLine(a, 32)).filter(Boolean))].slice(0, 12) : [];
  const tags = Array.isArray(rawProfile.tags) ? [...new Set(rawProfile.tags.map((t) => oneLine(t, 24)).filter(Boolean))].slice(0, 12) : [];

  const rawScript = rawProfile.relational_script ?? rawProfile.relational_script_json;
  let relationalScript = {};
  if (rawScript && typeof rawScript === 'object' && !Array.isArray(rawScript)) {
    relationalScript = rawScript;
  } else if (typeof rawScript === 'string' && rawScript.trim()) {
    try {
      const parsed = JSON.parse(rawScript);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) relationalScript = parsed;
    } catch {}
  }

  const profile = {
    scope,
    uin,
    entity_id: rawProfile.entity_id || null,
    display_name: displayName,
    aliases,
    relation: oneLine(rawProfile.relation || '', 32),
    color: String(rawProfile.color || '#38BDF8'),
    summary_body: summaryBody,
    tags,
    relational_script: relationalScript,
    affection_score: Number(rawProfile.affection_score ?? 0) || 0,
    trust_score: Number(rawProfile.trust_score ?? 0) || 0,
    intimacy_score: Number(rawProfile.intimacy_score ?? 0) || 0,
    interaction_cnt: Math.max(0, Math.round(Number(rawProfile.interaction_cnt ?? 0) || 0)),
    updated_at: new Date(nowMs).toISOString(),
    updated_at_ms: Number(rawProfile.updated_at_ms) || nowMs,
  };

  const diskPath = resolveProfileDiskPath(memoryRoot, scope, uin);
  const md = serializeFrontmatterMd({
    scope: profile.scope,
    uin: profile.uin,
    entity_id: profile.entity_id,
    display_name: profile.display_name,
    aliases: profile.aliases,
    relation: profile.relation,
    color: profile.color,
    tags: profile.tags,
    relational_script: profile.relational_script,
    affection_score: profile.affection_score,
    trust_score: profile.trust_score,
    intimacy_score: profile.intimacy_score,
    interaction_cnt: profile.interaction_cnt,
    updated_at: profile.updated_at,
    updated_at_ms: profile.updated_at_ms,
  }, profile.summary_body);
  atomicWriteFileSync(diskPath, md);

  withImmediateTx(shadowDb, () => {
    shadowDb.prepare(`
      INSERT INTO profiles_l3 (
        scope, uin, entity_id, display_name, aliases_json, relation, color,
        summary_body, tags_json, relational_script_json, affection_score, trust_score, intimacy_score,
        interaction_cnt, updated_at, updated_at_ms, file_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope, uin) DO UPDATE SET
        entity_id=excluded.entity_id, display_name=excluded.display_name,
        aliases_json=excluded.aliases_json, relation=excluded.relation, color=excluded.color,
        summary_body=excluded.summary_body, tags_json=excluded.tags_json,
        relational_script_json=excluded.relational_script_json,
        affection_score=excluded.affection_score, trust_score=excluded.trust_score,
        intimacy_score=excluded.intimacy_score, interaction_cnt=excluded.interaction_cnt,
        updated_at=excluded.updated_at, updated_at_ms=excluded.updated_at_ms, file_path=excluded.file_path
    `).run(
      profile.scope,
      profile.uin,
      profile.entity_id,
      profile.display_name,
      JSON.stringify(profile.aliases),
      profile.relation,
      profile.color,
      profile.summary_body,
      JSON.stringify(profile.tags),
      JSON.stringify(profile.relational_script),
      profile.affection_score,
      profile.trust_score,
      profile.intimacy_score,
      profile.interaction_cnt,
      profile.updated_at,
      profile.updated_at_ms,
      diskPath,
    );
  });

  return { ...profile, file_path: diskPath };
}

/** 将账本列表（SelfFacts / Promises / SpecialDays）同步持久化到磁盘 JSON-in-MD 真源 */
export function writeLedgerJsonMd(diskPath, title, records) {
  const safeList = Array.isArray(records) ? records : [];
  const md = `# ${title}\n\n\`\`\`json\n${JSON.stringify(safeList, null, 2)}\n\`\`\`\n`;
  atomicWriteFileSync(diskPath, md);
}

export function readLedgerJsonMd(diskPath) {
  if (!fs.existsSync(diskPath)) return [];
  const text = readTextSafe(diskPath, '');
  const m = /```json\s*([\s\S]*?)\s*```/i.exec(text);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 写入单日轻量日记（只改不删原则，保留原情感内容） */
export function writeDiaryEntryToDiskAndShadow(memoryRoot, shadowDb, entry) {
  const nowMs = Date.now();
  const dateStr = String(entry.date_str || toBeijingDateParts(nowMs).dateStr).slice(0, 10);
  const scope = String(entry.scope || 'owner_private');
  const mood = oneLine(entry.mood || '平静', 24);
  const content = sanitizeForDisk(entry.content || '').slice(0, 420);
  const decisionText = oneLine(entry.decision_text || '', 160);
  const basis = Array.isArray(entry.basis) ? entry.basis.map((b) => oneLine(b, 80)).filter(Boolean).slice(0, 4) : [];
  const source = String(entry.source || 'auto_0tok');
  const diskPath = resolveDiaryDiskPath(memoryRoot, dateStr);
  const createdMs = Number(entry.created_at_ms) || nowMs;

  const md = serializeFrontmatterMd({
    date_str: dateStr,
    scope,
    mood,
    decision_text: decisionText,
    basis,
    source,
    created_at_ms: createdMs,
    updated_at_ms: nowMs,
  }, content);
  atomicWriteFileSync(diskPath, md);

  withImmediateTx(shadowDb, () => {
    shadowDb.prepare(`
      INSERT INTO diary_entries (date_str, scope, mood, content, decision_text, basis_json, source, created_at_ms, updated_at_ms, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date_str) DO UPDATE SET
        mood=excluded.mood, content=excluded.content, decision_text=excluded.decision_text,
        basis_json=excluded.basis_json, source=excluded.source, updated_at_ms=excluded.updated_at_ms,
        file_path=excluded.file_path
    `).run(dateStr, scope, mood, content, decisionText, JSON.stringify(basis), source, createdMs, nowMs, diskPath);
  });

  return { date_str: dateStr, scope, mood, content, decision_text: decisionText, basis, source, created_at_ms: createdMs, updated_at_ms: nowMs, file_path: diskPath };
}

function walkFiles(dir, ext = '.md', maxDepth = 5, depth = 0, out = []) {
  if (depth > maxDepth || !fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, ext, maxDepth, depth + 1, out);
    else if (ent.isFile() && ent.name.toLowerCase().endsWith(ext)) out.push(full);
  }
  return out;
}

/**
 * 100% 从纯文本目录无损重建 `.shadow/index.sqlite`（绝不触碰 `.state/runtime.sqlite`）。
 * 遇到坏 YAML 或别名炸弹自动标记 `parse_status='corrupt'` 跳过，不阻断其余重建。
 */
export function rebuildShadowIndexFromDisk(memoryRoot, shadowDb, { rebuildEdgesFn = null } = {}) {
  ensureMemoryStoreDirs(memoryRoot);
  const startedAt = Date.now();
  const stats = { cards: 0, profiles: 0, diaries: 0, selfFacts: 0, promises: 0, specialDays: 0, corruptFiles: [] };

  withImmediateTx(shadowDb, () => {
    shadowDb.exec(`
      DELETE FROM indexed_files;
      DELETE FROM memory_edges_adj;
      DELETE FROM memory_edges;
      DELETE FROM card_entities;
      DELETE FROM card_participants;
      DELETE FROM card_tags;
      DELETE FROM memory_fts;
      DELETE FROM card_embeddings;
      DELETE FROM memory_cards;
      DELETE FROM profiles_l3;
      DELETE FROM self_facts_fts;
      DELETE FROM self_facts;
      DELETE FROM promises;
      DELETE FROM special_days;
      DELETE FROM diary_entries;
    `);
  });

  // 1. 扫描 L0/cards, L1/cards, L2/cards
  const cardDirs = [
    path.join(memoryRoot, 'L0', 'cards'),
    path.join(memoryRoot, 'L1', 'cards'),
    path.join(memoryRoot, 'L2', 'cards'),
  ];
  for (const dir of cardDirs) {
    for (const fp of walkFiles(dir, '.md', 4)) {
      const raw = readTextSafe(fp, '');
      try {
        const { meta, body, frontmatterHash } = parseFrontmatterMd(raw);
        if (!meta.id || !meta.scope) throw new Error('Frontmatter 缺少 id 或 scope');
        const card = {
          id: String(meta.id),
          scope: String(meta.scope),
          tier: ['L0', 'L1', 'L2'].includes(meta.tier) ? meta.tier : 'L1',
          kind: ['core', 'narrative', 'milestone', 'decision', 'fact', 'diary', 'experience'].includes(meta.kind) ? meta.kind : 'fact',
          title: oneLine(meta.title || body || meta.id, 90),
          body: sanitizeForDisk(body),
          fact_key: meta.fact_key || null,
          event_date: String(meta.event_date || toBeijingDateParts(meta.event_ts_ms || Date.now()).dateStr).slice(0, 10),
          event_ts_ms: Number(meta.event_ts_ms) || Number(meta.created_at_ms) || Date.now(),
          created_at: String(meta.created_at || new Date().toISOString()),
          created_at_ms: Number(meta.created_at_ms) || Date.now(),
          last_referenced_at: String(meta.last_referenced_at || meta.created_at || new Date().toISOString()),
          last_referenced_ms: Number(meta.last_referenced_ms) || Number(meta.created_at_ms) || Date.now(),
          valid_from_ms: Number(meta.valid_from_ms) || Number(meta.event_ts_ms) || Date.now(),
          valid_to_ms: meta.valid_to_ms ? Number(meta.valid_to_ms) : null,
          importance: Math.min(1, Math.max(0, Number(meta.importance ?? 0.6) || 0.6)),
          reinforce_count: Math.max(0, Number(meta.reinforce_count) || 0),
          q_value: Math.min(1, Math.max(0.05, Number(meta.q_value ?? 0.65) || 0.65)),
          pinned: meta.pinned === true || Number(meta.pinned) === 1 ? 1 : 0,
          first_era: meta.first_era === true || Number(meta.first_era) === 1 ? 1 : 0,
          quote: sanitizeForDisk(meta.quote || '').slice(0, 260),
          causal_of: Array.isArray(meta.causal_of) ? meta.causal_of.map((x) => oneLine(x, 64)).filter(Boolean) : [],
          lifecycle_status: ['active', 'dormant', 'superseded', 'retired', 'archived'].includes(meta.lifecycle_status) ? meta.lifecycle_status : 'active',
          superseded_by: meta.superseded_by || null,
          visibility: ['private', 'scope_only', 'global'].includes(meta.visibility) ? meta.visibility : 'scope_only',
          privacy_sensitive: meta.privacy_sensitive ? 1 : 0,
          privacy_category: meta.privacy_category || null,
          privacy_label: meta.privacy_label || null,
          privacy_reasons_json: JSON.stringify(Array.isArray(meta.privacy_reasons) ? meta.privacy_reasons : []),
          privacy_auto: meta.privacy_auto ? 1 : 0,
          source_platform: String(meta.source_platform || 'qq'),
          origin: String(meta.origin || 'chat'),
          token_est: estTokens(`${meta.title || ''}\n${body}`),
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          participants: Array.isArray(meta.participants) ? meta.participants : [],
          file_path: fp,
          frontmatter_hash: frontmatterHash,
        };
        indexCardRowInShadow(shadowDb, card, raw);
        stats.cards += 1;
      } catch (err) {
        const msg = err?.message || String(err);
        stats.corruptFiles.push({ file_path: fp, error: msg });
        try {
          const st = fs.statSync(fp);
          shadowDb.prepare(`
            INSERT OR REPLACE INTO indexed_files (file_path, scope, file_kind, mtime_ms, size_bytes, sha256, parse_status, error_msg, indexed_at_ms)
            VALUES (?, 'unknown', 'card_l1', ?, ?, ?, 'corrupt', ?, ?)
          `).run(fp, Math.round(st.mtimeMs), st.size, sha256Hex(raw), msg, Date.now());
        } catch {}
      }
    }
  }

  // 2. 扫描 L3/profiles
  for (const fp of walkFiles(path.join(memoryRoot, 'L3', 'profiles'), '.md', 3)) {
    const raw = readTextSafe(fp, '');
    try {
      const { meta, body } = parseFrontmatterMd(raw);
      if (!meta.scope || !meta.uin) throw new Error('档案缺少 scope 或 uin');
      shadowDb.prepare(`
        INSERT OR REPLACE INTO profiles_l3 (
          scope, uin, entity_id, display_name, aliases_json, relation, color,
          summary_body, tags_json, relational_script_json, affection_score, trust_score, intimacy_score,
          interaction_cnt, updated_at, updated_at_ms, file_path
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(meta.scope),
        String(meta.uin),
        meta.entity_id || null,
        oneLine(meta.display_name || meta.uin, 48),
        JSON.stringify(Array.isArray(meta.aliases) ? meta.aliases : []),
        oneLine(meta.relation || '', 32),
        String(meta.color || '#38BDF8'),
        sanitizeForDisk(body).slice(0, 260),
        JSON.stringify(Array.isArray(meta.tags) ? meta.tags : []),
        JSON.stringify(meta.relational_script && typeof meta.relational_script === 'object' && !Array.isArray(meta.relational_script) ? meta.relational_script : {}),
        Number(meta.affection_score ?? 0) || 0,
        Number(meta.trust_score ?? 0) || 0,
        Number(meta.intimacy_score ?? 0) || 0,
        Math.max(0, Number(meta.interaction_cnt ?? 0) || 0),
        String(meta.updated_at || new Date().toISOString()),
        Number(meta.updated_at_ms) || Date.now(),
        fp,
      );
      stats.profiles += 1;
    } catch (err) {
      stats.corruptFiles.push({ file_path: fp, error: err?.message || String(err) });
    }
  }

  // 3. 扫描日记 diary/YYYY-MM-DD.md（严格 maxDepth=0，绝不扫入 diary/night-thought/ 黑盒私密夜思目录）
  for (const fp of walkFiles(path.join(memoryRoot, 'diary'), '.md', 0)) {
    if (fp.includes('night-thought')) continue;
    if (!/^\d{4}-\d{2}-\d{2}\.md$/i.test(path.basename(fp))) continue;
    const raw = readTextSafe(fp, '');
    try {
      const { meta, body } = parseFrontmatterMd(raw);
      if (meta.blackbox === true) continue;
      const dateStr = String(meta.date_str || path.basename(fp, '.md'));
      shadowDb.prepare(`
        INSERT OR REPLACE INTO diary_entries (date_str, scope, mood, content, decision_text, basis_json, source, created_at_ms, updated_at_ms, file_path)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        dateStr,
        String(meta.scope || 'owner_private'),
        oneLine(meta.mood || '', 24),
        sanitizeForDisk(body),
        oneLine(meta.decision_text || '', 160),
        JSON.stringify(Array.isArray(meta.basis) ? meta.basis : []),
        String(meta.source || 'auto_0tok'),
        Number(meta.created_at_ms) || Date.now(),
        Number(meta.updated_at_ms) || Date.now(),
        fp,
      );
      stats.diaries += 1;
    } catch (err) {
      stats.corruptFiles.push({ file_path: fp, error: err?.message || String(err) });
    }
  }

  // 4. 扫描三大认知账本（self_facts / special_days / promises）
  const sfPath = path.join(memoryRoot, 'L0', 'self_facts.md');
  for (const it of readLedgerJsonMd(sfPath)) {
    if (!it?.fact_id || !it?.statement) continue;
    shadowDb.prepare(`
      INSERT OR REPLACE INTO self_facts (fact_id, scope, topic_key, statement, confidence, status, revised_by, source_card_id, first_said_at, first_said_ms, updated_at, updated_at_ms, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(it.fact_id),
      String(it.scope || 'global_self'),
      oneLine(it.topic_key || 'self', 60),
      sanitizeForDisk(it.statement),
      Number(it.confidence ?? 0.9) || 0.9,
      ['active', 'revised', 'retracted'].includes(it.status) ? it.status : 'active',
      it.revised_by || null,
      it.source_card_id || null,
      String(it.first_said_at || new Date().toISOString()),
      Number(it.first_said_ms) || Date.now(),
      String(it.updated_at || new Date().toISOString()),
      Number(it.updated_at_ms) || Date.now(),
      sfPath,
    );
    shadowDb.prepare('INSERT INTO self_facts_fts (topic_tokens, statement_tokens, fact_id, scope) VALUES (?, ?, ?, ?)')
      .run(buildFtsTokenString(it.topic_key || ''), buildFtsTokenString(it.statement || ''), String(it.fact_id), String(it.scope || 'global_self'));
    stats.selfFacts += 1;
  }

  const sdPath = path.join(memoryRoot, 'L0', 'special_days.md');
  for (const it of readLedgerJsonMd(sdPath)) {
    if (!it?.day_id || !it?.title) continue;
    shadowDb.prepare(`
      INSERT OR REPLACE INTO special_days (day_id, scope, title, calendar_type, month, day, year_origin, lead_days, importance, note, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(it.day_id),
      String(it.scope || 'owner_private'),
      oneLine(it.title, 60),
      it.calendar_type === 'lunar' ? 'lunar' : 'solar',
      Math.min(12, Math.max(1, Number(it.month) || 1)),
      Math.min(31, Math.max(1, Number(it.day) || 1)),
      it.year_origin ? Number(it.year_origin) : null,
      Math.max(0, Number(it.lead_days ?? 3) || 0),
      Math.min(1, Math.max(0, Number(it.importance ?? 0.95) || 0.95)),
      oneLine(it.note || '', 160),
      sdPath,
    );
    stats.specialDays += 1;
  }

  for (const fp of walkFiles(path.join(memoryRoot, 'L1', 'ledgers'), '.md', 3)) {
    if (path.basename(fp) !== 'promises.md') continue;
    for (const it of readLedgerJsonMd(fp)) {
      if (!it?.promise_id || !it?.subject) continue;
      shadowDb.prepare(`
        INSERT OR REPLACE INTO promises (promise_id, scope, promisor, subject, due_at, due_at_ms, remind_before_min, status, source_card_id, fulfilled_note, created_at, created_at_ms, updated_at, updated_at_ms, file_path)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(it.promise_id),
        String(it.scope || 'owner_private'),
        ['owner', 'bot', 'mutual', 'other'].includes(it.promisor) ? it.promisor : 'mutual',
        sanitizeForDisk(it.subject).slice(0, 220),
        it.due_at || null,
        it.due_at_ms ? Number(it.due_at_ms) : null,
        Math.max(0, Number(it.remind_before_min ?? 60) || 60),
        ['open', 'reminded', 'fulfilled', 'cancelled', 'expired'].includes(it.status) ? it.status : 'open',
        it.source_card_id || null,
        it.fulfilled_note || null,
        String(it.created_at || new Date().toISOString()),
        Number(it.created_at_ms) || Date.now(),
        String(it.updated_at || new Date().toISOString()),
        Number(it.updated_at_ms) || Date.now(),
        fp,
      );
      stats.promises += 1;
    }
  }

  if (typeof rebuildEdgesFn === 'function') {
    stats.edges = rebuildEdgesFn(shadowDb);
  }
  stats.elapsedMs = Date.now() - startedAt;
  return { ok: true, corrupt: stats.corruptFiles.length, ...stats };
}
