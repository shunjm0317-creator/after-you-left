/**
 * L0 跨进程通信契约单一真源 (src/shared/ipc-contracts.js)
 *
 * 供桥接主进程 (src/bridge.js)、OneBot 安全 MCP (src/mcp-onebot-safe.js)、
 * 控制台 MCP App (src/mcp-console-app.js)、宿主 MCP (src/mcp-host-server.js)
 * 及桌面桌宠 / 微信 Sidecar 共同消费：
 * - 统一 HTTP 鉴权头、Cookie 名称、环境变量名、状态文件名与默认回环地址；
 * - 零第三方依赖、纯同步读写辅助，消除多进程间硬编码字符串漂移。
 */
import fs from 'node:fs';
import path from 'node:path';

export const IPC_CONTRACT_VERSION = '1.0.0';

export const IPC_HEADERS = Object.freeze({
  CONSOLE_TOKEN: 'x-console-token',
  AGENT_TOKEN: 'x-agent-token',
  AGENT_CALL: 'x-agent-call',
  AGENT_SELF_KEY: 'x-agent-self-key',
  SIDECAR_TOKEN: 'x-sidecar-token',
  DESKTOP_TOKEN: 'x-desktop-token',
  INTERNAL_AUTH: 'x-ayl-internal-secret',
});

export const IPC_COOKIES = Object.freeze({
  CONSOLE_TOKEN: '__cat_console_tok',
  SIDECAR_TOKEN: '__cat_sidecar_tok',
});

export const IPC_ENV = Object.freeze({
  SELF_KEY: 'QQ_BRIDGE_SELF_KEY',
  AGENT_TOKEN: 'QQ_BRIDGE_AGENT_TOKEN',
  MCP_PROFILE: 'QQ_MCP_PROFILE',
  MCP_ALLOWED_CATEGORIES: 'QQ_MCP_ALLOWED_CATEGORIES',
  MCP_HOST: 'QQ_MCP_HOST',
  SIDECAR_TOKEN: 'QQ_CAT_SIDECAR_TOKEN',
  SIDECAR_PORT: 'QQ_CAT_SIDECAR_PORT',
  SIDECAR_MODE: 'QQ_CAT_SIDECAR_MODE',
  BOT_AGY_HOME: 'BOT_AGY_HOME',
});

export const IPC_STATE_FILES = Object.freeze({
  CONSOLE_TOKEN: 'console-token',
  DESKTOP_OWNER_TOKEN: 'desktop-owner-token',
  BRIDGE_LOCK: 'bridge.lock',
  SESSIONS: 'sessions.json',
  SOCIAL_V2: 'social-v2.json',
  CONTACTS_CACHE: 'contacts-cache.json',
  WECHAT_ID_MAP: 'wechat-id-map.json',
  AUTONOMY_SQLITE: 'autonomy-v3.sqlite',
});

export const IPC_DEFAULTS = Object.freeze({
  LOOPBACK_HOST: '127.0.0.1',
  CONSOLE_PORT: 3100,
  ONEBOT_REVERSE_PATH: '/onebot/v11/ws',
  WECHAT_REVERSE_PATH: '/onebot/v11/wechat',
});

export function isValidConsoleTokenFormat(token) {
  const s = String(token ?? '').trim();
  return s.length >= 16 && s.length <= 128 && /^[A-Za-z0-9_-]+$/.test(s);
}

export function readConsoleTokenFile(dataDir) {
  if (!dataDir) return '';
  try {
    return fs.readFileSync(path.join(dataDir, 'state', IPC_STATE_FILES.CONSOLE_TOKEN), 'utf8').trim();
  } catch {
    return '';
  }
}

export function resolveConsoleTokenFromDisk(dataDir, cfg = null) {
  const fromCfg = String(cfg?.consoleToken ?? '').trim();
  if (isValidConsoleTokenFormat(fromCfg)) return fromCfg;
  return readConsoleTokenFile(dataDir);
}

export function resolveBridgeBaseUrl(cfg = null, fallbackPort = IPC_DEFAULTS.CONSOLE_PORT) {
  const port = Number(cfg?.consolePort) || Number(fallbackPort) || IPC_DEFAULTS.CONSOLE_PORT;
  return `http://${IPC_DEFAULTS.LOOPBACK_HOST}:${port}`;
}

export function buildHttpOnlyCookie(name, value) {
  return `${String(name || '').trim()}=${encodeURIComponent(String(value ?? ''))}; HttpOnly; SameSite=Strict; Path=/`;
}

export function buildBridgeAuthHeaders({
  consoleToken = '',
  agentToken = '',
  agentSelfKey = '',
  agentCall = false,
  sidecarToken = '',
  desktopToken = '',
  contentType = 'application/json',
} = {}) {
  const headers = {};
  if (contentType) headers['content-type'] = contentType;
  if (consoleToken) headers[IPC_HEADERS.CONSOLE_TOKEN] = String(consoleToken);
  if (agentToken) headers[IPC_HEADERS.AGENT_TOKEN] = String(agentToken);
  if (agentSelfKey) headers[IPC_HEADERS.AGENT_SELF_KEY] = String(agentSelfKey);
  if (agentCall) headers[IPC_HEADERS.AGENT_CALL] = '1';
  if (sidecarToken) headers[IPC_HEADERS.SIDECAR_TOKEN] = String(sidecarToken);
  if (desktopToken) headers[IPC_HEADERS.DESKTOP_TOKEN] = String(desktopToken);
  return headers;
}
