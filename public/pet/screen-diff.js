/* eslint-disable no-undef */
/**
 * 轻量本地像素差分检测器 (public/pet/screen-diff.js)
 * 在 32×18 离屏画布上计算前后两帧亮度平均绝对差（MAD, 0~1），
 * 静止画面直接本地丢弃，实现 0 网络 / 0 Token 消耗。
 */
(function initScreenDiffModule(globalObj) {
  'use strict';

  const W = 32;
  const H = 18;
  const N = W * H;

  function createDiffer() {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    let prevLuma = null;

    function decodeBase64Image(base64, mimeType = 'image/jpeg') {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = `data:${mimeType};base64,${base64}`;
      });
    }

    async function compareBase64(base64, mimeType = 'image/jpeg', excludeNormRect = null) {
      if (!ctx || !base64) return { diffScore: 0, sceneChanged: false, firstFrame: !prevLuma };
      const img = await decodeBase64Image(base64, mimeType);
      if (!img) return { diffScore: 0, sceneChanged: false, firstFrame: !prevLuma };
      try {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(img, 0, 0, W, H);
        const rgba = ctx.getImageData(0, 0, W, H).data;
        const cur = new Uint8Array(N);
        for (let i = 0; i < N; i += 1) {
          const p = i * 4;
          cur[i] = Math.round(rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114);
        }
        if (!prevLuma) {
          prevLuma = cur;
          return { diffScore: 1, sceneChanged: true, firstFrame: true };
        }
        const ex = excludeNormRect && Number.isFinite(excludeNormRect.x) && Number.isFinite(excludeNormRect.w) && excludeNormRect.w > 0
          ? {
              x0: Math.max(0, Math.floor(excludeNormRect.x * W)),
              x1: Math.min(W, Math.ceil((excludeNormRect.x + excludeNormRect.w) * W)),
              y0: Math.max(0, Math.floor(excludeNormRect.y * H)),
              y1: Math.min(H, Math.ceil((excludeNormRect.y + excludeNormRect.h) * H)),
            }
          : null;
        let sum = 0;
        let activeCount = 0;
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            if (ex && x >= ex.x0 && x < ex.x1 && y >= ex.y0 && y < ex.y1) continue;
            const i = y * W + x;
            sum += Math.abs(cur[i] - prevLuma[i]);
            activeCount += 1;
          }
        }
        prevLuma = cur;
        const denom = Math.max(1, activeCount) * 255;
        const diffScore = Math.round((sum / denom) * 1000) / 1000;
        return {
          diffScore,
          sceneChanged: diffScore >= 0.16,
          firstFrame: false,
        };
      } catch {
        return { diffScore: 0, sceneChanged: false, firstFrame: !prevLuma };
      }
    }

    function reset() {
      prevLuma = null;
    }

    return { compareBase64, reset };
  }

  function decodeImg(base64, mimeType = 'image/jpeg') {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = `data:${mimeType};base64,${base64}`;
    });
  }

  function drawCoverOrContain(ctx, img, dx, dy, dw, dh) {
    const sw = Math.max(1, img.naturalWidth || img.width || 1);
    const sh = Math.max(1, img.naturalHeight || img.height || 1);
    const scale = Math.min(dw / sw, dh / sh);
    const rw = Math.round(sw * scale);
    const rh = Math.round(sh * scale);
    const rx = dx + Math.round((dw - rw) / 2);
    const ry = dy + Math.round((dh - rh) / 2);
    ctx.fillStyle = '#0c0e14';
    ctx.fillRect(dx, dy, dw, dh);
    ctx.drawImage(img, rx, ry, rw, rh);
  }

  function drawBadge(ctx, text, x, y, highlight = false) {
    ctx.save();
    ctx.font = 'bold 18px "Microsoft YaHei", "Segoe UI", sans-serif';
    const tw = Math.ceil(ctx.measureText(text).width);
    const bw = tw + 20;
    const bh = 28;
    ctx.fillStyle = highlight ? 'rgba(220, 38, 88, 0.88)' : 'rgba(12, 16, 26, 0.82)';
    ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 10, y + bh / 2);
    ctx.restore();
  }

  /**
   * 将 2~3 张近期画面拼成 1 张带时间戳标注的 1280×720 过程对比图（只占 1 张图上下文预算）：
   * - 2 帧：左「-Xs前」 + 右「此刻最新」
   * - 3 帧：上方两小格（-Xs前 / -Ys前） + 下方整行大格（此刻最新，细节最清晰）
   */
  async function buildProcessCollage(frames = [], opts = {}) {
    const list = Array.isArray(frames) ? frames.filter((f) => f && f.data) : [];
    if (list.length <= 1) {
      return { data: list[0]?.data || '', frameCount: list.length, isCollage: false };
    }
    const picked = list.slice(-3);
    const imgs = await Promise.all(picked.map((f) => decodeImg(f.data, 'image/jpeg')));
    if (imgs.some((im) => !im)) {
      return { data: picked[picked.length - 1].data, frameCount: 1, isCollage: false };
    }
    const cw = Math.max(640, Number(opts.width) || 1280);
    const ch = Math.max(360, Number(opts.height) || 720);
    const quality = Math.max(0.55, Math.min(0.92, Number(opts.quality) || 0.78));
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext('2d');
    if (!ctx) return { data: picked[picked.length - 1].data, frameCount: 1, isCollage: false };

    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, cw, ch);
    const latestTs = Number(picked[picked.length - 1].ts) || Date.now();
    const labelFor = (idx) => {
      if (idx === picked.length - 1) return '此刻最新';
      const sec = Math.max(1, Math.round((latestTs - (Number(picked[idx].ts) || latestTs)) / 1000));
      return `${sec}秒前`;
    };

    const gap = 4;
    if (picked.length === 2) {
      const halfW = Math.floor((cw - gap) / 2);
      drawCoverOrContain(ctx, imgs[0], 0, 0, halfW, ch);
      drawBadge(ctx, labelFor(0), 10, 10, false);
      drawCoverOrContain(ctx, imgs[1], halfW + gap, 0, cw - halfW - gap, ch);
      drawBadge(ctx, labelFor(1), halfW + gap + 10, 10, true);
    } else {
      const topH = Math.round(ch * 0.40);
      const botY = topH + gap;
      const botH = ch - botY;
      const halfW = Math.floor((cw - gap) / 2);
      drawCoverOrContain(ctx, imgs[0], 0, 0, halfW, topH);
      drawBadge(ctx, labelFor(0), 10, 10, false);
      drawCoverOrContain(ctx, imgs[1], halfW + gap, 0, cw - halfW - gap, topH);
      drawBadge(ctx, labelFor(1), halfW + gap + 10, 10, false);
      drawCoverOrContain(ctx, imgs[2], 0, botY, cw, botH);
      drawBadge(ctx, labelFor(2), 10, botY + 10, true);
    }

    const dataUrl = cv.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    return { data: base64, frameCount: picked.length, isCollage: true };
  }

  globalObj.AylScreenDiff = { createDiffer, buildProcessCollage };
})(window);
