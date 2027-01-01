(function initView_overview_dashboard(globalScope) {
  'use strict';

  const __run = function (AYL) {
    /**
     * 控制台总览页可观测性仪表盘、并发监控与实时动态预览子视图 (public/views/overview-dashboard.js)
     *
     * Tessera Daylight Phase B1:
     * - 完整保留全部既有 DOM ID、事件委托与后端数据契约
     * - 新增平直下划线 Tab 切换（概览 / 极速链路与测速 / 多群并发与指标）
     * - 驱动 TesseraCharts 环形微徽章、水平分段容量条与斜纹底槽柱状图
     * - 升级近期动态卡片（最多 6 条实时回合 + 分类筛选 + 跳转实时围观）
     */
    const OV_TAB_STORAGE_KEY = 'ayl-ov-active-tab';
    const OV_VALID_TABS = new Set(['summary', 'mood', 'engine', 'diagnostics', 'life']);
    let __ovActiveTab = 'summary';
    let __ovActivityFilter = 'all';
    let __ovCachedActivityItems = [];
    let __ovCachedSessionNames = {};
    let __ovLastObs = null;
    let __ovLastStatus = null;
    let __ovLastCost = null;
    let __ovLastAutonomy = null;
    let __ovLastActiveChannelCount = 0;

    function getCharts() {
      if (typeof TesseraCharts !== 'undefined' && TesseraCharts) return TesseraCharts;
      if (globalScope && globalScope.TesseraCharts) return globalScope.TesseraCharts;
      if (AYL && typeof AYL.use === 'function') {
        const mod = AYL.use('tessera-charts');
        if (mod && mod.TesseraCharts) return mod.TesseraCharts;
      }
      return null;
    }

    function safeEsc(raw) {
      if (typeof esc === 'function') return esc(raw);
      return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function emitBus(event, payload) {
      if (AYL && AYL.bus && typeof AYL.bus.emit === 'function') {
        AYL.bus.emit(event, payload);
      }
    }

    function safeSessionGet(k) {
      try { return sessionStorage.getItem(k); } catch { return null; }
    }

    function safeSessionSet(k, v) {
      try { sessionStorage.setItem(k, String(v)); } catch {}
    }

    function syncOverviewExtraSections(forceTab) {
      if (forceTab && OV_VALID_TABS.has(forceTab)) {
        __ovActiveTab = forceTab;
        safeSessionSet(OV_TAB_STORAGE_KEY, forceTab);
      }
      const onOverview = typeof globalScope.currentConsolePage === 'undefined' || globalScope.currentConsolePage === 'overview';
      const showMood = Boolean(onOverview && __ovActiveTab === 'mood');
      const showEngine = Boolean(onOverview && __ovActiveTab === 'engine');
      const showLife = Boolean(onOverview && __ovActiveTab === 'life');
      const silentSec = document.getElementById('section-silent');
      const engineSec = document.getElementById('section-engine');
      const lifeSec = document.getElementById('section-after-you-life');
      const footnote = document.getElementById('overviewFootnote');
      if (silentSec) silentSec.hidden = !showEngine;
      if (engineSec) engineSec.hidden = !showEngine;
      if (lifeSec) {
        lifeSec.classList.remove('persona-tab-hidden');
        lifeSec.hidden = !showLife;
      }
      if (footnote) footnote.hidden = !showEngine;

      const tabBar = document.getElementById('ovMainTabs');
      if (tabBar) {
        tabBar.querySelectorAll('[data-ov-tab]').forEach((btn) => {
          const isOn = btn.getAttribute('data-ov-tab') === __ovActiveTab;
          btn.classList.toggle('is-active', isOn);
          btn.setAttribute('aria-selected', String(isOn));
          btn.setAttribute('tabindex', isOn ? '0' : '-1');
        });
      }
      document.querySelectorAll('#section-observability [data-ov-panel]').forEach((panel) => {
        const key = panel.getAttribute('data-ov-panel');
        if (key === 'concurrency') {
          panel.hidden = __ovActiveTab !== 'diagnostics';
        } else {
          panel.hidden = key !== __ovActiveTab;
        }
      });
      if (showEngine && typeof globalScope.syncLiquidEffortThumb === 'function') {
        requestAnimationFrame(() => globalScope.syncLiquidEffortThumb({ immediate: true }));
      }
      if (typeof globalScope.syncOverviewMoodOrb === 'function') {
        globalScope.syncOverviewMoodOrb(showMood);
      }
      if (showLife) {
        if (typeof globalScope.loadAfterYouPanel === 'function') void globalScope.loadAfterYouPanel();
        if (typeof globalScope.loadAfterYouLifePanel === 'function') void globalScope.loadAfterYouLifePanel();
      }
    }

    function setOvMainTab(tabId, { focus = false } = {}) {
      const normalized = tabId === 'concurrency' ? 'diagnostics' : tabId;
      const next = OV_VALID_TABS.has(normalized) ? normalized : 'summary';
      __ovActiveTab = next;
      safeSessionSet(OV_TAB_STORAGE_KEY, next);
      syncOverviewExtraSections();
      if (focus) {
        const activeBtn = document.querySelector('#ovMainTabs [data-ov-tab="' + next + '"]');
        if (activeBtn && typeof activeBtn.focus === 'function') activeBtn.focus();
      }
      if (typeof globalScope.syncStudioSubtabInks === 'function') {
        requestAnimationFrame(() => globalScope.syncStudioSubtabInks({ animate: true }));
      }
    }

    function initOvMainTabs() {
      const tabBar = document.getElementById('ovMainTabs');
      if (!tabBar || tabBar.__tsOvTabsBound) return;
      tabBar.__tsOvTabsBound = true;
      const rawSaved = safeSessionGet(OV_TAB_STORAGE_KEY);
      const saved = rawSaved === 'concurrency' ? 'diagnostics' : rawSaved;
      if (saved && OV_VALID_TABS.has(saved)) {
        setOvMainTab(saved);
      } else {
        setOvMainTab('summary');
      }
      tabBar.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-ov-tab]') : null;
        if (!btn) return;
        const target = btn.getAttribute('data-ov-tab');
        if (target) setOvMainTab(target);
      });
      tabBar.addEventListener('keydown', (ev) => {
        const order = ['summary', 'mood', 'engine', 'diagnostics', 'life'];
        const curIdx = order.indexOf(__ovActiveTab);
        if (ev.key === 'ArrowRight') {
          ev.preventDefault();
          setOvMainTab(order[(curIdx + 1) % order.length], { focus: true });
        } else if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          setOvMainTab(order[(curIdx - 1 + order.length) % order.length], { focus: true });
        } else if (ev.key === 'Home') {
          ev.preventDefault();
          setOvMainTab(order[0], { focus: true });
        } else if (ev.key === 'End') {
          ev.preventDefault();
          setOvMainTab(order[order.length - 1], { focus: true });
        }
      });
    }

    function setRingSlot(slotId, opts) {
      const slot = document.getElementById(slotId);
      const charts = getCharts();
      if (!slot || !charts || typeof charts.renderRingBadge !== 'function') return;
      slot.innerHTML = charts.renderRingBadge(opts);
    }

    function touchUpdatedAt() {
      const el = document.getElementById('ovUpdatedAt');
      if (!el) return;
      try {
        el.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch {}
    }

    function setSparkSlot(slotId, points, color) {
      const slot = document.getElementById(slotId);
      const charts = getCharts();
      if (!slot || !charts || typeof charts.renderSparklineSvg !== 'function') return;
      slot.innerHTML = charts.renderSparklineSvg(points, color);
    }

    function renderOverviewKpis(obs, memOv) {
      const t = (obs && obs.turns) || {};
      const lat = (obs && obs.latency) || {};
      const mem = (obs && obs.memory) || {};
      const cls = (obs && obs.clientLsSpeedup && obs.clientLsSpeedup.stages) || {};
      const st = __ovLastStatus || (typeof lastKnownStatus !== 'undefined' ? lastKnownStatus : null) || {};
      const ob = st.onebot || {};

      // KPI 1: OneBot 连通与活跃会话
      const sessValEl = document.getElementById('ovKpiSessionsVal');
      const connPillEl = document.getElementById('ovKpiConnPill');
      const activeSessCount = Math.max(
        0,
        (Array.isArray(st.allowGroups) ? st.allowGroups.length : 0) + (Array.isArray(st.allowPrivate) ? st.allowPrivate.length : 0),
      );
      if (sessValEl) {
        const domSess = Number(document.getElementById('metricSessions')?.textContent);
        const displaySess = Number.isFinite(domSess) && domSess > 0 ? domSess : activeSessCount;
        sessValEl.textContent = String(displaySess);
      }
      if (connPillEl) {
        const connected = Boolean(ob.connected || st.onebotConnected);
        const fw = String(ob.framework || ob.appName || (connected ? 'OneBot' : '未连接')).trim();
        connPillEl.textContent = connected ? `${fw} · 已连接` : '未连接 · 待配置';
        connPillEl.className = `ts-delta-chip ${connected ? 'is-up' : 'is-amber'}`;
      }
      setSparkSlot('ovKpiSparkConn', [9, 12, 11, 16, 15, 20, Math.max(12, activeSessCount * 4 + 10)], '#3B82F6');

      // KPI 2: 今日回复回合与首泡耗时
      const replyValEl = document.getElementById('ovKpiReplyVal');
      const replyDeltaEl = document.getElementById('ovKpiReplyDelta');
      const repliedNum = Number(t.replied) || 0;
      if (replyValEl) {
        replyValEl.textContent = String(repliedNum);
      }
      const firstBubble = Number(cls.firstBubbleP50Ms) > 0 ? formatObsMs(cls.firstBubbleP50Ms) : (lat.sampleCount > 0 ? formatObsMs(lat.avgMs) : '');
      if (replyDeltaEl) {
        if (t.replyRatePct != null) {
          replyDeltaEl.textContent = firstBubble ? `回复率 ${t.replyRatePct}% · ${firstBubble}` : `回复率 ${t.replyRatePct}% · 潜水 ${t.silent || 0}`;
        } else {
          replyDeltaEl.textContent = firstBubble ? `首泡 ${firstBubble} · 待采样` : '等待对话样本';
        }
        replyDeltaEl.className = 'ts-delta-chip is-blue';
      }
      setSparkSlot('ovKpiSparkReply', [8, 12, 15, 13, 19, 17, Math.max(12, Math.min(28, repliedNum + 10))], '#F59E0B');

      // Legacy hidden lat compat
      const latValEl = document.getElementById('ovKpiLatVal');
      const latDeltaEl = document.getElementById('ovKpiLatDelta');
      if (latValEl) latValEl.textContent = lat.sampleCount > 0 ? formatObsMs(lat.avgMs) : '—';
      if (latDeltaEl) {
        latDeltaEl.textContent = Number.isFinite(Number(mem.rssMb)) && Number(mem.rssMb) > 0
          ? `常驻内存 ${Number(mem.rssMb).toFixed(0)}MB`
          : '常驻内存 —';
      }

      // KPI 3: 长期记忆与今日 Token 花费
      const costValEl = document.getElementById('ovKpiCostVal');
      const memValEl = document.getElementById('ovKpiMemVal');
      const memDeltaEl = document.getElementById('ovKpiMemDelta');
      if (costValEl) {
        const liveCost = __ovLastCost?.todayCostText || document.getElementById('metricOverviewCost')?.textContent?.trim() || '—';
        costValEl.textContent = liveCost && liveCost !== '读取中' ? liveCost : '—';
      }
      const ov = (memOv && typeof memOv === 'object') ? memOv : __ovLastMemOverview;
      if (ov && typeof ov === 'object') {
        const c = ov.counts || {};
        const rawList = Array.isArray(ov.profiles) ? ov.profiles : [];
        let profilesCount = Number(c.l2 || 0);
        if (rawList.length) {
          profilesCount = typeof mergeProfilesByUser === 'function'
            ? mergeProfilesByUser(rawList).length
            : rawList.length;
        }
        const factsCount = Number(c.l1 || 0);
        const wikiCount = Number(c.wikiPages || 0);
        const total = profilesCount + factsCount + wikiCount;
        if (memValEl) memValEl.textContent = String(total);
        if (memDeltaEl) {
          memDeltaEl.textContent = `${total} 条记忆 · ${profilesCount} 画像`;
          memDeltaEl.className = 'ts-delta-chip is-purple';
        }
      }
      const costSeries = Array.isArray(__ovLastCost?.buckets) && __ovLastCost.buckets.length >= 4
        ? __ovLastCost.buckets.slice(-7).map((b) => Math.max(1, Math.round((Number(b?.cost) || 0) * 100) + 6))
        : [12, 15, 13, 17, 18, 20, 22];
      setSparkSlot('ovKpiSparkCost', costSeries, '#7C3AED');

      renderOverviewCompactModelAndAutonomy();
    }

    function renderOverviewCompactModelAndAutonomy() {
      const st = __ovLastStatus || (typeof lastKnownStatus !== 'undefined' ? lastKnownStatus : null) || {};
      // Card 2: 自驱作息
      const ac = __ovLastAutonomy || st.autonomy || null;
      const acTitle = document.getElementById('ovAutonomyTitle');
      const acSub = document.getElementById('ovAutonomySub');
      const energyPct = Number.isFinite(Number(ac?.energyPct)) ? Math.round(Number(ac.energyPct)) : (ac?.sleeping ? 30 : 78);
      const acStateLabel = ac?.sleeping ? '休眠' : (ac?.paused ? '已暂停' : (ac?.enabled === false ? '未启用' : '清醒'));
      if (acTitle) acTitle.textContent = `自驱作息 · ${acStateLabel}`;
      if (acSub) {
        acSub.textContent = ac?.slotName
          ? `${ac.slotName} · ${ac?.sleeping ? '静默蓄能' : '正常心跳'}`
          : (ac?.paused ? '已手动暂停调度' : '节律感知 · 正常心跳');
      }
      setRingSlot('ovAutonomyRing', {
        value: `${energyPct}%`,
        percent: energyPct,
        tone: ac?.sleeping ? 'muted' : 'purple',
        size: 38,
      });

      // Card 4: 当前模型与思考强度
      const modelTitle = document.getElementById('ovModelTitle');
      const modelSub = document.getElementById('ovModelSub');
      const domModel = document.getElementById('dshModelText')?.textContent?.trim();
      const rawModel = String(st.dshModel || st.agy?.model || (domModel && domModel !== '读取中…' ? domModel : '') || '客户端引擎').trim();
      const shortModel = rawModel.replace(/^models\//i, '').replace(/\s*\(.*?\)\s*$/, '').trim() || '客户端引擎';
      const domEffort = document.getElementById('msActiveEffortChip')?.textContent?.trim() || '';
      const effortLabel = domEffort && !domEffort.includes('—') ? domEffort : (st.dshEffort ? `思考强度：${st.dshEffort}` : '点击切换模型与强度');
      if (modelTitle) modelTitle.textContent = shortModel;
      if (modelSub) modelSub.textContent = effortLabel;
      const fastTag = /flash|hydrogen|neon|lite/i.test(shortModel) ? '快' : '稳';
      setRingSlot('ovModelRing', {
        value: fastTag,
        percent: fastTag === '快' ? 86 : 74,
        tone: 'amber',
        size: 38,
      });
    }

    function renderOverviewCharts() {
      const charts = getCharts();
      if (!charts) return;
      const obs = __ovLastObs || {};
      const t = obs.turns || {};
      const mem = obs.memory || {};
      const cls = obs.clientLsSpeedup || {};
      const wh = __ovLastWakeHourly || null;
      const cfg = __ovLastSocialV2Config || null;
      const hourCap = Number(cfg?.wake?.maxWakePerHour ?? 12);

      const capEl = document.getElementById('ovCapacityChart');
      const capMetaEl = document.getElementById('ovCapacityMeta');
      if (capEl && typeof charts.renderCapacityBar === 'function') {
        const replied = Math.max(0, Number(t.replied) || 0);
        const silent = Math.max(0, Number(t.silent) || 0);
        const totalTurns = replied + silent;
        const limit = Number(wh?.limit) || (hourCap > 0 ? hourCap : 0);
        const usedMax = Math.max(0, Number(wh?.usedMax) || 0);

        if (limit > 0) {
          const remaining = Math.max(0, limit - usedMax);
          let repliedSeg = usedMax;
          let silentSeg = 0;
          if (usedMax > 0 && totalTurns > 0) {
            repliedSeg = Math.round((replied / totalTurns) * usedMax);
            silentSeg = Math.max(0, usedMax - repliedSeg);
          }
          if (capMetaEl) capMetaEl.textContent = `上限 ${limit} 轮/时`;
          charts.renderCapacityBar(capEl, {
            headline: String(usedMax),
            unit: `已使用 · 剩余 ${remaining} 轮安全余量`,
            subtitle: '',
            segments: [
              { label: '已回复', value: repliedSeg, tone: 'blue', display: String(repliedSeg) },
              { label: '潜水评估', value: silentSeg, tone: 'purple', display: String(silentSeg) },
              { label: '剩余配额', value: remaining, tone: 'muted', display: String(remaining) },
            ],
          });
        } else {
          if (capMetaEl) capMetaEl.textContent = '累计回合分布';
          charts.renderCapacityBar(capEl, {
            headline: String(totalTurns),
            unit: '轮对话 · 无小时硬上限',
            subtitle: '',
            segments: [
              { label: '已回复', value: replied, tone: 'blue', display: String(replied) },
              { label: '潜水评估', value: silent, tone: 'purple', display: String(silent) },
              { label: '剩余配额', value: totalTurns > 0 ? 0 : 1, tone: 'muted', display: totalTurns > 0 ? '0' : '就绪' },
            ],
          });
        }
      }

      const healthEl = document.getElementById('ovHealthChart');
      if (healthEl && typeof charts.renderStripedBarChart === 'function') {
        const hasReplyRate = t.replyRatePct != null && Number.isFinite(Number(t.replyRatePct));
        const replyRate = hasReplyRate ? Math.max(0, Math.min(100, Math.round(Number(t.replyRatePct)))) : 0;

        const hasStream = cls.streamHitRatePct != null && Number.isFinite(Number(cls.streamHitRatePct));
        const streamPct = hasStream ? Math.max(0, Math.min(100, Math.round(Number(cls.streamHitRatePct)))) : 0;

        const chActive = Math.max(0, Math.min(4, Number(__ovLastActiveChannelCount) || 0));
        const chPct = Math.round((chActive / 4) * 100);

        const rssMb = Number(mem.rssMb);
        const hasRss = Number.isFinite(rssMb) && rssMb > 0;
        const memPct = hasRss ? Math.max(12, Math.min(98, Math.round(100 - (rssMb / 1024) * 100))) : 0;

        const bars = [
          { label: '回复率', percent: replyRate, tone: 'blue', tooltip: hasReplyRate ? `${replyRate}%` : '待采样' },
          { label: '流式命中', percent: streamPct, tone: 'green', tooltip: hasStream ? `${streamPct}%` : '待采样' },
          { label: '频道在线', percent: chPct, tone: 'purple', tooltip: `${chPct}%` },
          { label: '内存充裕', percent: memPct, tone: 'dark', tooltip: hasRss ? `${memPct}%` : '待采样' },
        ];

        charts.renderStripedBarChart(healthEl, {
          title: '引擎与通道健康度',
          subtitle: '',
          meta: '悬停柱体查看分项',
          targetPct: 90,
          targetLabel: '90% 基准',
          showAllTooltips: true,
          bars,
        });
      }
    }

    function renderObservabilityCard(obs) {
      if (!obs || typeof obs !== 'object') return;
      __ovLastObs = obs;
      const upEl = document.getElementById('obsUptimeText');
      if (upEl) upEl.textContent = formatObsUptime(obs.uptimeSec);
      const t = obs.turns || {};
      const lat = obs.latency || {};
      const mem = obs.memory || {};

      const statMemEl = document.getElementById('ovStatMem');
      if (statMemEl) {
        statMemEl.textContent = Number.isFinite(Number(mem.rssMb)) && Number(mem.rssMb) > 0
          ? `${Number(mem.rssMb).toFixed(0)}MB`
          : '—';
      }
      const statTurnsEl = document.getElementById('ovStatTurns');
      if (statTurnsEl) {
        statTurnsEl.textContent = `${t.replied || 0} / ${t.silent || 0}`;
      }
      const statRateEl = document.getElementById('ovStatRate');
      if (statRateEl) {
        const hasRate = t.replyRatePct != null;
        statRateEl.textContent = hasRate ? `${t.replyRatePct}%` : '—';
        const rateChip = statRateEl.closest('.ov-stat-chip');
        if (rateChip) rateChip.hidden = !hasRate;
      }
      const statLatEl = document.getElementById('ovStatLat');
      if (statLatEl) {
        const hasLat = lat.sampleCount > 0;
        statLatEl.textContent = hasLat ? formatObsMs(lat.avgMs) : '—';
        const latChip = statLatEl.closest('.ov-stat-chip');
        if (latChip) latChip.hidden = !hasLat;
      }
      const ffMod = (Array.isArray(obs.modules) ? obs.modules : []).find((m) => m && m.id === 'ffmpeg');
      if (ffMod) {
        renderFfmpegCapabilityStatus({ available: Boolean(ffMod.ok), detail: ffMod.detail || '' });
      }
      renderClientLsSpeedupPanel(obs.clientLsSpeedup || null, __ovLastSocialV2Config);
      renderOverviewKpis(obs, __ovLastMemOverview);
      renderOverviewCharts();
      touchUpdatedAt();
    }

    function renderConcurrencyPanel(data, perf) {
      const el = (id) => document.getElementById(id);
      if (!el('ovLoadTitle')) return;
      const { live, peak, stages, top } = data || {};
      const loop = data?.loop == null ? '待采样' : `${data.loop} ms`;
      el('ovLoadTitle').textContent = live
        ? `多群并发 · ${live.lanes} 个活跃会话 · ${live.mux} 帧排队 · 主线程延迟 P95 ${loop}`
        : '多群并发 · 暂无监控数据';
      for (const id of ['ovLoadCards', 'ovLoadStages', 'ovLoadGroups']) {
        const node = el(id);
        if (node) node.replaceChildren();
      }
      const infoEl = el('ovLoadInfo');
      if (infoEl) {
        infoEl.textContent = live
          ? `本次运行累计合并 ${data.merged} 帧 · 暂停读取 ${data.pauses} 次 · 文字优先调度 ${data.promotions ?? 0} 次 · 轨迹复用 ${data.trajectoryHits ?? 0} / ${data.trajectoryReads ?? 0} 次 · 并发指标各保留最近 ${data.cap} 条 · 主线程按 20 ms 采样，约每分钟重置`
          : '';
      }
      if (!live) return;
      const cardsEl = el('ovLoadCards');
      if (cardsEl) {
        for (const [key, title] of [['intake', '处理中入站'], ['slots', '使用中槽位'], ['heavy', '图片回合'], ['lanes', '活跃会话'], ['mux', '待处理帧']]) {
          const card = document.createElement('div');
          card.style.cssText = 'padding:10px 12px;border-radius:10px;border:1px solid var(--border-hairline);background:var(--bg-subtle)';
          const label = document.createElement('div');
          label.style.cssText = 'font-size:11.5px;color:var(--text-muted)';
          label.textContent = title;
          const number = document.createElement('strong');
          number.style.cssText = 'display:block;font-size:20px;font-weight:600;color:var(--text-primary);margin:2px 0;font-variant-numeric:tabular-nums';
          number.textContent = live[key];
          const hint = document.createElement('div');
          hint.style.cssText = 'font-size:11px;color:var(--text-faint)';
          hint.textContent = `峰值 ${peak[key]}`;
          card.append(label, number, hint);
          cardsEl.append(card);
        }
      }
      function row(id, values) {
        const tbody = el(id);
        if (!tbody) return;
        const tr = document.createElement('tr');
        values.forEach((value, i) => {
          const td = document.createElement('td');
          if (!i) td.style.textAlign = 'left';
          td.textContent = value ?? '—';
          tr.append(td);
        });
        tbody.append(tr);
      }
      for (const [key, title] of [
        ['voiceMs', '语音转写'], ['intakeQueueMs', '入站保序'], ['muxQueueMs', '事件排队'],
        ['slotWaitMs', '等待模型槽位'], ['textSlotWaitMs', '文字等槽'], ['imageSlotWaitMs', '图片等槽'],
        ['longSlotWaitMs', '长上下文等槽'], ['backgroundSlotWaitMs', '后台等槽'], ['slotHeldMs', '槽位占用'], ['requestToReadyMs', '请求至首条就绪'],
        ['trajectoryBytes', '轨迹大小'], ['trajectoryParseMs', '轨迹解析'],
      ]) {
        const stats = stages?.[key] ?? perf?.stages?.[key];
        const fmt = (n) => (key === 'trajectoryBytes' ? `${(n / 1024).toFixed(1)} KiB` : `${n} ms`);
        row('ovLoadStages', [title, stats && fmt(stats.p50), stats && fmt(stats.p95), stats?.n ?? 0]);
      }
      if (!top?.length) row('ovLoadGroups', ['等待首条回执', null, null, null, 0]);
      for (const group of (top || [])) {
        row('ovLoadGroups', [group.label, group.wait?.p95, group.model?.p95, group.total.p95, group.total.n]);
      }
    }

    function renderQqFirstReply(cohorts) {
      const target = document.getElementById('ovQqFirstReply');
      if (!target) return;
      if (!cohorts?.length) {
        target.textContent = '暂无可比较的首条回复回执。';
        return;
      }
      const sections = [];
      for (const [backend, mode] of [['agy-cli', 'CLI'], ['client-ls', '免 CLI']]) {
        for (const [conversation, kind] of [['first', '新会话'], ['continued', '续聊'], ['unknown', '会话状态未知']]) {
          const cohort = cohorts.find((item) => item.backend === backend && item.conversation === conversation);
          if (!cohort) continue;
          const block = document.createElement('details');
          block.style.marginTop = '6px';
          const heading = document.createElement('summary');
          heading.style.cursor = 'pointer';
          heading.textContent = `${mode} · ${kind} · ${cohort.n} 条${cohort.n < 20 ? '（样本少）' : ''}`;
          const table = document.createElement('table');
          table.style.cssText = 'width:100%;text-align:right;font-variant-numeric:tabular-nums';
          function appendRow(parent, cells, tag) {
            const tr = document.createElement('tr');
            for (const value of cells) {
              const cell = document.createElement(tag);
              if (!tr.firstChild) cell.style.textAlign = 'left';
              cell.textContent = value;
              tr.append(cell);
            }
            parent.append(tr);
          }
          const header = document.createElement('thead');
          appendRow(header, ['阶段', 'P50', 'P95', '样本'], 'th');
          const body = document.createElement('tbody');
          for (const [key, name] of [
            ['inboundMs', '接收至调度'], ['mergeMs', '合并等待'], ['wakeToRequestMs', '唤醒至请求'],
            ['firstTextMs', '请求至首段文本'], ['textToReadyMs', '首段文本至回复就绪'],
            ['sendQueueMs', '就绪至发送'], ['oneBotMs', 'OneBot 发送至确认'], ['totalMs', '收到至确认'],
          ]) {
            const stat = cohort.stages?.[key];
            appendRow(body, [name, stat?.p50 ?? '—', stat?.p95 ?? '—', stat?.n ?? 0], 'td');
          }
          table.append(header, body);
          block.append(heading, table);
          sections.push(block);
        }
      }
      const open = [...target.children].filter((el) => el.open).map((el) => el.firstChild.textContent.split(' · ').slice(0, 2).join(' · '));
      for (const section of sections) {
        section.open = open.includes(section.firstChild.textContent.split(' · ').slice(0, 2).join(' · '));
      }
      target.replaceChildren(...sections);
    }

    function renderClientLsSpeedupPanel(cls, socialV2Cfg) {
      renderConcurrencyPanel(cls?.concurrency, cls?.performance);
      const badgeEl = document.getElementById('ovClsBadge');
      if (!badgeEl) return;
      const setChip = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      const perf = cls?.performance;
      renderQqFirstReply(perf?.qqFirstReply);
      const rows = document.getElementById('ovChainRows');
      if (rows) {
        const c = perf?.counts || {};
        const total = perf?.stages?.endToEndMs;
        setChip(
          'ovChainSummary',
          total
            ? `全链路耗时 · 首泡确认 P50 / P95 为 ${total.p50} / ${total.p95} ms · ${total.n} 条`
            : '全链路耗时 · 暂无完整回执',
        );
        setChip('ovChainCounts', [
          ['回合', perf?.n], ['失败', c.failed], ['缺回执', c.missingReceipt], ['静默', c.silent],
          ['预热复用', c.prewarmReused], ['查询向量命中', c.embedCacheHit], ['合并请求', c.embedJoined],
          ['记忆向量复用条数', c.vectorHits], ['记忆向量读取条数', c.vectorReads],
          ['跳过向量', c.embedSkipped], ['召回超时', c.recallDeadline], ['图片超时', c.imageDeadline],
        ].map(([label, n]) => `${label} ${n || 0}`).join(' · '));
        const labels = {
          endToEndMs: '收消息至首泡确认', intakeMs: '收消息至调度', wakeWaitMs: '调度至唤醒（含重试）',
          retryWaitMs: '重试等待', prepareMs: '唤醒至入队', sessionInitMs: '会话初始化',
          recallMs: '记忆召回（含预热）', imageMs: '图片准备（含预热）', inputWaitMs: '现场等待输入',
          promptBuildMs: '组装提示', enqueueMs: '提示完成至入队', sessionQueueMs: '会话排队',
          lookupMs: '宿主代查', continuationQueueMs: '代查续答排队',
          standbyWaitMs: '等待会话预建（未占槽）', slotWaitMs: '等待空闲槽位', backendSelectMs: '选择后端', dispatchPrepMs: '提交准备',
          submitAckMs: '提交确认', requestToTextMs: '请求至首段文本', textToReadyMs: '文本至首泡就绪',
          textToAckMs: '首段文本至首泡确认', sendQueueMs: '首泡就绪至发送',
          readyToAckMs: '首泡就绪至确认', transportMs: '发送至确认', modelMs: '模型整轮',
          archiveMs: '归档', releaseLagMs: '完成至释放', slotHeldMs: '槽位占用',
        };
        const cacheRows = [];
        for (const [gap, interval] of [['short', '不足 5 分钟'], ['long', '至少 5 分钟']]) {
          for (const [kind, label] of [['hit', '有命中'], ['miss', '零命中'], ['unknown', '未上报']]) {
            const data = perf?.cacheLatency?.[`${gap}_${kind}`];
            const fmt = (stage) => (stage ? `${stage.p50} / ${stage.p95}` : '—');
            const tr = document.createElement('tr');
            for (const value of [`${interval} · ${label}`, fmt(data?.requestToTextMs), fmt(data?.endToEndMs), data?.n ?? 0]) {
              const td = document.createElement('td');
              td.textContent = String(value);
              if (!tr.firstChild) td.style.textAlign = 'left';
              tr.append(td);
            }
            cacheRows.push(tr);
          }
        }
        document.getElementById('ovCacheLatency')?.replaceChildren(...cacheRows);
        const slow = perf?.slow;
        const stageName = (key) => labels[key] || ({
          sendQueueMs: '发送前等待', beforeLookupMs: '首轮入队至代查', untracked: '未覆盖时段合计',
        })[key] || '未分类';
        const causes = (slow?.causes || []).slice(0, 3).map((item) => `${stageName(item.stage)} ${item.n} 条`).join(' · ');
        setChip(
          'ovSlowSummary',
          slow
            ? `慢回复（首条确认 ≥ ${slow.thresholdMs} ms）共 ${slow.n} 条${causes ? ` · 最长阶段分布前三项：${causes}。以下按总耗时列出最慢的 5 条以内。` : ''}`
            : '慢回复 · 待采样',
        );
        document.getElementById('ovSlowRanking')?.replaceChildren(...(slow?.worst || []).map((item) => {
          const li = document.createElement('li');
          li.textContent = `共 ${item.total} ms · ${stageName(item.stage)} ${item.ms} ms`;
          return li;
        }));
        rows.replaceChildren(...Object.entries(labels).map(([key, label]) => {
          const stage = perf?.stages?.[key];
          const tr = document.createElement('tr');
          for (const value of [label, stage?.p50 ?? '—', stage?.p95 ?? '—', stage?.n ?? 0]) {
            const td = document.createElement('td');
            td.textContent = String(value);
            if (value === label) td.style.textAlign = 'left';
            tr.append(td);
          }
          return tr;
        }));
      }
      const transcript = cls?.transcriptSource;
      setChip(
        'ovClsTranscriptSource',
        transcript?.samples
          ? `日志 ${transcript.disk} · RPC ${transcript.trajectory} · 无正文 ${transcript.noText} · 监听报错 ${transcript.watchErrorTurns}`
          : '—',
      );
      if (cls && typeof cls === 'object') {
        const stages = cls.stages || {};
        const fmtMs = (ms) => (Number(ms) > 0 ? formatObsMs(Number(ms)) : '—');
        setChip('ovClsRpcMs', fmtMs(stages.rpcDispatchP50Ms));
        setChip('ovClsFirstDeltaMs', fmtMs(stages.firstDeltaP50Ms));
        setChip(
          'ovClsFirstText',
          stages.firstTextCount
            ? `${fmtMs(stages.firstTextP50Ms)} / ${fmtMs(stages.firstTextP95Ms)} · ${stages.firstTextCount} 轮`
            : '—',
        );
        const tools = cls.tools;
        setChip(
          'ovClsToolUsage',
          tools?.turns
            ? `${tools.noToolTurns} / ${tools.turns} · ${tools.steps} / ${tools.calls}`
            : '—',
        );
        setChip(
          'ovClsFirstBubbleMs',
          stages.firstBubbleP50Ms
            ? `${fmtMs(stages.firstBubbleP50Ms)} / ${fmtMs(stages.firstBubbleP95Ms)}`
            : '—',
        );
        const d = cls.delivery;
        setChip('ovDeliveryTotal', d?.sampleCount ? `${fmtMs(d.endToEndMs.p50)} / ${fmtMs(d.endToEndMs.p95)} · ${d.sampleCount} 轮` : '—');
        const byScene = Object.entries({ private: '私聊', group: '群聊', image: '含图', text: '纯文字' })
          .filter(([key]) => d?.breakdown?.[key]?.sampleCount)
          .map(([key, label]) => {
            const row = d.breakdown[key];
            return `${label} ${fmtMs(row.p50)} / ${fmtMs(row.p95)}（${row.sampleCount}）`;
          });
        setChip('ovDeliveryBreakdown', byScene.join(' · ') || '—');
        setChip(
          'ovDeliveryRetry',
          d?.retryCount
            ? `${d.retryCount} 次 · ${fmtMs(d.retryWaitMs.p50)} / ${fmtMs(d.retryWaitMs.p95)}`
            : '—',
        );
        setChip('ovDeliveryParts', d?.sampleCount ? `${[d.intakeMs, d.debounceMs, d.prepareMs, d.queueMs].map((x) => x.p50).join(' / ')} ms` : '—');
        setChip(
          'ovDeliveryOutbound',
          d?.outboundCount
            ? `${[d.beforeSendMs, d.sendQueueMs, d.transportMs].map((x) => `${x.p50} / ${x.p95}`).join(' · ')} ms`
            : '—',
        );
        setChip('ovClsTotalMs', fmtMs(stages.totalTurnP50Ms));
        const savedMs = Number(cls.savedLeadMs) || 0;
        setChip('ovClsSavedMs', savedMs > 0 ? `-${formatObsMs(savedMs)}` : '—');
        const streamTurns = Number(cls.streamedFirstBubbleTurns) || 0;
        const splitTurns = Number(cls.sentenceSplitStreamTurns) || 0;
        setChip(
          'ovClsStreamRate',
          cls.streamHitRatePct != null
            ? `${cls.streamHitRatePct}% (${streamTurns}轮 / 标点${splitTurns})`
            : '—',
        );
        if (Number(stages.firstBubbleP50Ms) > 0) {
          const savedTxt = savedMs > 0 ? ` · 提前 ${formatObsMs(savedMs)}` : '';
          badgeEl.textContent = `首泡 P50 ${formatObsMs(stages.firstBubbleP50Ms)}${savedTxt}`;
        } else if (Number(stages.totalTurnP50Ms) > 0) {
          badgeEl.textContent = `整轮 P50 ${formatObsMs(stages.totalTurnP50Ms)}`;
        } else {
          badgeEl.textContent = '极速链路已就绪';
        }
      }
      const fp = socialV2Cfg && typeof socialV2Cfg === 'object' && socialV2Cfg.fastPath
        ? socialV2Cfg.fastPath
        : null;
      setChip(
        'ovClsCompactStatus',
        fp?.simpleQuestionCompact !== false && (fp?.enabled === false || fp?.promptDiet === false)
          ? '暂未生效，需开启极速链路和同会话增量瘦身。'
          : '',
      );
      document.querySelectorAll('input[data-cls-fp]').forEach((chk) => {
        const key = chk.getAttribute('data-cls-fp');
        if (!key || chk.disabled) return;
        if (fp) chk.checked = fp[key] !== false;
      });
    }

    let __ovClsEventsBound = false;
    function ensureClientLsSpeedupEventsBound() {
      if (__ovClsEventsBound) return;
      __ovClsEventsBound = true;
      document.addEventListener('change', async (ev) => {
        const chk = ev.target?.closest?.('input[data-cls-fp]');
        if (!chk) return;
        const key = chk.getAttribute('data-cls-fp');
        if (!key) return;
        const nextVal = Boolean(chk.checked);
        chk.disabled = true;
        try {
          const res = await api('/api/socialV2/config', 'POST', {
            fastPath: { [key]: nextVal },
          });
          if (!res || res.ok === false) {
            throw new Error(res?.error || '保存提速开关失败');
          }
          const compact = key === 'simpleQuestionCompact';
          const fp = res.config?.fastPath;
          if (compact && fp?.simpleQuestionCompact !== nextVal) {
            throw new Error('当前后端未确认 QQ 简单问句设置');
          }
          if (res?.config) {
            __ovLastSocialV2Config = res.config;
            renderClientLsSpeedupPanel(lastKnownStatus?.observability?.clientLsSpeedup || null, __ovLastSocialV2Config);
          }
          if (key === 'directAtTurbo' && nextVal && res?.config?.fastPath?.directAtTurbo !== true) {
            throw new Error('当前后端未确认开启群聊直接 @ 加速');
          }
          const label = compact ? 'QQ 简单问句精简上下文'
            : (key === 'directAtTurbo' ? '群聊直接 @ 加速' : `免 CLI 提速项：${key}`);
          if (compact && nextVal && (fp.enabled === false || fp.promptDiet === false)) {
            showConsoleToast('已保存，暂未生效。请开启极速链路和同会话增量瘦身。');
          } else {
            showConsoleToast(`已${nextVal ? '开启' : '关闭'}${label}`);
          }
        } catch (err) {
          chk.checked = !nextVal;
          showConsoleToast(`保存失败：${err?.message || err}`);
        } finally {
          chk.disabled = false;
        }
      });

      const runClsBench = async (refreshMcp) => {
        const drawer = document.getElementById('ovClientLsSpeedupDrawer');
        if (drawer && !drawer.open) drawer.open = true;
        const resEl = document.getElementById('ovClsBenchResult');
        const pingBtn = document.getElementById('btnOvClsPing');
        const mcpBtn = document.getElementById('btnOvClsRefreshMcp');
        if (pingBtn) pingBtn.disabled = true;
        if (mcpBtn) mcpBtn.disabled = true;
        if (resEl) {
          resEl.hidden = false;
          resEl.textContent = refreshMcp
            ? '正在通知 Antigravity LS 热刷极速精简 MCP 并探测延迟…'
            : '正在探测本机 Antigravity LS RPC 延迟与 MCP 工具挂载数…';
        }
        try {
          const out = await api('/api/system/client-ls-speedup/bench', 'POST', { refreshMcp });
          if (!out || (out.ok === false && !out.probe)) {
            throw new Error(out?.error || '测速接口未返回有效探测结果');
          }
          const p = out?.probe || {};
          if (out?.metrics) renderClientLsSpeedupPanel(out.metrics, __ovLastSocialV2Config);
          if (!p.connected) {
            if (resEl) resEl.textContent = '未探测到运行中的 Antigravity 客户端 LS 进程（请确认客户端已打开）。';
            showConsoleToast('未探测到运行中的 Antigravity 客户端 LS 进程');
            return;
          }
          if (Number.isFinite(Number(p.rpcPingMs))) {
            const rpcEl = document.getElementById('ovClsRpcMs');
            if (rpcEl && (rpcEl.textContent === '—' || String(rpcEl.textContent || '').startsWith('RTT '))) {
              rpcEl.textContent = `RTT ${p.rpcPingMs}ms`;
            }
            const badgeEl = document.getElementById('ovClsBadge');
            if (badgeEl && (badgeEl.textContent === '待采样' || String(badgeEl.textContent || '').startsWith('LS RTT '))) {
              badgeEl.textContent = `LS RTT ${p.rpcPingMs}ms`;
            }
          }
          const slimHint = p.slimActive
            ? ' [client_ls_slim 极速瘦身生效]'
            : (p.mcpToolCount > 75 ? ' [当前仍为旧全量工具，可点右侧热刷]' : '');
          const refHint = refreshMcp ? ` · 总耗时 ${p.durationMs ?? 0}ms` : '';
          if (resEl) {
            resEl.textContent = `LS RPC RTT ${p.rpcPingMs ?? '—'}ms · MCP ${p.mcpReady ? 'READY' : (p.mcpStatus || '未就绪')} · OneBot 工具数 ${p.mcpToolCount ?? 0}${slimHint}${refHint}`;
          }
          if (refreshMcp) {
            showConsoleToast(p.refreshed ? `已热刷极速 MCP · RTT ${p.rpcPingMs ?? '—'}ms` : 'LS 已响应，但热刷未确认');
          } else {
            showConsoleToast(`LS RPC 测速完成：RTT ${p.rpcPingMs ?? '—'}ms · MCP 工具数 ${p.mcpToolCount ?? 0}`);
          }
        } catch (err) {
          const errText = err?.message || String(err);
          if (resEl) resEl.textContent = `测速失败：${errText}`;
          showConsoleToast(`LS RPC 测速失败：${errText}`);
        } finally {
          if (pingBtn) pingBtn.disabled = false;
          if (mcpBtn) mcpBtn.disabled = false;
        }
      };

      document.addEventListener('click', (ev) => {
        if (ev.target?.closest?.('#btnOvClsPing')) {
          ev.preventDefault();
          void runClsBench(false);
        } else if (ev.target?.closest?.('#btnOvClsRefreshMcp')) {
          ev.preventDefault();
          void runClsBench(true);
        }
      });
    }

    function ensureActivityFeedEventsBound() {
      const filtersBar = document.getElementById('ovActivityFilters');
      if (filtersBar && !filtersBar.__tsFilterBound) {
        filtersBar.__tsFilterBound = true;
        filtersBar.addEventListener('click', (ev) => {
          const btn = ev.target && ev.target.closest ? ev.target.closest('[data-act-filter]') : null;
          if (!btn) return;
          const next = btn.getAttribute('data-act-filter') || 'all';
          __ovActivityFilter = next;
          filtersBar.querySelectorAll('[data-act-filter]').forEach((b) => {
            const on = b.getAttribute('data-act-filter') === next;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', String(on));
          });
          renderOverviewActivityFeed(__ovCachedActivityItems, __ovCachedSessionNames);
        });
      }

      const feedList = document.getElementById('ovActivityFeedList');
      if (feedList && !feedList.__tsFeedBound) {
        feedList.__tsFeedBound = true;
        feedList.addEventListener('click', (ev) => {
          const btn = ev.target && ev.target.closest ? ev.target.closest('[data-live-key]') : null;
          if (!btn) return;
          const targetKey = btn.getAttribute('data-live-key') || '';
          navigateToLiveSession(targetKey);
        });
      }
    }

    function navigateToLiveSession(targetKey) {
      if (typeof setConsolePage === 'function') {
        setConsolePage('live', { focus: true });
      }
      const sel = document.getElementById('liveSessionFilter');
      if (sel && targetKey) {
        const hasOpt = Array.from(sel.options || []).some((opt) => opt.value === targetKey);
        if (hasOpt) {
          sel.value = targetKey;
          sel.dispatchEvent(new Event('change'));
        }
      }
    }

    function renderFfmpegCapabilityStatus(ff) {
      if (!ff || typeof ff !== 'object') return;
      const available = Boolean(ff.available);
      const statEl = document.getElementById('ovStatFfmpeg');
      const chipEl = document.getElementById('ovStatFfmpegChip');
      const ovNoticeEl = document.getElementById('ovFfmpegNotice');
      const stickerNoticeEl = document.getElementById('stickerFfmpegNotice');

      if (statEl) {
        statEl.textContent = available ? '多帧网格' : '首帧降级';
        statEl.className = available ? 'ok' : '';
      }
      if (chipEl) {
        chipEl.hidden = available;
        chipEl.title = available
          ? `FFmpeg 已就绪（${ff.path || 'PATH'}）：QQ 动态 GIF 自动抽帧拼成多帧网格识别`
          : '未检测到本机 ffmpeg：QQ 动态 GIF 已自动启用内置首帧 PNG 解码兜底；安装 ffmpeg 加入 PATH（或在 config.json 配置 socialV2.voice.ffmpegPath）可开启多帧网格识别与语音音量调节';
      }
      const missingHtml = '<strong>未检测到 FFmpeg</strong>：QQ 动态 GIF 已自动启用<strong>内置首帧 PNG 识别兜底</strong>（不会报错拒发）；如需开启 GIF 多帧网格拼图识别、动图体积压缩与语音音量处理，请安装 <code>ffmpeg</code> 加入系统 <code>PATH</code> 或在 <code>config.json</code> 配置 <code>socialV2.voice.ffmpegPath</code>。';
      if (ovNoticeEl) {
        ovNoticeEl.hidden = available;
        if (!available) ovNoticeEl.innerHTML = missingHtml;
      }
      if (stickerNoticeEl) {
        stickerNoticeEl.hidden = false;
        stickerNoticeEl.innerHTML = available
          ? `<strong>FFmpeg 动图引擎已就绪</strong>${ff.path ? `（<code>${safeEsc(ff.path)}</code>）` : ''}：支持 QQ 动态 GIF 自动抽帧拼成多帧网格供模型识别，并支持表情动图压缩。`
          : missingHtml;
      }
    }

    let __ovLivePreviewInFlight = false;
    let __lastOvLivePreviewHtml = '';
    let __ovExtrasFetchAt = 0;
    let __ovExtrasInFlight = false;
    let __ovLastSocialV2Config = null;
    let __ovLastSocialV2Slang = null;
    let __ovLastWakeHourly = null;
    let __ovLastDouyinStatus = null;
    let __ovLastNcmStatus = null;
    let __ovLastPerceptionStatus = null;
    let __ovLastMemOverview = null;
    let __ovSelectedPresetId = '';

    function syncOverviewPresetFromV2(activeId) {
      const id = String(activeId ?? '').trim();
      __ovSelectedPresetId = OV_PRESET_LABELS[id] ? id : '';
      __ovExtrasFetchAt = 0;
      const nameEl = document.getElementById('ovPresetName');
      if (!nameEl) return;
      if (__ovSelectedPresetId) {
        nameEl.textContent = OV_PRESET_LABELS[__ovSelectedPresetId];
      } else if (id.startsWith('custom:')) {
        const targetId = id.slice(7);
        const list = typeof v2CustomPresetsCache !== 'undefined' && Array.isArray(v2CustomPresetsCache) ? v2CustomPresetsCache : [];
        const found = list.find((p) => p && p.id === targetId);
        nameEl.textContent = found?.name || '自定义预设';
      } else if (id === '') {
        nameEl.textContent = '手动微调';
      }
    }

    function setOvFlag(id, label, isOn) {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('is-on', Boolean(isOn));
      el.title = `${label}：${isOn ? '已开启' : '已关闭'}`;
    }

    function renderOverviewPresetTile(cfg, paused, extra = {}) {
      const nameEl = document.getElementById('ovPresetName');
      const dotEl = document.getElementById('ovPresetDot');
      const metaEl = document.getElementById('ovPresetMeta');
      const toolsEl = document.getElementById('ovPresetTools');
      const quotaTextEl = document.getElementById('ovPresetQuotaText');
      const quotaFillEl = document.getElementById('ovPresetQuotaFill');
      if (!nameEl || !dotEl || !metaEl) return;
      if (!cfg || typeof cfg !== 'object') {
        dotEl.className = paused ? 'ov-dot is-err' : 'ov-dot is-idle';
        if (paused) nameEl.textContent = '已暂停';
        return;
      }
      const w = cfg.wake || {};
      const pa = cfg.proactive || {};
      const stk = cfg.sticker || {};
      const ttsOn = cfg.voice?.tts?.enabled === true;
      const stkOn = stk.enabled !== false;
      const kmOn = cfg.kaomoji?.enabled === true;
      const paOn = pa.enabled === true;
      const waitOn = w.preSleepWaitEnabled === true;
      const slangCfg = extra.slang || __ovLastSocialV2Slang || {};
      const slangOn = Boolean(slangCfg.autoExtract || slangCfg.autoResearch);
      const probPct = Math.round(Number(w.recommendedProbability ?? 0.05) * 100);
      const hourCap = Number(w.maxWakePerHour ?? 12);
      const fullPreset = detectOverviewPresetLabel(cfg);
      const shortPresetMap = { 极简省流: '省流', 日常均衡: '均衡', 活跃群聊: '活跃', 完整模式: '完整', 手动微调: '微调', 自定义配置: '自定义' };
      nameEl.textContent = shortPresetMap[fullPreset] || fullPreset;
      nameEl.title = fullPreset;
      if (paused || cfg.enabled === false) {
        dotEl.className = 'ov-dot is-err';
      } else {
        dotEl.className = 'ov-dot is-ok';
      }
      metaEl.textContent = `接话 ${probPct}%`;
      metaEl.title = `随机接话概率 ${probPct}%，每小时最多唤醒 ${hourCap} 次`;

      const vals = (cfg.tools && typeof cfg.tools === 'object') ? Object.values(cfg.tools) : [];
      const total = vals.length;
      const onCount = vals.filter((v) => v === true).length;
      if (toolsEl) {
        toolsEl.textContent = total > 0 ? `${onCount} 项工具就绪` : '工具加载中';
        toolsEl.title = total > 0 ? `已开启 ${onCount} / ${total} 个工具` : '';
      }
      const toolPct = total > 0 ? Math.round((onCount / total) * 100) : probPct;
      setRingSlot('ovPresetRing', {
        value: `${toolPct}%`,
        percent: toolPct,
        tone: (paused || cfg.enabled === false) ? 'red' : 'blue',
        size: 38,
      });

      setOvFlag('ovFlagSticker', '表情包', stkOn);
      setOvFlag('ovFlagKaomoji', '颜文字', kmOn);
      setOvFlag('ovFlagTts', '语音', ttsOn);
      setOvFlag('ovFlagProactive', '主动冒泡', paOn);
      setOvFlag('ovFlagSlang', '黑话学习', slangOn);
      setOvFlag('ovFlagWait', '5分蹲守', waitOn);

      const capPairs = [
        ['表情包', stkOn],
        ['颜文字', kmOn],
        ['语音', ttsOn],
        ['冒泡', paOn],
        ['黑话', slangOn],
        ['蹲守', waitOn],
      ];
      const onCaps = capPairs.filter(([, on]) => on).map(([label]) => label);
      const sumCapEl = document.getElementById('ovPresetSummary');
      if (sumCapEl) {
        sumCapEl.textContent = `开 ${onCaps.length} 项`;
        sumCapEl.title = onCaps.length ? `已开启：${onCaps.join('、')}` : '未开启附加表达能力';
      }

      const wh = extra.wakeHourly || __ovLastWakeHourly;
      if (quotaTextEl && quotaFillEl) {
        if (wh && typeof wh === 'object') {
          const used = Number(wh.usedMax) || 0;
          const limit = Number(wh.limit) || hourCap;
          quotaTextEl.textContent = limit > 0 ? `唤醒 ${used}/${limit}` : `唤醒 ${used}`;
          quotaTextEl.title = `单会话过去 1 小时最高 ${used} 次，全部会话共 ${Number(wh.usedTotal) || 0} 次`;
          const pct = limit > 0 ? Math.min(100, Math.max(0, Math.round((used / limit) * 100))) : 0;
          quotaFillEl.style.width = `${pct}%`;
          quotaFillEl.className = 'ov-quota-fill'
            + (limit > 0 && used >= limit ? ' is-full' : (limit > 0 && used / limit >= 0.8 ? ' is-warn' : ''));
        } else {
          quotaTextEl.textContent = hourCap > 0 ? `限 ${hourCap}/时` : '唤醒 —';
          quotaFillEl.style.width = '0%';
          quotaFillEl.className = 'ov-quota-fill';
        }
      }
      renderOverviewCharts();
    }

    function setOvChannelRowState(chipId, dotId, detailId, label, text, tone, fullTip = '') {
      const dot = document.getElementById(dotId);
      const chip = document.getElementById(chipId);
      const detail = document.getElementById(detailId);
      if (dot) dot.className = `ov-dot ${tone || 'is-idle'}`;
      if (detail) detail.textContent = String(text || '—');
      if (chip) chip.title = `${label}：${fullTip || text || '—'}（点击配置）`;
    }

    function renderOverviewMemoryTile(memOv) {
      const mainEl = document.getElementById('ovMemoryMain');
      const metaEl = document.getElementById('ovMemoryMeta');
      const stateEl = document.getElementById('ovMemoryState');
      const dotEl = document.getElementById('ovMemoryDot');
      const fFacts = document.getElementById('ovMemFlagFacts');
      const fWiki = document.getElementById('ovMemFlagWiki');
      const fEvents = document.getElementById('ovMemFlagEvents');
      if (!mainEl) return;

      const ov = (memOv && typeof memOv === 'object')
        ? memOv
        : (typeof memUiState !== 'undefined' && memUiState?.overview ? memUiState.overview : null);
      if (!ov || typeof ov !== 'object') return;

      const c = ov.counts || {};
      const rawList = Array.isArray(ov.profiles) ? ov.profiles : [];
      let profilesCount = Number(c.l2 || 0);
      if (rawList.length) {
        profilesCount = typeof mergeProfilesByUser === 'function'
          ? mergeProfilesByUser(rawList).length
          : rawList.length;
      }
      const factsCount = Number(c.l1 || 0);
      const wikiCount = Number(c.wikiPages || 0);
      const eventsCount = Number(c.l0 || 0);
      const dmCount = Number(c.dmProfiles || 0);
      const conflictsCount = Number(c.conflicts || 0);
      const dlqCount = Number(c.dlqPending || 0);

      mainEl.textContent = `${profilesCount} 画像`;
      if (stateEl) {
        stateEl.textContent = conflictsCount > 0
          ? `待裁决 ${conflictsCount}`
          : `记忆 ${profilesCount + factsCount}`;
      }
      if (metaEl) {
        metaEl.textContent = dlqCount > 0 ? `待重试 ${dlqCount}` : `私聊 ${dmCount}`;
      }
      if (dotEl) {
        dotEl.className = dlqCount > 0 ? 'ov-dot is-err' : (conflictsCount > 0 ? 'ov-dot is-active' : 'ov-dot is-ok');
      }
      const totalStructured = profilesCount + factsCount + wikiCount;
      const ratioPct = totalStructured > 0
        ? Math.min(100, Math.max(12, Math.round(((profilesCount + factsCount) / Math.max(totalStructured, 1)) * 100)))
        : 0;
      const ringVal = profilesCount >= 100 ? `${profilesCount}` : String(profilesCount);
      setRingSlot('ovMemoryRing', {
        value: ringVal,
        percent: ratioPct,
        tone: dlqCount > 0 ? 'red' : (conflictsCount > 0 ? 'amber' : 'purple'),
        size: 34,
      });

      if (fFacts) {
        fFacts.textContent = `事实 ${factsCount}`;
        fFacts.classList.toggle('is-on', factsCount > 0);
      }
      if (fWiki) {
        fWiki.textContent = `Wiki ${wikiCount}`;
        fWiki.classList.toggle('is-on', wikiCount > 0);
      }
      if (fEvents) {
        const evShort = eventsCount >= 10000 ? `${(eventsCount / 1000).toFixed(1)}k` : String(eventsCount);
        fEvents.textContent = `事件 ${evShort}`;
        fEvents.classList.toggle('is-on', eventsCount > 0);
      }
      const navCnt = document.getElementById('navMemoryCount');
      if (navCnt && (navCnt.textContent === '—' || !navCnt.textContent)) {
        navCnt.textContent = String(profilesCount);
      }
      renderOverviewKpis(__ovLastObs, ov);
    }

    function renderOverviewChannelsTile(status, douyinData, ncmData) {
      const sumEl = document.getElementById('ovChannelsSummary');
      const st = status && typeof status === 'object' ? status : {};
      const bili = st.bilibili || {};
      let biliText = '未登录';
      let biliTip = '未登录';
      let biliTone = 'is-idle';
      if (bili.loggedIn) {
        const base = bili.enabled ? '监听中' : '已连接';
        const q = bili.quota;
        biliText = base;
        biliTip = (q && Number.isFinite(Number(q.commentsLimit)))
          ? `${base} · 评论 ${Number(q.commentsUsed || 0)}/${Number(q.commentsLimit)}`
          : base;
        biliTone = 'is-ok';
      }
      setOvChannelRowState('ovChBiliChip', 'ovChBiliDot', 'ovChBiliDetail', 'B站', biliText, biliTone, biliTip);

      let dyText = '空闲';
      let dyTone = 'is-idle';
      if (douyinData && typeof douyinData === 'object') {
        if (douyinData.watch?.running) {
          dyText = '刷片中';
          dyTone = 'is-active is-pulse';
        } else if (douyinData.runtime?.connected) {
          const playing = douyinData.runtime?.state?.hasVideo && douyinData.runtime?.state?.paused === false;
          if (playing) {
            dyText = '播放中';
            dyTone = 'is-active is-pulse';
          } else {
            dyText = douyinData.runtime?.windowState === 'minimized' ? '待命' : '已就绪';
            dyTone = 'is-ok';
          }
        }
      } else {
        const navDy = document.getElementById('navDouyinBadge')?.textContent?.trim();
        if (navDy) {
          dyText = navDy === '后台待命' ? '待命' : navDy;
          if (navDy === '刷片中' || navDy === '播放中') dyTone = 'is-active is-pulse';
          else if (navDy === '已就绪' || navDy === '后台待命') dyTone = 'is-ok';
        }
      }
      setOvChannelRowState('ovChDouyinChip', 'ovChDouyinDot', 'ovChDouyinDetail', '抖音', dyText, dyTone);

      const wc = st.wechat || {};
      let wcText = '去接入';
      let wcTip = '去接入 →';
      let wcTone = 'is-idle';
      if (wc.enabled) {
        if (wc.connected) {
          const rel = wc.lastPacketAt > 0 ? formatOvRelativeTime(wc.lastPacketAt) : '';
          wcText = '已连接';
          wcTip = rel ? `已连接 · ${rel}` : '已连接';
          wcTone = 'is-ok';
        } else {
          wcText = '待连接';
          wcTip = '待连接';
          wcTone = 'is-idle';
        }
      }
      setOvChannelRowState('ovChWechatChip', 'ovChWechatDot', 'ovChWechatDetail', '微信', wcText, wcTone, wcTip);

      let ncmText = '未登录';
      let ncmTip = '未扫码登录';
      let ncmTone = 'is-idle';
      if (ncmData && typeof ncmData === 'object') {
        const room = ncmData.room;
        const inRoom = Boolean(room && room.active);
        const playing = Boolean(inRoom && room.playing);
        const trackName = room?.track?.name ? String(room.track.name) : '';
        if (ncmData.loggedIn) {
          if (playing) {
            ncmText = '听歌中';
            ncmTip = trackName ? `听歌中 · ${trackName}` : '一起听播放中';
            ncmTone = 'is-active is-pulse';
          } else if (inRoom) {
            ncmText = '在房';
            ncmTip = trackName ? `在房待命 · ${trackName}` : '一起听房间待命';
            ncmTone = 'is-ok';
          } else {
            ncmText = '已登录';
            ncmTip = ncmData.profile?.nickname ? `已登录 · ${ncmData.profile.nickname}` : '已登录空闲';
            ncmTone = 'is-ok';
          }
        }
        const navNcm = document.getElementById('navNcmBadge');
        if (navNcm) {
          navNcm.textContent = !ncmData.loggedIn ? '扫码' : (playing ? '听歌中' : (inRoom ? '在房' : '空闲'));
        }
      } else {
        const navNcmText = document.getElementById('navNcmBadge')?.textContent?.trim();
        if (navNcmText && navNcmText !== '扫码') {
          ncmText = navNcmText === '空闲' ? '已登录' : navNcmText;
          ncmTip = ncmText;
          ncmTone = navNcmText === '听歌中' ? 'is-active is-pulse' : 'is-ok';
        }
      }
      setOvChannelRowState('ovChNcmChip', 'ovChNcmDot', 'ovChNcmDetail', '网易云', ncmText, ncmTone, ncmTip);

      const qqOnline = Boolean(st.onebot?.connected || st.onebotConnected);
      const chAgg = typeof globalScope.computeOverviewChannelsSummary === 'function'
        ? globalScope.computeOverviewChannelsSummary({ qqOnline, biliActive: biliTone !== 'is-idle', dyActive: dyTone !== 'is-idle', wcActive: wcTone !== 'is-idle', ncmActive: ncmTone !== 'is-idle', perceptionSnap: __ovLastPerceptionStatus })
        : { onlineCount: (qqOnline ? 1 : 0) + [biliTone, dyTone, wcTone, ncmTone].filter((t) => t !== 'is-idle').length, totalChannels: 8, ratioText: '0/8', percent: 0, subtitle: 'QQ · 网易云 · 电脑 · 苹果手机 · X', badgeText: '向导' };
      __ovLastActiveChannelCount = chAgg.onlineCount;
      if (sumEl) sumEl.textContent = chAgg.onlineCount > 0 ? `${chAgg.ratioText} 在线` : '均空闲';
      setRingSlot('ovChannelsRing', { value: chAgg.ratioText, percent: chAgg.percent, tone: chAgg.onlineCount > 0 ? 'green' : 'muted', dashed: chAgg.onlineCount === 0, size: 38 });
      const chSubEl = document.getElementById('ovChannelsSub');
      if (chSubEl) chSubEl.textContent = chAgg.subtitle;
      const wmEl = document.getElementById('ovWorkloadMeta');
      if (wmEl) wmEl.textContent = '点击任意卡片直达对应工作区';
      const navChBadge = document.getElementById('navChannelsBadge');
      if (navChBadge) navChBadge.textContent = chAgg.onlineCount > 0 ? chAgg.ratioText : (qqOnline ? '已连' : '向导');
      renderOverviewCharts();
    }

    async function refreshOverviewExtras(status, { force = false } = {}) {
      const hasTiles = document.getElementById('ovPresetTile')
        || document.getElementById('ovChannelsTile')
        || document.getElementById('ovMemoryTile');
      if (!hasTiles) return;
      const paused = Boolean(status?.socialV2Paused);
      if (__ovLastSocialV2Config) {
        renderOverviewPresetTile(__ovLastSocialV2Config, paused, {
          slang: __ovLastSocialV2Slang,
          wakeHourly: __ovLastWakeHourly,
        });
      }
      renderOverviewMemoryTile(__ovLastMemOverview);
      renderOverviewChannelsTile(status, __ovLastDouyinStatus, __ovLastNcmStatus);

      const now = Date.now();
      if (__ovExtrasInFlight || document.hidden) return;
      if (!force && __ovExtrasFetchAt > 0 && now - __ovExtrasFetchAt < 15_000) return;
      __ovExtrasInFlight = true;
      __ovExtrasFetchAt = now;
      try {
        const [cfgSettled, dySettled, ncmSettled, memSettled, percSettled] = await Promise.allSettled([
          api('/api/socialV2/config'),
          api('/api/douyin/status'),
          api('/api/ncm/status'),
          api('/api/memory-v2/overview'),
          api('/api/perception/snapshot'),
        ]);
        if (cfgSettled.status === 'fulfilled' && cfgSettled.value?.config) {
          __ovLastSocialV2Config = cfgSettled.value.config;
          if (cfgSettled.value.slang) __ovLastSocialV2Slang = cfgSettled.value.slang;
          if (cfgSettled.value.wakeHourly) __ovLastWakeHourly = cfgSettled.value.wakeHourly;
          const activeStatus = typeof lastKnownStatus !== 'undefined' ? lastKnownStatus : status;
          renderOverviewPresetTile(__ovLastSocialV2Config, Boolean(activeStatus?.socialV2Paused), {
            slang: __ovLastSocialV2Slang,
            wakeHourly: __ovLastWakeHourly,
          });
          renderClientLsSpeedupPanel(activeStatus?.observability?.clientLsSpeedup || null, __ovLastSocialV2Config);
          emitBus('overview:quota', {
            wakeHourly: __ovLastWakeHourly,
            config: __ovLastSocialV2Config,
          });
        }
        if (dySettled.status === 'fulfilled' && dySettled.value?.ok) {
          __ovLastDouyinStatus = dySettled.value;
        }
        if (ncmSettled.status === 'fulfilled' && ncmSettled.value?.ok) {
          __ovLastNcmStatus = ncmSettled.value;
        }
        if (percSettled.status === 'fulfilled' && percSettled.value?.ok) {
          __ovLastPerceptionStatus = percSettled.value;
          globalScope.setLastPerceptionSnapshot?.(percSettled.value);
        }
        if (memSettled.status === 'fulfilled' && memSettled.value?.ok) {
          __ovLastMemOverview = memSettled.value;
          renderOverviewMemoryTile(__ovLastMemOverview);
          emitBus('overview:memory', __ovLastMemOverview);
        }
        const latestStatus = typeof lastKnownStatus !== 'undefined' ? (lastKnownStatus || status) : status;
        renderOverviewChannelsTile(latestStatus, __ovLastDouyinStatus, __ovLastNcmStatus);
        touchUpdatedAt();
      } finally {
        __ovExtrasInFlight = false;
      }
    }

    function renderOverviewActivityFeed(items, sessionNames) {
      const feedList = document.getElementById('ovActivityFeedList');
      const countEl = document.getElementById('ovActivityCount');
      if (!feedList) return;
      const list = Array.isArray(items) ? items : [];
      const filtered = list.filter((it) => {
        if (__ovActivityFilter === 'all') return true;
        if (__ovActivityFilter === 'reply') return resolveActivityCategory(it) === 'reply';
        if (__ovActivityFilter === 'silent') return resolveActivityCategory(it) === 'silent';
        if (__ovActivityFilter === 'tool') return Number(it.toolCount) > 0;
        return true;
      });
      if (countEl) {
        countEl.textContent = __ovActivityFilter === 'all'
          ? `${list.length} 条`
          : `${filtered.length} / ${list.length} 条`;
      }
      if (!filtered.length) {
        feedList.innerHTML = (
          '<div class="ts-act-empty" role="status">'
          + '<span class="ts-act-empty-ico" aria-hidden="true">'
          + '<svg class="lg-sf-ico" viewBox="0 0 24 24" width="16" height="16" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 14.5a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
          + '</span>'
          + `<span>${__ovActivityFilter === 'all' ? '等待新消息或工具调用，近期回合将在此实时展示。' : '当前筛选分类下暂无记录。'}</span>`
          + '</div>'
        );
        return;
      }

      const charts = getCharts();
      const rowsHtml = filtered.map((it) => {
        const name = summarizeOvLiveSessionName(it.sessionKey, sessionNames);
        const tone = resolveActivityTone(it);
        const avatarHtml = typeof renderOverviewActivityAvatarHtml === 'function'
          ? renderOverviewActivityAvatarHtml(it.sessionKey, name, tone, safeEsc)
          : `<span class="ts-act-avatar is-${tone}" aria-hidden="true">${safeEsc(Array.from(name || '猫').slice(0, 2).join(''))}</span>`;
        const pillHtml = charts && typeof charts.renderStatusPill === 'function'
          ? charts.renderStatusPill({ label: it.stateLabel || '已完成', tone })
          : `<span class="ts-pill is-${tone}"><span class="ts-pill-dot" aria-hidden="true"></span><span>${safeEsc(it.stateLabel || '已完成')}</span></span>`;
        const modelShort = it.model ? String(it.model).replace(/^models\//, '').slice(0, 26) : '';
        const toolHint = it.toolCount > 0 ? ` · ${it.toolCount} 次工具` : '';
        const moreIcon = '<svg class="lg-sf-ico" viewBox="0 0 24 24" width="14" height="14" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>';
        return (
          `<div class="ts-activity-row">`
          + avatarHtml
          + `<div class="ts-act-main">`
          + `<div class="ts-act-title" title="${safeEsc(it.displayLine || '')}"><strong>${safeEsc(name)}</strong><span class="ts-act-title-snippet">${safeEsc(it.displayLine || '—')}</span></div>`
          + `<div class="ts-act-meta-row"><span class="ts-act-meta">${safeEsc(formatOvRelativeClock(it.ts))}${safeEsc(toolHint)}</span>${modelShort ? `<span class="ts-act-model-tag">${safeEsc(modelShort)}</span>` : ''}</div>`
          + `</div>`
          + `<div class="ts-act-right">${pillHtml}<button type="button" class="ts-act-more-btn" data-live-key="${safeEsc(it.sessionKey)}" aria-label="查看${safeEsc(name)}实时动态" title="前往实时围观">${moreIcon}</button></div>`
          + `</div>`
        );
      }).join('');
      feedList.innerHTML = rowsHtml;
      if (typeof hydrateOverviewActivityAvatars === 'function') hydrateOverviewActivityAvatars(feedList);
    }

    async function refreshOverviewLivePreview() {
      const box = document.getElementById('overviewLivePreviewList');
      const curPage = typeof currentConsolePage !== 'undefined' ? currentConsolePage : (globalScope.currentConsolePage || 'overview');
      if (!box || document.hidden || curPage !== 'overview' || __ovLivePreviewInFlight) return;
      if (!box.__catOvLiveDelegated) {
        box.__catOvLiveDelegated = true;
        box.addEventListener('click', (ev) => {
          const btn = ev.target?.closest?.('.ov-live-item[data-live-key], .ov-live-item[data-live-open]');
          if (!btn) return;
          navigateToLiveSession(btn.dataset.liveKey || '');
        });
      }

      __ovLivePreviewInFlight = true;
      try {
        const r = await api('/api/live/status');
        if (!r || typeof r !== 'object') return;
        const { sorted, sessionNames, activeCount } = aggregateOverviewLiveTurns(r);
        const items = sorted.slice(0, 1);
        __ovCachedActivityItems = sorted.slice(0, 6);
        __ovCachedSessionNames = sessionNames;



        const headBadge = document.getElementById('ovLiveBadge');
        if (headBadge) {
          headBadge.className = activeCount > 0 ? 'pill b ts-ov-live-pill is-live' : 'pill ts-ov-live-pill';
          headBadge.textContent = activeCount > 0 ? `Live · 思考中 (${activeCount})` : '待命中';
        }

        const charts = getCharts();
        const latestRingHtml = (valText, pct, tone, dashed) => (
          charts && typeof charts.renderRingBadge === 'function'
            ? charts.renderRingBadge({ value: valText, percent: pct, tone, dashed, size: 34 })
            : `<span class="ts-ring-badge" style="width:34px;height:34px"><span class="ts-ring-val">${safeEsc(valText)}</span></span>`
        );

        const nextHtml = items.length
          ? items.map((it) => {
              const name = summarizeOvLiveSessionName(it.sessionKey, sessionNames);
              const itemCls = it.state === 'running' ? ' is-running' : (it.state === 'error' ? ' is-error' : '');
              const dotCls = it.state === 'running'
                ? 'ov-dot is-active is-pulse'
                : (it.state === 'error' ? 'ov-dot is-err' : 'ov-dot is-ok');
              const ringTone = it.state === 'running' ? 'blue' : (it.state === 'error' ? 'red' : 'green');
              const ringPct = activeCount > 0 ? Math.min(100, activeCount * 35) : 100;
              return (
                `<button type="button" class="ov-live-item ts-workload-card${itemCls}" data-live-key="${safeEsc(it.sessionKey)}" title="点击进入猫猫围观（${safeEsc(it.stateLabel)}）">`
                + `<div class="ts-wl-top">`
                + `<span class="ts-wl-ring-slot" aria-hidden="true">${latestRingHtml(String(activeCount || 1), ringPct, ringTone, false)}</span>`
                + `<div class="ts-wl-copy">`
                + `<div class="ts-wl-kicker"><span class="ts-wl-kicker-label">最新动态</span><span class="ov-tile-time">${safeEsc(formatOvLiveClock(it.ts))}</span></div>`
                + `<div class="ts-wl-main"><i class="${dotCls}"></i><span class="ov-tile-val">${safeEsc(name)}</span><span class="ov-tile-state">${safeEsc(it.stateLabel)}</span></div>`
                + `</div></div>`
                + `<div class="ts-wl-sub"><span class="ov-tile-ellipsis" title="${safeEsc(it.displayLine || '')}">${safeEsc(it.displayLine || '—')}</span></div>`
                + `</button>`
              );
            }).join('')
          : (
            '<button type="button" class="ov-live-item ts-workload-card is-idle" data-live-open="1" title="点击进入猫猫围观">'
            + `<div class="ts-wl-top"><span class="ts-wl-ring-slot" aria-hidden="true">${latestRingHtml('0', 0, 'muted', true)}</span>`
            + '<div class="ts-wl-copy"><div class="ts-wl-kicker"><span class="ts-wl-kicker-label">最新动态</span><span class="ov-tile-time">—</span></div>'
            + '<div class="ts-wl-main"><i class="ov-dot is-idle"></i><span class="ov-tile-val">安静待命中</span></div></div></div>'
            + '<div class="ts-wl-sub"><span class="ov-tile-ellipsis">收到消息后在此实时预览最新动态</span></div>'
            + '</button>'
          );

        if (nextHtml !== __lastOvLivePreviewHtml) {
          __lastOvLivePreviewHtml = nextHtml;
          box.innerHTML = nextHtml;
        }
        renderOverviewActivityFeed(__ovCachedActivityItems, sessionNames);
        touchUpdatedAt();
      } catch {} finally {
        __ovLivePreviewInFlight = false;
      }
    }

    initOvMainTabs();
    ensureClientLsSpeedupEventsBound();
    ensureActivityFeedEventsBound();
    renderOverviewKpis(__ovLastObs, __ovLastMemOverview);
    renderOverviewCharts();

    document.getElementById('ovModelTile')?.addEventListener('click', () => {
      setOvMainTab('engine', { focus: false });
    });
    document.getElementById('ovManualRefreshBtn')?.addEventListener('click', async function () {
      this.disabled = true;
      try {
        const tasks = [
          typeof globalScope.refresh === 'function' ? globalScope.refresh() : null,
          typeof globalScope.refreshOverviewCostMetric === 'function' ? globalScope.refreshOverviewCostMetric({ force: true }) : null,
          refreshOverviewExtras(__ovLastStatus || (typeof lastKnownStatus !== 'undefined' ? lastKnownStatus : null), { force: true }),
          refreshOverviewLivePreview(),
        ].filter(Boolean);
        await Promise.allSettled(tasks);
        touchUpdatedAt();
        if (typeof globalScope.showConsoleToast === 'function') {
          globalScope.showConsoleToast('✅ 总览数据已刷新');
        }
      } finally {
        this.disabled = false;
      }
    });

    if (AYL && AYL.bus && typeof AYL.bus.on === 'function') {
      AYL.bus.on('status:updated', (st) => {
        if (!st || typeof st !== 'object') return;
        __ovLastStatus = st;
        if (st.observability) __ovLastObs = st.observability;
        renderOverviewKpis(__ovLastObs, __ovLastMemOverview);
        renderOverviewCharts();
      });
      AYL.bus.on('overview:cost', (costPayload) => {
        if (!costPayload || typeof costPayload !== 'object') return;
        __ovLastCost = costPayload;
        renderOverviewKpis(__ovLastObs, __ovLastMemOverview);
      });
    }

    if (typeof window !== 'undefined' && window.HakimiViews && typeof window.HakimiViews.register === 'function') {
      try {
        window.HakimiViews.register('overviewDashboard', {
          renderObservabilityCard,
          renderConcurrencyPanel,
          renderClientLsSpeedupPanel,
          renderFfmpegCapabilityStatus,
          renderOverviewPresetTile,
          renderOverviewMemoryTile,
          renderOverviewChannelsTile,
          refreshOverviewExtras,
          refreshOverviewLivePreview,
          setOvMainTab,
        });
      } catch {}
    }

    const __pub = {
      formatObsUptime,
      renderObservabilityCard,
      renderFfmpegCapabilityStatus,
      syncOverviewPresetFromV2,
      refreshOverviewExtras,
      refreshOverviewLivePreview,
      setOvMainTab,
      syncOverviewExtraSections,
    };
    const __live = [
      ['__ovExtrasFetchAt', () => __ovExtrasFetchAt, (v) => { __ovExtrasFetchAt = v; }],
    ];
    if (AYL) {
      for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
      AYL.exportGlobal(__pub, 'features/overview-dashboard');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
      for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/overview-dashboard', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
