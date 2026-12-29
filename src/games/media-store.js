/**
 * 小游戏脱敏头像缓存与网易云全桌同步 BGM 媒体库 (src/games/media-store.js)
 *
 * 隐私与性能契约：
 * 1. 所有玩家/好友/AI 头像均落地至本地缓存目录并分配加盐随机文件名 `/assets/avatar/<id>`，
 *    公网 URL 绝不出现任何明文 QQ 号或本地文件路径；
 * 2. 网易云歌单音频由本机按标准 128k MP3 拉取并缓存在本地（LRU 最多 20 首），
 *    通过受管游戏端口同源 `/assets/bgm/<file>` 下发，绝不暴露网易云 Cookie 或本机 IP；
 * 3. BGM 纯粹在玩家浏览器 `<audio>` 播放，0 音频传给 AI，0 额外 token 消耗。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { encryptWeapi } from '../ncm-together.js';

const NCM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_AVATAR_BYTES = 512 * 1024;
const MAX_BGM_BYTES = 18 * 1024 * 1024;
const MAX_BGM_CACHE_FILES = 20;
const SAFE_FILE_RE = /^[a-z0-9_-]{6,64}\.(?:png|jpe?g|webp|gif|mp3|ogg|m4a|wav)$/i;

export function detectImageExt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return '.gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return '';
}

export function extractNcmPlaylistId(input = '') {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^\d{5,15}$/.test(s)) return s;
  const m1 = /[?&]id=(\d{5,15})/i.exec(s);
  if (m1) return m1[1];
  const m2 = /playlist\/(\d{5,15})/i.exec(s);
  if (m2) return m2[1];
  return '';
}

export function createGameMediaStore({
  ROOT,
  getNcmTogether = () => null,
  getContactsCache = () => null,
  getBot = () => null,
  getOwnerQQ = () => '',
  fetchImpl = fetch,
  log = () => {},
} = {}) {
  const stateDir = path.join(String(ROOT || ''), 'state');
  const avatarDir = path.join(stateDir, 'games-avatars');
  const bgmRootDir = path.join(stateDir, 'games-bgm');
  const bgmCacheDir = path.join(bgmRootDir, 'cache');
  const bgmCustomDir = path.join(bgmRootDir, 'custom');
  const bgmStatePath = path.join(bgmRootDir, 'playlist.json');
  const avatarSalt = crypto.randomBytes(16).toString('hex');

  try {
    fs.mkdirSync(avatarDir, { recursive: true });
    fs.mkdirSync(bgmCacheDir, { recursive: true });
    fs.mkdirSync(bgmCustomDir, { recursive: true });
  } catch {}

  // ── 1. 头像脱敏缓存 ──────────────────────────────────────────────────────────
  function saveAvatarBuffer(buf, stableKey = '') {
    if (!Buffer.isBuffer(buf) || buf.length < 32 || buf.length > MAX_AVATAR_BYTES) {
      throw new Error('头像文件大小须在 32B ~ 512KB 之间');
    }
    const ext = detectImageExt(buf);
    if (!ext) {
      throw new Error('仅支持 PNG / JPG / WEBP / GIF 图片格式');
    }
    fs.mkdirSync(avatarDir, { recursive: true });
    const hash = stableKey
      ? crypto.createHash('sha256').update(`${avatarSalt}:${stableKey}`).digest('hex').slice(0, 16)
      : crypto.randomBytes(10).toString('hex');
    const fileName = `av_${hash}${ext}`;
    const fullPath = path.join(avatarDir, fileName);
    fs.writeFileSync(fullPath, buf);
    return {
      fileName,
      filePath: fullPath,
      avatarUrl: `/assets/avatar/${fileName}`,
    };
  }

  function saveAvatarFromFile(srcPath) {
    const clean = String(srcPath || '').trim();
    if (!clean || !fs.existsSync(clean)) return null;
    try {
      const buf = fs.readFileSync(clean);
      return saveAvatarBuffer(buf, `file:${path.resolve(clean)}:${buf.length}`);
    } catch {
      return null;
    }
  }

  function saveUploadedAvatar({ dataUrl = '', base64 = '' } = {}) {
    const raw = String(dataUrl || base64 || '').trim();
    if (!raw) throw new Error('图片数据为空');
    const b64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
    const buf = Buffer.from(b64, 'base64');
    return saveAvatarBuffer(buf);
  }

  async function fetchQqAvatar(rawQq) {
    const qq = String(rawQq || '').trim();
    if (!/^\d{5,15}$/.test(qq)) {
      throw new Error('请输入 5–15 位有效 QQ 号');
    }
    const url = `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=640`;
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': NCM_UA },
    });
    if (!res.ok) throw new Error(`拉取 QQ 头像失败 (HTTP ${res.status})`);
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    return saveAvatarBuffer(buf, `qq:${qq}`);
  }

  async function fetchOwnerQqProfile({ customQq = '' } = {}) {
    const qq = String(customQq || getOwnerQQ() || '').trim();
    if (!/^\d{5,15}$/.test(qq)) {
      return { ok: false, error: '尚未配置 ownerQQ，请先在输入框填写 QQ 号' };
    }
    let nickname = '';
    try {
      const cc = getContactsCache?.();
      if (cc?.friendMap instanceof Map) {
        const hit = cc.friendMap.get(qq);
        nickname = typeof hit === 'string' ? hit : String(hit?.nickname || hit?.remark || hit?.name || '');
      }
      if (!nickname && Array.isArray(cc?.friends)) {
        const f = cc.friends.find((x) => String(x?.user_id ?? x?.uin ?? x?.id ?? '') === qq);
        nickname = String(f?.nickname || f?.remark || f?.name || '');
      }
    } catch {}
    if (!nickname) {
      try {
        const bot = getBot?.();
        if (bot && typeof bot.callApi === 'function') {
          const info = await bot.callApi('get_stranger_info', { user_id: Number(qq) }, 4000).catch(() => null);
          nickname = String(info?.data?.nickname || info?.nickname || '').trim();
        }
      } catch {}
    }
    let avatarRes = null;
    try {
      avatarRes = await fetchQqAvatar(qq);
    } catch (err) {
      return { ok: false, error: err?.message || '拉取 QQ 头像失败' };
    }
    return {
      ok: true,
      qq,
      nickname: nickname.slice(0, 12),
      avatarUrl: avatarRes.avatarUrl,
      avatarFile: avatarRes.fileName,
    };
  }

  // ── 2. 网易云歌单解析 + 本地自定义 MP3 + 全桌同步 BGM 状态 ─────────────────────
  function loadSavedBgmState() {
    try {
      if (fs.existsSync(bgmStatePath)) {
        const parsed = JSON.parse(fs.readFileSync(bgmStatePath, 'utf8'));
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {
      enabled: false,
      playlistId: '',
      playlistName: '',
      tracks: [],
      trackIndex: 0,
      playing: false,
      startedAt: 0,
      pausedAtSec: 0,
      audioUrl: '',
      updatedBy: '',
    };
  }

  let bgm = loadSavedBgmState();
  let lastBgmActionAt = 0;

  function persistBgmMeta() {
    try {
      fs.mkdirSync(bgmRootDir, { recursive: true });
      const snap = {
        enabled: Boolean(bgm.enabled),
        playlistId: String(bgm.playlistId || ''),
        playlistName: String(bgm.playlistName || ''),
        tracks: Array.isArray(bgm.tracks) ? bgm.tracks.slice(0, 80) : [],
        trackIndex: Math.max(0, Math.trunc(Number(bgm.trackIndex) || 0)),
      };
      const tmp = `${bgmStatePath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(snap, null, 2), 'utf8');
      fs.renameSync(tmp, bgmStatePath);
    } catch {}
  }

  function getNcmCookie() {
    try {
      const ncm = getNcmTogether?.();
      return String(ncm?.getState?.()?.cookie || '').trim();
    } catch {
      return '';
    }
  }

  async function ncmWeapiPost(endpoint, payload = {}, timeoutMs = 15_000) {
    const cookie = getNcmCookie();
    const csrfM = /(?:^|;\s*)__csrf=([^;]+)/.exec(cookie);
    const bodyObj = { ...payload, ...(csrfM ? { csrf_token: csrfM[1] } : {}) };
    const enc = encryptWeapi(bodyObj);
    const form = new URLSearchParams({ params: enc.params, encSecKey: enc.encSecKey }).toString();
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': NCM_UA,
      Referer: 'https://music.163.com/',
      Origin: 'https://music.163.com',
      ...(cookie ? { Cookie: cookie } : {}),
    };
    const res = await fetchImpl(`https://music.163.com${endpoint}`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data };
  }

  function scanCustomLocalTracks() {
    const out = [];
    try {
      fs.mkdirSync(bgmCustomDir, { recursive: true });
      const files = fs.readdirSync(bgmCustomDir);
      for (const name of files) {
        if (!/\.(?:mp3|ogg|m4a|wav)$/i.test(name)) continue;
        const full = path.join(bgmCustomDir, name);
        const st = fs.statSync(full);
        if (!st.isFile() || st.size < 1024 || st.size > MAX_BGM_BYTES) continue;
        const ext = path.extname(name).toLowerCase();
        const baseTitle = path.basename(name, ext).slice(0, 48);
        const safeHash = crypto.createHash('sha256').update(`local:${name}:${st.size}`).digest('hex').slice(0, 14);
        const cacheName = `bgm_local_${safeHash}${ext}`;
        const cachePath = path.join(bgmCacheDir, cacheName);
        if (!fs.existsSync(cachePath)) {
          fs.copyFileSync(full, cachePath);
        }
        out.push({
          id: `local:${safeHash}`,
          source: 'local',
          title: baseTitle,
          artist: '本地音乐',
          durationSec: 0,
          cacheFile: cacheName,
          unplayable: false,
        });
      }
    } catch {}
    return out;
  }

  async function importNcmPlaylist(rawInput = '') {
    const pid = extractNcmPlaylistId(rawInput);
    if (!pid) {
      return { ok: false, error: '请输入有效的网易云歌单链接或纯数字歌单 ID' };
    }
    let detailRes;
    try {
      detailRes = await ncmWeapiPost('/weapi/v6/playlist/detail', { id: pid, n: 100, s: 0 });
    } catch (err) {
      return { ok: false, error: `请求网易云歌单失败: ${err?.message || err}` };
    }
    const pl = detailRes?.data?.playlist;
    if (!pl) {
      return { ok: false, error: detailRes?.data?.message || '未找到该歌单（若是私密歌单，请先在「网易云接入」扫码登录）' };
    }

    const rawTracks = Array.isArray(pl.tracks) ? pl.tracks : [];
    const trackIds = Array.isArray(pl.trackIds) ? pl.trackIds : [];
    const resolved = rawTracks.map((t) => ({
      id: `ncm:${t.id}`,
      songId: String(t.id),
      source: 'ncm',
      title: String(t.name || '未知曲目').slice(0, 48),
      artist: (Array.isArray(t.ar) ? t.ar : (Array.isArray(t.artists) ? t.artists : []))
        .map((a) => a?.name)
        .filter(Boolean)
        .join(' / ')
        .slice(0, 36) || '未知歌手',
      durationSec: Math.round((Number(t.dt || t.duration || 0)) / 1000),
      unplayable: false,
    }));

    if (trackIds.length > resolved.length && resolved.length < 60) {
      const existing = new Set(resolved.map((x) => x.songId));
      const missingIds = trackIds
        .map((x) => String(x?.id || ''))
        .filter((id) => id && !existing.has(id))
        .slice(0, 60 - resolved.length);
      if (missingIds.length > 0) {
        try {
          const extraRes = await ncmWeapiPost('/weapi/v3/song/detail', {
            c: JSON.stringify(missingIds.map((id) => ({ id: Number(id) }))),
          });
          const songs = Array.isArray(extraRes?.data?.songs) ? extraRes.data.songs : [];
          for (const t of songs) {
            resolved.push({
              id: `ncm:${t.id}`,
              songId: String(t.id),
              source: 'ncm',
              title: String(t.name || '未知曲目').slice(0, 48),
              artist: (Array.isArray(t.ar) ? t.ar : []).map((a) => a?.name).filter(Boolean).join(' / ').slice(0, 36) || '未知歌手',
              durationSec: Math.round((Number(t.dt || 0)) / 1000),
              unplayable: false,
            });
          }
        } catch {}
      }
    }

    const localTracks = scanCustomLocalTracks();
    const merged = [...resolved.slice(0, 60), ...localTracks];
    if (!merged.length) {
      return { ok: false, error: '该歌单里没有可导入的歌曲' };
    }

    bgm.playlistId = pid;
    bgm.playlistName = String(pl.name || `网易云歌单 #${pid}`).slice(0, 48);
    bgm.tracks = merged;
    bgm.trackIndex = 0;
    bgm.enabled = true;
    bgm.playing = false;
    bgm.pausedAtSec = 0;
    bgm.startedAt = 0;
    bgm.audioUrl = '';
    persistBgmMeta();
    log(`[games/bgm] 已导入网易云歌单「${bgm.playlistName}」共 ${merged.length} 首（含本地 ${localTracks.length} 首）`);
    return {
      ok: true,
      playlistName: bgm.playlistName,
      totalTracks: merged.length,
      ncmLoggedIn: Boolean(getNcmCookie()),
    };
  }

  function rescanLocalBgm() {
    const locals = scanCustomLocalTracks();
    const ncmOnly = (Array.isArray(bgm.tracks) ? bgm.tracks : []).filter((t) => t.source === 'ncm');
    bgm.tracks = [...ncmOnly, ...locals];
    if (bgm.trackIndex >= bgm.tracks.length) bgm.trackIndex = 0;
    if (bgm.tracks.length > 0 && !bgm.playlistName) bgm.playlistName = '本地牌桌歌单';
    persistBgmMeta();
    return { ok: true, localCount: locals.length, totalTracks: bgm.tracks.length };
  }

  function pruneBgmCache() {
    try {
      const files = fs.readdirSync(bgmCacheDir)
        .filter((f) => f.startsWith('bgm_ncm_'))
        .map((f) => {
          const full = path.join(bgmCacheDir, f);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const old of files.slice(MAX_BGM_CACHE_FILES)) {
        try { fs.unlinkSync(old.full); } catch {}
      }
    } catch {}
  }

  async function ensureTrackCached(track) {
    if (!track) return null;
    if (track.source === 'local' && track.cacheFile) {
      const full = path.join(bgmCacheDir, track.cacheFile);
      if (fs.existsSync(full)) return `/assets/bgm/${track.cacheFile}`;
      return null;
    }
    if (track.source === 'ncm' && track.songId) {
      const safeHash = crypto.createHash('sha256').update(`${avatarSalt}:ncm:${track.songId}`).digest('hex').slice(0, 14);
      const cacheFile = `bgm_ncm_${safeHash}.mp3`;
      const full = path.join(bgmCacheDir, cacheFile);
      if (fs.existsSync(full) && fs.statSync(full).size > 4096) {
        track.cacheFile = cacheFile;
        return `/assets/bgm/${cacheFile}`;
      }
      const urlRes = await ncmWeapiPost('/weapi/song/enhance/player/url/v1', {
        ids: JSON.stringify([Number(track.songId)]),
        level: 'standard',
        encodeType: 'mp3',
      });
      const item = Array.isArray(urlRes?.data?.data) ? urlRes.data.data[0] : null;
      const audioUrl = String(item?.url || '').trim();
      const isTrial = Boolean(item?.freeTrialInfo && (Number(item.freeTrialInfo.end) || 0) > 0);
      if (!audioUrl || isTrial) {
        track.unplayable = true;
        track.skipReason = isTrial ? 'VIP 试听受限已自动跳过' : '暂无版权/无法播放';
        return null;
      }
      const audioRes = await fetchImpl(audioUrl, {
        signal: AbortSignal.timeout(25_000),
        headers: { 'User-Agent': NCM_UA, Referer: 'https://music.163.com/' },
      });
      if (!audioRes.ok) {
        track.unplayable = true;
        return null;
      }
      const ab = await audioRes.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length < 4096 || buf.length > MAX_BGM_BYTES) {
        track.unplayable = true;
        return null;
      }
      fs.mkdirSync(bgmCacheDir, { recursive: true });
      fs.writeFileSync(full, buf);
      pruneBgmCache();
      track.cacheFile = cacheFile;
      track.unplayable = false;
      return `/assets/bgm/${cacheFile}`;
    }
    return null;
  }

  function getPublicBgmState() {
    const list = Array.isArray(bgm.tracks) ? bgm.tracks : [];
    const cur = list[bgm.trackIndex] || null;
    return {
      enabled: Boolean(bgm.enabled && list.length > 0),
      playing: Boolean(bgm.enabled && bgm.playing && bgm.audioUrl),
      trackIndex: bgm.trackIndex,
      trackId: cur?.id || '',
      title: cur?.title || '暂无曲目',
      artist: cur?.artist || '',
      audioUrl: bgm.audioUrl || '',
      durationSec: Number(cur?.durationSec || 0),
      startedAt: Number(bgm.startedAt || 0),
      pausedAtSec: Number(bgm.pausedAtSec || 0),
      totalTracks: list.length,
      playlistName: bgm.playlistName || '',
      updatedBy: bgm.updatedBy || '',
      ncmLoggedIn: Boolean(getNcmCookie()),
      tracks: list.slice(0, 60).map((t, i) => ({
        index: i,
        title: String(t.title || '未知曲目').slice(0, 48),
        artist: String(t.artist || '').slice(0, 36),
        source: t.source === 'local' ? 'local' : 'ncm',
        unplayable: Boolean(t.unplayable),
      })),
    };
  }

  async function selectAndPrepareTrack(startIdx, { step = 1, autoPlay = true, updatedBy = '' } = {}) {
    const list = Array.isArray(bgm.tracks) ? bgm.tracks : [];
    if (!list.length) {
      bgm.playing = false;
      bgm.audioUrl = '';
      return { ok: false, error: '歌单为空，请先导入网易云歌单或添加本地 MP3', bgm: getPublicBgmState() };
    }
    const maxTries = Math.min(list.length, 10);
    let idx = ((Math.trunc(Number(startIdx) || 0) % list.length) + list.length) % list.length;
    for (let attempt = 0; attempt < maxTries; attempt++) {
      const candidate = list[idx];
      const audioUrl = await ensureTrackCached(candidate).catch(() => null);
      if (audioUrl) {
        bgm.trackIndex = idx;
        bgm.audioUrl = audioUrl;
        bgm.enabled = true;
        bgm.playing = Boolean(autoPlay);
        bgm.pausedAtSec = 0;
        bgm.startedAt = autoPlay ? Date.now() : 0;
        bgm.updatedBy = String(updatedBy || '').slice(0, 16);
        persistBgmMeta();
        return { ok: true, bgm: getPublicBgmState() };
      }
      idx = ((idx + (step >= 0 ? 1 : -1)) % list.length + list.length) % list.length;
    }
    bgm.playing = false;
    bgm.audioUrl = '';
    return {
      ok: false,
      error: '连续多首歌曲为 VIP 试听受限或无版权，请换公开可播歌单、在「网易云接入」登会员号或放入本地 MP3',
      bgm: getPublicBgmState(),
    };
  }

  async function controlBgm({ action = 'toggle', index = undefined, enabled = undefined, updatedBy = '', fromPublic = false } = {}) {
    const now = Date.now();
    if (fromPublic && action !== 'sync' && now - lastBgmActionAt < 1200) {
      return { ok: true, throttled: true, bgm: getPublicBgmState() };
    }
    if (action !== 'sync') lastBgmActionAt = now;

    if (typeof enabled === 'boolean') {
      bgm.enabled = enabled;
      if (!enabled) {
        bgm.playing = false;
        bgm.pausedAtSec = 0;
        bgm.startedAt = 0;
        persistBgmMeta();
        return { ok: true, bgm: getPublicBgmState() };
      }
      if (!bgm.audioUrl && bgm.tracks.length > 0) {
        return selectAndPrepareTrack(bgm.trackIndex, { step: 1, autoPlay: true, updatedBy });
      }
      persistBgmMeta();
      return { ok: true, bgm: getPublicBgmState() };
    }

    const list = Array.isArray(bgm.tracks) ? bgm.tracks : [];
    if (!list.length) {
      return { ok: false, error: '当前未导入歌单', bgm: getPublicBgmState() };
    }

    if (action === 'sync') {
      if (bgm.enabled && !bgm.audioUrl && bgm.playing) {
        return selectAndPrepareTrack(bgm.trackIndex, { step: 1, autoPlay: true, updatedBy });
      }
      return { ok: true, bgm: getPublicBgmState() };
    }
    if (action === 'select' && index !== undefined) {
      return selectAndPrepareTrack(Number(index), { step: 1, autoPlay: true, updatedBy });
    }
    if (action === 'next') {
      return selectAndPrepareTrack(bgm.trackIndex + 1, { step: 1, autoPlay: true, updatedBy });
    }
    if (action === 'prev') {
      return selectAndPrepareTrack(bgm.trackIndex - 1, { step: -1, autoPlay: true, updatedBy });
    }
    if (action === 'toggle') {
      if (!bgm.enabled || !bgm.audioUrl) {
        return selectAndPrepareTrack(bgm.trackIndex, { step: 1, autoPlay: true, updatedBy });
      }
      if (bgm.playing) {
        const elapsed = bgm.startedAt > 0 ? Math.max(0, (now - bgm.startedAt) / 1000) : bgm.pausedAtSec;
        bgm.playing = false;
        bgm.pausedAtSec = elapsed;
        bgm.startedAt = 0;
      } else {
        bgm.playing = true;
        bgm.startedAt = now - Math.round((bgm.pausedAtSec || 0) * 1000);
      }
      bgm.updatedBy = String(updatedBy || '').slice(0, 16);
      return { ok: true, bgm: getPublicBgmState() };
    }
    return { ok: true, bgm: getPublicBgmState() };
  }

  function getAdminBgmSnapshot() {
    return {
      ...getPublicBgmState(),
      playlistId: bgm.playlistId || '',
      ncmLoggedIn: Boolean(getNcmCookie()),
      customDirPath: bgmCustomDir,
      tracks: (Array.isArray(bgm.tracks) ? bgm.tracks : []).map((t, i) => ({
        index: i,
        id: t.id,
        source: t.source,
        title: t.title,
        artist: t.artist,
        durationSec: t.durationSec || 0,
        unplayable: Boolean(t.unplayable),
        skipReason: t.skipReason || '',
      })),
    };
  }

  return {
    avatarDir,
    bgmCacheDir,
    bgmCustomDir,
    SAFE_FILE_RE,
    saveAvatarBuffer,
    saveAvatarFromFile,
    saveUploadedAvatar,
    fetchQqAvatar,
    fetchOwnerQqProfile,
    importNcmPlaylist,
    rescanLocalBgm,
    controlBgm,
    getPublicBgmState,
    getAdminBgmSnapshot,
  };
}
