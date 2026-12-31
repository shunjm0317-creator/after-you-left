/**
 * iPhone 快捷指令自动化 Webhook 接收器 (src/perception/mobile-webhook.js)
 *
 * 蓝图 §2.3 零越狱 iOS 感知方案：
 * - 路由：POST /api/perception/mobile/event（L6 独立白名单，X-Perception-Token 32 字节随机密钥鉴权，非法严格 401）
 * - 内置 30 次/分钟滑动窗口限流防刷
 * - 支持事件：app_open / app_close / focus_sleep_on / focus_sleep_off / charge_start / charge_stop / daily_summary
 * - 自动脱敏聚合进 world_end_device_usage_hourly(device_type='mobile')，并同步广播给 circadian 与 Scene Watch v2 跨端破功
 */
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';

export const MOBILE_EVENT_TYPES = Object.freeze([
  'app_open',
  'app_close',
  'focus_sleep_on',
  'focus_sleep_off',
  'charge_start',
  'charge_stop',
  'daily_summary',
]);

const VIDEO_APP_RE = /(?:抖音|douyin|tiktok|b站|bilibili|哔哩哔哩|youtube|小红书|rednote|快手|爱奇艺|优酷|腾讯视频|netflix|twitch)/i;
const SOCIAL_APP_RE = /(?:微信|wechat|qq|x$|twitter|微博|weibo|instagram|telegram|discord|贴吧|知乎|豆瓣)/i;
const GAME_APP_RE = /(?:王者|原神|崩坏|星穹|绝区零|金铲铲|铲铲|和平精英|英雄联盟|鸣潮|明日方舟|game|游戏|steam|switch)/i;
const MUSIC_APP_RE = /(?:网易云|cloudmusic|apple\s*music|spotify|qq音乐|酷狗|播客|podcast)/i;
const WORK_APP_RE = /(?:飞书|钉钉|企业微信|notion|obsidian|备忘录|notes|日历|mail|邮件|wps|slack|github)/i;

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const LAN_BODY_MAX_BYTES = 128 * 1024;
const VIRTUAL_IFACE_RE = /(?:loopback|vethernet|wsl|docker|vmware|virtualbox|vbox|hyper-v|clash|mihomo|sing-box|utun|tun\d*|tap\d*|tailscale|zerotier|hamachi|meta)/i;

export function generatePerceptionToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * 探测本机真实局域网 IPv4 地址（优先 Wi-Fi/以太网 192.168.x.x / 10.x.x.x / 172.16-31.x.x，
 * 过滤 Clash TUN 198.18.x.x 与链路本地 169.254.x.x，供 iPhone 快捷指令一键复制）。
 */
export function detectLanIpv4Addresses(ifacesInput = null) {
  const ifaces = ifacesInput || os.networkInterfaces() || {};
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!Array.isArray(list)) continue;
    const isVirtual = VIRTUAL_IFACE_RE.test(name);
    for (const info of list) {
      if (!info || info.internal) continue;
      const fam = info.family === 4 || info.family === 'IPv4';
      const ip = String(info.address || '').trim();
      if (!fam || !ip) continue;
      if (ip.startsWith('127.') || ip.startsWith('169.254.') || ip.startsWith('198.18.') || ip.startsWith('198.19.')) continue;
      let score = isVirtual ? 10 : 50;
      if (ip.startsWith('192.168.')) score += 40;
      else if (ip.startsWith('10.')) score += 30;
      else if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(ip)) score += 25;
      else if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) score += 15; // Tailscale CGNAT
      if (/(?:wi-?fi|wlan|无线|以太网|ethernet|en0|eth0)/i.test(name) && !isVirtual) score += 15;
      candidates.push({ ip, name, isVirtual, score });
    }
  }
  candidates.sort((a, b) => (b.score - a.score) || a.ip.localeCompare(b.ip));
  const seen = new Set();
  const ips = [];
  for (const c of candidates) {
    if (seen.has(c.ip)) continue;
    seen.add(c.ip);
    ips.push(c.ip);
  }
  return ips;
}

export function classifyMobileAppCategory(appName = '') {
  const s = String(appName || '').trim();
  if (!s) return 'other';
  if (GAME_APP_RE.test(s)) return 'game';
  if (VIDEO_APP_RE.test(s)) return 'video';
  if (SOCIAL_APP_RE.test(s)) return 'social';
  if (MUSIC_APP_RE.test(s)) return 'music';
  if (WORK_APP_RE.test(s)) return 'work';
  return 'other';
}

/**
 * 将手机打开的具体 App 精确映射为场景期望通道名，确保：
 * - 说「去刷会抖音」时手机开抖音映射为 'douyin'，0-Token 精准豁免不误抓；
 * - 说「晚安去睡」时 expectedChannels=[]，照样 100% 精准触发跨端晚安破功！
 */
export function resolveMobileCrossChannel(appName = '', category = '') {
  const s = String(appName || '').trim();
  if (/(?:抖音|douyin|tiktok)/i.test(s)) return 'douyin';
  if (/(?:b站|bilibili|哔哩哔哩)/i.test(s)) return 'bilibili';
  if (/(?:网易云|cloudmusic)/i.test(s)) return 'ncm';
  if (/(?:微信|wechat|weixin)/i.test(s)) return 'wechat_window';
  if (/^(?:qq|qqnt|tim)$/i.test(s)) return 'qq_window';
  const cat = String(category || classifyMobileAppCategory(s)).trim().toLowerCase();
  if (cat === 'game') return 'game';
  if (cat === 'video') return 'video';
  return 'mobile';
}

export function timingSafeTokenEqual(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (!sa || !sb) return false;
  const ba = Buffer.from(sa, 'utf8');
  const bb = Buffer.from(sb, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function createMobileWebhookHandler({
  getConfig = () => ({ enabled: false, token: '', feedCircadian: true, crossChannelSleepBust: true }),
  perceptionHub = null,
  onUsageDelta = () => {},
  onCircadianSignal = () => {},
  onCrossChannelActivity = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const reqTimestamps = [];
  const openAppStarts = new Map(); // normalizedApp -> tsMs

  // 独立局域网安全监听（仅开放 /api/perception/mobile/event 与 /ping，绝不暴露控制台管理路由！）
  let lanServer = null;
  let lanBoundPort = 0;
  let lanListening = false;
  let lanLastError = '';
  let lanDesiredPort = 0;

  function readLanJsonBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > LAN_BODY_MAX_BYTES) {
          reject(Object.assign(new Error('请求体过大（上限 128KB）'), { statusCode: 413 }));
          try { req.destroy(); } catch {}
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) { resolve({}); return; }
        try {
          const parsed = JSON.parse(raw);
          resolve(parsed && typeof parsed === 'object' ? parsed : {});
        } catch {
          reject(Object.assign(new Error('无效 JSON 请求体'), { statusCode: 400 }));
        }
      });
      req.on('error', (err) => reject(err));
    });
  }

  function sendLanJson(res, payload, status = 200) {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }

  async function stopLanServer() {
    const srv = lanServer;
    lanServer = null;
    lanListening = false;
    lanBoundPort = 0;
    lanDesiredPort = 0;
    if (!srv) return;
    await new Promise((resolve) => {
      try { srv.close(() => resolve()); } catch { resolve(); }
    });
  }

  async function startLanServer(portOverride = null) {
    const cfg = getConfig() || {};
    const targetPort = portOverride !== null
      ? Number(portOverride)
      : Math.max(1024, Math.min(65535, Math.round(Number(cfg.lanListenPort) || 3128)));
    if (lanServer && lanListening && lanDesiredPort === targetPort) {
      return getLanStatus();
    }
    await stopLanServer();
    lanDesiredPort = targetPort;
    lanLastError = '';

    const srv = http.createServer(async (req, res) => {
      let url;
      try {
        url = new URL(req.url || '/', 'http://localhost');
      } catch {
        sendLanJson(res, { ok: false, error: 'invalid_url' }, 400);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/perception/mobile/ping') {
        sendLanJson(res, { ok: true, service: 'mobile-webhook', enabled: Boolean((getConfig() || {}).enabled) }, 200);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/perception/mobile/event') {
        try {
          const body = await readLanJsonBody(req);
          const suppliedToken = String(
            req.headers['x-perception-token']
            ?? url.searchParams.get('token')
            ?? '',
          ).trim();
          const result = handleMobileEvent(body, { suppliedToken });
          sendLanJson(res, result, result.status || (result.ok ? 200 : 400));
        } catch (err) {
          sendLanJson(res, { ok: false, error: err?.message || 'bad_request' }, err?.statusCode || 400);
        }
        return;
      }
      // 物理阻断所有非 Webhook 路径，严防局域网触达管理台
      sendLanJson(res, { ok: false, error: 'not_found' }, 404);
    });

    lanServer = srv;
    await new Promise((resolve) => {
      srv.once('error', (err) => {
        lanListening = false;
        lanBoundPort = 0;
        lanLastError = err?.code === 'EADDRINUSE'
          ? `端口 ${targetPort} 已被占用，请在配置中更换局域网端口`
          : String(err?.message || err);
        log?.(`[mobile-webhook] 局域网安全监听启动失败 (0.0.0.0:${targetPort}): ${lanLastError}`);
        if (lanServer === srv) lanServer = null;
        resolve();
      });
      srv.listen(targetPort, '0.0.0.0', () => {
        const addr = srv.address();
        lanBoundPort = typeof addr === 'object' && addr ? Number(addr.port) : targetPort;
        lanListening = true;
        lanLastError = '';
        log?.(`[mobile-webhook] 已开启独立局域网安全监听 0.0.0.0:${lanBoundPort}（仅开放 /api/perception/mobile/event，控制台仍锁死 127.0.0.1）`);
        resolve();
      });
    });
    return getLanStatus();
  }

  async function syncLanServer() {
    const cfg = getConfig() || {};
    if (cfg.enabled && cfg.lanListenEnabled !== false) {
      return startLanServer();
    }
    await stopLanServer();
    return getLanStatus();
  }

  function getLanStatus(localConsolePort = 3120) {
    const cfg = getConfig() || {};
    const lanIps = detectLanIpv4Addresses();
    const activePort = lanListening && lanBoundPort ? lanBoundPort : (Number(cfg.lanListenPort) || 3128);
    const primaryIp = lanIps[0] || '';
    const recommendedUrl = (cfg.lanListenEnabled !== false && primaryIp)
      ? `http://${primaryIp}:${activePort}/api/perception/mobile/event`
      : (cfg.lanListenEnabled !== false
        ? `http://<电脑局域网IP>:${activePort}/api/perception/mobile/event`
        : `http://127.0.0.1:${localConsolePort}/api/perception/mobile/event`);
    return {
      lanListenEnabled: cfg.lanListenEnabled !== false,
      listening: lanListening,
      bindHost: '0.0.0.0',
      port: activePort,
      lanIps,
      primaryIp,
      recommendedUrl,
      localUrl: `http://127.0.0.1:${localConsolePort}/api/perception/mobile/event`,
      lastError: lanLastError,
    };
  }

  function checkRateLimit(nowMs) {
    const cutoff = nowMs - RATE_WINDOW_MS;
    while (reqTimestamps.length > 0 && reqTimestamps[0] < cutoff) {
      reqTimestamps.shift();
    }
    if (reqTimestamps.length >= RATE_MAX_PER_MIN) return false;
    reqTimestamps.push(nowMs);
    return true;
  }

  function verifyToken(suppliedToken) {
    const cfg = getConfig() || {};
    if (!cfg.enabled) return { ok: false, status: 403, error: 'iPhone 快捷指令感知未开启' };
    if (!cfg.token) return { ok: false, status: 401, error: '服务端尚未生成 X-Perception-Token' };
    if (!timingSafeTokenEqual(suppliedToken, cfg.token)) {
      return { ok: false, status: 401, error: '无效的 X-Perception-Token' };
    }
    return { ok: true };
  }

  function handleMobileEvent(body = {}, { suppliedToken = '', skipAuth = false } = {}) {
    const nowMs = now();
    if (!skipAuth) {
      const auth = verifyToken(suppliedToken);
      if (!auth.ok) return auth;
    }
    if (!checkRateLimit(nowMs)) {
      return { ok: false, status: 429, error: '请求过于频繁（上限 30 次/分钟）' };
    }

    const eventType = String(body?.event || body?.type || '').trim().toLowerCase();
    if (!MOBILE_EVENT_TYPES.includes(eventType)) {
      return { ok: false, status: 400, error: `不支持的事件类型: ${eventType || '(空)'}` };
    }

    const cfg = getConfig() || {};
    const appName = String(body?.app || body?.appName || '').trim().slice(0, 48);
    const category = String(body?.category || '').trim().toLowerCase() || classifyMobileAppCategory(appName);
    const durationSecRaw = Number(body?.durationSec ?? body?.duration_sec ?? 0);
    const explicitSec = Number.isFinite(durationSecRaw) && durationSecRaw > 0 ? Math.min(14_400, Math.round(durationSecRaw)) : 0;

    let recordedSec = 0;

    if (eventType === 'app_open' && appName) {
      openAppStarts.set(appName.toLowerCase(), nowMs);
      // 记 1 次切入与保底 30s 活跃（后续 app_close 补足真实时长）
      try {
        onUsageDelta({ deviceType: 'mobile', category, appKey: appName.toLowerCase(), deltaSec: 30, switchDelta: 1, nowMs });
        recordedSec = 30;
      } catch {}
    } else if (eventType === 'app_close' && appName) {
      const startAt = openAppStarts.get(appName.toLowerCase()) || 0;
      openAppStarts.delete(appName.toLowerCase());
      const calcSec = explicitSec || (startAt > 0 ? Math.min(7200, Math.max(0, Math.round((nowMs - startAt) / 1000) - 30)) : 0);
      if (calcSec > 0) {
        try {
          onUsageDelta({ deviceType: 'mobile', category, appKey: appName.toLowerCase(), deltaSec: calcSec, switchDelta: 0, nowMs });
          recordedSec = calcSec;
        } catch {}
      }
    } else if (eventType === 'daily_summary' && Array.isArray(body?.items)) {
      for (const item of body.items.slice(0, 30)) {
        const iApp = String(item?.app || item?.appName || '').trim().slice(0, 48);
        const iSec = Math.min(28_800, Math.max(0, Math.round(Number(item?.durationSec ?? item?.minutes * 60) || 0)));
        if (!iApp || iSec <= 0) continue;
        const iCat = String(item?.category || '').trim().toLowerCase() || classifyMobileAppCategory(iApp);
        try {
          onUsageDelta({ deviceType: 'mobile', category: iCat, appKey: iApp.toLowerCase(), deltaSec: iSec, switchDelta: 1, nowMs });
          recordedSec += iSec;
        } catch {}
      }
    }

    // 喂养 circadian 作息真相源
    if (cfg.feedCircadian !== false) {
      if (eventType === 'focus_sleep_on') {
        try { onCircadianSignal({ kind: 'sleep_focus_on', nowMs }); } catch {}
      } else if (eventType === 'focus_sleep_off') {
        try { onCircadianSignal({ kind: 'sleep_focus_off', nowMs }); } catch {}
      } else if (eventType === 'app_open') {
        try { onCircadianSignal({ kind: 'mobile_active', appName, category, nowMs }); } catch {}
      }
    }

    // 更新 perceptionHub 手机实时状态槽
    const mobileSnap = perceptionHub?.ingestMobileStateUpdate?.({
      eventType,
      appName,
      category,
      recordedSec,
    }, nowMs) || null;

    // 跨端晚安破功与失联联动：
    // - 显式晚安破功（含抖音/游戏/社交/听歌）立刻触发；
    // - 未报备失联 / 工作偏离带上 fromMobileAppOpen=true，交由 expectation-watch 60s 心跳按与电脑等标的停留防抖核验（避免 1 秒误点抓包）。
    let crossChannelResult = null;
    const mappedChannel = appName ? resolveMobileCrossChannel(appName, category) : 'mobile';
    if (cfg.crossChannelSleepBust !== false && eventType === 'app_open' && appName) {
      const isDistractOrMediaApp = category === 'video' || category === 'game' || category === 'social' || category === 'music';
      if (isDistractOrMediaApp) {
        try {
          crossChannelResult = onCrossChannelActivity({
            channel: mappedChannel,
            actionText: `在 iPhone 上打开了「${appName}」`,
            appName,
            category,
            fromMobileAppOpen: true,
            nowMs,
          });
        } catch (err) {
          log?.(`[mobile-webhook] 跨端联动异常: ${err?.message || err}`);
        }
      }
    }

    return {
      ok: true,
      status: 200,
      eventType,
      appName,
      category,
      mappedChannel,
      recordedSec,
      mobile: mobileSnap,
      crossChannelTriggered: Boolean(crossChannelResult?.triggered),
    };
  }

  return {
    verifyToken,
    handleMobileEvent,
    startLanServer,
    stopLanServer,
    syncLanServer,
    getLanStatus,
  };
}
