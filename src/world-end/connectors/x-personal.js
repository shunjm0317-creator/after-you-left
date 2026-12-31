/**
 * 「世界的尽头 v3.0」X (Twitter) 个人连接器 (src/world-end/connectors/x-personal.js)
 *
 * 蓝图 §4.6 规范：
 * 1. 冷启动（0 风控）：解析官方 X Archive `data/tweets.js`（自动剥离 `window.YTD.tweets.part0 = ` 前缀）
 *    或标准 JSON 数组，跳过纯转推 (RT @)，导入 world_end_ext_events 供「一次性底色蒸馏 (anchor)」；
 * 2. 长期低频只读：仅盯主人自己的 1 个账号（15–30m 轮询或手动同步），不碰他人列表；
 * 3. 新发情绪推文（<=3h）走 0-Token 预筛 + 轻量副模型研判 (scene_social_eval) -> 命中即触发第 11 号钩子甩图关心，
 *    全量原创推文同步喂给长期增量心情日志。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanStr,
  computeBioDayKey,
  redactSensitivePii,
} from '../schema.js';
import {
  computeIsolatedSourceBaseline,
  scoreExternalEventSnr,
} from './wechat-moect.js';
import { proxyAwareFetch } from '../../system-proxy.js';

const NEG_OR_HIGH_MOOD_RE = /(?:好累|崩溃|烦死|难过|难受|委屈|想哭|失眠|睡不着|撑不住|压力|焦虑|emo|孤独|绝望|无语|气死|破防|好开心|太爽了|绝了|终于|中奖|出片|tired|exhausted|sad|crying|cant\s*sleep|anxious|depressed|happy|excited|寂し|つらい|しんどい|疲れ|眠れな|ひとり|悲し|泣き|無理|最悪|嬉しい|楽し|最高)/i;

/**
 * 解析 X Archive data/tweets.js 或 JSON 推文数组
 */
export function parseXArchiveContent(rawText = '') {
  const s = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!s) return [];
  const stripped = s.replace(/^window\.YTD\.[a-zA-Z0-9_]+\.part\d+\s*=\s*/i, '').replace(/;\s*$/, '').trim();
  const arr = JSON.parse(stripped);
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const entry of arr) {
    const t = entry?.tweet || entry;
    if (!t || typeof t !== 'object') continue;
    const text = String(t.full_text ?? t.text ?? '').trim();
    if (!text || /^RT\s+@/i.test(text)) continue; // 忽略纯转推
    const id = String(t.id_str ?? t.id ?? '').trim();
    const createdMs = Date.parse(String(t.created_at || t.createdAt || '')) || Number(t.ts_ms) || 0;
    const mediaUrl = String(t.entities?.media?.[0]?.media_url_https || t.thumbnailUrl || '').trim();
    out.push({
      id: id || crypto.createHash('sha1').update(`${createdMs}:${text.slice(0, 48)}`).digest('hex').slice(0, 14),
      text,
      createdAtMs: createdMs,
      thumbnailUrl: mediaUrl,
      favoriteCount: Number(t.favorite_count) || 0,
    });
  }
  return out;
}

/**
 * 同步 X Archive（冷启动底色源）或手动注入推文至 world_end_ext_events
 */
export function ingestXArchiveSource({
  runtimeDb,
  sourceRow,
  inlineTweets = null,
  getCircadianStatus = () => null,
  nowMs = Date.now(),
} = {}) {
  if (!runtimeDb || !sourceRow) return { ok: false, error: '缺少数据库或源配置' };
  let cfg = {};
  let cursor = {};
  try { cfg = JSON.parse(sourceRow.config_json || '{}') || {}; } catch {}
  try { cursor = JSON.parse(sourceRow.cursor_json || '{}') || {}; } catch {}

  let tweets = [];
  if (Array.isArray(inlineTweets)) {
    tweets = inlineTweets.map((t) => ({
      id: String(t.id_str ?? t.id ?? '').trim() || crypto.createHash('sha1').update(String(t.text || '')).digest('hex').slice(0, 12),
      text: String(t.full_text ?? t.text ?? '').trim(),
      createdAtMs: Number(t.createdAtMs ?? t.ts_ms) || Date.parse(String(t.created_at || '')) || nowMs,
      thumbnailUrl: String(t.thumbnailUrl || ''),
    })).filter((t) => t.text && !/^RT\s+@/i.test(t.text));
  } else {
    const fp = String(cfg.filePath || cfg.path || '').trim();
    if (!fp || !fs.existsSync(fp)) {
      return { ok: false, error: `未找到 X Archive 文件: ${fp || '(未配置路径)'}` };
    }
    const raw = fs.readFileSync(path.resolve(fp), 'utf8');
    tweets = parseXArchiveContent(raw);
  }

  const circ = getCircadianStatus?.(nowMs) || null;
  const insertStmt = runtimeDb.prepare(`
    INSERT OR IGNORE INTO world_end_ext_events (
      source_id, dedupe_key, ts_ms, bio_day_key, is_owner, relation_context,
      kind, text_clean, char_len, snr_cluster, snr_score, distilled_batch_id
    ) VALUES (?, ?, ?, ?, 1, 'public_self', 'post', ?, ?, ?, ?, '')
  `);

  let inserted = 0;
  let skippedExisting = 0;
  let maxTs = Number(cursor.last_ts_ms) || 0;

  runtimeDb.exec('BEGIN IMMEDIATE;');
  try {
    for (const tw of tweets) {
      const textClean = redactSensitivePii(tw.text.replace(/https?:\/\/t\.co\/\S+/gi, '').trim(), 360);
      if (!textClean) continue;
      const tsMs = Number(tw.createdAtMs) || nowMs;
      const dedupeKey = `x:${cleanStr(cfg.handle || sourceRow.source_id, 32)}:${tw.id}`;
      const snr = scoreExternalEventSnr(textClean, { tsMs, isOwner: true, kind: 'post' });
      const bioDayKey = computeBioDayKey(tsMs, circ);
      const r = insertStmt.run(sourceRow.source_id, dedupeKey, tsMs, bioDayKey, textClean, textClean.length, snr.cluster, snr.score);
      if (r.changes > 0) inserted += 1;
      else skippedExisting += 1;
      if (tsMs > maxTs) maxTs = tsMs;
    }

    const allEvents = runtimeDb.prepare('SELECT ts_ms, is_owner, kind, text_clean, char_len FROM world_end_ext_events WHERE source_id = ? ORDER BY ts_ms ASC').all(sourceRow.source_id);
    const baselineStats = computeIsolatedSourceBaseline(allEvents);
    const nextCursor = { ...cursor, last_ts_ms: maxTs, last_synced_at_ms: nowMs };

    runtimeDb.prepare(`
      UPDATE world_end_external_sources
      SET attribution_tier = 'A', cursor_json = ?, baseline_stats_json = ?, updated_at_ms = ?
      WHERE source_id = ?
    `).run(JSON.stringify(nextCursor), JSON.stringify(baselineStats), nowMs, sourceRow.source_id);
    runtimeDb.exec('COMMIT;');

    return { ok: true, sourceId: sourceRow.source_id, scanned: tweets.length, inserted, skippedExisting, totalStored: allEvents.length, baselineStats };
  } catch (err) {
    try { runtimeDb.exec('ROLLBACK;'); } catch {}
    return { ok: false, error: err?.message ?? String(err) };
  }
}

/**
 * 评估单条本人新推文是否值得触发 Hook #11（0-Token 预筛 + 可选轻量副模型研判）
 */
export async function evaluateSocialPostEmotion(post, { chatJsonFn = null } = {}) {
  const txt = String(post?.text || '').trim();
  if (!txt || txt.length < 4) return { careWorthy: false, intensity: 0, moodHint: '' };
  const preHit = NEG_OR_HIGH_MOOD_RE.test(txt);

  if (typeof chatJsonFn === 'function' && (preHit || txt.length >= 16)) {
    try {
      const parsed = await chatJsonFn({
        systemPrompt: '你是伴侣动态情绪研判器。判断主人刚刚公开发布的这条动态是否值得伴侣坦荡发图关心一句（如低落/疲惫/委屈/吐槽/特别开心炫耀）。纯转发/广告/无情绪链接返回 careWorthy:false。输出严格 JSON：{"careWorthy":true,"intensity":0.78,"moodHint":"<=24字情绪体感"}',
        userPrompt: `公开动态原文：${txt.slice(0, 260)}`,
        timeoutMs: 25_000,
        usageModule: 'scene_social_eval',
      });
      if (parsed && typeof parsed === 'object') {
        return {
          careWorthy: Boolean(parsed.careWorthy),
          intensity: Math.max(0, Math.min(1, Number(parsed.intensity) || 0)),
          moodHint: cleanStr(parsed.moodHint || '', 40),
        };
      }
    } catch {}
  }

  return {
    careWorthy: preHit,
    intensity: preHit ? 0.75 : 0.2,
    moodHint: preHit ? '动态字里行间情绪波动比较明显' : '',
  };
}

/**
 * 解析 X 官方公开嵌入时间线 HTML（syndication.twitter.com/srv/timeline-profile/screen-name/<handle>）
 * 内含 <script id="__NEXT_DATA__"> 结构化 JSON，纯公开只读、不依赖常年 403 的公共 rsshub.app。
 */
export function parseXSyndicationHtml(html = '', handle = '') {
  const s = String(html || '');
  const m = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(s);
  if (!m) return [];
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const entries = data?.props?.pageProps?.timeline?.entries;
  if (!Array.isArray(entries)) return [];
  const out = [];
  for (const ent of entries) {
    const t = ent?.content?.tweet || ent?.tweet;
    if (!t || typeof t !== 'object') continue;
    // 跳过纯转推
    if (t.retweeted_status || t.retweeted_status_result) continue;
    const text = String(t.full_text ?? t.text ?? '').trim();
    if (!text || /^RT\s+@/i.test(text)) continue;
    const id = String(t.id_str ?? t.id ?? '').trim();
    const createdAtMs = Date.parse(String(t.created_at || '')) || Date.now();
    const media = Array.isArray(t.entities?.media) ? t.entities.media[0] : (Array.isArray(t.extended_entities?.media) ? t.extended_entities.media[0] : null);
    const thumbnailUrl = String(media?.media_url_https || media?.media_url || '').trim();
    const authorName = String(t.user?.name || handle || '').trim();
    out.push({
      id: id || crypto.createHash('sha1').update(`${handle}:${createdAtMs}:${text.slice(0, 48)}`).digest('hex').slice(0, 14),
      text,
      createdAtMs,
      thumbnailUrl,
      authorName,
      handle: String(t.user?.screen_name || handle || '').trim(),
    });
  }
  return out.slice(0, 15);
}

/**
 * 兼容 JSON Feed（如自定义 RSSHub ?format=json 或自建微接口）
 */
export function parseJsonFeedPosts(rawText = '', handle = '') {
  try {
    const parsed = JSON.parse(String(rawText || '').trim());
    const list = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed?.data) ? parsed.data : []));
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const text = String(item.content_text ?? item.text ?? item.full_text ?? item.title ?? '').trim();
      if (!text || /^RT\s+@|^RT\s+by\b/i.test(text)) continue;
      const id = String(item.id_str ?? item.id ?? item.url ?? '').replace(/.*status\/(\d+).*/, '$1').trim()
        || crypto.createHash('sha1').update(`${handle}:${text.slice(0, 48)}`).digest('hex').slice(0, 14);
      const createdAtMs = Date.parse(String(item.date_published ?? item.created_at ?? item.pubDate ?? '')) || Number(item.createdAtMs) || Date.now();
      out.push({
        id,
        text,
        createdAtMs,
        thumbnailUrl: String(item.image ?? item.thumbnailUrl ?? '').trim(),
        handle,
      });
    }
    return out.slice(0, 15);
  } catch {
    return [];
  }
}

/**
 * 解析常见公开 X RSS / Atom Feed XML（仅只读拉取主人配置的本人账号，0 写操作）
 */
export function parseRssFeedPosts(xml = '', handle = '') {
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(String(xml || ''))) !== null) {
    const block = m[1];
    const getTag = (tag) => {
      const tm = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
      if (!tm) return '';
      return tm[1]
        .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
    };
    const title = getTag('title');
    const desc = getTag('description');
    const text = (desc && desc.length >= title.length ? desc : title).trim();
    if (!text || /^RT\s+by\b|^RT\s+@/i.test(text)) continue;
    const guid = getTag('guid') || getTag('link');
    const idMatch = /status\/(\d+)/i.exec(guid);
    const id = idMatch ? idMatch[1] : crypto.createHash('sha1').update(`${handle}:${guid || text.slice(0, 48)}`).digest('hex').slice(0, 14);
    const pubDate = getTag('pubDate');
    const createdAtMs = Date.parse(pubDate) || Date.now();
    items.push({ id, text, createdAtMs, handle });
  }
  return items.slice(0, 12);
}

/**
 * 创建 X 个人低频轮询器（仅盯主人 1 个账号，新情绪推文送入 Hook #11 甩图关心）
 */
export function createXPersonalConnector({
  getConfig = () => ({}),
  worldEndManager = null,
  perceptionHub = null,
  sceneSocialHooks = null,
  xChromeCdp = null,
  fetchImpl = proxyAwareFetch,
  chatJsonFn = null,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  let timer = null;
  let polling = false;
  const seenPostIds = new Set();

  function ensureLiveSourceRow(handle) {
    if (!worldEndManager?.sources) return null;
    const existing = worldEndManager.sources.list({ provider: 'x_live' })[0];
    if (existing) return existing;
    const created = worldEndManager.sources.create({
      provider: 'x_live',
      distillRole: 'rolling',
      label: `X (@${handle})`,
      relationContext: 'public_self',
      enabled: true,
      config: { handle },
    });
    return created?.source || null;
  }

  async function processLivePosts(posts = [], { handle = '', authorName = '', nowMs = now() } = {}) {
    const cleanHandle = String(handle || getConfig()?.socialWatch?.xHandle || '').replace(/^@+/, '').trim();
    if (!cleanHandle || !Array.isArray(posts) || !posts.length) {
      return { ok: true, processed: 0, hooked: 0 };
    }

    const src = ensureLiveSourceRow(cleanHandle);
    if (src) {
      await worldEndManager.sources.sync(src.sourceId, { inlineTweets: posts });
    }

    let hooked = 0;
    for (const p of posts) {
      const pid = String(p.id || '').trim();
      if (!pid || seenPostIds.has(pid)) continue;
      seenPostIds.add(pid);
      if (seenPostIds.size > 200) {
        const first = seenPostIds.values().next().value;
        if (first) seenPostIds.delete(first);
      }

      const ts = Number(p.createdAtMs) || nowMs;
      if ((nowMs - ts) > 3 * 3_600_000) continue; // 仅近 3h 内新推文触发主动共鸣

      const evalRes = await evaluateSocialPostEmotion(p, { chatJsonFn });
      if (evalRes.careWorthy && sceneSocialHooks?.triggerSocialPostMood) {
        const hookRes = await sceneSocialHooks.triggerSocialPostMood({
          platform: 'x',
          postId: pid,
          authorName: authorName || cleanHandle,
          handle: cleanHandle,
          text: p.text,
          publishedAtMs: ts,
          thumbnailUrl: p.thumbnailUrl || '',
          moodHint: evalRes.moodHint,
          intensity: evalRes.intensity,
          nowMs,
        });
        if (hookRes?.ok) hooked += 1;
      }
    }

    perceptionHub?.updateSocialStatus?.({
      xLastPollAtMs: nowMs,
      xLastPostId: String(posts[0]?.id || ''),
      xLastError: '',
    });
    return { ok: true, processed: posts.length, hooked };
  }

  async function pollOnce({ inlinePosts = null, feedUrl = '', proxyUrl = '' } = {}) {
    if (polling) return { ok: false, reason: 'busy' };
    const socCfg = getConfig()?.socialWatch || {};
    if (!socCfg.xEnabled && !Array.isArray(inlinePosts)) {
      return { ok: false, reason: 'x_disabled' };
    }
    const handle = String(socCfg.xHandle || '').replace(/^@+/, '').trim();
    if (!handle) return { ok: false, reason: 'missing_handle' };

    polling = true;
    const nowMs = now();
    try {
      if (Array.isArray(inlinePosts)) {
        return await processLivePosts(inlinePosts, { handle, nowMs });
      }
      const explicitFeed = String(feedUrl || socCfg.xFeedUrl || '').trim();
      const explicitProxy = String(proxyUrl || socCfg.xProxyUrl || '').trim();
      const proxyOpts = explicitProxy ? { proxyUrl: explicitProxy } : {};

      // 路线 A 优先：未填自定义 RSS 且已配置/登录专属谷歌浏览器 (Chrome) CDP 时，优先走 Chrome CDP 读取本人主页（自动走 Chrome 代理，告别 429）
      if (!explicitFeed && xChromeCdp && typeof xChromeCdp.fetchProfileTimeline === 'function') {
        const cdpSt = typeof xChromeCdp.getStatus === 'function' ? await xChromeCdp.getStatus().catch(() => null) : null;
        if (cdpSt?.running || cdpSt?.hasSavedProfile) {
          const cdpRes = await xChromeCdp.fetchProfileTimeline({ handle });
          if (cdpRes?.ok) {
            const posts = Array.isArray(cdpRes.posts) ? cdpRes.posts : [];
            const procRes = await processLivePosts(posts, { handle, authorName: posts[0]?.authorName || '', nowMs });
            perceptionHub?.updateSocialStatus?.({
              xLastPollAtMs: nowMs,
              xLastSource: 'chrome_cdp',
              xLastPostId: String(posts[0]?.id || ''),
              xLastError: '',
            });
            return { ...procRes, source: 'chrome_cdp' };
          }
          if (cdpRes?.loginRequired) {
            const errMsg = cdpRes.error || 'X 尚未登录或需要人机验证，请点击「打开 Chrome 登录 X」完成登录';
            perceptionHub?.updateSocialStatus?.({ xLastPollAtMs: nowMs, xLastSource: 'chrome_cdp', xLastError: errMsg });
            return { ok: false, loginRequired: true, source: 'chrome_cdp', error: errMsg };
          }
        }
      }

      if (typeof fetchImpl !== 'function') {
        return { ok: false, reason: 'no_fetch' };
      }

      // 候选抓取链：
      // 1) 用户自填自定义 RSS/JSON 镜像 -> 优先使用；
      // 2) 未填自定义地址 -> 优先走 X 官方公开嵌入页 syndication.twitter.com（经本机系统代理/Clash，无需登录不依赖常年 403 的 rsshub.app）；
      // 3) 若 syndication 失败，再回退尝试 rsshub 端点并给出清晰排障提示。
      const attempts = explicitFeed
        ? [{ kind: 'custom_feed', url: explicitFeed }]
        : [
            { kind: 'x_syndication', url: `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(handle)}` },
            { kind: 'rsshub_fallback', url: `https://rsshub.app/twitter/user/${encodeURIComponent(handle)}` },
          ];

      const errors = [];
      for (const att of attempts) {
        try {
          const headers = att.kind === 'x_syndication'
            ? {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
              }
            : { 'User-Agent': 'after-you-left/3.0 (personal-readonly)' };

          const resp = await fetchImpl(att.url, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout ? AbortSignal.timeout(15_000) : undefined,
          }, proxyOpts);

          if (!resp || !resp.ok) {
            const st = resp?.status || 'ERR';
            errors.push(`${att.kind}:HTTP ${st}`);
            continue;
          }

          const rawText = await resp.text();
          let posts = [];
          if (att.kind === 'x_syndication') {
            posts = parseXSyndicationHtml(rawText, handle);
          } else {
            const trimmed = rawText.trim();
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
              posts = parseJsonFeedPosts(trimmed, handle);
            } else if (trimmed.includes('__NEXT_DATA__')) {
              posts = parseXSyndicationHtml(trimmed, handle);
            } else {
              posts = parseRssFeedPosts(trimmed, handle);
            }
          }

          const procRes = await processLivePosts(posts, { handle, authorName: posts[0]?.authorName || '', nowMs });
          perceptionHub?.updateSocialStatus?.({
            xLastPollAtMs: nowMs,
            xLastSource: att.kind,
            xLastPostId: String(posts[0]?.id || ''),
            xLastError: '',
          });
          return { ...procRes, source: att.kind };
        } catch (err) {
          errors.push(`${att.kind}:${cleanStr(err?.message || String(err), 64)}`);
        }
      }

      const errSummary = errors.join(' | ').slice(0, 140) || '拉取失败';
      const hint = /429/.test(errSummary)
        ? `${errSummary}（触发 X 匿名限流，建议点击「打开 Chrome 登录 X」走专属谷歌浏览器直连，或填写自定义 RSS 地址）`
        : (/403|404|ECONNREFUSED|timeout|ETIMEDOUT/i.test(errSummary)
          ? `${errSummary}（请确认代理畅通，或点击「打开 Chrome 登录 X」走专属谷歌浏览器直连）`
          : errSummary);
      perceptionHub?.updateSocialStatus?.({ xLastPollAtMs: nowMs, xLastSource: 'failed', xLastError: hint });
      log?.(`[x-personal] 轮询全部源失败: ${hint}`);
      return { ok: false, error: hint };
    } catch (err) {
      const msg = cleanStr(err?.message || String(err), 120);
      perceptionHub?.updateSocialStatus?.({ xLastPollAtMs: nowMs, xLastError: msg });
      log?.(`[x-personal] 轮询异常（静默降级）: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      polling = false;
    }
  }

  function start() {
    stop();
    const socCfg = getConfig()?.socialWatch || {};
    if (!socCfg.xEnabled || !socCfg.xHandle) return;
    const intervalMs = Math.max(10, Number(socCfg.xPollIntervalMin) || 20) * 60_000;
    timer = setInterval(() => { void pollOnce().catch(() => {}); }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    syncConfig: () => start(),
    pollOnce,
    processLivePosts,
    getCdpStatus: () => (xChromeCdp?.getStatus ? xChromeCdp.getStatus() : Promise.resolve(null)),
    openLoginWindow: (opts = {}) => (
      xChromeCdp?.openLoginWindow
        ? xChromeCdp.openLoginWindow({ handle: opts?.handle || getConfig()?.socialWatch?.xHandle || '' })
        : Promise.resolve({ ok: false, error: 'Chrome CDP 控制器未初始化' })
    ),
  };
}
