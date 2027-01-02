/**
 * 「自驱中心 v3.0」统一 REST API 与 SSE 实时遥测路由 (src/routes/autonomy.js)
 *
 * 全量接口收敛至 /api/v3/autonomy/*（管理员控制台专用，严禁 agent token 调用）：
 * - GET    /api/v3/autonomy/config
 * - PATCH  /api/v3/autonomy/config         （单一原子保存 + expectedVersion 乐观锁 409）
 * - GET    /api/v3/autonomy/status
 * - GET    /api/v3/autonomy/stream         （SSE 实时流 + 15s 心跳 + 断线清理）
 * - GET    /api/v3/autonomy/health-check   （6 项一键体检）
 * - POST   /api/v3/autonomy/actions/test-proactive
 * - POST   /api/v3/autonomy/actions/kill-switch
 * - POST   /api/v3/autonomy/actions/:op    （wake-now / sleep-now / wake-reset / recalibrate-circadian / start-douyin / stop-douyin / clear-logs / test-aux-model / reset-default / toggle-pause）
 * - GET/POST/DELETE /api/v3/autonomy/outbox[/:id[/trigger]]
 * - GET/DELETE      /api/v3/autonomy/leases[/:id]
 * - GET/POST/DELETE /api/v3/autonomy/alarms[/:id]
 * - GET    /api/v3/autonomy/export
 * - POST   /api/v3/autonomy/import
 * 并保留最小兼容只读别名 GET /api/autonomy/status。
 */

import { ensureConfigStore } from '../kernel/config-store.js';
import { clearXInteractionCircuit, getXInteractionLedger } from '../perception/x-watch-and-reader.js';

const MAX_ACTIVE_SSE_STREAMS = 12;

export function createAutonomyRoutes(ctx) {
  const {
    ROOT,
    getCfg,
    autonomyV3: ctxAutonomyV3,
    autonomyKernel,
    douyinWatch,
    sqliteMemory,
    semanticAux,
    readConfigObject,
    atomicWriteJson,
    log = () => {},
  } = ctx;

  const activeStreams = new Set();

  function getV3() {
    return ctxAutonomyV3 || (typeof autonomyKernel?.getLiveSnapshot === 'function' ? autonomyKernel : null);
  }

  function syncFlagsToMainConfig(nextConfig) {
    const liveCfg = typeof getCfg === 'function' ? getCfg() : {};
    const ownerEn = Boolean(nextConfig.enabled && !nextConfig.paused && nextConfig.lanes?.private?.enabled !== false);
    const groupEn = Boolean(nextConfig.enabled && !nextConfig.paused && nextConfig.lanes?.group?.enabled === true);
    const douyinEn = Boolean(nextConfig.lanes?.surf?.enabled !== false && nextConfig.lanes?.surf?.douyinEnabled !== false);
    const biliEn = Boolean(nextConfig.lanes?.surf?.enabled !== false && nextConfig.lanes?.surf?.biliEnabled === true);

    if (liveCfg?.socialV2?.proactive) {
      liveCfg.socialV2.proactive.ownerPrivateEnabled = ownerEn;
      liveCfg.socialV2.proactive.enabled = groupEn;
    }
    if (liveCfg?.douyin) liveCfg.douyin.enabled = douyinEn;
    if (liveCfg?.bilibili) liveCfg.bilibili.roamEnabled = biliEn;

    try {
      if (ctx.configStore || typeof readConfigObject === 'function') {
        ensureConfigStore(ctx).patch((fileObj) => {
          if (!fileObj.socialV2) fileObj.socialV2 = {};
          if (!fileObj.socialV2.proactive) fileObj.socialV2.proactive = {};
          fileObj.socialV2.proactive.ownerPrivateEnabled = ownerEn;
          fileObj.socialV2.proactive.enabled = groupEn;
          if (!fileObj.douyin) fileObj.douyin = {};
          fileObj.douyin.enabled = douyinEn;
          if (!fileObj.bilibili) fileObj.bilibili = {};
          fileObj.bilibili.roamEnabled = biliEn;
        }, { section: 'autonomy', reason: 'route_autonomy_sync_flags' });
      }
    } catch {}
  }

  function guardAdmin(req, sendJson) {
    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '自驱中心接口仅控制台管理员可用' }, 403);
      return false;
    }
    return true;
  }

  function writeSseEvent(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  return async function handleAutonomyRoutes(req, res, url, { readBody, sendJson }) {
    const p = url.pathname;
    if (!p.startsWith('/api/v3/autonomy/') && !p.startsWith('/api/autonomy/')) {
      return false;
    }
    if (!guardAdmin(req, sendJson)) return true;

    const v3 = getV3();
    if (!v3) {
      sendJson({ ok: false, error: '自驱中心 v3 引擎尚未就绪' }, 503);
      return true;
    }

    // ── 只读兼容别名
    if (req.method === 'GET' && (p === '/api/autonomy/status' || p === '/api/v3/autonomy/status')) {
      try {
        sendJson(v3.getLiveSnapshot(Date.now()));
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    // ── 低耗夜思草稿纸（单向透明黑盒：对 AI 称主人不可见，此处默认直接返回完整原文供主人查看）
    if (req.method === 'GET' && (p === '/api/v3/autonomy/night-reflection' || p === '/api/autonomy/night-reflection')) {
      try {
        sendJson(v3.getNightReflectionStatus());
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }
    if (req.method === 'POST' && (p === '/api/v3/autonomy/night-reflection/run' || p === '/api/autonomy/night-reflection/run')) {
      try {
        const body = (await readBody()) || {};
        const r = await v3.runNightReflection({ force: body.force !== false, dryRun: Boolean(body.dryRun), nowMs: Date.now() });
        const status = r?.reason === 'already_running' ? 409 : (r?.ok === false ? 500 : 200);
        sendJson(r, status);
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    // ── 配置读取与单一原子保存（带乐观锁）
    if (req.method === 'GET' && p === '/api/v3/autonomy/config') {
      const rec = v3.getConfigRecord();
      sendJson({ ok: true, scopeKey: rec.scopeKey, version: rec.version, config: rec.config, updatedAtMs: rec.updatedAtMs });
      return true;
    }

    if (req.method === 'PATCH' && p === '/api/v3/autonomy/config') {
      try {
        const body = (await readBody()) || {};
        const patch = body.config && typeof body.config === 'object' ? body.config : body.patch || body;
        const expectedVersion = body.expectedVersion !== undefined ? Number(body.expectedVersion) : null;
        const saved = v3.updateConfig(patch, { expectedVersion });
        if (!saved.ok) {
          sendJson(saved, saved.conflict ? 409 : 400);
          return true;
        }
        syncFlagsToMainConfig(saved.config);
        log(`[autonomy-v3] 配置已原子更新 (v${saved.version})`);
        sendJson({ ...v3.getLiveSnapshot(Date.now()), savedVersion: saved.version });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    // ── SSE 实时遥测流
    if (req.method === 'GET' && p === '/api/v3/autonomy/stream') {
      if (activeStreams.size >= MAX_ACTIVE_SSE_STREAMS) {
        const oldest = activeStreams.values().next().value;
        oldest?.evict?.();
      }
      let closed = false;
      let pingTimer = null;
      let unsubscribe = null;
      let record = null;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
        if (unsubscribe) { try { unsubscribe(); } catch {} unsubscribe = null; }
        if (record) activeStreams.delete(record);
      };
      req.on?.('close', cleanup);
      res.on?.('close', cleanup);
      res.on?.('error', cleanup);
      record = {
        evict: () => {
          cleanup();
          try { res.end(); } catch {}
        },
      };
      activeStreams.add(record);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.flushHeaders?.();
      try {
        writeSseEvent(res, 'init', v3.getLiveSnapshot(Date.now()));
      } catch {
        cleanup();
        return true;
      }
      if (typeof v3.subscribe === 'function') {
        unsubscribe = v3.subscribe((event, payload) => {
          if (closed || res.writableEnded || res.destroyed) { cleanup(); return; }
          try { writeSseEvent(res, event, payload); } catch { cleanup(); }
        });
      }
      pingTimer = setInterval(() => {
        if (closed || res.writableEnded || res.destroyed) { cleanup(); return; }
        try { res.write(': ping\n\n'); } catch { cleanup(); }
      }, 15_000);
      pingTimer.unref?.();
      return true;
    }

    // ── 6 项一键体检
    if (req.method === 'GET' && p === '/api/v3/autonomy/health-check') {
      sendJson(v3.buildHealthCheck(Date.now()));
      return true;
    }

    // ── 公开记忆兴趣反哺种子与屏蔽词管理
    if (req.method === 'GET' && p === '/api/v3/autonomy/interest-seeds') {
      const res = typeof v3.getPublicInterestSeeds === 'function'
        ? v3.getPublicInterestSeeds(Date.now())
        : { seeds: [], blockedKeywords: [] };
      sendJson({ ok: true, ...res });
      return true;
    }
    if (req.method === 'POST' && p === '/api/v3/autonomy/interest-block') {
      const body = (await readBody()) || {};
      const res = typeof v3.updateBlockedInterestKeywords === 'function'
        ? v3.updateBlockedInterestKeywords({
            action: body.action === 'unblock' ? 'unblock' : 'block',
            keyword: String(body.keyword || '').trim(),
          })
        : { ok: false, error: '兴趣种子模块未就绪' };
      sendJson(res, res?.ok === false ? 400 : 200);
      return true;
    }

    // ── 双时间尺度情感动力学最小定性状态与一键重置平稳
    if (req.method === 'GET' && p === '/api/v3/autonomy/mood') {
      const snap = typeof v3.getMoodSnapshot === 'function' ? v3.getMoodSnapshot(Date.now()) : null;
      sendJson({
        ok: Boolean(snap),
        mood: snap
          ? {
              dominant: snap.dominant,
              moodLabel: snap.moodLabel,
              reason: snap.reason || '',
              afterglowActive: Boolean(snap.afterglowActive),
              afterglowReason: snap.afterglowReason || '',
              modulation: snap.modulation || null,
              history24h: Array.isArray(snap.history24h) ? snap.history24h : [],
              hourlyOrbs: Array.isArray(snap.hourlyOrbs) ? snap.hourlyOrbs : [],
            }
          : null,
      });
      return true;
    }
    if (req.method === 'POST' && p === '/api/v3/autonomy/mood/reset') {
      const res = typeof v3.resetMoodToCalm === 'function'
        ? v3.resetMoodToCalm(Date.now())
        : { ok: false, error: '心情引擎未就绪' };
      sendJson({ ...res, snapshot: v3.getLiveSnapshot(Date.now()) }, res?.ok === false ? 400 : 200);
      return true;
    }

    // ── 动作端点
    if (req.method === 'POST' && p === '/api/v3/autonomy/actions/test-proactive') {
      try {
        const body = (await readBody()) || {};
        if (body.dryRun === false) {
          const r = await v3.evaluateHeartbeat({ force: true, specificThoughtId: String(body.thoughtId || '') });
          sendJson({ ...r, dryRun: false, snapshot: v3.getLiveSnapshot(Date.now()) }, r?.ok === false ? 400 : 200);
        } else {
          const diag = await v3.runDryRunDiagnostic(Date.now());
          sendJson(diag);
        }
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    if (req.method === 'POST' && p === '/api/v3/autonomy/actions/kill-switch') {
      const body = (await readBody()) || {};
      const resKs = v3.setKillSwitch(Boolean(body.enabled));
      sendJson({ ...resKs, snapshot: v3.getLiveSnapshot(Date.now()) });
      return true;
    }

    if (req.method === 'POST' && p.startsWith('/api/v3/autonomy/actions/')) {
      const op = p.slice('/api/v3/autonomy/actions/'.length).trim();
      const body = (await readBody()) || {};
      let result = { ok: false, error: `未知操作: ${op}` };
      try {
        if (op === 'wake-now') {
          result = await v3.evaluateHeartbeat({ force: true, specificThoughtId: String(body.thoughtId || '') });
        } else if (op === 'toggle-pause') {
          const rec = v3.getConfigRecord();
          const saved = v3.updateConfig({ paused: !rec.config.paused }, { expectedVersion: rec.version });
          if (saved.ok) syncFlagsToMainConfig(saved.config);
          result = { ok: saved.ok, paused: saved.config?.paused, version: saved.version };
        } else if (op === 'sleep-now') {
          result = v3.enterSleepMode('控制台自驱中心手动休眠', { targetTime: body.targetTime || '' });
        } else if (op === 'wake-reset') {
          result = v3.cancelSleepMode('控制台自驱中心手动重置并解除休眠', { resetUnanswered: true });
        } else if (op === 'recalibrate-circadian') {
          if (sqliteMemory?.circadian?.triggerRecalibrate) {
            const circ = sqliteMemory.circadian.triggerRecalibrate(body.reason || '自驱中心手动开启 2 天自主作息对齐', Date.now());
            result = { ok: true, circadian: circ };
          } else {
            result = { ok: false, error: '动态作息引擎未就绪' };
          }
        } else if (op === 'start-douyin') {
          if (typeof douyinWatch?.startAutonomousWatch === 'function') {
            result = { ok: true, douyin: await douyinWatch.startAutonomousWatch() };
          } else result = { ok: false, error: '抖音观看模块未就绪' };
        } else if (op === 'stop-douyin') {
          if (typeof douyinWatch?.stopAutonomousWatch === 'function') {
            result = { ok: true, douyin: await douyinWatch.stopAutonomousWatch('自驱中心手动停止') };
          } else result = { ok: false, error: '抖音观看模块未就绪' };
        } else if (op === 'clear-logs') {
          v3.clearLogs();
          result = { ok: true };
        } else if (op === 'reset-default') {
          const saved = v3.resetConfigToDefault();
          if (saved.ok) syncFlagsToMainConfig(saved.config);
          result = saved;
        } else if (op === 'test-aux-model') {
          const aux = semanticAux;
          const auxCfg = aux?.getConfig?.() || {};
          if (!aux || !auxCfg.enabled) {
            result = { ok: true, connected: false, degraded: true, message: 'semanticAux 副模型未启用，当前采用纯本地 0-Token 规则（无报错降级）' };
          } else if (typeof aux.testConnectivity === 'function') {
            const t0 = Date.now();
            const testRes = await aux.testConnectivity(auxCfg);
            result = { ok: true, connected: Boolean(testRes?.ok), latencyMs: Date.now() - t0, detail: testRes };
          } else {
            result = { ok: true, connected: false, message: '副模型测试函数未提供' };
          }
        }
        sendJson({ ...result, snapshot: v3.getLiveSnapshot(Date.now()) }, result?.ok === false ? 400 : 200);
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    // ── 思绪信箱 CRUD
    if (p === '/api/v3/autonomy/outbox' && req.method === 'GET') {
      sendJson({ ok: true, outbox: v3.listOutbox({ includeDone: true, limit: 40 }) });
      return true;
    }
    if (p === '/api/v3/autonomy/outbox' && req.method === 'POST') {
      const body = (await readBody()) || {};
      const resEnq = v3.enqueueOwnerThought(body);
      sendJson({ ...resEnq, snapshot: v3.getLiveSnapshot(Date.now()) }, resEnq.ok ? 200 : 400);
      return true;
    }
    const outboxTrigM = /^\/api\/v3\/autonomy\/outbox\/([^/]+)\/trigger$/.exec(p);
    if (outboxTrigM && req.method === 'POST') {
      const id = decodeURIComponent(outboxTrigM[1]);
      const r = await v3.evaluateHeartbeat({ force: true, specificThoughtId: id });
      sendJson({ ...r, snapshot: v3.getLiveSnapshot(Date.now()) }, r?.ok === false ? 400 : 200);
      return true;
    }
    const outboxDelM = /^\/api\/v3\/autonomy\/outbox\/([^/]+)$/.exec(p);
    if (outboxDelM && req.method === 'DELETE') {
      const ok = v3.deleteThought(decodeURIComponent(outboxDelM[1]));
      sendJson({ ok, snapshot: v3.getLiveSnapshot(Date.now()) }, ok ? 200 : 404);
      return true;
    }

    // ── 期望本子 CRUD
    if (p === '/api/v3/autonomy/notebook' && req.method === 'GET') {
      sendJson({ ok: true, notebook: v3.listNotebookEntries({ includeExpired: false, limit: 40 }) });
      return true;
    }
    if (p === '/api/v3/autonomy/notebook' && req.method === 'DELETE') {
      const count = v3.clearNotebookEntries();
      sendJson({ ok: true, cleared: count, snapshot: v3.getLiveSnapshot(Date.now()) });
      return true;
    }
    const nbResolveM = /^\/api\/v3\/autonomy\/notebook\/([^/]+)\/resolve$/.exec(p);
    if (nbResolveM && req.method === 'POST') {
      const id = decodeURIComponent(nbResolveM[1]);
      const body = (await readBody()) || {};
      const nextSt = ['resolved', 'addressed', 'noted'].includes(body.status) ? body.status : 'resolved';
      const entry = v3.resolveNotebookEntry(id, nextSt, Date.now());
      sendJson({ ok: Boolean(entry), entry, snapshot: v3.getLiveSnapshot(Date.now()) }, entry ? 200 : 404);
      return true;
    }
    const nbDelM = /^\/api\/v3\/autonomy\/notebook\/([^/]+)$/.exec(p);
    if (nbDelM && req.method === 'DELETE') {
      const ok = v3.deleteNotebookEntry(decodeURIComponent(nbDelM[1]));
      sendJson({ ok, snapshot: v3.getLiveSnapshot(Date.now()) }, ok ? 200 : 404);
      return true;
    }

    // ── 活动租约 CRUD
    if (p === '/api/v3/autonomy/leases' && req.method === 'GET') {
      sendJson({ ok: true, leases: v3.getLiveSnapshot(Date.now()).leases });
      return true;
    }
    const leaseDelM = /^\/api\/v3\/autonomy\/leases\/([^/]+)$/.exec(p);
    if (leaseDelM && req.method === 'DELETE') {
      const ok = v3.cancelLease(decodeURIComponent(leaseDelM[1]));
      sendJson({ ok, snapshot: v3.getLiveSnapshot(Date.now()) }, ok ? 200 : 404);
      return true;
    }

    // ── 闹钟 CRUD
    if (p === '/api/v3/autonomy/alarms' && req.method === 'GET') {
      sendJson({ ok: true, alarms: v3.listAlarms() });
      return true;
    }
    if (p === '/api/v3/autonomy/alarms' && req.method === 'POST') {
      const body = (await readBody()) || {};
      const r = v3.createAlarm(body);
      sendJson({ ...r, snapshot: v3.getLiveSnapshot(Date.now()) }, r?.ok === false ? 400 : 200);
      return true;
    }
    const alarmDelM = /^\/api\/v3\/autonomy\/alarms\/([^/]+)$/.exec(p);
    if (alarmDelM && req.method === 'DELETE') {
      const r = v3.cancelAlarm(decodeURIComponent(alarmDelM[1]), '控制台自驱中心取消');
      sendJson({ ...r, snapshot: v3.getLiveSnapshot(Date.now()) }, r?.ok === false ? 404 : 200);
      return true;
    }

    // ── 三平台统一冲浪、X 草稿待发箱、24h 熔断解除与冲浪流行梗管理
    if (p === '/api/v3/autonomy/surf/status' && req.method === 'GET') {
      const nowMs = Date.now();
      sendJson({
        ok: true,
        status: v3.getSurfStatusSummary?.({ nowMs }) || null,
        digest: v3.listSurfDigest?.({ limit: 24, nowMs }) || [],
        drafts: v3.repo?.listSurfXDrafts?.({ limit: 30 }) || [],
        memes: v3.listSurfMemes?.({ limit: 60 }) || [],
        xLedger: getXInteractionLedger(v3.repo, nowMs),
      });
      return true;
    }

    if (p === '/api/v3/autonomy/surf/trigger' && req.method === 'POST') {
      const body = (await readBody()) || {};
      const plat = ['douyin', 'bili', 'x'].includes(String(body.platform || '').toLowerCase())
        ? String(body.platform).toLowerCase()
        : 'douyin';
      if (typeof v3.triggerSurfNow !== 'function') {
        sendJson({ ok: false, error: '统一冲浪调度器未就绪' }, 503);
        return true;
      }
      const res = await v3.triggerSurfNow(plat);
      sendJson({ ...res, snapshot: v3.getLiveSnapshot(Date.now()) }, res?.ok === false ? 400 : 200);
      return true;
    }

    if (p === '/api/v3/autonomy/surf/x-drafts' && req.method === 'GET') {
      const nowMs = Date.now();
      sendJson({
        ok: true,
        drafts: v3.repo?.listSurfXDrafts?.({ limit: 40 }) || [],
        xLedger: getXInteractionLedger(v3.repo, nowMs),
      });
      return true;
    }

    const xDraftSendM = /^\/api\/v3\/autonomy\/surf\/x-drafts\/([^/]+)\/send$/.exec(p);
    if (xDraftSendM && req.method === 'POST') {
      const draftId = decodeURIComponent(xDraftSendM[1]);
      const body = (await readBody()) || {};
      const xWatcher = ctx.services?.optional?.('perception.xWatch') || ctx.services?.optional?.('perception.xWatchAndReader') || ctx.xWatchAndReader || null;
      if (!xWatcher?.sendPendingXDraft) {
        sendJson({ ok: false, error: 'X 评论发送执行器未就绪' }, 503);
        return true;
      }
      const res = await xWatcher.sendPendingXDraft({
        draftId,
        replyText: body.replyText,
        repo: v3.repo,
        nowMs: Date.now(),
      });
      sendJson({
        ...res,
        drafts: v3.repo?.listSurfXDrafts?.({ limit: 40 }) || [],
        xLedger: getXInteractionLedger(v3.repo, Date.now()),
        snapshot: v3.getLiveSnapshot(Date.now()),
      }, res?.ok ? 200 : 400);
      return true;
    }

    const xDraftItemM = /^\/api\/v3\/autonomy\/surf\/x-drafts\/([^/]+)$/.exec(p);
    if (xDraftItemM && req.method === 'PATCH') {
      const draftId = decodeURIComponent(xDraftItemM[1]);
      const body = (await readBody()) || {};
      const updated = v3.repo?.updateSurfXDraft?.(draftId, {
        replyText: body.replyText,
        status: body.status,
      }, { nowMs: Date.now() });
      sendJson({
        ok: Boolean(updated),
        draft: updated,
        drafts: v3.repo?.listSurfXDrafts?.({ limit: 40 }) || [],
      }, updated ? 200 : 404);
      return true;
    }
    if (xDraftItemM && req.method === 'DELETE') {
      const draftId = decodeURIComponent(xDraftItemM[1]);
      const ok = Boolean(v3.repo?.deleteSurfXDraft?.(draftId));
      sendJson({
        ok,
        drafts: v3.repo?.listSurfXDrafts?.({ limit: 40 }) || [],
      }, ok ? 200 : 404);
      return true;
    }

    if (p === '/api/v3/autonomy/surf/x-circuit/clear' && req.method === 'POST') {
      const ledger = clearXInteractionCircuit(v3.repo, Date.now());
      v3.repo?.appendAudit?.({
        eventType: 'surf',
        lane: 'surf:x',
        reasonCode: 'x_circuit_cleared',
        message: '管理员已在控制台解除 X 互动 24h 熔断保护',
        nowMs: Date.now(),
      });
      sendJson({ ok: true, xLedger: ledger, snapshot: v3.getLiveSnapshot(Date.now()) });
      return true;
    }

    if (p === '/api/v3/autonomy/surf/memes' && req.method === 'GET') {
      sendJson({ ok: true, memes: v3.listSurfMemes?.({ limit: 80 }) || [] });
      return true;
    }

    const memeTierM = /^\/api\/v3\/autonomy\/surf\/memes\/([^/]+)\/tier$/.exec(p);
    if (memeTierM && req.method === 'POST') {
      const memeId = decodeURIComponent(memeTierM[1]);
      const body = (await readBody()) || {};
      const res = v3.setSurfMemeTier?.(memeId, String(body.permTier || ''), { nowMs: Date.now() }) || { ok: false, error: '冲浪学梗引擎未就绪' };
      sendJson({ ...res, memes: v3.listSurfMemes?.({ limit: 80 }) || [] }, res?.ok ? 200 : 400);
      return true;
    }

    const memeArchiveM = /^\/api\/v3\/autonomy\/surf\/memes\/([^/]+)\/archive$/.exec(p);
    if (memeArchiveM && req.method === 'POST') {
      const memeId = decodeURIComponent(memeArchiveM[1]);
      const res = v3.archiveSurfMemeToL2?.(memeId, { reason: 'manual_archive', nowMs: Date.now() }) || { ok: false, error: '冲浪学梗引擎未就绪' };
      sendJson({ ...res, memes: v3.listSurfMemes?.({ limit: 80 }) || [] }, res?.ok ? 200 : 400);
      return true;
    }

    const memeDelM = /^\/api\/v3\/autonomy\/surf\/memes\/([^/]+)$/.exec(p);
    if (memeDelM && req.method === 'DELETE') {
      const memeId = decodeURIComponent(memeDelM[1]);
      const ok = Boolean(v3.repo?.deleteSurfMeme?.(memeId));
      sendJson({ ok, memes: v3.listSurfMemes?.({ limit: 80 }) || [] }, ok ? 200 : 404);
      return true;
    }

    // ── 配置导出 / 导入
    if (p === '/api/v3/autonomy/export' && req.method === 'GET') {
      const rec = v3.getConfigRecord();
      sendJson({ ok: true, exportedAt: Date.now(), version: rec.version, config: rec.config });
      return true;
    }
    if (p === '/api/v3/autonomy/import' && req.method === 'POST') {
      const body = (await readBody()) || {};
      const incoming = body.config && typeof body.config === 'object' ? body.config : body;
      const rec = v3.getConfigRecord();
      const saved = v3.updateConfig(incoming, { expectedVersion: rec.version });
      if (saved.ok) syncFlagsToMainConfig(saved.config);
      sendJson({ ...saved, snapshot: v3.getLiveSnapshot(Date.now()) }, saved.ok ? 200 : 400);
      return true;
    }

    return false;
  };
}
