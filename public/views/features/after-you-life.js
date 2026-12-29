// ── 「离开之后的你 → 生活」生活日程与 6 标签文字衣柜 Bento 控制台 (public/views/after-you-life.js) ──
(function initAfterYouLifePanel() {
  const WARDROBE_TAGS = ['休闲', '制服', '睡衣', '情趣', '礼服', '性感'];
  let activeDay = 'today'; // 'today' | 'tomorrow'
  let activeTagFilter = 'all';
  let lastSnap = null;
  let bound = false;
  let editingEventId = '';
  let editingWardrobeId = '';

  function escHtml(s) {
    if (typeof esc === 'function') return esc(s);
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function toast(msg) {
    if (typeof showConsoleToast === 'function') showConsoleToast(msg);
  }

  function setStatusMsg(id, text, cls = 'meta') {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text || '';
    el.className = cls;
  }

  function setDrawerOpen(drawerId, toggleBtnId, open) {
    const drawer = document.getElementById(drawerId);
    const toggleBtn = document.getElementById(toggleBtnId);
    if (drawer) drawer.hidden = !open;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(Boolean(open)));
    if (open && drawer) {
      const firstInput = drawer.querySelector('input:not([type="hidden"]):not([type="checkbox"]), textarea, select');
      if (firstInput && typeof firstInput.focus === 'function') {
        firstInput.focus({ preventScroll: true });
      }
    }
  }

  function getSelectedDateStr() {
    if (!lastSnap) return '';
    return activeDay === 'tomorrow' ? (lastSnap.tomorrowDate || '') : (lastSnap.date || '');
  }

  function syncOutfitSelectOptions() {
    const sel = document.getElementById('ayLifeEvOutfit');
    if (!sel) return;
    const prev = sel.value;
    const items = Array.isArray(lastSnap?.wardrobe) ? lastSnap.wardrobe : [];
    const opts = ['<option value="">不绑定特定衣物</option>'];
    for (const w of items) {
      opts.push(`<option value="${escHtml(w.id)}">[${escHtml(w.tag)}] ${escHtml(w.name)}</option>`);
    }
    sel.innerHTML = opts.join('');
    if (prev && items.some((w) => w.id === prev)) sel.value = prev;
  }

  function renderCurrentWearBar() {
    const box = document.getElementById('ayLifeCurrentWearText');
    const lockPill = document.getElementById('ayLifeWearLockPill');
    const clearBtn = document.getElementById('ayLifeClearWearBtn');
    const w = lastSnap?.effectiveWear || null;
    if (box) {
      if (w) {
        const desc = w.description ? ` · ${w.description}` : '';
        const nai = w.naiTags ? ` (NAI: ${w.naiTags})` : ' (NAI: 留空直译)';
        box.textContent = `[${w.tag}] ${w.name}${desc}${nai}`;
      } else {
        box.textContent = '当前未指定穿着（留白，严禁编造衣柜外衣物或“宽松居家服”）';
      }
    }
    if (lockPill) {
      if (lastSnap?.wearLocked) {
        const prefix = w?.tag ? `${w.tag} · ` : '';
        lockPill.textContent = `${prefix}${lastSnap.wearLockedBy === 'bot' ? '对话锁定' : '穿戴中'}`;
        lockPill.className = 'ts-pill is-purple';
      } else if (lastSnap?.wearSource === 'schedule') {
        lockPill.textContent = w?.tag ? `${w.tag} · 跟随日程` : '跟随日程';
        lockPill.className = 'ts-pill is-green';
      } else if (lastSnap?.wearSource === 'home_auto') {
        lockPill.textContent = '在家默认睡衣';
        lockPill.className = 'ts-pill is-blue';
      } else {
        lockPill.textContent = '留白';
        lockPill.className = 'ts-pill is-neutral';
      }
    }
    if (clearBtn) {
      clearBtn.hidden = !w && lastSnap?.wearSource !== 'cleared';
    }
  }

  function renderScheduleTimeline() {
    const todayBtn = document.getElementById('ayLifeDayTodayBtn');
    const tmrBtn = document.getElementById('ayLifeDayTomorrowBtn');
    if (todayBtn) {
      todayBtn.classList.toggle('active', activeDay === 'today');
      todayBtn.classList.toggle('primary', activeDay === 'today');
      todayBtn.setAttribute('aria-pressed', String(activeDay === 'today'));
    }
    if (tmrBtn) {
      tmrBtn.classList.toggle('active', activeDay === 'tomorrow');
      tmrBtn.classList.toggle('primary', activeDay === 'tomorrow');
      tmrBtn.setAttribute('aria-pressed', String(activeDay === 'tomorrow'));
    }

    const badge = document.getElementById('ayLifeScheduleBadge');
    if (badge && lastSnap) {
      const dateStr = activeDay === 'tomorrow' ? lastSnap.tomorrowDate : lastSnap.date;
      const wk = activeDay === 'tomorrow' ? lastSnap.tomorrowWeekday : lastSnap.weekday;
      const locText = activeDay === 'today'
        ? (lastSnap.locationMode === 'outing' ? '此刻外出中' : '此刻在家')
        : '默认其余时间在家';
      badge.textContent = `${dateStr} ${wk || ''} · ${locText}`;
      badge.className = activeDay === 'today' && lastSnap.locationMode === 'outing'
        ? 'ts-pill is-blue'
        : 'ts-pill is-green';
    }

    const listEl = document.getElementById('ayLifeTimeline');
    if (!listEl) return;
    const events = activeDay === 'tomorrow'
      ? (Array.isArray(lastSnap?.tomorrowEvents) ? lastSnap.tomorrowEvents : [])
      : (Array.isArray(lastSnap?.todayEvents) ? lastSnap.todayEvents : []);

    if (!events.length) {
      listEl.innerHTML = `<div class="meta ay-life-empty">${activeDay === 'tomorrow' ? '明天暂无特别安排（默认在家）。点击右上角「+ 添加日程」安排行程。' : '今天暂无特别安排（默认在家）。点击右上角「+ 添加日程」，或在私聊里约好出门后她会自动写入这里。'}</div>`;
      return;
    }

    const activeId = activeDay === 'today' ? (lastSnap?.activeEvent?.id || '') : '';
    const effectiveWear = lastSnap?.effectiveWear || null;
    listEl.innerHTML = events.map((ev) => {
      const isNow = Boolean(activeId && ev.id === activeId);
      const srcLabel = ev.source === 'bot' ? 'Bot写入' : '手动';
      const modePill = ev.isOuting
        ? '<span class="ts-pill is-amber">出门</span>'
        : '<span class="ts-pill is-neutral">在家</span>';
      const boundOutfit = ev.outfitItem
        ? `[${ev.outfitItem.tag}] ${ev.outfitItem.name}`
        : '';
      const liveWearHint = (!boundOutfit && isNow && effectiveWear)
        ? `[${effectiveWear.tag}] ${effectiveWear.name}`
        : '';
      const timeLabel = isNow
        ? `此刻 · ${escHtml(ev.start)}–${escHtml(ev.end)}`
        : `${escHtml(ev.start)}–${escHtml(ev.end)}`;

      return `<div class="ts-tl-item${isNow ? ' is-now' : ''}">
        <div class="ts-tl-top">
          <span class="ts-tl-time">${timeLabel}</span>
          <div class="ts-tl-actions">
            <button type="button" class="small" data-ay-ev-edit="${escHtml(ev.id)}">编辑</button>
            <button type="button" class="small is-subtle-danger" data-ay-ev-del="${escHtml(ev.id)}">删除</button>
          </div>
        </div>
        <div class="ts-tl-body">
          <div class="ay-tl-title-row">
            <strong class="ay-tl-title">${escHtml(ev.activity)}</strong>
            <span class="ay-tl-badges">
              ${isNow ? '<span class="ts-pill is-blue">进行中</span>' : ''}
              ${modePill}
              <span class="ts-pill is-neutral">${srcLabel}</span>
            </span>
          </div>
          ${ev.location ? `<div class="ay-tl-meta">地点：${escHtml(ev.location)}</div>` : ''}
          ${boundOutfit ? `<div class="ay-tl-meta ay-tl-wear">绑定穿搭：<strong>${escHtml(boundOutfit)}</strong></div>` : ''}
          ${liveWearHint ? `<div class="ay-tl-meta ay-tl-wear">当前穿戴：<strong>${escHtml(liveWearHint)}</strong>（点右侧衣柜实时换装）</div>` : ''}
          ${ev.note ? `<div class="ay-tl-meta">备注：${escHtml(ev.note)}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('[data-ay-ev-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ayEvEdit;
        const ev = events.find((x) => x.id === id);
        if (!ev) return;
        editingEventId = ev.id;
        const set = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v ?? ''; };
        set('ayLifeEvStart', ev.start);
        set('ayLifeEvEnd', ev.end);
        set('ayLifeEvActivity', ev.activity);
        set('ayLifeEvLocation', ev.location || '');
        set('ayLifeEvNote', ev.note || '');
        set('ayLifeEvOutfit', ev.outfitId || '');
        const outChk = document.getElementById('ayLifeEvIsOuting');
        if (outChk) outChk.checked = Boolean(ev.isOuting);
        const submitBtn = document.getElementById('ayLifeEvSubmitBtn');
        if (submitBtn) submitBtn.textContent = '保存修改';
        const cancelBtn = document.getElementById('ayLifeEvCancelEditBtn');
        if (cancelBtn) cancelBtn.hidden = false;
        setStatusMsg('ayLifeEvMsg', '', 'meta');
        setDrawerOpen('ayLifeEvDrawer', 'ayLifeEvToggleDrawerBtn', true);
      });
    });

    listEl.querySelectorAll('[data-ay-ev-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.ayEvDel;
        btn.disabled = true;
        try {
          const r = await api('/api/after-you/life/schedule/delete', 'POST', {
            date: getSelectedDateStr(),
            id,
          });
          if (r?.ok) {
            if (editingEventId === id) {
              resetEventForm();
              setDrawerOpen('ayLifeEvDrawer', 'ayLifeEvToggleDrawerBtn', false);
            }
            renderAll(r);
            toast('已删除该条日程');
          } else {
            toast('⚠️ ' + (r?.error || '删除失败'));
          }
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function resetEventForm() {
    editingEventId = '';
    const clear = (elId, v = '') => { const el = document.getElementById(elId); if (el) el.value = v; };
    clear('ayLifeEvActivity');
    clear('ayLifeEvLocation');
    clear('ayLifeEvNote');
    clear('ayLifeEvOutfit');
    const outChk = document.getElementById('ayLifeEvIsOuting');
    if (outChk) outChk.checked = true;
    const submitBtn = document.getElementById('ayLifeEvSubmitBtn');
    if (submitBtn) submitBtn.textContent = '添加日程';
    const cancelBtn = document.getElementById('ayLifeEvCancelEditBtn');
    if (cancelBtn) cancelBtn.hidden = true;
  }

  function renderWardrobeTagsBar() {
    const bar = document.getElementById('ayLifeTagFilterBar');
    if (!bar) return;
    const allCount = Array.isArray(lastSnap?.wardrobe) ? lastSnap.wardrobe.length : 0;
    const counts = lastSnap?.countsByTag || {};
    const buttons = [
      { key: 'all', label: `全部 (${allCount})` },
      ...WARDROBE_TAGS.map((t) => ({ key: t, label: `${t} (${Number(counts[t]) || 0})` })),
    ];
    bar.innerHTML = buttons.map((b) => (
      `<button type="button" class="small ay-tag-chip${activeTagFilter === b.key ? ' primary is-active' : ''}" data-ay-tag-filter="${escHtml(b.key)}">${escHtml(b.label)}</button>`
    )).join('');
    bar.querySelectorAll('[data-ay-tag-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTagFilter = btn.dataset.ayTagFilter || 'all';
        renderWardrobeTagsBar();
        renderWardrobeGrid();
      });
    });
  }

  async function wearOutfitById(id, cardEl) {
    if (!id || !cardEl || cardEl.dataset.wearing === '1') return;
    cardEl.dataset.wearing = '1';
    cardEl.classList.add('is-wearing-busy');
    try {
      const r = await api('/api/after-you/life/wardrobe/wear', 'POST', {
        id,
        locked: true,
        reason: '控制台手动换装',
      });
      if (r?.ok) {
        renderAll(r);
        toast(`✅ 已切换穿着为「${r.worn?.item?.name || ''}」`);
      } else {
        toast('⚠️ ' + (r?.error || '换装失败'));
      }
    } finally {
      delete cardEl.dataset.wearing;
      cardEl.classList.remove('is-wearing-busy');
    }
  }

  function renderWardrobeGrid() {
    const grid = document.getElementById('ayLifeWardrobeGrid');
    if (!grid) return;
    const all = Array.isArray(lastSnap?.wardrobe) ? lastSnap.wardrobe : [];
    const list = activeTagFilter === 'all' ? all : all.filter((w) => w.tag === activeTagFilter);
    if (!list.length) {
      grid.innerHTML = `<div class="meta ay-life-empty" style="grid-column:1/-1">${activeTagFilter === 'all' ? '文字衣柜暂时是空的。点击右上角「+ 添置衣物」录入衣服，她就会严格照着穿（不会再瞎编“宽松居家服”）。' : `「${escHtml(activeTagFilter)}」标签下暂无衣物。`}</div>`;
      return;
    }
    const wornId = lastSnap?.effectiveWear?.id || '';
    grid.innerHTML = list.map((w) => {
      const isWorn = wornId === w.id;
      return `<div class="ts-outfit-card${isWorn ? ' is-worn' : ''}" role="button" tabindex="0" aria-pressed="${isWorn ? 'true' : 'false'}" data-ay-wd-wear="${escHtml(w.id)}" title="点击换装：${escHtml(w.name)}">
        <div class="ay-outfit-head">
          <span class="ts-pill ${isWorn ? 'is-purple' : 'is-neutral'}">${escHtml(w.tag)}</span>
          <span class="ay-outfit-state${isWorn ? ' is-worn' : ''}">${isWorn ? '穿戴中' : '点击换装'}</span>
        </div>
        <strong class="ay-outfit-name">${escHtml(w.name)}</strong>
        ${w.description ? `<span class="ay-outfit-desc">${escHtml(w.description)}</span>` : '<span class="ay-outfit-desc is-muted">未填中文细节</span>'}
        ${w.naiTags ? `<span class="ay-outfit-nai" title="${escHtml(w.naiTags)}">NAI: <code>${escHtml(w.naiTags)}</code></span>` : ''}
        <div class="ay-outfit-foot">
          <button type="button" class="small" data-ay-wd-edit="${escHtml(w.id)}">编辑</button>
          <button type="button" class="small is-subtle-danger" data-ay-wd-del="${escHtml(w.id)}">删除</button>
        </div>
      </div>`;
    }).join('');

    grid.querySelectorAll('.ts-outfit-card[data-ay-wd-wear]').forEach((card) => {
      card.addEventListener('click', (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('button')) return;
        void wearOutfitById(card.dataset.ayWdWear, card);
      });
      card.addEventListener('keydown', (ev) => {
        if (ev.target !== card) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          void wearOutfitById(card.dataset.ayWdWear, card);
        }
      });
    });

    grid.querySelectorAll('[data-ay-wd-edit]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.ayWdEdit;
        const item = all.find((x) => x.id === id);
        if (!item) return;
        editingWardrobeId = item.id;
        const set = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v ?? ''; };
        set('ayLifeWdTag', item.tag);
        set('ayLifeWdName', item.name);
        set('ayLifeWdDesc', item.description || '');
        set('ayLifeWdNaiTags', item.naiTags || '');
        const submitBtn = document.getElementById('ayLifeWdSubmitBtn');
        if (submitBtn) submitBtn.textContent = '保存衣物修改';
        const cancelBtn = document.getElementById('ayLifeWdCancelEditBtn');
        if (cancelBtn) cancelBtn.hidden = false;
        setStatusMsg('ayLifeWdMsg', '', 'meta');
        setDrawerOpen('ayLifeWdDrawer', 'ayLifeWdToggleDrawerBtn', true);
      });
    });

    grid.querySelectorAll('[data-ay-wd-del]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.ayWdDel;
        btn.disabled = true;
        try {
          const r = await api('/api/after-you/life/wardrobe/delete', 'POST', { id });
          if (r?.ok) {
            if (editingWardrobeId === id) {
              resetWardrobeForm();
              setDrawerOpen('ayLifeWdDrawer', 'ayLifeWdToggleDrawerBtn', false);
            }
            renderAll(r);
            toast('已删除衣物');
          } else {
            toast('⚠️ ' + (r?.error || '删除失败'));
          }
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function resetWardrobeForm() {
    editingWardrobeId = '';
    const clear = (elId) => { const el = document.getElementById(elId); if (el) el.value = ''; };
    clear('ayLifeWdName');
    clear('ayLifeWdDesc');
    clear('ayLifeWdNaiTags');
    const submitBtn = document.getElementById('ayLifeWdSubmitBtn');
    if (submitBtn) submitBtn.textContent = '添加衣服';
    const cancelBtn = document.getElementById('ayLifeWdCancelEditBtn');
    if (cancelBtn) cancelBtn.hidden = true;
  }

  function renderAll(snap) {
    lastSnap = snap || null;
    if (!lastSnap) return;
    const enEl = document.getElementById('ayLifeEnabled');
    if (enEl) enEl.checked = lastSnap.enabled !== false;
    const pill = document.getElementById('ayLifeStatusPill');
    if (pill) {
      const cnt = Array.isArray(lastSnap.wardrobe) ? lastSnap.wardrobe.length : 0;
      pill.textContent = lastSnap.enabled !== false
        ? `已启用 · 衣柜 ${cnt} 件`
        : '已停用';
      pill.className = lastSnap.enabled !== false ? 'ts-pill is-green' : 'ts-pill is-neutral';
    }
    syncOutfitSelectOptions();
    renderCurrentWearBar();
    renderScheduleTimeline();
    renderWardrobeTagsBar();
    renderWardrobeGrid();
    const previewEl = document.getElementById('ayLifePromptPreview');
    if (previewEl) {
      previewEl.textContent = lastSnap.promptPreview || '当前已关闭注入，不会向主人私聊追加生活日程与衣柜信息。';
    }
  }

  async function loadAfterYouLifePanel() {
    bindEvents();
    try {
      const r = await api('/api/after-you/life');
      if (r?.ok) renderAll(r);
    } catch {}
  }

  function bindEvents() {
    if (bound) return;
    bound = true;

    document.getElementById('ayLifeRefreshBtn')?.addEventListener('click', () => {
      void loadAfterYouLifePanel();
    });

    document.getElementById('ayLifeEnabled')?.addEventListener('change', async function () {
      try {
        const r = await api('/api/after-you/life/config', 'POST', { enabled: Boolean(this.checked) });
        if (r?.ok) {
          renderAll(r);
          toast(this.checked ? '✅ 已启用新生活日程与文字衣柜' : '⏸ 已暂停新生活日程与文字衣柜注入');
        }
      } catch (err) {
        toast('⚠️ ' + (err?.message ?? err));
      }
    });

    document.getElementById('ayLifeDayTodayBtn')?.addEventListener('click', () => {
      activeDay = 'today';
      resetEventForm();
      renderScheduleTimeline();
    });

    document.getElementById('ayLifeDayTomorrowBtn')?.addEventListener('click', () => {
      activeDay = 'tomorrow';
      resetEventForm();
      renderScheduleTimeline();
    });

    document.getElementById('ayLifeClearWearBtn')?.addEventListener('click', async function () {
      this.disabled = true;
      try {
        const r = await api('/api/after-you/life/wardrobe/wear', 'POST', {
          clear: true,
          locked: true,
          reason: '控制台手动清空留白',
        });
        if (r?.ok) {
          renderAll(r);
          toast('已清空此刻穿着（留白）');
        }
      } finally {
        this.disabled = false;
      }
    });

    document.getElementById('ayLifeEvCancelEditBtn')?.addEventListener('click', () => {
      resetEventForm();
      setStatusMsg('ayLifeEvMsg', '', 'meta');
      setDrawerOpen('ayLifeEvDrawer', 'ayLifeEvToggleDrawerBtn', false);
    });

    document.getElementById('ayLifeEvSubmitBtn')?.addEventListener('click', async function () {
      const activity = document.getElementById('ayLifeEvActivity')?.value?.trim() || '';
      if (!activity) {
        setStatusMsg('ayLifeEvMsg', '⚠ 请填写日程内容', 'meta err');
        return;
      }
      this.disabled = true;
      setStatusMsg('ayLifeEvMsg', '保存中…', 'meta');
      try {
        const r = await api('/api/after-you/life/schedule/upsert', 'POST', {
          id: editingEventId || undefined,
          date: getSelectedDateStr() || undefined,
          start: document.getElementById('ayLifeEvStart')?.value || '10:00',
          end: document.getElementById('ayLifeEvEnd')?.value || '12:00',
          activity,
          location: document.getElementById('ayLifeEvLocation')?.value?.trim() || '',
          isOuting: Boolean(document.getElementById('ayLifeEvIsOuting')?.checked),
          outfitId: document.getElementById('ayLifeEvOutfit')?.value || '',
          note: document.getElementById('ayLifeEvNote')?.value?.trim() || '',
        });
        if (r?.ok) {
          resetEventForm();
          renderAll(r);
          setStatusMsg('ayLifeEvMsg', '✅ 已保存日程', 'meta ok');
          setDrawerOpen('ayLifeEvDrawer', 'ayLifeEvToggleDrawerBtn', false);
          toast('✅ 日程已保存');
        } else {
          setStatusMsg('ayLifeEvMsg', '❌ ' + (r?.error || '保存失败'), 'meta err');
        }
      } finally {
        this.disabled = false;
      }
    });

    document.getElementById('ayLifeWdCancelEditBtn')?.addEventListener('click', () => {
      resetWardrobeForm();
      setStatusMsg('ayLifeWdMsg', '', 'meta');
      setDrawerOpen('ayLifeWdDrawer', 'ayLifeWdToggleDrawerBtn', false);
    });

    document.getElementById('ayLifeWdSubmitBtn')?.addEventListener('click', async function () {
      const tag = document.getElementById('ayLifeWdTag')?.value || '';
      const name = document.getElementById('ayLifeWdName')?.value?.trim() || '';
      const description = document.getElementById('ayLifeWdDesc')?.value?.trim() || '';
      const naiTags = document.getElementById('ayLifeWdNaiTags')?.value?.trim() || '';
      if (!name) {
        setStatusMsg('ayLifeWdMsg', '⚠ 请填写衣服名称', 'meta err');
        return;
      }
      this.disabled = true;
      setStatusMsg('ayLifeWdMsg', '保存中…', 'meta');
      try {
        const endpoint = editingWardrobeId
          ? '/api/after-you/life/wardrobe/update'
          : '/api/after-you/life/wardrobe/add';
        const payload = editingWardrobeId
          ? { id: editingWardrobeId, tag, name, description, naiTags }
          : { tag, name, description, naiTags };
        const r = await api(endpoint, 'POST', payload);
        if (r?.ok) {
          resetWardrobeForm();
          renderAll(r);
          setStatusMsg('ayLifeWdMsg', '✅ 已保存衣物', 'meta ok');
          setDrawerOpen('ayLifeWdDrawer', 'ayLifeWdToggleDrawerBtn', false);
          toast('✅ 衣柜已更新');
        } else {
          setStatusMsg('ayLifeWdMsg', '❌ ' + (r?.error || '保存失败'), 'meta err');
        }
      } finally {
        this.disabled = false;
      }
    });
  }

  window.loadAfterYouLifePanel = loadAfterYouLifePanel;
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/after-you-life', () => ({ registered: true }));
}
