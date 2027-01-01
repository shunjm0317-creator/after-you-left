/**
 * 「离开之后的你 → 生活」控制台管理 HTTP 路由 (src/routes/after-you-life.js)
 * 仅允许控制台管理员调用，严禁 AI Agent 令牌访问。
 */

export function createAfterYouLifeRoutes(ctx) {
  const { afterYouLife, log = () => {} } = ctx;

  const isLifePath = (p) => p === '/api/after-you/life' || p.startsWith('/api/after-you/life/');

  return async function handleAfterYouLifeRoutes(req, res, url, { readBody, sendJson }) {
    if (!isLifePath(url.pathname)) return false;

    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '该接口仅控制台管理员可用' }, 403);
      return true;
    }

    if (!afterYouLife) {
      sendJson({ ok: false, error: '生活日程与文字衣柜引擎尚未初始化' }, 503);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/after-you/life') {
      sendJson({ ok: true, ...afterYouLife.getSnapshot() });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/config') {
      try {
        const body = (await readBody()) || {};
        afterYouLife.setEnabled(body.enabled !== false);
        sendJson({ ok: true, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/schedule/upsert') {
      try {
        const body = (await readBody()) || {};
        const event = afterYouLife.upsertEvent({
          id: body.id,
          date: body.date,
          start: body.start,
          end: body.end,
          activity: body.activity,
          location: body.location,
          isOuting: Boolean(body.isOuting),
          outfitId: body.outfitId,
          outfitName: body.outfitName ?? body.outfit,
          note: body.note,
          source: 'owner',
        });
        log(`[after-you-life] 控制台保存日程 ${event.date} ${event.start}-${event.end} ${event.activity}`);
        sendJson({ ok: true, event, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/schedule/delete') {
      try {
        const body = (await readBody()) || {};
        const r = afterYouLife.removeEvent({ date: body.date, id: body.id });
        log(`[after-you-life] 控制台删除日程 ${r.removed.date} ${r.removed.activity}`);
        sendJson({ ok: true, removed: r.removed, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/wardrobe/add') {
      try {
        const body = (await readBody()) || {};
        const item = afterYouLife.addWardrobeItem({
          tag: body.tag,
          name: body.name,
          description: body.description,
          naiTags: body.naiTags,
        });
        sendJson({ ok: true, item, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/wardrobe/update') {
      try {
        const body = (await readBody()) || {};
        const item = afterYouLife.updateWardrobeItem(body.id, {
          tag: body.tag,
          name: body.name,
          description: body.description,
          naiTags: body.naiTags,
        });
        sendJson({ ok: true, item, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/wardrobe/delete') {
      try {
        const body = (await readBody()) || {};
        const r = afterYouLife.removeWardrobeItem(body.id);
        sendJson({ ok: true, removed: r.removed, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/after-you/life/wardrobe/wear') {
      try {
        const body = (await readBody()) || {};
        const r = afterYouLife.wearOutfit({
          itemId: body.id ?? body.itemId,
          outfitName: body.outfitName ?? body.outfit,
          locked: body.locked !== false,
          lockedBy: 'owner',
          reason: body.reason || '控制台手动换装',
          clear: body.clear === true,
        });
        try {
          const wornTag = r?.item?.tag || '';
          if (wornTag) {
            (ctx.autonomyV3 || ctx.services?.optional?.('autonomy'))?.emitMoodEvent?.({
              type: 'life_wardrobe_changed',
              scope: 'owner_private',
              tag: wornTag,
              reason: `换上了「${wornTag}」穿搭`,
            });
          }
        } catch {}
        sendJson({ ok: true, worn: r, ...afterYouLife.getSnapshot() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    sendJson({ ok: false, error: '未知的生活日程或衣柜接口' }, 404);
    return true;
  };
}
