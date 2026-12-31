/**
 * 全局电脑活动感知器与原生按需截屏宿主 (src/perception/pc-activity-watcher.js)
 *
 * 严格遵循蓝图 §2.2 与 12 条公理：
 * 1. 零 Live2D 依赖：直接由主插件 Node 进程托管单实例 win-watch.exe v2.0（父进程退出立即自毁，0 孤儿）；
 * 2. 隐私黑名单严格 Opt-in：所有预置开关（密码管理器 / 金融网银 / 浏览器无痕）默认全部关闭，
 *    仅在用户主动开启预置或填写自定义关键词时 100% 真生效（闭眼、清标题、拒截屏、时长记 private_masked）；
 * 3. 0-Token 时长与行为异常轨迹聚合：
 *    - 每 15s 心跳/切窗将脱敏时长累加进 world_end_device_usage_hourly(device_type='pc')；
 *    - 滚动 3 小时切换环零成本识别 restless_switching / deep_grind / late_night_active 三类高价值弱信号；
 * 4. 原生按需单帧截屏：仅在显式调用时发 stdin 指令，平时 0 截屏 0 显卡占用，
 *    落盘路径严格匹配 guard-hook.mjs 的 state/media-cache/img_<24hex>.jpg 白名单。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const DEFAULT_PC_PERCEPTION_CONFIG = Object.freeze({
  enabled: false,
  allowNativeCapture: false,
  trackAppUsage: true,
  feedCircadian: true,
  privacyBlacklist: Object.freeze({
    enabled: false,
    blockPasswordManagers: false,
    blockBankingAndPayment: false,
    blockIncognitoBrowser: false,
    customKeywords: Object.freeze([]),
  }),
});

const PASSWORD_MANAGER_RE = /(?:1password|bitwarden|keepass|lastpass|dashlane|enpass|roboform|proton\s*pass|密码管理|钥匙串|credential)/i;
const BANKING_PAYMENT_RE = /(?:alipay|支付宝|微信支付|网银|网上银行|招商银行|工商银行|建设银行|农业银行|中国银行|交通银行|中信银行|浦发银行|paypal|stripe|证券|同花顺|东方财富|binance|coinbase|okx|metamask|收银台|转账|付款)/i;
const INCOGNITO_RE = /(?:inprivate|incognito|无痕浏览|无痕模式|隐私浏览|隐私窗口|private\s*browsing)/i;

const VIDEO_RE = /(?:bilibili|哔哩哔哩|b站|youtube|douyin|抖音|iqiyi|爱奇艺|youku|优酷|tencentvideo|腾讯视频|potplayer|vlc|mpv|netflix|twitch|huya|douyu|虎牙|斗鱼)/i;
const MUSIC_RE = /(?:cloudmusic|网易云|spotify|qqmusic|qq音乐|kugou|kuwo|foobar)/i;
const CODE_RE = /(?:^code$|cursor|antigravity|idea64|webstorm|pycharm|devenv|neovim|nvim|windowsterminal|powershell|cmd$|workbuddy|wezterm|alacritty)/i;
const WORK_DOC_RE = /(?:wps|winword|excel|powerpnt|notion|obsidian|feishu|飞书|dingtalk|钉钉|slack|figma|blender|photoshop|premiere|afterfx)/i;
const BROWSER_RE = /(?:chrome|msedge|edge|firefox|brave|opera|arc|vivaldi)/i;
const CHAT_RE = /(?:^wechat$|weixin|微信|^qq$|qqnt|^tim$|telegram|discord)/i;
const GAME_RE = /(?:valorant|league\s*of\s*legends|leagueclient|riotclient|tft|jcc|jkc|金铲铲|mumuplayer|mumu|ldplayer|hd-player|bluestacks|yuanshen|genshin|starrail|zenless|naraka|cs2|csgo|dota2|tslgame|pubg|r5apex|apex|overwatch|deltaforce|三角洲|b1-win64|blackmyth|eldenring|cyberpunk|minecraft|javaw|palworld|monsterhunter|gta5|rdr2|honkai|wuthering|鸣潮|-win64-shipping|hearthstone|炉石|wegame|dnf|crossfire|cfhd|nikke|arknights|明日方舟|bluearchive|英雄联盟|瓦罗兰特|无畏契约|原神|崩坏|绝区零|永劫无间)/i;
const LOCK_RE = /(?:lockapp|logonui|screensaver|\.scr$)/i;

const RING_WINDOW_MS = 3 * 3_600_000;
const STALE_FG_MS = 10 * 60_000;
const MAX_OWNED_NATIVE_FRAMES = 6;

export function normalizePcPerceptionConfig(raw = {}, prev = DEFAULT_PC_PERCEPTION_CONFIG) {
  const base = (prev && typeof prev === 'object') ? { ...DEFAULT_PC_PERCEPTION_CONFIG, ...prev } : { ...DEFAULT_PC_PERCEPTION_CONFIG };
  const baseBl = (base.privacyBlacklist && typeof base.privacyBlacklist === 'object')
    ? { ...DEFAULT_PC_PERCEPTION_CONFIG.privacyBlacklist, ...base.privacyBlacklist }
    : { ...DEFAULT_PC_PERCEPTION_CONFIG.privacyBlacklist };
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const srcBl = (src.privacyBlacklist && typeof src.privacyBlacklist === 'object' && !Array.isArray(src.privacyBlacklist))
    ? src.privacyBlacklist
    : {};

  const rawCustom = srcBl.customKeywords !== undefined ? srcBl.customKeywords : baseBl.customKeywords;
  const customKeywords = [];
  const seen = new Set();
  if (Array.isArray(rawCustom)) {
    for (const item of rawCustom) {
      const s = String(item || '').trim().slice(0, 48);
      if (!s) continue;
      const low = s.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      customKeywords.push(s);
      if (customKeywords.length >= 60) break;
    }
  }

  return {
    enabled: src.enabled !== undefined ? src.enabled === true : base.enabled === true,
    allowNativeCapture: src.allowNativeCapture !== undefined ? src.allowNativeCapture === true : base.allowNativeCapture === true,
    trackAppUsage: src.trackAppUsage !== undefined ? src.trackAppUsage !== false : base.trackAppUsage !== false,
    feedCircadian: src.feedCircadian !== undefined ? src.feedCircadian !== false : base.feedCircadian !== false,
    privacyBlacklist: {
      enabled: srcBl.enabled !== undefined ? srcBl.enabled === true : baseBl.enabled === true,
      blockPasswordManagers: srcBl.blockPasswordManagers !== undefined ? srcBl.blockPasswordManagers === true : baseBl.blockPasswordManagers === true,
      blockBankingAndPayment: srcBl.blockBankingAndPayment !== undefined ? srcBl.blockBankingAndPayment === true : baseBl.blockBankingAndPayment === true,
      blockIncognitoBrowser: srcBl.blockIncognitoBrowser !== undefined ? srcBl.blockIncognitoBrowser === true : baseBl.blockIncognitoBrowser === true,
      customKeywords,
    },
  };
}

/**
 * 严格按需开启（Opt-in）的隐私黑名单判定函数：
 * - 当 privacyBlacklist.enabled !== true 且 customKeywords 为空时，直接放行绝不自作主张拦截；
 * - 一旦开启某预置开关或填写自定义关键词，大小写不敏感真实生效。
 */
export function evaluatePrivacyBlacklist(fgInfo = {}, pcCfg = DEFAULT_PC_PERCEPTION_CONFIG) {
  const bl = pcCfg?.privacyBlacklist || {};
  const customList = Array.isArray(bl.customKeywords) ? bl.customKeywords : [];
  const anyPreset = Boolean(
    bl.enabled === true && (bl.blockPasswordManagers || bl.blockBankingAndPayment || bl.blockIncognitoBrowser),
  );
  if (!anyPreset && customList.length === 0) {
    return { blocked: false, matchedRule: '' };
  }

  const proc = String(fgInfo?.process || '').trim();
  const title = String(fgInfo?.title || '').trim();
  const combined = `${proc} ${title}`;
  if (!combined.trim()) return { blocked: false, matchedRule: '' };

  if (bl.enabled === true) {
    if (bl.blockPasswordManagers && PASSWORD_MANAGER_RE.test(combined)) {
      return { blocked: true, matchedRule: 'preset:password_manager' };
    }
    if (bl.blockBankingAndPayment && BANKING_PAYMENT_RE.test(combined)) {
      return { blocked: true, matchedRule: 'preset:banking_payment' };
    }
    if (bl.blockIncognitoBrowser && INCOGNITO_RE.test(combined)) {
      return { blocked: true, matchedRule: 'preset:incognito' };
    }
  }

  const low = combined.toLowerCase();
  for (const kw of customList) {
    const k = String(kw || '').trim().toLowerCase();
    if (k && low.includes(k)) {
      return { blocked: true, matchedRule: `custom:${kw}` };
    }
  }
  return { blocked: false, matchedRule: '' };
}

export function classifyPcCategory(fgInfo = {}) {
  const proc = String(fgInfo?.process || '').trim();
  const title = String(fgInfo?.title || '').trim();
  const combined = `${proc} ${title}`;
  if (fgInfo?.isLocked || LOCK_RE.test(proc) || LOCK_RE.test(title)) return 'lock';
  if (GAME_RE.test(proc) || GAME_RE.test(title)) return 'game';
  if (VIDEO_RE.test(combined)) return 'video';
  if (MUSIC_RE.test(combined)) return 'music';
  if (CODE_RE.test(proc)) return 'code';
  if (WORK_DOC_RE.test(proc) || WORK_DOC_RE.test(title)) return 'work';
  if (CHAT_RE.test(proc)) return 'chat';
  if (fgInfo?.fullscreen && !BROWSER_RE.test(proc)) return 'game';
  if (BROWSER_RE.test(proc)) return 'browser';
  return 'other';
}

export function createPcActivityWatcher({
  ROOT,
  CODE_ROOT = '',
  getConfig = () => DEFAULT_PC_PERCEPTION_CONFIG,
  getCircadianStatus = () => null,
  onUsageDelta = () => {},
  onCircadianActivity = () => {},
  onForegroundChanged = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const baseCodeRoot = CODE_ROOT || ROOT;
  const exePath = path.join(baseCodeRoot, 'desktop', 'bin', 'win-watch.exe');
  const mediaCacheDir = path.join(ROOT, 'state', 'media-cache');

  let child = null;
  let stdoutBuf = '';
  let restartTimer = null;
  let stopping = false;
  let lastUsageTickMs = 0;
  let lastCircadianPingMs = 0;
  const ownedFrames = [];
  const pendingCaptures = new Map(); // reqId -> { resolve, timer, outPath }

  // 滚动 3h 行为切换环：[{ ts, proc, category, dwellMs }]
  const switchRing = [];
  let continuousWorkSinceMs = 0;

  let state = {
    running: false,
    exeExists: fs.existsSync(exePath),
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

  function pruneRing(nowMs) {
    const cutoff = nowMs - RING_WINDOW_MS;
    while (switchRing.length > 0 && switchRing[0].ts < cutoff) {
      switchRing.shift();
    }
    if (switchRing.length > 240) switchRing.splice(0, switchRing.length - 240);
  }

  function evaluateBehaviorSignals(nowMs = now()) {
    pruneRing(nowMs);
    const signals = [];

    // 1) restless_switching：写代码降噪！纯开发/办公/浏览器之间正常切窗绝不误报；
    //    仅 15m 内跨窗 >=6 次、平均停留 <90s 且包含 >=2 次非工作娱乐/社交类切换时才判定心神不宁。
    const win15 = switchRing.filter((x) => (nowMs - x.ts) <= 15 * 60_000);
    if (win15.length >= 6) {
      const avgDwell = win15.reduce((a, b) => a + (b.dwellMs || 0), 0) / win15.length;
      const isWorkFlowCat = (c) => c === 'code' || c === 'work' || c === 'browser';
      const nonWorkEntries = win15.filter((x) => !isWorkFlowCat(x.category));
      const distinctCats = new Set(win15.map((x) => x.category)).size;
      if (avgDwell < 90_000 && nonWorkEntries.length >= 2 && distinctCats >= 2) {
        signals.push({ kind: 'restless_switching', count15m: win15.length, avgDwellSec: Math.round(avgDwell / 1000) });
      }
    }

    // 2) deep_grind：code / work 类连续专注 >= 150m
    if (continuousWorkSinceMs > 0 && !state.isLocked && state.idleSec < 180) {
      const workMin = Math.floor((nowMs - continuousWorkSinceMs) / 60_000);
      if (workMin >= 150) {
        signals.push({ kind: 'deep_grind', minutes: workMin });
      }
    }

    // 3) late_night_active：超过 circadian 真实入睡起点 60m 后仍在电脑活跃
    const circ = getCircadianStatus?.(nowMs) || null;
    const sleepStart = Number(circ?.learnedSleepStartHour);
    const sleepEnd = Number(circ?.learnedSleepEndHour);
    if (Number.isFinite(sleepStart) && Number.isFinite(sleepEnd) && !state.isLocked && state.idleSec < 180 && state.updatedAt > 0 && (nowMs - state.updatedAt) <= 120_000) {
      const bj = new Date(nowMs + 8 * 3_600_000);
      const curH = bj.getUTCHours() + bj.getUTCMinutes() / 60;
      const pastStart = ((curH - sleepStart) + 24) % 24;
      const sleepSpan = ((sleepEnd - sleepStart) + 24) % 24 || 7;
      if (pastStart >= 1.0 && pastStart < Math.max(2.0, sleepSpan - 1.0)) {
        signals.push({ kind: 'late_night_active', pastSleepStartHours: Math.round(pastStart * 10) / 10 });
      }
    }

    return signals;
  }

  function handleForegroundSample(raw, nowMs = now()) {
    const cfg = normalizePcPerceptionConfig(getConfig());
    const proc = String(raw?.process || '').trim().slice(0, 64);
    const title = String(raw?.title || '').trim().slice(0, 180);
    const fullscreen = Boolean(raw?.fullscreen);
    const idleSec = Number.isFinite(Number(raw?.idleSec)) ? Math.max(0, Math.round(Number(raw.idleSec))) : 0;
    const isLocked = Boolean(raw?.isLocked || LOCK_RE.test(proc));
    const heartbeat = Boolean(raw?.heartbeat);

    // 统计上一时间段脱敏使用时长（仅非锁屏且非长时间空闲）
    const prevTick = lastUsageTickMs;
    lastUsageTickMs = nowMs;
    const deltaSec = prevTick > 0 ? Math.min(60, Math.max(0, Math.round((nowMs - prevTick) / 1000))) : 0;

    const blCheck = evaluatePrivacyBlacklist({ process: proc, title }, cfg);
    if (blCheck.blocked) {
      if (cfg.trackAppUsage && !isLocked && idleSec < 180 && deltaSec > 0) {
        try {
          onUsageDelta({
            deviceType: 'pc',
            category: 'private_masked',
            appKey: 'masked',
            deltaSec,
            switchDelta: state.blocked ? 0 : 1,
            nowMs,
          });
        } catch {}
      }
      state = {
        ...state,
        blocked: true,
        matchedRule: blCheck.matchedRule,
        process: '',
        title: '',
        appLabel: '',
        category: 'private_masked',
        fullscreen: false,
        idleSec,
        isLocked,
        startedAt: 0,
        updatedAt: nowMs,
      };
      onForegroundChanged(getSnapshot(nowMs), { heartbeat });
      return state;
    }

    const category = classifyPcCategory({ process: proc, title, fullscreen, isLocked });
    const appLabel = (title || proc || '').slice(0, 64);
    const sameApp = !state.blocked && state.process === proc && state.title === title && state.isLocked === isLocked;
    const sameProc = !state.blocked && state.process.toLowerCase() === proc.toLowerCase() && state.category === category;

    if (!sameProc && state.updatedAt > 0 && state.process && !state.isLocked) {
      const dwellMs = Math.max(0, nowMs - (state.windowStableSince || state.updatedAt));
      switchRing.push({ ts: nowMs, proc: state.process, category: state.category, dwellMs });
      pruneRing(nowMs);
    }

    if (cfg.trackAppUsage && !isLocked && idleSec < 180 && deltaSec > 0 && proc) {
      try {
        onUsageDelta({
          deviceType: 'pc',
          category,
          appKey: proc.toLowerCase(),
          deltaSec,
          switchDelta: sameProc ? 0 : 1,
          nowMs,
        });
      } catch {}
    }

    if (category === 'code' || category === 'work') {
      if (!continuousWorkSinceMs) continuousWorkSinceMs = nowMs;
    } else if (category !== 'other' && category !== 'browser') {
      continuousWorkSinceMs = 0;
    }

    // 喂养 circadian 作息真相源（每 2m 最多上报一次活跃脉冲，防噪声）
    if (cfg.feedCircadian && !isLocked && idleSec < 90 && (nowMs - lastCircadianPingMs) >= 120_000) {
      lastCircadianPingMs = nowMs;
      try { onCircadianActivity({ source: 'pc_activity', category, nowMs }); } catch {}
    }

    state = {
      ...state,
      blocked: false,
      matchedRule: '',
      process: proc,
      title,
      appLabel,
      category,
      fullscreen,
      idleSec,
      isLocked,
      startedAt: sameApp && state.startedAt > 0 ? state.startedAt : nowMs,
      windowStableSince: sameProc && state.windowStableSince > 0 ? state.windowStableSince : nowMs,
      updatedAt: nowMs,
    };

    onForegroundChanged(getSnapshot(nowMs), { heartbeat });
    return state;
  }

  function handleCaptureResult(msg) {
    const reqId = String(msg?.reqId || '');
    const waiter = pendingCaptures.get(reqId);
    if (!waiter) return;
    pendingCaptures.delete(reqId);
    clearTimeout(waiter.timer);
    if (msg.ok && msg.path && fs.existsSync(msg.path)) {
      ownedFrames.push(msg.path);
      while (ownedFrames.length > MAX_OWNED_NATIVE_FRAMES) {
        const old = ownedFrames.shift();
        try { if (old && fs.existsSync(old)) fs.unlinkSync(old); } catch {}
      }
      waiter.resolve({
        ok: true,
        filePath: msg.path,
        width: Number(msg.width) || 0,
        height: Number(msg.height) || 0,
        blackFrame: Boolean(msg.blackFrame),
        ts: now(),
        source: 'native_win_watch',
      });
    } else {
      waiter.resolve({ ok: false, error: msg?.error || 'capture_failed' });
    }
  }

  function start() {
    const cfg = normalizePcPerceptionConfig(getConfig());
    state.exeExists = fs.existsSync(exePath);
    if (!cfg.enabled) {
      stop();
      return { ok: true, running: false, reason: 'disabled' };
    }
    if (process.platform !== 'win32') {
      return { ok: false, running: false, reason: 'non_windows' };
    }
    if (!state.exeExists) {
      return { ok: false, running: false, reason: 'exe_missing' };
    }
    if (child && !child.killed) {
      return { ok: true, running: true };
    }
    stopping = false;
    try {
      const proc = spawn(exePath, [String(process.pid)], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      child = proc;
      state.running = true;
      stdoutBuf = '';

      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const ln of lines) {
          const trimmed = ln.trim();
          if (!trimmed || trimmed === 'ready' || !trimmed.startsWith('{')) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.type === 'capture_result') {
              handleCaptureResult(msg);
            } else {
              handleForegroundSample(msg, now());
            }
          } catch {}
        }
      });

      proc.on('error', (err) => {
        log?.(`[pc-watcher] win-watch.exe 运行错误: ${err?.message || err}`);
      });

      proc.on('exit', () => {
        if (child === proc) {
          child = null;
          state.running = false;
        }
        // 清理全部等待中的截屏 Promise
        for (const [reqId, w] of pendingCaptures.entries()) {
          clearTimeout(w.timer);
          w.resolve({ ok: false, error: 'watcher_exited' });
          pendingCaptures.delete(reqId);
        }
        if (!stopping && normalizePcPerceptionConfig(getConfig()).enabled) {
          if (restartTimer) clearTimeout(restartTimer);
          restartTimer = setTimeout(() => { restartTimer = null; start(); }, 4000);
          restartTimer.unref?.();
        }
      });

      return { ok: true, running: true };
    } catch (err) {
      log?.(`[pc-watcher] 启动 win-watch.exe 失败: ${err?.message || err}`);
      return { ok: false, running: false, error: err?.message || String(err) };
    }
  }

  function stop() {
    stopping = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    for (const [reqId, w] of pendingCaptures.entries()) {
      clearTimeout(w.timer);
      w.resolve({ ok: false, error: 'watcher_stopped' });
      pendingCaptures.delete(reqId);
    }
    if (child) {
      const proc = child;
      child = null;
      state.running = false;
      try { proc.stdin?.write?.('{"cmd":"quit"}\n'); } catch {}
      try { proc.kill(); } catch {}
    }
  }

  /**
   * 零 Live2D 依赖原生单帧截屏：直落 state/media-cache/img_<24hex>.jpg
   */
  async function captureNativeFrame({ maxWidth = 1280, quality = 80, timeoutMs = 3000 } = {}) {
    const cfg = normalizePcPerceptionConfig(getConfig());
    if (!cfg.enabled || !cfg.allowNativeCapture) {
      return { ok: false, error: 'native_capture_disabled' };
    }
    if (state.blocked) {
      return { ok: false, blocked: true, error: 'privacy_blacklist', matchedRule: state.matchedRule };
    }
    if (state.isLocked) {
      return { ok: false, error: 'desktop_locked' };
    }
    if (!child || child.killed || !child.stdin?.writable) {
      return { ok: false, error: 'watcher_not_running' };
    }

    fs.mkdirSync(mediaCacheDir, { recursive: true });
    // 严格对齐 guard-hook.mjs 的 ALLOWED_NATIVE_MEDIA_FILE_RE（扁平直落 state/media-cache/img_<24hex>.jpg）
    const outPath = path.join(mediaCacheDir, `img_${crypto.randomBytes(12).toString('hex')}.jpg`);
    const reqId = `cap_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingCaptures.delete(reqId);
        resolve({ ok: false, error: 'capture_timeout' });
      }, Math.max(800, Math.min(8000, Number(timeoutMs) || 3000)));
      timer.unref?.();

      pendingCaptures.set(reqId, { resolve, timer, outPath });
      try {
        const cmd = JSON.stringify({ cmd: 'capture', reqId, outPath, maxWidth, quality });
        child.stdin.write(`${cmd}\n`);
      } catch (err) {
        clearTimeout(timer);
        pendingCaptures.delete(reqId);
        resolve({ ok: false, error: err?.message || 'stdin_write_failed' });
      }
    });
  }

  function getSnapshot(nowMs = now()) {
    const cfg = normalizePcPerceptionConfig(getConfig());
    const fresh = Boolean(state.updatedAt > 0 && (nowMs - state.updatedAt) <= STALE_FG_MS);
    return {
      enabled: cfg.enabled,
      allowNativeCapture: cfg.allowNativeCapture,
      running: Boolean(state.running && child && !child.killed),
      exeExists: state.exeExists,
      online: Boolean(state.running || fresh),
      privacyBlocked: state.blocked,
      matchedRule: state.matchedRule,
      process: state.blocked ? '' : state.process,
      title: state.blocked ? '' : state.title,
      appLabel: state.blocked ? '' : state.appLabel,
      category: state.category,
      fullscreen: state.fullscreen,
      idleSec: state.idleSec,
      isLocked: state.isLocked,
      startedAt: state.startedAt,
      windowStableSince: state.windowStableSince,
      updatedAt: state.updatedAt,
      behaviorSignals: evaluateBehaviorSignals(nowMs),
      privacyBlacklist: cfg.privacyBlacklist,
    };
  }

  return {
    start,
    stop,
    syncWithConfig: () => (normalizePcPerceptionConfig(getConfig()).enabled ? start() : (stop(), { ok: true, running: false })),
    handleForegroundSample,
    captureNativeFrame,
    evaluateBehaviorSignals,
    getSnapshot,
    evaluatePrivacyBlacklist: (fgInfo) => evaluatePrivacyBlacklist(fgInfo, normalizePcPerceptionConfig(getConfig())),
  };
}
