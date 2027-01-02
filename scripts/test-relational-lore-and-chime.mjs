/**
 * 专项回归单测：0-Token 群插嘴经济学 + 单轮活人微策略 + 3+2 关系脚本 + 三态私人暗号闭环
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSilenceJudge, detectActiveDyadThread } from '../src/silence-judge.js';
import { evaluateTurnMicroTactic } from '../src/turn-micro-tactics.js';
import { createGroupStyleManager } from '../src/group-style.js';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import { openDualDatabases } from '../src/memory-v3/dual-db.js';
import {
  applyExplicitScriptOverride,
  applyRelationalScriptSignals,
  applyRelationalSoftDrift,
  buildPrivateLorePromptBlock,
  DEFAULT_RELATIONAL_SCRIPT,
  formatRelationalScriptHint,
  LORE_DORMANT_IDLE_MS,
  LORE_PROACTIVE_COOLDOWN_MS,
  LORE_SEED_COOLDOWN_MS,
  observeHumanLoreMention,
  observeLoreReaction,
  recordLoreSeed,
  RELATIONAL_SOFT_DRIFT_MS,
} from '../src/memory-v3/relational-and-lore.js';
import { runSleepLlmDistillation } from '../src/memory-v3/sleep-llm-distiller.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('[test-relational-lore-and-chime] 开始校验...');

// 1. 活跃双人封闭子线 0-Token 检测与插嘴抑制
await test('1. 活跃双人子线（4~6条 2人 <90s 交替对聊）强扣分抑制，直接@与猫猫对话流不受误杀', () => {
  const baseMs = Date.parse('2026-08-01T12:00:00Z');
  const dyadMsgs = [
    { userId: 'u1', sender: '阿杰', text: '你刚才那个接口改好了吗', isSelf: false, time: baseMs - 140_000 },
    { userId: 'u2', sender: '小林', text: '刚推上去，你拉一下看看', isSelf: false, time: baseMs - 100_000 },
    { userId: 'u1', sender: '阿杰', text: '我拉了，端口还是 8080 吗', isSelf: false, time: baseMs - 60_000 },
    { userId: 'u2', sender: '小林', text: '对，8080 没变，你顺便测下登录', isSelf: false, time: baseMs - 20_000 },
  ];

  const dyad = detectActiveDyadThread(dyadMsgs, baseMs);
  assert.equal(dyad.active, true);
  assert.equal(dyad.speakers.length, 2);

  const judge = createSilenceJudge({ mode: 'active', threshold: 0.45 });
  // 正常高信息量提问（平时能过 0.45），落在双人子线里被 -0.35 抑制
  const blocked = judge.evaluate({
    key: 'group:1001',
    reason: 'random',
    text: '对，8080 没变，你顺便测下登录行不行？',
    recentMessages: dyadMsgs,
    isDirect: false,
    nowMs: baseMs,
  });
  assert.equal(blocked.dyadActive, true);
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.reason.includes('活跃双人子线禁插嘴'));

  // 直接 @ 永不拦截
  const direct = judge.evaluate({
    key: 'group:1001',
    reason: 'atMention',
    text: '猫猫你也看看',
    recentMessages: dyadMsgs,
    isDirect: true,
    nowMs: baseMs,
  });
  assert.equal(direct.blocked, false);
  assert.equal(direct.bypassed, true);

  // 猫猫 3 分钟内发过言就不判为封闭双人子线
  const withSelf = [
    { userId: 'bot', sender: '我', text: '我刚看了一眼', isSelf: true, time: baseMs - 150_000 },
    ...dyadMsgs,
  ];
  assert.equal(detectActiveDyadThread(withSelf, baseMs).active, false);
});

// 2. 绕行排斥 vs 离线静默归因 + +0.15 硬封顶 + 7 天自动衰减
await test('2. 绕行排斥（5m跳过猫猫）抬门槛封顶+0.15且7天清零；15m全群静默0惩罚弃权', () => {
  const judge = createSilenceJudge({ mode: 'active', threshold: 0.45 });
  const t0 = Date.parse('2026-08-01T10:00:00Z');

  // 场景 A：15 分钟后全群才来下一条消息 -> 离线噪音，0 惩罚
  judge.recordBotChime({ key: 'group:2001', isDirect: false, nowMs: t0 });
  const abstain = judge.observeGroupPostChime({
    key: 'group:2001',
    text: '刚开完会回来',
    nowMs: t0 + 16 * 60_000,
  });
  assert.equal(abstain.outcome, 'offline_abstain');
  assert.equal(judge.getGroupPenaltyState('group:2001', t0 + 16 * 60_000).thresholdDelta, 0);

  // 场景 B：连续 4 次主动插嘴都在 5 分钟内被群友连发 2 条消息跳过 -> 冷场惩罚封顶 +0.15
  let cur = t0 + 20 * 60_000;
  for (let i = 0; i < 4; i += 1) {
    judge.recordBotChime({ key: 'group:2001', isDirect: false, nowMs: cur });
    const w1 = judge.observeGroupPostChime({ key: 'group:2001', text: '对了晚上吃啥', nowMs: cur + 60_000 });
    assert.equal(w1.outcome, 'watching');
    const w2 = judge.observeGroupPostChime({ key: 'group:2001', text: '吃火锅吧', nowMs: cur + 120_000 });
    assert.equal(w2.outcome, 'bypass_exclusion');
    cur += 10 * 60_000;
  }
  const capped = judge.getGroupPenaltyState('group:2001', cur);
  assert.equal(capped.thresholdDelta, 0.15, '单群冷场动态惩罚必须硬封顶 +0.15');

  // 7 天无新冷场后自动归零
  const after7d = judge.getGroupPenaltyState('group:2001', cur + 7 * 24 * 60 * 60 * 1000 + 1000);
  assert.equal(after7d.thresholdDelta, 0);
  assert.equal(after7d.coldStrikes, 0);
});

// 3. 单轮活人微策略 3 条 0-Token 新规
await test('3. 单轮活人微策略：第三方吐槽冷静半档站队、不主动给建议、低卷入礼貌收尾', () => {
  const vent = evaluateTurnMicroTactic({
    latestText: '我们那个奇葩同事今天又甩锅给我，真是无语死了',
    isGroup: false,
  });
  assert.equal(vent.mode, 'third_party_vent');
  assert.ok(vent.line.includes('同仇敌忾'));
  assert.ok(vent.line.includes('冷静半档'));
  assert.ok(vent.line.includes('别主动给建议'));

  const ventAdvice = evaluateTurnMicroTactic({
    latestText: '老板天天画大饼还甩锅，你说我该怎么办啊',
    isGroup: false,
  });
  assert.equal(ventAdvice.mode, 'vent_advice');

  for (const closeTxt of ['哈哈', '哈哈哈', '行吧', '先这样', '[微笑]']) {
    const res = evaluateTurnMicroTactic({ latestText: closeTxt, isGroup: true });
    assert.equal(res.mode, 'graceful_close', `应识别「${closeTxt}」为低卷入礼貌收尾`);
    assert.ok(res.line.includes('绝不强行追问'));
  }

  // 不破坏已有难过分阶段与日常闲聊
  assert.equal(evaluateTurnMicroTactic({ latestText: '今天中午吃了鸡腿饭' }).line, '');
  assert.equal(evaluateTurnMicroTactic({ latestText: '今天好难过想哭' }).mode, 'sad_stage1');
});

// 4. 群 2 槽位生态位 + Role Distance + >=2 自然日收敛 + 联动 silenceJudge
await test('4. 群生态位 2 槽位：跨>=2自然日收敛、Role Distance 不变色龙、联动 silenceJudge 门槛', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayla-group-niche-'));
  try {
    const gm = createGroupStyleManager({ stateDir: tmpDir });
    const day1 = Date.parse('2026-08-01T04:00:00Z');
    const day2 = Date.parse('2026-08-02T04:00:00Z');

    // 第 1 天证据：只记待收敛，不立刻翻档
    const r1 = gm.recordGroupNicheEvidence('group:3001', { groupVibe: 'quiet_work', chimeNiche: 'lurk_low' }, day1);
    assert.deepEqual(r1.promotedSlots, []);
    assert.equal(gm.getGroupNiche('group:3001').groupVibe, 'casual');

    // 同日重复证据仍不翻档
    const r1b = gm.recordGroupNicheEvidence('group:3001', { groupVibe: 'quiet_work', chimeNiche: 'lurk_low' }, day1 + 3600_000);
    assert.deepEqual(r1b.promotedSlots, []);

    // 第 2 个北京时间自然日同向证据 -> 正式挪动 1 档
    const r2 = gm.recordGroupNicheEvidence('group:3001', { groupVibe: 'quiet_work', chimeNiche: 'lurk_low' }, day2);
    assert.ok(r2.promotedSlots.includes('groupVibe'));
    assert.ok(r2.promotedSlots.includes('chimeNiche'));
    assert.equal(gm.getGroupNiche('group:3001').groupVibe, 'quiet_work');
    assert.equal(gm.getGroupNiche('group:3001').chimeNiche, 'lurk_low');
    assert.equal(gm.getSilenceThresholdDelta('group:3001'), 0.15);

    const promptBlock = gm.buildPromptInjection('group:3001');
    assert.ok(promptBlock.includes('遵守角色距离'));
    assert.ok(promptBlock.includes('安静/正事群'));

    // 联动 silenceJudge 生效
    const judge = createSilenceJudge({ mode: 'active', threshold: 0.45 });
    const evalRes = judge.evaluate({
      key: 'group:3001',
      reason: 'random',
      text: '这个需求大家下午有空看看吗',
      groupThresholdDelta: gm.getSilenceThresholdDelta('group:3001'),
    });
    assert.equal(evalRes.effectiveThreshold, 0.6);

    // 持久化重加载无损恢复
    const gmReload = createGroupStyleManager({ stateDir: tmpDir });
    assert.equal(gmReload.getGroupNiche('group:3001').groupVibe, 'quiet_work');
    assert.equal(gmReload.getSilenceThresholdDelta('group:3001'), 0.15);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 5. 个人 3 槽位关系脚本：2天收敛 + 30天软漂移 + 显式重评 + owner_private 隔离
await test('5. 非主人 3 槽位关系脚本：跨>=2日渐进挪1档、30天软漂移回中性、明说立即重评、owner_private隔离', () => {
  const day1 = Date.parse('2026-08-01T04:00:00Z');
  const day2 = Date.parse('2026-08-02T04:00:00Z');
  const day3 = Date.parse('2026-08-03T04:00:00Z');
  const day4 = Date.parse('2026-08-04T04:00:00Z');

  // 即使信号直接指向 banter，也要先跨 2 天挪 1 档到 light_tease，再跨 2 天才到 banter
  let cur = { ...DEFAULT_RELATIONAL_SCRIPT };
  let step = applyRelationalScriptSignals(cur, { playMode: 'banter', adviceMode: 'direct' }, day1);
  assert.equal(step.script.playMode, 'polite');
  step = applyRelationalScriptSignals(step.script, { playMode: 'banter', adviceMode: 'direct' }, day2);
  assert.equal(step.script.playMode, 'light_tease');
  assert.equal(step.script.adviceMode, 'direct');

  step = applyRelationalScriptSignals(step.script, { playMode: 'banter' }, day3);
  assert.equal(step.script.playMode, 'light_tease');
  step = applyRelationalScriptSignals(step.script, { playMode: 'banter' }, day4);
  assert.equal(step.script.playMode, 'banter');

  // 30 天无新证据软漂移向中性基线靠近 1 档（banter -> light_tease, direct -> balanced）
  const drifted30 = applyRelationalSoftDrift(step.script, day4 + RELATIONAL_SOFT_DRIFT_MS + 1000);
  assert.equal(drifted30.drifted, true);
  assert.equal(drifted30.script.playMode, 'light_tease');
  assert.equal(drifted30.script.adviceMode, 'balanced');

  // 60 天完全回归中性基线
  const drifted60 = applyRelationalSoftDrift(step.script, day4 + RELATIONAL_SOFT_DRIFT_MS * 2 + 1000);
  assert.equal(drifted60.script.playMode, 'polite');
  assert.equal(drifted60.script.adviceMode, 'balanced');

  // 显式重评立即生效
  const ov = applyExplicitScriptOverride(drifted60.script, '别哄我了说点真话，直接告诉我问题在哪', day4 + 5000);
  assert.equal(ov.matched, true);
  assert.equal(ov.script.adviceMode, 'direct');

  // owner_private 绝不输出（避免与 world-end 冲突）
  assert.equal(formatRelationalScriptHint(ov.script, { scope: 'owner_private', displayName: '哥哥', nowMs: day4 + 6000 }), '');
  const groupHint = formatRelationalScriptHint(ov.script, { scope: 'group:1001', displayName: '阿杰', nowMs: day4 + 6000 });
  assert.ok(groupHint.includes('相处分寸·阿杰'));
  assert.ok(groupHint.includes('偏直给坦诚'));
});

// 6. 三态私人暗号闭环 + 严格 scope 零串台 + 离线蒸馏与 Prompt 端到端集成
await test('6. 三态私人暗号闭环（seed禁提 -> confirmed 7d冷却/加密隐喻/苦水否决 -> dormant永不删被动接）+ 跨scope零串台', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayla-lore-v3-'));
  const engine = createMemoryV3Engine({ dataDir: tmpDir, getOwnerQq: () => '90001' });
  try {
    const t0 = Date.parse('2026-08-01T10:00:00Z');
    const runtimeDb = engine.getRuntimeDb();

    // A) Bot 自说自话（humanReciprocated: false）拒绝入库
    const rejected = recordLoreSeed(runtimeDb, {
      scope: 'owner_private',
      cueKey: '孤单小猫',
      originSummary: '机器人自己胡说的梗',
      humanReciprocated: false,
      nowMs: t0,
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.skipped, 'no_human_reciprocation');

    // B) 人类双向呼应写入萌芽态 seed：严禁主动提及
    const seeded = recordLoreSeed(runtimeDb, {
      scope: 'owner_private',
      cueKey: '半夜蛋炒饭',
      originSummary: '某天凌晨三点饿到互相馋蛋炒饭，笑称灵魂救济粮',
      metaphorHint: '深夜饿了可轻巧提一句“灵魂救济粮”',
      humanReciprocated: true,
      nowMs: t0,
    });
    assert.equal(seeded.ok, true);
    assert.equal(seeded.lore.stage, 'seed');

    const seedBlock = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '好饿啊深夜想吃炒饭',
      nowMs: t0 + 3600_000,
    });
    assert.equal(seedBlock.text, '', 'seed 态严禁主动提及');

    // C) 人类再次自然提及 -> 晋升 confirmed
    const mentionRes = observeHumanLoreMention(runtimeDb, {
      scope: 'owner_private',
      text: '昨晚又想到半夜蛋炒饭了哈哈',
      nowMs: t0 + 2 * 3600_000,
    });
    assert.equal(mentionRes.promoted.length, 1);

    // D) 苦水/烦恼倾诉 & 负向情绪一票否决主动调用
    const distressVeto = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '今天被裁员了压力好大好难过，想吃点炒饭哈哈',
      nowMs: t0 + 3 * 3600_000,
    });
    assert.equal(distressVeto.text, '');
    assert.equal(distressVeto.vetoedReason, 'jefferson_distress_veto');

    const moodVeto = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '深夜有点饿想吃炒饭',
      moodValence: -0.6,
      nowMs: t0 + 3 * 3600_000,
    });
    assert.equal(moodVeto.text, '');
    assert.equal(moodVeto.vetoedReason, 'negative_mood_veto');

    // E) 正常轻松语境触发 confirmed 加密隐喻调用，并锁 7 天冷却
    const pro1 = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '今晚加班到现在好饿想弄碗炒饭',
      moodValence: 0.2,
      nowMs: t0 + 4 * 3600_000,
    });
    assert.equal(pro1.mode, 'proactive');
    assert.ok(pro1.text.includes('加密隐喻调用'));
    assert.ok(pro1.text.includes('严禁说“还记得我们上次那个梗吗”'));

    // 7 天冷却期内不再主动触发
    const cooling = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '今晚又想吃炒饭了',
      moodValence: 0.2,
      nowMs: t0 + 4 * 3600_000 + LORE_PROACTIVE_COOLDOWN_MS - 60_000,
    });
    assert.equal(cooling.text, '', '7 天冷却期内不得重复主动提及');

    // F) 严格跨 scope 零串台：私聊暗号绝不漏进群聊
    const leakToGroup = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'group:1001',
      latestText: '今晚好想吃半夜蛋炒饭啊',
      moodValence: 0.3,
      nowMs: t0 + 5 * 3600_000,
    });
    assert.equal(leakToGroup.text, '', '私聊暗号绝不允许泄露到群聊');

    // G) 群 A 暗号绝不漏进群 B；主动后冷场退入 dormant 永不删除，人类先提仍可被动接住
    recordLoreSeed(runtimeDb, {
      scope: 'group:1001',
      cueKey: '电饭煲火箭',
      originSummary: '阿杰电饭煲没盖严实差点起飞',
      metaphorHint: '做饭翻车时可笑称发射现场',
      humanReciprocated: true,
      nowMs: t0,
    });
    // 超过 48h 后再次提炼升级 confirmed
    const promoted48 = recordLoreSeed(runtimeDb, {
      scope: 'group:1001',
      cueKey: '电饭煲火箭',
      originSummary: '阿杰电饭煲没盖严实差点起飞',
      metaphorHint: '做饭翻车时可笑称发射现场',
      humanReciprocated: true,
      nowMs: t0 + LORE_SEED_COOLDOWN_MS + 1000,
    });
    assert.equal(promoted48.lore.stage, 'confirmed');

    // 群 B 零泄露
    assert.equal(
      buildPrivateLorePromptBlock(runtimeDb, { scope: 'group:2002', latestText: '电饭煲火箭笑死我了', nowMs: t0 + LORE_SEED_COOLDOWN_MS + 2000 }).text,
      '',
    );

    // 群 A 主动调用一次，然后 3 分钟后对方回「？啥意思好尬」-> 自动退入 dormant
    const grpPro = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'group:1001',
      latestText: '今天煮饭差点把锅烧焦翻车了',
      nowMs: t0 + LORE_SEED_COOLDOWN_MS + 5000,
    });
    assert.equal(grpPro.mode, 'proactive');

    const react = observeLoreReaction(runtimeDb, {
      scope: 'group:1001',
      replyText: '？好尬',
      nowMs: t0 + LORE_SEED_COOLDOWN_MS + 185_000,
    });
    assert.equal(react.demoted.length, 1);

    const dormantRows = engine.listPrivateLore({ scope: 'group:1001', stage: 'dormant' });
    assert.equal(dormantRows.length, 1, '冷场退入 dormant 且永不物理删除');

    // dormant 态禁止主动提及，但人类先提到 cueKey 时必须被动接住
    const dormantNoPro = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'group:1001',
      latestText: '今天做饭又翻车了',
      nowMs: t0 + LORE_SEED_COOLDOWN_MS + LORE_PROACTIVE_COOLDOWN_MS + 10_000,
    });
    assert.equal(dormantNoPro.text, '');

    const dormantPassive = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'group:1001',
      latestText: '哈哈我又想起电饭煲火箭了',
      nowMs: t0 + LORE_SEED_COOLDOWN_MS + LORE_PROACTIVE_COOLDOWN_MS + 20_000,
    });
    assert.equal(dormantPassive.mode, 'passive');
    assert.ok(dormantPassive.text.includes('电饭煲火箭'));

    // H) 60 天未提及自动沉睡（owner_private 的半夜蛋炒饭）
    const after60d = buildPrivateLorePromptBlock(runtimeDb, {
      scope: 'owner_private',
      latestText: '今晚想吃点炒饭',
      nowMs: t0 + LORE_DORMANT_IDLE_MS + 10 * 3600_000,
    });
    assert.equal(after60d.text, '');
    assert.equal(engine.listPrivateLore({ scope: 'owner_private', stage: 'dormant' }).length, 1);

    // I) 端到端接线：recordEvent 显式重评 + sleep-llm-distiller 提炼 lore_seeds + consolidateMemberProfileWithLlm 汇入 script_signals + buildPromptInjection 输出
    const gScope = 'group:5555';
    const baseG = Date.parse('2026-09-01T04:00:00Z');
    engine.recordEvent({ scope: gScope, userId: 'u88', sender: '大明', text: '今天写代码头秃了', ts: baseG });
    engine.recordEvent({ scope: gScope, userId: 'u88', sender: '大明', text: '哈哈我们干脆叫它咖啡续命局', ts: baseG + 10_000 });
    engine.recordEvent({ scope: gScope, userId: 'u88', sender: '大明', text: '别哄我了说点真话，这架构是不是有点乱', ts: baseG + 20_000 });
    assert.equal(engine.getRelationalScript({ scope: gScope, uin: 'u88', nowMs: baseG + 30_000 }).adviceMode, 'direct');

    // 验证 buildPromptInjection 注入非主人相处分寸
    const injected = engine.buildPromptInjection({
      scope: gScope,
      query: '这代码怎么改',
      speakerId: 'u88',
      nowMs: baseG + 40_000,
    });
    assert.ok(injected.includes('相处分寸·大明'));
    assert.ok(injected.includes('偏直给坦诚'));

    // 验证 consolidateMemberAsync 跨 2 天汇入 script_signals 真实落盘
    const mockAux = {
      chatJson: async () => ({
        summary: '大明是务实程序员，习惯直来直去讨论技术问题。',
        tags: ['程序员', '直爽'],
        script_signals: { playMode: 'light_tease', distanceTier: 'respectful' },
      }),
    };
    const profRes1 = await engine.consolidateMemberAsync({
      scope: gScope,
      uin: 'u88',
      semanticAux: mockAux,
      nowMs: baseG + 60_000,
    });
    assert.equal(profRes1.ok, true);
    assert.equal(engine.getRelationalScript({ scope: gScope, uin: 'u88', nowMs: baseG + 60_000 }).playMode, 'polite');

    const profRes2 = await engine.consolidateMemberAsync({
      scope: gScope,
      uin: 'u88',
      semanticAux: mockAux,
      nowMs: baseG + 25 * 3600_000,
    });
    assert.equal(profRes2.ok, true);
    const mergedScript = engine.getRelationalScript({ scope: gScope, uin: 'u88', nowMs: baseG + 25 * 3600_000 });
    assert.equal(mergedScript.playMode, 'light_tease');
    assert.equal(mergedScript.distanceTier, 'respectful');

    // 验证夜间睡眠蒸馏器抽取 lore_seeds（人类呼应入库，Bot 自说自话拦截）
    const dual2 = openDualDatabases(path.join(tmpDir, 'memory-store'));
    try {
      const sleepRes = await runSleepLlmDistillation({
        rootDir: path.join(tmpDir, 'memory-store'),
        shadowDb: dual2.shadowDb,
        runtimeDb: dual2.runtimeDb,
        scope: 'group:qq:5555',
        nowMs: baseG + 3600_000,
        semanticAux: {
          chatJson: async () => ({
            facts: [],
            lore_seeds: [
              {
                cue_key: '咖啡续命局',
                origin_summary: '大明写代码头秃时自嘲开咖啡续命局',
                metaphor_hint: '加班写代码时轻巧问一句今晚开不开续命局',
                human_reciprocated: true,
              },
              {
                cue_key: '单方面烂梗',
                origin_summary: 'Bot 自己说没人理的梗',
                human_reciprocated: false,
              },
            ],
          }),
        },
      });
      assert.equal(sleepRes.ok, true);
      assert.equal(sleepRes.loreSeedsAdded, 1);
      const gLore = engine.listPrivateLore({ scope: gScope });
      assert.equal(gLore.length, 1);
      assert.equal(gLore[0].cue_key, '咖啡续命局');
      assert.equal(gLore[0].stage, 'seed');
    } finally {
      dual2.checkpointAndClose();
    }
  } finally {
    engine.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

console.log(`[test-relational-lore-and-chime] 全部 ${passed} 项断言通过 ✓`);
