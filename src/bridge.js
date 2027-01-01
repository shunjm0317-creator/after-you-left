// Antigravity QQ 猫猫桥接主入口（超薄无环装配引导层：通用 OneBot v11 ↔ Antigravity CLI & 客户端内嵌 Sidecar 服务）。
//
// 严格拓扑四阶段启动：
// 1. L0–L2 内核、配置真源与领域状态仓 (src/bootstrap/assemble-kernel-and-stores.js)
// 2. L3–L6 核心消息引擎与运行时 (src/bootstrap/assemble-core-messaging.js)
// 3. L7–L9 无环领域插件叶节点 (src/bootstrap/assemble-domain-plugins.js)
// 4. L10 控制台 HTTP Sidecar 与 QQ/微信双通道启动 (src/bootstrap/start-console-and-transports.js)
import fs from 'node:fs';
import path from 'node:path';
import { CODE_ROOT, ensureRuntimeInitialized } from './runtime-paths.js';
import { assembleKernelAndStores } from './bootstrap/assemble-kernel-and-stores.js';
import { assembleCoreMessaging } from './bootstrap/assemble-core-messaging.js';
import { assembleDomainPlugins } from './bootstrap/assemble-domain-plugins.js';
import { startConsoleAndTransports } from './bootstrap/start-console-and-transports.js';

for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (err) => {
    if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED') return;
    throw err;
  });
}

const RUNTIME_PATHS = ensureRuntimeInitialized();
const ROOT = RUNTIME_PATHS.dataDir;
const PLUGIN_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(CODE_ROOT, 'package.json'), 'utf8'));
    return String(pkg?.version || '').trim() || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

const STATE_DIR = path.join(ROOT, 'state');
const PATHS = Object.freeze({
  STATE_DIR,
  STATE_FILE: path.join(STATE_DIR, 'sessions.json'),
  ROLE_STATE_FILE: path.join(STATE_DIR, 'current-role.json'),
  SLANG_FILE: path.join(STATE_DIR, 'slang.json'),
  SLANG_SESSION_FILE: path.join(STATE_DIR, 'slang-session.json'),
  SOCIAL_V2_FILE: path.join(STATE_DIR, 'social-v2.json'),
  INITIAL_PROMPTS_FILE: path.join(STATE_DIR, 'initial-prompts.json'),
  STICKER_FILE: path.join(STATE_DIR, 'stickers.json'),
  SHARED_MEMORY_FILE: path.join(STATE_DIR, 'shared-memory.json'),
  FEEDBACK_FILE: path.join(STATE_DIR, 'feedback.json'),
  TOOL_LOG_FILE: path.join(STATE_DIR, 'tool-calls.jsonl'),
  TOKEN_USAGE_FILE: path.join(STATE_DIR, 'token-usage.jsonl'),
  ACTIVITY_LOG: path.join(STATE_DIR, 'qq-activity.log'),
  BRIDGE_LOG: path.join(STATE_DIR, 'bridge.log'),
});

let activeCtx = null;

async function main() {
  const ctx = assembleKernelAndStores({
    ROOT,
    CODE_ROOT,
    PLUGIN_VERSION,
    paths: PATHS,
  });
  activeCtx = ctx;

  await assembleCoreMessaging(ctx);
  assembleDomainPlugins(ctx);
  startConsoleAndTransports(ctx);

  await ctx.services.get('mux').pumpMux();
}

function logSafe(...args) {
  if (activeCtx?.bootstrapFs?.log) activeCtx.bootstrapFs.log(...args);
  else console.error('[bridge]', ...args);
}

process.on('SIGINT', () => {
  logSafe('退出中…');
  if (activeCtx?.lifecycle) activeCtx.lifecycle.shutdownSync({ reason: 'SIGINT' });
  process.exit(0);
});
process.on('SIGTERM', () => {
  if (activeCtx?.lifecycle) activeCtx.lifecycle.shutdownSync({ reason: 'SIGTERM' });
  process.exit(0);
});
process.on('unhandledRejection', (error) => {
  logSafe('未处理异常:', error?.stack ?? error?.message ?? error);
});
process.on('uncaughtException', (error) => {
  if (error?.code === 'EPIPE' || error?.code === 'ERR_STREAM_DESTROYED') {
    return;
  }
  try { logSafe('致命异常（进程即将退出）:', error?.stack ?? error?.message ?? error); } catch {}
  try { activeCtx?.lifecycle?.flushAll?.(); } catch {}
  try { activeCtx?.bootstrapFs?.saveState?.(); } catch {}
  try { activeCtx?.bootstrapFs?.releaseLock?.(); } catch {}
  process.exit(1);
});
process.on('exit', () => {
  try { activeCtx?.bootstrapFs?.releaseLock?.(); } catch {}
});

main().catch((error) => {
  console.error('[bridge] 启动失败:', error);
  process.exit(1);
});
