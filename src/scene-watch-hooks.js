/**
 * 统一「场景期望钩子 (Scene Watch Hook)」引擎 (src/scene-watch-hooks.js)
 *
 * 架构约定（自驱中心长期沿用）：
 * 1. 把「晚安 1h 待确认入睡」「出门买烟/上课/忙一会」「刷会视频待会陪你」与模型自主创建的事件闹钟
 *    统一抽象为同一个「场景期望钩子」对象，拒绝把规则写死。
 * 2. 0-Token 同场景一致性预筛：若场景本身预期某个渠道（如“去刷会抖音”→ douyin、“去听会歌”→ ncm），
 *    对应渠道不误报；仅偏离当前场景的跨通道活跃才交给模型做轻提示自主判断（质问/调侃/静默全由模型决定）。
 * 3. 单次消费 + 强冷却防连环轰炸；群聊命中时支持「先在群里冷冷点一句（守软沙箱），再回私聊质问」双阶段闭环。
 */
import crypto from 'node:crypto';

export const SCENE_WATCH_SLEEP_OBSERVE_MS = 60 * 60_000;
const GOODNIGHT_FOLLOWUP_GRACE_MS = 30_000;
const DEFAULT_HOOK_COOLDOWN_MS = 20 * 60_000;

const SLEEP_SCENE_RE = /(?:晚安|(?<![不没别未难想])(?:我先睡了|先睡了|去睡了|我去睡了|睡觉了|睡觉去|准备睡了|要睡了|睡啦)|good\s*night|\bgn\b)/i;
const WORK_SCENE_RE = /(?:(?<![不没别未])(?:去写代码|写代码去了|写会(?:儿)?代码|敲代码去了|去敲代码|改会(?:儿)?bug|调会(?:儿)?代码|写项目去了|去写项目|去工作|工作去了|忙工作|去干活|干活去了|去写方案|去写文档|去学习|学习去了|看会(?:儿)?书|写作业去了|去写作业))/i;
const WORK_DONE_RE = /(?:写完了|忙完了|下班了|干完了|不写了|收工了|搞定了|弄完了)/;
const BRB_RETURN_RE = /(?:回来了|不玩了|不刷了|不看了|不打了|聊完了|水完了|来陪你|陪你啦|陪你聊)/;
const BRB_SCENE_RE = /(?:待会(?:再)?陪你|一会(?:儿)?(?:再)?陪你|等我(?:忙完|回来|刷完|玩完)|(?<![不没别未])(?:去玩一?会(?:儿)?|玩一?会(?:儿)?|去放松一?会(?:儿)?|放松一?会(?:儿)?|去休息一?会(?:儿)?|缓一?会(?:儿)?|去群里(?:聊(?:一?会(?:儿)?)?天?|聊聊|水一?会(?:儿)?|说点事|看一?会(?:儿)?)|水一?会(?:儿)?群|逛一?会(?:儿)?群|去聊一?会(?:儿)?天?|聊一?会(?:儿)?天|吹一?会(?:儿)?水|回个?微信|微信聊(?:会(?:儿)?|点事)|刷会(?:儿)?(?:视频|抖音|b站|B站|贴吧|微博)|去刷(?:会(?:儿)?|一会(?:儿)?)?(?:视频|抖音|b站|B站)|看(?:会(?:儿)?|个)?(?:视频|电影|剧|动漫|番|直播)|听会(?:儿)?歌|打(?:一?把|会(?:儿)?)游戏|去玩(?:一?会(?:儿)?|把)?游戏|玩游戏去了|开(?:一?把)|摸会(?:儿)?鱼|忙一会(?:儿)?(?:再聊|再找你)?))/i;
const AWAY_SCENE_RE = /(?:出门(?:买|逛|办事|拿|吃|走)?|出去(?:买|逛|吃|玩|一趟)|去买(?:烟|菜|饭|奶茶|咖啡|东西)|去上课|上课去了|去开会|开会去了|去上班|上班去了|去洗澡|洗澡去了|去吃(?:饭|早饭|早餐|午饭|午餐|晚饭|晚餐|夜宵|宵夜|东西)|吃(?:饭|早饭|早餐|午饭|午餐|晚饭|晚餐|夜宵|宵夜)去了|去健身|去剪头|去医院)/i;
const MICRO_LEAVE_RE = /(?:倒杯?水|喝口水|上个?厕所|去个?洗手间|拿个?快递|签收|回个?消息|接个?电话|马上回|一秒)/;

const CN_NUM_MAP = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function parseCnOrDigitNum(raw) {
  const s = String(raw || '').trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    const tens = a ? (CN_NUM_MAP[a] ?? NaN) : 1;
    const ones = b ? (CN_NUM_MAP[b] ?? 0) : 0;
    return Number.isFinite(tens) ? tens * 10 + ones : NaN;
  }
  if (s.length === 1 && s in CN_NUM_MAP) return CN_NUM_MAP[s];
  return NaN;
}

/**
 * 0-Token 解析主人话里的具体时长或截止时间点（返回分钟数，5~240；未提及返回 0）
 * 支持：半小时 / 20分钟 / 二十分钟 / 1.5小时 / 一个半小时 / 两小时 / 到四点 / 到16:30 / 玩到五点半
 */
export function parseOwnerDurationMinutes(text = '', nowMs = Date.now()) {
  const clean = String(text || '').replace(/\s+/g, '').trim();
  if (!clean || clean.length > 100) return 0;

  const hourHalfM = /([一二两三四五六七八九\d]+)个?半小时/.exec(clean);
  if (hourHalfM) {
    const n = parseCnOrDigitNum(hourHalfM[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 4) return Math.round((n + 0.5) * 60);
  }
  if (/半个?小时|半钟头/.test(clean)) return 30;
  const hourMinM = /(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*个?小时(?:(\d+|[一二两三四五六七八九十]+)分)?/.exec(clean);
  if (hourMinM) {
    const h = parseCnOrDigitNum(hourMinM[1]);
    const m = hourMinM[2] ? parseCnOrDigitNum(hourMinM[2]) : 0;
    if (Number.isFinite(h) && h > 0) {
      return Math.max(5, Math.min(240, Math.round(h * 60 + (Number.isFinite(m) ? m : 0))));
    }
  }
  const minM = /(\d+|[一二两三四五六七八九十]{1,3})\s*分钟?/.exec(clean);
  if (minM) {
    const m = parseCnOrDigitNum(minM[1]);
    if (Number.isFinite(m) && m >= 5) return Math.max(5, Math.min(240, Math.round(m)));
  }

  // 截止时间点（北京时间）：如 到四点 / 到16:30 / 玩到五点半
  const untilM = /(?:到|至)(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:[:：点时](\d{1,2}|半)?)/.exec(clean);
  if (untilM) {
    let targetH = parseCnOrDigitNum(untilM[1]);
    const rawMin = untilM[2];
    const targetM = rawMin === '半' ? 30 : (rawMin ? Math.min(59, Math.max(0, Number(rawMin) || 0)) : 0);
    if (Number.isFinite(targetH) && targetH >= 0 && targetH <= 24) {
      const bjNow = new Date(Number(nowMs) + 8 * 3600_000);
      const curH = bjNow.getUTCHours();
      const curM = bjNow.getUTCMinutes();
      const curTotal = curH * 60 + curM;
      if (targetH <= 12 && curH >= 12 && (targetH * 60 + targetM) <= curTotal) {
        targetH += 12;
      }
      let diff = (targetH * 60 + targetM) - curTotal;
      if (diff <= 0) diff += 12 * 60;
      if (diff >= 5 && diff <= 240) return Math.round(diff);
    }
  }
  return 0;
}

export function isReturnFromBrbMessage(text = '') {
  const s = String(text || '').trim();
  return Boolean(s && s.length <= 80 && BRB_RETURN_RE.test(s));
}

export function isWorkDoneMessage(text = '') {
  const s = String(text || '').trim();
  return Boolean(s && s.length <= 80 && WORK_DONE_RE.test(s));
}

/** 从场景原话自动推断“预期合理通道”（0-Token 一致性预筛，不写死全局黑名单） */
export function inferExpectedChannelsFromScene(sceneText = '', kind = 'custom') {
  const s = String(sceneText || '');
  const expected = new Set();
  if (kind === 'sleep') return [];
  if (kind === 'work') {
    expected.add('work');
    expected.add('code');
    expected.add('browser_work');
    return Array.from(expected);
  }
  if (/(?:群里|水一?会?群|逛一?会?群|群聊|qq群|去聊一?会(?:儿)?天?|聊一?会(?:儿)?天|吹一?会(?:儿)?水)/i.test(s)) {
    expected.add('group');
    expected.add('poke');
    expected.add('qq_window');
  }
  if (/(?:微信|回个?微信)/i.test(s)) {
    expected.add('wechat_window');
  }
  if (kind === 'brb' && /(?:玩一?会|放松|休息|摸会?鱼|缓一?会)/i.test(s)) {
    expected.add('group');
    expected.add('poke');
    expected.add('qq_window');
  }
  if (kind === 'brb' && /(?:玩一?会|放松|休息|摸会?鱼|抖音|刷会?视频|刷短视频|刷视频|b站|B站|bilibili|看(?:会|个)?(?:视频|电影|剧|动漫|番|直播)|游戏|开(?:一?把)|听会?歌|网易云)/i.test(s)) {
    expected.add('video');
    expected.add('game');
    expected.add('browser_distract');
    expected.add('douyin');
    expected.add('bilibili');
    expected.add('ncm');
  } else {
    if (/(?:抖音|刷会?视频|刷短视频|刷视频)/i.test(s)) { expected.add('douyin'); expected.add('video'); expected.add('browser_distract'); }
    if (/(?:网易云|听会?歌|听音乐|一起听)/i.test(s)) expected.add('ncm');
    if (/(?:b站|B站|bilibili|小破站|看番|追番)/i.test(s)) { expected.add('bilibili'); expected.add('video'); expected.add('browser_distract'); }
  }
  return Array.from(expected);
}

/** 归一化单个场景期望钩子对象 */
export function normalizeSceneWatchHook(raw = {}, nowMs = Date.now()) {
  const kind = ['sleep', 'work', 'away', 'brb', 'custom'].includes(raw.kind) ? raw.kind : 'custom';
  const scene = String(raw.scene || raw.title || (kind === 'sleep' ? '准备睡觉' : (kind === 'work' ? '去工作' : '暂时有事'))).trim().slice(0, 100);
  const createdAt = Number(raw.createdAt) || nowMs;
  const defaultSpanMs = kind === 'sleep'
    ? SCENE_WATCH_SLEEP_OBSERVE_MS
    : (kind === 'work' ? 120 * 60_000 : (kind === 'brb' ? 45 * 60_000 : 75 * 60_000));
  const expiresAt = Number(raw.expiresAt) || (createdAt + defaultSpanMs);
  const expectedChannels = Array.isArray(raw.expectedChannels)
    ? raw.expectedChannels.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : inferExpectedChannelsFromScene(scene, kind);
  return {
    id: String(raw.id || `sw_${createdAt.toString(36)}_${crypto.randomBytes(2).toString('hex')}`),
    kind,
    scene,
    createdAt,
    expiresAt,
    linkedAlarmId: String(raw.linkedAlarmId || '').trim(),
    expectedChannels,
    source: String(raw.source || 'owner_msg'),
    status: ['active', 'triggered', 'expired', 'cancelled'].includes(raw.status) ? raw.status : 'active',
    triggerCount: Math.max(0, Math.round(Number(raw.triggerCount) || 0)),
    maxTriggers: Math.max(1, Math.min(5, Math.round(Number(raw.maxTriggers) || (kind === 'sleep' ? 1 : 2)))),
    lastTriggeredAt: Number(raw.lastTriggeredAt) || 0,
    lastTriggeredAction: String(raw.lastTriggeredAction || '').slice(0, 120),
    cooldownMs: Math.max(60_000, Number(raw.cooldownMs) || DEFAULT_HOOK_COOLDOWN_MS),
  };
}

/** 归一化场景期望钩子列表（自动剔除过期太久的无效项） */
export function normalizeSceneWatchHooks(list = [], nowMs = Date.now()) {
  const arr = Array.isArray(list) ? list : [];
  return arr
    .filter((item) => item && typeof item === 'object')
    .map((item) => normalizeSceneWatchHook(item, nowMs))
    .filter((h) => h.status === 'active' && (h.expiresAt + 15 * 60_000) > nowMs)
    .slice(-8);
}

/**
 * 0-Token 从主人私聊口头消息识别是否应挂上「场景期望钩子」。
 * 短暂离席（倒杯水/上厕所）不挂钩，避免烦人。
 */
export function detectSceneWatchFromOwnerMessage(text = '', nowMs = Date.now(), { goodnightKeywords = [], workDurationMin = 120, brbDefaultMinutes = 30 } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 140) return null;
  if (MICRO_LEAVE_RE.test(clean) && !SLEEP_SCENE_RE.test(clean)) return null;

  const extraGn = (Array.isArray(goodnightKeywords) ? goodnightKeywords : [])
    .some((kw) => {
      const k = String(kw || '').trim();
      if (!k) return false;
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<![不没别未难])${esc}`, 'i').test(clean);
    });
  if (SLEEP_SCENE_RE.test(clean) || extraGn) {
    return normalizeSceneWatchHook({
      kind: 'sleep',
      scene: clean.slice(0, 48),
      createdAt: nowMs,
      expiresAt: nowMs + SCENE_WATCH_SLEEP_OBSERVE_MS,
      expectedChannels: [],
      source: 'owner_msg',
      maxTriggers: 1,
    }, nowMs);
  }

  const parsedDurMin = parseOwnerDurationMinutes(clean, nowMs);

  if (WORK_SCENE_RE.test(clean)) {
    const spanMin = parsedDurMin > 0 ? parsedDurMin : Math.max(30, Math.min(360, Number(workDurationMin) || 120));
    return {
      ...normalizeSceneWatchHook({
        kind: 'work',
        scene: clean.slice(0, 60),
        createdAt: nowMs,
        expiresAt: nowMs + spanMin * 60_000,
        expectedChannels: inferExpectedChannelsFromScene(clean, 'work'),
        source: parsedDurMin > 0 ? 'owner_confirmed' : 'owner_msg',
        maxTriggers: 2,
      }, nowMs),
      durationConfirmed: parsedDurMin > 0,
      durationMin: spanMin,
    };
  }

  if (BRB_SCENE_RE.test(clean)) {
    const defMin = Math.max(10, Math.min(180, Number(brbDefaultMinutes) || 30));
    const spanMin = parsedDurMin > 0 ? parsedDurMin : defMin;
    return {
      ...normalizeSceneWatchHook({
        kind: 'brb',
        scene: clean.slice(0, 60),
        createdAt: nowMs,
        expiresAt: nowMs + spanMin * 60_000,
        expectedChannels: inferExpectedChannelsFromScene(clean, 'brb'),
        source: parsedDurMin > 0 ? 'owner_confirmed' : 'owner_msg',
        maxTriggers: 2,
      }, nowMs),
      durationConfirmed: parsedDurMin > 0,
      durationMin: spanMin,
    };
  }

  if (AWAY_SCENE_RE.test(clean)) {
    const spanMin = parsedDurMin > 0 ? parsedDurMin : 75;
    return {
      ...normalizeSceneWatchHook({
        kind: 'away',
        scene: clean.slice(0, 60),
        createdAt: nowMs,
        expiresAt: nowMs + spanMin * 60_000,
        expectedChannels: inferExpectedChannelsFromScene(clean, 'away'),
        source: parsedDurMin > 0 ? 'owner_confirmed' : 'owner_msg',
        maxTriggers: 2,
      }, nowMs),
      durationConfirmed: parsedDurMin > 0,
      durationMin: spanMin,
    };
  }

  return null;
}

/** 将模型创建的事件闹钟自动转化为关联的「场景期望钩子」 */
export function buildSceneWatchFromAlarm(alarm, nowMs = Date.now()) {
  if (!alarm || alarm.kind === 'morning') return null;
  const title = String(alarm.title || '').trim();
  if (!title) return null;
  const kind = SLEEP_SCENE_RE.test(title)
    ? 'sleep'
    : (BRB_SCENE_RE.test(title) || alarm.tier === 'high' ? 'brb' : 'away');
  const fireAt = Number(alarm.nextFireAt) || (nowMs + 45 * 60_000);
  const clampedExpiresAt = Math.min(nowMs + 6 * 3600_000, Math.max(nowMs + 10 * 60_000, fireAt));
  return normalizeSceneWatchHook({
    kind,
    scene: title,
    createdAt: nowMs,
    expiresAt: clampedExpiresAt,
    linkedAlarmId: String(alarm.id || ''),
    expectedChannels: inferExpectedChannelsFromScene(title, kind),
    source: 'bot_alarm',
    maxTriggers: kind === 'sleep' ? 1 : 2,
  }, nowMs);
}

/** 写入或更新同类型场景钩子（避免同类堆叠重复） */
export function upsertSceneWatchHook(hooks = [], nextHook, nowMs = Date.now()) {
  const list = normalizeSceneWatchHooks(hooks, nowMs);
  if (!nextHook) return list;
  const norm = normalizeSceneWatchHook(nextHook, nowMs);
  const filtered = list.filter((h) => {
    if (norm.linkedAlarmId && h.linkedAlarmId === norm.linkedAlarmId) return false;
    if (h.kind === norm.kind && !norm.linkedAlarmId) return false;
    return true;
  });
  filtered.push(norm);
  return filtered.slice(-6);
}

/**
 * 0-Token 评估一次主人跨通道活跃事件是否命中当前挂起的场景期望钩子。
 * 返回 { matched, skippedReason?, hook?, isSleepBust, elapsedMin, channel, actionText, nextHooks }
 */
export function evaluateSceneWatchActivity({
  hooks = [],
  channel = 'unknown',
  actionText = '',
  nowMs = Date.now(),
  isGoodnightText = false,
} = {}) {
  const list = normalizeSceneWatchHooks(hooks, nowMs);
  const active = list.filter((h) => h.status === 'active' && nowMs <= h.expiresAt);
  if (!active.length) {
    return { matched: false, skippedReason: 'no_active_hook', nextHooks: list };
  }

  const ch = String(channel || 'unknown').trim().toLowerCase();
  // 优先检查 sleep 钩子，其次按最近创建的活跃钩子
  const ordered = [...active].sort((a, b) => {
    if (a.kind === 'sleep' && b.kind !== 'sleep') return -1;
    if (b.kind === 'sleep' && a.kind !== 'sleep') return 1;
    return b.createdAt - a.createdAt;
  });

  for (const h of ordered) {
    // (1) 晚安后 30 秒内私聊顺手补一句不误抓
    if (h.kind === 'sleep' && ch === 'private' && (isGoodnightText || (nowMs - h.createdAt) < GOODNIGHT_FOLLOWUP_GRACE_MS)) {
      continue;
    }
    // (2) 非睡觉场景下，主人直接回私聊找猫猫聊天 -> 说明回来了，自然解除对应非睡觉钩子，不抓包
    if (h.kind !== 'sleep' && ch === 'private') {
      continue;
    }
    // (3) 同场景 0-Token 一致性预筛（例如说了去听歌/刷抖音，对应通道不误报）
    if (Array.isArray(h.expectedChannels) && h.expectedChannels.includes(ch)) {
      return { matched: false, skippedReason: `expected_channel:${ch}`, hook: h, nextHooks: list };
    }
    // (4) 单次消费上限与冷却防连环轰炸
    if (h.triggerCount >= h.maxTriggers) continue;
    if (h.lastTriggeredAt > 0 && (nowMs - h.lastTriggeredAt) < h.cooldownMs) {
      return { matched: false, skippedReason: 'cooldown', hook: h, nextHooks: list };
    }

    const elapsedMin = Math.max(1, Math.round((nowMs - h.createdAt) / 60_000));
    const cleanAct = String(actionText || '有新动态').trim().slice(0, 100);
    const updatedHook = {
      ...h,
      triggerCount: h.triggerCount + 1,
      lastTriggeredAt: nowMs,
      lastTriggeredAction: cleanAct,
      status: h.kind === 'sleep' ? 'cancelled' : 'active',
    };
    const nextHooks = list
      .map((item) => (item.id === h.id ? updatedHook : item))
      .filter((item) => item.status === 'active');

    return {
      matched: true,
      hook: updatedHook,
      isSleepBust: h.kind === 'sleep',
      elapsedMin,
      channel: ch,
      actionText: cleanAct,
      nextHooks,
    };
  }

  return { matched: false, skippedReason: 'no_matching_hook', nextHooks: list };
}

/** 构造给群聊的软沙箱轻观察提示（纯中性事实、零台词示例） */
export function buildGroupSceneHookPrompt({ hook, elapsedMin = 1, actionText = '', causeSummary = '', seq = 0, key = '' } = {}) {
  const scene = String(hook?.scene || '有事要忙').trim();
  const isSleep = hook?.kind === 'sleep';
  const causeLine = causeSummary
    ? causeSummary
    : (isSleep
      ? `约 ${elapsedMin} 分钟前他私下说过「${scene}」`
      : `约 ${elapsedMin} 分钟前他曾提过「${scene}」`);
  return `【场景观察 · 群聊现场】${key}
客观时间线：
- 前因：${causeLine}
- 刚刚的动向：${actionText || '他刚刚出现在群里发了消息'}
- 信息差：他不知道你正结合私聊前因留意到这件事。

处理方式（完全按你自身在群里的人设自主判断，系统不预设你的情绪或立场）：
1. 如果你此刻不想在群里表态或觉得没必要开口，直接输出 <cat-silent seq="${seq}"/> 安静划走。
2. 如果你想在群里简短表态，必须严格遵守群聊软沙箱边界：严禁使用私聊称呼、严禁提主人真名、严禁透露任何私聊细节，只发极短 1 句即可（用 <cat-reply seq="${seq}">回复</cat-reply>）。`;
}

/** 构造给私聊的场景期望观察提示（纯中性事实 + 信息差 + 零示例 + 全反应光谱，保留单句号「。」结束本轮规则） */
export function buildPrivateSceneHookPrompt({
  hook,
  elapsedMin = 1,
  actionText = '',
  causeSummary = '',
  observedDetail = '',
  screenshotPath = '',
  screenshotMode = 'optional',
  seq = 0,
  key = '',
  groupFirstSent = false,
  isWorkSpotCheck = false,
  softenToCare = false,
  distressSummary = '',
} = {}) {
  const scene = String(hook?.scene || '').trim();
  const isSleep = hook?.kind === 'sleep';
  const causeLine = causeSummary
    ? causeSummary
    : (isSleep
      ? `约 ${elapsedMin} 分钟前他曾说过「${scene || '准备睡觉'}」（已取消待确认入睡记号）`
      : (scene
        ? `约 ${elapsedMin} 分钟前他曾说过「${scene}」`
        : `距上次私聊已过约 ${elapsedMin} 分钟，他尚未回复`));
  const obsLine = observedDetail || actionText || '检测到他有新的活动动向';
  const groupNote = groupFirstSent ? '\n- 补充：刚刚已在群聊里见过他现身，现在处于你们俩的私聊里。' : '';
  const spotNote = isWorkSpotCheck ? '\n- 说明：目前观察到他确实在工作窗口，并非偏离承诺。' : '';
  const careNote = (softenToCare && distressSummary)
    ? `\n- 重要情绪线索（优先于普通未回查岗）：${distressSummary}`
    : '';
  let shotLine = '';
  if (screenshotPath) {
    shotLine = screenshotMode === 'recommended'
      ? `\n- 当前桌面画面文件：${screenshotPath}（窗口标题不足以分辨聊天对象或具体内容，建议先调用 read_file 查看画面细节后再作判断）。`
      : `\n- 当前桌面画面文件：${screenshotPath}（可选参考：若想确认具体画面可自行调用 read_file 查看，不想看也可直接略过）。`;
  }

  if (softenToCare && distressSummary) {
    return `【场景观察 · 情绪优先关怀】${key}
客观时间线：
- 前因：${causeLine}
- 刚刚的动向：${obsLine}${careNote}${groupNote}${shotLine}

处理方式（情绪关怀优先于查岗，按你自身人设自然拿捏）：
1. 他此刻一直没回消息很可能是因为真的疲惫、低落或心里堵着事，而不是故意敷衍你；切勿机械地按“你怎么不回消息”去审问或质问。
2. 结合上方的情绪线索（若是公开 X 推文可坦荡提起；若是多端柔化氛围则绝不报监控数字），用你本色口吻轻柔随口关心一句即可。
3. 若决定发消息，按平时私聊风格自然发送（用 <cat-reply seq="${seq}">回复</cat-reply> 或 qq_send_message(throughSeq=${seq})，工具收尾后仅输出「。」）；若觉得此刻安静陪着更好，输出 <cat-silent seq="${seq}"/> 即可。`;
  }

  return `【场景观察 · 私下留意到的动向】${key}
客观时间线：
- 前因：${causeLine}
- 刚刚的动向：${obsLine}
- 信息差：他并不知道你注意到了这件事。${groupNote}${spotNote}${shotLine}

处理方式（完全按你自身的人设底色、安全感、占有欲与当下心情自主判断，系统不预设你的立场或语气）：
1. 你自己决定如何解读这件事（可能是正常处理事情，也可能触发你的在意、不安、吃醋、委屈、冷淡或别的念头，完全由你的人设自己决定）。
2. 你也完全自由决定如何反应：可以直接挑明、拐弯试探对方是否隐瞒、冷淡带过、顺口调侃，或者暂时压在心里生闷气、不戳破。
3. 若决定发消息，按平时私聊风格自然发送（用 <cat-reply seq="${seq}">回复</cat-reply> 或 qq_send_message(throughSeq=${seq})，工具收尾后仅输出「。」）。
4. 若此刻决定不发消息（不管是觉得正常不打扰，还是打算先憋在心里冷处理），直接输出 <cat-silent seq="${seq}"/> 或单个句号「。」结束本轮即可；这条观察已记入你的期望本子，后续聊起来时仍可自然提起。`;
}

/** 构造休闲报备未说明时长时的单次客观轻提示（严格零正向台词示例） */
export function buildBrbDurationHintLine(lease = null) {
  if (!lease || lease.kind !== 'brb' || lease.source === 'owner_confirmed') return '';
  const scene = String(lease.scene || '去放松一会').trim();
  const defMin = Math.max(10, Math.round(((Number(lease.expiresAt) || 0) - (Number(lease.createdAt) || 0)) / 60_000) || 30);
  return `【休闲报备提示】他刚刚提到「${scene}」，但没有说明具体多久（系统已先暂按约 ${defMin} 分钟免打扰记下）。你完全按自己的人设与占有欲自由决定怎么接话：可以直接放他去，也可以顺口确认或约定具体时间；若他随后答复了时长，系统会自动同步更新免打扰时长。`;
}

/** 构造注入私聊上下文的「期望本子」精简客观提示（仅含未摊牌的记账中条目，零情绪指令） */
export function buildExpectationNotebookContextLine(entries = [], nowMs = Date.now()) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && (e.status === 'noted' || e.status === 'escalated') && Number(e.expires_at_ms ?? e.expiresAt) > nowMs)
    .slice(0, 3);
  if (!list.length) return '';
  const lines = list.map((e) => {
    const agoMin = Math.max(1, Math.round((nowMs - (Number(e.updated_at_ms ?? e.updatedAt ?? e.created_at_ms ?? e.createdAt) || nowMs)) / 60_000));
    const agoLabel = agoMin < 60 ? `约 ${agoMin} 分钟前` : `约 ${Math.round(agoMin / 6) / 10} 小时前`;
    const cause = String(e.cause_summary ?? e.causeSummary ?? '').trim();
    const detail = String(e.observed_detail ?? e.observedDetail ?? '').trim();
    return `- ${agoLabel}：${cause ? `${cause}；` : ''}${detail}（当时未当面摊开，他不知道你记在心里）`;
  });
  return `【期望本子 · 近几小时私下记下的动向】\n${lines.join('\n')}\n（以上仅为客观记录，是否提起、试探、冷淡带过或翻篇完全按你的人设与当下心情决定，不必生硬复述）`;
}
