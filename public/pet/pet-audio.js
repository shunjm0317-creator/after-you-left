/* eslint-disable no-undef */
/**
 * 桌宠本地音频工具 (public/pet/pet-audio.js)
 * 职责：
 * 1. 鼠标后退键静默开/关麦柔和提示音（纯 Web Audio，零界面提示）；
 * 2. 麦克风录音并编码为 16kHz 单声道 PCM WAV（零 ffmpeg 依赖，直传 AGY read_file 原生听取）；
 * 3. 播放 BreezeBlue WAV 并通过 AnalyserNode 实时输出 RMS 驱动 Live2D 口型。
 */
(function initPetAudioModule(globalObj) {
  'use strict';

  let sharedCtx = null;
  let activeRecorder = null;
  let activePlayback = null;
  const playbackQueue = [];
  let queueRunning = false;
  const MAX_QUEUE_LEN = 6;

  async function ensureAudioCtx() {
    const AudioCtx = globalObj.AudioContext || globalObj.webkitAudioContext;
    if (!sharedCtx) sharedCtx = new AudioCtx();
    if (sharedCtx.state === 'suspended') {
      try { await sharedCtx.resume(); } catch {}
    }
    return sharedCtx;
  }

  async function playToneSequence(notes = []) {
    try {
      const ctx = await ensureAudioCtx();
      const base = ctx.currentTime + 0.01;
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type || 'sine';
        osc.frequency.setValueAtTime(n.freq, base + n.start);
        gain.gain.setValueAtTime(0.0001, base + n.start);
        gain.gain.exponentialRampToValueAtTime(n.vol || 0.06, base + n.start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, base + n.start + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(base + n.start);
        osc.stop(base + n.start + n.dur + 0.02);
      }
    } catch {}
  }

  // 静默开麦：轻柔上扬双音
  function playMicStartChime() {
    return playToneSequence([
      { freq: 587.33, start: 0, dur: 0.09, vol: 0.055 },
      { freq: 880.0, start: 0.075, dur: 0.14, vol: 0.06 },
    ]);
  }

  // 静默关麦：轻柔收束低音
  function playMicStopChime() {
    return playToneSequence([
      { freq: 740.0, start: 0, dur: 0.085, vol: 0.05 },
      { freq: 493.88, start: 0.065, dur: 0.15, vol: 0.055 },
    ]);
  }

  function encodeMonoPcmWav(chunks, inputSampleRate, targetSampleRate = 16000) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const ratio = inputSampleRate / targetSampleRate;
    const outLen = Math.max(1, Math.round(merged.length / ratio));
    const samples = new Int16Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let acc = 0;
      let cnt = 0;
      for (let j = start; j < end; j += 1) {
        acc += merged[j];
        cnt += 1;
      }
      const s = cnt > 0 ? acc / cnt : merged[Math.min(merged.length - 1, start)] || 0;
      const clamped = Math.max(-1, Math.min(1, s));
      samples[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF;
    }

    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeStr = (pos, str) => {
      for (let i = 0; i < str.length; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, targetSampleRate, true);
    view.setUint32(28, targetSampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i += 1) {
      view.setInt16(44 + i * 2, samples[i], true);
    }
    return new Uint8Array(buffer);
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  async function startMicRecording({ maxDurationMs = 60000, onAutoStop = null } = {}) {
    if (activeRecorder) return { ok: false, alreadyRecording: true };
    const ctx = await ensureAudioCtx();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    const chunks = [];
    const startedAt = Date.now();
    processor.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(ch));
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    const limitMs = Math.max(5000, Math.min(180000, Number(maxDurationMs) || 60000));
    const rec = { stream, source, processor, silentGain, chunks, sampleRate: ctx.sampleRate, startedAt, maxTimer: null };
    rec.maxTimer = setTimeout(() => {
      if (activeRecorder !== rec) return;
      if (typeof onAutoStop === 'function') {
        try { onAutoStop(); } catch {}
      } else {
        void stopMicRecording();
      }
    }, limitMs);
    activeRecorder = rec;
    return { ok: true };
  }

  async function stopMicRecording() {
    if (!activeRecorder) return null;
    const rec = activeRecorder;
    activeRecorder = null;
    if (rec.maxTimer) { clearTimeout(rec.maxTimer); rec.maxTimer = null; }
    const durationMs = Math.max(0, Date.now() - rec.startedAt);
    try { rec.processor.disconnect(); } catch {}
    try { rec.source.disconnect(); } catch {}
    try { rec.silentGain.disconnect(); } catch {}
    try { rec.stream.getTracks().forEach((t) => t.stop()); } catch {}

    if (durationMs < 250 || rec.chunks.length === 0) {
      return { ok: false, tooShort: true, durationMs };
    }
    const wavBytes = encodeMonoPcmWav(rec.chunks, rec.sampleRate, 16000);
    return {
      ok: true,
      durationMs,
      mimeType: 'audio/wav',
      audioBase64: bytesToBase64(wavBytes),
      bytes: wavBytes.length,
    };
  }

  function isRecording() {
    return Boolean(activeRecorder);
  }

  function stopCurrentPlayback() {
    if (!activePlayback) return;
    const pb = activePlayback;
    activePlayback = null;
    pb.stopped = true;
    try { pb.source?.stop?.(); } catch {}
    try { pb.source?.disconnect?.(); } catch {}
    try { pb.analyser?.disconnect?.(); } catch {}
    try { pb.onLevel?.(0, false); } catch {}
  }

  async function playVoiceUrlWithLipSync(url, { onLevel = null, onEnd = null, headers = {} } = {}) {
    stopCurrentPlayback();
    if (!url) {
      onEnd?.();
      return { ok: false };
    }
    const ctx = await ensureAudioCtx();
    const res = await fetch(url, { credentials: 'same-origin', headers });
    if (!res.ok) {
      onEnd?.();
      return { ok: false, status: res.status };
    }
    const arrBuf = await res.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrBuf.slice(0));

    const source = ctx.createBufferSource();
    source.buffer = audioBuf;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    const data = new Uint8Array(analyser.fftSize);
    source.connect(analyser);
    analyser.connect(ctx.destination);

    const pb = { source, analyser, stopped: false, onLevel };
    activePlayback = pb;

    let rafId = 0;
    const pump = () => {
      if (pb.stopped || activePlayback !== pb) return;
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = (data[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / data.length);
      const level = Math.max(0, Math.min(1, (rms - 0.014) * 9.0));
      onLevel?.(level, true);
      rafId = requestAnimationFrame(pump);
    };

    return new Promise((resolve) => {
      source.onended = () => {
        if (rafId) cancelAnimationFrame(rafId);
        if (activePlayback === pb) activePlayback = null;
        pb.stopped = true;
        try { source.disconnect(); } catch {}
        try { analyser.disconnect(); } catch {}
        onLevel?.(0, false);
        onEnd?.();
        resolve({ ok: true, durationSec: audioBuf.duration });
      };
      source.start(0);
      rafId = requestAnimationFrame(pump);
    });
  }

  function clearPlaybackQueue() {
    playbackQueue.length = 0;
    queueRunning = false;
    stopCurrentPlayback();
  }

  async function drainPlaybackQueue() {
    if (queueRunning) return;
    queueRunning = true;
    try {
      while (playbackQueue.length > 0) {
        const job = playbackQueue.shift();
        if (!job) continue;
        try { job.onStart?.(); } catch {}
        try {
          await playVoiceUrlWithLipSync(job.url, {
            headers: job.headers || {},
            onLevel: job.onLevel || null,
            onEnd: null,
          });
        } catch {}
        try { job.onEnd?.(playbackQueue.length === 0); } catch {}
      }
    } finally {
      queueRunning = false;
    }
  }

  function enqueueVoiceUrlWithLipSync(url, opts = {}) {
    if (!url) {
      try { opts.onStart?.(); } catch {}
      try { opts.onEnd?.(true); } catch {}
      return;
    }
    while (playbackQueue.length >= MAX_QUEUE_LEN) {
      playbackQueue.shift();
    }
    playbackQueue.push({
      url,
      headers: opts.headers || {},
      onStart: opts.onStart || null,
      onLevel: opts.onLevel || null,
      onEnd: opts.onEnd || null,
    });
    void drainPlaybackQueue();
  }

  globalObj.AylPetAudio = {
    playMicStartChime,
    playMicStopChime,
    startMicRecording,
    stopMicRecording,
    isRecording,
    playVoiceUrlWithLipSync,
    enqueueVoiceUrlWithLipSync,
    stopCurrentPlayback,
    clearPlaybackQueue,
    getQueueLength: () => playbackQueue.length,
  };
})(window);
