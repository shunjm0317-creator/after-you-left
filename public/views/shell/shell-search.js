(function initView_shell_search(globalScope) {
  const __run = function (AYL) {
const searchInput = document.getElementById('consoleSearch');
const searchResults = document.getElementById('searchResults');
const KNOWN_SUBTAB_PANEL_SELECTOR = '[data-v2-panel], [data-persona-panel], [data-ov-panel], [data-ac-panel], [data-mv3-panel], [data-gc-panel], .mem-panel, .slang-panel, .we-pane, [data-we-pane]';

function extractCleanElementText(node, skipSelectors = []) {
  if (!node) return '';
  if (typeof node.cloneNode !== 'function') return String(node.textContent || '').replace(/\s+/g, ' ').trim();
  const clone = node.cloneNode(true);
  const rmList = ['svg', '.apple-help-tip', 'button', ...skipSelectors];
  try {
    clone.querySelectorAll?.(rmList.join(',')).forEach((n) => n.remove());
  } catch {}
  return String(clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function isHiddenBackingControl(el, section) {
  if (!el || el.hidden || el.type === 'hidden') return true;
  if (el.style?.display === 'none') return true;
  let cur = el.parentElement;
  while (cur && cur !== section) {
    if (cur.style?.display === 'none') return true;
    if (cur.hidden) {
      const isKnownPanel = typeof cur.matches === 'function' && cur.matches(KNOWN_SUBTAB_PANEL_SELECTOR);
      if (!isKnownPanel) return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function findPrecedingSiblingLabel(el) {
  let prev = el.previousElementSibling;
  let hops = 0;
  while (prev && hops < 4) {
    hops += 1;
    if (prev.tagName === 'LABEL') {
      const hasOwnCtrl = typeof prev.querySelector === 'function' && Boolean(prev.querySelector('input,select,textarea'));
      if (!hasOwnCtrl) return prev;
      return null;
    }
    if (prev.tagName === 'INPUT' || prev.tagName === 'SELECT' || prev.tagName === 'TEXTAREA') {
      // Allow range pairs like `<label>条间间隔</label><input> ~ <input>` to resolve to the same label.
      prev = prev.previousElementSibling;
      continue;
    }
    if (prev.tagName === 'SPAN' || prev.tagName === 'SMALL') {
      prev = prev.previousElementSibling;
      continue;
    }
    break;
  }
  return null;
}

function extractControlSearchMeta(el) {
  if (!el) return { label: '', desc: '' };
  if (el.tagName === 'SUMMARY') {
    return { label: extractCleanElementText(el), desc: '' };
  }
  let label = '';
  let desc = '';

  const wrapLabel = typeof el.closest === 'function' ? el.closest('label') : null;
  const wrapRow = typeof el.closest === 'function'
    ? el.closest('.setting-row, .bili-switch-item, .ts-inset-row, .v2-tool-item')
    : null;
  const container = wrapLabel || wrapRow;

  if (container && typeof container.querySelector === 'function') {
    const titleEl = container.querySelector('.setting-row-title, strong, b');
    const descEl = container.querySelector('.setting-row-desc, .meta');
    if (titleEl) {
      label = extractCleanElementText(titleEl);
    } else {
      label = extractCleanElementText(container, ['.setting-row-desc', '.meta', 'small']);
    }
    if (descEl) desc = extractCleanElementText(descEl);
  }

  if (!label && el.labels?.[0]) {
    const lbl = el.labels[0];
    label = extractCleanElementText(lbl, ['.setting-row-desc', '.meta']);
  }

  if (!label && el.id && typeof document.querySelector === 'function') {
    try {
      const explicitLbl = document.querySelector(`label[for="${CSS.escape ? CSS.escape(el.id) : el.id}"]`);
      if (explicitLbl) label = extractCleanElementText(explicitLbl, ['.setting-row-desc', '.meta']);
    } catch {}
  }

  if (!label) {
    const sibLabel = findPrecedingSiblingLabel(el);
    if (sibLabel) label = extractCleanElementText(sibLabel);
  }

  if (!label) {
    label = String(el.getAttribute?.('aria-label') || el.placeholder || '').replace(/\s+/g, ' ').trim();
  }

  if (!desc && el.placeholder && el.placeholder !== label) {
    desc = String(el.placeholder).replace(/\s+/g, ' ').trim();
  }

  return { label, desc };
}

function buildFeatureIndex() {
  const index = [];
  const seenControls = new Set();
  document.querySelectorAll('section[data-page]').forEach((section) => {
    if (section.style?.display === 'none') return;
    const page = section.dataset.page;
    const pageName = (typeof consolePages !== 'undefined' && consolePages[page]?.[0]) || page;
    const secTitle = extractCleanElementText(section.querySelector('h2') || section.querySelector('h3') || section.querySelector('strong')) || pageName;
    index.push({
      kind: 'section',
      page,
      pageName,
      sectionId: section.id || '',
      groupLabel: '',
      label: secTitle,
      desc: '',
      target: section,
    });

    section.querySelectorAll('details>summary, input, textarea, select').forEach((el) => {
      if (el.tagName !== 'SUMMARY' && isHiddenBackingControl(el, section)) return;
      const det = el.closest?.('details');
      if (det && (det.hidden || det.style?.display === 'none')) return;
      const { label, desc } = extractControlSearchMeta(el);
      if (!label || label.length < 2) return;
      const isSummary = el.tagName === 'SUMMARY';
      const parentDet = isSummary ? null : el.closest?.('details');
      const groupLabel = parentDet ? extractCleanElementText(parentDet.querySelector(':scope > summary')) : '';
      const dedupeKey = `${page}|${section.id || ''}|${groupLabel}|${label}`;
      if (!isSummary && seenControls.has(dedupeKey)) return;
      if (!isSummary) seenControls.add(dedupeKey);
      index.push({
        kind: isSummary ? 'group' : 'setting',
        page,
        pageName,
        sectionId: section.id || '',
        groupLabel: isSummary ? secTitle : (groupLabel || (secTitle !== pageName ? secTitle : '')),
        label,
        desc,
        target: el,
      });
    });
  });
  return index;
}

const featureIndex = buildFeatureIndex();

function collectV2HubSearchEntries(tokens, fullQuery) {
  const getter = globalScope.getV2HubFeatureEntries;
  if (typeof getter !== 'function') return [];
  const rawList = getter() || [];
  const hits = [];
  for (const f of rawList) {
    const label = String(f.name || '').trim();
    const desc = [f.short, f.desc].filter(Boolean).join(' ');
    const hay = `聊天策略 功能开关中心 ${f.catName || ''} ${label} ${desc} ${f.id || ''} ${f.elId || ''}`.toLowerCase();
    if (!tokens.every((t) => hay.includes(t))) continue;
    const lowLabel = label.toLowerCase();
    let score = 26;
    if (lowLabel === fullQuery) score = 100;
    else if (lowLabel.startsWith(fullQuery)) score = 84;
    else if (lowLabel.includes(fullQuery)) score = 68;
    else if (tokens.every((t) => lowLabel.includes(t))) score = 54;
    hits.push({
      kind: 'setting',
      page: 'social-v2',
      pageName: '聊天策略',
      label,
      desc: f.short || f.desc || '',
      caption: `聊天策略 · ${f.catName || '功能开关'}`,
      score,
      onSelect: () => globalScope.focusV2HubFeature?.(f.id),
    });
  }
  return hits;
}

function searchConsoleFeatures(rawQuery, { limit = 16 } = {}) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  const liveIndex = featureIndex.length ? featureIndex : buildFeatureIndex();
  const scored = [];
  for (const entry of liveIndex) {
    const pageName = (typeof consolePages !== 'undefined' && consolePages[entry.page]?.[0]) || entry.pageName || entry.page;
    const label = String(entry.label || '').trim();
    const groupLabel = String(entry.groupLabel || '').trim();
    const desc = String(entry.desc || '').trim();
    const targetId = String(entry.target?.id || '').trim();
    const lowLabel = label.toLowerCase();
    const lowGroup = groupLabel.toLowerCase();
    const hay = `${pageName} ${groupLabel} ${label} ${desc} ${targetId}`.toLowerCase();
    if (!tokens.every((t) => hay.includes(t))) continue;

    let score = 20;
    if (lowLabel === q) score = 100;
    else if (lowLabel.startsWith(q)) score = 82;
    else if (lowLabel.includes(q)) score = 66;
    else if (tokens.every((t) => lowLabel.includes(t))) score = 52;
    else if (lowGroup.includes(q)) score = 38;
    else if (targetId.toLowerCase().includes(q)) score = 34;

    if (entry.kind === 'section') score += 4;
    else if (entry.kind === 'group') score += 2;

    const caption = groupLabel && groupLabel !== pageName
      ? `${pageName} · ${groupLabel}`
      : pageName;

    scored.push({
      ...entry,
      pageName,
      caption,
      score,
    });
  }

  const hubHits = collectV2HubSearchEntries(tokens, q);
  const dynHits = collectDynamicExtensionSearchMatches(q);
  for (const e of dynHits.primaryEntries) {
    scored.push({ kind: 'section', ...e, score: 70 });
  }
  for (const e of dynHits.settingEntries) {
    scored.push({ kind: 'setting', ...e, score: 62 });
  }
  scored.push(...hubHits);

  scored.sort((a, b) => (b.score - a.score) || a.label.length - b.label.length);
  const seenOut = new Set();
  const deduped = [];
  for (const item of scored) {
    const key = `${item.kind}|${item.page}|${item.label}|${item.caption}`;
    if (seenOut.has(key)) continue;
    seenOut.add(key);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

function activateConsoleFeatureEntry(entry) {
  if (!entry) return;
  if (typeof entry.onSelect === 'function') {
    closeConsoleSearch();
    entry.onSelect();
    return;
  }
  if (entry.openUpdaterModal) {
    closeConsoleSearch();
    openUpdaterSearchBtn?.click?.();
    return;
  }
  const el = entry.target;
  if (!el) return;
  const hostSec = typeof el.closest === 'function' ? el.closest('section[id]') : null;
  if (typeof setConsolePage === 'function') {
    setConsolePage(entry.page, { target: hostSec ? hostSec.id : (el.id || '') });
  }
  const personaPanel = el.closest?.('[data-persona-panel]');
  if (personaPanel && typeof setPersonaMainTab === 'function') {
    setPersonaMainTab(personaPanel.dataset.personaPanel, { animate: false });
  }
  const v2Panel = el.closest?.('[data-v2-panel]');
  if (v2Panel && typeof setV2MainTab === 'function') {
    setV2MainTab(v2Panel.dataset.v2Panel, { animate: false });
  } else if ((hostSec?.id === 'section-whitelist-hub' || hostSec?.id === 'section-sessions' || hostSec?.id === 'section-sessions-v2-tools') && typeof setV2MainTab === 'function') {
    setV2MainTab('sessions', { animate: false, subTarget: hostSec.id });
  } else if ((hostSec?.id === 'section-v2-factcheck' || hostSec?.id === 'section-v2-qzone') && typeof setV2MainTab === 'function') {
    setV2MainTab('addons', { animate: false });
  }
  const ovPanel = el.closest?.('[data-ov-panel]');
  if (ovPanel) {
    const ovTab = ovPanel.dataset.ovPanel;
    if (typeof globalScope.setOvMainTab === 'function') globalScope.setOvMainTab(ovTab);
    else document.querySelector(`[data-ov-tab="${ovTab}"]`)?.click?.();
  }
  const acPanel = el.closest?.('[data-ac-panel]');
  if (acPanel) document.querySelector(`[data-ac-tab="${acPanel.dataset.acPanel}"]`)?.click?.();
  const mv3Panel = el.closest?.('[data-mv3-panel]');
  if (mv3Panel) document.querySelector(`[data-mv3-tab="${mv3Panel.dataset.mv3Panel}"]`)?.click?.();
  const gcPanel = el.closest?.('[data-gc-panel]');
  if (gcPanel) document.querySelector(`[data-gc-tab="${gcPanel.dataset.gcPanel}"]`)?.click?.();
  if (hostSec && typeof window.revealSectionInSubTabs === 'function') {
    window.revealSectionInSubTabs(entry.page, hostSec.id);
  }
  let ancestor = el.closest?.('details');
  while (ancestor) {
    ancestor.open = true;
    ancestor = ancestor.parentElement?.closest?.('details') || null;
  }
  if (el.closest?.('.slang-panel') && typeof setSlangTab === 'function') {
    const panels = { slangPanelCandidate: 'candidate', slangPanelConfirmed: 'confirmed', slangPanelRejected: 'rejected' };
    setSlangTab(panels[el.closest('.slang-panel').id]);
  }
  closeConsoleSearch();
  const highlightTarget = el.closest?.('.setting-row, .bili-switch-item, .ts-inset-row') || el;
  const focusAndHighlight = () => {
    highlightTarget.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    if (!el.hasAttribute?.('tabindex') && !el.matches?.('input,textarea,select,button,summary')) el.tabIndex = -1;
    el.focus?.({ preventScroll: true });
    highlightTarget.classList?.add?.('search-highlight');
    setTimeout(() => highlightTarget.classList?.remove?.('search-highlight'), 2200);
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => focusAndHighlight());
  } else {
    focusAndHighlight();
  }
}
function isConsoleSearchOpen() {
  return Boolean(searchResults && !searchResults.hidden && !(searchResults.classList && searchResults.classList.contains('is-pop-closing')));
}
function syncConsoleSearchHighlight(btn, immediate = false) {
  if (!searchResults) return;
  const hl = searchResults.querySelector('.lg-search-hl');
  if (!hl) return;
  if (!btn || !searchResults.contains(btn)) {
    hl.classList.remove('is-active');
    return;
  }
  const y = Number(btn.offsetTop) || 0;
  const h = Number(btn.offsetHeight) || 36;
  if (immediate || !hl.classList.contains('is-active')) {
    hl.classList.add('is-snap');
  } else {
    hl.classList.remove('is-snap');
  }
  hl.style.height = `${h}px`;
  hl.style.transform = `translate3d(0, ${y}px, 0)`;
  hl.classList.add('is-active');
}
function closeConsoleSearch(opts) {
  if (!searchResults || !searchInput) return;
  searchInput.setAttribute('aria-expanded', 'false');
  const popCtrl = typeof window !== 'undefined' ? window.__lgPopover : null;
  if (popCtrl && typeof popCtrl.close === 'function') {
    popCtrl.close(searchResults, searchInput, { immediate: Boolean(opts && opts.immediate) });
  } else {
    searchResults.hidden = true;
  }
}
const EXT_SEARCH_MODULE_LABELS = {
  daily: '日常与人格',
  behavior: '群聊与行为',
  channels: '渠道与连接',
  ops: '管理与运维',
};

function resolveSearchModuleLabel(modId) {
  const clean = String(modId || 'ops').trim().toLowerCase();
  const fromLogic = globalThis.SidebarNavLogic?.getModuleMeta?.(clean)?.label;
  return fromLogic || EXT_SEARCH_MODULE_LABELS[clean] || '管理与运维';
}

function collectDynamicExtensionSearchMatches(query) {
  const primaryEntries = [];
  const settingEntries = [];
  const installedMap = window.__installedExtensionsMap instanceof Map ? window.__installedExtensionsMap : new Map();

  for (const ext of installedMap.values()) {
    if (!ext || !ext.id) continue;
    const extId = String(ext.id).trim();
    const titleLabel = String(ext.capsuleLabel || ext.name || extId).trim();
    const modLabel = resolveSearchModuleLabel(ext.module);
    const cmds = Array.isArray(ext.commands)
      ? ext.commands.map((c) => (typeof c === 'string' ? c : (c?.command || c?.name || ''))).map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const tags = Array.isArray(ext.tags) ? ext.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
    const hay = [
      '已装插件', '插件胶囊', modLabel,
      extId, ext.name, ext.capsuleLabel, ext.capsuleId, ext.description,
      ...cmds, ...tags,
    ].filter(Boolean).join(' ').toLowerCase();

    if (hay.includes(query)) {
      const matchedCmd = cmds.find((c) => c.toLowerCase().includes(query));
      primaryEntries.push({
        page: `ext:${extId}`,
        label: matchedCmd ? `${titleLabel} (${matchedCmd})` : titleLabel,
        caption: `已装插件 · ${modLabel}`,
        onSelect: () => {
          setConsolePage(`ext:${extId}`, { focus: true });
        },
      });
    }

    const settings = Array.isArray(ext.settings) ? ext.settings : [];
    for (const s of settings) {
      if (!s || !s.key) continue;
      const sKey = String(s.key).trim();
      const sLabel = String(s.label || sKey).trim();
      const sHay = [
        '插件设置', titleLabel, ext.name, extId,
        sKey, sLabel, s.description, s.placeholder,
      ].filter(Boolean).join(' ').toLowerCase();
      if (!sHay.includes(query)) continue;
      settingEntries.push({
        page: `ext:${extId}`,
        label: `${titleLabel} · ${sLabel}`,
        caption: '插件设置',
        onSelect: () => {
          setConsolePage(`ext:${extId}`, { focus: true });
          const fieldId = `ext_cap_cfg_${extId}_${sKey}`;
          const rawEl = document.getElementById(fieldId);
          if (!rawEl) return;
          const aqBtn = rawEl.parentElement?.querySelector?.('.aq-select-btn');
          const focusEl = (rawEl.classList?.contains('aq-native-hidden') && aqBtn) ? aqBtn : rawEl;
          const rowEl = rawEl.closest?.('.ext-field-row') || focusEl;
          rowEl.scrollIntoView?.({ block: 'center', behavior: 'instant' });
          focusEl.focus?.({ preventScroll: true });
          rowEl.classList?.add?.('search-highlight');
          setTimeout(() => rowEl.classList?.remove?.('search-highlight'), 2000);
        },
      });
    }
  }

  return { primaryEntries, settingEntries };
}

searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim().toLowerCase();
  if (!query) return closeConsoleSearch();
  const popCtrl = typeof window !== 'undefined' ? window.__lgPopover : null;
  if (popCtrl && typeof popCtrl.cancelClose === 'function') popCtrl.cancelClose(searchResults);
  searchResults.replaceChildren();
  const matches = searchConsoleFeatures(query, { limit: 14 });
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.textContent = '未找到匹配功能，试试「唤醒」「防抢话」「表情包」或「白名单」。';
    searchResults.append(empty);
  } else {
    const hl = document.createElement('div');
    hl.className = 'lg-search-hl';
    hl.setAttribute('aria-hidden', 'true');
    searchResults.append(hl);
  }
  matches.forEach((entry, idx) => {
    const button = document.createElement('button');
    button.type = 'button';
    if (idx === 0) button.classList.add('is-search-active');
    const title = document.createElement('span'); title.textContent = entry.label;
    const caption = document.createElement('small');
    caption.textContent = entry.caption || (entry.openUpdaterModal ? '升级控制面板' : (consolePages[entry.page]?.[0] || entry.page));
    button.append(title,caption);
    button.addEventListener('click', () => activateConsoleFeatureEntry(entry));
    searchResults.append(button);
  });
  if (popCtrl && typeof popCtrl.open === 'function') {
    popCtrl.open(searchResults, searchInput);
  } else {
    searchResults.hidden = false;
  }
  searchInput.setAttribute('aria-expanded','true');
  const firstBtn = searchResults.querySelector('button');
  if (firstBtn) syncConsoleSearchHighlight(firstBtn, true);
});
searchResults.addEventListener('pointerover', event => {
  const btn = event.target?.closest?.('button');
  if (!btn || !searchResults.contains(btn)) return;
  searchResults.querySelectorAll('button.is-search-active').forEach(b => b.classList.remove('is-search-active'));
  btn.classList.add('is-search-active');
  syncConsoleSearchHighlight(btn, false);
});
searchResults.addEventListener('focusin', event => {
  const btn = event.target?.closest?.('button');
  if (!btn || !searchResults.contains(btn)) return;
  searchResults.querySelectorAll('button.is-search-active').forEach(b => b.classList.remove('is-search-active'));
  btn.classList.add('is-search-active');
  syncConsoleSearchHighlight(btn, false);
});
searchInput.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeConsoleSearch();
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') && isConsoleSearchOpen()) {
    const items = [...searchResults.querySelectorAll('button')];
    if (!items.length) return;
    event.preventDefault();
    const target = event.key === 'ArrowUp' ? items[items.length - 1] : items[0];
    target.focus();
    if (event.key === 'Enter') target.click();
  }
});
document.addEventListener('click', event => { if (!event.target.closest('.search-wrap')) closeConsoleSearch(); });
searchResults.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeConsoleSearch(); searchInput.focus(); return; }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const items = [...searchResults.querySelectorAll('button')];
    if (!items.length) return;
    event.preventDefault();
    const curIdx = items.indexOf(document.activeElement);
    const nextIdx = event.key === 'ArrowDown'
      ? (curIdx + 1) % items.length
      : (curIdx <= 0 ? items.length - 1 : curIdx - 1);
    items[nextIdx].focus();
  }
});


const tokenToggle = document.createElement('button');
tokenToggle.id = 'consoleTokenToggle'; tokenToggle.className = 'small'; tokenToggle.textContent = '显示令牌'; tokenToggle.type = 'button'; tokenToggle.setAttribute('aria-pressed','false');
tokenToggle.addEventListener('click', () => {
  const input = document.getElementById('consoleTokenInput');
  const visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  tokenToggle.textContent = visible ? '隐藏令牌' : '显示令牌';
  tokenToggle.setAttribute('aria-pressed',String(visible));
});

document.addEventListener('click', async (event) => {
  const triggerBtn = event.target?.closest?.('[data-trigger-click]');
  if (triggerBtn) {
    const target = document.getElementById(triggerBtn.dataset.triggerClick || '');
    if (target) target.click();
    return;
  }
  const btn = event.target?.closest?.('button.console-log-copy[data-copy-pre]');
  if (!btn) return;
  const targetId = btn.dataset.copyPre || '';
  const pre = targetId ? document.getElementById(targetId) : null;
  const text = (pre?.textContent || '').trim();
  if (!text) return;
  let copied = false;
  if (typeof copyTextWithFallback === 'function') {
    copied = await copyTextWithFallback(text);
  } else if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {}
  }
  if (copied) {
    const prev = btn.textContent;
    btn.textContent = '已复制';
    if (typeof showConsoleToast === 'function') showConsoleToast('✅ 已复制日志内容');
    setTimeout(() => {
      if (btn.textContent === '已复制') btn.textContent = prev || '复制';
    }, 1500);
  } else if (typeof showConsoleToast === 'function') {
    showConsoleToast('⚠️ 复制失败，请手动选中复制');
  }
});

// 全局快捷键：Ctrl+K / / 快速聚焦搜索；Esc 关闭抽屉或弹窗
document.addEventListener('keydown', (event) => {
  const key = String(event.key || '');
  const lowKey = key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && lowKey === 'k') {
    if (searchInput) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select?.();
    }
    return;
  }
  const activeTag = document.activeElement?.tagName;
  const isEditable = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || document.activeElement?.isContentEditable;
  if (key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isEditable) {
    if (searchInput) {
      event.preventDefault();
      searchInput.focus();
    }
    return;
  }
  if (key === 'Escape') {
    if (searchResults && !searchResults.hidden) {
      closeConsoleSearch();
      return;
    }
    const drawer = document.getElementById('sessionDetailDrawer');
    if (drawer && drawer.classList.contains('is-open') && typeof closeSessionDetailDrawer === 'function') {
      closeSessionDetailDrawer();
      return;
    }
    const stickerOverlay = document.getElementById('stickerEditModalOverlay');
    if (stickerOverlay && stickerOverlay.classList.contains('open') && typeof closeStickerEditModal === 'function') {
      closeStickerEditModal();
      return;
    }
    for (const overlayId of ['localInstallModalOverlay', 'modPublishModalOverlay', 'feedbackModalOverlay', 'updateModalOverlay']) {
      const ov = document.getElementById(overlayId);
      if (ov && ov.classList.contains('open')) {
        ov.classList.remove('open');
        return;
      }
    }
  }
});


document.getElementById('consoleTokenInput')?.after(tokenToggle);

  const __pub = { isConsoleSearchOpen, closeConsoleSearch, searchInput, searchConsoleFeatures, activateConsoleFeatureEntry };

  if (AYL) {
    AYL.exportGlobal(__pub, 'shell/search');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/search', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
