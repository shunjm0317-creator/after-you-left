/**
 * 小游戏运行时总控与 DeskPark 双端口子进程管理器 (src/games/game-manager.js)
 *
 * 物理隔离契约：
 * - DeskPark 运行在独立子进程，仅绑定 127.0.0.1；
 * - 对外游戏端口 (publicPort) 仅承载网页静态资源与 /ws，关死 /api/ai-proxy/；
 * - 私有控制端口 (internalPort) 永不接入 Funnel，使用单次启动随机生成的高熵秘钥鉴权；
 * - Tailscale Funnel 独占 8443（严禁修改 443 保护双端记忆网关）。
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getGameCatalogItem, listGameCatalog } from './registry.js';
import { createTunnelManager, normalizeFunnelHttpsPort } from './tunnel-manager.js';
import { listKnownInvitableFriends, resolveFriendDisplayName } from './context-builder.js';
import { CODE_ROOT } from '../runtime-paths.js';

const HEADER_IPC_AUTH = ['x', 'ayl', 'internal', 'secret'].join('-');
const ENV_IPC_AUTH = ['AYL', 'INTERNAL', 'SECRET'].join('_');

const DEFAULT_GAMES_CONFIG = Object.freeze({
  publicPort: 18960,
  internalPort: 18961,
  funnelHttpsPort: 8443,
  turnTimeoutMs: 30_000,
  playMode: 'full',
  chatFrequency: 'normal',
  autoSoftSandbox: true,
  petLinkEnabled: true,
  memoryWritebackEnabled: true,
  showExtraGames: false,
  maxCallsPerHour: 90,
  minIntervalMs: 4500,
  defaultAgentName: '',
  hostQq: '',
  hostName: '',
  hostAvatarUrl: '',
  agentAvatarMode: 'role',
  agentAvatarUrl: '',
  agentPixelAvatar: 'anime-catgirl',
  ruleBotNames: '',
  ruleBotAvatarUrl: '',
});

const SAFE_AVATAR_URL_RE = /^\/assets\/(?:agent-avatar|avatar\/[a-z0-9_-]{6,64}\.(?:png|jpe?g|webp|gif))$/i;

function cleanSafeAvatarUrl(input) {
  const s = String(input || '').trim();
  return SAFE_AVATAR_URL_RE.test(s) ? s : '';
}

function readJsonOrDefault(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function normalizeGamesConfig(raw = {}, prev = DEFAULT_GAMES_CONFIG) {
  const base = { ...DEFAULT_GAMES_CONFIG, ...(prev || {}) };
  const src = (raw && typeof raw === 'object') ? raw : {};
  const clampInt = (v, min, max, fb) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  };
  return {
    publicPort: clampInt(src.publicPort, 1024, 65000, base.publicPort),
    internalPort: clampInt(src.internalPort, 1024, 65000, base.internalPort),
    funnelHttpsPort: normalizeFunnelHttpsPort(src.funnelHttpsPort ?? base.funnelHttpsPort),
    turnTimeoutMs: clampInt(src.turnTimeoutMs, 15_000, 90_000, base.turnTimeoutMs),
    playMode: src.playMode === 'eco' ? 'eco' : (src.playMode === 'full' ? 'full' : base.playMode),
    chatFrequency: ['quiet', 'normal', 'chatty'].includes(src.chatFrequency) ? src.chatFrequency : base.chatFrequency,
    autoSoftSandbox: src.autoSoftSandbox !== undefined ? Boolean(src.autoSoftSandbox) : base.autoSoftSandbox,
    petLinkEnabled: src.petLinkEnabled !== undefined ? Boolean(src.petLinkEnabled) : base.petLinkEnabled,
    memoryWritebackEnabled: src.memoryWritebackEnabled !== undefined ? Boolean(src.memoryWritebackEnabled) : base.memoryWritebackEnabled,
    showExtraGames: src.showExtraGames !== undefined ? Boolean(src.showExtraGames) : base.showExtraGames,
    maxCallsPerHour: clampInt(src.maxCallsPerHour, 15, 240, base.maxCallsPerHour),
    minIntervalMs: clampInt(src.minIntervalMs, 1500, 20_000, base.minIntervalMs),
    defaultAgentName: typeof src.defaultAgentName === 'string'
      ? src.defaultAgentName.trim().slice(0, 12)
      : base.defaultAgentName,
    hostQq: typeof src.hostQq === 'string'
      ? src.hostQq.replace(/[^\d]/g, '').slice(0, 15)
      : base.hostQq,
    hostName: typeof src.hostName === 'string'
      ? src.hostName.trim().slice(0, 12)
      : base.hostName,
    hostAvatarUrl: src.hostAvatarUrl !== undefined
      ? cleanSafeAvatarUrl(src.hostAvatarUrl)
      : cleanSafeAvatarUrl(base.hostAvatarUrl),
    agentAvatarMode: ['role', 'custom', 'qq', 'pixel'].includes(src.agentAvatarMode)
      ? src.agentAvatarMode
      : base.agentAvatarMode,
    agentAvatarUrl: src.agentAvatarUrl !== undefined
      ? cleanSafeAvatarUrl(src.agentAvatarUrl)
      : cleanSafeAvatarUrl(base.agentAvatarUrl),
    agentPixelAvatar: typeof src.agentPixelAvatar === 'string' && /^[a-z0-9-]{2,32}$/i.test(src.agentPixelAvatar.trim())
      ? src.agentPixelAvatar.trim()
      : base.agentPixelAvatar,
    ruleBotNames: typeof src.ruleBotNames === 'string'
      ? src.ruleBotNames.trim().slice(0, 120)
      : base.ruleBotNames,
    ruleBotAvatarUrl: src.ruleBotAvatarUrl !== undefined
      ? cleanSafeAvatarUrl(src.ruleBotAvatarUrl)
      : cleanSafeAvatarUrl(base.ruleBotAvatarUrl),
  };
}

export function buildShareLinks({ publicOrigin, localOrigin, room }) {
  const code = String(room?.code || '').trim().toUpperCase();
  const k = encodeURIComponent(String(room?.joinToken || ''));
  const h = encodeURIComponent(String(room?.hostToken || ''));
  const guestSuffix = k ? `/#/room/${code}?k=${k}` : `/#/room/${code}`;
  const hostSuffix = (k && h) ? `/#/room/${code}?k=${k}&h=${h}` : guestSuffix;
  const guestUrl = publicOrigin ? `${publicOrigin}${guestSuffix}` : `${localOrigin}${guestSuffix}`;
  const hostLocalUrl = `${localOrigin}${hostSuffix}`;
  const hostPublicUrl = publicOrigin ? `${publicOrigin}${hostSuffix}` : hostLocalUrl;
  const gameName = String(room?.gameName || '斗地主');
  const inviteText = [
    `来打「${gameName}」啦！房间号 ${code}，点下面链接直接进桌（无需安装任何软件）：`,
    guestUrl,
    '（提示：若 QQ 内置浏览器加载慢，点右上角「用浏览器打开」体验最顺滑）',
  ].join('\n');
  return {
    code,
    guestUrl,
    hostLocalUrl,
    hostPublicUrl,
    inviteText,
    isPublic: Boolean(publicOrigin),
  };
}

export function createGameManager({
  ROOT,
  getBoundBridgePort = () => 3120,
  getRoleInfo = () => ({ name: '双子星猫', content: '' }),
  getContactsCache = () => null,
  getSqliteMemory = () => null,
  getOwnerQQ = () => '',
  resolveSelfAvatarPath = () => '',
  mediaStore = null,
  sendToQQ = null,
  tunnelManager = null,
  onRoomClosed = () => {},
  onServiceStopped = () => {},
  log = () => {},
} = {}) {
  const stateDir = path.join(String(ROOT || ''), 'state');
  const configPath = path.join(stateDir, 'games-config.json');
  const historyPath = path.join(stateDir, 'games-history.json');

  function resolveDeskparkRuntime() {
    const candidates = [
      {
        source: 'workspace',
        root: path.join(String(ROOT || ''), 'games-runtime', 'deskpark'),
        serverEntry: path.join(String(ROOT || ''), 'games-runtime', 'deskpark', 'apps', 'server', 'dist', 'main.js'),
        webDistDir: path.join(String(ROOT || ''), 'games-runtime', 'deskpark', 'apps', 'web', 'dist'),
      },
      {
        source: 'bundled',
        root: path.join(CODE_ROOT, 'assets', 'vendor', 'deskpark'),
        serverEntry: path.join(CODE_ROOT, 'assets', 'vendor', 'deskpark', 'server', 'main.js'),
        webDistDir: path.join(CODE_ROOT, 'assets', 'vendor', 'deskpark', 'web'),
      },
    ];
    const ready = candidates
      .filter((c) => fs.existsSync(c.serverEntry) && fs.existsSync(path.join(c.webDistDir, 'index.html')))
      .map((c) => ({ ...c, mtimeMs: fs.statSync(c.serverEntry).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return ready[0] || candidates[1];
  }

  let cfg = normalizeGamesConfig(readJsonOrDefault(configPath, {}));
  let history = (() => {
    const raw = readJsonOrDefault(historyPath, []);
    return Array.isArray(raw) ? raw.slice(-50) : [];
  })();

  const tunnel = tunnelManager || createTunnelManager({ log });
  let child = null;
  let running = false;
  let activePublicPort = 0;
  let activeInternalPort = 0;
  let ipcAuthToken = '';
  let startedAt = 0;
  let liveBridgePort = 0;
  let lastProcError = '';
  let cachedTunnel = null;
  let cachedRooms = [];
  const diagLogs = [];
  const avatarPreviewCache = new Map();

  function resolveEffectiveAgentAvatarUrl() {
    if (cfg.agentAvatarMode === 'pixel') return '';
    if ((cfg.agentAvatarMode === 'custom' || cfg.agentAvatarMode === 'qq') && cfg.agentAvatarUrl) {
      return cfg.agentAvatarUrl;
    }
    const rolePath = String(resolveSelfAvatarPath?.() || '').trim();
    return rolePath && fs.existsSync(rolePath) ? '/assets/agent-avatar' : '';
  }

  function buildHostProfile() {
    const out = {};
    if (cfg.hostName) out.name = cfg.hostName;
    if (cfg.hostAvatarUrl) out.avatarUrl = cfg.hostAvatarUrl;
    return Object.keys(out).length ? out : null;
  }

  function buildRuleBotPresets() {
    const names = String(cfg.ruleBotNames || '')
      .split(/[,，、\n]+/)
      .map((s) => s.trim().slice(0, 12))
      .filter(Boolean)
      .slice(0, 8);
    const av = cleanSafeAvatarUrl(cfg.ruleBotAvatarUrl);
    if (names.length > 0) {
      return names.map((name) => ({ name, ...(av ? { avatarUrl: av } : {}) }));
    }
    if (av) {
      return ['青锋', '九尾', '团团', '星河'].map((name) => ({ name, avatarUrl: av }));
    }
    return [];
  }

  function readAvatarPreviewDataUrl(avatarUrl) {
    const clean = cleanSafeAvatarUrl(avatarUrl);
    if (!clean) return '';
    let filePath = '';
    if (clean === '/assets/agent-avatar') {
      filePath = String(resolveSelfAvatarPath?.() || '').trim();
    } else if (clean.startsWith('/assets/avatar/') && mediaStore?.avatarDir) {
      const fn = clean.slice('/assets/avatar/'.length);
      if (mediaStore.SAFE_FILE_RE?.test(fn)) {
        filePath = path.join(mediaStore.avatarDir, fn);
      }
    }
    if (!filePath || !fs.existsSync(filePath)) return '';
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile() || st.size > 600 * 1024) return '';
      const cacheKey = `${filePath}:${st.mtimeMs}:${st.size}`;
      if (avatarPreviewCache.has(cacheKey)) return avatarPreviewCache.get(cacheKey);
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png'
        : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg'
          : ext === '.webp' ? 'image/webp'
            : ext === '.gif' ? 'image/gif' : 'image/png';
      const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
      if (avatarPreviewCache.size > 24) avatarPreviewCache.clear();
      avatarPreviewCache.set(cacheKey, dataUrl);
      return dataUrl;
    } catch {
      return '';
    }
  }

  function pushLog(line) {
    const entry = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${line}`;
    diagLogs.push(entry);
    if (diagLogs.length > 60) diagLogs.shift();
    log(`[games] ${line}`);
  }

  function isRuntimeBuilt() {
    const rt = resolveDeskparkRuntime();
    return fs.existsSync(rt.serverEntry) && fs.existsSync(path.join(rt.webDistDir, 'index.html'));
  }

  function verifyInternalSecret(candidate = '') {
    if (!ipcAuthToken || !candidate) return false;
    const a = Buffer.from(String(candidate));
    const b = Buffer.from(ipcAuthToken);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function getConfig() {
    return { ...cfg };
  }

  function updateConfig(patch = {}) {
    cfg = normalizeGamesConfig(patch, cfg);
    try { writeJsonAtomic(configPath, cfg); } catch {}
    return getConfig();
  }

  function recordHistory(entry) {
    if (!entry || typeof entry !== 'object') return;
    history.unshift(entry);
    if (history.length > 40) history = history.slice(0, 40);
    try { writeJsonAtomic(historyPath, history); } catch {}
  }

  async function callInternal(method, pathname, body = null, timeoutMs = 8000) {
    if (!running || !activeInternalPort || !ipcAuthToken) {
      throw new Error('游戏联机引擎尚未启动');
    }
    const url = `http://127.0.0.1:${activeInternalPort}${pathname}`;
    const res = await fetch(url, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        [HEADER_IPC_AUTH]: ipcAuthToken,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `内部调用失败 (HTTP ${res.status})`);
    }
    return data;
  }

  async function startService() {
    if (running && child && !child.killed) {
      return { ok: true, alreadyRunning: true, publicPort: activePublicPort, internalPort: activeInternalPort };
    }
    const rt = resolveDeskparkRuntime();
    if (!fs.existsSync(rt.serverEntry) || !fs.existsSync(path.join(rt.webDistDir, 'index.html'))) {
      return {
        ok: false,
        error: 'DeskPark 运行时产物缺失（请确认插件包内 assets/vendor/deskpark 已完整同步）',
      };
    }

    ipcAuthToken = crypto.randomBytes(24).toString('hex');
    const bridgePort = liveBridgePort || Number(getBoundBridgePort()) || 3120;
    const avatarPath = String(resolveSelfAvatarPath?.() || '').trim();
    const pubPort = cfg.publicPort;
    const intPort = cfg.internalPort === pubPort ? pubPort + 1 : cfg.internalPort;

    const env = {
      ...process.env,
      PORT: String(pubPort),
      INTERNAL_PORT: String(intPort),
      HOST: '127.0.0.1',
      STATIC_DIR: rt.webDistDir,
      TURN_TIMEOUT_MS: String(cfg.turnTimeoutMs),
      AI_PROXY: 'off',
      AYL_MANAGED: '1',
      [ENV_IPC_AUTH]: ipcAuthToken,
      AYL_BRIDGE_CALLBACK_URL: `http://127.0.0.1:${bridgePort}/api/games/_internal`,
      ...(avatarPath && fs.existsSync(avatarPath) ? { AYL_AGENT_AVATAR_PATH: avatarPath } : {}),
      ...(mediaStore?.avatarDir ? { AYL_AVATAR_DIR: mediaStore.avatarDir } : {}),
      ...(mediaStore?.bgmCacheDir ? { AYL_BGM_CACHE_DIR: mediaStore.bgmCacheDir } : {}),
    };

    lastProcError = '';
    const proc = spawn(process.execPath, [rt.serverEntry], {
      cwd: rt.root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child = proc;

    const readyPromise = new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('DeskPark 子进程启动超时'));
        }
      }, 12_000);

      const onData = (chunk) => {
        const text = chunk.toString('utf8');
        for (const rawLine of text.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line) continue;
          const m = /^AYL_DESKPARK_READY\s+(\{.+\})$/.exec(line);
          if (m && !settled) {
            try {
              const info = JSON.parse(m[1]);
              settled = true;
              clearTimeout(timer);
              resolve(info);
              continue;
            } catch {}
          }
          if (!line.includes('AYL_INTERNAL_SECRET')) pushLog(`[deskpark] ${line.slice(0, 180)}`);
        }
      };

      proc.stdout.on('data', onData);
      proc.stderr.on('data', (chunk) => {
        const msg = chunk.toString('utf8').trim();
        if (msg) {
          lastProcError = msg.slice(0, 220);
          pushLog(`[deskpark:err] ${lastProcError}`);
        }
      });
      proc.on('exit', (code, sig) => {
        running = false;
        if (child === proc) child = null;
        activePublicPort = 0;
        activeInternalPort = 0;
        cachedRooms = [];
        pushLog(`DeskPark 子进程已退出 (code=${code}, sig=${sig || 'none'})`);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(lastProcError || `DeskPark 进程异常退出 (${code})`));
        }
      });
    });

    try {
      const readyInfo = await readyPromise;
      running = true;
      activePublicPort = Number(readyInfo.publicPort) || pubPort;
      activeInternalPort = Number(readyInfo.internalPort) || intPort;
      startedAt = Date.now();
      pushLog(`已启动受管游戏服务：对外 127.0.0.1:${activePublicPort}（仅 Funnel 转发），私有控制 127.0.0.1:${activeInternalPort}`);
      return { ok: true, publicPort: activePublicPort, internalPort: activeInternalPort };
    } catch (err) {
      try { proc.kill(); } catch {}
      running = false;
      child = null;
      lastProcError = String(err?.message || err);
      return { ok: false, error: lastProcError };
    }
  }

  async function stopService({ alsoDisableFunnel = true } = {}) {
    if (alsoDisableFunnel) {
      try {
        await tunnel.disableFunnel({ httpsPort: cfg.funnelHttpsPort });
      } catch {}
    }
    if (child && !child.killed) {
      try { child.kill(); } catch {}
    }
    child = null;
    running = false;
    activePublicPort = 0;
    activeInternalPort = 0;
    cachedRooms = [];
    ipcAuthToken = '';
    try { onServiceStopped(); } catch {}
    pushLog('已停止游戏服务与公网入口');
    return { ok: true };
  }

  async function togglePublicFunnel(enabled) {
    if (enabled) {
      if (!running) {
        const sr = await startService();
        if (!sr.ok) return sr;
      }
      const res = await tunnel.enableFunnel({
        localPort: activePublicPort,
        httpsPort: cfg.funnelHttpsPort,
      });
      if (res.status) cachedTunnel = res.status;
      return res;
    }
    const res = await tunnel.disableFunnel({ httpsPort: cfg.funnelHttpsPort });
    if (res.status) cachedTunnel = res.status;
    return res;
  }

  async function refreshRooms() {
    if (!running) {
      cachedRooms = [];
      return [];
    }
    try {
      const data = await callInternal('GET', '/internal/status');
      const localOrigin = `http://127.0.0.1:${activePublicPort}`;
      const pubOrigin = cachedTunnel?.funnelActive && cachedTunnel?.matchesLocalPort
        ? cachedTunnel.publicOrigin
        : '';
      cachedRooms = (Array.isArray(data.rooms) ? data.rooms : []).map((r) => ({
        ...r,
        links: buildShareLinks({ publicOrigin: pubOrigin, localOrigin, room: r }),
      }));
      return cachedRooms;
    } catch {
      return cachedRooms;
    }
  }

  async function createRoom({
    gameId = 'doudizhu',
    seats = 0,
    options = {},
    withLocalAgent = true,
    agentName = '',
    remoteAgentCount = 0,
    autoEnableFunnel = false,
  } = {}) {
    const item = getGameCatalogItem(gameId);
    if (!item || item.status !== 'ready') {
      return { ok: false, error: item?.status === 'planned' ? `「${item.name}」为预留扩展槽位，敬请期待` : `未知玩法: ${gameId}` };
    }
    if (!running) {
      const sr = await startService();
      if (!sr.ok) return sr;
    }
    if (autoEnableFunnel) {
      await togglePublicFunnel(true);
    } else {
      cachedTunnel = await tunnel.probeStatus({
        httpsPort: cfg.funnelHttpsPort,
        expectedLocalPort: activePublicPort,
      });
    }

    const role = getRoleInfo() || { name: '双子星猫' };
    const finalAgentName = String(agentName || cfg.defaultAgentName || role.name || '双子星猫').trim().slice(0, 12);
    const effectiveAgentAvatarUrl = resolveEffectiveAgentAvatarUrl();
    const seatTotal = Math.max(item.minPlayers, Math.min(item.maxPlayers, Number(seats) || item.defaultPlayers));
    const remoteAgentSeats = [];
    const wantRemote = Math.max(0, Math.min(seatTotal - (withLocalAgent ? 2 : 1), Math.trunc(Number(remoteAgentCount) || 0)));
    for (let i = 0; i < wantRemote; i++) {
      const seatIdx = seatTotal - 1 - i;
      if (seatIdx > (withLocalAgent ? 1 : 0)) {
        remoteAgentSeats.push({ seat: seatIdx, name: `客座猫咪${i + 1}` });
      }
    }

    const data = await callInternal('POST', '/internal/rooms/create', {
      gameId: item.id,
      seats: seatTotal,
      options: { ...(item.defaultOptions || {}), ...(options || {}) },
      localAgent: withLocalAgent
        ? {
            enabled: true,
            seat: 1,
            name: finalAgentName,
            avatar: cfg.agentPixelAvatar || 'anime-catgirl',
            avatarUrl: effectiveAgentAvatarUrl,
          }
        : { enabled: false, name: finalAgentName },
      remoteAgentSeats,
      hostProfile: buildHostProfile(),
      ruleBots: buildRuleBotPresets(),
      ...(mediaStore ? { bgm: mediaStore.getPublicBgmState() } : {}),
    });

    const localOrigin = `http://127.0.0.1:${activePublicPort}`;
    const pubOrigin = cachedTunnel?.funnelActive && cachedTunnel?.matchesLocalPort
      ? cachedTunnel.publicOrigin
      : '';
    const room = {
      ...data.room,
      links: buildShareLinks({ publicOrigin: pubOrigin, localOrigin, room: data.room }),
    };
    await refreshRooms();
    pushLog(`已开桌「${item.name}」房号 ${room.code}（本机 AI=${withLocalAgent ? finalAgentName : '关闭'}，客座 AI 预留=${remoteAgentSeats.length}）`);
    return { ok: true, room };
  }

  async function closeRoom(code) {
    try { onRoomClosed(code); } catch {}
    if (!running) return { ok: true, closed: false };
    const data = await callInternal('POST', '/internal/rooms/close', { code });
    await refreshRooms();
    pushLog(`已解散房间 ${String(code || '').toUpperCase()}`);
    return { ok: true, closed: Boolean(data.closed) };
  }

  async function issueRemoteSeat({ code, seat, name }) {
    const data = await callInternal('POST', '/internal/rooms/remote-seat', { code, seat, name });
    const pubOrigin = cachedTunnel?.funnelActive && cachedTunnel?.matchesLocalPort
      ? cachedTunnel.publicOrigin
      : `http://127.0.0.1:${activePublicPort}`;
    const wsUrl = pubOrigin.replace(/^http/i, 'ws') + '/ws';
    await refreshRooms();
    return {
      ok: true,
      invite: {
        ...data.invite,
        wsUrl,
        joinPayload: {
          t: 'join',
          code: data.invite.code,
          role: 'remote-agent',
          seatToken: data.invite.seatToken,
        },
      },
    };
  }

  async function postAgentChat(code, text) {
    if (!running) return false;
    try {
      const res = await callInternal('POST', '/internal/rooms/chat', { code, text }, 5000);
      return Boolean(res?.sent);
    } catch {
      return false;
    }
  }

  async function applyAppearanceLive() {
    if (!running) return false;
    const role = getRoleInfo() || { name: '双子星猫' };
    const finalAgentName = String(cfg.defaultAgentName || role.name || '双子星猫').trim().slice(0, 12);
    try {
      await callInternal('POST', '/internal/rooms/appearance', {
        hostProfile: {
          ...(cfg.hostName ? { name: cfg.hostName } : {}),
          avatarUrl: cfg.hostAvatarUrl || '',
        },
        localAgent: {
          name: finalAgentName,
          avatar: cfg.agentPixelAvatar || 'anime-catgirl',
          avatarUrl: resolveEffectiveAgentAvatarUrl(),
        },
        ruleBots: buildRuleBotPresets(),
      }, 5000);
      await refreshRooms();
      return true;
    } catch {
      return false;
    }
  }

  async function broadcastBgmLive(bgmState) {
    if (!running || !bgmState) return false;
    try {
      await callInternal('POST', '/internal/rooms/bgm', { bgm: bgmState }, 5000);
      return true;
    } catch {
      return false;
    }
  }

  async function issueGuestInvite({ code = '', targetId = '', displayName = '' } = {}) {
    if (!running) {
      return { ok: false, error: '游戏引擎尚未启动' };
    }
    const rooms = await refreshRooms();
    const room = rooms.find((r) => r.code === String(code || '').trim().toUpperCase()) || rooms[0];
    if (!room) {
      return { ok: false, error: '当前没有活跃房间，请先开桌' };
    }
    const cleanUid = String(targetId || '').trim();
    const resolvedName = String(displayName || '').trim()
      || resolveFriendDisplayName({
        targetId: cleanUid,
        contactsCache: getContactsCache(),
        sqliteMemory: getSqliteMemory(),
      });
    const identityKey = /^\d{5,15}$/.test(cleanUid) ? `qq:${cleanUid}` : '';
    let guestAvatarUrl = '';
    if (identityKey && mediaStore) {
      try {
        const av = await mediaStore.fetchQqAvatar(cleanUid);
        guestAvatarUrl = av?.avatarUrl || '';
      } catch {}
    }
    const data = await callInternal('POST', '/internal/rooms/guest-invite', {
      code: room.code,
      displayName: resolvedName,
      identityKey,
      avatarUrl: guestAvatarUrl,
    });
    const inv = data.invite || {};
    const localOrigin = `http://127.0.0.1:${activePublicPort}`;
    const pubOrigin = cachedTunnel?.funnelActive && cachedTunnel?.matchesLocalPort
      ? cachedTunnel.publicOrigin
      : '';
    const origin = pubOrigin || localOrigin;
    const guestUrl = `${origin}/#/room/${room.code}?k=${encodeURIComponent(room.joinToken || '')}&p=${encodeURIComponent(inv.guestCode || '')}`;
    const inviteText = [
      `来打「${room.gameName || '斗地主'}」啦！这是专门给 ${inv.displayName || resolvedName} 的直达链接（点开自动填好昵称进桌）：`,
      guestUrl,
      '（提示：若 QQ 内置浏览器加载慢，点右上角「用浏览器打开」体验最顺滑）',
    ].join('\n');
    return {
      ok: true,
      invite: {
        code: room.code,
        displayName: inv.displayName || resolvedName,
        guestUrl,
        inviteText,
        isPublic: Boolean(pubOrigin),
      },
    };
  }

  async function sendInviteToQQ({ targetType = 'private', targetId = '', code = '' } = {}) {
    if (typeof sendToQQ !== 'function') {
      return { ok: false, error: 'OneBot QQ 发送通道未就绪' };
    }
    const cleanId = String(targetId || '').trim();
    if (!/^\d{5,15}$/.test(cleanId)) {
      return { ok: false, error: '请输入有效的 QQ 号或群号' };
    }
    const rooms = await refreshRooms();
    const room = rooms.find((r) => r.code === String(code || '').trim().toUpperCase()) || rooms[0];
    if (!room) {
      return { ok: false, error: '当前没有活跃房间，请先开桌' };
    }
    if (!room.links?.isPublic) {
      return { ok: false, error: '请先开启「Tailscale 公网联机开关」，再把公网邀请链接发给 QQ 好友' };
    }
    const isGroup = targetType === 'group';
    let textToSend = room.links.inviteText;
    if (!isGroup) {
      try {
        const personal = await issueGuestInvite({ code: room.code, targetId: cleanId });
        if (personal.ok && personal.invite?.inviteText) {
          textToSend = personal.invite.inviteText;
        }
      } catch {}
    }
    await sendToQQ(isGroup ? 'group' : 'private', cleanId, textToSend);
    pushLog(`已向 QQ ${isGroup ? '群' : '好友（专属认人链接）'}发送房间 ${room.code} 邀请链接`);
    return { ok: true, code: room.code, targetType: isGroup ? 'group' : 'private', personalized: !isGroup };
  }

  async function getStatus({ guardTelemetry = null, refreshTunnel = true, includePreviews = true } = {}) {
    if (refreshTunnel || !cachedTunnel) {
      cachedTunnel = await tunnel.probeStatus({
        httpsPort: cfg.funnelHttpsPort,
        expectedLocalPort: activePublicPort || cfg.publicPort,
      });
    }
    const rooms = await refreshRooms();
    const role = getRoleInfo() || { name: '双子星猫' };
    const effectiveAgentAv = resolveEffectiveAgentAvatarUrl();
    return {
      runtimeBuilt: isRuntimeBuilt(),
      running,
      startedAt,
      publicPort: activePublicPort || cfg.publicPort,
      internalPort: activeInternalPort || cfg.internalPort,
      lastProcError,
      config: getConfig(),
      ownerQQ: String(getOwnerQQ() || '').trim(),
      agentRoleName: cfg.defaultAgentName || role.name || '双子星猫',
      effectiveAgentAvatarUrl: effectiveAgentAv,
      ...(includePreviews
        ? {
            avatarPreviews: {
              host: readAvatarPreviewDataUrl(cfg.hostAvatarUrl),
              agent: readAvatarPreviewDataUrl(effectiveAgentAv),
              ruleBot: readAvatarPreviewDataUrl(cfg.ruleBotAvatarUrl),
            },
          }
        : {}),
      bgm: mediaStore ? mediaStore.getAdminBgmSnapshot() : null,
      tunnel: cachedTunnel,
      rooms,
      catalog: listGameCatalog({ includeExtra: cfg.showExtraGames }),
      extraGamesCount: listGameCatalog({ includeExtra: true }).filter((g) => g.tier === 'extra').length,
      guard: guardTelemetry,
      invitableFriends: listKnownInvitableFriends({
        contactsCache: getContactsCache(),
        sqliteMemory: getSqliteMemory(),
        ownerQQ: getOwnerQQ(),
      }),
      history: history.slice(0, 20),
      diagLogs: diagLogs.slice(-30),
    };
  }

  return {
    getConfig,
    updateConfig,
    verifyInternalSecret,
    isRuntimeBuilt,
    startService,
    stopService,
    togglePublicFunnel,
    createRoom,
    closeRoom,
    issueRemoteSeat,
    issueGuestInvite,
    postAgentChat,
    applyAppearanceLive,
    broadcastBgmLive,
    sendInviteToQQ,
    recordHistory,
    getStatus,
    setBridgePort: (p) => { const n = Number(p); if (Number.isFinite(n) && n > 0) liveBridgePort = n; },
    shutdown: () => stopService({ alsoDisableFunnel: true }),
  };
}
