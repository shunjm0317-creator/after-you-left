#!/usr/bin/env node
/**
 * Phase 3 契约与解耦红线测试集 (scripts/test-phase3-decoupling.mjs)
 *
 * 覆盖 Wave 3A–3E 全部核心不变量：
 * 1. TransientSlotStore 二阶段租约互斥（claim / 冲突拒发 / release 重试 / ack 删除 / TTL 过期回收）
 * 2. ConversationStore 冻结快照不可变、agentToken 隐藏、单调 seq/readThroughSeq、乐观锁 expectedVersion 冲突
 * 3. OutboundGuardRegistry 放行 / 改写 / 丢弃 / 异常降级隔离
 * 4. TokenRedactor 凭据注册、碎片检测、脱敏与解绑
 * 5. TransportHub 显式路由 / 映射路由 / 双平台撞号 ambiguous 拒绝 / 微信未就绪 503
 * 6. PromptContributorRegistry 启动期 Fail-Fast 校验 + PromptAssembler Zone A SHA-256 字节钉死 + 纯度探针 + Fail-Closed 四类隐私矩阵 + circadian/tail 保留不可驱逐
 * 7. 架构哨兵静态与运行时工厂 SCC === 0 且 bridge.js < 200 行
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createEventBus, EVENTS } from '../src/kernel/event-bus.js';
import { createTokenRedactor } from '../src/kernel/token-redactor.js';
import { createTransientSlotStore, TRANSIENT_SLOTS } from '../src/domain/conversation/transient-slot-store.js';
import { createConversationStore } from '../src/domain/conversation/conversation-store.js';
import { createOutboundGuardRegistry } from '../src/domain/outbound/outbound-guard-registry.js';
import { createTransportHub } from '../src/domain/transport/transport-hub.js';
import { createPromptContributorRegistry } from '../src/prompt/prompt-contributor-registry.js';
import { createPromptAssembler, ZoneAPurityViolationError, classifyChatPrivacy } from '../src/prompt/prompt-assembler.js';
import { registerCorePromptContributors } from '../src/prompt/contributors/core-contributors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. TransientSlotStore: two-phase lease mutual exclusion, release retry, ack delete & TTL sweep', () => {
  let now = 1_700_000_000_000;
  const slots = createTransientSlotStore({ nowFn: () => now });
  const key = 'qq:private:10001';

  const setRes = slots.set(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, { id: 'alm-1', title: '喝水' }, { ttlMs: 10_000 });
  assert.ok(setRes && typeof setRes.slotId === 'string' && setRes.slotId.startsWith('slot_'));
  assert.deepEqual(slots.peek(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, now), { id: 'alm-1', title: '喝水' });

  // 第一次认领成功
  const c1 = slots.claim(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, 'worker-1', { leaseMs: 5_000, nowMs: now });
  assert.ok(c1 && c1.leaseToken);
  assert.equal(c1.payload.id, 'alm-1');

  // 租约期内二次并发认领返回 null（防重复消费）
  const c2 = slots.claim(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, 'worker-2', { leaseMs: 5_000, nowMs: now + 1000 });
  assert.equal(c2, null);

  // 投递失败 release 后，允许新 worker 重新认领
  assert.equal(slots.release(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, 'wrong-token'), false);
  assert.equal(slots.release(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, c1.leaseToken), true);

  const c3 = slots.claim(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, 'worker-2', { leaseMs: 5_000, nowMs: now + 2000 });
  assert.ok(c3 && c3.leaseToken !== c1.leaseToken);

  // ack 确认消费后彻底清空
  assert.equal(slots.ack(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, c3.leaseToken), true);
  assert.equal(slots.peek(key, TRANSIENT_SLOTS.AUTONOMY_PENDING_ALARM, now + 2500), null);

  // TTL 过期自动回收
  slots.set(key, TRANSIENT_SLOTS.PET_PENDING_INPUT, { text: '戳戳' }, { ttlMs: 3000, nowMs: now });
  assert.equal(slots.sweepExpired(now + 4000), 1);
  assert.equal(slots.peek(key, TRANSIENT_SLOTS.PET_PENDING_INPUT, now + 4000), null);
});

test('2. ConversationStore: frozen snapshot, hidden agentToken, monotonic seq & optimistic expectedVersion', () => {
  const eventBus = createEventBus();
  const cursorEvents = [];
  eventBus.on(EVENTS.DELIVERY_CURSOR_ADVANCED, (ev) => cursorEvents.push(ev));

  const store = createConversationStore({ eventBus });
  const key = 'qq:private:20002';

  store.bindAgentToken(key, 'secret_agent_tok_1234567890');
  const r1 = store.appendInboundMessage(key, { sender: '主人', text: '早上好' });
  const r2 = store.appendInboundMessage(key, { sender: '主人', text: '起床没' });
  assert.equal(r1.seq, 1);
  assert.equal(r2.seq, 2);

  const snap = store.getSnapshot(key);
  assert.equal(snap.hasAgentToken, true);
  assert.equal('agentToken' in snap, false, '快照严禁暴露明文 agentToken');
  assert.equal(store.resolveAgentTokenSecret(key), 'secret_agent_tok_1234567890');
  assert.throws(() => { snap.lastUnreadSeq = 999; }, TypeError);
  assert.throws(() => { snap.unread.push({ seq: 99 }); }, TypeError);

  // 游标单调递增不倒退
  const adv1 = store.advanceReadCursor(key, 2, { source: 'test' });
  assert.equal(adv1.snapshot.readThroughSeq, 2);
  assert.equal(adv1.snapshot.unread.length, 0);
  const advBack = store.advanceReadCursor(key, 1, { source: 'stale' });
  assert.equal(advBack.snapshot.readThroughSeq, 2);
  assert.equal(cursorEvents.length, 1);

  // 乐观锁 expectedVersion 冲突拦截
  const curVer = store.getSnapshot(key).version;
  const conflict = store.updateWakeConfig(key, { mode: 'active' }, { expectedVersion: curVer - 1 });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error, 'version_conflict');

  const okUpd = store.updateWakeConfig(key, { mode: 'active' }, { expectedVersion: curVer });
  assert.equal(okUpd.ok, true);
  assert.equal(okUpd.snapshot.wakeConfig.mode, 'active');
  assert.equal(okUpd.version, curVer + 1);
});

test('3. OutboundGuardRegistry: pass, rewrite, drop & exception fail-open isolation', async () => {
  const reg = createOutboundGuardRegistry();
  reg.registerProactiveTurnChecker('auto', (k) => k === 'qq:private:10001');
  assert.equal(reg.isProactiveTurnActive('qq:private:10001'), true);
  assert.equal(reg.isProactiveTurnActive('qq:group:999'), false);

  reg.registerBeforeSendGuard('exploding', () => { throw new Error('boom'); }, { priority: 10 });
  reg.registerBeforeSendGuard('rewriter', (_k, txt) => (
    txt.includes('【草稿】') ? { decision: 'rewrite', text: txt.replace('【草稿】', '').trim() } : { decision: 'pass' }
  ), { priority: 20 });
  reg.registerBeforeSendGuard('blocker', (_k, txt) => (
    txt.includes('禁止词') ? { decision: 'drop', reasonCode: 'banned_word' } : { decision: 'pass' }
  ), { priority: 30 });

  const rw = await reg.evaluateBeforeSend('qq:private:10001', '【草稿】今晚吃什么');
  assert.equal(rw.decision, 'rewrite');
  assert.equal(rw.text, '今晚吃什么');

  const dr = await reg.evaluateBeforeSend('qq:private:10001', '包含禁止词的句子');
  assert.equal(dr.decision, 'drop');
  assert.equal(dr.reasonCode, 'banned_word');
});

test('4. TokenRedactor & TransportHub: credential masking and dual-platform collision refusal', () => {
  const redactor = createTokenRedactor();
  redactor.rememberAgentToken('qq:private:1', 'agent_tok_abcdef1234567890');
  redactor.rememberProtectedCredential('console_secret_9876543210');
  assert.equal(redactor.hasKnownTokenFragment('leak agent_tok_abcdef1234567890 here'), true);
  assert.equal(redactor.redactSensitiveText('token=console_secret_9876543210').includes('console_secret'), false);

  const hub = createTransportHub();
  const fakeQqBot = { kind: 'qq' };
  const fakeWxBot = { kind: 'wechat' };
  hub.setBot(fakeQqBot);

  assert.equal(hub.resolveSessionPlatform('qq:private:10001').platform, 'qq');
  assert.equal(hub.getBotForKey('qq:private:10001'), fakeQqBot);

  // 微信通道未就绪拒绝回落 QQ
  assert.throws(() => hub.getBotForKey('wechat:private:10001'), (err) => err.statusCode === 503);
  hub.setWechatBot(fakeWxBot);
  assert.equal(hub.getBotForKey('wechat:private:10001'), fakeWxBot);

  // 双平台裸号撞号必须判为 ambiguous 并返回 400
  hub.sessionTransportMap.set('private:555', 'qq');
  hub.qqEntityIds.friends.add('555');
  hub.wechatEntityIds.friends.add('555');
  const amb = hub.resolveSessionPlatform('private:555');
  assert.equal(amb.ok, false);
  assert.equal(amb.status, 'ambiguous');
  assert.throws(() => hub.getBotForKey('private:555'), (err) => err.statusCode === 400);
});

test('5. PromptContributorRegistry & PromptAssembler: Fail-Fast, Zone A SHA-256 freeze, Fail-Closed privacy & circadian reserved retention', () => {
  const reg = createPromptContributorRegistry();

  // Fail-Fast: 缺失 privacyScope / 异步 Zone A 必须立刻抛 TypeError
  assert.throws(() => reg.register({ id: 'bad.no_scope', zone: 'B', priority: 10, build: () => 'x' }), TypeError);
  assert.throws(() => reg.register({ id: 'bad.async_a', zone: 'A', priority: 10, privacyScope: 'all', cacheKeyDeps: ['r'], build: async () => 'x' }), TypeError);
  assert.throws(() => reg.register({ id: 'bad.no_deps', zone: 'A', priority: 10, privacyScope: 'all', build: () => 'x' }), TypeError);

  registerCorePromptContributors(reg);

  const assembler = createPromptAssembler({
    registry: reg,
    strictZoneAPurity: true,
    securityPort: {
      isOwnerPrivateSessionKey: (k) => k === 'qq:private:10001',
    },
    hasKnownTokenFragment: (s) => s.includes('SECRET_TOK_999'),
  });

  // 1) Zone A SHA-256 跨 10 次不同时间戳装配完全逐字节钉死 + 尾部硬双换行
  const hashes = new Set();
  for (let i = 0; i < 10; i += 1) {
    const out = assembler.assembleWakePrompt({
      key: 'qq:private:10001',
      reason: 'private',
      sessionEpoch: 1,
      staticRevKey: 'role_v1',
      staticCtx: {
        roleCfg: { roleLine: '【角色】双子星猫', identityLine: '【身份】猫猫' },
        promptCfg: { antiAiLine: '【反AI味】拒绝客服腔' },
        frozenMemoryBlock: '【核心铁律】长期稳定画像',
      },
      dynamicCtx: {
        blocks: {
          tokenHeader: '【目标】qq:private:10001',
          circadian: '【昼夜节律】清醒已 13 小时，提醒早点休息',
          ownerSchedule: '【私密衣柜】居家睡衣',
          groupStyle: '【群风格】仅群聊可见',
          sqliteMemory: `动态记忆片段 #${i} ` + '测试记忆内容'.repeat(30),
          tailPersonaAnchor: '【末梢人设锚定】保持简短自然口吻',
        },
      },
      snapshotCtx: { wakeDirective: `【唤醒】第 ${i} 轮` },
    });
    hashes.add(out.zoneASha256);
    assert.ok(out.zoneA.endsWith('\n\n'), 'Zone A 必须以 \\n\\n 结尾防 BPE 越界合并');
    assert.ok(out.zoneB.startsWith('---\n'), 'Zone B 必须以 ---\\n ASCII 护栏分隔');
    assert.equal(out.chatClass, 'owner_private');
    assert.ok(out.zoneB.includes('居家睡衣'));
    assert.ok(!out.zoneB.includes('仅群聊可见'), 'group_only 块不得注入私聊');
  }
  assert.equal(hashes.size, 1, 'Zone A SHA-256 必须跨 10 次调用保持逐字节唯一恒定');

  // 2) Fail-Closed 四类隐私矩阵：group & unknown 绝对零泄露 owner_private_only
  const groupOut = assembler.assembleWakePrompt({
    key: 'qq:group:88888',
    sessionEpoch: 1,
    staticRevKey: 'role_v1',
    staticCtx: { roleCfg: { roleLine: '【角色】双子星猫' } },
    dynamicCtx: {
      blocks: {
        circadian: '【主人私密作息】绝不能漏到群里',
        ownerSchedule: '【主人私密衣柜】绝不能漏到群里',
        ownerNotebook: '【主人私密小本子】绝不能漏到群里',
        groupStyle: '【群风格】活跃吐槽',
      },
    },
  });
  assert.equal(groupOut.chatClass, 'group');
  assert.equal(groupOut.zoneB.includes('主人私密'), false);
  assert.ok(groupOut.zoneB.includes('活跃吐槽'));

  const unknownOut = assembler.assembleWakePrompt({
    key: 'malformed::key',
    sessionEpoch: 1,
    staticRevKey: 'role_v1',
    staticCtx: { roleCfg: { roleLine: '【角色】双子星猫' } },
    dynamicCtx: { blocks: { tokenHeader: '不应出现', ownerSchedule: '绝不泄露' } },
  });
  assert.equal(classifyChatPrivacy('malformed::key'), 'unknown');
  assert.equal(unknownOut.chatClass, 'unknown');
  assert.equal(unknownOut.zoneB, '', 'unknown 分类必须 Fail-Closed 拒绝全部 Zone B 注入');
  assert.equal(unknownOut.telemetry.zoneBBlockedByPrivacy, true);

  // 3) 紧张预算下 circadian（12h 清醒护栏）与 tail_persona_anchor 均为 reserved:true 不得被驱逐
  const tightOut = assembler.assembleWakePrompt({
    key: 'qq:private:10001',
    sessionEpoch: 1,
    staticRevKey: 'role_v1',
    staticCtx: { roleCfg: { roleLine: '【角色】双子星猫' } },
    zoneBCapOverride: 160,
    dynamicCtx: {
      blocks: {
        tokenHeader: '【目标】qq:private:10001',
        circadian: '【昼夜节律】连续清醒超过 12 小时护栏',
        lorebook: '很长很长的世界书设定内容。'.repeat(120),
        toolGuides: '很长很长的工具说明文本。'.repeat(120),
        tailPersonaAnchor: '【末梢人设锚定】短句口语',
      },
    },
  });
  assert.ok(tightOut.zoneB.includes('12 小时护栏'), 'zone_b.circadian 必须受 reserved:true 保护绝不被驱逐');
  assert.ok(tightOut.zoneB.includes('末梢人设锚定'), 'zone_b.tail_persona_anchor 必须受 reserved:true 保护');

  // 4) Zone A 纯度探针拦截动态时间戳与凭据碎片
  assert.throws(() => {
    assembler.assembleWakePrompt({
      key: 'qq:private:10001',
      sessionEpoch: 2,
      staticRevKey: 'impure_time',
      staticCtx: { roleCfg: { roleLine: '当前时间：2026-12-28T18:30:00Z' } },
    });
  }, ZoneAPurityViolationError);

  assert.throws(() => {
    assembler.assembleWakePrompt({
      key: 'qq:private:10001',
      sessionEpoch: 3,
      staticRevKey: 'impure_token',
      staticCtx: { roleCfg: { roleLine: '泄露 SECRET_TOK_999' } },
    });
  }, ZoneAPurityViolationError);
});

test('6. Architecture sentinel verifies 0 static SCC, 0 runtime factory SCC & slim bridge.js (< 200 lines)', () => {
  const raw = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-arch-deps.mjs'), '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const report = JSON.parse(raw);
  assert.equal(report.staticCycles, 0, `静态循环依赖必须为 0，实际: ${JSON.stringify(report.staticCycleDetails)}`);
  assert.equal(report.runtimeFactoryCycles, 0, `运行时工厂闭包环必须为 0，实际: ${report.runtimeFactoryCycles} (maxScc=${report.runtimeFactoryMaxScc})`);
  assert.ok(report.bridgeLines < 200, `src/bridge.js 应为超薄引导层 (< 200 行)，实际 ${report.bridgeLines} 行`);
});
