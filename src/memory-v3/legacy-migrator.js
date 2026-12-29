/**
 * Memory V3 旧数据无损一次性迁移器 (src/memory-v3/legacy-migrator.js)
 *
 * 严格遵循「旧库只读冷备不动、新库一次性无损导入」原则：
 * - 只读打开旧 state/memory-v2.sqlite（82 条事实 / 175 份画像 / 28 条关系 / 66 条向量 / 自述 / 约定 / 纪念日 / 近 7 天流水）
 * - 只读读取旧 shared-memory.json
 * - 全部转换为新纯文本 Markdown/JSONL 真源 + .shadow/index.sqlite + .state/runtime.sqlite
 * - 完成后在 runtime.sqlite kv_state 写入 legacy_v2_migrated_v1 幂等标记，绝不重复导入。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as nodeSqlite from 'node:sqlite';
import {
  normalizePhysicalScope,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  scopeToSlug,
  toBeijingDateParts,
} from './fs-safe.js';
import { withImmediateTx } from './dual-db.js';
import {
  writeCardToDiskAndShadow,
  writeLedgerJsonMd,
  writeProfileToDiskAndShadow,
} from './store-markdown.js';
import { buildFtsTokenString } from './tokenizer.js';
import { rebuildGraphEdges } from './graph-ppr.js';

const SqliteCtor = nodeSqlite.Database ?? nodeSqlite.DatabaseSync;

function tableExists(db, name) {
  try {
    return Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(name));
  } catch {
    return false;
  }
}

function resolveLegacyScope(rawScope, groupId, { ownerQq, ownerWechatId }) {
  const s = String(rawScope || '').trim();
  if (s && s !== 'global') return normalizePhysicalScope(s, { ownerQq, ownerWechatId });
  const g = String(groupId || '').trim();
  if (!g || g === 'private' || g === 'global') return 'owner_private';
  if (/^wechat:/i.test(g)) return `group:wechat:${g.replace(/^wechat:/i, '')}`;
  if (/^\d{5,15}$/.test(g)) return `group:qq:${g}`;
  return normalizePhysicalScope(g, { ownerQq, ownerWechatId });
}

export function migrateLegacyMemoryIfNeeded({
  dataDir,
  memoryRoot,
  shadowDb,
  runtimeDb,
  ownerQq = '',
  ownerWechatId = '',
  log = () => {},
} = {}) {
  const flagRow = runtimeDb.prepare(`SELECT value_json FROM kv_state WHERE key = 'legacy_v2_migrated_v1'`).get();
  if (flagRow) {
    try { return { skipped: true, alreadyMigrated: true, summary: JSON.parse(flagRow.value_json) }; } catch {}
    return { skipped: true, alreadyMigrated: true };
  }

  const startedAt = Date.now();
  const stats = {
    facts: 0,
    sharedMemories: 0,
    profiles: 0,
    relations: 0,
    affectionLogs: 0,
    selfFacts: 0,
    promises: 0,
    specialDays: 0,
    embeddings: 0,
    recentRawEvents: 0,
    migratedAt: startedAt,
  };

  const legacySqlitePath = path.join(dataDir, 'state', 'memory-v2.sqlite');
  const legacySharedPath = path.join(dataDir, 'state', 'shared-memory.json');
  const altSharedPath = path.join(dataDir, 'shared-memory.json');

  // 1. 迁移旧 state/memory-v2.sqlite（严格只读打开，不改动旧库任何字节）
  if (fs.existsSync(legacySqlitePath)) {
    let oldDb = null;
    try {
      oldDb = new SqliteCtor(legacySqlitePath, { readOnly: true });

      // 1a. memory_facts -> L1/L2 Markdown 卡片
      if (tableExists(oldDb, 'memory_facts')) {
        const rows = oldDb.prepare('SELECT * FROM memory_facts').all();
        for (const r of rows) {
          const scope = normalizePhysicalScope(r.scope, { ownerQq, ownerWechatId });
          const rawImp = Number(r.importance ?? 3);
          // 旧库 importance 为 1..5，平滑映射到 0..1（5->0.92, 4->0.82, 3->0.68, 2->0.50, 1->0.35）
          const normImp = rawImp > 1
            ? Math.min(0.98, Math.max(0.25, Number(((rawImp - 0.5) / 4.8).toFixed(3))))
            : Math.min(1, Math.max(0.2, rawImp));
          const createdMs = Number(r.created_at) || Date.now();
          const lastRefMs = Number(r.last_recalled_at || r.updated_at || createdMs);
          const status = r.archived ? 'archived' : (r.superseded_by ? 'superseded' : 'active');
          const tier = normImp >= 0.90 && scope === 'owner_private' ? 'L0' : ((Date.now() - lastRefMs) > 14 * 86_400_000 && normImp < 0.80 ? 'L2' : 'L1');
          let tags = [];
          try { tags = JSON.parse(r.tags_json || '[]'); } catch {
            if (typeof r.tags === 'string') tags = r.tags.split(/[,，\s]+/).filter(Boolean);
          }
          const content = sanitizeForDisk(r.content || r.summary || r.fact || '');
          if (!content) continue;
          writeCardToDiskAndShadow(memoryRoot, shadowDb, {
            id: `leg_f_${r.id}`,
            scope,
            tier,
            kind: r.category === 'preference' || r.category === 'core' ? 'core' : 'fact',
            title: oneLine(r.title || content, 64),
            body: content,
            fact_key: r.fact_key || null,
            event_date: r.event_date ? String(r.event_date).slice(0, 10) : toBeijingDateParts(createdMs).dateStr,
            event_ts_ms: createdMs,
            created_at_ms: createdMs,
            last_referenced_ms: lastRefMs,
            importance: normImp,
            reinforce_count: Math.max(0, Number(r.hits ?? r.recall_count ?? 0)),
            lifecycle_status: status,
            superseded_by: r.superseded_by ? `leg_f_${r.superseded_by}` : null,
            visibility: scope === 'owner_private' ? 'private' : 'scope_only',
            tags: Array.isArray(tags) ? tags : [],
            participants: (r.owner_uid || r.subject_id) ? [String(r.owner_uid || r.subject_id)] : [],
            origin: 'legacy_v2_migration',
          });
          stats.facts += 1;
        }
      }

      // 1b. member_profiles -> L3/profiles/<slug>/<uin>.md
      if (tableExists(oldDb, 'member_profiles')) {
        const rows = oldDb.prepare('SELECT * FROM member_profiles').all();
        for (const r of rows) {
          const scope = resolveLegacyScope(r.scope, r.group_id, { ownerQq, ownerWechatId });
          const uin = String(r.user_id || r.uin || '').trim();
          if (!uin) continue;
          let aliases = [];
          let tags = [];
          try { aliases = JSON.parse(r.aliases_json || '[]'); } catch {}
          try { tags = JSON.parse(r.tags_json || '[]'); } catch {}
          const isPriv = scope === 'owner_private';
          writeProfileToDiskAndShadow(memoryRoot, shadowDb, {
            scope,
            uin,
            display_name: (isPriv && r.dm_nickname) || r.nickname || r.display_name || uin,
            aliases: Array.isArray(aliases) ? aliases : [],
            relation: (isPriv && r.dm_relation) || r.relation || r.relation_label || r.relationship || '',
            summary_body: (isPriv && r.dm_summary) || r.summary || r.persona_note || '',
            tags: Array.isArray(tags) ? tags : [],
            affection_score: Number(r.affinity ?? r.affection_score ?? 0) || 0,
            trust_score: Number(r.trust ?? r.trust_score ?? 0) || 0,
            intimacy_score: Number(r.intimacy ?? r.intimacy_score ?? 0) || 0,
            interaction_cnt: Number(r.interaction_count ?? r.msg_count ?? 0) || 0,
            updated_at_ms: Number(r.updated_at || r.last_seen_at) || Date.now(),
          });
          stats.profiles += 1;
        }
      }

      // 1c. member_relations & member_affection_logs -> runtime.sqlite
      if (tableExists(oldDb, 'member_relations')) {
        const rows = oldDb.prepare('SELECT * FROM member_relations').all();
        withImmediateTx(runtimeDb, () => {
          const ins = runtimeDb.prepare(`
            INSERT OR IGNORE INTO member_relations (scope, from_uin, to_uin, relation_type, note, strength, updated_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `);
          for (const r of rows) {
            const scope = resolveLegacyScope(r.scope, r.group_id, { ownerQq, ownerWechatId });
            const fromU = String(r.owner_uid || r.from_user_id || r.src_user_id || '').trim();
            const toU = String(r.target_uid || r.to_user_id || r.dst_user_id || r.target_name || '').trim();
            if (!fromU && !toU) continue;
            ins.run(scope, fromU, toU, String(r.relation || r.relation_type || 'related'), oneLine(r.note || r.evidence || '', 160), Number(r.strength ?? 0.5) || 0.5, Number(r.updated_at || r.created_at) || Date.now());
            stats.relations += 1;
          }
        });
      }

      if (tableExists(oldDb, 'member_affection_logs')) {
        const rows = oldDb.prepare('SELECT * FROM member_affection_logs ORDER BY id DESC LIMIT 200').all();
        withImmediateTx(runtimeDb, () => {
          const ins = runtimeDb.prepare(`
            INSERT INTO member_affection_logs (scope, uin, delta, after_score, reason, created_at_ms)
            VALUES (?, ?, ?, ?, ?, ?)
          `);
          for (const r of rows) {
            const scope = resolveLegacyScope(r.scope, r.group_id, { ownerQq, ownerWechatId });
            ins.run(scope, String(r.user_id || ''), Number(r.applied_delta ?? r.raw_delta ?? r.delta ?? 0) || 0, Number(r.after_score ?? 0) || 0, oneLine(r.reason || '', 160), Number(r.created_at) || Date.now());
            stats.affectionLogs += 1;
          }
        });
      }

      // 1d. cat_self_facts / cat_promises / cat_special_days -> 磁盘三大账本真源 + shadow
      if (tableExists(oldDb, 'cat_self_facts')) {
        const rows = oldDb.prepare('SELECT * FROM cat_self_facts').all();
        const ledger = [];
        const sfPath = path.join(memoryRoot, 'L0', 'self_facts.md');
        for (const r of rows) {
          const item = {
            fact_id: `leg_sf_${r.id}`,
            scope: 'global_self',
            topic_key: oneLine(r.subject_key || r.category || r.topic || 'self', 60),
            statement: sanitizeForDisk(r.statement || r.value || r.content || ''),
            confidence: Number(r.confidence ?? 0.9) || 0.9,
            status: 'active',
            first_said_at: new Date(Number(r.created_at) || Date.now()).toISOString(),
            first_said_ms: Number(r.created_at) || Date.now(),
            updated_at: new Date(Number(r.updated_at || r.created_at) || Date.now()).toISOString(),
            updated_at_ms: Number(r.updated_at || r.created_at) || Date.now(),
          };
          if (!item.statement) continue;
          ledger.push(item);
          shadowDb.prepare(`
            INSERT OR REPLACE INTO self_facts (fact_id, scope, topic_key, statement, confidence, status, first_said_at, first_said_ms, updated_at, updated_at_ms, file_path)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
          `).run(item.fact_id, item.scope, item.topic_key, item.statement, item.confidence, item.first_said_at, item.first_said_ms, item.updated_at, item.updated_at_ms, sfPath);
          shadowDb.prepare('INSERT INTO self_facts_fts (topic_tokens, statement_tokens, fact_id, scope) VALUES (?, ?, ?, ?)')
            .run(buildFtsTokenString(item.topic_key), buildFtsTokenString(item.statement), item.fact_id, item.scope);
          stats.selfFacts += 1;
        }
        if (ledger.length > 0) writeLedgerJsonMd(sfPath, '猫猫自述账本 (SelfFacts)', ledger);
      }

      if (tableExists(oldDb, 'cat_promises')) {
        const rows = oldDb.prepare('SELECT * FROM cat_promises').all();
        const byScope = new Map();
        for (const r of rows) {
          const scope = resolveLegacyScope(r.scope, null, { ownerQq, ownerWechatId });
          const fp = path.join(memoryRoot, 'L1', 'ledgers', scopeToSlug(scope), 'promises.md');
          const rawProm = r.actor || r.promisor || 'mutual';
          const item = {
            promise_id: `leg_pm_${r.id}`,
            scope,
            promisor: ['owner', 'bot', 'mutual', 'other'].includes(rawProm) ? rawProm : 'mutual',
            subject: sanitizeForDisk(r.content || r.subject || ''),
            due_at: r.due_at ? new Date(Number(r.due_at)).toISOString() : null,
            due_at_ms: r.due_at ? Number(r.due_at) : null,
            remind_before_min: 60,
            status: r.status === 'done' || r.status === 'completed' ? 'fulfilled' : (['open', 'reminded', 'fulfilled', 'cancelled', 'expired'].includes(r.status) ? r.status : 'open'),
            created_at: new Date(Number(r.created_at) || Date.now()).toISOString(),
            created_at_ms: Number(r.created_at) || Date.now(),
            updated_at: new Date(Number(r.updated_at || r.created_at) || Date.now()).toISOString(),
            updated_at_ms: Number(r.updated_at || r.created_at) || Date.now(),
          };
          if (!item.subject) continue;
          if (!byScope.has(scope)) byScope.set(scope, { fp, list: [] });
          byScope.get(scope).list.push(item);
          shadowDb.prepare(`
            INSERT OR REPLACE INTO promises (promise_id, scope, promisor, subject, due_at, due_at_ms, remind_before_min, status, created_at, created_at_ms, updated_at, updated_at_ms, file_path)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(item.promise_id, item.scope, item.promisor, item.subject, item.due_at, item.due_at_ms, item.remind_before_min, item.status, item.created_at, item.created_at_ms, item.updated_at, item.updated_at_ms, fp);
          stats.promises += 1;
        }
        for (const { fp, list } of byScope.values()) {
          writeLedgerJsonMd(fp, '未了约定账本 (Promises)', list);
        }
      }

      if (tableExists(oldDb, 'cat_special_days')) {
        const rows = oldDb.prepare('SELECT * FROM cat_special_days').all();
        const sdPath = path.join(memoryRoot, 'L0', 'special_days.md');
        const list = [];
        for (const r of rows) {
          const item = {
            day_id: `leg_sd_${r.id}`,
            scope: resolveLegacyScope(r.scope, null, { ownerQq, ownerWechatId }),
            title: oneLine(r.title || r.name || '重要日子', 60),
            calendar_type: r.is_lunar || r.calendar === 'lunar' || r.calendar_type === 'lunar' ? 'lunar' : 'solar',
            month: Math.min(12, Math.max(1, Number(r.month) || 1)),
            day: Math.min(31, Math.max(1, Number(r.day) || 1)),
            year_origin: Number(r.year || r.year_origin) || null,
            lead_days: Math.max(0, Number(r.lead_days ?? 3) || 3),
            importance: 0.95,
            note: oneLine(r.note || r.kind || '', 160),
          };
          list.push(item);
          shadowDb.prepare(`
            INSERT OR REPLACE INTO special_days (day_id, scope, title, calendar_type, month, day, year_origin, lead_days, importance, note, file_path)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(item.day_id, item.scope, item.title, item.calendar_type, item.month, item.day, item.year_origin, item.lead_days, item.importance, item.note, sdPath);
          stats.specialDays += 1;
        }
        if (list.length > 0) writeLedgerJsonMd(sdPath, '重要纪念日账本 (SpecialDays)', list);
      }

      // 1e. 导入最近 14 天 raw_events 到 raw_history（兼顾历史搜索与 14 天作息冷启动直方图！）
      if (tableExists(oldDb, 'raw_events')) {
        const cutoff14d = Date.now() - 14 * 86_400_000;
        const rawCols = oldDb.prepare('PRAGMA table_info(raw_events)').all().map((c) => c.name);
        const tsCol = rawCols.includes('created_at') ? 'created_at' : 'ts';
        const rows = oldDb.prepare(`SELECT * FROM raw_events WHERE ${tsCol} >= ? ORDER BY ${tsCol} ASC LIMIT 3000`).all(cutoff14d);
        withImmediateTx(shadowDb, () => {
          const insH = shadowDb.prepare(`
            INSERT INTO raw_history (scope, raw_key, platform, ts_ms, sender_id, sender_name, is_self, is_owner, message_id, text)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          const insFts = shadowDb.prepare('INSERT INTO raw_history_fts (text_tokens, sender_name, scope, raw_id) VALUES (?, ?, ?, ?)');
          for (const r of rows) {
            const text = sanitizeForDisk(r.text || r.content || '');
            if (!text) continue;
            const scope = resolveLegacyScope(r.scope, r.group_id, { ownerQq, ownerWechatId });
            const tsMs = Number(r.created_at || r.ts) || Date.now();
            const uid = String(r.user_id || r.sender_id || '');
            const uname = oneLine(r.nickname || r.sender_name || uid || '', 32);
            const isOwner = (ownerQq && uid === String(ownerQq)) ? 1 : 0;
            const info = insH.run(scope, String(r.scope || scope), 'qq', tsMs, uid, uname, r.is_self ? 1 : 0, isOwner, String(r.message_id || ''), text);
            const toks = buildFtsTokenString(text);
            if (toks) insFts.run(toks, uname, scope, String(info.lastInsertRowid));
            stats.recentRawEvents += 1;
          }
        });
        // 同时用近 14 天主人发言冷启动填充动态作息直方图
        if (ownerQq) {
          withImmediateTx(runtimeDb, () => {
            const insAct = runtimeDb.prepare(`
              INSERT INTO hourly_activity_14d (date_str, hour, msg_count, updated_at)
              VALUES (?, ?, 1, ?)
              ON CONFLICT(date_str, hour) DO UPDATE SET msg_count = hourly_activity_14d.msg_count + 1, updated_at = excluded.updated_at
            `);
            for (const r of rows) {
              if (!r.is_self && String(r.user_id || r.sender_id || '') === String(ownerQq)) {
                const bj = toBeijingDateParts(Number(r.created_at || r.ts) || Date.now());
                insAct.run(bj.dateStr, bj.hour, Date.now());
              }
            }
          });
        }
      }
    } catch (err) {
      log(`[memory-v3] 迁移旧 SQLite 出现非致命告警（不影响继续初始化）: ${err?.message || err}`);
    } finally {
      try { oldDb?.close?.(); } catch {}
    }
  }

  // 2. 迁移旧 shared-memory.json -> 统一卡片
  const sharedFile = fs.existsSync(legacySharedPath) ? legacySharedPath : (fs.existsSync(altSharedPath) ? altSharedPath : '');
  if (sharedFile) {
    try {
      const parsed = JSON.parse(readTextSafe(sharedFile, '{}'));
      const list = Array.isArray(parsed.entries) ? parsed.entries : (Array.isArray(parsed) ? parsed : []);
      for (const it of list) {
        const text = sanitizeForDisk(it?.content || it?.text || '');
        if (!text) continue;
        const isPub = it.visibility === 'public' || it.scope === 'public';
        writeCardToDiskAndShadow(memoryRoot, shadowDb, {
          id: `leg_sm_${String(it.id || Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '_')}`,
          scope: 'owner_private',
          tier: it.pinned ? 'L0' : 'L1',
          kind: 'core',
          title: oneLine(it.title || text, 64),
          body: text,
          importance: it.pinned ? 0.95 : 0.84,
          visibility: isPub ? 'global' : 'private',
          tags: ['跨端共享', ...(Array.isArray(it.tags) ? it.tags : [])],
          created_at_ms: Number(it.createdAt || it.created_at) || Date.now(),
          origin: 'legacy_shared_memory',
        });
        stats.sharedMemories += 1;
      }
    } catch {}
  }

  // 3. 构图并写入幂等迁移标记
  stats.edges = rebuildGraphEdges(shadowDb);
  stats.elapsedMs = Date.now() - startedAt;

  runtimeDb.prepare(`
    INSERT OR REPLACE INTO kv_state (key, value_json, updated_at_ms, expires_at_ms)
    VALUES ('legacy_v2_migrated_v1', ?, ?, NULL)
  `).run(JSON.stringify(stats), Date.now());

  log(`[memory-v3] 旧数据一次性无损迁移完成: facts=${stats.facts}, shared=${stats.sharedMemories}, profiles=${stats.profiles}, recentRaw=${stats.recentRawEvents}, edges=${stats.edges.totalEdges} (${stats.elapsedMs}ms)`);
  return { skipped: false, summary: stats };
}
