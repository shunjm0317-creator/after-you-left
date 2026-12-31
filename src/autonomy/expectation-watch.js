/**
 * 自驱系统中心 v3.0 · 场景期望核验、失联递进状态机与「期望本子」引擎 (src/autonomy/expectation-watch.js)
 *
 * 职责：
 * 1. 桌面窗口 5 分类（work / video / game / chat(wechat|qq) / browser_work / browser_distract / lock / other）
 *    与离席防误判（锁屏或键鼠无操作超阈值暂停查岗）；
 * 2. 未报备失联双轨追踪（热聊中断 mid_chat / 主动联系未回 proactive）：
 *    - 初查见工作窗口：默认 0-Token 自动静默记进期望本子 → 冷却 workRecheckCooldownMin → 累计满 workEscalateTotalMin 升级唤醒；
 *      也可在前端切为初查即唤醒由模型自选试探或沉默记本子；
 *    - 失联期间（含工作冷却期）切去娱乐/社交窗口持续停满 distractDwellMin → 立刻打断冷却记本子并唤醒；
 * 3. 已报备「去工作」钩子偏离查岗：抖音/游戏/微信/QQ 停满 distractDwellMin 立刻查岗（按需静默附帧）；
 *    老实工作默认不打扰，可选开启随机抽查 1 次；
 * 4. 独立车道 scene_expectation（不扣普通私聊配额、不累加普通未回计数），单段失联最多触发 1 次唤醒；
 * 5. 「期望本子」四态流转（noted -> escalated -> addressed -> resolved/expired），仅未摊牌条目带入私聊上下文。
 */
import {
  DEFAULT_DISTRACT_WINDOW_KEYWORDS,
  DEFAULT_WORK_WINDOW_KEYWORDS,
} from './drive-engine.js';
import {
  buildBrbDurationHintLine,
  buildExpectationNotebookContextLine,
  isWorkDoneMessage,
} from '../scene-watch-hooks.js';

const LOCK_RE = /(?:lockapp|logonui|screensaver|\.scr$)/i;
const WECHAT_RE = /(?:^wechat$|wechat\.exe|weixin|微信)/i;
const QQ_PROC_RE = /(?:^qq$|^qq\.exe$|qqnt|^tim$|^tim\.exe$)/i;
const BROWSER_PROC_RE = /(?:chrome|msedge|edge|firefox|brave|opera|arc|vivaldi)/i;
const GAME_RE = /(?:valorant|league\s*of\s*legends|leagueclient|riotclient|tft|jcc|jkc|金铲铲|mumuplayer|mumu|ldplayer|hd-player|bluestacks|yuanshen|genshin|starrail|zenless|naraka|cs2|csgo|dota2|tslgame|pubg|r5apex|apex|overwatch|deltaforce|三角洲|b1-win64|blackmyth|eldenring|cyberpunk|minecraft|javaw|palworld|monsterhunter|gta5|rdr2|honkai|wuthering|鸣潮|client-win64-shipping|-win64-shipping|hearthstone|炉石|wegame|dnf|crossfire|cfhd|nikke|arknights|明日方舟|bluearchive|英雄联盟|瓦罗兰特|无畏契约|原神|崩坏|绝区零|永劫无间)/i;
const AMBIGUOUS_BROWSER_TITLE_RE = /^(?:google\s*chrome|microsoft\s*edge|firefox|新标签页|new\s*tab|无标题|untitled|\s*)$/i;

function resolveObserverPrefix(fgInfo = null, isMobile = false) {
  if (isMobile) return '留意到他在手机上';
  if (fgInfo?.source === 'pet_fallback') return '桌宠看到他';
  return '留意到他电脑上';
}

function mapMobileChannelLocal(appName = '', category = '') {
  const s = String(appName || '').trim();
  if (/(?:抖音|douyin|tiktok)/i.test(s)) return 'douyin';
  if (/(?:b站|bilibili|哔哩哔哩)/i.test(s)) return 'bilibili';
  if (/(?:网易云|cloudmusic)/i.test(s)) return 'ncm';
  if (/(?:微信|wechat|weixin)/i.test(s)) return 'wechat_window';
  if (/^(?:qq|qqnt|tim)$/i.test(s)) return 'qq_window';
  const c = String(category || '').toLowerCase();
  if (c === 'game') return 'game';
  if (c === 'video') return 'video';
  return 'mobile';
}

function evaluateMobileDistractState(mobileSnap = null, activeAnchor = 0, nowMs = Date.now()) {
  if (!mobileSnap || !mobileSnap.enabled || !mobileSnap.online || !mobileSnap.activeApp) {
    return { active: false, distract: false, dwellMin: 0, channel: 'mobile', category: 'other', label: '' };
  }
  const cat = String(mobileSnap.category || 'other').toLowerCase();
  const isDistract = cat === 'video' || cat === 'game' || cat === 'social';
  if (!isDistract) {
    return { active: true, distract: false, dwellMin: 0, channel: mapMobileChannelLocal(mobileSnap.activeApp, cat), category: cat, label: mobileSnap.activeApp };
  }
  const sinceMs = Number(mobileSnap.activeAppSinceMs || mobileSnap.lastEventAtMs || 0);
  if (!sinceMs || (nowMs - Number(mobileSnap.lastEventAtMs || sinceMs)) > 30 * 60_000) {
    return { active: false, distract: false, dwellMin: 0, channel: 'mobile', category: cat, label: '' };
  }
  const baseAt = activeAnchor > 0 ? Math.max(sinceMs, activeAnchor) : sinceMs;
  const dwellMin = Math.max(0, (nowMs - Math.min(nowMs, baseAt)) / 60_000);
  return {
    active: true,
    distract: true,
    dwellMin,
    channel: mapMobileChannelLocal(mobileSnap.activeApp, cat),
    category: cat === 'social' ? 'chat' : cat,
    label: String(mobileSnap.activeApp).slice(0, 48),
  };
}

function matchAnyKeyword(text, keywords = []) {
  const hay = String(text || '').toLowerCase();
  if (!hay) return false;
  for (const kw of keywords) {
    const k = String(kw || '').trim().toLowerCase();
    if (!k) continue;
    if (hay.includes(k)) return true;
  }
  return false;
}

export function rowToNotebookObj(row) {
  if (!row) return null;
  return {
    id: row.entry_id,
    entryId: row.entry_id,
    dedupeKey: row.dedupe_key || '',
    triggerKind: row.trigger_kind || 'unannounced_drop',
    causeSummary: row.cause_summary || '',
    observedChannel: row.observed_channel || '',
    observedCategory: row.observed_category || '',
    observedApp: row.observed_app || '',
    observedDetail: row.observed_detail || '',
    dwellMin: Number(row.dwell_min) || 0,
    idleMin: Number(row.idle_min) || 0,
    screenshotPath: row.screenshot_path || '',
    status: row.status || 'noted',
    replyTurnsAfter: Number(row.reply_turns_after) || 0,
    createdAt: Number(row.created_at_ms) || 0,
    updatedAt: Number(row.updated_at_ms) || 0,
    expiresAt: Number(row.expires_at_ms) || 0,
  };
}

/**
 * 0-Token 桌面窗口 5 大类识别（支持用户自定义 workKeywords / distractKeywords）
 */
export function classifyDesktopWindow(fgInfo = {}, seCfg = {}) {
  const proc = String(fgInfo?.process || '').trim();
  const title = String(fgInfo?.title || '').trim();
  const appLabel = String(fgInfo?.appLabel || title || proc || '').trim().slice(0, 64);
  const combined = `${proc} ${title}`;

  if (fgInfo?.isLocked || LOCK_RE.test(proc) || LOCK_RE.test(title)) {
    return { category: 'lock', subKind: 'lock', label: '系统锁屏', ambiguousBrowser: false };
  }
  if (WECHAT_RE.test(proc) || (!BROWSER_PROC_RE.test(proc) && /微信/.test(title))) {
    return { category: 'chat', subKind: 'wechat', label: appLabel || '微信', ambiguousBrowser: false };
  }
  if (QQ_PROC_RE.test(proc)) {
    return { category: 'chat', subKind: 'qq', label: appLabel || 'QQ', ambiguousBrowser: false };
  }

  const distractKws = Array.isArray(seCfg?.distractKeywords) && seCfg.distractKeywords.length
    ? seCfg.distractKeywords
    : DEFAULT_DISTRACT_WINDOW_KEYWORDS;
  const workKws = Array.isArray(seCfg?.workKeywords) && seCfg.workKeywords.length
    ? seCfg.workKeywords
    : DEFAULT_WORK_WINDOW_KEYWORDS;

  if (GAME_RE.test(proc) || GAME_RE.test(title) || fgInfo?.category === 'game') {
    return { category: 'game', subKind: 'game', label: appLabel || '游戏', ambiguousBrowser: false };
  }

  const isBrowser = BROWSER_PROC_RE.test(proc);
  if (matchAnyKeyword(combined, distractKws)) {
    return {
      category: isBrowser ? 'browser_distract' : 'video',
      subKind: 'distract',
      label: appLabel || '视频/娱乐',
      ambiguousBrowser: false,
    };
  }
  if (matchAnyKeyword(combined, workKws) || fgInfo?.category === 'code') {
    return { category: 'work', subKind: 'work', label: appLabel || '工作软件', ambiguousBrowser: false };
  }
  if (isBrowser) {
    const ambiguous = !title || AMBIGUOUS_BROWSER_TITLE_RE.test(title);
    return {
      category: 'browser_work',
      subKind: 'browser',
      label: appLabel || '浏览器',
      ambiguousBrowser: ambiguous,
    };
  }
  if (fgInfo?.fullscreen && proc) {
    return { category: 'game', subKind: 'fullscreen', label: appLabel || '全屏应用', ambiguousBrowser: false };
  }
  return { category: 'other', subKind: 'other', label: appLabel || '桌面应用', ambiguousBrowser: false };
}

/**
 * 离席防误判：锁屏、前景过期或键鼠无操作超阈值即判定人已离开电脑
 */
export function isOwnerAwayFromPc(fgInfo = null, winClass = null, seCfg = {}, nowMs = Date.now()) {
  if (!fgInfo || (!fgInfo.process && !fgInfo.appLabel)) {
    return { away: true, reason: 'no_foreground', idleSec: 0 };
  }
  const updatedAt = Number(fgInfo.updatedAt) || 0;
  if (updatedAt > 0 && (nowMs - updatedAt) > 10 * 60_000) {
    return { away: true, reason: 'stale_foreground', idleSec: Number(fgInfo.idleSec) || 0 };
  }
  if (winClass?.category === 'lock' || fgInfo.isLocked) {
    return { away: true, reason: 'locked', idleSec: Number(fgInfo.idleSec) || 0 };
  }
  const guardMin = Number(seCfg?.awayIdleGuardMin ?? 3);
  if (!(guardMin > 0)) {
    return { away: false, reason: '', idleSec: Number(fgInfo.idleSec) || 0 };
  }
  const idleSec = Number(fgInfo.idleSec);
  if (!Number.isFinite(idleSec) || idleSec < 0) {
    return { away: false, reason: '', idleSec: 0 };
  }
  const isFullscreenVideo = Boolean(
    fgInfo.fullscreen && (winClass?.category === 'video' || winClass?.category === 'browser_distract'),
  );
  const limitSec = (isFullscreenVideo ? Math.max(guardMin, Number(seCfg?.videoIdleGuardMin ?? 15)) : guardMin) * 60;
  if (idleSec >= limitSec) {
    return { away: true, reason: 'idle_timeout', idleSec };
  }
  return { away: false, reason: '', idleSec };
}

const DROP_STATE_KV_KEY = 'expectation_drop_state';
const DROP_STATE_TTL_MS = 12 * 3600_000;

export function createExpectationWatch({ repo, onBroadcast = () => {} } = {}) {
  // 单段失联与工作抽查跟踪（关键锚点轻量持久化至 SQLite autonomy_kv，Bridge 重启后不丢失）
  const dropState = {
    mode: 'none', // 'none' | 'mid_chat' | 'proactive'
    anchorAt: 0,
    workNotedAt: 0,
    workNotedEntryId: '',
    escalated: false,
    distractKey: '',
    distractSinceMs: 0,
    workSpotCheckedLeaseId: '',
    lastWorkLeaseCheckKey: '',
    lastWorkLeaseTriggeredAt: 0,
    pendingWakeEntryId: '',
  };

  function hydrateDropState(nowMs = Date.now()) {
    try {
      const saved = repo?.getKv?.(DROP_STATE_KV_KEY, nowMs);
      if (!saved || typeof saved !== 'object') return;
      const mode = (saved.mode === 'mid_chat' || saved.mode === 'proactive') ? saved.mode : 'none';
      const anchorAt = Math.max(0, Number(saved.anchorAt) || 0);
      if (mode !== 'none' && anchorAt > 0) {
        dropState.mode = mode;
        dropState.anchorAt = anchorAt;
        dropState.workNotedAt = Math.max(0, Number(saved.workNotedAt) || 0);
        dropState.workNotedEntryId = String(saved.workNotedEntryId || '');
        dropState.escalated = Boolean(saved.escalated);
      }
      if (saved.workSpotCheckedLeaseId) {
        dropState.workSpotCheckedLeaseId = String(saved.workSpotCheckedLeaseId);
      }
      if (saved.pendingWakeEntryId) {
        dropState.pendingWakeEntryId = String(saved.pendingWakeEntryId);
      }
    } catch {}
  }

  function persistDropState(nowMs = Date.now()) {
    try {
      if (dropState.mode === 'none' && !dropState.pendingWakeEntryId && !dropState.workSpotCheckedLeaseId) {
        repo?.deleteKv?.(DROP_STATE_KV_KEY);
        return;
      }
      repo?.setKv?.(DROP_STATE_KV_KEY, {
        mode: dropState.mode,
        anchorAt: dropState.anchorAt,
        workNotedAt: dropState.workNotedAt,
        workNotedEntryId: dropState.workNotedEntryId,
        escalated: dropState.escalated,
        workSpotCheckedLeaseId: dropState.workSpotCheckedLeaseId,
        pendingWakeEntryId: dropState.pendingWakeEntryId,
      }, { ttlMs: DROP_STATE_TTL_MS, nowMs });
    } catch {}
  }

  hydrateDropState();

  // 休闲报备（brb）跟踪：未定具体时长时供当轮单次轻提示；过期后若仍未回私聊则触发一次超时观察
  const brbTracker = {
    leaseId: '',
    scene: '',
    createdAt: 0,
    expiresAt: 0,
    durationConfirmed: false,
    expectedChannels: [],
    overtimeFired: false,
    pendingHintLease: null,
  };

  let lastDesktopSummary = {
    online: false,
    away: true,
    awayReason: 'no_foreground',
    category: 'other',
    subKind: 'other',
    appLabel: '',
    idleSec: 0,
    distractDwellMin: 0,
    dropMode: 'none',
    dropIdleMin: 0,
    workNoted: false,
    updatedAt: 0,
  };

  function resetDropState(nowMs = Date.now()) {
    dropState.mode = 'none';
    dropState.anchorAt = 0;
    dropState.workNotedAt = 0;
    dropState.workNotedEntryId = '';
    dropState.escalated = false;
    dropState.distractKey = '';
    dropState.distractSinceMs = 0;
    persistDropState(nowMs);
  }

  function getSeCfg(cfg) {
    return cfg?.sceneExpectation || {};
  }

  function getNotebookTtlMs(cfg) {
    const h = Number(getSeCfg(cfg).notebookTtlHours ?? 6);
    return Math.max(1, Math.min(24, Number.isFinite(h) ? h : 6)) * 3600_000;
  }

  function isSceneLaneAvailable(cfg, nowMs) {
    const laneCfg = cfg?.lanes?.scene_expectation || {};
    if (laneCfg.enabled === false) return { ok: false, reason: 'lane_disabled' };
    const q = repo.getQuotaRow('scene_expectation');
    if (Number(q.platform_cooldown_until_ms) > nowMs) return { ok: false, reason: 'platform_cooldown' };
    if (Number(q.cooldown_until_ms) > nowMs) return { ok: false, reason: 'lane_cooldown' };
    const cap = Number(laneCfg.dailyCap) || 0;
    const used = (Number(q.sent_count) || 0) + (Number(q.inflight_count) || 0);
    if (cap > 0 && used >= cap) return { ok: false, reason: 'daily_cap' };
    return { ok: true, laneCfg };
  }

  function recordSceneLaneUsed(cfg, nowMs) {
    const laneCfg = cfg?.lanes?.scene_expectation || {};
    repo.recordLaneSent('scene_expectation', {
      cooldownMin: Math.max(1, Number(laneCfg.cooldownMin) || 30),
      nowMs,
    });
  }

  function resetBrbTracker() {
    brbTracker.leaseId = '';
    brbTracker.scene = '';
    brbTracker.createdAt = 0;
    brbTracker.expiresAt = 0;
    brbTracker.durationConfirmed = false;
    brbTracker.expectedChannels = [];
    brbTracker.overtimeFired = false;
    brbTracker.pendingHintLease = null;
  }

  function noteBrbLeaseRegistered(lease, nowMs = Date.now()) {
    if (!lease || lease.kind !== 'brb') return;
    brbTracker.leaseId = String(lease.id || lease.leaseId || '');
    brbTracker.scene = String(lease.scene || '去放松一会');
    brbTracker.createdAt = Number(lease.createdAt) || nowMs;
    brbTracker.expiresAt = Number(lease.expiresAt) || (nowMs + 30 * 60_000);
    brbTracker.durationConfirmed = lease.source === 'owner_confirmed';
    brbTracker.expectedChannels = Array.isArray(lease.expectedChannels) ? [...lease.expectedChannels] : [];
    brbTracker.overtimeFired = false;
    brbTracker.pendingHintLease = brbTracker.durationConfirmed ? null : { ...lease };
    resetDropState();
  }

  function noteBrbLeaseExtended(lease) {
    if (!lease) return;
    if (lease.kind === 'brb') {
      brbTracker.leaseId = String(lease.id || lease.leaseId || brbTracker.leaseId);
      brbTracker.scene = String(lease.scene || brbTracker.scene);
      brbTracker.expiresAt = Number(lease.expiresAt) || brbTracker.expiresAt;
      brbTracker.durationConfirmed = true;
      brbTracker.overtimeFired = false;
      brbTracker.pendingHintLease = null;
    }
    resetDropState();
  }

  function onOwnerPrivateMessage(msgText, cfg, nowMs = Date.now(), { preserveBrb = false } = {}) {
    dropState.pendingWakeEntryId = '';
    resetDropState(nowMs);
    if (!preserveBrb) {
      resetBrbTracker();
    }
    if (!preserveBrb && isWorkDoneMessage(msgText)) {
      repo.cancelLeasesByKind(['work']);
    }
    const seCfg = getSeCfg(cfg);
    const updated = repo.advanceNotebookOnOwnerReply({
      addressedAfterTurns: Number(seCfg.addressedAfterOwnerTurns) || 2,
      nowMs,
    });
    onBroadcast('notebook_delta', { action: 'advance', count: updated.length });
    return updated;
  }

  function onAiPrivateReplySent({ isProactive = false, isExpectationWake = false, lastUserChatAtMs = 0, cfg = {}, nowMs = Date.now() } = {}) {
    if (isExpectationWake) {
      if (dropState.pendingWakeEntryId) {
        const row = repo.updateNotebookStatus(dropState.pendingWakeEntryId, 'addressed', { nowMs });
        dropState.pendingWakeEntryId = '';
        persistDropState(nowMs);
        if (row) onBroadcast('notebook_delta', { action: 'addressed', entry: rowToNotebookObj(row) });
      }
      return;
    }
    const seCfg = getSeCfg(cfg);
    const midWindowMs = Math.max(1, Number(seCfg.midChatWindowMin) || 3) * 60_000;
    resetDropState(nowMs);
    if (isProactive) {
      dropState.mode = 'proactive';
      dropState.anchorAt = nowMs;
      persistDropState(nowMs);
    } else if (lastUserChatAtMs > 0 && (nowMs - lastUserChatAtMs) <= midWindowMs) {
      dropState.mode = 'mid_chat';
      dropState.anchorAt = nowMs;
      persistDropState(nowMs);
    }
  }

  function onExpectationWakeEnded(replied, nowMs = Date.now()) {
    if (!dropState.pendingWakeEntryId) return;
    if (!replied) {
      // 模型决定不发消息（沉默/生闷气）：确保条目留在 noted 态供后续私聊记忆承接
      const row = repo.updateNotebookStatus(dropState.pendingWakeEntryId, 'noted', { nowMs });
      if (row) onBroadcast('notebook_delta', { action: 'noted', entry: rowToNotebookObj(row) });
    }
    dropState.pendingWakeEntryId = '';
    persistDropState(nowMs);
  }

  function markPendingWakeEntry(entryId) {
    dropState.pendingWakeEntryId = String(entryId || '');
    persistDropState();
  }

  function buildContextLine(nowMs = Date.now()) {
    const parts = [];
    if (brbTracker.pendingHintLease) {
      const hintAge = nowMs - (Number(brbTracker.pendingHintLease.createdAt) || nowMs);
      const hintLine = hintAge <= 3 * 60_000 ? buildBrbDurationHintLine(brbTracker.pendingHintLease) : '';
      brbTracker.pendingHintLease = null;
      if (hintLine) parts.push(hintLine);
    }
    const rows = repo.listNotebookEntries({ statuses: ['noted', 'escalated'], limit: 5, nowMs });
    const nbLine = buildExpectationNotebookContextLine(rows, nowMs);
    if (nbLine) parts.push(nbLine);
    return parts.join('\n\n');
  }

  function isDistractWindow(winClass, seCfg, lastUserChatAtMs, nowMs) {
    if (winClass.category === 'game' || winClass.category === 'video' || winClass.category === 'browser_distract') {
      return { distract: true, screenshotMode: 'optional', channel: winClass.category };
    }
    if (winClass.category === 'chat' && seCfg.watchWechatQq !== false) {
      if (winClass.subKind === 'wechat') {
        return { distract: true, screenshotMode: 'recommended', channel: 'wechat_window' };
      }
      if (winClass.subKind === 'qq') {
        const dwellMs = Math.max(1, Number(seCfg.distractDwellMin) || 5) * 60_000;
        const quietInQq = !lastUserChatAtMs || (nowMs - lastUserChatAtMs) >= dwellMs;
        if (quietInQq) {
          return { distract: true, screenshotMode: 'recommended', channel: 'qq_window' };
        }
      }
    }
    return { distract: false, screenshotMode: 'optional', channel: 'desktop' };
  }

  function updateDistractTimer(winClass, distractHit, fgInfo, anchorAt, nowMs) {
    if (!distractHit.distract) {
      dropState.distractKey = '';
      dropState.distractSinceMs = 0;
      return 0;
    }
    const key = `${winClass.category}:${winClass.subKind}`;
    if (dropState.distractKey !== key || !dropState.distractSinceMs) {
      const stableAt = Number(fgInfo?.windowStableSince) || nowMs;
      const baseAt = anchorAt > 0 ? Math.max(stableAt, anchorAt) : stableAt;
      dropState.distractKey = key;
      dropState.distractSinceMs = Math.min(nowMs, baseAt);
    }
    return Math.max(0, (nowMs - dropState.distractSinceMs) / 60_000);
  }

  async function maybeCaptureFrame(seCfg, captureFrameFn) {
    if (seCfg.attachScreenshot === false || typeof captureFrameFn !== 'function') return '';
    try {
      const frame = await captureFrameFn(2000, { forceFresh: true });
      return String(frame?.filePath || '').trim();
    } catch {
      return '';
    }
  }

  /**
   * 60s 心跳桌面 + iPhone 双端统一核验：覆盖「已报备去工作」偏离查岗 + 「未报备失联」两阶段递进
   * （iPhone 补齐与电脑等标的停留防抖 dwellThresholdMin，电脑锁屏/写代码而人在刷手机也能无缝协同）
   */
  async function evaluateDesktopTick({
    nowMs = Date.now(),
    cfg = {},
    driveState = {},
    fgInfo = null,
    mobileSnap = null,
    leases = [],
    captureFrame = null,
  } = {}) {
    const seCfg = getSeCfg(cfg);
    if (seCfg.mode !== 'full') {
      lastDesktopSummary = { ...lastDesktopSummary, online: Boolean(fgInfo?.process), updatedAt: nowMs };
      return { action: 'none', reason: 'mode_not_full' };
    }
    if (Number(driveState?.kill_switch) === 1 || cfg?.enabled === false || cfg?.paused === true || Number(driveState?.is_sleeping) === 1) {
      return { action: 'none', reason: 'hard_paused_or_sleeping' };
    }

    const winClass = classifyDesktopWindow(fgInfo || {}, seCfg);
    const awayRes = isOwnerAwayFromPc(fgInfo, winClass, seCfg, nowMs);
    const lastUserAt = Number(driveState?.last_user_chat_at_ms) || 0;
    const activeLeaseList = Array.isArray(leases) ? leases : [];
    const workLease = activeLeaseList.find(
      (l) => l && l.kind === 'work' && Number(l.expires_at_ms || l.expiresAt) > nowMs,
    );
    const brbLease = activeLeaseList.find(
      (l) => l && l.kind === 'brb' && Number(l.expires_at_ms || l.expiresAt) > nowMs,
    );

    const dropIdleMin = dropState.mode !== 'none' && dropState.anchorAt > 0
      ? Math.max(0, (nowMs - dropState.anchorAt) / 60_000)
      : 0;

    const activeAnchor = workLease
      ? Number(workLease.created_at_ms || workLease.createdAt || nowMs)
      : (brbLease
        ? Number(brbLease.created_at_ms || brbLease.createdAt || nowMs)
        : (dropState.anchorAt || 0));
    const dwellThresholdMin = Math.max(1, Number(seCfg.distractDwellMin) || 5);
    const mobileObs = evaluateMobileDistractState(mobileSnap, activeAnchor, nowMs);

    if (awayRes.away && !mobileObs.distract) {
      dropState.distractKey = '';
      dropState.distractSinceMs = 0;
      lastDesktopSummary = {
        online: Boolean(fgInfo?.process),
        away: true,
        awayReason: awayRes.reason,
        category: winClass.category,
        subKind: winClass.subKind,
        appLabel: winClass.label,
        idleSec: awayRes.idleSec,
        distractDwellMin: 0,
        dropMode: dropState.mode,
        dropIdleMin: Math.round(dropIdleMin * 10) / 10,
        workNoted: dropState.workNotedAt > 0,
        updatedAt: nowMs,
      };
      return { action: 'none', reason: `away:${awayRes.reason}` };
    }

    const pcDistractHit = awayRes.away ? { distract: false, screenshotMode: 'optional', channel: 'desktop' } : isDistractWindow(winClass, seCfg, lastUserAt, nowMs);
    const pcDistractDwellMin = awayRes.away ? 0 : updateDistractTimer(winClass, pcDistractHit, fgInfo, activeAnchor, nowMs);

    // 双端融合：当电脑不在娱乐窗（离席/锁屏/挂着工作窗），而 iPhone 持续停留在娱乐/社交 App 时，无缝切换为手机观察对象
    const useMobileObs = Boolean(mobileObs.distract && (!pcDistractHit.distract || awayRes.away));
    const distractHit = useMobileObs
      ? { distract: true, screenshotMode: 'optional', channel: mobileObs.channel }
      : pcDistractHit;
    const distractDwellMin = useMobileObs ? mobileObs.dwellMin : pcDistractDwellMin;
    const effWinClass = useMobileObs
      ? { category: mobileObs.category, subKind: 'mobile', label: mobileObs.label, ambiguousBrowser: false }
      : winClass;
    const obsPrefix = resolveObserverPrefix(fgInfo, useMobileObs);
    const captureForObs = useMobileObs ? null : captureFrame;
    const ttlMs = getNotebookTtlMs(cfg);

    lastDesktopSummary = {
      online: true,
      away: awayRes.away && !useMobileObs,
      awayReason: awayRes.away && !useMobileObs ? awayRes.reason : '',
      category: effWinClass.category,
      subKind: effWinClass.subKind,
      appLabel: effWinClass.label,
      idleSec: awayRes.idleSec,
      distractDwellMin: Math.round(distractDwellMin * 10) / 10,
      dropMode: dropState.mode,
      dropIdleMin: Math.round(dropIdleMin * 10) / 10,
      workNoted: dropState.workNotedAt > 0,
      updatedAt: nowMs,
    };

    // ── 分支 1：已报备「去工作」承诺钩子核验
    if (workLease) {
      const leaseId = String(workLease.lease_id || workLease.id || '');
      const elapsedSincePromiseMin = Math.max(1, Math.round((nowMs - Number(workLease.created_at_ms || workLease.createdAt || nowMs)) / 60_000));

      if (distractHit.distract && distractDwellMin >= dwellThresholdMin) {
        const laneCheck = isSceneLaneAvailable(cfg, nowMs);
        if (!laneCheck.ok) return { action: 'none', reason: `lane_${laneCheck.reason}` };
        const shotPath = await maybeCaptureFrame(seCfg, captureForObs);
        const dwellRounded = Math.max(dwellThresholdMin, Math.round(distractDwellMin));
        const causeSummary = `约 ${elapsedSincePromiseMin} 分钟前他说「${workLease.scene || '去工作'}」`;
        const observedDetail = `${obsPrefix}在「${effWinClass.label}」持续停留约 ${dwellRounded} 分钟`;
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `work_dev:${leaseId}:${effWinClass.category}:${useMobileObs ? 'mob' : 'pc'}`,
          triggerKind: 'work_deviation',
          causeSummary,
          observedChannel: distractHit.channel,
          observedCategory: effWinClass.category,
          observedApp: effWinClass.label,
          observedDetail,
          dwellMin: dwellRounded,
          idleMin: elapsedSincePromiseMin,
          screenshotPath: shotPath,
          status: 'escalated',
          ttlMs,
          nowMs,
        });
        recordSceneLaneUsed(cfg, nowMs);
        repo.updateLeaseAfterTrigger(leaseId, { actionText: observedDetail, status: 'active', nowMs });
        dropState.pendingWakeEntryId = saved?.entry_id || '';
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
        return {
          action: 'wake_private',
          entry: rowToNotebookObj(saved),
          hook: { kind: 'work', scene: workLease.scene || '去工作' },
          elapsedMin: elapsedSincePromiseMin,
          causeSummary,
          observedDetail,
          screenshotPath: shotPath,
          screenshotMode: distractHit.screenshotMode,
          isWorkSpotCheck: false,
          auditMessage: `工作承诺偏离查岗：${causeSummary}，${observedDetail}`,
        };
      }

      // 可选：老实工作时随机抽查 1 次（默认关闭，前端开关开启后生效）
      const isWorkingNow = !awayRes.away && (winClass.category === 'work' || winClass.category === 'browser_work');
      const spotDelayMin = Math.max(10, Number(seCfg.workSpotCheckDelayMin) || 25);
      if (isWorkingNow && seCfg.workSpotCheckEnabled === true && dropState.workSpotCheckedLeaseId !== leaseId && elapsedSincePromiseMin >= spotDelayMin) {
        const laneCheck = isSceneLaneAvailable(cfg, nowMs);
        if (!laneCheck.ok) return { action: 'none', reason: `lane_${laneCheck.reason}` };
        dropState.workSpotCheckedLeaseId = leaseId;
        const shotPath = winClass.ambiguousBrowser ? await maybeCaptureFrame(seCfg, captureFrame) : '';
        const causeSummary = `约 ${elapsedSincePromiseMin} 分钟前他说「${workLease.scene || '去工作'}」`;
        const observedDetail = `${resolveObserverPrefix(fgInfo, false)}确实停在工作窗口「${winClass.label}」`;
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `work_spot:${leaseId}`,
          triggerKind: 'work_spot_check',
          causeSummary,
          observedChannel: 'desktop',
          observedCategory: winClass.category,
          observedApp: winClass.label,
          observedDetail,
          dwellMin: Math.max(1, Math.round((nowMs - (Number(fgInfo?.windowStableSince) || nowMs)) / 60_000)),
          idleMin: elapsedSincePromiseMin,
          screenshotPath: shotPath,
          status: 'noted',
          ttlMs,
          nowMs,
        });
        recordSceneLaneUsed(cfg, nowMs);
        dropState.pendingWakeEntryId = saved?.entry_id || '';
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
        return {
          action: 'wake_private',
          entry: rowToNotebookObj(saved),
          hook: { kind: 'work', scene: workLease.scene || '去工作' },
          elapsedMin: elapsedSincePromiseMin,
          causeSummary,
          observedDetail,
          screenshotPath: shotPath,
          screenshotMode: winClass.ambiguousBrowser ? 'recommended' : 'optional',
          isWorkSpotCheck: true,
          auditMessage: `工作窗口轻抽查：${observedDetail}`,
        };
      }
      return { action: 'none', reason: 'work_lease_normal' };
    }

    // ── 分支 1.5：活跃休闲/群聊报备（brb）豁免期：压住未报备失联，预期内娱乐互切/群聊/微信一律放行
    if (brbLease) {
      let exp = [];
      try {
        exp = Array.isArray(brbLease.expectedChannels)
          ? brbLease.expectedChannels
          : JSON.parse(String(brbLease.expected_channels_json || '[]'));
      } catch { exp = []; }
      const expectedSet = new Set(exp.map((x) => String(x || '').toLowerCase()));
      const channelMatched = expectedSet.has(effWinClass.category)
        || expectedSet.has(distractHit.channel)
        || (effWinClass.category === 'video' && (expectedSet.has('douyin') || expectedSet.has('bilibili')))
        || (effWinClass.category === 'browser_distract' && (expectedSet.has('douyin') || expectedSet.has('bilibili') || expectedSet.has('video')));

      // 预期内，或未达持续停留阈值（如切去 QQ 扫一眼几十秒）→ 0-Token 放行，绝不误抓
      if (channelMatched || !distractHit.distract || distractDwellMin < dwellThresholdMin) {
        return { action: 'none', reason: 'brb_exempt' };
      }

      // 仅当明确偏离休闲报备去别的社交窗（如说刷抖音却在微信停满 5m）才触发一次核验
      const laneCheck = isSceneLaneAvailable(cfg, nowMs);
      if (!laneCheck.ok) return { action: 'none', reason: `lane_${laneCheck.reason}` };
      const leaseId = String(brbLease.lease_id || brbLease.id || '');
      const elapsedMin = Math.max(1, Math.round((nowMs - Number(brbLease.created_at_ms || brbLease.createdAt || nowMs)) / 60_000));
      const shotPath = await maybeCaptureFrame(seCfg, captureForObs);
      const dwellRounded = Math.max(dwellThresholdMin, Math.round(distractDwellMin));
      const causeSummary = `约 ${elapsedMin} 分钟前他说「${brbLease.scene || '去放松一会'}」`;
      const observedDetail = `${obsPrefix}在「${effWinClass.label}」持续停留约 ${dwellRounded} 分钟`;
      const saved = repo.upsertNotebookEntry({
        dedupeKey: `brb_dev:${leaseId}:${distractHit.channel}`,
        triggerKind: 'brb_deviation',
        causeSummary,
        observedChannel: distractHit.channel,
        observedCategory: effWinClass.category,
        observedApp: effWinClass.label,
        observedDetail,
        dwellMin: dwellRounded,
        idleMin: elapsedMin,
        screenshotPath: shotPath,
        status: 'escalated',
        ttlMs,
        nowMs,
      });
      recordSceneLaneUsed(cfg, nowMs);
      repo.updateLeaseAfterTrigger(leaseId, { actionText: observedDetail, status: 'active', nowMs });
      dropState.pendingWakeEntryId = saved?.entry_id || '';
      onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
      return {
        action: 'wake_private',
        entry: rowToNotebookObj(saved),
        hook: { kind: 'brb', scene: brbLease.scene || '去放松一会' },
        elapsedMin,
        causeSummary,
        observedDetail,
        screenshotPath: shotPath,
        screenshotMode: distractHit.screenshotMode,
        isWorkSpotCheck: false,
        auditMessage: `休闲报备偏离观察：${causeSummary}，${observedDetail}`,
      };
    }

    // ── 分支 1.6：休闲报备超时未归（超过默认 30m 或亲口约定时间仍未回私聊且仍在玩/社交）
    if (
      seCfg.brbOvertimeWatch !== false
      && brbTracker.leaseId
      && !brbTracker.overtimeFired
      && brbTracker.expiresAt > 0
      && nowMs > brbTracker.expiresAt
      && distractHit.distract
    ) {
      const laneCheck = isSceneLaneAvailable(cfg, nowMs);
      if (laneCheck.ok) {
        brbTracker.overtimeFired = true;
        dropState.escalated = true;
        const plannedMin = Math.max(5, Math.round((brbTracker.expiresAt - brbTracker.createdAt) / 60_000));
        const totalMin = Math.max(plannedMin, Math.round((nowMs - brbTracker.createdAt) / 60_000));
        const overMin = Math.max(1, Math.round((nowMs - brbTracker.expiresAt) / 60_000));
        const shotPath = await maybeCaptureFrame(seCfg, captureForObs);
        const planTag = brbTracker.durationConfirmed ? `约定了约 ${plannedMin} 分钟` : `默认约 ${plannedMin} 分钟`;
        const causeSummary = `约 ${totalMin} 分钟前他说「${brbTracker.scene}」（${planTag}，已超时约 ${overMin} 分钟仍未回私聊）`;
        const observedDetail = `${obsPrefix}仍在「${effWinClass.label}」活跃`;
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `brb_overtime:${brbTracker.leaseId}`,
          triggerKind: 'brb_overtime',
          causeSummary,
          observedChannel: distractHit.channel,
          observedCategory: effWinClass.category,
          observedApp: effWinClass.label,
          observedDetail,
          dwellMin: Math.max(1, Math.round(distractDwellMin)),
          idleMin: totalMin,
          screenshotPath: shotPath,
          status: 'escalated',
          ttlMs,
          nowMs,
        });
        recordSceneLaneUsed(cfg, nowMs);
        dropState.pendingWakeEntryId = saved?.entry_id || '';
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
        return {
          action: 'wake_private',
          entry: rowToNotebookObj(saved),
          hook: { kind: 'brb', scene: brbTracker.scene },
          elapsedMin: totalMin,
          causeSummary,
          observedDetail,
          screenshotPath: shotPath,
          screenshotMode: distractHit.screenshotMode,
          isWorkSpotCheck: false,
          auditMessage: `休闲报备超时未归：${causeSummary}，${observedDetail}`,
        };
      }
    }

    // ── 分支 2：未报备失联（热聊中断 mid_chat / 主动联系未回 proactive）
    if (dropState.mode === 'none' || dropState.escalated || !dropState.anchorAt) {
      return { action: 'none', reason: dropState.escalated ? 'already_escalated' : 'no_drop' };
    }
    const graceMin = dropState.mode === 'mid_chat'
      ? Math.max(2, Number(seCfg.midChatGraceMin) || 6)
      : Math.max(3, Number(seCfg.proactiveIgnoreGraceMin) || 12);
    if (dropIdleMin < graceMin) {
      return { action: 'none', reason: 'within_grace' };
    }

    const modeLabel = dropState.mode === 'mid_chat'
      ? `热聊到一半停在你上一句后，已约 ${Math.round(dropIdleMin)} 分钟未回复`
      : `你主动发消息后已约 ${Math.round(dropIdleMin)} 分钟未回复`;

    // 2a：失联期间（含工作冷却期）切去娱乐/社交停满阈值 → 立刻打断冷却触发
    if (distractHit.distract && distractDwellMin >= dwellThresholdMin) {
      const laneCheck = isSceneLaneAvailable(cfg, nowMs);
      if (!laneCheck.ok) return { action: 'none', reason: `lane_${laneCheck.reason}` };
      dropState.escalated = true;
      const shotPath = await maybeCaptureFrame(seCfg, captureForObs);
      const dwellRounded = Math.max(dwellThresholdMin, Math.round(distractDwellMin));
      const observedDetail = `未回复期间，${obsPrefix}在「${effWinClass.label}」持续停留约 ${dwellRounded} 分钟`;
      const saved = repo.upsertNotebookEntry({
        dedupeKey: `drop:${dropState.anchorAt}:distract`,
        triggerKind: dropState.mode === 'mid_chat' ? 'mid_chat_distract' : 'proactive_distract',
        causeSummary: modeLabel,
        observedChannel: distractHit.channel,
        observedCategory: effWinClass.category,
        observedApp: effWinClass.label,
        observedDetail,
        dwellMin: dwellRounded,
        idleMin: Math.round(dropIdleMin),
        screenshotPath: shotPath,
        status: 'escalated',
        ttlMs,
        nowMs,
      });
      recordSceneLaneUsed(cfg, nowMs);
      dropState.pendingWakeEntryId = saved?.entry_id || '';
      persistDropState(nowMs);
      onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
      return {
        action: 'wake_private',
        entry: rowToNotebookObj(saved),
        hook: { kind: 'custom', scene: '' },
        elapsedMin: Math.round(dropIdleMin),
        causeSummary: modeLabel,
        observedDetail,
        screenshotPath: shotPath,
        screenshotMode: distractHit.screenshotMode,
        isWorkSpotCheck: false,
        auditMessage: `失联娱乐/社交查岗命中：${modeLabel}，${observedDetail}`,
      };
    }

    // 2b：工作窗口两阶段递进（初查记本子/可选唤醒 → 冷却 → 累计升级唤醒）
    if (!awayRes.away && (winClass.category === 'work' || winClass.category === 'browser_work')) {
      if (dropState.workNotedAt === 0) {
        const observedDetail = `未提前报备，${resolveObserverPrefix(fgInfo, false)}初查停在工作窗口「${winClass.label}」`;
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `drop:${dropState.anchorAt}:work`,
          triggerKind: 'unannounced_work_note',
          causeSummary: modeLabel,
          observedChannel: 'desktop',
          observedCategory: winClass.category,
          observedApp: winClass.label,
          observedDetail,
          dwellMin: Math.max(1, Math.round((nowMs - (Number(fgInfo?.windowStableSince) || nowMs)) / 60_000)),
          idleMin: Math.round(dropIdleMin),
          screenshotPath: '',
          status: 'noted',
          ttlMs,
          nowMs,
        });
        dropState.workNotedAt = nowMs;
        dropState.workNotedEntryId = saved?.entry_id || '';
        persistDropState(nowMs);
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });

        if (seCfg.workInitialAction === 'wake_model') {
          const laneCheck = isSceneLaneAvailable(cfg, nowMs);
          if (laneCheck.ok) {
            dropState.escalated = true;
            const shotPath = winClass.ambiguousBrowser ? await maybeCaptureFrame(seCfg, captureFrame) : '';
            recordSceneLaneUsed(cfg, nowMs);
            dropState.pendingWakeEntryId = saved?.entry_id || '';
            persistDropState(nowMs);
            return {
              action: 'wake_private',
              entry: rowToNotebookObj(saved),
              hook: { kind: 'custom', scene: '' },
              elapsedMin: Math.round(dropIdleMin),
              causeSummary: modeLabel,
              observedDetail,
              screenshotPath: shotPath,
              screenshotMode: winClass.ambiguousBrowser ? 'recommended' : 'optional',
              isWorkSpotCheck: false,
              auditMessage: `失联工作初查唤醒：${modeLabel}，${observedDetail}`,
            };
          }
        }
        return {
          action: 'silent_note',
          entry: rowToNotebookObj(saved),
          auditMessage: `失联初查见工作窗口「${winClass.label}」→ 0-Token 静默记入期望本子（冷却 ${seCfg.workRecheckCooldownMin ?? 20}m）`,
        };
      }

      // 已静默记本子：检查复查冷却 + 累计失联升级总时长
      const sinceNotedMin = (nowMs - dropState.workNotedAt) / 60_000;
      const cooldownMin = Math.max(5, Number(seCfg.workRecheckCooldownMin) || 20);
      const escalateTotalMin = Math.max(15, Number(seCfg.workEscalateTotalMin) || 40);
      if (sinceNotedMin >= cooldownMin && dropIdleMin >= escalateTotalMin) {
        const laneCheck = isSceneLaneAvailable(cfg, nowMs);
        if (!laneCheck.ok) return { action: 'none', reason: `lane_${laneCheck.reason}` };
        dropState.escalated = true;
        const shotPath = winClass.ambiguousBrowser ? await maybeCaptureFrame(seCfg, captureFrame) : '';
        const causeSummary = `${modeLabel}（约 ${Math.round(sinceNotedMin)} 分钟前已记下他在工作窗口，至今仍未回复）`;
        const observedDetail = `再次留意时，他仍停留在「${winClass.label}」且一直没有回私聊`;
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `drop:${dropState.anchorAt}:work`,
          triggerKind: 'work_drop_escalated',
          causeSummary,
          observedChannel: 'desktop',
          observedCategory: winClass.category,
          observedApp: winClass.label,
          observedDetail,
          dwellMin: Math.round(sinceNotedMin),
          idleMin: Math.round(dropIdleMin),
          screenshotPath: shotPath,
          status: 'escalated',
          ttlMs,
          nowMs,
        });
        recordSceneLaneUsed(cfg, nowMs);
        dropState.pendingWakeEntryId = saved?.entry_id || '';
        persistDropState(nowMs);
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
        return {
          action: 'wake_private',
          entry: rowToNotebookObj(saved),
          hook: { kind: 'custom', scene: '' },
          elapsedMin: Math.round(dropIdleMin),
          causeSummary,
          observedDetail,
          screenshotPath: shotPath,
          screenshotMode: winClass.ambiguousBrowser ? 'recommended' : 'optional',
          isWorkSpotCheck: false,
          auditMessage: `工作失联升级唤醒：${causeSummary}`,
        };
      }
    }

    return { action: 'none', reason: 'waiting' };
  }

  /**
   * 跨通道未报备失联撞线（群聊发言 / 戳一戳 / 网易云 / B站）
   */
  function evaluateCrossChannelDrop({ channel = 'group', actionText = '', cfg = {}, nowMs = Date.now() } = {}) {
    const seCfg = getSeCfg(cfg);
    if (seCfg.mode === 'off') return { matched: false, reason: 'mode_off' };

    // 活跃休闲/工作/出门租约存在时，压住未报备失联误判（由显式租约预期通道决定是否放行）
    const activeLeases = repo.listActiveLeases(nowMs);
    if (activeLeases.some((l) => (l.kind === 'brb' || l.kind === 'work' || l.kind === 'away') && Number(l.expires_at_ms) > nowMs)) {
      return { matched: false, reason: 'active_explicit_lease' };
    }

    // 若刚过期一条休闲报备且主人尚未回私聊，跨通道冒泡视为超时未归
    if (
      seCfg.brbOvertimeWatch !== false
      && brbTracker.leaseId
      && !brbTracker.overtimeFired
      && brbTracker.expiresAt > 0
      && nowMs > brbTracker.expiresAt
    ) {
      const laneCheck = isSceneLaneAvailable(cfg, nowMs);
      if (laneCheck.ok) {
        brbTracker.overtimeFired = true;
        dropState.escalated = true;
        const plannedMin = Math.max(5, Math.round((brbTracker.expiresAt - brbTracker.createdAt) / 60_000));
        const totalMin = Math.max(plannedMin, Math.round((nowMs - brbTracker.createdAt) / 60_000));
        const overMin = Math.max(1, Math.round((nowMs - brbTracker.expiresAt) / 60_000));
        const planTag = brbTracker.durationConfirmed ? `约定了约 ${plannedMin} 分钟` : `默认约 ${plannedMin} 分钟`;
        const causeSummary = `约 ${totalMin} 分钟前他说「${brbTracker.scene}」（${planTag}，已超时约 ${overMin} 分钟仍未回私聊）`;
        const cleanAct = String(actionText || '在别的渠道活跃').trim().slice(0, 120);
        const saved = repo.upsertNotebookEntry({
          dedupeKey: `brb_overtime:${brbTracker.leaseId}:${channel}`,
          triggerKind: 'brb_overtime',
          causeSummary,
          observedChannel: channel,
          observedCategory: channel,
          observedApp: channel,
          observedDetail: cleanAct,
          dwellMin: 0,
          idleMin: totalMin,
          screenshotPath: '',
          status: 'escalated',
          ttlMs: getNotebookTtlMs(cfg),
          nowMs,
        });
        recordSceneLaneUsed(cfg, nowMs);
        dropState.pendingWakeEntryId = saved?.entry_id || '';
        onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
        return {
          matched: true,
          entry: rowToNotebookObj(saved),
          causeSummary,
          observedDetail: cleanAct,
          elapsedMin: totalMin,
          hook: { kind: 'brb', scene: brbTracker.scene },
        };
      }
    }

    if (dropState.mode === 'none' || dropState.escalated || !dropState.anchorAt) {
      return { matched: false, reason: 'no_active_drop' };
    }
    const idleMin = Math.max(0, (nowMs - dropState.anchorAt) / 60_000);
    const graceMin = dropState.mode === 'mid_chat'
      ? Math.max(2, Number(seCfg.midChatGraceMin) || 6)
      : Math.max(3, Number(seCfg.proactiveIgnoreGraceMin) || 12);
    if (idleMin < graceMin) return { matched: false, reason: 'within_grace' };

    const isGroupChannel = channel === 'group' || channel === 'poke';
    const causeSummary = dropState.mode === 'mid_chat'
      ? `热聊到一半停在你上一句后，已约 ${Math.round(idleMin)} 分钟未回私聊`
      : `你主动发消息后已约 ${Math.round(idleMin)} 分钟未回私聊`;
    const cleanAct = String(actionText || '在别的渠道活跃').trim().slice(0, 120);

    // 未报备失联在群聊/拍一拍现身：绝不抢跑打断正常群聊，仅 0-Token 静默记入私聊期望本子（不扣唤醒配额）
    if (isGroupChannel) {
      dropState.escalated = true;
      const saved = repo.upsertNotebookEntry({
        dedupeKey: `drop:${dropState.anchorAt}:cc:${channel}`,
        triggerKind: 'cross_channel_drop',
        causeSummary,
        observedChannel: channel,
        observedCategory: channel,
        observedApp: channel,
        observedDetail: cleanAct,
        dwellMin: 0,
        idleMin: Math.round(idleMin),
        screenshotPath: '',
        status: 'noted',
        ttlMs: getNotebookTtlMs(cfg),
        nowMs,
      });
      persistDropState(nowMs);
      onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
      return {
        matched: false,
        silentNoted: true,
        reason: 'group_silent_note',
        entry: rowToNotebookObj(saved),
        causeSummary,
        observedDetail: cleanAct,
        elapsedMin: Math.max(1, Math.round(idleMin)),
        hook: { kind: 'custom', scene: '' },
      };
    }

    const laneCheck = isSceneLaneAvailable(cfg, nowMs);
    if (!laneCheck.ok) return { matched: false, reason: `lane_${laneCheck.reason}` };

    dropState.escalated = true;
    const saved = repo.upsertNotebookEntry({
      dedupeKey: `drop:${dropState.anchorAt}:cc:${channel}`,
      triggerKind: 'cross_channel_drop',
      causeSummary,
      observedChannel: channel,
      observedCategory: channel,
      observedApp: channel,
      observedDetail: cleanAct,
      dwellMin: 0,
      idleMin: Math.round(idleMin),
      screenshotPath: '',
      status: 'escalated',
      ttlMs: getNotebookTtlMs(cfg),
      nowMs,
    });
    recordSceneLaneUsed(cfg, nowMs);
    dropState.pendingWakeEntryId = saved?.entry_id || '';
    persistDropState(nowMs);
    onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
    return {
      matched: true,
      entry: rowToNotebookObj(saved),
      causeSummary,
      observedDetail: cleanAct,
      elapsedMin: Math.max(1, Math.round(idleMin)),
      hook: { kind: 'custom', scene: '' },
    };
  }

  function recordExplicitHookNotebook({ hook, channel = 'unknown', elapsedMin = 1, actionText = '', cfg = {}, nowMs = Date.now() } = {}) {
    const scene = String(hook?.scene || '有事要忙').trim();
    const causeSummary = `约 ${elapsedMin} 分钟前他曾说过「${scene}」`;
    const cleanAct = String(actionText || '在别的渠道有动向').trim().slice(0, 120);
    const saved = repo.upsertNotebookEntry({
      dedupeKey: `lease:${hook?.id || hook?.kind || 'scene'}:${channel}`,
      triggerKind: hook?.kind === 'sleep' ? 'sleep_bust' : 'scene_hook_bust',
      causeSummary,
      observedChannel: channel,
      observedCategory: hook?.kind || 'scene',
      observedApp: channel,
      observedDetail: cleanAct,
      dwellMin: 0,
      idleMin: Math.max(1, Math.round(Number(elapsedMin) || 1)),
      screenshotPath: '',
      status: 'escalated',
      ttlMs: getNotebookTtlMs(cfg),
      nowMs,
    });
    dropState.pendingWakeEntryId = saved?.entry_id || '';
    persistDropState(nowMs);
    onBroadcast('notebook_delta', { action: 'upsert', entry: rowToNotebookObj(saved) });
    return rowToNotebookObj(saved);
  }

  /**
   * 群聊模型语境自判记本子（方案 B）：
   * - 不受 brb 豁免通道拦截，完全由群聊上下文里的模型自主决定是否记下；
   * - mode='later'（默认，秋后算账）：仅静默记入期望本子 noted 态，不消耗独立车道配额，不立刻唤醒私聊；
   * - mode='now'：若 scene_expectation 车道可用则记为 escalated 并返回 wake_private 交由调度器延迟唤醒私聊，
   *   若车道冷却或达上限则自动优雅降级为 noted（秋后算账），零丢失不刷屏。
   */
  function recordGroupModelNote({
    groupKey = '',
    groupName = '',
    noteText = '',
    mode = 'later',
    recentContext = '',
    cfg = {},
    nowMs = Date.now(),
  } = {}) {
    const seCfg = getSeCfg(cfg);
    if (seCfg.mode === 'off') return { ok: false, action: 'none', reason: 'mode_off' };
    const cleanNote = String(noteText || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!cleanNote) return { ok: false, action: 'none', reason: 'empty_note' };

    const wantNow = String(mode || 'later').trim().toLowerCase() === 'now';
    const groupLabel = String(groupName || groupKey || '群聊').trim().slice(0, 40);
    const causeSummary = `在群「${groupLabel}」里亲眼留意到的动向`;
    const cleanCtx = String(recentContext || '').replace(/\s+/g, ' ').trim().slice(0, 260);
    const roomForCtx = Math.max(0, 248 - cleanNote.length);
    const storedDetail = (cleanCtx && roomForCtx >= 16)
      ? `${cleanNote}｜现场：${cleanCtx.slice(0, roomForCtx)}`
      : cleanNote;
    const promptDetail = cleanCtx ? `${cleanNote}（当时群聊片段：${cleanCtx}）` : cleanNote;
    const bucket15m = Math.floor(nowMs / (15 * 60_000));
    const dedupeKey = `group_note:${String(groupKey || groupLabel).slice(0, 48)}:${bucket15m}`;
    const ttlMs = getNotebookTtlMs(cfg);

    let finalAction = 'silent_note';
    let finalStatus = 'noted';
    let downgradeReason = '';
    if (wantNow) {
      const laneCheck = isSceneLaneAvailable(cfg, nowMs);
      if (laneCheck.ok) {
        finalAction = 'wake_private';
        finalStatus = 'escalated';
      } else {
        downgradeReason = `lane_${laneCheck.reason}`;
      }
    }

    const saved = repo.upsertNotebookEntry({
      dedupeKey,
      triggerKind: 'group_context_note',
      causeSummary,
      observedChannel: 'group',
      observedCategory: 'group',
      observedApp: groupLabel,
      observedDetail: storedDetail,
      dwellMin: 0,
      idleMin: 1,
      screenshotPath: '',
      status: finalStatus,
      ttlMs,
      nowMs,
    });
    const entry = rowToNotebookObj(saved);
    if (finalAction === 'wake_private') {
      recordSceneLaneUsed(cfg, nowMs);
      dropState.pendingWakeEntryId = saved?.entry_id || '';
    }
    onBroadcast('notebook_delta', { action: 'upsert', entry });
    return {
      ok: true,
      action: finalAction,
      downgradeReason,
      entry,
      causeSummary,
      observedDetail: promptDetail,
      groupLabel,
    };
  }

  function getDesktopSummary() {
    return { ...lastDesktopSummary };
  }

  function getDropStateSnapshot() {
    return { ...dropState };
  }

  return {
    noteBrbLeaseRegistered,
    noteBrbLeaseExtended,
    onOwnerPrivateMessage,
    onAiPrivateReplySent,
    onExpectationWakeEnded,
    markPendingWakeEntry,
    buildContextLine,
    evaluateDesktopTick,
    evaluateCrossChannelDrop,
    recordExplicitHookNotebook,
    recordGroupModelNote,
    getDesktopSummary,
    getDropStateSnapshot,
  };
}
