/**
 * 「世界的尽头」高并发丝绸光纤矩阵 + 万线级原生 WebGL 全维神经星环引擎
 * (public/views/services/world-end-canvas.js)
 *
 * 视觉对标：Cloudflare Radar / Stripe Globe / Palantir Gotham / Linear Precision / ANP MATRIX
 *
 * 1) 四列光纤矩阵（Canvas 2D · 高并发丝绸织锦）：
 *    - 680+ 股恒定 0.55px 极细发丝贝塞尔光纤，全高交叉密织，彻底消除列间黑色空洞
 *    - 240+ 道沉稳从容的并发微光子流（低速平稳、高并发量，呈现 Agent 海量并行学习吞吐感）
 *    - 悬停某张卡片：线宽绝不变粗（恒定 0.55px），柔和克制提亮关联上下游通路，非关联线退暗
 *    - 物理断电：全动画零帧停摆、光子清零、退为低对比暗灰静帧
 * 2) 全维记忆神经星环（原生零依赖 WebGL · 11,500+ 发丝神经线 + 520 并发突触冲动 + 48 扇区刻纹星环）：
 *    - 不透明黑曜石帧缓冲 + 硬件 Additive Blending，极低单线 alpha 叠出电影级体积丝绸光茧
 *    - 双层球体结构（致密核心茧球 + 外层扩散突触网）映射真实长期记忆 cards/edges 与主人蒸馏档案
 *    - GPU 顶点着色器 120fps 形变：「聚球星环」<->「五翼展开」+ 顶部 L0/L1/L2/蒸馏/盲区独立聚焦
 *    - 纯视觉观赏，零弹窗零点击浮标；断电时彻底停转
 */
(function initService_world_end_canvas(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const CLUSTER_INDEX = { L0: 0, L1: 1, L2: 2, distill: 3, blindspot: 4 };
    const CLUSTER_RGB = [
      [0.16, 0.88, 0.74], // 0: L0 核心记忆 (emerald-teal)
      [0.24, 0.76, 0.99], // 1: L1 近期片段 (glacier cyan-blue)
      [0.54, 0.58, 0.98], // 2: L2 归档事实 (deep indigo)
      [0.78, 0.52, 0.99], // 3: 主人蒸馏档案 (orchid violet)
      [0.98, 0.68, 0.22], // 4: 视角与盲区 (warm amber-gold)
    ];
    const CLUSTER_SPHERE_CENTERS = [
      [-0.24, 0.08, 0.14],
      [0.26, -0.06, 0.14],
      [0.10, -0.24, -0.16],
      [-0.10, 0.26, -0.14],
      [0.01, -0.01, 0.04],
    ];
    const CLUSTER_WING_CENTERS = [
      [-0.86, -0.04, 0.10],
      [0.86, 0.08, 0.08],
      [-0.04, 0.68, -0.10],
      [0.08, -0.70, -0.08],
      [0.0, 0.02, 0.06],
    ];

    function hashUnit(str, salt) {
      let h = 2166136261 ^ (salt || 0);
      const s = String(str || '');
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 100000) / 100000;
    }

    function mat4Perspective(fovRad, aspect, near, far) {
      const f = 1.0 / Math.tan(fovRad * 0.5);
      const nf = 1 / (near - far);
      return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, (2 * far * near) * nf, 0,
      ]);
    }

    function mat4Mul(a, b) {
      const out = new Float32Array(16);
      for (let i = 0; i < 4; i += 1) {
        const ai0 = a[i], ai1 = a[i + 4], ai2 = a[i + 8], ai3 = a[i + 12];
        out[i]      = ai0 * b[0]  + ai1 * b[1]  + ai2 * b[2]  + ai3 * b[3];
        out[i + 4]  = ai0 * b[4]  + ai1 * b[5]  + ai2 * b[6]  + ai3 * b[7];
        out[i + 8]  = ai0 * b[8]  + ai1 * b[9]  + ai2 * b[10] + ai3 * b[11];
        out[i + 12] = ai0 * b[12] + ai1 * b[13] + ai2 * b[14] + ai3 * b[15];
      }
      return out;
    }

    function mat4Camera(rotX, rotY, dist) {
      const cx = Math.cos(rotX), sx = Math.sin(rotX);
      const cy = Math.cos(rotY), sy = Math.sin(rotY);
      const mRotY = new Float32Array([
        cy, 0, -sy, 0,
        0,  1,  0,  0,
        sy, 0,  cy, 0,
        0,  0,  0,  1,
      ]);
      const mRotX = new Float32Array([
        1,  0,   0,  0,
        0,  cx,  sx, 0,
        0, -sx,  cx, 0,
        0,  0,   0,  1,
      ]);
      const mTrans = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, -dist, 1,
      ]);
      return mat4Mul(mTrans, mat4Mul(mRotX, mRotY));
    }

    function compileShader(gl, type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    function createProgram(gl, vsSrc, fsSrc) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return null;
      }
      return prog;
    }

    // ================= WEBGL SHADERS =================
    const NEURAL_VS = `
      precision highp float;
      attribute vec3 aPosS;
      attribute vec3 aPosW;
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aCluster;
      attribute float aSize;

      uniform mat4 uProj;
      uniform mat4 uView;
      uniform float uMorph;
      uniform float uTime;
      uniform float uFilter;
      uniform float uPower;
      uniform float uDpr;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec3 p = mix(aPosS, aPosW, uMorph);
        float wave = sin(uTime * 0.65 + p.x * 4.2 + p.y * 3.5 + p.z * 3.1) * 0.011 * uPower;
        p += normalize(p + vec3(0.0001)) * wave;

        vec4 mv = uView * vec4(p, 1.0);
        gl_Position = uProj * mv;

        float depthFade = clamp(smoothstep(-5.2, -1.7, mv.z), 0.24, 1.0);
        float filterBoost = (uFilter < -0.5)
          ? 1.0
          : (abs(aCluster - uFilter) < 0.25 ? 1.65 : 0.04);
        float powerDim = mix(0.24, 1.0, uPower);

        float lum = dot(aColor, vec3(0.299, 0.587, 0.114));
        vColor = mix(vec3(lum), aColor, mix(0.10, 1.0, uPower));
        vAlpha = aAlpha * depthFade * filterBoost * powerDim;

        float ptScale = (2.65 / max(1.0, -mv.z)) * uDpr;
        gl_PointSize = clamp(aSize * ptScale, 1.1, 175.0);
      }
    `;

    const LINE_FS = `
      precision highp float;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.002) discard;
        gl_FragColor = vec4(vColor, vAlpha);
      }
    `;

    const POINT_FS = `
      precision highp float;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float r2 = dot(uv, uv);
        if (r2 > 0.25) discard;
        float core = exp(-r2 * 48.0);
        float halo = exp(-r2 * 10.0) * 0.48;
        vec3 col = mix(vColor, vec3(1.0), core * 0.82);
        float a = (core + halo) * vAlpha;
        gl_FragColor = vec4(col, a);
      }
    `;

    const RING_VS = `
      precision highp float;
      attribute vec3 aPos;
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aSpinGroup;
      attribute float aSize;

      uniform mat4 uProj;
      uniform mat4 uView;
      uniform float uTime;
      uniform float uMorph;
      uniform float uPower;
      uniform float uDpr;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float angle = 0.0;
        if (aSpinGroup > 0.5 && aSpinGroup < 1.5) angle = uTime * 0.068 * uPower;
        else if (aSpinGroup > 1.5 && aSpinGroup < 2.5) angle = -uTime * 0.042 * uPower;

        float ca = cos(angle), sa = sin(angle);
        vec3 p = vec3(
          aPos.x * ca - aPos.y * sa,
          aPos.x * sa + aPos.y * ca,
          aPos.z
        );

        float ringScale = mix(1.0, 0.56, uMorph);
        if (aSpinGroup < 2.5) {
          p *= ringScale;
        }

        // Fixed graceful cinematic oblique tilt (~28 deg)
        float tx = 0.34, ty = -0.50;
        float cy = cos(ty), sy = sin(ty);
        vec3 p1 = vec3(p.x * cy - p.z * sy, p.y, p.x * sy + p.z * cy);
        float cx = cos(tx), sx = sin(tx);
        vec3 p2 = vec3(p1.x, p1.y * cx - p1.z * sx, p1.y * sx + p1.z * cx);

        vec4 mv = uView * vec4(p2, 1.0);
        gl_Position = uProj * mv;

        float depthFade = clamp(smoothstep(-5.4, -1.6, mv.z), 0.18, 1.0);
        float rayFade = (aSpinGroup > 2.5) ? (1.0 - uMorph * 0.92) : 1.0;
        float powerDim = mix(0.24, 1.0, uPower);

        float lum = dot(aColor, vec3(0.299, 0.587, 0.114));
        vColor = mix(vec3(lum), aColor, mix(0.10, 1.0, uPower));
        vAlpha = aAlpha * depthFade * rayFade * powerDim;
        gl_PointSize = clamp(aSize * uDpr * (2.5 / max(1.0, -mv.z)), 1.0, 4.5);
      }
    `;

    // Build monumental 48-sector 3D precision engraved ring + 180 prism rays + deep-space dashes
    function buildRingGeometry() {
      const lineVerts = [];
      const dotVerts = [];
      const pushLine = (x0, y0, z0, x1, y1, z1, r, g, b, a0, a1, grp) => {
        lineVerts.push(x0, y0, z0, r, g, b, a0, grp, 1.0);
        lineVerts.push(x1, y1, z1, r, g, b, a1, grp, 1.0);
      };
      const pushDot = (x, y, z, r, g, b, a, grp, sz) => {
        dotVerts.push(x, y, z, r, g, b, a, grp, sz);
      };

      // 1. Seven nested concentric metallic bevel hairlines
      const rings = [
        { rad: 1.38, z: 0.034, a: 0.24, grp: 2 },
        { rad: 1.32, z: 0.024, a: 0.68, grp: 2 },
        { rad: 1.26, z: 0.014, a: 0.38, grp: 1 },
        { rad: 1.13, z: 0.004, a: 0.26, grp: 1 },
        { rad: 1.08, z: -0.002, a: 0.42, grp: 1 },
        { rad: 0.99, z: -0.014, a: 0.72, grp: 1 },
        { rad: 0.95, z: -0.024, a: 0.28, grp: 2 },
      ];
      const segs = 200;
      rings.forEach((rg) => {
        for (let i = 0; i < segs; i += 1) {
          const a0 = (i / segs) * Math.PI * 2;
          const a1 = ((i + 1) / segs) * Math.PI * 2;
          pushLine(
            Math.cos(a0) * rg.rad, Math.sin(a0) * rg.rad, rg.z,
            Math.cos(a1) * rg.rad, Math.sin(a1) * rg.rad, rg.z,
            0.88, 0.92, 1.0, rg.a, rg.a, rg.grp
          );
        }
      });

      // 2. 420 Ultra-Fine Outer Vernier Compass Ticks
      for (let i = 0; i < 420; i += 1) {
        const ang = (i / 420) * Math.PI * 2;
        const major = i % 15 === 0;
        const mid = i % 5 === 0;
        const r0 = major ? 1.29 : 1.32;
        const r1 = major ? 1.41 : (mid ? 1.375 : 1.35);
        const alpha = major ? 0.78 : (mid ? 0.42 : 0.19);
        pushLine(
          Math.cos(ang) * r0, Math.sin(ang) * r0, 0.024,
          Math.cos(ang) * r1, Math.sin(ang) * r1, 0.026,
          0.92, 0.95, 1.0, alpha, alpha * 0.72, 2
        );
      }

      // 3. 48 High-Density Engraved Micro-Data Sectors (1:1 video 00:22!)
      const sectorCount = 48;
      const secArc = (Math.PI * 2) / sectorCount;
      for (let s = 0; s < sectorCount; s += 1) {
        const a0 = s * secArc;
        pushLine(
          Math.cos(a0) * 0.99, Math.sin(a0) * 0.99, -0.012,
          Math.cos(a0) * 1.26, Math.sin(a0) * 1.26, 0.014,
          0.90, 0.94, 1.0, 0.28, 0.28, 1
        );

        const kind = s % 3;
        if (kind === 0) {
          for (let b = 0; b < 10; b += 1) {
            const ba = a0 + secArc * (0.08 + (b / 10) * 0.84);
            const len = 0.04 + hashUnit(`sb-${s}-${b}`, 5) * 0.20;
            const rStart = 1.01;
            const rEnd = rStart + len;
            const a = 0.24 + (b % 2 === 0 ? 0.28 : 0.08);
            pushLine(
              Math.cos(ba) * rStart, Math.sin(ba) * rStart, 0.0,
              Math.cos(ba) * rEnd, Math.sin(ba) * rEnd, 0.008,
              0.88, 0.92, 0.99, a, a * 0.8, 1
            );
          }
        } else if (kind === 1) {
          for (let rr = 0; rr < 7; rr += 1) {
            for (let cc = 0; cc < 9; cc += 1) {
              if (hashUnit(`qm-${s}-${rr}-${cc}`, 17) > 0.38) {
                const da = a0 + secArc * (0.09 + (cc / 9) * 0.82);
                const dr = 1.015 + (rr / 7) * 0.21;
                const br = hashUnit(`qmb-${s}-${rr}-${cc}`, 29) > 0.50;
                pushDot(
                  Math.cos(da) * dr, Math.sin(da) * dr, 0.005,
                  0.92, 0.96, 1.0, br ? 0.78 : 0.36, 1, br ? 2.2 : 1.5
                );
              }
            }
          }
        } else {
          for (let row = 0; row < 6; row += 1) {
            const dr = 1.02 + row * 0.040;
            const segStart = a0 + secArc * 0.09;
            const segEnd = a0 + secArc * (0.36 + hashUnit(`ca-${s}-${row}`, 31) * 0.55);
            const steps = 4;
            for (let k = 0; k < steps; k += 1) {
              const t0 = segStart + ((segEnd - segStart) * k) / steps;
              const t1 = segStart + ((segEnd - segStart) * (k + 1)) / steps;
              pushLine(
                Math.cos(t0) * dr, Math.sin(t0) * dr, 0.002,
                Math.cos(t1) * dr, Math.sin(t1) * dr, 0.002,
                0.86, 0.91, 0.99, 0.40, 0.40, 1
              );
            }
          }
        }
      }

      // 4. 180 Right-Rim Chromatic Prism Spectral Dispersion Rays (00:00–00:05 & 00:20–00:22)
      const prismPalette = [
        [1.00, 1.00, 1.00],
        [0.48, 0.86, 1.00],
        [0.92, 0.54, 0.99],
        [1.00, 0.86, 0.46],
        [0.38, 0.95, 0.84],
      ];
      for (let i = 0; i < 180; i += 1) {
        const ang = -0.92 + (i / 180) * 1.84;
        const r0 = 1.24 + hashUnit(`pr0-${i}`, 7) * 0.16;
        const burst = (i % 19 === 0 || i % 19 === 1 || i % 19 === 2 || i % 19 === 3) ? 1.85 : 0.72;
        const len = (0.38 + hashUnit(`prl-${i}`, 13) * 0.98) * burst;
        const x0 = Math.cos(ang) * r0;
        const y0 = Math.sin(ang) * r0;
        const x1 = x0 + len * 1.42;
        const y1 = y0 + Math.sin(ang) * len * 0.26;
        const [pr, pg, pb] = prismPalette[i % prismPalette.length];
        const aHead = burst > 1.2 ? 0.52 : 0.22;
        pushLine(x0, y0, 0.022, x1, y1, 0.022, pr, pg, pb, aHead, 0.0, 3);
      }

      // 5. Outer Deep-Space Micro Radial Star-Dashes
      for (let i = 0; i < 120; i += 1) {
        const ang = hashUnit(`sdA-${i}`, 41) * Math.PI * 2;
        const d0 = 1.50 + hashUnit(`sdD-${i}`, 43) * 1.35;
        const len = 0.04 + hashUnit(`sdL-${i}`, 47) * 0.10;
        const z = (hashUnit(`sdZ-${i}`, 53) - 0.5) * 1.2;
        pushLine(
          Math.cos(ang) * d0, Math.sin(ang) * d0, z,
          Math.cos(ang) * (d0 + len), Math.sin(ang) * (d0 + len), z,
          0.82, 0.88, 0.98, 0.15, 0.02, 3
        );
      }

      return {
        lineData: new Float32Array(lineVerts),
        lineCount: lineVerts.length / 9,
        dotData: new Float32Array(dotVerts),
        dotCount: dotVerts.length / 9,
      };
    }

    function createWorldEndCanvasController(opts) {
      const stageEl = opts.matrixStage;
      const fiberCanvas = opts.fiberCanvas;
      const orbitalStage = opts.orbitalStage;
      const orbitalCanvas = opts.orbitalCanvas;

      const fCtx = fiberCanvas ? fiberCanvas.getContext('2d') : null;
      const gl = orbitalCanvas
        ? (orbitalCanvas.getContext('webgl', { alpha: false, antialias: true })
          || orbitalCanvas.getContext('experimental-webgl', { alpha: false, antialias: true }))
        : null;

      let active = false;
      let poweredOn = false;
      let mode = 'matrix';
      let hoveredCardId = null;
      let surgeStart = 0;
      let surgeUntil = 0;
      let rafId = 0;

      // Matrix high-concurrency fiber topology
      let fibers = [];
      let pulses = [];
      let portAnchors = [];
      let busRect = null;
      let adjacencyMap = new Map();

      // WebGL Neural Star-Ring State
      let glReady = false;
      let lineProg = null;
      let pointProg = null;
      let ringProg = null;
      let neuralLineBuf = null;
      let neuralLineCount = 0;
      let neuralPtBuf = null;
      let neuralPtCount = 0;
      let sparkBuf = null;
      let sparkData = null;
      let sparkSpecs = [];
      let ringLineBuf = null;
      let ringLineCount = 0;
      let ringDotBuf = null;
      let ringDotCount = 0;
      let cachedNodes = [];
      let cachedEdges = [];

      let selectedClusterIdx = -1;
      let wingMorphTarget = 0;
      let wingMorph = 0;
      let rotY = 0.22;
      let rotX = 0.14;
      let targetRotY = 0.22;
      let targetRotX = 0.14;
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let frozenTimeSec = 1.8;
      let lastTs = 0;

      function initWebGL() {
        if (!gl || glReady) return;
        lineProg = createProgram(gl, NEURAL_VS, LINE_FS);
        pointProg = createProgram(gl, NEURAL_VS, POINT_FS);
        ringProg = createProgram(gl, RING_VS, LINE_FS);
        if (!lineProg || !pointProg || !ringProg) return;

        const ringGeo = buildRingGeometry();
        ringLineBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, ringLineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, ringGeo.lineData, gl.STATIC_DRAW);
        ringLineCount = ringGeo.lineCount;

        ringDotBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, ringDotBuf);
        gl.bufferData(gl.ARRAY_BUFFER, ringGeo.dotData, gl.STATIC_DRAW);
        ringDotCount = ringGeo.dotCount;

        neuralLineBuf = gl.createBuffer();
        neuralPtBuf = gl.createBuffer();
        sparkBuf = gl.createBuffer();
        glReady = true;
      }

      // Build 520+ neurons & 11,500+ gossamer GPU filaments + 520 concurrent synaptic sparks!
      function uploadNeuralGeometry(memSnapshot, ownerProfileItems) {
        if (!gl) return;
        initWebGL();
        if (!glReady) return;

        const cards = Array.isArray(memSnapshot?.cards) ? memSnapshot.cards : [];
        const rawEdges = Array.isArray(memSnapshot?.edges) ? memSnapshot.edges : [];
        const profItems = Array.isArray(ownerProfileItems) ? ownerProfileItems : [];

        const nodes = [];
        const idToIdx = new Map();

        const addNode = (id, clusterIdx, isPrimary, shellLayer) => {
          const sc = CLUSTER_SPHERE_CENTERS[clusterIdx] || CLUSTER_SPHERE_CENTERS[1];
          const wc = CLUSTER_WING_CENTERS[clusterIdx] || CLUSTER_WING_CENTERS[1];
          const u = hashUnit(id, 11);
          const v = hashUnit(id, 23);
          const theta = u * Math.PI * 2;
          const phi = Math.acos(2 * v - 1);
          const ox = Math.sin(phi) * Math.cos(theta);
          const oy = Math.sin(phi) * Math.sin(theta);
          const oz = Math.cos(phi);

          // Dual-shell volumetric distribution: dense core silk cocoon + outer neural crown
          const rS = isPrimary
            ? (0.12 + Math.cbrt(hashUnit(id, 37)) * 0.56)
            : (shellLayer === 0
              ? (0.04 + Math.cbrt(hashUnit(id, 37)) * 0.54)
              : (0.48 + hashUnit(id, 39) * 0.42));
          const rW = 0.06 + Math.cbrt(hashUnit(id, 43)) * 0.36;

          let sx = sc[0] * (shellLayer === 1 ? 0.55 : 1.0) + ox * rS;
          let sy = sc[1] * (shellLayer === 1 ? 0.55 : 1.0) + oy * rS;
          let sz = sc[2] * (shellLayer === 1 ? 0.55 : 1.0) + oz * rS;
          const dLen = Math.hypot(sx, sy, sz);
          if (dLen > 0.945) {
            const k = 0.945 / dLen;
            sx *= k; sy *= k; sz *= k;
          }

          const idx = nodes.length;
          if (isPrimary) idToIdx.set(id, idx);
          const rgb = CLUSTER_RGB[clusterIdx] || CLUSTER_RGB[1];
          const silverMix = isPrimary ? 0.32 : (shellLayer === 0 ? 0.48 : 0.24) * hashUnit(id, 61);
          nodes.push({
            sx, sy, sz,
            wx: wc[0] + ox * rW,
            wy: wc[1] + oy * rW,
            wz: wc[2] + oz * rW,
            r: rgb[0] * (1 - silverMix) + silverMix,
            g: rgb[1] * (1 - silverMix) + silverMix,
            b: rgb[2] * (1 - silverMix) + silverMix,
            clusterIdx,
            isPrimary,
            size: isPrimary ? (clusterIdx === 0 ? 9.5 : 7.4) : (1.8 + hashUnit(id, 71) * 2.6),
            alpha: isPrimary ? 0.95 : (0.30 + hashUnit(id, 73) * 0.38),
          });
        };

        cards.forEach((c) => {
          const ci = CLUSTER_INDEX[c.tier] ?? 1;
          addNode(String(c.id), ci, true, 0);
        });
        profItems.forEach((it) => {
          const ci = it.category === 'blindspot' ? 4 : 3;
          addNode(`we:${it.id}`, ci, true, 0);
        });

        // 500 organic spherical neurons (100 per dimension: 60 core + 40 outer crown) -> ~11,500 silk threads!
        for (let cl = 0; cl < 5; cl += 1) {
          for (let i = 0; i < 100; i += 1) {
            addNode(`syn-${cl}-${i}`, cl, false, i < 60 ? 0 : 1);
          }
        }

        const edges = [];
        rawEdges.forEach((e) => {
          const ia = idToIdx.get(String(e.from_id));
          const ib = idToIdx.get(String(e.to_id));
          if (ia !== undefined && ib !== undefined && ia !== ib) {
            edges.push({ a: ia, b: ib, alpha: 0.42, real: true });
          }
        });

        // High-density gossamer web: 17,000+ radiant silk strands + luminous inner diameter chords
        const dMaxSame = 0.48;
        const dMaxCross = 0.44;
        const maxEdges = 17500;
        for (let i = 0; i < nodes.length && edges.length < maxEdges; i += 1) {
          let deg = 0;
          const ni = nodes[i];
          const maxDeg = ni.isPrimary ? 44 : 32;
          for (let j = i + 1; j < nodes.length && deg < maxDeg && edges.length < maxEdges; j += 1) {
            const nj = nodes[j];
            const d = Math.hypot(ni.sx - nj.sx, ni.sy - nj.sy, ni.sz - nj.sz);
            const same = ni.clusterIdx === nj.clusterIdx;
            if (same && d < dMaxSame) {
              const falloff = 1.0 - (d / dMaxSame) * (d / dMaxSame);
              edges.push({ a: i, b: j, alpha: 0.048 + falloff * 0.135, real: Boolean(ni.isPrimary && nj.isPrimary) });
              deg += 1;
            } else if (!same && d < dMaxCross && hashUnit(`ce-${i}-${j}`, 97) < 0.28) {
              const falloff = 1.0 - (d / dMaxCross) * (d / dMaxCross);
              edges.push({ a: i, b: j, alpha: 0.032 + falloff * 0.082, real: false });
              deg += 1;
            }
          }
        }
        // Long translucent silk chords traversing the core (creates video 00:00-00:04 crystalline core density!)
        for (let k = 0; k < 650 && edges.length < maxEdges; k += 1) {
          const ia = Math.floor(hashUnit(`chA-${k}`, 131) * nodes.length);
          const ib = Math.floor(hashUnit(`chB-${k}`, 137) * nodes.length);
          if (ia !== ib) {
            edges.push({ a: ia, b: ib, alpha: 0.038, real: false });
          }
        }

        const lineArr = new Float32Array(edges.length * 2 * 12);
        let lo = 0;
        for (let i = 0; i < edges.length; i += 1) {
          const e = edges[i];
          const na = nodes[e.a];
          const nb = nodes[e.b];
          lineArr[lo++] = na.sx; lineArr[lo++] = na.sy; lineArr[lo++] = na.sz;
          lineArr[lo++] = na.wx; lineArr[lo++] = na.wy; lineArr[lo++] = na.wz;
          lineArr[lo++] = na.r;  lineArr[lo++] = na.g;  lineArr[lo++] = na.b;
          lineArr[lo++] = e.alpha; lineArr[lo++] = na.clusterIdx; lineArr[lo++] = 1.0;

          lineArr[lo++] = nb.sx; lineArr[lo++] = nb.sy; lineArr[lo++] = nb.sz;
          lineArr[lo++] = nb.wx; lineArr[lo++] = nb.wy; lineArr[lo++] = nb.wz;
          lineArr[lo++] = nb.r;  lineArr[lo++] = nb.g;  lineArr[lo++] = nb.b;
          lineArr[lo++] = e.alpha; lineArr[lo++] = nb.clusterIdx; lineArr[lo++] = 1.0;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, neuralLineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, lineArr, gl.STATIC_DRAW);
        neuralLineCount = edges.length * 2;

        // Pack point buffer (+ 5 volumetric cluster mist halos + 3 radiant silver-white neural nuclei)
        const ptArr = new Float32Array((nodes.length + 8) * 12);
        let po = 0;
        for (let i = 0; i < nodes.length; i += 1) {
          const n = nodes[i];
          ptArr[po++] = n.sx; ptArr[po++] = n.sy; ptArr[po++] = n.sz;
          ptArr[po++] = n.wx; ptArr[po++] = n.wy; ptArr[po++] = n.wz;
          ptArr[po++] = n.r;  ptArr[po++] = n.g;  ptArr[po++] = n.b;
          ptArr[po++] = n.alpha; ptArr[po++] = n.clusterIdx; ptArr[po++] = n.size;
        }
        for (let cl = 0; cl < 5; cl += 1) {
          const sc = CLUSTER_SPHERE_CENTERS[cl];
          const wc = CLUSTER_WING_CENTERS[cl];
          const rgb = CLUSTER_RGB[cl];
          ptArr[po++] = sc[0]; ptArr[po++] = sc[1]; ptArr[po++] = sc[2];
          ptArr[po++] = wc[0]; ptArr[po++] = wc[1]; ptArr[po++] = wc[2];
          ptArr[po++] = rgb[0]; ptArr[po++] = rgb[1]; ptArr[po++] = rgb[2];
          ptArr[po++] = 0.17; ptArr[po++] = cl; ptArr[po++] = 96.0;
        }
        // Three luminous white-silver core neural hubs (like video 00:00-00:05 radiant beacons)
        const hubs = [
          [0.14, 0.06, 0.08, 0.48, 52.0, 0],
          [-0.22, -0.14, 0.16, 0.34, 38.0, 1],
          [0.04, 0.26, -0.12, 0.30, 34.0, 3],
        ];
        hubs.forEach(([hx, hy, hz, ha, hs, hc]) => {
          ptArr[po++] = hx; ptArr[po++] = hy; ptArr[po++] = hz;
          ptArr[po++] = hx * 0.5; ptArr[po++] = hy * 0.5; ptArr[po++] = hz * 0.5;
          ptArr[po++] = 0.96; ptArr[po++] = 0.98; ptArr[po++] = 1.0;
          ptArr[po++] = ha; ptArr[po++] = hc; ptArr[po++] = hs;
        });

        gl.bindBuffer(gl.ARRAY_BUFFER, neuralPtBuf);
        gl.bufferData(gl.ARRAY_BUFFER, ptArr, gl.STATIC_DRAW);
        neuralPtCount = nodes.length + 8;

        // 520 calm simultaneous concurrent synaptic impulse photons firing across the neural sphere!
        sparkSpecs = [];
        const targetSparks = 520;
        const step = Math.max(1, Math.floor(edges.length / targetSparks));
        for (let i = 0; i < edges.length && sparkSpecs.length < targetSparks; i += step) {
          sparkSpecs.push({
            edgeIdx: i,
            t: hashUnit(`sk-${i}`, 5),
            // Calm, dignified steady pace (concurrency > frantic speed!)
            speed: 0.0018 + hashUnit(`sks-${i}`, 11) * 0.0032,
          });
        }
        sparkData = new Float32Array(sparkSpecs.length * 12);
        cachedNodes = nodes;
        cachedEdges = edges;
      }

      function bindNeuralAttribs(prog, buf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const stride = 12 * 4;
        const bind = (name, size, offset) => {
          const loc = gl.getAttribLocation(prog, name);
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset * 4);
          }
        };
        bind('aPosS', 3, 0);
        bind('aPosW', 3, 3);
        bind('aColor', 3, 6);
        bind('aAlpha', 1, 9);
        bind('aCluster', 1, 10);
        bind('aSize', 1, 11);
      }

      function bindRingAttribs(prog, buf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const stride = 9 * 4;
        const bind = (name, size, offset) => {
          const loc = gl.getAttribLocation(prog, name);
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset * 4);
          }
        };
        bind('aPos', 3, 0);
        bind('aColor', 3, 3);
        bind('aAlpha', 1, 6);
        bind('aSpinGroup', 1, 7);
        bind('aSize', 1, 8);
      }

      function resizeOrbital() {
        if (!orbitalStage || !orbitalCanvas) return;
        const r = orbitalStage.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        orbitalCanvas.width = Math.floor(r.width * dpr);
        orbitalCanvas.height = Math.floor(r.height * dpr);
        if (gl) gl.viewport(0, 0, orbitalCanvas.width, orbitalCanvas.height);
      }

      function drawOrbital(dtSec, animate) {
        if (!gl || !glReady || !orbitalCanvas || orbitalCanvas.width <= 0) return;
        if (animate && poweredOn) {
          frozenTimeSec += dtSec;
          if (!dragging) targetRotY += dtSec * 0.12;
          rotY += (targetRotY - rotY) * 0.11;
          rotX += (targetRotX - rotX) * 0.11;
          wingMorph += (wingMorphTarget - wingMorph) * 0.08;
        }

        const aspect = orbitalCanvas.width / Math.max(1, orbitalCanvas.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const proj = mat4Perspective(0.74, aspect, 0.1, 20.0);
        const camDist = 3.45 + wingMorph * 0.52;
        const view = mat4Camera(rotX, rotY, camDist);
        const powerF = poweredOn ? 1.0 : 0.0;

        gl.clearColor(0.011, 0.014, 0.022, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);

        // 1. 48-Sector Engraved Precision 3D Ring + 180 Chromatic Prism Rays
        gl.useProgram(ringProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(ringProg, 'uProj'), false, proj);
        gl.uniformMatrix4fv(gl.getUniformLocation(ringProg, 'uView'), false, view);
        gl.uniform1f(gl.getUniformLocation(ringProg, 'uTime'), frozenTimeSec);
        gl.uniform1f(gl.getUniformLocation(ringProg, 'uMorph'), wingMorph);
        gl.uniform1f(gl.getUniformLocation(ringProg, 'uPower'), powerF);
        gl.uniform1f(gl.getUniformLocation(ringProg, 'uDpr'), dpr);

        if (ringLineCount > 0) {
          bindRingAttribs(ringProg, ringLineBuf);
          gl.drawArrays(gl.LINES, 0, ringLineCount);
        }
        if (ringDotCount > 0) {
          bindRingAttribs(ringProg, ringDotBuf);
          gl.drawArrays(gl.POINTS, 0, ringDotCount);
        }

        // 2. 11,500+ Ultra-Fine Gossamer Neural Silk Filaments
        if (neuralLineCount > 0) {
          gl.useProgram(lineProg);
          gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uProj'), false, proj);
          gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uView'), false, view);
          gl.uniform1f(gl.getUniformLocation(lineProg, 'uMorph'), wingMorph);
          gl.uniform1f(gl.getUniformLocation(lineProg, 'uTime'), frozenTimeSec);
          gl.uniform1f(gl.getUniformLocation(lineProg, 'uFilter'), selectedClusterIdx);
          gl.uniform1f(gl.getUniformLocation(lineProg, 'uPower'), powerF);
          gl.uniform1f(gl.getUniformLocation(lineProg, 'uDpr'), dpr);
          bindNeuralAttribs(lineProg, neuralLineBuf);
          gl.drawArrays(gl.LINES, 0, neuralLineCount);
        }

        // 3. Soft Glowing Memory Neurons + Volumetric Nebula Core
        if (neuralPtCount > 0) {
          gl.useProgram(pointProg);
          gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'uProj'), false, proj);
          gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'uView'), false, view);
          gl.uniform1f(gl.getUniformLocation(pointProg, 'uMorph'), wingMorph);
          gl.uniform1f(gl.getUniformLocation(pointProg, 'uTime'), frozenTimeSec);
          gl.uniform1f(gl.getUniformLocation(pointProg, 'uFilter'), selectedClusterIdx);
          gl.uniform1f(gl.getUniformLocation(pointProg, 'uPower'), powerF);
          gl.uniform1f(gl.getUniformLocation(pointProg, 'uDpr'), dpr);
          bindNeuralAttribs(pointProg, neuralPtBuf);
          gl.drawArrays(gl.POINTS, 0, neuralPtCount);

          // 4. 520 Concurrent Calm Synaptic Impulse Photons (massive parallel brain activity!)
          if (poweredOn && sparkSpecs.length > 0 && cachedEdges.length > 0) {
            let so = 0;
            for (let i = 0; i < sparkSpecs.length; i += 1) {
              const sp = sparkSpecs[i];
              if (animate) {
                sp.t += sp.speed;
                if (sp.t > 1) sp.t -= 1;
              }
              const e = cachedEdges[sp.edgeIdx];
              const na = cachedNodes[e.a];
              const nb = cachedNodes[e.b];
              const t = sp.t;
              sparkData[so++] = na.sx + (nb.sx - na.sx) * t;
              sparkData[so++] = na.sy + (nb.sy - na.sy) * t;
              sparkData[so++] = na.sz + (nb.sz - na.sz) * t;
              sparkData[so++] = na.wx + (nb.wx - na.wx) * t;
              sparkData[so++] = na.wy + (nb.wy - na.wy) * t;
              sparkData[so++] = na.wz + (nb.wz - na.wz) * t;
              sparkData[so++] = 0.94; sparkData[so++] = 0.97; sparkData[so++] = 1.0;
              sparkData[so++] = 0.62;
              sparkData[so++] = na.clusterIdx;
              sparkData[so++] = 2.6;
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
            gl.bufferData(gl.ARRAY_BUFFER, sparkData, gl.DYNAMIC_DRAW);
            bindNeuralAttribs(pointProg, sparkBuf);
            gl.drawArrays(gl.POINTS, 0, sparkSpecs.length);
          }
        }
      }

      // ================= HIGH-CONCURRENCY SILK TAPESTRY FIBER MATRIX =================
      function addAdjacency(a, b) {
        if (!adjacencyMap.has(a)) adjacencyMap.set(a, new Set());
        if (!adjacencyMap.has(b)) adjacencyMap.set(b, new Set());
        adjacencyMap.get(a).add(b);
        adjacencyMap.get(b).add(a);
      }

      function getHighlightedNodeSet(startNode) {
        if (!startNode) return null;
        const visited = new Set([startNode]);
        const q = [startNode];
        let depth = 0;
        while (q.length && depth < 3) {
          const sz = q.length;
          for (let i = 0; i < sz; i += 1) {
            const cur = q.shift();
            const nbrs = adjacencyMap.get(cur);
            if (!nbrs) continue;
            nbrs.forEach((n) => {
              if (!visited.has(n)) {
                visited.add(n);
                q.push(n);
              }
            });
          }
          depth += 1;
        }
        return visited;
      }

      function getCardAnchors() {
        if (!stageEl) return {};
        const sr = stageEl.getBoundingClientRect();
        const map = {};
        stageEl.querySelectorAll('.we-node-card[data-we-node]').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return;
          map[el.dataset.weNode] = {
            id: el.dataset.weNode,
            lx: r.left - sr.left,
            rx: r.right - sr.left,
            cy: (r.top + r.bottom) * 0.5 - sr.top,
            h: r.height,
            slot: el.classList.contains('is-slot'),
            hero: el.classList.contains('is-hero'),
          };
        });
        const busEl = document.getElementById('weBusRail');
        if (busEl) {
          const br = busEl.getBoundingClientRect();
          if (br.height > 0) {
            map.bus = {
              lx: br.left - sr.left,
              rx: br.right - sr.left,
              top: br.top - sr.top,
              bottom: br.bottom - sr.top,
            };
          }
        }
        return map;
      }

      function buildFibers() {
        const a = getCardAnchors();
        fibers = [];
        pulses = [];
        portAnchors = [];
        adjacencyMap = new Map();
        busRect = a.bus || null;
        if (!a.bus) return;
        const busH = Math.max(20, a.bus.bottom - a.bus.top);

        const inToGates = [
          [0, 0], [0, 1], [0, 2], [0, 3], [0, 5],
          [1, 1], [1, 2], [1, 4], [1, 5],
          [2, 2], [2, 3], [3, 2], [4, 0], [5, 5],
        ];
        inToGates.forEach(([i, g]) => addAdjacency(`in-${i}`, `gate-${g}`));

        // Stage 0: INPUT -> STATE IN (~160 braided emerald/teal silk strands filling full height!)
        for (let i = 0; i < 6; i += 1) {
          const src = a[`in-${i}`];
          if (!src) continue;
          portAnchors.push({ x: src.rx + 1, y: src.cy, color: '#2dd4bf', live: !src.slot });
          const strands = src.slot ? 14 : 44;
          for (let s = 0; s < strands; s += 1) {
            const norm = strands > 1 ? s / (strands - 1) - 0.5 : 0;
            const y0 = src.cy + norm * (src.h * 0.78);
            // Spread fan smoothly across full vertical bus so top-to-bottom weaves like silk tapestry!
            const rawSlot = src.slot
              ? ((i * 7.4 + s * 2.3 + hashUnit(`s0-${i}-${s}`, 3) * 14) % 46 + 1) / 48
              : ((s * 1.12 + i * 11.7 + hashUnit(`s0-${i}-${s}`, 3) * 8) % 46 + 1) / 48;
            const y1 = a.bus.top + rawSlot * busH;
            const sway = (hashUnit(`sw0-${i}-${s}`, 9) - 0.5) * 44;
            const isTeal = s % 3 === 0;
            fibers.push({
              x0: src.rx, y0, x1: a.bus.lx, y1, sway,
              rgb: isTeal ? '45, 212, 191' : '52, 211, 153',
              baseAlpha: src.slot ? 0.048 : (isTeal ? 0.115 : 0.075),
              hiAlpha: src.slot ? 0.16 : 0.28,
              glow: isTeal ? '#2dd4bf' : '#34d399',
              nodes: [`in-${i}`],
              live: !src.slot,
              stage: 0,
              busY: y1,
            });
          }
        }

        // Stage 1: STATE IN -> DISTILL / GATE (204 interlocking silver-lavender-teal silk threads!)
        for (let i = 0; i < 6; i += 1) {
          const dst = a[`gate-${i}`];
          if (!dst) continue;
          portAnchors.push({ x: dst.lx - 1, y: dst.cy, color: '#c084fc', live: true });
          portAnchors.push({ x: dst.rx + 1, y: dst.cy, color: '#e879f9', live: true });
          const strands = 34;
          for (let s = 0; s < strands; s += 1) {
            const norm = s / (strands - 1) - 0.5;
            const rawSlot = ((s * 1.41 + i * 8.3 + hashUnit(`s1-${i}-${s}`, 7) * 9) % 46 + 1) / 48;
            const y0 = a.bus.top + rawSlot * busH;
            const y1 = dst.cy + norm * (dst.h * 0.78);
            const sway = (hashUnit(`sw1-${i}-${s}`, 13) - 0.5) * 48;
            const tone = s % 5;
            fibers.push({
              x0: a.bus.rx, y0, x1: dst.lx, y1, sway,
              rgb: tone === 0
                ? '192, 132, 252'
                : (tone === 1 ? '148, 226, 213' : (tone === 2 ? '165, 180, 252' : '214, 222, 240')),
              baseAlpha: tone <= 1 ? 0.105 : 0.072,
              hiAlpha: 0.27,
              glow: tone === 0 ? '#c084fc' : (tone === 1 ? '#5eead4' : '#e2e8f0'),
              nodes: [`gate-${i}`],
              live: true,
              stage: 1,
              busY: y0,
            });
          }
        }

        // Stage 2: DISTILL / GATE -> VAULT / PROFILE (22 cross-connected pairs -> ~196 rich violet/indigo silk bundles!)
        const gateToVault = [
          [0, 0], [0, 1], [0, 2], [0, 3],
          [1, 1], [1, 2], [1, 3],
          [2, 2], [2, 3], [2, 4],
          [3, 2], [3, 4], [3, 5],
          [4, 2], [4, 5], [4, 6],
          [5, 2], [5, 5], [5, 6],
        ];
        gateToVault.forEach(([g, v]) => {
          addAdjacency(`gate-${g}`, `v-${v}`);
          const src = a[`gate-${g}`];
          const dst = a[`v-${v}`];
          if (!src || !dst) return;
          const strands = v === 2 ? 12 : 9;
          for (let s = 0; s < strands; s += 1) {
            const norm = s / (strands - 1) - 0.5;
            const sway = (hashUnit(`sw2-${g}-${v}-${s}`, 21) - 0.5) * 34;
            const isHero = v === 2;
            fibers.push({
              x0: src.rx,
              y0: src.cy + norm * (src.h * 0.62),
              x1: dst.lx,
              y1: dst.cy + norm * (dst.h * 0.62),
              sway,
              rgb: isHero ? '156, 146, 255' : (s % 3 === 0 ? '192, 132, 252' : '217, 70, 239'),
              baseAlpha: isHero ? 0.12 : 0.08,
              hiAlpha: isHero ? 0.30 : 0.26,
              glow: isHero ? '#a78bfa' : '#e879f9',
              nodes: [`gate-${g}`, `v-${v}`],
              live: true,
              stage: 2,
            });
          }
        });

        for (let v = 0; v < 7; v += 1) {
          const vn = a[`v-${v}`];
          if (!vn) continue;
          portAnchors.push({ x: vn.lx - 1, y: vn.cy, color: vn.hero ? '#818cf8' : '#f59e0b', live: true });
          portAnchors.push({ x: vn.rx + 1, y: vn.cy, color: '#fbbf24', live: true });
        }

        // Stage 3: VAULT / PROFILE -> OUTPUT / FEEDBACK (18 full cross-connected pairs -> ~162 golden amber silk streams!)
        const vaultToOut = [
          [0, 0], [0, 1],
          [1, 0], [1, 1],
          [2, 0], [2, 1], [2, 2],
          [3, 0], [3, 1], [3, 2],
          [4, 1], [4, 2], [4, 3],
          [5, 2], [5, 3], [5, 4],
          [6, 3], [6, 4],
        ];
        vaultToOut.forEach(([v, o]) => {
          addAdjacency(`v-${v}`, `out-${o}`);
          const src = a[`v-${v}`];
          const dst = a[`out-${o}`];
          if (!src || !dst) return;
          const strands = v === 2 ? 11 : 8;
          for (let s = 0; s < strands; s += 1) {
            const norm = s / (strands - 1) - 0.5;
            const sway = (hashUnit(`sw3-${v}-${o}-${s}`, 31) - 0.5) * 32;
            fibers.push({
              x0: src.rx,
              y0: src.cy + norm * (src.h * 0.62),
              x1: dst.lx,
              y1: dst.cy + norm * (dst.h * 0.62),
              sway,
              rgb: s % 3 === 0 ? '251, 191, 36' : (s % 3 === 1 ? '245, 158, 11' : '56, 189, 248'),
              baseAlpha: s % 3 === 2 ? 0.068 : 0.095,
              hiAlpha: 0.28,
              glow: s % 3 === 2 ? '#38bdf8' : '#fbbf24',
              nodes: [`v-${v}`, `out-${o}`],
              live: true,
              stage: 3,
            });
          }
        });

        for (let o = 0; o < 5; o += 1) {
          const on = a[`out-${o}`];
          if (on) portAnchors.push({ x: on.lx - 1, y: on.cy, color: '#38bdf8', live: true });
        }

        // Seed 240+ calm, simultaneous concurrent micro-photons across ALL live lanes!
        // ("疯狂指的是并发有多少，不是小光点有多快")
        const liveFibers = fibers.filter((f) => f && f.live);
        if (liveFibers.length > 0) {
          const targetPhotons = Math.min(260, Math.max(180, Math.floor(liveFibers.length * 0.42)));
          for (let k = 0; k < targetPhotons; k += 1) {
            const fIdx = Math.floor((k / targetPhotons) * liveFibers.length);
            const f = liveFibers[fIdx];
            if (!f) continue;
            pulses.push({
              fiber: f,
              t: hashUnit(`cp-${k}`, 7),
              // Dignified calm steady velocity — massive parallel concurrency!
              speed: 0.0014 + hashUnit(`csp-${k}`, 13) * 0.0017,
              size: 0.95 + hashUnit(`csz-${k}`, 19) * 0.65,
            });
          }
        }
      }

      function evalFiber(f, t) {
        const dx = f.x1 - f.x0;
        const c1x = f.x0 + dx * 0.42;
        const c2x = f.x0 + dx * 0.58;
        const c1y = f.y0 + f.sway * 0.40;
        const c2y = f.y1 - f.sway * 0.40;
        const u = 1 - t;
        const u2 = u * u;
        const t2 = t * t;
        return [
          u2 * u * f.x0 + 3 * u2 * t * c1x + 3 * u * t2 * c2x + t2 * t * f.x1,
          u2 * u * f.y0 + 3 * u2 * t * c1y + 3 * u * t2 * c2y + t2 * t * f.y1,
        ];
      }

      function resizeFiber() {
        if (!stageEl || !fiberCanvas || !fCtx) return;
        const r = stageEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        fiberCanvas.width = Math.floor(r.width * dpr);
        fiberCanvas.height = Math.floor(r.height * dpr);
        fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        buildFibers();
      }

      function drawFibers(ts, animatePulses) {
        if (!stageEl || !fCtx) return;
        const r = stageEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        fCtx.clearRect(0, 0, r.width, r.height);

        const surging = animatePulses && poweredOn && ts < surgeUntil;
        const surgeProgress = surging ? Math.min(1, (ts - surgeStart) / 2600) : -1;
        const hiSet = poweredOn ? getHighlightedNodeSet(hoveredCardId) : null;

        // Pass 1: 680+ Constant 0.55px razor-thin silk hairlines (NEVER thickens on hover!)
        fCtx.lineWidth = 0.55;
        for (let i = 0; i < fibers.length; i += 1) {
          const f = fibers[i];
          const dx = f.x1 - f.x0;
          const c1x = f.x0 + dx * 0.42;
          const c2x = f.x0 + dx * 0.58;
          const c1y = f.y0 + f.sway * 0.40;
          const c2y = f.y1 - f.sway * 0.40;

          let alpha = f.baseAlpha;
          let rgb = f.rgb;
          if (!poweredOn) {
            rgb = '150, 160, 178';
            alpha = f.live ? 0.055 : 0.025;
          } else if (hiSet) {
            const isHi = f.nodes.some((n) => hiSet.has(n));
            alpha = isHi ? f.hiAlpha : 0.022;
          } else if (surging && f.live && Math.abs(surgeProgress * 4 - (f.stage + 0.5)) < 0.85) {
            alpha = Math.min(0.36, f.hiAlpha * 1.15);
          }

          fCtx.beginPath();
          fCtx.moveTo(f.x0, f.y0);
          fCtx.bezierCurveTo(c1x, c1y, c2x, c2y, f.x1, f.y1);
          fCtx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          fCtx.stroke();
        }

        // Pass 2: Crisp port anchor pinpoints
        if (poweredOn) {
          for (let i = 0; i < portAnchors.length; i += 1) {
            const pt = portAnchors[i];
            fCtx.beginPath();
            fCtx.arc(pt.x, pt.y, pt.live ? 1.5 : 1.0, 0, Math.PI * 2);
            fCtx.fillStyle = pt.color;
            fCtx.globalAlpha = pt.live ? 0.52 : 0.14;
            fCtx.fill();
          }
          fCtx.globalAlpha = 1;
        }

        // Pass 3: STATE IN central bus dual gentle scan glow
        if (poweredOn && animatePulses && busRect) {
          const span = busRect.bottom - busRect.top;
          const scanY = busRect.top + ((ts * 0.032) % span);
          const g = fCtx.createLinearGradient(0, scanY - 42, 0, scanY + 42);
          g.addColorStop(0, 'rgba(94, 234, 212, 0)');
          g.addColorStop(0.5, 'rgba(196, 181, 253, 0.18)');
          g.addColorStop(1, 'rgba(94, 234, 212, 0)');
          fCtx.fillStyle = g;
          fCtx.fillRect(busRect.lx - 1, Math.max(busRect.top, scanY - 42), (busRect.rx - busRect.lx) + 2, 84);
        }

        // Pass 4: 240+ Calm Simultaneous Concurrent Micro-Photons (massive parallel throughput!)
        if (!animatePulses || !poweredOn) return;
        fCtx.save();
        fCtx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < pulses.length; i += 1) {
          const p = pulses[i];
          const f = p.fiber;
          const isHi = hiSet && f.nodes.some((n) => hiSet.has(n));
          const inWave = surging && Math.abs(surgeProgress * 4 - (f.stage + 0.5)) < 0.85;
          p.t += p.speed * (inWave ? 2.4 : (surging ? 1.5 : 1));
          if (p.t > 1) p.t -= 1;

          const alphaMul = hiSet ? (isHi ? 0.82 : 0.08) : 0.68;
          const [x, y] = evalFiber(f, p.t);
          const [tx, ty] = evalFiber(f, Math.max(0, p.t - (inWave ? 0.068 : 0.042)));

          const grad = fCtx.createLinearGradient(tx, ty, x, y);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(1, f.glow);
          fCtx.globalAlpha = 0.56 * alphaMul;
          fCtx.beginPath();
          fCtx.moveTo(tx, ty);
          fCtx.lineTo(x, y);
          fCtx.strokeStyle = grad;
          fCtx.lineWidth = inWave ? 1.25 : 0.9;
          fCtx.stroke();

          fCtx.globalAlpha = 0.82 * alphaMul;
          fCtx.beginPath();
          fCtx.arc(x, y, inWave ? p.size * 1.1 : p.size * 0.72, 0, Math.PI * 2);
          fCtx.fillStyle = '#ffffff';
          fCtx.fill();

          if (busRect && f.busY && ((f.stage === 0 && p.t > 0.92) || (f.stage === 1 && p.t < 0.08))) {
            fCtx.globalAlpha = 0.48 * alphaMul;
            fCtx.fillStyle = '#e2e8f0';
            fCtx.fillRect(busRect.lx, f.busY - 0.5, busRect.rx - busRect.lx, 1.2);
          }
        }
        fCtx.restore();
      }

      if (orbitalCanvas) {
        orbitalCanvas.addEventListener('pointerdown', (e) => {
          if (!poweredOn) return;
          dragging = true;
          lastX = e.clientX;
          lastY = e.clientY;
        });
        window.addEventListener('pointerup', () => { dragging = false; });
        window.addEventListener('pointermove', (e) => {
          if (!active || mode !== 'orbital' || !poweredOn || !dragging) return;
          targetRotY += (e.clientX - lastX) * 0.0065;
          targetRotX = Math.max(-1.05, Math.min(1.05, targetRotX + (e.clientY - lastY) * 0.0065));
          lastX = e.clientX;
          lastY = e.clientY;
        });
      }

      function stopLoop() {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }

      function drawStaticFrame() {
        if (mode === 'matrix') drawFibers(0, false);
        else if (mode === 'orbital') drawOrbital(0, false);
      }

      function ensureLoop() {
        if (!active || !poweredOn) {
          stopLoop();
          drawStaticFrame();
          return;
        }
        if (!rafId) {
          lastTs = performance.now();
          rafId = requestAnimationFrame(tick);
        }
      }

      function tick(ts) {
        rafId = 0;
        const dtSec = Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001));
        lastTs = ts;
        if (!active || !poweredOn) {
          drawStaticFrame();
          return;
        }
        if (mode === 'matrix') drawFibers(ts, true);
        else if (mode === 'orbital') drawOrbital(dtSec, true);
        rafId = requestAnimationFrame(tick);
      }

      window.addEventListener('resize', () => {
        if (!active) return;
        resizeFiber();
        if (mode === 'orbital') resizeOrbital();
        if (!poweredOn) drawStaticFrame();
      });

      return {
        setActive(on) {
          active = Boolean(on);
          if (active) {
            resizeFiber();
            if (mode === 'orbital') resizeOrbital();
            ensureLoop();
          } else {
            stopLoop();
          }
        },
        setPowered(on) {
          poweredOn = Boolean(on);
          ensureLoop();
        },
        setMode(nextMode) {
          mode = nextMode === 'orbital' ? 'orbital' : 'matrix';
          if (mode === 'orbital') resizeOrbital();
          else resizeFiber();
          ensureLoop();
        },
        setOrbitalLayout(layout) {
          wingMorphTarget = layout === 'wings' ? 1 : 0;
          if (!poweredOn) {
            wingMorph = wingMorphTarget;
            drawStaticFrame();
          }
        },
        setHoveredCard(cardId) {
          hoveredCardId = cardId || null;
          if (!poweredOn) drawStaticFrame();
        },
        setSelectedCluster(cluster) {
          selectedClusterIdx = Object.prototype.hasOwnProperty.call(CLUSTER_INDEX, cluster)
            ? CLUSTER_INDEX[cluster]
            : -1;
          if (!poweredOn) drawStaticFrame();
        },
        triggerDistillSurge() {
          if (!poweredOn) return;
          surgeStart = performance.now();
          surgeUntil = surgeStart + 2600;
        },
        rebuildFibers() {
          resizeFiber();
          if (!poweredOn) drawStaticFrame();
        },
        setMemoryGraphData: uploadNeuralGeometry,
      };
    }

    const __pub = { createWorldEndCanvasController };
    if (AYL) {
      AYL.exportGlobal(__pub, 'services/world-end-canvas');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/world-end-canvas', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
