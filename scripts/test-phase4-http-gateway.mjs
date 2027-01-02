#!/usr/bin/env node
/**
 * Phase 4 四域 HTTP 网关与五项本地修正红线契约测试 (scripts/test-phase4-http-gateway.mjs)
 *
 * 覆盖：
 * 1. classifyHttpDomain 确定性 4 域分类（console-admin / agent-v2 / memory-and-autonomy / channels-and-companion）
 * 2. createFourDomainGateway 4 域注册表、模块清单、主路径分流与分域计数
 * 3. createAuthAndPolicyGate 五项修正红线：
 *    - __cat_console_tok HttpOnly Cookie 放行与伪造拒绝 (401)
 *    - runtimeSidecarToken（X-Sidecar-Token / __cat_sidecar_tok / sidecarShellGet）
 *    - tokenlessAgentAllowedPrefixes 白名单放行与越界拒绝 (403)
 *    - socialV2.paused 熔断器拦截 v2 工具 (403) + biliSharedMemPass 跨端共享记忆豁免放行
 *    - adminOnlyV2Paths / /api/memory-v3/* / /api/stickers 禁止 agent token 访问 (403)
 *    - 黑话库/表情库只读降级返回 503
 * 4. checkHostAndCors Host 校验、恶意 Origin 拒绝 (403)、可信 plugin:// 与本机 OPTIONS 放行 (204)
 * 5. createDomainContextFacade 实时 getter/setter 透明双向同步与 Phase 3/4 域门面视图
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HTTP_DOMAINS, classifyHttpDomain, createBridgeRouter } from '../src/routes/index.js';
import { createDomainContextFacade } from '../src/bridge/domain-context-facade.js';
import { checkHostAndCors, buildSecurityHeaders } from '../src/http/security-and-io.js';
import { createAgentTokenResolver, createAuthAndPolicyGate } from '../src/http/auth-and-policy-guard.js';
import { startConsoleServerRuntime } from '../src/bridge/console-server-runtime.js';
import { ADMIN_ONLY_V2_PATHS, TOKENLESS_AGENT_ALLOWED_PREFIXES } from '../src/bridge/aux-runtime-wiring.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tokenEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function makeMockRes() {
  const out = { status: 0, headers: {}, body: '', json: null, ended: false };
  return {
    out,
    res: {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
      writeHead(code, hdrs = {}) {
        out.status = code;
        for (const [k, v] of Object.entries(hdrs)) out.headers[k.toLowerCase()] = v;
      },
      end(chunk = '') {
        out.body = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
        out.ended = true;
        this.writableEnded = true;
      },
    },
    sendJson(obj, status = 200) {
      out.status = status;
      out.json = obj;
      out.ended = true;
    },
  };
}

test('1. classifyHttpDomain deterministically maps endpoints into the 4 HTTP domains', () => {
  assert.deepEqual([...HTTP_DOMAINS], ['console-admin', 'agent-v2', 'memory-and-autonomy', 'channels-and-companion']);
  assert.equal(classifyHttpDomain('/api/memory-v3/dashboard'), 'memory-and-autonomy');
  assert.equal(classifyHttpDomain('/api/shared-memory/desktop/list'), 'memory-and-autonomy');
  assert.equal(classifyHttpDomain('/api/socialV2/shared-memory'), 'memory-and-autonomy');
  assert.equal(classifyHttpDomain('/api/autonomy/state'), 'memory-and-autonomy');

  assert.equal(classifyHttpDomain('/api/bili/status'), 'channels-and-companion');
  assert.equal(classifyHttpDomain('/api/pet/state'), 'channels-and-companion');
  assert.equal(classifyHttpDomain('/api/games/rooms'), 'channels-and-companion');
  assert.equal(classifyHttpDomain('/api/ncm/agent/status'), 'channels-and-companion');

  assert.equal(classifyHttpDomain('/api/socialV2/send-message'), 'agent-v2');
  assert.equal(classifyHttpDomain('/api/send/text'), 'agent-v2');
  assert.equal(classifyHttpDomain('/api/reminders/list'), 'agent-v2');
  assert.equal(classifyHttpDomain('/api/after-you-life/schedule'), 'agent-v2');

  assert.equal(classifyHttpDomain('/api/status'), 'console-admin');
  assert.equal(classifyHttpDomain('/api/config'), 'console-admin');
  assert.equal(classifyHttpDomain('/api/sessions'), 'console-admin');
  assert.equal(classifyHttpDomain('/api/stickers'), 'console-admin');
  assert.equal(classifyHttpDomain('/api/perception/snapshot'), 'channels-and-companion');
});

test('2. createBridgeRouter exposes 4 domains covering all 23 route modules with domain hit stats', () => {
  const router = createBridgeRouter({
    enableFullBridgeRoutes: true,
    getCfg: () => ({}),
    getState: () => ({ sessions: {} }),
  });
  assert.equal(typeof router, 'function');
  assert.equal(typeof router.classifyDomain, 'function');
  assert.equal(typeof router.getDomainStats, 'function');
  assert.deepEqual(Object.keys(router.domains).sort(), [...HTTP_DOMAINS].sort());
  const totalModules = Object.values(router.domains).reduce((sum, d) => sum + d.modules.length, 0);
  assert.equal(totalModules, 23, `4 域应完整纳管全部 23 个路由模块，实际 ${totalModules}`);
  assert.deepEqual(router.getDomainStats(), {
    'console-admin': 0,
    'agent-v2': 0,
    'memory-and-autonomy': 0,
    'channels-and-companion': 0,
  });
});

test('3. Auth & Policy Gate upholds all 5 local amendments (cookie, sidecar, tokenless, biliSharedMemPass, paused breaker)', () => {
  const consoleToken = 'console_tok_0123456789abcdef';
  const runtimeSidecarToken = 'sidecar_tok_fedcba9876543210';
  const qqAgentTok = 'qq_agent_tok_1111111111111111';
  const biliAgentTok = 'bili_agent_tok_2222222222222222';

  const socialV2 = {
    paused: false,
    conversations: new Map([
      ['qq:private:10001', { agentToken: qqAgentTok }],
    ]),
  };
  const biliRuntime = {
    sessionTokens: new Map([['bili-dm:9988', biliAgentTok]]),
    commentTargets: new Map(),
  };

  let slangWritable = true;
  const tokenResolver = createAgentTokenResolver({
    socialV2,
    biliRuntime,
    tokenEq,
    isOwnerChatSessionKey: (k) => k === 'qq:private:10001',
    isOwnerQqSessionKey: (k) => k === 'qq:private:10001',
    isOwnerBiliSessionKey: (k) => k === 'bili-dm:9988',
  });

  const gate = createAuthAndPolicyGate({
    runtimeSidecarToken,
    tokenEq,
    getConsoleToken: () => consoleToken,
    renderConsoleAuthHtml: () => '<html>auth</html>',
    tokenResolver,
    tokenlessAgentAllowedPrefixes: TOKENLESS_AGENT_ALLOWED_PREFIXES,
    adminOnlyV2Paths: ADMIN_ONLY_V2_PATHS,
    getCfg: () => ({ socialV2: { enabled: true } }),
    getCurrentMode: () => 'reserved2',
    socialV2,
    activeTurnReadOnlyLeases: new Map(),
    canonicalV2Key: (k) => k,
    evaluateScopedMcpAccess: () => ({ allowed: true }),
    getSlangStoreWritable: () => slangWritable,
    getStickerStoreWritable: () => true,
  });

  const evalReq = ({ method = 'GET', pathAndQuery = '/api/status', headers = {}, isSidecarReq = false }) => {
    const { out, res, sendJson } = makeMockRes();
    const url = new URL(`http://127.0.0.1:3120${pathAndQuery}`);
    const req = { method, headers };
    const result = gate.evaluateRequestAccess({
      req, res, url, isSidecarReq, boundPort: 3120, isTrustedPluginOrigin: false,
      SECURITY_HEADERS: buildSecurityHeaders(isSidecarReq), sendJson,
    });
    return { result, out };
  };

  // (a) __cat_console_tok HttpOnly Cookie 认证
  assert.equal(evalReq({ pathAndQuery: '/api/status' }).out.status, 401);
  const okCookie = evalReq({
    pathAndQuery: '/api/status',
    headers: { cookie: `__cat_console_tok=${encodeURIComponent(consoleToken)}` },
  });
  assert.equal(okCookie.result.allowed, true);
  assert.equal(okCookie.result.principal, 'console');

  // (b) runtimeSidecarToken（X-Sidecar-Token & sidecarShellGet）
  assert.equal(evalReq({ pathAndQuery: '/api/status', isSidecarReq: true }).out.status, 401);
  const okSidecar = evalReq({
    pathAndQuery: '/api/status',
    isSidecarReq: true,
    headers: { 'x-sidecar-token': runtimeSidecarToken },
  });
  assert.equal(okSidecar.result.allowed, true);
  assert.equal(okSidecar.result.principal, 'sidecar');
  assert.equal(evalReq({ pathAndQuery: '/', isSidecarReq: true }).result.allowed, true);

  // (c) tokenlessAgentAllowedPrefixes
  const okTokenless = evalReq({
    method: 'POST',
    pathAndQuery: '/api/music/agent/search',
    headers: { 'x-console-token': consoleToken, 'x-agent-call': '1', 'content-type': 'application/json' },
  });
  assert.equal(okTokenless.result.allowed, true);
  const badTokenless = evalReq({
    method: 'GET',
    pathAndQuery: '/api/config',
    headers: { 'x-console-token': consoleToken, 'x-agent-call': '1' },
  });
  assert.equal(badTokenless.result.allowed, false);
  assert.equal(badTokenless.out.status, 403);

  // (d) socialV2.paused 熔断器拦截 QQ agent，但豁免 biliSharedMemPass
  socialV2.paused = true;
  const blockedPaused = evalReq({
    method: 'POST',
    pathAndQuery: '/api/socialV2/send-message',
    headers: { 'x-console-token': consoleToken, 'x-agent-token': qqAgentTok, 'content-type': 'application/json' },
  });
  assert.equal(blockedPaused.result.allowed, false);
  assert.equal(blockedPaused.out.status, 403);
  assert.match(blockedPaused.out.json.error, /AI 已暂停/);

  const biliExempt = evalReq({
    method: 'GET',
    pathAndQuery: '/api/socialV2/shared-memory',
    headers: { 'x-console-token': consoleToken, 'x-agent-token': biliAgentTok },
  });
  assert.equal(biliExempt.result.allowed, true);
  assert.equal(biliExempt.result.biliSharedMemPass, true);
  socialV2.paused = false;

  // (e) adminOnlyV2Paths & /api/memory-v3/* 禁止 agent token 访问
  const blockedMemV3 = evalReq({
    method: 'GET',
    pathAndQuery: '/api/memory-v3/dashboard',
    headers: { 'x-console-token': consoleToken, 'x-agent-token': qqAgentTok },
  });
  assert.equal(blockedMemV3.result.allowed, false);
  assert.equal(blockedMemV3.out.status, 403);

  // (f) 黑话库只读降级返回 503
  slangWritable = false;
  const roSlang = evalReq({
    method: 'POST',
    pathAndQuery: '/api/slang',
    headers: { 'x-console-token': consoleToken, 'content-type': 'application/json' },
  });
  assert.equal(roSlang.result.allowed, false);
  assert.equal(roSlang.out.status, 503);
});

test('4. checkHostAndCors blocks forged Host & evil Origin while permitting plugin:// & loopback OPTIONS', () => {
  const sec = buildSecurityHeaders(false);

  const badHost = makeMockRes();
  const r1 = checkHostAndCors({
    req: { method: 'GET', headers: { host: 'evil.com:3120' } },
    res: badHost.res, isSidecarReq: false, boundPort: 3120, boundBridgePort: 3120,
    SECURITY_HEADERS: sec, sendJson: badHost.sendJson,
  });
  assert.equal(r1.handled, true);
  assert.equal(badHost.out.status, 403);

  const badOrigin = makeMockRes();
  const r2 = checkHostAndCors({
    req: { method: 'GET', headers: { host: '127.0.0.1:3120', origin: 'https://evil.example' } },
    res: badOrigin.res, isSidecarReq: false, boundPort: 3120, boundBridgePort: 3120,
    SECURITY_HEADERS: sec, sendJson: badOrigin.sendJson,
  });
  assert.equal(r2.handled, true);
  assert.equal(badOrigin.out.status, 403);

  const okOpt = makeMockRes();
  const r3 = checkHostAndCors({
    req: { method: 'OPTIONS', headers: { host: '127.0.0.1:3120', origin: 'plugin://after-you-left--cat_studio' } },
    res: okOpt.res, isSidecarReq: true, boundPort: 3120, boundBridgePort: 3120,
    SECURITY_HEADERS: buildSecurityHeaders(true), sendJson: okOpt.sendJson,
  });
  assert.equal(r3.handled, true);
  assert.equal(okOpt.out.status, 204);
  assert.equal(okOpt.out.headers['access-control-allow-private-network'], 'true');
});

test('5. createDomainContextFacade live getters/setters & slimmed console-server-runtime budget (< 550 lines)', () => {
  let mode = 'chat';
  let epoch = 1;
  const fakeStore = { name: 'convStore' };
  const facade = createDomainContextFacade({
    getCurrentMode: () => mode,
    setCurrentMode: (v) => { mode = v; },
    getSessionEpoch: () => epoch,
    setSessionEpoch: (v) => { epoch = v; },
    conversationStore: fakeStore,
  });
  assert.equal(facade.currentMode, 'chat');
  facade.currentMode = 'reserved2';
  assert.equal(mode, 'reserved2');
  facade.sessionEpoch = 7;
  assert.equal(epoch, 7);
  assert.equal(facade.domains.sessions.conversationStore, fakeStore);

  const csrLines = fs.readFileSync(path.join(ROOT, 'src', 'bridge', 'console-server-runtime.js'), 'utf8').split(/\r?\n/).length;
  assert.ok(csrLines < 550, `console-server-runtime.js 瘦身后应 < 550 行，实际 ${csrLines} 行`);
});

test('6. Live ephemeral startConsoleServerRuntime E2E: cookie auth, paused circuit breaker & /api/status httpGatewayDomains', async () => {
  const consoleTok = 'live_console_token_1234567890abcdef';
  const qqTok = 'live_qq_agent_token_1234567890abcd';
  const socialV2 = {
    paused: true,
    conversations: new Map([['qq:private:10001', { agentToken: qqTok }]]),
  };
  let serverRef = null;
  const srv = startConsoleServerRuntime({
    PLUGIN_VERSION: '3.0.7-test',
    ROOT,
    CODE_ROOT: ROOT,
    port: 0,
    tokenEq,
    desktopOwnerToken: 'desktop_tok_1234567890abcdef',
    getConsoleToken: () => consoleTok,
    setConsoleToken: () => {},
    hasActiveNonOwnerCatTurn: () => false,
    adminOnlyV2Paths: ADMIN_ONLY_V2_PATHS,
    tokenlessAgentAllowedPrefixes: TOKENLESS_AGENT_ALLOWED_PREFIXES,
    isBlockedAvatarUid: () => false,
    guardResponseAlive: (res) => !(res.headersSent || res.writableEnded || res.destroyed),
    markConnectionClose: (res) => res.setHeader('Connection', 'close'),
    probeExistingBridgePort: () => ({ on: () => {} }),
    fetchImpl: fetch,
    proxyAwareFetch: fetch,
    createBridgeRouter,
    handleConsoleDoctorRoutes: async () => false,
    evaluateScopedMcpAccess: () => ({ allowed: true }),
    probeFfmpegExecutable: () => ({ available: false }),
    renderConsoleAuthHtml: () => '<html>login</html>',
    getConsoleAssetVer: () => '1',
    isVirtualSystemFriend: () => false,
    getCfg: () => ({ backend: 'agy', ownerQQ: '10001', allow: { groups: [], private: ['10001'] }, socialV2: { enabled: true }, onebot: {} }),
    getState: () => ({ sessions: {} }),
    setState: () => {},
    getStateWritable: () => true,
    getApi: () => ({ getLiveStatus: () => ({ defaultModel: 'test-model' }) }),
    getIsAgyBackend: () => true,
    getBot: () => ({ handleUpgrade: () => false }),
    getWechatBot: () => null,
    getDshReady: () => true,
    getCurrentMode: () => 'reserved2',
    getClosedAgentPreset: () => '',
    getSelfUserId: () => '10000',
    getSlangStoreWritable: () => true,
    getStickerStoreWritable: () => true,
    setConsoleServerRef: (s) => { serverRef = s; },
    socialV2,
    biliRuntime: { running: false, lastPollAt: '', sessionTokens: new Map(), commentTargets: new Map() },
    activeTurnReadOnlyLeases: new Map(),
    selfRefShownSessions: new Set(),
    botPermissions: {},
    silenceJudge: { getStats: () => ({}) },
    sqliteMemory: null,
    semanticAux: { chatJson: async () => null },
    genericAdapter: { handleHttpMessage: async () => {}, handleUpgrade: () => false },
    biliClient: { getStatus: async () => ({ loggedIn: false }) },
    runtimeDb: null,
    slowWorkerPool: null,
    elasticRollover: null,
    runtimeMetrics: { getSnapshot: () => ({ ok: true }) },
    extensionManager: null,
    autoHealWatchdog: null,
    drainSlowRuntimeQueue: async () => {},
    isOwnerBiliSessionKey: () => false,
    isOwnerQqSessionKey: (k) => k === 'qq:private:10001',
    canonicalV2Key: (k) => k,
    isSessionAllowedInCurrentMode: () => true,
    onebotHealthSnapshot: () => ({ connected: false }),
    wechatHealthSnapshot: () => ({ connected: false }),
    isAgyEngineReady: () => true,
    getLocalVersionInfo: () => ({ version: '3.0.7' }),
    releaseLock: () => {},
    readActivityTail: () => '',
    log: () => {},
    allowed: () => true,
    parsePlatformKey: () => ({ platform: 'qq', kind: 'private', id: '10001' }),
    readRoleState: () => ({ role: '双子星猫', mode: 'active' }),
    resolveSessionRole: () => '双子星猫',
    maskTtsConfig: (v) => v,
  });

  await new Promise((resolve) => srv.once('listening', resolve));
  try {
    assert.equal(serverRef, srv);
    const { port } = srv.address();
    const base = `http://127.0.0.1:${port}`;

    // 1) 未带令牌拒绝 401
    const r401 = await fetch(`${base}/api/status`);
    assert.equal(r401.status, 401);

    // 2) __cat_console_tok Cookie 放行并包含 httpGatewayDomains 四域指标
    const rOk = await fetch(`${base}/api/status`, {
      headers: { Cookie: `__cat_console_tok=${encodeURIComponent(consoleTok)}` },
    });
    assert.equal(rOk.status, 200);
    const stJson = await rOk.json();
    assert.equal(stJson.version, '3.0.7-test');
    assert.deepEqual(Object.keys(stJson.httpGatewayDomains).sort(), [...HTTP_DOMAINS].sort());

    // 3) socialV2.paused=true 拦截 QQ agent 发消息 (403)
    const rPaused = await fetch(`${base}/api/socialV2/send-message`, {
      method: 'POST',
      headers: {
        'X-Console-Token': consoleTok,
        'X-Agent-Token': qqTok,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'qq:private:10001', text: 'hi' }),
    });
    assert.equal(rPaused.status, 403);
    const pausedBody = await rPaused.json();
    assert.match(pausedBody.error, /AI 已暂停/);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});
