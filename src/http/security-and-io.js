/**
 * L6 HTTP 安全头、Gzip 协商、Body 解析、Host/Origin/CORS 校验与静态资源/头像代理
 * (src/http/security-and-io.js)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const STATIC_ASSET_GZIP_CACHE = new Map();
const MAX_STATIC_GZIP_ENTRIES = 64;
const STATIC_ASSET_STAT_TTL_MS = 1500;

export function negotiateGzipPayload(req, rawPayload, minBytes = 1024) {
  const buf = Buffer.isBuffer(rawPayload) ? rawPayload : Buffer.from(String(rawPayload ?? ''), 'utf8');
  const acceptEnc = String(req?.headers?.['accept-encoding'] || '');
  if (buf.length < minBytes || !/\bgzip\b/i.test(acceptEnc)) {
    return { body: buf, gzipped: false };
  }
  return { body: zlib.gzipSync(buf, { level: 1 }), gzipped: true };
}

export function negotiateGzipPayloadAsync(req, rawPayload, minBytes = 1024) {
  const buf = Buffer.isBuffer(rawPayload) ? rawPayload : Buffer.from(String(rawPayload ?? ''), 'utf8');
  const acceptEnc = String(req?.headers?.['accept-encoding'] || '');
  if (buf.length < minBytes || !/\bgzip\b/i.test(acceptEnc)) {
    return Promise.resolve({ body: buf, gzipped: false });
  }
  return new Promise((resolve) => {
    zlib.gzip(buf, { level: 1 }, (err, compressed) => {
      if (err || !compressed) resolve({ body: buf, gzipped: false });
      else resolve({ body: compressed, gzipped: true });
    });
  });
}

export function readStaticAssetWithGzipCache(absPath, { nowMs = Date.now(), statTtlMs = STATIC_ASSET_STAT_TTL_MS } = {}) {
  const cached = STATIC_ASSET_GZIP_CACHE.get(absPath);
  if (cached && statTtlMs > 0 && (nowMs - cached.checkedAt) < statTtlMs) {
    return cached;
  }
  const st = fs.statSync(absPath);
  const sig = st.mtimeMs + ':' + st.size;
  if (cached && cached.sig === sig) {
    cached.checkedAt = nowMs;
    return cached;
  }
  const raw = fs.readFileSync(absPath);
  const gz = raw.length >= 1024 ? zlib.gzipSync(raw, { level: 6 }) : null;
  const entry = { sig, raw, gz, checkedAt: nowMs };
  if (STATIC_ASSET_GZIP_CACHE.size >= MAX_STATIC_GZIP_ENTRIES) {
    const oldest = STATIC_ASSET_GZIP_CACHE.keys().next().value;
    if (oldest) STATIC_ASSET_GZIP_CACHE.delete(oldest);
  }
  STATIC_ASSET_GZIP_CACHE.set(absPath, entry);
  return entry;
}

export function readBridgeCookie(reqObj, name) {
  const rawCookie = String(reqObj?.headers?.cookie || '');
  if (!rawCookie) return '';
  for (const part of rawCookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return part.slice(eq + 1).trim(); }
    }
  }
  return '';
}

export function buildSecurityHeaders(isSidecarReq) {
  if (isSidecarReq) {
    return {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self' data: blob:; img-src 'self' data: blob: https: http:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' plugin: vscode-webview: file: http://127.0.0.1:* http://localhost:*;",
    };
  }
  return {
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self' data: blob:; img-src 'self' data: blob: https: http:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'",
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
}

export function createHttpHelpers({
  req,
  res,
  url,
  isSidecarReq = false,
  maskTtsConfig = null,
  guardResponseAlive = null,
  markConnectionClose = null,
  log = () => {},
}) {
  const SECURITY_HEADERS = buildSecurityHeaders(isSidecarReq);

  const sendJson = (obj, status = 200, { safeError = false } = {}) => {
    if (typeof guardResponseAlive === 'function') {
      if (!guardResponseAlive(res)) return;
    } else if (res.headersSent || res.writableEnded || res.destroyed) {
      return;
    }
    if (status >= 500 && obj?.ok === false && !safeError) {
      log(`控制台请求失败 ${req.method} ${url.pathname}:`, obj.error);
      obj = {
        ok: false,
        error: '操作失败，请查看本机 state/bridge.log 排查。',
        ...(obj.status ? { status: obj.status } : {}),
      };
    }
    const redactTtsSecrets = (k, v) => (
      k === 'tts'
      && v
      && typeof v === 'object'
      && !Array.isArray(v)
      && typeof maskTtsConfig === 'function'
      && ('fishApiKey' in v || 'doubaoApiKey' in v || 'geminiApiKey' in v || 'googlecloudApiKey' in v || 'breezeApiKey' in v || 'openaiApiKey' in v)
        ? maskTtsConfig(v)
        : v
    );
    const jsonText = JSON.stringify(obj, redactTtsSecrets, 2);
    if (Buffer.byteLength(jsonText, 'utf8') >= 16384 && /\bgzip\b/i.test(String(req?.headers?.['accept-encoding'] || ''))) {
      void negotiateGzipPayloadAsync(req, jsonText, 1536).then(({ body: outBuf, gzipped }) => {
        if (res.headersSent || res.writableEnded || res.destroyed) return;
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'vary': 'Accept-Encoding',
          ...(gzipped ? { 'content-encoding': 'gzip' } : {}),
          ...SECURITY_HEADERS,
        });
        res.end(outBuf);
      });
      return;
    }
    const { body: outBuf, gzipped } = negotiateGzipPayload(req, jsonText, 1536);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'vary': 'Accept-Encoding',
      ...(gzipped ? { 'content-encoding': 'gzip' } : {}),
      ...SECURITY_HEADERS,
    });
    res.end(outBuf);
  };

  const readBody = (opts = undefined) => new Promise((resolve, reject) => {
    const customLimit = typeof opts === 'number' ? opts : opts?.maxBytes;
    const MAX_BODY_BYTES = Number.isFinite(customLimit) && customLimit > 0
      ? customLimit
      : (url.pathname === '/api/ui-prefs/bg' ? 14_000_000 : 1_000_000);
    const maxLabel = MAX_BODY_BYTES >= 10_000_000 ? `${Math.round(MAX_BODY_BYTES / 1_000_000)}MB` : '1MB';
    const chunks = [];
    let total = 0;
    let settled = false;
    let bodyTimer = null;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      if (bodyTimer) clearTimeout(bodyTimer);
      const err = new Error(message);
      err.statusCode = status;
      reject(err);
    };
    const done = (val) => {
      if (settled) return;
      settled = true;
      if (bodyTimer) clearTimeout(bodyTimer);
      resolve(val);
    };
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      try {
        if (typeof markConnectionClose === 'function') markConnectionClose(res);
        else res.setHeader('Connection', 'close');
      } catch {}
      try { req.destroy?.(); } catch {}
      fail(413, `请求体过大（超过 ${maxLabel}）`);
      return;
    }
    bodyTimer = setTimeout(() => fail(400, '请求体读取超时'), 30000);
    req.on('data', (c) => {
      if (settled) return;
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        try {
          if (typeof markConnectionClose === 'function') markConnectionClose(res);
          else res.setHeader('Connection', 'close');
        } catch {}
        try { req.pause(); } catch {}
        try { req.destroy?.(); } catch {}
        fail(413, `请求体过大（超过 ${maxLabel}）`);
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      const data = Buffer.concat(chunks).toString('utf8');
      if (!data.trim()) { done({}); return; }
      let parsed;
      try { parsed = JSON.parse(data); } catch { fail(400, '请求体必须是合法 JSON'); return; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail(400, '请求体必须是 JSON 对象');
        return;
      }
      done(parsed);
    });
    req.on('error', () => fail(400, '请求体读取失败'));
    req.on('aborted', () => fail(400, '请求体读取中断'));
  });

  return { SECURITY_HEADERS, sendJson, readBody };
}

export function checkHostAndCors({
  req,
  res,
  isSidecarReq,
  boundPort,
  boundBridgePort,
  SECURITY_HEADERS,
  sendJson,
}) {
  const hostHeader = String(req.headers.host ?? '').trim();
  const allowedHosts = [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`];
  const hostAllowed = allowedHosts.includes(hostHeader.toLowerCase())
    || (isSidecarReq && /^after-you-left--cat_studio(?:-\d+)?$/i.test(hostHeader));
  if (!hostAllowed) {
    sendJson({ ok: false, error: `Host 头不被允许（${hostHeader || '缺失'}）：控制台只接受本机回环访问` }, 403);
    return { handled: true, isTrustedPluginOrigin: false, isSelfLocalOrigin: false };
  }

  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const isTrustedPluginOrigin = /^(?:plugin:\/\/after-you-left(?:--|$|[/:])|vscode-webview:\/\/[a-z0-9._-]+$)/i.test(reqOrigin);
  const isSelfLocalOrigin = (() => {
    if (!reqOrigin || reqOrigin === 'null') return false;
    try {
      const u = new URL(reqOrigin);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(h)) return false;
      const op = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
      return op === Number(boundPort) || op === Number(boundBridgePort);
    } catch {
      return false;
    }
  })();

  if (reqOrigin && !isTrustedPluginOrigin && !isSelfLocalOrigin) {
    sendJson({ ok: false, error: 'Origin 不被允许：拒绝跨域访问本机控制台' }, 403);
    return { handled: true, isTrustedPluginOrigin, isSelfLocalOrigin };
  }

  if (req.method === 'OPTIONS') {
    if (isSidecarReq || isTrustedPluginOrigin || isSelfLocalOrigin) {
      const optHeaders = {
        ...(reqOrigin ? { 'access-control-allow-origin': reqOrigin, vary: 'Origin' } : {}),
        'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'Content-Type, X-Sidecar-Token, X-Console-Token, Cache-Control',
        ...(isTrustedPluginOrigin ? { 'access-control-allow-private-network': 'true' } : {}),
        ...SECURITY_HEADERS,
      };
      res.writeHead(204, optHeaders);
      res.end();
      return { handled: true, isTrustedPluginOrigin, isSelfLocalOrigin };
    }
  }
  if (reqOrigin && (isTrustedPluginOrigin || (isSidecarReq && isSelfLocalOrigin))) {
    res.setHeader('access-control-allow-origin', reqOrigin);
    res.setHeader('vary', 'Origin');
    if (isTrustedPluginOrigin) res.setHeader('access-control-allow-private-network', 'true');
  }
  return { handled: false, isTrustedPluginOrigin, isSelfLocalOrigin };
}

function resolveSafeSubAsset(rootDir, relPath, expectedExt) {
  const segments = String(relPath || '').split('/').filter(Boolean);
  if (!segments.length || segments.length > 4) return null;
  const leafRe = new RegExp(`^[a-z0-9-]+\\.${expectedExt}$`, 'i');
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === '.' || seg === '..') return null;
    if (i < segments.length - 1) {
      if (!/^[a-z0-9-]+$/i.test(seg)) return null;
    } else if (!leafRe.test(seg)) {
      return null;
    }
  }
  const absRoot = path.resolve(rootDir);
  const full = path.resolve(absRoot, ...segments);
  return full.startsWith(absRoot + path.sep) ? full : null;
}

const PET_ASSET_MIME = Object.freeze({
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
});

export async function handlePublicStaticAndAvatar({
  req,
  res,
  url,
  isSidecarReq,
  CODE_ROOT,
  SECURITY_HEADERS,
  sendJson,
  isVirtualSystemFriend,
  isBlockedAvatarUid,
  proxyAwareFetch,
  qqAvatarCache,
}) {
  if (req.method !== 'GET') return false;

  if (url.pathname === '/preload.js' && isSidecarReq) {
    const preloadShim = `(function(){var p=new URLSearchParams(window.location.search);var tok=p.get('token')||'';var cid=p.get('conversationId')||'';if(!window.sidecar){window.sidecar={conversationId:cid,fetch:function(u,o){var init=Object.assign({},o||{});var h=new Headers(init.headers||{});if(tok&&!h.has('X-Sidecar-Token'))h.set('X-Sidecar-Token',tok);if(init.body&&typeof init.body==='string'&&!h.has('Content-Type'))h.set('Content-Type','application/json');init.headers=h;return window.fetch(u,init);}};}})();`;
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', ...SECURITY_HEADERS });
    res.end(preloadShim);
    return true;
  }
  if (url.pathname === '/favicon.ico' || url.pathname === '/apple-touch-icon.png') {
    res.writeHead(204, SECURITY_HEADERS);
    res.end();
    return true;
  }
  if (url.pathname === '/plugin-logo.jpg' || url.pathname === '/author-avatar.jpg') {
    const primary = url.pathname === '/plugin-logo.jpg' ? 'plugin-logo.jpg' : 'author-avatar.jpg';
    const candidates = primary === 'plugin-logo.jpg'
      ? ['plugin-logo.jpg', 'author-avatar.jpg']
      : ['author-avatar.jpg', 'plugin-logo.jpg'];
    const hit = candidates.map((n) => path.join(CODE_ROOT, 'assets', n)).find((p) => fs.existsSync(p));
    if (hit) {
      try {
        const buf = fs.readFileSync(hit);
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' });
        res.end(buf);
        return true;
      } catch {}
    }
    res.writeHead(404);
    res.end();
    return true;
  }
  if (url.pathname.startsWith('/styles/')) {
    const fullCss = resolveSafeSubAsset(path.join(CODE_ROOT, 'public', 'styles'), url.pathname.slice(8), 'css');
    if (!fullCss) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
      return true;
    }
    try {
      const asset = readStaticAssetWithGzipCache(fullCss);
      const useGz = Boolean(asset.gz && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')));
      const cacheControl = url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': cacheControl, 'vary': 'Accept-Encoding', ...(useGz ? { 'content-encoding': 'gzip' } : {}), ...SECURITY_HEADERS });
      res.end(useGz ? asset.gz : asset.raw);
    } catch {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
    }
    return true;
  }
  if (url.pathname.startsWith('/views/')) {
    const fullJs = resolveSafeSubAsset(path.join(CODE_ROOT, 'public', 'views'), url.pathname.slice(7), 'js');
    if (!fullJs) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
      return true;
    }
    try {
      const asset = readStaticAssetWithGzipCache(fullJs);
      const useGz = Boolean(asset.gz && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')));
      const cacheControl = url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': cacheControl, 'vary': 'Accept-Encoding', ...(useGz ? { 'content-encoding': 'gzip' } : {}), ...SECURITY_HEADERS });
      res.end(useGz ? asset.gz : asset.raw);
    } catch {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
    }
    return true;
  }
  if (url.pathname.startsWith('/pet-assets/')) {
    const rel = url.pathname.slice('/pet-assets/'.length);
    const segments = rel.split('/').filter(Boolean);
    const ext = path.extname(rel).toLowerCase();
    if (!segments.length || segments.some((s) => s === '.' || s === '..' || !/^[a-z0-9._-]+$/i.test(s)) || !PET_ASSET_MIME[ext]) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
      return true;
    }
    const petAssetsRoot = path.resolve(CODE_ROOT, 'public', 'pet');
    const fullPetAsset = path.resolve(petAssetsRoot, ...segments);
    if (!fullPetAsset.startsWith(petAssetsRoot + path.sep)) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
      return true;
    }
    try {
      const asset = readStaticAssetWithGzipCache(fullPetAsset);
      const useGz = Boolean(asset.gz && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')));
      const cacheControl = url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, { 'content-type': PET_ASSET_MIME[ext], 'cache-control': cacheControl, 'vary': 'Accept-Encoding', ...(useGz ? { 'content-encoding': 'gzip' } : {}), ...SECURITY_HEADERS });
      res.end(useGz ? asset.gz : asset.raw);
    } catch {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
    }
    return true;
  }
  if (url.pathname === '/api/memory-v2/avatar') {
    const uid = String(url.searchParams.get('uid') ?? '').trim();
    const gid = String(url.searchParams.get('gid') ?? '').trim();
    const isGroup = !uid && /^\d{5,12}$/.test(gid);
    const targetId = isGroup ? gid : uid;
    const asJson = url.searchParams.get('format') === 'json';
    if (!/^\d{5,12}$/.test(targetId) || (!isGroup && isVirtualSystemFriend({ user_id: targetId }))) {
      if (asJson) sendJson({ ok: false, error: isGroup ? '无效 QQ 群号' : '无效 QQ 号' }, 404);
      else { res.writeHead(404); res.end(); }
      return true;
    }
    const sendAvatarHit = (buf, ct) => {
      if (asJson) {
        sendJson({ ok: true, dataUri: `data:${ct};base64,${buf.toString('base64')}` });
        return;
      }
      res.writeHead(200, {
        'content-type': ct,
        'cache-control': 'public, max-age=21600',
        'x-content-type-options': 'nosniff',
      });
      res.end(buf);
    };
    if (!isGroup && typeof isBlockedAvatarUid === 'function' && isBlockedAvatarUid(targetId)) {
      if (asJson) sendJson({ ok: false, error: '系统虚拟设备不支持拉取头像' }, 404);
      else { res.writeHead(404); res.end(); }
      return true;
    }
    const cacheKey = isGroup ? `g:${targetId}` : targetId;
    const now = Date.now();
    const cached = qqAvatarCache.get(cacheKey);
    if (cached && now - cached.at < 6 * 3600_000) {
      sendAvatarHit(cached.buf, cached.ct);
      return true;
    }
    try {
      const avatarUrl = isGroup
        ? `https://p.qlogo.cn/gh/${targetId}/${targetId}/100`
        : `https://q1.qlogo.cn/g?b=qq&nk=${targetId}&s=100`;
      const upstream = await proxyAwareFetch(avatarUrl, {
        signal: AbortSignal.timeout(5000),
      });
      const ct = String(upstream.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      if (!upstream.ok || !ct.startsWith('image/')) {
        if (asJson) sendJson({ ok: false, error: '头像拉取失败' }, 404);
        else { res.writeHead(404); res.end(); }
        return true;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (!buf.length || buf.length > 256 * 1024) {
        if (asJson) sendJson({ ok: false, error: '头像大小异常' }, 404);
        else { res.writeHead(404); res.end(); }
        return true;
      }
      if (qqAvatarCache.size >= 256) {
        qqAvatarCache.delete(qqAvatarCache.keys().next().value);
      }
      qqAvatarCache.set(cacheKey, { buf, ct, at: now });
      sendAvatarHit(buf, ct);
    } catch {
      if (asJson) sendJson({ ok: false, error: '头像拉取超时' }, 404);
      else { res.writeHead(404); res.end(); }
    }
    return true;
  }

  return false;
}
