/**
 * 「世界的尽头 v3.0」微信 Moect 历史 / 增量流适配器 (src/world-end/connectors/wechat-moect.js)
 *
 * 严格遵循蓝图铁律：
 * 1. C 级物理硬隔离：attribution_tier 恒为 'C'，allow_proactive_hook 恒为 0，物理禁止路由至任何场景抓包钩子；
 * 2. 独立统计防污染：每份微信源独自产出 Burst-Turn 分位数、高频口癖 Top 30、深夜比与冷场率写入
 *    world_end_external_sources.baseline_stats_json，绝不写入 QQ raw_history 或污染 QQ 49 桶；
 * 3. 双模式支持：distill_role = 'anchor'（一次性底色深潜）与 'rolling'（按 server_id/create_time 水位线增量消费）；
 * 4. 导入即脱敏：手机号、身份证、银行卡、验证码、密码与 API Key 落盘前彻底抹除。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanStr,
  computeBioDayKey,
  redactSensitivePii,
  RELATION_CONTEXTS,
} from '../schema.js';

const EXCITED_RE = /(?:哈哈+|嘿嘿+|笑死|绝了|太爽|超开心|牛逼|好耶|爱死|冲冲冲|卧槽[!！]+|666|！！！|!!!)/i;
const VULNERABLE_RE = /(?:好累|心累|烦死了|委屈|难过|难受|想哭|崩溃|压力好大|睡不着|失眠|唉|头疼|焦虑|撑不住|不想动|emo|低落|孤单)/i;
const GUARDED_RE = /^(?:[?？]+|算了|随便|哦+|嗯+|行吧?|没事|好吧|是吗|懒得说|随你|随便你|就这样)[。.!！?？~～]*$/;
const DEEP_RE = /(?:其实|说实话|我觉得|问题在于|复盘|反思|规划|人生|价值观|原则|本质|底线|认真说|一直觉得)/;
const EXPLICIT_RULE_RE = /(?:(?:我最|平时最|真的最)(?:讨厌|喜欢|受不了|害怕|在意|需要)|(?:别|不要|千万别)(?:跟我讲道理|冷暴力|敷衍|拿我和|那样说)|(?:每次.{1,16}(?:就会安心|最管用|就开心)))/;

const BURST_GAP_MS = 25_000;
const STOP_TOKENS = new Set([
  '的是', '就是', '不是', '这个', '那个', '什么', '怎么', '可以', '没有', '一下', '知道', '时候', '觉得', '感觉',
  '现在', '然后', '因为', '所以', '但是', '如果', '已经', '还是', '这么', '那么', '我们', '你们', '他们', '自己',
  '今天', '明天', '昨天', '晚上', '早上', '中午', '这里', '那里', '一个', '一些', '东西', '事情', '问题', '真的',
]);

function normalizeTsMs(rawTs) {
  const n = Number(rawTs);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // 秒级时间戳 (< 1e12) 转为毫秒
  return n < 1_000_000_000_000 ? Math.round(n * 1000) : Math.round(n);
}

function classifyMoectKind(msg) {
  const rawType = String(msg?.type ?? msg?.msg_type ?? msg?.kind ?? 'text').trim().toLowerCase();
  if (rawType === '1' || rawType === 'text' || rawType === 'plain') return 'text';
  if (rawType === 'quote' || rawType === 'reply' || rawType === '49' || msg?.quote || msg?.quoted_text || msg?.refer_msg) return 'quote';
  if (rawType === 'emoji' || rawType === '47' || rawType === 'sticker') return 'emoji_stub';
  if (rawType === 'voice' || rawType === '34' || rawType === 'audio') return 'voice_stub';
  if (rawType === 'image' || rawType === '3' || rawType === 'photo') return 'image_stub';
  return 'other_stub';
}

function extractMoectText(msg, kind) {
  if (kind === 'emoji_stub') return '[表情]';
  if (kind === 'voice_stub') {
    const tr = msg?.transcript || msg?.voice_text || msg?.text || '';
    return tr ? `[语音] ${tr}` : '[语音]';
  }
  if (kind === 'image_stub') return '[图片]';
  if (kind === 'other_stub') return '';

  const mainText = String(
    msg?.text ?? msg?.content ?? msg?.message ?? msg?.StrContent ?? msg?.plain ?? '',
  ).trim();
  const quoted = String(
    msg?.quote?.text ?? msg?.quoted_text ?? msg?.refer_msg?.content ?? msg?.refer_text ?? '',
  ).trim();

  if (kind === 'quote' && quoted && mainText) {
    return `[引用:${quoted.slice(0, 48)}] ${mainText}`;
  }
  return mainText;
}

/**
 * 0-Token 外部单条消息信噪比聚类打分（支撑一次性底色蒸馏黄金对比切片）
 */
export function scoreExternalEventSnr(textClean, {
  tsMs = 0,
  isOwner = true,
  kind = 'text',
  replyDelayMs = 0,
  p85Len = 28,
} = {}) {
  if (!isOwner || !textClean || kind.endsWith('_stub')) {
    return { cluster: '', score: 0 };
  }
  const len = textClean.length;
  const bjHour = new Date(tsMs + 8 * 3_600_000).getUTCHours();
  const isLateNight = bjHour >= 0 && bjHour <= 5;

  let cluster = '';
  let score = 0;

  if (EXPLICIT_RULE_RE.test(textClean)) {
    cluster = 'explicit_rule';
    score = 9.0 + Math.min(3, len / 25);
  } else if (VULNERABLE_RE.test(textClean)) {
    cluster = 'vulnerable';
    score = 6.5 + (isLateNight ? 1.5 : 0) + Math.min(2.5, len / 30);
  } else if (GUARDED_RE.test(textClean.replace(/\s+/g, '')) && (replyDelayMs > 180_000 || len <= 3)) {
    cluster = 'guarded';
    score = 5.5 + (replyDelayMs > 600_000 ? 1.8 : 0.6);
  } else if (EXCITED_RE.test(textClean) || len > Math.max(24, p85Len * 1.15)) {
    cluster = 'excited';
    score = 4.8 + (EXCITED_RE.test(textClean) ? 1.6 : 0) + Math.min(2.0, len / 40);
  } else if (len >= 35 || (len >= 18 && DEEP_RE.test(textClean))) {
    cluster = 'deep';
    score = 5.2 + Math.min(3.0, len / 35);
  } else if (isLateNight && len >= 12) {
    cluster = 'vulnerable';
    score = 3.2;
  } else {
    score = Math.min(2.0, len / 20);
  }

  return { cluster, score: Math.round(score * 100) / 100 };
}

/**
 * 解析单份 Moect JSON / JSONL 文件，返回标准化消息数组（只读不改源文件）。
 */
export function parseMoectFile(filePath) {
  const abs = path.resolve(String(filePath || ''));
  const raw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  const trimmed = raw.trim();
  if (!trimmed) return { sessionMeta: {}, messages: [] };

  // 1) 标准 JSON（Moect v2.2.0 导出格式：{ session, messages: [...] } 或顶层数组）
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return { sessionMeta: { fileName: path.basename(abs) }, messages: parsed };
      }
      if (parsed && typeof parsed === 'object') {
        const msgs = Array.isArray(parsed.messages)
          ? parsed.messages
          : (Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed.records) ? parsed.records : []));
        const sessionMeta = {
          fileName: path.basename(abs),
          sessionId: String(parsed.session_id || parsed.wxid || parsed.talker || parsed.session?.id || path.basename(abs, path.extname(abs))),
          displayName: String(parsed.session?.remark || parsed.session?.nickname || parsed.display_name || parsed.nickname || ''),
          exporterVersion: String(parsed.version || parsed.exporter_version || ''),
        };
        return { sessionMeta, messages: msgs };
      }
    } catch {
      // 回落尝试 JSONL
    }
  }

  // 2) JSONL 逐行解析
  const messages = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    try {
      const obj = JSON.parse(l);
      if (obj && typeof obj === 'object') messages.push(obj);
    } catch {}
  }
  return {
    sessionMeta: {
      fileName: path.basename(abs),
      sessionId: path.basename(abs, path.extname(abs)),
    },
    messages,
  };
}

const SKIP_MOECT_DIR_FILES = new Set([
  'resource-report.jsonl',
  'manifest.json',
  'meta.json',
]);

/**
 * 扫描目标路径（单文件或目录）下的全部 Moect JSON/JSONL 文件。
 * 扫描目录时自动跳过 Moect 附带的非聊天资源日志（如 resource-report.jsonl）。
 */
export function resolveMoectFiles(targetPath) {
  const clean = String(targetPath || '').trim();
  if (!clean) return [];
  const abs = path.resolve(clean);
  if (!fs.existsSync(abs)) return [];
  const st = fs.statSync(abs);
  if (st.isFile()) {
    return /\.(?:json|jsonl)$/i.test(abs) ? [abs] : [];
  }
  if (!st.isDirectory()) return [];
  const files = [];
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    if (!ent.isFile()) continue;
    const lower = ent.name.toLowerCase();
    if (SKIP_MOECT_DIR_FILES.has(lower)) continue;
    if (/\.(?:json|jsonl)$/i.test(ent.name)) {
      files.push(path.join(abs, ent.name));
    }
  }
  return files.sort();
}

function quantile(sortedNums, q) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.floor((sortedNums.length - 1) * q)));
  return Math.round(sortedNums[idx] * 10) / 10;
}

/**
 * 计算单份外部源的独立 0-Token Burst-Turn 基线统计（绝不写入 QQ 49 桶）。
 */
export function computeIsolatedSourceBaseline(events = []) {
  const ownerTexts = events.filter((e) => e.is_owner === 1 && !String(e.kind || '').endsWith('_stub') && e.char_len > 0);
  if (!ownerTexts.length) {
    return {
      totalEvents: events.length,
      ownerMsgs: 0,
      ownerTurns: 0,
      p25: 0,
      p50: 0,
      p75: 0,
      p90: 0,
      burstLenAvg: 1,
      lateNightRatio: 0,
      coldReplyRatio: 0,
      topCatchphrases: [],
      spanStartMs: 0,
      spanEndMs: 0,
    };
  }

  const sorted = events.slice().sort((a, b) => a.ts_ms - b.ts_ms);
  const turnLens = [];
  let burstSum = 0;
  let burstCount = 0;
  let curTurnChars = 0;
  let curBubbles = 0;
  let curLastTs = 0;
  let lateNightOwner = 0;
  let coldOwner = 0;
  const ngramFreq = new Map();

  const flush = () => {
    if (curBubbles > 0) {
      turnLens.push(curTurnChars);
      burstSum += curBubbles;
      burstCount += 1;
      curTurnChars = 0;
      curBubbles = 0;
    }
  };

  for (const e of sorted) {
    if (e.is_owner !== 1) {
      flush();
      continue;
    }
    if (String(e.kind || '').endsWith('_stub') || !e.char_len) continue;
    if (curBubbles > 0 && (e.ts_ms - curLastTs) > BURST_GAP_MS) {
      flush();
    }
    curTurnChars += e.char_len;
    curBubbles += 1;
    curLastTs = e.ts_ms;

    const bjH = new Date(e.ts_ms + 8 * 3_600_000).getUTCHours();
    if (bjH >= 0 && bjH <= 5) lateNightOwner += 1;
    if (GUARDED_RE.test(String(e.text_clean || '').replace(/\s+/g, ''))) coldOwner += 1;

    // 轻量 2~4 字中文口癖词频统计
    const zhChunks = String(e.text_clean || '').match(/[\u4e00-\u9fa5]{2,4}/g) || [];
    for (const chunk of zhChunks) {
      const gram = chunk.length <= 3 ? chunk : chunk.slice(0, 2);
      if (STOP_TOKENS.has(gram)) continue;
      ngramFreq.set(gram, (ngramFreq.get(gram) || 0) + 1);
    }
  }
  flush();

  turnLens.sort((a, b) => a - b);
  const topCatchphrases = [...ngramFreq.entries()]
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([term, count]) => ({ term, count }));

  return {
    totalEvents: events.length,
    ownerMsgs: ownerTexts.length,
    ownerTurns: turnLens.length,
    p25: quantile(turnLens, 0.25),
    p50: quantile(turnLens, 0.50),
    p75: quantile(turnLens, 0.75),
    p90: quantile(turnLens, 0.90),
    burstLenAvg: burstCount > 0 ? Math.round((burstSum / burstCount) * 100) / 100 : 1,
    lateNightRatio: Math.round((lateNightOwner / ownerTexts.length) * 1000) / 1000,
    coldReplyRatio: Math.round((coldOwner / ownerTexts.length) * 1000) / 1000,
    topCatchphrases,
    spanStartMs: sorted[0]?.ts_ms || 0,
    spanEndMs: sorted[sorted.length - 1]?.ts_ms || 0,
  };
}

/**
 * 将微信 Moect 源导入或增量同步至 world_end_ext_events（物理隔离于 raw_history & QQ 49 桶）。
 */
export function ingestWeChatMoectSource({
  runtimeDb,
  sourceRow,
  inlineMessages = null,
  getCircadianStatus = () => null,
  nowMs = Date.now(),
} = {}) {
  if (!runtimeDb || !sourceRow) return { ok: false, error: '缺少数据库连接或源配置' };
  if (sourceRow.provider !== 'wechat_moect') {
    return { ok: false, error: `不支持的 provider: ${sourceRow.provider}` };
  }

  let cfg = {};
  let cursor = {};
  try { cfg = JSON.parse(sourceRow.config_json || '{}') || {}; } catch {}
  try { cursor = JSON.parse(sourceRow.cursor_json || '{}') || {}; } catch {}

  const relationContext = RELATION_CONTEXTS.includes(sourceRow.relation_context)
    ? sourceRow.relation_context
    : 'close_friend';
  const circ = getCircadianStatus?.(nowMs) || null;
  const lastCreateTimeMs = Number(cursor.last_create_time_ms) || 0;
  const isRolling = sourceRow.distill_role === 'rolling';

  const batches = [];
  if (Array.isArray(inlineMessages)) {
    batches.push({ sessionId: cleanStr(cfg.sessionId || sourceRow.source_id, 48), messages: inlineMessages, filePath: 'inline' });
  } else {
    const targetPath = String(cfg.filePath || cfg.dirPath || cfg.path || '').trim();
    const files = resolveMoectFiles(targetPath);
    if (!files.length) {
      return { ok: false, error: `未找到有效的 Moect JSON/JSONL 文件: ${targetPath || '(未配置路径)'}` };
    }
    for (const fp of files) {
      const parsed = parseMoectFile(fp);
      batches.push({
        sessionId: cleanStr(parsed.sessionMeta?.sessionId || path.basename(fp, path.extname(fp)), 48),
        messages: parsed.messages || [],
        filePath: fp,
      });
    }
  }

  const insertStmt = runtimeDb.prepare(`
    INSERT OR IGNORE INTO world_end_ext_events (
      source_id, dedupe_key, ts_ms, bio_day_key, is_owner, relation_context,
      kind, text_clean, char_len, snr_cluster, snr_score, distilled_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')
  `);

  let scanned = 0;
  let inserted = 0;
  let skippedExisting = 0;
  let skippedOldByCursor = 0;
  let maxTsSeen = lastCreateTimeMs;
  let maxServerId = String(cursor.last_server_id || '');
  let lastOtherTs = 0;

  runtimeDb.exec('BEGIN IMMEDIATE;');
  try {
    for (const batch of batches) {
      const sessTag = batch.sessionId || sourceRow.source_id;
      const msgs = batch.messages.slice().sort((a, b) => (
        normalizeTsMs(a?.create_time ?? a?.ts_ms ?? a?.timestamp ?? 0)
        - normalizeTsMs(b?.create_time ?? b?.ts_ms ?? b?.timestamp ?? 0)
      ));

      for (let i = 0; i < msgs.length; i += 1) {
        const m = msgs[i];
        if (!m || typeof m !== 'object') continue;
        scanned += 1;

        const tsMs = normalizeTsMs(m.create_time ?? m.ts_ms ?? m.timestamp ?? m.time);
        if (!tsMs) continue;
        if (isRolling && lastCreateTimeMs > 0 && tsMs < lastCreateTimeMs - 5000) {
          skippedOldByCursor += 1;
          continue;
        }

        const isOwner = (m.is_sender === true || m.is_sender === 1 || m.isSender === true || m.is_owner === 1) ? 1 : 0;
        const kind = classifyMoectKind(m);
        const rawText = extractMoectText(m, kind);
        const textClean = redactSensitivePii(rawText, 360);
        if (!textClean) continue;

        const serverId = String(m.server_id ?? m.msg_svr_id ?? m.svr_id ?? '').trim();
        const localId = String(m.local_id ?? m.id ?? '').trim();
        const fallbackHash = crypto.createHash('sha1')
          .update(`${sessTag}:${tsMs}:${isOwner}:${textClean.slice(0, 48)}:${i}`)
          .digest('hex')
          .slice(0, 12);
        const dedupeKey = `wx:${sessTag}:${serverId || localId || fallbackHash}`;

        const replyDelayMs = isOwner && lastOtherTs > 0 && tsMs > lastOtherTs ? (tsMs - lastOtherTs) : 0;
        if (!isOwner) lastOtherTs = tsMs;

        const snr = scoreExternalEventSnr(textClean, { tsMs, isOwner: isOwner === 1, kind, replyDelayMs });
        const bioDayKey = computeBioDayKey(tsMs, circ);
        const charLen = kind.endsWith('_stub') ? 0 : textClean.length;

        const r = insertStmt.run(
          sourceRow.source_id,
          dedupeKey,
          tsMs,
          bioDayKey,
          isOwner,
          relationContext,
          kind,
          textClean,
          charLen,
          snr.cluster,
          snr.score,
        );
        if (r.changes > 0) inserted += 1;
        else skippedExisting += 1;

        if (tsMs >= maxTsSeen) {
          maxTsSeen = tsMs;
          if (serverId) maxServerId = serverId;
        }
      }
    }

    // 重新计算该源的独立 0-Token 基线（绝不污染 QQ 49 桶）
    const allSrcEvents = runtimeDb.prepare(`
      SELECT ts_ms, is_owner, kind, text_clean, char_len
      FROM world_end_ext_events
      WHERE source_id = ?
      ORDER BY ts_ms ASC
    `).all(sourceRow.source_id);
    const baselineStats = computeIsolatedSourceBaseline(allSrcEvents);
    const nextCursor = {
      ...cursor,
      last_server_id: maxServerId,
      last_create_time_ms: maxTsSeen,
      last_synced_at_ms: nowMs,
      files_count: batches.length,
    };

    // 强制写回 C 级隔离与 allow_proactive_hook = 0 物理铁律
    runtimeDb.prepare(`
      UPDATE world_end_external_sources
      SET attribution_tier = 'C',
          allow_proactive_hook = 0,
          cursor_json = ?,
          baseline_stats_json = ?,
          updated_at_ms = ?
      WHERE source_id = ?
    `).run(JSON.stringify(nextCursor), JSON.stringify(baselineStats), nowMs, sourceRow.source_id);

    runtimeDb.exec('COMMIT;');
    return {
      ok: true,
      sourceId: sourceRow.source_id,
      scanned,
      inserted,
      skippedExisting,
      skippedOldByCursor,
      totalStored: allSrcEvents.length,
      baselineStats,
      cursor: nextCursor,
    };
  } catch (err) {
    try { runtimeDb.exec('ROLLBACK;'); } catch {}
    return { ok: false, error: err?.message ?? String(err) };
  }
}
