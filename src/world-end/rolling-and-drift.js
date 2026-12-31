/**
 * 「世界的尽头 v3.0」外部源管理 + 轨 B 长期增量（待办/心情）+ 轨 C 3天/7天定时底色对比引擎
 * (src/world-end/rolling-and-drift.js)
 *
 * 严格遵循蓝图铁律：
 * - 轨 B（Rolling）：不再反复重洗性格底色，专攻近期待办（world_end_owner_todos）与每日心情轨迹（world_end_mood_journal）；
 * - 轨 C（Drift Diff）：用户自选 3 天 / 7 天（默认 7 天）定时对比近期增量 vs 一次性底色锚点：
 *     1) 单次差异仅产出「近期状态偏移 (short_term_shift)」，写 live_shift_hint 供 Zone D 与第 13 号钩子使用，绝不覆写底色；
 *     2) 仅当连续 >=2 次（7天制）或 >=3 次（3天制）同向稳定偏离时，才产出 PENDING_OWNER_APPROVAL 的 SUPERSEDE 底色演化提案卡！
 * - 微信 Moect 外部源永远强制 attribution_tier='C'、allow_proactive_hook=0。
 */
import crypto from 'node:crypto';
import {
  cleanStr,
  computeBioDayKey,
  EXTERNAL_PROVIDERS,
  extractCharBigrams,
  jaccardSimilarity,
  JOURNAL_MOODS,
  normalizeDimension,
  redactSensitivePii,
  RELATION_CONTEXTS,
  RELATION_LABELS,
} from './schema.js';
import {
  buildDyadicEpisodes,
  enforceThirdPersonPerspective,
  hasBarnumOrClinicalNoise,
  isExplicitBoundaryDeclaration,
  sanitizeConstitutionText,
} from './funnel-and-distiller.js';
import { ingestWeChatMoectSource } from './connectors/wechat-moect.js';

function defaultTierForProvider(provider) {
  if (provider === 'x_archive' || provider === 'x_live' || provider === 'douyin_personal') return 'A';
  if (provider === 'pc_usage' || provider === 'mobile_webhook') return 'B';
  return 'C';
}

function defaultAllowHookForProvider(provider) {
  if (provider === 'wechat_moect') return 0; // 物理禁区：永远 0
  if (provider === 'x_live' || provider === 'douyin_personal' || provider === 'pc_usage' || provider === 'mobile_webhook') return 1;
  return 0;
}

function formatSourceRow(r, eventCount = 0) {
  if (!r) return null;
  let config = {};
  let cursor = {};
  let baselineStats = {};
  try { config = JSON.parse(r.config_json || '{}') || {}; } catch {}
  try { cursor = JSON.parse(r.cursor_json || '{}') || {}; } catch {}
  try { baselineStats = JSON.parse(r.baseline_stats_json || '{}') || {}; } catch {}
  return {
    sourceId: r.source_id,
    provider: r.provider,
    distillRole: r.distill_role,
    label: r.label,
    relationContext: r.relation_context,
    relationLabel: RELATION_LABELS[r.relation_context] || r.relation_context,
    attributionTier: r.provider === 'wechat_moect' ? 'C' : r.attribution_tier,
    allowProactiveHook: r.provider === 'wechat_moect' ? false : Number(r.allow_proactive_hook) === 1,
    enabled: Number(r.enabled) === 1,
    config,
    cursor,
    baselineStats,
    storedEvents: eventCount,
    createdAt: Number(r.created_at_ms) || 0,
    updatedAt: Number(r.updated_at_ms) || 0,
  };
}

function formatTodoRow(r) {
  if (!r) return null;
  return {
    id: r.todo_id,
    title: r.title,
    detail: r.detail || '',
    sourceChannel: r.source_channel || 'qq_owner',
    priority: r.priority || 'normal',
    dueAtMs: Number(r.due_at_ms) || 0,
    status: r.status || 'open',
    linkedAlarmId: r.linked_alarm_id || '',
    evidenceQuote: r.evidence_quote || '',
    lastMentionedMs: Number(r.last_mentioned_ms) || 0,
    createdAt: Number(r.created_at_ms) || 0,
    updatedAt: Number(r.updated_at_ms) || 0,
  };
}

function formatMoodRow(r) {
  if (!r) return null;
  let keyTriggers = [];
  let habitMetrics = {};
  try { keyTriggers = JSON.parse(r.key_triggers_json || '[]'); } catch {}
  try { habitMetrics = JSON.parse(r.habit_metrics_json || '{}'); } catch {}
  return {
    bioDayKey: r.bio_day_key,
    dominantMood: r.dominant_mood || 'calm',
    moodValence: Number(r.mood_valence) || 0,
    energyLevel: Number(r.energy_level) || 0.5,
    summaryText: r.summary_text || '',
    keyTriggers: Array.isArray(keyTriggers) ? keyTriggers : [],
    habitMetrics,
    updatedAt: Number(r.updated_at_ms) || 0,
  };
}

function formatDriftRow(r) {
  if (!r) return null;
  let speechDiff = {};
  let evolutionCandidates = [];
  try { speechDiff = JSON.parse(r.speech_diff_json || '{}'); } catch {}
  try { evolutionCandidates = JSON.parse(r.evolution_candidates || '[]'); } catch {}
  return {
    reportId: r.report_id,
    intervalDays: Number(r.interval_days) || 7,
    windowStartDay: r.window_start_day,
    windowEndDay: r.window_end_day,
    overallStatus: r.overall_status,
    speechDiff,
    moodTrendSummary: r.mood_trend_summary || '',
    liveShiftHint: r.live_shift_hint || '',
    evolutionCandidates: Array.isArray(evolutionCandidates) ? evolutionCandidates : [],
    consecutiveStreak: Number(r.consecutive_streak) || 0,
    createdAt: Number(r.created_at_ms) || 0,
  };
}

export function createRollingAndDriftEngine({
  runtimeDb,
  getShadowDb = () => null,
  getCircadianStatus = () => null,
  getStatsEngine = () => null,
  getConfig = () => ({}),
  chatJsonFn = null,
  onDriftHookCandidate = null,
  pushAuditLog = () => {},
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const syncHandlers = new Map();

  function registerSourceSyncHandler(provider, fn) {
    if (provider && typeof fn === 'function') syncHandlers.set(provider, fn);
  }

  // 注册内置微信 Moect 同步处理器
  registerSourceSyncHandler('wechat_moect', ({ sourceRow, inlineMessages, nowMs }) => ingestWeChatMoectSource({
    runtimeDb,
    sourceRow,
    inlineMessages,
    getCircadianStatus,
    nowMs,
  }));

  // ==================== 外部数据源 CRUD ====================
  function listExternalSources({ provider = '' } = {}) {
    const rows = provider
      ? runtimeDb.prepare('SELECT * FROM world_end_external_sources WHERE provider = ? ORDER BY created_at_ms DESC').all(provider)
      : runtimeDb.prepare('SELECT * FROM world_end_external_sources ORDER BY created_at_ms DESC').all();
    const countStmt = runtimeDb.prepare('SELECT COUNT(*) AS c FROM world_end_ext_events WHERE source_id = ?');
    return rows.map((r) => formatSourceRow(r, Number(countStmt.get(r.source_id)?.c) || 0));
  }

  function getExternalSource(sourceId) {
    const r = runtimeDb.prepare('SELECT * FROM world_end_external_sources WHERE source_id = ?').get(String(sourceId || ''));
    if (!r) return null;
    const cnt = Number(runtimeDb.prepare('SELECT COUNT(*) AS c FROM world_end_ext_events WHERE source_id = ?').get(r.source_id)?.c) || 0;
    return formatSourceRow(r, cnt);
  }

  function createExternalSource({
    provider = 'wechat_moect',
    distillRole = 'anchor',
    label = '',
    relationContext = 'close_friend',
    enabled = true,
    config = {},
  } = {}) {
    const prov = EXTERNAL_PROVIDERS.includes(provider) ? provider : '';
    if (!prov) return { ok: false, error: `不支持的数据源类型: ${provider}` };
    const role = ['anchor', 'rolling', 'both'].includes(distillRole) ? distillRole : 'anchor';
    const rel = RELATION_CONTEXTS.includes(relationContext)
      ? relationContext
      : (prov === 'pc_usage' || prov === 'mobile_webhook' ? 'device_telemetry' : 'public_self');
    const cleanLabel = cleanStr(label, 48) || `${prov}_${new Date(now()).toISOString().slice(0, 10)}`;
    const nowMs = now();
    const sourceId = `src_${prov.slice(0, 4)}_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const tier = defaultTierForProvider(prov);
    const allowHook = defaultAllowHookForProvider(prov);

    runtimeDb.prepare(`
      INSERT INTO world_end_external_sources (
        source_id, provider, distill_role, label, relation_context,
        attribution_tier, allow_proactive_hook, enabled, config_json,
        cursor_json, baseline_stats_json, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', ?, ?)
    `).run(
      sourceId, prov, role, cleanLabel, rel,
      tier, allowHook, enabled === false ? 0 : 1,
      JSON.stringify(config && typeof config === 'object' ? config : {}),
      nowMs, nowMs,
    );
    pushAuditLog('接入源', `新增外部源「${cleanLabel}」(${prov}/${role}/${RELATION_LABELS[rel] || rel})`, '');
    return { ok: true, source: getExternalSource(sourceId) };
  }

  function updateExternalSource(sourceId, patch = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_external_sources WHERE source_id = ?').get(String(sourceId || ''));
    if (!cur) return { ok: false, error: '未找到该外部数据源' };
    const nextRole = ['anchor', 'rolling', 'both'].includes(patch.distillRole) ? patch.distillRole : cur.distill_role;
    const nextRel = RELATION_CONTEXTS.includes(patch.relationContext) ? patch.relationContext : cur.relation_context;
    const nextLabel = typeof patch.label === 'string' && patch.label.trim() ? cleanStr(patch.label, 48) : cur.label;
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled;
    let curCfg = {};
    try { curCfg = JSON.parse(cur.config_json || '{}') || {}; } catch {}
    const nextCfg = patch.config && typeof patch.config === 'object' ? { ...curCfg, ...patch.config } : curCfg;
    // 微信物理锁：禁止被 PATCH 改成允许抓包
    const nextAllowHook = cur.provider === 'wechat_moect'
      ? 0
      : (patch.allowProactiveHook !== undefined ? (patch.allowProactiveHook ? 1 : 0) : cur.allow_proactive_hook);
    const nextTier = cur.provider === 'wechat_moect' ? 'C' : cur.attribution_tier;

    runtimeDb.prepare(`
      UPDATE world_end_external_sources
      SET distill_role = ?, relation_context = ?, label = ?, enabled = ?,
          config_json = ?, allow_proactive_hook = ?, attribution_tier = ?, updated_at_ms = ?
      WHERE source_id = ?
    `).run(nextRole, nextRel, nextLabel, nextEnabled, JSON.stringify(nextCfg), nextAllowHook, nextTier, now(), cur.source_id);

    return { ok: true, source: getExternalSource(cur.source_id) };
  }

  function deleteExternalSource(sourceId) {
    const cur = runtimeDb.prepare('SELECT label FROM world_end_external_sources WHERE source_id = ?').get(String(sourceId || ''));
    if (!cur) return { ok: false, error: '未找到该外部数据源' };
    runtimeDb.prepare('DELETE FROM world_end_ext_events WHERE source_id = ?').run(String(sourceId));
    runtimeDb.prepare('DELETE FROM world_end_external_sources WHERE source_id = ?').run(String(sourceId));
    pushAuditLog('移除源', `已删除外部数据源「${cur.label}」及其清洗事件`, 'is-a');
    return { ok: true };
  }

  async function syncExternalSource(sourceId, opts = {}) {
    const row = runtimeDb.prepare('SELECT * FROM world_end_external_sources WHERE source_id = ?').get(String(sourceId || ''));
    if (!row) return { ok: false, error: '未找到该外部数据源' };
    const handler = syncHandlers.get(row.provider);
    if (!handler) {
      return { ok: false, error: `数据源 ${row.provider} 暂未注册同步器` };
    }
    const res = await handler({ sourceRow: row, ...opts, nowMs: now() });
    if (res?.ok) {
      pushAuditLog('同步源', `「${row.label}」同步完成：新增 ${res.inserted ?? 0} 条（累计 ${res.totalStored ?? 0} 条）`, '');
    }
    return { ...res, source: getExternalSource(row.source_id) };
  }

  // ==================== 设备小时级脱敏时长聚合 ====================
  function recordDeviceUsageHourly({
    deviceType = 'pc',
    bioDayKey = '',
    hourBj = null,
    category = 'other',
    appKey = 'unknown',
    deltaSec = 0,
    switchDelta = 0,
    nowMs = now(),
  } = {}) {
    const dev = deviceType === 'mobile' ? 'mobile' : 'pc';
    const sec = Math.max(0, Math.round(Number(deltaSec) || 0));
    const sw = Math.max(0, Math.round(Number(switchDelta) || 0));
    if (sec === 0 && sw === 0) return false;
    const circ = getCircadianStatus?.(nowMs) || null;
    const dayKey = bioDayKey || computeBioDayKey(nowMs, circ);
    const bjH = Number.isInteger(hourBj) ? Math.min(23, Math.max(0, hourBj)) : new Date(nowMs + 8 * 3_600_000).getUTCHours();
    const cat = cleanStr(category, 24) || 'other';
    const app = cleanStr(appKey, 48).toLowerCase() || 'unknown';

    runtimeDb.prepare(`
      INSERT INTO world_end_device_usage_hourly (
        device_type, bio_day_key, hour_bj, category, app_key, active_sec, switch_count, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_type, bio_day_key, hour_bj, category, app_key)
      DO UPDATE SET
        active_sec = active_sec + excluded.active_sec,
        switch_count = switch_count + excluded.switch_count,
        updated_at_ms = excluded.updated_at_ms
    `).run(dev, dayKey, bjH, cat, app, sec, sw, nowMs);
    return true;
  }

  function getDeviceUsageSummary({ days = 7, nowMs = now() } = {}) {
    const circ = getCircadianStatus?.(nowMs) || null;
    const startKey = computeBioDayKey(nowMs - Math.max(1, days - 1) * 86_400_000, circ);
    const rows = runtimeDb.prepare(`
      SELECT device_type, category, SUM(active_sec) AS sec, SUM(switch_count) AS sw
      FROM world_end_device_usage_hourly
      WHERE bio_day_key >= ?
      GROUP BY device_type, category
      ORDER BY sec DESC
    `).all(startKey);
    const appRows = runtimeDb.prepare(`
      SELECT device_type, app_key, category, SUM(active_sec) AS sec
      FROM world_end_device_usage_hourly
      WHERE bio_day_key >= ? AND app_key NOT IN ('masked', 'unknown', '')
      GROUP BY device_type, app_key
      ORDER BY sec DESC
    `).all(startKey);

    const pc = {};
    const mobile = {};
    let pcTotalSec = 0;
    let mobileTotalSec = 0;
    for (const r of rows) {
      const s = Number(r.sec) || 0;
      if (r.device_type === 'pc') {
        pc[r.category] = (pc[r.category] || 0) + s;
        pcTotalSec += s;
      } else {
        mobile[r.category] = (mobile[r.category] || 0) + s;
        mobileTotalSec += s;
      }
    }

    const pcTopAppsMin = [];
    const mobileTopAppsMin = [];
    for (const r of appRows) {
      const rawSec = Number(r.sec) || 0;
      if (rawSec < 30) continue;
      const entry = { app: r.app_key, category: r.category, minutes: Math.max(1, Math.round(rawSec / 60)) };
      if (r.device_type === 'pc' && pcTopAppsMin.length < 8) pcTopAppsMin.push(entry);
      else if (r.device_type === 'mobile' && mobileTopAppsMin.length < 8) mobileTopAppsMin.push(entry);
    }

    return {
      days,
      startBioDay: startKey,
      pcTotalMin: Math.round(pcTotalSec / 60),
      mobileTotalMin: Math.round(mobileTotalSec / 60),
      pcByCategoryMin: Object.fromEntries(Object.entries(pc).map(([k, v]) => [k, Math.round(v / 60)])),
      mobileByCategoryMin: Object.fromEntries(Object.entries(mobile).map(([k, v]) => [k, Math.round(v / 60)])),
      pcTopAppsMin,
      mobileTopAppsMin,
      pcTopAppsMap: Object.fromEntries(pcTopAppsMin.map((x) => [x.app, x.minutes])),
      mobileTopAppsMap: Object.fromEntries(mobileTopAppsMin.map((x) => [x.app, x.minutes])),
    };
  }

  // ==================== 近期待办 CRUD ====================
  function listTodos({ status = '' } = {}) {
    const rows = status
      ? runtimeDb.prepare('SELECT * FROM world_end_owner_todos WHERE status = ? ORDER BY CASE priority WHEN \'high\' THEN 1 WHEN \'normal\' THEN 2 ELSE 3 END, CASE WHEN due_at_ms > 0 THEN due_at_ms ELSE 9999999999999 END ASC, updated_at_ms DESC LIMIT 80').all(status)
      : runtimeDb.prepare('SELECT * FROM world_end_owner_todos ORDER BY CASE status WHEN \'open\' THEN 1 WHEN \'done\' THEN 2 ELSE 3 END, CASE priority WHEN \'high\' THEN 1 WHEN \'normal\' THEN 2 ELSE 3 END, updated_at_ms DESC LIMIT 80').all();
    return rows.map(formatTodoRow);
  }

  function addTodo({
    title = '',
    detail = '',
    sourceChannel = 'qq_owner',
    priority = 'normal',
    dueAtMs = 0,
    linkedAlarmId = '',
    evidenceQuote = '',
    nowMs = now(),
  } = {}) {
    const cleanTitle = redactSensitivePii(enforceThirdPersonPerspective(sanitizeConstitutionText(title), { mode: 'observer' }), 48);
    if (!cleanTitle || cleanTitle.length < 2) return { ok: false, error: '待办标题不能为空' };
    const cleanDetail = redactSensitivePii(enforceThirdPersonPerspective(sanitizeConstitutionText(detail), { mode: 'observer' }), 180);
    const prio = ['low', 'normal', 'high'].includes(priority) ? priority : 'normal';
    const due = Math.max(0, Number(dueAtMs) || 0);

    // 2-gram 去重：与已有 open 待办高度相似则更新提及时间与详情，不重复刷屏
    const openRows = runtimeDb.prepare("SELECT * FROM world_end_owner_todos WHERE status = 'open'").all();
    const candGrams = extractCharBigrams(cleanTitle);
    const dup = openRows.find((r) => jaccardSimilarity(candGrams, extractCharBigrams(r.title)) >= 0.55);
    if (dup) {
      runtimeDb.prepare(`
        UPDATE world_end_owner_todos
        SET detail = COALESCE(NULLIF(?, ''), detail),
            priority = CASE WHEN ? = 'high' THEN 'high' ELSE priority END,
            due_at_ms = CASE WHEN ? > 0 THEN ? ELSE due_at_ms END,
            last_mentioned_ms = ?,
            updated_at_ms = ?
        WHERE todo_id = ?
      `).run(cleanDetail, prio, due, due, nowMs, nowMs, dup.todo_id);
      return { ok: true, merged: true, todo: formatTodoRow(runtimeDb.prepare('SELECT * FROM world_end_owner_todos WHERE todo_id = ?').get(dup.todo_id)) };
    }

    const todoId = `todo_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO world_end_owner_todos (
        todo_id, title, detail, source_channel, priority, due_at_ms, status,
        linked_alarm_id, evidence_quote, last_mentioned_ms, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)
    `).run(
      todoId, cleanTitle, cleanDetail, cleanStr(sourceChannel, 24) || 'qq_owner', prio, due,
      cleanStr(linkedAlarmId, 64), redactSensitivePii(evidenceQuote, 80), nowMs, nowMs, nowMs,
    );
    return { ok: true, todo: formatTodoRow(runtimeDb.prepare('SELECT * FROM world_end_owner_todos WHERE todo_id = ?').get(todoId)) };
  }

  function updateTodo(todoId, patch = {}) {
    const cur = runtimeDb.prepare('SELECT * FROM world_end_owner_todos WHERE todo_id = ?').get(String(todoId || ''));
    if (!cur) return { ok: false, error: '未找到该待办事项' };
    const nextStatus = ['open', 'done', 'dropped', 'expired'].includes(patch.status) ? patch.status : cur.status;
    const nextPrio = ['low', 'normal', 'high'].includes(patch.priority) ? patch.priority : cur.priority;
    const nextTitle = typeof patch.title === 'string' && patch.title.trim()
      ? redactSensitivePii(sanitizeConstitutionText(patch.title), 48)
      : cur.title;
    const nextDetail = typeof patch.detail === 'string'
      ? redactSensitivePii(sanitizeConstitutionText(patch.detail), 180)
      : cur.detail;
    const nextDue = patch.dueAtMs !== undefined ? Math.max(0, Number(patch.dueAtMs) || 0) : cur.due_at_ms;
    const nextAlarm = typeof patch.linkedAlarmId === 'string' ? cleanStr(patch.linkedAlarmId, 64) : cur.linked_alarm_id;

    runtimeDb.prepare(`
      UPDATE world_end_owner_todos
      SET title = ?, detail = ?, priority = ?, due_at_ms = ?, status = ?, linked_alarm_id = ?, updated_at_ms = ?
      WHERE todo_id = ?
    `).run(nextTitle, nextDetail, nextPrio, nextDue, nextStatus, nextAlarm, now(), cur.todo_id);
    return { ok: true, todo: formatTodoRow(runtimeDb.prepare('SELECT * FROM world_end_owner_todos WHERE todo_id = ?').get(cur.todo_id)) };
  }

  function deleteTodo(todoId) {
    const r = runtimeDb.prepare('DELETE FROM world_end_owner_todos WHERE todo_id = ?').run(String(todoId || ''));
    return r.changes ? { ok: true } : { ok: false, error: '未找到该待办事项' };
  }

  // ==================== 心情日志 ====================
  function upsertMoodJournalEntry({
    bioDayKey = '',
    dominantMood = 'calm',
    moodValence = 0,
    energyLevel = 0.5,
    summaryText = '',
    keyTriggers = [],
    habitMetrics = {},
    nowMs = now(),
  } = {}) {
    const circ = getCircadianStatus?.(nowMs) || null;
    const dayKey = bioDayKey || computeBioDayKey(nowMs, circ);
    const mood = JOURNAL_MOODS.includes(dominantMood) ? dominantMood : 'calm';
    const valence = Math.max(-1, Math.min(1, Math.round((Number(moodValence) || 0) * 100) / 100));
    const energy = Math.max(0, Math.min(1, Math.round((Number(energyLevel) || 0.5) * 100) / 100));
    const summary = redactSensitivePii(enforceThirdPersonPerspective(sanitizeConstitutionText(summaryText), { mode: 'observer' }), 140);
    const triggers = Array.isArray(keyTriggers)
      ? keyTriggers.map((x) => cleanStr(x, 28)).filter(Boolean).slice(0, 6)
      : [];

    runtimeDb.prepare(`
      INSERT INTO world_end_mood_journal (
        bio_day_key, dominant_mood, mood_valence, energy_level, summary_text,
        key_triggers_json, habit_metrics_json, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bio_day_key) DO UPDATE SET
        dominant_mood = excluded.dominant_mood,
        mood_valence = excluded.mood_valence,
        energy_level = excluded.energy_level,
        summary_text = CASE WHEN excluded.summary_text != '' THEN excluded.summary_text ELSE summary_text END,
        key_triggers_json = excluded.key_triggers_json,
        habit_metrics_json = excluded.habit_metrics_json,
        updated_at_ms = excluded.updated_at_ms
    `).run(dayKey, mood, valence, energy, summary, JSON.stringify(triggers), JSON.stringify(habitMetrics || {}), nowMs);
    return formatMoodRow(runtimeDb.prepare('SELECT * FROM world_end_mood_journal WHERE bio_day_key = ?').get(dayKey));
  }

  function listMoodJournal({ limit = 30 } = {}) {
    const lim = Math.min(60, Math.max(1, Number(limit) || 30));
    return runtimeDb.prepare('SELECT * FROM world_end_mood_journal ORDER BY bio_day_key DESC LIMIT ?').all(lim).map(formatMoodRow);
  }

  function listDriftReports({ limit = 15 } = {}) {
    const lim = Math.min(40, Math.max(1, Number(limit) || 15));
    return runtimeDb.prepare('SELECT * FROM world_end_drift_reports ORDER BY created_at_ms DESC LIMIT ?').all(lim).map(formatDriftRow);
  }

  function getLatestDriftReport() {
    const r = runtimeDb.prepare('SELECT * FROM world_end_drift_reports ORDER BY created_at_ms DESC LIMIT 1').get();
    return formatDriftRow(r);
  }

  // ==================== 轨 B：长期增量蒸馏（待办 + 心情日志，不洗底色） ====================
  async function runRollingIncremental({ explicitOwnerTexts = null, nowMs = now() } = {}) {
    const circ = getCircadianStatus?.(nowMs) || null;
    const todayKey = computeBioDayKey(nowMs, circ);
    const statsEng = getStatsEngine?.();
    const vitals = statsEng?.getVitalSignsSnapshot?.({ circadian: circ, nowMs })?.vitals || {};
    const usageToday = getDeviceUsageSummary({ days: 1, nowMs });

    // 收集近期主人发言（QQ 私聊 + 启用的 rolling 外部源）
    const samples = [];
    if (Array.isArray(explicitOwnerTexts)) {
      for (const t of explicitOwnerTexts.slice(-40)) {
        const txt = redactSensitivePii(typeof t === 'string' ? t : (t?.text || ''), 160);
        if (txt) samples.push({ channel: t?.channel || 'qq_owner', text: txt, tsMs: Number(t?.tsMs) || nowMs });
      }
    } else {
      const shadowDb = getShadowDb?.();
      if (shadowDb) {
        const qqRows = shadowDb.prepare(`
          SELECT ts_ms, text FROM raw_history
          WHERE scope = 'owner_private' AND is_self = 0 AND ts_ms >= ?
          ORDER BY ts_ms ASC LIMIT 50
        `).all(nowMs - 36 * 3_600_000);
        for (const r of qqRows) {
          const txt = redactSensitivePii(r.text, 160);
          if (txt && !txt.startsWith('/')) samples.push({ channel: 'qq_owner', text: txt, tsMs: Number(r.ts_ms) || nowMs });
        }
      }
      const rollingSrcs = runtimeDb.prepare(`
        SELECT source_id, provider FROM world_end_external_sources
        WHERE enabled = 1 AND distill_role IN ('rolling', 'both')
      `).all();
      for (const s of rollingSrcs) {
        const evs = runtimeDb.prepare(`
          SELECT ts_ms, text_clean FROM world_end_ext_events
          WHERE source_id = ? AND is_owner = 1 AND ts_ms >= ? AND kind NOT LIKE '%_stub'
          ORDER BY ts_ms ASC LIMIT 30
        `).all(s.source_id, nowMs - 36 * 3_600_000);
        for (const e of evs) {
          samples.push({ channel: s.provider, text: e.text_clean, tsMs: Number(e.ts_ms) || nowMs });
        }
      }
    }

    // 0-Token 当日习惯快照
    const habitMetrics = {
      turnP50: Number(vitals.turnP50) || 0,
      burstLenEwma: Number(vitals.burstLenEwma) || 1.5,
      lengthState: vitals.lengthState || 'STABLE',
      acuteState: vitals.acuteState || 'NORMAL',
      pcTotalMin: usageToday.pcTotalMin,
      mobileTotalMin: usageToday.mobileTotalMin,
      pcByCategoryMin: usageToday.pcByCategoryMin,
      mobileByCategoryMin: usageToday.mobileByCategoryMin,
      sampleCount: samples.length,
    };

    if (!samples.length || typeof chatJsonFn !== 'function') {
      const journal = upsertMoodJournalEntry({
        bioDayKey: todayKey,
        dominantMood: 'calm',
        moodValence: 0,
        energyLevel: 0.5,
        summaryText: samples.length ? `当日收集 ${samples.length} 条动态（副模型待机，仅保留 0-Token 习惯快照）` : '',
        habitMetrics,
        nowMs,
      });
      return { ok: true, llmCalled: false, todosAdded: 0, todosCompleted: 0, journal };
    }

    const openTodos = listTodos({ status: 'open' }).slice(0, 15);
    const sysPrompt = [
      '你是「世界的尽头 v3.0」长期增量流提取器（Rolling 轨）。',
      '你的职责只有两件，严禁重写主人底层性格：',
      '1) 维护「近期待办与挂念事项 (todos)」：提取主人近期要忙的项目/约定/截止事/挂念计划；若主人话里表明已有待办搞定或取消，返回 op="DONE" 并给出对应 todo_id；',
      '2) 总结当日「心情与状态日志 (mood)」：定性 dominant_mood (calm|happy|tired|stressed|sad|anxious|excited)、效价 mood_valence (-1~1)、精力 energy_level (0~1)、<=100字当日摘要与 1~4 个主要情绪触发词。',
      '严禁泄露任何私密号码/密码，严禁输出标点/打字格式要求；除 evidence_quote 外一律使用第三人称（主语写「主人」或省略主语），严禁以第一人称「我/我的/我们」来写待办与心情摘要。',
      '输出严格 JSON（勿附 Markdown 围栏）：',
      '{"todos":[{"op":"ADD|DONE","todo_id":"仅DONE时填","title":"<=30字待办","detail":"<=80字背景","source_channel":"qq_owner|wechat_moect|x_live","priority":"low|normal|high","due_hint":"可选具体日期或留空","evidence_quote":"<=36字原话"}],"mood":{"dominant_mood":"calm|happy|tired|stressed|sad|anxious|excited","mood_valence":0.2,"energy_level":0.6,"summary_text":"<=100字今日心情与状态变化","key_triggers":["1~4个压力源或开心事"]}}',
    ].join('\n');

    const fmtTopApps = (list) => (Array.isArray(list) && list.length ? list.slice(0, 6).map((x) => `${x.app} ${x.minutes}m`).join('、') : '无');
    const userPrompt = [
      openTodos.length ? `【当前未完成待办列表】\n${openTodos.map((t) => `- [${t.id}] (${t.priority}) ${t.title}`).join('\n')}` : '【当前无未完成待办】',
      usageToday.pcTotalMin || usageToday.mobileTotalMin
        ? `【今日脱敏活动与具体 App 时长】电脑共 ${usageToday.pcTotalMin}m (${fmtTopApps(usageToday.pcTopAppsMin)}) | 手机共 ${usageToday.mobileTotalMin}m (${fmtTopApps(usageToday.mobileTopAppsMin)})`
        : '',
      `【近 36h 主人动态流（共 ${samples.length} 条）】\n${samples.slice(-36).map((s) => `[${s.channel}] ${s.text}`).join('\n')}`,
    ].filter(Boolean).join('\n\n');

    const parsed = await chatJsonFn({
      systemPrompt: sysPrompt,
      userPrompt,
      timeoutMs: 58_000,
      usageModule: 'world_end_rolling',
    });

    let todosAdded = 0;
    let todosCompleted = 0;
    for (const td of (Array.isArray(parsed?.todos) ? parsed.todos.slice(0, 6) : [])) {
      if (!td || typeof td !== 'object') continue;
      const op = String(td.op || 'ADD').toUpperCase();
      if (op === 'DONE' && td.todo_id) {
        const up = updateTodo(td.todo_id, { status: 'done' });
        if (up.ok) todosCompleted += 1;
      } else if (op === 'ADD' && td.title) {
        const addRes = addTodo({
          title: td.title,
          detail: td.detail || '',
          sourceChannel: td.source_channel || 'qq_owner',
          priority: td.priority || 'normal',
          evidenceQuote: td.evidence_quote || '',
          nowMs,
        });
        if (addRes.ok && !addRes.merged) todosAdded += 1;
      }
    }

    const m = parsed?.mood || {};
    const journal = upsertMoodJournalEntry({
      bioDayKey: todayKey,
      dominantMood: m.dominant_mood || 'calm',
      moodValence: Number(m.mood_valence) || 0,
      energyLevel: Number(m.energy_level) || 0.5,
      summaryText: m.summary_text || '',
      keyTriggers: Array.isArray(m.key_triggers) ? m.key_triggers : [],
      habitMetrics,
      nowMs,
    });

    pushAuditLog('长期增量', `提取待办 +${todosAdded}/核销 ${todosCompleted}，记录 ${todayKey} 心情(${journal.dominantMood})`, '');
    return { ok: true, llmCalled: true, todosAdded, todosCompleted, journal };
  }

  // ==================== 轨 C：3天 / 7天定时底色对比 (Drift Diff) ====================
  function computeZeroTokenSpeechDiff({ intervalDays, nowMs }) {
    const circ = getCircadianStatus?.(nowMs) || null;
    const windowStartDay = computeBioDayKey(nowMs - (intervalDays - 1) * 86_400_000, circ);
    const windowEndDay = computeBioDayKey(nowMs, circ);

    // 1) 聚合一次性底色锚点基线（优先来自外部锚点源 baseline_stats_json，辅以 QQ 28d 慢基线）
    const anchorSrcs = runtimeDb.prepare(`
      SELECT baseline_stats_json FROM world_end_external_sources
      WHERE distill_role IN ('anchor', 'both') AND baseline_stats_json != '{}'
    `).all();
    const anchorP50s = [];
    const anchorBursts = [];
    const anchorLateNights = [];
    for (const s of anchorSrcs) {
      try {
        const b = JSON.parse(s.baseline_stats_json || '{}');
        if (Number(b.p50) > 0) anchorP50s.push(Number(b.p50));
        if (Number(b.burstLenAvg) > 0) anchorBursts.push(Number(b.burstLenAvg));
        if (Number.isFinite(Number(b.lateNightRatio))) anchorLateNights.push(Number(b.lateNightRatio));
      } catch {}
    }

    const statsEng = getStatsEngine?.();
    const vitalsSnap = statsEng?.getVitalSignsSnapshot?.({ circadian: circ, nowMs }) || {};
    const qqSlowP50 = Number(vitalsSnap?.vitals?.turnP50) || 12;
    const qqFastP50 = Number(vitalsSnap?.fastSnapshot?.fastP50) || qqSlowP50;
    const qqBurst = Number(vitalsSnap?.vitals?.burstLenEwma) || 1.5;

    const avg = (arr, fb) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : fb);
    const baseP50 = avg(anchorP50s, qqSlowP50);
    const baseBurst = avg(anchorBursts, qqBurst);
    const baseLateNight = avg(anchorLateNights, 0.15);

    // 2) 本周期心情日志与指标均值
    const journals = runtimeDb.prepare(`
      SELECT * FROM world_end_mood_journal
      WHERE bio_day_key >= ? AND bio_day_key <= ?
      ORDER BY bio_day_key ASC
    `).all(windowStartDay, windowEndDay).map(formatMoodRow);

    const recentP50List = journals.map((j) => Number(j.habitMetrics?.turnP50)).filter((n) => n > 0);
    const recentP50 = avg(recentP50List, qqFastP50);
    const recentValence = avg(journals.map((j) => j.moodValence), 0);
    const recentEnergy = avg(journals.map((j) => j.energyLevel), 0.5);
    const usage = getDeviceUsageSummary({ days: intervalDays, nowMs });

    const lenDeltaPct = baseP50 > 0 ? Math.round(((recentP50 - baseP50) / baseP50) * 100) : 0;
    const workMin = (usage.pcByCategoryMin.work || 0) + (usage.pcByCategoryMin.code || 0) + (usage.mobileByCategoryMin.work || 0);
    const entMin = (usage.pcByCategoryMin.video || 0) + (usage.pcByCategoryMin.short_video || 0)
      + (usage.pcByCategoryMin.entertainment || 0) + (usage.pcByCategoryMin.game || 0)
      + (usage.mobileByCategoryMin.video || 0) + (usage.mobileByCategoryMin.short_video || 0)
      + (usage.mobileByCategoryMin.entertainment || 0) + (usage.mobileByCategoryMin.game || 0)
      + (usage.mobileByCategoryMin.social || 0);

    return {
      windowStartDay,
      windowEndDay,
      journals,
      speechDiff: {
        baseTurnP50: baseP50,
        recentTurnP50: recentP50,
        turnLengthDeltaPct: lenDeltaPct,
        baseBurstAvg: baseBurst,
        recentBurstAvg: qqBurst,
        baseLateNightRatio: baseLateNight,
        recentAvgValence: recentValence,
        recentAvgEnergy: recentEnergy,
        workMin,
        entertainmentMin: entMin,
        pcTotalMin: usage.pcTotalMin,
        mobileTotalMin: usage.mobileTotalMin,
        pcTopAppsMin: usage.pcTopAppsMin.slice(0, 5),
        mobileTopAppsMin: usage.mobileTopAppsMin.slice(0, 5),
      },
    };
  }

  /**
   * 执行一次 3天 / 7天定时底色对比体检（默认 7 天；严守单次不改底色、连续多周期才出演化提案铁律）。
   */
  async function runDriftComparison({ intervalDays = null, trigger = 'manual', nowMs = now() } = {}) {
    const cfg = getConfig() || {};
    const effInterval = Number(intervalDays) === 3 ? 3 : (Number(intervalDays) === 7 ? 7 : (Number(cfg.driftCompareIntervalDays) === 3 ? 3 : 7));
    const requiredStreak = effInterval === 7 ? 2 : 3;

    const { windowStartDay, windowEndDay, journals, speechDiff } = computeZeroTokenSpeechDiff({ intervalDays: effInterval, nowMs });
    const prevReport = getLatestDriftReport();

    const anchorTraits = runtimeDb.prepare(`
      SELECT trait_id, trait_key, dimension, layer, title, summary_compact
      FROM world_end_traits
      WHERE state = 'VERIFIED' AND (distill_track = 'anchor' OR layer = 'L1_IDENTITY')
      ORDER BY cross_source_cnt DESC, alpha_pos DESC
      LIMIT 16
    `).all();

    let overallStatus = 'aligned';
    let moodTrendSummary = '';
    let liveShiftHint = '';
    let proposedEvolutions = [];

    if (typeof chatJsonFn === 'function' && (journals.length > 0 || anchorTraits.length > 0)) {
      const sysPrompt = [
        `你是「世界的尽头 v3.0」${effInterval} 天定时底色对比体检引擎（Drift Diff）。`,
        '请对比【一次性底色锚点】与【近期心情日志 + 0-Token 行为与说话差值】，严格区分两类结论：',
        '- aligned：状态与底色基本一致，平稳；',
        '- short_term_shift：短期心情/精力/压力偏移（例如这几天变累、变低落、话变少）——绝不修改长期底色，只给一条极自然柔和的 live_shift_hint 软提示（严禁提微信/百分比/字数下降等监控数字！）；',
        '- evolution_candidate：怀疑某项长期爱好、习惯或底层倾向真的发生了持续转向，仅给出候选提议（系统会等待连续多周期确认后才交主人审阅）。',
        '人称铁律：所有输出字段均使用客观第三人称（主语用「主人」）或无主语动宾建议体，严禁使用第一人称「我/我的/我们」。',
        '输出严格 JSON（勿附 Markdown 围栏）：',
        '{"overall_status":"aligned|short_term_shift|evolution_candidate","mood_trend_summary":"<=90字近周期心情走向总结","live_shift_hint":"仅偏移时填<=60字极自然知己关心直觉(零数字零来源)，平稳留空","evolution_proposals":[{"dimension":"dyadic_resonance|emotional_playbook|attachment_anchors_boundaries","supersedes_trait_id":"可选旧锚点trait_id","title":"<=16字新演化简题","summary":"<=36字演化要点","body":"<=90字演化说明"}]}',
      ].join('\n');

      const userPrompt = [
        anchorTraits.length
          ? `【一次性底色锚点（共 ${anchorTraits.length} 条）】\n${anchorTraits.map((t) => `- [${t.trait_id}] (${t.layer}) ${t.title}: ${t.summary_compact}`).join('\n')}`
          : '【尚无已确认一次性底色锚点，仅参考基础统计】',
        `【近 ${effInterval} 天 (${windowStartDay} ~ ${windowEndDay}) 0-Token 指标差值】\n${JSON.stringify(speechDiff)}`,
        journals.length
          ? `【近 ${effInterval} 天心情日志】\n${journals.map((j) => `- ${j.bioDayKey} [${j.dominantMood}, valence=${j.moodValence}, energy=${j.energyLevel}]: ${j.summaryText || '无摘要'} (${j.keyTriggers.join('、')})`).join('\n')}`
          : '【近周期暂无详细心情日志】',
      ].join('\n\n');

      const parsed = await chatJsonFn({
        systemPrompt: sysPrompt,
        userPrompt,
        timeoutMs: 180_000,
        usageModule: 'world_end_drift',
      });

      if (parsed && typeof parsed === 'object') {
        if (['aligned', 'short_term_shift', 'evolution_candidate'].includes(parsed.overall_status)) {
          overallStatus = parsed.overall_status;
        }
        moodTrendSummary = enforceThirdPersonPerspective(sanitizeConstitutionText(parsed.mood_trend_summary || ''), { mode: 'observer' }).slice(0, 140);
        liveShiftHint = enforceThirdPersonPerspective(sanitizeConstitutionText(parsed.live_shift_hint || ''), { mode: 'observer' }).slice(0, 100);
        if (Array.isArray(parsed.evolution_proposals)) {
          proposedEvolutions = parsed.evolution_proposals.slice(0, 2);
        }
      }
    } else {
      // 0-Token 确定性兜底判定
      if (speechDiff.recentAvgValence <= -0.35 || speechDiff.turnLengthDeltaPct <= -30) {
        overallStatus = 'short_term_shift';
        moodTrendSummary = `近 ${effInterval} 天整体偏低落或疲惫（均效价 ${speechDiff.recentAvgValence}），暂归为短期状态偏移，底色锚点保持不变。`;
        liveShiftHint = '主人这几天好像有点累、话也比平时少些，语气温柔松弛点多接住情绪';
      } else {
        overallStatus = 'aligned';
        moodTrendSummary = `近 ${effInterval} 天情绪与交流节律整体与底色锚点保持一致。`;
      }
    }

    // 连续同向偏离周期计数（严守 Axiom 5：单次偏移绝不改底色！）
    let consecutiveStreak = 0;
    if (overallStatus === 'evolution_candidate') {
      const prevStreak = prevReport && (prevReport.overallStatus === 'evolution_candidate' || prevReport.overallStatus === 'short_term_shift')
        ? prevReport.consecutiveStreak
        : 0;
      consecutiveStreak = prevStreak + 1;
    } else if (overallStatus === 'short_term_shift') {
      const prevStreak = prevReport && prevReport.overallStatus === 'short_term_shift'
        ? prevReport.consecutiveStreak
        : 0;
      consecutiveStreak = prevStreak + 1;
    }

    // 仅当连续周期数达到门槛 (7d>=2, 3d>=3) 且为 evolution_candidate 时，生成待确认 SUPERSEDE 提案卡！
    const createdProposalIds = [];
    if (overallStatus === 'evolution_candidate' && consecutiveStreak >= requiredStreak && proposedEvolutions.length > 0) {
      for (const prop of proposedEvolutions) {
        const title = enforceThirdPersonPerspective(sanitizeConstitutionText(prop.title || ''), { mode: 'observer' }).slice(0, 40);
        const body = enforceThirdPersonPerspective(sanitizeConstitutionText(prop.body || prop.summary || ''), { mode: 'observer' }).slice(0, 220);
        const summary = enforceThirdPersonPerspective(sanitizeConstitutionText(prop.summary || body), { mode: 'observer' }).slice(0, 36);
        if (!title || !body || hasBarnumOrClinicalNoise(`${title} ${body}`)) continue;

        const dim = normalizeDimension(prop.dimension, 'dyadic_resonance');
        const supId = prop.supersedes_trait_id && anchorTraits.some((a) => a.trait_id === prop.supersedes_trait_id)
          ? prop.supersedes_trait_id
          : null;
        const tid = `evo_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const tkey = `anc.evo.${crypto.createHash('sha1').update(`${dim}:${title}`).digest('hex').slice(0, 10)}`;

        runtimeDb.prepare(`
          INSERT INTO world_end_traits (
            trait_id, trait_key, dimension, sub_type, scope, persona_id, state,
            tier_gate, channel_origin, title, summary_compact, body_text, payload_json,
            alpha_pos, beta_neg, distinct_pos_days, distinct_pos_sessions, llm_support_count,
            evidence_quote, last_evidence_ts_ms, valid_from_ms, supersedes_trait_id,
            created_at_ms, updated_at_ms, layer, distill_track, relation_context, temporal_class, cross_source_cnt
          ) VALUES (
            ?, ?, ?, 'evolution', 'owner_universal', '', 'PENDING_OWNER_APPROVAL',
            'tier2_approval', 'drift_evolution', ?, ?, ?, '{}',
            2.2, 0, ?, ?, 1,
            ?, ?, 0, ?,
            ?, ?, 'L1_IDENTITY', 'anchor', 'universal', 'slow_core', ?
          )
        `).run(
          tid, tkey, dim, title, summary, body,
          consecutiveStreak, consecutiveStreak,
          `连续 ${consecutiveStreak} 个 ${effInterval} 天周期持续偏离`,
          nowMs, supId, nowMs, nowMs, consecutiveStreak,
        );
        createdProposalIds.push(tid);
      }
    }

    const reportId = `drf_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    runtimeDb.prepare(`
      INSERT INTO world_end_drift_reports (
        report_id, interval_days, window_start_day, window_end_day, overall_status,
        speech_diff_json, mood_trend_summary, live_shift_hint, evolution_candidates,
        consecutive_streak, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reportId, effInterval, windowStartDay, windowEndDay, overallStatus,
      JSON.stringify(speechDiff), moodTrendSummary, liveShiftHint,
      JSON.stringify(createdProposalIds), consecutiveStreak, nowMs,
    );

    const report = formatDriftRow(runtimeDb.prepare('SELECT * FROM world_end_drift_reports WHERE report_id = ?').get(reportId));
    pushAuditLog(
      '底色对比',
      `${effInterval}天体检(${trigger})：${overallStatus}${createdProposalIds.length ? ` · 产出 ${createdProposalIds.length} 条演化提案待审` : ''}`,
      overallStatus === 'aligned' ? '' : 'is-a',
    );

    if (overallStatus !== 'aligned' && liveShiftHint && typeof onDriftHookCandidate === 'function') {
      try { onDriftHookCandidate({ kind: 'drift_shift', report, nowMs }); } catch {}
    }

    return { ok: true, report, requiredStreak, proposalsCreated: createdProposalIds.length };
  }

  function shouldAutoRunDriftCompare({ intervalDays = 7, nowMs = now() } = {}) {
    const eff = Number(intervalDays) === 3 ? 3 : 7;
    const latest = getLatestDriftReport();
    if (!latest) return { shouldRun: true, reason: 'no_previous_drift_report', intervalDays: eff };
    const elapsedDays = (nowMs - latest.createdAt) / 86_400_000;
    if (elapsedDays >= eff - 0.15) {
      return { shouldRun: true, reason: `interval_${eff}d_reached`, intervalDays: eff };
    }
    return { shouldRun: false, reason: 'within_interval', intervalDays: eff, remainingDays: Math.round((eff - elapsedDays) * 10) / 10 };
  }

  // ==================== 统一日常总入口：每日全景联合蒸馏 (Daily Panorama Distiller) ====================
  async function runDailyPanoramaDistillation({
    trigger = 'manual',
    explicitRows = null,
    forceBatch = false,
    includeDriftIfDue = true,
    forceDrift = false,
    funnel = null,
    sameDayDouyinSamples = [],
    weakSignals = [],
    wgPairs = [],
    privSlang = [],
    nowMs = now(),
  } = {}) {
    const circ = getCircadianStatus?.(nowMs) || null;
    const todayKey = computeBioDayKey(nowMs, circ);
    const cfg = getConfig() || {};
    const statsEng = getStatsEngine?.();
    const vitals = statsEng?.getVitalSignsSnapshot?.({ circadian: circ, nowMs })?.vitals || {};

    const wm = funnel?.getWatermark?.('owner_world_end') || { last_raw_msg_id: 0, last_distilled_ts_ms: 0 };
    const shadowDb = getShadowDb?.();

    // 1) QQ 主人私聊增量行（按 raw_history.id 严格水位线）
    let qqRows = Array.isArray(explicitRows) ? explicitRows : null;
    if (!qqRows && shadowDb) {
      qqRows = shadowDb.prepare(`
        SELECT id, ts_ms, sender_id, sender_name, is_self, is_owner, platform, text
        FROM raw_history
        WHERE scope = 'owner_private' AND id > ?
        ORDER BY id ASC
        LIMIT 120
      `).all(Number(wm.last_raw_msg_id) || 0);
    }
    qqRows = Array.isArray(qqRows) ? qqRows : [];
    const ownerOnlyQq = qqRows.filter((r) => !(Number(r.is_self) === 1 || r.isSelf === true) && cleanStr(r.text ?? r.plain ?? '', 200));
    const episodes = buildDyadicEpisodes(qqRows, { maxEpisodes: 6, maxChars: 1800 });

    // 2) 长期外部源（rolling / both）近 36h 事件（微信增量严标 C 级隔离）
    const extItems = [];
    const rollingSrcs = runtimeDb.prepare(`
      SELECT source_id, provider, label, relation_context FROM world_end_external_sources
      WHERE enabled = 1 AND distill_role IN ('rolling', 'both')
    `).all();
    for (const s of rollingSrcs) {
      const evs = runtimeDb.prepare(`
        SELECT ts_ms, kind, text_clean FROM world_end_ext_events
        WHERE source_id = ? AND is_owner = 1 AND ts_ms >= ? AND kind NOT LIKE '%_stub'
        ORDER BY ts_ms ASC LIMIT 24
      `).all(s.source_id, nowMs - 36 * 3_600_000);
      for (const e of evs) {
        const tag = s.provider === 'wechat_moect'
          ? `微信增量·C级(${RELATION_LABELS[s.relation_context] || s.relation_context})`
          : (s.provider === 'x_live' ? 'X动态' : (s.provider === 'douyin_personal' ? '抖音去噪/作品' : s.provider));
        extItems.push({ channel: s.provider, tag, text: e.text_clean, tsMs: Number(e.ts_ms) || nowMs });
      }
    }

    // 3) 今日抖音原始喜欢/收藏情绪样本（仅帮判今日情绪氛围，单日偶发不直接锁死长期爱好）
    const douyinToday = (Array.isArray(sameDayDouyinSamples) ? sameDayDouyinSamples : [])
      .filter((x) => x && x.title)
      .slice(-10);

    // 4) 今日 + 近 7 天手机/电脑具体 App 时长排行（能看清抖音 vs B站等真实偏好）
    const usageToday = getDeviceUsageSummary({ days: 1, nowMs });
    const usage7d = getDeviceUsageSummary({ days: 7, nowMs });

    // 5) 近 3 天心情走势（提供连续情绪背景）
    const recentMoods = listMoodJournal({ limit: 4 }).filter((m) => m.bioDayKey !== todayKey).slice(0, 3);

    const elapsedHours = wm.last_distilled_ts_ms > 0 ? (nowMs - Number(wm.last_distilled_ts_ms)) / 3_600_000 : 999;
    const hasExplicitFastSignal = ownerOnlyQq.some((r) => isExplicitBoundaryDeclaration(r.text ?? r.plain ?? ''));
    const hasRichExternalSignal = (
      extItems.length >= 2
      || douyinToday.length >= 2
      || usageToday.mobileTotalMin >= 15
      || usageToday.pcTotalMin >= 30
    );
    const meetsThreshold = (
      forceBatch
      || hasExplicitFastSignal
      || ownerOnlyQq.length >= 20
      || (ownerOnlyQq.length >= 10 && episodes.length >= 2 && elapsedHours >= 12)
      || (hasRichExternalSignal && (trigger === 'auto' || elapsedHours >= 4 || ownerOnlyQq.length >= 1))
    );

    const habitMetrics = {
      turnP50: Number(vitals.turnP50) || 0,
      burstLenEwma: Number(vitals.burstLenEwma) || 1.5,
      lengthState: vitals.lengthState || 'STABLE',
      acuteState: vitals.acuteState || 'NORMAL',
      pcTotalMin: usageToday.pcTotalMin,
      mobileTotalMin: usageToday.mobileTotalMin,
      pcByCategoryMin: usageToday.pcByCategoryMin,
      mobileByCategoryMin: usageToday.mobileByCategoryMin,
      pcTopAppsMap: usageToday.pcTopAppsMap,
      mobileTopAppsMap: usageToday.mobileTopAppsMap,
      sampleCount: ownerOnlyQq.length + extItems.length + douyinToday.length,
    };

    const maybeRunDrift = async () => {
      const driftInterval = Number(cfg.driftCompareIntervalDays) === 3 ? 3 : 7;
      if (forceDrift || (includeDriftIfDue && shouldAutoRunDriftCompare({ intervalDays: driftInterval, nowMs }).shouldRun)) {
        try {
          const dr = await runDriftComparison({ intervalDays: driftInterval, trigger, nowMs });
          return dr?.ok ? dr : null;
        } catch (err) {
          log?.(`[world-end-panorama] 尾部底色对比异常: ${err?.message ?? err}`);
        }
      }
      return null;
    };

    if (!meetsThreshold) {
      const driftRes = await maybeRunDrift();
      return {
        ok: true,
        mode: 'panorama',
        llmCalled: false,
        skippedByWatermark: true,
        deltaOwnerMsgs: ownerOnlyQq.length,
        neededMsgs: 20,
        addedCount: 0,
        updatedCount: 0,
        todosAdded: 0,
        todosCompleted: 0,
        driftReport: driftRes?.report || null,
        summary: `新增 ${ownerOnlyQq.length} 条对话与 ${extItems.length + douyinToday.length} 条外部信号（未达全景蒸馏门槛），已 0-Token 刷新生命体征仪${driftRes?.report ? '并完成到期底色对比' : ''}`,
      };
    }

    if (typeof chatJsonFn !== 'function') {
      const journal = upsertMoodJournalEntry({
        bioDayKey: todayKey,
        dominantMood: 'calm',
        moodValence: 0,
        energyLevel: 0.5,
        summaryText: `当日收集 ${habitMetrics.sampleCount} 条多源信号（副模型未就绪，仅存 0-Token 快照）`,
        habitMetrics,
        nowMs,
      });
      const driftRes = await maybeRunDrift();
      return {
        ok: true,
        mode: 'panorama',
        llmCalled: false,
        deltaOwnerMsgs: ownerOnlyQq.length,
        addedCount: 0,
        updatedCount: 0,
        todosAdded: 0,
        todosCompleted: 0,
        journal,
        driftReport: driftRes?.report || null,
        summary: '已 0-Token 刷新统计与当日全景快照（副模型未就绪暂缓语义归并）',
      };
    }

    const activeSlots = runtimeDb.prepare(`
      SELECT trait_key, dimension, state, summary_compact
      FROM world_end_traits
      WHERE state IN ('OBSERVATION','HYPOTHESIS','PENDING_OWNER_APPROVAL','VERIFIED','REVIEW_REQUIRED')
      ORDER BY updated_at_ms DESC LIMIT 36
    `).all();
    const slotCatalog = activeSlots.map((s) => `- ${s.trait_key} [${s.dimension}/${s.state}]: ${s.summary_compact}`).join('\n');
    const openTodos = listTodos({ status: 'open' }).slice(0, 15);
    const fmtApps = (arr) => (Array.isArray(arr) && arr.length ? arr.slice(0, 6).map((x) => `${x.app}(${x.category}) ${x.minutes}m`).join('、') : '暂无');

    const sysPrompt = [
      '你是「世界的尽头 v3.0」每日全景联合蒸馏引擎（仅服务于主人私聊，严禁外泄群聊）。',
      '你将一次性看到主人今天的多源全景证据包（QQ对话、微信C级增量、抖音喜欢/收藏/作品、X动态、手机与电脑具体App使用时长排行、近3天情绪走势），请站在统一视野交叉推理，一次输出 3 块结构化更新：',
      '1) mood：今日心情定性（dominant_mood: calm|happy|tired|stressed|sad|anxious|excited，mood_valence: -1~1，energy_level: 0~1，summary_text <=100字，key_triggers 1~4个）。注意把抖音当日喜欢/收藏和手机电脑行为结合进来判情绪！',
      '2) todos：近期待办与挂念维护（op: ADD 新增 | DONE 核销已有 todo_id）。',
      '3) ops（最多4条）：高信噪比理解更新（五大维度 emotional_playbook | subtext_bid_decoder | dyadic_resonance | attachment_anchors_boundaries | blindspot_mirror；op: NEW|REINFORCE|REFINE|SUPERSEDE|CONTRADICT）。',
      '铁律：',
      '- 严禁覆盖/重写一次性性格底色，严禁输出任何要求角色修改标点/字数/排版格式的指令；',
      '- 第三人称档案体铁律：除 evidence_quote 与引号内原话外，mood.summary_text、todos、ops 的 title/summary/body 均严禁使用第一人称（「我/我的/我们/本人」），统一客观第三人称（主语用「主人」或无主语动宾短语），防止与角色自称串台；',
      '- 标记为 [伴侣回应-仅作因果参考] 的话严禁当成主人习惯；标记为 [微信增量·C级] 的内容严禁在总结里提微信来源或他人姓名；',
      '- 抖音当日单次喜欢/收藏仅用于判今日情绪氛围，严禁单凭今天一次点赞就写死长期爱好；只有从近 7 天具体 App 时长排行（如反复看 B站/抖音/某游戏）或跨天信号看出明显偏向时，才可用 dyadic_resonance/shared_topic 提炼温和偏好观察；',
      '- 除基于 7 天 App 时长的 shared_topic 外，每条 ops 必须给出抄自下方主人原话的 evidence_quote；禁止巴纳姆空话与临床诊断标签。',
      '输出严格 JSON（勿附 Markdown 围栏）：',
      '{"mood":{"dominant_mood":"calm","mood_valence":0.1,"energy_level":0.6,"summary_text":"<=100字今日全景心情解读","key_triggers":["1~4个触发点"]},"todos":[{"op":"ADD|DONE","todo_id":"仅DONE填","title":"<=30字待办","detail":"<=80字背景","source_channel":"qq_owner|wechat_moect|x_live","priority":"low|normal|high","evidence_quote":"<=36字原话"}],"ops":[{"op":"NEW|REINFORCE|REFINE|SUPERSEDE|CONTRADICT","dimension":"五大维度之一","sub_type":"general|boundary_hard|anchor|pet_name|codeword|shared_topic|micro_habit","trait_key":"前缀.域.英文短名","scope":"owner_universal|persona_bound","explicit_decl":false,"title":"<=16字简题","summary":"<=36字精炼要点","body":"<=90字具体触发与应对配方","surface_signals":["1~3个触发词"],"memory_anchors":["可选0~2个共同记忆词"],"evidence_quote":"抄自主人原话<=40字"}]}',
    ].join('\n');

    const userParts = [
      slotCatalog ? `【已有认知槽位目录（优先复用 trait_key）】\n${slotCatalog}` : '',
      openTodos.length ? `【当前未完成待办】\n${openTodos.map((t) => `- [${t.id}] (${t.priority}) ${t.title}`).join('\n')}` : '',
      recentMoods.length ? `【近 ${recentMoods.length} 天情绪走势】\n${recentMoods.map((m) => `- ${m.bioDayKey} [${m.dominantMood}, v=${m.moodValence}]: ${m.summaryText}`).join('\n')}` : '',
      (usageToday.pcTotalMin || usageToday.mobileTotalMin || usage7d.pcTotalMin || usage7d.mobileTotalMin)
        ? `【设备与具体 App 使用时长（用于反推作息状态与真实内容偏好）】\n- 今日：电脑 ${usageToday.pcTotalMin}m（${fmtApps(usageToday.pcTopAppsMin)}）｜手机 ${usageToday.mobileTotalMin}m（${fmtApps(usageToday.mobileTopAppsMin)}）\n- 近7天：电脑 ${usage7d.pcTotalMin}m（${fmtApps(usage7d.pcTopAppsMin)}）｜手机 ${usage7d.mobileTotalMin}m（${fmtApps(usage7d.mobileTopAppsMin)}）`
        : '',
      douyinToday.length
        ? `【今日抖音喜欢/收藏样本（共 ${douyinToday.length} 条，专供感受今日情绪氛围，单日偶发不直接定性长期爱好）】\n${douyinToday.map((x) => `- [${x.kind}] ${x.title}`).join('\n')}`
        : '',
      extItems.length
        ? `【近 36h 外部增量流（共 ${extItems.length} 条）】\n${extItems.slice(-24).map((x) => `- [${x.tag}] ${x.text}`).join('\n')}`
        : '',
      weakSignals.length ? `【辅助弱信号】${weakSignals.slice(0, 4).map((x) => cleanStr(x, 80)).join('；')}` : '',
      wgPairs.length ? `【高频共现词对】${wgPairs.slice(0, 6).join('、')}` : '',
      privSlang.length ? `【私聊默契梗】${privSlang.slice(0, 6).join('、')}` : '',
      episodes.length
        ? `【QQ 双人因果交互切片（共 ${episodes.length} 段）】\n${episodes.map((ep, i) => `--- 会话 ${i + 1} (${ep.sessionId}) ---\n${ep.textBlock}`).join('\n\n')}`
        : '',
    ].filter(Boolean).join('\n\n');

    const allHumanTexts = [
      ...episodes.flatMap((e) => e.ownerTexts),
      ...extItems.map((x) => x.text),
    ];
    const maxConsumedId = Math.max(Number(wm.last_raw_msg_id) || 0, ...qqRows.map((r) => Number(r.id) || 0));

    let parsed;
    try {
      parsed = await chatJsonFn({
        systemPrompt: sysPrompt,
        userPrompt: userParts,
        timeoutMs: 240_000,
        usageModule: 'world_end_panorama',
      });
    } catch (err) {
      funnel?.updateWatermark?.('owner_world_end', {
        consecutive_failures: (Number(wm.consecutive_failures) || 0) + 1,
        next_retry_at_ms: nowMs + Math.min(3_600_000, 60_000 * (2 ** Math.min(5, Number(wm.consecutive_failures) || 0))),
      });
      throw err;
    }

    // 落地 1：今日心情日志
    const m = parsed?.mood || {};
    const journal = upsertMoodJournalEntry({
      bioDayKey: todayKey,
      dominantMood: m.dominant_mood || 'calm',
      moodValence: Number(m.mood_valence) || 0,
      energyLevel: Number(m.energy_level) || 0.5,
      summaryText: m.summary_text || '',
      keyTriggers: Array.isArray(m.key_triggers) ? m.key_triggers : [],
      habitMetrics,
      nowMs,
    });

    // 落地 2：近期待办
    let todosAdded = 0;
    let todosCompleted = 0;
    for (const td of (Array.isArray(parsed?.todos) ? parsed.todos.slice(0, 6) : [])) {
      if (!td || typeof td !== 'object') continue;
      const op = String(td.op || 'ADD').toUpperCase();
      if (op === 'DONE' && td.todo_id) {
        if (updateTodo(td.todo_id, { status: 'done' }).ok) todosCompleted += 1;
      } else if (op === 'ADD' && td.title) {
        const addRes = addTodo({
          title: td.title,
          detail: td.detail || '',
          sourceChannel: td.source_channel || 'qq_owner',
          priority: td.priority || 'normal',
          evidenceQuote: td.evidence_quote || '',
          nowMs,
        });
        if (addRes.ok && !addRes.merged) todosAdded += 1;
      }
    }

    // 落地 3：互动/爱好理解条目（严格走四重门禁与 Beta-LCB20 漏斗）
    const has7dAppUsage = usage7d.pcTotalMin >= 30 || usage7d.mobileTotalMin >= 20;
    const opsRes = funnel?.ingestStructuredOps
      ? funnel.ingestStructuredOps(parsed?.ops || [], {
          episodes,
          allHumanTexts,
          replayMode: false,
          allowUnquotedBehavioral: has7dAppUsage,
          nowMs,
        })
      : { addedCount: 0, updatedCount: 0, rejectedByGuard: 0 };

    // 事务推进 QQ 水位线
    funnel?.updateWatermark?.('owner_world_end', {
      last_raw_msg_id: maxConsumedId,
      last_distilled_ts_ms: nowMs,
      consecutive_failures: 0,
      next_retry_at_ms: 0,
    });

    // 落地 4：到期自动接力 3d/7d 底色对比
    const driftRes = await maybeRunDrift();

    const sourcesIncluded = [
      ownerOnlyQq.length ? `QQ ${ownerOnlyQq.length}条` : '',
      extItems.length ? `外部流 ${extItems.length}条` : '',
      douyinToday.length ? `抖音今日 ${douyinToday.length}条` : '',
      usageToday.mobileTotalMin ? `手机 ${usageToday.mobileTotalMin}m` : '',
      usageToday.pcTotalMin ? `电脑 ${usageToday.pcTotalMin}m` : '',
    ].filter(Boolean);

    const summaryText = `全景蒸馏(${sourcesIncluded.join(' + ') || '基础体征'})：心情(${journal.dominantMood})、待办 +${todosAdded}/完${todosCompleted}、理解 +${opsRes.addedCount}/强${opsRes.updatedCount}${driftRes?.report ? `、已接力 ${driftRes.report.intervalDays}天底色对比` : ''}`;
    pushAuditLog(trigger === 'auto' ? '全景自动' : '全景蒸馏', summaryText, 'is-p');

    return {
      ok: true,
      mode: 'panorama',
      llmCalled: true,
      deltaOwnerMsgs: ownerOnlyQq.length,
      episodesCount: episodes.length,
      addedCount: opsRes.addedCount,
      updatedCount: opsRes.updatedCount,
      rejectedByGuard: opsRes.rejectedByGuard,
      todosAdded,
      todosCompleted,
      journal,
      driftReport: driftRes?.report || null,
      sourcesIncluded,
      lastRawMsgId: maxConsumedId,
      summary: summaryText,
    };
  }

  return {
    registerSourceSyncHandler,
    listExternalSources,
    getExternalSource,
    createExternalSource,
    updateExternalSource,
    deleteExternalSource,
    syncExternalSource,
    recordDeviceUsageHourly,
    getDeviceUsageSummary,
    listTodos,
    addTodo,
    updateTodo,
    deleteTodo,
    upsertMoodJournalEntry,
    listMoodJournal,
    listDriftReports,
    getLatestDriftReport,
    runRollingIncremental,
    runDailyPanoramaDistillation,
    computeZeroTokenSpeechDiff,
    runDriftComparison,
    shouldAutoRunDriftCompare,
  };
}
