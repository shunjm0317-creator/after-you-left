(function initView_updater_shared(globalScope) {
  const __run = function (AYL) {
function hookLgSliderReactiveProps(input) {
  if (!input || input._lgValueHooked) return;
  input._lgValueHooked = true;
  try {
    const proto = Object.getPrototypeOf(input);
    const valDesc = (proto && Object.getOwnPropertyDescriptor(proto, 'value'))
      || (typeof HTMLInputElement !== 'undefined' && Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'));
    if (valDesc && typeof valDesc.get === 'function' && typeof valDesc.set === 'function') {
      Object.defineProperty(input, 'value', {
        configurable: true,
        enumerable: true,
        get() { return valDesc.get.call(this); },
        set(v) {
          valDesc.set.call(this, v);
          setLgSliderPct(this);
        },
      });
    }
    const disDesc = (proto && Object.getOwnPropertyDescriptor(proto, 'disabled'))
      || (typeof HTMLInputElement !== 'undefined' && Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled'));
    if (disDesc && typeof disDesc.get === 'function' && typeof disDesc.set === 'function') {
      Object.defineProperty(input, 'disabled', {
        configurable: true,
        enumerable: true,
        get() { return disDesc.get.call(this); },
        set(v) {
          disDesc.set.call(this, v);
          const wrap = this.closest?.('.lg-lens-slider');
          if (wrap) wrap.classList.toggle('is-disabled', Boolean(v));
        },
      });
    }
  } catch {}
}

var lgSliderResizeObs = null;
function syncLgSliderWidth(wrap, { useRect = false } = {}) {
  if (!wrap || !wrap.style?.setProperty) return;
  let w = 0;
  if (!useRect) {
    w = Number(wrap.clientWidth) || Number(wrap.offsetWidth) || 0;
  }
  if (w <= 4 && typeof wrap.getBoundingClientRect === 'function') {
    const r = wrap.getBoundingClientRect();
    if (r && Number.isFinite(r.width) && r.width > 4) w = r.width;
  }
  if (w <= 4) w = Number(wrap.clientWidth) || Number(wrap.offsetWidth) || 0;
  if (w > 4) wrap.style.setProperty('--slider-w', w.toFixed(2) + 'px');
  else if (!wrap.style.getPropertyValue?.('--slider-w')) wrap.style.setProperty('--slider-w', '200px');
}

function observeLgSliderWidth(wrap) {
  if (!wrap || wrap._lgWidthObserved) return;
  wrap._lgWidthObserved = true;
  if (typeof ResizeObserver === 'function') {
    if (!lgSliderResizeObs) {
      lgSliderResizeObs = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cr = entry.contentRect;
          if (cr && Number.isFinite(cr.width) && cr.width > 4 && entry.target?.style?.setProperty) {
            entry.target.style.setProperty('--slider-w', cr.width.toFixed(2) + 'px');
          } else {
            syncLgSliderWidth(entry.target);
          }
        }
      });
    }
    try { lgSliderResizeObs.observe(wrap); } catch {}
  }
}

function ensureLgThumbMirror(thumb) {
  if (!thumb) return;
  const hasMirror = Array.isArray(thumb.children)
    ? thumb.children.some((c) => c?.classList?.contains?.('lg-lens-mirror'))
    : Boolean(thumb.querySelector?.('.lg-lens-mirror'));
  if (hasMirror) return;
  const mirror = document.createElement('div');
  mirror.className = 'lg-lens-mirror';
  mirror.setAttribute?.('aria-hidden', 'true');
  const mirrorFill = document.createElement('div');
  mirrorFill.className = 'lg-lens-mirror-fill';
  mirror.appendChild(mirrorFill);
  if (thumb.firstChild && typeof thumb.insertBefore === 'function') {
    thumb.insertBefore(mirror, thumb.firstChild);
  } else {
    thumb.appendChild(mirror);
  }
}

function upgradeLgGlassSliders(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const inputs = root.querySelectorAll('input[type="range"].lg-slider');
  const layoutProps = ['width', 'minWidth', 'maxWidth', 'flex', 'flexGrow', 'flexShrink', 'flexBasis'];
  const upgradedWraps = [];
  inputs.forEach((input) => {
    hookLgSliderReactiveProps(input);
    if (input.parentElement?.classList?.contains('lg-lens-slider')) {
      const existingWrap = input.parentElement;
      existingWrap.classList.toggle('is-disabled', Boolean(input.disabled));
      let thumb = (Array.isArray(existingWrap.children) && existingWrap.children.find((c) => c?.classList?.contains?.('lg-lens-thumb')))
        || existingWrap.querySelector?.('.lg-lens-thumb');
      if (!thumb) {
        const track = document.createElement('div');
        track.className = 'lg-lens-track';
        const fill = document.createElement('div');
        fill.className = 'lg-lens-fill';
        track.appendChild(fill);
        thumb = document.createElement('div');
        thumb.className = 'lg-lens-thumb';
        ensureLgThumbMirror(thumb);
        const refract = document.createElement('div');
        refract.className = 'lg-lens-refract';
        thumb.appendChild(refract);
        existingWrap.insertBefore(track, input);
        existingWrap.insertBefore(thumb, input);
      } else {
        ensureLgThumbMirror(thumb);
      }
      setLgSliderPct(input);
      upgradedWraps.push(existingWrap);
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'lg-lens-slider';
    if (input.style) {
      for (const prop of layoutProps) {
        const val = input.style[prop];
        if (val) {
          wrap.style[prop] = val;
          input.style[prop] = '';
        }
      }
    }
    wrap.classList.toggle('is-disabled', Boolean(input.disabled));
    const track = document.createElement('div');
    track.className = 'lg-lens-track';
    const fill = document.createElement('div');
    fill.className = 'lg-lens-fill';
    track.appendChild(fill);
    const thumb = document.createElement('div');
    thumb.className = 'lg-lens-thumb';
    ensureLgThumbMirror(thumb);
    const refract = document.createElement('div');
    refract.className = 'lg-lens-refract';
    thumb.appendChild(refract);
    input.parentNode.insertBefore(wrap, input);
    wrap.append(track, thumb, input);
    setLgSliderPct(input);
    upgradedWraps.push(wrap);
  });
  // 全部 DOM 节点批量挂载完成后再统一读取一次宽度并挂载观察器，彻底消除 26 次写-读交替强制重排
  for (const w of upgradedWraps) {
    syncLgSliderWidth(w);
    observeLgSliderWidth(w);
  }
}

function setLgSliderPct(el) {
  if (!el) return;
  const min = el.min !== '' && el.min != null ? Number(el.min) : 0;
  const max = el.max !== '' && el.max != null ? Number(el.max) : 100;
  const rawVal = Number(el.value);
  const val = Number.isFinite(rawVal) ? rawVal : 0;
  const pct = max > min ? Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100)) : 0;
  const pctStr = pct.toFixed(2) + '%';
  const ratioStr = (pct / 100).toFixed(4);
  el.style?.setProperty?.('--pct', pctStr);
  el.style?.setProperty?.('--pct-ratio', ratioStr);
  const wrap = el.closest?.('.lg-lens-slider') || (el.parentElement?.classList?.contains('lg-lens-slider') ? el.parentElement : null);
  if (wrap) {
    const isDis = Boolean(el.disabled);
    if (wrap._lgLastPctStr !== pctStr) {
      wrap._lgLastPctStr = pctStr;
      wrap.style.setProperty('--pct', pctStr);
      wrap.style.setProperty('--pct-ratio', ratioStr);
    }
    if (wrap._lgLastDisabled !== isDis) {
      wrap._lgLastDisabled = isDis;
      wrap.classList.toggle('is-disabled', isDis);
    }
    if (typeof window !== 'undefined' && window.__lgSliderEngine?.syncValue) {
      window.__lgSliderEngine.syncValue(wrap, el);
    }
  }
}

// ── Apple Liquid Glass 果冻折射透镜滑块 60fps Hooke 物理引擎（v3.5.0-beta.27 P2-1: 110ms/330ms 非对称临界阻尼成形消融 + 滞后 gelSpring + 归一化动量倾斜 + 指数橡皮筋越界阻尼）──
(() => {
  const states = new WeakMap();
  const activeSet = new Set();
  const pressedSet = new Set();
  let rafId = 0;
  let lastTs = 0;
  let activeDragHost = null;
  let lastKeyNavTs = 0;
  // c = 2*sqrt(k) 严格临界阻尼：按下 ~110ms 快速隆起零缩放超调，松手 ~330ms 从容消融
  const K_SCALE = 560;
  const D_SCALE = 47.3;
  const K_PRESS_FORM = 1850;
  const D_PRESS_FORM = 86.0;
  const K_PRESS_SUB = 210;
  const D_PRESS_SUB = 29.0;
  const K_GEL = 240;
  const D_GEL = 31.0;
  const K_SKEW = 255;
  const D_SKEW = 14.8;
  const K_OVER = 360;
  const D_OVER = 23.5;
  const MAX_OVER_PX = 8.0;
  const OVER_TAU_PX = 32.0;

  function isBypassed() {
    const root = document.documentElement;
    if (!root) return false;
    if (root.classList?.contains('spring-reduced-motion')) return true;
    const variant = root.dataset ? root.dataset.themeVariant : root.getAttribute?.('data-theme-variant');
    if (typeof variant === 'string' && variant.startsWith('google-')) return true;
    if (typeof __reducedMotionQuery !== 'undefined' && __reducedMotionQuery && __reducedMotionQuery.matches) return true;
    return false;
  }

  function isNoMagnetic() {
    const root = document.documentElement;
    return Boolean(root && ((root.dataset && root.dataset.noMagnetic === '1') || root.getAttribute?.('data-no-magnetic') === '1'));
  }

  function getHost(target) {
    const input = target?.closest?.('input[type="range"].lg-slider');
    if (!input) return null;
    const wrap = input.closest?.('.lg-lens-slider') || input;
    return { input, wrap };
  }

  function getState(wrap, input) {
    let st = states.get(wrap);
    if (!st) {
      st = {
        sx: 1, sy: 1, vx: 0, vy: 0,
        tx: 1, ty: 1,
        skew: 0, vSkew: 0, tSkew: 0,
        track: 1, vTrack: 0, tTrack: 1,
        pressP: 0, vPress: 0, tPress: 0,
        gel: 0, vGel: 0, tGel: 0,
        overX: 0, vOverX: 0, tOverX: 0,
        hovered: false, active: false,
        lastVal: Number(input?.value) || 0,
        lastCommittedVal: String(input?.value ?? ''),
        pointerId: null,
        mouseHoverNoButtonAt: 0,
        lastInputTs: 0,
        snapRect: null,
        lastSubsiding: false,
        lastVars: Object.create(null),
      };
      states.set(wrap, st);
    }
    return st;
  }

  function syncTargets(st) {
    const noMag = isNoMagnetic();
    if (st.active) {
      const overRatio = Math.min(1, Math.abs(st.tOverX) / MAX_OVER_PX);
      st.tPress = 1;
      st.tx = 1.52 + overRatio * 0.16;
      st.ty = 1.46 - overRatio * 0.18;
      st.tTrack = 1.18 - overRatio * 0.06;
      st.tSkew = noMag ? 0 : -(st.tOverX / MAX_OVER_PX) * 5.5;
    } else if (st.hovered && !noMag) {
      st.tPress = 0;
      st.tOverX = 0;
      st.tSkew = 0;
      st.tx = 1.06;
      st.ty = 1.05;
      st.tTrack = 1.08;
    } else {
      st.tPress = 0;
      st.tOverX = 0;
      st.tSkew = 0;
      st.tx = 1;
      st.ty = 1;
      st.tTrack = 1;
    }
  }

  function setWrapVar(wrap, st, prop, val) {
    if (st.lastVars[prop] === val) return;
    st.lastVars[prop] = val;
    wrap.style.setProperty(prop, val);
  }
  const qRangeScale = (v) => (Math.abs(v - 1) < 0.0015 ? '1.0000' : (Math.round(v * 500) / 500).toFixed(4));
  const qRangeUnit = (v) => (v <= 0.002 ? '0.0000' : (v >= 0.998 && v <= 1.002 ? '1.0000' : (Math.round(v * 250) / 250).toFixed(4)));
  const qRangeSkew = (v) => (Math.abs(v) < 0.04 ? '0deg' : (Math.round(v * 20) / 20).toFixed(2) + 'deg');
  const qRangePx = (v) => (Math.abs(v) < 0.02 ? '0px' : (Math.round(v * 50) / 50).toFixed(2) + 'px');

  function writeWrapVars(wrap, st) {
    const overClamped = Math.max(-12, Math.min(12, st.overX));
    const overRatio = Math.min(1, Math.abs(overClamped) / MAX_OVER_PX);
    const pr = Math.max(0, Math.min(1.02, st.pressP));
    const gelClamped = Math.max(0, Math.min(0.24, st.gel));
    const thumbChroma = Math.min(1.45, pr * 0.88 + Math.min(0.62, Math.max(Math.abs(st.skew) / 9, gelClamped * 2.8)) + overRatio * 0.25);
    setWrapVar(wrap, st, '--thumb-sx', qRangeScale(Math.max(0.76, Math.min(1.85, st.sx))));
    setWrapVar(wrap, st, '--thumb-sy', qRangeScale(Math.max(0.72, Math.min(1.68, st.sy))));
    setWrapVar(wrap, st, '--thumb-skew', qRangeSkew(Math.max(-18, Math.min(18, st.skew))));
    setWrapVar(wrap, st, '--track-sy', qRangeScale(Math.max(0.90, Math.min(1.36, st.track))));
    setWrapVar(wrap, st, '--press-p', qRangeUnit(pr));
    setWrapVar(wrap, st, '--thumb-gel', qRangeUnit(gelClamped));
    setWrapVar(wrap, st, '--thumb-chroma', thumbChroma <= 0.005 ? '0' : (Math.round(thumbChroma * 100) / 100).toFixed(2));
    if (Math.abs(st.skew) > 0.15) setWrapVar(wrap, st, '--thumb-dir', st.skew <= 0 ? '1' : '-1');
    setWrapVar(wrap, st, '--over-x', qRangePx(overClamped));
    setWrapVar(wrap, st, '--track-over-x', qRangePx(overClamped * 0.36));
    setWrapVar(wrap, st, '--track-sx', qRangeScale(1 + overRatio * 0.022));
    const nextSubsiding = Boolean(!st.active && pr > 0.015);
    if (st.lastSubsiding !== nextSubsiding) {
      st.lastSubsiding = nextSubsiding;
      wrap.classList?.toggle?.('is-subsiding', nextSubsiding);
    }
  }

  function resetWrapNeutral(wrap, st) {
    st.sx = 1; st.sy = 1; st.tx = 1; st.ty = 1; st.vx = 0; st.vy = 0;
    st.skew = 0; st.vSkew = 0; st.tSkew = 0;
    st.track = 1; st.vTrack = 0; st.tTrack = 1;
    st.pressP = 0; st.vPress = 0; st.tPress = 0;
    st.gel = 0; st.vGel = 0; st.tGel = 0;
    st.overX = 0; st.vOverX = 0; st.tOverX = 0;
    wrap.classList?.remove?.('is-subsiding');
    writeWrapVars(wrap, st);
  }

  function kick(wrap) {
    if (isBypassed()) {
      const st = states.get(wrap);
      if (st) resetWrapNeutral(wrap, st);
      return;
    }
    activeSet.add(wrap);
    if (!rafId) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(step);
    }
  }

  function step(now) {
    if (isBypassed()) {
      for (const wrap of [...activeSet]) {
        const st = states.get(wrap);
        if (st && wrap.isConnected) resetWrapNeutral(wrap, st);
      }
      activeSet.clear();
      rafId = 0;
      return;
    }
    const dt = Math.min(0.032, Math.max(0.004, (now - lastTs) / 1000 || 0.016));
    const sub = dt * 0.25;
    const noMag = isNoMagnetic();
    lastTs = now;
    for (const wrap of [...activeSet]) {
      if (!wrap.isConnected) { activeSet.delete(wrap); continue; }
      const st = states.get(wrap);
      if (!st) { activeSet.delete(wrap); continue; }
      const baseSx = (st.hovered && !noMag) ? 1.06 : 1;
      const baseSy = (st.hovered && !noMag) ? 1.05 : 1;
      const baseTr = (st.hovered && !noMag) ? 1.08 : 1;
      for (let i = 0; i < 4; i += 1) {
        const kPr = st.tPress > st.pressP ? K_PRESS_FORM : K_PRESS_SUB;
        const dPr = st.tPress > st.pressP ? D_PRESS_FORM : D_PRESS_SUB;
        st.vPress += ((st.tPress - st.pressP) * kPr - st.vPress * dPr) * sub;
        st.pressP += st.vPress * sub;

        st.vGel += ((st.tGel - st.gel) * K_GEL - st.vGel * D_GEL) * sub;
        st.gel += st.vGel * sub;
        st.tGel *= Math.max(0, 1 - 14 * sub);

        st.vOverX += ((st.tOverX - st.overX) * K_OVER - st.vOverX * D_OVER) * sub;
        st.overX += st.vOverX * sub;

        const overRatio = Math.min(1, Math.abs(st.overX) / MAX_OVER_PX);
        const pr = Math.max(0, Math.min(1.02, st.pressP));
        const gelNow = noMag ? 0 : Math.max(0, Math.min(0.24, st.gel));
        const tsx = baseSx + (1.52 - baseSx) * pr + gelNow + overRatio * 0.16;
        const tsy = baseSy + (1.46 - baseSy) * pr - gelNow * 0.65 - overRatio * 0.18;
        const tTr = baseTr + (1.18 - baseTr) * pr - overRatio * 0.06;

        st.vx += ((tsx - st.sx) * K_SCALE - st.vx * D_SCALE) * sub;
        st.vy += ((tsy - st.sy) * K_SCALE - st.vy * D_SCALE) * sub;
        st.vTrack += ((tTr - st.track) * K_SCALE - st.vTrack * D_SCALE) * sub;
        st.vSkew += ((st.tSkew - st.skew) * K_SKEW - st.vSkew * D_SKEW) * sub;

        st.sx += st.vx * sub;
        st.sy += st.vy * sub;
        st.track += st.vTrack * sub;
        st.skew += st.vSkew * sub;
      }
      syncTargets(st);
      writeWrapVars(wrap, st);
      const settled = Math.abs(st.tx - st.sx) < 0.002 && Math.abs(st.vx) < 0.01
        && Math.abs(st.ty - st.sy) < 0.002 && Math.abs(st.vy) < 0.01
        && Math.abs(st.tSkew - st.skew) < 0.05 && Math.abs(st.vSkew) < 0.12
        && Math.abs(st.tTrack - st.track) < 0.002 && Math.abs(st.vTrack) < 0.01
        && Math.abs(st.tPress - st.pressP) < 0.003 && Math.abs(st.vPress) < 0.015
        && Math.abs(st.gel) < 0.002 && Math.abs(st.vGel) < 0.015
        && Math.abs(st.tOverX - st.overX) < 0.04 && Math.abs(st.vOverX) < 0.12;
      if (settled) {
        st.sx = st.tx; st.sy = st.ty; st.skew = st.tSkew; st.track = st.tTrack;
        st.pressP = st.tPress; st.gel = 0; st.tGel = 0; st.overX = st.tOverX;
        st.vx = 0; st.vy = 0; st.vSkew = 0; st.vTrack = 0; st.vPress = 0; st.vGel = 0; st.vOverX = 0;
        writeWrapVars(wrap, st);
        activeSet.delete(wrap);
      }
    }
    rafId = activeSet.size > 0 ? requestAnimationFrame(step) : 0;
  }

  document.addEventListener('mouseover', (e) => {
    const host = getHost(e.target);
    if (!host || host.input.disabled || host.wrap.contains(e.relatedTarget)) return;
    const st = getState(host.wrap, host.input);
    st.hovered = true;
    host.wrap.classList.add('is-hovered');
    if (!st.active) {
      syncTargets(st);
    }
    kick(host.wrap);
  });

  document.addEventListener('mouseout', (e) => {
    const host = getHost(e.target);
    if (!host || host.wrap.contains(e.relatedTarget)) return;
    const st = getState(host.wrap, host.input);
    st.hovered = false;
    host.wrap.classList.remove('is-hovered');
    if (!st.active) {
      syncTargets(st);
    }
    kick(host.wrap);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') {
      lastKeyNavTs = performance.now();
    }
  }, true);

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const host = getHost(e.target);
    if (!host || host.input.disabled) return;
    syncLgSliderWidth(host.wrap, { useRect: true });
    const st = getState(host.wrap, host.input);
    st.snapRect = host.wrap.getBoundingClientRect?.() || null;
    st.lastCommittedVal = String(host.input.value ?? '');
    st.pointerId = e.pointerId ?? null;
    st.mouseHoverNoButtonAt = 0;
    try {
      if (e.pointerId !== undefined && typeof host.input.setPointerCapture === 'function') {
        host.input.setPointerCapture(e.pointerId);
      }
    } catch {}
    activeDragHost = host;
    if (typeof window !== 'undefined') window.__lgRangeDragging = true;
    pressedSet.add(host.wrap);
    st.active = true;
    st.tOverX = 0;
    st.lastVal = Number(host.input.value) || 0;
    st.lastInputTs = performance.now();
    st.lastSubsiding = false;
    host.wrap.classList.remove('is-subsiding');
    host.wrap.classList.add('is-active');
    syncTargets(st);
    kick(host.wrap);
  });

  window.addEventListener('pointermove', (e) => {
    // 嵌入式 WebView / iframe 中拖出边界松手可能丢失 pointerup，检测到鼠标左键已松开 (buttons & 1 === 0) 时立即解除粘连拖拽
    if (e.pointerType === 'mouse' && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      if (activeDragHost || pressedSet.size > 0) {
        releaseAllActive();
      }
      const hoverHost = getHost(e.target);
      if (hoverHost && !hoverHost.input.disabled) {
        const hst = getState(hoverHost.wrap, hoverHost.input);
        hst.mouseHoverNoButtonAt = performance.now();
        if (!hst.active) hst.lastCommittedVal = String(hoverHost.input.value ?? '');
      }
      return;
    }
    if (!activeDragHost) return;
    const { wrap, input } = activeDragHost;
    const st = states.get(wrap);
    if (!st || !st.active || !wrap.isConnected || input.disabled) return;
    if (isBypassed()) return;
    const rect = st.snapRect || wrap.getBoundingClientRect?.();
    if (!rect || rect.width <= 4) return;
    const relX = e.clientX - rect.left;
    let excess = 0;
    let sign = 0;
    if (relX < 0) {
      excess = -relX;
      sign = -1;
    } else if (relX > rect.width) {
      excess = relX - rect.width;
      sign = 1;
    }
    const nextOver = excess > 0
      ? sign * MAX_OVER_PX * (1 - Math.exp(-excess / OVER_TAU_PX))
      : 0;
    if (Math.abs(nextOver - st.tOverX) > 0.02) {
      st.tOverX = nextOver;
      if (sign < 0) setWrapVar(wrap, st, '--track-origin-x', '100%');
      else if (sign > 0) setWrapVar(wrap, st, '--track-origin-x', '0%');
      syncTargets(st);
      kick(wrap);
    }
  }, { passive: true });

  const releaseAllActive = (opts) => {
    const resetNativeDrag = Boolean(opts && typeof opts === 'object' && opts.resetNativeDrag === true);
    if (activeDragHost?.input) {
      const stCur = states.get(activeDragHost.wrap);
      if (stCur && stCur.pointerId !== null) {
        try { activeDragHost.input.releasePointerCapture?.(stCur.pointerId); } catch {}
        stCur.pointerId = null;
      }
      if (stCur) stCur.lastCommittedVal = String(activeDragHost.input.value ?? '');
    }
    activeDragHost = null;
    if (typeof window !== 'undefined') window.__lgRangeDragging = false;
    if (resetNativeDrag && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('input[type="range"].lg-slider').forEach((inp) => {
        if (!inp || inp.disabled) return;
        try {
          inp.disabled = true;
          inp.disabled = false;
        } catch {}
        const w = inp.closest?.('.lg-lens-slider');
        const stW = w ? states.get(w) : null;
        if (stW) {
          stW.lastCommittedVal = String(inp.value ?? '');
          stW.active = false;
          stW.pointerId = null;
        }
      });
    }
    if (pressedSet.size === 0) return;
    const list = [...pressedSet];
    pressedSet.clear();
    for (const wrap of list) {
      const st = states.get(wrap);
      wrap.classList.remove('is-active');
      if (!st) continue;
      st.active = false;
      st.snapRect = null;
      st.pointerId = null;
      st.tOverX = 0;
      st.tGel = 0;
      syncTargets(st);
      kick(wrap);
    }
  };
  window.addEventListener('pointerup', releaseAllActive);
  window.addEventListener('pointercancel', releaseAllActive);
  window.addEventListener('blur', releaseAllActive);
  document.addEventListener('lostpointercapture', releaseAllActive);

  document.addEventListener('input', (e) => {
    const host = getHost(e.target);
    if (!host) return;
    const st = getState(host.wrap, host.input);
    const now = performance.now();
    // 阻断 Chromium/Blink 原生 range 在丢失 mouseup 后未按左键仍跟随鼠标移动（自动吸附）的异常 input 事件
    if (!activeDragHost && !st.active && e.isTrusted !== false
      && (now - (st.mouseHoverNoButtonAt || 0)) < 120
      && (now - lastKeyNavTs) > 260) {
      const restoreVal = st.lastCommittedVal;
      if (restoreVal !== '' && restoreVal !== undefined) {
        host.input.value = restoreVal;
      }
      try {
        host.input.disabled = true;
        host.input.disabled = false;
        host.input.blur?.();
      } catch {}
      setLgSliderPct(host.input);
      e.stopImmediatePropagation?.();
      return;
    }
    st.lastCommittedVal = String(host.input.value ?? '');
    setLgSliderPct(host.input);
    const min = Number(host.input.min);
    const max = Number(host.input.max);
    const lo = Number.isFinite(min) ? min : 0;
    const hi = Number.isFinite(max) ? max : 100;
    const span = hi > lo ? (hi - lo) : 100;
    const cur = Number(host.input.value) || 0;
    const normDelta = (cur - st.lastVal) / span;
    const absNorm = Math.abs(normDelta);
    const dtIn = Math.max(0.008, (now - (st.lastInputTs || now)) / 1000);
    st.lastVal = cur;
    st.lastInputTs = now;
    if (absNorm > 0.00001 && !isBypassed()) {
      const pctStep = absNorm * 100;
      const normSpeed = Math.min(6.5, absNorm / dtIn);
      const dir = normDelta > 0 ? -1 : 1;
      if (!isNoMagnetic()) {
        st.tGel = Math.min(0.22, st.tGel + 0.055 + pctStep * 0.006 + normSpeed * 0.020);
        st.vGel += Math.min(2.4, 0.42 + pctStep * 0.14 + normSpeed * 0.28);
        st.vSkew += dir * Math.min(135, 24 + pctStep * 10.5 + normSpeed * 18);
      }
      kick(host.wrap);
    }
  }, true);

  if (typeof window !== 'undefined') {
    window.__lgSliderEngine = {
      getState: (wrap) => states.get(wrap),
      isRunning: () => rafId !== 0,
      activeCount: () => activeSet.size,
      releaseAll: releaseAllActive,
      syncValue: (wrap, input) => {
        const st = states.get(wrap);
        if (!st || st.active || activeDragHost?.wrap === wrap) return;
        st.lastCommittedVal = String(input?.value ?? '');
        st.lastVal = Number(input?.value) || 0;
      },
    };
  }

  upgradeLgGlassSliders(document);
})();

function syncWakeSliderLabels() {
  const probSlider = document.getElementById('v2ProbSlider');
  const probLabel = document.getElementById('v2ProbSliderVal');
  if (probSlider && probLabel) {
    setLgSliderPct(probSlider);
    const pct = Math.max(0, Math.min(30, Math.round(Number(probSlider.value) || 0)));
    probLabel.textContent = pct === 0 ? '0%（仅点名唤醒）' : `${pct}%（约每 ${Math.max(1, Math.round(100 / pct))} 句接 1 次）`;
  }
  const hourSlider = document.getElementById('v2HourLimitSlider');
  const hourLabel = document.getElementById('v2HourLimitSliderVal');
  if (hourSlider && hourLabel) {
    setLgSliderPct(hourSlider);
    const lim = Math.max(5, Math.min(60, Math.round(Number(hourSlider.value) || 12)));
    const directFloor = Math.max(lim * 3, 60);
    hourLabel.textContent = `${lim} 次/时（@ 独立保底 ${directFloor} 次）`;
  }
  const stickerSlider = document.getElementById('v2StickerProbSlider');
  const stickerLabel = document.getElementById('v2StickerProbSliderVal');
  if (stickerSlider && stickerLabel) {
    setLgSliderPct(stickerSlider);
    const pct = Math.max(0, Math.min(100, Math.round(Number(stickerSlider.value) ?? 100)));
    stickerLabel.textContent = pct === 0
      ? '0%（已硬性禁发表情包）'
      : (pct >= 100 ? '100%（不限，按语境自主发）' : `${pct}%（最多 ${pct}% 回复回合允许配表情）`);
  }
  const concSlider = document.getElementById('v2ConcurrencySlider');
  const concLabel = document.getElementById('v2ConcurrencySliderVal');
  const concNote = document.getElementById('v2ConcurrencyRiskNote');
  if (concSlider && concLabel) {
    setLgSliderPct(concSlider);
    const rawConcVal = concSlider.value === '' ? 2 : Number(concSlider.value);
    const conc = rawConcVal === 0 ? 0 : (Number.isFinite(rawConcVal) && rawConcVal > 0 ? Math.min(16, Math.max(1, Math.round(rawConcVal))) : 2);
    const setConcTone = (el, cls) => {
      if (!el) return;
      el.classList.remove('apple-fg-red', 'apple-fg-amber', 'apple-fg-blue');
      if (cls) el.classList.add(cls);
      el.style.color = '';
    };
    if (conc === 0) {
      concLabel.textContent = '0（∞ 无限制 · 高风险）';
      setConcTone(concLabel, 'apple-fg-red');
      if (concNote) {
        concNote.textContent = '🚨 无限制并发（0）：所有群聊与私聊消息立即并行唤醒，极易触发上游 API 429 限流/熔断与高额度消耗！';
        setConcTone(concNote, 'apple-fg-red');
      }
    } else if (conc <= 2) {
      concLabel.textContent = `${conc} 路并发（推荐默认，超限自动排队）`;
      setConcTone(concLabel, 'apple-fg-blue');
      if (concNote) {
        concNote.textContent = `默认 ${conc} 路并发最稳：多群或群聊+私聊超出时自动排队依次回复，不会丢消息。`;
        setConcTone(concNote, '');
      }
    } else if (conc <= 6) {
      concLabel.textContent = `${conc} 路并发（⚠️ 注意限流风险）`;
      setConcTone(concLabel, 'apple-fg-amber');
      if (concNote) {
        concNote.textContent = `⚠️ 风险提示：并发调高至 ${conc} 路会加快多群响应，但会提高瞬时 Token 消耗与触发上游 429 限流的概率，建议按实际活跃群数适度设置。`;
        setConcTone(concNote, 'apple-fg-amber');
      }
    } else {
      concLabel.textContent = `${conc} 路并发（🚨 高风险）`;
      setConcTone(concLabel, 'apple-fg-red');
      if (concNote) {
        concNote.textContent = `🚨 高并发风险警告：同时并发 ${conc} 个会话极易触发上游 API 429 限流/熔断保护并快速消耗周额度，仅建议临时测试或高配额度下使用！`;
        setConcTone(concNote, 'apple-fg-red');
      }
    }
  }
  syncSmartChimeSliderLabels();
}

function syncSmartChimeSliderLabels() {
  const pctPairs = [
    ['v2ScChimeProb', 'v2ScChimeProbVal'],
    ['v2ScPrivVoiceProb', 'v2ScPrivVoiceProbVal'],
    ['v2ScGroupVoiceProb', 'v2ScGroupVoiceProbVal'],
    ['v2ScPrivStickerProb', 'v2ScPrivStickerProbVal'],
    ['v2ScGroupStickerProb', 'v2ScGroupStickerProbVal'],
  ];
  for (const [sid, vid] of pctPairs) {
    const sEl = document.getElementById(sid);
    const vEl = document.getElementById(vid);
    if (sEl) setLgSliderPct(sEl);
    if (sEl && vEl) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(sEl.value) || 0)));
      vEl.textContent = `${pct}%`;
    }
  }
  const thEl = document.getElementById('v2ScTopicThreshold');
  const thValEl = document.getElementById('v2ScTopicThresholdVal');
  if (thEl) setLgSliderPct(thEl);
  if (thEl && thValEl) {
    const th = Math.max(0, Math.min(1, Number(thEl.value) || 0));
    thValEl.textContent = th === 0 ? '0' : th.toFixed(2);
  }
}

function collectSmartChimeFormPayload() {
  const readPctProb = (id, defPct) => {
    const el = document.getElementById(id);
    const raw = (el && el.value !== '' && Number.isFinite(Number(el.value))) ? Number(el.value) : defPct;
    return Math.min(1, Math.max(0, Math.round(raw) / 100));
  };
  const readClampInt = (id, defVal, min, max) => {
    const el = document.getElementById(id);
    const raw = (el && el.value !== '' && Number.isFinite(Number(el.value))) ? Number(el.value) : defVal;
    return Math.min(max, Math.max(min, Math.round(raw)));
  };
  const thEl = document.getElementById('v2ScTopicThreshold');
  const thRaw = (thEl && thEl.value !== '' && Number.isFinite(Number(thEl.value))) ? Number(thEl.value) : 0.25;
  return {
    autoAsrEnabled: document.getElementById('v2AutoAsrEnabled')?.checked !== false,
    chimeProbability: readPctProb('v2ScChimeProb', 20),
    topicRelevanceThreshold: Math.min(1, Math.max(0, Math.round(thRaw * 100) / 100)),
    privateAutoVoiceProb: readPctProb('v2ScPrivVoiceProb', 0),
    groupAutoVoiceProb: readPctProb('v2ScGroupVoiceProb', 0),
    privateAutoStickerProb: readPctProb('v2ScPrivStickerProb', 25),
    groupAutoStickerProb: readPctProb('v2ScGroupStickerProb', 20),
    chimeCooldownSec: readClampInt('v2ScCooldownSec', 30, 0, 3600),
    nonOwnerHourlyCap: readClampInt('v2ScNonOwnerHourlyCap', 15, 0, 500),
    streakMaxReplies: readClampInt('v2ScStreakMax', 6, 0, 50),
    streakWindowSec: readClampInt('v2ScStreakWindowSec', 180, 10, 3600),
    burstMaxReplies: readClampInt('v2ScBurstMax', 10, 0, 200),
    burstWindowSec: readClampInt('v2ScBurstWindowSec', 120, 10, 3600),
    noOwnerStreakBrake: readClampInt('v2ScNoOwnerBrake', 6, 0, 200),
    autoVoiceMaxChars: readClampInt('v2ScAutoVoiceMaxChars', 60, 5, 300),
    nightQuietStartHour: readClampInt('v2ScNightStart', 1, 0, 24),
    nightQuietEndHour: readClampInt('v2ScNightEnd', 8, 0, 24),
  };
}

function fillSmartChimeForm(scRaw) {
  const sc = (scRaw && typeof scRaw === 'object') ? scRaw : {};
  const asrEl = document.getElementById('v2AutoAsrEnabled');
  if (asrEl) asrEl.checked = sc.autoAsrEnabled !== false;
  const setSliderPctVal = (id, prob, defPct) => {
    const el = document.getElementById(id);
    if (!el) return;
    const pct = Number.isFinite(Number(prob)) ? Math.round(Math.min(1, Math.max(0, Number(prob))) * 100) : defPct;
    el.value = String(pct);
  };
  setSliderPctVal('v2ScChimeProb', sc.chimeProbability, 20);
  setSliderPctVal('v2ScPrivVoiceProb', sc.privateAutoVoiceProb, 0);
  setSliderPctVal('v2ScGroupVoiceProb', sc.groupAutoVoiceProb, 0);
  setSliderPctVal('v2ScPrivStickerProb', sc.privateAutoStickerProb, 25);
  setSliderPctVal('v2ScGroupStickerProb', sc.groupAutoStickerProb, 20);
  const thEl = document.getElementById('v2ScTopicThreshold');
  if (thEl) {
    const th = Number.isFinite(Number(sc.topicRelevanceThreshold))
      ? Math.min(1, Math.max(0, Number(sc.topicRelevanceThreshold)))
      : 0.25;
    thEl.value = String(th);
  }
  const setNumVal = (id, val, defVal) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = String(Number.isFinite(Number(val)) ? Math.round(Number(val)) : defVal);
  };
  setNumVal('v2ScCooldownSec', sc.chimeCooldownSec, 30);
  setNumVal('v2ScNonOwnerHourlyCap', sc.nonOwnerHourlyCap, 15);
  setNumVal('v2ScStreakMax', sc.streakMaxReplies, 6);
  setNumVal('v2ScStreakWindowSec', sc.streakWindowSec, 180);
  setNumVal('v2ScBurstMax', sc.burstMaxReplies, 10);
  setNumVal('v2ScBurstWindowSec', sc.burstWindowSec, 120);
  setNumVal('v2ScNoOwnerBrake', sc.noOwnerStreakBrake, 6);
  setNumVal('v2ScAutoVoiceMaxChars', sc.autoVoiceMaxChars, 60);
  setNumVal('v2ScNightStart', sc.nightQuietStartHour, 1);
  setNumVal('v2ScNightEnd', sc.nightQuietEndHour, 8);
  syncSmartChimeSliderLabels();
}

function collectWakeSlidersPayload(forceSyncMode = true) {
  const probSlider = document.getElementById('v2ProbSlider');
  const hourSlider = document.getElementById('v2HourLimitSlider');
  const stickerSlider = document.getElementById('v2StickerProbSlider');
  const concSlider = document.getElementById('v2ConcurrencySlider');
  if (!probSlider || !hourSlider) return null;
  const prob = Number((Number(probSlider.value) / 100).toFixed(2));
  const hourLimit = Math.max(5, Math.min(60, Math.round(Number(hourSlider.value) || 12)));
  const stickerProb = stickerSlider
    ? Math.min(1, Math.max(0, Number((Number(stickerSlider.value) / 100).toFixed(2))))
    : null;
  const concVal = concSlider && concSlider.value !== ''
    ? (() => {
        const raw = Number(concSlider.value);
        if (!Number.isFinite(raw)) return 2;
        const r = Math.round(raw);
        return r <= 0 ? 0 : Math.min(16, Math.max(1, r));
      })()
    : null;
  return {
    prob,
    hourLimit,
    stickerProb,
    concVal,
    body: {
      wake: {
        recommendedProbability: prob,
        maxWakePerHour: hourLimit,
      },
      ...(stickerProb !== null ? { sticker: { sendProbability: stickerProb } } : {}),
      ...(concVal !== null ? { maxConcurrentTurns: concVal } : {}),
      activePreset: '',
      forceSyncSessions: forceSyncMode,
    },
  };
}

let __v2WakeSlidersAutoSaveTimer = null;
function cancelWakeSlidersAutoSave() {
  if (__v2WakeSlidersAutoSaveTimer) {
    clearTimeout(__v2WakeSlidersAutoSaveTimer);
    __v2WakeSlidersAutoSaveTimer = null;
  }
}
if (typeof window !== 'undefined') window.__cancelWakeSlidersAutoSave = cancelWakeSlidersAutoSave;
function scheduleWakeSlidersAutoSave() {
  if (typeof window !== 'undefined' && window.__v2HydratingForm) return;
  if (__v2WakeSlidersAutoSaveTimer) clearTimeout(__v2WakeSlidersAutoSaveTimer);
  const msgEl = document.getElementById('v2SliderMsg');
  if (msgEl) {
    msgEl.textContent = '自动保存中…';
    msgEl.className = 'meta';
  }
  __v2WakeSlidersAutoSaveTimer = setTimeout(async () => {
    __v2WakeSlidersAutoSaveTimer = null;
    const snap = collectWakeSlidersPayload(true);
    if (!snap) return;
    try {
      const r = await api('/api/socialV2/config', 'POST', snap.body);
      if (r && r.ok) {
        const resolvedPreset = typeof r?.config?.activePreset === 'string' ? r.config.activePreset : '';
        if (typeof syncV2PresetCards === 'function') syncV2PresetCards(resolvedPreset);
        else if (typeof markV2ManualPresetState === 'function') markV2ManualPresetState();
        if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
        if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
        if (typeof window !== 'undefined' && window.__lgAppleMotion?.showAutoSaveWhisper) {
          window.__lgAppleMotion.showAutoSaveWhisper('section-social-v2');
        }
        const stkText = snap.stickerProb !== null ? ` · 表情 ${Math.round(snap.stickerProb * 100)}%` : '';
        const concText = snap.concVal !== null ? (snap.concVal === 0 ? ' · 并发不限' : ` · 并发 ${snap.concVal} 路`) : '';
        if (msgEl) {
          msgEl.textContent = `✅ 已自动保存：接话 ${Math.round(snap.prob * 100)}% · ${snap.hourLimit} 次/时${stkText}${concText}`;
          msgEl.className = 'meta ok';
        }
      } else if (msgEl) {
        msgEl.textContent = '❌ ' + (r?.error || '自动保存失败');
        msgEl.className = 'meta err';
      }
    } catch (err) {
      if (msgEl) {
        msgEl.textContent = '❌ ' + (err?.message ?? err);
        msgEl.className = 'meta err';
      }
    }
  }, 260);
}

document.getElementById('v2ProbSlider')?.addEventListener('input', function () {
  const recInput = document.getElementById('v2RecProb');
  if (recInput) recInput.value = (Number(this.value) / 100).toFixed(2);
  syncWakeSliderLabels();
  if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
});
document.getElementById('v2ProbSlider')?.addEventListener('change', scheduleWakeSlidersAutoSave);

document.getElementById('v2HourLimitSlider')?.addEventListener('input', function () {
  const hourInput = document.getElementById('v2MaxWakeHour');
  if (hourInput) hourInput.value = String(this.value);
  syncWakeSliderLabels();
  if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
});
document.getElementById('v2HourLimitSlider')?.addEventListener('change', scheduleWakeSlidersAutoSave);

document.getElementById('v2StickerProbSlider')?.addEventListener('input', function () {
  const spInput = document.getElementById('v2StickerSendProb');
  if (spInput) spInput.value = (Number(this.value) / 100).toFixed(2);
  syncWakeSliderLabels();
  if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
});
document.getElementById('v2StickerProbSlider')?.addEventListener('change', scheduleWakeSlidersAutoSave);

document.getElementById('v2ConcurrencySlider')?.addEventListener('input', function () {
  syncWakeSliderLabels();
});
document.getElementById('v2ConcurrencySlider')?.addEventListener('change', scheduleWakeSlidersAutoSave);

(function bindSmartChimeControls() {
  const sliderIds = [
    'v2ScChimeProb',
    'v2ScTopicThreshold',
    'v2ScPrivVoiceProb',
    'v2ScGroupVoiceProb',
    'v2ScPrivStickerProb',
    'v2ScGroupStickerProb',
  ];
  const numIds = [
    'v2ScCooldownSec',
    'v2ScNonOwnerHourlyCap',
    'v2ScStreakMax',
    'v2ScStreakWindowSec',
    'v2ScBurstMax',
    'v2ScBurstWindowSec',
    'v2ScNoOwnerBrake',
    'v2ScAutoVoiceMaxChars',
    'v2ScNightStart',
    'v2ScNightEnd',
  ];
  let saveTimer = null;
  const scheduleQuickSave = () => {
    if (typeof window !== 'undefined' && window.__v2HydratingForm) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = null;
      try {
        const scPayload = collectSmartChimeFormPayload();
        const r = await api('/api/socialV2/config', 'POST', { smartChime: scPayload, activePreset: '' });
        if (r && r.ok) {
          const resolvedPreset = typeof r?.config?.activePreset === 'string' ? r.config.activePreset : '';
          if (typeof syncV2PresetCards === 'function') syncV2PresetCards(resolvedPreset);
          else if (typeof markV2ManualPresetState === 'function') markV2ManualPresetState();
          if (typeof window !== 'undefined' && window.__lgAppleMotion?.showAutoSaveWhisper) {
            window.__lgAppleMotion.showAutoSaveWhisper('section-social-v2');
          }
          const msgEl = document.getElementById('v2SliderMsg');
          if (msgEl) {
            msgEl.textContent = '✅ 智能插话与语音设置已自动保存';
            msgEl.className = 'meta ok';
          }
        }
      } catch {}
    }, 280);
  };
  for (const sid of sliderIds) {
    const el = document.getElementById(sid);
    if (!el) continue;
    el.addEventListener('input', syncSmartChimeSliderLabels);
    el.addEventListener('change', scheduleQuickSave);
  }
  for (const nid of numIds) {
    document.getElementById(nid)?.addEventListener('change', scheduleQuickSave);
  }
  document.getElementById('v2AutoAsrEnabled')?.addEventListener('change', scheduleQuickSave);
  syncSmartChimeSliderLabels();
})();

document.getElementById('v2ApplyWakeSlidersBtn')?.addEventListener('click', async function () {
  if (__v2WakeSlidersAutoSaveTimer) {
    clearTimeout(__v2WakeSlidersAutoSaveTimer);
    __v2WakeSlidersAutoSaveTimer = null;
  }
  const snap = collectWakeSlidersPayload('all');
  const msgEl = document.getElementById('v2SliderMsg');
  if (!snap) return;
  this.disabled = true;
  if (msgEl) {
    msgEl.textContent = '重置单群微调并同步全群中…';
    msgEl.className = 'meta';
  }
  try {
    const r = await api('/api/socialV2/config', 'POST', {
      ...snap.body,
      smartChime: collectSmartChimeFormPayload(),
    });
    if (r && r.ok) {
      if (typeof loadV2Config === 'function') await loadV2Config({ preserveFocused: true });
      if (typeof markV2ManualPresetState === 'function') markV2ManualPresetState();
      else if (typeof syncV2PresetCards === 'function') syncV2PresetCards('');
      if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
      const countText = r.forceSyncedCount ? `，已统一刷新 ${r.forceSyncedCount} 个存量会话（含重置单群微调）` : '';
      const stkText = snap.stickerProb !== null ? ` · 表情 ${Math.round(snap.stickerProb * 100)}%` : '';
      const concText = snap.concVal !== null ? (snap.concVal === 0 ? ' · 并发 无限制' : ` · 并发 ${snap.concVal} 路`) : '';
      const riskWarn = snap.concVal !== null && (snap.concVal === 0 || snap.concVal > 2) ? '（注意上游限流与额度消耗）' : '';
      if (msgEl) {
        msgEl.textContent = `✅ 已同步全群：${Math.round(snap.prob * 100)}% / 每小时 ${snap.hourLimit} 次${stkText}${concText}${countText}`;
        msgEl.className = 'meta ok';
      }
      showConsoleToast(`✅ 已同步到全部群会话（${Math.round(snap.prob * 100)}%，上限 ${snap.hourLimit} 次/时${stkText}${concText}）${riskWarn}`);
    } else {
      if (msgEl) {
        msgEl.textContent = '❌ ' + (r?.error || '保存失败');
        msgEl.className = 'meta err';
      }
    }
  } catch (err) {
    if (msgEl) {
      msgEl.textContent = '❌ ' + (err?.message ?? err);
      msgEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

/**
 * 同步服务端白名单快照；若当前没有未保存草稿，则同步刷新输入框。
 */
function applySavedWhitelistSnapshot(w) {
  if (!w || typeof w !== 'object') return;
  const ownerStr = w.ownerQQ != null ? String(w.ownerQQ).trim() : '';
  const gArr = (w.allow?.groups || []).map((x) => String(x).trim()).filter(Boolean);
  const pArr = (w.allow?.private || []).map((x) => String(x).trim()).filter(Boolean);
  wlSavedState = {
    ownerQQ: ownerStr,
    groups: new Set(gArr),
    privates: new Set(pArr),
    loaded: true,
  };
  if (!wlDraftDirty) {
    const ownerEl = document.getElementById('obOwnerQQ');
    const gEl = document.getElementById('obAllowGroups');
    const pEl = document.getElementById('obAllowPrivate');
    if (ownerEl && document.activeElement !== ownerEl) ownerEl.value = ownerStr;
    if (gEl && document.activeElement !== gEl) gEl.value = gArr.join(', ');
    if (pEl && document.activeElement !== pEl) pEl.value = pArr.join(', ');
  }
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function computeWlDirty() {
  if (!wlSavedState.loaded) return false;
  const curOwner = String(document.getElementById('obOwnerQQ')?.value || '').trim();
  const curGroups = parseCsvIdSet('obAllowGroups');
  const curPrivates = parseCsvIdSet('obAllowPrivate');
  return curOwner !== wlSavedState.ownerQQ
    || !setsEqual(curGroups, wlSavedState.groups)
    || !setsEqual(curPrivates, wlSavedState.privates);
}

function syncWlSaveBar() {
  const bar = document.getElementById('wlSaveBar');
  const hint = document.getElementById('wlDirtyHint');
  const dirty = computeWlDirty();
  wlDraftDirty = dirty;
  if (!bar) return;
  if (typeof window !== 'undefined' && typeof window.__lgAnimateSaveBarFlag === 'function') {
    window.__lgAnimateSaveBarFlag(bar, 'is-dirty', dirty);
  } else {
    bar.classList.toggle('is-dirty', dirty);
  }
  if (dirty && hint) {
    const gCnt = parseCsvIdSet('obAllowGroups').size;
    const pCnt = parseCsvIdSet('obAllowPrivate').size;
    const curOwner = String(document.getElementById('obOwnerQQ')?.value || '').trim();
    hint.textContent = `白名单有未保存修改 · 已启用 ${gCnt} 个群、${pCnt} 位好友${curOwner ? ` · 管理员 ${curOwner}` : ''}`;
  }
}

function revertWhitelistDraft() {
  const ownerEl = document.getElementById('obOwnerQQ');
  const gEl = document.getElementById('obAllowGroups');
  const pEl = document.getElementById('obAllowPrivate');
  if (ownerEl) ownerEl.value = wlSavedState.ownerQQ || '';
  if (gEl) gEl.value = [...wlSavedState.groups].join(', ');
  if (pEl) pEl.value = [...wlSavedState.privates].join(', ');
  wlDraftDirty = false;
  syncWlSaveBar();
  if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
  if (typeof renderUnifiedSessionsTable === 'function') renderUnifiedSessionsTable();
  if (typeof syncDrawerWhitelistButton === 'function') syncDrawerWhitelistButton();
  showConsoleToast('↩ 已恢复未保存的白名单与管理员修改');
}

let __contactsFetchPromise = null;
async function fetchContactsQuietly({ manual = false } = {}) {
  if (!manual && __contactsFetchPromise) return __contactsFetchPromise;
  const run = (async () => {
    const btn = document.getElementById('obLoadContactsBtn');
    const msg = document.getElementById('obContactsMsg');
    if (manual && btn) btn.disabled = true;
    if (manual && msg) {
      msg.textContent = '正在从 OneBot 机器人读取群与好友列表…';
      msg.className = 'meta';
    }
    try {
      const r = await api(manual ? '/api/onebot/contacts' : '/api/onebot/contacts?cached=1');
      if (!r || !r.ok) {
        if (manual && msg) {
          msg.textContent = '⚠️ ' + (r?.error || 'OneBot 尚未连接，当前仅展示已配置白名单与已有会话（也可展开下方手动输入群号）');
          msg.className = 'meta err';
        }
        return;
      }

      const namePatch = {};
      for (const g of (r.groups || [])) {
        const gid = String(g.group_id || '').trim();
        if (!gid) continue;
        const plat = g.platform === 'wechat' ? 'wechat' : 'qq';
        const metaKey = g.contactKey || `${plat}:${gid}`;
        obLoadedGroupsMeta.set(metaKey, g);
        if (g.group_name) {
          namePatch[`${plat}:group:${gid}`] = g.group_name;
          if (plat === 'qq') namePatch[`group:${gid}`] = g.group_name;
        }
      }
      for (const f of (r.friends || [])) {
        const uid = String(f.user_id || '').trim();
        if (!uid) continue;
        const plat = f.platform === 'wechat' ? 'wechat' : 'qq';
        if (plat === 'qq' && r.self && String(r.self.user_id) === uid) continue;
        if (plat === 'wechat' && r.wechatSelf && String(r.wechatSelf.user_id) === uid) continue;
        const metaKey = f.contactKey || `${plat}:${uid}`;
        obLoadedFriendsMeta.set(metaKey, f);
        const fname = f.remark || f.nickname;
        if (fname) {
          namePatch[`${plat}:private:${uid}`] = fname;
          if (plat === 'qq') namePatch[`private:${uid}`] = fname;
        }
      }
      if (typeof applyLiveSessionNames === 'function' && Object.keys(namePatch).length > 0) {
        applyLiveSessionNames(namePatch);
      }

      // 新用户尚未配置任何白名单且暂无会话时，自动切到「全部」视图方便直接拨开关勾选
      if (typeof maybeSwitchSessionsFilterForEmptySetup === 'function') {
        maybeSwitchSessionsFilterForEmptySetup();
      }
      if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
      if (typeof renderUnifiedSessionsTable === 'function') renderUnifiedSessionsTable();

      if (manual && msg) {
        const gLen = r.groups?.length || 0;
        const fLen = r.friends?.length || 0;
        msg.textContent = `✅ 已同步 ${gLen} 个群聊、${fLen} 位好友（在下方列表切到「未启用」或「全部」即可开启新群白名单）。`;
        msg.className = 'meta ok';
      }
    } catch (err) {
      if (manual && msg) {
        msg.textContent = '❌ ' + (err?.message ?? err);
        msg.className = 'meta err';
      }
    } finally {
      if (manual && btn) btn.disabled = false;
      if (__contactsFetchPromise === run) __contactsFetchPromise = null;
    }
  })();
  if (!manual) __contactsFetchPromise = run;
  return run;
}

async function saveWhitelistChanges() {
  const saveBtn = document.getElementById('wlSaveBtn');
  const legacyBtn = document.getElementById('obSaveWhitelistBtn');
  const barMsg = document.getElementById('wlSaveMsg');
  const legacyMsg = document.getElementById('obWhitelistMsg');
  if (saveBtn) saveBtn.disabled = true;
  if (legacyBtn) legacyBtn.disabled = true;

  const splitIds = (v) => String(v || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
  const ownerRaw = String(document.getElementById('obOwnerQQ')?.value || '').trim();
  const groupsList = splitIds(document.getElementById('obAllowGroups')?.value);
  const privateList = splitIds(document.getElementById('obAllowPrivate')?.value);
  const payload = {
    ownerQQ: ownerRaw || null,
    allow: {
      groups: groupsList,
      private: privateList,
    },
  };

  try {
    const r = await api('/api/whitelist', 'POST', payload);
    if (r && r.ok) {
      wlDraftDirty = false;
      applySavedWhitelistSnapshot({
        ownerQQ: r.ownerQQ !== undefined ? r.ownerQQ : (ownerRaw || null),
        allow: r.allow || { groups: groupsList, private: privateList },
      });
      const bar = document.getElementById('wlSaveBar');
      if (bar) {
        if (typeof window !== 'undefined' && typeof window.__lgAnimateSaveBarFlag === 'function') {
          window.__lgAnimateSaveBarFlag(bar, 'is-saved', true);
        } else {
          bar.classList.add('is-saved');
        }
      }
      syncWlSaveBar();
      if (barMsg) { barMsg.textContent = '✅ 白名单与管理员已保存生效'; barMsg.className = 'meta ok'; }
      if (legacyMsg) { legacyMsg.textContent = '✅ 白名单与管理员已保存生效'; legacyMsg.className = 'meta ok'; }
      if (bar) {
        setTimeout(() => {
          if (typeof window !== 'undefined' && typeof window.__lgAnimateSaveBarFlag === 'function') {
            window.__lgAnimateSaveBarFlag(bar, 'is-saved', false);
          } else {
            bar.classList.remove('is-saved');
          }
          if (barMsg) barMsg.textContent = '';
        }, 1600);
      }
      showConsoleToast('✅ 白名单与管理员已保存');
      await refresh();
      if (typeof loadOnboardingConfig === 'function') void loadOnboardingConfig();
      if (typeof renderUnifiedSessionsTable === 'function') renderUnifiedSessionsTable();
      if (typeof syncDrawerWhitelistButton === 'function') syncDrawerWhitelistButton();
    } else {
      const errText = '❌ ' + (r?.error || '保存失败');
      if (barMsg) { barMsg.textContent = errText; barMsg.className = 'meta err'; }
      if (legacyMsg) { legacyMsg.textContent = errText; legacyMsg.className = 'meta err'; }
      showConsoleToast(errText);
    }
  } catch (err) {
    const errText = '❌ ' + (err?.message ?? err);
    if (barMsg) { barMsg.textContent = errText; barMsg.className = 'meta err'; }
    if (legacyMsg) { legacyMsg.textContent = errText; legacyMsg.className = 'meta err'; }
  } finally {
    if (saveBtn) saveBtn.disabled = false;
    if (legacyBtn) legacyBtn.disabled = false;
  }
}

document.getElementById('obLoadContactsBtn')?.addEventListener('click', () => void fetchContactsQuietly({ manual: true }));
document.getElementById('obSaveWhitelistBtn')?.addEventListener('click', () => void saveWhitelistChanges());
document.getElementById('wlSaveBtn')?.addEventListener('click', () => void saveWhitelistChanges());
document.getElementById('wlRevertBtn')?.addEventListener('click', revertWhitelistDraft);

['obOwnerQQ', 'obAllowGroups', 'obAllowPrivate'].forEach((inputId) => {
  document.getElementById(inputId)?.addEventListener('input', () => {
    syncWlSaveBar();
    if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
    if (typeof renderUnifiedSessionsTable === 'function') renderUnifiedSessionsTable();
    if (typeof syncDrawerWhitelistButton === 'function') syncDrawerWhitelistButton();
  });
});

document.getElementById('openExternalBrowser').addEventListener('click', async function () {
  const btn = this;
  btn.disabled = true;
  const fallbackPort = Number(window.__CAT_SIDECAR__?.bridgePort) || 3120;
  const fallbackUrl = `http://127.0.0.1:${fallbackPort}/`;
  const runWithHardTimeout = (promise, ms) => new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`操作超时，请在浏览器直接访问 ${fallbackUrl}`));
    }, ms);
    Promise.resolve(promise).then(
      (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
  try {
    if (window.__CAT_MCP_APP__ && typeof window.__catMcpOpenBrowser === 'function') {
      const mcpRes = await runWithHardTimeout(window.__catMcpOpenBrowser(), 4200);
      if (!mcpRes || mcpRes.ok === false) {
        throw new Error(mcpRes?.error || `打开失败，请在浏览器访问 ${mcpRes?.fallbackUrl || fallbackUrl}`);
      }
      if (mcpRes.fallbackOpened) {
        showConsoleToast(`🌐 已尝试在系统浏览器打开 ${mcpRes.url || fallbackUrl}${mcpRes.copied ? '（地址已同步复制到剪贴板）' : ''}`);
      } else {
        showConsoleToast('🌐 已在系统默认浏览器免密打开全屏控制台');
      }
    } else {
      const r = await runWithHardTimeout(api('/api/open-browser', 'POST', {}), 5000);
      if (!r?.ok) throw new Error(r?.error || `打开失败，请在浏览器访问 ${fallbackUrl}`);
      showConsoleToast('🌐 已在系统默认浏览器免密打开全屏控制台');
    }
  } catch (err) {
    const msg = String(err?.message ?? err);
    showConsoleToast('⚠️ 打开浏览器失败：' + msg);
  } finally {
    btn.disabled = false;
  }
});

// 按钮点击跳转绑定（包含新插入的向导按钮）
document.querySelectorAll('[data-view]').forEach((button) => {
  if (button.__catViewBound) return;
  button.__catViewBound = true;
  button.addEventListener('click', () => {
    setConsolePage(button.dataset.view, { focus: true, target: button.dataset.target });
  });
});

// 首次加载时若无指定 hash 且尚未完成首次接入，自动展示「机器人接入」向导
// 注意：src/mcp-console-app.js 会将全部 /views/*.js 合并进单个经典 IIFE，跨文件/跨段落被提升函数提前访问的状态必须使用 var 提前初始化，严禁触发 let/const TDZ ReferenceError。
var biliFormLoaded = false;
var biliActiveQrId = '';
var biliQrPollTimer = null;
var pollBusy = false;
var smListReqSeq = 0;
var stickerMgrPage = 1;
var stickerMgrReqSeq = 0;
var stickerMgrLastData = null;
var stickerMgrSelectedIds = new Set();
var stickerMgrQueryTimer = null;
var stickerDataUrlCache = new Map();
var refImagePendingDataUrl = '';
var refImagePendingFileName = '';
var refImageCurrentFilterCat = 'all';
var refImageLastPayload = { items: [], total: 0, enabledCount: 0 };
var refOutfitSourceRefId = '';
var refOutfitPendingDataUrl = '';
var refOutfitPendingFileName = '';
var refOutfitPreviewPayload = null;
var refImageDataUrlCache = new Map();
var REF_CAT_LABEL_MAP = {
  character: '🧑 人物',
  outfit: '👗 服饰',
  scene: '🏞️ 场景',
  prop: '🎒 道具',
};

setConsolePage(location.hash.slice(1) || 'overview', { updateHash: false });
loadOnboardingConfig().then(() => {
  if (!location.hash && !obAutoRedirectDone) {
    obAutoRedirectDone = true;
    const hasOwnerOrGroup = Boolean(document.getElementById('obOwnerQQ').value.trim()) || Boolean(document.getElementById('obAllowGroups').value.trim());
    if (!hasOwnerOrGroup) {
      setConsolePage('onboarding', { updateHash: false });
    }
  }
});
async function runPeriodicConsolePoll() {
  if (document.hidden || pollBusy) return;
  pollBusy = true;
  try {
    const tasks = [refresh()];
    if (currentConsolePage === 'overview' && typeof refreshOverviewLivePreview === 'function') {
      tasks.push(refreshOverviewLivePreview());
    }
    if (currentConsolePage === 'overview' || currentConsolePage === 'live' || (typeof window.isBlueprintSubViewActive === 'function' && window.isBlueprintSubViewActive('sessions'))) {
      tasks.push(refreshSessions({ lightweight: true }));
    }
    if ((typeof window.isBlueprintSubViewActive === 'function' ? window.isBlueprintSubViewActive('slang') : currentConsolePage === 'slang') && typeof refreshSlang === 'function') {
      tasks.push(refreshSlang());
    }
    if (currentConsolePage === 'persona') tasks.push(refreshRoles());
    if ((typeof window.isBlueprintSubViewActive === 'function' ? window.isBlueprintSubViewActive('bilibili') : currentConsolePage === 'bilibili') && typeof refreshBiliAdmin === 'function') tasks.push(refreshBiliAdmin({ fillForm: false }));
    await Promise.allSettled(tasks);
  } finally {
    pollBusy = false;
  }
}
document.getElementById('refreshRolesBtn')?.addEventListener('click', async () => {
  await refreshRoles({ force: true });
  showConsoleToast('已刷新人格角色卡列表');
});

  const __pub = { upgradeLgGlassSliders, setLgSliderPct, syncWakeSliderLabels, collectSmartChimeFormPayload, fillSmartChimeForm, applySavedWhitelistSnapshot, syncWlSaveBar, fetchContactsQuietly, runPeriodicConsolePoll };
  const __live = [
    ['biliFormLoaded', () => biliFormLoaded, (v) => { biliFormLoaded = v; }],
    ['biliActiveQrId', () => biliActiveQrId, (v) => { biliActiveQrId = v; }],
    ['biliQrPollTimer', () => biliQrPollTimer, (v) => { biliQrPollTimer = v; }],
    ['smListReqSeq', () => smListReqSeq, (v) => { smListReqSeq = v; }],
    ['stickerMgrPage', () => stickerMgrPage, (v) => { stickerMgrPage = v; }],
    ['stickerMgrReqSeq', () => stickerMgrReqSeq, (v) => { stickerMgrReqSeq = v; }],
    ['stickerMgrLastData', () => stickerMgrLastData, (v) => { stickerMgrLastData = v; }],
    ['stickerMgrSelectedIds', () => stickerMgrSelectedIds, (v) => { stickerMgrSelectedIds = v; }],
    ['stickerMgrQueryTimer', () => stickerMgrQueryTimer, (v) => { stickerMgrQueryTimer = v; }],
    ['stickerDataUrlCache', () => stickerDataUrlCache, (v) => { stickerDataUrlCache = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'updater-shared');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('updater-shared', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
