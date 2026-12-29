/* eslint-disable no-undef */
/**
 * 透明穿透快照与 Live2D 实时 Drawable 网格部位命中引擎 (public/pet/part-hittest.js)
 * 移植自旧桌宠 dsh-pet-bridge/shell/src/{preload.js,main.js} 的核心避坑实现：
 * 1. 用 2D 离屏画布快照替代直接 gl.readPixels，彻底根治遮罩 FBO 残留导致的穿透乱闪；
 * 2. 内置 2 帧滞回防抖器；
 * 3. 按当前变形后的 Drawable 三角形 + 重心坐标 UV 贴图 Alpha 判定最上层有效部位，
 *    自动匹配 cdi3.json 中文部件名与 7 大通用语义区（4096 贴图自动降采样至 512px 省内存）。
 */
(function initPetHitTestModule(globalObj) {
  'use strict';

  const ALPHA_THRESHOLD_SCREEN = 12;
  const ALPHA_THRESHOLD_TEX = 0.06;
  const MAX_TEX_CACHE_EDGE = 512;

  function createAlphaProbe(canvas) {
    const snapCanvas = document.createElement('canvas');
    let snapCtx = null;
    let snapData = null;
    let snapW = 0;
    let snapH = 0;
    let snapKey = '';
    let snapAt = 0;
    let alphaBroken = false;

    // 2 帧滞回防抖
    let confirmed = null;
    let pending = null;
    let count = 0;

    function ensureSnapshot(maxW = 320, force = false) {
      if (!canvas || !canvas.width || !canvas.height) return null;
      const key = `${canvas.width}x${canvas.height}`;
      const now = performance.now();
      if (!force && snapData && snapKey === key && now - snapAt < 60) {
        return { data: snapData, w: snapW, h: snapH };
      }
      const w = Math.max(8, Math.min(maxW, canvas.width));
      const h = Math.max(8, Math.round((w * canvas.height) / canvas.width));
      try {
        if (snapCanvas.width !== w) snapCanvas.width = w;
        if (snapCanvas.height !== h) snapCanvas.height = h;
        snapCtx = snapCtx || snapCanvas.getContext('2d', { willReadFrequently: true });
        if (!snapCtx) {
          alphaBroken = true;
          return snapData ? { data: snapData, w: snapW, h: snapH } : null;
        }
        snapCtx.clearRect(0, 0, w, h);
        snapCtx.drawImage(canvas, 0, 0, w, h);
        snapData = snapCtx.getImageData(0, 0, w, h).data;
        snapW = w;
        snapH = h;
        snapKey = key;
        snapAt = now;
        alphaBroken = false;
        return { data: snapData, w: snapW, h: snapH };
      } catch {
        alphaBroken = true;
        return snapData ? { data: snapData, w: snapW, h: snapH } : null;
      }
    }

    function alphaAt(clientX, clientY) {
      if (!canvas) return 0;
      const r = canvas.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return 0;
      const s = ensureSnapshot(320, false);
      if (!s || !s.data) return 0;
      const nx = (clientX - r.left) / r.width;
      const ny = (clientY - r.top) / r.height;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return 0;
      const px = Math.min(s.w - 1, Math.max(0, Math.round(nx * (s.w - 1))));
      const py = Math.min(s.h - 1, Math.max(0, Math.round(ny * (s.h - 1))));
      return s.data[(py * s.w + px) * 4 + 3];
    }

    function isOverPixel(clientX, clientY, boundsFallback = null) {
      const a = alphaAt(clientX, clientY);
      if (a > ALPHA_THRESHOLD_SCREEN) return true;
      if (!alphaBroken) return false;
      if (boundsFallback) {
        return clientX >= boundsFallback.x - 4 && clientX <= boundsFallback.x + boundsFallback.width + 4
          && clientY >= boundsFallback.y - 4 && clientY <= boundsFallback.y + boundsFallback.height + 4;
      }
      return false;
    }

    function evaluateWithHysteresis(rawHit) {
      if (rawHit === confirmed) {
        pending = rawHit;
        count = 0;
      } else if (rawHit === pending) {
        count += 1;
        if (count >= 2) confirmed = rawHit;
      } else {
        pending = rawHit;
        count = 1;
      }
      if (confirmed === null) confirmed = rawHit;
      return confirmed;
    }

    function resetHysteresis() {
      confirmed = null;
      pending = null;
      count = 0;
    }

    return {
      alphaAt,
      isOverPixel,
      evaluateWithHysteresis,
      resetHysteresis,
      invalidate: () => { snapAt = 0; },
    };
  }

  function ptInTri(px, py, ax, ay, bx, by, cx, cy) {
    const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
    const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
    return !(hasNeg && hasPos);
  }

  function barycentric(px, py, ax, ay, bx, by, cx, cy) {
    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-8) return null;
    const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denom;
    const w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denom;
    const w2 = 1 - w0 - w1;
    return [w0, w1, w2];
  }

  function buildScaledTexData(source) {
    try {
      const sw = source.naturalWidth || source.videoWidth || source.width || 0;
      const sh = source.naturalHeight || source.videoHeight || source.height || 0;
      if (!sw || !sh) return null;
      const scale = Math.min(1, MAX_TEX_CACHE_EDGE / Math.max(sw, sh));
      const w = Math.max(16, Math.round(sw * scale));
      const h = Math.max(16, Math.round(sh * scale));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, w, h);
      return { w, h, data: ctx.getImageData(0, 0, w, h).data };
    } catch {
      return null;
    }
  }

  function fallbackZoneByHeightRatio(ny, visBox) {
    const h = Math.max(0.01, visBox.y1 - visBox.y0);
    // Cubism 坐标 y 向上为正，转换成 0=头顶, 1=脚底
    const fromTop = (visBox.y1 - ny) / h;
    if (fromTop < 0.16) return 'head';
    if (fromTop < 0.28) return 'face';
    if (fromTop < 0.36) return 'neck_shoulder';
    if (fromTop < 0.48) return 'chest';
    if (fromTop < 0.65) return 'waist_skirt';
    return 'leg_intimate';
  }

  function createPartHitTester() {
    let cachedModelRef = null;
    let texCache = [];

    function resetCache() {
      cachedModelRef = null;
      texCache = [];
    }

    function sampleDrawableAlpha(model, internalModel, drawables, idx, tri, weights) {
      const uvs = drawables.vertexUvs?.[idx];
      if (!uvs) return null;
      const ti = drawables.textureIndices?.[idx] || 0;
      const tex = model.textures?.[ti];
      const src = tex?.baseTexture?.resource?.source || tex?.baseTexture?.resource?.image;
      if (!src) return null;
      if (texCache[ti] === undefined) {
        texCache[ti] = buildScaledTexData(src);
      }
      const cache = texCache[ti];
      if (!cache) return null;
      const [a, b, c] = tri;
      const u = uvs[a * 2] * weights[0] + uvs[b * 2] * weights[1] + uvs[c * 2] * weights[2];
      const v = uvs[a * 2 + 1] * weights[0] + uvs[b * 2 + 1] * weights[1] + uvs[c * 2 + 1] * weights[2];
      const flip = internalModel.textureFlipY !== false;
      const iy = flip ? v : 1 - v;
      const px = Math.min(cache.w - 1, Math.max(0, Math.round(u * (cache.w - 1))));
      const py = Math.min(cache.h - 1, Math.max(0, Math.round(iy * (cache.h - 1))));
      return cache.data[(py * cache.w + px) * 4 + 3] / 255;
    }

    function hitPartAt(model, clientX, clientY, modelMeta = {}) {
      if (!model || !globalObj.PIXI) return { ok: false, error: 'no model' };
      if (cachedModelRef !== model) {
        cachedModelRef = model;
        texCache = [];
      }
      const im = model.internalModel;
      const raw = im?.coreModel?._model;
      if (!raw?.drawables || !raw?.parts) return { ok: false, error: 'no raw model' };

      const d = raw.drawables;
      const parts = raw.parts;
      const renderOrders = d.renderOrders || (typeof raw.getRenderOrders === 'function' ? raw.getRenderOrders() : null) || d.drawOrders || [];
      const origW = im.originalWidth || 1;
      const origH = im.originalHeight || 1;
      const ppu = raw.canvasinfo?.PixelsPerUnit || origW || 1;
      const p = model.toModelPosition(new globalObj.PIXI.Point(clientX, clientY));
      const nx = (p.x - origW / 2) / ppu;
      const ny = -(p.y - origH / 2) / ppu;
      const uX = p.x / origW;
      const uY = p.y / origH;

      const partNames = modelMeta?.partNames || {};
      const partZoneMap = modelMeta?.partZoneMap || {};
      const partOverrides = modelMeta?.partOverrides || {};
      const hits = [];
      let vx0 = 1e9, vx1 = -1e9, vy0 = 1e9, vy1 = -1e9;

      for (let i = 0; i < d.count; i += 1) {
        if ((d.opacities[i] || 0) <= 0.01) continue;
        const vp = d.vertexPositions[i];
        if (!vp || vp.length < 6) continue;

        let bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
        for (let v = 0; v < vp.length; v += 2) {
          const x = vp[v];
          const y = vp[v + 1];
          if (x < bx0) bx0 = x;
          if (x > bx1) bx1 = x;
          if (y < by0) by0 = y;
          if (y > by1) by1 = y;
        }
        if (bx0 < vx0) vx0 = bx0;
        if (bx1 > vx1) vx1 = bx1;
        if (by0 < vy0) vy0 = by0;
        if (by1 > vy1) vy1 = by1;

        if (nx < bx0 || nx > bx1 || ny < by0 || ny > by1) continue;
        const idx = d.indices[i];
        const ic = d.indexCounts[i];
        if (!idx || ic < 3) continue;

        let hitTri = null;
        let hitW = null;
        for (let k = 0; k < ic; k += 3) {
          const a = idx[k], b = idx[k + 1], c = idx[k + 2];
          const ax = vp[a * 2], ay = vp[a * 2 + 1];
          const bx = vp[b * 2], by = vp[b * 2 + 1];
          const cx = vp[c * 2], cy = vp[c * 2 + 1];
          if (!ptInTri(nx, ny, ax, ay, bx, by, cx, cy)) continue;
          hitTri = [a, b, c];
          hitW = barycentric(nx, ny, ax, ay, bx, by, cx, cy) || [0.34, 0.33, 0.33];
          break;
        }
        if (!hitTri) continue;
        const alpha = sampleDrawableAlpha(model, im, d, i, hitTri, hitW);
        if (alpha !== null && alpha < ALPHA_THRESHOLD_TEX) continue;

        const pi = d.parentPartIndices[i];
        const partId = String(parts.ids[pi] || '');
        const ov = partOverrides[partId] || null;
        hits.push({
          drawable: String(d.ids[i] || ''),
          partId,
          partName: ov?.label || partNames[partId] || partId,
          zone: ov?.zone || partZoneMap[partId] || null,
          renderOrder: renderOrders[i] ?? 0,
          alpha: alpha === null ? null : Number(alpha.toFixed(3)),
        });
      }

      hits.sort((a, b) => b.renderOrder - a.renderOrder);
      const semanticPick = hits.find((h) => Boolean(h.zone)) || hits[0] || null;
      const visBox = vx1 > vx0 ? { x0: vx0, x1: vx1, y0: vy0, y1: vy1 } : { x0: -0.5, x1: 0.5, y0: -0.8, y1: 0.8 };
      const customRegions = Array.isArray(modelMeta?.customRegions) ? modelMeta.customRegions : [];
      if (hits.length > 0 && customRegions.length > 0) {
        for (const r of customRegions) {
          if (!r || !r.id || !(r.rx > 0) || !(r.ry > 0)) continue;
          const inside = r.shape === 'rect'
            ? (Math.abs(uX - r.cx) <= r.rx && Math.abs(uY - r.cy) <= r.ry)
            : ((((uX - r.cx) / r.rx) ** 2 + ((uY - r.cy) / r.ry) ** 2) <= 1);
          if (!inside) continue;
          const ov = partOverrides[r.id] || null;
          return {
            ok: true,
            hitCount: hits.length,
            partId: r.id,
            partName: ov?.label || r.label || r.id,
            zone: ov?.zone || r.zone || 'intimate_core',
            drawable: semanticPick?.drawable || '',
            renderOrder: semanticPick?.renderOrder ?? -1,
            isRegion: true,
            nx: Number(nx.toFixed(4)),
            ny: Number(ny.toFixed(4)),
            uX: Number(uX.toFixed(4)),
            uY: Number(uY.toFixed(4)),
            hits: hits.slice(0, 8),
          };
        }
      }
      const zone = semanticPick?.zone || fallbackZoneByHeightRatio(ny, visBox);

      return {
        ok: true,
        hitCount: hits.length,
        partId: semanticPick?.partId || '',
        partName: semanticPick?.partName || '',
        zone,
        drawable: semanticPick?.drawable || '',
        renderOrder: semanticPick?.renderOrder ?? -1,
        nx: Number(nx.toFixed(4)),
        ny: Number(ny.toFixed(4)),
        hits: hits.slice(0, 8),
      };
    }

    return { hitPartAt, resetCache };
  }

  globalObj.AylPetHitTest = {
    createAlphaProbe,
    createPartHitTester,
  };
})(window);
