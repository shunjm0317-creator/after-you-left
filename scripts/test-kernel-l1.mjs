import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEventBus, EVENTS } from '../src/kernel/event-bus.js';
import { createConfigStore } from '../src/kernel/config-store.js';
import { createLifecycleManager } from '../src/kernel/lifecycle-manager.js';
import { createServiceContainer } from '../src/kernel/service-container.js';
import { openSqliteSafe } from '../src/kernel/sqlite-helper.js';
import { ensureAutonomyTables, openAutonomyDb } from '../src/autonomy/autonomy-db.js';

test('L1 EventBus: 订阅、一次订阅、取消订阅与异常隔离', async () => {
  const logs = [];
  const bus = createEventBus({ log: (m) => logs.push(m) });
  const hits = [];

  const off = bus.on(EVENTS.OWNER_ACTIVITY, (p) => hits.push(`a:${p.source}`));
  bus.on(EVENTS.OWNER_ACTIVITY, () => { throw new Error('boom'); });
  bus.once(EVENTS.OWNER_ACTIVITY, (p) => hits.push(`once:${p.source}`));

  const n1 = bus.emit(EVENTS.OWNER_ACTIVITY, { source: 'qq' });
  assert.equal(n1, 3);
  assert.deepEqual(hits, ['a:qq', 'once:qq']);
  assert.equal(logs.length, 1);

  off();
  const n2 = bus.emit(EVENTS.OWNER_ACTIVITY, { source: 'wechat' });
  assert.equal(n2, 1);
  assert.deepEqual(hits, ['a:qq', 'once:qq']);
});

test('L1 ConfigStore: 点分路径原子落盘、内存同步与事件广播', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-cfg-store-'));
  try {
    const cfgFile = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgFile, JSON.stringify({ ownerQQ: '10001', socialV2: { voice: { enabled: true } } }), 'utf8');
    const liveCfg = { ownerQQ: '10001', socialV2: { voice: { enabled: true } } };
    const bus = createEventBus();
    const events = [];
    bus.on(EVENTS.CONFIG_CHANGED, (e) => events.push(e.section));
    bus.on(`${EVENTS.CONFIG_CHANGED}:socialV2`, (e) => events.push(`sec:${e.section}`));

    const store = createConfigStore({
      rootDir: tmpDir,
      getLiveConfig: () => liveCfg,
      readConfigObject: (f) => JSON.parse(fs.readFileSync(f, 'utf8')),
      atomicWriteJson: (f, obj) => fs.writeFileSync(f, JSON.stringify(obj, null, 2), 'utf8'),
      eventBus: bus,
    });

    store.patchSection('socialV2.voice.tts', { engine: 'edge', enabled: true }, { reason: 'unit_test' });
    assert.deepEqual(liveCfg.socialV2.voice.tts, { engine: 'edge', enabled: true });
    const onDisk = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.deepEqual(onDisk.socialV2.voice.tts, { engine: 'edge', enabled: true });
    assert.equal(onDisk.ownerQQ, '10001');
    assert.deepEqual(events, ['socialV2', 'sec:socialV2']);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  }
});

test('L1 LifecycleManager: 按优先级与同级 LIFO 逆序停机，幂等且隔离异常', () => {
  const order = [];
  const mgr = createLifecycleManager({ log: () => {} });
  mgr.register('db-close', () => order.push('db'), { priority: 40 });
  mgr.register('flush-state', () => order.push('flush'), { priority: 30, flushOnly: true });
  mgr.register('svc-1', () => order.push('svc1'), { priority: 10 });
  mgr.register('svc-err', () => { order.push('err'); throw new Error('ignore'); }, { priority: 10 });
  mgr.register('svc-2', () => order.push('svc2'), { priority: 10 });

  mgr.flushAll();
  assert.deepEqual(order, ['flush']);
  order.length = 0;

  const r1 = mgr.shutdownSync({ reason: 'SIGINT' });
  assert.equal(r1.skipped, false);
  assert.equal(r1.okCount, 4);
  assert.equal(r1.errCount, 1);
  assert.deepEqual(order, ['svc2', 'err', 'svc1', 'flush', 'db']);

  const r2 = mgr.shutdownSync({ reason: 'SIGTERM' });
  assert.equal(r2.skipped, true);
});

test('L1 ServiceContainer: 显式注册、防重复覆盖与可选解析', () => {
  const c = createServiceContainer();
  c.register('pet.bridge', { ok: true });
  assert.equal(c.get('pet.bridge').ok, true);
  assert.equal(c.optional('pet.missing', null), null);
  assert.throws(() => c.register('pet.bridge', {}), /already registered/i);
  c.register('pet.bridge', { ok: 2 }, { allowOverride: true });
  assert.equal(c.get('pet.bridge').ok, 2);
});

test('L1 Autonomy SQLite 物理分库：首次启动自动从旧 runtime.sqlite 无损迁移 9 张表且幂等不删旧库', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-autonomy-split-'));
  try {
    const legacyPath = path.join(tmpDir, 'legacy-runtime.sqlite');
    const stateDir = path.join(tmpDir, 'state');
    const legacyDb = openSqliteSafe(legacyPath);
    ensureAutonomyTables(legacyDb);
    legacyDb.prepare(
      `INSERT INTO autonomy_config(scope_key, version, config_json, updated_at_ms) VALUES ('default', 7, '{"enabled":true}', 1700000000000)`,
    ).run();
    legacyDb.prepare(
      `INSERT INTO expectation_notebook(entry_id, persona_id, trigger_kind, cause_summary, observed_category, status, created_at_ms, updated_at_ms, expires_at_ms)
       VALUES ('nb_1', 'owner', 'unannounced_drop', '测试迁移留痕', 'coding', 'noted', 1700000000000, 1700000000000, 1700021600000)`,
    ).run();

    const handle1 = openAutonomyDb({ runtimeDb: null, legacyRuntimeDb: legacyDb, stateDir });
    assert.equal(handle1.owned, true);
    assert.equal(fs.existsSync(path.join(stateDir, 'autonomy-v3.sqlite')), true);
    const cfgRow = handle1.db.prepare(`SELECT version, config_json FROM autonomy_config WHERE scope_key = 'default'`).get();
    assert.equal(cfgRow.version, 7);
    const nbRow = handle1.db.prepare(`SELECT cause_summary FROM expectation_notebook WHERE entry_id = 'nb_1'`).get();
    assert.equal(nbRow.cause_summary, '测试迁移留痕');
    // 旧库数据原样保留
    const legacyCheck = legacyDb.prepare(`SELECT COUNT(*) AS c FROM expectation_notebook`).get();
    assert.equal(legacyCheck.c, 1);
    handle1.close();

    // 二次打开应幂等跳过不覆盖新库修改
    const handle2 = openAutonomyDb({ runtimeDb: null, legacyRuntimeDb: legacyDb, stateDir });
    const cfgRow2 = handle2.db.prepare(`SELECT version FROM autonomy_config WHERE scope_key = 'default'`).get();
    assert.equal(cfgRow2.version, 7);
    handle2.close();
    legacyDb.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  }
});
