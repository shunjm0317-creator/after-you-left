/**
 * 测试辅助：当历史回归测试静态读取被拆分的父模块源码（或直接用 vm.runInNewContext 执行单文件前端脚本）时，
 * 按真实加载顺序自动拼接其前置/后置无环子模块源码（check-all.mjs 仍严格检查真实单文件物理行数）。
 * 注意：当调用方来自 src/ 生产模块（如 mcp-console-app.js 或 console-template-assembler.js）
 * 或全量按 console.html <script> 标签顺序加载视图的沙箱（如 createLiquidGlassBatchHarness）时，
 * 必须原样返回真实单文件，避免重复拼接子模块。
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPANION_MODULES = Object.freeze({
  'src/mcp-onebot-safe.js': {
    after: [
      'src/onebot-mcp/read-and-history-tools.js',
      'src/onebot-mcp/extended-agent-tools.js',
      'src/onebot-mcp/runtime-config-and-http.js',
    ],
  },
  'src/onebot-client.js': {
    after: [
      'src/onebot/presets-and-local-discovery.js',
    ],
  },
  'src/routes/social-v2-core.js': {
    after: [
      'src/routes/social-v2-route-helpers.js',
      'src/routes/social-v2-wake-and-wait.js',
    ],
  },
  'src/routes/social-v2-media.js': {
    after: [
      'src/routes/social-v2-wait-and-inspect.js',
    ],
  },
  'public/views/features/social-v2.js': {
    after: [
      'public/views/features/social-v2-hub.js',
      'public/views/features/social-v2-proactive.js',
      'public/views/features/social-v2-addons.js',
    ],
  },
  'public/views/features/updater-shared.js': {
    after: [
      'public/views/features/sticker-manager.js',
      'public/views/features/studio-and-shared-ops.js',
    ],
  },
  'public/views/shell/router-core.js': {
    before: [
      'public/views/features/overview-dashboard.js',
      'public/views/shell/shell-transitions.js',
      'public/views/shell/shell-dialogs.js',
    ],
    after: [
      'public/views/shell/shell-chrome.js',
      'public/views/shell/shell-search.js',
    ],
  },
});

const origReadFileSync = fs.readFileSync.bind(fs);
let installed = false;

export function installSplitSourceTestShim(repoRoot) {
  if (installed) return;
  installed = true;
  const normRoot = path.resolve(repoRoot).replace(/\\/g, '/');
  fs.readFileSync = function patchedReadFileSync(targetPath, options) {
    const raw = origReadFileSync(targetPath, options);
    if (typeof raw !== 'string') return raw;
    const callerStack = String(new Error().stack || '').replace(/\\/g, '/');
    if (
      callerStack.includes('/src/') ||
      callerStack.includes('createLiquidGlassBatchHarness')
    ) {
      return raw;
    }
    let resolvedStr = '';
    if (targetPath instanceof URL) {
      try { resolvedStr = fileURLToPath(targetPath); } catch { return raw; }
    } else if (typeof targetPath === 'string') {
      resolvedStr = targetPath;
    } else {
      return raw;
    }
    const abs = path.resolve(resolvedStr).replace(/\\/g, '/');
    if (!abs.startsWith(normRoot + '/')) return raw;
    const rel = abs.slice(normRoot.length + 1);
    const spec = COMPANION_MODULES[rel];
    if (!spec) return raw;
    const beforeList = Array.isArray(spec.before) ? spec.before : [];
    const afterList = Array.isArray(spec.after) ? spec.after : [];
    if (!beforeList.length && !afterList.length) return raw;
    const parts = [];
    for (const compRel of beforeList) {
      const compFull = path.join(repoRoot, compRel);
      try {
        if (fs.existsSync(compFull)) parts.push(origReadFileSync(compFull, 'utf8'));
      } catch {}
    }
    parts.push(raw);
    for (const compRel of afterList) {
      const compFull = path.join(repoRoot, compRel);
      try {
        if (fs.existsSync(compFull)) parts.push(origReadFileSync(compFull, 'utf8'));
      } catch {}
    }
    return parts.join('\n');
  };
  try { syncBuiltinESMExports(); } catch {}
}
