/**
 * 「离开之后的你 → 生活（纯事件日程 + 6 标签文字衣柜）」专项单测 (scripts/test-after-you-life.mjs)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAfterYouLife, WARDROBE_TAGS } from '../src/after-you-life.js';
import { createAfterYouLifeRoutes } from '../src/routes/after-you-life.js';
import { createWaitAndInspectRoutes } from '../src/routes/social-v2-wait-and-inspect.js';
import { createWakePromptAndScheduler } from '../src/bridge/wake-prompt-and-scheduler.js';
import { buildZoneCCompanionScene } from '../src/autonomy/compose-and-judge.js';
import { getBeijingParts } from '../src/circadian-phase.js';

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-life-test-'));
}

function makeFakeReqRes({ method = 'GET', urlPath = '/', headers = {}, body = null } = {}) {
  const resState = { status: 0, json: null };
  const req = { method, headers };
  const res = {};
  const url = new URL(`http://127.0.0.1:3120${urlPath}`);
  const helpers = {
    readBody: async () => body ?? {},
    sendJson: (payload, status = 200) => {
      resState.status = status;
      resState.json = payload;
    },
  };
  return { req, res, url, helpers, resState };
}

test('1. 严格 6 标签校验：合法 6 标签均可通过，任意非法标签抛错拒绝', () => {
  const root = makeTempRoot();
  const life = createAfterYouLife({ rootDir: root });
  try {
    assert.deepEqual([...WARDROBE_TAGS], ['休闲', '制服', '睡衣', '情趣', '礼服', '性感']);
    for (const tag of WARDROBE_TAGS) {
      const it = life.addWardrobeItem({ tag, name: `${tag}测试款`, description: `${tag}细节`, naiTags: `${tag}_tag` });
      assert.equal(it.tag, tag);
    }
    assert.throws(() => life.addWardrobeItem({ tag: '居家服', name: '宽松居家服' }), /衣柜标签非法/);
    assert.throws(() => life.addWardrobeItem({ tag: '运动', name: '运动服' }), /衣柜标签非法/);
    assert.throws(() => life.addWardrobeItem({ tag: '', name: '无标签' }), /衣柜标签非法/);

    const first = life.getSnapshot().wardrobe[0];
    assert.throws(() => life.updateWardrobeItem(first.id, { tag: 'cosplay' }), /衣柜标签非法/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('2. 纯事件驱动日程：默认在家、Bot 新增外出后切换外出态、结束或删除后自动回到在家', () => {
  const root = makeTempRoot();
  // 固定在北京时间 2026-12-25 14:00
  let nowMs = Date.parse('2026-12-25T14:00:00+08:00');
  const life = createAfterYouLife({ rootDir: root, now: () => nowMs });
  try {
    const emptySnap = life.getSnapshot();
    assert.equal(emptySnap.locationMode, 'home');
    assert.equal(emptySnap.todayEvents.length, 0);
    assert.equal(emptySnap.effectiveWear, null);
    // 空衣柜绝不编造宽松居家服
    const emptyPrompt = life.buildOwnerPrivatePromptInjection();
    assert.ok(emptyPrompt.includes('默认在家'));
    assert.ok(emptyPrompt.includes('未指定'));
    assert.ok(emptyPrompt.includes('严禁编造'));

    const casual = life.addWardrobeItem({ tag: '休闲', name: '奶白毛衣牛仔裤', description: '软糯修身', naiTags: 'white sweater, jeans' });
    const pj = life.addWardrobeItem({ tag: '睡衣', name: '黑色真丝吊带睡裙', description: '凉滑贴身', naiTags: 'black silk nightgown' });

    // 默认在家自动取睡衣
    assert.equal(life.getSnapshot().effectiveWear?.id, pj.id);

    // 14:00 时新增 15:00-18:00 逛街陪老公买衣服（未来事件，此刻仍在家）
    const ev = life.upsertEvent({
      date: '2026-12-25',
      start: '15:00',
      end: '18:00',
      activity: '逛街陪老公买衣服',
      location: '万象城',
      isOuting: true,
      outfitName: casual.name,
      source: 'bot',
    });
    assert.equal(life.getSnapshot().locationMode, 'home');
    const upcomingCtx = life.buildAutonomyScheduleContext(nowMs);
    assert.equal(upcomingCtx?.kind, 'upcoming');
    assert.ok(upcomingCtx?.summary.includes('逛街陪老公买衣服'));

    // 时间来到 15:30：进入外出状态并自动切到绑定的休闲装
    nowMs = Date.parse('2026-12-25T15:30:00+08:00');
    const outSnap = life.getSnapshot();
    assert.equal(outSnap.locationMode, 'outing');
    assert.equal(outSnap.activeEvent?.id, ev.id);
    assert.equal(outSnap.effectiveWear?.id, casual.id);
    assert.equal(outSnap.wearSource, 'schedule');
    const activeCtx = life.buildAutonomyScheduleContext(nowMs);
    assert.equal(activeCtx?.kind, 'active');
    assert.ok(activeCtx?.summary.includes('万象城'));

    // Zone C 感知真实行程
    const zoneC = buildZoneCCompanionScene({ nowMs, driveState: {}, dailyScheduleSlot: activeCtx, sessionKey: 'qq:private:100' });
    assert.ok(zoneC.includes('逛街陪老公买衣服'));

    // 时间来到 18:10：外出结束，自动回到在家并默认穿睡衣
    nowMs = Date.parse('2026-12-25T18:10:00+08:00');
    const backHomeSnap = life.getSnapshot();
    assert.equal(backHomeSnap.locationMode, 'home');
    assert.equal(backHomeSnap.activeEvent, null);
    assert.equal(backHomeSnap.effectiveWear?.id, pj.id);
    assert.equal(life.buildAutonomyScheduleContext(nowMs), null);

    // 删除事件
    life.removeEvent({ date: '2026-12-25', id: ev.id });
    assert.equal(life.getDayEvents('2026-12-25').length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('3. 双轨穿着锁定 & 禁穿衣柜外衣服校验', () => {
  const root = makeTempRoot();
  let nowMs = Date.parse('2026-12-25T20:00:00+08:00');
  const life = createAfterYouLife({ rootDir: root, now: () => nowMs });
  try {
    life.addWardrobeItem({ tag: '睡衣', name: '白衬衫宽袖睡衣' });
    const lingerie = life.addWardrobeItem({ tag: '情趣', name: '蕾丝挂脖系带款', description: '黑色透肤蕾丝', naiTags: 'black lace lingerie' });

    // 禁止穿衣柜外的衣服
    assert.throws(() => life.wearOutfit({ outfitName: '宽松居家服', lockedBy: 'bot' }), /严禁穿衣柜外/);

    // 显式换上情趣并锁定
    life.wearOutfit({ outfitName: lingerie.name, locked: true, lockedBy: 'bot', reason: '私聊要求换上' });
    const snap1 = life.getSnapshot();
    assert.equal(snap1.effectiveWear?.id, lingerie.id);
    assert.equal(snap1.wearLocked, true);

    // 即使时间流逝（在家状态），锁定态也不会被自动切回睡衣
    nowMs = Date.parse('2026-12-25T21:30:00+08:00');
    assert.equal(life.getSnapshot().effectiveWear?.id, lingerie.id);

    // 清空留白并锁定
    life.wearOutfit({ clear: true, locked: true, lockedBy: 'owner' });
    assert.equal(life.getSnapshot().effectiveWear, null);
    assert.equal(life.getSnapshot().wearSource, 'cleared');

    // 删除不存在衣物抛错
    assert.throws(() => life.removeWardrobeItem('wd_not_exist'), /未找到/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('4. 控制台路由拦截 Agent Token；Agent 路由严格仅放行主人私聊', async () => {
  const root = makeTempRoot();
  const life = createAfterYouLife({ rootDir: root });
  try {
    const adminHandler = createAfterYouLifeRoutes({ afterYouLife: life, log: () => {} });
    // Agent token 调控制台接口必须 403
    const a1 = makeFakeReqRes({ method: 'GET', urlPath: '/api/after-you/life', headers: { 'x-agent-token': 'tok-1' } });
    assert.equal(await adminHandler(a1.req, a1.res, a1.url, a1.helpers), true);
    assert.equal(a1.resState.status, 403);

    // 管理员可正常新增衣物
    const a2 = makeFakeReqRes({
      method: 'POST',
      urlPath: '/api/after-you/life/wardrobe/add',
      body: { tag: '制服', name: '黑色OL包臀裙', description: '白衬衫配黑短裙', naiTags: 'white shirt, black pencil skirt' },
    });
    assert.equal(await adminHandler(a2.req, a2.res, a2.url, a2.helpers), true);
    assert.equal(a2.resState.status, 200);
    assert.equal(a2.resState.json.item.tag, '制服');

    // Agent 路由权限校验
    const agentHandler = createWaitAndInspectRoutes({
      afterYouLife: life,
      agentTokenOk: (key, tok) => (key === 'qq:group:999' && tok === 'grp-tok') || (key === 'qq:private:100' && tok === 'owner-tok'),
      v2SessionAllowed: () => true,
      isOwnerAgentToken: (tok) => tok === 'owner-tok',
      isOwnerChatSessionKey: (key) => key === 'qq:private:100',
    });

    // 群聊尝试查看或调整一律 403
    const g1 = makeFakeReqRes({ method: 'GET', urlPath: '/api/socialV2/schedule-view?key=qq:group:999', headers: { 'x-agent-token': 'grp-tok' } });
    assert.equal(await agentHandler(g1.req, g1.res, g1.url, g1.helpers), true);
    assert.equal(g1.resState.status, 403);

    const g2 = makeFakeReqRes({ method: 'POST', urlPath: '/api/socialV2/wardrobe-wear', headers: { 'x-agent-token': 'grp-tok' }, body: { key: 'qq:group:999', outfit: '黑色OL包臀裙' } });
    assert.equal(await agentHandler(g2.req, g2.res, g2.url, g2.helpers), true);
    assert.equal(g2.resState.status, 403);

    // 主人私聊正常调换装与新增日程
    const today = getBeijingParts().dateStr;
    const o1 = makeFakeReqRes({
      method: 'POST',
      urlPath: '/api/socialV2/schedule-adjust',
      headers: { 'x-agent-token': 'owner-tok' },
      body: { key: 'qq:private:100', action: 'add', date: today, start: '19:00', end: '21:00', activity: '和老公吃晚饭', isOuting: true, outfit: '黑色OL包臀裙' },
    });
    assert.equal(await agentHandler(o1.req, o1.res, o1.url, o1.helpers), true);
    assert.equal(o1.resState.status, 200);
    assert.equal(o1.resState.json.event.source, 'bot');

    const o2 = makeFakeReqRes({
      method: 'POST',
      urlPath: '/api/socialV2/wardrobe-wear',
      headers: { 'x-agent-token': 'owner-tok' },
      body: { key: 'qq:private:100', outfit: '黑色OL包臀裙', reason: '出门吃晚饭' },
    });
    assert.equal(await agentHandler(o2.req, o2.res, o2.url, o2.helpers), true);
    assert.equal(o2.resState.status, 200);
    assert.equal(o2.resState.json.item.name, '黑色OL包臀裙');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('5. 端到端唤醒提示词隔离：主人私聊注入生活衣柜且屏蔽好感度/旧心情，群聊零泄露且保留好感度', () => {
  const root = makeTempRoot();
  const life = createAfterYouLife({ rootDir: root });
  try {
    const today = getBeijingParts().dateStr;
    const outfitName = '绯红透肤蕾丝套装';
    life.addWardrobeItem({ tag: '情趣', name: outfitName, description: '黑色蕾丝挂脖系带', naiTags: 'red black lace lingerie' });
    life.wearOutfit({ outfitName, locked: true, lockedBy: 'bot', reason: '主人私聊要求' });
    life.upsertEvent({
      date: today,
      start: '00:00',
      end: '23:59',
      activity: '逛街陪老公买衣服',
      location: '万象城',
      isOuting: true,
      outfitName,
      source: 'bot',
    });

    const cfg = {
      ownerQQ: '100',
      socialV2: {
        enabled: true,
        memoryV2: { enabled: true },
        affection: { enabled: true, llmEvalEnabled: true },
      },
    };
    const conversations = new Map();
    const getSocialV2State = (key) => {
      if (!conversations.has(key)) {
        conversations.set(key, {
          key,
          agentToken: `tok_${key}`,
          recentMessages: [{ seq: 1, time: Date.now(), sender: key.includes('private') ? '老公' : '群友A', userId: '100', plain: '在吗', text: '在吗', isSelf: false }],
          unread: [{ seq: 1, time: Date.now(), sender: key.includes('private') ? '老公' : '群友A', userId: '100', plain: '在吗', text: '在吗', isSelf: false }],
          pendingEvents: [],
          pendingPokes: [],
          wakeConfig: { mode: 'diving', infinite: true, triggers: { atMention: true } },
          wakeSeq: 1,
          lastUnreadSeq: 1,
          lastReadSeq: 0,
        });
      }
      return conversations.get(key);
    };

    const scheduler = createWakePromptAndScheduler({
      TURN_BUSY_LEASE_MS: 60_000,
      MAX_SEEN_MESSAGE_IDS: 100,
      cfg,
      socialV2: { paused: false, conversations },
      sqliteMemory: { buildPromptInjection: () => '', recordEvent: () => {}, clearRecentInjections: () => {} },
      runtimeDb: null,
      sharedMemory: { buildPromptInjection: () => '' },
      afterYouLife: life,
      groupStyleManager: { buildPromptInjection: () => '', observeMessage: () => {} },
      ncmTogether: null,
      semanticAux: null,
      extensionManager: null,
      ownerProactiveScheduler: {
        getOwnerProactiveSchedule: () => ({ slots: [] }),
        scheduleProactiveCheckV2: () => {},
      },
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
      getSelfUserId: () => '99999',
      getStickerEntries: () => [],
      canonicalV2Key: (k) => String(k || ''),
      allowed: () => true,
      isOwnerQqSessionKey: (k) => k === 'qq:private:100',
      isOwnerChatSessionKey: (k) => k === 'qq:private:100',
      isOwnerPrivateSessionKey: (k) => k === 'qq:private:100',
      isOwnerUser: (u) => String(u) === '100',
      getSocialV2State,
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
      roleForWake: () => ({ full: true, text: '双子星猫人设' }),
      selfIdentityTextV2: () => '',
      extractContextQueryV2: () => '在吗',
      formatMemoryV2: () => '',
      resolveSessionPromptHintsV2: () => ({ participationHintEnabled: true, proactiveHintEnabled: true }),
      formatParticipationV2: () => '',
      getVisibleStickerEntries: () => [],
      v2ToolEnabled: () => true,
      replyTimingV2: () => ({ remainingQuietMs: 0, quietMs: 0 }),
      formatInitialPromptV2: () => '【近期对话】',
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

    const ownerPrompt = scheduler.buildWakePromptV2('qq:private:100', 'private');
    assert.ok(ownerPrompt.includes('【此刻生活与文字衣柜（仅主人私聊）】'), '主人私聊必须注入生活日程与衣柜区块');
    assert.ok(ownerPrompt.includes('逛街陪老公买衣服'), '主人私聊必须包含当前日程事件');
    assert.ok(ownerPrompt.includes(outfitName), '主人私聊必须包含当前穿着');
    assert.ok(!ownerPrompt.includes('【三维六级好感度'), '主人私聊必须屏蔽三维六级好感度指导');
    assert.ok(!ownerPrompt.includes('【好感度姿态'), '主人私聊必须屏蔽极速模式好感度姿态指导');
    assert.ok(!ownerPrompt.includes('【心情与日常】'), '主人私聊不得残留旧【心情与日常】');
    assert.ok(!ownerPrompt.includes('按普通群友节奏'), '主人私聊不得残留普通群友语气');

    const groupPrompt = scheduler.buildWakePromptV2('qq:group:999', 'atMention');
    assert.ok(!groupPrompt.includes('【此刻生活与文字衣柜'), '群聊严禁注入生活日程与衣柜区块');
    assert.ok(!groupPrompt.includes('逛街陪老公买衣服'), '群聊严禁泄露主人私聊日程事件');
    assert.ok(!groupPrompt.includes(outfitName), '群聊严禁泄露情趣衣物名称');
    assert.ok(
      groupPrompt.includes('【三维六级好感度') || groupPrompt.includes('【好感度姿态(-20~100)】'),
      '群聊必须保留好感度指导',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
