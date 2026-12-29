(function initView_features_sessions_extras(globalScope) {
  const __run = function (AYL) {
async function saveRoleEditorForm({ applyAfterSave = false } = {}) {
  const name = document.getElementById('newRoleName').value.trim();
  const content = document.getElementById('newRoleContent').value.trim();
  if (!name) { setRoleMsg('请先填人格名', false); return; }
  const editing = roleEditorState.mode === 'edit';
  const exists = roleCache.some((role) => role.name === name);
  if (editing && roleEditorState.name !== name) {
    const renamed = await api('/api/roles/rename', 'POST', { from: roleEditorState.name, to: name });
    if (!renamed.ok) { setRoleMsg('❌ ' + (renamed.error || '重命名失败'), false); return; }
  }
  const endpoint = editing || exists ? '/api/roles/update' : '/api/roles/create';
  const r = await api(endpoint, 'POST', { name, content });
  if (!r.ok) {
    setRoleMsg('❌ ' + (r.error || '保存失败'), false);
    showConsoleToast('❌ ' + (r.error || '保存失败'));
    return;
  }
  roleEditorState = { mode: 'edit', name };
  updateRoleEditorWarnings();
  if ((r.warnings || []).length) {
    const warnEl = document.getElementById('roleEditorWarnings');
    if (warnEl && !warnEl.textContent) warnEl.textContent = '⚠️ ' + r.warnings.join('；');
  }
  if (applyAfterSave) {
    await applyActiveRole(name);
    setRoleMsg(`✅ 已保存并启用「${name}」`, true);
  } else {
    setRoleMsg(`✅ 已保存「${name}」`, true);
    showConsoleToast(`✅ 已保存人格「${name}」`);
    await refreshRoles();
  }
  if (typeof loadRoleSnapshots === 'function') void loadRoleSnapshots(name);
}

document.getElementById('roleCreate').addEventListener('click', () => saveRoleEditorForm({ applyAfterSave: false }));
document.getElementById('roleSaveAndApply').addEventListener('click', () => saveRoleEditorForm({ applyAfterSave: true }));
document.getElementById('roleDuplicate').addEventListener('click', async () => {
  const source = document.getElementById('newRoleName').value.trim();
  const content = document.getElementById('newRoleContent').value.trim();
  const rawTarget = await uiPrompt('把当前内容另存为新的人格，请输入名称：', source ? source + '-副本' : '');
  const target = (rawTarget || '').trim();
  if (!target) return;
  const r = await api('/api/roles/create', 'POST', { name: target, content });
  if (!r.ok) { setRoleMsg('❌ ' + (r.error || '另存失败'), false); return; }
  document.getElementById('newRoleName').value = target;
  roleEditorState = { mode: 'edit', name: target };
  renderRoleEditor();
  setRoleMsg(`✅ 已另存为「${target}」`, true);
  showConsoleToast(`✅ 已另存为「${target}」`);
  refreshRoles();
});
document.getElementById('roleDelete').addEventListener('click', async () => {
  const name = document.getElementById('newRoleName').value.trim();
  if (!name) { setRoleMsg('请先选择或填写要删除的人格名', false); return; }
  if (!(await uiConfirm(`确定删除人格「${name}」？该操作不可撤销（roles/${name}.md）。`))) return;
  const r = await api('/api/roles/delete', 'POST', { name });
  if (!r.ok) { setRoleMsg('❌ ' + (r.error || '删除失败'), false); return; }
  resetRoleForm();
  const msg = r.clearedCurrent ? `已删除「${name}」，并停用了该人格` : `已删除「${name}」`;
  setRoleMsg(msg, true);
  showConsoleToast(msg);
  refreshRoles();
  refresh();
});
document.getElementById('roleFormReset').addEventListener('click', () => resetRoleForm());
document.getElementById('newRoleContent').addEventListener('input', updateRoleEditorWarnings);
document.getElementById('newRoleContent').addEventListener('scroll', syncRoleEditorBackdropScroll);

// ── 仿真提示词 ──────────────────────────────────────────────────────────────
document.getElementById('simPromptEdit').addEventListener('click', () => {
  setSimEditing(true);
  setSimMsg('编辑中：改完点「保存沙箱提示词」。保存前会自动备份到 state/preset-backups/。');
});
document.getElementById('simPromptCancel').addEventListener('click', () => {
  document.getElementById('simPromptText').value = simPromptOriginal;
  setSimEditing(false);
  setSimMsg('已放弃修改');
});
document.getElementById('simPromptPreset').addEventListener('change', async () => {
  await refreshSimPrompt();
  if (typeof window.animateSubPanel === 'function') {
    window.animateSubPanel(document.getElementById('simPromptText'));
  }
});
document.getElementById('simPromptSave').addEventListener('click', async () => {
  const content = document.getElementById('simPromptText').value;
  if (!(await uiConfirm('确定保存猫猫沙箱提示词（cat-workspace/AGENTS.md）？保存前会自动备份原文件，下一轮对话即生效。'))) return;
  setSimMsg('保存中…');
  const r = await api('/api/preset/sim-prompt', 'POST', { preset: simPromptPreset, content });
  if (!r.ok) { setSimMsg('❌ ' + (r.error || '保存失败'), false); return; }
  if (r.unchanged) {
    simPromptOriginal = content;
    setSimEditing(false);
    setSimMsg('内容没有变化，未重复写入文件', true);
    return;
  }
  simPromptOriginal = content;
  setSimEditing(false);
  setSimMsg('✅ 已保存猫猫沙箱提示词（下一轮生效）', true);
  showConsoleToast('✅ 沙箱提示词已保存');
  document.getElementById('simPromptWarnings').textContent = (r.warnings || []).length ? '⚠️ ' + r.warnings.join('；') : '';
  document.getElementById('simPromptStatus').textContent = `${r.status?.label || simPromptPreset} · ${content.length} 字符 · 已保存`;
});
document.getElementById('simPromptRestore').addEventListener('click', async () => {
  if (!(await uiConfirm('确定还原到上一次保存前的备份？当前改动会先自动备份。'))) return;
  const r = await api('/api/preset/sim-prompt/restore', 'POST', { preset: simPromptPreset });
  if (!r.ok) { setSimMsg('❌ ' + (r.error || '还原失败'), false); return; }
  setSimMsg(`✅ 已还原（${r.restoredFrom}）`, true);
  showConsoleToast('✅ 已还原上次备份');
  refreshSimPrompt();
});

// ── 人格注入上限 ────────────────────────────────────────────────────────────
document.getElementById('roleInjectMaxSave').addEventListener('click', async () => {
  const msg = document.getElementById('roleInjectMaxMsg');
  const value = Number(document.getElementById('roleInjectMax').value);
  if (!Number.isFinite(value) || value < 1000 || value > 20000) { msg.textContent = '请输入 1000~20000 之间的整数'; msg.className = 'meta err'; return; }
  const r = await api('/api/roles/limit', 'POST', { maxInjectChars: value });
  msg.textContent = r.ok ? `✅ 已设为 ${r.maxInjectChars} 字符，下一条消息生效` : ('❌ ' + (r.error || '保存失败'));
  msg.className = r.ok ? 'meta ok' : 'meta err';
  if (r.ok) {
    roleInjectMax = r.maxInjectChars;
    updateRoleEditorWarnings();
    refreshRoles();
  }
});

// ── 模型与思考强度保存 / 刷新 ───────────────────────────────────────────────
document.getElementById('dshModelRefresh').addEventListener('click', async function () {
  const msg = document.getElementById('dshEffortMsg');
  this.disabled = true;
  msg.textContent = '正在刷新模型列表…';
  msg.className = 'meta';
  try {
    const r = await refreshDshModel(true);
    if (typeof window.staggerRevealCards === 'function') {
      window.staggerRevealCards(
        document.querySelectorAll('#msModelGrid .ms-model-card, #msEffortTrack'),
        { baseDelay: 0, stepMs: 36, maxDelay: 380 }
      );
    }
    if (r && typeof showConsoleToast === 'function') {
      showConsoleToast(`已刷新模型列表（共 ${(r.models || []).length} 个）`);
    }
  } finally {
    this.disabled = false;
  }
});
let __msAutoSaveTimer = 0;
let __msSaveSeq = 0;
async function saveModelAndEffortNow() {
  const saveBtn = document.getElementById('dshEffortSave');
  const modelSel = document.getElementById('dshModelSelect');
  const model = modelSel ? modelSel.value.trim() : '';
  const effort = document.getElementById('dshEffortSelect')?.value || 'medium';
  const msg = document.getElementById('dshEffortMsg');
  const scopeKey = typeof msSelectedScopeKey === 'string' ? msSelectedScopeKey.trim() : '';
  const seq = ++__msSaveSeq;
  if (saveBtn) saveBtn.disabled = true;
  if (msg) {
    msg.textContent = '自动保存中…';
    msg.className = 'meta';
  }
  try {
    if (scopeKey && typeof saveSessionModelOverride === 'function') {
      const r = await saveSessionModelOverride(scopeKey, { model, effort });
      if (seq !== __msSaveSeq) return;
      const savedModel = r.model || model || '-';
      const savedEffort = r.reasoningEffort === 'none' ? '不指定（跟随模型）' : (r.reasoningEffort || effort);
      const info = typeof resolveChatTargetMetaInfo === 'function' ? resolveChatTargetMetaInfo(scopeKey) : { displayName: scopeKey };
      if (msg) {
        msg.textContent = `已自动保存 · 「${info.displayName}」${savedModel} (${savedEffort})`;
        msg.className = 'meta ok';
      }
      if (typeof showConsoleToast === 'function') showConsoleToast(`已为 ${info.displayName} 切换为 ${savedModel}`);
      await refreshDshModel(false, { keepMsg: true });
      pulseElementClass(document.getElementById('dshModelText'), 'is-ms-chip-pulse', 600);
      pulseElementClass(document.getElementById('msActiveEffortChip'), 'is-ms-chip-pulse', 600);
      if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
      refresh();
      return;
    }

    const payload = { reasoningEffort: effort };
    if (model) payload.model = model;
    const r = await api('/api/engine/model', 'POST', payload);
    if (seq !== __msSaveSeq) return;
    const savedModel = r.model || model || '-';
    const savedEffort = r.reasoningEffort === 'none' ? '不指定（跟随模型）' : (r.reasoningEffort || effort);
    if (r.ok) {
      if (msg) {
        msg.textContent = '已自动保存 · 下一条消息生效';
        msg.className = 'meta ok';
      }
      updateLiveModelChip(savedModel, r.reasoningEffort || effort);
      if (typeof showConsoleToast === 'function') showConsoleToast(`全局模型已自动保存为 ${savedModel}`);
      await refreshDshModel(false, { keepMsg: true });
      pulseElementClass(document.getElementById('dshModelText'), 'is-ms-chip-pulse', 600);
      pulseElementClass(document.getElementById('msActiveEffortChip'), 'is-ms-chip-pulse', 600);
      if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
      refresh();
    } else if (msg) {
      msg.textContent = '保存失败：' + (r.error || '未知错误');
      msg.className = 'meta err';
    }
  } catch (error) {
    if (seq === __msSaveSeq && msg) {
      msg.textContent = '保存失败：' + (error?.message ?? error);
      msg.className = 'meta err';
    }
  } finally {
    if (seq === __msSaveSeq && saveBtn) saveBtn.disabled = false;
  }
}
window.autoSaveModelSelection = function autoSaveModelSelection({ delayMs = 160 } = {}) {
  if (__msAutoSaveTimer) clearTimeout(__msAutoSaveTimer);
  const msg = document.getElementById('dshEffortMsg');
  if (msg) {
    msg.textContent = '即将自动保存…';
    msg.className = 'meta';
  }
  __msAutoSaveTimer = setTimeout(() => {
    __msAutoSaveTimer = 0;
    void saveModelAndEffortNow();
  }, Math.max(0, Number(delayMs) || 0));
};
document.getElementById('dshEffortSave')?.addEventListener('click', () => {
  if (__msAutoSaveTimer) { clearTimeout(__msAutoSaveTimer); __msAutoSaveTimer = 0; }
  void saveModelAndEffortNow();
});
document.getElementById('silentToggle')?.addEventListener('change', async function () {
  const next = this.checked ? 'silent' : 'active';
  this.disabled = true;
  try {
    await api('/api/role-mode', 'POST', { mode: next });
    await refresh();
  } finally {
    this.disabled = false;
  }
});
document.getElementById('silentOn')?.addEventListener('click', async () => { await api('/api/role-mode', 'POST', { mode: 'silent' }); refresh(); });
document.getElementById('silentOff')?.addEventListener('click', async () => { await api('/api/role-mode', 'POST', { mode: 'active' }); refresh(); });
document.getElementById('tsSend').addEventListener('click', async () => {
  const r = await api('/api/test-send', 'POST', {
    kind: document.getElementById('tsKind').value,
    id: document.getElementById('tsId').value.trim(),
    message: document.getElementById('tsMsg').value
  });
  document.getElementById('tsMsg2').textContent = r.ok ? ('✅ 已发送 message_id=' + r.message_id) : ('❌ ' + (r.error || '失败'));
  document.getElementById('tsMsg2').className = r.ok ? 'meta ok' : 'meta err';
});
document.getElementById('restartBtn').addEventListener('click', async () => {
  if (!(await uiConfirm('确定重启桥接？'))) return;
  const msgEl = document.getElementById('restartMsg');
  const r = await api('/api/restart', 'POST', {});
  msgEl.textContent = r.message || '正在重启…';
  if (window.__CAT_MCP_APP__) {
    setTimeout(() => { if (typeof refresh === 'function') void refresh(); }, 1200);
    return;
  }
  for (let i = 0; i < 15; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      const st = await api('/api/status');
      if (st && st.mode) {
        try {
          window.location.reload();
        } catch {
          if (typeof showUiStaleBanner === 'function') showUiStaleBanner();
        }
        return;
      }
    } catch {}
  }
});
document.getElementById('clearWsBtn').addEventListener('click', async () => {
  if (!(await uiConfirm('确定清空整个「QQ 聊天」工作区？\n将归档全部 QQ 会话、清除所有上下文映射、清空活动日志。\n此操作不可撤销。'))) return;
  const r = await api('/api/workspace/reset', 'POST', {});
  document.getElementById('clearWsMsg').textContent = r.ok ? (`✅ 已归档 ${r.archivedCount} 个会话，工作区已清空`) : ('❌ ' + (r.error || '失败'));
  document.getElementById('clearWsMsg').className = r.ok ? 'meta ok' : 'meta err';
  refreshSessions(); refresh();
});

// ── 语音库与语音发送（调试面板） ───────────────────────────────────────────
// 试发走 /api/voice/send（操作者通道，凭控制台令牌），与 CLI 同一条路径 ——
// 所以这里能验证「白名单 / 时长体积上限 / 限流 / 文件名审计」是不是真的生效。
let voiceEntries = [];
let voiceLibraryLoaded = false;
// 只在首次进入/手动刷新时拉取：语音库会逐个 ffprobe 探测时长，放进 3 秒轮询会白白压网关。
async function loadVoiceLibrary(force) {
  if (voiceLibraryLoaded && force !== true) return;
  const box = document.getElementById('voiceList');
  const msg = document.getElementById('voiceMsg');
  try {
    const r = await api('/api/voice/list?probe=1');
    voiceEntries = Array.isArray(r.voices) ? r.voices : [];
    voiceLibraryLoaded = true;
    if (!voiceEntries.length) {
      box.innerHTML = '语音库是空的：把音频文件放进 <code>audio/</code> 后点「刷新语音库」。';
      return;
    }
    const limits = r.limits || {};
    box.innerHTML = '共 ' + voiceEntries.length + ' 个（上限：' + (limits.maxSeconds || '?') + ' 秒 / '
      + Math.round((limits.maxBytes || 0) / 1024 / 1024) + ' MiB / ' + (limits.maxPerMinute || '?') + ' 每分钟）：<br>'
      + voiceEntries.map((v, i) => {
        const bad = v.ok === false;
        // v.name / v.error / v.detail 来自语音库的文件名与探测结果，属于**外部数据**：
        // 语音库目录里放一个名为 `x<img src=x onerror=...>.mp3` 的文件即可注入脚本
        // （CSP 允许 unsafe-inline，拦不住内联事件处理器）。所有插值都必须过 esc()。
        return '<label style="display:block;margin:2px 0">'
          + '<input type="radio" name="voicePick" value="' + i + '"' + (i === 0 ? ' checked' : '') + '> '
          + '<code>' + esc(v.name) + '</code> ' + (bad ? '❌ ' + esc(v.error || '不可用') : esc(v.detail || ''))
          + '</label>';
      }).join('');
  } catch (error) {
    box.textContent = '加载失败：' + (error && error.message ? error.message : error);
  }
  if (msg) msg.textContent = '';
}

async function sendVoiceFromConsole() {
  const msg = document.getElementById('voiceMsg');
  const target = document.getElementById('voiceSendTarget').value.trim();
  const dryRun = document.getElementById('voiceSendDryRun').checked;
  const pick = document.querySelector('input[name="voicePick"]:checked');
  if (!target) { msg.textContent = '❌ 请填发送目标（如 group:100005）'; msg.className = 'meta err'; return; }
  if (!pick) { msg.textContent = '❌ 先刷新语音库并选中一个音频'; msg.className = 'meta err'; return; }
  const entry = voiceEntries[Number(pick.value)];
  msg.textContent = '发送中…'; msg.className = 'meta';
  try {
    const r = await api('/api/voice/send', 'POST', { target, file: entry.name, dryRun });
    if (r.dryRun) {
      msg.textContent = '✅ 校验通过（未发送）：' + (r.detail || '');
      msg.className = 'meta ok';
    } else if (r.ok) {
      msg.textContent = '✅ 已发出 messageId=' + (r.messageId ?? '?')
        + (r.detail ? '（' + r.detail + '）' : '')
        + (r.verified ? '，已回读校验为语音段' : '，未能回读校验');
      msg.className = 'meta ok';
    } else {
      msg.textContent = '❌ ' + (r.error || '失败');
      msg.className = 'meta err';
    }
  } catch (error) {
    msg.textContent = '❌ ' + (error && error.message ? error.message : error);
    msg.className = 'meta err';
  }
}

// ── 持久化每日闹钟与定时提醒管理 ─────────────────────────────────────────────
let remindersCache = [];
let remReqSeq = 0;

function syncReminderKeyPicker() {
  const picker = document.getElementById('remKeyPicker');
  const keyInput = document.getElementById('remKeyInput');
  if (!picker) return;
  const rows = typeof buildUnifiedTargetRows === 'function' ? buildUnifiedTargetRows() : [];
  const prev = picker.value;
  picker.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '-- 快捷选择群聊或好友 --';
  picker.appendChild(placeholder);
  for (const r of rows) {
    if (!r?.key || r.key.startsWith('bili-')) continue;
    const opt = document.createElement('option');
    opt.value = r.key;
    opt.textContent = `${r.displayName ? `${r.displayName} (${r.key})` : r.key}${r.whitelisted ? '' : ' [未入白名单]'}`;
    picker.appendChild(opt);
  }
  if (prev && rows.some((r) => r.key === prev)) picker.value = prev;
  if (keyInput && !keyInput.value.trim()) {
    const firstPriv = rows.find((r) => r.whitelisted && parseUnifiedSessionKey(r.key)?.kind === 'private');
    if (firstPriv) keyInput.value = firstPriv.key;
  }
}

function renderRemindersList() {
  const badge = document.getElementById('v2RemCountBadge');
  if (badge) badge.textContent = remindersCache.length ? `· 共 ${remindersCache.length} 条` : '· 暂无';
  const box = document.getElementById('remListBody');
  if (!box) return;
  if (!remindersCache.length) {
    box.innerHTML = '<div class="meta">当前尚未设置任何持久化闹钟；在 QQ 聊天中直接告诉哈基米“每天 07:30 叫我起床”即可自动写入，也可在下方展开手动补录。</div>';
    return;
  }
  const typeLabels = { daily: '每天', weekdays: '工作日', once: '单次' };
  box.replaceChildren();
  for (const rem of remindersCache) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--surface-sunken);margin-bottom:8px';

    const left = document.createElement('div');
    left.style.cssText = 'flex:1;min-width:min(220px,100%)';
    const targetName = typeof getLiveSessionDisplayName === 'function' ? getLiveSessionDisplayName(rem.key) : '';
    const titleLine = document.createElement('div');
    titleLine.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px';
    const schedBadge = rem.scheduleType === 'once' && rem.date
      ? `${typeLabels.once} ${rem.date} ${rem.time}`
      : `${typeLabels[rem.scheduleType] || rem.scheduleType} ${rem.time}`;
    titleLine.innerHTML = `<span class="pill ${rem.enabled ? 'g' : ''}">${rem.enabled ? '✅ 启用中' : '⏸ 已暂停'}</span>`
      + `<b>${esc(schedBadge)}</b>`
      + `<code>${esc(targetName ? `${targetName} (${rem.key})` : rem.key)}</code>`
      + (rem.speakVoice ? '<span class="pill b">🎙️ 语音</span>' : '')
      + `<span class="meta">来源:${rem.createdBy === 'agent' ? '对话创建' : '控制台'} · 已触发 ${Number(rem.triggerCount) || 0} 次</span>`;

    const msgDiv = document.createElement('div');
    msgDiv.textContent = rem.message;
    left.append(titleLine, msgDiv);

    const actions = document.createElement('div');
    actions.className = 'row';
    actions.style.gap = '6px';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'small';
    toggleBtn.textContent = rem.enabled ? '⏸ 暂停' : '▶ 启用';
    toggleBtn.addEventListener('click', async () => {
      toggleBtn.disabled = true;
      try {
        const r = await api('/api/reminders/toggle', 'POST', { id: rem.id, enabled: !rem.enabled });
        if (r?.ok) {
          remindersCache = Array.isArray(r.reminders) ? r.reminders : remindersCache;
          renderRemindersList();
        }
      } finally {
        toggleBtn.disabled = false;
      }
    });

    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'small';
    testBtn.textContent = '🔔 测试触发';
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      try {
        const r = await api('/api/reminders/trigger', 'POST', { id: rem.id });
        const okMsg = r?.deliveryState === 'queued_in_bridge'
          ? '⏳ 闹钟已暂存到桥接离线队列（等待引擎就绪）'
          : '✅ 闹钟已由 AI 引擎接单执行（QQ 实际送达以会话消息为准）';
        showConsoleToast(r?.ok ? okMsg : ('❌ ' + (r?.error || r?.reason || '触发失败')));
      } finally {
        testBtn.disabled = false;
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'small is-subtle-danger';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      delBtn.disabled = true;
      try {
        const r = await api('/api/reminders/delete', 'POST', { id: rem.id });
        if (r?.ok) {
          remindersCache = Array.isArray(r.reminders) ? r.reminders : remindersCache.filter((x) => x.id !== rem.id);
          renderRemindersList();
          showConsoleToast('🗑 已删除该闹钟');
        }
      } finally {
        delBtn.disabled = false;
      }
    });

    actions.append(toggleBtn, testBtn, delBtn);
    row.append(left, actions);
    box.appendChild(row);
  }
}

async function refreshReminders() {
  const box = document.getElementById('remListBody');
  if (!box) return;
  const seq = ++remReqSeq;
  try {
    const r = await api('/api/reminders');
    if (seq !== remReqSeq || !r?.ok) return;
    remindersCache = Array.isArray(r.reminders) ? r.reminders : [];
    renderRemindersList();
  } catch {}
}

document.getElementById('remRefreshBtn')?.addEventListener('click', () => void refreshReminders());
document.getElementById('remKeyPicker')?.addEventListener('change', function () {
  const keyInput = document.getElementById('remKeyInput');
  if (keyInput && this.value) keyInput.value = this.value;
});
document.getElementById('remScheduleType')?.addEventListener('change', function () {
  const dateEl = document.getElementById('remDateInput');
  if (dateEl) dateEl.hidden = this.value !== 'once';
});
document.getElementById('remAddBtn')?.addEventListener('click', async function () {
  const msgEl = document.getElementById('remMsg');
  const key = document.getElementById('remKeyInput')?.value?.trim() || '';
  const scheduleType = document.getElementById('remScheduleType')?.value || 'daily';
  const time = document.getElementById('remTimeInput')?.value || '';
  const date = scheduleType === 'once' ? (document.getElementById('remDateInput')?.value || '') : '';
  const message = document.getElementById('remMessageInput')?.value?.trim() || '';
  const speakVoice = Boolean(document.getElementById('remSpeakVoice')?.checked);
  if (!key || !time || !message) {
    if (msgEl) { msgEl.textContent = '❌ 请填写目标会话、时间与提醒内容'; msgEl.className = 'meta err'; }
    return;
  }
  this.disabled = true;
  try {
    const r = await api('/api/reminders/add', 'POST', { key, scheduleType, time, date, message, speakVoice });
    if (r?.ok) {
      remindersCache = Array.isArray(r.reminders) ? r.reminders : remindersCache;
      renderRemindersList();
      const inp = document.getElementById('remMessageInput');
      if (inp) inp.value = '';
      if (msgEl) { msgEl.textContent = '✅ 已保存持久化闹钟（重启不丢失）'; msgEl.className = 'meta ok'; }
      showConsoleToast('✅ 闹钟已保存');
    } else if (msgEl) {
      msgEl.textContent = '❌ ' + (r?.error || '添加失败');
      msgEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

  const __pub = { saveRoleEditorForm, saveModelAndEffortNow, loadVoiceLibrary, sendVoiceFromConsole, syncReminderKeyPicker, refreshReminders };

  if (AYL) {
    AYL.exportGlobal(__pub, 'features/sessions-extras');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/sessions-extras', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
