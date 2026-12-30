(function initView_slang_security(globalScope) {
  const __run = function (AYL) {
// 黑话词库完整 UI 与状态管理已迁入「世界的尽头」(views/features/world-end.js)，此处保留轻量兼容桩供安全与运维模块共存。
function syncSlangTabIndicator() {}
function setSlangTab() {}
function closeSlangModal() {
  document.getElementById('slangModalOverlay')?.classList?.remove('open');
}
function refreshSlang() {
  if (typeof globalScope.refreshWorldEnd === 'function') return globalScope.refreshWorldEnd();
  return Promise.resolve();
}
function loadSlangConfig() {
  return refreshSlang();
}

function loadSecurity() {
  api('/api/security').then(r => {
    document.getElementById('secInterceptNotify').checked = r.security?.interceptNotify !== false;
    const ownerNotifyEl = document.getElementById('secInterceptNotifyOwner');
    if (ownerNotifyEl) ownerNotifyEl.checked = r.security?.interceptNotifyOwner !== false;
    const polSel = document.getElementById('secNormalSessionPolicy');
    if (polSel) {
      polSel.value = r.security?.normalSessionPolicy === 'conservative' ? 'conservative' : 'permissive';
    }
    // state/ 的 ACL 是否收紧（Windows 上需要管理员权限，未提权时会失败）。
    // 明确警示 + 给出可复制的命令，而不是让用户以为已经安全。
    const warn = document.getElementById('stateDirWarn');
    const hardened = r.stateDir?.hardened;
    if (hardened === false) {
      document.getElementById('stateDirPath').textContent = r.stateDir?.path || 'state/';
      document.getElementById('stateDirCmd').textContent = r.stateDir?.manualCommand || '';
      warn.style.display = '';
    } else {
      warn.style.display = 'none';
    }
  }).catch(() => {});
}
document.getElementById('secSave').addEventListener('click', async () => {
  const polSel = document.getElementById('secNormalSessionPolicy');
  const ownerNotifyEl = document.getElementById('secInterceptNotifyOwner');
  const r = await api('/api/security', 'POST', {
    interceptNotify: document.getElementById('secInterceptNotify').checked,
    ...(ownerNotifyEl ? { interceptNotifyOwner: ownerNotifyEl.checked } : {}),
    ...(polSel ? { normalSessionPolicy: polSel.value } : {}),
  });
  const msg = document.getElementById('secMsg');
  msg.textContent = r.ok ? '✅ 已保存' : ('❌ ' + (r.error || '失败'));
  msg.className = r.ok ? 'meta ok' : 'meta err';
  if (r.ok) loadSecurity();
});
document.getElementById('stateDirReharden').addEventListener('click', async () => {
  const msg = document.getElementById('stateDirMsg');
  msg.textContent = '检测中…';
  const r = await api('/api/security', 'POST', { rehardenStateDir: true });
  msg.textContent = r.hardened === true ? '✅ 权限已收紧' : '❌ 仍未收紧（改 ACL 需要管理员权限；请按上面两种做法之一操作后复检）';
  msg.className = r.hardened === true ? 'meta ok' : 'meta err';
  loadSecurity();
});

async function changeConsoleToken(generate) {
  const input = document.getElementById('consoleTokenInput');
  const msg = document.getElementById('consoleTokenMsg');
  const token = generate ? '' : input.value.trim();
  if (!generate && token && token.length < 16) {
    msg.textContent = '❌ 令牌至少需要 16 位';
    msg.className = 'meta err';
    return;
  }
  const r = await api('/api/console/token', 'POST', { token });
  if (!r.ok) {
    msg.textContent = '❌ ' + (r.error || '修改失败');
    msg.className = 'meta err';
    return;
  }
  // 保存到安全存储，当前页面继续使用新令牌并同步 401 登录页缓存键
  safeStorageSet('consoleToken', r.token);
  safeStorageSet('qq_bridge_console_token', r.token);
  input.value = r.token;
  msg.textContent = r.generated ? '已生成随机令牌，当前页面已自动使用。可点击显示后复制。' : '已保存新令牌';
  msg.className = 'meta ok';
  if (typeof reconnectLiveStreamNow === 'function') reconnectLiveStreamNow();
}
document.getElementById('consoleTokenSave').addEventListener('click', () => changeConsoleToken(false));
document.getElementById('consoleTokenRandom').addEventListener('click', () => changeConsoleToken(true));

function renderRemoteTaskStatus(cfg, st) {
  const badge = document.getElementById('rtStatusBadge');
  const bodyWrap = document.getElementById('rtConfigBody');
  const listEl = document.getElementById('rtTaskList');
  const prewarmBtn = document.getElementById('rtPrewarmBtn');
  if (!badge || !listEl) return;

  const enabled = cfg?.enabled === true;
  if (bodyWrap) bodyWrap.style.opacity = enabled ? '1' : '0.62';
  if (prewarmBtn) prewarmBtn.disabled = !enabled;

  const readyModels = Array.isArray(st?.standbyModelsReady) ? st.standbyModelsReady : [];
  const tasks = Array.isArray(st?.tasks) ? st.tasks : [];
  const pendingDecs = Array.isArray(st?.pendingDecisions) ? st.pendingDecisions : [];
  const runningCnt = tasks.filter((t) => t && t.status === 'running').length;

  if (!enabled) {
    badge.textContent = '物理已断电 · MCP 已卸载';
    badge.className = 'pill b';
  } else if (runningCnt > 0) {
    badge.textContent = `运行中 ${runningCnt} · 待拍板 ${pendingDecs.length}`;
    badge.className = 'pill g';
  } else {
    badge.textContent = readyModels.length > 0
      ? `已开启 · 预热池就绪 (${readyModels.join(',')})`
      : `已开启 · 默认 ${cfg?.model || 'pro'}`;
    badge.className = 'pill g';
  }

  if (!enabled && tasks.length === 0) {
    listEl.textContent = '当前处于物理关闭状态（入站 /agy · #agy 不拦截，备用池 0 占用，qq_remote_task 工具已从 MCP 卸载）。';
    return;
  }
  if (tasks.length === 0) {
    listEl.textContent = `暂无近期远程任务记录。主人在 QQ 发「/agy 任务」${cfg?.allowWechat ? '或在微信发「#agy 任务」' : ''}即可派单。`;
    return;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const rowsHtml = tasks.slice(0, 8).map((t) => {
    const taintHtml = t.tainted
      ? `<span class="pill y" style="font-size:11px;padding:1px 6px" title="${esc((t.taintReasons || []).join(', '))}">污染保护 (${esc((t.taintReasons || []).slice(0, 2).join(','))})</span>`
      : '<span class="meta">纯净私聊</span>';
    const stPill = t.status === 'running'
      ? '<span class="pill b" style="font-size:11px;padding:1px 6px">执行中</span>'
      : (t.status === 'completed'
        ? '<span class="pill g" style="font-size:11px;padding:1px 6px">已完成</span>'
        : (t.status === 'cancelled'
          ? '<span class="pill" style="font-size:11px;padding:1px 6px">已中止</span>'
          : '<span class="pill r" style="font-size:11px;padding:1px 6px">失败</span>'));
    const stopBtn = t.status === 'running'
      ? ` <button type="button" class="small is-subtle-danger" data-rt-cancel="${esc(t.taskId)}" style="padding:1px 7px;font-size:11.5px">中止</button>`
      : '';
    return `<div class="rt-task-row">`
      + `<span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap"><b>${esc(t.taskId)}</b> <span class="meta">[${esc(t.model)}]</span> <code>${esc(t.originKey)}</code> ${stPill} ${taintHtml}</span>`
      + `<span>预热:${esc(t.standbySource || '—')}${stopBtn}</span>`
      + `</div>`;
  }).join('');
  listEl.innerHTML = rowsHtml;

  listEl.querySelectorAll('[data-rt-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tid = btn.getAttribute('data-rt-cancel');
      if (!tid) return;
      btn.disabled = true;
      const r = await api('/api/remote-task/cancel', 'POST', { taskId: tid });
      const msg = document.getElementById('rtSaveMsg');
      if (msg) {
        msg.textContent = r.ok ? `已中止 ${tid}` : (r.error || '中止失败');
        msg.className = r.ok ? 'meta ok' : 'meta err';
      }
      void loadRemoteTaskPanel({ fillForm: false });
    });
  });
}

async function loadRemoteTaskPanel({ fillForm = true } = {}) {
  const enabledEl = document.getElementById('rtEnabled');
  if (!enabledEl) return;
  try {
    const r = await api('/api/remote-task/config');
    if (!r || !r.ok) return;
    const cfg = r.config || {};
    if (fillForm) {
      enabledEl.checked = cfg.enabled === true;
      const modelEl = document.getElementById('rtModel');
      if (modelEl) modelEl.value = ['pro', 'flash', 'flash_lite'].includes(cfg.model) ? cfg.model : 'pro';
      const extraEl = document.getElementById('rtExtraAllowedIds');
      if (extraEl) extraEl.value = cfg.extraAllowedIds || '';
      const ackEl = document.getElementById('rtAckText');
      if (ackEl) ackEl.value = cfg.ackText || '';
      const wxEl = document.getElementById('rtAllowWechat');
      if (wxEl) wxEl.checked = cfg.allowWechat === true;
      const streamEl = document.getElementById('rtStreamFirstBubble');
      if (streamEl) streamEl.checked = cfg.streamFirstBubble !== false;
      const prewarmEl = document.getElementById('rtBootPrewarm');
      if (prewarmEl) prewarmEl.checked = cfg.bootPrewarm !== false;
    }
    renderRemoteTaskStatus(cfg, r.status || {});
  } catch {}
}
window.loadRemoteTaskPanel = loadRemoteTaskPanel;

async function saveRemoteTaskConfig({ fromToggle = false } = {}) {
  const enabledEl = document.getElementById('rtEnabled');
  if (!enabledEl) return;
  const msg = document.getElementById('rtSaveMsg');
  if (msg) {
    msg.textContent = fromToggle
      ? (enabledEl.checked ? '正在开启并热挂载 MCP…' : '正在物理断电并卸载 MCP…')
      : '保存中…';
    msg.className = 'meta';
  }
  const payload = {
    enabled: enabledEl.checked,
    model: document.getElementById('rtModel')?.value || 'pro',
    extraAllowedIds: (document.getElementById('rtExtraAllowedIds')?.value || '').trim(),
    ackText: (document.getElementById('rtAckText')?.value || '').trim(),
    allowWechat: document.getElementById('rtAllowWechat')?.checked === true,
    streamFirstBubble: document.getElementById('rtStreamFirstBubble')?.checked !== false,
    bootPrewarm: document.getElementById('rtBootPrewarm')?.checked !== false,
  };
  const r = await api('/api/remote-task/config', 'POST', payload);
  if (msg) {
    if (r.ok) {
      msg.textContent = r.config?.enabled
        ? `✅ 已开启远程派活${r.mcpRefreshed ? '（客户端 MCP 已热挂载）' : ''}`
        : `✅ 已物理关闭并断电清理${r.mcpRefreshed ? '（客户端 MCP 已热卸载）' : ''}`;
      msg.className = 'meta ok';
    } else {
      msg.textContent = '❌ ' + (r.error || '保存失败');
      msg.className = 'meta err';
    }
  }
  if (r.ok) {
    renderRemoteTaskStatus(r.config, r.status || {});
  }
}

document.getElementById('rtEnabled')?.addEventListener('change', () => {
  void saveRemoteTaskConfig({ fromToggle: true });
});
document.getElementById('rtSaveBtn')?.addEventListener('click', () => {
  void saveRemoteTaskConfig({ fromToggle: false });
});
document.getElementById('rtRefreshBtn')?.addEventListener('click', () => {
  void loadRemoteTaskPanel({ fillForm: false });
});
document.getElementById('rtPrewarmBtn')?.addEventListener('click', async () => {
  const msg = document.getElementById('rtSaveMsg');
  if (msg) { msg.textContent = '正在预热备用任务会话…'; msg.className = 'meta'; }
  const model = document.getElementById('rtModel')?.value || 'pro';
  const r = await api('/api/remote-task/prewarm', 'POST', { model });
  if (msg) {
    msg.textContent = r.ok ? `🔥 预热就绪 (${r.cascadeId?.slice(0, 12) || model})` : ('⚠️ ' + (r.error || '未检测到运行中的桌面客户端 LS'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  }
  void loadRemoteTaskPanel({ fillForm: false });
});

let __jrCachedItems = [];
let __jrCachedConfig = null;

function formatJrTime(ms) {
  const n = Number(ms) || 0;
  if (!n) return '—';
  try {
    return new Date(n).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '—';
  }
}

function renderJoinRequestsBadge(cfg, counts = {}) {
  const badge = document.getElementById('jrStatusBadge');
  const bodyWrap = document.getElementById('jrConfigBody');
  const syncBtn = document.getElementById('jrSyncBtn');
  if (!badge) return;
  const enabled = cfg?.enabled === true;
  if (bodyWrap) bodyWrap.style.opacity = enabled ? '1' : '0.64';
  if (syncBtn) syncBtn.disabled = !enabled;
  const pendingCnt = Number(counts?.pending) || 0;
  if (!enabled) {
    badge.textContent = '物理已断电 · 0 拦截';
    badge.className = 'pill b';
  } else if (pendingCnt > 0) {
    badge.textContent = `待审批 ${pendingCnt} 条`;
    badge.className = 'pill r';
  } else {
    badge.textContent = `监听就绪 · 已处理 ${(Number(counts?.approved) || 0) + (Number(counts?.rejected) || 0)}`;
    badge.className = 'pill g';
  }
}

function renderJoinRequestsTable(items = [], enabled = false) {
  const box = document.getElementById('jrListContainer');
  if (!box) return;
  __jrCachedItems = Array.isArray(items) ? items : [];
  if (!enabled && __jrCachedItems.length === 0) {
    box.textContent = '当前处于物理关闭状态（OneBot request 事件零拦截，无后台轮询开销）。';
    return;
  }
  if (__jrCachedItems.length === 0) {
    box.textContent = '当前筛选条件下暂无入群 / 邀群 / 好友验证申请。';
    return;
  }
  const kindMap = {
    group_add: ['加群', 'pill b'],
    group_invite: ['邀群', 'pill'],
    friend_add: ['好友', 'pill g'],
  };
  const statusMap = {
    pending: ['待审批', 'pill b'],
    processing: ['处理中', 'pill'],
    approved: ['已同意', 'pill g'],
    rejected: ['已拒绝', 'pill r'],
    failed: ['失败可重试', 'pill r'],
    expired: ['已失效', 'pill'],
  };
  const srcLabel = {
    auto_rule: '规则自动',
    console: '控制台',
    console_batch: '控制台批量',
    owner_cmd: '私聊指令',
    external: '手机端收敛',
    sync: '离线同步',
  };
  const rowsHtml = __jrCachedItems.map((it) => {
    const [kText, kCls] = kindMap[it.reqKind] || [it.reqKind, 'pill'];
    const [sText, sCls] = statusMap[it.status] || [it.status, 'pill'];
    const targetLabel = it.reqKind === 'friend_add'
      ? '添加机器人为好友'
      : `${it.groupName ? `${esc(it.groupName)} ` : ''}(${esc(it.groupId || '—')})`;
    const qqLvl = it.qqLevel ?? it.userLevel;
    const lvlBadge = Number(qqLvl) > 0 ? ` <span class="meta">Lv.${Number(qqLvl)}</span>` : '';
    const invId = it.invitorId || it.inviterId || '';
    const inviterLine = invId ? `<div class="meta">邀请人: <code>${esc(invId)}</code></div>` : '';
    const detailNote = it.rejectReason || it.friendRemark || it.errorMsg || '';
    const decInfo = (it.decisionSource || detailNote)
      ? `<div class="meta">${esc(srcLabel[it.decisionSource] || it.decisionSource || '')}${detailNote ? `${it.decisionSource ? ' · ' : ''}${esc(detailNote)}` : ''}</div>`
      : '';
    const actBtns = (it.status === 'pending' || it.status === 'failed')
      ? `<div class="row" style="gap:5px;flex-wrap:nowrap">`
        + `<button type="button" class="small primary" data-jr-approve="${Number(it.id)}" ${enabled ? '' : 'disabled'}>同意</button>`
        + `<button type="button" class="small is-subtle-danger" data-jr-reject="${Number(it.id)}" ${enabled ? '' : 'disabled'}>拒绝</button>`
        + `</div>`
      : '<span class="meta">—</span>';
    return `<tr>`
      + `<td style="white-space:nowrap"><b>#${esc(it.shortCode || `J${it.id}`)}</b><div class="meta">${esc(formatJrTime(it.createdAt))}</div></td>`
      + `<td style="white-space:nowrap"><span class="${kCls}">${esc(kText)}</span></td>`
      + `<td><b>${esc(it.userName || it.nickname || it.userId)}</b>${lvlBadge}<div class="meta"><code>${esc(it.userId)}</code></div>${inviterLine}</td>`
      + `<td>${targetLabel}</td>`
      + `<td style="max-width:280px;white-space:pre-wrap;word-break:break-word">${it.comment ? esc(it.comment) : '<span class="meta">（无验证留言）</span>'}</td>`
      + `<td style="white-space:nowrap"><span class="${sCls}">${esc(sText)}</span>${decInfo}</td>`
      + `<td style="white-space:nowrap">${actBtns}</td>`
      + `</tr>`;
  }).join('');

  box.innerHTML = `<table class="table"><thead><tr><th>编号 / 时间</th><th>类型</th><th>申请人</th><th>目标群 / 好友</th><th>验证留言（纯文本隔离）</th><th>状态</th><th>操作</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;

  box.querySelectorAll('[data-jr-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-jr-approve'));
      if (!id) return;
      btn.disabled = true;
      const r = await api('/api/join-requests/decide', 'POST', { id, approve: true });
      const msg = document.getElementById('jrSaveMsg');
      if (msg) {
        msg.textContent = r.ok ? `✅ 已同意 #J${id}` : ('⚠️ ' + (r.error || '操作失败'));
        msg.className = r.ok ? 'meta ok' : 'meta err';
      }
      void loadJoinRequestsList();
    });
  });

  box.querySelectorAll('[data-jr-reject]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-jr-reject'));
      if (!id) return;
      const defReason = document.getElementById('jrDefaultRejectReason')?.value?.trim() || '';
      btn.disabled = true;
      const r = await api('/api/join-requests/decide', 'POST', { id, approve: false, reason: defReason });
      const msg = document.getElementById('jrSaveMsg');
      if (msg) {
        msg.textContent = r.ok ? `❌ 已拒绝 #J${id}` : ('⚠️ ' + (r.error || '操作失败'));
        msg.className = r.ok ? 'meta ok' : 'meta err';
      }
      void loadJoinRequestsList();
    });
  });
}

async function loadJoinRequestsList() {
  if (!document.getElementById('jrListContainer')) return;
  try {
    const qs = new URLSearchParams({ limit: '50' });
    const st = document.getElementById('jrFilterStatus')?.value ?? 'pending';
    const kd = document.getElementById('jrFilterKind')?.value ?? '';
    const q = document.getElementById('jrFilterSearch')?.value?.trim() ?? '';
    if (st) qs.set('status', st);
    if (kd) qs.set('reqKind', kd);
    if (q) qs.set('q', q);
    const r = await api('/api/join-requests/list?' + qs.toString());
    if (!r || !r.ok) return;
    renderJoinRequestsBadge(__jrCachedConfig || { enabled: r.enabled }, r.counts || {});
    renderJoinRequestsTable(r.items || [], Boolean(r.enabled));
  } catch {}
}

async function loadJoinRequestsPanel({ fillForm = true } = {}) {
  const enabledEl = document.getElementById('jrEnabled');
  if (!enabledEl) return;
  try {
    const r = await api('/api/join-requests/config');
    if (r && r.ok) {
      const cfg = r.config || {};
      __jrCachedConfig = cfg;
      if (fillForm) {
        enabledEl.checked = cfg.enabled === true;
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('jrGroupMode', cfg.groupMode || 'manual');
        setVal('jrInviteMode', cfg.inviteMode || 'manual');
        setVal('jrFriendMode', cfg.friendMode || 'manual');
        setVal('jrMinQqLevel', String(cfg.minQqLevel ?? 0));
        setVal('jrApproveKeywords', Array.isArray(cfg.approveKeywords) ? cfg.approveKeywords.join(', ') : '');
        setVal('jrRejectKeywords', Array.isArray(cfg.rejectKeywords) ? cfg.rejectKeywords.join(', ') : '');
        setVal('jrDefaultRejectReason', cfg.defaultRejectReason || '');
        setVal('jrFriendRemarkTemplate', cfg.friendRemarkTemplate || '');
        const notifyEl = document.getElementById('jrNotifyOwner');
        if (notifyEl) notifyEl.checked = cfg.notifyOwnerDm !== false;
        const syncEl = document.getElementById('jrSyncOnConnect');
        if (syncEl) syncEl.checked = cfg.syncOnConnect !== false;
      }
      renderJoinRequestsBadge(cfg, r.counts || {});
    }
    await loadJoinRequestsList();
  } catch {}
}
window.loadJoinRequestsPanel = loadJoinRequestsPanel;

async function saveJoinRequestsConfig({ fromToggle = false } = {}) {
  const enabledEl = document.getElementById('jrEnabled');
  if (!enabledEl) return;
  const msg = document.getElementById('jrSaveMsg');
  if (msg) {
    msg.textContent = fromToggle ? (enabledEl.checked ? '正在开启审批监控…' : '正在物理关闭审批监控…') : '保存中…';
    msg.className = 'meta';
  }
  const splitKw = (id) => (document.getElementById(id)?.value || '')
    .split(/[,，\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const payload = {
    enabled: enabledEl.checked,
    groupMode: document.getElementById('jrGroupMode')?.value || 'manual',
    inviteMode: document.getElementById('jrInviteMode')?.value || 'manual',
    friendMode: document.getElementById('jrFriendMode')?.value || 'manual',
    minQqLevel: Math.max(0, Number(document.getElementById('jrMinQqLevel')?.value) || 0),
    approveKeywords: splitKw('jrApproveKeywords'),
    rejectKeywords: splitKw('jrRejectKeywords'),
    defaultRejectReason: (document.getElementById('jrDefaultRejectReason')?.value || '').trim(),
    friendRemarkTemplate: (document.getElementById('jrFriendRemarkTemplate')?.value || '').trim(),
    notifyOwnerDm: document.getElementById('jrNotifyOwner')?.checked !== false,
    syncOnConnect: document.getElementById('jrSyncOnConnect')?.checked !== false,
  };
  const r = await api('/api/join-requests/config', 'POST', payload);
  if (msg) {
    msg.textContent = r.ok
      ? (r.config?.enabled ? '✅ 已开启入群与好友审批监控' : '✅ 已物理关闭入群与好友审批监控')
      : ('❌ ' + (r.error || '保存失败'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  }
  if (r.ok) {
    __jrCachedConfig = r.config;
    renderJoinRequestsBadge(r.config, r.counts || {});
    void loadJoinRequestsList();
  }
}

document.getElementById('jrEnabled')?.addEventListener('change', () => {
  void saveJoinRequestsConfig({ fromToggle: true });
});
document.getElementById('jrSaveBtn')?.addEventListener('click', () => {
  void saveJoinRequestsConfig({ fromToggle: false });
});
document.getElementById('jrRefreshBtn')?.addEventListener('click', () => {
  void loadJoinRequestsList();
});
document.getElementById('jrSyncBtn')?.addEventListener('click', async () => {
  const msg = document.getElementById('jrSaveMsg');
  if (msg) { msg.textContent = '正在向 OneBot 拉取离线系统申请…'; msg.className = 'meta'; }
  const r = await api('/api/join-requests/sync', 'POST', {});
  if (msg) {
    msg.textContent = r.ok
      ? `🔄 对账完成：拉取 ${r.pulled ?? 0} 条，新增入库 ${r.added ?? 0} 条`
      : ('⚠️ ' + (r.error || '同步失败'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  }
  void loadJoinRequestsList();
});
document.getElementById('jrFilterStatus')?.addEventListener('change', () => void loadJoinRequestsList());
document.getElementById('jrFilterKind')?.addEventListener('change', () => void loadJoinRequestsList());
document.getElementById('jrFilterSearch')?.addEventListener('input', () => void loadJoinRequestsList());
document.getElementById('jrBatchApproveBtn')?.addEventListener('click', async () => {
  const pendingIds = __jrCachedItems.filter((it) => it.status === 'pending').map((it) => it.id);
  if (!pendingIds.length) { uiAlert('当前列表中没有待审批的申请'); return; }
  if (!(await uiConfirm(`确定批量同意当前列表中的 ${pendingIds.length} 条待审申请吗？`))) return;
  const r = await api('/api/join-requests/batch', 'POST', { ids: pendingIds, approve: true });
  const msg = document.getElementById('jrSaveMsg');
  if (msg) {
    msg.textContent = r.ok ? `✅ 批量同意完成：成功 ${r.succeeded}/${r.total}` : ('❌ ' + (r.error || '批量操作失败'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  }
  void loadJoinRequestsList();
});
document.getElementById('jrBatchRejectBtn')?.addEventListener('click', async () => {
  const pendingIds = __jrCachedItems.filter((it) => it.status === 'pending').map((it) => it.id);
  if (!pendingIds.length) { uiAlert('当前列表中没有待审批的申请'); return; }
  if (!(await uiConfirm(`确定批量拒绝当前列表中的 ${pendingIds.length} 条待审申请吗？`))) return;
  const defReason = document.getElementById('jrDefaultRejectReason')?.value?.trim() || '';
  const r = await api('/api/join-requests/batch', 'POST', { ids: pendingIds, approve: false, reason: defReason });
  const msg = document.getElementById('jrSaveMsg');
  if (msg) {
    msg.textContent = r.ok ? `❌ 批量拒绝完成：成功 ${r.succeeded}/${r.total}` : ('❌ ' + (r.error || '批量操作失败'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  }
  void loadJoinRequestsList();
});
document.getElementById('jrClearHandledBtn')?.addEventListener('click', async () => {
  const r = await api('/api/join-requests/clear', 'POST', { beforeDays: 0 });
  const msg = document.getElementById('jrSaveMsg');
  if (msg && r.ok) {
    msg.textContent = `🧹 已清理 ${r.deleted ?? 0} 条已处理历史记录`;
    msg.className = 'meta ok';
  }
  void loadJoinRequestsList();
});

  const __pub = { syncSlangTabIndicator, setSlangTab, refreshSlang, closeSlangModal, loadSlangConfig, loadSecurity, loadRemoteTaskPanel, loadJoinRequestsPanel };
  if (AYL) {
    AYL.exportGlobal(__pub, 'slang-security');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('slang-security', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
