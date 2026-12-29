import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDualDatabases } from '../src/memory-v3/dual-db.js';
import { ensureMemoryStoreDirs, writeCardToDiskAndShadow, writeProfileToDiskAndShadow } from '../src/memory-v3/store-markdown.js';
import { ingestHotEvent, rollbackDistillBatch } from '../src/memory-v3/dream-and-distill.js';
import { readTextSafe } from '../src/memory-v3/fs-safe.js';
import {
  consolidateMemberProfileWithLlm,
  runSleepLlmDistillation,
} from '../src/memory-v3/sleep-llm-distiller.js';

function makeTempStore() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-m3-sleep-llm-'));
  ensureMemoryStoreDirs(rootDir);
  const dbs = openDualDatabases(rootDir);
  return {
    rootDir,
    shadowDb: dbs.shadowDb,
    runtimeDb: dbs.runtimeDb,
    cleanup() {
      try { dbs.checkpointAndClose(); } catch {}
      try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch {}
    },
  };
}

function seedIdleConversation(ctx, { scope = 'owner_private', messages = [], baseTsMs }) {
  const ids = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    const res = ingestHotEvent(ctx.rootDir, ctx.shadowDb, ctx.runtimeDb, {
      scope,
      raw_key: m.raw_key || scope,
      platform: 'qq',
      ts_ms: baseTsMs + i * 15_000,
      sender_id: m.sender_id || (m.is_self ? 'bot' : '100001'),
      sender_name: m.sender_name || (m.is_self ? '我' : '主人'),
      is_self: Boolean(m.is_self),
      is_owner: m.is_owner ?? !m.is_self,
      text: m.text,
    });
    if (res?.chunkId) ids.push(res.chunkId);
  }
  return [...new Set(ids)];
}

test('M3-1: 无 semanticAux 且无 llmConsolidate 时无感降级返回 skipped', async () => {
  const ctx = makeTempStore();
  try {
    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      semanticAux: null,
      llmConsolidate: null,
    });
    assert.equal(res.ok, true);
    assert.equal(res.skipped, 'no_semantic_aux');
    assert.equal(res.created, 0);
    assert.equal(res.causalEdges, 0);
    assert.equal(res.processedChunks, 0);

    const profRes = await consolidateMemberProfileWithLlm({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      semanticAux: null,
      scope: 'owner_private',
      uin: '100001',
    });
    assert.equal(profRes.ok, true);
    assert.equal(profRes.skipped, 'no_semantic_aux');
  } finally {
    ctx.cleanup();
  }
});

test('M3-2: 正常提炼 + groundSleepFact 自动挂载原话 quote 并标记水位线 done', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const baseTsMs = nowMs - 2 * 3600_000;
    const [chunkId] = seedIdleConversation(ctx, {
      baseTsMs,
      messages: [
        { text: '我最近搬到杭州西湖边工作啦，养了2只布偶猫叫团子和年糕' },
        { is_self: true, text: '哇西湖边空气好好呀！' },
        { text: '每天晚上七点都会下楼跑一圈' },
      ],
    });

    const semanticAux = {
      chatJson: async () => ({
        facts: [
          {
            title: '搬到杭州养2只布偶猫',
            summary: '主人搬到杭州西湖边工作，养了2只布偶猫叫团子和年糕',
            kind: 'fact',
            fact_key: 'owner.residence',
            importance: 0.78,
          },
        ],
      }),
    };

    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      semanticAux,
      scope: 'owner_private',
      nowMs,
    });
    assert.equal(res.ok, true);
    assert.equal(res.processedChunks, 1);
    assert.equal(res.created, 1);
    assert.equal(res.rejectedHallucinations, 0);
    assert.ok(res.batchId);

    const card = ctx.shadowDb.prepare('SELECT * FROM memory_cards WHERE scope = ?').get('owner_private');
    assert.ok(card);
    assert.equal(card.origin, 'sleep_llm');
    assert.equal(card.fact_key, 'owner.residence');
    assert.ok(card.quote.includes('杭州西湖边'), `应挂载原话 quote，实际为: ${card.quote}`);

    const wm = ctx.runtimeDb.prepare('SELECT * FROM processed_chunks WHERE scope = ? AND chunk_id = ?').get('owner_private', chunkId);
    assert.equal(wm.status, 'done');
    assert.equal(wm.attempt_count, 1);

    const batch = ctx.runtimeDb.prepare('SELECT * FROM distill_batches WHERE batch_id = ?').get(res.batchId);
    assert.equal(batch.trigger_source, 'sleep_llm_distill');
    assert.equal(batch.status, 'completed');
  } finally {
    ctx.cleanup();
  }
});

test('M3-3: 编造原文未出现数字的幻觉事实被 groundSleepFact 拦截拒绝入库', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const baseTsMs = nowMs - 2 * 3600_000;
    seedIdleConversation(ctx, {
      baseTsMs,
      messages: [
        { text: '周末刚去附近的公园露营拍了好多云彩照片，特别舒服' },
      ],
    });

    const semanticAux = {
      chatJson: async () => ({
        facts: [
          {
            title: '花899元买露营帐篷',
            summary: '主人周末花了899元买了一顶露营帐篷去公园过夜',
            kind: 'experience',
            importance: 0.7,
          },
        ],
      }),
    };

    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      semanticAux,
      scope: 'owner_private',
      nowMs,
    });
    assert.equal(res.created, 0);
    assert.equal(res.rejectedHallucinations, 1);
    assert.equal(res.batchId, null);

    const cnt = ctx.shadowDb.prepare('SELECT COUNT(*) AS n FROM memory_cards').get().n;
    assert.equal(cnt, 0);
  } finally {
    ctx.cleanup();
  }
});

test('M3-4: 防反馈防火墙过滤 Bot 自身发言，防止 Bot 幻觉写回事实库', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const baseTsMs = nowMs - 2 * 3600_000;
    seedIdleConversation(ctx, {
      baseTsMs,
      messages: [
        { text: '今天天气不错准备去图书馆看书' },
        { is_self: true, text: '我猜你昨天肯定中了500万彩票还买了跑车！' },
        { is_self: true, text: '你是不是喜欢喝冰美式？' },
      ],
    });

    let seenEvents = [];
    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      scope: 'owner_private',
      nowMs,
      llmConsolidate: async ({ events }) => {
        seenEvents = events;
        return {
          facts: [
            {
              title: '中了500万彩票',
              summary: '主人昨天中了500万彩票还买了跑车',
              kind: 'milestone',
              importance: 0.9,
            },
            {
              title: '喜欢喝冰美式',
              summary: '主人平时喜欢喝冰美式咖啡',
              kind: 'fact',
              importance: 0.65,
            },
          ],
        };
      },
    });

    // Bot 臆测陈述应被丢弃，短问句应被打标为禁止提炼
    assert.ok(!seenEvents.some((e) => e.text.includes('500万')));
    const taggedQuestion = seenEvents.find((e) => e.firewallContextOnly);
    assert.ok(taggedQuestion && taggedQuestion.text.includes('[Bot提问参考-严禁作为群友既定事实提炼]'));

    // 即使 LLM 误把 500万 输出，groundSleepFact 也仅校验人类发言，直接拦截
    assert.equal(res.rejectedHallucinations, 1);
    const cards = ctx.shadowDb.prepare('SELECT title FROM memory_cards').all();
    assert.ok(!cards.some((c) => c.title.includes('500万')));
  } finally {
    ctx.cleanup();
  }
});

test('M3-5: 产出 causal_of_title 时写入真 causal (is_causal=1) 边', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const causeCard = writeCardToDiskAndShadow(ctx.rootDir, ctx.shadowDb, {
      scope: 'owner_private',
      tier: 'L1',
      kind: 'decision',
      title: '决定换机械键盘',
      body: '之前笔记本键盘键程太短打字手累，决定下周买一把机械键盘。',
      importance: 0.72,
      event_ts_ms: nowMs - 86_400_000,
    });

    seedIdleConversation(ctx, {
      baseTsMs: nowMs - 2 * 3600_000,
      messages: [
        { text: '新买的红轴机械键盘到货啦，打字手感超顺滑' },
      ],
    });

    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      scope: 'owner_private',
      nowMs,
      semanticAux: {
        chatJson: async () => ({
          facts: [
            {
              title: '红轴机械键盘到货',
              summary: '新买的红轴机械键盘已经到货，打字手感顺滑',
              kind: 'experience',
              importance: 0.68,
              causal_of_title: '决定换机械键盘',
            },
          ],
        }),
      },
    });

    assert.equal(res.created, 1);
    assert.equal(res.causalEdges, 1);

    const edge = ctx.shadowDb.prepare(`
      SELECT * FROM memory_edges WHERE scope = ? AND edge_kind = 'causal' AND is_causal = 1
    `).get('owner_private');
    assert.ok(edge);
    assert.equal(edge.from_id, causeCard.id);
    assert.equal(edge.weight, 0.95);
    assert.equal(edge.reason, 'LLM 因果关联');

    const adjRows = ctx.shadowDb.prepare(`
      SELECT * FROM memory_edges_adj WHERE scope = ? AND edge_kind = 'causal' AND is_causal = 1
    `).all('owner_private');
    assert.equal(adjRows.length, 2);
  } finally {
    ctx.cleanup();
  }
});

test('M3-6: WAL distill_ops 支持 rollbackDistillBatch 正确回滚演化旧卡与新建卡操作', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const oldCard = writeCardToDiskAndShadow(ctx.rootDir, ctx.shadowDb, {
      scope: 'owner_private',
      tier: 'L1',
      kind: 'fact',
      fact_key: 'owner.job',
      title: '在上海做前端开发',
      body: '主人目前在上海一家小团队做前端开发。',
      importance: 0.8,
      event_ts_ms: nowMs - 7 * 86_400_000,
    });
    const oldRawBefore = readTextSafe(oldCard.file_path, '');

    seedIdleConversation(ctx, {
      baseTsMs: nowMs - 2 * 3600_000,
      messages: [
        { text: '我正式转岗去做全栈架构师啦，工作内容变多了' },
      ],
    });

    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      scope: 'owner_private',
      nowMs,
      semanticAux: {
        chatJson: async () => ({
          facts: [
            {
              title: '转岗做全栈架构师',
              summary: '主人正式转岗去做全栈架构师，工作内容变多',
              kind: 'milestone',
              fact_key: 'owner.job',
              importance: 0.88,
            },
          ],
        }),
      },
    });
    assert.equal(res.created, 1);
    assert.ok(res.batchId);

    const oldSuperseded = ctx.shadowDb.prepare('SELECT lifecycle_status FROM memory_cards WHERE id = ?').get(oldCard.id);
    assert.equal(oldSuperseded.lifecycle_status, 'superseded');

    const ops = ctx.runtimeDb.prepare('SELECT op_kind FROM distill_ops WHERE batch_id = ? ORDER BY seq_no ASC').all(res.batchId);
    assert.deepEqual(ops.map((o) => o.op_kind), ['sleep_llm_evolve', 'sleep_llm_create']);

    const rb = rollbackDistillBatch(ctx.rootDir, ctx.shadowDb, ctx.runtimeDb, res.batchId);
    assert.equal(rb.ok, true);
    assert.equal(rb.status, 'rolled_back');
    assert.equal(rb.restoredCount, 2);

    const oldRestored = ctx.shadowDb.prepare('SELECT lifecycle_status, superseded_by FROM memory_cards WHERE id = ?').get(oldCard.id);
    assert.equal(oldRestored.lifecycle_status, 'active');
    assert.equal(oldRestored.superseded_by, null);
    assert.equal(readTextSafe(oldCard.file_path, ''), oldRawBefore);
  } finally {
    ctx.cleanup();
  }
});

test('M3-7: 单块连续失败 3 次自动进入 processed_chunks.status = dead_letter', async () => {
  const ctx = makeTempStore();
  try {
    const nowMs = Date.now();
    const [chunkId] = seedIdleConversation(ctx, {
      baseTsMs: nowMs - 2 * 3600_000,
      messages: [
        { text: '明天打算把家里的书架重新整理一遍' },
      ],
    });
    const failingAux = {
      chatJson: async () => { throw new Error('upstream_timeout_504'); },
    };

    const r1 = await runSleepLlmDistillation({ rootDir: ctx.rootDir, shadowDb: ctx.shadowDb, runtimeDb: ctx.runtimeDb, semanticAux: failingAux, scope: 'owner_private', nowMs });
    assert.equal(r1.dlqCount, 0);
    assert.equal(ctx.runtimeDb.prepare('SELECT status, attempt_count FROM processed_chunks WHERE chunk_id = ?').get(chunkId).status, 'pending');

    const r2 = await runSleepLlmDistillation({ rootDir: ctx.rootDir, shadowDb: ctx.shadowDb, runtimeDb: ctx.runtimeDb, semanticAux: failingAux, scope: 'owner_private', nowMs });
    assert.equal(r2.dlqCount, 0);

    const r3 = await runSleepLlmDistillation({ rootDir: ctx.rootDir, shadowDb: ctx.shadowDb, runtimeDb: ctx.runtimeDb, semanticAux: failingAux, scope: 'owner_private', nowMs });
    assert.equal(r3.dlqCount, 1);

    const wm = ctx.runtimeDb.prepare('SELECT status, attempt_count, last_error FROM processed_chunks WHERE chunk_id = ?').get(chunkId);
    assert.equal(wm.status, 'dead_letter');
    assert.equal(wm.attempt_count, 3);
    assert.match(wm.last_error, /upstream_timeout_504/);

    // 已进入 dead_letter 的切片不会在第 4 次重复调用 LLM
    let called = false;
    const r4 = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      semanticAux: { chatJson: async () => { called = true; return { facts: [] }; } },
      scope: 'owner_private',
      nowMs,
    });
    assert.equal(called, false);
    assert.equal(r4.processedChunks, 0);
  } finally {
    ctx.cleanup();
  }
});

test('M3-8: consolidateMemberProfileWithLlm 基于最近非 Bot 发言原子更新 L3 人物档案', async () => {
  const ctx = makeTempStore();
  try {
    const scope = 'group:qq:90001';
    const uin = '200002';
    writeProfileToDiskAndShadow(ctx.rootDir, ctx.shadowDb, {
      scope,
      uin,
      display_name: '阿木',
      aliases: ['木哥'],
      relation: '常驻群友',
      summary_body: '旧画像',
      tags: ['旧标签'],
      affection_score: 42,
      interaction_cnt: 10,
    });

    const nowMs = Date.now();
    // 仅 2 条非 Bot 发言时应跳过
    seedIdleConversation(ctx, {
      scope,
      baseTsMs: nowMs - 3600_000,
      messages: [
        { sender_id: uin, sender_name: '阿木', is_owner: false, text: '今晚继续写 Rust 命令行小工具' },
        { sender_id: 'bot', sender_name: '我', is_self: true, text: '加油呀' },
        { sender_id: uin, sender_name: '阿木', is_owner: false, text: '顺便研究一下 SQLite 索引调优' },
      ],
    });
    const skipped = await consolidateMemberProfileWithLlm({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      scope,
      uin,
      semanticAux: { chatJson: async () => ({ summary: '不应被调用', tags: [] }) },
    });
    assert.equal(skipped.skipped, 'insufficient_messages');

    // 补充第 3 条非 Bot 发言后成功更新
    seedIdleConversation(ctx, {
      scope,
      baseTsMs: nowMs - 1800_000,
      messages: [
        { sender_id: uin, sender_name: '阿木', is_owner: false, text: '平时最爱喝无糖乌龙茶边喝边调代码' },
      ],
    });
    const updated = await consolidateMemberProfileWithLlm({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      scope,
      uin,
      nowMs,
      semanticAux: {
        chatJson: async () => ({
          summary: '热爱折腾 Rust 工具与 SQLite 性能调优的技术型群友，写代码时喜欢喝无糖乌龙茶，交流直接务实。',
          tags: ['Rust', 'SQLite', '乌龙茶', '技术宅', '务实', '多余标签将被截断'],
        }),
      },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.mode, 'llm');
    assert.equal(updated.profile.tags.length, 5);
    assert.equal(updated.profile.affection_score, 42);
    assert.deepEqual(updated.profile.aliases, ['木哥']);
    assert.ok(fs.existsSync(updated.profile.file_path));

    const row = ctx.shadowDb.prepare('SELECT summary_body, tags_json FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, uin);
    assert.match(row.summary_body, /无糖乌龙茶/);
    assert.equal(JSON.parse(row.tags_json).length, 5);
  } finally {
    ctx.cleanup();
  }
});

test('M3-9: P0-7 回归 — LLM 因果边落盘 Frontmatter causal_of，经 rebuildGraphEdges 与 rebuildShadowIndexFromDisk 仍完好保留', async () => {
  const ctx = makeTempStore();
  try {
    const { rebuildGraphEdges } = await import('../src/memory-v3/graph-ppr.js');
    const { rebuildShadowIndexFromDisk } = await import('../src/memory-v3/store-markdown.js');
    const nowMs = Date.now();
    const baseCard = writeCardToDiskAndShadow(ctx.rootDir, ctx.shadowDb, {
      scope: 'owner_private',
      tier: 'L1',
      kind: 'experience',
      title: '决定换机械键盘',
      body: '之前薄膜键盘手感太软，决定换一把静音红轴机械键盘。',
      importance: 0.72,
    });
    seedIdleConversation(ctx, {
      scope: 'owner_private',
      baseTsMs: nowMs - 3 * 3600_000,
      messages: [
        { sender_id: '100001', sender_name: '主人', is_owner: true, text: '新买的静音红轴机械键盘今天到货啦，敲代码手感超舒服' },
      ],
    });
    const res = await runSleepLlmDistillation({
      rootDir: ctx.rootDir,
      shadowDb: ctx.shadowDb,
      runtimeDb: ctx.runtimeDb,
      scope: 'owner_private',
      nowMs,
      semanticAux: {
        chatJson: async () => ({
          facts: [{
            title: '静音红轴机械键盘到货',
            summary: '新买的静音红轴机械键盘今天到货，主人觉得敲代码手感很舒服。',
            kind: 'experience',
            importance: 4, // 顺便验证 P0-8: 1..5 整数归一化不卡死在 0.95
            causal_of_title: '决定换机械键盘',
          }],
        }),
      },
    });
    assert.equal(res.created, 1);
    assert.equal(res.causalEdges, 1);
    const newRow = ctx.shadowDb.prepare('SELECT id, importance, causal_of_json FROM memory_cards WHERE title = ?').get('静音红轴机械键盘到货');
    assert.ok(newRow.importance < 0.85, `1..5 整数 4 应合理归一化，不应卡死在 0.95 (got ${newRow.importance})`);
    assert.ok(JSON.parse(newRow.causal_of_json).includes(baseCard.id));

    rebuildGraphEdges(ctx.shadowDb, { scope: 'owner_private' });
    const edgeAfterRebuild = ctx.shadowDb.prepare(`SELECT * FROM memory_edges WHERE scope = 'owner_private' AND edge_kind = 'causal' AND is_causal = 1`).all();
    assert.ok(edgeAfterRebuild.length >= 1, 'rebuildGraphEdges 后 LLM 因果边必须保留');

    rebuildShadowIndexFromDisk(ctx.rootDir, ctx.shadowDb, { rebuildEdgesFn: rebuildGraphEdges });
    const edgeAfterDiskRebuild = ctx.shadowDb.prepare(`SELECT * FROM memory_edges WHERE scope = 'owner_private' AND edge_kind = 'causal' AND is_causal = 1`).all();
    assert.ok(edgeAfterDiskRebuild.length >= 1, '从纯文本重建影子索引后 LLM 因果边仍必须保留');
  } finally {
    ctx.cleanup();
  }
});
