import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import { computeV3CardClarity, formatV3CardByClarity } from '../src/memory-v3/clarity-and-warmth.js';
import { executeHostLookup } from '../src/v2-hybrid-speedup.js';

function makeTempEngine(moodValence = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-m1-clarity-'));
  const engine = createMemoryV3Engine({
    dataDir: dir,
    getOwnerQq: () => '100001',
    getMoodState: () => ({ valence: moodValence }),
  });
  return {
    dir,
    engine,
    cleanup() {
      try { engine.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

test('M1-1: 四档清晰度分级 vivid / clear / fuzzy / trace 及 pinned/first_era 保底', () => {
  const now = Date.now();
  const l0 = computeV3CardClarity({ tier: 'L0', importance: 0.5 }, { fadeA: 0.1, nowMs: now });
  assert.equal(l0.level, 'vivid');
  assert.equal(l0.score, 1.0);

  const fresh = computeV3CardClarity({ tier: 'L1', importance: 0.72, reinforce_count: 0 }, { fadeA: 0.98, nowMs: now });
  assert.equal(fresh.level, 'vivid');

  const clear = computeV3CardClarity({ tier: 'L1', importance: 0.55, reinforce_count: 0 }, { fadeA: 0.72, nowMs: now });
  assert.equal(clear.level, 'clear');

  const fuzzy = computeV3CardClarity({ tier: 'L2', importance: 0.45, reinforce_count: 0, lifecycle_status: 'dormant', last_referenced_ms: now - 15 * 86_400_000 }, { fadeA: 0.42, nowMs: now });
  assert.equal(fuzzy.level, 'fuzzy');
  const fuzzyLine = formatV3CardByClarity({
    tier: 'L2',
    title: '海边日落约定',
    body: '去年夏天一起说好秋天去青岛看海边日落，还要拍很多海鸥和灯塔的照片留作纪念。',
    event_date: '2025-07-10',
  }, fuzzy);
  assert.match(fuzzyLine, /模糊/);
  assert.match(fuzzyLine, /<lookup type="memory"/);

  const trace = computeV3CardClarity({ tier: 'L2', importance: 0.35, reinforce_count: 0, lifecycle_status: 'retired', pinned: 1 }, { fadeA: 0.05, nowMs: now });
  assert.equal(trace.level, 'trace');
  assert.equal(trace.pinned, true);
  assert.ok(trace.score >= 0.25);
  const traceLine = formatV3CardByClarity({
    tier: 'L2',
    title: '第一次喝手冲咖啡',
    body: '一整段长长的正文详情在 trace 档位下应该隐藏',
    pinned: 1,
    event_date: '2025-03-02',
  }, trace);
  assert.match(traceLine, /📌模糊印象/);
  assert.ok(!traceLine.includes('正文详情在 trace 档位下应该隐藏'));

  const firstEra = computeV3CardClarity({ tier: 'L2', importance: 0.3, reinforce_count: 0, lifecycle_status: 'dormant', first_era: 1 }, { fadeA: 0.08, nowMs: now });
  assert.ok(firstEra.score >= 0.34);
  assert.equal(firstEra.level, 'fuzzy');
});

test('M1-2: <lookup/> 主动回想触发 touchRecalledFacts 升温唤醒，删影子库重建后不丢 pinned/first_era/quote/热度', () => {
  const ctx = makeTempEngine();
  try {
    const oldTs = Date.now() - 25 * 86_400_000;
    const card = ctx.engine.addFact({
      scope: 'owner_private',
      tier: 'L2',
      kind: 'experience',
      title: '凌晨一起煮泡面',
      body: '上次熬夜排完 bug 之后凌晨三点一起煮了两袋火鸡面加荷包蛋，差点被辣哭。',
      importance: 0.62,
      pinned: true,
      first_era: true,
      quote: '大半夜煮火鸡面加蛋太香了吧',
    });
    ctx.engine.shadowDb.prepare(`
      UPDATE memory_cards SET lifecycle_status = 'dormant', last_referenced_ms = ?, reinforce_count = 0 WHERE id = ?
    `).run(oldTs, card.id);

    const look = executeHostLookup({
      lookupEnv: { lookupType: 'memory', query: '凌晨煮泡面' },
      key: 'qq:private:100001',
      sqliteMemory: ctx.engine,
    });
    assert.ok(look.hitCount >= 1);

    const after = ctx.engine.shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(card.id);
    assert.equal(after.reinforce_count, 1);
    assert.equal(after.lifecycle_status, 'active');
    assert.equal(after.pinned, 1);
    assert.equal(after.first_era, 1);
    assert.equal(after.quote, '大半夜煮火鸡面加蛋太香了吧');

    // 从 Markdown 彻底重建影子索引，校验全部 M1 字段 100% 无损恢复
    const rb = ctx.engine.rebuildShadowIndex();
    assert.ok(rb.cards >= 1);
    const rebuilt = ctx.engine.shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(card.id);
    assert.equal(rebuilt.reinforce_count, 1);
    assert.equal(rebuilt.pinned, 1);
    assert.equal(rebuilt.first_era, 1);
    assert.equal(rebuilt.quote, '大半夜煮火鸡面加蛋太香了吧');
    assert.equal(rebuilt.lifecycle_status, 'active');
  } finally {
    ctx.cleanup();
  }
});

test('M1-3: pinned 与 first_era 卡片在 Auto-Dream 极端闲置下绝不沉降/软退役', () => {
  const ctx = makeTempEngine();
  try {
    const pinnedCard = ctx.engine.addFact({
      scope: 'owner_private',
      tier: 'L1',
      kind: 'narrative',
      title: '被钉住的重要日子',
      body: '这条记录虽然重要度不高但被钉住了，无论多久都不能退役。',
      importance: 0.45,
      pinned: true,
    });
    const normalCard = ctx.engine.addFact({
      scope: 'owner_private',
      tier: 'L2',
      kind: 'narrative',
      title: '普通陈旧流水',
      body: '这条记录既没钉住也没强化过，闲置九十天后应该被软退役。',
      importance: 0.40,
    });
    const ancient = Date.now() - 90 * 86_400_000;
    ctx.engine.shadowDb.prepare(`UPDATE memory_cards SET last_referenced_ms = ?, event_ts_ms = ?, created_at_ms = ? WHERE id = ?`).run(ancient, ancient, ancient, pinnedCard.id);
    ctx.engine.shadowDb.prepare(`UPDATE memory_cards SET lifecycle_status = 'dormant', last_referenced_ms = ?, event_ts_ms = ?, created_at_ms = ? WHERE id = ?`).run(ancient, ancient, ancient, normalCard.id);

    ctx.engine.runDistillation({ triggerSource: 'test_m1' });

    const pRow = ctx.engine.shadowDb.prepare('SELECT tier, lifecycle_status FROM memory_cards WHERE id = ?').get(pinnedCard.id);
    assert.equal(pRow.tier, 'L1');
    assert.equal(pRow.lifecycle_status, 'active');

    const nRow = ctx.engine.shadowDb.prepare('SELECT lifecycle_status FROM memory_cards WHERE id = ?').get(normalCard.id);
    assert.equal(nRow.lifecycle_status, 'retired');

    // 测试 pinFact 快捷切换并自动恢复 retired 卡
    const pinRes = ctx.engine.pinFact(normalCard.id, true);
    assert.equal(pinRes.ok, true);
    assert.equal(pinRes.pinned, true);
    assert.equal(pinRes.card.lifecycle_status, 'active');
  } finally {
    ctx.cleanup();
  }
});

test('M1-4: 短句代词共指扩写召回、约定口头自动核销与纪念日 0-Token 自动捕获', () => {
  const ctx = makeTempEngine();
  try {
    ctx.engine.addFact({
      scope: 'owner_private',
      tier: 'L1',
      kind: 'fact',
      title: '橘猫年糕胃口不好',
      body: '家里的橘猫年糕最近拉肚子胃口不太好，医生说要喝温水少吃油腻。',
      importance: 0.78,
    });

    const corefRes = ctx.engine.recall('owner_private', '它现在好点没？', {
      recentContext: ['刚刚给橘猫年糕喂了益生菌'],
      bypassCooldown: true,
    });
    assert.ok(corefRes.cards.some((c) => c.title.includes('橘猫年糕')), '短句代词应借助上文扩写命中橘猫年糕');

    // 约定自动核销
    const pm = ctx.engine.addPromise({ scope: 'owner_private', promisor: 'owner', subject: '晚上交毕业论文初稿' });
    assert.equal(pm.ok, true);
    ctx.engine.recordEvent({
      key: 'qq:private:100001',
      userId: '100001',
      sender: '主人',
      text: '论文初稿已经搞定了，终于松口气',
    });
    const pmAfter = ctx.engine.shadowDb.prepare('SELECT status FROM promises WHERE promise_id = ?').get(pm.id);
    assert.equal(pmAfter.status, 'fulfilled');

    // 纪念日自动捕获
    ctx.engine.recordEvent({
      key: 'qq:private:100001',
      userId: '100001',
      sender: '主人',
      text: '我的生日是农历三月初八，别忘了呀',
    });
    const days = ctx.engine.listSpecialDays({ scope: 'owner_private' });
    assert.ok(days.some((d) => d.calendar_type === 'lunar' && d.month === 3 && d.day === 8), '应自动捕获农历生日');
  } finally {
    ctx.cleanup();
  }
});
