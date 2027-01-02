/**
 * X (Twitter) 推文链接真看图读取、私聊关注清单与猫猫自主刷 X 三合一模块
 * (src/perception/x-watch-and-reader.js)
 *
 * 工程铁律：
 * 1. 推文链接读取 (readTweetByUrl)：
 *    - 优先走代理轻接口 (api.fxtwitter.com) <1s 秒读正文/引用/原图；
 *    - 遇锁推、接口失败或需回复摘要时无缝回退专属 Chrome CDP (fetchTweetDetail)；
 *    - 附带图片（最多 4 张）严格下载落盘至合规沙盒 state/media-cache/img_<24hex>.jpg（无子目录），
 *      返回 filePath 供模型 read_file 原生真看图。
 * 2. 关注清单 (xWatchlist)：支持博主 (user) 与话题 (topic)，区分 normal（普通）与 focus（重点盯梢），上限 24 条。
 * 3. 猫猫自主刷 X (runAutonomousXSurf)：
 *    - 混合模式：先巡检最久未查的指定博主/话题（自动持久化轮转时间戳），空闲时再逛已登录 X 首页推荐流（100% 只读零互动）；
 *    - 彻底不设独立热度状态机：仅计算客观内容共鸣度并输入心情引擎 (evaluateSurfWithMood)，
 *      由猫猫此刻真实心境统一裁决：带图兴奋分享 / 轻放普通思绪 / 静默留痕等问起再聊。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeContentResonance } from '../autonomy/interest-feed.js';
import { get4amBeijingDayKey } from '../autonomy/drive-engine.js';
import { renderSocialPostCard } from './social-card-renderer.js';

const X_SENSITIVE_POST_RE = /(?:大选|选举|政党|总统|总理|外交|制裁|战争|台海|领土|示威|抗议|游行|政变|维权|挂人|撕逼|开盒|人肉|网暴|控评|对线|荐股|内幕消息|币圈带单|合约返佣|稳赚不赔|加微|vx|威信|代购|推广广告|抽奖转发|医疗处方|自杀|自残)/i;
const X_PRIVATE_REPLY_BLOCK_RE = /(?:主人|老公|哥哥|老婆|宝贝|笨蛋|亲爱的|宝宝|密码|银行卡|支付宝|微信支付|手机号|身份证|家庭住址|验证码|私密|暗恋|亲亲|抱抱|睡衣)/i;
const X_LOW_MOOD_SET = new Set(['jealous', 'sad', 'cold', 'angry', 'sulk', 'griev', 'sulk_soft']);
const X_INACTIVE_COMMENT_MOOD_SET = new Set(['jealous', 'sad', 'cold', 'angry', 'sulk', 'griev', 'sulk_soft', 'tired', 'emp', 'longing']);

export function isSensitiveOrBlockedXPost({ text = '', authorHandle = '', ownerHandle = '', isAd = false } = {}) {
  if (isAd) return { blocked: true, reason: 'ad_post' };
  const hLow = String(authorHandle || '').replace(/^@+/, '').trim().toLowerCase();
  const oLow = String(ownerHandle || '').replace(/^@+/, '').trim().toLowerCase();
  if (oLow && hLow && hLow === oLow) return { blocked: true, reason: 'owner_post' };
  const cleanText = String(text || '').replace(/https?:\/\/\S+/gi, '').trim();
  if (cleanText.length < 4) return { blocked: true, reason: 'empty_or_link_only' };
  if (X_SENSITIVE_POST_RE.test(cleanText)) return { blocked: true, reason: 'sensitive_topic' };
  return { blocked: false, reason: '' };
}

export function containsPrivateOrUnsafeXReply(replyText = '') {
  const s = String(replyText || '').trim();
  if (!s || s.length < 2 || s.length > 90) return true;
  if (X_PRIVATE_REPLY_BLOCK_RE.test(s)) return true;
  return false;
}

export function getXInteractionLedger(repo, nowMs = Date.now()) {
  const dk = get4amBeijingDayKey(nowMs);
  const raw = repo?.getKv?.('x_interaction_ledger', nowMs) || {};
  const sameDay = raw.dayKey === dk;
  return {
    dayKey: dk,
    likedToday: sameDay ? Math.max(0, Number(raw.likedToday) || 0) : 0,
    commentedToday: sameDay ? Math.max(0, Number(raw.commentedToday) || 0) : 0,
    circuitUntilMs: Number(raw.circuitUntilMs) || 0,
    circuitReason: String(raw.circuitReason || ''),
    updatedAtMs: Number(raw.updatedAtMs) || 0,
  };
}

export function saveXInteractionLedger(repo, ledger, nowMs = Date.now()) {
  if (!repo?.setKv) return ledger;
  const next = { ...ledger, updatedAtMs: nowMs };
  repo.setKv('x_interaction_ledger', next, { nowMs });
  return next;
}

export function tripXInteractionCircuit(repo, reason = 'x_write_error', nowMs = Date.now()) {
  const cur = getXInteractionLedger(repo, nowMs);
  cur.circuitUntilMs = nowMs + 24 * 3600_000;
  cur.circuitReason = String(reason || 'x_write_error').slice(0, 120);
  return saveXInteractionLedger(repo, cur, nowMs);
}

export function clearXInteractionCircuit(repo, nowMs = Date.now()) {
  const cur = getXInteractionLedger(repo, nowMs);
  cur.circuitUntilMs = 0;
  cur.circuitReason = '';
  return saveXInteractionLedger(repo, cur, nowMs);
}

const X_URL_RE = /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\/([A-Za-z0-9_]{1,32})\/status\/(\d{6,24})/i;
const MAX_WATCHLIST_ITEMS = 24;
const MAX_SEEN_IDS = 400;
const BROWSE_CACHE_TTL_MS = 45_000;

function formatShortAgoZh(tsMs, nowMs = Date.now()) {
  const diff = Math.max(0, Number(nowMs) - (Number(tsMs) || Number(nowMs)));
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}小时前`;
  const days = Math.floor(hrs / 24);
  return `${days}天前`;
}

export function parseXStatusUrl(raw = '') {
  const s = String(raw || '').trim();
  const m = X_URL_RE.exec(s);
  if (!m) return null;
  return {
    handle: m[1],
    statusId: m[2],
    canonicalUrl: `https://x.com/${m[1]}/status/${m[2]}`,
  };
}

export function normalizeXWatchlist(rawList = []) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const kind = item.kind === 'topic' ? 'topic' : 'user';
    const rawTarget = String(item.target || '').trim();
    const target = kind === 'user'
      ? rawTarget.replace(/^@+/, '').replace(/^https?:\/\/(?:x|twitter)\.com\//i, '').split(/[/?#]/)[0].trim().slice(0, 32)
      : rawTarget.replace(/^#+/, '').trim().slice(0, 40);
    if (!target) continue;
    if (kind === 'user' && !/^[A-Za-z0-9_]{1,32}$/.test(target)) continue;
    const key = `${kind}:${target.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: String(item.id || `xw_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`),
      kind,
      target,
      priority: item.priority === 'focus' ? 'focus' : 'normal',
      note: String(item.note || '').trim().slice(0, 80),
      addedBy: item.addedBy === 'console' ? 'console' : 'owner_chat',
      createdAtMs: Number(item.createdAtMs) || Date.now(),
      lastCheckedAtMs: Number(item.lastCheckedAtMs) || 0,
    });
    if (out.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return out;
}

function resolveMediaCacheDir(ROOT) {
  const dir = path.join(ROOT || process.cwd(), 'state', 'media-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function pickSafeImageExt(contentType = '', url = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('png') || /\.png(?:\?|$)/i.test(url)) return 'png';
  if (ct.includes('webp') || /\.webp(?:\?|$)/i.test(url)) return 'webp';
  return 'jpg';
}

/**
 * 将推文配图安全下载至合规沙盒 state/media-cache/img_<24hex>.<ext>（扁平无子目录，供 read_file 原生看图）
 */
export async function downloadTweetImagesToSandbox({
  ROOT,
  imageUrls = [],
  fetchImpl = globalThis.fetch,
  proxyUrl = '',
  maxImages = 4,
} = {}) {
  const urls = (Array.isArray(imageUrls) ? imageUrls : [])
    .map((u) => String(u || '').trim())
    .filter((u) => /^https?:\/\/(?:pbs\.twimg\.com|ton\.twimg\.com|media\.twimg\.com)\//i.test(u))
    .slice(0, Math.max(1, Math.min(4, maxImages)));
  if (!urls.length || typeof fetchImpl !== 'function') return [];

  const cacheDir = resolveMediaCacheDir(ROOT);
  const out = [];
  for (const imgUrl of urls) {
    try {
      const resp = await fetchImpl(imgUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(10_000),
      }, proxyUrl ? { proxyUrl } : undefined);
      if (!resp?.ok) continue;
      const ab = await resp.arrayBuffer();
      if (!ab || ab.byteLength < 256 || ab.byteLength > 12 * 1024 * 1024) continue;
      const buf = Buffer.from(ab);
      const hash = crypto.createHash('sha256').update(imgUrl).digest('hex').slice(0, 24);
      const ext = pickSafeImageExt(resp.headers?.get?.('content-type') || '', imgUrl);
      const fileName = `img_${hash}.${ext}`;
      const filePath = path.join(cacheDir, fileName);
      fs.writeFileSync(filePath, buf);
      out.push({ filePath, fileName, url: imgUrl, bytes: buf.length });
    } catch {}
  }
  return out;
}

function parseEngagementScore(likeText = '', likesNum = 0) {
  let n = Number(likesNum) || 0;
  if (!n && likeText) {
    const s = String(likeText).replace(/,/g, '').trim();
    const m = /^(\d+(?:\.\d+)?)\s*([kKmM万])?/.exec(s);
    if (m) {
      n = Number(m[1]) || 0;
      if (m[2] === 'k' || m[2] === 'K') n *= 1000;
      else if (m[2] === '万') n *= 10000;
      else if (m[2] === 'm' || m[2] === 'M') n *= 1_000_000;
    }
  }
  if (n <= 20) return 0;
  return Math.min(1, Math.log10(n / 20) / 3);
}

export function createXWatchAndReaderController({
  ROOT = '',
  getConfig = () => ({}),
  saveWatchlist = null,
  xChromeCdp = null,
  fetchImpl = globalThis.fetch,
  getInterestSeeds = () => [],
  enqueueThought = null,
  evaluateSurfWithMood = null,
  preferHeadlessCard = false,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const seenSurfIds = new Set();
  const recentDigest = []; // 低热/中热刷到的见闻缓存（供问起时自然接话，不主动打扰）
  const browseCache = new Map(); // 45s 短缓存，防模型同轮反复刷同一流触风控

  function rememberSeen(id) {
    const key = String(id || '').trim();
    if (!key) return;
    seenSurfIds.add(key);
    if (seenSurfIds.size > MAX_SEEN_IDS) {
      const first = seenSurfIds.values().next().value;
      if (first) seenSurfIds.delete(first);
    }
  }

  function pushDigestItem(item) {
    recentDigest.unshift(item);
    if (recentDigest.length > 20) recentDigest.length = 20;
  }

  function getWatchlist() {
    const soc = getConfig()?.socialWatch || {};
    return normalizeXWatchlist(soc.xWatchlist || []);
  }

  async function manageWatchlist({ action = 'list', kind = 'user', target = '', priority = 'normal', note = '', addedBy = 'owner_chat' } = {}) {
    const act = String(action || 'list').toLowerCase();
    const cur = getWatchlist();
    if (act === 'list') {
      return { ok: true, items: cur };
    }
    const normKind = kind === 'topic' ? 'topic' : 'user';
    const cleanTarget = normKind === 'user'
      ? String(target || '').trim().replace(/^@+/, '').replace(/^https?:\/\/(?:x|twitter)\.com\//i, '').split(/[/?#]/)[0]
      : String(target || '').trim().replace(/^#+/, '');

    if (act === 'add') {
      if (!cleanTarget) return { ok: false, error: '请提供有效的 X 用户名或话题关键词' };
      const normalized = normalizeXWatchlist([
        ...cur.filter((x) => !(x.kind === normKind && x.target.toLowerCase() === cleanTarget.toLowerCase())),
        {
          kind: normKind,
          target: cleanTarget,
          priority: priority === 'focus' ? 'focus' : 'normal',
          note,
          addedBy,
          createdAtMs: now(),
        },
      ]);
      if (typeof saveWatchlist === 'function') await saveWatchlist(normalized);
      return { ok: true, action: 'added', items: normalized, target: cleanTarget, kind: normKind, priority: priority === 'focus' ? 'focus' : 'normal' };
    }

    if (act === 'remove') {
      if (!cleanTarget) return { ok: false, error: '请指定要移除的用户名或话题' };
      const next = cur.filter((x) => !(
        (x.id === cleanTarget)
        || (x.target.toLowerCase() === cleanTarget.toLowerCase() && (!kind || x.kind === normKind))
      ));
      if (typeof saveWatchlist === 'function') await saveWatchlist(next);
      return { ok: true, action: 'removed', removed: cur.length - next.length, items: next };
    }

    if (act === 'set_priority') {
      if (!cleanTarget) return { ok: false, error: '请指定目标用户名或话题' };
      const nextPri = priority === 'focus' ? 'focus' : 'normal';
      let found = false;
      const next = cur.map((x) => {
        if (x.id === cleanTarget || x.target.toLowerCase() === cleanTarget.toLowerCase()) {
          found = true;
          return { ...x, priority: nextPri };
        }
        return x;
      });
      if (!found) return { ok: false, error: `关注清单中未找到「${cleanTarget}」` };
      if (typeof saveWatchlist === 'function') await saveWatchlist(next);
      return { ok: true, action: 'updated', priority: nextPri, items: next };
    }

    return { ok: false, error: `不支持的操作: ${act}` };
  }

  /**
   * 极速双通道读取单条 X 推文链接（含引用推文 + 沙盒真看图 + 热门回复摘要）
   */
  async function readTweetByUrl({ url = '', includeReplies = true } = {}) {
    const parsed = parseXStatusUrl(url);
    if (!parsed) {
      return { ok: false, reason: 'invalid_x_url', error: '未识别到有效的 X / Twitter 推文链接（需含 /status/数字ID）' };
    }
    const soc = getConfig()?.socialWatch || {};
    const proxyUrl = String(soc.xProxyUrl || '').trim();
    let tweet = null;
    let quote = null;
    let replies = [];
    let source = '';

    // 1) 快通道：代理调用 api.fxtwitter.com（<1s 秒拿完整正文、引用推文与高清原图）
    if (typeof fetchImpl === 'function') {
      try {
        const fxUrl = `https://api.fxtwitter.com/${encodeURIComponent(parsed.handle)}/status/${encodeURIComponent(parsed.statusId)}`;
        const resp = await fetchImpl(fxUrl, {
          method: 'GET',
          headers: { Accept: 'application/json', 'User-Agent': 'AfterYouLeft/1.4' },
          signal: AbortSignal.timeout(7000),
        }, proxyUrl ? { proxyUrl } : undefined);
        if (resp?.ok) {
          const data = await resp.json().catch(() => null);
          const tw = data?.tweet;
          if (tw && (tw.text || tw.media?.photos?.length)) {
            source = 'fxtwitter_fast';
            const photos = Array.isArray(tw.media?.photos)
              ? tw.media.photos.map((p) => String(p?.url || '').trim()).filter(Boolean)
              : [];
            tweet = {
              id: parsed.statusId,
              url: parsed.canonicalUrl,
              authorName: String(tw.author?.name || parsed.handle),
              handle: String(tw.author?.screen_name || parsed.handle),
              text: String(tw.text || '').trim(),
              createdAtMs: Number(tw.created_timestamp) ? Number(tw.created_timestamp) * 1000 : (Date.parse(tw.created_at) || now()),
              likes: Number(tw.likes) || 0,
              retweets: Number(tw.retweets) || 0,
              repliesCount: Number(tw.replies) || 0,
              images: photos.slice(0, 4),
            };
            if (tw.quote && tw.quote.text) {
              quote = {
                authorName: String(tw.quote.author?.name || ''),
                handle: String(tw.quote.author?.screen_name || ''),
                text: String(tw.quote.text || '').trim().slice(0, 280),
              };
            }
          }
        }
      } catch {}
    }

    // 2) 深度回退通道：遇锁推、快通道失败，或有评论且登录态可用时走专属 Chrome CDP
    if (!tweet && xChromeCdp?.fetchTweetDetail) {
      const cdpRes = await xChromeCdp.fetchTweetDetail({ url: parsed.canonicalUrl }).catch((e) => ({ ok: false, error: e?.message }));
      if (cdpRes?.ok && cdpRes.tweet) {
        source = 'chrome_cdp';
        tweet = {
          id: cdpRes.tweet.id || parsed.statusId,
          url: parsed.canonicalUrl,
          authorName: cdpRes.tweet.authorName || parsed.handle,
          handle: cdpRes.tweet.handle || parsed.handle,
          text: String(cdpRes.tweet.text || '').trim(),
          createdAtMs: cdpRes.tweet.createdAtMs || now(),
          images: Array.isArray(cdpRes.tweet.images) ? cdpRes.tweet.images.slice(0, 4) : [],
        };
        if (includeReplies && Array.isArray(cdpRes.replies)) {
          replies = cdpRes.replies.slice(0, 5).map((r) => ({
            author: r.authorName || r.handle || '网友',
            handle: r.handle || '',
            text: String(r.text || '').trim().slice(0, 180),
          }));
        }
      } else if (!tweet) {
        return {
          ok: false,
          reason: cdpRes?.reason || 'x_read_failed',
          error: cdpRes?.error || '暂时无法打开这条推文（可能为私密推文或需检查代理/Chrome 登录态）',
        };
      }
    }

    if (!tweet) {
      return { ok: false, reason: 'x_read_unavailable', error: '推文读取失败，请确认代理通畅或已在「平台接入 → X」登录 Chrome' };
    }

    // 3) 下载附带原图至合规沙盒 state/media-cache/img_<24hex>.<ext>（供模型 read_file 原生真看图）
    const cachedImages = await downloadTweetImagesToSandbox({
      ROOT,
      imageUrls: tweet.images || [],
      fetchImpl,
      proxyUrl,
      maxImages: 4,
    });

    return {
      ok: true,
      source,
      localImages: cachedImages.map((x) => ({ filePath: x.filePath, fileName: x.fileName, bytes: x.bytes })),
      tweet: {
        ...tweet,
        quote,
        replies,
        localImages: cachedImages.map((x) => x.filePath),
      },
    };
  }

  /**
   * 猫猫自主刷 X（供自驱中心 surf 车道调用，共享 1/1 独占槽）：
   * - 混合模式：先按最久未查轮转巡检指定关注清单（最多 2 个，自动持久化 lastCheckedAtMs），空闲时再逛已登录首页流；
   * - 零独立热度分流：仅计算客观内容共鸣度，将刺激输入心情引擎 (evaluateSurfWithMood)，
   *   由猫猫此刻真实心境统一裁决分享方式（excited_share / casual_outbox / silent_digest）。
   */
  async function runAutonomousXSurf({
    browseHome = true,
    allowBrowseHome = undefined,
    inlineCandidates = null,
    surfXConfig = null,
    unifiedSurfEngine = null,
    repo = null,
    semanticAux = null,
    delayFn = (ms) => new Promise((r) => setTimeout(r, ms)),
    nowMs = now(),
  } = {}) {
    const canBrowseHome = allowBrowseHome !== undefined ? Boolean(allowBrowseHome) : Boolean(browseHome);
    const soc = getConfig()?.socialWatch || {};
    const proxyUrl = String(soc.xProxyUrl || '').trim();
    const watchlist = getWatchlist();
    const seeds = typeof getInterestSeeds === 'function' ? (getInterestSeeds(nowMs) || []) : [];
    const xCfg = surfXConfig && typeof surfXConfig === 'object' ? surfXConfig : {};
    const maxPosts = Math.max(1, Math.min(10, Math.round(Number(xCfg.maxPosts) || 5)));
    const maxWatchPosts = Math.max(0, Math.min(maxPosts, Math.round(Number(xCfg.maxWatchPosts) || 2)));

    const watchCandidates = [];
    const homeCandidates = [];
    let fetchAttempted = 0;
    let fetchSucceeded = 0;
    let lastErrorObj = null;

    if (Array.isArray(inlineCandidates)) {
      fetchAttempted = 1;
      fetchSucceeded = 1;
      for (const c of inlineCandidates) {
        if (c?._watchlistEntry) watchCandidates.push(c);
        else homeCandidates.push(c);
      }
    } else if (xChromeCdp?.fetchTimelineFeed) {
      // 1) 最多预留 maxWatchPosts (2) 贴给关注清单最久未查目标
      const sortedWatch = maxWatchPosts > 0
        ? [...watchlist].sort((a, b) => (a.lastCheckedAtMs || 0) - (b.lastCheckedAtMs || 0)).slice(0, maxWatchPosts)
        : [];
      const checkedIds = new Set();
      for (const entry of sortedWatch) {
        fetchAttempted += 1;
        const res = await xChromeCdp.fetchTimelineFeed({
          mode: entry.kind === 'topic' ? 'search' : 'profile',
          handle: entry.kind === 'user' ? entry.target : '',
          query: entry.kind === 'topic' ? entry.target : '',
          maxItems: 4,
        }).catch((e) => ({ ok: false, reason: 'cdp_exception', error: e?.message || String(e) }));
        if (res?.ok) {
          fetchSucceeded += 1;
          checkedIds.add(entry.id);
          const rows = Array.isArray(res.posts) ? res.posts : (Array.isArray(res.items) ? res.items : []);
          for (const p of rows.slice(0, 2)) watchCandidates.push({ ...p, _watchlistEntry: entry });
        } else {
          lastErrorObj = res;
          if (res?.loginRequired) break;
        }
      }
      if (checkedIds.size > 0 && typeof saveWatchlist === 'function') {
        const updatedList = watchlist.map((w) => (checkedIds.has(w.id) ? { ...w, lastCheckedAtMs: nowMs } : w));
        await Promise.resolve(saveWatchlist(updatedList)).catch(() => {});
      }
      // 2) 剩余额度 (3~5 贴) 逛首页推荐流
      if (canBrowseHome && soc.xBrowseHome !== false && !lastErrorObj?.loginRequired) {
        fetchAttempted += 1;
        const homeRes = await xChromeCdp.fetchTimelineFeed({ mode: 'home', maxItems: Math.max(8, maxPosts * 2) })
          .catch((e) => ({ ok: false, reason: 'cdp_exception', error: e?.message || String(e) }));
        if (homeRes?.ok) {
          fetchSucceeded += 1;
          const rows = Array.isArray(homeRes.posts) ? homeRes.posts : (Array.isArray(homeRes.items) ? homeRes.items : []);
          for (const p of rows) homeCandidates.push(p);
        } else {
          lastErrorObj = homeRes;
        }
      }
    }

    // 防止限流语义倒置：所有抓取均失败必须显式返回 ok:false 让上层执行 30m 独立退避
    if (fetchAttempted > 0 && fetchSucceeded === 0) {
      return {
        ok: false,
        loginRequired: Boolean(lastErrorObj?.loginRequired),
        reason: lastErrorObj?.reason || 'x_surf_fetch_failed',
        error: lastErrorObj?.error || '抓取 X 动态失败，已暂停本轮并自动退避',
      };
    }

    // 按「关注清单 ≤2 + 首页推荐 3~5」严格截断为单轮最多 maxPosts (5) 贴
    const ownerHandleLow = String(soc.xHandle || '').trim().toLowerCase();
    const pickedWatch = [];
    const pickedHome = [];
    const seenBatch = new Set();
    const acceptCandidate = (item, targetArr, cap) => {
      if (targetArr.length >= cap) return;
      const id = String(item?.id || '').trim();
      if (!id || seenSurfIds.has(id) || seenBatch.has(id)) return;
      const hLow = String(item?.handle || item?.authorHandle || '').replace(/^@+/, '').toLowerCase();
      if (ownerHandleLow && hLow && hLow === ownerHandleLow) return;
      const ageMs = nowMs - (Number(item.createdAtMs) || nowMs);
      if (ageMs > 48 * 3_600_000) return;
      seenBatch.add(id);
      targetArr.push({ ...item, handle: item.handle || hLow });
    };
    for (const w of watchCandidates) acceptCandidate(w, pickedWatch, maxWatchPosts);
    const homeQuota = Math.max(0, maxPosts - pickedWatch.length);
    for (const h of homeCandidates) acceptCandidate(h, pickedHome, homeQuota);
    const candidates = [...pickedWatch, ...pickedHome].slice(0, maxPosts);

    if (!candidates.length) {
      return { ok: true, scanned: 0, watchCount: 0, homeCount: 0, action: 'none', picked: null };
    }

    const fresh = [];
    for (const item of candidates) {
      const hLow = String(item.handle || '').toLowerCase();
      const matchedWatch = item._watchlistEntry || watchlist.find((w) => (
        (w.kind === 'user' && hLow && w.target.toLowerCase() === hLow)
        || (w.kind === 'topic' && String(item.text || '').toLowerCase().includes(w.target.toLowerCase()))
      )) || null;

      const resScore = computeContentResonance({
        text: item.text || '',
        authorHandle: hLow,
        seeds,
        watchlistEntry: matchedWatch,
        engagementScore: parseEngagementScore(item.likeText, item.likes),
      });
      fresh.push({ item, matchedWatch, ...resScore });
    }

    fresh.sort((a, b) => b.resonance - a.resonance);
    const best = fresh[0];
    const sourceLabel = best.matchedWatch
      ? `${best.matchedWatch.kind === 'topic' ? '#' : '@'}${best.matchedWatch.target}`
      : 'X 首页流';
    for (const f of fresh) rememberSeen(f.item.id);

    const authorLabel = best.item.authorName || (best.item.handle ? `@${best.item.handle}` : 'X 博主');
    const shortTxt = String(best.item.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);

    // 统一交由心情引擎消费刺激并按此刻真实心境裁决分享行为
    const moodDecision = typeof evaluateSurfWithMood === 'function'
      ? evaluateSurfWithMood({
          resonance: best.resonance,
          isFocusWatch: best.isFocusWatch,
          reason: `刷 X 看到 ${best.matchedSeeds[0] || authorLabel} 的动态`,
          nowMs,
        })
      : {
          action: best.isFocusWatch || best.resonance >= 0.72 ? 'excited_share' : (best.resonance >= 0.38 ? 'casual_outbox' : 'silent_digest'),
          moodDominant: 'calm',
        };
    const shareAction = moodDecision?.action || 'silent_digest';
    const moodDom = String(moodDecision?.moodDominant || 'calm').toLowerCase();

    // 同步全部 5 贴至跨平台见闻池 (surf_digest)
    if (repo?.upsertSurfDigest) {
      for (let i = 0; i < fresh.length; i += 1) {
        const f = fresh[i];
        const aName = f.item.authorName || (f.item.handle ? `@${f.item.handle}` : 'X 博主');
        repo.upsertSurfDigest({
          platform: 'x',
          itemId: f.item.id,
          dedupeKey: `x:${f.item.id}`,
          title: String(f.item.text || '').replace(/\s+/g, ' ').trim().slice(0, 120) || `${aName} 的推文`,
          author: aName,
          url: f.item.url || (f.item.handle ? `https://x.com/${f.item.handle}/status/${f.item.id}` : ''),
          summary: String(f.item.text || '').replace(/\s+/g, ' ').trim().slice(0, 200),
          durationSec: 0,
          budgetCost: 1,
          depth: 'light',
          resonance: f.resonance,
          shareAction: i === 0 ? shareAction : 'silent_digest',
          matchedSeeds: f.matchedSeeds,
          tsMs: nowMs + i,
        });
      }
    }

    // ── X 互动四重护栏：自动点赞 (默认关) & 自动评论草稿/直发 (默认关) ──
    const interactions = {
      likesAttempted: 0,
      likesSucceeded: 0,
      commentsDrafted: 0,
      commentsSent: 0,
      circuitTripped: false,
      blockedReasons: [],
    };
    let ledger = getXInteractionLedger(repo, nowMs);
    const isCircuitOpen = () => Number(ledger.circuitUntilMs) > nowMs;

    // A) 自动点赞四重护栏
    if (xCfg.allowLike === true && !isCircuitOpen() && !X_LOW_MOOD_SET.has(moodDom)) {
      const dailyLikeCap = Math.max(0, Math.min(20, Number(xCfg.dailyLikeCap) || 6));
      let likedThisRound = 0;
      for (const f of fresh) {
        if (likedThisRound >= 2 || ledger.likedToday >= dailyLikeCap || isCircuitOpen()) break;
        if (f.resonance < 0.65) continue;
        const sens = isSensitiveOrBlockedXPost({
          text: f.item.text,
          authorHandle: f.item.handle,
          ownerHandle: ownerHandleLow,
          isAd: Boolean(f.item.isAd),
        });
        if (sens.blocked) {
          interactions.blockedReasons.push(`like:${sens.reason}`);
          continue;
        }
        const tweetUrl = f.item.url || (f.item.handle ? `https://x.com/${f.item.handle}/status/${f.item.id}` : '');
        if (!tweetUrl || typeof xChromeCdp?.likeTweetByUrl !== 'function') continue;
        interactions.likesAttempted += 1;
        await delayFn(2000 + Math.floor(Math.random() * 2500));
        const likeRes = await xChromeCdp.likeTweetByUrl({ url: tweetUrl }).catch((e) => ({ ok: false, tripCircuit: true, reason: e?.message || 'like_error' }));
        if (likeRes?.ok) {
          if (!likeRes.alreadyLiked) {
            likedThisRound += 1;
            interactions.likesSucceeded += 1;
            ledger.likedToday += 1;
            ledger = saveXInteractionLedger(repo, ledger, nowMs);
          }
        } else if (likeRes?.tripCircuit !== false) {
          interactions.circuitTripped = true;
          ledger = tripXInteractionCircuit(repo, likeRes?.reason || 'like_failed', nowMs);
          break;
        }
      }
    }

    // B) 自动评论四重护栏（草稿箱 / 自动直发双模式）
    if (xCfg.allowComment === true && !isCircuitOpen() && !X_INACTIVE_COMMENT_MOOD_SET.has(moodDom)) {
      const dailyCommentCap = Math.max(0, Math.min(10, Number(xCfg.dailyCommentCap) || 2));
      const commentMode = xCfg.commentMode === 'auto' ? 'auto' : 'draft';
      if (ledger.commentedToday < dailyCommentCap) {
        const target = fresh.find((f) => f.resonance >= 0.80);
        if (target) {
          const sens = isSensitiveOrBlockedXPost({
            text: target.item.text,
            authorHandle: target.item.handle,
            ownerHandle: ownerHandleLow,
            isAd: Boolean(target.item.isAd),
          });
          if (sens.blocked) {
            interactions.blockedReasons.push(`comment:${sens.reason}`);
          } else {
            const tweetUrl = target.item.url || (target.item.handle ? `https://x.com/${target.item.handle}/status/${target.item.id}` : '');
            let replyText = '';
            if (semanticAux && typeof semanticAux.chatJson === 'function') {
              try {
                const auxRes = await semanticAux.chatJson({
                  system: '你在公开社交平台 X 给陌生博主留 1 句自然礼貌的短评论（<=50字）。严禁使用任何私密称呼（主人/哥哥/老公/老婆/宝贝/笨蛋），严禁提及隐私或争议话题。仅返回 JSON：{"reply":"..."}',
                  user: `推文内容：${String(target.item.text || '').slice(0, 220)}`,
                  timeoutMs: 12_000,
                });
                replyText = String(auxRes?.reply || '').replace(/\s+/g, ' ').trim().slice(0, 60);
              } catch {}
            } else if (typeof xCfg._mockReplyGenerator === 'function') {
              replyText = String(await xCfg._mockReplyGenerator(target.item) || '').trim();
            }
            if (replyText && containsPrivateOrUnsafeXReply(replyText)) {
              interactions.blockedReasons.push('comment:private_term_blocked');
              replyText = '';
            }
            if (replyText && tweetUrl) {
              const aName = target.item.authorName || (target.item.handle ? `@${target.item.handle}` : 'X 博主');
              if (commentMode === 'draft') {
                if (repo?.createSurfXDraft) {
                  repo.createSurfXDraft({
                    tweetId: target.item.id,
                    tweetUrl,
                    tweetAuthor: aName,
                    tweetHandle: target.item.handle || '',
                    tweetExcerpt: String(target.item.text || '').slice(0, 180),
                    replyText,
                    resonance: target.resonance,
                    moodDominant: moodDom,
                    status: 'pending',
                    nowMs,
                  });
                  interactions.commentsDrafted += 1;
                }
              } else if (typeof xChromeCdp?.replyToTweetByUrl === 'function') {
                await delayFn(2500 + Math.floor(Math.random() * 2500));
                const repRes = await xChromeCdp.replyToTweetByUrl({ url: tweetUrl, text: replyText })
                  .catch((e) => ({ ok: false, tripCircuit: true, reason: e?.message || 'reply_error' }));
                if (repRes?.ok) {
                  interactions.commentsSent += 1;
                  ledger.commentedToday += 1;
                  ledger = saveXInteractionLedger(repo, ledger, nowMs);
                  repo?.createSurfXDraft?.({
                    tweetId: target.item.id,
                    tweetUrl,
                    tweetAuthor: aName,
                    tweetHandle: target.item.handle || '',
                    tweetExcerpt: String(target.item.text || '').slice(0, 180),
                    replyText,
                    resonance: target.resonance,
                    moodDominant: moodDom,
                    status: 'sent',
                    nowMs,
                  });
                } else {
                  interactions.circuitTripped = true;
                  ledger = tripXInteractionCircuit(repo, repRes?.reason || 'reply_failed', nowMs);
                  repo?.createSurfXDraft?.({
                    tweetId: target.item.id,
                    tweetUrl,
                    tweetAuthor: aName,
                    tweetHandle: target.item.handle || '',
                    tweetExcerpt: String(target.item.text || '').slice(0, 180),
                    replyText,
                    resonance: target.resonance,
                    moodDominant: moodDom,
                    status: 'failed',
                    errorMsg: repRes?.reason || 'reply_failed',
                    nowMs,
                  });
                }
              }
            }
          }
        }
      }
    }

    // 全部刷到的内容均记入轻量见闻缓存（供问起时自然接话）
    pushDigestItem({
      id: best.item.id,
      author: authorLabel,
      handle: best.item.handle || '',
      text: shortTxt,
      action: shareAction,
      resonance: best.resonance,
      matchedSeeds: best.matchedSeeds,
      tsMs: nowMs,
    });

    if (shareAction === 'silent_digest') {
      log?.(`[x-surf] 依此刻心境静默留痕（不主动打扰）: ${authorLabel} - ${shortTxt.slice(0, 36)}`);
      return {
        ok: true,
        scanned: candidates.length,
        watchCount: pickedWatch.length,
        homeCount: pickedHome.length,
        action: 'silent_digest',
        moodDominant: moodDecision?.moodDominant || 'calm',
        sourceLabel,
        silentStored: true,
        interactions,
        picked: best.item,
      };
    }

    if (shareAction === 'casual_outbox') {
      if (typeof enqueueThought === 'function') {
        enqueueThought({
          sourceKey: `x_surf:${best.item.id}`,
          category: 'x_share',
          title: `逛 X 看到 ${authorLabel} 发了一条：${shortTxt.slice(0, 48)}`,
          angle: '刚刷 X 顺手看到个挺有意思的动态，平时闲聊顺口提一句就行',
          evidence: {
            platform: 'x',
            postId: best.item.id,
            url: best.item.url || '',
            author: authorLabel,
            text: shortTxt,
          },
          urgency: 0.52,
          priority: 76,
          ttlMs: 8 * 3_600_000,
        });
      }
      return {
        ok: true,
        scanned: candidates.length,
        watchCount: pickedWatch.length,
        homeCount: pickedHome.length,
        action: 'casual_outbox',
        moodDominant: moodDecision?.moodDominant || 'calm',
        sourceLabel,
        interactions,
        picked: best.item,
      };
    }

    // excited_share：由此刻真实心境点燃的兴奋分享（有原图下原图至合规沙盒，无原图生成干净推文凭证卡）
    let shareImagePath = '';
    const origImages = Array.isArray(best.item.images) && best.item.images.length
      ? best.item.images
      : (best.item.thumbnailUrl ? [best.item.thumbnailUrl] : []);

    if (origImages.length) {
      const dl = await downloadTweetImagesToSandbox({
        ROOT,
        imageUrls: origImages,
        fetchImpl,
        proxyUrl,
        maxImages: 1,
      });
      if (dl[0]?.filePath) shareImagePath = dl[0].filePath;
    }
    if (!shareImagePath && ROOT) {
      const card = await renderSocialPostCard({
        ROOT,
        platform: 'x',
        authorName: authorLabel,
        handle: best.item.handle || '',
        text: shortTxt,
        preferHeadless: preferHeadlessCard,
      }).catch(() => null);
      if (card?.ok && card.filePath) shareImagePath = card.filePath;
    }

    if (typeof enqueueThought === 'function') {
      enqueueThought({
        sourceKey: `x_surf_hot:${best.item.id}`,
        category: 'x_share_hot',
        title: `刷 X 看到超戳你的动态（${authorLabel}）：${shortTxt.slice(0, 56)}`,
        angle: shareImagePath
          ? '刚刷到让你特别雀跃的内容，像真朋友那样忍不住第一时间和他分享，可顺手把附带图片发给他看'
          : '刚刷到让你特别雀跃的内容，像真朋友那样忍不住第一时间和他分享',
        evidence: {
          platform: 'x',
          postId: best.item.id,
          url: best.item.url || '',
          author: authorLabel,
          text: shortTxt,
          cardImagePath: shareImagePath,
          matchedSeeds: best.matchedSeeds,
        },
        urgency: 0.88,
        priority: 92,
        ttlMs: 6 * 3_600_000,
      });
    }

    log?.(`[x-surf] 心境触发带图分享 (mood=${moodDecision?.moodDominant || 'excite'}, img=${shareImagePath ? 'yes' : 'no'}): ${authorLabel} - ${shortTxt.slice(0, 40)}`);
    return {
      ok: true,
      scanned: candidates.length,
      watchCount: pickedWatch.length,
      homeCount: pickedHome.length,
      action: 'excited_share',
      moodDominant: moodDecision?.moodDominant || 'excite',
      sourceLabel,
      shareImagePath,
      interactions,
      picked: best.item,
    };
  }

  /**
   * 控制台草稿箱一键发送 X 评论（二次校验脱敏与熔断，成功计入当日限额）
   */
  async function sendPendingXDraft({ draftId = '', replyText = '', repo = null, nowMs = now() } = {}) {
    if (!repo?.getSurfXDraft) return { ok: false, error: '草稿仓储未就绪' };
    const draft = repo.getSurfXDraft(draftId);
    if (!draft) return { ok: false, error: '未找到指定 X 评论草稿' };
    const finalText = String(replyText || draft.replyText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!finalText) return { ok: false, error: '评论内容不能为空' };
    if (containsPrivateOrUnsafeXReply(finalText)) {
      return { ok: false, error: '评论包含私密称呼或敏感词，已拦截公开发送' };
    }
    let ledger = getXInteractionLedger(repo, nowMs);
    if (Number(ledger.circuitUntilMs) > nowMs) {
      return { ok: false, error: `X 互动 24h 熔断保护中（原因：${ledger.circuitReason || '异常'}），请先解除熔断` };
    }
    if (typeof xChromeCdp?.replyToTweetByUrl !== 'function') {
      return { ok: false, error: 'X Chrome CDP 回复执行器未就绪' };
    }
    const res = await xChromeCdp.replyToTweetByUrl({ url: draft.tweetUrl, text: finalText })
      .catch((e) => ({ ok: false, tripCircuit: true, reason: e?.message || 'reply_error' }));
    if (!res?.ok) {
      if (res?.tripCircuit !== false) {
        tripXInteractionCircuit(repo, res?.reason || 'draft_send_failed', nowMs);
      }
      const updated = repo.updateSurfXDraft(draftId, { replyText: finalText, status: 'failed', errorMsg: res?.reason || 'send_failed' }, { nowMs });
      return { ok: false, error: res?.error || res?.reason || '发送失败，已触发 24h 熔断', draft: updated };
    }
    ledger.commentedToday += 1;
    saveXInteractionLedger(repo, ledger, nowMs);
    const updated = repo.updateSurfXDraft(draftId, { replyText: finalText, status: 'sent', errorMsg: '' }, { nowMs });
    return { ok: true, draft: updated, ledger };
  }

  /**
   * 主动只读刷 X 首页推荐流、按关键词搜索推文、或查看指定博主时间线（供主人私聊 qq_browse_x 实时调用）
   */
  async function browseXFeed({
    mode = 'home',
    query = '',
    handle = '',
    tab = 'top',
    limit = 6,
    forceRefresh = false,
  } = {}) {
    const cleanMode = ['home', 'search', 'profile'].includes(String(mode || '').toLowerCase())
      ? String(mode).toLowerCase()
      : 'home';
    const cleanQuery = String(query || '').trim().replace(/^#+/, '').slice(0, 80);
    const cleanHandle = String(handle || '').trim()
      .replace(/^@+/, '')
      .replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, '')
      .split(/[/?#]/)[0]
      .trim()
      .slice(0, 32);
    const cleanTab = String(tab || 'top').toLowerCase() === 'live' ? 'live' : 'top';
    const lim = Math.max(1, Math.min(12, Math.round(Number(limit) || 6)));

    if (cleanMode === 'search' && !cleanQuery) {
      return { ok: false, reason: 'empty_query', error: '搜索 X 推文时请提供关键词 query' };
    }
    if (cleanMode === 'profile' && (!cleanHandle || !/^[A-Za-z0-9_]{1,32}$/.test(cleanHandle))) {
      return { ok: false, reason: 'invalid_handle', error: '查看 X 博主主页时请提供有效的英文用户名 handle' };
    }

    const soc = getConfig()?.socialWatch || {};
    if (cleanMode === 'home' && soc.xBrowseHome === false) {
      return {
        ok: false,
        reason: 'x_browse_home_disabled',
        error: '控制台已关闭「允许闲时逛 X 首页推荐流」，可在「平台接入 → X」开启，或改用 search / profile 模式',
      };
    }

    if (!xChromeCdp?.fetchTimelineFeed) {
      return { ok: false, reason: 'x_cdp_unavailable', error: 'X Chrome CDP 浏览器控制器尚未初始化' };
    }

    const nowMs = now();
    const cacheKey = `${cleanMode}|${cleanMode === 'search' ? cleanQuery.toLowerCase() : ''}|${cleanMode === 'profile' ? cleanHandle.toLowerCase() : ''}|${cleanTab}`;
    if (!forceRefresh && browseCache.has(cacheKey)) {
      const cached = browseCache.get(cacheKey);
      if (cached && (nowMs - cached.tsMs) < BROWSE_CACHE_TTL_MS) {
        return {
          ok: true,
          mode: cleanMode,
          ...(cleanMode === 'search' ? { query: cleanQuery, tab: cleanTab } : {}),
          ...(cleanMode === 'profile' ? { handle: cleanHandle } : {}),
          fromCache: true,
          count: Math.min(lim, cached.posts.length),
          posts: cached.posts.slice(0, lim),
          tip: '若对其中某条感兴趣或想看原图与评论，直接把该条 url 传给 qq_read_x_tweet 精读看图。',
        };
      }
    }

    const cdpRes = await xChromeCdp.fetchTimelineFeed({
      mode: cleanMode,
      handle: cleanMode === 'profile' ? cleanHandle : '',
      query: cleanMode === 'search' ? cleanQuery : '',
      tab: cleanTab,
      maxItems: Math.max(lim, 8),
    }).catch((e) => ({ ok: false, reason: 'cdp_exception', error: e?.message || String(e) }));

    if (!cdpRes?.ok) {
      return {
        ok: false,
        loginRequired: Boolean(cdpRes?.loginRequired),
        reason: cdpRes?.reason || 'x_browse_failed',
        error: cdpRes?.error || '暂时无法抓取 X 页面（请确认代理通畅且已在「平台接入 → X」完成 Chrome 登录）',
      };
    }

    const rawPosts = Array.isArray(cdpRes.posts) ? cdpRes.posts : (Array.isArray(cdpRes.items) ? cdpRes.items : []);
    const formatted = rawPosts.slice(0, 12).map((p) => {
      const h = String(p?.handle || p?.authorHandle || '').replace(/^@+/, '');
      const imgs = Array.isArray(p?.images) ? p.images.filter(Boolean) : (p?.thumbnailUrl ? [p.thumbnailUrl] : []);
      return {
        id: String(p?.id || ''),
        url: String(p?.url || (h && p?.id ? `https://x.com/${h}/status/${p.id}` : '')),
        authorName: String(p?.authorName || (h ? `@${h}` : 'X 用户')),
        handle: h,
        ago: formatShortAgoZh(p?.createdAtMs, nowMs),
        text: String(p?.text || '').replace(/\s+/g, ' ').trim().slice(0, 260),
        likeText: String(p?.likeText || '').trim(),
        imageCount: imgs.length,
      };
    }).filter((p) => p.text || p.imageCount > 0);

    browseCache.set(cacheKey, { tsMs: nowMs, posts: formatted });
    if (browseCache.size > 24) {
      const oldestKey = browseCache.keys().next().value;
      if (oldestKey) browseCache.delete(oldestKey);
    }

    for (const topItem of formatted.slice(0, 2)) {
      pushDigestItem({
        id: topItem.id,
        author: topItem.authorName,
        handle: topItem.handle,
        text: topItem.text.slice(0, 120),
        action: 'owner_browse',
        resonance: 0.5,
        matchedSeeds: cleanQuery ? [cleanQuery] : [],
        tsMs: nowMs,
      });
    }

    log?.(`[x-browse] 主动刷 X 完成 (mode=${cleanMode}${cleanQuery ? `, q=${cleanQuery}` : ''}${cleanHandle ? `, @${cleanHandle}` : ''}, count=${formatted.length})`);
    return {
      ok: true,
      mode: cleanMode,
      ...(cleanMode === 'search' ? { query: cleanQuery, tab: cleanTab } : {}),
      ...(cleanMode === 'profile' ? { handle: cleanHandle } : {}),
      fromCache: false,
      count: Math.min(lim, formatted.length),
      posts: formatted.slice(0, lim),
      tip: formatted.length
        ? '若对其中某条感兴趣或想看原图与评论，直接把该条 url 传给 qq_read_x_tweet 精读看图。'
        : '这一页暂时没有刷出符合条件的推文，可以换个关键词或稍后再试。',
    };
  }

  return {
    getWatchlist,
    manageWatchlist,
    readTweetByUrl,
    browseXFeed,
    runAutonomousXSurf,
    sendPendingXDraft,
    getRecentDigest: (limit = 6) => recentDigest.slice(0, Math.max(1, limit)),
  };
}
