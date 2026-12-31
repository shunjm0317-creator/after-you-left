/**
 * 「世界的尽头 v2.0」统一认知总线 SQLite Schema 与共享领域常量 (src/world-end/schema.js)
 *
 * 严格遵循单库同事务原则：直接复用 memory-v3 的 runtime.sqlite (node:sqlite WAL)，
 * 绝不引入外部 C++ 驱动或分裂出独立 SQLite 库。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const WORLD_END_DIMENSIONS = Object.freeze([
  'emotional_playbook',
  'subtext_bid_decoder',
  'dyadic_resonance',
  'attachment_anchors_boundaries',
  'blindspot_mirror',
]);

export const DIMENSION_META = Object.freeze({
  emotional_playbook: Object.freeze({
    label: '情绪与安抚',
    prefix: 'ep',
    badgeCls: 'is-cyan',
    defaultHalfLifeDays: 180,
    defaultTierGate: 'tier1_auto',
    defaultScope: 'owner_universal',
  }),
  subtext_bid_decoder: Object.freeze({
    label: '潜台词试探',
    prefix: 'sb',
    badgeCls: 'is-violet',
    defaultHalfLifeDays: 180,
    defaultTierGate: 'tier1_auto',
    defaultScope: 'owner_universal',
  }),
  dyadic_resonance: Object.freeze({
    label: '专属默契',
    prefix: 'dr',
    badgeCls: 'is-indigo',
    defaultHalfLifeDays: 90,
    defaultTierGate: 'tier1_auto',
    defaultScope: 'persona_bound',
  }),
  attachment_anchors_boundaries: Object.freeze({
    label: '安全感与雷区',
    prefix: 'ab',
    badgeCls: 'is-emerald',
    defaultHalfLifeDays: Infinity,
    defaultTierGate: 'tier2_approval',
    defaultScope: 'owner_universal',
  }),
  blindspot_mirror: Object.freeze({
    label: '视角与盲区',
    prefix: 'bm',
    badgeCls: 'is-amber',
    defaultHalfLifeDays: 120,
    defaultTierGate: 'tier2_approval',
    defaultScope: 'owner_universal',
  }),
});

export const TRAIT_STATES = Object.freeze({
  OBSERVATION: 'OBSERVATION',
  HYPOTHESIS: 'HYPOTHESIS',
  PENDING_OWNER_APPROVAL: 'PENDING_OWNER_APPROVAL',
  VERIFIED: 'VERIFIED',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  SUPERSEDED: 'SUPERSEDED',
  DECAYED: 'DECAYED',
  TOMBSTONED: 'TOMBSTONED',
});

export const REGIME_CODES = Object.freeze([
  'ALL',
  'R1_CASUAL_BURST',
  'R2_EMOTIONAL_VULNERABLE',
  'R3_DEEP_RANT_DISCUSS',
  'R4_PROBE_GUARDED',
]);

export const LEGACY_CATEGORY_TO_DIMENSION = Object.freeze({
  style: 'dyadic_resonance',
  interest: 'dyadic_resonance',
  rhythm: 'emotional_playbook',
  blindspot: 'blindspot_mirror',
});

export const EXTERNAL_PROVIDERS = Object.freeze([
  'wechat_moect',
  'x_archive',
  'x_live',
  'douyin_personal',
  'pc_usage',
  'mobile_webhook',
]);

export const RELATION_CONTEXTS = Object.freeze([
  'intimate',
  'close_friend',
  'family',
  'work_school',
  'public_self',
  'device_telemetry',
]);

export const RELATION_LABELS = Object.freeze({
  intimate: '亲密关系',
  close_friend: '挚友死党',
  family: '家人亲属',
  work_school: '工作社交',
  public_self: '本人公开动态',
  device_telemetry: '设备行为',
  universal: '跨语境通用',
  owner_partner: '主人私聊',
});

export const TRAIT_LAYERS = Object.freeze([
  'L1_IDENTITY',
  'L2_EMOTION_DECODER',
  'L3_INTERACTION_PLAYBOOK',
]);

export const MOOD_STATES = Object.freeze([
  'happy_excited',
  'tired_drained',
  'hurt_sad',
  'angry_irritated',
  'guarded_probing',
  'deep_focused',
]);

export const MOOD_LABELS = Object.freeze({
  happy_excited: '开心雀跃',
  tired_drained: '疲惫耗尽',
  hurt_sad: '委屈低落',
  angry_irritated: '烦躁生气',
  guarded_probing: '试探防备',
  deep_focused: '深度专注',
});

export const JOURNAL_MOODS = Object.freeze([
  'calm',
  'happy',
  'tired',
  'stressed',
  'sad',
  'anxious',
  'excited',
]);

export const WORLD_END_V3_DDL = `
CREATE TABLE IF NOT EXISTS world_end_external_sources (
  source_id            TEXT PRIMARY KEY,
  provider             TEXT NOT NULL CHECK (provider IN (
    'wechat_moect', 'x_archive', 'x_live', 'douyin_personal', 'pc_usage', 'mobile_webhook'
  )),
  distill_role         TEXT NOT NULL DEFAULT 'anchor' CHECK (distill_role IN ('anchor', 'rolling', 'both')),
  label                TEXT NOT NULL,
  relation_context     TEXT NOT NULL DEFAULT 'public_self' CHECK (relation_context IN (
    'intimate', 'close_friend', 'family', 'work_school', 'public_self', 'device_telemetry'
  )),
  attribution_tier     TEXT NOT NULL DEFAULT 'C' CHECK (attribution_tier IN ('A', 'B', 'C')),
  allow_proactive_hook INTEGER NOT NULL DEFAULT 0,
  enabled              INTEGER NOT NULL DEFAULT 1,
  config_json          TEXT NOT NULL DEFAULT '{}',
  cursor_json          TEXT NOT NULL DEFAULT '{}',
  baseline_stats_json  TEXT NOT NULL DEFAULT '{}',
  created_at_ms        INTEGER NOT NULL,
  updated_at_ms        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS world_end_ext_events (
  event_id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id          TEXT NOT NULL REFERENCES world_end_external_sources(source_id) ON DELETE CASCADE,
  dedupe_key         TEXT NOT NULL UNIQUE,
  ts_ms              INTEGER NOT NULL,
  bio_day_key        TEXT NOT NULL,
  is_owner           INTEGER NOT NULL CHECK (is_owner IN (0, 1)),
  relation_context   TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'text',
  text_clean         TEXT NOT NULL,
  char_len           INTEGER NOT NULL DEFAULT 0,
  snr_cluster        TEXT NOT NULL DEFAULT '',
  snr_score          REAL NOT NULL DEFAULT 0.0,
  distilled_batch_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_we_ext_src_ts ON world_end_ext_events(source_id, ts_ms ASC);
CREATE INDEX IF NOT EXISTS idx_we_ext_snr ON world_end_ext_events(source_id, distilled_batch_id, snr_score DESC);

CREATE TABLE IF NOT EXISTS world_end_emotion_decoders (
  decoder_id            TEXT PRIMARY KEY,
  mood_state            TEXT NOT NULL CHECK (mood_state IN (
    'happy_excited', 'tired_drained', 'hurt_sad', 'angry_irritated', 'guarded_probing', 'deep_focused'
  )),
  relation_scope        TEXT NOT NULL DEFAULT 'universal',
  text_micro_cues_json  TEXT NOT NULL DEFAULT '[]',
  absence_cues_json     TEXT NOT NULL DEFAULT '[]',
  behavior_cues_json    TEXT NOT NULL DEFAULT '[]',
  effective_soothe      TEXT NOT NULL DEFAULT '',
  avoid_actions         TEXT NOT NULL DEFAULT '',
  evidence_quotes_json  TEXT NOT NULL DEFAULT '[]',
  cross_source_cnt      INTEGER NOT NULL DEFAULT 1,
  state                 TEXT NOT NULL DEFAULT 'PENDING_OWNER_APPROVAL' CHECK (state IN (
    'HYPOTHESIS', 'PENDING_OWNER_APPROVAL', 'VERIFIED', 'TOMBSTONED'
  )),
  updated_at_ms         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS world_end_owner_todos (
  todo_id           TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  detail            TEXT NOT NULL DEFAULT '',
  source_channel    TEXT NOT NULL DEFAULT 'qq_owner',
  priority          TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  due_at_ms         INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped', 'expired')),
  linked_alarm_id   TEXT NOT NULL DEFAULT '',
  evidence_quote    TEXT NOT NULL DEFAULT '',
  last_mentioned_ms INTEGER NOT NULL,
  created_at_ms     INTEGER NOT NULL,
  updated_at_ms     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_we_todos_status_due ON world_end_owner_todos(status, due_at_ms ASC);

CREATE TABLE IF NOT EXISTS world_end_mood_journal (
  bio_day_key        TEXT PRIMARY KEY,
  dominant_mood      TEXT NOT NULL DEFAULT 'calm',
  mood_valence       REAL NOT NULL DEFAULT 0.0,
  energy_level       REAL NOT NULL DEFAULT 0.5,
  summary_text       TEXT NOT NULL DEFAULT '',
  key_triggers_json  TEXT NOT NULL DEFAULT '[]',
  habit_metrics_json TEXT NOT NULL DEFAULT '{}',
  updated_at_ms      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS world_end_drift_reports (
  report_id             TEXT PRIMARY KEY,
  interval_days         INTEGER NOT NULL CHECK (interval_days IN (3, 7)),
  window_start_day      TEXT NOT NULL,
  window_end_day        TEXT NOT NULL,
  overall_status        TEXT NOT NULL CHECK (overall_status IN ('aligned', 'short_term_shift', 'evolution_candidate')),
  speech_diff_json      TEXT NOT NULL DEFAULT '{}',
  mood_trend_summary    TEXT NOT NULL DEFAULT '',
  live_shift_hint       TEXT NOT NULL DEFAULT '',
  evolution_candidates  TEXT NOT NULL DEFAULT '[]',
  consecutive_streak    INTEGER NOT NULL DEFAULT 0,
  created_at_ms         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_we_drift_ts ON world_end_drift_reports(created_at_ms DESC);

CREATE TABLE IF NOT EXISTS world_end_device_usage_hourly (
  device_type   TEXT NOT NULL CHECK (device_type IN ('pc', 'mobile')),
  bio_day_key   TEXT NOT NULL,
  hour_bj       INTEGER NOT NULL CHECK (hour_bj BETWEEN 0 AND 23),
  category      TEXT NOT NULL,
  app_key       TEXT NOT NULL,
  active_sec    INTEGER NOT NULL DEFAULT 0,
  switch_count  INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (device_type, bio_day_key, hour_bj, category, app_key)
);

CREATE TABLE IF NOT EXISTS world_end_distill_jobs (
  job_id          TEXT PRIMARY KEY,
  job_type        TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'completed', 'failed')),
  source_ids_json TEXT NOT NULL DEFAULT '[]',
  total_batches   INTEGER NOT NULL DEFAULT 0,
  done_batches    INTEGER NOT NULL DEFAULT 0,
  processed_msgs  INTEGER NOT NULL DEFAULT 0,
  produced_items  INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT NOT NULL DEFAULT '',
  started_at_ms   INTEGER NOT NULL,
  updated_at_ms   INTEGER NOT NULL
);
`;

const WORLD_END_V3_TRAIT_COLUMNS = Object.freeze([
  ['layer', "TEXT NOT NULL DEFAULT 'L3_INTERACTION_PLAYBOOK'"],
  ['distill_track', "TEXT NOT NULL DEFAULT 'rolling'"],
  ['relation_context', "TEXT NOT NULL DEFAULT 'owner_partner'"],
  ['temporal_class', "TEXT NOT NULL DEFAULT 'slow_core'"],
  ['cross_source_cnt', 'INTEGER NOT NULL DEFAULT 1'],
  ['evidence_sources', "TEXT NOT NULL DEFAULT '[]'"],
  ['valid_period', "TEXT NOT NULL DEFAULT ''"],
]);

export const WORLD_END_V2_DDL = `
CREATE TABLE IF NOT EXISTS world_end_stat_histograms (
  scale           TEXT NOT NULL CHECK (scale IN ('slow_28d', 'fast_2d')),
  regime          TEXT NOT NULL CHECK (regime IN ('ALL', 'R1_CASUAL_BURST', 'R2_EMOTIONAL_VULNERABLE', 'R3_DEEP_RANT_DISCUSS', 'R4_PROBE_GUARDED')),
  turn_bins_json  TEXT NOT NULL,
  bubble_bins_json TEXT NOT NULL,
  effective_mass  REAL NOT NULL DEFAULT 0.0,
  hour_bucket     INTEGER NOT NULL DEFAULT 0,
  hour_msg_count  REAL NOT NULL DEFAULT 0.0,
  acute_cusum_pos REAL NOT NULL DEFAULT 0.0,
  acute_cusum_neg REAL NOT NULL DEFAULT 0.0,
  last_ts_ms      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scale, regime)
);

CREATE TABLE IF NOT EXISTS world_end_cadence_state (
  channel_form         TEXT PRIMARY KEY,
  burst_len_ewma       REAL NOT NULL DEFAULT 1.5,
  inter_gap_ms_ewma    REAL NOT NULL DEFAULT 2200.0,
  reply_latency_ewma   REAL NOT NULL DEFAULT 35000.0,
  pet_name_rate_ewma   REAL NOT NULL DEFAULT 0.0,
  pet_name_tokens_json TEXT NOT NULL DEFAULT '{}',
  absence_streak       INTEGER NOT NULL DEFAULT 0,
  effective_turns      REAL NOT NULL DEFAULT 0.0,
  cadence_users_json   TEXT NOT NULL DEFAULT '{}',
  last_ts_ms           INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS world_end_fast_snapshots (
  snapshot_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  computed_at_ms    INTEGER NOT NULL,
  slow_p25          REAL NOT NULL DEFAULT 0.0,
  slow_p50          REAL NOT NULL DEFAULT 0.0,
  slow_p75          REAL NOT NULL DEFAULT 0.0,
  slow_p90          REAL NOT NULL DEFAULT 0.0,
  fast_p50          REAL NOT NULL DEFAULT 0.0,
  z_med             REAL NOT NULL DEFAULT 0.0,
  effect_d          REAL NOT NULL DEFAULT 0.0,
  length_state      TEXT NOT NULL DEFAULT 'STABLE',
  acute_state       TEXT NOT NULL DEFAULT 'NORMAL',
  absence_alert     INTEGER NOT NULL DEFAULT 0,
  absence_detail    TEXT NOT NULL DEFAULT '',
  probe_rate_z      REAL NOT NULL DEFAULT 0.0,
  vulnerable_rate_z REAL NOT NULL DEFAULT 0.0
);
CREATE INDEX IF NOT EXISTS idx_we_fast_snap_ts ON world_end_fast_snapshots(computed_at_ms DESC);

CREATE TABLE IF NOT EXISTS world_end_traits (
  trait_id             TEXT PRIMARY KEY,
  trait_key            TEXT NOT NULL,
  dimension            TEXT NOT NULL CHECK (dimension IN (
    'emotional_playbook', 'subtext_bid_decoder', 'dyadic_resonance',
    'attachment_anchors_boundaries', 'blindspot_mirror'
  )),
  sub_type             TEXT NOT NULL DEFAULT 'general',
  scope                TEXT NOT NULL DEFAULT 'owner_universal' CHECK (scope IN ('owner_universal', 'persona_bound')),
  persona_id           TEXT NOT NULL DEFAULT '',
  state                TEXT NOT NULL CHECK (state IN (
    'OBSERVATION', 'HYPOTHESIS', 'PENDING_OWNER_APPROVAL',
    'VERIFIED', 'REVIEW_REQUIRED', 'SUPERSEDED', 'DECAYED', 'TOMBSTONED'
  )),
  tier_gate            TEXT NOT NULL DEFAULT 'tier1_auto' CHECK (tier_gate IN ('tier1_auto', 'tier2_approval')),
  channel_origin       TEXT NOT NULL DEFAULT 'implicit_funnel',
  title                TEXT NOT NULL,
  summary_compact      TEXT NOT NULL,
  body_text            TEXT NOT NULL,
  payload_json         TEXT NOT NULL DEFAULT '{}',
  alpha_pos            REAL NOT NULL DEFAULT 0.0,
  beta_neg             REAL NOT NULL DEFAULT 0.0,
  distinct_pos_days    INTEGER NOT NULL DEFAULT 0,
  distinct_pos_sessions INTEGER NOT NULL DEFAULT 0,
  distinct_neg_days    INTEGER NOT NULL DEFAULT 0,
  llm_support_count    INTEGER NOT NULL DEFAULT 0,
  evidence_quote       TEXT NOT NULL DEFAULT '',
  last_evidence_ts_ms  INTEGER NOT NULL DEFAULT 0,
  valid_from_ms        INTEGER NOT NULL DEFAULT 0,
  valid_to_ms          INTEGER,
  supersedes_trait_id  TEXT,
  cooldown_until_ms    INTEGER NOT NULL DEFAULT 0,
  created_at_ms        INTEGER NOT NULL,
  updated_at_ms        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_we_traits_key_state ON world_end_traits(trait_key, state, persona_id);
CREATE INDEX IF NOT EXISTS idx_we_traits_dim_state ON world_end_traits(dimension, state);

CREATE TABLE IF NOT EXISTS world_end_evidence (
  evidence_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  trait_id         TEXT NOT NULL REFERENCES world_end_traits(trait_id) ON DELETE CASCADE,
  source           TEXT NOT NULL CHECK (source IN ('llm_distill', 'implicit_fb', 'autonomy_signal', 'explicit_decl', 'legacy_replay', 'manual')),
  polarity         INTEGER NOT NULL CHECK (polarity IN (1, -1)),
  raw_weight       REAL NOT NULL,
  effective_weight REAL NOT NULL,
  bio_day_key      TEXT NOT NULL,
  session_id       TEXT NOT NULL,
  quote            TEXT NOT NULL DEFAULT '',
  created_at_ms    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_we_ev_trait_day ON world_end_evidence(trait_id, bio_day_key, polarity);

CREATE TABLE IF NOT EXISTS world_end_tombstones (
  tombstone_id           TEXT PRIMARY KEY,
  trait_key              TEXT NOT NULL,
  dimension              TEXT NOT NULL,
  semantic_ngrams_json   TEXT NOT NULL DEFAULT '[]',
  rejected_title         TEXT NOT NULL DEFAULT '',
  rejected_summary       TEXT NOT NULL DEFAULT '',
  rejected_at_ms         INTEGER NOT NULL,
  cooldown_until_ms      INTEGER NOT NULL,
  post_cooldown_bio_days INTEGER NOT NULL DEFAULT 0,
  resurrection_prompted  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_we_tomb_key ON world_end_tombstones(trait_key, dimension);

CREATE TABLE IF NOT EXISTS world_end_watermarks (
  pipeline_name        TEXT PRIMARY KEY,
  last_raw_msg_id      INTEGER NOT NULL DEFAULT 0,
  last_distilled_ts_ms INTEGER NOT NULL DEFAULT 0,
  slow_core_version    INTEGER NOT NULL DEFAULT 0,
  slow_core_hash       TEXT NOT NULL DEFAULT '',
  slow_core_text       TEXT NOT NULL DEFAULT '',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at_ms     INTEGER NOT NULL DEFAULT 0,
  last_bio_day_ran     TEXT NOT NULL DEFAULT '',
  meta_json            TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS world_end_audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts_ms      INTEGER NOT NULL,
  tag        TEXT NOT NULL,
  tone       TEXT NOT NULL DEFAULT '',
  trait_id   TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_we_audit_ts ON world_end_audit_log(ts_ms DESC);
`;

export function ensureWorldEndSchema(runtimeDb) {
  if (!runtimeDb || typeof runtimeDb.exec !== 'function') return false;
  runtimeDb.exec(WORLD_END_V2_DDL);
  runtimeDb.exec(WORLD_END_V3_DDL);
  // 幂等增量迁移 world_end_traits v3.0 列（100% 兼容既有 v2.0 数据）
  try {
    const existingCols = new Set(
      runtimeDb.prepare('PRAGMA table_info(world_end_traits)').all().map((c) => String(c.name || '')),
    );
    for (const [col, def] of WORLD_END_V3_TRAIT_COLUMNS) {
      if (!existingCols.has(col)) {
        runtimeDb.exec(`ALTER TABLE world_end_traits ADD COLUMN ${col} ${def};`);
      }
    }
  } catch {}
  return true;
}

/**
 * 外部源文本导入即脱敏（手机号 / 身份证 / 银行卡 / 验证码 / 密码 / API Key）。
 */
export function redactSensitivePii(raw = '', maxLen = 400) {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\bsk-[a-zA-Z0-9_-]{12,}\b/gi, '[密钥已脱敏]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, '[密钥已脱敏]')
    .replace(/(验证码|动态码|校验码|口令)\s*[:：是为]?\s*\d{4,8}/gi, '$1:[已脱敏]')
    .replace(/(密码|支付密码|开机密码|pwd|password)\s*[:：是为=]\s*\S{3,32}/gi, '$1:[已脱敏]')
    .replace(/(?<![\d])(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)/g, '[手机号已脱敏]')
    .replace(/(?<![\d])\d{17}[\dXx](?!\d)/g, '[身份证已脱敏]')
    .replace(/(?<![\d])(?:62\d{14,17}|4\d{15}|5[1-5]\d{14})(?!\d)/g, '[卡号已脱敏]')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen);
}

/**
 * 仅供无 runtimeDb 传入的隔离单元测试使用：创建原生 node:sqlite 内存数据库。
 */
export function openInMemoryWorldEndDb() {
  const sqlite = require('node:sqlite');
  const Ctor = sqlite.Database ?? sqlite.DatabaseSync;
  const db = new Ctor(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  ensureWorldEndSchema(db);
  return db;
}

export function cleanStr(val, max = 160) {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normalizeDimension(raw, fallback = 'dyadic_resonance') {
  const s = String(raw || '').trim().toLowerCase();
  if (WORLD_END_DIMENSIONS.includes(s)) return s;
  if (LEGACY_CATEGORY_TO_DIMENSION[s]) return LEGACY_CATEGORY_TO_DIMENSION[s];
  return fallback;
}

/**
 * 分维度差异化半衰期（天）：
 * - 硬雷区与核心安全感锚点：Infinity（永不随时间自动遗忘，防“守得太好反而忘掉踩爆”）
 * - 安抚配方 / 潜台词 / 专属称呼暗号：180 天
 * - 视角盲区：120 天
 * - 阶段梗 / 微口癖：45 天
 */
export function resolveVerifiedHalfLifeDays(dimension, subType = '') {
  const dim = normalizeDimension(dimension);
  const sub = String(subType || '').trim().toLowerCase();
  if (dim === 'attachment_anchors_boundaries') {
    if (sub === 'boundary_soft') return 240;
    return Infinity;
  }
  if (dim === 'emotional_playbook' || dim === 'subtext_bid_decoder') return 180;
  if (dim === 'blindspot_mirror') return 120;
  if (dim === 'dyadic_resonance') {
    if (sub === 'pet_name' || sub === 'codeword' || sub === 'shared_topic') return 180;
    return 45;
  }
  return 90;
}

export function resolveTierGate(dimension, subType = '', isSupersede = false) {
  if (isSupersede) return 'tier2_approval';
  const dim = normalizeDimension(dimension);
  const sub = String(subType || '').trim().toLowerCase();
  if (dim === 'blindspot_mirror') return 'tier2_approval';
  if (dim === 'attachment_anchors_boundaries' && sub !== 'anchor') return 'tier2_approval';
  return 'tier1_auto';
}

export function resolveScopeForTrait(dimension, subType = '', explicitScope = '') {
  if (explicitScope === 'owner_universal' || explicitScope === 'persona_bound') {
    return explicitScope;
  }
  const dim = normalizeDimension(dimension);
  const sub = String(subType || '').trim().toLowerCase();
  if (dim === 'dyadic_resonance') {
    if (sub === 'shared_topic' || sub === 'humor_cadence' || sub === 'interest') {
      return 'owner_universal';
    }
    return 'persona_bound';
  }
  return 'owner_universal';
}

export function extractCharBigrams(text = '') {
  const norm = String(text ?? '')
    .toLowerCase()
    .replace(/[\s，,。.！!？?、；;：:~～"'“”‘’（）()\[\]【】《》<>*_\-—]+/g, '');
  if (!norm) return [];
  if (norm.length === 1) return [norm];
  const out = new Set();
  for (let i = 0; i < norm.length - 1; i += 1) {
    out.add(norm.slice(i, i + 2));
  }
  return [...out];
}

export function jaccardSimilarity(aList, bList) {
  const a = aList instanceof Set ? aList : new Set(aList || []);
  const b = bList instanceof Set ? bList : new Set(bList || []);
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * 计算以「主人真实睡眠中点」为切分线的生物日键 (YYYY-MM-DD)：
 * 防止夜猫子在凌晨 23:50 与 00:10 的同一场对话被自然日午夜误切为“跨两天印证”。
 */
export function computeBioDayKey(tsMs = Date.now(), circadianStatus = null) {
  const ts = Number(tsMs) || Date.now();
  const sStart = Number(circadianStatus?.learnedSleepStartHour);
  const sEnd = Number(circadianStatus?.learnedSleepEndHour);
  let sleepMidHour = 5.0; // 默认 01:30–09:00 的中点约 05:15
  if (Number.isFinite(sStart) && Number.isFinite(sEnd)) {
    const dur = ((sEnd - sStart) + 24) % 24 || 7;
    sleepMidHour = (sStart + dur / 2) % 24;
  }
  const shifted = new Date(ts + (8 - sleepMidHour) * 3_600_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function wrapHour24(h) {
  return ((Number(h) % 24) + 24) % 24;
}
