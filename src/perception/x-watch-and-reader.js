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
import { renderSocialPostCard } from './social-card-renderer.js';

const X_URL_RE = /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\/([A-Za-z0-9_]{1,32})\/status\/(\d{6,24})/i;
const MAX_WATCHLIST_ITEMS = 24;
const MAX_SEEN_IDS = 400;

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
    nowMs = now(),
  } = {}) {
    const canBrowseHome = allowBrowseHome !== undefined ? Boolean(allowBrowseHome) : Boolean(browseHome);
    const soc = getConfig()?.socialWatch || {};
    const proxyUrl = String(soc.xProxyUrl || '').trim();
    const watchlist = getWatchlist();
    const seeds = typeof getInterestSeeds === 'function' ? (getInterestSeeds(nowMs) || []) : [];
    const candidates = [];
    let fetchAttempted = 0;
    let fetchSucceeded = 0;
    let lastErrorObj = null;

    if (Array.isArray(inlineCandidates)) {
      fetchAttempted = 1;
      fetchSucceeded = 1;
      for (const c of inlineCandidates) candidates.push(c);
    } else if (xChromeCdp?.fetchTimelineFeed) {
      // 1) 优先巡检关注清单（按最久未查轮转，每轮最多扫 2 个目标，低频防风控，并落盘轮转时间戳）
      const sortedWatch = [...watchlist].sort((a, b) => (a.lastCheckedAtMs || 0) - (b.lastCheckedAtMs || 0)).slice(0, 2);
      const checkedIds = new Set();
      for (const entry of sortedWatch) {
        fetchAttempted += 1;
        const res = await xChromeCdp.fetchTimelineFeed({
          mode: entry.kind === 'topic' ? 'search' : 'profile',
          handle: entry.kind === 'user' ? entry.target : '',
          query: entry.kind === 'topic' ? entry.target : '',
          maxItems: 6,
        }).catch((e) => ({ ok: false, reason: 'cdp_exception', error: e?.message || String(e) }));
        if (res?.ok) {
          fetchSucceeded += 1;
          checkedIds.add(entry.id);
          const rows = Array.isArray(res.posts) ? res.posts : (Array.isArray(res.items) ? res.items : []);
          for (const p of rows) candidates.push({ ...p, _watchlistEntry: entry });
        } else {
          lastErrorObj = res;
          if (res?.loginRequired) break;
        }
      }
      if (checkedIds.size > 0 && typeof saveWatchlist === 'function') {
        const updatedList = watchlist.map((w) => (checkedIds.has(w.id) ? { ...w, lastCheckedAtMs: nowMs } : w));
        await Promise.resolve(saveWatchlist(updatedList)).catch(() => {});
      }
      // 2) 混合模式：顺便逛已登录 X 首页流（若前序已遇登录墙则直接停止，避免无效撞墙）
      if (canBrowseHome && soc.xBrowseHome !== false && !lastErrorObj?.loginRequired) {
        fetchAttempted += 1;
        const homeRes = await xChromeCdp.fetchTimelineFeed({ mode: 'home', maxItems: 10 })
          .catch((e) => ({ ok: false, reason: 'cdp_exception', error: e?.message || String(e) }));
        if (homeRes?.ok) {
          fetchSucceeded += 1;
          const rows = Array.isArray(homeRes.posts) ? homeRes.posts : (Array.isArray(homeRes.items) ? homeRes.items : []);
          for (const p of rows) candidates.push(p);
        } else {
          lastErrorObj = homeRes;
        }
      }
    }

    // 防止限流语义倒置：所有抓取均失败（如未登录 / 风控验证 / 代理超时）必须显式返回 ok:false 让上层执行退避
    if (fetchAttempted > 0 && fetchSucceeded === 0) {
      return {
        ok: false,
        loginRequired: Boolean(lastErrorObj?.loginRequired),
        reason: lastErrorObj?.reason || 'x_surf_fetch_failed',
        error: lastErrorObj?.error || '抓取 X 动态失败，已暂停本轮并自动退避',
      };
    }

    if (!candidates.length) {
      return { ok: true, scanned: 0, action: 'none', picked: null };
    }

    // 过滤已看推文、过旧推文 (>48h) 与本人推文（本人推文归 A 轨 Hook #11）
    const ownerHandleLow = String(soc.xHandle || '').trim().toLowerCase();
    const fresh = [];
    for (const item of candidates) {
      const id = String(item?.id || '').trim();
      if (!id || seenSurfIds.has(id)) continue;
      const hLow = String(item?.handle || item?.authorHandle || '').replace(/^@+/, '').toLowerCase();
      if (ownerHandleLow && hLow && hLow === ownerHandleLow) continue;
      const ageMs = nowMs - (Number(item.createdAtMs) || nowMs);
      if (ageMs > 48 * 3_600_000) continue;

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
      fresh.push({ item: { ...item, handle: item.handle || hLow }, matchedWatch, ...resScore });
    }

    if (!fresh.length) {
      return { ok: true, scanned: candidates.length, action: 'none', picked: null };
    }

    fresh.sort((a, b) => b.resonance - a.resonance);
    const best = fresh[0];
    const sourceLabel = best.matchedWatch
      ? `${best.matchedWatch.kind === 'topic' ? '#' : '@'}${best.matchedWatch.target}`
      : 'X 首页流';
    rememberSeen(best.item.id);
    for (const other of fresh.slice(1, 5)) rememberSeen(other.item.id);

    const authorLabel = best.item.authorName || (best.item.handle ? `@${best.item.handle}` : 'X 博主');
    const shortTxt = String(best.item.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);

    // 统一交由心情引擎消费刺激并按此刻真实心境裁决分享行为（不再在 X 内维护独立三层热度状态机）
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
        action: 'silent_digest',
        moodDominant: moodDecision?.moodDominant || 'calm',
        sourceLabel,
        silentStored: true,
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
        action: 'casual_outbox',
        moodDominant: moodDecision?.moodDominant || 'calm',
        sourceLabel,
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
      action: 'excited_share',
      moodDominant: moodDecision?.moodDominant || 'excite',
      sourceLabel,
      shareImagePath,
      picked: best.item,
    };
  }

  return {
    getWatchlist,
    manageWatchlist,
    readTweetByUrl,
    runAutonomousXSurf,
    getRecentDigest: (limit = 6) => recentDigest.slice(0, Math.max(1, limit)),
  };
}
