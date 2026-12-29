/* eslint-disable no-undef */
/**
 * 桌宠 5 手势触感解码器 (public/pet/tactile-gestures.js)
 * 识别左键在 Live2D 人物上的 5 种手势：
 * - tap（轻戳）
 * - multi_tap（连戳，280ms 内连续点击合并）
 * - hold（长按贴贴，>= 460ms 且位移 < 16px）
 * - pat_rub（抚摸揉搓，连续移动且带换向或柔缓曲线滑动，计算速度与温柔度）
 * - drag_pull（直向拉扯，松手后触发弹性回弹）
 */
(function initTactileGesturesModule(globalObj) {
  'use strict';

  const MULTI_TAP_WINDOW_MS = 280;
  const MULTI_TAP_DIST_PX = 48;
  const HOLD_THRESHOLD_MS = 460;
  const HOLD_MOVE_LIMIT_PX = 16;
  const PULL_START_PX = 42;
  const RUB_SEGMENT_FLUSH_MS = 1500;

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function computeRubGentleness(avgSpeedPxPerSec) {
    // 60 ~ 420 px/s 视为舒适温柔抚摸；过快搓动判定为偏重急促
    if (avgSpeedPxPerSec <= 420) return 0.88;
    if (avgSpeedPxPerSec <= 750) return clamp(0.88 - ((avgSpeedPxPerSec - 420) / 330) * 0.42, 0.46, 0.88);
    return clamp(0.46 - ((avgSpeedPxPerSec - 750) / 700) * 0.3, 0.16, 0.46);
  }

  function createGestureDecoder({
    onGesture = () => {},
    onLiveTick = () => {},
    onPullMove = () => {},
    onPullEnd = () => {},
  } = {}) {
    let active = null;
    let holdTimer = null;
    let rubTimer = null;
    let tapTimer = null;
    let pendingTap = null;

    function clearHoldTimer() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    }

    function clearRubTimer() {
      if (rubTimer) { clearInterval(rubTimer); rubTimer = null; }
    }

    function clearTapTimer() {
      if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
    }

    function flushPendingTap() {
      clearTapTimer();
      if (!pendingTap) return;
      const t = pendingTap;
      pendingTap = null;
      const isMulti = t.tapCount >= 2;
      const gentleness = isMulti
        ? clamp(0.75 - Math.min(t.tapCount - 1, 5) * 0.11, 0.25, 0.72)
        : 0.78;
      onGesture({
        hit: t.hit,
        gesture: isMulti ? 'multi_tap' : 'tap',
        tapCount: t.tapCount,
        durationMs: t.durationMs,
        intensity: isMulti ? clamp(0.95 + (t.tapCount - 1) * 0.16, 1.0, 1.75) : 0.9,
        gentleness,
        pullDx: 0,
        pullDy: 0,
      });
    }

    function emitRubChunk(state, isFinal = false) {
      if (!state || state.rubPathLen < 12) return;
      const now = performance.now();
      const segDur = Math.max(120, now - state.rubChunkStartedAt);
      const speed = (state.rubPathLen / segDur) * 1000;
      const gentleness = computeRubGentleness(speed);
      const intensity = clamp(0.8 + state.rubPathLen / 260, 0.8, 1.65);
      onGesture({
        hit: state.hit,
        gesture: 'pat_rub',
        tapCount: 1,
        durationMs: Math.round(segDur),
        intensity: Number(intensity.toFixed(2)),
        gentleness: Number(gentleness.toFixed(2)),
        pullDx: 0,
        pullDy: 0,
      });
      state.rubPathLen = 0;
      state.rubChunkStartedAt = now;
      if (!isFinal) {
        onLiveTick({ hit: state.hit, gesture: 'pat_rub', gentleness });
      }
    }

    function pointerDown(x, y, hit) {
      cancel();
      const now = performance.now();
      active = {
        startX: x,
        startY: y,
        lastX: x,
        lastY: y,
        lastVx: 0,
        lastVy: 0,
        startAt: now,
        maxDist: 0,
        totalPath: 0,
        reversals: 0,
        rubPathLen: 0,
        rubChunkStartedAt: now,
        mode: 'pending', // pending | hold | pat_rub | drag_pull
        hit: hit || { partId: '', partName: '', zone: 'waist_skirt', drawable: '' },
        lastLiveAt: now,
      };
      holdTimer = setTimeout(() => {
        if (!active || active.mode !== 'pending') return;
        if (active.maxDist < HOLD_MOVE_LIMIT_PX) {
          active.mode = 'hold';
          active.lastLiveAt = performance.now();
          onLiveTick({ hit: active.hit, gesture: 'hold', gentleness: 0.86 });
        }
      }, HOLD_THRESHOLD_MS);
    }

    function pointerMove(x, y) {
      if (!active) return;
      const now = performance.now();
      const vx = x - active.lastX;
      const vy = y - active.lastY;
      const step = Math.hypot(vx, vy);
      if (step < 1.5) return;

      const dx = x - active.startX;
      const dy = y - active.startY;
      const dist = Math.hypot(dx, dy);
      active.maxDist = Math.max(active.maxDist, dist);
      active.totalPath += step;

      // 方向反向判定（用于区分来回抚摸揉搓 vs 直向拉扯）
      if (Math.hypot(active.lastVx, active.lastVy) >= 1.5) {
        const dot = active.lastVx * vx + active.lastVy * vy;
        if (dot < -2.0) active.reversals += 1;
      }
      active.lastVx = vx;
      active.lastVy = vy;
      active.lastX = x;
      active.lastY = y;

      if (active.mode === 'pending' || active.mode === 'hold') {
        if (active.reversals >= 1 && active.totalPath >= 24) {
          clearHoldTimer();
          active.mode = 'pat_rub';
          active.rubPathLen = active.totalPath;
          active.rubChunkStartedAt = active.startAt;
          onLiveTick({ hit: active.hit, gesture: 'pat_rub', gentleness: 0.85 });
          clearRubTimer();
          rubTimer = setInterval(() => {
            if (active && active.mode === 'pat_rub') emitRubChunk(active, false);
          }, RUB_SEGMENT_FLUSH_MS);
        } else if (dist >= PULL_START_PX) {
          clearHoldTimer();
          active.mode = 'drag_pull';
          onPullMove(dx, dy, active.hit);
        }
        return;
      }

      if (active.mode === 'pat_rub') {
        active.rubPathLen += step;
        if (now - active.lastLiveAt >= 420) {
          active.lastLiveAt = now;
          onLiveTick({ hit: active.hit, gesture: 'pat_rub', gentleness: computeRubGentleness((active.rubPathLen / Math.max(120, now - active.rubChunkStartedAt)) * 1000) });
        }
      } else if (active.mode === 'drag_pull') {
        // 拉扯途中突然大幅来回晃动也自然转为抚摸揉搓
        if (active.reversals >= 3) {
          onPullEnd();
          active.mode = 'pat_rub';
          active.rubPathLen = step;
          active.rubChunkStartedAt = now;
          clearRubTimer();
          rubTimer = setInterval(() => {
            if (active && active.mode === 'pat_rub') emitRubChunk(active, false);
          }, RUB_SEGMENT_FLUSH_MS);
        } else {
          onPullMove(dx, dy, active.hit);
        }
      }
    }

    function pointerUp(x, y) {
      clearHoldTimer();
      clearRubTimer();
      if (!active) return null;
      const st = active;
      active = null;
      const now = performance.now();
      const durationMs = Math.max(40, Math.round(now - st.startAt));
      const dx = x - st.startX;
      const dy = y - st.startY;
      const dist = Math.hypot(dx, dy);

      if (st.mode === 'drag_pull') {
        onPullEnd();
        const speed = (dist / Math.max(80, durationMs)) * 1000;
        const gentleness = clamp(0.78 - (speed / 950) * 0.6, 0.14, 0.78);
        const intensity = clamp(0.7 + dist / 160, 0.7, 1.8);
        onGesture({
          hit: st.hit,
          gesture: 'drag_pull',
          tapCount: 1,
          durationMs,
          intensity: Number(intensity.toFixed(2)),
          gentleness: Number(gentleness.toFixed(2)),
          pullDx: Math.round(dx),
          pullDy: Math.round(dy),
        });
        return 'drag_pull';
      }

      if (st.mode === 'pat_rub') {
        emitRubChunk(st, true);
        return 'pat_rub';
      }

      if (st.mode === 'hold') {
        onGesture({
          hit: st.hit,
          gesture: 'hold',
          tapCount: 1,
          durationMs,
          intensity: Number(clamp(0.85 + durationMs / 2500, 0.85, 1.65).toFixed(2)),
          gentleness: 0.88,
          pullDx: 0,
          pullDy: 0,
        });
        return 'hold';
      }

      // 短点击 -> 尝试合并连戳 (multi_tap)
      if (durationMs < 380 && dist < 16) {
        if (pendingTap
          && (now - pendingTap.lastAt) <= MULTI_TAP_WINDOW_MS
          && Math.hypot(x - pendingTap.x, y - pendingTap.y) <= MULTI_TAP_DIST_PX
          && pendingTap.hit?.partId === st.hit?.partId) {
          pendingTap.tapCount += 1;
          pendingTap.lastAt = now;
          pendingTap.durationMs += durationMs;
          pendingTap.x = x;
          pendingTap.y = y;
          clearTapTimer();
          tapTimer = setTimeout(flushPendingTap, MULTI_TAP_WINDOW_MS);
          onLiveTick({ hit: st.hit, gesture: 'multi_tap', gentleness: 0.5 });
        } else {
          flushPendingTap();
          pendingTap = { hit: st.hit, x, y, tapCount: 1, durationMs, lastAt: now };
          tapTimer = setTimeout(flushPendingTap, MULTI_TAP_WINDOW_MS);
          onLiveTick({ hit: st.hit, gesture: 'tap', gentleness: 0.78 });
        }
        return 'tap_pending';
      }

      // 中等平滑拖拽兜底为轻柔抚摸
      onGesture({
        hit: st.hit,
        gesture: 'pat_rub',
        tapCount: 1,
        durationMs,
        intensity: 0.85,
        gentleness: 0.75,
        pullDx: 0,
        pullDy: 0,
      });
      return 'pat_rub';
    }

    function cancel() {
      clearHoldTimer();
      clearRubTimer();
      if (active?.mode === 'drag_pull') onPullEnd();
      active = null;
    }

    return {
      pointerDown,
      pointerMove,
      pointerUp,
      cancel,
      destroy: () => {
        cancel();
        clearTapTimer();
        pendingTap = null;
      },
    };
  }

  globalObj.AylTactileGestures = {
    createGestureDecoder,
  };
})(window);
