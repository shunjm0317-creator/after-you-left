/**
 * Linear Precision Memory Archive Controller
 * (public/views/features/linear-memory-archive.js)
 *
 * 纯粹 Linear 线性记忆档案库（分组记忆流 + 右侧常驻检视面板 + 1/2/3 跳关联点击跳转）
 * - 100% 复用 window.__MV3_CORE__ 与 window.__MV3_PANELS__ 的既有数据与 CRUD 弹窗；
 * - 键盘 ↑/↓ 巡检、/ 搜索、Enter 编辑；
 */
(function initView_linear_memory_archive(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const $ = (id) => document.getElementById(id);

    const TIER_GROUPS = [
      { key: 'L0', label: 'L0 核心常驻', tone: 'gold', desc: '最高权重永久常驻真源' },
      { key: 'HOT', label: 'HOT 今日热区', tone: 'rose', desc: '今日高频召回待转正片段' },
      { key: 'L1', label: 'L1 活跃长期', tone: 'blue', desc: '近期高频命中的长期记忆' },
      { key: 'L2', label: 'L2 深度沉淀', tone: 'mint', desc: '稳态归档的知识与经历' },
      { key: 'dormant', label: '已沉睡 / 取代', tone: 'muted', desc: '自然淡忘或已被新事实取代' },
    ];

    const archState = {
      tier: '',
      query: '',
      selectedId: '',
      collapsedGroups: new Set(),
      visibleOrder: [],
      bound: false,
    };

    function esc(raw) {
      return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function getCore() {
      return globalScope.__MV3_CORE__ || null;
    }

    function resolveNodeTierKey(m, core) {
      if (!m) return 'L1';
      if (m.isHotChunk || m.tier === 'HOT') return 'HOT';
      if (core?.isDormantNode?.(m) || m.dormant || m.status === 'dormant' || m.status === 'superseded') return 'dormant';
      if (m.tier === 'L0') return 'L0';
      if (m.tier === 'L2') return 'L2';
      return 'L1';
    }

    function formatScopeShort(scope) {
      const s = String(scope || '').trim();
      if (!s || s === 'all') return '全局';
      if (s === 'owner_private' || s.startsWith('private:')) return '主人私聊';
      return s.replace(/^(?:group:(?:qq|wechat):|group:)/i, '群 ');
    }

    function formatDateShort(m) {
      if (m.event_date) return String(m.event_date).slice(5);
      const ts = Number(m.updated_at || m.created_at || 0);
      if (!ts) return '—';
      const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
      if (diffMin < 1) return '刚刚';
      if (diffMin < 60) return `${diffMin}m`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return `${diffHr}h`;
      const diffDay = Math.floor(diffHr / 24);
      if (diffDay < 30) return `${diffDay}d`;
      try {
        const d = new Date(ts);
        return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      } catch {
        return '—';
      }
    }

    function computeLocalHops(core, startId, maxDepth = 3) {
      if (core && typeof core.computeHops === 'function') {
        return core.computeHops(startId, maxDepth);
      }
      const dist = new Map([[startId, 0]]);
      const via = new Map();
      const edges = Array.isArray(core?.state?.edges) ? core.state.edges : [];
      const queue = [startId];
      while (queue.length) {
        const cur = queue.shift();
        const d = dist.get(cur) || 0;
        if (d >= maxDepth) continue;
        for (const e of edges) {
          const a = e.from || e.source;
          const b = e.to || e.target;
          const next = a === cur ? b : (b === cur ? a : null);
          if (!next || dist.has(next)) continue;
          dist.set(next, d + 1);
          via.set(next, e.reason || e.kind || '关联');
          queue.push(next);
        }
      }
      return { dist, via };
    }

    function syncScopeDropdown(core) {
      const archSel = $('lnMemScopeSelect');
      const snap = core?.state?.snapshot;
      if (!archSel || !snap || !Array.isArray(snap.scopes)) return;
      const cur = core.state.scope || 'all';
      const nextHtml = `<option value="all">全部作用域 (${snap.scopes.length})</option>`
        + snap.scopes.map((sc) => `<option value="${esc(sc)}">${esc(formatScopeShort(sc))}</option>`).join('');
      if (archSel.innerHTML !== nextHtml) archSel.innerHTML = nextHtml;
      if (archSel.value !== cur) archSel.value = cur;
    }

    function getFilteredNodes(core) {
      const nodes = Array.isArray(core?.state?.nodes) ? core.state.nodes : [];
      const q = archState.query.trim().toLowerCase();
      return nodes.filter((m) => {
        const tk = resolveNodeTierKey(m, core);
        if (archState.tier && tk !== archState.tier) return false;
        if (!q) return true;
        const hay = `${m.title || ''} ${m.body || ''} ${(m.tags || []).join(' ')} ${m.scope || ''} ${m.kind || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    function updateTierCounts(core) {
      const nodes = Array.isArray(core?.state?.nodes) ? core.state.nodes : [];
      const counts = { '': nodes.length, L0: 0, HOT: 0, L1: 0, L2: 0, dormant: 0 };
      for (const m of nodes) {
        const tk = resolveNodeTierKey(m, core);
        if (counts[tk] !== undefined) counts[tk] += 1;
      }
      document.querySelectorAll('#lnMemTierBar [data-ln-mem-tier]').forEach((btn) => {
        const k = btn.dataset.lnMemTier || '';
        const cntEl = btn.querySelector('.ln-mem-tier-cnt');
        if (cntEl) cntEl.textContent = String(counts[k] ?? 0);
        btn.classList.toggle('is-active', k === archState.tier);
      });
    }

    function renderInspector(core) {
      const host = $('lnMemInspector');
      if (!host) return;
      const nodeMap = core?.state?.nodeMap;
      const m = archState.selectedId && nodeMap ? nodeMap.get(archState.selectedId) : null;

      if (!m) {
        host.innerHTML = `
          <div class="ln-mem-ins-empty">
            <div class="ln-mem-ins-empty-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5.5" rx="8" ry="2.8"/><path d="M4 5.5v6c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8v-6"/><path d="M4 11.5v6c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8v-6"/></svg>
            </div>
            <strong>选择左侧任意一条记忆</strong>
            <p>在此检视完整正文、权重标签、多跳关联脉络，或直接置顶与编辑。</p>
          </div>`;
        return;
      }

      const tk = resolveNodeTierKey(m, core);
      const groupMeta = TIER_GROUPS.find((g) => g.key === tk) || TIER_GROUPS[2];
      const isHot = Boolean(m.isHotChunk || tk === 'HOT');
      const dormant = tk === 'dormant';
      const imp = Number.isFinite(Number(m.importance)) ? Number(m.importance).toFixed(2) : '0.70';
      const reinforce = Number(m.reinforce_count || 0);
      const visMap = { private: '仅私密', global: '全局可见', scope_only: '仅本域' };
      const visText = visMap[m.visibility] || '本作用域';

      const hops = computeLocalHops(core, m.id, 3);
      const neighbors = [];
      if (hops?.dist && nodeMap) {
        for (const [nid, d] of hops.dist.entries()) {
          if (d === 0) continue;
          const nm = nodeMap.get(nid);
          if (nm) neighbors.push({ id: nid, hop: d, title: nm.title || nid, reason: hops.via?.get(nid) || '' });
        }
      }
      neighbors.sort((a, b) => a.hop - b.hop);

      const tagsHtml = Array.isArray(m.tags) && m.tags.length
        ? `<div class="ln-mem-ins-tags">${m.tags.map((t) => `<span class="ln-mem-tag">#${esc(t)}</span>`).join('')}</div>`
        : '';

      const hopsHtml = neighbors.length
        ? neighbors.slice(0, 10).map((nb) => `
          <button type="button" class="ln-mem-hop-btn" data-ln-mem-select="${esc(nb.id)}">
            <span class="ln-mem-hop-badge is-h${nb.hop}">${nb.hop}跳</span>
            <span class="ln-mem-hop-title">${esc(nb.title)}</span>
            <span class="ln-mem-hop-reason">${esc(nb.reason)}</span>
          </button>`).join('')
        : '<div class="ln-mem-ins-muted">暂无关联记忆节点</div>';

      host.innerHTML = `
        <div class="ln-mem-ins-head">
          <span class="ln-mem-tier-pill is-${groupMeta.tone}"><span class="ln-mem-dot is-${groupMeta.tone}"></span>${esc(groupMeta.label)}</span>
          <span class="ln-mem-ins-meta">${esc(formatScopeShort(m.scope))} · ${esc(m.event_date || formatDateShort(m))}</span>
        </div>

        <h3 class="ln-mem-ins-title">${esc(m.title || '未命名记忆')}</h3>

        <div class="ln-mem-ins-body">${esc(m.body || m.title || '（无正文细节）')}</div>

        <div class="ln-mem-ins-stats">
          <div class="ln-mem-stat-cell"><span>重要度</span><strong>${imp}</strong></div>
          <div class="ln-mem-stat-cell"><span>强化次数</span><strong>${reinforce} 次</strong></div>
          <div class="ln-mem-stat-cell"><span>可见范围</span><strong>${esc(visText)}</strong></div>
        </div>

        ${tagsHtml}

        <div class="ln-mem-ins-section">
          <div class="ln-mem-ins-section-head">
            <span>关联记忆脉络</span>
            <span class="ln-mem-mono-cnt">${neighbors.length} 条</span>
          </div>
          <div class="ln-mem-hops-list">${hopsHtml}</div>
        </div>

        <div class="ln-mem-ins-actions">
          ${!isHot ? '<button type="button" class="small primary" data-ln-ins-act="edit">编辑记忆</button>' : ''}
          ${!isHot && tk !== 'L0' && !dormant ? '<button type="button" class="small" data-ln-ins-act="pin">置顶 L0</button>' : ''}
          ${isHot ? '<button type="button" class="small primary" data-ln-ins-act="promote">转正 L1</button>' : ''}
          ${!isHot && dormant ? '<button type="button" class="small" data-ln-ins-act="restore">唤醒恢复</button>' : ''}
          ${!isHot ? '<button type="button" class="small is-subtle-danger" data-ln-ins-act="forget">遗忘</button>' : ''}
        </div>
      `;
    }

    function renderArchiveList(core) {
      const host = $('lnMemGroupList');
      if (!host) return;
      const filtered = getFilteredNodes(core);
      updateTierCounts(core);

      const clearBtn = $('lnMemSearchClear');
      if (clearBtn) clearBtn.hidden = !archState.query.trim();

      if (!filtered.length) {
        archState.visibleOrder = [];
        archState.selectedId = '';
        host.innerHTML = `
          <div class="ln-mem-empty">
            <p>${archState.query.trim() || archState.tier ? '没有匹配当前筛选条件的记忆条目' : '记忆档案库暂时为空，点击右上「写入记忆」开始记录'}</p>
          </div>`;
        renderInspector(core);
        return;
      }

      const buckets = new Map(TIER_GROUPS.map((g) => [g.key, []]));
      for (const m of filtered) {
        const tk = resolveNodeTierKey(m, core);
        (buckets.get(tk) || buckets.get('L1')).push(m);
      }

      const nextOrder = [];
      const htmlParts = [];
      for (const grp of TIER_GROUPS) {
        const list = buckets.get(grp.key) || [];
        if (!list.length) continue;
        const collapsed = archState.collapsedGroups.has(grp.key);
        if (!collapsed) list.forEach((m) => nextOrder.push(m.id));
        const rowsHtml = collapsed ? '' : list.map((m) => {
          const isSel = m.id === archState.selectedId;
          const excerpt = m.body && m.body !== m.title ? String(m.body).replace(/\s+/g, ' ').trim() : '';
          const firstTag = Array.isArray(m.tags) && m.tags[0] ? `#${m.tags[0]}` : '';
          return `
            <button type="button" class="ln-mem-row${isSel ? ' is-selected' : ''}" data-ln-mem-select="${esc(m.id)}" aria-selected="${isSel ? 'true' : 'false'}">
              <span class="ln-mem-dot is-${grp.tone}" aria-hidden="true"></span>
              <span class="ln-mem-row-main">
                <span class="ln-mem-row-title">${esc(m.title || '未命名记忆')}</span>
                ${excerpt ? `<span class="ln-mem-row-excerpt">${esc(excerpt)}</span>` : ''}
              </span>
              <span class="ln-mem-row-meta">
                ${firstTag ? `<span class="ln-mem-row-tag">${esc(firstTag)}</span>` : ''}
                <span class="ln-mem-row-scope">${esc(formatScopeShort(m.scope))}</span>
                <span class="ln-mem-row-time">${esc(formatDateShort(m))}</span>
              </span>
            </button>`;
        }).join('');

        htmlParts.push(`
          <div class="ln-mem-group${collapsed ? ' is-collapsed' : ''}" data-ln-group="${grp.key}">
            <button type="button" class="ln-mem-group-head" data-ln-group-toggle="${grp.key}" aria-expanded="${!collapsed}">
              <svg class="ln-mem-group-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="ln-mem-dot is-${grp.tone}" aria-hidden="true"></span>
              <span class="ln-mem-group-label">${esc(grp.label)}</span>
              <span class="ln-mem-group-cnt">${list.length}</span>
            </button>
            ${collapsed ? '' : `<div class="ln-mem-group-rows">${rowsHtml}</div>`}
          </div>`);
      }

      archState.visibleOrder = nextOrder;
      if (!archState.selectedId || !nextOrder.includes(archState.selectedId)) {
        archState.selectedId = nextOrder[0] || filtered[0]?.id || '';
      }

      host.innerHTML = htmlParts.join('');
      // Re-sync selected class if auto-selected first item
      if (archState.selectedId) {
        host.querySelectorAll('.ln-mem-row').forEach((row) => {
          const on = row.dataset.lnMemSelect === archState.selectedId;
          row.classList.toggle('is-selected', on);
          row.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      }
      renderInspector(core);
    }

    function selectMemory(id, { scroll = false } = {}) {
      const core = getCore();
      if (!core || !id || !core.state?.nodeMap?.has(id)) return;
      archState.selectedId = id;
      const host = $('lnMemGroupList');
      if (host) {
        let activeRow = null;
        host.querySelectorAll('.ln-mem-row').forEach((row) => {
          const on = row.dataset.lnMemSelect === id;
          row.classList.toggle('is-selected', on);
          row.setAttribute('aria-selected', on ? 'true' : 'false');
          if (on) activeRow = row;
        });
        if (scroll && activeRow) activeRow.scrollIntoView({ block: 'nearest' });
      }
      renderInspector(core);
    }

    function render(core) {
      const c = core || getCore();
      if (!c) return;
      syncScopeDropdown(c);
      renderArchiveList(c);
    }

    async function handleInspectorAction(act) {
      const core = getCore();
      if (!core || !archState.selectedId) return;
      const m = core.state?.nodeMap?.get(archState.selectedId);
      if (!m) return;
      const panels = globalScope.__MV3_PANELS__;

      if (act === 'edit' && !m.isHotChunk) {
        panels?.openCardModal?.(core, m);
      } else if (act === 'pin' && !m.isHotChunk) {
        await core.req(`/api/memory-v3/cards/${encodeURIComponent(m.id)}`, { method: 'PUT', body: { tier: 'L0', importance: 0.95 } });
        core.toast?.('已置顶为 L0 核心记忆');
        void core.refreshAll?.();
      } else if (act === 'restore' && !m.isHotChunk) {
        const r = await core.req(`/api/memory-v3/cards/${encodeURIComponent(m.id)}/restore`, { method: 'POST', body: {} });
        core.toast?.(r?.ok ? '已唤醒恢复为活跃记忆' : `恢复失败：${r?.error || ''}`);
        void core.refreshAll?.();
      } else if (act === 'promote' && m.rawHotChunk) {
        panels?.openPromoteHotModal?.(core, m.rawHotChunk, { onDone: () => void core.refreshAll?.() });
      } else if (act === 'forget' && !m.isHotChunk) {
        panels?.openDeleteCardModal?.(core, m, { onDone: () => { archState.selectedId = ''; void core.refreshAll?.(); } });
      }
    }

    function bindEvents() {
      if (archState.bound) return;
      const panel = $('mv3PanelStarmap');
      if (!panel) return;
      archState.bound = true;

      $('lnMemTierBar')?.addEventListener('click', (ev) => {
        const btn = ev.target.closest?.('[data-ln-mem-tier]');
        if (!btn) return;
        archState.tier = btn.dataset.lnMemTier || '';
        renderArchiveList(getCore());
      });

      $('lnMemScopeSelect')?.addEventListener('change', (ev) => {
        const core = getCore();
        if (!core) return;
        const val = ev.target.value || 'all';
        core.state.scope = val;
        const legacySel = $('mv3ScopeSelect');
        if (legacySel && legacySel.value !== val) legacySel.value = val;
        void core.refreshAll?.();
      });

      $('lnMemSearch')?.addEventListener('input', (ev) => {
        archState.query = ev.target.value || '';
        renderArchiveList(getCore());
      });

      $('lnMemSearchClear')?.addEventListener('click', () => {
        archState.query = '';
        const inp = $('lnMemSearch');
        if (inp) { inp.value = ''; inp.focus(); }
        renderArchiveList(getCore());
      });

      $('lnMemQuickAddBtn')?.addEventListener('click', () => {
        const core = getCore();
        if (core) globalScope.__MV3_PANELS__?.openCardModal?.(core, null);
      });

      $('lnMemGroupList')?.addEventListener('click', (ev) => {
        const tog = ev.target.closest?.('[data-ln-group-toggle]');
        if (tog) {
          const gKey = tog.dataset.lnGroupToggle;
          if (archState.collapsedGroups.has(gKey)) archState.collapsedGroups.delete(gKey);
          else archState.collapsedGroups.add(gKey);
          renderArchiveList(getCore());
          return;
        }
        const row = ev.target.closest?.('[data-ln-mem-select]');
        if (row) selectMemory(row.dataset.lnMemSelect, { scroll: false });
      });

      $('lnMemInspector')?.addEventListener('click', (ev) => {
        const hop = ev.target.closest?.('[data-ln-mem-select]');
        if (hop) {
          selectMemory(hop.dataset.lnMemSelect, { scroll: true });
          return;
        }
        const actBtn = ev.target.closest?.('[data-ln-ins-act]');
        if (actBtn) void handleInspectorAction(actBtn.dataset.lnInsAct);
      });

      document.addEventListener('keydown', (ev) => {
        const sec = $('section-memory-v3-center');
        const starmapPanel = $('mv3PanelStarmap');
        if (!sec || sec.hidden || !starmapPanel || starmapPanel.hidden) return;
        const portal = $('mv3ModalPortal');
        if (portal && !portal.hidden) return;
        const tag = String(ev.target?.tagName || '').toLowerCase();
        const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';
        if (ev.key === '/' && !inInput) {
          ev.preventDefault();
          $('lnMemSearch')?.focus();
        } else if (!inInput && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
          const order = archState.visibleOrder;
          if (!order.length) return;
          ev.preventDefault();
          const curIdx = Math.max(0, order.indexOf(archState.selectedId));
          const nextIdx = ev.key === 'ArrowDown'
            ? Math.min(order.length - 1, curIdx + 1)
            : Math.max(0, curIdx - 1);
          selectMemory(order[nextIdx], { scroll: true });
        } else if (!inInput && ev.key === 'Enter' && archState.selectedId) {
          ev.preventDefault();
          void handleInspectorAction('edit');
        }
      }, true);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
    } else {
      bindEvents();
    }

    const apiObj = {
      render,
      selectMemory,
    };
    globalScope.__LN_MEM_ARCHIVE__ = apiObj;

    if (AYL) {
      AYL.exportGlobal({ __LN_MEM_ARCHIVE__: apiObj }, 'features/linear-memory-archive');
    }
    return apiObj;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/linear-memory-archive', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
