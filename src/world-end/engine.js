/**
 * 「世界的尽头 (world-end)」核心蒸馏引擎与隐私隔离存储 (src/world-end/engine.js)
 *
 * 设计铁律：
 * 1. 物理断电门禁：默认 `enabled: false`；关闭时 0 Token、停止一切采集/蒸馏/定时任务/Prompt 注入，手动蒸馏必须拒绝对齐返回 `{ ok: false }`。
 * 2. 隐私绝对隔离：主人蒸馏档案 (`ownerProfile` + `fingerprint`) 100% 仅注入 `owner_private` 主人私聊上下文，严禁向群聊或他人泄露。
 * 3. 人格原生演绎：视角与盲区观察 (`blindspot`) 仅存客观记录，提醒分寸完全交由当前激活角色卡人格自然发挥。
 * 4. 轻量无状态流水线：0-Token 指纹与信号统计 + 轻量无状态 `semanticAux.chatJson` 归并。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeOwnerFingerprint,
  formatBeijingHHMM,
  formatBeijingHHMMSS,
} from './fingerprint.js';

export const WORLD_END_CATEGORIES = Object.freeze(['style', 'interest', 'rhythm', 'blindspot']);
export const WORLD_END_ITEM_STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
});

export const DEFAULT_WORLD_END_CONFIG = Object.freeze({
  enabled: false,
  blindspotObserve: true,
  autoDistill: false,
  distillIntervalHours: 24,
});

export const WORLD_END_FUTURE_SLOTS = Object.freeze([
  Object.freeze({ id: 'pc_slot', slug: 'pc_slot', label: '电脑进程/游戏', shortLabel: '电脑/游戏', total: 0, recent7d: 0, status: 'planned', slot: true }),
  Object.freeze({ id: 'mail_slot', slug: 'mail_slot', label: 'QQ 邮箱', shortLabel: 'QQ 邮箱', total: 0, recent7d: 0, status: 'planned', slot: true }),
  Object.freeze({ id: 'fs_slot', slug: 'fs_slot', label: '手机/只读文件', shortLabel: '手机/文件', total: 0, recent7d: 0, status: 'planned', slot: true }),
  Object.freeze({ id: 'web_slot', slug: 'web_slot', label: '联网整理', shortLabel: '联网整理', total: 0, recent7d: 0, status: 'planned', slot: true }),
]);

const MAX_PROFILE_ITEMS = 120;
const MAX_RECENT_LOGS = 12;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SENSITIVE_REDACT_RE = /(?:sk-[a-zA-Z0-9_-]{12,}|验证码[:：\s]*\d{4,8}|密码[:：\s]*\S{4,}|(?:\+?86[-\s]?)?1[3-9]\d{9}|\b\d{17}[\dXx]\b)/i;

function cleanStr(val, max = 160) {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normalizeWorldEndConfig(raw = {}, prev = DEFAULT_WORLD_END_CONFIG) {
  const base = (prev && typeof prev === 'object' && !Array.isArray(prev))
    ? { ...DEFAULT_WORLD_END_CONFIG, ...prev }
    : { ...DEFAULT_WORLD_END_CONFIG };
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const rawHours = src.distillIntervalHours !== undefined ? Number(src.distillIntervalHours) : Number(base.distillIntervalHours);
  const distillIntervalHours = Number.isFinite(rawHours)
    ? Math.min(168, Math.max(1, Math.round(rawHours)))
    : DEFAULT_WORLD_END_CONFIG.distillIntervalHours;
  return {
    enabled: src.enabled !== undefined ? src.enabled === true : base.enabled === true,
    blindspotObserve: src.blindspotObserve !== undefined ? src.blindspotObserve !== false : base.blindspotObserve !== false,
    autoDistill: src.autoDistill !== undefined ? src.autoDistill === true : base.autoDistill === true,
    distillIntervalHours,
  };
}

function normalizeCategory(raw) {
  const c = String(raw || '').trim().toLowerCase();
  return WORLD_END_CATEGORIES.includes(c) ? c : 'style';
}

function normalizeStatus(raw, fallback = WORLD_END_ITEM_STATUS.CONFIRMED) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === WORLD_END_ITEM_STATUS.PENDING || s === WORLD_END_ITEM_STATUS.CONFIRMED) return s;
  return fallback;
}

function makeDefaultFingerprint() {
  return {
    avgChars: 0,
    structuredPct: 0,
    punctuationStyle: '待采样 · 积累对话后生成',
    peakWindow: '—',
    metricsCount: 6,
  };
}

function makeDefaultSourceCounter() {
  return {
    total: 0,
    recentTs: [],
    lastAt: '—',
  };
}

function pruneRecentTs(arr, nowMs) {
  const cutoff = nowMs - SEVEN_DAYS_MS;
  return (Array.isArray(arr) ? arr : [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= cutoff && n <= nowMs + 60_000)
    .slice(-500);
}

/**
 * 创建「世界的尽头」蒸馏引擎实例。
 */
export function createWorldEndManager({
  stateDir = '',
  getConfig = () => DEFAULT_WORLD_END_CONFIG,
  getOwnerMessages = () => [],
  getGroupMessages = () => [],
  getCircadianStatus = () => null,
  getExtraOwnerSignals = () => [],
  chatJsonFn = null,
  getActiveRoleName = () => '',
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const storePath = stateDir ? path.join(stateDir, 'world-end.json') : '';
  let ownerProfile = [];
  let fingerprint = makeDefaultFingerprint();
  let sourceCounters = {
    owner_priv: makeDefaultSourceCounter(),
    group_in: makeDefaultSourceCounter(),
  };
  let recentLogs = [];
  let lastDistillTime = '—';
  let lastDistillAtMs = 0;
  let telemetryTicks = 0;
  let saveTimer = null;
  let autoDistillTimer = null;
  let distillBusy = false;

  function load() {
    if (!storePath) return;
    try {
      if (!fs.existsSync(storePath)) return;
      const rawText = fs.readFileSync(storePath, 'utf8');
      const cleaned = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
      if (!cleaned.trim()) return;
      const parsed = JSON.parse(cleaned);
      if (!parsed || typeof parsed !== 'object') return;
      if (Array.isArray(parsed.ownerProfile)) {
        ownerProfile = parsed.ownerProfile
          .filter((it) => it && typeof it === 'object' && cleanStr(it.text, 240))
          .slice(0, MAX_PROFILE_ITEMS)
          .map((it) => ({
            id: String(it.id || `we-p${crypto.randomBytes(4).toString('hex')}`),
            category: normalizeCategory(it.category),
            title: cleanStr(it.title || '蒸馏观察', 48) || '蒸馏观察',
            text: cleanStr(it.text, 240),
            status: normalizeStatus(it.status, WORLD_END_ITEM_STATUS.CONFIRMED),
            source: cleanStr(it.source || 'manual', 20) || 'manual',
            createdAt: Number(it.createdAt) || now(),
            updatedAt: Number(it.updatedAt) || now(),
          }));
      }
      if (parsed.fingerprint && typeof parsed.fingerprint === 'object') {
        fingerprint = {
          avgChars: Number.isFinite(Number(parsed.fingerprint.avgChars)) ? Number(parsed.fingerprint.avgChars) : 0,
          structuredPct: Number.isFinite(Number(parsed.fingerprint.structuredPct)) ? Math.round(Number(parsed.fingerprint.structuredPct)) : 0,
          punctuationStyle: cleanStr(parsed.fingerprint.punctuationStyle, 60) || '待采样 · 积累对话后生成',
          peakWindow: cleanStr(parsed.fingerprint.peakWindow, 32) || '—',
          metricsCount: Number.isFinite(Number(parsed.fingerprint.metricsCount)) ? Number(parsed.fingerprint.metricsCount) : 6,
        };
      }
      if (parsed.sourceCounters && typeof parsed.sourceCounters === 'object') {
        const nowMs = now();
        for (const k of ['owner_priv', 'group_in']) {
          const s = parsed.sourceCounters[k];
          if (s && typeof s === 'object') {
            sourceCounters[k] = {
              total: Math.max(0, Math.round(Number(s.total) || 0)),
              recentTs: pruneRecentTs(s.recentTs, nowMs),
              lastAt: cleanStr(s.lastAt, 20) || '—',
            };
          }
        }
      }
      if (Array.isArray(parsed.recentLogs)) {
        recentLogs = parsed.recentLogs
          .filter((l) => l && typeof l === 'object' && l.text)
          .slice(0, MAX_RECENT_LOGS)
          .map((l) => ({
            ts: cleanStr(l.ts, 16) || '--:--:--',
            tag: cleanStr(l.tag, 16) || '事件',
            text: cleanStr(l.text, 120),
            tone: ['is-p', 'is-a', ''].includes(String(l.tone || '')) ? String(l.tone || '') : '',
          }));
      }
      if (typeof parsed.lastDistillTime === 'string' && parsed.lastDistillTime.trim()) {
        lastDistillTime = cleanStr(parsed.lastDistillTime, 16);
      }
      lastDistillAtMs = Math.max(0, Number(parsed.lastDistillAtMs) || 0);
      telemetryTicks = Math.max(0, Math.round(Number(parsed.telemetryTicks) || 0));
    } catch (err) {
      try {
        const backup = `${storePath}.corrupt-${now()}`;
        if (fs.existsSync(storePath)) fs.copyFileSync(storePath, backup);
      } catch {}
      log?.(`[world-end] 读取持久化档案失败，已保护性忽略: ${err?.message ?? err}`);
    }
  }

  function saveNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!storePath) return;
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      const payload = {
        version: 1,
        updatedAt: now(),
        lastDistillTime,
        lastDistillAtMs,
        telemetryTicks,
        fingerprint,
        sourceCounters,
        ownerProfile,
        recentLogs,
      };
      const tmp = `${storePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, storePath);
    } catch (err) {
      log?.(`[world-end] 保存档案失败: ${err?.message ?? err}`);
    }
  }

  function scheduleSave() {
    if (!storePath || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow();
    }, 5000);
    saveTimer.unref?.();
  }

  function pushLog(tag, text, tone = '') {
    const cleanText = cleanStr(text, 120);
    if (!cleanText) return;
    recentLogs.unshift({
      ts: formatBeijingHHMMSS(now()),
      tag: cleanStr(tag, 16) || '蒸馏',
      text: cleanText,
      tone: ['is-p', 'is-a', ''].includes(tone) ? tone : '',
    });
    if (recentLogs.length > MAX_RECENT_LOGS) recentLogs.length = MAX_RECENT_LOGS;
  }

  load();

  function isEnabled() {
    return normalizeWorldEndConfig(getConfig()).enabled === true;
  }

  /**
   * 0-Token 被动观测入站消息（仅更新本地计数与时间戳）。
   * 总开关关闭时物理断电：0 写入、0 统计、0 内存增长。
   */
  function observeIncomingMessage({ isOwner = false, isGroup = false, text = '', ts = now() } = {}) {
    if (!isEnabled()) return { observed: false, reason: 'powered_off' };
    const cleanText = cleanStr(text, 200);
    if (!cleanText || cleanText.startsWith('/')) return { observed: false, reason: 'empty' };
    const tsMs = Number(ts) || now();
    const bucketKey = isGroup ? 'group_in' : (isOwner ? 'owner_priv' : '');
    if (!bucketKey) return { observed: false, reason: 'ignored_scope' };

    const counter = sourceCounters[bucketKey];
    counter.total += 1;
    counter.recentTs = pruneRecentTs([...counter.recentTs, tsMs], tsMs);
    counter.lastAt = formatBeijingHHMM(tsMs);
    telemetryTicks += 1;
    if (counter.total === 1 || counter.total % 10 === 0) {
      pushLog(isGroup ? '群聊' : '私聊', `累计观测 ${counter.total} 条${isGroup ? '群聊' : '主人私聊'}样本`, '');
    }
    scheduleSave();
    return { observed: true, bucket: bucketKey };
  }

  function hasDuplicateItem(category, title, text) {
    const lowTitle = cleanStr(title, 48).toLowerCase();
    const lowText = cleanStr(text, 240).toLowerCase();
    return ownerProfile.some((it) => {
      if (it.category !== category) return false;
      const t1 = it.title.toLowerCase();
      const b1 = it.text.toLowerCase();
      return (lowTitle && t1 === lowTitle) || (lowText && (b1 === lowText || b1.includes(lowText) || lowText.includes(b1)));
    });
  }

  function addProfileItem({ category = 'style', title = '手动记录', text = '', status = WORLD_END_ITEM_STATUS.CONFIRMED, source = 'manual' } = {}) {
    const cleanText = cleanStr(text, 240);
    if (!cleanText) return { ok: false, error: '观察内容不能为空' };
    if (SENSITIVE_REDACT_RE.test(cleanText)) {
      return { ok: false, error: '内容疑似包含敏感凭据/隐私号码，已拦截录入' };
    }
    const cat = normalizeCategory(category);
    const cleanTitle = cleanStr(title || '手动记录', 48) || '手动记录';
    const ts = now();
    const item = {
      id: `we-p${ts.toString(36)}${crypto.randomBytes(2).toString('hex')}`,
      category: cat,
      title: cleanTitle,
      text: cleanText,
      status: normalizeStatus(status, WORLD_END_ITEM_STATUS.CONFIRMED),
      source: cleanStr(source, 20) || 'manual',
      createdAt: ts,
      updatedAt: ts,
    };
    ownerProfile.unshift(item);
    if (ownerProfile.length > MAX_PROFILE_ITEMS) ownerProfile = ownerProfile.slice(0, MAX_PROFILE_ITEMS);
    telemetryTicks += 3;
    pushLog('主人档案', `新增「${cleanTitle}」-> owner_private`, '');
    saveNow();
    return { ok: true, item: { ...item } };
  }

  function updateProfileItem({ id = '', status, title, text } = {}) {
    const cleanId = String(id || '').trim();
    const target = ownerProfile.find((x) => x.id === cleanId);
    if (!target) return { ok: false, error: '未找到条目' };
    if (status !== undefined) {
      target.status = normalizeStatus(status, target.status);
    }
    if (typeof title === 'string' && title.trim()) {
      target.title = cleanStr(title, 48);
    }
    if (typeof text === 'string' && text.trim()) {
      const nextText = cleanStr(text, 240);
      if (SENSITIVE_REDACT_RE.test(nextText)) {
        return { ok: false, error: '内容疑似包含敏感凭据/隐私号码，已拦截保存' };
      }
      target.text = nextText;
    }
    target.updatedAt = now();
    pushLog('档案更新', `更新「${target.title}」(${target.status})`, '');
    saveNow();
    return { ok: true, item: { ...target } };
  }

  function deleteProfileItem({ id = '' } = {}) {
    const cleanId = String(id || '').trim();
    const idx = ownerProfile.findIndex((x) => x.id === cleanId);
    if (idx < 0) return { ok: false, error: '未找到条目' };
    const [removed] = ownerProfile.splice(idx, 1);
    pushLog('档案移除', `删除「${removed.title}」`, 'is-a');
    saveNow();
    return { ok: true };
  }

  /**
   * 执行一轮主人蒸馏（0-Token 指纹扫描 + 轻量无状态 semanticAux.chatJson 归并）。
   * 物理断电时严格拒绝返回 `{ ok: false }`。
   */
  async function runDistillation({ trigger = 'manual' } = {}) {
    const cfg = normalizeWorldEndConfig(getConfig());
    if (!cfg.enabled) {
      return { ok: false, error: '总开关处于物理断电状态，请先通电开启' };
    }
    if (distillBusy) {
      return { ok: false, error: '当前已有一轮蒸馏任务在运行中，请稍候' };
    }
    distillBusy = true;
    try {
      const nowMs = now();
      const ownerMsgs = (await Promise.resolve(getOwnerMessages?.() || []))
        .filter((m) => m && !m.isSelf && !m.is_self && cleanStr(m.plain ?? m.text ?? '', 200));
      const groupMsgs = (await Promise.resolve(getGroupMessages?.() || []))
        .filter((m) => m && !m.isSelf && !m.is_self && cleanStr(m.plain ?? m.text ?? '', 200));
      const circadian = await Promise.resolve(getCircadianStatus?.() || null);
      const extraSignals = (await Promise.resolve(getExtraOwnerSignals?.() || []))
        .map((s) => cleanStr(s, 140))
        .filter(Boolean)
        .slice(0, 8);

      // 1) 0-Token 语言指纹扫描
      const analyzed = analyzeOwnerFingerprint(ownerMsgs, circadian);
      fingerprint = {
        avgChars: analyzed.avgChars,
        structuredPct: analyzed.structuredPct,
        punctuationStyle: analyzed.punctuationStyle,
        peakWindow: analyzed.peakWindow,
        metricsCount: analyzed.metricsCount,
      };

      // 若之前未累积本地计数，则以真实历史样本数校准底数
      if (ownerMsgs.length > sourceCounters.owner_priv.total) {
        sourceCounters.owner_priv.total = ownerMsgs.length;
        sourceCounters.owner_priv.recentTs = pruneRecentTs(ownerMsgs.map((m) => Number(m.ts ?? m.time) || nowMs), nowMs);
        sourceCounters.owner_priv.lastAt = formatBeijingHHMM(nowMs);
      }
      if (groupMsgs.length > sourceCounters.group_in.total) {
        sourceCounters.group_in.total = groupMsgs.length;
        sourceCounters.group_in.recentTs = pruneRecentTs(groupMsgs.map((m) => Number(m.ts ?? m.time) || nowMs), nowMs);
        sourceCounters.group_in.lastAt = formatBeijingHHMM(nowMs);
      }

      // 2) 轻量无状态语义蒸馏（仅当样本 >= 3 且无状态语义通道可用时执行）
      let addedCount = 0;
      let llmUsed = false;
      const sampleCorpus = ownerMsgs.slice(-36);
      if (typeof chatJsonFn === 'function' && sampleCorpus.length >= 3) {
        const existingLines = ownerProfile.slice(0, 24).map((it) => `- [${it.category}] ${it.title}: ${it.text}`).join('\n');
        const allowedCats = cfg.blindspotObserve
          ? 'style（说话口癖/表达习惯）| interest（喜欢的动漫/歌曲/游戏/生活小事）| rhythm（作息与精力节律）| blindspot（善意的视角与思维盲区观察，仅提炼客观易忽视的点）'
          : 'style（说话口癖/表达习惯）| interest（喜欢的动漫/歌曲/游戏/生活小事）| rhythm（作息与精力节律）';
        const sysPrompt = [
          '你是「世界的尽头」主人蒸馏引擎（仅服务于主人私聊的本地私人知己档案，严禁外泄）。',
          '请从下方主人真实发言和生活信号里，提炼 1~3 条最值得长期记住的新观察（绝不重复已有条目，绝不编造未出现的事实，严禁包含密码/手机号/验证码/Token/住址等隐私）。',
          '目标不是复刻主人，而是帮伴侣更懂主人的说话节奏、小爱好、作息与偶尔容易钻牛角尖的盲区。',
          `允许的 category：${allowedCats}`,
          '严格输出 JSON：{"items":[{"category":"style|interest|rhythm|blindspot","title":"<=18字简短标题","text":"<=90字客观准确的观察"}]}',
        ].join('\n');

        const userParts = [
          `0-Token 指纹参考：平均 ${fingerprint.avgChars} 字，结构化倾向 ${fingerprint.structuredPct}%，风格「${fingerprint.punctuationStyle}」，活跃窗口 ${fingerprint.peakWindow}${analyzed.topBigrams.length ? `，高频词：${analyzed.topBigrams.join('、')}` : ''}`,
          extraSignals.length ? `补充生活信号（听歌/作息等）：\n${extraSignals.map((s) => `- ${s}`).join('\n')}` : '',
          existingLines ? `已有档案（请勿重复）：\n${existingLines}` : '',
          `主人近期真实发言：\n${sampleCorpus.map((m) => `- ${cleanStr(m.plain ?? m.text ?? '', 140)}`).join('\n')}`,
        ].filter(Boolean).join('\n\n');

        try {
          const parsed = await chatJsonFn({
            systemPrompt: sysPrompt,
            userPrompt: userParts,
            timeoutMs: 25000,
          });
          llmUsed = true;
          const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
          for (const rawItem of rawItems.slice(0, 4)) {
            if (!rawItem || typeof rawItem !== 'object') continue;
            const cat = normalizeCategory(rawItem.category);
            if (cat === 'blindspot' && !cfg.blindspotObserve) continue;
            const title = cleanStr(rawItem.title, 48);
            const text = cleanStr(rawItem.text, 240);
            if (!title || !text || text.length < 6) continue;
            if (SENSITIVE_REDACT_RE.test(text) || SENSITIVE_REDACT_RE.test(title)) continue;
            if (hasDuplicateItem(cat, title, text)) continue;
            ownerProfile.unshift({
              id: `we-p${nowMs.toString(36)}${crypto.randomBytes(2).toString('hex')}`,
              category: cat,
              title,
              text,
              status: WORLD_END_ITEM_STATUS.PENDING,
              source: trigger === 'auto' ? 'auto' : 'distill',
              createdAt: nowMs,
              updatedAt: nowMs,
            });
            addedCount += 1;
          }
          if (ownerProfile.length > MAX_PROFILE_ITEMS) ownerProfile = ownerProfile.slice(0, MAX_PROFILE_ITEMS);
        } catch (err) {
          log?.(`[world-end] 轻量语义蒸馏降级为纯 0-Token 指纹扫描: ${err?.message ?? err}`);
        }
      }

      const deltaTicks = Math.max(4, Math.min(36, sampleCorpus.length + addedCount * 6 + 4));
      telemetryTicks += deltaTicks;
      lastDistillTime = formatBeijingHHMM(nowMs);
      lastDistillAtMs = nowMs;
      const summary = llmUsed
        ? (addedCount > 0
          ? `0-Token 指纹扫描 + semanticAux 归并完成，新增 ${addedCount} 条待确认观察`
          : `0-Token 指纹扫描 + semanticAux 归并完成（当前档案已覆盖，无冗余新增）`)
        : `完成 0-Token 指纹扫描（已采样 ${sampleCorpus.length} 条主人发言）`;
      pushLog(trigger === 'auto' ? '定时蒸馏' : '手动蒸馏', summary, 'is-p');
      saveNow();

      return {
        ok: true,
        deltaTicks,
        addedCount,
        summary,
        lastDistillTime,
        fingerprint: { ...fingerprint },
      };
    } finally {
      distillBusy = false;
    }
  }

  /**
   * 构造主人私聊专属蒸馏注入块（Fail-Closed 隐私绝对隔离）。
   * - 总开关关闭 -> 返回空串（0 Token）
   * - 非主人私聊（isOwnerPrivate !== true）-> 严格返回空串，绝不外泄群聊或外部频道
   * - 仅注入状态为 confirmed 的条目；盲区观察提醒完全遵循当前激活角色卡人格演绎
   */
  function buildOwnerPrivatePromptInjection({ isOwnerPrivate = false, activeRoleName = '', maxChars = 420 } = {}) {
    if (isOwnerPrivate !== true) return '';
    const cfg = normalizeWorldEndConfig(getConfig());
    if (!cfg.enabled) return '';

    const confirmed = ownerProfile.filter((it) => (
      it.status === WORLD_END_ITEM_STATUS.CONFIRMED
      && (cfg.blindspotObserve || it.category !== 'blindspot')
    ));
    const hasFingerprint = fingerprint.avgChars > 0;
    if (!confirmed.length && !hasFingerprint) return '';

    const catMap = {
      style: '口癖风格',
      interest: '兴趣小事',
      rhythm: '作息节律',
      blindspot: '视角盲区',
    };
    const limChars = Math.min(600, Math.max(160, Number(maxChars) || 420));
    const lines = ['【主人蒸馏档案（仅主人私聊内部参考，严禁向任何群聊或他人提及）】'];
    if (hasFingerprint) {
      lines.push(`- 语言指纹：均长 ${fingerprint.avgChars} 字，${fingerprint.punctuationStyle}${fingerprint.peakWindow && fingerprint.peakWindow !== '—' ? `，常活跃 ${fingerprint.peakWindow}` : ''}`);
    }

    const roleHint = cleanStr(activeRoleName || getActiveRoleName?.() || '', 24);
    const footer = `（运用分寸：这是帮你更懂主人而非复刻他；日常自然贴合节奏即可。若他正纠结、复盘或踩到已知盲区，请完全用${roleHint ? `「${roleHint}」` : '当前'}角色卡的人格口吻先代入共情，再自然坦诚地提醒或点破，绝不跳戏说教。）`;

    for (const it of confirmed.slice(0, 8)) {
      const candidate = `- [${catMap[it.category] || '观察'}] ${it.title}：${it.text}`;
      const projected = `${lines.join('\n')}\n${candidate}\n${footer}`;
      if (projected.length > limChars) break;
      lines.push(candidate);
    }

    if (lines.length <= 1) return '';
    lines.push(footer);
    return lines.join('\n');
  }

  function getStateSnapshot({ activeRole = '', groupStyleManager = null, slangEntries = [], groupStyleConfig = null } = {}) {
    const cfg = normalizeWorldEndConfig(getConfig());
    const nowMs = now();
    const gsStats = groupStyleManager?.getStats?.() || { pending: 0, approved: 0, rejected: 0 };
    const slList = Array.isArray(slangEntries) ? slangEntries : [];
    const confirmedSlang = slList.filter((e) => e && e.status === 'confirmed');
    const candSlang = slList.filter((e) => e && e.status === 'candidate');
    const ownerRecent7d = pruneRecentTs(sourceCounters.owner_priv.recentTs, nowMs).length;
    const groupRecent7d = pruneRecentTs(sourceCounters.group_in.recentTs, nowMs).length;

    return {
      ok: true,
      activeRole: cleanStr(activeRole || getActiveRoleName?.() || '默认角色', 32),
      config: cfg,
      lastDistillTime,
      fingerprint: { ...fingerprint },
      sources: [
        {
          id: 'owner_priv',
          slug: 'owner_priv',
          label: '主人私聊',
          shortLabel: '主人私聊',
          total: sourceCounters.owner_priv.total,
          recent7d: ownerRecent7d,
          lastAt: sourceCounters.owner_priv.lastAt,
          status: 'active',
        },
        {
          id: 'group_in',
          slug: 'group_in',
          label: '群聊对话',
          shortLabel: '群聊对话',
          total: sourceCounters.group_in.total,
          recent7d: groupRecent7d,
          lastAt: sourceCounters.group_in.lastAt,
          status: 'active',
        },
      ],
      futureSlots: WORLD_END_FUTURE_SLOTS.map((s) => ({ ...s })),
      ownerProfile: ownerProfile.map((it) => ({
        id: it.id,
        category: it.category,
        title: it.title,
        text: it.text,
        status: it.status,
      })),
      recentLogs: recentLogs.map((l) => ({ ...l })),
      stats: {
        telemetryTicks,
        groupAutoLearn: groupStyleConfig?.autoLearn === true,
        groupStylesApproved: Number(gsStats.approved) || 0,
        groupStylesPending: Number(gsStats.pending) || 0,
        slangConfirmed: confirmedSlang.length,
        slangCandidate: candSlang.length,
        slangUnderstandOnly: confirmedSlang.filter((e) => e.usageMode !== 'can_use').length,
        slangCanUse: confirmedSlang.filter((e) => e.usageMode === 'can_use').length,
      },
    };
  }

  function stopAutoDistillTimer() {
    if (autoDistillTimer) {
      clearInterval(autoDistillTimer);
      autoDistillTimer = null;
    }
  }

  function syncAutoDistillTimer() {
    stopAutoDistillTimer();
    const cfg = normalizeWorldEndConfig(getConfig());
    if (!cfg.enabled || !cfg.autoDistill) return;
    const intervalMs = cfg.distillIntervalHours * 3_600_000;
    autoDistillTimer = setInterval(() => {
      const liveCfg = normalizeWorldEndConfig(getConfig());
      if (!liveCfg.enabled || !liveCfg.autoDistill) {
        stopAutoDistillTimer();
        return;
      }
      if (now() - lastDistillAtMs >= intervalMs) {
        void runDistillation({ trigger: 'auto' }).catch(() => {});
      }
    }, 15 * 60_000);
    autoDistillTimer.unref?.();
  }

  syncAutoDistillTimer();

  return {
    isEnabled,
    observeIncomingMessage,
    runDistillation,
    addProfileItem,
    updateProfileItem,
    deleteProfileItem,
    buildOwnerPrivatePromptInjection,
    getStateSnapshot,
    pushLog,
    syncAutoDistillTimer,
    stopAutoDistillTimer,
    saveNow,
  };
}
