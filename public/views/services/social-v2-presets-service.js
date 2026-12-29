(function initView_services_social_v2_presets(globalScope) {
  const __run = function (AYL) {
function evaluateObQuotaRisk() {
  const banner = document.getElementById('obQuotaGuardBanner');
  const titleEl = document.getElementById('obQuotaGuardTitle');
  const descEl = document.getElementById('obQuotaGuardDesc');
  const grpInput = document.getElementById('obAllowGroups');
  if (!banner || !titleEl || !descEl || !grpInput) return;

  const ids = [...parseCsvIdSet('obAllowGroups')];
  const bigGroups = [];
  for (const gid of ids) {
    const m = /^(qq|wechat):(?:group:)?(\d+)$/i.exec(gid);
    const lookupKey = m ? `${m[1].toLowerCase()}:${m[2]}` : `qq:${gid}`;
    const meta = obLoadedGroupsMeta.get(lookupKey) || obLoadedGroupsMeta.get(gid);
    if (meta && meta.member_count >= 80) {
      bigGroups.push(`${meta.group_name || gid} (${meta.member_count}人)`);
    }
  }
  const activeMode = lastKnownStatus?.mode || 'reserved2';
  const isChatAllMode = activeMode === 'chat';

  if (isChatAllMode && ids.length > 0) {
    banner.classList.add('is-warn');
    titleEl.textContent = '⚠️ 高频耗额预警：当前处于「聊天模式（每条必回）」，群聊极易吸干周额度！';
    descEl.textContent = `你已勾选 ${ids.length} 个群聊，在「聊天模式」下群友每发一句话都会唤醒模型。强烈建议点击右侧按钮切回「发言模式 + 大群省流保护」！`;
  } else if (bigGroups.length > 0 || ids.length >= 3) {
    banner.classList.add('is-warn');
    const detail = bigGroups.length > 0
      ? `检测到已勾选热闹大群：${bigGroups.slice(0, 3).join('、')}${bigGroups.length > 3 ? ' 等' : ''}`
      : `当前已同时开启 ${ids.length} 个白名单群聊`;
    titleEl.textContent = `⚠️ 周额度防吸干提醒：${detail}`;
    descEl.textContent = '百人活跃群刷屏极快，强烈建议点击右侧「一键开启大群省流保护」，关闭普通消息随机插话与冷场开话题，仅在被 @、叫名字或拍一拍时才唤醒！';
  } else {
    banner.classList.remove('is-warn');
    titleEl.textContent = '🛡️ 群聊额度保护贴士：热闹大群建议开启「大群省流档」';
    descEl.textContent = '百人以上活跃水群消息密集，若同时勾选多个大群可能快速消耗周额度；点击右侧按钮可一键设为「仅 @提及 / 叫名字 / 拍一拍才唤醒」，省流 80% 以上。';
  }
}

document.getElementById('obAllowGroups')?.addEventListener('input', evaluateObQuotaRisk);

let v2PresetApplying = false;
let v2PresetEditorState = { mode: 'create', id: '' };
let v2PresetDeleteArmedId = '';
let v2PresetDeleteArmedTimer = null;

function openV2PresetEditor({ mode = 'create', id = '', initialName = '' } = {}) {
  const bar = document.getElementById('v2PresetEditorBar');
  const label = document.getElementById('v2PresetEditorLabel');
  const input = document.getElementById('v2PresetNameInput');
  const confirmBtn = document.getElementById('v2PresetEditorConfirmBtn');
  if (!bar || !input) return;
  v2PresetEditorState = { mode, id: String(id || '') };
  const existingCount = Array.isArray(v2CustomPresetsCache) ? v2CustomPresetsCache.length : 0;
  if (mode === 'rename') {
    if (label) label.textContent = '重命名预设：';
    if (confirmBtn) confirmBtn.textContent = '确认改名';
    input.value = initialName || '';
  } else {
    if (label) label.textContent = '另存当前设置为预设：';
    if (confirmBtn) confirmBtn.textContent = '保存预设';
    input.value = initialName || `场景预设 ${existingCount + 1}`;
  }
  bar.hidden = false;
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}

function closeV2PresetEditor() {
  const bar = document.getElementById('v2PresetEditorBar');
  if (bar) bar.hidden = true;
}

async function saveV2CustomPreset({
  silent = false,
  id = '',
  name = '',
  createNew = false,
  setActive = true,
} = {}) {
  try {
    if (!silent && typeof v2Dirty !== 'undefined' && v2Dirty.size > 0 && typeof saveV2Config === 'function') {
      await saveV2Config({ preserveActivePreset: true });
    }
    const payload = { action: 'save', setActive };
    if (id) payload.id = id;
    if (name) payload.name = name;
    if (createNew) payload.createNew = true;
    const r = await api('/api/socialV2/custom-preset', 'POST', payload);
    if (r && r.ok) {
      if (typeof renderV2CustomPresetsList === 'function') {
        renderV2CustomPresetsList(r.customPresets, r.customPreset || null);
      } else if (typeof renderV2CustomPresetCard === 'function') {
        renderV2CustomPresetCard(r.customPreset || null, r.customPresets);
      }
      if (typeof syncV2PresetCards === 'function' && !silent && setActive) {
        syncV2PresetCards(r.activePreset || (r.preset?.id ? `custom:${r.preset.id}` : 'custom'));
      }
      if (!silent) {
        const savedName = r.preset?.name || name || '自定义预设';
        const v2Msg = document.getElementById('v2EcoPresetMsg');
        if (v2Msg) {
          v2Msg.textContent = createNew
            ? `✅ 已新建并启用场景预设「${savedName}」（日常微调设置不会覆盖它）`
            : `✅ 已用当前页面设置更新预设「${savedName}」`;
          v2Msg.className = 'meta ok';
        }
        showConsoleToast(createNew ? `✅ 已保存新预设「${savedName}」` : `✅ 已更新预设「${savedName}」`);
      }
      return true;
    }
    if (!silent) showConsoleToast('❌ 保存场景预设失败：' + (r?.error || '未知错误'));
  } catch (err) {
    if (!silent) showConsoleToast('❌ 保存场景预设失败：' + (err?.message ?? err));
  }
  return false;
}

async function applyV2CustomPresetById(customId = '') {
  if (v2PresetApplying) return;
  v2PresetApplying = true;
  if (typeof syncV2PresetCards === 'function') {
    syncV2PresetCards(customId ? `custom:${customId}` : 'custom');
  }
  try {
    const payload = { action: 'apply', forceSyncSessions: true };
    if (customId) payload.id = customId;
    const r = await api('/api/socialV2/custom-preset', 'POST', payload);
    if (r && r.ok) {
      if (typeof loadV2Config === 'function') await loadV2Config();
      if (typeof v2Dirty !== 'undefined' && typeof syncV2SaveBar === 'function') {
        v2Dirty.clear();
        syncV2SaveBar();
      }
      if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
      if (typeof refreshSlang === 'function') void Promise.resolve(refreshSlang()).catch(() => {});
      if (typeof refreshV2HubSlangCfg === 'function') void Promise.resolve(refreshV2HubSlangCfg()).catch(() => {});
      void Promise.resolve(refresh()).catch(() => {});
      const activeKey = r.activePreset || (customId ? `custom:${customId}` : 'custom');
      if (typeof syncV2PresetCards === 'function') syncV2PresetCards(activeKey);
      if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
      const appliedName = r.preset?.name || '自定义预设';
      const syncHint = r.forceSyncedCount ? `（已刷新 ${r.forceSyncedCount} 个存量会话）` : '';
      const v2Msg = document.getElementById('v2EcoPresetMsg');
      if (v2Msg) {
        v2Msg.textContent = `✅ 已切换至预设「${appliedName}」${syncHint}`;
        v2Msg.className = 'meta ok';
      }
      showConsoleToast(`✅ 已切换至「${appliedName}」${syncHint}`);
    } else {
      if (typeof loadV2Config === 'function') await loadV2Config();
      showConsoleToast('❌ 切换预设失败：' + (r?.error || '未知错误'));
    }
  } catch (err) {
    if (typeof loadV2Config === 'function') await loadV2Config();
    showConsoleToast('❌ 切换预设失败：' + (err?.message ?? err));
  } finally {
    v2PresetApplying = false;
  }
}

async function renameV2CustomPresetById(customId, nextName) {
  const trimmed = String(nextName || '').trim();
  if (!customId || !trimmed) {
    showConsoleToast('请输入预设名称');
    return false;
  }
  try {
    const r = await api('/api/socialV2/custom-preset', 'POST', { action: 'rename', id: customId, name: trimmed });
    if (r && r.ok) {
      if (typeof renderV2CustomPresetsList === 'function') {
        renderV2CustomPresetsList(r.customPresets, r.customPreset || null);
      }
      if (typeof syncV2PresetCards === 'function') {
        syncV2PresetCards(r.activePreset || '');
      }
      showConsoleToast(`✅ 已重命名为「${r.preset?.name || trimmed}」`);
      return true;
    }
    showConsoleToast('❌ 重命名失败：' + (r?.error || '未知错误'));
  } catch (err) {
    showConsoleToast('❌ 重命名失败：' + (err?.message ?? err));
  }
  return false;
}

async function deleteV2CustomPresetById(customId) {
  if (!customId) return false;
  try {
    const r = await api('/api/socialV2/custom-preset', 'POST', { action: 'delete', id: customId });
    if (r && r.ok) {
      if (typeof renderV2CustomPresetsList === 'function') {
        renderV2CustomPresetsList(r.customPresets, r.customPreset || null);
      }
      if (typeof syncV2PresetCards === 'function') {
        syncV2PresetCards(r.activePreset || '');
      }
      const v2Msg = document.getElementById('v2EcoPresetMsg');
      if (v2Msg) {
        v2Msg.textContent = '🗑️ 已删除该自定义场景预设';
        v2Msg.className = 'meta';
      }
      showConsoleToast('🗑️ 已删除自定义预设');
      return true;
    }
    showConsoleToast('❌ 删除预设失败：' + (r?.error || '未知错误'));
  } catch (err) {
    showConsoleToast('❌ 删除预设失败：' + (err?.message ?? err));
  }
  return false;
}

async function submitV2PresetEditor() {
  const input = document.getElementById('v2PresetNameInput');
  const name = String(input?.value || '').trim();
  if (!name) {
    showConsoleToast('请先输入场景预设名称');
    input?.focus();
    return;
  }
  let ok = false;
  if (v2PresetEditorState.mode === 'rename' && v2PresetEditorState.id) {
    ok = await renameV2CustomPresetById(v2PresetEditorState.id, name);
  } else {
    ok = await saveV2CustomPreset({ silent: false, name, createNew: true, setActive: true });
  }
  if (ok) closeV2PresetEditor();
}

async function applyV2WakeEcoPreset(presetId) {
  if (v2PresetApplying) return;
  if (presetId === 'custom') {
    const customCardEl = document.getElementById('v2CustomPresetCard');
    const hasAny = (typeof v2CustomPresetsCache !== 'undefined' && Array.isArray(v2CustomPresetsCache) && v2CustomPresetsCache.length > 0)
      || (typeof v2CustomPresetCache !== 'undefined' && Boolean(v2CustomPresetCache));
    if (!hasAny || customCardEl?.dataset?.manualTuning === '1') {
      openV2PresetEditor({ mode: 'create' });
      return;
    }
    const firstId = (Array.isArray(v2CustomPresetsCache) && v2CustomPresetsCache[0]?.id) || '';
    await applyV2CustomPresetById(firstId);
    return;
  }
  const presets = {
    eco: {
      label: '🛡️ 极致省流档（推荐）',
      disableSlang: true,
      sticker: {
        enabled: true,
        includeInPrompt: false,
        sendProbability: 1,
      },
      smartChime: {
        chimeProbability: 0,
      },
      wake: {
        defaultMode: 'diving',
        preSleepWaitEnabled: false,
        recommendedDefaultInfinite: true,
        recommendedProbability: 0,
        recommendedAtMention: true,
        recommendedNameMention: true,
        recommendedQuestion: false,
        recommendedPoke: true,
        maxWakePerMinute: 1,
        maxWakePerHour: 10,
      },
      proactive: {
        enabled: false,
        ownerPrivateEnabled: false,
      },
      send: {
        maxSendPerMinute: 12,
        maxSendPerHour: 90,
      },
    },
    balanced: {
      label: '⚖️ 均衡群友档',
      disableSlang: true,
      sticker: {
        enabled: true,
        includeInPrompt: true,
        sendProbability: 1,
      },
      smartChime: {
        chimeProbability: 0.1,
      },
      wake: {
        defaultMode: 'diving',
        preSleepWaitEnabled: false,
        recommendedDefaultInfinite: true,
        recommendedProbability: 0.03,
        recommendedAtMention: true,
        recommendedNameMention: true,
        recommendedQuestion: false,
        recommendedPoke: true,
        maxWakePerMinute: 1,
        maxWakePerHour: 15,
      },
      proactive: {
        enabled: false,
        ownerPrivateEnabled: false,
      },
      send: {
        maxSendPerMinute: 20,
        maxSendPerHour: 150,
      },
    },
    lively: {
      label: '🔥 活跃群聊档（互动 + 控耗）',
      disableSlang: false,
      enableSlang: true,
      sticker: {
        enabled: true,
        includeInPrompt: true,
        sendProbability: 1,
      },
      smartChime: {
        chimeProbability: 0.2,
      },
      wake: {
        defaultMode: 'diving',
        preSleepWaitEnabled: false,
        recommendedDefaultInfinite: true,
        recommendedProbability: 0.05,
        recommendedAtMention: true,
        recommendedNameMention: true,
        recommendedQuestion: true,
        recommendedPoke: true,
        maxWakePerMinute: 2,
        maxWakePerHour: 20,
      },
      proactive: {
        enabled: true,
        ownerPrivateEnabled: true,
        probability: 0.2,
      },
      send: {
        maxSendPerMinute: 28,
        maxSendPerHour: 210,
      },
    },
    full: {
      label: '🚀 全功能完整模式',
      disableSlang: false,
      enableSlang: true,
      enableAllTools: true,
      provideRecommendations: true,
      sticker: {
        enabled: true,
        includeInPrompt: true,
        sendProbability: 1,
      },
      smartChime: {
        chimeProbability: 0.3,
      },
      wake: {
        defaultMode: 'diving',
        preSleepWaitEnabled: true,
        recommendedDefaultInfinite: true,
        recommendedProbability: 0.08,
        recommendedAtMention: true,
        recommendedNameMention: true,
        recommendedQuestion: true,
        recommendedPoke: true,
        maxWakePerMinute: 3,
        maxWakePerHour: 30,
      },
      proactive: {
        enabled: true,
        ownerPrivateEnabled: true,
        probability: 0.35,
      },
      send: {
        maxSendPerMinute: 36,
        maxSendPerHour: 280,
      },
    },
  };
  const chosen = presets[presetId];
  if (!chosen) return;
  if (typeof window !== 'undefined') {
    window.__cancelWakeSlidersAutoSave?.();
    window.__cancelScopedV2AutoSave?.();
    window.__lgSliderEngine?.releaseAll?.({ resetNativeDrag: true });
    if (document.activeElement?.matches?.('input[type="range"].lg-slider')) {
      try { document.activeElement.blur(); } catch {}
    }
  }
  v2PresetApplying = true;
  if (typeof syncV2PresetCards === 'function') {
    syncV2PresetCards(presetId);
  }
  try {
    let autoBackedUp = false;
    let hasExistingCustom = (typeof v2CustomPresetsCache !== 'undefined' && Array.isArray(v2CustomPresetsCache) && v2CustomPresetsCache.length > 0)
      || (typeof v2CustomPresetCache !== 'undefined' && Boolean(v2CustomPresetCache));
    if (!hasExistingCustom && (typeof v2ConfigLoadedOnce === 'undefined' || !v2ConfigLoadedOnce)) {
      try {
        const probe = await api('/api/socialV2/config');
        const probeList = probe?.config?.customPresets;
        if ((Array.isArray(probeList) && probeList.length > 0) || probe?.config?.customPreset) {
          hasExistingCustom = true;
          if (typeof renderV2CustomPresetsList === 'function') {
            renderV2CustomPresetsList(probeList, probe?.config?.customPreset || null);
          }
        }
      } catch {}
    }
    if (!hasExistingCustom) {
      autoBackedUp = await saveV2CustomPreset({ silent: true, name: '初始备份', createNew: true, setActive: false });
    }
    if (lastKnownStatus && lastKnownStatus.mode !== 'reserved2' && (presetId === 'eco' || presetId === 'full')) {
      await api('/api/mode', 'POST', { mode: 'reserved2' });
    }
    // 黑话开关走 /api/slang/config（/api/slang 的 POST 是「新增词条」接口，传 enabled 会被当成空词条拒绝）。
    // 省流档只关后台学习与联网研究，保留已确认词库注入，避免误伤你手动维护的黑话。
    if (chosen.disableSlang) {
      try { await api('/api/slang/config', 'POST', { autoExtract: false, autoResearch: false, autoConfirm: false }); } catch {}
    } else if (chosen.enableSlang) {
      try { await api('/api/slang/config', 'POST', { enabled: true, autoExtract: true, autoResearch: true, autoConfirm: true }); } catch {}
    }
    const ecoHintText = '推荐一步省流收尾：发言时在 qq_send_message 中直接传入 throughSeq（及可选 stickerId）一步完成回复与已读收尾；不发言则直接调用 qq_mark_read(throughSeq) 结束回合。潜水建议设 infinite: true，保留 @/名字/关键词/拍一拍唤醒。';
    const payload = {
      enabled: true,
      activePreset: presetId,
      wake: { ...chosen.wake, recommendedHint: ecoHintText },
      proactive: chosen.proactive,
      forceSyncSessions: true,
    };
    if (chosen.provideRecommendations !== undefined) {
      payload.provideRecommendations = chosen.provideRecommendations;
    }
    if (chosen.sticker) {
      payload.sticker = chosen.sticker;
    }
    if (chosen.smartChime) {
      payload.smartChime = chosen.smartChime;
    }
    // 颜文字开关在「人设与性格」页独立维护，切换内置场景预设时不覆盖用户偏好
    if (chosen.send) {
      payload.send = chosen.send;
    }
    if (chosen.enableAllTools) {
      const tools = {};
      document.querySelectorAll('[data-v2-tool]').forEach((el) => {
        const k = el.dataset.v2Tool;
        if (!k) return;
        if (k === 'setStickerRemark') tools[k] = false;
        else if (k === 'sendVoice') tools[k] = Boolean(el.checked);
        else tools[k] = true;
      });
      if (Object.keys(tools).length) payload.tools = tools;
    }
    const r = await api('/api/socialV2/config', 'POST', payload);
    if (r && r.ok) {
      if (typeof loadV2Config === 'function') await loadV2Config();
      if (typeof v2Dirty !== 'undefined' && typeof syncV2SaveBar === 'function') {
        v2Dirty.clear();
        syncV2SaveBar();
      }
      if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
      if (typeof refreshSlang === 'function') void Promise.resolve(refreshSlang()).catch(() => {});
      if (typeof refreshV2HubSlangCfg === 'function') void Promise.resolve(refreshV2HubSlangCfg()).catch(() => {});
      void Promise.resolve(refresh()).catch(() => {});
      if (typeof syncV2PresetCards === 'function') {
        syncV2PresetCards(presetId);
      } else {
        document.querySelectorAll('[data-v2-eco-preset]').forEach((btn) => {
          const on = btn.dataset.v2EcoPreset === presetId;
          btn.classList.toggle('primary', on);
          btn.classList.toggle('is-active', on);
          const act = btn.querySelector('.v2-preset-action');
          if (act) act.textContent = on ? '当前生效' : '切换';
        });
      }
      if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
      const actionSummary = chosen.enableSlang
        ? '已开启全套工具、5 分钟蹲守与后台黑话'
        : (chosen.disableSlang ? '已同步关闭 5 分钟蹲守、后台黑话' : '已同步关闭 5 分钟蹲守');
      const syncHint = r.forceSyncedCount
        ? `（${actionSummary}，并刷新 ${r.forceSyncedCount} 个存量会话${autoBackedUp ? '；原配置已自动备份至自定义' : ''}）`
        : `（${actionSummary}${autoBackedUp ? '；原配置已自动备份至自定义' : ''}）`;
      const v2Msg = document.getElementById('v2EcoPresetMsg');
      if (v2Msg) {
        v2Msg.textContent = `✅ 已切换至 ${chosen.label}${syncHint}`;
        v2Msg.className = 'meta ok';
      }
      showConsoleToast(`✅ 已启用 ${chosen.label}${syncHint}`);
    } else {
      if (typeof loadV2Config === 'function') await loadV2Config();
      showConsoleToast('❌ 应用预设失败：' + (r?.error || '未知错误'));
    }
  } catch (err) {
    if (typeof loadV2Config === 'function') await loadV2Config();
    showConsoleToast('❌ 应用预设失败：' + (err?.message ?? err));
  } finally {
    v2PresetApplying = false;
  }
}

document.getElementById('obApplyEcoPresetBtn')?.addEventListener('click', () => applyV2WakeEcoPreset('eco'));
document.getElementById('v2SaveCustomPresetBtn')?.addEventListener('click', () => openV2PresetEditor({ mode: 'create' }));
document.getElementById('v2PresetEditorConfirmBtn')?.addEventListener('click', () => { void submitV2PresetEditor(); });
document.getElementById('v2PresetEditorCancelBtn')?.addEventListener('click', () => closeV2PresetEditor());
document.getElementById('v2PresetNameInput')?.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    void submitV2PresetEditor();
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    closeV2PresetEditor();
  }
});
document.querySelectorAll('[data-v2-eco-preset]').forEach((btn) => {
  btn.addEventListener('click', () => applyV2WakeEcoPreset(btn.dataset.v2EcoPreset));
});
document.getElementById('v2CustomPresetsList')?.addEventListener('click', (ev) => {
  const actEl = ev.target.closest('[data-v2-custom-act]');
  if (actEl) {
    ev.preventDefault();
    ev.stopPropagation();
    const act = actEl.dataset.v2CustomAct;
    const id = actEl.dataset.id || '';
    const found = (Array.isArray(v2CustomPresetsCache) ? v2CustomPresetsCache : []).find((p) => p.id === id);
    if (act === 'overwrite') {
      void saveV2CustomPreset({ silent: false, id, name: found?.name || '', createNew: false, setActive: true });
    } else if (act === 'rename') {
      openV2PresetEditor({ mode: 'rename', id, initialName: found?.name || '' });
    } else if (act === 'delete') {
      if (v2PresetDeleteArmedId !== id) {
        v2PresetDeleteArmedId = id;
        actEl.textContent = '确认?';
        actEl.classList.add('is-confirming');
        if (v2PresetDeleteArmedTimer) clearTimeout(v2PresetDeleteArmedTimer);
        v2PresetDeleteArmedTimer = setTimeout(() => {
          if (v2PresetDeleteArmedId === id) v2PresetDeleteArmedId = '';
          if (actEl.isConnected) {
            actEl.textContent = '×';
            actEl.classList.remove('is-confirming');
          }
        }, 3000);
        return;
      }
      if (v2PresetDeleteArmedTimer) clearTimeout(v2PresetDeleteArmedTimer);
      v2PresetDeleteArmedId = '';
      void deleteV2CustomPresetById(id);
    }
    return;
  }
  const cardBtn = ev.target.closest('[data-v2-custom-id]');
  if (cardBtn && cardBtn.dataset.v2CustomId) {
    void applyV2CustomPresetById(cardBtn.dataset.v2CustomId);
  }
});

async function renderV2WakeMonitor() {
  const listEl = document.getElementById('v2WakeMonitorList');
  const sumEl = document.getElementById('v2WakeMonitorSummary');
  if (!listEl) return;
  try {
    if (!window.__msCatalogLoaded && typeof refreshDshModel === 'function') {
      try { await refreshDshModel(false, { keepMsg: true }); } catch {}
    }
    const r = await api('/api/socialV2/states');
    if (!r || !r.ok) {
      listEl.innerHTML = `<div class="meta err">读取失败：${esc(r?.error || '未知错误')}</div>`;
      return;
    }
    if (r.globalModel && typeof msGlobalModelState === 'object') {
      if (r.globalModel.model) msGlobalModelState.model = String(r.globalModel.model);
      if (r.globalModel.effort) msGlobalModelState.effort = String(r.globalModel.effort);
    }
    if (r.sessionModelOverrides && typeof r.sessionModelOverrides === 'object' && typeof msSessionModelOverrides !== 'undefined') {
      msSessionModelOverrides = r.sessionModelOverrides;
      if (typeof renderModelScopeSidebar === 'function') renderModelScopeSidebar();
      if (typeof selectModelStudioScope === 'function' && typeof msSelectedScopeKey === 'string') {
        selectModelStudioScope(msSelectedScopeKey, { animate: false });
      }
    }
    const convs = Array.isArray(r.conversations) ? r.conversations : [];
    const lim = r.limits || {};
    const maxHour = Number(lim.maxWakePerHour) || 0;
    const recProb = Number(lim.recommendedProbability ?? 0.05);
    if (sumEl) {
      sumEl.textContent = `共 ${convs.length} 个会话 · 群聊常规上限 ${maxHour ? `${maxHour} 次/小时` : '不限'}（直接 @ 保底 ${maxHour ? Math.max(maxHour * 3, 60) : '不限'} 次/小时，私聊不受限）· ${lim.lockAgentWakeOverride !== false ? '🔒 档位已锁定' : '🔓 允许猫自调'}`;
    }
    if (!convs.length) {
      listEl.innerHTML = '<div class="meta">暂无群聊/私聊唤醒状态记录，群里发一条消息后即在此实时显示。</div>';
      return;
    }
    const isGroupWakeKey = (k) => /^(?:(?:qq|wechat):)?group:/.test(String(k || ''));
    const sessionOverrides = r.sessionWakeOverrides && typeof r.sessionWakeOverrides === 'object' ? r.sessionWakeOverrides : {};
    const presetBadgeMap = {
      at_only: '<span class="pill apple-badge-amber">🔕 仅 @ 唤醒</span>',
      eco: '<span class="pill">🌱 省流预设</span>',
      balanced: '<span class="pill">⚖️ 均衡预设</span>',
      lively: '<span class="pill b">🔥 活跃预设</span>',
    };
    const globalModelParts = typeof getModelDisplayParts === 'function'
      ? getModelDisplayParts(r.globalModel?.model || msGlobalModelState?.model || '', r.globalModel?.effort || msGlobalModelState?.effort || 'medium')
      : { cleanName: r.globalModel?.model || '默认模型', effort: r.globalModel?.effort || 'medium', effortTitle: r.globalModel?.effort || 'medium', summary: r.globalModel?.model || '默认模型' };
    const availableFamilies = Array.isArray(msFamilies) ? msFamilies : [];
    const effortDefsList = Array.isArray(MS_EFFORT_DEFS) ? MS_EFFORT_DEFS : [
      { id: 'low', title: '低 · Low' },
      { id: 'medium', title: '中 · Medium' },
      { id: 'high', title: '高 · High' },
      { id: 'xhigh', title: '极高 · XHigh' },
    ];
    // 群聊排前面，按本小时唤醒数倒序
    convs.sort((a, b) => {
      const ag = isGroupWakeKey(a.key) ? 0 : 1;
      const bg = isGroupWakeKey(b.key) ? 0 : 1;
      if (ag !== bg) return ag - bg;
      return (Number(b.wakesLastHour) || 0) - (Number(a.wakesLastHour) || 0);
    });
    listEl.innerHTML = convs.map((c) => {
      const wc = c.wakeConfig || {};
      const tr = wc.triggers || {};
      const isGroup = isGroupWakeKey(c.key);
      const wakePreset = String(c.sessionWakePreset || sessionOverrides[c.key]?.preset || '').trim();
      const isActiveAll = wc.mode === 'active' || tr.anyMessage === true;
      const modePill = isGroup
        ? (isActiveAll ? '<span class="pill r">活跃</span>' : '<span class="pill g">潜水</span>')
        : '<span class="pill g">私聊专属 · 每条必醒</span>';
      const presetPill = isGroup && presetBadgeMap[wakePreset] ? presetBadgeMap[wakePreset] : '';
      const customGroupHour = Number(wc.maxWakePerHour) || 0;
      const effMaxHour = customGroupHour > 0 ? customGroupHour : maxHour;
      const usedHr = Number(c.wakesLastHour) || 0;
      const hitLimit = isGroup && effMaxHour > 0 && usedHr >= effMaxHour;
      const quotaPill = !isGroup
        ? `<span class="pill b">本小时已唤醒 ${usedHr} 次</span>`
        : (effMaxHour > 0
          ? `<span class="pill ${hitLimit ? 'r' : 'b'}">${usedHr} / ${effMaxHour} 次·时${customGroupHour > 0 ? ' (单群)' : ''}${hitLimit ? ' · 常规已满(@仍可用)' : ''}</span>`
          : `<span class="pill b">本小时 ${usedHr} 次</span>`);
      const effModel = typeof getEffectiveModelForKey === 'function'
        ? getEffectiveModelForKey(c.key, c.modelOverride)
        : { isCustom: Boolean(c.modelOverride?.model), baseId: '', cleanName: globalModelParts.cleanName, effort: globalModelParts.effort, effortTitle: globalModelParts.effortTitle, summary: globalModelParts.summary };
      const modelPill = `<span class="pill ${effModel.isCustom ? 'b' : ''}" title="当前会话生效模型与思考强度">🤖 ${esc(effModel.summary)}${effModel.isCustom ? ' · 独立' : ' · 全局'}</span>`;
      const triggers = [];
      if (tr.atMention) triggers.push('@/引用');
      if (tr.nameMention) triggers.push('名字');
      if (tr.poke) triggers.push('拍一拍');
      if (Array.isArray(tr.keywords) && tr.keywords.length) triggers.push(`词×${tr.keywords.length}`);
      if (Number(tr.probability) > 0) triggers.push(`随机 ${Math.round(Number(tr.probability) * 100)}%`);
      if (tr.anyMessage) triggers.push('全部消息');
      const probPct = Math.min(30, Math.max(0, Math.round((Number(tr.probability) || 0) * 100)));
      const probZeroHint = isGroup ? `接话概率: ${Math.round((Number(tr.probability) || 0) * 100)}%` : '私聊每条必醒';

      const modelOptParts = [
        `<option value="__inherit__"${!effModel.isCustom ? ' selected' : ''}>跟随全局（${esc(globalModelParts.summary)}）</option>`,
      ];
      let matchedCustomFam = false;
      for (const fam of availableFamilies) {
        const sel = effModel.isCustom && effModel.baseId === fam.baseId;
        if (sel) matchedCustomFam = true;
        modelOptParts.push(`<option value="${esc(fam.baseId)}"${sel ? ' selected' : ''}>${esc(fam.cleanName)}</option>`);
      }
      if (effModel.isCustom && !matchedCustomFam && effModel.baseId) {
        modelOptParts.push(`<option value="${esc(effModel.baseId)}" selected>${esc(effModel.cleanName || effModel.baseId)}</option>`);
      }

      const activeFamObj = effModel.isCustom
        ? availableFamilies.find((f) => f.baseId === effModel.baseId) || null
        : null;
      const supportedEfforts = (activeFamObj && typeof getFamilySupportedEfforts === 'function')
        ? getFamilySupportedEfforts(activeFamObj)
        : ['low', 'medium', 'high', 'xhigh'];
      const effortOptParts = [];
      if (!effModel.isCustom) {
        effortOptParts.push(`<option value="${esc(globalModelParts.effort)}" selected>跟随全局（${esc(globalModelParts.effortTitle)}）</option>`);
      } else {
        for (const def of effortDefsList) {
          if (!supportedEfforts.includes(def.id)) continue;
          const sel = effModel.effort === def.id;
          effortOptParts.push(`<option value="${esc(def.id)}"${sel ? ' selected' : ''}>${esc(def.title)}</option>`);
        }
        if (!supportedEfforts.includes(effModel.effort)) {
          effortOptParts.push(`<option value="${esc(effModel.effort)}" selected>${esc(effModel.effort)}</option>`);
        }
      }

      const wakeModelBarHtml = `<div class="wake-group-tune wake-model-tune" style="margin-top:6px">`
        + `<div class="wake-group-tune-row" style="gap:8px;align-items:center">`
        + `<label style="margin:0;flex:0 0 88px;font-weight:600">🤖 本会话模型</label>`
        + `<select data-wake-model-select="${esc(c.key)}" data-prev-model="${esc(effModel.isCustom ? effModel.baseId : '__inherit__')}" style="flex:1;min-width:150px;padding:4px 8px;font-size:12px" aria-label="本会话模型">`
        + modelOptParts.join('')
        + `</select></div>`
        + `<div class="wake-group-tune-row" style="gap:8px;align-items:center">`
        + `<label style="margin:0;flex:0 0 88px;font-weight:600">🧠 思考强度</label>`
        + `<select data-wake-effort-select="${esc(c.key)}" data-prev-effort="${esc(effModel.effort)}"${effModel.isCustom ? '' : ' disabled'} style="flex:1;min-width:150px;padding:4px 8px;font-size:12px" aria-label="本会话思考强度">`
        + effortOptParts.join('')
        + `</select></div>`
        + `</div>`;

      const wakePresetBarHtml = isGroup
        ? `<div class="wake-group-tune" style="margin-top:8px">`
          + `<div class="wake-group-tune-row" style="gap:8px;align-items:center">`
          + `<label style="margin:0;flex:0 0 auto;font-weight:600">🎚️ 本群活跃度：</label>`
          + `<select data-group-wake-preset="${esc(c.key)}" data-prev-preset="${esc(wakePreset || 'inherit')}" style="flex:1;min-width:165px;padding:4px 8px;font-size:12px" aria-label="本群活跃度">`
          + `<option value="inherit"${!wakePreset ? ' selected' : ''}>跟随全局档位</option>`
          + `<option value="at_only"${wakePreset === 'at_only' ? ' selected' : ''}>🔕 仅 @ 唤醒（不随机插话、不主动冒泡）</option>`
          + `<option value="eco"${wakePreset === 'eco' ? ' selected' : ''}>🌱 省流潜水（约 3% · 10 次/时）</option>`
          + `<option value="balanced"${wakePreset === 'balanced' ? ' selected' : ''}>⚖️ 均衡默认（约 5% · 15 次/时）</option>`
          + `<option value="lively"${wakePreset === 'lively' ? ' selected' : ''}>🔥 活跃互动（约 12% · 25 次/时）</option>`
          + `</select></div>`
          + (wakePreset === 'at_only'
            ? `<div class="meta" style="margin-top:4px">已锁定为「仅 @ 唤醒」：仅在被直接 @ 或引用回复时触发，已关闭随机插话与主动冒泡。</div>`
            : '')
          + `</div>`
        : '';
      const customTuneHtml = isGroup && wakePreset !== 'at_only'
        ? `<div class="wake-group-tune">`
          + `<div class="wake-group-tune-row"><span style="flex:1">本群随机概率：<b data-group-prob-label="${esc(c.key)}" style="color:var(--accent)">${probPct}%</b></span><span class="meta">0%=仅@与叫名字 · 自动保存</span></div>`
          + `<input type="range" class="lg-slider" data-group-prob-slider="${esc(c.key)}" min="0" max="30" step="1" value="${probPct}" style="--pct:${(probPct / 30 * 100).toFixed(1)}%">`
          + `<div class="wake-group-tune-row"><label style="margin:0;flex:0 0 auto">本群小时上限</label><input type="number" data-group-hour-input="${esc(c.key)}" min="0" max="200" value="${customGroupHour || ''}" placeholder="跟随全局(${maxHour || '不限'})" style="width:118px;padding:4px 8px;font-size:12px"><span class="meta" data-group-save-status="${esc(c.key)}">已热生效</span><button type="button" class="small" data-group-save-wake="${esc(c.key)}" hidden>保存</button></div>`
          + `</div>`
        : '';
      const dn = typeof getLiveSessionDisplayName === 'function' ? getLiveSessionDisplayName(c.key) : '';
      const metaLineText = isGroup
        ? `触发：${triggers.join(' / ') || '无'} · ${probZeroHint} · 上次唤醒：${c.lastWakeReason || '无'}`
        : `私聊每条消息必醒 · 不受群聊频控上限限制 · 上次唤醒：${c.lastWakeReason || '无'}`;
      return `<div class="wake-monitor-item">`
        + `<div class="wake-monitor-top"><strong>${esc(dn || c.key)}${dn ? `<span class="wm-key">${esc(c.key)}</span>` : ''}</strong><div style="display:flex;gap:4px;flex-wrap:wrap">${modePill}${presetPill}${quotaPill}${modelPill}</div></div>`
        + `<div class="meta">${esc(metaLineText)}</div>`
        + wakeModelBarHtml
        + wakePresetBarHtml
        + customTuneHtml
        + `<div class="wake-monitor-actions">`
        + (isGroup && wakePreset !== 'at_only' ? `<button type="button" class="small" data-wake-reset-diving="${esc(c.key)}" data-wake-prob="${recProb}">切回潜水</button>` : '')
        + (isGroup ? `<button type="button" class="small" data-wake-open-detail="${esc(c.key)}">⚙️ 群详情</button>` : '')
        + `<button type="button" class="small" data-wake-reset-quota="${esc(c.key)}">清零计数</button>`
        + `</div></div>`;
    }).join('');

    listEl.querySelectorAll('[data-wake-model-select]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const key = sel.dataset.wakeModelSelect;
        const val = String(sel.value || '__inherit__').trim();
        const prev = sel.dataset.prevModel || '__inherit__';
        const effSel = [...listEl.querySelectorAll('[data-wake-effort-select]')].find((el) => el.dataset.wakeEffortSelect === key);
        sel.disabled = true;
        if (effSel) effSel.disabled = true;
        try {
          if (val === '__inherit__') {
            await saveSessionModelOverride(key, { inherit: true });
            showConsoleToast(`✅ 已将 ${key} 恢复跟随全局默认模型`);
          } else {
            const desiredEffort = effSel?.value || msGlobalModelState?.effort || 'medium';
            const resolved = typeof resolveModelFamilyRoute === 'function'
              ? resolveModelFamilyRoute(val, desiredEffort)
              : { modelId: val, effort: desiredEffort };
            await saveSessionModelOverride(key, { model: resolved.modelId, effort: resolved.effort });
            showConsoleToast(`✅ 已将 ${key} 模型切换为 ${resolved.modelId} (${resolved.effort})`);
          }
        } catch (err) {
          sel.value = prev;
          showConsoleToast('❌ 模型切换失败：' + (err?.message || err));
          void renderV2WakeMonitor();
        }
      });
    });

    listEl.querySelectorAll('[data-wake-effort-select]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const key = sel.dataset.wakeEffortSelect;
        const nextEffort = String(sel.value || 'medium').trim().toLowerCase();
        const prev = sel.dataset.prevEffort || 'medium';
        const modelSel = [...listEl.querySelectorAll('[data-wake-model-select]')].find((el) => el.dataset.wakeModelSelect === key);
        const baseId = String(modelSel?.value || '').trim();
        if (!baseId || baseId === '__inherit__') return;
        sel.disabled = true;
        if (modelSel) modelSel.disabled = true;
        try {
          const resolved = typeof resolveModelFamilyRoute === 'function'
            ? resolveModelFamilyRoute(baseId, nextEffort)
            : { modelId: baseId, effort: nextEffort };
          await saveSessionModelOverride(key, { model: resolved.modelId, effort: resolved.effort });
          showConsoleToast(`✅ 已将 ${key} 思考强度设为 ${resolved.effort}`);
        } catch (err) {
          sel.value = prev;
          showConsoleToast('❌ 思考强度切换失败：' + (err?.message || err));
          void renderV2WakeMonitor();
        }
      });
    });

    listEl.querySelectorAll('[data-group-wake-preset]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const key = sel.dataset.groupWakePreset;
        const preset = String(sel.value || 'inherit').trim() || 'inherit';
        const prev = sel.dataset.prevPreset || 'inherit';
        const labelMap = { inherit: '跟随全局档位', at_only: '🔕 仅 @ 唤醒', eco: '🌱 省流潜水', balanced: '⚖️ 均衡默认', lively: '🔥 活跃互动' };
        sel.disabled = true;
        try {
          const res = await api('/api/socialV2/session-wake', 'POST', { key, preset });
          if (res && res.ok) {
            showConsoleToast(`✅ 已将 ${key} 设为「${labelMap[preset] || preset}」`);
            if (typeof refreshSessions === 'function') void refreshSessions();
            void renderV2WakeMonitor();
          } else {
            sel.value = prev;
            showConsoleToast('❌ 切换失败：' + (res?.error || '未知错误'));
          }
        } catch (err) {
          sel.value = prev;
          showConsoleToast('❌ 切换失败：' + (err?.message || err));
        } finally {
          sel.disabled = false;
        }
      });
    });

    listEl.querySelectorAll('[data-wake-open-detail]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.wakeOpenDetail;
        if (!key) return;
        if (typeof setConsolePage === 'function') setConsolePage('sessions', { focus: true });
        if (typeof refreshSessions === 'function') {
          try { await refreshSessions(); } catch {}
        }
        if (typeof openSessionDetailDrawer === 'function') {
          void openSessionDetailDrawer(key);
        }
      });
    });

    upgradeLgGlassSliders(listEl);
    const groupWakeTimers = new Map();
    const saveGroupWakeForKey = async (key) => {
      const sl = [...listEl.querySelectorAll('[data-group-prob-slider]')].find((el) => el.dataset.groupProbSlider === key);
      const hrInp = [...listEl.querySelectorAll('[data-group-hour-input]')].find((el) => el.dataset.groupHourInput === key);
      const stSpan = [...listEl.querySelectorAll('[data-group-save-status]')].find((el) => el.dataset.groupSaveStatus === key);
      const btn = [...listEl.querySelectorAll('[data-group-save-wake]')].find((el) => el.dataset.groupSaveWake === key);
      const prob = Number((Math.max(0, Math.min(30, Number(sl?.value) || 0)) / 100).toFixed(2));
      const rawHr = hrInp?.value?.trim() || '';
      const customHr = rawHr === '' ? 0 : Math.min(200, Math.max(0, Math.round(Number(rawHr) || 0)));
      if (btn) btn.disabled = true;
      if (stSpan) stSpan.textContent = '保存中…';
      try {
        const res = await api('/api/socialV2/wake-config', 'POST', {
          key,
          config: {
            mode: 'diving',
            maxWakePerHour: customHr,
            triggers: { anyMessage: false, probability: prob, atMention: true, nameMention: true, poke: true, question: false },
          },
        });
        if (res && res.ok) {
          if (stSpan) stSpan.textContent = '✅ 已保存';
          showConsoleToast(`✅ 已自动保存 ${key} 独立频率（${Math.round(prob * 100)}%${customHr > 0 ? `，上限 ${customHr} 次/时` : '，上限跟随全局'}）`);
          void renderV2WakeMonitor();
        } else {
          if (stSpan) stSpan.textContent = '❌ 失败';
          showConsoleToast('❌ 保存失败：' + (res?.error || '未知错误'));
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    const scheduleGroupWakeSave = (key, delayMs = 280) => {
      const prev = groupWakeTimers.get(key);
      if (prev) clearTimeout(prev);
      groupWakeTimers.set(key, setTimeout(() => {
        groupWakeTimers.delete(key);
        void saveGroupWakeForKey(key);
      }, delayMs));
    };

    listEl.querySelectorAll('[data-group-prob-slider]').forEach((sl) => {
      setLgSliderPct(sl);
      sl.addEventListener('input', () => {
        setLgSliderPct(sl);
        const lbl = [...listEl.querySelectorAll('[data-group-prob-label]')].find((el) => el.dataset.groupProbLabel === sl.dataset.groupProbSlider);
        if (lbl) lbl.textContent = `${sl.value}%`;
      });
      sl.addEventListener('change', () => scheduleGroupWakeSave(sl.dataset.groupProbSlider, 260));
    });
    listEl.querySelectorAll('[data-group-hour-input]').forEach((inp) => {
      inp.addEventListener('change', () => scheduleGroupWakeSave(inp.dataset.groupHourInput, 260));
    });
    listEl.querySelectorAll('[data-group-save-wake]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.groupSaveWake;
        const prev = groupWakeTimers.get(key);
        if (prev) { clearTimeout(prev); groupWakeTimers.delete(key); }
        void saveGroupWakeForKey(key);
      });
    });

    listEl.querySelectorAll('[data-wake-reset-diving]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.wakeResetDiving;
        const prob = Number(btn.dataset.wakeProb ?? 0.05) || 0;
        const res = await api('/api/socialV2/wake-config', 'POST', {
          key,
          config: { mode: 'diving', triggers: { anyMessage: false, probability: prob, atMention: true, nameMention: true, poke: true, question: false } },
        });
        if (res && res.ok) {
          showConsoleToast(`🌙 已将 ${key} 强制切回省流潜水（概率 ${Math.round(prob * 100)}%）`);
          void renderV2WakeMonitor();
        } else {
          showConsoleToast('❌ 操作失败：' + (res?.error || '未知错误'));
        }
      });
    });

    listEl.querySelectorAll('[data-wake-reset-quota]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.wakeResetQuota;
        const res = await api('/api/socialV2/wake-quota-reset', 'POST', { key });
        if (res && res.ok) {
          showConsoleToast(`↻ 已清零 ${key} 本小时唤醒计数`);
          void renderV2WakeMonitor();
        } else {
          showConsoleToast('❌ 清零失败：' + (res?.error || '未知错误'));
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="meta err">监控读取失败：${esc(err?.message ?? err)}</div>`;
  }
}

  const __pub = { evaluateObQuotaRisk, openV2PresetEditor, closeV2PresetEditor, saveV2CustomPreset, applyV2CustomPresetById, renameV2CustomPresetById, deleteV2CustomPresetById, submitV2PresetEditor, applyV2WakeEcoPreset, renderV2WakeMonitor };

  if (AYL) {
    AYL.exportGlobal(__pub, 'services/social-v2-presets');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/social-v2-presets', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
