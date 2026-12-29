/**
 * OneBot 协议端（SnowLuma / NapCat / OpenQQ 等）后台静默托管启动器 (src/onebot-launcher.js)
 *
 * 零外部依赖：
 * - 使用 `windowsHide: true` 在后台拉起用户配置的本地协议端，消除常驻黑窗防误触
 * - 实时接管 `stdout` / `stderr` 输出到环形内存日志（供控制台展示），带异常退避自重启与熔断
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn as nodeSpawn } from 'node:child_process';

export const DEFAULT_ONEBOT_LAUNCHER_CONFIG = Object.freeze({
  enabled: false,
  executablePath: '',
  args: '',
  cwd: '',
  autoRestart: true,
});

function sanitizeFsPath(raw = '') {
  const rawStr = String(raw ?? '');
  if (/[\0\r\n\u0001-\u001f\u007f]/.test(rawStr)) return '';
  const s = rawStr.trim().slice(0, 400);
  if (!s) return '';
  if (/^(?:\\\\|\/\/)/.test(s)) return '';
  return s;
}

export function normalizeOneBotLauncherConfig(raw = {}, existing = DEFAULT_ONEBOT_LAUNCHER_CONFIG) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = existing && typeof existing === 'object' ? existing : DEFAULT_ONEBOT_LAUNCHER_CONFIG;
  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : Boolean(prev.enabled),
    executablePath: src.executablePath !== undefined ? sanitizeFsPath(src.executablePath) : sanitizeFsPath(prev.executablePath),
    args: String(src.args !== undefined ? src.args : (prev.args ?? '')).replace(/[\0\r\n\u0001-\u001f\u007f]+/g, ' ').trim().slice(0, 500),
    cwd: src.cwd !== undefined ? sanitizeFsPath(src.cwd) : sanitizeFsPath(prev.cwd),
    autoRestart: src.autoRestart !== undefined ? Boolean(src.autoRestart) : (prev.autoRestart !== false),
  };
}

/**
 * 解析命令行参数字符串（支持双引号与单引号包裹路径）。
 */
export function parseLaunchArgs(rawArgs = '') {
  const s = String(rawArgs ?? '').trim();
  if (!s) return [];
  const tokens = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
        if (tokens.length >= 32) break;
      }
    } else {
      cur += ch;
    }
  }
  if (cur && tokens.length < 32) tokens.push(cur);
  return tokens;
}

export function createOneBotLauncher({
  getConfig = () => DEFAULT_ONEBOT_LAUNCHER_CONFIG,
  log = () => {},
  spawnImpl = nodeSpawn,
} = {}) {
  let child = null;
  let startedAt = 0;
  let lastExitCode = null;
  let lastError = '';
  let manualStop = false;
  let restartTimer = null;
  let restartStreak = 0;
  const crashTimes = [];
  const logs = [];
  const MAX_LOG_LINES = 200;

  function appendLog(stream, text) {
    const clean = String(text ?? '').replace(/\r/g, '');
    if (!clean) return;
    for (const rawLine of clean.split('\n')) {
      const line = rawLine.trimEnd();
      if (!line) continue;
      logs.push({ ts: Date.now(), stream, text: line.slice(0, 400) });
      if (logs.length > MAX_LOG_LINES) logs.shift();
    }
  }

  function isRunning() {
    return Boolean(child && child.exitCode === null && !child.killed);
  }

  function getStatus() {
    const cfg = normalizeOneBotLauncherConfig(getConfig?.());
    return {
      running: isRunning(),
      pid: isRunning() ? (child?.pid || null) : null,
      startedAt: isRunning() ? startedAt : 0,
      lastExitCode,
      lastError,
      restartStreak,
      executableExists: Boolean(cfg.executablePath && (() => { try { return fs.statSync(cfg.executablePath).isFile(); } catch { return false; } })()),
      logCount: logs.length,
    };
  }

  function getLogs(limit = 120) {
    const lim = Math.min(MAX_LOG_LINES, Math.max(1, Math.round(Number(limit) || 120)));
    return logs.slice(-lim);
  }

  function clearLogs() {
    logs.length = 0;
    return { ok: true };
  }

  async function stop() {
    manualStop = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    const target = child;
    if (!target || target.exitCode !== null) {
      child = null;
      return { ok: true, stopped: true, status: getStatus() };
    }
    const pid = target.pid;
    appendLog('sys', `[launcher] 正在停止后台协议端 (PID=${pid})…`);

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      target.once('close', done);
      const timer = setTimeout(() => {
        try { target.kill('SIGKILL'); } catch {}
        done();
      }, 3200);
      timer.unref?.();

      if (process.platform === 'win32' && pid) {
        try {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
            if (!settled && target.exitCode === null) {
              try { target.kill('SIGKILL'); } catch {}
            }
          });
          return;
        } catch {}
      }
      try { target.kill('SIGTERM'); } catch {}
    });

    child = null;
    return { ok: true, stopped: true, status: getStatus() };
  }

  async function start({ manual = false } = {}) {
    if (isRunning()) {
      return { ok: true, alreadyRunning: true, status: getStatus() };
    }
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }

    const cfg = normalizeOneBotLauncherConfig(getConfig?.());
    if (!cfg.executablePath) {
      const msg = '未配置协议端可执行文件路径（例如 SnowLuma / NapCat 主程序）';
      lastError = msg;
      throw new Error(msg);
    }
    let isFile = false;
    try {
      isFile = fs.statSync(cfg.executablePath).isFile();
    } catch {}
    if (!isFile) {
      const msg = `协议端可执行文件不存在：${cfg.executablePath}`;
      lastError = msg;
      throw new Error(msg);
    }

    let workDir = cfg.cwd || path.dirname(cfg.executablePath);
    try {
      if (!fs.statSync(workDir).isDirectory()) workDir = path.dirname(cfg.executablePath);
    } catch {
      workDir = path.dirname(cfg.executablePath);
    }

    manualStop = false;
    lastError = '';
    const quoteWinCmdArg = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const argv = parseLaunchArgs(cfg.args);
    const isWinBatch = process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(cfg.executablePath);
    const spawnBin = isWinBatch ? (process.env.ComSpec || 'cmd.exe') : cfg.executablePath;
    const spawnArgs = isWinBatch
      ? ['/d', '/s', '/c', `"${[cfg.executablePath, ...argv].map(quoteWinCmdArg).join(' ')}"`]
      : argv;

    const isNodeScript = !isWinBatch && argv.length > 0 && /\.(?:mjs|cjs|js)$/i.test(argv[0]);
    const execBase = path.basename(spawnBin.replace(/\\/g, '/')).toLowerCase();
    const needsElectronNodeEnv = isNodeScript && execBase !== 'node' && execBase !== 'node.exe';

    const proc = spawnImpl(spawnBin, spawnArgs, {
      cwd: workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...(needsElectronNodeEnv ? { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } } : {}),
      ...(isWinBatch ? { windowsVerbatimArguments: true } : {}),
    });
    child = proc;
    startedAt = Date.now();
    lastExitCode = null;
    if (manual) restartStreak = 0;

    appendLog('sys', `[launcher] 已无黑窗后台拉起协议端 (PID=${proc.pid || '?'}): ${path.basename(cfg.executablePath)}`);
    log(`[onebot-launcher] 已后台静默拉起协议端 (${path.basename(cfg.executablePath)}, PID=${proc.pid || '?'}, windowsHide=true)`);

    proc.stdout?.setEncoding?.('utf8');
    proc.stdout?.on('data', (chunk) => appendLog('stdout', chunk));
    proc.stderr?.setEncoding?.('utf8');
    proc.stderr?.on('data', (chunk) => appendLog('stderr', chunk));

    proc.on('error', (err) => {
      lastError = String(err?.message ?? err).slice(0, 200);
      appendLog('stderr', `[launcher] 启动异常: ${lastError}`);
      log(`[onebot-launcher] 启动异常: ${lastError}`);
    });

    proc.on('close', (code, signal) => {
      if (child === proc) child = null;
      lastExitCode = code;
      const livedMs = Date.now() - startedAt;
      appendLog('sys', `[launcher] 协议端进程已退出 (code=${code ?? 'null'}, signal=${signal || 'none'}, 运行 ${Math.round(livedMs / 1000)}s)`);

      if (manualStop) return;
      const latestCfg = normalizeOneBotLauncherConfig(getConfig?.());
      if (!latestCfg.enabled || !latestCfg.autoRestart) return;

      const now = Date.now();
      while (crashTimes.length > 0 && now - crashTimes[0] > 120_000) crashTimes.shift();
      crashTimes.push(now);
      if (crashTimes.length >= 5) {
        lastError = '协议端 2 分钟内连续退出 5 次，已触发防循环保护停止自动拉起';
        appendLog('stderr', `[launcher] ⚠️ ${lastError}`);
        log(`[onebot-launcher] ⚠️ ${lastError}`);
        return;
      }

      restartStreak += 1;
      const delayMs = Math.min(20_000, 3000 * Math.pow(2, Math.min(3, restartStreak - 1)));
      appendLog('sys', `[launcher] 将在 ${Math.round(delayMs / 1000)} 秒后自动拉起协议端…`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        void start({ manual: false }).catch(() => {});
      }, delayMs);
      restartTimer.unref?.();
    });

    return { ok: true, status: getStatus() };
  }

  async function restart() {
    await stop();
    return start({ manual: true });
  }

  return {
    start,
    stop,
    restart,
    getStatus,
    getLogs,
    clearLogs,
  };
}

/**
 * 5 秒 OneBot / SnowLuma 端口探活自愈守护（专治双 QQ 卡 awaiting readiness，在线/端口已开零干扰）。
 */
export function createOneBotPortWatchdog({
  getLauncher,
  getConfig,
  isConnected,
  getTargetPort,
  intervalMs = 5000,
  enabled = true,
  probeTcpFn = null,
  log = () => {},
} = {}) {
  let activeEnabled = enabled !== false;
  let activeIntervalMs = Math.max(2000, Math.min(60_000, Number(intervalMs) || 5000));
  let timer = null;
  let probing = false;
  let probeCount = 0;
  let healCount = 0;
  let lastProbeAt = 0;
  let lastHealAt = 0;
  let lastResult = 'idle';
  let lastPort = 0;
  let consecutiveClosed = 0;

  const defaultTcpProbe = (port) => new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(1500);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });

  async function probeNow() {
    if (probing) return { ok: true, skipped: true, detail: '探活进行中' };
    probing = true;
    try {
      probeCount += 1;
      lastProbeAt = Date.now();
      if (typeof isConnected === 'function' && isConnected()) {
        consecutiveClosed = 0;
        lastResult = 'connected';
        return { ok: true, state: 'connected', detail: 'OneBot 已在线，零干扰' };
      }
      const cfg = normalizeOneBotLauncherConfig(getConfig?.());
      if (!cfg.enabled || !cfg.executablePath) {
        consecutiveClosed = 0;
        lastResult = 'launcher_disabled';
        return { ok: true, state: 'launcher_disabled', detail: '协议端托管未启用' };
      }
      const port = Number(typeof getTargetPort === 'function' ? getTargetPort() : 0) || 0;
      lastPort = port;
      if (port <= 0 || port > 65535) {
        lastResult = 'no_port';
        return { ok: true, state: 'no_port', detail: '未配置监听端口' };
      }
      const open = await (typeof probeTcpFn === 'function' ? probeTcpFn(port) : defaultTcpProbe(port));
      if (open) {
        consecutiveClosed = 0;
        lastResult = 'port_open';
        return { ok: true, state: 'port_open', port, detail: `端口 ${port} 已就绪，零干扰` };
      }
      consecutiveClosed += 1;
      if (consecutiveClosed >= 2 && Date.now() - lastHealAt >= 20_000) {
        consecutiveClosed = 0;
        lastHealAt = Date.now();
        healCount += 1;
        lastResult = 'healed';
        log(`[onebot-watchdog] 检测到端口 ${port} 连续关闭且未连接，触发自愈重启…`);
        const launcher = typeof getLauncher === 'function' ? getLauncher() : null;
        if (launcher?.restart) {
          await launcher.restart().catch(() => {});
        }
        return { ok: true, state: 'healed', port, detail: `端口 ${port} 无响应，已触发自愈重启` };
      }
      lastResult = 'port_closed_wait';
      return { ok: true, state: 'port_closed_wait', port, detail: `端口 ${port} 未开 (${consecutiveClosed}/2)` };
    } finally {
      probing = false;
    }
  }

  function schedule() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!activeEnabled) return;
    timer = setInterval(() => {
      void probeNow().catch(() => {});
    }, activeIntervalMs);
    timer.unref?.();
  }

  function start() {
    schedule();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function reconfigure(next = {}) {
    if (next.enabled !== undefined) activeEnabled = next.enabled !== false;
    if (Number.isFinite(Number(next.intervalMs))) {
      activeIntervalMs = Math.max(2000, Math.min(60_000, Math.round(Number(next.intervalMs))));
    }
    schedule();
  }

  function getStatus() {
    return {
      running: Boolean(timer),
      enabled: activeEnabled,
      intervalMs: activeIntervalMs,
      probeCount,
      healCount,
      lastProbeAt,
      lastHealAt,
      lastResult,
      lastPort,
    };
  }

  return { start, stop, reconfigure, probeNow, getStatus };
}
