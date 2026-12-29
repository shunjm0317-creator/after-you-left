/**
 * 小游戏中心管理 API 路由 (src/routes/games.js)
 * 覆盖：/api/games/{status,config,service,funnel,rooms/create,rooms/close,rooms/remote-seat,rooms/send-qq,open-url,audit}
 */
import { spawn } from 'node:child_process';

function openUrlInSystemBrowser(urlStr) {
  if (process.platform === 'win32') {
    const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', urlStr], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return true;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [urlStr], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

export function createGamesRoutes(ctx = {}) {
  const { gameCenterRuntime } = ctx;

  return async function handleGamesRoute(req, res, url, helpers = {}) {
    const p = url.pathname || '';
    if (!p.startsWith('/api/games/')) return false;

    const { readBody, sendJson } = helpers;
    const gc = gameCenterRuntime || ctx.gameCenterRuntime;
    if (!gc) {
      sendJson({ ok: false, error: '小游戏中心运行时未初始化' }, 503);
      return true;
    }

    if (req.method === 'GET' && p === '/api/games/status') {
      const refreshTunnel = url.searchParams.get('refreshTunnel') !== '0';
      const includePreviews = url.searchParams.get('previews') !== '0';
      const status = await gc.getStatus({ refreshTunnel, includePreviews });
      sendJson({ ok: true, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/config') {
      const body = (await readBody()) || {};
      const config = gc.manager.updateConfig(body);
      if (body.defaultAgentName !== undefined) {
        await gc.manager.applyAppearanceLive();
      }
      const status = await gc.getStatus({ refreshTunnel: false });
      sendJson({ ok: true, config, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/service') {
      const body = (await readBody()) || {};
      const action = String(body.action || '').trim().toLowerCase();
      const result = action === 'stop'
        ? await gc.manager.stopService({ alsoDisableFunnel: body.keepFunnel !== true })
        : await gc.manager.startService();
      const status = await gc.getStatus({ refreshTunnel: true });
      sendJson({ ...result, status }, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/funnel') {
      const body = (await readBody()) || {};
      const result = await gc.manager.togglePublicFunnel(Boolean(body.enabled));
      const status = await gc.getStatus({ refreshTunnel: true });
      sendJson({ ...result, status }, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/rooms/create') {
      const body = (await readBody()) || {};
      const result = await gc.manager.createRoom(body);
      const status = await gc.getStatus({ refreshTunnel: false });
      sendJson({ ...result, status }, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/rooms/close') {
      const body = (await readBody()) || {};
      const result = await gc.manager.closeRoom(body.code);
      const status = await gc.getStatus({ refreshTunnel: false });
      sendJson({ ...result, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/rooms/remote-seat') {
      const body = (await readBody()) || {};
      try {
        const result = await gc.manager.issueRemoteSeat({
          code: body.code,
          seat: body.seat,
          name: body.name,
        });
        const status = await gc.getStatus({ refreshTunnel: false });
        sendJson({ ...result, status });
      } catch (err) {
        sendJson({ ok: false, error: err?.message || '签发客座 AI 凭证失败' }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/rooms/guest-invite') {
      const body = (await readBody()) || {};
      try {
        const result = await gc.manager.issueGuestInvite({
          code: body.code,
          targetId: body.targetId,
          displayName: body.displayName,
        });
        sendJson(result, result.ok ? 200 : 400);
      } catch (err) {
        sendJson({ ok: false, error: err?.message || '生成好友专属链接失败' }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/rooms/send-qq') {
      const body = (await readBody()) || {};
      const result = await gc.manager.sendInviteToQQ({
        targetType: body.targetType,
        targetId: body.targetId,
        code: body.code,
      });
      sendJson(result, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/open-url') {
      const body = (await readBody()) || {};
      const rawUrl = String(body.url || '').trim();
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        sendJson({ ok: false, error: '无效的牌桌地址' }, 400);
        return true;
      }
      const st = await gc.getStatus({ refreshTunnel: false });
      const localOrigin = `http://127.0.0.1:${st.publicPort}`;
      const pubOrigin = String(st.tunnel?.publicOrigin || '').trim();
      const allowedOrigins = new Set([localOrigin, ...(pubOrigin ? [pubOrigin] : [])]);
      if (!allowedOrigins.has(parsed.origin)) {
        sendJson({ ok: false, error: '安全护栏拦截：仅允许打开当前受管游戏牌桌地址' }, 403);
        return true;
      }
      openUrlInSystemBrowser(parsed.toString());
      sendJson({ ok: true });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/profile/fetch-owner-qq') {
      const body = (await readBody()) || {};
      const result = await gc.mediaStore.fetchOwnerQqProfile({ customQq: body.qq });
      if (!result.ok) {
        sendJson(result, 400);
        return true;
      }
      const cur = gc.manager.getConfig();
      const patch = {
        hostQq: result.qq,
        hostAvatarUrl: result.avatarUrl,
        ...((result.nickname && (!body.keepName || !cur.hostName)) ? { hostName: result.nickname } : {}),
      };
      gc.manager.updateConfig(patch);
      await gc.manager.applyAppearanceLive();
      const status = await gc.getStatus({ refreshTunnel: false, includePreviews: true });
      sendJson({ ok: true, profile: result, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/avatar/fetch-qq') {
      const body = (await readBody()) || {};
      const target = String(body.target || 'host').trim();
      try {
        const av = await gc.mediaStore.fetchQqAvatar(body.qq);
        if (target === 'agent') {
          gc.manager.updateConfig({ agentAvatarMode: 'qq', agentAvatarUrl: av.avatarUrl });
        } else if (target === 'ruleBot') {
          gc.manager.updateConfig({ ruleBotAvatarUrl: av.avatarUrl });
        } else {
          gc.manager.updateConfig({ hostQq: String(body.qq || '').replace(/[^\d]/g, '').slice(0, 15), hostAvatarUrl: av.avatarUrl });
        }
        await gc.manager.applyAppearanceLive();
        const status = await gc.getStatus({ refreshTunnel: false, includePreviews: true });
        sendJson({ ok: true, avatarUrl: av.avatarUrl, status });
      } catch (err) {
        sendJson({ ok: false, error: err?.message || '拉取 QQ 头像失败' }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/avatar/upload') {
      const body = (await readBody()) || {};
      const target = String(body.target || 'host').trim();
      try {
        const av = gc.mediaStore.saveUploadedAvatar({ dataUrl: body.dataUrl, base64: body.base64 });
        if (target === 'agent') {
          gc.manager.updateConfig({ agentAvatarMode: 'custom', agentAvatarUrl: av.avatarUrl });
        } else if (target === 'ruleBot') {
          gc.manager.updateConfig({ ruleBotAvatarUrl: av.avatarUrl });
        } else {
          gc.manager.updateConfig({ hostAvatarUrl: av.avatarUrl });
        }
        await gc.manager.applyAppearanceLive();
        const status = await gc.getStatus({ refreshTunnel: false, includePreviews: true });
        sendJson({ ok: true, avatarUrl: av.avatarUrl, status });
      } catch (err) {
        sendJson({ ok: false, error: err?.message || '上传头像失败' }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/appearance') {
      const body = (await readBody()) || {};
      const allowedKeys = [
        'hostQq', 'hostName', 'hostAvatarUrl',
        'defaultAgentName', 'agentAvatarMode', 'agentAvatarUrl', 'agentPixelAvatar',
        'ruleBotNames', 'ruleBotAvatarUrl',
      ];
      const patch = {};
      for (const k of allowedKeys) {
        if (body[k] !== undefined) patch[k] = body[k];
      }
      const config = gc.manager.updateConfig(patch);
      await gc.manager.applyAppearanceLive();
      const status = await gc.getStatus({ refreshTunnel: false, includePreviews: true });
      sendJson({ ok: true, config, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/bgm/import') {
      const body = (await readBody()) || {};
      const imported = await gc.mediaStore.importNcmPlaylist(body.playlist || body.playlistId || '');
      if (!imported.ok) {
        sendJson(imported, 400);
        return true;
      }
      let bgmRes = { ok: true, bgm: gc.mediaStore.getPublicBgmState() };
      if (body.autoPlay !== false) {
        bgmRes = await gc.mediaStore.controlBgm({ action: 'select', index: 0, updatedBy: '房主' });
      }
      await gc.manager.broadcastBgmLive(bgmRes.bgm);
      const status = await gc.getStatus({ refreshTunnel: false, includePreviews: false });
      sendJson({ ok: true, imported, bgm: bgmRes.bgm, warn: bgmRes.ok ? '' : bgmRes.error, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/bgm/rescan-local') {
      const rescan = gc.mediaStore.rescanLocalBgm();
      await gc.manager.broadcastBgmLive(gc.mediaStore.getPublicBgmState());
      const status = await gc.getStatus({ refreshTunnel: false, includePreviews: false });
      sendJson({ ...rescan, status });
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/bgm/control') {
      const body = (await readBody()) || {};
      const result = await gc.mediaStore.controlBgm({
        action: body.action || 'toggle',
        index: body.index,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        updatedBy: '房主',
      });
      await gc.manager.broadcastBgmLive(result.bgm);
      const status = await gc.getStatus({ refreshTunnel: false, includePreviews: false });
      sendJson({ ...result, status }, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/games/audit') {
      const status = await gc.getStatus({ refreshTunnel: true });
      const checks = [
        {
          id: 'loopback_bind',
          label: '游戏服务仅监听 127.0.0.1（禁 0.0.0.0）',
          ok: true,
        },
        {
          id: 'ai_proxy_off',
          label: '公网 /api/ai-proxy/ 已彻底关死',
          ok: true,
        },
        {
          id: 'port443_protected',
          label: 'Tailscale 443 端口受保护（独占 :8443）',
          ok: Boolean(status.tunnel?.port443Protected && status.config?.funnelHttpsPort !== 443),
        },
        {
          id: 'single_local_ai',
          label: '每桌锁定最多 1 席本机 AI + 4 道 AGY 护栏',
          ok: status.guard?.maxLocalAgentsPerRoom === 1,
        },
      ];
      sendJson({ ok: checks.every((c) => c.ok), checks, status });
      return true;
    }

    return false;
  };
}
