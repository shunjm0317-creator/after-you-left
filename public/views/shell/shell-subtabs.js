(function initView_shell_subtabs(globalScope) {
  const __run = function (AYL) {
/**
 * 通用液态玻璃分段滑块（Kyant0 LiquidBottomTabs 物理模型）：
 * 二阶弹簧驱动水滴透镜 thumb，支持连续 pressProgress 按压鼓起、动量速度倾斜与指数橡皮筋边界阻尼。
 * @param {HTMLElement} track 分段容器
 * @param {{ itemSelector: string, activeClass: string, onPick: (item: HTMLElement) => void }} opts
 */
function mountLiquidSegmented(track, { itemSelector, activeClass, onPick }) {
  if (!track || track.__lgSeg) return null;
  const thumb = document.createElement('span');
  thumb.className = 'ms-lg-thumb lg-seg-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  track.prepend(thumb);

  const MAX_OVER_PX = 9.5;
  const OVER_TAU_PX = 38.0;
  const st = {
    x: 0, y: 0, w: 0, h: 0,
    tx: 0, ty: 0, tw: 0, th: 0,
    vx: 0, vy: 0, vw: 0, vh: 0,
    pressP: 0, vPress: 0,
    gelX: 0, vGelX: 0, gelY: 0, vGelY: 0,
    skew: 0, vSkew: 0,
    overRatio: 0,
    raf: 0, lastT: 0,
    pressed: false, dragging: false, ready: false,
  };
  const isThumbHiddenByCss = () => {
    try {
      return typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && window.getComputedStyle(thumb)?.display === 'none';
    } catch {
      return false;
    }
  };
  const isBypassed = () => {
    if (Boolean(typeof __reducedMotionQuery !== 'undefined' && __reducedMotionQuery && __reducedMotionQuery.matches)) return true;
    if (isThumbHiddenByCss()) return true;
    const root = document.documentElement;
    if (!root) return false;
    if (root.classList?.contains('spring-reduced-motion')) return true;
    const variant = root.dataset ? root.dataset.themeVariant : root.getAttribute?.('data-theme-variant');
    return typeof variant === 'string' && variant.startsWith('google-');
  };
  const isNoMag = () => {
    const root = document.documentElement;
    return Boolean(root && ((root.dataset && root.dataset.noMagnetic === '1') || root.getAttribute?.('data-no-magnetic') === '1'));
  };
  let cachedItems = null;
  let cachedChildCount = -1;
  const items = (force = false) => {
    const len = track.children ? track.children.length : 0;
    if (force || !cachedItems || len !== cachedChildCount) {
      cachedItems = Array.from(track.querySelectorAll(itemSelector));
      cachedChildCount = track.children ? track.children.length : 0;
    }
    return cachedItems;
  };
  const resolveCapRadius = (hPx) => (
    (track.classList?.contains?.('lg-bottom-dock') || track.id === 'memoryJumpNav' || track.id === 'v2HubTabs' || track.classList?.contains?.('v2-hub-tabs'))
      ? hPx * 0.5
      : (track.classList?.contains?.('v2-main-tabs')
        ? 14
        : (track.classList?.contains?.('sess-filter-tabs')
          ? 11
          : (track.classList?.contains?.('v2-op-tabs') ? 9 : Math.min(16, hPx * 0.5))))
  );

  // v3.5.0-beta.40: 飞行/拖拽途中将 thumb.style.width/height 锁定为恒定基准尺寸，通过 GPU compositor scale 承载变宽插值，实现动画帧内 0 次 DOM Layout Reflow
  let liveBaseW = 0;
  let liveBaseH = 0;
  let lastPaintW = -1;
  let lastPaintH = -1;
  let lastBorderRadius = '';
  let lastThumbTf = '';
  let pendingFollowFn = null;
  let pendingTugDelta = 0;
  let hasPendingTug = false;
  let lastLiveClass = false;
  const lastVars = Object.create(null);
  const setThumbTf = (tf) => {
    if (lastThumbTf === tf) return;
    lastThumbTf = tf;
    thumb.style.transform = tf;
  };
  const setTrackVar = (prop, val) => {
    if (lastVars[prop] === val) return;
    lastVars[prop] = val;
    track.style?.setProperty?.(prop, val);
  };
  const qSegPress = (v) => (v <= 0.004 ? '0' : (v >= 0.985 ? '1' : (Math.round(v * 40) / 40).toFixed(3)));
  const qSegGel = (v) => (v <= 0.003 ? '0' : (Math.round(v * 60) / 60).toFixed(3));
  const qSegChroma = (v) => (v <= 0.01 ? '0' : (Math.round(v * 32) / 32).toFixed(3));
  const qSegSkew = (v) => (Math.abs(v) < 0.12 ? '0deg' : `${(Math.round(v * 4) / 4).toFixed(2)}deg`);

  const paint = (sx, sy, liftY = 0, skewDeg = 0, liveLens = false, liveTextLens = liveLens) => {
    const curW = Math.max(20, st.w);
    const curH = Math.max(20, st.h);
    const curY = st.y + liftY;
    const capRadius = Math.min(resolveCapRadius(curH), curH * 0.5);
    if (!liveLens) {
      liveBaseW = curW;
      liveBaseH = curH;
      if (Math.abs(curW - lastPaintW) >= 0.05) {
        thumb.style.width = `${curW.toFixed(2)}px`;
        lastPaintW = curW;
      }
      if (Math.abs(curH - lastPaintH) >= 0.05) {
        thumb.style.height = `${curH.toFixed(2)}px`;
        lastPaintH = curH;
      }
      if (lastBorderRadius !== '') {
        thumb.style.borderRadius = '';
        lastBorderRadius = '';
      }
      if (Math.abs(skewDeg) < 0.01 && Math.abs(liftY) < 0.01 && Math.abs(sx - 1) < 0.0005 && Math.abs(sy - 1) < 0.0005) {
        setThumbTf(`translate3d(${st.x.toFixed(2)}px, ${st.y.toFixed(2)}px, 0) scale(1, 1)`);
      } else {
        setThumbTf(`translate3d(${st.x.toFixed(2)}px, ${curY.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) skewX(${skewDeg.toFixed(2)}deg)`);
      }
    } else {
      if (liveBaseW <= 0) liveBaseW = curW;
      if (liveBaseH <= 0) liveBaseH = curH;
      if (lastPaintW < 0) {
        thumb.style.width = `${liveBaseW.toFixed(2)}px`;
        lastPaintW = liveBaseW;
      }
      if (lastPaintH < 0) {
        thumb.style.height = `${liveBaseH.toFixed(2)}px`;
        lastPaintH = liveBaseH;
      }
      const ratioX = curW / liveBaseW;
      const ratioY = curH / liveBaseH;
      const effSx = sx * ratioX;
      const effSy = sy * ratioY;
      const tx = st.x + (curW - liveBaseW) * 0.5;
      const ty = curY + (curH - liveBaseH) * 0.5;
      if (Math.abs(ratioX - 1) > 0.025 || Math.abs(ratioY - 1) > 0.025) {
        const br = `${(capRadius / Math.max(0.2, ratioX)).toFixed(1)}px / ${(capRadius / Math.max(0.2, ratioY)).toFixed(1)}px`;
        if (lastBorderRadius !== br) {
          thumb.style.borderRadius = br;
          lastBorderRadius = br;
        }
      } else if (lastBorderRadius !== '') {
        thumb.style.borderRadius = '';
        lastBorderRadius = '';
      }
      setThumbTf(`translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${effSx.toFixed(4)}, ${effSy.toFixed(4)}) skewX(${skewDeg.toFixed(2)}deg)`);
    }
    if (typeof window.__lgSyncDropletLens === 'function') {
      const lensOn = Boolean(liveTextLens && !isBypassed());
      window.__lgSyncDropletLens(track, {
        active: lensOn,
        items: lensOn ? items() : null,
        x: st.x,
        y: curY,
        w: curW,
        h: curH,
        filterW: curW,
        filterH: curH,
        sx,
        sy,
        skewDeg,
        radiusPx: capRadius,
      });
    }
  };
  const snap = () => {
    st.x = st.tx; st.y = st.ty; st.w = st.tw; st.h = st.th;
    st.vx = 0; st.vy = 0; st.vw = 0; st.vh = 0;
    st.pressP = 0; st.vPress = 0;
    st.gelX = 0; st.vGelX = 0; st.gelY = 0; st.vGelY = 0;
    st.skew = 0; st.vSkew = 0; st.overRatio = 0;
    hasPendingTug = false;
    lastPaintW = -1; lastPaintH = -1;
    if (lastLiveClass) {
      lastLiveClass = false;
      track.classList?.remove?.('is-droplet-live');
    } else {
      track.classList?.remove?.('is-droplet-live');
    }
    setTrackVar('--seg-press-p', '0');
    setTrackVar('--seg-gel', '0');
    setTrackVar('--seg-skew', '0deg');
    setTrackVar('--seg-chroma', '0');
    paint(1, 1, 0, 0, false, false);
  };

  const step = (now) => {
    if (typeof pendingFollowFn === 'function') {
      const fn = pendingFollowFn;
      pendingFollowFn = null;
      fn();
    }
    if (track.offsetParent === null) { st.raf = 0; return; }
    if (isBypassed()) { lastThumbTf = ''; snap(); st.raf = 0; return; }
    if (hasPendingTug) {
      hasPendingTug = false;
      if (st.dragging && typeof window.applySubTabDragTug === 'function') {
        window.applySubTabDragTug(track, pendingTugDelta, true, false);
      }
    }
    const dt = Math.min(0.032, Math.max(0.001, (now - st.lastT) / 1000 || 0.016));
    st.lastT = now;
    const sub = dt * 0.25;
    // v3.5.0-beta.54: 点选飞行升级为近似临界阻尼弹簧 (k=465, c=37.5, zeta=0.87)，~24 帧干脆落位零尾端回弹拖泥带水
    const k = st.dragging ? 780 : 465;
    const c = st.dragging ? 42 : 37.5;
    const glideSpan = Math.max(28, (st.tw || st.w || 80) * 0.52);
    const glideP = Math.min(0.92, Math.hypot(st.x - st.tx, st.y - st.ty) / glideSpan);
    const tPress = (st.pressed || st.dragging) ? 1 : (glideP > 0.06 ? glideP : 0);
    const noMag = isNoMag();
    // shayann07/liquidglass 非对称成形/消融临界阻尼弹簧 (~110ms form / ~330ms subside, 零 scale-bounce) + 滞后 gelSpring
    for (let i = 0; i < 4; i += 1) {
      st.vx += (-k * (st.x - st.tx) - c * st.vx) * sub; st.x += st.vx * sub;
      st.vy += (-k * (st.y - st.ty) - c * st.vy) * sub; st.y += st.vy * sub;
      st.vw += (-k * (st.w - st.tw) - c * st.vw) * sub; st.w += st.vw * sub;
      st.vh += (-k * (st.h - st.th) - c * st.vh) * sub; st.h += st.vh * sub;
      const kPress = tPress > st.pressP ? 1850 : 210;
      const cPress = tPress > st.pressP ? 86.0 : 29.0;
      st.vPress += (-kPress * (st.pressP - tPress) - cPress * st.vPress) * sub;
      st.pressP += st.vPress * sub;
      const tGelX = noMag ? 0 : Math.min(0.145, Math.abs(st.vx) * 0.000125);
      const tGelY = noMag ? 0 : Math.min(0.095, Math.abs(st.vy) * 0.000095);
      st.vGelX += (-240 * (st.gelX - tGelX) - 31.0 * st.vGelX) * sub;
      st.gelX += st.vGelX * sub;
      st.vGelY += (-240 * (st.gelY - tGelY) - 31.0 * st.vGelY) * sub;
      st.gelY += st.vGelY * sub;
      const tSkew = noMag ? 0 : Math.max(-9.5, Math.min(9.5, -st.vx * 0.0062 - st.overRatio * 4.2));
      st.vSkew += (-340 * (st.skew - tSkew) - 21 * st.vSkew) * sub; st.skew += st.vSkew * sub;
    }
    const spX = Math.abs(st.vx);
    const spY = Math.abs(st.vy);
    const pClamped = Math.max(0, Math.min(1.02, st.pressP));
    const gelXClamped = Math.max(0, Math.min(0.16, st.gelX));
    const gelYClamped = Math.max(0, Math.min(0.11, st.gelY));
    const absOver = Math.min(1, Math.abs(st.overRatio));
    const pressSx = 1 + 0.088 * pClamped + absOver * 0.075;
    const pressSy = 1 + 0.165 * pClamped - absOver * 0.062;
    const velSx = noMag ? 1 : (1 + gelXClamped - gelYClamped * 0.52);
    const velSy = noMag ? 1 : (1 - gelXClamped * 0.56 + gelYClamped);
    const sx = Math.max(0.82, Math.min(1.44, velSx * pressSx));
    const sy = Math.max(0.80, Math.min(1.38, velSy * pressSy));
    const liftY = -1.55 * pClamped;
    const skewDeg = Math.max(-12, Math.min(12, st.skew));
    const segGel = Math.min(0.25, gelXClamped + gelYClamped);
    const segChroma = Math.min(1.45, pClamped * 0.86 + Math.min(0.68, Math.max(spX / 320, gelXClamped * 4.6)));
    const distRem = Math.hypot(st.x - st.tx, st.y - st.ty) + Math.abs(st.w - st.tw) * 0.5;
    const isLive = Boolean(distRem > 0.65 || pClamped > 0.08 || segChroma > 0.08 || segGel > 0.008 || st.pressed || st.dragging);
    // 点选飞行进入目标 2.2px 着陆区内（曲边已完全越过相邻标签文字）即提前卸载软件 SVG feDisplacementMap 透镜，保留 CSS 玻璃高光消融
    const liveTextLens = Boolean(st.pressed || st.dragging || distRem > 2.2);
    if (lastLiveClass !== isLive) {
      lastLiveClass = isLive;
      track.classList?.toggle?.('is-droplet-live', isLive);
    }
    setTrackVar('--seg-press-p', qSegPress(pClamped));
    setTrackVar('--seg-gel', qSegGel(segGel));
    setTrackVar('--seg-skew', qSegSkew(skewDeg));
    setTrackVar('--seg-chroma', qSegChroma(segChroma));
    if (spX > 4) setTrackVar('--seg-dir', st.vx >= 0 ? '1' : '-1');
    paint(sx, sy, liftY, skewDeg, isLive, liveTextLens);

    const targetSkewNow = noMag ? 0 : Math.max(-9.5, Math.min(9.5, -st.vx * 0.0062 - st.overRatio * 4.2));
    const settled = Math.abs(st.x - st.tx) < 0.15 && Math.abs(st.y - st.ty) < 0.15
      && Math.abs(st.w - st.tw) < 0.15 && Math.abs(st.h - st.th) < 0.15
      && spX < 0.8 && spY < 0.8
      && Math.abs(st.pressP - tPress) < 0.004 && Math.abs(st.vPress) < 0.025
      && Math.abs(st.gelX) < 0.0025 && Math.abs(st.vGelX) < 0.018
      && Math.abs(st.gelY) < 0.0025 && Math.abs(st.vGelY) < 0.018
      && Math.abs(st.skew - targetSkewNow) < 0.06 && Math.abs(st.vSkew) < 0.16;
    if (settled) {
      if (tPress === 0 && Math.abs(targetSkewNow) < 0.01) {
        snap();
      } else {
        st.x = st.tx; st.y = st.ty; st.w = st.tw; st.h = st.th;
        st.vx = 0; st.vy = 0; st.vw = 0; st.vh = 0;
        st.pressP = tPress; st.vPress = 0;
        st.gelX = 0; st.vGelX = 0; st.gelY = 0; st.vGelY = 0;
        st.skew = targetSkewNow; st.vSkew = 0;
        const stillLive = Boolean(tPress > 0.08 || st.pressed || st.dragging);
        const stillTextLens = Boolean(st.pressed || st.dragging);
        lastLiveClass = stillLive;
        track.classList?.toggle?.('is-droplet-live', stillLive);
        setTrackVar('--seg-press-p', qSegPress(tPress));
        setTrackVar('--seg-gel', '0');
        setTrackVar('--seg-skew', qSegSkew(targetSkewNow));
        setTrackVar('--seg-chroma', qSegChroma(tPress * 0.86));
        paint(sx, sy, liftY, targetSkewNow, stillLive, stillTextLens);
      }
      st.raf = 0;
    } else {
      st.raf = requestAnimationFrame(step);
    }
  };
  const wake = () => {
    if (isBypassed()) return;
    if (!st.raf) { st.lastT = performance.now(); st.raf = requestAnimationFrame(step); }
  };

  const sync = ({ immediate = false } = {}) => {
    const active = items(true).find((el) => el.classList.contains(activeClass));
    if (!active || track.offsetParent === null || active.offsetWidth === 0) return;
    st.tx = active.offsetLeft; st.ty = active.offsetTop; st.tw = active.offsetWidth; st.th = active.offsetHeight;
    if (track.classList?.contains('lg-bottom-dock') && (Number(track.scrollWidth) || 0) > (Number(track.clientWidth) || 0) + 6) {
      const targetLeft = Math.max(0, Math.round(st.tx + st.tw * 0.5 - (Number(track.clientWidth) || 0) * 0.5));
      if (Math.abs((Number(track.scrollLeft) || 0) - targetLeft) > 4) {
        if (!immediate && !isBypassed() && typeof track.scrollTo === 'function') {
          track.scrollTo({ left: targetLeft, behavior: 'smooth' });
        } else {
          track.scrollLeft = targetLeft;
        }
      }
      window.__lgHorizontalScrollMask?.syncElement?.(track);
    }
    if (immediate || !st.ready || isBypassed()) {
      st.ready = true;
      track.classList.add('has-lg-thumb');
      snap();
      return;
    }
    if (!st.dragging && Math.hypot(st.tx - st.x, st.ty - st.y) > 8) {
      st.vPress = Math.max(st.vPress, 3.5);
    }
    wake();
  };

  if (typeof ResizeObserver === 'function') {
    let lastObsW = -1;
    let lastObsH = -1;
    new ResizeObserver(() => {
      const cw = Number(track.offsetWidth) || 0;
      const ch = Number(track.offsetHeight) || 0;
      if (cw === lastObsW && ch === lastObsH) return;
      lastObsW = cw;
      lastObsH = ch;
      if (st.dragging || st.pressed) return;
      // 飞行途中因下方内容增减触发滚动条显隐微调宽度时，仅更新目标终点，严禁 immediate:true 掐断弹簧动画
      sync({ immediate: !st.raf });
    }).observe(track);
  }

  let suppressClick = false;
  track.addEventListener('click', (ev) => {
    if (suppressClick) { suppressClick = false; ev.stopImmediatePropagation(); ev.preventDefault(); }
  }, true);

  track.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || !st.ready || isThumbHiddenByCss()) return;
    const list = items(true).filter((el) => !el.disabled);
    if (!list.length) return;
    const clickedItem = ev.target?.closest?.(itemSelector);
    if (clickedItem && clickedItem.disabled) return;
    const startX = ev.clientX;
    const startY = ev.clientY;
    let lastX = ev.clientX;
    let lastY = ev.clientY;
    let lastTs = performance.now();
    let gestureVx = 0;
    let moved = false;
    let nearest = null;

    // 起拖瞬间一次性快照轨道与各标签几何尺寸，240Hz pointermove 全程零 DOM Layout 读取（彻底杜绝强制同步重排掉帧）
    const snapRect = track.getBoundingClientRect();
    const snapScaleX = track.offsetWidth > 0 ? (snapRect.width / track.offsetWidth) : 1;
    const snapScaleY = track.offsetHeight > 0 ? (snapRect.height / track.offsetHeight) : 1;
    const snapScrollLeft = Number(track.scrollLeft) || 0;
    const itemBoxes = list.map((it) => ({
      el: it,
      left: it.offsetLeft,
      top: it.offsetTop,
      width: it.offsetWidth,
      height: it.offsetHeight,
    }));
    const startActiveBox = itemBoxes.find((b) => b.el.classList.contains(activeClass)) || itemBoxes[0];
    const startActiveCenter = startActiveBox ? (startActiveBox.left + startActiveBox.width * 0.5) : 0;

    if (typeof window !== 'undefined') window.__lgSegDragging = true;
    lastThumbTf = '';
    if (!isBypassed()) {
      st.pressed = true;
      st.overRatio = 0;
      track.classList.add('is-pressing');
      wake();
    }

    const follow = (clientX, clientY) => {
      const relX = (clientX - snapRect.left) / (snapScaleX || 1) + snapScrollLeft;
      const relY = (clientY - snapRect.top) / (snapScaleY || 1);
      let rowTop = itemBoxes[0].top;
      let bestDy = Infinity;
      for (const b of itemBoxes) {
        const dy = Math.abs(relY - (b.top + b.height / 2));
        if (dy < bestDy) { bestDy = dy; rowTop = b.top; }
      }
      const row = itemBoxes.filter((b) => Math.abs(b.top - rowTop) <= 10);
      let bestDx = Infinity;
      let minL = Infinity;
      let maxR = -Infinity;
      let nearestBox = row[0] || itemBoxes[0];
      for (const b of row) {
        const dx = Math.abs(relX - (b.left + b.width / 2));
        if (dx < bestDx) { bestDx = dx; nearestBox = b; nearest = b.el; }
        minL = Math.min(minL, b.left);
        maxR = Math.max(maxR, b.left + b.width);
      }
      const w = nearestBox.width;
      const rawLeft = relX - w / 2;
      const maxLeft = Math.max(minL, maxR - w);
      let left = rawLeft;
      if (rawLeft < minL) {
        const excess = minL - rawLeft;
        const over = -MAX_OVER_PX * (1 - Math.exp(-excess / OVER_TAU_PX));
        left = minL + over;
        st.overRatio = over / MAX_OVER_PX;
      } else if (rawLeft > maxLeft) {
        const excess = rawLeft - maxLeft;
        const over = MAX_OVER_PX * (1 - Math.exp(-excess / OVER_TAU_PX));
        left = maxLeft + over;
        st.overRatio = over / MAX_OVER_PX;
      } else {
        st.overRatio = 0;
      }
      st.tx = left;
      st.ty = nearestBox.top;
      st.tw = w;
      st.th = nearestBox.height;
      // 合并高频 240Hz~1000Hz pointermove 面板橡皮筋拖拽位移至 rAF 帧内单次提交
      if (st.dragging && !isBypassed()) {
        pendingTugDelta = (left + w * 0.5) - startActiveCenter;
        hasPendingTug = true;
      }
      if (isBypassed()) snap(); else wake();
    };
    const onMove = (mv) => {
      const nowTs = performance.now();
      const dt = Math.max(0.004, (nowTs - lastTs) / 1000);
      gestureVx = gestureVx * 0.45 + ((mv.clientX - lastX) / dt) * 0.55;
      lastX = mv.clientX;
      lastY = mv.clientY;
      lastTs = nowTs;
      if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) > 4) {
        moved = true;
        st.dragging = true;
        track.classList.add('is-dragging');
        try { track.setPointerCapture(ev.pointerId); } catch {}
      }
      if (moved) {
        if (isBypassed()) {
          pendingFollowFn = null;
          follow(mv.clientX, mv.clientY);
        } else {
          const fx = mv.clientX;
          const fy = mv.clientY;
          pendingFollowFn = () => follow(fx, fy);
          wake();
        }
      }
    };
    const onUp = (upEv) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (typeof window !== 'undefined') window.__lgSegDragging = false;
      if (typeof pendingFollowFn === 'function') {
        const fn = pendingFollowFn;
        pendingFollowFn = null;
        fn();
      }
      st.pressed = false;
      st.overRatio = 0;
      track.classList.remove('is-pressing');
      if (!moved) {
        if (!isBypassed()) wake();
        return;
      }
      st.dragging = false;
      hasPendingTug = false;
      track.classList.remove('is-dragging');
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      // Emil apple-design / gestures: 轻拂动量前向投射（88ms 惯性视野）并将释放速度无缝移交着陆弹簧
      const freshVx = (!upEv || upEv.type !== 'pointercancel') && (performance.now() - lastTs) < 90 ? gestureVx : 0;
      if (Math.abs(freshVx) > 140) {
        follow(lastX + freshVx * 0.088, lastY);
        if (!isBypassed() && !isNoMag()) {
          st.vx += Math.max(-1400, Math.min(1400, freshVx * 0.36));
        }
      }
      hasPendingTug = false;
      const willSwitch = Boolean(nearest && !nearest.classList.contains(activeClass));
      if (typeof window.applySubTabDragTug === 'function') {
        window.applySubTabDragTug(track, 0, false, willSwitch);
      }
      if (willSwitch) onPick(nearest);
      sync();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  track.addEventListener('keydown', (ev) => {
    const key = ev.key;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
    const list = items(true).filter((el) => !el.disabled && el.offsetParent !== null);
    if (list.length < 2) return;
    const focusedIdx = list.indexOf(document.activeElement);
    const activeIdx = list.findIndex((el) => el.classList.contains(activeClass));
    const curIdx = focusedIdx >= 0 ? focusedIdx : (activeIdx >= 0 ? activeIdx : 0);
    let nextIdx = curIdx;
    if (key === 'ArrowRight') nextIdx = (curIdx + 1) % list.length;
    else if (key === 'ArrowLeft') nextIdx = (curIdx - 1 + list.length) % list.length;
    else if (key === 'Home') nextIdx = 0;
    else if (key === 'End') nextIdx = list.length - 1;
    const next = list[nextIdx];
    if (!next) return;
    ev.preventDefault();
    next.focus();
    onPick(next);
    sync();
  });

  track.__lgSeg = { sync, _state: st };
  return track.__lgSeg;
}

(function initV2MainTabs() {
  const tabs = document.getElementById('v2MainTabs');
  if (!tabs) return;
  tabs.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-v2-main-tab]');
    if (btn) setV2MainTab(btn.dataset.v2MainTab);
  });
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: '[data-v2-main-tab]',
    activeClass: 'is-active',
    onPick: (btn) => setV2MainTab(btn.dataset.v2MainTab),
  });
  setV2MainTab(currentV2MainTab || 'wake', { animate: false });
  // 页面从隐藏切到可见时由 ResizeObserver 校准；这里补一次首帧定位
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

(function mountPersonaLiquidTabs() {
  const tabs = document.getElementById('personaMainTabs');
  if (!tabs || tabs.__lgSeg) return;
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: '[data-persona-tab]',
    activeClass: 'is-active',
    onPick: (btn) => {
      if (typeof setPersonaMainTab === 'function') setPersonaMainTab(btn.dataset.personaTab);
    },
  });
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

(function mountAfterYouLiquidTabs() {
  const tabs = document.getElementById('afterYouMainTabs');
  if (!tabs || tabs.__lgSeg) return;
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: '[data-after-you-tab]',
    activeClass: 'is-active',
    onPick: (btn) => {
      if (typeof setAfterYouTab === 'function') setAfterYouTab(btn.dataset.afterYouTab);
    },
  });
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

(function mountSlangLiquidTabs() {
  const tabs = document.getElementById('slangMainTabs');
  if (!tabs || tabs.__lgSeg) return;
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: '[data-slang-tab]',
    activeClass: 'is-active',
    onPick: (btn) => {
      if (typeof setSlangTab === 'function') setSlangTab(btn.dataset.slangTab);
    },
  });
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

var pageSubTabState = pageSubTabState || {};
var PAGE_SUBTAB_GROUPS = {
  sessions: {
    navId: 'sessionsJumpNav',
    defaultTab: 'section-sessions',
    tabs: {
      'section-sessions': ['section-whitelist-hub', 'section-sessions'],
      'section-sessions-v2-tools': ['section-sessions-v2-tools'],
    },
  },
  bilibili: {
    navId: 'biliJumpNav',
    defaultTab: 'section-bili-config',
    tabs: {
      'section-bili-config': ['section-bili-auth', 'section-bili-config'],
      'section-bili-roam': ['section-bili-roam'],
      'section-bili-test-dm': ['section-bili-test-dm', 'section-bili-test-video'],
    },
  },
  douyin: {
    navId: 'douyinJumpNav',
    defaultTab: 'section-douyin-now',
    tabs: {
      'section-douyin-now': ['section-douyin-browser', 'section-douyin-now', 'section-douyin-config'],
      'section-douyin-social': ['section-douyin-social'],
      'section-douyin-report': ['section-douyin-report'],
    },
  },
  ncm: {
    navId: 'ncmJumpNav',
    defaultTab: 'section-ncm-stage',
    tabs: {
      'section-ncm-stage': ['section-ncm-stage', 'section-ncm-account', 'section-ncm-room'],
      'section-ncm-config': ['section-ncm-config'],
      'section-ncm-cards': ['section-ncm-cards'],
    },
  },
  memory: {
    navId: 'memoryJumpNav',
    defaultTab: 'section-sqlite-memory',
    tabs: {
      'section-sqlite-memory': ['section-sqlite-memory'],
      'section-shared-memory': ['section-shared-memory'],
      'section-semantic-aux': ['section-semantic-aux'],
    },
  },
  operations: {
    navId: 'opsJumpNav',
    defaultTab: 'section-doctor',
    tabs: {
      'section-doctor': ['section-doctor'],
      'section-test-send': ['section-test-send'],
      'section-maintenance': ['section-maintenance'],
    },
  },
  access: {
    navId: 'accessJumpNav',
    defaultTab: 'section-remote-task',
    tabs: {
      'section-remote-task': ['section-remote-task'],
      'section-join-requests': ['section-join-requests'],
      'section-bot-permissions': ['section-bot-permissions'],
      'section-security': ['section-security'],
      'section-token': ['section-token'],
      'section-generic-channel': ['section-generic-channel'],
    },
  },
};

function applyPageSubTab(page, targetId, { animate = false } = {}) {
  if (page === 'onboarding') {
    if (targetId && typeof window.setOnboardingSubTab === 'function') {
      window.setOnboardingSubTab(targetId);
    } else if (typeof window.syncOnboardingSectionVisibility === 'function') {
      window.syncOnboardingSectionVisibility();
    }
    return;
  }
  const spec = PAGE_SUBTAB_GROUPS[page];
  if (!spec) return;
  const allIds = Array.from(new Set(Object.values(spec.tabs).flat()));
  const onPage = typeof window.isBlueprintSubViewActive === 'function'
    ? window.isBlueprintSubViewActive(page)
    : (typeof currentConsolePage === 'string' && currentConsolePage === page);
  const nav = document.getElementById(spec.navId);
  if (!onPage) {
    if (nav) nav.hidden = true;
    for (const id of allIds) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
    if (page === 'sessions') {
      const saveBar = document.getElementById('wlSaveBar');
      if (saveBar) saveBar.hidden = true;
    }
    return;
  }
  const prevTab = pageSubTabState[page] || spec.defaultTab;
  const activeTab = (targetId && Object.hasOwn(spec.tabs, targetId))
    ? targetId
    : (pageSubTabState[page] && Object.hasOwn(spec.tabs, pageSubTabState[page]) ? pageSubTabState[page] : spec.defaultTab);
  const tabKeys = Object.keys(spec.tabs);
  const motion = typeof window.resolveTabDirection === 'function'
    ? window.resolveTabDirection(tabKeys, prevTab, activeTab)
    : { dir: 1, span: 1, changed: prevTab !== activeTab };
  pageSubTabState[page] = activeTab;
  const visibleSet = new Set(spec.tabs[activeTab] || []);
  if (nav) {
    nav.hidden = false;
    nav.querySelectorAll('[data-jump-target]').forEach((b) => {
      const on = b.dataset.jumpTarget === activeTab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    nav.__lgSeg?.sync?.();
  }
  const matchesSubScope = (el) => {
    const dp = el?.dataset?.page;
    if (!dp) return true;
    return dp === page || dp === 'social-v2' || dp === 'channels' || dp === 'ops';
  };
  const prevShownEls = allIds
    .map((id) => document.getElementById(id))
    .filter((el) => el && !el.hidden && matchesSubScope(el));
  const shownEls = [];
  const applyDom = () => {
    for (const id of allIds) {
      const el = document.getElementById(id);
      if (!el || !matchesSubScope(el)) continue;
      const show = visibleSet.has(id);
      el.hidden = !show;
      if (show) shownEls.push(el);
    }
    if (page === 'sessions') {
      const saveBar = document.getElementById('wlSaveBar');
      if (saveBar) saveBar.hidden = activeTab !== 'section-sessions';
      if (activeTab === 'section-sessions-v2-tools') {
        const det = document.querySelector('#section-sessions-v2-tools details');
        if (det) det.open = true;
      }
    }
  };
  if (animate && motion.changed && typeof window.transitionSubTabPanels === 'function') {
    window.transitionSubTabPanels({
      prevEls: prevShownEls,
      nextEls: () => shownEls,
      dir: motion.dir,
      span: motion.span,
      animate: true,
      applyVisibility: applyDom,
    });
  } else {
    applyDom();
  }
  if (typeof window.syncLiquidBottomDock === 'function') {
    window.syncLiquidBottomDock(typeof currentConsolePage === 'string' ? currentConsolePage : page);
  }
  if (page === 'memory') {
    if (activeTab === 'section-semantic-aux' && typeof loadSemanticAuxPanel === 'function') {
      void loadSemanticAuxPanel();
    } else if (activeTab === 'section-sqlite-memory') {
      requestAnimationFrame(() => {
        document.getElementById('memMainTabs')?.__lgSeg?.sync?.({ immediate: true });
        if (typeof memUiState !== 'undefined' && memUiState.topTab === 'starmap' && typeof loadMemStarmapTab === 'function') {
          const cv = document.getElementById('memStarmapCanvas');
          if (cv && typeof memStarmapState !== 'undefined' && !memStarmapState.nodes.length && !memStarmapState.reqSeq) {
            void loadMemStarmapTab();
          } else if (typeof window.ensureMemStarmapAnimLoop === 'function') {
            drawMemStarmapFrame();
            window.ensureMemStarmapAnimLoop();
          } else if (typeof drawMemStarmapFrame === 'function') {
            drawMemStarmapFrame();
          }
        }
      });
    }
  }
}

window.syncActivePageSubTabs = function (page) {
  if (typeof window.syncOnboardingSectionVisibility === 'function') {
    window.syncOnboardingSectionVisibility();
  }
  if (page && page !== 'onboarding') {
    applyPageSubTab(page, pageSubTabState[page] || '', { animate: false });
  }
};

window.revealSectionInSubTabs = function (page, sectionOrTargetId) {
  if (!page || !sectionOrTargetId) {
    window.syncActivePageSubTabs?.(page);
    return;
  }
  if (page === 'onboarding') {
    const validOb = new Set([
      'section-onboarding-status',
      'section-onboarding-step2',
      'section-onboarding-launcher',
      'section-onboarding-wechat-dual',
      'section-perception-wechat-moect',
      'section-onboarding-checklist',
      'section-after-you-watchdog',
    ]);
    const obTab = validOb.has(sectionOrTargetId) ? sectionOrTargetId : 'section-onboarding-status';
    if (typeof window.setOnboardingSubTab === 'function') window.setOnboardingSubTab(obTab, { animate: false });
    return;
  }
  if (page === 'social-v2') {
    if (sectionOrTargetId === 'section-slang') {
      setV2MainTab('slang', { animate: false });
    } else if (sectionOrTargetId === 'section-whitelist-hub' || sectionOrTargetId === 'section-sessions' || sectionOrTargetId === 'section-sessions-v2-tools') {
      setV2MainTab('sessions', { animate: false, subTarget: sectionOrTargetId });
    } else if (sectionOrTargetId === 'section-v2-factcheck' || sectionOrTargetId === 'section-v2-trpg' || sectionOrTargetId === 'section-v2-qzone') {
      setV2MainTab('addons', { animate: false });
    }
    return;
  }
  const spec = PAGE_SUBTAB_GROUPS[page];
  if (!spec) return;
  let matchedTab = Object.hasOwn(spec.tabs, sectionOrTargetId) ? sectionOrTargetId : '';
  if (!matchedTab) {
    for (const [tabKey, ids] of Object.entries(spec.tabs)) {
      if (ids.includes(sectionOrTargetId)) {
        matchedTab = tabKey;
        break;
      }
    }
  }
  applyPageSubTab(page, matchedTab || spec.defaultTab, { animate: false });
};
window.applyPageSubTab = applyPageSubTab;
window.setV2MainTab = setV2MainTab;

(function mountPageJumpNavs() {
  document.querySelectorAll('.page-jump-nav').forEach((nav) => {
    if (!nav || nav.__lgSeg) return;
    const page = nav.dataset.subtabScope || nav.dataset.page || '';
    const activateJump = (btn, { animate = true } = {}) => {
      const targetId = btn?.dataset?.jumpTarget || '';
      if (!targetId) return;
      if (page === 'onboarding') {
        if (typeof window.setOnboardingSubTab === 'function') window.setOnboardingSubTab(targetId);
        return;
      }
      applyPageSubTab(page, targetId, { animate });
    };
    nav.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('[data-jump-target]');
      if (btn) activateJump(btn, { animate: true });
    });
    const seg = mountLiquidSegmented(nav, {
      itemSelector: '[data-jump-target]',
      activeClass: 'is-active',
      onPick: (btn) => activateJump(btn, { animate: true }),
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  });
})();

(function mountMemoryLiquidTabs() {
  const tabs = document.getElementById('memMainTabs');
  if (!tabs || tabs.__lgSeg) return;
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: ':scope > [data-mv3-tab], :scope > [data-mem-top], :scope > [data-mem-more]',
    activeClass: 'is-active',
    onPick: (btn) => {
      if (btn?.dataset?.mv3Tab) {
        if (typeof window.setMv3MainTab === 'function') window.setMv3MainTab(btn.dataset.mv3Tab, { animate: true });
        return;
      }
      if (btn?.dataset?.memMore) {
        if (typeof window.toggleMemMoreMenu === 'function') window.toggleMemMoreMenu(true);
        return;
      }
      if (typeof setMemTopTab === 'function') setMemTopTab(btn.dataset.memTop);
    },
  });
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

window.mountLiquidSegmented = mountLiquidSegmented;

(function mountOnboardingModeTabs() {
  const tabs = document.getElementById('obModeTabs');
  if (!tabs || tabs.__lgSeg) return;
  const seg = mountLiquidSegmented(tabs, {
    itemSelector: '[data-ob-mode]',
    activeClass: 'is-active',
    onPick: (btn) => {
      if (typeof syncObModeVisibility === 'function') {
        syncObModeVisibility(btn.dataset.obMode, { animate: true });
      }
    },
  });
  if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
})();

(function mountDeferredSecondaryLiquidTabs() {
  const liveGroup = document.getElementById('liveViewModeGroup');
  if (liveGroup && !liveGroup.__lgSeg) {
    const seg = mountLiquidSegmented(liveGroup, {
      itemSelector: '[data-live-mode]',
      activeClass: 'is-active',
      onPick: (btn) => {
        if (typeof window.setLiveViewMode === 'function') window.setLiveViewMode(btn.dataset.liveMode);
      },
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  }
  const opTabs = document.getElementById('v2OpTabs');
  if (opTabs && !opTabs.__lgSeg) {
    const seg = mountLiquidSegmented(opTabs, {
      itemSelector: '[data-op-tab]',
      activeClass: 'is-active',
      onPick: (btn) => { if (typeof setOwnerProactiveSubTab === 'function') setOwnerProactiveSubTab(btn.dataset.opTab); },
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  }
  if (typeof window.ensureSessLiquidTabs === 'function') {
    window.ensureSessLiquidTabs();
  }
  document.querySelectorAll('#usageChartControls .lg-tag-seg').forEach((segBar) => {
    if (!segBar || segBar.__lgSeg) return;
    const seg = mountLiquidSegmented(segBar, {
      itemSelector: '.tag',
      activeClass: 'active',
      onPick: (btn) => {
        if (btn && !btn.classList.contains('active')) btn.click();
      },
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  });
  const petSizeBar = document.getElementById('petFloatSizeGroup');
  if (petSizeBar && !petSizeBar.__lgSeg) {
    const seg = mountLiquidSegmented(petSizeBar, {
      itemSelector: '[data-pet-size]',
      activeClass: 'is-active',
      onPick: (btn) => {
        if (btn && !btn.classList.contains('is-active')) btn.click();
      },
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  }
  const wpKindBar = document.getElementById('wpKindTabs');
  if (wpKindBar && !wpKindBar.__lgSeg) {
    const seg = mountLiquidSegmented(wpKindBar, {
      itemSelector: '[data-wp-kind]',
      activeClass: 'is-active',
      onPick: (btn) => {
        if (btn && !btn.classList.contains('is-active')) btn.click();
      },
    });
    if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
  }
})();

  const __pub = { mountLiquidSegmented, applyPageSubTab };

  if (AYL) {
    AYL.exportGlobal(__pub, 'shell/subtabs');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/subtabs', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
