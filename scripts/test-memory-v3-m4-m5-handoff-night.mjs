import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import {
  buildSubjectivePreWashPrompt,
  formatSubjectiveHandoffCard,
  parseHandoffPayload,
  queryTopAnchorTitles,
  serializeHandoffPayload,
} from '../src/memory-v3/handoff-card.js';
import { createNightReflectionRunner } from '../src/autonomy/night-reflection.js';
import { openAutonomyDb, createAutonomyRepository } from '../src/autonomy/autonomy-db.js';
import { toBeijingDateParts } from '../src/memory-v3/fs-safe.js';

function makeTempSetup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-m4-m5-'));
  const engine = createMemoryV3Engine({
    dataDir: dir,
    getOwnerQq: () => '100001',
    getRoleName: () => '双子星猫',
  });
  const autonomyDb = openAutonomyDb({ runtimeDb: engine.runtimeDb, stateDir: dir });
  const repo = createAutonomyRepository(autonomyDb.db, 'owner');
  return {
    dir,
    engine,
    repo,
    cleanup() {
      try { engine.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

test('M4-1: 主观情绪交接卡 Prompt / 序列化 / JSON 与旧纯文本双兼容', () => {
  const privPrompt = buildSubjectivePreWashPrompt('private:100001', ['主人: 别气了', '猫猫: 哼才没气'], { isOwnerPrivate: true });
  assert.match(privPrompt.systemPrompt, /atmosphere/);
  assert.match(privPrompt.systemPrompt, /unspoken/);
  assert.match(privPrompt.systemPrompt, /stance/);

  const grpPrompt = buildSubjectivePreWashPrompt('group:99999', ['群友A: 开黑吗'], { isOwnerPrivate: false });
  assert.ok(!grpPrompt.systemPrompt.includes('atmosphere'));

  const serialized = serializeHandoffPayload({
    summary: '刚聊完晚饭打算吃牛肉面',
    atmosphere: '刚哄好还带点余娇',
    unspoken: '其实想让他多陪十分钟',
    stance: '嘴硬心软地应下来',
  });
  const parsed = parseHandoffPayload(serialized);
  assert.equal(parsed.isStructured, true);
  assert.equal(parsed.atmosphere, '刚哄好还带点余娇');
  assert.equal(parsed.unspoken, '其实想让他多陪十分钟');

  const legacyPlain = serializeHandoffPayload({ summary: '只是旧版纯文本摘要' });
  assert.equal(legacyPlain, '只是旧版纯文本摘要');
  const parsedLegacy = parseHandoffPayload('旧版纯文本：聊了项目进度');
  assert.equal(parsedLegacy.isStructured, false);
  assert.equal(parsedLegacy.summary, '旧版纯文本：聊了项目进度');

  const cardPriv = formatSubjectiveHandoffCard(serialized, {
    topAnchorTitles: ['初遇约定', '一起煮泡面'],
    rotatedReason: 'max_turns',
    isOwnerPrivate: true,
  });
  assert.match(cardPriv, /无感换窗/);
  assert.match(cardPriv, /情绪余温：刚哄好还带点余娇/);
  assert.match(cardPriv, /常驻记忆锚点：初遇约定 \/ 一起煮泡面/);

  const cardGrp = formatSubjectiveHandoffCard(serialized, {
    topAnchorTitles: ['群梗A'],
    rotatedReason: 'max_turns',
    isOwnerPrivate: false,
  });
  assert.ok(!cardGrp.includes('情绪余温'));
  assert.ok(!cardGrp.includes('无感换窗'));
});

test('M4-2: queryTopAnchorTitles 优先 pinned、过滤群聊私密并严守 120 tok 预算', () => {
  const ctx = makeTempSetup();
  try {
    ctx.engine.addFact({ scope: 'owner_private', title: '普通卡片', body: '普通内容', importance: 0.9, pinned: false });
    ctx.engine.addFact({ scope: 'owner_private', title: '钉住标题A', body: '钉住内容', importance: 0.5, pinned: true });
    ctx.engine.addFact({ scope: 'group:qq:88888', title: '公开群记忆', body: '群里大家聊打游戏', importance: 0.8, visibility: 'scope_only' });
    ctx.engine.addFact({ scope: 'group:qq:88888', title: '银行卡密码123456', body: '隐私内容严禁入锚点', importance: 0.95, visibility: 'private' });

    const privAnchors = ctx.engine.queryTopAnchorTitles('owner_private', { limit: 5, maxTokens: 120 });
    assert.equal(privAnchors[0], '钉住标题A');

    const grpAnchors = ctx.engine.queryTopAnchorTitles('group:qq:88888', { limit: 5, maxTokens: 120 });
    assert.ok(grpAnchors.includes('公开群记忆'));
    assert.ok(!grpAnchors.some((t) => t.includes('银行卡密码')));

    // 验证旧表无 pinned 列 fallback
    const memDb = new DatabaseSync(':memory:');
    memDb.exec(`CREATE TABLE memory_cards (id TEXT, scope TEXT, title TEXT, lifecycle_status TEXT, privacy_sensitive INTEGER, visibility TEXT, reinforce_count INTEGER, importance REAL, last_referenced_ms INTEGER)`);
    memDb.prepare(`INSERT INTO memory_cards VALUES ('1','owner_private','老表记忆一','active',0,'private',2,0.8,1000)`).run();
    const fallbackRes = queryTopAnchorTitles(memDb, 'owner_private', { limit: 3, maxTokens: 120 });
    assert.deepEqual(fallbackRes, ['老表记忆一']);
    memDb.close();
  } finally {
    ctx.cleanup();
  }
});

test('M5-1: 夜思草稿纸单向透明黑盒、2阶段含翻忆(<=3步)、写记忆+次日念头、每日限1次与无辅助模型降级', async () => {
  const ctx = makeTempSetup();
  try {
    const nowBj = Date.parse('2026-12-26T03:30:00+08:00');
    const bjDate = toBeijingDateParts(nowBj).dateStr;

    // 1. 无 semanticAux 静默跳过
    const noAuxRunner = createNightReflectionRunner({
      getSqliteMemory: () => ctx.engine,
      repo: ctx.repo,
      semanticAux: null,
    });
    const skipNoAux = await noAuxRunner.runNightReflection({ force: true, nowMs: nowBj });
    assert.equal(skipNoAux.ok, true);
    assert.equal(skipNoAux.skipped, true);
    assert.equal(skipNoAux.reason, 'no_semantic_aux');

    // 准备一条可翻忆的旧卡片与 6 条当日互动
    ctx.engine.addFact({
      scope: 'owner_private',
      title: '上次答应一起看电影',
      body: '之前说过这周末一起看悬疑片，不准半路跑去打游戏。',
      importance: 0.78,
    });
    for (let i = 0; i < 6; i += 1) {
      ctx.engine.recordEvent({
        key: 'qq:private:100001',
        userId: '100001',
        sender: '主人',
        text: `今晚聊第${i + 1}件事，刚忙完项目准备睡觉了`,
        ts: nowBj - (70 - i) * 60_000,
      });
    }
    // 模拟主人已入睡
    ctx.engine.runtimeDb.prepare(`
      INSERT INTO circadian_state (owner_key, is_owner_sleeping, last_owner_msg_at_ms, updated_at_ms)
      VALUES ('owner', 1, ?, ?)
      ON CONFLICT(owner_key) DO UPDATE SET is_owner_sleeping=1, last_owner_msg_at_ms=excluded.last_owner_msg_at_ms, updated_at_ms=excluded.updated_at_ms
    `).run(nowBj - 60 * 60_000, nowBj);

    const capturedPrompts = [];
    const mockAux = {
      async chatJson({ systemPrompt, userPrompt }) {
        capturedPrompts.push({ systemPrompt, userPrompt });
        if (capturedPrompts.length === 1) {
          return {
            draft_thought: '今晚他说忙完项目有点累，我嘴上没多哄其实有点心疼，想起以前答应看电影的事了。',
            lookup_query: '看电影',
          };
        }
        return {
          keep_diary: true,
          title: '他累了我也想盯着',
          private_thought: '嘴硬归嘴硬，还是想明天问问他电影还看不看，顺便提醒别熬夜。',
          memories_to_save: [
            { title: '12月项目收尾累坏了', summary: '今晚他忙完项目特别累，我嘴上没多说其实挺心疼他的。', pin: true },
          ],
          tomorrow_thought: '明天等他醒了顺口问问周末那部悬疑片还看不看',
        };
      },
    };

    const runner = createNightReflectionRunner({
      getSqliteMemory: () => ctx.engine,
      repo: ctx.repo,
      getCfg: () => ({ semanticAux: { enabled: true }, autonomy: { nightReflection: { enabled: true } } }),
      getRoleName: () => '双子星猫',
      semanticAux: mockAux,
    });

    const res = await runner.runNightReflection({ force: false, dryRun: false, nowMs: nowBj });
    assert.equal(res.ok, true);
    assert.equal(res.stepsUsed, 3);
    assert.equal(res.keepDiary, true);
    assert.equal(res.savedMemories.length, 1);
    assert.ok(res.enqueuedThoughtId);

    // 核心决策 1：发给 AI 的两阶段 Prompt 均声明主人看不到
    assert.equal(capturedPrompts.length, 2);
    for (const p of capturedPrompts) {
      assert.match(p.systemPrompt, /主人看不到/);
    }
    // 验证 Stage 2 确实拿到了 Stage 1 翻出的旧记忆
    assert.match(capturedPrompts[1].userPrompt, /悬疑片/);

    // 核心决策 1：管理端 API 直接向主人返回完整原文
    const status = runner.getStatus();
    assert.equal(status.lastRunDate, bjDate);
    assert.equal(status.entries.length, 1);
    assert.equal(status.entries[0].title, '他累了我也想盯着');
    assert.match(status.entries[0].content, /嘴硬归嘴硬/);
    assert.ok(fs.existsSync(res.diaryPath));

    // 验证写入的第一人称记忆已入 V3 且 pinned=1
    const savedRow = ctx.engine.shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(res.savedMemories[0].id);
    assert.equal(savedRow.pinned, 1);
    assert.equal(savedRow.origin, 'bot_self');

    // 验证明日念头仅存入 thought_outbox (state='thought')，绝不半夜发送
    const outbox = ctx.repo.listOutbox({ includeDone: false, limit: 10, nowMs: nowBj });
    const nrThought = outbox.find((x) => x.source_key === `night_reflection:${bjDate}`);
    assert.ok(nrThought);
    assert.equal(nrThought.category, 'night_reflection');
    assert.equal(nrThought.state, 'thought');

    // 验证同日第二次调用被拦截
    const second = await runner.runNightReflection({ force: false, dryRun: false, nowMs: nowBj + 5 * 60_000 });
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'already_ran_today');

    // P0-4 回归：删库从磁盘重建索引后，diary/night-thought/*.md 绝不混入公开 diary_entries
    ctx.engine.rebuildShadowIndex();
    const leakedDiaries = ctx.engine.listDiaries(20);
    assert.ok(!leakedDiaries.some((d) => String(d.content || '').includes('嘴硬归嘴硬')), '黑盒夜思绝不能被 rebuildShadowIndex 扫入普通 diary_entries');

    // P1-1 回归：凌晨 00:15 新一天触发夜思（今日 timeline 为空），应自动回退读取昨日脉络/近24h原话
    const nextDay0015 = Date.parse('2026-12-27T00:15:00+08:00');
    const capturedNext = [];
    const runner2 = createNightReflectionRunner({
      getSqliteMemory: () => ctx.engine,
      repo: ctx.repo,
      getCfg: () => ({ semanticAux: { enabled: true }, autonomy: { nightReflection: { enabled: true } } }),
      getRoleName: () => '双子星猫',
      semanticAux: {
        async chatJson({ userPrompt }) {
          capturedNext.push(userPrompt);
          if (capturedNext.length === 1) return { draft_thought: '凌晨回顾昨夜对话', lookup_query: '' };
          return { keep_diary: true, title: '跨零点回顾', private_thought: '回顾了昨天聊的项目。', memories_to_save: [], tomorrow_thought: '' };
        },
      },
    });
    const resNext = await runner2.runNightReflection({ force: true, dryRun: true, nowMs: nextDay0015 });
    assert.equal(resNext.ok, true);
    assert.match(capturedNext[0], /刚忙完项目准备睡觉了/, '跨零点触发夜思应自动回退读取昨日对话脉络/近24h原话');
  } finally {
    ctx.cleanup();
  }
});
