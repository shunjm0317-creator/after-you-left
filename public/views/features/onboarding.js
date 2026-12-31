(function initView_features_onboarding(globalScope) {
  const __run = function (AYL) {
// ── OneBot v11 可视化接入向导逻辑 ──────────────────────────────────────────
let obPresetsCache = [];
let obCurrentPresetId = 'napcat-reverse';
let obCurrentMode = 'ws-reverse';
let obBridgePort = 3120;
let obAutoRedirectDone = false;
var obEditExpanded = false;
var obLastConnected = false;
var obActiveJumpTarget = 'section-onboarding-status';

function syncOnboardingSectionVisibility() {
  const onPage = typeof window.isBlueprintSubViewActive === 'function'
    ? window.isBlueprintSubViewActive('onboarding')
    : (typeof currentConsolePage === 'string' && currentConsolePage === 'onboarding');
  const statusSec = document.getElementById('section-onboarding-status');
  const connectSec = document.getElementById('section-onboarding-step2');
  const launcherSec = document.getElementById('section-onboarding-launcher');
  const wechatSec = document.getElementById('section-onboarding-wechat-dual');
  const wxMoectSec = document.getElementById('section-perception-wechat-moect');
  const checkSec = document.getElementById('section-onboarding-checklist');
  const watchdogSec = document.getElementById('section-after-you-watchdog');
  const jumpNav = document.getElementById('obJumpNav');
  const editBtn = document.getElementById('obStatusEditBtn');

  // 严禁跨页泄漏：非 QQ 与微信子视图时强制保持全部 onboarding 卡片隐藏！
  if (!onPage) {
    for (const el of [jumpNav, statusSec, connectSec, launcherSec, wechatSec, wxMoectSec, checkSec, watchdogSec]) {
      if (el) el.hidden = true;
    }
    return;
  }

  const liveConnected = Boolean(obLastConnected || (typeof lastKnownStatus !== 'undefined' && lastKnownStatus?.onebot?.connected));
  const tab = obActiveJumpTarget || 'section-onboarding-status';
  if (jumpNav) {
    jumpNav.hidden = false;
    jumpNav.querySelectorAll('[data-jump-target]').forEach((b) => {
      const active = b.dataset.jumpTarget === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    jumpNav.__lgSeg?.sync?.();
  }
  if (statusSec) statusSec.hidden = false;

  const showConnect = tab === 'section-onboarding-step2' || (tab === 'section-onboarding-status' && (!liveConnected || obEditExpanded));
  if (connectSec) connectSec.hidden = !showConnect;
  if (launcherSec) launcherSec.hidden = tab !== 'section-onboarding-launcher';
  if (wechatSec) wechatSec.hidden = tab !== 'section-onboarding-wechat-dual';
  if (wxMoectSec) {
    wxMoectSec.hidden = tab !== 'section-perception-wechat-moect';
    if (!wxMoectSec.hidden && typeof window.refreshExternalSourcesLists === 'function') {
      void window.refreshExternalSourcesLists();
    }
  }
  if (checkSec) checkSec.hidden = !(tab === 'section-onboarding-checklist' || (tab === 'section-onboarding-status' && liveConnected && !obEditExpanded));
  if (watchdogSec) {
    watchdogSec.classList.remove('persona-tab-hidden');
    watchdogSec.hidden = tab !== 'section-after-you-watchdog';
  }

  if (editBtn) {
    editBtn.hidden = !liveConnected;
    editBtn.textContent = showConnect ? '收起连接设置' : '修改连接';
  }
}
window.syncOnboardingSectionVisibility = syncOnboardingSectionVisibility;

window.setOnboardingSubTab = function (targetId, { animate = true } = {}) {
  const obOrder = ['section-onboarding-status', 'section-onboarding-step2', 'section-onboarding-launcher', 'section-onboarding-wechat-dual', 'section-perception-wechat-moect', 'section-onboarding-checklist', 'section-after-you-watchdog'];
  const prevTab = obActiveJumpTarget || 'section-onboarding-status';
  const nextTab = targetId || 'section-onboarding-status';
  const onObPage = typeof window.isBlueprintSubViewActive === 'function'
    ? window.isBlueprintSubViewActive('onboarding')
    : (typeof currentConsolePage === 'string' && currentConsolePage === 'onboarding');
  const motion = typeof window.resolveTabDirection === 'function'
    ? window.resolveTabDirection(obOrder, prevTab, nextTab)
    : { dir: 1, span: 1, changed: prevTab !== nextTab };
  const managed = ['section-onboarding-step2', 'section-onboarding-launcher', 'section-onboarding-wechat-dual', 'section-perception-wechat-moect', 'section-onboarding-checklist', 'section-after-you-watchdog']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const prevVisible = managed.filter((el) => !el.hidden);
  const applyDom = () => {
    obActiveJumpTarget = nextTab;
    if (obActiveJumpTarget === 'section-onboarding-step2') {
      obEditExpanded = true;
    } else if (obActiveJumpTarget === 'section-onboarding-status' && (obLastConnected || (typeof lastKnownStatus !== 'undefined' && lastKnownStatus?.onebot?.connected))) {
      obEditExpanded = false;
    }
    syncOnboardingSectionVisibility();
  };
  if (animate && onObPage && motion.changed && typeof window.transitionSubTabPanels === 'function') {
    window.transitionSubTabPanels({
      prevEls: prevVisible,
      nextEls: () => managed.filter((el) => !el.hidden),
      dir: motion.dir,
      span: motion.span,
      animate: true,
      applyVisibility: applyDom,
    });
  } else {
    applyDom();
  }
  if (obActiveJumpTarget === 'section-onboarding-step2') {
    requestAnimationFrame(() => document.getElementById('obModeTabs')?.__lgSeg?.sync?.({ immediate: true }));
  }
};

window.notifyOnebotLiveConnected = function (isConn) {
  const nextConn = Boolean(isConn);
  const justConnected = !obLastConnected && nextConn;
  if (nextConn) obLastConnected = true;
  if (justConnected) {
    obEditExpanded = false;
    if (obActiveJumpTarget === 'section-onboarding-step2') {
      obActiveJumpTarget = 'section-onboarding-status';
    }
  }
  syncOnboardingSectionVisibility();
};

const OB_MCP_DONE_STORAGE_KEY = 'hakimi.onboarding.mcpAllowDone';

function isObMcpAllowDone() {
  try {
    return window.localStorage?.getItem(OB_MCP_DONE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function setObMcpAllowDone(done) {
  try {
    if (done) window.localStorage?.setItem(OB_MCP_DONE_STORAGE_KEY, '1');
    else window.localStorage?.removeItem(OB_MCP_DONE_STORAGE_KEY);
  } catch {}
}

function renderObMcpChecklistItem() {
  const mcpItem = document.getElementById('obCheckMcp');
  const mcpTitle = document.getElementById('obCheckMcpTitle');
  const mcpBtn = document.getElementById('obMarkMcpDoneBtn');
  if (!mcpItem) return;
  const mcpDone = isObMcpAllowDone();
  if (mcpTitle) {
    mcpTitle.textContent = mcpDone ? '✅ MCP 权限放行规则（3 条）：已确认添加' : '⬜ MCP 权限放行规则（3 条）';
  }
  if (mcpBtn) {
    mcpBtn.textContent = mcpDone ? '↩ 标记为未完成' : '✅ 我已在客户端设置里添加';
  }
  mcpItem.classList.toggle('is-done', mcpDone);
  mcpItem.open = !mcpDone;
}

function renderObAgyChecklistItem(agyInfo) {
  const agyItem = document.getElementById('obCheckAgy');
  const agyTitle = document.getElementById('obCheckAgyTitle');
  const agyDesc = document.getElementById('obCheckAgyDesc');
  if (!agyItem) return;
  const bMode = agyInfo?.backendMode || 'auto';
  const ext = agyInfo?.externalApi || {};
  let ready = false;
  let titleTxt = '⬜ AI 引擎：尚未就绪';
  let descTxt = '未检测到运行中的反重力客户端、独立 agy CLI 或外部 API；请保持客户端开启，或前往模型与引擎设置配置。';
  if (bMode === 'openai-compat') {
    ready = Boolean(ext.openaiReady);
    titleTxt = ready ? `✅ AI 引擎：OpenAI 兼容 API 已就绪 (${ext.openaiModel || '自定义模型'})` : '⬜ AI 引擎：OpenAI 兼容 API 待填写密钥';
    descTxt = ready
      ? `直连 ${ext.openaiBaseUrl || 'OpenAI 兼容接口'}，完整保留角色卡、唤醒词与长期记忆。`
      : '请前往「模型与思考 -> AI 推理引擎」填写 Base URL、API Key 与默认模型。';
  } else if (bMode === 'gemini-api') {
    ready = Boolean(ext.geminiReady);
    titleTxt = ready ? `✅ AI 引擎：Google Gemini API 已就绪 (${ext.geminiModel || 'gemini-2.5-flash'})` : '⬜ AI 引擎：Google Gemini API 待填写密钥';
    descTxt = ready
      ? `通过 Google Gemini 官方 API 直连（模型 ${ext.geminiModel || 'gemini-2.5-flash'}），完整支持多模态看图与长期记忆。`
      : '请前往「模型与思考 -> AI 推理引擎」填写 Gemini API Key 与默认模型。';
  } else {
    ready = Boolean(agyInfo?.clientLsConnected || agyInfo?.binaryExists || ext.fallbackReady);
    const fbSuffix = ext.fallbackReady ? `（已开启 429 自动降级至 ${ext.effectiveFallbackProvider === 'gemini-api' ? 'Gemini API' : 'OpenAI 兼容 API'}）` : '';
    if (agyInfo?.clientLsConnected) {
      titleTxt = '✅ AI 引擎：客户端内置引擎已就绪';
      descTxt = `正在使用客户端内置引擎（${agyInfo.clientLsAddress || '本地连接'}），免装 CLI${fbSuffix}。`;
    } else if (agyInfo?.binaryExists) {
      titleTxt = '✅ AI 引擎：agy CLI 已就绪';
      descTxt = `已就绪（${agyInfo.resolvedBinaryPath || agyInfo.binaryPath || 'agy'}）${fbSuffix}。`;
    } else if (ext.fallbackReady) {
      titleTxt = '✅ AI 引擎：备用外部 API 守护已就绪';
      descTxt = `反重力未开启，但已配置 ${ext.effectiveFallbackProvider === 'gemini-api' ? 'Google Gemini API' : 'OpenAI 兼容 API'} 备用通道。`;
    }
  }
  if (agyTitle) agyTitle.textContent = titleTxt;
  if (agyDesc) agyDesc.textContent = descTxt;
  agyItem.classList.toggle('is-done', ready);
  agyItem.open = !ready;
}

function renderObChecklist(r, w) {
  renderObAgyChecklistItem(r?.agy);
  renderObMcpChecklistItem();

  const wlItem = document.getElementById('obCheckWhitelist');
  const wlTitle = document.getElementById('obCheckWhitelistTitle');
  const wlDesc = document.getElementById('obCheckWhitelistDesc');
  if (wlItem) {
    const groupsCnt = Array.isArray(w?.allow?.groups) ? w.allow.groups.length : 0;
    const privateCnt = Array.isArray(w?.allow?.private) ? w.allow.private.length : 0;
    const wlDone = groupsCnt > 0 || privateCnt > 0;
    if (wlTitle) {
      wlTitle.textContent = wlDone
        ? `✅ 白名单已配置（${groupsCnt} 个群 · ${privateCnt} 个私聊）`
        : '⬜ 白名单尚未配置（至少勾选 1 个群或好友）';
    }
    if (wlDesc) {
      wlDesc.textContent = wlDone
        ? '只有已勾选的群聊或私聊好友，才会接收和回复；可随时去白名单页增删。'
        : '默认安全白名单处于空置状态，请前往勾选允许发言的 QQ 群或好友。';
    }
    wlItem.classList.toggle('is-done', wlDone);
    wlItem.open = !wlDone;
  }
}

function buildObStatusChip(label, value, { warn = false } = {}) {
  const chip = document.createElement('span');
  chip.className = 'ob-status-chip' + (warn ? ' warn' : '');
  const lbl = document.createElement('span');
  lbl.textContent = label + ' ';
  const b = document.createElement('b');
  b.textContent = value;
  chip.append(lbl, b);
  return chip;
}

function renderObStatusCard(r, w) {
  const dotEl = document.getElementById('obStatusDot');
  const titleEl = document.getElementById('obStatusTitle');
  const subEl = document.getElementById('obStatusSub');
  const chipsEl = document.getElementById('obStatusChips');
  const editBtn = document.getElementById('obStatusEditBtn');
  const connectSec = document.getElementById('section-onboarding-step2');
  if (!dotEl || !titleEl || !subEl || !chipsEl || !connectSec) return;

  const ob = r?.onebot || {};
  const connected = Boolean(r?.health?.connected || (typeof lastKnownStatus !== 'undefined' && lastKnownStatus?.onebot?.connected));
  const isRev = ob.mode === 'ws-reverse';
  if (!obLastConnected && connected) {
    obEditExpanded = false;
    if (obActiveJumpTarget === 'section-onboarding-step2') {
      obActiveJumpTarget = 'section-onboarding-status';
    }
  }
  obLastConnected = connected;

  dotEl.className = 'ob-status-dot ' + (connected ? 'is-ok' : (isRev ? 'is-wait' : 'is-err'));
  titleEl.textContent = connected
    ? '机器人已连接'
    : (isRev ? '等待机器人反向连入' : '机器人尚未连接');

  if (r?.self?.user_id != null) {
    subEl.textContent = r.self.nickname
      ? `${r.self.nickname} (${r.self.user_id})`
      : String(r.self.user_id);
  } else {
    subEl.textContent = connected ? '账号信息读取中' : '请在下方完成连接配置';
  }
  subEl.className = 'meta';

  chipsEl.replaceChildren();
  const presetObj = obPresetsCache.find((x) => x.id === ob.preset);
  let fwText = presetObj?.title || ob.preset || '未选择';
  if (r?.implementation?.app_name) {
    const ver = r.implementation.app_version ? ` ${r.implementation.app_version}` : '';
    fwText += ` · ${r.implementation.app_name}${ver}`;
  }
  chipsEl.appendChild(buildObStatusChip('框架', fwText));

  const modeLabel = isRev ? '反向 WS' : (ob.mode === 'hybrid' ? '正向 WS + HTTP' : '正向 WS');
  let addrText = isRev ? (r?.reverseWsUrl || '') : (ob.wsUrl || '未填');
  if (ob.mode === 'hybrid' && ob.httpUrl) addrText += ` + ${ob.httpUrl}`;
  chipsEl.appendChild(buildObStatusChip('连接', `${modeLabel} ${addrText}`.trim()));

  chipsEl.appendChild(buildObStatusChip('Token', ob.hasToken ? '已设置' : '未设置', { warn: !ob.hasToken }));

  const groupsCnt = Array.isArray(w?.allow?.groups) ? w.allow.groups.length : 0;
  const privateCnt = Array.isArray(w?.allow?.private) ? w.allow.private.length : 0;
  chipsEl.appendChild(buildObStatusChip('白名单', `${groupsCnt} 个群 · ${privateCnt} 个私聊`, { warn: groupsCnt === 0 && privateCnt === 0 }));

  let agyText = '未就绪';
  let agyWarn = true;
  const agyModeNow = r?.agy?.backendMode || 'auto';
  const agyExtNow = r?.agy?.externalApi || {};
  if (agyModeNow === 'openai-compat') {
    agyText = agyExtNow.openaiReady ? `OpenAI API (${agyExtNow.openaiModel || '就绪'})` : 'OpenAI API 待配置';
    agyWarn = !agyExtNow.openaiReady;
  } else if (agyModeNow === 'gemini-api') {
    agyText = agyExtNow.geminiReady ? `Gemini API (${agyExtNow.geminiModel || '就绪'})` : 'Gemini API 待配置';
    agyWarn = !agyExtNow.geminiReady;
  } else if (r?.agy?.quotaFallbackActive) {
    agyText = `429 备用接管 (${r.agy.quotaFallbackBackend === 'gemini-api' ? 'Gemini' : 'OpenAI'})`;
    agyWarn = false;
  } else if (r?.agy?.clientLsConnected) {
    agyText = '客户端内置引擎就绪';
    agyWarn = false;
  } else if (r?.agy?.binaryExists) {
    agyText = 'agy CLI 就绪';
    agyWarn = false;
  } else if (agyExtNow.fallbackReady) {
    agyText = '备用 API 已就绪';
    agyWarn = false;
  }
  chipsEl.appendChild(buildObStatusChip('AI 引擎', agyText, { warn: agyWarn }));

  const manualDetails = document.getElementById('obManualPresetDetails');
  if (manualDetails) {
    manualDetails.open = !connected;
  }
  syncOnboardingSectionVisibility();
}

function syncObModeVisibility(mode, { animate = false } = {}) {
  const prevMode = obCurrentMode || 'ws-reverse';
  obCurrentMode = mode || 'ws-reverse';
  const motion = typeof window.resolveTabDirection === 'function'
    ? window.resolveTabDirection(['ws-reverse', 'ws-forward', 'hybrid'], prevMode, obCurrentMode)
    : { dir: 1, span: 1, changed: prevMode !== obCurrentMode };
  document.querySelectorAll('#obModeTabs [data-ob-mode]').forEach((btn) => {
    const active = btn.dataset.obMode === obCurrentMode;
    btn.classList.toggle('active', active);
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.getElementById('obModeTabs')?.__lgSeg?.sync();
  const revBox = document.getElementById('obReverseBox');
  const fwdBox = document.getElementById('obForwardBox');
  const httpBox = document.getElementById('obHttpBox');
  const boxes = [revBox, fwdBox, httpBox].filter(Boolean);
  const prevVisible = boxes.filter((b) => !b.hidden);
  const applyDom = () => {
    if (revBox) revBox.hidden = obCurrentMode !== 'ws-reverse';
    if (fwdBox) fwdBox.hidden = obCurrentMode === 'ws-reverse';
    if (httpBox) httpBox.hidden = obCurrentMode !== 'hybrid';
    const copyOqqBtn = document.getElementById('obCopyOpenqqJsonBtn');
    if (copyOqqBtn) copyOqqBtn.hidden = !(obCurrentMode === 'ws-reverse' && String(obCurrentPresetId).startsWith('openqq'));
    updateObReverseUrlPreview();
  };
  if (animate && motion.changed && typeof window.transitionSubTabPanels === 'function') {
    window.transitionSubTabPanels({
      prevEls: prevVisible,
      nextEls: () => boxes.filter((b) => !b.hidden),
      dir: motion.dir,
      span: motion.span,
      hostCard: document.getElementById('section-onboarding-step2'),
      animate: true,
      applyVisibility: applyDom,
    });
  } else {
    applyDom();
  }
}

function updateObReverseUrlPreview() {
  const rawPath = (document.getElementById('obReversePath').value || '/onebot/v11/ws').trim();
  const normPath = (rawPath.startsWith('/') ? rawPath : '/' + rawPath).replace(/\/+$/, '') || '/onebot/v11/ws';
  document.getElementById('obReverseUrlText').textContent = `ws://127.0.0.1:${obBridgePort}${normPath}`;
}

function renderObGuide(preset, { animate = false } = {}) {
  if (!preset) return;
  document.getElementById('obGuideTitle').textContent = `📖 ${preset.title} · 配置步骤`;
  const ol = document.getElementById('obGuideSteps');
  ol.replaceChildren();
  const revUrl = document.getElementById('obReverseUrlText').textContent;
  for (const step of (preset.steps || [])) {
    const li = document.createElement('li');
    li.textContent = String(step).replaceAll('ws://127.0.0.1:3100/onebot/v11/ws', revUrl).replaceAll('ws://127.0.0.1:3120/onebot/v11/ws', revUrl).replaceAll('Port 设为 3100', `Port 设为 ${obBridgePort}`);
    ol.appendChild(li);
  }
  if (animate && typeof window.staggerRevealCards === 'function') {
    if (typeof window.animateSubPanel === 'function') window.animateSubPanel(document.getElementById('obGuideBox'));
    window.staggerRevealCards(ol.querySelectorAll('li'), { baseDelay: 25, stepMs: 36, sortVisual: false });
  }
}

function renderObPresets() {
  const grid = document.getElementById('obPresetGrid');
  if (!grid) return;
  grid.replaceChildren();
  for (const p of obPresetsCache) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ob-preset-card' + (p.id === obCurrentPresetId ? ' active' : '');
    btn.innerHTML = `<div class="ob-preset-head"><span class="ob-preset-fw">${esc(p.title)}</span><span class="ob-preset-badge">${esc(p.badge || p.mode)}</span></div><div class="ob-preset-desc">${esc(p.summary || '')}</div>`;
    btn.addEventListener('click', () => {
      obCurrentPresetId = p.id;
      document.getElementById('obWsUrl').value = p.wsUrl || 'ws://127.0.0.1:3001';
      document.getElementById('obHttpUrl').value = p.httpUrl || '';
      document.getElementById('obReversePath').value = p.reversePath || '/onebot/v11/ws';
      syncObModeVisibility(p.mode, { animate: true });
      renderObPresets();
      renderObGuide(p, { animate: true });
    });
    grid.appendChild(btn);
  }
  const active = obPresetsCache.find((x) => x.id === obCurrentPresetId) || obPresetsCache[0];
  if (active) renderObGuide(active);
}

let obImportedHttpToken = '';

function collectObFormPayload() {
  return {
    preset: obCurrentPresetId,
    mode: obCurrentMode,
    wsUrl: document.getElementById('obWsUrl').value.trim(),
    httpUrl: document.getElementById('obHttpUrl').value.trim(),
    reversePath: document.getElementById('obReversePath').value.trim() || '/onebot/v11/ws',
    accessToken: document.getElementById('obAccessToken').value.trim(),
    httpAccessToken: obImportedHttpToken,
    clearToken: document.getElementById('obClearToken').checked,
    tokenInQuery: document.getElementById('obTokenInQuery').checked,
  };
}

async function loadOnboardingConfig() {
  try {
    const [r, w] = await Promise.all([api('/api/onebot/config'), api('/api/whitelist')]);
    if (r && r.ok) {
      obBridgePort = Number(r.consolePort) || 3120;
      obPresetsCache = Array.isArray(r.presets) ? r.presets : [];
      const ob = r.onebot || {};
      obCurrentPresetId = ob.preset || 'napcat-reverse';
      document.getElementById('obWsUrl').value = ob.wsUrl || '';
      document.getElementById('obHttpUrl').value = ob.httpUrl || '';
      document.getElementById('obReversePath').value = ob.reversePath || '/onebot/v11/ws';
      document.getElementById('obTokenInQuery').checked = Boolean(ob.tokenInQuery);
      document.getElementById('obClearToken').checked = false;
      document.getElementById('obAccessToken').value = '';
      obImportedHttpToken = '';
      const badge = document.getElementById('obTokenSavedBadge');
      badge.textContent = ob.hasToken
        ? (ob.hasHttpToken ? '🔒 当前已配置 WS + HTTP 双安全令牌（不修改请留空）' : '🔒 当前已配置安全令牌（不修改请留空）')
        : '（当前未设密码，本机直连可用）';
      badge.className = ob.hasToken ? 'meta ok' : 'meta';
      syncObModeVisibility(ob.mode || 'ws-reverse');
      const hadObPresets = Boolean(document.querySelector('#obPresetGrid .ob-preset-card'));
      renderObPresets();
      if (!hadObPresets && (typeof window.isBlueprintSubViewActive === 'function' ? window.isBlueprintSubViewActive('onboarding') : currentConsolePage === 'onboarding') && typeof window.staggerRevealCards === 'function') {
        window.staggerRevealCards(document.querySelectorAll('#obPresetGrid .ob-preset-card'), { baseDelay: 40, stepMs: 32, maxDelay: 380 });
      }

      if (r.agy) {
        const modeSel = document.getElementById('obAgyBackendMode');
        const bMode = r.agy.backendMode || 'auto';
        if (modeSel) modeSel.value = bMode;
        const cliRow = document.getElementById('obCliPathRow');
        if (cliRow) cliRow.hidden = bMode !== 'agy-cli';
        document.getElementById('obAgyBinInput').value = r.agy.binaryPath || '';
        renderExternalApiPanel(r.agy);
        renderBotAgyHomePanel(r.agy);
        renderAgyEngineBadge(r.agy);
      }
    }
    if (w) {
      if (typeof applySavedWhitelistSnapshot === 'function') {
        applySavedWhitelistSnapshot(w);
      } else {
        document.getElementById('obOwnerQQ').value = w.ownerQQ != null ? String(w.ownerQQ) : '';
        document.getElementById('obAllowGroups').value = (w.allow?.groups || []).join(', ');
        document.getElementById('obAllowPrivate').value = (w.allow?.private || []).join(', ');
      }
      if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
      if (typeof syncWlSaveBar === 'function') syncWlSaveBar();
      if (typeof renderUnifiedSessionsTable === 'function') renderUnifiedSessionsTable();
    }
    if (r && r.ok) {
      renderObStatusCard(r, w);
      renderObChecklist(r, w);
    }
    if (typeof loadGenericChannelConfig === 'function') void loadGenericChannelConfig();
  } catch (err) {
    // ignore transient load failure
  }
}


async function copyTextWithFallback(text) {
  const value = String(text ?? '');
  if (!value) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

function selectElementText(el) {
  if (!el || typeof window.getSelection !== 'function') return;
  try {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}
}

document.getElementById('gcSaveBtn')?.addEventListener('click', () => void saveGenericChannelConfig({ regenerateToken: false }));
document.getElementById('gcRegenTokenBtn')?.addEventListener('click', () => void saveGenericChannelConfig({ regenerateToken: true }));
document.getElementById('gcCopyHttpBtn')?.addEventListener('click', async () => {
  const txt = document.getElementById('gcHttpEndpoint')?.textContent || '';
  if (await copyTextWithFallback(txt)) showConsoleToast('已复制 HTTP Webhook 地址');
  else showConsoleToast('请直接选中框内地址按 Ctrl+C 复制');
});
document.getElementById('gcCopyWsBtn')?.addEventListener('click', async () => {
  const txt = document.getElementById('gcWsEndpoint')?.textContent || '';
  if (await copyTextWithFallback(txt)) showConsoleToast('已复制 WebSocket 地址');
  else showConsoleToast('请直接选中框内地址按 Ctrl+C 复制');
});

document.querySelectorAll('#obModeTabs [data-ob-mode]').forEach((btn) => {
  btn.addEventListener('click', () => syncObModeVisibility(btn.dataset.obMode, { animate: true }));
});
document.getElementById('obReversePath').addEventListener('input', () => {
  updateObReverseUrlPreview();
  const active = obPresetsCache.find((x) => x.id === obCurrentPresetId);
  if (active) renderObGuide(active);
});
document.getElementById('obCopyReverseBtn').addEventListener('click', async () => {
  const urlEl = document.getElementById('obReverseUrlText');
  const urlText = urlEl?.textContent || '';
  if (await copyTextWithFallback(urlText)) {
    showConsoleToast('已复制反向 WebSocket 地址：' + urlText);
  } else {
    selectElementText(urlEl);
    showConsoleToast('已为你选中反向 WS 地址，请直接按 Ctrl+C 复制');
  }
});
document.getElementById('obCopyOpenqqJsonBtn').addEventListener('click', async () => {
  const urlText = document.getElementById('obReverseUrlText').textContent;
  const tok = document.getElementById('obAccessToken').value.trim();
  const snippet = JSON.stringify({ enabled: true, url: urlText, token: tok }, null, 2);
  if (await copyTextWithFallback(snippet)) {
    showConsoleToast('已复制 OpenQQ reverseWs 配置项 JSON，可粘贴至 openqq.json 的 reverseWs 数组中');
  } else {
    showConsoleToast('复制失败，请手动复制反向 WS 地址');
  }
});
document.getElementById('obAccessToken').addEventListener('input', () => {
  // 手动编辑输入框时重置导入缓存的独立 HTTP 令牌，保持手动输入一致
  obImportedHttpToken = '';
});
document.getElementById('obImportLocalBtn').addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('obImportMsg');
  const customPath = document.getElementById('obImportPathInput').value.trim();
  msgEl.textContent = '正在扫描配置文件…';
  msgEl.className = 'meta';
  try {
    const r = await api('/api/onebot/import-local', 'POST', { path: customPath, preset: obCurrentPresetId });
    if (r.ok) {
      if (r.preset) obCurrentPresetId = r.preset;
      if (r.wsUrl) document.getElementById('obWsUrl').value = r.wsUrl;
      if (r.httpUrl !== undefined) document.getElementById('obHttpUrl').value = r.httpUrl;
      if (r.reversePath) document.getElementById('obReversePath').value = r.reversePath;
      obImportedHttpToken = r.httpAccessToken || '';
      if (r.accessToken) {
        document.getElementById('obAccessToken').value = r.accessToken;
        document.getElementById('obClearToken').checked = false;
      }
      syncObModeVisibility(r.mode || obCurrentMode);
      renderObPresets();
      const dualNote = obImportedHttpToken ? '（已同时读取独立的 WS 与 HTTP 双令牌）' : '';
      msgEl.textContent = `✅ 已从 ${r.framework} (${r.fileName}) 读取端口与令牌${dualNote}！请点下方「保存并立即重连」。`;
      msgEl.className = 'meta ok';
      showConsoleToast(`✅ 已导入 ${r.framework} 配置`);
    } else {
      msgEl.textContent = '⚠️ ' + (r.error || '未找到配置文件');
      msgEl.className = 'meta err';
    }
  } catch (err) {
    msgEl.textContent = '❌ ' + (err?.message ?? err);
    msgEl.className = 'meta err';
  } finally {
    this.disabled = false;
  }
});
document.getElementById('obToggleTokenVis').addEventListener('click', function () {
  const inp = document.getElementById('obAccessToken');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  this.textContent = show ? '隐藏' : '显示';
});
document.getElementById('obGenTokenBtn').addEventListener('click', () => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const tok = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const inp = document.getElementById('obAccessToken');
  inp.type = 'text';
  document.getElementById('obToggleTokenVis').textContent = '隐藏';
  inp.value = tok;
  document.getElementById('obClearToken').checked = false;
  showConsoleToast('已生成随机 Token，请同步粘贴到机器人网络配置并点击「保存并立即重连」');
});

function showObProbeBox(ok, htmlContent) {
  const box = document.getElementById('obProbeResult');
  box.hidden = false;
  box.className = 'ob-probe-result ' + (ok ? 'ok' : 'err');
  box.innerHTML = htmlContent;
}

document.getElementById('obTestConnBtn').addEventListener('click', async function () {
  this.disabled = true;
  const msg = document.getElementById('obSaveMsg');
  msg.textContent = '正在探测 OneBot 连接…';
  msg.className = 'meta';
  try {
    const r = await api('/api/onebot/test', 'POST', collectObFormPayload());
    if (r.ok) {
      const nick = r.self?.nickname ? `${esc(r.self.nickname)} (${esc(r.self.user_id)})` : esc(r.self?.user_id || '已响应');
      const ver = r.version?.app_name ? `${esc(r.version.app_name)} ${esc(r.version.app_version || '')}` : 'OneBot v11';
      const warnHtml = r.partialWarning ? `<div class="apple-fg-amber" style="margin-top:6px">⚠️ ${esc(r.partialWarning)}</div>` : '';
      showObProbeBox(true, `<b>✅ 连接测试成功！</b> 延迟 ${Number(r.latencyMs) || 0}ms · 登录账号：<b>${nick}</b> · 协议端：<code>${ver}</code>${warnHtml}`);
      msg.textContent = '✅ 测试通过';
      msg.className = 'meta ok';
    } else {
      showObProbeBox(false, `<b>⏳ 尚未连通：</b>${esc(r.hint || r.error || '请检查机器人客户端是否已启动并开启对应网络服务')}`);
      msg.textContent = '';
    }
  } catch (err) {
    showObProbeBox(false, `<b>❌ 测试出错：</b>${esc(err?.message ?? err)}`);
    msg.textContent = '';
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obSaveConnectBtn').addEventListener('click', async function () {
  this.disabled = true;
  const msg = document.getElementById('obSaveMsg');
  msg.textContent = '正在保存并热切换连接…';
  msg.className = 'meta';
  try {
    const r = await api('/api/onebot/config', 'POST', collectObFormPayload());
    if (r.ok) {
      const tr = r.transport || {};
      const isRev = (r.onebot && r.onebot.mode) === 'ws-reverse';
      if (tr.connected) {
        obEditExpanded = false;
        const nick = r.self?.nickname ? `${esc(r.self.nickname)} (${esc(r.self.user_id)})` : esc(r.self?.user_id || '在线');
        const ver = r.implementation?.app_name ? `${esc(r.implementation.app_name)} ${esc(r.implementation.app_version || '')}` : 'OneBot v11';
        const autoTip = r.autoImportedFrom ? ` · 已自动从本机 <code>${esc(r.autoImportedFrom)}</code> 同步令牌` : '';
        showObProbeBox(true, `<b>✅ 已保存并成功连上机器人！</b> 登录账号：<b>${nick}</b> · 协议端：<code>${ver}</code>${autoTip}`);
        msg.textContent = '✅ 已连接成功！现在可以往下拉取群列表了';
        msg.className = 'meta ok';
        showConsoleToast('✅ 已成功连上 OneBot 机器人');
      } else if (isRev) {
        showObProbeBox(true, `<b>📡 已保存反向 WebSocket 配置：</b>正在监听 <code>${esc(r.reverseWsUrl || '')}</code>，等待机器人主动连入…`);
        msg.textContent = '✅ 配置已保存，等待反向连入';
        msg.className = 'meta ok';
        showConsoleToast('反向 WebSocket 配置已生效');
      } else {
        const errDetail = esc(tr.lastError || '目标端口未响应或鉴权不匹配');
        showObProbeBox(false, `<b>⚠️ 配置已保存，但尚未连上机器人：</b>${errDetail}<div style="margin-top:6px">提示：请确认对应机器人已启动，或点击上方「📂 从本机配置文件导入」一键读取正确令牌后再保存。</div>`);
        msg.textContent = '⚠️ 已保存，但连接未成功（见上方原因）';
        msg.className = 'meta err';
        showConsoleToast('⚠️ 配置已保存，但连接未成功，请查看提示');
      }
      await loadOnboardingConfig();
      await refresh();
      if (!tr.connected) {
        setTimeout(() => { void loadOnboardingConfig(); void refresh(); }, 750);
      }
    } else {
      msg.textContent = '❌ ' + (r.error || '保存失败');
      msg.className = 'meta err';
    }
  } catch (err) {
    msg.textContent = '❌ ' + (err?.message ?? err);
    msg.className = 'meta err';
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obResetConnBtn').addEventListener('click', async function () {
  const confirmed = await uiConfirm('确定要断开当前 OneBot 连接并清空之前保存的连接方式、端口与 Access Token 吗？\n\n（不会影响白名单、AI 引擎、角色卡与聊天记忆）');
  if (!confirmed) return;

  this.disabled = true;
  const msg = document.getElementById('obSaveMsg');
  msg.textContent = '正在清理旧连接配置并断开连接…';
  msg.className = 'meta';
  try {
    const r = await api('/api/onebot/reset', 'POST', {});
    if (r.ok) {
      obEditExpanded = true;
      obImportedHttpToken = '';
      document.getElementById('obImportPathInput').value = '';
      document.getElementById('obAccessToken').value = '';
      document.getElementById('obWsUrl').value = '';
      document.getElementById('obHttpUrl').value = '';
      document.getElementById('obClearToken').checked = false;
      document.getElementById('obTokenInQuery').checked = false;
      const importMsg = document.getElementById('obImportMsg');
      if (importMsg) {
        importMsg.textContent = '只读解析端口与 Access Token 填入下方表单，不会修改原程序任何文件。';
        importMsg.className = 'meta';
      }
      showObProbeBox(
        true,
        '<b>🧹 已清理之前的连接方式并断开旧连接。</b><div style="margin-top:4px">白名单、AI 引擎与角色记忆均已保留；现在可以重新选择框架或点击上方「📂 读取并自动填入」再保存重连。</div>',
      );
      msg.textContent = '✅ 已清理旧连接方式';
      msg.className = 'meta ok';
      showConsoleToast('🧹 已清理旧 OneBot 连接配置');
      await loadOnboardingConfig();
      await refresh();
    } else {
      msg.textContent = '❌ ' + (r.error || '清理失败');
      msg.className = 'meta err';
    }
  } catch (err) {
    msg.textContent = '❌ ' + (err?.message ?? err);
    msg.className = 'meta err';
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obStatusEditBtn')?.addEventListener('click', () => {
  const connectSec = document.getElementById('section-onboarding-step2');
  const currentlyShown = Boolean(connectSec && !connectSec.hidden);
  if (currentlyShown) {
    obEditExpanded = false;
    if (obActiveJumpTarget === 'section-onboarding-step2') {
      obActiveJumpTarget = 'section-onboarding-status';
    }
  } else {
    obEditExpanded = true;
    obActiveJumpTarget = 'section-onboarding-step2';
  }
  syncOnboardingSectionVisibility();
  if (connectSec && !connectSec.hidden) {
    requestAnimationFrame(() => document.getElementById('obModeTabs')?.__lgSeg?.sync?.({ immediate: true }));
    if (typeof window.animateSubPanel === 'function') window.animateSubPanel(connectSec);
  }
});

document.getElementById('obStatusTestBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const subEl = document.getElementById('obStatusSub');
  if (subEl) {
    subEl.textContent = '正在探测 OneBot 连接…';
    subEl.className = 'meta';
  }
  try {
    const r = await api('/api/onebot/test', 'POST', {});
    if (r.ok) {
      if (subEl) {
        subEl.textContent = `✅ 连接正常 · 延迟 ${Number(r.latencyMs) || 0}ms`;
        subEl.className = 'meta ok';
      }
      showConsoleToast(`✅ 连接正常（${Number(r.latencyMs) || 0}ms）`);
    } else {
      const reason = r.hint || r.error || '请检查机器人客户端是否已启动并开启对应网络服务';
      if (subEl) {
        subEl.textContent = `❌ ${reason}`;
        subEl.className = 'meta err';
      }
      showConsoleToast('❌ 测试未连通');
    }
  } catch (err) {
    if (subEl) {
      subEl.textContent = `❌ ${err?.message ?? err}`;
      subEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

function renderBotAgyHomePanel(agyInfo) {
  if (!agyInfo) return;
  const chk = document.getElementById('obBotAgyHomeEnabled');
  const box = document.getElementById('obBotAgyHomeBox');
  const inp = document.getElementById('obBotAgyHomeInput');
  const credEl = document.getElementById('obBotAgyHomeCredStatus');
  const cmdEl = document.getElementById('obBotAgyHomeLoginCmd');
  const enabled = Boolean(agyInfo.botAgyHomeEnabled ?? agyInfo.botAgyHome);
  if (chk) chk.checked = enabled;
  if (box) box.hidden = !enabled;
  if (inp) {
    if (agyInfo.botAgyHomePath !== undefined) {
      inp.value = agyInfo.botAgyHomePath || '';
    }
    if (agyInfo.botAgyHomeDefault) {
      inp.placeholder = `留空默认使用：${agyInfo.botAgyHomeDefault}`;
    }
  }
  const st = agyInfo.botAgyHomeStatus || {};
  if (cmdEl && st.loginCommand) {
    cmdEl.textContent = st.loginCommand;
  }
  if (credEl) {
    const syncTime = st.lastSyncedAt
      ? ` · 上次同步 ${new Date(st.lastSyncedAt).toLocaleTimeString('zh-CN', { hour12: false })}`
      : '';
    if (st.hasCredentials) {
      credEl.textContent = `✅ 隔离目录登录凭据已就绪（共 ${st.credentialFilesCount || 1} 项认证文件，已自动剥离第三方 MCP 插件与 hooks.json${syncTime}）`;
      credEl.className = 'meta ok';
    } else if (st.desktopHasCredentials) {
      credEl.textContent = '💡 检测到桌面端已有登录态，保存开启时会自动同步（或点击下方「🔄 同步桌面端登录凭据」一键复用）';
      credEl.className = 'meta';
    } else {
      credEl.textContent = '⚠️ 隔离目录与桌面主目录均未检测到 CLI 登录凭据；请点击下方「🔑 终端引导隔离登录」或复制命令完成一次 agy login';
      credEl.className = 'meta err';
    }
  }
}

const EXT_OPENAI_PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
};

function syncExternalApiPanelVisibility({ animate = false } = {}) {
  const modeVal = document.getElementById('obAgyBackendMode')?.value || 'auto';
  const fallbackChecked = Boolean(document.getElementById('obAutoFallbackOnQuota')?.checked);
  const isDirectExt = modeVal === 'openai-compat' || modeVal === 'gemini-api';
  const showBox = isDirectExt || fallbackChecked;

  const toggleRow = document.getElementById('obQuotaFallbackToggleRow');
  if (toggleRow) toggleRow.hidden = isDirectExt;

  const box = document.getElementById('obExternalApiBox');
  const fbRow = document.getElementById('obFallbackProviderRow');
  const fbSel = document.getElementById('obFallbackProvider');
  const openaiFields = document.getElementById('obOpenaiFields');
  const geminiFields = document.getElementById('obGeminiFields');

  if (fbRow) fbRow.hidden = isDirectExt || !fallbackChecked;
  const activeChannel = isDirectExt
    ? modeVal
    : (fbSel?.value === 'gemini-api' ? 'gemini-api' : 'openai-compat');

  if (openaiFields) openaiFields.hidden = activeChannel !== 'openai-compat';
  if (geminiFields) geminiFields.hidden = activeChannel !== 'gemini-api';

  if (box) {
    const wasHidden = box.hidden;
    box.hidden = !showBox;
    if (animate && showBox && wasHidden && typeof window.animateSubPanel === 'function') {
      window.animateSubPanel(box);
    }
  }
}

function collectExternalApiFormPayload() {
  return {
    autoFallbackOnQuota: Boolean(document.getElementById('obAutoFallbackOnQuota')?.checked),
    fallbackProvider: document.getElementById('obFallbackProvider')?.value || 'openai-compat',
    openaiBaseUrl: document.getElementById('obOpenaiBaseUrl')?.value?.trim() || 'https://api.openai.com/v1',
    openaiApiKey: document.getElementById('obOpenaiApiKey')?.value?.trim() || '',
    clearOpenaiApiKey: Boolean(document.getElementById('obClearOpenaiKey')?.checked),
    openaiModel: document.getElementById('obOpenaiModel')?.value?.trim() || 'gpt-4o-mini',
    geminiBaseUrl: document.getElementById('obGeminiBaseUrl')?.value?.trim() || 'https://generativelanguage.googleapis.com',
    geminiApiKey: document.getElementById('obGeminiApiKey')?.value?.trim() || '',
    clearGeminiApiKey: Boolean(document.getElementById('obClearGeminiKey')?.checked),
    geminiModel: document.getElementById('obGeminiModel')?.value?.trim() || 'gemini-2.5-flash',
    visionEnabled: document.getElementById('obExtVisionEnabled') ? Boolean(document.getElementById('obExtVisionEnabled').checked) : true,
  };
}

function renderExternalApiPanel(agyInfo) {
  const ext = agyInfo?.externalApi || {};
  const fbChk = document.getElementById('obAutoFallbackOnQuota');
  const fbSel = document.getElementById('obFallbackProvider');
  if (fbChk) fbChk.checked = Boolean(ext.autoFallbackOnQuota);
  if (fbSel) fbSel.value = ext.fallbackProvider === 'gemini-api' ? 'gemini-api' : 'openai-compat';

  const oUrl = document.getElementById('obOpenaiBaseUrl');
  const oKey = document.getElementById('obOpenaiApiKey');
  const oClr = document.getElementById('obClearOpenaiKey');
  const oMod = document.getElementById('obOpenaiModel');
  const oBdg = document.getElementById('obOpenaiKeyBadge');
  if (oUrl) oUrl.value = ext.openaiBaseUrl || 'https://api.openai.com/v1';
  if (oKey) oKey.value = '';
  if (oClr) oClr.checked = false;
  if (oMod) oMod.value = ext.openaiModel || 'gpt-4o-mini';
  if (oBdg) {
    oBdg.textContent = ext.hasOpenaiApiKey
      ? `🔒 已保存密钥（${ext.openaiApiKeyPreview || '***'}），留空保持不变`
      : '尚未保存 API Key（本地免密服务如 Ollama 可直接留空）';
    oBdg.className = ext.hasOpenaiApiKey ? 'meta ok' : 'meta';
  }

  const gUrl = document.getElementById('obGeminiBaseUrl');
  const gKey = document.getElementById('obGeminiApiKey');
  const gClr = document.getElementById('obClearGeminiKey');
  const gMod = document.getElementById('obGeminiModel');
  const gBdg = document.getElementById('obGeminiKeyBadge');
  if (gUrl) gUrl.value = ext.geminiBaseUrl || 'https://generativelanguage.googleapis.com';
  if (gKey) gKey.value = '';
  if (gClr) gClr.checked = false;
  if (gMod) gMod.value = ext.geminiModel || 'gemini-2.5-flash';
  if (gBdg) {
    gBdg.textContent = ext.hasGeminiApiKey
      ? `🔒 已保存 Gemini API Key（${ext.geminiApiKeyPreview || '***'}），留空保持不变`
      : '尚未保存 Google Gemini API Key';
    gBdg.className = ext.hasGeminiApiKey ? 'meta ok' : 'meta';
  }

  const visChk = document.getElementById('obExtVisionEnabled');
  if (visChk) visChk.checked = ext.visionEnabled !== false;

  const bMode = agyInfo?.backendMode || 'auto';
  const detailsEl = document.getElementById('obAgyEngineDetails');
  if (detailsEl && ((bMode === 'openai-compat' && !ext.openaiReady) || (bMode === 'gemini-api' && !ext.geminiReady))) {
    detailsEl.open = true;
  }
  syncExternalApiPanelVisibility({ animate: false });
}

function renderAgyEngineBadge(agyInfo) {
  const statusEl = document.getElementById('obAgyBinStatus');
  if (!statusEl || !agyInfo) return;
  const mode = agyInfo.backendMode || 'auto';
  const ext = agyInfo.externalApi || {};
  const isoSuffix = (agyInfo.botAgyHomeEnabled || agyInfo.botAgyHome) ? ' · 🛡️ CLI 独立目录已隔离' : '';
  const fbSuffix = ext.autoFallbackOnQuota
    ? (ext.fallbackReady
        ? ` · 🛡️ 429自动降级(${ext.effectiveFallbackProvider === 'gemini-api' ? 'Gemini API' : 'OpenAI API'})已开启`
        : ' · ⚠️ 429自动降级待填密钥')
    : '';

  if (mode === 'openai-compat') {
    if (ext.openaiReady) {
      statusEl.textContent = `✅ OpenAI 兼容 API 已就绪 (${ext.openaiBaseUrl || '自定义端点'} · 模型 ${ext.openaiModel || '未指定'})`;
      statusEl.className = 'meta ok';
    } else {
      statusEl.textContent = '⚠️ OpenAI 兼容 API 尚未配置完整，请在下方填写 Base URL、API Key 与模型名称并保存';
      statusEl.className = 'meta err';
    }
    renderObAgyChecklistItem(agyInfo);
    return;
  }
  if (mode === 'gemini-api') {
    if (ext.geminiReady) {
      statusEl.textContent = `✅ Google Gemini 官方 API 已就绪 (模型 ${ext.geminiModel || 'gemini-2.5-flash'} · Key ${ext.geminiApiKeyPreview || '已配置'})`;
      statusEl.className = 'meta ok';
    } else {
      statusEl.textContent = '⚠️ Google Gemini API 尚未配置密钥，请在下方填写 AI Studio API Key 并保存';
      statusEl.className = 'meta err';
    }
    renderObAgyChecklistItem(agyInfo);
    return;
  }
  if (agyInfo.quotaFallbackActive) {
    statusEl.textContent = `⚡ AGY 429 冷却中，当前已由备用 ${agyInfo.quotaFallbackBackend === 'gemini-api' ? 'Google Gemini API' : 'OpenAI 兼容 API'} 无感接管回复`;
    statusEl.className = 'meta ok';
    renderObAgyChecklistItem(agyInfo);
    return;
  }
  if (mode === 'client-ls' || (mode === 'auto' && agyInfo.clientLsConnected)) {
    if (agyInfo.clientLsConnected) {
      statusEl.textContent = `✅ 客户端内置引擎已就绪 (${agyInfo.clientLsAddress || '本地连接'}) · 无需安装 CLI${isoSuffix}${fbSuffix}`;
      statusEl.className = 'meta ok';
    } else {
      statusEl.textContent = `⚠️ 未检测到运行中的反重力客户端窗口，请保持客户端开启${fbSuffix}`;
      statusEl.className = ext.fallbackReady ? 'meta ok' : 'meta err';
    }
    renderObAgyChecklistItem(agyInfo);
    return;
  }
  statusEl.textContent = agyInfo.binaryExists
    ? `✅ agy CLI 已就绪 (${agyInfo.resolvedBinaryPath || agyInfo.binaryPath})${isoSuffix}${fbSuffix}`
    : `⚠️ 未检测到 agy CLI（推荐切换为客户端内置引擎，或使用 OpenAI / Gemini API）${fbSuffix}`;
  statusEl.className = (agyInfo.binaryExists || ext.fallbackReady) ? 'meta ok' : 'meta err';
  renderObAgyChecklistItem(agyInfo);
}

document.getElementById('obAgyBackendMode').addEventListener('change', function () {
  const cliRow = document.getElementById('obCliPathRow');
  if (cliRow) {
    const show = this.value === 'agy-cli';
    cliRow.hidden = !show;
    if (show && typeof window.animateSubPanel === 'function') window.animateSubPanel(cliRow);
  }
  syncExternalApiPanelVisibility({ animate: true });
});

document.getElementById('obAutoFallbackOnQuota')?.addEventListener('change', () => {
  syncExternalApiPanelVisibility({ animate: true });
});

document.getElementById('obFallbackProvider')?.addEventListener('change', () => {
  syncExternalApiPanelVisibility({ animate: true });
});

document.querySelectorAll('[data-ext-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = EXT_OPENAI_PRESETS[btn.dataset.extPreset];
    if (!preset) return;
    const urlInput = document.getElementById('obOpenaiBaseUrl');
    const modInput = document.getElementById('obOpenaiModel');
    if (urlInput) urlInput.value = preset.baseUrl;
    if (modInput) modInput.value = preset.model;
    const testMsg = document.getElementById('obExtApiTestMsg');
    if (testMsg) {
      testMsg.textContent = `已填入 ${btn.textContent} 端点与推荐模型，请填写 API Key 后测试或保存`;
      testMsg.className = 'meta';
    }
  });
});

document.getElementById('obTestExtApiBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('obExtApiTestMsg');
  if (msgEl) {
    msgEl.textContent = '正在探测外部 API 连通性…';
    msgEl.className = 'meta';
  }
  try {
    const modeVal = document.getElementById('obAgyBackendMode')?.value || 'auto';
    const isDirectExt = modeVal === 'openai-compat' || modeVal === 'gemini-api';
    const provider = isDirectExt
      ? modeVal
      : (document.getElementById('obFallbackProvider')?.value === 'gemini-api' ? 'gemini-api' : 'openai-compat');
    const externalApi = collectExternalApiFormPayload();
    const r = await api('/api/agy/external-test', 'POST', { provider, externalApi });
    if (r?.ok) {
      const text = `✅ 连通正常 · ${r.model || ''} · ${Number(r.latencyMs) || 0}ms（回复: ${r.sampleReply || 'OK'}）`;
      if (msgEl) {
        msgEl.textContent = text;
        msgEl.className = 'meta ok';
      }
      showConsoleToast(text);
    } else {
      const errText = `❌ ${r?.error || '连通性测试失败'}`;
      if (msgEl) {
        msgEl.textContent = errText;
        msgEl.className = 'meta err';
      }
      showConsoleToast(errText);
    }
  } catch (err) {
    if (msgEl) {
      msgEl.textContent = '❌ ' + (err?.message ?? err);
      msgEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obBotAgyHomeEnabled')?.addEventListener('change', function () {
  const box = document.getElementById('obBotAgyHomeBox');
  if (box) {
    box.hidden = !this.checked;
    if (this.checked && typeof window.animateSubPanel === 'function') window.animateSubPanel(box);
  }
});

document.getElementById('obSaveAgyBinBtn').addEventListener('click', async function () {
  this.disabled = true;
  const statusEl = document.getElementById('obAgyBinStatus');
  try {
    const backendMode = document.getElementById('obAgyBackendMode').value;
    const binaryPath = document.getElementById('obAgyBinInput').value.trim();
    const botAgyHomeEnabled = Boolean(document.getElementById('obBotAgyHomeEnabled')?.checked);
    const botAgyHomePath = document.getElementById('obBotAgyHomeInput')?.value?.trim() || '';
    const externalApi = collectExternalApiFormPayload();
    const r = await api('/api/agy/config', 'POST', {
      backendMode,
      binaryPath,
      botAgyHomeEnabled,
      botAgyHomePath,
      externalApi,
    });
    if (r.ok) {
      renderExternalApiPanel(r);
      renderBotAgyHomePanel(r);
      renderAgyEngineBadge(r);
      const syncTip = r.credentialSync?.hasCredentials
        ? `（已自动复用桌面端 ${r.credentialSync.syncedCount || 1} 项登录凭据）`
        : '';
      showConsoleToast(`✅ AI 推理引擎设置已保存生效${syncTip}`);
      await loadOnboardingConfig();
      if (typeof refreshDshModel === 'function') {
        await refreshDshModel(true);
      }
      await refresh();
    } else {
      statusEl.textContent = '❌ ' + (r.error || '保存失败');
      statusEl.className = 'meta err';
    }
  } catch (err) {
    statusEl.textContent = '❌ ' + (err?.message ?? err);
    statusEl.className = 'meta err';
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obSyncBotHomeCredsBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const credEl = document.getElementById('obBotAgyHomeCredStatus');
  if (credEl) {
    credEl.textContent = '正在从桌面主目录安全同步登录凭据（自动剔除第三方 MCP 与钩子）…';
    credEl.className = 'meta';
  }
  try {
    const botAgyHomePath = document.getElementById('obBotAgyHomeInput')?.value?.trim() || '';
    const r = await api('/api/agy/bot-home/sync', 'POST', { botAgyHomePath });
    if (r?.ok) {
      renderBotAgyHomePanel({ botAgyHomeEnabled: true, botAgyHomePath, botAgyHomeStatus: r.botAgyHomeStatus });
      if (r.hasCredentials) {
        showConsoleToast(`✅ 已同步 ${r.syncedCount || 1} 项登录凭据至独立隔离目录`);
      } else {
        showConsoleToast('⚠️ 桌面主目录暂未检测到 CLI 凭据文件，请使用右侧终端引导登录');
      }
    } else if (credEl) {
      credEl.textContent = '❌ ' + (r?.error || '同步凭据失败');
      credEl.className = 'meta err';
    }
  } catch (err) {
    if (credEl) {
      credEl.textContent = '❌ ' + (err?.message ?? err);
      credEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obLaunchBotHomeLoginBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  try {
    const botAgyHomePath = document.getElementById('obBotAgyHomeInput')?.value?.trim() || '';
    const r = await api('/api/agy/bot-home/login', 'POST', { botAgyHomePath });
    if (r?.loginCommand) {
      const cmdEl = document.getElementById('obBotAgyHomeLoginCmd');
      if (cmdEl) cmdEl.textContent = r.loginCommand;
    }
    if (r?.ok && r.launched) {
      showConsoleToast('🔑 已拉起独立隔离终端窗口，请在终端中完成 agy login 后回到此处查看状态');
    } else if (r?.ok && r.fallbackCopy) {
      await copyTextWithFallback(r.loginCommand || '');
      showConsoleToast('📋 当前系统无桌面终端窗口，已为你复制隔离目录登录命令');
    } else {
      showConsoleToast('❌ ' + (r?.error || '无法启动终端登录，请直接复制下方命令执行'));
    }
  } catch (err) {
    showConsoleToast('❌ ' + (err?.message ?? err));
  } finally {
    this.disabled = false;
  }
});

document.getElementById('obCopyBotHomeLoginCmdBtn')?.addEventListener('click', async () => {
  const cmdEl = document.getElementById('obBotAgyHomeLoginCmd');
  const txt = cmdEl?.textContent || '';
  if (await copyTextWithFallback(txt)) {
    showConsoleToast('📋 已复制隔离目录 agy login 命令');
  } else {
    selectElementText(cmdEl);
    showConsoleToast('已选中命令文本，请按 Ctrl+C 复制');
  }
});

function normalizeWhitelistDraftToken(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? String(n) : '';
  }
  const m = /^(qq|wechat):(?:(group|private):)?(\d+)$/i.exec(s);
  if (!m) return '';
  const n = Number(m[3]);
  if (!Number.isSafeInteger(n) || n <= 0) return '';
  const plat = m[1].toLowerCase();
  const kind = m[2] ? m[2].toLowerCase() : '';
  return kind ? `${plat}:${kind}:${n}` : `${plat}:${n}`;
}

function parseCsvIdSet(inputId) {
  const out = new Set();
  for (const part of String(document.getElementById(inputId)?.value || '').split(/[,，\s]+/)) {
    const norm = normalizeWhitelistDraftToken(part);
    if (norm) out.add(norm);
  }
  return out;
}

function writeCsvIdSet(inputId, idSet) {
  document.getElementById(inputId).value = [...idSet].join(', ');
  if (inputId === 'obAllowGroups' && typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
}


document.querySelectorAll('#obMcpAllowRulesList [data-copy-mcp-rule]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const rule = btn.getAttribute('data-copy-mcp-rule') || '';
    const msgEl = document.getElementById('obCopyMcpRulesMsg');
    const codeEl = btn.closest('.ob-copy-box')?.querySelector('.ob-mcp-rule-code');
    if (await copyTextWithFallback(rule)) {
      btn.textContent = '✅ 已复制';
      if (msgEl) {
        msgEl.textContent = `✅ 已复制 ${rule}，粘贴到 Antigravity 设置 → Permissions → MCP 添加为 Allow 即可。`;
        msgEl.className = 'meta ok';
      }
      showConsoleToast(`✅ 已复制 ${rule}`);
    } else {
      selectElementText(codeEl);
      if (msgEl) {
        msgEl.textContent = `⚠️ 面板剪贴板受限，已为你自动选中 ${rule}，直接按 Ctrl+C 复制即可。`;
        msgEl.className = 'meta err';
      }
      showConsoleToast(`已选中 ${rule}，请按 Ctrl+C 复制`);
    }
  });
});

document.getElementById('obCopyMcpRulesBtn')?.addEventListener('click', async () => {
  const rulesText = 'after-you-left_onebot/*\nafter-you-left_onebot-host/*\nafter-you-left_web-search-safe/*';
  const msgEl = document.getElementById('obCopyMcpRulesMsg');
  if (await copyTextWithFallback(rulesText)) {
    if (msgEl) {
      msgEl.textContent = '✅ 已复制全部 3 条规则！请前往 Antigravity 设置 → Permissions → MCP 中逐条添加为 Allow。';
      msgEl.className = 'meta ok';
    }
    showConsoleToast('✅ 已复制 3 条客户端 MCP Allow 放行规则');
  } else {
    if (msgEl) {
      msgEl.textContent = '⚠️ 面板剪贴板受限，可点击上方各行「复制」按钮选中单条规则后按 Ctrl+C 复制。';
      msgEl.className = 'meta err';
    }
  }
});

document.getElementById('obMarkMcpDoneBtn')?.addEventListener('click', () => {
  const nextDone = !isObMcpAllowDone();
  setObMcpAllowDone(nextDone);
  renderObMcpChecklistItem();
  showConsoleToast(nextDone ? '✅ 已确认 MCP 放行规则（清单项已折叠）' : '已重新展开 MCP 放行规则');
});

  const __pub = { syncOnboardingSectionVisibility, syncObModeVisibility, loadOnboardingConfig, copyTextWithFallback, parseCsvIdSet, writeCsvIdSet };
  const __live = [
    ['obAutoRedirectDone', () => obAutoRedirectDone, (v) => { obAutoRedirectDone = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'features/onboarding');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/onboarding', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
