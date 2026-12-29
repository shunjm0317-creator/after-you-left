/**
 * 自驱系统中心 v3.0 · SQLite WAL 单一真相源 (src/autonomy/autonomy-db.js)
 *
 * 工程决策：
 * - 零原生依赖：直接复用 Node 内置 node:sqlite 与 memory-v3 的 .state/runtime.sqlite 连接；
 * - 同库同事务：6+1 张 STRICT 表与 circadian_state / hourly_activity_14d 共库共存，杜绝双库脑裂；
 * - 所有写入统一包裹 withImmediateTx(db, fn)，兼容并发读与嵌套 SAVEPOINT；
 * - 启动自动备份旧 v2 配置并执行幂等无损迁移。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { copyTablesOnceIfEmpty, openSqliteSafe, withImmediateTx } from '../kernel/sqlite-helper.js';
import {
  createDefaultAutonomyV3Config,
  get4amBeijingDayKey,
  getBeijingParts,
  normalizeAutonomyV3Config,
  normalizeTierKey,
} from './drive-engine.js';

export const AUTONOMY_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS autonomy_config (
  scope_key     TEXT PRIMARY KEY,
  version       INTEGER NOT NULL DEFAULT 1,
  config_json   TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS drive_state (
  persona_id           TEXT PRIMARY KEY,
  social_energy        REAL NOT NULL DEFAULT 0.88,
  last_energy_at_ms    INTEGER NOT NULL DEFAULT 0,
  unanswered_count     INTEGER NOT NULL DEFAULT 0,
  consecutive_silent   INTEGER NOT NULL DEFAULT 0,
  last_user_chat_at_ms INTEGER NOT NULL DEFAULT 0,
  last_ai_reply_at_ms  INTEGER NOT NULL DEFAULT 0,
  last_proactive_at_ms INTEGER NOT NULL DEFAULT 0,
  last_proactive_cat   TEXT NOT NULL DEFAULT '',
  last_farewell_at_ms  INTEGER NOT NULL DEFAULT 0,
  owner_goodnight_at_ms INTEGER NOT NULL DEFAULT 0,
  is_sleeping          INTEGER NOT NULL DEFAULT 0,
  sleep_entered_at_ms  INTEGER NOT NULL DEFAULT 0,
  last_woke_up_at_ms   INTEGER NOT NULL DEFAULT 0,
  wake_up_at_ms        INTEGER NOT NULL DEFAULT 0,
  morning_alarm_sent   INTEGER NOT NULL DEFAULT 0,
  temp_unlock_until_ms INTEGER NOT NULL DEFAULT 0,
  kill_switch          INTEGER NOT NULL DEFAULT 0,
  receptivity_json     TEXT NOT NULL DEFAULT '[]',
  recent_events_json   TEXT NOT NULL DEFAULT '[]',
  transient_state_json TEXT NOT NULL DEFAULT '',
  skip_streak_json     TEXT NOT NULL DEFAULT '{}',
  last_special_day_tag TEXT NOT NULL DEFAULT '',
  last_bot_slot_note   TEXT NOT NULL DEFAULT '',
  updated_at_ms        INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS activity_leases (
  lease_id              TEXT PRIMARY KEY,
  persona_id            TEXT NOT NULL DEFAULT 'owner',
  lease_key             TEXT NOT NULL,
  kind                  TEXT NOT NULL,
  busy_hint             TEXT NOT NULL DEFAULT 'soft',
  scene                 TEXT NOT NULL DEFAULT '',
  expected_channels_json TEXT NOT NULL DEFAULT '[]',
  linked_alarm_id       TEXT NOT NULL DEFAULT '',
  source                TEXT NOT NULL DEFAULT 'owner_msg',
  trigger_count         INTEGER NOT NULL DEFAULT 0,
  max_triggers          INTEGER NOT NULL DEFAULT 2,
  cooldown_ms           INTEGER NOT NULL DEFAULT 1200000,
  last_triggered_at_ms  INTEGER NOT NULL DEFAULT 0,
  last_triggered_action TEXT NOT NULL DEFAULT '',
  created_at_ms         INTEGER NOT NULL,
  expires_at_ms         INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'active'
) STRICT;
CREATE INDEX IF NOT EXISTS idx_leases_persona_status ON activity_leases(persona_id, status, expires_at_ms);

CREATE TABLE IF NOT EXISTS thought_outbox (
  thought_id         TEXT PRIMARY KEY,
  persona_id         TEXT NOT NULL DEFAULT 'owner',
  source_key         TEXT NOT NULL DEFAULT '',
  category           TEXT NOT NULL DEFAULT 'life_share',
  title              TEXT NOT NULL,
  angle              TEXT NOT NULL DEFAULT '',
  evidence_json      TEXT NOT NULL DEFAULT '{}',
  urgency            REAL NOT NULL DEFAULT 0.5,
  priority           INTEGER NOT NULL DEFAULT 60,
  promise_id         INTEGER NOT NULL DEFAULT 0,
  fact_id            INTEGER NOT NULL DEFAULT 0,
  state              TEXT NOT NULL DEFAULT 'thought',
  attempts           INTEGER NOT NULL DEFAULT 0,
  followup_status    TEXT NOT NULL DEFAULT 'none',
  followup_due_at_ms INTEGER NOT NULL DEFAULT 0,
  plan_hash          TEXT NOT NULL DEFAULT '',
  last_error         TEXT NOT NULL DEFAULT '',
  created_at_ms      INTEGER NOT NULL,
  updated_at_ms      INTEGER NOT NULL,
  ttl_at_ms          INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_outbox_state ON thought_outbox(persona_id, state, ttl_at_ms);
CREATE INDEX IF NOT EXISTS idx_outbox_source ON thought_outbox(persona_id, source_key, state);
CREATE INDEX IF NOT EXISTS idx_outbox_followup ON thought_outbox(persona_id, followup_status, followup_due_at_ms);

CREATE TABLE IF NOT EXISTS quota_ledger (
  persona_id                TEXT NOT NULL,
  lane                      TEXT NOT NULL,
  day_key                   TEXT NOT NULL,
  sent_count                INTEGER NOT NULL DEFAULT 0,
  inflight_count            INTEGER NOT NULL DEFAULT 0,
  last_fired_at_ms          INTEGER NOT NULL DEFAULT 0,
  cooldown_until_ms         INTEGER NOT NULL DEFAULT 0,
  platform_cooldown_until_ms INTEGER NOT NULL DEFAULT 0,
  fail_streak               INTEGER NOT NULL DEFAULT 0,
  updated_at_ms             INTEGER NOT NULL,
  PRIMARY KEY (persona_id, lane, day_key)
) STRICT;

CREATE TABLE IF NOT EXISTS decision_audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id    TEXT NOT NULL DEFAULT 'owner',
  ts_ms         INTEGER NOT NULL,
  time_str      TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  lane          TEXT NOT NULL DEFAULT '',
  reason_code   TEXT NOT NULL DEFAULT '',
  message       TEXT NOT NULL,
  snapshot_json TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX IF NOT EXISTS idx_audit_ts ON decision_audit_log(persona_id, ts_ms DESC);

CREATE TABLE IF NOT EXISTS event_alarms (
  alarm_id        TEXT PRIMARY KEY,
  persona_id      TEXT NOT NULL DEFAULT 'owner',
  kind            TEXT NOT NULL DEFAULT 'event',
  tier            TEXT NOT NULL DEFAULT 'mid',
  title           TEXT NOT NULL,
  created_at_ms   INTEGER NOT NULL,
  next_fire_at_ms INTEGER NOT NULL,
  repeat_min      INTEGER NOT NULL DEFAULT 15,
  nag_count       INTEGER NOT NULL DEFAULT 0,
  max_nag_count   INTEGER NOT NULL DEFAULT 3,
  last_fired_at_ms INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'active'
) STRICT;
CREATE INDEX IF NOT EXISTS idx_alarms_active ON event_alarms(persona_id, status, next_fire_at_ms);

CREATE TABLE IF NOT EXISTS expectation_notebook (
  entry_id          TEXT PRIMARY KEY,
  persona_id        TEXT NOT NULL DEFAULT 'owner',
  dedupe_key        TEXT NOT NULL DEFAULT '',
  trigger_kind      TEXT NOT NULL DEFAULT 'unannounced_drop',
  cause_summary     TEXT NOT NULL DEFAULT '',
  observed_channel  TEXT NOT NULL DEFAULT '',
  observed_category TEXT NOT NULL DEFAULT '',
  observed_app      TEXT NOT NULL DEFAULT '',
  observed_detail   TEXT NOT NULL DEFAULT '',
  dwell_min         INTEGER NOT NULL DEFAULT 0,
  idle_min          INTEGER NOT NULL DEFAULT 0,
  screenshot_path   TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'noted',
  reply_turns_after INTEGER NOT NULL DEFAULT 0,
  created_at_ms     INTEGER NOT NULL,
  updated_at_ms     INTEGER NOT NULL,
  expires_at_ms     INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_expect_notebook_active ON expectation_notebook(persona_id, status, expires_at_ms);

CREATE TABLE IF NOT EXISTS autonomy_kv (
  persona_id    TEXT NOT NULL DEFAULT 'owner',
  kv_key        TEXT NOT NULL,
  value_json    TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (persona_id, kv_key)
) STRICT;
`;

const AUDIT_MAX_ROWS = 2000;
const AUDIT_MAX_AGE_MS = 7 * 86_400_000;
const VALID_OUTBOX_STATES = new Set(['thought', 'attempted', 'platform_accepted', 'delivered', 'failed', 'expired']);

export function ensureAutonomyTables(db) {
  db.exec(AUTONOMY_SCHEMA_DDL);
}

const AUTONOMY_TABLES = Object.freeze([
  'autonomy_config',
  'drive_state',
  'activity_leases',
  'thought_outbox',
  'quota_ledger',
  'decision_audit_log',
  'event_alarms',
  'expectation_notebook',
  'autonomy_kv',
]);

export function openAutonomyDb({ runtimeDb = null, legacyRuntimeDb = null, stateDir = '', log = () => {} } = {}) {
  let db = runtimeDb;
  let owned = false;
  if (!db) {
    const dbPath = stateDir ? path.join(stateDir, 'autonomy-v3.sqlite') : ':memory:';
    db = openSqliteSafe(dbPath);
    owned = true;
    log(`[autonomy-v3] 使用独立 SQLite 库: ${dbPath}`);
  }
  ensureAutonomyTables(db);
  if (owned && legacyRuntimeDb && legacyRuntimeDb !== db) {
    try {
      const splitRes = copyTablesOnceIfEmpty(legacyRuntimeDb, db, AUTONOMY_TABLES, {
        sentinelTable: 'autonomy_config',
        log,
      });
      if (splitRes.migrated) {
        log(`[autonomy-v3] 已从旧 memory-v3/runtime.sqlite 无损迁移 ${splitRes.copiedRows} 条自驱数据至独立库 autonomy-v3.sqlite`);
      }
    } catch (err) {
      log(`[autonomy-v3] 独立分库迁移异常（将保留旧库原样不删除）: ${err?.message ?? err}`);
    }
  }
  return {
    db,
    owned,
    close() {
      if (owned) {
        try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
        try { db.close(); } catch {}
      }
    },
  };
}

function formatBackupStamp(nowMs = Date.now()) {
  const d = new Date(Number(nowMs) + 8 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function readJsonQuiet(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  return null;
}

/**
 * 一次性幂等迁移旧 v2 配置与状态，并自动备份原文件至 <rootDir>/backups/autonomy-v2-backup-<ts>/
 */
export function migrateLegacyAutonomyOnce({
  db,
  rootDir = '',
  stateDir = '',
  liveMainCfg = null,
  legacyOwnerProactiveState = null,
  nowMs = Date.now(),
  log = () => {},
} = {}) {
  const existing = db.prepare(`SELECT scope_key, version FROM autonomy_config WHERE scope_key = 'default'`).get();
  if (existing) {
    return { migrated: false, skipped: true, version: Number(existing.version) || 1 };
  }

  let backupDir = '';
  const filesToBackup = [];
  if (rootDir) {
    const effStateDir = stateDir || path.join(rootDir, 'state');
    for (const rel of [
      ['autonomy-config.json', path.join(rootDir, 'autonomy-config.json')],
      ['config.json', path.join(rootDir, 'config.json')],
      ['autonomy-kernel-state.json', path.join(effStateDir, 'autonomy-kernel-state.json')],
    ]) {
      if (fs.existsSync(rel[1])) filesToBackup.push(rel);
    }
    if (filesToBackup.length > 0) {
      backupDir = path.join(rootDir, 'backups', `autonomy-v2-backup-${formatBackupStamp(nowMs)}`);
      try {
        fs.mkdirSync(backupDir, { recursive: true });
        for (const [name, fullPath] of filesToBackup) {
          fs.copyFileSync(fullPath, path.join(backupDir, name));
        }
        log(`[autonomy-v3] 已自动备份旧 v2 配置至 ${backupDir}`);
      } catch (err) {
        log(`[autonomy-v3] 备份旧配置警告: ${err?.message ?? err}`);
      }
    }
  }

  const oldAuto = rootDir ? readJsonQuiet(path.join(rootDir, 'autonomy-config.json')) : null;
  const oldMainCfg = liveMainCfg && typeof liveMainCfg === 'object'
    ? liveMainCfg
    : (rootDir ? readJsonQuiet(path.join(rootDir, 'config.json')) : null);
  const oldSched = oldMainCfg?.socialV2?.proactive?.ownerSchedule || null;

  const base = createDefaultAutonomyV3Config();
  const patch = {};

  if (oldAuto && typeof oldAuto === 'object') {
    patch.enabled = oldAuto.enabled !== false;
    patch.paused = oldAuto.paused === true;
    if (Number.isFinite(Number(oldAuto.heartbeatSec))) patch.heartbeatSec = Number(oldAuto.heartbeatSec);
    if (oldAuto.guardrails?.nightOwlMode !== undefined) patch.nightOwlMode = oldAuto.guardrails.nightOwlMode === true;
    if (oldAuto.guardrails?.preemptOnUserMessage !== undefined) patch.preemptOnUserMessage = oldAuto.guardrails.preemptOnUserMessage !== false;

    patch.lanes = {
      private: {
        enabled: oldAuto.actions?.owner_private_chat?.enabled !== false,
        dailyCap: Math.max(20, Number(oldAuto.actions?.owner_private_chat?.dailyLimit) || 30),
        cooldownMin: Math.min(30, Math.max(1, Number(oldAuto.actions?.owner_private_chat?.cooldownMin) || 8)),
      },
      ncm_passive: {
        enabled: oldAuto.actions?.ncm_react?.enabled !== false,
      },
      group: {
        enabled: oldAuto.actions?.group_proactive?.enabled === true,
      },
      surf: {
        enabled: Boolean(oldAuto.actions?.douyin_watch?.enabled || oldAuto.actions?.bili_roam?.enabled),
        douyinEnabled: oldAuto.actions?.douyin_watch?.enabled !== false,
        douyinMaxMin: Number(oldAuto.actions?.douyin_watch?.maxDurationMin) || 10,
        douyinWeight: Number(oldAuto.actions?.douyin_watch?.weight) || 0.9,
        douyinWindow: [
          Number.isFinite(Number(oldAuto.actions?.douyin_watch?.windowStartHour)) ? Number(oldAuto.actions.douyin_watch.windowStartHour) : 8,
          Number.isFinite(Number(oldAuto.actions?.douyin_watch?.windowEndHour)) ? Number(oldAuto.actions.douyin_watch.windowEndHour) : 23,
        ],
        biliEnabled: oldAuto.actions?.bili_roam?.enabled === true,
        biliMaxMin: Number(oldAuto.actions?.bili_roam?.maxDurationMin) || 8,
        biliWeight: Number(oldAuto.actions?.bili_roam?.weight) || 0.7,
        biliWindow: [
          Number.isFinite(Number(oldAuto.actions?.bili_roam?.windowStartHour)) ? Number(oldAuto.actions.bili_roam.windowStartHour) : 10,
          Number.isFinite(Number(oldAuto.actions?.bili_roam?.windowEndHour)) ? Number(oldAuto.actions.bili_roam.windowEndHour) : 23,
        ],
      },
    };
  }

  if (oldSched && typeof oldSched === 'object') {
    if (['last_active', 'qq', 'wechat'].includes(oldSched.preferredPlatform)) {
      patch.preferredPlatform = oldSched.preferredPlatform;
    }
    if (Array.isArray(oldSched.slots) && oldSched.slots.length > 0) {
      patch.slots = oldSched.slots.map((s, idx) => ({
        name: s?.name || `时段 ${idx + 1}`,
        startHour: Number(s?.startHour ?? idx * 4),
        endHour: Number(s?.endHour ?? (idx + 1) * 4),
        tier: normalizeTierKey(s?.tier, 'medium'),
      }));
    }
    patch.sleepAndAlarms = {
      ...(patch.sleepAndAlarms || {}),
      sleepAlarmHours: Number(oldSched.sleepAlarmHours) || 6,
      goodnightKeywords: Array.isArray(oldSched.goodnightKeywords) && oldSched.goodnightKeywords.length
        ? oldSched.goodnightKeywords
        : base.sleepAndAlarms.goodnightKeywords,
      alarms: oldSched.alarms && typeof oldSched.alarms === 'object' ? { ...oldSched.alarms } : base.sleepAndAlarms.alarms,
    };
  }

  const migratedCfg = normalizeAutonomyV3Config(patch, base);

  withImmediateTx(db, () => {
    db.prepare(`
      INSERT INTO autonomy_config (scope_key, version, config_json, updated_at_ms)
      VALUES ('default', 1, ?, ?)
    `).run(JSON.stringify(migratedCfg), nowMs);

    // 初始化 drive_state（若传入旧运行时状态则无缝承接）
    const op = legacyOwnerProactiveState && typeof legacyOwnerProactiveState === 'object' ? legacyOwnerProactiveState : {};
    db.prepare(`
      INSERT OR IGNORE INTO drive_state (
        persona_id, social_energy, last_energy_at_ms, unanswered_count, consecutive_silent,
        last_user_chat_at_ms, last_ai_reply_at_ms, last_proactive_at_ms, last_proactive_cat,
        last_farewell_at_ms, owner_goodnight_at_ms, is_sleeping, sleep_entered_at_ms,
        last_woke_up_at_ms, wake_up_at_ms, morning_alarm_sent, temp_unlock_until_ms,
        kill_switch, receptivity_json, recent_events_json, transient_state_json,
        skip_streak_json, last_special_day_tag, last_bot_slot_note, updated_at_ms
      ) VALUES (
        'owner', 0.88, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        0, ?, ?, ?,
        '{}', ?, ?, ?
      )
    `).run(
      nowMs,
      Math.max(0, Number(op.unansweredProactiveCount) || 0),
      Math.max(0, Number(op.consecutiveSilentCount) || 0),
      Number(op.lastOwnerIncomingAt || op.lastChatTime) || 0,
      Number(op.lastChatTime) || 0,
      Number(op.lastProactiveSentAt) || 0,
      String(op.lastProactiveCategory || ''),
      Number(op.lastFarewellAt) || 0,
      Number(op.ownerGoodnightAt) || 0,
      op.isSleeping ? 1 : 0,
      Number(op.sleepEnteredAt) || 0,
      Number(op.lastWokeUpAt) || 0,
      Number(op.wakeUpAt) || 0,
      op.morningAlarmSent ? 1 : 0,
      Number(op.tempActiveUntil) || 0,
      JSON.stringify(Array.isArray(op.receptivityHistory) ? op.receptivityHistory.slice(-40) : []),
      JSON.stringify(Array.isArray(op.recentProactiveEvents) ? op.recentProactiveEvents.slice(-16) : []),
      op.transientUserState ? JSON.stringify(op.transientUserState) : '',
      String(op.lastSpecialDayGreetTag || ''),
      String(op.lastBotSlotAdjustNote || ''),
      nowMs,
    );

    // 迁移存量活跃思绪信箱
    if (Array.isArray(op.thoughtOutbox)) {
      const ins = db.prepare(`
        INSERT OR IGNORE INTO thought_outbox (
          thought_id, persona_id, source_key, category, title, angle, evidence_json,
          urgency, priority, promise_id, fact_id, state, attempts, followup_status,
          followup_due_at_ms, plan_hash, last_error, created_at_ms, updated_at_ms, ttl_at_ms
        ) VALUES (?, 'owner', ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, 'none', 0, '', ?, ?, ?, ?)
      `);
      for (const th of op.thoughtOutbox.slice(-20)) {
        if (!th || !th.title) continue;
        const st = VALID_OUTBOX_STATES.has(th.status) ? th.status : 'thought';
        if (st !== 'thought') continue;
        const id = String(th.id || `th_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`);
        ins.run(
          id,
          th.category === 'music_share' ? 'ncm:solo_afterglow' : '',
          String(th.category || 'life_share'),
          String(th.title).slice(0, 120),
          String(th.angle || '').slice(0, 200),
          th.category === 'due_promise' ? 1.0 : (th.category === 'music_share' ? 0.35 : 0.55),
          Math.round(Number(th.priority) || 60),
          Number(th.promiseId) || 0,
          Number(th.factId) || 0,
          st,
          Math.max(0, Number(th.attempts) || 0),
          String(th.lastError || '').slice(0, 120),
          Number(th.createdAt) || nowMs,
          Number(th.updatedAt) || nowMs,
          Number(th.expiresAt) || (nowMs + 12 * 3600_000),
        );
      }
    }

    // 迁移存量活跃事件闹钟
    if (Array.isArray(op.eventAlarms)) {
      const insAlarm = db.prepare(`
        INSERT OR IGNORE INTO event_alarms (
          alarm_id, persona_id, kind, tier, title, created_at_ms, next_fire_at_ms,
          repeat_min, nag_count, max_nag_count, last_fired_at_ms, status
        ) VALUES (?, 'owner', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `);
      for (const a of op.eventAlarms) {
        if (!a || a.status !== 'active' || !a.id) continue;
        insAlarm.run(
          String(a.id),
          a.kind === 'morning' ? 'morning' : 'event',
          ['low', 'mid', 'high'].includes(a.tier) ? a.tier : 'mid',
          String(a.title || '提醒事项').slice(0, 120),
          Number(a.createdAt) || nowMs,
          Number(a.nextFireAt) || (nowMs + 30 * 60_000),
          Math.max(1, Number(a.repeatMin) || 15),
          Math.max(0, Number(a.nagCount) || 0),
          Math.max(1, Number(a.maxNagCount) || 3),
          Number(a.lastFiredAt) || 0,
        );
      }
    }
  });

  log(`[autonomy-v3] 已完成旧 v2 → v3 SQLite 幂等迁移 (backup=${backupDir || 'none'})`);
  return { migrated: true, skipped: false, version: 1, backupDir, config: migratedCfg };
}

export function createAutonomyRepository(db, personaId = 'owner') {
  const pid = String(personaId || 'owner');

  function getConfigRecord(scopeKey = 'default') {
    const row = db.prepare(`SELECT scope_key, version, config_json, updated_at_ms FROM autonomy_config WHERE scope_key = ?`).get(scopeKey);
    if (!row) {
      const def = createDefaultAutonomyV3Config();
      const now = Date.now();
      withImmediateTx(db, () => {
        db.prepare(`INSERT OR IGNORE INTO autonomy_config (scope_key, version, config_json, updated_at_ms) VALUES (?, 1, ?, ?)`).run(scopeKey, JSON.stringify(def), now);
      });
      return { scopeKey, version: 1, config: def, updatedAtMs: now };
    }
    let parsed = {};
    try { parsed = JSON.parse(row.config_json); } catch {}
    return {
      scopeKey: row.scope_key,
      version: Number(row.version) || 1,
      config: normalizeAutonomyV3Config(parsed),
      updatedAtMs: Number(row.updated_at_ms) || 0,
    };
  }

  function updateConfig(patch, { scopeKey = 'default', expectedVersion = null, nowMs = Date.now() } = {}) {
    return withImmediateTx(db, () => {
      const current = getConfigRecord(scopeKey);
      if (expectedVersion !== null && expectedVersion !== undefined && Number.isFinite(Number(expectedVersion))) {
        if (Number(expectedVersion) !== current.version) {
          return {
            ok: false,
            conflict: true,
            currentVersion: current.version,
            config: current.config,
            error: `配置版本冲突（期望 v${expectedVersion}，当前为 v${current.version}），请刷新后重试`,
          };
        }
      }
      const nextCfg = normalizeAutonomyV3Config(patch, current.config);
      const nextVer = current.version + 1;
      db.prepare(`
        UPDATE autonomy_config
        SET version = ?, config_json = ?, updated_at_ms = ?
        WHERE scope_key = ?
      `).run(nextVer, JSON.stringify(nextCfg), nowMs, scopeKey);
      return { ok: true, version: nextVer, config: nextCfg, updatedAtMs: nowMs };
    });
  }

  function getDriveState() {
    let row = db.prepare(`SELECT * FROM drive_state WHERE persona_id = ?`).get(pid);
    if (!row) {
      const now = Date.now();
      withImmediateTx(db, () => {
        db.prepare(`INSERT OR IGNORE INTO drive_state (persona_id, last_energy_at_ms, updated_at_ms) VALUES (?, ?, ?)`).run(pid, now, now);
      });
      row = db.prepare(`SELECT * FROM drive_state WHERE persona_id = ?`).get(pid);
    }
    return row;
  }

  function patchDriveState(fields = {}, nowMs = Date.now()) {
    const allowed = new Set([
      'social_energy', 'last_energy_at_ms', 'unanswered_count', 'consecutive_silent',
      'last_user_chat_at_ms', 'last_ai_reply_at_ms', 'last_proactive_at_ms', 'last_proactive_cat',
      'last_farewell_at_ms', 'owner_goodnight_at_ms', 'is_sleeping', 'sleep_entered_at_ms',
      'last_woke_up_at_ms', 'wake_up_at_ms', 'morning_alarm_sent', 'temp_unlock_until_ms',
      'kill_switch', 'receptivity_json', 'recent_events_json', 'transient_state_json',
      'skip_streak_json', 'last_special_day_tag', 'last_bot_slot_note',
    ]);
    const keys = Object.keys(fields).filter((k) => allowed.has(k));
    if (!keys.length) return getDriveState();
    return withImmediateTx(db, () => {
      getDriveState();
      const setSql = keys.map((k) => `${k} = ?`).join(', ');
      const vals = keys.map((k) => fields[k]);
      db.prepare(`UPDATE drive_state SET ${setSql}, updated_at_ms = ? WHERE persona_id = ?`).run(...vals, nowMs, pid);
      return getDriveState();
    });
  }

  // ── 多车道配额账本（4am 自然日界 + 原子在途预占）
  function getQuotaRow(lane, dayKey = get4amBeijingDayKey()) {
    let row = db.prepare(`SELECT * FROM quota_ledger WHERE persona_id = ? AND lane = ? AND day_key = ?`).get(pid, lane, dayKey);
    if (!row) {
      const now = Date.now();
      // 顺带继承昨日最近一条的冷却时间与平台熔断状态，防跨 4am 瞬间连发
      const prev = db.prepare(`
        SELECT last_fired_at_ms, cooldown_until_ms, platform_cooldown_until_ms, fail_streak
        FROM quota_ledger
        WHERE persona_id = ? AND lane = ?
        ORDER BY day_key DESC LIMIT 1
      `).get(pid, lane);
      withImmediateTx(db, () => {
        db.prepare(`
          INSERT OR IGNORE INTO quota_ledger (
            persona_id, lane, day_key, sent_count, inflight_count,
            last_fired_at_ms, cooldown_until_ms, platform_cooldown_until_ms, fail_streak, updated_at_ms
          ) VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
        `).run(
          pid, lane, dayKey,
          Number(prev?.last_fired_at_ms) || 0,
          Number(prev?.cooldown_until_ms) || 0,
          Number(prev?.platform_cooldown_until_ms) || 0,
          Number(prev?.fail_streak) || 0,
          now,
        );
      });
      row = db.prepare(`SELECT * FROM quota_ledger WHERE persona_id = ? AND lane = ? AND day_key = ?`).get(pid, lane, dayKey);
    }
    return row;
  }

  function listLaneQuotas(nowMs = Date.now(), laneNames = ['private', 'scene_expectation', 'ncm_passive', 'group', 'surf']) {
    const dk = get4amBeijingDayKey(nowMs);
    const out = {};
    for (const lane of laneNames) {
      out[lane] = getQuotaRow(lane, dk);
    }
    return out;
  }

  function reserveQuota(lane, { dailyCap = 30, cooldownMin = 8, bypassCooldown = false, nowMs = Date.now() } = {}) {
    const dk = get4amBeijingDayKey(nowMs);
    return withImmediateTx(db, () => {
      const q = getQuotaRow(lane, dk);
      if (Number(q.platform_cooldown_until_ms) > nowMs) {
        return { ok: false, reasonCode: 'gate_t1_platform_cooldown', remainMin: Math.ceil((q.platform_cooldown_until_ms - nowMs) / 60_000) };
      }
      if (!bypassCooldown && Number(q.cooldown_until_ms) > nowMs) {
        return { ok: false, reasonCode: `gate_t2_${lane}_cooldown`, remainMin: Math.ceil((q.cooldown_until_ms - nowMs) / 60_000) };
      }
      const cap = Number(dailyCap) || 0;
      const used = (Number(q.sent_count) || 0) + (Number(q.inflight_count) || 0);
      if (cap > 0 && used >= cap) {
        return { ok: false, reasonCode: `gate_t2_${lane}_daily_cap`, used, cap };
      }
      db.prepare(`
        UPDATE quota_ledger SET inflight_count = inflight_count + 1, updated_at_ms = ?
        WHERE persona_id = ? AND lane = ? AND day_key = ?
      `).run(nowMs, pid, lane, dk);
      return { ok: true, dayKey: dk, usedBefore: used, cap };
    });
  }

  function commitQuota(lane, { dayKey = '', cooldownMin = 8, countAsSent = true, nowMs = Date.now() } = {}) {
    const dk = dayKey || get4amBeijingDayKey(nowMs);
    return withImmediateTx(db, () => {
      const q = getQuotaRow(lane, dk);
      const nextInflight = Math.max(0, (Number(q.inflight_count) || 0) - 1);
      const nextSent = (Number(q.sent_count) || 0) + (countAsSent ? 1 : 0);
      const cdUntil = countAsSent ? (nowMs + Math.max(1, Number(cooldownMin) || 1) * 60_000) : Number(q.cooldown_until_ms || 0);
      db.prepare(`
        UPDATE quota_ledger
        SET sent_count = ?, inflight_count = ?, last_fired_at_ms = ?, cooldown_until_ms = ?, fail_streak = 0, updated_at_ms = ?
        WHERE persona_id = ? AND lane = ? AND day_key = ?
      `).run(nextSent, nextInflight, countAsSent ? nowMs : (Number(q.last_fired_at_ms) || 0), cdUntil, nowMs, pid, lane, dk);
      return getQuotaRow(lane, dk);
    });
  }

  function rollbackQuota(lane, { dayKey = '', platformError = false, platformCooldownMs = 30 * 60_000, cooldownMin = 0, nowMs = Date.now() } = {}) {
    const dk = dayKey || get4amBeijingDayKey(nowMs);
    return withImmediateTx(db, () => {
      const q = getQuotaRow(lane, dk);
      const nextInflight = Math.max(0, (Number(q.inflight_count) || 0) - 1);
      let failStreak = Number(q.fail_streak) || 0;
      let platCd = Number(q.platform_cooldown_until_ms) || 0;
      let cdUntil = Number(q.cooldown_until_ms) || 0;
      if (Number(cooldownMin) > 0) {
        cdUntil = Math.max(cdUntil, nowMs + Math.max(1, Number(cooldownMin)) * 60_000);
      }
      if (platformError) {
        failStreak += 1;
        if (failStreak >= 3) {
          platCd = nowMs + platformCooldownMs;
        }
      }
      db.prepare(`
        UPDATE quota_ledger
        SET inflight_count = ?, cooldown_until_ms = ?, fail_streak = ?, platform_cooldown_until_ms = ?, updated_at_ms = ?
        WHERE persona_id = ? AND lane = ? AND day_key = ?
      `).run(nextInflight, cdUntil, failStreak, platCd, nowMs, pid, lane, dk);
      return getQuotaRow(lane, dk);
    });
  }

  // 直接记录一次非预占外部发送（如直接放行的网易云被动消息）
  function recordLaneSent(lane, { cooldownMin = 45, nowMs = Date.now() } = {}) {
    const dk = get4amBeijingDayKey(nowMs);
    return withImmediateTx(db, () => {
      getQuotaRow(lane, dk);
      db.prepare(`
        UPDATE quota_ledger
        SET sent_count = sent_count + 1, last_fired_at_ms = ?, cooldown_until_ms = ?, fail_streak = 0, updated_at_ms = ?
        WHERE persona_id = ? AND lane = ? AND day_key = ?
      `).run(nowMs, nowMs + Math.max(1, Number(cooldownMin) || 1) * 60_000, nowMs, pid, lane, dk);
      return getQuotaRow(lane, dk);
    });
  }

  // ── 事务型思绪信箱（同 source_key 原位覆盖聚合，防网易云刷爆）
  function upsertThought({
    sourceKey = '',
    category = 'life_share',
    title = '',
    angle = '',
    evidence = {},
    urgency = 0.55,
    priority = 65,
    promiseId = 0,
    factId = 0,
    ttlMs = 8 * 3600_000,
    nowMs = Date.now(),
  } = {}) {
    const cleanTitle = String(title || '').trim().slice(0, 120);
    if (!cleanTitle) return null;
    const cleanKey = String(sourceKey || '').trim().slice(0, 80);
    const planHash = crypto.createHash('sha1').update(`${category}|${cleanKey || cleanTitle}`).digest('hex').slice(0, 16);
    const ttlAt = nowMs + Math.max(5 * 60_000, Number(ttlMs) || 8 * 3600_000);

    return withImmediateTx(db, () => {
      let existing = null;
      if (cleanKey) {
        existing = db.prepare(`
          SELECT * FROM thought_outbox
          WHERE persona_id = ? AND source_key = ? AND state = 'thought'
          ORDER BY updated_at_ms DESC LIMIT 1
        `).get(pid, cleanKey);
      } else if (promiseId > 0) {
        existing = db.prepare(`
          SELECT * FROM thought_outbox
          WHERE persona_id = ? AND promise_id = ? AND state = 'thought'
          LIMIT 1
        `).get(pid, Number(promiseId));
      } else {
        existing = db.prepare(`
          SELECT * FROM thought_outbox
          WHERE persona_id = ? AND title = ? AND state = 'thought'
          LIMIT 1
        `).get(pid, cleanTitle);
      }

      if (existing) {
        const mergedEvidence = mergeEvidence(existing.evidence_json, evidence);
        db.prepare(`
          UPDATE thought_outbox
          SET title = ?, angle = ?, evidence_json = ?, urgency = ?, priority = ?, updated_at_ms = ?, ttl_at_ms = ?
          WHERE thought_id = ?
        `).run(
          cleanTitle,
          String(angle || existing.angle || '').slice(0, 220),
          JSON.stringify(mergedEvidence),
          Math.max(Number(existing.urgency) || 0, Number(urgency) || 0.4),
          Math.max(Number(existing.priority) || 0, Math.round(Number(priority) || 60)),
          nowMs,
          Math.max(Number(existing.ttl_at_ms) || 0, ttlAt),
          existing.thought_id,
        );
        return db.prepare(`SELECT * FROM thought_outbox WHERE thought_id = ?`).get(existing.thought_id);
      }

      const id = `th_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      db.prepare(`
        INSERT INTO thought_outbox (
          thought_id, persona_id, source_key, category, title, angle, evidence_json,
          urgency, priority, promise_id, fact_id, state, attempts, followup_status,
          followup_due_at_ms, plan_hash, last_error, created_at_ms, updated_at_ms, ttl_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'thought', 0, 'none', 0, ?, '', ?, ?, ?)
      `).run(
        id, pid, cleanKey, String(category || 'life_share').slice(0, 32), cleanTitle,
        String(angle || '').trim().slice(0, 220),
        JSON.stringify(evidence && typeof evidence === 'object' ? evidence : {}),
        Number(urgency) || 0.5,
        Math.round(Number(priority) || 60),
        Number(promiseId) || 0,
        Number(factId) || 0,
        planHash,
        nowMs, nowMs, ttlAt,
      );
      return db.prepare(`SELECT * FROM thought_outbox WHERE thought_id = ?`).get(id);
    });
  }

  function listOutbox({ includeDone = true, limit = 30, nowMs = Date.now() } = {}) {
    pruneExpiredOutbox(nowMs);
    if (includeDone) {
      return db.prepare(`SELECT * FROM thought_outbox WHERE persona_id = ? ORDER BY CASE WHEN state='thought' THEN 0 WHEN state='attempted' THEN 1 ELSE 2 END, priority DESC, updated_at_ms DESC LIMIT ?`).all(pid, Math.max(1, Number(limit) || 30));
    }
    return db.prepare(`SELECT * FROM thought_outbox WHERE persona_id = ? AND state = 'thought' AND ttl_at_ms > ? ORDER BY priority DESC, created_at_ms ASC LIMIT ?`).all(pid, nowMs, Math.max(1, Number(limit) || 30));
  }

  function pruneExpiredOutbox(nowMs = Date.now()) {
    db.prepare(`UPDATE thought_outbox SET state = 'expired', updated_at_ms = ? WHERE persona_id = ? AND state = 'thought' AND ttl_at_ms <= ?`).run(nowMs, pid, nowMs);
  }

  function claimNextThought(nowMs = Date.now()) {
    return withImmediateTx(db, () => {
      pruneExpiredOutbox(nowMs);
      const row = db.prepare(`
        SELECT * FROM thought_outbox
        WHERE persona_id = ? AND state = 'thought' AND ttl_at_ms > ?
        ORDER BY urgency DESC, priority DESC, created_at_ms ASC
        LIMIT 1
      `).get(pid, nowMs);
      if (!row) return null;
      db.prepare(`
        UPDATE thought_outbox SET state = 'attempted', attempts = attempts + 1, updated_at_ms = ?
        WHERE thought_id = ?
      `).run(nowMs, row.thought_id);
      return db.prepare(`SELECT * FROM thought_outbox WHERE thought_id = ?`).get(row.thought_id);
    });
  }

  function transitionThought(thoughtId, nextState, { error = '', followupStatus = '', followupDueAtMs = 0, nowMs = Date.now() } = {}) {
    if (!thoughtId) return null;
    return withImmediateTx(db, () => {
      const row = db.prepare(`SELECT * FROM thought_outbox WHERE thought_id = ?`).get(String(thoughtId));
      if (!row) return null;
      let st = VALID_OUTBOX_STATES.has(nextState) ? nextState : row.state;
      if (nextState === 'failed' && Number(row.attempts) < 2 && Number(row.ttl_at_ms) > nowMs) {
        st = 'thought';
      }
      const nextFu = followupStatus || row.followup_status;
      const nextFuDue = followupDueAtMs || Number(row.followup_due_at_ms) || 0;
      db.prepare(`
        UPDATE thought_outbox
        SET state = ?, last_error = ?, followup_status = ?, followup_due_at_ms = ?, updated_at_ms = ?
        WHERE thought_id = ?
      `).run(st, String(error || row.last_error || '').slice(0, 120), nextFu, nextFuDue, nowMs, row.thought_id);
      return db.prepare(`SELECT * FROM thought_outbox WHERE thought_id = ?`).get(row.thought_id);
    });
  }

  function deleteThought(thoughtId) {
    const info = db.prepare(`DELETE FROM thought_outbox WHERE persona_id = ? AND thought_id = ?`).run(pid, String(thoughtId || ''));
    return Number(info?.changes || 0) > 0;
  }

  function listPendingFollowups(nowMs = Date.now()) {
    return db.prepare(`
      SELECT * FROM thought_outbox
      WHERE persona_id = ? AND followup_status = 'pending_review' AND followup_due_at_ms > ?
      ORDER BY updated_at_ms DESC LIMIT 10
    `).all(pid, nowMs);
  }

  function resolveFollowup(thoughtId, nextStatus = 'resolved', nowMs = Date.now()) {
    db.prepare(`UPDATE thought_outbox SET followup_status = ?, updated_at_ms = ? WHERE thought_id = ?`).run(String(nextStatus), nowMs, String(thoughtId));
  }

  // ── 活动租约（统一承载忙碌软租约、晚安 1h 待确认入睡、away/brb、闹钟关联钩子、专注硬租约）
  function upsertLease(lease = {}, nowMs = Date.now()) {
    const leaseKey = String(lease.leaseKey || lease.kind || 'custom').trim().slice(0, 64);
    const kind = String(lease.kind || 'custom').trim().slice(0, 32);
    const busyHint = ['none', 'soft', 'hard'].includes(lease.busyHint) ? lease.busyHint : 'soft';
    const leaseId = String(lease.leaseId || `ls_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`);
    const expiresAt = Number(lease.expiresAtMs || lease.expiresAt) || (nowMs + 60 * 60_000);
    const expected = Array.isArray(lease.expectedChannels) ? lease.expectedChannels : [];

    return withImmediateTx(db, () => {
      if (lease.linkedAlarmId) {
        db.prepare(`DELETE FROM activity_leases WHERE persona_id = ? AND linked_alarm_id = ?`).run(pid, String(lease.linkedAlarmId));
      } else {
        db.prepare(`UPDATE activity_leases SET status = 'replaced' WHERE persona_id = ? AND lease_key = ? AND status = 'active'`).run(pid, leaseKey);
      }
      db.prepare(`
        INSERT INTO activity_leases (
          lease_id, persona_id, lease_key, kind, busy_hint, scene, expected_channels_json,
          linked_alarm_id, source, trigger_count, max_triggers, cooldown_ms,
          last_triggered_at_ms, last_triggered_action, created_at_ms, expires_at_ms, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(
        leaseId, pid, leaseKey, kind, busyHint,
        String(lease.scene || '').slice(0, 100),
        JSON.stringify(expected),
        String(lease.linkedAlarmId || ''),
        String(lease.source || 'owner_msg'),
        Math.max(0, Number(lease.triggerCount) || 0),
        Math.max(1, Number(lease.maxTriggers) || (kind === 'sleep' ? 1 : 2)),
        Math.max(60_000, Number(lease.cooldownMs) || 20 * 60_000),
        Number(lease.lastTriggeredAtMs) || 0,
        String(lease.lastTriggeredAction || '').slice(0, 120),
        Number(lease.createdAtMs || lease.createdAt) || nowMs,
        expiresAt,
      );
      return db.prepare(`SELECT * FROM activity_leases WHERE lease_id = ?`).get(leaseId);
    });
  }

  function listActiveLeases(nowMs = Date.now()) {
    db.prepare(`UPDATE activity_leases SET status = 'expired' WHERE persona_id = ? AND status = 'active' AND expires_at_ms <= ? AND kind != 'sleep'`).run(pid, nowMs);
    return db.prepare(`SELECT * FROM activity_leases WHERE persona_id = ? AND status = 'active' ORDER BY created_at_ms DESC LIMIT 20`).all(pid);
  }

  function updateLeaseAfterTrigger(leaseId, { actionText = '', status = 'active', nowMs = Date.now() } = {}) {
    db.prepare(`
      UPDATE activity_leases
      SET trigger_count = trigger_count + 1, last_triggered_at_ms = ?, last_triggered_action = ?, status = ?
      WHERE lease_id = ?
    `).run(nowMs, String(actionText || '').slice(0, 120), status, String(leaseId));
  }

  function extendLeaseDuration(leaseId, { expiresAtMs = 0, scene = '', source = '' } = {}) {
    if (!leaseId || !(Number(expiresAtMs) > 0)) return null;
    const row = db.prepare(`SELECT * FROM activity_leases WHERE persona_id = ? AND lease_id = ?`).get(pid, String(leaseId));
    if (!row) return null;
    db.prepare(`
      UPDATE activity_leases
      SET expires_at_ms = ?, scene = ?, source = ?
      WHERE persona_id = ? AND lease_id = ?
    `).run(
      Math.round(Number(expiresAtMs)),
      String(scene || row.scene || '').slice(0, 100),
      String(source || row.source || 'owner_confirmed').slice(0, 40),
      pid,
      String(leaseId),
    );
    return db.prepare(`SELECT * FROM activity_leases WHERE persona_id = ? AND lease_id = ?`).get(pid, String(leaseId));
  }

  function cancelLease(leaseId) {
    const info = db.prepare(`UPDATE activity_leases SET status = 'cancelled' WHERE persona_id = ? AND lease_id = ?`).run(pid, String(leaseId || ''));
    return Number(info?.changes || 0) > 0;
  }

  function cancelLeasesByKind(kinds = []) {
    if (!Array.isArray(kinds) || !kinds.length) return 0;
    const placeholders = kinds.map(() => '?').join(',');
    const info = db.prepare(`UPDATE activity_leases SET status = 'cancelled' WHERE persona_id = ? AND status = 'active' AND kind IN (${placeholders})`).run(pid, ...kinds);
    return Number(info?.changes || 0);
  }

  function cancelLeasesByAlarm(alarmId) {
    const info = db.prepare(`UPDATE activity_leases SET status = 'cancelled' WHERE persona_id = ? AND status = 'active' AND linked_alarm_id = ?`).run(pid, String(alarmId || ''));
    return Number(info?.changes || 0);
  }

  // ── 事件闹钟 CRUD
  function createAlarm(alarm = {}, nowMs = Date.now()) {
    const id = String(alarm.alarmId || alarm.id || `alm_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`);
    db.prepare(`
      INSERT INTO event_alarms (
        alarm_id, persona_id, kind, tier, title, created_at_ms, next_fire_at_ms,
        repeat_min, nag_count, max_nag_count, last_fired_at_ms, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
    `).run(
      id, pid,
      alarm.kind === 'morning' ? 'morning' : 'event',
      ['low', 'mid', 'high'].includes(alarm.tier) ? alarm.tier : 'mid',
      String(alarm.title || '提醒事项').slice(0, 120),
      Number(alarm.createdAtMs || alarm.createdAt) || nowMs,
      Number(alarm.nextFireAtMs || alarm.nextFireAt) || (nowMs + 20 * 60_000),
      Math.max(1, Number(alarm.repeatMin) || 15),
      Math.max(0, Number(alarm.nagCount) || 0),
      Math.max(1, Number(alarm.maxNagCount) || 3),
      Number(alarm.lastFiredAtMs || alarm.lastFiredAt) || 0,
    );
    return db.prepare(`SELECT * FROM event_alarms WHERE alarm_id = ?`).get(id);
  }

  function listActiveAlarms() {
    return db.prepare(`SELECT * FROM event_alarms WHERE persona_id = ? AND status = 'active' ORDER BY next_fire_at_ms ASC LIMIT 20`).all(pid);
  }

  function getAlarm(alarmId) {
    return db.prepare(`SELECT * FROM event_alarms WHERE persona_id = ? AND alarm_id = ?`).get(pid, String(alarmId || '')) || null;
  }

  function updateAlarm(alarmId, fields = {}) {
    const allowed = new Set(['next_fire_at_ms', 'nag_count', 'last_fired_at_ms', 'status', 'title']);
    const keys = Object.keys(fields).filter((k) => allowed.has(k));
    if (!keys.length) return getAlarm(alarmId);
    const setSql = keys.map((k) => `${k} = ?`).join(', ');
    db.prepare(`UPDATE event_alarms SET ${setSql} WHERE persona_id = ? AND alarm_id = ?`).run(...keys.map((k) => fields[k]), pid, String(alarmId));
    return getAlarm(alarmId);
  }

  function cancelAlarm(alarmId) {
    const cleanId = String(alarmId || '').trim();
    if (!cleanId) return null;
    const existing = getAlarm(cleanId);
    if (existing) {
      if (existing.status !== 'active') return { ...existing, alreadyClosed: true };
      db.prepare(`UPDATE event_alarms SET status = 'cancelled', next_fire_at_ms = 0 WHERE persona_id = ? AND alarm_id = ?`).run(pid, cleanId);
      cancelLeasesByAlarm(cleanId);
      db.prepare(`DELETE FROM event_alarms WHERE persona_id = ? AND status != 'active' AND created_at_ms < ?`).run(pid, Date.now() - 7 * 86_400_000);
      return { ...existing, status: 'cancelled', next_fire_at_ms: 0 };
    }
    const histLease = db.prepare(`SELECT kind, scene, created_at_ms FROM activity_leases WHERE persona_id = ? AND linked_alarm_id = ? ORDER BY created_at_ms DESC LIMIT 1`).get(pid, cleanId);
    if (histLease) {
      return {
        alarm_id: cleanId,
        persona_id: pid,
        kind: histLease.kind === 'sleep' ? 'morning' : 'event',
        tier: 'mid',
        title: histLease.scene || '提醒事项',
        created_at_ms: Number(histLease.created_at_ms) || 0,
        next_fire_at_ms: 0,
        repeat_min: 15,
        nag_count: 0,
        max_nag_count: 3,
        last_fired_at_ms: 0,
        status: 'cancelled',
        alreadyClosed: true,
      };
    }
    return null;
  }

  // ── 决策审计环形日志（保留最近 2000 条或 7 天）
  function appendAudit({ eventType = 'heartbeat', lane = '', reasonCode = '', message = '', snapshot = {}, nowMs = Date.now() } = {}) {
    const bj = getBeijingParts(nowMs);
    const cleanMsg = String(message || '').trim().slice(0, 400);
    if (!cleanMsg) return null;
    const rowId = withImmediateTx(db, () => {
      const info = db.prepare(`
        INSERT INTO decision_audit_log (persona_id, ts_ms, time_str, event_type, lane, reason_code, message, snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        pid, nowMs, bj.hhmm,
        String(eventType || 'heartbeat').slice(0, 32),
        String(lane || '').slice(0, 32),
        String(reasonCode || '').slice(0, 64),
        cleanMsg,
        JSON.stringify(snapshot && typeof snapshot === 'object' ? snapshot : {}),
      );
      // 定期有界修剪
      if (Number(info.lastInsertRowid) % 50 === 0) {
        db.prepare(`DELETE FROM decision_audit_log WHERE persona_id = ? AND ts_ms < ?`).run(pid, nowMs - AUDIT_MAX_AGE_MS);
        db.prepare(`
          DELETE FROM decision_audit_log WHERE persona_id = ? AND id NOT IN (
            SELECT id FROM decision_audit_log WHERE persona_id = ? ORDER BY id DESC LIMIT ?
          )
        `).run(pid, pid, AUDIT_MAX_ROWS);
      }
      return Number(info.lastInsertRowid);
    });
    return {
      id: rowId,
      ts: nowMs,
      time: bj.hhmm,
      eventType,
      lane,
      reasonCode,
      message: cleanMsg,
      text: `[${bj.hhmm}] ${cleanMsg}`,
    };
  }

  function listAuditLogs({ limit = 60, eventType = '' } = {}) {
    const lim = Math.max(1, Math.min(200, Number(limit) || 60));
    const rows = eventType
      ? db.prepare(`SELECT * FROM decision_audit_log WHERE persona_id = ? AND event_type = ? ORDER BY id DESC LIMIT ?`).all(pid, String(eventType), lim)
      : db.prepare(`SELECT * FROM decision_audit_log WHERE persona_id = ? ORDER BY id DESC LIMIT ?`).all(pid, lim);
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts_ms,
      time: r.time_str,
      eventType: r.event_type,
      lane: r.lane,
      reasonCode: r.reason_code,
      message: r.message,
      text: `[${r.time_str}] ${r.message}`,
    }));
  }

  function clearAuditLogs() {
    db.prepare(`DELETE FROM decision_audit_log WHERE persona_id = ?`).run(pid);
  }

  // ── 期望本子（Expectation Notebook · 默认保留 6 小时，四态流转）
  const VALID_NOTEBOOK_STATUS = new Set(['noted', 'escalated', 'addressed', 'resolved', 'expired']);

  function pruneExpiredNotebook(nowMs = Date.now()) {
    db.prepare(`
      UPDATE expectation_notebook
      SET status = 'expired', updated_at_ms = ?
      WHERE persona_id = ? AND status IN ('noted', 'escalated', 'addressed', 'resolved') AND expires_at_ms <= ?
    `).run(nowMs, pid, nowMs);
    // 清理过期超过 24 小时的陈旧记录
    db.prepare(`
      DELETE FROM expectation_notebook
      WHERE persona_id = ? AND status = 'expired' AND expires_at_ms < ?
    `).run(pid, nowMs - 24 * 3600_000);
  }

  function upsertNotebookEntry({
    dedupeKey = '',
    triggerKind = 'unannounced_drop',
    causeSummary = '',
    observedChannel = '',
    observedCategory = '',
    observedApp = '',
    observedDetail = '',
    dwellMin = 0,
    idleMin = 0,
    screenshotPath = '',
    status = 'noted',
    ttlMs = 6 * 3600_000,
    nowMs = Date.now(),
  } = {}) {
    const cleanKey = String(dedupeKey || '').trim().slice(0, 96);
    const st = VALID_NOTEBOOK_STATUS.has(status) ? status : 'noted';
    const expiresAt = nowMs + Math.max(10 * 60_000, Number(ttlMs) || 6 * 3600_000);
    return withImmediateTx(db, () => {
      pruneExpiredNotebook(nowMs);
      let existing = null;
      if (cleanKey) {
        existing = db.prepare(`
          SELECT * FROM expectation_notebook
          WHERE persona_id = ? AND dedupe_key = ? AND expires_at_ms > ?
          ORDER BY updated_at_ms DESC LIMIT 1
        `).get(pid, cleanKey, nowMs);
      }
      if (existing) {
        db.prepare(`
          UPDATE expectation_notebook
          SET trigger_kind = ?, cause_summary = ?, observed_channel = ?, observed_category = ?,
              observed_app = ?, observed_detail = ?, dwell_min = ?, idle_min = ?,
              screenshot_path = ?, status = ?, updated_at_ms = ?, expires_at_ms = ?
          WHERE entry_id = ?
        `).run(
          String(triggerKind || existing.trigger_kind).slice(0, 40),
          String(causeSummary || existing.cause_summary).slice(0, 200),
          String(observedChannel || existing.observed_channel).slice(0, 32),
          String(observedCategory || existing.observed_category).slice(0, 32),
          String(observedApp || existing.observed_app).slice(0, 120),
          String(observedDetail || existing.observed_detail).slice(0, 260),
          Math.max(0, Math.round(Number(dwellMin) || 0)),
          Math.max(0, Math.round(Number(idleMin) || 0)),
          String(screenshotPath || existing.screenshot_path || '').slice(0, 320),
          st,
          nowMs,
          Math.max(Number(existing.expires_at_ms) || 0, expiresAt),
          existing.entry_id,
        );
        return db.prepare(`SELECT * FROM expectation_notebook WHERE entry_id = ?`).get(existing.entry_id);
      }
      const id = `nb_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      db.prepare(`
        INSERT INTO expectation_notebook (
          entry_id, persona_id, dedupe_key, trigger_kind, cause_summary,
          observed_channel, observed_category, observed_app, observed_detail,
          dwell_min, idle_min, screenshot_path, status, reply_turns_after,
          created_at_ms, updated_at_ms, expires_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(
        id, pid, cleanKey,
        String(triggerKind || 'unannounced_drop').slice(0, 40),
        String(causeSummary || '').slice(0, 200),
        String(observedChannel || '').slice(0, 32),
        String(observedCategory || '').slice(0, 32),
        String(observedApp || '').slice(0, 120),
        String(observedDetail || '').slice(0, 260),
        Math.max(0, Math.round(Number(dwellMin) || 0)),
        Math.max(0, Math.round(Number(idleMin) || 0)),
        String(screenshotPath || '').slice(0, 320),
        st,
        nowMs, nowMs, expiresAt,
      );
      return db.prepare(`SELECT * FROM expectation_notebook WHERE entry_id = ?`).get(id);
    });
  }

  function listNotebookEntries({ includeExpired = false, statuses = null, limit = 30, nowMs = Date.now() } = {}) {
    pruneExpiredNotebook(nowMs);
    const lim = Math.max(1, Math.min(100, Number(limit) || 30));
    if (Array.isArray(statuses) && statuses.length > 0) {
      const clean = statuses.filter((s) => VALID_NOTEBOOK_STATUS.has(s));
      if (!clean.length) return [];
      const ph = clean.map(() => '?').join(',');
      return db.prepare(`
        SELECT * FROM expectation_notebook
        WHERE persona_id = ? AND status IN (${ph}) AND expires_at_ms > ?
        ORDER BY updated_at_ms DESC LIMIT ?
      `).all(pid, ...clean, nowMs, lim);
    }
    if (includeExpired) {
      return db.prepare(`
        SELECT * FROM expectation_notebook
        WHERE persona_id = ?
        ORDER BY updated_at_ms DESC LIMIT ?
      `).all(pid, lim);
    }
    return db.prepare(`
      SELECT * FROM expectation_notebook
      WHERE persona_id = ? AND status != 'expired' AND expires_at_ms > ?
      ORDER BY CASE WHEN status = 'noted' THEN 0 WHEN status = 'escalated' THEN 1 WHEN status = 'addressed' THEN 2 ELSE 3 END,
               updated_at_ms DESC
      LIMIT ?
    `).all(pid, nowMs, lim);
  }

  function getNotebookEntry(entryId) {
    return db.prepare(`SELECT * FROM expectation_notebook WHERE persona_id = ? AND entry_id = ?`).get(pid, String(entryId || '')) || null;
  }

  function updateNotebookStatus(entryId, nextStatus, { nowMs = Date.now() } = {}) {
    if (!entryId || !VALID_NOTEBOOK_STATUS.has(nextStatus)) return null;
    return withImmediateTx(db, () => {
      db.prepare(`
        UPDATE expectation_notebook
        SET status = ?, updated_at_ms = ?
        WHERE persona_id = ? AND entry_id = ?
      `).run(nextStatus, nowMs, pid, String(entryId));
      return getNotebookEntry(entryId);
    });
  }

  function advanceNotebookOnOwnerReply({ addressedAfterTurns = 2, nowMs = Date.now() } = {}) {
    const threshold = Math.max(1, Math.round(Number(addressedAfterTurns) || 2));
    return withImmediateTx(db, () => {
      pruneExpiredNotebook(nowMs);
      db.prepare(`
        UPDATE expectation_notebook
        SET reply_turns_after = reply_turns_after + 1,
            status = CASE WHEN (reply_turns_after + 1) >= ? THEN 'addressed' ELSE status END,
            updated_at_ms = ?
        WHERE persona_id = ? AND status IN ('noted', 'escalated') AND expires_at_ms > ?
      `).run(threshold, nowMs, pid, nowMs);
      return listNotebookEntries({ includeExpired: false, limit: 30, nowMs });
    });
  }

  function deleteNotebookEntry(entryId) {
    const info = db.prepare(`DELETE FROM expectation_notebook WHERE persona_id = ? AND entry_id = ?`).run(pid, String(entryId || ''));
    return Number(info?.changes || 0) > 0;
  }

  function clearNotebookEntries() {
    const info = db.prepare(`DELETE FROM expectation_notebook WHERE persona_id = ?`).run(pid);
    return Number(info?.changes || 0);
  }

  // ── 轻量键值持久态（用于失联跟踪锚点、满额单次审计去重等跨重启状态）
  function getKv(kvKey, nowMs = Date.now()) {
    const k = String(kvKey || '').trim();
    if (!k) return null;
    const row = db.prepare(`SELECT value_json, expires_at_ms FROM autonomy_kv WHERE persona_id = ? AND kv_key = ?`).get(pid, k);
    if (!row) return null;
    if (Number(row.expires_at_ms) > 0 && Number(row.expires_at_ms) <= nowMs) {
      try { db.prepare(`DELETE FROM autonomy_kv WHERE persona_id = ? AND kv_key = ?`).run(pid, k); } catch {}
      return null;
    }
    try { return JSON.parse(String(row.value_json || 'null')); } catch { return null; }
  }

  function setKv(kvKey, value, { ttlMs = 0, nowMs = Date.now() } = {}) {
    const k = String(kvKey || '').trim();
    if (!k) return false;
    const exp = Number(ttlMs) > 0 ? (nowMs + Number(ttlMs)) : 0;
    const raw = JSON.stringify(value ?? null);
    withImmediateTx(db, () => {
      db.prepare(`
        INSERT INTO autonomy_kv (persona_id, kv_key, value_json, updated_at_ms, expires_at_ms)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(persona_id, kv_key) DO UPDATE SET
          value_json = excluded.value_json,
          updated_at_ms = excluded.updated_at_ms,
          expires_at_ms = excluded.expires_at_ms
      `).run(pid, k, raw, nowMs, exp);
    });
    return true;
  }

  function deleteKv(kvKey) {
    const k = String(kvKey || '').trim();
    if (!k) return false;
    const info = db.prepare(`DELETE FROM autonomy_kv WHERE persona_id = ? AND kv_key = ?`).run(pid, k);
    return Number(info?.changes || 0) > 0;
  }

  return {
    db,
    getKv,
    setKv,
    deleteKv,
    getConfigRecord,
    updateConfig,
    getDriveState,
    patchDriveState,
    getQuotaRow,
    listLaneQuotas,
    reserveQuota,
    commitQuota,
    rollbackQuota,
    recordLaneSent,
    upsertThought,
    listOutbox,
    pruneExpiredOutbox,
    claimNextThought,
    transitionThought,
    deleteThought,
    listPendingFollowups,
    resolveFollowup,
    upsertLease,
    listActiveLeases,
    updateLeaseAfterTrigger,
    extendLeaseDuration,
    cancelLease,
    cancelLeasesByKind,
    cancelLeasesByAlarm,
    createAlarm,
    listActiveAlarms,
    getAlarm,
    updateAlarm,
    cancelAlarm,
    appendAudit,
    listAuditLogs,
    clearAuditLogs,
    pruneExpiredNotebook,
    upsertNotebookEntry,
    listNotebookEntries,
    getNotebookEntry,
    updateNotebookStatus,
    advanceNotebookOnOwnerReply,
    deleteNotebookEntry,
    clearNotebookEntries,
  };
}

function mergeEvidence(prevRaw, nextObj) {
  let prev = {};
  try { prev = JSON.parse(String(prevRaw || '{}')); } catch {}
  const next = nextObj && typeof nextObj === 'object' ? nextObj : {};
  const merged = { ...prev, ...next };
  if (Array.isArray(prev.recentSongs) || Array.isArray(next.recentSongs)) {
    const seen = new Set();
    const songs = [...(Array.isArray(next.recentSongs) ? next.recentSongs : []), ...(Array.isArray(prev.recentSongs) ? prev.recentSongs : [])]
      .filter((s) => {
        const k = String(s || '').trim().toLowerCase();
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 6);
    merged.recentSongs = songs;
  }
  return merged;
}
