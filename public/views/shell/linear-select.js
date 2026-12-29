/**
 * Linear Precision Custom Select Engine (public/views/shell/linear-select.js)
 *
 * 零依赖、全站自动渐进增强所有原生 <select>：
 * 1. 保留原生 <select> DOM 节点、ID、表单语义与 change/input 事件，100% 业务零入侵；
 * 2. 拦截编程式 .value / .selectedIndex 赋值并监听 <option> 动态增删改，实时同步触发器文案；
 * 3. Floating Portal 弹层挂载至 document.body，彻底规避 overflow 裁切，支持近底自动上翻；
 * 4. Linear 招牌质感：毛玻璃圆角面板 + 1px 顶部微光脊线 + 弹簧滑移高亮块 (.ln-sel-hl) + 靛蓝勾选标；
 * 5. 完整键盘无障碍（Space/Enter/↑↓/Home/End/Escape/首字母检索 + label 联动）。
 */
(function initView_linear_select(globalScope) {
  'use strict';

  const __run = function (AYL) {
    if (typeof document === 'undefined' || !document.body) return {};

    const CHEVRON_SVG = '<svg class="ln-sel-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
    const CHECK_SVG = '<svg class="ln-sel-check" viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

    const NATIVE_VAL_DESC = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    const NATIVE_IDX_DESC = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

    const instances = new WeakMap();
    const LAYOUT_CLASS_RE = /^(?:u-w-|u-flex|u-minw-|u-maxw-)/;

    let activeState = null; // { select, wrap, trigger, menu, hlEl, items, focusIdx, typeBuf, typeTimer }
    let menuPortal = null;
    let scanRaf = 0;

    function shouldSkipSelect(sel) {
      if (!sel || sel.tagName !== 'SELECT') return true;
      if (sel.multiple || Number(sel.size) > 1) return true;
      if (sel.dataset && sel.dataset.nativeSelect === '1') return true;
      if (sel.classList.contains('ln-select-native')) return true;
      return false;
    }

    /**
     * 将 "keyword（命中暗号自动过）" 或 "pending (待审批)" 柔和拆分为主文案 + 弱化副注
     */
    function splitOptionLabel(rawText) {
      const text = String(rawText || '').trim();
      if (!text) return { main: '—', sub: '' };
      const m = /^([^（(]+?)\s*([（(][^）)]+[）)])\s*$/.exec(text);
      if (m && m[1].trim().length >= 1 && m[1].trim().length <= 36) {
        const inner = m[2].slice(1, -1).trim();
        if (inner) return { main: m[1].trim(), sub: inner };
      }
      return { main: text, sub: '' };
    }

    function renderFormattedLabel(container, rawText, { compactTrigger = false } = {}) {
      const { main, sub } = splitOptionLabel(rawText);
      container.replaceChildren();
      const mainSpan = document.createElement('span');
      mainSpan.className = 'ln-sel-text-main';
      mainSpan.textContent = main;
      container.appendChild(mainSpan);
      if (sub) {
        const subSpan = document.createElement('span');
        subSpan.className = compactTrigger ? 'ln-sel-text-sub is-trigger' : 'ln-sel-text-sub';
        subSpan.textContent = sub;
        container.appendChild(subSpan);
      }
    }

    function mirrorLayoutProps(sel, wrap) {
      // 保留原 <select> 的布局宽度与 flex 约束，避免任意表单/工具栏行发生位移
      const st = sel.style;
      if (st.width) wrap.style.width = st.width;
      if (st.minWidth) wrap.style.minWidth = st.minWidth;
      if (st.maxWidth) wrap.style.maxWidth = st.maxWidth;
      if (st.flex) wrap.style.flex = st.flex;
      if (st.flexGrow) wrap.style.flexGrow = st.flexGrow;
      if (st.flexShrink) wrap.style.flexShrink = st.flexShrink;
      if (st.flexBasis) wrap.style.flexBasis = st.flexBasis;
      for (const cls of sel.classList) {
        if (LAYOUT_CLASS_RE.test(cls)) wrap.classList.add(cls);
      }
      if (sel.classList.contains('ts-scope-select')) {
        wrap.classList.add('is-compact', 'is-auto-width');
        wrap.style.maxWidth = '220px';
      }
      if (sel.closest('.live-toolbar, .ts-bento-head-actions, .wake-monitor-head, .wp-modal-foot, .sess-toolbar')) {
        wrap.classList.add('is-compact');
      }
    }

    function syncVisibility(sel, wrap) {
      const isHidden = Boolean(sel.hidden) || sel.style.display === 'none';
      wrap.hidden = isHidden;
      wrap.style.display = isHidden ? 'none' : '';
    }

    function syncTrigger(sel) {
      const rec = instances.get(sel);
      if (!rec) return;
      const { wrap, trigger, valueEl } = rec;
      syncVisibility(sel, wrap);
      const disabled = Boolean(sel.disabled);
      trigger.disabled = disabled;
      wrap.classList.toggle('is-disabled', disabled);

      const opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
      const label = opt ? opt.textContent : (sel.options?.[0]?.textContent || '请选择…');
      const isPlaceholder = !opt || (opt.value === '' && sel.selectedIndex === 0 && /选择|全部|跟随|留空/.test(label));
      valueEl.classList.toggle('is-placeholder', isPlaceholder);
      renderFormattedLabel(valueEl, label, { compactTrigger: true });
      if (sel.title) trigger.title = sel.title;
      else trigger.title = String(label || '').trim();

      const ariaLabel = sel.getAttribute('aria-label');
      if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);
    }

    function ensureMenuPortal() {
      if (menuPortal && document.body.contains(menuPortal)) return menuPortal;
      menuPortal = document.createElement('div');
      menuPortal.id = 'lnSelectPortal';
      menuPortal.className = 'ln-select-menu';
      menuPortal.setAttribute('role', 'listbox');
      menuPortal.hidden = true;
      document.body.appendChild(menuPortal);
      return menuPortal;
    }

    function updateMenuHighlight(idx, { scroll = false } = {}) {
      if (!activeState) return;
      const { items, hlEl } = activeState;
      if (!items.length) return;
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      activeState.focusIdx = clamped;
      items.forEach((it, i) => it.btn.classList.toggle('is-focused', i === clamped));
      const targetBtn = items[clamped].btn;
      if (hlEl && targetBtn) {
        hlEl.style.height = `${targetBtn.offsetHeight || 32}px`;
        hlEl.style.transform = `translate3d(0, ${targetBtn.offsetTop}px, 0)`;
        hlEl.style.opacity = '1';
      }
      if (scroll && targetBtn && typeof targetBtn.scrollIntoView === 'function') {
        targetBtn.scrollIntoView({ block: 'nearest' });
      }
    }

    function positionMenu(trigger, menu) {
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const gap = 6;
      const margin = 12;

      const minW = Math.max(Math.round(rect.width), 164);
      const maxW = Math.min(440, vw - margin * 2);
      menu.style.minWidth = `${minW}px`;
      menu.style.maxWidth = `${maxW}px`;
      menu.style.left = '0px';
      menu.style.top = '0px';

      const mRect = menu.getBoundingClientRect();
      const menuW = Math.min(Math.max(mRect.width, minW), maxW);
      const menuH = Math.min(mRect.height || 220, 312);

      const spaceBelow = vh - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openUp = spaceBelow < Math.min(menuH + gap, 180) && spaceAbove > spaceBelow;

      let left = rect.left;
      if (left + menuW > vw - margin) {
        left = Math.max(margin, rect.right - menuW);
      }
      left = Math.max(margin, Math.min(left, vw - menuW - margin));

      const top = openUp
        ? Math.max(margin, rect.top - menuH - gap)
        : Math.min(vh - menuH - margin, rect.bottom + gap);

      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      menu.classList.toggle('is-above', openUp);
    }

    function closeActiveMenu({ restoreFocus = false } = {}) {
      if (!activeState) return;
      const prev = activeState;
      activeState = null;
      if (prev.typeTimer) clearTimeout(prev.typeTimer);
      prev.wrap.classList.remove('is-open');
      prev.trigger.setAttribute('aria-expanded', 'false');
      prev.menu.classList.remove('is-open');
      const m = prev.menu;
      setTimeout(() => {
        if (!activeState && m) m.hidden = true;
      }, 145);
      if (restoreFocus && prev.trigger && prev.trigger.isConnected) {
        prev.trigger.focus({ preventScroll: true });
      }
    }

    function commitOption(sel, optionIdx) {
      const rec = instances.get(sel);
      if (!rec) return;
      const opt = sel.options?.[optionIdx];
      if (!opt || opt.disabled) return;
      const changed = sel.selectedIndex !== optionIdx;
      if (NATIVE_IDX_DESC && NATIVE_IDX_DESC.set) {
        NATIVE_IDX_DESC.set.call(sel, optionIdx);
      } else {
        sel.selectedIndex = optionIdx;
      }
      syncTrigger(sel);
      closeActiveMenu({ restoreFocus: true });
      if (changed) {
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    function openMenuFor(sel) {
      const rec = instances.get(sel);
      if (!rec || sel.disabled) return;
      if (activeState && activeState.select === sel) {
        closeActiveMenu({ restoreFocus: true });
        return;
      }
      if (activeState) closeActiveMenu({ restoreFocus: false });

      const menu = ensureMenuPortal();
      menu.replaceChildren();
      menu.classList.remove('is-open', 'is-above');

      const listEl = document.createElement('div');
      listEl.className = 'ln-select-list';

      const hlEl = document.createElement('div');
      hlEl.className = 'ln-sel-hl';
      hlEl.style.opacity = '0';
      listEl.appendChild(hlEl);

      const items = [];
      let selectedItemIdx = 0;

      function appendOptionBtn(optEl) {
        const flatIdx = optEl.index;
        const isSelected = flatIdx === sel.selectedIndex;
        const isDisabled = Boolean(optEl.disabled);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ln-select-opt' + (isSelected ? ' is-selected' : '') + (isDisabled ? ' is-disabled' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(isSelected));
        if (isDisabled) btn.disabled = true;

        const copy = document.createElement('span');
        copy.className = 'ln-select-opt-copy';
        renderFormattedLabel(copy, optEl.textContent || optEl.value || '');
        btn.appendChild(copy);

        const checkSlot = document.createElement('span');
        checkSlot.className = 'ln-select-opt-check';
        if (isSelected) checkSlot.innerHTML = CHECK_SVG;
        btn.appendChild(checkSlot);

        const itemIdx = items.length;
        if (isSelected) selectedItemIdx = itemIdx;

        btn.addEventListener('pointerenter', () => {
          if (!isDisabled) updateMenuHighlight(itemIdx, { scroll: false });
        });
        btn.addEventListener('mousedown', (ev) => {
          // 阻止 trigger 失焦闪跳
          ev.preventDefault();
        });
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!isDisabled) commitOption(sel, flatIdx);
        });

        items.push({ btn, optIdx: flatIdx, disabled: isDisabled, label: String(optEl.textContent || '').trim().toLowerCase() });
        listEl.appendChild(btn);
      }

      for (const child of Array.from(sel.children)) {
        if (child.tagName === 'OPTGROUP') {
          const gl = document.createElement('div');
          gl.className = 'ln-select-group-label';
          gl.textContent = child.label || '';
          listEl.appendChild(gl);
          for (const subOpt of Array.from(child.children)) {
            if (subOpt.tagName === 'OPTION') appendOptionBtn(subOpt);
          }
        } else if (child.tagName === 'OPTION') {
          appendOptionBtn(child);
        }
      }

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'ln-select-empty';
        empty.textContent = '暂无可选项';
        listEl.appendChild(empty);
      }

      menu.appendChild(listEl);
      menu.hidden = false;

      activeState = {
        select: sel,
        wrap: rec.wrap,
        trigger: rec.trigger,
        menu,
        hlEl,
        items,
        focusIdx: selectedItemIdx,
        typeBuf: '',
        typeTimer: 0,
      };

      rec.wrap.classList.add('is-open');
      rec.trigger.setAttribute('aria-expanded', 'true');
      positionMenu(rec.trigger, menu);

      requestAnimationFrame(() => {
        if (!activeState || activeState.select !== sel) return;
        menu.classList.add('is-open');
        updateMenuHighlight(selectedItemIdx, { scroll: true });
      });
    }

    function moveFocus(delta) {
      if (!activeState || !activeState.items.length) return;
      const { items } = activeState;
      const len = items.length;
      let next = activeState.focusIdx;
      for (let step = 0; step < len; step += 1) {
        next = (next + delta + len) % len;
        if (!items[next].disabled) {
          updateMenuHighlight(next, { scroll: true });
          return;
        }
      }
    }

    function patchNativeSetters(sel) {
      try {
        if (NATIVE_VAL_DESC && NATIVE_VAL_DESC.get && NATIVE_VAL_DESC.set) {
          Object.defineProperty(sel, 'value', {
            configurable: true,
            get() { return NATIVE_VAL_DESC.get.call(this); },
            set(v) {
              NATIVE_VAL_DESC.set.call(this, v);
              syncTrigger(this);
            },
          });
        }
        if (NATIVE_IDX_DESC && NATIVE_IDX_DESC.get && NATIVE_IDX_DESC.set) {
          Object.defineProperty(sel, 'selectedIndex', {
            configurable: true,
            get() { return NATIVE_IDX_DESC.get.call(this); },
            set(v) {
              NATIVE_IDX_DESC.set.call(this, v);
              syncTrigger(this);
            },
          });
        }
      } catch {}
    }

    function enhanceSelect(sel) {
      if (shouldSkipSelect(sel) || instances.has(sel) || !sel.parentNode) return;

      const wrap = document.createElement('div');
      wrap.className = 'ln-select-wrap';
      mirrorLayoutProps(sel, wrap);

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'ln-select-trigger';
      trigger.setAttribute('role', 'combobox');
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      if (sel.id) trigger.dataset.forSelect = sel.id;

      const valueEl = document.createElement('span');
      valueEl.className = 'ln-select-value';

      trigger.appendChild(valueEl);
      trigger.insertAdjacentHTML('beforeend', CHEVRON_SVG);

      sel.parentNode.insertBefore(wrap, sel);
      sel.classList.add('ln-select-native');
      sel.setAttribute('tabindex', '-1');
      sel.setAttribute('aria-hidden', 'true');
      wrap.appendChild(sel);
      wrap.appendChild(trigger);

      const rec = { select: sel, wrap, trigger, valueEl };
      instances.set(sel, rec);
      patchNativeSetters(sel);
      syncTrigger(sel);

      trigger.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openMenuFor(sel);
      });

      trigger.addEventListener('keydown', (ev) => {
        const key = ev.key;
        if (key === ' ' || key === 'Enter') {
          ev.preventDefault();
          if (activeState && activeState.select === sel) {
            const chosen = activeState.items[activeState.focusIdx];
            if (chosen && !chosen.disabled) commitOption(sel, chosen.optIdx);
          } else {
            openMenuFor(sel);
          }
        } else if (key === 'ArrowDown') {
          ev.preventDefault();
          if (activeState && activeState.select === sel) moveFocus(1);
          else openMenuFor(sel);
        } else if (key === 'ArrowUp') {
          ev.preventDefault();
          if (activeState && activeState.select === sel) moveFocus(-1);
          else openMenuFor(sel);
        } else if (key === 'Home' && activeState && activeState.select === sel) {
          ev.preventDefault();
          updateMenuHighlight(0, { scroll: true });
        } else if (key === 'End' && activeState && activeState.select === sel) {
          ev.preventDefault();
          updateMenuHighlight(activeState.items.length - 1, { scroll: true });
        } else if (key === 'Escape' && activeState && activeState.select === sel) {
          ev.preventDefault();
          ev.stopPropagation();
          closeActiveMenu({ restoreFocus: true });
        } else if (key === 'Tab' && activeState && activeState.select === sel) {
          closeActiveMenu({ restoreFocus: false });
        } else if (activeState && activeState.select === sel && key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          activeState.typeBuf += key.toLowerCase();
          clearTimeout(activeState.typeTimer);
          activeState.typeTimer = setTimeout(() => { if (activeState) activeState.typeBuf = ''; }, 550);
          const matchIdx = activeState.items.findIndex((it) => !it.disabled && it.label.includes(activeState.typeBuf));
          if (matchIdx >= 0) updateMenuHighlight(matchIdx, { scroll: true });
        }
      });

      // 当 <label for="id"> 被点击或脚本聚焦原生 select 时，平滑导向自定义触发器
      sel.addEventListener('focus', () => {
        if (!sel.disabled) trigger.focus({ preventScroll: true });
      });
      sel.addEventListener('change', () => syncTrigger(sel));

      const mo = new MutationObserver(() => {
        syncTrigger(sel);
        if (activeState && activeState.select === sel) {
          closeActiveMenu({ restoreFocus: false });
        }
      });
      mo.observe(sel, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['disabled', 'hidden', 'style', 'aria-label', 'title'],
      });
    }

    function scanAndEnhanceAll(rootNode = document) {
      const list = rootNode.querySelectorAll ? rootNode.querySelectorAll('select') : [];
      for (const sel of list) enhanceSelect(sel);
    }

    function scheduleScan() {
      if (scanRaf) return;
      scanRaf = requestAnimationFrame(() => {
        scanRaf = 0;
        scanAndEnhanceAll(document);
      });
    }

    // 拦截点击关联 <label for="selectId">，直接切开 Linear 下拉菜单
    document.addEventListener('click', (ev) => {
      const lbl = ev.target && ev.target.closest ? ev.target.closest('label[for]') : null;
      if (lbl) {
        const targetId = lbl.getAttribute('for');
        const targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl && instances.has(targetEl)) {
          ev.preventDefault();
          openMenuFor(targetEl);
          return;
        }
      }
      if (!activeState) return;
      const t = ev.target;
      if (activeState.menu.contains(t) || activeState.wrap.contains(t)) return;
      closeActiveMenu({ restoreFocus: false });
    }, true);

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && activeState) {
        ev.preventDefault();
        ev.stopPropagation();
        closeActiveMenu({ restoreFocus: true });
      }
    }, true);

    window.addEventListener('resize', () => {
      if (activeState) closeActiveMenu({ restoreFocus: false });
    }, { passive: true });

    window.addEventListener('scroll', (ev) => {
      if (!activeState) return;
      if (ev.target && activeState.menu.contains(ev.target)) return;
      closeActiveMenu({ restoreFocus: false });
    }, { capture: true, passive: true });

    // 自动观测全站新增 <select>（弹窗、抽屉、异步表格）
    const bodyObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (!m.addedNodes || !m.addedNodes.length) continue;
        if (m.target && m.target.tagName === 'SELECT') continue;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'OPTION' || tag === 'OPTGROUP' || tag === 'SPAN' || tag === 'SVG' || tag === 'PATH') continue;
          if (tag === 'SELECT' || (n.childElementCount > 0 && n.querySelector && n.querySelector('select'))) {
            scheduleScan();
            return;
          }
        }
      }
    });
    bodyObserver.observe(document.body, { childList: true, subtree: true });

    // 首次全量增强
    scanAndEnhanceAll(document);

    const __pub = {
      refreshLinearSelects: () => scanAndEnhanceAll(document),
      openLinearSelect: (selOrId) => {
        const el = typeof selOrId === 'string' ? document.getElementById(selOrId) : selOrId;
        if (el) openMenuFor(el);
      },
      closeLinearSelect: () => closeActiveMenu({ restoreFocus: false }),
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'shell/linear-select');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/linear-select', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
