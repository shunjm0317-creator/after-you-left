/**
 * 小游戏中心前端视图模块 (public/views/games.js)
 * 遵循 Tessera Daylight 扁平下划线子页签交互与 HakimiViews 显式注册规范。
 */
(function initGameCenterView(globalObj) {
  'use strict';

  const TAB_ORDER = ['lobby', 'tables', 'media', 'ai', 'history'];
  let activeTab = 'lobby';
  let pollTimer = null;
  let lastStatus = null;
  let lastAvatarPreviews = { host: '', agent: '', ruleBot: '' };
  let formHydrated = false;
  let pendingUploadTarget = 'host';

  const $ = (id) => document.getElementById(id);

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showMsg(text, isErr = false) {
    const el = $('gcStatusMsg');
    if (el) {
      el.hidden = !text;
      el.textContent = text || '';
      el.style.color = isErr ? 'var(--err, #B91C1C)' : '';
    }
    if (text && typeof globalObj.showToast === 'function') {
      globalObj.showToast(text, isErr ? 'error' : 'info');
    }
  }

  async function gcApi(urlPath, method = 'GET', body = null) {
    try {
      if (typeof globalObj.api === 'function') {
        const data = await globalObj.api(urlPath, method, body ?? undefined);
        const ok = Boolean(data && data.ok !== false && !data.error);
        return { ok, data: data || {} };
      }
      const headers = { ...(typeof globalObj.authHeaders === 'function' ? globalObj.authHeaders() : {}) };
      if (body !== null) headers['content-type'] = 'application/json';
      const res = await fetch(urlPath, {
        method,
        headers,
        ...(body !== null ? { body: JSON.stringify(body) } : {}),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      return { ok: res.ok && data.ok !== false, data };
    } catch (err) {
      return { ok: false, data: { error: err?.message || '网络异常' } };
    }
  }

  async function copyToClipboard(text, okHint) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showMsg(okHint || '已复制到剪贴板');
        return;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showMsg(okHint || '已复制到剪贴板');
    } catch {
      showMsg('浏览器拒绝自动复制，请手动全选复制', true);
    }
  }

  function switchGcTab(nextTab, { animate = true } = {}) {
    const target = TAB_ORDER.includes(nextTab) ? nextTab : 'lobby';
    const prev = activeTab;
    activeTab = target;
    const tabsBar = $('gamesMainTabs');
    if (tabsBar) {
      tabsBar.querySelectorAll('[data-gc-tab]').forEach((btn) => {
        const hit = btn.dataset.gcTab === target;
        btn.classList.toggle('is-active', hit);
        btn.setAttribute('aria-selected', hit ? 'true' : 'false');
      });
      tabsBar.__lgSeg?.sync?.({ immediate: !animate });
    }
    const prevEl = document.querySelector(`[data-gc-panel="${prev}"]`);
    const nextEl = document.querySelector(`[data-gc-panel="${target}"]`);
    const applyVisibility = () => {
      document.querySelectorAll('[data-gc-panel]').forEach((el) => {
        el.hidden = el.dataset.gcPanel !== target;
      });
    };
    const dir = TAB_ORDER.indexOf(target) >= TAB_ORDER.indexOf(prev) ? 1 : -1;
    if (animate && prev !== target && prevEl && nextEl && typeof globalObj.transitionSubTabPanels === 'function') {
      globalObj.transitionSubTabPanels({
        prevEls: [prevEl],
        nextEls: [nextEl],
        dir,
        span: Math.abs(TAB_ORDER.indexOf(target) - TAB_ORDER.indexOf(prev)),
        hostCard: $('section-game-center'),
        animate: true,
        applyVisibility,
      });
    } else {
      applyVisibility();
    }
  }

  function renderCatalog(st) {
    const grid = $('gcCatalogGrid');
    if (!grid) return;
    const list = Array.isArray(st.catalog) ? st.catalog : [];
    const extraLabel = $('gcExtraCountLabel');
    if (extraLabel) extraLabel.textContent = st.extraGamesCount ? `（+${st.extraGamesCount} 款）` : '';

    grid.innerHTML = list.map((g) => {
      const planned = g.status === 'planned';
      const is4p = g.maxPlayers >= 4;
      return `
        <div class="ac-mini-card" style="padding:14px;display:flex;flex-direction:column;justify-content:space-between;gap:10px;opacity:${planned ? '0.72' : '1'}">
          <div>
            <div class="row" style="justify-content:space-between;align-items:center;gap:6px">
              <strong style="font-size:15px">${escHtml(g.name)}</strong>
              <span class="pill">${planned ? '预留扩展位' : `${g.minPlayers === g.maxPlayers ? `${g.minPlayers} 人` : `${g.minPlayers}-${g.maxPlayers} 人`}`}</span>
            </div>
            <div class="meta u-mt-6" style="line-height:1.5">${escHtml(g.tagline)}</div>
          </div>
          <div class="row" style="justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="meta">${g.tier === 'extra' ? '更多玩法' : (planned ? 'GameDefinition 槽位' : '主推玩法')}</span>
            <div class="row" style="gap:6px">
              ${is4p && !planned ? `<button type="button" class="small" data-gc-create-remote="${escHtml(g.id)}">开桌+留外机席</button>` : ''}
              <button type="button" class="small ${planned ? '' : 'primary'}" data-gc-create="${escHtml(g.id)}" ${planned ? 'disabled' : ''}>
                ${planned ? '即将接入' : '立即开桌'}
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderRooms(st) {
    const wrap = $('gcRoomsList');
    if (!wrap) return;
    const rooms = Array.isArray(st.rooms) ? st.rooms : [];
    if (!rooms.length) {
      wrap.innerHTML = '<div class="ac-mini-card meta" style="padding:18px;text-align:center">当前没有活跃牌桌，去「游戏大厅」或点击右上角「一键开斗地主」即可开桌。</div>';
      return;
    }
    wrap.innerHTML = rooms.map((r) => {
      const seatsHtml = (r.seats || []).map((s) => {
        const roleTag = s.driver === 'local-agent'
          ? '本机 AI'
          : (s.driver === 'remote-agent' ? '客座 AI' : (s.kind === 'bot' ? '规则电脑' : (s.kind === 'human' ? '真人' : (s.hasRemoteToken ? '已留客座 AI' : '空位'))));
        return `<span class="pill" style="font-size:11.5px">${s.seat + 1}号: ${escHtml(s.name || '空')} (${roleTag})</span>`;
      }).join(' ');
      const guestUrl = r.links?.guestUrl || '';
      const hostUrl = r.links?.hostLocalUrl || '';
      const inviteText = r.links?.inviteText || guestUrl;
      const hasEmptySlot = (r.seats || []).some((s) => s.kind === 'empty' && !s.hasRemoteToken);
      return `
        <div class="ac-mini-card u-mb-10" style="padding:14px">
          <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:15px">${escHtml(r.gameName)} · 房号 ${escHtml(r.code)}</strong>
              <span class="pill">${r.status === 'playing' ? '对局中' : (r.status === 'finished' ? '已结算' : '等待入座')}</span>
              <span class="pill">${r.hasExternalHumans ? '好友软沙箱已激活' : '纯双人私密氛围'}</span>
              <span class="pill">${r.links?.isPublic ? '公网直连就绪' : '仅本机局域'}</span>
            </div>
            <button type="button" class="small" data-gc-close-room="${escHtml(r.code)}">解散房间</button>
          </div>
          <div class="row u-mt-8" style="gap:6px;flex-wrap:wrap">${seatsHtml}</div>
          <div class="u-mt-8 meta" style="word-break:break-all">
            好友邀请链接（自动带入座口令）：<code>${escHtml(guestUrl)}</code>
          </div>
          <div class="row u-mt-10" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="small primary" data-gc-open-host="${escHtml(hostUrl)}">房主进网页入座</button>
            <button type="button" class="small" data-gc-copy-invite="${escHtml(encodeURIComponent(inviteText))}">复制群发邀请文案</button>
            <button type="button" class="small" data-gc-copy-guest="${escHtml(r.code)}">复制该好友专属认人链接</button>
            <button type="button" class="small" data-gc-copy-link="${escHtml(encodeURIComponent(guestUrl))}">仅复制链接</button>
            <button type="button" class="small" data-gc-send-qq="${escHtml(r.code)}">一键发到上方 QQ</button>
            ${hasEmptySlot ? `<button type="button" class="small" data-gc-issue-remote="${escHtml(r.code)}">签发客座 AI 凭证</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderHistory(st) {
    const listEl = $('gcHistoryList');
    if (listEl) {
      const items = Array.isArray(st.history) ? st.history : [];
      if (!items.length) {
        listEl.innerHTML = '<div class="meta">暂无对局战报，打完一局后会自动记录并静默写入本地记忆库。</div>';
      } else {
        listEl.innerHTML = items.map((h) => {
          const ts = h.at ? new Date(h.at).toLocaleString('zh-CN', { hour12: false }) : '';
          return `
            <div style="padding:8px 0;border-bottom:1px solid var(--border-hairline, #EAECF0)">
              <div class="row" style="justify-content:space-between;gap:6px">
                <strong>${escHtml(h.gameName || '斗地主')} · 房号 ${escHtml(h.roomCode || '')}</strong>
                <span class="meta">${escHtml(ts)}</span>
              </div>
              <div class="meta u-mt-4">
                地主「${escHtml(h.landlordName || '—')}」${h.landlordWin ? '胜' : '负'} · 倍数 ×${Number(h.multiplier || 1)} · 炸弹 ${Number(h.bombs || 0)}${h.spring ? ' · 春天' : ''}
                ${h.memoryWritten ? ' · 已入本地记忆库' : ''}
              </div>
            </div>
          `;
        }).join('');
      }
    }
    const diagEl = $('gcDiagLog');
    if (diagEl) {
      diagEl.textContent = Array.isArray(st.diagLogs) && st.diagLogs.length
        ? st.diagLogs.join('\n')
        : '暂无日志';
    }
  }

  function applyPreviewImg(imgId, fbId, dataUrl, fallbackChar) {
    const img = $(imgId);
    const fb = $(fbId);
    if (img && fb) {
      if (dataUrl) {
        img.src = dataUrl;
        img.hidden = false;
        fb.hidden = true;
      } else {
        img.hidden = true;
        img.removeAttribute('src');
        fb.hidden = false;
        fb.textContent = fallbackChar;
      }
    }
  }

  function renderMediaPanel(st) {
    if (st.avatarPreviews) {
      lastAvatarPreviews = {
        host: st.avatarPreviews.host || '',
        agent: st.avatarPreviews.agent || '',
        ruleBot: st.avatarPreviews.ruleBot || '',
      };
    }
    const ownerPill = $('gcOwnerQqPill');
    if (ownerPill) {
      ownerPill.textContent = st.ownerQQ ? `本机配置 QQ: ${st.ownerQQ}` : '本机未配 ownerQQ（可手填）';
    }
    const cfg = st.config || {};
    const roleInline = $('gcRoleNameInline');
    if (roleInline && st.agentRoleName) roleInline.textContent = st.agentRoleName;
    applyPreviewImg('gcHostPreviewImg', 'gcHostPreviewFallback', lastAvatarPreviews.host, (cfg.hostName || '主').slice(0, 1));
    applyPreviewImg('gcAgentPreviewImg', 'gcAgentPreviewFallback', lastAvatarPreviews.agent, (st.agentRoleName || 'AI').slice(0, 1));
    applyPreviewImg('gcBotPreviewImg', 'gcBotPreviewFallback', lastAvatarPreviews.ruleBot, '机');
  }

  async function compressImageFileToDataUrl(file) {
    const raw = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取本地图片失败'));
      reader.readAsDataURL(file);
    });
    if (file.size <= 360 * 1024 && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(raw)) {
      return raw;
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解析所选图片'));
      el.src = raw;
    });
    const side = 256;
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw;
    const minDim = Math.min(img.width, img.height);
    const sx = Math.max(0, (img.width - minDim) / 2);
    const sy = Math.max(0, (img.height - minDim) / 2);
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, side, side);
    return canvas.toDataURL('image/jpeg', 0.86);
  }

  function renderStatus(st) {
    if (!st) return;
    lastStatus = st;

    const procPill = $('gcProcPill');
    if (procPill) procPill.textContent = st.running ? `引擎运行中 (:${st.publicPort})` : '未启动';

    const funnelActive = Boolean(st.tunnel?.funnelActive && st.tunnel?.matchesLocalPort);
    const funnelPill = $('gcFunnelPill');
    if (funnelPill) funnelPill.textContent = funnelActive ? `公网已开 :${st.config?.funnelHttpsPort || 8443}` : '公网已关';

    const navBadge = $('navGamesBadge');
    if (navBadge) {
      navBadge.textContent = funnelActive ? '联机中' : (st.running ? '就绪' : '空闲');
    }

    const g = st.guard || {};
    const calls = Number(g.callsLastHour || 0);
    const limit = Number(g.maxCallsPerHour || 90);
    const guardPill = $('gcGuardPill');
    if (guardPill) guardPill.textContent = g.circuitBroken ? `AGY 已熔断 ${calls}/${limit}` : `AGY ${calls}/${limit}`;

    const p443 = $('gcPort443Pill');
    if (p443) p443.textContent = st.tunnel?.port443InUse ? '443 双端记忆受保护' : '443 未占用且受保护';

    const funnelToggle = $('gcFunnelToggle');
    if (funnelToggle) funnelToggle.checked = funnelActive;

    const svcBtn = $('gcToggleSvcBtn');
    if (svcBtn) svcBtn.textContent = st.running ? '停止引擎' : '启动引擎';

    const heroOrigin = $('gcHeroOrigin');
    if (heroOrigin) heroOrigin.textContent = funnelActive ? (st.tunnel.publicOrigin || '已开启') : '公网入口已关闭';
    const heroTunnelSub = $('gcHeroTunnelSub');
    if (heroTunnelSub) {
      heroTunnelSub.textContent = st.tunnel?.online
        ? `Tailscale 在线 · 动态域名 ${st.tunnel.dnsName || '未知'}`
        : (st.tunnel?.error || 'Tailscale 未上线，请先打开 Tailscale');
    }

    const heroMode = $('gcHeroMode');
    if (heroMode) heroMode.textContent = st.config?.playMode === 'eco' ? '省流陪玩档' : '全脑模式';
    const heroModeSub = $('gcHeroModeSub');
    if (heroModeSub) heroModeSub.textContent = `必选跳过 ${g.totalSkippedSingleOption || 0} · 规则兜底 ${g.totalFallbackRuleBot || 0}`;

    const heroRooms = $('gcHeroRooms');
    if (heroRooms) heroRooms.textContent = `${(st.rooms || []).length} 桌`;
    const heroSec = $('gcHeroSec');
    if (heroSec) heroSec.textContent = st.runtimeBuilt ? '双端口物理隔离' : '缺少 DeskPark 产物';

    const skipTxt = $('gcGuardSkipText');
    if (skipTxt) skipTxt.textContent = `必选动作 0 唤醒直接跳过（累计 ${g.totalSkippedSingleOption || 0} 次）`;
    const rateTxt = $('gcGuardRateText');
    if (rateTxt) rateTxt.textContent = `单车道串行 + ${g.minIntervalMs || 4500}ms 冷却 + 每小时上限 ${limit}`;

    const ratioTxt = $('gcHourlyRatioText');
    if (ratioTxt) ratioTxt.textContent = `${calls} / ${limit}${g.circuitBroken ? '（已自动切规则兜底）' : ''}`;
    const bar = $('gcHourlyBar');
    if (bar) bar.style.width = `${Math.min(100, Math.round((calls / Math.max(1, limit)) * 100))}%`;

    const extraChk = $('gcShowExtraGames');
    if (extraChk) extraChk.checked = Boolean(st.config?.showExtraGames);

    if (!formHydrated && st.config) {
      formHydrated = true;
      if ($('gcPlayMode')) $('gcPlayMode').value = st.config.playMode || 'full';
      if ($('gcChatFreq')) $('gcChatFreq').value = st.config.chatFrequency || 'normal';
      if ($('gcAgentName')) $('gcAgentName').value = st.config.defaultAgentName || '';
      if ($('gcAgentNameMedia')) $('gcAgentNameMedia').value = st.config.defaultAgentName || '';
      if ($('gcHostQq')) $('gcHostQq').value = st.config.hostQq || st.ownerQQ || '';
      if ($('gcHostName')) $('gcHostName').value = st.config.hostName || '';
      if ($('gcAgentAvatarMode')) $('gcAgentAvatarMode').value = st.config.agentAvatarMode || 'role';
      if ($('gcRuleBotNames')) $('gcRuleBotNames').value = st.config.ruleBotNames || '';
      if ($('gcMaxPerHour')) $('gcMaxPerHour').value = String(st.config.maxCallsPerHour || 90);
      if ($('gcMinInterval')) $('gcMinInterval').value = String(st.config.minIntervalMs || 4500);
      if ($('gcAutoSandbox')) $('gcAutoSandbox').checked = st.config.autoSoftSandbox !== false;
      if ($('gcPetLink')) $('gcPetLink').checked = st.config.petLinkEnabled !== false;
      if ($('gcMemWriteback')) $('gcMemWriteback').checked = st.config.memoryWritebackEnabled !== false;
    }

    const dl = $('gcFriendOptions');
    if (dl && Array.isArray(st.invitableFriends)) {
      dl.innerHTML = st.invitableFriends
        .map((f) => `<option value="${escHtml(f.uid)}">${escHtml(f.name)}（${escHtml(f.source || '好友')}）</option>`)
        .join('');
    }

    renderCatalog(st);
    renderRooms(st);
    renderMediaPanel(st);
    renderHistory(st);
  }

  async function refreshStatus({ refreshTunnel = false, includePreviews = false } = {}) {
    const { ok, data } = await gcApi(
      `/api/games/status?refreshTunnel=${refreshTunnel ? '1' : '0'}&previews=${includePreviews ? '1' : '0'}`,
    );
    if (ok && data.status) renderStatus(data.status);
  }

  async function createRoomFromUi(gameId, remoteAgentCount = 0) {
    showMsg(`正在开启「${gameId}」牌桌…`);
    const withLocalAgent = Boolean($('gcCreateWithAi')?.checked ?? true);
    const autoEnableFunnel = Boolean($('gcCreateAutoFunnel')?.checked ?? true);
    const { ok, data } = await gcApi('/api/games/rooms/create', 'POST', {
      gameId,
      withLocalAgent,
      remoteAgentCount,
      autoEnableFunnel,
    });
    if (!ok) {
      showMsg(data?.error || '开桌失败', true);
    } else {
      showMsg(`开桌成功！房号 ${data.room?.code || ''}，可复制链接甩给 QQ 好友`);
      if (data.status) renderStatus(data.status);
      switchGcTab('tables');
    }
  }

  function bindEventsOnce() {
    const root = $('section-game-center');
    if (!root || root.dataset.gcBound === '1') return;
    root.dataset.gcBound = '1';

    $('gamesMainTabs')?.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('[data-gc-tab]');
      if (!btn) return;
      switchGcTab(btn.dataset.gcTab);
    });

    $('gcRefreshBtn')?.addEventListener('click', async () => {
      showMsg('正在刷新游戏引擎与 Tailscale 状态…');
      await refreshStatus({ refreshTunnel: true, includePreviews: true });
      showMsg('状态已更新');
    });

    $('gcToggleSvcBtn')?.addEventListener('click', async () => {
      const stop = Boolean(lastStatus?.running);
      showMsg(stop ? '正在停止游戏引擎与公网入口…' : '正在启动受管游戏引擎…');
      const { ok, data } = await gcApi('/api/games/service', 'POST', { action: stop ? 'stop' : 'start' });
      if (!ok) showMsg(data?.error || '操作失败', true);
      else showMsg(stop ? '游戏引擎与公网入口已关闭' : '游戏引擎已就绪');
      if (data?.status) renderStatus(data.status);
    });

    $('gcFunnelToggle')?.addEventListener('change', async (ev) => {
      const want = Boolean(ev.target.checked);
      showMsg(want ? '正在开启 Tailscale Funnel :8443（保护 443）…' : '正在关闭公网入口 :8443…');
      const { ok, data } = await gcApi('/api/games/funnel', 'POST', { enabled: want });
      if (!ok) {
        ev.target.checked = !want;
        showMsg(data?.error || '切换公网入口失败', true);
      } else {
        showMsg(want ? '公网联机入口 :8443 已开启' : '公网联机入口 :8443 已关闭');
      }
      if (data?.status) renderStatus(data.status);
    });

    $('gcQuickDdzBtn')?.addEventListener('click', () => {
      void createRoomFromUi('doudizhu', 0);
    });

    $('gcJumpMediaBtn')?.addEventListener('click', () => {
      switchGcTab('media');
    });

    $('gcShowExtraGames')?.addEventListener('change', async (ev) => {
      const { ok, data } = await gcApi('/api/games/config', 'POST', { showExtraGames: Boolean(ev.target.checked) });
      if (ok && data.status) renderStatus(data.status);
    });

    $('gcCatalogGrid')?.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('button');
      if (!btn) return;
      if (btn.dataset.gcCreate) void createRoomFromUi(btn.dataset.gcCreate, 0);
      else if (btn.dataset.gcCreateRemote) void createRoomFromUi(btn.dataset.gcCreateRemote, 1);
    });

    $('gcRoomsList')?.addEventListener('click', async (ev) => {
      const btn = ev.target?.closest?.('button');
      if (!btn) return;
      if (btn.dataset.gcOpenHost) {
        const targetUrl = btn.dataset.gcOpenHost;
        const isEmbedded = Boolean(globalObj.__CAT_MCP_APP__ || globalObj.__CAT_SIDECAR__?.embedded);
        if (isEmbedded) {
          const { ok, data } = await gcApi('/api/games/open-url', 'POST', { url: targetUrl });
          if (ok) {
            showMsg('已在系统浏览器打开房主牌桌页');
          } else {
            await copyToClipboard(targetUrl, '未能直接拉起浏览器，已复制房主链接到剪贴板，粘贴到浏览器打开即可');
          }
        } else {
          window.open(targetUrl, '_blank', 'noopener,noreferrer');
        }
      } else if (btn.dataset.gcCopyInvite) {
        await copyToClipboard(decodeURIComponent(btn.dataset.gcCopyInvite), '已复制群发邀请文案，直接粘贴发到 QQ 群即可');
      } else if (btn.dataset.gcCopyGuest) {
        const targetId = String($('gcQqTargetId')?.value || '').trim();
        const hit = (lastStatus?.invitableFriends || []).find((f) => f.uid === targetId);
        const { ok, data } = await gcApi('/api/games/rooms/guest-invite', 'POST', {
          code: btn.dataset.gcCopyGuest,
          targetId,
          displayName: hit?.name || '',
        });
        if (ok && data.invite?.inviteText) {
          await copyToClipboard(
            data.invite.inviteText,
            `已生成并复制「${data.invite.displayName}」的专属认人邀请链接（URL 不含 QQ 号）`,
          );
        } else {
          showMsg(data?.error || '生成专属链接失败', true);
        }
      } else if (btn.dataset.gcCopyLink) {
        await copyToClipboard(decodeURIComponent(btn.dataset.gcCopyLink), '已复制房间链接');
      } else if (btn.dataset.gcCloseRoom) {
        const { ok, data } = await gcApi('/api/games/rooms/close', 'POST', { code: btn.dataset.gcCloseRoom });
        if (ok && data.status) renderStatus(data.status);
        showMsg(`已解散房间 ${btn.dataset.gcCloseRoom}`);
      } else if (btn.dataset.gcSendQq) {
        const targetType = $('gcQqTargetType')?.value || 'private';
        const targetId = String($('gcQqTargetId')?.value || '').trim();
        const { ok, data } = await gcApi('/api/games/rooms/send-qq', 'POST', {
          targetType,
          targetId,
          code: btn.dataset.gcSendQq,
        });
        showMsg(ok ? '已把房间邀请链接发到 QQ 啦' : (data?.error || '发送失败'), !ok);
      } else if (btn.dataset.gcIssueRemote) {
        const room = (lastStatus?.rooms || []).find((r) => r.code === btn.dataset.gcIssueRemote);
        const freeSeat = room?.seats?.find((s) => s.kind === 'empty' && !s.hasRemoteToken);
        if (!freeSeat) {
          showMsg('没有空位可以签发客座 AI 凭证', true);
          return;
        }
        const { ok, data } = await gcApi('/api/games/rooms/remote-seat', 'POST', {
          code: btn.dataset.gcIssueRemote,
          seat: freeSeat.seat,
          name: `客座猫咪${freeSeat.seat}`,
        });
        if (ok && data.invite) {
          if (data.status) renderStatus(data.status);
          const payload = JSON.stringify({ wsUrl: data.invite.wsUrl, join: data.invite.joinPayload }, null, 2);
          await copyToClipboard(payload, `已签发 ${freeSeat.seat + 1} 号客座 AI 接入凭证并复制到剪贴板`);
        } else {
          showMsg(data?.error || '签发失败', true);
        }
      }
    });

    $('gcSaveCfgBtn')?.addEventListener('click', async () => {
      const patch = {
        playMode: $('gcPlayMode')?.value || 'full',
        chatFrequency: $('gcChatFreq')?.value || 'normal',
        defaultAgentName: String($('gcAgentName')?.value || '').trim(),
        maxCallsPerHour: Number($('gcMaxPerHour')?.value || 90),
        minIntervalMs: Number($('gcMinInterval')?.value || 4500),
        autoSoftSandbox: Boolean($('gcAutoSandbox')?.checked),
        petLinkEnabled: Boolean($('gcPetLink')?.checked),
        memoryWritebackEnabled: Boolean($('gcMemWriteback')?.checked),
      };
      const { ok, data } = await gcApi('/api/games/config', 'POST', patch);
      if (ok && data.status) {
        if ($('gcAgentNameMedia')) $('gcAgentNameMedia').value = patch.defaultAgentName;
        renderStatus(data.status);
        showMsg('AI 陪玩与护栏配置已保存');
      } else {
        showMsg(data?.error || '保存失败', true);
      }
    });

    $('gcRunAuditBtn')?.addEventListener('click', async () => {
      const { ok, data } = await gcApi('/api/games/audit', 'POST', {});
      if (data?.status) renderStatus(data.status);
      if (ok) showMsg('防泄与 4 道 AGY 护栏自检全部通过');
      else showMsg('自检发现异常项，请检查 Tailscale 或端口配置', true);
    });

    // ── 名片与 Bot 外观事件 ──
    $('gcFetchOwnerQqBtn')?.addEventListener('click', async () => {
      showMsg('正在一键拉取本机 QQ 头像与昵称…');
      const customQq = String($('gcHostQq')?.value || '').trim();
      const { ok, data } = await gcApi('/api/games/profile/fetch-owner-qq', 'POST', {
        ...(customQq ? { qq: customQq } : {}),
      });
      if (!ok) {
        showMsg(data?.error || '拉取本机 QQ 失败', true);
        return;
      }
      if (data.profile?.qq && $('gcHostQq')) $('gcHostQq').value = data.profile.qq;
      if (data.profile?.nickname && $('gcHostName')) $('gcHostName').value = data.profile.nickname;
      if (data.status) renderStatus(data.status);
      showMsg(`已拉取 QQ 头像${data.profile?.nickname ? `与昵称「${data.profile.nickname}」` : ''}（已脱敏并同步至牌桌）`);
    });

    async function fetchQqAvatarFor(target, inputId) {
      const qq = String($(inputId)?.value || '').trim();
      if (!/^\d{5,15}$/.test(qq)) {
        showMsg('请先输入 5–15 位有效 QQ 号', true);
        return;
      }
      showMsg('正在拉取 QQ 高清头像并做隐私脱敏…');
      const { ok, data } = await gcApi('/api/games/avatar/fetch-qq', 'POST', { target, qq });
      if (!ok) {
        showMsg(data?.error || '拉取 QQ 头像失败', true);
        return;
      }
      if (target === 'agent' && $('gcAgentAvatarMode')) $('gcAgentAvatarMode').value = 'qq';
      if (data.status) renderStatus(data.status);
      showMsg('QQ 头像已拉取并同步生效');
    }

    $('gcHostFetchQqBtn')?.addEventListener('click', () => void fetchQqAvatarFor('host', 'gcHostQq'));
    $('gcAgentFetchQqBtn')?.addEventListener('click', () => void fetchQqAvatarFor('agent', 'gcAgentQqInput'));
    $('gcBotFetchQqBtn')?.addEventListener('click', () => void fetchQqAvatarFor('ruleBot', 'gcBotQqInput'));

    $('gcPanelMedia')?.addEventListener('click', (ev) => {
      const upBtn = ev.target?.closest?.('[data-gc-upload-target]');
      if (upBtn) {
        pendingUploadTarget = upBtn.dataset.gcUploadTarget || 'host';
        $('gcAvatarFileInput')?.click();
      }
    });

    $('gcAvatarFileInput')?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      try {
        showMsg('正在处理并上传头像…');
        const dataUrl = await compressImageFileToDataUrl(file);
        const { ok, data } = await gcApi('/api/games/avatar/upload', 'POST', {
          target: pendingUploadTarget,
          dataUrl,
        });
        if (!ok) {
          showMsg(data?.error || '头像上传失败', true);
          return;
        }
        if (pendingUploadTarget === 'agent' && $('gcAgentAvatarMode')) $('gcAgentAvatarMode').value = 'custom';
        if (data.status) renderStatus(data.status);
        showMsg('头像已上传并热更新到牌桌');
      } catch (err) {
        showMsg(err?.message || '读取图片失败', true);
      }
    });

    $('gcHostClearAvBtn')?.addEventListener('click', async () => {
      const { ok, data } = await gcApi('/api/games/appearance', 'POST', { hostAvatarUrl: '' });
      if (data?.status) renderStatus(data.status);
      showMsg(ok ? '房主头像已恢复为像素头像' : (data?.error || '操作失败'), !ok);
    });

    $('gcBotClearAvBtn')?.addEventListener('click', async () => {
      const { ok, data } = await gcApi('/api/games/appearance', 'POST', { ruleBotAvatarUrl: '' });
      if (data?.status) renderStatus(data.status);
      showMsg(ok ? '补位电脑已恢复默认像素头像' : (data?.error || '操作失败'), !ok);
    });

    $('gcSaveAppearanceBtn')?.addEventListener('click', async () => {
      const agentName = String($('gcAgentNameMedia')?.value || '').trim();
      if ($('gcAgentName')) $('gcAgentName').value = agentName;
      const patch = {
        hostQq: String($('gcHostQq')?.value || '').trim(),
        hostName: String($('gcHostName')?.value || '').trim(),
        defaultAgentName: agentName,
        agentAvatarMode: $('gcAgentAvatarMode')?.value || 'role',
        ruleBotNames: String($('gcRuleBotNames')?.value || '').trim(),
      };
      const { ok, data } = await gcApi('/api/games/appearance', 'POST', patch);
      if (data?.status) renderStatus(data.status);
      showMsg(ok ? '名片与 Bot 外观已保存并热更新至当前牌桌' : (data?.error || '保存外观失败'), !ok);
    });
  }

  function stopGameCenterTimers() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function loadGameCenter() {
    bindEventsOnce();
    switchGcTab(activeTab, { animate: false });
    await refreshStatus({ refreshTunnel: true, includePreviews: true });
    stopGameCenterTimers();
    pollTimer = setInterval(() => {
      const onGames = typeof globalObj.isBlueprintSubViewActive === 'function' ? globalObj.isBlueprintSubViewActive('games') : globalObj.currentConsolePage === 'games';
      if (!onGames) {
        stopGameCenterTimers();
        return;
      }
      void refreshStatus({ refreshTunnel: false, includePreviews: false });
    }, 5000);
  }

  globalObj.loadGameCenter = loadGameCenter;
  globalObj.stopGameCenterTimers = stopGameCenterTimers;
  globalObj.HakimiViews?.register?.('games', {
    loadGameCenter,
    stopGameCenterTimers,
    switchGcTab,
  }, { allowOverride: true });
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/games', () => ({ registered: true }));
}
