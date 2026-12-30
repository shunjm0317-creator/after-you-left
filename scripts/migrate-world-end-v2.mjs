#!/usr/bin/env node
/**
 * 「世界的尽头 v2.0」存量历史无损重塑迁移脚本 (scripts/migrate-world-end-v2.mjs)
 *
 * 功能：
 * 1. 只读备份旧版 state/world-end.json 为 state/world-end.json.v1-backup-<ts>.json；
 * 2. 0-Token 流式重放 shadow.sqlite/raw_history 全量主人私聊消息，重建精确 Burst-Turn 49 桶 TD-LLH 与连发节律基线；
 * 3. 可选通过本机已就绪的 3120 控制台接口或直接调用 semanticAux 执行 3 批次高信噪比双人因果历史蒸馏，并单向投影同步 profiles_l3。
 *
 * 用法：
 *   node scripts/migrate-world-end-v2.mjs --dry-run
 *   node scripts/migrate-world-end-v2.mjs --apply --zero-token-only
 *   node scripts/migrate-world-end-v2.mjs --apply --via-console
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from '../src/runtime-paths.js';
import { IPC_HEADERS, resolveConsoleTokenFromDisk } from '../src/shared/ipc-contracts.js';
import { openDualDatabases } from '../src/memory-v3/dual-db.js';
import { createCircadianEngine } from '../src/memory-v3/circadian-engine.js';
import { createWorldEndManager, normalizeWorldEndConfig } from '../src/world-end/index.js';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const viaConsole = args.has('--via-console');
const zeroTokenOnly = args.has('--zero-token-only');

const dataDir = resolveDataDir();
const stateDir = path.join(dataDir, 'state');
const memoryRoot = path.join(dataDir, 'memory-store');
const cfgPath = path.join(dataDir, 'config.json');
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')) : {};
const consolePort = Number(cfg.consolePort) || 3120;

if (viaConsole && apply) {
  const url = `http://127.0.0.1:${consolePort}/api/world-end/replay-migrate`;
  const token = resolveConsoleTokenFromDisk(dataDir);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers[IPC_HEADERS.CONSOLE_TOKEN] = token;
  console.log(`[migrate-v2] 正在通过本机控制台 (${url}) 触发全量历史重塑 + ${zeroTokenOnly ? '仅 0-Token' : '3 批次双人因果蒸馏'}...`);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ backupLegacyJson: true, runLlmBatches: !zeroTokenOnly }),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { ok: false, status: res.status, raw: text.slice(0, 400) }; }
  console.log(JSON.stringify(json, null, 2));
  process.exit(json?.ok ? 0 : 1);
}

const dual = openDualDatabases(memoryRoot);
try {
  const circadian = createCircadianEngine(dual.runtimeDb);
  const allRows = dual.shadowDb.prepare(`
    SELECT id, ts_ms, sender_id, sender_name, is_self, is_owner, platform, text
    FROM raw_history
    WHERE scope = 'owner_private'
    ORDER BY ts_ms ASC, id ASC
  `).all();
  const ownerRows = allRows.filter((r) => Number(r.is_self) !== 1);
  const circSnap = circadian.getStatus(Date.now());

  console.log(`[migrate-v2] 数据目录: ${dataDir}`);
  console.log(`[migrate-v2] raw_history 总行: ${allRows.length}（其中主人发言 ${ownerRows.length} 条）`);
  console.log(`[migrate-v2] 唯一作息真相源: ${circSnap.learnedSleepStartHour}:00–${circSnap.learnedSleepEndHour}:00 (conf=${circSnap.learnedConfidence})`);

  if (!apply) {
    console.log('[migrate-v2] 当前为 --dry-run 只读预览，未修改任何数据库或文件。传入 --apply 执行重塑。');
    process.exit(0);
  }

  const weCfg = normalizeWorldEndConfig({ ...(cfg.worldEnd || {}), enabled: true });
  const mgr = createWorldEndManager({
    stateDir,
    runtimeDb: dual.runtimeDb,
    getShadowDb: () => dual.shadowDb,
    getMemoryRoot: () => memoryRoot,
    getOwnerUin: () => String(cfg.ownerQQ || '').trim(),
    getConfig: () => weCfg,
    getCircadianStatus: (ts) => circadian.getStatus(ts || Date.now()),
    getActiveRoleName: () => {
      try { return JSON.parse(fs.readFileSync(path.join(stateDir, 'current-role.json'), 'utf8'))?.role || ''; } catch { return ''; }
    },
    log: (m) => console.log(m),
  });

  const t0 = performance.now();
  const res = await mgr.runHistoricalMigrationReplay({
    backupLegacyJson: true,
    runLlmBatches: false, // 离线脚本模式纯 0-Token 重塑，带 LLM 重塑请使用 --via-console
  });
  const elapsed = Math.round(performance.now() - t0);
  console.log(`[migrate-v2] ✅ 0-Token 全量重塑完成（耗时 ${elapsed}ms）:`);
  console.log(JSON.stringify({
    backupPath: res.backupPath,
    replayedTotalRows: res.replayedTotalRows,
    replayedOwnerMsgs: res.replayedOwnerMsgs,
    replayedOwnerTurns: res.replayedOwnerTurns,
    snapshot: res.snapshot,
    lastRawMsgId: res.lastRawMsgId,
  }, null, 2));
} finally {
  dual.checkpointAndClose();
}
