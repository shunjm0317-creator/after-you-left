(function initView_memory_v3_starfield(globalScope) {
  const __run = function (AYL) {
const SPRITE_PX = 96;
  const sprites = new Map();
  // ── Linear Dual-Theme Jewel Palette ───────────────────────────────────────
  const TIER_COLORS_DARK = {
    L0: '#FBBF24',
    HOT: '#FB7185',
    L1: '#8A95FF',
    L2: '#34D399',
    milestone: '#F59E0B',
    dormant: '#6E7687',
  };
  const TIER_COLORS_LIGHT = {
    L0: '#D97706',
    HOT: '#E11D48',
    L1: '#4F46E5',
    L2: '#059669',
    milestone: '#D97706',
    dormant: '#94A3B8',
  };
  const TIER_COLORS = TIER_COLORS_DARK;
  const isLightTheme = () => document.documentElement?.dataset?.theme === 'light';

  function hash32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
  }
  const rand01 = (key) => (hash32(key) % 100000) / 100000;
  const phaseOf = (key) => (hash32(key) % 6283) / 1000;
  const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  const shortestAngleDiff = (a, b) => {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  const prefersReducedMotion = () => Boolean(
    document.documentElement?.classList?.contains('spring-reduced-motion')
    || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  );

  function hexToRgba(hex, a) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return `rgba(155,204,255,${a})`;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function isDormantNode(m) {
    return m?.lifecycle_status === 'dormant' || m?.lifecycle_status === 'superseded' || m?.lifecycle_status === 'retired';
  }
  function colorForNode(m) {
    const pal = isLightTheme() ? TIER_COLORS_LIGHT : TIER_COLORS_DARK;
    if (!m) return pal.L1;
    if (isDormantNode(m)) return pal.dormant;
    if (m.tier === 'L0') return pal.L0;
    if (m.tier === 'HOT') return pal.HOT;
    if (m.kind === 'milestone') return pal.milestone;
    if (m.tier === 'L2') return pal.L2;
    return pal.L1;
  }
  function tierBadgeMeta(m) {
    if (!m) return { label: 'L1', bg: 'var(--ln-accent-soft)', fg: 'var(--ln-accent-bright)' };
    if (isDormantNode(m)) return { label: m.lifecycle_status === 'superseded' ? '已被取代' : '沉睡', bg: 'var(--tone-neutral-soft)', fg: 'var(--ln-text-muted)' };
    if (m.tier === 'L0') return { label: 'L0 核心', bg: 'var(--tone-amber-soft)', fg: 'var(--tone-amber-fg)' };
    if (m.tier === 'HOT') return { label: 'HOT 今日', bg: 'var(--tone-rose-soft)', fg: 'var(--tone-rose-fg)' };
    if (m.tier === 'L2') return { label: 'L2 沉淀', bg: 'var(--tone-green-soft)', fg: 'var(--tone-green-fg)' };
    return { label: 'L1 活跃', bg: 'var(--ln-accent-soft)', fg: 'var(--ln-accent-bright)' };
  }

  // Linear Architectural Optical Halo (no cheesy 4-point lens spikes!)
  function getStarSprite(color, withSpikes, isDormant) {
    const light = isLightTheme();
    const key = `${color}:${withSpikes ? 'hi' : 'n'}:${isDormant ? 'd' : 'a'}:${light ? 'L' : 'D'}`;
    if (sprites.has(key)) return sprites.get(key);
    const s = document.createElement('canvas');
    s.width = SPRITE_PX;
    s.height = SPRITE_PX;
    const sc = s.getContext('2d');
    const c = SPRITE_PX / 2;

    if (isDormant) {
      const g = sc.createRadialGradient(c, c, 0, c, c, c * 0.45);
      g.addColorStop(0, hexToRgba(color, light ? 0.22 : 0.30));
      g.addColorStop(1, hexToRgba(color, 0));
      sc.fillStyle = g;
      sc.beginPath();
      sc.arc(c, c, c * 0.45, 0, Math.PI * 2);
      sc.fill();
      sprites.set(key, s);
      return s;
    }

    const haloR = withSpikes ? c * 0.92 : c * 0.70;
    const g = sc.createRadialGradient(c, c, 0, c, c, haloR);
    g.addColorStop(0, hexToRgba(color, light ? 0.34 : 0.48));
    g.addColorStop(0.32, hexToRgba(color, light ? 0.14 : 0.22));
    g.addColorStop(0.68, hexToRgba(color, light ? 0.04 : 0.06));
    g.addColorStop(1, hexToRgba(color, 0));
    sc.fillStyle = g;
    sc.beginPath();
    sc.arc(c, c, haloR, 0, Math.PI * 2);
    sc.fill();
    sprites.set(key, s);
    return s;
  }

  // Dual-Theme Architectural Dot-Grid Canvas (Crisp Figma/Linear Matrix, Zero 8-bit Banding)
  function bakeStarfield(w, h, dpr = 1, light = isLightTheme()) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    const bc = cv.getContext('2d');
    bc.setTransform(dpr, 0, 0, dpr, 0, 0);

    bc.fillStyle = light ? '#F8F9FC' : '#0B0C0E';
    bc.fillRect(0, 0, w, h);

    const step = 24;
    const ox = Math.floor((w % step) * 0.5);
    const oy = Math.floor((h % step) * 0.5);
    bc.fillStyle = light ? 'rgba(15, 23, 42, 0.145)' : 'rgba(255, 255, 255, 0.095)';
    for (let y = oy + 12; y < h; y += step) {
      for (let x = ox + 12; x < w; x += step) {
        bc.beginPath();
        bc.arc(x, y, light ? 1.0 : 0.95, 0, Math.PI * 2);
        bc.fill();
      }
    }

    return { canvas: cv, bgStars: [] };
  }

  function eightCurve(u, A) {
    const cosU = Math.cos(u);
    const sinU = Math.sin(u);
    const x = cosU * A;
    const z = sinU * cosU * A * 0.58;
    let tx = -sinU * A;
    let tz = (cosU * cosU - sinU * sinU) * A * 0.58;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    return { x, z, tx, tz, nx: -tz, nz: tx };
  }

  // Balanced 3D Force-Relaxed Network Layout (Zero Horizontal Pancake!)
  function buildTargetLayout(nodes, shape, scope = 'all', edges = []) {
    const out = new Map();
    const orbits = new Map();
    const n = Math.max(1, nodes.length);

    if (shape === 'lemniscate') {
      // Initial golden-angle elliptical spread filling ~72% width & ~66% height cleanly
      const rxBase = n <= 12 ? 320 : 380;
      const ryBase = n <= 12 ? 195 : 225;
      const pts = nodes.map((m, i) => {
        const golden = i * 2.399963229728653;
        const radial = n <= 1 ? 0 : (0.34 + 0.66 * Math.sqrt((i + 0.5) / n));
        const x = Math.cos(golden) * rxBase * radial;
        const y = Math.sin(golden) * ryBase * radial;
        const z = (rand01(`nz:${m.id}`) - 0.5) * 160;
        return { id: m.id, x, y, z, vx: 0, vy: 0, vz: 0 };
      });
      const idxMap = new Map(pts.map((p, idx) => [p.id, idx]));

      // Lightweight deterministic force-directed relaxation (48 iterations, <1ms)
      const normEdges = (Array.isArray(edges) ? edges : [])
        .map((e) => ({ a: e.from_id || e.from || e.source, b: e.to_id || e.to || e.target }))
        .filter((e) => idxMap.has(e.a) && idxMap.has(e.b) && e.a !== e.b);

      const minSep = n <= 14 ? 178 : 138;
      for (let iter = 0; iter < 48; iter += 1) {
        // Node-node repulsion (keeps generous spacing for pill labels!)
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const dx = pts[j].x - pts[i].x;
            const dy = pts[j].y - pts[i].y;
            const dz = (pts[j].z - pts[i].z) * 0.45;
            const d = Math.hypot(dx, dy, dz) || 1;
            if (d < minSep) {
              const push = ((minSep - d) / minSep) * 14;
              const fx = (dx / d) * push;
              const fy = (dy / d) * push * 1.08;
              pts[i].x -= fx; pts[i].y -= fy;
              pts[j].x += fx; pts[j].y += fy;
            }
          }
        }
        // Edge spring attraction (pulls connected clusters into readable constellations)
        const targetDist = n <= 14 ? 205 : 175;
        for (const e of normEdges) {
          const pa = pts[idxMap.get(e.a)];
          const pb = pts[idxMap.get(e.b)];
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const d = Math.hypot(dx, dy) || 1;
          const pull = (d - targetDist) * 0.045;
          const fx = (dx / d) * pull;
          const fy = (dy / d) * pull;
          pa.x += fx; pa.y += fy;
          pb.x -= fx; pb.y -= fy;
        }
        // Soft elliptical containment keeps graph centered inside canvas
        for (const p of pts) {
          p.x *= 0.985;
          p.y *= 0.985;
          p.x = Math.max(-410, Math.min(410, p.x));
          p.y = Math.max(-225, Math.min(225, p.y));
        }
      }

      // Recenter exact centroid to (0, 0)
      let cx = 0, cy = 0;
      for (const p of pts) { cx += p.x; cy += p.y; }
      cx /= pts.length || 1;
      cy /= pts.length || 1;
      for (const p of pts) {
        const fx = p.x - cx;
        const fy = p.y - cy;
        out.set(p.id, { x: fx, y: fy, z: p.z });
        orbits.set(p.id, { baseX: fx, baseY: fy, baseZ: p.z, phase: phaseOf(p.id) });
      }
    } else if (shape === 'spiral') {
      const arms = 3;
      nodes.forEach((m, i) => {
        const arm = i % arms;
        const t = (i + 0.5) / n;
        const r = 82 + Math.pow(t, 0.82) * 290 + (rand01(`sr2:${m.id}`) - 0.5) * 30;
        const angle = arm * ((Math.PI * 2) / arms) + t * 4.2 + (rand01(`sa:${m.id}`) - 0.5) * 0.35;
        const y = Math.sin(angle) * r * 0.64 + (rand01(`sy:${m.id}`) - 0.5) * 44;
        out.set(m.id, { x: Math.cos(angle) * r * 1.12, y, z: Math.sin(angle + 0.9) * 145 });
      });
    } else {
      nodes.forEach((m, i) => {
        const yNorm = 1 - ((i + 0.5) / n) * 2;
        const ring = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const phi = i * Math.PI * (3 - Math.sqrt(5)) + rand01(`sp:${m.id}`) * 0.32;
        const radius = 210 + rand01(`sr:${m.id}`) * 95;
        out.set(m.id, { x: Math.cos(phi) * ring * radius * 1.18, y: yNorm * radius * 0.86, z: Math.sin(phi) * ring * radius * 0.85 });
      });
    }
    return { out, orbits };
  }



  function computeHops(adj, rootId, maxDepth = 3) {
    const dist = new Map();
    const via = new Map();
    const treeEdgeKeys = new Set();
    if (!rootId || !adj || !adj.has(rootId)) return { dist, via, treeEdgeKeys };
    dist.set(rootId, 0);
    const q = [rootId];
    let head = 0;
    while (head < q.length) {
      const cur = q[head++];
      const d = dist.get(cur);
      if (d >= maxDepth) continue;
      for (const nb of (adj.get(cur) || [])) {
        if (!dist.has(nb.to)) {
          dist.set(nb.to, d + 1);
          via.set(nb.to, nb.reason || nb.kind || '关联');
          treeEdgeKeys.add(cur < nb.to ? `${cur}|${nb.to}` : `${nb.to}|${cur}`);
          q.push(nb.to);
        }
      }
    }
    return { dist, via, treeEdgeKeys };
  }

  function drawConstellationLink(ctx, a, b, curveOffset, colorA, colorB, alpha, width, dashed, cometPhase) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const cx = (a.x + b.x) * 0.5 + (-dy / dist) * curveOffset;
    const cy = (a.y + b.y) * 0.5 + (dx / dist) * curveOffset;

    ctx.save();
    ctx.globalAlpha = alpha;
    const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    grad.addColorStop(0, colorA);
    grad.addColorStop(1, colorB);
    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cx, cy, b.x, b.y);
    ctx.stroke();

    if (cometPhase !== null) {
      const t = cometPhase % 1;
      const inv = 1 - t;
      const px = inv * inv * a.x + 2 * inv * t * cx + t * t * b.x;
      const py = inv * inv * a.y + 2 * inv * t * cy + t * t * b.y;
      ctx.setLineDash([]);
      ctx.globalAlpha = Math.sin(t * Math.PI) * 0.95;
      ctx.fillStyle = isLightTheme() ? '#4F46E5' : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(px, py, isLightTheme() ? 2.6 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return { mx: 0.25 * a.x + 0.5 * cx + 0.25 * b.x, my: 0.25 * a.y + 0.5 * cy + 0.25 * b.y };
  }
    const __exports = { TIER_COLORS, SPRITE_PX, hash32, rand01, phaseOf, damp, shortestAngleDiff, prefersReducedMotion, hexToRgba, isDormantNode, colorForNode, tierBadgeMeta, getStarSprite, bakeStarfield, eightCurve, buildTargetLayout, computeHops, drawConstellationLink };
    globalScope.__MV3_STARFIELD__ = __exports;
    return __exports;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/memory-v3-starfield', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
