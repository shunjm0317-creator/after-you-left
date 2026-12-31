/* eslint-disable no-undef */
/**
 * 你离开后的世界 · 虚拟主播（VTS）透明 Live2D 舞台渲染器 (public/pet/pet-stage.js)
 * M1-VTS 升级版：
 * - 接入 AylVtuberDriver 参数流水线（呼吸/多频头身微晃/有机眨眼/留三成底噪指针跟随/常驻外观叠加/情绪微表情/口型）
 * - 接入 AylPetHitTest 2D 离屏画布快照穿透 + 2 帧滞回（根治遮罩 FBO 穿透乱闪）
 * - 实时 Drawable 网格 + 重心坐标贴图 Alpha 部件命中（自动匹配 cdi3 中文部件名与 7 语义部位）
 * - 兼容有 Motions 的旧型模型与纯 VTS 无 Motions 皮套
 */
(function initPetStage() {
  'use strict';

  const canvas = document.getElementById('petCanvas');
  const dragHandle = document.getElementById('petDragHandle');
  const subtitleEl = document.getElementById('petSubtitleBubble');
  const chatBarEl = document.getElementById('petChatBar');
  const chatInputEl = document.getElementById('petChatInput');
  const micBtnEl = document.getElementById('petMicBtn');
  const toastEl = document.getElementById('petToast');
  const desktopBridge = window.hagemiDesktop || null;
  const searchParams = new URLSearchParams(window.location.search);
  const urlToken = searchParams.get('token') || '';
  const isChatWindowMode = searchParams.get('mode') === 'chat';

  if (isChatWindowMode) {
    document.body.classList.add('is-chat-window');
    if (chatBarEl) chatBarEl.hidden = false;
    const chatApiHeaders = (isJson = false) => {
      const h = {};
      if (urlToken) h['x-console-token'] = urlToken;
      if (isJson) h['content-type'] = 'application/json';
      return h;
    };
    const sendChatInput = async (payload) => {
      try {
        await fetch('/api/pet/input', {
          method: 'POST',
          headers: chatApiHeaders(true),
          credentials: 'same-origin',
          body: JSON.stringify(payload),
        });
      } catch {}
    };
    let winMicRec = false;
    let winDragActive = false;
    let winDragOrigin = { x: 0, y: 0 };

    const focusInputNow = () => {
      try {
        window.focus();
        chatInputEl?.focus?.();
      } catch {}
    };

    const finishWinMic = async () => {
      const audio = window.AylPetAudio;
      if (!audio || !winMicRec) return;
      winMicRec = false;
      desktopBridge?.chatSetRecording?.(false);
      micBtnEl?.classList.remove('is-recording');
      void audio.playMicStopChime();
      const rec = await audio.stopMicRecording();
      if (rec?.ok && rec.audioBase64) {
        desktopBridge?.chatClose?.();
        void sendChatInput({
          audioBase64: rec.audioBase64,
          mimeType: rec.mimeType || 'audio/wav',
          durationMs: rec.durationMs || 0,
          source: 'pet_chat_bar_mic',
        });
      }
    };

    desktopBridge?.onChatOpen?.(() => {
      if (chatInputEl) chatInputEl.value = '';
      focusInputNow();
      requestAnimationFrame(focusInputNow);
      setTimeout(focusInputNow, 60);
    });
    window.addEventListener('focus', focusInputNow);
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    chatBarEl?.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        winDragActive = true;
        winDragOrigin = { x: e.screenX, y: e.screenY };
        chatBarEl.classList.add('is-dragging');
        try { chatBarEl.setPointerCapture(e.pointerId); } catch {}
        e.preventDefault();
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!winDragActive) return;
      desktopBridge?.chatDrag?.({ dx: e.screenX - winDragOrigin.x, dy: e.screenY - winDragOrigin.y });
    });
    const endWinDrag = () => {
      if (!winDragActive) return;
      winDragActive = false;
      chatBarEl?.classList.remove('is-dragging');
      desktopBridge?.chatDragEnd?.();
      focusInputNow();
    };
    window.addEventListener('pointerup', endWinDrag);
    window.addEventListener('pointercancel', endWinDrag);

    chatBarEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = String(chatInputEl?.value || '').trim();
      if (chatInputEl) chatInputEl.value = '';
      desktopBridge?.chatClose?.();
      if (text) void sendChatInput({ text, source: 'pet_chat_bar' });
    });
    chatInputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (chatInputEl) chatInputEl.value = '';
        desktopBridge?.chatClose?.();
      }
    });
    micBtnEl?.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const audio = window.AylPetAudio;
      if (!audio) return;
      if (!winMicRec) {
        try {
          const res = await audio.startMicRecording({
            maxDurationMs: 60_000,
            onAutoStop: () => { void finishWinMic(); },
          });
          if (res?.ok) {
            winMicRec = true;
            desktopBridge?.chatSetRecording?.(true);
            micBtnEl.classList.add('is-recording');
            void audio.playMicStartChime();
          }
        } catch {}
      } else {
        await finishWinMic();
      }
    });
    return;
  }

  const DEFAULT_CFG = {
    enabled: true,
    activeModelId: '',
    scale: 1.0,
    anchorX: 0.84,
    anchorY: 0.98,
    chatBarX: 0.5,
    chatBarY: 0.86,
    mouseBackMode: 'hold',
    mouseFollow: true,
    mouseFollowStrength: 0.7,
    idleLoop: true,
    idleIndex: 0,
    maxFps: 60,
    idleFps: 24,
    alwaysOnTop: true,
    stickyExpressions: [],
    stickyByModel: {},
  };

  let config = { ...DEFAULT_CFG };
  let models = [];
  let activeModelMeta = null;
  let loadedModelId = '';
  let loadingToken = 0;

  let pixiApp = null;
  let model = null;
  let driver = null;
  let alphaProbe = null;
  let partHitTester = null;
  let gestureDecoder = null;
  let screenDiffer = null;
  let latestTactileState = null;
  let latestEcoState = null;
  let screenWatchCfg = { enabled: false, autoPlayOnGameOrFullscreen: true, captureIntervalMs: 8000, diffThreshold: 0.085, fullscreenLowFps: true, fullscreenEdgeDock: true };
  let screenPrivacyBlocked = false;
  let screenPlayModeActive = false;
  let screenEffectiveWatchActive = false;
  let lastForegroundProcKey = '';
  let fullscreenActive = false;
  let screenCaptureTimer = null;
  let processBufferTimer = null;
  let activeCaptureLoopKey = '';
  let screenCaptureBusy = false;
  const recentProcessFrames = [];
  let lastShiverTouchAt = 0;
  const partOverridesByModel = new Map();
  const customRegionsByModel = new Map();
  let lastTickAt = performance.now();

  let lastCursor = { x: -1, y: -1 };
  let lastActiveAt = performance.now();
  let isInteractive = false;
  let isDragging = false;
  let dragStartCursor = { x: 0, y: 0 };
  let dragStartAnchor = { x: 0.84, y: 0.98 };
  let isDraggingChatBar = false;
  let chatBarDragStartCursor = { x: 0, y: 0 };
  let chatBarDragStartPos = { x: 0.5, y: 0.86 };
  let dragPointerDown = false;
  let dragMoved = false;
  let dragButton = -1;

  let lipSyncActive = false;
  let lipSyncAnalyser = null;
  let lipSyncData = null;
  let lipSyncAudioCtx = null;
  let petSpeakingAudio = false;
  let chatBarOpen = false;
  let chatBarOpenedAt = 0;
  let chatBarMicRecording = false;
  let silentBackMicRecording = false;
  let backBtnHeld = false;
  let backMicStarting = false;
  let backHoldArmTimer = null;
  let lastBackMicActionAt = 0;
  const BACK_HOLD_ARM_MS = 220;
  const BACK_MIN_SPEECH_MS = 350;
  const BACK_DEBOUNCE_MS = 400;
  let subtitleTimer = null;
  let regionPreviewEl = null;
  let regionPreviewTimer = null;

  let lastHitArea = '';
  let lastHitMotion = '';
  let lastHitPartId = '';
  let lastHitPartName = '';
  let lastHitZone = '';
  let lastHitDrawable = '';

  let saveConfigTimer = null;
  let toastTimer = null;
  let frameCounter = 0;
  let lastFpsAt = performance.now();
  let measuredFps = 0;
  let currentFpsCap = 60;
  let eventSource = null;

  function apiHeaders(isJson = false) {
    const h = {};
    if (urlToken) h['x-console-token'] = urlToken;
    if (isJson) h['content-type'] = 'application/json';
    return h;
  }

  async function apiFetch(urlPath, method = 'GET', body = null) {
    const opts = { method, headers: apiHeaders(body !== null), credentials: 'same-origin' };
    if (body !== null) opts.body = JSON.stringify(body);
    const res = await fetch(urlPath, opts);
    return res.json();
  }

  function showToast(msg, durationMs = 2600) {
    if (!toastEl) return;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastEl.textContent = String(msg || '');
    toastEl.hidden = !msg;
    if (msg && durationMs > 0) {
      toastTimer = setTimeout(() => {
        toastEl.hidden = true;
      }, durationMs);
    }
  }

  function setInteractiveState(next) {
    const flag = Boolean(next);
    if (flag === isInteractive) return;
    isInteractive = flag;
    if (desktopBridge?.setInteractive) desktopBridge.setInteractive(flag);
  }

  function updateFpsGovernor(now) {
    if (!pixiApp) return;
    const idleElapsed = now - lastActiveAt;
    const fsThrottle = fullscreenActive && screenWatchCfg.fullscreenLowFps && !isDragging && !petSpeakingAudio && !chatBarOpen;
    const targetCap = (!fsThrottle && (isDragging || lipSyncActive || petSpeakingAudio || chatBarOpen || idleElapsed < 10_000))
      ? Math.max(15, Number(config.maxFps) || 60)
      : Math.max(8, Number(config.idleFps) || 24);
    if (targetCap !== currentFpsCap) {
      currentFpsCap = targetCap;
      pixiApp.ticker.maxFPS = targetCap;
    }
  }

  function scheduleSaveConfig(patch) {
    config = { ...config, ...patch };
    if (saveConfigTimer) clearTimeout(saveConfigTimer);
    saveConfigTimer = setTimeout(() => {
      saveConfigTimer = null;
      apiFetch('/api/pet/config', 'POST', patch).catch(() => {});
    }, 300);
  }

  function reportTelemetry(extra = {}) {
    apiFetch('/api/pet/telemetry', 'POST', {
      ready: Boolean(model && loadedModelId),
      loadedModelId,
      fps: measuredFps,
      effectiveFpsCap: currentFpsCap,
      mouthParam: driver?.mouthParamId || '',
      hasBreath: Boolean(driver?.hasBreath),
      lastHitArea,
      lastHitMotion,
      lastHitPartId,
      lastHitPartName,
      lastHitZone,
      lastHitDrawable,
      activeStickies: driver ? driver.getActiveStickies() : [],
      activeEmotion: driver ? driver.getActiveEmotionName() : '',
      interactive: isInteractive,
      ...extra,
    }).catch(() => {});
  }

  function layoutModel() {
    if (!model || !pixiApp) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const natW = Math.max(1, model.internalModel?.originalWidth || model.width || 1000);
    const natH = Math.max(1, model.internalModel?.originalHeight || model.height || 1000);
    const baseFitH = h * 0.78;
    const baseFitW = w * 0.45;
    const baseScale = Math.min(baseFitH / natH, baseFitW / natW);
    const finalScale = baseScale * Math.max(0.25, Math.min(1.8, Number(config.scale) || 1.0));
    model.scale.set(finalScale);
    model.anchor.set(0.5, 1.0);
    let drawAnchorX = Math.max(0.05, Math.min(0.98, Number(config.anchorX) || 0.84));
    if (fullscreenActive && screenWatchCfg.fullscreenEdgeDock && !isDragging) {
      drawAnchorX = drawAnchorX >= 0.5 ? Math.max(drawAnchorX, 0.90) : Math.min(drawAnchorX, 0.10);
    }
    model.x = w * drawAnchorX;
    model.y = h * Math.max(0.08, Math.min(1.0, Number(config.anchorY) || 0.98));
    alphaProbe?.invalidate?.();
    updateDragHandlePosition();
  }

  function updateDragHandlePosition() {
    if (!dragHandle || !model) {
      dragHandle?.classList.remove('is-visible');
      return;
    }
    const b = model.getBounds();
    const cx = Math.max(48, Math.min(window.innerWidth - 48, b.x + b.width * 0.5));
    const cy = Math.max(16, Math.min(window.innerHeight - 18, b.y + b.height - 14));
    dragHandle.style.left = `${cx}px`;
    dragHandle.style.top = `${cy}px`;
    positionFloatingWidgets(b);
  }

  function positionFloatingWidgets(bounds = null) {
    const b = bounds || (model ? model.getBounds() : null);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (subtitleEl) {
      const sx = b ? Math.max(180, Math.min(w - 24, b.x + b.width * 0.14)) : Math.min(w - 24, w * 0.72);
      const sy = b ? Math.max(56, Math.min(h - 140, b.y + b.height * 0.28)) : h * 0.35;
      subtitleEl.style.left = `${sx}px`;
      subtitleEl.style.top = `${sy}px`;
    }
    if (chatBarEl) {
      const rawCx = (Number(config.chatBarX) || 0.5) * w;
      const rawCy = (Number(config.chatBarY) || 0.86) * h;
      const halfW = Math.min(180, w * 0.42);
      const cx = Math.max(halfW, Math.min(w - halfW, rawCx));
      const cy = Math.max(32, Math.min(h - 32, rawCy));
      chatBarEl.style.left = `${cx}px`;
      chatBarEl.style.top = `${cy}px`;
    }
    desktopBridge?.setChatAnchor?.({ x: Number(config.chatBarX) || 0.5, y: Number(config.chatBarY) || 0.86 });
  }

  function updateChatBarDrag(x, y) {
    const dx = x - chatBarDragStartCursor.x;
    const dy = y - chatBarDragStartCursor.y;
    const nextX = Math.round(Math.max(0.08, Math.min(0.92, chatBarDragStartPos.x + dx / Math.max(1, window.innerWidth))) * 1000) / 1000;
    const nextY = Math.round(Math.max(0.06, Math.min(0.95, chatBarDragStartPos.y + dy / Math.max(1, window.innerHeight))) * 1000) / 1000;
    config.chatBarX = nextX;
    config.chatBarY = nextY;
    positionFloatingWidgets();
    scheduleSaveConfig({ chatBarX: nextX, chatBarY: nextY });
    setInteractiveState(true);
  }

  function showSubtitle(text, durationMs = 6500) {
    if (!subtitleEl) return;
    if (subtitleTimer) { clearTimeout(subtitleTimer); subtitleTimer = null; }
    const clean = String(text || '').trim();
    if (!clean) {
      subtitleEl.hidden = true;
      return;
    }
    subtitleEl.textContent = clean;
    positionFloatingWidgets();
    subtitleEl.hidden = false;
    if (durationMs > 0) {
      subtitleTimer = setTimeout(() => {
        subtitleEl.hidden = true;
      }, durationMs);
    }
  }

  function scheduleSubtitleHide(delayMs = 1800) {
    if (!subtitleEl) return;
    if (subtitleTimer) { clearTimeout(subtitleTimer); subtitleTimer = null; }
    subtitleTimer = setTimeout(() => {
      subtitleEl.hidden = true;
    }, Math.max(300, Number(delayMs) || 1800));
  }

  function stopVoicePlayback() {
    window.AylPetAudio?.clearPlaybackQueue?.();
    petSpeakingAudio = false;
    driver?.setMouthInput?.(0, false);
    showSubtitle('', 0);
  }

  function previewRegionOverlay(region, durationMs = 3000) {
    if (!region || !model || !window.PIXI) return;
    const origW = model.internalModel?.originalWidth || 1;
    const origH = model.internalModel?.originalHeight || 1;
    const cx = Number(region.cx);
    const cy = Number(region.cy);
    const rx = Number(region.rx);
    const ry = Number(region.ry);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(rx > 0) || !(ry > 0)) return;
    const center = model.toGlobal(new window.PIXI.Point(cx * origW, cy * origH));
    const rightPt = model.toGlobal(new window.PIXI.Point((cx + rx) * origW, cy * origH));
    const bottomPt = model.toGlobal(new window.PIXI.Point(cx * origW, (cy + ry) * origH));
    const halfW = Math.max(12, Math.abs(rightPt.x - center.x));
    const halfH = Math.max(12, Math.abs(bottomPt.y - center.y));

    if (!regionPreviewEl) {
      regionPreviewEl = document.createElement('div');
      regionPreviewEl.style.cssText = 'position:fixed;pointer-events:none;z-index:25;border:2px dashed rgba(244,114,182,0.92);background:rgba(244,114,182,0.16);box-shadow:0 0 18px rgba(244,114,182,0.35);transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:600;text-shadow:0 1px 4px rgba(0,0,0,0.85)';
      document.body.appendChild(regionPreviewEl);
    }
    regionPreviewEl.style.left = `${center.x}px`;
    regionPreviewEl.style.top = `${center.y}px`;
    regionPreviewEl.style.width = `${halfW * 2}px`;
    regionPreviewEl.style.height = `${halfH * 2}px`;
    regionPreviewEl.style.borderRadius = region.shape === 'rect' ? '12px' : '999px';
    regionPreviewEl.textContent = String(region.label || region.id || '热区');
    regionPreviewEl.hidden = false;
    if (regionPreviewTimer) clearTimeout(regionPreviewTimer);
    regionPreviewTimer = setTimeout(() => {
      if (regionPreviewEl) regionPreviewEl.hidden = true;
    }, Math.max(800, Math.min(8000, Number(durationMs) || 3000)));
  }

  function openChatBar() {
    if (!chatBarEl) return;
    chatBarOpen = true;
    chatBarOpenedAt = performance.now();
    lastActiveAt = chatBarOpenedAt;
    positionFloatingWidgets();
    chatBarEl.hidden = false;
    setInteractiveState(true);
    if (desktopBridge?.setFocus) desktopBridge.setFocus(true);
    chatInputEl?.focus?.();
    requestAnimationFrame(() => { if (chatBarOpen) chatInputEl?.focus?.(); });
    setTimeout(() => { if (chatBarOpen) chatInputEl?.focus?.(); }, 110);
    setTimeout(() => { if (chatBarOpen) chatInputEl?.focus?.(); }, 220);
  }

  function closeChatBar() {
    if (!chatBarEl) return;
    chatBarOpen = false;
    isDraggingChatBar = false;
    chatBarEl.classList.remove('is-dragging');
    chatBarEl.hidden = true;
    if (chatInputEl) {
      chatInputEl.value = '';
      chatInputEl.blur();
    }
    if (desktopBridge?.setFocus) desktopBridge.setFocus(false);
    if (lastCursor.x >= 0 && lastCursor.y >= 0) {
      handleCursorMove(lastCursor.x, lastCursor.y);
    } else {
      setInteractiveState(false);
    }
  }

  async function postPetInput(payload) {
    try {
      const res = await apiFetch('/api/pet/input', 'POST', payload);
      if (!res?.ok) showToast(res?.error || '发送失败', 2800);
      return res;
    } catch (err) {
      showToast(`发送失败：${err?.message || err}`, 2800);
      return { ok: false };
    }
  }

  async function finishChatBarMic() {
    const audio = window.AylPetAudio;
    if (!audio || !chatBarMicRecording) return;
    chatBarMicRecording = false;
    micBtnEl?.classList.remove('is-recording');
    void audio.playMicStopChime();
    const rec = await audio.stopMicRecording();
    if (rec?.ok && rec.audioBase64) {
      closeChatBar();
      void postPetInput({
        audioBase64: rec.audioBase64,
        mimeType: rec.mimeType || 'audio/wav',
        durationMs: rec.durationMs || 0,
        source: 'pet_chat_bar_mic',
      });
    }
  }

  async function toggleChatBarMic() {
    const audio = window.AylPetAudio;
    if (!audio) return;
    if (silentBackMicRecording) return;
    if (!chatBarMicRecording) {
      try {
        const res = await audio.startMicRecording({
          maxDurationMs: 60_000,
          onAutoStop: () => { void finishChatBarMic(); },
        });
        if (res?.ok) {
          chatBarMicRecording = true;
          micBtnEl?.classList.add('is-recording');
          void audio.playMicStartChime();
        }
      } catch (err) {
        showToast(`麦克风不可用：${err?.message || err}`, 3000);
      }
      return;
    }
    await finishChatBarMic();
  }

  // 鼠标后退键：绝对零视觉提示静默开/关麦（默认长按说话松开发送 + 220ms 误触防抖 + 350ms 过短丢弃 + 60 秒自动保护）
  async function startSilentBackMic(fromHold = false) {
    const audio = window.AylPetAudio;
    if (!audio || audio.isRecording() || backMicStarting) return;
    backMicStarting = true;
    try {
      const res = await audio.startMicRecording({
        maxDurationMs: 60_000,
        onAutoStop: () => { void stopSilentBackMic(); },
      });
      if (res?.ok) {
        if (fromHold && !backBtnHeld) {
          // 麦克风初始化期间已经松手，静默收起不发送
          await audio.stopMicRecording();
          lastBackMicActionAt = performance.now();
          return;
        }
        silentBackMicRecording = true;
        void audio.playMicStartChime();
        // 开麦瞬间在内存留一帧过程底片（0 网络 0 Token），松手时与最新画面拼成过程图
        void captureMemoryOnlyFrame();
      }
    } catch {} finally {
      backMicStarting = false;
    }
  }

  async function stopSilentBackMic() {
    const audio = window.AylPetAudio;
    if (!audio || !audio.isRecording()) return;
    const wasChatBar = chatBarMicRecording;
    silentBackMicRecording = false;
    chatBarMicRecording = false;
    lastBackMicActionAt = performance.now();
    if (wasChatBar) micBtnEl?.classList.remove('is-recording');
    void audio.playMicStopChime();
    const rec = await audio.stopMicRecording();
    if (rec?.ok && rec.audioBase64 && (Number(rec.durationMs) || 0) >= BACK_MIN_SPEECH_MS) {
      void postPetInput({
        audioBase64: rec.audioBase64,
        mimeType: rec.mimeType || 'audio/wav',
        durationMs: rec.durationMs || 0,
        source: wasChatBar ? 'pet_chat_bar_mic' : 'pet_mic_back',
      });
    }
  }

  async function toggleSilentBackMic() {
    const audio = window.AylPetAudio;
    if (!audio || backMicStarting) return;
    const now = performance.now();
    if (now - lastBackMicActionAt < BACK_DEBOUNCE_MS) return;
    lastBackMicActionAt = now;
    if (!audio.isRecording()) await startSilentBackMic(false);
    else await stopSilentBackMic();
  }

  function isOverDragHandle(x, y) {
    if (!dragHandle || !dragHandle.classList.contains('is-visible')) return false;
    const r = dragHandle.getBoundingClientRect();
    return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
  }

  function applyBeforeModelUpdate() {
    if (!model) return;
    const now = performance.now();
    const dtMs = now - lastTickAt;
    lastTickAt = now;

    frameCounter += 1;
    if (now - lastFpsAt >= 1000) {
      measuredFps = Math.round((frameCounter * 1000) / (now - lastFpsAt));
      frameCounter = 0;
      lastFpsAt = now;
      updateFpsGovernor(now);
    }

    if (!driver) return;
    driver.idle = config.idleLoop !== false;
    driver.pointerStrength = Math.max(0, Math.min(1.5, Number(config.mouseFollowStrength) || 0.7));

    if (config.mouseFollow && lastCursor.x >= 0 && lastCursor.y >= 0) {
      const b = model.getBounds();
      const headX = b.x + b.width * 0.5;
      const headY = b.y + b.height * 0.25;
      const nx = Math.max(-1, Math.min(1, (lastCursor.x - headX) / Math.max(220, window.innerWidth * 0.42)));
      const ny = Math.max(-1, Math.min(1, (headY - lastCursor.y) / Math.max(220, window.innerHeight * 0.42)));
      driver.pointer = { x: nx, y: ny };
    } else {
      driver.pointer = null;
    }

    if (lipSyncActive && lipSyncAnalyser && lipSyncData) {
      lipSyncAnalyser.getByteTimeDomainData(lipSyncData);
      let sumSq = 0;
      for (let i = 0; i < lipSyncData.length; i += 1) {
        const v = (lipSyncData[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / lipSyncData.length);
      const openVal = Math.max(0, Math.min(1, (rms - 0.014) * 9.0));
      driver.setMouthInput(openVal, true);
    } else if (!petSpeakingAudio) {
      driver.setMouthInput(0, false);
    }

    driver.tick(dtMs);
  }

  function boostClippingMask(live2dModel) {
    let tries = 0;
    const step = () => {
      if (model !== live2dModel) return;
      const cm = live2dModel?.internalModel?.renderer?._clippingManager;
      if (cm && typeof cm.setClippingMaskBufferSize === 'function') {
        if (cm.getClippingMaskBufferSize() < 2048) {
          cm.setClippingMaskBufferSize(2048);
          cm._maskTexture = null;
          cm._colorBuffer = null;
          cm._currentFrameNo = 0;
        }
        return;
      }
      if (tries++ < 180) requestAnimationFrame(step);
    };
    step();
  }

  function disposeCurrentModel() {
    if (!model) return;
    const prev = model;
    model = null;
    driver = null;
    partHitTester?.resetCache?.();
    alphaProbe?.resetHysteresis?.();
    try { prev.internalModel?.off?.('beforeModelUpdate', applyBeforeModelUpdate); } catch {}
    try { pixiApp?.stage?.removeChild?.(prev); } catch {}
    try { prev.destroy({ children: true, texture: true, baseTexture: true }); } catch {}
    try { window.PIXI?.utils?.clearTextureCache?.(); } catch {}
    updateDragHandlePosition();
  }

  function playModelMotion(group, indexOrName = null, priority = 2, durationMs = 0) {
    if (!model) return false;
    let rawGroup = String(group || '').trim();
    if (!rawGroup || rawGroup.toLowerCase() === 'empty') return false;
    let targetNameOrIdx = indexOrName;
    if (rawGroup.includes(':')) {
      const [g, rest] = rawGroup.split(':', 2);
      rawGroup = g.trim();
      if (targetNameOrIdx === null || targetNameOrIdx === undefined) targetNameOrIdx = rest.trim();
    }
    const defs = model.internalModel?.settings?.motions;
    if (!defs || typeof defs !== 'object') return false;
    const foundGroup = Object.keys(defs).find((k) => k.toLowerCase() === rawGroup.toLowerCase());
    if (!foundGroup || !Array.isArray(defs[foundGroup]) || defs[foundGroup].length === 0) return false;

    let idx = 0;
    if (typeof targetNameOrIdx === 'number' && Number.isFinite(targetNameOrIdx)) {
      idx = Math.max(0, Math.min(defs[foundGroup].length - 1, Math.floor(targetNameOrIdx)));
    } else if (typeof targetNameOrIdx === 'string' && targetNameOrIdx) {
      const byName = defs[foundGroup].findIndex((m) => String(m?.Name || '').toLowerCase() === targetNameOrIdx.toLowerCase());
      idx = byName >= 0 ? byName : 0;
    } else if (foundGroup === 'Idle') {
      idx = Math.max(0, Math.min(defs[foundGroup].length - 1, Number(config.idleIndex) || 0));
    }
    try {
      if (foundGroup.toLowerCase() !== 'idle' && driver?.setMotionYield) {
        const metaAct = (activeModelMeta?.vtsActions || []).find((a) => a.group === foundGroup && a.index === idx);
        const yieldMs = Math.max(1000, Number(durationMs) || Number(metaAct?.durationMs) || 3000);
        driver.setMotionYield(yieldMs + 200);
      }
      model.motion(foundGroup, idx, priority);
      lastActiveAt = performance.now();
      return true;
    } catch {
      return false;
    }
  }

  function lockIdleMotionIfPresent() {
    if (!model || !config.idleLoop) return;
    const defs = model.internalModel?.settings?.motions;
    if (defs && Array.isArray(defs.Idle) && defs.Idle.length > 0) {
      playModelMotion('Idle', Number(config.idleIndex) || 0, 1);
    }
  }

  async function loadModelById(modelId) {
    const metaEntry = models.find((m) => m.id === modelId) || models[0] || null;
    if (!metaEntry) {
      disposeCurrentModel();
      loadedModelId = '';
      showToast('未检测到可用 Live2D 模型，请检查 pet-models 目录', 0);
      reportTelemetry({ ready: false, loadedModelId: '' });
      return;
    }
    const myToken = ++loadingToken;
    showToast(`正在唤醒 ${metaEntry.name}…`, 0);
    disposeCurrentModel();

    try {
      if (!window.PIXI?.live2d?.Live2DModel || !window.Live2DCubismCore || !window.AylVtuberDriver) {
        throw new Error('Live2D 核心驱动未就绪');
      }
      // 先并行拉取 VTS 部件中文名/表情参数元数据 + 加载模型
      const [detailMetaRes, nextModel] = await Promise.all([
        metaEntry.metaUrl ? apiFetch(metaEntry.metaUrl).catch(() => null) : Promise.resolve(null),
        window.PIXI.live2d.Live2DModel.from(metaEntry.modelUrl, {
          autoInteract: false,
          autoUpdate: true,
          motionPreload: 'NONE',
        }),
      ]);
      if (myToken !== loadingToken) {
        try { nextModel.destroy({ children: true, texture: true, baseTexture: true }); } catch {}
        return;
      }

      activeModelMeta = detailMetaRes?.ok && detailMetaRes.meta ? detailMetaRes.meta : {
        modelId: metaEntry.id,
        partNames: {},
        paramNames: {},
        partZoneMap: {},
        expressions: metaEntry.expressions || [],
      };
      activeModelMeta.partOverrides = partOverridesByModel.get(metaEntry.id) || {};
      activeModelMeta.customRegions = customRegionsByModel.get(metaEntry.id) || [];
      model = nextModel;
      loadedModelId = metaEntry.id;

      // 接管默认冲突控制器，保留 author physics3.json 物理计算
      model.internalModel.eyeBlink = undefined;
      model.internalModel.breath = undefined;
      model.internalModel.updateFocus = () => {};

      const mm = model.internalModel?.motionManager;
      if (mm && typeof mm.startRandomMotion === 'function') {
        mm.startRandomMotion = (group, priority) => {
          if (group === mm.groups?.idle) {
            if (!config.idleLoop) return Promise.resolve(false);
            const idx = Number(config.idleIndex) || 0;
            return mm.startMotion(group, idx, priority);
          }
          return mm.startMotion(group, 0, priority);
        };
      }

      driver = new window.AylVtuberDriver.VtuberDriver(model.internalModel.coreModel, activeModelMeta);
      const savedStickies = Array.isArray(config.stickyExpressions) ? config.stickyExpressions : [];
      driver.syncStickies(savedStickies);
      if (latestTactileState) {
        driver.setSensoryState({
          ...latestTactileState.metrics,
          stage: latestTactileState.stage?.level || 0,
          moodKey: latestTactileState.mood?.key || 'calm',
        });
      }
      if (latestEcoState) driver.setEcoState(latestEcoState);
      apiFetch(`/api/pet/tactile/state?modelId=${encodeURIComponent(metaEntry.id)}`, 'GET').then((res) => {
        if (res?.ok && res.tactile) {
          latestTactileState = res.tactile;
          if (res.tactile.profile?.parts) {
            partOverridesByModel.set(metaEntry.id, res.tactile.profile.parts);
            if (loadedModelId === metaEntry.id && activeModelMeta) {
              activeModelMeta.partOverrides = res.tactile.profile.parts;
            }
          }
          if (Array.isArray(res.tactile.profile?.customRegions)) {
            customRegionsByModel.set(metaEntry.id, res.tactile.profile.customRegions);
            if (loadedModelId === metaEntry.id && activeModelMeta) {
              activeModelMeta.customRegions = res.tactile.profile.customRegions;
            }
          }
          if (loadedModelId === metaEntry.id && driver) {
            driver.setSensoryState({
              ...res.tactile.metrics,
              stage: res.tactile.stage?.level || 0,
              moodKey: res.tactile.mood?.key || 'calm',
            });
          }
        }
      }).catch(() => {});

      pixiApp.stage.addChild(model);
      layoutModel();
      boostClippingMask(model);
      lastTickAt = performance.now();
      model.internalModel.on('beforeModelUpdate', applyBeforeModelUpdate);
      lockIdleMotionIfPresent();

      lastActiveAt = performance.now();
      showToast('', 0);
      reportTelemetry({ ready: true, loadedModelId: metaEntry.id });
    } catch (err) {
      if (myToken !== loadingToken) return;
      loadedModelId = '';
      showToast(`模型加载失败：${err?.message || err}`, 6000);
      reportTelemetry({ ready: false, loadedModelId: '' });
    }
  }

  async function runLipSyncSelfTest() {
    if (!model || !driver) { showToast('当前未加载模型'); return; }
    if (!driver.mouthParamId) { showToast('未探测到 ParamMouthOpenY 参数', 3500); return; }
    if (lipSyncActive) return;

    showToast('口型自检中…', 2800);
    lastActiveAt = performance.now();
    lipSyncActive = true;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!lipSyncAudioCtx) lipSyncAudioCtx = new AudioCtx();
      if (lipSyncAudioCtx.state === 'suspended') await lipSyncAudioCtx.resume();

      const ctx = lipSyncAudioCtx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const envGain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(280, now);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(3.2, now);
      lfoGain.gain.setValueAtTime(0.055, now);
      envGain.gain.setValueAtTime(0.06, now);

      lfo.connect(lfoGain);
      lfoGain.connect(envGain.gain);
      osc.connect(envGain);
      envGain.connect(analyser);
      analyser.connect(ctx.destination);

      lipSyncAnalyser = analyser;
      lipSyncData = new Uint8Array(analyser.fftSize);

      osc.start(now);
      lfo.start(now);
      osc.stop(now + 2.6);
      lfo.stop(now + 2.6);

      await new Promise((resolve) => setTimeout(resolve, 2650));
      osc.disconnect();
      lfo.disconnect();
      lfoGain.disconnect();
      envGain.disconnect();
      analyser.disconnect();
    } catch (err) {
      showToast(`口型自检异常：${err?.message || err}`, 3500);
    } finally {
      lipSyncActive = false;
      lipSyncAnalyser = null;
      lipSyncData = null;
      driver?.setMouthInput(0, false);
    }
  }

  function handleCursorMove(x, y) {
    const moved = Math.abs(x - lastCursor.x) > 1 || Math.abs(y - lastCursor.y) > 1;
    lastCursor = { x, y };
    if (moved) lastActiveAt = performance.now();

    if (isDraggingChatBar) {
      updateChatBarDrag(x, y);
      return;
    }

    if (isDragging) {
      const dx = x - dragStartCursor.x;
      const dy = y - dragStartCursor.y;
      const nextX = Math.max(0.05, Math.min(0.98, dragStartAnchor.x + dx / Math.max(1, window.innerWidth)));
      const nextY = Math.max(0.08, Math.min(1.0, dragStartAnchor.y + dy / Math.max(1, window.innerHeight)));
      scheduleSaveConfig({ anchorX: nextX, anchorY: nextY });
      layoutModel();
      setInteractiveState(true);
      return;
    }

    const overHandle = isOverDragHandle(x, y);
    const rawPixelHit = (chatBarOpen || overHandle)
      ? true
      : (alphaProbe && model ? alphaProbe.isOverPixel(x, y, model.getBounds()) : false);
    const confirmedHit = alphaProbe ? alphaProbe.evaluateWithHysteresis(rawPixelHit) : rawPixelHit;
    dragHandle?.classList.toggle('is-visible', !chatBarOpen && (confirmedHit || overHandle));
    setInteractiveState(chatBarOpen || confirmedHit || overHandle);
  }

  function probeAndReactAtPoint(clientX, clientY, triggerReaction = true) {
    if (!model || !partHitTester) return null;
    const hit = partHitTester.hitPartAt(model, clientX, clientY, activeModelMeta);
    if (hit?.ok) {
      lastHitPartId = hit.partId || '';
      lastHitPartName = hit.partName || '';
      lastHitZone = hit.zone || '';
      lastHitDrawable = hit.drawable || '';
      lastHitArea = lastHitPartName || lastHitPartId || lastHitZone;
      lastHitMotion = hit.drawable || '';
      if (triggerReaction && driver) {
        driver.triggerMicroReaction(hit.zone || 'waist_skirt');
      }
      reportTelemetry({ lastHitArea, lastHitMotion, lastHitPartId, lastHitPartName, lastHitZone, lastHitDrawable });
    }
    return hit;
  }

  function handlePointerDown(e) {
    lastActiveAt = performance.now();
    if (chatBarEl && chatBarEl.contains(e.target)) {
      if (e.button === 2) {
        isDraggingChatBar = true;
        chatBarDragStartCursor = { x: e.clientX, y: e.clientY };
        chatBarDragStartPos = {
          x: Number(config.chatBarX) || 0.5,
          y: Number(config.chatBarY) || 0.86,
        };
        chatBarEl.classList.add('is-dragging');
        e.preventDefault();
      }
      return;
    }
    if (e.target === dragHandle && e.button === 0) {
      isDragging = true;
      dragButton = 0;
      dragStartCursor = { x: e.clientX, y: e.clientY };
      dragStartAnchor = { x: Number(config.anchorX) || 0.84, y: Number(config.anchorY) || 0.98 };
      dragPointerDown = true;
      dragMoved = false;
      e.preventDefault();
      return;
    }
    if (!model) return;
    if (e.button === 2) {
      isDragging = true;
      dragButton = 2;
      dragStartCursor = { x: e.clientX, y: e.clientY };
      dragStartAnchor = { x: Number(config.anchorX) || 0.84, y: Number(config.anchorY) || 0.98 };
      dragPointerDown = true;
      dragMoved = false;
      e.preventDefault();
    } else if (e.button === 0) {
      dragButton = 0;
      dragPointerDown = true;
      dragMoved = false;
      dragStartCursor = { x: e.clientX, y: e.clientY };
      if (gestureDecoder) {
        const hit = probeAndReactAtPoint(e.clientX, e.clientY, false) || { partId: '', partName: '', zone: 'waist_skirt', drawable: '' };
        gestureDecoder.pointerDown(e.clientX, e.clientY, hit);
      }
    }
  }

  function handlePointerMoveLocal(e) {
    if (isDraggingChatBar) {
      updateChatBarDrag(e.clientX, e.clientY);
      return;
    }
    if (!desktopBridge) handleCursorMove(e.clientX, e.clientY);
    if (dragPointerDown && Math.hypot(e.clientX - dragStartCursor.x, e.clientY - dragStartCursor.y) > 5) {
      dragMoved = true;
    }
    if (dragPointerDown && dragButton === 0 && gestureDecoder) {
      gestureDecoder.pointerMove(e.clientX, e.clientY);
    }
  }

  function handlePointerUp(e) {
    if (isDraggingChatBar) {
      isDraggingChatBar = false;
      chatBarEl?.classList.remove('is-dragging');
      scheduleSaveConfig({ chatBarX: config.chatBarX, chatBarY: config.chatBarY });
      if (chatBarOpen) chatInputEl?.focus?.();
      return;
    }
    const wasDragging = isDragging;
    const wasLeft = dragPointerDown && dragButton === 0 && !wasDragging && e.target !== dragHandle;
    const wasLeftClick = wasLeft && !dragMoved;
    isDragging = false;
    dragPointerDown = false;
    dragButton = -1;

    if (wasLeft && gestureDecoder) {
      gestureDecoder.pointerUp(e.clientX, e.clientY);
      return;
    }
    if (wasLeftClick && e.target !== dragHandle && model) {
      const hit = probeAndReactAtPoint(e.clientX, e.clientY, true);
      // 兼容自带 Motions 的旧型模型
      if (model.internalModel?.settings?.motions && typeof model.hitTest === 'function') {
        try {
          const areas = model.hitTest(e.clientX, e.clientY);
          if (Array.isArray(areas) && areas[0]) {
            const areaName = areas[0];
            const modelInfo = models.find((m) => m.id === loadedModelId);
            const metaArea = modelInfo?.hitAreas?.find((h) => h.name === areaName || h.id === areaName);
            if (metaArea?.motion && metaArea.motion.toLowerCase() !== 'empty') {
              playModelMotion(metaArea.motion, null, 2);
            }
            if (!hit?.partName) {
              reportTelemetry({ lastHitArea: areaName, lastHitMotion: metaArea?.motion || '' });
            }
          }
        } catch {}
      }
    }
  }

  function handleWheel(e) {
    if (!model || !isInteractive) return;
    e.preventDefault();
    lastActiveAt = performance.now();
    const factor = e.deltaY < 0 ? 1.06 : 0.94;
    const nextScale = Math.max(0.25, Math.min(1.8, Math.round((Number(config.scale) || 1.0) * factor * 100) / 100));
    scheduleSaveConfig({ scale: nextScale });
    layoutModel();
  }

  function handleSseCommand(cmd) {
    if (!cmd || !cmd.action) return;
    lastActiveAt = performance.now();
    if (cmd.action === 'test_lipsync') {
      void runLipSyncSelfTest();
    } else if (cmd.action === 'play_motion') {
      const ok = playModelMotion(cmd.group, cmd.index ?? cmd.name ?? null, 2, Number(cmd.durationMs) || 0);
      if (!ok) showToast(`动作未找到：${cmd.group || ''}`, 2200);
    } else if (cmd.action === 'reset_position') {
      scheduleSaveConfig({
        anchorX: DEFAULT_CFG.anchorX,
        anchorY: DEFAULT_CFG.anchorY,
        scale: DEFAULT_CFG.scale,
        chatBarX: DEFAULT_CFG.chatBarX,
        chatBarY: DEFAULT_CFG.chatBarY,
      });
      layoutModel();
      positionFloatingWidgets();
    } else if (cmd.action === 'set_idle') {
      scheduleSaveConfig({ idleIndex: Number(cmd.index) || 0, idleLoop: true });
      lockIdleMotionIfPresent();
    } else if (cmd.action === 'toggle_sticky') {
      if (!driver || !cmd.name) return;
      const on = cmd.enabled !== undefined ? Boolean(cmd.enabled) : !driver.getActiveStickies().includes(cmd.name);
      driver.setSticky(cmd.name, on);
      const list = driver.getActiveStickies();
      scheduleSaveConfig({ stickyExpressions: list });
      reportTelemetry({ activeStickies: list });
    } else if (cmd.action === 'set_stickies') {
      if (!driver) return;
      const list = Array.isArray(cmd.names) ? cmd.names : [];
      driver.syncStickies(list);
      const activeList = driver.getActiveStickies();
      scheduleSaveConfig({ stickyExpressions: activeList });
      reportTelemetry({ activeStickies: activeList });
    } else if (cmd.action === 'trigger_emotion') {
      if (!driver || !cmd.name) return;
      driver.triggerEmotion(cmd.name, Number(cmd.durationMs) || 4500);
      reportTelemetry({ activeEmotion: driver.getActiveEmotionName() });
    } else if (cmd.action === 'clear_emotion') {
      if (!driver) return;
      driver.clearEmotion();
      reportTelemetry({ activeEmotion: '' });
    } else if (cmd.action === 'stop_audio') {
      stopVoicePlayback();
    } else if (cmd.action === 'preview_region') {
      previewRegionOverlay(cmd.region, cmd.durationMs || 3000);
    } else if (cmd.action === 'capture_screen_once') {
      void captureAndSubmitFrame(cmd.trigger || 'manual', String(cmd.note || ''));
    } else if (cmd.action === 'stop_local_win_watch') {
      try { window.hagemiDesktop?.stopWinWatch?.(); } catch {}
    } else if (cmd.action === 'probe_part_hit' && model) {
      let px;
      let py;
      if (Number.isFinite(Number(cmd.uX)) && Number.isFinite(Number(cmd.uY))) {
        const origW = model.internalModel?.originalWidth || 1;
        const origH = model.internalModel?.originalHeight || 1;
        const gp = model.toGlobal(new window.PIXI.Point(Number(cmd.uX) * origW, Number(cmd.uY) * origH));
        px = gp.x;
        py = gp.y;
      } else {
        const b = model.getBounds();
        const rx = Number.isFinite(Number(cmd.rx)) ? Number(cmd.rx) : 0.5;
        const ry = Number.isFinite(Number(cmd.ry)) ? Number(cmd.ry) : 0.25;
        px = Number.isFinite(Number(cmd.x)) ? Number(cmd.x) : (b.x + b.width * rx);
        py = Number.isFinite(Number(cmd.y)) ? Number(cmd.y) : (b.y + b.height * ry);
      }
      probeAndReactAtPoint(px, py, cmd.react === true);
    }
  }

  function connectSse() {
    if (eventSource) {
      try { eventSource.close(); } catch {}
    }
    const qs = urlToken ? `?token=${encodeURIComponent(urlToken)}` : '';
    eventSource = new EventSource(`/api/pet/stream${qs}`);

    eventSource.addEventListener('hello', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.config) config = { ...DEFAULT_CFG, ...data.config };
        if (Array.isArray(data.models)) models = data.models;
        if (data.eco) {
          latestEcoState = data.eco;
          driver?.setEcoState?.(data.eco);
        }
        if (data.screen) {
          if (data.screen.config) screenWatchCfg = { ...screenWatchCfg, ...data.screen.config };
          screenPrivacyBlocked = Boolean(data.screen.foreground?.blocked);
          screenPlayModeActive = Boolean(data.screen.playModeActive);
          screenEffectiveWatchActive = Boolean(data.screen.effectiveWatchActive ?? data.screen.config?.enabled);
          syncScreenCaptureLoop();
        }
        if (data.tactile) {
          latestTactileState = data.tactile;
          if (data.tactile.profile?.modelId && data.tactile.profile?.parts) {
            partOverridesByModel.set(data.tactile.profile.modelId, data.tactile.profile.parts);
            if (loadedModelId === data.tactile.profile.modelId && activeModelMeta) {
              activeModelMeta.partOverrides = data.tactile.profile.parts;
            }
          }
          if (data.tactile.profile?.modelId && Array.isArray(data.tactile.profile?.customRegions)) {
            customRegionsByModel.set(data.tactile.profile.modelId, data.tactile.profile.customRegions);
            if (loadedModelId === data.tactile.profile.modelId && activeModelMeta) {
              activeModelMeta.customRegions = data.tactile.profile.customRegions;
            }
          }
          if (driver) {
            driver.setSensoryState({
              ...data.tactile.metrics,
              stage: data.tactile.stage?.level || 0,
              moodKey: data.tactile.mood?.key || 'calm',
            });
          }
        }
        const wantModel = config.activeModelId || models[0]?.id || '';
        if (wantModel && wantModel !== loadedModelId) {
          void loadModelById(wantModel);
        } else {
          if (driver) driver.syncStickies(config.stickyExpressions || []);
          layoutModel();
          reportTelemetry();
        }
      } catch {}
    });

    eventSource.addEventListener('config_updated', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (!data?.config) return;
        const prevIdleIdx = config.idleIndex;
        const prevIdleLoop = config.idleLoop;
        const keepChatBarX = config.chatBarX;
        const keepChatBarY = config.chatBarY;
        config = { ...config, ...data.config };
        if (isDraggingChatBar) {
          config.chatBarX = keepChatBarX;
          config.chatBarY = keepChatBarY;
        }
        if (driver && Array.isArray(config.stickyExpressions)) {
          driver.syncStickies(config.stickyExpressions);
        }
        layoutModel();
        if (config.idleIndex !== prevIdleIdx || config.idleLoop !== prevIdleLoop) {
          if (config.idleLoop) lockIdleMotionIfPresent();
        }
      } catch {}
    });

    eventSource.addEventListener('model_switch', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data?.modelId && data.modelId !== loadedModelId) {
          void loadModelById(data.modelId);
        }
      } catch {}
    });

    eventSource.addEventListener('models_updated', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (Array.isArray(data?.models)) models = data.models;
      } catch {}
    });

    eventSource.addEventListener('command', (ev) => {
      try {
        handleSseCommand(JSON.parse(ev.data));
      } catch (err) {
        console.error('[pet-cmd-err]', err?.message || err);
      }
    });

    eventSource.addEventListener('pet_reading', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        lastActiveAt = performance.now();
        driver?.triggerReadingPose?.(data?.variant || 'tilt', 6500);
      } catch {}
    });

    eventSource.addEventListener('pet_emotion', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        lastActiveAt = performance.now();
        if (data?.emotion) {
          driver?.triggerEmotion?.(data.emotion, Number(data.durationMs) || 4500);
          reportTelemetry({ activeEmotion: driver?.getActiveEmotionName?.() || '' });
        }
      } catch {}
    });

    eventSource.addEventListener('pet_bubble', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        lastActiveAt = performance.now();
        driver?.clearReadingPose?.();
        if (data?.emotion) driver?.triggerEmotion?.(data.emotion, 4800);
        if (data?.text) showSubtitle(data.text, 7000);
        reportTelemetry({ activeEmotion: driver?.getActiveEmotionName?.() || '' });
      } catch {}
    });

    eventSource.addEventListener('pet_tactile_state', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (!data) return;
        latestTactileState = data;
        driver?.setSensoryState?.({
          ...data.metrics,
          stage: data.stage?.level || 0,
          moodKey: data.mood?.key || 'calm',
        });
        if ((data.stage?.level || 0) >= 2 && data.lastTouch?.at && data.lastTouch.at !== lastShiverTouchAt) {
          lastShiverTouchAt = data.lastTouch.at;
          driver?.triggerShiver?.(data.stage.level, data.metrics?.arousalLocal || 40);
        }
      } catch {}
    });

    eventSource.addEventListener('tactile_profile_updated', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (!data?.modelId || !data?.parts) return;
        partOverridesByModel.set(data.modelId, data.parts);
        if (Array.isArray(data.customRegions)) {
          customRegionsByModel.set(data.modelId, data.customRegions);
        }
        if (data.modelId === loadedModelId && activeModelMeta) {
          activeModelMeta.partOverrides = data.parts;
          if (Array.isArray(data.customRegions)) {
            activeModelMeta.customRegions = data.customRegions;
          }
        }
      } catch {}
    });

    eventSource.addEventListener('pet_eco_state', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (!data) return;
        latestEcoState = data;
        driver?.setEcoState?.(data);
        const nextFs = Boolean(data.fullscreen);
        if (nextFs !== fullscreenActive) {
          fullscreenActive = nextFs;
          layoutModel();
          updateFpsGovernor(performance.now());
        }
      } catch {}
    });

    eventSource.addEventListener('pet_screen_status', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (!data) return;
        if (data.config) screenWatchCfg = { ...screenWatchCfg, ...data.config };
        const blocked = Boolean(data.foreground?.blocked);
        if (blocked && !screenPrivacyBlocked) screenDiffer?.reset?.();
        screenPrivacyBlocked = blocked;
        screenPlayModeActive = Boolean(data.playModeActive);
        screenEffectiveWatchActive = Boolean(data.effectiveWatchActive ?? data.config?.enabled);
        const procKey = String(data.foreground?.process || '').trim().toLowerCase();
        if (procKey && lastForegroundProcKey && procKey !== lastForegroundProcKey) {
          recentProcessFrames.length = 0;
          screenDiffer?.reset?.();
        }
        if (procKey) lastForegroundProcKey = procKey;
        const nextFs = Boolean(data.foreground?.fullscreen);
        if (nextFs !== fullscreenActive) {
          fullscreenActive = nextFs;
          layoutModel();
          updateFpsGovernor(performance.now());
        }
        syncScreenCaptureLoop();
      } catch {}
    });

    eventSource.addEventListener('pet_speak', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        lastActiveAt = performance.now();
        driver?.clearReadingPose?.();
        const audio = window.AylPetAudio;
        if (data?.audioUrl && audio?.enqueueVoiceUrlWithLipSync) {
          const url = urlToken && !data.audioUrl.includes('token=')
            ? `${data.audioUrl}${data.audioUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(urlToken)}`
            : data.audioUrl;
          audio.enqueueVoiceUrlWithLipSync(url, {
            headers: apiHeaders(false),
            onStart: () => {
              lastActiveAt = performance.now();
              petSpeakingAudio = true;
              updateFpsGovernor(performance.now());
              if (data?.emotion) driver?.triggerEmotion?.(data.emotion, 6000);
              if (data?.text) showSubtitle(data.text, 35_000);
              reportTelemetry({ activeEmotion: driver?.getActiveEmotionName?.() || '' });
            },
            onLevel: (lv, speaking) => {
              petSpeakingAudio = speaking;
              driver?.setMouthInput?.(lv, speaking);
            },
            onEnd: (queueEmpty) => {
              petSpeakingAudio = false;
              driver?.setMouthInput?.(0, false);
              if (queueEmpty && data?.text) scheduleSubtitleHide(1800);
            },
          });
        } else {
          if (data?.emotion) driver?.triggerEmotion?.(data.emotion, 6000);
          if (data?.text) showSubtitle(data.text, 7500);
          reportTelemetry({ activeEmotion: driver?.getActiveEmotionName?.() || '' });
        }
      } catch {}
    });
  }

  function pushProcessFrame(data, ts = Date.now(), blackFrame = false) {
    if (!data || blackFrame) return;
    const prev = recentProcessFrames[recentProcessFrames.length - 1];
    if (prev && (ts - prev.ts) < 1500) {
      prev.data = data;
      prev.ts = ts;
    } else {
      recentProcessFrames.push({ data, ts });
    }
    const cutoff = ts - 16_000;
    while (recentProcessFrames.length > 4 || (recentProcessFrames.length > 0 && recentProcessFrames[0].ts < cutoff)) {
      recentProcessFrames.shift();
    }
  }

  async function captureMemoryOnlyFrame() {
    if (screenCaptureBusy || !desktopBridge?.capture || isDragging || isDraggingChatBar) return;
    screenCaptureBusy = true;
    try {
      const cap = await desktopBridge.capture({ maxWidth: 960, quality: 70 });
      if (cap?.data) pushProcessFrame(cap.data, Date.now(), Boolean(cap.blackFrame));
    } catch {} finally {
      screenCaptureBusy = false;
    }
  }

  async function captureAndSubmitFrame(trigger = 'auto', note = '') {
    if (!desktopBridge?.capture) return;
    if (trigger === 'auto' && (screenCaptureBusy || !screenEffectiveWatchActive || screenPrivacyBlocked || isDragging || isDraggingChatBar)) return;
    if (trigger === 'manual' && screenPrivacyBlocked) return;
    if (screenCaptureBusy) {
      for (let i = 0; i < 15 && screenCaptureBusy; i += 1) {
        await new Promise((r) => setTimeout(r, 80));
      }
      if (screenCaptureBusy) return;
    }
    screenCaptureBusy = true;
    try {
      const cap = await desktopBridge.capture({ maxWidth: 1280, quality: 76 });
      if (!cap?.data) return;
      const nowTs = Date.now();
      const blackFrame = Boolean(cap.blackFrame);
      let diffScore = 1;
      let sceneChanged = true;
      if (screenDiffer?.compareBase64) {
        let excludeRect = null;
        if (model) {
          try {
            const b = model.getBounds();
            const vw = Math.max(1, window.innerWidth);
            const vh = Math.max(1, window.innerHeight);
            excludeRect = {
              x: Math.max(0, (b.x - 16) / vw),
              y: Math.max(0, (b.y - 16) / vh),
              w: Math.min(1, (b.width + 32) / vw),
              h: Math.min(1, (b.height + 32) / vh),
            };
          } catch {}
        }
        const diff = await screenDiffer.compareBase64(cap.data, 'image/jpeg', excludeRect);
        diffScore = diff.diffScore;
        sceneChanged = diff.sceneChanged;
      }
      pushProcessFrame(cap.data, nowTs, blackFrame);
      if (trigger === 'auto' && diffScore < (Number(screenWatchCfg.diffThreshold) || 0.085) && !sceneChanged) {
        return;
      }

      // 方案 A：若近 16 秒内积累了 2~3 张有时间间隔的变化帧，合成 1 张带时间戳的过程拼图（下方大格为此刻最新）
      let outBase64 = cap.data;
      let isCollage = false;
      let frameCount = 1;
      if (!blackFrame && window.AylScreenDiff?.buildProcessCollage) {
        const valid = recentProcessFrames.filter((f) => (nowTs - f.ts) <= 16_000);
        const spanMs = valid.length >= 2 ? (valid[valid.length - 1].ts - valid[0].ts) : 0;
        if (valid.length >= 2 && spanMs >= 1800 && (diffScore >= 0.03 || sceneChanged || trigger !== 'auto')) {
          const picked = valid.length >= 3
            ? [valid[0], valid[Math.floor((valid.length - 1) / 2)], valid[valid.length - 1]]
            : [valid[0], valid[valid.length - 1]];
          const collage = await window.AylScreenDiff.buildProcessCollage(picked, { width: 1280, height: 720, quality: 0.78 });
          if (collage?.data && collage.isCollage) {
            outBase64 = collage.data;
            isCollage = true;
            frameCount = collage.frameCount || picked.length;
          }
        }
      }

      await apiFetch('/api/pet/screen/frame', 'POST', {
        imageBase64: outBase64,
        mimeType: 'image/jpeg',
        diffScore,
        sceneChanged,
        trigger,
        note,
        isCollage,
        frameCount,
        blackFrame,
      });
    } catch {} finally {
      screenCaptureBusy = false;
    }
  }

  function syncScreenCaptureLoop() {
    const active = Boolean(screenEffectiveWatchActive && desktopBridge?.capture);
    const wantMs = !active
      ? 0
      : (screenPlayModeActive
          ? Math.max(4000, Math.min(30000, Number(screenWatchCfg.captureIntervalMs) || 8000))
          : 20_000);
    const wantBuf = Boolean(active && screenPlayModeActive);
    const loopKey = `${wantMs}|${wantBuf ? 1 : 0}`;
    if (loopKey === activeCaptureLoopKey) return;
    if (screenCaptureTimer) {
      clearInterval(screenCaptureTimer);
      screenCaptureTimer = null;
    }
    if (processBufferTimer) {
      clearInterval(processBufferTimer);
      processBufferTimer = null;
    }
    activeCaptureLoopKey = loopKey;
    if (wantMs <= 0) return;
    screenCaptureTimer = setInterval(() => {
      void captureAndSubmitFrame('auto', '');
    }, wantMs);
    // 仅在游戏/全屏陪玩模式下每 4.5s 留内存过程底片，非全屏日常桌面极致省电
    if (wantBuf) {
      processBufferTimer = setInterval(() => {
        if (screenPlayModeActive) void captureMemoryOnlyFrame();
      }, 4500);
    }
  }

  function boot() {
    if (!canvas || !window.PIXI?.live2d?.Live2DModel || !window.Live2DCubismCore || !window.AylVtuberDriver || !window.AylPetHitTest) {
      showToast('Live2D 核心驱动加载失败，请重启桥接重试', 0);
      return;
    }

    alphaProbe = window.AylPetHitTest.createAlphaProbe(canvas);
    partHitTester = window.AylPetHitTest.createPartHitTester();
    screenDiffer = window.AylScreenDiff?.createDiffer?.() || null;
    if (window.AylTactileGestures?.createGestureDecoder) {
      gestureDecoder = window.AylTactileGestures.createGestureDecoder({
        onLiveTick: (info) => {
          lastActiveAt = performance.now();
          if (info?.hit && driver) {
            driver.triggerMicroReaction(info.hit.zone || 'waist_skirt', {
              gesture: info.gesture,
              gentleness: info.gentleness,
            });
          }
        },
        onPullMove: (dx, dy, hit) => {
          lastActiveAt = performance.now();
          driver?.setPullOffset?.(dx, dy, hit?.zone || '');
        },
        onPullEnd: () => {
          driver?.releasePull?.();
        },
        onGesture: (ev) => {
          if (!ev?.hit || !loadedModelId) return;
          lastActiveAt = performance.now();
          lastHitPartId = ev.hit.partId || '';
          lastHitPartName = ev.hit.partName || '';
          lastHitZone = ev.hit.zone || '';
          lastHitDrawable = ev.hit.drawable || '';
          lastHitArea = lastHitPartName || lastHitPartId || lastHitZone;
          lastHitMotion = ev.hit.drawable || '';
          if (ev.gesture !== 'tap' && ev.gesture !== 'multi_tap' && ev.gesture !== 'drag_pull') {
            driver?.triggerMicroReaction?.(ev.hit.zone || 'waist_skirt', {
              gesture: ev.gesture,
              gentleness: ev.gentleness,
            });
          }
          reportTelemetry({ lastHitArea, lastHitMotion, lastHitPartId, lastHitPartName, lastHitZone, lastHitDrawable });
          if (ev.gesture === 'tap' && model?.internalModel?.settings?.motions && typeof model.hitTest === 'function') {
            try {
              const areas = model.hitTest(lastCursor.x, lastCursor.y);
              if (Array.isArray(areas) && areas[0]) {
                const modelInfo = models.find((m) => m.id === loadedModelId);
                const metaArea = modelInfo?.hitAreas?.find((h) => h.name === areas[0] || h.id === areas[0]);
                if (metaArea?.motion && metaArea.motion.toLowerCase() !== 'empty') {
                  playModelMotion(metaArea.motion, null, 2);
                }
              }
            } catch {}
          }
          apiFetch('/api/pet/tactile', 'POST', {
            modelId: loadedModelId,
            partId: ev.hit.partId || '',
            partName: ev.hit.partName || '',
            zone: ev.hit.zone || 'waist_skirt',
            drawable: ev.hit.drawable || '',
            gesture: ev.gesture,
            intensity: ev.intensity,
            gentleness: ev.gentleness,
            durationMs: ev.durationMs,
            tapCount: ev.tapCount,
            pullDx: ev.pullDx,
            pullDy: ev.pullDy,
          }).catch(() => {});
        },
      });
    }

    pixiApp = new window.PIXI.Application({
      view: canvas,
      width: window.innerWidth,
      height: window.innerHeight,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 1.5),
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    pixiApp.ticker.maxFPS = Number(config.maxFps) || 60;
    window.PIXI.live2d.Live2DModel.registerTicker(window.PIXI.Ticker);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      showToast('渲染上下文中断，正在自动恢复…', 2400);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      alphaProbe?.invalidate?.();
      partHitTester?.resetCache?.();
      if (loadedModelId) void loadModelById(loadedModelId);
    });

    window.addEventListener('resize', () => {
      pixiApp.renderer.resize(window.innerWidth, window.innerHeight);
      layoutModel();
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMoveLocal);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', () => gestureDecoder?.cancel?.());
    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('blur', () => {
      gestureDecoder?.cancel?.();
      if (isDraggingChatBar) {
        isDraggingChatBar = false;
        chatBarEl?.classList.remove('is-dragging');
      }
    });

    if (desktopBridge?.onCursor) {
      desktopBridge.onCursor((pt) => {
        if (pt && typeof pt.x === 'number' && typeof pt.y === 'number') {
          handleCursorMove(pt.x, pt.y);
        }
      });
    }
    if (desktopBridge?.onCommand) {
      desktopBridge.onCommand((name) => {
        if (name === 'reset_position') handleSseCommand({ action: 'reset_position' });
        else if (name === 'toggle_chat_bar') {
          if (chatBarOpen) closeChatBar();
          else openChatBar();
        } else if (name === 'stop_audio') {
          stopVoicePlayback();
        } else if (name === 'toggle_screen_watch') {
          const next = !screenWatchCfg.enabled;
          apiFetch('/api/pet/screen/config', 'POST', { enabled: next }).then((r) => {
            if (r?.ok) showToast(next ? '已开启看屏陪玩' : '已暂停看屏陪玩', 1800);
          }).catch(() => {});
        } else if (name === 'reset_tactile') {
          apiFetch('/api/pet/tactile/reset', 'POST', {}).then((r) => {
            if (r?.ok) showToast('已重置体感曲线', 1800);
          }).catch(() => {});
        }
      });
    }
    if (desktopBridge?.onMouseButton) {
      desktopBridge.onMouseButton((btn) => {
        if (btn === 'forward') {
          if (chatBarOpen) closeChatBar();
          else openChatBar();
          return;
        }
        const mode = config.mouseBackMode || 'hold';
        if (mode === 'disabled') return;
        if (btn === 'back') {
          if (mode === 'hold') {
            if (backBtnHeld || silentBackMicRecording || backMicStarting) return;
            if (performance.now() - lastBackMicActionAt < BACK_DEBOUNCE_MS) return;
            backBtnHeld = true;
            if (backHoldArmTimer) clearTimeout(backHoldArmTimer);
            backHoldArmTimer = setTimeout(() => {
              backHoldArmTimer = null;
              if (backBtnHeld) void startSilentBackMic(true);
            }, BACK_HOLD_ARM_MS);
          } else {
            void toggleSilentBackMic();
          }
        } else if (btn === 'back_up') {
          backBtnHeld = false;
          if (backHoldArmTimer) {
            clearTimeout(backHoldArmTimer);
            backHoldArmTimer = null;
          }
          if (mode === 'hold' && silentBackMicRecording) {
            void stopSilentBackMic();
          }
        }
      });
    }
    if (desktopBridge?.onChatSavedAnchor) {
      desktopBridge.onChatSavedAnchor((pos) => {
        if (!pos) return;
        const nx = Number(pos.x);
        const ny = Number(pos.y);
        if (Number.isFinite(nx) && Number.isFinite(ny)) {
          config.chatBarX = nx;
          config.chatBarY = ny;
          scheduleSaveConfig({ chatBarX: nx, chatBarY: ny });
        }
      });
    }
    if (desktopBridge?.onForeground) {
      desktopBridge.onForeground((info) => {
        if (!info || typeof info !== 'object') return;
        // 切窗口瞬间立刻清空上一窗口的旧过程帧，防止 QQ/AGY 路过画面混进抖音/游戏拼图
        const procKey = String(info.process || '').trim().toLowerCase();
        if (procKey && lastForegroundProcKey && procKey !== lastForegroundProcKey) {
          recentProcessFrames.length = 0;
          screenDiffer?.reset?.();
        }
        if (procKey) lastForegroundProcKey = procKey;
        const nextFs = Boolean(info.fullscreen);
        if (nextFs !== fullscreenActive) {
          fullscreenActive = nextFs;
          layoutModel();
          updateFpsGovernor(performance.now());
        }
        apiFetch('/api/pet/screen/foreground', 'POST', info).catch(() => {});
      });
    }
    chatBarEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = String(chatInputEl?.value || '').trim();
      if (!text) {
        closeChatBar();
        return;
      }
      closeChatBar();
      void postPetInput({ text, source: 'pet_chat_bar' });
    });
    chatInputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeChatBar();
      }
    });
    window.addEventListener('focus', () => {
      if (chatBarOpen) chatInputEl?.focus?.();
    });
    chatInputEl?.addEventListener('blur', () => {
      setTimeout(() => {
        if (performance.now() - chatBarOpenedAt < 350) return;
        if (chatBarOpen && !chatBarMicRecording && !isDraggingChatBar && !chatBarEl?.contains(document.activeElement)) {
          closeChatBar();
        }
      }, 120);
    });
    micBtnEl?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void toggleChatBarMic();
    });

    setInterval(() => {
      if (loadedModelId) reportTelemetry();
    }, 3000);

    connectSse();
  }

  boot();
})();
