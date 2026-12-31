/**
 * 「世界的尽头 v2.0 (world-end)」统一伴侣学习认知总线主编排器 (src/world-end/engine.js)
 *
 * 编排 5 大内核并严格捍卫全部 10 条顶层公理：
 * - schema.js：复用 runtime.sqlite (node:sqlite WAL) 单库同事务；
 * - stats-engine.js：Burst-Turn 三维 49 桶 TD-LLH + 4 语境桶 + 习惯缺失检测 + cadence 持久化；
 * - funnel-and-distiller.js：水位线增量 + 双人因果切片 + 双通道 Beta-LCB20 漏斗 + 差异化寿命 + 墓碑 + profiles_l3 单向投影；
 * - prompt-router.js：双重宪法净化 + Fail-Closed 隐私隔离 + Client-LS/API 双轨装配 + 3~5 轮轨迹隐式反馈；
 * - maintenance-scheduler.js：Windows 三保险智能作息维护调度（手动定时 > 入睡抢跑 > 醒后补跑）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanStr,
  DIMENSION_META,
  ensureWorldEndSchema,
  normalizeDimension,
  openInMemoryWorldEndDb,
  TRAIT_STATES,
  WORLD_END_DIMENSIONS,
} from './schema.js';
import { createStatsEngine } from './stats-engine.js';
import { computeBetaStats, createFunnelAndDistiller } from './funnel-and-distiller.js';
import { createPromptRouter } from './prompt-router.js';
import { createCircadianMaintenanceScheduler, normalizeDailyTimeHHMM } from './maintenance-scheduler.js';
import { createAnchorDistiller } from './anchor-distiller.js';
import { createRollingAndDriftEngine } from './rolling-and-drift.js';
import { formatBeijingHHMM, formatBeijingHHMMSS } from './fingerprint.js';

export const WORLD_END_CATEGORIES = WORLD_END_DIMENSIONS;
export const WORLD_END_ITEM_STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  HYPOTHESIS: 'hypothesis',
  REVIEW: 'review',
});

export const DEFAULT_WORLD_END_CONFIG = Object.freeze({
  enabled: false,
  blindspotObserve: true,
  autoDistill: false,
  distillIntervalHours: 24,
  dailyDistillTime: '', // 可选 HH:MM；留空自动对齐 circadian 真实睡眠谷底
  driftCompareIntervalDays: 7, // 定时底色对比周期：3 天或 7 天（默认 7 天）
  anchorSystemPreamble: '', // 可选：本机自定义一次性底色深潜前置口径/软锚点（默认留空）
  anchorMaxBatchChars: 0, // 可选：手动覆盖一次性底色单批字数上限（0=自适应：AGY 50000 / 外部小模型 18000）
  blockedPartnerNames: Object.freeze([]), // 可选：额外需屏蔽的前任/朋友真实姓名列表，蒸馏与触发词强制清零
});

export const WORLD_END_FUTURE_SLOTS = Object.freeze([
  Object.freeze({ id: 'wechat_moect', slug: 'wechat_moect', label: '微信 Moect 流', shortLabel: '微信流', total: 0, recent7d: 0, status: 'planned', slot: true, jumpTarget: 'channels:qq' }),
  Object.freeze({ id: 'pc_slot', slug: 'pc_slot', label: '电脑活动', shortLabel: '电脑感知', total: 0, recent7d: 0, status: 'planned', slot: true, jumpTarget: 'channels:pc' }),
  Object.freeze({ id: 'mobile_slot', slug: 'mobile_slot', label: 'iPhone 快捷指令', shortLabel: '苹果手机', total: 0, recent7d: 0, status: 'planned', slot: true, jumpTarget: 'channels:mobile' }),
  Object.freeze({ id: 'social_ext', slug: 'social_ext', label: 'X / 抖音动态', shortLabel: 'X / 抖音', total: 0, recent7d: 0, status: 'planned', slot: true, jumpTarget: 'channels:x' }),
]);

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeWorldEndConfig(raw = {}, prev = DEFAULT_WORLD_END_CONFIG) {
  const base = (prev && typeof prev === 'object' && !Array.isArray(prev))
    ? { ...DEFAULT_WORLD_END_CONFIG, ...prev }
    : { ...DEFAULT_WORLD_END_CONFIG };
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const rawHours = src.distillIntervalHours !== undefined ? Number(src.distillIntervalHours) : Number(base.distillIntervalHours);
  const distillIntervalHours = Number.isFinite(rawHours)
    ? Math.min(168, Math.max(1, Math.round(rawHours)))
    : DEFAULT_WORLD_END_CONFIG.distillIntervalHours;
  const dailyDistillTime = src.dailyDistillTime !== undefined
    ? normalizeDailyTimeHHMM(src.dailyDistillTime)
    : normalizeDailyTimeHHMM(base.dailyDistillTime || '');
  const rawDriftDays = src.driftCompareIntervalDays !== undefined
    ? Number(src.driftCompareIntervalDays)
    : Number(base.driftCompareIntervalDays);
  const driftCompareIntervalDays = rawDriftDays === 3 ? 3 : 7;
  const anchorSystemPreamble = src.anchorSystemPreamble !== undefined
    ? String(src.anchorSystemPreamble || '').trim().slice(0, 1200)
    : String(base.anchorSystemPreamble || '').trim().slice(0, 1200);
  const rawAnchorChars = src.anchorMaxBatchChars !== undefined ? Number(src.anchorMaxBatchChars) : Number(base.anchorMaxBatchChars);
  const anchorMaxBatchChars = Number.isFinite(rawAnchorChars) && rawAnchorChars >= 4000
    ? Math.min(80_000, Math.round(rawAnchorChars))
    : 0;
  const rawBlocked = src.blockedPartnerNames !== undefined ? src.blockedPartnerNames : base.blockedPartnerNames;
  const blockedPartnerNames = Array.isArray(rawBlocked)
    ? [...new Set(rawBlocked.map((x) => String(x || '').trim().slice(0, 24)).filter((x) => x.length >= 2))].slice(0, 40)
    : [];
  return {
    enabled: src.enabled !== undefined ? src.enabled === true : base.enabled === true,
    blindspotObserve: src.blindspotObserve !== undefined ? src.blindspotObserve !== false : base.blindspotObserve !== false,
    autoDistill: src.autoDistill !== undefined ? src.autoDistill === true : base.autoDistill === true,
    distillIntervalHours,
    dailyDistillTime,
    driftCompareIntervalDays,
    anchorSystemPreamble,
    anchorMaxBatchChars,
    blockedPartnerNames,
  };
}

function makeDefaultSourceCounter() {
  return { total: 0, recentTs: [], lastAt: '—' };
}

function pruneAndDedupeTs(arr, nowMs) {
  const cutoff = nowMs - SEVEN_DAYS_MS;
  const set = new Set();
  for (const x of (Array.isArray(arr) ? arr : [])) {
    const n = Number(x);
    if (Number.isFinite(n) && n >= cutoff && n <= nowMs + 60_000) set.add(n);
  }
  return [...set].sort((a, b) => a - b).slice(-500);
}

function mapStateToUiStatus(state) {
  if (state === TRAIT_STATES.VERIFIED) return 'confirmed';
  if (state === TRAIT_STATES.PENDING_OWNER_APPROVAL) return 'pending';
  if (state === TRAIT_STATES.REVIEW_REQUIRED) return 'review';
  return 'hypothesis';
}

function formatTraitForApi(row) {
  let payload = {};
  let evidenceSources = [];
  try { payload = JSON.parse(row.payload_json || '{}') || {}; } catch {}
  try { evidenceSources = JSON.parse(row.evidence_sources || '[]') || []; } catch {}
  const beta = computeBetaStats(row.alpha_pos, row.beta_neg);
  return {
    id: row.trait_id,
    traitKey: row.trait_key,
    category: row.dimension,
    dimension: row.dimension,
    dimensionLabel: DIMENSION_META[row.dimension]?.label || row.dimension,
    subType: row.sub_type,
    scope: row.scope,
    personaId: row.persona_id || '',
    state: row.state,
    status: mapStateToUiStatus(row.state),
    tierGate: row.tier_gate,
    channelOrigin: row.channel_origin,
    layer: row.layer || 'L3_INTERACTION_PLAYBOOK',
    distillTrack: row.distill_track || 'rolling',
    relationContext: row.relation_context || 'owner_partner',
    temporalClass: row.temporal_class || 'slow_core',
    crossSourceCnt: Number(row.cross_source_cnt) || 1,
    evidenceSources: Array.isArray(evidenceSources) ? evidenceSources : [],
    validPeriod: row.valid_period || '',
    supersedesTraitId: row.supersedes_trait_id || '',
    title: row.title,
    summaryCompact: row.summary_compact,
    text: row.body_text,
    evidenceQuote: row.evidence_quote || '',
    surfaceSignals: Array.isArray(payload.surface_signals) ? payload.surface_signals : [],
    memoryAnchors: Array.isArray(payload.memory_anchors) ? payload.memory_anchors : [],
    alphaPos: Number(row.alpha_pos) || 0,
    betaNeg: Number(row.beta_neg) || 0,
    lcb20: beta.lcb20,
    rContra: beta.rContra,
    distinctPosDays: Number(row.distinct_pos_days) || 0,
    distinctPosSessions: Number(row.distinct_pos_sessions) || 0,
    distinctNegDays: Number(row.distinct_neg_days) || 0,
    cooldownUntilMs: Number(row.cooldown_until_ms) || 0,
    createdAt: Number(row.created_at_ms) || 0,
    updatedAt: Number(row.updated_at_ms) || 0,
  };
}

export function createWorldEndManager({
  stateDir = '',
  runtimeDb: providedRuntimeDb = null,
  getShadowDb = () => null,
  getMemoryRoot = () => '',
  getOwnerUin = () => '',
  getConfig = () => DEFAULT_WORLD_END_CONFIG,
  isMemorySleepEnabled = () => true,
  onRunMemorySleep = async () => {},
  getOwnerMessages = () => [],
  getGroupMessages = () => [],
  getCircadianStatus = () => null,
  getReceptivityProfile = () => null,
  getAutonomyWeakSignals = () => [],
  getWordGraphPairs = () => [],
  getPrivateSlangTerms = () => [],
  chatJsonFn = null,
  getDefaultAnchorBatchChars = null,
  getActiveRoleName = () => '',
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const ownsMemoryDb = !providedRuntimeDb;
  const runtimeDb = providedRuntimeDb || openInMemoryWorldEndDb();
  ensureWorldEndSchema(runtimeDb);

  const legacyStorePath = stateDir ? path.join(stateDir, 'world-end.json') : '';
  let sourceCounters = {
    owner_priv: makeDefaultSourceCounter(),
    group_in: makeDefaultSourceCounter(),
  };
  let telemetryTicks = 0;
  let lastDistillTime = '—';
  let lastDistillAtMs = 0;
  let lastOwnerMsgAtMs = 0;
  let distillBusy = false;

  // 轻量元数据落盘在 world_end_watermarks(pipeline_name='owner_world_end').meta_json 中，消灭零散 JSON 重复写
  function pushAuditLog(tag, text, tone = '', traitId = '') {
    const cleanText = cleanStr(text, 140);
    if (!cleanText) return;
    try {
      runtimeDb.prepare(`
        INSERT INTO world_end_audit_log (ts_ms, tag, tone, trait_id, text)
        VALUES (?, ?, ?, ?, ?)
      `).run(now(), cleanStr(tag, 16) || '蒸馏', ['is-p', 'is-a', ''].includes(tone) ? tone : '', cleanStr(traitId, 64), cleanText);
      runtimeDb.prepare(`
        DELETE FROM world_end_audit_log
        WHERE id NOT IN (SELECT id FROM world_end_audit_log ORDER BY id DESC LIMIT 40)
      `).run();
    } catch {}
  }

  let promptRouter = null;
  let funnel = null;
  let softLiveContextProvider = () => '';
  let perceptionSnapshotProvider = () => null;
  let sameDayDouyinProvider = () => [];
  let driftHookCallback = null;
  let moodShiftCallback = null;
  const statsEngine = createStatsEngine({ runtimeDb, getCircadianStatus, now });

  function onSlowCoreChanged(reason = '') {
    const wm = funnel.getWatermark('owner_world_end');
    const nextVer = (Number(wm.slow_core_version) || 0) + 1;
    funnel.updateWatermark('owner_world_end', { slow_core_version: nextVer });
    promptRouter?.invalidateSlowCoreCache?.();
    promptRouter?.rebuildCompiledSignals?.();
    // 同步单向投影至 profiles_l3（仅当通电时更新）
    if (isEnabled()) {
      try { funnel.projectOwnerToProfilesL3({ nowMs: now() }); } catch {}
    }
    log?.(`[world-end-v3] Slow Core 升级至 v${nextVer} (${reason})`);
  }

  funnel = createFunnelAndDistiller({
    runtimeDb,
    getShadowDb,
    getMemoryRoot,
    getOwnerUin,
    getCircadianStatus,
    getActiveRoleName,
    getAutonomyWeakSignals,
    getWordGraphPairs,
    getPrivateSlangTerms,
    chatJsonFn,
    onSlowCoreChanged,
    pushAuditLog,
    now,
    log,
  });

  const anchorDistiller = createAnchorDistiller({
    runtimeDb,
    getShadowDb,
    getCircadianStatus,
    getConfig: () => normalizeWorldEndConfig(getConfig()),
    getDefaultBatchChars: typeof getDefaultAnchorBatchChars === 'function' ? getDefaultAnchorBatchChars : undefined,
    getFunnel: () => funnel,
    chatJsonFn,
    onSlowCoreChanged,
    pushAuditLog,
    now,
    log,
  });

  const rollingAndDrift = createRollingAndDriftEngine({
    runtimeDb,
    getShadowDb,
    getCircadianStatus,
    getStatsEngine: () => statsEngine,
    getConfig: () => normalizeWorldEndConfig(getConfig()),
    chatJsonFn,
    onDriftHookCandidate: (payload) => {
      try { driftHookCallback?.(payload); } catch {}
    },
    pushAuditLog,
    now,
    log,
  });

  promptRouter = createPromptRouter({
    runtimeDb,
    getConfig: () => normalizeWorldEndConfig(getConfig()),
    getActiveRoleName,
    getCircadianStatus,
    getStatsEngine: () => statsEngine,
    getFunnel: () => funnel,
    getAnchorDistiller: () => anchorDistiller,
    getRollingAndDrift: () => rollingAndDrift,
    getSoftLiveContextForPrompt: (tsMs) => {
      try { return softLiveContextProvider?.(tsMs) || ''; } catch { return ''; }
    },
    now,
  });

  // 加载持久化元数据（计数与时间）
  function loadMeta() {
    try {
      const wm = funnel.getWatermark('owner_world_end');
      const meta = JSON.parse(wm.meta_json || '{}');
      if (meta && typeof meta === 'object') {
        const nowMs = now();
        for (const k of ['owner_priv', 'group_in']) {
          if (meta.sourceCounters?.[k]) {
            sourceCounters[k] = {
              total: Math.max(0, Math.round(Number(meta.sourceCounters[k].total) || 0)),
              recentTs: pruneAndDedupeTs(meta.sourceCounters[k].recentTs, nowMs),
              lastAt: cleanStr(meta.sourceCounters[k].lastAt, 20) || '—',
            };
          }
        }
        telemetryTicks = Math.max(0, Math.round(Number(meta.telemetryTicks) || 0));
        if (typeof meta.lastDistillTime === 'string' && meta.lastDistillTime) lastDistillTime = meta.lastDistillTime;
        lastDistillAtMs = Math.max(0, Number(wm.last_distilled_ts_ms) || Number(meta.lastDistillAtMs) || 0);
      }
    } catch {}
    promptRouter.rebuildCompiledSignals();
  }

  function saveNow() {
    try {
      statsEngine.flushPendingTurn({ persistSnapshot: false });
      const wm = funnel.getWatermark('owner_world_end');
      const curMeta = (() => { try { return JSON.parse(wm.meta_json || '{}') || {}; } catch { return {}; } })();
      funnel.updateWatermark('owner_world_end', {
        meta_json: JSON.stringify({
          ...curMeta,
          sourceCounters,
          telemetryTicks,
          lastDistillTime,
          lastDistillAtMs,
        }),
      });
    } catch (err) {
      log?.(`[world-end-v2] 保存元数据失败: ${err?.message ?? err}`);
    }
  }

  loadMeta();

  function isEnabled() {
    return normalizeWorldEndConfig(getConfig()).enabled === true;
  }

  /**
   * 0-Token 入站观测：总开关断电时物理 0 采集；通电时更新 Burst-Turn 统计 + 3~5 轮轨迹反馈。
   */
  function observeIncomingMessage({ isOwner = false, isGroup = false, text = '', ts = now(), platform = 'qq' } = {}) {
    if (!isEnabled()) return { observed: false, reason: 'powered_off' };
    const cleanText = cleanStr(text, 240);
    if (!cleanText || cleanText.startsWith('/')) return { observed: false, reason: 'empty' };
    const tsMs = Number(ts) || now();
    const bucketKey = isGroup ? 'group_in' : (isOwner ? 'owner_priv' : '');
    if (!bucketKey) return { observed: false, reason: 'ignored_scope' };

    const counter = sourceCounters[bucketKey];
    counter.total += 1;
    counter.recentTs = pruneAndDedupeTs([...counter.recentTs, tsMs], tsMs);
    counter.lastAt = formatBeijingHHMM(tsMs);
    telemetryTicks += 1;

    let statsRes = null;
    let feedbackRes = null;
    let moodShift = null;
    if (!isGroup && isOwner) {
      lastOwnerMsgAtMs = Math.max(lastOwnerMsgAtMs, tsMs);
      statsRes = statsEngine.observeOwnerMessage({ text: cleanText, ts: tsMs, channelForm: platform || 'qq' });
      feedbackRes = promptRouter.observeTrajectoryReply({ text: cleanText, ts: tsMs });
      moodShift = statsEngine.detectMoodShiftSignals(cleanText, { nowMs: tsMs });
      if (moodShift?.shifted && typeof moodShiftCallback === 'function') {
        try { moodShiftCallback({ ...moodShift, text: cleanText, tsMs }); } catch {}
      }
    }
    if (counter.total === 1 || counter.total % 20 === 0) {
      pushAuditLog(isGroup ? '群聊' : '私聊', `累计观测 ${counter.total} 条${isGroup ? '群聊' : '主人私聊'}样本`, '');
      saveNow();
    }
    return { observed: true, bucket: bucketKey, stats: statsRes, feedback: feedbackRes, moodShift };
  }

  function observeCompanionReply({ isOwnerPrivate = false, text = '', ts = now() } = {}) {
    if (!isEnabled() || !isOwnerPrivate) return { flushed: null };
    return statsEngine.observeCompanionReply({ text, ts });
  }

  /**
   * 增量蒸馏入口：
   * - 断电严格拒绝；
   * - 先 0-Token flush 刷新生命体征仪；
   * - 若提供了 shadowDb 则按水位线增量消费双人因果切片，否则兼容使用 getOwnerMessages()（单测场景）；
   * - 新增不足门槛时不覆写长期基线、不重复调用副模型！
   */
  async function runDistillation({
    trigger = 'manual',
    forceBatch = false,
    replayMode = false,
    includeDriftIfDue = true,
    forceDrift = false,
  } = {}) {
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
      statsEngine.flushPendingTurn({ persistSnapshot: true });
      funnel.sweepDecayAll(nowMs);

      const shadowDb = getShadowDb?.();
      let explicitRows = null;
      if (!shadowDb) {
        // 兼容无 shadowDb 的隔离单测：将 getOwnerMessages 注入为有序消息
        const fallbackMsgs = (await Promise.resolve(getOwnerMessages?.() || []))
          .filter((m) => m && cleanStr(m.plain ?? m.text ?? '', 200));
        const wmId = Number(funnel.getWatermark('owner_world_end').last_raw_msg_id) || 0;
        explicitRows = fallbackMsgs.map((m, idx) => ({
          id: Number(m.id) || (wmId + idx + 1),
          ts_ms: Number(m.ts ?? m.time) || (nowMs - (fallbackMsgs.length - idx) * 60_000),
          is_self: (m.isSelf || m.is_self) ? 1 : 0,
          is_owner: (m.isSelf || m.is_self) ? 0 : 1,
          text: m.plain ?? m.text ?? '',
          platform: 'qq',
        }));
        if (explicitRows.length > 0 && statsEngine.getVitalSignsSnapshot({ nowMs }).vitals.effectiveTurns === 0) {
          statsEngine.replayHistoricalMessages(explicitRows, { reset: false });
        }
      }

      const distRes = replayMode
        ? await funnel.runIncrementalDistillation({
            trigger,
            explicitRows,
            forceBatch: forceBatch || (!shadowDb && Boolean(explicitRows?.length)),
            replayMode: true,
            nowMs,
          })
        : await rollingAndDrift.runDailyPanoramaDistillation({
            trigger,
            explicitRows,
            forceBatch: forceBatch || (!shadowDb && Boolean(explicitRows?.length)),
            includeDriftIfDue: Boolean(includeDriftIfDue),
            forceDrift: Boolean(forceDrift),
            funnel,
            sameDayDouyinSamples: (() => { try { return sameDayDouyinProvider?.(nowMs) || []; } catch { return []; } })(),
            weakSignals: getAutonomyWeakSignals?.() || [],
            wgPairs: getWordGraphPairs?.() || [],
            privSlang: getPrivateSlangTerms?.() || [],
            nowMs,
          });

      const circ = getCircadianStatus?.(nowMs) || null;
      const rec = getReceptivityProfile?.() || null;
      const traitStats = getTraitCounts();
      const vitalsSnap = statsEngine.getVitalSignsSnapshot({ circadian: circ, receptivity: rec, traitStats, nowMs });

      const deltaTicks = Math.max(2, Math.min(36, (distRes.deltaOwnerMsgs || 0) + (distRes.addedCount || 0) * 6 + (distRes.todosAdded || 0) * 4 + 2));
      telemetryTicks += deltaTicks;
      lastDistillTime = formatBeijingHHMM(nowMs);
      lastDistillAtMs = nowMs;
      promptRouter.rebuildCompiledSignals();
      if (distRes.addedCount > 0 || distRes.updatedCount > 0) {
        try { funnel.projectOwnerToProfilesL3({ nowMs }); } catch {}
      }
      saveNow();

      return {
        ok: true,
        mode: distRes.mode || 'panorama',
        deltaTicks,
        addedCount: distRes.addedCount || 0,
        updatedCount: distRes.updatedCount || 0,
        todosAdded: distRes.todosAdded || 0,
        todosCompleted: distRes.todosCompleted || 0,
        journal: distRes.journal || null,
        driftReport: distRes.driftReport || null,
        sourcesIncluded: distRes.sourcesIncluded || [],
        llmCalled: Boolean(distRes.llmCalled),
        skippedByWatermark: Boolean(distRes.skippedByWatermark),
        summary: distRes.summary,
        lastDistillTime,
        fingerprint: vitalsSnap.fingerprint,
        vitals: vitalsSnap.vitals,
      };
    } finally {
      distillBusy = false;
    }
  }

  /**
   * 存量历史一键无损重塑（备份旧 world-end.json + 0-Token 重放全量 raw_history + 3 批次高信噪比双人因果蒸馏）
   */
  async function runHistoricalMigrationReplay({ backupLegacyJson = true, runLlmBatches = true, maxBatches = 3 } = {}) {
    const nowMs = now();
    let backupPath = '';
    if (backupLegacyJson && legacyStorePath && fs.existsSync(legacyStorePath)) {
      const existingBackups = fs.readdirSync(path.dirname(legacyStorePath))
        .filter((f) => f.startsWith(`${path.basename(legacyStorePath)}.v1-backup-`))
        .sort();
      if (existingBackups.length > 0) {
        backupPath = path.join(path.dirname(legacyStorePath), existingBackups[existingBackups.length - 1]);
      } else {
        backupPath = `${legacyStorePath}.v1-backup-${nowMs}.json`;
        try { fs.copyFileSync(legacyStorePath, backupPath); } catch {}
      }
    }

    const shadowDb = getShadowDb?.();
    if (!shadowDb) return { ok: false, error: 'shadowDb 尚未就绪，无法回放 raw_history' };

    const allRows = shadowDb.prepare(`
      SELECT id, ts_ms, sender_id, sender_name, is_self, is_owner, platform, text
      FROM raw_history
      WHERE scope = 'owner_private'
      ORDER BY ts_ms ASC, id ASC
    `).all();

    // 1) 0-Token 全量重塑统计底座（瞬间还原真实分位数、气泡连发与习惯基线）
    const replayStat = statsEngine.replayHistoricalMessages(allRows, { reset: true });
    const maxId = allRows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
    const ownerMsgsCount = allRows.filter((r) => Number(r.is_self) !== 1).length;
    sourceCounters.owner_priv.total = Math.max(sourceCounters.owner_priv.total, ownerMsgsCount);
    sourceCounters.owner_priv.recentTs = pruneAndDedupeTs(
      allRows.filter((r) => Number(r.is_self) !== 1).map((r) => Number(r.ts_ms) || 0),
      nowMs,
    );
    sourceCounters.owner_priv.lastAt = formatBeijingHHMM(nowMs);

    // 2) 分层 3 批次高信噪比双人因果蒸馏（覆盖历史早期/中期/近期跨多周上下文）
    const batchResults = [];
    if (runLlmBatches && typeof chatJsonFn === 'function' && allRows.length >= 6) {
      const batchNum = Math.min(maxBatches, Math.max(1, Math.min(3, Math.ceil(allRows.length / 80))));
      const chunkSize = Math.ceil(allRows.length / batchNum);
      for (let b = 0; b < batchNum; b += 1) {
        const slice = allRows.slice(b * chunkSize, (b + 1) * chunkSize);
        if (!slice.length) continue;
        try {
          const r = await funnel.runIncrementalDistillation({
            trigger: 'migration',
            explicitRows: slice,
            forceBatch: true,
            replayMode: true,
            nowMs,
          });
          batchResults.push(r);
        } catch (err) {
          batchResults.push({ ok: false, error: err?.message ?? String(err) });
        }
      }
    }

    // 对齐水位线到存量尾主键（若显式要求 LLM 批次且全部失败，则保留旧水位线方便重试，不静默吞错）
    const llmRequested = Boolean(runLlmBatches && typeof chatJsonFn === 'function' && allRows.length >= 6);
    const anyLlmOk = batchResults.some((b) => b && b.ok !== false);
    if (!llmRequested || anyLlmOk) {
      funnel.updateWatermark('owner_world_end', {
        last_raw_msg_id: maxId,
        last_distilled_ts_ms: nowMs,
        consecutive_failures: 0,
        next_retry_at_ms: 0,
      });
    }
    promptRouter.rebuildCompiledSignals();
    let projRes = null;
    if (isEnabled()) {
      projRes = funnel.projectOwnerToProfilesL3({ nowMs });
    }
    lastDistillTime = formatBeijingHHMM(nowMs);
    lastDistillAtMs = nowMs;
    saveNow();

    return {
      ok: !llmRequested || anyLlmOk,
      backupPath,
      replayedTotalRows: allRows.length,
      replayedOwnerMsgs: replayStat.ownerMsgs,
      replayedOwnerTurns: replayStat.ownerTurns,
      snapshot: replayStat.snapshot,
      batchResults,
      projectedL3: projRes,
      lastRawMsgId: (!llmRequested || anyLlmOk) ? maxId : (funnel.getWatermark('owner_world_end')?.last_raw_msg_id || 0),
    };
  }

  function getTraitCounts() {
    const rows = runtimeDb.prepare('SELECT state, COUNT(*) AS c FROM world_end_traits GROUP BY state').all();
    const by = Object.fromEntries(rows.map((r) => [r.state, Number(r.c) || 0]));
    const tombstones = Number(runtimeDb.prepare('SELECT COUNT(*) AS c FROM world_end_tombstones').get()?.c) || 0;
    return {
      verified: by.VERIFIED || 0,
      pending: by.PENDING_OWNER_APPROVAL || 0,
      review: by.REVIEW_REQUIRED || 0,
      hypothesis: (by.HYPOTHESIS || 0) + (by.OBSERVATION || 0),
      decayed: by.DECAYED || 0,
      tombstones,
    };
  }

  function addProfileItem(opts = {}) {
    const res = funnel.addManualTrait(opts);
    if (!res.ok) return res;
    telemetryTicks += 3;
    saveNow();
    return { ok: true, item: formatTraitForApi(res.trait) };
  }

  function updateProfileItem({ id = '', status, title, text } = {}) {
    const res = funnel.editTrait(String(id || '').trim(), { status, title, text });
    if (!res.ok) return res;
    saveNow();
    return { ok: true, item: formatTraitForApi(res.trait) };
  }

  function deleteProfileItem({ id = '', reason = 'owner_deleted' } = {}) {
    const res = funnel.deleteOrRejectToTombstone(String(id || '').trim(), { reason });
    if (!res.ok) return res;
    saveNow();
    return { ok: true, tombstoneId: res.tombstoneId };
  }

  function listTombstones() {
    return runtimeDb.prepare('SELECT * FROM world_end_tombstones ORDER BY rejected_at_ms DESC LIMIT 60').all().map((t) => ({
      id: t.tombstone_id,
      traitKey: t.trait_key,
      dimension: t.dimension,
      dimensionLabel: DIMENSION_META[t.dimension]?.label || t.dimension,
      title: t.rejected_title,
      summary: t.rejected_summary,
      rejectedAt: Number(t.rejected_at_ms) || 0,
      cooldownUntilMs: Number(t.cooldown_until_ms) || 0,
      postCooldownBioDays: Number(t.post_cooldown_bio_days) || 0,
    }));
  }

  function removeTombstone(tombstoneId) {
    return funnel.removeTombstone(tombstoneId);
  }

  /**
   * 双轨 Prompt 装配接口（供 wake-prompt-and-scheduler.js 在 Client-LS 持久会话与外部 API 下精准使用）
   */
  function buildDualTrackPromptPayload({
    isOwnerPrivate = false,
    isGroup = false,
    activeRoleName = '',
    latestText = '',
    turnSeq = 0,
    lastSlowCoreVersion = -1,
    nowMs = now(),
  } = {}) {
    if (isOwnerPrivate !== true || isGroup === true || !isEnabled()) {
      return { slowCoreText: '', slowCoreVersion: 0, slowCoreChanged: false, turnIntuitionText: '', memoryAnchorKeywords: [], regime: 'R1_CASUAL_BURST' };
    }
    const core = promptRouter.buildCompactSlowCore({ isOwnerPrivate: true, isGroup: false, activeRoleName });
    const coreChanged = Boolean(core.text && core.version !== Number(lastSlowCoreVersion));
    const routed = promptRouter.routeContextualActivation({
      isOwnerPrivate: true,
      isGroup: false,
      latestText,
      activeRoleName,
      turnSeq,
      nowMs,
    });
    return {
      slowCoreText: core.text,
      slowCoreVersion: core.version,
      slowCoreHash: core.hash,
      slowCoreChanged: coreChanged,
      turnIntuitionText: routed.text,
      activatedTraits: routed.activatedTraits,
      memoryAnchorKeywords: routed.memoryAnchorKeywords,
      regime: routed.regime,
    };
  }

  /**
   * 兼容旧单块注入签名（默认组合 Zone B 慢核 + Zone D 瞬态提醒；非主人私聊严格返回空串）
   */
  function buildOwnerPrivatePromptInjection({ isOwnerPrivate = false, isGroup = false, activeRoleName = '', latestText = '', turnSeq = 0, maxChars = 460 } = {}) {
    if (isOwnerPrivate !== true || isGroup === true || !isEnabled()) return '';
    const dual = buildDualTrackPromptPayload({ isOwnerPrivate: true, isGroup: false, activeRoleName, latestText, turnSeq });
    const combined = [dual.slowCoreText, dual.turnIntuitionText].filter(Boolean).join('\n');
    return combined ? combined.slice(0, Math.max(220, Number(maxChars) || 460)) : '';
  }

  function getStateSnapshot({ activeRole = '', groupStyleManager = null, slangEntries = [], groupStyleConfig = null, receptivity = null } = {}) {
    const cfg = normalizeWorldEndConfig(getConfig());
    const nowMs = now();
    const circ = getCircadianStatus?.(nowMs) || null;
    const rec = receptivity || getReceptivityProfile?.() || null;
    const traitStats = getTraitCounts();
    const vitalsSnap = statsEngine.getVitalSignsSnapshot({ circadian: circ, receptivity: rec, traitStats, nowMs });

    const gsStats = groupStyleManager?.getStats?.() || { pending: 0, approved: 0, rejected: 0 };
    const slList = Array.isArray(slangEntries) ? slangEntries : [];
    const confirmedSlang = slList.filter((e) => e && e.status === 'confirmed');
    const candSlang = slList.filter((e) => e && e.status === 'candidate');
    const ownerRecent7d = pruneAndDedupeTs(sourceCounters.owner_priv.recentTs, nowMs).length;
    const groupRecent7d = pruneAndDedupeTs(sourceCounters.group_in.recentTs, nowMs).length;

    const visibleTraits = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE state IN ('VERIFIED','PENDING_OWNER_APPROVAL','REVIEW_REQUIRED','HYPOTHESIS','OBSERVATION')
      ORDER BY CASE state
        WHEN 'PENDING_OWNER_APPROVAL' THEN 1
        WHEN 'REVIEW_REQUIRED' THEN 2
        WHEN 'VERIFIED' THEN 3
        ELSE 4
      END, updated_at_ms DESC
      LIMIT 120
    `).all().map(formatTraitForApi);

    const recentLogs = runtimeDb.prepare(`
      SELECT ts_ms, tag, tone, text FROM world_end_audit_log ORDER BY id DESC LIMIT 12
    `).all().map((l) => ({
      ts: formatBeijingHHMMSS(l.ts_ms),
      tag: l.tag,
      text: l.text,
      tone: l.tone || '',
    }));

    const wm = funnel.getWatermark('owner_world_end');
    const extSources = rollingAndDrift.listExternalSources();
    const decoders = anchorDistiller.listDecoders();
    const todos = rollingAndDrift.listTodos();
    const moodJournal = rollingAndDrift.listMoodJournal({ limit: 30 });
    const driftReports = rollingAndDrift.listDriftReports({ limit: 10 });
    const anchorJob = anchorDistiller.getStatus();
    const deviceUsageSummary = rollingAndDrift.getDeviceUsageSummary({ days: 7, nowMs });
    const percSnap = (() => { try { return perceptionSnapshotProvider?.() || null; } catch { return null; } })();

    const wxSources = extSources.filter((s) => s.provider === 'wechat_moect');
    const wxTotal = wxSources.reduce((acc, s) => acc + (Number(s.storedEvents) || 0), 0);
    const wxActive = wxSources.some((s) => s.enabled);

    const socialSources = extSources.filter((s) => s.provider === 'x_archive' || s.provider === 'x_live' || s.provider === 'douyin_personal');
    const socialTotal = socialSources.reduce((acc, s) => acc + (Number(s.storedEvents) || 0), 0);
    const socialActive = socialSources.some((s) => s.enabled);

    const pcActive = Boolean(percSnap?.pc?.enabled);
    const mobileActive = Boolean(percSnap?.mobile?.enabled || percSnap?.mobile?.lastEventAtMs);

    const dynamicSlots = [
      {
        id: 'wechat_moect',
        slug: 'wechat_moect',
        label: '微信 Moect 流',
        shortLabel: '微信流',
        total: wxTotal,
        recent7d: wxSources.length,
        lastAt: wxActive ? `${wxSources.length} 份源 · C级` : '未接入',
        status: wxActive ? 'active' : 'planned',
        slot: !wxActive,
        jumpTarget: 'channels:qq',
      },
      {
        id: 'pc_slot',
        slug: 'pc_slot',
        label: '电脑活动',
        shortLabel: '电脑感知',
        total: deviceUsageSummary.pcTotalMin,
        recent7d: deviceUsageSummary.pcTotalMin,
        lastAt: pcActive ? (percSnap?.pc?.privacyBlocked ? '隐私遮蔽中' : (percSnap?.pc?.category || '感知中')) : '未开启',
        status: pcActive ? 'active' : 'planned',
        slot: !pcActive,
        jumpTarget: 'channels:pc',
      },
      {
        id: 'mobile_slot',
        slug: 'mobile_slot',
        label: 'iPhone 快捷指令',
        shortLabel: '苹果手机',
        total: deviceUsageSummary.mobileTotalMin,
        recent7d: deviceUsageSummary.mobileTotalMin,
        lastAt: mobileActive ? (percSnap?.mobile?.activeApp || '已连线') : '未接入',
        status: mobileActive ? 'active' : 'planned',
        slot: !mobileActive,
        jumpTarget: 'channels:mobile',
      },
      {
        id: 'social_ext',
        slug: 'social_ext',
        label: 'X / 抖音动态',
        shortLabel: 'X / 抖音',
        total: socialTotal,
        recent7d: socialSources.length,
        lastAt: socialActive ? `${socialSources.length} 个通道` : '未接入',
        status: socialActive ? 'active' : 'planned',
        slot: !socialActive,
        jumpTarget: 'channels:x',
      },
    ];

    const pendingDecoders = decoders.filter((d) => d.state === 'PENDING_OWNER_APPROVAL').length;

    return {
      ok: true,
      engineVersion: '3.0',
      activeRole: cleanStr(activeRole || getActiveRoleName?.() || '默认角色', 32),
      config: cfg,
      lastDistillTime,
      fingerprint: vitalsSnap.fingerprint,
      vitals: vitalsSnap.vitals,
      watermark: {
        lastRawMsgId: Number(wm.last_raw_msg_id) || 0,
        slowCoreVersion: Number(wm.slow_core_version) || 0,
        lastBioDayRan: wm.last_bio_day_ran || '',
      },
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
      futureSlots: dynamicSlots,
      externalSources: extSources,
      anchorJob,
      decoders,
      todos,
      moodJournal,
      driftReports,
      deviceUsageSummary,
      ownerProfile: visibleTraits,
      tombstones: listTombstones(),
      recentLogs,
      stats: {
        telemetryTicks,
        groupAutoLearn: groupStyleConfig?.autoLearn === true,
        groupStylesApproved: Number(gsStats.approved) || 0,
        groupStylesPending: Number(gsStats.pending) || 0,
        slangConfirmed: confirmedSlang.length,
        slangCandidate: candSlang.length,
        slangUnderstandOnly: confirmedSlang.filter((e) => e.usageMode !== 'can_use').length,
        slangCanUse: confirmedSlang.filter((e) => e.usageMode === 'can_use').length,
        openTodos: todos.filter((t) => t.status === 'open').length,
        verifiedDecoders: decoders.filter((d) => d.state === 'VERIFIED').length,
        pendingDecoders,
        ...traitStats,
      },
    };
  }

  // Windows 三保险统一作息维护调度器（统一调度每日全景联合蒸馏 + 到期自动 3/7天对比 + 记忆 V3 夜间整理）
  const maintenanceScheduler = createCircadianMaintenanceScheduler({
    getWorldEndConfig: () => normalizeWorldEndConfig(getConfig()),
    isMemorySleepEnabled,
    getCircadianStatus,
    getLastOwnerMsgAtMs: () => lastOwnerMsgAtMs,
    getLastRunKey: (name) => funnel.getWatermark(name).last_bio_day_ran || '',
    setLastRunKey: (name, key, ts) => funnel.updateWatermark(name, { last_bio_day_ran: key, last_distilled_ts_ms: ts }),
    onRunWorldEndDistill: ({ trigger }) => runDistillation({ trigger, includeDriftIfDue: true }),
    onRunMemorySleep,
    now,
    log,
  });

  function syncAutoDistillTimer() {
    maintenanceScheduler.start(5 * 60_000);
  }

  function stopAutoDistillTimer() {
    maintenanceScheduler.stop();
    saveNow();
    if (ownsMemoryDb) {
      try { runtimeDb.close(); } catch {}
    }
  }

  return {
    isEnabled,
    observeIncomingMessage,
    observeCompanionReply,
    runDistillation,
    runHistoricalMigrationReplay,
    addProfileItem,
    updateProfileItem,
    deleteProfileItem,
    listTombstones,
    removeTombstone,
    buildDualTrackPromptPayload,
    buildOwnerPrivatePromptInjection,
    getStateSnapshot,
    pushLog: pushAuditLog,
    syncAutoDistillTimer,
    stopAutoDistillTimer,
    saveNow,
    projectOwnerToProfilesL3: (opts) => funnel.projectOwnerToProfilesL3(opts),
    // v3.0 三轨与外部源能力出口
    sources: {
      list: (opts) => rollingAndDrift.listExternalSources(opts),
      get: (id) => rollingAndDrift.getExternalSource(id),
      create: (opts) => rollingAndDrift.createExternalSource(opts),
      update: (id, patch) => rollingAndDrift.updateExternalSource(id, patch),
      remove: (id) => rollingAndDrift.deleteExternalSource(id),
      sync: (id, opts) => rollingAndDrift.syncExternalSource(id, opts),
      registerSyncHandler: (provider, fn) => rollingAndDrift.registerSourceSyncHandler(provider, fn),
    },
    anchor: {
      getStatus: () => anchorDistiller.getStatus(),
      start: (opts) => anchorDistiller.startJob(opts),
      pause: () => anchorDistiller.pauseJob(),
      resume: (opts) => anchorDistiller.resumeJob(opts),
      listDecoders: (opts) => anchorDistiller.listDecoders(opts),
      updateDecoder: (id, patch) => anchorDistiller.updateDecoder(id, patch),
      deleteDecoder: (id) => anchorDistiller.deleteDecoder(id),
    },
    rolling: {
      run: (opts) => rollingAndDrift.runRollingIncremental(opts),
      listTodos: (opts) => rollingAndDrift.listTodos(opts),
      addTodo: (opts) => rollingAndDrift.addTodo(opts),
      updateTodo: (id, patch) => rollingAndDrift.updateTodo(id, patch),
      deleteTodo: (id) => rollingAndDrift.deleteTodo(id),
      listMoodJournal: (opts) => rollingAndDrift.listMoodJournal(opts),
      upsertMoodJournal: (opts) => rollingAndDrift.upsertMoodJournalEntry(opts),
      recordDeviceUsageHourly: (opts) => rollingAndDrift.recordDeviceUsageHourly(opts),
      getDeviceUsageSummary: (opts) => rollingAndDrift.getDeviceUsageSummary(opts),
    },
    drift: {
      listReports: (opts) => rollingAndDrift.listDriftReports(opts),
      getLatestReport: () => rollingAndDrift.getLatestDriftReport(),
      runCompare: (opts) => rollingAndDrift.runDriftComparison(opts),
      shouldAutoRun: (opts) => rollingAndDrift.shouldAutoRunDriftCompare(opts),
    },
    setSoftLiveContextProvider(fn) {
      if (typeof fn === 'function') softLiveContextProvider = fn;
    },
    setPerceptionSnapshotProvider(fn) {
      if (typeof fn === 'function') perceptionSnapshotProvider = fn;
    },
    setSameDayDouyinProvider(fn) {
      if (typeof fn === 'function') sameDayDouyinProvider = fn;
    },
    setDriftHookCallback(fn) {
      if (typeof fn === 'function') driftHookCallback = fn;
    },
    setMoodShiftCallback(fn) {
      if (typeof fn === 'function') moodShiftCallback = fn;
    },
    cadence: {
      exportUsers: () => statsEngine.exportCadenceUsers(),
      saveUsers: (u) => statsEngine.saveCadenceUsers(u),
    },
    matchEmotionDecoders: (txt) => statsEngine.matchEmotionDecoders(txt),
    detectMoodShiftSignals: (txt, opts) => statsEngine.detectMoodShiftSignals(txt, opts),
    getRecentMoodShiftRecord: (maxAgeMs, ts) => statsEngine.getRecentMoodShiftRecord(maxAgeMs, ts),
    maintenanceScheduler,
    // 供深度单测直访内部纯子引擎
    _internals: { runtimeDb, statsEngine, funnel, promptRouter, anchorDistiller, rollingAndDrift },
  };
}
