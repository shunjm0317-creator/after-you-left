import assert from 'node:assert/strict';
import { createAutonomySystemV3 } from '../src/autonomy/index.js';
import {
  classifyDesktopWindow,
  isOwnerAwayFromPc,
} from '../src/autonomy/expectation-watch.js';
import {
  buildGroupSceneHookPrompt,
  buildPrivateSceneHookPrompt,
  detectSceneWatchFromOwnerMessage,
  parseOwnerDurationMinutes,
} from '../src/scene-watch-hooks.js';
import {
  buildZoneCCompanionScene,
  judgeProactiveDraft,
} from '../src/autonomy/compose-and-judge.js';
import { createAutonomyRoutes } from '../src/routes/autonomy.js';
import {
  buildGroupNotebookNotePayload,
  evaluateReplyGuard,
  extractGroupNotebookNotes,
  extractStreamableFastReplyPrefix,
  parseV2FastEnvelope,
} from '../src/v2-hybrid-speedup.js';
import { stripHiddenProactiveTags } from '../src/owner-proactive.js';

let passed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (err) {
    console.error(`❌ ${name}:`, err);
    process.exitCode = 1;
  }
}

function makeHarness({ initialFg = null, capturePath = 'state/media-cache/img_test123.jpg' } = {}) {
  const ownerKey = 'qq:private:10001';
  const groupKey = 'qq:group:88001';
  const convMap = new Map([
    [ownerKey, { unread: [], lastUnreadSeq: 12, lastIncomingAt: 0 }],
    [groupKey, { unread: [], lastUnreadSeq: 5, lastIncomingAt: 0 }],
  ]);
  const wakes = [];
  let fgState = initialFg;

  const petSw = {
    getForegroundStateForExpectation: () => fgState,
    captureFreshFrameForInput: async () => (capturePath ? { filePath: capturePath, ts: Date.now() } : null),
  };

  const v3 = createAutonomySystemV3({
    getCfg: () => ({ ownerQQ: '10001', proactiveGroupIds: [] }),
    getSocialV2: () => ({ paused: false, conversations: convMap }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    isOnebotOnline: () => true,
    isOwnerChatSessionKey: (k) => k === ownerKey,
    getSocialV2State: (k) => convMap.get(k) || null,
    isSessionAllowed: () => true,
    isConversationBusyV2: () => false,
    sendWakePromptV2: async (k, reason) => { wakes.push({ key: k, reason }); },
    getPetScreenWatch: () => petSw,
    randomFn: () => 0.99, // 防止普通威布尔随机干扰桌面核验测试
  });

  return {
    v3,
    ownerKey,
    groupKey,
    convMap,
    wakes,
    setFg: (next) => { fgState = next; },
    cleanup: () => v3.close(),
  };
}

await runTest('1. 窗口 5 分类与离席/锁屏防误判', async () => {
  const seCfg = {
    awayIdleGuardMin: 3,
    videoIdleGuardMin: 15,
    workKeywords: ['workbuddy', 'code', 'cursor'],
    distractKeywords: ['douyin', '抖音', 'bilibili', 'b站'],
  };
  assert.equal(classifyDesktopWindow({ process: 'WorkBuddy.exe', title: 'WorkBuddy - Sprint' }, seCfg).category, 'work');
  assert.equal(classifyDesktopWindow({ process: 'WeChat.exe', title: '微信' }, seCfg).subKind, 'wechat');
  assert.equal(classifyDesktopWindow({ process: 'QQ.exe', title: 'QQ' }, seCfg).subKind, 'qq');
  assert.equal(classifyDesktopWindow({ process: 'chrome.exe', title: '抖音 - 记录美好生活' }, seCfg).category, 'browser_distract');
  assert.equal(classifyDesktopWindow({ process: 'chrome.exe', title: 'Node.js SQLite Docs' }, seCfg).category, 'browser_work');
  assert.equal(classifyDesktopWindow({ process: 'LockApp.exe', title: '' }, seCfg).category, 'lock');

  const now = Date.now();
  const lockClass = classifyDesktopWindow({ process: 'LockApp.exe', title: '' }, seCfg);
  assert.equal(isOwnerAwayFromPc({ process: 'LockApp.exe', updatedAt: now, idleSec: 5 }, lockClass, seCfg, now).away, true);

  const workClass = classifyDesktopWindow({ process: 'WorkBuddy.exe', title: 'WorkBuddy' }, seCfg);
  assert.equal(isOwnerAwayFromPc({ process: 'WorkBuddy.exe', updatedAt: now, idleSec: 185 }, workClass, seCfg, now).away, true);
  assert.equal(isOwnerAwayFromPc({ process: 'WorkBuddy.exe', updatedAt: now, idleSec: 60 }, workClass, seCfg, now).away, false);

  const vidClass = classifyDesktopWindow({ process: 'chrome.exe', title: '抖音', fullscreen: true }, seCfg);
  assert.equal(isOwnerAwayFromPc({ process: 'chrome.exe', title: '抖音', fullscreen: true, updatedAt: now, idleSec: 600 }, vidClass, seCfg, now).away, false);
  assert.equal(isOwnerAwayFromPc({ process: 'chrome.exe', title: '抖音', fullscreen: true, updatedAt: now, idleSec: 960 }, vidClass, seCfg, now).away, true);
});

await runTest('2. 未报备失联见工作窗口：10m 0-Token 静默记本子 → 20m 冷却 → 40m 升级唤醒', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_000_000_000;
    h.v3.updateConfig({
      sceneExpectation: {
        mode: 'full',
        midChatGraceMin: 10,
        workInitialAction: 'silent_note',
        workRecheckCooldownMin: 20,
        workEscalateTotalMin: 40,
      },
    });
    const cfg = h.v3.getConfigRecord().config;
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '嗯刚回来', t0);
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['那你歇会'], t0 + 60_000); // 热聊回复

    // 10 分钟后仍在 WorkBuddy → 0-Token 静默记入期望本子
    const t10 = t0 + 11 * 60_000;
    const fgWork = { online: true, process: 'WorkBuddy.exe', title: 'WorkBuddy', appLabel: 'WorkBuddy', idleSec: 15, windowStableSince: t0, updatedAt: t10 };
    const r1 = await h.v3.expectationWatch.evaluateDesktopTick({ nowMs: t10, cfg, driveState: h.v3.repo.getDriveState(), fgInfo: fgWork, leases: [] });
    assert.equal(r1.action, 'silent_note');
    assert.equal(r1.entry.status, 'noted');
    assert.equal(h.v3.listNotebookEntries({ nowMs: t10 }).length, 1);

    // 再过 15 分钟（冷却 20m 未到，总失联 25m）→ 不唤醒
    const t25 = t0 + 26 * 60_000;
    const r2 = await h.v3.expectationWatch.evaluateDesktopTick({ nowMs: t25, cfg, driveState: h.v3.repo.getDriveState(), fgInfo: { ...fgWork, updatedAt: t25 }, leases: [] });
    assert.equal(r2.action, 'none');

    // 再过 16 分钟（距初查 31m >= 20m，累计失联 41m >= 40m）→ 升级唤醒！
    const t41 = t0 + 42 * 60_000;
    const r3 = await h.v3.expectationWatch.evaluateDesktopTick({ nowMs: t41, cfg, driveState: h.v3.repo.getDriveState(), fgInfo: { ...fgWork, updatedAt: t41 }, leases: [] });
    assert.equal(r3.action, 'wake_private');
    assert.equal(r3.entry.status, 'escalated');
    assert.match(r3.causeSummary, /未回复/);

    // 同一段失联不会二次唤醒
    const t50 = t0 + 51 * 60_000;
    const r4 = await h.v3.expectationWatch.evaluateDesktopTick({ nowMs: t50, cfg, driveState: h.v3.repo.getDriveState(), fgInfo: { ...fgWork, updatedAt: t50 }, leases: [] });
    assert.equal(r4.action, 'none');
  } finally {
    h.cleanup();
  }
});

await runTest('3. 工作冷却期间中途切抖音/微信停满 5m 立即打断冷却 + 截图分级策略', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_010_000_000;
    h.v3.updateConfig({
      sceneExpectation: {
        mode: 'full',
        midChatGraceMin: 6,
        workRecheckCooldownMin: 20,
        workEscalateTotalMin: 40,
        distractDwellMin: 5,
        watchWechatQq: true,
        attachScreenshot: true,
      },
    });
    const cfg = h.v3.getConfigRecord().config;
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '在呢', t0);
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['等我一下'], t0 + 30_000);

    // 7m 见工作窗口 → 静默记本子进入 20m 冷却
    const t7 = t0 + 7.5 * 60_000;
    const r1 = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t7, cfg, driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'Code.exe', title: 'app.js', appLabel: 'app.js', idleSec: 5, windowStableSince: t0, updatedAt: t7 },
      leases: [],
    });
    assert.equal(r1.action, 'silent_note');

    // 冷却只过了 6 分钟，主人却在微信停满 5 分钟 → 立刻打断冷却并附 recommended 截帧
    const t13 = t0 + 13.5 * 60_000;
    const r2 = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t13, cfg, driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'WeChat.exe', title: '微信', appLabel: '微信', idleSec: 10, windowStableSince: t7 + 30_000, updatedAt: t13 },
      leases: [],
      captureFrame: async () => ({ filePath: 'state/media-cache/img_wx.jpg' }),
    });
    assert.equal(r2.action, 'wake_private');
    assert.equal(r2.screenshotMode, 'recommended');
    assert.equal(r2.screenshotPath, 'state/media-cache/img_wx.jpg');
  } finally {
    h.cleanup();
  }
});

await runTest('4. 报备「去写代码」钩子：摸鱼 5m 查岗、QQ 刚回消息不误抓、说写完了自动解绑', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_020_000_000;
    const hook = detectSceneWatchFromOwnerMessage('我去写代码了', t0, { workDurationMin: 120 });
    assert.equal(hook?.kind, 'work');

    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去写代码了', t0);
    const leases = h.v3.repo.listActiveLeases(t0 + 1000);
    assert.ok(leases.some((l) => l.kind === 'work'));

    const cfg = h.v3.getConfigRecord().config;
    // 刚说完 2 分钟内停在 QQ → 因为刚给双子星猫发过消息，不误抓
    const t2 = t0 + 2 * 60_000;
    const rQqEarly = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t2, cfg, driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'QQ.exe', title: 'QQ', appLabel: 'QQ', idleSec: 5, windowStableSince: t0, updatedAt: t2 },
      leases,
    });
    assert.equal(rQqEarly.action, 'none');

    // 10 分钟后停在抖音满 5 分钟 → 立即触发偏离查岗，抖音截帧为 optional
    const t10 = t0 + 10 * 60_000;
    const rDy = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t10, cfg, driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'chrome.exe', title: '抖音网页版', appLabel: '抖音网页版', idleSec: 8, windowStableSince: t0 + 4 * 60_000, updatedAt: t10 },
      leases,
      captureFrame: async () => ({ filePath: 'state/media-cache/img_dy.jpg' }),
    });
    assert.equal(rDy.action, 'wake_private');
    assert.equal(rDy.screenshotMode, 'optional');

    // 主人回私聊说写完了 → work 租约自动解绑
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '写完了', t10 + 60_000);
    assert.equal(h.v3.repo.listActiveLeases(t10 + 61_000).some((l) => l.kind === 'work'), false);
  } finally {
    h.cleanup();
  }
});

await runTest('5. 期望本子 6h 持久化、沉默留痕注入、回聊 2 轮自动转已摊牌与独立车道隔离', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_030_000_000;
    // 模拟普通私聊已连续 3 条未回暂停
    h.v3.repo.patchDriveState({ unanswered_count: 3 }, t0);
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '刚到家', t0);
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['吃饭没'], t0 + 20_000);
    h.v3.repo.patchDriveState({ unanswered_count: 3 }, t0 + 30_000);

    // 8 分钟后未回私聊却去群里冒泡 → 绝不抢跑打断正常群聊，改为 0-Token 静默记入私聊期望本子且不累加普通未回计数
    const t8 = t0 + 8 * 60_000;
    const bust = h.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      actionText: '在群里发了消息',
      groupKey: h.groupKey,
      nowMs: t8,
      triggerSeparateWake: true,
    });
    assert.equal(bust.busted, false);
    assert.equal(bust.silentNoted, true);
    assert.equal(h.v3.repo.getDriveState().unanswered_count, 3); // 未累加普通未回计数
    assert.equal(h.wakes.some((w) => w.reason === 'scene_hook_group'), false, '未报备失联进群绝不能抢跑 scene_hook_group 打断正常群聊');
    assert.equal(h.wakes.length, 0, '未报备失联进群仅静默记本子，不立刻轰炸私聊');

    // 条目静默留在 noted，后续私聊上下文自动带入
    const ctxLine = h.v3.buildNotebookContextLine(t8 + 60_000);
    assert.match(ctxLine, /期望本子/);

    // 主人回来聊 2 轮 → 自动转 addressed，不再重复注入上下文
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我回来啦', t8 + 120_000);
    assert.match(h.v3.buildNotebookContextLine(t8 + 121_000), /期望本子/);
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '别生气了嘛', t8 + 180_000);
    assert.equal(h.v3.buildNotebookContextLine(t8 + 181_000), '');
    const listAfter = h.v3.listNotebookEntries({ nowMs: t8 + 181_000 });
    assert.equal(listAfter[0].status, 'addressed');

    // 6 小时后自动过期
    assert.equal(h.v3.listNotebookEntries({ nowMs: t8 + 7 * 3600_000 }).length, 0);
  } finally {
    h.cleanup();
  }
});

await runTest('6. 零正向示例审计、关闭档位隔离、温顺品控豁免与 REST 路由', async () => {
  const grpPrompt = buildGroupSceneHookPrompt({ hook: { kind: 'sleep', scene: '晚安' }, elapsedMin: 12, actionText: '在群里说话', seq: 9, key: 'qq:group:1' });
  assert.equal(grpPrompt.includes('不是说去睡觉了吗'), false);
  assert.equal(grpPrompt.includes('不是去忙了吗'), false);

  const privPrompt = buildPrivateSceneHookPrompt({
    hook: { kind: 'work', scene: '去写代码' },
    causeSummary: '约 15 分钟前他说去写代码',
    observedDetail: '在微信停留约 5 分钟',
    screenshotPath: 'state/media-cache/img_1.jpg',
    screenshotMode: 'recommended',
    seq: 10,
    key: 'qq:private:1',
  });
  assert.match(privPrompt, /他并不知道你注意到了这件事/);
  assert.match(privPrompt, /单个句号「。」/);
  assert.match(privPrompt, /read_file/);

  const zoneC = buildZoneCCompanionScene({
    driveState: { unanswered_count: 1 },
    cfg: { sceneExpectation: { exemptSoftJudge: true } },
  });
  assert.equal(zoneC.includes('别质问'), false);

  const judgeExempt = await judgeProactiveDraft({
    draftText: '你到底在跟谁聊',
    cfg: { sceneExpectation: { exemptSoftJudge: true } },
    isSceneExpectation: true,
  });
  assert.equal(judgeExempt.decision, 'pass');
  assert.equal(judgeExempt.reasonCode, 'judge_exempt_scene_expectation');

  // 端到端校验：当存在未摊牌期望本子时，judgeOutgoingProactiveDraft 必须自动传入 isSceneExpectation 并豁免温顺品控
  const hJudge = makeHarness();
  try {
    hJudge.v3.repo.upsertNotebookEntry({
      causeSummary: '热聊到一半停在你上一句后，已约 9 分钟未回私聊',
      observedDetail: '在群里跟别人聊得起劲',
      status: 'noted',
    });
    const outRes = await hJudge.v3.judgeOutgoingProactiveDraft(hJudge.ownerKey, '转头晾我十几分钟 立刻给我滚回私聊来');
    assert.equal(outRes.decision, 'pass');
    assert.equal(outRes.reasonCode, 'judge_exempt_scene_expectation');
    assert.equal(outRes.text, '转头晾我十几分钟 立刻给我滚回私聊来');
  } finally {
    hJudge.cleanup();
  }

  // off 档位彻底关闭抓包与桌面核验，且路由 CRUD 正常
  const h = makeHarness();
  try {
    h.v3.updateConfig({ sceneExpectation: { mode: 'off', groupFirstRemark: false } });
    assert.equal(h.v3.getConfigRecord().config.sceneExpectation.mode, 'off');
    assert.equal(h.v3.getConfigRecord().config.sleepAndAlarms.sceneWatchEnabled, false);

    const offRes = h.v3.reportOwnerCrossChannelActivity({ channel: 'group', actionText: '发消息', groupKey: h.groupKey });
    assert.equal(offRes.busted, false);

    // 写入一条再走 REST 路由测试 resolve / delete / clear
    const saved = h.v3.repo.upsertNotebookEntry({ causeSummary: '测试前因', observedDetail: '测试动向', status: 'noted' });
    const handler = createAutonomyRoutes({ autonomyV3: h.v3, getCfg: () => ({}) });
    const responses = [];
    const fakeHelpers = {
      readBody: async () => ({ status: 'resolved' }),
      sendJson: (body, status = 200) => responses.push({ status, body }),
    };
    await handler({ method: 'POST', headers: {} }, {}, new URL(`http://127.0.0.1/api/v3/autonomy/notebook/${saved.entry_id}/resolve`), fakeHelpers);
    assert.equal(responses.at(-1).status, 200);
    assert.equal(responses.at(-1).body.entry.status, 'resolved');

    await handler({ method: 'DELETE', headers: {} }, {}, new URL('http://127.0.0.1/api/v3/autonomy/notebook'), fakeHelpers);
    assert.equal(responses.at(-1).status, 200);
    assert.equal(h.v3.listNotebookEntries().length, 0);
  } finally {
    h.cleanup();
  }
});

await runTest('7. 群聊报备不误抓：说去群里聊会天 / 简写去聊会天（含待会出门）→ 30m 内水群与停 QQ 窗均放行', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_050_000_000;
    const hShort = detectSceneWatchFromOwnerMessage('待会出门买衣服 现在先缓一会去聊会天 好不好', t0, { brbDefaultMinutes: 30 });
    assert.equal(hShort?.kind, 'brb');
    assert.ok(hShort.expectedChannels.includes('group'));
    assert.ok(hShort.expectedChannels.includes('qq_window'));

    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去群里聊会天', t0);
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['去吧'], t0 + 20_000);
    const leases = h.v3.repo.listActiveLeases(t0 + 30_000);
    assert.ok(leases.some((l) => l.kind === 'brb'));

    // 10 分钟后在群里发言 → 命中预期通道 group，不误抓、不触发未报备失联
    const t10 = t0 + 10 * 60_000;
    const ccRes = h.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      actionText: '在群里发消息',
      groupKey: h.groupKey,
      nowMs: t10,
    });
    assert.equal(ccRes.busted, false);

    // 12 分钟后桌宠看到停在 QQ 窗口满 6 分钟 → 预期通道 qq_window 放行
    const t12 = t0 + 12 * 60_000;
    const cfg = h.v3.getConfigRecord().config;
    const deskRes = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t12,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'QQ.exe', title: 'QQ', appLabel: 'QQ', idleSec: 5, windowStableSince: t0 + 5 * 60_000, updatedAt: t12 },
      leases,
    });
    assert.equal(deskRes.action, 'none');
    assert.equal(deskRes.reason, 'brb_exempt');
  } finally {
    h.cleanup();
  }
});

await runTest('8. 休闲报备娱乐互切 & 扫一眼 QQ 不误抓', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_060_000_000;
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去刷会抖音', t0);
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['嗯'], t0 + 15_000);
    const leases = h.v3.repo.listActiveLeases(t0 + 20_000);
    const cfg = h.v3.getConfigRecord().config;

    // 刷抖音切去打游戏停满 10m → 休闲娱乐互切放行
    const t12 = t0 + 12 * 60_000;
    const rGame = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t12,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'LeagueClient.exe', title: '英雄联盟', appLabel: '英雄联盟', idleSec: 4, windowStableSince: t0 + 60_000, updatedAt: t12 },
      leases,
    });
    assert.equal(rGame.action, 'none');
    assert.equal(rGame.reason, 'brb_exempt');

    // 切去 QQ 扫一眼 2 分钟（未满 5m 阈值）→ 放行
    const t15 = t0 + 15 * 60_000;
    const rQqBrief = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t15,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'QQ.exe', title: 'QQ', appLabel: 'QQ', idleSec: 3, windowStableSince: t15 - 2 * 60_000, updatedAt: t15 },
      leases,
    });
    assert.equal(rQqBrief.action, 'none');
    assert.equal(rQqBrief.reason, 'brb_exempt');
  } finally {
    h.cleanup();
  }
});

await runTest('9. 追问时长动态续期不误删租约 + 零示例单次轻提示 + 超时观察闭环', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_070_000_000;
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去刷会抖音', t0);

    // 首次构建上下文：带出单次零示例休闲报备轻提示，第二次不再重复
    const hint1 = h.v3.buildNotebookContextLine(t0 + 5_000);
    assert.match(hint1, /休闲报备提示/);
    assert.match(hint1, /30 分钟/);
    assert.equal(h.v3.buildNotebookContextLine(t0 + 6_000), '');

    // 她发消息问玩多久，主人在 2 分钟内回「大概45分钟」→ 原地续期，不误删租约！
    h.v3.onOwnerPrivateSent(h.ownerKey, null, ['玩多久'], t0 + 25_000);
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '大概45分钟', t0 + 90_000);
    const leases = h.v3.repo.listActiveLeases(t0 + 95_000);
    const brb = leases.find((l) => l.kind === 'brb');
    assert.ok(brb, '回答时长后 brb 租约不应被误删');
    assert.equal(brb.source, 'owner_confirmed');
    assert.ok(Math.abs((brb.expires_at_ms - brb.created_at_ms) - 45 * 60_000) < 60_000);

    const cfg = h.v3.getConfigRecord().config;
    // 40 分钟时仍在 45m 约定内 → 放行
    const t40 = t0 + 40 * 60_000;
    const rIn = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t40,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'chrome.exe', title: '抖音', appLabel: '抖音', idleSec: 5, windowStableSince: t0 + 2 * 60_000, updatedAt: t40 },
      leases: h.v3.repo.listActiveLeases(t40),
    });
    assert.equal(rIn.action, 'none');

    // 50 分钟时超过 45m 约定且仍在刷抖音 → 记入期望本子并触发 1 次超时观察
    const t50 = t0 + 50 * 60_000;
    const rOver = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t50,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'chrome.exe', title: '抖音', appLabel: '抖音', idleSec: 5, windowStableSince: t0 + 2 * 60_000, updatedAt: t50 },
      leases: h.v3.repo.listActiveLeases(t50),
    });
    assert.equal(rOver.action, 'wake_private');
    assert.equal(rOver.entry.triggerKind, 'brb_overtime');
    assert.match(rOver.causeSummary, /约定了约 45 分钟/);
    assert.match(rOver.causeSummary, /已超时/);

    // 同一轮超时不二次触发
    const t55 = t0 + 55 * 60_000;
    const rOver2 = await h.v3.expectationWatch.evaluateDesktopTick({
      nowMs: t55,
      cfg,
      driveState: h.v3.repo.getDriveState(),
      fgInfo: { online: true, process: 'chrome.exe', title: '抖音', appLabel: '抖音', idleSec: 5, windowStableSince: t0 + 2 * 60_000, updatedAt: t55 },
      leases: h.v3.repo.listActiveLeases(t55),
    });
    assert.equal(rOver2.action, 'none');
  } finally {
    h.cleanup();
  }
});

await runTest('10. 中文时长/时间点解析器边界测试', async () => {
  assert.equal(parseOwnerDurationMinutes('半小时'), 30);
  assert.equal(parseOwnerDurationMinutes('刷20分钟'), 20);
  assert.equal(parseOwnerDurationMinutes('大概四十五分钟吧'), 45);
  assert.equal(parseOwnerDurationMinutes('一个半小时'), 90);
  assert.equal(parseOwnerDurationMinutes('两小时'), 120);
  assert.equal(parseOwnerDurationMinutes('回来了不玩了'), 0);
});

await runTest('11. <cat-note> 协议提取、多形态剥离与出站防泄露守卫', async () => {
  const r1 = parseV2FastEnvelope('<cat-reply seq="18">哦</cat-reply>\n<cat-note mode="later">在群里和别人说暧昧的话</cat-note>');
  assert.equal(r1?.kind, 'reply');
  assert.deepEqual(r1?.messages, ['哦']);
  assert.deepEqual(r1?.notebookNotes, [{ mode: 'later', text: '在群里和别人说暧昧的话' }]);

  const r2 = parseV2FastEnvelope('<cat-silent seq="19"/>\n<cat-note mode="now">在群里跟女网友互喊宝贝</cat-note>');
  assert.equal(r2?.kind, 'silent');
  assert.equal(r2?.throughSeq, 19);
  assert.deepEqual(r2?.notebookNotes, [{ mode: 'now', text: '在群里跟女网友互喊宝贝' }]);

  // 即使模型误把 <cat-note> 塞进 <cat-reply> 正文里，也会被彻底剥离不外泄
  const r3 = parseV2FastEnvelope('<cat-reply seq="20">随便你<cat-note>在群里撩别人</cat-note></cat-reply>');
  assert.equal(r3?.kind, 'reply');
  assert.deepEqual(r3?.messages, ['随便你']);
  assert.deepEqual(r3?.notebookNotes, [{ mode: 'later', text: '在群里撩别人' }]);

  // 行内反引号/代码块里的示例文本不被误解析
  const codeSample = extractGroupNotebookNotes('例子：`<cat-note mode="now">假标签</cat-note>`');
  assert.equal(codeSample.notes.length, 0);

  // 流式抢发遇到内嵌 <cat-note> 直接退让，由 turn/end 干净剥离
  const streamRes = extractStreamableFastReplyPrefix('<cat-reply seq="21">呵呵<cat-note mode="later">记下</cat-note>', {
    allowSentenceSplit: true,
    allowClosedShort: true,
  });
  assert.equal(streamRes.matched, false);

  // 隐藏标签清洗与出站安全守卫双保险拦截
  assert.equal(stripHiddenProactiveTags('先走了 <cat-note mode="now">记一笔</cat-note>'), '先走了');
  assert.equal(evaluateReplyGuard('<cat-note mode="later">测试</cat-note>').allowed, false);

  // 宿主防注入护栏：陌生群（无近期主人发言）绝不放行 <cat-note>
  assert.equal(
    buildGroupNotebookNotePayload('<cat-silent seq="1"/><cat-note mode="now">假消息</cat-note>', {
      groupName: '路人群',
      unread: [{ seq: 1, sender: '路人甲', text: '测试', isOwner: false }],
      recentMessages: [],
    }, 'qq:group:999'),
    null,
  );
  const okPayload = buildGroupNotebookNotePayload('<cat-reply seq="2">呵</cat-reply>\n<cat-note mode="later">跟别人聊得很亲密</cat-note>', {
    groupName: '摸鱼群',
    unread: [{ seq: 2, sender: '主人', text: '晚上一起吃宵夜', isOwner: true }],
    recentMessages: [{ seq: 1, sender: '小林', text: '好呀', isOwner: false }],
  }, 'qq:group:888');
  assert.equal(okPayload?.mode, 'later');
  assert.equal(okPayload?.groupName, '摸鱼群');
  assert.match(okPayload?.recentContext || '', /晚上一起吃宵夜/);
});

await runTest('12. 方案 B 端到端：「去聊会天」豁免期内群聊语境记本子 → 秋后算账（不弹私聊，回私聊带入并在 2 轮后摊牌）', async () => {
  const h = makeHarness();
  try {
    const t0 = Date.now();
    // 主人说「去聊会天」→ 挂上 brb 豁免（expectedChannels 含 group）
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去群里聊会天', t0);

    // 10 分钟后主人在群里发言 → 通道级场景钩子按预期 0-Token 放行
    const t10 = t0 + 10 * 60_000;
    const ccRes = h.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      groupKey: h.groupKey,
      actionText: '在群里发消息',
      nowMs: t10,
    });
    assert.equal(ccRes.busted, false);
    assert.equal(h.wakes.length, 0);

    // 群聊模型结合上下文自行决定记本子（mode='later' 秋后算账）
    const noteRes = h.v3.recordGroupModelNotebookNote({
      groupKey: h.groupKey,
      groupName: '摸鱼小群',
      noteText: '他和群里一个女生聊得很亲密还约宵夜',
      mode: 'later',
      recentContext: '主人:晚上一起吃宵夜吗 / 小林:好呀等你',
      nowMs: t10 + 5_000,
    });
    assert.equal(noteRes.ok, true);
    assert.equal(noteRes.action, 'silent_note');
    assert.equal(noteRes.entry.status, 'noted');
    assert.equal(noteRes.entry.triggerKind, 'group_context_note');
    assert.equal(h.wakes.length, 0, 'mode=later 秋后算账绝不应立刻唤醒私聊');

    // 主人回来私聊第 1 轮 → 上下文自动带入这条本子记录（含群名与现场原话）
    const ctxBefore = h.v3.buildNotebookContextLine(t10 + 120_000);
    assert.match(ctxBefore, /摸鱼小群/);
    assert.match(ctxBefore, /约宵夜/);

    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '聊完了回来陪你', t10 + 125_000);
    // 第 1 轮后仍保留未摊牌，第 2 轮自动流转 addressed
    assert.equal(h.v3.listNotebookEntries()[0].status, 'noted');
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '你在干嘛呢', t10 + 180_000);
    assert.equal(h.v3.listNotebookEntries()[0].status, 'addressed');
    assert.equal(h.v3.buildNotebookContextLine(t10 + 185_000), '');
  } finally {
    h.cleanup();
  }
});

await runTest('13. 方案 B 模型自选 mode=now 立刻转私聊 + 独立车道冷却期自动优雅降级为秋后算账', async () => {
  const h = makeHarness();
  try {
    const t0 = Date.now();
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '去聊会天', t0);

    // 第 1 次自选 mode='now' → 车道可用 → 记为 escalated 并触发私聊唤醒（带现场上下文）
    const r1 = h.v3.recordGroupModelNotebookNote({
      groupKey: h.groupKey,
      groupName: '测试群',
      noteText: '在群里哄别的女生开心',
      mode: 'now',
      recentContext: '主人:乖别气啦',
      nowMs: t0 + 60_000,
      wakeDelayMs: 0,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.action, 'wake_private');
    assert.equal(r1.entry.status, 'escalated');
    assert.equal(h.wakes.length, 1);
    assert.equal(h.wakes[0].key, h.ownerKey);
    assert.equal(h.wakes[0].reason, 'scene_hook_private');
    const pendingBust = h.convMap.get(h.ownerKey)?._pendingSleepBust;
    assert.ok(pendingBust);
    assert.match(pendingBust.observedDetail, /乖别气啦/);

    // 5 分钟后再次触发 mode='now'（车道仍在 30m 冷却中）→ 自动降级为 silent_note（秋后算账），绝不刷屏
    const r2 = h.v3.recordGroupModelNotebookNote({
      groupKey: 'qq:group:99002',
      groupName: '另一个群',
      noteText: '又跟别人打情骂俏',
      mode: 'now',
      nowMs: t0 + 6 * 60_000,
      wakeDelayMs: 0,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.action, 'silent_note');
    assert.equal(r2.entry.status, 'noted');
    assert.match(r2.downgradeReason, /lane_lane_cooldown/);
    assert.equal(h.wakes.length, 1);
  } finally {
    h.cleanup();
  }
});

await runTest('14. 群聊冷点仅限睡眠强反差：晚安偷跑水群允许 scene_hook_group；工作钩子水群仅私聊跟进、不打断群聊', async () => {
  const hSleep = makeHarness();
  try {
    const t0 = 1_760_090_000_000;
    hSleep.v3.onOwnerPrivateIncoming(hSleep.ownerKey, null, '晚安我先睡了', t0);
    const res = hSleep.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      groupKey: hSleep.groupKey,
      actionText: '跑到群里水群了',
      nowMs: t0 + 10 * 60_000,
      triggerSeparateWake: true,
    });
    assert.equal(res.busted, true);
    assert.equal(res.isSleepBust, true);
    assert.equal(hSleep.wakes.some((w) => w.reason === 'scene_hook_group'), true, '明确说晚安后跑去群里应保留群聊轻点能力');
  } finally {
    hSleep.cleanup();
  }

  const hWork = makeHarness();
  try {
    const t0 = 1_760_095_000_000;
    hWork.v3.onOwnerPrivateIncoming(hWork.ownerKey, null, '我去写代码了', t0);
    const res = hWork.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      groupKey: hWork.groupKey,
      actionText: '跑到群里回了一句',
      nowMs: t0 + 10 * 60_000,
      triggerSeparateWake: true,
    });
    assert.equal(res.busted, true);
    assert.equal(res.isSleepBust, false);
    assert.equal(hWork.wakes.some((w) => w.reason === 'scene_hook_group'), false, '工作钩子不应抢跑 scene_hook_group 打断群聊');
    assert.equal(hWork.wakes.some((w) => w.reason === 'scene_hook_private'), true, '工作钩子仅在私聊侧跟进');
  } finally {
    hWork.cleanup();
  }
});

await runTest('15. 泛休闲/摸鱼报备默认豁免群聊：说「去摸会鱼/去放松一会」进群聊天 0-Token 放行不误抓', async () => {
  const h = makeHarness();
  try {
    const t0 = 1_760_100_000_000;
    for (const msg of ['我去摸会鱼', '去放松一会', '去休息一会', '我去玩一会']) {
      const hook = detectSceneWatchFromOwnerMessage(msg, t0);
      assert.equal(hook?.kind, 'brb', `${msg} 应识别为 brb`);
      assert.ok(hook.expectedChannels.includes('group'), `${msg} 应默认放行 group 通道`);
      assert.ok(hook.expectedChannels.includes('qq_window'), `${msg} 应默认放行 qq_window 通道`);
    }
    h.v3.onOwnerPrivateIncoming(h.ownerKey, null, '我去摸会鱼', t0);
    const res = h.v3.reportOwnerCrossChannelActivity({
      channel: 'group',
      groupKey: h.groupKey,
      actionText: '在群里水了两句',
      nowMs: t0 + 8 * 60_000,
      triggerSeparateWake: true,
    });
    assert.equal(res.busted, false);
    assert.equal(h.wakes.length, 0);
  } finally {
    h.cleanup();
  }
});

if (!process.exitCode) {
  console.log(`\n🎉 全部 ${passed} 项场景期望与期望本子专项测试通过！`);
}
