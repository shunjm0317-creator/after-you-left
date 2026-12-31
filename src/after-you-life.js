/**
 * 「离开之后的你」全新生活日程与 6 标签文字衣柜引擎 (src/after-you-life.js)
 *
 * 设计铁律：
 * 1. 纯事件驱动生活日程：不编造任何假日程，空白时段一律默认为「在家」。
 * 2. 文字衣柜严格限定 6 个标签（休闲 / 制服 / 睡衣 / 情趣 / 礼服 / 性感），非法标签硬拒绝。
 * 3. 实时「此刻穿着」双轨机制：日程绑定 + 手动/对话锁定；无对应衣物时留白，严禁编造“宽松居家服”。
 * 4. 严格仅对主人私聊注入（群聊零注入）；自驱中心 v3 仅感知真实进行中或 120 分钟内的即将开始事件。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getBeijingParts } from './circadian-phase.js';

export { getBeijingParts };

export const WARDROBE_TAGS = Object.freeze(['休闲', '制服', '睡衣', '情趣', '礼服', '性感']);
const WARDROBE_TAG_SET = new Set(WARDROBE_TAGS);

const MAX_WARDROBE_ITEMS = 200;
const MAX_EVENTS_PER_DAY = 30;
const PRUNE_DAYS = 30;

function cleanText(raw, maxLen = 140) {
  return String(raw ?? '')
    .replace(/[\0\r\n\u0001-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function defaultAtomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function normalizeDateStr(raw, fallbackNowMs = Date.now()) {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const lower = s.toLowerCase();
  if (lower === 'tomorrow') return getBeijingParts(fallbackNowMs, 1).dateStr;
  if (lower === 'yesterday') return getBeijingParts(fallbackNowMs, -1).dateStr;
  return getBeijingParts(fallbackNowMs, 0).dateStr;
}

function normalizeTimeStr(raw, fallback = '') {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function toMinutes(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minutesToTime(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

function beijingDateTimeToMs(dateStr, hhmm) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  const t = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m || !t) return 0;
  return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${t[1]}:${t[2]}:00+08:00`) || 0;
}

function assertValidTag(rawTag) {
  const tag = cleanText(rawTag, 16);
  if (!WARDROBE_TAG_SET.has(tag)) {
    throw new Error(`衣柜标签非法「${tag || '空'}」，仅允许：${WARDROBE_TAGS.join(' / ')}`);
  }
  return tag;
}

function makeDefaultData() {
  return {
    version: 1,
    enabled: true,
    days: {},
    wardrobe: [],
    currentWear: {
      itemId: '',
      locked: false,
      lockedBy: '',
      reason: '',
      updatedAt: 0,
    },
  };
}

function normalizeStoreData(raw) {
  const base = makeDefaultData();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.enabled = raw.enabled !== false;

  const wardrobeIds = new Set();
  if (Array.isArray(raw.wardrobe)) {
    for (const w of raw.wardrobe) {
      if (!w || typeof w !== 'object') continue;
      const tag = cleanText(w.tag, 16);
      const name = cleanText(w.name, 40);
      if (!WARDROBE_TAG_SET.has(tag) || !name) continue;
      const id = cleanText(w.id, 64) || `wd_${crypto.randomBytes(6).toString('hex')}`;
      if (wardrobeIds.has(id)) continue;
      wardrobeIds.add(id);
      base.wardrobe.push({
        id,
        tag,
        name,
        description: cleanText(w.description, 240),
        naiTags: cleanText(w.naiTags, 300),
        createdAt: Number(w.createdAt) || Date.now(),
        updatedAt: Number(w.updatedAt) || Date.now(),
      });
    }
  }

  if (raw.days && typeof raw.days === 'object' && !Array.isArray(raw.days)) {
    for (const [dateKey, list] of Object.entries(raw.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(list)) continue;
      const cleanList = [];
      for (const ev of list.slice(0, MAX_EVENTS_PER_DAY)) {
        if (!ev || typeof ev !== 'object') continue;
        const start = normalizeTimeStr(ev.start, '');
        const end = normalizeTimeStr(ev.end, '');
        const activity = cleanText(ev.activity, 140);
        if (!start || !end || !activity) continue;
        const stMin = toMinutes(start);
        const edMin = toMinutes(end);
        if (edMin <= stMin && end !== '23:59') continue;
        const outfitId = ev.outfitId && wardrobeIds.has(String(ev.outfitId)) ? String(ev.outfitId) : '';
        cleanList.push({
          id: cleanText(ev.id, 64) || `ev_${crypto.randomBytes(6).toString('hex')}`,
          date: dateKey,
          start,
          end,
          activity,
          location: cleanText(ev.location, 60),
          isOuting: Boolean(ev.isOuting),
          outfitId,
          note: cleanText(ev.note, 120),
          source: ev.source === 'bot' ? 'bot' : 'owner',
          updatedAt: Number(ev.updatedAt) || Date.now(),
        });
      }
      cleanList.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
      if (cleanList.length > 0) base.days[dateKey] = cleanList;
    }
  }

  if (raw.currentWear && typeof raw.currentWear === 'object') {
    const cw = raw.currentWear;
    const itemId = cw.itemId && wardrobeIds.has(String(cw.itemId)) ? String(cw.itemId) : '';
    base.currentWear = {
      itemId,
      locked: Boolean(cw.locked),
      lockedBy: cw.lockedBy === 'bot' ? 'bot' : (cw.lockedBy === 'owner' ? 'owner' : ''),
      reason: cleanText(cw.reason, 120),
      updatedAt: Number(cw.updatedAt) || 0,
    };
  }
  return base;
}

/**
 * 创建「离开之后的你」生活日程与 6 标签文字衣柜管理器。
 */
export function createAfterYouLife({
  rootDir,
  atomicWriteJson = defaultAtomicWriteJson,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  if (!rootDir) throw new Error('createAfterYouLife 缺少 rootDir 参数');

  const storeFile = path.resolve(rootDir, 'state', 'after-you-life.json');
  let cache = { sig: '', data: null };

  function fileSig(fp) {
    try {
      const st = fs.statSync(fp);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '';
    }
  }

  function loadData() {
    const sig = fileSig(storeFile);
    if (!sig) {
      if (cache.sig === 'missing' && cache.data) return cache.data;
      const fresh = makeDefaultData();
      cache = { sig: 'missing', data: fresh };
      return fresh;
    }
    if (cache.sig === sig && cache.data) return cache.data;
    try {
      const parsed = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
      const data = normalizeStoreData(parsed);
      cache = { sig, data };
      return data;
    } catch {
      const fresh = makeDefaultData();
      cache = { sig, data: fresh };
      return fresh;
    }
  }

  function pruneOldDays(data, nowMs) {
    const cutoffDate = getBeijingParts(nowMs, -PRUNE_DAYS).dateStr;
    for (const dateKey of Object.keys(data.days)) {
      if (dateKey < cutoffDate) delete data.days[dateKey];
    }
  }

  function saveData(data, nowMs = now()) {
    pruneOldDays(data, nowMs);
    atomicWriteJson(storeFile, data);
    cache = { sig: fileSig(storeFile), data };
    return data;
  }

  function findWardrobeItem(data, { itemId = '', outfitName = '' } = {}) {
    const id = cleanText(itemId, 64);
    if (id) {
      const exact = data.wardrobe.find((w) => w.id === id);
      if (exact) return exact;
    }
    const name = cleanText(outfitName, 60);
    if (name) {
      const lower = name.toLowerCase();
      const byExactName = data.wardrobe.find((w) => w.name.toLowerCase() === lower);
      if (byExactName) return byExactName;
      const byPartial = data.wardrobe.find((w) => w.name.toLowerCase().includes(lower) || lower.includes(w.name.toLowerCase()));
      if (byPartial) return byPartial;
    }
    return null;
  }

  function formatWardrobeMissingError(data, query) {
    const existing = data.wardrobe.length > 0
      ? `当前衣柜共有：${data.wardrobe.map((w) => `[${w.tag}]${w.name}`).join('、')}`
      : '当前衣柜为空，请先在控制台「离开之后的你 → 生活」录入衣服';
    return `衣柜中未找到「${query || '指定衣物'}」；严禁穿衣柜外未录入的衣服。${existing}`;
  }

  function setEnabled(enabled) {
    const data = loadData();
    data.enabled = Boolean(enabled);
    saveData(data);
    return { enabled: data.enabled };
  }

  function addWardrobeItem({ tag, name, description = '', naiTags = '' } = {}) {
    const validTag = assertValidTag(tag);
    const cleanName = cleanText(name, 40);
    if (!cleanName) throw new Error('衣服名称不能为空');
    const data = loadData();
    if (data.wardrobe.length >= MAX_WARDROBE_ITEMS) {
      throw new Error(`衣柜最多保存 ${MAX_WARDROBE_ITEMS} 件衣物`);
    }
    const duplicate = data.wardrobe.find((w) => w.name.toLowerCase() === cleanName.toLowerCase());
    if (duplicate) {
      throw new Error(`衣柜中已存在同名衣物「${duplicate.name}」`);
    }
    const ts = now();
    const item = {
      id: `wd_${crypto.randomBytes(6).toString('hex')}`,
      tag: validTag,
      name: cleanName,
      description: cleanText(description, 240),
      naiTags: cleanText(naiTags, 300),
      createdAt: ts,
      updatedAt: ts,
    };
    data.wardrobe.push(item);
    saveData(data, ts);
    log(`[after-you-life] 新增衣柜衣物 [${item.tag}] ${item.name}`);
    return item;
  }

  function updateWardrobeItem(id, patch = {}) {
    const targetId = cleanText(id, 64);
    if (!targetId) throw new Error('缺少衣物 id');
    const data = loadData();
    const item = data.wardrobe.find((w) => w.id === targetId);
    if (!item) throw new Error('未找到对应的衣柜衣物');
    if (patch.tag !== undefined) item.tag = assertValidTag(patch.tag);
    if (patch.name !== undefined) {
      const nextName = cleanText(patch.name, 40);
      if (!nextName) throw new Error('衣服名称不能为空');
      const dup = data.wardrobe.find((w) => w.id !== item.id && w.name.toLowerCase() === nextName.toLowerCase());
      if (dup) throw new Error(`衣柜中已存在同名衣物「${dup.name}」`);
      item.name = nextName;
    }
    if (patch.description !== undefined) item.description = cleanText(patch.description, 240);
    if (patch.naiTags !== undefined) item.naiTags = cleanText(patch.naiTags, 300);
    item.updatedAt = now();
    saveData(data, item.updatedAt);
    log(`[after-you-life] 更新衣柜衣物 [${item.tag}] ${item.name}`);
    return item;
  }

  function removeWardrobeItem(id) {
    const targetId = cleanText(id, 64);
    if (!targetId) throw new Error('缺少衣物 id');
    const data = loadData();
    const idx = data.wardrobe.findIndex((w) => w.id === targetId);
    if (idx < 0) throw new Error('未找到对应的衣柜衣物');
    const [removed] = data.wardrobe.splice(idx, 1);
    if (data.currentWear.itemId === targetId) {
      data.currentWear = { itemId: '', locked: false, lockedBy: '', reason: '', updatedAt: now() };
    }
    for (const list of Object.values(data.days)) {
      for (const ev of list) {
        if (ev.outfitId === targetId) ev.outfitId = '';
      }
    }
    saveData(data);
    log(`[after-you-life] 删除衣柜衣物 [${removed.tag}] ${removed.name}`);
    return { removed };
  }

  function wearOutfit({
    itemId = '',
    outfitName = '',
    locked = true,
    lockedBy = 'owner',
    reason = '',
    clear = false,
  } = {}) {
    const ts = now();
    const data = loadData();
    if (clear) {
      data.currentWear = {
        itemId: '',
        locked: Boolean(locked),
        lockedBy: lockedBy === 'bot' ? 'bot' : 'owner',
        reason: cleanText(reason, 120) || '已清空留白',
        updatedAt: ts,
      };
      saveData(data, ts);
      log(`[after-you-life] 已清空此刻穿着（留白，locked=${data.currentWear.locked}）`);
      return { ok: true, cleared: true, item: null, currentWear: { ...data.currentWear } };
    }
    const item = findWardrobeItem(data, { itemId, outfitName });
    if (!item) {
      throw new Error(formatWardrobeMissingError(data, outfitName || itemId));
    }
    data.currentWear = {
      itemId: item.id,
      locked: Boolean(locked),
      lockedBy: lockedBy === 'bot' ? 'bot' : 'owner',
      reason: cleanText(reason, 120),
      updatedAt: ts,
    };
    saveData(data, ts);
    log(`[after-you-life] 切换此刻穿着 -> [${item.tag}] ${item.name} (by=${data.currentWear.lockedBy}, locked=${data.currentWear.locked})`);
    return { ok: true, cleared: false, item, currentWear: { ...data.currentWear } };
  }

  function upsertEvent({
    id = '',
    date = '',
    start = '',
    end = '',
    activity = '',
    location = '',
    isOuting = false,
    outfitId = '',
    outfitName = '',
    note = '',
    source = 'owner',
  } = {}) {
    const ts = now();
    const data = loadData();
    const dateStr = normalizeDateStr(date, ts);
    const cleanAct = cleanText(activity, 140);
    if (!cleanAct) throw new Error('日程内容 activity 不能为空');

    const nowParts = getBeijingParts(ts);
    const normStart = normalizeTimeStr(start, dateStr === nowParts.dateStr ? nowParts.timeStr : '10:00');
    const stMin = toMinutes(normStart);
    if (stMin < 0) throw new Error('开始时间格式无效，请使用 HH:MM');

    let normEnd = normalizeTimeStr(end, '');
    if (!normEnd) {
      normEnd = minutesToTime(Math.min(23 * 60 + 59, stMin + 120));
    }
    const edMin = toMinutes(normEnd);
    if (edMin <= stMin && normEnd !== '23:59') {
      throw new Error(`结束时间（${normEnd}）必须晚于开始时间（${normStart}）`);
    }

    let resolvedOutfitId = '';
    if (outfitId || outfitName) {
      const matched = findWardrobeItem(data, { itemId: outfitId, outfitName });
      if (!matched) {
        throw new Error(formatWardrobeMissingError(data, outfitName || outfitId));
      }
      resolvedOutfitId = matched.id;
    }

    const list = Array.isArray(data.days[dateStr]) ? data.days[dateStr] : [];
    const targetId = cleanText(id, 64);
    let savedEvent = null;
    if (targetId) {
      const existing = list.find((ev) => ev.id === targetId);
      if (existing) {
        existing.start = normStart;
        existing.end = normEnd;
        existing.activity = cleanAct;
        existing.location = cleanText(location, 60);
        existing.isOuting = Boolean(isOuting);
        if (outfitId !== undefined || outfitName !== undefined) {
          existing.outfitId = (outfitId || outfitName) ? resolvedOutfitId : '';
        }
        existing.note = cleanText(note, 120);
        existing.source = source === 'bot' ? 'bot' : 'owner';
        existing.updatedAt = ts;
        savedEvent = existing;
      }
    }
    if (!savedEvent) {
      if (list.length >= MAX_EVENTS_PER_DAY) {
        throw new Error(`单日最多添加 ${MAX_EVENTS_PER_DAY} 条日程事件`);
      }
      savedEvent = {
        id: targetId || `ev_${crypto.randomBytes(6).toString('hex')}`,
        date: dateStr,
        start: normStart,
        end: normEnd,
        activity: cleanAct,
        location: cleanText(location, 60),
        isOuting: Boolean(isOuting),
        outfitId: resolvedOutfitId,
        note: cleanText(note, 120),
        source: source === 'bot' ? 'bot' : 'owner',
        updatedAt: ts,
      };
      list.push(savedEvent);
    }

    list.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    data.days[dateStr] = list;
    saveData(data, ts);
    log(`[after-you-life] ${savedEvent.source === 'bot' ? 'Bot' : '控制台'}保存日程 ${dateStr} ${savedEvent.start}-${savedEvent.end}: ${savedEvent.activity}`);
    return savedEvent;
  }

  function removeEvent({ date = '', id = '' } = {}) {
    const targetId = cleanText(id, 64);
    if (!targetId) throw new Error('缺少日程事件 id');
    const data = loadData();
    if (date) {
      const dateStr = normalizeDateStr(date, now());
      const list = Array.isArray(data.days[dateStr]) ? data.days[dateStr] : [];
      const idx = list.findIndex((ev) => ev.id === targetId);
      if (idx < 0) throw new Error('未找到对应的日程事件');
      const [removed] = list.splice(idx, 1);
      if (list.length === 0) delete data.days[dateStr];
      saveData(data);
      return { removed };
    }
    for (const [dk, list] of Object.entries(data.days)) {
      const idx = list.findIndex((ev) => ev.id === targetId);
      if (idx >= 0) {
        const [removed] = list.splice(idx, 1);
        if (list.length === 0) delete data.days[dk];
        saveData(data);
        return { removed };
      }
    }
    throw new Error('未找到对应的日程事件');
  }

  function getDayEvents(dateStr, nowMs = now()) {
    const data = loadData();
    const key = normalizeDateStr(dateStr, nowMs);
    const list = Array.isArray(data.days[key]) ? data.days[key] : [];
    const byId = new Map(data.wardrobe.map((w) => [w.id, w]));
    return list.map((ev) => ({
      ...ev,
      outfitItem: ev.outfitId ? (byId.get(ev.outfitId) || null) : null,
    }));
  }

  function resolveLiveState(nowMs = now()) {
    const data = loadData();
    const todayInfo = getBeijingParts(nowMs, 0);
    const tomorrowInfo = getBeijingParts(nowMs, 1);
    const nowMin = todayInfo.hour * 60 + todayInfo.minute;
    const byId = new Map(data.wardrobe.map((w) => [w.id, w]));

    const todayEventsRaw = Array.isArray(data.days[todayInfo.dateStr]) ? data.days[todayInfo.dateStr] : [];
    const tomorrowEventsRaw = Array.isArray(data.days[tomorrowInfo.dateStr]) ? data.days[tomorrowInfo.dateStr] : [];
    const enrich = (ev) => ({ ...ev, outfitItem: ev.outfitId ? (byId.get(ev.outfitId) || null) : null });
    const todayEvents = todayEventsRaw.map(enrich);
    const tomorrowEvents = tomorrowEventsRaw.map(enrich);

    let activeEvent = null;
    for (const ev of todayEvents) {
      const stMin = toMinutes(ev.start);
      const edRaw = toMinutes(ev.end);
      const effEnd = ev.end === '23:59' ? 24 * 60 : edRaw;
      if (nowMin >= stMin && nowMin < effEnd) {
        activeEvent = ev;
      }
    }
    const upcomingEvents = todayEvents.filter((ev) => toMinutes(ev.start) > nowMin);
    const locationMode = activeEvent ? (activeEvent.isOuting ? 'outing' : 'home') : 'home';

    const cw = data.currentWear || {};
    const cwItem = cw.itemId ? (byId.get(cw.itemId) || null) : null;
    const firstSleepwear = data.wardrobe.find((w) => w.tag === '睡衣') || null;
    const activeEventStartMs = activeEvent ? beijingDateTimeToMs(todayInfo.dateStr, activeEvent.start) : 0;
    const cwUpdatedAt = Number(cw.updatedAt) || 0;
    const botLockStale = Boolean(
      cw.locked
      && cw.lockedBy === 'bot'
      && cwUpdatedAt > 0
      && locationMode === 'home'
      && getBeijingParts(cwUpdatedAt, 0).dateStr !== todayInfo.dateStr
      && (nowMs - cwUpdatedAt) >= 6 * 3600_000,
    );
    const effectiveLocked = Boolean(cw.locked && !botLockStale);

    let effectiveWear = null;
    let wearSource = 'empty';
    let wearLocked = false;
    let wearLockedBy = '';
    let wearReason = '';

    if (activeEvent?.outfitItem && (!effectiveLocked || activeEventStartMs > cwUpdatedAt)) {
      effectiveWear = activeEvent.outfitItem;
      wearSource = 'schedule';
      wearReason = `${activeEvent.start}-${activeEvent.end} ${activeEvent.activity}`;
    } else if (effectiveLocked && !cw.itemId) {
      // 主人或 Bot 显式清空留白并锁定
      effectiveWear = null;
      wearSource = 'cleared';
      wearLocked = true;
      wearLockedBy = cw.lockedBy || '';
      wearReason = cw.reason || '';
    } else if (cwItem) {
      if (effectiveLocked) {
        effectiveWear = cwItem;
        wearSource = 'locked';
        wearLocked = true;
        wearLockedBy = cw.lockedBy || '';
        wearReason = cw.reason || '';
      } else if (locationMode === 'home' && cwItem.tag !== '睡衣') {
        effectiveWear = firstSleepwear;
        wearSource = firstSleepwear ? 'home_auto' : 'empty';
      } else {
        effectiveWear = cwItem;
        wearSource = 'current';
      }
    } else if (locationMode === 'home' && firstSleepwear) {
      effectiveWear = firstSleepwear;
      wearSource = 'home_auto';
    }

    return {
      enabled: data.enabled,
      date: todayInfo.dateStr,
      weekday: todayInfo.weekdayLabel,
      timeStr: todayInfo.timeStr,
      tomorrowDate: tomorrowInfo.dateStr,
      tomorrowWeekday: tomorrowInfo.weekdayLabel,
      locationMode,
      activeEvent,
      upcomingEvents,
      todayEvents,
      tomorrowEvents,
      effectiveWear,
      wearSource,
      wearLocked,
      wearLockedBy,
      wearReason,
      currentWear: { ...cw },
      wardrobe: data.wardrobe,
      wardrobeTags: WARDROBE_TAGS,
    };
  }

  function buildOwnerPrivatePromptInjection(nowMs = now(), { includeNaiTags = true } = {}) {
    const live = resolveLiveState(nowMs);
    if (!live.enabled) return '';

    const lines = [
      `【此刻生活与文字衣柜（仅主人私聊）】${live.date} ${live.weekday} ${live.timeStr}`,
    ];

    if (live.activeEvent) {
      const ev = live.activeEvent;
      const modeTag = ev.isOuting ? '出门' : '在家';
      const locBit = ev.location ? ` @${ev.location}` : '';
      const noteBit = ev.note ? `（${ev.note}）` : '';
      lines.push(`- 此刻状态：[${modeTag}] ${ev.start}-${ev.end} ${ev.activity}${locBit}${noteBit}`);
    } else {
      lines.push('- 此刻状态：[在家] 当前没有外出安排（其余未排期时段默认在家）');
    }

    if (live.upcomingEvents.length > 0) {
      const items = live.upcomingEvents.slice(0, 4).map((ev) => {
        const modeTag = ev.isOuting ? '出门' : '在家';
        const locBit = ev.location ? `@${ev.location}` : '';
        return `${ev.start}-${ev.end} [${modeTag}] ${ev.activity}${locBit}`;
      });
      lines.push(`- 今日后续安排：${items.join('；')}`);
    }

    const hourNow = getBeijingParts(nowMs, 0).hour;
    if (hourNow >= 19 && live.tomorrowEvents.length > 0) {
      const items = live.tomorrowEvents.slice(0, 3).map((ev) => {
        const modeTag = ev.isOuting ? '出门' : '在家';
        return `${ev.start}-${ev.end} [${modeTag}] ${ev.activity}`;
      });
      lines.push(`- 明日安排(${live.tomorrowDate})：${items.join('；')}`);
    }

    if (live.effectiveWear) {
      const w = live.effectiveWear;
      const lockTag = live.wearLocked ? '（已锁定）' : '';
      const descBit = w.description ? `｜细节：${w.description}` : '';
      const naiBit = includeNaiTags
        ? (w.naiTags ? `｜NAI标签：${w.naiTags}` : '｜NAI标签：留空，出图时按中文描述直译英文')
        : '';
      lines.push(`- 此刻穿着：[${w.tag}] ${w.name}${lockTag}${descBit}${naiBit}`);
    } else {
      lines.push('- 此刻穿着：未指定（对应标签衣柜为空或已留白，请勿提及穿着，严禁编造“宽松居家服”或衣柜外衣物）');
    }

    const grouped = [];
    for (const tag of WARDROBE_TAGS) {
      const names = live.wardrobe.filter((w) => w.tag === tag).map((w) => w.name);
      if (names.length > 0) grouped.push(`${tag}[${names.join('/')}]`);
    }
    lines.push(grouped.length > 0 ? `- 文字衣柜：${grouped.join(' ')}` : '- 文字衣柜：暂为空（等待主人在控制台录入）');

    lines.push('- 穿衣与联动规则：在家仅穿「睡衣」；出门切换「休闲」或「制服」；正式外出/约会穿「礼服」；「性感」「情趣」仅在主人要求、私聊挑逗或亲密氛围下换上；严禁编造衣柜外的衣服（禁用“宽松居家服”），对应标签为空就留白。要照片时默认直接画「此刻穿着」这件（NAI 优先用其英文 Tag）。聊到新行程/变动/取消时调 `qq_schedule_adjust` 实时增删改；换装时调 `qq_wardrobe_wear` 持久化更新此刻穿着。');
    return lines.join('\n');
  }

  function buildAutonomyScheduleContext(nowMs = now()) {
    const live = resolveLiveState(nowMs);
    if (!live.enabled) return null;
    if (live.activeEvent) {
      const ev = live.activeEvent;
      return {
        kind: 'active',
        start: ev.start,
        end: ev.end,
        activity: ev.activity,
        location: ev.location,
        isOuting: ev.isOuting,
        summary: `此刻正在进行真实安排：${ev.start}-${ev.end} ${ev.activity}${ev.location ? `（地点：${ev.location}）` : ''}`,
      };
    }
    const nowMin = getBeijingParts(nowMs, 0).hour * 60 + getBeijingParts(nowMs, 0).minute;
    const soon = live.upcomingEvents.find((ev) => {
      const diff = toMinutes(ev.start) - nowMin;
      return diff >= 0 && diff <= 120;
    });
    if (soon) {
      return {
        kind: 'upcoming',
        start: soon.start,
        end: soon.end,
        activity: soon.activity,
        location: soon.location,
        isOuting: soon.isOuting,
        summary: `接下来有真实安排：${soon.start}-${soon.end} ${soon.activity}${soon.location ? `（地点：${soon.location}）` : ''}`,
      };
    }
    return null;
  }

  function getSnapshot(nowMs = now()) {
    const live = resolveLiveState(nowMs);
    const countsByTag = {};
    for (const tag of WARDROBE_TAGS) {
      countsByTag[tag] = live.wardrobe.filter((w) => w.tag === tag).length;
    }
    return {
      ...live,
      countsByTag,
      promptPreview: buildOwnerPrivatePromptInjection(nowMs),
    };
  }

  return {
    storeFile,
    WARDROBE_TAGS,
    getEnabled: () => loadData().enabled,
    setEnabled,
    getSnapshot,
    resolveLiveState,
    getDayEvents,
    upsertEvent,
    removeEvent,
    addWardrobeItem,
    updateWardrobeItem,
    removeWardrobeItem,
    wearOutfit,
    buildOwnerPrivatePromptInjection,
    buildAutonomyScheduleContext,
  };
}
