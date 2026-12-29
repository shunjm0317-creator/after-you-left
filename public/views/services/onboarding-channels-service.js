(function initView_services_onboarding_channels(globalScope) {
  const __run = function (AYL) {
let obLauncherFormLoaded = false;
let wxDualFormLoaded = false;

async function loadGenericChannelConfig() {
  try {
    const r = await api('/api/generic/admin/config');
    if (!r || !r.ok || !r.config) return;
    const c = r.config;
    document.getElementById('gcEnabled').checked = c.enabled === true;
    document.getElementById('gcInjectPublicMem').checked = c.injectSharedMemoryPublic !== false;
    document.getElementById('gcRateLimit').value = String(c.maxRequestsPerMinute ?? 20);
    document.getElementById('gcAllowChannels').value = Array.isArray(c.allowChannels) ? c.allowChannels.join(', ') : '';
    const tokInput = document.getElementById('gcTokenInput');
    if (tokInput && !tokInput.value) {
      tokInput.placeholder = c.hasToken ? `已配置（${c.tokenPreview}），留空保持不变` : '留空开启时自动生成，或填写 16~128 位自定义令牌';
    }
    if (r.httpEndpoint) document.getElementById('gcHttpEndpoint').textContent = r.httpEndpoint;
    if (r.wsEndpoint) document.getElementById('gcWsEndpoint').textContent = r.wsEndpoint;
    const badge = document.getElementById('gcStatusBadge');
    if (badge) {
      badge.className = 'pill ' + (c.enabled ? 'g' : 'b');
      badge.textContent = `${c.enabled ? '已启用' : '未启用'} · WS 在线 ${Number(r.onlineClients) || 0}`;
    }
  } catch {}
  void loadOneBotLauncherPanel({ fillForm: !obLauncherFormLoaded });
  void loadWechatDualPanel({ fillForm: !wxDualFormLoaded });
}

function renderOneBotLauncher(data, { fillForm = false } = {}) {
  const cfg = data?.config || {};
  const st = data?.status || {};
  const logs = Array.isArray(data?.logs) ? data.logs : [];

  const badge = document.getElementById('obLauncherBadge');
  if (badge) {
    if (st.running) {
      badge.textContent = `后台运行中 (PID ${st.pid || '?'})`;
      badge.className = 'pill g';
    } else if (st.lastError) {
      badge.textContent = '启动异常';
      badge.className = 'pill y';
    } else {
      badge.textContent = '未运行';
      badge.className = 'pill';
    }
  }

  const logBox = document.getElementById('obLauncherLogs');
  if (logBox) {
    if (logs.length) {
      logBox.textContent = logs.map((l) => {
        const t = l.ts ? new Date(l.ts).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        return `[${t}][${l.stream || 'out'}] ${l.text}`;
      }).join('\n');
      logBox.scrollTop = logBox.scrollHeight;
    } else {
      logBox.textContent = '暂无协议端输出日志（点击「▶ 后台无窗启动」后实时接管输出）。';
    }
  }

  if (fillForm || !obLauncherFormLoaded) {
    obLauncherFormLoaded = true;
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.value = String(v); };
    setChk('obLauncherEnabled', cfg.enabled === true);
    setChk('obLauncherAutoRestart', cfg.autoRestart !== false);
    setVal('obLauncherPath', cfg.executablePath || '');
    setVal('obLauncherArgs', cfg.args || '');
    setVal('obLauncherCwd', cfg.cwd || '');
  }
}

async function loadOneBotLauncherPanel({ fillForm = false } = {}) {
  try {
    const r = await api('/api/onebot/launcher');
    if (r?.ok) renderOneBotLauncher(r, { fillForm });
  } catch {}
}

async function saveGenericChannelConfig({ regenerateToken = false } = {}) {
  const msgEl = document.getElementById('gcSaveMsg');
  msgEl.textContent = '保存中…';
  msgEl.className = 'meta';
  const allowRaw = document.getElementById('gcAllowChannels').value.trim();
  const allowChannels = allowRaw ? allowRaw.split(/[,，\n\s]+/).map((s) => s.trim()).filter(Boolean) : [];
  const payload = {
    enabled: document.getElementById('gcEnabled').checked,
    injectSharedMemoryPublic: document.getElementById('gcInjectPublicMem').checked,
    maxRequestsPerMinute: Math.max(1, Number(document.getElementById('gcRateLimit').value) || 20),
    allowChannels,
    allowAllChannels: allowChannels.length === 0,
    ...(regenerateToken ? { regenerateToken: true } : {}),
  };
  const explicitTok = document.getElementById('gcTokenInput').value.trim();
  if (!regenerateToken && explicitTok) payload.token = explicitTok;

  const r = await api('/api/generic/admin/config', 'POST', payload);
  if (r && r.ok) {
    if (r.generatedToken) {
      document.getElementById('gcTokenInput').value = r.generatedToken;
      msgEl.textContent = '✅ 已保存并生成新独立令牌（请复制上方输入框中的令牌）';
      showConsoleToast('已生成新的通用桥接 Bearer Token');
    } else {
      msgEl.textContent = '✅ 通用标准桥接接口配置已保存';
      showConsoleToast('已保存通用标准桥接接口配置');
    }
    msgEl.className = 'meta ok';
    await loadGenericChannelConfig();
  } else {
    msgEl.textContent = '❌ ' + (r?.error || '保存失败');
    msgEl.className = 'meta err';
  }
}


async function saveOneBotLauncherConfig() {
  const msgEl = document.getElementById('obLauncherMsg');
  const body = {
    enabled: Boolean(document.getElementById('obLauncherEnabled')?.checked),
    autoRestart: Boolean(document.getElementById('obLauncherAutoRestart')?.checked),
    executablePath: document.getElementById('obLauncherPath')?.value?.trim() || '',
    args: document.getElementById('obLauncherArgs')?.value?.trim() || '',
    cwd: document.getElementById('obLauncherCwd')?.value?.trim() || '',
  };
  const r = await api('/api/onebot/launcher/config', 'POST', body);
  if (r?.ok) {
    renderOneBotLauncher(r, { fillForm: true });
    if (msgEl) { msgEl.textContent = '✅ 托管配置已保存'; msgEl.className = 'meta ok'; }
    showConsoleToast('✅ 协议端后台托管配置已保存');
    return true;
  }
  if (msgEl) { msgEl.textContent = '❌ ' + (r?.error || '保存失败'); msgEl.className = 'meta err'; }
  showConsoleToast('❌ ' + (r?.error || '保存失败'));
  return false;
}

async function runOneBotLauncherAction(action, triggerBtn) {
  const msgEl = document.getElementById('obLauncherMsg');
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    if (action === 'start' || action === 'restart') {
      await saveOneBotLauncherConfig();
    }
    const r = await api('/api/onebot/launcher/action', 'POST', { action });
    if (r?.ok) {
      renderOneBotLauncher(r, { fillForm: false });
      const labelMap = { start: '已在后台无黑窗拉起协议端', stop: '已停止后台协议端', restart: '已重启协议端', clear_logs: '已清空接管日志' };
      if (msgEl) { msgEl.textContent = '✅ ' + (labelMap[action] || '操作成功'); msgEl.className = 'meta ok'; }
      showConsoleToast('✅ ' + (labelMap[action] || '操作成功'));
    } else {
      if (msgEl) { msgEl.textContent = '❌ ' + (r?.error || '操作失败'); msgEl.className = 'meta err'; }
      showConsoleToast('❌ ' + (r?.error || '操作失败'));
    }
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

document.getElementById('obLauncherSaveBtn')?.addEventListener('click', () => void saveOneBotLauncherConfig());
document.getElementById('obLauncherStartBtn')?.addEventListener('click', function () { void runOneBotLauncherAction('start', this); });
document.getElementById('obLauncherRestartBtn')?.addEventListener('click', function () { void runOneBotLauncherAction('restart', this); });
document.getElementById('obLauncherStopBtn')?.addEventListener('click', function () { void runOneBotLauncherAction('stop', this); });
document.getElementById('obLauncherRefreshBtn')?.addEventListener('click', () => void loadOneBotLauncherPanel({ fillForm: false }));
document.getElementById('obLauncherClearLogBtn')?.addEventListener('click', function () { void runOneBotLauncherAction('clear_logs', this); });

document.getElementById('obLauncherWechatBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('obLauncherMsg');
  const envBox = document.getElementById('obWechatEnvBox');
  if (msgEl) { msgEl.textContent = '正在探测本机 Node 与微信运行环境…'; msgEl.className = 'meta'; }
  try {
    const r = await api('/api/onebot/launcher/wechat-info');
    if (!r?.ok) {
      if (msgEl) { msgEl.textContent = '❌ ' + (r?.error || '获取微信桥配置失败'); msgEl.className = 'meta err'; }
      return;
    }
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.value = String(v); };
    setChk('obLauncherEnabled', true);
    setVal('obLauncherPath', r.executablePath || '');
    setVal('obLauncherArgs', r.args || '');
    setVal('obLauncherCwd', r.cwd || '');

    obCurrentPresetId = 'wechat-4x-local';
    if (obCurrentMode !== 'ws-reverse' && typeof syncObModeVisibility === 'function') {
      syncObModeVisibility('ws-reverse', { animate: true });
    }
    if (typeof renderObPresets === 'function') renderObPresets();

    const env = r.env || {};
    if (envBox) {
      envBox.hidden = false;
      const nodeBadge = `✅ Node ${esc(env.nodeVersion || '22+')}（零 Python 依赖）`;
      const engineLabel = env.nativeEngine === 'dotnet-uia'
        ? 'Windows .NET UIA'
        : (env.nativeEngine === 'macos-ax' ? 'macOS 辅助功能' : '不受支持的系统');
      const engineBadge = env.nativeReady ? `✅ 原生驱动就绪 (${engineLabel})` : `⚠️ ${engineLabel} 未就绪`;
      const wxBadge = env.wechatRunning
        ? (env.wechatIs4x ? `⚠️ 检测到 ${esc(env.wechatProcess || '微信 4.x')}（不兼容）` : `✅ 已运行 ${esc(env.wechatProcess || '微信 3.9')}`)
        : '⚠️ 未检测到运行中的桌面微信（需 3.9.x）';
      let html = `<div><b>微信桥环境检测：</b>${nodeBadge} · ${engineBadge} · ${wxBadge}</div>`;
      html += '<div class="apple-fg-amber" style="margin-top:4px">版本与合规说明：仅支持 Windows 微信 3.9.x（及 macOS 微信）；微信 4.X 所有接入功能需注入/修改进程内存，违反腾讯用户协议，本插件不予支持。</div>';
      if (env.wechatIs4x) {
        html += '<div style="margin-top:4px;color:var(--err)">⚠️ 当前运行的是微信 4.X（Weixin.exe），4.X 所有接入功能需注入内存且违反腾讯用户协议，纯无障碍无法读取消息；请改用微信 3.9.x 或企业微信官方接口。</div>';
      } else if (r.platform === 'darwin') {
        html += '<div style="margin-top:4px;color:var(--muted)">macOS 提示：若无法读取或发送微信消息，请在「系统设置 → 隐私与安全性 → 辅助功能」中授权当前客户端/Node 进程。</div>';
      } else if (r.platform === 'win32') {
        html += '<div style="margin-top:4px;color:var(--ok)">开箱即用：登录微信 3.9.x 后先保存顶部「反向 WebSocket」连接，再点「▶ 后台无窗启动」（可将常用群拖成独立窗体实现不抢焦点的后台回复）。</div>';
      } else {
        html += '<div style="margin-top:4px;color:var(--err)">微信桌面桥接仅支持 Windows 与 macOS 桌面环境。</div>';
      }
      envBox.innerHTML = html;
    }
    if (msgEl) { msgEl.textContent = '✅ 已填入微信 3.9 原生桥启动参数（微信 4.X 需注入内存且违反腾讯用户协议，本插件不支持）'; msgEl.className = 'meta ok'; }
    showConsoleToast('已填入微信 3.9 本地桥参数');
  } catch (err) {
    if (msgEl) { msgEl.textContent = '❌ ' + (err?.message ?? err); msgEl.className = 'meta err'; }
  } finally {
    this.disabled = false;
  }
});

function renderWechatDualPanel(data, { fillForm = false } = {}) {
  const cfg = data?.config || {};
  const health = data?.health || {};
  const st = data?.status || {};
  const logs = Array.isArray(data?.logs) ? data.logs : [];

  const connBadge = document.getElementById('wxDualConnBadge');
  if (connBadge) {
    if (health.connected) {
      connBadge.textContent = `已在线 (${health.nickname || cfg.selfName || '微信'})`;
      connBadge.className = 'pill g';
    } else if (cfg.enabled) {
      connBadge.textContent = '等待微信桥连入';
      connBadge.className = 'pill y';
    } else {
      connBadge.textContent = '未连接';
      connBadge.className = 'pill';
    }
  }
  const wsUrlEl = document.getElementById('wxDualWsUrl');
  const nextWsUrl = String(health.wsUrl || cfg.wsUrl || '').trim();
  if (wsUrlEl && nextWsUrl) {
    wsUrlEl.textContent = nextWsUrl;
  }

  const procBadge = document.getElementById('wxDualProcBadge');
  if (procBadge) {
    if (st.running) {
      procBadge.textContent = `进程运行中 (PID ${st.pid || '?'})`;
      procBadge.className = 'pill g';
    } else if (st.lastError) {
      procBadge.textContent = '启动异常';
      procBadge.className = 'pill y';
    } else {
      procBadge.textContent = '未启动';
      procBadge.className = 'pill';
    }
  }

  const logBox = document.getElementById('wxDualLogs');
  if (logBox) {
    if (logs.length) {
      logBox.textContent = logs.map((l) => {
        const t = l.ts ? new Date(l.ts).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        return `[${t}][${l.stream || 'out'}] ${l.text}`;
      }).join('\n');
      logBox.scrollTop = logBox.scrollHeight;
    } else {
      logBox.textContent = '暂无微信并发通道日志（点击「▶ 一键启动微信通道」即可与 QQ 同时在线）。';
    }
  }

  if (fillForm || !wxDualFormLoaded) {
    wxDualFormLoaded = true;
    const autoEl = document.getElementById('wxDualAutoStart');
    if (autoEl) autoEl.checked = cfg.autoStart === true;
    const nameEl = document.getElementById('wxDualSelfName');
    if (nameEl && cfg.selfName !== undefined) nameEl.value = String(cfg.selfName || '');
    const watchEl = document.getElementById('wxDualWatch');
    if (watchEl && cfg.watch !== undefined) watchEl.value = String(cfg.watch || '');
    const ownerWxEl = document.getElementById('wxDualOwnerId');
    if (ownerWxEl && cfg.ownerWechatId !== undefined) ownerWxEl.value = String(cfg.ownerWechatId || '');
  }
}

async function loadWechatDualPanel({ fillForm = false, probeEnv = false } = {}) {
  try {
    const qs = probeEnv ? '?probeEnv=1' : '';
    const r = await api('/api/wechat/status' + qs);
    if (r?.ok) {
      renderWechatDualPanel(r, { fillForm });
      if (probeEnv && r.env) {
        const envBox = document.getElementById('wxDualEnvBox');
        const env = r.env;
        if (envBox) {
          envBox.hidden = false;
          const nodeBadge = `✅ Node ${esc(env.nodeVersion || '22+')}`;
          const engineLabel = env.nativeEngine === 'dotnet-uia'
            ? 'Windows .NET UIA'
            : (env.nativeEngine === 'macos-ax' ? 'macOS 辅助功能' : '不支持的系统');
          const engineBadge = env.nativeReady ? `✅ 原生驱动就绪 (${engineLabel})` : `⚠️ ${engineLabel} 未就绪`;
          const wxBadge = env.wechatRunning
            ? (env.wechatIs4x ? `⚠️ 检测到 ${esc(env.wechatProcess || '微信 4.x')}（不兼容）` : `✅ 已运行 ${esc(env.wechatProcess || '微信 3.9')}`)
            : '⚠️ 未检测到运行中的桌面微信（需 3.9.x）';
          envBox.innerHTML = `<div><b>微信并发通道检测：</b>${nodeBadge} · ${engineBadge} · ${wxBadge} · 独立网关 <code>${esc(r.health?.wsUrl || '')}</code></div>`;
        }
      }
    }
  } catch {}
}

async function saveWechatDualConfig({ silent = false } = {}) {
  const msgEl = document.getElementById('wxDualMsg');
  if (msgEl && !silent) { msgEl.textContent = '保存中…'; msgEl.className = 'meta'; }
  const payload = {
    enabled: true,
    autoStart: Boolean(document.getElementById('wxDualAutoStart')?.checked),
    selfName: document.getElementById('wxDualSelfName')?.value?.trim() || '微信哈基米',
    ownerWechatId: document.getElementById('wxDualOwnerId')?.value?.trim() || '',
    watch: document.getElementById('wxDualWatch')?.value?.trim() || '',
  };
  const r = await api('/api/wechat/config', 'POST', { config: payload });
  if (r?.ok) {
    renderWechatDualPanel(r, { fillForm: true });
    if (msgEl && !silent) {
      msgEl.textContent = '✅ 微信并发通道配置已保存（不覆盖 QQ 配置）';
      msgEl.className = 'meta ok';
    }
    if (!silent) showConsoleToast('已保存微信并发通道配置');
    return true;
  }
  if (msgEl) {
    msgEl.textContent = '❌ ' + (r?.error || '保存失败');
    msgEl.className = 'meta err';
  }
  return false;
}

async function runWechatDualAction(action, triggerBtn) {
  const msgEl = document.getElementById('wxDualMsg');
  if (triggerBtn) triggerBtn.disabled = true;
  if (msgEl) {
    const labelMap = { start: '正在启动微信并发通道…', stop: '正在停止微信并发通道…', restart: '正在重启微信并发通道…', clear_logs: '清理日志中…' };
    msgEl.textContent = labelMap[action] || '执行中…';
    msgEl.className = 'meta';
  }
  try {
    if (action === 'start' || action === 'restart') {
      await saveWechatDualConfig({ silent: true });
    }
    const r = await api('/api/wechat/action', 'POST', { action });
    if (r?.ok) {
      renderWechatDualPanel(r, { fillForm: false });
      const textMap = {
        start: '✅ 微信并发通道已在后台启动，可与 QQ 同时在线收发',
        stop: '⏹ 已停止微信并发通道（QQ 不受影响）',
        restart: '🔄 已重启微信并发通道',
        clear_logs: '🧹 已清空微信通道日志',
      };
      if (msgEl) { msgEl.textContent = textMap[action] || '✅ 已完成'; msgEl.className = 'meta ok'; }
      setTimeout(() => void loadWechatDualPanel({ fillForm: false }), 1500);
    } else if (msgEl) {
      msgEl.textContent = '❌ ' + (r?.error || '操作失败');
      msgEl.className = 'meta err';
    }
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

document.getElementById('wxDualSaveBtn')?.addEventListener('click', () => void saveWechatDualConfig());
document.getElementById('wxDualStartBtn')?.addEventListener('click', function () { void runWechatDualAction('start', this); });
document.getElementById('wxDualRestartBtn')?.addEventListener('click', function () { void runWechatDualAction('restart', this); });
document.getElementById('wxDualStopBtn')?.addEventListener('click', function () { void runWechatDualAction('stop', this); });
document.getElementById('wxDualRefreshBtn')?.addEventListener('click', () => void loadWechatDualPanel({ fillForm: false }));
document.getElementById('wxDualClearLogBtn')?.addEventListener('click', function () { void runWechatDualAction('clear_logs', this); });
document.getElementById('wxDualCopyWsBtn')?.addEventListener('click', async () => {
  const urlText = (document.getElementById('wxDualWsUrl')?.textContent || '').trim();
  if (!urlText) return;
  const ok = await copyTextWithFallback(urlText);
  if (ok) {
    showConsoleToast(`✅ 已复制微信反向 WS 接入地址：${urlText}`);
  } else {
    showConsoleToast('⚠️ 自动复制失败，请手动选中上方地址复制');
  }
});
document.getElementById('wxDualCheckEnvBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('wxDualMsg');
  if (msgEl) { msgEl.textContent = '正在检测本机微信环境…'; msgEl.className = 'meta'; }
  try {
    await loadWechatDualPanel({ fillForm: false, probeEnv: true });
    if (msgEl) { msgEl.textContent = '✅ 已完成本机微信并发环境检测'; msgEl.className = 'meta ok'; }
  } finally {
    this.disabled = false;
  }
});

  const __pub = { loadGenericChannelConfig, renderOneBotLauncher, loadOneBotLauncherPanel, saveGenericChannelConfig, saveOneBotLauncherConfig, runOneBotLauncherAction, renderWechatDualPanel, loadWechatDualPanel, saveWechatDualConfig, runWechatDualAction };
  const __live = [
    ['obLauncherFormLoaded', () => obLauncherFormLoaded, (v) => { obLauncherFormLoaded = v; }],
    ['wxDualFormLoaded', () => wxDualFormLoaded, (v) => { wxDualFormLoaded = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'services/onboarding-channels');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/onboarding-channels', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
