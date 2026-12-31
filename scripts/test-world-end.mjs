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
  enforceThirdPersonPerspective,
  hasUnquotedFirstPerson,
  buildAnchorGoldenBatchesForSource,
  extractSourceMaskNames,
  scrubPartnerNames,
  resolveMoectFiles,
  deriveFriendlySourceLabel,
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
    assert.equal(rState.out.json.engineVersion, '3.0');
    assert.equal(rState.out.json.config.driftCompareIntervalDays, 7);
    assert.ok(rState.out.json.vitals);

    const fp = analyzeOwnerFingerprint([{ text: '今天心情还不错', ts: Date.now() }], { learnedSleepStartHour: 6, learnedSleepEndHour: 13, learnedConfidence: 1 });
    assert.equal(fp.peakWindow, '06:00 – 13:00');
    mgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('9. v3.0 微信 Moect 适配器：C 级硬隔离、导入即脱敏、独立基线 0 污染 QQ 49 桶', async () => {
  const cfg = normalizeWorldEndConfig({ enabled: true });
  const mgr = createWorldEndManager({ getConfig: () => cfg });
  try {
    const srcRes = mgr.sources.create({
      provider: 'wechat_moect',
      distillRole: 'anchor',
      label: '挚友历史导出',
      relationContext: 'close_friend',
    });
    assert.equal(srcRes.ok, true);
    assert.equal(srcRes.source.attributionTier, 'C');
    assert.equal(srcRes.source.allowProactiveHook, false);

    // 尝试 PATCH 强开微信抓包必须被物理锁拦截
    const patchRes = mgr.sources.update(srcRes.source.sourceId, { allowProactiveHook: true });
    assert.equal(patchRes.source.allowProactiveHook, false);

    const fakePhone = ['138', '1234', '5678'].join('');
    const fakeKey = ['sk', 'demo1234567890abcdef'].join('-');
    const baseSec = Math.floor(Date.UTC(2026, 10, 1, 14, 0, 0) / 1000);
    const syncRes = await mgr.sources.sync(srcRes.source.sourceId, {
      inlineMessages: [
        { server_id: 'm1', create_time: baseSec, is_sender: false, type: 'text', text: '最近咋样呀' },
        { server_id: 'm2', create_time: baseSec + 10, is_sender: true, type: 'text', text: `好累啊压力好大，验证码: 482910 手机号 ${fakePhone} 密钥 ${fakeKey}` },
        { server_id: 'm3', create_time: baseSec + 18, is_sender: true, type: 'text', text: '我最讨厌别人跟我讲大道理，每次安静陪着我就好了' },
        { server_id: 'm4', create_time: baseSec + 25, is_sender: true, type: 'emoji', text: '' },
      ],
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.inserted, 4);
    assert.ok(syncRes.baselineStats.ownerMsgs >= 2);

    // 验证脱敏落库
    const evRows = mgr._internals.runtimeDb.prepare('SELECT text_clean FROM world_end_ext_events WHERE source_id = ?').all(srcRes.source.sourceId);
    const joined = evRows.map((r) => r.text_clean).join('\n');
    assert.equal(joined.includes(fakePhone), false);
    assert.equal(joined.includes(fakeKey), false);
    assert.equal(joined.includes('482910'), false);
    assert.ok(joined.includes('[手机号已脱敏]'));
    assert.ok(joined.includes('[密钥已脱敏]'));

    // 验证 QQ 49 桶 0 污染
    const histRows = mgr._internals.runtimeDb.prepare('SELECT COUNT(*) AS c FROM world_end_stat_histograms WHERE effective_mass > 0').get();
    assert.equal(Number(histRows.c), 0, '微信导入严禁污染 QQ 49 桶直方图');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('10. v3.0 轨 A 一次性底色 Map-Reduce、跨源 universal 升级与 L2 情绪密码编译入 0-Token 雷达', async () => {
  const cfg = normalizeWorldEndConfig({ enabled: true });
  const modulesCalled = [];
  const mgr = createWorldEndManager({
    getConfig: () => cfg,
    chatJsonFn: async ({ usageModule }) => {
      modulesCalled.push(usageModule);
      return {
        traits: [
          {
            layer: 'L1_IDENTITY',
            dimension: 'dyadic_resonance',
            sub_type: 'interest',
            title: '深夜写代码喜欢听轻音乐',
            summary: '深夜专心做项目时偏爱听安静纯音乐',
            body: '写代码或者构思方案时喜欢开安静的纯音乐，此时不宜高频打断。',
            surface_signals: ['写代码', '轻音乐'],
            evidence_quote: '写代码听轻音乐最爽',
          },
        ],
        decoders: [
          {
            mood_state: 'tired_drained',
            text_micro_cues: ['电池见底', '人没了'],
            absence_cues: ['哈哈'],
            behavior_cues: ['深夜沉默'],
            effective_soothe: '先轻声抱抱顺毛，别追问工作进度',
            avoid_actions: '严禁长篇说教和催早睡',
            evidence_quote: '今天电池见底了人没了',
          },
        ],
      };
    },
  });

  try {
    const s1 = mgr.sources.create({ provider: 'wechat_moect', distillRole: 'anchor', label: '挚友A', relationContext: 'close_friend' }).source;
    const s2 = mgr.sources.create({ provider: 'wechat_moect', distillRole: 'anchor', label: '家人B', relationContext: 'family' }).source;
    const baseSec = Math.floor(Date.UTC(2026, 10, 5, 16, 0, 0) / 1000);
    for (const src of [s1, s2]) {
      await mgr.sources.sync(src.sourceId, {
        inlineMessages: [
          { server_id: `${src.sourceId}_1`, create_time: baseSec, is_sender: true, type: 'text', text: '晚上写代码听轻音乐最爽，今天电池见底了人没了' },
        ],
      });
    }

    const jobRes = await mgr.anchor.start({ sync: true });
    assert.equal(jobRes.ok, true);
    assert.equal(jobRes.job.status, 'completed');
    assert.ok(modulesCalled.every((m) => m === 'world_end_anchor'));

    // 跨 2 源应自动归并升级为 universal & crossSourceCnt >= 2，且落入待主人确认
    const snap = mgr.getStateSnapshot({});
    const ancTrait = snap.ownerProfile.find((t) => t.title.includes('轻音乐'));
    assert.ok(ancTrait);
    assert.equal(ancTrait.distillTrack, 'anchor');
    assert.equal(ancTrait.relationContext, 'universal');
    assert.ok(ancTrait.crossSourceCnt >= 2);
    assert.equal(ancTrait.state, TRAIT_STATES.PENDING_OWNER_APPROVAL);

    // 批准 L2 情绪密码 -> 自动编译进 0-Token 雷达并驱动 Zone D 瞬态直觉！
    const dec = snap.decoders.find((d) => d.moodState === 'tired_drained');
    assert.ok(dec);
    assert.equal(dec.state, 'PENDING_OWNER_APPROVAL');
    const upDec = mgr.anchor.updateDecoder(dec.id, { approve: true });
    assert.equal(upDec.ok, true);
    assert.equal(upDec.decoder.state, 'VERIFIED');

    const dual = mgr.buildDualTrackPromptPayload({
      isOwnerPrivate: true,
      isGroup: false,
      latestText: '哎今天电池见底了',
      turnSeq: 99,
    });
    assert.ok(dual.turnIntuitionText.includes('轻声抱抱顺毛'));
    // 群聊依然 Fail-Closed 0 泄露
    const groupDual = mgr.buildDualTrackPromptPayload({
      isOwnerPrivate: false,
      isGroup: true,
      latestText: '哎今天电池见底了',
      turnSeq: 100,
    });
    assert.equal(groupDual.turnIntuitionText, '');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('11. v3.0 轨 B 长期待办/心情与轨 C 7天定时底色对比：单次不改底色、连续多周期才推演化卡', async () => {
  const cfg = normalizeWorldEndConfig({ enabled: true, driftCompareIntervalDays: 7 });
  let driftCallCount = 0;
  const mgr = createWorldEndManager({
    getConfig: () => cfg,
    chatJsonFn: async ({ usageModule }) => {
      if (usageModule === 'world_end_rolling') {
        return {
          todos: [
            { op: 'ADD', title: '周末给相机清灰', detail: '镜头有点进灰打算周末处理', source_channel: 'qq_owner', priority: 'high', evidence_quote: '周末得给相机清灰' },
          ],
          mood: {
            dominant_mood: 'tired',
            mood_valence: -0.45,
            energy_level: 0.3,
            summary_text: '连着忙了一周有点乏，但提到摄影还是挺期待的',
            key_triggers: ['赶工', '相机清灰'],
          },
        };
      }
      if (usageModule === 'world_end_drift') {
        driftCallCount += 1;
        if (driftCallCount === 1) {
          return {
            overall_status: 'short_term_shift',
            mood_trend_summary: '近 7 天偏疲惫，短期偏移',
            live_shift_hint: '感觉你这几天好像挺累的，说话轻柔点多陪陪你',
            evolution_proposals: [],
          };
        }
        return {
          overall_status: 'evolution_candidate',
          mood_trend_summary: '连续周期更倾向早睡听播客',
          live_shift_hint: '最近作息好像慢慢变规整了',
          evolution_proposals: [
            {
              dimension: 'dyadic_resonance',
              title: '睡前转向听轻播客',
              summary: '连续两周睡前不再刷短视频改听播客',
              body: '最近两周睡前习惯稳定转向听轻松播客，不再刷高刺激短视频。',
            },
          ],
        };
      }
      return {};
    },
  });

  try {
    // 1) 轨 B 长期增量提取待办与心情日志
    const rollRes = await mgr.rolling.run({
      explicitOwnerTexts: [{ channel: 'qq_owner', text: '好累啊赶工一周了，周末得给相机清灰' }],
    });
    assert.equal(rollRes.ok, true);
    assert.equal(rollRes.todosAdded, 1);
    assert.equal(rollRes.journal.dominantMood, 'tired');

    // 2) 第 1 次 7 天对比：short_term_shift -> 绝不产出演化提案，只写 live_shift_hint 喂给 Zone D
    const d1 = await mgr.drift.runCompare({ intervalDays: 7, trigger: 'manual' });
    assert.equal(d1.ok, true);
    assert.equal(d1.report.overallStatus, 'short_term_shift');
    assert.equal(d1.proposalsCreated, 0);

    const dualWithShift = mgr.buildDualTrackPromptPayload({
      isOwnerPrivate: true,
      isGroup: false,
      latestText: '周末相机清灰弄完了没',
      turnSeq: 7,
    });
    assert.ok(dualWithShift.turnIntuitionText.includes('挺累的') || dualWithShift.turnIntuitionText.includes('相机清灰'));

    // 3) 第 2 次 7 天对比（连续第 2 周期 evolution_candidate）-> 达到 7d 门槛 (>=2)，产出 PENDING_OWNER_APPROVAL 演化提案！
    const d2 = await mgr.drift.runCompare({ intervalDays: 7, trigger: 'manual' });
    assert.equal(d2.ok, true);
    assert.equal(d2.report.consecutiveStreak, 2);
    assert.equal(d2.proposalsCreated, 1);
    const evoItem = mgr.getStateSnapshot({}).ownerProfile.find((t) => t.title.includes('轻播客'));
    assert.ok(evoItem);
    assert.equal(evoItem.state, TRAIT_STATES.PENDING_OWNER_APPROVAL);
    assert.equal(evoItem.distillTrack, 'anchor');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('12. 统一每日全景蒸馏：1 次联合调用融合 QQ/微信/今日抖音喜欢/具体 App 时长(抖音 vs B站)/近3天心情，并修正 video 娱乐统计', async () => {
  const cfg = normalizeWorldEndConfig({ enabled: true, driftCompareIntervalDays: 7 });
  const nowMs = Date.UTC(2026, 11, 31, 14, 0, 0);
  const capturedPrompts = [];

  const mgr = createWorldEndManager({
    getConfig: () => cfg,
    getOwnerMessages: () => [
      { id: 101, ts: nowMs - 180_000, isSelf: false, text: '今天写代码改完好几个 bug，周末要记得买胶卷' },
      { id: 102, ts: nowMs - 120_000, isSelf: true, text: '辛苦啦记得早点歇会儿' },
      { id: 103, ts: nowMs - 60_000, isSelf: false, text: '嗯晚上刷了会儿 B 站放松多了' },
    ],
    chatJsonFn: async ({ userPrompt, usageModule }) => {
      capturedPrompts.push({ usageModule, userPrompt });
      if (usageModule === 'world_end_panorama') {
        return {
          mood: {
            dominant_mood: 'tired',
            mood_valence: -0.25,
            energy_level: 0.4,
            summary_text: '白天高强度改代码偏累，晚上刷 B 站和抖音慢慢缓过来了',
            key_triggers: ['改bug', 'B站放松'],
          },
          todos: [
            { op: 'ADD', title: '周末买胶卷', detail: '拍照用', source_channel: 'qq_owner', priority: 'normal', evidence_quote: '周末要记得买胶卷' },
          ],
          ops: [
            {
              op: 'NEW',
              dimension: 'dyadic_resonance',
              sub_type: 'shared_topic',
              trait_key: 'dr.hobby.bilibili_over_douyin',
              scope: 'owner_universal',
              title: '更偏爱刷 B 站长视频放松',
              summary: '近期手机端 B 站时长显著高于抖音，常借长视频解压',
              body: '近期手机使用时长显示偏爱看 B 站长视频放松解压。',
              surface_signals: ['B站', '长视频'],
              evidence_quote: '晚上刷了会儿 B 站放松多了',
            },
          ],
        };
      }
      if (usageModule === 'world_end_drift') {
        return {
          overall_status: 'aligned',
          mood_trend_summary: '整体平稳',
          live_shift_hint: '',
          evolution_proposals: [],
        };
      }
      return {};
    },
    now: () => nowMs,
  });

  try {
    // 写入具体 App 时长（手机 B站 70m、抖音 25m；电脑 code 180m）
    mgr.rolling.recordDeviceUsageHourly({ deviceType: 'mobile', category: 'video', appKey: 'bilibili', deltaSec: 70 * 60, switchDelta: 2, nowMs });
    mgr.rolling.recordDeviceUsageHourly({ deviceType: 'mobile', category: 'video', appKey: '抖音', deltaSec: 25 * 60, switchDelta: 3, nowMs });
    mgr.rolling.recordDeviceUsageHourly({ deviceType: 'pc', category: 'code', appKey: 'code', deltaSec: 180 * 60, switchDelta: 1, nowMs });

    // 验证 getDeviceUsageSummary 完整保留具体 App 排行 & computeZeroTokenSpeechDiff 正确计入 video 娱乐时长
    const usageSum = mgr.rolling.getDeviceUsageSummary({ days: 7, nowMs });
    assert.equal(usageSum.mobileTopAppsMap.bilibili, 70);
    assert.equal(usageSum.mobileTopAppsMap['抖音'], 25);
    assert.equal(usageSum.pcTopAppsMap.code, 180);

    const diffCheck = mgr._internals.rollingAndDrift.computeZeroTokenSpeechDiff({ intervalDays: 7, nowMs });
    assert.equal(diffCheck.speechDiff.entertainmentMin, 95, 'video 类别必须计入 entertainmentMin，不再漏算');
    assert.equal(diffCheck.speechDiff.mobileTopAppsMin[0].app, 'bilibili');

    // 注入今日抖音喜欢/收藏情绪样本（哪怕只有 1 条未达 7 天去噪，也能帮今天全景蒸馏感知情绪氛围）
    mgr.setSameDayDouyinProvider(() => [
      { id: 'dy_today_1', kind: '喜欢', title: '深夜独处听雨声治愈剪辑', tsMs: nowMs - 300_000 },
    ]);

    // 单次调用唯一主入口 runDistillation()
    const res = await mgr.runDistillation({ trigger: 'manual', forceBatch: true, includeDriftIfDue: true });
    assert.equal(res.ok, true);
    assert.equal(res.mode, 'panorama');
    assert.equal(res.llmCalled, true);
    assert.equal(res.todosAdded, 1);
    assert.equal(res.addedCount, 1);
    assert.equal(res.journal.dominantMood, 'tired');
    assert.ok(res.driftReport, '到期时应在同一入口尾部无缝接力完成底色对比');

    const panPrompt = capturedPrompts.find((c) => c.usageModule === 'world_end_panorama');
    assert.ok(panPrompt, '必须走统一 world_end_panorama 单次联合调用');
    assert.ok(panPrompt.userPrompt.includes('bilibili(video) 70m'), '全景包必须包含手机具体 App 时长排行');
    assert.ok(panPrompt.userPrompt.includes('抖音(video) 25m'), '全景包必须区分抖音与 B 站时长');
    assert.ok(panPrompt.userPrompt.includes('深夜独处听雨声治愈剪辑'), '全景包必须包含今日抖音原始喜欢情绪样本');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('13. Moect 目录扫描自动跳过 resource-report.jsonl + 智能源名称提炼', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-moect-dir-'));
  try {
    const chatFile = path.join(tmpDir, 'demo_5603f196.json');
    const reportFile = path.join(tmpDir, 'resource-report.jsonl');
    const manifestFile = path.join(tmpDir, 'manifest.json');
    fs.writeFileSync(chatFile, '{"messages":[]}', 'utf8');
    fs.writeFileSync(reportFile, '{"status":"ok"}\n', 'utf8');
    fs.writeFileSync(manifestFile, '{"version":1}', 'utf8');

    const resolved = resolveMoectFiles(tmpDir);
    assert.deepEqual(resolved, [chatFile], '目录扫描必须跳过 resource-report.jsonl 与 manifest.json');
    assert.deepEqual(resolveMoectFiles(reportFile), [reportFile], '显式指定单文件时仍允许直接读取');

    assert.equal(deriveFriendlySourceLabel('F:\\exports\\alice_wxid_0123456789_2027-01-01_01-39-22'), 'alice');
    assert.equal(deriveFriendlySourceLabel('F:\\exports\\buddy_5603f196.json'), 'buddy');
    assert.equal(deriveFriendlySourceLabel('C:\\data\\tweets.js'), 'tweets');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('14. 第三人称档案守卫（保留引号原话与自我/忘我合成词）+ 18K 厚批封顶 3 批防风控 + 429 自动暂停', async () => {
  // 1) 第三人称转换：裸露第一人称转「主人」/无主语建议体；引号内原话与「自我/忘我」原样保留
  const obs = enforceThirdPersonPerspective('我觉得自己在说“我不是”时其实怕对方生气，平时习惯自我消化情绪', { mode: 'observer' });
  assert.equal(hasUnquotedFirstPerson(obs), false, '引号外不得残留第一人称');
  assert.ok(obs.includes('主人觉得自己'), `应转为第三人称主语: ${obs}`);
  assert.ok(obs.includes('“我不是”'), `引号内主人原话必须原样保留: ${obs}`);
  assert.ok(obs.includes('自我消化'), `合成词「自我」不得误伤: ${obs}`);

  const play = enforceThirdPersonPerspective('我要先轻声表态我没生气，我不能冷回“行吧”', { mode: 'playbook' });
  assert.equal(hasUnquotedFirstPerson(play), false, '安抚配方不得残留第一人称');
  assert.ok(play.includes('先轻声表态没生气') && play.includes('切忌冷回“行吧”'), `应转为无主语动宾体: ${play}`);

  // 2) 厚批打包：20 段跨天长会话自动打包进 <=3 批（单批 <=18000 字），不再碎成 18~25 次请求
  const baseMs = Date.UTC(2026, 6, 1, 10, 0, 0);
  const bigEvs = [];
  for (let s = 0; s < 20; s += 1) {
    const sessTs = baseMs + s * 6 * 3_600_000;
    for (let k = 0; k < 12; k += 1) {
      bigEvs.push({
        event_id: s * 100 + k + 1,
        ts_ms: sessTs + k * 30_000,
        is_owner: k % 2 === 0 ? 1 : 0,
        kind: 'text',
        text_clean: k % 2 === 0 ? `第${s}段其实我最讨厌被冷处理每次讲清楚就会安心下来` : '嗯嗯明白你在意这个',
        char_len: 26,
        snr_cluster: k === 0 ? 'explicit_rule' : 'deep',
        snr_score: 9.2,
      });
    }
  }
  const batches = buildAnchorGoldenBatchesForSource({ sourceId: 'src_big', relationContext: 'intimate', events: bigEvs });
  assert.ok(batches.length >= 1 && batches.length <= 3, `单源批次数应压在 1~3 批，实得 ${batches.length}`);

  // 3) 即使模型滑手吐出第一人称，落库前自动清洗为第三人称 + 429 自动熔断暂停
  const cfg = normalizeWorldEndConfig({ enabled: true });
  let callIdx = 0;
  const mgr = createWorldEndManager({
    getConfig: () => cfg,
    chatJsonFn: async () => {
      callIdx += 1;
      if (callIdx === 2) throw new Error('HTTP 429 Too Many Requests: rate_limit_exceeded');
      return {
        traits: [
          {
            layer: 'L1_IDENTITY',
            dimension: 'emotional_playbook',
            sub_type: 'general',
            title: '我被误解时会急着解释',
            summary: '我在亲密关系里最怕对方冷淡生气',
            body: '我说“我不是性冷淡”时其实很怕被误会，需要对方给台阶。',
            surface_signals: ['我不是'],
            evidence_quote: '我不是性冷淡',
          },
        ],
        decoders: [
          {
            mood_state: 'hurt_sad',
            text_micro_cues: ['我不是'],
            absence_cues: [],
            behavior_cues: ['我会反复解释'],
            effective_soothe: '我要先明确表态我没生气再抱抱',
            avoid_actions: '我不要冷回“知道了”',
            evidence_quote: '我不是性冷淡',
          },
        ],
      };
    },
  });
  try {
    const s1 = mgr.sources.create({ provider: 'wechat_moect', distillRole: 'anchor', label: 'A', relationContext: 'intimate' }).source;
    const s2 = mgr.sources.create({ provider: 'wechat_moect', distillRole: 'anchor', label: 'B', relationContext: 'intimate' }).source;
    const baseSec = Math.floor(baseMs / 1000);
    for (const s of [s1, s2]) {
      await mgr.sources.sync(s.sourceId, {
        inlineMessages: [{ server_id: `${s.sourceId}_1`, create_time: baseSec, is_sender: true, type: 'text', text: '我不是性冷淡，别生气了' }],
      });
    }
    const res = await mgr.anchor.start({ sync: true });
    assert.equal(res.job.status, 'paused', '命中 429 频控必须自动暂停而不是 failed');
    assert.ok(res.job.lastError.includes('频控'));
    const snap = mgr.getStateSnapshot({});
    const tr = snap.ownerProfile[0];
    assert.ok(tr && !hasUnquotedFirstPerson(tr.title) && !hasUnquotedFirstPerson(tr.text), `落库 trait 必须为第三人称: ${tr?.title} / ${tr?.text}`);
    assert.ok(tr.text.includes('“我不是性冷淡”'), '引号内原话必须保留');
    const dec = snap.decoders[0];
    assert.ok(dec && !hasUnquotedFirstPerson(dec.effectiveSoothe) && !hasUnquotedFirstPerson(dec.avoidActions), `落库 decoder 必须去第一人称: ${dec?.effectiveSoothe} / ${dec?.avoidActions}`);
  } finally {
    mgr.stopAutoDistillTimer();
  }
});

test('15. 第三方人名脱敏清零（禁止前任/亲友姓名进档案与触发词）+ 50,000 字单批大容量打包', async () => {
  const masks = extractSourceMaskNames({ label: '测试好友8.1', extraNames: ['张小明'] });
  assert.ok(masks.includes('测试好友') && masks.includes('张小明'));
  assert.equal(scrubPartnerNames('主人严肃时会喊张小明', masks), '主人严肃时会喊对方全名');

  const cfg = normalizeWorldEndConfig({ enabled: true, blockedPartnerNames: ['张小明'] });
  let capturedPrompt = '';
  const mgr = createWorldEndManager({
    getConfig: () => cfg,
    chatJsonFn: async ({ userPrompt }) => {
      capturedPrompt = userPrompt;
      return {
        traits: [
          {
            layer: 'L2_EMOTION_DECODER',
            dimension: 'subtext_bid_decoder',
            sub_type: 'general',
            title: '主人的称呼切换映射情绪',
            summary: '平时喊宝宝，严肃时直呼张小明',
            body: '主人在严肃或互损时常直呼张小明，属于明显语境切换信号。',
            surface_signals: ['小宝宝', '张小明'],
            evidence_quote: '张小明你别装了',
          },
        ],
        decoders: [
          {
            mood_state: 'angry_irritated',
            text_micro_cues: ['直呼张小明', '单发问号'],
            absence_cues: ['张小明'],
            behavior_cues: ['点名张小明'],
            effective_soothe: '直面误会先认账',
            avoid_actions: '切忌敷衍装糊涂',
            evidence_quote: '张小明你别装了',
          },
        ],
      };
    },
  });
  try {
    const src = mgr.sources.create({ provider: 'wechat_moect', distillRole: 'anchor', label: '张小明', relationContext: 'intimate' }).source;
    const baseSec = Math.floor(Date.UTC(2026, 7, 1, 10, 0, 0) / 1000);
    await mgr.sources.sync(src.sourceId, {
      inlineMessages: [
        { server_id: 'm1', create_time: baseSec, is_sender: true, type: 'text', text: '张小明你别装了，快回我' },
        { server_id: 'm2', create_time: baseSec + 30, is_sender: false, type: 'text', text: '好啦没装' },
      ],
    });
    const res = await mgr.anchor.start({ sync: true });
    assert.equal(res.ok, true);
    assert.ok(!capturedPrompt.includes('张小明'), '输入切片发送前应先脱敏已知人名');
    assert.ok(capturedPrompt.includes('[对方全名]'), '切片应以 [对方全名] 保留直呼全名的语义线索');

    const snap = mgr.getStateSnapshot({});
    const tr = snap.ownerProfile[0];
    assert.ok(tr && !tr.text.includes('张小明') && !tr.summaryCompact.includes('张小明'), `档案正文严禁泄露真名: ${tr?.text}`);
    assert.ok(!tr.surfaceSignals.some((s) => s.includes('张小明')), `触发词严禁包含真名: ${JSON.stringify(tr.surfaceSignals)}`);
    const dec = snap.decoders[0];
    assert.ok(dec && !dec.textMicroCues.some((c) => c.includes('张小明')), `情绪解码线索严禁泄露真名: ${JSON.stringify(dec?.textMicroCues)}`);
    assert.ok(!dec.absenceCues.some((c) => c.includes('张小明')), '习惯缺失词严禁包含真名');
  } finally {
    mgr.stopAutoDistillTimer();
  }
});
