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
    let mobileTokenRevealed = false;
    let bound = false;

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
        const wx = all.filter((s) => s.provider === 'wechat_moect');
        const xs = all.filter((s) => s.provider === 'x_archive' || s.provider === 'x_live');
        const wxPill = document.getElementById('wxMoectCountPill');
        if (wxPill) wxPill.textContent = `${wx.length} 份源`;
        renderSourceCards('wxMoectList', wx, '暂未挂载微信 Moect 导出目录；添加后点击「立即同步」即可在「世界的尽头」启动一次性底色深潜。');
        renderSourceCards('xSourcesList', xs, '暂无已挂载的 X Archive 或实时源。');
      } catch {}
    }

    async function refreshPerceptionPanels() {
      try {
        const [cfgRes, snapRes] = await Promise.all([
          globalScope.api('/api/perception/config').catch(() => null),
          globalScope.api('/api/perception/snapshot').catch(() => null),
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
        renderPcPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderMobilePanel(lastPerceptionConfig, lastPerceptionSnapshot);
        renderXAndDouyinPanel(lastPerceptionConfig, lastPerceptionSnapshot);
        await refreshExternalSourcesLists();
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
          },
        }, { msgId: 'xPercMsg' });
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
