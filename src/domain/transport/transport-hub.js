/**
 * L2 传输通道路由中枢 (src/domain/transport/transport-hub.js)
 *
 * 零向上业务依赖的通道端点与平台路由真相源：
 * - 从 `ContactsAndSessionRunner` 剥离 `resolveSessionPlatform / isWechatKey / getBotForKey / getBotForMedia`，
 *   斩断 MediaPipeline / BurstAndV2Sender / VoiceAndMusic / StickerLibrary / SendChain / WakeHelpers 等 10+ 条回指巨环边。
 * - 统一托管 QQ OneBot / WeChat OneBot / Launcher / PortWatchdog / ConsoleServer 引用与连接健康状态。
 */
import {
  parsePlatformKey,
  makePlatformKey,
  resolveLegacyBareKey,
} from '../../platform-key.js';

export function createTransportHub({
  sessionTransportMap = new Map(),
  qqEntityIds = { groups: new Set(), friends: new Set() },
  wechatEntityIds = { groups: new Set(), friends: new Set() },
  onebotHealth = null,
  wechatHealth = null,
} = {}) {
  let bot = null;
  let wechatBot = null;
  let wechatLauncher = null;
  let onebotLauncher = null;
  let onebotPortWatchdog = null;
  let consoleServerRef = null;

  const obHealth = onebotHealth || {
    connected: false,
    lastPacketAt: 0,
    lastPacketKind: '',
    accountOnline: null,
    good: null,
    goodSource: '',
    goodError: '',
    goodCheckedAt: 0,
    degraded: false,
    reason: '',
  };

  const wxHealth = wechatHealth || {
    connected: false,
    accountOnline: null,
    selfId: '',
    nickname: '',
    lastPacketAt: 0,
    lastError: '',
  };

  function resolveSessionPlatform(key) {
    const k = String(key || '').trim();
    const parsed = parsePlatformKey(k);
    if (!parsed) return { ok: false, status: 'invalid', platform: '', key: null, parsed: null };
    if (parsed.explicit) {
      return { ok: true, status: 'explicit', platform: parsed.platform, key: parsed.key, parsed };
    }
    const mapped = sessionTransportMap.get(k);
    if (mapped === 'qq' || mapped === 'wechat') {
      const oppositeHas = mapped === 'qq'
        ? (parsed.kind === 'group' ? wechatEntityIds.groups.has(parsed.id) : wechatEntityIds.friends.has(parsed.id))
        : (parsed.kind === 'group' ? qqEntityIds.groups.has(parsed.id) : qqEntityIds.friends.has(parsed.id));
      if (!oppositeHas) {
        return { ok: true, status: 'mapped', platform: mapped, key: makePlatformKey(mapped, parsed.kind, parsed.id), parsed };
      }
      return { ok: false, status: 'ambiguous', platform: '', key: null, parsed };
    }
    return resolveLegacyBareKey(k, {
      qqGroups: qqEntityIds.groups,
      qqFriends: qqEntityIds.friends,
      wechatGroups: wechatEntityIds.groups,
      wechatFriends: wechatEntityIds.friends,
    });
  }

  function isWechatKey(key) {
    const res = resolveSessionPlatform(key);
    return Boolean(res.ok && res.platform === 'wechat');
  }

  function getBotForKey(key) {
    const res = resolveSessionPlatform(key);
    if (!res.ok) {
      const err = new Error(`会话 key 缺少有效平台命名空间或存在双平台撞号，已拒绝路由: ${String(key ?? '')} (${res.status})`);
      err.statusCode = 400;
      throw err;
    }
    if (res.platform === 'wechat') {
      if (!wechatBot) {
        const err = new Error('微信通道未就绪，已拒绝回落到 QQ 通道');
        err.statusCode = 503;
        throw err;
      }
      return wechatBot;
    }
    return bot;
  }

  function getBotForMedia(media, opts) {
    const fileRef = String(media?.file || '');
    const hasSessionKey = Boolean(opts?.sessionKey && String(opts.sessionKey).trim());
    let resolved = null;
    if (hasSessionKey) {
      resolved = resolveSessionPlatform(opts.sessionKey);
      if (!resolved.ok) return null;
    }
    if (fileRef.startsWith('wximg_')) {
      if (resolved && resolved.platform !== 'wechat') return null;
      return wechatBot || null;
    }
    if (resolved) return resolved.platform === 'wechat' ? (wechatBot || null) : bot;
    return bot;
  }

  function isOnebotOnline() {
    return Boolean(obHealth.connected || bot?.isConnected);
  }

  function isWechatOnline() {
    return Boolean(wxHealth.connected || wechatBot?.isConnected);
  }

  return Object.freeze({
    sessionTransportMap,
    qqEntityIds,
    wechatEntityIds,
    onebotHealth: obHealth,
    wechatHealth: wxHealth,
    getBot: () => bot,
    setBot: (v) => { bot = v; },
    getWechatBot: () => wechatBot,
    setWechatBot: (v) => { wechatBot = v; },
    getWechatLauncher: () => wechatLauncher,
    setWechatLauncher: (v) => { wechatLauncher = v; },
    getOnebotLauncher: () => onebotLauncher,
    setOnebotLauncher: (v) => { onebotLauncher = v; },
    getOnebotPortWatchdog: () => onebotPortWatchdog,
    setOnebotPortWatchdog: (v) => { onebotPortWatchdog = v; },
    getConsoleServerRef: () => consoleServerRef,
    setConsoleServerRef: (v) => { consoleServerRef = v; },
    resolveSessionPlatform,
    isWechatKey,
    getBotForKey,
    getBotForMedia,
    isOnebotOnline,
    isWechatOnline,
  });
}
