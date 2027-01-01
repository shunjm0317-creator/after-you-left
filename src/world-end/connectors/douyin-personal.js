/**
 * 「世界的尽头 v3.0」抖音个人动态连接器与 7 天算法去噪漏斗 (src/world-end/connectors/douyin-personal.js)
 *
 * 蓝图 §4.6 与 Phase 5 规范：
 * 1. 直接复用现有 src/douyin-cdp.js 浏览器会话（绝不另起多余浏览器进程）；
 * 2. 每 6–12h 低频只读采集主人自己的公开作品、喜欢与收藏摘要；
 * 3. 强制 7 天跨 >=2 生物日且命中 >=3 次算法去噪漏斗：
 *    单次手滑点赞/偶发算法推荐绝不污染画像，仅真正跨多天稳定偏好的主题才放行入 world_end_ext_events；
 * 4. 主人本人新发公开作品（<=3h）可走第 11 号钩子（A 级坦荡甩图关心）。
 */
import crypto from 'node:crypto';
import {
  cleanStr,
  computeBioDayKey,
  redactSensitivePii,
} from '../schema.js';
import { scoreExternalEventSnr } from './wechat-moect.js';
import { evaluateSocialPostEmotion } from './x-personal.js';

const SEVEN_DAYS_MS = 7 * 86_400_000;
const MIN_BIO_DAYS = 2;
const MIN_HITS = 3;

export function extractDouyinThemeKey(item = {}) {
  const tags = Array.isArray(item.tags) ? item.tags : [];
  if (tags.length > 0) {
    const firstTag = cleanStr(String(tags[0]).replace(/^#+/, ''), 20).toLowerCase();
    if (firstTag.length >= 2) return firstTag;
  }
  const text = cleanStr(item.title || item.desc || item.text || '', 80);
  const hashTagM = /#([^\s#]{2,16})/.exec(text);
  if (hashTagM) return hashTagM[1].toLowerCase();
  const zh = text.match(/[\u4e00-\u9fa5]{2,6}/g) || [];
  return zh[0] ? zh[0].toLowerCase() : '';
}

/**
 * 纯内存 + SQLite 7 天跨生物日算法去噪漏斗：
 * 只有 7 天内跨 >=2 个独立生物日 且 命中 >=3 次的主题才返回 promoted=true。
 */
export function createDouyinDenoisingFunnel({ getCircadianStatus = () => null } = {}) {
  // themeKey -> [{ tsMs, bioDayKey, title, itemId }]
  const buckets = new Map();

  function prune(nowMs) {
    const cutoff = nowMs - SEVEN_DAYS_MS;
    for (const [k, list] of buckets.entries()) {
      const kept = list.filter((x) => x.tsMs >= cutoff);
      if (!kept.length) buckets.delete(k);
      else buckets.set(k, kept);
    }
  }

  function observeLikeOrFavorite(item = {}, nowMs = Date.now()) {
    prune(nowMs);
    const themeKey = extractDouyinThemeKey(item);
    if (!themeKey) return { accepted: false, promoted: false, reason: 'no_theme_key' };

    const tsMs = Number(item.tsMs ?? item.createdAtMs) || nowMs;
    const circ = getCircadianStatus?.(tsMs) || null;
    const bioDayKey = computeBioDayKey(tsMs, circ);
    const itemId = String(item.id || crypto.createHash('sha1').update(`${themeKey}:${tsMs}:${item.title || ''}`).digest('hex').slice(0, 12));

    const arr = buckets.get(themeKey) || [];
    if (arr.some((x) => x.itemId === itemId)) {
      return { accepted: false, promoted: false, reason: 'duplicate_item', themeKey };
    }
    arr.push({ tsMs, bioDayKey, title: cleanStr(item.title || item.desc || '', 80), itemId });
    buckets.set(themeKey, arr);

    const distinctDays = new Set(arr.map((x) => x.bioDayKey)).size;
    const hits = arr.length;
    const promoted = distinctDays >= MIN_BIO_DAYS && hits >= MIN_HITS;
    return {
      accepted: true,
      promoted,
      themeKey,
      hits,
      distinctDays,
      samples: arr.slice(-4).map((x) => x.title).filter(Boolean),
    };
  }

  return {
    observeLikeOrFavorite,
    getPromotedThemes: (nowMs = Date.now()) => {
      prune(nowMs);
      const out = [];
      for (const [themeKey, list] of buckets.entries()) {
        const distinctDays = new Set(list.map((x) => x.bioDayKey)).size;
        if (list.length >= MIN_HITS && distinctDays >= MIN_BIO_DAYS) {
          out.push({ themeKey, hits: list.length, distinctDays });
        }
      }
      return out.sort((a, b) => b.hits - a.hits);
    },
    getStats: (nowMs = Date.now()) => {
      prune(nowMs);
      let promotedThemes = 0;
      for (const list of buckets.values()) {
        if (list.length >= MIN_HITS && new Set(list.map((x) => x.bioDayKey)).size >= MIN_BIO_DAYS) {
          promotedThemes += 1;
        }
      }
      return { trackedThemes: buckets.size, promotedThemes };
    },
  };
}

export function createDouyinPersonalConnector({
  runtimeDb,
  getConfig = () => ({}),
  getDouyinCdp = () => null,
  getDouyinWatch = () => null,
  worldEndManager = null,
  perceptionHub = null,
  sceneSocialHooks = null,
  getCircadianStatus = () => null,
  chatJsonFn = null,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const funnel = createDouyinDenoisingFunnel({ getCircadianStatus });
  const seenOwnWorkIds = new Set();
  const sameDayRawSamples = []; // 近 24h 原始喜欢/收藏摘要（专供每日全景蒸馏看当日情绪氛围，不直接晋升长期爱好）
  let timer = null;
  let polling = false;
  let pendingPersonalPoll = false;

  function pruneSameDaySamples(nowMs) {
    const cutoff = nowMs - 24 * 3_600_000;
    while (sameDayRawSamples.length > 0 && sameDayRawSamples[0].tsMs < cutoff) {
      sameDayRawSamples.shift();
    }
    if (sameDayRawSamples.length > 24) {
      sameDayRawSamples.splice(0, sameDayRawSamples.length - 24);
    }
  }

  function recordSameDaySample(item, kindLabel, nowMs) {
    pruneSameDaySamples(nowMs);
    const title = redactSensitivePii(cleanStr(item?.title || item?.desc || item?.text || '', 90), 90);
    if (!title) return;
    const id = String(item?.id || title.slice(0, 24));
    if (sameDayRawSamples.some((x) => x.id === id)) return;
    sameDayRawSamples.push({ id, kind: kindLabel, title, tsMs: Number(item?.tsMs ?? item?.createdAtMs) || nowMs });
  }

  function getRecentSameDayLikes(nowMs = now()) {
    pruneSameDaySamples(nowMs);
    return sameDayRawSamples.slice(-12).map((x) => ({ ...x }));
  }

  function ensureDouyinSourceRow() {
    if (!worldEndManager?.sources) return null;
    const existing = worldEndManager.sources.list({ provider: 'douyin_personal' })[0];
    if (existing) return existing;
    const created = worldEndManager.sources.create({
      provider: 'douyin_personal',
      distillRole: 'rolling',
      label: '抖音个人动态（去噪）',
      relationContext: 'public_self',
      enabled: true,
      config: { denoiseDays: 7, minBioDays: MIN_BIO_DAYS, minHits: MIN_HITS },
    });
    return created?.source || null;
  }

  /**
   * 消费一批抖音个人动态数据（支持实机 CDP 抓取或测试注入）：
   * - likes / favorites 严格走 7 天跨 2 生物日 >=3 次去噪漏斗，偶发点赞 0 污染；
   * - ownWorks（本人公开作品）直接落库，近 3h 内可评估触发第 11 号甩图共鸣。
   */
  async function ingestPersonalSnapshot({ ownWorks = [], likes = [], favorites = [] } = {}, nowMs = now()) {
    const src = ensureDouyinSourceRow();
    const db = runtimeDb || worldEndManager?._internals?.runtimeDb;
    if (!src || !db) return { ok: false, error: '未就绪' };

    const circ = getCircadianStatus?.(nowMs) || null;
    const insertStmt = db.prepare(`
      INSERT OR IGNORE INTO world_end_ext_events (
        source_id, dedupe_key, ts_ms, bio_day_key, is_owner, relation_context,
        kind, text_clean, char_len, snr_cluster, snr_score, distilled_batch_id
      ) VALUES (?, ?, ?, ?, 1, 'public_self', ?, ?, ?, ?, ?, '')
    `);

    let promotedThemes = 0;
    let filteredNoise = 0;
    let worksInserted = 0;
    let hooked = 0;

    // 1) 喜欢与收藏：
    //    - 同步留存 24h 轻量样本给「每日全景蒸馏」感知当日情绪氛围；
    //    - 写入长期稳定爱好仍严格通过 7 天跨 2 生物日 >=3 次去噪漏斗，绝不让单次手滑污染长期爱好！
    for (const item of likes) recordSameDaySample(item, '喜欢', nowMs);
    for (const item of favorites) recordSameDaySample(item, '收藏', nowMs);
    for (const item of [...likes, ...favorites]) {
      const fRes = funnel.observeLikeOrFavorite(item, nowMs);
      if (!fRes.promoted) {
        filteredNoise += 1;
        continue;
      }
      const textClean = redactSensitivePii(
        `近期持续关注的抖音主题「${fRes.themeKey}」（跨 ${fRes.distinctDays} 天共 ${fRes.hits} 次，如：${fRes.samples.slice(0, 2).join(' / ')}）`,
        300,
      );
      const bioDay = computeBioDayKey(nowMs, circ);
      const dedupeKey = `dy:theme:${fRes.themeKey}:${bioDay}`;
      const r = insertStmt.run(src.sourceId, dedupeKey, nowMs, bioDay, 'like', textClean, textClean.length, 'deep', 4.5);
      if (r.changes > 0) promotedThemes += 1;
    }

    // 2) 本人公开作品：入库 + 近 3h 评估触发第 11 号钩子
    for (const work of ownWorks) {
      const wid = String(work.id || '').trim();
      const textClean = redactSensitivePii(work.title || work.desc || work.text || '', 320);
      if (!wid || !textClean) continue;
      const tsMs = Number(work.createdAtMs ?? work.tsMs) || nowMs;
      const bioDay = computeBioDayKey(tsMs, circ);
      const snr = scoreExternalEventSnr(textClean, { tsMs, isOwner: true, kind: 'post' });
      const r = insertStmt.run(src.sourceId, `dy:work:${wid}`, tsMs, bioDay, 'post', textClean, textClean.length, snr.cluster, snr.score);
      if (r.changes > 0) worksInserted += 1;

      if (!seenOwnWorkIds.has(wid) && (nowMs - tsMs) <= 3 * 3_600_000) {
        seenOwnWorkIds.add(wid);
        const evalRes = await evaluateSocialPostEmotion({ text: textClean }, { chatJsonFn });
        if (evalRes.careWorthy && sceneSocialHooks?.triggerSocialPostMood) {
          const hr = await sceneSocialHooks.triggerSocialPostMood({
            platform: 'douyin',
            postId: wid,
            authorName: work.authorName || '主人',
            text: textClean,
            publishedAtMs: tsMs,
            thumbnailUrl: work.thumbnailUrl || '',
            moodHint: evalRes.moodHint,
            intensity: evalRes.intensity,
            nowMs,
          });
          if (hr?.ok) hooked += 1;
        }
      }
    }

    perceptionHub?.updateSocialStatus?.({ douyinLastPollAtMs: nowMs, douyinLastError: '' });
    return {
      ok: true,
      worksInserted,
      promotedThemes,
      filteredNoise,
      hooked,
      funnelStats: funnel.getStats(nowMs),
    };
  }

  async function pollOnce({ inlineSnapshot = null, force = false } = {}) {
    if (polling) return { ok: false, reason: 'busy' };
    const socCfg = getConfig()?.socialWatch || {};
    if (!socCfg.douyinPersonalEnabled && !inlineSnapshot) {
      return { ok: false, reason: 'douyin_personal_disabled' };
    }
    // 温和让行机制：若自驱正在刷抖音且非手动强制采集，先挂待办等本轮刷完顺势复用浏览器秒采，零切屏打断
    if (!inlineSnapshot && !force) {
      const watchRunning = Boolean(getDouyinWatch?.()?.getWatchSnapshot?.()?.runtime?.running);
      if (watchRunning) {
        pendingPersonalPoll = true;
        log?.('[douyin-personal] 检测到自驱正在刷抖音，已挂起 8h 采集待本轮结束后顺势执行（温和让行）');
        return { ok: true, deferred: true, reason: 'yield_to_active_watch' };
      }
    }
    pendingPersonalPoll = false;
    polling = true;
    const nowMs = now();
    try {
      if (inlineSnapshot) {
        return await ingestPersonalSnapshot(inlineSnapshot, nowMs);
      }
      const cdp = getDouyinCdp?.();
      if (!cdp || (typeof cdp.getRuntimeStatus !== 'function' && typeof cdp.getStatus !== 'function')) {
        return { ok: false, reason: 'douyin_cdp_unavailable' };
      }
      const st = typeof cdp.getRuntimeStatus === 'function'
        ? await cdp.getRuntimeStatus()
        : await cdp.getStatus();
      const canRunHeadlessEdge = !st?.connected && Boolean(st?.hasSavedProfile) && typeof cdp.fetchOwnerPersonalSummary === 'function';
      if (!st?.connected && !canRunHeadlessEdge) {
        return { ok: false, reason: 'douyin_cdp_not_connected' };
      }
      // 复用已有 Edge CDP 连接（或未开窗时以 Edge 无头静默拉起已登录资料目录）安全只读查询本人作品 / 喜欢 / 收藏摘要
      if (typeof cdp.fetchOwnerPersonalSummary === 'function') {
        const snap = await cdp.fetchOwnerPersonalSummary({ allowHeadlessFallback: canRunHeadlessEdge });
        if (snap && snap.ok === false) {
          const reason = snap.reason || snap.error || 'profile_fetch_failed';
          perceptionHub?.updateSocialStatus?.({ douyinLastPollAtMs: nowMs, douyinLastError: reason });
          return { ok: false, reason, blocked: Boolean(snap.blocked) };
        }
        return await ingestPersonalSnapshot(snap || {}, nowMs);
      }
      perceptionHub?.updateSocialStatus?.({ douyinLastPollAtMs: nowMs, douyinLastError: '' });
      return { ok: true, worksInserted: 0, promotedThemes: 0, filteredNoise: 0, note: 'cdp_ready_idle' };
    } catch (err) {
      const msg = cleanStr(err?.message || String(err), 120);
      perceptionHub?.updateSocialStatus?.({ douyinLastPollAtMs: nowMs, douyinLastError: msg });
      log?.(`[douyin-personal] 采集异常（静默降级）: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      polling = false;
    }
  }

  function start() {
    stop();
    const socCfg = getConfig()?.socialWatch || {};
    if (!socCfg.douyinPersonalEnabled) return;
    const intervalMs = Math.max(2, Number(socCfg.douyinPollIntervalHours) || 8) * 3_600_000;
    timer = setInterval(() => { void pollOnce().catch(() => {}); }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function onAutonomousWatchStopped({ delayMs = 1500 } = {}) {
    if (!pendingPersonalPoll || polling) return false;
    pendingPersonalPoll = false;
    const waitMs = Math.max(0, Number(delayMs) || 0);
    if (waitMs === 0) {
      return pollOnce({ force: true }).catch(() => ({ ok: false }));
    }
    // 稍延 1.5s 等视频暂停稳态后顺势复用同一浏览器秒采
    const t = setTimeout(() => {
      void pollOnce({ force: true }).catch(() => {});
    }, waitMs);
    t.unref?.();
    return true;
  }

  return {
    start,
    stop,
    syncConfig: () => start(),
    pollOnce,
    ingestPersonalSnapshot,
    getRecentSameDayLikes,
    getPromotedThemes: (ts = now()) => funnel.getPromotedThemes(ts),
    getFunnelStats: () => funnel.getStats(now()),
    isPolling: () => polling,
    hasPendingPoll: () => pendingPersonalPoll,
    onAutonomousWatchStopped,
  };
}
