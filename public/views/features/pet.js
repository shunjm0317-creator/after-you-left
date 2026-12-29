// ── Live2D 桌宠控制台视图 (public/views/pet.js) ───────────────────────────────
// 兼容独立浏览器（localStorage consoleToken + SSE）与 Antigravity MCP App / Sidecar 内嵌面板（api() JSON-RPC + 轻量轮询 + dataUri 预览图）。
(function initPetConsoleView() {
  'use strict';

  let petState = null;
  let petSse = null;
  let petPollTimer = null;
  let petSaveTimer = null;
  let lastGridSignature = '';
  let lastExpSignature = '';
  let lastVtsActSignature = '';
  let lastCalibListSignature = '';
  let selectedCalibPartId = '';
  let lastAutoLoadedHitKey = '';
  const previewDataUriCache = new Map();
  const previewLoadingSet = new Set();

  const $ = (id) => document.getElementById(id);

  function isEmbeddedPetUi() {
    return Boolean(window.__CAT_MCP_APP__ || (window.__CAT_SIDECAR__ && window.__CAT_SIDECAR__.embedded));
  }

  function isMcpPetUi() {
    return Boolean(window.__CAT_MCP_APP__ || (window.__CAT_SIDECAR__ && window.__CAT_SIDECAR__.mcpApp));
  }

  function getLivePetToken() {
    const sidecarBoot = window.__CAT_SIDECAR__ || null;
    if (sidecarBoot && sidecarBoot.consoleToken) return String(sidecarBoot.consoleToken);
    try {
      if (typeof safeStorageGet === 'function') {
        const stored = safeStorageGet('consoleToken') || safeStorageGet('qq_bridge_console_token');
        if (stored) return String(stored);
      }
    } catch {}
    if (!isEmbeddedPetUi()) {
      try {
        const qsTok = new URLSearchParams(window.location.search).get('token');
        if (qsTok) return String(qsTok);
      } catch {}
    }
    return '';
  }

  function petAuthUrl(path) {
    const tok = getLivePetToken();
    if (!tok) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}token=${encodeURIComponent(tok)}`;
  }

  async function petApi(urlPath, method = 'GET', body = null) {
    try {
      if (typeof window.api === 'function') {
        const data = await window.api(urlPath, method, body ?? undefined);
        const ok = Boolean(data && data.ok !== false && !data.error);
        return { ok, data: data || {} };
      }
      const tok = getLivePetToken();
      const headers = {};
      if (tok) headers['x-console-token'] = tok;
      if (body !== null) headers['content-type'] = 'application/json';
      const res = await fetch(urlPath, {
        method,
        headers,
        credentials: 'same-origin',
        body: body !== null ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      return { ok: res.ok && data.ok !== false, data };
    } catch (err) {
      return { ok: false, data: { ok: false, error: err?.message || String(err) } };
    }
  }

  function showPetMsg(msg, isError = false) {
    const el = $('petStatusMsg');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = String(msg);
    el.style.color = isError ? 'var(--err, #B91C1C)' : '';
  }

  function setPill(el, text, cls = '') {
    if (!el) return;
    el.textContent = text;
    el.className = cls ? `pill ${cls}` : 'pill';
  }

  function renderNavBadge(st) {
    const badge = $('navPetBadge');
    if (!badge) return;
    if (st?.online) badge.textContent = '在线';
    else if (st?.running) badge.textContent = '启动中';
    else badge.textContent = '未启动';
  }

  function hydratePreviewImage(imgEl, model) {
    if (!imgEl || !model?.hasPreview || !model?.previewUrl) return;
    if (!isMcpPetUi()) {
      imgEl.src = petAuthUrl(model.previewUrl);
      return;
    }
    const cached = previewDataUriCache.get(model.id);
    if (cached) {
      imgEl.src = cached;
      return;
    }
    if (previewLoadingSet.has(model.id)) return;
    previewLoadingSet.add(model.id);
    const sep = model.previewUrl.includes('?') ? '&' : '?';
    void petApi(`${model.previewUrl}${sep}format=json`, 'GET').then(({ ok, data }) => {
      previewLoadingSet.delete(model.id);
      if (ok && data?.dataUri) {
        previewDataUriCache.set(model.id, data.dataUri);
        const escId = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(model.id) : model.id;
        document.querySelectorAll(`img[data-pet-preview-id="${escId}"]`).forEach((node) => {
          node.src = data.dataUri;
        });
      }
    });
  }

  function renderExpressionPanels(activeModel, stickyList = []) {
    const exps = Array.isArray(activeModel?.expressions) ? activeModel.expressions : [];
    const appearances = exps.filter((e) => e.category === 'appearance');
    const emotions = exps.filter((e) => e.category === 'emotion');
    const activeSet = new Set(Array.isArray(stickyList) ? stickyList : []);

    const appWrap = $('petAppearanceWrap');
    const appBar = $('petAppearanceBar');
    const emoWrap = $('petEmotionWrap');
    const emoBar = $('petEmotionBar');

    if (appWrap) appWrap.hidden = appearances.length === 0;
    if (emoWrap) emoWrap.hidden = emotions.length === 0;

    const sig = `${activeModel?.id || ''}::${exps.map((e) => e.name).join(',')}::${[...activeSet].sort().join(',')}`;
    if (sig === lastExpSignature) return;
    lastExpSignature = sig;

    if (appBar) {
      appBar.replaceChildren();
      for (const item of appearances) {
        const isOn = activeSet.has(item.name);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isOn ? 'small primary' : 'small';
        btn.textContent = isOn ? `✓ ${item.label}` : item.label;
        btn.addEventListener('click', async () => {
          const next = new Set(petState?.config?.stickyExpressions || []);
          if (next.has(item.name)) next.delete(item.name);
          else next.add(item.name);
          const names = [...next];
          const { ok, data } = await petApi('/api/pet/config', 'POST', { stickyExpressions: names });
          if (!ok) {
            showPetMsg(`切换外观失败：${data?.error || '未知错误'}`, true);
            return;
          }
          await petApi('/api/pet/command', 'POST', { action: 'set_stickies', names });
          if (data?.status) renderPetStatus(data.status);
        });
        appBar.appendChild(btn);
      }
    }

    if (emoBar) {
      emoBar.replaceChildren();
      for (const item of emotions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'small';
        btn.textContent = item.label;
        btn.addEventListener('click', async () => {
          const { ok, data } = await petApi('/api/pet/command', 'POST', {
            action: 'trigger_emotion',
            name: item.name,
            durationMs: 4500,
          });
          if (!ok || !data?.deliveredClients) showPetMsg('桌宠舞台当前离线，请先开启总开关', true);
          else showPetMsg(`已触发表情：${item.label}`);
        });
        emoBar.appendChild(btn);
      }
    }

    // 专属 VTS 子目录动画按钮（如 杜鹃 的 喂奶.motion3.json）
    const actWrap = $('petVtsActionsWrap');
    const actBar = $('petVtsActionsBar');
    const vtsActions = Array.isArray(activeModel?.vtsActions) ? activeModel.vtsActions : [];
    if (actWrap) actWrap.hidden = vtsActions.length === 0;
    const actSig = `${activeModel?.id || ''}::${vtsActions.map((a) => `${a.name}:${a.index}`).join(',')}`;
    if (actBar && actSig !== lastVtsActSignature) {
      lastVtsActSignature = actSig;
      actBar.replaceChildren();
      for (const act of vtsActions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'small';
        btn.textContent = `▶ ${act.label || act.name}`;
        btn.addEventListener('click', async () => {
          const { ok, data } = await petApi('/api/pet/command', 'POST', {
            action: 'play_motion',
            group: act.group || 'VtsActions',
            index: act.index || 0,
            durationMs: act.durationMs || 3000,
          });
          if (!ok || !data?.deliveredClients) showPetMsg('桌宠舞台当前离线，请先开启总开关', true);
          else showPetMsg(`已触发动作：${act.label || act.name}`);
        });
        actBar.appendChild(btn);
      }
    }
  }

  function renderModelsGrid(models = [], activeId = '') {
    const grid = $('petModelGrid');
    const countEl = $('petModelCount');
    if (countEl) countEl.textContent = `${models.length} 款模型`;
    if (!grid) return;

    const sig = `${activeId}::${models.map((m) => `${m.id}:${m.expressionCount}:${m.namedPartCount}:${m.hasPreview ? 1 : 0}`).join('|')}`;
    if (sig === lastGridSignature && grid.childElementCount > 0) return;
    lastGridSignature = sig;

    grid.replaceChildren();
    if (!models.length) {
      const empty = document.createElement('div');
      empty.className = 'meta';
      empty.textContent = '暂未扫描到可用模型，请将含 .model3.json 与 .moc3 的文件夹放入 pet-models 目录后点击「重扫模型」。';
      grid.appendChild(empty);
      return;
    }
    for (const m of models) {
      const isActive = m.id === activeId;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = isActive ? 'ac-mini-card is-active' : 'ac-mini-card';
      card.style.cssText = `text-align:left;cursor:pointer;padding:12px;border-radius:var(--radius-md, 12px);border:1px solid ${isActive ? 'var(--ln-border-selected, #5E6AD2)' : 'var(--border-hairline, #EAECF0)'};background:${isActive ? 'var(--bg-subtle, #F8F9FB)' : 'var(--bg-canvas, #FFFFFF)'};box-shadow:${isActive ? '0 0 0 1px var(--ln-border-selected, #5E6AD2)' : 'var(--shadow-xs, 0 1px 2px rgba(16, 24, 40, 0.04))'};color:var(--text-primary, #111827);transition:border-color .14s ease,background-color .14s ease`;

      if (m.hasPreview && m.previewUrl) {
        const img = document.createElement('img');
        img.dataset.petPreviewId = m.id;
        img.alt = m.name || m.id;
        img.loading = 'lazy';
        img.style.cssText = 'width:100%;height:170px;object-fit:contain;border-radius:var(--radius-sm, 8px);margin-bottom:8px;display:block;background:var(--bg-subtle, #F8F9FB);border:1px solid var(--border-hairline, #EAECF0)';
        card.appendChild(img);
        hydratePreviewImage(img, m);
      }

      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:13.5px;display:flex;justify-content:space-between;align-items:center;gap:6px';
      const titleText = document.createElement('span');
      titleText.textContent = m.name || m.id;
      title.appendChild(titleText);
      if (isActive) {
        const tag = document.createElement('span');
        tag.className = 'pill g';
        tag.textContent = '使用中';
        title.appendChild(tag);
      }
      card.appendChild(title);

      const meta = document.createElement('div');
      meta.className = 'meta u-mt-4';
      meta.textContent = m.isVtuber
        ? `VTS 皮套 · 具名部件 ${m.namedPartCount || 0} · 表情/外观 ${m.expressionCount || 0}`
        : `HitArea ${m.hitAreaCount || 0} · 动作组 ${m.motionGroupCount || 0} · 表情 ${m.expressionCount || 0}`;
      card.appendChild(meta);

      card.addEventListener('click', async () => {
        const { ok, data } = await petApi('/api/pet/config', 'POST', { activeModelId: m.id });
        if (!ok) {
          showPetMsg(`切换模型失败：${data?.error || '未知错误'}`, true);
          return;
        }
        showPetMsg(`已切换皮套：${m.name || m.id}`);
        if (data.status) renderPetStatus(data.status);
      });
      grid.appendChild(card);
    }
  }

  function renderLegacyMotions(activeModel, currentIdx) {
    const row = $('petLegacyMotionRow');
    const sel = $('petIdleIndex');
    if (!row || !sel) return;
    const hasMotions = Number(activeModel?.motionGroupCount) > 0;
    row.style.display = hasMotions ? 'inline-flex' : 'none';
    if (!hasMotions) return;
    const count = Math.max(1, Number(activeModel?.idleCount) || 1);
    const wanted = Math.max(0, Math.min(count - 1, Number(currentIdx) || 0));
    if (sel.options.length !== count) {
      sel.replaceChildren();
      for (let i = 0; i < count; i += 1) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = `Idle #${i}`;
        sel.appendChild(opt);
      }
    }
    sel.value = String(wanted);
  }

  function renderTelemetry(st) {
    const tel = st?.telemetry || {};
    const activeModel = (st?.models || []).find((m) => m.id === (tel.loadedModelId || st?.config?.activeModelId));
    if ($('petTelModel')) $('petTelModel').textContent = activeModel?.name || tel.loadedModelId || '—';
    if ($('petTelModelSub')) $('petTelModelSub').textContent = tel.ready ? '已就绪 · 无背景透明穿透' : (st?.running ? '正在加载皮套…' : '桌宠未启动');
    if ($('petTelFps')) $('petTelFps').textContent = `${tel.fps || 0} FPS`;
    if ($('petTelFpsCap')) $('petTelFpsCap').textContent = `当前限帧 ${tel.effectiveFpsCap || '—'} FPS`;
    if ($('petTelMouth')) $('petTelMouth').textContent = tel.mouthParam || '待探测';
    if ($('petTelBreath')) $('petTelBreath').textContent = `ParamBreath：${tel.ready ? (tel.hasBreath ? '原生支持' : '无（已兼容）') : '—'}`;

    const hitMain = tel.lastHitPartName
      ? `${tel.lastHitPartName}${tel.lastHitZone ? ` · ${tel.lastHitZone}` : ''}`
      : (tel.lastHitArea || '—');
    if ($('petTelHit')) $('petTelHit').textContent = hitMain;
    if ($('petTelHitMotion')) {
      $('petTelHitMotion').textContent = tel.lastHitDrawable
        ? `网格：${tel.lastHitDrawable}${tel.lastHitPartId ? ` (${tel.lastHitPartId})` : ''}`
        : (tel.lastHitArea ? `绑定动作：${tel.lastHitMotion || '微反应'}` : '左键点击桌宠任意部位测试');
    }
    if (tel.lastHitPartId && tel.lastHitAt) {
      const hitKey = `${tel.lastHitPartId}::${tel.lastHitAt}`;
      if (hitKey !== lastAutoLoadedHitKey && !isFocusInCalibrator()) {
        lastAutoLoadedHitKey = hitKey;
        loadPartIntoCalibrator(tel.lastHitPartId, {
          label: tel.lastHitPartName || tel.lastHitPartId,
          zone: tel.lastHitZone || 'waist_skirt',
        }, true);
      }
    }
  }

  function isFocusInCalibrator() {
    const wrap = $('petCalibWrap');
    return Boolean(wrap && document.activeElement && wrap.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName));
  }

  function isFocusInTactileSettings() {
    const active = document.activeElement;
    return active === $('petTactileDebounce') || active === $('petTactileCooldown');
  }

  function isFocusInScreenSettings() {
    const active = document.activeElement;
    return active === $('petScreenCooldownSec');
  }

  function renderScreenAndEco(st) {
    const sw = st?.screen || null;
    const eco = st?.eco || sw?.eco || null;
    const ecoBadge = $('petEcoModeBadge');
    if (ecoBadge && eco) {
      const modeMap = {
        sleeping: '😴 睡眠同步',
        drowsy: '😪 犯困同步',
        listening_music: `🎵 一起听${eco.ncm?.name ? `·${eco.ncm.name}` : ''}`,
        watching_screen: '👀 陪看屏幕',
        normal: '😌 常态待机',
      };
      ecoBadge.textContent = modeMap[eco.ecoMode] || '😌 常态待机';
      ecoBadge.className = eco.ecoMode === 'listening_music' || eco.ecoMode === 'watching_screen' ? 'pill g' : 'pill';
    }
    if (!sw) return;
    const fg = sw.foreground || {};
    const fgBadge = $('petScreenFgBadge');
    if (fgBadge) {
      if (fg.blocked) {
        fgBadge.textContent = `隐私保护已闭眼 (${fg.matchedRule || '黑名单'})`;
        fgBadge.className = 'pill r';
      } else if (fg.appLabel) {
        fgBadge.textContent = `${fg.appLabel}${fg.fullscreen ? ' · 全屏' : ''}${fg.elapsedMin > 0 ? ` (${fg.elapsedMin}m)` : ''}`;
        fgBadge.className = 'pill b';
      } else {
        fgBadge.textContent = '窗口未感知';
        fgBadge.className = 'pill';
      }
    }
    const auxBadge = $('petScreenAuxBadge');
    if (auxBadge) {
      if (sw.playModeActive) {
        auxBadge.textContent = sw.playModeReason === 'game_process' ? '🎮 游戏陪玩模式(自动)' : '🖥 全屏陪玩模式(自动)';
        auxBadge.className = 'pill g';
      } else if (sw.config?.enabled) {
        auxBadge.textContent = '☕ 日常轻看屏 (~7分钟·可选)';
        auxBadge.className = 'pill b';
      } else {
        auxBadge.textContent = '⏸ 日常静默（游戏/全屏自动陪玩待命）';
        auxBadge.className = 'pill';
      }
    }
    const cfg = sw.config || {};
    if ($('petScreenEnabled')) $('petScreenEnabled').checked = Boolean(cfg.enabled);
    if ($('petScreenAutoPlay')) $('petScreenAutoPlay').checked = cfg.autoPlayOnGameOrFullscreen !== false;
    if ($('petScreenL0Inject')) $('petScreenL0Inject').checked = cfg.l0ActivityInject !== false;
    if ($('petScreenFsLowFps')) $('petScreenFsLowFps').checked = cfg.fullscreenLowFps !== false;
    if ($('petScreenFsEdgeDock')) $('petScreenFsEdgeDock').checked = cfg.fullscreenEdgeDock !== false;
    if (!isFocusInScreenSettings()) {
      if ($('petScreenCooldownSec')) $('petScreenCooldownSec').value = String(Math.round((Number(cfg.commentCooldownMs) || 60000) / 1000));
    }
    const logEl = $('petScreenSightingLog');
    if (logEl) {
      const list = Array.isArray(sw.sightingLog) ? sw.sightingLog : [];
      if (list.length > 0) {
        logEl.textContent = `最近旁路目击：${list.slice(-3).map((x) => x.caption).join(' ｜ ')}`;
      } else {
        logEl.textContent = '切窗需稳定停留 10 秒才触发防串台；非全屏约 7 分钟一次可选轻瞥，检测到游戏进程或全屏/无边框全屏自动开启陪玩模式（QQ 静默）。';
      }
    }
  }

  function loadPartIntoCalibrator(partId, fallback = null, fromLiveHit = false) {
    if (!partId) return;
    selectedCalibPartId = partId;
    const known = (petState?.tactile?.profile?.knownParts || []).find((p) => p.partId === partId);
    const ov = petState?.tactile?.profile?.parts?.[partId] || null;
    if ($('petCalibPartId')) {
      $('petCalibPartId').textContent = partId;
      $('petCalibPartId').className = ov ? 'pill g' : 'pill b';
    }
    if ($('petCalibActiveInfo')) {
      $('petCalibActiveInfo').textContent = fromLiveHit
        ? `已实时捕获命中部件「${ov?.label || known?.label || fallback?.label || partId}」，可直接在下方调整语义区、敏感度与备注。`
        : `正在编辑部件「${ov?.label || known?.label || fallback?.label || partId}」${ov ? '（已自定义标定）' : '（自动识别默认值）'}。`;
    }
    if ($('petCalibLabel')) $('petCalibLabel').value = ov?.label || known?.label || fallback?.label || partId;
    if ($('petCalibZone')) $('petCalibZone').value = ov?.zone || known?.zone || fallback?.zone || 'waist_skirt';
    const w = ov?.sensitivityWeight ?? known?.sensitivityWeight ?? 1;
    if ($('petCalibWeight')) $('petCalibWeight').value = String(w);
    if ($('petCalibWeightVal')) $('petCalibWeightVal').textContent = `${Number(w).toFixed(1)}×`;
    if ($('petCalibPrompt')) $('petCalibPrompt').value = ov?.customPrompt || known?.customPrompt || '';
    const regBox = $('petCalibRegionBox');
    const reg = (petState?.tactile?.profile?.customRegions || []).find((r) => r.id === partId) || (known?.isRegion ? known : null);
    if (regBox) {
      regBox.hidden = !reg;
      if (reg) {
        const setR = (id, valId, v, digits = 2) => {
          const n = Number(v);
          if ($(id) && Number.isFinite(n)) $(id).value = String(n);
          if ($(valId) && Number.isFinite(n)) $(valId).textContent = n.toFixed(digits);
        };
        setR('petRegCx', 'petRegCxVal', reg.cx ?? 0.5, 2);
        setR('petRegCy', 'petRegCyVal', reg.cy ?? 0.66, 2);
        setR('petRegRx', 'petRegRxVal', reg.rx ?? 0.16, 3);
        setR('petRegRy', 'petRegRyVal', reg.ry ?? 0.09, 3);
      }
    }
    lastCalibListSignature = '';
    renderPartCalibrator(petState);
  }

  function renderTactileDashboard(tactile) {
    if (!tactile) return;
    const m = tactile.metrics || {};
    const stg = tactile.stage || { level: 0, label: '常态' };
    const mood = tactile.mood || null;
    const aff = tactile.affection || null;
    const cfg = tactile.settings || {};

    if ($('petMoodBadge')) {
      const vStr = mood ? `${mood.valence >= 0 ? '+' : ''}${Math.round(mood.valence)}` : '0';
      const aStr = mood ? Math.round(mood.arousal) : '0';
      $('petMoodBadge').textContent = mood ? `${mood.icon || '😌'} ${mood.label} (V${vStr}/A${aStr})` : '😌 平静自然';
    }
    if ($('petAffectionBadge')) {
      $('petAffectionBadge').textContent = aff ? `${aff.stage?.icon || '🙂'} ${aff.stage?.label || '正常'} ${Math.round(aff.score)}` : '好感 —';
    }
    if ($('petTactileStageBadge')) {
      $('petTactileStageBadge').textContent = `Stage ${stg.level ?? 0} ${stg.label || '常态'}`;
    }
    if ($('petNightBadge')) $('petNightBadge').hidden = !tactile.isLateNight;

    const setBar = (valId, barId, val) => {
      const v = Math.max(0, Math.min(100, Number(val) || 0));
      if ($(valId)) $(valId).textContent = `${Math.round(v)}`;
      if ($(barId)) $(barId).style.width = `${v}%`;
    };
    setBar('petValSens', 'petBarSens', m.sensitivity);
    setBar('petValAro', 'petBarAro', m.arousalLocal);
    setBar('petValShy', 'petBarShy', m.shyness);
    setBar('petValMelt', 'petBarMelt', m.melting);

    if ($('petTactileEnabled')) $('petTactileEnabled').checked = cfg.enabled !== false;
    if (!isFocusInTactileSettings()) {
      if ($('petTactileDebounce')) $('petTactileDebounce').value = String(cfg.debounceMs ?? 2700);
      if ($('petTactileCooldown')) $('petTactileCooldown').value = String(cfg.cooldownMs ?? 12000);
    }
    const lt = tactile.lastTouch;
    if ($('petTactileLastHint') && lt?.at && lt?.partName) {
      const gMap = { tap: '轻戳', multi_tap: '连戳', hold: '长按贴贴', pat_rub: '抚摸揉搓', drag_pull: '拉扯回弹' };
      $('petTactileLastHint').textContent = `最近触碰：${gMap[lt.gesture] || lt.gesture || '轻触'}「${lt.partName}」(${lt.zone || '—'}) · 桌面保持纯净无 HUD。`;
    }
  }

  function renderPartCalibrator(st) {
    const listEl = $('petCalibPartsList');
    if (!listEl) return;
    const knownParts = st?.tactile?.profile?.knownParts || [];
    const activePart = selectedCalibPartId || st?.telemetry?.lastHitPartId || '';
    const sig = `${st?.config?.activeModelId || ''}::${activePart}::${knownParts.map((p) => `${p.partId}:${p.label}:${p.zone}:${p.sensitivityWeight}:${p.calibrated ? 1 : 0}`).join('|')}`;
    if (sig === lastCalibListSignature) return;
    lastCalibListSignature = sig;

    listEl.replaceChildren();
    if (!knownParts.length) {
      const empty = document.createElement('span');
      empty.className = 'meta';
      empty.textContent = '当前模型暂无具名部件（仍可在桌面上点击任意部位自动捕获标定）。';
      listEl.appendChild(empty);
      return;
    }
    for (const part of knownParts.slice(0, 120)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSel = part.partId === activePart;
      btn.className = isSel ? 'small primary' : 'small';
      btn.textContent = `${part.calibrated ? '★ ' : ''}${part.label} (${part.zone})`;
      btn.title = `${part.partId} · 敏感度 ${part.sensitivityWeight}×`;
      btn.addEventListener('click', () => {
        loadPartIntoCalibrator(part.partId, part, false);
      });
      listEl.appendChild(btn);
    }
  }

  function renderPetStatus(st) {
    if (!st) return;
    petState = st;
    renderNavBadge(st);

    const cfg = st.config || {};
    const rt = st.runtime || {};
    const ins = st.installState || {};

    setPill($('petProcPill'), st.running ? `运行中 (PID ${st.pid || '?'})` : '未启动', st.running ? 'g' : '');
    setPill($('petSsePill'), st.online ? '舞台在线' : '舞台离线', st.online ? 'g' : '');
    setPill($('petRuntimePill'), rt.installed ? `Electron ${rt.version}` : (ins.installing ? '正在安装…' : `缺少 Electron ${rt.version || ''}`), rt.installed ? 'b' : '');

    if ($('petModelsDirPath')) $('petModelsDirPath').textContent = st.modelsDir || '—';
    const master = $('petMasterEnabled');
    if (master && master.checked !== Boolean(cfg.enabled)) master.checked = Boolean(cfg.enabled);

    const installBtn = $('petInstallRuntimeBtn');
    if (installBtn) {
      installBtn.hidden = Boolean(rt.installed);
      installBtn.disabled = Boolean(ins.installing);
      installBtn.textContent = ins.installing
        ? (ins.phase === 'unpack' ? '解压中…' : `下载中 ${ins.total > 0 ? Math.round((ins.received / ins.total) * 100) : 0}%`)
        : '安装 Electron 运行时';
    }

    if (ins.error) showPetMsg(`运行时安装失败：${ins.error}`, true);
    else if (st.lastError) showPetMsg(st.lastError, true);

    if ($('petMouseFollow')) $('petMouseFollow').checked = cfg.mouseFollow !== false;
    if ($('petFollowStrength')) $('petFollowStrength').value = String(cfg.mouseFollowStrength ?? 0.7);
    if ($('petFollowStrengthVal')) $('petFollowStrengthVal').textContent = `${Math.round((cfg.mouseFollowStrength ?? 0.7) * 100)}%`;
    if ($('petScaleRange')) $('petScaleRange').value = String(cfg.scale ?? 1);
    if ($('petScaleVal')) $('petScaleVal').textContent = `${Math.round((cfg.scale ?? 1) * 100)}%`;
    if ($('petMaxFps')) $('petMaxFps').value = String(cfg.maxFps ?? 60);
    if ($('petIdleFps')) $('petIdleFps').value = String(cfg.idleFps ?? 24);
    if ($('petIdleLoop')) $('petIdleLoop').checked = cfg.idleLoop !== false;
    if ($('petMouseBackMode') && document.activeElement !== $('petMouseBackMode')) {
      $('petMouseBackMode').value = cfg.mouseBackMode || 'toggle';
    }

    const activeModel = (st.models || []).find((m) => m.id === cfg.activeModelId);
    renderExpressionPanels(activeModel, cfg.stickyExpressions || []);
    renderLegacyMotions(activeModel, cfg.idleIndex);
    renderModelsGrid(st.models || [], cfg.activeModelId);
    renderTelemetry(st);
    renderTactileDashboard(st.tactile);
    renderPartCalibrator(st);
    renderScreenAndEco(st);

    const diagEl = $('petDiagLog');
    if (diagEl) {
      diagEl.textContent = Array.isArray(st.diagLogs) && st.diagLogs.length
        ? st.diagLogs.join('\n')
        : '暂无日志';
    }
  }

  function scheduleSavePetConfig(patch) {
    if (petSaveTimer) clearTimeout(petSaveTimer);
    petSaveTimer = setTimeout(async () => {
      petSaveTimer = null;
      const { ok, data } = await petApi('/api/pet/config', 'POST', patch);
      if (!ok) showPetMsg(`保存配置失败：${data?.error || '未知错误'}`, true);
      else if (data.status) renderPetStatus(data.status);
    }, 200);
  }

  function bindEventsOnce() {
    const root = $('section-pet-center');
    if (!root || root.dataset.petBound === '1') return;
    root.dataset.petBound = '1';

    $('petMasterEnabled')?.addEventListener('change', async (e) => {
      const want = Boolean(e.target.checked);
      showPetMsg(want ? '正在召唤 Live2D 桌宠…' : '正在关闭 Live2D 桌宠…');
      const { ok, data } = await petApi('/api/pet/toggle', 'POST', { enabled: want });
      if (!ok) {
        e.target.checked = !want;
        showPetMsg(data?.error || '启停桌宠失败', true);
      } else {
        showPetMsg(want ? '桌宠已启动（如未出现请检查任务栏托盘）' : '桌宠已关闭');
      }
      if (data?.status) renderPetStatus(data.status);
    });

    $('petInstallRuntimeBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/install-runtime', 'POST', {});
      if (!ok) showPetMsg(data?.error || '触发安装失败', true);
      else showPetMsg('已开始在后台下载并安装 Electron 运行时…');
      if (data?.status) renderPetStatus(data.status);
    });

    $('petRescanBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/models/rescan', 'POST', {});
      if (ok) {
        lastGridSignature = '';
        lastExpSignature = '';
        lastVtsActSignature = '';
        showPetMsg(`重扫完成，共发现 ${data.models?.length || 0} 款模型`);
      } else {
        showPetMsg(data?.error || '重扫模型失败', true);
      }
      if (data?.status) renderPetStatus(data.status);
    });

    $('petResetPosBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/command', 'POST', { action: 'reset_position' });
      if (ok) showPetMsg('已重置桌宠位置与缩放');
      else showPetMsg(data?.error || '重置位置失败', true);
    });

    $('petLipSyncBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/command', 'POST', { action: 'test_lipsync' });
      if (ok && data.deliveredClients > 0) showPetMsg('已向桌宠发送口型自检指令（2.6 秒柔和测试音）');
      else showPetMsg('桌宠舞台当前离线，请先开启总开关', true);
    });

    $('petClearStickiesBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/config', 'POST', { stickyExpressions: [] });
      if (ok) {
        await petApi('/api/pet/command', 'POST', { action: 'set_stickies', names: [] });
        showPetMsg('已恢复默认造型');
        if (data?.status) renderPetStatus(data.status);
      }
    });

    $('petClearEmotionBtn')?.addEventListener('click', async () => {
      await petApi('/api/pet/command', 'POST', { action: 'clear_emotion' });
      showPetMsg('已清除当前表情');
    });

    const saveTactileSettings = async () => {
      const { ok, data } = await petApi('/api/pet/tactile/profile', 'POST', {
        modelId: petState?.config?.activeModelId || '',
        settings: {
          enabled: Boolean($('petTactileEnabled')?.checked),
          debounceMs: Number($('petTactileDebounce')?.value) || 2700,
          cooldownMs: Number($('petTactileCooldown')?.value) || 12000,
        },
      });
      if (ok && data?.tactile && petState) {
        petState.tactile = data.tactile;
        renderTactileDashboard(data.tactile);
        showPetMsg('已更新触碰唤醒参数');
      }
    };
    $('petTactileEnabled')?.addEventListener('change', saveTactileSettings);
    $('petTactileDebounce')?.addEventListener('change', saveTactileSettings);
    $('petTactileCooldown')?.addEventListener('change', saveTactileSettings);

    $('petTactileResetBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/tactile/reset', 'POST', {});
      if (ok && data?.tactile && petState) {
        petState.tactile = data.tactile;
        renderTactileDashboard(data.tactile);
        showPetMsg('已重置体感曲线至 Stage 0 常态');
      }
    });

    $('petCalibWeight')?.addEventListener('input', (e) => {
      if ($('petCalibWeightVal')) $('petCalibWeightVal').textContent = `${Number(e.target.value).toFixed(1)}×`;
    });

    const sendCurrentRegionPreview = () => {
      const partId = selectedCalibPartId || petState?.telemetry?.lastHitPartId || '';
      if (!partId || $('petCalibRegionBox')?.hidden) return;
      void petApi('/api/pet/command', 'POST', {
        action: 'preview_region',
        durationMs: 3000,
        region: {
          id: partId,
          label: String($('petCalibLabel')?.value || partId).trim(),
          cx: Number($('petRegCx')?.value) || 0.5,
          cy: Number($('petRegCy')?.value) || 0.66,
          rx: Number($('petRegRx')?.value) || 0.16,
          ry: Number($('petRegRy')?.value) || 0.09,
          shape: 'ellipse',
        },
      });
    };
    for (const [id, valId, digits] of [['petRegCx', 'petRegCxVal', 2], ['petRegCy', 'petRegCyVal', 2], ['petRegRx', 'petRegRxVal', 3], ['petRegRy', 'petRegRyVal', 3]]) {
      $(id)?.addEventListener('input', (e) => {
        if ($(valId)) $(valId).textContent = Number(e.target.value).toFixed(digits);
        sendCurrentRegionPreview();
      });
    }
    $('petCalibPreviewRegionBtn')?.addEventListener('click', sendCurrentRegionPreview);

    $('petCalibSaveBtn')?.addEventListener('click', async () => {
      const partId = selectedCalibPartId || petState?.telemetry?.lastHitPartId || '';
      const modelId = petState?.config?.activeModelId || '';
      if (!partId || !modelId) {
        showPetMsg('请先点击桌宠或从列表中选择一个部件', true);
        return;
      }
      const isReg = $('petCalibRegionBox') && !$('petCalibRegionBox').hidden;
      const { ok, data } = await petApi('/api/pet/tactile/profile', 'POST', {
        modelId,
        partId,
        label: String($('petCalibLabel')?.value || '').trim(),
        zone: String($('petCalibZone')?.value || 'waist_skirt'),
        sensitivityWeight: Number($('petCalibWeight')?.value) || 1,
        customPrompt: String($('petCalibPrompt')?.value || '').trim(),
        ...(isReg ? {
          regionRect: {
            cx: Number($('petRegCx')?.value) || 0.5,
            cy: Number($('petRegCy')?.value) || 0.66,
            rx: Number($('petRegRx')?.value) || 0.16,
            ry: Number($('petRegRy')?.value) || 0.09,
          },
        } : {}),
      });
      if (ok && data?.tactile && petState) {
        petState.tactile = data.tactile;
        lastCalibListSignature = '';
        renderPartCalibrator(petState);
        showPetMsg(`已保存部件标定：${partId}`);
      } else {
        showPetMsg(`保存标定失败：${data?.error || '未知错误'}`, true);
      }
    });

    $('petCalibResetPartBtn')?.addEventListener('click', async () => {
      const partId = selectedCalibPartId || petState?.telemetry?.lastHitPartId || '';
      const modelId = petState?.config?.activeModelId || '';
      if (!partId || !modelId) return;
      const { ok, data } = await petApi('/api/pet/tactile/profile', 'POST', { modelId, partId, reset: true });
      if (ok && data?.tactile && petState) {
        petState.tactile = data.tactile;
        lastCalibListSignature = '';
        loadPartIntoCalibrator(partId, null, false);
        showPetMsg(`已恢复部件默认标定：${partId}`);
      }
    });

    const saveScreenWatchConfig = async (extra = {}) => {
      const { ok, data } = await petApi('/api/pet/screen/config', 'POST', {
        enabled: Boolean($('petScreenEnabled')?.checked),
        autoPlayOnGameOrFullscreen: Boolean($('petScreenAutoPlay')?.checked),
        l0ActivityInject: Boolean($('petScreenL0Inject')?.checked),
        fullscreenLowFps: Boolean($('petScreenFsLowFps')?.checked),
        fullscreenEdgeDock: Boolean($('petScreenFsEdgeDock')?.checked),
        commentCooldownMs: Math.max(30, Math.min(300, Number($('petScreenCooldownSec')?.value) || 60)) * 1000,
        ...extra,
      });
      if (ok && data?.screen && petState) {
        petState.screen = data.screen;
        petState.eco = data.screen.eco || petState.eco;
        renderScreenAndEco(petState);
        showPetMsg('已更新看屏陪玩配置');
      } else if (!ok) {
        showPetMsg(`保存看屏配置失败：${data?.error || '未知错误'}`, true);
      }
    };
    $('petScreenEnabled')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenAutoPlay')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenL0Inject')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenFsLowFps')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenFsEdgeDock')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenCooldownSec')?.addEventListener('change', () => void saveScreenWatchConfig());
    $('petScreenPeekBtn')?.addEventListener('click', async () => {
      const { ok, data } = await petApi('/api/pet/screen/peek', 'POST', {});
      if (ok && data?.deliveredClients > 0) showPetMsg('已让桌宠悄悄看一眼屏幕（仅桌宠回应，QQ 静默）');
      else showPetMsg(data?.error || '桌宠舞台当前离线，请先开启桌宠', true);
    });

    $('petMouseFollow')?.addEventListener('change', (e) => {
      scheduleSavePetConfig({ mouseFollow: Boolean(e.target.checked) });
    });

    $('petFollowStrength')?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      if ($('petFollowStrengthVal')) $('petFollowStrengthVal').textContent = `${Math.round(v * 100)}%`;
      scheduleSavePetConfig({ mouseFollowStrength: v });
    });

    $('petScaleRange')?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      if ($('petScaleVal')) $('petScaleVal').textContent = `${Math.round(v * 100)}%`;
      scheduleSavePetConfig({ scale: v });
    });

    $('petMaxFps')?.addEventListener('change', (e) => {
      scheduleSavePetConfig({ maxFps: Number(e.target.value) || 60 });
    });

    $('petIdleFps')?.addEventListener('change', (e) => {
      scheduleSavePetConfig({ idleFps: Number(e.target.value) || 24 });
    });

    $('petIdleLoop')?.addEventListener('change', (e) => {
      scheduleSavePetConfig({ idleLoop: Boolean(e.target.checked) });
    });

    $('petMouseBackMode')?.addEventListener('change', (e) => {
      scheduleSavePetConfig({ mouseBackMode: String(e.target.value || 'toggle') });
    });

    $('petIdleIndex')?.addEventListener('change', async (e) => {
      const idx = Number(e.target.value) || 0;
      await petApi('/api/pet/config', 'POST', { idleIndex: idx, idleLoop: true });
      await petApi('/api/pet/command', 'POST', { action: 'set_idle', index: idx });
    });

    root.querySelectorAll('[data-pet-motion]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const group = btn.getAttribute('data-pet-motion');
        const index = group === 'Idle' ? (Number($('petIdleIndex')?.value) || 0) : 0;
        const { ok, data } = await petApi('/api/pet/command', 'POST', { action: 'play_motion', group, index });
        if (!ok || !data.deliveredClients) showPetMsg('桌宠舞台当前离线', true);
      });
    });
  }

  function startPetLiveUpdates() {
    stopPetLiveUpdates();
    if (isEmbeddedPetUi() || typeof window.EventSource !== 'function') {
      petPollTimer = setInterval(() => {
        void refreshPetStatus();
      }, 2500);
      return;
    }

    petSse = new window.EventSource(petAuthUrl('/api/pet/stream'));
    petSse.addEventListener('hello', (ev) => {
      try { renderPetStatus(JSON.parse(ev.data)); } catch {}
    });
    petSse.addEventListener('status', (ev) => {
      try { renderPetStatus(JSON.parse(ev.data)); } catch {}
    });
    petSse.addEventListener('telemetry', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload?.telemetry) {
          petState.telemetry = payload.telemetry;
          renderTelemetry(petState);
        }
      } catch {}
    });
    petSse.addEventListener('config_updated', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload?.config) {
          petState.config = payload.config;
          renderPetStatus(petState);
        }
      } catch {}
    });
    petSse.addEventListener('install_progress', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload?.installState) {
          petState.installState = payload.installState;
          renderPetStatus(petState);
        }
      } catch {}
    });
    petSse.addEventListener('models_updated', () => {
      lastGridSignature = '';
      lastExpSignature = '';
      lastVtsActSignature = '';
      lastCalibListSignature = '';
      void refreshPetStatus();
    });
    petSse.addEventListener('pet_tactile_state', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload) {
          petState.tactile = { ...(petState.tactile || {}), ...payload };
          renderTactileDashboard(petState.tactile);
        }
      } catch {}
    });
    petSse.addEventListener('tactile_profile_updated', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload?.modelId === petState?.config?.activeModelId) {
          lastCalibListSignature = '';
          void refreshPetStatus();
        }
      } catch {}
    });
    petSse.addEventListener('pet_screen_status', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload) {
          petState.screen = payload;
          petState.eco = payload.eco || petState.eco;
          renderScreenAndEco(petState);
        }
      } catch {}
    });
    petSse.addEventListener('pet_eco_state', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (petState && payload) {
          petState.eco = payload;
          renderScreenAndEco(petState);
        }
      } catch {}
    });
  }

  function stopPetLiveUpdates() {
    if (petSse) {
      try { petSse.close(); } catch {}
      petSse = null;
    }
    if (petPollTimer) {
      clearInterval(petPollTimer);
      petPollTimer = null;
    }
  }

  async function refreshPetStatus() {
    const { ok, data } = await petApi('/api/pet/status', 'GET');
    if (ok && data?.status) renderPetStatus(data.status);
    else if (!ok && data?.error) showPetMsg(`连接桌宠服务失败：${data.error}`, true);
  }

  window.loadPetCenter = async function loadPetCenter() {
    bindEventsOnce();
    await refreshPetStatus();
    startPetLiveUpdates();
  };

  window.stopPetCenterTimers = function stopPetCenterTimers() {
    stopPetLiveUpdates();
    if (petSaveTimer) {
      clearTimeout(petSaveTimer);
      petSaveTimer = null;
    }
  };
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/pet', () => ({ registered: true }));
}
