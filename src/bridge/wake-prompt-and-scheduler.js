import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { rememberIncomingRef } from './group-member-reply-resolver.js';
import { resolveEffectiveContextGuard } from '../agy-client.js';
import { isExternalChatBackendMode } from '../external-chat-backend.js';
import { resolveCodexBinary } from '../codex-imagegen.js';
import { buildPrivateCrossGroupMemory } from '../bm25-search.js';
import {
  evaluateGroupRhythmGuardrails,
  evaluateGroupSmartChime,
  isInNightQuietHours,
} from '../group-enhancements.js';
import { sanitizeDisplayName } from '../shared/text-utils.js';
import { truncateText, truncateTextTail } from '../md-to-plain.js';
import {
  buildGroupSceneHookPrompt,
  buildPrivateSceneHookPrompt,
} from '../scene-watch-hooks.js';
import {
  buildOwnerAlarmPrompt,
  buildOwnerProactivePrompt,
  buildOwnerProactiveToolGuide,
  classifyOwnerProactiveEvent,
  deriveOwnerSleepWindow,
  normalizeOwnerEventAlarm,
  resolveOwnerProactiveSlot,
} from '../owner-proactive.js';
import { resolveCircadianPhase } from '../circadian-phase.js';
import {
  parsePlatformKey,
  isGroupSessionKey,
  isPrivateSessionKey,
} from '../platform-key.js';
import { buildXPromptHints, resolveTurnComposerOwnerContext, resolveTurnReadOnlyPolicy, sniffWakePromptIntents } from '../v2-hybrid-speedup.js';
import { buildSubjectivePreWashPrompt, formatSubjectiveHandoffCard, serializeHandoffPayload } from '../memory-v3/handoff-card.js';
import { loadCustomPatchesConfig, readBananaPromptStatus } from '../custom-patches.js';
import { pickBackfillableImages } from '../async-vision-backfill.js';
import { looksLikeUnfinished } from '../v2-wait.js';
import {
  DEFAULT_MESSAGE_MERGE_WAIT_MS,
  DEFAULT_MESSAGE_MERGE_MAX_WAIT_MS,
  DEFAULT_PUNCT_FAST_WAIT_MS,
  DIRECT_CALLOUT_WAKE_REASON_RE,
  hasTerminalSentencePunctuation,
  canShortenQuestionWindow,
  computeMessageMergeDelay,
  createUserCadenceLearner,
  normalizeMessageMergeConfig,
  resolveExistingWakeUpdate,
  resolvePrivateFastMergeWaitMs,
  resolveSmartDirectMergeWaitMs,
  shouldApplyMessageMerge,
} from '../message-merge.js';
import { describeAge, sanitizeUntrustedText } from '../qq-model-view.js';
import { buildFactCheckDirective } from '../fact-check.js';
import {
  buildStickerContext,
  buildStickerStrategyHint,
  evaluateStickerTurnGate,
} from '../sticker-lib.js';
import {
  evaluateKaomojiTurnGate,
  buildKaomojiPromptLine,
} from '../kaomoji-lib.js';
import { createLorebookManager } from '../lorebook.js';
import { buildTailPersonaAnchor, evaluateTurnMicroTactic } from '../turn-micro-tactics.js';
import { classifyChatPrivacy } from '../prompt/prompt-assembler.js';
import { boundedTimerDelay, convKey, sanitizeMediaSummary } from './bootstrap-fs-and-lock.js';

export function createWakePromptAndScheduler(deps) {
  const {
    STATE_DIR = '',
    TURN_BUSY_LEASE_MS,
    MAX_SEEN_MESSAGE_IDS,
    cfg,
    socialV2, sqliteMemory, runtimeDb, sharedMemory, afterYouLife = null,
    groupStyleManager, worldEndManager = null, ncmTogether, semanticAux, extensionManager, ownerProactiveScheduler, autonomyV3 = null,
    seenMessageIds, selfRefShownSessions, activeTurnReadOnlyLeases, hostLookupUsedKeys, activeWaits = null,
    ACTIVE_WAIT_LEASE_MS = 900_000, pendingFactCheckByKey, pendingNcmEventByKey, pendingWakeKeys,
    wakeConfigUpdatedKeys, markReadCalledKeys, wakeConfigMissCount, messageMediaStore, promptQueues,
    v2TurnStartAt, collectors, turnLeaseNoted, getState, getCurrentMode, getSelfUserId, getStickerEntries,
    getBotForKey = null, canonicalV2Key, allowed, isOwnerQqSessionKey, isOwnerChatSessionKey = null,
    isOwnerPrivateSessionKey = null, isOwnerUser = null, resolveLinkedPeer = null, getOwnerInteropContext = null,
    getSocialV2State, saveSocialV2State, rememberSeenForwardIds, onOwnerPrivateIncomingV2,
    onOwnerActivityForSleepBust = null, onOwnerUserPreempt = null, onOwnerCrossChannelBubble = null,
    appendSocialV2PokeImpl, isGroupMutedNow, hasAtAllWithoutExplicitSelf, resolveSessionWakeOverrideV2,
    getSelfNickCandidates, isDirectedAtAi, confirmedSlangListV2, isCliProcessIdentityBound, resolveSessionRole,
    roleForWake, selfIdentityTextV2, extractContextQueryV2, formatMemoryV2, resolveSessionPromptHintsV2,
    formatParticipationV2, getVisibleStickerEntries, v2ToolEnabled, replyTimingV2, formatInitialPromptV2,
    buildTimeSenseLine, ensureOwnerProactiveState, wakeReasonSeq, findV2MessageBySeq, rollbackFactCheckAutoCooldown,
    clearPendingFactCheckCooldown, isSessionAllowedInCurrentMode, armPendingWakeLease, disarmPendingWakeLease,
    clearAllPendingWakeLeases, deliverPrompt, ensureWakeableV2, resolveSelfAvatarPath = null, isIdleAgyGroup = null,
    prewarmSessionForWake = null, prewarmWakeInputs = null, scheduleOwnerProactiveV2, clearOwnerAlarmTimers,
    observeIncomingSlangReactionV2 = null, lorebookManager: providedLorebookManager = null,
    getPetBridge = () => null, getPetScreen = () => null, transientSlots = null, promptRegistry = null, promptAssembler = null, log,
  } = deps;

  const lorebookManager = providedLorebookManager || (STATE_DIR ? createLorebookManager({ stateDir: STATE_DIR }) : null);
  const checkOwnerChat = typeof isOwnerChatSessionKey === 'function'
    ? isOwnerChatSessionKey
    : isOwnerQqSessionKey;

  function appendSocialV2Message(key, sender, textContent, plainContent, quoteTargetIsSelf, isOwner, messageId, media = [], userId = null, forwardIds = [], receivedAt = 0) {
    sender = sanitizeDisplayName(sender) || String(userId ?? '未知');
    const st = getSocialV2State(key);
    const recentLimit = Number(cfg.socialV2?.context?.recentLimit) || 100;
    const unreadLimit = Number(cfg.socialV2?.context?.unreadLimit) || 30;
    const msgId = messageId != null && String(messageId) !== '' ? String(messageId) : null;
    const dedupId = msgId ? `${key}:${msgId}` : null;
    if (dedupId && seenMessageIds.has(dedupId)) return;
    if (dedupId) {
      seenMessageIds.add(dedupId);
      if (seenMessageIds.size > MAX_SEEN_MESSAGE_IDS) {
        for (const old of seenMessageIds) {
          seenMessageIds.delete(old);
          if (seenMessageIds.size <= MAX_SEEN_MESSAGE_IDS) break;
        }
      }
    }
    const safeMedia = Array.isArray(media) ? media.map((m) => {
      const rawKind = String(m?.kind || 'image');
      const kind = ['face', 'sticker', 'video', 'audio'].includes(rawKind) ? rawKind : 'image';
      const item = { kind };
      if (m?.file) item.file = String(m.file);
      if (m?.url) item.url = String(m.url);
      if (m?.faceId) item.faceId = String(m.faceId);
      if (m?.fileId) item.fileId = String(m.fileId);
      if (m?.emojiId) item.emojiId = String(m.emojiId);
      if (m?.summary) item.summary = sanitizeMediaSummary(m.summary);
      if (m?.subType) item.subType = String(m.subType);
      return item;
    }).filter((m) => (m.kind === 'face' ? !!m.faceId : !!(m.file || m.url || m.emojiId || m.fileId))) : [];
    const safeForwardIds = rememberSeenForwardIds(key, forwardIds);
    const effectiveIsOwner = Boolean(isOwner)
      || Boolean(userId != null && typeof isOwnerUser === 'function' && isOwnerUser(userId, String(key || '').startsWith('wechat:') ? 'wechat' : 'qq'));
    const msg = {
      seq: (st.lastUnreadSeq || 0) + 1,
      messageId: msgId,
      sender,
      userId: userId != null ? String(userId) : null,
      text: truncateText(String(textContent), 200),
      plain: truncateText(String(plainContent ?? textContent), 200),
      tail: truncateTextTail(String(plainContent ?? textContent), 200),
      quoteTargetIsSelf: !!quoteTargetIsSelf,
      isOwner: effectiveIsOwner,
      ownerLabel: effectiveIsOwner
        ? (String(key || '').startsWith('wechat:')
          ? `管理员（微信 ${userId ?? cfg.wechat?.ownerWechatId ?? ''}）`
          : `管理员（ownerQQ ${cfg.ownerQQ ?? ''}）`)
        : '',
      isSelf: false,
      media: safeMedia,
      hasMedia: safeMedia.length > 0,
      forwardIds: safeForwardIds,
      hasForward: safeForwardIds.length > 0,
      time: Date.now(),
    };
    if (receivedAt > 0) {
      Object.defineProperty(msg, 'receivedAt', { value: receivedAt });
      rememberIncomingRef(key, msg);
    }
    st.lastUnreadSeq = msg.seq;
    st.lastIncomingAt = Date.now();
    if (checkOwnerChat(key)) {
      onOwnerPrivateIncomingV2(key, st, plainContent || textContent);
      if (typeof onOwnerUserPreempt === 'function') {
        try { onOwnerUserPreempt(key); } catch {}
      }
    } else {
      if (isOwner && typeof onOwnerActivityForSleepBust === 'function') {
        const gid = parsePlatformKey(key)?.id || key;
        const gLabel = st.groupName || gid;
        try {
          onOwnerActivityForSleepBust({
            channel: 'group',
            groupKey: key,
            actionText: `跑到群「${gLabel}」里发消息聊天了`,
            text: plainContent || textContent,
            nowMs: msg.time,
          });
        } catch {}
      }
    }
    if (typeof observeIncomingSlangReactionV2 === 'function') {
      try { observeIncomingSlangReactionV2(key, st, plainContent || textContent); } catch {}
    }
    if (typeof onOwnerCrossChannelBubble === 'function') {
      try { onOwnerCrossChannelBubble(key, 'in', plainContent || textContent); } catch {}
    }
    const curMode = typeof getCurrentMode === 'function' ? getCurrentMode() : (typeof currentMode !== 'undefined' ? currentMode : 'chat');
    if (st.notInGroup) {
      st.notInGroup = false;
      if (curMode === 'reserved2') scheduleProactiveCheckV2(key);
    }
    st.preSleepWaitSatisfiedAt = 0;
    st.preSleepWaitObservedAt = 0;
    st.preSleepWaitAccumMs = 0;
    st.recentMessages.push(msg);
    if (st.recentMessages.length > recentLimit) st.recentMessages.splice(0, st.recentMessages.length - recentLimit);
    st.unread.push(msg);
    if (st.unread.length > unreadLimit) st.unread.splice(0, st.unread.length - unreadLimit);
    const lowerPlain = String(plainContent ?? textContent ?? '');
    for (const t of st.activeTopics || []) {
      if (!t || typeof t !== 'object') continue;
      const topicHit = String(t.text || '').length > 0 && lowerPlain.includes(String(t.text || '').slice(0, 10));
      const participantHit = Array.isArray(t.participants) && t.participants.some((p) => p && lowerPlain.includes(String(p)));
      if (topicHit || participantHit) t.lastMentionAt = Date.now();
    }
    const bfImages = (cfg.socialV2?.fastPath?.asyncVisionBackfill !== false && isGroupSessionKey(key))
      ? pickBackfillableImages(safeMedia)
      : [];
    if (bfImages.length > 0 && runtimeDb) {
      msg.visionStatus = 'queued';
      try {
        runtimeDb.enqueueTask({
          lane: 'slow',
          taskType: 'vision_backfill',
          scope: key,
          dedupeKey: `vision:${key}:${msg.messageId || msg.seq}`,
          payload: {
            key,
            messageId: msg.messageId,
            seq: msg.seq,
            sender,
            userId: msg.userId,
            contextText: msg.plain,
            items: bfImages,
          },
          priority: 40,
        });
      } catch {}
    }
    saveSocialV2State({ key });
    if (cfg.socialV2?.memoryV2?.enabled !== false) {
      const evNick = (sender && sender !== '私聊') ? sender : '';
      sqliteMemory.recordEvent({
        scope: key,
        groupId: isGroupSessionKey(key) ? (parsePlatformKey(key)?.id || '') : '',
        userId: userId != null ? String(userId) : '',
        nickname: evNick,
        text: plainContent || textContent,
        isSelf: false,
        isDirectToBot: Boolean(quoteTargetIsSelf),
        ts: msg.time,
      });
    }
    return msg;
  }

  function appendSocialV2Poke(key, opts) {
    return appendSocialV2PokeImpl(key, opts);
  }

  function evaluateWakeTriggerV2(key, st, event, kind, textContent, plainContent, quoteTargetIsSelf) {
    if (kind === 'private') return 'private';
    if (isGroupMutedNow(key)) return null;
    const liveSelfUid = typeof getSelfUserId === 'function' ? getSelfUserId() : (typeof selfUserId !== 'undefined' ? selfUserId : '');
    const effectiveSelfId = String(event?.self_id ?? liveSelfUid ?? '');
    if (hasAtAllWithoutExplicitSelf(event?.message, effectiveSelfId)) {
      return null;
    }
    const explicitAtSelf = Array.isArray(event?.message)
      && event.message.some((seg) => seg?.type === 'at' && String(seg.data?.qq) === effectiveSelfId);
    if (st.postMuteWaitExplicitAt) {
      if (explicitAtSelf) {
        st.postMuteWaitExplicitAt = false;
        saveSocialV2State({ key });
        log(`[mute-guard] ✨ ${key} 收到显式 @ 提及，解除解禁静默退避态`);
        return 'atMention';
      }
      return null;
    }
    const sessionOv = resolveSessionWakeOverrideV2(key);
    if (sessionOv?.preset === 'at_only') {
      return (explicitAtSelf || quoteTargetIsSelf) ? 'atMention' : null;
    }
    const tr = st.wakeConfig?.triggers ?? {};
    if (tr.atMention) {
      if (explicitAtSelf || quoteTargetIsSelf) return 'atMention';
    }
    const scCfg = cfg.socialV2?.smartChime;
    const hasSmartChime = Boolean(scCfg && typeof scCfg === 'object' && !Array.isArray(scCfg));
    const nowMs = Date.now();
    if (hasSmartChime && isInNightQuietHours(nowMs, scCfg)) {
      return null;
    }
    if (tr.anyMessage) return 'anyMessage';
    const speakerUid = String(event?.user_id ?? event?.sender?.user_id ?? '');
    const parsedGrp = parsePlatformKey(key);
    const isOwnerSpeaker = typeof isOwnerUser === 'function'
      ? Boolean(isOwnerUser(speakerUid, parsedGrp?.platform || 'qq'))
      : (cfg.ownerQQ != null && String(cfg.ownerQQ).trim() !== '' && speakerUid === String(cfg.ownerQQ).trim());
    const rhythmGuard = hasSmartChime
      ? evaluateGroupRhythmGuardrails({ st, config: scCfg, isOwner: isOwnerSpeaker, isChimeAttempt: false, now: nowMs })
      : { allowed: true, blockedReason: null };
    const activeNicks = getSelfNickCandidates(key);
    if (tr.nameMention && activeNicks.length > 0 && rhythmGuard.blockedReason !== 'burst_cap') {
      const lower = String(plainContent ?? '').toLowerCase();
      if (activeNicks.some((nick) => lower.includes('@' + nick) || lower.includes(nick))) return 'nameMention';
    }
    if (!rhythmGuard.allowed) {
      return null;
    }
    if (Array.isArray(tr.keywords) && tr.keywords.length) {
      const lower = String(plainContent ?? '').toLowerCase();
      for (const kw of tr.keywords) {
        const kwStr = String(kw ?? '').toLowerCase();
        if (!kwStr) continue;
        if (/^[a-z0-9]+$/.test(kwStr) && kwStr.length <= 4) {
          if (new RegExp(`\\b${kwStr}\\b`, 'i').test(lower)) return `keyword:${kw}`;
        } else if (lower.includes(kwStr)) {
          return `keyword:${kw}`;
        }
      }
    }
    if (tr.question && isDirectedAtAi(plainContent)) return 'question';
    if (Array.isArray(tr.speakerIds) && tr.speakerIds.length) {
      if (speakerUid && tr.speakerIds.some((id) => String(id) === speakerUid)) {
        const senderLabel = sanitizeDisplayName(event?.sender?.card || event?.sender?.nickname) || speakerUid;
        return `speaker:${senderLabel}`;
      }
    }
    if (hasSmartChime) {
      const ecoZeroed = (sessionOv?.preset === 'eco' || cfg.socialV2?.activePreset === 'eco') && Number(tr.probability) <= 0;
      const slangTerms = typeof confirmedSlangListV2 === 'function'
        ? confirmedSlangListV2(key, { query: '', limit: 200 }).map((e) => e?.content).filter(Boolean)
        : [];
      const chimeRes = evaluateGroupSmartChime({
        st,
        config: scCfg,
        isOwner: isOwnerSpeaker,
        plainContent,
        recentMessages: st.recentMessages,
        keywords: tr.keywords,
        slangTerms,
        forceDisableRandom: ecoZeroed,
        now: nowMs,
      });
      if (chimeRes.allowed) {
        saveSocialV2State({ key });
        return 'probability';
      }
      return null;
    }
    if (Number(tr.probability) > 0 && Math.random() < Number(tr.probability)) return 'probability';
    return null;
  }

  function buildV2TargetTokenHeader(key, agentToken) {
    const opts = arguments.length > 2 && arguments[2] && typeof arguments[2] === 'object' ? arguments[2] : {};
    if (isCliProcessIdentityBound()) {
      return `【目标会话】${key}\n（会话身份令牌已由 CLI 进程环境变量安全绑定；调用工具时 key 请填 "${key}"，无需在文本中输出 token）\n\n`;
    }
    if (opts.readOnlyFastTurn) {
      return `【目标会话】${key}（本轮为免写工具极速直出回合，请直接用 <cat-reply> / <cat-silent/> / <lookup/> 单轮响应，切勿调用发送写工具；仅在调用只读辅助工具时传 key="${key}"、token="${agentToken}"）\n\n`;
    }
    return `【目标会话】${key}\n【会话令牌】${agentToken}（调用二代状态/发送工具如 qq_send_message、qq_reply、qq_get_prompt、qq_get_recent_messages、qq_mark_read 等时，参数 key 请填 "${key}"，token 填此令牌；qq_status 为无参工具，不要传 token 或 key）\n\n`;
  }

  async function compressPrivateSessionSummaryV2(key, st, effCg) {
    if (!st || !effCg?.isPrivateOverride || effCg.compressMode === 'zero_token') return '';
    if (!cfg.semanticAux?.enabled || typeof semanticAux?.chatJson !== 'function') return '';
    const unreadSeqs = new Set((Array.isArray(st.unread) ? st.unread : []).map((u) => u?.seq).filter(Boolean));
    const readHistory = (Array.isArray(st.recentMessages) ? st.recentMessages : []).filter((m) => m && !unreadSeqs.has(m.seq)).slice(-36);
    if (readHistory.length < 4) return '';
    const dialogLines = readHistory.map((m) => {
      const who = m.isSelf ? '猫猫' : (m.isOwner ? '管理员' : sanitizeUntrustedText(m.sender || '对方'));
      const txt = truncateText(sanitizeUntrustedText(String(m.plain || m.text || '')), 180);
      return txt ? `${who}: ${txt}` : '';
    }).filter(Boolean);
    if (dialogLines.length < 4) return '';
    try {
      const promptSpec = buildSubjectivePreWashPrompt(key, dialogLines, { isOwnerPrivate: true });
      const res = await semanticAux.chatJson({
        systemPrompt: promptSpec.systemPrompt,
        userPrompt: promptSpec.userPrompt,
        timeoutMs: 4000,
        usageModule: 'context_compress',
      });
      const packed = serializeHandoffPayload(res);
      return packed ? truncateText(packed, 680) : '';
    } catch {
      return '';
    }
  }

  function buildCarryoverDigestV2(st, maxMessages = 14, snapshotRecent = [], opts = {}) {
    const sections = [];
    const compressed = String(st?.carryoverSummary || '').trim();
    if (compressed) {
      const isPriv = Boolean(opts?.isOwnerPrivate);
      const topAnchors = Array.isArray(opts?.topAnchorTitles) ? opts.topAnchorTitles : [];
      const card = formatSubjectiveHandoffCard(compressed, { topAnchorTitles: topAnchors, rotatedReason: opts?.rotatedReason || '', isOwnerPrivate: isPriv, maxChars: 760 });
      sections.push(`【上一段长会话自动压缩摘要（供无损衔接长对话）】\n${card || truncateText(compressed, 700)}`);
    }
    const count = Math.min(40, Math.max(0, Number(maxMessages) || 0));
    if (count > 0 && st && Array.isArray(st.recentMessages) && st.recentMessages.length) {
      const unreadSeqs = new Set((Array.isArray(st.unread) ? st.unread : []).map((u) => u?.seq).filter(Boolean));
      const readHistory = st.recentMessages.filter((m) => m && !unreadSeqs.has(m.seq));
      const slice = readHistory.slice(-count);
      const included = new Map((snapshotRecent || []).filter(m => Number.isSafeInteger(m?.seq)).map(m => [m.seq, m]));
      const lines = [];
      for (const m of slice) {
        const who = m.isSelf ? '【你】' : `${m.isOwner ? '[管理员]' : ''}${sanitizeUntrustedText(m.sender || '群友')}`;
        const body = truncateText(sanitizeUntrustedText(String(m.plain || m.text || '')), 140);
        const shown = included.get(m.seq);
        if (shown && String(shown.messageId ?? '') === String(m.messageId ?? '')
          && Boolean(shown.isSelf) === Boolean(m.isSelf) && Boolean(shown.isOwner) === Boolean(m.isOwner)
          && shown.sender === sanitizeUntrustedText(m.sender || '群友')
          && (shown.plain || shown.text || '') === sanitizeUntrustedText(String(m.plain || m.text || ''))) continue;
        if (body) lines.push(`- ${who}：${body}`);
      }
      if (lines.length) {
        sections.push(`【前情对话接力（上一段超长上下文已自动归档瘦身，以下是最近 ${lines.length} 条已读对话供承接语境）】\n${truncateText(lines.join('\n'), 2200)}`);
      }
    }
    return sections.length ? `${sections.join('\n\n')}\n\n` : '';
  }

  function hashDietTextSig(str) {
    const s = String(str || '');
    if (!s) return '';
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${s.length}:${(h >>> 0).toString(36)}`;
  }

  function buildWakePromptV2(key, reason, {
    rotatedReason = '',
    auditSections = null,
    precomputedFacts = null,
    dietActive = false,
    compactHistory = false,
    dietCursor = null,
    dietMeta = null,
    maxPromptChars = Infinity,
    directSeq = null,
    snapshotRecent = [],
    episodeLine = '',
  } = {}) {
    const activeRole = resolveSessionRole(key);
    const isFreshRotation = Boolean(rotatedReason);
    const useDiet = Boolean(dietActive && !isFreshRotation && reason !== 'bootstrap');
    const st = getSocialV2State(key);
    if (isFreshRotation || reason === 'bootstrap') {
      selfRefShownSessions.delete(key);
      if (st && st.loreStickyState) st.loreStickyState = {};
    }
    const rolePick = roleForWake(key, { forceFull: isFreshRotation });
    if (activeRole) {
      log(`[role] 唤醒提示词：${rolePick.full ? `全量角色卡（${rolePick.text.length} 字符）` : '一行提醒'}「${activeRole}」（${key}）`);
    }
    const roleLine = activeRole
      ? (rolePick.full
        ? `【当前角色】${activeRole}\n【角色卡 —— 以下是你的设定，必须按它说话，不要复述这份卡】\n${rolePick.text || '（角色卡为空，按仿真提示词行动）'}\n【角色卡结束】\n\n`
        : `${rolePick.text}\n\n`)
      : '';
    const identityLine = selfIdentityTextV2();
    const tokenLine = isCliProcessIdentityBound()
      ? `【目标会话】${key}（会话身份令牌已由 CLI 进程环境变量安全绑定；调用二代工具时参数 key 请填 "${key}"）\n\n`
      : `【目标会话】${key}\n【会话令牌】${st.agentToken}（调用二代状态/发送工具时请在参数中带上 key="${key}" 与此令牌）\n\n`;
    const contextQuery = extractContextQueryV2(st);
    // 只为可省略的旧条目准备短版，原文仍用于既有指纹去重，完整快照不参与此预算。
    const shortHistory = compactHistory && useDiet && directSeq > 0 ? {} : null;
    const memoryText = formatMemoryV2(st, contextQuery, shortHistory);
    // Only ordinary, complete text wakes can reuse the previous topic block.
    // Include the rendered timestamps, pending questions and member traits.
    const legacySig = memoryText && dietMeta
      ? createHash('sha256').update(memoryText).digest('hex') : '';
    // 短版指纹不能充当全文已送达。已发过全文时沿用原去重，连续短问仍按原周期刷新。
    const shownMemory = shortHistory?.text ?? memoryText;
    const shownSig = shortHistory?.text != null
      ? 'short:' + createHash('sha256').update(shownMemory).digest('hex') : legacySig;
    const legacySkipped = Boolean(useDiet && Number.isSafeInteger(directSeq) && directSeq > 0
      && legacySig && (legacySig === dietCursor?.lastLegacySig || shownSig === dietCursor?.lastLegacySig)
      && (dietCursor.legacySkips || 0) < 3);
    if (dietMeta) Object.assign(dietMeta, { legacySig: legacySkipped ? dietCursor.lastLegacySig : shownSig, legacySkipped });
    const memoryLine = shownMemory && !legacySkipped ? `${shownMemory}\n\n` : '';
    const ctxCfg = cfg.socialV2?.context ?? {};
    const isOwnerMemorySession = typeof isOwnerPrivateSessionKey === 'function'
      ? Boolean(isOwnerPrivateSessionKey(key))
      : Boolean(isOwnerQqSessionKey(key));
    const rawOwnerInterop = (isOwnerMemorySession && typeof getOwnerInteropContext === 'function')
      ? getOwnerInteropContext()
      : null;
    const activeOwnerInterop = (rawOwnerInterop && rawOwnerInterop.syncEnabled !== false) ? rawOwnerInterop : null;
    let crossGroupLine = '';
    if ((isPrivateSessionKey(key) || key === 'desktop:pet') && ctxCfg.privateReadGroupMemory !== false) {
      const groupEntries = [];
      const privateEntries = [];
      for (const [gKey, gState] of socialV2.conversations.entries()) {
        if (!gState) continue;
        if (isGroupSessionKey(gKey)) {
          const gParsed = parsePlatformKey(gKey);
          if (!gParsed || !allowed('group', gParsed.id, cfg, gParsed.platform)) continue;
          groupEntries.push({ key: gKey, state: gState });
        } else if (activeOwnerInterop && gKey !== key) {
          const isOtherOwnerPriv = typeof isOwnerPrivateSessionKey === 'function'
            ? Boolean(isOwnerPrivateSessionKey(gKey))
            : Boolean(isOwnerQqSessionKey(gKey));
          if (isOtherOwnerPriv) {
            privateEntries.push({ key: gKey, state: gState, isOwner: true });
          }
        }
      }
      const crossText = buildPrivateCrossGroupMemory({
        privateKey: key,
        isOwner: isOwnerMemorySession,
        ownerQQ: activeOwnerInterop?.ownerQq || cfg.ownerQQ,
        ownerWechatId: activeOwnerInterop?.ownerWechatId || '',
        groupEntries,
        privateEntries,
        allowCrossPlatformForOwner: Boolean(activeOwnerInterop),
        contextQuery,
        sanitize: sanitizeUntrustedText,
        firstBlockOnly: !!shortHistory,
        maxGroups: Number(ctxCfg.privateReadGroupMaxGroups) || 3,
        maxMessages: Number(ctxCfg.privateReadGroupMaxMessages) || 4,
        maxChars: Number(ctxCfg.privateReadGroupMaxChars) || 900,
        maxAgeMs: Number(ctxCfg.privateReadGroupMaxAgeMs) || (48 * 3600_000),
      });
      if (crossText) crossGroupLine = `${crossText}\n\n`;
    }
    if (!isOwnerMemorySession && isPrivateSessionKey(key) && typeof resolveLinkedPeer === 'function') {
      const parsedPriv = parsePlatformKey(key);
      const linked = parsedPriv ? resolveLinkedPeer(parsedPriv.id, parsedPriv.platform) : null;
      if (linked && !linked.isOwner && linked.peerUid) {
        const rawPeerKey = `${linked.peerPlatform}:private:${linked.peerUid}`;
        const canonPeerKey = typeof canonicalV2Key === 'function' ? canonicalV2Key(rawPeerKey) : rawPeerKey;
        const peerSt = socialV2.conversations.get(canonPeerKey)
          || socialV2.conversations.get(rawPeerKey)
          || (linked.peerPlatform === 'qq' ? socialV2.conversations.get(`private:${linked.peerUid}`) : null);
        const peerMsgs = Array.isArray(peerSt?.recentMessages) ? peerSt.recentMessages.slice(-5) : [];
        if (peerMsgs.length) {
          const peerPlatLabel = linked.peerPlatform === 'wechat' ? '微信' : 'QQ';
          const lines = peerMsgs.map((m) => {
            const who = m?.isSelf ? '你' : (sanitizeUntrustedText(m?.sender || '对方'));
            const body = truncateText(sanitizeUntrustedText(String(m?.plain || m?.text || '')), 110);
            return body ? `- ${who}：${body}` : '';
          }).filter(Boolean);
          if (lines.length) {
            const peerBlock = `【同一好友在${peerPlatLabel}私聊的近期对话（已绑定同人身份，供跨平台无缝接续话题）】\n${truncateText(lines.join('\n'), 520)}\n\n`;
            crossGroupLine += peerBlock;
          }
        }
      }
    }
    const sharedMemLine = sharedMemory.buildPromptInjection({
      isOwnerSession: isOwnerMemorySession,
      isGroupSession: isGroupSessionKey(key),
      contextQuery,
    });
    if (isFreshRotation || reason === 'bootstrap') {
      sqliteMemory.clearRecentInjections?.(key);
    }
    const lastIncomingMsg = [...(Array.isArray(st.recentMessages) ? st.recentMessages : [])].reverse().find((m) => m && !m.isSelf);
    const recentHumanLines = (Array.isArray(st.recentMessages) ? st.recentMessages : [])
      .filter((m) => m && !m.isSelf)
      .slice(-4)
      .map((m) => String(m.plain || m.text || ''));
    const specBundle = (!isFreshRotation && reason !== 'bootstrap' && !precomputedFacts)
      ? consumeSpeculativeWakeBundleV2(key, st, contextQuery, activeRole, Boolean(useDiet))
      : null;
    if (specBundle && dietMeta && typeof dietMeta === 'object') {
      dietMeta.speculativePrebuildHit = true;
    }
    const isOwnerPrivForMem = checkOwnerChat(key);
    const isSceneHookWakeEarly = reason === 'sleep_bust' || reason === 'scene_hook_private' || reason === 'scene_hook_social' || reason === 'scene_hook_drift';
    const weDual = (isOwnerPrivForMem && !isSceneHookWakeEarly && worldEndManager?.buildDualTrackPromptPayload)
      ? worldEndManager.buildDualTrackPromptPayload({
          isOwnerPrivate: true,
          isGroup: false,
          activeRoleName: activeRole,
          latestText: lastIncomingMsg ? String(lastIncomingMsg.plain || lastIncomingMsg.text || '') : contextQuery,
          turnSeq: Number(st.lastUnreadSeq) || 0,
          lastSlowCoreVersion: useDiet ? (Number(dietCursor?.lastWorldEndCoreVersion) || -1) : -1,
        })
      : null;
    const memQueryWithAnchors = (weDual?.memoryAnchorKeywords?.length)
      ? `${contextQuery} ${weDual.memoryAnchorKeywords.join(' ')}`.trim()
      : contextQuery;
    const zoneAMemText = (cfg.socialV2?.memoryV2?.enabled !== false && typeof sqliteMemory?.buildFrozenZoneABlock === 'function')
      ? (sqliteMemory.buildFrozenZoneABlock(key)?.text || '')
      : '';
    const zoneAMemLine = zoneAMemText ? `${zoneAMemText}\n\n` : '';
    const dedupSharedMemLine = (() => {
      if (!sharedMemLine || !zoneAMemText) return sharedMemLine;
      const zNorm = zoneAMemText.replace(/\s+/g, '');
      const kept = sharedMemLine.split('\n').filter((ln) => !ln.startsWith('- ') || !zNorm.includes(ln.replace(/^-\s*(?:\[[^\]]*\]|\([^)]*\)|（[^）]*）|\s)+/, '').replace(/\s+/g, '')) || ln.length < 6);
      return kept.some((ln) => ln.startsWith('- ')) ? kept.join('\n') : '';
    })();
    const sqliteMemText = (cfg.socialV2?.memoryV2?.enabled !== false)
      ? (specBundle && typeof specBundle.sqliteMemText === 'string' && !weDual?.memoryAnchorKeywords?.length
        ? specBundle.sqliteMemText
        : sqliteMemory.buildPromptInjection({
          scope: key,
          query: memQueryWithAnchors,
          speakerId: lastIncomingMsg ? String(lastIncomingMsg.userId ?? lastIncomingMsg.senderId ?? '') : '',
          ownerInterop: activeOwnerInterop,
          budgetTokens: isOwnerPrivForMem ? 900 : 450,
          includeTodayTimeline: true,
          excludeL0: Boolean(zoneAMemText),
          worldEndCoreText: weDual?.slowCoreText || '',
          maxChars: Number(cfg.socialV2?.memoryV2?.injectMaxChars) || (isOwnerPrivForMem ? 1200 : 600),
          recordTrace: true,
          precomputedFacts,
          delivery: dietMeta,
          recentContext: recentHumanLines,
          suppressRecentRepeats: Boolean(useDiet && cfg.socialV2?.memoryV2?.suppressRecentRepeats !== false),
        }))
      : '';
    const sqliteMemLine = sqliteMemText ? `${sqliteMemText}\n\n` : '';
    const sqliteMemSig = hashDietTextSig(sqliteMemLine);
    const sharedMemSig = hashDietTextSig(dedupSharedMemLine);
    const sqliteSkipped = Boolean(
      useDiet
      && !isFreshRotation
      && sqliteMemSig
      && dietCursor
      && dietCursor.lastSqliteMemSig === sqliteMemSig
      && (Number(dietCursor.sqliteSkipStreak) || 0) < 3,
    );
    const sharedSkipped = Boolean(
      useDiet
      && sharedMemSig
      && dietCursor
      && dietCursor.lastSharedMemSig === sharedMemSig
      && (Number(dietCursor.sharedSkipStreak) || 0) < 3,
    );
    if (dietMeta && typeof dietMeta === 'object') {
      dietMeta.sqliteMemSig = sqliteMemSig;
      dietMeta.sharedMemSig = sharedMemSig;
      dietMeta.sqliteSkipped = sqliteSkipped;
      dietMeta.sharedSkipped = sharedSkipped;
    }
    const effSqliteMemLine = sqliteSkipped ? '' : sqliteMemLine;
    const effSharedMemLine = sharedSkipped ? '' : dedupSharedMemLine;
    const loreText = lorebookManager
      ? (specBundle && typeof specBundle.loreText === 'string'
        ? specBundle.loreText
        : lorebookManager.buildPromptInjection({
            roleName: activeRole,
            sessionState: st,
            query: contextQuery,
            recentTexts: recentHumanLines,
            charName: activeRole || '我',
            userLabel: checkOwnerChat(key) ? '主人' : (lastIncomingMsg?.sender || '对方'),
            maxChars: 460,
          }))
      : '';
    const rawLoreLine = loreText ? `${loreText}\n\n` : '';
    const affectionGuideLine = (
      !checkOwnerChat(key)
      && cfg.socialV2?.memoryV2?.enabled !== false
      && cfg.socialV2?.affection?.enabled !== false
      && cfg.socialV2?.affection?.llmEvalEnabled !== false
    )
      ? '【三维六级好感度(-20~100)】关系分 不喜/正常/熟悉/亲近/亲密/思慕 六级（并含信任度与亲密度），请按画像中当前关系姿态展现对应亲疏态度；若本轮对方明显暖心投缘(+1~+5)、护短守信/靠谱交心（可同时传 affectionTrustDelta +0.5~+3）、熟人善意玩梗斗嘴(0~-1且设 affectionFriendlyBanter=true)或无礼冒犯/失信(-2~-8)，可在 qq_send_message 顺带传 affectionDelta、affectionReason，且群聊务必传 affectionTarget="对方昵称或QQ号" 锁定目标防止加错人（不回文字直接潜水扣分可调 qq_adjust_affection 并传 target；普通平淡日常无需传）。\n\n'
      : '';
    const promptHints = resolveSessionPromptHintsV2(key);
    const participationText = promptHints.participationHintEnabled ? formatParticipationV2(st, key) : '';
    const participationLine = participationText ? `${participationText}\n\n` : '';
    const antiAiLine = '【反AI味】你不是客服：不用有求必应，可以装傻、已读乱回、拒绝推荐；少用“一绝/真管用/保证/绝对”这类词。\n\n';
    const sendStyleHint = String(cfg.socialV2?.send?.recommendedHint ?? '').trim();
    const sendStyleLine = sendStyleHint ? `【发言与标点规则（必须严格遵守）】${sendStyleHint}\n\n` : '';
    const chineseThinkingLine = cfg.socialV2?.wake?.chineseThinkingEnabled !== false
      ? '【思考语言】你的内部思考过程（thinking / reasoning）请始终使用简洁的简体中文，不要用英文长段推理。\n\n'
      : '';
    const stickerCfg = cfg.socialV2?.sticker ?? {};
    const stickerGate = stickerCfg.enabled !== false
      ? evaluateStickerTurnGate(st, stickerCfg.sendProbability, { forceNew: true })
      : { allowed: false, probability: 0 };
    const liveStickers = typeof getStickerEntries === 'function' ? getStickerEntries() : [];
    const stickerLine = stickerCfg.enabled === false
      ? ''
      : (!stickerGate.allowed
        ? (useDiet
          ? '【表情包】本轮纯文字，勿传 sticker。\n\n'
          : `【表情包频控】本轮已按控制台表情包概率设置（${Math.round(stickerGate.probability * 100)}%）设为纯文字回合，请勿调用 qq_send_sticker 或在 qq_send_message 中传 stickerId。\n\n`)
        : (stickerCfg.includeInPrompt !== false
          ? (() => {
              const ctxText = (specBundle && typeof specBundle.stickerCtxText === 'string')
                ? specBundle.stickerCtxText
                : buildStickerContext(getVisibleStickerEntries(liveStickers, key), stickerCfg.promptMaxStickers ?? 8, key, { contextQuery, includeBuiltin: stickerCfg.includeBuiltinStickers !== false, disabledPacks: stickerCfg.disabledPacks ?? [] });
              if (useDiet) return ctxText ? `${ctxText}\n\n` : '';
              return `${buildStickerStrategyHint(stickerGate.probability)}\n${ctxText}\n\n`;
            })()
          : ''));
    const kaomojiGate = evaluateKaomojiTurnGate(st, cfg.socialV2?.kaomoji, { forceNew: true });
    const kaomojiLine = useDiet
      ? (!kaomojiGate.enabled
        ? ''
        : (kaomojiGate.allowed ? '【颜文字】本轮最多点缀 1 个 {{k:情绪词}}。\n\n' : '【颜文字】本轮纯文字。\n\n'))
      : `${buildKaomojiPromptLine(kaomojiGate)}\n\n`;
    const selfNameCandidates = [
      activeRole,
      ...(typeof getSelfNickCandidates === 'function' ? (getSelfNickCandidates(key) || []) : []),
    ].map((s) => String(s || '').trim()).filter((s) => s.length >= 2);
    const intentSniff = typeof sniffWakePromptIntents === 'function'
      ? sniffWakePromptIntents({
          unreadMessages: st.unread,
          recentMessages: st.recentMessages,
          wakeReason: reason,
          contextQuery,
          selfNames: selfNameCandidates,
          lazyEnabled: cfg.socialV2?.fastPath?.lazyToolGuides !== false,
        })
      : { needsBili: true, needsImageGen: true, needsMusic: true, needsReminder: true, needsVoice: true, compactLazyHint: '' };
    const customPatchesWake = loadCustomPatchesConfig();
    const isOwnerVoiceChat = checkOwnerChat(key);
    const ownerOnlyImageGenBlocked = !isOwnerVoiceChat && customPatchesWake?.ownerImageGuard?.ownerOnlyImageGen !== false;
    const naiPatchEnabled = customPatchesWake?.nai?.enabled !== false;
    // 默认仅走 NAI / 香蕉原生通道，Codex 仅作为无原生工具时的兜底
    const hasCodexOrApi = intentSniff.needsImageGen && !ownerOnlyImageGenBlocked && v2ToolEnabled('codexGenerateImage')
      && !v2ToolEnabled('sendGeneratedImage') && Boolean(resolveCodexBinary());
    const proactiveImageHint = '';
    const latestUnreadText = (Array.isArray(st.unread) ? st.unread : [])
      .filter((m) => m && !m.isSelf)
      .map((m) => String(m.text || m.plain || ''))
      .join('\n');
    const explicitBananaRequest = /香蕉|banana/i.test(`${latestUnreadText}\n${String(contextQuery || '')}`);
    const ownerDefaultNai = isOwnerVoiceChat && naiPatchEnabled;
    const shouldInjectBananaAssets = !ownerDefaultNai || explicitBananaRequest;
    const ownerDualChannelGuide = isOwnerVoiceChat && (naiPatchEnabled || v2ToolEnabled('sendGeneratedImage'))
      ? (naiPatchEnabled
        ? `【拍照与生图双通道铁律（仅主人私聊）】\n- **默认一律走 NAI 通道**：只要主人没有明确指定走「香蕉 / Banana」，一切拍照、自拍、看看你、发张照、穿搭、换装、改图、二创、重绘，以及主人说「想看… / 想看看… / 给我看… / 让我看看…」某种画面、穿着、动作或样子时（排除看电影、视频、小说、网页、代码日志等非出图场景），**一律视为直接要图，不用反问或只口头接话，直接调用** \`qq_nai_generate_image(key, token, outfit, expression, pose, scene, size?)\`（仅传英文标签，自动读取固定画风与外貌并一步发送到 QQ，无需再调 \`qq_send_generated_image\`，严禁擅自切回香蕉）。\n- **仅明确点名香蕉时走香蕉通道**：仅当主人明确指定「香蕉 / Banana」时，才走香蕉生图：优先调用同步 \`generate_image\`（命中下方「⭐本人」参考图时**必须**将路径传入 \`ImagePaths: [...]\`）或异步 \`invoke_subagent(TypeName="image-generator")\`（Prompt 中写明锁脸参考图路径与当前场景，拿到成图路径后**必须立即调用** \`qq_send_generated_image(key, imagePath, token, replyToMessageId?)\` 实际发出，绝不能只口头回复而不发图）。\n- **严禁误调 \`qq_send_self_image\` 拍照**：\`qq_send_self_image\` 只会原样发送一张固定静态头像且不接受 \`prompt\`/\`scene\` 参数；任何拍照、自拍、场景照请求严禁调用它！${proactiveImageHint}\n\n`
        : `【拍照与生图双通道铁律（仅主人私聊）】\n- **NAI 通道当前已关闭，回退香蕉通道**：NAI 通道已在控制台关闭（若主人点名 NAI 请如实告知）；其他生图/自拍请求请走香蕉生图：优先调用同步 \`generate_image\`（命中下方「⭐本人」参考图时**必须**将路径传入 \`ImagePaths: [...]\`）或异步 \`invoke_subagent(TypeName="image-generator")\`（拿到成图路径后**必须立即调用** \`qq_send_generated_image(key, imagePath, token, replyToMessageId?)\` 实际发出）。\n- **严禁误调 \`qq_send_self_image\` 拍照**：\`qq_send_self_image\` 只会原样发送一张固定静态头像且不接受 \`prompt\`/\`scene\` 参数；任何拍照、自拍、场景照请求严禁调用它！${proactiveImageHint}\n\n`)
      : '';
    const imageGenLine = !intentSniff.needsImageGen
      ? ''
      : (ownerOnlyImageGenBlocked
        ? '【生图权限边界】当前已开启仅主人私聊生图，群聊/非主人会话严禁调用 `generate_image`、`image-generator`、`qq_codex_generate_image`、`qq_nai_generate_image` 或 `qq_send_generated_image`；有人求画图或拍照时直接按人设冷淡婉拒即可。\n\n'
        : (ownerDualChannelGuide || (v2ToolEnabled('sendGeneratedImage')
          ? `【AI 画图与改图】当有人让你画图、发自拍或参考图片二创时：若使用同步 \`generate_image\` 工具请直接生成，若使用 \`invoke_subagent(TypeName="image-generator")\` 异步生图，收到生图路径后必须立即调用 \`qq_send_generated_image(key, imagePath, token, replyToMessageId?)\` 把图实际发到 QQ，绝对不能只口头回复“画好了”而不发图！\n\n`
          : (hasCodexOrApi
            ? `【AI 画图与改图】需要画图或参考群内某张图改图/二创时，直接调用 qq_codex_generate_image(key, prompt, token, referenceMessageIds?, shape?, replyToMessageId?) 即可一步生成并发出。\n\n`
            : ''))));
    const refImageLine = '';
    const canStealSticker = cfg.socialV2?.sticker?.enabled !== false && v2ToolEnabled('collectSticker');
    const unreadImgIds = canStealSticker
      ? [...new Set(
          (Array.isArray(st.unread) ? st.unread : [])
            .filter((m) => m && !m.isSelf && m.messageId && (
              (Array.isArray(m.media) && m.media.some((x) => x?.kind === 'image'))
              || /\[(?:图片|动画表情|表情)\]/.test(String(m.text || m.plain || ''))
            ))
            .map((m) => String(m.messageId)),
        )].slice(-2)
      : [];
    const collectStickerHintLine = unreadImgIds.length > 0
      ? `【偷图小提醒】本轮群友发了图片/表情（messageId=${unreadImgIds.join(', ')}）：用 qq_get_message_images 看完后，如果觉得搞笑、魔性或有梗，非常鼓励顺手调一次 qq_collect_sticker(key, messageId, token, remark, tags) 偷进本群表情库，以后聊天直接拿群友的图用 qq_send_sticker 反杀/玩梗会超像活人（挑真正好玩的偷，普通截图/二维码/广告不偷，单轮最多偷 1 张）。\n\n`
      : '';
    const isChatVoiceTurn = !isTimerWakeReason(reason)
      && !/^(?:proactiveCheck|replyCheck|timeout|ncm|fact_check|pet_|sleep_bust|scene_hook_|ownerEventAlarm|ownerMorningAlarm)/i.test(String(reason || ''))
      && Array.isArray(st.unread) && st.unread.some((m) => m && !m.isSelf);
    const bvWake = customPatchesWake?.breezeVoice || {};
    let mustVoiceThisTurn = false;
    if (isChatVoiceTurn && bvWake.enabled !== false && Number(bvWake.everyNTurns) > 0 && cfg.socialV2?.voice?.tts?.enabled === true && v2ToolEnabled('sendVoice')) {
      st._breezeVoiceTurnCount = (Number(st._breezeVoiceTurnCount) || 0) + 1;
      if (st._breezeVoiceTurnCount >= Number(bvWake.everyNTurns)) {
        mustVoiceThisTurn = true;
        st._breezeVoiceTurnCount = 0;
      }
    }
    const bananaStatus = (intentSniff.needsImageGen && shouldInjectBananaAssets && customPatchesWake?.ownerImageGuard?.bananaLockFace !== false && isOwnerVoiceChat)
      ? readBananaPromptStatus()
      : { exists: false, content: '' };
    const bananaLine = bananaStatus.exists && bananaStatus.content
      ? `【香蕉锁脸提示】如需走香蕉通道生成本人照片/自拍时请严格遵循锁脸设定：\n${bananaStatus.content.slice(0, 2400)}\n\n`
      : '';
    const ttsEngineNow = String(cfg.socialV2?.voice?.tts?.engine || '').trim();
    const isGlobalJaVoiceMode = bvWake.enabled !== false && bvWake.forceJapanese !== false;
    const isBreezeTagEngine = isGlobalJaVoiceMode && ttsEngineNow === 'breeze';
    const speakEmotionHint = isBreezeTagEngine
      ? 'emotion 用简短具体的日语描述整体语气、语速与距离感（禁只写 gentle/calm 或千篇一律套话；严禁在 emotion 里写 いたずらっぽく / 悪戯っぽく / ニヤニヤ / けたけた / からかうように笑う / 甲高い笑い 等夸张戏谑笑词）；若想在语音里自然加入笑声、叹气或细微呼吸动作，请直接把 Breeze 官方日语标签写在日语正文对应位置（每句最多 1 处，按情绪自然选用，常用：[含み笑い]轻笑、[くすくす笑い]窃笑、[笑い]笑、[ため息]叹气、[ささやき]耳语、[あくび]哈欠、[どもる]结巴、[間]停顿、[息をのむ]吸气、[息を吐く]呼气、[鼻歌]哼歌、[咳払い]清嗓、[鼻を鳴らす]轻哼、[鼻をすする]抽鼻子、[すすり泣く]啜泣、[舌打ち]轻啧）；日语正文少用省略号「……」'
      : (isGlobalJaVoiceMode
        ? 'emotion 用2~4字中文写当下语气；日语语音正文按日文轻小说/漫画台本写法精准演绎（不受中文无标点限制，但 zh 仍无标点；严禁写 [笑い] 等方括号标签或圆括号动作）：①按情绪自然带真实日语口语起手词定调（轻笑ふふっ、甜笑えへへ、俏皮ふふん、撒娇もー/んー/やだー、娇嗔もうっ/べつにっ、惊喜慌乱えっ/あっ-、安抚ううん/よしよし/ふぅ…、亲昵んっ…）；②多用促音「っ」做急收娇嗔与轻笑、用长音「ー」和波浪号「〜」做慵懒撒娇拖腔；③整句最多 0~1 个「、」防频繁换气，害羞轻语用 2~3 处「…」（勿孤立单放 1 处「…」），急转用半角「-」，勿连写「！？」'
        : 'emotion 禁只写 gentle/calm 单词，按当下场景与人设写出具体的发声状态、情绪与语速起伏；正文少用省略号「……」');
    const ttsLine = (mustVoiceThisTurn || (intentSniff.needsVoice && cfg.socialV2?.voice?.tts?.enabled === true && v2ToolEnabled('sendVoice')))
      ? (mustVoiceThisTurn
        ? (isGlobalJaVoiceMode
          ? `【本轮必发语音条 · 单轮极速直出】本轮已触发每 N 轮必语音节奏：请直接输出单轮标签 \`<cat-speak seq="最新seq" emotion="简短语气" zh="无标点中文翻译">自然日语假名口语</cat-speak>\` 即可一步发出日语语音+中译字幕并标已读（无需调 qq_speak 工具，彻底省去二次思考；正文必须写连贯自然的日语口语、切勿填中文；${speakEmotionHint}）。\n\n`
          : `【本轮必发语音条 · 单轮极速直出】本轮已触发每 N 轮必语音节奏：请直接输出单轮标签 \`<cat-speak seq="最新seq" emotion="具体真人语气演绎">口语短句</cat-speak>\` 即可一步发出语音条并标已读（无需调 qq_speak 工具；每次 10~45 字连贯口语，勿写括号动作与表情符号；${speakEmotionHint}）。\n\n`)
        : (isGlobalJaVoiceMode
          ? `【语音条回复 · 单轮极速直出】想发语音条时请直接输出 \`<cat-speak seq="最新seq" emotion="简短语气" zh="无标点中文翻译">自然日语假名口语</cat-speak>\` 一步发出日语语音+中译字幕并收尾（无需调 qq_speak 工具；适合撒娇、晚安、玩梗或对方要求发语音时偶尔使用；正文必须写连贯自然的日语口语、切勿填中文，每次 10~45 字，勿写圆括号动作与表情符号；${speakEmotionHint}）。\n\n`
          : `【语音条回复 · 单轮极速直出】想发语音条时请直接输出 \`<cat-speak seq="最新seq" emotion="具体真人语气演绎">口语短句</cat-speak>\` 一步合成发出并收尾（无需调 qq_speak 工具；每次 10~45 字连贯口语，勿写括号动作与表情符号；${speakEmotionHint}）。\n\n`))
      : '';
    const reminderLine = (intentSniff.needsReminder && v2ToolEnabled('reminders'))
      ? '【持久化闹钟/定时提醒】当对方让你「每天/工作日/某天几点叫起床或提醒某事」时，调用 `qq_reminder_add(key, token, scheduleType="daily|weekdays|once", time="HH:MM", message)`（配套 `qq_reminder_list` / `qq_reminder_remove`），写入跨会话持久化闹钟（重启、换窗均不丢失）。\n\n'
      : '';
    const musicLine = (intentSniff.needsMusic && v2ToolEnabled('music'))
      ? '【听歌与点歌】当消息里出现网易云音乐 / QQ 音乐链接、短链或 `[音乐分享 | ...]` 卡片时，先调 `music_listen(target, audioUrl?, token)` 获取双语歌词、封面、热评与受控音轨 `audio.filePath`，若 `audio.available` 为 true 则紧接着调 `read_file(Path=audio.filePath)` 真用耳朵听旋律、唱腔和编曲后再聊；想主动推歌/点歌时直接调 `qq_share_music(key, token, target="歌名 歌手", comment?, throughSeq?)` 一步发出音乐卡片。\n\n'
      : '';
    st.lastWakeOwnerCtx = resolveTurnComposerOwnerContext({ st, cfg, key, isOwnerSession: checkOwnerChat(key) });
    const composerReady = Boolean(intentSniff.needsCompose && v2ToolEnabled('composeMusic') && extensionManager?.list?.()?.some((e) => e?.id === 'fluidsynth-composer' && e.enabled !== false && !e.loadFailed));
    const composerLine = composerReady ? `【AI 编曲工坊】当对方要求作曲、编曲或弹一首曲子时，直接调用受控工具 \`qq_compose_music(key="${key}", token="${st.agentToken}", score={title, tempo, timeSignature:[4,4], tracks:[{instrument:"acoustic_grand_piano", volume:95, notes:[["E4",0,1,88]]}]}, replyText="简短自然回复", throughSeq)\` 提交结构化乐谱并后台渲染发曲（切勿把大段 JSON 乐谱直接发进聊天框）。\n\n` : '';
    const biliLine = (intentSniff.needsBili && v2ToolEnabled('biliReadVideo'))
      ? (isCliProcessIdentityBound()
        ? '【看 B 站视频】当消息里出现 BV 号、av 号、`bilibili.com` / `b23.tv` / `bili2233.cn` 短链或哔哩哔哩小程序卡片时，先调用 `bili_read_video(target)` 读取标题、UP主、字幕/3×3 九宫格画面与热评看懂视频后再聊，切勿直接说打不开视频。\n\n'
        : `【看 B 站视频】当消息里出现 BV 号、av 号、\`bilibili.com\` / \`b23.tv\` / \`bili2233.cn\` 短链或哔哩哔哩小程序卡片时，先调用 \`bili_read_video(target, token="${st.agentToken}")\` 读取标题、UP主、字幕/3×3 九宫格画面与热评看懂视频后再聊，切勿直接说打不开视频。\n\n`)
      : '';
    const xPromptLine = buildXPromptHints({ contextQuery, key, token: st.agentToken, isOwnerPrivate: checkOwnerChat(key), isCliBound: isCliProcessIdentityBound() });
    const lazyToolHintLine = (bananaLine || '') + (intentSniff.compactLazyHint || '');
    const preSleepEnabled = cfg.socialV2?.wake?.preSleepWaitEnabled === true && !isPrivateSessionKey(key);
    const preSleepMs = Math.max(0, Number(cfg.socialV2?.wake?.preSleepWaitMs) || 300000);
    const proactiveLine = (promptHints.proactiveHintEnabled && !isPrivateSessionKey(key))
      ? '【积极性】群里有你能接的话题就自然接一句；群友互聊、没你插嘴余地或没话可说时直接标已读潜水。\n\n'
      : '';
    const lastMsg = [...(Array.isArray(st.recentMessages) ? st.recentMessages : [])].reverse().find((m) => m && !m.isSelf);
    const lastMsgUnfinished = Boolean(lastMsg && looksLikeUnfinished(String(lastMsg.tail || lastMsg.plain || lastMsg.text || '')));
    const replyTiming = replyTimingV2(st);
    const stickerStepDesc = stickerGate.allowed
      ? '与可选 `stickerId`，1 次调用同步完成「发文字 + 配表情 + 标已读收尾」'
      : '，1 次调用同步完成「发文字 + 标已读收尾」（本轮不附带表情包）';
    const fastTagEnabled = cfg.socialV2?.fastPath?.enabled !== false;
    const fastStickerAttrDesc = stickerGate.allowed ? ' sticker="可选表情ID"' : '';
    const turnRoPolicy = resolveTurnReadOnlyPolicy({
      isGroup: isGroupSessionKey(key),
      isOwnerSession: checkOwnerChat(key),
      fastPathEnabled: fastTagEnabled,
      preSleepWaitEnabled: preSleepEnabled,
      scopedReadOnlyMcp: cfg.socialV2?.fastPath?.scopedReadOnlyMcp ?? 'auto',
      intentSniff: { ...intentSniff, needsVoice: Boolean(intentSniff.needsVoice || mustVoiceThisTurn), needsStickerOp: Boolean(intentSniff.needsStickerOp || unreadImgIds.length > 0) },
      mustVoiceThisTurn,
    });
    const waitToolCallable = Boolean(
      v2ToolEnabled('waitMessages')
      && !turnRoPolicy.enforceTextReadOnly
      && (
        isCliProcessIdentityBound()
        || isExternalChatBackendMode(cfg.agy?.backendMode || cfg.agy?.mode)
        || cfg.socialV2?.fastPath?.clientLsSlimMcp === false
        || cfg.socialV2?.wake?.preSleepWaitEnabled === true
      ),
    );
    const allowReplyWaitNow = Boolean(waitToolCallable && replyTiming.remainingQuietMs > 2000 && (preSleepEnabled || lastMsgUnfinished));
    const replyLine = allowReplyWaitNow
      ? `【首回复节奏】对方话似乎没说完，如需等对方补完可调 qq_wait_for_messages(purpose="reply", quietMs=${replyTiming.quietMs})；若意思已清楚请直接处理。\n\n`
      : (lastMsgUnfinished
        ? '【首回复节奏】对方上一句可能未完全说完，宿主已完成唤醒前防抢话合并等待；若语意已够请直接回应，若确需对方补充可自然简短追问并一步收尾。\n\n'
        : '【首回复节奏】无需等待，请直接处理消息并一步收尾！\n\n');
    {
      const canonLeaseKey = canonicalV2Key(key) || key;
      hostLookupUsedKeys.delete(canonLeaseKey);
      if (turnRoPolicy.enforceTextReadOnly || turnRoPolicy.enforceActionGate) {
        activeTurnReadOnlyLeases.set(canonLeaseKey, { ...turnRoPolicy, expiresAt: Date.now() + 120_000 });
      } else {
        activeTurnReadOnlyLeases.delete(canonLeaseKey);
      }
    }
    const preSleepDurationLabel = preSleepMs < 60000
      ? `${Math.max(1, Math.round(preSleepMs / 1000))} 秒`
      : `${Math.round((preSleepMs / 60000) * 10) / 10} 分钟`;
    const directText = fastTagEnabled && !preSleepEnabled && Number.isSafeInteger(directSeq) && directSeq > 0;
    const waitForbidClause = allowReplyWaitNow
      ? '除上方首回复 `purpose="reply"` 短静默防抢话外，严禁在收尾阶段调用 `qq_wait_for_messages` 长等待蹲守'
      : '**严禁调用 `qq_wait_for_messages` 蹲守**';
    const preSleepLine = directText
      ? '【文字回复】普通对话直接输出一组标签，由宿主代发并标读。需要检索可用 <lookup type="memory|history|wiki|slang" query="关键词"/>。已用工具发送或标读后仅输出「。」。\n\n'
      : preSleepEnabled
      ? `【沉睡前强制等待】这是决定潜水收尾时的步骤，不是首回复的前置条件。除非对方明确说“不聊了/晚安/下了/拜拜”等结束语，否则每次设置潜水/下一次唤醒前，必须先调用 qq_wait_for_messages(timeoutMs=${preSleepMs}) 完成一次沉睡前观察；回复前 purpose="reply" 的短静默不能代替这次完整观察。若 ${preSleepDurationLabel}内没人说话，返回 preSleepWaitSatisfied=true，可以设置下一次唤醒并沉睡；若期间有人发新消息，先查看返回的 newMessages——判断不需要你参与就可以直接沉睡，若你选择参与回复，则下次想睡时需要重新等待观察窗口。\n\n`
      : (fastTagEnabled && turnRoPolicy.enforceTextReadOnly
        ? `【零写工具极速安全协议】本轮为群聊只读安全回合（已按最小权限锁定 qq_send_message 等发消息写工具）：① 发言必须**单轮直出** \`<cat-reply seq="快照readThroughSeq"${fastStickerAttrDesc} reply="可选引用messageId">短句1||短句2</cat-reply>\`（单条直接写正文，多条用 \`||\` 分隔）由宿主代发；② 决定潜水直出 \`<cat-silent seq="快照readThroughSeq"/>\`；③ 若确需翻查过往聊天/记忆/黑话，可单轮输出 \`<lookup type="memory|history|wiki|slang" query="关键词"/>\` 由宿主只读代查（严禁调用 \`qq_wait_for_messages\` 蹲守或输出行动总结）！\n\n`
        : (fastTagEnabled
          ? `【一步极速省流协议】① 无需看图/查旧账等工具时，强烈优先**零工具单轮直出** \`<cat-reply seq="快照readThroughSeq"${fastStickerAttrDesc} reply="可选引用messageId">短句1||短句2</cat-reply>\`（单条直接写正文，多条用 \`||\` 分隔）或静默潜水 \`<cat-silent seq="快照readThroughSeq"/>\`（需查旧账可输出 \`<lookup type="memory|history" query="关键词"/>\`），省去工具往返秒回！② 若已调用工具或需高级参数，也可在 \`qq_send_message\` 中传入 \`throughSeq\`${stickerStepDesc}，或调 \`qq_mark_read(throughSeq)\` 结束（${waitForbidClause}，且调过发送工具后**严禁再输出 \`<cat-reply>\` 或行动总结**）！\n\n`
          : `【一步极速省流协议】① 发言时必须在 \`qq_send_message\` 中直接传入 \`throughSeq\`（取下方快照的 \`readThroughSeq\`）${stickerStepDesc}，严禁发完后再单独调 \`qq_mark_read\`！② 决定不发言潜水时，直接调 1 次 \`qq_mark_read(throughSeq)\` 即可结束回合（${waitForbidClause}）！③ 工具收尾完成后立即停止输出，**严禁在普通文本中输出任何行动总结或状态汇报**！\n\n`));
    const lastAiMin = st.lastAiReplyAt ? Math.max(0, Math.round((Date.now() - Number(st.lastAiReplyAt)) / 60000)) : null;
    const statusBits = [`未读 ${(st.unread || []).length} 条`];
    if (lastMsg && !directText) {
      const lastAgo = describeAge(lastMsg.time, Date.now());
      statusBits.push(`最近一条来自 ${sanitizeUntrustedText(lastMsg.sender || '未知')}${lastAgo ? `（${lastAgo} 前）` : ''}：${truncateText(sanitizeUntrustedText(String(lastMsg.text || lastMsg.plain || '')), 30)}`);
    }
    if (lastMsgUnfinished) statusBits.push('对方可能没说完');
    if (lastAiMin != null) statusBits.push(`你上次发言 ${lastAiMin} 分钟前`);
    const statusLine = `【此刻状态】${statusBits.join('；')}\n\n`;
    const isLifeDetailQuery = !isGroupSessionKey(key)
      || reason === 'bootstrap'
      || reason === 'proactiveCheck'
      || Boolean(intentSniff?.needsImageGen)
      || /(?:在干嘛|干啥|忙啥|做什么|在哪|去哪|穿什么|穿搭|衣服|日程|安排|计划|几点|睡了|醒了|心情|状态|累不累|困不困|自拍|照片|昨天|明天|周末)/i.test(contextQuery);
    const useCompactLife = cfg.socialV2?.fastPath?.compactGroupLifePrompt !== false && !isLifeDetailQuery;
    const isOwnerPrivTurn = checkOwnerChat(key);
    const skipStaticProactiveScene = isOwnerPrivTurn && reason === 'proactiveCheck';
    const petL0Line = isOwnerPrivTurn ? (getPetScreen()?.buildL0PromptLine?.() || '') : '';
    const isSceneHookWake = reason === 'sleep_bust' || reason === 'scene_hook_private' || reason === 'scene_hook_social' || reason === 'scene_hook_drift';
    const notebookLine = isOwnerPrivTurn ? (autonomyV3?.buildNotebookContextLine?.() || '') : '';
    const liveWorldLine = isOwnerPrivTurn ? [autonomyV3?.buildLiveWorldBriefLine?.({ mode: isSceneHookWake ? 'hook' : 'ambient' }), autonomyV3?.buildSurfDigestContextLine?.({ limit: 3 })].filter(Boolean).join('\n') : '';
    const selfMoodLine = (reason !== 'proactiveCheck' && autonomyV3?.buildMoodPromptHint) ? ((t) => (t ? `【此刻心境】${t}\n\n` : ''))(autonomyV3.buildMoodPromptHint(isOwnerPrivTurn ? 'owner_private' : 'group')) : '';
    const worldEndLine = (weDual && (weDual.slowCoreChanged || !useDiet)) ? weDual.slowCoreText : '';
    if (weDual && dietMeta && typeof dietMeta === 'object') {
      dietMeta.worldEndCoreVersion = weDual.slowCoreVersion;
    }
    const companionLine = (petL0Line || notebookLine || liveWorldLine || worldEndLine) ? `${[petL0Line, notebookLine, liveWorldLine, worldEndLine].filter(Boolean).join('\n')}\n\n` : '';
    // 新生活日程与 6 标签文字衣柜：严格仅在主人私聊注入，群聊零注入！
    const scheduleText = (isOwnerPrivTurn && !skipStaticProactiveScene)
      ? (afterYouLife?.buildOwnerPrivatePromptInjection?.(Date.now(), { includeNaiTags: Boolean(intentSniff.needsImageGen) }) || '')
      : '';
    const scheduleLine = scheduleText ? `${scheduleText}\n\n` : '';
    const groupStyleText = isGroupSessionKey(key) ? groupStyleManager.buildPromptInjection(key) : '';
    const groupStyleLine = groupStyleText ? `${groupStyleText}\n\n` : '';
    const wc = st.wakeConfig || {};
    const wcTr = wc.triggers || {};
    const wcMode = wc.mode === 'active' ? '活跃' : '潜水';
    const wcTime = wc.infinite ? '无限' : (wc.sleepUntil && Number.isFinite(Date.parse(wc.sleepUntil)) ? `有限至 ${new Date(wc.sleepUntil).toLocaleString()}` : '未设时间');
    const wcTriggers = [];
    if (wcTr.atMention) wcTriggers.push('@');
    if (wcTr.nameMention) wcTriggers.push('名字');
    if (Array.isArray(wcTr.keywords) && wcTr.keywords.length) wcTriggers.push('关键词');
    if (wcTr.question) wcTriggers.push('提问');
    if (wcTr.poke) wcTriggers.push('拍一拍');
    if (Array.isArray(wcTr.speakerIds) && wcTr.speakerIds.length) wcTriggers.push(`指定成员(${wcTr.speakerIds.length}:${wcTr.speakerIds.join(',')})`);
    if (wcTr.anyMessage) wcTriggers.push('任意消息');
    if (Number(wcTr.probability) > 0) wcTriggers.push(`概率${wcTr.probability}`);
    const wakeLine = isPrivateSessionKey(key) ? '' : `【当前唤醒】${wcMode}，${wcTime}${wcTriggers.length ? `；触发：${wcTriggers.join('/')}` : ''}\n\n`;
    const initialPromptText = (reason === 'bootstrap' || isFreshRotation) ? formatInitialPromptV2(key) : '';
    const initialPromptLine = initialPromptText ? `${initialPromptText}\n\n` : '';
    const effCgForKey = resolveEffectiveContextGuard(cfg.agy?.contextGuard, key);
    const carryoverLine = isFreshRotation
      ? buildCarryoverDigestV2(st, effCgForKey.carryoverMessages ?? 14, snapshotRecent, {
          isOwnerPrivate: checkOwnerChat(key),
          rotatedReason,
          topAnchorTitles: typeof sqliteMemory?.queryTopAnchorTitles === 'function' ? sqliteMemory.queryTopAnchorTitles(key, { limit: 5, maxTokens: 120 }) : [],
        })
      : '';
    const skipLegacyTimeSense = checkOwnerChat(key) && (reason === 'proactiveCheck' || reason === 'ownerEventAlarm' || reason === 'ownerMorningAlarm');
    const timeSenseLine = skipLegacyTimeSense ? '' : buildTimeSenseLine(st, useDiet ? { compact: true } : undefined);
    const ownerProactiveGuideLine = checkOwnerChat(key)
      ? (useDiet ? '' : buildOwnerProactiveToolGuide(getOwnerProactiveSchedule(), autonomyV3?.getCompatOwnerStatus?.() || ensureOwnerProactiveState(st)))
      : '';
    const isReadOnlyFastTurn = Boolean(fastTagEnabled && turnRoPolicy.enforceTextReadOnly && !preSleepEnabled);
    const effectiveTokenLine = isReadOnlyFastTurn
      ? (isCliProcessIdentityBound()
        ? `【目标会话】${key}（本轮为免写工具极速直出回合，请直接单轮输出 <cat-reply> / <cat-silent/> / <lookup/>）\n\n`
        : `【目标会话】${key}（本轮已锁定发消息写工具，请单轮直出标签响应；仅调用只读辅助工具时传 token="${st.agentToken}"）\n\n`)
      : tokenLine;
    const effectiveAffectionGuideLine = (isReadOnlyFastTurn && affectionGuideLine)
      ? '【好感度姿态(-20~100)】按画像关系分展现亲疏态度；若本轮对方明显暖心投缘(+1~+5)或无礼冒犯(-2~-8)，直接在 `<cat-reply affection="+2" target="对方昵称或QQ号" reason="简短原因">` 属性中附带（平淡日常无需填）。\n\n'
      : affectionGuideLine;
    const effPreSleepLine = directText || !useDiet
      ? preSleepLine
      : (preSleepEnabled
        ? preSleepLine
        : (fastTagEnabled
          ? (turnRoPolicy.enforceTextReadOnly
            ? `【极速只读续聊】延续本会话上方协议，单轮直出 \`<cat-reply seq="快照readThroughSeq"${fastStickerAttrDesc}>...</cat-reply>\` / \`<cat-silent seq="快照readThroughSeq"/>\` / \`<lookup/>\`。\n\n`
            : `【极速续聊】延续本会话上方协议，优先单轮直出 \`<cat-reply seq="快照readThroughSeq"${fastStickerAttrDesc}>...</cat-reply>\` 或 \`<cat-silent seq="快照readThroughSeq"/>\`。\n\n`)
          : preSleepLine));
    const effLazyToolHintLine = useDiet || directText ? '' : lazyToolHintLine;
    const effReplyLine = !directText && (!useDiet || allowReplyWaitNow || lastMsgUnfinished) ? replyLine : '';
    const effWakeLine = useDiet ? '' : wakeLine;
    const effAffectionGuideLine = useDiet ? '' : effectiveAffectionGuideLine;
    const deltaSnapshotActive = Boolean(useDiet && cfg.socialV2?.fastPath?.deltaSnapshot !== false && dietCursor);
    const ambientContextBlock = companionLine + scheduleLine + groupStyleLine;
    const ambientContextSig = hashDietTextSig(ambientContextBlock);
    const crossGroupSig = hashDietTextSig(crossGroupLine);
    const loreSig = hashDietTextSig(rawLoreLine);
    const ambientSkipped = Boolean(
      deltaSnapshotActive && ambientContextSig && dietCursor.lastAmbientContextSig === ambientContextSig
      && (Number(dietCursor.ambientSkipStreak) || 0) < 3,
    );
    const crossGroupSkipped = Boolean(
      deltaSnapshotActive && crossGroupSig && dietCursor.lastCrossGroupSig === crossGroupSig
      && (Number(dietCursor.crossGroupSkipStreak) || 0) < 3,
    );
    const loreSkipped = Boolean(
      deltaSnapshotActive && loreSig && dietCursor.lastLoreSig === loreSig
      && (Number(dietCursor.loreSkipStreak) || 0) < 3,
    );
    if (dietMeta && typeof dietMeta === 'object') {
      dietMeta.ambientContextSig = ambientContextSig;
      dietMeta.crossGroupSig = crossGroupSig;
      dietMeta.loreSig = loreSig;
      dietMeta.ambientSkipped = ambientSkipped;
      dietMeta.crossGroupSkipped = crossGroupSkipped;
      dietMeta.loreSkipped = loreSkipped;
    }
    const effCompanionLine = ambientSkipped ? '' : companionLine;
    const effScheduleLine = ambientSkipped ? '' : scheduleLine;
    const effGroupStyleLine = ambientSkipped ? '' : groupStyleLine;
    const effCrossGroupLine = crossGroupSkipped ? '' : crossGroupLine;
    const loreLine = loreSkipped ? '' : rawLoreLine;
    const effRememberHintLine = (isOwnerPrivTurn && fastTagEnabled && !useDiet)
      ? '【第一人称记忆】遇到真正想长期记下的事，可在回复末尾附 `<remember title="简短标题" pin="0或1">第一人称心里话</remember>`（发前自动剥离并挂载真实原话）。\n\n'
      : '';
    // 将固定不变的静态角色设定与行为契约严格置顶、易变秒级时间与未读状态后置，最大化免 CLI 云端 Prefix Cache 命中率
    const staticPrefixBlock = roleLine + identityLine + initialPromptLine + sendStyleLine + zoneAMemLine + antiAiLine + chineseThinkingLine + proactiveLine + preSleepLine;
    const dynamicTurnBlock = effectiveTokenLine + effAffectionGuideLine + ownerProactiveGuideLine + effSharedMemLine + memoryLine + effGroupStyleLine + effCrossGroupLine + effScheduleLine + effCompanionLine + effWakeLine + imageGenLine + refImageLine + ttsLine + reminderLine + musicLine + biliLine + xPromptLine + composerLine + effLazyToolHintLine + effRememberHintLine + loreLine + effSqliteMemLine + episodeLine + stickerLine + kaomojiLine + carryoverLine + collectStickerHintLine + effReplyLine + participationLine + selfMoodLine + statusLine + timeSenseLine;
    const base = staticPrefixBlock + dynamicTurnBlock;
    const effBase = useDiet ? (roleLine + initialPromptLine + sendStyleLine + zoneAMemLine + effPreSleepLine + dynamicTurnBlock) : base;
    const triggeredSeq = wakeReasonSeq(reason);
    const triggeredMsg = triggeredSeq ? findV2MessageBySeq(st, triggeredSeq) : null;
    const triggeredAgo = triggeredMsg ? describeAge(triggeredMsg.time, Date.now()) : '';
    const triggeredLine = triggeredAgo ? `（触发这条是 ${triggeredAgo} 前发的${triggeredMsg?.sender ? `，来自「${triggeredMsg.sender}」` : ''}，不是刚刚）` : '';
    let resultPrompt = '';
    if (reason === 'bootstrap') {
      if (!preSleepEnabled) {
        resultPrompt = `${effBase}【引导唤醒】你已接入 QQ 会话 ${key}（二代混合极速模式）。\n上方已给出你的角色设定与状态，下方已附带【本次消息快照】：若无需看图/查历史，可直接单轮输出 <cat-reply seq="快照readThroughSeq">回复内容</cat-reply>（或调用 qq_send_message 带 throughSeq）一步完成回复与收尾；若无需回应，直接输出 <cat-silent seq="快照readThroughSeq"/>（或调用 qq_mark_read）结束回合。`;
      } else {
        resultPrompt = `${effBase}【引导唤醒】你已接入 QQ 会话 ${key}。\n当前是二代仿真模式：你的文本输出不会自动发送到 QQ，所有发言必须通过工具完成。\n请先调用 qq_get_prompt 查看角色、推荐值、可用工具和状态；有待回应的消息先按首回复节奏处理，最后才用 qq_set_wake_config 设置你希望如何被唤醒。`;
      }
    } else if (reason === 'timeout') {
      resultPrompt = `${effBase}【唤醒】${key}\n原因：你设置的有限潜水时间已到；在你规定的时间内没有任何一项条件被触发，只是因为时间到了所以你被唤醒。\n你可以查看消息，或继续设置新的唤醒条件。`;
    } else if (reason === 'replyCheck') {
      const checkTail = preSleepEnabled
        ? `先调用 qq_wait_for_messages(timeoutMs=${preSleepMs}) 完成沉睡前观察后再收尾。`
        : '直接调用 qq_mark_read(throughSeq) 一步收尾结束回合（严禁输出总结文字）。';
      resultPrompt = `${effBase}【回复检查】${key}\n原因：你刚刚发送过消息，现在回来检查是否有人回复。\n已有回复时直接处理；如果没人回你，不用硬补一句，${checkTail}`;
    } else if (reason === 'proactiveCheck') {
      if (checkOwnerChat(key)) {
        const v3Ctx = autonomyV3.buildProactivePromptContext(key, Date.now());
        resultPrompt = `${effBase}${v3Ctx.zoneC}`;
      } else if (isPrivateSessionKey(key)) {
        resultPrompt = `${effBase}【主动机会】${key}\n原因：你和管理员已经有一段时间没私聊了，这是一次你可以主动发消息找他搭话的机会。\n可以自然问候近况、顺口聊聊【跨端共享记忆】里他刚忙完的事、或者分享一个刚想到的趣事/吐槽，像熟悉室友发 1~2 条简短手机消息（可配一张贴切表情包）；不要端着也不要写长文，如果确实没什么好聊也可以直接 qq_mark_read 安静收尾。`;
      } else {
        resultPrompt = `${effBase}【主动机会】${key}\n原因：群里已经安静了一段时间，这是一次你可以主动冒泡的机会。\n优先主动开个话题、追问上次没聊完的事、分享一个刚想到的想法；如果一时想不到，可以用 mcp__web-search-safe__web_search 搜一下当前热点/时事/网络热梗，再结合记忆里的群友兴趣挑一个自然角度。只要内容自然，就大胆开口；如果实在没话想说，再安静收尾（qq_mark_read 或 qq_set_wake_config）。`;
      }
    } else if (reason === 'ownerEventAlarm' || reason === 'ownerMorningAlarm') {
      const slotAlarm = transientSlots?.claim?.(key, transientSlots.SLOTS.AUTONOMY_PENDING_ALARM, `wake:${reason}`);
      if (slotAlarm) transientSlots.ack(key, transientSlots.SLOTS.AUTONOMY_PENDING_ALARM, slotAlarm.leaseToken);
      const targetAlarm = slotAlarm?.payload || st._pendingV3Alarm || autonomyV3?.listAlarms?.()?.[0];
      if (st._pendingV3Alarm) st._pendingV3Alarm = null;
      if (targetAlarm && autonomyV3?.buildAlarmPromptForKey) {
        resultPrompt = `${effBase}${autonomyV3.buildAlarmPromptForKey(key, targetAlarm)}`;
      }
    } else if (reason === 'scene_hook_group') {
      const slotGh = transientSlots?.claim?.(key, transientSlots.SLOTS.SCENE_HOOK_GROUP, `wake:${reason}`);
      if (slotGh) transientSlots.ack(key, transientSlots.SLOTS.SCENE_HOOK_GROUP, slotGh.leaseToken);
      const gh = slotGh?.payload || st._pendingSceneHookGroup || null;
      st._pendingSceneHookGroup = null;
      resultPrompt = `${effBase}${buildGroupSceneHookPrompt({
        hook: gh?.hook,
        elapsedMin: gh?.elapsedMin || 1,
        actionText: gh?.actionText || '在群里发消息了',
        causeSummary: gh?.causeSummary || '',
        seq: st.lastUnreadSeq || 0,
        key,
      })}`;
    } else if (reason === 'sleep_bust' || reason === 'scene_hook_private') {
      const slotBust = transientSlots?.claim?.(key, transientSlots.SLOTS.SLEEP_BUST, `wake:${reason}`);
      if (slotBust) transientSlots.ack(key, transientSlots.SLOTS.SLEEP_BUST, slotBust.leaseToken);
      const bust = slotBust?.payload || st._pendingSleepBust || null;
      st._pendingSleepBust = null;
      resultPrompt = `${effBase}${buildPrivateSceneHookPrompt({
        hook: bust?.hook || { kind: 'sleep', scene: '准备睡觉' }, elapsedMin: bust?.elapsedMin || bust?.sleptAgoMin || 1,
        actionText: bust?.actionText || '还在外面活跃', causeSummary: bust?.causeSummary || '', observedDetail: bust?.observedDetail || '',
        screenshotPath: bust?.screenshotPath || '', screenshotMode: bust?.screenshotMode || 'optional', isWorkSpotCheck: Boolean(bust?.isWorkSpotCheck),
        seq: st.lastUnreadSeq || 0, key, groupFirstSent: Boolean(bust?.groupFirstSent),
        softenToCare: Boolean(bust?.softenToCare), distressSummary: bust?.distressSummary || '',
      })}`;
    } else if (reason === 'scene_hook_social' || reason === 'scene_hook_drift') {
      const slotName = reason === 'scene_hook_drift' ? transientSlots?.SLOTS?.SCENE_DRIFT_HOOK : transientSlots?.SLOTS?.SCENE_SOCIAL_HOOK;
      const slotSh = slotName ? transientSlots.claim(key, slotName, `wake:${reason}`) : null;
      if (slotSh) transientSlots.ack(key, slotName, slotSh.leaseToken);
      const sh = slotSh?.payload || (reason === 'scene_hook_drift' ? st._pendingSceneDriftHook : st._pendingSceneSocialHook);
      st._pendingSceneSocialHook = null; st._pendingSceneDriftHook = null;
      resultPrompt = `${effBase}${sh?.promptBody || `【唤醒】${key}\n原因：${reason}`}`;
    } else if (reason === 'poke') {
      resultPrompt = `${effBase}【唤醒】${key}\n原因：有人拍了一拍（可能拍了你，也可能拍了别人）。\n先看未读/最近消息里的 [拍一拍] 事件：如果是拍你，可以自然回应一句（想顺手拍回去可直接在标签加 poke="对方QQ号或昵称"，如 <cat-reply seq="快照readThroughSeq" poke="对方昵称">回应内容</cat-reply>，或只回拍不说话 <cat-silent seq="快照readThroughSeq" poke="对方昵称"/>，也可调 qq_send_poke(key, targetUserId, throughSeq)）；如果是拍别人，觉得有趣也可以接梗。除了回应，偶尔也可以主动戳一下正在聊的人/熟人，像真人手贱/提醒/逗一下，但别频繁。不想接就直接 <cat-silent seq="快照readThroughSeq"/> 安静收尾。`;
    } else if (reason === 'group_increase') {
      resultPrompt = `${effBase}【唤醒】${key}\n原因：有新成员加入群聊。\n查看未读消息里的 [新人入群] 事件，用符合人设的简短语气欢迎一下新人（并用 throughSeq 一步收尾）；若群里刚好冷场或不想插话，也可 qq_mark_read 收尾。`;
    } else if (reason === 'fact_check' || reason === 'fact_check_auto') {
      const pendingFc = pendingFactCheckByKey.get(key);
      const recentUnread = Array.isArray(st.unread) ? st.unread.slice(-5) : [];
      const recentFwdIds = [...new Set(recentUnread.flatMap((m) => (Array.isArray(m?.forwardIds) ? m.forwardIds : [])))];
      const recentHasMedia = recentUnread.some((m) => m?.hasMedia || (Array.isArray(m?.media) && m.media.length > 0));
      const directiveText = pendingFc?.directive || buildFactCheckDirective({
        mode: reason === 'fact_check_auto' ? 'auto' : 'manual',
        sender: '群友',
        hasForward: recentFwdIds.length > 0,
        forwardIds: recentFwdIds,
        hasMedia: recentHasMedia,
      });
      resultPrompt = `${effBase}【唤醒 · 基米求真任务】${key}\n原因：${reason}\n${directiveText}`;
    } else if (/^(?:ncmSoloOpen|ncm_solo_open)\b/i.test(reason)) {
      const slotNcm = transientSlots?.claim?.(key, transientSlots.SLOTS.NCM_PENDING_EVENT, `wake:${reason}`);
      if (slotNcm) transientSlots.ack(key, transientSlots.SLOTS.NCM_PENDING_EVENT, slotNcm.leaseToken);
      const ev = slotNcm?.payload || pendingNcmEventByKey?.get?.(key) || null;
      pendingNcmEventByKey?.delete?.(key);
      const bjFmt = (ts) => (ts ? new Date(Number(ts) + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) : '未知');
      const trackFact = ev?.track?.title ? `；本机当前曲目：《${ev.track.title}》${ev.track.artist ? ` - ${ev.track.artist}` : ''}` : '';
      resultPrompt = `${effBase}【唤醒 · 网易云客观事件】${key}\n客观事实：当前北京时间 ${bjFmt(Date.now())}；上次与主人聊天时间 ${st.lastIncomingAt ? bjFmt(st.lastIncomingAt) : '无近期记录'}；主人刚刚于北京时间 ${bjFmt(ev?.openedAt || Date.now())} 打开了本机网易云音乐客户端（当前尚未在一起听房间中${trackFact}）。\n请结合当前作息时段、上次聊天语境（例如是否刚说过晚安或正在忙碌）以及你的人设自主决定是否主动发消息（或调用 ncm_room_join 创建一起听房间邀请主人）；若判断不宜打扰，直接仅输出单个句号「。」安静结束本轮。`;
    } else if (/^(?:ncmTrackChange|ncm_track_change|ncmInviteAuto|ncm_invite_auto)\b/i.test(reason)) {
      const slotNcmTrack = transientSlots?.claim?.(key, transientSlots.SLOTS.NCM_PENDING_EVENT, `wake:${reason}`);
      if (slotNcmTrack) transientSlots.ack(key, transientSlots.SLOTS.NCM_PENDING_EVENT, slotNcmTrack.leaseToken);
      const ev = slotNcmTrack?.payload || pendingNcmEventByKey?.get?.(key) || null;
      pendingNcmEventByKey?.delete?.(key);
      const rm = ev?.room || ncmTogether.getState()?.room || {};
      const card = ev?.cachedCard || (rm.songId ? ncmTogether.getSongCard(rm.songId) : null);
      const listenMeta = rm.songId && typeof ncmTogether.getSongListenMeta === 'function'
        ? ncmTogether.getSongListenMeta(rm.songId)
        : null;
      const listenCount = Math.max(1, Number(ev?.listenCount || card?.listenCount || listenMeta?.listenCount || 1));
      const fmtSec = (s) => {
        const n = Math.max(0, Math.floor(Number(s) || 0));
        return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
      };
      const posLabel = rm.durationSec > 0 ? `${fmtSec(rm.positionSec)} / ${fmtSec(rm.durationSec)}` : fmtSec(rm.positionSec);
      const stageLabel = ev?.wakeStage === 'climax'
        ? '正播到高潮/副歌段'
        : (ev?.wakeStage === 'outro' ? '快播到尾声了' : (ev?.wakeStage === 'new_track' ? '刚切到一首新歌' : '正在播放中'));
      const lyrLines = Array.isArray(ev?.lyricsWindow?.window) ? ev.lyricsWindow.window : [];
      const lyrSnippet = lyrLines.length
        ? `\n【此刻正在唱的歌词】\n${lyrLines.map((l) => `${l.isCurrent ? '▶ ' : '  '}${l.text}`).join('\n')}`
        : '';
      const countLine = listenCount <= 1
        ? '一起听记录：这是你们第 1 次一起听这首歌。'
        : `一起听记录：你们已经一起听过这首歌 ${listenCount} 次了（熟悉的老歌）。`;
      let cacheGuide = '';
      if (card) {
        const cardParts = [
          card.style ? `曲风：${card.style}` : '',
          card.mood ? `情绪氛围：${card.mood}` : '',
          card.lyricsTheme ? `歌词意境：${card.lyricsTheme}` : '',
          card.highlight ? `高潮记忆：${card.highlight}` : '',
          card.summary ? `完整听感记忆：${card.summary}` : '',
        ].filter(Boolean).join('\n');
        cacheGuide = `【已命中听感记忆卡片（0 音频消耗，无需重听）】\n${cardParts}`;
      } else {
        cacheGuide = `【尚未收录听感卡片】请先调用 ncm_analyze_track(songId="${rm.songId || ''}") 拉取整首音频并用 read_file 原生听完，随后用 action="save_card" 写入一份详细的中文听感档案（含歌词意境 lyricsTheme、主高潮秒数 climaxSec 与 200~400 字完整听感 summary）。`;
      }
      const personaGuide = listenCount <= 1
        ? '这是你们第一次一起听这首歌：听完后如果真的有被戳到的地方，就用你平时和他私聊的口吻自然聊一两句（不要写成乐评或报幕）；如果只想静静听完不打断，存完卡片后直接输出单个句号「。」即可。'
        : `这首歌你们已经一起听过 ${listenCount} 次了：**千万不要像机器人一样重新介绍这首歌或做乐评**。顺着此刻真实的心境、当前时段、你们最近的聊天语境以及这首歌的歌词大意与情绪自由反应——可能会生出一点新感悟、被某句词勾起真实的柔软或小敏感、随口哼一句或扯到别的事，也可能什么都不想说只想安静靠着听完（直接输出单个句号「。」）。完全听从你此刻真实的感受，绝不套固定情绪模板，也不强行抒情。`;
      resultPrompt = `${effBase}【唤醒 · 网易云一起听陪听】${key}\n当前曲目：《${rm.name || '未知曲目'}》 - ${rm.artist || '未知歌手'}（进度 ${posLabel}，${stageLabel}）\n${countLine}\n${cacheGuide}${lyrSnippet}\n${personaGuide}`;
    } else if (reason === 'pet_chat' || reason === 'pet_voice') {
      const slotPet = transientSlots?.claim?.(key, transientSlots.SLOTS.PET_PENDING_INPUT, `wake:${reason}`);
      if (slotPet) transientSlots.ack(key, transientSlots.SLOTS.PET_PENDING_INPUT, slotPet.leaseToken);
      const ev = slotPet?.payload || st._pendingPetInput || null;
      st._pendingPetInput = null;
      const srcLabel = ev?.source === 'pet_mic_back' ? '鼠标后退键静默语音' : (ev?.source === 'pet_chat_bar' ? '桌宠快聊框' : '桌宠');
      const screenNote = ev?.screenFramePath
        ? (ev.blackFrame
          ? `\n（附屏幕画面：${ev.screenFramePath}，系统检测到全屏纯黑，可能是独占全屏或反作弊拦截；若主人问屏幕请坦诚说明看不到，并建议改无边框全屏）`
          : (ev.isCollage
            ? `\n（附多帧过程拼图：${ev.screenFramePath}，上方小格为几秒前画面、下方最大格「此刻最新」为最新画面，可用 read_file 结合变化查看）`
            : `\n（附当前屏幕画面：${ev.screenFramePath}，可用 read_file 查看）`))
        : '';
      const bodyLine = reason === 'pet_voice'
        ? (ev?.transcript ? `主人语音（${srcLabel}，${Math.round((ev.durationMs || 0) / 1000)}s）：${ev.transcript}` : `主人桌面语音（${srcLabel}，${Math.round((ev?.durationMs || 0) / 1000)}s），文件：${ev?.audioPath || '未知'}。请先用 read_file 听清语气与内容。`) + screenNote
        : `主人桌面消息（${srcLabel}）：${ev?.text || ''}${screenNote}`;
      resultPrompt = `${effBase}【唤醒 · 桌面桌宠（同一主人会话）】${key}\n${bodyLine}\n【通道契约】仍在同一个主人私聊会话（上下文与记忆互通），但已路由为仅桌宠输出（pet_only），QQ 保持静默。\n请优先用 qq_speak(key, text, emotion, zhText) 直接开口说话，或单轮直出 <cat-reply seq="快照readThroughSeq">[emo:情绪] 回复</cat-reply>（标签仅驱动表情并会自动剥离）。`;
    } else if (reason === 'pet_tactile') {
      const slotTactile = transientSlots?.claim?.(key, transientSlots.SLOTS.PET_PENDING_TACTILE, `wake:${reason}`);
      if (slotTactile) transientSlots.ack(key, transientSlots.SLOTS.PET_PENDING_TACTILE, slotTactile.leaseToken);
      const ev = slotTactile?.payload || st._pendingPetTactile || null;
      st._pendingPetTactile = null;
      resultPrompt = `${effBase}【唤醒 · 桌面触碰（同一主人会话）】${key}\n${ev?.promptBody || '主人刚刚轻触了桌宠。'}\n【通道契约】仍在同一个主人私聊会话（上下文与记忆互通），已路由为仅桌宠输出（pet_only），QQ 保持静默。请优先用 qq_speak(key, text, emotion, zhText) 配合语气与呼吸感开口回应，或直出 <cat-reply seq="快照readThroughSeq">[emo:情绪] 回复</cat-reply>。`;
    } else if (reason === 'pet_screen_watch') {
      const slotScreen = transientSlots?.claim?.(key, transientSlots.SLOTS.PET_PENDING_SCREEN, `wake:${reason}`);
      if (slotScreen) transientSlots.ack(key, transientSlots.SLOTS.PET_PENDING_SCREEN, slotScreen.leaseToken);
      const ev = slotScreen?.payload || st._pendingPetScreen || null;
      st._pendingPetScreen = null;
      resultPrompt = `${effBase}【唤醒 · 桌面看屏陪玩（同一主人会话）】${key}\n${ev?.promptBody || '主人屏幕出现了新画面。'}\n【通道契约】仍在同一个主人私聊会话（上下文与记忆互通），已路由为仅桌宠输出（pet_only），QQ 保持静默。请优先用 qq_speak(key, text, emotion, zhText) 简短吐槽/夸奖一句，或直出 <cat-reply seq="快照readThroughSeq">[emo:情绪] 回复</cat-reply>。`;
    } else if (directText) {
      resultPrompt = `${effBase}【${useDiet ? '续聊唤醒' : '唤醒'}】${key}（${reason}）${triggeredLine}\n按角色决定是否参与。发言用 <cat-reply seq="${directSeq}">回复</cat-reply>（多条用 ||，仅回复旧消息加 reply="messageId"${stickerGate.allowed ? '，配表情可加 sticker="表情ID"' : ''}），不回应则用 <cat-silent seq="${directSeq}"/>。需要实际操作时按授权调用工具。`;
    } else if (useDiet && !preSleepEnabled && fastTagEnabled) {
      resultPrompt = `${effBase}【续聊唤醒】${key}（${reason}）${triggeredLine}\n处理下方增量消息并单轮直出 <cat-reply seq="快照readThroughSeq">回复</cat-reply>（多气泡 ||）或 <cat-silent seq="快照readThroughSeq"/>；仅指向非最新消息时传 reply。`;
    } else {
      const finishGuide = preSleepEnabled
        ? '决定潜水前必须按上面的【沉睡前强制等待】先等够观察窗口。'
        : (fastTagEnabled
          ? '无需调用看图/查询工具时，请直接单轮输出 <cat-reply seq="快照readThroughSeq">你的回复</cat-reply>（多气泡用 || 分隔）或 <cat-silent seq="快照readThroughSeq"/> 零工具往返秒回；若已调 qq_send_message / qq_mark_read 收尾，则仅输出单个句号「。」结束本轮（勿重复发或写总结）。'
          : '发言请优先用 qq_send_message 带上 throughSeq 一步完成收尾；不发言直接调 qq_mark_read(throughSeq) 结束回合，结束后请仅输出单个句号「。」结束本轮（不要输出任何总结文字）。');
      resultPrompt = `${effBase}【唤醒】${key}\n原因：${reason}${triggeredLine}\n【行动前】先看下方【本次消息快照】：有没有人直接找你？你有没有真正想说的？\n【引用：只在必要时用】只有指向非最新消息时才传 replyToMessageId，其他情况不要引用。\n${finishGuide}`;
    }
    const isOrdinaryChatWake = !isTimerWakeReason(reason) && !['sleep_bust', 'scene_hook_group', 'scene_hook_private', 'scene_hook_social', 'scene_hook_drift', 'poke', 'group_increase', 'fact_check', 'fact_check_auto'].includes(reason);
    if (isOrdinaryChatWake && checkOwnerChat(key) && st._pendingSocialContextNote) {
      const scNote = st._pendingSocialContextNote; st._pendingSocialContextNote = null;
      resultPrompt = `${resultPrompt}\n【公开动态轻提示】主人刚在 ${scNote.platform === 'douyin' ? '抖音' : 'X'} 发了条动态：「${scNote.postText}」，可顺着聊天气氛自然决定是否关心一句。`;
    }
    if (isOrdinaryChatWake && checkOwnerChat(key) && st._pendingSleepBust) {
      const bust = st._pendingSleepBust;
      st._pendingSleepBust = null;
      resultPrompt = `${resultPrompt}\n【场景钩子轻提示】主人约 ${bust.elapsedMin || bust.sleptAgoMin || 1} 分钟前说过「${bust.hook?.scene || '准备睡觉'}」，现在却${bust.actionText || '又回来聊天了'}，可结合场景自然决定是否轻声调侃一句。`;
    } else if (isOrdinaryChatWake && isGroupSessionKey(key) && st._pendingSceneHookGroup) {
      const gh = st._pendingSceneHookGroup;
      st._pendingSceneHookGroup = null;
      resultPrompt = `${resultPrompt}\n【场景钩子轻提示（群聊软沙箱）】主人约 ${gh.elapsedMin || 1} 分钟前私下说过「${gh.hook?.scene || '有事要忙'}」，现在却在群里发消息了；可按人设自主决定是否冷冷点一句（严禁叫私聊称呼/提真名）或直接装作没在意。`;
    }
    if (
      isGroupSessionKey(key)
      && autonomyV3?.getConfigRecord?.()?.config?.sceneExpectation?.mode !== 'off'
      && Array.isArray(st.unread) && st.unread.some((m) => m && m.isOwner)
    ) {
      resultPrompt = `${resultPrompt}\n【私下记本子（仅你自己可见，绝不发到群里）】若你结合上下文留意到群里与他有关的在意动向（系统不预设你是否介意），可在常规回复或静默标签后另起一行附带 <cat-note mode="later">一句话客观记录</cat-note> 静默记入私聊期望本子留待之后算账；仅当你此刻压不住、想稍后在私聊找他时才用 mode="now"。若只是普通闲聊或玩梗无需记账则不要输出该标签；群聊发言仍严守软沙箱（禁私聊称呼/真名）。`;
    }
    if (isOrdinaryChatWake && checkOwnerChat(key) && ncmTogether) {
      const rm = ncmTogether.getState?.()?.room || null;
      if (rm?.active && rm.roomId) {
        const card = rm.songId ? ncmTogether.getSongCard?.(rm.songId) : null;
        const lMeta = rm.songId && typeof ncmTogether.getSongListenMeta === 'function' ? ncmTogether.getSongListenMeta(rm.songId) : null;
        const lCount = Math.max(0, Number(card?.listenCount || lMeta?.listenCount || 0));
        const songDesc = rm.name
          ? `《${rm.name}》${rm.artist ? ` - ${rm.artist}` : ''}${rm.songId ? `（Song ID: ${rm.songId}）` : ''}`
          : '等待同步曲目';
        const countHint = lCount > 0 ? `，已一起听过 ${lCount} 次` : '';
        const cardHint = card
          ? `已命中听感记忆（氛围：${card.mood || '未知'}${card.lyricsTheme ? `；意境：${card.lyricsTheme}` : ''}；摘要：${String(card.summary || '').slice(0, 140)}，0 音频消耗）`
          : (rm.songId ? `未收录听感卡片，想细听可调 ncm_analyze_track(songId="${rm.songId}") 完整收听并保存详细中文听感档案` : '');
        resultPrompt = `${resultPrompt}\n【网易云一起听实时状态】你已和主人在网易云「一起听」房间内（房间号：${rm.roomId}），当前播放：${songDesc}${countHint}。系统已自动完成进房，无需再用浏览器/网页打开邀请链接，切勿说打不开；可调用 ncm_room_status / ncm_get_lyrics 看当前进度与歌词，或用 ncm_queue_control 切歌/点歌${cardHint ? `；${cardHint}` : ''}。`;
      }
    }
    if (isOrdinaryChatWake) {
      let speakerAffection = 20;
      if (lastIncomingMsg && cfg.socialV2?.memoryV2?.enabled !== false && typeof sqliteMemory?.getMemberAffinity === 'function') {
        try {
          const parsedAffKey = parsePlatformKey(key);
          const gid = parsedAffKey?.kind === 'group' ? parsedAffKey.id : 'private';
          const uid = parsedAffKey?.kind === 'private' ? parsedAffKey.id : String(lastIncomingMsg.userId || '');
          if (uid) speakerAffection = sqliteMemory.getMemberAffinity(key.startsWith('wechat:') ? 'wechat:'+gid : gid, uid);
        } catch {}
      }
      const microTactic = evaluateTurnMicroTactic({
        latestText: lastIncomingMsg ? String(lastIncomingMsg.plain || lastIncomingMsg.text || '') : '',
        recentHumanTexts: recentHumanLines,
        isGroup: isGroupSessionKey(key),
        affectionScore: speakerAffection,
      });
      if (microTactic.line) resultPrompt += `\n${microTactic.line}`;
      const surfMemeLine = autonomyV3?.buildSurfMemePromptBlock?.({ sessionKey: key, isGroup: isGroupSessionKey(key), latestText: lastIncomingMsg ? String(lastIncomingMsg.plain || lastIncomingMsg.text || '') : contextQuery, recentHumanTexts: recentHumanLines, moodSnapshot: autonomyV3?.getMoodSnapshot?.() || null, slangEntries: typeof confirmedSlangListV2 === 'function' ? confirmedSlangListV2(key) : [] }) || '';
      if (surfMemeLine) resultPrompt += `\n${surfMemeLine}`;
      if (weDual?.turnIntuitionText) {
        resultPrompt += `\n${weDual.turnIntuitionText}`;
      }
      const recentSelfReplies = (Array.isArray(st.recentMessages) ? st.recentMessages : [])
        .filter((m) => m && m.isSelf)
        .slice(-5)
        .map((m) => String(m.plain || m.text || ''));
      const fullRoleForAnchor = rolePick.full
        ? rolePick.text
        : (typeof roleForWake === 'function' ? (roleForWake(key, { forceFull: true })?.text || '') : '');
      const tailAnchor = buildTailPersonaAnchor({
        roleName: activeRole,
        roleText: fullRoleForAnchor,
        latestQuery: contextQuery,
        recentSelfReplies,
        turnCount: Number(st.wakeConfig?.wakeCount) || 0,
      });
      if (tailAnchor) {
        resultPrompt += tailAnchor;
      }
    }
    if (promptRegistry && typeof promptRegistry.listByZone === 'function') {
      const chatClass = classifyChatPrivacy(key, {
        isOwnerPrivateSessionKey: (k) => Boolean(checkOwnerChat(k) || (typeof isOwnerPrivateSessionKey === 'function' && isOwnerPrivateSessionKey(k))),
        isGroupSessionKey,
        isPrivateSessionKey,
      });
      if (chatClass !== 'unknown') {
        const extCtx = { key, reason, chatClass, st, isOwnerPrivate: chatClass === 'owner_private', isGroup: chatClass === 'group', contextQuery };
        for (const zone of ['B', 'C']) {
          for (const c of promptRegistry.listByZone(zone)) {
            if (/^zone_[abc]\./.test(c.id)) continue;
            if (c.privacyScope === 'owner_private_only' && chatClass !== 'owner_private') continue;
            if (c.privacyScope === 'group_only' && chatClass !== 'group') continue;
            try {
              const out = c.build(extCtx);
              const txt = typeof out === 'string' ? out.trim() : String(out?.text || '').trim();
              if (txt) resultPrompt += `\n${txt}`;
            } catch (err) {
              log(`[prompt-contributor] ${c.id} 异常降级: ${err?.message ?? err}`);
            }
          }
        }
      }
    }
    if (resultPrompt.length > maxPromptChars) {
      const sliceSurrogateSafe = (str, limit) => {
        const s = String(str ?? '');
        const n = Math.max(0, Math.floor(Number(limit) || 0));
        if (n <= 0) return '';
        if (s.length <= n) return s;
        const lastCode = s.charCodeAt(n - 1);
        const safeEnd = (lastCode >= 0xD800 && lastCode <= 0xDBFF) ? n - 1 : n;
        return safeEnd > 0 ? s.slice(0, safeEnd) : '';
      };
      // 超长轮优先保留目标、协议、唤醒指令和外层预留的完整快照，绝不靠查找用户文本中的分隔符裁剪。
      const directive = resultPrompt.slice(effBase.length);
      const requiredRaw = (useDiet ? '' : identityLine + antiAiLine) + effectiveTokenLine + effPreSleepLine;
      const required = sliceSurrogateSafe(requiredRaw, maxPromptChars);
      const available = Math.max(0, maxPromptChars - required.length);
      const task = sliceSurrogateSafe(directive, available);
      let remaining = available - task.length;
      // 生图工具优先于长角色卡分配空间
      let studio = imageGenLine;
      if (studio.length > remaining) studio = '';
      remaining -= studio.length;
      const reservedEpisode = episodeLine.length <= remaining ? episodeLine : '';
      remaining -= reservedEpisode.length;
      let role = '';
      if (roleLine && remaining > 0) {
        if (roleLine.length <= remaining) {
          role = roleLine;
        } else if (remaining > 2) {
          const body = sliceSurrogateSafe(roleLine, remaining - 2).replace(/\n+$/, '');
          role = body ? `${body}\n\n` : '';
        }
      }
      remaining -= role.length;
      let optional = studio + reservedEpisode;
      // 记忆 V3 最高优先级保护：换窗接力 + 长期/当日记忆排在可选段最前，绝不被工具指南挤掉
      for (const section of [carryoverLine, effSqliteMemLine, effSharedMemLine, initialPromptLine, ttsLine, reminderLine, musicLine, biliLine, effReplyLine, loreLine, timeSenseLine]) {
        if (section && section.length <= remaining) {
          optional += section;
          remaining -= section.length;
        }
      }
      resultPrompt = role + required + optional + task;
      if (dietMeta) dietMeta.budgetTrimmed = true;
      if (auditSections) {
        auditSections.role = role;
        auditSections.systemGuide = required + optional + task;
      }
      return resultPrompt;
    }
    if (auditSections && typeof auditSections === 'object') {
      const effIdentityLine = useDiet ? '' : identityLine;
      const effAntiAiLine = useDiet ? '' : antiAiLine;
      const effChineseThinkingLine = useDiet ? '' : chineseThinkingLine;
      const effProactiveLine = useDiet ? '' : proactiveLine;
      const tailLen = Math.max(0, resultPrompt.length - effBase.length);
      const guideParts = effIdentityLine + sendStyleLine + effAntiAiLine + effChineseThinkingLine + effProactiveLine + effectiveTokenLine + effAffectionGuideLine + ownerProactiveGuideLine + initialPromptLine + effReplyLine + statusLine + effWakeLine + participationLine + effPreSleepLine + timeSenseLine + resultPrompt.slice(resultPrompt.length - tailLen);
      auditSections.role = roleLine;
      auditSections.sqliteMemory = zoneAMemLine + effSqliteMemLine + episodeLine;
      auditSections.worldEnd = effCompanionLine + effScheduleLine;
      auditSections.sharedMemory = effSharedMemLine;
      auditSections.legacyMemory = memoryLine + effCrossGroupLine + carryoverLine;
      auditSections.loreAndStyle = loreLine + effGroupStyleLine;
      auditSections.stickers = stickerLine + kaomojiLine + collectStickerHintLine;
      auditSections.toolsAndMedia = imageGenLine + refImageLine + ttsLine + reminderLine + musicLine + biliLine + composerLine + effLazyToolHintLine + effRememberHintLine;
      auditSections.systemGuide = guideParts;
    }
    return resultPrompt;
  }

  function buildWakeReminderPromptV2(key) {
    const activeRole = resolveSessionRole(key);
    const roleLine = activeRole
      ? `【当前角色】${activeRole}（继续按角色卡说话）\n\n`
      : '';
    const identityLine = selfIdentityTextV2();
    const st = getSocialV2State(key);
    const tokenLine = buildV2TargetTokenHeader(key, st.agentToken);
    const preSleepEnabled = cfg.socialV2?.wake?.preSleepWaitEnabled === true && !isPrivateSessionKey(key);
    const preSleepMs = Math.max(0, Number(cfg.socialV2?.wake?.preSleepWaitMs) || 300000);
    const waitNote = preSleepEnabled
      ? `注意：设置潜水前先用 qq_wait_for_messages(timeoutMs=${preSleepMs}) 完成沉睡前观察。`
      : '收尾工具调用成功后请仅输出单个句号「。」结束本轮，不要输出任何总结文字。';
    return `${roleLine}${identityLine}${tokenLine}【提醒】你还没有完成回合收尾。请直接调用 qq_mark_read（传入已读水位 throughSeq）或 qq_set_wake_config 完成收尾。${waitNote}`;
  }

  function wakeRateLimitV2(key, reason, st, now) {
    const maxPerMinute = Number(cfg.socialV2?.wake?.maxWakePerMinute) || 0;
    const groupMaxHour = Number(st.wakeConfig?.maxWakePerHour) || 0;
    const maxPerHour = groupMaxHour > 0 ? groupMaxHour : (Number(cfg.socialV2?.wake?.maxWakePerHour) || 0);
    const isPrivateWake = isPrivateSessionKey(key);
    const isOwnerDirectWake = isPrivateWake && Boolean(
      (typeof isOwnerPrivateSessionKey === 'function' && isOwnerPrivateSessionKey(key))
      || (typeof checkOwnerChat === 'function' && checkOwnerChat(key)),
    );
    const isDirectWake = isPrivateWake
      || isDirectedWakeReason(reason)
      || /^(?:quote|bootstrap)\b/i.test(String(reason || ''));
    const directMinuteFloor = isOwnerDirectWake ? 6 : 5;
    const effMaxPerMinute = isDirectWake
      ? (maxPerMinute > 0 ? Math.max(maxPerMinute, directMinuteFloor) : 0)
      : maxPerMinute;
    const effMaxPerHour = isDirectWake
      ? (maxPerHour > 0 ? Math.max(maxPerHour * 3, 60) : 0)
      : maxPerHour;
    const recentMinute = (st.wakeTimes || []).filter((t) => now - t < 60000).length;
    const recentHour = (st.wakeTimes || []).filter((t) => now - t < 3600000).length;
    if ((effMaxPerMinute > 0 && recentMinute >= effMaxPerMinute) || (effMaxPerHour > 0 && recentHour >= effMaxPerHour)) {
      let retryAfterMs = 0;
      if (effMaxPerMinute > 0 && recentMinute >= effMaxPerMinute) {
        const times = (st.wakeTimes || []).filter((t) => now - t < 60000).sort((a, b) => a - b);
        if (times.length) retryAfterMs = Math.max(retryAfterMs, 60000 - (now - times[0]) + 500);
      }
      if (effMaxPerHour > 0 && recentHour >= effMaxPerHour) {
        const times = (st.wakeTimes || []).filter((t) => now - t < 3600000).sort((a, b) => a - b);
        if (times.length) retryAfterMs = Math.max(retryAfterMs, 3600000 - (now - times[0]) + 500);
      }
      const waitMs = Math.min(60000, Math.max(1000, Math.round(retryAfterMs) || 5000));
      return { waitMs, isDirectWake };
    }
    return { waitMs: 0, isDirectWake };
  }

  async function sendWakePromptV2(key, reason, scheduledAt = 0, retry = null, prepTicket = null) {
    const wakeAt = Date.now();
    if (cfg.socialV2?.enabled === false) {
      rollbackFactCheckAutoCooldown(key, reason);
      return;
    }
    const curMode = typeof getCurrentMode === 'function' ? getCurrentMode() : (typeof currentMode !== 'undefined' ? currentMode : 'chat');
    if (curMode !== 'reserved2' || socialV2.paused) {
      rollbackFactCheckAutoCooldown(key, reason);
      return;
    }
    if (!isSessionAllowedInCurrentMode(key)) {
      rollbackFactCheckAutoCooldown(key, reason);
      log(`[reserved2] 跳过唤醒 ${key}（${reason}）：会话已不在当前模式允许范围内`);
      return;
    }
    if (isGroupMutedNow(key)) {
      rollbackFactCheckAutoCooldown(key, reason);
      log(`[reserved2] 跳过唤醒 ${key}（${reason}）：该群当前处于禁言退避期`);
      return;
    }
    if ((reason === 'proactiveCheck' || reason === 'ownerEventAlarm' || reason === 'ownerMorningAlarm')
      && !proactiveTargetEnabled(key)
      && !(checkOwnerChat(key) && ensureOwnerProactiveState(getSocialV2State(key))?.forceTestWake)) {
      if (checkOwnerChat(key)) {
        const stOwner = socialV2.conversations.get(key);
        const opOwner = stOwner ? ensureOwnerProactiveState(stOwner) : null;
        if (opOwner) {
          opOwner.pendingProactiveTurn = false;
          opOwner.pendingProactiveTierLabel = '';
        }
      }
      rollbackFactCheckAutoCooldown(key, reason);
      return;
    }
    const st = getSocialV2State(key);
    if (!isTimerWakeReason(reason) && String(reason ?? '').split(':')[0] !== 'poke' && !(Array.isArray(st.unread) && st.unread.length > 0)) {
      rollbackFactCheckAutoCooldown(key, reason);
      log(`[reserved2] 跳过空唤醒 ${key}（${reason}）：当前无未读消息 (unreadCount=0)`);
      return;
    }
    if (extensionManager) {
      const wakeHook = await extensionManager.runHook('onBeforeWake', {
        sessionKey: key,
        reason,
        unreadCount: Array.isArray(st.unread) ? st.unread.length : 0,
      });
      if (wakeHook?.skip) {
        rollbackFactCheckAutoCooldown(key, reason);
        log(`[extensions] 扩展钩子跳过唤醒 ${key}（${reason}）`);
        return;
      }
    }
    if (isConversationBusyV2(key, st)) {
      queueBusyWakeV2(key, st, reason, scheduledAt);
      return;
    }
    const now = Date.now();
    const { waitMs, isDirectWake } = wakeRateLimitV2(key, reason, st, now);
    if (waitMs) {
      if (!st.rateLimitRetryTimer) {
        const triggerSeq = retry?.triggerSeq ?? st.unread?.findLast(msg => msg && !msg.isSelf && msg.receivedAt <= scheduledAt)?.seq;
        st.rateLimitRetryTimer = setTimeout(() => {
          st.rateLimitRetryTimer = null;
          if (!isTimerWakeReason(reason) && !isDirectedWakeReason(reason) && !(Array.isArray(st.unread) && st.unread.length > 0)) {
            log(`[reserved2] 限频重试前发现未读已清空，跳过 ${key}（${reason}）`);
            return;
          }
          void sendWakePromptV2(key, reason, scheduledAt, {
            triggerSeq, firstWakeAt: retry?.firstWakeAt ?? wakeAt,
            count: (retry?.count ?? 0) + 1,
          }).catch((error) => log(`[reserved2] 限频重试唤醒异常 ${key}:`, error?.message ?? error));
        }, waitMs);
        st.rateLimitRetryTimer.unref?.();
      }
      log(`[reserved2] ${isDirectWake ? '直接点名唤醒触发防轰炸上限' : '常规唤醒频率超限（直接 @/引用仍可唤醒）'}，${Math.round(waitMs / 1000)}s 后重试 ${key}（${reason}）`);
      return;
    }
    if (st.rateLimitRetryTimer) {
      clearTimeout(st.rateLimitRetryTimer);
      st.rateLimitRetryTimer = null;
    }
    st.preSleepWaitSatisfiedAt = 0;
    st.preSleepWaitObservedAt = 0;
    st.preSleepWaitAccumMs = 0;
    cancelReplyCheckV2(key);
    const wakeTime = now;
    st.wakeTimes.push(wakeTime);
    if (st.wakeTimes.length > 200) st.wakeTimes = st.wakeTimes.slice(-200);
    const prevSleepUntil = st.wakeConfig.sleepUntil;
    const hadFiniteSleep = !st.wakeConfig.infinite && !!prevSleepUntil && Number.isFinite(Date.parse(prevSleepUntil));
    if (st.sleepTimer) {
      clearTimeout(st.sleepTimer);
      st.sleepTimer = null;
    }
    st.wakeConfig.sleepUntil = null;
    st.wakeConfig.lastWakeAt = now;
    st.wakeConfig.wakeCount = (st.wakeConfig.wakeCount || 0) + 1;
    st.lastWakeReason = reason;
    saveSocialV2State({ key });
    const promptText = '';
    log(`[reserved2] 唤醒 ${key}（${reason}）`);
    const rollbackWakeTime = () => {
      const idx = st.wakeTimes.lastIndexOf(wakeTime);
      if (idx >= 0) st.wakeTimes.splice(idx, 1);
      saveSocialV2State({ key });
    };
    try {
      pendingWakeKeys.add(key);
      armPendingWakeLease(key);
      getPetBridge()?.setTurnDeliveryTarget?.(key, String(reason || '').startsWith('pet_') ? 'pet_only' : 'qq_and_pet');
      if (String(reason || '').startsWith('pet_')) {
        try {
          const petRef = await getPetScreen()?.refreshPendingStateBeforeWake?.(st, reason);
          if (petRef?.cancelWake) {
            pendingWakeKeys.delete(key);
            disarmPendingWakeLease(key);
            rollbackWakeTime();
            return;
          }
        } catch {}
      }
      const result = await deliverPrompt(key, promptText, { wakeReason: reason, scheduledAt, wakeAt, retry, prepTicket });
      const restoreFiniteSleep = () => {
        if (hadFiniteSleep) {
          st.wakeConfig.sleepUntil = prevSleepUntil;
          st.wakeConfig.infinite = false;
          saveSocialV2State({ key });
          setupSleepTimerV2(key);
        }
      };
      if (result && (result.ok === false || result.skipped === true)) {
        pendingWakeKeys.delete(key);
        disarmPendingWakeLease(key);
        rollbackWakeTime();
        rollbackFactCheckAutoCooldown(key, reason);
        restoreFiniteSleep();
        log(`[reserved2] 唤醒${result.skipped ? '已跳过' : '投递被拒'} ${key}: ${result.error || 'skipped'}`);
      } else if (result && result.queued === true) {
        log(`[reserved2] 唤醒已入队 ${key}（${reason}），等待推理引擎就绪后补投`);
      } else {
        clearPendingFactCheckCooldown(key, reason);
      }
    } catch (error) {
      pendingWakeKeys.delete(key);
      disarmPendingWakeLease(key);
      rollbackWakeTime();
      rollbackFactCheckAutoCooldown(key, reason);
      if (hadFiniteSleep) {
        st.wakeConfig.sleepUntil = prevSleepUntil;
        st.wakeConfig.infinite = false;
        saveSocialV2State({ key });
        setupSleepTimerV2(key);
      }
      log(`[reserved2] 唤醒投递失败 ${key}: ${error?.message ?? error}`);
    }
  }

  function cancelReplyCheckV2(key) {
    const st = socialV2.conversations.get(key);
    if (!st || !st.replyCheckTimer) return;
    clearTimeout(st.replyCheckTimer);
    st.replyCheckTimer = null;
  }

  function scheduleReplyCheckV2(key) {
    if (cfg.socialV2?.enabled === false) return;
    if (resolveSessionWakeOverrideV2(key)?.preset === 'at_only') return;
    const curMode = typeof getCurrentMode === 'function' ? getCurrentMode() : (typeof currentMode !== 'undefined' ? currentMode : 'chat');
    if (socialV2.paused || curMode !== 'reserved2') return;
    if (cfg.socialV2?.wake?.preSleepWaitEnabled !== true || isPrivateSessionKey(key)) return;
    const rawCheckMs = Number(cfg.socialV2?.autoReplyCheckMs);
    if (Number.isFinite(rawCheckMs) && rawCheckMs <= 0) return;
    const st = getSocialV2State(key);
    if (st.pendingWakeTimer || st.sleepTimer || st.replyCheckTimer) return;
    let delay = boundedTimerDelay(Number(cfg.socialV2?.autoReplyCheckMs) || 30000, 30000, 1000);
    const recent = Array.isArray(st.recentMessages) ? st.recentMessages : [];
    const recentSelf = recent.filter((m) => m && m.isSelf && Date.now() - Number(m.time || 0) < 15000);
    const askedQuestion = recentSelf.some((m) => /[?？吗呢怎么有没有能不能]/.test(String(m.text || m.plain || '')));
    if (askedQuestion) delay = Math.round(delay * 1.5);
    if (recentSelf.length >= 3) delay = Math.round(delay * 1.3);
    delay = boundedTimerDelay(delay, 30000, 1000);
    st.replyCheckTimer = setTimeout(() => {
      st.replyCheckTimer = null;
      void sendWakePromptV2(key, 'replyCheck').catch((error) => log(`[reserved2] replyCheck 唤醒异常 ${key}:`, error?.message ?? error));
    }, delay);
    st.replyCheckTimer.unref?.();
    log(`[reserved2] 已安排回复检查唤醒 ${key}，${Math.round(delay / 1000)}s 后检查`);
  }

  function hasActiveWaitLeaseV2(key) {
    if (!(activeWaits instanceof Map) || activeWaits.size === 0) return false;
    const canon = (typeof canonicalV2Key === 'function' ? canonicalV2Key(key) : '') || key;
    const leaseMs = Number(ACTIVE_WAIT_LEASE_MS) > 0 ? Number(ACTIVE_WAIT_LEASE_MS) : 900_000;
    const now = Date.now();
    for (const cand of [canon, key]) {
      if (!cand || !activeWaits.has(cand)) continue;
      const stamp = Number(activeWaits.get(cand));
      if (Number.isFinite(stamp) && stamp > 0 && now - stamp < leaseMs) return true;
    }
    return false;
  }

  function busyReasonV2(key, st) {
    if (hasActiveWaitLeaseV2(key)) return 'activeWait';
    if (st?.pendingWakeTimer) return 'pendingWakeTimer';
    if (pendingWakeKeys.has(key)) return 'pendingWakeKey';
    const q = promptQueues.get(key);
    if (q?.running) return 'promptRunning';
    if (q && q.queue.length > 0) return 'promptQueued';
    const liveState = typeof getState === 'function' ? getState() : (typeof state !== 'undefined' ? state : { sessions: {} });
    const sid = liveState.sessions[key];
    if (sid) {
      const startedAt = Number(v2TurnStartAt.get(sid));
      if (Number.isFinite(startedAt) && startedAt > 0 && Date.now() - startedAt < TURN_BUSY_LEASE_MS) return 'turn';
    }
    return 'unknown';
  }

  function isConversationBusyV2(key, st, ignorePendingTimer = false) {
    if (hasActiveWaitLeaseV2(key)) return true;
    if (!ignorePendingTimer && st?.pendingWakeTimer) return true;
    if (pendingWakeKeys.has(key)) return true;
    const q = promptQueues.get(key);
    if (q && (q.running || q.queue.length > 0)) return true;
    const liveState = typeof getState === 'function' ? getState() : (typeof state !== 'undefined' ? state : { sessions: {} });
    const sid = liveState.sessions[key];
    if (!sid) return false;
    const startedAt = Number(v2TurnStartAt.get(sid));
    const hasTurn = Number.isFinite(startedAt) && startedAt > 0;
    const collector = collectors.has(sid);
    if (!hasTurn) return false;
    if (Date.now() - startedAt < TURN_BUSY_LEASE_MS) return true;
    if (collector && !turnLeaseNoted.has(sid)) {
      turnLeaseNoted.add(sid);
      log(`[reserved2] 回合判忙租约已过期（${sid}，起始 ${Math.round((Date.now() - startedAt) / 60000)} 分钟前），解除忙碌；collector 保留，迟到回复仍会 flush`);
    }
    return false;
  }

  const WAKE_PRIORITY = {
    bootstrap: 120,
    admin: 120,
    reminder: 110,
    private: 100,
    fact_check: 95,
    atMention: 90,
    pet_chat: 90,
    pet_voice: 90,
    pet_tactile: 88,
    pet_screen_watch: 78,
    fact_check_auto: 90,
    question: 80,
    speaker: 75,
    nameMention: 70,
    group_increase: 65,
    keyword: 60,
    scene_hook_group: 55,
    anyMessage: 50,
    scene_hook_social: 42, replyCheck: 40,
    scene_hook_private: 38,
    sleep_bust: 38,
    ncmInviteAuto: 35,
    ncm_invite_auto: 35,
    scene_hook_drift: 32, timeout: 30,
    ownerEventAlarm: 28,
    ncmSoloOpen: 27,
    ncm_solo_open: 27,
    ownerMorningAlarm: 25,
    ncmTrackChange: 22,
    ncm_track_change: 22,
    proactiveCheck: 20,
  };

  function wakePriorityV2(reason) {
    const base = String(reason ?? '').split(':')[0];
    return WAKE_PRIORITY[base] ?? 0;
  }

  const TIMER_WAKE_REASONS = new Set(['timeout', 'replyCheck', 'proactiveCheck', 'ownerEventAlarm', 'ownerMorningAlarm', 'ncmSoloOpen', 'ncm_solo_open', 'ncmTrackChange', 'ncm_track_change', 'ncmInviteAuto', 'ncm_invite_auto', 'scene_hook_group', 'scene_hook_private', 'scene_hook_social', 'scene_hook_drift', 'sleep_bust', 'bootstrap', 'admin', 'pet_chat', 'pet_voice', 'pet_tactile', 'pet_screen_watch']);
  function isDirectedWakeReason(reason) {
    return ['private', 'atMention', 'nameMention', 'poke', 'fact_check', 'fact_check_auto'].includes(String(reason ?? '').split(':')[0]);
  }

  function isTimerWakeReason(reason) {
    return TIMER_WAKE_REASONS.has(String(reason ?? '').split(':')[0]);
  }

  const SPECULATIVE_PREBUILD_TTL_MS = 1500;
  const speculativePromptBundles = new Map();
  let speculativePrebuildHits = 0;
  let speculativePrebuildBuilds = 0;

  function prebuildWakePromptBundleV2(key, reason, stInput = null) {
    if (cfg.socialV2?.fastPath?.enabled === false || cfg.socialV2?.fastPath?.speculativePromptPrebuild === false) {
      return null;
    }
    const st = stInput || getSocialV2State(key);
    if (!st || !Array.isArray(st.unread) || st.unread.length === 0) return null;
    const activeRole = resolveSessionRole(key);
    const contextQuery = extractContextQueryV2(st);
    const isOwnerMemorySession = typeof isOwnerPrivateSessionKey === 'function'
      ? Boolean(isOwnerPrivateSessionKey(key))
      : Boolean(isOwnerQqSessionKey(key));
    const rawOwnerInterop = (isOwnerMemorySession && typeof getOwnerInteropContext === 'function')
      ? getOwnerInteropContext()
      : null;
    const activeOwnerInterop = (rawOwnerInterop && rawOwnerInterop.syncEnabled !== false) ? rawOwnerInterop : null;
    const lastIncomingMsg = [...(Array.isArray(st.recentMessages) ? st.recentMessages : [])].reverse().find((m) => m && !m.isSelf);
    const recentHumanLines = (Array.isArray(st.recentMessages) ? st.recentMessages : [])
      .filter((m) => m && !m.isSelf)
      .slice(-4)
      .map((m) => String(m.plain || m.text || ''));
    const useDietGuess = Boolean(
      cfg.socialV2?.fastPath?.promptDiet !== false
      && st._promptDietCursor
      && st._promptDietCursor.convId
      && (Number(st._promptDietCursor.turnsSinceFull) || 0) < 8,
    );
    const wantAsyncEmbed = Boolean(
      cfg.semanticAux?.enabled && cfg.semanticAux?.embeddingEnabled
      && cfg.socialV2?.memoryV2?.enabled !== false && typeof sqliteMemory?.recallAsync === 'function',
    );
    const sqliteMemText = (!wantAsyncEmbed && cfg.socialV2?.memoryV2?.enabled !== false && typeof sqliteMemory?.buildPromptInjection === 'function')
      ? sqliteMemory.buildPromptInjection({
          scope: key,
          query: contextQuery,
          speakerId: lastIncomingMsg ? String(lastIncomingMsg.userId ?? lastIncomingMsg.senderId ?? '') : '',
          ownerInterop: activeOwnerInterop,
          maxChars: Number(cfg.socialV2?.memoryV2?.injectMaxChars) || 420,
          recordTrace: false,
          recentContext: recentHumanLines,
          suppressRecentRepeats: Boolean(useDietGuess && cfg.socialV2?.memoryV2?.suppressRecentRepeats !== false),
        })
      : null;
    const stickerCfg = cfg.socialV2?.sticker ?? {};
    const liveStickers = typeof getStickerEntries === 'function' ? getStickerEntries() : [];
    const stickerCtxText = (stickerCfg.enabled !== false && stickerCfg.includeInPrompt !== false)
      ? buildStickerContext(
          getVisibleStickerEntries(liveStickers, key),
          stickerCfg.promptMaxStickers ?? 8,
          key,
          { contextQuery, includeBuiltin: stickerCfg.includeBuiltinStickers !== false, disabledPacks: stickerCfg.disabledPacks ?? [] },
        )
      : '';
    const loreText = lorebookManager
      ? lorebookManager.buildPromptInjection({
          roleName: activeRole,
          sessionState: st,
          query: contextQuery,
          recentTexts: recentHumanLines,
          charName: activeRole || '我',
          userLabel: checkOwnerChat(key) ? '主人' : (lastIncomingMsg?.sender || '对方'),
          maxChars: 460,
        })
      : '';
    const bundle = {
      seq: st.lastUnreadSeq,
      unreadLen: st.unread.length,
      query: contextQuery,
      roleName: activeRole,
      useDietGuess,
      computedAt: Date.now(),
      sqliteMemText,
      stickerCtxText,
      loreText,
    };
    if (speculativePromptBundles.size >= 128) {
      const oldestKey = speculativePromptBundles.keys().next().value;
      if (oldestKey !== undefined) speculativePromptBundles.delete(oldestKey);
    }
    speculativePromptBundles.set(key, bundle);
    speculativePrebuildBuilds += 1;
    return bundle;
  }

  function consumeSpeculativeWakeBundleV2(key, st, contextQuery, activeRole, useDiet) {
    const bundle = speculativePromptBundles.get(key);
    if (!bundle) return null;
    speculativePromptBundles.delete(key);
    if ((Date.now() - bundle.computedAt) > SPECULATIVE_PREBUILD_TTL_MS) return null;
    if (bundle.seq !== st?.lastUnreadSeq || bundle.unreadLen !== (st?.unread?.length || 0)) return null;
    if (bundle.query !== contextQuery || bundle.roleName !== activeRole) return null;
    if (bundle.useDietGuess !== Boolean(useDiet)) return null;
    speculativePrebuildHits += 1;
    return bundle;
  }

  function getSpeculativePrebuildStats() {
    return {
      builds: speculativePrebuildBuilds,
      hits: speculativePrebuildHits,
      cachedKeys: speculativePromptBundles.size,
      ttlMs: SPECULATIVE_PREBUILD_TTL_MS,
    };
  }

  function maybeNotifyPrivateTypingV2(key, st) {
    if (cfg.socialV2?.send?.typingStatus === false || !/^qq:private:\d+$/.test(key)) return;
    if (cfg.socialV2?.enabled === false || socialV2.paused || getCurrentMode() !== 'reserved2'
      || (typeof isSessionAllowedInCurrentMode === 'function' && !isSessionAllowedInCurrentMode(key))) return;
    const nowMs = Date.now();
    if (!st._lastTypingStatusAt || (nowMs - st._lastTypingStatusAt) >= 4000) {
      st._lastTypingStatusAt = nowMs;
      const privUid = key.slice('qq:private:'.length);
      try {
        const targetBot = typeof getBotForKey === 'function' ? getBotForKey(key) : null;
        if (targetBot && typeof targetBot.setInputStatus === 'function') {
          void Promise.resolve(targetBot.setInputStatus(privUid, 1)).catch(() => {});
        }
      } catch {}
    }
  }

  async function prepareDuringMerge(key, st, reason, timer, ticket) {
    // 扩展有权跳过唤醒，此时等正式钩子放行后再检索。未知扩展实现也保守处理。
    if (extensionManager && (!extensionManager.hasHook || await extensionManager.hasHook('onBeforeWake'))) return;
    if (timer !== st.pendingWakeTimer || st !== getSocialV2State(key)
      || cfg.socialV2?.enabled === false || socialV2.paused || getCurrentMode() !== 'reserved2'
      || !isSessionAllowedInCurrentMode(key) || isGroupMutedNow(key) || isConversationBusyV2(key, st, true)
      || !st.unread?.length || wakeRateLimitV2(key, reason, st, Date.now()).waitMs) return;
    const last = latestIncomingV2(st);
    if (!last) return;
    if (typeof prewarmWakeInputs === 'function') prewarmWakeInputs(key, reason, st, ticket);
    try { prebuildWakePromptBundleV2(key, reason, st); } catch {}
    maybeNotifyPrivateTypingV2(key, st);
  }

  function canShortenDirectAtV2(key, st, direct) {
    const fp = cfg.socialV2?.fastPath;
    const wake = cfg.socialV2?.wake ?? {};
    if (fp?.directAtTurbo !== true || fp.enabled === false || fp.punctFastDebounce === false
      || wake.preSleepWaitEnabled === true || wake.messageMergeEnabled === false
      || wake.punctFastWaitMs !== undefined || Number(wake.directBatchWindowMs ?? 500) !== 500
      || Number(st.wakeConfig?.directBatchWindowMs ?? 500) !== 500
      || Number(wake.messageMergeWaitMs ?? DEFAULT_MESSAGE_MERGE_WAIT_MS) !== DEFAULT_MESSAGE_MERGE_WAIT_MS
      || Number(wake.messageMergeMaxWaitMs ?? DEFAULT_MESSAGE_MERGE_MAX_WAIT_MS) !== DEFAULT_MESSAGE_MERGE_MAX_WAIT_MS) return false;
    const { msg, text } = direct;
    if (!/^qq:group:\d+$/.test(key) || !msg || !msg.messageId || msg.isSelf || msg.recalled || msg.quoteTargetIsSelf
      || msg.hasMedia || msg.hasForward || msg.media?.length || msg.forwardIds?.length
      || st.unread?.length !== 1 || st.unread[0] !== msg || st.recentMessages?.at(-1) !== msg || st.lastUnreadSeq !== msg.seq
      || !(msg.receivedAt > 0 && msg.receivedAt <= Date.now()) || text.length > 120 || /[\r\n@]|^[/.。]/u.test(text)
      || !hasTerminalSentencePunctuation(text) || st.pendingWakeReason !== 'atMention'
      || st.pendingWakeReasons?.length || st.rateLimitRetryTimer) return false;
    const previous = st.recentMessages.at(-2);
    if (previous && !(msg.receivedAt - Number(previous.receivedAt || previous.time) >= 2500)) return false;
    return isIdleAgyGroup?.(key) === true && getCurrentMode() === 'reserved2'
      && !isConversationBusyV2(key, st, true) && !isGroupMutedNow(key)
      && !wakeRateLimitV2(key, 'atMention', st, Date.now()).waitMs;
  }

  function armPendingWakeTimerV2(key, st, delayMs, fallbackReason, direct = null) {
    if (st.pendingWakeTimer) {
      clearTimeout(st.pendingWakeTimer);
      st.pendingWakeTimer = null;
    }
    const cleanDelay = Math.max(0, delayMs);
    const scheduledAt = Date.now();
    st.pendingWakeDeadlineAt = scheduledAt + cleanDelay;
    const prepTicket = {};
    const fire = () => {
      st.pendingWakeTimer = null;
      st.pendingWakeFirstAt = 0;
      st.pendingWakeDeadlineAt = 0;
      st.pendingWakeImmediateDeadlineAt = 0;
      const finalReason = st.pendingWakeReason || fallbackReason;
      st.pendingWakeReason = null;
      st.pendingDirectSender = '';
      void sendWakePromptV2(key, finalReason, scheduledAt, null, prepTicket).catch((error) => log(`[reserved2] 计划唤醒异常 ${key}:`, error?.message ?? error));
    };
    // 仅提前一次本地检查。正常合并截止时间不变，续发、钩子和模式变化均可撤销加速。
    const earlyMs = direct ? Math.max(0, direct.msg.receivedAt + 120 - scheduledAt) : cleanDelay;
    if (earlyMs < cleanDelay && canShortenDirectAtV2(key, st, direct)) {
      let hooksClear = !extensionManager;
      if (extensionManager) {
        // 不等待扩展重载，也不替代 sendWakePromptV2 的正式钩子。
        void Promise.resolve().then(() => extensionManager.hasHook?.('onBeforeWake'))
          .then(active => { hooksClear = active === false; }).catch(() => {});
      }
      st.pendingWakeTimer = setTimeout(() => {
        const remaining = Math.max(0, scheduledAt + cleanDelay - Date.now());
        if (remaining && !(hooksClear && direct.intakeClear() && st === getSocialV2State(key)
          && canShortenDirectAtV2(key, st, direct))) {
          st.pendingWakeTimer = setTimeout(fire, remaining);
          st.pendingWakeTimer.unref?.();
          return;
        }
        fire();
      }, earlyMs);
    } else {
      st.pendingWakeTimer = setTimeout(fire, cleanDelay);
    }
    st.pendingWakeTimer.unref?.();
    if (/^private(?:[:@]|$)/.test(String(fallbackReason || ''))) {
      maybeNotifyPrivateTypingV2(key, st);
    }
    if (typeof prewarmWakeInputs === 'function' && cfg.socialV2?.fastPath?.enabled !== false
      && cfg.socialV2?.fastPath?.debouncePrewarm !== false
      && cleanDelay >= 45 && /^(?:private|atMention|nameMention|direct)(?:[:@]|$)/.test(fallbackReason)) {
      const timer = st.pendingWakeTimer;
      // 完句/短防抖(<=620ms)在收包 15ms 后即刻抢跑预热；未完结长合并窗口(>620ms)维持尾段启动。
      const prewarmLeadDelay = cleanDelay <= 620 ? 15 : Math.max(45, cleanDelay - 500);
      setTimeout(() => {
        if (timer === st.pendingWakeTimer) void prepareDuringMerge(key, st, fallbackReason, timer, prepTicket).catch(() => {});
      }, prewarmLeadDelay).unref?.();
    }
  }

  function latestIncomingV2(st) {
    const incoming = msg => msg && !msg.isSelf;
    return st?.unread?.findLast(incoming) ?? st?.recentMessages?.findLast(incoming);
  }

  function isCalloutV2(reason) {
    const directCalloutRe = typeof DIRECT_CALLOUT_WAKE_REASON_RE !== 'undefined'
      ? DIRECT_CALLOUT_WAKE_REASON_RE
      : /^(?:atMention|nameMention|poke|direct)\b/i;
    return directCalloutRe.test(String(reason || '').trim());
  }

  function unrelatedGroupReply(st, latest) {
    // 其他群友的普通闲聊照常进入快照，但不重置上一位群友点名后的短窗口。
    return Boolean(st.pendingDirectSender && latest?.userId != null
      && String(latest.userId) !== st.pendingDirectSender);
  }

  function triggerDebouncePrewarmV2(key) {
    if (typeof prewarmSessionForWake !== 'function') return;
    if (cfg.socialV2?.fastPath?.debouncePrewarm === false) return;
    try {
      const res = prewarmSessionForWake(key);
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {}
  }

  const userCadenceLearner = typeof createUserCadenceLearner === 'function' ? createUserCadenceLearner({ maxUsers: 512 }) : { observe: () => {}, getHint: () => ({ style: 'unknown' }) };
  let cadencePersistTick = 0;
  try { userCadenceLearner.hydrateState?.(worldEndManager?.cadence?.exportUsers?.()); } catch {}

  function resolveEffectiveMergeWaitMsV2(key, mergeCfg, { reason = '', lastMessageText = '', directBatchMs = 500, cadence = null } = {}) {
    const isPriv = typeof isPrivateSessionKey === 'function'
      ? isPrivateSessionKey(key)
      : /^(?:(?:qq|wechat):)?private:/i.test(String(key ?? ''));
    const punctFastEnabled = cfg.socialV2?.fastPath?.punctFastDebounce !== false;
    const adaptiveQuestions = cfg.socialV2?.fastPath?.enabled !== false && cfg.socialV2?.fastPath?.adaptiveQuestions !== false;
    const smartMergeEnabled = punctFastEnabled
      && cfg.socialV2?.fastPath?.enabled !== false
      && cfg.socialV2?.fastPath?.smartMergeCadence === true;
    const latestMsg = cadence ? latestIncomingV2(cadence) : null;
    if (smartMergeEnabled && latestMsg?.userId && !latestMsg.isSelf && latestMsg.receivedAt > 0) {
      userCadenceLearner.observe(latestMsg.userId, latestMsg.receivedAt);
      cadencePersistTick += 1;
      if (cadencePersistTick % 5 === 0) {
        try { worldEndManager?.cadence?.saveUsers?.(userCadenceLearner.exportState?.()); } catch {}
      }
    }
    const cadenceStyle = (smartMergeEnabled && latestMsg?.userId)
      ? userCadenceLearner.getHint(latestMsg.userId).style
      : 'unknown';
    const hasMedia = Boolean(latestMsg?.hasMedia || latestMsg?.media?.length);
    const isBurstContinuation = Boolean((cadence?.unread?.length || 0) >= 2);
    const rawPunctFast = Number(cfg.socialV2?.wake?.punctFastWaitMs);
    const defaultPunctMs = typeof DEFAULT_PUNCT_FAST_WAIT_MS === 'number' ? DEFAULT_PUNCT_FAST_WAIT_MS : 220;
    let punctFastMs = punctFastEnabled
      ? Math.min(2000, Math.max(50, Math.round(Number.isFinite(rawPunctFast) && rawPunctFast > 0 ? rawPunctFast : defaultPunctMs)))
      : 0;
    if (cadence && !Number.isFinite(rawPunctFast) && punctFastMs > 150 && adaptiveQuestions
      && cfg.socialV2?.fastPath?.adaptiveMerge !== false
      && (isPriv ? reason === 'private' : isCalloutV2(reason))
      && canShortenQuestionWindow(cadence.recentMessages, latestMsg)) {
      punctFastMs = 150;
    }
    if (!isPriv) {
      if (typeof resolveSmartDirectMergeWaitMs === 'function') {
        return resolveSmartDirectMergeWaitMs({
          isGroup: true,
          reason,
          lastMessageText,
          mergeWaitMs: mergeCfg.waitMs,
          directBatchMs,
          punctFastMs,
          adaptiveQuestions,
          smartMerge: smartMergeEnabled,
          hasMedia,
          isBurstContinuation,
          cadenceStyle,
        });
      }
      const isDirectFinished = /^(?:atMention|nameMention|poke|direct)\b/i.test(String(reason || '').trim())
        && !(typeof looksLikeUnfinished === 'function' && looksLikeUnfinished(lastMessageText));
      return isDirectFinished ? Math.min(mergeCfg.waitMs, directBatchMs) : mergeCfg.waitMs;
    }
    const rawPriv = cfg.socialV2?.wake?.privateMessageMergeWaitMs;
    const privNum = rawPriv !== undefined && rawPriv !== null && rawPriv !== '' ? Number(rawPriv) : 600;
    if (typeof resolvePrivateFastMergeWaitMs === 'function') {
      return resolvePrivateFastMergeWaitMs({
        lastMessageText,
        mergeWaitMs: mergeCfg.waitMs,
        privateWaitMs: privNum,
        adaptiveQuestions,
        punctFastMs,
        smartMerge: smartMergeEnabled,
        hasMedia,
        isBurstContinuation,
        cadenceStyle,
      });
    }
    if (!Number.isFinite(privNum) || privNum <= 0) return 600;
    return Math.min(30000, Math.max(150, Math.round(privNum)));
  }

  function isPrivateAntiInterruptActiveV2(isPriv, mergeCfg) {
    if (!isPriv) return mergeCfg.enabled;
    if (mergeCfg.enabled) return true;
    const rawPriv = Number(cfg.socialV2?.wake?.privateMessageMergeWaitMs);
    return Number.isFinite(rawPriv) && rawPriv > 600;
  }

  function resolveEffectiveMaxWaitMsV2(isPriv, mergeCfg, effectiveWaitMs) {
    if (!isPriv) return mergeCfg.maxWaitMs;
    const minPrivCap = effectiveWaitMs > 1000 ? effectiveWaitMs * 2 : effectiveWaitMs;
    return Math.min(60000, Math.max(mergeCfg.maxWaitMs, minPrivCap));
  }

  function mergeTextV2(key, msg) {
    // text 是带引用的展示前缀，可能被旧消息占满。实时 QQ 纯文本按本次正文尾部断句，
    // 与静默时间抵扣使用同一段文字；快照、旧记录与非文字消息的处理不变。
    if (msg?.receivedAt > 0 && typeof msg.tail === 'string' && !msg.recalled && !msg.hasMedia && !msg.hasForward
      && cfg.socialV2?.fastPath?.enabled !== false && cfg.socialV2?.fastPath?.punctFastDebounce !== false
      && parsePlatformKey(key)?.platform === 'qq') return msg.mergeBody ?? msg.tail;
    return String(msg?.text ?? msg?.plain ?? '');
  }

  // 只抵扣本机收信后经过的时间。半句话仍从解析结束算起，给同一人留出续发窗口。
  function mergeElapsedV2(msg, replay = false) {
    const unfinished = typeof looksLikeUnfinished === 'function'
      && looksLikeUnfinished(String(msg?.tail || msg?.plain || msg?.text || ''));
    const start = (!unfinished && msg?.receivedAt > 0) ? msg.receivedAt : (replay ? msg?.time : 0);
    return start > 0 ? Math.max(0, Date.now() - start) : 0;
  }

  function extendPendingMessageMergeV2(key, st) {
    if (!st || !st.pendingWakeTimer || !st.pendingWakeFirstAt) return false;
    if (st.pendingWakeImmediateDeadlineAt > 0) return false;
    const isPriv = typeof isPrivateSessionKey === 'function'
      ? isPrivateSessionKey(key)
      : /^(?:(?:qq|wechat):)?private:/i.test(String(key ?? ''));
    const mergeCfg = normalizeMessageMergeConfig(cfg.socialV2?.wake);
    if (!isPrivateAntiInterruptActiveV2(isPriv, mergeCfg)) return false;
    if (st.pendingWakeReason && !shouldApplyMessageMerge(st.pendingWakeReason)) return false;
    const directBatchMs = boundedTimerDelay(
      Number(st.wakeConfig?.directBatchWindowMs ?? cfg.socialV2?.wake?.directBatchWindowMs) || 500,
      500,
      300,
      8000,
    );
    const latest = latestIncomingV2(st);
    if (unrelatedGroupReply(st, latest)) return false;
    const effectiveWaitMs = resolveEffectiveMergeWaitMsV2(key, mergeCfg, {
      reason: st.pendingWakeReason || (isPriv ? 'private' : ''),
      lastMessageText: mergeTextV2(key, latest),
      directBatchMs,
    });
    const effectiveMaxWaitMs = resolveEffectiveMaxWaitMsV2(isPriv, mergeCfg, effectiveWaitMs);
    const { delayMs, reset } = computeMessageMergeDelay({
      nowMs: Date.now(),
      firstMessageAt: st.pendingWakeFirstAt,
      waitMs: effectiveWaitMs,
      maxWaitMs: effectiveMaxWaitMs,
    });
    if (!reset) return false;
    const remaining = Math.min(delayMs, Math.max(0, effectiveWaitMs - mergeElapsedV2(latest)));
    armPendingWakeTimerV2(key, st, remaining, st.pendingWakeReason || (isPriv ? 'private' : 'messageMerge'));
    log(`[reserved2] 对话合并顺延 ${key}（补充消息），${Math.round(remaining / 100) / 10}s 后一并唤醒`);
    return true;
  }

  function queueBusyWakeV2(key, st, reason, scheduledAt = 0) {
    if (!Array.isArray(st.pendingWakeReasons)) st.pendingWakeReasons = [];
    const seq = st.lastUnreadSeq || 0;
    if (!st.pendingWakeReasons.some((r) => r && r.reason === reason && r.seq === seq)) {
      const now = Date.now();
      // 定时器到期时可能已有更新的未读消息，不把它到达前的等待算给它。
      const trigger = scheduledAt > 0 && st.unread?.findLast(m => m?.seq === seq);
      const arrived = Number(trigger?.receivedAt || trigger?.time);
      const queuedAt = arrived > 0 && arrived <= now && scheduledAt <= now
        ? Math.max(arrived, scheduledAt) : now;
      st.pendingWakeReasons.push({ reason, seq, queuedAt });
      if (st.pendingWakeReasons.length > 20) {
        const evicted = st.pendingWakeReasons.splice(0, st.pendingWakeReasons.length - 20);
        if (evicted.some((e) => e?.reason === 'fact_check_auto') && !st.pendingWakeReasons.some((e) => e?.reason === 'fact_check_auto')) {
          rollbackFactCheckAutoCooldown(key, 'fact_check_auto');
        }
      }
    }
    log(`[reserved2] 会话繁忙，暂存唤醒原因 ${key}（${reason}@seq${seq}，原因=${busyReasonV2(key, st)}）`);
  }

  function scheduleWakeV2(key, reason, replay = null, direct = null) {
    if (cfg.socialV2?.enabled === false) {
      rollbackFactCheckAutoCooldown(key, reason);
      return;
    }
    if (socialV2.paused) {
      rollbackFactCheckAutoCooldown(key, reason);
      return;
    }
    if (!isSessionAllowedInCurrentMode(key)) {
      rollbackFactCheckAutoCooldown(key, reason);
      log(`[reserved2] 跳过计划唤醒 ${key}（${reason}）：会话已不在当前模式允许范围内`);
      return;
    }
    const st = getSocialV2State(key);
    const isPrivWake = typeof isPrivateSessionKey === 'function'
      ? isPrivateSessionKey(key)
      : /^(?:(?:qq|wechat):)?private:/i.test(String(key ?? ''));
    const isDirectWake = isPrivWake
      || /^(?:atMention|nameMention|poke|bootstrap|admin|direct|fact_check)/i.test(String(reason || ''));
    const normalBatchMs = boundedTimerDelay(Number(st.wakeConfig?.batchWindowMs) || 2800, 2800, 1000, 3600000);
    const directBatchMs = boundedTimerDelay(
      Number(st.wakeConfig?.directBatchWindowMs ?? cfg.socialV2?.wake?.directBatchWindowMs) || 500,
      500,
      300,
      8000,
    );
    const latest = latestIncomingV2(st);
    const groupCallout = !isPrivWake && isCalloutV2(reason);
    const caller = replay ? st.unread?.find(m => m?.seq === replay.seq) : latest;
    const directSender = groupCallout ? String(caller?.userId ?? '') : '';
    // 补发点名时只看发起人的最新补充，旁人的插话不改变其断句与计时。
    const mergeMessage = replay && directSender
      ? st.unread.findLast(m => m && !m.isSelf && String(m.userId) === directSender) ?? latest
      : latest;
    const latestIncomingText = mergeTextV2(key, mergeMessage);
    const isGroupDirectFinished = groupCallout
      && !(typeof looksLikeUnfinished === 'function' && looksLikeUnfinished(latestIncomingText));
    const mergeCfg = normalizeMessageMergeConfig(cfg.socialV2?.wake);
    const continuesDirect = st.pendingWakeTimer && st.pendingDirectSender && !isDirectWake
      && !unrelatedGroupReply(st, latest) && wakePriorityV2(reason) <= wakePriorityV2(st.pendingWakeReason);
    const effectiveWaitMs = resolveEffectiveMergeWaitMsV2(key, mergeCfg, {
      reason: continuesDirect ? st.pendingWakeReason : reason,
      lastMessageText: latestIncomingText,
      cadence: replay || st.pendingWakeTimer ? null : st,
      directBatchMs,
    });
    const chatWake = shouldApplyMessageMerge(reason);
    const mergeActive = isPrivateAntiInterruptActiveV2(isPrivWake, mergeCfg);
    const useMerge = mergeActive && chatWake;
    const effectiveMaxWaitMs = resolveEffectiveMaxWaitMsV2(isPrivWake, mergeCfg, effectiveWaitMs);
    // 仅抵扣仍有对应未读原文的聊天请求。定时任务、管理操作沿用原窗口。
    const now = Date.now();
    const firstAt = chatWake && caller && !caller.isSelf && replay?.queuedAt > 0 && replay.queuedAt <= now
      ? replay.queuedAt : now;
    const queuedMs = now - firstAt;
    const quietMs = useMerge ? mergeElapsedV2(mergeMessage, Boolean(replay)) : 0;
    const targetBatchMs = useMerge
      ? Math.max(0, Math.min(effectiveWaitMs - quietMs, effectiveMaxWaitMs - queuedMs))
      : Math.max(0, (isDirectWake ? Math.min(normalBatchMs, directBatchMs) : normalBatchMs) - queuedMs);

    if (st.pendingWakeTimer) {
      const cur = st.pendingWakeReason || reason;
      if (useMerge && !isDirectWake && unrelatedGroupReply(st, latest)
        && wakePriorityV2(reason) <= wakePriorityV2(cur)) return;
      if (directSender) st.pendingDirectSender = directSender;
      const curWasDirect = isPrivWake || /^(?:atMention|nameMention|poke|bootstrap|admin|direct|fact_check)/i.test(String(cur || ''));
      const normalTargetMs = isDirectWake ? Math.min(normalBatchMs, directBatchMs) : normalBatchMs;
      const plan = resolveExistingWakeUpdate({
        curReason: cur,
        nextReason: reason,
        curPriority: wakePriorityV2(cur),
        nextPriority: wakePriorityV2(reason),
        nowMs: Date.now(),
        firstMessageAt: st.pendingWakeFirstAt || 0,
        deadlineAt: st.pendingWakeDeadlineAt || 0,
        immediateDeadlineAt: st.pendingWakeImmediateDeadlineAt || 0,
        mergeEnabled: mergeActive,
        waitMs: effectiveWaitMs,
        maxWaitMs: effectiveMaxWaitMs,
        normalTargetMs,
        normalBatchMs,
        curIsDirect: curWasDirect,
        nextIsDirect: isDirectWake,
        nextDirectFast: isGroupDirectFinished,
      });
      // 合并策略先按原始窗口判断优先级和上限，再扣解析耗时，避免最小窗口把余量抬高。
      if (useMerge && quietMs && !plan.lockImmediate && plan.action !== 'keep') {
        plan.delayMs = Math.min(plan.delayMs, targetBatchMs);
      }
      if (plan.finalReason !== cur) {
        st.pendingWakeReason = plan.finalReason;
        log(`[reserved2] 合并窗口内升级唤醒原因 ${key}: ${cur} -> ${plan.finalReason}`);
      }
      if ((reason === 'fact_check_auto' || cur === 'fact_check_auto') && plan.finalReason !== 'fact_check_auto') {
        rollbackFactCheckAutoCooldown(key, 'fact_check_auto');
      }
      if (plan.action === 'defer') {
        if (!st.pendingWakeFirstAt) st.pendingWakeFirstAt = Date.now();
        armPendingWakeTimerV2(key, st, plan.delayMs, plan.finalReason);
        triggerDebouncePrewarmV2(key);
        log(`[reserved2] 对话合并顺延 ${key}（${plan.finalReason}），${Math.round(plan.delayMs / 100) / 10}s 后一并唤醒`);
      } else if (plan.action === 'shorten') {
        if (plan.resetFirstAt) st.pendingWakeFirstAt = 0;
        armPendingWakeTimerV2(key, st, plan.delayMs, plan.finalReason);
        triggerDebouncePrewarmV2(key);
        if (plan.lockImmediate) {
          st.pendingWakeImmediateDeadlineAt = st.pendingWakeImmediateDeadlineAt > 0
            ? Math.min(st.pendingWakeImmediateDeadlineAt, st.pendingWakeDeadlineAt)
            : st.pendingWakeDeadlineAt;
        }
        log(`[reserved2] 优先唤醒提前收口 ${key}（${plan.finalReason}），缩短至 ${Math.round(plan.delayMs / 100) / 10}s`);
      } else if (plan.lockImmediate && st.pendingWakeDeadlineAt > 0) {
        st.pendingWakeImmediateDeadlineAt = st.pendingWakeImmediateDeadlineAt > 0
          ? Math.min(st.pendingWakeImmediateDeadlineAt, st.pendingWakeDeadlineAt)
          : st.pendingWakeDeadlineAt;
      }
      return;
    }
    if (isConversationBusyV2(key, st)) {
      queueBusyWakeV2(key, st, reason);
      return;
    }
    cancelReplyCheckV2(key);
    if (st.sleepTimer) {
      clearTimeout(st.sleepTimer);
      st.sleepTimer = null;
    }
    st.pendingWakeReason = reason;
    st.pendingDirectSender = directSender;
    st.pendingWakeFirstAt = useMerge ? firstAt : 0;
    armPendingWakeTimerV2(key, st, targetBatchMs, reason,
      useMerge && !replay && reason === 'atMention' && direct?.msg === latest ? direct : null);
    st.pendingWakeImmediateDeadlineAt = useMerge ? 0 : st.pendingWakeDeadlineAt;
    triggerDebouncePrewarmV2(key);
    log(`[reserved2] 计划唤醒 ${key}（${reason}${useMerge ? '，对话合并中' : ''}），${Math.round(targetBatchMs / 100) / 10}s 后发送`);
  }

  function replayPendingWakeReasonsV2(key) {
    const st = getSocialV2State(key);
    if (!Array.isArray(st.pendingWakeReasons) || !st.pendingWakeReasons.length) return null;
    const queued = st.pendingWakeReasons.splice(0, st.pendingWakeReasons.length);
    const hadFactCheckAuto = queued.some((item) => item?.reason === 'fact_check_auto');
    const relevantMsgs = [];
    const timerItems = [];

    for (const item of queued) {
      if (!item || typeof item !== 'object' || !item.reason) continue;
      if (item.reason === 'bootstrap' || item.reason === 'admin') {
        relevantMsgs.push(item);
        continue;
      }
      if (isTimerWakeReason(item.reason)) {
        timerItems.push(item);
        continue;
      }
      const stillRelevant = Array.isArray(st.unread) && st.unread.some((m) => m && Number(m.seq) >= Number(item.seq));
      if (stillRelevant) {
        relevantMsgs.push(item);
      } else {
        log(`[reserved2] ${key} 繁忙期间唤醒 ${item.reason}@seq${item.seq} 已被当前回合处理清空，跳过重复空转补发`);
      }
    }

    if (relevantMsgs.length > 0) {
      // 多人连续点名，沿用最高优先级原因，按最后一次直接呼叫留出补充时间。
      const lastCallout = relevantMsgs.findLast(item => isCalloutV2(item.reason));
      relevantMsgs.sort((a, b) => wakePriorityV2(b.reason) - wakePriorityV2(a.reason));
      const best = relevantMsgs[0];
      if (hadFactCheckAuto && best.reason !== 'fact_check_auto') {
        rollbackFactCheckAutoCooldown(key, 'fact_check_auto');
      }
      log(`[reserved2] ${key} 补发繁忙期间积压的最高优先唤醒：${best.reason}@seq${best.seq}（合并队列共 ${relevantMsgs.length} 项）`);
      scheduleWakeV2(key, best.reason, lastCallout ?? best);
      return { reason: best.reason, action: best.reason === 'bootstrap' || best.reason === 'admin' ? 'timer' : 'replayed' };
    }
    if (hadFactCheckAuto) {
      rollbackFactCheckAutoCooldown(key, 'fact_check_auto');
    }

    const lastTimer = timerItems[timerItems.length - 1];
    if (!lastTimer) return null;
    if (lastTimer.reason === 'timeout') {
      log(`[reserved2] ${key} 补收繁忙期间到期的潜水定时器`);
      setupSleepTimerV2(key);
    } else if (lastTimer.reason === 'replyCheck') {
      log(`[reserved2] ${key} 补排繁忙期间的回复检查`);
      scheduleReplyCheckV2(key);
    } else if (lastTimer.reason === 'proactiveCheck') {
      log(`[reserved2] ${key} 繁忙期间的主动机会已过期，跳过补发`);
    } else {
      log(`[reserved2] ${key} 补发繁忙期间积压的唤醒：${lastTimer.reason}`);
      scheduleWakeV2(key, lastTimer.reason);
    }
    return { reason: lastTimer.reason, action: 'timer' };
  }

  function setupSleepTimerV2(key) {
    if (cfg.socialV2?.enabled === false) return;
    if (!isSessionAllowedInCurrentMode(key)) return;
    const st = getSocialV2State(key);
    cancelReplyCheckV2(key);
    if (st.sleepTimer) {
      clearTimeout(st.sleepTimer);
      st.sleepTimer = null;
    }
    if (st.wakeConfig && (!st.wakeConfig.infinite || st.wakeConfig.sleepUntil)) {
      st.wakeConfig.infinite = true;
      st.wakeConfig.sleepUntil = null;
    }
  }

  function cancelProactiveCheckV2(key) {
    const st = socialV2.conversations.get(key);
    if (!st || !st.proactiveTimer) return;
    clearTimeout(st.proactiveTimer);
    st.proactiveTimer = null;
  }

  function isGroupInProactiveSelection(parsed) {
    if (!parsed || parsed.kind !== 'group') return false;
    const list = Array.isArray(cfg.proactiveGroupIds) ? cfg.proactiveGroupIds : [];
    const scoped = `${parsed.platform}:group:${parsed.id}`;
    return list.some((entry) => {
      const s = String(entry ?? '').trim().toLowerCase();
      if (s === scoped) return true;
      return parsed.platform === 'qq' && s === parsed.id;
    });
  }

  function proactiveTargetEnabled(key) {
    const p = cfg.socialV2?.proactive;
    const parsed = parsePlatformKey(key);
    if (!parsed) return false;
    if (parsed.kind === 'private') {
      const ownerFn = typeof checkOwnerChat === 'function' ? checkOwnerChat : isOwnerQqSessionKey;
      return p?.ownerPrivateEnabled === true && Boolean(ownerFn?.(key));
    }
    if (parsed.kind !== 'group' || p?.enabled !== true) return false;
    if (resolveSessionWakeOverrideV2(key)?.proactiveDisabled) return false;
    if (!isGroupInProactiveSelection(parsed)) return false;
    return isSessionAllowedInCurrentMode(key);
  }

  function syncProactiveTimersV2() {
    if (cfg.socialV2?.proactive?.enabled === true) {
      for (const rawEntry of (Array.isArray(cfg.proactiveGroupIds) ? cfg.proactiveGroupIds : [])) {
        const s = String(rawEntry ?? '').trim();
        if (!s) continue;
        const targetKey = /^\d+$/.test(s) ? convKey('group', s, 'qq') : s;
        scheduleProactiveCheckV2(targetKey);
      }
    }
    if (cfg.socialV2?.proactive?.ownerPrivateEnabled === true) {
      if (cfg.ownerQQ) scheduleProactiveCheckV2(convKey('private', cfg.ownerQQ, 'qq'));
      else if (cfg.wechat?.ownerWechatId) scheduleOwnerProactiveV2('');
    }
  }

  function getOwnerProactiveSchedule() {
    return ownerProactiveScheduler.getOwnerProactiveSchedule();
  }

  function scheduleProactiveCheckV2(key) {
    if (ownerProactiveScheduler && typeof ownerProactiveScheduler.scheduleProactiveCheckV2 === 'function') {
      return ownerProactiveScheduler.scheduleProactiveCheckV2(key);
    }
    const ownerFn = typeof checkOwnerChat === 'function' ? checkOwnerChat : isOwnerQqSessionKey;
    if (ownerFn?.(key)) {
      scheduleOwnerProactiveV2(key);
    }
  }

  function clearSocialV2Timers(key) {
    const st = socialV2.conversations.get(key);
    if (!st) return;
    if (st.pendingWakeTimer) {
      clearTimeout(st.pendingWakeTimer);
      st.pendingWakeTimer = null;
    }
    st.pendingWakeFirstAt = 0;
    st.pendingWakeDeadlineAt = 0;
    st.pendingWakeImmediateDeadlineAt = 0;
    st.pendingWakeReason = null;
    st.pendingDirectSender = '';
    if (st.sleepTimer) {
      clearTimeout(st.sleepTimer);
      st.sleepTimer = null;
    }
    if (st.replyCheckTimer) {
      clearTimeout(st.replyCheckTimer);
      st.replyCheckTimer = null;
    }
    if (st.proactiveTimer) {
      clearTimeout(st.proactiveTimer);
      st.proactiveTimer = null;
    }
    if (st.ownerWakeUpTimer) {
      clearTimeout(st.ownerWakeUpTimer);
      st.ownerWakeUpTimer = null;
    }
    clearOwnerAlarmTimers(st);
    if (st.rateLimitRetryTimer) {
      clearTimeout(st.rateLimitRetryTimer);
      st.rateLimitRetryTimer = null;
    }
    if (Array.isArray(st.pendingWakeReasons)) st.pendingWakeReasons.length = 0;
  }

  function clearAllSocialV2Timers() {
    for (const key of socialV2.conversations.keys()) clearSocialV2Timers(key);
    clearAllPendingWakeLeases();
    pendingWakeKeys.clear();
    wakeConfigUpdatedKeys.clear();
    markReadCalledKeys.clear();
    wakeConfigMissCount.clear();
    messageMediaStore.clear();
  }

  return {
    WAKE_PRIORITY,
    appendSocialV2Message,
    appendSocialV2Poke,
    evaluateWakeTriggerV2,
    buildV2TargetTokenHeader,
    compressPrivateSessionSummaryV2,
    buildCarryoverDigestV2,
    buildWakePromptV2,
    prebuildWakePromptBundleV2,
    getSpeculativePrebuildStats,
    buildWakeReminderPromptV2,
    sendWakePromptV2,
    cancelReplyCheckV2,
    scheduleReplyCheckV2,
    busyReasonV2,
    isConversationBusyV2,
    wakePriorityV2,
    isDirectedWakeReason,
    isTimerWakeReason,
    armPendingWakeTimerV2,
    resolveEffectiveMergeWaitMsV2,
    extendPendingMessageMergeV2,
    scheduleWakeV2,
    replayPendingWakeReasonsV2,
    setupSleepTimerV2,
    cancelProactiveCheckV2,
    isGroupInProactiveSelection,
    proactiveTargetEnabled,
    syncProactiveTimersV2,
    getOwnerProactiveSchedule,
    scheduleProactiveCheckV2,
    clearSocialV2Timers,
    clearAllSocialV2Timers,
  };
}
