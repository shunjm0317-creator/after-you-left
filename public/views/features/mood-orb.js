/**
 * 猫的世界 · 心境（原生 WebGL1 SiriSheet 光学极光球 + 24h 可追溯平滑心情曲线）
 * 零 React / 零 Three.js 依赖；切离 Tab / 滚出视口 / 页面隐藏自动停帧（0% GPU 耗电）。
 */
(function initMoodOrbView(globalScope) {
  'use strict';

  // 严格遵循七情六欲冷色调 / 粉紫光谱与暗淡静止美学（零丑陋暖橙、零刺眼大红）
  const MOOD_PRESETS = Object.freeze({
    calm: {
      label: '平稳松弛',
      from: '#82f4ff',
      to: '#8e6cff',
      ambientA: 'rgba(130, 244, 255, 0.075)',
      ambientB: 'rgba(142, 108, 255, 0.085)',
      curveColor: '#82f4ff',
      speed: 0.30, warp: 0.52, ridge: 0.48, sharp: 0.90, zoom: 0.94,
      exposure: 0.72, mute: 0.36, glow: 0.14, rim: 0.58, fade: 1.0, still: false,
      defaultReason: '心境平稳清透，波澜不惊',
    },
    excite: {
      label: '雀跃微亮',
      from: '#67f3e4',
      to: '#60a5fa',
      ambientA: 'rgba(103, 243, 228, 0.11)',
      ambientB: 'rgba(96, 165, 250, 0.11)',
      curveColor: '#67f3e4',
      speed: 0.94, warp: 0.92, ridge: 0.92, sharp: 1.00, zoom: 1.00,
      exposure: 1.00, mute: 0.00, glow: 0.32, rim: 0.86, fade: 1.0, still: false,
      defaultReason: '遇上合胃口的新鲜事，兴致明快翻涌',
    },
    longing: {
      label: '害羞想念',
      from: '#ff9edb',
      to: '#d8b4fe',
      ambientA: 'rgba(255, 158, 219, 0.11)',
      ambientB: 'rgba(216, 180, 254, 0.10)',
      curveColor: '#ff9edb',
      speed: 0.46, warp: 0.64, ridge: 0.68, sharp: 0.96, zoom: 0.98,
      exposure: 0.92, mute: 0.04, glow: 0.26, rim: 0.78, fade: 1.0, still: false,
      defaultReason: '隔了一阵没联络，心底泛起柔软的想念',
    },
    repaired: {
      label: '哄好柔意',
      from: '#f5b7e8',
      to: '#93c5fd',
      ambientA: 'rgba(245, 183, 232, 0.10)',
      ambientB: 'rgba(147, 197, 253, 0.09)',
      curveColor: '#f5b7e8',
      speed: 0.50, warp: 0.64, ridge: 0.70, sharp: 0.98, zoom: 0.98,
      exposure: 0.92, mute: 0.08, glow: 0.24, rim: 0.80, fade: 1.0, still: false,
      defaultReason: '小别扭被认真接住化开，留下一层轻软粉晕',
    },
    afterglow: {
      label: '温润余韵',
      from: '#c4b5fd',
      to: '#82f4ff',
      ambientA: 'rgba(196, 181, 253, 0.09)',
      ambientB: 'rgba(130, 244, 255, 0.08)',
      curveColor: '#c4b5fd',
      speed: 0.36, warp: 0.56, ridge: 0.56, sharp: 0.94, zoom: 0.96,
      exposure: 0.84, mute: 0.16, glow: 0.20, rim: 0.68, fade: 1.0, still: false,
      defaultReason: '此前的暖意余韵还没散，底色松弛轻快',
    },
    empathy: {
      label: '共情牵挂',
      from: '#93c5fd',
      to: '#6366f1',
      ambientA: 'rgba(147, 197, 253, 0.09)',
      ambientB: 'rgba(99, 102, 241, 0.10)',
      curveColor: '#93c5fd',
      speed: 0.32, warp: 0.52, ridge: 0.58, sharp: 0.92, zoom: 0.95,
      exposure: 0.80, mute: 0.22, glow: 0.18, rim: 0.68, fade: 1.0, still: false,
      defaultReason: '察觉你状态偏沉，安静把心思都放在你身上',
    },
    mixed_soften: {
      label: '怨气化软',
      from: '#a5b4fc',
      to: '#7dd3fc',
      ambientA: 'rgba(165, 180, 252, 0.08)',
      ambientB: 'rgba(125, 211, 252, 0.08)',
      curveColor: '#a5b4fc',
      speed: 0.26, warp: 0.50, ridge: 0.52, sharp: 0.92, zoom: 0.95,
      exposure: 0.74, mute: 0.30, glow: 0.14, rim: 0.62, fade: 1.0, still: false,
      defaultReason: '原本那点小气刚化开，只剩放不下的心疼',
    },
    sulk: {
      label: '吃醋微冷',
      from: '#9ca3af',
      to: '#64748b',
      ambientA: 'rgba(148, 163, 184, 0.04)',
      ambientB: 'rgba(71, 85, 105, 0.04)',
      curveColor: '#94a3b8',
      // 完整复刻 SiriSheet disabled 暗淡静止态：光带熄暗并停止转动
      speed: 0.0, warp: 0.42, ridge: 0.36, sharp: 0.88, zoom: 0.93,
      exposure: 0.42, mute: 0.92, glow: 0.0, rim: 0.35, fade: 0.62, still: true,
      defaultReason: '有点小落空，光带暗下来安静停住了',
    },
    fatigue: {
      label: '微累犯懒',
      from: '#94a3b8',
      to: '#475569',
      ambientA: 'rgba(148, 163, 184, 0.045)',
      ambientB: 'rgba(71, 85, 105, 0.045)',
      curveColor: '#7c8ba1',
      speed: 0.04, warp: 0.40, ridge: 0.34, sharp: 0.88, zoom: 0.93,
      exposure: 0.46, mute: 0.88, glow: 0.02, rim: 0.38, fade: 0.68, still: true,
      defaultReason: '折腾累了，光带慢下来安静窝着歇口气',
    },
  });

  const VERT_SRC = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

  const FRAG_SRC = `
precision highp float;

uniform float uSize;
uniform float uPhase;
uniform float uLevel;
uniform float uWarp;
uniform float uRidge;
uniform float uSharp;
uniform float uZoom;
uniform float uExposure;
uniform float uGlow;
uniform float uRim;
uniform float uHear;
uniform float uFade;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform vec3 uColD;
uniform vec3 uHi;
uniform vec3 uCool;
uniform vec3 uWarm;
uniform vec3 uGlowCol;

const float RAD = 0.86;
const float SOFT = 0.005;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03;
    a *= 0.5;
  }
  return s / 0.9375;
}

vec2 band(vec2 q, float drift, float offset, float amp, float mainY, float env, float soft) {
  float y = amp * env * sin(q.x * 1.0 + drift + offset);
  float d = abs(q.y - y);
  float line = 0.018 / (sqrt(d * d + soft * soft) + 0.026);
  float bd = max(0.0, max(q.y - max(mainY, y), min(mainY, y) - q.y));
  float fillB = 0.014 / (bd * bd * 5.0 + 0.06);
  return vec2(line, fillB);
}

vec3 sheet(vec2 p, float t) {
  float scale = 0.74 + uZoom * 0.34;
  vec2 q = p / scale;
  vec2 w = vec2(fbm(q * 1.1 + vec2(0.0, t * 0.09)), fbm(q * 1.1 + vec2(7.7, -t * 0.07))) - 0.5;
  q += uWarp * 0.075 * w;
  float xn = q.x;
  float envB = cos(1.57079633 * min(abs(0.9 * xn), 1.0));
  float env = envB * envB;
  float low = 0.5 + 0.5 * cos(t * 0.37);
  float mid = 0.5 + 0.5 * sin(t * 0.51 + 1.2);
  float high = 0.5 + 0.5 * cos(t * 0.73 + 2.1);
  float drift = t * 2.4;
  float mainAmp = 0.1 + uRidge * 0.17 + low * 0.018;
  float bandAmp = mainAmp + mid * 0.025 + high * 0.018;
  float mainY = mainAmp * env * sin(q.x * 1.1 + drift);
  float sep = 1.85 + uWarp * 0.12 + mid * 0.28;
  float soft = 0.03 / max(uSharp, 0.2) + mid * 0.006;

  vec2 b0 = band(q, drift, -sep, bandAmp, mainY, env, soft);
  vec2 b1 = band(q, drift, -sep * 0.34, bandAmp, mainY, env, soft);
  vec2 b2 = band(q, drift, sep * 0.34, bandAmp, mainY, env, soft);
  vec2 b3 = band(q, drift, sep, bandAmp, mainY, env, soft);
  float w0 = b0.x + b0.y;
  float w1 = b1.x + b1.y;
  float w2 = b2.x + b2.y;
  float w3 = b3.x + b3.y;
  float total = w0 + w1 + w2 + w3;
  float d0 = w0 * w0;
  float d1 = w1 * w1;
  float d2 = w2 * w2;
  float d3 = w3 * w3;
  vec3 spectral = (uColA * d0 + uColC * d1 + uColB * d2 + uColD * d3) / max(d0 + d1 + d2 + d3, 0.0001);
  float energy = (1.0 - exp(-max(total - 0.12, 0.0) * 0.75)) * env;
  float md = abs(q.y - mainY);
  float core = exp(-md * md / (0.0028 / max(uSharp, 0.2))) * env;

  float haze = fbm(q * 1.6 + vec2(t * 0.05, -t * 0.03));
  vec3 atmos = mix(uColD, uColB, smoothstep(-0.7, 0.7, q.y)) * (0.012 + 0.022 * haze);
  atmos += mix(uColA, uColC, haze) * 0.035 * exp(-q.y * q.y * 7.0) * haze;

  vec3 col = atmos + spectral * energy * 1.14;
  col += uHi * core * (0.2 + 0.1 * low);
  col = col / (1.0 + col * 0.18);
  col = mix(col, uHi, 0.06 * smoothstep(0.15, 1.15, dot(p, vec2(-0.32, 0.78))));
  col *= 1.0 - 0.3 * smoothstep(-0.1, 1.2, dot(p, vec2(0.45, -0.62)));
  return col;
}

float profile(float t) {
  float d = clamp(t, 0.0, 1.0);
  return 1.0 - sqrt(max(1.0 - (1.0 - d) * (1.0 - d), 0.0));
}

float lobe(vec2 n, vec2 dir, float cut, float power) {
  return pow(clamp((dot(n, dir) - cut) / max(1.0 - cut, 0.001), 0.0, 1.0), power);
}

vec3 over(vec3 dst, vec3 src, float a) {
  float k = clamp(a, 0.0, 1.0);
  return src * k + dst * (1.0 - k);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uSize) / uSize;
  float r = length(uv);
  float ang = atan(uv.y, uv.x);
  float t = uPhase;

  float contour = uHear * uLevel * (0.011 * sin(ang * 3.0 + t * 1.9) + 0.006 * sin(ang * 5.0 - t * 1.3 + 1.7));
  float rad = RAD * (1.0 + contour);
  vec3 glowCol = uGlowCol * (0.6 + 0.4 * uHear * uLevel);
  float glowAmt = uGlow * (1.0 + 0.9 * uHear * uLevel);

  if (r > rad * (1.01 + SOFT)) {
    vec3 halo = glowCol * glowAmt * exp(-(r - rad) * 11.0) * (1.0 - smoothstep(rad, 0.995, r));
    halo = clamp(halo, 0.0, 1.0);
    gl_FragColor = vec4(halo, max(halo.r, max(halo.g, halo.b))) * uFade;
    return;
  }

  vec2 p = uv / rad;
  float pd = length(p);
  vec2 n = pd > 0.0001 ? p / pd : vec2(0.0);
  float edge = max(1.0 - pd, 0.0);
  float prof = pow(profile(edge / 0.3), 0.68);
  vec2 rp = p - n * prof * 0.5;

  vec3 fcol;
  if (prof > 0.002) {
    float split = 0.12 * prof;
    fcol = vec3(sheet(rp - n * split, t).r, sheet(rp, t).g, sheet(rp + n * split, t).b);
  } else {
    fcol = sheet(p, t);
  }

  float lum = dot(fcol, vec3(0.213, 0.715, 0.072));
  vec3 col = clamp(vec3(lum) + (fcol - vec3(lum)) * 1.18, 0.0, 1.0);

  float rimReact = uRim * (1.0 + 0.45 * uHear * uLevel);
  float surfW = 0.035 + 0.03 * uHear * uLevel;
  float surf = 1.0 - smoothstep(0.0, surfW, edge);
  float optical = pow(surf, 1.8);
  col = over(col, mix(uColA, uHi, 0.5) * 0.35, optical * 0.1 * rimReact);

  float coolS = lobe(n, normalize(vec2(0.84, 0.54)), 0.05, 1.6);
  float warmS = lobe(n, normalize(vec2(-0.62, -0.78)), 0.05, 1.8);
  float disp = optical * 0.5 * rimReact;
  col = over(col, uCool, disp * coolS);
  col = over(col, uWarm, disp * warmS);

  col *= 1.0 - optical * 0.12 * (0.15 + 0.85 * max(dot(n, vec2(0.45, -0.89)), 0.0));

  float key = optical * lobe(n, normalize(vec2(-0.68, 0.73)), 0.2, 2.8) * 0.6 * rimReact;
  float fillL = optical * lobe(n, normalize(vec2(0.74, -0.67)), 0.4, 3.6) * 0.4 * rimReact;
  col = over(col, mix(uHi, vec3(1.0), 0.35), key);
  col = over(col, mix(uColC, uHi, 0.55), fillL);

  col *= 1.0 - 0.4 * smoothstep(0.95, 1.0, pd);
  col += mix(uColA, uColB, 0.3 + 0.3 * sin(ang + t * 0.6)) * optical * 0.3 * uHear * uLevel;

  float spec = exp(-dot(p - vec2(-0.38, 0.46), p - vec2(-0.38, 0.46)) * 22.0);
  col += uHi * spec * 0.07 * uRim;

  float ballA = 1.0 - smoothstep(0.99 - SOFT, 1.01 + SOFT, pd);
  col = clamp(col * max(uExposure, 0.0), 0.0, 1.0) * ballA;
  float outside = smoothstep(rad - SOFT, rad + SOFT, r);
  col += glowCol * glowAmt * exp(-max(r - rad, 0.0) * 11.0) * (1.0 - smoothstep(rad, 0.995, r)) * outside;
  col = clamp(col, 0.0, 1.0);
  float a = clamp(max(ballA, max(col.r, max(col.g, col.b))), 0.0, 1.0);
  gl_FragColor = vec4(col, a) * uFade;
}
`;

  const UNIFORM_NAMES = [
    'uSize', 'uPhase', 'uLevel', 'uWarp', 'uRidge', 'uSharp', 'uZoom',
    'uExposure', 'uGlow', 'uRim', 'uHear', 'uFade',
    'uColA', 'uColB', 'uColC', 'uColD', 'uHi', 'uCool', 'uWarm', 'uGlowCol',
  ];

  function hexToRgb(hex) {
    const s = String(hex || '#82f4ff').replace('#', '');
    return [
      parseInt(s.slice(0, 2), 16) || 0,
      parseInt(s.slice(2, 4), 16) || 0,
      parseInt(s.slice(4, 6), 16) || 0,
    ];
  }
  function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function toUnit(c) {
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  }
  function rotateHue(rgb, deg) {
    const r = rgb[0], g = rgb[1], b = rgb[2];
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    const k = 1 / 3, q = Math.sqrt(k);
    const m0 = c + (1 - c) * k;
    const m1 = k * (1 - c) - q * s;
    const m2 = k * (1 - c) + q * s;
    const cl = (v) => Math.min(255, Math.max(0, v));
    return [
      cl(r * m0 + g * m1 + b * m2),
      cl(r * m2 + g * m0 + b * m1),
      cl(r * m1 + g * m2 + b * m0),
    ];
  }
  function muteRgb(rgb, amt) {
    const lum = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    return mixRgb(rgb, [lum, lum, lum], amt);
  }
  function buildPalette(fromRgb, toRgb, mute) {
    const W = [255, 255, 255];
    const a = muteRgb(fromRgb, mute);
    const b = muteRgb(toRgb, mute);
    const c = muteRgb(rotateHue(mixRgb(fromRgb, toRgb, 0.35), -32), mute);
    const d = muteRgb(rotateHue(mixRgb(fromRgb, toRgb, 0.65), 34), mute);
    const mid = mixRgb(a, b, 0.5);
    return {
      a: toUnit(a),
      b: toUnit(b),
      c: toUnit(c),
      d: toUnit(d),
      hi: toUnit(mixRgb(mid, W, 0.82)),
      cool: toUnit(mixRgb(a, W, 0.15)),
      warm: toUnit(mixRgb(d, W, 0.10)),
      glow: toUnit(mid),
    };
  }

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp01(v) { return Math.max(0, Math.min(1, Number(v) || 0)); }

  function resolvePreset(dominant) {
    const k = String(dominant || 'calm');
    return MOOD_PRESETS[k] || MOOD_PRESETS.calm;
  }

  // 单例运行时状态
  let gl = null;
  let glProgram = null;
  let glBuffer = null;
  let glLocs = {};
  let glSizePx = 0;
  let webglReady = false;
  let rafId = 0;
  let lastTs = 0;
  let pollTimer = null;
  let isTabActive = false;
  let isInViewport = true;
  let ioObserver = null;
  let currentMood = null;
  let hasHydratedMood = false;
  let targetPreset = MOOD_PRESETS.calm;

  // 当前插值状态（支持不同心境间丝滑流转与吃醋/心灰意冷时缓缓停转）
  const live = {
    phase: 1.75,
    from: hexToRgb(MOOD_PRESETS.calm.from),
    to: hexToRgb(MOOD_PRESETS.calm.to),
    speed: MOOD_PRESETS.calm.speed,
    warp: MOOD_PRESETS.calm.warp,
    ridge: MOOD_PRESETS.calm.ridge,
    sharp: MOOD_PRESETS.calm.sharp,
    zoom: MOOD_PRESETS.calm.zoom,
    exposure: MOOD_PRESETS.calm.exposure,
    mute: MOOD_PRESETS.calm.mute,
    glow: MOOD_PRESETS.calm.glow,
    rim: MOOD_PRESETS.calm.rim,
    fade: MOOD_PRESETS.calm.fade,
  };

  function isReducedMotion() {
    try {
      return Boolean(globalScope.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch { return false; }
  }

  function initWebGL() {
    const canvas = document.getElementById('moodSiriCanvas');
    const fallback = document.getElementById('moodSiriFallback');
    if (!canvas) return false;
    if (webglReady && gl) return true;

    const ctx = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
    });
    if (!ctx) {
      if (fallback) fallback.hidden = false;
      canvas.hidden = true;
      return false;
    }

    const compile = (type, src) => {
      const sh = ctx.createShader(type);
      if (!sh) return null;
      ctx.shaderSource(sh, src);
      ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        ctx.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(ctx.VERTEX_SHADER, VERT_SRC);
    const fs = compile(ctx.FRAGMENT_SHADER, FRAG_SRC);
    const prog = ctx.createProgram();
    if (!vs || !fs || !prog) {
      if (vs) ctx.deleteShader(vs);
      if (fs) ctx.deleteShader(fs);
      if (prog) ctx.deleteProgram(prog);
      if (fallback) fallback.hidden = false;
      canvas.hidden = true;
      return false;
    }

    ctx.attachShader(prog, vs);
    ctx.attachShader(prog, fs);
    ctx.linkProgram(prog);
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
      ctx.deleteShader(vs);
      ctx.deleteShader(fs);
      ctx.deleteProgram(prog);
      if (fallback) fallback.hidden = false;
      canvas.hidden = true;
      return false;
    }

    ctx.useProgram(prog);
    const rectSize = Math.max(180, Math.round(canvas.clientWidth || 288));
    const dpr = Math.min(globalScope.devicePixelRatio || 1, 2);
    glSizePx = Math.round(rectSize * dpr);
    canvas.width = glSizePx;
    canvas.height = glSizePx;
    ctx.viewport(0, 0, glSizePx, glSizePx);

    const buf = ctx.createBuffer();
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), ctx.STATIC_DRAW);
    const aPos = ctx.getAttribLocation(prog, 'aPos');
    ctx.enableVertexAttribArray(aPos);
    ctx.vertexAttribPointer(aPos, 2, ctx.FLOAT, false, 0, 0);

    const locs = {};
    for (const name of UNIFORM_NAMES) locs[name] = ctx.getUniformLocation(prog, name);
    ctx.uniform1f(locs.uSize, glSizePx);

    canvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      webglReady = false;
      stopLoop();
      if (fallback) fallback.hidden = false;
      canvas.hidden = true;
    }, { once: true });

    gl = ctx;
    glProgram = prog;
    glBuffer = buf;
    glLocs = locs;
    webglReady = true;
    canvas.hidden = false;
    if (fallback) fallback.hidden = true;
    return true;
  }

  function drawFrame(dtSec) {
    if (!webglReady || !gl) return;
    const targetFrom = hexToRgb(targetPreset.from);
    const targetTo = hexToRgb(targetPreset.to);
    const k = Math.min(1, dtSec * 2.6);

    live.from = mixRgb(live.from, targetFrom, k);
    live.to = mixRgb(live.to, targetTo, k);
    live.speed = lerp(live.speed, targetPreset.speed, k);
    live.warp = lerp(live.warp, targetPreset.warp, k);
    live.ridge = lerp(live.ridge, targetPreset.ridge, k);
    live.sharp = lerp(live.sharp, targetPreset.sharp, k);
    live.zoom = lerp(live.zoom, targetPreset.zoom, k);
    live.exposure = lerp(live.exposure, targetPreset.exposure, k);
    live.mute = lerp(live.mute, targetPreset.mute, k);
    live.glow = lerp(live.glow, targetPreset.glow, k);
    live.rim = lerp(live.rim, targetPreset.rim, k);
    live.fade = lerp(live.fade, targetPreset.fade, k);

    if (!isReducedMotion()) {
      live.phase += dtSec * live.speed;
    }

    const pal = buildPalette(live.from, live.to, clamp01(live.mute));
    const set3 = (n, v) => gl.uniform3f(glLocs[n], v[0], v[1], v[2]);

    gl.uniform1f(glLocs.uPhase, live.phase);
    gl.uniform1f(glLocs.uLevel, 0.0);
    gl.uniform1f(glLocs.uWarp, live.warp * 3.2);
    gl.uniform1f(glLocs.uRidge, live.ridge);
    gl.uniform1f(glLocs.uSharp, live.sharp * 2.2);
    gl.uniform1f(glLocs.uZoom, live.zoom);
    gl.uniform1f(glLocs.uExposure, live.exposure * 1.9);
    gl.uniform1f(glLocs.uGlow, live.glow * 0.45);
    gl.uniform1f(glLocs.uRim, live.rim);
    gl.uniform1f(glLocs.uHear, 0.0);
    gl.uniform1f(glLocs.uFade, live.fade);

    set3('uColA', pal.a);
    set3('uColB', pal.b);
    set3('uColC', pal.c);
    set3('uColD', pal.d);
    set3('uHi', pal.hi);
    set3('uCool', pal.cool);
    set3('uWarm', pal.warm);
    set3('uGlowCol', pal.glow);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick(ts) {
    if (!isTabActive || !isInViewport || document.hidden) {
      rafId = 0;
      return;
    }
    const dt = lastTs > 0 ? Math.min(0.06, Math.max(0.001, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;
    drawFrame(dt);
    // 若已完全停转且插值收敛，可降低空转频率；否则流畅 60fps
    rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!isTabActive || !isInViewport || document.hidden) return;
    if (!webglReady) initWebGL();
    if (!webglReady) return;
    if (!rafId) {
      lastTs = 0;
      drawFrame(0.016);
      if (!isReducedMotion()) {
        rafId = requestAnimationFrame(tick);
      }
    }
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTs = 0;
  }

  // ── 24h 可追溯平滑心情曲线（Catmull-Rom 转三次贝塞尔 + 光学渐变 + 悬停溯源） ──
  function mapMoodToCurveY(point) {
    const dom = String(point?.dominant || 'calm');
    const v = Number(point?.valenceM);
    const val = Number.isFinite(v) ? v : 0.05;
    // 将定性主导心境与底色 M 温和融合映射到画布纵坐标 [34..176]（无数字纵轴）
    const baseYByDom = {
      excite: 44,
      repaired: 52,
      longing: 66,
      afterglow: 74,
      calm: 106,
      mixed_soften: 120,
      empathy: 132,
      fatigue: 152,
      sulk: 162,
    };
    const anchor = baseYByDom[dom] ?? 106;
    return Math.max(30, Math.min(176, Math.round(anchor - val * 22)));
  }

  function buildSmoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    if (pts.length === 2) {
      const mx = (pts[0].x + pts[1].x) / 2;
      return `M ${pts[0].x} ${pts[0].y} C ${mx} ${pts[0].y}, ${mx} ${pts[1].y}, ${pts[1].x} ${pts[1].y}`;
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = Math.max(24, Math.min(182, p1.y + (p2.y - p0.y) / 6));
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = Math.max(24, Math.min(182, p2.y - (p3.y - p1.y) / 6));
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  }

  function fmtBjHhmm(tsMs) {
    const d = new Date(Number(tsMs) + 8 * 3600_000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

  function render24hCurve(mood) {
    const svg = document.getElementById('moodCurveSvg');
    const emptyEl = document.getElementById('moodCurveEmpty');
    const ttEl = document.getElementById('moodCurveTooltip');
    if (!svg) return;

    const nowMs = Date.now();
    const startMs = nowMs - 24 * 3_600_000;
    const rawPts = Array.isArray(mood?.history24h) ? mood.history24h.filter((p) => p && Number(p.tsMs) >= startMs) : [];

    // 保证至少有当前时刻锚点（绝不伪造虚构事件，仅绘制真实平稳基线到此刻）
    const curDom = String(mood?.dominant || 'calm');
    const curPreset = resolvePreset(curDom);
    const list = rawPts.length > 0 ? [...rawPts] : [];
    const lastPt = list[list.length - 1];
    if (!lastPt || (nowMs - Number(lastPt.tsMs)) > 5 * 60_000) {
      list.push({
        tsMs: nowMs,
        hhmm: fmtBjHhmm(nowMs),
        dominant: curDom,
        moodLabel: mood?.moodLabel || curPreset.label,
        valenceM: 0.05,
        reason: mood?.reason || curPreset.defaultReason,
        isCausalEvent: Boolean(mood?.reason),
      });
    }
    if (list.length === 1) {
      list.unshift({
        tsMs: startMs + 3_600_000,
        hhmm: fmtBjHhmm(startMs + 3_600_000),
        dominant: 'calm',
        moodLabel: '平稳松弛',
        valenceM: 0.05,
        reason: '静默记录起点',
        isCausalEvent: false,
      });
    }

    if (emptyEl) emptyEl.hidden = list.length > 0;

    const W = 960;
    const leftPad = 24;
    const rightPad = 24;
    const spanX = W - leftPad - rightPad;

    const pts = list.map((p) => {
      const ratio = clamp01((Number(p.tsMs) - startMs) / (24 * 3_600_000));
      const pr = resolvePreset(p.dominant);
      return {
        ...p,
        x: leftPad + ratio * spanX,
        y: mapMoodToCurveY(p),
        color: pr.curveColor,
        label: p.moodLabel || pr.label,
        reasonText: p.reason || pr.defaultReason,
        timeText: p.hhmm || fmtBjHhmm(p.tsMs),
      };
    });

    const lineD = buildSmoothPath(pts);
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} 192 L ${pts[0].x.toFixed(1)} 192 Z`;

    // 动态生成与真实轨迹同频的冷/粉紫光学渐变色标（绝无脏橙/刺红）
    const stopsHtml = pts.map((p, idx) => {
      const pct = pts.length === 1 ? 100 : Math.round((idx / (pts.length - 1)) * 100);
      return `<stop offset="${pct}%" stop-color="${p.color}"/>`;
    }).join('');

    // 底部 6 个整点时间刻度
    const tickFracs = [0, 0.25, 0.5, 0.75, 1];
    const ticksHtml = tickFracs.map((f, idx) => {
      const x = leftPad + f * spanX;
      const tMs = startMs + f * 24 * 3_600_000;
      const txt = idx === tickFracs.length - 1 ? '此刻' : fmtBjHhmm(tMs);
      const anchor = idx === 0 ? 'start' : (idx === tickFracs.length - 1 ? 'end' : 'middle');
      const fill = idx === tickFracs.length - 1 ? 'rgba(240,245,255,0.78)' : 'rgba(205,215,238,0.36)';
      return `<text x="${x.toFixed(1)}" y="212" text-anchor="${anchor}" fill="${fill}" font-size="11">${txt}</text>`;
    }).join('');

    const nodesHtml = pts.map((p, idx) => {
      const isLast = idx === pts.length - 1;
      const isCausal = Boolean(p.isCausalEvent || isLast);
      if (!isCausal && pts.length > 14 && idx % 2 === 1) return '';
      const r = isLast ? 7 : (p.isCausalEvent ? 5.5 : 3.5);
      const stroke = isLast ? '#ffffff' : '#090c14';
      const sw = isLast ? 2 : 2;
      const filterAttr = isLast ? ' filter="url(#moGlow)"' : '';
      return `<circle class="mo-curve-node" data-mo-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${p.color}" stroke="${stroke}" stroke-width="${sw}"${filterAttr}/>`;
    }).join('');

    svg.innerHTML = `
      <defs>
        <linearGradient id="moLineGrad" x1="${leftPad}" y1="0" x2="${W - rightPad}" y2="0" gradientUnits="userSpaceOnUse">
          ${stopsHtml}
        </linearGradient>
        <linearGradient id="moAreaGrad" x1="0" y1="24" x2="0" y2="192" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="${curPreset.from}" stop-opacity="0.20"/>
          <stop offset="60%" stop-color="${curPreset.to}" stop-opacity="0.06"/>
          <stop offset="100%" stop-color="${curPreset.to}" stop-opacity="0"/>
        </linearGradient>
        <filter id="moGlow" x="-25%" y="-40%" width="150%" height="180%">
          <feGaussianBlur stdDeviation="5" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <line x1="${leftPad}" y1="46" x2="${W - rightPad}" y2="46" stroke="rgba(255,255,255,0.045)" stroke-dasharray="3 6"/>
      <line x1="${leftPad}" y1="106" x2="${W - rightPad}" y2="106" stroke="rgba(255,255,255,0.07)"/>
      <line x1="${leftPad}" y1="162" x2="${W - rightPad}" y2="162" stroke="rgba(255,255,255,0.045)" stroke-dasharray="3 6"/>
      <line id="moCrosshair" x1="-10" y1="20" x2="-10" y2="192" stroke="rgba(255,255,255,0.16)" stroke-dasharray="2 4" opacity="0"/>
      <path d="${areaD}" fill="url(#moAreaGrad)"/>
      <path d="${lineD}" stroke="url(#moLineGrad)" stroke-width="3" stroke-linecap="round" fill="none" filter="url(#moGlow)"/>
      <path d="${lineD}" stroke="rgba(255,255,255,0.58)" stroke-width="0.95" stroke-linecap="round" fill="none"/>
      ${nodesHtml}
      ${ticksHtml}
    `;

    // 悬停/点击节点溯源交互（丝滑跟踪毛玻璃气泡）
    const stage = svg.parentElement;
    const cross = svg.querySelector('#moCrosshair');
    const showPoint = (idx) => {
      const p = pts[idx];
      if (!p || !ttEl || !stage) return;
      svg.querySelectorAll('.mo-curve-node.is-active').forEach((el) => el.classList.remove('is-active'));
      svg.querySelector(`.mo-curve-node[data-mo-idx="${idx}"]`)?.classList.add('is-active');
      if (cross) {
        cross.setAttribute('x1', p.x.toFixed(1));
        cross.setAttribute('x2', p.x.toFixed(1));
        cross.setAttribute('opacity', '1');
      }
      const ttDot = ttEl.querySelector('.mo-tt-dot');
      const ttLabel = ttEl.querySelector('.mo-tt-label');
      const ttTime = ttEl.querySelector('.mo-tt-time');
      const ttReason = ttEl.querySelector('.mo-tt-reason');
      if (ttDot) { ttDot.style.background = p.color; ttDot.style.boxShadow = `0 0 8px ${p.color}`; }
      if (ttLabel) ttLabel.textContent = p.label;
      if (ttTime) ttTime.textContent = p.timeText;
      if (ttReason) ttReason.textContent = p.reasonText;

      const stageW = stage.clientWidth || 800;
      const pxX = (p.x / W) * stageW;
      const ttW = Math.min(340, stageW - 24);
      const leftPx = Math.max(12, Math.min(stageW - ttW - 12, pxX - ttW / 2));
      ttEl.style.left = `${Math.round(leftPx)}px`;
      ttEl.style.top = p.y < 95 ? '118px' : '14px';
      ttEl.classList.add('is-visible');
    };

    const hidePoint = () => {
      svg.querySelectorAll('.mo-curve-node.is-active').forEach((el) => el.classList.remove('is-active'));
      if (cross) cross.setAttribute('opacity', '0');
      ttEl?.classList.remove('is-visible');
    };

    svg.onpointermove = (ev) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const relX = ((ev.clientX - rect.left) / rect.width) * W;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pts.length; i += 1) {
        const d = Math.abs(pts[i].x - relX);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      }
      if (bestDist <= 85) showPoint(bestIdx);
      else hidePoint();
    };
    svg.onpointerleave = hidePoint;
  }

  function applyMoodToView(mood) {
    currentMood = mood || { dominant: 'calm', moodLabel: '平稳松弛', reason: '' };
    const dom = String(currentMood.dominant || 'calm');
    targetPreset = resolvePreset(dom);
    if (!hasHydratedMood) {
      hasHydratedMood = true;
      live.from = hexToRgb(targetPreset.from);
      live.to = hexToRgb(targetPreset.to);
      live.speed = targetPreset.speed;
      live.warp = targetPreset.warp;
      live.ridge = targetPreset.ridge;
      live.sharp = targetPreset.sharp;
      live.zoom = targetPreset.zoom;
      live.exposure = targetPreset.exposure;
      live.mute = targetPreset.mute;
      live.glow = targetPreset.glow;
      live.rim = targetPreset.rim;
      live.fade = targetPreset.fade;
      if (webglReady) drawFrame(0.016);
    }

    const hero = document.getElementById('moodHeroStage');
    const host = document.getElementById('moodOrbHost');
    if (hero) {
      hero.style.setProperty('--mo-ambient-a', targetPreset.ambientA);
      hero.style.setProperty('--mo-ambient-b', targetPreset.ambientB);
      hero.style.setProperty('--mo-from', targetPreset.from);
      hero.style.setProperty('--mo-to', targetPreset.to);
    }
    if (host) {
      host.setAttribute('data-still', targetPreset.still ? 'true' : 'false');
      host.setAttribute('aria-label', `此刻心境：${currentMood.moodLabel || targetPreset.label}`);
    }

    const stateEl = document.getElementById('moodHintState');
    const sepEl = document.getElementById('moodHintSep');
    const reasonEl = document.getElementById('moodHintReason');
    const dotEl = document.getElementById('moodHintDot');
    const displayLabel = currentMood.moodLabel || targetPreset.label;
    const displayReason = String(currentMood.reason || targetPreset.defaultReason || '').trim();
    if (stateEl) stateEl.textContent = displayLabel;
    if (reasonEl) reasonEl.textContent = displayReason;
    if (sepEl) sepEl.hidden = !displayReason;
    if (dotEl) {
      dotEl.style.background = targetPreset.from;
      dotEl.style.boxShadow = targetPreset.still ? 'none' : `0 0 10px ${targetPreset.from}`;
      dotEl.style.opacity = targetPreset.still ? '0.45' : '1';
    }

    render24hCurve(currentMood);
  }

  async function fetchMoodData() {
    try {
      const res = await globalScope.api?.('/api/v3/autonomy/mood');
      if (res?.ok && res.mood) {
        applyMoodToView(res.mood);
      } else if (!currentMood) {
        applyMoodToView({ dominant: 'calm', moodLabel: '平稳松弛', reason: '' });
      }
    } catch {
      if (!currentMood) applyMoodToView({ dominant: 'calm', moodLabel: '平稳松弛', reason: '' });
    }
  }

  function ensureObservers() {
    const hero = document.getElementById('moodHeroStage');
    if (hero && !ioObserver && typeof IntersectionObserver !== 'undefined') {
      ioObserver = new IntersectionObserver((entries) => {
        isInViewport = Boolean(entries[0]?.isIntersecting);
        if (isInViewport && isTabActive) startLoop();
        else stopLoop();
      }, { threshold: 0.05 });
      ioObserver.observe(hero);
    }
    if (!globalScope.__moVisBound) {
      globalScope.__moVisBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopLoop();
        else if (isTabActive && isInViewport) startLoop();
      });
    }
  }

  function syncOverviewMoodOrb(active) {
    isTabActive = Boolean(active);
    ensureObservers();
    if (isTabActive) {
      void fetchMoodData();
      startLoop();
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          if (isTabActive && !document.hidden) void fetchMoodData();
        }, 20_000);
      }
    } else {
      stopLoop();
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }
  }

  globalScope.syncOverviewMoodOrb = syncOverviewMoodOrb;
  globalScope.refreshMoodOrbView = fetchMoodData;
})(window);
