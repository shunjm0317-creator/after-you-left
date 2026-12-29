import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAutonomyKernel } from '../src/autonomy-kernel.js';
import { saveAutonomyConfig } from '../src/autonomy-center.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-kernel-test-'));

try {
  // 配置：开启夜猫子模式以免测试受当前小时影响，全部行为放开时段 0-24
  saveAutonomyConfig(tmpDir, {
    enabled: true,
    paused: false,
    heartbeatSec: 60,
    drives: { boredomRisePerHour: 30, expressThreshold: 60, minSocialEnergy: 15, globalCooldownMin: 10 },
    guardrails: { sleepStartHour: 1, sleepEndHour: 8, nightOwlMode: true, preemptOnUserMessage: true, absorbNcmEvents: true, maxDailyProactiveMessages: 10 },
    actions: {
      owner_private_chat: { enabled: true, dailyLimit: 5, cooldownMin: 15, weight: 1.0, windowStartHour: 0, windowEndHour: 24 },
      douyin_watch: { enabled: true, dailyLimit: 2, cooldownMin: 1, weight: 1.2, maxDurationMin: 1, windowStartHour: 0, windowEndHour: 24 },
      bili_roam: { enabled: true, dailyLimit: 2, cooldownMin: 1, weight: 0.7, maxDurationMin: 1, windowStartHour: 0, windowEndHour: 24 },
      ncm_react: { enabled: true, dailyLimit: 3, cooldownMin: 10, weight: 0.8, windowStartHour: 0, windowEndHour: 24 },
      group_proactive: { enabled: false, dailyLimit: 2, cooldownMin: 30, weight: 0.5, windowStartHour: 0, windowEndHour: 24 },
    },
  });

  const thoughts = [];
  const wakes = [];
  let ownerBusy = false;
  let ownerSleeping = false;
  let douyinRunning = false;
  let douyinStopReasons = [];
  let biliRoamCalls = 0;

  const fakeDouyin = {
    getWatchSnapshot: () => ({
      runtime: { running: douyinRunning, stepsDone: 2 },
      history: [
        { title: '小猫翻跟头合集', author: '吸猫大户', signal: 'like', comment: '太可爱了', danmaku: ['哈哈哈哈', 'awsl'] },
      ],
    }),
    startAutonomousWatch: async () => {
      douyinRunning = true;
      // 模拟短暂运行后可被抢占或结束
      return fakeDouyin.getWatchSnapshot();
    },
    stopAutonomousWatch: async (reason) => {
      douyinRunning = false;
      douyinStopReasons.push(reason);
      return fakeDouyin.getWatchSnapshot();
    },
  };

  const kernel = createAutonomyKernel({
    rootDir: tmpDir,
    stateDir: path.join(tmpDir, 'state'),
    getCfg: () => ({
      ownerQQ: 100000001,
      douyin: { enabled: true },
      bilibili: { roamEnabled: true },
    }),
    getSocialV2: () => ({ paused: false }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
    getOwnerProactiveStatus: () => ({
      isSleeping: ownerSleeping,
      lastChatTime: Date.now() - 3 * 3600_000,
      lastOwnerAt: Date.now() - 3 * 3600_000,
      socialEnergy: 0.9,
      statusMode: 'active',
      localGate: { allowWake: true, reason: 'pass' },
      thoughtOutbox: thoughts,
      duePromisesCount: 0,
      logs: [],
    }),
    runOwnerProactiveCheckNow: () => {
      wakes.push('owner_private_chat');
      return { ok: true, triggered: true };
    },
    enqueueOwnerThought: (t) => {
      thoughts.push({ ...t, status: 'thought' });
      return { ok: true };
    },
    isOwnerBusy: () => ownerBusy,
    getDouyinWatch: () => fakeDouyin,
    getBiliRuntime: () => ({ roamBusy: false }),
    triggerBiliRoamShare: async () => {
      biliRoamCalls += 1;
      return { ok: true, triggered: true, title: '测试B站视频', deliveredTargets: [] };
    },
    sendWakePromptV2: async (key, reason) => {
      wakes.push(`${key}:${reason}`);
    },
    isSessionAllowed: () => true,
  });

  // 1) 测试网易云在私聊繁忙时必须被内核门卫拦截（绝不抢私聊锁）
  ownerBusy = true;
  const ncmBusyRes = kernel.handleNcmEvent('ncmTrackChange', { kind: 'track_change' });
  assert.equal(ncmBusyRes.skipped, true);
  assert.equal(ncmBusyRes.reason, 'owner_busy');
  assert.equal(wakes.length, 0);

  // 2) 测试网易云在休眠时被拦截
  ownerBusy = false;
  ownerSleeping = true;
  const ncmSleepRes = kernel.handleNcmEvent('ncmTrackChange', { kind: 'track_change' });
  assert.equal(ncmSleepRes.skipped, true);
  assert.equal(ncmSleepRes.reason, 'sleeping');

  // 3) 测试独占并发 = 1 与主人消息抢占：空闲 3 小时触发刷抖音（权重 1.2 > B站 0.7），期间 B 站绝不并发，随后主人发消息立刻抢占停止刷抖音并产出思绪信箱
  ownerSleeping = false;
  const hbPromise = kernel.evaluateHeartbeat({ force: false });
  await new Promise((r) => setTimeout(r, 40));
  const midSnap = kernel.getLiveSnapshot();
  assert.equal(midSnap.kernel.concurrencyUsed, 1);
  assert.equal(midSnap.kernel.activeActionId, 'douyin_watch');
  assert.equal(biliRoamCalls, 0);

  // 并发期间再次心跳必须被独占槽拦截
  const secondHb = await kernel.evaluateHeartbeat({ force: false });
  assert.equal(secondHb.skipped, true);
  assert.ok(String(secondHb.reason).startsWith('slot_busy:'));

  // 主人发消息最高优抢占
  const preempted = kernel.onUserMessagePreempt('qq:private:100000001');
  assert.equal(preempted, true);
  await hbPromise;

  assert.equal(douyinRunning, false);
  assert.ok(douyinStopReasons.some((r) => r.includes('抢占') || r.includes('让行')));
  assert.ok(thoughts.some((t) => t.category === 'douyin_share' && t.title.includes('小猫翻跟头合集')));

  // 4) 测试提醒触发同步刷新全局共享冷却 -> 网易云在冷却期内静默沉淀为念头而不硬唤醒
  kernel.recordExternalProactive('reminder');
  const ncmCdRes = kernel.handleNcmEvent('ncmTrackChange', { cachedCard: { title: '晴天' } });
  assert.equal(ncmCdRes.skipped, true);
  assert.equal(ncmCdRes.reason, 'cooldown');
  assert.ok(thoughts.some((t) => t.category === 'music_share' && t.title.includes('晴天')));

  // 5) 验证快照状态与今日计数真实落盘
  const finalSnap = kernel.getLiveSnapshot();
  assert.equal(finalSnap.kernel.concurrencyUsed, 0);
  const dyAct = finalSnap.actions.find((a) => a.id === 'douyin_watch');
  assert.equal(dyAct.todayUsed, 1);
  assert.equal(dyAct.phaseLabel, '内核已接管');

  console.log('✅ test-autonomy-kernel: 5/5 assertions passed!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
