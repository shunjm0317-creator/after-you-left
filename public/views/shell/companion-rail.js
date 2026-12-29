/**
 * 右侧角色实时档案栏控制器 — Studio Daylight v2.1 (public/views/companion-rail.js)
 *
 * 严格遵循零构建与 XSS 安全原则：
 * - 全部 DOM 更新均走 textContent 或转义 helper
 * - 监听 AYL.bus 的 `status:updated` / `overview:quota` / `overview:memory` 事件，减少重复拉取
 * - 定时静默刷新（仅前台可见时 30s），所有接口 Promise.allSettled 安全兜底
 * - <=1279px 抽屉开关、遮罩关闭、Esc 关闭、跳转后自动收起
 * - Watermelon UI 弹性手风琴（即将发生）+ Libraries.dev 头像微光环与 Border Beam 摘要卡
 */
(function initView_companion_rail(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const RECAP_DISMISS_KEY = 'ayl-cr-recap-dismissed';
    const REFRESH_INTERVAL_MS = 30_000;

    const rail = document.getElementById('companionRail');
    const toggleBtn = document.getElementById('companionRailToggle');
    const backdrop = document.getElementById('companionRailBackdrop');

    let __lastStatus = null;
    let __lastQuota = null;
    let __lastMemOverview = null;
    let __lastRoles = null;
    let __lastAutonomy = null;
    let __lastAlarms = null;
    let __lastReflection = null;
    let __lastV3Count = null;
    let __fetchInFlight = false;
    let __recapDismissed = false;
    let __refreshTimer = null;
    let __lastBotAvatarId = '';
    let __botAvatarReqId = 0;

    function syncBotQqAvatar(botId) {
      const cleanId = String(botId || '').trim();
      const avatarImg = document.getElementById('crAvatarImg');
      if (!avatarImg) return;
      if (!/^[1-9]\d{4,12}$/.test(cleanId)) return;
      if (__lastBotAvatarId === cleanId) return;
      __lastBotAvatarId = cleanId;
      const reqId = ++__botAvatarReqId;
      const apiFn = typeof globalScope.api === 'function' ? globalScope.api : null;
      if (!apiFn) return;
      apiFn(`/api/memory-v2/avatar?uid=${encodeURIComponent(cleanId)}&format=json`)
        .then((res) => {
          if (reqId !== __botAvatarReqId) return;
          if (res && res.ok && typeof res.dataUri === 'string' && res.dataUri.startsWith('data:image/')) {
            avatarImg.src = res.dataUri;
            avatarImg.hidden = false;
            const fb = avatarImg.parentElement?.querySelector?.('.ts-cr-avatar-fallback');
            if (fb) fb.remove();
          }
        })
        .catch(() => {});
    }
    let __openUpcomingIdx = -1;

    try {
      __recapDismissed = sessionStorage.getItem(RECAP_DISMISS_KEY) === '1';
    } catch {}

    function escapeHtml(raw) {
      return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function requestJson(url) {
      if (AYL && AYL.api && typeof AYL.api.get === 'function') return AYL.api.get(url);
      if (typeof api === 'function') return api(url);
      if (globalScope && typeof globalScope.api === 'function') return globalScope.api(url);
      return Promise.reject(new Error('api unavailable'));
    }

    function formatUptime(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      if (!Number.isFinite(Number(sec)) || s <= 0) return '—';
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      if (h > 0) return `${h}h ${m}m`;
      if (m > 0) return `${m}m ${r}s`;
      return `${r}s`;
    }

    function formatObsMs(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '';
      return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`;
    }

    function formatClockTs(ts) {
      const n = Number(ts);
      if (!Number.isFinite(n) || n <= 0) return '';
      try {
        return new Date(n).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      } catch {
        return '';
      }
    }

    function formatHourFloat(h) {
      const n = Number(h);
      if (!Number.isFinite(n)) return '';
      const norm = ((n % 24) + 24) % 24;
      const hh = Math.floor(norm);
      const mm = Math.round((norm - hh) * 60);
      return `${String(hh).padStart(2, '0')}:${String(mm === 60 ? 0 : mm).padStart(2, '0')}`;
    }

    function injectScopedStyles() {
      if (document.getElementById('tsCompanionRailStyles')) return;
      const style = document.createElement('style');
      style.id = 'tsCompanionRailStyles';
      style.textContent = `
        #companionRail .ts-cr-avatar-fallback {
          width: 64px;
          height: 64px;
          border-radius: 50%;
          border: 3px solid var(--bg-canvas);
          box-shadow: var(--shadow-sm);
          background: var(--tone-purple-soft);
          color: var(--tone-purple);
          font-size: 20px;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        #companionRail .ts-cr-status.is-offline {
          color: var(--text-muted);
        }
        #companionRail .ts-cr-status-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--tone-green);
          flex-shrink: 0;
        }
        #companionRail .ts-cr-status.is-offline .ts-cr-status-dot {
          background: var(--text-faint);
        }
        #companionRail .ts-cr-actions button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
        }
        #companionRail .ts-cr-actions button > .lg-sf-ico {
          width: 13.5px;
          height: 13.5px;
          margin: 0;
          color: var(--text-secondary);
        }
        #companionRail .ts-cr-upcoming-ico.is-blue {
          background: var(--tone-blue-soft);
          border-color: var(--tone-blue-border);
          color: var(--tone-blue-fg);
        }
        #companionRail .ts-cr-upcoming-ico.is-amber {
          background: var(--tone-amber-soft);
          border-color: var(--tone-amber-border);
          color: var(--tone-amber-fg);
        }
        #companionRail .ts-cr-upcoming-ico.is-purple {
          background: var(--tone-purple-soft);
          border-color: var(--tone-purple-border);
          color: var(--tone-purple-fg);
        }
        #companionRail .ts-cr-upcoming-ico.is-green {
          background: var(--tone-green-soft);
          border-color: var(--tone-green-border);
          color: var(--tone-green-fg);
        }
        #companionRail .ts-cr-ai-head {
          display: flex;
          align-items: center;
          gap: 6px;
          margin: 0 0 6px;
        }
        #companionRail .ts-cr-ai-head h4 {
          margin: 0;
        }
        #companionRail .ts-cr-sparkle-ico {
          width: 15px;
          height: 15px;
          color: var(--tone-purple);
          flex-shrink: 0;
        }
        #companionRail .ts-cr-ai-actions .ts-cr-later-btn {
          height: 30px;
          padding: 0 10px;
          font-size: 12px;
          color: var(--text-muted);
          background: transparent;
          border: 1px solid transparent;
          border-radius: var(--radius-sm);
          white-space: nowrap;
        }
        #companionRail .ts-cr-ai-actions .ts-cr-later-btn:hover {
          background: var(--bg-muted);
          color: var(--text-primary);
          border-color: var(--border-hairline);
        }
        #companionRail .ts-cr-ai-actions .primary {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
        }
        #companionRail .ts-cr-ai-actions .primary .lg-sf-ico {
          width: 13px;
          height: 13px;
          margin: 0;
        }
      `;
      document.head.appendChild(style);
    }

    function setCompanionRailOpen(open) {
      if (typeof globalScope.setCompanionDrawerOpen === 'function') {
        globalScope.setCompanionDrawerOpen(Boolean(open));
        return;
      }
      if (!rail) return;
      const shouldOpen = Boolean(open);
      rail.classList.toggle('is-open', shouldOpen);
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', String(shouldOpen));
        toggleBtn.classList.toggle('is-active', shouldOpen);
      }
    }

    function isCompanionRailOpen() {
      return Boolean(rail && rail.classList.contains('is-open'));
    }

    function hydrateStaticChrome() {
      if (!rail) return;
      injectScopedStyles();

      // Avatar glossy halo wrapper + graceful monogram fallback
      const avatarImg = document.getElementById('crAvatarImg');
      if (avatarImg && avatarImg.parentElement && !avatarImg.parentElement.classList.contains('ts-cr-avatar-halo')) {
        const halo = document.createElement('span');
        halo.className = 'ts-cr-avatar-halo';
        avatarImg.parentElement.insertBefore(halo, avatarImg);
        halo.appendChild(avatarImg);
      }
      if (avatarImg && !avatarImg.__tsErrBound) {
        avatarImg.__tsErrBound = true;
        avatarImg.addEventListener('error', () => {
          const wrap = avatarImg.parentElement;
          if (!wrap || wrap.querySelector('.ts-cr-avatar-fallback')) return;
          avatarImg.hidden = true;
          const fb = document.createElement('span');
          fb.className = 'ts-cr-avatar-fallback';
          fb.setAttribute('aria-hidden', 'true');
          const curName = document.getElementById('crPersonaName')?.textContent?.trim() || '汐';
          fb.textContent = Array.from(curName)[0] || '汐';
          wrap.appendChild(fb);
        });
      }

      // Upgrade 3 quick action buttons with crisp 14px SVG icons
      const actionsWrap = rail.querySelector('.ts-cr-actions');
      if (actionsWrap && !actionsWrap.__tsHydrated) {
        actionsWrap.__tsHydrated = true;
        actionsWrap.innerHTML = (
          '<button type="button" data-view="live">'
          + '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'
          + '<span>围观</span></button>'
          + '<button type="button" data-view="persona">'
          + '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>'
          + '<span>角色</span></button>'
          + '<button type="button" data-view="interact" data-target="section-pet-center">'
          + '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>'
          + '<span>桌宠</span></button>'
        );
      }

      // Update 2-col meta box labels
      const metaBox = document.getElementById('crMetaBox');
      if (metaBox) {
        const labels = metaBox.querySelectorAll('.ts-cr-meta-item > span');
        if (labels[0]) labels[0].textContent = '运行时长';
        if (labels[1]) labels[1].textContent = '内存 / 响应';
      }

      // Update status dot structure cleanly
      const statusWrap = rail.querySelector('.ts-cr-status');
      if (statusWrap && !statusWrap.querySelector('.ts-cr-status-dot')) {
        const oldDot = statusWrap.querySelector('.ts-pill-dot');
        if (oldDot) {
          oldDot.className = 'ts-cr-status-dot';
          oldDot.removeAttribute('style');
        }
      }

      // Upgrade section heading to clean localized label
      const secTitle = rail.querySelector('.ts-cr-section-title');
      if (secTitle) secTitle.textContent = '即将发生';

      // Upgrade bottom AI recap card with Libraries.dev Border Beam + Thinking Orb
      const aiCard = document.getElementById('crAiSummaryCard');
      if (aiCard) {
        if (__recapDismissed) {
          aiCard.hidden = true;
          return;
        }
        aiCard.classList.add('ts-border-beam');
        if (!aiCard.__tsHydrated) {
          aiCard.__tsHydrated = true;
          const orbMarkup = '<canvas class="ts-thinking-orb" data-orb-mode="weaving" data-orb-color="#7C3AED" width="32" height="32" aria-hidden="true"></canvas>';
          const oldH4 = aiCard.querySelector('h4');
          if (oldH4 && !oldH4.parentElement.classList.contains('ts-cr-ai-head')) {
            const head = document.createElement('div');
            head.className = 'ts-cr-ai-head';
            head.innerHTML = orbMarkup;
            oldH4.textContent = '今日动态小结';
            head.appendChild(oldH4);
            aiCard.insertBefore(head, aiCard.firstChild);
          }
          if (typeof globalScope.scanThinkingOrbs === 'function') {
            globalScope.scanThinkingOrbs();
          }
          const actions = aiCard.querySelector('.ts-cr-ai-actions');
          if (actions) {
            actions.innerHTML = (
              '<button type="button" class="primary" data-view="memory">'
              + '<svg class="lg-sf-ico" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>'
              + '<span>查看记忆小结</span></button>'
              + '<button type="button" class="ts-cr-later-btn" id="crRecapLaterBtn">稍后</button>'
            );
          }
        }
      }
    }

    function renderProfileAndMeta() {
      if (!rail) return;
      const st = __lastStatus || {};
      const obs = st.observability || {};
      const mem = obs.memory || {};
      const lat = obs.latency || {};
      const ob = st.onebot || {};

      // Persona name & fallback (resolve friendly name from /api/roles list instead of raw slug)
      let roleDisplay = '';
      if (__lastRoles && Array.isArray(__lastRoles.roles) && __lastRoles.current) {
        const matched = __lastRoles.roles.find((r) => r && (r.id === __lastRoles.current || r.name === __lastRoles.current));
        if (matched && (matched.name || matched.label)) {
          roleDisplay = String(matched.name || matched.label).split('·')[0].trim();
        }
      }
      const roleFromApi = roleDisplay || ((__lastRoles && __lastRoles.current) ? String(__lastRoles.current) : '');
      const personaName = String(st.activeRole?.name || st.roleName || st.role || roleFromApi || '你离开后的世界');
      const nameEl = document.getElementById('crPersonaName');
      if (nameEl) nameEl.textContent = personaName;

      // Bot handle & auto-fetch Bot QQ avatar (fallback to plugin logo when offline)
      const botId = st.selfId || ob?.self?.user_id || ob?.selfId || '';
      const handleEl = document.getElementById('crPersonaHandle');
      if (handleEl) {
        handleEl.textContent = botId ? `@${String(botId)}` : '@after-you-left';
      }
      if (botId) syncBotQqAvatar(botId);

      // Online / standby status
      const online = Boolean(
        ob.connected
        || st.onebotConnected
        || st.dshConnected
        || (st.agy && st.agy.engineReady),
      );
      const statusTextEl = document.getElementById('crStatusText');
      const statusWrap = rail.querySelector('.ts-cr-status');
      if (statusTextEl) {
        const activeTurns = Number(st.agy?.activeTurns) || 0;
        if (activeTurns > 0) statusTextEl.textContent = `思考中 · ${activeTurns} 轮`;
        else statusTextEl.textContent = online ? '在线' : '待命中';
      }
      if (statusWrap) {
        statusWrap.classList.toggle('is-offline', !online);
      }

      // 2-Col meta box
      const primaryEl = document.getElementById('crMetaPrimary');
      if (primaryEl) {
        primaryEl.textContent = obs.uptimeSec != null ? formatUptime(obs.uptimeSec) : '—';
      }
      const secondaryEl = document.getElementById('crMetaSecondary');
      if (secondaryEl) {
        const rss = Number.isFinite(Number(mem.rssMb)) && Number(mem.rssMb) > 0
          ? `${Number(mem.rssMb).toFixed(0)}MB`
          : '';
        const avgMs = lat.sampleCount > 0 ? formatObsMs(lat.avgMs) : '';
        if (rss && avgMs) secondaryEl.textContent = `${rss} / ${avgMs}`;
        else if (rss) secondaryEl.textContent = rss;
        else if (avgMs) secondaryEl.textContent = avgMs;
        else secondaryEl.textContent = '—';
      }
    }

    function renderQuota() {
      const labelEl = document.getElementById('crQuotaLabel');
      const fillEl = document.getElementById('crQuotaFill');
      const headLabel = rail?.querySelector('.ts-cr-progress-head > span');
      if (!labelEl || !fillEl) return;

      const wh = __lastQuota?.wakeHourly || null;
      const cfg = __lastQuota?.config || null;
      const hourCap = Number(cfg?.wake?.maxWakePerHour ?? 0);
      if (wh && typeof wh === 'object') {
        const used = Math.max(0, Number(wh.usedMax) || 0);
        const limit = Math.max(0, Number(wh.limit) || hourCap);
        const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
        if (headLabel) headLabel.textContent = limit > 0 ? `本小时活跃配额（${used} / ${limit}）` : '本小时活跃配额';
        labelEl.textContent = limit > 0 ? `${pct}%` : `${used} 次`;
        fillEl.style.width = `${pct}%`;
        return;
      }

      const obs = __lastStatus?.observability || {};
      const turns = obs.turns || {};
      const replied = Math.max(0, Number(turns.replied) || 0);
      const silent = Math.max(0, Number(turns.silent) || 0);
      const total = replied + silent;
      if (total > 0) {
        const pct = Math.min(100, Math.round((replied / total) * 100));
        if (headLabel) headLabel.textContent = `当前回复占比（${replied} / ${total}）`;
        labelEl.textContent = `${pct}%`;
        fillEl.style.width = `${pct}%`;
      } else {
        if (headLabel) headLabel.textContent = '本小时活跃配额';
        labelEl.textContent = '0%';
        fillEl.style.width = '0%';
      }
    }

    function buildUpcomingItems() {
      const items = [];
      const auto = __lastAutonomy && typeof __lastAutonomy === 'object' ? __lastAutonomy : null;
      const alarms = Array.isArray(__lastAlarms)
        ? __lastAlarms
        : (Array.isArray(auto?.alarms) ? auto.alarms : []);

      // 1) Active alarm (highest priority)
      const activeAlarm = alarms.find((a) => a && a.status !== 'done' && a.status !== 'cancelled');
      if (activeAlarm) {
        const fireTime = formatClockTs(activeAlarm.nextFireAt);
        items.push({
          tone: 'amber',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
          title: String(activeAlarm.title || '事件提醒'),
          sub: fireTime ? `下次触发 ${fireTime}` : '提醒待命',
          detail: String(activeAlarm.note || activeAlarm.message || '到点后将由自驱内核按安全边界自动触发提醒。'),
          jump: 'autonomy',
        });
      }

      // 2) Next heartbeat / exclusive kernel state
      if (auto?.kernel) {
        const k = auto.kernel;
        const p50 = Number(auto?.prediction?.p50Min);
        const sub = k.exclusiveState === 'SLEEPING'
          ? (auto?.channel?.wakeUpAt ? `预计 ${formatClockTs(auto.channel.wakeUpAt)} 苏醒` : '晚安休眠中')
          : (Number.isFinite(p50) && p50 > 0 ? `预计约 ${Math.round(p50)} 分钟内触发` : (k.exclusiveLabel || '待机观察中'));
        items.push({
          tone: k.exclusiveState === 'SLEEPING' ? 'purple' : 'blue',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.5l3 2.2"/></svg>',
          title: '下一次自驱心跳',
          sub,
          detail: `当前内核状态：${String(k.exclusiveLabel || k.exclusiveState || '待机')}，按当前冷却窗口与作息曲线动态调度。`,
          jump: 'autonomy',
        });
      }

      // 3) Circadian rhythm window
      if (auto?.circadian && items.length < 3) {
        const c = auto.circadian;
        const start = formatHourFloat(c.learnedSleepStartHour);
        const end = formatHourFloat(c.learnedSleepEndHour);
        const phase = c.dynamicPhaseLabel || (c.aiIsSleeping ? '休眠谷底' : '清醒活跃');
        items.push({
          tone: 'green',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
          title: '昼夜作息节律监控',
          sub: (start && end) ? `${phase} · 作息 ${start}–${end}` : phase,
          detail: '基于近 14 天活跃分布动态校准 Borbély 精力曲线，夜间自动降低打扰频率。',
          jump: 'autonomy',
        });
      }

      // Tasteful defaults so rail stays balanced when offline / idle
      const defaults = [
        {
          tone: 'blue',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.5l3 2.2"/></svg>',
          title: '下一次自驱心跳',
          sub: '按当前作息与冷却自动调度',
          detail: '前往自驱中心可调整 24h 节律槽、多车道配额或手动触发一次心跳检测。',
          jump: 'autonomy',
        },
        {
          tone: 'green',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
          title: '昼夜作息节律监控',
          sub: '14 天滑动自校准就绪',
          detail: '自动学习日常活跃时段并平滑切换清醒/休眠窗口。',
          jump: 'autonomy',
        },
        {
          tone: 'purple',
          icon: '<svg class="lg-sf-ico" viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="8" ry="2.8"/><path d="M4 5.5v6c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8v-6"/></svg>',
          title: '记忆巩固整理',
          sub: '空闲时段增量沉淀事实与画像',
          detail: 'Auto-Dream 会在低峰时段将热区切片整理为 L1 长期记忆卡片并更新关联索引。',
          jump: 'memory',
        },
      ];
      for (const def of defaults) {
        if (items.length >= 3) break;
        if (!items.some((it) => it.title === def.title)) items.push(def);
      }
      return items.slice(0, 3);
    }

    function renderUpcoming() {
      const listEl = document.getElementById('crUpcomingList');
      if (!listEl) return;
      const items = buildUpcomingItems();
      const chevSvg = '<svg class="lg-sf-ico ts-cr-up-chev" viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
      const nextHtml = items.map((it, idx) => {
        const isOpen = idx === __openUpcomingIdx;
        return (
          `<div class="ts-cr-up-acc${isOpen ? ' is-open' : ''}" data-up-idx="${idx}">`
          + `<button type="button" class="ts-cr-up-trigger" data-up-toggle="${idx}" aria-expanded="${isOpen}">`
          + `<span class="ts-cr-upcoming-ico is-${escapeHtml(it.tone)}" aria-hidden="true">${it.icon}</span>`
          + '<div class="ts-cr-upcoming-meta">'
          + `<strong>${escapeHtml(it.title)}</strong>`
          + `<span>${escapeHtml(it.sub)}</span>`
          + '</div>'
          + chevSvg
          + '</button>'
          + '<div class="ts-cr-up-grid"><div class="ts-cr-up-inner"><div class="ts-cr-up-detail">'
          + `<div>${escapeHtml(it.detail || '')}</div>`
          + (it.jump ? `<button type="button" class="ts-cr-up-jump" data-view="${escapeHtml(it.jump)}">前往查看 →</button>` : '')
          + '</div></div></div></div>'
        );
      }).join('');
      if (listEl.dataset.sig !== nextHtml) {
        listEl.dataset.sig = nextHtml;
        listEl.innerHTML = nextHtml;
      }
    }

    function renderAiRecap() {
      const card = document.getElementById('crAiSummaryCard');
      const textEl = document.getElementById('crAiSummaryText');
      if (!card || !textEl) return;
      if (__recapDismissed) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const replied = Math.max(0, Number(__lastStatus?.observability?.turns?.replied) || 0);
      let factCount = null;
      if (__lastMemOverview && __lastMemOverview.counts) {
        factCount = Number(__lastMemOverview.counts.l1 || 0);
      } else if (Number.isFinite(Number(__lastV3Count))) {
        factCount = Number(__lastV3Count);
      }
      const reflEntries = Array.isArray(__lastReflection?.entries) ? __lastReflection.entries : [];
      const latestRefl = reflEntries[0] || null;
      const parts = [`今日已回复 ${replied} 轮`];
      if (factCount !== null) parts.push(`沉淀 ${factCount} 条事实记忆`);
      let sentence = `${parts.join('、')}，`;
      if (latestRefl && (latestRefl.tomorrowThought || latestRefl.title)) {
        const teaser = String(latestRefl.tomorrowThought || latestRefl.title).replace(/\s+/g, ' ').trim();
        const short = teaser.length > 28 ? `${teaser.slice(0, 28)}…` : teaser;
        sentence += `最新夜思：「${short}」。`;
      } else {
        sentence += '点击查看长期记忆档案与夜思草稿。';
      }
      textEl.textContent = sentence;
    }

    function renderAll() {
      hydrateStaticChrome();
      renderProfileAndMeta();
      renderQuota();
      renderUpcoming();
      renderAiRecap();
    }

    async function fetchCompanionData() {
      if (__fetchInFlight || document.hidden) return;
      __fetchInFlight = true;
      try {
        const tasks = [
          requestJson('/api/roles'),
          requestJson('/api/v3/autonomy/status'),
          requestJson('/api/v3/autonomy/alarms'),
          requestJson('/api/v3/autonomy/night-reflection'),
        ];
        const needMemFallback = !__lastMemOverview && __lastV3Count === null;
        if (needMemFallback) {
          tasks.push(requestJson('/api/memory-v3/snapshot?scope=owner_private'));
        }
        const results = await Promise.allSettled(tasks);
        const [rolesRes, autoRes, alarmsRes, reflRes, memRes] = results;

        if (rolesRes.status === 'fulfilled' && rolesRes.value && typeof rolesRes.value === 'object') {
          __lastRoles = rolesRes.value;
        }
        if (autoRes.status === 'fulfilled' && autoRes.value?.ok) {
          __lastAutonomy = autoRes.value;
        }
        if (alarmsRes.status === 'fulfilled' && alarmsRes.value?.ok && Array.isArray(alarmsRes.value.alarms)) {
          __lastAlarms = alarmsRes.value.alarms;
        }
        if (reflRes.status === 'fulfilled' && reflRes.value?.ok) {
          __lastReflection = reflRes.value;
        }
        if (memRes && memRes.status === 'fulfilled' && memRes.value?.ok && Array.isArray(memRes.value.cards)) {
          __lastV3Count = memRes.value.cards.length;
        }
        renderAll();
      } catch {} finally {
        __fetchInFlight = false;
      }
    }

    function refreshCompanionRail(status) {
      if (status && typeof status === 'object') {
        __lastStatus = status;
      }
      renderAll();
    }

    function startPolling() {
      if (__refreshTimer) return;
      __refreshTimer = setInterval(() => {
        if (!document.hidden) void fetchCompanionData();
      }, REFRESH_INTERVAL_MS);
    }

    if (toggleBtn) {
      toggleBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setCompanionRailOpen(!isCompanionRailOpen());
      });
    }
    if (backdrop) {
      backdrop.addEventListener('click', () => setCompanionRailOpen(false));
    }
    document.addEventListener('keydown', (ev) => {
      if (ev && ev.key === 'Escape' && isCompanionRailOpen() && (window.innerWidth || 1440) < 1180) {
        setCompanionRailOpen(false);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void fetchCompanionData();
    });

    if (rail) {
      rail.addEventListener('click', (ev) => {
        const upTrigger = ev.target && ev.target.closest ? ev.target.closest('[data-up-toggle]') : null;
        if (upTrigger) {
          const idx = Number(upTrigger.getAttribute('data-up-toggle'));
          __openUpcomingIdx = __openUpcomingIdx === idx ? -1 : idx;
          const listEl = document.getElementById('crUpcomingList');
          if (listEl) {
            listEl.querySelectorAll('.ts-cr-up-acc').forEach((acc) => {
              const isOpen = Number(acc.getAttribute('data-up-idx')) === __openUpcomingIdx;
              acc.classList.toggle('is-open', isOpen);
              const t = acc.querySelector('[data-up-toggle]');
              if (t) t.setAttribute('aria-expanded', String(isOpen));
            });
          }
          return;
        }
        const laterBtn = ev.target && ev.target.closest ? ev.target.closest('#crRecapLaterBtn') : null;
        if (laterBtn) {
          __recapDismissed = true;
          try { sessionStorage.setItem(RECAP_DISMISS_KEY, '1'); } catch {}
          const card = document.getElementById('crAiSummaryCard');
          if (card) card.hidden = true;
          return;
        }
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-view]') : null;
        if (!btn) return;
        const view = btn.getAttribute('data-view');
        if (view && typeof globalScope.setConsolePage === 'function') {
          globalScope.setConsolePage(view, { focus: true });
          if (typeof window !== 'undefined' && window.innerWidth <= 1279) {
            setCompanionRailOpen(false);
          }
        }
      });
    }

    if (AYL && AYL.bus && typeof AYL.bus.on === 'function') {
      AYL.bus.on('status:updated', refreshCompanionRail);
      AYL.bus.on('overview:quota', (payload) => {
        if (payload && typeof payload === 'object') {
          __lastQuota = payload;
          renderQuota();
        }
      });
      AYL.bus.on('overview:memory', (memOv) => {
        if (memOv && typeof memOv === 'object') {
          __lastMemOverview = memOv;
          renderAiRecap();
        }
      });
    }

    renderAll();
    void fetchCompanionData();
    startPolling();

    const __pub = {
      setCompanionRailOpen,
      isCompanionRailOpen,
      refreshCompanionRail,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'companion-rail');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('companion-rail', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
