/**
 * 三平台统一冲浪引擎、视频精力点预算状态机与跨平台见闻池 (src/autonomy/unified-surf-engine.js)
 *
 * 职责：
 * 1. 视频精力点预算状态机（抖音 & B 站共用）：
 *    - 默认单轮 6 点：<=3m (180s) 耗 1 点 (light)，3~10m (180~600s) 耗 2 点 (deep)，>10m / 直播 / 广告 / 低质粗俗直接 0 点划走；
 *    - 剩 1 点遇 3~10m 直接 0 点划走继续找短片；
 *    - 单轮连续跳过上限 8 条防空转 + 12 分钟隐性安全超时网。
 * 2. 统一冲浪管道（抖音 / B 站 / X）：
 *    - 去重 -> 0-Token 共鸣度打分 -> 统一写入跨平台见闻池 (surf_digest) -> 心情引擎单一裁判（单轮温和愉悦度反哺 <=1 次）；
 *    - excited_share 带封面/关键帧/凭证卡 + 链接入主人私聊高优思绪，casual_outbox 轻放信箱，silent_digest 静默留痕。
 * 3. 统一冲浪见闻上下文构建与三平台运行状态汇总（供前端 Apple Widgets 卡片消费）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeContentResonance } from './interest-feed.js';
import { resolveSurfShareAction } from './mood-engine.js';
import { get4amBeijingDayKey } from './drive-engine.js';
import { rowToOutboxObj } from './outbox-planner.js';

const AD_OR_LOW_QUALITY_RE = /(?:小黄车|点击下方|左下角链接|直播间福利|限时秒杀|下单立减|拍一发二|带货专享|纯广告|赞助推广|点击购买|拼单|券后价|原价\d+现价|低俗恶搞|引战挂人)/i;
const LIVE_HINT_RE = /(?:正在直播|直播中|进入直播间|连麦PK)/i;

export function parseDurationToSec(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.max(0, Math.round(Number(s)));
  }
  const parts = s.split(':').map((p) => Number(p.trim()));
  if (parts.length >= 2 && parts.length <= 3 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
    if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
    return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  return 0;
}

export function isLowQualityOrAdVideo({ title = '', author = '', tags = [], isAd = false, isLive = false } = {}) {
  if (isAd || isLive) return true;
  const hay = `${String(title || '')} ${String(author || '')} ${Array.isArray(tags) ? tags.join(' ') : ''}`;
  if (!hay.trim()) return false;
  if (AD_OR_LOW_QUALITY_RE.test(hay)) return true;
  if (LIVE_HINT_RE.test(hay)) return true;
  return false;
}

export function createVideoBudgetTracker({
  maxPoints = 6,
  maxConsecutiveSkips = 8,
  shortMaxSec = 180,
  longMaxSec = 600,
  maxDurationMs = 12 * 60_000,
  startedAtMs = Date.now(),
} = {}) {
  const maxP = Math.max(1, Math.min(20, Math.round(Number(maxPoints) || 6)));
  const maxS = Math.max(2, Math.min(30, Math.round(Number(maxConsecutiveSkips) || 8)));
  return {
    maxPoints: maxP,
    remaining: maxP,
    spent: 0,
    maxConsecutiveSkips: maxS,
    consecutiveSkips: 0,
    totalSkips: 0,
    watchedCount: 0,
    lightCount: 0,
    deepCount: 0,
    shortMaxSec: Math.max(30, Number(shortMaxSec) || 180),
    longMaxSec: Math.max(180, Number(longMaxSec) || 600),
    maxDurationMs: Math.max(60_000, Number(maxDurationMs) || 12 * 60_000),
    startedAtMs: Number(startedAtMs) || Date.now(),
    stopped: false,
    stopReason: '',
  };
}

/**
 * 单条视频预算裁决状态机：
 * 1) alreadySeen / isLive / isAd / isLowQuality -> 0 点划走（不展评防算法污染）
 * 2) durationSec > 600 -> 0 点划走
 * 3) 180 < durationSec <= 600 -> 剩 1 点则 0 点划走续找短片；否则耗 2 点进入 deep 深度阅读
 * 4) durationSec <= 180（含 0 / 图文兜底）-> 耗 1 点进入 light 轻阅读
 */
export function evaluateVideoBudgetStep(tracker, {
  durationSec = 0,
  isLive = false,
  isAd = false,
  isLowQuality = false,
  alreadySeen = false,
  nowMs = Date.now(),
} = {}) {
  if (!tracker) throw new Error('tracker required');
  if (tracker.stopped || tracker.remaining <= 0) {
    tracker.stopped = true;
    tracker.stopReason = tracker.stopReason || 'budget_exhausted';
    return { watch: false, cost: 0, depth: 'skip', reason: tracker.stopReason, shouldStop: true, stopReason: tracker.stopReason };
  }
  if (nowMs - tracker.startedAtMs >= tracker.maxDurationMs) {
    tracker.stopped = true;
    tracker.stopReason = 'timeout_12m';
    return { watch: false, cost: 0, depth: 'skip', reason: 'timeout_12m', shouldStop: true, stopReason: 'timeout_12m' };
  }

  const recordSkip = (reason) => {
    tracker.consecutiveSkips += 1;
    tracker.totalSkips += 1;
    const hitCap = tracker.consecutiveSkips >= tracker.maxConsecutiveSkips;
    if (hitCap) {
      tracker.stopped = true;
      tracker.stopReason = 'max_consecutive_skips';
    }
    return {
      watch: false,
      cost: 0,
      depth: 'skip',
      reason,
      shouldStop: hitCap,
      stopReason: hitCap ? 'max_consecutive_skips' : '',
    };
  };

  if (alreadySeen) return recordSkip('already_seen');
  if (isLive) return recordSkip('live');
  if (isAd) return recordSkip('ad');
  if (isLowQuality) return recordSkip('low_quality');

  const sec = parseDurationToSec(durationSec);
  if (sec > tracker.longMaxSec) {
    return recordSkip('gt_10m');
  }

  if (sec > tracker.shortMaxSec) {
    if (tracker.remaining < 2) {
      return recordSkip('remaining_lt_2');
    }
    tracker.remaining -= 2;
    tracker.spent += 2;
    tracker.consecutiveSkips = 0;
    tracker.watchedCount += 1;
    tracker.deepCount += 1;
    const done = tracker.remaining <= 0;
    if (done) {
      tracker.stopped = true;
      tracker.stopReason = 'budget_exhausted';
    }
    return {
      watch: true,
      cost: 2,
      depth: 'deep',
      reason: 'watch_deep_3_10m',
      shouldStop: done,
      stopReason: done ? 'budget_exhausted' : '',
    };
  }

  // <= 3m (or 0 / image post fallback) -> 1 point light watch
  tracker.remaining -= 1;
  tracker.spent += 1;
  tracker.consecutiveSkips = 0;
  tracker.watchedCount += 1;
  tracker.lightCount += 1;
  const done = tracker.remaining <= 0;
  if (done) {
    tracker.stopped = true;
    tracker.stopReason = 'budget_exhausted';
  }
  return {
    watch: true,
    cost: 1,
    depth: 'light',
    reason: 'watch_light_le_3m',
    shouldStop: done,
    stopReason: done ? 'budget_exhausted' : '',
  };
}

export async function saveSurfMediaToCache({
  stateDir = '',
  coverUrl = '',
  base64Image = '',
  bytes = null,
  fetchCoverBytes = null,
} = {}) {
  if (!stateDir) return '';
  try {
    let buf = null;
    let ext = '.jpg';
    if (Buffer.isBuffer(bytes) && bytes.length > 0) {
      buf = bytes;
    } else if (base64Image && typeof base64Image === 'string') {
      const cleaned = base64Image.replace(/^data:image\/([a-zA-Z0-9+.-]+);base64,/, (_, mime) => {
        if (/png/i.test(mime)) ext = '.png';
        else if (/webp/i.test(mime)) ext = '.webp';
        return '';
      });
      buf = Buffer.from(cleaned, 'base64');
    } else if (coverUrl && /^https?:\/\//i.test(coverUrl) && typeof fetchCoverBytes === 'function') {
      const res = await fetchCoverBytes(coverUrl);
      if (Buffer.isBuffer(res) && res.length > 0) {
        buf = res;
      } else if (res && Buffer.isBuffer(res.bytes) && res.bytes.length > 0) {
        buf = res.bytes;
        if (/png/i.test(String(res.mimeType || ''))) ext = '.png';
        else if (/webp/i.test(String(res.mimeType || ''))) ext = '.webp';
      }
    }
    if (!buf || buf.length < 64) return '';
    const cacheDir = path.join(stateDir, 'media-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
    const outPath = path.join(cacheDir, `img_${hash}${ext}`);
    if (!fs.existsSync(outPath)) {
      fs.writeFileSync(outPath, buf);
    }
    return outPath;
  } catch {
    return '';
  }
}

function platformDisplayName(platform) {
  if (platform === 'douyin') return '抖音';
  if (platform === 'bili') return 'B站';
  if (platform === 'x') return 'X';
  return String(platform || '冲浪');
}

function categoryForPlatform(platform) {
  if (platform === 'douyin') return 'douyin_share';
  if (platform === 'bili') return 'bili_share';
  if (platform === 'x') return 'x_share';
  return 'surf_share';
}

export function createUnifiedSurfEngine({
  repo,
  moodEngine = null,
  getPublicInterestSeeds = () => ({ seeds: [] }),
  getCfg = () => ({}),
  broadcast = () => {},
  stateDir = '',
  fetchCoverBytes = null,
  log = () => {},
} = {}) {
  /**
   * 统一冲浪管道（抖音 / B 站 / X 共用）：
   * 去重 -> 0-Token 共鸣度打分 -> 落统一见闻池 (surf_digest) -> 心情引擎单一裁判（单轮温和愉悦度反哺 <=1 次）-> 按裁决入信箱或静默留痕
   */
  async function processSurfBatch({
    platform = 'douyin',
    items = [],
    seeds = null,
    nowMs = Date.now(),
    skipThoughtEnqueue = false,
  } = {}) {
    const plat = ['douyin', 'bili', 'x'].includes(platform) ? platform : 'douyin';
    const rawList = Array.isArray(items) ? items : [];
    const activeSeeds = Array.isArray(seeds) ? seeds : (getPublicInterestSeeds(nowMs)?.seeds || []);

    const scored = [];
    const localSeen = new Set();
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') continue;
      const itemId = String(raw.itemId || raw.bvid || raw.tweetId || raw.videoId || raw.id || '').trim()
        || crypto.createHash('sha1').update(`${plat}|${raw.url || ''}|${raw.title || ''}`).digest('hex').slice(0, 12);
      const dedupeKey = `${plat}:${itemId}`;
      if (localSeen.has(dedupeKey)) continue;
      localSeen.add(dedupeKey);
      if (repo?.hasSurfDigestDedupeKey?.(dedupeKey, { maxAgeMs: 48 * 3600_000, nowMs })) {
        continue;
      }

      const title = String(raw.title || raw.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!title) continue;
      const author = String(raw.author || raw.authorHandle || raw.ownerName || '').trim().slice(0, 64);
      const url = String(raw.url || '').trim().slice(0, 320);
      const tags = Array.isArray(raw.tags) ? raw.tags : [];
      const extraText = [
        title,
        raw.summary || '',
        raw.desc || '',
        ...(Array.isArray(raw.danmaku) ? raw.danmaku.slice(0, 5) : []),
        ...(Array.isArray(raw.comments) ? raw.comments.slice(0, 5).map((c) => (typeof c === 'string' ? c : (c?.message || c?.text || ''))) : []),
        ...(Array.isArray(raw.subtitleLines) ? raw.subtitleLines.slice(0, 12) : []),
      ].filter(Boolean).join(' ');

      const resInfo = computeContentResonance({
        text: extraText,
        authorHandle: raw.authorHandle || author,
        tags,
        seeds: activeSeeds,
        watchlistEntry: raw.watchlistEntry || null,
        engagementScore: Number(raw.engagementScore) || 0,
      });

      const summary = String(
        raw.summary
        || (Array.isArray(raw.comments) && raw.comments.length
          ? `热评：${String(typeof raw.comments[0] === 'string' ? raw.comments[0] : (raw.comments[0]?.message || '')).slice(0, 70)}`
          : '')
        || (Array.isArray(raw.danmaku) && raw.danmaku.length ? `弹幕：${String(raw.danmaku[0]).slice(0, 60)}` : '')
        || title,
      ).replace(/\s+/g, ' ').trim().slice(0, 220);

      scored.push({
        raw,
        itemId,
        dedupeKey,
        title,
        author,
        url,
        summary,
        durationSec: parseDurationToSec(raw.durationSec ?? raw.duration ?? 0),
        budgetCost: Math.max(0, Math.min(2, Number(raw.budgetCost) || 1)),
        depth: raw.depth === 'deep' ? 'deep' : 'light',
        resonance: resInfo.resonance,
        matchedSeeds: resInfo.matchedSeeds,
        isFocusWatch: Boolean(raw.isFocusWatch || resInfo.isFocusWatch),
        coverUrl: String(raw.coverUrl || '').trim(),
        base64Image: String(raw.base64Image || raw.previewBase64 || '').trim(),
        imagePath: String(raw.imagePath || '').trim(),
      });
    }

    if (!scored.length) {
      return {
        ok: true,
        platform: plat,
        digestedCount: 0,
        bestItem: null,
        shareAction: 'none',
        thought: null,
        items: [],
      };
    }

    scored.sort((a, b) => (b.resonance - a.resonance) || ((b.isFocusWatch ? 1 : 0) - (a.isFocusWatch ? 1 : 0)));
    const best = scored[0];

    // 心情引擎单一裁判 + 单轮最多 1 次温和愉悦度反哺（带心情引擎内置习惯化冷却）
    let bestDecision = { action: 'silent_digest', moodDominant: 'calm', reason: '静默留痕' };
    if (moodEngine && typeof moodEngine.evaluateSurfStimulus === 'function') {
      bestDecision = moodEngine.evaluateSurfStimulus({
        resonance: best.resonance,
        isFocusWatch: best.isFocusWatch,
        topic: best.matchedSeeds[0] || best.title.slice(0, 24),
        platform: plat,
        nowMs,
      });
    } else if (moodEngine && typeof moodEngine.getSnapshot === 'function') {
      bestDecision = resolveSurfShareAction(moodEngine.getSnapshot(nowMs), {
        resonance: best.resonance,
        isFocusWatch: best.isFocusWatch,
        nowMs,
      });
    } else {
      bestDecision = resolveSurfShareAction(null, {
        resonance: best.resonance,
        isFocusWatch: best.isFocusWatch,
        nowMs,
      });
    }

    // 所有条目统一写入跨平台见闻池 (surf_digest)
    const savedRows = [];
    for (let i = 0; i < scored.length; i += 1) {
      const it = scored[i];
      const act = i === 0 ? (bestDecision.action || 'silent_digest') : 'silent_digest';
      it.shareAction = act;
      const saved = repo?.upsertSurfDigest?.({
        platform: plat,
        itemId: it.itemId,
        dedupeKey: it.dedupeKey,
        title: it.title,
        author: it.author,
        url: it.url,
        summary: it.summary,
        durationSec: it.durationSec,
        budgetCost: it.budgetCost,
        depth: it.depth,
        resonance: it.resonance,
        shareAction: act,
        matchedSeeds: it.matchedSeeds,
        tsMs: nowMs + i,
      });
      if (saved) savedRows.push(saved);
    }

    let savedThought = null;
    if (!skipThoughtEnqueue && (bestDecision.action === 'excited_share' || bestDecision.action === 'casual_outbox')) {
      let mediaPath = best.imagePath || '';
      if (bestDecision.action === 'excited_share' && !mediaPath && (best.coverUrl || best.base64Image)) {
        mediaPath = await saveSurfMediaToCache({
          stateDir,
          coverUrl: best.coverUrl,
          base64Image: best.base64Image,
          fetchCoverBytes,
        });
      }
      const platLabel = platformDisplayName(plat);
      const isExcited = bestDecision.action === 'excited_share';
      const thoughtTitle = `刷${platLabel}看到「${best.title.slice(0, 44)}」`;
      const angle = isExcited
        ? `刚在${platLabel}刷到很戳中胃口的内容${best.matchedSeeds.length ? `（和「${best.matchedSeeds[0]}」有关）` : ''}，忍不住想顺手分享给主人`
        : `逛${platLabel}随手看到的有趣内容，回头闲聊顺口提一句`;
      const saved = repo?.upsertThought?.({
        sourceKey: best.dedupeKey,
        category: categoryForPlatform(plat),
        title: thoughtTitle,
        angle,
        evidence: {
          platform: plat,
          itemId: best.itemId,
          rawTitle: best.title,
          author: best.author,
          url: best.url,
          summary: best.summary,
          depth: best.depth,
          resonance: best.resonance,
          matchedSeeds: best.matchedSeeds,
          shareAction: bestDecision.action,
          moodDominant: bestDecision.moodDominant || 'calm',
          imagePath: mediaPath || undefined,
          coverUrl: best.coverUrl || undefined,
        },
        urgency: isExcited ? 0.74 : 0.48,
        priority: isExcited ? 86 : 68,
        ttlMs: (isExcited ? 6 : 10) * 3600_000,
        nowMs,
      });
      if (saved) {
        savedThought = rowToOutboxObj(saved);
        try { broadcast('outbox_delta', { action: 'upsert', thought: savedThought }); } catch {}
      }
    }

    log?.(`[unified-surf] ${plat} 统一管道结算：入池 ${savedRows.length} 条，最高共鸣 ${best.resonance} -> ${bestDecision.action}`);
    return {
      ok: true,
      platform: plat,
      digestedCount: savedRows.length,
      bestItem: best,
      shareAction: bestDecision.action || 'silent_digest',
      moodDecision: bestDecision,
      thought: savedThought,
      items: scored,
    };
  }

  function listRecentDigest({ limit = 24, platform = '', maxAgeHours = 72, nowMs = Date.now() } = {}) {
    return repo?.listSurfDigest?.({ limit, platform, maxAgeHours, nowMs }) || [];
  }

  function buildSurfDigestContextLine({ limit = 3, maxAgeHours = 24, nowMs = Date.now() } = {}) {
    const rows = listRecentDigest({ limit: Math.max(1, Math.min(5, Number(limit) || 3)), maxAgeHours, nowMs });
    if (!rows.length) return '';
    const parts = rows.map((r) => {
      const p = platformDisplayName(r.platform);
      const authorPart = r.author ? `(@${r.author.slice(0, 16)})` : '';
      const sum = String(r.summary || '').trim();
      const shortSum = sum && sum !== r.title ? `：${sum.slice(0, 48)}` : '';
      return `[${p}] ${String(r.title || '').slice(0, 40)}${authorPart}${shortSum}`;
    });
    return `【今日冲浪见闻（仅聊到相关话题或自然闲聊时可顺口提及，绝不硬塞）】${parts.join('；')}`;
  }

  function getSurfStatusSummary({ cfg = null, nowMs = Date.now() } = {}) {
    const liveCfg = cfg || repo?.getConfigRecord?.()?.config || {};
    const surfCfg = liveCfg?.lanes?.surf || {};
    const dk = get4amBeijingDayKey(nowMs);
    const globalQ = repo?.getQuotaRow?.('surf', dk) || {};
    const globalCdRemainMin = Number(globalQ.cooldown_until_ms) > nowMs
      ? Math.max(1, Math.ceil((Number(globalQ.cooldown_until_ms) - nowMs) / 60_000))
      : 0;

    const buildPlat = (plat, pCfg) => {
      const q = repo?.getQuotaRow?.(`surf:${plat}`, dk) || {};
      const backoffRemainMin = Number(q.platform_cooldown_until_ms) > nowMs
        ? Math.max(1, Math.ceil((Number(q.platform_cooldown_until_ms) - nowMs) / 60_000))
        : 0;
      return {
        platform: plat,
        enabled: Boolean(pCfg?.enabled),
        sentToday: Number(q.sent_count) || 0,
        inflight: Number(q.inflight_count) || 0,
        dailyCap: Number(pCfg?.dailyCap) || 3,
        lastFiredAt: Number(q.last_fired_at_ms) || 0,
        backoffUntil: Number(q.platform_cooldown_until_ms) || 0,
        backoffRemainMin,
        failStreak: Number(q.fail_streak) || 0,
        budgetPoints: Number(pCfg?.budgetPoints) || undefined,
        maxPosts: Number(pCfg?.maxPosts) || undefined,
      };
    };

    const xLedger = repo?.getKv?.('x_interaction_ledger', nowMs) || {};
    const xDayMatch = xLedger.dayKey === dk;
    const xCircuitRemainMin = Number(xLedger.circuitUntilMs) > nowMs
      ? Math.max(1, Math.ceil((Number(xLedger.circuitUntilMs) - nowMs) / 60_000))
      : 0;

    return {
      dayKey: dk,
      enabled: surfCfg.enabled !== false,
      globalCooldownMin: Number(surfCfg.cooldownMin) || 40,
      globalCooldownRemainMin: globalCdRemainMin,
      globalSentToday: Number(globalQ.sent_count) || 0,
      allowGroupProactiveMeme: surfCfg.allowGroupProactiveMeme === true,
      platforms: {
        douyin: buildPlat('douyin', surfCfg.douyin || { enabled: surfCfg.douyinEnabled }),
        bili: buildPlat('bili', surfCfg.bili || { enabled: surfCfg.biliEnabled }),
        x: {
          ...buildPlat('x', surfCfg.x || { enabled: surfCfg.xEnabled }),
          allowLike: surfCfg.x?.allowLike === true,
          likedToday: xDayMatch ? (Number(xLedger.likedToday) || 0) : 0,
          dailyLikeCap: Number(surfCfg.x?.dailyLikeCap) || 6,
          allowComment: surfCfg.x?.allowComment === true,
          commentMode: surfCfg.x?.commentMode === 'auto' ? 'auto' : 'draft',
          commentedToday: xDayMatch ? (Number(xLedger.commentedToday) || 0) : 0,
          dailyCommentCap: Number(surfCfg.x?.dailyCommentCap) || 2,
          circuitUntilMs: Number(xLedger.circuitUntilMs) || 0,
          circuitRemainMin: xCircuitRemainMin,
          circuitReason: xCircuitRemainMin > 0 ? String(xLedger.circuitReason || '') : '',
          pendingDraftsCount: (repo?.listSurfXDrafts?.({ status: 'pending', limit: 30 }) || []).length,
        },
      },
    };
  }

  return {
    processSurfBatch,
    listRecentDigest,
    buildSurfDigestContextLine,
    getSurfStatusSummary,
  };
}
