/**
 * 平台接入 · 全局感知、微信 Moect、iPhone 快捷指令、X 与抖音去噪控制器
 * (public/views/features/channels-perception.js)
 *
 * 严格零构建 IIFE + AYL 微内核封装；同时为首页「猫的世界 · 扩展频道在线」提供全通道聚合计算。
 */
(function initChannelsPerception(globalScope) {
  'use strict';

  const __run = function (AYL) {
    let lastPerceptionConfig = null;
    let lastPerceptionSnapshot = null;
    let lastMobileLanStatus = null;
    let lastBoundPort = 3120;
    let lastWebhookPath = '/api/perception/mobile/event';
    let lastExternalSources = [];
    let lastMediaStatuses = { bili: null, douyin: null, ncm: null };
    let mobileTokenRevealed = false;
    let bound = false;

    const CW_WAVE_HEIGHTS = [4,6,10,8,14,18,12,24,28,19,25,30,22,16,26,31,24,18,14,25,29,20,14,22,18,12,16,10,14,8,11,6,8,5,7,4];

    function buildWidgetMicroGraphics() {
      // 1) 270° precision dial ticks for iPhone tall card
      const dialSvg = document.getElementById('cwMobDialSvg');
      if (dialSvg && !dialSvg.dataset.built) {
        dialSvg.dataset.built = '1';
        const cx = 92, cy = 92, rOuter = 74, rInner = 66, total = 27;
        let lines = '';
        for (let i = 0; i < total; i += 1) {
          const deg = -215 + (i * (250 / (total - 1)));
          const rad = (deg * Math.PI) / 180;
          const isMajor = i === 0 || i === 13 || i === 26;
          const r1 = isMajor ? rInner - 3 : rInner;
          const x1 = (cx + Math.cos(rad) * r1).toFixed(1);
          const y1 = (cy + Math.sin(rad) * r1).toFixed(1);
          const x2 = (cx + Math.cos(rad) * rOuter).toFixed(1);
          const y2 = (cy + Math.sin(rad) * rOuter).toFixed(1);
          lines += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="ayl-cw-dial-tick${i <= 18 ? ' is-on' : ''}${isMajor ? ' is-major' : ''}" data-tick-idx="${i}"/>`;
        }
        dialSvg.innerHTML = lines;
      }
      // 2) 36-bar monochrome symmetric waveform for NetEase Music card
      const waveEl = document.getElementById('cwNcmWave');
      if (waveEl && !waveEl.dataset.built) {
        waveEl.dataset.built = '1';
        waveEl.innerHTML = CW_WAVE_HEIGHTS.map((h, i) => (
          `<span class="ayl-cw-wbar${i < 17 ? ' is-on' : ''}" style="height:${h}px;--d:${(i % 7) * 95}ms"></span>`
        )).join('');
      }
    }

    function fmtCompactCount(n) {
      const num = Number(n) || 0;
      if (num >= 10000) return num.toLocaleString('en-US');
      return String(num);
    }

    function fmtShortK(n) {
      const num = Number(n) || 0;
      if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
      return String(num);
    }

    function setCardActive(appKey, active) {
      const card = document.querySelector(`.ayl-cw-card[data-cw-app="${appKey}"]`);
      if (card) card.setAttribute('data-active', active ? '1' : '0');
      const sw = document.querySelector(`.ayl-cw-switch[data-cw-toggle="${appKey}"]`);
      if (sw) sw.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    function renderChannelWidgets() {
      buildWidgetMicroGraphics();
      const cfg = lastPerceptionConfig || {};
      const snap = lastPerceptionSnapshot || {};
      const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

      // 1) WeChat Moect
      const wxList = (lastExternalSources || []).filter((s) => s.provider === 'wechat_moect');
      const totalWx = wxList.reduce((acc, s) => acc + (Number(s.storedEvents) || 0), 0);
      setTxt('cwMoectTotal', fmtCompactCount(totalWx));
      setTxt('cwMoectCountMeta', wxList.length ? `${wxList.length} 份语料源` : '点击挂载语料源');
      for (let i = 0; i < 3; i += 1) {
        const s = wxList[i];
        setTxt(`cwMoectStk${i}Name`, s ? String(s.label || '语料源').replace(/\s*\([^)]*\)\s*$/, '').trim() : (i === 0 ? '未挂载' : '空闲槽'));
        setTxt(`cwMoectStk${i}Val`, s ? (i === 0 ? fmtCompactCount(s.storedEvents) : fmtShortK(s.storedEvents)) : '—');
      }

      // 2) PC Perception
      const pc = cfg.pc || {};
      const ps = snap.pc || {};
      const pcOn = Boolean(pc.enabled);
      setCardActive('pc', pcOn);
      setTxt('cwPcSub', ps.privacyBlocked ? '隐私黑名单遮蔽中' : (pcOn ? 'win-watch v2.0' : '已关闭'));
      setTxt('cwPcApp', !pcOn ? '已关闭' : (ps.privacyBlocked ? '已遮蔽' : (ps.appLabel ? String(ps.appLabel).split('·')[0].trim() : '待机')));
      setTxt('cwPcIdle', !pcOn ? '点击开关启用' : (ps.online ? `${ps.isLocked ? '锁屏' : (ps.category || '前台')} · 空闲 ${ps.idleSec ?? 0}s` : '待机'));
      setTxt('cwPcCategory', !pcOn ? '未启用' : (ps.running ? '实时感知中' : '就绪'));
      setTxt('cwPcRightVal', !pcOn ? 'OFF' : (ps.running ? 'LIVE' : 'STANDBY'));
      const meterFill = document.getElementById('cwPcMeterFill');
      if (meterFill) {
        const pct = !pcOn ? 22 : (ps.isLocked ? 34 : Math.max(46, Math.min(82, 78 - Math.min(30, Number(ps.idleSec) || 0))));
        meterFill.style.setProperty('--meter-pct', `${pct}%`);
      }

      // 3) iPhone Tall Card
      const mob = cfg.mobile || {};
      const ms = snap.mobile || {};
      const mobOn = Boolean(mob.enabled);
      setCardActive('mobile', mobOn);
      setTxt('cwMobLiveTag', !mobOn ? 'OFFLINE' : (ms.online ? 'LIVE · SHORTCUTS' : 'READY · WEBHOOK'));
      setTxt('cwMobApp', !mobOn ? '已关闭' : (ms.activeApp || '待机'));
      setTxt('cwMobAgo', !mobOn ? '点击开关启用' : (ms.lastEventAtMs ? `${fmtAgo(ms.lastEventAtMs)}收包` : '等待收包'));
      setTxt('cwMobPort', mob.lanListenEnabled !== false ? `:${mob.lanListenPort || 3128}` : '仅本机');
      setTxt('cwMobFocus', ms.sleepFocus ? '睡眠中' : '关闭');
      const dialTicks = document.querySelectorAll('#cwMobDialSvg .ayl-cw-dial-tick');
      const litCount = !mobOn ? 0 : (ms.online ? 20 : 9);
      dialTicks.forEach((line, idx) => line.classList.toggle('is-on', idx < litCount));

      // 4) X
      const soc = cfg.socialWatch || {};
      const ss = snap.socialWatch || {};
      const xOn = Boolean(soc.xEnabled);
      setCardActive('x', xOn);
      const recentPosts = Array.isArray(ss.xRecentPosts) ? ss.xRecentPosts : [];
      setTxt('cwXSub', soc.xHandle ? `@${soc.xHandle} · ${snap.xCdp?.hasSavedProfile ? 'Chrome 无头就绪' : '待登录'}` : '待填 Handle');
      setTxt('cwXQuote', recentPosts.length ? `“${String(recentPosts[0].text || '').slice(0, 88)}”` : (xOn ? '等待首次同步近 72h 推文' : '已暂停监控'));
      setTxt('cwXMeta', xOn
        ? `${recentPosts.length ? fmtAgo(recentPosts[0].createdAtMs) : '暂无'} · 缓存 ${recentPosts.length} 条 · 下次 ${fmtCountdown(ss.xNextScheduledPollAtMs)}`
        : '点击右上角开关启用');

      // 5) Douyin
      const dyOn = Boolean(soc.douyinPersonalEnabled);
      setCardActive('douyin', dyOn);
      const fn = snap.douyinFunnel || {};
      setTxt('cwDyPill', dyOn ? `${fn.promotedThemes ?? 0} 主题晋升` : (lastMediaStatuses.douyin?.connected ? '已连 CDP' : '空闲'));

      // 6) Bilibili & NetEase Music
      const biliSt = lastMediaStatuses.bili;
      if (biliSt) {
        const logged = Boolean(biliSt.loggedIn || biliSt.bilibili?.loggedIn);
        const uname = biliSt.uname || biliSt.bilibili?.uname || '';
        setTxt('cwBiliPill', logged ? (uname ? uname.slice(0, 8) : '已登录') : '扫码登录');
      }
      const ncmSt = lastMediaStatuses.ncm;
      if (ncmSt) {
        const logged = Boolean(ncmSt.loggedIn);
        const nick = ncmSt.nickname || '网易云';
        setTxt('cwNcmSub', logged ? `${nick} · 已登录` : '待扫码登录');
        if (ncmSt.currentTrack?.name) {
          setTxt('cwNcmTrack', ncmSt.currentTrack.name);
          setTxt('cwNcmArtist', ncmSt.currentTrack.artist || '一起听进行中');
          setTxt('cwNcmStateLeft', '播放中');
        } else {
          setTxt('cwNcmTrack', logged ? nick : '未登录');
          setTxt('cwNcmArtist', logged ? '空闲 · 牌桌 BGM 就绪' : '点击进入扫码登录');
          setTxt('cwNcmStateLeft', logged ? '已就绪' : '待扫码');
        }
      }
    }

    async function syncChannelWidgetMediaStatus() {
      try {
        const [stRes, dyRes, ncmRes] = await Promise.all([
          globalScope.api('/api/status').catch(() => null),
          globalScope.api('/api/douyin/status').catch(() => null),
          globalScope.api('/api/ncm/status').catch(() => null),
        ]);
        if (stRes?.ok) lastMediaStatuses.bili = stRes.bilibili || stRes;
        if (dyRes?.ok) lastMediaStatuses.douyin = dyRes;
        if (ncmRes?.ok) lastMediaStatuses.ncm = ncmRes;
        renderChannelWidgets();
      } catch {}
    }

    function animateChannelWidgetsEntrance() {
      if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const cards = document.querySelectorAll('#cwWidgetsBento .ayl-cw-card');
      cards.forEach((card, i) => {
        if (typeof card.animate !== 'function') return;
        try {
          card.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.975)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 360,
              delay: i * 32,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            },
          );
        } catch {}
      });
    }

    function bindChannelWidgetInteractions() {
      const bento = document.getElementById('cwWidgetsBento');
      if (bento && !bento.__cwBound) {
        bento.__cwBound = true;
        buildWidgetMicroGraphics();

        // Zero-blur 120fps specular metallic rim + contour parallax + magnetic go-circle pull
        const reduced = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        bento.querySelectorAll('.ayl-cw-card').forEach((card) => {
          let rect = null;
          let rafId = 0;
          let px = 0;
          let py = 0;

          const applyPointerFx = () => {
            rafId = 0;
            if (!rect || rect.width <= 0 || rect.height <= 0) return;
            const nx = Math.max(-1, Math.min(1, ((px - rect.left) / rect.width) * 2 - 1));
            const ny = Math.max(-1, Math.min(1, ((py - rect.top) / rect.height) * 2 - 1));
            card.style.setProperty('--cw-mx', `${Math.round(px - rect.left)}px`);
            card.style.setProperty('--cw-my', `${Math.round(py - rect.top)}px`);
            card.style.setProperty('--cw-px', `${(-nx * 6).toFixed(1)}px`);
            card.style.setProperty('--cw-py', `${(-ny * 5).toFixed(1)}px`);
            card.style.setProperty('--cw-gx', `${(nx * 3.2).toFixed(1)}px`);
            card.style.setProperty('--cw-gy', `${(ny * 2.6).toFixed(1)}px`);
          };

          card.addEventListener('pointerenter', () => {
            if (reduced()) return;
            rect = card.getBoundingClientRect();
          }, { passive: true });

          card.addEventListener('pointermove', (ev) => {
            if (reduced()) return;
            if (!rect) rect = card.getBoundingClientRect();
            px = ev.clientX;
            py = ev.clientY;
            if (!rafId) rafId = requestAnimationFrame(applyPointerFx);
          }, { passive: true });

          card.addEventListener('pointerleave', () => {
            if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
            rect = null;
            card.classList.remove('is-pressing');
            card.style.setProperty('--cw-px', '0px');
            card.style.setProperty('--cw-py', '0px');
            card.style.setProperty('--cw-gx', '0px');
            card.style.setProperty('--cw-gy', '0px');
          }, { passive: true });

          card.addEventListener('pointerdown', (ev) => {
            if (ev.target?.closest?.('.ayl-cw-switch')) return;
            card.classList.add('is-pressing');
          });
          card.addEventListener('pointerup', () => card.classList.remove('is-pressing'));
          card.addEventListener('pointercancel', () => card.classList.remove('is-pressing'));

          const openCard = () => {
            const appKey = card.getAttribute('data-cw-app');
            if (!appKey) return;
            globalScope.setBlueprintHubTab?.('channels', appKey, { animate: true, hydrate: true });
          };

          card.addEventListener('click', (ev) => {
            if (ev.target?.closest?.('.ayl-cw-switch')) return;
            openCard();
          });
          card.addEventListener('keydown', (ev) => {
            if (ev.target?.closest?.('.ayl-cw-switch')) return;
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              openCard();
            }
          });
        });

        // In-place hardware On/Off switches (optimistic instant feel + real persistence)
        bento.addEventListener('click', async (ev) => {
          const sw = ev.target?.closest?.('.ayl-cw-switch[data-cw-toggle]');
          if (!sw) return;
          ev.stopPropagation();
          const key = sw.getAttribute('data-cw-toggle');
          const nextOn = sw.getAttribute('aria-pressed') !== 'true';
          setCardActive(key, nextOn);
          let patch = null;
          if (key === 'pc') patch = { pc: { enabled: nextOn } };
          else if (key === 'mobile') patch = { mobile: { enabled: nextOn } };
          else if (key === 'x') patch = { socialWatch: { xEnabled: nextOn } };
          else if (key === 'douyin') patch = { socialWatch: { douyinPersonalEnabled: nextOn } };
          if (!patch) return;
          const res = await savePerceptionPatch(patch);
          if (!res) {
            setCardActive(key, !nextOn);
          } else {
            renderChannelWidgets();
          }
        });
      }

      // Drill-down back button & quick switch bar
      const backBtn = document.getElementById('cwBackToHomeBtn');
      if (backBtn && !backBtn.__cwBound) {
        backBtn.__cwBound = true;
        backBtn.addEventListener('click', () => {
          globalScope.setBlueprintHubTab?.('channels', 'home', { animate: true, hydrate: true });
        });
      }
      const quickBar = document.getElementById('cwQuickSwitchBar');
      if (quickBar && !quickBar.__cwBound) {
        quickBar.__cwBound = true;
        quickBar.addEventListener('click', (ev) => {
          const pill = ev.target?.closest?.('[data-cw-jump]');
          if (!pill) return;
          const target = pill.getAttribute('data-cw-jump');
          if (target) globalScope.setBlueprintHubTab?.('channels', target, { animate: true, hydrate: true });
        });
      }

      // Escape returns smoothly from detail view back to Apple Widget home wall
      if (!globalScope.__cwEscBound) {
        globalScope.__cwEscBound = true;
        document.addEventListener('keydown', (ev) => {
          if (ev.key !== 'Escape') return;
          const tag = document.activeElement?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
          if (globalScope.currentConsolePage === 'channels' && globalScope.getBlueprintHubTab?.('channels') !== 'home') {
            ev.preventDefault();
            globalScope.setBlueprintHubTab?.('channels', 'home', { animate: true, hydrate: true });
          }
        });
      }
    }

    async function copyPlainText(text) {
      const s = String(text ?? '');
      if (!s) return false;
      if (typeof globalScope.copyTextWithFallback === 'function') {
        try {
          if (await globalScope.copyTextWithFallback(s)) return true;
        } catch {}
      }
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(s);
          return true;
        }
      } catch {}
      try {
        const ta = document.createElement('textarea');
        ta.value = s;
        ta.setAttribute('readonly', 'readonly');
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = Boolean(document.execCommand && document.execCommand('copy'));
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }

    function renderMobileTokenDisplay(tokEl, rawTok) {
      if (!tokEl) return;
      tokEl.dataset.fullToken = rawTok;
      if (!rawTok) {
        tokEl.textContent = '（开启并保存后自动生成 32B 密钥）';
      } else {
        tokEl.textContent = mobileTokenRevealed
          ? rawTok
          : `${rawTok.slice(0, 10)}••••••••••${rawTok.slice(-6)}`;
      }
      const revealBtn = document.getElementById('mobRevealTokenBtn');
      if (revealBtn) revealBtn.textContent = mobileTokenRevealed ? '隐藏明文' : '显示明文';
    }

    function safeEsc(s) {
      if (typeof globalScope.esc === 'function') return globalScope.esc(s);
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function setMsg(id, text, isErr) {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text || '';
      el.style.color = isErr ? '#f87171' : '';
    }

    function toast(msg) {
      if (typeof globalScope.showConsoleToast === 'function') globalScope.showConsoleToast(msg);
    }

    function fmtAgo(tsMs) {
      const t = Number(tsMs) || 0;
      if (!t) return '暂无';
      const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
      if (sec < 60) return `${sec}s 前`;
      if (sec < 3600) return `${Math.floor(sec / 60)}m 前`;
      return `${Math.floor(sec / 3600)}h 前`;
    }

    /**
     * 为「猫的世界」首页 `扩展频道在线` 聚合全部 8 通道（QQ / 微信 / B站 / 抖音 / 网易云 / 本机电脑 / 苹果手机 / X），
     * 同时同步刷新「平台接入」各频道 Tab 徽章。
     */
    function computeOverviewChannelsSummary({ qqOnline, biliActive, dyActive, wcActive, ncmActive, perceptionSnap }) {
      const perc = perceptionSnap || lastPerceptionSnapshot || null;
      const pcSnap = perc?.pc || {};
      const mobSnap = perc?.mobile || {};
      const socSnap = perc?.socialWatch || {};

      const pcOnline = Boolean(pcSnap.enabled && (pcSnap.running || pcSnap.online));
      const mobileOnline = Boolean(mobSnap.enabled && (mobSnap.online || mobSnap.lastEventAtMs > 0));
      const mobileEnabled = Boolean(mobSnap.enabled);
      const xOnline = Boolean(socSnap.xEnabled && socSnap.xHandle);

      // 同步「平台接入」新增 3 个标签徽章
      const navPc = document.getElementById('navPcBadge');
      if (navPc) {
        navPc.textContent = !pcSnap.enabled ? '关闭' : (pcSnap.privacyBlocked ? '已遮蔽' : (pcSnap.running ? '感知中' : '待机'));
      }
      const navMob = document.getElementById('navMobileBadge');
      if (navMob) {
        navMob.textContent = !mobSnap.enabled ? '未启' : (mobSnap.online ? '在线' : '待机');
      }
      const navX = document.getElementById('navXBadge');
      if (navX) {
        navX.textContent = !socSnap.xEnabled ? '未启' : (socSnap.xHandle ? '监控中' : '待配');
      }

      const items = [
        { key: 'qq', name: 'QQ', active: Boolean(qqOnline) },
        { key: 'wechat', name: '微信', active: Boolean(wcActive) },
        { key: 'bilibili', name: 'B站', active: Boolean(biliActive) },
        { key: 'douyin', name: '抖音', active: Boolean(dyActive || socSnap.douyinPersonalEnabled) },
        { key: 'ncm', name: '网易云', active: Boolean(ncmActive) },
        { key: 'pc', name: '本机电脑', active: pcOnline },
        { key: 'mobile', name: '苹果手机', active: mobileOnline || mobileEnabled },
        { key: 'x', name: 'X', active: xOnline },
      ];
      const activeNames = items.filter((i) => i.active).map((i) => i.name);
      const totalChannels = items.length;
      const onlineCount = activeNames.length;
      return {
        onlineCount,
        totalChannels,
        ratioText: `${onlineCount}/${totalChannels}`,
        percent: Math.round((onlineCount / totalChannels) * 100),
        subtitle: activeNames.length ? activeNames.join(' · ') : 'QQ · 网易云 · 电脑 · 苹果手机 · X',
        badgeText: onlineCount > 0 ? `${onlineCount}/${totalChannels}` : '向导',
      };
    }

    function renderPcPanel(cfg, snap) {
      const pc = cfg?.pc || {};
      const bl = pc.privacyBlacklist || {};
      const ps = snap?.pc || {};

      const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v ?? ''); };

      setChk('pcPercEnabled', pc.enabled);
      setChk('pcPercNativeCapture', pc.allowNativeCapture);
      setChk('pcPercTrackUsage', pc.trackAppUsage !== false);
      setChk('pcPercFeedCircadian', pc.feedCircadian !== false);
      setChk('pcBlEnabled', bl.enabled);
      setChk('pcBlPassword', bl.blockPasswordManagers);
      setChk('pcBlBanking', bl.blockBankingAndPayment);
      setChk('pcBlIncognito', bl.blockIncognitoBrowser);
      setVal('pcBlCustomKeywords', Array.isArray(bl.customKeywords) ? bl.customKeywords.join(', ') : '');

      const stPill = document.getElementById('pcPercStatusPill');
      if (stPill) {
        stPill.textContent = !pc.enabled ? '未开启' : (ps.running ? '独立感知中 (无桌宠依赖)' : '已开启待机');
        stPill.className = `pill ${ps.running ? 'g' : (pc.enabled ? 'b' : '')}`;
      }
      const gdPill = document.getElementById('pcPercGuardPill');
      if (gdPill) {
        const hasRules = Boolean(bl.enabled && (bl.blockPasswordManagers || bl.blockBankingAndPayment || bl.blockIncognitoBrowser))
          || (Array.isArray(bl.customKeywords) && bl.customKeywords.length > 0);
        gdPill.textContent = ps.privacyBlocked ? `命中遮蔽 (${ps.matchedRule})` : (hasRules ? '隐私黑名单：已武装' : '隐私黑名单：关闭');
        gdPill.className = `pill ${ps.privacyBlocked ? 'y' : (hasRules ? 'b' : '')}`;
      }

      const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
      setTxt('pcLiveEngine', ps.running ? 'win-watch v2.0 运行中' : (ps.exeExists === false ? '缺少 win-watch.exe' : '未启动'));
      setTxt('pcLiveFg', ps.privacyBlocked ? '已按黑名单闭眼遮蔽' : (ps.appLabel ? `[${ps.category}] ${ps.appLabel}` : '—'));
      setTxt('pcLiveIdle', ps.online ? `${ps.isLocked ? '已锁屏' : '未锁屏'} · 空闲 ${ps.idleSec ?? 0}s` : '—');
      const sigs = Array.isArray(ps.behaviorSignals) ? ps.behaviorSignals : [];
      setTxt('pcLiveSignals', sigs.length ? sigs.map((s) => s.kind).join(' / ') : '平稳');

      // 同步自驱中心顶部全局感知胶囊（脱离 Live2D 提示）
      const acDesk = document.getElementById('acDesktopWatchPill');
      if (acDesk && ps.running) {
        const guardSec = Number(snap?.arbitration?.emotionalGuardRemainingSec) || 0;
        acDesk.textContent = guardSec > 0 ? `全局感知在线 · 情绪锁 ${guardSec}s` : '全局感知中枢在线 (免桌宠)';
        acDesk.className = 'pill g';
      }
    }

    function renderMobilePanel(cfg, snap) {
      const mob = cfg?.mobile || {};
      const ms = snap?.mobile || {};
      const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v ?? ''); };
      const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

      setChk('mobPercEnabled', mob.enabled);
      setChk('mobLanEnabled', mob.lanListenEnabled !== false);
      setVal('mobLanPort', mob.lanListenPort ?? 3128);
      setChk('mobPercSleepBust', mob.crossChannelSleepBust !== false);
      setChk('mobPercFeedCirc', mob.feedCircadian !== false);

      const stPill = document.getElementById('mobPercStatusPill');
      if (stPill) {
        stPill.textContent = !mob.enabled ? '未开启' : (ms.online ? '在线接收中' : '已就绪待收包');
        stPill.className = `pill ${ms.online ? 'g' : (mob.enabled ? 'b' : '')}`;
      }
      const lanPill = document.getElementById('mobLanStatusPill');
      if (lanPill) {
        const ls = lastMobileLanStatus;
        if (!mob.enabled || mob.lanListenEnabled === false) {
          lanPill.textContent = '局域网监听：未启（仅 127.0.0.1）';
          lanPill.className = 'pill';
        } else if (ls?.lastError) {
          lanPill.textContent = `局域网监听异常：${ls.lastError}`;
          lanPill.className = 'pill y';
        } else if (ls?.listening) {
          lanPill.textContent = `局域网独立监听 :${ls.port}`;
          lanPill.className = 'pill g';
        } else {
          lanPill.textContent = '局域网监听：待启动';
          lanPill.className = 'pill b';
        }
      }
      const focusPill = document.getElementById('mobPercFocusPill');
      if (focusPill) {
        focusPill.textContent = ms.sleepFocus ? '睡眠专注：开启' : '睡眠专注：关闭';
        focusPill.className = `pill ${ms.sleepFocus ? 'b' : ''}`;
      }

      setTxt('mobLiveApp', ms.activeApp ? `${ms.activeApp} (${ms.category || 'other'})` : '—');
      setTxt('mobLiveEvent', ms.lastEventType || '暂无收包');
      setTxt('mobLiveFlags', `${ms.charging ? '充电中' : '未充电'} · ${ms.sleepFocus ? '睡眠专注' : '常规'}`);
      setTxt('mobLiveTime', fmtAgo(ms.lastEventAtMs));

      const fallbackHost = (typeof location !== 'undefined' && location.hostname && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost')
        ? location.hostname
        : '<电脑局域网IP>';
      const webhookUrlText = lastMobileLanStatus?.recommendedUrl
        || `http://${fallbackHost}:${mob.lanListenEnabled !== false ? (mob.lanListenPort || 3128) : lastBoundPort}${lastWebhookPath}`;
      setTxt('mobWebhookUrl', webhookUrlText);
      const tokEl = document.getElementById('mobWebhookToken');
      if (tokEl) {
        const rawTok = String(mob.token || '');
        renderMobileTokenDisplay(tokEl, rawTok);
      }
    }

    function fmtCountdown(targetMs) {
      const t = Number(targetMs) || 0;
      if (!t) return '—';
      const sec = Math.max(0, Math.ceil((t - Date.now()) / 1000));
      if (sec <= 0) return '即将执行';
      if (sec < 60) return `${sec}s 后`;
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return s > 0 ? `${m}m ${s}s 后` : `${m}m 后`;
    }

    function renderXAndDouyinPanel(cfg, snap) {
      const soc = cfg?.socialWatch || {};
      const ss = snap?.socialWatch || {};
      const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v ?? ''); };
      const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

      setChk('xPercEnabled', soc.xEnabled);
      setVal('xPercHandle', soc.xHandle || '');
      setVal('xPercFeedUrl', soc.xFeedUrl || '');
      setVal('xPercProxyUrl', soc.xProxyUrl || '');
      setVal('xPercPollMin', soc.xPollIntervalMin ?? 60);
      setVal('xPercOnDemandMin', soc.xOnDemandCooldownMin ?? 20);
      setVal('xPercThreshold', soc.xMoodThreshold ?? 0.65);
      setVal('xPercDailyCap', soc.xDailyCap ?? 3);
      setChk('xPercCardAttach', soc.xCardAttach !== false);
      setChk('xPercBrowseHome', soc.xBrowseHome !== false);

      const watchBox = document.getElementById('xWatchlistItems');
      if (watchBox) {
        const wList = Array.isArray(snap?.xWatchlist)
          ? snap.xWatchlist
          : (Array.isArray(soc.xWatchlist) ? soc.xWatchlist : []);
        if (!wList.length) {
          watchBox.innerHTML = '<div class="meta">暂无关注对象；在私聊让猫猫每天帮看某博主/话题，或在此直接添加。</div>';
        } else {
          watchBox.innerHTML = wList.map((item) => {
            const prefix = item.kind === 'topic' ? '#' : '@';
            const isFocus = item.priority === 'focus';
            const badge = isFocus ? '<span class="pill y">重点盯梢</span>' : '<span class="pill">普通</span>';
            const nextPri = isFocus ? 'normal' : 'focus';
            return `<div class="pc-source-item" data-xw-target="${safeEsc(item.target)}" data-xw-kind="${safeEsc(item.kind || 'user')}">`
              + `<div class="pc-source-meta"><div class="pc-source-title"><span>${safeEsc(prefix + item.target)}</span>${badge}</div>`
              + `${item.note ? `<div class="pc-source-sub">${safeEsc(item.note)}</div>` : ''}</div>`
              + `<div class="row u-gap-6">`
              + `<button type="button" class="small" data-xw-act="priority" data-xw-next="${nextPri}">${isFocus ? '降为普通' : '标为重点'}</button>`
              + `<button type="button" class="small is-subtle-danger" data-xw-act="remove">移除</button>`
              + `</div></div>`;
          }).join('');
        }
      }

      const recentPosts = Array.isArray(ss.xRecentPosts) ? ss.xRecentPosts : [];
      setTxt('xLiveLastPoll', ss.xLastPollAtMs ? fmtAgo(ss.xLastPollAtMs) : '暂无');
      setTxt('xLiveNextPoll', soc.xEnabled ? fmtCountdown(ss.xNextScheduledPollAtMs) : '未启用');
      const cdSec = Number(ss.xOnDemandCooldownRemainingSec) || 0;
      setTxt('xLiveCooldown', cdSec > 0 ? `冷却剩 ${Math.ceil(cdSec / 60)}m（复用缓存）` : '已就绪（按需可拉）');
      setTxt('xLiveCacheCount', `${recentPosts.length} 条`);

      const previewBox = document.getElementById('xRecentTweetsPreview');
      if (previewBox) {
        if (!recentPosts.length) {
          previewBox.innerHTML = '<div class="meta">暂无近 72h 已入库推文，点下方「立即拉取一次」同步最新动态。</div>';
        } else {
          previewBox.innerHTML = recentPosts.slice(0, 5).map((tw) => {
            const when = fmtAgo(tw.createdAtMs);
            const tag = tw.snrCluster === 'vulnerable' ? '<span class="pill y">情绪敏感</span>' : '';
            return `<div class="pc-source-item"><div class="pc-source-meta">`
              + `<div class="pc-source-title"><span>${safeEsc(String(tw.text || '').slice(0, 120))}</span>${tag}</div>`
              + `<div class="pc-source-sub">发布于 ${safeEsc(when)} · 已进入猫猫私聊常驻视野</div>`
              + `</div></div>`;
          }).join('');
        }
      }

      const xPill = document.getElementById('xPercStatusPill');
      if (xPill) {
        const srcTag = ss.xLastSource && ss.xLastSource !== 'failed' ? ` (${ss.xLastSource})` : '';
        xPill.textContent = !soc.xEnabled ? '未开启' : (ss.xLastError ? `异常: ${ss.xLastError}` : (soc.xHandle ? `监控 @${soc.xHandle}${srcTag}` : '待填 Handle'));
        xPill.className = `pill ${soc.xEnabled && soc.xHandle && !ss.xLastError ? 'g' : (soc.xEnabled ? 'y' : '')}`;
      }
      const xCdpPill = document.getElementById('xCdpStatusPill');
      if (xCdpPill) {
        const xc = snap?.xCdp || null;
        if (!xc) {
          xCdpPill.textContent = 'Chrome CDP：待检';
          xCdpPill.className = 'pill';
        } else if (!xc.browserAvailable) {
          xCdpPill.textContent = 'Chrome CDP：未检测到 Chrome';
          xCdpPill.className = 'pill y';
        } else if (xc.running) {
          xCdpPill.textContent = `Chrome CDP：窗口运行中 (:${xc.port})`;
          xCdpPill.className = 'pill g';
        } else if (xc.hasSavedProfile) {
          xCdpPill.textContent = 'Chrome CDP：已登录（自动无头就绪）';
          xCdpPill.className = 'pill g';
        } else {
          xCdpPill.textContent = 'Chrome CDP：未登录';
          xCdpPill.className = 'pill';
        }
      }

      // 抖音个人动态去噪面板（嵌入抖音 Tab）
      setChk('dyPersonalEnabled', soc.douyinPersonalEnabled);
      setVal('dyPersonalIntervalH', soc.douyinPollIntervalHours ?? 8);
      const dyFunnelEl = document.getElementById('dyPersonalFunnelMeta');
      if (dyFunnelEl) {
        const fn = snap?.douyinFunnel || {};
        dyFunnelEl.textContent = `7天去噪漏斗：追踪 ${fn.trackedThemes ?? 0} 个主题 · 跨天晋升 ${fn.promotedThemes ?? 0} 个 · 最近拉取 ${fmtAgo(ss.douyinLastPollAtMs)}`;
      }

      // 自驱中心族 4（钩子 11-13）联控开关
      setChk('acHook11Enabled', soc.xEnabled);
      setChk('acHook12Enabled', soc.crossSignalEnabled !== false);
      setChk('acHook13Enabled', soc.driftHookEnabled !== false);
      const guardBanner = document.getElementById('acEmotionalGuardMeta');
      if (guardBanner) {
        const rem = Number(snap?.arbitration?.emotionalGuardRemainingSec) || 0;
        const stats = snap?.hookStats || {};
        guardBanner.textContent = rem > 0
          ? `情绪保护锁生效中（剩余 ${rem}s，桌宠 auto 吐槽已静默） · 今日触达：动态 ${stats.socialPostToday ?? 0} / 交叉 ${stats.crossSignalToday ?? 0} / 漂移 ${stats.driftTodoToday ?? 0}`
          : `8m 情绪氛围保护锁待命 · 今日触达：动态 ${stats.socialPostToday ?? 0} / 交叉 ${stats.crossSignalToday ?? 0} / 漂移 ${stats.driftTodoToday ?? 0}`;
      }
    }

    function renderSourceCards(containerId, list, emptyHint) {
      const box = document.getElementById(containerId);
      if (!box) return;
      if (!Array.isArray(list) || !list.length) {
        box.innerHTML = `<div class="meta">${safeEsc(emptyHint)}</div>`;
        return;
      }
      box.innerHTML = list.map((s) => {
        const roleTxt = s.distillRole === 'anchor' ? '一次性底色' : (s.distillRole === 'rolling' ? '长期增量' : '底色+增量');
        const pathTxt = s.config?.filePath || s.config?.dirPath || (s.config?.handle ? `@${s.config.handle}` : '内置');
        const p50 = s.baselineStats?.p50 ? ` · 中位 ${s.baselineStats.p50} 字` : '';
        return `<div class="pc-source-item" data-src-id="${safeEsc(s.sourceId)}">`
          + `<div class="pc-source-meta">`
          + `<div class="pc-source-title"><span>${safeEsc(s.label)}</span>`
          + `<span class="pill b">${safeEsc(roleTxt)}</span>`
          + `<span class="pill">${safeEsc(s.relationLabel || s.relationContext)}</span>`
          + `<span class="pill ${s.attributionTier === 'C' ? 'y' : 'g'}">${safeEsc(s.attributionTier)}级</span></div>`
          + `<div class="pc-source-sub">${safeEsc(pathTxt)} · 已入库 <b>${safeEsc(s.storedEvents ?? 0)}</b> 条${safeEsc(p50)}</div>`
          + `</div>`
          + `<div class="row u-gap-6">`
          + `<button type="button" class="small" data-src-act="sync">立即同步</button>`
          + `<button type="button" class="small is-subtle-danger" data-src-act="delete">移除</button>`
          + `</div></div>`;
      }).join('');
    }

    async function refreshExternalSourcesLists() {
      try {
        const res = await globalScope.api('/api/world-end/sources');
        if (!res?.ok) return;
        const all = Array.isArray(res.sources) ? res.sources : [];
        lastExternalSources = all;
        const wx = all.filter((s) => s.provider === 'wechat_moect');
        const xs = all.filter((s) => s.provider === 'x_archive' || s.provider === 'x_live');
        const wxPill = document.getElementById('wxMoectCountPill');
        if (wxPill) wxPill.textContent = `${wx.length} 份源`;
        const navWxMoect = document.getElementById('navWxMoectBadge');
        if (navWxMoect) navWxMoect.textContent = wx.length > 0 ? `${wx.length} 源` : '未挂';
        renderSourceCards('wxMoectList', wx, '暂未挂载微信 Moect 导出目录；添加后点击「立即同步」即可在「世界的尽头」启动一次性底色深潜。');
        renderSourceCards('xSourcesList', xs, '暂无已挂载的 X Archive 或实时源。');
        renderChannelWidgets();
      } catch {}
    }

    async function refreshPerceptionPanels() {
      try {
        const [cfgRes, snapRes, srcRes] = await Promise.all([
          globalScope.api('/api/perception/config').catch(() => null),
          globalScope.api('/api/perception/snapshot').catch(() => null),
          globalScope.api('/api/world-end/sources').catch(() => null),
        ]);
        if (cfgRes?.ok) {
          lastPerceptionConfig = cfgRes.config;
          if (cfgRes.boundPort) lastBoundPort = cfgRes.boundPort;
          if (cfgRes.webhookPath) lastWebhookPath = cfgRes.webhookPath;
          if (cfgRes.lanStatus) lastMobileLanStatus = cfgRes.lanStatus;
        }
        if (snapRes?.ok) {
          lastPerceptionSnapshot = snapRes;
        }
        if (srcRes?.ok && Array.isArray(srcRes.sources)) {
          lastExternalSources = srcRes.sources;
          const wx = srcRes.sources.filter((s) => s.provider === 'wechat_moect');
          const xs = srcRes.sources.filter((s) => s.provider === 'x_archive' || s.provider === 'x_live');
          const wxPill = document.getElementById('wxMoectCountPill');
          if (wxPill) wxPill.textContent = `${wx.length} 份源`;
          const navWxMoect = document.getElementById('navWxMoectBadge');
          if (navWxMoect) navWxMoect.textContent = wx.length > 0 ? `${wx.length} 源` : '未挂';
          renderSourceCards('wxMoectList', wx, '暂未挂载微信 Moect 导出目录；添加后点击「立即同步」即可在「世界的尽头」启动一次性底色深潜。');
          renderSourceCards('xSourcesList', xs, '暂无已挂载的 X Archive 或实时源。');
        }
        renderPcPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderMobilePanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderXAndDouyinPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderChannelWidgets();
      } catch {}
    }

    async function savePerceptionPatch(patch, { rotateMobileToken = false, msgId = '' } = {}) {
      try {
        const res = await globalScope.api('/api/perception/config', {
          method: 'POST',
          body: JSON.stringify({ config: patch, rotateMobileToken }),
        });
        if (!res?.ok) {
          setMsg(msgId, res?.error || '保存失败', true);
          return null;
        }
        lastPerceptionConfig = res.config;
        if (res.snapshot) lastPerceptionSnapshot = res.snapshot;
        if (res.lanStatus) lastMobileLanStatus = res.lanStatus;
        renderPcPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderMobilePanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderXAndDouyinPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderChannelWidgets();
        setMsg(msgId, '已保存并即时生效', false);
        toast('全局感知配置已生效');
        return res;
      } catch (e) {
        setMsg(msgId, e?.message || '网络异常', true);
        return null;
      }
    }

    function bindEvents() {
      if (bound) return;
      bound = true;
      bindChannelWidgetInteractions();
      if (globalScope.currentConsolePage === 'channels' || String(globalScope.location?.hash || '').replace(/^#/, '') === 'channels') {
        void refreshPerceptionPanels();
        void syncChannelWidgetMediaStatus();
      }

      // PC 保存与测试截屏
      document.getElementById('pcPercSaveBtn')?.addEventListener('click', () => {
        const rawCustom = String(document.getElementById('pcBlCustomKeywords')?.value || '')
          .split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
        void savePerceptionPatch({
          pc: {
            enabled: Boolean(document.getElementById('pcPercEnabled')?.checked),
            allowNativeCapture: Boolean(document.getElementById('pcPercNativeCapture')?.checked),
            trackAppUsage: Boolean(document.getElementById('pcPercTrackUsage')?.checked),
            feedCircadian: Boolean(document.getElementById('pcPercFeedCircadian')?.checked),
            privacyBlacklist: {
              enabled: Boolean(document.getElementById('pcBlEnabled')?.checked),
              blockPasswordManagers: Boolean(document.getElementById('pcBlPassword')?.checked),
              blockBankingAndPayment: Boolean(document.getElementById('pcBlBanking')?.checked),
              blockIncognitoBrowser: Boolean(document.getElementById('pcBlIncognito')?.checked),
              customKeywords: rawCustom,
            },
          },
        }, { msgId: 'pcPercMsg' });
      });

      document.getElementById('pcPercTestCapBtn')?.addEventListener('click', async () => {
        setMsg('pcPercMsg', '正在请求原生单帧截屏…');
        const r = await globalScope.api('/api/perception/pc/test-capture', { method: 'POST', body: '{}' }).catch((e) => ({ ok: false, error: e?.message }));
        setMsg('pcPercMsg', r?.ok ? `截屏成功 (${r.width}×${r.height}${r.blackFrame ? ' · 黑屏' : ''})` : `截屏未执行：${r?.error || '失败'}`, !r?.ok);
      });

      document.getElementById('pcPercRefreshBtn')?.addEventListener('click', () => void refreshPerceptionPanels());

      // iPhone 保存与复制/重置密钥
      document.getElementById('mobPercSaveBtn')?.addEventListener('click', () => {
        void savePerceptionPatch({
          mobile: {
            enabled: Boolean(document.getElementById('mobPercEnabled')?.checked),
            lanListenEnabled: Boolean(document.getElementById('mobLanEnabled')?.checked),
            lanListenPort: Number(document.getElementById('mobLanPort')?.value) || 3128,
            crossChannelSleepBust: Boolean(document.getElementById('mobPercSleepBust')?.checked),
            feedCircadian: Boolean(document.getElementById('mobPercFeedCirc')?.checked),
          },
        }, { msgId: 'mobPercMsg' });
      });
      document.getElementById('mobPercRefreshBtn')?.addEventListener('click', () => void refreshPerceptionPanels());
      document.getElementById('mobRotateTokenBtn')?.addEventListener('click', () => {
        void savePerceptionPatch({ mobile: { enabled: true } }, { rotateMobileToken: true, msgId: 'mobPercMsg' });
      });
      document.getElementById('mobCopyUrlBtn')?.addEventListener('click', async () => {
        const txt = document.getElementById('mobWebhookUrl')?.textContent || '';
        const ok = await copyPlainText(txt);
        toast(ok ? '已复制 Webhook 地址' : '复制受限，请直接手动选中地址复制');
        setMsg('mobPercMsg', ok ? '已复制 Webhook 地址' : '当前窗口剪贴板受限，请手动选中复制', !ok);
      });
      document.getElementById('mobRevealTokenBtn')?.addEventListener('click', () => {
        const tokEl = document.getElementById('mobWebhookToken');
        const rawTok = tokEl?.dataset?.fullToken || '';
        if (!rawTok) { toast('请先开启并保存以生成密钥'); return; }
        mobileTokenRevealed = !mobileTokenRevealed;
        renderMobileTokenDisplay(tokEl, rawTok);
      });
      document.getElementById('mobCopyTokenBtn')?.addEventListener('click', async () => {
        const tokEl = document.getElementById('mobWebhookToken');
        const txt = tokEl?.dataset?.fullToken || '';
        if (!txt) { toast('请先开启并保存以生成密钥'); return; }
        const ok = await copyPlainText(txt);
        if (ok) {
          toast(`已复制完整密钥（${txt.length} 位）`);
          setMsg('mobPercMsg', `已复制完整密钥（${txt.length} 位，尾号 ${txt.slice(-6)}）`, false);
        } else {
          mobileTokenRevealed = true;
          renderMobileTokenDisplay(tokEl, txt);
          toast('剪贴板受限，已展开明文密钥请手动选中复制');
          setMsg('mobPercMsg', '当前窗口禁止自动写剪贴板，已自动展开完整密钥，可直接双击选中 Ctrl+C 复制', true);
        }
      });

      // X 配置与立即拉取
      document.getElementById('xPercSaveBtn')?.addEventListener('click', () => {
        void savePerceptionPatch({
          socialWatch: {
            xEnabled: Boolean(document.getElementById('xPercEnabled')?.checked),
            xHandle: String(document.getElementById('xPercHandle')?.value || '').trim().replace(/^@+/, ''),
            xFeedUrl: String(document.getElementById('xPercFeedUrl')?.value || '').trim(),
            xProxyUrl: String(document.getElementById('xPercProxyUrl')?.value || '').trim(),
            xPollIntervalMin: Number(document.getElementById('xPercPollMin')?.value) || 60,
            xOnDemandCooldownMin: Number(document.getElementById('xPercOnDemandMin')?.value) || 20,
            xMoodThreshold: Number(document.getElementById('xPercThreshold')?.value) || 0.65,
            xDailyCap: Number(document.getElementById('xPercDailyCap')?.value ?? 3),
            xCardAttach: Boolean(document.getElementById('xPercCardAttach')?.checked),
            xBrowseHome: Boolean(document.getElementById('xPercBrowseHome')?.checked),
          },
        }, { msgId: 'xPercMsg' });
      });
      document.getElementById('xWatchAddBtn')?.addEventListener('click', async () => {
        const kind = String(document.getElementById('xWatchKind')?.value || 'user');
        const target = String(document.getElementById('xWatchTarget')?.value || '').trim();
        const priority = String(document.getElementById('xWatchPriority')?.value || 'normal');
        if (!target) { setMsg('xPercMsg', '请输入 X 用户名或话题关键词', true); return; }
        const r = await globalScope.api('/api/perception/x/watchlist', {
          method: 'POST',
          body: JSON.stringify({ action: 'add', kind, target, priority }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        if (r?.ok) {
          const inp = document.getElementById('xWatchTarget');
          if (inp) inp.value = '';
          setMsg('xPercMsg', `已加入关注清单：${kind === 'topic' ? '#' : '@'}${r.target}`, false);
          void refreshPerceptionPanels();
        } else {
          setMsg('xPercMsg', r?.error || '添加失败', true);
        }
      });
      document.getElementById('xWatchlistItems')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-xw-act]');
        if (!btn) return;
        const row = btn.closest('[data-xw-target]');
        const target = row?.getAttribute('data-xw-target') || '';
        const kind = row?.getAttribute('data-xw-kind') || 'user';
        const act = btn.getAttribute('data-xw-act');
        if (!target) return;
        const payload = act === 'priority'
          ? { action: 'set_priority', kind, target, priority: btn.getAttribute('data-xw-next') || 'normal' }
          : { action: 'remove', kind, target };
        const r = await globalScope.api('/api/perception/x/watchlist', {
          method: 'POST',
          body: JSON.stringify(payload),
        }).catch((e) => ({ ok: false, error: e?.message }));
        if (r?.ok) {
          setMsg('xPercMsg', act === 'priority' ? '已更新关注等级' : '已从关注清单移除', false);
          void refreshPerceptionPanels();
        } else {
          setMsg('xPercMsg', r?.error || '操作失败', true);
        }
      });
      document.getElementById('xSurfNowBtn')?.addEventListener('click', async () => {
        setMsg('xPercMsg', '正在后台只读刷一轮 X…');
        const r = await globalScope.api('/api/perception/x/surf-now', { method: 'POST', body: '{}' }).catch((e) => ({ ok: false, error: e?.message }));
        const actLabel = r?.action === 'excited_share' ? '心境点燃·带图分享' : (r?.action === 'casual_outbox' ? '轻放思绪信箱' : (r?.action === 'silent_digest' ? '静默留痕' : '无新动态'));
        setMsg('xPercMsg', r?.ok ? `刷 X 完成：扫描 ${r.scanned ?? 0} 条（${actLabel}）` : `未执行：${r?.error || r?.reason || '异常'}`, !r?.ok);
        void refreshPerceptionPanels();
      });
      document.getElementById('xPercOpenLoginBtn')?.addEventListener('click', async () => {
        const handle = String(document.getElementById('xPercHandle')?.value || '').trim().replace(/^@+/, '');
        setMsg('xPercMsg', '正在拉起专属 Chrome 登录窗口…');
        const r = await globalScope.api('/api/perception/x/open-login', {
          method: 'POST',
          body: JSON.stringify({ handle }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        setMsg('xPercMsg', r?.ok ? (r.message || '已打开专属 Chrome 登录窗口') : `打开失败：${r?.error || '未检测到 Chrome'}`, !r?.ok);
        void refreshPerceptionPanels();
      });
      document.getElementById('xPercPollNowBtn')?.addEventListener('click', async () => {
        setMsg('xPercMsg', '正在拉取本人公开动态…');
        const r = await globalScope.api('/api/perception/social/poll', { method: 'POST', body: JSON.stringify({ target: 'x' }) }).catch((e) => ({ ok: false, error: e?.message }));
        const xr = r?.x || r;
        setMsg('xPercMsg', xr?.ok ? `拉取完成：扫描 ${xr.processed ?? 0} 条，触发共鸣 ${xr.hooked ?? 0} 次` : `拉取失败：${xr?.error || xr?.reason || '异常'}`, !xr?.ok);
        void refreshPerceptionPanels();
      });

      // 抖音个人动态去噪保存与立即采集
      document.getElementById('dyPersonalSaveBtn')?.addEventListener('click', () => {
        void savePerceptionPatch({
          socialWatch: {
            douyinPersonalEnabled: Boolean(document.getElementById('dyPersonalEnabled')?.checked),
            douyinPollIntervalHours: Number(document.getElementById('dyPersonalIntervalH')?.value) || 8,
          },
        }, { msgId: 'dyPersonalMsg' });
      });
      document.getElementById('dyPersonalPollBtn')?.addEventListener('click', async () => {
        setMsg('dyPersonalMsg', '正在复用 CDP 采集个人动态…');
        const r = await globalScope.api('/api/perception/social/poll', { method: 'POST', body: JSON.stringify({ target: 'douyin' }) }).catch((e) => ({ ok: false, error: e?.message }));
        const dr = r?.douyin || r;
        setMsg('dyPersonalMsg', dr?.ok ? `采集完成：跨天晋升 ${dr.promotedThemes ?? 0} 个主题，滤除噪声 ${dr.filteredNoise ?? 0} 条` : `未执行：${dr?.error || dr?.reason || 'CDP 未连接'}`, !dr?.ok);
        void refreshPerceptionPanels();
      });

      // 本机原生文件夹 / 文件选择器绑定（微信 Moect & X Archive 共用）
      async function triggerNativePathPick(btn, { mode, filter, title, pathInputId, labelInputId, msgId }) {
        if (!btn) return;
        const origTxt = btn.textContent;
        const pathEl = document.getElementById(pathInputId);
        const labelEl = document.getElementById(labelInputId);
        btn.disabled = true;
        btn.textContent = '选择中…';
        setMsg(msgId, '已呼出系统选择窗口，请在弹窗中选中目标路径…', false);
        try {
          const r = await globalScope.api('/api/world-end/pick-local-path', {
            method: 'POST',
            body: JSON.stringify({
              mode,
              filter,
              title,
              initialPath: String(pathEl?.value || '').trim(),
            }),
          }).catch((e) => ({ ok: false, error: e?.message }));
          if (!r?.ok) {
            setMsg(msgId, r?.error || '打开选择框失败，请直接手动粘贴绝对路径', true);
            return;
          }
          if (r.canceled || !r.path) {
            setMsg(msgId, '已取消选择', false);
            return;
          }
          if (pathEl) pathEl.value = r.path;
          if (labelEl && !String(labelEl.value || '').trim() && r.suggestedLabel) {
            labelEl.value = r.suggestedLabel;
          }
          setMsg(msgId, `已选中：${r.path}（确认用途与关系切面后点「+ 挂载源」）`, false);
        } finally {
          btn.disabled = false;
          btn.textContent = origTxt;
        }
      }

      document.getElementById('wxMoectPickDirBtn')?.addEventListener('click', (ev) => {
        void triggerNativePathPick(ev.currentTarget, {
          mode: 'folder',
          filter: 'moect',
          title: '请选择单个微信聊天对象的 Moect 导出文件夹',
          pathInputId: 'wxMoectPath',
          labelInputId: 'wxMoectLabel',
          msgId: 'wxMoectMsg',
        });
      });

      document.getElementById('wxMoectPickFileBtn')?.addEventListener('click', (ev) => {
        void triggerNativePathPick(ev.currentTarget, {
          mode: 'file',
          filter: 'moect',
          title: '请选择微信 Moect 导出的 .json / .jsonl 聊天文件',
          pathInputId: 'wxMoectPath',
          labelInputId: 'wxMoectLabel',
          msgId: 'wxMoectMsg',
        });
      });

      document.getElementById('xArchPickFileBtn')?.addEventListener('click', (ev) => {
        void triggerNativePathPick(ev.currentTarget, {
          mode: 'file',
          filter: 'x_archive',
          title: '请选择 X Archive 导出的 data/tweets.js 文件',
          pathInputId: 'xArchPath',
          labelInputId: 'xArchLabel',
          msgId: 'xPercMsg',
        });
      });

      // 微信 Moect 挂载
      document.getElementById('wxMoectAddBtn')?.addEventListener('click', async () => {
        const filePath = String(document.getElementById('wxMoectPath')?.value || '').trim();
        const label = String(document.getElementById('wxMoectLabel')?.value || '').trim() || '微信 Moect 导出';
        const distillRole = String(document.getElementById('wxMoectRole')?.value || 'anchor');
        const relationContext = String(document.getElementById('wxMoectRel')?.value || 'close_friend');
        if (!filePath) { setMsg('wxMoectMsg', '请填写 Moect 导出的 JSON/JSONL 文件或目录路径', true); return; }
        const r = await globalScope.api('/api/world-end/sources', {
          method: 'POST',
          body: JSON.stringify({ provider: 'wechat_moect', label, distillRole, relationContext, config: { filePath } }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        if (r?.ok) {
          document.getElementById('wxMoectPath').value = '';
          document.getElementById('wxMoectLabel').value = '';
          setMsg('wxMoectMsg', `已挂载「${label}」(C 级物理隔离)，点击「立即同步」导入数据`);
          await refreshExternalSourcesLists();
        } else {
          setMsg('wxMoectMsg', r?.error || '挂载失败', true);
        }
      });

      // X Archive 挂载
      document.getElementById('xArchAddBtn')?.addEventListener('click', async () => {
        const filePath = String(document.getElementById('xArchPath')?.value || '').trim();
        const label = String(document.getElementById('xArchLabel')?.value || '').trim() || 'X 历史归档';
        if (!filePath) { setMsg('xPercMsg', '请填写 X Archive data/tweets.js 路径', true); return; }
        const r = await globalScope.api('/api/world-end/sources', {
          method: 'POST',
          body: JSON.stringify({ provider: 'x_archive', label, distillRole: 'anchor', relationContext: 'public_self', config: { filePath } }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        if (r?.ok) {
          document.getElementById('xArchPath').value = '';
          document.getElementById('xArchLabel').value = '';
          setMsg('xPercMsg', `已挂载 Archive「${label}」，点击「立即同步」导入底色池`);
          await refreshExternalSourcesLists();
        } else {
          setMsg('xPercMsg', r?.error || '挂载失败', true);
        }
      });

      // 源列表同步 / 删除事件委托
      ['wxMoectList', 'xSourcesList'].forEach((listId) => {
        document.getElementById(listId)?.addEventListener('click', async (ev) => {
          const btn = ev.target?.closest?.('[data-src-act]');
          const card = btn?.closest?.('[data-src-id]');
          const sid = card?.dataset?.srcId;
          if (!btn || !sid) return;
          const act = btn.dataset.srcAct;
          if (act === 'sync') {
            btn.disabled = true;
            btn.textContent = '同步中…';
            const r = await globalScope.api(`/api/world-end/sources/${encodeURIComponent(sid)}/sync`, { method: 'POST', body: '{}' }).catch((e) => ({ ok: false, error: e?.message }));
            toast(r?.ok ? `同步完成：新增 ${r.inserted ?? 0} 条（累计 ${r.totalStored ?? 0} 条）` : `同步失败：${r?.error || '路径无效'}`);
            await refreshExternalSourcesLists();
          } else if (act === 'delete') {
            await globalScope.api(`/api/world-end/sources/${encodeURIComponent(sid)}`, { method: 'DELETE', body: '{}' }).catch(() => {});
            toast('已移除外部数据源');
            await refreshExternalSourcesLists();
          }
        });
      });

      // 自驱中心族 4 快捷开关
      document.getElementById('acSaveSocialHooksBtn')?.addEventListener('click', () => {
        void savePerceptionPatch({
          socialWatch: {
            xEnabled: Boolean(document.getElementById('acHook11Enabled')?.checked),
            crossSignalEnabled: Boolean(document.getElementById('acHook12Enabled')?.checked),
            driftHookEnabled: Boolean(document.getElementById('acHook13Enabled')?.checked),
          },
        }, { msgId: 'acSocialHooksMsg' });
      });

      // 跨页直达「平台接入」指定子标签的通用委托
      document.addEventListener('click', (ev) => {
        const jumpEl = ev.target?.closest?.('[data-jump-channel-tab]');
        if (!jumpEl) return;
        const tab = jumpEl.getAttribute('data-jump-channel-tab');
        const sub = jumpEl.getAttribute('data-jump-channel-sub') || '';
        if (!tab) return;
        globalScope.setConsolePage?.('channels', { focus: true });
        globalScope.setBlueprintHubTab?.('channels', tab, { subTarget: sub, animate: true, hydrate: true });
      });
    }

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
      } else {
        bindEvents();
      }
    }

    const __pub = {
      refreshPerceptionPanels,
      refreshExternalSourcesLists,
      computeOverviewChannelsSummary,
      syncChannelWidgetMediaStatus,
      animateChannelWidgetsEntrance,
      renderChannelWidgets,
      getLastPerceptionSnapshot: () => lastPerceptionSnapshot,
      setLastPerceptionSnapshot: (snap) => { if (snap) lastPerceptionSnapshot = snap; },
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'channels-perception');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('channels-perception', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
