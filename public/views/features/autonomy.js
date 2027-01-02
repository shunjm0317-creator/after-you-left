// ── 「自驱中心 v3.0」4 工作区交互控制器 (public/views/autonomy.js) ──────────────
(function initAutonomyCenterViewV3() {
  'use strict';

  const ns = (window.__AYL_AUTONOMY__ = window.__AYL_AUTONOMY__ || {});
  const store = ns.store;
  const sse = ns.sse;

  let bound = false;
  let activeTab = 'dashboard';
  let auditFilter = 'all';
  let lastSnapshot = null;
  let tickTimer = null;
  let fallbackPollTimer = null;
  let cachedAuxAgyModels = [];
  let lastSemAuxConfig = null;

  const FALLBACK_AUX_AGY_MODELS = [
    { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low · 轻量推荐)' },
    { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
    { id: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-carbon-low', name: 'Gemini 4 Carbon (Low)' },
    { id: 'gemini-4-carbon-medium', name: 'Gemini 4 Carbon (Medium)' },
    { id: 'claude-sonnet-5-5-low', name: 'Claude Sonnet 5.5 (Low)' },
    { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
  ];

  const TIER_CYCLE = ['high', 'medium', 'low', 'quiet', 'sleep'];
  const TIER_META = {
    high: { label: '粘人', cls: 'is-tier-high' },
    medium: { label: '舒适', cls: 'is-tier-medium' },
    low: { label: '佛系', cls: 'is-tier-low' },
    quiet: { label: '轻扰', cls: 'is-tier-quiet' },
    sleep: { label: '休眠', cls: 'is-tier-sleep' },
  };
  const LANE_LABELS = {
    private: '私聊主动',
    scene_expectation: '场景期望查岗',
    ncm_passive: '网易云被动',
    group: '群聊主动',
    surf: '后台冲浪',
  };
  const NOTEBOOK_STATUS_META = {
    noted: { label: '记账中', cls: 'pill y' },
    escalated: { label: '已升级', cls: 'pill r' },
    addressed: { label: '已摊牌', cls: 'pill b' },
    resolved: { label: '已消气', cls: 'pill g' },
    expired: { label: '已过期', cls: 'pill' },
  };
  const DESKTOP_CAT_LABELS = {
    work: '工作中',
    browser_work: '查资料/网页',
    video: '刷视频/娱乐',
    browser_distract: '网页摸鱼',
    game: '打游戏中',
    chat: '社交聊天窗',
    lock: '已锁屏',
    other: '桌面常规',
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function formatBjTime(ts) {
    if (!Number.isFinite(Number(ts)) || Number(ts) <= 0) return '--';
    const d = new Date(Number(ts) + 8 * 3600_000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
  }

  function toast(msg) {
    if (typeof showConsoleToast === 'function') showConsoleToast(msg);
  }

  function setSubTab(tabName) {
    activeTab = tabName || 'dashboard';
    document.querySelectorAll('#acSubTabs [data-ac-tab]').forEach((btn) => {
      const on = btn.dataset.acTab === activeTab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('#section-autonomy-center [data-ac-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.acPanel !== activeTab;
    });
    if (activeTab === 'ecosystem') void fetchNightReflections();
    if (activeTab === 'daily-eco') { void fetchSurfHub(); void refreshInterestSeeds(); }
    if (activeTab === 'ops') void loadSemanticAuxConfig();
    const lifeTarget = activeTab === 'daily-eco' ? 'daily-eco' : (activeTab === 'ecosystem' ? 'thoughts' : 'autonomy');
    document.querySelectorAll('#lifeMainTabs [data-life-tab]').forEach((b) => {
      const on = b.getAttribute('data-life-tab') === lifeTarget;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function updateSidebarBadge(kernel) {
    const badge = document.getElementById('navAutonomyBadge');
    if (!badge || !kernel) return;
    const st = kernel.exclusiveState || 'IDLE';
    if (st === 'KILL') badge.textContent = '急停';
    else if (st === 'PAUSED') badge.textContent = '暂停';
    else if (st === 'SLEEPING') badge.textContent = '休眠';
    else if (st === 'CHATTING') badge.textContent = '对话中';
    else if (String(st).startsWith('DOING:surf:douyin')) badge.textContent = '刷抖音';
    else if (String(st).startsWith('DOING:surf:bili')) badge.textContent = '逛B站';
    else if (String(st).startsWith('DOING:surf:x')) badge.textContent = '刷X';
    else badge.textContent = '待机';
  }

  function renderDirtyBar(st) {
    const bar = document.getElementById('acDirtyBar');
    const badge = document.getElementById('acDirtyBadge');
    const saveBtn = document.getElementById('acSaveAllBtn');
    const verBadge = document.getElementById('acVersionBadge');
    if (verBadge) verBadge.textContent = `配置 v${st.version || 1} · 4am 日界`;
    if (bar) bar.hidden = !st.isDirty;
    if (badge) badge.textContent = `${st.dirtyCount} 项未保存`;
    if (saveBtn) {
      saveBtn.disabled = st.saving;
      saveBtn.textContent = st.saving ? '保存中…' : '保存全部配置';
    }
  }

  function syncBoundInputsFromDraft() {
    const draft = store?.getState?.().draftConfig;
    if (!draft) return;
    document.querySelectorAll('#section-autonomy-center [data-ac-bind]').forEach((inp) => {
      const val = store.getField(inp.dataset.acBind);
      if (val === undefined) return;
      if (inp.type === 'checkbox') inp.checked = Boolean(val);
      else if (document.activeElement !== inp) inp.value = String(val);
    });
    document.querySelectorAll('#section-autonomy-center [data-ac-bind-list]').forEach((inp) => {
      const val = store.getField(inp.dataset.acBindList);
      if (!Array.isArray(val) || document.activeElement === inp) return;
      inp.value = val.join(', ');
    });
    renderRhythmStrip(draft);
  }

  function renderRhythmStrip(cfg) {
    const host = document.getElementById('acRhythmStrip');
    if (!host || !cfg) return;
    clearNode(host);
    const slots = Array.isArray(cfg.slots) ? cfg.slots : [];
    slots.forEach((slot, idx) => {
      const tKey = TIER_META[slot.tier] ? slot.tier : 'medium';
      const meta = TIER_META[tKey];
      const span = Math.max(1, (Number(slot.endHour) || 24) - (Number(slot.startHour) || 0));
      const card = el('button', `ac-rhythm-seg ${meta.cls}`);
      card.type = 'button';
      card.style.flex = String(span);
      card.title = `${slot.name} (${slot.startHour}:00-${slot.endHour}:00)：点击切换档位`;
      card.appendChild(el('span', 'ac-rhythm-name', slot.name || `时段${idx + 1}`));
      card.appendChild(el('strong', 'ac-rhythm-tier', `${meta.label}${tKey === 'sleep' ? '' : ` · ${cfg.tierScalesMin?.[tKey] ?? ''}m`}`));
      card.appendChild(el('span', 'ac-rhythm-time', `${String(slot.startHour).padStart(2, '0')}-${String(slot.endHour).padStart(2, '0')}`));
      card.addEventListener('click', () => {
        const curIdx = TIER_CYCLE.indexOf(tKey);
        const nextTier = TIER_CYCLE[(curIdx + 1) % TIER_CYCLE.length];
        const nextSlots = cfg.slots.map((s, i) => (i === idx ? { ...s, tier: nextTier } : { ...s }));
        store.setField('slots', nextSlots);
        renderRhythmStrip(store.getState().draftConfig);
      });
      host.appendChild(card);
    });
  }

  function renderBorbelyOverlay(hist, curve24h, borbely = null) {
    const curHourInt = Number.isFinite(Number(borbely?.currentHour))
      ? Math.floor(Number(borbely.currentHour))
      : new Date(Date.now() + 8 * 3600_000).getUTCHours();
    const histBox = document.getElementById('acCircHistBars');
    if (histBox) {
      clearNode(histBox);
      const arr = Array.isArray(hist) ? hist : new Array(24).fill(0);
      const maxV = Math.max(1, ...arr);
      arr.forEach((v, h) => {
        const pt = Array.isArray(curve24h) ? curve24h[h] : null;
        const slp = Boolean(pt?.inSleepValley);
        const isNow = h === curHourInt;
        const col = el('div', `mv3-hist-col${slp ? ' is-sleep' : ''}${isNow ? ' is-now' : ''}`);
        col.title = `${String(h).padStart(2, '0')}:00${isNow ? '（当前）' : ''} · 活跃 ${v} 条 · 清醒度 ${pt ? pt.clarity : '--'}${slp ? ' · 睡眠谷底' : ''}`;
        const track = el('div', 'mv3-hist-track');
        const bar = el('div', 'mv3-hist-bar');
        bar.style.height = `${v > 0 ? Math.max(8, Math.round((v / maxV) * 100)) : 0}%`;
        track.appendChild(bar);
        col.appendChild(track);
        col.appendChild(el('span', '', (h % 3 === 0 || isNow) ? String(h).padStart(2, '0') : ''));
        histBox.appendChild(col);
      });
    }

    const svg = document.getElementById('acBorbelySvg');
    if (svg && Array.isArray(curve24h) && curve24h.length === 24) {
      clearNode(svg);
      const nsSvg = 'http://www.w3.org/2000/svg';
      const mkSvg = (tag, attrs = {}) => {
        const n = document.createElementNS(nsSvg, tag);
        for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
        return n;
      };

      // 0) Tessera Daylight 发丝水平参考线（non-scaling-stroke 防宽屏变形）
      for (const yGrid of [18, 46, 74]) {
        svg.appendChild(mkSvg('line', {
          x1: 0,
          y1: yGrid,
          x2: 240,
          y2: yGrid,
          stroke: '#EAECF0',
          'stroke-width': '1',
          'vector-effect': 'non-scaling-stroke',
        }));
      }

      // 1) 睡眠谷底浅灰底纹区间
      curve24h.forEach((p, i) => {
        if (!p?.inSleepValley) return;
        svg.appendChild(mkSvg('rect', {
          x: i * 10,
          y: 0,
          width: 10,
          height: 80,
          fill: 'rgba(148, 163, 184, 0.14)',
        }));
      });

      // 2) 清醒度曲线与柔和填充面积（non-scaling-stroke 防止宽屏拉伸变粗）
      const coords = curve24h.map((p, i) => {
        const x = i * 10 + 5;
        const y = Math.round(74 - Math.min(1.2, Math.max(0, Number(p.clarity) || 0)) * 56);
        return [x, y];
      });
      const pts = coords.map(([x, y]) => `${x},${y}`).join(' ');
      svg.appendChild(mkSvg('polygon', {
        points: `5,76 ${pts} 235,76`,
        fill: 'rgba(139, 92, 246, 0.10)',
      }));
      svg.appendChild(mkSvg('polyline', {
        points: pts,
        fill: 'none',
        stroke: '#8B5CF6',
        'stroke-width': '2',
        'vector-effect': 'non-scaling-stroke',
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }));

      // 3) 当前时刻垂直参考线
      if (curHourInt >= 0 && curHourInt < 24) {
        const nowX = curHourInt * 10 + 5;
        svg.appendChild(mkSvg('line', {
          x1: nowX,
          y1: 2,
          x2: nowX,
          y2: 76,
          stroke: 'rgba(59, 130, 246, 0.72)',
          'stroke-width': '1.25',
          'stroke-dasharray': '3 3',
          'vector-effect': 'non-scaling-stroke',
        }));
      }
    }
  }

  function renderSnapshot(snap) {
    if (!snap || !snap.kernel) return;
    lastSnapshot = snap;
    const k = snap.kernel;
    const p = snap.prediction || {};
    const g = snap.gateStatus || { allowed: true, label: '放行就绪' };
    const ch = snap.channel || {};
    const now = Date.now();

    updateSidebarBadge(k);

    const exPill = document.getElementById('acExclusivePill');
    if (exPill) {
      exPill.textContent = k.exclusiveLabel || '待机';
      exPill.className = k.killSwitch ? 'pill r' : (k.activeActionId ? 'pill g' : 'pill b');
    }
    const concPill = document.getElementById('acConcurrencyPill');
    if (concPill) concPill.textContent = `独占并发 ${k.concurrencyUsed || 0} / 1`;

    const pauseBtn = document.getElementById('acPauseToggleBtn');
    if (pauseBtn) pauseBtn.textContent = snap.config?.paused ? '恢复自驱' : '暂停自驱';
    const ksBtn = document.getElementById('acKillSwitchBtn');
    if (ksBtn) ksBtn.textContent = k.killSwitch ? '解除急停' : '激活急停';

    document.getElementById('acExclusiveLabel').textContent = k.exclusiveLabel || '待机观察中';
    document.getElementById('acExclusiveDetail').textContent = k.exclusiveDetail || '';

    const cdEl = document.getElementById('acNextCountdown');
    const ckEl = document.getElementById('acNextClock');
    if (cdEl) {
      if (p.blocked) cdEl.textContent = g.label || '门卫拦截中';
      else if (p.p25Min != null && p.p75Min != null) {
        cdEl.textContent = `预计 ${p.p25Min}~${p.p75Min} 分（中位 ${p.p50Min} 分）`;
      } else cdEl.textContent = '待计算';
    }
    if (ckEl) {
      const pPct = Math.round((Number(p.pFire) || 0) * 1000) / 10;
      const crossNote = p.crossesSleepBoundary ? ' · 跨入下个休眠时段' : '';
      ckEl.textContent = `本分钟概率 ${pPct}% · 有效尺度 ${p.tEffectiveMin ?? '--'}m · 表达冲动 ${k.drives?.expressUrgePct ?? 0}%${crossNote}`;
    }

    const lamp = document.getElementById('acGateLamp');
    if (lamp) {
      lamp.className = `ac-gate-lamp ${g.allowed ? 'is-pass' : (g.tier === 'tier1' ? 'is-hard' : 'is-soft')}`;
    }
    document.getElementById('acGateText').textContent = g.allowed ? '放行就绪' : (g.label || g.reasonCode);
    document.getElementById('acGateSub').textContent = g.allowed ? 'Tier 1 / 2 / 3 全部通过' : `${g.tier || 'gate'} · ${g.reasonCode || ''}`;

    document.getElementById('acSlotTierPill').textContent = TIER_META[p.tierKey]?.label || p.tierKey || '--';
    document.getElementById('acSlotName').textContent = p.slotName || '当前时段';
    document.getElementById('acBjClock').textContent = `北京时间 ${formatBjTime(now)}`;

    const chanPill = document.getElementById('acChannelPill');
    if (chanPill) {
      const isWx = ch.activePlatform === 'wechat';
      const on = isWx ? ch.wechatOnline : ch.qqOnline;
      chanPill.textContent = `${isWx ? '微信' : 'QQ'}${on ? '在线' : '离线'}`;
      chanPill.className = on ? 'pill g' : 'pill';
    }
    document.getElementById('acUnansweredVal').textContent = `未回 ${ch.unansweredCount || 0} / ${ch.maxUnanswered || 3}`;
    const lastChat = Math.max(Number(ch.lastUserChatAt) || 0, Number(ch.lastAiReplyAt) || 0);
    document.getElementById('acLastChatSub').textContent = lastChat > 0 ? `上次互动 ${formatBjTime(lastChat).slice(0, 5)}（已闲 ${p.tIdleMin ?? 0}m）` : '暂无记录';

    // 四大稳态仪表
    const setBar = (vId, bId, pct, text) => {
      const n = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      const v = document.getElementById(vId);
      const b = document.getElementById(bId);
      if (v) v.textContent = text !== undefined ? text : `${n}%`;
      if (b) b.style.width = `${n}%`;
    };
    setBar('acDriveEnergyVal', 'acDriveEnergyBar', k.drives?.socialEnergyPct ?? 88);
    document.getElementById('acDriveEnergyHint').textContent = `g_energy = ${p.gEnergy ?? '--'} · 安静自动回血`;

    setBar('acDriveClarityVal', 'acDriveClarityBar', k.drives?.clarityPct ?? 80, `${Math.round((Number(p.cCirc) || 0) * 100)}%`);
    document.getElementById('acDriveClarityHint').textContent = `c_circ = ${p.cCirc ?? '--'} · ${snap.borbely?.label || '平稳清醒'}`;

    setBar('acDriveReceptVal', 'acDriveReceptBar', k.drives?.receptivityPct ?? 55, `×${p.mRec ?? 1}`);
    document.getElementById('acDriveReceptHint').textContent = `${p.receptivity?.label || '均衡自然'} · 样本 ${p.receptivity?.sampleCount || 0} 次`;

    const bt = Number(p.bThought) || 1;
    setBar('acDriveThoughtVal', 'acDriveThoughtBar', ((bt - 1) / 1.6) * 100, `${bt.toFixed(2)}×`);
    document.getElementById('acDriveThoughtHint').textContent = `待发 ${k.drives?.pendingThoughts || 0} 条 · 总紧迫度 ${p.totalUrgency ?? 0}`;

    // 多车道进度条
    const lanesHost = document.getElementById('acLanesBars');
    if (lanesHost) {
      clearNode(lanesHost);
      for (const l of (snap.lanes || [])) {
        const cap = Number(l.dailyCap) || 0;
        const used = (Number(l.sentCount) || 0) + (Number(l.inflightCount) || 0);
        const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : Math.min(100, used * 5);
        const card = el('div', 'ac-lane-item');
        const top = el('div', 'ac-drive-top');
        top.appendChild(el('span', '', LANE_LABELS[l.lane] || l.lane));
        top.appendChild(el('strong', '', `${used} / ${cap || '∞'}`));
        card.appendChild(top);
        const meter = el('div', 'ac-meter');
        const fill = el('i', '');
        fill.style.width = `${pct}%`;
        fill.style.background = l.platformCooldownUntil > now ? 'var(--tone-red, #EF4444)' : (l.enabled ? 'var(--tone-blue, #3B82F6)' : 'var(--border-strong, #D0D5DD)');
        meter.appendChild(fill);
        card.appendChild(meter);
        lanesHost.appendChild(card);
      }
    }

    // 动态作息卡（统一接入 24h 最近抓包与当前时刻/今日醒来标记）
    renderCircadian(snap.circadian, snap.borbelyCurve24h, snap.borbely, snap.latestCatch);
    // 买账度热力条
    renderReceptivityHeat(p.receptivityHistory || []);
    // 信箱 / 租约 / 闹钟 / 48h 话头 / 期望本子（含近 24h 已过期留痕） / 审计日志 / 模型分工
    renderNotebook(snap.expectationNotebook || [], snap.desktopWatch || null, snap.config?.sceneExpectation || {}, snap.expectationNotebookRecent || []);
    renderOutbox(snap.outbox || []);
    renderLeases(snap.leases || []);
    renderAlarms(snap.alarms || []);
    renderFollowups(snap.followups || []);
    renderAuditLogs(snap.auditLogs || []);
    renderModelRouting(snap.modelRouting || {});
    if (snap.surfStatus) renderSurfStatus(snap.surfStatus);
  }

  const MEME_TIER_LABELS = { L0: 'L0 隔离', L1_U: 'L1-U 仅理解', L1_E: 'L1-E 仅接梗', L1_P: 'L1-P 可主动玩' };
  const MEME_STATUS_LABELS = { active: '热期', archived_l2: 'L2 冷库', quarantined: '隔离黑名单', candidate: '候选中', rejected: '已跳过' };
  const PLAT_LABELS = { douyin: '抖音', bili: 'B站', x: 'X' };

  function renderSurfStatus(st) {
    if (!st || typeof st !== 'object') return;
    const gPill = document.getElementById('acSurfGlobalCdPill');
    if (gPill) {
      gPill.textContent = st.globalCooldownRemainMin > 0 ? `全局冷却 ${st.globalCooldownRemainMin}m` : `全局就绪 · 冷却 ${st.globalCooldownMin || 40}m`;
      gPill.className = st.globalCooldownRemainMin > 0 ? 'pill y' : 'pill';
    }
    const p = st.platforms || {};
    const bindPlat = (plat, statId, backoffId) => {
      const info = p[plat] || {};
      const statEl = document.getElementById(statId);
      if (statEl) statEl.textContent = `${info.sentToday || 0} / ${info.dailyCap || 3} 轮`;
      const boEl = document.getElementById(backoffId);
      if (!boEl) return;
      const msgs = [];
      if (info.backoffRemainMin > 0) msgs.push(`异常退避中 · 剩 ${info.backoffRemainMin}m`);
      if (plat === 'x' && info.circuitRemainMin > 0) msgs.push(`24h 写熔断 · 剩 ${Math.ceil(info.circuitRemainMin / 60)}h (${info.circuitReason || '异常'})`);
      boEl.hidden = msgs.length === 0;
      boEl.textContent = msgs.join(' ｜ ');
    };
    bindPlat('douyin', 'acSurfDyStat', 'acSurfDyBackoff');
    bindPlat('bili', 'acSurfBlStat', 'acSurfBlBackoff');
    bindPlat('x', 'acSurfXStat', 'acSurfXBackoff');
    const xInfo = p.x || {};
    const likeEl = document.getElementById('acSurfXLikeStat');
    if (likeEl) likeEl.textContent = `${xInfo.likedToday || 0}/${xInfo.dailyLikeCap || 6}`;
    const cmtEl = document.getElementById('acSurfXCommentStat');
    if (cmtEl) cmtEl.textContent = `${xInfo.commentedToday || 0}/${xInfo.dailyCommentCap || 2}`;
    const clearBtn = document.getElementById('acSurfXClearCircuitBtn');
    if (clearBtn) clearBtn.hidden = !(xInfo.circuitRemainMin > 0);
  }

  function renderSurfXDrafts(drafts) {
    const list = Array.isArray(drafts) ? drafts : [];
    const pending = list.filter((d) => d.status === 'pending');
    const pill = document.getElementById('acSurfXDraftsCountPill');
    if (pill) { pill.textContent = `${pending.length} 待发`; pill.className = pending.length > 0 ? 'pill y' : 'pill'; }
    const host = document.getElementById('acSurfXDraftsList');
    if (!host) return;
    clearNode(host);
    if (!list.length) { host.appendChild(el('div', 'meta', '暂无待确认的 X 评论草稿')); return; }
    for (const d of list.slice(0, 15)) {
      const box = el('div', 'ac-surf-draft-item');
      const head = el('div', 'ac-surf-item-head');
      head.appendChild(el('strong', '', `${d.tweetAuthor || '@' + (d.tweetHandle || 'X')} · 共鸣 ${Math.round((Number(d.resonance) || 0) * 100)}%`));
      head.appendChild(el('span', d.status === 'pending' ? 'pill y' : (d.status === 'sent' ? 'pill g' : 'pill'), d.status));
      box.appendChild(head);
      if (d.tweetExcerpt) box.appendChild(el('div', 'meta', `原推：${d.tweetExcerpt}`));
      if (d.status === 'pending') {
        const ta = el('textarea', 'ac-surf-draft-textarea');
        ta.value = d.replyText || '';
        ta.dataset.acDraftInput = d.draftId;
        box.appendChild(ta);
        const acts = el('div', 'row u-gap-6 u-wrap');
        const sendBtn = el('button', 'small primary', '确认发送');
        sendBtn.type = 'button'; sendBtn.dataset.acSendDraft = d.draftId;
        const discBtn = el('button', 'small', '丢弃');
        discBtn.type = 'button'; discBtn.dataset.acDiscardDraft = d.draftId;
        acts.append(sendBtn, discBtn);
        box.appendChild(acts);
      } else {
        box.appendChild(el('div', 'meta', `评论：${d.replyText || ''}${d.errorMsg ? `（${d.errorMsg}）` : ''}`));
      }
      host.appendChild(box);
    }
  }

  function renderSurfMemes(memes) {
    const list = Array.isArray(memes) ? memes : [];
    const host = document.getElementById('acSurfMemesList');
    if (!host) return;
    clearNode(host);
    if (!list.length) { host.appendChild(el('div', 'meta', '暂无冲浪习得的流行梗')); return; }
    for (const m of list.slice(0, 30)) {
      const box = el('div', 'ac-surf-meme-item');
      const head = el('div', 'ac-surf-item-head');
      const left = el('div', 'row u-gap-6 u-items-center u-wrap');
      left.append(el('strong', '', m.term), el('span', `ac-tier-badge tier-${m.permTier || 'L1_U'}`, MEME_TIER_LABELS[m.permTier] || m.permTier), el('span', 'pill', MEME_STATUS_LABELS[m.status] || m.status));
      head.append(left, el('span', 'ac-mono', `作者 ${m.seenAuthors?.length || 0} · 玩过 ${m.usedCount || 0}/3`));
      box.appendChild(head);
      if (m.meaningThirdPerson) box.appendChild(el('div', 'meta', `${m.meaningThirdPerson}${m.origin ? `（出处：${m.origin}）` : ''}`));
      const ctrl = el('div', 'row u-gap-6 u-items-center u-wrap');
      const sel = el('select', 'ac-mini-sel');
      sel.dataset.acMemeTier = m.memeId;
      for (const tKey of ['L0', 'L1_U', 'L1_E', 'L1_P']) {
        const opt = el('option', '', MEME_TIER_LABELS[tKey]);
        opt.value = tKey;
        if (m.permTier === tKey) opt.selected = true;
        sel.appendChild(opt);
      }
      ctrl.appendChild(sel);
      if (m.status === 'active') {
        const archBtn = el('button', 'small', '沉入 L2');
        archBtn.type = 'button'; archBtn.dataset.acMemeArchive = m.memeId;
        ctrl.appendChild(archBtn);
      }
      const delBtn = el('button', 'small', '删除');
      delBtn.type = 'button'; delBtn.dataset.acMemeDel = m.memeId;
      ctrl.appendChild(delBtn);
      box.appendChild(ctrl);
      host.appendChild(box);
    }
  }

  function renderSurfDigest(digest, memesCount) {
    const list = Array.isArray(digest) ? digest : [];
    const pill = document.getElementById('acSurfDigestMemesPill');
    if (pill) pill.textContent = `${list.length} 见闻 · ${memesCount} 梗`;
    const host = document.getElementById('acSurfDigestList');
    if (!host) return;
    clearNode(host);
    if (!list.length) { host.appendChild(el('div', 'meta', '今日暂无冲浪见闻记录')); return; }
    for (const d of list.slice(0, 18)) {
      const box = el('div', 'ac-surf-digest-item');
      const head = el('div', 'ac-surf-item-head');
      const left = el('div', 'row u-gap-6 u-items-center');
      left.append(el('span', 'pill', PLAT_LABELS[d.platform] || d.platform), el('strong', '', d.title || ''));
      head.append(left, el('span', 'ac-mono', `${d.depth === 'deep' ? '深读' : '轻看'} · 共鸣 ${Math.round((Number(d.resonance) || 0) * 100)}%`));
      box.appendChild(head);
      const subParts = [d.author, d.summary && d.summary !== d.title ? d.summary : ''].filter(Boolean);
      if (subParts.length) box.appendChild(el('div', 'meta', subParts.join(' · ')));
      host.appendChild(box);
    }
  }

  async function fetchSurfHub() {
    try {
      const r = await api('/api/v3/autonomy/surf/status');
      if (!r?.ok) return;
      if (r.status) renderSurfStatus(r.status);
      renderSurfXDrafts(r.drafts || []);
      renderSurfMemes(r.memes || []);
      renderSurfDigest(r.digest || [], (r.memes || []).length);
    } catch {}
  }

  function renderNotebook(entries, desktopWatch, seCfg, recentExpired = []) {
    const list = Array.isArray(entries) ? entries : [];
    const expiredList = Array.isArray(recentExpired) ? recentExpired : [];
    const host = document.getElementById('acNotebookList');
    const countPill = document.getElementById('acNotebookCountPill');
    const deskPill = document.getElementById('acDesktopWatchPill');
    const activeCount = list.filter((e) => e.status === 'noted' || e.status === 'escalated').length;
    if (countPill) {
      if (activeCount > 0) {
        countPill.textContent = `${activeCount} 条记账中 / 共 ${list.length} 条`;
        countPill.className = 'pill y';
      } else if (list.length > 0) {
        countPill.textContent = `${list.length} 条记录`;
        countPill.className = 'pill b';
      } else if (expiredList.length > 0) {
        countPill.textContent = `0 条记账中 · 近24h ${expiredList.length} 条`;
        countPill.className = 'pill';
      } else {
        countPill.textContent = '0 条记录';
        countPill.className = 'pill b';
      }
    }
    if (deskPill) {
      const mode = seCfg?.mode || 'full';
      if (mode === 'off') {
        deskPill.textContent = '场景核验已关闭';
        deskPill.className = 'pill';
      } else if (mode === 'cross_channel') {
        deskPill.textContent = '仅跨通道抓包';
        deskPill.className = 'pill b';
      } else if (!desktopWatch || !desktopWatch.online) {
        deskPill.textContent = '桌宠离线（仅跨通道）';
        deskPill.className = 'pill';
      } else if (desktopWatch.away) {
        deskPill.textContent = desktopWatch.awayReason === 'locked' ? '已锁屏（暂停查岗）' : `离席 ${Math.round((desktopWatch.idleSec || 0) / 60)}m（暂停查岗）`;
        deskPill.className = 'pill';
      } else {
        const catTxt = DESKTOP_CAT_LABELS[desktopWatch.category] || '桌面活动中';
        const dwellTxt = desktopWatch.distractDwellMin > 0 ? ` · 停 ${desktopWatch.distractDwellMin}m` : '';
        deskPill.textContent = `${catTxt}${desktopWatch.appLabel ? `：${desktopWatch.appLabel.slice(0, 18)}` : ''}${dwellTxt}`;
        deskPill.className = (desktopWatch.category === 'game' || desktopWatch.category === 'video' || desktopWatch.category === 'browser_distract' || desktopWatch.category === 'chat') ? 'pill y' : 'pill g';
      }
    }
    if (!host) return;
    clearNode(host);
    const now = Date.now();
    const renderEntryRow = (item, isExpiredRow = false) => {
      const stMeta = NOTEBOOK_STATUS_META[item.status] || { label: item.status, cls: 'pill' };
      const remMin = item.expiresAt > now ? Math.max(1, Math.round((item.expiresAt - now) / 60_000)) : 0;
      const remText = remMin >= 60 ? `${Math.floor(remMin / 60)}h${remMin % 60}m` : `${remMin}m`;
      const row = el('div', `ac-list-item${isExpiredRow ? ' is-expired' : ''}`);
      const info = el('div', '');
      const head = el('div', 'row');
      head.style.gap = '6px';
      head.style.alignItems = 'center';
      head.style.flexWrap = 'wrap';
      head.appendChild(el('span', stMeta.cls, stMeta.label));
      head.appendChild(el('strong', '', item.observedDetail || item.observedApp || item.triggerKind));
      if (item.screenshotPath) head.appendChild(el('span', 'pill b', '含截帧'));
      info.appendChild(head);
      const tsDisplay = formatBjTime(item.createdAt || item.updatedAt).slice(0, 5);
      const subParts = [
        item.causeSummary || '',
        `记于 ${tsDisplay}`,
        isExpiredRow ? '已过上下文窗口' : `剩 ${remText}`,
      ].filter(Boolean);
      info.appendChild(el('div', 'meta u-mt-4', subParts.join(' · ')));
      row.appendChild(info);

      const btns = el('div', 'row');
      btns.style.gap = '6px';
      if (!isExpiredRow && (item.status === 'noted' || item.status === 'escalated')) {
        const resBtn = el('button', 'small', '标已消气');
        resBtn.type = 'button';
        resBtn.dataset.acResolveNotebook = item.id;
        btns.appendChild(resBtn);
      }
      const delBtn = el('button', 'small', '删');
      delBtn.type = 'button';
      delBtn.dataset.acDelNotebook = item.id;
      btns.appendChild(delBtn);
      row.appendChild(btns);
      return row;
    };

    if (!list.length && !expiredList.length) {
      host.appendChild(el('div', 'meta', '本子干干净净，近 24 小时暂无记账记录'));
      return;
    }
    if (!list.length) {
      host.appendChild(el('div', 'meta', '当前无未摊牌记账条目'));
    } else {
      for (const item of list.slice(0, 15)) {
        host.appendChild(renderEntryRow(item, false));
      }
    }
    if (expiredList.length) {
      const details = el('details', 'ac-nb-history u-mt-8');
      if (!list.length) details.open = true;
      details.appendChild(el('summary', 'ac-nb-history-sum', `近 24h 历史留痕（${expiredList.length} 条 · 已不注入私聊上下文）`));
      const body = el('div', 'ac-list-body u-mt-6');
      for (const item of expiredList.slice(0, 10)) {
        body.appendChild(renderEntryRow(item, true));
      }
      details.appendChild(body);
      host.appendChild(details);
    }
  }

  function renderCircadian(c, curve24h, borbely = null, latestCatch = null) {
    const pill = document.getElementById('acCircadianPill');
    const learnPill = document.getElementById('acCircLearningPill');
    if (pill) {
      if (!c) { pill.textContent = '作息感知待机'; pill.className = 'pill'; }
      else if (c.pendingSleepActive) { pill.textContent = `待确认入睡 ${c.pendingSleepRemainMin}m`; pill.className = 'pill y'; }
      else if (c.isOwnerSleeping) { pill.textContent = '主人已入睡'; pill.className = 'pill'; }
      else { pill.textContent = `清醒 ${c.awakeHours ?? 0}h`; pill.className = 'pill g'; }
    }
    if (learnPill && c) {
      learnPill.textContent = c.learningModeLabel || '作息学习中';
      learnPill.title = c.recalibrateReason ? `最近校准原因：${c.recalibrateReason}` : '';
    }
    const banner = document.getElementById('acCircPendingBanner');
    if (banner && c) {
      if (c.pendingSleepActive) {
        banner.hidden = false;
        banner.className = 'ac-circ-banner is-pending u-mt-8';
        banner.textContent = `⏳ 已挂上 1 小时待确认入睡记号（剩 ${c.pendingSleepRemainMin}m）。期间若跨渠道冒泡将立即抓包取消并质问。`;
      } else if (latestCatch && latestCatch.summary) {
        banner.hidden = false;
        banner.className = 'ac-circ-banner is-busted u-mt-8';
        banner.textContent = `👀 最近${latestCatch.badge || '抓包'}（${latestCatch.timeStr}）：${latestCatch.summary}`;
      } else banner.hidden = true;
    }
    const kv = document.getElementById('acCircadianKv');
    if (kv && c) {
      clearNode(kv);
      const pairs = [
        ['醒来锚点', c.effectiveWakeTimeStr || '待首条消息', c.wakeSourceLabel || ''],
        ['Win 开机', c.osBootTimeStr || '未读取', c.awakeGuardActive ? `清醒护栏生效中（<${c.minAwakeHoursForSleep ?? 12}h）` : ''],
        [
          '学习睡眠谷底',
          `${Math.floor(c.learnedSleepStartHour ?? 1)}:00 ~ ${Math.floor(c.learnedSleepEndHour ?? 9)}:00`,
          c.sleepSpansCount > 0 ? `融合 ${c.sleepSpansCount} 段实测睡眠` : '基于活跃直方图滑动推算',
        ],
        [
          '对齐置信度',
          `${Math.round((c.learnedConfidence || 0) * 100)}%`,
          `采样 ${c.activeDays14d || 0} 天 · ${c.totalMsgs14d || 0} 条${c.spanHours ? ` · 跨 ${c.spanHours}h` : ''}`,
        ],
      ];
      for (const [kText, vText, subText] of pairs) {
        const box = el('div', '');
        box.appendChild(el('span', 'meta', kText));
        box.appendChild(el('strong', '', vText));
        if (subText) box.appendChild(el('span', 'meta ac-kv-sub', subText));
        kv.appendChild(box);
      }
    }
    renderBorbelyOverlay(c?.hourlyHistogram14d || [], curve24h || [], borbely);
  }

  function renderReceptivityHeat(history) {
    const host = document.getElementById('acReceptivityHeat');
    const meta = document.getElementById('acReceptivityMeta');
    if (meta) meta.textContent = `样本 ${history.length} 条（最近 40 次）`;
    if (!host) return;
    clearNode(host);
    const list = history.slice(-40);
    if (!list.length) {
      host.appendChild(el('span', 'meta', '暂无主动发送样本'));
      return;
    }
    for (const item of list) {
      const cell = el('i', `ac-heat-cell ${item.replied ? (item.replyLatencyMs <= 20 * 60_000 ? 'is-fast' : 'is-replied') : 'is-miss'}`);
      cell.title = `${item.category || '私聊'} · ${item.replied ? `已回（${Math.round(item.replyLatencyMs / 60_000)}m）` : '未回复'}`;
      host.appendChild(cell);
    }
  }

  function renderOutbox(list) {
    const host = document.getElementById('acThoughtsList');
    const pill = document.getElementById('acThoughtsCountPill');
    const active = list.filter((x) => x.state === 'thought');
    if (pill) pill.textContent = `${active.length} 条待发`;
    if (!host) return;
    clearNode(host);
    if (!list.length) {
      host.appendChild(el('div', 'meta', '信箱为空，等待后台冲浪或到期约定产生新念头'));
      return;
    }
    const now = Date.now();
    for (const th of list.slice(0, 12)) {
      const card = el('div', 'ac-outbox-card');
      const head = el('div', 'ac-drive-top');
      head.appendChild(el('strong', '', th.title));
      head.appendChild(el('span', th.state === 'thought' ? 'pill b' : (th.state === 'delivered' ? 'pill g' : 'pill'), th.state));
      card.appendChild(head);
      const remMin = th.ttlAt > now ? Math.max(1, Math.round((th.ttlAt - now) / 60_000)) : 0;
      card.appendChild(el('div', 'meta u-mt-4', `来源：${th.sourceKey || th.category} · 紧迫度 ${th.urgency ?? 0.5} · 剩 ${remMin}m`));
      if (th.angle) card.appendChild(el('div', 'meta u-mt-4', th.angle));
      const btns = el('div', 'row u-mt-8');
      btns.style.gap = '6px';
      if (th.state === 'thought') {
        const trig = el('button', 'small primary', '现在就聊这个');
        trig.type = 'button';
        trig.dataset.acTriggerThought = th.id;
        btns.appendChild(trig);
      }
      const del = el('button', 'small', '划掉丢弃');
      del.type = 'button';
      del.dataset.acDelThought = th.id;
      btns.appendChild(del);
      card.appendChild(btns);
      host.appendChild(card);
    }
  }

  function renderLeases(leases) {
    const host = document.getElementById('acLeasesList');
    const pill = document.getElementById('acLeasesCountPill');
    if (pill) pill.textContent = `${leases.length} 个`;
    if (!host) return;
    clearNode(host);
    if (!leases.length) { host.appendChild(el('div', 'meta', '当前无生效活动租约')); return; }
    for (const l of leases) {
      const row = el('div', 'ac-list-item');
      const info = el('div', '');
      const srcTag = l.source === 'owner_confirmed' ? ' · 已约定' : (l.kind === 'brb' ? ' · 默认豁免' : '');
      info.appendChild(el('strong', '', `[${l.kind}/${l.busyHint}] ${l.scene || l.leaseKey}`));
      info.appendChild(el('div', 'meta', `至 ${formatBjTime(l.expiresAt).slice(0, 5)}${srcTag} · 已触发 ${l.triggerCount}/${l.maxTriggers}`));
      row.appendChild(info);
      const btn = el('button', 'small', '解除');
      btn.type = 'button';
      btn.dataset.acCancelLease = l.id;
      row.appendChild(btn);
      host.appendChild(row);
    }
  }

  function renderAlarms(alarms) {
    const host = document.getElementById('acAlarmsList');
    const pill = document.getElementById('acAlarmsCountPill');
    if (pill) pill.textContent = `${alarms.length} 个`;
    if (!host) return;
    clearNode(host);
    if (!alarms.length) { host.appendChild(el('div', 'meta', '暂无进行中的事件闹钟')); return; }
    for (const a of alarms) {
      const row = el('div', 'ac-list-item');
      const info = el('div', '');
      info.appendChild(el('strong', '', a.title));
      info.appendChild(el('div', 'meta', `下次 ${formatBjTime(a.nextFireAt).slice(0, 5)} · 追催 ${a.nagCount}/${a.maxNagCount}`));
      row.appendChild(info);
      const btn = el('button', 'small', '取消');
      btn.type = 'button';
      btn.dataset.acCancelAlarm = a.id;
      row.appendChild(btn);
      host.appendChild(row);
    }
  }

  function renderFollowups(list) {
    const host = document.getElementById('acFollowupsList');
    const pill = document.getElementById('acFollowupsCountPill');
    if (pill) pill.textContent = `${list.length} 条`;
    if (!host) return;
    clearNode(host);
    if (!list.length) { host.appendChild(el('div', 'meta', '当前无待闭环话头')); return; }
    for (const f of list) {
      const row = el('div', 'ac-list-item');
      const info = el('div', '');
      info.appendChild(el('strong', '', f.title));
      info.appendChild(el('div', 'meta', `闭环截止 ${formatBjTime(f.followupDueAt).slice(0, 5)}`));
      row.appendChild(info);
      host.appendChild(row);
    }
  }

  function renderAuditLogs(logs) {
    const host = document.getElementById('acLogsList');
    if (!host) return;
    clearNode(host);
    const filtered = auditFilter === 'all' ? logs : logs.filter((l) => l.eventType === auditFilter);
    if (!filtered.length) { host.appendChild(el('div', 'meta', '当前筛选下暂无审计记录')); return; }
    for (const item of filtered.slice(0, 60)) {
      const line = el('div', `ac-log-line is-${item.eventType || 'info'}`, item.text || item.message);
      host.appendChild(line);
    }
  }

  function renderModelRouting(mr) {
    const kv = document.getElementById('acModelRoutingKv');
    if (!kv) return;
    clearNode(kv);
    const rows = [
      ['AGY 主会话通道', `${mr.mainBackend || 'auto'} · ${mr.mainModel || '默认'}`],
      ['缓存保护机制', 'Zone C 尾部定性注入（零冷数值）'],
      ['semanticAux 副模型', mr.auxEnabled ? `已启用 (${mr.auxBackend})` : '未启用（自动 0-Token 降级）'],
      ['副模型名称', mr.auxModel || '默认'],
    ];
    for (const [kText, vText] of rows) {
      const box = el('div', '');
      box.appendChild(el('span', 'meta', kText));
      box.appendChild(el('strong', '', vText));
      kv.appendChild(box);
    }
  }

  function renderHealthList(res, targetId = 'acHealthList') {
    const host = document.getElementById(targetId);
    if (!host) return;
    if (targetId === 'acDiagResultBox') host.hidden = false;
    clearNode(host);
    for (const it of (res?.items || [])) {
      const row = el('div', 'ac-list-item');
      const left = el('div', '');
      left.appendChild(el('strong', '', it.name));
      left.appendChild(el('div', 'meta', it.detail));
      row.appendChild(left);
      row.appendChild(el('span', it.ok ? (it.warn ? 'pill y' : 'pill g') : 'pill r', it.ok ? (it.warn ? '降级就绪' : '正常') : '异常'));
      host.appendChild(row);
    }
  }

  function renderDryRunDiag(diag) {
    const host = document.getElementById('acDiagResultBox');
    if (!host) return;
    host.hidden = false;
    clearNode(host);
    host.appendChild(el('strong', '', '干跑诊断轨迹（零消息发送）'));
    for (const st of (diag?.stages || [])) {
      const row = el('div', 'ac-diag-row u-mt-4');
      row.appendChild(el('span', st.status === 'pass' ? 'pill g' : (st.status === 'warn' ? 'pill y' : 'pill r'), st.step));
      row.appendChild(el('span', 'meta', st.detail));
      host.appendChild(row);
    }
  }

  function renderNightReflections(data) {
    const host = document.getElementById('acNightReflList');
    const stPill = document.getElementById('acNightReflStatusPill');
    const cntPill = document.getElementById('acNightReflCountPill');
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    if (stPill) {
      const auxModelName = lastSnapshot?.modelRouting?.auxModel
        || (lastSemAuxConfig?.backend === 'openai-compatible' ? lastSemAuxConfig?.openaiChatModel : lastSemAuxConfig?.antigravityModel)
        || '';
      if (data?.running) { stPill.textContent = '反思书写中…'; stPill.className = 'pill y'; }
      else if (data?.enabled) {
        const base = data.lastRunDate ? `最近 ${data.lastRunDate}` : '自动就绪';
        stPill.textContent = auxModelName ? `${base} · ${auxModelName}` : base;
        stPill.className = 'pill g';
      } else { stPill.textContent = '需开启副模型'; stPill.className = 'pill'; }
    }
    if (cntPill) cntPill.textContent = `${entries.length} 篇`;
    if (!host) return;
    clearNode(host);
    if (!entries.length) {
      host.appendChild(el('div', 'meta', data?.enabled ? '暂无夜思记录，等待今晚入睡后自动生成，或点击右上角试跑。' : '尚未启用 semanticAux 副模型，开启后每晚入睡会自动写夜思（零报错降级中）。'));
      return;
    }
    for (const item of entries.slice(0, 14)) {
      const card = el('div', 'ac-outbox-card');
      const head = el('div', 'ac-drive-top');
      head.appendChild(el('strong', '', `${item.date || ''} · ${item.title || '夜思'}`));
      const badges = el('div', 'row');
      badges.style.gap = '4px';
      if (item.hasTomorrowThought) badges.appendChild(el('span', 'pill b', '留了明日念头'));
      if (item.memoriesSavedCount > 0) badges.appendChild(el('span', 'pill g', `记下 ${item.memoriesSavedCount} 条记忆`));
      head.appendChild(badges);
      card.appendChild(head);
      const body = el('div', 'u-mt-6', item.content || '（空正文）');
      body.style.whiteSpace = 'pre-wrap';
      body.style.lineHeight = '1.65';
      body.style.fontSize = '13px';
      card.appendChild(body);
      if (item.tomorrowThought) {
        card.appendChild(el('div', 'meta u-mt-6', `💭 打算明天聊起：${item.tomorrowThought}`));
      }
      host.appendChild(card);
    }
  }

  async function fetchNightReflections() {
    try {
      const r = await api('/api/v3/autonomy/night-reflection');
      if (r?.ok) renderNightReflections(r);
    } catch {}
  }

  function syncSemAuxBackendRows() {
    const backend = document.getElementById('acSemAuxBackend')?.value || 'antigravity';
    const isOpenAi = backend === 'openai-compatible';
    const agyRow = document.getElementById('acSemAuxAgyRow');
    const urlRow = document.getElementById('acSemAuxOpenaiUrlRow');
    const keyRow = document.getElementById('acSemAuxOpenaiKeyRow');
    if (agyRow) agyRow.hidden = isOpenAi;
    if (urlRow) urlRow.hidden = !isOpenAi;
    if (keyRow) keyRow.hidden = !isOpenAi;
    const sel = document.getElementById('acSemAuxAgyModelSelect');
    const customInp = document.getElementById('acSemAuxAgyModelCustom');
    if (customInp && sel) customInp.hidden = sel.value !== '__custom__';
  }

  function populateSemAuxAgySelect(currentModel) {
    const sel = document.getElementById('acSemAuxAgyModelSelect');
    const customInp = document.getElementById('acSemAuxAgyModelCustom');
    if (!sel) return;
    const target = String(currentModel || 'gemini-4-hydrogen-low').trim();
    const list = cachedAuxAgyModels.length > 0 ? cachedAuxAgyModels : FALLBACK_AUX_AGY_MODELS;
    const seen = new Set();
    clearNode(sel);
    for (const item of list) {
      const id = String(typeof item === 'string' ? item : item?.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const label = (typeof item === 'object' && item?.name && item.name !== id) ? `${item.name} (${id})` : id;
      const opt = el('option', '', label);
      opt.value = id;
      sel.appendChild(opt);
    }
    const customOpt = el('option', '', '手动输入模型 ID…');
    customOpt.value = '__custom__';
    sel.appendChild(customOpt);

    if (seen.has(target)) {
      sel.value = target;
      if (customInp) customInp.hidden = true;
    } else {
      sel.value = '__custom__';
      if (customInp) {
        customInp.hidden = false;
        customInp.value = target;
      }
    }
  }

  async function fetchLiveAgyModelCatalog({ force = false } = {}) {
    try {
      const r = await api('/api/engine/model' + (force ? '?refresh=1' : ''));
      if (Array.isArray(r?.models) && r.models.length > 0) {
        cachedAuxAgyModels = r.models
          .map((m) => (typeof m === 'string' ? { id: m, name: m } : { id: String(m?.id || '').trim(), name: String(m?.name || m?.id || '').trim() }))
          .filter((m) => m.id && !/orchestrator/i.test(m.id));
      }
    } catch {}
  }

  function readSemAuxFormPayload() {
    const backend = document.getElementById('acSemAuxBackend')?.value || 'antigravity';
    const selVal = document.getElementById('acSemAuxAgyModelSelect')?.value || 'gemini-4-hydrogen-low';
    const customVal = String(document.getElementById('acSemAuxAgyModelCustom')?.value || '').trim();
    const antigravityModel = selVal === '__custom__' ? (customVal || 'gemini-4-hydrogen-low') : selVal;
    const payload = {
      enabled: Boolean(document.getElementById('acSemAuxEnabled')?.checked),
      backend,
      antigravityModel,
      openaiBaseUrl: String(document.getElementById('acSemAuxOpenaiUrl')?.value || '').trim(),
      openaiChatModel: String(document.getElementById('acSemAuxOpenaiModel')?.value || '').trim(),
    };
    const keyVal = String(document.getElementById('acSemAuxOpenaiKey')?.value || '').trim();
    if (keyVal) payload.openaiApiKey = keyVal;
    return payload;
  }

  async function loadSemanticAuxConfig({ refreshModels = false } = {}) {
    try {
      if (refreshModels || cachedAuxAgyModels.length === 0) {
        await fetchLiveAgyModelCatalog({ force: refreshModels });
      }
      const r = await api('/api/semantic-aux');
      if (!r?.ok || !r.config) return;
      const c = r.config;
      lastSemAuxConfig = c;
      const enEl = document.getElementById('acSemAuxEnabled');
      if (enEl && document.activeElement !== enEl) enEl.checked = Boolean(c.enabled);
      const bkEl = document.getElementById('acSemAuxBackend');
      if (bkEl && document.activeElement !== bkEl) bkEl.value = c.backend || 'antigravity';
      populateSemAuxAgySelect(c.antigravityModel || 'gemini-4-hydrogen-low');
      const urlEl = document.getElementById('acSemAuxOpenaiUrl');
      if (urlEl && document.activeElement !== urlEl) urlEl.value = c.openaiBaseUrl || '';
      const modEl = document.getElementById('acSemAuxOpenaiModel');
      if (modEl && document.activeElement !== modEl) modEl.value = c.openaiChatModel || '';
      const keyEl = document.getElementById('acSemAuxOpenaiKey');
      if (keyEl) keyEl.placeholder = c.hasOpenaiApiKey ? '已保存密钥（留空保持不变）' : 'sk-... 或留空';
      syncSemAuxBackendRows();
    } catch {}
  }

  async function fetchStatus({ forceHydrate = false } = {}) {
    try {
      const res = await api('/api/v3/autonomy/status');
      if (!res?.ok) return;
      store.hydrateFromServer(res.config, res.version, { force: forceHydrate });
      syncBoundInputsFromDraft();
      renderSnapshot(res);
    } catch {}
  }

  async function postAction(path, body = {}, msg = '') {
    try {
      const r = await api(path, 'POST', body);
      if (!r?.ok) throw new Error(r?.error || '操作失败');
      if (r.snapshot) {
        store.hydrateFromServer(r.snapshot.config, r.snapshot.version, { force: false });
        renderSnapshot(r.snapshot);
      } else {
        await fetchStatus();
      }
      if (msg) toast(msg);
      return r;
    } catch (err) {
      toast('⚠️ ' + (err?.message ?? err));
      return null;
    }
  }

  function bindEvents() {
    if (bound) return;
    bound = true;

    store.subscribe((st) => renderDirtyBar(st));

    document.getElementById('acSubTabs')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-ac-tab]');
      if (btn) setSubTab(btn.dataset.acTab);
    });

    document.getElementById('acAuditFilterBar')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-audit-filter]');
      if (!btn) return;
      auditFilter = btn.dataset.auditFilter || 'all';
      document.querySelectorAll('#acAuditFilterBar [data-audit-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      if (lastSnapshot) renderAuditLogs(lastSnapshot.auditLogs || []);
    });

    document.getElementById('section-autonomy-center')?.addEventListener('input', (ev) => {
      const listInp = ev.target.closest?.('[data-ac-bind-list]');
      if (listInp) {
        const arr = String(listInp.value || '').split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean);
        store.setField(listInp.dataset.acBindList, arr);
        return;
      }
      const inp = ev.target.closest?.('[data-ac-bind]');
      if (!inp || inp.type === 'checkbox' || inp.tagName === 'SELECT') return;
      const val = inp.type === 'number' ? Number(inp.value) : inp.value;
      store.setField(inp.dataset.acBind, val);
      if (inp.dataset.acBind.startsWith('tierScalesMin.')) renderRhythmStrip(store.getState().draftConfig);
    });
    document.getElementById('section-autonomy-center')?.addEventListener('change', (ev) => {
      const listInp = ev.target.closest?.('[data-ac-bind-list]');
      if (listInp) {
        const arr = String(listInp.value || '').split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean);
        store.setField(listInp.dataset.acBindList, arr);
        return;
      }
      const inp = ev.target.closest?.('[data-ac-bind]');
      if (!inp) return;
      const val = inp.type === 'checkbox' ? Boolean(inp.checked) : (inp.type === 'number' ? Number(inp.value) : inp.value);
      store.setField(inp.dataset.acBind, val);
      if (inp.dataset.acBind.startsWith('tierScalesMin.')) renderRhythmStrip(store.getState().draftConfig);
    });

    document.getElementById('acGotoExpectCfgBtn')?.addEventListener('click', () => {
      setSubTab('rhythm');
      document.getElementById('acSceneExpectationBox')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });

    document.getElementById('acClearNotebookBtn')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/v3/autonomy/notebook', 'DELETE');
        if (r?.snapshot) renderSnapshot(r.snapshot);
        toast('🧹 已清空期望本子');
      } catch (err) {
        toast('⚠️ ' + (err?.message ?? err));
      }
    });

    document.getElementById('acNotebookList')?.addEventListener('click', async (ev) => {
      const resBtn = ev.target.closest('[data-ac-resolve-notebook]');
      if (resBtn) {
        const r = await api(`/api/v3/autonomy/notebook/${encodeURIComponent(resBtn.dataset.acResolveNotebook)}/resolve`, 'POST', { status: 'resolved' });
        if (r?.snapshot) renderSnapshot(r.snapshot);
        toast('✅ 已标为消气');
        return;
      }
      const delBtn = ev.target.closest('[data-ac-del-notebook]');
      if (delBtn) {
        const r = await api(`/api/v3/autonomy/notebook/${encodeURIComponent(delBtn.dataset.acDelNotebook)}`, 'DELETE');
        if (r?.snapshot) renderSnapshot(r.snapshot);
        toast('🗑 已删除该条本子记录');
      }
    });

    document.getElementById('acDiscardBtn')?.addEventListener('click', () => {
      store.discardDraft();
      syncBoundInputsFromDraft();
      toast('已放弃未保存改动');
    });

    document.getElementById('acSaveAllBtn')?.addEventListener('click', async () => {
      const res = await store.saveDraft(api);
      if (res?.ok) {
        renderSnapshot(res);
        syncBoundInputsFromDraft();
        toast(`✅ 自驱配置已原子保存（v${res.savedVersion || res.version}）`);
      } else if (res?.conflict) {
        toast('⚠️ 配置版本冲突，已刷新最新配置');
        await fetchStatus({ forceHydrate: true });
      } else {
        toast('⚠️ 保存失败：' + (res?.error || '未知错误'));
      }
    });

    document.getElementById('acPauseToggleBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/toggle-pause', {}, '已切换自驱暂停状态'));
    document.getElementById('acWakeNowBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/wake-now', {}, '✨ 已手动触发一次主动唤醒'));
    document.getElementById('acSleepNowBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/sleep-now', {}, '🌙 已进入晚安休眠模式'));
    document.getElementById('acWakeResetBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/wake-reset', {}, '☀️ 已解除休眠并重置未回计数'));
    document.getElementById('acClearLogsBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/clear-logs', {}, '🧹 已清空决策审计日志'));
    document.getElementById('acCircRecalibrateBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/recalibrate-circadian', {}, '🔄 已重启 2 天自主作息对齐'));
    document.getElementById('acStopDouyinBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/stop-douyin', {}, '⏹ 已停止后台刷抖音'));
    document.getElementById('acSurfRefreshBtn')?.addEventListener('click', () => void fetchSurfHub().then(() => toast('已刷新三平台冲浪状态')));
    document.getElementById('acUnifiedSurfPanel')?.addEventListener('click', async (ev) => {
      const trigBtn = ev.target.closest('[data-ac-surf-trigger]');
      if (!trigBtn) return;
      const plat = trigBtn.dataset.acSurfTrigger;
      trigBtn.disabled = true;
      toast(`正在试刷 ${PLAT_LABELS[plat] || plat}…`);
      try {
        const r = await api('/api/v3/autonomy/surf/trigger', 'POST', { platform: plat });
        if (r?.snapshot) renderSnapshot(r.snapshot);
        await fetchSurfHub();
        toast(r?.ok ? `✅ ${PLAT_LABELS[plat] || plat} 试刷完成` : `⚠️ ${r?.reason || r?.error || '试刷未触发'}`);
      } catch (err) {
        toast('⚠️ ' + (err?.message ?? err));
      } finally {
        trigBtn.disabled = false;
      }
    });
    document.getElementById('acSurfXClearCircuitBtn')?.addEventListener('click', async () => {
      const r = await api('/api/v3/autonomy/surf/x-circuit/clear', 'POST', {});
      if (r?.snapshot) renderSnapshot(r.snapshot);
      await fetchSurfHub();
      toast('✅ 已解除 X 24h 写熔断');
    });
    document.getElementById('acSurfXDraftsList')?.addEventListener('click', async (ev) => {
      const sendBtn = ev.target.closest('[data-ac-send-draft]');
      if (sendBtn) {
        const id = sendBtn.dataset.acSendDraft;
        const ta = document.querySelector(`[data-ac-draft-input="${CSS.escape(id)}"]`);
        sendBtn.disabled = true;
        try {
          const r = await api(`/api/v3/autonomy/surf/x-drafts/${encodeURIComponent(id)}/send`, 'POST', { replyText: ta ? ta.value : '' });
          if (r?.drafts) renderSurfXDrafts(r.drafts);
          if (r?.snapshot) renderSnapshot(r.snapshot);
          toast(r?.ok ? '✅ X 评论已发送' : `⚠️ ${r?.error || '发送失败'}`);
        } finally {
          sendBtn.disabled = false;
        }
        return;
      }
      const discBtn = ev.target.closest('[data-ac-discard-draft]');
      if (discBtn) {
        const id = discBtn.dataset.acDiscardDraft;
        const r = await api(`/api/v3/autonomy/surf/x-drafts/${encodeURIComponent(id)}`, 'PATCH', { status: 'discarded' });
        if (r?.drafts) renderSurfXDrafts(r.drafts);
        toast('已丢弃该条草稿');
      }
    });
    document.getElementById('acSurfMemesList')?.addEventListener('change', async (ev) => {
      const sel = ev.target.closest('[data-ac-meme-tier]');
      if (!sel) return;
      const id = sel.dataset.acMemeTier;
      const r = await api(`/api/v3/autonomy/surf/memes/${encodeURIComponent(id)}/tier`, 'POST', { permTier: sel.value });
      if (r?.memes) renderSurfMemes(r.memes);
      toast(r?.ok ? `✅ 已调整通行证为 ${MEME_TIER_LABELS[sel.value] || sel.value}` : `⚠️ ${r?.error || '调整失败'}`);
    });
    document.getElementById('acSurfMemesList')?.addEventListener('click', async (ev) => {
      const archBtn = ev.target.closest('[data-ac-meme-archive]');
      if (archBtn) {
        const r = await api(`/api/v3/autonomy/surf/memes/${encodeURIComponent(archBtn.dataset.acMemeArchive)}/archive`, 'POST', {});
        if (r?.memes) renderSurfMemes(r.memes);
        toast('✅ 已沉入 Memory V3 public_memes L2 冷库');
        return;
      }
      const delBtn = ev.target.closest('[data-ac-meme-del]');
      if (delBtn) {
        const r = await api(`/api/v3/autonomy/surf/memes/${encodeURIComponent(delBtn.dataset.acMemeDel)}`, 'DELETE');
        if (r?.memes) renderSurfMemes(r.memes);
        toast('已删除该条流行梗记录');
      }
    });
    document.getElementById('acResetDefaultBtn')?.addEventListener('click', () => void postAction('/api/v3/autonomy/actions/reset-default', {}, '已恢复默认 v3 配置').then(() => fetchStatus({ forceHydrate: true })));

    document.getElementById('acKillSwitchBtn')?.addEventListener('click', () => {
      const next = !lastSnapshot?.kernel?.killSwitch;
      void postAction('/api/v3/autonomy/actions/kill-switch', { enabled: next }, next ? '🛑 已激活全局急停' : '✅ 已解除全局急停');
    });

    document.getElementById('acDryRunBtn')?.addEventListener('click', async () => {
      const r = await api('/api/v3/autonomy/actions/test-proactive', 'POST', { dryRun: true });
      if (r?.ok) renderDryRunDiag(r);
    });

    const runHealth = async (targetId) => {
      const r = await api('/api/v3/autonomy/health-check');
      if (r?.ok) renderHealthList(r, targetId);
    };
    document.getElementById('acQuickHealthBtn')?.addEventListener('click', () => void runHealth('acDiagResultBox'));
    document.getElementById('acRunHealthBtn')?.addEventListener('click', () => void runHealth('acHealthList'));

    document.getElementById('acSemAuxBackend')?.addEventListener('change', syncSemAuxBackendRows);
    document.getElementById('acSemAuxAgyModelSelect')?.addEventListener('change', syncSemAuxBackendRows);
    document.getElementById('acSemAuxRefreshModelsBtn')?.addEventListener('click', async function () {
      this.disabled = true;
      try {
        await loadSemanticAuxConfig({ refreshModels: true });
        toast(`✅ 已刷新可用副模型列表（${cachedAuxAgyModels.length || FALLBACK_AUX_AGY_MODELS.length} 个）`);
      } finally {
        this.disabled = false;
      }
    });

    document.getElementById('acSemAuxSaveBtn')?.addEventListener('click', async function () {
      this.disabled = true;
      const out = document.getElementById('acTestAuxResult');
      try {
        const payload = readSemAuxFormPayload();
        const r = await api('/api/semantic-aux', 'POST', payload);
        if (!r?.ok) throw new Error(r?.error || '保存失败');
        const keyEl = document.getElementById('acSemAuxOpenaiKey');
        if (keyEl) keyEl.value = '';
        await loadSemanticAuxConfig();
        await fetchStatus({ forceHydrate: false });
        await fetchNightReflections();
        const activeModel = payload.backend === 'openai-compatible'
          ? (payload.openaiChatModel || 'OpenAI 兼容')
          : payload.antigravityModel;
        const tip = payload.enabled ? `已启用并热生效（${activeModel}）` : '已关闭（切回 0-Token 规则降级）';
        if (out) out.textContent = `✅ ${tip}`;
        toast(`✅ 副模型配置${tip}`);
      } catch (err) {
        if (out) out.textContent = '❌ ' + (err?.message ?? err);
        toast('⚠️ ' + (err?.message ?? err));
      } finally {
        this.disabled = false;
      }
    });

    document.getElementById('acTestAuxBtn')?.addEventListener('click', async function () {
      this.disabled = true;
      const out = document.getElementById('acTestAuxResult');
      if (out) out.textContent = '检测中…';
      try {
        const payload = readSemAuxFormPayload();
        const r = await api('/api/semantic-aux/test', 'POST', { ...payload, enabled: true });
        if (r?.ok && r.chat?.ok) {
          if (out) out.textContent = `✅ 连通正常（${r.chat.model || payload.antigravityModel} · ${r.chat.latencyMs}ms）`;
        } else {
          const reason = r?.chat?.error || r?.error || '未连接';
          if (out) out.textContent = `❌ 连接失败：${reason}`;
        }
      } catch (err) {
        if (out) out.textContent = '❌ ' + (err?.message ?? err);
      } finally {
        this.disabled = false;
      }
    });

    document.getElementById('acNightReflConfigBtn')?.addEventListener('click', () => {
      setSubTab('ops');
      const box = document.getElementById('acSemAuxConfigBox');
      box?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      if (box) {
        box.style.transition = 'box-shadow 0.35s ease';
        box.style.boxShadow = '0 0 0 2px var(--tone-blue, #3B82F6)';
        setTimeout(() => { box.style.boxShadow = ''; }, 1400);
      }
    });
    document.getElementById('acNightReflRefreshBtn')?.addEventListener('click', () => void fetchNightReflections().then(() => toast('🌙 已刷新夜思小草稿本')));
    const runNightReflUi = async (dryRun) => {
      const box = document.getElementById('acNightReflPreviewBox');
      toast(dryRun ? '🌙 正在试跑夜思预览（不落盘）…' : '🌙 正在触发写一篇夜思…');
      try {
        const r = await api('/api/v3/autonomy/night-reflection/run', 'POST', { force: true, dryRun });
        if (!r?.ok) throw new Error(r?.error || r?.reason || '执行失败');
        if (r.skipped) {
          toast(`ℹ️ 已跳过：${r.reason === 'no_semantic_aux' ? '请先点「配置副模型」开启 semanticAux 副模型' : r.reason}`);
          return;
        }
        if (dryRun && box) {
          box.hidden = false;
          clearNode(box);
          box.appendChild(el('strong', '', `试跑预览（未落盘 · ${r.stepsUsed || 0} 步）：${r.title || '夜思'}`));
          const p = el('div', 'u-mt-4', r.privateThought || '（无正文）');
          p.style.whiteSpace = 'pre-wrap';
          box.appendChild(p);
          if (r.tomorrowThought) box.appendChild(el('div', 'meta u-mt-4', `💭 次日念头预览：${r.tomorrowThought}`));
        } else {
          if (box) box.hidden = true;
          toast(`🌙 已写入夜思「${r.title || r.date}」`);
          await fetchNightReflections();
          await fetchStatus();
        }
      } catch (err) {
        toast('⚠️ ' + (err?.message ?? err));
      }
    };
    document.getElementById('acNightReflDryRunBtn')?.addEventListener('click', () => void runNightReflUi(true));
    document.getElementById('acNightReflRunBtn')?.addEventListener('click', () => void runNightReflUi(false));

    document.getElementById('acThoughtsList')?.addEventListener('click', async (ev) => {
      const trig = ev.target.closest('[data-ac-trigger-thought]');
      if (trig) {
        await postAction(`/api/v3/autonomy/outbox/${encodeURIComponent(trig.dataset.acTriggerThought)}/trigger`, {}, '✨ 已围绕该念头触发主动联系');
        return;
      }
      const del = ev.target.closest('[data-ac-del-thought]');
      if (del) {
        const r = await api(`/api/v3/autonomy/outbox/${encodeURIComponent(del.dataset.acDelThought)}`, 'DELETE');
        if (r?.snapshot) renderSnapshot(r.snapshot);
        toast('🗑 已划掉该念头');
      }
    });

    document.getElementById('acLeasesList')?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-ac-cancel-lease]');
      if (!btn) return;
      const r = await api(`/api/v3/autonomy/leases/${encodeURIComponent(btn.dataset.acCancelLease)}`, 'DELETE');
      if (r?.snapshot) renderSnapshot(r.snapshot);
      toast('🧹 已解除活动租约');
    });

    document.getElementById('acCreateAlarmBtn')?.addEventListener('click', async () => {
      const title = String(document.getElementById('acNewAlarmTitle')?.value || '').trim();
      const tier = document.getElementById('acNewAlarmTier')?.value || 'mid';
      const raw = String(document.getElementById('acNewAlarmTime')?.value || '').trim();
      const isMin = /^\d+$/.test(raw);
      const r = await postAction('/api/v3/autonomy/alarms', {
        title: title || '约定提醒',
        tier,
        delayMin: isMin ? Number(raw) : 0,
        targetTime: isMin ? '' : raw,
      }, '⏰ 已创建事件闹钟');
      if (r?.ok) {
        document.getElementById('acNewAlarmTitle').value = '';
        document.getElementById('acNewAlarmTime').value = '';
      }
    });

    document.getElementById('acAlarmsList')?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-ac-cancel-alarm]');
      if (!btn) return;
      const r = await api(`/api/v3/autonomy/alarms/${encodeURIComponent(btn.dataset.acCancelAlarm)}`, 'DELETE');
      if (r?.snapshot) renderSnapshot(r.snapshot);
      toast('🗑 已取消事件闹钟');
    });

    document.getElementById('acMoodResetBtn')?.addEventListener('click', async () => {
      if (typeof window.confirm === 'function' && !window.confirm('确认将猫猫当前心境归零至平稳基线？（仅用于高级调试）')) return;
      const r = await postAction('/api/v3/autonomy/mood/reset', {}, '✅ 已将心境归零至平稳基线');
      if (r?.snapshot) renderSnapshot(r.snapshot);
      if (typeof window.refreshMoodOrbView === 'function') void window.refreshMoodOrbView();
    });

    document.getElementById('acInterestRefreshBtn')?.addEventListener('click', () => void refreshInterestSeeds());
    document.getElementById('acInterestSeedsList')?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-ac-block-seed]');
      if (!btn) return;
      const kw = btn.getAttribute('data-ac-block-seed') || '';
      if (!kw) return;
      const r = await api('/api/v3/autonomy/interest-block', 'POST', { action: 'block', keyword: kw });
      if (r?.ok) {
        renderInterestSeeds(r);
        toast(`已屏蔽兴趣种子：${kw}`);
      }
    });
    document.getElementById('acInterestBlockedList')?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-ac-unblock-seed]');
      if (!btn) return;
      const kw = btn.getAttribute('data-ac-unblock-seed') || '';
      if (!kw) return;
      const r = await api('/api/v3/autonomy/interest-block', 'POST', { action: 'unblock', keyword: kw });
      if (r?.ok) {
        renderInterestSeeds(r);
        toast(`已恢复兴趣种子：${kw}`);
      }
    });

    document.getElementById('acExportBtn')?.addEventListener('click', async () => {
      const r = await api('/api/v3/autonomy/export');
      if (!r?.ok) return;
      const blob = new Blob([JSON.stringify(r.config, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `autonomy-v3-config-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
    document.getElementById('acImportBtn')?.addEventListener('click', () => document.getElementById('acImportFile')?.click());
    document.getElementById('acImportFile')?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        await postAction('/api/v3/autonomy/import', { config: parsed }, '✅ 配置已导入');
        await fetchStatus({ forceHydrate: true });
      } catch (err) {
        toast('⚠️ 导入失败：' + (err?.message ?? err));
      } finally {
        ev.target.value = '';
      }
    });
  }

  function renderInterestSeeds(data) {
    const seedsBox = document.getElementById('acInterestSeedsList');
    const blockedBox = document.getElementById('acInterestBlockedList');
    const seeds = Array.isArray(data?.seeds) ? data.seeds : [];
    const blocked = Array.isArray(data?.blockedKeywords) ? data.blockedKeywords : [];
    if (seedsBox) {
      seedsBox.innerHTML = seeds.length
        ? seeds.map((s) => `<button type="button" class="small" data-ac-block-seed="${esc(s.term)}" title="点击一键屏蔽">${esc(s.term)} ×</button>`).join('')
        : '<span class="meta">暂无公开兴趣种子</span>';
    }
    if (blockedBox) {
      blockedBox.innerHTML = blocked.length
        ? blocked.map((kw) => `<button type="button" class="small" style="opacity:.6;text-decoration:line-through" data-ac-unblock-seed="${esc(kw)}" title="点击恢复">${esc(kw)}</button>`).join('')
        : '';
    }
  }

  async function refreshInterestSeeds() {
    try {
      const r = await api('/api/v3/autonomy/interest-seeds');
      if (r?.ok) renderInterestSeeds(r);
    } catch {}
  }

  function stopAutonomyCenterTimers() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (fallbackPollTimer) { clearInterval(fallbackPollTimer); fallbackPollTimer = null; }
    sse?.disconnect?.();
  }

  async function loadAutonomyCenter() {
    bindEvents();
    setSubTab(activeTab);
    await fetchStatus({ forceHydrate: true });
    void refreshInterestSeeds();
    void fetchSurfHub();
    void fetchNightReflections();
    void loadSemanticAuxConfig();
    if (typeof window.refreshPerceptionPanels === 'function') void window.refreshPerceptionPanels();
    stopAutonomyCenterTimers();

    const ssePill = document.getElementById('acSsePill');
    sse?.connect?.({
      onStatus: (st) => {
        if (!ssePill) return;
        ssePill.textContent = st === 'connected' ? 'SSE 实时' : (st === 'reconnecting' ? 'SSE 重连中' : 'SSE 连接中');
        ssePill.className = st === 'connected' ? 'pill g' : 'pill y';
      },
      onSnapshot: (snap) => {
        store.hydrateFromServer(snap.config, snap.version, { force: false });
        renderSnapshot(snap);
      },
      onEvent: () => {
        void fetchStatus({ forceHydrate: false });
      },
    });

    tickTimer = setInterval(() => {
      const ck = document.getElementById('acBjClock');
      if (ck) ck.textContent = `北京时间 ${formatBjTime(Date.now())}`;
    }, 1000);
    fallbackPollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && !store.getState().isDirty) {
        void fetchStatus({ forceHydrate: false });
      }
    }, 15_000);
  }

  window.loadAutonomyCenter = loadAutonomyCenter;
  window.stopAutonomyCenterTimers = stopAutonomyCenterTimers;
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/autonomy', () => ({ registered: true }));
}
