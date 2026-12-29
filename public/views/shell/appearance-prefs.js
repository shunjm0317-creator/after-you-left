/**
 * Tessera Daylight 外观、轻量浮层与自定义背景偏好控制器 (public/views/appearance-prefs.js)
 *
 * 从 bilibili.js:641-1872 剥离重构：
 * - 彻底移除旧液态玻璃 / 磨砂 / __lgOptics / lgTuner / WebGL 过渡遮罩逻辑
 * - 提供轻量级 window.__tsPopover（并别名 window.__lgPopover 保持向后兼容）
 * - 提供安全空桩 window.__lgHorizontalScrollMask 防止旧调用报错
 * - 锁定一期浅色 Daylight 主题（data-theme="light", data-design="tessera-daylight"）
 * - 保留完整自定义背景图片上传/拖拽/虚化/遮罩/适应方式/IndexedDB 缓存与 /api/ui-prefs 后端同步
 */
(function initView_appearance_prefs(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const root = document.documentElement;
    if (root) {
      let savedLinearTheme = 'dark';
      try {
        const stored = localStorage.getItem('ayl-linear-theme');
        if (stored === 'light' || stored === 'dark') savedLinearTheme = stored;
      } catch (_) {}
      root.dataset.theme = savedLinearTheme;
      root.dataset.design = 'linear-obsidian';
      root.style.colorScheme = savedLinearTheme;
      delete root.dataset.themeVariant;
      delete root.dataset.noMagnetic;
    }

    // ── 1. 轻量 Popover 控制器（__tsPopover + __lgPopover 兼容别名） ──
    const openGroups = new Map();
    const closeTimers = new WeakMap();

    function containsNode(rootNode, target) {
      if (!rootNode || !target) return false;
      if (rootNode === target) return true;
      if (typeof rootNode.contains === 'function') return Boolean(rootNode.contains(target));
      let cur = target.parentNode || target.parentElement;
      while (cur) {
        if (cur === rootNode) return true;
        cur = cur.parentNode || cur.parentElement;
      }
      return false;
    }

    function cancelClose(popEl) {
      if (!popEl) return;
      const t = closeTimers.get(popEl);
      if (t) {
        clearTimeout(t);
        closeTimers.delete(popEl);
      }
      popEl.classList?.remove('is-pop-closing');
    }

    function closePopover(popEl, triggerEl, opts = {}) {
      if (!popEl) return;
      cancelClose(popEl);
      if (triggerEl && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('aria-expanded', 'false');
        triggerEl.classList?.remove('is-active');
      }
      for (const [grp, rec] of openGroups.entries()) {
        if (rec && rec.popEl === popEl) openGroups.delete(grp);
      }
      const finish = () => {
        popEl.classList?.remove('is-pop-closing');
        popEl.hidden = true;
        if (typeof opts.onClosed === 'function') opts.onClosed();
      };
      if (opts.immediate || popEl.hidden) {
        finish();
        return;
      }
      popEl.classList?.add('is-pop-closing');
      const timer = setTimeout(() => {
        closeTimers.delete(popEl);
        finish();
      }, 145);
      closeTimers.set(popEl, timer);
    }

    function openPopover(popEl, triggerEl, opts = {}) {
      if (!popEl) return;
      const group = opts.exclusiveGroup || '';
      if (group && openGroups.has(group)) {
        const prev = openGroups.get(group);
        if (prev && prev.popEl && prev.popEl !== popEl) {
          closePopover(prev.popEl, prev.triggerEl, { immediate: true, onClosed: prev.onClosed });
        }
      }
      cancelClose(popEl);
      popEl.hidden = false;
      if (triggerEl && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('aria-expanded', 'true');
        triggerEl.classList?.add('is-active');
      }
      if (group) {
        openGroups.set(group, { popEl, triggerEl, onClosed: opts.onClosed });
      }
    }

    function isPopoverOpen(popEl) {
      return Boolean(popEl && !popEl.hidden && !popEl.classList?.contains('is-pop-closing'));
    }

    function togglePopover(popEl, triggerEl, opts = {}) {
      if (isPopoverOpen(popEl)) closePopover(popEl, triggerEl, opts);
      else openPopover(popEl, triggerEl, opts);
    }

    const tsPopover = Object.freeze({
      open: openPopover,
      close: closePopover,
      cancelClose,
      toggle: togglePopover,
      isOpen: isPopoverOpen,
    });

    const tsScrollMaskStub = Object.freeze({
      syncElement() {},
    });

    // Linear 双主题快捷切换桥接
    const applyInstantColorThemeStub = (nextTheme) => {
      if (typeof globalScope.setLinearTheme === 'function') {
        globalScope.setLinearTheme(nextTheme || (root && root.dataset.theme === 'light' ? 'dark' : 'light'));
      }
    };

    // ── 2. 自定义背景图片与 /api/ui-prefs 后端同步 ──
    const themeHubBtn = document.getElementById('simpleModeToggle');
    const bgPopover = document.getElementById('bgSettingsPopover');
    const bgCloseBtn = document.getElementById('bgSettingsClose');
    const bgFileInput = document.getElementById('customBgFileInput');
    const bgDropzone = document.getElementById('customBgDropzone');
    const bgUploadBtn = document.getElementById('customBgUploadBtn');
    const bgResetBtn = document.getElementById('customBgResetBtn');
    const bgPreviewWrap = document.getElementById('customBgPreview');
    const bgPreviewImg = document.getElementById('customBgPreviewImg');
    const bgEmptyWrap = document.getElementById('customBgEmpty');
    const bgMetaTag = document.getElementById('customBgMeta');
    const bgBlurRange = document.getElementById('customBgBlurRange');
    const bgBlurVal = document.getElementById('customBgBlurVal');
    const bgBlurResetBtn = document.getElementById('customBgBlurResetBtn');
    const bgScrimRange = document.getElementById('customBgScrimRange');
    const bgScrimVal = document.getElementById('customBgScrimVal');
    const bgScrimResetBtn = document.getElementById('customBgScrimResetBtn');
    const bgParamsResetBtn = document.getElementById('customBgParamsResetBtn');
    const bgFitTabs = document.getElementById('customBgFitTabs');

    const MAX_CUSTOM_BG_BYTES = 8 * 1024 * 1024;
    const ALLOWED_BG_MIMES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
    const BG_PREFS_KEY = 'agy-hakimipara-bg-prefs';
    const BG_FALLBACK_KEY = 'agy-hakimipara-bg-image-fallback';
    const BG_DB_NAME = 'agy-hakimipara-ui-db';
    const BG_STORE_NAME = 'assets';
    const BG_RECORD_KEY = 'custom-wallpaper';
    const SAFE_LOCALSTORAGE_BG_MAX_CHARS = 2400000;
    const DEFAULT_BG_BLUR = 0;
    const DEFAULT_BG_SCRIM = 28;

    let uiPrefsSyncTimer = 0;
    let uiPrefsEditGen = 0;
    let uiBgEditGen = 0;
    let currentObjectUrl = null;
    let hasCustomBg = false;

    const bgPrefs = {
      blur: DEFAULT_BG_BLUR,
      scrim: DEFAULT_BG_SCRIM,
      fit: 'cover',
      fileName: '',
    };

    try {
      const rawPrefs = JSON.parse(localStorage.getItem(BG_PREFS_KEY) || 'null');
      if (rawPrefs && typeof rawPrefs === 'object') {
        if (Number.isFinite(Number(rawPrefs.blur))) bgPrefs.blur = Math.max(0, Math.min(24, Math.round(Number(rawPrefs.blur))));
        if (Number.isFinite(Number(rawPrefs.scrim))) bgPrefs.scrim = Math.max(0, Math.min(85, Math.round(Number(rawPrefs.scrim))));
        if (rawPrefs.fit === 'contain' || rawPrefs.fit === 'cover') bgPrefs.fit = rawPrefs.fit;
        if (typeof rawPrefs.fileName === 'string') bgPrefs.fileName = rawPrefs.fileName.slice(0, 120);
      }
    } catch (_) {}

    function saveBgPrefs() {
      try { localStorage.setItem(BG_PREFS_KEY, JSON.stringify(bgPrefs)); } catch (_) {}
    }

    function callApi(url, method, body) {
      if (typeof globalScope.api === 'function') return globalScope.api(url, method, body);
      if (AYL && AYL.api) return AYL.api.request(url, method || 'GET', body);
      return Promise.resolve(null);
    }

    function notify(msg) {
      if (typeof globalScope.showConsoleToast === 'function') globalScope.showConsoleToast(msg);
    }

    function collectUiPrefsPayload() {
      const activeTheme = root && root.dataset && root.dataset.theme === 'light' ? 'light' : 'dark';
      return {
        styleMode: 'linear-obsidian',
        theme: activeTheme,
        blur: bgPrefs.blur,
        scrim: bgPrefs.scrim,
        fit: bgPrefs.fit,
        fileName: bgPrefs.fileName || '',
      };
    }

    function syncUiPrefsToBackendNow() {
      if (uiPrefsSyncTimer) {
        clearTimeout(uiPrefsSyncTimer);
        uiPrefsSyncTimer = 0;
      }
      return callApi('/api/ui-prefs', 'POST', { prefs: collectUiPrefsPayload() }).catch(() => null);
    }

    function scheduleSyncUiPrefsToBackend(delayMs) {
      if (uiPrefsSyncTimer) {
        clearTimeout(uiPrefsSyncTimer);
        uiPrefsSyncTimer = 0;
      }
      if (!delayMs || delayMs <= 0) {
        void syncUiPrefsToBackendNow();
        return;
      }
      uiPrefsSyncTimer = setTimeout(() => {
        uiPrefsSyncTimer = 0;
        void syncUiPrefsToBackendNow();
      }, delayMs);
    }

    function isMcpEmbeddedEnv() {
      return Boolean(globalScope.__CAT_MCP_APP__ || (globalScope.__CAT_SIDECAR__ && globalScope.__CAT_SIDECAR__.mcpApp));
    }

    function ensureBgLayerImg() {
      const existing = document.getElementById('customBgImg');
      if (existing) return existing;
      const layer = document.getElementById('customBgLayer');
      if (!layer || !document.createElement) return null;
      const img = document.createElement('img');
      img.id = 'customBgImg';
      img.className = 'custom-bg-img';
      img.alt = '';
      img.decoding = 'async';
      layer.insertBefore(img, layer.firstChild || null);
      return img;
    }

    function dataUrlToBlobSafe(dataUrl) {
      if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/') !== 0 || typeof Blob === 'undefined' || typeof atob !== 'function') {
        return null;
      }
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return null;
      try {
        const mime = dataUrl.slice(5, commaIdx).split(';')[0] || 'image/png';
        const b64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
        const binStr = atob(b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
        return new Blob([bytes], { type: mime });
      } catch (_) {
        return null;
      }
    }

    function inferImageMimeFromFile(file) {
      let mime = file && file.type ? String(file.type).toLowerCase().trim() : '';
      if (mime === 'image/jpg') mime = 'image/jpeg';
      if (ALLOWED_BG_MIMES.indexOf(mime) !== -1) return mime;
      const name = file && file.name ? String(file.name).toLowerCase().trim() : '';
      if (/\.png$/i.test(name)) return 'image/png';
      if (/\.(?:jpe?g)$/i.test(name)) return 'image/jpeg';
      if (/\.webp$/i.test(name)) return 'image/webp';
      if (/\.gif$/i.test(name)) return 'image/gif';
      return mime;
    }

    function estimateDataUrlBytes(dataUrl) {
      if (typeof dataUrl !== 'string') return 0;
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return 0;
      const b64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
      if (!b64) return 0;
      const pad = b64.slice(-2) === '==' ? 2 : (b64.slice(-1) === '=' ? 1 : 0);
      return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
    }

    function applyBgPrefsToDom() {
      if (root) {
        root.style.setProperty('--custom-bg-blur', `${bgPrefs.blur}px`);
        root.style.setProperty('--custom-bg-scrim-alpha', String(bgPrefs.scrim / 100));
        root.style.setProperty('--custom-bg-fit', bgPrefs.fit);
        root.dataset.customBgFit = bgPrefs.fit;
      }
      if (bgBlurRange) bgBlurRange.value = String(bgPrefs.blur);
      if (bgBlurVal) bgBlurVal.textContent = `${bgPrefs.blur} px`;
      if (bgBlurResetBtn) bgBlurResetBtn.hidden = bgPrefs.blur === DEFAULT_BG_BLUR;
      if (bgScrimRange) bgScrimRange.value = String(bgPrefs.scrim);
      if (bgScrimVal) bgScrimVal.textContent = `${bgPrefs.scrim}%`;
      if (bgScrimResetBtn) bgScrimResetBtn.hidden = bgPrefs.scrim === DEFAULT_BG_SCRIM;
      if (bgParamsResetBtn) {
        bgParamsResetBtn.disabled = bgPrefs.blur === DEFAULT_BG_BLUR && bgPrefs.scrim === DEFAULT_BG_SCRIM;
      }
      if (bgFitTabs) {
        bgFitTabs.querySelectorAll('[data-bg-fit]').forEach((btn) => {
          const on = btn.getAttribute('data-bg-fit') === bgPrefs.fit;
          btn.classList.toggle('is-active', on);
          btn.setAttribute('aria-pressed', String(on));
        });
      }
    }

    function applyCustomBgUrl(sourceOrUrl, labelText, fallbackDataUrl) {
      let renderUrl = '';
      let fallbackUrl = typeof fallbackDataUrl === 'string' ? fallbackDataUrl : '';
      if (sourceOrUrl) {
        if (typeof Blob !== 'undefined' && sourceOrUrl instanceof Blob) {
          if (!isMcpEmbeddedEnv() && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            try { renderUrl = URL.createObjectURL(sourceOrUrl); } catch (_) { renderUrl = ''; }
          }
          if (!renderUrl && fallbackUrl) renderUrl = fallbackUrl;
        } else if (typeof sourceOrUrl === 'string') {
          fallbackUrl = fallbackUrl || sourceOrUrl;
          if (!isMcpEmbeddedEnv() && sourceOrUrl.indexOf('data:image/') === 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const convertedBlob = dataUrlToBlobSafe(sourceOrUrl);
            if (convertedBlob) {
              try { renderUrl = URL.createObjectURL(convertedBlob); } catch (_) { renderUrl = ''; }
            }
          }
          if (!renderUrl) renderUrl = sourceOrUrl;
        }
      }
      if (currentObjectUrl && currentObjectUrl !== renderUrl && currentObjectUrl.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(currentObjectUrl); } catch (_) {}
      }
      currentObjectUrl = renderUrl || null;
      hasCustomBg = Boolean(renderUrl);
      const bgImg = ensureBgLayerImg();
      if (hasCustomBg) {
        if (bgImg) {
          bgImg.onerror = () => {
            if (fallbackUrl && bgImg.src !== fallbackUrl) {
              bgImg.onerror = null;
              bgImg.src = fallbackUrl;
              if (bgPreviewImg) bgPreviewImg.src = fallbackUrl;
            }
          };
          bgImg.src = renderUrl;
        }
        if (root) root.dataset.hasCustomBg = '1';
        if (bgPreviewImg) bgPreviewImg.src = renderUrl;
        if (bgPreviewWrap) bgPreviewWrap.hidden = false;
        if (bgEmptyWrap) bgEmptyWrap.hidden = true;
        if (bgMetaTag) bgMetaTag.textContent = labelText || bgPrefs.fileName || '已启用';
        if (bgResetBtn) bgResetBtn.disabled = false;
      } else {
        if (bgImg) {
          bgImg.onerror = null;
          bgImg.removeAttribute('src');
        }
        if (root) delete root.dataset.hasCustomBg;
        if (bgPreviewImg) bgPreviewImg.removeAttribute('src');
        if (bgPreviewWrap) bgPreviewWrap.hidden = true;
        if (bgEmptyWrap) bgEmptyWrap.hidden = false;
        if (bgResetBtn) bgResetBtn.disabled = true;
      }
    }

    function openBgDb() {
      return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
        try {
          const req = indexedDB.open(BG_DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(BG_STORE_NAME)) db.createObjectStore(BG_STORE_NAME);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('idb-open-error'));
        } catch (err) {
          reject(err);
        }
      });
    }

    function readLocalFallbackBg() {
      try { return localStorage.getItem(BG_FALLBACK_KEY) || null; } catch (_) { return null; }
    }

    function persistBgData(blobOrDataUrl, fallbackDataUrl) {
      const fallbackStr = typeof blobOrDataUrl === 'string'
        ? blobOrDataUrl
        : (typeof fallbackDataUrl === 'string' ? fallbackDataUrl : '');
      return openBgDb().then((db) => new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(BG_STORE_NAME, 'readwrite');
          tx.objectStore(BG_STORE_NAME).put(blobOrDataUrl, BG_RECORD_KEY);
          tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(true); };
          tx.onerror = () => { try { db.close(); } catch (_) {} reject(tx.error || new Error('idb-put-error')); };
          tx.onabort = () => { try { db.close(); } catch (_) {} reject(tx.error || new Error('idb-put-abort')); };
        } catch (txErr) {
          try { db.close(); } catch (_) {}
          reject(txErr);
        }
      })).catch(() => {
        if (fallbackStr && fallbackStr.length < SAFE_LOCALSTORAGE_BG_MAX_CHARS) {
          try { localStorage.setItem(BG_FALLBACK_KEY, fallbackStr); } catch (_) {}
        }
      });
    }

    function clearPersistedBgData() {
      try { localStorage.removeItem(BG_FALLBACK_KEY); } catch (_) {}
      return openBgDb().then((db) => new Promise((resolve) => {
        try {
          const tx = db.transaction(BG_STORE_NAME, 'readwrite');
          tx.objectStore(BG_STORE_NAME).delete(BG_RECORD_KEY);
          tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(); };
          tx.onerror = () => { try { db.close(); } catch (_) {} resolve(); };
          tx.onabort = () => { try { db.close(); } catch (_) {} resolve(); };
        } catch (_) {
          try { db.close(); } catch (__) {}
          resolve();
        }
      })).catch(() => {});
    }

    function loadPersistedBgData() {
      return openBgDb().then((db) => new Promise((resolve) => {
        try {
          const tx = db.transaction(BG_STORE_NAME, 'readonly');
          const req = tx.objectStore(BG_STORE_NAME).get(BG_RECORD_KEY);
          req.onsuccess = () => { try { db.close(); } catch (_) {} resolve(req.result || readLocalFallbackBg()); };
          req.onerror = () => { try { db.close(); } catch (_) {} resolve(readLocalFallbackBg()); };
          tx.onabort = () => { try { db.close(); } catch (_) {} resolve(readLocalFallbackBg()); };
        } catch (_) {
          try { db.close(); } catch (__) {}
          resolve(readLocalFallbackBg());
        }
      })).catch(() => readLocalFallbackBg());
    }

    function normalizeImageFile(file) {
      return new Promise((resolve, reject) => {
        const mime = inferImageMimeFromFile(file);
        if (!file || ALLOWED_BG_MIMES.indexOf(mime) === -1) {
          return reject(new Error('仅支持 PNG / JPG / WebP / GIF 格式的背景图片'));
        }
        if (mime === 'image/gif' && file.size > MAX_CUSTOM_BG_BYTES) {
          return reject(new Error('GIF 动态背景图片不能超过 8MB，请压缩后再上传'));
        }
        if (file.size > 20 * 1024 * 1024) {
          return reject(new Error('图片体积超过 20MB，请压缩后再上传'));
        }
        const rawBlob = (typeof Blob !== 'undefined' && file instanceof Blob) ? file : null;
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取图片文件失败'));
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const rawBytes = estimateDataUrlBytes(dataUrl);
          if (mime === 'image/gif' || (file.size <= 1.8 * 1024 * 1024 && rawBytes <= MAX_CUSTOM_BG_BYTES)) {
            if (rawBytes > MAX_CUSTOM_BG_BYTES) return reject(new Error('背景图片不能超过 8MB，请压缩后再上传'));
            return resolve({ stored: rawBlob || dataUrl, dataUrl, source: rawBlob || dataUrl });
          }
          const img = new Image();
          img.onload = () => {
            const maxEdge = 2560;
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h || (w <= maxEdge && h <= maxEdge && rawBytes <= MAX_CUSTOM_BG_BYTES)) {
              return resolve({ stored: rawBlob || dataUrl, dataUrl, source: rawBlob || dataUrl });
            }
            const scale = Math.min(1, maxEdge / Math.max(w, h));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            let compressed = canvas.toDataURL('image/webp', 0.9);
            if (!compressed || compressed.indexOf('data:image/') !== 0) compressed = canvas.toDataURL('image/jpeg', 0.9);
            if (estimateDataUrlBytes(compressed) > MAX_CUSTOM_BG_BYTES) compressed = canvas.toDataURL('image/jpeg', 0.78);
            if (estimateDataUrlBytes(compressed) > MAX_CUSTOM_BG_BYTES) {
              return reject(new Error('背景图片压缩后仍超过 8MB，请裁剪后再上传'));
            }
            const outBlob = dataUrlToBlobSafe(compressed);
            resolve({ stored: outBlob || compressed, dataUrl: compressed, source: outBlob || compressed });
          };
          img.onerror = () => {
            if (rawBytes > MAX_CUSTOM_BG_BYTES) return reject(new Error('背景图片不能超过 8MB'));
            resolve({ stored: rawBlob || dataUrl, dataUrl, source: rawBlob || dataUrl });
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      });
    }

    function handleBgFile(file) {
      normalizeImageFile(file).then((res) => {
        const myBgGen = ++uiBgEditGen;
        uiPrefsEditGen += 1;
        const nextName = String(file.name || '自定义背景').slice(0, 120);
        bgPrefs.fileName = nextName;
        saveBgPrefs();
        applyCustomBgUrl(res.source, bgPrefs.fileName, res.dataUrl);
        const localSave = persistBgData(res.stored, res.dataUrl);
        const remoteSave = callApi('/api/ui-prefs/bg', 'POST', {
          dataUrl: res.dataUrl,
          fileName: nextName,
          prefs: collectUiPrefsPayload(),
        }).catch((err) => ({ ok: false, error: (err && err.message) || '背景同步失败' }));
        return Promise.all([localSave, remoteSave]).then((results) => {
          if (myBgGen !== uiBgEditGen) return;
          const remoteRes = results[1];
          if (remoteRes && remoteRes.ok === false) {
            bgPrefs.fileName = '';
            saveBgPrefs();
            applyCustomBgUrl(null, '');
            void clearPersistedBgData();
            notify(remoteRes.error || '背景图片校验未通过');
            return;
          }
          if (globalScope.__catWallpaperStage && typeof globalScope.__catWallpaperStage.onStaticUploadApplied === 'function') {
            globalScope.__catWallpaperStage.onStaticUploadApplied();
          }
          notify('背景图片已应用');
        });
      }).catch((err) => {
        notify((err && err.message) || '背景图片上传失败');
      });
    }

    function syncHubBtn() {
      if (!themeHubBtn) return;
      const open = isPopoverOpen(bgPopover);
      themeHubBtn.classList.toggle('is-active', open);
      themeHubBtn.setAttribute('aria-expanded', String(open));
    }

    function setBgPopoverOpen(open) {
      if (!bgPopover || !themeHubBtn) return;
      if (open) {
        openPopover(bgPopover, themeHubBtn, { exclusiveGroup: 'topbar-pop', onClosed: syncHubBtn });
      } else {
        closePopover(bgPopover, themeHubBtn, { onClosed: syncHubBtn });
      }
      syncHubBtn();
    }

    if (themeHubBtn && bgPopover) {
      themeHubBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setBgPopoverOpen(!isPopoverOpen(bgPopover));
      });
      if (bgCloseBtn) {
        bgCloseBtn.addEventListener('click', () => setBgPopoverOpen(false));
      }
      const dismissOutside = (ev) => {
        if (!isPopoverOpen(bgPopover)) return;
        const t = ev && ev.target;
        if (containsNode(bgPopover, t) || containsNode(themeHubBtn, t)) return;
        setBgPopoverOpen(false);
      };
      document.addEventListener('pointerdown', dismissOutside, true);
      document.addEventListener('keydown', (ev) => {
        if (ev && ev.key === 'Escape' && isPopoverOpen(bgPopover)) setBgPopoverOpen(false);
      }, true);
    }

    function openBgFilePicker() {
      if (!bgFileInput) return;
      bgFileInput.value = '';
      bgFileInput.click();
    }
    if (bgUploadBtn) bgUploadBtn.addEventListener('click', openBgFilePicker);
    if (bgDropzone) {
      bgDropzone.addEventListener('click', openBgFilePicker);
      bgDropzone.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openBgFilePicker(); }
      });
      ['dragenter', 'dragover'].forEach((evt) => {
        bgDropzone.addEventListener(evt, (ev) => { ev.preventDefault(); ev.stopPropagation(); bgDropzone.classList.add('is-dragover'); });
      });
      ['dragleave', 'drop'].forEach((evt) => {
        bgDropzone.addEventListener(evt, (ev) => { ev.preventDefault(); ev.stopPropagation(); bgDropzone.classList.remove('is-dragover'); });
      });
      bgDropzone.addEventListener('drop', (ev) => {
        const files = ev.dataTransfer && ev.dataTransfer.files;
        if (files && files[0]) handleBgFile(files[0]);
      });
    }
    if (bgFileInput) {
      bgFileInput.addEventListener('change', () => {
        if (bgFileInput.files && bgFileInput.files[0]) handleBgFile(bgFileInput.files[0]);
      });
    }
    if (bgResetBtn) {
      bgResetBtn.addEventListener('click', () => {
        uiBgEditGen += 1;
        uiPrefsEditGen += 1;
        bgPrefs.fileName = '';
        saveBgPrefs();
        applyCustomBgUrl(null, '');
        void clearPersistedBgData();
        if (globalScope.__catWallpaperStage && typeof globalScope.__catWallpaperStage.onResetToDefault === 'function') {
          globalScope.__catWallpaperStage.onResetToDefault();
        }
        void callApi('/api/ui-prefs/bg/clear', 'POST', {}).catch(() => {});
        scheduleSyncUiPrefsToBackend(0);
        notify('已恢复默认纯色画布');
      });
    }
    if (bgBlurRange) {
      bgBlurRange.addEventListener('input', () => {
        uiPrefsEditGen += 1;
        bgPrefs.blur = Math.max(0, Math.min(24, Math.round(Number(bgBlurRange.value) || 0)));
        applyBgPrefsToDom();
        saveBgPrefs();
        scheduleSyncUiPrefsToBackend(250);
      });
    }
    if (bgScrimRange) {
      bgScrimRange.addEventListener('input', () => {
        uiPrefsEditGen += 1;
        bgPrefs.scrim = Math.max(0, Math.min(85, Math.round(Number(bgScrimRange.value) || 0)));
        applyBgPrefsToDom();
        saveBgPrefs();
        scheduleSyncUiPrefsToBackend(250);
      });
    }
    if (bgBlurResetBtn) {
      bgBlurResetBtn.addEventListener('click', (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        bgPrefs.blur = DEFAULT_BG_BLUR;
        uiPrefsEditGen += 1;
        applyBgPrefsToDom(); saveBgPrefs(); scheduleSyncUiPrefsToBackend(0);
      });
    }
    if (bgScrimResetBtn) {
      bgScrimResetBtn.addEventListener('click', (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        bgPrefs.scrim = DEFAULT_BG_SCRIM;
        uiPrefsEditGen += 1;
        applyBgPrefsToDom(); saveBgPrefs(); scheduleSyncUiPrefsToBackend(0);
      });
    }
    if (bgParamsResetBtn) {
      bgParamsResetBtn.addEventListener('click', () => {
        bgPrefs.blur = DEFAULT_BG_BLUR;
        bgPrefs.scrim = DEFAULT_BG_SCRIM;
        uiPrefsEditGen += 1;
        applyBgPrefsToDom(); saveBgPrefs(); scheduleSyncUiPrefsToBackend(0);
        notify('已恢复默认背景参数');
      });
    }
    if (bgFitTabs) {
      bgFitTabs.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-bg-fit]') : null;
        if (!btn) return;
        const fit = btn.getAttribute('data-bg-fit');
        if (fit === 'cover' || fit === 'contain') {
          uiPrefsEditGen += 1;
          bgPrefs.fit = fit;
          applyBgPrefsToDom(); saveBgPrefs(); scheduleSyncUiPrefsToBackend(250);
        }
      });
    }

    function applyHydratedSidebarFromBackend(remoteSidebar) {
      if (!remoteSidebar || typeof remoteSidebar !== 'object' || Array.isArray(remoteSidebar)) return;
      globalScope.__hydratedUiSidebar = remoteSidebar;
      if (globalScope.__catSidebarPrefs && typeof globalScope.__catSidebarPrefs.applyFromRemote === 'function') {
        globalScope.__catSidebarPrefs.applyFromRemote(remoteSidebar);
      }
    }

    function applyHydratedPrefsFromBackend(remotePrefs) {
      if (!remotePrefs || typeof remotePrefs !== 'object') return;
      if (Number.isFinite(Number(remotePrefs.blur))) bgPrefs.blur = Math.max(0, Math.min(24, Math.round(Number(remotePrefs.blur))));
      if (Number.isFinite(Number(remotePrefs.scrim))) bgPrefs.scrim = Math.max(0, Math.min(85, Math.round(Number(remotePrefs.scrim))));
      if (remotePrefs.fit === 'contain' || remotePrefs.fit === 'cover') bgPrefs.fit = remotePrefs.fit;
      if (typeof remotePrefs.fileName === 'string') bgPrefs.fileName = remotePrefs.fileName.slice(0, 120);
      saveBgPrefs();
      applyBgPrefsToDom();
    }

    applyBgPrefsToDom();

    const initialBgGen = uiBgEditGen;
    void loadPersistedBgData().then((stored) => {
      let wpCachedActive = false;
      try { wpCachedActive = localStorage.getItem('agy-hakimipara-wp-active') === '1'; } catch (_) {}
      if (wpCachedActive || !stored || uiBgEditGen !== initialBgGen || hasCustomBg) return;
      if (typeof stored === 'string' || (typeof Blob !== 'undefined' && stored instanceof Blob)) {
        applyCustomBgUrl(stored, bgPrefs.fileName);
      }
    });

    // 从后端 /api/ui-prefs 回水同步壁纸与侧栏偏好（保持 Tessera Daylight 浅色默认）
    const bootPrefsGen = uiPrefsEditGen;
    const bootBgGen = uiBgEditGen;
    const bootSidebarGen = (globalScope.__catSidebarPrefs && typeof globalScope.__catSidebarPrefs.getEditGen === 'function')
      ? globalScope.__catSidebarPrefs.getEditGen()
      : 0;

    callApi('/api/ui-prefs', 'GET').then((r) => {
      if (!r || !r.ok) return;
      const dynamicWpActive = Boolean(r.wallpaper && (r.wallpaper.mode === 'item' || r.wallpaper.mode === 'prism_sync'));
      if (uiPrefsEditGen === bootPrefsGen && r.prefs) {
        applyHydratedPrefsFromBackend(r.prefs);
      }
      const curSidebarGen = (globalScope.__catSidebarPrefs && typeof globalScope.__catSidebarPrefs.getEditGen === 'function')
        ? globalScope.__catSidebarPrefs.getEditGen()
        : 0;
      if (curSidebarGen === bootSidebarGen && r.sidebar) {
        applyHydratedSidebarFromBackend(r.sidebar);
      }
      if (dynamicWpActive) {
        if (globalScope.__catWallpaperStage && typeof globalScope.__catWallpaperStage.hydrateFromBoot === 'function') {
          globalScope.__catWallpaperStage.hydrateFromBoot(r.wallpaper);
        }
        return;
      }
      if (r.hasCustomBg) {
        const fetchBgFn = typeof globalScope.__catFetchChunkedImageDataUrl === 'function'
          ? () => globalScope.__catFetchChunkedImageDataUrl('/api/ui-prefs/bg?chunked=1')
          : () => callApi('/api/ui-prefs/bg', 'GET');
        return fetchBgFn().then((bgRes) => {
          if (uiBgEditGen !== bootBgGen) return;
          if (bgRes && bgRes.ok && bgRes.hasBg && bgRes.dataUrl) {
            uiBgEditGen += 1;
            if (bgRes.fileName && !bgPrefs.fileName) {
              bgPrefs.fileName = String(bgRes.fileName).slice(0, 120);
              saveBgPrefs();
            }
            applyCustomBgUrl(bgRes.dataUrl, bgRes.fileName || bgPrefs.fileName);
            void persistBgData(bgRes.dataUrl);
          }
        });
      }
    }).catch(() => {});

    const __pub = {
      __tsPopover: tsPopover,
      __lgPopover: tsPopover,
      __lgHorizontalScrollMask: tsScrollMaskStub,
      __ayApplyInstantColorTheme: applyInstantColorThemeStub,
      setBgPopoverOpen,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'appearance-prefs');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('appearance-prefs', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
