/**
 * 统一场景期望引擎 Scene Watch v2 · 主动共鸣与漂移关怀钩子 (Hooks #11 / #12 / #13)
 * (src/perception/scene-social-hooks.js)
 *
 * 严格遵循蓝图 §3.1 规格与 12 条架构铁律：
 * - Hook #11 (`social_post_mood`)：A 级坦荡甩图！X 本人新推文 / 抖音新公开作品 (<=3h) -> 冷却 90m / 日上限 3 ->
 *   渲染干净凭证卡片图 state/media-cache/img_*.png -> 唤醒 scene_hook_social(42) -> 激活 8m 桌宠静默锁；
 *   若 QQ 正在热聊（5m 内有私聊消息）则不弹唤醒，改注入上下文自然接住；
 * - Hook #12 (`cross_signal_mood`)：B 级多源行为交叉共鸣 -> 冷却 180m / 日上限 1 -> 绝不报监控数字 ->
 *   唤醒 scene_hook_social(42) -> 激活 8m 桌宠静默锁；
 * - Hook #13 (`drift_and_todo_hook`)：C 级转极自然软直觉（3/7天漂移偏移或临近待办）-> 日上限 1 -> 避开睡眠/忙碌 ->
 *   唤醒 scene_hook_drift(32) -> 严禁提及微信或统计数字 -> 激活 8m 桌宠静默锁。
 */
import { renderSocialPostCard } from './social-card-renderer.js';
import { EMOTIONAL_GUARD_DEFAULT_MS } from './perception-hub.js';

function getBeijing4amDayKey(nowMs) {
  const shifted = new Date(Number(nowMs) + 4 * 3_600_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

export function buildSocialOrDriftWakePrompt({
  triggerKind = 'social_post_mood',
  platform = 'x',
  polarity = 'negative',
  postText = '',
  cardImagePath = '',
  moodHint = '',
  softContext = '',
  todoTitle = '',
  key = '',
} = {}) {
  const lines = [`【主动共鸣唤醒】${key} (${triggerKind})`];

  if (triggerKind === 'social_post_mood') {
    const platLabel = platform === 'douyin' ? '抖音公开作品' : 'X (Twitter) 公开动态';
    lines.push(`归因等级：A 级（公开明面动态，完全坦荡）。你刚刚顺手刷到主人在 ${platLabel} 发了新内容：「${String(postText || '').slice(0, 140)}」。`);
    if (moodHint) lines.push(`情绪体感参考：${moodHint}`);
    const isPositive = polarity === 'positive';
    if (cardImagePath) {
      lines.push(`凭证卡片图已就绪：${cardImagePath}`);
      lines.push(isPositive
        ? '你可以先调用 qq_send_generated_image 把这张干净的动态卡片图直接甩到私聊里，再按你的本色口吻顺着开心的劲儿自然搭话或一起高兴（比如“刚刷到你发这个，看着心情不错呀”）；如果觉得此刻不适合发图，也可以直接自然开口。'
        : '你可以先调用 qq_send_generated_image 把这张干净的动态卡片图直接甩到私聊里，再按你的本色口吻坦荡关心一句（比如“刚刷到你发这个，咋啦？”）；如果觉得此刻不适合发图，也可以直接自然开口关心。');
    } else {
      lines.push(isPositive
        ? '请按你的本色口吻坦荡随口搭话一句（顺着开心的情绪自然接住），简短自然不夸张。'
        : '请按你的本色口吻坦荡随口关心一句（比如“刚刷到你发动态，怎么啦？”），简短自然不审问。');
    }
  } else if (triggerKind === 'cross_signal_mood') {
    lines.push('归因等级：B 级（同处一室的生活氛围察觉）。');
    lines.push(`当下氛围：${softContext || '隐约感觉对方此刻状态有点疲惫或心神不宁'}`);
    lines.push('【铁律】严禁报任何精确分钟数、切窗次数或像监控一样汇报你在盯着电脑/手机！用室友/伴侣顺眼看到的自然轻柔口吻随口关心一句即可；如果此刻觉得静静陪着更好，输出 <cat-silent/> 也可。');
  } else {
    lines.push('归因等级：C 级隐性直觉转软关怀（绝不泄露任何数据来源或统计数字）。');
    if (todoTitle) {
      lines.push(`你隐约记起主人之前挂念过一件事：「${todoTitle}」，似乎差不多到时间了。`);
    }
    if (softContext) {
      lines.push(`近况体感：${softContext}`);
    }
    lines.push('【铁律】严禁提及微信记录、字数变化、百分比或任何分析工具！只用最自然的知己口吻随口问一句（如“感觉你这几天好像挺累的”“之前提的那个事搞定没”）。');
  }

  return lines.join('\n');
}

export function createSceneSocialHooksController({
  ROOT,
  perceptionHub = null,
  transientSlots = null,
  getConfig = () => ({}),
  getOwnerKey = () => '',
  getSocialV2State = () => null,
  isOwnerChatActiveRecently = () => false,
  isOwnerSleepingOrBusy = () => false,
  wakeOwnerSession = null,
  ensureWakeable = () => {},
  preferHeadlessCard = true,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const dailyCounts = new Map(); // `${dayKey}:${kind}` -> count
  const lastFiredAt = new Map(); // kind -> tsMs
  let crossSignalTimer = null;

  /**
   * 统一自驱门卫与防双发仲裁检查：
   * 让 Hook #11/#12/#13 与 autonomyV3 共享急停、暂停、显式入睡、硬/软忙碌租约与 15m 跨钩子冷却，彻底消除双发打架。
   */
  function checkUnifiedGate(kind, nowMs) {
    const cd = perceptionHub?.getCrossHookCooldownStatus?.(nowMs);
    if (cd?.cooling) {
      return { ok: false, reason: 'cross_hook_cooldown' };
    }
    const auto = perceptionHub?.getAutonomy?.() || null;
    if (auto) {
      try {
        const autoCfg = auto.getConfigRecord?.()?.config || null;
        if (autoCfg && (autoCfg.enabled === false || autoCfg.paused === true)) {
          return { ok: false, reason: 'autonomy_paused' };
        }
        const ds = auto.repo?.getDriveState?.() || null;
        if (ds && Number(ds.kill_switch) === 1) {
          return { ok: false, reason: 'kill_switch' };
        }
        if (ds && Number(ds.is_sleeping) === 1) {
          return { ok: false, reason: 'owner_explicit_sleeping' };
        }
        const leases = auto.repo?.listActiveLeases?.(nowMs) || [];
        const blockingLease = leases.find((l) => {
          if (!l || Number(l.expires_at_ms || l.expiresAt) <= nowMs) return false;
          const bh = String(l.busy_hint || l.busyHint || '').toLowerCase();
          return bh === 'hard' || l.kind === 'busy';
        });
        if (blockingLease) {
          return { ok: false, reason: `busy_lease:${blockingLease.kind || 'hard'}` };
        }
      } catch {}
    }
    if ((kind === 'cross_signal_mood' || kind === 'drift_and_todo_hook') && isOwnerSleepingOrBusy(nowMs)) {
      return { ok: false, reason: 'owner_sleeping_or_busy' };
    }
    return { ok: true };
  }

  function storePendingHook(ownerKey, st, slotKey, legacyProp, payload, nowMs) {
    if (transientSlots?.set && transientSlots?.SLOTS?.[slotKey]) {
      transientSlots.set(ownerKey, transientSlots.SLOTS[slotKey], payload, { nowMs });
    }
    if (st) st[legacyProp] = payload;
  }

  function start(intervalMs = 5 * 60_000) {
    stop();
    const waitMs = Math.max(30_000, Number(intervalMs) || 300_000);
    crossSignalTimer = setInterval(() => {
      void evaluateAndTriggerCrossSignal(now()).catch((e) => {
        log?.(`[scene-social] Hook #12 定时评估异常: ${e?.message || e}`);
      });
    }, waitMs);
    crossSignalTimer.unref?.();
  }

  function stop() {
    if (crossSignalTimer) {
      clearInterval(crossSignalTimer);
      crossSignalTimer = null;
    }
  }

  function getCountToday(kind, nowMs) {
    const k = `${getBeijing4amDayKey(nowMs)}:${kind}`;
    return dailyCounts.get(k) || 0;
  }

  function incCountToday(kind, nowMs) {
    const day = getBeijing4amDayKey(nowMs);
    const k = `${day}:${kind}`;
    dailyCounts.set(k, (dailyCounts.get(k) || 0) + 1);
    lastFiredAt.set(kind, nowMs);
    // 清理旧日期桶
    for (const key of dailyCounts.keys()) {
      if (!key.startsWith(`${day}:`)) dailyCounts.delete(key);
    }
  }

  function canFire(kind, { cooldownMin, dailyCap }, nowMs) {
    if (dailyCap <= 0) return { ok: false, reason: 'daily_cap_zero' };
    if (getCountToday(kind, nowMs) >= dailyCap) return { ok: false, reason: 'daily_cap_reached' };
    const last = lastFiredAt.get(kind) || 0;
    if (last > 0 && (nowMs - last) < cooldownMin * 60_000) {
      return { ok: false, reason: 'cooldown_active' };
    }
    return { ok: true };
  }

  /**
   * Hook #11: A 级公开动态情绪共鸣（X 新推文 / 抖音本人新公开作品，正负双向情绪分流）
   */
  async function triggerSocialPostMood({
    platform = 'x',
    postId = '',
    authorName = '',
    handle = '',
    text = '',
    publishedAtMs = now(),
    thumbnailUrl = '',
    moodHint = '',
    polarity = 'negative',
    intensity = 0.75,
    nowMs = now(),
  } = {}) {
    const socCfg = getConfig()?.socialWatch || {};
    if (platform === 'x' && !socCfg.xEnabled) return { ok: false, reason: 'x_disabled' };
    if (platform === 'douyin' && !socCfg.douyinPersonalEnabled) return { ok: false, reason: 'douyin_disabled' };

    const threshold = Number(socCfg.xMoodThreshold) || 0.65;
    if (Number(intensity) < threshold) return { ok: false, reason: 'below_intensity_threshold' };
    if ((nowMs - Number(publishedAtMs || nowMs)) > 3 * 3_600_000) {
      return { ok: false, reason: 'post_too_old' };
    }

    const dedupeKey = `${platform}_post:${postId || String(text).slice(0, 32)}`;
    if (perceptionHub && !perceptionHub.tryClaimEventDedupe(dedupeKey, 6 * 3_600_000, nowMs)) {
      return { ok: false, reason: 'deduped' };
    }

    const gate = canFire('social_post_mood', {
      cooldownMin: Number(socCfg.xCooldownMin) || 90,
      dailyCap: Number(socCfg.xDailyCap ?? 3),
    }, nowMs);
    if (!gate.ok) return { ok: false, reason: gate.reason };

    const ownerKey = getOwnerKey?.() || '';
    const st = ownerKey ? getSocialV2State?.(ownerKey) : null;
    if (!ownerKey || !st) return { ok: false, reason: 'owner_session_not_ready' };

    // 正在 QQ 热聊（5m 内刚聊过）-> 不硬弹唤醒，改静默挂载到上下文自然接住
    if (isOwnerChatActiveRecently(ownerKey, 5 * 60_000, nowMs)) {
      st._pendingSocialContextNote = {
        triggerKind: 'social_post_mood',
        platform,
        polarity,
        postText: String(text || '').slice(0, 160),
        moodHint,
        at: nowMs,
      };
      return { ok: true, action: 'deferred_to_hot_chat', dedupeKey };
    }

    // 统一门卫校验（急停 / 暂停 / 显式入睡 / 忙碌租约 / 15m 跨钩子防双发冷却）
    const uniGate = checkUnifiedGate('social_post_mood', nowMs);
    if (!uniGate.ok) return { ok: false, reason: uniGate.reason };

    // 渲染干净独立卡片图 -> state/media-cache/img_<24hex>.png
    let cardImagePath = '';
    if (socCfg.xCardAttach !== false) {
      const cardRes = await renderSocialPostCard({
        ROOT,
        platform,
        authorName,
        handle,
        text,
        publishedAtMs,
        thumbnailUrl,
        preferHeadless: preferHeadlessCard,
      });
      if (cardRes?.ok && cardRes.filePath) cardImagePath = cardRes.filePath;
    }

    const promptBody = buildSocialOrDriftWakePrompt({
      triggerKind: 'social_post_mood',
      platform,
      polarity,
      postText: text,
      cardImagePath,
      moodHint,
      key: ownerKey,
    });

    storePendingHook(ownerKey, st, 'SCENE_SOCIAL_HOOK', '_pendingSceneSocialHook', {
      triggerKind: 'social_post_mood',
      platform,
      polarity,
      postId,
      cardImagePath,
      promptBody,
      at: nowMs,
    }, nowMs);

    incCountToday('social_post_mood', nowMs);
    // 激活 8 分钟桌宠自动吐槽保护锁 + 15 分钟跨钩子防双发冷却
    perceptionHub?.activateEmotionalGuard?.(EMOTIONAL_GUARD_DEFAULT_MS, 'hook11_social_post', nowMs);
    perceptionHub?.recordCrossHookFired?.({ source: 'scene_social_hooks', kind: 'social_post_mood', nowMs });

    ensureWakeable(st, { key: ownerKey });
    if (typeof wakeOwnerSession === 'function') {
      void Promise.resolve(wakeOwnerSession(ownerKey, 'scene_hook_social')).catch((e) => {
        log?.(`[scene-social] Hook #11 唤醒失败: ${e?.message || e}`);
      });
    }
    return { ok: true, action: 'woke_social_post', polarity, cardImagePath, dedupeKey };
  }

  /**
   * Hook #12: 多源跨维度行为与情绪交叉共鸣（跨 >=2 独立维度桶才触发；单一临界线索可按需补拉 X 核验）
   */
  async function evaluateAndTriggerCrossSignal(nowMs = now()) {
    const socCfg = getConfig()?.socialWatch || {};
    if (socCfg.crossSignalEnabled === false) return { ok: false, reason: 'disabled' };

    const uniGate = checkUnifiedGate('cross_signal_mood', nowMs);
    if (!uniGate.ok) return { ok: false, reason: uniGate.reason };

    let cs = perceptionHub?.evaluateCrossSignalMood?.(nowMs);
    if (cs && !cs.triggered && cs.factorCount === 1 && socCfg.xEnabled && typeof perceptionHub?.requestXOnDemandPoll === 'function') {
      // 仅命中 1 个独立维度时，若 X 已过 20m 按需冷却则安静补拉一次核验是否刚发了情绪推文
      await perceptionHub.requestXOnDemandPoll({ reason: 'hook12_verify', allowWait: true, nowMs }).catch(() => {});
      cs = perceptionHub?.evaluateCrossSignalMood?.(nowMs);
    }
    if (!cs || !cs.triggered) return { ok: false, reason: 'not_triggered' };

    const gate = canFire('cross_signal_mood', {
      cooldownMin: Number(socCfg.crossSignalCooldownMin) || 180,
      dailyCap: Number(socCfg.crossSignalDailyCap ?? 1),
    }, nowMs);
    if (!gate.ok) return { ok: false, reason: gate.reason };

    const ownerKey = getOwnerKey?.() || '';
    const st = ownerKey ? getSocialV2State?.(ownerKey) : null;
    if (!ownerKey || !st) return { ok: false, reason: 'owner_session_not_ready' };
    if (isOwnerChatActiveRecently(ownerKey, 5 * 60_000, nowMs)) {
      return { ok: false, reason: 'hot_chat_active' };
    }

    const promptBody = buildSocialOrDriftWakePrompt({
      triggerKind: 'cross_signal_mood',
      softContext: cs.softSummary,
      key: ownerKey,
    });
    storePendingHook(ownerKey, st, 'SCENE_SOCIAL_HOOK', '_pendingSceneSocialHook', {
      triggerKind: 'cross_signal_mood',
      softContext: cs.softSummary,
      promptBody,
      at: nowMs,
    }, nowMs);

    incCountToday('cross_signal_mood', nowMs);
    perceptionHub?.activateEmotionalGuard?.(EMOTIONAL_GUARD_DEFAULT_MS, 'hook12_cross_signal', nowMs);
    perceptionHub?.recordCrossHookFired?.({ source: 'scene_social_hooks', kind: 'cross_signal_mood', nowMs });
    ensureWakeable(st, { key: ownerKey });
    if (typeof wakeOwnerSession === 'function') {
      void Promise.resolve(wakeOwnerSession(ownerKey, 'scene_hook_social')).catch((e) => {
        log?.(`[scene-social] Hook #12 唤醒失败: ${e?.message || e}`);
      });
    }
    return { ok: true, action: 'woke_cross_signal', factors: cs.factors, buckets: cs.buckets || [] };
  }

  /**
   * Hook #13: C 级转软直觉（3d/7d 底色对比偏移 / 临近待办关怀）
   */
  async function triggerDriftOrTodoCare({ report = null, todo = null, nowMs = now() } = {}) {
    const socCfg = getConfig()?.socialWatch || {};
    if (socCfg.driftHookEnabled === false) return { ok: false, reason: 'disabled' };

    const uniGate = checkUnifiedGate('drift_and_todo_hook', nowMs);
    if (!uniGate.ok) return { ok: false, reason: uniGate.reason };

    const gate = canFire('drift_and_todo_hook', {
      cooldownMin: 360,
      dailyCap: Number(socCfg.driftHookDailyCap ?? 1),
    }, nowMs);
    if (!gate.ok) return { ok: false, reason: gate.reason };

    const ownerKey = getOwnerKey?.() || '';
    const st = ownerKey ? getSocialV2State?.(ownerKey) : null;
    if (!ownerKey || !st) return { ok: false, reason: 'owner_session_not_ready' };

    const promptBody = buildSocialOrDriftWakePrompt({
      triggerKind: 'drift_and_todo_hook',
      softContext: report?.liveShiftHint || '',
      todoTitle: todo?.title || '',
      key: ownerKey,
    });
    storePendingHook(ownerKey, st, 'SCENE_DRIFT_HOOK', '_pendingSceneDriftHook', {
      triggerKind: 'drift_and_todo_hook',
      reportId: report?.reportId || '',
      todoId: todo?.id || '',
      promptBody,
      at: nowMs,
    }, nowMs);

    incCountToday('drift_and_todo_hook', nowMs);
    perceptionHub?.activateEmotionalGuard?.(EMOTIONAL_GUARD_DEFAULT_MS, 'hook13_drift_todo', nowMs);
    perceptionHub?.recordCrossHookFired?.({ source: 'scene_social_hooks', kind: 'drift_and_todo_hook', nowMs });
    ensureWakeable(st, { key: ownerKey });
    if (typeof wakeOwnerSession === 'function') {
      void Promise.resolve(wakeOwnerSession(ownerKey, 'scene_hook_drift')).catch((e) => {
        log?.(`[scene-social] Hook #13 唤醒失败: ${e?.message || e}`);
      });
    }
    return { ok: true, action: 'woke_drift_todo' };
  }

  return {
    start,
    stop,
    triggerSocialPostMood,
    evaluateAndTriggerCrossSignal,
    triggerDriftOrTodoCare,
    getStats: (nowMs = now()) => ({
      socialPostToday: getCountToday('social_post_mood', nowMs),
      crossSignalToday: getCountToday('cross_signal_mood', nowMs),
      driftTodoToday: getCountToday('drift_and_todo_hook', nowMs),
    }),
  };
}
