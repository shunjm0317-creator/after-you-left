/**
 * 原生 Live2D 桌宠 HTTP 与 SSE 路由 (src/routes/pet.js)
 * 覆盖：/api/pet/{status,config,toggle,install-runtime,models/rescan,command,telemetry,stream,models/:id/*}
 */
import fs from 'node:fs';
import path from 'node:path';

const MIME_MAP = Object.freeze({
  '.json': 'application/json; charset=utf-8',
  '.moc3': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
});

export function createPetRoutes(ctx = {}) {
  const { desktopPetRuntime } = ctx;

  return async function handlePetRoute(req, res, url, helpers = {}) {
    const p = url.pathname || '';
    if (!p.startsWith('/api/pet/')) return false;

    const { readBody, sendJson } = helpers;
    const pet = desktopPetRuntime || ctx.desktopPetRuntime;
    if (!pet) {
      sendJson({ ok: false, error: 'Live2D 桌宠管理器未初始化' }, 503);
      return true;
    }

    if (req.method === 'GET' && p === '/api/pet/status') {
      sendJson({ ok: true, status: pet.getStatus() });
      return true;
    }

    if (req.method === 'GET' && p === '/api/pet/stream') {
      pet.subscribeSse(res);
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/config') {
      const body = await readBody(req);
      const next = pet.updateConfig(body || {});
      sendJson({ ok: true, config: next, status: pet.getStatus() });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/toggle') {
      const body = await readBody(req);
      const result = pet.setEnabled(Boolean(body?.enabled));
      sendJson({ ...result, status: pet.getStatus() }, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/install-runtime') {
      const result = pet.triggerInstallRuntime();
      sendJson({ ...result, status: pet.getStatus() });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/models/rescan') {
      const models = pet.scanModels();
      pet.broadcast('models_updated', { models });
      sendJson({ ok: true, models, status: pet.getStatus() });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/command') {
      const body = await readBody(req);
      const result = pet.sendCommand(body || {});
      sendJson(result, result.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/telemetry') {
      const body = await readBody(req);
      const telemetry = pet.reportTelemetry(body || {});
      sendJson({ ok: true, telemetry });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/tactile') {
      const engine = ctx.petTactile || pet.tactileEngine;
      if (!engine) {
        sendJson({ ok: false, error: '触感引擎未初始化' }, 503);
        return true;
      }
      const body = await readBody();
      const result = engine.recordTouch(body || {});
      sendJson(result, result?.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'GET' && p === '/api/pet/tactile/state') {
      const engine = ctx.petTactile || pet.tactileEngine;
      if (!engine) {
        sendJson({ ok: false, error: '触感引擎未初始化' }, 503);
        return true;
      }
      const modelId = String(url.searchParams.get('modelId') || pet.getConfig?.()?.activeModelId || '').trim();
      sendJson({ ok: true, tactile: engine.getPublicSnapshot(modelId) });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/tactile/profile') {
      const engine = ctx.petTactile || pet.tactileEngine;
      if (!engine) {
        sendJson({ ok: false, error: '触感引擎未初始化' }, 503);
        return true;
      }
      const body = (await readBody()) || {};
      const modelId = String(body.modelId || pet.getConfig?.()?.activeModelId || '').trim();
      if (body.settings && typeof body.settings === 'object') {
        engine.updateSettings(body.settings);
      }
      if (body.partId || (body.zoneWeights && typeof body.zoneWeights === 'object')) {
        const profRes = engine.updatePartOverride(modelId, body);
        if (!profRes?.ok) {
          sendJson(profRes, 400);
          return true;
        }
      }
      sendJson({ ok: true, tactile: engine.getPublicSnapshot(modelId) });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/tactile/reset') {
      const engine = ctx.petTactile || pet.tactileEngine;
      if (!engine) {
        sendJson({ ok: false, error: '触感引擎未初始化' }, 503);
        return true;
      }
      engine.resetSensory();
      const modelId = String(pet.getConfig?.()?.activeModelId || '').trim();
      sendJson({ ok: true, tactile: engine.getPublicSnapshot(modelId) });
      return true;
    }

    if (req.method === 'GET' && p === '/api/pet/screen/state') {
      const sw = ctx.petScreen || pet.screenWatch;
      if (!sw) {
        sendJson({ ok: false, error: '看屏陪玩引擎未初始化' }, 503);
        return true;
      }
      sendJson({ ok: true, screen: sw.getPublicSnapshot() });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/screen/config') {
      const sw = ctx.petScreen || pet.screenWatch;
      if (!sw) {
        sendJson({ ok: false, error: '看屏陪玩引擎未初始化' }, 503);
        return true;
      }
      const body = (await readBody()) || {};
      const screen = sw.updateConfig(body);
      sendJson({ ok: true, screen });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/screen/foreground') {
      const sw = ctx.petScreen || pet.screenWatch;
      if (!sw) {
        sendJson({ ok: false, error: '看屏陪玩引擎未初始化' }, 503);
        return true;
      }
      const body = (await readBody()) || {};
      const screen = sw.reportForeground(body);
      sendJson({ ok: true, screen });
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/screen/frame') {
      const sw = ctx.petScreen || pet.screenWatch;
      if (!sw) {
        sendJson({ ok: false, error: '看屏陪玩引擎未初始化' }, 503);
        return true;
      }
      const body = (await readBody({ maxBytes: 8_000_000 })) || {};
      const result = await sw.submitScreenFrame(body);
      sendJson(result, result?.ok ? 200 : (result?.blocked ? 403 : 400));
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/screen/peek') {
      const sw = ctx.petScreen || pet.screenWatch;
      if (!sw) {
        sendJson({ ok: false, error: '看屏陪玩引擎未初始化' }, 503);
        return true;
      }
      const body = (await readBody()) || {};
      const result = sw.requestManualPeek(String(body.note || ''));
      sendJson(result, result?.ok ? 200 : (result?.blocked ? 403 : 400));
      return true;
    }

    if (req.method === 'POST' && p === '/api/pet/input') {
      const petBridge = ctx.petBridge || pet.sessionBridge;
      if (!petBridge) {
        sendJson({ ok: false, error: '桌宠会话桥接未初始化' }, 503);
        return true;
      }
      const body = await readBody({ maxBytes: 22_000_000 });
      const result = await petBridge.handleOwnerInput(body || {});
      sendJson(result, result?.ok ? 200 : 400);
      return true;
    }

    if (req.method === 'GET' && p.startsWith('/api/pet/audio/')) {
      const token = p.slice('/api/pet/audio/'.length).trim();
      const rec = (ctx.petBridge || pet.sessionBridge)?.resolveAudioTicket?.(token);
      if (!rec) {
        sendJson({ ok: false, error: '音频票据无效或已过期' }, 404);
        return true;
      }
      try {
        const stat = fs.statSync(rec.filePath);
        res.writeHead(200, {
          'content-type': rec.mimeType || 'audio/wav',
          'content-length': stat.size,
          'cache-control': 'no-store',
        });
        fs.createReadStream(rec.filePath).pipe(res);
      } catch {
        sendJson({ ok: false, error: '读取音频文件失败' }, 404);
      }
      return true;
    }

    // ── 模型资源路由 (/api/pet/models/:id/...) ─────────────────────────────
    if (req.method === 'GET' && p.startsWith('/api/pet/models/')) {
      const rest = p.slice('/api/pet/models/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0) {
        sendJson({ ok: false, error: '无效模型资源路径' }, 400);
        return true;
      }
      let modelId = '';
      try {
        modelId = decodeURIComponent(rest.slice(0, slashIdx));
      } catch {
        sendJson({ ok: false, error: '无效模型 ID 编码' }, 400);
        return true;
      }
      const subPath = rest.slice(slashIdx + 1);

      if (subPath === 'model.model3.json') {
        const sanitized = pet.buildSanitizedModel3Json(modelId);
        if (!sanitized) {
          sendJson({ ok: false, error: `模型不存在或损坏: ${modelId}` }, 404);
          return true;
        }
        sendJson(sanitized);
        return true;
      }

      if (subPath === 'meta') {
        const meta = pet.getModelMeta?.(modelId) || null;
        if (!meta) {
          sendJson({ ok: false, error: `模型元数据不存在: ${modelId}` }, 404);
          return true;
        }
        sendJson({ ok: true, meta });
        return true;
      }

      if (subPath === 'preview') {
        const previewPath = pet.resolveModelPreviewPath(modelId);
        if (!previewPath) {
          if (url.searchParams.get('format') === 'json') {
            sendJson({ ok: false, error: '未找到模型预览图' }, 404);
          } else {
            res.writeHead(404);
            res.end();
          }
          return true;
        }
        const ext = path.extname(previewPath).toLowerCase();
        const mime = MIME_MAP[ext] || 'image/png';
        try {
          if (url.searchParams.get('format') === 'json') {
            const buf = fs.readFileSync(previewPath);
            sendJson({ ok: true, dataUri: `data:${mime};base64,${buf.toString('base64')}` });
            return true;
          }
          const stat = fs.statSync(previewPath);
          res.writeHead(200, {
            'content-type': mime,
            'content-length': stat.size,
            'cache-control': 'public, max-age=3600',
          });
          fs.createReadStream(previewPath).pipe(res);
        } catch {
          if (url.searchParams.get('format') === 'json') {
            sendJson({ ok: false, error: '读取模型预览图失败' }, 404);
          } else {
            res.writeHead(404);
            res.end();
          }
        }
        return true;
      }

      const filePath = pet.resolveModelAssetPath(modelId, subPath);
      if (!filePath) {
        sendJson({ ok: false, error: '资源不存在或被安全规则拒绝' }, 404);
        return true;
      }
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_MAP[ext] || 'application/octet-stream';
      try {
        const stat = fs.statSync(filePath);
        res.writeHead(200, {
          'content-type': mime,
          'content-length': stat.size,
          'cache-control': 'public, max-age=3600',
        });
        fs.createReadStream(filePath).pipe(res);
      } catch {
        res.writeHead(404);
        res.end();
      }
      return true;
    }

    return false;
  };
}
