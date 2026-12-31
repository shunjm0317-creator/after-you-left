/**
 * 本地语音合成服务（BertVITS2pp / GPT-SoVITS 等）后台静默托管启动器 (src/local-tts-launcher.js)
 *
 * 零外部依赖：
 * - 随插件（AGY）启动时无黑窗（windowsHide: true）自动拉起本地语音服务；
 * - 若目标回环端口已被外部进程（如用户手动打开的 WebUI）占用，则直接复用不重复抢占显存；
 * - 切换回云端语音引擎或插件退出时自动终止托管子进程树，立即释放显存。
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { parseLaunchArgs } from './onebot-launcher.js';

export const DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG = Object.freeze({
  enabled: false,
  onlyWhenLocalEngine: true,
  executablePath: '',
  args: '',
  cwd: '',
  port: 7860,
  autoRestart: true,
});

function sanitizeFsPath(raw = '') {
  const rawStr = String(raw ?? '');
  if (/[\0\r\n\u0001-\u001f\u007f]/.test(rawStr)) return '';
  const s = rawStr.trim().slice(0, 400);
  if (!s || /^(?:\\\\|\/\/)/.test(s)) return '';
  return s;
}

export function normalizeLocalTtsLauncherConfig(raw = {}, existing = DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = existing && typeof existing === 'object' ? existing : DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG;
  const rawPort = src.port !== undefined ? Number(src.port) : Number(prev.port);
  const port = Number.isFinite(rawPort) ? Math.min(65535, Math.max(1024, Math.round(rawPort))) : 7860;
  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : Boolean(prev.enabled),
    onlyWhenLocalEngine: src.onlyWhenLocalEngine !== undefined ? Boolean(src.onlyWhenLocalEngine) : (prev.onlyWhenLocalEngine !== false),
    executablePath: src.executablePath !== undefined ? sanitizeFsPath(src.executablePath) : sanitizeFsPath(prev.executablePath),
    args: String(src.args !== undefined ? src.args : (prev.args ?? '')).replace(/[\0\r\n\u0001-\u001f\u007f]+/g, ' ').trim().slice(0, 800),
    cwd: src.cwd !== undefined ? sanitizeFsPath(src.cwd) : sanitizeFsPath(prev.cwd),
    port,
    autoRestart: src.autoRestart !== undefined ? Boolean(src.autoRestart) : (prev.autoRestart !== false),
  };
}

export function isLoopbackHttpUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function isLocalTtsEngineConfig(ttsCfg = {}) {
  const engine = String(ttsCfg?.engine || '').trim().toLowerCase();
  if (engine === 'gptsovits') {
    const url = String(ttsCfg?.gptsovitsUrl || '').trim();
    return !url || isLoopbackHttpUrl(url);
  }
  if (engine === 'openai') {
    return isLoopbackHttpUrl(ttsCfg?.openaiBaseUrl || '');
  }
  return false;
}

export function probeLocalTcpPort(port, host = '127.0.0.1', timeoutMs = 350) {
  const p = Number(port);
  if (!Number.isFinite(p) || p < 1 || p > 65535) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const sock = net.createConnection({ host, port: p });
    const done = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(Math.max(100, Number(timeoutMs) || 350));
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

export function createLocalTtsManager({
  getLauncherConfig = () => DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG,
  getTtsConfig = () => ({}),
  log = () => {},
  spawnImpl = nodeSpawn,
  probePortImpl = probeLocalTcpPort,
} = {}) {
  let child = null;
  let startedAt = 0;
  let lastExitCode = null;
  let lastError = '';
  let manualStop = false;
  let externalRunning = false;
  let restartTimer = null;
  let restartStreak = 0;
  let syncQueue = Promise.resolve();
  const crashTimes = [];
  const logs = [];
  const MAX_LOG_LINES = 160;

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

  function isManagedRunning() {
    return Boolean(child && child.exitCode === null && !child.killed);
  }

  function shouldBeActive() {
    const launcherCfg = normalizeLocalTtsLauncherConfig(getLauncherConfig?.());
    if (!launcherCfg.enabled) return { active: false, reason: 'launcher_disabled', launcherCfg };
    const ttsCfg = getTtsConfig?.() || {};
    if (ttsCfg.enabled !== true) return { active: false, reason: 'tts_disabled', launcherCfg };
    if (launcherCfg.onlyWhenLocalEngine && !isLocalTtsEngineConfig(ttsCfg)) {
      return { active: false, reason: 'cloud_engine_active', launcherCfg };
    }
    return { active: true, reason: 'ready', launcherCfg };
  }

  function getStatus() {
    const cfg = normalizeLocalTtsLauncherConfig(getLauncherConfig?.());
    const managed = isManagedRunning();
    return {
      enabled: cfg.enabled,
      onlyWhenLocalEngine: cfg.onlyWhenLocalEngine,
      running: managed || externalRunning,
      managedRunning: managed,
      externalRunning: !managed && externalRunning,
      pid: managed ? (child?.pid || null) : null,
      port: cfg.port,
      startedAt: managed ? startedAt : 0,
      lastExitCode,
      lastError,
      restartStreak,
      executableExists: Boolean(cfg.executablePath && (() => {
        try { return fs.statSync(cfg.executablePath).isFile(); } catch { return false; }
      })()),
      logCount: logs.length,
    };
  }

  function getLogs(limit = 100) {
    const lim = Math.min(MAX_LOG_LINES, Math.max(1, Math.round(Number(limit) || 100)));
    return logs.slice(-lim);
  }

  async function stop() {
    manualStop = true;
    externalRunning = false;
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
    appendLog('sys', `[local-tts] 正在停止后台本地语音服务 (PID=${pid})…`);
    log(`[local-tts] 正在停止后台本地语音服务 (PID=${pid})，释放显存`);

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

  async function startInternal({ manual = false } = {}) {
    if (isManagedRunning()) {
      return { ok: true, alreadyRunning: true, status: getStatus() };
    }
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }

    const cfg = normalizeLocalTtsLauncherConfig(getLauncherConfig?.());
    if (!cfg.executablePath) {
      lastError = '未配置本地语音服务可执行文件路径';
      return { ok: false, error: lastError, status: getStatus() };
    }

    // 若目标端口已由用户手动启动（例如打开了 BertVITS2pp 网页端），直接复用避免抢显存
    if (cfg.port && await probePortImpl(cfg.port, '127.0.0.1', 350)) {
      externalRunning = true;
      lastError = '';
      appendLog('sys', `[local-tts] 检测到 127.0.0.1:${cfg.port} 已在运行，直接复用现有服务`);
      log(`[local-tts] 检测到本地端口 ${cfg.port} 已监听，直接复用现有语音服务`);
      return { ok: true, externalRunning: true, status: getStatus() };
    }
    externalRunning = false;

    let isFile = false;
    try { isFile = fs.statSync(cfg.executablePath).isFile(); } catch {}
    if (!isFile) {
      lastError = `本地语音可执行文件不存在：${cfg.executablePath}`;
      log(`[local-tts] ${lastError}`);
      return { ok: false, error: lastError, status: getStatus() };
    }

    let workDir = cfg.cwd || path.dirname(cfg.executablePath);
    try {
      if (!fs.statSync(workDir).isDirectory()) workDir = path.dirname(cfg.executablePath);
    } catch {
      workDir = path.dirname(cfg.executablePath);
    }

    manualStop = false;
    lastError = '';
    const argv = parseLaunchArgs(cfg.args);
    const quoteWinCmdArg = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const isWinBatch = process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(cfg.executablePath);
    const spawnBin = isWinBatch ? (process.env.ComSpec || 'cmd.exe') : cfg.executablePath;
    const spawnArgs = isWinBatch
      ? ['/d', '/s', '/c', `"${[cfg.executablePath, ...argv].map(quoteWinCmdArg).join(' ')}"`]
      : argv;

    const proc = spawnImpl(spawnBin, spawnArgs, {
      cwd: workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        HF_ENDPOINT: process.env.HF_ENDPOINT || 'https://hf-mirror.com',
      },
      ...(isWinBatch ? { windowsVerbatimArguments: true } : {}),
    });

    child = proc;
    startedAt = Date.now();
    lastExitCode = null;
    if (manual) restartStreak = 0;

    appendLog('sys', `[local-tts] 已无黑窗后台拉起本地语音服务 (PID=${proc.pid || '?'}, port=${cfg.port})`);
    log(`[local-tts] 已随插件静默拉起本地语音服务 (PID=${proc.pid || '?'}, port=${cfg.port}, windowsHide=true)`);

    proc.stdout?.setEncoding?.('utf8');
    proc.stdout?.on('data', (chunk) => appendLog('stdout', chunk));
    proc.stderr?.setEncoding?.('utf8');
    proc.stderr?.on('data', (chunk) => appendLog('stderr', chunk));

    proc.on('error', (err) => {
      lastError = String(err?.message ?? err).slice(0, 200);
      appendLog('stderr', `[local-tts] 启动异常: ${lastError}`);
      log(`[local-tts] 启动异常: ${lastError}`);
    });

    proc.on('close', (code, signal) => {
      if (child === proc) child = null;
      lastExitCode = code;
      const livedMs = Date.now() - startedAt;
      appendLog('sys', `[local-tts] 进程已退出 (code=${code ?? 'null'}, signal=${signal || 'none'}, 运行 ${Math.round(livedMs / 1000)}s)`);

      if (manualStop) return;
      const decision = shouldBeActive();
      if (!decision.active || !decision.launcherCfg.autoRestart) return;

      const now = Date.now();
      while (crashTimes.length > 0 && now - crashTimes[0] > 120_000) crashTimes.shift();
      crashTimes.push(now);
      if (crashTimes.length >= 4) {
        lastError = '本地语音服务 2 分钟内连续退出 4 次，已停止自动重启';
        appendLog('stderr', `[local-tts] ${lastError}`);
        log(`[local-tts] ${lastError}`);
        return;
      }

      restartStreak += 1;
      const delayMs = Math.min(20_000, 3000 * Math.pow(2, Math.min(3, restartStreak - 1)));
      restartTimer = setTimeout(() => {
        restartTimer = null;
        void sync({ reason: 'auto_restart' }).catch(() => {});
      }, delayMs);
      restartTimer.unref?.();
    });

    return { ok: true, status: getStatus() };
  }

  function sync({ reason = 'sync', manual = false } = {}) {
    const task = syncQueue.then(async () => {
      const decision = shouldBeActive();
      if (!decision.active) {
        if (isManagedRunning()) {
          log(`[local-tts] 触发停止 (${reason} -> ${decision.reason})`);
          return stop();
        }
        externalRunning = false;
        return { ok: true, action: 'idle', reason: decision.reason, status: getStatus() };
      }
      return startInternal({ manual });
    });
    syncQueue = task.catch(() => {});
    return task;
  }

  async function restart() {
    await stop();
    return sync({ reason: 'manual_restart', manual: true });
  }

  return {
    sync,
    stop,
    restart,
    getStatus,
    getLogs,
  };
}
