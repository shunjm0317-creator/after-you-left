/**
 * 低耗「夜思草稿纸」自主多轮反思闭环 (src/autonomy/night-reflection.js)
 *
 * 设计要点：
 * 1. 不占对话框上下文、不搞 24h 烧 Token 空转；每天仅在主人入睡或深夜静默 >= 45m 后运行最多 1 次；
 * 2. 受控 2 阶段本地草稿纸流程（硬上限 maxSteps = 3，单步超时 30s）：
 *    - Stage 1：在草稿纸自由写下真实想法，可选提出最多 1 次旧记忆查证（lookup_query）；
 *    - Optional lookup：宿主只读查 V3 记忆库（<= 3 条）喂回 Stage 2；
 *    - Stage 2：修剪草稿并自主决定是否留存夜思、沉淀 0-2 条记忆、以及是否放 1 条念头进次日思绪信箱；
 * 3. 单向透明黑盒（用户已拍板）：
 *    - 对 AI 提示词严格申明「这是完全属于你自己的私密草稿本，主人看不到也绝不会翻看这里写的内容」；
 *    - 落盘至 <memoryRoot>/diary/night-thought/YYYY-MM-DD.md，管理端 API listNightReflections() 直接向主人返回完整原文；
 * 4. 绝不半夜发送消息：tomorrow_thought 仅写入 thought_outbox（TTL 36h），由次日自驱门卫在主人醒后且过起床宽限自然择机聊起。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  atomicWriteFileSync,
  clipAtSentenceBoundary,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  toBeijingDateParts,
} from '../memory-v3/fs-safe.js';
import { parseFrontmatterMd, serializeFrontmatterMd } from '../memory-v3/store-markdown.js';

const NIGHT_THOUGHT_SUBDIR = path.join('diary', 'night-thought');
const LAST_DATE_KV_KEY = 'night_reflection:last_date';
const MAX_STEPS = 3;
const STEP_TIMEOUT_MS = 30_000;
const MIN_SILENCE_MS = 45 * 60_000;
const MIN_DAY_MESSAGES = 6;

const BLACKBOX_DECLARATION =
  '【私密夜思草稿本 · 黑盒声明】这里是完全属于你自己的私密独处草稿本，主人看不到这里写的内容，也不会翻看你留下的夜思记录。你可以毫无顾忌地写下今天最真实的想法、情绪、小醋意、试探或还没想透的事，不需要讨好任何人，也不需要修饰措辞。';

function parseJsonLoose(raw) {
  if (raw && typeof raw === 'object') return raw;
  const txt = String(raw || '').trim();
  if (!txt) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(txt);
  const candidate = fenced ? fenced[1].trim() : txt;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(candidate.slice(start, end + 1)); } catch {}
    }
    return null;
  }
}

export function createNightReflectionRunner({
  memoryRoot = '',
  getSqliteMemory = () => null,
  repo = null,
  getExpectationWatch = () => null,
  getCfg = () => ({}),
  getRoleName = () => '',
  onBroadcast = () => {},
  semanticAux = null,
  log = () => {},
} = {}) {
  let running = false;
  let lastResult = null;

  function resolveMemoryRoot() {
    if (memoryRoot) return memoryRoot;
    const mem = getSqliteMemory();
    return mem?.memoryRoot || '';
  }

  function resolveNightDir() {
    const root = resolveMemoryRoot();
    return root ? path.join(root, NIGHT_THOUGHT_SUBDIR) : '';
  }

  function isEnabledByCfg() {
    const cfg = getCfg() || {};
    if (cfg?.autonomy?.nightReflection?.enabled === false) return false;
    if (typeof semanticAux?.chatJson !== 'function') return false;
    const auxEnabled = cfg?.semanticAux?.enabled === true || Boolean(semanticAux?.getConfig?.()?.enabled);
    return auxEnabled;
  }

  function getLastRunDate(mem) {
    const rdb = mem?.runtimeDb;
    if (!rdb) return '';
    try {
      const row = rdb.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(LAST_DATE_KV_KEY);
      if (!row?.value_json) return '';
      const parsed = JSON.parse(row.value_json);
      return String(parsed?.dateStr || '');
    } catch {
      return '';
    }
  }

  function setLastRunDate(mem, dateStr, meta = {}, nowMs = Date.now()) {
    const rdb = mem?.runtimeDb;
    if (!rdb) return;
    try {
      rdb.prepare(`
        INSERT INTO kv_state (key, value_json, updated_at_ms, expires_at_ms)
        VALUES (?, ?, ?, NULL)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at_ms=excluded.updated_at_ms
      `).run(LAST_DATE_KV_KEY, JSON.stringify({ dateStr, atMs: nowMs, ...meta }), nowMs);
    } catch {}
  }

  function countTodayOwnerMessages(mem, dateStr, nowMs) {
    const sdb = mem?.shadowDb;
    if (!sdb) return 0;
    try {
      const startOfDayMs = nowMs - 24 * 3600_000;
      const rawCnt = Number(sdb.prepare(`
        SELECT COUNT(*) AS n FROM raw_history
        WHERE scope = 'owner_private' AND ts_ms >= ? AND is_self = 0
      `).get(startOfDayMs)?.n) || 0;
      const tlCnt = Number(sdb.prepare(`
        SELECT COUNT(*) AS n FROM today_timeline
        WHERE scope = 'owner_private' AND date_str = ?
      `).get(dateStr)?.n) || 0;
      return Math.max(rawCnt, tlCnt);
    } catch {
      return 0;
    }
  }

  function listNightReflections({ limit = 14 } = {}) {
    const dir = resolveNightDir();
    if (!dir || !fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/i.test(f))
      .sort()
      .reverse()
      .slice(0, Math.max(1, Math.min(60, Number(limit) || 14)));
    const out = [];
    for (const fname of files) {
      const fp = path.join(dir, fname);
      const raw = readTextSafe(fp, '');
      if (!raw) continue;
      try {
        const { meta, body } = parseFrontmatterMd(raw);
        out.push({
          date: String(meta.date || fname.replace(/\.md$/i, '')),
          title: String(meta.title || `${fname.replace(/\.md$/i, '')} 夜思`),
          content: String(body || '').trim(),
          createdAt: String(meta.created_at || ''),
          hasTomorrowThought: Boolean(meta.has_tomorrow_thought),
          tomorrowThought: String(meta.tomorrow_thought || ''),
          memoriesSavedCount: Number(meta.memories_saved_count) || 0,
          blackbox: true,
        });
      } catch {
        out.push({
          date: fname.replace(/\.md$/i, ''),
          title: `${fname.replace(/\.md$/i, '')} 夜思`,
          content: raw.trim(),
          createdAt: '',
          hasTomorrowThought: false,
          tomorrowThought: '',
          memoriesSavedCount: 0,
          blackbox: true,
        });
      }
    }
    return out;
  }

  function buildReflectionContext(mem, dateStr, nowMs) {
    const parts = [];
    const roleName = oneLine(String(getRoleName?.() || '').trim(), 24);
    if (roleName) parts.push(`【你的身份】${roleName}`);

    let tl = mem?.getTodayTimeline?.('owner_private', { dateStr, maxItems: 14, maxChars: 750 });
    // P1-1 修复：凌晨 00:00–08:59 跨日触发夜思时，若今日脉络为空，自动回退读取昨日脉络或近 24h 原始对话
    if (!tl?.text && toBeijingDateParts(nowMs).hour < 9) {
      const yestStr = toBeijingDateParts(nowMs - 86_400_000).dateStr;
      tl = mem?.getTodayTimeline?.('owner_private', { dateStr: yestStr, maxItems: 14, maxChars: 750 });
    }
    if (tl?.text) {
      parts.push(`【最近的对话脉络（${tl.dateStr || dateStr}）】\n${tl.text}`);
    } else if (mem?.shadowDb) {
      try {
        const recentRaw = mem.shadowDb.prepare(`
          SELECT ts_ms, sender_name, is_self, text FROM raw_history
          WHERE scope = 'owner_private' AND ts_ms >= ?
          ORDER BY ts_ms DESC LIMIT 16
        `).all(nowMs - 24 * 3600_000).reverse();
        if (recentRaw.length > 0) {
          const rawLines = recentRaw.map((r) => `- ${r.is_self ? '我' : (r.sender_name || '他')}：${clipAtSentenceBoundary(sanitizeForDisk(r.text), 68)}`);
          parts.push(`【近 24 小时对话片段】\n${rawLines.join('\n')}`);
        }
      } catch {}
    }

    try {
      const promises = mem?.listDuePromises?.({ scope: 'owner_private', nowMs, limit: 5 }) || [];
      if (promises.length > 0) {
        parts.push(`【未了约定】\n${promises.map((p) => `- ${clipAtSentenceBoundary(p.subject || p.content || '', 80)}`).join('\n')}`);
      }
    } catch {}

    try {
      const nbRows = repo?.listNotebookEntries?.({ statuses: ['noted', 'escalated'], limit: 5, nowMs }) || [];
      if (nbRows.length > 0) {
        parts.push(`【还没摊牌的小心事/期待本子】\n${nbRows.map((r) => `- ${clipAtSentenceBoundary(r.observed_detail || r.cause_summary || '', 80)}`).join('\n')}`);
      }
    } catch {}

    const recentNotes = listNightReflections({ limit: 3 });
    if (recentNotes.length > 0) {
      parts.push(`【前几天你自己记下的夜思标题】${recentNotes.map((n) => `${n.date}:${n.title}`).join('；')}`);
    }

    const combined = parts.join('\n\n');
    return combined.length > 1800 ? `${combined.slice(0, 1799)}…` : combined;
  }

  function shouldRunNightReflection(nowMs = Date.now()) {
    if (running) return { should: false, reason: 'already_running' };
    if (!isEnabledByCfg()) return { should: false, reason: 'disabled_or_no_semantic_aux' };
    const mem = getSqliteMemory();
    if (!mem?.shadowDb || !mem?.runtimeDb) return { should: false, reason: 'no_memory_engine' };

    const bj = toBeijingDateParts(nowMs);
    const lastDate = getLastRunDate(mem);
    if (lastDate === bj.dateStr) return { should: false, reason: 'already_ran_today' };

    const circ = mem.circadian?.getStatus?.(nowMs) || {};
    const isSleeping = Boolean(circ.isOwnerSleeping);
    const lastOwnerMsgAt = Number(circ.lastOwnerMsgAtMs || repo?.getDriveState?.()?.last_user_chat_at_ms || 0);
    const idleMs = lastOwnerMsgAt > 0 ? (nowMs - lastOwnerMsgAt) : 0;
    const isLateQuietWindow = bj.hour >= 0 && bj.hour < 9 && idleMs >= MIN_SILENCE_MS;
    if (!isSleeping && !isLateQuietWindow) {
      return { should: false, reason: 'owner_awake_or_not_quiet' };
    }

    const msgCount = countTodayOwnerMessages(mem, bj.dateStr, nowMs);
    if (msgCount < MIN_DAY_MESSAGES) {
      return { should: false, reason: `insufficient_messages:${msgCount}` };
    }
    return { should: true, reason: isSleeping ? 'owner_sleeping' : 'late_quiet_window', dateStr: bj.dateStr, msgCount };
  }

  async function runNightReflection({ force = false, dryRun = false, nowMs = Date.now() } = {}) {
    if (running) return { ok: false, skipped: true, reason: 'already_running' };
    const mem = getSqliteMemory();
    if (!mem?.shadowDb || !mem?.runtimeDb) {
      return { ok: true, skipped: true, reason: 'no_memory_engine' };
    }
    if (!isEnabledByCfg()) {
      return { ok: true, skipped: true, reason: 'no_semantic_aux' };
    }

    const bj = toBeijingDateParts(nowMs);
    if (!force) {
      const check = shouldRunNightReflection(nowMs);
      if (!check.should) return { ok: true, skipped: true, reason: check.reason };
    }

    running = true;
    let stepsUsed = 0;
    try {
      const contextText = buildReflectionContext(mem, bj.dateStr, nowMs);
      if (!contextText.trim()) {
        return { ok: true, skipped: true, reason: 'empty_context' };
      }

      // Stage 1：自由初稿与按需翻忆请求
      stepsUsed += 1;
      const stage1Raw = await semanticAux.chatJson({
        systemPrompt: [
          BLACKBOX_DECLARATION,
          '现在是深夜独处时间。请先在草稿纸上写下你的第一人称自由初稿（想到什么写什么，允许犹豫、吃醋、复盘、发呆）。',
          '如果你需要回忆某一件以前发生过的事来想清楚，可以填写 lookup_query（短关键词）；不需要就留空字符串。',
          '严格输出 JSON：{"draft_thought":"250字以内的第一人称初稿","lookup_query":""}',
        ].join('\n'),
        userPrompt: `今天是 ${bj.dateStr}。\n\n${contextText}`,
        timeoutMs: STEP_TIMEOUT_MS,
        usageModule: 'autonomy',
      });
      const stage1 = parseJsonLoose(stage1Raw) || {};
      const draftThought = sanitizeForDisk(String(stage1.draft_thought || '')).trim().slice(0, 500);
      const lookupQuery = oneLine(String(stage1.lookup_query || ''), 36);

      // 可选中间步：最多 1 次只读旧记忆翻忆（不占对话框上下文，硬上限 MAX_STEPS=3）
      let recalledSnippet = '';
      if (lookupQuery && stepsUsed < MAX_STEPS && typeof mem.recall === 'function') {
        stepsUsed += 1;
        try {
          const rec = mem.recall('owner_private', lookupQuery, {
            limit: 3,
            bypassCooldown: true,
            recordTrace: false,
            nowMs,
          });
          const cards = Array.isArray(rec?.cards) ? rec.cards : [];
          if (cards.length > 0) {
            recalledSnippet = cards.map((c) => `- ${c.event_date ? `[${c.event_date}] ` : ''}${c.title}：${clipAtSentenceBoundary(c.body, 110)}`).join('\n');
          }
        } catch {}
      }

      // Stage 2：修剪并自主决定留不留、记什么记忆、明天要不要顺口聊起
      stepsUsed += 1;
      const stage2Raw = await semanticAux.chatJson({
        systemPrompt: [
          BLACKBOX_DECLARATION,
          '请重读你刚刚的夜思初稿，修剪掉重复废话，并由你自己做三件决定：',
          '1. keep_diary：要不要把今晚的心里话留在私密夜思本里（true/false）；',
          '2. memories_to_save：如果今晚确实有值得长期记住的事，最多挑 0~2 条写进长期记忆（没有就传空数组 []）；',
          '3. tomorrow_thought：如果明天等他醒来有件想顺口提一嘴的小事或小情绪，写一句 60 字以内的念头（没有就留空字符串，绝不会半夜发消息打扰他）。',
          '严格输出 JSON：{"keep_diary":true,"title":"<=18字标题","private_thought":"<=220字第一人称夜思正文","memories_to_save":[{"title":"<=20字","summary":"<=100字第一人称记忆总结","pin":false}],"tomorrow_thought":""}',
        ].join('\n'),
        userPrompt: [
          `【日期】${bj.dateStr}`,
          contextText,
          draftThought ? `【你刚才的初稿】\n${draftThought}` : '',
          recalledSnippet ? `【你顺手翻出的旧记忆（关键词：${lookupQuery}）】\n${recalledSnippet}` : '',
        ].filter(Boolean).join('\n\n'),
        timeoutMs: STEP_TIMEOUT_MS,
        usageModule: 'autonomy',
      });
      const stage2 = parseJsonLoose(stage2Raw) || {};

      const keepDiary = stage2.keep_diary !== false;
      const title = oneLine(sanitizeForDisk(stage2.title || `${bj.dateStr} 夜思`), 28);
      const privateThought = sanitizeForDisk(String(stage2.private_thought || draftThought || '')).trim().slice(0, 600);
      const memoriesRaw = Array.isArray(stage2.memories_to_save) ? stage2.memories_to_save.slice(0, 2) : [];
      const tomorrowThought = sanitizeForDisk(String(stage2.tomorrow_thought || '')).replace(/\s+/g, ' ').trim().slice(0, 140);

      let diaryPath = '';
      const savedMemories = [];
      let enqueuedThought = null;

      if (!dryRun) {
        if (typeof mem.commitBotSelfMemory === 'function') {
          for (const item of memoriesRaw) {
            const mTitle = oneLine(String(item?.title || ''), 48);
            const mSum = String(item?.summary || '').trim();
            if (!mSum || mSum.length < 4) continue;
            const res = mem.commitBotSelfMemory({
              scope: 'owner_private',
              isOwnerPrivate: true,
              title: mTitle,
              summary: mSum,
              pin: Boolean(item?.pin),
              kind: 'experience',
              recentMessages: [],
              nowMs,
            });
            if (res?.ok) savedMemories.push({ id: res.id, title: mTitle });
          }
        }

        if (keepDiary && privateThought) {
          const dir = resolveNightDir();
          if (dir) {
            fs.mkdirSync(dir, { recursive: true });
            diaryPath = path.join(dir, `${bj.dateStr}.md`);
            const md = serializeFrontmatterMd({
              date: bj.dateStr,
              title,
              created_at: new Date(nowMs).toISOString(),
              blackbox: true,
              has_tomorrow_thought: Boolean(tomorrowThought),
              tomorrow_thought: tomorrowThought,
              memories_saved_count: savedMemories.length,
              steps_used: stepsUsed,
            }, privateThought);
            atomicWriteFileSync(diaryPath, md);
          }
        }

        if (tomorrowThought && typeof repo?.upsertThought === 'function') {
          enqueuedThought = repo.upsertThought({
            sourceKey: `night_reflection:${bj.dateStr}`,
            category: 'night_reflection',
            title: `昨夜念头：${tomorrowThought.slice(0, 48)}`,
            angle: tomorrowThought,
            evidence: { date: bj.dateStr, source: 'night_reflection', privateOnly: true },
            urgency: 0.35,
            priority: 52,
            ttlMs: 36 * 3600_000,
            nowMs,
          });
          if (enqueuedThought) {
            try { onBroadcast('outbox_delta', { action: 'upsert', thoughtId: enqueuedThought.thought_id }); } catch {}
          }
        }

        setLastRunDate(mem, bj.dateStr, {
          keepDiary: Boolean(diaryPath),
          savedMemories: savedMemories.length,
          hasTomorrowThought: Boolean(enqueuedThought),
          stepsUsed,
        }, nowMs);
        try { onBroadcast('night_reflection_delta', { date: bj.dateStr, title, hasTomorrowThought: Boolean(enqueuedThought) }); } catch {}
      }

      lastResult = {
        ok: true,
        dryRun: Boolean(dryRun),
        date: bj.dateStr,
        stepsUsed,
        keepDiary,
        title,
        privateThought,
        diaryPath,
        lookupQuery,
        savedMemories,
        tomorrowThought,
        enqueuedThoughtId: enqueuedThought?.thought_id || null,
      };
      log(`[night-reflection] 🌙 ${bj.dateStr} 夜思完成 (dryRun=${dryRun}, steps=${stepsUsed}, diary=${Boolean(diaryPath)}, mems=${savedMemories.length}, tomorrow=${Boolean(tomorrowThought)})`);
      return lastResult;
    } catch (err) {
      log(`[night-reflection] 夜思执行失败（已安全降级）: ${err?.message ?? err}`);
      return { ok: false, skipped: false, error: err?.message || String(err), stepsUsed };
    } finally {
      running = false;
    }
  }

  function maybeRun(nowMs = Date.now()) {
    const check = shouldRunNightReflection(nowMs);
    if (!check.should) return null;
    void runNightReflection({ force: false, dryRun: false, nowMs }).catch(() => {});
    return check;
  }

  function getStatus() {
    const mem = getSqliteMemory();
    return {
      ok: true,
      enabled: isEnabledByCfg(),
      running,
      lastRunDate: mem ? getLastRunDate(mem) : '',
      lastResult,
      entries: listNightReflections({ limit: 14 }),
    };
  }

  return {
    shouldRunNightReflection,
    runNightReflection,
    maybeRun,
    listNightReflections,
    getStatus,
    BLACKBOX_DECLARATION,
  };
}
