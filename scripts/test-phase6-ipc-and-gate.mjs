#!/usr/bin/env node
/**
 * Phase 6 跨进程契约与严格架构解耦门禁测试 (scripts/test-phase6-ipc-and-gate.mjs)
 *
 * 覆盖：
 * 1. L0 `src/shared/ipc-contracts.js` 冻结契约常量与纯辅助函数（token 校验/落盘读取/URL 解析/HttpOnly Cookie/Auth Headers）
 * 2. 跨进程一致性校验（bridge / mcp-console-app / mcp-host-server / onebot-mcp 均消费统一 L0 IPC 契约）
 * 3. `node scripts/check-arch-deps.mjs --strict --json` 全量解耦门禁通过（Static SCC=0、Runtime SCC=0、bridge<200、gateway<550、globalThis<=4、FE global=0）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  IPC_CONTRACT_VERSION,
  IPC_HEADERS,
  IPC_COOKIES,
  IPC_ENV,
  IPC_STATE_FILES,
  IPC_DEFAULTS,
  isValidConsoleTokenFormat,
  readConsoleTokenFile,
  resolveConsoleTokenFromDisk,
  resolveBridgeBaseUrl,
  buildHttpOnlyCookie,
  buildBridgeAuthHeaders,
} from '../src/shared/ipc-contracts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. L0 IPC contracts constants are frozen and helpers enforce strict token/cookie/header rules', () => {
  assert.equal(IPC_CONTRACT_VERSION, '1.0.0');
  assert.equal(Object.isFrozen(IPC_HEADERS), true);
  assert.equal(Object.isFrozen(IPC_COOKIES), true);
  assert.equal(Object.isFrozen(IPC_ENV), true);
  assert.equal(Object.isFrozen(IPC_STATE_FILES), true);
  assert.equal(Object.isFrozen(IPC_DEFAULTS), true);

  assert.equal(isValidConsoleTokenFormat('short'), false);
  assert.equal(isValidConsoleTokenFormat('valid_console_token_123456'), true);
  assert.equal(isValidConsoleTokenFormat('bad token with space 123456'), false);

  assert.equal(resolveBridgeBaseUrl({ consolePort: 3120 }), 'http://127.0.0.1:3120');
  assert.equal(resolveBridgeBaseUrl({}), 'http://127.0.0.1:3100');

  const cookie = buildHttpOnlyCookie(IPC_COOKIES.CONSOLE_TOKEN, 'abc+123');
  assert.equal(cookie, '__cat_console_tok=abc%2B123; HttpOnly; SameSite=Strict; Path=/');

  const headers = buildBridgeAuthHeaders({
    consoleToken: 'c_tok_1234567890123456',
    agentToken: 'a_tok_1234567890123456',
    agentSelfKey: 'qq:private:10001',
    agentCall: true,
  });
  assert.equal(headers['x-console-token'], 'c_tok_1234567890123456');
  assert.equal(headers['x-agent-token'], 'a_tok_1234567890123456');
  assert.equal(headers['x-agent-self-key'], 'qq:private:10001');
  assert.equal(headers['x-agent-call'], '1');
});

test('2. resolveConsoleTokenFromDisk prefers valid config token and falls back to state/console-token', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-p6-ipc-'));
  try {
    const stateDir = path.join(tmp, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, IPC_STATE_FILES.CONSOLE_TOKEN), 'disk_console_token_1234567890\n', 'utf8');

    assert.equal(readConsoleTokenFile(tmp), 'disk_console_token_1234567890');
    assert.equal(resolveConsoleTokenFromDisk(tmp, { consoleToken: 'bad' }), 'disk_console_token_1234567890');
    assert.equal(resolveConsoleTokenFromDisk(tmp, { consoleToken: 'cfg_console_token_abcdef123456' }), 'cfg_console_token_abcdef123456');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('3. All cross-process consumers import L0 src/shared/ipc-contracts.js', () => {
  const consumers = [
    'src/http/auth-and-policy-guard.js',
    'src/bridge/console-server-runtime.js',
    'src/onebot-mcp/runtime-config-and-http.js',
    'src/mcp-console-app.js',
    'src/mcp-host-server.js',
  ];
  for (const rel of consumers) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /shared\/ipc-contracts\.js/, `${rel} 应消费 L0 跨进程契约 src/shared/ipc-contracts.js`);
  }
});

test('4. Strict CI architecture gate (check-arch-deps.mjs --strict) passes all Phase 0-6 invariants', () => {
  const raw = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-arch-deps.mjs'), '--strict', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const report = JSON.parse(raw);
  assert.equal(report.strictPassed, true, `strict gate failed: ${JSON.stringify(report.strictFailures)}`);
  assert.equal(report.staticCycles, 0);
  assert.equal(report.runtimeFactoryCycles, 0);
  assert.ok(report.bridgeLines < 200);
  assert.ok(report.consoleServerRuntimeLines < 550);
  assert.ok(report.globalThisBackdoors <= 4);
  assert.equal(report.frontendViewsGlobal, 0);
});
