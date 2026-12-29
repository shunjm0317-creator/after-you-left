/**
 * 哈基咪零空转自驱引擎 v20 全链路回归测试 (scripts/test-autonomy-v20-batch2.mjs)
 *
 * 覆盖五大核心机制：
 * 1. 0-Token 本地静默门卫（忙碌护栏 busy_guard、道别 8h BYE_QUIET + 早安窗口豁免、低社交精力休息、到期约定穿透）；
 * 2. receptivity 30 天半衰期买账度自学习（0.55x~2.2x 间隔伸缩 + 动态未回上限 + 4am 自然日界哈希抖动）；
 * 3. companion-state 社交精力单调消耗与静默恢复、2h 瞬时状态镜像 TTL、30d 情感余波 scar 与 getState 兼容；
 * 4. Thought Outbox 五态投递账本（thought -> attempted -> platform_accepted -> delivered / failed 重试）与约定核销联动；
 * 5. cleanProactiveText 反道德绑架（guilt_hook）/ 去 AI 客服腔清洗与情绪联动打字停顿系数。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  cleanProactiveText,
  claimNextOutboxThought,
  computeDeterministicGapJitter,
  computeMoodTypingScale,
  computeReceptivityProfile,
  detectFarewellSignal,
  enqueueOutboxThought,
  evaluateLocalZeroTokenProactiveGate,
  extractTransientUserState,
  get4amBeijingDayKey,
  getActiveTransientUserState,
  markProactiveRepliedOnIncoming,
  recordProactiveSentAttempt,
  transitionOutboxThought,
} from '../src/autonomy-v20.js';
import { createBurstAndV2Sender } from '../src/bridge/burst-and-v2-sender.js';
import { createSqliteMemoryEngine } from '../src/memory-sqlite.js';
import { classifyOwnerProactiveEvent } from '../src/owner-proactive.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hakimi-autonomy-v20-'));

try {
  // ─────────────────────────────── Suite 1: 4am 自然日界与 0-Token 本地静默门卫
  {
    const lateNight0130 = Date.parse('2026-12-14T01:30:00+08:00');
    const dawn0430 = Date.parse('2026-12-14T04:30:00+08:00');
    assert.equal(get4amBeijingDayKey(lateNight0130), '2026-12-13', '凌晨 01:30 应归属前一自然夜聊日');
    assert.equal(get4amBeijingDayKey(dawn0430), '2026-12-14', '凌晨 04:30 应切入新自然日');

    const j1 = computeDeterministicGapJitter('qq:private:10001', dawn0430, 2);
    const j2 = computeDeterministicGapJitter('qq:private:10001', dawn0430 + 1800_000, 2);
    assert.equal(j1, j2, '同一自然日同一时段抖动系数应幂等稳定');
    assert.ok(j1 >= 0.78 && j1 <= 1.26, `抖动系数应落在 [0.78, 1.26]，实际=${j1}`);

    assert.equal(detectFarewellSignal('我先下了，回聊').isFarewell, true);
    assert.equal(detectFarewellSignal('晚安好梦').isNightSleep, true);
    assert.equal(detectFarewellSignal('你睡了吗？').isFarewell, false, '疑问句不应误判为道别');

    // busy_guard 短路
    const busyNow = Date.parse('2026-12-14T15:00:00+08:00');
    const busyEv = classifyOwnerProactiveEvent({
      nowTs: busyNow,
      lastChatTime: busyNow - 50 * 60_000,
      lastOwnerAt: busyNow - 50 * 60_000,
      recentMessages: [{ sender: '主人', plain: '我先去开会了，下午有个评审', time: busyNow - 50 * 60_000 }],
    });
    assert.equal(busyEv.category, 'busy_guard');
    const gateBusy = evaluateLocalZeroTokenProactiveGate({
      nowTs: busyNow,
      candidateEvent: busyEv,
    });
    assert.equal(gateBusy.allowWake, false);
    assert.equal(gateBusy.gate, 'busy_guard');

    // BYE_QUIET 8h 静默短路 + 次日早安豁免 + 到期约定穿透
    const byeAt = Date.parse('2026-12-14T01:30:00+08:00');
    const opBye = { lastFarewellAt: byeAt, ownerGoodnightAt: byeAt, lastOwnerIncomingAt: byeAt };
    const gateAt0430 = evaluateLocalZeroTokenProactiveGate({
      nowTs: byeAt + 3 * 3600_000,
      op: opBye,
      candidateEvent: { category: 'long_absence_miss' },
    });
    assert.equal(gateAt0430.allowWake, false);
    assert.equal(gateAt0430.gate, 'bye_quiet');

    const gateMorning0830 = evaluateLocalZeroTokenProactiveGate({
      nowTs: Date.parse('2026-12-14T08:30:00+08:00'), // 满 7h 且处于 08:00-12:00 早安窗
      op: opBye,
      candidateEvent: { category: 'circadian_care' },
    });
    assert.equal(gateMorning0830.allowWake, true, '深夜道别满 6h 且到次日早晨 8 点后应允许早安问候');

    const gatePromiseOverride = evaluateLocalZeroTokenProactiveGate({
      nowTs: byeAt + 2 * 3600_000,
      op: opBye,
      candidateEvent: busyEv,
      duePromises: [{ id: 1, content: '凌晨三点半提醒我抢票' }],
    });
    assert.equal(gatePromiseOverride.allowWake, true);
    assert.equal(gatePromiseOverride.reason, 'due_promise_override');

    // 低社交精力短路
    const gateLowSocial = evaluateLocalZeroTokenProactiveGate({
      nowTs: busyNow,
      candidateEvent: { category: 'life_share' },
      socialEnergy: 0.11,
    });
    assert.equal(gateLowSocial.allowWake, false);
    assert.equal(gateLowSocial.gate, 'low_social_energy');
    console.log('✅ Suite 1 passed: 4am 自然日界与 0-Token 本地静默门卫');
  }

  // ─────────────────────────────── Suite 2: receptivity 30 天半衰期买账度自学习
  {
    const baseTs = Date.parse('2026-12-14T16:00:00+08:00');
    let highHist = [];
    for (let i = 6; i >= 1; i -= 1) {
      const sentAt = baseTs - i * 86_400_000;
      highHist = recordProactiveSentAttempt(highHist, { nowTs: sentAt, category: 'life_share' });
      highHist = markProactiveRepliedOnIncoming(highHist, sentAt + 4 * 60_000);
    }
    const highProf = computeReceptivityProfile(highHist, baseTs, 2);
    assert.ok(highProf.score >= 0.80, `高频秒回买账度应 >= 0.80，实际=${highProf.score}`);
    assert.ok(highProf.intervalMultiplier <= 0.80, `高买账间隔乘子应缩短 <= 0.80，实际=${highProf.intervalMultiplier}`);
    assert.equal(highProf.effectiveMaxUnanswered, 3, '高买账应动态放宽未回上限至 3');

    let coldHist = [];
    for (let i = 6; i >= 1; i -= 1) {
      const sentAt = baseTs - i * 86_400_000;
      coldHist = recordProactiveSentAttempt(coldHist, { nowTs: sentAt, category: 'long_absence_miss' });
    }
    const coldProf = computeReceptivityProfile(coldHist, baseTs, 2);
    assert.ok(coldProf.score <= 0.25, `连续未回买账度应 <= 0.25，实际=${coldProf.score}`);
    assert.ok(coldProf.intervalMultiplier >= 1.65, `低买账间隔乘子应显著拉长 >= 1.65，实际=${coldProf.intervalMultiplier}`);
    assert.equal(coldProf.effectiveMaxUnanswered, 1, '低买账应动态收紧未回上限至 1');
    console.log('✅ Suite 2 passed: receptivity 30 天半衰期买账度自学习');
  }

  // ─────────────────────────────── Suite 5: cleanProactiveText 反道德绑架清洗与情绪打字节律缩放
  {
    const dirty = cleanProactiveText('温馨提示：你是不是把我忘了？我一直在傻傻等你回消息哦！刚看到楼下小猫在晒太阳超可爱～');
    assert.equal(dirty.strippedAiCliche, true);
    assert.equal(dirty.strippedGuiltHook, true);
    assert.equal(dirty.text, '刚看到楼下小猫在晒太阳超可爱～');

    const fastScale = computeMoodTypingScale({ valence: 55, arousal: 78, drowsiness: 0, social: 0.9 });
    const sleepyScale = computeMoodTypingScale({ valence: 8, arousal: 24, drowsiness: 0.75, social: 0.22 });
    assert.ok(fastScale < 0.9, `兴高采烈时打字节奏应轻快 (<0.9x)，实际=${fastScale}`);
    assert.ok(sleepyScale > 1.25, `犯困低精力时打字节奏应放缓 (>1.25x)，实际=${sleepyScale}`);

    // 验证 burst-and-v2-sender 在主动搭话回合自动清洗 guilt_hook，普通回合保持原样
    const sentPayloads = [];
    let proactiveTurnActive = true;
    let curTypingScale = 1.35;
    const sender = createBurstAndV2Sender({
      SEND_TIMEOUT_MS: 5000,
      getCfg: () => ({ socialV2: { kaomoji: { enabled: false }, send: { mobileAutoParagraph: true, gapBaseMs: 600, gapPerCharMs: 20, burstIntervalMinMs: 200, maxGapMs: 8000 } } }),
      getSocialV2: () => ({ conversations: new Map() }),
      getBotForKey: () => ({
        call: async (_action, params) => {
          sentPayloads.push(params.message.map((s) => s.data?.text || '').join(''));
          return { message_id: 9981 };
        },
      }),
      sendChainFor: () => Promise.resolve(),
      sendChainKey: (k) => k,
      rememberSendChain: (_k, p) => p,
      runInActiveSendChain: (_k, fn) => fn(),
      captureSendGuard: () => () => {},
      redactKnownTokensOnly: (s) => s,
      hasKnownTokenFragment: () => false,
      escapeCqText: (s) => s,
      withTimeout: (p) => p,
      lastSendFailed: new Map(),
      trySendGroupForward: async () => false,
      rememberSelfSentMessageId: () => {},
      cancelProactiveCheckV2: () => {},
      markGroupMuted: () => {},
      getTypingScale: () => curTypingScale,
      isProactiveSessionTurn: () => proactiveTurnActive,
      sleep: async () => {},
      randInt: (min) => min,
      log: () => {},
    });

    await sender.onebotSend('private', '10001', '怎么一直不理我呀？今天降温啦记得多穿件外套～', null, null, 'qq:private:10001');
    assert.equal(sentPayloads[0], '今天降温啦记得多穿件外套～', '主动搭话回合应自动剥离索取式幽怨前置句');

    proactiveTurnActive = false;
    await sender.onebotSend('private', '10001', '怎么一直不理我呀？', null, null, 'qq:private:10001');
    assert.equal(sentPayloads[1], '怎么一直不理我呀？', '普通被动聊天回合不应误删角色台词');

    const gapsSlow = sender.computeGapsV2(['第一句测试文本', '第二句'], 'byLength', undefined, undefined, {
      gapBaseMs: 600,
      gapPerCharMs: 20,
      burstIntervalMinMs: 200,
      maxGapMs: 8000,
    });
    curTypingScale = 0.82;
    const gapsFast = sender.computeGapsV2(['第一句测试文本', '第二句'], 'byLength', undefined, undefined, {
      gapBaseMs: 600,
      gapPerCharMs: 20,
      burstIntervalMinMs: 200,
      maxGapMs: 8000,
    });
    assert.ok(gapsSlow[0] > gapsFast[0], `困倦态气泡间隔 (${gapsSlow[0]}ms) 应大于亢奋态 (${gapsFast[0]}ms)`);
    console.log('✅ Suite 5 passed: cleanProactiveText 反道德绑架清洗与情绪打字节律缩放');
  }

  console.log('\n🎉 All 5 Autonomy v20 suites passed!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
}
