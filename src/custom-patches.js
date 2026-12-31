/**
 * 「离开之后的你」私有定制补丁配置与状态管理 (src/custom-patches.js)
 * 独立落盘至 <DATA_DIR>/custom-patches.json，与原厂 config.json 完全解耦。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveNaiConfigPath } from './nai-imagegen.js';
import {
  DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG,
  normalizeLocalTtsLauncherConfig,
} from './local-tts-launcher.js';

export const DEFAULT_BREEZE_CLAIM_URL = 'https://breezeblue.ai/zh/app/home';

export const DEFAULT_CUSTOM_PATCHES = Object.freeze({
  nai: {
    enabled: true,
  },
  breezeVoice: {
    enabled: true,
    forceJapanese: true,
    guidanceScale: 4,
    preferDirectFetch: true,
    stripSubtitlePunctuation: true,
    everyNTurns: 3,
  },
  breezeAccounts: [],
  breezeDailyReminder: {
    enabled: true,
    claimUrl: DEFAULT_BREEZE_CLAIM_URL,
  },
  ownerImageGuard: {
    ownerOnlyImageGen: true,
    bananaLockFace: true,
  },
  readOnlyPolicyBypass: {
    enabled: true,
  },
  portWatchdog: {
    enabled: true,
    intervalMs: 5000,
  },
  localTtsLauncher: { ...DEFAULT_LOCAL_TTS_LAUNCHER_CONFIG },
});

export function getLocalDateStamp(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeBreezeClaimUrl(rawUrl) {
  const fallback = DEFAULT_BREEZE_CLAIM_URL;
  const s = String(rawUrl || '').trim();
  if (!s) return fallback;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return fallback;
    const host = u.hostname.toLowerCase();
    if (host !== 'breezeblue.ai' && !host.endsWith('.breezeblue.ai') && host !== 'breeze.blue' && !host.endsWith('.breeze.blue')) {
      return fallback;
    }
    return u.toString();
  } catch {
    return fallback;
  }
}

export function normalizeBreezeAccounts(rawList, prevList = []) {
  const arr = Array.isArray(rawList) ? rawList : [];
  const prevById = new Map(
    (Array.isArray(prevList) ? prevList : [])
      .filter((x) => x && typeof x === 'object' && x.id)
      .map((x) => [String(x.id), x]),
  );
  const out = [];
  const seen = new Set();
  for (let i = 0; i < arr.length && out.length < 16; i += 1) {
    const item = arr[i];
    if (!item || typeof item !== 'object') continue;
    const rawId = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    const id = rawId && !seen.has(rawId) ? rawId : `brz_${i + 1}_${Math.random().toString(36).slice(2, 6)}`;
    seen.add(id);
    const prev = prevById.get(id) || null;
    const rawKey = typeof item.apiKey === 'string' ? item.apiKey.trim() : '';
    const apiKey = item.clearApiKey === true ? '' : (rawKey || String(prev?.apiKey || '').trim());
    const browserRaw = String(item.browser || prev?.browser || 'chrome').trim().toLowerCase();
    const browser = browserRaw === 'edge' || browserRaw === 'default' ? browserRaw : 'chrome';
    const profileDir = String(item.profileDir ?? prev?.profileDir ?? '').trim().replace(/["'`|;&<>]/g, '').slice(0, 80);
    const profileLabel = String(item.profileLabel ?? prev?.profileLabel ?? '').trim().slice(0, 120);
    const voiceId = String(item.voiceId ?? prev?.voiceId ?? '').trim().slice(0, 120);
    const label = String(item.label ?? prev?.label ?? '').trim().slice(0, 40) || `Breeze 账号 ${out.length + 1}`;
    const rawClaimed = String(item.claimedDate ?? prev?.claimedDate ?? '').trim();
    const claimedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawClaimed) ? rawClaimed : '';
    out.push({ id, label, apiKey, voiceId, browser, profileDir, profileLabel, claimedDate });
  }
  return out;
}

export function maskBreezeAccountsForUi(accounts = [], today = getLocalDateStamp()) {
  return (Array.isArray(accounts) ? accounts : []).map((acc) => {
    const key = String(acc?.apiKey || '').trim();
    return {
      id: acc.id,
      label: acc.label,
      hasApiKey: Boolean(key),
      apiKeyHint: key ? `${key.slice(0, 6)}…${key.slice(-4)}` : '',
      voiceId: acc.voiceId || '',
      browser: acc.browser || 'chrome',
      profileDir: acc.profileDir || '',
      profileLabel: acc.profileLabel || '',
      claimedDate: acc.claimedDate || '',
      claimedToday: Boolean(acc.claimedDate && acc.claimedDate === today),
    };
  });
}

export function resolveCustomPatchesDataDir(dataDir = '') {
  return String(
    dataDir
    || process.env.QQ_CAT_DATA_DIR
    || process.env.HAKIMIPARA_DATA_DIR
    || path.join(os.homedir(), '.gemini', 'after-you-left'),
  ).trim();
}

export function resolveCustomPatchesPath(dataDir = '') {
  return path.join(resolveCustomPatchesDataDir(dataDir), 'custom-patches.json');
}

export function normalizeCustomPatchesConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const nai = src.nai && typeof src.nai === 'object' ? src.nai : {};
  const bv = src.breezeVoice && typeof src.breezeVoice === 'object' ? src.breezeVoice : {};
  const oig = src.ownerImageGuard && typeof src.ownerImageGuard === 'object' ? src.ownerImageGuard : {};
  const rop = src.readOnlyPolicyBypass && typeof src.readOnlyPolicyBypass === 'object' ? src.readOnlyPolicyBypass : {};
  const pw = src.portWatchdog && typeof src.portWatchdog === 'object' ? src.portWatchdog : {};
  const bdr = src.breezeDailyReminder && typeof src.breezeDailyReminder === 'object' ? src.breezeDailyReminder : {};

  const gsNum = Number(bv.guidanceScale);
  const everyN = Number(bv.everyNTurns);
  const intervalNum = Number(pw.intervalMs);

  return {
    nai: {
      enabled: nai.enabled !== false,
    },
    breezeVoice: {
      enabled: bv.enabled !== false,
      forceJapanese: bv.forceJapanese !== false,
      guidanceScale: Number.isFinite(gsNum) ? Math.min(10, Math.max(1, Math.round(gsNum * 10) / 10)) : 4,
      preferDirectFetch: bv.preferDirectFetch !== false,
      stripSubtitlePunctuation: bv.stripSubtitlePunctuation !== false,
      everyNTurns: Number.isFinite(everyN) ? Math.min(20, Math.max(0, Math.round(everyN))) : 3,
    },
    breezeAccounts: normalizeBreezeAccounts(src.breezeAccounts),
    breezeDailyReminder: {
      enabled: bdr.enabled !== false,
      claimUrl: sanitizeBreezeClaimUrl(bdr.claimUrl),
    },
    ownerImageGuard: {
      ownerOnlyImageGen: oig.ownerOnlyImageGen !== false,
      bananaLockFace: oig.bananaLockFace !== false,
    },
    readOnlyPolicyBypass: {
      enabled: rop.enabled !== false,
    },
    portWatchdog: {
      enabled: pw.enabled !== false,
      intervalMs: Number.isFinite(intervalNum) ? Math.min(60_000, Math.max(2000, Math.round(intervalNum))) : 5000,
    },
    localTtsLauncher: normalizeLocalTtsLauncherConfig(src.localTtsLauncher),
  };
}

const cacheMap = new Map();

export function loadCustomPatchesConfig(dataDir = '') {
  const filePath = resolveCustomPatchesPath(dataDir);
  const now = Date.now();
  const cached = cacheMap.get(filePath);
  if (cached && now - cached.checkedAt < 800) {
    return cached.value;
  }
  try {
    if (!fs.existsSync(filePath)) {
      const def = normalizeCustomPatchesConfig({});
      cacheMap.set(filePath, { checkedAt: now, mtimeMs: 0, value: def });
      return def;
    }
    const stat = fs.statSync(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      cached.checkedAt = now;
      return cached.value;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const normalized = normalizeCustomPatchesConfig(parsed);
    cacheMap.set(filePath, { checkedAt: now, mtimeMs: stat.mtimeMs, value: normalized });
    return normalized;
  } catch {
    const def = normalizeCustomPatchesConfig({});
    cacheMap.set(filePath, { checkedAt: now, mtimeMs: 0, value: def });
    return def;
  }
}

export function saveCustomPatchesConfig(dataDir = '', patch = {}) {
  const filePath = resolveCustomPatchesPath(dataDir);
  const current = loadCustomPatchesConfig(dataDir);
  const merged = normalizeCustomPatchesConfig({
    nai: { ...current.nai, ...(patch?.nai && typeof patch.nai === 'object' ? patch.nai : {}) },
    breezeVoice: { ...current.breezeVoice, ...(patch?.breezeVoice && typeof patch.breezeVoice === 'object' ? patch.breezeVoice : {}) },
    breezeAccounts: Array.isArray(patch?.breezeAccounts)
      ? normalizeBreezeAccounts(patch.breezeAccounts, current.breezeAccounts)
      : current.breezeAccounts,
    breezeDailyReminder: {
      ...current.breezeDailyReminder,
      ...(patch?.breezeDailyReminder && typeof patch.breezeDailyReminder === 'object' ? patch.breezeDailyReminder : {}),
    },
    ownerImageGuard: { ...current.ownerImageGuard, ...(patch?.ownerImageGuard && typeof patch.ownerImageGuard === 'object' ? patch.ownerImageGuard : {}) },
    readOnlyPolicyBypass: { ...current.readOnlyPolicyBypass, ...(patch?.readOnlyPolicyBypass && typeof patch.readOnlyPolicyBypass === 'object' ? patch.readOnlyPolicyBypass : {}) },
    portWatchdog: { ...current.portWatchdog, ...(patch?.portWatchdog && typeof patch.portWatchdog === 'object' ? patch.portWatchdog : {}) },
    localTtsLauncher: normalizeLocalTtsLauncherConfig(patch?.localTtsLauncher, current.localTtsLauncher),
  });
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
  const stat = fs.statSync(filePath);
  cacheMap.set(filePath, { checkedAt: Date.now(), mtimeMs: stat.mtimeMs, value: merged });
  return merged;
}

export function readNaiConfigSummary(dataDir = '') {
  const cfgPath = resolveNaiConfigPath(resolveCustomPatchesDataDir(dataDir));
  if (!fs.existsSync(cfgPath)) {
    return {
      exists: false,
      enabled: false,
      hasToken: false,
      baseUrl: 'https://nai.sta1n.cn',
      model: 'nai-diffusion-4-5-full',
      sampler: 'k_dpmpp_2m_sde',
      steps: 28,
      scale: 6,
      size: '832x1216',
      artistPrompt: '',
      appearancePrompt: '',
      qualityPrompt: '',
      negativePrompt: '',
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const token = String(raw?.token || '').trim();
    return {
      exists: true,
      enabled: raw?.enabled !== false,
      hasToken: Boolean(token),
      tokenHint: token ? `${token.slice(0, 4)}…${token.slice(-4)}` : '',
      baseUrl: String(raw?.baseUrl || 'https://nai.sta1n.cn').trim(),
      model: String(raw?.model || 'nai-diffusion-4-5-full').trim(),
      sampler: String(raw?.sampler || 'k_dpmpp_2m_sde').trim(),
      steps: Number(raw?.steps || 28),
      scale: Number(raw?.scale ?? 6),
      size: String(raw?.size || '832x1216').trim(),
      artistPrompt: String(raw?.artistPrompt || '').trim(),
      appearancePrompt: String(raw?.appearancePrompt || '').trim(),
      qualityPrompt: String(raw?.qualityPrompt || '').trim(),
      negativePrompt: String(raw?.negativePrompt || '').trim(),
    };
  } catch {
    return { exists: true, enabled: false, hasToken: false, error: 'nai-config.json 解析失败' };
  }
}

export function saveNaiConfigPatch(dataDir = '', patch = {}) {
  const cfgPath = resolveNaiConfigPath(resolveCustomPatchesDataDir(dataDir));
  let existing = {};
  try {
    if (fs.existsSync(cfgPath)) {
      existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
    }
  } catch {}
  const next = { ...existing };
  if (patch.enabled !== undefined) next.enabled = patch.enabled !== false;
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) next.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.token === 'string' && patch.token.trim()) next.token = patch.token.trim();
  if (typeof patch.model === 'string' && patch.model.trim()) next.model = patch.model.trim();
  if (typeof patch.sampler === 'string' && patch.sampler.trim()) next.sampler = patch.sampler.trim();
  if (typeof patch.size === 'string' && patch.size.trim()) next.size = patch.size.trim();
  if (Number.isFinite(Number(patch.steps))) next.steps = Math.min(50, Math.max(10, Math.round(Number(patch.steps))));
  if (Number.isFinite(Number(patch.scale))) next.scale = Math.min(15, Math.max(1, Number(patch.scale)));
  if (typeof patch.artistPrompt === 'string') next.artistPrompt = patch.artistPrompt.trim();
  if (typeof patch.appearancePrompt === 'string') next.appearancePrompt = patch.appearancePrompt.trim();
  if (typeof patch.qualityPrompt === 'string') next.qualityPrompt = patch.qualityPrompt.trim();
  if (typeof patch.negativePrompt === 'string') next.negativePrompt = patch.negativePrompt.trim();

  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  const tmpPath = `${cfgPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, cfgPath);
  return readNaiConfigSummary(dataDir);
}

export function readBananaPromptStatus(dataDir = '') {
  const base = resolveCustomPatchesDataDir(dataDir);
  const candidates = [
    path.join(base, 'roles', 'banana-prompt.md'),
    path.join(base, 'banana-prompt.md'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8').trim();
        return { exists: true, path: p, length: content.length, content };
      } catch {}
    }
  }
  return { exists: false, path: candidates[0], length: 0, content: '' };
}

export function listRoleRefImages(dataDir = '') {
  const base = resolveCustomPatchesDataDir(dataDir);
  const dir = path.join(base, 'roles', 'ref-images');
  if (!fs.existsSync(dir)) return { dir, count: 0, files: [] };
  try {
    const files = fs.readdirSync(dir)
      .filter((f) => /\.(?:png|jpe?g|webp|gif)$/i.test(f))
      .slice(0, 30);
    return { dir, count: files.length, files };
  } catch {
    return { dir, count: 0, files: [] };
  }
}

export function stripSubtitlePunctuation(text) {
  return String(text ?? '')
    .replace(/[。，、！？；：…—～·,.!?;:~"'“”‘’《》【】（）()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findWindowsBrowserExe(browser) {
  if (process.platform !== 'win32') return '';
  const localApp = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = browser === 'edge'
    ? [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ]
    : [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) return exe;
  }
  return '';
}

export function scanLocalBrowserProfiles() {
  const results = [];
  if (process.platform !== 'win32') return results;
  const localApp = process.env.LOCALAPPDATA || '';
  if (!localApp) return results;
  const targets = [
    { browser: 'chrome', browserName: 'Chrome', localState: path.join(localApp, 'Google', 'Chrome', 'User Data', 'Local State') },
    { browser: 'edge', browserName: 'Edge', localState: path.join(localApp, 'Microsoft', 'Edge', 'User Data', 'Local State') },
  ];
  for (const t of targets) {
    if (!fs.existsSync(t.localState)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(t.localState, 'utf8'));
      const cache = json?.profile?.info_cache;
      if (!cache || typeof cache !== 'object') continue;
      for (const [dirName, info] of Object.entries(cache)) {
        if (!dirName || !info || typeof info !== 'object') continue;
        const name = String(info.name || info.gaia_name || dirName).trim();
        const email = String(info.user_name || '').trim();
        const displayName = email ? `${t.browserName} · ${name} (${email})` : `${t.browserName} · ${name} (${dirName})`;
        results.push({
          browser: t.browser,
          browserName: t.browserName,
          profileDir: dirName,
          name,
          email,
          displayName,
        });
      }
    } catch {}
  }
  return results;
}

export function launchBreezeClaimWindows(accounts = [], rawUrl = DEFAULT_BREEZE_CLAIM_URL) {
  const url = sanitizeBreezeClaimUrl(rawUrl);
  const list = Array.isArray(accounts) && accounts.length > 0
    ? accounts
    : [{ id: '_default', label: '默认浏览器', browser: 'default', profileDir: '' }];
  const opened = [];
  for (const acc of list.slice(0, 8)) {
    const browser = acc?.browser === 'edge' ? 'edge' : (acc?.browser === 'chrome' ? 'chrome' : 'default');
    const profileDir = String(acc?.profileDir || '').trim().replace(/["'`|;&<>]/g, '');
    const exe = browser !== 'default' ? findWindowsBrowserExe(browser) : '';
    try {
      if (exe) {
        const args = [];
        if (profileDir) args.push(`--profile-directory=${profileDir}`);
        args.push('--new-window', url);
        const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
        child.unref();
        opened.push({ id: acc.id || '', label: acc.label || '', mode: `${browser}:${profileDir || 'default'}` });
      } else if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        opened.push({ id: acc.id || '', label: acc.label || '', mode: 'system-default' });
      }
    } catch (err) {
      opened.push({ id: acc.id || '', label: acc.label || '', error: err?.message ?? String(err) });
    }
  }
  return { url, opened };
}
