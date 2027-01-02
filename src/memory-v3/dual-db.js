/**
 * Memory V3 双 SQLite 物理分离底座 (src/memory-v3/dual-db.js)
 *
 * - `.shadow/index.sqlite`：派生影子索引库（随时可删除并 100% 从纯文本无损重建）
 * - `.state/runtime.sqlite`：永久运行态库（重建索引绝不触碰：权限/冷却/蒸馏审计/召回诊断/动态作息/好感流水）
 *
 * 工程红线：
 * 1. 兼容 Node 22.16+ & Node 26.11+ (`Database ?? DatabaseSync`)；
 * 2. 启动强制 `:memory:` FTS5 探测，失败立即 Fail-Fast；
 * 3. `PRAGMA busy_timeout = 5000` 严格先于 `journal_mode = WAL`；
 * 4. `withImmediateTx(db, fn)` 支持嵌套 SAVEPOINT，消灭 `SQLITE_BUSY_SNAPSHOT(517)` 与嵌套崩溃。
 */
import fs from 'node:fs';
import path from 'node:path';
import { assertSqliteFts5Ready, openSqliteSafe, withImmediateTx } from '../kernel/sqlite-helper.js';
import { ensureWorldEndSchema } from '../world-end/schema.js';

export { assertSqliteFts5Ready, openSqliteSafe, withImmediateTx };

export const SHADOW_DDL = `
PRAGMA user_version = 3;

CREATE TABLE IF NOT EXISTS indexed_files (
  file_path     TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  file_kind     TEXT NOT NULL,
  mtime_ms      INTEGER NOT NULL,
  size_bytes    INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  parse_status  TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok','corrupt')),
  error_msg     TEXT,
  indexed_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_indexed_files_status ON indexed_files(parse_status);
CREATE INDEX IF NOT EXISTS idx_indexed_files_scope  ON indexed_files(scope, file_kind);

CREATE TABLE IF NOT EXISTS memory_cards (
  id                   TEXT PRIMARY KEY,
  scope                TEXT NOT NULL,
  tier                 TEXT NOT NULL CHECK (tier IN ('L0','L1','L2')),
  kind                 TEXT NOT NULL CHECK (kind IN ('core','narrative','milestone','decision','fact','diary','experience')),
  title                TEXT NOT NULL,
  body                 TEXT NOT NULL,
  fact_key             TEXT,
  event_date           TEXT NOT NULL,
  event_ts_ms          INTEGER NOT NULL,
  created_at           TEXT NOT NULL,
  created_at_ms        INTEGER NOT NULL,
  last_referenced_at   TEXT NOT NULL,
  last_referenced_ms   INTEGER NOT NULL,
  valid_from_ms        INTEGER NOT NULL DEFAULT 0,
  valid_to_ms          INTEGER,
  importance           REAL NOT NULL CHECK (importance >= 0.0 AND importance <= 1.0),
  reinforce_count      INTEGER NOT NULL DEFAULT 0,
  q_value              REAL NOT NULL DEFAULT 0.65,
  pinned               INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  first_era            INTEGER NOT NULL DEFAULT 0 CHECK (first_era IN (0,1)),
  quote                TEXT NOT NULL DEFAULT '',
  causal_of_json       TEXT NOT NULL DEFAULT '[]',
  lifecycle_status     TEXT NOT NULL CHECK (lifecycle_status IN ('active','dormant','superseded','retired','archived')),
  superseded_by        TEXT,
  visibility           TEXT NOT NULL CHECK (visibility IN ('private','scope_only','global')),
  privacy_sensitive    INTEGER NOT NULL DEFAULT 0 CHECK (privacy_sensitive IN (0,1)),
  privacy_category     TEXT,
  privacy_label        TEXT,
  privacy_reasons_json TEXT NOT NULL DEFAULT '[]',
  privacy_auto         INTEGER NOT NULL DEFAULT 0 CHECK (privacy_auto IN (0,1)),
  source_platform      TEXT NOT NULL DEFAULT 'qq',
  origin               TEXT NOT NULL DEFAULT 'chat',
  token_est            INTEGER NOT NULL DEFAULT 0,
  file_path            TEXT NOT NULL,
  frontmatter_hash     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_scope_tier   ON memory_cards(scope, tier, lifecycle_status);
CREATE INDEX IF NOT EXISTS idx_cards_scope_ref    ON memory_cards(scope, last_referenced_ms DESC);
CREATE INDEX IF NOT EXISTS idx_cards_scope_event  ON memory_cards(scope, event_ts_ms ASC);
CREATE INDEX IF NOT EXISTS idx_cards_scope_imp    ON memory_cards(scope, importance DESC);
CREATE INDEX IF NOT EXISTS idx_cards_fact_key     ON memory_cards(scope, fact_key) WHERE fact_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cards_superseded   ON memory_cards(superseded_by) WHERE superseded_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS card_tags (
  scope   TEXT NOT NULL,
  tag     TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
  PRIMARY KEY (scope, tag, card_id)
);
CREATE INDEX IF NOT EXISTS idx_card_tags_card ON card_tags(card_id);

CREATE TABLE IF NOT EXISTS card_participants (
  scope   TEXT NOT NULL,
  uin     TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
  PRIMARY KEY (scope, uin, card_id)
);
CREATE INDEX IF NOT EXISTS idx_card_parts_card ON card_participants(card_id);

CREATE TABLE IF NOT EXISTS card_entities (
  scope   TEXT NOT NULL,
  entity  TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
  PRIMARY KEY (scope, entity, card_id)
);
CREATE INDEX IF NOT EXISTS idx_card_entities_card ON card_entities(card_id);

CREATE TABLE IF NOT EXISTS memory_edges (
  edge_key  TEXT PRIMARY KEY,
  scope     TEXT NOT NULL,
  from_id   TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
  to_id     TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
  edge_kind TEXT NOT NULL CHECK (edge_kind IN ('causal','semantic','tag','person','temporal','entity')),
  is_causal INTEGER NOT NULL DEFAULT 0 CHECK (is_causal IN (0,1)),
  reason    TEXT NOT NULL,
  weight    REAL NOT NULL DEFAULT 1.0
);
CREATE INDEX IF NOT EXISTS idx_edges_scope ON memory_edges(scope, edge_kind);

CREATE TABLE IF NOT EXISTS memory_edges_adj (
  scope     TEXT NOT NULL,
  src_id    TEXT NOT NULL,
  dst_id    TEXT NOT NULL,
  edge_kind TEXT NOT NULL,
  is_causal INTEGER NOT NULL DEFAULT 0,
  reason    TEXT NOT NULL,
  weight    REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (scope, src_id, dst_id)
) WITHOUT ROWID;

-- 索引列严格位于第 0/1 列，保证 bm25(memory_fts, 3.0, 1.0) 精确 3:1 加权
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  title_tokens,
  body_tokens,
  card_id UNINDEXED,
  scope   UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS today_hot_chunks (
  chunk_id          TEXT PRIMARY KEY,
  scope             TEXT NOT NULL,
  date_str          TEXT NOT NULL,
  started_at        TEXT NOT NULL,
  started_at_ms     INTEGER NOT NULL,
  ended_at          TEXT NOT NULL,
  ended_at_ms       INTEGER NOT NULL,
  msg_count         INTEGER NOT NULL DEFAULT 0,
  ambient_only      INTEGER NOT NULL DEFAULT 0 CHECK (ambient_only IN (0,1)),
  participants_json TEXT NOT NULL DEFAULT '[]',
  title_preview     TEXT NOT NULL,
  raw_excerpt       TEXT NOT NULL,
  raw_file_path     TEXT NOT NULL,
  token_est         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_hot_scope_time ON today_hot_chunks(scope, ended_at_ms DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS today_hot_fts USING fts5(
  title_tokens,
  body_tokens,
  chunk_id UNINDEXED,
  scope    UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

-- 当日滚动工作记忆事件线（同日多次换窗累加不覆写，跨日归档）
CREATE TABLE IF NOT EXISTS today_timeline (
  entry_id      TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  date_str      TEXT NOT NULL,
  ts_ms         INTEGER NOT NULL,
  time_str      TEXT NOT NULL,
  speaker       TEXT NOT NULL,
  summary       TEXT NOT NULL,
  importance    REAL NOT NULL DEFAULT 0.6,
  source_kind   TEXT NOT NULL DEFAULT 'chat'
);
CREATE INDEX IF NOT EXISTS idx_timeline_scope_date ON today_timeline(scope, date_str, ts_ms ASC);

CREATE TABLE IF NOT EXISTS card_embeddings (
  card_id       TEXT PRIMARY KEY REFERENCES memory_cards(id) ON DELETE CASCADE,
  scope         TEXT NOT NULL,
  model_id      TEXT NOT NULL,
  dim           INTEGER NOT NULL,
  content_hash  TEXT NOT NULL,
  vec_blob      BLOB NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emb_scope_model ON card_embeddings(scope, model_id);

CREATE TABLE IF NOT EXISTS profiles_l3 (
  scope                  TEXT NOT NULL,
  uin                    TEXT NOT NULL,
  entity_id              TEXT,
  display_name           TEXT NOT NULL,
  aliases_json           TEXT NOT NULL DEFAULT '[]',
  relation               TEXT NOT NULL DEFAULT '',
  color                  TEXT NOT NULL DEFAULT '#38BDF8',
  summary_body           TEXT NOT NULL DEFAULT '',
  tags_json              TEXT NOT NULL DEFAULT '[]',
  relational_script_json TEXT NOT NULL DEFAULT '{}',
  affection_score        REAL NOT NULL DEFAULT 0,
  trust_score            REAL NOT NULL DEFAULT 0,
  intimacy_score         REAL NOT NULL DEFAULT 0,
  interaction_cnt        INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL,
  updated_at_ms          INTEGER NOT NULL,
  file_path              TEXT NOT NULL,
  PRIMARY KEY (scope, uin)
);

CREATE TABLE IF NOT EXISTS self_facts (
  fact_id        TEXT PRIMARY KEY,
  scope          TEXT NOT NULL,
  topic_key      TEXT NOT NULL,
  statement      TEXT NOT NULL,
  confidence     REAL NOT NULL DEFAULT 0.9,
  status         TEXT NOT NULL CHECK (status IN ('active','revised','retracted')),
  revised_by     TEXT,
  source_card_id TEXT,
  first_said_at  TEXT NOT NULL,
  first_said_ms  INTEGER NOT NULL,
  updated_at     TEXT NOT NULL,
  updated_at_ms  INTEGER NOT NULL,
  file_path      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_selffacts_scope ON self_facts(scope, status, topic_key);

CREATE VIRTUAL TABLE IF NOT EXISTS self_facts_fts USING fts5(
  topic_tokens,
  statement_tokens,
  fact_id UNINDEXED,
  scope   UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS promises (
  promise_id        TEXT PRIMARY KEY,
  scope             TEXT NOT NULL,
  promisor          TEXT NOT NULL CHECK (promisor IN ('owner','bot','mutual','other')),
  subject           TEXT NOT NULL,
  due_at            TEXT,
  due_at_ms         INTEGER,
  remind_before_min INTEGER NOT NULL DEFAULT 60,
  status            TEXT NOT NULL CHECK (status IN ('open','reminded','fulfilled','cancelled','expired')),
  source_card_id    TEXT,
  fulfilled_note    TEXT,
  created_at        TEXT NOT NULL,
  created_at_ms     INTEGER NOT NULL,
  updated_at        TEXT NOT NULL,
  updated_at_ms     INTEGER NOT NULL,
  file_path         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_promises_scope_due ON promises(scope, status, due_at_ms ASC);

CREATE TABLE IF NOT EXISTS special_days (
  day_id        TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  title         TEXT NOT NULL,
  calendar_type TEXT NOT NULL CHECK (calendar_type IN ('solar','lunar')),
  month         INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  day           INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
  year_origin   INTEGER,
  lead_days     INTEGER NOT NULL DEFAULT 3,
  importance    REAL NOT NULL DEFAULT 0.95,
  note          TEXT NOT NULL DEFAULT '',
  file_path     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_special_days_scope ON special_days(scope, calendar_type, month, day);

CREATE TABLE IF NOT EXISTS raw_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  scope       TEXT NOT NULL,
  raw_key     TEXT NOT NULL,
  platform    TEXT NOT NULL DEFAULT 'qq',
  ts_ms       INTEGER NOT NULL,
  sender_id   TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  is_self     INTEGER NOT NULL DEFAULT 0,
  is_owner    INTEGER NOT NULL DEFAULT 0,
  message_id  TEXT NOT NULL DEFAULT '',
  text        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_raw_hist_scope_ts ON raw_history(scope, ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_raw_hist_key_ts   ON raw_history(raw_key, ts_ms DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS raw_history_fts USING fts5(
  text_tokens,
  sender_name UNINDEXED,
  scope       UNINDEXED,
  raw_id      UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS diary_entries (
  date_str      TEXT PRIMARY KEY,
  scope         TEXT NOT NULL DEFAULT 'owner_private',
  mood          TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL,
  decision_text TEXT NOT NULL DEFAULT '',
  basis_json    TEXT NOT NULL DEFAULT '[]',
  source        TEXT NOT NULL DEFAULT 'auto_0tok',
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  file_path     TEXT NOT NULL
);
`;

export const RUNTIME_DDL = `
PRAGMA user_version = 3;

CREATE TABLE IF NOT EXISTS session_contexts (
  session_id         TEXT PRIMARY KEY,
  session_token_hash TEXT NOT NULL UNIQUE,
  scope              TEXT NOT NULL,
  platform           TEXT NOT NULL DEFAULT 'qq',
  actor_uin          TEXT NOT NULL DEFAULT '',
  actor_role         TEXT NOT NULL DEFAULT 'owner',
  sandbox_mode       TEXT NOT NULL DEFAULT 'owner_trusted',
  prefix_hash        TEXT NOT NULL DEFAULT '',
  turn_count         INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'active',
  created_at_ms      INTEGER NOT NULL,
  last_active_ms     INTEGER NOT NULL,
  expires_at_ms      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sess_scope_status ON session_contexts(scope, status, last_active_ms DESC);

CREATE TABLE IF NOT EXISTS processed_chunks (
  chunk_id            TEXT NOT NULL,
  scope               TEXT NOT NULL,
  raw_file_path       TEXT NOT NULL,
  date_str            TEXT NOT NULL,
  content_sha256      TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('pending','processing','done','dead_letter')),
  attempt_count       INTEGER NOT NULL DEFAULT 0,
  last_error          TEXT,
  produced_cards_json TEXT NOT NULL DEFAULT '[]',
  started_at_ms       INTEGER,
  finished_at_ms      INTEGER,
  updated_at_ms       INTEGER NOT NULL,
  PRIMARY KEY (scope, chunk_id)
);
CREATE INDEX IF NOT EXISTS idx_proc_status_date ON processed_chunks(status, date_str);

CREATE TABLE IF NOT EXISTS distill_batches (
  batch_id         TEXT PRIMARY KEY,
  trigger_source   TEXT NOT NULL,
  status           TEXT NOT NULL,
  demoted_count    INTEGER NOT NULL DEFAULT 0,
  superseded_count INTEGER NOT NULL DEFAULT 0,
  retired_count    INTEGER NOT NULL DEFAULT 0,
  merged_count     INTEGER NOT NULL DEFAULT 0,
  promo_suggested  INTEGER NOT NULL DEFAULT 0,
  privacy_fixed    INTEGER NOT NULL DEFAULT 0,
  started_at_ms    INTEGER NOT NULL,
  finished_at_ms   INTEGER,
  error_msg        TEXT
);

CREATE TABLE IF NOT EXISTS distill_ops (
  op_id          TEXT PRIMARY KEY,
  batch_id       TEXT NOT NULL REFERENCES distill_batches(batch_id) ON DELETE CASCADE,
  seq_no         INTEGER NOT NULL,
  op_kind        TEXT NOT NULL,
  scope          TEXT NOT NULL,
  card_id        TEXT NOT NULL,
  title_snapshot TEXT NOT NULL,
  detail_text    TEXT NOT NULL,
  before_path    TEXT NOT NULL,
  after_path     TEXT NOT NULL,
  before_content TEXT NOT NULL,
  before_sha256  TEXT NOT NULL,
  after_sha256   TEXT,
  reverted       INTEGER NOT NULL DEFAULT 0 CHECK (reverted IN (0,1)),
  reverted_at_ms INTEGER,
  created_at_ms  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dops_batch_seq ON distill_ops(batch_id, seq_no DESC);

CREATE TABLE IF NOT EXISTS distill_promotions (
  promo_id      TEXT PRIMARY KEY,
  batch_id      TEXT NOT NULL REFERENCES distill_batches(batch_id) ON DELETE CASCADE,
  scope         TEXT NOT NULL,
  target_type   TEXT NOT NULL CHECK (target_type IN ('card','hot_chunk')),
  target_id     TEXT NOT NULL,
  from_tier     TEXT NOT NULL CHECK (from_tier IN ('HOT','L2')),
  to_tier       TEXT NOT NULL CHECK (to_tier IN ('L1')),
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  created_at_ms INTEGER NOT NULL,
  decided_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_dpromo_status ON distill_promotions(status, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS kv_state (
  key           TEXT PRIMARY KEY,
  value_json    TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER
);

CREATE TABLE IF NOT EXISTS injection_cooldowns (
  session_id        TEXT NOT NULL,
  entity_type       TEXT NOT NULL,
  entity_id         TEXT NOT NULL,
  last_injected_ms  INTEGER NOT NULL,
  inject_count      INTEGER NOT NULL DEFAULT 1,
  cooldown_until_ms INTEGER NOT NULL,
  injected_hash     TEXT NOT NULL DEFAULT '',
  injected_title    TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (session_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_cooldown_exp ON injection_cooldowns(cooldown_until_ms);

CREATE TABLE IF NOT EXISTS recall_traces (
  trace_id          TEXT PRIMARY KEY,
  session_id        TEXT NOT NULL,
  turn_no           INTEGER NOT NULL DEFAULT 0,
  scope             TEXT NOT NULL,
  query_text        TEXT NOT NULL,
  query_tokens_json TEXT NOT NULL,
  route_used        TEXT NOT NULL,
  budget_tokens     INTEGER NOT NULL,
  used_tokens       INTEGER NOT NULL,
  latency_ms        REAL NOT NULL,
  candidates_json   TEXT NOT NULL,
  created_at_ms     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_traces_scope_time ON recall_traces(scope, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS l0_candidate_audit (
  fact_key        TEXT PRIMARY KEY,
  source_scope    TEXT NOT NULL,
  source_platform TEXT NOT NULL DEFAULT 'qq',
  target          TEXT NOT NULL CHECK (target IN ('public','private')),
  proposed_text   TEXT NOT NULL DEFAULT '',
  hit_count       INTEGER NOT NULL DEFAULT 1,
  distinct_days   TEXT NOT NULL DEFAULT '[]',
  first_seen_ms   INTEGER NOT NULL,
  last_hit_ms     INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
);

-- 防复学墓碑表（小写规范化哈希 + 词集，避免删掉或讨厌的记忆反复复活）
CREATE TABLE IF NOT EXISTS tombstones (
  tomb_id       TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  text_hash     TEXT NOT NULL,
  tokens_json   TEXT NOT NULL,
  reason        TEXT NOT NULL DEFAULT 'user_deleted',
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tomb_scope_hash ON tombstones(scope, text_hash);

-- 跨会话交接指针（每 scope 最新 handoff 摘要与会话 ID）
CREATE TABLE IF NOT EXISTS session_handoffs (
  scope            TEXT PRIMARY KEY,
  last_session_id  TEXT NOT NULL DEFAULT '',
  date_str         TEXT NOT NULL DEFAULT '',
  summary_text     TEXT NOT NULL DEFAULT '',
  recent_turns_json TEXT NOT NULL DEFAULT '[]',
  updated_at_ms    INTEGER NOT NULL
);

-- 动态作息状态与滚动小时活跃直方图（支持 2 天学习对齐锁定 + 1h 待确认入睡抓包 + Win 开机时间辅助）
CREATE TABLE IF NOT EXISTS circadian_state (
  owner_key                 TEXT PRIMARY KEY DEFAULT 'owner',
  effective_wake_at_ms      INTEGER NOT NULL DEFAULT 0,
  wake_source               TEXT NOT NULL DEFAULT 'init',
  last_owner_msg_at_ms      INTEGER NOT NULL DEFAULT 0,
  last_sleep_enter_at_ms    INTEGER NOT NULL DEFAULT 0,
  is_owner_sleeping         INTEGER NOT NULL DEFAULT 0,
  pending_sleep_at_ms       INTEGER NOT NULL DEFAULT 0,
  pending_sleep_source      TEXT NOT NULL DEFAULT '',
  pending_sleep_busted_at_ms INTEGER NOT NULL DEFAULT 0,
  pending_sleep_busted_action TEXT NOT NULL DEFAULT '',
  learning_mode             TEXT NOT NULL DEFAULT 'learning',
  aligned_days_count        INTEGER NOT NULL DEFAULT 0,
  locked_at_ms              INTEGER NOT NULL DEFAULT 0,
  recalibrate_reason        TEXT NOT NULL DEFAULT '',
  last_os_boot_ms           INTEGER NOT NULL DEFAULT 0,
  drift_streak              INTEGER NOT NULL DEFAULT 0,
  recent_sleep_spans_json   TEXT NOT NULL DEFAULT '[]',
  last_window_refresh_ms    INTEGER NOT NULL DEFAULT 0,
  recalibrate_at_ms         INTEGER NOT NULL DEFAULT 0,
  min_awake_hours_for_sleep REAL NOT NULL DEFAULT 12.0,
  silence_wake_gap_hours    REAL NOT NULL DEFAULT 4.5,
  learned_sleep_start_hour  REAL NOT NULL DEFAULT 1.5,
  learned_sleep_end_hour    REAL NOT NULL DEFAULT 9.0,
  learned_confidence        REAL NOT NULL DEFAULT 0.0,
  ai_sleep_pressure_s       REAL NOT NULL DEFAULT 0.25,
  ai_is_sleeping            INTEGER NOT NULL DEFAULT 0,
  ai_last_tick_ms           INTEGER NOT NULL DEFAULT 0,
  updated_at_ms             INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hourly_activity_14d (
  date_str   TEXT NOT NULL,
  hour       INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  msg_count  INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (date_str, hour)
);

-- 成员好感变更审计与成员关系表（兼容旧版好感与人脉关系）
CREATE TABLE IF NOT EXISTS member_affection_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  scope         TEXT NOT NULL,
  uin           TEXT NOT NULL,
  delta         REAL NOT NULL,
  after_score   REAL NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_afflog_scope_uin ON member_affection_logs(scope, uin, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS member_relations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  scope         TEXT NOT NULL,
  from_uin      TEXT NOT NULL,
  to_uin        TEXT NOT NULL,
  relation_type TEXT NOT NULL DEFAULT 'related',
  note          TEXT NOT NULL DEFAULT '',
  strength      REAL NOT NULL DEFAULT 0.5,
  updated_at_ms INTEGER NOT NULL,
  UNIQUE(scope, from_uin, to_uin)
);

-- 三态私人暗号 / 共同典故（严格按 scope 物理隔离，seed -> confirmed -> dormant，永不删档）
CREATE TABLE IF NOT EXISTS private_lore (
  lore_id               TEXT PRIMARY KEY,
  scope                 TEXT NOT NULL,
  cue_key               TEXT NOT NULL,
  origin_summary        TEXT NOT NULL,
  metaphor_hint         TEXT NOT NULL DEFAULT '',
  stage                 TEXT NOT NULL DEFAULT 'seed' CHECK (stage IN ('seed','confirmed','dormant')),
  human_echo_count      INTEGER NOT NULL DEFAULT 1,
  proactive_count       INTEGER NOT NULL DEFAULT 0,
  cold_count            INTEGER NOT NULL DEFAULT 0,
  created_at_ms         INTEGER NOT NULL,
  confirmed_at_ms       INTEGER NOT NULL DEFAULT 0,
  last_human_mention_ms INTEGER NOT NULL DEFAULT 0,
  last_proactive_ms     INTEGER NOT NULL DEFAULT 0,
  dormant_at_ms         INTEGER NOT NULL DEFAULT 0,
  updated_at_ms         INTEGER NOT NULL,
  UNIQUE(scope, cue_key)
);
CREATE INDEX IF NOT EXISTS idx_private_lore_scope_stage ON private_lore(scope, stage, updated_at_ms DESC);
`;

export function openDualDatabases(memoryRoot) {
  assertSqliteFts5Ready();
  const shadowDir = path.join(memoryRoot, '.shadow');
  const stateDir = path.join(memoryRoot, '.state');
  fs.mkdirSync(shadowDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const shadowPath = path.join(shadowDir, 'index.sqlite');
  const runtimePath = path.join(stateDir, 'runtime.sqlite');
  const shadowDb = openSqliteSafe(shadowPath);
  const runtimeDb = openSqliteSafe(runtimePath);

  shadowDb.exec(SHADOW_DDL);
  runtimeDb.exec(RUNTIME_DDL);
  ensureWorldEndSchema(runtimeDb);

  // 兼容存量 runtime.sqlite 无损补列（V3.1 动态作息 1h 待睡抓包 + 2 天锁定列）
  try {
    const existingCols = new Set(runtimeDb.prepare('PRAGMA table_info(circadian_state)').all().map((c) => c.name));
    const addCols = [
      ['pending_sleep_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ['pending_sleep_source', "TEXT NOT NULL DEFAULT ''"],
      ['pending_sleep_busted_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ['pending_sleep_busted_action', "TEXT NOT NULL DEFAULT ''"],
      ['learning_mode', "TEXT NOT NULL DEFAULT 'learning'"],
      ['aligned_days_count', 'INTEGER NOT NULL DEFAULT 0'],
      ['locked_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ['recalibrate_reason', "TEXT NOT NULL DEFAULT ''"],
      ['last_os_boot_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ['drift_streak', 'INTEGER NOT NULL DEFAULT 0'],
      ['recent_sleep_spans_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['last_window_refresh_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ['recalibrate_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
    ];
    for (const [col, def] of addCols) {
      if (!existingCols.has(col)) {
        runtimeDb.exec(`ALTER TABLE circadian_state ADD COLUMN ${col} ${def}`);
      }
    }
  } catch {}

  // 兼容存量 shadow.sqlite 无损补列（M1 pinned / first_era / quote）
  try {
    const cardCols = new Set(shadowDb.prepare('PRAGMA table_info(memory_cards)').all().map((c) => c.name));
    const addCardCols = [
      ['pinned', 'INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1))'],
      ['first_era', 'INTEGER NOT NULL DEFAULT 0 CHECK (first_era IN (0,1))'],
      ['quote', "TEXT NOT NULL DEFAULT ''"],
      ['causal_of_json', "TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [col, def] of addCardCols) {
      if (!cardCols.has(col)) {
        shadowDb.exec(`ALTER TABLE memory_cards ADD COLUMN ${col} ${def}`);
      }
    }
  } catch {}

  // 兼容存量 shadow.sqlite 无损补列（profiles_l3.relational_script_json）
  try {
    const profCols = new Set(shadowDb.prepare('PRAGMA table_info(profiles_l3)').all().map((c) => c.name));
    if (!profCols.has('relational_script_json')) {
      shadowDb.exec("ALTER TABLE profiles_l3 ADD COLUMN relational_script_json TEXT NOT NULL DEFAULT '{}'");
    }
  } catch {}

  // 兼容存量 runtime.sqlite 无损补列（M2 会话内撤回检测 injected_hash / injected_title）
  try {
    const cdCols = new Set(runtimeDb.prepare('PRAGMA table_info(injection_cooldowns)').all().map((c) => c.name));
    const addCdCols = [
      ['injected_hash', "TEXT NOT NULL DEFAULT ''"],
      ['injected_title', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of addCdCols) {
      if (!cdCols.has(col)) {
        runtimeDb.exec(`ALTER TABLE injection_cooldowns ADD COLUMN ${col} ${def}`);
      }
    }
  } catch {}

  return {
    shadowPath,
    runtimePath,
    shadowDb,
    runtimeDb,
    checkpointAndClose() {
      try { shadowDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
      try { runtimeDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
      try { shadowDb.close(); } catch {}
      try { runtimeDb.close(); } catch {}
    },
  };
}
