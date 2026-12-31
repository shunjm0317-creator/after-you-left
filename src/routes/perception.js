/**
 * 全局感知与 iPhone Webhook HTTP 路由处理器 (src/routes/perception.js)
 *
 * 路由列表：
 * - GET  /api/perception/snapshot           (控制台管理员)
 * - GET  /api/perception/config             (控制台管理员)
 * - POST /api/perception/config             (控制台管理员，支持一键重置 X-Perception-Token)
 * - POST /api/perception/pc/test-capture    (控制台管理员，原生 Win32 截屏自测)
 * - POST /api/perception/social/poll        (控制台管理员，立即拉取 X / 抖音个人动态)
 * - POST /api/perception/mobile/event       (独立 X-Perception-Token 鉴权 + 30次/分限流，非法严格 401)
 */
import {
  formatRelativeAgoZh,
  generatePerceptionToken,
  normalizePerceptionConfig,
} from '../perception/index.js';
import { ensureConfigStore } from '../kernel/config-store.js';

export function createPerceptionRoutes(ctx) {
  return async function handlePerceptionRoutes(req, _res, url, { readBody, sendJson }) {
    const p = url.pathname;
    if (!p.startsWith('/api/perception')) return false;

    const hub = ctx.perceptionHub || ctx.services?.optional?.('perception.hub');
    const mobileHandler = ctx.mobileWebhookHandler || ctx.services?.optional?.('perception.mobile');
    const xConnector = ctx.xPersonalConnector || ctx.services?.optional?.('perception.x');
    const dyPersonal = ctx.douyinPersonalConnector || ctx.services?.optional?.('perception.douyin');
    const cfg = ctx.cfg || {};
    const log = ctx.log || (() => {});

    // 1) iPhone 快捷指令独立入口：严格校验 X-Perception-Token，不依赖控制台 Cookie
    if (req.method === 'POST' && p === '/api/perception/mobile/event') {
      if (!mobileHandler) {
        sendJson({ ok: false, error: '移动端感知接收器尚未初始化' }, 503);
        return true;
      }
      const suppliedToken = String(
        req.headers['x-perception-token']
        ?? url.searchParams?.get('token')
        ?? '',
      ).trim();
      const body = await readBody({ maxBytes: 128_000 });
      const res = mobileHandler.handleMobileEvent(body || {}, { suppliedToken });
      sendJson(res, res.status || (res.ok ? 200 : 400));
      return true;
    }

    // 1.5) 主人私聊专属只读工具 qq_check_owner_x：仅校验主人会话 Agent Token（群聊严格 403 Fail-Closed）
    //      绝不向模型暴露冷却秒数或额度数字，防止模型产生“定时打卡”强迫症。
    if (req.method === 'POST' && p === '/api/perception/agent/x-check') {
      const agentTok = String(req.headers['x-agent-token'] || '').trim();
      const ownerOk = agentTok && typeof ctx.isOwnerAgentToken === 'function'
        ? ctx.isOwnerAgentToken(agentTok)
        : false;
      if (!ownerOk) {
        sendJson({ ok: false, error: '该只读工具仅限主人私聊会话可用' }, 403);
        return true;
      }
      if (!xConnector?.requestOnDemandPoll) {
        sendJson({ ok: false, error: 'X 个人动态连接器尚未初始化' }, 503);
        return true;
      }
      const body = await readBody();
      const limit = Math.max(1, Math.min(5, Number(body?.limit) || 4));
      const res = await xConnector.requestOnDemandPoll({
        reason: 'agent_tool',
        allowWait: true,
        limit,
        maxAgeHours: 72,
      });
      const nowMs = Date.now();
      const posts = Array.isArray(res?.posts)
        ? res.posts.slice(0, limit).map((tw) => ({
            ago: formatRelativeAgoZh(tw.createdAtMs, nowMs),
            text: String(tw.text || '').trim().slice(0, 180),
          }))
        : [];
      sendJson({
        ok: Boolean(res?.ok),
        source: res?.polled ? 'fresh' : 'recent_cache',
        note: !res?.ok
          ? (res?.error || 'X 个人动态未开启或暂不可用')
          : (res.polled
            ? '已同步最新公开推文'
            : (posts.length ? '已返回最近看过的推文缓存（若无新动态直接自然聊即可，不必反复翻查）' : '近期暂无公开推文')),
        posts,
      }, res?.ok ? 200 : 400);
      return true;
    }

    // 其余全部接口严格仅限控制台管理员（禁 Agent Token）
    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '该接口仅控制台管理员可用' }, 403);
      return true;
    }

    if (req.method === 'GET' && p === '/api/perception/snapshot') {
      const snap = hub?.getSnapshot?.() || { ok: true, pc: {}, mobile: {}, socialWatch: {}, arbitration: {} };
      const hookStats = ctx.services?.optional?.('perception.socialHooks')?.getStats?.() || {};
      const dyFunnel = dyPersonal?.getFunnelStats?.() || {};
      const xCdp = xConnector?.getCdpStatus ? await xConnector.getCdpStatus().catch(() => null) : null;
      sendJson({ ...snap, hookStats, douyinFunnel: dyFunnel, xCdp });
      return true;
    }

    if (req.method === 'POST' && p === '/api/perception/x/open-login') {
      if (!xConnector?.openLoginWindow) {
        sendJson({ ok: false, error: 'X Chrome CDP 控制器尚未初始化' }, 503);
        return true;
      }
      const body = await readBody();
      const res = await xConnector.openLoginWindow({ handle: body?.handle || '' });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'GET' && p === '/api/perception/config') {
      const norm = normalizePerceptionConfig(cfg.perception);
      const boundPort = ctx.getBoundBridgePort?.() || cfg.consolePort || 3120;
      const lanStatus = mobileHandler?.getLanStatus?.(boundPort) || null;
      sendJson({
        ok: true,
        config: norm,
        webhookPath: '/api/perception/mobile/event',
        boundPort,
        lanStatus,
      });
      return true;
    }

    if (req.method === 'POST' && p === '/api/perception/config') {
      const body = await readBody();
      const incoming = (body && typeof body.config === 'object' && body.config) ? body.config : (body || {});
      const prev = normalizePerceptionConfig(cfg.perception);
      const next = normalizePerceptionConfig(incoming, prev);

      if (body?.rotateMobileToken === true || (next.mobile.enabled && !next.mobile.token)) {
        next.mobile.token = generatePerceptionToken();
      }

      if (ctx.configStore?.patchSection) {
        ctx.configStore.patchSection('perception', next, { reason: 'route_perception_config' });
      } else if (ctx.ROOT && typeof ctx.readConfigObject === 'function' && typeof ctx.atomicWriteJson === 'function') {
        ensureConfigStore(ctx).patchSection('perception', next, { reason: 'route_perception_config' });
      } else {
        cfg.perception = next;
      }

      hub?.syncConfig?.();
      const boundPort = ctx.getBoundBridgePort?.() || cfg.consolePort || 3120;
      const lanStatus = mobileHandler?.syncLanServer ? await mobileHandler.syncLanServer() : (mobileHandler?.getLanStatus?.(boundPort) || null);
      xConnector?.syncConfig?.();
      dyPersonal?.syncConfig?.();

      log(`控制台：已更新全局感知配置 (pc=${next.pc.enabled}, capture=${next.pc.allowNativeCapture}, bl=${next.pc.privacyBlacklist.enabled}, mobile=${next.mobile.enabled}, lan=${lanStatus?.listening ? lanStatus.port : 'off'}, x=${next.socialWatch.xEnabled}, dy=${next.socialWatch.douyinPersonalEnabled})`);
      sendJson({ ok: true, config: next, snapshot: hub?.getSnapshot?.() || null, lanStatus });
      return true;
    }

    if (req.method === 'POST' && p === '/api/perception/pc/test-capture') {
      if (!hub) {
        sendJson({ ok: false, error: '全局感知中枢未就绪' }, 503);
        return true;
      }
      const res = await hub.pcWatcher.captureNativeFrame({ timeoutMs: 4000 });
      sendJson(res, res.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/perception/social/poll') {
      const body = await readBody();
      const target = String(body?.target || 'all').toLowerCase();
      const out = { ok: true };
      if ((target === 'all' || target === 'x') && xConnector) {
        out.x = await xConnector.pollOnce({
          inlinePosts: Array.isArray(body?.posts) ? body.posts : null,
          feedUrl: body?.feedUrl || '',
          proxyUrl: body?.proxyUrl || '',
        });
      }
      if ((target === 'all' || target === 'douyin') && dyPersonal) {
        out.douyin = await dyPersonal.pollOnce({ inlineSnapshot: body?.douyinSnapshot || null });
      }
      sendJson(out);
      return true;
    }

    return false;
  };
}
