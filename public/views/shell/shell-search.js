(function initView_shell_search(globalScope) {
  const __run = function (AYL) {
const searchInput = document.getElementById('consoleSearch');
const searchResults = document.getElementById('searchResults');
const featureIndex = [];
document.querySelectorAll('section[data-page]').forEach(section => {
  if (section.style.display === 'none') return;
  const page = section.dataset.page;
  const secTitle = section.querySelector('h2')?.textContent || section.querySelector('strong')?.textContent || page;
  featureIndex.push({ page, label: secTitle, target: section });
  section.querySelectorAll('details.settings-group>summary,input,textarea,select').forEach(el => {
    const hid = el.closest('[hidden]');
    if (hid && hid !== section && !hid.hasAttribute('data-v2-panel') && !hid.classList.contains('mem-panel')) return;
    const det = el.closest('details.settings-group');
    if (det && (det.hidden || det.style.display === 'none')) return;
    let label = el.tagName === 'SUMMARY' ? el.textContent : (el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.placeholder);
    if (label) featureIndex.push({ page, label: label.trim(), target: el });
  });
});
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
  const staticHits = featureIndex.filter(entry => ((consolePages[entry.page]?.[0] || entry.page) + entry.label + (entry.target?.id || '')).toLowerCase().includes(query));
  const staticSections = staticHits.filter(entry => entry.target?.tagName === 'SECTION');
  const staticControls = staticHits.filter(entry => entry.target?.tagName !== 'SECTION');
  const dynHits = collectDynamicExtensionSearchMatches(query);
  const matches = [...staticSections, ...dynHits.primaryEntries, ...dynHits.settingEntries, ...staticControls].slice(0, 12);
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.textContent = '未找到匹配功能，试试「唤醒」「白名单」或「插件商店」。';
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
    button.addEventListener('click', () => {
      if (typeof entry.onSelect === 'function') {
        closeConsoleSearch();
        entry.onSelect();
        return;
      }
      if (entry.openUpdaterModal) {
        closeConsoleSearch();
        openUpdaterSearchBtn.click();
        return;
      }
      const hostSec = entry.target.closest('section[id]');
      setConsolePage(entry.page, { target: hostSec ? hostSec.id : (entry.target.id || '') });
      const personaPanel = entry.target.closest('[data-persona-panel]');
      if (personaPanel && typeof setPersonaMainTab === 'function') {
        setPersonaMainTab(personaPanel.dataset.personaPanel);
      }
      const v2Panel = entry.target.closest('[data-v2-panel]');
      if (v2Panel && typeof setV2MainTab === 'function') {
        setV2MainTab(v2Panel.dataset.v2Panel);
      } else if ((hostSec?.id === 'section-whitelist-hub' || hostSec?.id === 'section-sessions' || hostSec?.id === 'section-sessions-v2-tools') && typeof setV2MainTab === 'function') {
        setV2MainTab('sessions', { subTarget: hostSec.id });
      } else if ((hostSec?.id === 'section-v2-factcheck' || hostSec?.id === 'section-v2-trpg' || hostSec?.id === 'section-v2-qzone') && typeof setV2MainTab === 'function') {
        setV2MainTab('addons');
      }
      if (hostSec && typeof window.revealSectionInSubTabs === 'function') {
        window.revealSectionInSubTabs(entry.page, hostSec.id);
      }
      let ancestor = entry.target.closest('details');
      while (ancestor) { ancestor.open = true; ancestor = ancestor.parentElement.closest('details'); }
      if (entry.target.closest('.slang-panel')) {
        const panels = { slangPanelCandidate: 'candidate', slangPanelConfirmed: 'confirmed', slangPanelRejected: 'rejected' };
        setSlangTab(panels[entry.target.closest('.slang-panel').id]);
      }
      closeConsoleSearch();
      entry.target.scrollIntoView({ block:'center', behavior:'instant' });
      if (!entry.target.hasAttribute('tabindex') && !entry.target.matches('input,textarea,select,button,summary')) entry.target.tabIndex = -1;
      entry.target.focus({ preventScroll:true });
      entry.target.classList.add('search-highlight');
      setTimeout(() => entry.target.classList.remove('search-highlight'), 2000);
    });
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

  const __pub = { isConsoleSearchOpen, closeConsoleSearch, searchInput };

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
