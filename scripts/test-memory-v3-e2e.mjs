/**
 * Memory V3 阶段五 · 全链路模拟实机测试脚本 (scripts/test-memory-v3-e2e.mjs)
 *
 * 严格在独立临时目录运行（仅只读拷贝现有真实老库快照用于迁移校验，绝不修改线上任何文件）。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import { computeLocalHashEmbedding, LOCAL_EMBED_DIM } from '../src/memory-v3/tokenizer.js';
import { resolveCircadianPhase } from '../src/circadian-phase.js';
import { classifyOwnerProactiveEvent, normalizeOwnerProactiveSchedule } from '../src/owner-proactive.js';
import { createMemoryV3Routes } from '../src/routes/memory-v3.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const LIVE_DATA_DIR = path.join(os.homedir(), '.gemini', 'after-you-left');
const LIVE_LEGACY_DB = path.join(LIVE_DATA_DIR, 'state', 'memory-v2.sqlite');
const LIVE_SHARED_MEM = path.join(LIVE_DATA_DIR, 'state', 'shared-memory.json');

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-memv3-e2e-'));
const metrics = {};

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function logStep(name, detail = '') {
  console.log(`✅ [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  // =========================================================================
  // 1. 真实老库无损一次性迁移校验（只读拷贝，旧库零改动）
  // =========================================================================
  {
    const migDir = path.join(tmpBase, 't1-migration');
    fs.mkdirSync(path.join(migDir, 'state'), { recursive: true });
    let legacyHashBefore = '';
    if (fs.existsSync(LIVE_LEGACY_DB)) {
      fs.copyFileSync(LIVE_LEGACY_DB, path.join(migDir, 'state', 'memory-v2.sqlite'));
      legacyHashBefore = sha256File(path.join(migDir, 'state', 'memory-v2.sqlite'));
    }
    if (fs.existsSync(LIVE_SHARED_MEM)) {
      fs.copyFileSync(LIVE_SHARED_MEM, path.join(migDir, 'state', 'shared-memory.json'));
    }

    const eng1 = createMemoryV3Engine({
      dataDir: migDir,
      getOwnerQq: () => '100000001',
    });
    const ov = eng1.getOverview();
    const mig = ov.engineHealth.migration;
    assert.equal(mig.skipped, false, '首次启动应执行迁移');
    if (legacyHashBefore) {
      assert.ok(mig.summary.facts >= 70, `应迁移真实 facts (>=70), 实际=${mig.summary.facts}`);
      assert.ok(mig.summary.profiles >= 100, `应迁移真实 profiles (>=100), 实际=${mig.summary.profiles}`);
      assert.ok(mig.summary.relations >= 10, `应迁移真实 relations (>=10), 实际=${mig.summary.relations}`);
      assert.ok(mig.summary.recentRawEvents >= 0, `迁移统计 recentRawEvents 应合法, 实际=${mig.summary.recentRawEvents}`);
      const legacyHashAfter = sha256File(path.join(migDir, 'state', 'memory-v2.sqlite'));
      assert.equal(legacyHashAfter, legacyHashBefore, '旧 memory-v2.sqlite 字节应绝对未改动');
    }
    const factsBeforeRebuild = ov.totalFacts;
    const profilesBeforeRebuild = ov.totalProfiles;
    const edgesBeforeRebuild = ov.totalEdges;
    eng1.close();

    // 二次启动必须幂等跳过
    const eng2 = createMemoryV3Engine({
      dataDir: migDir,
      getOwnerQq: () => '100000001',
    });
    assert.equal(eng2.getOverview().engineHealth.migration.skipped, true, '二次启动应幂等跳过迁移');

    // =========================================================================
    // 2. 纯文本真源 100% 无损重建 + YAML 别名炸弹隔离 + URL & 字符不误杀
    // =========================================================================
    eng2.addFact({
      scope: 'owner_private',
      title: '含特殊符号链接测试 &param=1 *star',
      body: '主人收藏了参考链接 https://example.com/path?a=1&b=2 以及标记 *重点*',
      tags: ['链接测试'],
    });
    // 植入恶意 YAML 别名炸弹文件
    const bombPath = path.join(eng2.memoryRoot, 'L1', 'cards', 'owner_private', 'evil_bomb.md');
    fs.writeFileSync(bombPath, '---\nid: evil_bomb\nscope: owner_private\na: &bomb [*bomb, *bomb]\n---\n炸弹内容\n', 'utf8');
    const totalCardsPreDelete = eng2.getOverview().totalFacts;
    eng2.close();

    // 删除整个 .shadow/index.sqlite*（保留纯文本和 .state/runtime.sqlite）
    const shadowDir = path.join(migDir, 'memory-store', '.shadow');
    for (const f of fs.readdirSync(shadowDir)) {
      fs.unlinkSync(path.join(shadowDir, f));
    }

    const eng3 = createMemoryV3Engine({
      dataDir: migDir,
      getOwnerQq: () => '100000001',
    });
    const rb = eng3.rebuildShadowIndex();
    assert.equal(rb.ok, true);
    assert.ok(rb.corrupt >= 1, `恶意 YAML 别名炸弹应被隔离为 corrupt, 实际=${rb.corrupt}`);
    const ov3 = eng3.getOverview();
    assert.equal(ov3.totalFacts, totalCardsPreDelete, `删库重建后卡片数应 100% 一致 (${ov3.totalFacts} vs ${totalCardsPreDelete})`);
    assert.equal(ov3.totalProfiles, profilesBeforeRebuild, '删库重建后人物档案数应 100% 一致');
    const urlHit = eng3.recall('owner_private', '收藏参考链接', { bypassCooldown: true });
    assert.ok(urlHit.cards.some((c) => c.title.includes('&param=1')), '合法 JSON 中的 &/* 卡片应正常重建检索');
    metrics.migration = mig.summary;
    metrics.rebuild = { cards: ov3.totalFacts, profiles: ov3.totalProfiles, edges: ov3.totalEdges, corruptIsolated: rb.corrupt, elapsedMs: rb.elapsedMs };
    eng3.close();
    logStep('T1+T2 真机老库无损迁移 + 纯文本 100% 删库重建 + YAML 炸弹隔离',
      `facts=${mig.summary.facts}, profiles=${mig.summary.profiles}, relations=${mig.summary.relations}, recentRaw=${mig.summary.recentRawEvents}, edges=${edgesBeforeRebuild}, rebuildMs=${rb.elapsedMs}`);
  }

  // =========================================================================
  // 3. 向量检索（本地 128 维 + 外接 Embedding + 3 错 10m 熔断 + 私聊禁外网）
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't3-vector');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    const cPriv = eng.addFact({
      scope: 'owner_private',
      title: '主人隐藏的银行卡密码备忘',
      body: '私人财务敏感备注：主人喜欢喝燕麦拿铁不加糖',
      tags: ['咖啡', '口味'],
      importance: 0.85,
    });
    const cGrp = eng.addFact({
      scope: 'group:qq:888888',
      title: '周末桌游聚会约定',
      body: '群友们打算周末去桌游吧玩血染钟楼',
      tags: ['桌游', '血染钟楼'],
      importance: 0.82,
    });

    // 3a. 本地 128 维哈希向量检索
    const localRes = eng.recall('owner_private', '燕麦拿铁', { bypassCooldown: true });
    assert.ok(localRes.cards.some((c) => c.id === cPriv.id), '本地向量+BM25应命中燕麦拿铁');

    // 3b. 外接 Embedding 写入群卡 + 私聊敏感阻断外接向量
    const fakeVec = new Float32Array(16).fill(0);
    fakeVec[0] = 0.8; fakeVec[1] = 0.6;
    assert.equal(eng.upsertCardEmbedding(cGrp.id, fakeVec, 'mock-embed-v1'), true);

    const extGrpRes = await eng.recallAsync('group:qq:888888', '聚会玩什么游戏', {
      bypassCooldown: true,
      embedQueryFn: async () => ({ vector: fakeVec, modelId: 'mock-embed-v1' }),
    });
    assert.ok(extGrpRes.cards.some((c) => c.id === cGrp.id), '群聊应通过外接语义向量召回血染钟楼');

    // 私聊默认禁止发送外接 Embedding
    let privEmbedCalled = false;
    const privRes = await eng.recallAsync('owner_private', '燕麦拿铁', {
      bypassCooldown: true,
      embedQueryFn: async () => { privEmbedCalled = true; return { vector: fakeVec, modelId: 'mock-embed-v1' }; },
    });
    assert.equal(privEmbedCalled, false, 'owner_private 默认严禁调用外接 Embedding API');
    assert.ok(privRes.cards.some((c) => c.id === cPriv.id), 'owner_private 应自动走本地检索引擎');

    // 3c. 连续 3 次外接失败触发 10 分钟熔断
    for (let i = 0; i < 3; i += 1) {
      await eng.recallAsync('group:qq:888888', '血染钟楼', {
        bypassCooldown: true,
        embedQueryFn: async () => { throw new Error('timeout 504'); },
      });
    }
    const embStats = eng.getEmbeddingStats('mock-embed-v1');
    assert.equal(embStats.circuit.open, true, '连续 3 次失败后熔断器必须打开');
    let afterCircuitCalled = false;
    const fallbackRes = await eng.recallAsync('group:qq:888888', '血染钟楼', {
      bypassCooldown: true,
      embedQueryFn: async () => { afterCircuitCalled = true; return { vector: fakeVec, modelId: 'mock-embed-v1' }; },
    });
    assert.equal(afterCircuitCalled, false, '熔断期间不得再次请求外接 Embedding');
    assert.ok(fallbackRes.cards.some((c) => c.id === cGrp.id), '熔断期间仍须本地 BM25 无缝降级召回');
    eng.close();
    logStep('T3 向量检索 + 私聊隐私拦截 + 3 错 10m 熔断降级');
  }

  // =========================================================================
  // 4. 1/2/3 跳图谱扩散校验 + 3,000 节点构图/3 跳压测
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't4-hops');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    const baseTs = Date.now() - 30 * 86_400_000;
    const cA = eng.addFact({ scope: 'owner_private', title: '海棠公园摄影计划', body: '约好去海棠公园拍樱花照片', tags: ['链节点AB'], importance: 0.85 });
    const cB = eng.addFact({ scope: 'owner_private', title: '新买富士微单镜头', body: '提前买了二手定焦镜头准备试机', tags: ['链节点AB', '链节点BC'], importance: 0.85 });
    const cC = eng.addFact({ scope: 'owner_private', title: '器材防潮箱清理', body: '顺便把防潮箱里的干燥剂全换新了', tags: ['链节点BC', '链节点CD'], importance: 0.85 });
    const cD = eng.addFact({ scope: 'owner_private', title: '老相机胶卷冲洗店', body: '城南那家暗房冲洗店周末才开门', tags: ['链节点CD'], importance: 0.85 });
    // 拉开事件时间避免相邻时间边短路，纯测 1/2/3 跳链路
    const updTs = eng.shadowDb.prepare('UPDATE memory_cards SET event_ts_ms = ? WHERE id = ?');
    updTs.run(baseTs, cA.id);
    updTs.run(baseTs + 10 * 86_400_000, cB.id);
    updTs.run(baseTs + 20 * 86_400_000, cC.id);
    updTs.run(baseTs + 30 * 86_400_000, cD.id);
    eng.rebuildGraphEdges({ scope: 'owner_private' });

    const hops = eng.getGraphHops({ rootId: cA.id, scope: 'owner_private', depth: 3 });
    assert.ok(hops.hop1.some((n) => n.id === cB.id), '1 跳必须命中 B');
    assert.ok(hops.hop2.some((n) => n.id === cC.id), '2 跳必须命中 C');
    assert.ok(hops.hop3.some((n) => n.id === cD.id), '3 跳必须命中 D');

    // 主召回链仅搜 A 关键词，验证 PPR 跨跳联想召回 B/C 且记录白盒 Trace
    const rec = eng.recall('owner_private', '海棠公园拍樱花', { bypassCooldown: true, limit: 6 });
    assert.ok(rec.cards.some((c) => c.id === cA.id), '直接命中 A');
    assert.ok(rec.cards.some((c) => c.hop >= 1 && (c.id === cB.id || c.id === cC.id)), 'PPR 必须联想召回多跳节点 B/C');
    const traces = eng.getRecallTraces({ scope: 'owner_private', limit: 5 });
    assert.ok(traces.length >= 1 && traces[0].candidates.length >= 2, '白盒 recall_traces 必须记录完整候选得分');

    // 3,000 节点构图与 3 跳查询性能压测（直接写入 shadow 测试极限性能）
    const insCard = eng.shadowDb.prepare(`
      INSERT INTO memory_cards (id, scope, tier, kind, title, body, event_date, event_ts_ms, created_at, created_at_ms, last_referenced_at, last_referenced_ms, importance, lifecycle_status, visibility, file_path, frontmatter_hash)
      VALUES (?, 'bench_scope', 'L2', 'fact', ?, ?, '2026-10-01', ?, '2026-10-01T00:00:00Z', ?, '2026-10-01T00:00:00Z', ?, 0.6, 'active', 'scope_only', '/tmp/bench', 'h0')
    `);
    const insTag = eng.shadowDb.prepare('INSERT OR IGNORE INTO card_tags (scope, tag, card_id) VALUES (?, ?, ?)');
    eng.shadowDb.exec('BEGIN IMMEDIATE');
    const nowB = Date.now();
    for (let i = 0; i < 3000; i += 1) {
      const id = `bench_${i}`;
      insCard.run(id, `压测记忆${i}`, `内容片段${i}`, nowB - i * 3600_000, nowB, nowB);
      insTag.run('bench_scope', `topic_${i % 150}`, id);
      insTag.run('bench_scope', `cluster_${Math.floor(i / 25)}`, id);
    }
    eng.shadowDb.exec('COMMIT');

    const tBuild0 = performance.now();
    const buildStats = eng.rebuildGraphEdges({ scope: 'bench_scope' });
    const buildMs = Number((performance.now() - tBuild0).toFixed(1));

    const tHop0 = performance.now();
    const benchHops = eng.getGraphHops({ rootId: 'bench_42', scope: 'bench_scope', depth: 3, limit: 120 });
    const hopMs = Number((performance.now() - tHop0).toFixed(2));
    assert.ok(benchHops.nodes.length > 0, '3,000 节点 3 跳查询应命中邻居');
    assert.ok(hopMs < 50, `3,000 节点 3 跳查询应 < 50ms，实际=${hopMs}ms`);
    metrics.graphBench = { nodes: 3000, edges: buildStats.totalEdges, buildMs, hop3Ms: hopMs, hopNodesReturned: benchHops.nodes.length };
    eng.close();
    logStep('T4 1/2/3 跳图谱扩散 + 3,000 节点压测', `3000 nodes -> ${buildStats.totalEdges} edges (${buildMs}ms), 3-hop query=${hopMs}ms`);
  }

  // =========================================================================
  // 5. 跨多次换窗不断片模拟（早 09:00 → 午 12:30 换窗 → 晚 20:00 追问 + KV-Cache 稳定）
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't5-rollover');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    const todayBase = new Date();
    todayBase.setHours(9, 10, 0, 0);
    const t0910 = todayBase.getTime();
    const t1230 = t0910 + 3.3 * 3600_000;
    const t1600 = t0910 + 6.8 * 3600_000;
    const t2000 = t0910 + 10.8 * 3600_000;

    // 冻结 Zone A 基准哈希（验证对话期间静态前缀零变动 -> 保护云端 KV-Cache）
    const zoneABefore = eng.buildFrozenZoneABlock('qq:private:100000001', { nowMs: t0910 });

    // 早上 09:10 聊天
    eng.recordEvent({ scope: 'qq:private:100000001', userId: '100000001', nickname: '主人', text: '早上好呀，今天上午十点我要和客户开会评审新方案，晚上打算去吃寿喜烧', ts: t0910 });
    eng.recordEvent({ scope: 'qq:private:100000001', userId: 'bot', nickname: '猫猫', isSelf: true, text: '好嘞开会加油 晚上寿喜烧多吃两盘肥牛', ts: t0910 + 30_000 });

    // 中午 12:30 第一次换窗
    eng.saveSessionHandoff({
      scope: 'qq:private:100000001',
      oldSessionId: 'conv-morning',
      newSessionId: 'conv-noon',
      rollingSummary: '早上聊到上午评审方案与晚上寿喜烧',
      recentTurns: [{ role: 'user', text: '上午方案评审过了！' }],
      reason: 'idle_reset',
    });
    eng.inheritSessionCooldowns('conv-morning', 'conv-noon');
    eng.recordEvent({ scope: 'qq:private:100000001', userId: '100000001', nickname: '主人', text: '刚吃完午饭，下午准备把接口文档补一下', ts: t1230 });

    // 下午 16:00 第二次换窗
    eng.saveSessionHandoff({
      scope: 'qq:private:100000001',
      oldSessionId: 'conv-noon',
      newSessionId: 'conv-evening',
      rollingSummary: '下午在补接口文档',
      recentTurns: [{ role: 'user', text: '接口文档快写完了' }],
      reason: 'max_turns',
    });
    eng.recordEvent({ scope: 'qq:private:100000001', userId: '100000001', nickname: '主人', text: '接口文档终于写完啦', ts: t1600 });

    // 校验 Zone A 静态前缀哈希在一天多轮对话后完全不变（KV-Cache 0 击穿！）
    const zoneAAfter = eng.buildFrozenZoneABlock('qq:private:100000001', { nowMs: t2000 });
    assert.equal(zoneAAfter.prefixHash, zoneABefore.prefixHash, 'Zone A 静态前缀哈希不得随每轮对话抖动（保护 KV-Cache）');

    // 晚上 20:00 第三个全新会话窗口，主人模糊追问早上说的事
    const injEvening = eng.buildPromptInjection({
      scope: 'qq:private:100000001',
      sessionId: 'conv-evening-2',
      query: '早上说的晚上吃啥来着，现在终于下班了',
      nowMs: t2000,
    });
    assert.ok(injEvening.includes('寿喜烧'), '晚上换了两次窗后，必须依然清晰记得早上说的寿喜烧');
    assert.ok(injEvening.includes('接口文档'), '今日滚动事件线应完整保留早上到下午的脉络');
    eng.close();
    logStep('T5 早→午→晚跨 2 次换窗不断片 + Zone A 前缀零抖动');
  }

  // =========================================================================
  // 6. 动态作息四模块全链路校验（下午 17:00 醒 -> 20:00 & 23:30 严禁催睡 -> +13h 解锁）
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't6-circadian');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    const d = new Date('2026-12-18T17:00:00+08:00');
    const t1700 = d.getTime();
    const t2000 = t1700 + 3 * 3600_000;   // 20:00，清醒 3.0h
    const t2330 = t1700 + 6.5 * 3600_000; // 23:30，清醒 6.5h
    const tNext0600 = t1700 + 13 * 3600_000; // 次日 06:00，清醒 13.0h

    // (0) 冷启动无历史消息时，严禁凭空瞎填假锚点误开护栏
    const coldInit = eng.circadian.getStatus(t1700);
    assert.equal(coldInit.hasRealWakeAnchor, false, '冷启动无历史记录时 hasRealWakeAnchor 应为 false');
    assert.equal(coldInit.awakeGuardActive, false, '冷启动无真实醒来锚点时不得误开 12h 护栏');

    // 17:00 主人说“刚醒”
    eng.recordEvent({ scope: 'qq:private:100000001', userId: '100000001', nickname: '主人', text: '刚醒，这一觉睡得好沉', ts: t1700 });

    const st2000 = eng.circadian.getStatus(t2000);
    assert.equal(st2000.awakeGuardActive, true, '17:00醒、20:00必须激活 12h 清醒硬护栏');
    assert.equal(st2000.allowSleepNudge, false, '20:00 严禁催睡');
    assert.equal(st2000.suppressBedtimeSchedule, true, '20:00 必须抑制晚间困意/催睡日程');

    const st2330 = eng.circadian.getStatus(t2330);
    assert.equal(st2330.awakeGuardActive, true, '17:00醒、23:30仅清醒6.5h仍须激活 12h 硬护栏');
    assert.equal(st2330.allowSleepNudge, false, '23:30 仍严禁催睡');

    // (1) companion-state: 23:30 也不得误判为 wind_down / sleeping
    const comp2330 = resolveCircadianPhase(t2330, {
      sleepWindow: { start: 23, end: 8 },
      isSleeping: false,
      lastWokeUpAt: t1700,
      awakeGuardActive: st2330.awakeGuardActive,
      awakeHours: st2330.awakeHours,
    });
    assert.equal(comp2330.phase, 'awake', `23:30 在护栏下应为 awake, 实际=${comp2330.phase}`);

    // (2) owner-proactive: 23:30 绝不触发 drowsy 催睡事件
    const pSched = normalizeOwnerProactiveSchedule({});
    const ev2330 = classifyOwnerProactiveEvent({
      nowTs: t2330,
      schedule: pSched,
      op: { isSleeping: false, sleepEnteredAt: 0, lastWokeUpAt: t1700 },
      lastChatTime: t2000,
      lastOwnerAt: t2000,
      recentMessages: [],
      companionSnapshot: { energy: 25, moodLabel: '安静', circadian: comp2330 },
      circadianStatus: st2330,
    });
    assert.notEqual(ev2330.category, 'drowsy', `护栏激活时绝不能触发 drowsy 催睡，实际=${ev2330.category}`);

    // (3) 清醒满 13h 后自动解锁
    const st13h = eng.circadian.getStatus(tNext0600);
    assert.equal(st13h.awakeGuardActive, false, '清醒满 13h 后护栏应解除');
    assert.equal(st13h.allowSleepNudge, true, '清醒满 13h 后应允许温柔关心休息');
    eng.close();
    logStep('T6 动态作息四模块全链路护栏校验', '17:00醒 -> 20:00/23:30 全链路硬禁催睡 -> 13h 后正常解锁');
  }

  // =========================================================================
  // 7. 双时态演化 + 墓碑防诈尸 + 可回滚 Auto-Dream(含 409) + 日记与周结
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't7-governance');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    // 7a. 双时态演化
    const oldCard = eng.addFact({ scope: 'owner_private', fact_key: 'owner.drink', title: '主人常喝饮品', body: '主人最近喜欢喝美式咖啡' });
    const newCard = eng.addFact({ scope: 'owner_private', fact_key: 'owner.drink', title: '主人常喝饮品', body: '主人现在改喝抹茶拿铁了' });
    const oldRow = eng.shadowDb.prepare('SELECT lifecycle_status, superseded_by FROM memory_cards WHERE id = ?').get(oldCard.id);
    assert.equal(oldRow.lifecycle_status, 'superseded', '旧事实应被标记为 superseded');
    assert.equal(oldRow.superseded_by, newCard.id, '旧事实应指向新事实 ID');

    // 7b. 墓碑防诈尸
    eng.deleteFact(newCard.id, { hard: true, createTombstone: true, reason: '用户忘记' });
    assert.equal(eng.matchesTombstone('owner_private', '主人常喝饮品 主人现在改喝抹茶拿铁了'), true, '删除后应命中墓碑');
    const revived = eng.addFact({ scope: 'owner_private', title: '主人常喝饮品', body: '主人现在改喝抹茶拿铁了' });
    assert.equal(revived.ok, false, '命中墓碑的内容严禁诈尸复活');

    // 7c. Auto-Dream 可回滚蒸馏 + 手改 409 冲突保护
    // 创建一条 25 天前未引用的低重要度 L1 卡用于测试自动休眠与回滚
    const staleCard = eng.addFact({ scope: 'owner_private', tier: 'L1', title: '旧的临时想法', body: '上个月随口提过的旧临时想法', importance: 0.45 });
    const oldTs = Date.now() - 30 * 86_400_000;
    eng.shadowDb.prepare('UPDATE memory_cards SET last_referenced_ms = ?, created_at_ms = ?, event_ts_ms = ? WHERE id = ?')
      .run(oldTs, oldTs, oldTs, staleCard.id);

    const dist = eng.runDistillation({ triggerSource: 'manual' });
    assert.equal(dist.ok, true);
    assert.ok(dist.opsCount >= 1, `应记录至少 1 条可回滚蒸馏操作, 实际=${dist.opsCount}`);
    const batches = eng.listDistillBatches(5);
    const dormantOp = batches[0].ops.find((o) => o.card_id === staleCard.id);
    assert.ok(dormantOp, '应生成卡片休眠操作日志');

    // 手动篡改磁盘文件后尝试回滚 -> 必须返回 409 Conflict
    const cardRowAfter = eng.shadowDb.prepare('SELECT file_path FROM memory_cards WHERE id = ?').get(staleCard.id);
    fs.appendFileSync(cardRowAfter.file_path, '\n主人手改补充备注\n', 'utf8');
    const rbConflict = eng.rollbackDistillOp(dormantOp.op_id, { force: false });
    assert.equal(rbConflict.status, 409, '手改后的卡片默认回滚必须触发 409 保护');

    // 强制回滚恢复成功
    const rbForce = eng.rollbackDistillOp(dormantOp.op_id, { force: true });
    assert.equal(rbForce.ok, true, 'force: true 应允许强制回滚');
    const restoredRow = eng.shadowDb.prepare('SELECT lifecycle_status FROM memory_cards WHERE id = ?').get(staleCard.id);
    assert.equal(restoredRow.lifecycle_status, 'active', '回滚后卡片状态应还原为 active');

    // 7d. 每日一句日记 & 周结经历摘录
    eng.recordEvent({ scope: 'owner_private', userId: '100000001', nickname: '主人', text: '今天一起把记忆系统大重构做完啦超开心' });
    const diary = eng.synthesizeDailyDiaryIfNeeded({ scope: 'owner_private', mood: '开心' });
    assert.equal(diary.ok, true);
    assert.ok(eng.listDiaries(5).length >= 1, '应生成并索引每日手账日记');
    const weekly = eng.runWeeklyExperienceDigest({ scope: 'owner_private' });
    assert.equal(weekly.ok, true);
    eng.close();
    logStep('T7 双时态演化 + 墓碑防诈尸 + 可回滚蒸馏(409保护) + 日记/周结');
  }

  // =========================================================================
  // 8. Fail-Closed 物理隔离 + 零思维链/密钥落盘 + L0 防污染
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't8-security');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    const privSecret = eng.addFact({
      scope: 'owner_private',
      title: '主人私密约定',
      body: '主人私密暗号：紫罗兰星云',
      visibility: 'global',
      importance: 0.9,
    });
    // 物理隔离：即使标了 global，群聊也绝不能召回到 owner_private 的卡
    const grpRecall = eng.recall('group:qq:777777', '紫罗兰星云', { bypassCooldown: true });
    assert.equal(grpRecall.cards.some((c) => c.id === privSecret.id), false, 'owner_private 严禁泄漏至群聊召回');

    // 群聊卡禁止设为 global
    const grpCard = eng.addFact({ scope: 'group:qq:777777', title: '群内梗', body: '今天群里都在刷猫猫梗' });
    let got403 = false;
    try { eng.updateFact(grpCard.id, { visibility: 'global' }); } catch (e) { if (e.status === 403) got403 = true; }
    assert.equal(got403, true, '群聊卡设为 global 必须硬拒 403');

    // L0 四道防污染护栏
    const nonOwnerL0 = eng.proposeL0Candidate({ factKey: 'k1', proposedText: '路人提议', sourceScope: 'group:qq:777777', isOwner: false });
    assert.equal(nonOwnerL0.ok, false, '非主人禁止提议 L0');
    const grpPrivL0 = eng.proposeL0Candidate({ factKey: 'k2', proposedText: '群聊写私密', sourceScope: 'group:qq:777777', isOwner: true, target: 'private' });
    assert.equal(grpPrivL0.ok, false, '群聊来源禁止写入 private L0');

    // 思维链与密钥零落盘
    const dirtyCard = eng.addFact({
      scope: 'owner_private',
      title: '敏感清洗验证',
      body: '<think>内部推理不应落盘</think>正常内容 <private>私密段</private> 密钥 sk-proj-1234567890abcdefghijklmnop <thought>未闭合尾巴',
    });
    const diskRaw = fs.readFileSync(dirtyCard.file_path, 'utf8');
    assert.ok(!diskRaw.includes('内部推理不应落盘'), '闭合 think 严禁落盘');
    assert.ok(!diskRaw.includes('未闭合尾巴'), '未闭合 thought 严禁落盘');
    assert.ok(!diskRaw.includes('私密段'), 'private 块严禁落盘');
    assert.ok(!diskRaw.includes('sk-proj-1234567890'), 'API 密钥严禁明文落盘');
    assert.ok(diskRaw.includes('[REDACTED_SECRET]'), 'API 密钥应被脱敏替换');
    eng.close();
    logStep('T8 Fail-Closed 物理隔离 + L0 防污染 + 零思维链/密钥落盘');
  }

  // =========================================================================
  // 9. 旧接口双签名兼容冒烟 + Memory V3 HTTP 路由校验
  // =========================================================================
  {
    const dir = path.join(tmpBase, 't9-compat-http');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001' });

    eng.recordEvent({ scope: 'group:qq:123456', userId: '20001', nickname: '阿明', text: '周末去爬香山吗' });
    eng.addFact({ scope: 'group:qq:123456', title: '香山徒步', body: '阿明提议周末去爬香山', tags: ['徒步'] });

    // 旧版单对象签名全套测试
    const legacyRecall = eng.recall({ scope: 'group:qq:123456', query: '香山', limit: 4 });
    assert.ok(Array.isArray(legacyRecall) && legacyRecall.length >= 1 && legacyRecall[0].content.includes('香山'), '旧版 recall({...}) 应返回含 content 字段数组');
    const legacyHist = eng.searchHistory({ scope: 'group:qq:123456', query: '香山', limit: 5 });
    assert.equal(legacyHist.ok, true);
    assert.ok(legacyHist.items.length >= 1 && legacyHist.items[0].nickname === '阿明', '旧版 searchHistory({...}) 应返回 items 且保留 nickname');
    const affRes = eng.applyAffectionDelta({ groupId: '123456', userId: '20001', nickname: '阿明', delta: 5, trustDelta: 2, intimacyDelta: 1, reason: '热心' });
    assert.equal(affRes.ok, true);
    assert.equal(affRes.afterScore, 5);
    assert.equal(affRes.afterTrust, 2);
    const det = eng.getMemberDetail({ groupId: '123456', userId: '20001' });
    assert.equal(det.profile.affinity, 5);
    assert.equal(det.profile.nickname, '阿明');
    const pm = eng.addPromise({ scope: 'owner_private', actor: 'owner', content: '周末一起看电影', dueAt: Date.now() + 3600_000 });
    assert.equal(pm.ok, true);
    const sd = eng.addSpecialDay({ scope: 'owner_private', title: '相识纪念日', calendar: 'solar', month: 12, day: 20 });
    assert.ok(sd.id);
    const ov = eng.getOverview();
    assert.ok(Array.isArray(ov.recentFacts) && Array.isArray(ov.profiles), 'getOverview 应兼容 recentFacts 与 profiles');

    // HTTP 路由处理器直测
    const handleV3 = createMemoryV3Routes({ sqliteMemory: eng, log: () => {} });
    const invokeRoute = async (method, pathStr, bodyObj = {}) => {
      let status = 200;
      let payload = null;
      const handled = await handleV3(
        { method, headers: {} },
        {},
        new URL(`http://127.0.0.1:3120${pathStr}`),
        {
          readBody: async () => bodyObj,
          sendJson: (data, code = 200) => { status = code; payload = data; },
        },
      );
      return { handled, status, payload };
    };
    const rSnap = await invokeRoute('GET', '/api/memory-v3/snapshot?scope=all');
    assert.equal(rSnap.handled, true);
    assert.equal(rSnap.status, 200);
    assert.equal(rSnap.payload.ok, true);

    const rCirc = await invokeRoute('GET', '/api/memory-v3/circadian');
    assert.equal(rCirc.status, 200);
    assert.equal(typeof rCirc.payload.circadian.awakeGuardActive, 'boolean');

    const rLedg = await invokeRoute('GET', '/api/memory-v3/ledgers');
    assert.equal(rLedg.status, 200);
    assert.ok(rLedg.payload.promises.length >= 1 && rLedg.payload.specialDays.length >= 1);

    eng.close();
    logStep('T9 旧接口双签名全量兼容 + Memory V3 HTTP 路由校验');
  }

  // =========================================================================
  // 10. V3.1 自主作息引擎：Win 开机判醒 + 1h 待确认入睡 + 跨通道熬夜抓包 + 2天学习锁/日程重校准
  // =========================================================================
  {
    const { createCircadianEngine } = await import('../src/memory-v3/circadian-engine.js');
    const { openDualDatabases } = await import('../src/memory-v3/dual-db.js');
    const dir = path.join(tmpBase, 't10-circadian-v31');
    fs.mkdirSync(dir, { recursive: true });
    const dual = openDualDatabases(dir);

    let mockBootMs = new Date('2026-12-18T11:30:00+08:00').getTime();
    const circ = createCircadianEngine(dual.runtimeDb, {
      getBootAtMs: () => mockBootMs,
    });

    // (1) Win 开机时间辅助判醒：先标记 04:00 入睡，11:30 开机，11:40 巡检应自动用开机时间判醒
    const tSleep = new Date('2026-12-18T04:00:00+08:00').getTime();
    const tProbe = new Date('2026-12-18T11:40:00+08:00').getTime();
    circ.recordSleepEnter(tSleep, 'test_sleep');
    const bootRes = circ.probeSystemBootWake(tProbe);
    assert.equal(bootRes.wokeByBoot, true, 'Win 开机时间晚于入睡 >=2.5h 时应自动判醒');
    const stAfterBoot = circ.getStatus(tProbe);
    assert.equal(stAfterBoot.isOwnerSleeping, false);
    assert.equal(stAfterBoot.wakeSource, 'win_boot_time');
    assert.equal(stAfterBoot.awakeGuardActive, true);

    // (2) 1 小时待确认入睡记号 + 网易云/群聊抓包取消
    const tGoodnight = new Date('2026-12-19T01:00:00+08:00').getTime();
    circ.markPendingSleep(tGoodnight, 'owner_private_goodnight');
    const stPending = circ.getStatus(tGoodnight + 5 * 60_000);
    assert.equal(stPending.pendingSleepActive, true, '说完晚安后应进入 1 小时待确认入睡观察');
    assert.equal(stPending.isOwnerSleeping, false, '待确认期间不得立刻标为已睡');

    // 15 分钟后打开网易云 -> 立刻抓包并取消待入睡记号
    const bustNcm = circ.onOwnerActivityObserved({
      channel: 'ncm',
      actionText: '打开了网易云音乐正在听《夜曲》',
      nowMs: tGoodnight + 15 * 60_000,
    });
    assert.equal(bustNcm.busted, true, '1 小时内打开网易云必须触发熬夜抓包');
    assert.ok(bustNcm.actionText.includes('网易云'), '抓包动作文本必须包含具体行为');
    const stAfterBust = circ.getStatus(tGoodnight + 16 * 60_000);
    assert.equal(stAfterBust.pendingSleepActive, false, '抓包后必须立刻取消待入睡记号');
    assert.equal(stAfterBust.isOwnerSleeping, false);
    assert.ok(stAfterBust.lastBustedAction.includes('夜曲'));

    // (3) 再次说睡觉，1 小时内无任何活跃 -> 自动升级为正式已睡觉
    const tGoodnight2 = new Date('2026-12-19T02:00:00+08:00').getTime();
    circ.markPendingSleep(tGoodnight2, 'owner_private_goodnight');
    const notYet = circ.confirmPendingSleepIfDue(tGoodnight2 + 45 * 60_000);
    assert.equal(notYet.confirmed, false, '未满 60 分钟不得提前升级为已睡觉');
    const upgraded = circ.confirmPendingSleepIfDue(tGoodnight2 + 61 * 60_000);
    assert.equal(upgraded.confirmed, true, '满 60 分钟无任何活跃必须自动升级为正式已睡觉');
    assert.equal(circ.getStatus(tGoodnight2 + 61 * 60_000).isOwnerSleeping, true);

    // (4) 2 天自主学习自动锁定 + 日程/学业/工作变动自动唤醒重校准
    const day1 = new Date('2026-12-19T14:00:00+08:00').getTime();
    const day2 = new Date('2026-12-20T14:10:00+08:00').getTime();
    for (let i = 0; i < 10; i += 1) {
      circ.recordOwnerMessage(i === 0 ? '刚醒吃午饭' : `第一天日常聊天 ${i}`, day1 + i * 3600_000, { channel: 'private' });
    }
    for (let i = 0; i < 10; i += 1) {
      circ.recordOwnerMessage(i === 0 ? '第二天刚醒' : `第二天日常聊天 ${i}`, day2 + i * 3600_000, { channel: 'private' });
    }
    const stLocked = circ.getStatus(day2 + 10 * 3600_000);
    assert.equal(stLocked.learningMode, 'locked', '记录满 2 天作息后应自动进入 locked 省流对齐模式');
    assert.ok(stLocked.alignedDaysCount >= 2);

    // 主人提到学业/工作/日程变动 -> 自动重唤醒作息校准
    const day3 = new Date('2026-12-21T15:00:00+08:00').getTime();
    circ.recordOwnerMessage('下周开学了每天要早八上课，得改作息了', day3, { channel: 'private' });
    const stRecal = circ.getStatus(day3 + 1000);
    assert.equal(stRecal.learningMode, 'recalibrating', '提到开学/早八/改作息必须唤醒作息重校准');
    assert.ok(stRecal.recalibrateReason.includes('日程/学业/工作变动'));

    dual.shadowDb.close();
    dual.runtimeDb.close();
    logStep('T10 V3.1 自主作息引擎（Win开机判醒 + 1h待入睡 + 熬夜抓包 + 2天锁定与日程重校准）');
  }

  // =========================================================================
  // 11. 统一场景期望钩子 + 全局记忆互通与群聊软沙箱校验
  // =========================================================================
  {
    const {
      buildGroupSceneHookPrompt,
      buildPrivateSceneHookPrompt,
      buildSceneWatchFromAlarm,
      detectSceneWatchFromOwnerMessage,
      evaluateSceneWatchActivity,
      upsertSceneWatchHook,
    } = await import('../src/scene-watch-hooks.js');

    const now = Date.now();
    // (1) 短暂离席不挂钩 + 否定句“一晚上不睡了”绝不误判成说晚安 + “吃早餐去了”应识别为 away 场景
    assert.equal(detectSceneWatchFromOwnerMessage('我去倒杯水马上回', now), null, '倒杯水等短暂离席不应挂重钩子');
    const negSleep = detectSceneWatchFromOwnerMessage('边看电影边吃早餐 然后吃完我也该困了 毕竟已经一晚上不睡了 你倒是精神', now, { goodnightKeywords: ['晚安', '睡了', '睡觉了'] });
    assert.notEqual(negSleep?.kind, 'sleep', '「一晚上不睡了」绝不能误触发晚安睡眠钩子');
    const breakfastHook = detectSceneWatchFromOwnerMessage('老婆我吃早餐去了', now);
    assert.ok(breakfastHook && breakfastHook.kind === 'away', '「吃早餐去了」应识别为 away 场景期望钩子');

    // (2) 刷抖音待会陪你 -> 抖音自身 0-Token 免打扰，但跑去群聊触发匹配 + 冷却防连环轰炸
    const brbHook = detectSceneWatchFromOwnerMessage('刷会抖音去了待会陪你', now);
    assert.ok(brbHook && brbHook.kind === 'brb', '应识别 brb 场景钩子');
    assert.ok(brbHook.expectedChannels.includes('douyin'), '应自动推断 douyin 为免打扰预期通道');
    let hooks = upsertSceneWatchHook([], brbHook, now);

    const skipDouyin = evaluateSceneWatchActivity({ hooks, channel: 'douyin', actionText: '在刷抖音', nowMs: now + 5 * 60_000 });
    assert.equal(skipDouyin.matched, false, '同场景抖音渠道应 0-Token 免打扰跳过');
    assert.equal(skipDouyin.skippedReason, 'expected_channel:douyin');

    const hitGroup = evaluateSceneWatchActivity({ hooks, channel: 'group', actionText: '跑到群「测试群」发消息了', nowMs: now + 10 * 60_000 });
    assert.equal(hitGroup.matched, true, '偏离场景跑去群聊应命中场景钩子');
    hooks = hitGroup.nextHooks;
    const hitSpam = evaluateSceneWatchActivity({ hooks, channel: 'group', actionText: '又发了一句', nowMs: now + 11 * 60_000 });
    assert.equal(hitSpam.matched, false, '冷却期内不得连环轰炸唤醒');
    assert.equal(hitSpam.skippedReason, 'cooldown');

    const grpPrompt = buildGroupSceneHookPrompt({ hook: hitGroup.hook, elapsedMin: 10, actionText: hitGroup.actionText, seq: 9, key: 'qq:group:123' });
    assert.ok(grpPrompt.includes('严禁使用私聊称呼') && grpPrompt.includes('刷会抖音去了待会陪你'), '群聊现场提示必须包含软沙箱红线与场景原话');
    const privPrompt = buildPrivateSceneHookPrompt({ hook: hitGroup.hook, elapsedMin: 10, actionText: hitGroup.actionText, seq: 3, key: 'qq:private:100000001', groupFirstSent: true });
    assert.ok(privPrompt.includes('刚刚已在群聊里见过他现身'), '私聊追问提示应承接群聊先点一句的语境');

    // (3) 模型创建闹钟自动联动场景期望钩子
    const linked = buildSceneWatchFromAlarm({ id: 'oa_1', kind: 'event', tier: 'mid', title: '出门买烟半小时回', nextFireAt: now + 30 * 60_000 }, now);
    assert.ok(linked && linked.linkedAlarmId === 'oa_1' && linked.kind === 'away', '事件闹钟应自动关联场景期望钩子');

    // (4) 私聊 ↔ 群聊双向软沙箱 + 网易云/群聊时间线跨端互通
    const dir = path.join(tmpBase, 't11-soft-sandbox');
    const eng = createMemoryV3Engine({ dataDir: dir, getOwnerQq: () => '100000001', getRoleName: () => '双子星猫' });

    eng.addFact({ scope: 'owner_private', title: '音乐爱好', body: '主人很喜欢在海边散步时听伍佰的挪威的森林', importance: 0.82 });
    eng.addFact({ scope: 'owner_private', title: '亲密称呼', body: '主人私聊里习惯叫老婆撒娇求亲亲，也要对方叫自己老公', importance: 0.90 });
    eng.addFact({ scope: 'owner_private', title: '私密密码', body: '主人备用账号密码和真名绝对不能外传', visibility: 'private', importance: 0.90 });

    const grpInjMusic = eng.buildPromptInjection('group:qq:100000009', { query: '伍佰 挪威的森林 听歌', bypassCooldown: true });
    assert.ok(grpInjMusic.includes('私下知道的背景（软沙箱'), '群聊命中普通日常时应注入软沙箱背景块');
    assert.ok(grpInjMusic.includes('挪威的森林'), '普通日常爱好应允许软沙箱心里有数');
    assert.ok(!grpInjMusic.includes('叫自己老公') && !grpInjMusic.includes('账号密码'), '亲密称呼与私密密码严禁泄漏至群聊软沙箱');

    const grpInjIntimate = eng.buildPromptInjection('group:qq:100000009', { query: '老公 老婆 账号密码', bypassCooldown: true });
    assert.ok(!grpInjIntimate.includes('叫自己老公') && !grpInjIntimate.includes('账号密码'), '直接拿亲密/敏感词套话也绝不泄露私聊亲密或敏感卡片');

    // 群聊主人发言 0-Token 镜像进 owner_private 今日记忆线 + 网易云听歌去重记入今日记忆线
    eng.recordEvent({ scope: 'group:qq:100000009', groupId: '100000009', groupName: '吹水群', userId: '100000001', nickname: '主人', text: '我刚在群里跟大家约了晚上打瓦罗兰特', ts: now });
    const ncm1 = eng.recordTimelineNote({ scope: 'owner_private', speaker: '听歌', summary: '[网易云一起听] 播放了 《夜曲》(周杰伦)', dedupeKey: 'ncm:夜曲', nowMs: now });
    const ncm2 = eng.recordTimelineNote({ scope: 'owner_private', speaker: '听歌', summary: '[网易云一起听] 播放了 《夜曲》(周杰伦)', dedupeKey: 'ncm:夜曲', nowMs: now + 60_000 });
    assert.ok(ncm1 && ncm2 === null, '网易云同曲目 30 分钟内应自动去重不刷屏');
    const privTl = eng.getTodayTimeline('owner_private', { maxItems: 10, maxChars: 600 });
    assert.ok(privTl.text.includes('[群:吹水群]') && privTl.text.includes('瓦罗兰特'), '主人群聊实质发言应自动同步至私聊今日脉络');
    assert.ok(privTl.text.includes('夜曲'), '网易云听歌记录应同步至私聊今日脉络');

    eng.close();
    logStep('T11 统一场景期望钩子（群先冷点+私聊质问+同场景免打扰）+ 双向软沙箱与跨端记忆互通');
  }

  console.log('\n🎉 全部 11 大模拟实机测试场景 100% 通过！');
  console.log('📊 关键指标:', JSON.stringify(metrics));
} finally {
  try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
}
