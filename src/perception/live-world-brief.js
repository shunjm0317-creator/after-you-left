/**
 * 全维现场拼图与双向情绪突变汇聚器 (src/perception/live-world-brief.js)
 *
 * 职责：
 * 1. 将 A 级公开动态（最近 72h X 原创推文缓存）+ B 级当下生活状态（本机电脑大类 / iPhone 实时状态 / 网易云曲目）
 *    凝聚成一份轻量、零冷数字、零监控流水账的常驻视野块，专供主人私聊、主动联系与全部场景钩子共享；
 * 2. 群聊严禁调用（Fail-Closed 隔离由上游把关，同时此处强制仅读主人自有信号源）；
 * 3. 输出结构化情绪优先信号 (`activeDistressSignal`)，供场景期望查岗在唤醒前自动软化为情绪关怀，避免两边打架；
 * 4. 严禁向模型暴露任何「20分钟冷却/可用次数/配额」措辞，彻底杜绝模型产生定时打卡冲动。
 */

const NEG_BRIEF_RE = /(?:乏力|唉|麻了|好累|心累|累死|撑不住|崩了|崩溃|烦死|好烦|难过|难受|委屈|想哭|失眠|睡不着|压力|焦虑|emo|孤独|寂寞|绝望|无语|气死|破防|没意思|好空|疲惫|头疼|不舒服|tired|exhausted|drained|sad|lonely|crying|anxious|depressed|寂し|つらい|しんどい|疲れ|眠れな|ひとり|悲し|泣き|無理|最悪|だるい|虚しい)/i;
const POS_BRIEF_RE = /(?:好开心|太开心|超开心|太爽了|好爽|绝了|中奖|出片|太棒了|好耶|幸福|赢了|成功了|太好了|圆满|哈哈哈哈|happy|excited|awesome|yay|嬉しい|楽し|最高|やった)/i;

export function formatRelativeAgoZh(tsMs, nowMs = Date.now()) {
  const t = Number(tsMs) || 0;
  if (!t) return '不久前';
  const diffMs = Math.max(0, Number(nowMs) - t);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 3) return '刚刚';
  if (diffMin < 15) return '十几分钟前';
  if (diffMin < 45) return '半小时左右前';
  if (diffMin < 90) return '约1小时前';
  const diffH = Math.floor(diffMs / 3_600_000);
  if (diffH < 6) return `约${diffH}小时前`;

  const bjNow = new Date(Number(nowMs) + 8 * 3_600_000);
  const bjThen = new Date(t + 8 * 3_600_000);
  const dayNow = Math.floor(bjNow.getTime() / 86_400_000);
  const dayThen = Math.floor(bjThen.getTime() / 86_400_000);
  const dayDiff = dayNow - dayThen;
  const h = bjThen.getUTCHours();
  const period = h < 6 ? '凌晨' : (h < 11 ? '上午' : (h < 14 ? '中午' : (h < 18 ? '下午' : (h < 23 ? '晚上' : '深夜'))));
  if (dayDiff === 0) return `今天${period}`;
  if (dayDiff === 1) return `昨天${period}`;
  if (dayDiff === 2) return `前天${period}`;
  return `${Math.max(3, dayDiff)}天前`;
}

export function describePcAmbientSoft(pcSnap = null) {
  if (!pcSnap || !pcSnap.online || pcSnap.privacyBlocked) return '';
  if (pcSnap.isLocked || Number(pcSnap.idleSec) >= 180) return '';
  const cat = String(pcSnap.category || 'other').toLowerCase();
  const sigs = Array.isArray(pcSnap.behaviorSignals) ? pcSnap.behaviorSignals : [];
  if (sigs.some((s) => s.kind === 'late_night_active')) {
    return '这么晚了好像还在电脑前没去睡';
  }
  if (sigs.some((s) => s.kind === 'deep_grind')) {
    return '在电脑前连续忙了好一阵正事，可能有点累了';
  }
  if (sigs.some((s) => s.kind === 'restless_switching')) {
    return '刚才在电脑前有点坐不住、来回切东西看';
  }
  if (cat === 'code') return '在电脑前写代码或折腾项目';
  if (cat === 'work') return '在电脑前忙正事或看文档';
  if (cat === 'game') return '在电脑上打游戏放松';
  if (cat === 'video') return '在电脑上看视频';
  if (cat === 'music') return '在电脑前听歌';
  if (cat === 'browser') return '在电脑上逛网页';
  if (cat === 'chat') return '在电脑前看聊天消息';
  return '正在电脑前活跃';
}

export function describeMobileAmbientSoft(mobSnap = null, nowMs = Date.now()) {
  if (!mobSnap || !mobSnap.enabled || !mobSnap.lastEventAtMs) return '';
  const ageMs = nowMs - Number(mobSnap.lastEventAtMs);
  if (ageMs < 0 || ageMs > 30 * 60_000) return '';
  const bits = [];
  if (mobSnap.sleepFocus) {
    bits.push('手机开了睡眠专注');
  } else if (mobSnap.activeApp) {
    const cat = String(mobSnap.category || 'other').toLowerCase();
    if (cat === 'video') bits.push(`刚在手机上刷${mobSnap.activeApp}`);
    else if (cat === 'game') bits.push(`在手机上玩${mobSnap.activeApp}`);
    else if (cat === 'music') bits.push(`用手机听${mobSnap.activeApp}`);
    else if (cat === 'social') bits.push(`刚用过手机上的${mobSnap.activeApp}`);
    else bits.push(`刚在手机上打开了${mobSnap.activeApp}`);
  }
  if (mobSnap.charging && !mobSnap.sleepFocus) {
    bits.push('手机充着电');
  }
  return bits.join('，');
}

export function classifyBriefTweetMood(tweet = {}, matchEmotionDecoders = null) {
  const txt = String(tweet?.text || tweet?.text_clean || '').trim();
  if (!txt) return { polarity: 'neutral', strong: false, label: '' };
  const cluster = String(tweet?.snrCluster || tweet?.snr_cluster || '').toLowerCase();
  const decHits = typeof matchEmotionDecoders === 'function' ? (matchEmotionDecoders(txt) || []) : [];
  const negDec = decHits.find((d) => ['tired_drained', 'hurt_sad', 'angry_irritated', 'anxious_stressed', 'guarded_probing'].includes(String(d?.decoder?.moodState || '')));
  const posDec = decHits.find((d) => ['happy_excited', 'warm_affectionate', 'proud_excited'].includes(String(d?.decoder?.moodState || '')));

  if (NEG_BRIEF_RE.test(txt) || cluster === 'vulnerable' || negDec) {
    return {
      polarity: 'negative',
      strong: true,
      label: negDec?.decoder?.moodLabel || '低落或疲惫',
    };
  }
  if (POS_BRIEF_RE.test(txt) || posDec) {
    return {
      polarity: 'positive',
      strong: true,
      label: posDec?.decoder?.moodLabel || '开心或兴奋',
    };
  }
  return { polarity: 'neutral', strong: false, label: '' };
}

/**
 * 构造统一全维现场拼图（专供主人私聊常规对话 / proactiveCheck / 所有场景期望钩子共享）
 */
export function buildLiveWorldBrief({
  perceptionHub = null,
  xConnector = null,
  xWatchAndReader = null,
  douyinConnector = null,
  ncmTogether = null,
  worldEndManager = null,
  nowMs = Date.now(),
  mode = 'ambient',
  maxTweets = 3,
  maxTweetAgeHours = 72,
} = {}) {
  const snap = perceptionHub?.getSnapshot?.(nowMs) || null;
  const matchDecoders = worldEndManager?.matchEmotionDecoders
    || worldEndManager?._internals?.statsEngine?.matchEmotionDecoders
    || null;

  // 1) A 级：最近 X 原创推文缓存（从 SQLite 只读，零网络耗时）
  const rawTweets = typeof xConnector?.getRecentCachedPosts === 'function'
    ? xConnector.getRecentCachedPosts({ limit: Math.max(1, Math.min(5, Number(maxTweets) || 3)), maxAgeHours: maxTweetAgeHours, nowMs })
    : [];
  const recentTweets = rawTweets.map((tw) => {
    const mood = classifyBriefTweetMood(tw, matchDecoders);
    return {
      id: String(tw.id || ''),
      text: String(tw.text || '').trim().slice(0, 140),
      createdAtMs: Number(tw.createdAtMs) || 0,
      agoLabel: formatRelativeAgoZh(tw.createdAtMs, nowMs),
      moodPolarity: mood.polarity,
      moodStrong: mood.strong,
      moodLabel: mood.label,
    };
  }).filter((tw) => tw.text);

  // 2) B 级：电脑 + iPhone + 网易云当前柔化状态
  const pcSnap = perceptionHub?.getForegroundSnapshot?.(nowMs) || snap?.pc || null;
  const pcLine = describePcAmbientSoft(pcSnap);
  const mobileLine = describeMobileAmbientSoft(snap?.mobile || null, nowMs);

  let ncmLine = '';
  try {
    const ncmSt = ncmTogether?.getStatus?.() || ncmTogether?.getState?.() || null;
    const trackName = String(ncmSt?.currentTrack?.name || ncmSt?.room?.name || '').trim();
    const artist = String(ncmSt?.currentTrack?.artist || ncmSt?.room?.artist || '').trim();
    if (trackName) {
      ncmLine = `网易云在放《${trackName.slice(0, 24)}》${artist ? `(${artist.slice(0, 16)})` : ''}`;
    }
  } catch {}

  let douyinLine = '';
  try {
    const dySamples = typeof douyinConnector?.getRecentSameDayLikes === 'function'
      ? douyinConnector.getRecentSameDayLikes(nowMs)
      : [];
    if (Array.isArray(dySamples) && dySamples.length >= 2) {
      const recentTitles = dySamples.slice(-2).map((x) => String(x.title || '').slice(0, 20)).filter(Boolean);
      if (recentTitles.length) {
        douyinLine = `今天刷抖音点过喜欢：${recentTitles.join(' / ')}`;
      }
    }
  } catch {}

  // 3) 情绪优先归因：近 3h 内存在明显负面/疲惫推文 OR 多维负面交叉信号 -> 供查岗前软化语气
  let activeDistressSignal = { active: false, source: '', summary: '', tweetText: '' };
  let activePositiveSignal = { active: false, source: '', summary: '', tweetText: '' };

  const recent3hTweet = recentTweets.find((tw) => tw.createdAtMs > 0 && (nowMs - tw.createdAtMs) <= 3 * 3_600_000 && tw.moodStrong);
  if (recent3hTweet && recent3hTweet.moodPolarity === 'negative') {
    activeDistressSignal = {
      active: true,
      source: 'x_tweet',
      summary: `他${recent3hTweet.agoLabel}在 X 发了条透着${recent3hTweet.moodLabel || '低落'}的推文：「${recent3hTweet.text.slice(0, 80)}」`,
      tweetText: recent3hTweet.text,
    };
  } else if (recent3hTweet && recent3hTweet.moodPolarity === 'positive') {
    activePositiveSignal = {
      active: true,
      source: 'x_tweet',
      summary: `他${recent3hTweet.agoLabel}在 X 发了条挺开心的推文：「${recent3hTweet.text.slice(0, 80)}」`,
      tweetText: recent3hTweet.text,
    };
  }

  if (!activeDistressSignal.active && snap?.crossSignals?.triggered) {
    activeDistressSignal = {
      active: true,
      source: 'cross_signal',
      summary: snap.crossSignals.softSummary || '多路生活状态隐约透着疲惫或心神不宁',
      tweetText: '',
    };
  }

  const lines = [];
  if (recentTweets.length > 0) {
    const twLines = recentTweets.map((tw) => `  · ${tw.agoLabel}：「${tw.text.slice(0, 96)}」`);
    lines.push(`- 公开 X 动态（A级明面，可自然聊起）：\n${twLines.join('\n')}`);
  }
  const liveParts = [pcLine, mobileLine, ncmLine, douyinLine].filter(Boolean);
  if (liveParts.length > 0) {
    lines.push(`- 当下生活状态（B级同处一室氛围）：${liveParts.join('；')}`);
  }
  try {
    const digest = typeof xWatchAndReader?.getRecentDigest === 'function' ? xWatchAndReader.getRecentDigest(2) : [];
    const freshDigest = (Array.isArray(digest) ? digest : []).filter((d) => d && d.text && (nowMs - (Number(d.tsMs || d.seenAtMs) || 0)) <= 12 * 3_600_000);
    if (freshDigest.length > 0 && mode === 'ambient') {
      const snippet = freshDigest.map((d) => `${d.author ? `@${d.author}` : ''}${String(d.text).slice(0, 36)}`).join(' / ');
      lines.push(`- 最近顺眼刷到的 X 见闻（仅主人主动问起时自然接话，切勿无故强行提起）：${snippet}`);
    }
  } catch {}

  if (!lines.length) {
    return {
      text: '',
      hasContent: false,
      recentTweets,
      activeDistressSignal,
      activePositiveSignal,
      pcLine,
      mobileLine,
      ncmLine,
    };
  }

  const footer = mode === 'hook'
    ? '（以上为当下全维参考：X 推文属公开动态可坦荡提及；电脑/手机状态仅作自然背景，切勿像装了监控一样报软件名或切窗数字。）'
    : '（以上为当下全维参考：X 推文属公开动态，聊到或想关心时可坦荡提起；电脑/手机仅作同处一室的心里底数，切勿无故报软件名、窗口标题或切窗记录。）';

  const text = `【他的近况拼图】\n${lines.join('\n')}\n${footer}`;
  return {
    text: text.slice(0, 720),
    hasContent: true,
    recentTweets,
    activeDistressSignal,
    activePositiveSignal,
    pcLine,
    mobileLine,
    ncmLine,
  };
}
