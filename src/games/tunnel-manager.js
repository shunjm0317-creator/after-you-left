/**
 * Tailscale Funnel 独立公网端口管理器 (src/games/tunnel-manager.js)
 *
 * 安全铁律：
 * 1. 严禁操作 443 端口（保护双端记忆网关等既有服务，仅允许使用 8443 或 10000 独立端口）；
 * 2. 动态读取 Tailscale 当前机器 DNSName，绝不硬编码主机名或任何 IP；
 * 3. 任何输出与状态中严禁泄露本机局域网 IP、家庭公网 IP 或 Tailscale 100.x 内网 IP。
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';

const ALLOWED_HTTPS_PORTS = new Set([8443, 10000]);

function resolveTailscaleBin() {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Tailscale\\tailscale.exe',
      'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
  }
  return 'tailscale';
}

function runTailscaleCmd(args, timeoutMs = 12_000) {
  return new Promise((resolve) => {
    const bin = resolveTailscaleBin();
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err?.code ?? 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: err ? String(err.message || err) : '',
      });
    });
  });
}

export function normalizeFunnelHttpsPort(raw) {
  const n = Math.trunc(Number(raw));
  if (ALLOWED_HTTPS_PORTS.has(n)) return n;
  return 8443;
}

export function parseFunnelStatusText(rawText = '') {
  const text = String(rawText || '');
  const lines = text.split(/\r?\n/);
  const endpoints = [];
  let currentUrl = '';
  for (const line of lines) {
    const urlMatch = /^\s*(https:\/\/[^\s]+)\s+\(Funnel on\)/i.exec(line);
    if (urlMatch) {
      currentUrl = urlMatch[1].trim();
      continue;
    }
    const proxyMatch = /^\s*\|--\s+(\S+)\s+proxy\s+(\S+)/i.exec(line);
    if (proxyMatch && currentUrl) {
      let port = 443;
      try {
        const u = new URL(currentUrl);
        port = u.port ? Number(u.port) : 443;
      } catch {}
      endpoints.push({
        url: currentUrl,
        httpsPort: port,
        mountPath: proxyMatch[1],
        target: proxyMatch[2],
      });
    }
  }
  return endpoints;
}

export function createTunnelManager({
  execCmd = runTailscaleCmd,
  log = () => {},
} = {}) {
  async function probeStatus({ httpsPort = 8443, expectedLocalPort = 0 } = {}) {
    const safePort = normalizeFunnelHttpsPort(httpsPort);
    const [selfRes, funnelRes] = await Promise.all([
      execCmd(['status', '--self', '--json'], 8000),
      execCmd(['funnel', 'status'], 8000),
    ]);

    let backendState = 'Unknown';
    let online = false;
    let dnsName = '';
    let funnelCapable = false;
    let allowedPorts = [];

    if (selfRes.ok && selfRes.stdout.trim()) {
      try {
        const parsed = JSON.parse(selfRes.stdout);
        backendState = String(parsed?.BackendState || 'Unknown');
        online = Boolean(parsed?.Self?.Online);
        dnsName = String(parsed?.Self?.DNSName || '').replace(/\.+$/, '');
        const caps = Array.isArray(parsed?.Self?.Capabilities) ? parsed.Self.Capabilities : [];
        funnelCapable = caps.some((c) => String(c).toLowerCase().includes('funnel'));
        for (const c of caps) {
          const m = /ports=([0-9,]+)/i.exec(String(c));
          if (m) {
            allowedPorts = m[1].split(',').map((x) => Number(x)).filter((x) => Number.isFinite(x));
          }
        }
      } catch {}
    }

    const endpoints = funnelRes.ok ? parseFunnelStatusText(funnelRes.stdout) : [];
    const gameEndpoint = endpoints.find((e) => e.httpsPort === safePort) || null;
    const port443Endpoint = endpoints.find((e) => e.httpsPort === 443) || null;
    const publicOrigin = dnsName ? `https://${dnsName}:${safePort}` : '';
    const matchesLocalPort = Boolean(
      gameEndpoint
      && expectedLocalPort > 0
      && gameEndpoint.target.includes(`127.0.0.1:${expectedLocalPort}`),
    );

    return {
      installed: selfRes.ok || funnelRes.ok,
      backendState,
      online,
      dnsName,
      funnelCapable,
      allowedPorts,
      httpsPort: safePort,
      funnelActive: Boolean(gameEndpoint),
      funnelUrl: gameEndpoint?.url || '',
      funnelTarget: gameEndpoint?.target || '',
      matchesLocalPort,
      publicOrigin,
      port443Protected: true,
      port443InUse: Boolean(port443Endpoint),
      error: !selfRes.ok ? (selfRes.stderr || selfRes.error || 'Tailscale 不可用').slice(0, 160) : '',
    };
  }

  async function enableFunnel({ localPort, httpsPort = 8443 } = {}) {
    const safePort = normalizeFunnelHttpsPort(httpsPort);
    const lp = Math.trunc(Number(localPort));
    if (!Number.isInteger(lp) || lp < 1024 || lp > 65535) {
      return { ok: false, error: `无效的本地游戏端口: ${localPort}` };
    }
    if (safePort === 443) {
      return { ok: false, error: '安全护栏拦截：严禁修改 443 端口（已保留给双端记忆网关）' };
    }
    const target = `http://127.0.0.1:${lp}`;
    const res = await execCmd(['funnel', '--bg', `--https=${safePort}`, target], 15_000);
    if (!res.ok) {
      const msg = (res.stderr || res.stdout || res.error || '开启 Tailscale Funnel 失败').trim();
      log(`[games/tunnel] 开启 Funnel :${safePort} 失败: ${msg}`);
      return { ok: false, error: msg.slice(0, 220) };
    }
    const status = await probeStatus({ httpsPort: safePort, expectedLocalPort: lp });
    log(`[games/tunnel] 已开启独占公网游戏通道 :${safePort} -> ${target} (443 端口未触碰)`);
    return { ok: true, status };
  }

  async function disableFunnel({ httpsPort = 8443 } = {}) {
    const safePort = normalizeFunnelHttpsPort(httpsPort);
    if (safePort === 443) {
      return { ok: false, error: '安全护栏拦截：严禁关闭 443 端口' };
    }
    const res = await execCmd(['funnel', `--https=${safePort}`, 'off'], 12_000);
    if (!res.ok) {
      const msg = (res.stderr || res.stdout || res.error || '').trim();
      // 若原本未开启，也视作已关闭成功
      if (!/not found|no serve|nothing to/i.test(msg)) {
        log(`[games/tunnel] 关闭 Funnel :${safePort} 警告: ${msg}`);
      }
    } else {
      log(`[games/tunnel] 已关闭公网游戏通道 :${safePort}（443 端口保持原样）`);
    }
    const status = await probeStatus({ httpsPort: safePort });
    return { ok: true, status };
  }

  return {
    probeStatus,
    enableFunnel,
    disableFunnel,
  };
}
