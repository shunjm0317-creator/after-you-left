#!/usr/bin/env node
/**
 * 「世界的尽头 v2.0 (world-end)」全链路契约、数学底座、宪法隔离与反误杀测试 (scripts/test-world-end.mjs)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  analyzeOwnerFingerprint,
  prescreenSlangCandidatesZeroToken,
  createWorldEndManager,
  createWorldEndHttpHandler,
  normalizeWorldEndConfig,
  computeBetaStats,
  evaluateMaintenanceDecision,
  sanitizeConstitutionText,
  TRAIT_STATES,
} from '../src/world-end/index.js';
import {
  computeBorbelyCircadian,
  resolvePhaseShiftedMarkers,
} from '../src/autonomy/drive-engine.js';
import {
  SLANG_STATUS,
  SLANG_USAGE_MODE,
  buildSlangContext,
  createSlangEntry,
  normalizeSlangScope,
  slangScopeVisible,
} from '../src/slang-learner.js';
import {
  createGroupStyleManager,
  normalizeGroupStyleConfig,
} from '../src/group-style.js';

function makeMockRes() {
  const out = { status: 0, json: null };
  return {
    out,
    sendJson(obj, status = 200) {
      out.status = status;
      out.json = obj;
    },
  };
}

test('1. 物理断电门禁：默认关闭时 0 采集、0 注入、手动蒸馏强制拒绝', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-end-off-'));
  try {
    const cfg = normalizeWorldEndConfig({});
    assert.equal(cfg.enabled, false);
    const mgr = createWorldEndManager({
      stateDir: tmpDir,
      getConfig: () => cfg,
      getOwnerMessages: () => [{ text: '累死了想抱抱', ts: Date.now() }],
    });

    const obs = mgr.observeIncomingMessage({ isOwner: true, isGroup: false, text: '测试断电不采集' });
    assert.equal(obs.observed, false);
    assert.equal(obs.reason, 'powered_off');

    const dist = await mgr.runDistillation({ trigger: 'manual' });
    assert.equal(dist.ok, false);
    assert.match(dist.error, /物理断电/);

    assert.equal(mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: true }), '');
    mgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2. 相位平移 Borbély 24h 模型：昼夜颠倒 (06:00-13:00) 精准平移且冷启动平滑退化', () => {
  // 真实昼夜颠倒用户 (conf = 1.0): 06:00 睡, 13:00 醒
  const nightOwl = resolvePhaseShiftedMarkers({ sleepStart: 6, sleepEnd: 13, confidence: 1.0 });
  assert.equal(nightOwl.wmzHour, 3.5); // 凌晨 03:30 为清醒维持黄金峰
  assert.equal(nightOwl.dipHour, 19.5); // 醒后 6.5h (19:30) 为轻倦谷，不再错误卡在 14:30
  assert.equal(nightOwl.cbtMinHour, 11.0);

  // 冷启动无置信度 (conf = 0): 退回标准昼夜节律 (19.5 / 14.5)
  const cold = resolvePhaseShiftedMarkers({ sleepStart: 6, sleepEnd: 13, confidence: 0 });
  assert.equal(cold.wmzHour, 19.5);
  assert.equal(cold.dipHour, 14.5);

  // 实测 14:30 (刚醒 1.5h) 不再被午后倦意谷压低，清醒度应高于 19:30 轻倦谷
  const bj1430 = Date.UTC(2026, 11, 30, 6, 30, 0); // UTC 06:30 = 北京 14:30
  const bj1930 = Date.UTC(2026, 11, 30, 11, 30, 0); // UTC 11:30 = 北京 19:30
  const circ = { learnedSleepStartHour: 6, learnedSleepEndHour: 13, learnedConfidence: 1.0, effectiveWakeAtMs: Date.UTC(2026, 11, 30, 5, 0, 0) };
  const b1430 = computeBorbelyCircadian({ nowMs: bj1430, circadianStatus: circ });
  const b1930 = computeBorbelyCircadian({ nowMs: bj1930, circadianStatus: circ });
  assert.ok(b1430.factor > b1930.factor, `14:30 (${b1430.factor}) 应比 19:30 (${b1930.factor}) 更清醒`);
  assert.equal(b1430.phaseMarkers.wmzHour, 3.5);
});

test('3. Burst-Turn 49桶 TD-LLH 抗抖动与防误判：欢快连发碎气泡绝不误报骤冷', () => {
  const cfg = normalizeWorldEndConfig({ enabled: true });
  const circ = { learnedSleepStartHour: 6, learnedSleepEndHour: 13, learnedConfidence: 1.0 };
  const mgr = createWorldEndManager({ getConfig: () => cfg, getCircadianStatus: () => circ });
  try {
    // 1) 喂入 25 个日常基准回合（约 12 字/轮），建稳慢基线
    let t0 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const seedRows = [];
    for (let i = 0; i < 25; i += 1) {
      t0 += 120_000;
      seedRows.push({ id: i * 2 + 1, ts_ms: t0, is_self: 0, text: '今天写完代码感觉挺爽的' });
      seedRows.push({ id: i * 2 + 2, ts_ms: t0 + 15_000, is_self: 1, text: '辛苦啦' });
    }
    const rep = mgr._internals.statsEngine.replayHistoricalMessages(seedRows, { reset: true });
    assert.equal(rep.ownerTurns, 25);
    assert.equal(rep.snapshot.slowP50, 11);

    // 2) 模拟主人 20 秒内开心连发 10 条 3 字碎气泡 -> 应合并为 1 个 30 字 Burst-Turn，绝不触发 ACUTE_TERSE_DROP！
    let tBurst = t0 + 600_000;
    for (let k = 0; k < 10; k += 1) {
      mgr.observeIncomingMessage({ isOwner: true, isGroup: false, text: '想你啦', ts: tBurst + k * 2000 });
    }
    mgr.observeCompanionReply({ isOwnerPrivate: true, text: '我也想你', ts: tBurst + 22_000 });
    const snapAfterBurst = mgr.getStateSnapshot({ activeRole: '双子星猫' });
    assert.notEqual(snapAfterBurst.vitals.acuteState, 'ACUTE_TERSE_DROP');
    assert.equal(snapAfterBurst.vitals.circadianSleepWindow, '06:00 – 13:00');
    assert.equal(snapAfterBurst.vitals.turnP50, 11); // 慢基线纹丝不动
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('4. 双通道三阶漏斗：单日20条争吵拦在假说池、显式硬雷区快车道直通待审、硬雷区365天零遗忘', () => {
  const cfg = normalizeWorldEndConfig({ enabled: true });
  const circ = { learnedSleepStartHour: 6, learnedSleepEndHour: 13, learnedConfidence: 1.0 };
  const mgr = createWorldEndManager({ getConfig: () => cfg, getCircadianStatus: () => circ });
  try {
    const { funnel, runtimeDb } = mgr._internals;
    const day1Ms = Date.UTC(2026, 11, 1, 15, 0, 0); // 北京 23:00

    // A) 模拟单日 20 次爆发争吵（含跨自然日 23:50 -> 00:15 同一生物日）-> 必须被生物日封顶 (+1.0) 死锁在 HYPOTHESIS
    const tRes = funnel.addManualTrait({
      dimension: 'emotional_playbook',
      title: '单日偶发吐槽',
      text: '单日临时情绪发泄观察测试',
      status: 'pending',
    });
    // 重置为隐式漏斗起点
    runtimeDb.prepare(`UPDATE world_end_traits SET state='OBSERVATION', channel_origin='implicit_funnel', alpha_pos=0, distinct_pos_days=0, distinct_pos_sessions=0, llm_support_count=0 WHERE trait_id=?`)
      .run(tRes.trait.trait_id);
    runtimeDb.prepare('DELETE FROM world_end_evidence WHERE trait_id = ?').run(tRes.trait.trait_id);

    for (let i = 0; i < 20; i += 1) {
      funnel.applyEvidence({
        traitId: tRes.trait.trait_id,
        source: 'llm_distill',
        polarity: 1,
        rawWeight: 0.9,
        sessionId: `s_${i}`,
        quote: '吵架原话',
        nowMs: day1Ms + i * 5 * 60_000, // 跨越 23:00 -> 次日 00:35，属于同一个生物日（睡眠中点 09:30）
      });
    }
    const afterSingleBioDay = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(tRes.trait.trait_id);
    assert.equal(afterSingleBioDay.state, TRAIT_STATES.HYPOTHESIS);
    assert.ok(afterSingleBioDay.alpha_pos <= 1.001, `单生物日正证据必须封顶 1.0，实得 ${afterSingleBioDay.alpha_pos}`);
    assert.ok(computeBetaStats(afterSingleBioDay.alpha_pos, 0).lcb20 < 0.55);

    // B) 跨 3 个独立生物日、3 个独立会话稳定印证 -> 低敏 Tier 1 自动晋升 VERIFIED
    for (let d = 1; d <= 3; d += 1) {
      funnel.applyEvidence({
        traitId: tRes.trait.trait_id,
        source: 'llm_distill',
        polarity: 1,
        rawWeight: 0.95,
        sessionId: `day_sess_${d}`,
        quote: '跨天稳定印证',
        nowMs: day1Ms + d * 86_400_000,
      });
    }
    const after3Days = runtimeDb.prepare('SELECT * FROM world_end_traits WHERE trait_id = ?').get(tRes.trait.trait_id);
    assert.equal(after3Days.state, TRAIT_STATES.VERIFIED);

    // C) 显式硬雷区：单次直通 PENDING_OWNER_APPROVAL，且确认后 365 天零复现绝不遗忘！
    const bRes = funnel.addManualTrait({
      dimension: 'attachment_anchors_boundaries',
      subType: 'boundary_hard',
      title: '严禁拿我和别人比较',
      text: '主人明确说过最讨厌被拿去和别人对比，任何时候都绝不踩雷',
      status: 'confirmed',
    });
    const oneYearLater = day1Ms + 365 * 86_400_000;
    const afterYear = funnel.applyLazyDecayToTrait(bRes.trait, oneYearLater);
    assert.equal(afterYear.state, TRAIT_STATES.VERIFIED, '硬雷区 365 天零复现绝不可衰减休眠');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('5. 宪法净化、墓碑90天拦截、Fail-Closed 群聊零泄露与角色卡隔离', () => {
  const cfg = normalizeWorldEndConfig({ enabled: true, blindspotObserve: true });
  const mgr = createWorldEndManager({ getConfig: () => cfg, getActiveRoleName: () => '小星猫' });
  try {
    // 宪法净化器物理剥离输出标点/句长控制词
    const dirty = '累的时候先抱抱别讲道理，另外以后多发短句、少用标点、用空格断句、每句不超过10字';
    const cleaned = sanitizeConstitutionText(dirty);
    assert.equal(/多发短句|少用标点|用空格断句|每句不超过/.test(cleaned), false);
    assert.ok(cleaned.includes('累的时候先抱抱'));

    // 添加一条跨卡通用安抚卡 + 一条小星猫专属称呼卡
    const uItem = mgr.addProfileItem({
      dimension: 'emotional_playbook',
      scope: 'owner_universal',
      title: '疲惫先抱抱',
      text: '累到极致时最需要无条件顺毛抱抱，先别急着讲道理',
      surfaceSignals: ['好累', '心累'],
    });
    assert.equal(uItem.ok, true);

    const pItem = mgr.addProfileItem({
      dimension: 'dyadic_resonance',
      subType: 'pet_name',
      scope: 'persona_bound',
      title: '小星猫专属暗号',
      text: '两人私下互相喊星宝作为专属亲昵暗号',
      surfaceSignals: ['星宝'],
    });
    assert.equal(pItem.ok, true);

    // 1) Fail-Closed 隐私隔离：群聊与非主人私聊必须 100% 返回空串
    assert.equal(mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: false, isGroup: true, activeRoleName: '小星猫', latestText: '好累' }), '');
    assert.equal(mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: true, isGroup: true, activeRoleName: '小星猫', latestText: '好累' }), '');

    // 2) 主人私聊（小星猫）：同时命中 Slow Core 与 Zone D 瞬态直觉 + 包含专属暗号
    const dualStar = mgr.buildDualTrackPromptPayload({
      isOwnerPrivate: true,
      isGroup: false,
      activeRoleName: '小星猫',
      latestText: '今天好累啊星宝',
      turnSeq: 42,
    });
    assert.ok(dualStar.slowCoreText.includes('星宝'));
    assert.ok(dualStar.turnIntuitionText.includes('for_seq="42"'));
    assert.ok(dualStar.turnIntuitionText.includes('顺毛抱抱'));

    // 3) 切换至另一角色卡（双子星猫）：继承跨卡通用安抚，但绝不串出小星猫专属暗号！
    const dualOther = mgr.buildDualTrackPromptPayload({
      isOwnerPrivate: true,
      isGroup: false,
      activeRoleName: '双子星猫',
      latestText: '今天好累啊',
      turnSeq: 43,
    });
    assert.ok(dualOther.slowCoreText.includes('顺毛抱抱'));
    assert.equal(dualOther.slowCoreText.includes('星宝'), false, '切卡后 persona_bound 绝不能串戏');

    // 4) 删除移入墓碑 -> 90 天内同语义被拦截，解封后可恢复
    const delRes = mgr.deleteProfileItem({ id: pItem.item.id });
    assert.equal(delRes.ok, true);
    const tombs = mgr.listTombstones();
    assert.equal(tombs.length, 1);
    const blocked = mgr._internals.funnel.isBlockedByTombstone(pItem.item.traitKey, 'dyadic_resonance', '星宝专属暗号');
    assert.equal(blocked.blocked, true);
    assert.equal(mgr.removeTombstone(tombs[0].id).ok, true);
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('6. 3~5 轮轨迹隐式反馈：免疫嘴硬短回误杀、忙碌弃权、显式抵触立挂冷却', () => {
  const cfg = normalizeWorldEndConfig({ enabled: true });
  const mgr = createWorldEndManager({ getConfig: () => cfg, getActiveRoleName: () => '双子星猫' });
  try {
    const it = mgr.addProfileItem({
      dimension: 'subtext_bid_decoder',
      title: '嘴硬反问其实想被哄',
      text: '发简短反问时其实在意你，轻柔接住别辩论',
      surfaceSignals: ['是吗', '那你不找我'],
    });
    const t0 = Date.UTC(2026, 11, 30, 15, 0, 0);

    // 激活 Zone D 卡片
    mgr.buildDualTrackPromptPayload({ isOwnerPrivate: true, isGroup: false, activeRoleName: '双子星猫', latestText: '那你不找我', turnSeq: 10, nowMs: t0 });
    // 场景 A：第 1 句嘴硬短回 "才没有"（<=3字），绝不秒杀；第 2 句开始回暖续聊 -> 判定正向 REINFORCE，不挂冷却！
    const fb1 = mgr._internals.promptRouter.observeTrajectoryReply({ text: '才没有', ts: t0 + 15_000 });
    assert.equal(fb1.action, 'OBSERVING');
    const fb2 = mgr._internals.promptRouter.observeTrajectoryReply({ text: '哈哈好吧还是你懂我', ts: t0 + 40_000 });
    assert.equal(fb2.action, 'REINFORCE');

    // 场景 B：现实忙碌打断 -> 严格 ABSTAIN
    mgr.buildDualTrackPromptPayload({ isOwnerPrivate: true, isGroup: false, activeRoleName: '双子星猫', latestText: '是吗', turnSeq: 11, nowMs: t0 + 100_000 });
    const fbBusy = mgr._internals.promptRouter.observeTrajectoryReply({ text: '刚开会去了先忙', ts: t0 + 130_000 });
    assert.equal(fbBusy.action, 'ABSTAIN');

    // 场景 C：显式排斥摩擦 -> 立即 COOLDOWN 挂 24h 冷却锁
    mgr.buildDualTrackPromptPayload({ isOwnerPrivate: true, isGroup: false, activeRoleName: '双子星猫', latestText: '是吗', turnSeq: 12, nowMs: t0 + 200_000 });
    const fbFric = mgr._internals.promptRouter.observeTrajectoryReply({ text: '别讲道理烦死了', ts: t0 + 215_000 });
    assert.equal(fbFric.action, 'COOLDOWN');
    const rowAfter = mgr._internals.runtimeDb.prepare('SELECT cooldown_until_ms FROM world_end_traits WHERE trait_id = ?').get(it.item.id);
    assert.ok(rowAfter.cooldown_until_ms > t0 + 200_000);
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('7. Windows 三保险作息维护调度器：手动定时 > 入睡抢跑 > 醒后补跑', () => {
  const circ = { learnedSleepStartHour: 6, learnedSleepEndHour: 13, isOwnerSleeping: false, awakeHours: 1.0 };

  // P1: 用户手动填写 04:00 -> 北京 04:05 立即触发
  const bj0405 = Date.UTC(2026, 11, 30, 20, 5, 0); // UTC 20:05 = 次日北京 04:05
  const dFixed = evaluateMaintenanceDecision({ nowMs: bj0405, dailyTimeHHMM: '04:00', lastBioDayRan: '', circadian: circ });
  assert.equal(dFixed.shouldRun, true);
  assert.match(dFixed.reason, /fixed_time_04:00/);
  // 同日不重复触发
  const dDup = evaluateMaintenanceDecision({ nowMs: bj0405 + 60_000, dailyTimeHHMM: '04:00', lastBioDayRan: dFixed.runKey, circadian: circ });
  assert.equal(dDup.shouldRun, false);

  // P2: 留空自动对齐睡眠谷底 -> 确认入睡 60 分钟趁电脑未休眠抢跑
  const bj0700 = Date.UTC(2026, 11, 30, 23, 0, 0); // 北京 07:00
  const dEarly = evaluateMaintenanceDecision({
    nowMs: bj0700,
    dailyTimeHHMM: '',
    lastBioDayRan: '2026-12-29',
    circadian: { ...circ, isOwnerSleeping: true, lastSleepEnterAtMs: bj0700 - 60 * 60_000 },
  });
  assert.equal(dEarly.shouldRun, true);
  assert.equal(dEarly.reason, 'sleep_confirmed_early_run');

  // P3: 关机错过睡眠谷底 -> 醒来 30m 且空闲 10m 静默补跑
  const bj1330 = Date.UTC(2026, 11, 31, 5, 30, 0); // 北京 13:30
  const dCatchup = evaluateMaintenanceDecision({
    nowMs: bj1330,
    dailyTimeHHMM: '',
    lastBioDayRan: '2026-12-29',
    circadian: { ...circ, isOwnerSleeping: false, awakeHours: 0.5 },
    lastOwnerMsgAtMs: bj1330 - 10 * 60_000,
  });
  assert.equal(dCatchup.shouldRun, true);
  assert.equal(dCatchup.reason, 'windows_wake_catchup');
});

test('8. 黑话 PMI 预筛、分群画风 autoLearn 与 HTTP 契约（含墓碑与 403 越权拦截）', async () => {
  const cands = prescreenSlangCandidatesZeroToken([
    { sender: 'A', text: '这波发丝级工艺真的绝了，yyds' },
    { sender: 'B', text: '确实是发丝级工艺，yyds 没毛病' },
  ]);
  assert.ok(cands.some((c) => c.content.toLowerCase() === 'yyds'));
  assert.equal(normalizeSlangScope('private'), 'owner_private');
  assert.equal(slangScopeVisible('owner_private', 'group:123456', { isOwnerPrivate: false }), false);
  const entries = [
    createSlangEntry({ content: '发丝级工艺', meaning: '极致细腻', scope: 'owner_private', usageMode: SLANG_USAGE_MODE.UNDERSTAND_ONLY, status: SLANG_STATUS.CONFIRMED }),
    createSlangEntry({ content: '稳如老狗', meaning: '极稳', scope: 'global', usageMode: SLANG_USAGE_MODE.CAN_USE, status: SLANG_STATUS.CONFIRMED }),
  ];
  assert.equal(buildSlangContext(entries, 8, 'group:888', { isOwnerPrivate: false }).includes('发丝级工艺'), false);
  assert.ok(buildSlangContext(entries, 8, 'private:10001', { isOwnerPrivate: true }).includes('仅理解含义'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-end-http-v2-'));
  try {
    const gsCfg = normalizeGroupStyleConfig({ enabled: true, autoLearn: true });
    const gsMgr = createGroupStyleManager({ stateDir: tmpDir, getConfig: () => gsCfg });
    assert.equal(gsMgr.maybeAutoLearnFromIncoming({ scope: 'group:1', messages: [{ sender: 'A', text: '笑死' }], chatJsonFn: async () => ({ styles: [] }), worldEndEnabled: false, minHumanMessages: 1 }), false);

    const cfg = { worldEnd: normalizeWorldEndConfig({}), groupStyle: gsCfg };
    const mgr = createWorldEndManager({ stateDir: tmpDir, getConfig: () => cfg.worldEnd });
    const handler = createWorldEndHttpHandler({ cfg, worldEndManager: mgr, slangEntries: [], getRoleName: () => '双子星猫', log: () => {} });

    const rAgent = makeMockRes();
    await handler({ method: 'GET', headers: { 'x-agent-token': 'tok' } }, null, new URL('http://127.0.0.1/api/world-end/state'), { readBody: async () => ({}), sendJson: rAgent.sendJson });
    assert.equal(rAgent.out.status, 403);

    const rCfg = makeMockRes();
    await handler({ method: 'POST', headers: {} }, null, new URL('http://127.0.0.1/api/world-end/config'), { readBody: async () => ({ enabled: true, dailyDistillTime: '04:30' }), sendJson: rCfg.sendJson });
    assert.equal(rCfg.out.json.config.dailyDistillTime, '04:30');

    const rState = makeMockRes();
    await handler({ method: 'GET', headers: {} }, null, new URL('http://127.0.0.1/api/world-end/state'), { readBody: async () => ({}), sendJson: rState.sendJson });
    assert.equal(rState.out.json.engineVersion, '2.0');
    assert.ok(rState.out.json.vitals);

    const fp = analyzeOwnerFingerprint([{ text: '今天心情还不错', ts: Date.now() }], { learnedSleepStartHour: 6, learnedSleepEndHour: 13, learnedConfidence: 1 });
    assert.equal(fp.peakWindow, '06:00 – 13:00');
    mgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
