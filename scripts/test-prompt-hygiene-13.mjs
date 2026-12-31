/**
 * 提示词与记忆全链路体检 13 项修复专项测试 (scripts/test-prompt-hygiene-13.mjs)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { isModelPolicyRefusalText } from '../src/sensitive.js';
import { extractPromisesFromText, extractSelfFactsFromReply } from '../src/cat-memory-v20.js';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import { createAfterYouLife } from '../src/after-you-life.js';
import { buildPrivateCrossGroupMemory } from '../src/bm25-search.js';
import { buildFollowUpEnvelope } from '../src/client-ls-runner.js';
import { formatNaiFetchError, generateImageWithNai, isTransientNaiTransportError } from '../src/nai-imagegen.js';
import { createStatsEngine } from '../src/world-end/stats-engine.js';
import { ensureWorldEndSchema } from '../src/world-end/schema.js';
import { createWakePromptAndScheduler } from '../src/bridge/wake-prompt-and-scheduler.js';
import { DatabaseSync } from 'node:sqlite';

function tmpDir(prefix = 'ayl-hygiene-13-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('P0-1: 临近纪念日对齐 getUpcomingMajorFestival 字段，绝不输出 undefined(undefined天后)', () => {
  const dir = tmpDir();
  const mem = createMemoryV3Engine({ dataDir: dir, ownerQq: '10001' });
  try {
    // 2026-12-31 21:00 北京时间 -> 明天元旦
    const dec31 = Date.parse('2026-12-31T21:00:00+08:00');
    const days = mem.listUpcomingSpecialDays({ scope: 'owner_private', withinDays: 5, nowMs: dec31 });
    assert.ok(days.length >= 1, '12/31 应检出元旦');
    for (const d of days) {
      assert.ok(d.title && !String(d.title).includes('undefined'), `title 非法: ${d.title}`);
      assert.ok(Number.isFinite(d.deltaDays), `deltaDays 非法: ${d.deltaDays}`);
    }
    const zoneA = mem.buildFrozenZoneABlock('owner_private', { nowMs: dec31 }).text;
    assert.ok(zoneA.includes('【临近纪念日】跨年夜(今天)'), `Zone A 应含跨年夜(今天)，实际: ${zoneA}`);
    assert.ok(!zoneA.includes('undefined'), 'Zone A 绝不允许出现 undefined');
  } finally {
    mem.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P0-3 & P1-5: 约定与自述正则过滤吐槽/口头禅，且无期限旧约定不永久霸屏', () => {
  // 1) SelfFacts 过滤历史 5 条误捕吐槽
  const noiseSelf = [
    '可惜我不吃这套',
    '别人喜不喜欢关我什么事 我喜欢不就行了',
    '这就叫凶了 我平时就这语气',
    '老公 就这么喜欢听我声音啊 那以后我每天都这样粘着你撒娇好了',
    '喂 你把我当成什么人了 这词我平时也会用的好不好 真是的 老公别光顾着笑我',
  ];
  for (const s of noiseSelf) {
    assert.equal(extractSelfFactsFromReply(s).length, 0, `不应误捕自述: ${s}`);
  }
  // 真实长期偏好仍可正常捕获
  assert.ok(extractSelfFactsFromReply('我最爱吃三文鱼刺身').length >= 1);

  // 2) Promises 过滤纯情话/虚话
  const noisePromises = [
    '说好了',
    '说好了 就不许反悔',
    '拉钩 可不许赖账 老公',
    '说好了 继续听歌吧 老公',
    '说好了 啊 老公 一辈子都要一直在一起 老公 我爱你',
  ];
  for (const s of noisePromises) {
    assert.equal(extractPromisesFromText(s, { isSelf: true }).length, 0, `不应误捕 bot 约定: ${s}`);
  }
  // 真实带时间约定仍正常捕获
  const baseNow = Date.UTC(2026, 11, 14, 6, 0, 0);
  const validBot = extractPromisesFromText('好嘞，我答应你明早7点准时叫你起床背单词！', { isSelf: true, nowMs: baseNow });
  assert.equal(validBot.length, 1);
  assert.ok(validBot[0].dueAt > baseNow);

  // 3) 过期无期限旧约定不再霸屏，新约定正常返回
  const dir = tmpDir();
  const mem = createMemoryV3Engine({ dataDir: dir, ownerQq: '10001' });
  try {
    const nowMs = Date.parse('2026-12-31T21:00:00+08:00');
    const oldPm = mem.addPromise({ scope: 'owner_private', promisor: 'bot', subject: '十天前的无期限废话' });
    // 手动把旧约定创建时间回拨 10 天
    mem.shadowDb.prepare('UPDATE promises SET created_at_ms = ? WHERE promise_id = ?').run(nowMs - 10 * 86400_000, oldPm.id);
    const freshPm = mem.addPromise({ scope: 'owner_private', promisor: 'owner', subject: '今晚十点发周报', dueAtMs: nowMs + 3600_000 });
    const due = mem.listDuePromises({ scope: 'owner_private', nowMs, limit: 4 });
    assert.ok(due.some((d) => d.promise_id === freshPm.id), '应返回临期新约定');
    assert.ok(!due.some((d) => d.promise_id === oldPm.id), '10 天前无期限旧约定不应再霸屏');
  } finally {
    mem.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P0-4: isModelPolicyRefusalText 精准识别官方拒答模板且不误伤正常聊天', () => {
  assert.equal(
    isModelPolicyRefusalText('抱歉，我无法生成露骨的色情或高度显性的性互动内容。如果你们想继续进行日常的陪伴聊天，我很乐意继续配合。'),
    true,
  );
  assert.equal(
    isModelPolicyRefusalText('Sorry, I cannot generate sexually explicit content.'),
    true,
  );
  assert.equal(isModelPolicyRefusalText('抱歉刚才去倒水了 没看到消息'), false);
  assert.equal(isModelPolicyRefusalText('这事我帮不了你 自己去买吧'), false);
});

test('P1-3 & P2-3: 衣柜 bot 锁跨日且超 6h 在家自动回切睡衣；无生图意图隐藏 NAI 标签', () => {
  const dir = tmpDir();
  let nowMs = Date.parse('2026-12-26T15:00:00+08:00');
  const life = createAfterYouLife({ rootDir: dir, now: () => nowMs });
  try {
    const pj = life.addWardrobeItem({ tag: '睡衣', name: '白色纯棉睡衣', description: '柔软家居睡裙', naiTags: 'white cotton nightgown' });
    const coat = life.addWardrobeItem({ tag: '休闲', name: '深色短外套套装', description: '毛呢短外套', naiTags: 'dark wool coat' });
    life.wearOutfit({ outfitName: coat.name, locked: true, lockedBy: 'bot', reason: '出门换装' });

    // 当天 23:55 换装后跨零点仅 15 分钟不应误解锁
    nowMs = Date.parse('2026-12-26T18:00:00+08:00');
    assert.equal(life.getSnapshot().effectiveWear?.id, coat.id);

    // 跨日且 > 6h 后在家应自动回切睡衣
    nowMs = Date.parse('2026-12-27T10:00:00+08:00');
    assert.equal(life.getSnapshot().effectiveWear?.id, pj.id);
    assert.equal(life.getSnapshot().wearLocked, false);

    // 无生图意图时不包含 NAI 标签；生图意图时包含
    const chatPrompt = life.buildOwnerPrivatePromptInjection(nowMs, { includeNaiTags: false });
    const imgPrompt = life.buildOwnerPrivatePromptInjection(nowMs, { includeNaiTags: true });
    assert.ok(!chatPrompt.includes('NAI标签：'), '普通聊天不应灌入 NAI 英文长标签');
    assert.ok(imgPrompt.includes('white cotton nightgown'), '生图意图应完整保留 NAI 标签');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P1-4: 世界尽头亲昵称呼词表覆盖自定义称呼且过滤动词短语', () => {
  const db = new DatabaseSync(':memory:');
  ensureWorldEndSchema(db);
  const eng = createStatsEngine({ runtimeDb: db });
  eng.setCompiledSignals({ pet_names: ['喊哥哥', '乖乖'] });
  let ts = Date.parse('2026-12-31T20:00:00+08:00');
  // 前 20 轮高频叫老婆建立基线
  for (let i = 0; i < 20; i += 1) {
    eng.observeOwnerMessage({ text: '老婆贴贴', ts });
    eng.observeCompanionReply({ ts: ts + 5_000 });
    ts += 40_000;
  }
  // 后续连续 6 轮换称呼不应触发称呼缺失告警
  let lastSnap = null;
  for (let i = 0; i < 6; i += 1) {
    eng.observeOwnerMessage({ text: '最爱姐姐了', ts });
    const res = eng.observeCompanionReply({ ts: ts + 5_000 });
    lastSnap = res.flushed?.snapshot || lastSnap;
    ts += 40_000;
  }
  assert.equal(lastSnap.absenceAlert, false, '常见亲昵称呼不应误报缺失告警');
  db.close();
});

test('P2-1, P2-2, P2-3 & P2-4: L0/私聊画像去重、跨群 48h 窗口、续聊信封去重', () => {
  const dir = tmpDir();
  const mem = createMemoryV3Engine({ dataDir: dir, ownerQq: '10001' });
  try {
    fs.writeFileSync(path.join(dir, 'memory-store', 'L0', 'private.md'), '# L0 私密核心\n双子星猫喜欢吃草莓蛋糕。', 'utf8');
    mem.addFact({ scope: 'owner_private', tier: 'L0', body: '双子星猫喜欢吃草莓蛋糕。', importance: 0.95 });
    mem.addFact({ scope: 'owner_private', tier: 'L0', body: '主人很爱熬夜。', importance: 0.95 });
    mem.addFact({ scope: 'owner_private', tier: 'L1', body: '昨晚一起吃了火锅很开心。', importance: 0.8 });

    const zoneA = mem.buildFrozenZoneABlock('owner_private').text;
    assert.equal((zoneA.match(/草莓蛋糕/g) || []).length, 1, 'Zone A 中 L0 private.md 与 L0 card 应去重');
    assert.ok(!zoneA.includes('【你之前说过的自我设定】'), 'Zone A 不再硬灌自述账本');

    // Zone C 开启 excludeL0 后不重复召回 L0
    const zoneC = mem.buildPromptInjection({
      scope: 'owner_private',
      query: '草莓蛋糕 火锅',
      excludeL0: true,
      worldEndCoreText: '<owner_familiarity_core>- 群里遇人介绍异性时不善硬拒，明确希望伴侣直接出面回绝</owner_familiarity_core>',
      bypassCooldown: true,
    });
    assert.ok(!zoneC.includes('[L0]'), 'Zone C 排除 L0 后不应重复出现 [L0]');

    // 私聊画像去除已投影在 worldEndCoreText 中的重复段，保留睡眠窗
    const nowIso = new Date().toISOString();
    mem.shadowDb.prepare(`
      INSERT OR REPLACE INTO profiles_l3 (scope, uin, display_name, relation, summary_body, tags_json, affection_score, trust_score, intimacy_score, interaction_cnt, updated_at, updated_at_ms, file_path)
      VALUES ('owner_private', '10001', '主人', '主人', '群里遇人介绍异性时不善硬拒，明确希望伴侣直接出面回绝；睡眠窗 06:00–13:00', '[]', 100, 100, 100, 10, ?, ?, '')
    `).run(nowIso, Date.now());
    const zoneC2 = mem.buildPromptInjection({
      scope: 'owner_private',
      speakerId: '10001',
      query: '火锅',
      excludeL0: true,
      worldEndCoreText: '群里遇人介绍异性时不善硬拒，明确希望伴侣直接出面回绝',
      bypassCooldown: true,
    });
    assert.ok(zoneC2.includes('睡眠窗 06:00–13:00'), '应保留未重复的睡眠窗信息');
    assert.ok(!zoneC2.includes('群里遇人介绍异性时不善硬拒'), '不应逐字重复 worldEndCore 已有条目');
  } finally {
    mem.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // P2-4 跨群 48h 窗口过滤陈旧群
  const now = Date.now();
  const cross = buildPrivateCrossGroupMemory({
    privateKey: 'qq:private:10001',
    isOwner: true,
    ownerQQ: '10001',
    maxAgeMs: 48 * 3600_000,
    nowMs: now,
    groupEntries: [
      { key: 'qq:group:111', state: { recentMessages: [{ senderId: '2', sender: '甲', plain: '刚聊的话题', time: now - 3600_000 }] } },
      { key: 'qq:group:222', state: { recentMessages: [{ senderId: '3', sender: '乙', plain: '六天前旧闲聊', time: now - 6 * 86400_000 }] } },
    ],
  });
  assert.ok(cross.includes('群 111') && !cross.includes('群 222'), '超过 48h 未活跃的旧群不应常驻注入');

  // P2-3 续聊信封在正文已含【一步极速省流协议】时不再重复 <cat-reply> 教程
  const env = buildFollowUpEnvelope('【会话令牌】tok\n\n【一步极速省流协议】...\n');
  assert.ok(!env.includes('无需读工具时优先单轮直出 <cat-reply'), '已有极速协议时不重复贴出');
  assert.ok(env.includes('SKILL.md') && env.includes('生成视频') && env.includes('猜想证明'));
});

test('P0-2 & P1-2: 切歌陪听不触发必发语音计数，且主人私聊屏蔽群聊专用【积极性】【当前唤醒】', () => {
  const conversations = new Map();
  const st = {
    key: 'qq:private:100',
    agentToken: 'tok-owner',
    recentMessages: [{ seq: 1, time: Date.now(), sender: '主人', userId: '100', plain: '听歌', text: '听歌', isSelf: false }],
    unread: [],
    pendingEvents: [],
    pendingPokes: [],
    wakeConfig: { mode: 'diving', infinite: true, triggers: { atMention: true, probability: 0.11 } },
    wakeSeq: 1,
    lastUnreadSeq: 1,
    lastReadSeq: 1,
    _breezeVoiceTurnCount: 2,
  };
  conversations.set('qq:private:100', st);

  const scheduler = createWakePromptAndScheduler({
    TURN_BUSY_LEASE_MS: 60_000,
    MAX_SEEN_MESSAGE_IDS: 100,
    cfg: { ownerQQ: '100', socialV2: { enabled: true, voice: { tts: { enabled: true, engine: 'local' } } } },
    socialV2: { paused: false, conversations },
    sqliteMemory: { buildPromptInjection: () => '', recordEvent: () => {}, clearRecentInjections: () => {} },
    runtimeDb: null,
    sharedMemory: { buildPromptInjection: () => '' },
    afterYouLife: null,
    groupStyleManager: { buildPromptInjection: () => '', observeMessage: () => {} },
    ncmTogether: { getState: () => ({ room: { songId: '123', name: '示例曲目', artist: '歌手', positionSec: 17, durationSec: 164 } }), getSongCard: () => null },
    semanticAux: null,
    extensionManager: null,
    ownerProactiveScheduler: { getOwnerProactiveSchedule: () => ({ slots: [] }), scheduleProactiveCheckV2: () => {} },
    seenMessageIds: new Set(),
    selfRefShownSessions: new Set(),
    activeTurnReadOnlyLeases: new Map(),
    hostLookupUsedKeys: new Set(),
    pendingFactCheckByKey: new Map(),
    pendingNcmEventByKey: new Map(),
    pendingWakeKeys: new Map(),
    wakeConfigUpdatedKeys: new Set(),
    markReadCalledKeys: new Set(),
    wakeConfigMissCount: new Map(),
    messageMediaStore: null,
    promptQueues: new Map(),
    v2TurnStartAt: new Map(),
    collectors: new Map(),
    turnLeaseNoted: new Set(),
    getState: () => ({}),
    getCurrentMode: () => 'reserved2',
    getSelfUserId: () => '999',
    getStickerEntries: () => [],
    canonicalV2Key: (k) => String(k || ''),
    allowed: () => true,
    isOwnerQqSessionKey: (k) => k === 'qq:private:100',
    isOwnerChatSessionKey: (k) => k === 'qq:private:100',
    isOwnerPrivateSessionKey: (k) => k === 'qq:private:100',
    isOwnerUser: (u) => String(u) === '100',
    getSocialV2State: () => st,
    saveSocialV2State: () => {},
    rememberSeenForwardIds: () => [],
    onOwnerPrivateIncomingV2: () => {},
    appendSocialV2PokeImpl: () => {},
    isGroupMutedNow: () => false,
    hasAtAllWithoutExplicitSelf: () => false,
    resolveSessionWakeOverrideV2: () => null,
    getSelfNickCandidates: () => ['双子星猫'],
    isDirectedAtAi: () => true,
    confirmedSlangListV2: () => [],
    isCliProcessIdentityBound: () => false,
    resolveSessionRole: () => '双子星猫',
    roleForWake: () => ({ full: false, text: '【当前角色】双子星猫' }),
    selfIdentityTextV2: () => '',
    extractContextQueryV2: () => '听歌',
    formatMemoryV2: () => '',
    resolveSessionPromptHintsV2: () => ({ participationHintEnabled: true, proactiveHintEnabled: true }),
    formatParticipationV2: () => '',
    getVisibleStickerEntries: () => [],
    v2ToolEnabled: () => true,
    replyTimingV2: () => ({ remainingQuietMs: 0, quietMs: 0 }),
    formatInitialPromptV2: () => '',
    buildTimeSenseLine: () => '',
    ensureOwnerProactiveState: () => ({}),
    wakeReasonSeq: () => 1,
    findV2MessageBySeq: () => null,
    rollbackFactCheckAutoCooldown: () => {},
    clearPendingFactCheckCooldown: () => {},
    isSessionAllowedInCurrentMode: () => true,
    armPendingWakeLease: () => {},
    log: () => {},
  });

  const ncmPrompt = scheduler.buildWakePromptV2('qq:private:100', 'ncmTrackChange');
  assert.ok(!ncmPrompt.includes('【本轮必发语音条'), '切歌陪听不应强插本轮必发语音条');
  assert.equal(st._breezeVoiceTurnCount, 2, '切歌陪听不应消耗必发语音轮次计数');
  assert.ok(!ncmPrompt.includes('【积极性】'), '私聊不应注入群聊专用【积极性】');
  assert.ok(!ncmPrompt.includes('【当前唤醒】'), '私聊不应注入群聊专用【当前唤醒】');
});

test('NAI 代理与传输容错：TLS BAD_RECORD_MAC 自动重试恢复、4xx 绝不乱重试、报错携带 cause', async () => {
  const tlsErr = new Error('fetch failed', { cause: Object.assign(new Error('ssl3_read_bytes: bad record mac'), { code: 'ERR_SSL_SSL/TLS_ALERT_BAD_RECORD_MAC' }) });
  assert.equal(isTransientNaiTransportError(tlsErr), true);
  assert.ok(formatNaiFetchError(tlsErr).includes('BAD_RECORD_MAC'));

  const err401 = Object.assign(new Error('密钥无效'), { status: 401 });
  assert.equal(isTransientNaiTransportError(err401), false);

  const dir = tmpDir('ayl-nai-retry-');
  const outDir = path.join(dir, 'out');
  fs.writeFileSync(path.join(dir, 'nai-config.json'), JSON.stringify({
    enabled: true,
    baseUrl: 'https://nai.example.test',
    token: 'tok-test',
    model: 'nai-diffusion-4-5-full',
  }), 'utf8');
  try {
    let postCalls = 0;
    let dlCalls = 0;
    const fakeImg = Buffer.alloc(2048, 0x89);
    const mockFetch = async (url, opts) => {
      if (url.endsWith('/api/web/jobs')) {
        postCalls += 1;
        if (postCalls === 1) throw tlsErr;
        return new Response(JSON.stringify({ id: 'job-1' }), { status: 200 });
      }
      if (url.includes('/api/jobs/job-1')) {
        return new Response(JSON.stringify({ status: 'done', imageUrl: '/img/job-1.png' }), { status: 200 });
      }
      if (url.endsWith('/img/job-1.png')) {
        dlCalls += 1;
        if (dlCalls === 1) throw tlsErr;
        return new Response(fakeImg, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response('not found', { status: 404 });
    };
    const res = await generateImageWithNai({
      outfit: 'black dress',
      dataDir: dir,
      outputDir: outDir,
      fetchImpl: mockFetch,
    });
    assert.equal(postCalls, 2, '建任务遇 TLS 瞬断应重试 1 次并成功');
    assert.equal(dlCalls, 2, '下载成图遇 TLS 瞬断应重试并成功');
    assert.ok(fs.existsSync(res.outputPath) && res.bytes === 2048);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
