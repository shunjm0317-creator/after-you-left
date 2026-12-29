(function initView_memory_v3_center(globalScope) {
  const __run = function (AYL) {
const __sf = (AYL && AYL.use('services/memory-v3-starfield')) || globalScope.__MV3_STARFIELD__ || {};
  const {
    TIER_COLORS, SPRITE_PX, hash32, rand01, phaseOf, damp, shortestAngleDiff,
    prefersReducedMotion, hexToRgba, isDormantNode, colorForNode, tierBadgeMeta,
    getStarSprite, eightCurve, drawConstellationLink,
  } = __sf;
  const isLightTheme = () => document.documentElement?.dataset?.theme === 'light';
  const formatScopeLabel = (sc) => {
    const s = String(sc || '').trim();
    if (!s || s === 'all') return '全部作用域';
    if (s === 'owner_private' || s.startsWith('private:')) return '主人私聊';
    return s.replace(/^(?:group:(?:qq|wechat):|group:)/i, '群 ');
  };
  let bgTheme = '';
  const bakeStarfield = (w, h) => {
    const light = isLightTheme();
    bgTheme = light ? 'light' : 'dark';
    const res = __sf.bakeStarfield(w, h, dpr, light);
    bgStars = res.bgStars;
    return res.canvas;
  };
  const buildTargetLayout = (nodes, shape) => __sf.buildTargetLayout(nodes, shape, state.scope, state.edges);
  const computeHops = (rootId, maxDepth = 3) => __sf.computeHops(state.adj, rootId, maxDepth);

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const clipText = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
  const TAB_ORDER = ['starmap', 'today', 'longterm', 'people', 'ops'];

  async function req(url, opts = {}) {
    const method = opts.method || 'GET';
    const body = opts.body;
    const apiFn = typeof api === 'function' ? api : (typeof window.api === 'function' ? window.api : null);
    if (apiFn) return apiFn(url, method, body);
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    return res.json();
  }

  function toast(msg) {
    if (typeof showConsoleToast === 'function') showConsoleToast(msg);
    else if (typeof window.showConsoleToast === 'function') window.showConsoleToast(msg);
  }

  // ── Tessera Daylight 全局弹层引擎（挂在 document.body，零层级裁切） ─────────
  let activeModalCleanup = null;
  function closeModal() {
    if (typeof activeModalCleanup === 'function') {
      const fn = activeModalCleanup;
      activeModalCleanup = null;
      fn();
    }
    const portal = $('mv3ModalPortal');
    if (portal) {
      portal.hidden = true;
      portal.innerHTML = '';
    }
  }

  function openModal({
    title = '',
    bodyHtml = '',
    size = '',
    confirmText = '确认',
    confirmClass = 'is-primary',
    cancelText = '取消',
    onMount = null,
    onConfirm = null,
  } = {}) {
    closeModal();
    let portal = $('mv3ModalPortal');
    if (!portal) {
      portal = document.createElement('div');
      portal.id = 'mv3ModalPortal';
      portal.className = 'mv3-ios-portal';
      document.body.appendChild(portal);
    }
    const prevFocus = document.activeElement;
    const sizeCls = size === 'sm' ? ' is-sm' : (size === 'lg' ? ' is-lg' : '');
    portal.innerHTML = `
      <div class="mv3-modal-sheet${sizeCls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="mv3-modal-head">
          <h3 class="mv3-modal-title">${esc(title)}</h3>
          <button type="button" class="mv3-icon-btn" data-mv3-modal-close aria-label="关闭窗口">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="mv3-modal-body">${bodyHtml}</div>
        <div class="mv3-modal-foot">
          ${cancelText ? `<button type="button" class="mv3-btn" data-mv3-modal-close>${esc(cancelText)}</button>` : ''}
          ${confirmText ? `<button type="button" class="mv3-btn ${esc(confirmClass)}" data-mv3-modal-confirm>${esc(confirmText)}</button>` : ''}
        </div>
      </div>
    `;
    portal.hidden = false;

    const sheet = portal.querySelector('.mv3-modal-sheet');
    const confirmBtn = portal.querySelector('[data-mv3-modal-confirm]');
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeModal();
      }
    };
    const onBackdropClick = (ev) => {
      if (ev.target === portal || ev.target.closest?.('[data-mv3-modal-close]')) {
        closeModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    portal.addEventListener('click', onBackdropClick);
    activeModalCleanup = () => {
      document.removeEventListener('keydown', onKeyDown);
      portal.removeEventListener('click', onBackdropClick);
      if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
        try { prevFocus.focus(); } catch {}
      }
    };

    if (typeof onMount === 'function') onMount(sheet);

    confirmBtn?.addEventListener('click', async () => {
      if (confirmBtn.disabled) return;
      if (typeof onConfirm !== 'function') { closeModal(); return; }
      confirmBtn.disabled = true;
      try {
        const res = await onConfirm(sheet);
        if (res !== false) closeModal();
      } finally {
        if (confirmBtn.isConnected) confirmBtn.disabled = false;
      }
    });

    requestAnimationFrame(() => {
      const firstInput = sheet?.querySelector('input:not([readonly]):not([type="hidden"]), textarea, select, [data-mv3-modal-confirm]');
      firstInput?.focus?.();
    });
  }


  const FOCAL = 860;
  const CAM_DEFAULT = { yaw: 0.14, pitch: -0.06, dist: 940, panX: 0, panY: 0, targetX: 0, targetY: 0, targetZ: 0 };

  const state = {
    activeTab: 'starmap',
    scope: 'all',
    shape: 'lemniscate',
    edgesOn: true,
    flowOn: true,
    is2D: false,
    flatBlend: 0,
    tierFilter: '',
    searchQuery: '',
    timelineQuery: '',
    timelineRoleFilter: 'all',
    peopleChannelFilter: 'all',
    reshapeOpen: false,
    reshapePlaying: false,
    reshapeProgress: 1.0,
    reshapeMinMs: Date.now() - 30 * 86400000,
    reshapeMaxMs: Date.now(),

    snapshot: null,
    timeline: null,
    diaries: [],
    ledgers: null,
    profiles: [],
    traces: [],
    batches: [],
    tombstones: [],

    nodes: [],
    nodeMap: new Map(),
    edges: [],
    adj: new Map(),
    layout: new Map(),
    orbits: new Map(),
    transition: null,
    camTransition: null,
    cam: { ...CAM_DEFAULT },
    wheelTargetDist: null,
    dragVel: { yaw: 0, pitch: 0 },
    hoverId: null,
    focusId: null,
    focusHopMap: null,
    focusTreeEdges: null,
    hoverBlend: 0,
    labelMotionAlpha: 1,
  };

  // ── 天文星图精灵、冲击波与智能休眠 rAF ───────────────────────────────────
  let bgCache = null, bgW = 0, bgH = 0, bgStars = [];
  let vw = 800, vh = 520, dpr = 1;
  let interactiveProjected = [];
  let renderedLabelBoxes = [];
  let shockwaves = [];
  let flowTime = 0, lastFrameTime = 0, rafId = 0;
  let meteor = null, nextMeteorAt = 4800;
  let drag = null;
  let bound = false;

  const LABEL_CAROUSEL = { scopeKey: '', shownIds: new Set(), activeBatch: [], fadingBatch: [], nextSwapAt: 0 };
  function resetLabelCarousel() {
    LABEL_CAROUSEL.shownIds.clear();
    LABEL_CAROUSEL.activeBatch = [];
    LABEL_CAROUSEL.fadingBatch = [];
    LABEL_CAROUSEL.nextSwapAt = 0;
  }

  function isStarfieldRenderable() {
    const canvas = $('mv3StarCanvas');
    if (!canvas) return false;
    const graphModal = $('lnMemGraphOverlay');
    if (graphModal) {
      return Boolean(!document.hidden && !graphModal.hidden && graphModal.classList.contains('is-open'));
    }
    return false;
  }

  function startLoop() {
    if (!rafId && isStarfieldRenderable()) {
      lastFrameTime = 0;
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      lastFrameTime = 0;
    }
  }


  function startLayoutTransition(target) {
    const from = new Map();
    for (const [id] of target) {
      const cur = state.layout.get(id) || { x: 0, y: 0, z: 0 };
      from.set(id, { x: cur.x, y: cur.y, z: cur.z });
    }
    state.transition = { from, to: target, start: performance.now(), dur: 680 };
  }

  function startCamTransition(toCam, durMs = 920) {
    state.wheelTargetDist = null;
    state.dragVel.yaw = 0;
    state.dragVel.pitch = 0;
    const from = { ...state.cam };
    const to = { ...CAM_DEFAULT, ...toCam };
    to.yaw = from.yaw + shortestAngleDiff(from.yaw, to.yaw);
    if (prefersReducedMotion()) {
      state.cam = to;
      state.camTransition = null;
      return;
    }
    state.camTransition = { from, to, start: performance.now(), dur: durMs };
  }

  function buildGraphData() {
    const snap = state.snapshot;
    if (!snap) return;
    const cards = Array.isArray(snap.cards) ? snap.cards : [];
    const hotChunks = Array.isArray(snap.hotChunks) ? snap.hotChunks : [];
    const nodes = [];

    for (const h of hotChunks) {
      nodes.push({
        id: h.chunk_id,
        isHotChunk: true,
        rawHotChunk: h,
        scope: h.scope,
        tier: 'HOT',
        kind: 'hot',
        title: h.title_preview || '今日对话热区',
        body: h.raw_excerpt || '',
        importance: 0.90,
        event_ts_ms: Number(h.ended_at_ms) || Date.now(),
        event_date: h.date_str,
        tags: ['今日热区'],
        participants: [],
        lifecycle_status: 'active',
      });
    }
    for (const c of cards) nodes.push(c);

    let minTs = Infinity;
    let maxTs = 0;
    for (const n of nodes) {
      const t = Number(n.event_ts_ms || n.created_at_ms) || Date.now();
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }
    state.reshapeMinMs = Number.isFinite(minTs) ? minTs : Date.now() - 86400000;
    state.reshapeMaxMs = maxTs > state.reshapeMinMs ? maxTs : state.reshapeMinMs + 1000;

    state.nodes = nodes;
    state.nodeMap = new Map(nodes.map((n) => [n.id, n]));
    state.edges = (Array.isArray(snap.edges) ? snap.edges : [])
      .map((e) => ({
        ...e,
        from_id: e.from_id || e.from || e.source,
        to_id: e.to_id || e.to || e.target,
      }))
      .filter((e) => e.from_id && e.to_id && state.nodeMap.has(e.from_id) && state.nodeMap.has(e.to_id));
    state.adj = new Map();
    for (const n of nodes) state.adj.set(n.id, []);
    for (const e of state.edges) {
      state.adj.get(e.from_id)?.push({ to: e.to_id, kind: e.edge_kind, reason: e.reason, causal: Boolean(e.is_causal), weight: Number(e.weight) || 0.5 });
      state.adj.get(e.to_id)?.push({ to: e.from_id, kind: e.edge_kind, reason: e.reason, causal: Boolean(e.is_causal), weight: Number(e.weight) || 0.5 });
    }

    const { out, orbits } = buildTargetLayout(nodes, state.shape);
    state.orbits = orbits;
    if (state.layout.size === 0) state.layout = out;
    else startLayoutTransition(out);

    const causalCnt = state.edges.filter((e) => e.is_causal).length;
    const statsEl = $('mv3StarStatsText');
    if (statsEl) statsEl.textContent = `${nodes.length} 节点 · ${state.edges.length} 关联${causalCnt ? ` · ${causalCnt} 因果` : ''}`;
    resetLabelCarousel();

    // 若当前聚焦节点在刷新后已更新，同步刷新浮卡；若已删除则退出聚焦
    if (state.focusId) {
      if (state.nodeMap.has(state.focusId)) renderFocusCard(state.focusId);
      else focusNode(null);
    }
  }


  function sampleLayout(now) {
    let base = state.layout;
    if (state.transition) {
      const t = Math.min(1, (now - state.transition.start) / state.transition.dur);
      const ease = 1 - Math.pow(1 - t, 3);
      base = new Map();
      for (const [id, toPt] of state.transition.to) {
        const fr = state.transition.from.get(id) || toPt;
        base.set(id, { x: fr.x + (toPt.x - fr.x) * ease, y: fr.y + (toPt.y - fr.y) * ease, z: fr.z + (toPt.z - fr.z) * ease });
      }
      if (t >= 1) {
        state.layout = state.transition.to;
        state.transition = null;
      }
    }
    if (!state.flowOn || state.focusId) return base;

    const out = new Map();
    if (state.shape === 'lemniscate') {
      // Gentle living breathing drift without collapsing the force-balanced constellation
      const tSlow = flowTime * 0.00055;
      for (const [id, pt] of base) {
        const orb = state.orbits.get(id);
        const ph = orb ? orb.phase : phaseOf(id);
        out.set(id, {
          x: pt.x + Math.sin(tSlow + ph) * 6.5,
          y: pt.y + Math.cos(tSlow * 0.85 + ph * 1.3) * 5.5,
          z: pt.z + Math.sin(tSlow * 0.7 + ph * 0.8) * 8.0,
        });
      }
      return out;
    }
    const ang = flowTime * 0.00012;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (const [id, pt] of base) {
      out.set(id, { x: pt.x * ca - pt.z * sa, y: pt.y + Math.sin(flowTime * 0.0008 + phaseOf(id)) * 3.0, z: pt.x * sa + pt.z * ca });
    }
    return out;
  }

  function sampleCam(now, dtSec) {
    state.flatBlend = damp(state.flatBlend, state.is2D ? 1 : 0, 7.8, dtSec);
    if (Math.abs(state.flatBlend - (state.is2D ? 1 : 0)) < 0.001) state.flatBlend = state.is2D ? 1 : 0;

    if (state.camTransition) {
      const t = Math.min(1, (now - state.camTransition.start) / state.camTransition.dur);
      const ease = 1 - Math.pow(1 - t, 3);
      const fr = state.camTransition.from;
      const to = state.camTransition.to;
      for (const k of ['yaw', 'pitch', 'dist', 'panX', 'panY', 'targetX', 'targetY', 'targetZ']) {
        state.cam[k] = fr[k] + (to[k] - fr[k]) * ease;
      }
      if (t >= 1) state.camTransition = null;
      return state.cam;
    }

    if (state.wheelTargetDist !== null) {
      state.cam.dist = damp(state.cam.dist, state.wheelTargetDist, 10.5, dtSec);
      if (Math.abs(state.wheelTargetDist - state.cam.dist) < 0.4) {
        state.cam.dist = state.wheelTargetDist;
        state.wheelTargetDist = null;
      }
    }
    if (!drag && !state.is2D) {
      if (Math.abs(state.dragVel.yaw) > 0.00015 || Math.abs(state.dragVel.pitch) > 0.00015) {
        state.cam.yaw += state.dragVel.yaw * dtSec * 60;
        state.cam.pitch = Math.max(-1.32, Math.min(1.32, state.cam.pitch + state.dragVel.pitch * dtSec * 60));
        const decay = Math.exp(-6.2 * dtSec);
        state.dragVel.yaw *= decay;
        state.dragVel.pitch *= decay;
      } else {
        state.dragVel.yaw = 0;
        state.dragVel.pitch = 0;
      }
    }
    return state.cam;
  }

  function projectAll(layoutMap, cam) {
    const invFb = 1 - state.flatBlend;
    const yaw = cam.yaw * invFb;
    const pitch = cam.pitch * invFb;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const focusShift = state.focusId && vw > 860 ? 0.12 : 0;
    const cx = vw * (0.50 - focusShift) + cam.panX;
    const cyS = vh * 0.50 + cam.panY;

    const list = [];
    for (const [id, pt] of layoutMap) {
      const ox = pt.x - cam.targetX;
      const oy = pt.y - cam.targetY;
      const oz = pt.z - cam.targetZ;
      const rx = ox * cy - oz * sy;
      const rz = ox * sy + oz * cy;
      const ry = oy * cp - rz * sp;
      const zCam = (oy * sp + rz * cp) * invFb + cam.dist;
      if (zCam < 28) continue;
      const f = FOCAL / zCam;
      list.push({ id, x: cx + rx * f, y: cyS + ry * f, z: zCam, f: Math.min(2.2, Math.max(0.28, f)) });
    }
    list.sort((a, b) => b.z - a.z);
    return list;
  }


  function resizeCanvas() {
    const canvas = $('mv3StarCanvas');
    const stage = $('mv3StarMapWrap');
    if (!canvas || !stage) return;
    const w = stage.clientWidth || 800;
    const h = stage.clientHeight || 520;
    if (w < 40 || h < 40) return;
    vw = w;
    vh = h;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    bgCache = bakeStarfield(vw, vh);
    bgW = vw;
    bgH = vh;
  }

  function matchTier(m) {
    if (!state.tierFilter) return true;
    if (state.tierFilter === 'dormant') return isDormantNode(m);
    if (state.tierFilter === 'L0') return m.tier === 'L0';
    if (state.tierFilter === 'HOT') return m.tier === 'HOT';
    if (state.tierFilter === 'L1') return m.tier === 'L1' && !isDormantNode(m);
    if (state.tierFilter === 'L2') return m.tier === 'L2' && !isDormantNode(m);
    return true;
  }

  function pickCarouselBatch(projected, now, excludeIds) {
    const eligible = [];
    for (const p of projected) {
      if (p.x < 70 || p.x > vw - 160 || p.y < 92 || p.y > vh - 86) continue;
      const m = state.nodeMap.get(p.id);
      if (!m || isDormantNode(m)) continue;
      eligible.push({ p, m, score: (m.tier === 'L0' ? 3 : m.tier === 'HOT' ? 2.4 : (Number(m.importance) || 0.6) * 2) + p.f * 0.5 });
    }
    if (!eligible.length) return [];
    let unseen = eligible.filter((it) => !LABEL_CAROUSEL.shownIds.has(it.m.id) && !excludeIds.has(it.m.id));
    if (unseen.length < 5) {
      LABEL_CAROUSEL.shownIds.clear();
      unseen = eligible.filter((it) => !excludeIds.has(it.m.id));
      if (!unseen.length) unseen = eligible;
    }
    unseen.sort((a, b) => b.score - a.score);
    const chosen = [];
    for (const it of unseen) {
      if (chosen.length >= 7) break;
      if (chosen.some((c) => Math.abs(it.p.x - c.p.x) < 156 && Math.abs(it.p.y - c.p.y) < 38)) continue;
      chosen.push(it);
    }
    return chosen.map((it, i) => {
      LABEL_CAROUSEL.shownIds.add(it.m.id);
      return { id: it.m.id, startAt: now + i * 165, fadeInMs: 520, holdMs: 3100, fadeOutMs: 640 };
    });
  }

  function syncReshapeUI() {
    const fill = $('mv3RsFill');
    const lbl = $('mv3TimelineLabel');
    const playBtn = $('mv3TimelinePlayBtn');
    if (fill) fill.style.width = `${Math.round(state.reshapeProgress * 100)}%`;
    if (playBtn) {
      playBtn.classList.toggle('is-playing', state.reshapePlaying);
      playBtn.innerHTML = state.reshapePlaying
        ? '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
    }
    if (lbl) {
      if (!state.reshapeOpen || state.reshapeProgress >= 0.995) {
        lbl.textContent = '全部时间';
      } else {
        const curMs = state.reshapeMinMs + (state.reshapeMaxMs - state.reshapeMinMs) * state.reshapeProgress;
        lbl.textContent = new Date(curMs).toISOString().slice(0, 10);
      }
    }
  }

  function renderFrame(now) {
    if (!isStarfieldRenderable()) {
      rafId = 0;
      lastFrameTime = 0;
      return;
    }
    rafId = requestAnimationFrame(renderFrame);
    const canvas = $('mv3StarCanvas');
    if (!canvas) return;
    const light = isLightTheme();
    const wantTheme = light ? 'light' : 'dark';
    if (!bgCache || bgW !== vw || bgH !== vh || bgTheme !== wantTheme) resizeCanvas();
    const ctx = canvas.getContext('2d');
    if (!ctx || !bgCache) return;

    const dtMs = lastFrameTime ? Math.min(50, now - lastFrameTime) : 16.67;
    const dtSec = dtMs / 1000;
    lastFrameTime = now;

    if (state.flowOn && !state.focusId) flowTime += dtMs;
    if (state.reshapeOpen && state.reshapePlaying) {
      state.reshapeProgress = Math.min(1, state.reshapeProgress + dtMs / 12000);
      if (state.reshapeProgress >= 1) state.reshapePlaying = false;
      syncReshapeUI();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgCache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const camNow = sampleCam(now, dtSec);
    const projected = projectAll(sampleLayout(now), camNow);
    const posMap = new Map(projected.map((p) => [p.id, p]));
    interactiveProjected = [];
    renderedLabelBoxes = [];

    // 聚焦扩散光环
    if (shockwaves.length) {
      const nextWaves = [];
      for (const wv of shockwaves) {
        const prog = (now - wv.start) / wv.dur;
        if (prog >= 1) continue;
        nextWaves.push(wv);
        const pt = posMap.get(wv.id);
        if (!pt) continue;
        const ease = 1 - Math.pow(1 - prog, 3);
        ctx.save();
        ctx.strokeStyle = wv.color;
        ctx.globalAlpha = (1 - prog) * 0.55;
        ctx.lineWidth = 1.3 * (1 - prog * 0.45);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 10 + ease * 46, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      shockwaves = nextWaves;
    }

    const cutoffMs = state.reshapeOpen
      ? state.reshapeMinMs + (state.reshapeMaxMs - state.reshapeMinMs) * state.reshapeProgress
      : Infinity;
    const activeRoot = state.focusId || state.hoverId;
    const hopInfo = activeRoot ? (state.focusId === activeRoot && state.focusHopMap ? { dist: state.focusHopMap, treeEdgeKeys: state.focusTreeEdges } : computeHops(activeRoot, 3)) : null;
    const hopDist = hopInfo ? hopInfo.dist : null;
    const treeEdgeKeys = hopInfo ? hopInfo.treeEdgeKeys : null;
    const qLower = state.searchQuery.trim().toLowerCase();

    // 1. 建筑感曲线连线与动态流光点
    let hoveredEdgeReason = null;
    if (state.edgesOn) {
      for (const e of state.edges) {
        const a = posMap.get(e.from_id);
        const b = posMap.get(e.to_id);
        if (!a || !b) continue;
        const ma = state.nodeMap.get(e.from_id);
        const mb = state.nodeMap.get(e.to_id);
        if (state.reshapeOpen && ((Number(ma?.event_ts_ms) || 0) > cutoffMs || (Number(mb?.event_ts_ms) || 0) > cutoffMs)) continue;
        const ek = e.from_id < e.to_id ? `${e.from_id}|${e.to_id}` : `${e.to_id}|${e.from_id}`;
        const bend = Math.min(20, Math.hypot(b.x - a.x, b.y - a.y) * 0.07) * (hash32(ek) % 2 === 0 ? 1 : -1);

        if (hopDist) {
          const isTree = treeEdgeKeys?.has(ek);
          if (!isTree) {
            const dimEdge = light ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.07)';
            if (!state.focusId) drawConstellationLink(ctx, a, b, bend, dimEdge, dimEdge, 0.5, 0.65, Boolean(e.is_causal), null);
            continue;
          }
          const da = hopDist.get(e.from_id);
          const db = hopDist.get(e.to_id);
          const maxH = Math.max(da, db);
          const fromPt = da < db ? a : b;
          const toPt = da < db ? b : a;
          const targetCol = colorForNode(state.nodeMap.get(da < db ? e.to_id : e.from_id));
          const isHB = state.hoverId && (e.from_id === state.hoverId || e.to_id === state.hoverId);

          let colA = e.is_causal ? (light ? '#D97706' : '#FBBF24') : (light ? '#4F46E5' : '#8A95FF');
          let colB = e.is_causal ? (light ? '#F59E0B' : '#FDE68A') : targetCol;
          let alpha = isHB ? 0.96 : 0.78;
          let width = e.is_causal ? 1.8 : (isHB ? 1.9 : 1.35);
          let comet = ((now * 0.00038) + phaseOf(ek)) % 1;
          if (maxH === 2) { colA = light ? 'rgba(79,70,229,0.55)' : 'rgba(138,149,255,0.68)'; alpha = isHB ? 0.85 : 0.54; width = 1.05; comet = ((now * 0.00028) + phaseOf(ek)) % 1; }
          else if (maxH === 3) { colA = light ? 'rgba(124,58,237,0.40)' : 'rgba(167,139,250,0.48)'; alpha = 0.34; width = 0.85; comet = null; }

          const mid = drawConstellationLink(ctx, fromPt, toPt, bend, colA, colB, alpha, width, Boolean(e.is_causal), comet);
          if (isHB && state.focusId && e.reason) hoveredEdgeReason = { text: e.reason, x: mid.mx, y: mid.my };
          continue;
        }

        const alpha = light
          ? Math.min(0.84, Math.max(0.56, ((a.f + b.f) * 0.5) * 0.74))
          : Math.min(0.72, Math.max(0.42, ((a.f + b.f) * 0.5) * 0.62));
        const width = e.is_causal ? 1.85 : (light ? 1.45 : 1.3);
        const colA = e.is_causal ? (light ? '#D97706' : '#FBBF24') : (light ? '#6366F1' : '#8A95FF');
        const colB = e.is_causal ? (light ? '#F59E0B' : '#FDE68A') : (light ? '#94A3B8' : '#64748B');
        const comet = state.flowOn ? ((now * 0.00022) + phaseOf(ek)) % 1 : null;
        drawConstellationLink(ctx, a, b, bend, colA, colB, alpha, width, Boolean(e.is_causal), comet);
      }
    }

    // 2. Linear 几何光学节点
    state.hoverBlend = damp(state.hoverBlend, state.hoverId ? 1 : 0, 14.5, dtSec);
    const isMoving = Boolean(state.camTransition || state.transition || Math.abs(state.dragVel.yaw) > 0.0005 || Math.abs(state.dragVel.pitch) > 0.0005 || (drag && drag.moved));
    state.labelMotionAlpha = damp(state.labelMotionAlpha, isMoving ? 0 : 1, isMoving ? 22 : 9, dtSec);

    const occupied = [];
    const collides = (x, y, w, h) => x < 12 || y < 14 || x + w > vw - 12 || y + h > vh - 68 || occupied.some((b) => x < b.x + b.w + 8 && x + w + 8 > b.x && y < b.y + b.h + 5 && y + h + 5 > b.y);
    const labelQueue = [];

    for (const p of projected) {
      const m = state.nodeMap.get(p.id);
      if (!m) continue;
      const evTs = Number(m.event_ts_ms || m.created_at_ms) || 0;
      if (state.reshapeOpen && evTs > cutoffMs) continue;

      const color = colorForNode(m);
      const isRoot = p.id === activeRoot;
      const isHov = p.id === state.hoverId;
      const hop = hopDist ? hopDist.get(p.id) : undefined;
      const dormant = isDormantNode(m);
      const tMatch = matchTier(m);
      const qMatch = !qLower || String(m.title || '').toLowerCase().includes(qLower) || String(m.body || '').toLowerCase().includes(qLower);

      let dim = false;
      let hopBoost = 1;
      let alpha = dormant ? (0.48 + (Number(m.importance) || 0.5) * 0.2) * Math.min(1, p.f * 0.96) : Math.min(1, 0.78 + (Number(m.importance) || 0.6) * 0.22) * Math.min(1, p.f * 1.02);
      if (hopDist) {
        if (hop === 0) { hopBoost = 1.38; alpha = 1; }
        else if (hop === 1) { hopBoost = 1.20; alpha = 0.98; }
        else if (hop === 2) { hopBoost = 1.06; alpha = 0.86; }
        else if (hop === 3) { hopBoost = 0.96; alpha = 0.68; }
        else { dim = true; alpha = state.focusId ? 0.16 : 0.22; hopBoost = 0.78; }
      } else if ((state.tierFilter && !tMatch) || (qLower && !qMatch)) {
        dim = true;
        alpha = 0.16;
        hopBoost = 0.76;
      }

      const asDorm = dormant && !(isRoot || isHov || hop !== undefined || state.tierFilter === 'dormant');
      const imp = Number(m.importance) || 0.65;
      const r = Math.min(11.5, Math.max(4.6, 5.8 * (asDorm ? 0.72 + imp * 0.32 : 0.84 + imp * 0.56) * p.f * hopBoost));
      const highlight = !dim && !asDorm && (isRoot || isHov || m.tier === 'L0' || m.tier === 'HOT' || hop === 1);

      if (!dim) {
        interactiveProjected.push(p);
        // 柔和光学晕影（双主题无过曝）
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * (asDorm ? 0.45 : highlight ? 0.92 : 0.68));
        const sp = getStarSprite(color, highlight, asDorm);
        const gr = r * (asDorm ? 2.2 : isRoot ? 3.8 : highlight ? 3.2 : 2.5);
        ctx.drawImage(sp, p.x - gr, p.y - gr, gr * 2, gr * 2);
        ctx.restore();

        // 精密几何节点实心核 + 边框高光
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = light ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.38)';
        ctx.lineWidth = isRoot || isHov ? 1.6 : 1.05;
        ctx.stroke();

        // 极简高光内核点
        if (!asDorm) {
          ctx.fillStyle = 'rgba(255,255,255,0.78)';
          ctx.beginPath();
          ctx.arc(p.x - r * 0.24, p.y - r * 0.24, Math.max(1.0, r * 0.26), 0, Math.PI * 2);
          ctx.fill();
        }

        if (m.tier === 'L0') {
          ctx.strokeStyle = hexToRgba(color, light ? 0.45 : 0.52);
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 4.8, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (m.tier === 'HOT' && !asDorm) {
          const hp = ((now / 2200) + phaseOf(m.id)) % 1;
          ctx.strokeStyle = hexToRgba(color, (1 - hp) * 0.56);
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 2.5 + hp * 11, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (isRoot || isHov) {
          ctx.strokeStyle = light ? 'rgba(79,70,229,0.82)' : 'rgba(255,255,255,0.88)';
          ctx.globalAlpha = isRoot ? 0.90 : (0.65 * Math.max(0.3, state.hoverBlend));
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2.0, r * 0.65), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (!dim) {
        const direct = Boolean(hopDist || state.tierFilter || qLower);
        if (isHov || isRoot) {
          labelQueue.push({ id: p.id, prio: isRoot ? 100 : 95, text: clipText(m.title, isRoot ? 18 : 15), px: p.x, py: p.y, r, color, alpha: 1, isBold: true });
        } else if (direct) {
          const prio = hop === 1 ? 80 : hop === 2 ? 60 : (qLower && qMatch) ? 58 : (state.tierFilter && tMatch) ? 46 : 0;
          if (prio > 0) labelQueue.push({ id: p.id, prio, text: clipText(m.title, 14), px: p.x, py: p.y, r, color, alpha: Math.min(0.96, alpha + 0.08), isBold: false });
        } else if (state.nodes.length <= 24) {
          // 中小规模知识图谱直接清晰常驻所有可见节点标题（防重叠自动排布）
          const prio = (m.tier === 'L0' ? 70 : m.tier === 'HOT' ? 65 : 40) + Math.round(imp * 20);
          labelQueue.push({ id: p.id, prio, text: clipText(m.title, 14), px: p.x, py: p.y, r, color, alpha: 0.92, isBold: m.tier === 'L0' });
        }
      }
    }

    // 统一绘制 Linear 轻胶囊标签（双主题高对比度）
    const drawPillLabel = (text, rx, ry, w, h, alphaVal, isBold, accentCol) => {
      const padX = 7;
      const padY = 3;
      const bx = rx - padX;
      const by = ry - padY;
      const bw = w + padX * 2;
      const bh = h + padY * 2;
      ctx.globalAlpha = alphaVal;
      ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.88)' : 'rgba(17, 19, 23, 0.84)';
      ctx.strokeStyle = isBold
        ? hexToRgba(accentCol, light ? 0.42 : 0.48)
        : (light ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.10)');
      ctx.lineWidth = isBold ? 1.0 : 0.75;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.fill();
      ctx.stroke();
      ctx.textBaseline = 'top';
      ctx.fillStyle = light ? '#111318' : '#F2F4F8';
      ctx.fillText(text, rx, ry);
    };

    // 3. 大规模图谱防重叠标签轮播（>24 节点时启用）
    if (state.nodes.length > 24 && state.labelMotionAlpha > 0.02 && !hopDist && !state.tierFilter && !qLower && !state.reshapeOpen) {
      const sk = `${state.scope}:${state.shape}`;
      if (LABEL_CAROUSEL.scopeKey !== sk) { LABEL_CAROUSEL.scopeKey = sk; resetLabelCarousel(); }
      if (LABEL_CAROUSEL.activeBatch.length === 0 || now >= LABEL_CAROUSEL.nextSwapAt) {
        const prevIds = new Set(LABEL_CAROUSEL.activeBatch.map((x) => x.id));
        if (LABEL_CAROUSEL.activeBatch.length > 0) LABEL_CAROUSEL.fadingBatch = LABEL_CAROUSEL.activeBatch.slice();
        LABEL_CAROUSEL.activeBatch = pickCarouselBatch(projected, now, prevIds);
        LABEL_CAROUSEL.nextSwapAt = now + 3500;
      }
      const drawCar = (it) => {
        if (it.id === state.hoverId) return;
        const el = now - it.startAt;
        if (el < 0 || el >= it.fadeInMs + it.holdMs + it.fadeOutMs) return;
        const p = posMap.get(it.id);
        const m = state.nodeMap.get(it.id);
        if (!p || !m) return;
        const env = el < it.fadeInMs
          ? (1 - Math.pow(1 - el / it.fadeInMs, 3))
          : (el > it.fadeInMs + it.holdMs ? Math.pow(1 - (el - it.fadeInMs - it.holdMs) / it.fadeOutMs, 2) : 1);
        if (env <= 0.01) return;
        const text = clipText(m.title, 13);
        ctx.save();
        ctx.font = '500 11.5px "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        const tw = ctx.measureText(text).width;
        const lx = Math.round((p.x + tw + 24 < vw - 14) ? (p.x + 14) : (p.x - tw - 14));
        const ly = Math.round(p.y - 7);
        if (env * state.labelMotionAlpha > 0.16) renderedLabelBoxes.push({ id: it.id, x: lx - 7, y: ly - 4, w: tw + 14, h: 22 });
        drawPillLabel(text, lx, ly, tw, 14, env * state.labelMotionAlpha * 0.94, m.tier === 'L0', colorForNode(m));
        ctx.restore();
      };
      LABEL_CAROUSEL.fadingBatch = LABEL_CAROUSEL.fadingBatch.filter((it) => (now - it.startAt) < (it.fadeInMs + it.holdMs + it.fadeOutMs));
      LABEL_CAROUSEL.fadingBatch.forEach(drawCar);
      LABEL_CAROUSEL.activeBatch.forEach(drawCar);
    }

    if (state.labelMotionAlpha > 0.02) {
      labelQueue.sort((a, b) => b.prio - a.prio);
      let placed = 0;
      const maxL = hopDist ? 20 : 18;
      for (const lb of labelQueue) {
        if (placed >= maxL) break;
        ctx.save();
        ctx.font = `${lb.isBold ? '600 12px' : '500 11.5px'} "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
        const w = ctx.measureText(lb.text).width;
        const h = 15;
        const cands = [
          { x: lb.px - w * 0.5, y: lb.py + lb.r + 10 },
          { x: lb.px - w * 0.5, y: lb.py - lb.r - 10 - h },
          { x: lb.px + lb.r + 12, y: lb.py - h * 0.5 },
          { x: lb.px - lb.r - 12 - w, y: lb.py - h * 0.5 },
        ];
        const chosen = cands.find((c) => !collides(c.x - 7, c.y - 3, w + 14, h + 6)) || (lb.isBold ? { x: lb.px - w * 0.5, y: lb.py + lb.r + 12 } : null);
        if (chosen) {
          const rx = Math.round(chosen.x);
          const ry = Math.round(chosen.y);
          occupied.push({ x: rx - 7, y: ry - 3, w: w + 14, h: h + 6 });
          renderedLabelBoxes.push({ id: lb.id, x: rx - 7, y: ry - 3, w: w + 14, h: h + 6 });
          drawPillLabel(lb.text, rx, ry, w, h, lb.alpha * state.labelMotionAlpha, lb.isBold, lb.color);
          placed += 1;
        }
        ctx.restore();
      }
    }

    if (hoveredEdgeReason && state.labelMotionAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = state.labelMotionAlpha;
      ctx.font = '500 11px "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const tw = ctx.measureText(hoveredEdgeReason.text).width;
      const rx = hoveredEdgeReason.x - tw * 0.5 - 8;
      const ry = hoveredEdgeReason.y - 11;
      ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(20, 22, 29, 0.94)';
      ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.roundRect(rx, ry, tw + 16, 22, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = light ? '#111318' : '#F2F4F8';
      ctx.textBaseline = 'middle';
      ctx.fillText(hoveredEdgeReason.text, rx + 8, hoveredEdgeReason.y);
      ctx.restore();
    }
  }

  function hitTest(x, y) {
    let best = null;
    let bestD = 19;
    for (let i = interactiveProjected.length - 1; i >= 0; i -= 1) {
      const p = interactiveProjected[i];
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (best) return best;
    for (let i = renderedLabelBoxes.length - 1; i >= 0; i -= 1) {
      const b = renderedLabelBoxes[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        const p = interactiveProjected.find((it) => it.id === b.id);
        if (p) return p;
      }
    }
    return null;
  }

  function updateHoverTip(memId, stageX, stageY) {
    const tip = $('mv3HoverTip');
    if (!tip) return;
    if (!memId || state.focusId === memId) {
      tip.hidden = true;
      return;
    }
    const m = state.nodeMap.get(memId);
    if (!m) { tip.hidden = true; return; }
    const tm = tierBadgeMeta(m);
    const { dist } = computeHops(m.id, 3);
    let h1 = 0, h2 = 0, h3 = 0;
    for (const d of dist.values()) { if (d === 1) h1++; else if (d === 2) h2++; else if (d === 3) h3++; }
    tip.innerHTML = `
      <div class="ln-ht-head">
        <span class="mv3-tier-chip" style="background:${tm.bg};color:${tm.fg}">${esc(tm.label)}</span>
        <span class="ln-ht-weight">权重 ${(Number(m.importance) || 0.6).toFixed(2)}</span>
      </div>
      <div class="ln-ht-title">${esc(m.title)}</div>
      <div class="ln-ht-body">${esc(m.body)}</div>
      <div class="ln-ht-foot">
        <span>1跳 <b>${h1}</b></span><span>2跳 <b>${h2}</b></span><span>3跳 <b>${h3}</b></span>
        <span class="ln-ht-cta">单击聚焦 →</span>
      </div>`;
    tip.hidden = false;
    const tw = tip.offsetWidth || 276;
    const th = tip.offsetHeight || 136;
    let left = stageX + 18;
    let top = stageY - 12;
    if (left + tw > vw - 14) left = stageX - tw - 18;
    if (top + th > vh - 72) top = vh - th - 72;
    tip.style.left = `${Math.max(12, left)}px`;
    tip.style.top = `${Math.max(14, top)}px`;
  }

  function renderFocusCard(id) {
    const card = $('mv3FocusCard');
    const m = state.nodeMap.get(id);
    if (!card || !m) return;
    card.hidden = false;

    const tm = tierBadgeMeta(m);
    const tierEl = $('mv3InsTier');
    if (tierEl) {
      tierEl.textContent = tm.label;
      tierEl.style.background = tm.bg;
      tierEl.style.color = tm.fg;
    }
    const scopeText = formatScopeLabel(m.scope);
    const dateStr = m.event_date ? String(m.event_date).trim() : '';
    $('mv3InsScope').textContent = dateStr ? `${scopeText} · ${dateStr}` : scopeText;
    $('mv3InsTitle').textContent = m.title || '';
    $('mv3InsBody').textContent = m.body || '';

    const metricsEl = $('mv3InsMetrics');
    if (metricsEl) {
      const chips = [
        `<span class="mv3-badge">权重 ${(Number(m.importance) || 0.6).toFixed(2)}</span>`,
        m.reinforce_count ? `<span class="mv3-badge is-sky">强化 ${m.reinforce_count}次</span>` : '',
        m.visibility ? `<span class="mv3-badge ${m.visibility === 'private' ? 'is-rose' : (m.visibility === 'global' ? 'is-gold' : 'is-sky')}">${m.visibility === 'private' ? '仅私密' : (m.visibility === 'global' ? '全局可见' : '仅本域')}</span>` : '',
        m.privacy_flag?.sensitive ? '<span class="mv3-badge is-red">敏感保护</span>' : '',
      ].filter(Boolean);
      metricsEl.innerHTML = chips.join('');
    }
    $('mv3InsTags').innerHTML = (m.tags || []).map((t) => `<span class="ln-mem-tag">#${esc(t)}</span>`).join('');

    const hops = computeHops(id, 3);
    state.focusHopMap = hops.dist;
    state.focusTreeEdges = hops.treeEdgeKeys;
    const neighbors = [];
    for (const [nid, d] of hops.dist.entries()) {
      if (d === 0) continue;
      const nm = state.nodeMap.get(nid);
      if (nm) neighbors.push({ id: nid, hop: d, title: nm.title, reason: hops.via.get(nid) || '' });
    }
    neighbors.sort((a, b) => a.hop - b.hop);
    $('mv3InsHopsCount').textContent = `${neighbors.length} 条`;
    $('mv3InsHopsList').innerHTML = neighbors.slice(0, 18).map((nb) => `
      <button type="button" class="ln-mem-hop-btn" data-mv3-jump="${esc(nb.id)}">
        <span class="ln-mem-hop-badge is-h${nb.hop}">${nb.hop}跳</span>
        <span class="ln-mem-hop-title">${esc(nb.title)}</span>
        <span class="ln-mem-hop-reason">${esc(nb.reason)}</span>
      </button>`).join('') || '<div class="ln-mem-ins-muted">暂无关联记忆节点</div>';

    const isHot = Boolean(m.isHotChunk);
    const dormant = isDormantNode(m);
    $('mv3InsEditBtn').hidden = isHot;
    $('mv3InsPinBtn').hidden = isHot || m.tier === 'L0' || dormant;
    $('mv3InsRestoreBtn').hidden = isHot || !dormant;
    $('mv3InsPromoteBtn').hidden = !isHot;
    $('mv3InsForgetBtn').hidden = isHot;
  }

  function focusNode(id, { immediate = false } = {}) {
    // 关系图画布已移除：所有跨分栏定位请求无缝跳转到线性记忆档案库并高亮对应条目
    if (!$('mv3StarCanvas')) {
      if (id && state.nodeMap.has(id)) {
        globalScope.__LN_MEM_ARCHIVE__?.selectMemory?.(id, { scroll: true });
      }
      return;
    }
    const card = $('mv3FocusCard');
    const exitBtn = $('mv3ExitEgoBtn');
    const tip = $('mv3HoverTip');
    if (tip) tip.hidden = true;
    if (!id || !state.nodeMap.has(id)) {
      const hadFocus = Boolean(state.focusId);
      state.focusId = null;
      state.focusHopMap = null;
      state.focusTreeEdges = null;
      if (card) card.hidden = true;
      if (exitBtn) exitBtn.hidden = true;
      if (immediate) {
        state.cam = { ...CAM_DEFAULT };
        state.camTransition = null;
        state.labelMotionAlpha = 1;
      } else if (hadFocus) {
        startCamTransition(CAM_DEFAULT, 640);
      }
      return;
    }

    state.focusId = id;
    const m = state.nodeMap.get(id);
    if (!prefersReducedMotion()) {
      shockwaves.push({ id, color: colorForNode(m), start: performance.now(), dur: 640 });
    }
    const pt = state.layout.get(id);
    if (pt) {
      startCamTransition({
        yaw: state.cam.yaw,
        pitch: state.cam.pitch,
        dist: 680,
        panX: 0,
        panY: 0,
        targetX: pt.x,
        targetY: pt.y,
        targetZ: pt.z,
      }, 820);
    }
    if (exitBtn) exitBtn.hidden = false;
    renderFocusCard(id);
  }

  function renderSearchPop() {
    const pop = $('mv3SearchPop');
    if (!pop) return;
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) { pop.hidden = true; return; }
    const hits = state.nodes.filter((m) => String(m.title || '').toLowerCase().includes(q) || String(m.body || '').toLowerCase().includes(q)).slice(0, 14);
    pop.innerHTML = hits.length
      ? hits.map((m) => `
        <button type="button" class="ln-mem-search-hit" data-mv3-jump="${esc(m.id)}">
          <span class="ln-mem-hit-dot" style="background:${colorForNode(m)}"></span>
          <span class="ln-mem-hit-title">${esc(m.title)}</span>
          <span class="ln-mem-hit-tier">${esc(m.tier)}</span>
        </button>`).join('')
      : '<div class="ln-mem-search-empty">未找到匹配的记忆节点</div>';
    pop.hidden = false;
  }

  // ── 平直下划线二级导航切换（复用 router.js transitionSubTabPanels 过渡） ────
  function setMv3MainTab(nextTab, { animate = true } = {}) {
    const target = TAB_ORDER.includes(nextTab) ? nextTab : 'starmap';
    const prevTab = state.activeTab || 'starmap';
    state.activeTab = target;

    const tabsBar = $('memMainTabs');
    if (tabsBar) {
      tabsBar.querySelectorAll('[data-mv3-tab]').forEach((btn) => {
        const active = btn.dataset.mv3Tab === target;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      tabsBar.__lgSeg?.sync?.();
    }

    const prevIdx = TAB_ORDER.indexOf(prevTab);
    const nextIdx = TAB_ORDER.indexOf(target);
    const prevEl = document.querySelector(`#section-memory-v3-center [data-mv3-panel="${prevTab}"]`);
    const nextEl = document.querySelector(`#section-memory-v3-center [data-mv3-panel="${target}"]`);
    const applyVisibility = () => {
      document.querySelectorAll('#section-memory-v3-center [data-mv3-panel]').forEach((p) => {
        p.hidden = p.dataset.mv3Panel !== target;
      });
      if (target === 'starmap') {
        requestAnimationFrame(() => {
          resizeCanvas();
          startLoop();
        });
      } else {
        stopLoop();
      }
    };

    if (animate && prevTab !== target && typeof window.transitionSubTabPanels === 'function') {
      window.transitionSubTabPanels({
        prevEls: prevEl ? [prevEl] : [],
        nextEls: nextEl ? [nextEl] : [],
        dir: nextIdx >= prevIdx ? 1 : -1,
        span: Math.max(1, Math.abs(nextIdx - prevIdx)),
        hostCard: $('section-memory-v3-center'),
        animate: true,
        applyVisibility,
      });
    } else {
      applyVisibility();
    }
  }
  window.setMv3MainTab = setMv3MainTab;

  // ── 顶部指标与作用域同步 ──────────────────────────────────────────────────
  function renderHeaderAndScopes() {
    const snap = state.snapshot;
    if (!snap) return;
    const cEl = $('mv3StatCards');
    const hEl = $('mv3StatHot');
    const eEl = $('mv3StatEdges');
    if (cEl) cEl.innerHTML = `<span class="mv3-metric-dot" style="background:#3B82F6" aria-hidden="true"></span>卡片 ${(snap.cards || []).length}`;
    if (hEl) hEl.innerHTML = `<span class="mv3-metric-dot" style="background:#F43F5E" aria-hidden="true"></span>热区 ${(snap.hotChunks || []).length}`;
    if (eEl) eEl.innerHTML = `<span class="mv3-metric-dot" style="background:#10B981" aria-hidden="true"></span>关联 ${(snap.edges || []).length}`;

    const c = snap.circadian;
    const pill = $('mv3CircGuardPill');
    const txt = $('mv3CircGuardText');
    if (c && pill && txt) {
      pill.classList.remove('is-guard', 'is-pending', 'is-sleep', 'is-awake');
      if (c.pendingSleepActive) {
        txt.textContent = `待入睡监听 ${c.pendingSleepRemainMin}m · 自驱`;
        pill.classList.add('is-pending');
      } else if (c.isOwnerSleeping) {
        txt.textContent = '主人休眠中 · 自驱作息';
        pill.classList.add('is-sleep');
      } else if (c.awakeGuardActive) {
        txt.textContent = `清醒 ${c.awakeHours}h · 禁催睡护栏`;
        pill.classList.add('is-guard');
      } else if (!c.hasRealWakeAnchor) {
        txt.textContent = '作息引擎 · 自驱中心';
      } else {
        txt.textContent = `已醒 ${c.awakeHours}h · 自驱作息`;
        pill.classList.add('is-awake');
      }
    }

    const sel = $('mv3ScopeSelect');
    if (sel && Array.isArray(snap.scopes)) {
      const cur = state.scope;
      sel.innerHTML = `<option value="all">全部作用域 (${snap.scopes.length})</option>`
        + snap.scopes.map((sc) => `<option value="${esc(sc)}">${esc(formatScopeLabel(sc))}</option>`).join('');
      sel.value = cur;
    }
  }

  // ── 共享核心桥接对象（供 memory-v3-panels.js 与 linear-memory-archive.js 调用） ──
  const core = {
    state,
    req,
    toast,
    openModal,
    closeModal,
    focusNode,
    setMv3MainTab,
    resizeCanvas,
    startLoop,
    stopLoop,
    computeHops,
    tierBadgeMeta,
    isDormantNode,
    refreshAll: null,
  };

  async function refreshAll() {
    if (!$('section-memory-v3-center')) return;
    const refBtn = $('mv3RefreshBtn');
    if (refBtn) refBtn.classList.add('is-loading');
    try {
      const [snapRes, diaryRes, ledgRes, traceRes, batchRes, tombRes] = await Promise.all([
        req(`/api/memory-v3/snapshot?scope=${encodeURIComponent(state.scope)}`),
        req('/api/memory-v3/diaries'),
        req('/api/memory-v3/ledgers'),
        req('/api/memory-v3/traces?limit=40'),
        req('/api/memory-v3/distill/batches'),
        req('/api/memory-v3/tombstones'),
      ]);
      if (snapRes?.ok) {
        state.snapshot = snapRes;
        state.timeline = snapRes.todayTimeline || snapRes.timeline || null;
      } else if (snapRes?.error) {
        toast(`记忆中心加载失败：${snapRes.error}`);
      }
      state.diaries = Array.isArray(diaryRes?.diaries) ? diaryRes.diaries : [];
      state.ledgers = ledgRes || null;
      state.profiles = Array.isArray(ledgRes?.profiles) ? ledgRes.profiles : [];
      state.traces = Array.isArray(traceRes?.traces) ? traceRes.traces : [];
      state.batches = Array.isArray(batchRes?.batches) ? batchRes.batches : [];
      state.tombstones = Array.isArray(tombRes?.tombstones) ? tombRes.tombstones : [];

      buildGraphData();
      renderHeaderAndScopes();
      window.__LN_MEM_ARCHIVE__?.render?.(core);
      const panels = window.__MV3_PANELS__;
      if (panels) {
        panels.renderTodayPanel(core);
        panels.renderLongtermPanel(core);
        panels.renderPeoplePanel(core);
        panels.renderOpsPanel(core);
      }
      if (state.activeTab === 'starmap') {
        requestAnimationFrame(() => {
          resizeCanvas();
          startLoop();
        });
      }
    } catch (err) {
      toast(`记忆中心加载失败：${err?.message || err}`);
    } finally {
      if (refBtn) refBtn.classList.remove('is-loading');
    }
  }
  core.refreshAll = refreshAll;
  window.__MV3_CORE__ = core;

  function bindEvents() {
    if (bound) return;
    const sec = $('section-memory-v3-center');
    if (!sec) return;
    bound = true;

    // 底部原生悬浮胶囊绑定
    const tabsBar = $('memMainTabs');
    if (tabsBar) {
      tabsBar.addEventListener('click', (ev) => {
        const btn = ev.target.closest?.('[data-mv3-tab]');
        if (btn) setMv3MainTab(btn.dataset.mv3Tab, { animate: true });
      });
      if (!tabsBar.__lgSeg && typeof window.mountLiquidSegmented === 'function') {
        const seg = window.mountLiquidSegmented(tabsBar, {
          itemSelector: ':scope > [data-mv3-tab]',
          activeClass: 'is-active',
          onPick: (btn) => setMv3MainTab(btn.dataset.mv3Tab, { animate: true }),
        });
        if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
      }
    }

    // 顶栏按钮
    $('mv3RefreshBtn')?.addEventListener('click', () => void refreshAll());
    $('mv3RunDistillBtn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-loading');
      try {
        const r = await req('/api/memory-v3/distill/run', { method: 'POST', body: {} });
        const res = r?.result || r || {};
        toast(r?.ok ? `整理完成：沉降 ${res.demotedCount || 0}、退役 ${res.retiredCount || 0}、晋升建议 ${res.promoSuggested || 0}` : `整理失败：${r?.error || ''}`);
        await refreshAll();
      } finally {
        btn.disabled = false;
        btn.classList.remove('is-loading');
      }
    });
    $('mv3CircGuardPill')?.addEventListener('click', () => {
      if (typeof window.setConsolePage === 'function') {
        window.setConsolePage('life', { focus: true, target: 'autonomy-rhythm' });
        if (typeof window.setBlueprintHubTab === 'function') {
          window.setBlueprintHubTab('life', 'autonomy', { subTarget: 'autonomy-rhythm', animate: false, hydrate: true });
        }
      }
    });

    // 星图顶部控件
    $('mv3ScopeSelect')?.addEventListener('change', (ev) => {
      state.scope = ev.target.value || 'all';
      focusNode(null);
      void refreshAll();
    });
    $('mv3StarSearch')?.addEventListener('input', (ev) => {
      state.searchQuery = ev.target.value || '';
      renderSearchPop();
    });
    $('mv3StarQuickAddBtn')?.addEventListener('click', () => {
      window.__MV3_PANELS__?.openCardModal?.(core, null);
    });
    document.addEventListener('pointerdown', (ev) => {
      const pop = $('mv3SearchPop');
      if (pop && !pop.hidden && !ev.target.closest?.('.mv3-star-search-wrap')) pop.hidden = true;
    });

    $('mv3FullscreenBtn')?.addEventListener('click', () => {
      const dialog = $('lnMemGraphOverlay')?.querySelector('.ln-mem-graph-dialog');
      const wrap = $('mv3StarMapWrap');
      const on = dialog ? dialog.classList.toggle('is-fullscreen') : wrap?.classList.toggle('is-fullscreen');
      $('mv3FullscreenBtn').textContent = on ? '退出全屏' : '全屏';
      requestAnimationFrame(resizeCanvas);
    });

    // 快捷键：/ 聚焦图谱搜索，Esc 退出全屏或聚焦
    document.addEventListener('keydown', (ev) => {
      const portal = $('mv3ModalPortal');
      if (portal && !portal.hidden) return;
      if (!isStarfieldRenderable()) return;
      const tag = String(ev.target?.tagName || '').toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (ev.key === '/' && !inInput) {
        ev.preventDefault();
        $('mv3StarSearch')?.focus();
      } else if (ev.key === 'Escape') {
        const dialog = $('lnMemGraphOverlay')?.querySelector('.ln-mem-graph-dialog');
        if (dialog?.classList.contains('is-fullscreen')) {
          dialog.classList.remove('is-fullscreen');
          if ($('mv3FullscreenBtn')) $('mv3FullscreenBtn').textContent = '全屏';
          requestAnimationFrame(resizeCanvas);
        } else if (state.focusId) {
          focusNode(null);
        } else if (state.searchQuery) {
          state.searchQuery = '';
          if ($('mv3StarSearch')) $('mv3StarSearch').value = '';
          renderSearchPop();
        }
      }
    });

    // 图谱层级过滤与时间回放（支持门户化后独立事件委托）
    const graphRoot = $('lnMemGraphOverlay') || sec;
    graphRoot.querySelectorAll('[data-mv3-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tierFilter = btn.dataset.mv3Tier || '';
        graphRoot.querySelectorAll('[data-mv3-tier]').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });
    $('mv3ReshapeToggleBtn')?.addEventListener('click', () => {
      state.reshapeOpen = !state.reshapeOpen;
      const bar = $('mv3ReshapeBar');
      if (bar) bar.hidden = !state.reshapeOpen;
      $('mv3ReshapeToggleBtn')?.classList.toggle('is-active', state.reshapeOpen);
      if (!state.reshapeOpen) { state.reshapePlaying = false; state.reshapeProgress = 1; }
      syncReshapeUI();
    });
    $('mv3TimelinePlayBtn')?.addEventListener('click', () => {
      if (state.reshapeProgress >= 0.99) state.reshapeProgress = 0.05;
      state.reshapePlaying = !state.reshapePlaying;
      syncReshapeUI();
    });
    const rsWrap = $('mv3RsTrackWrap');
    if (rsWrap) {
      const updateFromEv = (ev) => {
        const rect = rsWrap.getBoundingClientRect();
        state.reshapeProgress = Math.min(1, Math.max(0.02, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        state.reshapePlaying = false;
        syncReshapeUI();
      };
      rsWrap.addEventListener('pointerdown', (ev) => {
        rsWrap.classList.add('is-dragging');
        rsWrap.setPointerCapture?.(ev.pointerId);
        updateFromEv(ev);
      });
      rsWrap.addEventListener('pointermove', (ev) => {
        if (rsWrap.classList.contains('is-dragging')) updateFromEv(ev);
      });
      rsWrap.addEventListener('pointerup', () => rsWrap.classList.remove('is-dragging'));
      rsWrap.addEventListener('pointercancel', () => rsWrap.classList.remove('is-dragging'));
    }

    // 底部星海控制浮岛
    $('mv3TopoSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-topo]');
      if (!btn) return;
      state.shape = btn.dataset.mv3Topo;
      $('mv3TopoSeg').querySelectorAll('.mv3-star-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      const { out, orbits } = buildTargetLayout(state.nodes, state.shape);
      state.orbits = orbits;
      startLayoutTransition(out);
    });
    $('mv3ToggleEdgesBtn')?.addEventListener('click', (ev) => {
      state.edgesOn = !state.edgesOn;
      ev.currentTarget.classList.toggle('is-on', state.edgesOn);
    });
    $('mv3ToggleFlowBtn')?.addEventListener('click', (ev) => {
      state.flowOn = !state.flowOn;
      ev.currentTarget.classList.toggle('is-on', state.flowOn);
    });
    $('mv3Toggle2dBtn')?.addEventListener('click', (ev) => {
      state.is2D = !state.is2D;
      ev.currentTarget.classList.toggle('is-on', state.is2D);
    });
    $('mv3ZoomInBtn')?.addEventListener('click', () => {
      state.camTransition = null;
      const base = state.wheelTargetDist ?? state.cam.dist;
      state.wheelTargetDist = Math.max(340, base * 0.82);
    });
    $('mv3ZoomOutBtn')?.addEventListener('click', () => {
      state.camTransition = null;
      const base = state.wheelTargetDist ?? state.cam.dist;
      state.wheelTargetDist = Math.min(2400, base * 1.22);
    });
    $('mv3ResetCamBtn')?.addEventListener('click', () => {
      state.is2D = false;
      $('mv3Toggle2dBtn')?.classList.remove('is-on');
      focusNode(null);
    });
    $('mv3ExitEgoBtn')?.addEventListener('click', () => focusNode(null));
    $('mv3InsCloseBtn')?.addEventListener('click', () => focusNode(null));

    // 聚焦浮卡动作（编辑 / 置顶 / 恢复 / 热区转正 / 遗忘）
    $('mv3InsEditBtn')?.addEventListener('click', () => {
      if (!state.focusId) return;
      const m = state.nodeMap.get(state.focusId);
      if (m && !m.isHotChunk) window.__MV3_PANELS__?.openCardModal?.(core, m);
    });
    $('mv3InsPinBtn')?.addEventListener('click', async () => {
      if (!state.focusId) return;
      await req(`/api/memory-v3/cards/${encodeURIComponent(state.focusId)}`, { method: 'PUT', body: { tier: 'L0', importance: 0.95 } });
      toast('已置顶为 L0 核心记忆');
      void refreshAll();
    });
    $('mv3InsRestoreBtn')?.addEventListener('click', async () => {
      if (!state.focusId) return;
      const r = await req(`/api/memory-v3/cards/${encodeURIComponent(state.focusId)}/restore`, { method: 'POST', body: {} });
      toast(r?.ok ? '已唤醒恢复为活跃记忆' : `恢复失败：${r?.error || ''}`);
      void refreshAll();
    });
    $('mv3InsPromoteBtn')?.addEventListener('click', () => {
      if (!state.focusId) return;
      const m = state.nodeMap.get(state.focusId);
      if (m?.rawHotChunk) {
        window.__MV3_PANELS__?.openPromoteHotModal?.(core, m.rawHotChunk, { onDone: () => focusNode(null) });
      }
    });
    $('mv3InsForgetBtn')?.addEventListener('click', () => {
      if (!state.focusId) return;
      const m = state.nodeMap.get(state.focusId);
      if (m && !m.isHotChunk) {
        window.__MV3_PANELS__?.openDeleteCardModal?.(core, m, { onDone: () => focusNode(null) });
      }
    });

    // 搜索跳转与星脉点击跳转
    sec.addEventListener('click', (ev) => {
      const jumpEl = ev.target.closest?.('[data-mv3-jump]');
      if (!jumpEl) return;
      const pop = $('mv3SearchPop');
      if (pop) pop.hidden = true;
      focusNode(jumpEl.dataset.mv3Jump);
    });

    // Canvas 指针与滚轮交互
    const canvas = $('mv3StarCanvas');
    if (canvas) {
      canvas.addEventListener('pointerdown', (ev) => {
        const rect = canvas.getBoundingClientRect();
        drag = { startX: ev.clientX, startY: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, moved: false, rect };
        state.camTransition = null;
        canvas.classList.add('is-grabbing');
        canvas.setPointerCapture?.(ev.pointerId);
      });
      canvas.addEventListener('pointermove', (ev) => {
        const rect = canvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        if (drag) {
          const dx = ev.clientX - drag.lastX;
          const dy = ev.clientY - drag.lastY;
          if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) > 4) drag.moved = true;
          drag.lastX = ev.clientX;
          drag.lastY = ev.clientY;
          if (state.is2D) {
            state.cam.panX += dx;
            state.cam.panY += dy;
          } else {
            const dyaw = dx * 0.0056;
            const dpitch = dy * 0.0056;
            state.cam.yaw += dyaw;
            state.cam.pitch = Math.max(-1.32, Math.min(1.32, state.cam.pitch + dpitch));
            state.dragVel.yaw = dyaw;
            state.dragVel.pitch = dpitch;
          }
          $('mv3HoverTip').hidden = true;
          return;
        }
        const hit = hitTest(x, y);
        state.hoverId = hit ? hit.id : null;
        canvas.classList.toggle('is-pointer', Boolean(hit));
        updateHoverTip(state.hoverId, x, y);
      });
      canvas.addEventListener('pointerup', (ev) => {
        if (!drag) return;
        const wasMoved = drag.moved;
        const rect = canvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        drag = null;
        canvas.classList.remove('is-grabbing');
        if (!wasMoved) {
          const hit = hitTest(x, y);
          if (hit) focusNode(hit.id);
          else if (state.focusId) focusNode(null);
        }
      });
      canvas.addEventListener('pointerleave', () => {
        if (!drag) {
          state.hoverId = null;
          $('mv3HoverTip').hidden = true;
        }
      });
      canvas.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        state.camTransition = null;
        const base = state.wheelTargetDist ?? state.cam.dist;
        state.wheelTargetDist = Math.min(2400, Math.max(340, base * (1 + Math.sign(ev.deltaY) * 0.12)));
      }, { passive: false });
      window.addEventListener('resize', () => {
        if (state.activeTab === 'starmap') resizeCanvas();
      });
    }

    // 页面可见性自动休眠 / 恢复星图动画
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else if (isStarfieldRenderable()) startLoop();
    });

    // 绑定四大子面板事件
    window.__MV3_PANELS__?.bindPanelEvents?.(core);
    startLoop();
  }

  window.refreshMemoryV3Center = function refreshMemoryV3Center() {
    bindEvents();
    resizeCanvas();
    startLoop();
    return refreshAll();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
    return { refreshMemoryV3Center: globalScope.refreshMemoryV3Center };
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/memory-v3-center', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
