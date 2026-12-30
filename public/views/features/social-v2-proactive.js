(function initView_features_social_v2_proactive(globalScope) {
  const __run = function (AYL) {
// ── 二代社交主动群聊选择、主人主动关怀日程、分段滑块、TTS 声线配置与回复节奏预设控制器 ──
const proactiveGroupsApi = '/api/whitelist/proactive-groups';
const proactiveGroupWrites = new Set();
let proactiveGroupPageVersion = 0;

async function openProactiveGroups() {
  const version = ++proactiveGroupPageVersion;
  const hub = document.getElementById('v2FeatureHub');
  const page = document.getElementById('v2GroupProactivePage');
  const status = document.getElementById('v2GroupProactiveStatus');
  const list = document.getElementById('v2GroupProactiveList');
  const opPage = document.getElementById('v2OwnerProactivePage');
  const mcPage = document.getElementById('v2MusicConfigPage');
  if (!hub || !page || !status || !list) return;
  if (opPage) { stopOwnerProactiveTimers(); opPage.hidden = true; }
  if (mcPage) mcPage.hidden = true;
  hub.hidden = true;
  page.hidden = false;
  list.replaceChildren();
  status.textContent = '正在读取群白名单…';
  document.getElementById('v2GroupProactiveBack')?.focus({ preventScroll: true });
  window.animateSubPanel?.(page);
  try {
    await Promise.allSettled([...proactiveGroupWrites]);
    const r = await api(proactiveGroupsApi);
    if (version !== proactiveGroupPageVersion) return;
    if (!r?.ok) throw new Error(r?.error || '读取失败');
    if (!Array.isArray(r.groups) || !r.groups.length) {
      status.textContent = '群白名单为空。请先到「群聊与好友」添加白名单群聊。';
      return;
    }
    status.textContent = r.masterEnabled
      ? '只在下方已开启的群里主动冒泡（即时保存生效）。'
      : '总开关已关闭。可预先选群，打开「群聊主动冒泡」总开关后生效。';
    list.innerHTML = r.groups.map(({ id, name, enabled }) =>
      `<div class="v2-feat${enabled ? '' : ' is-off'}"><div class="v2-feat-main"><strong>${esc(name || ('群 ' + id))}</strong>`
      + `<div class="v2-feat-desc">${esc(name ? `群号 ${id}` : id)}</div>`
      + `</div><label class="v2-switch" title="${enabled ? '点击关闭' : '点击开启'}"><input type="checkbox" role="switch" aria-checked="${enabled ? 'true' : 'false'}" data-proactive-group="${esc(id)}" aria-label="${esc((name || '群') + ' ' + id + ' 主动冒泡')}"${enabled ? ' checked' : ''}><span></span></label></div>`
    ).join('');
    window.staggerRevealCards?.(Array.from(list.children).slice(0, 24), { baseDelay: 0, stepMs: 20, maxDelay: 180 });
  } catch (err) {
    if (version === proactiveGroupPageVersion) status.textContent = '读取群白名单失败：' + (err?.message ?? err);
  }
}

function closeProactiveGroups(restoreFocus = true) {
  ++proactiveGroupPageVersion;
  const page = document.getElementById('v2GroupProactivePage');
  const hub = document.getElementById('v2FeatureHub');
  if (page) page.hidden = true;
  if (hub) hub.hidden = false;
  if (restoreFocus && hub) {
    window.animateSubPanel?.(hub);
    hub.querySelector('[data-open-proactive-groups]')?.focus({ preventScroll: true });
  }
}

async function saveProactiveGroup(input) {
  if (input.__lgSaving) return;
  const enabled = input.checked;
  input.__lgSaving = true;
  const swWrap = input.closest('label.v2-switch');
  swWrap?.classList.add('is-toggle-saving');
  if (swWrap) swWrap.title = enabled ? '点击关闭' : '点击开启';
  input.setAttribute('aria-checked', String(enabled));
  input.closest('.v2-feat')?.classList.toggle('is-off', !enabled);
  try {
    const r = await api(proactiveGroupsApi, 'POST', { groupId: input.dataset.proactiveGroup, enabled });
    if (!r?.ok) throw new Error(r?.error || '保存失败');
    showConsoleToast(enabled ? '✅ 已开启该群主动冒泡' : '⏸ 已关闭该群主动冒泡');
  } catch (err) {
    input.checked = !enabled;
    input.setAttribute('aria-checked', String(!enabled));
    if (swWrap) swWrap.title = !enabled ? '点击关闭' : '点击开启';
    input.closest('.v2-feat')?.classList.toggle('is-off', enabled);
    window.__lgToggleEngine?.syncInput?.(input);
    showConsoleToast('❌ 分群主动冒泡保存失败：' + (err?.message ?? err));
  } finally {
    input.__lgSaving = false;
    swWrap?.classList.remove('is-toggle-saving');
  }
}

document.getElementById('v2HubBody')?.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-open-proactive-groups]')) void openProactiveGroups();
  if (ev.target.closest('[data-open-proactive-owner]')) {
    if (typeof setConsolePage === 'function') {
      setConsolePage('autonomy', { focus: true });
    } else if (typeof window.setConsolePage === 'function') {
      window.setConsolePage('autonomy', { focus: true });
    } else {
      void openOwnerProactivePage();
    }
  }
  if (ev.target.closest('[data-open-music-config]') && typeof openMusicConfigPage === 'function') void openMusicConfigPage();
});
document.getElementById('v2GroupProactiveBack')?.addEventListener('click', () => closeProactiveGroups());

// ── 管理员私聊主动搭话已统一迁至「自驱中心 v3.0」（旧独立调试页已剥离） ────────
function stopOwnerProactiveTimers() {}
async function openOwnerProactivePage() {
  if (typeof setConsolePage === 'function') setConsolePage('autonomy', { focus: true });
  else if (typeof window.setConsolePage === 'function') window.setConsolePage('autonomy', { focus: true });
}
function closeOwnerProactivePage() {}
document.getElementById('v2GroupProactiveList')?.addEventListener('change', (ev) => {
  const input = ev.target.closest('[data-proactive-group]');
  if (!input) return;
  const write = saveProactiveGroup(input);
  proactiveGroupWrites.add(write);
  void write.finally(() => proactiveGroupWrites.delete(write));
});
document.getElementById('v2HubFilters')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-hub-filter]');
  if (!btn) return;
  v2HubFilter = btn.dataset.hubFilter;
  renderV2FeatureHub({ animate: true });
});
document.getElementById('v2HubSearch')?.addEventListener('input', (ev) => {
  v2HubQuery = String(ev.target.value || '').trim().toLowerCase();
  renderV2FeatureHub();
});
document.getElementById('v2RemindersDetails')?.addEventListener('toggle', function () {
  if (this.open && typeof refreshReminders === 'function') void refreshReminders();
});
// 新人欢迎的模式与模板已移入功能卡片：修改后单独即时保存。
for (const id of ['v2GroupWelcomeMode', 'v2GroupWelcomeTemplate']) {
  document.getElementById(id)?.addEventListener('change', async () => {
    if (typeof window !== 'undefined' && window.__v2HydratingForm) return;
    try {
      const r = await api('/api/socialV2/config', 'POST', {
        groupWelcome: {
          mode: document.getElementById('v2GroupWelcomeMode')?.value === 'ai' ? 'ai' : 'template',
          template: (document.getElementById('v2GroupWelcomeTemplate')?.value || '').trim() || '欢迎 {name} 进群玩呀~',
        },
        activePreset: '',
      });
      if (r?.ok) markV2ManualPresetState();
      showConsoleToast(r?.ok ? '✅ 新人欢迎设置已自动保存' : ('❌ 保存失败：' + (r?.error || '未知错误')));
    } catch (err) {
      showConsoleToast('❌ 保存失败：' + (err?.message ?? err));
    }
  });
}
// 对话合并等待期、独立私聊防抢话等待期与最长等待秒数：边界修正后单独即时保存，卡片框与高级设置框双向联动。
for (const id of ['v2MessageMergeWaitSec', 'v2PrivateMergeWaitCardSec', 'v2PrivateMergeWaitSec', 'v2MessageMergeMaxWaitSec']) {
  document.getElementById(id)?.addEventListener('change', async (ev) => {
    if (typeof window !== 'undefined' && window.__v2HydratingForm) return;
    const waitEl = document.getElementById('v2MessageMergeWaitSec');
    const privCardEl = document.getElementById('v2PrivateMergeWaitCardSec');
    const privAdvEl = document.getElementById('v2PrivateMergeWaitSec');
    const maxEl = document.getElementById('v2MessageMergeMaxWaitSec');
    if (!waitEl || !maxEl) return;
    let waitSec = Number(waitEl.value);
    if (!Number.isFinite(waitSec)) waitSec = 2;
    waitSec = Math.min(30, Math.max(0.5, Math.round(waitSec * 10) / 10));
    const privSrcEl = ev?.target?.id === 'v2PrivateMergeWaitSec' ? privAdvEl : (privCardEl || privAdvEl);
    let privSec = Number(privSrcEl?.value);
    if (!Number.isFinite(privSec) || privSec <= 0) privSec = 0.6;
    privSec = Math.min(30, Math.max(0.2, Math.round(privSec * 10) / 10));
    let maxSec = Number(maxEl.value);
    if (!Number.isFinite(maxSec)) maxSec = 10;
    maxSec = Math.min(60, Math.max(Math.max(waitSec, 1), Math.round(maxSec)));
    waitEl.value = String(waitSec);
    if (privCardEl) privCardEl.value = String(privSec);
    if (privAdvEl) privAdvEl.value = String(privSec);
    maxEl.value = String(maxSec);
    try {
      const r = await api('/api/socialV2/config', 'POST', {
        wake: {
          messageMergeWaitMs: Math.round(waitSec * 1000),
          privateMessageMergeWaitMs: Math.round(privSec * 1000),
          messageMergeMaxWaitMs: Math.round(maxSec * 1000),
        },
        activePreset: '',
      });
      if (r?.ok) markV2ManualPresetState();
      showConsoleToast(r?.ok ? `✅ 合并与防抢话已自动保存（群聊 ${waitSec}s / 私聊 ${privSec}s / 最长 ${maxSec}s）` : ('❌ 保存失败：' + (r?.error || '未知错误')));
    } catch (err) {
      showConsoleToast('❌ 保存失败：' + (err?.message ?? err));
    }
  });
}
// 结束前蹲守观察时长：边界修正后单独即时保存，卡片框与高级设置框双向联动。
for (const id of ['v2PreSleepWaitCardMin', 'v2PreSleepWaitMin']) {
  document.getElementById(id)?.addEventListener('change', async (ev) => {
    if (typeof window !== 'undefined' && window.__v2HydratingForm) return;
    let minVal = Number(ev.target?.value);
    if (!Number.isFinite(minVal) || minVal <= 0) minVal = 5;
    minVal = Math.min(30, Math.max(0.5, Math.round(minVal * 10) / 10));
    syncPreSleepWaitUi(minVal);
    try {
      const r = await api('/api/socialV2/config', 'POST', {
        wake: { preSleepWaitMs: Math.round(minVal * 60000) },
        activePreset: '',
      });
      if (r?.ok) markV2ManualPresetState();
      showConsoleToast(r?.ok ? `✅ 结束前蹲守时长已设为 ${formatPreSleepHintText(minVal)}` : ('❌ 保存失败：' + (r?.error || '未知错误')));
    } catch (err) {
      showConsoleToast('❌ 保存失败：' + (err?.message ?? err));
    }
  });
}
// 高级参数里直接改源开关时，同步刷新功能卡片状态。
document.getElementById('section-social-v2')?.addEventListener('change', (ev) => {
  if (ev.target?.closest?.('#v2FeatureHub, #v2GroupProactivePage, #v2OwnerProactivePage, #v2MusicConfigPage')) return;
  if (ev.target?.type === 'checkbox') renderV2FeatureHub();
});

// 一级 5 标签切换（预设与唤醒 / 群聊白名单 / 功能与工具 / 高级参数 / 扩展玩法；黑话词库已迁入「世界的尽头」）
var currentV2MainTab = currentV2MainTab || 'wake';
var __v2FeatureHubDeferTimer = 0;
function setV2MainTab(targetTab, { animate = true, subTarget = '' } = {}) {
  if (targetTab === 'slang') {
    if (typeof setConsolePage === 'function') setConsolePage('world-end', { target: 'section-slang' });
    return;
  }
  const validTabs = ['wake', 'sessions', 'features', 'advanced', 'addons'];
  const prevTab = currentV2MainTab || 'wake';
  const nextTab = validTabs.includes(targetTab) ? targetTab : 'wake';
  const onV2Page = typeof currentConsolePage === 'string' && currentConsolePage === 'social-v2';
  const motion = typeof window.resolveTabDirection === 'function'
    ? window.resolveTabDirection(validTabs, prevTab, nextTab)
    : { dir: 1, span: 1, changed: prevTab !== nextTab };
  currentV2MainTab = nextTab;
  if (__v2FeatureHubDeferTimer) {
    clearTimeout(__v2FeatureHubDeferTimer);
    __v2FeatureHubDeferTimer = 0;
  }
  const gpPage = document.getElementById('v2GroupProactivePage');
  if (gpPage && !gpPage.hidden) closeProactiveGroups(false);
  const opPage = document.getElementById('v2OwnerProactivePage');
  if (opPage && !opPage.hidden) closeOwnerProactivePage(false);
  const mcPage = document.getElementById('v2MusicConfigPage');
  if (mcPage && !mcPage.hidden) {
    if (typeof closeMusicConfigPage === 'function') closeMusicConfigPage(false);
    else mcPage.hidden = true;
  }
  document.querySelectorAll('#v2MainTabs [data-v2-main-tab]').forEach((b) => {
    const active = b.dataset.v2MainTab === nextTab;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  });
  // Read-Before-Write：在下方切换面板 hidden 之前先行读取标签几何信息启动滑块，消除强制同步重排
  document.getElementById('v2MainTabs')?.__lgSeg?.sync();
  const v2Sec = document.getElementById('section-social-v2');
  const factSec = document.getElementById('section-v2-factcheck');
  const trpgSec = document.getElementById('section-v2-trpg');
  const qzoneSec = document.getElementById('section-v2-qzone');
  const slangSec = document.getElementById('section-slang');
  const sessionsJumpNav = document.getElementById('sessionsJumpNav');
  const wlHubSec = document.getElementById('section-whitelist-hub');
  const sessSec = document.getElementById('section-sessions');
  const sessToolsSec = document.getElementById('section-sessions-v2-tools');
  const wlSaveBar = document.getElementById('wlSaveBar');
  const sessionsEls = [sessionsJumpNav, wlHubSec, sessSec, sessToolsSec, wlSaveBar];
  const prevPanels = [];
  document.querySelectorAll('#section-social-v2 [data-v2-panel]').forEach((p) => {
    if (!p.hidden) prevPanels.push(p);
  });
  if (factSec && !factSec.hidden) prevPanels.push(factSec);
  if (trpgSec && !trpgSec.hidden) prevPanels.push(trpgSec);
  if (qzoneSec && !qzoneSec.hidden) prevPanels.push(qzoneSec);
  if (slangSec && !slangSec.hidden) prevPanels.push(slangSec);
  for (const el of sessionsEls) {
    if (el && !el.hidden) prevPanels.push(el);
  }

  let shownPanel = null;
  const showSessions = onV2Page && nextTab === 'sessions';
  const showAddons = onV2Page && nextTab === 'addons';
  const showSlang = onV2Page && nextTab === 'slang';
  const shouldAnim = Boolean(animate && onV2Page && motion.changed && typeof window.transitionSubTabPanels === 'function');
  const applyDom = () => {
    if (v2Sec) {
      v2Sec.dataset.activeV2Tab = nextTab;
      v2Sec.classList.toggle('is-addons-only', nextTab === 'sessions' || nextTab === 'addons' || nextTab === 'slang');
    }
    document.querySelectorAll('#section-social-v2 [data-v2-panel]').forEach((panel) => {
      const match = panel.dataset.v2Panel === nextTab;
      panel.hidden = !match;
      if (match) shownPanel = panel;
    });
    if (factSec) factSec.hidden = !showAddons;
    if (trpgSec) trpgSec.hidden = !showAddons;
    if (qzoneSec) qzoneSec.hidden = !showAddons;
    if (slangSec) slangSec.hidden = !showSlang;
    if (showSessions) {
      if (subTarget && typeof window.revealSectionInSubTabs === 'function') {
        window.revealSectionInSubTabs('sessions', subTarget);
      } else if (typeof window.syncActivePageSubTabs === 'function') {
        window.syncActivePageSubTabs('sessions');
      } else {
        for (const el of sessionsEls) {
          if (el) el.hidden = el.id === 'section-sessions-v2-tools';
        }
      }
      if (typeof loadWhitelistConfig === 'function') void loadWhitelistConfig();
      if (typeof refreshSessions === 'function') void refreshSessions({ lightweight: false });
      if (!window.wlContactsAutoFetched && typeof fetchContactsQuietly === 'function') {
        window.wlContactsAutoFetched = true;
        void fetchContactsQuietly({ manual: false });
      }
      requestAnimationFrame(() => {
        if (typeof syncSessTabIndicators === 'function') syncSessTabIndicators({ immediate: true });
        if (typeof window.syncStudioSubtabInks === 'function') window.syncStudioSubtabInks({ animate: false });
      });
    } else {
      for (const el of sessionsEls) {
        if (el) el.hidden = true;
      }
    }
    if (showSlang) {
      if (typeof refreshSlang === 'function') void refreshSlang();
      if (typeof loadSlangConfig === 'function') void loadSlangConfig();
      requestAnimationFrame(() => {
        if (typeof syncSlangTabIndicator === 'function') syncSlangTabIndicator();
        if (typeof window.syncStudioSubtabInks === 'function') window.syncStudioSubtabInks({ animate: false });
      });
    }
    if (nextTab === 'features') {
      const hubBody = document.getElementById('v2HubBody');
      const hasExistingCards = Boolean(hubBody && hubBody.children && hubBody.children.length > 0);
      if (shouldAnim && hasExistingCards) {
        __v2FeatureHubDeferTimer = setTimeout(() => {
          __v2FeatureHubDeferTimer = 0;
          if (currentV2MainTab === 'features') renderV2FeatureHub({ animate: false });
        }, 165);
      } else {
        renderV2FeatureHub({ animate: false });
      }
      requestAnimationFrame(() => {
        document.getElementById('v2HubTabs')?.__lgSeg?.sync?.({ immediate: true });
      });
    }
  };

  if (shouldAnim) {
    window.transitionSubTabPanels({
      prevEls: prevPanels,
      nextEls: () => (
        showSessions
          ? sessionsEls.filter((el) => el && !el.hidden)
          : (showAddons ? [factSec, qzoneSec, trpgSec].filter(Boolean) : (showSlang ? [slangSec].filter(Boolean) : [shownPanel].filter(Boolean)))
      ),
      dir: motion.dir,
      span: motion.span,
      hostCard: null,
      animate: true,
      applyVisibility: applyDom,
    });
  } else {
    applyDom();
  }
}


document.getElementById('v2StickerSendProb')?.addEventListener('input', function () {
  const n = Number(this.value);
  const clamped = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
  const slider = document.getElementById('v2StickerProbSlider');
  if (slider) slider.value = String(Math.round(clamped * 100));
  if (typeof syncWakeSliderLabels === 'function') syncWakeSliderLabels();
  if (typeof updateV2PromptOverheadCard === 'function') updateV2PromptOverheadCard();
});


// ── 一键回复速度档位（⚡ 极速秒回 / 💬 轻快自然 / 🐢 拟真慢打）──────────────────
const V2_REPLY_SPEED_PRESETS = {
  instant: {
    label: '⚡ 极速秒回',
    summary: '私聊合并 0.5s / 群聊 0.8s · 条间 0.35~0.75s · 0 长停顿 · 首条即返',
    wake: { messageMergeWaitMs: 800, privateMessageMergeWaitMs: 500 },
    send: {
      burstIntervalMinMs: 350,
      burstIntervalMaxMs: 750,
      longGapProbability: 0,
      gapBaseMs: 300,
      gapPerCharMs: 10,
      stickerGapMs: 200,
      fastReturnAfterFirst: true,
    },
  },
  snappy: {
    label: '💬 轻快自然',
    summary: '私聊合并 0.6s / 群聊 1.2s · 条间 0.4~0.9s · 0 长停顿 · 首条即返',
    wake: { messageMergeWaitMs: 1200, privateMessageMergeWaitMs: 600 },
    send: {
      burstIntervalMinMs: 400,
      burstIntervalMaxMs: 900,
      longGapProbability: 0,
      gapBaseMs: 380,
      gapPerCharMs: 12,
      stickerGapMs: 240,
      fastReturnAfterFirst: true,
    },
  },
  realistic: {
    label: '🐢 拟真慢打',
    summary: '合并 2.0s · 条间 1.0~2.8s · 15% 长停顿 · 全发完返回',
    wake: { messageMergeWaitMs: 2000, privateMessageMergeWaitMs: 1500 },
    send: {
      burstIntervalMinMs: 1000,
      burstIntervalMaxMs: 2800,
      longGapProbability: 0.15,
      gapBaseMs: 800,
      gapPerCharMs: 20,
      stickerGapMs: 800,
      fastReturnAfterFirst: false,
    },
  },
};

function syncV2ReplySpeedPills(wakeCfg = {}, sendCfg = {}) {
  const longProb = Number(sendCfg.longGapProbability ?? 0);
  const maxGap = Number(sendCfg.burstIntervalMaxMs ?? 750);
  const mergeWait = Number(wakeCfg.messageMergeWaitMs ?? 2000);
  let activeKey = '';
  if (longProb <= 0.01 && maxGap <= 780 && mergeWait <= 900) activeKey = 'instant';
  else if (longProb <= 0.01 && maxGap <= 1000) activeKey = 'snappy';
  else if (longProb >= 0.1 || maxGap >= 2000) activeKey = 'realistic';
  document.querySelectorAll('[data-v2-speed-preset]').forEach((btn) => {
    const on = btn.dataset.v2SpeedPreset === activeKey;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const noteEl = document.getElementById('v2ReplySpeedNote');
  if (noteEl && activeKey && V2_REPLY_SPEED_PRESETS[activeKey]) {
    noteEl.textContent = `当前生效：${V2_REPLY_SPEED_PRESETS[activeKey].summary}`;
  }
}

let v2SpeedPresetApplying = false;
document.getElementById('v2ReplySpeedBar')?.addEventListener('click', async (ev) => {
  const btn = ev.target?.closest?.('[data-v2-speed-preset]');
  if (!btn || v2SpeedPresetApplying) return;
  const speedKey = btn.dataset.v2SpeedPreset;
  const preset = V2_REPLY_SPEED_PRESETS[speedKey];
  if (!preset) return;
  v2SpeedPresetApplying = true;
  document.querySelectorAll('[data-v2-speed-preset]').forEach((el) => {
    const on = el === btn;
    el.classList.toggle('is-active', on);
    el.setAttribute('aria-pressed', String(on));
  });
  const noteEl = document.getElementById('v2ReplySpeedNote');
  if (noteEl) noteEl.textContent = `当前生效：${preset.summary}`;
  try {
    const r = await api('/api/socialV2/config', 'POST', {
      wake: preset.wake,
      send: preset.send,
    });
    if (!r?.ok) throw new Error(r?.error || '保存失败');
    await loadV2Config({ preserveFocused: true });
    showConsoleToast(`✅ 已切换至「${preset.label}」：${preset.summary}`);
  } catch (err) {
    await loadV2Config({ preserveFocused: true });
    showConsoleToast('❌ 切换速度档位失败：' + (err?.message ?? err));
  } finally {
    v2SpeedPresetApplying = false;
  }
});

  const __pub = { closeProactiveGroups, stopOwnerProactiveTimers, closeOwnerProactivePage, setV2MainTab, syncV2ReplySpeedPills };
  const __live = [
    ['currentV2MainTab', () => currentV2MainTab, (v) => { currentV2MainTab = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'features/social-v2-proactive');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/social-v2-proactive', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
