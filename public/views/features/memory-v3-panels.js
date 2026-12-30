(function initView_memory_v3_panels(globalScope) {
  const __run = function (AYL) {
    const __m = (AYL && AYL.use('features/memory-v3-modals')) || globalScope.__MV3_MODALS__ || {};
    const $ = (id) => document.getElementById(id);
    const { esc, clipText, estTokensLocal, formatDateTime, formatShortTime, todayYmd, scopeLabel, KIND_LABELS, VIS_LABELS, PROMISOR_LABELS, PROMISE_STATUS_LABELS, TRACE_STATUS_META, OP_KIND_LABELS, TOMB_REASON_LABELS, highlightKeyword, tierBadgeClass, getL0Limit, parseTombstoneTokens, hydrateMv3Avatars, renderPersonAvatarHtml, resolveAffectionMeta, ui, getScopeOptionsHtml, openCardModal, openDeleteCardModal, openPromoteHotModal, openDiaryModal, openL0CandidateModal, openProfileModal, openAddSpecialDayModal, openFulfillPromiseModal, openDryRunModal } = __m;

// ══════════════════════════════════════════════════════════════════════════
  // 面板 2：今日记忆渲染
  // ══════════════════════════════════════════════════════════════════════════
  function renderTodayPanel(core) {
    const tl = core.state.timeline;
    const allEntries = Array.isArray(tl?.entries) ? tl.entries : [];
    const hots = Array.isArray(core.state.snapshot?.hotChunks) ? core.state.snapshot.hotChunks : [];
    const diaries = Array.isArray(core.state.diaries) ? core.state.diaries : [];
    const circ = core.state.snapshot?.circadian;

    let ownerCnt = 0;
    let selfCnt = 0;
    let peerCnt = 0;
    for (const e of allEntries) {
      const spk = String(e.speaker || '').trim();
      if (spk === '主人' || e.is_owner) ownerCnt += 1;
      else if (spk === '我' || spk === '猫猫' || e.is_self) selfCnt += 1;
      else peerCnt += 1;
    }

    const latestDiary = diaries[0] || null;
    const circSummary = circ
      ? (circ.pendingSleepActive ? `待入睡 ${circ.pendingSleepRemainMin}m` : (circ.isOwnerSleeping ? '主人休眠中' : (circ.hasRealWakeAnchor ? `清醒 ${circ.awakeHours}h` : '学习作息中')))
      : '运行中';

    const kpiHost = $('mv3TodayKpis');
    if (kpiHost) {
      kpiHost.innerHTML = `
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>今日记忆要点</span><span class="mv3-badge is-sky">${esc(tl?.dateStr || todayYmd())}</span></div>
          <div class="mv3-kpi-val">${allEntries.length}</div>
          <div class="mv3-kpi-foot">主人 ${ownerCnt} · 角色 ${selfCnt}${peerCnt ? ` · 群/动态 ${peerCnt}` : ''}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>今日热区切片</span><span class="mv3-badge is-rose">HOT</span></div>
          <div class="mv3-kpi-val">${hots.length}</div>
          <div class="mv3-kpi-foot">${hots.length ? `累计 ${hots.reduce((s, h) => s + (Number(h.msg_count) || 0), 0)} 条高密度对话` : '暂无待转正热区'}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>最近手账情绪</span><span class="mv3-badge is-violet">${esc(latestDiary?.mood || '暂无')}</span></div>
          <div class="mv3-kpi-val" style="font-size:18px;padding-top:3px">${esc(latestDiary?.date_str || '--')}</div>
          <div class="mv3-kpi-foot">${esc(latestDiary ? clipText(latestDiary.content, 24) : '可一键生成或手写今日手账')}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>作息感知状态</span><span class="mv3-badge ${circ?.awakeGuardActive ? 'is-mint' : 'is-sky'}">${circ?.awakeGuardActive ? '护栏开启' : '自驱托管'}</span></div>
          <div class="mv3-kpi-val" style="font-size:18px;padding-top:3px">${esc(circSummary)}</div>
          <div class="mv3-kpi-foot">动态作息与防打扰在自驱中心统一调控</div>
        </div>
      `;
    }

    const kw = (core.state.timelineQuery || '').trim().toLowerCase();
    const roleFilter = core.state.timelineRoleFilter || 'all';
    const clearBtn = $('mv3TimelineSearchClear');
    if (clearBtn) clearBtn.hidden = !kw;
    const orderBtn = $('mv3TimelineOrderBtn');
    if (orderBtn) orderBtn.textContent = ui.timelineDesc ? '最新优先' : '时间正序';

    let entries = allEntries.filter((e) => {
      const spk = String(e.speaker || '').trim();
      const isSelf = spk === '我' || spk === '猫猫' || Boolean(e.is_self);
      const isOwner = spk === '主人' || Boolean(e.is_owner);
      const isPeer = !isSelf && !isOwner;
      if (roleFilter === 'owner' && !isOwner) return false;
      if (roleFilter === 'self' && !isSelf) return false;
      if (roleFilter === 'peer' && !isPeer && !String(e.summary || '').startsWith('[群:')) return false;
      if (!kw) return true;
      return `${e.time_str || ''} ${spk} ${e.summary || ''}`.toLowerCase().includes(kw);
    });
    if (ui.timelineDesc) entries = entries.slice().reverse();

    const countEl = $('mv3TimelineCount');
    if (countEl) {
      countEl.textContent = kw || roleFilter !== 'all'
        ? `命中 ${entries.length} / ${allEntries.length} 条`
        : `${allEntries.length} 条要点`;
    }

    const tlHost = $('mv3TodayTimelineList');
    if (tlHost) {
      if (!entries.length) {
        tlHost.innerHTML = `<div class="mv3-empty">${kw || roleFilter !== 'all'
          ? '没有匹配当前筛选条件的今日记忆要点，换个关键词或说话人试试。'
          : '今天还没有记录实质对话要点，聊几句后会自动实时沉淀到这里。'}</div>`;
      } else {
        tlHost.innerHTML = entries.map((e, idx) => {
          const spk = String(e.speaker || '未知').trim();
          const isSelf = spk === '我' || spk === '猫猫' || Boolean(e.is_self);
          const isOwner = spk === '主人' || Boolean(e.is_owner);
          const roleCls = isOwner ? 'is-owner' : (isSelf ? 'is-self' : 'is-peer');
          const isGroupMirror = String(e.summary || '').startsWith('[群:');
          return `<div class="mv3-tl-item ${roleCls}">
            <div class="mv3-tl-axis"><span class="mv3-tl-dot"></span></div>
            <div class="mv3-tl-card">
              <div class="mv3-tl-top">
                <span class="mv3-tl-time">${highlightKeyword(e.time_str || '--:--', kw)}</span>
                <span class="mv3-tl-speaker ${roleCls}">${highlightKeyword(spk, kw)}</span>
                ${isGroupMirror ? '<span class="mv3-badge is-sky">群聊镜像</span>' : ''}
                <button type="button" class="mv3-btn is-sm is-ghost mv3-tl-pin-btn" data-mv3-tl-save="${esc(e.entry_id || String(idx))}" data-mv3-tl-text="${esc(e.summary || '')}" data-mv3-tl-spk="${esc(spk)}" title="收录此条要点为 L1 长期记忆">收录 L1</button>
              </div>
              <div class="mv3-tl-body">${highlightKeyword(e.summary || '', kw)}</div>
            </div>
          </div>`;
        }).join('');
      }
    }

    $('mv3HotChunksCount').textContent = `${hots.length} 块`;
    $('mv3HotChunksList').innerHTML = hots.length
      ? hots.map((h) => {
          const expanded = ui.expandedHotIds.has(h.chunk_id);
          const rangeText = `${formatShortTime(h.started_at_ms)}–${formatShortTime(h.ended_at_ms)}`;
          return `<div class="mv3-row-card mv3-hot-card">
            <div class="mv3-hot-head">
              <div class="mv3-hot-title">${esc(h.title_preview || '今日热区对话')}</div>
              <span class="mv3-badge is-rose">${h.msg_count || 0} 条</span>
            </div>
            <div class="mv3-hot-excerpt${expanded ? '' : ' is-clamped'}">${esc(h.raw_excerpt || '')}</div>
            <div class="mv3-hot-foot">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="mv3-badge">${esc(scopeLabel(h.scope))}</span>
                <span style="font-size:11px;color:var(--mv3-text-3);font-variant-numeric:tabular-nums">${rangeText} · ~${h.token_est || 0} tok</span>
              </div>
              <div class="mv3-bento-tools">
                <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-hot-expand="${esc(h.chunk_id)}">${expanded ? '收起' : '展开原文'}</button>
                <button type="button" class="mv3-btn is-sm" data-mv3-hot-edit-promote="${esc(h.chunk_id)}">编辑转正</button>
                <button type="button" class="mv3-btn is-sm is-primary" data-mv3-promote="${esc(h.chunk_id)}">快转 L1</button>
              </div>
            </div>
          </div>`;
        }).join('')
      : '<div class="mv3-empty">今日暂无热区切片。</div>';

    const dCount = $('mv3DiariesCount');
    if (dCount) dCount.textContent = `${diaries.length} 篇`;
    $('mv3DiariesList').innerHTML = diaries.length
      ? diaries.slice(0, 20).map((d) => `<div class="mv3-row-card mv3-diary-card" data-mv3-edit-diary="${esc(d.date_str)}">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="mv3-badge is-sky">${esc(d.date_str)}</span>
            <span class="mv3-badge is-violet">${esc(d.mood || '平静')}</span>
            <span class="mv3-badge">${d.source === 'manual' ? '手写' : '0-Token 自动'}</span>
            <span style="margin-left:auto;font-size:11px;color:var(--mv3-text-3)">点击编辑</span>
          </div>
          <div class="mv3-diary-text">${esc(d.content)}</div>
          ${d.decision_text ? `<div class="mv3-diary-decision">小决定：${esc(d.decision_text)}</div>` : ''}
        </div>`).join('')
      : '<div class="mv3-empty">暂无手账日记，点击「写手账」或「今日日记」开始记录。</div>';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 面板 3：长期与 L0 渲染
  // ══════════════════════════════════════════════════════════════════════════
  function syncL0Meter() {
    const editor = $('mv3L0Editor');
    const fill = $('mv3L0TokenFill');
    const stat = $('mv3L0TokenStat');
    if (!editor || !fill || !stat) return;
    const limit = getL0Limit(ui.l0Target);
    const toks = estTokensLocal(editor.value);
    const pct = Math.min(100, Math.round((toks / limit) * 100));
    fill.style.width = `${pct}%`;
    fill.classList.toggle('is-over', toks > limit);
    fill.classList.toggle('is-warn', toks <= limit && pct >= 82);
    stat.textContent = `${toks} / ${limit} tok`;
    stat.style.color = toks > limit ? 'var(--mv3-red)' : (pct >= 82 ? 'var(--mv3-amber)' : 'var(--mv3-text-2)');
    const dot = $('mv3L0DirtyDot');
    if (dot) dot.hidden = !ui.l0Dirty;
  }

  function renderLongtermPanel(core) {
    const snap = core.state.snapshot || {};
    const allCards = Array.isArray(snap.cards) ? snap.cards : [];
    const l0 = snap.l0Data || {};
    const cands = Array.isArray(snap.l0Candidates) ? snap.l0Candidates : [];
    const promos = Array.isArray(snap.distillState?.promotions) ? snap.distillState.promotions : [];

    const l0Cnt = allCards.filter((c) => c.tier === 'L0').length;
    const l1Cnt = allCards.filter((c) => c.tier === 'L1' && c.lifecycle_status === 'active').length;
    const l2Cnt = allCards.filter((c) => c.tier === 'L2' && c.lifecycle_status === 'active').length;
    const dormCnt = allCards.filter((c) => c.lifecycle_status === 'dormant' || c.lifecycle_status === 'superseded' || c.lifecycle_status === 'retired').length;
    const sensCnt = allCards.filter((c) => c.privacy_flag?.sensitive).length;

    const kpiHost = $('mv3LongtermKpis');
    if (kpiHost) {
      kpiHost.innerHTML = `
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>L0 核心星</span><span class="mv3-badge is-gold">常驻</span></div>
          <div class="mv3-kpi-val">${l0Cnt}</div>
          <div class="mv3-kpi-foot">核心设定与置顶记忆</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>L1 活跃记忆</span><span class="mv3-badge is-sky">高频</span></div>
          <div class="mv3-kpi-val">${l1Cnt}</div>
          <div class="mv3-kpi-foot">L2 沉淀 ${l2Cnt} 张 · 沉睡/取代 ${dormCnt} 张</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>待审批队列</span><span class="mv3-badge ${cands.length + promos.length ? 'is-amber' : 'is-mint'}">${cands.length + promos.length ? '待处理' : '已清零'}</span></div>
          <div class="mv3-kpi-val">${cands.length + promos.length}</div>
          <div class="mv3-kpi-foot">L0 候选 ${cands.length} · 晋升建议 ${promos.length}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>隐私敏感保护</span><span class="mv3-badge is-rose">防泄露</span></div>
          <div class="mv3-kpi-val">${sensCnt}</div>
          <div class="mv3-kpi-foot">已自动锁定仅私聊可见</div>
        </div>
      `;
    }

    // L0 编辑器（未处于脏编辑态时同步最新真源内容）
    const editor = $('mv3L0Editor');
    const sel = $('mv3L0TargetSelect');
    if (sel) sel.value = ui.l0Target;
    if (editor && !ui.l0Dirty) {
      editor.value = ui.l0Target === 'public' ? (l0.public || '') : (ui.l0Target === 'private' ? (l0.private || '') : (l0.activeSummary || ''));
    }
    syncL0Meter();

    // 审批队列双标签
    $('mv3L0CandCount').textContent = String(cands.length);
    const pCntEl = $('mv3PromoCount');
    if (pCntEl) pCntEl.textContent = String(promos.length);

    const candHost = $('mv3L0CandidatesList');
    const promoHost = $('mv3PromotionsList');
    if (candHost) candHost.hidden = ui.approvalTab !== 'l0cand';
    if (promoHost) promoHost.hidden = ui.approvalTab !== 'promos';

    if (candHost) {
      candHost.innerHTML = cands.length
        ? cands.map((c) => `<div class="mv3-row-card" style="display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="mv3-badge is-amber">${esc(c.fact_key)}</span>
              <span class="mv3-badge">${esc(scopeLabel(c.source_scope))}</span>
              <span style="font-size:11px;color:var(--mv3-text-3)">命中 ${c.hit_count || 1} 次</span>
            </div>
            <div style="font-size:12.5px;color:var(--mv3-text-1);line-height:1.5">${esc(c.proposed_text)}</div>
            <div class="mv3-bento-tools" style="justify-content:flex-end">
              <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-l0-reject="${esc(c.fact_key)}">驳回</button>
              <button type="button" class="mv3-btn is-sm" data-mv3-l0-edit-approve="${esc(c.fact_key)}">编辑并批准</button>
              <button type="button" class="mv3-btn is-sm is-primary" data-mv3-l0-approve="${esc(c.fact_key)}">直接批准</button>
            </div>
          </div>`).join('')
        : '<div class="mv3-empty">当前无待审批 L0 候选事实。</div>';
    }

    if (promoHost) {
      promoHost.innerHTML = promos.length
        ? promos.map((pr) => `<div class="mv3-row-card" style="display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="mv3-badge is-mint">${esc(pr.from_tier)} → ${esc(pr.to_tier)}</span>
              <span class="mv3-badge">${esc(scopeLabel(pr.scope))}</span>
              <span style="font-size:11px;color:var(--mv3-text-3)">${formatDateTime(pr.created_at_ms)}</span>
            </div>
            <div style="font-size:12.5px;color:var(--mv3-text-1);line-height:1.5">${esc(pr.reason || pr.target_id)}</div>
            <div class="mv3-bento-tools" style="justify-content:flex-end">
              <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-promo-reject="${esc(pr.promo_id)}">忽略</button>
              <button type="button" class="mv3-btn is-sm is-primary" data-mv3-promo-accept="${esc(pr.promo_id)}">采纳晋升 L1</button>
            </div>
          </div>`).join('')
        : '<div class="mv3-empty">当前无待审 Auto-Dream 晋升建议。</div>';
    }

    // 卡片金库过滤与排序
    const kw = ($('mv3CardFilterInput')?.value || '').trim().toLowerCase();
    let cards = allCards.filter((c) => {
      const dormant = c.lifecycle_status === 'dormant' || c.lifecycle_status === 'superseded' || c.lifecycle_status === 'retired';
      if (ui.cardTierFilter === 'L0' && c.tier !== 'L0') return false;
      if (ui.cardTierFilter === 'L1' && (c.tier !== 'L1' || dormant)) return false;
      if (ui.cardTierFilter === 'L2' && (c.tier !== 'L2' || dormant)) return false;
      if (ui.cardTierFilter === 'dormant' && !dormant) return false;
      if (ui.cardTierFilter === 'sensitive' && !c.privacy_flag?.sensitive) return false;
      if (!kw) return true;
      return `${c.title || ''} ${c.body || ''} ${c.scope || ''} ${(c.tags || []).join(' ')}`.toLowerCase().includes(kw);
    });

    if (ui.cardSort === 'importance') {
      cards = cards.slice().sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0));
    } else if (ui.cardSort === 'reinforce') {
      cards = cards.slice().sort((a, b) => (Number(b.reinforce_count) || 0) - (Number(a.reinforce_count) || 0));
    } else if (ui.cardSort === 'referenced') {
      cards = cards.slice().sort((a, b) => (Number(b.last_referenced_ms) || 0) - (Number(a.last_referenced_ms) || 0));
    } else {
      cards = cards.slice().sort((a, b) => (Number(b.event_ts_ms || b.created_at_ms) || 0) - (Number(a.event_ts_ms || a.created_at_ms) || 0));
    }

    const vaultPill = $('mv3VaultCountPill');
    if (vaultPill) vaultPill.textContent = `${cards.length} / ${allCards.length} 张`;

    const selBtn = $('mv3ToggleSelectModeBtn');
    if (selBtn) selBtn.classList.toggle('is-primary', ui.selectMode);
    const batchBar = $('mv3BatchBar');
    if (batchBar) batchBar.hidden = !ui.selectMode;
    const selCount = $('mv3BatchSelCount');
    if (selCount) selCount.textContent = `已选 ${ui.selectedCardIds.size} 张`;

    const listEl = $('mv3CardsList');
    if (listEl) {
      listEl.innerHTML = cards.length
        ? cards.slice(0, 120).map((c) => {
            const dormant = c.lifecycle_status === 'dormant' || c.lifecycle_status === 'superseded' || c.lifecycle_status === 'retired';
            const vis = VIS_LABELS[c.visibility] || VIS_LABELS.scope_only;
            const imp = Number(c.importance) || 0.6;
            const checked = ui.selectedCardIds.has(c.id);
            return `<div class="mv3-row-card mv3-card-item${checked ? ' is-selected' : ''}">
              <div class="mv3-card-head">
                ${ui.selectMode ? `<input type="checkbox" class="mv3-check" data-mv3-card-check="${esc(c.id)}"${checked ? ' checked' : ''} aria-label="选中卡片 ${esc(c.title)}" />` : ''}
                <span class="mv3-badge ${tierBadgeClass(c.tier, c.lifecycle_status)}">${esc(c.tier)}</span>
                <span class="mv3-badge">${esc(KIND_LABELS[c.kind] || c.kind || '事实')}</span>
                <span class="mv3-card-title">${esc(c.title)}</span>
                <span class="mv3-badge ${vis.cls}">${vis.text}</span>
                ${dormant ? `<span class="mv3-badge is-amber">${c.lifecycle_status === 'superseded' ? '已被取代' : '沉睡'}</span>` : ''}
                ${c.privacy_flag?.sensitive ? '<span class="mv3-badge is-red">敏感保护</span>' : ''}
              </div>
              <div class="mv3-card-body">${esc(c.body)}</div>
              ${(c.tags || []).length ? `<div class="mv3-tags-wrap">${c.tags.map((t) => `<span class="mv3-tag-chip">#${esc(t)}</span>`).join('')}</div>` : ''}
              <div class="mv3-card-foot">
                <div class="mv3-card-meta-row">
                  <span>${esc(scopeLabel(c.scope))}</span>
                  <span>·</span>
                  <span>${esc(c.event_date || '')}</span>
                  <span>·</span>
                  <span class="mv3-imp-bar" title="重要度 ${imp.toFixed(2)} / Q值 ${(Number(c.q_value) || 0.65).toFixed(2)} / 强化 ${c.reinforce_count || 0}次">
                    <span>权重 ${imp.toFixed(2)}</span>
                    <span class="mv3-imp-track"><span class="mv3-imp-fill" style="width:${Math.round(imp * 100)}%"></span></span>
                  </span>
                  ${c.reinforce_count ? `<span>· 强化 ${c.reinforce_count}次</span>` : ''}
                </div>
                <div class="mv3-bento-tools">
                  <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-focus-card="${esc(c.id)}">定位到档案</button>
                  ${dormant ? `<button type="button" class="mv3-btn is-sm is-mint" data-mv3-restore-card="${esc(c.id)}">唤醒恢复</button>` : ''}
                  <button type="button" class="mv3-btn is-sm" data-mv3-edit-card="${esc(c.id)}">编辑</button>
                  <button type="button" class="mv3-btn is-sm is-danger" data-mv3-del-card="${esc(c.id)}">遗忘</button>
                </div>
              </div>
            </div>`;
          }).join('')
        : '<div class="mv3-empty">暂无匹配的长期记忆卡片，可切换层级筛选或点击「写入记忆」。</div>';
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 面板 4：人物与账本渲染
  // ══════════════════════════════════════════════════════════════════════════
  function renderPersonCardHtml(p) {
    const isPrivate = p.channel === 'private' || p.scope === 'owner_private';
    const channels = Array.isArray(p.channels) && p.channels.length ? p.channels : [isPrivate ? 'private' : 'group'];
    const aff = resolveAffectionMeta(p);
    const trust = Math.round(Number(p.trust_score ?? p.trust ?? 0));
    const intimacy = Math.round(Number(p.intimacy_score ?? p.intimacy ?? 0));
    const name = String(p.display_name || p.nickname || p.uin || '未知').trim();
    const relationText = p.relation && p.relation !== '主人' ? String(p.relation).trim() : '';
    const shortBadges = [
      p.isOwnerProfile ? '<span class="mv3-badge is-gold">主人</span>' : '',
      channels.includes('private') ? '<span class="mv3-badge is-rose">私聊</span>' : '',
      channels.includes('group') ? '<span class="mv3-badge is-sky">群聊</span>' : '',
    ].filter(Boolean).join('');

    return `<div class="mv3-person-card${isPrivate ? ' is-private-card' : ''}" data-mv3-open-profile="${esc(p.scope)}::${esc(p.uin)}">
      <div class="mv3-person-top">
        ${renderPersonAvatarHtml(p.uin, name)}
        <div class="mv3-person-id">
          <div class="mv3-person-name-row">
            <strong class="mv3-person-name" title="${esc(name)}">${esc(name)}</strong>
            <div class="mv3-person-badges">${shortBadges}</div>
          </div>
          <div class="mv3-person-sub">QQ ${esc(p.uin)} · 互动 ${p.interaction_cnt || 0} 次</div>
        </div>
        <div class="mv3-person-aff-ctrl" role="group" aria-label="快捷调整好感度">
          <button type="button" class="mv3-aff-step-btn" data-mv3-aff-delta="-2" data-mv3-aff-scope="${esc(p.scope)}" data-mv3-aff-uin="${esc(p.uin)}" title="好感 -2">-2</button>
          <button type="button" class="mv3-aff-step-btn" data-mv3-aff-delta="+2" data-mv3-aff-scope="${esc(p.scope)}" data-mv3-aff-uin="${esc(p.uin)}" title="好感 +2">+2</button>
        </div>
      </div>
      ${relationText ? `<div class="mv3-person-relation-row"><span class="mv3-badge is-violet mv3-person-relation-pill" title="${esc(relationText)}">${esc(relationText)}</span></div>` : ''}
      <div class="mv3-aff-row">
        <span class="mv3-aff-stage">${esc(aff.stageLabel)}</span>
        <div class="mv3-aff-track"><div class="mv3-aff-fill" style="width:${aff.pct}%;background:${aff.barColor}"></div></div>
        <strong class="mv3-aff-num">${aff.score}</strong>
      </div>
      <div class="mv3-dim-row">
        <span class="mv3-dim-chip">信任 ${trust}</span>
        <span class="mv3-dim-chip">亲密 ${intimacy}</span>
        ${(p.tags || []).slice(0, 3).map((t) => `<span class="mv3-tag-chip" title="#${esc(t)}">#${esc(t)}</span>`).join('')}
      </div>
      ${p.summary_body ? `<div class="mv3-person-summary">${esc(clipText(p.summary_body, 96))}</div>` : ''}
    </div>`;
  }

  function renderPeoplePanel(core) {
    const kw = ($('mv3ProfileFilterInput')?.value || '').trim().toLowerCase();
    const chFilter = core.state.peopleChannelFilter || 'all';
    const allProfs = Array.isArray(core.state.profiles) ? core.state.profiles : [];
    const led = core.state.ledgers || {};
    const allPromises = Array.isArray(led.promises) ? led.promises : [];
    const allDays = Array.isArray(led.specialDays) ? led.specialDays : [];
    const allSelfFacts = Array.isArray(led.selfFacts) ? led.selfFacts : [];

    const privateCnt = allProfs.filter((p) => p.channel === 'private' || p.scope === 'owner_private').length;
    const groupSet = new Set(allProfs.filter((p) => p.scope !== 'owner_private').map((p) => p.groupId || p.scope));
    const openPmCnt = allPromises.filter((p) => p.status === 'open' || p.status === 'reminded').length;
    const nextDay = allDays
      .filter((d) => Number.isFinite(d.deltaDays) && d.deltaDays >= 0)
      .sort((a, b) => a.deltaDays - b.deltaDays)[0] || null;

    const kpiHost = $('mv3PeopleKpis');
    if (kpiHost) {
      kpiHost.innerHTML = `
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>L3 人物星册</span><span class="mv3-badge is-sky">${groupSet.size} 个群域</span></div>
          <div class="mv3-kpi-val">${allProfs.length}</div>
          <div class="mv3-kpi-foot">私聊专属 ${privateCnt} · 群聊档案 ${allProfs.length - privateCnt}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>待履约约定</span><span class="mv3-badge is-gold">Promises</span></div>
          <div class="mv3-kpi-val">${openPmCnt}</div>
          <div class="mv3-kpi-foot">历史累计 ${allPromises.length} 条约定记录</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>最近纪念日</span><span class="mv3-badge is-rose">${nextDay ? esc(nextDay.countdownLabel || `${nextDay.deltaDays}天`) : '未设'}</span></div>
          <div class="mv3-kpi-val" style="font-size:17px;padding-top:4px">${esc(nextDay ? clipText(nextDay.title, 10) : '--')}</div>
          <div class="mv3-kpi-foot">${nextDay?.nextSolarYmd ? `下次日期 ${nextDay.nextSolarYmd}` : `已登记 ${allDays.length} 个纪念日`}</div>
        </div>
        <div class="mv3-kpi-card">
          <div class="mv3-kpi-head"><span>角色自述账本</span><span class="mv3-badge is-violet">SelfFacts</span></div>
          <div class="mv3-kpi-val">${allSelfFacts.length}</div>
          <div class="mv3-kpi-foot">保证跨天人设与过往口径一致</div>
        </div>
      `;
    }

    const profs = allProfs.filter((p) => {
      const isPrivate = p.channel === 'private' || p.scope === 'owner_private';
      if (chFilter === 'private' && !isPrivate) return false;
      if (chFilter === 'group' && isPrivate) return false;
      if (!kw) return true;
      return `${p.display_name || ''} ${p.uin || ''} ${p.groupName || ''} ${p.relation || ''} ${(p.tags || []).join(' ')} ${(p.aliases || []).join(' ')} ${p.summary_body || ''}`.toLowerCase().includes(kw);
    });

    const countPill = $('mv3ProfilesCountPill');
    if (countPill) countPill.textContent = `${profs.length} / ${allProfs.length} 人`;

    const host = $('mv3ProfilesList');
    if (host) {
      if (!profs.length) {
        host.innerHTML = '<div class="mv3-empty">暂无匹配的人物档案，试试切换渠道筛选或点击「新建档案」。</div>';
      } else {
        const privateList = profs.filter((p) => p.channel === 'private' || p.scope === 'owner_private');
        const groupBuckets = new Map();
        for (const p of profs) {
          if (p.channel === 'private' || p.scope === 'owner_private') continue;
          const gid = String(p.groupId || p.scope || 'group').trim();
          if (!groupBuckets.has(gid)) {
            groupBuckets.set(gid, { gid, title: p.groupName || `群 ${gid}`, members: [] });
          }
          groupBuckets.get(gid).members.push(p);
        }
        const sortedGroups = Array.from(groupBuckets.values()).sort((a, b) => b.members.length - a.members.length);
        const sections = [];
        if (privateList.length) {
          sections.push(`<div class="mv3-people-group">
            <div class="mv3-people-group-head">
              <div class="mv3-people-group-title">
                <span class="mv3-badge is-rose">私聊</span>
                <strong style="font-size:13px">私聊专属联系人</strong>
              </div>
              <span class="mv3-badge">${privateList.length} 人</span>
            </div>
            <div class="mv3-people-grid">${privateList.slice(0, 50).map(renderPersonCardHtml).join('')}</div>
          </div>`);
        }
        for (const grp of sortedGroups) {
          sections.push(`<div class="mv3-people-group">
            <div class="mv3-people-group-head">
              <div class="mv3-people-group-title">
                <span class="mv3-badge is-sky">群聊</span>
                <strong style="font-size:13px">${esc(grp.title)}</strong>
                ${grp.gid && !String(grp.title).includes(grp.gid) ? `<span style="font-size:11.5px;color:var(--mv3-text-3)">(${esc(grp.gid)})</span>` : ''}
              </div>
              <span class="mv3-badge">${grp.members.length} 人</span>
            </div>
            <div class="mv3-people-grid">${grp.members.slice(0, 80).map(renderPersonCardHtml).join('')}</div>
          </div>`);
        }
        host.innerHTML = sections.join('');
        hydrateMv3Avatars(core, host);
      }
    }

    // 未了约定账本（修复 fulfilled 状态显示 + 支持承诺方/截止日期/完成备注/取消）
    $('mv3PromisesCount').textContent = String(allPromises.length);
    const filteredPromises = allPromises.filter((p) => {
      const isOpen = p.status === 'open' || p.status === 'reminded';
      const isDone = p.status === 'fulfilled' || p.status === 'completed';
      if (ui.promiseStatusFilter === 'open') return isOpen;
      if (ui.promiseStatusFilter === 'done') return isDone;
      return true;
    });
    $('mv3PromisesList').innerHTML = filteredPromises.length
      ? filteredPromises.map((p) => {
          const st = PROMISE_STATUS_LABELS[p.status] || { text: p.status || '未知', cls: '' };
          const actor = PROMISOR_LABELS[p.promisor] || PROMISOR_LABELS.mutual;
          const isOpen = p.status === 'open' || p.status === 'reminded';
          const dueText = p.due_at ? String(p.due_at).slice(0, 10) : '';
          return `<div class="mv3-row-card" style="display:flex;flex-direction:column;gap:7px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="mv3-badge ${st.cls}">${esc(st.text)}</span>
              <span class="mv3-badge ${actor.cls}">${esc(actor.text)}</span>
              ${dueText ? `<span style="font-size:11px;color:var(--mv3-text-3);margin-left:auto">期限 ${esc(dueText)}</span>` : ''}
            </div>
            <div style="font-size:12.8px;color:var(--mv3-text-1);line-height:1.5">${esc(p.subject)}</div>
            ${p.fulfilled_note ? `<div style="font-size:11.5px;color:var(--mv3-mint)">备注：${esc(p.fulfilled_note)}</div>` : ''}
            ${isOpen ? `<div class="mv3-bento-tools" style="justify-content:flex-end">
              <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-pm-cancel="${esc(p.promise_id)}">取消</button>
              <button type="button" class="mv3-btn is-sm is-mint" data-mv3-pm-done="${esc(p.promise_id)}">履约完成</button>
            </div>` : ''}
          </div>`;
        }).join('')
      : '<div class="mv3-empty">当前筛选下暂无约定记录。</div>';

    // 重要纪念日
    $('mv3SpecialDaysCount').textContent = String(allDays.length);
    const sortedDays = allDays.slice().sort((a, b) => {
      const da = Number.isFinite(a.deltaDays) ? a.deltaDays : 9999;
      const db = Number.isFinite(b.deltaDays) ? b.deltaDays : 9999;
      return da - db;
    });
    const curYear = new Date().getFullYear();
    $('mv3SpecialDaysList').innerHTML = sortedDays.length
      ? sortedDays.map((d) => {
          const isToday = d.deltaDays === 0;
          const anniv = d.year_origin && Number(d.year_origin) > 1900 ? `第 ${Math.max(1, curYear - Number(d.year_origin))} 周年` : '';
          return `<div class="mv3-row-card" style="display:flex;align-items:center;gap:11px">
            <div class="mv3-day-countdown${isToday ? ' is-today' : ''}">
              <div class="mv3-day-num">${isToday ? '今天' : (Number.isFinite(d.deltaDays) ? `${d.deltaDays}天` : '--')}</div>
              <div class="mv3-day-sub">${d.calendar_type === 'lunar' ? '农历' : '公历'} ${d.month}/${d.day}</div>
            </div>
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <strong style="font-size:13px;color:var(--mv3-text-1)">${esc(d.title)}</strong>
                ${anniv ? `<span class="mv3-badge is-gold">${esc(anniv)}</span>` : ''}
              </div>
              <div style="font-size:11.5px;color:var(--mv3-text-3)">
                ${d.nextSolarYmd ? `下次公历 ${esc(d.nextSolarYmd)}` : ''}${d.lead_days ? ` · 提前 ${d.lead_days} 天提醒` : ''}
              </div>
              ${d.note ? `<div style="font-size:11.5px;color:var(--mv3-text-2)">${esc(d.note)}</div>` : ''}
            </div>
            <button type="button" class="mv3-btn is-sm is-ghost" data-mv3-day-del="${esc(d.day_id)}" data-mv3-day-title="${esc(d.title)}" title="删除纪念日">删</button>
          </div>`;
        }).join('')
      : '<div class="mv3-empty">暂无纪念日，点击上方「添加纪念日」记录重要日子。</div>';

    // 猫猫自述账本
    $('mv3SelfFactsCount').textContent = String(allSelfFacts.length);
    const sfKw = (ui.selfFactQuery || '').trim().toLowerCase();
    const filteredSf = allSelfFacts.filter((s) => !sfKw || `${s.topic_key || ''} ${s.statement || ''}`.toLowerCase().includes(sfKw));
    $('mv3SelfFactsList').innerHTML = filteredSf.length
      ? filteredSf.map((s) => `<div class="mv3-row-card" style="display:flex;flex-direction:column;gap:6px">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="mv3-badge is-violet">${esc(s.topic_key || 'self')}</span>
            <span style="font-size:11px;color:var(--mv3-text-3)">${s.first_said_at ? esc(String(s.first_said_at).slice(0, 10)) : ''}</span>
            <button type="button" class="mv3-btn is-sm is-ghost" style="margin-left:auto" data-mv3-sf-del="${esc(s.fact_id)}">撤回</button>
          </div>
          <div style="font-size:12.5px;color:var(--mv3-text-1);line-height:1.52">${esc(s.statement)}</div>
        </div>`).join('')
      : '<div class="mv3-empty">暂无匹配的角色自述记录。</div>';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 面板 5：诊断与运维渲染
  // ══════════════════════════════════════════════════════════════════════════
  function renderCandidateRowHtml(c) {
    const sm = TRACE_STATUS_META[c.status] || { text: c.status || '未知', cls: '' };
    const isHit = c.status === 'SELECTED';
    return `<div class="mv3-cand-row${isHit ? ' is-hit' : ''}">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="mv3-badge ${sm.cls}">${esc(sm.text)}</span>
        ${c.tier ? `<span class="mv3-badge ${tierBadgeClass(c.tier)}">${esc(c.tier)}</span>` : ''}
        <strong style="font-size:12px;color:var(--mv3-text-1);flex:1;min-width:120px">${esc(c.title || c.id || '')}</strong>
        ${Number.isFinite(Number(c.hop)) ? `<span class="mv3-badge">${c.hop}跳</span>` : ''}
      </div>
      <div class="mv3-score-pills">
        ${c.C !== undefined ? `<span class="mv3-score-pill">证据 C=${Number(c.C).toFixed(3)}</span>` : ''}
        ${c.P !== undefined ? `<span class="mv3-score-pill">排序 P=${Number(c.P).toFixed(4)}</span>` : ''}
        ${c.bm25Rank ? `<span class="mv3-score-pill">BM25 #${c.bm25Rank}</span>` : ''}
        ${c.vecSim ? `<span class="mv3-score-pill">向量 ${Number(c.vecSim).toFixed(3)}</span>` : ''}
        ${c.pprScore ? `<span class="mv3-score-pill">PPR ${Number(c.pprScore).toFixed(3)}</span>` : ''}
        ${c.fadeA !== undefined ? `<span class="mv3-score-pill">鲜活 ${Number(c.fadeA).toFixed(2)}</span>` : ''}
        ${c.cost ? `<span class="mv3-score-pill">${c.cost} tok</span>` : ''}
      </div>
    </div>`;
  }

  function renderRecallTestResult() {
    const box = $('mv3TestRecallResult');
    if (!box) return;
    const res = ui.lastRecallTest;
    if (!res) { box.hidden = true; return; }
    box.hidden = false;
    const cands = Array.isArray(res.candidates) ? res.candidates : [];
    const hots = Array.isArray(res.hotChunks) ? res.hotChunks : [];
    const pms = Array.isArray(res.duePromises) ? res.duePromises : [];
    const sfs = Array.isArray(res.selfFacts) ? res.selfFacts : [];
    box.className = 'mv3-recall-result';
    box.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="mv3-badge is-sky">路由 ${esc(res.routeUsed || '--')}</span>
        <span class="mv3-badge is-mint">耗时 ${res.latencyMs ?? 0}ms</span>
        <span class="mv3-badge">${res.usedTokens || 0} / ${res.budgetTokens || 900} tok</span>
        <span class="mv3-badge is-gold">卡片 ${(res.cards || []).length}</span>
        ${hots.length ? `<span class="mv3-badge is-rose">热区 ${hots.length}</span>` : ''}
        ${pms.length ? `<span class="mv3-badge is-amber">约定 ${pms.length}</span>` : ''}
        ${sfs.length ? `<span class="mv3-badge is-violet">自述 ${sfs.length}</span>` : ''}
      </div>
      ${(res.queryTerms || []).length ? `<div class="mv3-tags-wrap">${res.queryTerms.map((q) => `<span class="mv3-tag-chip">${esc(q)}</span>`).join('')}</div>` : ''}
      <div class="mv3-cand-table">
        ${cands.length ? cands.slice(0, 12).map(renderCandidateRowHtml).join('') : '<div style="font-size:12px;color:var(--mv3-text-3)">无候选卡片参与打分（可能命中闲聊快速通道或无匹配词）。</div>'}
      </div>
    `;
  }

  function renderOpsPanel(core) {
    const snap = core.state.snapshot || {};
    const eh = snap.engineHealth;
    const ls = snap.ledgersSummary || {};

    // 同步白盒测试作用域下拉框
    const scopeSel = $('mv3TestRecallScope');
    if (scopeSel && Array.isArray(snap.scopes)) {
      const cur = scopeSel.value || 'owner_private';
      scopeSel.innerHTML = snap.scopes.map((sc) => `<option value="${esc(sc)}">${esc(scopeLabel(sc))}</option>`).join('');
      if (snap.scopes.includes(cur)) scopeSel.value = cur;
    }

    if (eh) {
      const corrupt = Array.isArray(eh.corruptFiles) ? eh.corruptFiles : [];
      const circuitOpen = Boolean(eh.embeddingCircuit?.open);
      $('mv3EngineHealthBox').innerHTML = `
        <div class="mv3-health-tile">
          <span class="mv3-hl-label">FTS5 索引 / 运行时</span>
          <span class="mv3-hl-val" style="color:${eh.fts5Ok ? 'var(--mv3-mint)' : 'var(--mv3-red)'}">${eh.fts5Ok ? '健康正常' : '异常'} · Node ${esc(eh.nodeVersion || '')}</span>
        </div>
        <div class="mv3-health-tile">
          <span class="mv3-hl-label">损坏隔离文件</span>
          <span class="mv3-hl-val" style="color:${corrupt.length ? 'var(--mv3-amber)' : 'var(--mv3-mint)'}">${corrupt.length} 个</span>
        </div>
        <div class="mv3-health-tile">
          <span class="mv3-hl-label">外网向量熔断器</span>
          <span class="mv3-hl-val" style="color:${circuitOpen ? 'var(--mv3-amber)' : 'var(--mv3-mint)'}">${circuitOpen ? '已熔断（自动降级 BM25）' : '通路正常'}</span>
        </div>
        <div class="mv3-health-tile">
          <span class="mv3-hl-label">账本与手账计数</span>
          <span class="mv3-hl-val">自述 ${ls.selfFactsCount || 0} · 约定 ${ls.openPromisesCount || 0} · 日记 ${ls.diariesCount || 0}</span>
        </div>
        <div class="mv3-health-tile" style="grid-column:1 / -1">
          <span class="mv3-hl-label">纯文本唯一真源目录</span>
          <span class="mv3-hl-val" style="font-size:11.5px;font-family:ui-monospace,Consolas,monospace;color:var(--mv3-sky)">${esc(snap.storageDir || '')}</span>
        </div>
      `;

      const corruptBox = $('mv3CorruptFilesBox');
      if (corruptBox) {
        if (corrupt.length) {
          corruptBox.hidden = false;
          corruptBox.innerHTML = `<div class="mv3-row-card" style="margin-bottom:10px;border-color:var(--mv3-amber-bd);background:var(--mv3-amber-bg)">
            <div style="font-size:12px;font-weight:620;color:var(--mv3-amber);margin-bottom:6px">已隔离损坏文件（不影响正常索引重建）</div>
            ${corrupt.slice(0, 6).map((f) => `<div style="font-size:11px;color:var(--mv3-text-2);margin-top:3px;word-break:break-all">• ${esc(f.file_path)}：${esc(f.error_msg || f.error || '')}</div>`).join('')}
          </div>`;
        } else {
          corruptBox.hidden = true;
        }
      }
    }

    renderRecallTestResult();

    // 近期召回 Trace
    const traces = Array.isArray(core.state.traces) ? core.state.traces : [];
    const tKw = (ui.traceQuery || '').trim().toLowerCase();
    const filteredTraces = traces.filter((t) => !tKw || `${t.query_text || ''} ${t.route_used || ''} ${t.scope || ''}`.toLowerCase().includes(tKw));
    const tc = $('mv3TracesCount');
    if (tc) tc.textContent = `${filteredTraces.length} 轮`;

    $('mv3TracesList').innerHTML = filteredTraces.length
      ? filteredTraces.slice(0, 40).map((t) => {
          const cands = Array.isArray(t.candidates) ? t.candidates : [];
          const hits = cands.filter((c) => c.status === 'SELECTED').length;
          return `<details class="mv3-trace-details">
            <summary>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="mv3-badge is-sky">${esc(t.route_used || '--')}</span>
                <span class="mv3-badge">${esc(scopeLabel(t.scope))}</span>
                <span class="mv3-badge ${hits ? 'is-mint' : ''}">入选 ${hits}/${cands.length}</span>
                <span style="margin-left:auto;font-size:11px;color:var(--mv3-text-3);font-variant-numeric:tabular-nums">${t.latency_ms ?? 0}ms · ${t.used_tokens || 0}/${t.budget_tokens || 0} tok</span>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <strong style="font-size:12.5px;color:var(--mv3-text-1)">${esc(t.query_text || '(闲聊快速跳过)')}</strong>
                <span style="font-size:11px;color:var(--mv3-text-3);white-space:nowrap">${formatShortTime(t.created_at_ms)}</span>
              </div>
            </summary>
            <div class="mv3-trace-expand">
              ${(t.query_tokens || []).length ? `<div class="mv3-tags-wrap">${t.query_tokens.map((tok) => `<span class="mv3-tag-chip">${esc(tok)}</span>`).join('')}</div>` : ''}
              <div class="mv3-cand-table">
                ${cands.length ? cands.map(renderCandidateRowHtml).join('') : '<div style="font-size:11.5px;color:var(--mv3-text-3)">无候选注入记录</div>'}
              </div>
            </div>
          </details>`;
        }).join('')
      : '<div class="mv3-empty">暂无白盒召回诊断记录。</div>';

    // WAL 可回滚蒸馏批次（支持展开单条操作 + 单条回滚 + 整批回滚）
    const batches = Array.isArray(core.state.batches) ? core.state.batches : [];
    const bc = $('mv3BatchesCount');
    if (bc) bc.textContent = `${batches.length} 批`;
    $('mv3DistillBatchesList').innerHTML = batches.length
      ? batches.map((b) => {
          const ops = Array.isArray(b.ops) ? b.ops : [];
          const canRollback = b.status === 'completed' || b.status === 'partial_rollback';
          const statusCls = b.status === 'completed' ? 'is-mint' : (b.status === 'rolled_back' ? 'is-sky' : (b.status === 'failed' ? 'is-red' : 'is-amber'));
          return `<details class="mv3-trace-details">
            <summary>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="mv3-badge ${statusCls}">${esc(b.status)}</span>
                <strong style="font-size:12px;font-family:ui-monospace,Consolas,monospace">${esc(b.batch_id)}</strong>
                <span style="margin-left:auto;font-size:11px;color:var(--mv3-text-3)">${formatDateTime(b.started_at_ms)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--mv3-text-2)">
                <span>沉降 ${b.demoted_count || 0} · 退役 ${b.retired_count || 0} · 敏感 ${b.privacy_fixed || 0} · 操作 ${ops.length} 条</span>
                ${canRollback && ops.some((o) => !o.reverted) ? `<button type="button" class="mv3-btn is-sm is-gold" style="margin-left:auto" data-mv3-rb-batch="${esc(b.batch_id)}">整批回滚</button>` : ''}
              </div>
            </summary>
            <div class="mv3-trace-expand">
              ${ops.length ? ops.map((op) => `<div class="mv3-op-item">
                <div style="flex:1;min-width:0">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span class="mv3-badge">${esc(OP_KIND_LABELS[op.op_kind] || op.op_kind)}</span>
                    <strong style="color:var(--mv3-text-1)">${esc(op.title_snapshot || op.card_id)}</strong>
                    ${op.reverted ? '<span class="mv3-badge is-sky">已回滚</span>' : ''}
                  </div>
                  <div style="font-size:11px;color:var(--mv3-text-3);margin-top:3px">${esc(op.detail_text || '')}</div>
                </div>
                ${!op.reverted ? `<button type="button" class="mv3-btn is-sm" data-mv3-rb-op="${esc(op.op_id)}">回滚此条</button>` : ''}
              </div>`).join('') : '<div style="font-size:11.5px;color:var(--mv3-text-3)">该批次未变更卡片文件。</div>'}
            </div>
          </details>`;
        }).join('')
      : '<div class="mv3-empty">暂无蒸馏批次记录，点击上方「模拟演练」可无损预览。</div>';

    // 防复学墓碑（修复 tokens_json 解析，彻底解决此前空白行 Bug）
    const tombs = Array.isArray(core.state.tombstones) ? core.state.tombstones : [];
    $('mv3TombCount').textContent = `${tombs.length} 条`;
    $('mv3TombstonesList').innerHTML = tombs.length
      ? tombs.map((t) => {
          const toks = parseTombstoneTokens(t);
          const reasonLabel = TOMB_REASON_LABELS[t.reason] || t.reason || '已封印';
          return `<div class="mv3-row-card" style="display:flex;flex-direction:column;gap:7px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="mv3-badge is-red">${esc(reasonLabel)}</span>
              <span class="mv3-badge">${esc(scopeLabel(t.scope))}</span>
              <span style="font-size:11px;color:var(--mv3-text-3);font-variant-numeric:tabular-nums">${formatDateTime(t.created_at_ms)}</span>
              <button type="button" class="mv3-btn is-sm is-ghost" style="margin-left:auto" data-mv3-tomb-del="${esc(t.tomb_id)}">解封</button>
            </div>
            <div class="mv3-tags-wrap">
              ${toks.length
                ? toks.slice(0, 12).map((tk) => `<span class="mv3-tag-chip">${esc(tk)}</span>`).join('')
                : `<span class="mv3-tag-chip" style="font-family:ui-monospace,Consolas,monospace">#${esc(String(t.text_hash || '').slice(0, 14))}</span>`}
            </div>
          </div>`;
        }).join('')
      : '<div class="mv3-empty">暂无防复学墓碑。</div>';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 统一按钮加载态辅助 & 四面板事件绑定
  // ══════════════════════════════════════════════════════════════════════════
  async function withBtnLoading(btn, fn) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.classList.add('is-loading');
    try {
      await fn();
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-loading');
    }
  }

  async function handleRollbackResult(core, r, retryBodyFn) {
    if (r?.ok) {
      const cnt = r.restoredCount !== undefined ? `已回滚 ${r.restoredCount} 条操作` : '已成功回滚该条蒸馏操作';
      core.toast(cnt);
      await core.refreshAll();
      return;
    }
    const hasConflict = Boolean(r?.conflict || (Array.isArray(r?.conflicts) && r.conflicts.length > 0));
    if (hasConflict) {
      core.openModal({
        title: '检测到手工编辑冲突（SHA-256 保护）',
        size: 'sm',
        bodyHtml: `<div class="mv3-warn-box">${esc(r?.error || `有 ${(r.conflicts || []).length} 张卡片在蒸馏后被手工修改过，默认已保护跳过。`)}<br><br>是否强制用蒸馏前快照覆盖当前文件？</div>`,
        confirmText: '强制覆盖回滚',
        confirmClass: 'is-danger',
        onConfirm: async () => {
          const r2 = await retryBodyFn();
          core.toast(r2?.ok ? '已强制回滚并重建索引' : `强制回滚失败：${r2?.error || ''}`);
          await core.refreshAll();
          return true;
        },
      });
    } else {
      core.toast(`回滚失败：${r?.error || '未知错误'}`);
    }
  }

  function bindPanelEvents(core) {
    const sec = $('section-memory-v3-center');
    if (!sec) return;

    // ── 面板 2：今日记忆事件 ──
    $('mv3TimelineSearchInput')?.addEventListener('input', (ev) => {
      core.state.timelineQuery = ev.target.value || '';
      renderTodayPanel(core);
    });
    $('mv3TimelineSearchClear')?.addEventListener('click', () => {
      core.state.timelineQuery = '';
      const inp = $('mv3TimelineSearchInput');
      if (inp) inp.value = '';
      renderTodayPanel(core);
    });
    $('mv3TimelineRoleSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-tl-role]');
      if (!btn) return;
      core.state.timelineRoleFilter = btn.dataset.mv3TlRole || 'all';
      $('mv3TimelineRoleSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderTodayPanel(core);
    });
    $('mv3TimelineOrderBtn')?.addEventListener('click', () => {
      ui.timelineDesc = !ui.timelineDesc;
      renderTodayPanel(core);
    });
    $('mv3NewDiaryBtn')?.addEventListener('click', () => openDiaryModal(core, null));
    $('mv3GenDiaryBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/diaries', { method: 'POST', body: { action: 'auto_today' } });
      core.toast(r?.created ? '已生成今日一句话手账' : (r?.reason || '今日手账已最新'));
      await core.refreshAll();
    }));
    $('mv3GenWeeklyBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/diaries', { method: 'POST', body: { action: 'weekly_digest' } });
      core.toast(r?.ok ? `本周周结完成，摘录 ${(r.promotedIds || []).length} 条真实经历进 L1` : `周结失败：${r?.error || ''}`);
      await core.refreshAll();
    }));

    // ── 面板 3：长期与 L0 事件 ──
    $('mv3L0TargetSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-l0]');
      if (!btn) return;
      const next = btn.dataset.mv3L0 || 'private';
      if (next === ui.l0Target) return;
      ui.l0Target = next;
      ui.l0Dirty = false;
      $('mv3L0TargetSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      const msg = $('mv3L0Msg');
      if (msg) msg.textContent = '';
      renderLongtermPanel(core);
    });
    $('mv3L0Editor')?.addEventListener('input', () => {
      ui.l0Dirty = true;
      syncL0Meter();
    });
    $('mv3L0Editor')?.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        $('mv3SaveL0Btn')?.click();
      }
    });
    $('mv3SaveL0Btn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const target = ui.l0Target === 'active_summary' ? 'activeSummary' : ui.l0Target;
      const r = await core.req(`/api/memory-v3/l0/${encodeURIComponent(target)}`, {
        method: 'PUT',
        body: { content: $('mv3L0Editor').value },
      });
      const msg = $('mv3L0Msg');
      if (r?.ok) {
        ui.l0Dirty = false;
        syncL0Meter();
        if (msg) { msg.textContent = `已落盘保存至纯文本真源（约 ${r.tokens} tok）`; msg.style.color = 'var(--mv3-mint)'; }
        core.toast(`L0 真源已保存（约 ${r.tokens} tok）`);
        await core.refreshAll();
      } else {
        if (msg) { msg.textContent = r?.error || '保存失败'; msg.style.color = 'var(--mv3-red)'; }
        core.toast(r?.error || '保存失败');
      }
    }));
    $('mv3ApprovalTabSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-app-tab]');
      if (!btn) return;
      ui.approvalTab = btn.dataset.mv3AppTab || 'l0cand';
      $('mv3ApprovalTabSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderLongtermPanel(core);
    });
    $('mv3CardFilterInput')?.addEventListener('input', () => renderLongtermPanel(core));
    $('mv3CardSortSelect')?.addEventListener('change', (ev) => {
      ui.cardSort = ev.target.value || 'recent';
      renderLongtermPanel(core);
    });
    $('mv3CardTierSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-card-filter]');
      if (!btn) return;
      ui.cardTierFilter = btn.dataset.mv3CardFilter || 'all';
      $('mv3CardTierSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderLongtermPanel(core);
    });
    $('mv3OpenCreateCardBtn')?.addEventListener('click', () => openCardModal(core, null));
    $('mv3ToggleSelectModeBtn')?.addEventListener('click', () => {
      ui.selectMode = !ui.selectMode;
      if (!ui.selectMode) ui.selectedCardIds.clear();
      renderLongtermPanel(core);
    });
    $('mv3BatchSelectAllBtn')?.addEventListener('click', () => {
      sec.querySelectorAll('#mv3CardsList [data-mv3-card-check]').forEach((cb) => {
        ui.selectedCardIds.add(cb.dataset.mv3CardCheck);
      });
      renderLongtermPanel(core);
    });
    $('mv3BatchClearBtn')?.addEventListener('click', () => {
      ui.selectedCardIds.clear();
      ui.selectMode = false;
      renderLongtermPanel(core);
    });

    // ── 面板 4：人物与账本事件 ──
    $('mv3PeopleChannelSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-ch]');
      if (!btn) return;
      core.state.peopleChannelFilter = btn.dataset.mv3Ch || 'all';
      $('mv3PeopleChannelSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderPeoplePanel(core);
    });
    $('mv3ProfileFilterInput')?.addEventListener('input', () => renderPeoplePanel(core));
    $('mv3NewProfileBtn')?.addEventListener('click', () => openProfileModal(core, null));
    $('mv3PromiseStatusSeg')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('[data-mv3-pm-st]');
      if (!btn) return;
      ui.promiseStatusFilter = btn.dataset.mv3PmSt || 'open';
      $('mv3PromiseStatusSeg').querySelectorAll('.mv3-ios-seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderPeoplePanel(core);
    });
    $('mv3AddPromiseBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const subject = $('mv3NewPromiseInput')?.value.trim() || '';
      if (!subject) { core.toast('请先输入约定内容'); return; }
      const promisor = $('mv3NewPromiseActor')?.value || 'mutual';
      const dueStr = $('mv3NewPromiseDue')?.value || '';
      const r = await core.req('/api/memory-v3/ledgers/promise', {
        method: 'POST',
        body: {
          action: 'add',
          scope: 'owner_private',
          promisor,
          subject,
          dueAt: dueStr ? `${dueStr}T20:00:00+08:00` : null,
        },
      });
      if (!r?.ok) { core.toast(`添加失败：${r?.error || ''}`); return; }
      $('mv3NewPromiseInput').value = '';
      if ($('mv3NewPromiseDue')) $('mv3NewPromiseDue').value = '';
      core.toast('已记录未了约定');
      await core.refreshAll();
    }));
    $('mv3OpenAddDayBtn')?.addEventListener('click', () => openAddSpecialDayModal(core));
    $('mv3SelfFactFilterInput')?.addEventListener('input', (ev) => {
      ui.selfFactQuery = ev.target.value || '';
      renderPeoplePanel(core);
    });

    // ── 面板 5：诊断与运维事件 ──
    const runRecallTest = async (btn) => {
      const q = $('mv3TestRecallQuery')?.value.trim() || '';
      if (!q) { core.toast('请先输入测试查询词'); return; }
      await withBtnLoading(btn, async () => {
        const scope = $('mv3TestRecallScope')?.value || 'owner_private';
        const budgetTokens = Number($('mv3TestRecallBudget')?.value || 900);
        const includeSuperseded = Boolean($('mv3TestRecallSuperseded')?.checked);
        const r = await core.req('/api/memory-v3/recall/test', {
          method: 'POST',
          body: { scope, query: q, budgetTokens, includeSuperseded },
        });
        if (!r?.ok) { core.toast(`试查失败：${r?.error || ''}`); return; }
        ui.lastRecallTest = r.result || r;
        renderRecallTestResult();
        await core.refreshAll();
      });
    };
    $('mv3TestRecallBtn')?.addEventListener('click', (ev) => void runRecallTest(ev.currentTarget));
    $('mv3TestRecallQuery')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') void runRecallTest($('mv3TestRecallBtn'));
    });
    $('mv3TraceFilterInput')?.addEventListener('input', (ev) => {
      ui.traceQuery = ev.target.value || '';
      renderOpsPanel(core);
    });
    $('mv3RebuildEdgesBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/engine/rebuild-edges', { method: 'POST', body: {} });
      const msg = $('mv3OpsMsg');
      if (msg) {
        msg.textContent = r?.ok ? `已重建 ${r.totalEdges} 条记忆关联边（耗时 ${r.elapsedMs}ms）` : `关联边重建失败：${r?.error || ''}`;
        msg.style.color = r?.ok ? 'var(--mv3-mint)' : 'var(--mv3-red)';
      }
      core.toast(r?.ok ? `已重建 ${r.totalEdges} 条记忆关联边` : '关联边重建失败');
      await core.refreshAll();
    }));
    $('mv3RebuildShadowBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/engine/rebuild-index', { method: 'POST', body: {} });
      const st = r?.stats || r || {};
      const msg = $('mv3OpsMsg');
      if (msg) {
        msg.textContent = r?.ok ? `纯文本无损重建完成：卡片 ${st.cards}、档案 ${st.profiles}、日记 ${st.diaries}（${st.elapsedMs}ms）` : `重建失败：${r?.error || ''}`;
        msg.style.color = r?.ok ? 'var(--mv3-mint)' : 'var(--mv3-red)';
      }
      core.toast(r?.ok ? `影子索引重建完成（${st.elapsedMs}ms）` : '重建失败');
      await core.refreshAll();
    }));
    $('mv3DistillDryRunBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/distill/run', { method: 'POST', body: { dryRun: true } });
      if (!r?.ok) { core.toast(`演练失败：${r?.error || ''}`); return; }
      openDryRunModal(core, r.result || r);
    }));
    $('mv3DistillRunOpsBtn')?.addEventListener('click', (ev) => withBtnLoading(ev.currentTarget, async () => {
      const r = await core.req('/api/memory-v3/distill/run', { method: 'POST', body: {} });
      const res = r?.result || r || {};
      core.toast(r?.ok ? `整理完成：沉降 ${res.demotedCount || 0}、退役 ${res.retiredCount || 0}、晋升建议 ${res.promoSuggested || 0}` : `整理失败：${r?.error || ''}`);
      await core.refreshAll();
    }));

    // ── 统一委托处理（复选框 + 所有按钮动作） ──
    sec.addEventListener('change', (ev) => {
      const cb = ev.target.closest?.('[data-mv3-card-check]');
      if (!cb) return;
      const id = cb.dataset.mv3CardCheck;
      if (cb.checked) ui.selectedCardIds.add(id);
      else ui.selectedCardIds.delete(id);
      renderLongtermPanel(core);
    });

    sec.addEventListener('click', async (ev) => {
      // 阻止点击人物卡片内小按钮时触发打开详情弹窗
      const affBtn = ev.target.closest?.('[data-mv3-aff-delta]');
      if (affBtn) {
        ev.stopPropagation();
        const cur = core.state.profiles.find((p) => p.scope === affBtn.dataset.mv3AffScope && p.uin === affBtn.dataset.mv3AffUin);
        const nextScore = (Number(cur?.affection_score) || 0) + Number(affBtn.dataset.mv3AffDelta);
        await core.req('/api/memory-v3/profiles', {
          method: 'POST',
          body: { action: 'affection', scope: affBtn.dataset.mv3AffScope, uin: affBtn.dataset.mv3AffUin, score: nextScore, reason: '控制台快捷微调' },
        });
        await core.refreshAll();
        return;
      }

      const t = ev.target.closest?.(
        '[data-mv3-tl-save],[data-mv3-hot-expand],[data-mv3-hot-edit-promote],[data-mv3-promote],[data-mv3-edit-diary],'
        + '[data-mv3-l0-approve],[data-mv3-l0-edit-approve],[data-mv3-l0-reject],[data-mv3-promo-accept],[data-mv3-promo-reject],'
        + '[data-mv3-batch-vis],[data-mv3-focus-card],[data-mv3-edit-card],[data-mv3-restore-card],[data-mv3-del-card],'
        + '[data-mv3-open-profile],[data-mv3-pm-done],[data-mv3-pm-cancel],[data-mv3-day-del],[data-mv3-sf-del],'
        + '[data-mv3-rb-batch],[data-mv3-rb-op],[data-mv3-tomb-del]',
      );
      if (!t) return;

      if (t.dataset.mv3TlSave !== undefined) {
        const text = t.dataset.mv3TlText || '';
        const spk = t.dataset.mv3TlSpk || '';
        openCardModal(core, null, {
          title: clipText(text.replace(/^\[群:[^\]]+\]\s*/, ''), 40),
          body: spk ? `${spk}：${text}` : text,
          tier: 'L1',
          kind: 'narrative',
          tags: '今日收录',
        });
      } else if (t.dataset.mv3HotExpand) {
        const id = t.dataset.mv3HotExpand;
        if (ui.expandedHotIds.has(id)) ui.expandedHotIds.delete(id);
        else ui.expandedHotIds.add(id);
        renderTodayPanel(core);
      } else if (t.dataset.mv3HotEditPromote) {
        const chunk = (core.state.snapshot?.hotChunks || []).find((h) => h.chunk_id === t.dataset.mv3HotEditPromote);
        if (chunk) openPromoteHotModal(core, chunk);
      } else if (t.dataset.mv3Promote) {
        await withBtnLoading(t, async () => {
          const r = await core.req(`/api/memory-v3/hot/${encodeURIComponent(t.dataset.mv3Promote)}/promote`, { method: 'POST', body: {} });
          core.toast(r?.ok ? '已将今日热区转正为 L1 长期记忆' : `转正失败：${r?.error || ''}`);
          await core.refreshAll();
        });
      } else if (t.dataset.mv3EditDiary) {
        const d = (core.state.diaries || []).find((x) => x.date_str === t.dataset.mv3EditDiary);
        if (d) openDiaryModal(core, d);
      } else if (t.dataset.mv3L0Approve) {
        await core.req('/api/memory-v3/l0/candidates/decide', { method: 'POST', body: { factKey: t.dataset.mv3L0Approve, action: 'approve' } });
        core.toast('已批准写入 L0 核心');
        await core.refreshAll();
      } else if (t.dataset.mv3L0EditApprove) {
        const c = (core.state.snapshot?.l0Candidates || []).find((x) => x.fact_key === t.dataset.mv3L0EditApprove);
        if (c) openL0CandidateModal(core, c);
      } else if (t.dataset.mv3L0Reject) {
        await core.req('/api/memory-v3/l0/candidates/decide', { method: 'POST', body: { factKey: t.dataset.mv3L0Reject, action: 'reject' } });
        core.toast('已驳回该 L0 候选');
        await core.refreshAll();
      } else if (t.dataset.mv3PromoAccept) {
        const r = await core.req(`/api/memory-v3/distill/promotions/${encodeURIComponent(t.dataset.mv3PromoAccept)}/decide`, { method: 'POST', body: { accept: true } });
        core.toast(r?.ok ? '已采纳并晋升为 L1 活跃记忆' : `晋升失败：${r?.error || ''}`);
        await core.refreshAll();
      } else if (t.dataset.mv3PromoReject) {
        await core.req(`/api/memory-v3/distill/promotions/${encodeURIComponent(t.dataset.mv3PromoReject)}/decide`, { method: 'POST', body: { accept: false } });
        core.toast('已忽略该晋升建议');
        await core.refreshAll();
      } else if (t.dataset.mv3BatchVis) {
        const ids = Array.from(ui.selectedCardIds);
        if (!ids.length) { core.toast('请先勾选要调整的记忆卡片'); return; }
        const vis = t.dataset.mv3BatchVis;
        const runPatch = async (confirmHighRisk = false) => {
          const r = await core.req('/api/memory-v3/cards/visibility', {
            method: 'PATCH',
            body: { ids, visibility: vis, confirmHighRisk },
          });
          if (r?.ok) {
            core.toast(`已批量更新 ${(r.updated || []).length} 张卡片可见性`);
            ui.selectedCardIds.clear();
            ui.selectMode = false;
            await core.refreshAll();
            return;
          }
          const needConfirm = (r?.rejected || []).some((x) => x.code === 'CONFIRM_HIGH_RISK_REQUIRED');
          if (needConfirm && !confirmHighRisk) {
            core.openModal({
              title: '高风险跨平台可见性确认',
              size: 'sm',
              bodyHtml: '<div class="mv3-warn-box">所选卡片包含「主人私聊」记忆。设为 <b>全局可见</b> 后可能在其他场景中被检索，群聊卡仍受物理防提权矩阵禁止跨群扩散。<br><br>确定继续吗？</div>',
              confirmText: '确认设为全局',
              confirmClass: 'is-danger',
              onConfirm: async () => { await runPatch(true); return true; },
            });
          } else {
            const firstErr = r?.rejected?.[0]?.error || r?.error || '部分卡片受防提权策略拦截';
            core.toast(`部分失败：${firstErr}`);
            await core.refreshAll();
          }
        };
        await runPatch(false);
      } else if (t.dataset.mv3FocusCard) {
        core.setMv3MainTab('starmap', { animate: true });
        setTimeout(() => core.focusNode(t.dataset.mv3FocusCard), 120);
      } else if (t.dataset.mv3EditCard) {
        const c = (core.state.snapshot?.cards || []).find((x) => x.id === t.dataset.mv3EditCard);
        if (c) openCardModal(core, c);
      } else if (t.dataset.mv3RestoreCard) {
        const r = await core.req(`/api/memory-v3/cards/${encodeURIComponent(t.dataset.mv3RestoreCard)}/restore`, { method: 'POST', body: {} });
        core.toast(r?.ok ? '已唤醒恢复为活跃记忆' : `恢复失败：${r?.error || ''}`);
        await core.refreshAll();
      } else if (t.dataset.mv3DelCard) {
        const c = (core.state.snapshot?.cards || []).find((x) => x.id === t.dataset.mv3DelCard);
        if (c) openDeleteCardModal(core, c);
      } else if (t.dataset.mv3OpenProfile) {
        const sepIdx = t.dataset.mv3OpenProfile.lastIndexOf('::');
        const sc = t.dataset.mv3OpenProfile.slice(0, sepIdx);
        const uin = t.dataset.mv3OpenProfile.slice(sepIdx + 2);
        const prof = core.state.profiles.find((p) => p.scope === sc && String(p.uin) === uin);
        if (prof) openProfileModal(core, prof);
      } else if (t.dataset.mv3PmDone) {
        const pm = (core.state.ledgers?.promises || []).find((p) => p.promise_id === t.dataset.mv3PmDone);
        if (pm) openFulfillPromiseModal(core, pm);
      } else if (t.dataset.mv3PmCancel) {
        const pmId = t.dataset.mv3PmCancel;
        core.openModal({
          title: '取消这条约定',
          size: 'sm',
          bodyHtml: '<div class="mv3-info-box">取消后将移出待履约提醒列表，可在「全部」筛选中回看记录。</div>',
          confirmText: '确认取消',
          confirmClass: 'is-danger',
          onConfirm: async () => {
            await core.req('/api/memory-v3/ledgers/promise', { method: 'POST', body: { action: 'cancel', id: pmId } });
            core.toast('已取消约定');
            await core.refreshAll();
            return true;
          },
        });
      } else if (t.dataset.mv3DayDel) {
        const dayId = t.dataset.mv3DayDel;
        const dayTitle = t.dataset.mv3DayTitle || '该纪念日';
        core.openModal({
          title: '删除纪念日',
          size: 'sm',
          bodyHtml: `<div class="mv3-warn-box">确定从账本中删除「<b>${esc(dayTitle)}</b>」吗？</div>`,
          confirmText: '确认删除',
          confirmClass: 'is-danger',
          onConfirm: async () => {
            await core.req('/api/memory-v3/ledgers/special-day', { method: 'POST', body: { action: 'delete', id: dayId } });
            core.toast('已删除纪念日');
            await core.refreshAll();
            return true;
          },
        });
      } else if (t.dataset.mv3SfDel) {
        await core.req('/api/memory-v3/ledgers/self-fact', { method: 'POST', body: { action: 'delete', id: t.dataset.mv3SfDel } });
        core.toast('已撤回该条角色自述');
        await core.refreshAll();
      } else if (t.dataset.mv3RbBatch) {
        ev.preventDefault();
        ev.stopPropagation();
        const bid = t.dataset.mv3RbBatch;
        const r = await core.req(`/api/memory-v3/distill/batches/${encodeURIComponent(bid)}/rollback`, { method: 'POST', body: {} });
        await handleRollbackResult(core, r, () => core.req(`/api/memory-v3/distill/batches/${encodeURIComponent(bid)}/rollback`, { method: 'POST', body: { force: true } }));
      } else if (t.dataset.mv3RbOp) {
        const oid = t.dataset.mv3RbOp;
        const r = await core.req(`/api/memory-v3/distill/ops/${encodeURIComponent(oid)}/rollback`, { method: 'POST', body: {} });
        await handleRollbackResult(core, r, () => core.req(`/api/memory-v3/distill/ops/${encodeURIComponent(oid)}/rollback`, { method: 'POST', body: { force: true } }));
      } else if (t.dataset.mv3TombDel) {
        await core.req(`/api/memory-v3/tombstones/${encodeURIComponent(t.dataset.mv3TombDel)}`, { method: 'DELETE' });
        core.toast('已解除防复学墓碑封印');
        await core.refreshAll();
      }
    });
  }

    const __panels = {
      renderTodayPanel,
      renderLongtermPanel,
      renderPeoplePanel,
      renderOpsPanel,
      bindPanelEvents,
      openCardModal,
      openDeleteCardModal,
      openPromoteHotModal,
    };
    globalScope.__MV3_PANELS__ = __panels;
    return __panels;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/memory-v3-panels', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
