(function initView_core_status_runtime(globalScope) {
  const __run = function (AYL) {
// OneBot 网关 上游健康：控制台是唯一的可视化出口（桥接侧只有日志）。
// 旧版桥接的 /api/status 没有 onebot 字段，一律当「未知」处理，不抛错。
function renderOnebotHealth(sl) {
  const el = document.getElementById('onebotWarn');
  const strong = document.getElementById('metricOnebot');
  const hint = document.getElementById('metricOnebotHint');
  const navBadge = document.getElementById('navOnebotBadge');
  if (!el || !strong || !hint) return;
  if (!sl || typeof sl !== 'object') {
    el.style.display = 'none';
    strong.textContent = '未知';
    strong.className = '';
    hint.textContent = '点击配置 OneBot 接入 ↗';
    return;
  }
  const degraded = sl.degraded === true;
  const connected = sl.connected === true;
  const ago = sl.lastPacketAgoMs;
  const receiving = Number.isFinite(ago);
  const implName = sl.implementation?.app_name ? `${sl.implementation.app_name}${sl.implementation.app_version ? ' ' + sl.implementation.app_version : ''}` : (sl.mode === 'ws-reverse' ? '反向 WS' : 'OneBot v11');
  const selfName = sl.self?.nickname ? `${sl.self.nickname} (${sl.self.user_id || ''})` : (sl.self?.user_id ? `QQ ${sl.self.user_id}` : '');
  if (navBadge) {
    navBadge.textContent = connected ? '已连' : '待配';
  }
  if (degraded) {
    strong.textContent = '状态告警';
    strong.className = 'err';
    hint.textContent = sl.hint || '已连接但状态异常，点击排查 ↗';
  } else if (!connected) {
    strong.textContent = '等待接入';
    strong.className = 'err';
    hint.textContent = sl.mode === 'ws-reverse' ? '等待机器人连入反向 WS · 点击配置 ↗' : '尚未连上 OneBot · 点击配置 ↗';
  } else {
    strong.textContent = '已在线';
    strong.title = selfName || 'OneBot 已连接';
    strong.className = 'ok';
    hint.textContent = [implName, receiving ? fmtAgoMs(ago) + '前活跃' : '连接正常'].filter(Boolean).join(' · ');
  }
  if (!degraded) { el.style.display = 'none'; return; }
  document.getElementById('onebotWarnHint').textContent = sl.hint || 'OneBot 连接存在告警。';
  document.getElementById('onebotWarnPkt').textContent = (receiving ? fmtAgoMs(ago) + '前' : '尚未收到') + (sl.lastPacketKind ? '（' + sl.lastPacketKind + '）' : '');
  document.getElementById('onebotWarnGood').textContent = sl.good === false ? '异常 (good=false)' : '静默超时';
  el.style.display = '';
}

let __initialUiAssetVer = '';
let __uiReloadScheduled = false;
let __uiStaleBannerShown = false;

function showUiStaleBanner() {
  if (__uiStaleBannerShown || !document.body) return;
  __uiStaleBannerShown = true;
  if (document.getElementById('catUiStaleBanner')) return;
  const bar = document.createElement('div');
  bar.id = 'catUiStaleBanner';
  bar.className = 'cat-stale-banner';
  bar.setAttribute('role', 'status');
  const msg = document.createElement('span');
  msg.textContent = typeof window.__catMcpReloadInPlace === 'function'
    ? '控制台前端代码已更新，当前标签页仍运行旧版缓存；可点击右侧「原地加载新版」直接刷新界面，或重开控制台标签页。'
    : '控制台前端代码已更新，当前标签页仍运行旧版缓存；请关闭并重开左侧栏「你离开后的世界」标签页（或点右侧在浏览器打开新版）。';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap';
  if (typeof window.__catMcpReloadInPlace === 'function') {
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.id = 'catUiReloadInPlaceBtn';
    reloadBtn.className = 'small cat-stale-btn-solid';
    reloadBtn.textContent = '原地加载新版';
    reloadBtn.addEventListener('click', async () => {
      reloadBtn.disabled = true;
      reloadBtn.textContent = '正在热载新版…';
      try {
        await window.__catMcpReloadInPlace();
      } catch (err) {
        reloadBtn.disabled = false;
        reloadBtn.textContent = '原地加载新版';
        if (typeof showConsoleToast === 'function') {
          showConsoleToast('原地加载失败，请关闭并重开左侧「你离开后的世界」标签页：' + (err?.message ?? err));
        }
      }
    });
    actions.appendChild(reloadBtn);
  }
  if (typeof window.__catMcpOpenBrowser === 'function') {
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = typeof window.__catMcpReloadInPlace === 'function'
      ? 'small cat-stale-btn-ghost'
      : 'small cat-stale-btn-solid';
    openBtn.textContent = '在浏览器打开新版';
    openBtn.addEventListener('click', () => {
      const topBtn = document.getElementById('openExternalBrowser');
      if (topBtn && typeof topBtn.click === 'function') {
        topBtn.click();
        return;
      }
      Promise.resolve(window.__catMcpOpenBrowser()).then((res) => {
        if (res && res.ok === false && typeof showConsoleToast === 'function') {
          showConsoleToast('⚠️ ' + (res.error || '打开浏览器失败'));
        }
      }).catch((err) => {
        if (typeof showConsoleToast === 'function') showConsoleToast('⚠️ 打开浏览器失败：' + (err?.message ?? err));
      });
    });
    actions.appendChild(openBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'small cat-stale-btn-ghost';
  closeBtn.textContent = '知道了';
  closeBtn.addEventListener('click', () => bar.remove());
  actions.appendChild(closeBtn);
  bar.append(msg, actions);
  document.body.prepend(bar);
}

function checkConsoleUiFreshness(serverVer, serverPluginVer) {
  const nextVer = String(serverVer || '').trim();
  const nextPkgVer = String(serverPluginVer || '').trim();
  const bootPkgVer = typeof window.__BOOT_PLUGIN_VERSION__ === 'string' ? window.__BOOT_PLUGIN_VERSION__.trim() : '';
  const pkgMismatch = Boolean(bootPkgVer && nextPkgVer && bootPkgVer !== nextPkgVer);
  if (!nextVer && !pkgMismatch) return;
  if (!__initialUiAssetVer && nextVer) {
    __initialUiAssetVer = nextVer;
    if (!pkgMismatch) return;
  }
  if (!pkgMismatch && nextVer === __initialUiAssetVer) return;
  if (window.__CAT_MCP_APP__) {
    const reloadKey = `${nextPkgVer}:${nextVer}`;
    if (!__uiReloadScheduled && typeof window.__catMcpReloadInPlace === 'function' && window.__catMcpAutoReloadTried !== reloadKey) {
      __uiReloadScheduled = true;
      window.__catMcpAutoReloadTried = reloadKey;
      window.__catMcpReloadInPlace().catch(() => {
        __uiReloadScheduled = false;
        showUiStaleBanner();
      });
      return;
    }
    showUiStaleBanner();
    return;
  }
  if (__uiReloadScheduled) return;
  __uiReloadScheduled = true;
  if (typeof showConsoleToast === 'function') {
    showConsoleToast('✨ 检测到控制台前端已更新，正在加载新版界面…');
  }
  setTimeout(() => {
    try {
      window.location.reload();
    } catch {
      showUiStaleBanner();
    }
  }, 600);
}

async function refresh() {
  try {
    const s = await api('/api/status');
    if (!s || s.ok === false) {
      throw new Error(s?.error || '桥接状态获取失败');
    }
    checkConsoleUiFreshness(s?.uiAssetVer, s?.pluginVersion?.version);
    document.querySelectorAll('#modeRow button').forEach(b => (b.classList.toggle('active', b.dataset.mode === s.mode), b.setAttribute('aria-pressed', String(b.dataset.mode === s.mode))));
    document.getElementById('roleText').textContent = s.role || '无';
    document.getElementById('roleModeText').textContent = s.roleMode === 'silent' ? '静默' : '正常';
    const modeLabel = s.mode === 'reserved' ? '一代仿真模式' : s.mode === 'reserved2' ? '发言模式' : s.mode === 'closed-agent' ? '封闭 Agent' : '聊天模式';
    updateOverview(s, modeLabel);
    if (typeof window.notifyOnebotLiveConnected === 'function') {
      window.notifyOnebotLiveConnected(Boolean(s?.onebot?.connected));
    }
    document.getElementById('activity').textContent = s.activity || '（空）';
    const presetSel = document.getElementById('closedPreset');
    if (presetSel && document.activeElement !== presetSel) presetSel.value = s.closedAgentPreset || '';
  } catch (e) {
    const isMcpTimeout = Boolean(window.__CAT_MCP_APP__ && (e?.isMcpChannelError || /内嵌|MCP|握手超时/i.test(String(e?.message || ''))));
    document.getElementById('statusText').textContent = isMcpTimeout
      ? '内嵌通道未响应 · 请点右上角 🌐 在浏览器打开'
      : '连接中断 · 请检查桥接服务';
    setConnectionError(e);
  }
}

async function refreshPresets() {
  try {
    const r = await api('/api/presets');
    const sel = document.getElementById('closedPreset');
    sel.innerHTML = '';
    // 空值 = 使用引擎默认预设
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '（引擎默认预设）';
    sel.appendChild(defOpt);
    for (const p of r.presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.id + (p.trust === 'user' ? '（用户）' : '');
      sel.appendChild(opt);
    }
    refresh();
  } catch {}
}

async function saveMode(mode) {
  // 默认预设留空交由桥接自动匹配；
  // 留空表示使用桥接内置标准预设。
  const preset = document.getElementById('closedPreset').value || '';
  const r = await api('/api/mode', 'POST', { mode, closedAgentPreset: preset });
  if (r.ok) {
    refresh();
    // 同步模式状态至本地持久化配置。
    // 不提示的话用户只会看到「刚切过去又自己变回来了」，无从判断原因。
    if (r.dshSynced === false) {
      uiAlert('模式已写入本地，但推理引擎尚未就绪，请检查引擎连接状态与桥接日志。');
    }
  } else {
    uiAlert(r.error || '切换失败');
  }
  return r;
}

  const __pub = { renderOnebotHealth, showUiStaleBanner, checkConsoleUiFreshness, refresh, refreshPresets, saveMode };

  if (AYL) {
    AYL.exportGlobal(__pub, 'core/status-runtime');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('core/status-runtime', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
