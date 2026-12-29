/**
 * 「你离开后的世界」自驱系统中心 v3.0 全链路单元测试 (test/test-autonomy-v3.mjs)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import { openDualDatabases } from '../src/memory-v3/dual-db.js';
import { createCircadianEngine } from '../src/memory-v3/circadian-engine.js';
import {
  createDefaultAutonomyV3Config,
  computeEnergyFactor,
  computeBorbelyCircadian,
  computeThoughtBoost,
  evaluateWeibullDrive,
  get4amBeijingDayKey,
} from '../src/autonomy/drive-engine.js';
import {
  openAutonomyDb,
  migrateLegacyAutonomyOnce,
  createAutonomyRepository,
} from '../src/autonomy/autonomy-db.js';
import {
  buildZoneCCompanionScene,
  judgeProactiveDraft,
  summarizeSurfHighlight,
} from '../src/autonomy/compose-and-judge.js';
import { createAutonomySystemV3 } from '../src/autonomy/index.js';
import { createAutonomyRoutes } from '../src/routes/autonomy.js';
import { buildOwnerProactiveToolGuide, classifyOwnerProactiveEvent } from '../src/owner-proactive.js';

function makeTmpDir(prefix = 'ayl-auto-v3-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function mockCallRoute(handler, method, urlPath, bodyObj = null, headers = {}) {
  return new Promise(async (resolve) => {
    const req = new EventEmitter();
    req.method = method;
    req.headers = headers;
    const chunks = [];
    let statusCode = 200;
    let jsonPayload = null;
    const res = new EventEmitter();
    res.writableEnded = false;
    res.destroyed = false;
    res.writeHead = (code) => { statusCode = code; };
    res.flushHeaders = () => {};
    res.write = (chunk) => {
      chunks.push(String(chunk));
      if (chunks.length >= 1) resolve({ handled: true, statusCode, sseChunks: chunks, res });
    };
    res.end = () => { res.writableEnded = true; };

    const handled = await handler(
      req,
      res,
      new URL(urlPath, 'http://localhost'),
      {
        readBody: async () => bodyObj || {},
        sendJson: (payload, code = 200) => {
          jsonPayload = payload;
          statusCode = code;
        },
      },
    );
    if (!urlPath.includes('/stream')) {
      resolve({ handled, statusCode, payload: jsonPayload });
    }
  });
}

test('1. 同库融合：6+1 张 STRICT 表与 circadian_state 共存于 runtime.sqlite，且旧配置备份幂等迁移', () => {
  const dir = makeTmpDir();
  try {
    fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'autonomy-config.json'), JSON.stringify({
      enabled: true,
      heartbeatSec: 45,
      guardrails: { nightOwlMode: true },
      actions: {
        owner_private_chat: { enabled: true, dailyLimit: 24, cooldownMin: 10 },
        douyin_watch: { enabled: true, maxDurationMin: 8 },
      },
    }));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      socialV2: {
        proactive: {
          ownerSchedule: {
            preferredPlatform: 'wechat',
            slots: [
              { name: '深夜', startHour: 0, endHour: 6, tier: 'high' },
              { name: '白天', startHour: 6, endHour: 24, tier: 'mid' },
            ],
          },
        },
      },
    }));

    const dual = openDualDatabases(path.join(dir, 'memory-store'));
    createCircadianEngine(dual.runtimeDb);
    const dbH = openAutonomyDb({ runtimeDb: dual.runtimeDb });

    const m1 = migrateLegacyAutonomyOnce({ db: dbH.db, rootDir: dir, stateDir: path.join(dir, 'state') });
    assert.equal(m1.migrated, true);
    assert.ok(m1.backupDir && fs.existsSync(m1.backupDir), '应自动创建旧配置备份目录');
    assert.equal(fs.existsSync(path.join(m1.backupDir, 'autonomy-config.json')), true);

    const tables = dbH.db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
    for (const t of ['circadian_state', 'autonomy_config', 'drive_state', 'activity_leases', 'thought_outbox', 'quota_ledger', 'decision_audit_log', 'event_alarms']) {
      assert.ok(tables.includes(t), `runtime.sqlite 必须包含表 ${t}`);
    }

    const repo = createAutonomyRepository(dbH.db);
    const cfg = repo.getConfigRecord().config;
    assert.equal(cfg.nightOwlMode, true);
    assert.equal(cfg.preferredPlatform, 'wechat');
    assert.equal(cfg.lanes.private.dailyCap, 24);
    assert.equal(cfg.slots[1].tier, 'medium', '旧 mid 应归一化为 medium');

    const m2 = migrateLegacyAutonomyOnce({ db: dbH.db, rootDir: dir });
    assert.equal(m2.skipped, true, '二次迁移必须幂等跳过');
    dual.checkpointAndClose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('2. 威布尔驱动数学：高档中位 20~26m、买账度伸缩、米氏念头饱和 <2.6x、全零边界绝无 NaN', () => {
  const cfg = createDefaultAutonomyV3Config();
  cfg.nightOwlMode = true;
  const noon = Date.parse('2026-12-23T14:00:00+08:00');
  const circ = { learnedSleepStartHour: 1, learnedSleepEndHour: 9, effectiveWakeAtMs: Date.parse('2026-12-23T09:00:00+08:00') };

  const highBase = evaluateWeibullDrive({
    nowMs: noon,
    cfg,
    tierOverride: 'high',
    circadianStatus: circ,
    driveState: { social_energy: 0.85, unanswered_count: 0, last_user_chat_at_ms: noon, last_proactive_at_ms: noon - 60_000 },
    receptivity: { score: 0.55, intervalMultiplier: 1.0 },
  });
  assert.equal(highBase.blocked, false);
  assert.ok(highBase.p50Min >= 19 && highBase.p50Min <= 28, `高档中位应在 19~28m，实际=${highBase.p50Min}`);
  assert.equal(highBase.tIdleMin, 0, 't_idle 应严格从 max(last_user_chat_at, last_proactive_at) 计起');

  const highSticky = evaluateWeibullDrive({
    nowMs: noon,
    cfg,
    tierOverride: 'high',
    circadianStatus: circ,
    driveState: { social_energy: 0.85, unanswered_count: 0, last_user_chat_at_ms: noon },
    receptivity: { score: 0.9, intervalMultiplier: 0.6 },
  });
  assert.ok(highSticky.p50Min < highBase.p50Min, `高买账 (0.6x) 中位应显著短于基准 (${highSticky.p50Min} vs ${highBase.p50Min})`);

  const manyThoughts = Array.from({ length: 12 }, (_, i) => ({ state: 'thought', urgency: 1.0, created_at_ms: noon, ttl_at_ms: noon + 3600_000, id: i }));
  const tb = computeThoughtBoost(manyThoughts, noon);
  assert.ok(tb.boost > 2.0 && tb.boost < 2.6, `米氏饱和应严格有界 < 2.6x，实际=${tb.boost}`);

  assert.equal(computeEnergyFactor(10), 0);
  assert.equal(computeEnergyFactor(0), 0);
  const zeroRes = evaluateWeibullDrive({
    nowMs: noon,
    cfg,
    tierOverride: 'high',
    circadianStatus: circ,
    driveState: { social_energy: 0.05, unanswered_count: 0, last_user_chat_at_ms: noon },
  });
  assert.equal(zeroRes.blocked, true);
  assert.equal(Number.isNaN(zeroRes.pFire), false);
  assert.equal(zeroRes.p50Min, null);
});

test('3. 夜猫子模式与 14 天睡眠谷底 3 小时临时破锁', () => {
  const deepNight = Date.parse('2026-12-23T03:30:00+08:00');
  const circ = { learnedSleepStartHour: 1, learnedSleepEndHour: 9, effectiveWakeAtMs: Date.parse('2026-12-22T12:00:00+08:00') };

  const cfgOff = createDefaultAutonomyV3Config();
  cfgOff.nightOwlMode = false;
  const rBlocked = computeBorbelyCircadian({ nowMs: deepNight, circadianStatus: circ, cfg: cfgOff, driveState: {} });
  assert.equal(rBlocked.blockedBySleepValley, true);
  assert.equal(rBlocked.factor, 0);

  const rUnlocked = computeBorbelyCircadian({
    nowMs: deepNight,
    circadianStatus: circ,
    cfg: cfgOff,
    driveState: { temp_unlock_until_ms: deepNight + 2 * 3600_000 },
  });
  assert.equal(rUnlocked.blockedBySleepValley, false);
  assert.equal(rUnlocked.tempUnlocked, true);
  assert.ok(rUnlocked.factor >= 0.65);

  const cfgOwl = createDefaultAutonomyV3Config();
  cfgOwl.nightOwlMode = true;
  cfgOwl.nightOwlCircFloor = 0.70;
  const rOwl = computeBorbelyCircadian({ nowMs: deepNight, circadianStatus: circ, cfg: cfgOwl, driveState: {} });
  assert.equal(rOwl.blockedBySleepValley, false);
  assert.ok(rOwl.factor >= 0.70);
});

test('4. 4am 日界配额 + 网易云双轨（一起听豁免 vs 独自切歌防抖聚合）+ 晚安 1h 抓包双阶段', async () => {
  const dir = makeTmpDir();
  const wakes = [];
  const convMap = new Map();
  const getSt = (k) => {
    if (!convMap.has(k)) convMap.set(k, { key: k, recentMessages: [] });
    return convMap.get(k);
  };
  let ncmTogetherActive = false;

  const sys = createAutonomySystemV3({
    rootDir: dir,
    stateDir: path.join(dir, 'state'),
    getCfg: () => ({ ownerQQ: 10001 }),
    getSocialV2: () => ({ paused: false, conversations: convMap }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    isOnebotOnline: () => true,
    isOwnerChatSessionKey: (k) => k === 'qq:private:10001',
    getSocialV2State: getSt,
    isSessionAllowed: () => true,
    getNcmTogether: () => ({ getState: () => ({ room: { active: ncmTogetherActive, roomId: ncmTogetherActive ? 'rm_1' : '' } }) }),
    sendWakePromptV2: async (k, r) => { wakes.push({ k, r }); },
    randomFn: () => 0.05,
  });

  try {
    assert.equal(sys.getConfigRecord().config.lanes.private.dailyCap, 30);
    assert.equal(get4amBeijingDayKey(Date.parse('2026-12-23T03:50:00+08:00')), '2026-12-22');
    assert.equal(get4amBeijingDayKey(Date.parse('2026-12-23T04:10:00+08:00')), '2026-12-23');

    // 一起听房间活跃：连切 3 首歌均应豁免放行且不扣私聊额度
    ncmTogetherActive = true;
    for (let i = 1; i <= 3; i += 1) {
      const r = sys.handleNcmEvent('ncmTrackChange', { room: { roomId: 'rm_1' }, wakeStage: 'climax', track: { title: `歌${i}` } });
      assert.equal(r.triggered, true);
      assert.equal(r.lane, 'ncm_together');
    }
    assert.equal(sys.repo.getQuotaRow('private').sent_count, 0, '一起听绝不能抢私聊额度');

    // 独自听歌被动切歌：原位聚合仅保留 1 条听歌余韵念头 + 2 条/4am 限额
    ncmTogetherActive = false;
    sys.updateConfig({ nightOwlMode: true, lanes: { ncm_passive: { debounceSec: 5, reactProb: 1.0, dailyCap: 2, cooldownMin: 45 } } });
    sys.planner.coalesceNcmAfterglow({ songTitle: 'A', artist: 'X' });
    sys.planner.coalesceNcmAfterglow({ songTitle: 'B', artist: 'Y' });
    const ncmThoughts = sys.listOutbox({ includeDone: false }).filter((t) => t.sourceKey === 'ncm:solo_afterglow');
    assert.equal(ncmThoughts.length, 1, '独自切歌必须原位聚合为最多 1 条听歌余韵念头');
    assert.ok(ncmThoughts[0].title.includes('B'));

    // 晚安 1h 抓包：先挂 sleep 租约，随后群聊活跃触发「群冷点 + 私聊质问」标记
    sys.onOwnerPrivateIncoming('qq:private:10001', getSt('qq:private:10001'), '我先睡了 晚安');
    const leases = sys.getLiveSnapshot().leases;
    assert.ok(leases.some((l) => l.kind === 'sleep'));
    const bust = sys.reportOwnerCrossChannelActivity({
      channel: 'group',
      groupKey: 'qq:group:888',
      actionText: '在群里发表情包',
      nowMs: Date.now() + 5 * 60_000,
    });
    assert.equal(bust.busted, true);
    assert.equal(bust.isSleepBust, true);
    assert.ok(getSt('qq:group:888')._pendingSceneHookGroup, '群聊抓包应先挂载群冷点状态');
    assert.ok(getSt('qq:private:10001')._pendingSleepBust, '群聊抓包应同步挂载私聊质问状态');
  } finally {
    sys.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('5. Zone C 零冷数值 + 30ms 本地快筛/近义去重 + 边界态副模型复核与零报错降级', async () => {
  const zoneC = buildZoneCCompanionScene({
    nowMs: Date.parse('2026-12-23T21:15:00+08:00'),
    driveState: { social_energy: 0.825, unanswered_count: 1, last_user_chat_at_ms: Date.parse('2026-12-23T20:40:00+08:00') },
    sessionKey: 'qq:private:10001',
    candidateEvent: { summary: '刚刷到个猫咪翻跟头视频', angleGuide: '轻松分享' },
  });
  assert.ok(zoneC.includes('<companion_scene>') && zoneC.includes('</companion_scene>'));
  assert.ok(!/82\.5|energy=|timestamp=/.test(zoneC), 'Zone C 严禁注入冷数值破坏缓存');

  // 道德绑架清洗
  const cleanRes = await judgeProactiveDraft({
    draftText: '温馨提示：你怎么一直不理我呀，刚看到一个好玩的视频',
    recentSentTexts: [],
    cfg: { judge: { enabled: true, boundaryLlmReview: false } },
  });
  assert.ok(!cleanRes.text.includes('温馨提示') && !cleanRes.text.includes('不理我'));

  // 近义去重
  const dupRes = await judgeProactiveDraft({
    draftText: '刚看到一个超可爱的小猫咪视频想分享给你',
    recentSentTexts: ['刚看到一个超可爱的小猫咪视频想发给你'],
    cfg: { judge: { enabled: true, dupSimilarityThreshold: 0.72, dupJaccardThreshold: 0.58 } },
  });
  assert.equal(dupRes.decision, 'drop');
  assert.equal(dupRes.reasonCode, 'judge_drop_duplicate');

  // 极短呼唤气泡（<=4字，如单发姓名）不触发 L1 单条近义去重误杀
  const shortRes = await judgeProactiveDraft({
    draftText: '小明',
    recentSentTexts: ['小明'],
    cfg: { judge: { enabled: true, boundaryLlmReview: false } },
  });
  assert.equal(shortRes.decision, 'pass');
  assert.equal(shortRes.text, '小明');

  // 边界态调用 semanticAux.chatJson：方案 A 严禁副模型代写台词，即便返回 rewrite 也降级按 pass 保留原稿
  const mockAux = {
    getConfig: () => ({ enabled: true, backend: 'openai-compatible' }),
    chatJson: async () => ({ decision: 'rewrite', reason: '深夜更轻柔一点', rewrittenText: '还没睡呀 早点歇' }),
  };
  const rwRes = await judgeProactiveDraft({
    draftText: '你在干嘛呢',
    recentSentTexts: [],
    cfg: { judge: { enabled: true, boundaryLlmReview: true } },
    driveState: { unanswered_count: 1 },
    semanticAux: mockAux,
    nowMs: Date.parse('2026-12-23T23:30:00+08:00'),
  });
  assert.equal(rwRes.decision, 'pass');
  assert.equal(rwRes.text, '你在干嘛呢');

  // 副模型报错时零报错优雅降级
  const badAux = {
    getConfig: () => ({ enabled: true }),
    chatJson: async () => { throw new Error('network down'); },
  };
  const degRes = await judgeProactiveDraft({
    draftText: '晚安前顺口问一句吃宵夜没',
    recentSentTexts: [],
    cfg: { judge: { enabled: true, boundaryLlmReview: true } },
    driveState: { unanswered_count: 1 },
    semanticAux: badAux,
  });
  assert.equal(degRes.decision, 'pass');
  assert.equal(degRes.degraded, true);

  // 冲浪高光无副模型时纯本地提炼
  const hl = await summarizeSurfHighlight({
    platform: 'douyin',
    items: [{ title: '橘猫偷吃小鱼干翻车现场', author: '铲屎官', signal: 'like', comment: '笑死' }],
    semanticAux: null,
  });
  assert.ok(hl && hl.title.includes('橘猫偷吃小鱼干'));
});

test('6. REST API 乐观锁 409 + SSE 实时推流 + 6 项体检 + 干跑诊断', async () => {
  const dir = makeTmpDir();
  const sys = createAutonomySystemV3({
    rootDir: dir,
    stateDir: path.join(dir, 'state'),
    getCfg: () => ({ ownerQQ: 10001 }),
    getDshReady: () => true,
    isOnebotOnline: () => true,
  });
  try {
    const router = createAutonomyRoutes({
      ROOT: dir,
      getCfg: () => ({}),
      autonomyV3: sys,
      readConfigObject: () => ({}),
      atomicWriteJson: () => {},
    });

    // 鉴权拦截 agent token
    const denied = await mockCallRoute(router, 'GET', '/api/v3/autonomy/status', null, { 'x-agent-token': 'tok' });
    assert.equal(denied.statusCode, 403);

    // 读取配置 v1
    const g1 = await mockCallRoute(router, 'GET', '/api/v3/autonomy/config');
    assert.equal(g1.statusCode, 200);
    assert.equal(g1.payload.version, 1);

    // 正常保存 v1 -> v2
    const pOk = await mockCallRoute(router, 'PATCH', '/api/v3/autonomy/config', { expectedVersion: 1, config: { nightOwlMode: true } });
    assert.equal(pOk.statusCode, 200);
    assert.equal(pOk.payload.savedVersion, 2);

    // 过期版本号保存 -> 409 冲突
    const p409 = await mockCallRoute(router, 'PATCH', '/api/v3/autonomy/config', { expectedVersion: 1, config: { nightOwlMode: false } });
    assert.equal(p409.statusCode, 409);

    // 6 项一键体检
    const hc = await mockCallRoute(router, 'GET', '/api/v3/autonomy/health-check');
    assert.equal(hc.statusCode, 200);
    assert.equal(hc.payload.items.length, 6);

    // 干跑诊断
    const dry = await mockCallRoute(router, 'POST', '/api/v3/autonomy/actions/test-proactive', { dryRun: true });
    assert.equal(dry.statusCode, 200);
    assert.equal(dry.payload.dryRun, true);
    assert.equal(dry.payload.stages.length, 5);

    // SSE 推流 init 事件
    const sseRes = await mockCallRoute(router, 'GET', '/api/v3/autonomy/stream');
    assert.equal(sseRes.statusCode, 200);
    assert.ok(sseRes.sseChunks[0].includes('event: init'));
    sseRes.res.emit('close');
  } finally {
    sys.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('7. 闹钟软取消幂等 + 实时状态透出 + 过滤无截止时间承诺 & 静默冷却防空转', async () => {
  const dir = makeTmpDir();
  const wakes = [];
  const notified = [];
  const convMap = new Map();
  const getSt = (k) => {
    if (!convMap.has(k)) convMap.set(k, { key: k, recentMessages: [] });
    return convMap.get(k);
  };
  let mockPromises = [];

  const sys = createAutonomySystemV3({
    rootDir: dir,
    stateDir: path.join(dir, 'state'),
    getCfg: () => ({ ownerQQ: 10001 }),
    getSocialV2: () => ({ paused: false, conversations: convMap }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    isOnebotOnline: () => true,
    isOwnerChatSessionKey: (k) => k === 'qq:private:10001',
    getSocialV2State: getSt,
    isSessionAllowed: () => true,
    getSqliteMemory: () => ({
      listDuePromises: () => mockPromises,
      markPromiseNotified: (id) => { notified.push(String(id)); return { ok: true }; },
    }),
    sendWakePromptV2: async (k, r) => { wakes.push({ k, r }); },
    randomFn: () => 0.99, // 确保威布尔抽签自身绝不命中，仅验证约定直通
  });

  try {
    sys.updateConfig({ nightOwlMode: true, lanes: { private: { enabled: true, dailyCap: 30, cooldownMin: 8 } } });

    // (1) 闹钟软取消 + 重复取消幂等 + 历史租约兜底 + 不存在仍报错
    const c1 = sys.createAlarm({ title: '约定来陪你', tier: 'high', delayMin: 30 });
    assert.equal(c1.ok, true);
    const compat = sys.getCompatOwnerStatus();
    assert.equal(compat.isSleeping, false);
    assert.equal(compat.eventAlarms.length, 1);
    assert.ok(Array.isArray(compat.sceneWatchHooks) && compat.sceneWatchHooks.length >= 1, 'getCompatOwnerStatus 应透出 sceneWatchHooks');

    const x1 = sys.cancelAlarm(c1.alarm.id, '主人已回复');
    assert.equal(x1.ok, true);
    assert.equal(Boolean(x1.alreadyClosed), false);
    const rowAfter = sys.repo.db ? sys.repo.db.prepare('SELECT status FROM event_alarms WHERE alarm_id = ?').get(c1.alarm.id) : sys.db.prepare('SELECT status FROM event_alarms WHERE alarm_id = ?').get(c1.alarm.id);
    assert.equal(rowAfter.status, 'cancelled', '取消闹钟应为软状态而非硬删除');

    const x2 = sys.cancelAlarm(c1.alarm.id, '模型重复取消');
    assert.equal(x2.ok, true);
    assert.equal(x2.alreadyClosed, true, '重复取消已结束闹钟应幂等返回 alreadyClosed=true');

    // 模拟历史已被硬删但 activity_leases 仍留有 linked_alarm_id 的记录
    const nowMs = Date.now();
    sys.db.prepare(`
      INSERT INTO activity_leases (
        lease_id, persona_id, lease_key, kind, busy_hint, scene, expected_channels_json,
        linked_alarm_id, source, trigger_count, max_triggers, cooldown_ms,
        last_triggered_at_ms, last_triggered_action, created_at_ms, expires_at_ms, status
      ) VALUES ('ls_hist_1', 'owner', 'brb:hist', 'brb', 'soft', '历史约定', '[]', 'alm_hist_deleted', 'alarm', 0, 2, 1200000, 0, '', ?, ?, 'cancelled')
    `).run(nowMs - 600_000, nowMs - 60_000);
    const xHist = sys.cancelAlarm('alm_hist_deleted', '模型补调');
    assert.equal(xHist.ok, true);
    assert.equal(xHist.alreadyClosed, true);

    const xMissing = sys.cancelAlarm('alm_never_existed_999', '不存在');
    assert.equal(xMissing.ok, false);
    assert.equal(xMissing.error, '未找到对应闹钟');

    // (2) 无截止时间承诺 (due_at_ms = null) 绝不能穿透威布尔概率
    mockPromises = [
      { promise_id: 'pm_null_due', status: 'open', subject: '一辈子都在一起', due_at_ms: null },
      { promise_id: 'pm_future_due', status: 'open', subject: '明天再提醒', due_at_ms: Date.now() + 3600_000 },
    ];
    const hbNull = await sys.evaluateHeartbeat({ force: false });
    assert.equal(hbNull.skipped, true, 'due_at_ms=null 或未到期承诺绝不能触发直通唤醒');
    assert.equal(wakes.length, 0);

    // (3) 真到期约定直通 -> 审计码 due_promise_fired_private -> 静默后保留私聊冷却且 30m 内不空转
    mockPromises = [
      { promise_id: 'pm_real_due', status: 'open', subject: '关烤箱', due_at_ms: Date.now() - 60_000 },
    ];
    const hbDue = await sys.evaluateHeartbeat({ force: false });
    assert.equal(hbDue.triggered, true);
    assert.equal(wakes.length, 1);
    const logs = sys.repo.listAuditLogs({ limit: 5 });
    assert.equal(logs[0].reasonCode, 'due_promise_fired_private');

    sys.onOwnerProactiveTurnEnded('qq:private:10001', false);
    const qAfterSilent = sys.repo.getQuotaRow('private');
    assert.equal(qAfterSilent.sent_count, 0, '静默收尾应回滚日次数');
    assert.ok(qAfterSilent.cooldown_until_ms > Date.now(), '静默收尾必须保留私聊冷却防 60s 空转');

    const hbRepeat = await sys.evaluateHeartbeat({ force: false });
    assert.equal(hbRepeat.skipped, true, '静默过的到期约定 30m 内不应反复直通拉起');
    assert.equal(wakes.length, 1);

    // (4) 若直接送达真到期约定，应调用 markPromiseNotified('pm_real_due')
    mockPromises = [
      { promise_id: 'pm_real_due_2', status: 'open', subject: '喝水', due_at_ms: Date.now() - 30_000 },
    ];
    const hbDue2 = await sys.evaluateHeartbeat({ force: false });
    assert.equal(hbDue2.triggered, true);
    sys.onOwnerPrivateSent('qq:private:10001', getSt('qq:private:10001'), ['记得喝水呀']);
    assert.deepEqual(notified, ['pm_real_due_2']);
  } finally {
    sys.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('8. 晚安 3h 短窗口保护 + cancel_sleep 收紧 + 瘦身 Zone C + 去假日程与半截话追问', async () => {
  const dir = makeTmpDir();
  const convMap = new Map();
  const getSt = (k) => {
    if (!convMap.has(k)) convMap.set(k, { key: k, recentMessages: [] });
    return convMap.get(k);
  };
  const sys = createAutonomySystemV3({
    rootDir: dir,
    stateDir: path.join(dir, 'state'),
    getCfg: () => ({ ownerQQ: 10001 }),
    getSocialV2: () => ({ paused: false, conversations: convMap }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    isOnebotOnline: () => true,
    isOwnerChatSessionKey: (k) => k === 'qq:private:10001',
    getSocialV2State: getSt,
    isSessionAllowed: () => true,
    randomFn: () => 0.01,
  });

  try {
    sys.updateConfig({ nightOwlMode: true });
    const t0 = Date.parse('2026-12-23T21:27:31+08:00');
    // 1) 主人晚安 -> 进休眠 -> 21:48 睡前续聊后即使模型误调 cancel_sleep，3h 晚安保护依然生效
    sys.onOwnerPrivateIncoming('qq:private:10001', getSt('qq:private:10001'), '晚安 先睡觉了', t0);
    sys.enterSleepMode('模型判断进入休眠', {}, t0 + 14_000);
    sys.onOwnerPrivateSent('qq:private:10001', getSt('qq:private:10001'), ['晚安 好好睡'], t0 + 20_000);
    sys.onOwnerPrivateIncoming('qq:private:10001', getSt('qq:private:10001'), '最喜欢黏着你了', t0 + 20 * 60_000);
    sys.cancelSleepMode('模型判断取消休眠', {}, t0 + 21 * 60_000);

    const snapDuringGuard = sys.getLiveSnapshot(t0 + 60 * 60_000);
    assert.equal(snapDuringGuard.gateStatus.allowed, false);
    assert.equal(snapDuringGuard.gateStatus.reasonCode, 'gate_t1_goodnight_guard');

    // 2) 超过 3h 后保护自动解除
    const snapAfterGuard = sys.getLiveSnapshot(t0 + 3 * 3600_000 + 60_000);
    assert.equal(snapAfterGuard.gateStatus.allowed, true);

    // 3) 若窗口内主人明确说「睡不着」则立刻解除 3h 保护
    sys.onOwnerPrivateIncoming('qq:private:10001', getSt('qq:private:10001'), '晚安 睡了', t0 + 4 * 3600_000);
    sys.onOwnerPrivateIncoming('qq:private:10001', getSt('qq:private:10001'), '睡不着 陪我聊会', t0 + 4 * 3600_000 + 15 * 60_000);
    const snapInsomnia = sys.getLiveSnapshot(t0 + 4 * 3600_000 + 25 * 60_000);
    assert.equal(snapInsomnia.gateStatus.allowed, true);

    // 4) cancel_sleep 指引已明确睡前黏糊续聊不取消休眠
    const guide = buildOwnerProactiveToolGuide({}, { isSleeping: true });
    assert.match(guide, /睡前在床上黏糊续聊几句不算取消休眠/);

    // 5) 静态假日程不再触发 life_share，半截话优先触发 follow_up，无素材回落到想你了/问你在干嘛
    const tEve = Date.parse('2026-12-23T20:30:00+08:00');
    const evNoFake = classifyOwnerProactiveEvent({
      nowTs: tEve,
      lastChatTime: tEve - 45 * 60_000,
      lastOwnerAt: tEve - 45 * 60_000,
      recentMessages: [{ isSelf: false, sender: '主人', plain: '嗯嗯好', time: tEve - 45 * 60_000 }],
      dailyScheduleSlot: { activity: '刚倒了杯温水在房间发呆', scene: '书桌' },
    });
    assert.equal(evNoFake.category, 'long_absence_miss');
    assert.match(evNoFake.angleGuide, /自由发挥.*记忆/);

    const evHalfSaid = classifyOwnerProactiveEvent({
      nowTs: tEve,
      lastChatTime: tEve - 25 * 60_000,
      lastOwnerAt: tEve - 25 * 60_000,
      recentMessages: [{ isSelf: false, sender: '主人', plain: '对了 刚才给你看', time: tEve - 25 * 60_000 }],
      dailyScheduleSlot: { activity: '刚倒了杯温水在房间发呆', scene: '书桌' },
    });
    assert.equal(evHalfSaid.category, 'follow_up');
    assert.match(evHalfSaid.summary, /话说到一半/);

    // 6) 瘦身 Zone C 不含剧本氛围/体感/假日程/轻盈无压力模板
    const zc = buildZoneCCompanionScene({
      nowMs: tEve,
      driveState: { last_user_chat_at_ms: tEve - 30 * 60_000, unanswered_count: 1 },
      candidateEvent: evNoFake,
      dailyScheduleSlot: { activity: '窝在书桌刷手机', scene: '书桌' },
      sessionKey: 'qq:private:10001',
    });
    assert.ok(!zc.includes('此刻氛围') && !zc.includes('你的体感') && !zc.includes('手头刚在做的事') && !zc.includes('轻盈无压力'));
    assert.match(zc, /话说到一半.*自由发挥.*记忆/);
  } finally {
    sys.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('9. 方案 A1+B1：防跨零点误锁 + 实测睡眠区间先验 + Borbély 24h 曲线平滑 + 统一 24h 最近抓包与过期留痕', async () => {
  const { createCircadianEngine } = await import('../src/memory-v3/circadian-engine.js');
  const dir = makeTmpDir();
  const dual = openDualDatabases(path.join(dir, 'memory-store'));
  let mockBootMs = Date.parse('2026-12-27T08:00:00+08:00');
  const circ = createCircadianEngine(dual.runtimeDb, { getBootAtMs: () => mockBootMs });

  try {
    // 1) 复现 12-27 白天 + 12-28 00:01 刚跨零点发 1 条：绝不可提前锁死
    for (let h = 8; h <= 21; h += 2) {
      for (let k = 0; k < 4; k += 1) {
        circ.recordOwnerMessage(`day1_${h}_${k}`, Date.parse(`2026-12-27T${String(h).padStart(2, '0')}:10:00+08:00`) + k * 60_000);
      }
    }
    const tMidnight = Date.parse('2026-12-28T00:01:43+08:00');
    circ.recordOwnerMessage('凌晨第一句', tMidnight);
    const stMid = circ.getStatus(tMidnight + 1000);
    assert.notEqual(stMid.learningMode, 'locked', '跨零点仅 1 小时 1 条消息绝不能草率锁死');

    // 2) 凌晨 2~3 点高活跃 + 03:49~14:31 实测睡眠开机 -> 学习谷底必须避开 2~3 点高峰
    for (let k = 0; k < 20; k += 1) {
      circ.recordOwnerMessage(`late2_${k}`, Date.parse('2026-12-28T02:15:00+08:00') + k * 30_000);
      circ.recordOwnerMessage(`late3_${k}`, Date.parse('2026-12-28T03:20:00+08:00') + k * 30_000);
    }
    mockBootMs = Date.parse('2026-12-28T14:31:37+08:00');
    const bootRes = circ.probeSystemBootWake(Date.parse('2026-12-28T14:35:00+08:00'));
    assert.equal(bootRes.wokeByBoot, true);
    const stAfterBoot = circ.getStatus(Date.parse('2026-12-28T14:40:00+08:00'));
    assert.ok(stAfterBoot.sleepSpansCount >= 1, '开机判醒应记录实测睡眠区间');
    assert.ok(
      stAfterBoot.learnedSleepStartHour >= 4 && stAfterBoot.learnedSleepStartHour <= 6,
      `学习睡眠谷底起点应避开 2~3 点高峰落在 4~6 点，实际=${stAfterBoot.learnedSleepStartHour}`,
    );

    // 3) 晚起（14:31 醒）时 Borbély 24h 曲线按常态起床锚点渲染，不再出现 14→15 点断崖跳升
    const cfgOwl = createDefaultAutonomyV3Config();
    cfgOwl.nightOwlMode = true;
    cfgOwl.nightOwlCircFloor = 0.70;
    const borb = computeBorbelyCircadian({
      nowMs: Date.parse('2026-12-28T14:40:00+08:00'),
      circadianStatus: stAfterBoot,
      cfg: cfgOwl,
      driveState: {},
    });
    assert.ok(borb.todayWakeHour > 14 && borb.todayWakeHour < 15);
    assert.ok(borb.currentHour > 14 && borb.currentHour < 15);
    const jump14to15 = Math.abs(borb.curve24h[15].clarity - borb.curve24h[14].clarity);
    assert.ok(jump14to15 < 0.25, `24h 曲线 14→15 点应平滑无直角断崖，实际差值=${jump14to15}`);
  } finally {
    dual.checkpointAndClose();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 4) 统一 24h 最近抓包（latestCatch）优先展示最新跨通道抓包，过期 >24h 自动隐藏，且近 24h 过期本子留痕可见
  const dir2 = makeTmpDir();
  const convMap = new Map();
  const getSt = (k) => {
    if (!convMap.has(k)) convMap.set(k, { key: k, recentMessages: [] });
    return convMap.get(k);
  };
  const oldSleepBustMs = Date.parse('2026-12-26T19:59:10+08:00');
  const sys = createAutonomySystemV3({
    rootDir: dir2,
    stateDir: path.join(dir2, 'state'),
    getCfg: () => ({ ownerQQ: 10001 }),
    getSocialV2: () => ({ paused: false, conversations: convMap }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    isOnebotOnline: () => true,
    isOwnerChatSessionKey: (k) => k === 'qq:private:10001',
    getSocialV2State: getSt,
    isSessionAllowed: () => true,
    getSqliteMemory: () => ({
      circadian: {
        getStatus: () => ({
          lastBustedAtMs: oldSleepBustMs,
          lastBustedTimeStr: '2026-12-26 19:59:10',
          lastBustedAction: '跑到群「1139415109」里发消息聊天了',
          learnedSleepStartHour: 4,
          learnedSleepEndHour: 11,
        }),
      },
    }),
  });
  try {
    const tNow = Date.parse('2026-12-28T14:40:00+08:00');
    const snapOldOnly = sys.getLiveSnapshot(tNow);
    assert.equal(snapOldOnly.latestCatch, null, '超过 24h 的陈旧晚安抓包应自动隐藏');

    // 写入一条今日凌晨 03:14 的失联抓包（已过 6h 本子上下文窗口，但仍在 24h 内）
    const tCatch = Date.parse('2026-12-28T03:14:32+08:00');
    sys.repo.upsertNotebookEntry({
      dedupeKey: 'drop:test',
      triggerKind: 'cross_channel_drop',
      causeSummary: '热聊停在你上一句后 6 分钟未回私聊',
      observedChannel: 'group',
      observedApp: 'group',
      observedDetail: '跑到群「1139415109」里发消息聊天了',
      status: 'escalated',
      ttlMs: 6 * 3600_000,
      nowMs: tCatch,
    });
    const snapRecent = sys.getLiveSnapshot(tNow);
    assert.ok(snapRecent.latestCatch, '24h 内的失联跨通道抓包必须显示在 latestCatch');
    assert.equal(snapRecent.latestCatch.badge, '失联抓包');
    assert.equal(snapRecent.latestCatch.timeStr, '2026-12-28 03:14:32');
    assert.ok(snapRecent.latestCatch.summary.includes('1139415109'));
    assert.equal(snapRecent.expectationNotebook.length, 0, '超过 6h 的条目不再占用活跃上下文');
    assert.equal(snapRecent.expectationNotebookRecent.length, 1, '超过 6h 但在 24h 内的条目应在近 24h 历史留痕可见');
  } finally {
    sys.close();
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});
