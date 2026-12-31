/**
 * 「世界的尽头 v2.0 (world-end)」控制台 HTTP 路由处理器 (src/world-end/http-handlers.js)
 *
 * 100% 兼容既有契约并新增 v2.0 墓碑解封与存量重塑路由：
 * - GET    /api/world-end/state
 * - POST   /api/world-end/config
 * - POST   /api/world-end/distill
 * - POST   /api/world-end/profile/item
 * - PATCH  /api/world-end/profile/item[/:id]
 * - DELETE /api/world-end/profile/item[/:id]
 * - GET    /api/world-end/tombstones
 * - DELETE /api/world-end/tombstones/:id
 * - POST   /api/world-end/replay-migrate
 */
import { normalizeWorldEndConfig } from './engine.js';
import { pickLocalPath } from './local-path-picker.js';

export function createWorldEndHttpHandler(ctx, { ensureConfigStore } = {}) {
  return async function handleWorldEndRoutes(req, _res, url, { readBody, sendJson }) {
    const p = url.pathname;
    if (!p.startsWith('/api/world-end')) return false;

    // 纵深防御：严禁任何 Agent Token 调用主人蒸馏管理接口
    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '该接口仅控制台管理员可用' }, 403);
      return true;
    }

    const mgr = ctx.worldEndManager;
    if (!mgr) {
      sendJson({ ok: false, error: '世界的尽头蒸馏引擎尚未初始化' }, 503);
      return true;
    }

    const cfg = ctx.cfg || {};
    const log = ctx.log || (() => {});

    if (req.method === 'GET' && p === '/api/world-end/state') {
      const activeRole = typeof ctx.getRoleName === 'function'
        ? ctx.getRoleName('')
        : (ctx.readRoleState?.()?.role || '');
      const snapshot = mgr.getStateSnapshot({
        activeRole,
        groupStyleManager: ctx.groupStyleManager,
        slangEntries: ctx.slangEntries,
        groupStyleConfig: cfg.groupStyle,
      });
      sendJson(snapshot);
      return true;
    }

    if (req.method === 'POST' && p === '/api/world-end/config') {
      const body = await readBody();
      const incoming = (body && typeof body.config === 'object' && body.config) ? body.config : body;
      const prevCfg = normalizeWorldEndConfig(cfg.worldEnd);
      const nextCfg = normalizeWorldEndConfig(incoming, prevCfg);
      if (typeof ensureConfigStore === 'function') {
        ensureConfigStore(ctx).patchSection('worldEnd', nextCfg, { reason: 'route_world_end_config' });
      } else {
        cfg.worldEnd = nextCfg;
      }
      if (prevCfg.enabled !== nextCfg.enabled) {
        mgr.pushLog(
          nextCfg.enabled ? '通电' : '断电',
          nextCfg.enabled ? '物理总开关已开启 · 统一认知总线与蒸馏就绪' : '物理总开关关闭 · 0 Token 休眠断电（基础作息与记忆照常运行）',
          nextCfg.enabled ? '' : 'is-a',
        );
        mgr.saveNow();
      }
      mgr.syncAutoDistillTimer();
      log(`控制台：已更新「世界的尽头」配置 (enabled=${nextCfg.enabled}, blindspot=${nextCfg.blindspotObserve}, auto=${nextCfg.autoDistill}, dailyTime=${nextCfg.dailyDistillTime || '自动睡眠谷底'}, driftDays=${nextCfg.driftCompareIntervalDays})`);
      sendJson({ ok: true, config: nextCfg });
      return true;
    }

    // ==================== 本机原生文件/文件夹选择对话框 ====================
    if (req.method === 'POST' && p === '/api/world-end/pick-local-path') {
      const body = await readBody();
      const res = await pickLocalPath({
        mode: body?.mode === 'file' ? 'file' : 'folder',
        filter: String(body?.filter || 'moect'),
        title: String(body?.title || ''),
        initialPath: String(body?.initialPath || ''),
      });
      sendJson(res, res.ok ? 200 : (res.busy ? 409 : 400));
      return true;
    }

    // ==================== v3.0 外部数据源 CRUD & 同步 ====================
    const srcSyncMatch = p.match(/^\/api\/world-end\/sources\/([^/]+)\/sync$/);
    if (srcSyncMatch && req.method === 'POST') {
      const sid = decodeURIComponent(srcSyncMatch[1]);
      const body = await readBody();
      const res = await mgr.sources.sync(sid, { inlineMessages: body?.messages || null });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    const srcMatch = p.match(/^\/api\/world-end\/sources(?:\/([^/]+))?$/);
    if (srcMatch) {
      const sid = srcMatch[1] ? decodeURIComponent(srcMatch[1]) : '';
      if (req.method === 'GET' && !sid) {
        const provider = url.searchParams?.get('provider') || '';
        sendJson({ ok: true, sources: mgr.sources.list({ provider }) });
        return true;
      }
      if (req.method === 'POST' && !sid) {
        const body = await readBody();
        const res = mgr.sources.create({
          provider: body?.provider,
          distillRole: body?.distillRole,
          label: body?.label,
          relationContext: body?.relationContext,
          enabled: body?.enabled,
          config: body?.config,
        });
        sendJson(res, res.ok ? 200 : 400);
        return true;
      }
      if (req.method === 'PATCH' && sid) {
        const body = await readBody();
        const res = mgr.sources.update(sid, body || {});
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
      if (req.method === 'DELETE' && sid) {
        const res = mgr.sources.remove(sid);
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
    }

    // ==================== v3.0 一次性底色深潜控制 ====================
    if (req.method === 'GET' && p === '/api/world-end/anchor-distill/status') {
      sendJson({ ok: true, job: mgr.anchor.getStatus() });
      return true;
    }
    if (req.method === 'POST' && p === '/api/world-end/anchor-distill/start') {
      const body = await readBody();
      const res = await mgr.anchor.start({
        sourceIds: Array.isArray(body?.sourceIds) ? body.sourceIds : null,
        useQqColdStart: body?.useQqColdStart === true,
        resetConsumed: body?.resetConsumed === true,
        sync: body?.sync === true,
      });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }
    if (req.method === 'POST' && p === '/api/world-end/anchor-distill/pause') {
      const res = mgr.anchor.pause();
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }
    if (req.method === 'POST' && p === '/api/world-end/anchor-distill/resume') {
      const body = await readBody();
      const res = await mgr.anchor.resume({ jobId: body?.jobId || '', sync: body?.sync === true });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    // ==================== v3.0 L2 情绪微表情解码规则 ====================
    const decMatch = p.match(/^\/api\/world-end\/decoders(?:\/([^/]+))?$/);
    if (decMatch) {
      const did = decMatch[1] ? decodeURIComponent(decMatch[1]) : '';
      if (req.method === 'GET' && !did) {
        const state = url.searchParams?.get('state') || '';
        sendJson({ ok: true, decoders: mgr.anchor.listDecoders({ state }) });
        return true;
      }
      if (req.method === 'PATCH' && did) {
        const body = await readBody();
        const res = mgr.anchor.updateDecoder(did, body || {});
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
      if (req.method === 'DELETE' && did) {
        const res = mgr.anchor.deleteDecoder(did);
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
    }

    // ==================== v3.0 长期增量 · 近期待办 ====================
    const todoMatch = p.match(/^\/api\/world-end\/todos(?:\/([^/]+))?$/);
    if (todoMatch) {
      const tid = todoMatch[1] ? decodeURIComponent(todoMatch[1]) : '';
      if (req.method === 'GET' && !tid) {
        const status = url.searchParams?.get('status') || '';
        sendJson({ ok: true, todos: mgr.rolling.listTodos({ status }) });
        return true;
      }
      if (req.method === 'POST' && !tid) {
        const body = await readBody();
        const res = mgr.rolling.addTodo(body || {});
        sendJson(res, res.ok ? 200 : 400);
        return true;
      }
      if (req.method === 'PATCH' && tid) {
        const body = await readBody();
        const res = mgr.rolling.updateTodo(tid, body || {});
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
      if (req.method === 'DELETE' && tid) {
        const res = mgr.rolling.deleteTodo(tid);
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
    }

    // ==================== v3.0 心情日志 & 定时底色对比 ====================
    if (req.method === 'GET' && p === '/api/world-end/mood-journal') {
      const limit = Number(url.searchParams?.get('limit') || 30);
      sendJson({ ok: true, entries: mgr.rolling.listMoodJournal({ limit }) });
      return true;
    }
    if (req.method === 'POST' && p === '/api/world-end/rolling/run') {
      const res = await mgr.rolling.run({});
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }
    if (req.method === 'GET' && p === '/api/world-end/drift-reports') {
      const limit = Number(url.searchParams?.get('limit') || 15);
      sendJson({ ok: true, reports: mgr.drift.listReports({ limit }) });
      return true;
    }
    if (req.method === 'POST' && p === '/api/world-end/drift-compare/run') {
      const body = await readBody();
      const res = await mgr.drift.runCompare({
        intervalDays: body?.intervalDays,
        trigger: 'manual',
      });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/world-end/distill') {
      const body = await readBody();
      const trigger = String(body?.trigger || 'manual').trim() || 'manual';
      const forceBatch = body?.forceBatch === true;
      const includeDriftIfDue = body?.includeDriftIfDue !== false;
      const forceDrift = body?.forceDrift === true;
      const result = await mgr.runDistillation({ trigger, forceBatch, includeDriftIfDue, forceDrift });
      sendJson(result, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/world-end/replay-migrate') {
      const body = await readBody();
      const res = await mgr.runHistoricalMigrationReplay({
        backupLegacyJson: body?.backupLegacyJson !== false,
        runLlmBatches: body?.runLlmBatches !== false,
      });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'GET' && p === '/api/world-end/tombstones') {
      sendJson({ ok: true, items: mgr.listTombstones() });
      return true;
    }

    const tombMatch = p.match(/^\/api\/world-end\/tombstones(?:\/([^/]+))?$/);
    if (tombMatch && req.method === 'DELETE') {
      const body = await readBody();
      const tid = tombMatch[1] ? decodeURIComponent(tombMatch[1]) : String(body?.id || '');
      const res = mgr.removeTombstone(tid);
      sendJson(res, res.ok ? 200 : 404);
      return true;
    }

    const itemMatch = p.match(/^\/api\/world-end\/profile\/item(?:\/([^/]+))?$/);
    if (itemMatch) {
      const pathId = itemMatch[1] ? decodeURIComponent(itemMatch[1]) : '';
      const body = await readBody();
      if (req.method === 'POST' && !pathId) {
        const res = mgr.addProfileItem({
          category: body?.category,
          dimension: body?.dimension,
          subType: body?.subType,
          scope: body?.scope,
          title: body?.title,
          text: body?.text,
          status: body?.status,
          surfaceSignals: body?.surfaceSignals,
        });
        sendJson(res, res.ok ? 200 : 400);
        return true;
      }
      if (req.method === 'PATCH') {
        const res = mgr.updateProfileItem({
          id: pathId || body?.id,
          status: body?.status,
          title: body?.title,
          text: body?.text,
        });
        sendJson(res, res.ok ? 200 : (res.error === '未找到条目' ? 404 : 400));
        return true;
      }
      if (req.method === 'DELETE') {
        const res = mgr.deleteProfileItem({
          id: pathId || body?.id,
          reason: body?.reason || 'owner_deleted',
        });
        sendJson(res, res.ok ? 200 : 404);
        return true;
      }
    }

    return false;
  };
}
