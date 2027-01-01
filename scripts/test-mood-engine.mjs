/**
 * 模块 E 专项单测：双时间尺度情感动力学引擎（5 道数学防线 + 修复闭环 + 共情接管 + 7天冷落防黑化 + 群聊隔离）
 * 运行：node --test scripts/test-mood-engine.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createInitialMoodState,
  evolveMoodState,
  applyMoodEvent,
  buildMoodPromptHint,
  build24hMoodTimeline,
  resolveSurfShareAction,
  getMoodBehaviorModulation,
  classifyOwnerPrivateTextMoodEvent,
  computeLongingRaw,
  createMoodEngineController,
} from '../src/autonomy/mood-engine.js';

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);

test('M1: 防线 1 — 边际递减饱和与连发习惯化（15 次连续摸头绝不爆表 <= 0.65）', () => {
  let s = createInitialMoodState(T0);
  for (let i = 0; i < 15; i += 1) {
    // 间隔 4 分钟跳过 3m 冷却，连续触发 15 次摸头
    const res = applyMoodEvent(s, { type: 'pet_headpat', nowMs: T0 + (i + 1) * 4 * 60_000 });
    s = res.state;
  }
  assert.ok(s.E_warm <= 0.65, `15 次连续摸头 E_warm=${s.E_warm} 超过 0.65`);
  assert.ok(s.M <= 0.85, `慢变量情绪底色 M=${s.M} 超过上限`);
});

test('M2: 防线 2 & 3 — 差异化半衰期 + 8 小时睡眠非对称滤波（清疲惫/小气，留 79% 余韵）', () => {
  let s = createInitialMoodState(T0);
  s.F = 0.80;
  s.E_sulk = 0.60;
  s.E_griev = 0.50;
  s.G = 0.80;
  s.afterglowReason = '昨晚深聊的暖意';

  const afterSleep = evolveMoodState(s, { nowMs: T0 + 8 * 3_600_000, isSleeping: true });
  // 8h 睡眠：疲惫显著清除 (~85%)，小气/委屈基本清零，跨日余韵 G 保留 ~79% (0.80 * 0.5^(8/24) ≈ 0.635)
  assert.ok(afterSleep.F < 0.20, `睡后疲惫 F=${afterSleep.F} 未充分清除`);
  assert.ok(afterSleep.E_sulk < 0.05, `睡后小气 E_sulk=${afterSleep.E_sulk} 未清零`);
  assert.ok(afterSleep.E_griev < 0.05, `睡后委屈 E_griev=${afterSleep.E_griev} 未清零`);
  assert.ok(afterSleep.G >= 0.55 && afterSleep.G <= 0.70, `睡后余韵 G=${afterSleep.G} 应保留约 79%`);
});

test('M3: 防线 4 — Hill 思念曲线与超 36h 尊严自稳冷却（绝不退化为舔狗或无限焦虑）', () => {
  const l4 = computeLongingRaw(4);
  const l24 = computeLongingRaw(24);
  const l48 = computeLongingRaw(48);
  const l72 = computeLongingRaw(72);
  assert.ok(l24 > l4, `24h 思念 (${l24}) 应高于 4h (${l4})`);
  assert.ok(l48 < l24, `48h 尊严冷却 (${l48}) 应低于 24h 峰值 (${l24})`);
  assert.ok(l72 <= 0.50 && l72 >= 0.42, `72h 思念 (${l72}) 应稳态收束于 ~0.474`);
});

test('M4: 防线 5 — 迟滞死区（0.35 触发 / 0.22 退出，防临界抖动）与 0 字节平稳静音', () => {
  const calm = createInitialMoodState(T0);
  assert.equal(calm.activeDominant, 'calm');
  assert.equal(buildMoodPromptHint(calm, { scope: 'owner_private' }), '');
  assert.equal(buildMoodPromptHint(calm, { scope: 'group' }), '');

  // 触发兴奋态
  const r1 = applyMoodEvent(calm, { type: 'surf_high_heat_hit', nowMs: T0 + 1000 });
  assert.equal(r1.state.activeDominant, 'excite');
  const hint = buildMoodPromptHint(r1.state, { scope: 'owner_private' });
  assert.ok(hint.length > 0 && hint.length <= 45, `提示句过长或为空: ${hint}`);
  assert.ok(!/\d/.test(hint), `Zone C 提示句严禁包含阿拉伯数字: ${hint}`);

  // 衰减到 0.28（介于退出线 0.22 与触发线 0.35 之间）-> 仍保持 excite 不抖动
  const mid = { ...r1.state, E_exc: 0.28, lastTickAtMs: T0 + 2000 };
  const kept = evolveMoodState(mid, { nowMs: T0 + 3000 });
  assert.equal(kept.activeDominant, 'excite');

  // 衰减到 0.18（低于 0.22 退出线）-> 平滑退出回 calm
  const low = { ...r1.state, E_exc: 0.18, lastTickAtMs: T0 + 2000 };
  const exited = evolveMoodState(low, { nowMs: T0 + 3000 });
  assert.equal(exited.activeDominant, 'calm');
});

test('M5: Zillmann 修复甜蜜反弹 + 损毁型敷衍拦截 + 24h 反创伤绑定衰减', () => {
  let s = createInitialMoodState(T0);
  // 抓包热聊跑路 -> 轻微气鼓鼓
  s = applyMoodEvent(s, { type: 'scene_midchat_phubbing', nowMs: T0 + 60_000 }).state;
  assert.ok(s.E_sulk >= 0.30);

  // 1) 损毁型回应（“至于吗烦不烦”）-> 绝不触发甜蜜反弹，反而加深委屈
  const badRes = applyMoodEvent(s, {
    type: 'chat_praise_or_comfort',
    damagedTone: true,
    sincereAck: false,
    warmComfort: false,
    nowMs: T0 + 120_000,
  });
  assert.equal(badRes.repairResult?.repaired, false);
  assert.ok(badRes.state.E_griev > s.E_griev);

  // 2) 真诚哄好 -> 负向卸压 + 甜蜜反弹 + 跨日余韵植入
  const goodRes = applyMoodEvent(s, {
    type: 'chat_praise_or_comfort',
    sincereAck: true,
    warmComfort: true,
    nowMs: T0 + 180_000,
  });
  assert.equal(goodRes.repairResult?.repaired, true);
  assert.ok(goodRes.state.E_sulk < s.E_sulk * 0.4);
  assert.ok(goodRes.state.G > s.G);
  assert.ok(goodRes.state.E_warm > s.E_warm);

  // 3) 24h 内多次冷落再哄 (k>=3) -> 反创伤绑定衰减 rhoGuard 显著下降
  let loopState = createInitialMoodState(T0);
  const rhos = [];
  for (let i = 0; i < 4; i += 1) {
    const tBase = T0 + (i + 1) * 70 * 60_000;
    loopState = applyMoodEvent(loopState, { type: 'scene_midchat_phubbing', nowMs: tBase }).state;
    const rep = applyMoodEvent(loopState, {
      type: 'chat_praise_or_comfort',
      sincereAck: true,
      warmComfort: true,
      nowMs: tBase + 60_000,
    });
    loopState = rep.state;
    rhos.push(rep.repairResult?.rhoGuard ?? 1);
  }
  assert.ok(rhos[3] < rhos[0], `反创伤绑定衰减未生效: ${JSON.stringify(rhos)}`);
});

test('M6: P0 共情接管与怨气化软过渡窗 (mixed_soften) + 7 天冷落防黑化底线 + 群聊严格隔离', () => {
  let s = createInitialMoodState(T0);
  s = applyMoodEvent(s, { type: 'scene_sleep_bust', nowMs: T0 + 10_000 }).state;
  assert.ok(s.E_sulk >= 0.30);

  // 立刻察觉主人情绪低落乏力 -> 触发 mixed_soften 心软过渡，而非继续阴阳怪气
  s = applyMoodEvent(s, { type: 'owner_mood_distressed', nowMs: T0 + 20_000 }, { ownerDistressed: true }).state;
  assert.equal(s.activeDominant, 'mixed_soften');
  const privHint = buildMoodPromptHint(s, { scope: 'owner_private', nowMs: T0 + 20_000 });
  const grpHint = buildMoodPromptHint(s, { scope: 'group', nowMs: T0 + 20_000 });
  assert.ok(privHint.includes('心疼'));
  assert.equal(grpHint, '', '群聊严禁泄露主人私密低落或小气过渡态');

  // 7 天持续冷落压力测试 -> 严守防黑化底线 (M > -0.35, A_sec >= 0.28)
  let cold = createInitialMoodState(T0);
  for (let d = 1; d <= 7; d += 1) {
    cold = evolveMoodState(cold, { nowMs: T0 + d * 24 * 3_600_000, isSleeping: false });
    cold = applyMoodEvent(cold, { type: 'chat_cold_brushoff', nowMs: T0 + d * 24 * 3_600_000 + 60_000 }).state;
  }
  assert.ok(cold.M > -0.35, `7天冷落后 M=${cold.M} 跌破防黑化底线 -0.35`);
  assert.ok(cold.A_sec >= 0.28, `7天冷落后 A_sec=${cold.A_sec} 跌破自尊保护底线 0.28`);

  // 控制器持久化 + 重置平稳 + 0-Token 文本分类校验
  const kvMap = new Map();
  const ctrl = createMoodEngineController({
    repo: { getKv: (k) => kvMap.get(k), setKv: (k, v) => kvMap.set(k, v) },
  });
  ctrl.emitEvent({ type: 'surf_high_heat_hit', nowMs: T0 });
  assert.equal(ctrl.getSnapshot(T0).dominant, 'excite');
  assert.equal(getMoodBehaviorModulation(ctrl.getState(), T0).proactiveMult, 1.2);
  ctrl.resetToCalm(T0 + 1000);
  assert.equal(ctrl.getSnapshot(T0 + 1000).dominant, 'calm');
  assert.equal(classifyOwnerPrivateTextMoodEvent('对不起刚才在开会，抱抱你别生气', { inFriction: true })?.sincereAck, true);
});

test('M7: 事件冷却真实生效（防连发误叠）+ 24h 因果轨迹采样 + 心情驱动冲浪裁判', () => {
  // 1) chat_active_reply 冷却 10 分钟：2 分钟内连发 5 次，第 2~5 次必须被冷却拦下
  let s = createInitialMoodState(T0);
  const first = applyMoodEvent(s, { type: 'chat_active_reply', nowMs: T0 + 10_000 }).state;
  const eExcAfter1 = first.E_exc;
  let cur = first;
  for (let i = 1; i <= 4; i += 1) {
    cur = applyMoodEvent(cur, { type: 'chat_active_reply', nowMs: T0 + 10_000 + i * 20_000 }).state;
  }
  assert.ok(cur.E_exc <= eExcAfter1, `chat_active_reply 10m 冷却未生效：首次 ${eExcAfter1} -> 连发后 ${cur.E_exc}`);

  // 2) 24h 真实因果轨迹与 24 颗小时变化球结构完整性
  const tl = build24hMoodTimeline(cur, T0 + 2 * 3_600_000);
  assert.ok(tl.points.length >= 1);
  assert.equal(tl.hourlyOrbs.length, 24);
  assert.equal(tl.hourlyOrbs[23].isCurrent, true);

  // 3) 统一冲浪裁判：疲惫态不兴奋甩图；雀跃态自然触发 excited_share
  const fatigued = { ...createInitialMoodState(T0), F: 0.72, activeDominant: 'fatigue' };
  assert.notEqual(resolveSurfShareAction(fatigued, { resonance: 0.9, isFocusWatch: true }).action, 'excited_share');
  const excited = { ...createInitialMoodState(T0), E_exc: 0.52, activeDominant: 'excite' };
  assert.equal(resolveSurfShareAction(excited, { resonance: 0.55, isFocusWatch: false }).action, 'excited_share');
});
