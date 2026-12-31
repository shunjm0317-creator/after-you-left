/**
 * 三层防爆实时看屏陪玩与全生态同步中枢 (src/pet/pet-screen-watch.js)
 *
 * 职责（M4）：
 * 1. L0 零成本前台窗口感知（0 Token）：接收 win-watch.exe 上报的前台进程/标题/全屏状态，
 *    经隐私黑名单过滤后生成 <=1 行【主人当前桌面】上下文；
 * 2. L1 隐身差分抓帧 + 旁路视觉提炼（防冲爆 300k 主会话）：
 *    静态帧直接丢弃；已配置 OpenAI 兼容视觉 semanticAux 时写入 10 分钟环形目击日志；
 *    切场/高能事件或手动「看一眼」才按 45~90s 冷却唤醒唯一主人会话 qq:private:<ownerQQ>（pet_only，QQ 静默）；
 * 3. 全生态同步：聚合 NCM 一起听、自驱 v3.0 睡眠状态、companion-state 困意/心情与看屏状态，
 *    低频广播 pet_eco_state 驱动桌宠柔和姿态（绝不使用高频共振抖动）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveCircadianPhase } from '../circadian-phase.js';

export const DEFAULT_PRIVACY_PROCESSES = Object.freeze([]);

export const DEFAULT_PRIVACY_TITLE_KEYWORDS = Object.freeze([]);

export const DEFAULT_SCREEN_WATCH_CONFIG = Object.freeze({
  enabled: false,
  autoPlayOnGameOrFullscreen: true,
  l0ActivityInject: true,
  captureIntervalMs: 8000,
  diffThreshold: 0.085,
  commentCooldownMs: 60000,
  desktopIdleCooldownMs: 420000,
  windowDwellMs: 10000,
  fullscreenLowFps: true,
  fullscreenEdgeDock: true,
  customBlacklist: [],
});

const SIGHTING_MAX_AGE_MS = 10 * 60_000;
const SIGHTING_MAX_ITEMS = 20;
const MAX_STORED_FRAMES = 3;
const LATEST_FRAME_MAX_AGE_MS = 45_000;
const L0_STALE_MS = 10 * 60_000;
const ECO_SYNC_INTERVAL_MS = 10_000;

const VIDEO_RE = /(?:bilibili|哔哩哔哩|b站|youtube|douyin|抖音|iqiyi|爱奇艺|youku|优酷|tencentvideo|腾讯视频|potplayer|vlc|mpv|netflix|twitch|huya|douyu|虎牙|斗鱼)/i;
const MUSIC_RE = /(?:cloudmusic|网易云|spotify|qqmusic|qq音乐|kugou|kuwo|foobar)/i;
const CODE_RE = /(?:^code$|cursor|antigravity|idea64|webstorm|pycharm|devenv|neovim|nvim|windowsterminal|powershell|cmd$)/i;
const BROWSER_RE = /(?:chrome|msedge|edge|firefox|brave|opera|arc|vivaldi)/i;
const GAME_RE = /(?:valorant|league\s*of\s*legends|leagueclient|riotclient|tft|jcc|jkc|金铲铲|mumuplayer|mumu|ldplayer|hd-player|bluestacks|yuanshen|genshin|starrail|zenless|naraka|cs2|csgo|dota2|tslgame|pubg|r5apex|apex|overwatch|deltaforce|三角洲|b1-win64|blackmyth|eldenring|cyberpunk|minecraft|javaw|palworld|monsterhunter|gta5|rdr2|honkai|wuthering|鸣潮|client-win64-shipping|-win64-shipping|hearthstone|炉石|wegame|dnf|crossfire|cfhd|nikke|arknights|明日方舟|bluearchive|英雄联盟|瓦罗兰特|无畏契约|原神|崩坏|绝区零|永劫无间)/i;

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function normalizeScreenWatchConfig(raw = {}, base = DEFAULT_SCREEN_WATCH_CONFIG) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = base && typeof base === 'object' ? base : DEFAULT_SCREEN_WATCH_CONFIG;
  const pickBool = (k, def) => (src[k] !== undefined ? Boolean(src[k]) : (prev[k] !== undefined ? Boolean(prev[k]) : def));
  const rawList = src.customBlacklist !== undefined ? src.customBlacklist : prev.customBlacklist;
  const seen = new Set();
  const customBlacklist = [];
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      const s = String(item || '').trim().slice(0, 48);
      if (!s) continue;
      const low = s.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      customBlacklist.push(s);
      if (customBlacklist.length >= 50) break;
    }
  }
  return {
    enabled: pickBool('enabled', DEFAULT_SCREEN_WATCH_CONFIG.enabled),
    autoPlayOnGameOrFullscreen: pickBool('autoPlayOnGameOrFullscreen', DEFAULT_SCREEN_WATCH_CONFIG.autoPlayOnGameOrFullscreen),
    l0ActivityInject: pickBool('l0ActivityInject', DEFAULT_SCREEN_WATCH_CONFIG.l0ActivityInject),
    captureIntervalMs: Math.round(clampNum(src.captureIntervalMs ?? prev.captureIntervalMs, 4000, 30000, DEFAULT_SCREEN_WATCH_CONFIG.captureIntervalMs)),
    diffThreshold: Math.round(clampNum(src.diffThreshold ?? prev.diffThreshold, 0.02, 0.35, DEFAULT_SCREEN_WATCH_CONFIG.diffThreshold) * 1000) / 1000,
    commentCooldownMs: Math.round(clampNum(src.commentCooldownMs ?? prev.commentCooldownMs, 30000, 300000, DEFAULT_SCREEN_WATCH_CONFIG.commentCooldownMs)),
    desktopIdleCooldownMs: Math.round(clampNum(src.desktopIdleCooldownMs ?? prev.desktopIdleCooldownMs, 120000, 1800000, DEFAULT_SCREEN_WATCH_CONFIG.desktopIdleCooldownMs)),
    windowDwellMs: Math.round(clampNum(src.windowDwellMs ?? prev.windowDwellMs, 3000, 60000, DEFAULT_SCREEN_WATCH_CONFIG.windowDwellMs)),
    fullscreenLowFps: pickBool('fullscreenLowFps', DEFAULT_SCREEN_WATCH_CONFIG.fullscreenLowFps),
    fullscreenEdgeDock: pickBool('fullscreenEdgeDock', DEFAULT_SCREEN_WATCH_CONFIG.fullscreenEdgeDock),
    customBlacklist,
  };
}

export function evaluatePrivacyBlacklist(_fgInfo = {}, _cfg = DEFAULT_SCREEN_WATCH_CONFIG) {
  return { blocked: false, matchedRule: '' };
}

export function isGameOrFullscreenPlayMode(fgInfo = {}) {
  const proc = String(fgInfo?.process || '').trim();
  const title = String(fgInfo?.title || '').trim();
  const fullscreen = Boolean(fgInfo?.fullscreen);
  const isGame = Boolean(
    (proc && GAME_RE.test(proc))
    || (title && GAME_RE.test(title))
    || (fullscreen && proc && !BROWSER_RE.test(proc) && !CODE_RE.test(proc) && !VIDEO_RE.test(`${proc} ${title}`) && !MUSIC_RE.test(`${proc} ${title}`)),
  );
  if (isGame) return { active: true, reason: 'game_process' };
  if (fullscreen) return { active: true, reason: 'fullscreen' };
  return { active: false, reason: 'desktop_idle' };
}

export function classifyForegroundActivity(fgInfo = {}) {
  const proc = String(fgInfo?.process || '').trim();
  const title = String(fgInfo?.title || '').trim();
  const combined = `${proc} ${title}`;
  if (GAME_RE.test(proc) || GAME_RE.test(title)) return 'game';
  if (VIDEO_RE.test(combined)) return 'video';
  if (MUSIC_RE.test(combined)) return 'music';
  if (CODE_RE.test(proc)) return 'code';
  if (fgInfo?.fullscreen && !BROWSER_RE.test(proc)) return 'game';
  if (BROWSER_RE.test(proc)) return 'browser';
  return 'other';
}

function buildCompactAppLabel(processName, title) {
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim();
  const cleanProc = String(processName || '').trim();
  if (cleanTitle) return cleanTitle.slice(0, 64);
  return cleanProc.slice(0, 48);
}

function categoryVerb(category) {
  switch (category) {
    case 'game': return '打游戏';
    case 'video': return '看视频';
    case 'music': return '听歌';
    case 'code': return '写代码';
    case 'browser': return '浏览网页';
    default: return '使用';
  }
}

export function createPetScreenWatch({
  ROOT,
  petManager = null,
  petSessionBridge = null,
  getCompanionState = () => null,
  getAutonomyV3 = () => null,
  getNcmTogether = () => null,
  getSemanticAux = () => null,
  getPerceptionHub = () => null,
  getOwnerKey = () => '',
  getSocialV2State = () => null,
  wakeOwnerSession = null,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  if (!ROOT) throw new Error('createPetScreenWatch 缺少 ROOT');
  const configPath = path.join(ROOT, 'pet-screen-watch.json');
  const framesDir = path.join(ROOT, 'state', 'media-cache');
  const ownedFrameFiles = [];

  let config = normalizeScreenWatchConfig(readJsonSafe(configPath, {}), DEFAULT_SCREEN_WATCH_CONFIG);
  let fg = {
    blocked: false,
    matchedRule: '',
    process: '',
    title: '',
    appLabel: '',
    category: 'other',
    fullscreen: false,
    idleSec: 0,
    isLocked: false,
    startedAt: 0,
    windowStableSince: 0,
    updatedAt: 0,
  };
  let latestCleanFrame = null;
  let sightingLog = [];
  let lastCommentAt = 0;
  let lastInteractionWakeAt = 0;
  let nextDesktopCooldownMs = config.desktopIdleCooldownMs;
  let lastEcoSig = '';
  const pendingSilentWaiters = [];
  const INTERACTION_WAKE_HOLD_MS = 45 * 60_000;
  const OWNER_WAKE_HOLD_MS = 12 * 3600_000;

  function rollDesktopCooldownMs() {
    const base = Math.max(120_000, Number(config.desktopIdleCooldownMs) || 420_000);
    // 在 ±8% 内自然微浮动（约 6.5~7.5 分钟），避免机械卡整点
    const factor = 0.92 + Math.random() * 0.16;
    nextDesktopCooldownMs = Math.round(base * factor);
    return nextDesktopCooldownMs;
  }

  function getPlayModeStatus() {
    const pm = isGameOrFullscreenPlayMode(fg);
    const active = Boolean(pm.active && (config.enabled || config.autoPlayOnGameOrFullscreen));
    const effectiveWatchActive = Boolean(config.enabled || active);
    return {
      playModeActive: active,
      playModeReason: active ? pm.reason : 'desktop_idle',
      effectiveWatchActive,
    };
  }

  function resolveSilentWaiters(frame) {
    while (pendingSilentWaiters.length > 0) {
      const w = pendingSilentWaiters.shift();
      clearTimeout(w.timer);
      try { w.resolve(frame); } catch {}
    }
  }

  function resolveOwnerKeySafe() {
    try {
      if (petSessionBridge?.resolveOwnerKey) return String(petSessionBridge.resolveOwnerKey() || '').trim();
      return String(getOwnerKey() || '').trim();
    } catch {
      return '';
    }
  }

  function isAuxVisionReady() {
    try {
      const aux = getSemanticAux?.();
      const c = aux?.getConfig?.();
      return Boolean(c?.enabled && c?.backend === 'openai-compatible' && c?.openaiBaseUrl && typeof aux?.describeImageWithLlm === 'function');
    } catch {
      return false;
    }
  }

  function pruneFrames() {
    while (ownedFrameFiles.length > MAX_STORED_FRAMES) {
      const old = ownedFrameFiles.shift();
      try { if (old && fs.existsSync(old)) fs.unlinkSync(old); } catch {}
    }
  }

  function pruneSightings(ts = now()) {
    sightingLog = sightingLog.filter((item) => ts - item.ts <= SIGHTING_MAX_AGE_MS);
    if (sightingLog.length > SIGHTING_MAX_ITEMS) {
      sightingLog = sightingLog.slice(-SIGHTING_MAX_ITEMS);
    }
  }

  function noteInteractionWake(ts = now()) {
    const t = Number.isFinite(Number(ts)) ? Number(ts) : now();
    if (t > lastInteractionWakeAt) lastInteractionWakeAt = t;
    syncEcosystem(false, t);
    return lastInteractionWakeAt;
  }

  function getEcosystemSnapshot(ts = now()) {
    let ncmRoom = null;
    try { ncmRoom = getNcmTogether?.()?.getState?.()?.room || null; } catch {}
    let isUnifiedSleep = false;
    try { isUnifiedSleep = Boolean(getAutonomyV3?.()?.isInUnifiedSleep?.(ts)); } catch {}

    // 读取唯一主人会话的真实起床/聊天/休眠状态，避免在 00:30~07:30 挂钟窗口内无视主人刚在 QQ 聊天或喊起床的事实
    let ownerSt = null;
    try {
      const ok = resolveOwnerKeySafe();
      ownerSt = ok ? (getSocialV2State?.(ok) || null) : null;
    } catch {}
    const ownerOp = ownerSt?.ownerProactive || null;
    const opWokeAt = Number(ownerOp?.lastWokeUpAt) || 0;
    const opSleepAt = Number(ownerOp?.sleepEnteredAt) || 0;
    const opLastChatAt = Math.max(
      Number(ownerOp?.lastChatTime) || 0,
      Number(ownerSt?.lastIncomingAt) || 0,
      Number(ownerSt?.lastAiReplyAt) || 0,
      Number(ownerSt?.lastActionAt) || 0,
    );
    const ownerExplicitSleeping = Boolean(ownerOp?.isSleeping ?? ownerOp?.sleeping);
    const ownerWokeRecently = Boolean(!ownerExplicitSleeping && opWokeAt > 0 && opWokeAt >= opSleepAt && (ts - opWokeAt) < OWNER_WAKE_HOLD_MS);
    const qqChattedRecently = Boolean(!ownerExplicitSleeping && opLastChatAt > 0 && (ts - opLastChatAt) < INTERACTION_WAKE_HOLD_MS);

    const circCtx = {
      isSleeping: ownerExplicitSleeping,
      lastWokeUpAt: opWokeAt || (qqChattedRecently ? opLastChatAt : 0),
      awakeGuardActive: ownerWokeRecently || qqChattedRecently,
    };
    let circObj = null;
    try {
      circObj = resolveCircadianPhase(ts, circCtx);
    } catch {}

    const circPhase = String(circObj?.phase || 'awake').toLowerCase();
    const drowsiness = Number(circObj?.drowsiness) || 0;
    const moodKey = 'calm';
    const moodLabel = '平静自然';
    const ncmPlaying = Boolean(ncmRoom?.active && ncmRoom?.playing);
    const pm = getPlayModeStatus();
    const screenWatching = Boolean(pm.effectiveWatchActive && !fg.blocked);

    // 互动即醒：近期有桌面触碰/语音/快聊/QQ对话、刚喊起床、或正在游戏/全屏陪玩时，立刻保持清醒睁眼
    const interactionAwake = Boolean(
      (lastInteractionWakeAt > 0 && (ts - lastInteractionWakeAt) < INTERACTION_WAKE_HOLD_MS)
      || ownerWokeRecently
      || qqChattedRecently
      || pm.playModeActive,
    );

    let ecoMode = 'normal';
    if (!interactionAwake && (isUnifiedSleep || circPhase === 'sleeping')) ecoMode = 'sleeping';
    else if (!interactionAwake && (circPhase === 'drowsy' || moodKey === 'sleepy' || drowsiness >= 0.55)) ecoMode = 'drowsy';
    else if (ncmPlaying) ecoMode = 'listening_music';
    else if (screenWatching && (fg.category === 'game' || fg.category === 'video')) ecoMode = 'watching_screen';

    return {
      ecoMode,
      interactionAwake,
      ncm: {
        active: Boolean(ncmRoom?.active),
        playing: ncmPlaying,
        name: String(ncmRoom?.name || ''),
        artist: String(ncmRoom?.artist || ''),
      },
      circadianPhase: interactionAwake && circPhase === 'sleeping' ? 'awake' : circPhase,
      drowsiness: interactionAwake ? 0 : (Math.round(drowsiness * 100) / 100),
      moodKey,
      moodLabel,
      screenWatching,
      privacyBlocked: Boolean(fg.blocked),
      fullscreen: Boolean(fg.fullscreen),
      appCategory: fg.blocked ? 'other' : fg.category,
      appLabel: fg.blocked ? '' : fg.appLabel,
      ts,
    };
  }

  function syncEcosystem(force = false, ts = now()) {
    const eco = getEcosystemSnapshot(ts);
    const sig = `${eco.ecoMode}|${eco.ncm.playing ? eco.ncm.name : ''}|${eco.circadianPhase}|${eco.moodKey}|${eco.screenWatching ? 1 : 0}|${eco.privacyBlocked ? 1 : 0}|${eco.fullscreen ? 1 : 0}|${eco.appLabel}`;
    if (force || sig !== lastEcoSig) {
      lastEcoSig = sig;
      petManager?.broadcast?.('pet_eco_state', eco);
    }
    return eco;
  }

  function getPublicSnapshot(ts = now()) {
    pruneSightings(ts);
    const elapsedMin = (!fg.blocked && fg.startedAt > 0)
      ? Math.max(0, Math.floor((ts - fg.startedAt) / 60_000))
      : 0;
    const pm = getPlayModeStatus();
    const dwellElapsedMs = fg.windowStableSince > 0 ? Math.max(0, ts - fg.windowStableSince) : 0;
    return {
      config: { ...config, customBlacklist: [...config.customBlacklist] },
      playModeActive: pm.playModeActive,
      playModeReason: pm.playModeReason,
      effectiveWatchActive: pm.effectiveWatchActive,
      dwellSatisfied: fg.windowStableSince === 0 || dwellElapsedMs >= config.windowDwellMs,
      foreground: {
        blocked: fg.blocked,
        matchedRule: fg.matchedRule,
        process: fg.process,
        category: fg.blocked ? 'other' : fg.category,
        appLabel: fg.blocked ? '' : fg.appLabel,
        fullscreen: fg.blocked ? false : fg.fullscreen,
        elapsedMin,
        windowStableSince: fg.windowStableSince,
        updatedAt: fg.updatedAt,
      },
      auxVisionReady: isAuxVisionReady(),
      sightingLog: sightingLog.slice(-5),
      lastCommentAt,
      eco: getEcosystemSnapshot(ts),
    };
  }

  function broadcastScreenStatus(ts = now()) {
    const snap = getPublicSnapshot(ts);
    petManager?.broadcast?.('pet_screen_status', snap);
    syncEcosystem(true, ts);
    return snap;
  }

  function updateConfig(patch = {}) {
    config = normalizeScreenWatchConfig(patch, config);
    writeJsonAtomic(configPath, config);
    // 更新黑名单后立刻重新校验当前前台窗口
    if (fg.process || fg.title) {
      const check = evaluatePrivacyBlacklist(fg, config);
      if (check.blocked) {
        fg = {
          blocked: true,
          matchedRule: check.matchedRule,
          process: '',
          title: '',
          appLabel: '',
          category: 'other',
          fullscreen: false,
          startedAt: 0,
          updatedAt: now(),
        };
        latestCleanFrame = null;
      }
    }
    return broadcastScreenStatus(now());
  }

  function reportForeground(input = {}) {
    const ts = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : now();
    const rawProc = String(input.process || '').trim().slice(0, 80);
    const rawTitle = String(input.title || '').trim().slice(0, 180);
    const fullscreen = Boolean(input.fullscreen);
    const idleSec = Number.isFinite(Number(input.idleSec)) ? Math.max(0, Math.round(Number(input.idleSec))) : fg.idleSec;
    const isLocked = Boolean(input.isLocked || /(?:lockapp|logonui|screensaver)/i.test(`${rawProc} ${rawTitle}`));

    const hub = getPerceptionHub?.();
    const check = hub?.evaluatePrivacyBlacklist
      ? hub.evaluatePrivacyBlacklist({ process: rawProc, title: rawTitle })
      : evaluatePrivacyBlacklist({ process: rawProc, title: rawTitle }, config);
    if (check.blocked) {
      fg = {
        blocked: true,
        matchedRule: check.matchedRule,
        process: '',
        title: '',
        appLabel: '',
        category: 'other',
        fullscreen: false,
        startedAt: 0,
        updatedAt: ts,
      };
      latestCleanFrame = null;
      return broadcastScreenStatus(ts);
    }

    const appLabel = buildCompactAppLabel(rawProc, rawTitle);
    const category = classifyForegroundActivity({ process: rawProc, title: rawTitle, fullscreen });
    const sameApp = !fg.blocked && fg.process === rawProc && fg.title === rawTitle;
    const sameProc = !fg.blocked && fg.process.toLowerCase() === rawProc.toLowerCase()
      && (!BROWSER_RE.test(rawProc) || fg.category === category);
    fg = {
      blocked: false,
      matchedRule: '',
      process: rawProc,
      title: rawTitle,
      appLabel,
      category,
      fullscreen,
      idleSec,
      isLocked,
      startedAt: sameApp && fg.startedAt > 0 ? fg.startedAt : ts,
      windowStableSince: sameProc && fg.windowStableSince > 0 ? fg.windowStableSince : ts,
      updatedAt: ts,
    };
    if (input.heartbeat && sameApp) {
      return getPublicSnapshot(ts);
    }
    return broadcastScreenStatus(ts);
  }

  function getForegroundStateForExpectation(ts = now(), { skipHub = false } = {}) {
    if (!skipHub) {
      const hub = getPerceptionHub?.();
      const hubFg = hub?.getForegroundSnapshot?.(ts, { allowPetFallback: false });
      if (hubFg && hubFg.online && hubFg.source === 'perception_hub') {
        return hubFg;
      }
    }
    return {
      online: Boolean(petManager?.isOnline?.() || (fg.updatedAt > 0 && (ts - fg.updatedAt) <= L0_STALE_MS)),
      process: fg.process,
      title: fg.title,
      appLabel: fg.appLabel,
      category: fg.category,
      fullscreen: fg.fullscreen,
      idleSec: fg.idleSec,
      isLocked: fg.isLocked,
      startedAt: fg.startedAt,
      windowStableSince: fg.windowStableSince,
      updatedAt: fg.updatedAt,
    };
  }

  function buildL0PromptLine(ts = now()) {
    const pm = getPlayModeStatus();
    if (!pm.effectiveWatchActive || !config.l0ActivityInject) return '';
    if (fg.blocked || !fg.appLabel) return '';
    if (!fg.updatedAt || (ts - fg.updatedAt) > L0_STALE_MS) return '';
    const mins = Math.max(1, Math.floor((ts - (fg.startedAt || fg.updatedAt)) / 60_000));
    const verb = categoryVerb(fg.category);
    return `【主人当前桌面】正在${verb}「${fg.appLabel}」（约 ${mins} 分钟${fg.fullscreen ? '，全屏中' : ''}）`;
  }

  function getLatestCleanFrame(ts = now()) {
    if (fg.blocked || !latestCleanFrame) return null;
    if ((ts - latestCleanFrame.ts) > LATEST_FRAME_MAX_AGE_MS) return null;
    if (!fs.existsSync(latestCleanFrame.filePath)) return null;
    return { ...latestCleanFrame };
  }

  async function captureFreshFrameForInput(timeoutMs = 2400, opts = {}) {
    const forceFresh = Boolean(opts?.forceFresh);
    const cached = getLatestCleanFrame(now());
    if (!forceFresh && cached && (now() - cached.ts) <= 2500) return cached;
    if (!petManager?.isOnline?.()) return cached;
    const cmdRes = petManager?.sendCommand?.({ action: 'capture_screen_once', trigger: 'silent_cache' });
    if (!cmdRes?.ok || !cmdRes.deliveredClients) return cached;
    return new Promise((resolve) => {
      const waitMs = Math.max(500, Math.min(5000, Number(timeoutMs) || 2400));
      const entry = { resolve: null, timer: null };
      entry.resolve = (frame) => resolve(frame || getLatestCleanFrame(now()));
      entry.timer = setTimeout(() => {
        const idx = pendingSilentWaiters.indexOf(entry);
        if (idx >= 0) pendingSilentWaiters.splice(idx, 1);
        resolve(getLatestCleanFrame(now()));
      }, waitMs);
      entry.timer.unref?.();
      pendingSilentWaiters.push(entry);
    });
  }

  function buildScreenPromptBody({ filePath, note = '', isCollage = false, frameCount = 1, blackFrame = false, recentSightings = [], isDesktopOptional = false }) {
    const lines = [];
    if (fg.appLabel) {
      lines.push(`当前窗口：${categoryVerb(fg.category)}「${fg.appLabel}」${fg.fullscreen ? '（全屏）' : ''}`);
    }
    if (note) lines.push(`主人附言：${String(note).trim().slice(0, 120)}`);
    if (recentSightings.length > 0) {
      lines.push(`近期目击摘要：${recentSightings.map((s) => s.caption).join('；')}`);
    }
    if (isDesktopOptional) {
      lines.push('【可选瞥一眼（非强制）】你此刻在桌面上陪着主人，完全可以自己选择要不要看这一下屏幕、要不要搭话：如果感兴趣想随口聊一两句，再调用 read_file 查看画面；如果此刻不想打扰或没什么想说的，完全可以不看也不开口，直接输出 <cat-silent/> 或单个句号「。」安静陪着即可，绝不强求每次都看。');
    }
    if (blackFrame) {
      lines.push(`当前屏幕画面文件：${filePath}（系统检测到全屏画面纯黑，极可能是游戏处于独占全屏或反作弊拦截；请直接坦诚告诉主人看不到画面，并提醒把游戏显示模式改成「无边框全屏」）。`);
    } else if (isCollage && frameCount >= 2) {
      lines.push(`当前 720p 多帧过程拼图（${frameCount} 帧）：${filePath}（${isDesktopOptional ? '若想看可调用 read_file 查看；' : '请先调用 read_file 查看；'}上方小格为几秒前画面、下方最大格「此刻最新」为刚刚拍下的最新画面，请结合时间变化看清战局再开口）。`);
    } else {
      lines.push(`当前 720p 屏幕画面文件：${filePath}（${isDesktopOptional ? '若想看可调用 read_file 查看' : '请先调用 read_file 查看画面内容再开口'}）。`);
    }
    if (!isDesktopOptional) {
      lines.push('请像陪在身边的伴侣一样简短自然吐槽、夸奖或接梗一两句，不要写成解说员或长段汇报。');
    }
    lines.push('【偏好自动养成】不要把每一局流水账都存记忆；只有当你反复观察到主人稳定的长期偏好（如常玩的游戏、金铲铲常追的羁绊/打法风格、爱看的题材或经典名场面）时，才顺手调用 qq_shared_memory_add 沉淀 1 条精炼偏好记忆。');
    return lines.join('\n');
  }

  /**
   * 方案 B + 防切窗串台：
   * - 自动看屏排队期间若主人已经切到别的软件，或当前窗口停留不足 windowDwellMs（10s），直接作废本次过时吐槽；
   * - 若画面仍在同一窗口但已超过 2.2s，思考前现拍最新过程拼图。
   */
  async function refreshPendingStateBeforeWake(st, reason) {
    if (!st || !petManager?.isOnline?.()) return { cancelWake: false };
    const curNow = now();
    if (reason === 'pet_voice' || reason === 'pet_chat') {
      const ev = st._pendingPetInput;
      if (!ev) return { cancelWake: false };
      const shouldRefresh = reason === 'pet_voice' || Boolean(ev.screenFramePath);
      if (!shouldRefresh) return { cancelWake: false };
      const frameAge = curNow - (Number(ev.frameCapturedAt || ev.at) || 0);
      if (ev.screenFramePath && frameAge <= 2200) return { cancelWake: false };
      const fresh = await captureFreshFrameForInput(1800, { forceFresh: true });
      if (fresh?.filePath) {
        ev.screenFramePath = fresh.filePath;
        ev.frameCapturedAt = fresh.ts;
        ev.isCollage = Boolean(fresh.isCollage);
        ev.frameCount = Number(fresh.frameCount) || 1;
        ev.blackFrame = Boolean(fresh.blackFrame);
      }
      return { cancelWake: false };
    }
    if (reason === 'pet_screen_watch') {
      const ev = st._pendingPetScreen;
      if (!ev) return { cancelWake: false };
      if (ev.trigger === 'auto') {
        const procChanged = Boolean(ev.process && fg.process && ev.process.toLowerCase() !== fg.process.toLowerCase());
        const dwellShort = fg.windowStableSince > 0 && (curNow - fg.windowStableSince) < config.windowDwellMs;
        if (procChanged || dwellShort) {
          st._pendingPetScreen = null;
          log(`[pet-screen] 取消过时自动看屏（窗口已切换或停留不足 ${Math.round(config.windowDwellMs / 1000)}s）`);
          return { cancelWake: true, reason: procChanged ? 'window_switched' : 'dwell_short' };
        }
      }
      const frameAge = curNow - (Number(ev.at) || 0);
      if (frameAge <= 2500) return { cancelWake: false };
      const fresh = await captureFreshFrameForInput(1800, { forceFresh: true });
      if (fresh?.filePath) {
        ev.framePath = fresh.filePath;
        ev.at = fresh.ts;
        ev.isCollage = Boolean(fresh.isCollage);
        ev.frameCount = Number(fresh.frameCount) || 1;
        ev.blackFrame = Boolean(fresh.blackFrame);
        ev.promptBody = buildScreenPromptBody({
          filePath: fresh.filePath,
          note: ev.note || '',
          isCollage: ev.isCollage,
          frameCount: ev.frameCount,
          blackFrame: ev.blackFrame,
          recentSightings: ev.recentSightings || [],
          isDesktopOptional: Boolean(ev.isDesktopOptional),
        });
      }
    }
    return { cancelWake: false };
  }

  function requestManualPeek(note = '') {
    if (fg.blocked) {
      return { ok: false, blocked: true, error: '当前命中隐私黑名单，已自动闭眼停拍' };
    }
    const cleanNote = String(note || '').trim().slice(0, 120);
    const cmdRes = petManager?.sendCommand?.({ action: 'capture_screen_once', note: cleanNote });
    if (!cmdRes?.ok) return { ok: false, error: cmdRes?.error || '下发抓屏指令失败' };
    return { ok: true, deliveredClients: cmdRes.deliveredClients || 0 };
  }

  async function submitScreenFrame({
    imageBase64 = '',
    mimeType = 'image/jpeg',
    diffScore = 0,
    sceneChanged = false,
    trigger = 'auto',
    note = '',
    isCollage = false,
    frameCount = 1,
    blackFrame = false,
    nowMs = undefined,
  } = {}) {
    const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : now();
    const hub = getPerceptionHub?.();
    if (fg.blocked || hub?.getForegroundSnapshot?.(ts)?.privacyBlocked) {
      return { ok: false, blocked: true, reason: 'privacy_blacklist', matchedRule: fg.matchedRule };
    }
    const isManual = trigger === 'manual';
    const isSilentCache = trigger === 'silent_cache';
    // 跨通道情绪氛围保护锁（Axiom 10）：QQ 发出情绪关怀后 8 分钟内静音桌宠随机 auto 吐槽，绝不拦截主人主动交互
    if (!isManual && !isSilentCache && hub?.isPetAutoCommentMuted?.(ts)) {
      return { ok: true, action: 'muted_by_emotional_guard' };
    }
    const pm = getPlayModeStatus();
    if (!pm.effectiveWatchActive && !isManual && !isSilentCache) {
      return { ok: false, disabled: true };
    }
    // 10 秒窗口停留防抖：频繁切窗路过（如扫一眼 QQ/AGY 几秒又切回抖音）直接忽略，绝不串台吐槽旧窗口
    if (!isManual && !isSilentCache && fg.windowStableSince > 0 && (ts - fg.windowStableSince) < config.windowDwellMs) {
      return {
        ok: true,
        action: 'dwell_wait',
        dwellRemainingMs: Math.max(0, config.windowDwellMs - (ts - fg.windowStableSince)),
      };
    }
    const score = clampNum(diffScore, 0, 1, 0);
    if (!isManual && !isSilentCache && score < config.diffThreshold && !sceneChanged) {
      return { ok: true, action: 'dropped_static' };
    }

    const cleanB64 = String(imageBase64 || '').replace(/^data:image\/[a-z+]+;base64,/i, '').trim();
    if (!cleanB64) return { ok: false, error: '图像数据为空' };
    let buf;
    try {
      buf = Buffer.from(cleanB64, 'base64');
    } catch {
      return { ok: false, error: '无效图像编码' };
    }
    if (!buf || buf.length < 100 || buf.length > 6 * 1024 * 1024) {
      return { ok: false, error: `图像大小异常 (${buf?.length || 0} bytes)` };
    }

    fs.mkdirSync(framesDir, { recursive: true });
    const ext = /png/i.test(mimeType) ? '.png' : (/webp/i.test(mimeType) ? '.webp' : '.jpg');
    // 文件名严格对齐 guard-hook.mjs 的 ALLOWED_NATIVE_MEDIA_FILE_RE（state/media-cache/img_<hex>.<ext>）
    const filePath = path.join(framesDir, `img_${crypto.randomBytes(12).toString('hex')}${ext}`);
    fs.writeFileSync(filePath, buf);
    ownedFrameFiles.push(filePath);
    pruneFrames();
    latestCleanFrame = {
      filePath,
      ts,
      appLabel: fg.appLabel,
      isCollage: Boolean(isCollage),
      frameCount: Math.max(1, Number(frameCount) || 1),
      blackFrame: Boolean(blackFrame),
    };
    resolveSilentWaiters({ ...latestCleanFrame });
    if (isSilentCache) {
      return { ok: true, action: 'cached', framePath: filePath };
    }

    pruneSightings(ts);
    let caption = '';
    if (isAuxVisionReady()) {
      try {
        const aux = getSemanticAux?.();
        caption = String((await aux.describeImageWithLlm({
          base64Data: cleanB64,
          mimeType,
          sender: '主人屏幕',
          contextText: fg.appLabel || fg.category,
          timeoutMs: 8000,
        })) || '').trim().slice(0, 90);
        if (caption) {
          sightingLog.push({ ts, caption, appLabel: fg.appLabel, diffScore: Math.round(score * 1000) / 1000 });
          pruneSightings(ts);
        }
      } catch (err) {
        log(`[pet-screen] 旁路视觉摘要失败（忽略不阻塞）: ${err?.message || err}`);
      }
    }

    const inPlayMode = pm.playModeActive;
    const requiredCooldownMs = inPlayMode ? config.commentCooldownMs : nextDesktopCooldownMs;
    const highEvent = Boolean(sceneChanged) || score >= Math.max(config.diffThreshold * 1.45, 0.14);
    const cooldownReady = lastCommentAt === 0
      ? (inPlayMode || (fg.windowStableSince > 0 ? (ts - fg.windowStableSince) >= requiredCooldownMs : true))
      : (ts - lastCommentAt) >= requiredCooldownMs;
    if (!isManual && (!highEvent || !cooldownReady)) {
      petManager?.broadcast?.('pet_screen_status', getPublicSnapshot(ts));
      return {
        ok: true,
        action: caption ? 'logged_sighting' : 'cooldown_wait',
        mode: inPlayMode ? 'play_mode' : 'desktop_idle',
        caption,
        sightingCount: sightingLog.length,
        framePath: filePath,
      };
    }

    const ownerKey = resolveOwnerKeySafe();
    const st = ownerKey ? getSocialV2State?.(ownerKey) : null;
    if (!ownerKey || !st || typeof wakeOwnerSession !== 'function') {
      return { ok: false, error: '唯一主人会话未就绪' };
    }

    const isDesktopOptional = !isManual && !inPlayMode;
    const recentSightings = sightingLog.slice(-3);
    const promptBody = buildScreenPromptBody({
      filePath,
      note,
      isCollage: Boolean(isCollage),
      frameCount: Math.max(1, Number(frameCount) || 1),
      blackFrame: Boolean(blackFrame),
      recentSightings,
      isDesktopOptional,
    });

    st._pendingPetScreen = {
      framePath: filePath,
      trigger: isManual ? 'manual' : 'auto',
      note: String(note || '').trim().slice(0, 120),
      process: fg.process,
      appLabel: fg.appLabel,
      category: fg.category,
      fullscreen: fg.fullscreen,
      isDesktopOptional,
      isCollage: Boolean(isCollage),
      frameCount: Math.max(1, Number(frameCount) || 1),
      blackFrame: Boolean(blackFrame),
      recentSightings,
      promptBody,
      at: ts,
    };

    lastCommentAt = ts;
    if (!inPlayMode) rollDesktopCooldownMs();
    petManager?.broadcast?.('pet_screen_status', getPublicSnapshot(ts));
    void Promise.resolve(wakeOwnerSession(ownerKey, 'pet_screen_watch')).catch((err) => {
      log(`[pet-screen] 唤醒主人会话失败: ${err?.message || err}`);
    });
    return { ok: true, action: 'woke', ownerKey, framePath: filePath, caption };
  }

  const ecoTimer = setInterval(() => {
    try { syncEcosystem(false, now()); } catch {}
  }, ECO_SYNC_INTERVAL_MS);
  ecoTimer.unref?.();

  function shutdown() {
    clearInterval(ecoTimer);
    resolveSilentWaiters(null);
  }

  return {
    configPath,
    framesDir,
    getConfig: () => ({ ...config, customBlacklist: [...config.customBlacklist] }),
    updateConfig,
    reportForeground,
    getForegroundStateForExpectation,
    buildL0PromptLine,
    submitScreenFrame,
    getLatestCleanFrame,
    captureFreshFrameForInput,
    refreshPendingStateBeforeWake,
    requestManualPeek,
    noteInteractionWake,
    getEcosystemSnapshot,
    syncEcosystem,
    getPublicSnapshot,
    shutdown,
  };
}
