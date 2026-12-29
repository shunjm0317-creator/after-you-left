(function initView_memory_v3_modals(globalScope) {
  const __run = function (AYL) {
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const clipText = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

  function estTokensLocal(text) {
    const s = String(text || '').trim();
    if (!s) return 0;
    const cjk = (s.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
    const rest = Math.max(0, s.length - cjk);
    return Math.ceil(cjk * 1.15 + rest * 0.34);
  }

  function formatDateTime(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '--';
    const d = new Date(n);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatShortTime(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '--:--';
    const d = new Date(n);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function todayYmd() {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function scopeLabel(scope) {
    if (!scope || scope === 'all') return '全部星域';
    if (scope === 'owner_private') return '主人私聊';
    if (scope === 'global_self') return '全局自述';
    return String(scope).replace(/^group:(?:qq|wechat):/i, '群 ');
  }

  const KIND_LABELS = {
    fact: '事实偏好',
    core: '核心设定',
    milestone: '里程碑',
    decision: '重要决定',
    narrative: '事件叙事',
    diary: '手账摘录',
    experience: '周结经历',
  };

  const VIS_LABELS = {
    private: { text: '仅私密', cls: 'is-rose' },
    scope_only: { text: '仅本域', cls: 'is-sky' },
    global: { text: '全局可见', cls: 'is-gold' },
  };

  const PROMISOR_LABELS = {
    owner: { text: '主人承诺', cls: 'is-gold' },
    bot: { text: '猫猫承诺', cls: 'is-rose' },
    mutual: { text: '共同约定', cls: 'is-sky' },
    other: { text: '他人约定', cls: '' },
  };

  const PROMISE_STATUS_LABELS = {
    open: { text: '待履约', cls: 'is-amber' },
    reminded: { text: '已提醒', cls: 'is-gold' },
    fulfilled: { text: '已完成', cls: 'is-mint' },
    completed: { text: '已完成', cls: 'is-mint' },
    cancelled: { text: '已取消', cls: '' },
    expired: { text: '已过期', cls: 'is-red' },
  };

  const TRACE_STATUS_META = {
    SELECTED: { text: '已入选', cls: 'is-mint' },
    BLOCKED_COOLDOWN_20M: { text: '20m 冷却拦截', cls: 'is-amber' },
    DROPPED_BELOW_THRESHOLD: { text: '证据分不足', cls: '' },
    DROPPED_BUDGET_ATOMIC: { text: '超预算整卡保留', cls: 'is-violet' },
    DROPPED_LIMIT_CAP: { text: '超动态条数上限', cls: 'is-sky' },
    TOMBSTONED: { text: '墓碑拦截', cls: 'is-red' },
  };

  const OP_KIND_LABELS = {
    demote_l2: '沉降 L2',
    retire_fade: '淡出退役',
    privacy_fix: '敏感收口',
    archive_timeline: '归档时间线',
  };

  const TOMB_REASON_LABELS = {
    user_deleted: '手动遗忘',
    user_forbidden: '禁提封印',
    privacy_purge: '隐私清除',
  };

  const MOOD_PRESETS = ['安静', '开心', '粘人', '犯困', '想你', '微醺', '委屈', '元气'];

  function highlightKeyword(text, kw) {
    const safe = esc(text || '');
    const q = String(kw || '').trim();
    if (!q) return safe;
    const safeQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safe.replace(new RegExp(`(${safeQ})`, 'gi'), '<mark class="mv3-tl-mark">$1</mark>');
    } catch {
      return safe;
    }
  }

  function tierBadgeClass(tier, lifecycle) {
    if (lifecycle === 'dormant' || lifecycle === 'superseded' || lifecycle === 'retired') return '';
    if (tier === 'L0') return 'is-gold';
    if (tier === 'HOT') return 'is-rose';
    if (tier === 'L2') return 'is-mint';
    return 'is-sky';
  }

  function getL0Limit(target) {
    if (target === 'public') return 180;
    if (target === 'private') return 240;
    return 350;
  }

  function parseTombstoneTokens(t) {
    if (t.text_preview) return [String(t.text_preview)];
    try {
      const arr = JSON.parse(t.tokens_json || '[]');
      if (Array.isArray(arr) && arr.length) return arr.map((x) => String(x)).filter(Boolean);
    } catch {}
    return [];
  }

  // ── MCP App & 浏览器双兼容头像缓存 ────────────────────────────────────────
  const mv3AvatarCache = new Map();
  const mv3AvatarInFlight = new Map();
  const AVATAR_GRADIENTS = [
    'linear-gradient(135deg,#60a5fa,#6366f1)',
    'linear-gradient(135deg,#f472b6,#fb7185)',
    'linear-gradient(135deg,#34d399,#0ea5e9)',
    'linear-gradient(135deg,#fbbf24,#f97316)',
    'linear-gradient(135deg,#a78bfa,#ec4899)',
  ];

  function hash32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
  }

  function fetchMv3AvatarDataUri(core, uid) {
    const clean = String(uid || '').trim();
    if (!clean) return Promise.resolve('ERR');
    if (mv3AvatarCache.has(clean)) return Promise.resolve(mv3AvatarCache.get(clean));
    if (mv3AvatarInFlight.has(clean)) return mv3AvatarInFlight.get(clean);
    const p = core.req(`/api/memory-v2/avatar?uid=${encodeURIComponent(clean)}&format=json`)
      .then((r) => {
        const val = (r?.ok && r.dataUri) ? r.dataUri : 'ERR';
        mv3AvatarCache.set(clean, val);
        return val;
      })
      .catch(() => {
        mv3AvatarCache.set(clean, 'ERR');
        return 'ERR';
      })
      .finally(() => mv3AvatarInFlight.delete(clean));
    mv3AvatarInFlight.set(clean, p);
    return p;
  }

  function applyMv3AvatarImg(img, val) {
    if (!img || !img.isConnected) return;
    if (!val || val === 'ERR') {
      img.style.display = 'none';
      if (img.nextElementSibling) img.nextElementSibling.style.display = '';
    } else {
      img.src = val;
      img.style.display = 'block';
      if (img.nextElementSibling) img.nextElementSibling.style.display = 'none';
    }
  }

  function hydrateMv3Avatars(core, root) {
    if (!root) return;
    const isMcp = Boolean(window.__CAT_SIDECAR__?.mcpApp);
    root.querySelectorAll('img[data-mv3-avatar-uid]').forEach((img) => {
      const uid = String(img.dataset.mv3AvatarUid || '').trim();
      if (!uid) return;
      if (isMcp) {
        const cached = mv3AvatarCache.get(uid);
        if (cached) applyMv3AvatarImg(img, cached);
        else void fetchMv3AvatarDataUri(core, uid).then((v) => applyMv3AvatarImg(img, v));
        return;
      }
      img.addEventListener('error', () => {
        if (!img.dataset.mcpTried) {
          img.dataset.mcpTried = '1';
          void fetchMv3AvatarDataUri(core, uid).then((v) => applyMv3AvatarImg(img, v));
          return;
        }
        applyMv3AvatarImg(img, 'ERR');
      }, { once: true });
    });
  }

  function renderPersonAvatarHtml(uid, displayName) {
    const rawUid = String(uid || '').trim();
    const initial = String(displayName || rawUid || '?').trim().slice(0, 1).toUpperCase() || '?';
    const grad = AVATAR_GRADIENTS[hash32(rawUid || initial) % AVATAR_GRADIENTS.length];
    if (/^\d{5,12}$/.test(rawUid)) {
      const cached = mv3AvatarCache.get(rawUid);
      if (cached && cached !== 'ERR') {
        return `<div class="mv3-person-avatar" style="background:${grad}"><img src="${cached}" alt="" data-mv3-avatar-uid="${esc(rawUid)}"><span style="display:none">${esc(initial)}</span></div>`;
      }
      if (window.__CAT_SIDECAR__?.mcpApp) {
        return `<div class="mv3-person-avatar" style="background:${grad}"><img src="" alt="" data-mv3-avatar-uid="${esc(rawUid)}" style="display:none"><span>${esc(initial)}</span></div>`;
      }
      return `<div class="mv3-person-avatar" style="background:${grad}"><img src="/api/memory-v2/avatar?uid=${encodeURIComponent(rawUid)}" alt="" data-mv3-avatar-uid="${esc(rawUid)}"><span style="display:none">${esc(initial)}</span></div>`;
    }
    return `<div class="mv3-person-avatar" style="background:${grad}"><span>${esc(initial)}</span></div>`;
  }

  function resolveAffectionMeta(p) {
    const score = Math.round(Number(p.affection_score ?? p.affinity ?? 0));
    const pct = Math.max(0, Math.min(100, score));
    const stageLabel = p.affinityStage?.label
      || (score >= 90 ? '挚友默契' : score >= 75 ? '核心挚友' : score >= 55 ? '亲密好友' : score >= 35 ? '熟悉好友' : score >= 15 ? '初识熟人' : '陌生');
    const barColor = score >= 80
      ? 'linear-gradient(90deg,#EC4899,#F43F5E)'
      : score >= 50
        ? 'linear-gradient(90deg,#3B82F6,#6366F1)'
        : 'linear-gradient(90deg,#10B981,#06B6D4)';
    return { score, pct, stageLabel, barColor };
  }

  // ── 面板内部扩展 UI 状态 ──────────────────────────────────────────────────
  const ui = {
    timelineDesc: true,
    expandedHotIds: new Set(),
    l0Target: 'private',
    l0Dirty: false,
    approvalTab: 'l0cand',
    cardTierFilter: 'all',
    cardSort: 'recent',
    selectMode: false,
    selectedCardIds: new Set(),
    promiseStatusFilter: 'open',
    selfFactQuery: '',
    traceQuery: '',
    lastRecallTest: null,
  };

  function getScopeOptionsHtml(core, currentVal) {
    const scopes = Array.isArray(core.state.snapshot?.scopes) && core.state.snapshot.scopes.length
      ? core.state.snapshot.scopes
      : ['owner_private'];
    return scopes.map((sc) => `<option value="${esc(sc)}"${sc === currentVal ? ' selected' : ''}>${esc(scopeLabel(sc))}</option>`).join('');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 模态弹窗工坊（基于 core.openModal / core.confirmModal）
  // ══════════════════════════════════════════════════════════════════════════
  function openCardModal(core, existingCard = null, prefill = {}) {
    const isEdit = Boolean(existingCard && existingCard.id);
    const defaultScope = existingCard?.scope || prefill.scope || (core.state.scope === 'all' ? 'owner_private' : core.state.scope);
    const curTier = existingCard?.tier || prefill.tier || 'L1';
    const curKind = existingCard?.kind || prefill.kind || 'fact';
    const curImp = Number(existingCard?.importance ?? prefill.importance ?? 0.78);
    const curVis = existingCard?.visibility || (defaultScope === 'owner_private' ? 'private' : 'scope_only');
    const curTags = Array.isArray(existingCard?.tags) ? existingCard.tags.join(', ') : (prefill.tags || '');

    const bodyHtml = `
      <div class="mv3-field">
        <label class="mv3-label" for="mv3mCardTitle"><span>标题</span><span style="color:var(--mv3-text-3)">简短提炼，方便档案检索</span></label>
        <input id="mv3mCardTitle" class="mv3-input" type="text" value="${esc(existingCard?.title || prefill.title || '')}" placeholder="例如：主人最喜欢的咖啡口味" />
      </div>
      <div class="mv3-field">
        <label class="mv3-label" for="mv3mCardBody"><span>记忆正文（纯文本 Markdown）</span></label>
        <textarea id="mv3mCardBody" class="mv3-textarea" rows="5" placeholder="输入清晰、具体的事实或事件脉络…">${esc(existingCard?.body || prefill.body || '')}</textarea>
      </div>
      <div class="mv3-field-grid-3">
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mCardTier"><span>记忆层级</span></label>
          <select id="mv3mCardTier" class="mv3-select">
            <option value="L0"${curTier === 'L0' ? ' selected' : ''}>L0 核心</option>
            <option value="L1"${curTier === 'L1' ? ' selected' : ''}>L1 活跃</option>
            <option value="L2"${curTier === 'L2' ? ' selected' : ''}>L2 沉淀</option>
          </select>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mCardKind"><span>内容类型</span></label>
          <select id="mv3mCardKind" class="mv3-select">
            ${Object.entries(KIND_LABELS).map(([k, v]) => `<option value="${k}"${curKind === k ? ' selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mCardVis"><span>隐私可见性</span></label>
          <select id="mv3mCardVis" class="mv3-select">
            <option value="private"${curVis === 'private' ? ' selected' : ''}>仅私密</option>
            <option value="scope_only"${curVis === 'scope_only' ? ' selected' : ''}>仅本作用域</option>
            <option value="global"${curVis === 'global' ? ' selected' : ''}${defaultScope.startsWith('group:') ? ' disabled' : ''}>全局可见</option>
          </select>
        </div>
      </div>
      <div class="mv3-field-grid-2">
        ${!isEdit ? `<div class="mv3-field">
          <label class="mv3-label" for="mv3mCardScope"><span>所属星域</span></label>
          <select id="mv3mCardScope" class="mv3-select">${getScopeOptionsHtml(core, defaultScope)}</select>
        </div>` : `<div class="mv3-field">
          <label class="mv3-label"><span>所属星域</span></label>
          <div class="mv3-input" style="display:flex;align-items:center;opacity:0.75">${esc(scopeLabel(defaultScope))}</div>
        </div>`}
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mCardImp"><span>重要度权重</span><strong id="mv3mCardImpVal" style="color:var(--mv3-gold)">${curImp.toFixed(2)}</strong></label>
          <input id="mv3mCardImp" class="mv3-range" type="range" min="0.15" max="1.00" step="0.01" value="${curImp.toFixed(2)}" />
        </div>
      </div>
      <div class="mv3-field">
        <label class="mv3-label" for="mv3mCardTags"><span>标签（用逗号或空格分隔）</span></label>
        <input id="mv3mCardTags" class="mv3-input" type="text" value="${esc(curTags)}" placeholder="例如：偏好, 饮食, 习惯" />
      </div>
    `;

    core.openModal({
      title: isEdit ? '编辑长期记忆卡片' : '写入新记忆卡片',
      bodyHtml,
      confirmText: isEdit ? '保存更改' : '写入真源',
      onMount: (sheet) => {
        const rng = sheet.querySelector('#mv3mCardImp');
        const val = sheet.querySelector('#mv3mCardImpVal');
        rng?.addEventListener('input', () => { if (val) val.textContent = Number(rng.value).toFixed(2); });
        const scSel = sheet.querySelector('#mv3mCardScope');
        const visSel = sheet.querySelector('#mv3mCardVis');
        scSel?.addEventListener('change', () => {
          const isGrp = String(scSel.value || '').startsWith('group:');
          const gOpt = visSel?.querySelector('option[value="global"]');
          if (gOpt) gOpt.disabled = isGrp;
          if (isGrp && visSel?.value === 'global') visSel.value = 'scope_only';
        });
      },
      onConfirm: async (sheet) => {
        const body = sheet.querySelector('#mv3mCardBody')?.value.trim() || '';
        const title = sheet.querySelector('#mv3mCardTitle')?.value.trim() || body.slice(0, 48);
        if (!body) {
          core.toast('记忆正文不能为空');
          return false;
        }
        const tags = (sheet.querySelector('#mv3mCardTags')?.value || '')
          .split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
        const payload = {
          title,
          body,
          tier: sheet.querySelector('#mv3mCardTier')?.value || 'L1',
          kind: sheet.querySelector('#mv3mCardKind')?.value || 'fact',
          visibility: sheet.querySelector('#mv3mCardVis')?.value || 'private',
          importance: Number(sheet.querySelector('#mv3mCardImp')?.value || 0.78),
          tags,
        };
        if (isEdit) {
          if (existingCard.frontmatter_hash) payload.expectedFrontmatterHash = existingCard.frontmatter_hash;
          const r = await core.req(`/api/memory-v3/cards/${encodeURIComponent(existingCard.id)}`, { method: 'PUT', body: payload });
          if (!r?.ok) { core.toast(`保存失败：${r?.error || '未知错误'}`); return false; }
          core.toast('已更新纯文本真源并刷新关联星脉');
        } else {
          payload.scope = sheet.querySelector('#mv3mCardScope')?.value || defaultScope;
          const r = await core.req('/api/memory-v3/cards', { method: 'POST', body: payload });
          if (!r?.ok) { core.toast(`写入失败：${r?.error || '未知错误'}`); return false; }
          core.toast('已写入新记忆卡并构建关联边');
        }
        await core.refreshAll();
        return true;
      },
    });
  }

  function openDeleteCardModal(core, card, { onDone = null } = {}) {
    if (!card) return;
    core.openModal({
      title: '遗忘或归档记忆卡片',
      size: 'sm',
      bodyHtml: `
        <div class="mv3-info-box">
          <div style="font-weight:620;margin-bottom:4px;color:var(--mv3-text-1)">${esc(card.title)}</div>
          <div style="color:var(--mv3-text-2)">${esc(clipText(card.body || '', 120))}</div>
        </div>
        <div class="mv3-field">
          <label class="mv3-label"><span>处理方式</span></label>
          <select id="mv3mDelMode" class="mv3-select">
            <option value="hard_tomb" selected>彻底遗忘 + 写入防复学墓碑（永不复活）</option>
            <option value="hard_clean">彻底删除（移入 .trash 保留 7 天，不加墓碑）</option>
            <option value="soft_archive">仅软归档（保留纯文本文件，从召回隐藏）</option>
          </select>
        </div>
      `,
      confirmText: '确认执行',
      confirmClass: 'is-danger',
      onConfirm: async (sheet) => {
        const mode = sheet.querySelector('#mv3mDelMode')?.value || 'hard_tomb';
        const qs = mode === 'soft_archive'
          ? 'hard=0&tombstone=0'
          : (mode === 'hard_clean' ? 'hard=1&tombstone=0' : 'hard=1&tombstone=1');
        const r = await core.req(`/api/memory-v3/cards/${encodeURIComponent(card.id)}?${qs}`, { method: 'DELETE' });
        if (!r?.ok) { core.toast(`操作失败：${r?.error || ''}`); return false; }
        core.toast(mode === 'soft_archive' ? '已软归档该记忆卡片' : (mode === 'hard_clean' ? '已删除并移入 .trash' : '已遗忘并写入防复学墓碑'));
        ui.selectedCardIds.delete(card.id);
        if (typeof onDone === 'function') onDone();
        await core.refreshAll();
        return true;
      },
    });
  }

  function openPromoteHotModal(core, chunk, { onDone = null } = {}) {
    if (!chunk) return;
    core.openModal({
      title: '编辑并转正今日热区为 L1',
      bodyHtml: `
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mHotTitle"><span>卡片标题</span></label>
          <input id="mv3mHotTitle" class="mv3-input" type="text" value="${esc(chunk.title_preview || '')}" />
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mHotBody"><span>提炼摘要（留空则自动按句边界提炼）</span></label>
          <textarea id="mv3mHotBody" class="mv3-textarea" rows="5">${esc(chunk.raw_excerpt || '')}</textarea>
        </div>
        <div class="mv3-field-grid-2">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mHotTags"><span>标签（逗号分隔）</span></label>
            <input id="mv3mHotTags" class="mv3-input" type="text" value="今日转正" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mHotImp"><span>重要度</span><strong id="mv3mHotImpVal" style="color:var(--mv3-gold)">0.86</strong></label>
            <input id="mv3mHotImp" class="mv3-range" type="range" min="0.84" max="1.00" step="0.01" value="0.86" />
          </div>
        </div>
      `,
      confirmText: '转正为 L1 卡片',
      onMount: (sheet) => {
        const rng = sheet.querySelector('#mv3mHotImp');
        const val = sheet.querySelector('#mv3mHotImpVal');
        rng?.addEventListener('input', () => { if (val) val.textContent = Number(rng.value).toFixed(2); });
      },
      onConfirm: async (sheet) => {
        const title = sheet.querySelector('#mv3mHotTitle')?.value.trim() || chunk.title_preview;
        const body = sheet.querySelector('#mv3mHotBody')?.value.trim() || '';
        const tags = (sheet.querySelector('#mv3mHotTags')?.value || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
        const importance = Number(sheet.querySelector('#mv3mHotImp')?.value || 0.86);
        const r = await core.req(`/api/memory-v3/hot/${encodeURIComponent(chunk.chunk_id)}/promote`, {
          method: 'POST',
          body: { title, body, tags, importance },
        });
        if (!r?.ok) { core.toast(`转正失败：${r?.error || ''}`); return false; }
        core.toast('已转正为 L1 长期记忆卡片');
        if (typeof onDone === 'function') onDone();
        await core.refreshAll();
        return true;
      },
    });
  }

  function openDiaryModal(core, existing = null) {
    const isEdit = Boolean(existing && existing.date_str);
    const curDate = existing?.date_str || todayYmd();
    const curMood = existing?.mood || '安静';
    const curContent = existing?.content || '';
    const curDecision = existing?.decision_text || '';

    core.openModal({
      title: isEdit ? `编辑手账 · ${curDate}` : '撰写猫猫手账',
      bodyHtml: `
        <div class="mv3-field-grid-2">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDiaryDate"><span>日期</span></label>
            <input id="mv3mDiaryDate" class="mv3-input" type="date" value="${esc(curDate)}" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDiaryMood"><span>当日心情</span></label>
            <input id="mv3mDiaryMood" class="mv3-input" type="text" value="${esc(curMood)}" placeholder="例如：安静 / 开心 / 犯困" />
          </div>
        </div>
        <div class="mv3-mood-chips" id="mv3mMoodChips">
          ${MOOD_PRESETS.map((m) => `<button type="button" class="mv3-mood-chip${m === curMood ? ' is-active' : ''}" data-mood="${esc(m)}">${esc(m)}</button>`).join('')}
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mDiaryContent"><span>手账正文</span><span style="color:var(--mv3-text-3)">纯文本归档至 diary/</span></label>
          <textarea id="mv3mDiaryContent" class="mv3-textarea" rows="5" placeholder="写下今天的真实感受或难忘片段…">${esc(curContent)}</textarea>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mDiaryDecision"><span>今日小决定 / 备忘（可选）</span></label>
          <input id="mv3mDiaryDecision" class="mv3-input" type="text" value="${esc(curDecision)}" placeholder="例如：明天早点陪他把方案过完" />
        </div>
      `,
      confirmText: '保存手账',
      onMount: (sheet) => {
        const moodInput = sheet.querySelector('#mv3mDiaryMood');
        sheet.querySelector('#mv3mMoodChips')?.addEventListener('click', (ev) => {
          const btn = ev.target.closest?.('[data-mood]');
          if (!btn || !moodInput) return;
          moodInput.value = btn.dataset.mood || '';
          sheet.querySelectorAll('#mv3mMoodChips .mv3-mood-chip').forEach((b) => b.classList.toggle('is-active', b === btn));
        });
      },
      onConfirm: async (sheet) => {
        const content = sheet.querySelector('#mv3mDiaryContent')?.value.trim() || '';
        if (!content) { core.toast('手账正文不能为空'); return false; }
        const r = await core.req('/api/memory-v3/diaries', {
          method: 'POST',
          body: {
            date_str: sheet.querySelector('#mv3mDiaryDate')?.value || todayYmd(),
            scope: 'owner_private',
            mood: sheet.querySelector('#mv3mDiaryMood')?.value.trim() || '安静',
            content,
            decision_text: sheet.querySelector('#mv3mDiaryDecision')?.value.trim() || '',
            source: 'manual',
          },
        });
        if (!r?.ok) { core.toast(`保存失败：${r?.error || ''}`); return false; }
        core.toast('手账已落盘保存');
        await core.refreshAll();
        return true;
      },
    });
  }

  function openL0CandidateModal(core, cand) {
    if (!cand) return;
    const isGroup = String(cand.source_scope || '').startsWith('group:');
    const defaultTarget = isGroup ? 'public' : (cand.target === 'private' ? 'private' : 'public');
    core.openModal({
      title: '审批 L0 候选事实',
      bodyHtml: `
        <div class="mv3-info-box">
          来源：<b>${esc(scopeLabel(cand.source_scope))}</b> · 命中 <b>${cand.hit_count || 1}</b> 次 · 键名 <code>${esc(cand.fact_key)}</code>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mL0CandTarget"><span>写入目标真源</span></label>
          <select id="mv3mL0CandTarget" class="mv3-select">
            <option value="public"${defaultTarget === 'public' ? ' selected' : ''}>公开核心（L0/public.md · 防敏护栏）</option>
            <option value="private"${defaultTarget === 'private' ? ' selected' : ''}${isGroup ? ' disabled' : ''}>私密核心（L0/private.md · 仅主人私聊）</option>
          </select>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mL0CandText"><span>润色后写入的文本</span></label>
          <textarea id="mv3mL0CandText" class="mv3-textarea" rows="3">${esc(cand.proposed_text || '')}</textarea>
        </div>
      `,
      confirmText: '批准写入 L0',
      onConfirm: async (sheet) => {
        const editedValue = sheet.querySelector('#mv3mL0CandText')?.value.trim() || '';
        const target = sheet.querySelector('#mv3mL0CandTarget')?.value || defaultTarget;
        const r = await core.req('/api/memory-v3/l0/candidates/decide', {
          method: 'POST',
          body: { factKey: cand.fact_key, action: 'approve', target, editedValue },
        });
        if (!r?.ok) { core.toast(`审批失败：${r?.error || ''}`); return false; }
        core.toast(`已批准写入 L0（${target === 'private' ? '私密核心' : '公开核心'}）`);
        await core.refreshAll();
        return true;
      },
    });
  }

  function openProfileModal(core, existing = null) {
    const isEdit = Boolean(existing && existing.uin);
    const defaultScope = existing?.scope || 'owner_private';
    const aff = Math.round(Number(existing?.affection_score ?? existing?.affinity ?? 0));
    const trust = Math.round(Number(existing?.trust_score ?? existing?.trust ?? 0));
    const intimacy = Math.round(Number(existing?.intimacy_score ?? existing?.intimacy ?? 0));
    const aliasesStr = Array.isArray(existing?.aliases) ? existing.aliases.join(', ') : '';
    const tagsStr = Array.isArray(existing?.tags) ? existing.tags.join(', ') : '';

    core.openModal({
      title: isEdit ? `人物档案 · ${existing.display_name || existing.uin}` : '新建人物档案（L3）',
      size: 'lg',
      bodyHtml: `
        <div class="mv3-field-grid-3">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfScope"><span>所属渠道/群域</span></label>
            ${isEdit
              ? `<div class="mv3-input" style="display:flex;align-items:center;opacity:0.75">${esc(existing.groupName || scopeLabel(defaultScope))}</div>`
              : `<select id="mv3mProfScope" class="mv3-select">${getScopeOptionsHtml(core, defaultScope)}</select>`}
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfUin"><span>QQ / 账号 ID</span></label>
            <input id="mv3mProfUin" class="mv3-input" type="text" value="${esc(existing?.uin || '')}" ${isEdit ? 'readonly style="opacity:0.7"' : ''} placeholder="输入数字 QQ 或唯一 ID" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfName"><span>显示昵称</span></label>
            <input id="mv3mProfName" class="mv3-input" type="text" value="${esc(existing?.display_name || '')}" placeholder="昵称或备注名" />
          </div>
        </div>
        <div class="mv3-field-grid-2">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfRel"><span>关系称谓</span></label>
            <input id="mv3mProfRel" class="mv3-input" type="text" value="${esc(existing?.relation || '')}" placeholder="例如：主人 / 死党 / 群友" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfAliases"><span>常用别名（逗号分隔）</span></label>
            <input id="mv3mProfAliases" class="mv3-input" type="text" value="${esc(aliasesStr)}" placeholder="例如：阿晨, 小陈" />
          </div>
        </div>
        <div class="mv3-field-grid-3">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfAff"><span>好感度</span><strong id="mv3mProfAffVal" style="color:var(--mv3-rose)">${aff}</strong></label>
            <input id="mv3mProfAff" class="mv3-range" type="range" min="-20" max="100" step="1" value="${aff}" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfTrust"><span>信任度</span><strong id="mv3mProfTrustVal" style="color:var(--mv3-sky)">${trust}</strong></label>
            <input id="mv3mProfTrust" class="mv3-range" type="range" min="-20" max="100" step="1" value="${trust}" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mProfInt"><span>亲密度</span><strong id="mv3mProfIntVal" style="color:var(--mv3-gold)">${intimacy}</strong></label>
            <input id="mv3mProfInt" class="mv3-range" type="range" min="-20" max="100" step="1" value="${intimacy}" />
          </div>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mProfTags"><span>人物标签（逗号分隔）</span></label>
          <input id="mv3mProfTags" class="mv3-input" type="text" value="${esc(tagsStr)}" placeholder="例如：夜猫子, 写代码, 爱听老歌" />
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mProfSummary"><span>印象与画像摘要（<=260字）</span></label>
          <textarea id="mv3mProfSummary" class="mv3-textarea" rows="4" placeholder="记录猫猫对 TA 的长期印象、相处边界与性格特点…">${esc(existing?.summary_body || '')}</textarea>
        </div>
        ${isEdit ? `<div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--mv3-border-1)">
          <span style="font-size:11.5px;color:var(--mv3-text-3)">累计互动 ${existing.interaction_cnt || 0} 次 · 更新于 ${formatDateTime(existing.updated_at_ms)}</span>
          <button type="button" class="mv3-btn is-sm is-danger" id="mv3mProfDelBtn">删除此人物档案</button>
        </div>` : ''}
      `,
      confirmText: isEdit ? '保存人物档案' : '创建档案',
      onMount: (sheet) => {
        const bindSlider = (id, outId) => {
          const s = sheet.querySelector(id);
          const o = sheet.querySelector(outId);
          s?.addEventListener('input', () => { if (o) o.textContent = s.value; });
        };
        bindSlider('#mv3mProfAff', '#mv3mProfAffVal');
        bindSlider('#mv3mProfTrust', '#mv3mProfTrustVal');
        bindSlider('#mv3mProfInt', '#mv3mProfIntVal');
        sheet.querySelector('#mv3mProfDelBtn')?.addEventListener('click', () => {
          core.openModal({
            title: '确认删除人物档案',
            size: 'sm',
            bodyHtml: `<div class="mv3-warn-box">确定删除 <b>${esc(existing.display_name || existing.uin)}</b>（${esc(existing.groupName || scopeLabel(defaultScope))}）的 L3 档案及磁盘 Markdown 文件吗？此操作不可撤销。</div>`,
            confirmText: '确认删除',
            confirmClass: 'is-danger',
            onConfirm: async () => {
              const r = await core.req('/api/memory-v3/profiles', {
                method: 'POST',
                body: { action: 'delete', scope: defaultScope, uin: existing.uin },
              });
              if (!r?.ok) { core.toast(`删除失败：${r?.error || ''}`); return false; }
              core.toast('已删除人物档案');
              await core.refreshAll();
              return true;
            },
          });
        });
      },
      onConfirm: async (sheet) => {
        const uin = (sheet.querySelector('#mv3mProfUin')?.value || '').trim();
        if (!uin) { core.toast('账号 ID（QQ）不能为空'); return false; }
        const scope = isEdit ? defaultScope : (sheet.querySelector('#mv3mProfScope')?.value || defaultScope);
        const display_name = (sheet.querySelector('#mv3mProfName')?.value || '').trim() || uin;
        const relation = (sheet.querySelector('#mv3mProfRel')?.value || '').trim();
        const aliases = (sheet.querySelector('#mv3mProfAliases')?.value || '').split(/[,，]+/).map((s) => s.trim()).filter(Boolean);
        const tags = (sheet.querySelector('#mv3mProfTags')?.value || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
        const summary_body = (sheet.querySelector('#mv3mProfSummary')?.value || '').trim();
        const affection_score = Number(sheet.querySelector('#mv3mProfAff')?.value ?? 0);
        const trust_score = Number(sheet.querySelector('#mv3mProfTrust')?.value ?? 0);
        const intimacy_score = Number(sheet.querySelector('#mv3mProfInt')?.value ?? 0);

        const r = await core.req('/api/memory-v3/profiles', {
          method: 'POST',
          body: {
            scope,
            uin,
            display_name,
            relation,
            aliases,
            tags,
            summary_body,
            affection_score,
            trust_score,
            intimacy_score,
            interaction_cnt: existing?.interaction_cnt || 0,
            color: existing?.color || '#38BDF8',
          },
        });
        if (!r?.ok) { core.toast(`保存失败：${r?.error || ''}`); return false; }
        core.toast(isEdit ? '人物档案与三维好感已保存' : '已新建人物档案');
        await core.refreshAll();
        return true;
      },
    });
  }

  function openAddSpecialDayModal(core) {
    core.openModal({
      title: '添加重要纪念日',
      bodyHtml: `
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mDayTitle"><span>纪念日名称</span></label>
          <input id="mv3mDayTitle" class="mv3-input" type="text" placeholder="例如：认识一周年 / 主人生日" />
        </div>
        <div class="mv3-field-grid-3">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDayCal"><span>历法</span></label>
            <select id="mv3mDayCal" class="mv3-select">
              <option value="solar">公历</option>
              <option value="lunar">农历</option>
            </select>
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDayMonth"><span>月 (1-12)</span></label>
            <input id="mv3mDayMonth" class="mv3-input" type="number" min="1" max="12" value="1" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDayDay"><span>日 (1-31)</span></label>
            <input id="mv3mDayDay" class="mv3-input" type="number" min="1" max="31" value="1" />
          </div>
        </div>
        <div class="mv3-field-grid-2">
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDayYear"><span>起始年份（可选，算周年）</span></label>
            <input id="mv3mDayYear" class="mv3-input" type="number" min="1950" max="2099" placeholder="例如：2025" />
          </div>
          <div class="mv3-field">
            <label class="mv3-label" for="mv3mDayLead"><span>提前提醒天数</span></label>
            <input id="mv3mDayLead" class="mv3-input" type="number" min="0" max="30" value="3" />
          </div>
        </div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mDayNote"><span>备注（可选）</span></label>
          <input id="mv3mDayNote" class="mv3-input" type="text" placeholder="想提前准备的小惊喜或注意事项…" />
        </div>
      `,
      confirmText: '保存纪念日',
      onConfirm: async (sheet) => {
        const title = sheet.querySelector('#mv3mDayTitle')?.value.trim() || '';
        const month = Number(sheet.querySelector('#mv3mDayMonth')?.value);
        const day = Number(sheet.querySelector('#mv3mDayDay')?.value);
        if (!title || !month || !day) { core.toast('请填写纪念日名称与月/日'); return false; }
        const yearRaw = sheet.querySelector('#mv3mDayYear')?.value.trim();
        const r = await core.req('/api/memory-v3/ledgers/special-day', {
          method: 'POST',
          body: {
            action: 'add',
            scope: 'owner_private',
            title,
            calendarType: sheet.querySelector('#mv3mDayCal')?.value || 'solar',
            month,
            day,
            yearOrigin: yearRaw ? Number(yearRaw) : null,
            leadDays: Number(sheet.querySelector('#mv3mDayLead')?.value ?? 3),
            note: sheet.querySelector('#mv3mDayNote')?.value.trim() || '',
          },
        });
        if (!r?.ok) { core.toast(`添加失败：${r?.error || ''}`); return false; }
        core.toast('已添加重要纪念日');
        await core.refreshAll();
        return true;
      },
    });
  }

  function openFulfillPromiseModal(core, promiseItem) {
    if (!promiseItem) return;
    core.openModal({
      title: '完成约定并留痕',
      size: 'sm',
      bodyHtml: `
        <div class="mv3-info-box">${esc(promiseItem.subject)}</div>
        <div class="mv3-field">
          <label class="mv3-label" for="mv3mPmNote"><span>履约备注（可选）</span></label>
          <input id="mv3mPmNote" class="mv3-input" type="text" placeholder="例如：昨晚已经一起看完了" />
        </div>
      `,
      confirmText: '标记已完成',
      confirmClass: 'is-mint',
      onConfirm: async (sheet) => {
        const note = sheet.querySelector('#mv3mPmNote')?.value.trim() || '';
        const r = await core.req('/api/memory-v3/ledgers/promise', {
          method: 'POST',
          body: { action: 'complete', id: promiseItem.promise_id, note },
        });
        if (!r?.ok) { core.toast('操作失败'); return false; }
        core.toast('约定已标记为完成');
        await core.refreshAll();
        return true;
      },
    });
  }

  function openDryRunModal(core, res) {
    const ops = Array.isArray(res?.ops) ? res.ops : [];
    core.openModal({
      title: 'Auto-Dream 模拟演练预览（未写入磁盘）',
      size: 'lg',
      bodyHtml: `
        <div class="mv3-kpi-row" style="margin-bottom:4px">
          <div class="mv3-kpi-card"><div class="mv3-kpi-head">预计沉降 L2</div><div class="mv3-kpi-val">${res.demotedCount || 0}</div></div>
          <div class="mv3-kpi-card"><div class="mv3-kpi-head">预计淡出退役</div><div class="mv3-kpi-val">${res.retiredCount || 0}</div></div>
          <div class="mv3-kpi-card"><div class="mv3-kpi-head">敏感收口</div><div class="mv3-kpi-val">${res.privacyFixed || 0}</div></div>
          <div class="mv3-kpi-card"><div class="mv3-kpi-head">晋升建议</div><div class="mv3-kpi-val">${res.promoSuggested || 0}</div></div>
        </div>
        <div class="mv3-list" style="max-height:280px">
          ${ops.length ? ops.map((op) => `
            <div class="mv3-row-card" style="padding:9px 11px">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="mv3-badge is-gold">${esc(OP_KIND_LABELS[op.opKind] || op.opKind)}</span>
                <strong style="font-size:12.5px">${esc(op.title)}</strong>
              </div>
              <div style="font-size:11.5px;color:var(--mv3-text-2);margin-top:4px">${esc(op.detailText || '')}</div>
            </div>`).join('') : '<div class="mv3-empty">当前记忆库非常整洁，本次模拟没有需要沉降或退役的卡片。</div>'}
        </div>
      `,
      confirmText: ops.length || res.promoSuggested ? '立即正式执行整理' : '关闭',
      confirmClass: ops.length || res.promoSuggested ? 'is-primary' : '',
      cancelText: ops.length || res.promoSuggested ? '取消' : '',
      onConfirm: async () => {
        if (!ops.length && !res.promoSuggested) return true;
        const r = await core.req('/api/memory-v3/distill/run', { method: 'POST', body: {} });
        const d = r?.result || r || {};
        core.toast(r?.ok ? `整理完成：沉降 ${d.demotedCount || 0}、退役 ${d.retiredCount || 0}、晋升建议 ${d.promoSuggested || 0}` : `整理失败：${r?.error || ''}`);
        await core.refreshAll();
        return true;
      },
    });
  }
    const __exports = { esc, clipText, estTokensLocal, formatDateTime, formatShortTime, todayYmd, scopeLabel, KIND_LABELS, VIS_LABELS, PROMISOR_LABELS, PROMISE_STATUS_LABELS, TRACE_STATUS_META, OP_KIND_LABELS, TOMB_REASON_LABELS, highlightKeyword, tierBadgeClass, getL0Limit, parseTombstoneTokens, hydrateMv3Avatars, renderPersonAvatarHtml, resolveAffectionMeta, ui, getScopeOptionsHtml, openCardModal, openDeleteCardModal, openPromoteHotModal, openDiaryModal, openL0CandidateModal, openProfileModal, openAddSpecialDayModal, openFulfillPromiseModal, openDryRunModal };
    globalScope.__MV3_MODALS__ = __exports;
    return __exports;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/memory-v3-modals', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
