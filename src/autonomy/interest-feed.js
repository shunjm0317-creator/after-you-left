/**
 * 公开记忆兴趣反哺引擎与内容共鸣度计算器 (src/autonomy/interest-feed.js)
 *
 * 严格遵守三道隐私防火墙与 0-Token 热路径约束：
 * 1. 只抽取公开、非隐私的爱好/主题词：
 *    - Memory V3：仅限 visibility === 'global' 的偏好卡/非私密高频标签（物理跳过 owner_private）；
 *    - 世界的尽头：仅限 status === 'confirmed' 且 category === 'interest' 的公开特质；
 *    - 抖音 7 天去噪漏斗：仅限已跨 >=2 生物日且命中 >=3 次晋升的主题；
 * 2. 强隐私过滤：正则屏蔽私密/情绪/人名/金融/密码/医疗等词，并叠加用户控制台手动屏蔽表 blockedKeywords；
 * 3. 为「刷抖音 / 逛 B 站 / 自主刷 X」提供公开兴趣种子，并计算纯客观的「内容共鸣度 (resonance ∈ [0,1])」；
 *    具体的分享行为决策统一收口给情感动力学引擎 (mood-engine.js)，本模块绝不另起平行情绪状态机。
 */

const PRIVACY_BLOCK_RE = /(?:密码|银行|支付宝|微信支付|工资|薪资|合同|病历|抑郁|焦虑|自杀|失眠|分手|前任|暗恋|亲密|情趣|内衣|睡衣|地址|身份证|手机号|验证码|隐私|秘密|崩溃|好累|乏力|难受|委屈|哭|吵架|黑话|主人|哥哥|老公|老婆|宝贝|笨蛋)/i;
const STOPWORDS = new Set([
  '喜欢', '偏好', '习惯', '最近', '经常', '平时', '日常', '东西', '事情', '内容',
  '视频', '推文', '动态', '今天', '明天', '昨天', '晚上', '深夜', '工作', '学习',
  '休息', '聊天', '私聊', '群聊', '消息', '记录', '模式', '设置', '功能', '系统',
]);

function normalizeSeedTerm(raw) {
  let s = String(raw ?? '')
    .replace(/^#+/, '')
    .replace(/[【】\[\]()（）《》"'“”‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  // 去掉过长句子，仅保留短主题词
  if (s.length > 14) {
    const firstSeg = s.split(/[，。、,.;；:：/\-|·]/)[0]?.trim() || '';
    s = firstSeg.length >= 2 && firstSeg.length <= 14 ? firstSeg : s.slice(0, 12).trim();
  }
  if (s.length < 2 || s.length > 14) return '';
  if (/^\d+$/.test(s)) return '';
  if (STOPWORDS.has(s.toLowerCase())) return '';
  if (PRIVACY_BLOCK_RE.test(s)) return '';
  return s;
}

export function normalizeBlockedKeywords(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const s = String(raw ?? '').trim().slice(0, 24);
    const low = s.toLowerCase();
    if (!s || seen.has(low)) continue;
    seen.add(low);
    out.push(s);
    if (out.length >= 60) break;
  }
  return out;
}

function isBlockedByUser(term, blockedSet) {
  if (!term || !blockedSet || blockedSet.size === 0) return false;
  const low = term.toLowerCase();
  if (blockedSet.has(low)) return true;
  for (const b of blockedSet) {
    if (b.length >= 2 && (low.includes(b) || b.includes(low))) return true;
  }
  return false;
}

function extractCandidateTermsFromText(text) {
  const raw = String(text ?? '');
  if (!raw) return [];
  const out = [];
  const hashRe = /#([^\s#@]{2,14})/g;
  let m;
  while ((m = hashRe.exec(raw)) !== null) out.push(m[1]);
  const quotedRe = /[「《【"]([^」》】"]{2,14})[」》】"]/g;
  while ((m = quotedRe.exec(raw)) !== null) out.push(m[1]);
  if (!out.length) {
    for (const part of raw.split(/[，。、,.;；/\n|·]/)) {
      const t = part.trim();
      if (t.length >= 2 && t.length <= 12) out.push(t);
    }
  }
  return out;
}

/**
 * 0-Token 聚合提取公开兴趣种子列表
 */
export function collectPublicInterestSeeds({
  sqliteMemory = null,
  worldEndManager = null,
  douyinPersonal = null,
  xWatchlist = [],
  blockedKeywords = [],
  maxSeeds = 8,
  nowMs = Date.now(),
} = {}) {
  const blockedList = normalizeBlockedKeywords(blockedKeywords);
  const blockedSet = new Set(blockedList.map((s) => s.toLowerCase()));
  const map = new Map(); // lower -> { term, score, sources: Set, isCoreL0: bool, recentBoost: bool }

  const addSeed = (rawTerm, { weight = 0.35, source = 'memory', isCoreL0 = false, recentBoost = false } = {}) => {
    const term = normalizeSeedTerm(rawTerm);
    if (!term || isBlockedByUser(term, blockedSet)) return;
    const key = term.toLowerCase();
    const cur = map.get(key) || { term, score: 0, sources: new Set(), isCoreL0: false, recentBoost: false };
    cur.score = Math.min(1.0, cur.score + weight);
    cur.sources.add(source);
    if (isCoreL0) cur.isCoreL0 = true;
    if (recentBoost) cur.recentBoost = true;
    map.set(key, cur);
  };

  // 1) Memory V3：仅限 visibility === 'global' 的非私密卡片与公开标签
  try {
    const memSnap = sqliteMemory?.getSnapshot?.() || sqliteMemory?.getOverview?.() || null;
    const cards = Array.isArray(memSnap?.cards) ? memSnap.cards : [];
    const sevenDaysMs = 7 * 86_400_000;
    for (const c of cards) {
      if (!c || c.dormant || c.status === 'superseded') continue;
      if (String(c.visibility || '').toLowerCase() !== 'global') continue;
      if (String(c.scope || '').toLowerCase() === 'owner_private' && String(c.kind || '') !== 'preference') continue;
      const isL0 = String(c.tier || '').toUpperCase() === 'L0';
      const updatedAt = Number(c.updated_at || c.updatedAt || 0);
      const isRecent = updatedAt > 0 && (nowMs - updatedAt) <= sevenDaysMs;
      const baseW = (isL0 ? 0.55 : 0.32) + (isRecent ? 0.18 : 0);
      const tags = Array.isArray(c.tags) ? c.tags : [];
      for (const tag of tags) {
        addSeed(tag, { weight: baseW, source: 'memory_v3', isCoreL0: isL0, recentBoost: isRecent });
      }
      if (!tags.length && c.title) {
        for (const t of extractCandidateTermsFromText(c.title).slice(0, 2)) {
          addSeed(t, { weight: baseW * 0.85, source: 'memory_v3', isCoreL0: isL0, recentBoost: isRecent });
        }
      }
    }
  } catch {}

  // 2) 世界的尽头：仅限已确认的公开 interest 特质 + 抖音去噪晋升主题
  try {
    const weState = worldEndManager?.getState?.() || null;
    const profile = Array.isArray(weState?.ownerProfile) ? weState.ownerProfile : [];
    for (const item of profile) {
      if (!item || item.status !== 'confirmed') continue;
      if (String(item.category || '').toLowerCase() !== 'interest') continue;
      for (const t of extractCandidateTermsFromText(`${item.title || ''} ${item.text || ''}`).slice(0, 3)) {
        addSeed(t, { weight: 0.48, source: 'world_end', isCoreL0: true });
      }
    }
  } catch {}

  try {
    const promoted = douyinPersonal?.getPromotedThemes?.(nowMs) || [];
    for (const th of promoted) {
      addSeed(th.themeKey || th, { weight: 0.44, source: 'douyin_funnel', recentBoost: true });
    }
  } catch {}

  // 3) 用户主动指定的 X 话题（天然是公开兴趣信号）
  if (Array.isArray(xWatchlist)) {
    for (const w of xWatchlist) {
      if (!w || w.kind !== 'topic' || !w.target) continue;
      addSeed(w.target, {
        weight: w.priority === 'focus' ? 0.72 : 0.42,
        source: 'x_watchlist',
        isCoreL0: w.priority === 'focus',
        recentBoost: true,
      });
    }
  }

  const limit = Math.max(1, Math.min(20, Number(maxSeeds) || 8));
  const seeds = Array.from(map.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => ({
      term: x.term,
      score: Math.round(x.score * 100) / 100,
      sources: Array.from(x.sources),
      isCoreL0: x.isCoreL0,
      recentBoost: x.recentBoost,
    }));

  return { seeds, blockedKeywords: blockedList };
}

/**
 * 纯客观内容共鸣度计算（0-Token）：
 * 仅衡量一条内容与公开兴趣种子 / 主人关注清单的客观契合度（resonance ∈ [0, 1]），
 * 不做行为决策——是否兴奋带图分享、轻放信箱或静默留痕，统一交由心情引擎结合此刻真实心境裁决。
 */
export function computeContentResonance({
  text = '',
  authorHandle = '',
  tags = [],
  seeds = [],
  watchlistEntry = null,
  engagementScore = 0,
} = {}) {
  const hay = `${String(text || '')} ${Array.isArray(tags) ? tags.join(' ') : ''}`.toLowerCase();
  const handleLow = String(authorHandle || '').replace(/^@+/, '').trim().toLowerCase();
  let resonance = 0.14;
  const matchedSeeds = [];
  let isFocusWatch = false;
  let isNormalWatch = false;

  if (watchlistEntry) {
    if (watchlistEntry.priority === 'focus') {
      isFocusWatch = true;
      resonance += 0.56;
    } else if (watchlistEntry.kind === 'user' && handleLow && watchlistEntry.target?.replace(/^@+/, '').toLowerCase() === handleLow) {
      isNormalWatch = true;
      resonance += 0.22;
    } else {
      isNormalWatch = true;
      resonance += 0.20;
    }
  }

  for (const seed of Array.isArray(seeds) ? seeds : []) {
    const t = String(seed?.term || '').trim().toLowerCase();
    if (!t || t.length < 2) continue;
    if (hay.includes(t)) {
      matchedSeeds.push(seed.term);
      const boost = (seed.isCoreL0 ? 0.40 : 0.22) + (seed.recentBoost ? 0.14 : 0);
      resonance += boost;
      if (matchedSeeds.length >= 2) break;
    }
  }

  if (Number(engagementScore) > 0) {
    resonance += Math.min(0.10, Number(engagementScore) * 0.10);
  }

  resonance = Math.max(0, Math.min(1, Math.round(resonance * 100) / 100));
  return { resonance, matchedSeeds, isFocusWatch, isNormalWatch };
}

/**
 * 为 B 站 / 抖音选题按 60% 公开兴趣词 / 40% 随机原词混选关键词
 */
export function pickInterestGuidedKeyword({
  seeds = [],
  fallbackKeywords = [],
  interestRatio = 0.6,
  randomFn = () => Math.random(),
} = {}) {
  const cleanSeeds = (Array.isArray(seeds) ? seeds : []).map((s) => (typeof s === 'string' ? s : s?.term)).filter(Boolean);
  const cleanFallbacks = (Array.isArray(fallbackKeywords) ? fallbackKeywords : []).map((s) => String(s || '').trim()).filter(Boolean);
  const r = Number(randomFn());
  if (cleanSeeds.length > 0 && (r < interestRatio || cleanFallbacks.length === 0)) {
    const idx = Math.floor(Math.max(0, Math.min(0.9999, Number(randomFn()))) * cleanSeeds.length);
    return { keyword: cleanSeeds[idx], fromInterest: true };
  }
  if (cleanFallbacks.length > 0) {
    const idx = Math.floor(Math.max(0, Math.min(0.9999, Number(randomFn()))) * cleanFallbacks.length);
    return { keyword: cleanFallbacks[idx], fromInterest: false };
  }
  return { keyword: '', fromInterest: false };
}
