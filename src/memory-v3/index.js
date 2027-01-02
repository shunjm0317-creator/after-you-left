/**
 * Memory V3 统一记忆引擎门面 + 现役 sqliteMemory 全量向后兼容适配器 (src/memory-v3/index.js)
 *
 * 架构特性：
 * - 纯文本唯一真源目录 (<DATA_DIR>/memory-store/) + 双 SQLite (.shadow/index.sqlite + .state/runtime.sqlite)
 * - 首次启动自动一次性无损迁移旧 state/memory-v2.sqlite & shared-memory.json（旧文件原样冷备）
 * - 热路径 0 LLM：当日热区 HOT + 滚动事件线 + 三路混合 RRF (BM25 + 内存向量 + 1/2/3跳 PPR) + 20m 冷却 + 白盒 Trace
 * - 动态作息感知引擎（真实醒来锚点 + 12h 清醒硬护栏 + 14 天活跃直方图 + 修复 Borbély 精力死锁）
 * - 完整向后兼容旧版 createSqliteMemoryEngine 返回的全部方法与数据结构。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  alignSelfRoleName,
  atomicWriteFileSync,
  clipAtSentenceBoundary,
  detectPrivacyFlag,
  estTokens,
  isSafeForGroupSoftSandbox,
  normalizePhysicalScope,
  oneLine,
  readTextSafe,
  sanitizeForDisk,
  scopeToSlug,
  sha256Hex,
  toBeijingDateParts,
} from './fs-safe.js';
import {
  buildFtsTokenString,
  buildQueryTerms,
  float32ToBlob,
} from './tokenizer.js';
import { openDualDatabases, withImmediateTx } from './dual-db.js';
import {
  ensureMemoryStoreDirs,
  rebuildShadowIndexFromDisk,
  resolveCardDiskPath,
  writeCardToDiskAndShadow,
  writeDiaryEntryToDiskAndShadow,
  writeLedgerJsonMd,
  writeProfileToDiskAndShadow,
} from './store-markdown.js';
import { getGraphHops, rebuildGraphEdges } from './graph-ppr.js';
import {
  getEmbeddingCircuitState,
  inheritSessionCooldowns,
  recallOwnerSoftContextForGroup,
  recallPublicMemeL2,
  recallUnified,
  recordEmbeddingCircuitResult,
} from './retrieval.js';
import {
  addTombstone,
  getSessionHandoff,
  getTodayTimelineDigest,
  ingestHotEvent,
  isNoiseForMemoryLine,
  matchesTombstone,
  promoteHotChunkToL1,
  proposeL0Candidate,
  rollbackDistillBatch,
  rollbackDistillOp,
  runAutoDreamDistillation,
  runWeeklyExperienceDigest,
  saveSessionHandoff,
  summarizeHotExcerptToCardBody,
  synthesizeDailyDiaryIfNeeded,
  upsertFactWithEvolution,
} from './dream-and-distill.js';
import { createCircadianEngine } from './circadian-engine.js';
import { migrateLegacyMemoryIfNeeded } from './legacy-migrator.js';
import {
  computeNextSpecialDayOccurrence,
  describeSpecialDayCountdown,
  extractSpecialDaysFromText,
  getUpcomingMajorFestival,
} from '../lunar-days.js';
import { normalizeAffectionConfig, resolveAffectionStage as getAffectionStage } from '../affection-system.js';
import { extractPromisesFromText, extractSelfFactsFromReply, matchCompletedPromises } from '../cat-memory-v20.js';
import { formatV3CardByClarity, touchRecalledCardsV3 } from './clarity-and-warmth.js';
import {
  collectSessionRetractions,
  commitBotSelfMemory as commitBotSelfMemoryCore,
  renderRetractionNotice,
} from './retraction-and-self-write.js';
import {
  consolidateMemberProfileWithLlm,
  runSleepLlmDistillation,
} from './sleep-llm-distiller.js';
import {
  applyExplicitScriptOverride,
  applyRelationalScriptSignals,
  applyRelationalSoftDrift,
  buildPrivateLorePromptBlock,
  formatRelationalScriptHint,
  listPrivateLore,
  observeHumanLoreMention,
  observeLoreReaction,
  recordLoreSeed,
} from './relational-and-lore.js';
import { queryTopAnchorTitles } from './handoff-card.js';

export function createMemoryV3Engine({
  dataDir,
  stateDir = '',
  memoryRoot = '',
  affectionConfig = {},
  getOwnerQq = () => '',
  getOwnerWechatId = () => '',
  getRoleName = () => '',
  getMoodState = () => null,
  log = () => {},
} = {}) {
  const baseDataDir = dataDir || (stateDir ? path.dirname(stateDir) : process.cwd());
  const rootDir = memoryRoot || path.join(baseDataDir, 'memory-store');
  ensureMemoryStoreDirs(rootDir);

  const dual = openDualDatabases(rootDir);
  const { shadowDb, runtimeDb, shadowPath, runtimePath } = dual;

  let affCfg = normalizeAffectionConfig(affectionConfig);
  const circadian = createCircadianEngine(runtimeDb, { log });

  // 首次启动执行一次性无损迁移（幂等）
  const migrationResult = migrateLegacyMemoryIfNeeded({
    dataDir: baseDataDir,
    memoryRoot: rootDir,
    shadowDb,
    runtimeDb,
    ownerQq: getOwnerQq(),
    ownerWechatId: getOwnerWechatId(),
    log,
  });

  // 冷启动从近 72h 真实主人消息反推醒来锚点（仅 wake_source==='init' 时执行，避免假锚点）
  circadian.bootstrapFromRawHistory(shadowDb);

  function resolveScope(rawKey) {
    const s = String(rawKey || '').trim();
    if (!s || s === 'private' || s === 'global') return 'owner_private';
    if (s === 'public_memes') return 'public_memes';
    if (/^\d{5,15}$/.test(s)) return `group:qq:${s}`;
    return normalizePhysicalScope(s, {
      ownerQq: getOwnerQq(),
      ownerWechatId: getOwnerWechatId(),
    });
  }

  function resolveScopeFromArgs(scopeArg, groupIdArg) {
    if (scopeArg) return resolveScope(scopeArg);
    const gid = String(groupIdArg || '').trim();
    if (!gid || gid === 'private' || gid === 'global') return 'owner_private';
    if (/^wechat:/i.test(gid)) return `group:wechat:${gid.replace(/^wechat:/i, '')}`;
    if (/^\d{5,15}$/.test(gid)) return `group:qq:${gid}`;
    return resolveScope(gid);
  }

  function formatProfileForApi(r) {
    if (!r) return null;
    const score = Number(r.affection_score) || 0;
    const trust = Number(r.trust_score) || 0;
    const intimacy = Number(r.intimacy_score) || 0;
    const groupId = r.scope === 'owner_private'
      ? 'private'
      : String(r.scope || '').replace(/^group:(?:qq|wechat):/i, '');
    return {
      ...r,
      groupId,
      user_id: r.uin,
      userId: r.uin,
      nickname: r.display_name,
      summary: r.summary_body,
      affinity: score,
      trust,
      intimacy,
      affinityStage: getAffectionStage(score),
      affinityLocked: false,
      aliases: (() => { try { return JSON.parse(r.aliases_json || '[]'); } catch { return []; } })(),
      tags: (() => { try { return JSON.parse(r.tags_json || '[]'); } catch { return []; } })(),
    };
  }

  function formatCardForApi(row) {
    if (!row) return null;
    const tags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(row.id).map((r) => r.tag);
    const participants = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(row.id).map((r) => r.uin);
    let privacyReasons = [];
    try { privacyReasons = JSON.parse(row.privacy_reasons_json || '[]'); } catch {}
    return {
      ...row,
      // 兼容旧前端字段别名
      content: row.body,
      category: row.kind,
      pinned: Boolean(Number(row.pinned) === 1 || row.pinned === true),
      first_era: Boolean(Number(row.first_era) === 1 || row.first_era === true),
      quote: row.quote || '',
      tags,
      participants,
      privacy_flag: {
        sensitive: Boolean(row.privacy_sensitive),
        category: row.privacy_category || null,
        label: row.privacy_label || null,
        reasons: privacyReasons,
        auto_detected: Boolean(row.privacy_auto),
      },
    };
  }

  function persistSelfFactsLedger() {
    const sfPath = path.join(rootDir, 'L0', 'self_facts.md');
    const all = shadowDb.prepare('SELECT * FROM self_facts ORDER BY updated_at_ms DESC').all();
    writeLedgerJsonMd(sfPath, '猫猫自述账本 (SelfFacts)', all);
  }

  function persistPromisesLedger(scope) {
    const fp = path.join(rootDir, 'L1', 'ledgers', scopeToSlug(scope), 'promises.md');
    const all = shadowDb.prepare('SELECT * FROM promises WHERE scope = ? ORDER BY created_at_ms DESC').all(scope);
    writeLedgerJsonMd(fp, '未了约定账本 (Promises)', all);
  }

  function persistSpecialDaysLedger() {
    const sdPath = path.join(rootDir, 'L0', 'special_days.md');
    const all = shadowDb.prepare('SELECT * FROM special_days ORDER BY month ASC, day ASC').all();
    writeLedgerJsonMd(sdPath, '重要纪念日账本 (SpecialDays)', all);
  }

  // ── L0 公开/私密常驻文本 & 主线摘要读写 ─────────────────────────────────────
  function readL0Docs() {
    return {
      public: readTextSafe(path.join(rootDir, 'L0', 'public.md'), ''),
      private: readTextSafe(path.join(rootDir, 'L0', 'private.md'), ''),
      activeSummary: readTextSafe(path.join(rootDir, 'L1', 'active_summary.md'), ''),
    };
  }

  function saveL0Doc(target, content) {
    const clean = sanitizeForDisk(content);
    const maxTok = target === 'public' ? 180 : (target === 'private' ? 240 : 350);
    if (estTokens(clean) > maxTok) {
      return { ok: false, status: 422, error: `内容超出 ${maxTok} Token 预算上限（当前约 ${estTokens(clean)} tok）` };
    }
    if (target === 'public' && detectPrivacyFlag(clean).sensitive) {
      return { ok: false, status: 403, error: '公开 L0 严禁写入高危凭据或隐私信息' };
    }
    const rel = target === 'public' ? 'L0/public.md' : (target === 'private' ? 'L0/private.md' : 'L1/active_summary.md');
    atomicWriteFileSync(path.join(rootDir, rel), `${clean}\n`);
    return { ok: true, target, tokens: estTokens(clean) };
  }

  const recentTimelineDedupe = new Map();

  /** 0-Token 轻量记录跨端生活动态/群聊镜像进今日滚动记忆线（网易云听歌 / 抖音高光 / B站私信 / 主人群聊要点） */
  function recordTimelineNote({
    scope = 'owner_private',
    speaker = '动态',
    summary = '',
    sourceKind = 'lifestyle',
    importance = 0.68,
    dedupeKey = '',
    dedupeWindowMs = 30 * 60_000,
    nowMs = Date.now(),
  } = {}) {
    const clean = clipAtSentenceBoundary(sanitizeForDisk(summary), 96);
    if (!clean || clean.length < 4) return null;
    const normScope = resolveScope(scope);
    const dKey = String(dedupeKey || `${normScope}:${clean.slice(0, 28)}`).trim().toLowerCase();
    const prevAt = Number(recentTimelineDedupe.get(dKey)) || 0;
    if (prevAt > 0 && (nowMs - prevAt) < dedupeWindowMs) return null;
    recentTimelineDedupe.set(dKey, nowMs);
    if (recentTimelineDedupe.size > 300) {
      const oldest = recentTimelineDedupe.keys().next().value;
      if (oldest) recentTimelineDedupe.delete(oldest);
    }
    const { dateStr, timeStr } = toBeijingDateParts(nowMs);
    const entryId = `tl_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const spk = oneLine(speaker || '动态', 20);
    try {
      shadowDb.prepare(`
        INSERT OR IGNORE INTO today_timeline (entry_id, scope, date_str, ts_ms, time_str, speaker, summary, importance, source_kind)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(entryId, normScope, dateStr, nowMs, timeStr, spk, clean, Number(importance) || 0.68, String(sourceKind || 'lifestyle'));
      const slug = scopeToSlug(normScope);
      const tlFile = path.join(rootDir, 'L1', 'timeline', `${dateStr}_${slug}.jsonl`);
      fs.mkdirSync(path.dirname(tlFile), { recursive: true });
      fs.appendFileSync(tlFile, `${JSON.stringify({ entry_id: entryId, ts_ms: nowMs, time: timeStr, speaker: spk, summary: clean, importance: Number(importance) || 0.68, source_kind: sourceKind })}\n`, 'utf8');
    } catch {}
    return { entryId, scope: normScope, dateStr, timeStr, summary: clean };
  }

  // ── 热路径事件写入（兼容旧 recordEvent） ─────────────────────────────────────
  function recordEvent(ev = {}) {
    const rawKey = String(ev.scope || ev.key || 'owner_private').trim();
    const scope = resolveScope(rawKey);
    const nowMs = Number(ev.ts || ev.ts_ms || ev.time) || Date.now();
    const text = sanitizeForDisk(ev.text || ev.plain || ev.content || '');
    const senderId = String(ev.userId || ev.user_id || ev.senderId || ev.sender_id || '').trim();
    const senderName = oneLine(ev.sender || ev.senderName || ev.sender_name || ev.nickname || senderId || (ev.isSelf ? '我' : ''), 32);
    const ownerQqStr = String(getOwnerQq() || '').trim();
    const isSelf = Boolean(ev.isSelf || ev.is_self);
    const isOwner = Boolean(ev.isOwner || ev.is_owner || (ownerQqStr && senderId === ownerQqStr) || (scope === 'owner_private' && !isSelf));

    if (!text) return null;

    // 1. 若是主人发言，立即喂给动态作息感知引擎（刷新真实醒来锚点 + 2天自主学习/日程重校准）
    if (isOwner && !isSelf) {
      try {
        circadian.recordOwnerMessage(text, nowMs, {
          channel: scope === 'owner_private' ? 'private' : 'group',
          groupName: ev.groupName || '',
        });
      } catch {}
    }

    // 2. 0-Token 落盘 JSONL + 当日 HOT 热区切片 + 当日滚动事件线 + 全量 raw_history FTS5
    const hotRes = ingestHotEvent(rootDir, shadowDb, runtimeDb, {
      scope,
      raw_key: rawKey,
      platform: ev.platform || (rawKey.startsWith('wechat:') ? 'wechat' : 'qq'),
      ts_ms: nowMs,
      sender_id: senderId,
      sender_name: senderName,
      is_self: isSelf,
      is_owner: isOwner,
      message_id: ev.messageId || ev.message_id || '',
      text,
    });

    // 2b. 群聊 → 私聊全天时间线补全：主人在白名单群里的实质发言 0-Token 同步一条轻量要点进 owner_private 今日脉络
    if (isOwner && !isSelf && scope.startsWith('group:') && text.length >= 6 && !isNoiseForMemoryLine(text)) {
      const grpLabel = oneLine(ev.groupName || ev.groupId || scope.replace(/^group:(?:qq|wechat):/i, ''), 18);
      recordTimelineNote({
        scope: 'owner_private',
        speaker: senderName || '主人',
        summary: `[群:${grpLabel}] ${clipAtSentenceBoundary(text, 76)}`,
        sourceKind: 'group_mirror',
        importance: 0.70,
        dedupeKey: `grp_mirror:${scope}:${text.slice(0, 24)}`,
        dedupeWindowMs: 5 * 60_000,
        nowMs,
      });
    }

    // 3. 更新说话人 L3 档案交互计数（确保人物档案不丢）+ 0-Token 显式相处偏好重评 & 私人暗号三态监听
    if (!isSelf && senderId) {
      const existingProf = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, senderId);
      if (existingProf) {
        shadowDb.prepare(`UPDATE profiles_l3 SET interaction_cnt = interaction_cnt + 1, display_name = CASE WHEN ? != '' THEN ? ELSE display_name END, updated_at_ms = ? WHERE scope = ? AND uin = ?`)
          .run(senderName, senderName, nowMs, scope, senderId);
      } else {
        writeProfileToDiskAndShadow(rootDir, shadowDb, {
          scope,
          uin: senderId,
          display_name: senderName || senderId,
          relation: isOwner ? '主人' : '',
          interaction_cnt: 1,
          updated_at_ms: nowMs,
        });
      }
      if (scope !== 'owner_private' && !isOwner) {
        try {
          const curProf = existingProf || shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, senderId);
          const ov = applyExplicitScriptOverride(curProf?.relational_script_json, text, nowMs);
          if (ov.matched && curProf) {
            let curAliases = [];
            let curTags = [];
            try { curAliases = JSON.parse(curProf.aliases_json || '[]'); } catch {}
            try { curTags = JSON.parse(curProf.tags_json || '[]'); } catch {}
            writeProfileToDiskAndShadow(rootDir, shadowDb, {
              ...curProf,
              aliases: curAliases,
              tags: curTags,
              relational_script: ov.script,
              updated_at_ms: nowMs,
            });
          }
        } catch {}
      }
    }
    if (!isSelf) {
      try {
        observeHumanLoreMention(runtimeDb, { scope, text, nowMs });
        observeLoreReaction(runtimeDb, { scope, replyText: text, nowMs });
      } catch {}
    }

    // 4. 0-Token 约定抽取与猫猫自述抽取（兼容原 v20 能力）
    try {
      const extractedPromises = typeof extractPromisesFromText === 'function'
        ? extractPromisesFromText(text, { isSelf, nowMs })
        : [];
      for (const pm of (extractedPromises || []).slice(0, 2)) {
        addPromise({
          scope,
          promisor: isSelf ? 'bot' : (isOwner ? 'owner' : 'mutual'),
          subject: pm.content || pm.subject || '',
          dueAtMs: pm.dueAt || pm.due_at_ms || null,
        });
      }
      if (isSelf && typeof extractSelfFactsFromReply === 'function') {
        recordSelfFactsFromReply(text, { scope });
      }
      // 4b. 0-Token 约定完成自动核销（仅非 Bot 发言触发，避免自问自答误核销）
      if (!isSelf && typeof matchCompletedPromises === 'function') {
        const openPmRows = shadowDb.prepare(`SELECT promise_id, promisor, subject FROM promises WHERE scope = ? AND status IN ('open','reminded')`).all(scope);
        if (openPmRows.length > 0) {
          const pmList = openPmRows.map((p, idx) => ({ id: idx + 1, promise_id: p.promise_id, actor: p.promisor, content: p.subject }));
          const doneIdxIds = matchCompletedPromises(text, pmList);
          for (const doneNum of doneIdxIds) {
            const hit = pmList.find((x) => x.id === doneNum);
            if (hit) completePromise(hit.promise_id, text.slice(0, 80));
          }
        }
      }
      // 4c. 0-Token 生日与纪念日自动捕获（去重落盘 special_days）
      if (!isSelf && typeof extractSpecialDaysFromText === 'function') {
        const foundDays = extractSpecialDaysFromText(text, { speakerName: senderName || '主人' });
        for (const sd of foundDays.slice(0, 2)) {
          const dupDay = shadowDb.prepare(`SELECT 1 FROM special_days WHERE scope = ? AND calendar_type = ? AND month = ? AND day = ? AND title = ? LIMIT 1`)
            .get(scope, sd.calendar === 'lunar' ? 'lunar' : 'solar', sd.month, sd.day, sd.title);
          if (!dupDay) {
            addSpecialDay({
              scope,
              title: sd.title,
              calendar: sd.calendar,
              month: sd.month,
              day: sd.day,
              year: sd.year || null,
            });
          }
        }
      }
    } catch {}

    return hotRes;
  }

  // ── 统一三路混合召回 + Zone A / Zone C 提示词拼装 ───────────────────────────
  function recall(arg1, query = '', opts = {}) {
    // 兼容旧版单对象签名 recall({ scope, query, limit, ... }) -> 返回带 content/category 别名的卡片数组
    const isLegacyObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const rawKey = isLegacyObj ? String(arg1.scope || arg1.key || 'owner_private') : String(arg1 || 'owner_private');
    const q = isLegacyObj ? String(arg1.query || '') : String(query || '');
    const effOpts = isLegacyObj ? arg1 : (opts || {});
    const scope = resolveScope(rawKey);
    const defaultBudget = scope === 'owner_private' ? 900 : 450;
    const res = recallUnified({
      shadowDb,
      runtimeDb,
      scope,
      sessionId: effOpts.sessionId || rawKey || scope,
      turnNo: effOpts.turnNo || 0,
      query: q,
      sourcePlatform: effOpts.platform || (String(rawKey || '').startsWith('wechat:') ? 'wechat' : 'qq'),
      budgetTokens: effOpts.budgetTokens || defaultBudget,
      limit: effOpts.limit || (scope === 'owner_private' ? 6 : 4),
      includeSuperseded: Boolean(effOpts.includeSuperseded),
      excludeL0: Boolean(effOpts.excludeL0),
      bypassCooldown: Boolean(effOpts.bypassCooldown || isLegacyObj),
      disableExternalEmbeddingForOwnerPrivate: effOpts.disableExternalEmbeddingForOwnerPrivate !== false,
      externalQueryVec: effOpts.externalQueryVec || null,
      externalModelId: effOpts.externalModelId || '',
      recentContext: effOpts.recentContext || null,
      moodValence: effOpts.moodValence !== undefined ? Number(effOpts.moodValence) || 0 : (Number(getMoodState?.()?.valence) || 0),
      recordTrace: effOpts.recordTrace !== false,
      nowMs: effOpts.nowMs || Date.now(),
    });
    if (isLegacyObj) {
      return res.cards.map((c) => ({
        ...c,
        content: c.body,
        category: c.kind,
      }));
    }
    return res;
  }

  async function recallAsync(arg1, query = '', opts = {}) {
    const isLegacyObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const rawKey = isLegacyObj ? String(arg1.scope || arg1.key || 'owner_private') : String(arg1 || 'owner_private');
    const q = isLegacyObj ? String(arg1.query || '') : String(query || '');
    const effOpts = isLegacyObj ? arg1 : (opts || {});
    let externalQueryVec = null;
    let externalModelId = '';
    const scope = resolveScope(rawKey);
    const embedFn = typeof effOpts.embedQueryFn === 'function'
      ? effOpts.embedQueryFn
      : (typeof effOpts.embedFn === 'function' ? effOpts.embedFn : null);
    const allowExt = Boolean(
      embedFn
      && !effOpts.skipRemoteEmbed
      && !(scope === 'owner_private' && effOpts.disableExternalEmbeddingForOwnerPrivate !== false)
      && !getEmbeddingCircuitState(runtimeDb).open,
    );
    if (allowExt && q && String(q).trim().length >= 2) {
      try {
        const res = await embedFn(String(q).trim());
        const vec = res?.vector instanceof Float32Array
          ? res.vector
          : (Array.isArray(res) ? new Float32Array(res) : (res instanceof Float32Array ? res : null));
        if (vec && vec.length > 0) {
          externalQueryVec = vec;
          externalModelId = String(res?.modelId || 'external');
          recordEmbeddingCircuitResult(runtimeDb, true);
        }
      } catch {
        recordEmbeddingCircuitResult(runtimeDb, false);
      }
    }
    const out = recall(rawKey, q, { ...effOpts, externalQueryVec, externalModelId });
    if (isLegacyObj) {
      return out.cards.map((c) => ({ ...c, content: c.body, category: c.kind }));
    }
    return out;
  }

  /**
   * 构造 Zone A 冻结静态记忆包（仅放高度稳定内容，严禁混入秒级动态时间线/清醒小时数，最大化云端 Prefix Cache 命中率）：
   * - L0 公开/私密核心事实 + 顶层 L0 长期设定 + 跨周主线 + 自述账本 + 临近纪念日
   * （当日滚动事件线与实时作息护栏统一落在 Zone C 动态区块，每轮保序直出不伤前缀缓存）
   */
  function buildFrozenZoneABlock(rawKey, { nowMs = Date.now() } = {}) {
    const scope = resolveScope(rawKey);
    const docs = readL0Docs();
    const parts = [];

    const activeRoleName = String(typeof getRoleName === 'function' ? getRoleName() : '').trim();
    const fmt = (txt) => alignSelfRoleName(txt, activeRoleName);

    const pubBody = fmt(docs.public.replace(/^#[^\n]*\n?/, '').trim());
    if (pubBody) parts.push(`【L0 核心事实】\n${pubBody}`);

    if (scope === 'owner_private') {
      const normDedup = (s) => String(s || '').replace(/[\s，。、；：！？,.!?;:「」『』【】[\]()（）]/g, '').toLowerCase();
      const privBody = fmt(docs.private.replace(/^#[^\n]*\n?/, '').trim());
      const seenZoneA = new Set();
      if (privBody) {
        parts.push(`【L0 主人专属核心】\n${privBody}`);
        for (const ln of privBody.split(/\r?\n/)) {
          const n = normDedup(ln);
          if (n.length >= 4) seenZoneA.add(n);
        }
      }

      const l0Cards = shadowDb.prepare(`
        SELECT title, body FROM memory_cards
        WHERE scope = 'owner_private' AND tier = 'L0' AND lifecycle_status = 'active'
        ORDER BY importance DESC, id ASC LIMIT 6
      `).all();
      const dedupL0 = [];
      for (const c of l0Cards) {
        const bodyTxt = fmt(c.body);
        const n = normDedup(bodyTxt);
        if (!n || seenZoneA.has(n)) continue;
        seenZoneA.add(n);
        dedupL0.push(`- ${bodyTxt}`);
      }
      if (dedupL0.length > 0) {
        parts.push(`【核心长期设定与记忆】\n${dedupL0.join('\n')}`);
      }

      const activeSum = fmt(docs.activeSummary.replace(/^#[^\n]*\n?/, '').trim());
      if (activeSum) parts.push(`【近期主线】\n${activeSum}`);

      // 临近重要纪念日 / 传统节日（自述账本改由 Zone C 自指词按需 FTS 召回，避免日常硬灌噪音）
      const upcomingDays = listUpcomingSpecialDays({ scope, withinDays: 5, nowMs })
        .filter((d) => d && d.title && (d.countdownLabel || Number.isFinite(Number(d.deltaDays))));
      if (upcomingDays.length > 0) {
        parts.push(`【临近纪念日】${upcomingDays.map((d) => `${d.title}(${d.countdownLabel || `${d.deltaDays}天后`})`).join('；')}`);
      }
    }

    const text = parts.join('\n\n');
    return {
      scope,
      text,
      prefixHash: sha256Hex(text),
      tokens: estTokens(text),
    };
  }

  /**
   * 构造 Zone C 当轮动态召回包（兼容原 sqliteMemory.buildPromptInjection 签名，但预算升级为私聊 900 tok / 群聊 450 tok）。
   */
  function buildPromptInjection(arg1, arg2 = {}) {
    const isLegacyObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const rawKey = isLegacyObj ? String(arg1.scope || arg1.key || 'owner_private') : String(arg1 || 'owner_private');
    const opts = isLegacyObj ? arg1 : (arg2 || {});
    const scope = resolveScope(rawKey);
    const query = String(opts.query || opts.contextQuery || '').trim();
    const nowMs = Number(opts.nowMs) || Date.now();
    const defaultBudget = scope === 'owner_private' ? 900 : 450;
    const budgetTokens = Number(opts.budgetTokens) || (opts.maxChars ? Math.max(defaultBudget, Math.round(Number(opts.maxChars) * 1.2)) : defaultBudget);

    const res = recall(rawKey, query, {
      sessionId: opts.sessionId || rawKey,
      turnNo: opts.turnNo || 0,
      budgetTokens,
      limit: scope === 'owner_private' ? 6 : 4,
      excludeL0: Boolean(opts.excludeL0),
      bypassCooldown: opts.suppressRecentRepeats === false || Boolean(opts.bypassCooldown),
      recentContext: opts.recentContext || null,
      moodValence: opts.moodValence !== undefined ? Number(opts.moodValence) || 0 : (Number(getMoodState?.()?.valence) || 0),
      nowMs,
    });

    const lines = [];
    const activeRoleName = String(typeof getRoleName === 'function' ? getRoleName() : '').trim();
    const fmt = (txt) => alignSelfRoleName(txt, activeRoleName);

    // M2: 会话内记忆改删撤回一次性纠偏（仅放 Zone C，绝不污染 Zone A 前缀缓存）
    if (opts.sessionId || rawKey) {
      const retractions = collectSessionRetractions(shadowDb, runtimeDb, {
        sessionId: String(opts.sessionId || rawKey),
        scope,
        nowMs,
      });
      const retractBlock = renderRetractionNotice(retractions);
      if (retractBlock) lines.push(retractBlock);
    }

    if (res.duePromises.length > 0) {
      for (const p of res.duePromises) {
        lines.push(`- [未了约定] ${clipAtSentenceBoundary(fmt(p.subject), 120)}${p.due_at ? `（期限 ${p.due_at.slice(0, 16).replace('T', ' ')}）` : ''}`);
      }
    }

    const tlDigest = opts.includeTodayTimeline !== false
      ? getTodayTimelineDigest(shadowDb, scope, {
          maxItems: scope === 'owner_private' ? 10 : 4,
          maxChars: scope === 'owner_private' ? 520 : 220,
        })
      : { text: '', dateStr: '', entries: [] };

    if (res.hotChunks.length > 0) {
      const recentJoin = Array.isArray(opts.recentContext) ? opts.recentContext.join(' ') : String(opts.recentContext || '');
      const tlNorm = `${String(tlDigest.text || '')} ${recentJoin}`.replace(/\s+/g, '');
      for (const h of res.hotChunks) {
        const endMs = Number(h.ended_at_ms) || 0;
        if (endMs > 0 && nowMs - endMs < 3 * 60_000) continue;
        const excerpt = summarizeHotExcerptToCardBody(h.raw_excerpt || h.title_preview, scope === 'owner_private' ? 190 : 120);
        if (!excerpt) continue;
        // 按分号拆子句对比【今日对话脉络】与近期快照，过半重合即跳过，杜绝同轮贴 3 遍
        const segs = excerpt.split(/[；;]+/).map((x) => x.replace(/^[^：:]{1,18}提到[:：]/, '').replace(/\s+/g, '')).filter((x) => x.length >= 8);
        if (tlNorm && segs.length > 0) {
          const hitSegs = segs.filter((seg) => tlNorm.includes(seg.slice(0, 18))).length;
          if (hitSegs * 2 >= segs.length) continue;
        }
        lines.push(`- [今日热区] ${excerpt}`);
      }
    }

    for (const c of res.cards) {
      lines.push(formatV3CardByClarity(c, c.clarity, {
        maxChars: scope === 'owner_private' ? 200 : 130,
        fmt,
        disableClarityDegradation: Boolean(opts.disableClarityDegradation),
      }));
    }

    for (const sf of res.selfFacts) {
      lines.push(`- [你曾说过] ${clipAtSentenceBoundary(fmt(sf.statement), 120)}`);
    }

    const activeUserId = String(opts.speakerId || opts.userId || opts.activeUserId || (scope === 'owner_private' ? getOwnerQq() : '') || '').trim();
    if (activeUserId) {
      const prof = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, activeUserId);
      if (prof && (prof.summary_body || prof.affection_score !== 0)) {
        const stage = getAffectionStage(Number(prof.affection_score) || 0);
        const stageText = stage?.label ? `好感:${Math.round(prof.affection_score)}【${stage.label}】` : '';
        let rawSum = prof.summary_body ? fmt(prof.summary_body) : '';
        const coreNorm = String(opts.worldEndCoreText || '').replace(/\s+/g, '');
        if (scope === 'owner_private' && rawSum && coreNorm) {
          rawSum = rawSum
            .split(/[；;]+/)
            .map((seg) => seg.trim())
            .filter((seg) => seg && !coreNorm.includes(seg.replace(/\s+/g, '').slice(0, 18)))
            .join('；');
        }
        const sumText = rawSum ? ` · ${clipAtSentenceBoundary(rawSum, 120)}` : '';
        lines.push(`- [${scope === 'owner_private' ? '私聊画像' : '群友画像'}] ${prof.display_name}${stageText ? ` · ${stageText}` : ''}${sumText}`);
      }
      if (prof && scope !== 'owner_private') {
        const ownerQqStr = String(getOwnerQq() || '').trim();
        const isOwnerSpeaker = Boolean(ownerQqStr && activeUserId === ownerQqStr);
        const scriptHint = formatRelationalScriptHint(prof.relational_script_json, {
          displayName: prof.display_name,
          scope,
          isOwner: isOwnerSpeaker,
          nowMs,
        });
        if (scriptHint) lines.push(scriptHint);
      }
    }

    // 专属暗号 / 共同典故三态注入（严格 scope 隔离：seed 禁主动、confirmed 7天冷却+苦水一票否决、dormant 被动接住）
    if (opts.includePrivateLore !== false) {
      const effMoodValence = opts.moodValence !== undefined
        ? Number(opts.moodValence) || 0
        : (Number(getMoodState?.()?.valence) || 0);
      const loreRes = buildPrivateLorePromptBlock(runtimeDb, {
        scope,
        latestText: query,
        recentHumanTexts: Array.isArray(opts.recentContext) ? opts.recentContext : [],
        moodValence: effMoodValence,
        nowMs,
        markProactiveUsed: opts.markLoreProactiveUsed !== false,
      });
      if (loreRes.text) lines.push(loreRes.text);
    }

    if (tlDigest.text) {
      lines.unshift(`【今日对话脉络（${tlDigest.dateStr}）】\n${tlDigest.text}`);
    }

    if (scope === 'owner_private') {
      const cs = circadian.getStatus(nowMs);
      if (cs.awakeGuardActive) {
        lines.push(`- [实时作息护栏] ${cs.scheduleOffsetHint}`);
      }
    } else if (scope.startsWith('group:') && opts.enableSoftSandbox !== false) {
      // 群聊软沙箱：硬锁 privacy_sensitive / visibility='private' / 亲密称呼与真名，仅放行最多 2 条普通日常背景
      const softHits = recallOwnerSoftContextForGroup({
        shadowDb,
        query,
        nowMs,
        limit: 2,
      });
      if (softHits.length > 0) {
        lines.push('【私下知道的背景（软沙箱 · 仅心里有数，群内严禁说破）】');
        lines.push('以下为你私下了解的主人普通日常背景。在群里保持人设冷调与默契，严禁叫私聊称呼、严禁提主人真名、严禁主动抖出私聊细节，只当心里有数自然应对：');
        for (const sh of softHits) {
          lines.push(`- [私下了解] ${sh.date ? `${sh.date} ` : ''}${clipAtSentenceBoundary(fmt(sh.text), 110)}`);
        }
      }
    }

    if (lines.length === 0) return '';
    const header = scope === 'owner_private'
      ? '【记忆回响 · 私聊长期与当日记忆】'
      : '【记忆回响 · 本群长期与当日记忆】';
    return `${header}\n${lines.join('\n')}`;
  }

  // ── 记忆卡片 CRUD / 墓碑 / 软删 / 隐私防提权 ─────────────────────────────────
  function addFact(input = {}) {
    const scope = resolveScope(input.scope || 'owner_private');
    const rawImp = Number(input.importance ?? 0.72);
    const isL0ByImportance = Number.isFinite(rawImp) && (rawImp >= 5 || (rawImp >= 0.9 && rawImp <= 1));
    const res = upsertFactWithEvolution(rootDir, shadowDb, runtimeDb, {
      scope,
      tier: input.tier || (isL0ByImportance ? 'L0' : 'L1'),
      kind: input.kind || input.category || 'fact',
      title: input.title || oneLine(input.content || input.body || '', 64),
      body: input.body || input.content || '',
      fact_key: input.fact_key || input.factKey || null,
      importance: (() => {
        return rawImp > 1 ? Math.min(0.98, Math.max(0.25, (rawImp - 0.5) / 4.8)) : Math.min(1, Math.max(0.1, rawImp));
      })(),
      tags: Array.isArray(input.tags) ? input.tags : (typeof input.tags === 'string' ? input.tags.split(/[,，\s]+/).filter(Boolean) : []),
      participants: Array.isArray(input.participants) ? input.participants : [],
      pinned: input.pinned === true || Number(input.pinned) === 1 ? 1 : 0,
      first_era: input.first_era === true || Number(input.first_era) === 1 ? 1 : 0,
      quote: input.quote || '',
      event_ts_ms: input.event_ts_ms || input.eventTsMs || undefined,
      visibility: input.visibility,
      origin: input.origin || 'manual',
    });
    if (res.ok) rebuildGraphEdges(shadowDb, { scope });
    return res.card ? formatCardForApi(res.card) : res;
  }

  function updateFact(arg1, arg2 = {}) {
    const isLegacyObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const id = isLegacyObj ? String(arg1.id ?? '') : String(arg1 ?? '');
    const patch = isLegacyObj ? arg1 : (arg2 || {});
    const existing = shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(id);
    if (!existing) throw new Error(`未找到记忆卡片：${id}`);
    if (patch.expectedFrontmatterHash && existing.frontmatter_hash && patch.expectedFrontmatterHash !== existing.frontmatter_hash) {
      const err = new Error('乐观锁冲突：卡片已被其他操作修改');
      err.status = 409;
      throw err;
    }
    const existingTags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(existing.id).map((r) => r.tag);
    const existingParts = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(existing.id).map((r) => r.uin);

    // 物理防提权校验：群聊卡严禁设为 global
    if (existing.scope.startsWith('group:') && patch.visibility === 'global') {
      const err = new Error('群聊记忆严禁设为 global 跨群扩散');
      err.status = 403;
      throw err;
    }

    const nextImp = patch.importance !== undefined
      ? (() => {
          const n = Number(patch.importance);
          return n > 1 ? Math.min(0.98, Math.max(0.2, (n - 0.5) / 4.8)) : Math.min(1, Math.max(0, n));
        })()
      : Number(existing.importance);

    let nextTier = patch.tier || existing.tier;
    if (nextTier === 'L2' && nextImp >= 0.80) nextTier = 'L1';

    const oldPath = existing.file_path;
    const nextPath = nextTier !== existing.tier ? resolveCardDiskPath(rootDir, { ...existing, tier: nextTier }) : oldPath;

    const updated = writeCardToDiskAndShadow(rootDir, shadowDb, {
      ...existing,
      title: patch.title !== undefined ? patch.title : existing.title,
      body: patch.body !== undefined ? patch.body : (patch.content !== undefined ? patch.content : existing.body),
      tier: nextTier,
      kind: patch.kind || existing.kind,
      fact_key: patch.fact_key !== undefined ? patch.fact_key : existing.fact_key,
      importance: nextImp,
      pinned: patch.pinned !== undefined ? (patch.pinned === true || Number(patch.pinned) === 1 ? 1 : 0) : (Number(existing.pinned) === 1 ? 1 : 0),
      first_era: patch.first_era !== undefined ? (patch.first_era === true || Number(patch.first_era) === 1 ? 1 : 0) : (Number(existing.first_era) === 1 ? 1 : 0),
      quote: patch.quote !== undefined ? patch.quote : (existing.quote || ''),
      visibility: patch.visibility || existing.visibility,
      lifecycle_status: patch.lifecycle_status || (nextTier === 'L1' && existing.lifecycle_status === 'dormant' ? 'active' : existing.lifecycle_status),
      tags: Array.isArray(patch.tags) ? patch.tags : existingTags,
      participants: Array.isArray(patch.participants) ? patch.participants : existingParts,
      last_referenced_ms: Date.now(),
      file_path: nextPath,
    });

    if (oldPath !== nextPath && fs.existsSync(oldPath)) {
      try { fs.unlinkSync(oldPath); } catch {}
    }
    rebuildGraphEdges(shadowDb, { scope: existing.scope });
    return formatCardForApi(updated);
  }

  function deleteFact(id, { hard = false, createTombstone = true, reason = 'user_deleted' } = {}) {
    const existing = shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(String(id));
    if (!existing) return { ok: false, error: '未找到卡片' };

    if (createTombstone) {
      addTombstone(runtimeDb, { scope: existing.scope, text: `${existing.title} ${existing.body}`, reason });
    }

    if (hard) {
      // 移入 .trash/ 保留 7 天防误删
      if (fs.existsSync(existing.file_path)) {
        const trashDst = path.join(rootDir, '.trash', `${Date.now()}_${path.basename(existing.file_path)}`);
        try { fs.renameSync(existing.file_path, trashDst); } catch {
          try { fs.unlinkSync(existing.file_path); } catch {}
        }
      }
      withImmediateTx(shadowDb, () => {
        shadowDb.prepare('DELETE FROM memory_fts WHERE card_id = ?').run(existing.id);
        shadowDb.prepare('DELETE FROM memory_cards WHERE id = ?').run(existing.id);
      });
    } else {
      const existingTags = shadowDb.prepare('SELECT tag FROM card_tags WHERE card_id = ?').all(existing.id).map((r) => r.tag);
      const existingParts = shadowDb.prepare('SELECT uin FROM card_participants WHERE card_id = ?').all(existing.id).map((r) => r.uin);
      writeCardToDiskAndShadow(rootDir, shadowDb, {
        ...existing, tags: existingTags, participants: existingParts, lifecycle_status: 'archived',
      });
    }
    rebuildGraphEdges(shadowDb, { scope: existing.scope });
    return { ok: true, id: existing.id, hard, tombstoned: createTombstone };
  }

  function restoreFact(id) {
    return updateFact(id, { lifecycle_status: 'active' });
  }

  function pinFact(id, pinned = true) {
    const existing = shadowDb.prepare('SELECT id, lifecycle_status FROM memory_cards WHERE id = ?').get(String(id));
    if (!existing) return { ok: false, status: 404, error: '未找到记忆卡片' };
    const nextPinned = Boolean(pinned);
    const patch = { pinned: nextPinned };
    if (nextPinned && existing.lifecycle_status === 'retired') patch.lifecycle_status = 'active';
    const card = updateFact(id, patch);
    return { ok: true, id: card.id, pinned: card.pinned, card };
  }

  function updateVisibilityBatch(ids, targetVisibility, { confirmHighRisk = false } = {}) {
    const updated = [];
    const rejected = [];
    for (const id of (Array.isArray(ids) ? ids : [])) {
      const card = shadowDb.prepare('SELECT * FROM memory_cards WHERE id = ?').get(String(id));
      if (!card) {
        rejected.push({ id, code: 'NOT_FOUND', error: '卡片不存在' });
        continue;
      }
      if (card.scope.startsWith('group:') && targetVisibility === 'global') {
        rejected.push({ id, code: 'ERR_GROUP_GLOBAL_FORBIDDEN', error: '群聊记忆禁止设为全局可见' });
        continue;
      }
      if (card.scope === 'owner_private' && targetVisibility === 'global' && !confirmHighRisk) {
        rejected.push({ id, code: 'CONFIRM_HIGH_RISK_REQUIRED', error: '私聊跨平台互通需 confirmHighRisk: true 确认' });
        continue;
      }
      updated.push(updateFact(id, { visibility: targetVisibility }));
    }
    return { ok: rejected.length === 0, updated, rejected };
  }

  // ── 伴侣三大认知账本（自述 / 约定 / 纪念日）──────────────────────────────────
  function recordSelfFactsFromReply(replyText, { scope = 'global_self' } = {}) {
    const extracted = typeof extractSelfFactsFromReply === 'function' ? extractSelfFactsFromReply(replyText) : [];
    const added = [];
    const sfPath = path.join(rootDir, 'L0', 'self_facts.md');
    for (const item of (extracted || []).slice(0, 2)) {
      const stmt = sanitizeForDisk(item.content || item.statement || item || '');
      if (!stmt || stmt.length < 4) continue;
      const dup = shadowDb.prepare(`SELECT 1 FROM self_facts WHERE statement = ? AND status = 'active' LIMIT 1`).get(stmt);
      if (dup) continue;
      const nowMs = Date.now();
      const factId = `sf_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const topicKey = oneLine(item.category || item.topic || 'self', 48);
      shadowDb.prepare(`
        INSERT INTO self_facts (fact_id, scope, topic_key, statement, confidence, status, first_said_at, first_said_ms, updated_at, updated_at_ms, file_path)
        VALUES (?, ?, ?, ?, 0.9, 'active', ?, ?, ?, ?, ?)
      `).run(factId, scope, topicKey, stmt, new Date(nowMs).toISOString(), nowMs, new Date(nowMs).toISOString(), nowMs, sfPath);
      shadowDb.prepare('INSERT INTO self_facts_fts (topic_tokens, statement_tokens, fact_id, scope) VALUES (?, ?, ?, ?)')
        .run(buildFtsTokenString(topicKey), buildFtsTokenString(stmt), factId, scope);
      added.push(factId);
    }
    if (added.length > 0) persistSelfFactsLedger();
    return added;
  }

  function listSelfFacts({ limit = 40 } = {}) {
    return shadowDb.prepare(`SELECT * FROM self_facts WHERE status = 'active' ORDER BY updated_at_ms DESC LIMIT ?`).all(limit);
  }

  function deleteSelfFact(factId) {
    shadowDb.prepare(`UPDATE self_facts SET status = 'retracted', updated_at_ms = ? WHERE fact_id = ?`).run(Date.now(), String(factId));
    shadowDb.prepare('DELETE FROM self_facts_fts WHERE fact_id = ?').run(String(factId));
    persistSelfFactsLedger();
    return { ok: true };
  }

  function addPromise({ scope = 'owner_private', promisor = '', actor = '', subject = '', content = '', dueAtMs = null, dueAt = null, remindBeforeMin = 60 } = {}) {
    const sc = resolveScope(scope);
    const subj = sanitizeForDisk(subject || content).slice(0, 220);
    if (!subj) return { ok: false, error: '约定内容不能为空' };
    const dup = shadowDb.prepare(`SELECT * FROM promises WHERE scope = ? AND subject = ? AND status IN ('open','reminded') LIMIT 1`).get(sc, subj);
    if (dup) return { ok: true, id: dup.promise_id, content: dup.subject, item: dup, ...dup };
    const nowMs = Date.now();
    const effDue = Number(dueAtMs || dueAt) || null;
    const effPromisor = promisor || actor || 'mutual';
    const promiseId = `pm_${nowMs.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const fp = path.join(rootDir, 'L1', 'ledgers', scopeToSlug(sc), 'promises.md');
    shadowDb.prepare(`
      INSERT INTO promises (promise_id, scope, promisor, subject, due_at, due_at_ms, remind_before_min, status, created_at, created_at_ms, updated_at, updated_at_ms, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)
    `).run(
      promiseId, sc, ['owner', 'bot', 'mutual', 'other'].includes(effPromisor) ? effPromisor : 'mutual',
      subj, effDue ? new Date(effDue).toISOString() : null, effDue,
      Math.max(0, Number(remindBeforeMin) || 60), new Date(nowMs).toISOString(), nowMs, new Date(nowMs).toISOString(), nowMs, fp,
    );
    persistPromisesLedger(sc);
    const row = shadowDb.prepare('SELECT * FROM promises WHERE promise_id = ?').get(promiseId);
    return { ok: true, id: row.promise_id, content: row.subject, item: row, ...row };
  }

  function completePromise(promiseId, note = '') {
    const row = shadowDb.prepare('SELECT scope FROM promises WHERE promise_id = ?').get(String(promiseId));
    if (!row) return { ok: false };
    shadowDb.prepare(`UPDATE promises SET status = 'fulfilled', fulfilled_note = ?, updated_at_ms = ? WHERE promise_id = ?`)
      .run(oneLine(note, 120), Date.now(), String(promiseId));
    persistPromisesLedger(row.scope);
    return { ok: true };
  }

  function cancelPromise(promiseId) {
    const row = shadowDb.prepare('SELECT scope FROM promises WHERE promise_id = ?').get(String(promiseId));
    if (!row) return { ok: false };
    shadowDb.prepare(`UPDATE promises SET status = 'cancelled', updated_at_ms = ? WHERE promise_id = ?`)
      .run(Date.now(), String(promiseId));
    persistPromisesLedger(row.scope);
    return { ok: true };
  }

  function markPromiseNotified(promiseId, { nowMs = Date.now() } = {}) {
    const row = shadowDb.prepare('SELECT scope FROM promises WHERE promise_id = ?').get(String(promiseId));
    if (!row) return { ok: false };
    shadowDb.prepare(`UPDATE promises SET status = 'reminded', updated_at_ms = ? WHERE promise_id = ? AND status = 'open'`)
      .run(nowMs, String(promiseId));
    persistPromisesLedger(row.scope);
    return { ok: true };
  }

  function listPromises({ scope = null, status = null, limit = 50 } = {}) {
    const clauses = [];
    const params = [];
    if (scope && scope !== 'all') { clauses.push('scope = ?'); params.push(resolveScope(scope)); }
    if (status && status !== 'all') { clauses.push('status = ?'); params.push(String(status)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return shadowDb.prepare(`SELECT * FROM promises ${where} ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT ?`).all(...params, limit)
      .map((r) => ({ ...r, id: r.promise_id, content: r.subject }));
  }

  function listDuePromises({ scope = 'owner_private', nowMs = Date.now(), limit = 5 } = {}) {
    const sc = resolveScope(scope);
    return shadowDb.prepare(`
      SELECT * FROM promises
      WHERE scope = ? AND status IN ('open','reminded')
        AND (
          (due_at_ms IS NOT NULL AND due_at_ms <= ? + 86400000 AND due_at_ms >= ? - 259200000)
          OR (due_at_ms IS NULL AND created_at_ms >= ? - 259200000)
        )
      ORDER BY CASE WHEN due_at_ms IS NOT NULL THEN 0 ELSE 1 END ASC,
        CASE WHEN due_at_ms IS NOT NULL THEN due_at_ms ELSE -created_at_ms END ASC
      LIMIT ?
    `).all(sc, nowMs, nowMs, nowMs, limit);
  }

  function addSpecialDay({ scope = 'owner_private', title = '', calendarType = '', calendar = '', isLunar = false, month = 1, day = 1, yearOrigin = null, year = null, leadDays = 3, note = '' } = {}) {
    const sc = resolveScope(scope);
    const cleanTitle = oneLine(title, 60);
    if (!cleanTitle) throw new Error('纪念日标题不能为空');
    const dayId = `sd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const sdPath = path.join(rootDir, 'L0', 'special_days.md');
    const effCal = calendarType || calendar || 'solar';
    const cType = (effCal === 'lunar' || isLunar) ? 'lunar' : 'solar';
    const effYear = Number(yearOrigin || year) || null;
    shadowDb.prepare(`
      INSERT INTO special_days (day_id, scope, title, calendar_type, month, day, year_origin, lead_days, importance, note, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.95, ?, ?)
    `).run(dayId, sc, cleanTitle, cType, Math.min(12, Math.max(1, Number(month) || 1)), Math.min(31, Math.max(1, Number(day) || 1)), effYear, Math.max(0, Number(leadDays ?? 3)), oneLine(note, 160), sdPath);
    persistSpecialDaysLedger();
    const row = shadowDb.prepare('SELECT * FROM special_days WHERE day_id = ?').get(dayId);
    return { ...row, id: row.day_id };
  }

  function removeSpecialDay(dayId) {
    shadowDb.prepare('DELETE FROM special_days WHERE day_id = ?').run(String(dayId));
    persistSpecialDaysLedger();
    return { ok: true };
  }

  function formatDaysCountdown(days) {
    const n = Number(days);
    if (!Number.isFinite(n)) return '';
    if (n === 0) return '今天';
    if (n === 1) return '明天';
    if (n === 2) return '后天';
    return `${n}天后`;
  }

  function listSpecialDays({ scope = null } = {}) {
    const rows = scope
      ? shadowDb.prepare('SELECT * FROM special_days WHERE scope = ? ORDER BY month ASC, day ASC').all(resolveScope(scope))
      : shadowDb.prepare('SELECT * FROM special_days ORDER BY month ASC, day ASC').all();
    return rows.map((r) => {
      try {
        const occ = computeNextSpecialDayOccurrence({
          calendar: r.calendar_type,
          calendarType: r.calendar_type,
          month: r.month,
          day: r.day,
          year: r.year_origin,
        });
        const delta = Number.isFinite(Number(occ?.daysUntil)) ? Number(occ.daysUntil) : (Number.isFinite(Number(occ?.deltaDays)) ? Number(occ.deltaDays) : null);
        return {
          ...r,
          deltaDays: delta,
          nextSolarYmd: occ?.nextSolarYmd ?? (occ?.solarDate ? `${occ.solarDate.year}-${String(occ.solarDate.month).padStart(2, '0')}-${String(occ.solarDate.day).padStart(2, '0')}` : null),
          countdownLabel: delta !== null ? formatDaysCountdown(delta) : '',
        };
      } catch {
        return r;
      }
    });
  }

  function listUpcomingSpecialDays({ scope = 'owner_private', withinDays = 5, nowMs = Date.now() } = {}) {
    const all = listSpecialDays({ scope });
    const hits = all.filter((d) => Number.isFinite(d.deltaDays) && d.deltaDays >= 0 && d.deltaDays <= Math.max(withinDays, Number(d.lead_days) || 0));
    try {
      const fest = getUpcomingMajorFestival(nowMs, withinDays);
      const fTitle = Array.isArray(fest?.festivals) ? fest.festivals.filter(Boolean).join('、') : String(fest?.name || '').trim();
      const fDelta = Number(fest?.daysUntil ?? fest?.deltaDays);
      if (fTitle && Number.isFinite(fDelta)) {
        hits.push({ day_id: 'festival', title: fTitle, deltaDays: fDelta, countdownLabel: formatDaysCountdown(fDelta) });
      }
    } catch {}
    return hits;
  }

  // ── 历史记录检索（兼容 qq_search_history & qq_get_history_context & 位置/对象双签名） ─
  function formatHistoryRow(r) {
    return {
      ...r,
      userId: r.sender_id,
      nickname: r.sender_name,
      isSelf: Boolean(r.is_self),
      createdAt: r.ts_ms,
    };
  }

  function searchHistory(arg1, query = '', opts = {}) {
    const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const rawKey = isObj ? String(arg1.scope || arg1.key || 'owner_private') : String(arg1 || 'owner_private');
    const q = isObj ? String(arg1.query || '') : String(query || '');
    const effOpts = isObj ? arg1 : (opts || {});
    const limit = Math.min(100, Math.max(1, Number(effOpts.limit) || 20));
    const offset = Math.max(0, Number(effOpts.offset) || 0);
    const scope = resolveScope(rawKey);

    const extraClauses = ['h.scope = ?'];
    const extraParams = [scope];
    if (effOpts.userId) { extraClauses.push('h.sender_id = ?'); extraParams.push(String(effOpts.userId)); }
    if (effOpts.sender) { extraClauses.push('h.sender_name LIKE ?'); extraParams.push(`%${String(effOpts.sender).slice(0, 24)}%`); }
    if (Number(effOpts.afterTs) > 0) { extraClauses.push('h.ts_ms >= ?'); extraParams.push(Number(effOpts.afterTs)); }
    if (Number(effOpts.beforeTs) > 0) { extraClauses.push('h.ts_ms <= ?'); extraParams.push(Number(effOpts.beforeTs)); }

    let rows = [];
    const { ftsMatch } = buildQueryTerms(q, { maxTerms: 12, expandSynonyms: false });
    if (ftsMatch) {
      try {
        rows = shadowDb.prepare(`
          SELECT h.* FROM raw_history_fts f
          JOIN raw_history h ON h.id = CAST(f.raw_id AS INTEGER)
          WHERE ${extraClauses.join(' AND ')} AND raw_history_fts MATCH ?
          ORDER BY h.ts_ms DESC LIMIT ? OFFSET ?
        `).all(...extraParams, ftsMatch, limit, offset);
      } catch {}
    }
    if (rows.length === 0) {
      const likePat = `%${String(q || '').slice(0, 20).replace(/[%_]/g, '')}%`;
      rows = shadowDb.prepare(`
        SELECT h.* FROM raw_history h
        WHERE ${extraClauses.join(' AND ')} ${q ? 'AND h.text LIKE ?' : ''}
        ORDER BY h.ts_ms DESC LIMIT ? OFFSET ?
      `).all(...extraParams, ...(q ? [likePat] : []), limit, offset);
    }
    const items = rows.map(formatHistoryRow);
    return { ok: true, scope, items, rows: items, total: items.length };
  }

  function getHistoryContext(arg1, opts = {}) {
    const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const rawKey = isObj ? String(arg1.scope || arg1.key || 'owner_private') : String(arg1 || 'owner_private');
    const effOpts = isObj ? arg1 : (opts || {});
    const scope = resolveScope(rawKey);
    const before = Math.min(30, Math.max(0, Number(effOpts.before ?? 8)));
    const after = Math.min(30, Math.max(0, Number(effOpts.after ?? 8)));

    let anchorTs = Number(effOpts.aroundTs) || Date.now();
    let anchorRow = null;
    if (Number(effOpts.eventId) > 0) {
      anchorRow = shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? AND id = ?').get(scope, Number(effOpts.eventId));
      if (!anchorRow) return { ok: false, error: '未找到指定历史消息', items: [] };
      anchorTs = Number(anchorRow.ts_ms);
    }
    const prev = shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? AND ts_ms <= ? ORDER BY ts_ms DESC LIMIT ?').all(scope, anchorTs, before + (anchorRow ? 1 : 0)).reverse();
    const next = shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? AND ts_ms > ? ORDER BY ts_ms ASC LIMIT ?').all(scope, anchorTs, after);
    const items = [...prev, ...next].map(formatHistoryRow);
    return { ok: true, scope, anchor: anchorRow ? formatHistoryRow(anchorRow) : null, items };
  }

  // ── 人物档案 & 好感度管理（兼容旧版好感度对象/位置双签名接口） ───────────────────
  function listProfiles({ scope = null, groupId = null, limit = 200 } = {}) {
    const effScope = scope ? resolveScope(scope) : (groupId ? resolveScopeFromArgs(null, groupId) : null);
    const rows = effScope
      ? shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? ORDER BY affection_score DESC, interaction_cnt DESC LIMIT ?').all(effScope, limit)
      : shadowDb.prepare('SELECT * FROM profiles_l3 ORDER BY affection_score DESC, interaction_cnt DESC LIMIT ?').all(limit);
    return rows.map(formatProfileForApi);
  }

  function setMemberAffection(arg1, uinArg, scoreArg, reasonArg = 'manual') {
    const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const scope = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
    const uin = String(isObj ? (arg1.uin ?? arg1.userId ?? '') : (uinArg ?? '')).trim();
    const score = isObj ? Number(arg1.score ?? arg1.affinity ?? 0) : Number(scoreArg ?? 0);
    const reason = isObj ? String(arg1.reason || 'manual') : String(reasonArg || 'manual');
    const clamped = Math.min(100, Math.max(-20, Number.isFinite(score) ? score : 0));
    const existing = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, uin);
    const prev = Number(existing?.affection_score) || 0;
    const nextTrust = isObj && arg1.trust !== undefined ? Math.min(100, Math.max(-20, Number(arg1.trust) || 0)) : (Number(existing?.trust_score) || 0);
    const nextIntimacy = isObj && arg1.intimacy !== undefined ? Math.min(100, Math.max(-20, Number(arg1.intimacy) || 0)) : (Number(existing?.intimacy_score) || 0);
    const prof = writeProfileToDiskAndShadow(rootDir, shadowDb, {
      ...(existing || {}),
      scope,
      uin,
      display_name: (isObj && arg1.nickname) || existing?.display_name || uin,
      affection_score: clamped,
      trust_score: nextTrust,
      intimacy_score: nextIntimacy,
      aliases: existing ? JSON.parse(existing.aliases_json || '[]') : [],
      tags: existing ? JSON.parse(existing.tags_json || '[]') : [],
    });
    runtimeDb.prepare(`
      INSERT INTO member_affection_logs (scope, uin, delta, after_score, reason, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(scope, uin, clamped - prev, clamped, oneLine(reason, 120), Date.now());
    return {
      ok: true,
      profile: formatProfileForApi(prof),
      afterScore: clamped,
      afterTrust: nextTrust,
      afterIntimacy: nextIntimacy,
      stage: getAffectionStage(clamped),
    };
  }

  function applyAffectionDelta(arg1, uinArg, deltaArg, reasonArg = '') {
    const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const scope = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
    const uin = String(isObj ? (arg1.uin ?? arg1.userId ?? '') : (uinArg ?? '')).trim();
    const delta = isObj ? (Number(arg1.delta) || 0) : (Number(deltaArg) || 0);
    const trustDelta = isObj ? (Number(arg1.trustDelta) || 0) : 0;
    const intimacyDelta = isObj ? (Number(arg1.intimacyDelta) || 0) : 0;
    const reason = isObj ? String(arg1.reason || '') : String(reasonArg || '');
    const existing = shadowDb.prepare('SELECT affection_score, trust_score, intimacy_score FROM profiles_l3 WHERE scope = ? AND uin = ?').get(scope, uin);
    const nextScore = (Number(existing?.affection_score) || 0) + delta;
    const nextTrust = (Number(existing?.trust_score) || 0) + trustDelta;
    const nextIntimacy = (Number(existing?.intimacy_score) || 0) + intimacyDelta;
    return setMemberAffection({
      scope,
      uin,
      nickname: isObj ? arg1.nickname : undefined,
      score: nextScore,
      trust: nextTrust,
      intimacy: nextIntimacy,
      reason,
    });
  }

  // ── 3D 星图快照（完全对接别抛下我 starmap-v3.html 数据契约） ──────────────────
  function getStarfieldSnapshot({ scope = 'all' } = {}) {
    const targetScope = scope && scope !== 'all' ? resolveScope(scope) : null;
    const rawCards = targetScope
      ? shadowDb.prepare(`SELECT * FROM memory_cards WHERE scope = ? AND lifecycle_status != 'archived' ORDER BY event_ts_ms DESC LIMIT 3000`).all(targetScope)
      : shadowDb.prepare(`SELECT * FROM memory_cards WHERE lifecycle_status != 'archived' ORDER BY event_ts_ms DESC LIMIT 3000`).all();
    const cards = rawCards.map(formatCardForApi);

    const edges = targetScope
      ? shadowDb.prepare('SELECT * FROM memory_edges WHERE scope = ?').all(targetScope)
      : shadowDb.prepare('SELECT * FROM memory_edges').all();

    const todayStr = toBeijingDateParts().dateStr;
    const hotChunks = targetScope
      ? shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE scope = ? AND date_str = ? ORDER BY ended_at_ms DESC').all(targetScope, todayStr)
      : shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE date_str = ? ORDER BY ended_at_ms DESC').all(todayStr);

    const scopesList = shadowDb.prepare('SELECT DISTINCT scope FROM memory_cards').all().map((r) => r.scope);
    if (!scopesList.includes('owner_private')) scopesList.unshift('owner_private');

    const docs = readL0Docs();
    const candidates = runtimeDb.prepare(`SELECT * FROM l0_candidate_audit WHERE status = 'pending' ORDER BY hit_count DESC, last_hit_ms DESC LIMIT 30`).all();
    const batches = runtimeDb.prepare('SELECT * FROM distill_batches ORDER BY started_at_ms DESC LIMIT 12').all();
    const promotions = runtimeDb.prepare(`SELECT * FROM distill_promotions WHERE status = 'pending' ORDER BY created_at_ms DESC LIMIT 20`).all();
    const corrupt = shadowDb.prepare(`SELECT file_path, error_msg FROM indexed_files WHERE parse_status = 'corrupt'`).all();

    return {
      ok: true,
      version: 'v3.0',
      storageDir: rootDir,
      scopes: scopesList,
      cards,
      edges,
      hotChunks,
      l0Data: docs,
      l0Candidates: candidates,
      distillState: { batches, promotions },
      circadian: circadian.getStatus(),
      engineHealth: {
        shadowPath,
        runtimePath,
        fts5Ok: true,
        nodeVersion: process.versions.node,
        corruptFiles: corrupt,
        embeddingCircuit: getEmbeddingCircuitState(runtimeDb),
        migration: migrationResult,
      },
      ledgersSummary: {
        selfFactsCount: Number(shadowDb.prepare(`SELECT COUNT(*) AS n FROM self_facts WHERE status = 'active'`).get()?.n) || 0,
        openPromisesCount: Number(shadowDb.prepare(`SELECT COUNT(*) AS n FROM promises WHERE status IN ('open','reminded')`).get()?.n) || 0,
        specialDaysCount: Number(shadowDb.prepare('SELECT COUNT(*) AS n FROM special_days').get()?.n) || 0,
        diariesCount: Number(shadowDb.prepare('SELECT COUNT(*) AS n FROM diary_entries').get()?.n) || 0,
        tombstonesCount: Number(runtimeDb.prepare('SELECT COUNT(*) AS n FROM tombstones').get()?.n) || 0,
      },
    };
  }

  /** 兼容旧版 /api/memory-v2/overview 与仪表盘总览 */
  function getOverview(opts = {}) {
    const effScope = opts?.groupId ? resolveScopeFromArgs(null, opts.groupId) : 'all';
    const snap = getStarfieldSnapshot({ scope: effScope });
    const profiles = listProfiles({ groupId: opts?.groupId || null, limit: 200 });
    const totalRawHistory = Number(shadowDb.prepare('SELECT COUNT(*) AS n FROM raw_history').get()?.n) || 0;
    const dlqPending = Number(runtimeDb.prepare(`SELECT COUNT(*) AS n FROM processed_chunks WHERE status = 'dead_letter'`).get()?.n) || 0;
    const dmProfiles = profiles.filter((p) => p.scope === 'owner_private').length;
    const conflictsCount = Number(shadowDb.prepare(`SELECT COUNT(*) AS n FROM memory_cards WHERE lifecycle_status = 'superseded'`).get()?.n) || 0;
    const wikiPages = snap.cards.filter((c) => c.tier === 'L0' || c.tier === 'L1').length + (snap.ledgersSummary?.diariesCount || 0);
    return {
      ok: true,
      engineVersion: 'memory-v3',
      storageDir: rootDir,
      totalFacts: snap.cards.length,
      totalProfiles: profiles.length,
      totalEdges: snap.edges.length,
      totalHotChunks: snap.hotChunks.length,
      totalRawHistory,
      counts: {
        l0: totalRawHistory,
        l1: snap.cards.length,
        l2: profiles.length,
        wikiPages,
        dmProfiles,
        conflicts: conflictsCount,
        facts: snap.cards.length,
        profiles: profiles.length,
        edges: snap.edges.length,
        hotChunks: snap.hotChunks.length,
        rawEvents: totalRawHistory,
        dlqPending,
      },
      recentFacts: snap.cards.slice(0, 60),
      profiles,
      tierCounts: {
        L0: snap.cards.filter((c) => c.tier === 'L0').length,
        HOT: snap.hotChunks.length,
        L1: snap.cards.filter((c) => c.tier === 'L1').length,
        L2: snap.cards.filter((c) => c.tier === 'L2').length,
        dormant: snap.cards.filter((c) => c.lifecycle_status === 'dormant').length,
      },
      circadian: snap.circadian,
      ledgersSummary: snap.ledgersSummary,
      engineHealth: snap.engineHealth,
      recentTimeline: getTodayTimelineDigest(shadowDb, 'owner_private', { maxItems: 20, maxChars: 1600 }),
    };
  }

  /** 外部 Embedding 写入接口（供配置了外部向量端点时更新真语义向量） */
  function upsertCardEmbedding(cardId, vecFloat32, modelId = 'external') {
    const card = shadowDb.prepare('SELECT id, scope, title, body FROM memory_cards WHERE id = ?').get(String(cardId));
    if (!card || !(vecFloat32 instanceof Float32Array) || vecFloat32.length === 0) return false;
    const hash = sha256Hex(`${card.title}\n${card.body}`);
    shadowDb.prepare(`
      INSERT INTO card_embeddings (card_id, scope, model_id, dim, content_hash, vec_blob, updated_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(card_id) DO UPDATE SET
        model_id=excluded.model_id, dim=excluded.dim, content_hash=excluded.content_hash,
        vec_blob=excluded.vec_blob, updated_at_ms=excluded.updated_at_ms
    `).run(card.id, card.scope, String(modelId), vecFloat32.length, hash, float32ToBlob(vecFloat32), Date.now());
    return true;
  }

  function getEmbeddingStats(activeModel = 'local-hash-128') {
    const totalFacts = Number(shadowDb.prepare(`SELECT COUNT(*) AS n FROM memory_cards WHERE lifecycle_status IN ('active','dormant')`).get()?.n) || 0;
    const embeddedFacts = Number(shadowDb.prepare('SELECT COUNT(*) AS n FROM card_embeddings').get()?.n) || 0;
    const models = shadowDb.prepare('SELECT model_id, COUNT(*) AS count FROM card_embeddings GROUP BY model_id').all();
    return {
      totalFacts,
      embeddedFacts,
      missingFacts: Math.max(0, totalFacts - embeddedFacts),
      activeModel,
      models,
      circuit: getEmbeddingCircuitState(runtimeDb),
    };
  }

  // ── 完整暴露 V3 新能力 + 现役 sqliteMemory 全量兼容方法 ──────────────────────
  return {
    version: '3.0.0',
    memoryRoot: rootDir,
    dbPath: shadowPath,
    shadowPath,
    runtimePath,
    shadowDb,
    runtimeDb,
    circadian,

    // 核心读写与召回
    resolveScope,
    recordEvent,
    recordTimelineNote,
    recall,
    recallAsync,
    recallOwnerSoftContextForGroup: (opts) => recallOwnerSoftContextForGroup({ shadowDb, ...(opts || {}) }),
    isSafeForGroupSoftSandbox,
    buildFrozenZoneABlock,
    buildPromptInjection,
    inheritSessionCooldowns: (oldSid, newSid) => inheritSessionCooldowns(runtimeDb, oldSid, newSid),
    saveSessionHandoff: (opts) => saveSessionHandoff(runtimeDb, { ...opts, scope: resolveScope(opts?.scope || 'owner_private') }),
    getSessionHandoff: (rawKey) => getSessionHandoff(runtimeDb, resolveScope(rawKey)),
    getTodayTimeline: (rawKey, opts) => getTodayTimelineDigest(shadowDb, resolveScope(rawKey), opts),

    // 卡片 CRUD / 隐私 / 墓碑
    addFact,
    updateFact,
    archiveFact: (id) => deleteFact(id, { hard: false, createTombstone: false }),
    restoreFact,
    pinFact,
    deleteFact,
    commitBotSelfMemory: (input = {}) => {
      const sc = resolveScope(input.scope || input.key || '');
      return commitBotSelfMemoryCore({
        rootDir,
        shadowDb,
        runtimeDb,
        ...input,
        scope: sc,
        isOwnerPrivate: Boolean(input.isOwnerPrivate) && sc === 'owner_private',
      });
    },
    queryTopAnchorTitles: (rawKey = 'owner_private', opts = {}) => queryTopAnchorTitles(shadowDb, resolveScope(rawKey), opts),
    collectSessionRetractions: (opts = {}) => collectSessionRetractions(shadowDb, runtimeDb, {
      ...opts,
      scope: resolveScope(opts?.scope || 'owner_private'),
    }),
    updateVisibilityBatch,
    addTombstone: (opts) => addTombstone(runtimeDb, { ...opts, scope: resolveScope(opts?.scope || 'owner_private') }),
    matchesTombstone: (rawKey, text) => matchesTombstone(runtimeDb, resolveScope(rawKey), text),
    listTombstones: (limit = 50) => runtimeDb.prepare('SELECT * FROM tombstones ORDER BY created_at_ms DESC LIMIT ?').all(limit),
    deleteTombstone: (tombId) => { runtimeDb.prepare('DELETE FROM tombstones WHERE tomb_id = ?').run(String(tombId)); return { ok: true }; },

    // 热区转正 & L0 审批
    promoteHotChunkToL1: (chunkId, edits) => promoteHotChunkToL1(rootDir, shadowDb, runtimeDb, chunkId, edits),
    readL0Docs,
    saveL0Doc,
    proposeL0Candidate: (opts) => proposeL0Candidate(runtimeDb, { ...opts, sourceScope: resolveScope(opts?.sourceScope || 'owner_private') }),
    decideL0Candidate: (factKey, action, { target = 'public', editedValue = '' } = {}) => {
      const row = runtimeDb.prepare('SELECT * FROM l0_candidate_audit WHERE fact_key = ?').get(String(factKey));
      if (!row) return { ok: false, error: '未找到该 L0 候选' };
      if (action === 'approve') {
        const finalTarget = row.source_scope !== 'owner_private' ? 'public' : (target === 'private' ? 'private' : 'public');
        const text = sanitizeForDisk(editedValue || row.proposed_text);
        if (finalTarget === 'public' && detectPrivacyFlag(text).sensitive) {
          return { ok: false, status: 403, error: '内容命中高危敏感词，禁止写入公开 L0' };
        }
        const cur = readL0Docs()[finalTarget];
        const next = `${cur.trimEnd()}\n- ${text}\n`;
        const saveRes = saveL0Doc(finalTarget, next);
        if (!saveRes.ok) return saveRes;
        runtimeDb.prepare(`UPDATE l0_candidate_audit SET status = 'approved' WHERE fact_key = ?`).run(String(factKey));
        return { ok: true, factKey, action: 'approved', target: finalTarget };
      }
      runtimeDb.prepare(`UPDATE l0_candidate_audit SET status = 'rejected' WHERE fact_key = ?`).run(String(factKey));
      return { ok: true, factKey, action: 'rejected' };
    },

    // 多跳图谱与星图快照
    rebuildGraphEdges: (opts) => rebuildGraphEdges(shadowDb, opts),
    getGraphHops: ({ rootId, scope, depth = 3, limit = 120 }) => getGraphHops(shadowDb, { rootId, scope: resolveScope(scope), depth, limit }),
    getStarfieldSnapshot,
    getStarMapGraph: (opts = {}) => getStarfieldSnapshot(opts),

    // Auto-Dream 可回滚蒸馏 & 轻量日记 / 周结
    runDistillation: (opts = {}) => runAutoDreamDistillation(rootDir, shadowDb, runtimeDb, opts),
    runSleepConsolidation: (opts = {}) => {
      const dRes = runAutoDreamDistillation(rootDir, shadowDb, runtimeDb, { triggerSource: 'scheduled_daily', ...opts });
      const diaryRes = synthesizeDailyDiaryIfNeeded(rootDir, shadowDb, { scope: 'owner_private', mood: getMoodState?.()?.moodLabel || '安静' });
      const bj = toBeijingDateParts();
      const weeklyRes = bj.dayOfWeek === 0 ? runWeeklyExperienceDigest(rootDir, shadowDb, runtimeDb, { scope: 'owner_private' }) : null;
      return { ok: true, distill: dRes, diary: diaryRes, weekly: weeklyRes };
    },
    runSleepConsolidationAsync: async (opts = {}) => {
      const dRes = runAutoDreamDistillation(rootDir, shadowDb, runtimeDb, { triggerSource: 'scheduled_daily', ...opts });
      let llmDistill = null;
      if (opts.enableSleepLlmDistill !== false && (opts.semanticAux || opts.llmConsolidate)) {
        try {
          llmDistill = await runSleepLlmDistillation({
            rootDir,
            shadowDb,
            runtimeDb,
            semanticAux: opts.semanticAux || null,
            llmConsolidate: opts.llmConsolidate || null,
            scope: resolveScope(opts.scope || 'owner_private'),
            maxChunks: Number(opts.maxChunks) || 6,
            nowMs: Number(opts.nowMs) || Date.now(),
          });
        } catch (err) {
          llmDistill = { ok: false, error: err?.message || String(err) };
        }
      }
      const diaryRes = synthesizeDailyDiaryIfNeeded(rootDir, shadowDb, { scope: 'owner_private', mood: getMoodState?.()?.moodLabel || '安静' });
      const bj = toBeijingDateParts();
      const weeklyRes = bj.dayOfWeek === 0 ? runWeeklyExperienceDigest(rootDir, shadowDb, runtimeDb, { scope: 'owner_private' }) : null;
      return { ok: true, distill: dRes, llmDistill, diary: diaryRes, weekly: weeklyRes };
    },
    rollbackDistillOp: (opId, opts) => rollbackDistillOp(rootDir, shadowDb, runtimeDb, opId, opts),
    rollbackDistillBatch: (batchId, opts) => rollbackDistillBatch(rootDir, shadowDb, runtimeDb, batchId, opts),
    listDistillBatches: (limit = 15) => {
      const batches = runtimeDb.prepare('SELECT * FROM distill_batches ORDER BY started_at_ms DESC LIMIT ?').all(limit);
      return batches.map((b) => ({
        ...b,
        ops: runtimeDb.prepare('SELECT op_id, seq_no, op_kind, scope, card_id, title_snapshot, detail_text, reverted FROM distill_ops WHERE batch_id = ? ORDER BY seq_no ASC').all(b.batch_id),
      }));
    },
    decideDistillPromotion: (promoId, accept) => {
      const p = runtimeDb.prepare('SELECT * FROM distill_promotions WHERE promo_id = ?').get(String(promoId));
      if (!p) return { ok: false, error: '未找到晋升建议' };
      if (accept) {
        if (p.target_type === 'hot_chunk') promoteHotChunkToL1(rootDir, shadowDb, runtimeDb, p.target_id);
        else updateFact(p.target_id, { tier: 'L1', importance: 0.86, lifecycle_status: 'active' });
      }
      runtimeDb.prepare(`UPDATE distill_promotions SET status = ?, decided_at_ms = ? WHERE promo_id = ?`)
        .run(accept ? 'accepted' : 'rejected', Date.now(), String(promoId));
      return { ok: true, promoId, status: accept ? 'accepted' : 'rejected' };
    },

    // 日记 & 周结
    listDiaries: (limit = 30) => shadowDb.prepare('SELECT * FROM diary_entries ORDER BY date_str DESC LIMIT ?').all(limit),
    saveDiary: (entry) => writeDiaryEntryToDiskAndShadow(rootDir, shadowDb, entry),
    synthesizeDailyDiaryIfNeeded: (opts) => synthesizeDailyDiaryIfNeeded(rootDir, shadowDb, opts),
    runWeeklyExperienceDigest: (opts) => runWeeklyExperienceDigest(rootDir, shadowDb, runtimeDb, opts),

    // 三大认知账本
    recordSelfFactsFromReply,
    listSelfFacts,
    deleteSelfFact,
    addPromise,
    completePromise,
    cancelPromise,
    markPromiseNotified,
    listPromises,
    listDuePromises,
    addSpecialDay,
    removeSpecialDay,
    listSpecialDays,
    listUpcomingSpecialDays,

    // 人物档案 & 好感 & 历史检索
    listProfiles,
    upsertProfile: (prof = {}) => writeProfileToDiskAndShadow(rootDir, shadowDb, {
      ...prof,
      scope: resolveScopeFromArgs(prof.scope, prof.groupId),
      uin: String(prof.uin ?? prof.userId ?? prof.user_id ?? ''),
      display_name: prof.display_name || prof.nickname || String(prof.uin ?? prof.userId ?? ''),
      summary_body: prof.summary_body ?? prof.summary ?? '',
    }),
    deleteProfile: (arg1, uinArg) => {
      const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const sc = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
      const uin = String(isObj ? (arg1.uin ?? arg1.userId ?? '') : (uinArg ?? ''));
      const row = shadowDb.prepare('SELECT file_path FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, uin);
      if (row?.file_path && fs.existsSync(row.file_path)) {
        try { fs.unlinkSync(row.file_path); } catch {}
      }
      shadowDb.prepare('DELETE FROM profiles_l3 WHERE scope = ? AND uin = ?').run(sc, uin);
      return { ok: true };
    },
    getAffectionConfig: () => ({ ...affCfg }),
    setAffectionConfig: (patch) => { affCfg = normalizeAffectionConfig({ ...affCfg, ...patch }); return { ...affCfg }; },
    setMemberAffection,
    applyAffectionDelta,
    listAffectionLogs: (rawKey, uin, limit = 30) => runtimeDb.prepare('SELECT * FROM member_affection_logs WHERE scope = ? AND uin = ? ORDER BY created_at_ms DESC LIMIT ?').all(resolveScope(rawKey), String(uin), limit),
    getAffectionOverview: (opts = {}) => ({ ok: true, config: affCfg, profiles: listProfiles({ groupId: opts?.groupId || null, limit: 100 }) }),
    searchHistory,
    getHistoryContext,

    // 向量 & 索引重建 & 白盒诊断
    upsertCardEmbedding,
    upsertFactEmbedding: (arg1, vecArg, modelArg = 'external') => {
      if (arg1 && typeof arg1 === 'object' && !Array.isArray(arg1)) {
        const vec = arg1.vector instanceof Float32Array ? arg1.vector : (Array.isArray(arg1.vector) ? new Float32Array(arg1.vector) : null);
        return vec ? upsertCardEmbedding(arg1.factId || arg1.cardId, vec, arg1.model || arg1.modelId || 'external') : false;
      }
      return upsertCardEmbedding(arg1, vecArg, modelArg);
    },
    getEmbeddingStats,
    getRecallTraces: ({ scope = null, limit = 40 } = {}) => {
      const rows = scope
        ? runtimeDb.prepare('SELECT * FROM recall_traces WHERE scope = ? ORDER BY created_at_ms DESC LIMIT ?').all(resolveScope(scope), limit)
        : runtimeDb.prepare('SELECT * FROM recall_traces ORDER BY created_at_ms DESC LIMIT ?').all(limit);
      return rows.map((r) => ({
        ...r,
        query_tokens: (() => { try { return JSON.parse(r.query_tokens_json || '[]'); } catch { return []; } })(),
        candidates: (() => { try { return JSON.parse(r.candidates_json || '[]'); } catch { return []; } })(),
      }));
    },
    listRecentRecalls: (arg = 30) => {
      if (arg && typeof arg === 'object') {
        const lim = Number(arg.limit) || 30;
        return arg.scope
          ? runtimeDb.prepare('SELECT * FROM recall_traces WHERE scope = ? ORDER BY created_at_ms DESC LIMIT ?').all(resolveScope(arg.scope), lim)
          : runtimeDb.prepare('SELECT * FROM recall_traces ORDER BY created_at_ms DESC LIMIT ?').all(lim);
      }
      return runtimeDb.prepare('SELECT * FROM recall_traces ORDER BY created_at_ms DESC LIMIT ?').all(Number(arg) || 30);
    },
    rebuildShadowIndex: () => rebuildShadowIndexFromDisk(rootDir, shadowDb, { rebuildEdgesFn: rebuildGraphEdges }),
    getOverview,

    // ── 现役 sqliteMemory 全量方法兼容桥接层（确保全部旧路由/MCP/调度器零报错） ──
    lastSleepTime: () => Number(runtimeDb.prepare('SELECT finished_at_ms FROM distill_batches ORDER BY started_at_ms DESC LIMIT 1').get()?.finished_at_ms) || 0,
    episodes: {
      buildPromptInjection: () => '',
      recall: () => null,
      track: () => {},
      timeline: (rawKey, q = '', offset = 0) => {
        const sc = resolveScope(rawKey);
        const off = Math.max(0, Number(offset) || 0);
        const rows = shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE scope = ? ORDER BY ended_at_ms DESC LIMIT 20 OFFSET ?').all(sc, off);
        return { ok: true, items: rows, more: rows.length >= 20 };
      },
      listEpisodes: ({ scope = null, limit = 30 } = {}) => {
        const rows = scope
          ? shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE scope = ? ORDER BY ended_at_ms DESC LIMIT ?').all(resolveScope(scope), limit)
          : shadowDb.prepare('SELECT * FROM today_hot_chunks ORDER BY ended_at_ms DESC LIMIT ?').all(limit);
        return rows;
      },
      recordMessage: () => null,
      refreshAll: () => ({ ok: true }),
    },
    clearRecentInjections: (rawKey) => {
      if (!rawKey) return;
      runtimeDb.prepare('DELETE FROM injection_cooldowns WHERE session_id = ?').run(String(rawKey));
    },
    touchRecalledFacts: (ids, opts = {}) => touchRecalledCardsV3(rootDir, shadowDb, ids, opts),
    explainRecall: (opts = {}) => recall(opts.scope || 'owner_private', opts.query || '', { ...opts, bypassCooldown: true, recordTrace: true }),
    pickDormantFact: ({ scope = 'owner_private', minIdleDays = 7, nowMs = Date.now() } = {}) => {
      const sc = resolveScope(scope);
      const cutoff = nowMs - Math.max(1, Number(minIdleDays) || 7) * 86_400_000;
      const row = shadowDb.prepare(`
        SELECT * FROM memory_cards
        WHERE scope = ? AND lifecycle_status IN ('active','dormant') AND last_referenced_ms <= ?
        ORDER BY importance DESC, last_referenced_ms ASC LIMIT 1
      `).get(sc, cutoff);
      return row ? formatCardForApi(row) : null;
    },
    undoSupersedeFact: (id) => updateFact(id, { lifecycle_status: 'active', superseded_by: null }),
    getMemberDetail: (arg1, uinArg) => {
      const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const sc = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
      const uin = String(isObj ? (arg1.uin ?? arg1.userId ?? '') : (uinArg ?? ''));
      const rawProf = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, uin);
      const facts = shadowDb.prepare(`
        SELECT c.* FROM memory_cards c
        JOIN card_participants p ON p.card_id = c.id
        WHERE c.scope = ? AND p.uin = ? AND c.lifecycle_status != 'archived'
        ORDER BY c.importance DESC LIMIT 30
      `).all(sc, uin).map(formatCardForApi);
      const relations = runtimeDb.prepare('SELECT * FROM member_relations WHERE scope = ? AND (from_uin = ? OR to_uin = ?)').all(sc, uin, uin);
      return {
        ok: true,
        profile: formatProfileForApi(rawProf),
        facts,
        relations,
        affectionLogs: runtimeDb.prepare('SELECT * FROM member_affection_logs WHERE scope = ? AND uin = ? ORDER BY created_at_ms DESC LIMIT 20').all(sc, uin),
      };
    },
    getMemberAffinity: (groupIdOrKey, uin) => {
      const sc = resolveScopeFromArgs(null, groupIdOrKey);
      const prof = shadowDb.prepare('SELECT affection_score, trust_score, intimacy_score FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, String(uin || ''));
      return prof ? { score: prof.affection_score, trust: prof.trust_score, intimacy: prof.intimacy_score } : { score: 0, trust: 0, intimacy: 0 };
    },
    collectMemberContextBundle: (arg1, uinArg) => {
      const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const sc = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
      const uin = String(isObj ? (arg1.uin ?? arg1.userId ?? '') : (uinArg ?? ''));
      return {
        profile: formatProfileForApi(shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, uin)),
        events: shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? AND sender_id = ? ORDER BY ts_ms DESC LIMIT 30').all(sc, uin).map(formatHistoryRow),
      };
    },
    listMemberEvents: (arg1, uinArg, limitArg = 40) => {
      const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const sc = isObj ? resolveScopeFromArgs(arg1.scope, arg1.groupId) : resolveScope(arg1);
      const uin = isObj ? String(arg1.uin ?? arg1.userId ?? '') : String(uinArg ?? '');
      const limit = isObj ? (Number(arg1.limit) || 40) : (Number(limitArg) || 40);
      const rows = uin
        ? shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? AND sender_id = ? ORDER BY ts_ms DESC LIMIT ?').all(sc, uin, limit)
        : shadowDb.prepare('SELECT * FROM raw_history WHERE scope = ? ORDER BY ts_ms DESC LIMIT ?').all(sc, limit);
      return rows.map(formatHistoryRow);
    },
    listHistoryPage: ({ scope = null, beforeId = 0, beforeTs = 0, limit = 60, offset = 0 } = {}) => {
      const clauses = [];
      const params = [];
      if (scope) { clauses.push('scope = ?'); params.push(resolveScope(scope)); }
      if (Number(beforeId) > 0) { clauses.push('id < ?'); params.push(Number(beforeId)); }
      if (Number(beforeTs) > 0) { clauses.push('ts_ms < ?'); params.push(Number(beforeTs)); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = shadowDb.prepare(`SELECT * FROM raw_history ${where} ORDER BY ts_ms DESC LIMIT ? OFFSET ?`).all(...params, limit, offset).map(formatHistoryRow);
      return { ok: true, items: rows, rows, total: rows.length };
    },
    upsertRelation: ({ scope = 'owner_private', fromUserId, toUserId, relationType = 'related', note = '', strength = 0.5 } = {}) => {
      const sc = resolveScope(scope);
      runtimeDb.prepare(`
        INSERT INTO member_relations (scope, from_uin, to_uin, relation_type, note, strength, updated_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(scope, from_uin, to_uin) DO UPDATE SET
          relation_type=excluded.relation_type, note=excluded.note, strength=excluded.strength, updated_at_ms=excluded.updated_at_ms
      `).run(sc, String(fromUserId || ''), String(toUserId || ''), String(relationType), oneLine(note, 160), Number(strength) || 0.5, Date.now());
      return { ok: true };
    },
    deleteRelation: (id) => { runtimeDb.prepare('DELETE FROM member_relations WHERE id = ?').run(Number(id) || 0); return { ok: true }; },
    getGroupDetail: (rawKey) => {
      const sc = resolveScope(rawKey);
      return {
        ok: true,
        scope: sc,
        facts: shadowDb.prepare(`SELECT * FROM memory_cards WHERE scope = ? AND lifecycle_status != 'archived' ORDER BY importance DESC LIMIT 50`).all(sc).map(formatCardForApi),
        profiles: listProfiles({ scope: sc, limit: 80 }),
        hotChunks: shadowDb.prepare('SELECT * FROM today_hot_chunks WHERE scope = ? ORDER BY ended_at_ms DESC LIMIT 20').all(sc),
      };
    },
    saveGroupMemory: (arg1, summaryArg) => {
      const isObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const rawKey = isObj ? (arg1.scope || arg1.groupId || 'owner_private') : arg1;
      const summary = isObj ? (arg1.summary || arg1.content || arg1.atmosphere || '') : summaryArg;
      return addFact({ scope: rawKey, title: '群聊记忆摘要', body: summary, kind: 'narrative', importance: 0.78, tags: ['群聊摘要'] });
    },
    listConflicts: () => shadowDb.prepare(`SELECT * FROM memory_cards WHERE lifecycle_status = 'superseded' ORDER BY last_referenced_ms DESC LIMIT 40`).all().map(formatCardForApi),
    resolveConflict: () => ({ ok: true }),
    listDlq: () => runtimeDb.prepare(`SELECT * FROM processed_chunks WHERE status = 'dead_letter' ORDER BY updated_at_ms DESC LIMIT 50`).all(),
    getDlqStats: () => ({ pending: Number(runtimeDb.prepare(`SELECT COUNT(*) AS n FROM processed_chunks WHERE status = 'dead_letter'`).get()?.n) || 0 }),
    replayDlqItem: (id) => {
      runtimeDb.prepare(`UPDATE processed_chunks SET status = 'pending', attempt_count = 0, updated_at_ms = ? WHERE chunk_id = ?`).run(Date.now(), String(id));
      return { ok: true };
    },
    replayAllPendingDlq: () => {
      runtimeDb.prepare(`UPDATE processed_chunks SET status = 'pending', attempt_count = 0, updated_at_ms = ? WHERE status = 'dead_letter'`).run(Date.now());
      return { ok: true };
    },
    discardDlqItem: (id) => {
      runtimeDb.prepare('DELETE FROM processed_chunks WHERE chunk_id = ?').run(String(id));
      return { ok: true };
    },
    listWikiPages: (opts = {}) => {
      const sc = opts?.scope ? resolveScope(opts.scope) : null;
      const lim = Number(opts?.limit) || 40;
      const rows = sc
        ? shadowDb.prepare(`SELECT id, id AS wikiKey, scope, title, body AS content, body AS markdown, event_date, importance FROM memory_cards WHERE scope = ? AND tier IN ('L0','L1') AND lifecycle_status = 'active' ORDER BY importance DESC LIMIT ?`).all(sc, lim)
        : shadowDb.prepare(`SELECT id, id AS wikiKey, scope, title, body AS content, body AS markdown, event_date, importance FROM memory_cards WHERE tier IN ('L0','L1') AND lifecycle_status = 'active' ORDER BY importance DESC LIMIT ?`).all(lim);
      return rows;
    },
    getWikiPage: (id) => shadowDb.prepare('SELECT id, id AS wikiKey, scope, title, body AS content, body AS markdown, event_date, importance FROM memory_cards WHERE id = ?').get(String(id)) || null,
    rebuildWikiPages: () => ({ ok: true, rebuilt: 0 }),
    getArchiveIndex: (opts = {}) => {
      const sc = opts?.scope ? resolveScope(opts.scope) : 'owner_private';
      const diaries = shadowDb.prepare('SELECT date_str, mood, content FROM diary_entries ORDER BY date_str DESC LIMIT 12').all();
      const topCards = shadowDb.prepare(`SELECT title, tier, event_date FROM memory_cards WHERE scope = ? AND tier IN ('L0','L1') AND lifecycle_status = 'active' ORDER BY importance DESC LIMIT 12`).all(sc);
      const lines = [];
      if (topCards.length) lines.push(`核心记忆目录：${topCards.map((c) => `[${c.tier}]${c.title}`).join('、')}`);
      if (diaries.length) lines.push(`近期手账：${diaries.slice(0, 5).map((d) => `${d.date_str}(${d.mood})`).join('、')}`);
      return { ok: true, formatted: lines.join('\n'), diaries, cards: topCards };
    },
    getWordGraph: (rawKey) => ({ scope: resolveScope(rawKey || 'owner_private'), edges: shadowDb.prepare('SELECT * FROM memory_edges WHERE scope = ? LIMIT 200').all(resolveScope(rawKey || 'owner_private')) }),
    rebuildWordGraphForScope: (rawKey) => rebuildGraphEdges(shadowDb, { scope: rawKey ? resolveScope(rawKey) : null }),
    listWatermarks: () => runtimeDb.prepare('SELECT * FROM processed_chunks ORDER BY updated_at_ms DESC LIMIT 40').all(),
    consolidateMemberAsync: async (opts = {}) => {
      const sc = resolveScopeFromArgs(opts?.scope, opts?.groupId);
      const uin = String(opts?.uin ?? opts?.userId ?? '').trim();
      if (!uin || !opts?.semanticAux) return { ok: true, skipped: 'no_semantic_aux', note: 'Memory V3 已通过 Auto-Dream 统一整理' };
      return consolidateMemberProfileWithLlm({
        rootDir,
        shadowDb,
        semanticAux: opts.semanticAux,
        scope: sc,
        uin,
        worldEndOwnedOwnerL3: Boolean(opts?.worldEndOwnedOwnerL3),
        nowMs: Number(opts?.nowMs) || Date.now(),
      });
    },
    flushBacklog: () => ({ ok: true }),
    backfillFromSocialV2: () => ({ ok: true, skipped: true }),
    mergeOwnerAffectionNow: () => ({ ok: true }),
    mergeAllUsersAffectionNow: () => ({ ok: true }),
    syncMissingEmbeddings: async () => ({ ok: true, synced: 0 }),
    recallPublicMemeL2: (opts = {}) => recallPublicMemeL2({ shadowDb, ...opts }),
    getRelationalScript: ({ scope = '', uin = '', nowMs = Date.now() } = {}) => {
      const sc = resolveScope(scope || 'owner_private');
      const uid = String(uin || '').trim();
      if (!uid || sc === 'owner_private') return applyRelationalSoftDrift({}, nowMs).script;
      const row = shadowDb.prepare('SELECT relational_script_json FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, uid);
      return applyRelationalSoftDrift(row?.relational_script_json, nowMs).script;
    },
    updateRelationalScript: ({ scope = '', uin = '', signals = {}, nowMs = Date.now() } = {}) => {
      const sc = resolveScope(scope || 'owner_private');
      const uid = String(uin || '').trim();
      if (!uid || sc === 'owner_private') return { ok: false, skipped: 'owner_private_or_missing_uin' };
      const existing = shadowDb.prepare('SELECT * FROM profiles_l3 WHERE scope = ? AND uin = ?').get(sc, uid);
      const res = applyRelationalScriptSignals(existing?.relational_script_json, signals, nowMs);
      let aliases = [];
      let tags = [];
      try { aliases = JSON.parse(existing?.aliases_json || '[]'); } catch {}
      try { tags = JSON.parse(existing?.tags_json || '[]'); } catch {}
      writeProfileToDiskAndShadow(rootDir, shadowDb, {
        ...(existing || {}),
        scope: sc,
        uin: uid,
        display_name: existing?.display_name || uid,
        aliases,
        tags,
        relational_script: res.script,
        updated_at_ms: Number(nowMs) || Date.now(),
      });
      return { ok: true, ...res };
    },
    recordLoreSeed: (opts = {}) => recordLoreSeed(runtimeDb, { ...opts, scope: resolveScope(opts.scope || 'owner_private') }),
    listPrivateLore: (opts = {}) => listPrivateLore(runtimeDb, { ...opts, scope: opts.scope ? resolveScope(opts.scope) : '' }),
    observeHumanLoreMention: (opts = {}) => observeHumanLoreMention(runtimeDb, { ...opts, scope: resolveScope(opts.scope || 'owner_private') }),
    observeLoreReaction: (opts = {}) => observeLoreReaction(runtimeDb, { ...opts, scope: resolveScope(opts.scope || 'owner_private') }),
    buildPrivateLorePromptBlock: (opts = {}) => buildPrivateLorePromptBlock(runtimeDb, { ...opts, scope: resolveScope(opts.scope || 'owner_private') }),
    getRuntimeDb: () => runtimeDb,
    close: () => dual.checkpointAndClose(),
  };
}
