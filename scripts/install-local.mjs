#!/usr/bin/env node
/**
 * 你离开后的世界 (after-you-left) 本地安装器 (scripts/install-local.mjs)
 *
 * 将当前开源插件安装到 ~/.gemini/config/plugins/after-you-left（真实目录复制，不使用 NTFS Junction），
 * 并自动安装生产环境依赖，安装后即可直接在 Antigravity 客户端侧边栏打开「你离开后的世界」！
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyTreeSafeSync, inferUpdateChannel, INSTALL_META_FILE, readGitHeadMeta, resolveRepoSlug, sameDependencies } from '../src/self-updater.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export function installLocalPlugin({ destRoot = '' } = {}) {
  const pluginsDir = destRoot
    ? path.resolve(destRoot)
    : path.join(
        process.env.ANTIGRAVITY_CONFIG_DIR
          ? path.resolve(process.env.ANTIGRAVITY_CONFIG_DIR)
          : path.join(os.homedir(), '.gemini', 'config'),
        'plugins',
      );
  const dstDir = path.join(pluginsDir, 'after-you-left');
  fs.mkdirSync(pluginsDir, { recursive: true });

  // 磁盘空间预检：防止在系统盘满（ENOSPC）时覆盖写入导致已安装目录出现 0 字节或缺文件损坏
  if (typeof fs.statfsSync === 'function') {
    try {
      const st = fs.statfsSync(pluginsDir);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(freeBytes) && freeBytes > 0 && freeBytes < 100 * 1024 * 1024) {
        throw new Error(`目标磁盘可用空间不足 100MB（当前仅剩 ${(freeBytes / 1024 / 1024).toFixed(1)}MB），已中止安装以保护现有插件文件`);
      }
    } catch (err) {
      if (String(err?.message || '').includes('可用空间不足')) throw err;
    }
  }

  if (fs.existsSync(dstDir) && fs.lstatSync(dstDir).isSymbolicLink()) {
    fs.rmSync(dstDir, { recursive: true, force: true });
  }
  fs.mkdirSync(dstDir, { recursive: true });

  // 注意顺序：必须先复制 assets 等静态资源并完成 node_modules 依赖安装与校验，最后再写入 plugin.json！
  // 防止客户端目录监听器在 plugin.json 落盘瞬间立即激活插件：
  // 1) 避免尚未拷入 author-avatar.jpg 导致缓存为默认拼图图标；
  // 2) 避免客户端提前拉起 MCP 服务（报 ERR_MODULE_NOT_FOUND）及 sidecar（并发触发第二次 npm install 写坏 node_modules）。
  const itemsToCopy = [
    'package.json',
    'mcp_config.json',
    'hooks.json',
    'LICENSE',
    'NOTICE.md',
    'README.md',
    'RULES.md',
    'SECURITY.md',
    'config.example.json',
    'assets',
    'cat-workspace',
    'desktop',
    'hooks',
    'market-catalog',
    'public',
    'roles',
    'scripts',
    'sidecars',
    'skills',
    'src',
  ];

  const hasValidDeps = (dir) => (
    fs.existsSync(path.join(dir, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json'))
    && fs.existsSync(path.join(dir, 'node_modules', 'zod', 'package.json'))
  );
  const depsReusable = hasValidDeps(dstDir)
    && sameDependencies(path.join(dstDir, 'package.json'), path.join(repoRoot, 'package.json'));

  for (const rel of itemsToCopy) {
    const src = path.join(repoRoot, rel);
    if (!fs.existsSync(src)) continue;
    copyTreeSafeSync(src, path.join(dstDir, rel), {
      filter: (p) => !p.includes('node_modules') && !p.endsWith('.tmp') && !p.endsWith('.bak'),
      skipExisting: rel === 'roles',
    });
  }
  // 清理历史版本遗留的废弃微信桥脚本与已迁移为按需下载的旧版内置表情包目录（仅清理插件代码目录，绝不触碰独立数据目录）
  for (const oldWxFile of ['bridge.py', 'id_map.py', 'ws_client.py', 'wx_driver.py', 'requirements.txt']) {
    try { fs.rmSync(path.join(dstDir, 'sidecars', 'wechat-bridge', oldWxFile), { force: true }); } catch {}
  }
  for (const retiredBuiltinPack of ['gemini-neko', 'gemini-flash']) {
    if (!fs.existsSync(path.join(repoRoot, 'assets', 'stickers', retiredBuiltinPack))) {
      const stalePackDir = path.join(dstDir, 'assets', 'stickers', retiredBuiltinPack);
      try {
        if (fs.existsSync(stalePackDir) && !fs.lstatSync(stalePackDir).isSymbolicLink()) {
          fs.rmSync(stalePackDir, { recursive: true, force: true });
        }
      } catch {}
    }
  }

  // 避免在中文路径下调用 Node 24 存在原生崩溃缺陷的 fs.cpSync 整包复制 node_modules：
  // 若目标目录已有一致的生产依赖则直接复用；否则优先在纯英文目标目录执行 npm install --omit=dev，离线环境再用 copyTreeSafeSync 兜底
  const srcNodeModules = path.join(repoRoot, 'node_modules');
  const dstNodeModules = path.join(dstDir, 'node_modules');
  if (!depsReusable) {
    const lockFile = path.join(dstDir, '.npm-install.lock');
    try {
      fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), 'utf8');
    } catch {}
    try {
      if (fs.existsSync(dstNodeModules)) {
        fs.rmSync(dstNodeModules, { recursive: true, force: true });
      }
      execSync('npm install --omit=dev --no-audit --no-fund --prefer-offline', {
        cwd: dstDir,
        stdio: 'inherit',
        timeout: 45_000,
      });
    } catch (npmErr) {
      if (hasValidDeps(repoRoot)) {
        copyTreeSafeSync(srcNodeModules, dstNodeModules);
      } else {
        throw npmErr;
      }
    } finally {
      try { fs.rmSync(lockFile, { force: true }); } catch {}
    }
  }

  // 注意：不要在此处改写已安装的 sidecars/cat_studio/sidecar.json 时间戳！
  // sidecars/cat_studio/main.mjs 已是常驻无状态反向代理守护壳，保持其进程存活可避免客户端 plugin:// 网关动态端口漂移；
  // 升级后台桥接逻辑只需平滑重启被托管的 bridge.js 子进程即可自动重连。

  // 安装后核心入口完整性校验
  const requiredFiles = [
    ['src', 'bridge.js'],
    ['src', 'shared', 'ipc-contracts.js'],
    ['src', 'shared', 'text-utils.js'],
    ['src', 'kernel', 'event-bus.js'],
    ['src', 'kernel', 'config-store.js'],
    ['src', 'kernel', 'lifecycle-manager.js'],
    ['src', 'kernel', 'service-container.js'],
    ['src', 'kernel', 'token-redactor.js'],
    ['src', 'bootstrap', 'assemble-kernel-and-stores.js'],
    ['src', 'bootstrap', 'assemble-core-messaging.js'],
    ['src', 'bootstrap', 'assemble-domain-plugins.js'],
    ['src', 'bootstrap', 'start-console-and-transports.js'],
    ['src', 'http', 'security-and-io.js'],
    ['src', 'http', 'auth-and-policy-guard.js'],
    ['src', 'http', 'four-domain-gateway.js'],
    ['src', 'memory-v3', 'index.js'],
    ['src', 'autonomy', 'index.js'],
    ['src', 'pet', 'index.js'],
    ['src', 'games', 'index.js'],
    ['src', 'bili-client.js'],
    ['src', 'bili-qr.js'],
    ['src', 'shared-memory.js'],
    ['src', 'bm25-search.js'],
    ['src', 'qq-card-parser.js'],
    ['src', 'generic-adapter.js'],
    ['src', 'group-enhancements.js'],
    ['src', 'bot-permissions.js'],
    ['src', 'silence-judge.js'],
    ['src', 'codex-imagegen.js'],
    ['src', 'mcp-onebot-safe.js'],
    ['src', 'onebot-mcp', 'extended-agent-tools.js'],
    ['src', 'bridge', 'aux-runtime-wiring.js'],
    ['src', 'runtime-error-telemetry.js'],
    ['src', 'bridge', 'session-registry.js'],
    ['src', 'bridge', 'outbound-reply-pipeline.js'],
    ['src', 'onebot-mcp', 'runtime-config-and-http.js'],
    ['src', 'client-ls', 'transcript-and-trajectory.js'],
    ['src', 'client-ls', 'conversation-archiver.js'],
    ['src', 'agy', 'prompt-budget-and-preview.js'],
    ['src', 'agy', 'bot-home-isolation.js'],
    ['src', 'agy', 'cli-turn-executor.js'],
    ['src', 'agy', 'client-ls-and-external-turns.js'],
    ['src', 'routes', 'console-admin-transports-and-roles.js'],
    ['src', 'console-template-assembler.js'],
    ['src', 'desktop-cursor-backoff.js'],
    ['src', 'wallpaper', 'scene-compositor.js'],
    ['src', 'external-chat-tools.js'],
    ['src', 'mcp-console-compactor.js'],
    ['src', 'mcp-console-app.js'],
    ['src', 'douyin-im-dom.js'],
    ['src', 'load-monitor.js'],
    ['src', 'mux-queue.js'],
    ['src', 'extension-modules.js'],
    ['src', 'wallpaper-engine.js'],
    ['src', 'routes', 'pet.js'],
    ['src', 'routes', 'image-response.js'],
    ['src', 'routes', 'wallpaper-routes.js'],
    ['sidecars', 'cat_studio', 'main.mjs'],
    ['public', 'console.html'],
    ['public', 'styles', 'layers.css'],
    ['public', 'styles', 'tokens', 'daylight-tokens.css'],
    ['public', 'styles', 'tokens', 'nightfall-tokens.css'],
    ['public', 'styles', 'layout', 'app-shell.css'],
    ['public', 'styles', 'components', 'tessera-components.css'],
    ['public', 'styles', 'components', 'tessera-bento.css'],
    ['public', 'styles', 'components', 'utilities.css'],
    ['public', 'styles', 'views', 'memory-v3.css'],
    ['public', 'views', 'core', 'ayl-core.js'],
    ['public', 'views', 'core', 'view-registry.js'],
    ['public', 'views', 'core', 'poll-scheduler.js'],
    ['public', 'views', 'core', 'api-and-storage.js'],
    ['public', 'views', 'core', 'status-runtime.js'],
    ['public', 'views', 'core', 'tessera-charts.js'],
    ['public', 'views', 'shell', 'appearance-prefs.js'],
    ['public', 'views', 'shell', 'blueprint-hubs.js'],
    ['public', 'views', 'shell', 'shell-toast.js'],
    ['public', 'views', 'shell', 'shell-transitions.js'],
    ['public', 'views', 'shell', 'shell-dialogs.js'],
    ['public', 'views', 'shell', 'router-core.js'],
    ['public', 'views', 'shell', 'shell-chrome.js'],
    ['public', 'views', 'shell', 'shell-search.js'],
    ['public', 'views', 'shell', 'shell-subtabs.js'],
    ['public', 'views', 'shell', 'sidebar-nav-logic.js'],
    ['public', 'views', 'shell', 'sidebar-nav.js'],
    ['public', 'views', 'shell', 'companion-rail.js'],
    ['public', 'views', 'shell', 'studio-motion.js'],
    ['public', 'views', 'services', 'models-catalog-service.js'],
    ['public', 'views', 'services', 'overview-activity-service.js'],
    ['public', 'views', 'services', 'live-formatters.js'],
    ['public', 'views', 'services', 'memory-v3-starfield.js'],
    ['public', 'views', 'services', 'onboarding-channels-service.js'],
    ['public', 'views', 'services', 'social-v2-presets-service.js'],
    ['public', 'views', 'features', 'views-lifecycle.js'],
    ['public', 'views', 'features', 'overview-dashboard.js'],
    ['public', 'views', 'features', 'memory-v3-modals.js'],
    ['public', 'views', 'features', 'memory-v3-panels.js'],
    ['public', 'views', 'features', 'memory-v3-center.js'],
    ['public', 'views', 'features', 'access-permissions-and-judge.js'],
    ['public', 'views', 'features', 'pet.js'],
    ['public', 'views', 'features', 'studio-and-shared-ops.js'],
    ['public', 'views', 'features', 'social-v2.js'],
    ['public', 'views', 'features', 'social-v2-hub.js'],
    ['public', 'views', 'features', 'social-v2-proactive.js'],
    ['public', 'views', 'features', 'social-v2-addons.js'],
    ['public', 'views', 'features', 'persona-tts.js'],
    ['public', 'views', 'features', 'ops-doctor.js'],
    ['public', 'views', 'features', 'updater-shared.js'],
    ['public', 'views', 'features', 'sticker-manager.js'],
    ['public', 'views', 'features', 'wallpaper-prism.js'],
    ['src', 'onebot', 'presets-and-local-discovery.js'],
    ['src', 'onebot-mcp', 'read-and-history-tools.js'],
    ['src', 'routes', 'social-v2-wait-and-inspect.js'],
    ['src', 'routes', 'social-v2-route-helpers.js'],
    ['public', 'partials', 'overview', 'dashboard.html'],
    ['public', 'partials', 'overview', 'engine.html'],
    ['public', 'partials', 'live', 'live-watch.html'],
    ['public', 'partials', 'memory', 'memory-center.html'],
    ['public', 'partials', 'life', 'schedule-wardrobe.html'],
    ['public', 'partials', 'life', 'autonomy-center.html'],
    ['public', 'partials', 'persona', 'persona-core.html'],
    ['public', 'partials', 'social', 'social-core.html'],
    ['public', 'partials', 'channels', 'qq-onboarding.html'],
    ['public', 'partials', 'channels', 'sessions-whitelist.html'],
    ['public', 'partials', 'interact', 'pet-center.html'],
    ['public', 'partials', 'interact', 'game-center.html'],
    ['public', 'partials', 'usage', 'usage-ledger.html'],
    ['public', 'partials', 'ops', 'permissions.html'],
    ['public', 'partials', 'ops', 'doctor-and-maintenance.html'],
    ['src', 'routes', 'social-v2-wake-and-wait.js'],
    ['src', 'bridge', 'domain-context-facade.js'],
    ['src', 'tts-short-phrase-cache.js'],
    ['public', 'pet.html'],
    ['node_modules', '@modelcontextprotocol', 'sdk', 'package.json'],
    ['node_modules', 'zod', 'package.json'],
  ];
  for (const segs of requiredFiles) {
    const f = path.join(dstDir, ...segs);
    if (!fs.existsSync(f) || fs.statSync(f).size === 0) {
      throw new Error(`安装完整性校验失败：缺失或空文件 ${segs.join('/')}`);
    }
  }

  // 写入安装版本指纹 (.install-meta.json)，供控制台「在线更新」精确比对远端 Commit SHA
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    const gitMeta = readGitHeadMeta(repoRoot);
    const ver = String(pkg?.version || '2.0.0');
    const br = gitMeta?.branch || 'main';
    const metaPayload = {
      version: ver,
      channel: inferUpdateChannel({ branch: br, version: ver }),
      commitSha: gitMeta?.commitSha || '',
      commitDate: gitMeta?.commitDate || '',
      commitMessage: gitMeta?.commitMessage || '',
      installedAt: new Date().toISOString(),
      repo: resolveRepoSlug(repoRoot),
      branch: br,
      method: 'local-install',
    };
    fs.writeFileSync(path.join(dstDir, INSTALL_META_FILE), `${JSON.stringify(metaPayload, null, 2)}\n`, 'utf8');
  } catch {}

  // 所有代码、依赖、资源与元数据均就绪后，最后再写入 plugin.json 触发客户端插件加载
  if (fs.existsSync(path.join(repoRoot, 'plugin.json'))) {
    copyTreeSafeSync(path.join(repoRoot, 'plugin.json'), path.join(dstDir, 'plugin.json'));
  }

  return { dstDir };
}

async function hotReloadInstalledRuntime(dstDir, dataDir) {
  const { execFileSync, spawn } = await import('node:child_process');
  const { ensureRuntimeInitialized, resolveNodeRuntimeExecutable } = await import('../src/runtime-paths.js');
  try {
    ensureRuntimeInitialized(dataDir);
  } catch {}

  // 1. 平滑热重启正在运行的 bridge.js 子进程（Windows 优先走本地管理接口，兜底查 PID；非 Windows 保持 ps 精准校验）
  let restartedViaHttp = false;
  if (process.platform === 'win32') {
    try {
      let port = 3120;
      let tok = '';
      try {
        const cfgObj = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
        const p = Number(cfgObj?.consolePort);
        if (Number.isInteger(p) && p >= 1 && p <= 65535) port = p;
        if (typeof cfgObj?.consoleToken === 'string' && cfgObj.consoleToken.trim()) tok = cfgObj.consoleToken.trim();
      } catch {}
      if (!tok) {
        try { tok = fs.readFileSync(path.join(dataDir, 'state', 'console-token'), 'utf8').trim(); } catch {}
      }
      if (tok) {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 2000);
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/restart?recycle=1`, {
            method: 'POST',
            headers: { 'x-console-token': tok, 'content-type': 'application/json' },
            body: '{}',
            signal: ac.signal,
          });
          if (r.ok) {
            restartedViaHttp = true;
            console.log(`  桥接热重载    : 已通过本地管理接口通知 bridge.js (:${port}) 平滑重启并加载新版代码`);
          }
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {}
  }

  const lockFile = path.join(dataDir, 'state', 'bridge.lock');
  try {
    if (!restartedViaHttp && fs.existsSync(lockFile)) {
      const lockPid = Number(fs.readFileSync(lockFile, 'utf8').trim());
      if (Number.isInteger(lockPid) && lockPid > 1 && lockPid !== process.pid) {
        let cmdLine = '';
        let parentCmd = '';
        if (process.platform !== 'win32') {
          try {
            cmdLine = execFileSync('ps', ['-p', String(lockPid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 }).trim();
            const ppid = Number(execFileSync('ps', ['-p', String(lockPid), '-o', 'ppid='], { encoding: 'utf8', timeout: 2000 }).trim());
            if (Number.isInteger(ppid) && ppid > 1) {
              parentCmd = execFileSync('ps', ['-p', String(ppid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 }).trim();
            }
          } catch {}
        } else {
          try {
            const psOut = execFileSync('powershell.exe', [
              '-NoProfile',
              '-Command',
              `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${lockPid}" -ErrorAction SilentlyContinue; if ($p) { $pp = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue; "$($p.CommandLine)\`n$($pp.CommandLine)" }`,
            ], { encoding: 'utf8', timeout: 3500, windowsHide: true }).trim();
            const [c1 = '', c2 = ''] = psOut.split(/\r?\n/);
            cmdLine = c1.trim();
            parentCmd = c2.trim();
          } catch {}
        }
        if (cmdLine && /(?:^|[\\/])bridge\.js\b/.test(cmdLine)) {
          const managedBySidecar = /sidecars[\\/]cat_studio[\\/]main\.mjs\b/.test(parentCmd);
          try { process.kill(lockPid, 'SIGTERM'); } catch {}
          for (let i = 0; i < 20; i += 1) {
            await new Promise((r) => setTimeout(r, 150));
            try { process.kill(lockPid, 0); } catch { break; }
          }
          if (managedBySidecar) {
            console.log(`  桥接热重载    : 已通知 Sidecar 平滑重启旧 bridge.js (PID ${lockPid})，正在自动加载新版代码`);
          } else {
            const nodeRt = resolveNodeRuntimeExecutable();
            const nextBridge = path.join(dstDir, 'src', 'bridge.js');
            spawn(nodeRt.command, [nextBridge], {
              cwd: dataDir,
              env: { ...process.env, ...nodeRt.env, QQ_CAT_DATA_DIR: dataDir },
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            }).unref();
            console.log(`  桥接热重载    : 已重启独立后台 bridge.js（旧 PID ${lockPid}）`);
          }
        }
      }
    }
  } catch {}

  // 2. 自动为已安装插件目录与用户级 mcp_config.json 补齐 QQ_MCP_HOST=client-ls，并通知运行中的客户端热刷新 MCP 服务
  try {
    const {
      discoverClientLanguageServer,
      callClientLsRpc,
      ensureClientLsSlimMcpConfigSynced,
    } = await import('../src/client-ls-runner.js');
    const syncRes = ensureClientLsSlimMcpConfigSynced({ pluginDirs: [dstDir] });
    if (syncRes.patchedPaths.length > 0) {
      console.log(`  极速配置迁移  : 已自动补齐 ${syncRes.patchedPaths.length} 处 mcp_config.json 的 QQ_MCP_HOST=client-ls`);
    }
    const ep = await discoverClientLanguageServer({ force: true });
    if (ep) {
      await Promise.allSettled([
        'after-you-left_onebot',
        'after-you-left_onebot-host',
        'after-you-left_web-search-safe',
      ].map((serverName) => callClientLsRpc(
        ep,
        'exa.language_server_pb.LanguageServerService/RefreshMcpServers',
        { serverName },
        3500,
      )));
      console.log('  MCP 热刷新    : 已通知正在运行的 Antigravity 客户端刷新插件 MCP 服务');
    }
  } catch {}
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { dstDir } = installLocalPlugin();
  const { resolveDataDir } = await import('../src/runtime-paths.js');
  const dataDir = resolveDataDir();
  console.log(`[install] ✅ 已成功将 你离开后的世界 (after-you-left) 安装至: ${dstDir}`);
  console.log(`  客户端面板入口: [你离开后的世界](sidecar://after-you-left/cat_studio/)`);
  console.log(`  插件管理页入口: [你离开后的世界](customization://after-you-left)`);
  console.log(`  独立数据目录  : ${dataDir}`);
  if (!process.argv.includes('--no-reload')) {
    await hotReloadInstalledRuntime(dstDir, dataDir);
  }
}
