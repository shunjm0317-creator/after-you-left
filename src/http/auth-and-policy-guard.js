/**
 * L6 统一 HTTP 鉴权、会话令牌识别与策略/熔断门禁 (src/http/auth-and-policy-guard.js)
 *
 * 严格承接并固化 5 项本地修正红线：
 * 1. `__cat_console_tok` HttpOnly Cookie / `X-Console-Token` / `?token=` 控制台认证；
 * 2. `runtimeSidecarToken`（`X-Sidecar-Token` / `?sidecarToken=` / `__cat_sidecar_tok` / `sidecarShellGet`）；
 * 3. `X-Agent-Call` 的 `tokenlessAgentAllowedPrefixes` 放行清单；
 * 4. B 站 `biliSharedMemPass` 跨端共享记忆豁免；
 * 5. `socialV2.paused` 熔断器 + `cfg.socialV2.enabled === false` + `reserved2` 模式检查 + `evaluateScopedMcpAccess` + 只读降级 503 保护。
 */
import crypto from 'node:crypto';
import { readBridgeCookie } from './security-and-io.js';
import { IPC_HEADERS, IPC_COOKIES } from '../shared/ipc-contracts.js';

export const AGENT_ALLOWED_PREFIXES = Object.freeze([
  '/api/socialV2/',
  '/api/send/',
  '/api/images/',
  '/api/bili/agent/',
  '/api/douyin/agent/',
  '/api/qzone/agent/',
  '/api/ncm/agent/',
  '/api/music/agent/',
  '/api/remote-task/agent/',
  '/api/group-admin/agent/',
  '/api/perception/agent/',
]);

const CLOSED_AGENT_MEDIA_PATHS = new Set([
  '/api/socialV2/sticker-list',
  '/api/socialV2/sticker-image',
  '/api/socialV2/send-sticker',
  '/api/socialV2/self-image',
  '/api/socialV2/shared-memory',
  '/api/socialV2/shared-memory-add',
]);

export function createAgentTokenResolver({
  socialV2,
  biliRuntime,
  tokenEq,
  isOwnerChatSessionKey,
  isOwnerQqSessionKey,
  isOwnerBiliSessionKey,
}) {
  const v2AgentTokenIndex = new Map();
  const biliAgentTokenIndex = new Map();

  const lookupV2SessionByAgentToken = (token) => {
    if (typeof token !== 'string' || !token) return null;
    const cachedKey = v2AgentTokenIndex.get(token);
    if (cachedKey) {
      const st = socialV2.conversations.get(cachedKey);
      if (st?.agentToken && tokenEq(token, st.agentToken)) {
        return [cachedKey, st];
      }
      v2AgentTokenIndex.delete(token);
    }
    v2AgentTokenIndex.clear();
    let matched = null;
    for (const [k, st] of socialV2.conversations.entries()) {
      if (st?.agentToken) {
        v2AgentTokenIndex.set(st.agentToken, k);
        if (!matched && tokenEq(token, st.agentToken)) matched = [k, st];
      }
    }
    return matched;
  };

  const lookupBiliSessionByAgentToken = (token) => {
    if (typeof token !== 'string' || !token) return null;
    const cachedBKey = biliAgentTokenIndex.get(token);
    if (cachedBKey) {
      const bTok = biliRuntime.sessionTokens.get(cachedBKey);
      if (bTok && tokenEq(token, bTok)) return [cachedBKey, bTok];
      biliAgentTokenIndex.delete(token);
    }
    biliAgentTokenIndex.clear();
    let matched = null;
    for (const [bKey, bTok] of biliRuntime.sessionTokens.entries()) {
      if (bTok) {
        biliAgentTokenIndex.set(bTok, bKey);
        if (!matched && tokenEq(token, bTok)) matched = [bKey, bTok];
      }
    }
    return matched;
  };

  const isLiveAgentToken = (token) => Boolean(lookupV2SessionByAgentToken(token) || lookupBiliSessionByAgentToken(token));
  const isBiliAgentToken = (token) => Boolean(lookupBiliSessionByAgentToken(token));

  const resolveAgentTokenIdentity = (token) => {
    if (typeof token !== 'string' || !token) {
      return { valid: false, kind: 'unknown', key: '', mid: '' };
    }
    const v2Hit = lookupV2SessionByAgentToken(token);
    if (v2Hit) {
      const [k] = v2Hit;
      const isOwnerChat = typeof isOwnerChatSessionKey === 'function'
        ? isOwnerChatSessionKey(k)
        : isOwnerQqSessionKey(k);
      return {
        valid: true,
        kind: isOwnerChat ? 'qq-owner' : 'qq-other',
        channel: String(k).startsWith('wechat:') ? 'wechat' : 'qq',
        key: k,
        mid: '',
      };
    }
    const biliHit = lookupBiliSessionByAgentToken(token);
    if (biliHit) {
      const [bKey, bTok] = biliHit;
      if (bTok && tokenEq(token, bTok)) {
        const dmMatch = /^bili-dm:(\d{1,20})$/.exec(bKey);
        if (dmMatch) {
          return {
            valid: true,
            kind: isOwnerBiliSessionKey(bKey) ? 'bili-owner-dm' : 'bili-friend-dm',
            key: bKey,
            mid: dmMatch[1],
          };
        }
        const inboxMatch = /^bili-inbox:(\d{1,20})$/.exec(bKey);
        if (inboxMatch) {
          const now = Date.now();
          const allowedCommentTargets = (biliRuntime.commentTargets.get(bKey) || []).filter((t) => now - t.createdAt < 2 * 3600_000);
          return { valid: true, kind: 'bili-inbox', key: bKey, mid: inboxMatch[1], allowedCommentTargets };
        }
        if (bKey === 'bili-roam' || bKey === 'bili-roam-comment') {
          const now = Date.now();
          const targets = [
            ...(biliRuntime.commentTargets.get('bili-roam') || []),
            ...(biliRuntime.commentTargets.get('bili-roam-comment') || []),
          ].filter((t) => now - t.createdAt < 2 * 3600_000);
          return { valid: true, kind: 'bili-roam', key: 'bili-roam', mid: '', allowedCommentTargets: targets };
        }
        return { valid: false, kind: 'unknown', key: bKey, mid: '' };
      }
    }
    return { valid: false, kind: 'unknown', key: '', mid: '' };
  };

  const isOwnerAgentToken = (token) => {
    const info = resolveAgentTokenIdentity(token);
    return Boolean(info.valid && (info.kind === 'qq-owner' || info.kind === 'bili-owner-dm'));
  };

  return Object.freeze({
    lookupV2SessionByAgentToken,
    lookupBiliSessionByAgentToken,
    isLiveAgentToken,
    isBiliAgentToken,
    resolveAgentTokenIdentity,
    isOwnerAgentToken,
  });
}

export function createAuthAndPolicyGate({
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
}) {
  function evaluateRequestAccess({
    req,
    res,
    url,
    isSidecarReq,
    boundPort,
    isTrustedPluginOrigin,
    SECURITY_HEADERS,
    sendJson,
  }) {
    const consoleToken = getConsoleToken();
    const suppliedSidecarToken = String(
      req.headers[IPC_HEADERS.SIDECAR_TOKEN]
      ?? url.searchParams.get('sidecarToken')
      ?? (isSidecarReq ? url.searchParams.get('token') : '')
      ?? readBridgeCookie(req, IPC_COOKIES.SIDECAR_TOKEN)
      ?? ''
    ).trim();
    const sidecarShellGet = isSidecarReq && req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/preload.js');
    const sidecarAuthOk = isSidecarReq && (
      sidecarShellGet
      || tokenEq(suppliedSidecarToken, runtimeSidecarToken)
    );
    const suppliedToken = String(url.searchParams.get('token') ?? req.headers[IPC_HEADERS.CONSOLE_TOKEN] ?? readBridgeCookie(req, IPC_COOKIES.CONSOLE_TOKEN) ?? '');
    const tokenMatches = sidecarAuthOk || (() => {
      if (!consoleToken) return false;
      const a = Buffer.from(suppliedToken, 'utf8');
      const b = Buffer.from(consoleToken, 'utf8');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    })();

    const isPerceptionMobileWebhook = req.method === 'POST' && url.pathname === '/api/perception/mobile/event';
    if (isPerceptionMobileWebhook) {
      const ctype = String(req.headers['content-type'] ?? '');
      if (!ctype.toLowerCase().includes('application/json')) {
        sendJson({ ok: false, error: '请求必须是 application/json' }, 415);
        return { allowed: false };
      }
      return {
        allowed: true,
        principal: 'perception_mobile',
        closedAgentMedia: false,
        biliSharedMemPass: false,
        consoleToken,
        tokenMatches: false,
      };
    }

    if (consoleToken && !tokenMatches) {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/pet' || url.pathname === '/pet.html')) {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
        res.end(renderConsoleAuthHtml(suppliedToken));
      } else {
        sendJson({ ok: false, error: '未授权：请提供控制台访问令牌' }, 401);
      }
      return { allowed: false };
    }

    if (req.headers['x-agent-call'] !== undefined) {
      const agentToken = req.headers['x-agent-token'];
      const hasToken = typeof agentToken === 'string' && agentToken !== '';
      if (hasToken && !tokenResolver.isLiveAgentToken(agentToken)) {
        sendJson({ ok: false, error: '未授权：智能体调用携带的会话令牌无效' }, 403);
        return { allowed: false };
      }
      if (!hasToken) {
        const prefixes = Array.isArray(tokenlessAgentAllowedPrefixes) ? tokenlessAgentAllowedPrefixes : [];
        const tokenlessAgentAllowed = url.pathname === '/api/status'
          || prefixes.some((pfx) => url.pathname.startsWith(pfx));
        if (!tokenlessAgentAllowed) {
          sendJson({ ok: false, error: '未授权：该接口的智能体调用必须携带有效的会话令牌' }, 403);
          return { allowed: false };
        }
      }
    }

    if (req.method !== 'GET') {
      const ctype = String(req.headers['content-type'] ?? '');
      if (!ctype.toLowerCase().includes('application/json')) {
        sendJson({ ok: false, error: '请求必须是 application/json' }, 415);
        return { allowed: false };
      }
      const origin = req.headers['origin'];
      if (origin && !isSidecarReq && !isTrustedPluginOrigin) {
        let originHost = '';
        try { originHost = new URL(String(origin)).host; } catch {}
        if (![`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`].includes(originHost)) {
          sendJson({ ok: false, error: '跨站请求被拒绝' }, 403);
          return { allowed: false };
        }
      }
    }

    const cfg = getCfg();
    const currentMode = getCurrentMode();
    const closedAgentMedia = currentMode === 'closed-agent' && CLOSED_AGENT_MEDIA_PATHS.has(url.pathname);
    const biliSharedMemPass = (url.pathname === '/api/socialV2/shared-memory' || url.pathname === '/api/socialV2/shared-memory-add')
      && tokenResolver.isBiliAgentToken(String(req.headers['x-agent-token'] || ''));

    if (req.headers['x-agent-token'] === '') {
      sendJson({ ok: false, error: 'agent token 不能为空' }, 403);
      return { allowed: false };
    }

    const isV2AgentActionPath = url.pathname.startsWith('/api/socialV2/')
      || url.pathname.startsWith('/api/send/')
      || url.pathname.startsWith('/api/images/')
      || url.pathname === '/api/music/agent/share';

    if (!closedAgentMedia && !biliSharedMemPass && socialV2.paused && req.headers['x-agent-token'] && isV2AgentActionPath) {
      sendJson({ ok: false, error: 'AI 已暂停，当前不允许执行 v2 工具' }, 403);
      return { allowed: false };
    }
    if (!closedAgentMedia && !biliSharedMemPass && cfg.socialV2?.enabled === false && req.headers['x-agent-token'] && isV2AgentActionPath) {
      sendJson({ ok: false, error: '二代模式已关闭，当前不允许执行 v2 工具' }, 403);
      return { allowed: false };
    }
    if (req.headers['x-agent-token'] && url.pathname.startsWith('/api/socialV2/') && currentMode !== 'reserved2' && !closedAgentMedia && !biliSharedMemPass) {
      sendJson({ ok: false, error: '该接口仅 reserved2 模式可用' }, 403);
      return { allowed: false };
    }

    if (req.headers['x-agent-token'] && !biliSharedMemPass) {
      const qKey = url.searchParams.has('key') ? String(url.searchParams.get('key') || '').trim() : '';
      const ident = tokenResolver.resolveAgentTokenIdentity(String(req.headers['x-agent-token']));
      if (ident?.key) {
        const canonIdent = canonicalV2Key(ident.key) || ident.key;
        const rawLease = activeTurnReadOnlyLeases.get(canonIdent);
        const validLease = (rawLease && rawLease.expiresAt > Date.now()) ? rawLease : null;
        if (rawLease && !validLease) activeTurnReadOnlyLeases.delete(canonIdent);
        const scCheck = evaluateScopedMcpAccess({
          boundKey: ident.key,
          requestedKey: qKey || ident.key,
          toolName: url.pathname,
          scopedReadOnlyMcp: cfg.socialV2?.fastPath?.scopedReadOnlyMcp === true,
          turnPolicy: validLease,
          canonicalizeKey: canonicalV2Key,
        });
        if (!scCheck.allowed) {
          sendJson({ ok: false, error: scCheck.reason, code: scCheck.code }, scCheck.status);
          return { allowed: false };
        }
      }
    }

    if (req.headers['x-agent-token'] && (
      adminOnlyV2Paths.includes(url.pathname)
      || url.pathname.startsWith('/api/memory-v2/')
      || url.pathname.startsWith('/api/memory-v3/')
      || (url.pathname === '/api/socialV2/feedback' && req.method === 'GET')
      || (url.pathname === '/api/socialV2/tool-log' && req.method === 'GET')
      || url.pathname === '/api/stickers'
      || url.pathname.startsWith('/api/stickers/')
    )) {
      sendJson({ ok: false, error: '该接口仅控制台可用' }, 403);
      return { allowed: false };
    }

    if (req.headers['x-agent-token']) {
      const agentAllowed = url.pathname === '/api/status'
        || url.pathname === '/api/authorize/read'
        || AGENT_ALLOWED_PREFIXES.some((pfx) => url.pathname.startsWith(pfx));
      if (!agentAllowed) {
        sendJson({ ok: false, error: '该接口仅控制台可用' }, 403);
        return { allowed: false };
      }
    }

    if (req.method !== 'GET') {
      const readonlyStore = (!getSlangStoreWritable() && (url.pathname === '/api/slang'
        || url.pathname === '/api/slang/clear'
        || url.pathname === '/api/slang/extract'
        || url.pathname === '/api/slang/research'
        || url.pathname.startsWith('/api/slang/batch-')
        || url.pathname === '/api/socialV2/slang/submit')) ? '黑话库'
        : (!getStickerStoreWritable() && (url.pathname === '/api/stickers/sync'
          || url.pathname === '/api/stickers/note'
          || url.pathname === '/api/stickers/remark'
          || url.pathname === '/api/stickers/batch-import'
          || url.pathname === '/api/stickers/auto-tag'
          || url.pathname === '/api/stickers/update'
          || url.pathname === '/api/stickers/delete'
          || url.pathname === '/api/socialV2/sticker-note'
          || url.pathname === '/api/socialV2/sticker-remark'
          || url.pathname === '/api/socialV2/collect-sticker')) ? '表情库'
          : '';
      if (readonlyStore) {
        sendJson({ ok: false, error: `${readonlyStore}处于只读降级状态（启动时加载失败，未覆盖原文件），本次修改不会落盘；请修复 state/ 下的对应文件后重启桥接` }, 503, { safeError: true });
        return { allowed: false };
      }
    }

    const principal = req.headers['x-agent-token']
      ? 'agent'
      : (sidecarAuthOk ? 'sidecar' : 'console');

    return {
      allowed: true,
      principal,
      closedAgentMedia,
      biliSharedMemPass,
      consoleToken,
      tokenMatches,
    };
  }

  return Object.freeze({ evaluateRequestAccess });
}
