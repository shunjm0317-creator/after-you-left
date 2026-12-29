/**
 * L1 统一 SQLite WAL 底座与事务包装器 (src/kernel/sqlite-helper.js)
 *
 * 供 Memory V3、Autonomy V3 与 Runtime DB 共同复用，切断领域间对 dual-db.js 的跨层耦合：
 * 1. 兼容 Node 22.16+ & Node 26.x (`Database ?? DatabaseSync`)
 * 2. 严格先设置 busy_timeout 再切 WAL，防并发锁冲突
 * 3. `withImmediateTx(db, fn)` 支持嵌套 SAVEPOINT
 */
import fs from 'node:fs';
import path from 'node:path';
import * as nodeSqlite from 'node:sqlite';

const SqliteCtor = nodeSqlite.Database ?? nodeSqlite.DatabaseSync;
const txDepthMap = new WeakMap();

export function assertSqliteFts5Ready() {
  if (typeof SqliteCtor !== 'function') {
    throw new Error('当前 Node.js 环境不支持内置 node:sqlite，请升级至 Node >= 22.16.0');
  }
  const probe = new SqliteCtor(':memory:');
  try {
    probe.exec('CREATE VIRTUAL TABLE _fts5_probe USING fts5(x)');
    probe.exec('DROP TABLE _fts5_probe');
  } catch (err) {
    throw new Error(`当前 Node.js 内置 SQLite 缺少 FTS5 支持（请升级 Node >= 22.16.0）：${err?.message ?? err}`);
  } finally {
    try { probe.close(); } catch {}
  }
}

export function openSqliteSafe(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new SqliteCtor(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -32000;');
  if (dbPath && dbPath !== ':memory:') {
    try {
      const modeRow = db.prepare('PRAGMA journal_mode;').get();
      const curMode = String(modeRow?.journal_mode || '').toLowerCase();
      if (curMode !== 'wal') {
        db.exec('PRAGMA journal_mode = WAL;');
      }
    } catch {
      // 并发切 WAL 失败不阻塞
    }
  }
  db.exec('PRAGMA synchronous = NORMAL;');
  return db;
}

export function withImmediateTx(db, fn) {
  const depth = txDepthMap.get(db) || 0;
  if (depth > 0) {
    const sp = `sp_${depth}_${Math.random().toString(36).slice(2, 7)}`;
    db.exec(`SAVEPOINT ${sp};`);
    txDepthMap.set(db, depth + 1);
    try {
      const res = fn();
      db.exec(`RELEASE SAVEPOINT ${sp};`);
      return res;
    } catch (err) {
      try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp};`); } catch {}
      throw err;
    } finally {
      txDepthMap.set(db, depth);
    }
  }
  db.exec('BEGIN IMMEDIATE;');
  txDepthMap.set(db, 1);
  try {
    const res = fn();
    db.exec('COMMIT;');
    return res;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw err;
  } finally {
    txDepthMap.set(db, 0);
  }
}

/**
 * 将源 SQLite 库中的指定表无损复制到目标 SQLite 库（幂等，仅当目标标记表为空时执行）。
 * 源库只读，绝不删改源库数据，保证老数据零损安全迁移。
 */
export function copyTablesOnceIfEmpty(sourceDb, targetDb, tableNames = [], { sentinelTable = '', log = () => {} } = {}) {
  if (!sourceDb || !targetDb || sourceDb === targetDb || !Array.isArray(tableNames) || !tableNames.length) {
    return { migrated: false, copiedRows: 0 };
  }
  const checkTable = sentinelTable || tableNames[0];
  try {
    const targetCount = Number(targetDb.prepare(`SELECT COUNT(*) AS c FROM ${checkTable}`).get()?.c || 0);
    if (targetCount > 0) return { migrated: false, copiedRows: 0, reason: 'target_non_empty' };
  } catch {
    return { migrated: false, copiedRows: 0, reason: 'target_missing_table' };
  }
  const hasSourceTable = (tbl) => {
    try {
      return Boolean(sourceDb.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(tbl));
    } catch {
      return false;
    }
  };
  if (!hasSourceTable(checkTable)) {
    return { migrated: false, copiedRows: 0, reason: 'source_missing_sentinel' };
  }
  const srcSentinelCount = Number(sourceDb.prepare(`SELECT COUNT(*) AS c FROM ${checkTable}`).get()?.c || 0);
  if (srcSentinelCount <= 0) {
    return { migrated: false, copiedRows: 0, reason: 'source_empty' };
  }

  let copiedRows = 0;
  const perTable = {};
  withImmediateTx(targetDb, () => {
    for (const tbl of tableNames) {
      if (!hasSourceTable(tbl)) continue;
      const targetCols = new Set(
        targetDb.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => String(c.name)),
      );
      const srcCols = sourceDb.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => String(c.name));
      const commonCols = srcCols.filter((c) => targetCols.has(c));
      if (!commonCols.length) continue;
      const colSql = commonCols.map((c) => `"${c}"`).join(', ');
      const phSql = commonCols.map(() => '?').join(', ');
      const rows = sourceDb.prepare(`SELECT ${colSql} FROM ${tbl}`).all();
      if (!rows.length) {
        perTable[tbl] = 0;
        continue;
      }
      const insertStmt = targetDb.prepare(`INSERT OR IGNORE INTO ${tbl} (${colSql}) VALUES (${phSql})`);
      for (const row of rows) {
        insertStmt.run(...commonCols.map((c) => row[c]));
        copiedRows += 1;
      }
      perTable[tbl] = rows.length;
    }
  });
  log(`[sqlite-helper] 已无损分库迁移 ${tableNames.length} 张表（共 ${copiedRows} 行）`);
  return { migrated: true, copiedRows, perTable };
}
