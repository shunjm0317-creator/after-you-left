/**
 * 「世界的尽头」主控视图 (public/views/features/world-end.js)
 *
 * 全插件唯一学习与 AI 蒸馏总入口：
 * - 顶部按需开启知情门禁 + 物理断电总开关（默认关闭；关闭时全链路采集、蒸馏与 3D 神经星环全部停止）
 * - 4 子标签：01 总览与数据源 (ANP MATRIX + 只读 3D 记忆神经星环) / 02 主人蒸馏档案 / 03 分群画风 / 04 黑话与梗词库
 * - 严格对接 /api/world-end/*、/api/memory-v3/snapshot（只读）、/api/group-styles*、/api/slang*
 */
(function initView_features_world_end(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const weState = {
      loaded: false,
      active: false,
      tab: 'overview', // overview | profile | groups | slang
      mode: 'matrix',  // matrix | orbital
      profileCat: 'all',
      profileState: 'confirmed',
      gsScope: '',
      gsStatus: '',
      slangStatus: 'confirmed',
      slangScope: 'all',
      slangQuery: '',
      worldEnd: null,
      memorySnapshot: null,
      groupStyles: null,
      slangData: null,
      logs: [],
      counter: 0,
      codeStep: 1,
      logTimer: 0,
    };

    let canvasCtrl = null;
    let mounted = false;
    const scrollbarSyncers = [];

    function scheduleSyncScrollbars() {
      if (!scrollbarSyncers.length) return;
      requestAnimationFrame(() => {
        for (const fn of scrollbarSyncers) {
          try { fn(); } catch {}
        }
      });
    }

    function initObsidianScrollbars() {
      const scrollers = document.querySelectorAll('#section-world-end [data-we-scrollbar]');
      scrollers.forEach((scroller) => {
        const host = scroller.closest('.we-scroll-host');
        if (!host || host.querySelector(':scope > .we-sbar')) return;

        const rail = document.createElement('div');
        rail.className = 'we-sbar';
        rail.setAttribute('aria-hidden', 'true');
        const thumb = document.createElement('div');
        thumb.className = 'we-sbar-thumb';
        rail.appendChild(thumb);
        host.appendChild(rail);

        let rafId = 0;
        let idleTimer = 0;
        let dragState = null;

        const sync = () => {
          rafId = 0;
          const ch = scroller.clientHeight;
          const sh = scroller.scrollHeight;
          const st = scroller.scrollTop;
          const maxScroll = Math.max(0, sh - ch);
          const overflow = ch > 0 && maxScroll > 2;

          rail.classList.toggle('is-overflow', overflow);
          host.classList.toggle('is-more-top', overflow && st > 4);
          host.classList.toggle('is-more-bottom', overflow && st < maxScroll - 4);
          if (!overflow) return;

          const trackH = rail.clientHeight || Math.max(24, ch - 16);
          const thumbH = Math.max(28, Math.min(Math.round(trackH * 0.78), Math.round((ch / sh) * trackH)));
          const travel = Math.max(0, trackH - thumbH);
          const y = maxScroll > 0 ? (st / maxScroll) * travel : 0;
          thumb.style.height = `${thumbH}px`;
          thumb.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
        };

        const scheduleSync = () => {
          if (rafId) return;
          rafId = requestAnimationFrame(sync);
        };

        scroller.addEventListener('scroll', () => {
          scheduleSync();
          rail.classList.add('is-scrolling');
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            idleTimer = 0;
            rail.classList.remove('is-scrolling');
          }, 720);
        }, { passive: true });

        thumb.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          const trackH = rail.clientHeight || Math.max(24, scroller.clientHeight - 16);
          const thumbH = thumb.offsetHeight || 28;
          const travel = Math.max(1, trackH - thumbH);
          dragState = {
            pointerId: ev.pointerId,
            startY: ev.clientY,
            startTop: scroller.scrollTop,
            maxScroll,
            travel,
          };
          rail.classList.add('is-dragging');
          try { thumb.setPointerCapture(ev.pointerId); } catch {}
        });

        thumb.addEventListener('pointermove', (ev) => {
          if (!dragState || ev.pointerId !== dragState.pointerId) return;
          const delta = ev.clientY - dragState.startY;
          const nextTop = dragState.startTop + (delta / dragState.travel) * dragState.maxScroll;
          scroller.scrollTop = Math.max(0, Math.min(dragState.maxScroll, nextTop));
          sync();
        });

        const endDrag = (ev) => {
          if (!dragState || (ev && ev.pointerId !== dragState.pointerId)) return;
          try { thumb.releasePointerCapture(dragState.pointerId); } catch {}
          dragState = null;
          rail.classList.remove('is-dragging');
        };
        thumb.addEventListener('pointerup', endDrag);
        thumb.addEventListener('pointercancel', endDrag);

        rail.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 || ev.target === thumb) return;
          ev.preventDefault();
          const rect = rail.getBoundingClientRect();
          const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          if (maxScroll <= 0) return;
          const thumbH = thumb.offsetHeight || 28;
          const travel = Math.max(1, rect.height - thumbH);
          const ratio = Math.max(0, Math.min(1, (ev.clientY - rect.top - thumbH / 2) / travel));
          scroller.scrollTo({ top: ratio * maxScroll, behavior: 'smooth' });
        });

        if (typeof ResizeObserver === 'function') {
          const ro = new ResizeObserver(() => scheduleSync());
          ro.observe(scroller);
          ro.observe(host);
        }
        if (typeof MutationObserver === 'function') {
          const mo = new MutationObserver(() => scheduleSync());
          mo.observe(scroller, { childList: true, subtree: true });
        }

        scrollbarSyncers.push(sync);
        scheduleSync();
      });
    }

    const CAT_LABELS = {
      emotional_playbook: { name: '情绪与安抚', cls: 'is-cyan' },
      subtext_bid_decoder: { name: '潜台词试探', cls: 'is-violet' },
      dyadic_resonance: { name: '专属默契', cls: 'is-indigo' },
      attachment_anchors_boundaries: { name: '安全感与雷区', cls: 'is-emerald' },
      blindspot_mirror: { name: '视角与盲区', cls: 'is-amber' },
      style: { name: '专属默契', cls: 'is-indigo' },
      interest: { name: '共同兴趣', cls: 'is-cyan' },
      rhythm: { name: '情绪与安抚', cls: 'is-violet' },
      blindspot: { name: '视角与盲区', cls: 'is-amber' },
    };

    function safeEsc(s) {
      if (typeof esc === 'function') return esc(s);
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function toast(msg) {
      if (typeof showConsoleToast === 'function') showConsoleToast(msg);
    }

    function isPoweredOn() {
      return Boolean(weState.worldEnd?.config?.enabled === true);
    }

    function pushRunLog(tag, text, tone) {
      const ts = new Date().toTimeString().slice(0, 8);
      weState.logs.unshift({ ts, tag, text, tone: tone || '' });
      if (weState.logs.length > 6) weState.logs.length = 6;
      renderRunLog();
    }

    function renderRunLog() {
      const box = document.getElementById('weRunLog');
      if (!box) return;
      if (!weState.logs.length) {
        box.innerHTML = '<div class="we-log-line"><span class="we-log-ts">--:--:--</span><span class="we-log-tag">STANDBY</span>物理断电休眠中，等待主人开启总开关</div>';
        return;
      }
      box.innerHTML = weState.logs.slice(0, 4).map((l) => (
        `<div class="we-log-line"><span class="we-log-ts">${safeEsc(l.ts)}</span>`
        + `<span class="we-log-tag ${safeEsc(l.tone)}">${safeEsc(l.tag)}</span>${safeEsc(l.text)}</div>`
      )).join('');
    }

    function syncPowerChrome() {
      const root = document.getElementById('section-world-end');
      if (!root) return;
      const on = isPoweredOn();
      root.dataset.powered = on ? 'on' : 'off';

      const stateBadge = document.getElementById('weStateBadge');
      if (stateBadge) stateBadge.textContent = on ? 'LIVE' : 'STANDBY';

      const btn = document.getElementById('wePowerToggleBtn');
      const lbl = document.getElementById('wePowerToggleLabel');
      if (btn) {
        btn.classList.toggle('is-off', !on);
        btn.setAttribute('aria-pressed', String(on));
      }
      if (lbl) lbl.textContent = on ? '总开关 ON' : '总开关 OFF';

      const notice = document.getElementById('weGateNotice');
      if (notice) {
        notice.textContent = on
          ? '● owner_private 隔离'
          : '已断电 · 0 Token';
      }

      const concEl = document.getElementById('weConcurrencyPill');
      if (concEl) {
        concEl.textContent = on ? '24 LANES · PARALLEL' : '0 LANES · IDLE';
        concEl.classList.toggle('is-live', on);
      }

      const distillBtn = document.getElementById('weDistillNowBtn');
      if (distillBtn) distillBtn.disabled = !on;

      if (canvasCtrl) canvasCtrl.setPowered(on);
      syncTelemetryTimer();
    }

    function syncTelemetryTimer() {
      if (weState.logTimer) {
        clearInterval(weState.logTimer);
        weState.logTimer = 0;
      }
      if (weState.active && isPoweredOn()) {
        weState.logTimer = setInterval(() => {
          if (!weState.active || !isPoweredOn()) return;
          weState.counter += 1;
          weState.codeStep = (weState.codeStep + 1) % 4;
          const cntEl = document.getElementById('weTelCounter');
          if (cntEl) cntEl.textContent = String(weState.counter).padStart(5, '0');
          renderCodeStateMachine();
        }, 3600);
      }
    }

    function renderCodeStateMachine() {
      const codeBox = document.getElementById('weCodeBox');
      if (!codeBox) return;
      const s = isPoweredOn() ? weState.codeStep : -1;
      const lines = [
        `<span class="we-ckw">async function</span> <span class="we-cfn">distill</span>(owner) {`,
        `  <span class="we-ckw">const</span> fp = <span class="we-cfn">scanZeroToken</span>(sources); <span class="we-ccm">// 0-Token</span>`,
        `  <span class="we-ckw">const</span> card = <span class="we-ckw">await</span> semanticAux.<span class="we-cfn">chatJson</span>(fp);`,
        `  <span class="we-ckw">if</span> (!gate.<span class="we-cfn">confirmed</span>(card)) <span class="we-ckw">return</span> <span class="we-cfn">hold</span>(card);`,
        `  vault.<span class="we-cfn">commit</span>(card, <span class="we-cstr">'owner_private'</span>);`,
        `}`,
      ];
      codeBox.innerHTML = lines.map((ln, idx) => (
        idx === s + 1 ? `<span class="we-cact">${ln}</span>` : `${ln}\n`
      )).join('');
    }

    function setWorldEndMode(nextMode) {
      weState.mode = nextMode === 'orbital' ? 'orbital' : 'matrix';
      const root = document.getElementById('section-world-end');
      if (root) root.dataset.mode = weState.mode;
      if (weState.mode === 'orbital' && weState.tab !== 'overview') {
        setWorldEndTab('overview', { keepMode: true });
      }
      const orbEl = document.getElementById('weOrbitalStage');
      if (orbEl) orbEl.hidden = weState.mode !== 'orbital';
      const matEl = document.getElementById('weMatrixStage');
      if (matEl) matEl.hidden = weState.mode === 'orbital';
      document.getElementById('weModeMatrixBtn')?.classList.toggle('is-active', weState.mode === 'matrix');
      document.getElementById('weModeOrbitalBtn')?.classList.toggle('is-active', weState.mode === 'orbital');
      if (canvasCtrl) canvasCtrl.setMode(weState.mode);
    }

    function setWorldEndTab(tab, { keepMode = false } = {}) {
      const valid = ['overview', 'profile', 'groups', 'slang'];
      weState.tab = valid.includes(tab) ? tab : 'overview';
      const root = document.getElementById('section-world-end');
      if (root) root.dataset.tab = weState.tab;

      document.querySelectorAll('#weSubTabs [data-we-tab]').forEach((b) => {
        const on = b.dataset.weTab === weState.tab;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      });

      const paneMap = {
        profile: 'wePaneProfile',
        groups: 'wePaneGroups',
        slang: 'wePaneSlang',
      };
      Object.entries(paneMap).forEach(([k, id]) => {
        const el = document.getElementById(id);
        if (el) el.hidden = weState.tab !== k;
      });

      const dock = document.getElementById('weTelemetryDock');
      if (dock) dock.hidden = weState.tab !== 'overview';

      if (weState.tab !== 'overview' && !keepMode) {
        setWorldEndMode('matrix');
      } else if (weState.tab === 'overview' && canvasCtrl) {
        requestAnimationFrame(() => canvasCtrl.rebuildFibers());
      }

      if (weState.tab === 'groups') void refreshGroupStyles();
      if (weState.tab === 'slang') void refreshSlang();
      scheduleSyncScrollbars();
    }

    // ================= RENDER MATRIX & TELEMETRY =================
    function renderMatrixColumns() {
      const d = weState.worldEnd || {};
      const sources = Array.isArray(d.sources) ? d.sources : [];
      const futureSlots = Array.isArray(d.futureSlots) ? d.futureSlots : [];
      const stats = d.stats || {};
      const prof = Array.isArray(d.ownerProfile) ? d.ownerProfile : [];
      const pendingCnt = prof.filter((x) => x.status === 'pending').length + (Number(stats.pendingDecoders) || 0);
      const confirmedProfCnt = prof.filter((x) => x.status === 'confirmed').length;
      const activeRole = String(d.activeRole || globalScope.lastKnownStatus?.role || '双子星猫');

      const pendingPill = document.getElementById('wePendingPill');
      if (pendingPill) {
        pendingPill.hidden = pendingCnt === 0;
        pendingPill.textContent = String(pendingCnt);
      }

      const dateEl = document.getElementById('weHeaderDate');
      if (dateEl) {
        const ds = new Date().toISOString().slice(0, 10);
        dateEl.textContent = `DISTILL v3 · ${ds} · OWNER VAULT`;
      }

      // Col 1: INPUT / CAPTURE (6 real source cards; clicking external sources jumps straight to 平台接入)
      const colIn = document.getElementById('weColInput');
      if (colIn) {
        const allInputs = [...sources.slice(0, 2), ...futureSlots.slice(0, 4)];
        colIn.innerHTML = allInputs.map((s, idx) => {
          const isSlot = s.status === 'planned' || s.slot === true;
          const pct = isSlot ? 10 : Math.min(100, Math.max(22, Math.round((Number(s.recent7d) || 12) / 2)));
          const jump = s.jumpTarget || (s.id === 'group_in' ? 'groups' : 'profile');
          const rightLabel = s.jumpTarget
            ? (isSlot ? '去接入 ↗' : '已接入')
            : (isPoweredOn() ? '运行中' : '休眠');
          return `<div class="we-node-card${isSlot ? ' is-slot' : ''}" data-we-node="in-${idx}" data-we-jump="${safeEsc(jump)}">`
            + `<div class="we-card-top"><span class="we-badge is-emerald">${safeEsc(s.label)}</span><span class="we-slug we-mono">${safeEsc(s.slug || s.id)}</span></div>`
            + `<div class="we-kv-row we-mono"><span>total <b>${safeEsc(s.total ?? 0)}</b></span><div class="we-mini-bar"><div class="we-mini-fill we-fill-emerald" style="width:${pct}%"></div></div><span>7d <b>${safeEsc(s.recent7d ?? 0)}</b></span></div>`
            + `<div class="we-kv-row we-mono"><span>${safeEsc(s.lastAt || (isSlot ? '平台接入' : '刚刚'))}</span><b>${safeEsc(rightLabel)}</b></div>`
            + `</div>`;
        }).join('');
      }

      // Col 2: DISTILL / GATE (6 lanes — v3.0 Dual-Track + 3d/7d Drift)
      const colGate = document.getElementById('weColGate');
      const on = isPoweredOn();
      const dotCls = on ? 'is-ok' : 'is-off';
      const runCls = on ? 'is-run' : 'is-off';
      const driftDays = Number(d.config?.driftCompareIntervalDays) === 3 ? 3 : 7;
      if (colGate) {
        const lanes = [
          { name: '0-Token 生命雷达', jump: 'profile', s1: 'Burst-Turn + L2 密码', t1: d.lastDistillTime || '0ms', s2: 'PC/手机双端轨迹', t2: '0-LLM', d2: dotCls },
          { name: '每日全景联合蒸馏', jump: 'profile:rolling', s1: `待办 ${stats.openTodos ?? 0} · 心情 ${(d.moodJournal || []).length}天`, t1: 'PANORAMA', s2: 'QQ+微信+抖音+X+双端App', t2: 'AUTO', d2: runCls },
          { name: '低频底色重铸', jump: 'profile:anchor', s1: '黄金切片 Map-Reduce', t1: d.anchorJob?.status || '待命', s2: `底色与密码 ${confirmedProfCnt}`, t2: 'ANCHOR', d2: dotCls },
          { name: '定时底色对比', jump: 'profile:drift', s1: `周期 ${driftDays} 天自动接力`, t1: `${driftDays}D`, s2: `体检报告 ${(d.driftReports || []).length} 份`, t2: 'DIFF', d2: runCls },
          { name: '分群画风学习', jump: 'groups', s1: '白名单群采样', t1: '独立', s2: `自动学习 ${stats.groupAutoLearn ? 'ON' : 'OFF'}`, t2: 'GROUP', d2: dotCls },
          { name: '黑话与梗提取', jump: 'slang', s1: 'PMI 0-Token 预筛', t1: '0ms', s2: 'web-search 释义', t2: '原生', d2: dotCls },
        ];
        colGate.innerHTML = lanes.map((l, idx) => (
          `<div class="we-node-card" data-we-node="gate-${idx}" data-we-jump="${l.jump}">`
          + `<div class="we-card-top"><span class="we-badge is-violet">${safeEsc(l.name)}</span><span class="we-slug we-mono">Lane</span></div>`
          + `<div class="we-lane-steps we-mono">`
          + `<div class="we-lane-step"><span class="we-lane-left"><span class="we-dot ${dotCls}"></span>${safeEsc(l.s1)}</span><span>${safeEsc(l.t1)}</span></div>`
          + `<div class="we-lane-step"><span class="we-lane-left"><span class="we-dot ${l.d2}"></span>${safeEsc(l.s2)}</span><span>${safeEsc(l.t2)}</span></div>`
          + `</div></div>`
        )).join('');
      }

      // Col 3: VAULT / PROFILE (7 cards with P-03 indigo hero)
      const colVault = document.getElementById('weColVault');
      if (colVault) {
        const vaults = [
          { code: 'P01', name: 'P-01 生命与双端', total: d.vitals?.effectiveTurns ?? 0, d7: (d.deviceUsageSummary?.pcTotalMin ?? 0) + (d.deviceUsageSummary?.mobileTotalMin ?? 0), pct: 76, jump: 'profile:anchor' },
          { code: 'P02', name: 'P-02 L2 情绪密码', total: stats.verifiedDecoders ?? 0, d7: stats.pendingDecoders ?? 0, pct: 80, jump: 'profile:anchor' },
          { code: 'P03', name: 'P-03 核心底色锚点', total: confirmedProfCnt, d7: pendingCnt, pct: 92, jump: 'profile:anchor', hero: true },
          { code: 'P04', name: 'P-04 待办与心情流', total: stats.openTodos ?? 0, d7: (d.moodJournal || []).length, pct: 72, jump: 'profile:rolling' },
          { code: 'P05', name: 'P-05 漂移体检报告', total: (d.driftReports || []).length, d7: stats.tombstones ?? 0, pct: 56, jump: 'profile:drift' },
          { code: 'G10', name: 'G-10 分群画风', total: stats.groupStylesApproved ?? 4, d7: stats.groupStylesPending ?? 1, pct: 64, jump: 'groups' },
          { code: 'S20', name: 'S-20 黑话词库', total: stats.slangConfirmed ?? 12, d7: stats.slangCandidate ?? 3, pct: 84, jump: 'slang' },
        ];
        colVault.innerHTML = vaults.map((v, idx) => (
          `<div class="we-node-card${v.hero ? ' is-hero' : ''}" data-we-node="v-${idx}" data-we-jump="${v.jump}">`
          + `<div class="we-card-top"><span class="we-badge ${v.hero ? 'is-indigo' : 'is-amber'}">${safeEsc(v.name)}</span><span class="we-slug we-mono">${v.code}</span></div>`
          + `<div class="we-kv-row we-mono"><span>total <b>${safeEsc(v.total)}</b></span><div class="we-mini-bar"><div class="we-mini-fill ${v.hero ? 'we-fill-indigo' : 'we-fill-amber'}" style="width:${v.pct}%"></div></div><span>7d <b>${safeEsc(v.d7)}</b></span></div>`
          + `</div>`
        )).join('');
      }

      // Col 4: OUTPUT / FEEDBACK (5 cyan cards)
      const colOut = document.getElementById('weColOutput');
      if (colOut) {
        const outs = [
          { name: '主人私聊专属', tag: 'PRIVATE', left: '群聊泄露 <b>0</b>', right: 'LOCK', pct: 100, jump: 'profile' },
          { name: '待确认档案', tag: 'GATE', left: `待审 <b style="color:#fbbf24">${pendingCnt}</b>`, right: `已入库 ${confirmedProfCnt}`, pct: Math.min(100, 30 + confirmedProfCnt * 8), jump: 'profile' },
          { name: '人格盲区提醒', tag: 'PERSONA', left: `角色 <b>${safeEsc(activeRole)}</b>`, right: '自然演绎', pct: 76, jump: 'profile' },
          { name: '群聊画风适配', tag: 'STYLE', left: `生效 <b>${stats.groupStylesApproved ?? 4}</b>`, right: '分群隔离', pct: 66, jump: 'groups' },
          { name: '黑话玩梗权限', tag: 'SLANG', left: `仅理解 <b>${stats.slangUnderstandOnly ?? 7}</b>`, right: `可玩梗 <b>${stats.slangCanUse ?? 5}</b>`, pct: 80, jump: 'slang' },
        ];
        colOut.innerHTML = outs.map((o, idx) => (
          `<div class="we-node-card" data-we-node="out-${idx}" data-we-jump="${o.jump}">`
          + `<div class="we-card-top"><span class="we-badge is-cyan">${safeEsc(o.name)}</span><span class="we-slug we-mono">${o.tag}</span></div>`
          + `<div class="we-kv-row we-mono"><span>${o.left}</span><div class="we-mini-bar"><div class="we-mini-fill we-fill-cyan" style="width:${o.pct}%"></div></div><span>${o.right}</span></div>`
          + `</div>`
        )).join('');
      }

      // Bind matrix card hover & click drill-down
      document.querySelectorAll('#weMatrixStage .we-node-card').forEach((card) => {
        card.addEventListener('mouseenter', () => canvasCtrl?.setHoveredCard(card.dataset.weNode));
        card.addEventListener('mouseleave', () => canvasCtrl?.setHoveredCard(null));
        card.addEventListener('click', () => {
          const targetTab = card.dataset.weJump || '';
          if (!targetTab) return;
          if (targetTab.startsWith('channels:')) {
            const chTab = targetTab.slice('channels:'.length);
            const sub = chTab === 'qq' ? 'section-perception-wechat-moect' : '';
            globalScope.setConsolePage?.('channels', { focus: true });
            globalScope.setBlueprintHubTab?.('channels', chTab, { subTarget: sub, animate: true, hydrate: true });
            return;
          }
          if (targetTab.startsWith('profile:')) {
            const track = targetTab.slice('profile:'.length);
            setWorldEndTab('profile');
            globalScope.WorldEndV3Panels?.setTrack?.(track);
            return;
          }
          setWorldEndTab(targetTab);
        });
      });

      renderTelemetryDock(pendingCnt);
      if (canvasCtrl) requestAnimationFrame(() => canvasCtrl.rebuildFibers());
    }

    function renderTelemetryDock(pendingCnt) {
      const d = weState.worldEnd || {};
      const on = isPoweredOn();
      const sources = [...(d.sources || []).slice(0, 2), ...(d.futureSlots || []).slice(0, 3)];

      const disp = document.getElementById('weDispatchRows');
      if (disp) {
        disp.innerHTML = sources.map((s) => {
          const isSlot = s.status === 'planned' || s.slot === true;
          const pct = isSlot ? 4 : Math.min(100, Math.max(24, Math.round((Number(s.recent7d) || 10) / 2)));
          return `<div class="we-dispatch-row"><span>${safeEsc(s.shortLabel || s.label)}</span>`
            + `<div class="we-d-track"><div class="we-d-fill ${s.id === 'owner_priv' ? 'is-em' : ''}" style="width:${pct}%"></div></div>`
            + `<span>${safeEsc(s.recent7d ?? 0)}</span>`
            + `<span style="color:${isSlot ? '#68738a' : (on ? '#34d399' : '#fbbf24')}">${isSlot ? '插槽' : (on ? '完成' : '休眠')}</span></div>`;
        }).join('');
      }

      renderCodeStateMachine();

      const nodesBox = document.getElementById('weNodesList');
      if (nodesBox) {
        const dot = on ? 'is-ok' : 'is-off';
        nodesBox.innerHTML = [
          ['0-Token 指纹引擎', on ? '0ms' : 'OFF'],
          ['semanticAux 无状态', on ? '就绪' : 'OFF'],
          ['web-search 释义', on ? '原生' : 'OFF'],
          ['owner_private 墙', '锁定'],
        ].map(([name, meta]) => (
          `<div class="we-node-row"><span class="we-node-left"><span class="we-dot ${name.includes('墙') ? 'is-ok' : dot}"></span>${name}</span><span class="we-node-meta we-mono">${meta}</span></div>`
        )).join('');
      }

      const memCards = Array.isArray(weState.memorySnapshot?.cards) ? weState.memorySnapshot.cards.length : 0;
      const memEdges = Array.isArray(weState.memorySnapshot?.edges) ? weState.memorySnapshot.edges.length : 0;
      const profCnt = Array.isArray(d.ownerProfile) ? d.ownerProfile.length : 0;
      const cntEl = document.getElementById('weTelCounts');
      if (cntEl) cntEl.textContent = `${memCards + profCnt} 记忆星点 / ${memEdges} 真实神经边`;

      const pendEl = document.getElementById('weTelPending');
      if (pendEl) pendEl.textContent = String(pendingCnt);

      if (!weState.counter) {
        weState.counter = Number(d.stats?.telemetryTicks) || (memCards * 24 + profCnt * 19 + 180);
      }
      const telEl = document.getElementById('weTelCounter');
      if (telEl) telEl.textContent = String(weState.counter).padStart(5, '0');
    }

    // ================= RENDER TAB 02: OWNER PROFILE (v2.0) =================
    function renderProfileTab() {
      const d = weState.worldEnd || {};
      const fp = d.fingerprint || {};
      const v = d.vitals || {};
      const cfg = d.config || {};
      const items = Array.isArray(d.ownerProfile) ? d.ownerProfile : [];
      const tombstones = Array.isArray(d.tombstones) ? d.tombstones : [];

      const fpBox = document.getElementById('weFingerprintBox');
      if (fpBox) {
        const metrics = [
          {
            label: '回合字数分布 (28d慢基线)',
            val: v.turnLengthRange || (fp.p50 ? `中位 ${fp.p50} 字` : '待采样校准'),
            pct: Math.min(100, Math.round((v.turnP50 || fp.avgChars || 0) * 3.5)),
            fill: 'we-fill-emerald',
          },
          {
            label: '气泡连发节律 (持久化)',
            val: v.cadenceLabel || fp.punctuationStyle || '采样中',
            pct: Math.min(100, Math.round((v.burstLenEwma || 1.5) * 28)),
            fill: 'we-fill-cyan',
          },
          {
            label: '近期状态偏移 (2d快窗)',
            val: v.fastStateLabel || '与长期基线平稳一致',
            pct: v.lengthState && v.lengthState !== 'STABLE' ? 86 : (v.absenceAlert ? 92 : 42),
            fill: v.absenceAlert || v.acuteState === 'ACUTE_TERSE_DROP' ? 'we-fill-amber' : 'we-fill-indigo',
          },
          {
            label: '唯一作息睡眠窗 (circadian)',
            val: `${v.circadianSleepWindow || fp.peakWindow || '校准中'} · ${v.circadianConfidence ?? 0}%`,
            pct: v.circadianConfidence ?? 60,
            fill: 'we-fill-amber',
          },
          {
            label: '互动温度与买账度',
            val: v.receptivityLabel || '积累主动互动中',
            pct: v.receptivityPct ?? 55,
            fill: 'we-fill-emerald',
          },
          {
            label: '三阶漏斗与档案健康',
            val: `生效 ${v.verifiedCount ?? 0} · 待审 ${v.pendingApprovalCount ?? 0} · 假说 ${v.hypothesisCount ?? 0} · 墓碑 ${tombstones.length}`,
            pct: Math.min(100, Math.max(15, (v.verifiedCount ?? 0) * 12)),
            fill: 'we-fill-indigo',
          },
        ];
        fpBox.innerHTML = metrics.map((m) => (
          `<div class="we-fp-card"><div class="we-fp-top"><span>${safeEsc(m.label)}</span><b class="we-mono">${safeEsc(m.val)}</b></div>`
          + `<div class="we-mini-bar"><div class="we-mini-fill ${m.fill}" style="width:${m.pct}%"></div></div></div>`
        )).join('');
      }

      const bsEl = document.getElementById('weCfgBlindspot');
      if (bsEl) bsEl.checked = cfg.blindspotObserve !== false;
      const adEl = document.getElementById('weCfgAutoDistill');
      if (adEl) adEl.checked = cfg.autoDistill === true;
      const dtEl = document.getElementById('weCfgDailyTime');
      if (dtEl) dtEl.value = String(cfg.dailyDistillTime || '');

      const confirmedCnt = items.filter((x) => x.status === 'confirmed').length;
      const pendingCnt = items.filter((x) => x.status === 'pending' || x.status === 'review').length;
      const hypCnt = items.filter((x) => x.status === 'hypothesis').length;
      const metaEl = document.getElementById('weProfileSummaryMeta');
      if (metaEl) {
        metaEl.textContent = `生效 ${confirmedCnt} · 待审 ${pendingCnt} · 假说 ${hypCnt} · 墓碑 ${tombstones.length}`;
      }

      const stateBtns = document.querySelectorAll('#weProfileStateFilters [data-we-pstate]');
      stateBtns.forEach((b) => {
        const st = b.dataset.wePstate;
        b.classList.toggle('is-active', st === weState.profileState);
        if (st === 'confirmed') b.textContent = `已生效 (${confirmedCnt})`;
        else if (st === 'pending') b.textContent = `待你确认 (${pendingCnt})`;
        else if (st === 'hypothesis') b.textContent = `观察假说池 (${hypCnt})`;
        else if (st === 'tombstones') b.textContent = `墓碑防复学 (${tombstones.length})`;
      });

      globalScope.WorldEndV3Panels?.render?.(d, { onRefresh: refreshWorldEnd });
      const listEl = document.getElementById('weProfileList');
      if (!listEl) return;

      if (weState.profileState === 'tombstones') {
        const tbFiltered = weState.profileCat === 'all'
          ? tombstones
          : tombstones.filter((t) => t.dimension === weState.profileCat);
        if (!tbFiltered.length) {
          listEl.innerHTML = '<div class="we-item-card"><p class="we-item-body">当前暂无防复学墓碑；你删除或拒绝的误判条目会自动锁在这里 90 天防复学。</p></div>';
          return;
        }
        listEl.innerHTML = tbFiltered.map((tb) => {
          const cat = CAT_LABELS[tb.dimension] || { name: tb.dimensionLabel || tb.dimension, cls: 'is-amber' };
          return `<div class="we-item-card is-tombstone" data-we-tomb-id="${safeEsc(tb.id)}">`
            + `<div class="we-item-head">`
            + `<div class="we-item-title"><span class="we-badge ${cat.cls}">${safeEsc(cat.name)}</span><strong>${safeEsc(tb.title || '已封存观察')}</strong>`
            + `<span class="we-mono we-muted">90天防复学锁定</span></div>`
            + `<div class="we-item-actions"><button type="button" class="we-btn-sm" data-we-tomb-act="unseal">解除封存</button></div></div>`
            + `<p class="we-item-body">${safeEsc(tb.summary || '')}</p></div>`;
        }).join('');
        return;
      }

      const filtered = items.filter((it) => {
        const dim = it.dimension || it.category;
        if (weState.profileCat !== 'all' && dim !== weState.profileCat) return false;
        if (weState.profileState === 'confirmed') return it.status === 'confirmed';
        if (weState.profileState === 'pending') return it.status === 'pending' || it.status === 'review';
        if (weState.profileState === 'hypothesis') return it.status === 'hypothesis';
        return true;
      });

      if (!filtered.length) {
        const emptyHint = weState.profileState === 'pending'
          ? '当前暂无待你确认的高敏条目（盲区/硬雷区/演化替换会在此等待你的确认）。'
          : (weState.profileState === 'hypothesis'
            ? '观察假说池为空；新的单次弱观察会先在此沉淀，跨 3 个生物日印证后才会晋升。'
            : '当前维度暂无已生效档案，可点击顶部「⚡ 立即蒸馏」或在上方手动录入。');
        listEl.innerHTML = `<div class="we-item-card"><p class="we-item-body">${emptyHint}</p></div>`;
        return;
      }

      listEl.innerHTML = filtered.map((it) => {
        const dim = it.dimension || it.category;
        const cat = CAT_LABELS[dim] || { name: it.dimensionLabel || dim || '观察', cls: 'is-cyan' };
        const isPending = it.status === 'pending' || it.status === 'review';
        const isHyp = it.status === 'hypothesis';
        const scopeTag = it.scope === 'persona_bound'
          ? `角色专属${it.personaId ? `·${it.personaId}` : ''}`
          : '跨卡通用';
        const progressMeta = isHyp
          ? `假说观察中 · 跨 ${it.distinctPosDays ?? 1}/3 生物日 · LCB ${(it.lcb20 ?? 0).toFixed(2)}`
          : (it.status === 'review'
            ? `反证复核中 (r=${(it.rContra ?? 0).toFixed(2)})`
            : (isPending ? '待主人确认' : `已生效 · 跨 ${it.distinctPosDays ?? 1} 天 · LCB ${(it.lcb20 ?? 0.6).toFixed(2)}`));
        const sigText = Array.isArray(it.surfaceSignals) && it.surfaceSignals.length
          ? `<div class="we-meta-row we-mono">触发线索：${safeEsc(it.surfaceSignals.join(' / '))}</div>`
          : '';
        const trackTag = it.distillTrack === 'anchor'
          ? `<span class="we-scope-pill we-mono">ANCHOR${it.crossSourceCnt > 1 ? ` · ×${it.crossSourceCnt}源` : ''}</span>`
          : '';
        return `<div class="we-item-card${isPending ? ' is-pending' : (isHyp ? ' is-hypothesis' : '')}" data-we-prof-id="${safeEsc(it.id)}">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><span class="we-badge ${cat.cls}">${safeEsc(cat.name)}</span>`
          + trackTag
          + `<span class="we-scope-pill we-mono">${safeEsc(scopeTag)}</span>`
          + `<strong>${safeEsc(it.title || '未命名观察')}</strong>`
          + `<span class="we-mono we-muted">${safeEsc(progressMeta)}</span></div>`
          + `<div class="we-item-actions">`
          + ((isPending || isHyp) ? `<button type="button" class="we-btn-primary we-btn-sm" data-we-prof-act="confirm">${isHyp ? '提前转正' : '确认生效'}</button>` : '')
          + `<button type="button" class="we-btn-sm" data-we-prof-act="edit">编辑</button>`
          + `<button type="button" class="we-btn-sm is-danger" data-we-prof-act="delete">删入墓碑</button>`
          + `</div></div>`
          + `<p class="we-item-body">${safeEsc(it.text || '')}</p>`
          + sigText
          + `</div>`;
      }).join('');
    }

    // ================= RENDER TAB 03: GROUP STYLES =================
    function renderGroupStylesTab() {
      const data = weState.groupStyles || {};
      const cfg = data.config || {};
      const stats = data.stats || {};
      const groups = Array.isArray(data.groups) ? data.groups : [];
      const items = Array.isArray(data.items) ? data.items : [];

      const badge = document.getElementById('weGsStatsBadge');
      if (badge) badge.textContent = `待审 ${stats.pending ?? 0} · 已启用 ${stats.approved ?? 0}`;

      const enEl = document.getElementById('weGsEnabled');
      if (enEl) enEl.checked = cfg.enabled !== false;
      const alEl = document.getElementById('weGsAutoLearn');
      if (alEl) alEl.checked = cfg.autoLearn === true;

      const gList = document.getElementById('weGsGroupList');
      if (gList) {
        const rows = [{ key: '', label: '全部白名单群' }, ...groups];
        gList.innerHTML = rows.map((g) => (
          `<button type="button" class="we-group-btn${weState.gsScope === g.key ? ' is-active' : ''}" data-we-gs-group="${safeEsc(g.key)}">`
          + `<span>${safeEsc(g.label || g.key)}</span><span class="we-mono we-muted">${safeEsc(g.key ? g.key.replace(/^group:/, '') : 'ALL')}</span></button>`
        )).join('');
      }

      const activeGroup = groups.find((g) => g.key === weState.gsScope);
      const titleEl = document.getElementById('weGsActiveGroupTitle');
      if (titleEl) titleEl.textContent = activeGroup ? `分群画风 · ${activeGroup.label || activeGroup.key}` : '全部白名单群画风';

      const listEl = document.getElementById('weGsItemsList');
      if (!listEl) return;
      if (!items.length) {
        listEl.innerHTML = '<div class="we-item-card"><p class="we-item-body">暂无分群画风条目；选择一个白名单群点击「✨ 提炼当前群画风」或在上方手动添加。</p></div>';
        return;
      }

      listEl.innerHTML = items.map((it) => {
        const stCls = it.status === 'approved' ? 'is-emerald' : (it.status === 'rejected' ? 'is-amber' : 'is-violet');
        const stLbl = it.status === 'approved' ? '已批准' : (it.status === 'rejected' ? '已拒绝' : '待审核');
        return `<div class="we-item-card${it.status === 'pending' ? ' is-pending' : ''}" data-we-gs-id="${safeEsc(it.id)}">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><span class="we-badge ${stCls}">${stLbl}</span><code class="we-mono we-muted">${safeEsc(it.scope)}</code><strong>${safeEsc(it.situation)}</strong></div>`
          + `<div class="we-item-actions">`
          + (it.status !== 'approved' ? `<button type="button" class="we-btn-primary we-btn-sm" data-we-gs-act="approve">批准</button>` : '')
          + (it.status !== 'rejected' ? `<button type="button" class="we-btn-sm" data-we-gs-act="reject">拒绝</button>` : '')
          + (it.status !== 'pending' ? `<button type="button" class="we-btn-sm" data-we-gs-act="pending">撤回待审</button>` : '')
          + `<button type="button" class="we-btn-sm is-danger" data-we-gs-act="delete">删除</button>`
          + `</div></div>`
          + `<p class="we-item-body">画风表达：${safeEsc(it.expression)}${it.sample ? ' ｜ 参考原话：' + safeEsc(it.sample) : ''}</p>`
          + `</div>`;
      }).join('');
    }

    // ================= RENDER TAB 04: SLANG =================
    function renderSlangTab() {
      const data = weState.slangData || {};
      const cfg = data.config || {};
      const entries = Array.isArray(data.entries) ? data.entries : [];

      const enEl = document.getElementById('weSlangEnabled');
      if (enEl) enEl.checked = cfg.enabled === true;
      const aeEl = document.getElementById('weSlangAutoExtract');
      if (aeEl) aeEl.checked = cfg.autoExtract === true;
      const arEl = document.getElementById('weSlangAutoResearch');
      if (arEl) arEl.checked = cfg.autoResearch === true;

      const q = weState.slangQuery.toLowerCase();
      const filtered = entries.filter((e) => {
        if ((e.status || 'candidate') !== weState.slangStatus) return false;
        const sc = String(e.scope || 'global');
        if (weState.slangScope === 'private' && !sc.includes('private')) return false;
        if (weState.slangScope === 'group' && !sc.startsWith('group')) return false;
        if (weState.slangScope === 'global' && sc !== 'global') return false;
        if (q) {
          const hay = `${e.content || ''} ${e.meaning || ''} ${e.usage || ''} ${sc}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const listEl = document.getElementById('weSlangList');
      if (!listEl) return;
      if (!filtered.length) {
        listEl.innerHTML = '<div class="we-item-card"><p class="we-item-body">当前筛选条件下暂无黑话词条，可在上方直接手动添加或触发 PMI 预筛。</p></div>';
        return;
      }

      listEl.innerHTML = filtered.map((e) => {
        const mode = e.usageMode === 'can_use' ? 'can_use' : 'understand_only';
        const scope = String(e.scope || 'global');
        const scopeLabel = scope.includes('private') ? '主人私聊 (owner_private)' : (scope === 'global' ? '全局通用' : scope);
        const scopeCls = scope.includes('private') ? 'is-indigo' : (scope === 'global' ? 'is-cyan' : 'is-violet');
        return `<div class="we-item-card" data-we-slang-id="${safeEsc(e.id)}">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><strong>${safeEsc(e.content)}</strong>`
          + `<span class="we-badge ${scopeCls}">${safeEsc(scopeLabel)}</span>`
          + `<span class="we-mono we-muted">出现 ${safeEsc(e.count ?? 1)} 次</span></div>`
          + `<div class="we-item-actions">`
          + `<button type="button" class="we-btn-sm ${mode === 'can_use' ? 'is-can-use' : 'is-understand'}" data-we-slang-act="toggle-mode" data-next-mode="${mode === 'can_use' ? 'understand_only' : 'can_use'}" title="点击切换机器人使用权限">${mode === 'can_use' ? '可玩梗 ⇄' : '仅理解 ⇄'}</button>`
          + (e.status === 'candidate' ? `<button type="button" class="we-btn-primary we-btn-sm" data-we-slang-act="confirm">确认转正</button>` : '')
          + (e.status === 'candidate' ? `<button type="button" class="we-btn-sm" data-we-slang-act="reject">拒绝</button>` : '')
          + (e.status === 'rejected' ? `<button type="button" class="we-btn-sm" data-we-slang-act="restore">恢复候选</button>` : '')
          + `<button type="button" class="we-btn-sm is-danger" data-we-slang-act="delete">删</button>`
          + `</div></div>`
          + `<p class="we-item-body">${safeEsc(e.meaning || '（待联网释义或手动补充）')}${e.usage ? ' ｜ 用法：' + safeEsc(e.usage) : ''}</p>`
          + `</div>`;
      }).join('');
    }

    // ================= DATA FETCHERS =================
    async function refreshWorldEnd() {
      try {
        const [weRes, memRes] = await Promise.all([
          api('/api/world-end/state'),
          api('/api/memory-v3/snapshot').catch(() => null),
        ]);
        if (weRes && weRes.ok) {
          weState.worldEnd = weRes;
          weState.loaded = true;
          if (Array.isArray(weRes.recentLogs) && !weState.logs.length) {
            weState.logs = weRes.recentLogs.slice(0, 6);
          }
        }
        if (memRes && memRes.ok) {
          weState.memorySnapshot = memRes;
        }
        if (canvasCtrl) {
          canvasCtrl.setMemoryGraphData(weState.memorySnapshot, weState.worldEnd?.ownerProfile || []);
        }
        syncPowerChrome();
        renderRunLog();
        renderMatrixColumns();
        renderProfileTab();
        scheduleSyncScrollbars();
      } catch {}
    }

    async function refreshGroupStyles() {
      try {
        const q = new URLSearchParams();
        if (weState.gsScope) q.set('scope', weState.gsScope);
        if (weState.gsStatus) q.set('status', weState.gsStatus);
        const r = await api(`/api/group-styles?${q.toString()}`);
        if (r && r.ok) {
          weState.groupStyles = r;
          renderGroupStylesTab();
          scheduleSyncScrollbars();
        }
      } catch {}
    }

    async function refreshSlang() {
      try {
        const r = await api('/api/slang');
        if (r && r.ok) {
          weState.slangData = r;
          renderSlangTab();
          scheduleSyncScrollbars();
        }
      } catch {}
    }

    // ================= EVENT BINDING =================
    async function toggleMasterPower(nextOn) {
      const r = await api('/api/world-end/config', 'POST', { enabled: Boolean(nextOn) });
      if (!r || !r.ok) {
        toast('❌ 切换物理开关失败');
        return;
      }
      if (!weState.worldEnd) weState.worldEnd = {};
      weState.worldEnd.config = r.config || { ...(weState.worldEnd.config || {}), enabled: Boolean(nextOn) };
      pushRunLog(nextOn ? '通电' : '断电', nextOn ? '全链路已激活 · 0-Token 指纹与记忆神经星环就绪' : '物理总开关关闭 · 采集、蒸馏与星环全部停摆', nextOn ? '' : 'is-a');
      syncPowerChrome();
      renderMatrixColumns();
    }

    function bindEventsOnce() {
      if (mounted) return;
      mounted = true;

      initObsidianScrollbars();

      if (typeof globalScope.createWorldEndCanvasController === 'function') {
        canvasCtrl = globalScope.createWorldEndCanvasController({
          matrixStage: document.getElementById('weMatrixStage'),
          fiberCanvas: document.getElementById('weFiberCanvas'),
          orbitalStage: document.getElementById('weOrbitalStage'),
          orbitalCanvas: document.getElementById('weOrbitalCanvas'),
        });
      }

      document.getElementById('wePowerToggleBtn')?.addEventListener('click', () => {
        void toggleMasterPower(!isPoweredOn());
      });

      document.getElementById('weModeMatrixBtn')?.addEventListener('click', () => setWorldEndMode('matrix'));
      document.getElementById('weModeOrbitalBtn')?.addEventListener('click', () => setWorldEndMode('orbital'));
      document.getElementById('weTelOrbitalTrigger')?.addEventListener('click', () => setWorldEndMode('orbital'));

      document.getElementById('weSubTabs')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-tab]');
        if (btn) setWorldEndTab(btn.dataset.weTab);
      });

      document.getElementById('weOrbitalFilters')?.addEventListener('click', (ev) => {
        const layoutBtn = ev.target?.closest?.('[data-we-orb-layout]');
        if (layoutBtn) {
          const nextLayout = layoutBtn.dataset.weOrbLayout || 'sphere';
          document.querySelectorAll('#weOrbitalFilters [data-we-orb-layout]').forEach((b) => b.classList.toggle('is-active', b === layoutBtn));
          canvasCtrl?.setOrbitalLayout(nextLayout);
          return;
        }
        const chip = ev.target?.closest?.('[data-we-cluster]');
        if (!chip) return;
        document.querySelectorAll('#weOrbitalFilters .we-cluster-chip').forEach((c) => c.classList.toggle('is-active', c === chip));
        canvasCtrl?.setSelectedCluster(chip.dataset.weCluster || 'all');
      });

      document.getElementById('weDistillNowBtn')?.addEventListener('click', async function () {
        if (!isPoweredOn()) return;
        this.disabled = true;
        canvasCtrl?.triggerDistillSurge();
        try {
          const r = await api('/api/world-end/distill', 'POST', { trigger: 'manual', includeDriftIfDue: true });
          if (r && r.ok) {
            weState.counter += Number(r.deltaTicks) || 12;
            pushRunLog('全景蒸馏', r.summary || '完成今日多源全景联合蒸馏', 'is-p');
            toast(r.llmCalled ? '⚡ 全景蒸馏完成' : '⚡ 已刷新 0-Token 生命体征仪');
            await refreshWorldEnd();
          } else {
            toast('❌ ' + (r?.error || '全景蒸馏失败'));
          }
        } finally {
          this.disabled = !isPoweredOn();
        }
      });

      // Tab 02: Owner profile (v2.0)
      document.getElementById('weSaveCfgBtn')?.addEventListener('click', async () => {
        const payload = {
          blindspotObserve: document.getElementById('weCfgBlindspot')?.checked !== false,
          autoDistill: document.getElementById('weCfgAutoDistill')?.checked === true,
          dailyDistillTime: String(document.getElementById('weCfgDailyTime')?.value || '').trim(),
        };
        const r = await api('/api/world-end/config', 'POST', payload);
        if (r && r.ok) {
          toast(`✅ 蒸馏策略已保存（${payload.dailyDistillTime ? `每日 ${payload.dailyDistillTime}` : '自动跟随睡眠谷底'}）`);
          await refreshWorldEnd();
        }
      });

      document.getElementById('weProfileCatFilters')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-pcat]');
        if (!btn) return;
        weState.profileCat = btn.dataset.wePcat || 'all';
        document.querySelectorAll('#weProfileCatFilters [data-we-pcat]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderProfileTab();
      });

      document.getElementById('weProfileStateFilters')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-pstate]');
        if (!btn) return;
        weState.profileState = btn.dataset.wePstate || 'confirmed';
        renderProfileTab();
      });

      document.getElementById('weProfileAddBtn')?.addEventListener('click', async () => {
        const dimension = (weState.profileCat && weState.profileCat !== 'all') ? weState.profileCat : 'emotional_playbook';
        const scope = dimension === 'dyadic_resonance' ? 'persona_bound' : 'owner_universal';
        const title = document.getElementById('weProfileAddTitle')?.value?.trim() || '';
        const text = document.getElementById('weProfileAddText')?.value?.trim() || '';
        if (!text) { toast('请先填写观察内容'); return; }
        const r = await api('/api/world-end/profile/item', 'POST', { dimension, scope, title: title || '手动记录', text, status: 'confirmed' });
        if (r && r.ok) {
          document.getElementById('weProfileAddTitle').value = '';
          document.getElementById('weProfileAddText').value = '';
          pushRunLog('主人档案', `新增 ${title || '手动记录'} -> owner_private`, '');
          toast('✅ 已录入主人理解档案');
          await refreshWorldEnd();
        } else if (r?.error) {
          toast('❌ ' + r.error);
        }
      });

      document.getElementById('weProfileList')?.addEventListener('click', async (ev) => {
        const tombBtn = ev.target?.closest?.('[data-we-tomb-act]');
        const tombCard = ev.target?.closest?.('[data-we-tomb-id]');
        if (tombBtn && tombCard) {
          const r = await api(`/api/world-end/tombstones/${encodeURIComponent(tombCard.dataset.weTombId)}`, 'DELETE', {});
          if (r && r.ok) {
            toast('✅ 已解除墓碑封存');
            await refreshWorldEnd();
          }
          return;
        }
        const btn = ev.target?.closest?.('[data-we-prof-act]');
        const card = ev.target?.closest?.('[data-we-prof-id]');
        if (!btn || !card) return;
        const id = card.dataset.weProfId;
        const act = btn.dataset.weProfAct;
        const item = (weState.worldEnd?.ownerProfile || []).find((x) => x.id === id);
        if (!item) return;

        if (act === 'confirm') {
          const r = await api('/api/world-end/profile/item', 'PATCH', { id, status: 'confirmed' });
          if (r && r.ok) {
            pushRunLog('档案确认', `已确认生效「${item.title}」`, '');
            toast('✅ 已确认生效 owner_private');
            await refreshWorldEnd();
          }
        } else if (act === 'edit') {
          const nextText = typeof globalScope.prompt === 'function' ? globalScope.prompt(`编辑「${item.title}」内容：`, item.text || '') : null;
          if (nextText !== null && nextText.trim()) {
            const r = await api('/api/world-end/profile/item', 'PATCH', { id, text: nextText.trim() });
            if (r && r.ok) { toast('✅ 已更新档案条目'); await refreshWorldEnd(); }
            else if (r?.error) toast('❌ ' + r.error);
          }
        } else if (act === 'delete') {
          const r = await api('/api/world-end/profile/item', 'DELETE', { id });
          if (r && r.ok) {
            pushRunLog('移入墓碑', `已撤回「${item.title}」并锁定 90 天防复学`, 'is-a');
            toast('已撤回并移入 90 天防复学墓碑');
            await refreshWorldEnd();
          }
        }
      });

      // Tab 03: Group styles
      document.getElementById('weGsSaveCfgBtn')?.addEventListener('click', async () => {
        const enabled = document.getElementById('weGsEnabled')?.checked !== false;
        const autoLearn = document.getElementById('weGsAutoLearn')?.checked === true;
        const r = await api('/api/group-styles/config', 'POST', { enabled, autoLearn });
        const msg = document.getElementById('weGsCfgMsg');
        if (msg) msg.textContent = r?.ok ? '已保存' : '保存失败';
        if (r?.ok) {
          toast('✅ 分群画风配置已保存');
          await Promise.all([refreshGroupStyles(), refreshWorldEnd()]);
        }
      });
      document.getElementById('weGsRefreshBtn')?.addEventListener('click', () => void refreshGroupStyles());
      document.getElementById('weGsGroupList')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-gs-group]');
        if (!btn) return;
        weState.gsScope = btn.dataset.weGsGroup || '';
        void refreshGroupStyles();
      });
      document.getElementById('weGsStatusFilters')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-gs-status]');
        if (!btn) return;
        weState.gsStatus = btn.dataset.weGsStatus || '';
        document.querySelectorAll('#weGsStatusFilters [data-we-gs-status]').forEach((b) => b.classList.toggle('is-active', b === btn));
        void refreshGroupStyles();
      });
      document.getElementById('weGsLearnBtn')?.addEventListener('click', async () => {
        const scope = weState.gsScope || weState.groupStyles?.groups?.[0]?.key || '';
        if (!scope) { toast('请先选中一个具体白名单群'); return; }
        const r = await api('/api/group-styles/learn', 'POST', { scope });
        if (r?.ok) {
          pushRunLog('分群画风', `从 ${scope} 提炼 ${r.added?.length || 1} 条待审画风`, 'is-p');
          toast(`✨ 提炼了 ${r.added?.length || 1} 条待审群画风`);
          await refreshGroupStyles();
        }
      });
      async function addGroupStyle(autoApprove) {
        const scope = weState.gsScope || weState.groupStyles?.groups?.[0]?.key || '';
        const situation = document.getElementById('weGsAddSit')?.value?.trim() || '';
        const expression = document.getElementById('weGsAddExp')?.value?.trim() || '';
        if (!scope || !situation || !expression) { toast('请选择群并填写情境与画风表达'); return; }
        const r = await api('/api/group-styles/add', 'POST', { scope, situation, expression, autoApprove });
        if (r?.ok) {
          document.getElementById('weGsAddSit').value = '';
          document.getElementById('weGsAddExp').value = '';
          toast(autoApprove ? '⚡ 已添加并批准' : '➕ 已加入待审');
          await refreshGroupStyles();
        }
      }
      document.getElementById('weGsAddPendingBtn')?.addEventListener('click', () => void addGroupStyle(false));
      document.getElementById('weGsAddApproveBtn')?.addEventListener('click', () => void addGroupStyle(true));
      document.getElementById('weGsItemsList')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-we-gs-act]');
        const card = ev.target?.closest?.('[data-we-gs-id]');
        if (!btn || !card) return;
        const r = await api('/api/group-styles/review', 'POST', { id: card.dataset.weGsId, action: btn.dataset.weGsAct });
        if (r?.ok) {
          toast('已更新分群画风状态');
          await Promise.all([refreshGroupStyles(), refreshWorldEnd()]);
        }
      });

      // Tab 04: Slang
      document.getElementById('weSlangStatusTabs')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-slang-status]');
        if (!btn) return;
        weState.slangStatus = btn.dataset.weSlangStatus || 'confirmed';
        document.querySelectorAll('#weSlangStatusTabs [data-we-slang-status]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderSlangTab();
      });
      document.getElementById('weSlangScopeFilters')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-slang-scope]');
        if (!btn) return;
        weState.slangScope = btn.dataset.weSlangScope || 'all';
        document.querySelectorAll('#weSlangScopeFilters [data-we-slang-scope]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderSlangTab();
      });
      document.getElementById('weSlangSearchInput')?.addEventListener('input', (ev) => {
        weState.slangQuery = String(ev.target.value || '').trim();
        renderSlangTab();
      });
      const saveSlangSwitches = async () => {
        const r = await api('/api/slang/config', 'POST', {
          enabled: document.getElementById('weSlangEnabled')?.checked === true,
          autoExtract: document.getElementById('weSlangAutoExtract')?.checked === true,
          autoResearch: document.getElementById('weSlangAutoResearch')?.checked === true,
        });
        if (r?.ok) {
          toast('✅ 黑话配置已更新');
          await refreshSlang();
        }
      };
      ['weSlangEnabled', 'weSlangAutoExtract', 'weSlangAutoResearch'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', () => void saveSlangSwitches());
      });
      document.getElementById('weSlangExtractBtn')?.addEventListener('click', async () => {
        const r = await api('/api/slang/extract', 'POST', {});
        if (r?.ok) {
          pushRunLog('黑话预筛', 'PMI 0-Token 预筛已触发', 'is-a');
          toast('✅ 已触发黑话预筛');
          await refreshSlang();
        }
      });
      document.getElementById('weSlangResearchBtn')?.addEventListener('click', async () => {
        const r = await api('/api/slang/research', 'POST', {});
        if (r?.ok) {
          pushRunLog('联网释义', `已调用原生 web-search 考证 ${r.count ?? 0} 条候选`, 'is-a');
          toast(`✅ 已触发释义考证 ${r.count ?? 0} 条`);
          await refreshSlang();
        }
      });
      document.getElementById('weSlangAddBtn')?.addEventListener('click', async () => {
        const content = document.getElementById('weSlangAddTerm')?.value?.trim() || '';
        const meaning = document.getElementById('weSlangAddMeaning')?.value?.trim() || '';
        const scope = document.getElementById('weSlangAddScope')?.value || 'private';
        const usageMode = document.getElementById('weSlangAddUsageMode')?.value || 'understand_only';
        if (!content) { toast('词条不能为空'); return; }
        const r = await api('/api/slang', 'POST', { content, meaning, scope, usageMode });
        if (r?.ok) {
          document.getElementById('weSlangAddTerm').value = '';
          document.getElementById('weSlangAddMeaning').value = '';
          toast('✅ 已添加黑话词条');
          await Promise.all([refreshSlang(), refreshWorldEnd()]);
        }
      });
      document.getElementById('weSlangList')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-we-slang-act]');
        const card = ev.target?.closest?.('[data-we-slang-id]');
        if (!btn || !card) return;
        const id = card.dataset.weSlangId;
        const act = btn.dataset.weSlangAct;
        let r = null;
        if (act === 'toggle-mode') {
          r = await api(`/api/slang/${id}`, 'PATCH', { usageMode: btn.dataset.nextMode });
        } else if (act === 'confirm') {
          r = await api(`/api/slang/${id}/confirm`, 'POST', {});
        } else if (act === 'reject') {
          r = await api(`/api/slang/${id}/reject`, 'POST', {});
        } else if (act === 'restore') {
          r = await api(`/api/slang/${id}`, 'PATCH', { status: 'candidate' });
        } else if (act === 'delete') {
          r = await api(`/api/slang/${id}`, 'DELETE', {});
        }
        if (r?.ok) {
          await Promise.all([refreshSlang(), refreshWorldEnd()]);
        }
      });
    }

    function mountWorldEndView(opts) {
      bindEventsOnce();
      weState.active = true;
      if (opts && opts.subTab) {
        setWorldEndTab(opts.subTab);
      }
      if (canvasCtrl) canvasCtrl.setActive(true);
      syncTelemetryTimer();
      scheduleSyncScrollbars();
      void refreshWorldEnd();
    }

    function unmountWorldEndView() {
      weState.active = false;
      if (canvasCtrl) canvasCtrl.setActive(false);
      syncTelemetryTimer();
    }

    const __pub = {
      mountWorldEndView,
      unmountWorldEndView,
      refreshWorldEnd,
      setWorldEndTab,
      setWorldEndMode,
      refreshGroupStyles,
      refreshSlang,
      loadSlangConfig: refreshSlang,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'features/world-end');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/world-end', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
