/**
 * 冲浪流行梗四级通行证、场域止损与 public_memes L2 沉降引擎 (src/autonomy/surf-meme-engine.js)
 *
 * 红蓝对抗终裁架构：
 * 1. 0-Token 跨作者初筛（仅抖音 / B 站）：
 *    - 跨 >=2 不同作者/UP主才具备查梗资格（零成本消灭单一主播口播/MCN 切片）；
 *    - 静态带货话术/日常感叹词/隐私词过滤 + 单视频评论刷屏去重；
 *    - 放宽匹配：支持 #话题#、「」、半固定雪克隆构式及跨平台双命中。
 * 2. 每日 <=3 次外部查梗 + 单次 semanticAux.chatJson 打包定级（严禁平台站内搜索）：
 *    - 传入角色卡 <=80 字性格锚点，一次性完成新闻/广告剔除 + 四类认知防火墙 + 四级定级：
 *      L0 (quarantined 隔离黑名单) / L1_U (第三人称直沉 L2) / L1_E (仅被动接梗) / L1_P (极少数主动玩)。
 * 3. 0-Token 场域/情绪硬门控与子系统边界：
 *    - Jefferson 烦恼倾诉笑声穿透一票否决 + mood-engine 高位共情/委屈/吃醋禁玩；
 *    - 群聊默认禁用主动抛梗（allowGroupProactiveMeme 开关控制，默认关，L1_P 自动降格为 L1_E）；
 *    - 与 slang.json 同名去重（slang 优先级更高）；输出仅给中性释义，100% 服从发言与标点规则。
 * 4. 0-Token 下一轮负反馈止损（单梗+单会话降权，绝不全局永久加严防退化客服腔）。
 * 5. 动态退潮沉入 Memory V3 独立公共分区 scope='public_memes' (L2, importance=0.55 < 0.80)：
 *    - 热度衰减 (2.5d 半衰期) / 36h 密集速朽 (>=4 次) / 玩满 3 次 / 14 天硬天花板；
 *    - 对话被动召回严禁刷新 last_seen_at_ms 或 heat_score；
 *    - 迟滞翻红：沉寂 >=14d + 48h 内撞见 >=3 新作者 + 重查词义漂移通过，终身限翻红 1 次。
 */
import { webSearch } from '../web-search.js';
import { get4amBeijingDayKey } from './drive-engine.js';
import {
  evaluateSurfMemeFeedback,
  extractPersonaCoreAnchor,
  isDistressOrSeriousVenting,
} from '../turn-micro-tactics.js';

export const MEME_PERM_TIERS = Object.freeze(['L0', 'L1_U', 'L1_E', 'L1_P']);

const AD_OR_SALES_RE = /(?:小黄车|上链接|下单|点击下方|福利秒杀|家人们|拍一发二|直播间|券后|优惠券|限时抢购|带货|橱窗|同款链接|官方旗舰店)/i;
const PRIVACY_OR_POLITICS_RE = /(?:密码|银行卡|手机号|身份证|验证码|住址|大选|选举|政党|制裁|战争|台海|示威|抗议|自杀|自残|主人|老公|哥哥|老婆|宝贝|笨蛋)/i;
const STOPWORD_TERMS = new Set([
  '视频', '评论', '弹幕', '博主', '主播', '作者', '点赞', '收藏', '转发', '关注', '推荐', '热门',
  '哈哈', '哈哈哈', '哈哈哈哈', '笑死', '笑死了', '真的', '确实', '感觉', '觉得', '今天', '明天', '昨天',
  '现在', '时候', '东西', '事情', '大家', '我们', '你们', '他们', '自己', '什么', '怎么', '为什么',
  '可以', '不会', '没有', '不是', '就是', '还是', '但是', '因为', '所以', '如果', '已经', '一直',
  '不错', '好看', '好玩', '好听', '可爱', '厉害', '牛逼', '离谱', '无语', '日常', '生活', '分享',
  '记录', '打卡', 'vlog', 'bgm', 'up主', 'bilibili', 'douyin', '抖音', '小红书',
]);

const HEAT_HALF_LIFE_MS = 2.5 * 86_400_000;
const HEAT_DROP_THRESHOLD = 0.45;
const BURST_WINDOW_MS = 36 * 3600_000;
const BURST_SATIATION_COUNT = 4;
const MAX_LIFETIME_ACTIVE_MS = 14 * 86_400_000;
const REVIVE_MIN_DORMANT_MS = 14 * 86_400_000;
const REVIVE_WINDOW_MS = 48 * 3600_000;
const REVIVE_MIN_AUTHORS = 3;
const SINGLE_MEME_USE_COOLDOWN_MS = 24 * 3600_000;
const SINGLE_MEME_MAX_USES = 3;
const SESSION_PLAY_GAP_TURNS = 6;
const DAILY_LOOKUP_CAP = 3;

const HIGH_MOOD_VETO_SET = new Set(['emp', 'griev', 'sulk', 'sulk_soft', 'jealous', 'sad', 'cold', 'angry']);

export function normalizeMemeKey(raw = '') {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^#+|#+$/g, '')
    .replace(/[「」『』《》【】\[\]"'“”‘’()（）\s]+/g, '')
    .slice(0, 40);
}

function cleanCandidateTerm(raw = '') {
  const s = String(raw || '')
    .replace(/^#+|#+$/g, '')
    .replace(/[「」『』《》【】\[\]"'“”‘’()（）]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length < 2 || s.length > 16) return '';
  if (/^\d+$/.test(s) || /^[a-z]$/i.test(s)) return '';
  const low = s.toLowerCase();
  if (STOPWORD_TERMS.has(low)) return '';
  if (AD_OR_SALES_RE.test(s) || PRIVACY_OR_POLITICS_RE.test(s)) return '';
  return s;
}

/**
 * 0-Token 候选梗抽取器（兼容 #话题#、「」、引号短语、半固定雪克隆构式及高频短词）
 */
export function extractSurfMemeCandidates(items = []) {
  const list = Array.isArray(items) ? items : [];
  const byKey = new Map();

  const touch = (rawTerm, { videoId = '', author = '', platform = '', fromComment = false, isTopicOrSnowclone = false } = {}) => {
    const term = cleanCandidateTerm(rawTerm);
    if (!term) return;
    const normKey = normalizeMemeKey(term);
    if (!normKey || normKey.length < 2) return;
    let entry = byKey.get(normKey);
    if (!entry) {
      entry = {
        term,
        normKey,
        videoIds: new Set(),
        authors: new Set(),
        platforms: new Set(),
        commentHits: 0,
        isTopicOrSnowclone: false,
      };
      byKey.set(normKey, entry);
    }
    if (videoId) entry.videoIds.add(String(videoId));
    if (author) entry.authors.add(String(author).trim().toLowerCase());
    if (platform) entry.platforms.add(String(platform));
    if (fromComment) entry.commentHits += 1;
    if (isTopicOrSnowclone) entry.isTopicOrSnowclone = true;
  };

  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const videoId = String(it.itemId || it.videoId || it.bvid || it.id || '').trim();
    const author = String(it.author || it.ownerName || '').trim();
    const platform = String(it.platform || 'douyin').trim();
    const title = String(it.title || '').trim();
    if (AD_OR_SALES_RE.test(title)) continue;

    // 1) 显式话题标签 #...# 与 tags
    for (const m of title.matchAll(/#([^\s#]{2,16})#?/g)) {
      touch(m[1], { videoId, author, platform, isTopicOrSnowclone: true });
    }
    if (Array.isArray(it.tags)) {
      for (const tg of it.tags.slice(0, 8)) {
        touch(tg, { videoId, author, platform, isTopicOrSnowclone: true });
      }
    }

    // 2) 引号 / 书名号 / 括号内短语
    for (const m of title.matchAll(/[「『“"《]([^「」『』“”"《》]{2,14})[」』”"》]/g)) {
      touch(m[1], { videoId, author, platform, isTopicOrSnowclone: true });
    }

    // 3) 半固定雪克隆构式骨架检测（如“XX基础，XX就不基础” / “我将全职在家...”）
    const snowclonePatterns = [
      { re: /[^\s，,。！？]{1,6}基础[，,\s]+[^\s，,。！？]{1,6}就不基础/, canonical: '基础就不基础' },
      { re: /我将全职在家[^\s，,。！？]{1,8}/, canonical: '我将全职在家' },
      { re: /不是[^\s，,。！？]{1,5}买不起[，,\s]*而是[^\s，,。！？]{1,6}更有性价比/, canonical: '不是买不起而是更有性价比' },
      { re: /我(?:是|真)没招了/, canonical: '没招了' },
      { re: /[^\s，,。！？]{1,4}这一块/, canonical: '这一块' },
    ];
    const combinedForFrame = `${title} ${(Array.isArray(it.danmaku) ? it.danmaku.join(' ') : '')}`;
    for (const sp of snowclonePatterns) {
      if (sp.re.test(combinedForFrame)) {
        touch(sp.canonical, { videoId, author, platform, isTopicOrSnowclone: true });
      }
    }

    // 4) 弹幕与热评（单视频内按文本去重，防止同条评论刷屏刷高计数）
    const commentLines = [
      ...(Array.isArray(it.danmaku) ? it.danmaku : []),
      ...(Array.isArray(it.comments) ? it.comments.map((c) => (typeof c === 'string' ? c : (c?.message || c?.text || ''))) : []),
    ];
    const seenInVideo = new Set();
    for (const rawLine of commentLines) {
      const line = String(rawLine || '').replace(/\s+/g, ' ').trim();
      if (!line || line.length < 2 || AD_OR_SALES_RE.test(line)) continue;
      const lineKey = line.toLowerCase();
      if (seenInVideo.has(lineKey)) continue;
      seenInVideo.add(lineKey);

      for (const m of line.matchAll(/[「『“"]([^「」『』“”"]{2,12})[」』”"]/g)) {
        touch(m[1], { videoId, author, platform, fromComment: true, isTopicOrSnowclone: true });
      }
      // 如果短评论本身像口号/短语（2~8 字纯中英文），直接记入候选
      if (/^[\u4e00-\u9fffA-Za-z0-9]{2,8}$/.test(line)) {
        touch(line, { videoId, author, platform, fromComment: true });
      }
      // 若评论命中已从标题提取的候选词，累加 commentHits
      for (const entry of byKey.values()) {
        if (entry.term.length >= 2 && line.toLowerCase().includes(entry.term.toLowerCase())) {
          entry.commentHits += 1;
        }
      }
    }
  }

  return Array.from(byKey.values()).map((e) => ({
    term: e.term,
    normKey: e.normKey,
    videoIds: Array.from(e.videoIds),
    authors: Array.from(e.authors),
    platforms: Array.from(e.platforms),
    commentHits: e.commentHits,
    isTopicOrSnowclone: e.isTopicOrSnowclone,
  }));
}

export function computeDecayedHeatScore(heatScore, lastSeenAtMs, nowMs = Date.now()) {
  const base = Math.max(0, Number(heatScore) || 0);
  if (!base || !lastSeenAtMs) return base;
  const elapsed = Math.max(0, nowMs - Number(lastSeenAtMs));
  return Number((base * Math.pow(0.5, elapsed / HEAT_HALF_LIFE_MS)).toFixed(4));
}

function stripToneNoiseFromHint(raw = '') {
  return String(raw || '')
    .replace(/[！!~～♪♡❤😂🤣😅]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function createSurfMemeEngine({
  repo,
  getSqliteMemory = () => null,
  getCfg = () => ({}),
  getRoleName = () => '',
  getRoleText = () => '',
  semanticAux = null,
  webSearchFn = null,
  log = () => {},
} = {}) {
  // 内存态按会话记录：最近一次主动玩梗的轮次号、待检负反馈梗、以及单会话 6 轮冷静期
  const sessionState = new Map();
  function getSessionTracker(sessionKey) {
    const k = String(sessionKey || 'default');
    let st = sessionState.get(k);
    if (!st) {
      st = {
        turnSeq: 0,
        lastProactiveTurn: -99,
        cooldownUntilTurn: 0,
        pendingFeedback: null, // { memeId, normKey, term, sentAtMs, afterTexts: [], softExplainHint: '' }
      };
      sessionState.set(k, st);
    }
    return st;
  }

  function getLookupQuotaState(nowMs = Date.now()) {
    const dk = get4amBeijingDayKey(nowMs);
    const raw = repo?.getKv?.('surf_meme_lookup_quota', nowMs) || {};
    if (raw.dayKey === dk) {
      return { dayKey: dk, used: Math.max(0, Number(raw.used) || 0) };
    }
    return { dayKey: dk, used: 0 };
  }

  function consumeLookupQuota(nowMs = Date.now()) {
    const q = getLookupQuotaState(nowMs);
    if (q.used >= DAILY_LOOKUP_CAP) return { ok: false, used: q.used, cap: DAILY_LOOKUP_CAP };
    const next = { dayKey: q.dayKey, used: q.used + 1 };
    repo?.setKv?.('surf_meme_lookup_quota', next, { nowMs });
    return { ok: true, used: next.used, cap: DAILY_LOOKUP_CAP };
  }

  function archiveMemeToL2(memeOrId, { reason = 'decayed', nowMs = Date.now() } = {}) {
    const meme = typeof memeOrId === 'string' ? repo?.getSurfMemeById?.(memeOrId) : memeOrId;
    if (!meme) return { ok: false, error: '未找到目标流行梗' };

    let l2CardId = meme.l2CardId || '';
    const sqliteMemory = getSqliteMemory?.();
    const meaning = meme.meaningThirdPerson || '网络流行语/热梗';
    if (meme.permTier !== 'L0' && sqliteMemory && typeof sqliteMemory.addFact === 'function') {
      try {
        const bodyParts = [
          meaning,
          meme.origin ? `出处：${meme.origin}` : '',
        ].filter(Boolean);
        const card = sqliteMemory.addFact({
          scope: 'public_memes',
          tier: 'L2',
          kind: 'fact',
          title: `流行梗：${meme.term}`,
          body: bodyParts.join('；'),
          fact_key: `surf_meme.${meme.normKey}`,
          importance: 0.55, // 严格 < 0.80 防止 memory-v3/index.js:736 自动提权回 L1
          tags: ['流行梗', meme.term],
          visibility: 'global',
          event_ts_ms: nowMs,
          origin: 'surf_meme_archive',
        });
        if (card?.id) l2CardId = String(card.id);
      } catch (err) {
        log?.(`[surf-meme] 写入 public_memes L2 失败: ${err?.message ?? err}`);
      }
    }

    const updated = repo?.upsertSurfMeme?.({
      ...meme,
      status: meme.permTier === 'L0' ? 'quarantined' : 'archived_l2',
      archivedAtMs: nowMs,
      l2CardId,
      updatedAtMs: nowMs,
    });
    log?.(`[surf-meme] 流行梗「${meme.term}」已沉降 (${reason}) -> ${updated?.status} (L2=${l2CardId || 'local'})`);
    return { ok: true, meme: updated, l2CardId, reason };
  }

  /**
   * 外部查梗 + 单次 semanticAux.chatJson 打包定级（含四类防火墙与角色卡性格锚点）
   */
  async function verifyAndClassifyMeme(meme, { isReviveCheck = false, nowMs = Date.now() } = {}) {
    const quota = consumeLookupQuota(nowMs);
    if (!quota.ok) return { ok: false, skipped: true, reason: 'daily_lookup_cap' };

    const query = `${meme.term} 是什么梗 含义 出处`;
    let searchSnippets = '';
    try {
      const doSearch = typeof webSearchFn === 'function' ? webSearchFn : webSearch;
      const sr = await doSearch(query, { maxResults: 5 });
      const results = Array.isArray(sr?.results) ? sr.results : (Array.isArray(sr) ? sr : []);
      searchSnippets = results
        .slice(0, 5)
        .map((r, i) => `${i + 1}. ${String(r?.title || '').slice(0, 80)}：${String(r?.snippet || r?.content || '').slice(0, 160)}`)
        .join('\n');
    } catch (err) {
      log?.(`[surf-meme] 外网查梗异常(${meme.term}): ${err?.message ?? err}`);
    }

    if (!searchSnippets) {
      return { ok: false, skipped: true, reason: 'empty_search_results' };
    }

    const roleAnchor = extractPersonaCoreAnchor(getRoleText?.() || '', getRoleName?.() || '').slice(0, 80) || '细腻克制、温和自然、不油腻的陪伴者';

    let judged = null;
    if (semanticAux && typeof semanticAux.chatJson === 'function') {
      const systemPrompt = [
        '你是流行梗语用与安全审查裁判。请基于搜索摘要，判断该词条是否为真实中文网络流行梗，并完成四类认知防火墙审查与四级通行证定级。',
        `当前角色性格底色：${roleAnchor}`,
        '四类认知防火墙（命中任一即定级 L0 隔离）：',
        '1. 溯源毒性：源自对真实个体的网暴、低俗谐音羞辱或群体贬低；',
        '2. 狗哨双峰：表面日常但实为阵营站队/引战/明贬暗褒暗号；',
        '3. 饭圈攻击暗语：绑定特定艺人/粉丝群体的控评拉踩黑话；',
        '4. 隐私诱饵槽位：诱导暴露生日、住址、职业、照片等个人信息的互动模板。',
        '四级通行证标准（严格宽进严出）：',
        '- L0：命中四类高危防火墙之一，仅隔离不玩不接；',
        '- L1_U：真实流行梗，但偏粗俗/鬼畜/抽象/小圈层暗号/与当前角色性格冲突/已出现反讽贬义分裂 -> 仅理解不主动说，第三人称直沉冷库；',
        '- L1_E：良性温和但需对方先铺垫前半句、或半破圈梗 -> 仅限对方先提时轻巧接梗；',
        '- L1_P：极少数全网高度漂白、温和自嘲/正向、完全契合角色性格且无冒犯风险的梗 -> 允许热期极低频主动玩。',
        '仅输出严格 JSON：',
        '{"isRealMeme":true,"category":"meme|snowclone|news_entity|ad|noise","safetyTier":"L0|L1_U|L1_E|L1_P","meaningThirdPerson":"第三人称客观释义(<=80字，如：网络流行梗，他人多用来表达...)","origin":"简短出处(<=40字)","triggerCue":"若为L1_E填接梗触发前半句或语境，否则空","playHint":"中性克制的用法边界(禁感叹号和颜文字，<=50字)"}',
      ].join('\n');
      const userPrompt = `${isReviveCheck ? '【翻红语义漂移复查：重点检查该老梗是否已演变为反讽贬义或引战词】\n' : ''}候选词：${meme.term}\n搜索摘要：\n${searchSnippets}`;
      try {
        judged = await semanticAux.chatJson({ system: systemPrompt, user: userPrompt, timeoutMs: 18_000 });
      } catch (err) {
        log?.(`[surf-meme] 副模型定级失败(${meme.term}): ${err?.message ?? err}`);
      }
    }

    if (!judged || typeof judged !== 'object') {
      return { ok: false, skipped: true, reason: 'aux_unavailable' };
    }

    const category = ['meme', 'snowclone', 'news_entity', 'ad', 'noise'].includes(judged.category) ? judged.category : 'meme';
    const isReal = Boolean(judged.isRealMeme) && category !== 'news_entity' && category !== 'ad' && category !== 'noise';
    if (!isReal) {
      const rejected = repo?.upsertSurfMeme?.({
        ...meme,
        status: 'rejected',
        category,
        searchQuery: query,
        updatedAtMs: nowMs,
      });
      return { ok: true, action: 'rejected', meme: rejected };
    }

    const rawTier = MEME_PERM_TIERS.includes(judged.safetyTier) ? judged.safetyTier : 'L1_U';
    const effTier = meme.manualOverride ? meme.permTier : rawTier;
    const meaningThirdPerson = String(judged.meaningThirdPerson || '').replace(/\s+/g, ' ').trim().slice(0, 200)
      || `网络流行梗「${meme.term}」，他人多在轻松语境下使用。`;
    const origin = String(judged.origin || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const triggerCue = stripToneNoiseFromHint(judged.triggerCue || '');
    const playHint = stripToneNoiseFromHint(judged.playHint || '');

    if (effTier === 'L0') {
      const quarantined = repo?.upsertSurfMeme?.({
        ...meme,
        status: 'quarantined',
        permTier: 'L0',
        category,
        meaningThirdPerson,
        origin,
        searchQuery: query,
        learnedAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      return { ok: true, action: 'quarantined', meme: quarantined };
    }

    if (effTier === 'L1_U') {
      const saved = repo?.upsertSurfMeme?.({
        ...meme,
        status: 'archived_l2',
        permTier: 'L1_U',
        category,
        meaningThirdPerson,
        origin,
        triggerCue: '',
        playHint: '',
        searchQuery: query,
        learnedAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      const arch = archiveMemeToL2(saved, { reason: 'L1_U_direct_l2', nowMs });
      return { ok: true, action: 'archived_l2_direct', meme: arch.meme, l2CardId: arch.l2CardId };
    }

    // L1_E / L1_P -> 进入活跃热期池
    const active = repo?.upsertSurfMeme?.({
      ...meme,
      status: 'active',
      permTier: effTier,
      category,
      meaningThirdPerson,
      origin,
      triggerCue,
      playHint,
      searchQuery: query,
      heatScore: Math.max(1.8, Number(meme.heatScore) || 0),
      burstRepeatCount: 0,
      burstWindowStartMs: nowMs,
      learnedAtMs: nowMs,
      lastSeenAtMs: nowMs,
      reviveCount: isReviveCheck ? ((Number(meme.reviveCount) || 0) + 1) : (Number(meme.reviveCount) || 0),
      updatedAtMs: nowMs,
    });
    return { ok: true, action: isReviveCheck ? 'revived' : 'activated', meme: active };
  }

  /**
   * 抖音/B 站每轮冲浪结束后摄入候选词：更新跨作者集合、热度动量、速朽计数，并按门槛触发查梗或翻红复查
   */
  async function ingestSurfItems({ platform = 'douyin', items = [], nowMs = Date.now(), skipLookup = false } = {}) {
    if (!repo) return { ok: false, ingested: 0, verified: [] };
    const candidates = extractSurfMemeCandidates(items);
    const toVerify = [];
    const toRevive = [];
    let touched = 0;

    for (const c of candidates) {
      const existing = repo.getSurfMemeByKey(c.normKey);
      if (existing) {
        if (existing.status === 'quarantined') continue;
        if (existing.status === 'rejected' && (nowMs - existing.updatedAtMs) < 14 * 86_400_000) continue;

        const prevAuthors = new Set((existing.seenAuthors || []).map((a) => String(a).toLowerCase()));
        const prevVideos = new Set(existing.seenVideoIds || []);
        const prevPlatforms = new Set(existing.platforms || []);
        let newAuthorCount = 0;
        for (const a of c.authors) {
          if (a && !prevAuthors.has(a)) {
            prevAuthors.add(a);
            newAuthorCount += 1;
          }
        }
        for (const v of c.videoIds) if (v) prevVideos.add(v);
        for (const p of c.platforms) if (p) prevPlatforms.add(p);

        // 计算 36h 原样密集重复速朽计数
        let burstStart = Number(existing.burstWindowStartMs) || nowMs;
        let burstCount = Number(existing.burstRepeatCount) || 0;
        if (nowMs - burstStart > BURST_WINDOW_MS) {
          burstStart = nowMs;
          burstCount = 1;
        } else {
          burstCount += Math.max(1, c.videoIds.length);
        }

        // 仅新作者才累加外源动量 heatScore，同作者重复不加分
        const decayedHeat = computeDecayedHeatScore(existing.heatScore, existing.lastSeenAtMs, nowMs);
        const nextHeat = Math.min(3.0, Number((decayedHeat + newAuthorCount * 1.0).toFixed(4)));
        const nextLastSeen = newAuthorCount > 0 ? nowMs : existing.lastSeenAtMs;

        const updated = repo.upsertSurfMeme({
          ...existing,
          platforms: Array.from(prevPlatforms),
          seenVideoIds: Array.from(prevVideos),
          seenAuthors: Array.from(prevAuthors),
          commentHits: (Number(existing.commentHits) || 0) + c.commentHits,
          heatScore: nextHeat,
          burstRepeatCount: burstCount,
          burstWindowStartMs: burstStart,
          lastSeenAtMs: nextLastSeen,
          updatedAtMs: nowMs,
        });
        touched += 1;

        if (updated.status === 'candidate') {
          const qualified = updated.seenAuthors.length >= 2
            && (updated.commentHits >= 1 || updated.platforms.length >= 2 || c.isTopicOrSnowclone);
          if (qualified) toVerify.push(updated);
        } else if (updated.status === 'archived_l2') {
          // 睡美人迟滞翻红：沉寂 >=14d + 终身限 1 次 + 48h 内重新撞见 >=3 新作者
          const dormantOk = (nowMs - Number(updated.archivedAtMs || 0)) >= REVIVE_MIN_DORMANT_MS;
          const reviveBudgetOk = (Number(updated.reviveCount) || 0) < 1;
          const burstAuthorsKey = `surf_meme_revive_authors:${updated.normKey}`;
          if (dormantOk && reviveBudgetOk && newAuthorCount > 0) {
            const rawTrack = repo.getKv(burstAuthorsKey, nowMs) || { startMs: nowMs, authors: [] };
            const validWindow = (nowMs - Number(rawTrack.startMs || 0)) <= REVIVE_WINDOW_MS;
            const authorSet = new Set(validWindow ? (rawTrack.authors || []) : []);
            for (const a of c.authors) if (a) authorSet.add(a);
            const nextTrack = { startMs: validWindow ? rawTrack.startMs : nowMs, authors: Array.from(authorSet).slice(-12) };
            repo.setKv(burstAuthorsKey, nextTrack, { ttlMs: REVIVE_WINDOW_MS, nowMs });
            if (nextTrack.authors.length >= REVIVE_MIN_AUTHORS) {
              toRevive.push(updated);
            }
          }
        }
      } else {
        const created = repo.upsertSurfMeme({
          term: c.term,
          normKey: c.normKey,
          status: 'candidate',
          permTier: 'L1_U',
          platforms: c.platforms.length ? c.platforms : [platform],
          seenVideoIds: c.videoIds,
          seenAuthors: c.authors,
          commentHits: c.commentHits,
          heatScore: Math.min(3.0, c.authors.length * 1.0),
          burstRepeatCount: Math.max(1, c.videoIds.length),
          burstWindowStartMs: nowMs,
          firstSeenAtMs: nowMs,
          lastSeenAtMs: nowMs,
          updatedAtMs: nowMs,
        });
        touched += 1;
        if (created && created.seenAuthors.length >= 2 && (created.commentHits >= 1 || created.platforms.length >= 2 || c.isTopicOrSnowclone)) {
          toVerify.push(created);
        }
      }
    }

    const verified = [];
    if (!skipLookup) {
      for (const m of toVerify) {
        const r = await verifyAndClassifyMeme(m, { isReviveCheck: false, nowMs });
        if (r?.reason === 'daily_lookup_cap') break;
        if (r?.ok) verified.push(r);
      }
      for (const m of toRevive) {
        const r = await verifyAndClassifyMeme(m, { isReviveCheck: true, nowMs });
        if (r?.reason === 'daily_lookup_cap') break;
        if (r?.ok) verified.push(r);
      }
    }

    // 顺手执行一次退潮沉降清扫
    const swept = sweepDecayedMemes(nowMs);
    return { ok: true, ingested: touched, verified, sweptCount: swept.archived.length };
  }

  /**
   * 四条件自动退潮 -> 沉入 Memory V3 public_memes L2：
   * 1) 热度衰减低于沉降线 (heat < 0.45，约 48~72h 无新作者复现)
   * 2) 36h 内原样密集刷屏 >=4 次（洗脑速朽提前闭嘴）
   * 3) 主动玩满 3 次
   * 4) 学会满 14 天硬天花板兜底
   */
  function sweepDecayedMemes(nowMs = Date.now()) {
    if (!repo) return { archived: [] };
    const actives = repo.listSurfMemes({ statuses: ['active'], limit: 100 });
    const archived = [];
    for (const m of actives) {
      const decayedHeat = computeDecayedHeatScore(m.heatScore, m.lastSeenAtMs, nowMs);
      const isBurstSatiated = (Number(m.burstRepeatCount) || 0) >= BURST_SATIATION_COUNT
        && (nowMs - Number(m.burstWindowStartMs || 0)) <= BURST_WINDOW_MS;
      const isUsedUp = (Number(m.usedCount) || 0) >= SINGLE_MEME_MAX_USES;
      const isHardExpired = Number(m.learnedAtMs) > 0 && (nowMs - Number(m.learnedAtMs)) > MAX_LIFETIME_ACTIVE_MS;
      const isColdHeat = decayedHeat < HEAT_DROP_THRESHOLD;

      let reason = '';
      if (isBurstSatiated) reason = 'burst_satiation_36h';
      else if (isUsedUp) reason = 'used_cap_3';
      else if (isHardExpired) reason = 'hard_ceiling_14d';
      else if (isColdHeat) reason = 'heat_decayed';

      if (reason) {
        const res = archiveMemeToL2(m, { reason, nowMs });
        if (res.ok) archived.push({ memeId: m.memeId, term: m.term, reason, l2CardId: res.l2CardId });
      }
    }
    return { archived };
  }

  /**
   * 为私聊 / 群聊构造 0-Token 冲浪热梗与 L2 秒懂注入块：
   * - 情绪/烦恼倾诉一票否决（穿透句尾“哈哈/笑死”）
   * - 群聊默认禁主动抛梗（服从 allowGroupProactiveMeme 开关）
   * - 与 slang.json 同名去重（slang 优先）
   * - 被动召回 public_memes L2（>60d 自动旧义柔化，绝不续命）
   */
  function buildSurfMemePromptBlock({
    sessionKey = '',
    isGroup = false,
    latestText = '',
    recentHumanTexts = [],
    moodSnapshot = null,
    slangEntries = [],
    allowGroupProactiveMeme = undefined,
    nowMs = Date.now(),
  } = {}) {
    if (!repo) return '';
    const st = getSessionTracker(sessionKey);
    st.turnSeq += 1;

    const surfCfg = getCfg?.()?.lanes?.surf || repo.getConfigRecord?.()?.config?.lanes?.surf || {};
    const groupProactiveAllowed = allowGroupProactiveMeme !== undefined
      ? Boolean(allowGroupProactiveMeme)
      : surfCfg.allowGroupProactiveMeme === true;

    // 1) 构建 slang.json 优先级屏蔽集合
    const slangBlockedKeys = new Set();
    const slangAllKeys = new Set();
    for (const s of (Array.isArray(slangEntries) ? slangEntries : [])) {
      const k = normalizeMemeKey(s?.content || '');
      if (!k) continue;
      slangAllKeys.add(k);
      if (s?.status === 'rejected' || s?.usageMode === 'understand_only') {
        slangBlockedKeys.add(k);
      }
    }

    // 2) Jefferson 烦恼倾诉笑声穿透门控 + 心情高位门控
    const distress = isDistressOrSeriousVenting(latestText, recentHumanTexts);
    const moodDom = String(moodSnapshot?.dominant || '').toLowerCase();
    const moodBlocked = HIGH_MOOD_VETO_SET.has(moodDom);
    const sessionCooldownActive = st.turnSeq < st.cooldownUntilTurn || (st.turnSeq - st.lastProactiveTurn) < SESSION_PLAY_GAP_TURNS;
    const allowProactiveNow = !distress.blocked && !moodBlocked && !sessionCooldownActive && (!isGroup || groupProactiveAllowed);

    const actives = repo.listSurfMemes({ statuses: ['active'], limit: 30 });
    const latestLow = String(latestText || '').toLowerCase();
    const proactiveLines = [];
    const echoLines = [];

    for (const m of actives) {
      if (slangBlockedKeys.has(m.normKey)) continue;
      const sessionTier = m.scopeOverrides?.[sessionKey] || m.permTier;
      if (sessionTier === 'L0' || sessionTier === 'L1_U') continue;

      // 群聊若未开开关，L1_P 自动降格为 L1_E
      const effectiveTier = (sessionTier === 'L1_P' && isGroup && !groupProactiveAllowed) ? 'L1_E' : sessionTier;
      const matchedInMsg = Boolean(
        latestLow
        && ((m.term && latestLow.includes(m.term.toLowerCase()))
          || (m.triggerCue && m.triggerCue.length >= 2 && latestLow.includes(m.triggerCue.toLowerCase()))),
      );

      if (effectiveTier === 'L1_E') {
        if (matchedInMsg && echoLines.length < 2) {
          echoLines.push(`- ${m.term}：${m.meaningThirdPerson}${m.playHint ? `（${m.playHint}）` : ''}（仅对方先提时可顺势轻接）`);
        }
        continue;
      }

      if (effectiveTier === 'L1_P') {
        if (slangAllKeys.has(m.normKey)) continue; // 避免与群聊黑话表重复注入
        if (matchedInMsg && echoLines.length < 2) {
          echoLines.push(`- ${m.term}：${m.meaningThirdPerson}（对方已提及，可自然接茬）`);
          continue;
        }
        if (!allowProactiveNow) continue;
        if (m.usedCount >= SINGLE_MEME_MAX_USES) continue;
        if (m.lastUsedAtMs > 0 && (nowMs - m.lastUsedAtMs) < SINGLE_MEME_USE_COOLDOWN_MS) continue;
        if (proactiveLines.length < 2) {
          proactiveLines.push(`- ${m.term}：${m.meaningThirdPerson}${m.playHint ? `（${m.playHint}）` : ''}`);
        }
      }
    }

    // 3) 若上一轮触发了“对方困惑未懂”，附极简半句解释提示（仅本轮有效）
    let explainLine = '';
    if (st.pendingFeedback?.softExplainHint) {
      explainLine = st.pendingFeedback.softExplainHint;
      st.pendingFeedback.softExplainHint = '';
    }

    // 4) 被动召回 Memory V3 public_memes L2（平时 0 占用，仅消息命中词条时捞出，严禁续命）
    let l2Lines = [];
    const sqliteMemory = getSqliteMemory?.();
    if (latestText && sqliteMemory && typeof sqliteMemory.recallPublicMemeL2 === 'function') {
      try {
        const hits = sqliteMemory.recallPublicMemeL2({ query: latestText, nowMs, limit: 2 }) || [];
        l2Lines = hits.map((h) => h.promptLine).filter(Boolean);
      } catch {}
    }

    const blocks = [];
    if (proactiveLines.length) {
      blocks.push(`【近期刷到的良性热梗（仅话题天然契合且气氛轻松时可极低频自然用一次，绝不硬塞，句式标点严格服从发言规则）】\n${proactiveLines.join('\n')}`);
    }
    if (echoLines.length) {
      blocks.push(`【当前话题命中热梗参考】\n${echoLines.join('\n')}`);
    }
    if (l2Lines.length) {
      blocks.push(`【冷记忆流行梗秒懂（仅用于听懂对方意思，不主动续命或硬玩）】\n${l2Lines.join('\n')}`);
    }
    if (explainLine) {
      blocks.push(explainLine);
    }
    return blocks.join('\n');
  }

  /**
   * 监测猫猫刚发出的回复是否用到了活跃热梗：更新 usedCount / lastUsedAtMs 并布防下一轮负反馈止损
   */
  function recordOutgoingReply({ sessionKey = '', replyText = '', nowMs = Date.now() } = {}) {
    if (!repo || !replyText) return null;
    const low = String(replyText || '').toLowerCase();
    const actives = repo.listSurfMemes({ statuses: ['active'], limit: 30 });
    for (const m of actives) {
      if (!m.term || m.term.length < 2) continue;
      if (!low.includes(m.term.toLowerCase())) continue;
      const updated = repo.upsertSurfMeme({
        ...m,
        usedCount: (Number(m.usedCount) || 0) + 1,
        lastUsedAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      const st = getSessionTracker(sessionKey);
      st.lastProactiveTurn = st.turnSeq;
      st.pendingFeedback = {
        memeId: m.memeId,
        normKey: m.normKey,
        term: m.term,
        sentAtMs: nowMs,
        afterTexts: [],
        softExplainHint: '',
      };
      return updated;
    }
    return null;
  }

  /**
   * 接收对方后续发言，0-Token 判定是否触发困惑/冷场/反驳止损
   */
  function observeIncomingFeedback({ sessionKey = '', incomingText = '', isGroup = false, nowMs = Date.now() } = {}) {
    if (!repo || !incomingText) return { action: 'none' };
    const st = getSessionTracker(sessionKey);
    const pf = st.pendingFeedback;
    if (!pf) return { action: 'none' };
    if ((nowMs - pf.sentAtMs) > 15 * 60_000) {
      st.pendingFeedback = null;
      return { action: 'expired' };
    }
    pf.afterTexts.push(String(incomingText || '').trim());
    const fb = evaluateSurfMemeFeedback({
      latestReplyText: incomingText,
      recentAfterTexts: pf.afterTexts,
      isGroup,
      memeTerm: pf.term,
    });
    if (fb.kind === 'neutral') return { action: 'watching' };

    const meme = repo.getSurfMemeById(pf.memeId);
    if (!meme) {
      st.pendingFeedback = null;
      return { action: 'none' };
    }

    if (fb.kind === 'good') {
      st.pendingFeedback = null;
      return { action: 'good', memeId: meme.memeId };
    }

    const nextOverrides = { ...(meme.scopeOverrides || {}) };
    if (fb.kind === 'confused') {
      nextOverrides[sessionKey] = 'L1_E';
      repo.upsertSurfMeme({
        ...meme,
        negStrikes: (Number(meme.negStrikes) || 0) + 1,
        scopeOverrides: nextOverrides,
        updatedAtMs: nowMs,
      });
      pf.softExplainHint = `【接梗轻解提醒】对方没听懂「${meme.term}」：用半句话轻描淡写带过字面意思即可，严禁长篇科普或显摆。`;
      return { action: 'downgraded_L1_E', memeId: meme.memeId, sessionKey };
    }

    if (fb.kind === 'cold_ignore') {
      st.cooldownUntilTurn = st.turnSeq + SESSION_PLAY_GAP_TURNS;
      st.pendingFeedback = null;
      repo.upsertSurfMeme({
        ...meme,
        negStrikes: (Number(meme.negStrikes) || 0) + 2,
        updatedAtMs: nowMs,
      });
      archiveMemeToL2(meme, { reason: 'cold_ignore_stop_loss', nowMs });
      return { action: 'archived_cold_ignore', memeId: meme.memeId, cooldownTurns: SESSION_PLAY_GAP_TURNS };
    }

    if (fb.kind === 'offense') {
      nextOverrides[sessionKey] = 'L1_U';
      st.cooldownUntilTurn = st.turnSeq + SESSION_PLAY_GAP_TURNS;
      st.pendingFeedback = null;
      repo.upsertSurfMeme({
        ...meme,
        negStrikes: (Number(meme.negStrikes) || 0) + 3,
        scopeOverrides: nextOverrides,
        updatedAtMs: nowMs,
      });
      return { action: 'locked_L1_U', memeId: meme.memeId, sessionKey };
    }
    return { action: 'none' };
  }

  /**
   * 控制台手动一键升降级四级通行证 (L0 / L1_U / L1_E / L1_P)
   */
  function setMemeTier(memeId, nextTier, { nowMs = Date.now() } = {}) {
    if (!MEME_PERM_TIERS.includes(nextTier)) {
      return { ok: false, error: `无效的通行证级别：${nextTier}` };
    }
    const meme = repo?.getSurfMemeById?.(memeId);
    if (!meme) return { ok: false, error: '未找到指定流行梗' };

    if (nextTier === 'L0') {
      const updated = repo.upsertSurfMeme({
        ...meme,
        permTier: 'L0',
        status: 'quarantined',
        manualOverride: true,
        updatedAtMs: nowMs,
      });
      return { ok: true, meme: updated };
    }
    if (nextTier === 'L1_U') {
      const updated = repo.upsertSurfMeme({
        ...meme,
        permTier: 'L1_U',
        manualOverride: true,
        updatedAtMs: nowMs,
      });
      return archiveMemeToL2(updated, { reason: 'manual_tier_L1_U', nowMs });
    }
    const updated = repo.upsertSurfMeme({
      ...meme,
      permTier: nextTier,
      status: 'active',
      manualOverride: true,
      learnedAtMs: meme.learnedAtMs || nowMs,
      lastSeenAtMs: nowMs,
      heatScore: Math.max(1.8, Number(meme.heatScore) || 0),
      updatedAtMs: nowMs,
    });
    return { ok: true, meme: updated };
  }

  function listMemes({ statuses = null, limit = 60 } = {}) {
    return repo?.listSurfMemes?.({ statuses, limit }) || [];
  }

  return {
    ingestSurfItems,
    verifyAndClassifyMeme,
    sweepDecayedMemes,
    archiveMemeToL2,
    buildSurfMemePromptBlock,
    recordOutgoingReply,
    observeIncomingFeedback,
    setMemeTier,
    listMemes,
    getLookupQuotaState,
  };
}
