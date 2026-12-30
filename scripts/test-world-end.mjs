#!/usr/bin/env node
/**
 * 「世界的尽头 (world-end)」端到端契约与隔离红线测试 (scripts/test-world-end.mjs)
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
} from '../src/world-end/index.js';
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
      getOwnerMessages: () => [{ text: '先说结论再说步骤，别绕弯子', ts: Date.now() }],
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

test('2. 0-Token 指纹、轻量无状态蒸馏、CRUD 与 owner_private 隐私绝对隔离', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-end-on-'));
  try {
    let cfg = normalizeWorldEndConfig({ enabled: true, blindspotObserve: true });
    const nowMs = Date.UTC(2026, 11, 30, 15, 0, 0); // 北京时间 23:00
    const ownerMsgs = [
      { text: '1. 先看结论，再看步骤和注意事项。', ts: nowMs - 300_000 },
      { text: '2. 接口字段必须和前端 1:1 对齐，不要留死代码。', ts: nowMs - 200_000 },
      { text: '这个动画的发丝级工艺挺舒服的，继续保持。', ts: nowMs - 100_000 },
      { text: '别急着开工，先把需求边界反问清楚。', ts: nowMs - 50_000 },
    ];
    const mgr = createWorldEndManager({
      stateDir: tmpDir,
      getConfig: () => cfg,
      getOwnerMessages: () => ownerMsgs,
      getGroupMessages: () => [{ text: '群里今天都在聊新番', ts: nowMs }],
      getActiveRoleName: () => '双子星猫',
      chatJsonFn: async () => ({
        items: [
          { category: 'style', title: '结论先行节奏', text: '沟通工程问题偏好先结论后步骤，忌讳空泛套话。' },
          { category: 'blindspot', title: '熬夜连轴推进', text: '专注攻坚时容易忽略休息时间，适合在合适节点轻声提醒。' },
        ],
      }),
    });

    const obs = mgr.observeIncomingMessage({ isOwner: true, isGroup: false, text: '先说结论', ts: nowMs });
    assert.equal(obs.observed, true);

    const dist = await mgr.runDistillation({ trigger: 'manual' });
    assert.equal(dist.ok, true);
    assert.equal(dist.addedCount, 2);
    assert.ok(dist.fingerprint.avgChars > 10);
    assert.ok(dist.fingerprint.structuredPct >= 50);

    // 未确认的 pending 条目不会注入档案正文（但指纹已存在）；确认后注入，且严禁泄露到群聊
    const snapBefore = mgr.getStateSnapshot({ activeRole: '双子星猫' });
    assert.equal(snapBefore.ownerProfile.length, 2);
    assert.equal(snapBefore.ownerProfile[0].status, 'pending');

    for (const it of snapBefore.ownerProfile) {
      assert.equal(mgr.updateProfileItem({ id: it.id, status: 'confirmed' }).ok, true);
    }

    // 隐私红线：非 owner_private 必须严格返回空串
    assert.equal(mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: false }), '');
    assert.equal(mgr.buildOwnerPrivatePromptInjection({}), '');

    // 主人私聊正常注入，且包含按激活角色人格演绎的提示
    const inj = mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: true, activeRoleName: '双子星猫' });
    assert.ok(inj.includes('结论先行节奏'));
    assert.ok(inj.includes('双子星猫'));

    // 关闭盲区观察后，blindspot 条目立即从注入剔除
    cfg = normalizeWorldEndConfig({ ...cfg, blindspotObserve: false });
    const injNoBlind = mgr.buildOwnerPrivatePromptInjection({ isOwnerPrivate: true, activeRoleName: '双子星猫' });
    assert.equal(injNoBlind.includes('熬夜连轴推进'), false);

    // 敏感凭据拦截
    const blocked = mgr.addProfileItem({ category: 'style', title: '泄露测试', text: '我的密钥是 sk-1234567890abcdef' });
    assert.equal(blocked.ok, false);

    // 手动增改删与磁盘持久化恢复
    const added = mgr.addProfileItem({ category: 'interest', title: '喜欢钢琴曲', text: '写代码时常听克制慢板钢琴曲。' });
    assert.equal(added.ok, true);
    assert.equal(mgr.updateProfileItem({ id: added.item.id, text: '深夜偏好纯钢琴曲。' }).ok, true);
    assert.equal(mgr.deleteProfileItem({ id: added.item.id }).ok, true);
    mgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3. 黑话 0-Token PMI 预筛、usageMode 权限区分与 owner_private 作用域隔离', () => {
  const cands = prescreenSlangCandidatesZeroToken([
    { sender: 'A', text: '这波发丝级工艺真的绝了，yyds' },
    { sender: 'B', text: '确实是发丝级工艺，yyds 没毛病' },
    { sender: 'C', text: '昨天看那个「冷启动」梗笑死' },
  ]);
  assert.ok(cands.some((c) => c.content.toLowerCase() === 'yyds' || c.content.includes('冷启动')));

  assert.equal(normalizeSlangScope('private'), 'owner_private');
  assert.equal(normalizeSlangScope('owner_private'), 'owner_private');
  assert.equal(slangScopeVisible('owner_private', 'group:123456', { isOwnerPrivate: false }), false);
  assert.equal(slangScopeVisible('owner_private', 'private:10001', { isOwnerPrivate: true }), true);

  const entries = [
    createSlangEntry({
      content: '发丝级工艺',
      meaning: '形容前端 1px 边框做到极致细腻',
      scope: 'owner_private',
      usageMode: SLANG_USAGE_MODE.UNDERSTAND_ONLY,
      status: SLANG_STATUS.CONFIRMED,
    }),
    createSlangEntry({
      content: '稳如老狗',
      meaning: '表示系统非常稳定',
      scope: 'global',
      usageMode: SLANG_USAGE_MODE.CAN_USE,
      status: SLANG_STATUS.CONFIRMED,
    }),
  ];

  // 群聊不可见 owner_private 黑话，且标注「可自然玩梗」
  const groupBlock = buildSlangContext(entries, 8, 'group:888', { isOwnerPrivate: false });
  assert.equal(groupBlock.includes('发丝级工艺'), false);
  assert.ok(groupBlock.includes('稳如老狗'));
  assert.ok(groupBlock.includes('可自然玩梗'));

  // 主人私聊可见 owner_private 黑话，并准确标注「仅理解含义」
  const ownerBlock = buildSlangContext(entries, 8, 'private:10001', { isOwnerPrivate: true });
  assert.ok(ownerBlock.includes('发丝级工艺'));
  assert.ok(ownerBlock.includes('仅理解含义，不主动玩梗'));
});

test('4. 分群画风 autoLearn 配置持久化与 worldEnd 断电守卫', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-auto-'));
  try {
    const gsCfg = normalizeGroupStyleConfig({ enabled: true, autoLearn: true });
    assert.equal(gsCfg.autoLearn, true);
    let llmCalls = 0;
    const mgr = createGroupStyleManager({ stateDir: tmpDir, getConfig: () => gsCfg });
    const msgs = [
      { sender: 'A', text: '草这波真的离谱' },
      { sender: 'B', text: '确实太下饭了哈哈' },
      { sender: 'C', text: '笑死，下把一定赢' },
    ];
    // worldEnd 断电时不触发自动学习
    assert.equal(mgr.maybeAutoLearnFromIncoming({
      scope: 'group:777',
      messages: msgs,
      chatJsonFn: async () => { llmCalls += 1; return { styles: [] }; },
      worldEndEnabled: false,
      minHumanMessages: 1,
    }), false);
    assert.equal(llmCalls, 0);

    // worldEnd 通电后需攒满 minHumanMessages 阈值（最小 3 条）才触发一次异步轻量学习
    const callOpts = {
      scope: 'group:777',
      messages: msgs,
      chatJsonFn: async () => { llmCalls += 1; return { styles: [{ situation: '翻车时', expression: '调侃一句太下饭' }] }; },
      worldEndEnabled: true,
      minHumanMessages: 3,
    };
    assert.equal(mgr.maybeAutoLearnFromIncoming(callOpts), false);
    assert.equal(mgr.maybeAutoLearnFromIncoming(callOpts), false);
    assert.equal(mgr.maybeAutoLearnFromIncoming(callOpts), true);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(llmCalls, 1);
    assert.equal(mgr.list({ scope: 'group:777' }).length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('5. HTTP 处理器对齐契约并拒绝 Agent Token 越权访问', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-end-http-'));
  try {
    const cfg = { worldEnd: normalizeWorldEndConfig({}), groupStyle: normalizeGroupStyleConfig({}) };
    const mgr = createWorldEndManager({ stateDir: tmpDir, getConfig: () => cfg.worldEnd });
    const handler = createWorldEndHttpHandler({
      cfg,
      worldEndManager: mgr,
      slangEntries: [],
      getRoleName: () => '双子星猫',
      log: () => {},
    });

    // Agent Token 必须被 403 拒绝
    const rAgent = makeMockRes();
    const handledAgent = await handler(
      { method: 'GET', headers: { 'x-agent-token': 'tok' } },
      null,
      new URL('http://127.0.0.1/api/world-end/state'),
      { readBody: async () => ({}), sendJson: rAgent.sendJson },
    );
    assert.equal(handledAgent, true);
    assert.equal(rAgent.out.status, 403);

    // GET /api/world-end/state 返回完整契约字段
    const rState = makeMockRes();
    await handler(
      { method: 'GET', headers: {} },
      null,
      new URL('http://127.0.0.1/api/world-end/state'),
      { readBody: async () => ({}), sendJson: rState.sendJson },
    );
    assert.equal(rState.out.status, 200);
    assert.equal(rState.out.json.ok, true);
    assert.equal(rState.out.json.activeRole, '双子星猫');
    assert.equal(rState.out.json.config.enabled, false);
    assert.equal(rState.out.json.sources.length, 2);
    assert.equal(rState.out.json.futureSlots.length, 4);

    // POST /api/world-end/config 通电 + POST /api/world-end/distill 成功
    const rCfg = makeMockRes();
    await handler(
      { method: 'POST', headers: {} },
      null,
      new URL('http://127.0.0.1/api/world-end/config'),
      { readBody: async () => ({ enabled: true }), sendJson: rCfg.sendJson },
    );
    assert.equal(rCfg.out.json.ok, true);
    assert.equal(rCfg.out.json.config.enabled, true);

    const rDist = makeMockRes();
    await handler(
      { method: 'POST', headers: {} },
      null,
      new URL('http://127.0.0.1/api/world-end/distill'),
      { readBody: async () => ({ trigger: 'manual' }), sendJson: rDist.sendJson },
    );
    assert.equal(rDist.out.status, 200);
    assert.equal(rDist.out.json.ok, true);
    assert.ok(typeof rDist.out.json.deltaTicks === 'number');
    mgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. analyzeOwnerFingerprint 空样本与真实样本输出稳定', () => {
  const empty = analyzeOwnerFingerprint([]);
  assert.equal(empty.avgChars, 0);
  assert.equal(empty.metricsCount, 6);
  const real = analyzeOwnerFingerprint([
    { text: '先说结论，再给步骤。', ts: Date.UTC(2026, 11, 30, 14, 0, 0) },
    { text: '别写多余注释，直接保持精简。', ts: Date.UTC(2026, 11, 30, 14, 30, 0) },
  ]);
  assert.ok(real.avgChars > 8);
  assert.ok(real.punctuationStyle.includes('·'));
});
