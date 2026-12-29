import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import { addTombstone } from '../src/memory-v3/dream-and-distill.js';
import { writeCardToDiskAndShadow } from '../src/memory-v3/store-markdown.js';
import { extractStreamableFastReplyPrefix, parseV2FastEnvelope } from '../src/v2-hybrid-speedup.js';
import {
  collectSessionRetractions,
  renderRetractionNotice,
  extractRememberTags,
  stripRememberTags,
  pickBestQuoteFromRecent,
  commitBotSelfMemory,
} from '../src/memory-v3/retraction-and-self-write.js';

function makeTempEngine() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-m2-agency-retract-'));
  const engine = createMemoryV3Engine({
    dataDir: dir,
    getOwnerQq: () => '100001',
  });
  const rootDir = path.join(dir, 'memory-store');
  return {
    dir,
    rootDir,
    engine,
    cleanup() {
      try { engine.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

test('M2-1: extractRememberTags 提取多条、保护代码块与反引号，stripRememberTags 兜底剥离未闭合标签', () => {
  const sample = [
    '今晚真开心。',
    '```xml',
    '<remember title="代码里的假记忆" pin="true">不能被提取也不能被删掉</remember>',
    '```',
    '平时可以这样写：`<remember kind="fact">行内示例</remember>`。',
    '<remember title="雨夜去江边" pin="true" kind="milestone">一起撑伞走过跨江大桥，顺便看了 `index.html` 的灯牌。</remember>',
    '<REMEMBER title="咖啡偏好" kind="fact">以后只点热美式不加糖</REMEMBER>',
    '<remember title="决定早睡" kind="decision">十二点前放下手机</remember>',
    '<remember title="超限第四条" kind="invalid_kind">会被剥离但不会超过 maxItems</remember>',
  ].join('\n');

  const { cleanedText, items } = extractRememberTags(sample, { maxItems: 3 });
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    title: '雨夜去江边',
    summary: '一起撑伞走过跨江大桥，顺便看了 `index.html` 的灯牌。',
    pin: true,
    kind: 'milestone',
  });
  assert.deepEqual(items[1], {
    title: '咖啡偏好',
    summary: '以后只点热美式不加糖',
    pin: false,
    kind: 'fact',
  });
  assert.deepEqual(items[2], {
    title: '决定早睡',
    summary: '十二点前放下手机',
    pin: false,
    kind: 'decision',
  });

  // 代码块和行内反引号完整保留，真实标签全部剥离
  assert.ok(cleanedText.includes('<remember title="代码里的假记忆" pin="true">不能被提取也不能被删掉</remember>'));
  assert.ok(cleanedText.includes('`<remember kind="fact">行内示例</remember>`'));
  assert.ok(!cleanedText.includes('雨夜去江边'));
  assert.ok(!cleanedText.includes('超限第四条'));
  assert.ok(!/\n{3,}/.test(cleanedText));

  // 非法 kind 回退 experience，布尔 pin 属性可用
  const boolRes = extractRememberTags('<remember pin kind="unknown">布尔置顶测试</remember>');
  assert.equal(boolRes.items.length, 1);
  assert.equal(boolRes.items[0].pin, true);
  assert.equal(boolRes.items[0].kind, 'experience');

  // stripRememberTags 剥离完整、自闭合、孤立闭合与未闭合残片，仍保护代码
  const dirty = [
    '前半句好好的',
    '`<remember>保留行内</remember>`',
    '<remember title="自闭合"/>',
    '</remember>',
    '<remember title="没闭合">截断了一半的内容不该泄露',
  ].join('\n');
  const stripped = stripRememberTags(dirty);
  assert.equal(stripped, '前半句好好的\n`<remember>保留行内</remember>`');

  // 空/无效输入安全返回
  assert.deepEqual(extractRememberTags(null), { cleanedText: '', items: [] });
  assert.deepEqual(extractRememberTags(''), { cleanedText: '', items: [] });
  assert.equal(stripRememberTags(undefined), '');
});

test('M2-2: commitBotSelfMemory 主人私聊写入 V3（含自动挂载真实原话 quote、pinned=1、privacy_flag）', () => {
  const ctx = makeTempEngine();
  try {
    const recentMessages = [
      { sender: '主人', isSelf: false, text: '明天早晨记得叫我起床吃早饭' },
      { sender: '我', isSelf: true, text: '好呀，我明天一定喊你' },
      { sender: '主人', isSelf: false, text: '周末想带你去城南那家手工陶艺店捏一只橘猫杯子' },
      { sender: '主人', isSelf: false, text: '[图片]' },
      { sender: '主人', isSelf: false, text: '[表情]' },
    ];

    const res = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '城南陶艺店约定',
      summary: '周末一起去城南手工陶艺店捏一只橘猫杯子留念。',
      pin: true,
      kind: 'milestone',
      recentMessages,
      nowMs: Date.UTC(2026, 11, 25, 10, 0, 0),
    });

    assert.equal(res.ok, true);
    assert.ok(res.id);
    assert.equal(res.dailyCount, 1);
    assert.equal(res.quote, '周末想带你去城南那家手工陶艺店捏一只橘猫杯子');

    const row = ctx.engine.shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(res.id);
    assert.ok(row);
    assert.equal(row.scope, 'owner_private');
    assert.equal(row.tier, 'L1');
    assert.equal(row.kind, 'milestone');
    assert.equal(row.pinned, 1);
    assert.equal(row.origin, 'bot_self');
    assert.equal(row.visibility, 'private');
    assert.equal(row.quote, res.quote);
    assert.equal(row.importance, 0.88);
    assert.ok(fs.existsSync(row.file_path));

    // 无 bigram 重叠时优先选最近 1 条非 Bot 对方实质原话（忽略 [图片]/[表情]）
    const fallbackQuote = pickBestQuoteFromRecent(
      [
        { isSelf: false, text: '刚刚在地铁上看完了那本小说' },
        { isSelf: true, text: '看完啦，结局怎么样？' },
        { isSelf: false, text: '[图片]' },
      ],
      '毫无重合的抽象主题',
    );
    assert.equal(fallbackQuote, '刚刚在地铁上看完了那本小说');

    // 摘要过短返回 400
    const shortRes = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      summary: '太短',
    });
    assert.equal(shortRes.ok, false);
    assert.equal(shortRes.status, 400);
    assert.equal(shortRes.code, 'EMPTY_SUMMARY');

    // 敏感信息自动标记 privacy_sensitive，私聊仍维持 visibility=private
    const privRes = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '记下门口快递码',
      summary: '别把小区3栋单元502室这个住址告诉任何人。',
      nowMs: Date.UTC(2026, 11, 25, 10, 5, 0),
    });
    assert.equal(privRes.ok, true);
    const privRow = ctx.engine.shadowDb.prepare('SELECT visibility, privacy_sensitive FROM memory_cards WHERE id = ?').get(privRes.id);
    assert.equal(privRow.visibility, 'private');
    assert.equal(privRow.privacy_sensitive, 1);
  } finally {
    ctx.cleanup();
  }
});

test('M2-3: commitBotSelfMemory 群聊硬拒 403、墓碑拦截 403、每日限流 429', () => {
  const ctx = makeTempEngine();
  try {
    // 1. 群聊硬拒
    const groupRes1 = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'group:qq:987654321',
      isOwnerPrivate: false,
      title: '群里乱写',
      summary: '群聊绝不允许触发第一人称主动写入。',
    });
    assert.equal(groupRes1.ok, false);
    assert.equal(groupRes1.status, 403);
    assert.equal(groupRes1.code, 'FORBIDDEN_IN_GROUP');

    const groupRes2 = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: false,
      summary: '即使 scope 传了私聊，isOwnerPrivate=false 也必须拒掉。',
    });
    assert.equal(groupRes2.ok, false);
    assert.equal(groupRes2.status, 403);
    assert.equal(groupRes2.code, 'FORBIDDEN_IN_GROUP');

    // 2. 墓碑拦截
    addTombstone(ctx.engine.runtimeDb, {
      scope: 'owner_private',
      text: '讨厌香菜 以后再也不要提香菜火锅',
      reason: 'user_deleted',
    });
    const tombRes = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '讨厌香菜',
      summary: '以后再也不要提香菜火锅',
    });
    assert.equal(tombRes.ok, false);
    assert.equal(tombRes.status, 403);
    assert.equal(tombRes.code, 'TOMBSTONED');

    // 3. 每日限流 429
    const fixedNow = Date.UTC(2026, 11, 25, 16, 30, 0); // 北京时间 2026-12-26 00:30
    const r1 = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '每日限流测试一',
      summary: '这是今天写入的第一条第一人称记忆。',
      maxDaily: 2,
      nowMs: fixedNow,
    });
    const r2 = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '每日限流测试二',
      summary: '这是今天写入的第二条第一人称记忆。',
      maxDaily: 2,
      nowMs: fixedNow + 1000,
    });
    const r3 = commitBotSelfMemory({
      rootDir: ctx.rootDir,
      shadowDb: ctx.engine.shadowDb,
      runtimeDb: ctx.engine.runtimeDb,
      scope: 'owner_private',
      isOwnerPrivate: true,
      title: '每日限流测试三',
      summary: '第三条应该被北京时间每日上限拦下来。',
      maxDaily: 2,
      nowMs: fixedNow + 2000,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.dailyCount, 1);
    assert.equal(r2.ok, true);
    assert.equal(r2.dailyCount, 2);
    assert.equal(r3.ok, false);
    assert.equal(r3.status, 429);
    assert.equal(r3.code, 'DAILY_LIMIT_REACHED');
  } finally {
    ctx.cleanup();
  }
});

test('M2-4: collectSessionRetractions 检出 modified / deleted / archived / superseded 且一次性不重复刷屏', () => {
  const ctx = makeTempEngine();
  try {
    const baseNow = Date.UTC(2026, 11, 25, 12, 0, 0);
    const sessionId = 'qq:private:100001';
    const scope = 'owner_private';

    const cUnchanged = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope, tier: 'L1', kind: 'fact', title: '未变动卡片', body: '内容一直保持原样。',
    });
    const cModified = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope, tier: 'L1', kind: 'fact', title: '会被修改的卡片', body: '旧版本：喜欢喝拿铁。',
    });
    const cDeleted = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope, tier: 'L1', kind: 'fact', title: '会被删除的卡片', body: '这条卡片等下会被物理删除。',
    });
    const cArchived = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope, tier: 'L1', kind: 'fact', title: '会被归档的卡片', body: '这条卡片等下会被归档。',
    });
    const cSuperseded = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope, tier: 'L1', kind: 'fact', title: '会被替代的卡片', body: '旧住址已经失效。',
    });
    const cOtherScope = writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      scope: 'group:qq:555555', tier: 'L1', kind: 'fact', title: '跨作用域群聊卡片', body: '不应泄露到私聊撤回提示里。',
    });

    const insCd = ctx.engine.runtimeDb.prepare(`
      INSERT INTO injection_cooldowns (session_id, entity_type, entity_id, last_injected_ms, inject_count, cooldown_until_ms, injected_hash, injected_title)
      VALUES (?, 'card', ?, ?, 1, ?, ?, ?)
    `);
    for (const c of [cUnchanged, cModified, cDeleted, cArchived, cSuperseded, cOtherScope]) {
      insCd.run(sessionId, c.id, baseNow, baseNow + 1200_000, c.frontmatter_hash, c.title);
    }

    // 模拟 5 种变更（另加跨作用域群卡也修改，确认被 scope 隔离跳过）
    writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      ...cModified, title: '改过标题的卡片', body: '新版本：改喝手冲耶加雪菲。',
    });
    ctx.engine.shadowDb.prepare('DELETE FROM memory_cards WHERE id = ?').run(cDeleted.id);
    writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      ...cArchived, lifecycle_status: 'archived',
    });
    writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      ...cSuperseded, lifecycle_status: 'superseded',
    });
    writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      ...cOtherScope, title: '群卡已修改', body: '跨作用域绝不提示。',
    });

    const items1 = collectSessionRetractions(ctx.engine.shadowDb, ctx.engine.runtimeDb, {
      sessionId,
      scope,
      nowMs: baseNow + 5000,
    });
    const byId = new Map(items1.map((it) => [it.id, it]));
    assert.equal(items1.length, 4);
    assert.equal(byId.get(cModified.id)?.reason, 'modified');
    assert.equal(byId.get(cDeleted.id)?.reason, 'deleted');
    assert.equal(byId.get(cArchived.id)?.reason, 'archived');
    assert.equal(byId.get(cSuperseded.id)?.reason, 'superseded');
    assert.equal(byId.has(cUnchanged.id), false);
    assert.equal(byId.has(cOtherScope.id), false);

    const notice = renderRetractionNotice(items1);
    assert.ok(notice.startsWith('<memory-retraction>'));
    assert.ok(notice.endsWith('</memory-retraction>'));
    assert.match(notice, /「改过标题的卡片」（已修改）/);
    assert.match(notice, /「会被删除的卡片」（已删除）/);
    assert.match(notice, /「会被归档的卡片」（已归档）/);
    assert.match(notice, /「会被替代的卡片」（已被新信息替代）/);
    assert.equal(renderRetractionNotice([]), '');

    // 二次调用不重复刷屏
    const items2 = collectSessionRetractions(ctx.engine.shadowDb, ctx.engine.runtimeDb, {
      sessionId,
      scope,
      nowMs: baseNow + 10_000,
    });
    assert.deepEqual(items2, []);

    // 若卡片再次产生新版本（新 frontmatter_hash），允许再提示一次
    writeCardToDiskAndShadow(ctx.rootDir, ctx.engine.shadowDb, {
      ...cModified, title: '二次修改后的卡片', body: '最新：只喝冰美式。',
    });
    const items3 = collectSessionRetractions(ctx.engine.shadowDb, ctx.engine.runtimeDb, {
      sessionId,
      scope,
      nowMs: baseNow + 15_000,
    });
    assert.equal(items3.length, 1);
    assert.equal(items3[0].id, cModified.id);
    assert.equal(items3[0].reason, 'modified');
  } finally {
    ctx.cleanup();
  }
});

test('M2-5: parseV2FastEnvelope 提取剥离 <remember>、流式拦截 <remember> 及 buildPromptInjection 端到端撤回', () => {
  const env = parseV2FastEnvelope('<cat-reply seq="12">记下来啦<remember title="一起喝热可可" pin="1" kind="milestone">今天他请我喝了加棉花糖的热可可，好开心。</remember></cat-reply>');
  assert.ok(env);
  assert.equal(env.kind, 'reply');
  assert.equal(env.messages.length, 1);
  assert.equal(env.messages[0], '记下来啦');
  assert.ok(!env.messages[0].includes('<remember'));
  assert.equal(env.rememberNotes.length, 1);
  assert.equal(env.rememberNotes[0].title, '一起喝热可可');
  assert.equal(env.rememberNotes[0].pin, true);
  assert.equal(env.rememberNotes[0].kind, 'milestone');

  const partial = extractStreamableFastReplyPrefix('<cat-reply seq="12">好的呀<remember title="偷偷记">不想', { allowSentenceSplit: true });
  assert.equal(partial.matched, false);

  const ctx = makeTempEngine();
  try {
    const card = ctx.engine.addFact({ scope: 'owner_private', title: '爱吃甜食', body: '主人以前说很爱吃草莓蛋糕。', importance: 0.78 });
    const inj1 = ctx.engine.buildPromptInjection({ scope: 'owner_private', sessionId: 'qq:private:100001', query: '草莓蛋糕' });
    assert.ok(inj1.includes('草莓蛋糕'));
    assert.ok(!inj1.includes('<memory-retraction>'));

    ctx.engine.updateFact(card.id, { title: '不爱太甜的蛋糕', body: '主人最近改口不喜欢太甜的奶油。' });
    const inj2 = ctx.engine.buildPromptInjection({ scope: 'owner_private', sessionId: 'qq:private:100001', query: '晚饭吃啥' });
    assert.match(inj2, /<memory-retraction>/);
    assert.match(inj2, /不爱太甜的蛋糕/);

    const inj3 = ctx.engine.buildPromptInjection({ scope: 'owner_private', sessionId: 'qq:private:100001', query: '晚饭吃啥' });
    assert.ok(!inj3.includes('<memory-retraction>'));

    // P0-3 回归：touchRecalledFacts 与 pinFact 不改语义正文，绝不误触发 <memory-retraction>
    const card2 = ctx.engine.addFact({ scope: 'owner_private', title: '喜欢蓝山咖啡', body: '主人周末早上喜欢手冲蓝山咖啡。', importance: 0.78 });
    const injA = ctx.engine.buildPromptInjection({ scope: 'owner_private', sessionId: 'qq:private:100001', query: '蓝山咖啡' });
    assert.ok(injA.includes('蓝山咖啡'));
    ctx.engine.touchRecalledFacts([card2.id]);
    ctx.engine.pinFact(card2.id, true);
    const injB = ctx.engine.buildPromptInjection({ scope: 'owner_private', sessionId: 'qq:private:100001', query: '天气真好' });
    assert.ok(!injB.includes('<memory-retraction>'), '回想升温或钉住不应误触发记忆作废撤回');
  } finally {
    ctx.cleanup();
  }
});
