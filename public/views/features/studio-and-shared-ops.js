(function initView_studio_and_shared_ops(globalScope) {
  const __run = function (AYL) {
// ── 跨端共享记忆账本、上下文定量守卫、扩展状态表、分片图片拉取与 AGY 自拍画室控制器 (public/views/studio-and-shared-ops.js) ──
// ── 跨端共享记忆账本控制器 ────────────────────────────────────────────────
function fillSharedMemoryForm(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  document.getElementById('smEnabled').checked = cfg.enabled !== false;
  document.getElementById('smInjectOwner').checked = cfg.injectOwnerPrivate !== false;
  document.getElementById('smInjectGroup').checked = cfg.injectGroupPublic !== false;
  document.getElementById('smAllowCatWrite').checked = cfg.allowCatWritePublic !== false;
  document.getElementById('smInjectMax').value = String(cfg.promptInjectMax ?? 12);
  smFormInitialized = true;
}

async function refreshSharedMemory({ fillForm = false } = {}) {
  const box = document.getElementById('smEntryList');
  if (!box) return;
  const reqFilter = smCurrentFilter;
  const seq = ++smListReqSeq;
  try {
    const q = new URLSearchParams();
    if (reqFilter === 'owner' || reqFilter === 'public') q.set('visibility', reqFilter);
    else if (reqFilter === 'group_fun') q.set('category', 'group_fun');
    q.set('limit', '100');
    const r = await api('/api/shared-memory/admin/list?' + q.toString());
    if (seq !== smListReqSeq || reqFilter !== smCurrentFilter) return;
    if (!r || !r.ok) {
      box.innerHTML = `<span class="meta err">读取失败：${esc(r?.error || '未知错误')}</span>`;
      return;
    }
    if (fillForm && r.config) fillSharedMemoryForm(r.config);
    const items = Array.isArray(r.items) ? r.items : [];
    if (!items.length) {
      box.innerHTML = '<div class="empty-state"><strong>暂无匹配的跨端共享记忆</strong><p>你可以在上方手动添加，或直接在桌面客户端对 AI 说「帮我记进哈基米共享记忆：…」。</p></div>';
      return;
    }
    const catMap = {
      preference: '❤️ 偏好约定',
      event: '📅 近期动态',
      note: '📌 备忘笔记',
      group_fun: '🐾 群聊见闻',
    };
    box.replaceChildren();
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'sm-entry-item' + (it.pinned ? ' is-pinned' : '');
      const left = document.createElement('div');
      left.style.flex = '1';
      left.style.minWidth = '220px';

      const badges = document.createElement('div');
      badges.style.display = 'flex';
      badges.style.gap = '6px';
      badges.style.flexWrap = 'wrap';
      badges.style.alignItems = 'center';
      badges.style.marginBottom = '4px';

      const visPill = document.createElement('span');
      visPill.className = 'pill ' + (it.visibility === 'owner' ? 'r' : 'g');
      visPill.textContent = it.visibility === 'owner' ? '🔒 主人私密' : '🌐 公开日常';
      badges.appendChild(visPill);

      const catPill = document.createElement('span');
      catPill.className = 'pill b';
      catPill.textContent = catMap[it.category] || '📌 记忆';
      badges.appendChild(catPill);

      if (it.pinned) {
        const pinPill = document.createElement('span');
        pinPill.className = 'pill y';
        pinPill.textContent = '📌 置顶常驻';
        badges.appendChild(pinPill);
      }

      const srcMeta = document.createElement('span');
      srcMeta.className = 'meta';
      const timeStr = it.updatedAt ? new Date(it.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '';
      srcMeta.textContent = `来源: ${it.source || 'desktop'}${timeStr ? ' · ' + timeStr : ''}`;
      badges.appendChild(srcMeta);

      const contentDiv = document.createElement('div');
      contentDiv.textContent = it.content;
      left.append(badges, contentDiv);

      const actions = document.createElement('div');
      actions.className = 'row';
      actions.style.gap = '6px';

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'small';
      pinBtn.textContent = it.pinned ? '取消置顶' : '置顶';
      pinBtn.addEventListener('click', async () => {
        await api('/api/shared-memory/admin/update', 'POST', { id: it.id, pinned: !it.pinned });
        await refreshSharedMemory();
      });

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = 'small';
      visBtn.textContent = it.visibility === 'owner' ? '转为公开' : '设为主人私密';
      visBtn.addEventListener('click', async () => {
        const nextV = it.visibility === 'owner' ? 'public' : 'owner';
        const resUp = await api('/api/shared-memory/admin/update', 'POST', { id: it.id, visibility: nextV });
        if (!resUp.ok) showConsoleToast('❌ ' + (resUp.error || '修改失败'));
        await refreshSharedMemory();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'small is-subtle-danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', async () => {
        await api('/api/shared-memory/admin/delete', 'POST', { id: it.id });
        await refreshSharedMemory();
      });

      actions.append(pinBtn, visBtn, delBtn);
      row.append(left, actions);
      box.appendChild(row);
    }
  } catch (err) {
    if (seq !== smListReqSeq || reqFilter !== smCurrentFilter) return;
    box.innerHTML = `<span class="meta err">加载失败：${esc(err?.message ?? err)}</span>`;
  }
}

document.getElementById('smSaveCfgBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('smCfgMsg');
  msgEl.textContent = '保存中…';
  msgEl.className = 'meta';
  try {
    const payload = {
      enabled: document.getElementById('smEnabled').checked,
      injectOwnerPrivate: document.getElementById('smInjectOwner').checked,
      injectGroupPublic: document.getElementById('smInjectGroup').checked,
      allowCatWritePublic: document.getElementById('smAllowCatWrite').checked,
      promptInjectMax: Number(document.getElementById('smInjectMax').value ?? 12),
    };
    const r = await api('/api/shared-memory/admin/config', 'POST', { config: payload });
    if (r.ok) {
      fillSharedMemoryForm(r.config);
      msgEl.textContent = '✅ 已保存并立即生效';
      msgEl.className = 'meta ok';
      showConsoleToast('已保存跨端共享记忆设置');
    } else {
      msgEl.textContent = '❌ ' + (r.error || '保存失败');
      msgEl.className = 'meta err';
    }
  } finally {
    this.disabled = false;
  }
});

document.getElementById('smAddBtn')?.addEventListener('click', async function () {
  const inputEl = document.getElementById('smNewContent');
  const content = inputEl.value.trim();
  if (!content) {
    showConsoleToast('请先输入要记住的内容');
    return;
  }
  this.disabled = true;
  try {
    const r = await api('/api/shared-memory/admin/upsert', 'POST', {
      content,
      visibility: document.getElementById('smNewVis').value,
      category: document.getElementById('smNewCat').value,
      pinned: document.getElementById('smNewPinned').checked,
      source: 'console',
    });
    if (r.ok) {
      inputEl.value = '';
      document.getElementById('smNewPinned').checked = false;
      showConsoleToast(r.downgradedToOwner
        ? '⚠️ 检测到敏感路径/凭据特征，已自动保护性存入「🔒主人私密」层'
        : '✅ 已写入跨端共享记忆');
      await refreshSharedMemory();
    } else {
      showConsoleToast('❌ ' + (r.error || '写入失败'));
    }
  } finally {
    this.disabled = false;
  }
});

document.getElementById('smNewContent')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    document.getElementById('smAddBtn')?.click();
  }
});

document.querySelectorAll('#smFilterTabs [data-sm-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    smCurrentFilter = btn.dataset.smFilter || 'all';
    document.querySelectorAll('#smFilterTabs [data-sm-filter]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    void refreshSharedMemory();
  });
});

document.getElementById('smRefreshBtn')?.addEventListener('click', () => void refreshSharedMemory({ fillForm: false }));
document.getElementById('smClearBtn')?.addEventListener('click', async () => {
  const visLabel = smCurrentFilter === 'owner'
    ? '主人私密'
    : smCurrentFilter === 'public'
      ? '公开日常'
      : smCurrentFilter === 'group_fun'
        ? '群聊见闻'
        : '全部';
  if (!(await uiConfirm(`确定要清空「${visLabel}」跨端共享记忆吗？`))) return;
  const payload = smCurrentFilter === 'group_fun'
    ? { visibility: 'all', category: 'group_fun' }
    : { visibility: (smCurrentFilter === 'owner' || smCurrentFilter === 'public') ? smCurrentFilter : 'all', category: 'all' };
  const r = await api('/api/shared-memory/admin/clear', 'POST', payload);
  if (r.ok) {
    showConsoleToast(`已清空 ${r.removedCount || 0} 条共享记忆`);
    await refreshSharedMemory();
  }
});

let __cgAutoSaveTimer = null;
async function saveContextGuardFromUi({ silentToast = false } = {}) {
  const saveBtn = document.getElementById('cgSaveBtn');
  if (saveBtn) saveBtn.disabled = true;
  const msgEl = document.getElementById('cgStatusMsg');
  if (msgEl) {
    msgEl.textContent = silentToast ? '自动保存中…' : '保存中…';
    msgEl.className = 'meta';
  }
  try {
    const rawIdle = String(document.getElementById('cgIdleMinutes')?.value ?? '').trim();
    const rawCarry = String(document.getElementById('cgCarryover')?.value ?? '').trim();
    const rawPrivCarry = String(document.getElementById('cgPrivCarryover')?.value ?? '').trim();
    const payload = {
      enabled: Boolean(document.getElementById('cgEnabled')?.checked),
      qqGroupsOnly: Boolean(document.getElementById('cgQQGroupsOnly')?.checked),
      warmGroupGrace: Boolean(document.getElementById('cgWarmGroup')?.checked),
      coldGroupRotation: Boolean(document.getElementById('cgColdGroup')?.checked),
      maxContextTokens: Number(document.getElementById('cgMaxTokens')?.value) || 80000,
      maxTurnsPerConv: Number(document.getElementById('cgMaxTurns')?.value) || 25,
      idleResetMinutes: rawIdle === '' ? 30 : Number(rawIdle),
      carryoverMessages: rawCarry === '' ? 14 : Number(rawCarry),
      privateOverride: {
        enabled: Boolean(document.getElementById('cgPrivateEnabled')?.checked),
        maxContextTokens: Number(document.getElementById('cgPrivMaxTokens')?.value) || 120000,
        maxTurnsPerConv: Number(document.getElementById('cgPrivMaxTurns')?.value) || 35,
        carryoverMessages: rawPrivCarry === '' ? 16 : Number(rawPrivCarry),
        compressMode: document.getElementById('cgPrivCompressMode')?.value || 'auto',
      },
    };
    const r = await api('/api/context-guard', 'POST', { contextGuard: payload });
    if (r && r.ok && r.contextGuard) {
      fillContextGuardForm(r.contextGuard);
      if (msgEl) {
        msgEl.textContent = `✅ 已自动保存并生效（上限 ${fmtCtxTokens(r.contextGuard.maxContextTokens)} / ${r.contextGuard.maxTurnsPerConv} 轮 / 空闲 ${r.contextGuard.idleResetMinutes}m 防暴击）`;
        msgEl.className = 'meta ok';
      }
      if (typeof window !== 'undefined' && window.__lgAppleMotion?.showAutoSaveWhisper) {
        window.__lgAppleMotion.showAutoSaveWhisper('section-social-v2');
      }
      if (!silentToast && typeof showConsoleToast === 'function') {
        showConsoleToast('已保存上下文定量换新护栏');
      }
      if (typeof refreshSessions === 'function') await refreshSessions();
    } else if (msgEl) {
      msgEl.textContent = '❌ ' + (r?.error || '保存失败');
      msgEl.className = 'meta err';
    }
  } catch (err) {
    if (msgEl) {
      msgEl.textContent = '❌ ' + (err?.message ?? err);
      msgEl.className = 'meta err';
    }
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

document.getElementById('cgSaveBtn')?.addEventListener('click', function () {
  if (__cgAutoSaveTimer) { clearTimeout(__cgAutoSaveTimer); __cgAutoSaveTimer = null; }
  void saveContextGuardFromUi({ silentToast: false });
});

document.getElementById('cgEditPanel')?.addEventListener('change', function (ev) {
  if (typeof window !== 'undefined' && (window.__cgHydratingForm || window.__v2HydratingForm)) return;
  const t = ev?.target;
  if (!t || !t.matches || !t.matches('input,select,textarea')) return;
  if (t.classList?.contains('cg-inline-num-input')) return;
  if (__cgAutoSaveTimer) clearTimeout(__cgAutoSaveTimer);
  __cgAutoSaveTimer = setTimeout(() => {
    __cgAutoSaveTimer = null;
    void saveContextGuardFromUi({ silentToast: true });
  }, 280);
});

document.getElementById('cgCompactAllBtn')?.addEventListener('click', async function () {
  this.disabled = true;
  const msgEl = document.getElementById('cgStatusMsg');
  msgEl.textContent = '正在归档旧长上下文…';
  msgEl.className = 'meta';
  try {
    const r = await api('/api/context-guard/compact', 'POST', { all: true });
    if (r.ok) {
      const totalFreed = (r.compacted || []).reduce((acc, x) => acc + (Number(x.prevTokens) || 0), 0);
      msgEl.textContent = r.compactedCount > 0
        ? `🧹 已无损瘦身 ${r.compactedCount} 个会话，合计释放 ${fmtCtxTokens(totalFreed)} 历史上下文（记忆与角色卡完整保留）`
        : '✨ 所有会话当前均已是干净轻量状态，无需瘦身';
      msgEl.className = 'meta ok';
      showConsoleToast(msgEl.textContent);
      await refreshSessions();
    } else {
      msgEl.textContent = '❌ ' + (r.error || '执行失败');
      msgEl.className = 'meta err';
    }
  } catch (err) {
    msgEl.textContent = '❌ ' + (err?.message ?? err);
    msgEl.className = 'meta err';
  } finally {
    this.disabled = false;
  }
});

// ── 全量表情可视化管理面板 (Issue #9) ─────────────────────────────────────────

function buildStickerImageSrc(id) {
  const sidecarObj = typeof window !== 'undefined' ? (window.__CAT_SIDECAR__ || null) : null;
  const token = (sidecarObj && sidecarObj.consoleToken)
    || (typeof safeStorageGet === 'function' ? safeStorageGet('consoleToken') : '')
    || '';
  const q = new URLSearchParams({ id: String(id || '') });
  if (token) q.set('token', token);
  return `/api/stickers/image?${q.toString()}`;
}

const stickerImageInflightMap = new Map();
const refImageInflightMap = new Map();

async function fetchChunkedImageDataUrl(baseUrl, { concurrency = 3 } = {}) {
  const r = await api(baseUrl);
  if (!r || !r.ok) return r || { ok: false };
  if (typeof r.dataUrl === 'string' && r.dataUrl) return r;
  const total = Number(r.totalChunks) || 0;
  if (!r.chunked || total <= 0) return r;
  const parts = new Array(total);
  const sep = baseUrl.includes('?') ? '&' : '?';
  let nextIdx = 0;
  let failedErr = null;
  const workerCount = Math.min(Math.max(1, Number(concurrency) || 3), total);
  const runWorker = async () => {
    while (!failedErr) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= total) break;
      const cr = await api(`${baseUrl}${sep}chunk=${idx}`);
      if (!cr || !cr.ok || typeof cr.data !== 'string') {
        failedErr = new Error(cr?.error || `图片分块 #${idx} 拉取失败`);
        break;
      }
      parts[idx] = cr.data;
    }
  };
  const workers = [];
  for (let w = 0; w < workerCount; w += 1) workers.push(runWorker());
  await Promise.all(workers);
  if (failedErr) throw failedErr;
  const mime = r.mimeType || 'image/png';
  return {
    ...r,
    dataUrl: `data:${mime};base64,${parts.join('')}`,
  };
}
if (typeof window !== 'undefined') {
  window.__catFetchChunkedImageDataUrl = fetchChunkedImageDataUrl;
}

  const __pub = { refreshSharedMemory, buildStickerImageSrc, stickerImageInflightMap, fetchChunkedImageDataUrl };
  if (AYL) {
    AYL.exportGlobal(__pub, 'studio-and-shared-ops');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('studio-and-shared-ops', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
