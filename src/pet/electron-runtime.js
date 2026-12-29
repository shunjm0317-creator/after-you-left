/**
 * 独立 Electron 运行时探测、安装与状态管理 (src/pet/electron-runtime.js)
 *
 * 运行时统一托管在 `<ROOT>/desktop-runtime/electron-<version>/` 下，
 * 避免污染插件代码目录或全局 npm 环境。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

export const ELECTRON_VERSION = '35.7.5';
export const ELECTRON_ZIP_NAME = `electron-v${ELECTRON_VERSION}-win32-x64.zip`;
export const ELECTRON_DOWNLOAD_MIRRORS = Object.freeze([
  `https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/${ELECTRON_ZIP_NAME}`,
  `https://cdn.npmmirror.com/binaries/electron/${ELECTRON_VERSION}/${ELECTRON_ZIP_NAME}`,
  `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${ELECTRON_ZIP_NAME}`,
]);

export function resolveElectronRuntimeDir(rootDir) {
  return path.join(String(rootDir || ''), 'desktop-runtime', `electron-${ELECTRON_VERSION}`);
}

export function resolveElectronExecutable(rootDir) {
  const dir = resolveElectronRuntimeDir(rootDir);
  if (process.platform === 'win32') return path.join(dir, 'electron.exe');
  if (process.platform === 'darwin') return path.join(dir, 'Electron.app', 'Contents', 'MacOS', 'Electron');
  return path.join(dir, 'electron');
}

export function getElectronRuntimeStatus(rootDir) {
  const runtimeDir = resolveElectronRuntimeDir(rootDir);
  const executablePath = resolveElectronExecutable(rootDir);
  const installed = fs.existsSync(executablePath);
  return {
    version: ELECTRON_VERSION,
    installed,
    runtimeDir,
    executablePath,
  };
}

function downloadFileWithRedirects(urlStr, destPath, { onProgress = null, maxRedirects = 6, timeoutMs = 180_000 } = {}) {
  return new Promise((resolve, reject) => {
    const visit = (currentUrl, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (err) {
        reject(new Error(`无效下载地址: ${currentUrl} (${err?.message || err})`));
        return;
      }
      const mod = parsed.protocol === 'http:' ? http : https;
      const req = mod.get(parsed, { headers: { 'User-Agent': 'after-you-left-pet-installer/1.0' } }, (res) => {
        const status = Number(res.statusCode) || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('下载重定向次数过多'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          visit(nextUrl, redirectsLeft - 1);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status}: ${currentUrl}`));
          return;
        }
        const total = Number(res.headers['content-length']) || 0;
        let received = 0;
        const out = fs.createWriteStream(destPath);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (typeof onProgress === 'function') {
            onProgress({ phase: 'download', received, total, url: currentUrl });
          }
        });
        res.on('error', (err) => {
          out.destroy();
          reject(err);
        });
        out.on('error', (err) => reject(err));
        out.on('finish', () => {
          out.close(() => resolve({ bytes: received, total }));
        });
        res.pipe(out);
      });
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`下载超时 (${timeoutMs}ms)`));
      });
      req.on('error', reject);
    };
    visit(urlStr, maxRedirects);
  });
}

function runCommand(bin, args, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error(`解压命令超时: ${bin}`));
    }, timeoutMs);
    timer.unref?.();
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${bin} 退出码 ${code}: ${stderr.trim().slice(0, 300)}`));
    });
  });
}

function curlDownload(urlStr, destPath, { proxyUrl = '', timeoutSec = 240 } = {}) {
  const args = ['-fSL', '--retry', '2', '--max-time', String(timeoutSec), '-o', destPath];
  if (proxyUrl) args.push('-x', proxyUrl);
  args.push(urlStr);
  return runCommand(process.platform === 'win32' ? 'curl.exe' : 'curl', args, { timeoutMs: (timeoutSec + 15) * 1000 });
}

async function extractZip(zipPath, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    await runCommand(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', zipPath, '-C', targetDir], { timeoutMs: 120_000 });
    return;
  } catch (tarErr) {
    if (process.platform !== 'win32') throw tarErr;
    const escapedZip = zipPath.replace(/'/g, "''");
    const escapedDst = targetDir.replace(/'/g, "''");
    await runCommand('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDst}' -Force`,
    ], { timeoutMs: 180_000 });
  }
}

export async function installElectronRuntime({
  ROOT,
  log = () => {},
  onProgress = null,
  proxyUrl = 'http://127.0.0.1:7892',
} = {}) {
  if (!ROOT) throw new Error('installElectronRuntime 缺少 ROOT 目录');
  const existing = getElectronRuntimeStatus(ROOT);
  if (existing.installed) {
    onProgress?.({ phase: 'ready', received: 1, total: 1 });
    return existing;
  }

  const baseDir = path.join(ROOT, 'desktop-runtime');
  fs.mkdirSync(baseDir, { recursive: true });
  const zipPath = path.join(baseDir, `${ELECTRON_ZIP_NAME}.tmp`);
  const extractTmpDir = path.join(baseDir, `electron-${ELECTRON_VERSION}.extracting`);
  const finalDir = resolveElectronRuntimeDir(ROOT);

  try {
    fs.rmSync(zipPath, { force: true });
    let downloaded = false;
    const errors = [];

    for (const urlStr of ELECTRON_DOWNLOAD_MIRRORS) {
      const isGithub = urlStr.includes('github.com');
      try {
        log(`[pet] 正在下载 Electron ${ELECTRON_VERSION}: ${urlStr}`);
        onProgress?.({ phase: 'download', received: 0, total: 0, url: urlStr });
        if (isGithub && proxyUrl) {
          await curlDownload(urlStr, zipPath, { proxyUrl });
        } else {
          try {
            await downloadFileWithRedirects(urlStr, zipPath, { onProgress });
          } catch (directErr) {
            if (proxyUrl) {
              log(`[pet] 直连失败，尝试代理下载: ${directErr?.message || directErr}`);
              await curlDownload(urlStr, zipPath, { proxyUrl });
            } else {
              throw directErr;
            }
          }
        }
        const stat = fs.statSync(zipPath);
        if (stat.size < 40 * 1024 * 1024) {
          throw new Error(`下载文件过小 (${stat.size} bytes)，疑似损坏`);
        }
        downloaded = true;
        break;
      } catch (err) {
        errors.push(`${urlStr} => ${err?.message || err}`);
        fs.rmSync(zipPath, { force: true });
      }
    }

    if (!downloaded) {
      throw new Error(`无法下载 Electron ${ELECTRON_VERSION}：\n${errors.join('\n')}`);
    }

    onProgress?.({ phase: 'unpack', received: 0, total: 0 });
    log(`[pet] 正在解压 Electron ${ELECTRON_VERSION}...`);
    await extractZip(zipPath, extractTmpDir);

    const exeName = process.platform === 'win32' ? 'electron.exe' : 'electron';
    if (!fs.existsSync(path.join(extractTmpDir, exeName))) {
      throw new Error(`解压完成但未找到 ${exeName}`);
    }

    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(extractTmpDir, finalDir);
    fs.rmSync(zipPath, { force: true });

    const status = getElectronRuntimeStatus(ROOT);
    if (!status.installed) {
      throw new Error('Electron 安装后校验失败');
    }
    onProgress?.({ phase: 'ready', received: 1, total: 1 });
    log(`[pet] Electron ${ELECTRON_VERSION} 已就绪: ${status.executablePath}`);
    return status;
  } catch (err) {
    fs.rmSync(zipPath, { force: true });
    fs.rmSync(extractTmpDir, { recursive: true, force: true });
    throw err;
  }
}
