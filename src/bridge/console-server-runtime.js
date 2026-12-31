/**
 * 控制台与内嵌 Sidecar HTTP 网关运行时 (src/bridge/console-server-runtime.js)
 *
 * Phase 4 瘦身收口版：
 * - HTTP I/O、Gzip、Host/CORS、静态资源与头像代理下沉至 `src/http/security-and-io.js`；
 * - 会话令牌解析、Sidecar/Console Cookie 鉴权、B站共享记忆豁免、暂停熔断与作用域检查下沉至 `src/http/auth-and-policy-guard.js`；
 * - 路由分发交由 L6 四域网关 `createBridgeRouter`（`src/http/four-domain-gateway.js`）；
 * - 上下文门面经由 `createDomainContextFacade` 自动映射实时 getter/setter，消除 500+ 行手工解构重装样板。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createDomainContextFacade } from './domain-context-facade.js';
import { readConsoleHtmlCached } from '../console-template-assembler.js';
import {
  negotiateGzipPayload,
  negotiateGzipPayloadAsync,
  readStaticAssetWithGzipCache,
  createHttpHelpers,
  checkHostAndCors,
  handlePublicStaticAndAvatar,
} from '../http/security-and-io.js';
import {
  createAgentTokenResolver,
  createAuthAndPolicyGate,
} from '../http/auth-and-policy-guard.js';
import { IPC_COOKIES, buildHttpOnlyCookie } from '../shared/ipc-contracts.js';

export { negotiateGzipPayload, negotiateGzipPayloadAsync, readStaticAssetWithGzipCache };

export function startConsoleServerRuntime(deps) {
  const {
    PLUGIN_VERSION,
    ROOT,
    CODE_ROOT,
    port,
    tokenEq,
    desktopOwnerToken,
    getConsoleToken,
    setConsoleToken,
    hasActiveNonOwnerCatTurn,
    adminOnlyV2Paths,
    tokenlessAgentAllowedPrefixes,
    isBlockedAvatarUid,
    guardResponseAlive,
    markConnectionClose,
    probeExistingBridgePort,
    fetchImpl,
    proxyAwareFetch,
    createBridgeRouter,
    handleConsoleDoctorRoutes,
    evaluateScopedMcpAccess,
    probeFfmpegExecutable,
    renderConsoleAuthHtml,
    getConsoleAssetVer,
    isVirtualSystemFriend,
    getCfg,
    getState,
    getStateWritable,
    getApi,
    getIsAgyBackend,
    getBot,
    getWechatBot,
    getDshReady,
    getCurrentMode,
    getClosedAgentPreset,
    getSelfUserId,
    getSlangStoreWritable,
    getStickerStoreWritable,
    setConsoleServerRef,
    socialV2,
    biliRuntime,
    activeTurnReadOnlyLeases,
    selfRefShownSessions,
    botPermissions,
    silenceJudge,
    sqliteMemory,
    semanticAux,
    genericAdapter,
    biliClient,
    runtimeDb,
    slowWorkerPool,
    elasticRollover,
    runtimeMetrics,
    activeLiveSseStreams = null,
    extensionManager,
    autoHealWatchdog,
    drainSlowRuntimeQueue,
    isOwnerBiliSessionKey,
    isOwnerQqSessionKey,
    isOwnerChatSessionKey = isOwnerQqSessionKey,
    canonicalV2Key,
    isSessionAllowedInCurrentMode,
    onebotHealthSnapshot,
    wechatHealthSnapshot,
    isAgyEngineReady,
    getLocalVersionInfo,
    releaseLock,
    readActivityTail,
    log,
    allowed,
    parsePlatformKey,
    readRoleState,
    resolveSessionRole,
    maskTtsConfig,
  } = deps;

  const tokenResolver = createAgentTokenResolver({
    socialV2,
    biliRuntime,
    tokenEq,
    isOwnerChatSessionKey,
    isOwnerQqSessionKey,
    isOwnerBiliSessionKey,
  });

  const ffCache = { key: null, at: 0, info: null };
  const getCachedFfmpegInfo = (ffmpegPath = null) => {
    const k = String(ffmpegPath || ''), now = Date.now();
    if (ffCache.info && ffCache.key === k && now - ffCache.at < 60_000) return ffCache.info;
    return (ffCache.key = k, ffCache.at = now, ffCache.info = probeFfmpegExecutable({ ffmpegPath: ffmpegPath || null }));
  };

  const verifyDesktopOwnerCall = (reqObj) => {
    if (!reqObj || !reqObj.headers) return false;
    if (reqObj.headers['x-agent-self-key']) return false;
    const dTok = String(reqObj.headers['x-desktop-token'] || '').trim();
    if (!desktopOwnerToken || !dTok || !tokenEq(dTok, desktopOwnerToken)) return false;
    if (hasActiveNonOwnerCatTurn()) return false;
    return true;
  };

  const v2SessionAllowed = (key) => {
    if (!isSessionAllowedInCurrentMode(key)) return false;
    if (getCurrentMode() !== 'closed-agent') return true;
    const parsed = parsePlatformKey(key);
    return Boolean(parsed && allowed(parsed.kind, parsed.id, getCfg(), parsed.platform));
  };

  const agentMemberView = (value, agentCall) => {
    if (!agentCall || getCfg().socialV2?.privacy?.exposeUserId === true) return value;
    if (Array.isArray(value)) return value.map((item) => agentMemberView(item, true));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([name]) => !['userId', 'user_id', 'isOwner'].includes(name))
        .map(([name, child]) => [name, agentMemberView(child, true)]),
    );
  };

  const qqAvatarCache = new Map();
  let server = null;

  // 透传全部 deps 能力并叠加网关派生的身份/端口/策略方法（由 createDomainContextFacade 自动绑定实时 getter/setter）
  const routeCtxRaw = {
    ...deps,
    enableFullBridgeRoutes: true,
    fetchImpl: fetchImpl || proxyAwareFetch,
    rememberProtectedCredential: deps.rememberProtectedCredential || (() => {}),
    isLiveAgentToken: tokenResolver.isLiveAgentToken,
    isBiliAgentToken: tokenResolver.isBiliAgentToken,
    resolveAgentTokenIdentity: tokenResolver.resolveAgentTokenIdentity,
    isOwnerAgentToken: tokenResolver.isOwnerAgentToken,
    verifyDesktopOwnerCall,
    v2SessionAllowed,
    agentMemberView,
    getBoundBridgePort: () => server?.address()?.port ?? port,
    getRoleName: (sessionKey) => {
      const r = sessionKey ? resolveSessionRole(sessionKey) : readRoleState()?.role;
      return String(r || '哈基米').trim() || '哈基米';
    },
    learnStyleChatJsonFn: ({ systemPrompt, userPrompt, timeoutMs }) => {
      const sc = getCfg().semanticAux || {};
      if (sc.backend === 'openai-compatible' && !String(sc.openaiBaseUrl || '').trim()) {
        return Promise.resolve(null);
      }
      return semanticAux.chatJson({ systemPrompt, userPrompt, timeoutMs, usageModule: 'slang_and_style' });
    },
    isOnebotConnected: () => Boolean(onebotHealthSnapshot()?.connected),
    getDefaultModel: () => {
      const api = getApi();
      const cfg = getCfg();
      return (getIsAgyBackend() && typeof api?.getLiveStatus === 'function' ? api.getLiveStatus()?.defaultModel : cfg.agy?.model) || '';
    },
    clearSelfRefShownSessions: () => selfRefShownSessions.clear(),
    get boundBridgePort() { return server?.address()?.port ?? port; },
    get consoleToken() { return getConsoleToken(); },
    set consoleToken(v) { setConsoleToken(v); deps.desktopPetRuntime?.syncManifest?.(); },
  };
  const bridgeRouter = createBridgeRouter(createDomainContextFacade(routeCtxRaw));

  const runtimeSidecarToken = String(
    process.env.QQ_CAT_SIDECAR_TOKEN
    || process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN
    || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN
    || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN
    || ''
  ).trim() || crypto.randomBytes(24).toString('hex');

  const authGate = createAuthAndPolicyGate({
    runtimeSidecarToken,
    tokenEq,
    getConsoleToken,
    renderConsoleAuthHtml,
    tokenResolver,
    tokenlessAgentAllowedPrefixes,
    adminOnlyV2Paths,
    getCfg,
    getCurrentMode,
    socialV2,
    activeTurnReadOnlyLeases,
    canonicalV2Key,
    evaluateScopedMcpAccess,
    getSlangStoreWritable,
    getStickerStoreWritable,
  });

  async function handleGamesInternal(req, res, url, readBody, sendJson) {
    const remoteAddr = String(req.socket?.remoteAddress || '');
    const isLoopOnly = remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
    const internalSec = String(req.headers['x-ayl-internal-secret'] || '');
    if (!isLoopOnly || req.headers['x-forwarded-for'] || !deps.gameCenterRuntime?.verifyInternalSecret?.(internalSec)) {
      sendJson({ ok: false, error: 'forbidden' }, 403);
      return;
    }
    const body = await readBody();
    if (url.pathname === '/api/games/_internal/ai-turn') {
      const onReqClose = () => {
        if (!res.writableEnded) {
          try { deps.gameCenterRuntime.cancelInternalAiTurn?.(); } catch {}
        }
      };
      req.on('close', onReqClose);
      try {
        const decision = await deps.gameCenterRuntime.handleInternalAiTurn(body || {});
        if (!res.writableEnded) sendJson({ ok: true, decision });
      } finally {
        req.off?.('close', onReqClose);
      }
      return;
    }
    if (url.pathname === '/api/games/_internal/room-event') {
      deps.gameCenterRuntime.handleInternalRoomEvent(body || {});
      sendJson({ ok: true });
      return;
    }
    if (url.pathname === '/api/games/_internal/player-avatar') {
      const result = await deps.gameCenterRuntime.handleInternalPlayerAvatar(body || {});
      sendJson(result, 200);
      return;
    }
    if (url.pathname === '/api/games/_internal/bgm-control') {
      const result = await deps.gameCenterRuntime.handleInternalBgmControl(body || {});
      sendJson(result, 200);
      return;
    }
    sendJson({ ok: false, error: 'not found' }, 404);
  }

  server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`); }
    catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'Connection': 'close' });
      res.end(JSON.stringify({ ok: false, error: '无效的请求地址' }));
      return;
    }

    const isSidecarReq = Boolean(req.__isSidecarPort);
    const remoteAddr = String(req.socket?.remoteAddress || '').trim().toLowerCase();
    const isLoopback = isSidecarReq || remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
    const { SECURITY_HEADERS, sendJson, readBody } = createHttpHelpers({
      req, res, url, isSidecarReq, maskTtsConfig, guardResponseAlive, markConnectionClose, log,
    });

    const boundBridgePort = server.address()?.port ?? port;
    const boundPort = isSidecarReq ? (req.socket?.localPort ?? boundBridgePort) : boundBridgePort;
    const corsState = checkHostAndCors({
      req, res, isSidecarReq, boundPort, boundBridgePort, SECURITY_HEADERS, sendJson,
    });
    if (corsState.handled) return;

    if (await handlePublicStaticAndAvatar({
      req, res, url, isSidecarReq, CODE_ROOT, SECURITY_HEADERS, sendJson,
      isVirtualSystemFriend, isBlockedAvatarUid, proxyAwareFetch, qqAvatarCache,
    })) {
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/generic/v1/message') {
      const ctype = String(req.headers['content-type'] ?? '');
      if (!ctype.toLowerCase().includes('application/json')) {
        sendJson({ ok: false, error: '请求必须是 application/json' }, 415);
        return;
      }
      await genericAdapter.handleHttpMessage(req, res, url, readBody, sendJson);
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/games/_internal/')) {
      await handleGamesInternal(req, res, url, readBody, sendJson);
      return;
    }

    const access = authGate.evaluateRequestAccess({
      req, res, url, isSidecarReq, boundPort,
      isTrustedPluginOrigin: corsState.isTrustedPluginOrigin,
      SECURITY_HEADERS, sendJson,
    });
    if (!access.allowed) return;

    const { closedAgentMedia, consoleToken, tokenMatches } = access;
    const cfg = getCfg();
    const currentMode = getCurrentMode();

    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const pageHeaders = {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-cache, no-store, must-revalidate',
          ...SECURITY_HEADERS,
        };
        try {
          let html = readConsoleHtmlCached(CODE_ROOT);
          const verSuffix = encodeURIComponent(getConsoleAssetVer());
          html = html
            .replace(/href="(\/styles\/[a-z0-9/-]+\.css)(?:\?[^"]*)?"/gi, `href="$1?v=${verSuffix}"`)
            .replace(/src="(\/views\/[a-z0-9/-]+\.js)(?:\?[^"]*)?"/gi, `src="$1?v=${verSuffix}"`);
          if (isSidecarReq) {
            const bootPayload = JSON.stringify({ embedded: true, bridgePort: boundBridgePort }).replace(/</g, '\\u003c');
            const bootScript = `<script src="/preload.js"></script>\n<script>window.__CAT_SIDECAR__=${bootPayload};</script>`;
            html = html.replace('<head>', () => `<head>\n${bootScript}`);
            const urlTok = String(url.searchParams.get('sidecarToken') ?? url.searchParams.get('token') ?? '').trim();
            if (urlTok && tokenEq(urlTok, runtimeSidecarToken)) {
              pageHeaders['set-cookie'] = buildHttpOnlyCookie(IPC_COOKIES.SIDECAR_TOKEN, runtimeSidecarToken);
            }
          }
          const { body: htmlOut, gzipped: htmlGz } = negotiateGzipPayload(req, html, 1024);
          res.writeHead(200, { ...pageHeaders, vary: 'Accept-Encoding', ...(htmlGz ? { 'content-encoding': 'gzip' } : {}) });
          res.end(htmlOut);
        } catch {
          res.writeHead(500, pageHeaders);
          res.end('控制台页面缺失：public/console.html');
        }
        return;
      }

      if (req.method === 'GET' && (url.pathname === '/pet' || url.pathname === '/pet.html')) {
        const petHeaders = {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'self' data: blob:; img-src 'self' data: blob: https: http:; media-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:",
          ...(isSidecarReq ? {} : { 'X-Frame-Options': 'SAMEORIGIN' }),
          'content-type': 'text/html; charset=utf-8',
        };
        if (consoleToken && tokenMatches) {
          petHeaders['set-cookie'] = buildHttpOnlyCookie(IPC_COOKIES.CONSOLE_TOKEN, consoleToken);
        }
        try {
          let petHtml = fs.readFileSync(path.join(CODE_ROOT, 'public', 'pet.html'), 'utf8');
          const verSuffix = encodeURIComponent(getConsoleAssetVer());
          petHtml = petHtml.replace(/(src|href)="(\/pet-assets\/[a-z0-9_./-]+\.(?:js|mjs|css))(?:\?[^"]*)?"/gi, `$1="$2?v=${verSuffix}"`);
          const { body: petOut, gzipped: petGz } = negotiateGzipPayload(req, petHtml, 1024);
          res.writeHead(200, { ...petHeaders, vary: 'Accept-Encoding', ...(petGz ? { 'content-encoding': 'gzip' } : {}) });
          res.end(petOut);
        } catch {
          res.writeHead(500, petHeaders);
          res.end('桌宠页面缺失：public/pet.html');
        }
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        const rs = readRoleState();
        const dshReady = getDshReady();
        const isAgyBackend = getIsAgyBackend();
        const api = getApi();
        if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
          sendJson({
            mode: currentMode,
            role: rs.role ?? null,
            roleMode: rs.mode ?? 'active',
            dshReady,
            socialV2Paused: socialV2.paused,
          });
          return;
        }
        if (isAgyBackend) {
          try { await api.refreshClientLsStatus?.({ force: false }); } catch {}
        }
        const agyStatus = isAgyBackend ? (api.getLiveStatus?.() ?? null) : null;
        const agyReady = isAgyBackend ? isAgyEngineReady(agyStatus) : false;
        if (agyStatus) agyStatus.engineReady = agyReady;
        const ffmpegInfo = getCachedFfmpegInfo(cfg.socialV2?.voice?.ffmpegPath || null);
        sendJson({
          version: PLUGIN_VERSION,
          backend: cfg.backend,
          mode: currentMode,
          closedAgentPreset: getClosedAgentPreset(),
          role: rs.role ?? null,
          roleMode: rs.mode ?? 'active',
          dshReady: isAgyBackend ? (dshReady || agyReady) : dshReady,
          dshConnected: isAgyBackend ? agyReady : dshReady,
          agy: agyStatus,
          ownerQQ: cfg.ownerQQ ?? null,
          allowGroups: cfg.allow?.groups ?? [],
          allowPrivate: cfg.allow?.private ?? [],
          socialV2Paused: socialV2.paused,
          onebot: onebotHealthSnapshot(),
          wechat: wechatHealthSnapshot(),
          ffmpeg: ffmpegInfo,
          observability: runtimeMetrics.getSnapshot({
            silenceJudgeStats: silenceJudge.getStats(),
            onebot: { ...onebotHealthSnapshot(), mode: cfg.onebot?.mode || 'hybrid' },
            agy: agyStatus,
            ffmpeg: ffmpegInfo,
            sseClients: activeLiveSseStreams?.size || 0,
            sqliteDbPath: sqliteMemory?.shadowPath || path.join(ROOT, 'memory-store', '.shadow', 'index.sqlite'),
            activeSessions: Object.keys(getState().sessions || {}).length,
          }),
          httpGatewayDomains: bridgeRouter.getDomainStats?.() || null,
          bilibili: {
            ...(await biliClient.getStatus({
              verifyOnline: false,
              dailyCommentLimit: cfg.bilibili?.dailyCommentLimit ?? 10,
            })),
            enabled: Boolean(cfg.bilibili?.enabled),
            ownerMid: cfg.bilibili?.ownerMid || '',
            ownerName: cfg.bilibili?.ownerName || '主人',
            pollerRunning: biliRuntime.running,
            lastPollAt: biliRuntime.lastPollAt,
          },
          consolePort: boundBridgePort,
          reverseWsUrl: `ws://127.0.0.1:${boundBridgePort}${cfg.onebot?.reversePath || '/onebot/v11/ws'}`,
          sidecarMode: Boolean(process.env.QQ_CAT_SIDECAR_MODE),
          dataDir: ROOT,
          uiAssetVer: getConsoleAssetVer(),
          pluginVersion: getLocalVersionInfo(CODE_ROOT),
          activity: readActivityTail(100),
        });
        return;
      }

      if (await handleConsoleDoctorRoutes(req, url, {
        readBody, sendJson, rootDir: ROOT, cfg, isAgyBackend: getIsAgyBackend(),
        api: getApi(), getDshReady, isAgyEngineReady, onebotHealthSnapshot, getSelfUserId,
        boundBridgePort, getStateWritable, sqliteMemory, runtimeDb, slowWorkerPool,
        elasticRollover, extensionManager, botPermissions, autoHealWatchdog, semanticAux,
        drainSlowRuntimeQueue,
      })) {
        return;
      }

      if (await bridgeRouter(req, res, url, { readBody, sendJson, closedAgentMedia, isLoopback })) {
        return;
      }
      sendJson({ ok: false, error: 'not found' }, 404);
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      sendJson({ ok: false, error: error?.message ?? String(error) }, status);
    }
  });

  setConsoleServerRef(server);
  server.on('upgrade', (req, socket, head) => {
    try {
      const wechatBot = getWechatBot();
      const bot = getBot();
      if (!wechatBot?.handleUpgrade?.(req, socket, head) && !bot.handleUpgrade(req, socket, head) && !genericAdapter.handleUpgrade(req, socket, head)) {
        socket.destroy();
      }
    } catch {
      try { socket.destroy(); } catch {}
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const actual = server.address()?.port ?? port;
    deps.desktopPetRuntime?.setConsoleTokenGetter?.(getConsoleToken);
    deps.gameCenterRuntime?.setBridgePort?.(actual);
    deps.desktopPetRuntime?.bindServerPort?.(actual, (boundP) => {
      const u = new URL(`http://127.0.0.1:${boundP}/pet`);
      const liveTok = typeof getConsoleToken === 'function' ? String(getConsoleToken() || '').trim() : '';
      if (liveTok) u.searchParams.set('token', liveTok);
      u.searchParams.set('mode', 'popup');
      return u.toString();
    });
    log(`本地桥接与反向 WS 网关已启动：http://127.0.0.1:${actual} (反向 WS: ws://127.0.0.1:${actual}${getCfg().onebot?.reversePath || '/onebot/v11/ws'})`);
  });
  server.on('error', (error) => {
    log(`桥接端口服务错误: ${error?.message ?? error}`);
    if (error?.code === 'EADDRINUSE') {
      if (process.env.QQ_CAT_SIDECAR_MODE) {
        const probe = probeExistingBridgePort(port, (pRes) => {
          pRes.resume();
          if (pRes.statusCode === 200 || pRes.statusCode === 401 || pRes.statusCode === 403) {
            log(`⚠️ 检测到固定桥接端口 ${port} 已有本桥接实例在线，退出当前重复 Sidecar 后端实例以防止双活竞争`);
            releaseLock();
            process.exit(0);
            return;
          }
          log(`⚠️ 固定桥接端口 ${port} 已被外部程序占用，自动改为系统分配空闲端口运行（可在控制台修改 consolePort）`);
          server.listen(0, '127.0.0.1');
        });
        probe.on('error', () => {
          log(`⚠️ 固定桥接端口 ${port} 已被占用，自动改为系统分配空闲端口运行（可在控制台修改 consolePort）`);
          server.listen(0, '127.0.0.1');
        });
        probe.on('timeout', () => { probe.destroy(); });
        return;
      }
      console.error(`[bridge] 桥接端口 ${port} 已被占用（可能已有实例在运行），退出。`);
      process.exit(2);
    }
    process.exit(1);
  });

  const sidecarPort = parseInt(process.env.QQ_CAT_SIDECAR_PORT || '', 10);
  if (Number.isFinite(sidecarPort) && sidecarPort > 0 && sidecarPort !== port) {
    const sidecarServer = http.createServer((req, res) => {
      req.__isSidecarPort = true;
      server.emit('request', req, res);
    });
    sidecarServer.on('upgrade', (req, socket, head) => {
      try {
        const wechatBot = getWechatBot();
        const bot = getBot();
        if (!wechatBot?.handleUpgrade?.(req, socket, head) && !bot.handleUpgrade(req, socket, head)) socket.destroy();
      } catch {
        try { socket.destroy(); } catch {}
      }
    });
    sidecarServer.listen(sidecarPort, '127.0.0.1', () => {
      log(`Antigravity 客户端内嵌面板服务已就绪：http://127.0.0.1:${sidecarPort}`);
    });
    sidecarServer.on('error', (err) => {
      log(`Sidecar 面板监听异常: ${err?.message ?? err}`);
    });
  }
  return server;
}
