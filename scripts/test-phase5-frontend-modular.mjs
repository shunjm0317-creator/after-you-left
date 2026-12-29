#!/usr/bin/env node
/**
 * Phase 5 前端零构建模块化契约测试集 (scripts/test-phase5-frontend-modular.mjs)
 *
 * 覆盖：
 * 1. `public/views/ayl-core.js` 微内核：AYL.define / AYL.use / AYL.bus（异常隔离）/ AYL.state（响应式）/ AYL.views（mount/unmount/refresh）/ AYL.api / AYL.exportGlobal / AYL.exportLive
 * 2. 全量 39 个 `public/views/*.js` 封装度达 100%（全局裸脚本 === 0）
 * 3. `public/console.html` 首脚本加载 `/views/ayl-core.js` 且 `buildMcpConsoleHtml()` 单文件内联打包无损通过（包含 `initAylFrontendKernel`）
 * 4. 在真实 Node VM 沙箱内加载 `ayl-core.js` + `view-registry.js` + `poll-scheduler.js` 验证零报错初始化与热重载幂等性
 * 5. `scripts/check-arch-deps.mjs` 哨兵确认 frontendViewsGlobal === 0、Static SCC === 0、Runtime SCC === 0
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildMcpConsoleHtml } from '../src/mcp-console-app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEWS_DIR = path.join(ROOT, 'public', 'views');
const CORE_VIEWS_DIR = path.join(VIEWS_DIR, 'core');

function loadAylCoreInSandbox(extraGlobals = {}) {
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setInterval,
    clearInterval,
    ...extraGlobals,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(CORE_VIEWS_DIR, 'ayl-core.js'), 'utf8');
  vm.runInContext(code, sandbox, { filename: 'ayl-core.js' });
  return sandbox;
}

test('1. AYL micro-kernel: define/use, exportGlobal, exportLive, bus isolation, reactive state & views lifecycle', async () => {
  const sb = loadAylCoreInSandbox({
    fetch: async (url, opts) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, url, method: opts.method }),
    }),
  });
  const AYL = sb.AYL;
  assert.ok(AYL && AYL.__isAylKernel === true);

  // Module define & use + private closure isolation
  AYL.define('demo-mod', (kernel) => {
    let secretCount = 1;
    const privateHelper = () => secretCount * 10;
    kernel.exportLive('demoCount', () => secretCount, (v) => { secretCount = v; });
    const pub = { readTenX: privateHelper };
    kernel.exportGlobal(pub, 'demo-mod');
    return pub;
  });

  assert.equal(AYL.has('demo-mod'), true);
  assert.equal(sb.privateHelper, undefined, '私有符号不得泄露到 window');
  assert.equal(sb.demoCount, 1);
  assert.equal(sb.readTenX(), 10);

  // Live getter/setter 跨模块写入双向同步并触发 AYL.state
  const stateChanges = [];
  AYL.state.subscribe('live.demoCount', (val) => stateChanges.push(val));
  sb.demoCount = 4;
  assert.equal(sb.readTenX(), 40);
  assert.deepEqual(stateChanges, [4]);

  // EventBus 异常隔离与 once
  const received = [];
  AYL.bus.on('test:ev', () => { throw new Error('bad listener'); });
  AYL.bus.on('test:ev', (p) => received.push(p));
  let onceCount = 0;
  AYL.bus.once('test:ev', () => { onceCount += 1; });
  AYL.bus.emit('test:ev', { a: 1 });
  AYL.bus.emit('test:ev', { a: 2 });
  assert.deepEqual(received, [{ a: 1 }, { a: 2 }]);
  assert.equal(onceCount, 1);

  // Views lifecycle registry
  const viewEvents = [];
  AYL.bus.on('view:enter', (e) => viewEvents.push(`enter:${e.viewId}`));
  AYL.bus.on('view:leave', (e) => viewEvents.push(`leave:${e.viewId}`));
  AYL.views.register('memory-v4', {
    domain: 'memory-and-autonomy',
    title: '新一代记忆中心',
    mount: () => 'mounted-ok',
    unmount: () => 'unmounted-ok',
    refresh: () => 'refreshed-ok',
  });
  assert.equal(AYL.views.mount('memory-v4'), 'mounted-ok');
  assert.equal(AYL.views.refresh('memory-v4'), 'refreshed-ok');
  assert.equal(AYL.views.unmount('memory-v4'), 'unmounted-ok');
  assert.deepEqual(viewEvents, ['enter:memory-v4', 'leave:memory-v4']);

  // Unified AYL.api client
  const apiRes = await AYL.api.post('/api/memory-v3/dashboard', { ping: 1 });
  assert.equal(apiRes.ok, true);
  assert.equal(apiRes.method, 'POST');
});

test('2. Real view-registry + poll-scheduler + ayl-core boot cleanly and idempotently in VM', () => {
  const sb = loadAylCoreInSandbox({
    document: { hidden: false, addEventListener: () => {} },
  });
  vm.runInContext(fs.readFileSync(path.join(CORE_VIEWS_DIR, 'view-registry.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(CORE_VIEWS_DIR, 'poll-scheduler.js'), 'utf8'), sb);
  assert.ok(sb.HakimiViews);
  assert.ok(sb.HakimiPollScheduler);

  // Idempotent reload of ayl-core does not clobber registered modules
  sb.AYL.define('keep-me', () => ({ alive: true }));
  vm.runInContext(fs.readFileSync(path.join(CORE_VIEWS_DIR, 'ayl-core.js'), 'utf8'), sb);
  assert.equal(sb.AYL.use('keep-me')?.alive, true);
});

test('3. console.html loads ayl-core.js first and buildMcpConsoleHtml() cleanly inlines it', () => {
  const consoleHtml = fs.readFileSync(path.join(ROOT, 'public', 'console.html'), 'utf8');
  const aylIdx = consoleHtml.indexOf('<script src="/views/core/ayl-core.js" defer></script>');
  const regIdx = consoleHtml.indexOf('<script src="/views/core/view-registry.js" defer></script>');
  assert.ok(aylIdx > 0 && regIdx > aylIdx, 'ayl-core.js 必须在所有视图脚本之前加载');

  const mcpHtml = buildMcpConsoleHtml();
  assert.ok(mcpHtml.length > 2_000_000);
  assert.ok(mcpHtml.includes('initAylFrontendKernel'), 'MCP 单文件 HTML 必须成功内联 AYL 前端微内核');
  assert.ok(mcpHtml.includes('--bg-canvas'), 'MCP 单文件 HTML 必须成功内联 Tessera Daylight 令牌 (--bg-canvas)');
  assert.equal(consoleHtml.includes('liquid-glass'), false, 'console.html 不得再引用旧液态玻璃脚本或样式');
});

test('4. Architecture sentinel confirms 100% frontend layered decoupling (0 naked/flat scripts, 0 embedded partial styles, CSS @layer, <1550L max)', () => {
  const raw = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-arch-deps.mjs'), '--json', '--strict'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const report = JSON.parse(raw);
  assert.equal(report.staticCycles, 0);
  assert.equal(report.runtimeFactoryCycles, 0);
  assert.equal(report.frontendViewsGlobal, 0, `前端全局裸脚本必须为 0，实际 ${report.frontendViewsGlobal}`);
  assert.equal(report.frontendViewsFlat, 0, `public/views/ 根目录不得残留扁平脚本，实际 ${report.frontendViewsFlat}`);
  assert.equal(report.frontendPartialsEmbeddedStyle, 0, `HTML 分片内嵌 <style> 必须为 0，实际 ${report.frontendPartialsEmbeddedStyle}`);
  assert.equal(report.frontendStylesLayered, true, '所有 CSS 样式表必须声明 @layer 层级');
  assert.ok(report.frontendViewsMaxLines < 1550, `前端单文件最大行数必须 < 1550，实际 ${report.frontendViewsMaxLines}`);
  assert.equal(report.frontendViewsIife, report.frontendViewsTotal);
  assert.ok(report.frontendViewsTotal >= 50);
  assert.equal(report.strictPassed, true);
});

test('5. Layered static asset serving supports subdirs and blocks path traversal', async () => {
  const { handlePublicStaticAndAvatar } = await import('../src/http/security-and-io.js');
  const makeReqRes = async (pathname) => {
    let statusCode = 0;
    let body = Buffer.alloc(0);
    const req = { method: 'GET', headers: {} };
    const res = {
      writeHead(code) { statusCode = code; },
      end(chunk) { if (chunk) body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); },
    };
    const handled = await handlePublicStaticAndAvatar({
      req, res, url: typeof pathname === 'string' ? { pathname, searchParams: new URLSearchParams() } : pathname,
      isSidecarReq: false, CODE_ROOT: ROOT, SECURITY_HEADERS: {},
      sendJson: () => {}, isVirtualSystemFriend: () => false,
      isBlockedAvatarUid: () => false, proxyAwareFetch: async () => {}, qqAvatarCache: new Map(),
    });
    return { handled, statusCode, text: body.toString('utf8') };
  };

  const okCss = await makeReqRes('/styles/tokens/daylight-tokens.css');
  assert.equal(okCss.handled, true);
  assert.equal(okCss.statusCode, 200);
  assert.ok(okCss.text.includes('--density-scale'));

  const okJs = await makeReqRes('/views/core/ayl-core.js');
  assert.equal(okJs.handled, true);
  assert.equal(okJs.statusCode, 200);
  assert.ok(okJs.text.includes('initAylFrontendKernel'));

  const badTraverse = await makeReqRes('/views/core/../../package.json');
  assert.equal(badTraverse.handled, true);
  assert.equal(badTraverse.statusCode, 404);

  const badExt = await makeReqRes('/styles/tokens/daylight-tokens.js');
  assert.equal(badExt.handled, true);
  assert.equal(badExt.statusCode, 404);
});
