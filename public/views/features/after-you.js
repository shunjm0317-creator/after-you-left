// ── 「离开之后的你」私有定制可视化控制台 (public/views/after-you.js) ──────────
(function initAfterYouCustomPanel() {
  const AFTER_YOU_TAB_KEY = 'after_you_active_tab';
  const VALID_TABS = ['voice', 'nai', 'life', 'watchdog'];
  let currentTab = 'voice';
  try {
    const saved = localStorage.getItem(AFTER_YOU_TAB_KEY);
    if (VALID_TABS.includes(saved)) currentTab = saved;
  } catch {}

  let bound = false;
  let accountsState = [];
  let scannedProfiles = [];
  let latestToday = '';

  function setVal(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') el.checked = Boolean(val);
    else el.value = val !== undefined && val !== null ? String(val) : '';
  }

  function getVal(id, fallback = '') {
    const el = document.getElementById(id);
    if (!el) return fallback;
    if (el.type === 'checkbox') return Boolean(el.checked);
    return el.value;
  }

  function setAfterYouTab(tab) {
    currentTab = VALID_TABS.includes(tab) ? tab : 'voice';
    try { localStorage.setItem(AFTER_YOU_TAB_KEY, currentTab); } catch {}
    if (typeof window.setConsolePage === 'function') {
      if (currentTab === 'voice') window.setConsolePage('persona', { target: 'section-voice-tts' });
      else if (currentTab === 'nai') window.setConsolePage('persona', { target: 'section-after-you-nai' });
      else if (currentTab === 'life') window.setConsolePage('overview', { target: 'section-after-you-life' });
      else if (currentTab === 'watchdog') window.setConsolePage('onboarding', { target: 'section-after-you-watchdog' });
    }
  }

  function renderWatchdogState(wd) {
    const pill = document.getElementById('ayWatchdogPill');
    const desc = document.getElementById('ayWdStatsDesc');
    if (pill) {
      if (!wd || !wd.enabled) {
        pill.textContent = '已停用';
        pill.className = 'pill';
      } else if (wd.lastResult === 'connected' || wd.lastResult === 'port_open') {
        pill.textContent = '守护在线 · 零干扰';
        pill.className = 'pill g';
      } else if (wd.lastResult === 'healed') {
        pill.textContent = '已执行自愈';
        pill.className = 'pill b';
      } else {
        pill.textContent = wd.running ? '守护运行中' : '待机';
        pill.className = 'pill g';
      }
    }
    if (desc && wd) {
      const lastStr = wd.lastProbeAt
        ? new Date(wd.lastProbeAt).toLocaleTimeString('zh-CN', { hour12: false })
        : '尚未探活';
      desc.textContent = `累计探活 ${wd.probeCount || 0} 次 · 自愈重启 ${wd.healCount || 0} 次 · 最近探活：${lastStr}（状态：${wd.lastResult || 'idle'}）`;
    }
  }

  function updateClaimSummaryPill() {
    const pill = document.getElementById('ayBreezeClaimPill');
    if (!pill) return;
    const total = accountsState.length;
    const claimed = accountsState.filter((a) => a.claimedToday).length;
    pill.textContent = `今日已领 ${claimed}/${total}`;
    pill.className = total > 0 && claimed === total ? 'pill g' : (claimed > 0 ? 'pill b' : 'pill');
  }

  function buildProfileSelect(acc, idx) {
    const sel = document.createElement('select');
    sel.style.flex = '1';
    sel.style.minWidth = '180px';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = scannedProfiles.length > 0 ? '选择本机浏览器配置（可选）' : '未扫描，先点右上角「扫描本机浏览器配置」';
    sel.appendChild(defOpt);
    let hasCur = false;
    for (const p of scannedProfiles) {
      const val = `${p.browser}::${p.profileDir}`;
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = p.displayName;
      if (acc.browser === p.browser && acc.profileDir === p.profileDir) {
        opt.selected = true;
        hasCur = true;
      }
      sel.appendChild(opt);
    }
    if (!hasCur && acc.profileDir) {
      const curOpt = document.createElement('option');
      curOpt.value = `${acc.browser || 'chrome'}::${acc.profileDir}`;
      curOpt.textContent = acc.profileLabel || `${acc.browser || 'chrome'} · ${acc.profileDir}`;
      curOpt.selected = true;
      sel.appendChild(curOpt);
    }
    sel.addEventListener('change', () => {
      const v = sel.value;
      if (!v) {
        accountsState[idx].profileDir = '';
        accountsState[idx].profileLabel = '';
        return;
      }
      const [br, dir] = v.split('::');
      accountsState[idx].browser = br || 'chrome';
      accountsState[idx].profileDir = dir || '';
      const matched = scannedProfiles.find((p) => p.browser === br && p.profileDir === dir);
      accountsState[idx].profileLabel = matched ? matched.displayName : `${br} · ${dir}`;
    });
    return sel;
  }

  function renderBreezeAccountsList() {
    const container = document.getElementById('ayBreezeAccountsList');
    if (!container) return;
    container.textContent = '';
    updateClaimSummaryPill();

    if (!accountsState.length) {
      const empty = document.createElement('div');
      empty.className = 'meta';
      empty.style.padding = '10px 4px';
      empty.textContent = '还没有添加 Breeze 账号。点击下方「+ 添加 Breeze 账号」录入你的多个账号，再点击「扫描本机浏览器配置」即可为每个 Google 账号绑定独立浏览器窗口。';
      container.appendChild(empty);
      return;
    }

    accountsState.forEach((acc, idx) => {
      const card = document.createElement('div');
      card.className = 'setting-row';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'stretch';
      card.style.gap = '8px';

      const topRow = document.createElement('div');
      topRow.className = 'row';
      topRow.style.gap = '8px';
      topRow.style.alignItems = 'center';
      topRow.style.flexWrap = 'wrap';

      const statusPill = document.createElement('span');
      statusPill.className = acc.claimedToday ? 'pill g' : 'pill';
      statusPill.textContent = acc.claimedToday ? '今日已领' : '待领取';
      topRow.appendChild(statusPill);

      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.value = acc.label || '';
      labelInput.placeholder = `账号 ${idx + 1}（如：主号 / 小号 A）`;
      labelInput.style.width = '150px';
      labelInput.addEventListener('input', () => { accountsState[idx].label = labelInput.value; });
      topRow.appendChild(labelInput);

      const keyInput = document.createElement('input');
      keyInput.type = 'password';
      keyInput.value = acc.pendingApiKey || '';
      keyInput.placeholder = acc.hasApiKey ? `已存 Key (${acc.apiKeyHint})，留空不变` : '输入 brz_... API Key';
      keyInput.style.flex = '1';
      keyInput.style.minWidth = '170px';
      keyInput.addEventListener('input', () => { accountsState[idx].pendingApiKey = keyInput.value.trim(); });
      topRow.appendChild(keyInput);

      const voiceInput = document.createElement('input');
      voiceInput.type = 'text';
      voiceInput.value = acc.voiceId || '';
      voiceInput.placeholder = '音色 ID（共用音色留空即可）';
      voiceInput.title = '留空时自动沿用上方「音色 Voice ID」（如 voc_example_voice_id）；仅在该账号用自己克隆的私有音色时才需填写';
      voiceInput.style.width = '185px';
      voiceInput.addEventListener('input', () => { accountsState[idx].voiceId = voiceInput.value.trim(); });
      topRow.appendChild(voiceInput);

      card.appendChild(topRow);

      const bottomRow = document.createElement('div');
      bottomRow.className = 'row';
      bottomRow.style.gap = '8px';
      bottomRow.style.alignItems = 'center';
      bottomRow.style.flexWrap = 'wrap';

      const profSel = buildProfileSelect(acc, idx);
      bottomRow.appendChild(profSel);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'small';
      openBtn.textContent = '打开领取窗口';
      openBtn.addEventListener('click', async () => {
        await saveAccountsQuietIfDirty();
        const res = await api('/api/custom-patches/breeze-open-windows', 'POST', { accountId: acc.id });
        if (typeof showConsoleToast === 'function') {
          showConsoleToast(res?.ok ? `🪟 已调出「${acc.label || `账号 ${idx + 1}`}」领取窗口` : `⚠️ 调出失败：${res?.error || ''}`);
        }
      });
      bottomRow.appendChild(openBtn);

      const markBtn = document.createElement('button');
      markBtn.type = 'button';
      markBtn.className = 'small';
      markBtn.textContent = acc.claimedToday ? '撤销已领' : '标记已领';
      markBtn.addEventListener('click', async () => {
        const res = await api('/api/custom-patches/breeze-accounts/claim-mark', 'POST', {
          accountId: acc.id,
          claimed: !acc.claimedToday,
        });
        if (res?.ok && Array.isArray(res.config?.breezeAccounts)) {
          accountsState = res.config.breezeAccounts;
          latestToday = res.today || latestToday;
          renderBreezeAccountsList();
        }
      });
      bottomRow.appendChild(markBtn);

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'small primary';
      useBtn.textContent = '切为当前 Key';
      useBtn.addEventListener('click', async () => {
        await saveAccountsQuietIfDirty();
        const res = await api('/api/custom-patches/breeze-accounts/activate', 'POST', { accountId: acc.id });
        if (res?.ok) {
          if (typeof fillTtsConfigForm === 'function' && res.tts) fillTtsConfigForm(res.tts);
          if (typeof showConsoleToast === 'function') {
            showConsoleToast(`✅ 已切换当前 Breeze 语音账号为「${acc.label || `账号 ${idx + 1}`}」`);
          }
        } else if (typeof showConsoleToast === 'function') {
          showConsoleToast(`⚠️ 切换失败：${res?.error || '请先填写并保存 API Key'}`);
        }
      });
      bottomRow.appendChild(useBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'small';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        accountsState.splice(idx, 1);
        renderBreezeAccountsList();
      });
      bottomRow.appendChild(delBtn);

      card.appendChild(bottomRow);
      container.appendChild(card);
    });
  }

  function serializeAccountsForSave() {
    return accountsState.map((acc) => ({
      id: acc.id,
      label: String(acc.label || '').trim(),
      ...(acc.pendingApiKey ? { apiKey: acc.pendingApiKey } : {}),
      voiceId: String(acc.voiceId || '').trim(),
      browser: acc.browser || 'chrome',
      profileDir: acc.profileDir || '',
      profileLabel: acc.profileLabel || '',
      claimedDate: acc.claimedDate || '',
    }));
  }

  async function saveAccountsQuietIfDirty() {
    const res = await api('/api/custom-patches', 'POST', {
      config: { breezeAccounts: serializeAccountsForSave() },
    });
    if (res?.ok && Array.isArray(res.config?.breezeAccounts)) {
      accountsState = res.config.breezeAccounts;
      renderBreezeAccountsList();
    }
    return res;
  }

  function renderLocalTtsState(st) {
    const pill = document.getElementById('ayLocalTtsStatusPill');
    if (!pill) return;
    if (!st || !st.enabled) {
      pill.textContent = '本地托管未启用';
      pill.className = 'pill';
      return;
    }
    if (st.managedRunning) {
      pill.textContent = `静默托管运行中 · :${st.port || 7860}`;
      pill.className = 'pill g';
    } else if (st.externalRunning) {
      pill.textContent = `复用外部端口 · :${st.port || 7860}`;
      pill.className = 'pill g';
    } else if (st.lastError) {
      pill.textContent = '本地托管异常';
      pill.className = 'pill';
    } else {
      pill.textContent = st.onlyWhenLocalEngine ? '待机（切本地自动拉起）' : '已启用（待启动）';
      pill.className = 'pill';
    }
  }

  function collectPatchPayload({ includeAccounts = false } = {}) {
    const unifiedGuidance = Number(getVal('v2TtsBreezeGuidanceScale', 4));
    const payload = {
      nai: {
        enabled: getVal('ayNaiEnabled', true),
      },
      breezeVoice: {
        enabled: getVal('ayBvEnabled', true),
        forceJapanese: getVal('ayBvForceJa', true),
        preferDirectFetch: getVal('ayBvDirectFetch', true),
        stripSubtitlePunctuation: getVal('ayBvStripSub', true),
        guidanceScale: Number.isFinite(unifiedGuidance) ? unifiedGuidance : 4,
        everyNTurns: Math.max(0, Math.round(Number(getVal('ayBvEveryN', 3)) || 0)),
      },
      ownerImageGuard: {
        ownerOnlyImageGen: getVal('ayOwnerOnlyImg', true),
        bananaLockFace: getVal('ayBananaLock', true),
      },
      readOnlyPolicyBypass: {
        enabled: getVal('ayReadOnlyBypass', true),
      },
      portWatchdog: {
        enabled: getVal('ayWdEnabled', true),
        intervalMs: Math.max(2000, Math.round(Number(getVal('ayWdInterval', 5000)) || 5000)),
      },
      localTtsLauncher: {
        enabled: getVal('ayLocalTtsEnabled', false),
        onlyWhenLocalEngine: getVal('ayLocalTtsOnlyLocal', true),
        executablePath: String(getVal('ayLocalTtsExec', '')).trim(),
        args: String(getVal('ayLocalTtsArgs', '')).trim(),
        cwd: String(getVal('ayLocalTtsCwd', '')).trim(),
        port: Math.min(65535, Math.max(1024, Math.round(Number(getVal('ayLocalTtsPort', 7860)) || 7860))),
      },
    };
    if (includeAccounts) {
      payload.breezeAccounts = serializeAccountsForSave();
    }
    return payload;
  }

  function collectNaiConfigPayload() {
    const out = {
      enabled: getVal('ayNaiEnabled', true),
      baseUrl: String(getVal('ayNaiBaseUrl', '')).trim(),
      model: String(getVal('ayNaiModel', '')).trim(),
      sampler: String(getVal('ayNaiSampler', '')).trim(),
      size: String(getVal('ayNaiSize', '')).trim(),
      steps: Number(getVal('ayNaiSteps', 28)) || 28,
      scale: Number(getVal('ayNaiScale', 6)) || 6,
      artistPrompt: String(getVal('ayNaiArtist', '')),
      appearancePrompt: String(getVal('ayNaiAppearance', '')),
    };
    const tok = String(getVal('ayNaiToken', '')).trim();
    if (tok) out.token = tok;
    return out;
  }

  async function saveAfterYouConfig({ includeNai = false, includeAccounts = false, toastMsg = '已保存「离开之后的你」定制配置' } = {}) {
    try {
      const payload = { config: collectPatchPayload({ includeAccounts }) };
      if (includeNai) payload.naiConfig = collectNaiConfigPayload();
      const res = await api('/api/custom-patches', 'POST', payload);
      if (!res?.ok) throw new Error(res?.error || '保存失败');
      if (includeNai) setVal('ayNaiToken', '');
      if (includeAccounts && Array.isArray(res.config?.breezeAccounts)) {
        accountsState = res.config.breezeAccounts;
        renderBreezeAccountsList();
      }
      if (res.watchdog) renderWatchdogState(res.watchdog);
      if (res.localTts) renderLocalTtsState(res.localTts);
      const voicePill = document.getElementById('ayVoiceStatusPill');
      if (voicePill) {
        const on = res.config?.breezeVoice?.enabled !== false;
        voicePill.textContent = on ? '已启用' : '已停用';
        voicePill.className = on ? 'pill g' : 'pill';
      }
      if (typeof showConsoleToast === 'function' && toastMsg) {
        showConsoleToast('✅ ' + toastMsg);
      }
    } catch (err) {
      if (typeof showConsoleToast === 'function') {
        showConsoleToast('⚠️ 保存失败：' + (err?.message ?? err));
      }
    }
  }

  async function loadAfterYouPanel() {
    bindEvents();
    try {
      const [res, profRes] = await Promise.all([
        api('/api/custom-patches'),
        scannedProfiles.length ? Promise.resolve(null) : api('/api/custom-patches/browser-profiles').catch(() => null),
      ]);
      if (profRes?.ok && Array.isArray(profRes.profiles)) {
        scannedProfiles = profRes.profiles;
      }
      if (!res?.ok) return;
      const c = res.config || {};
      const nai = res.nai || {};
      latestToday = res.today || '';
      accountsState = Array.isArray(c.breezeAccounts) ? c.breezeAccounts : [];
      renderBreezeAccountsList();

      setVal('ayNaiEnabled', c.nai?.enabled !== false);
      setVal('ayNaiBaseUrl', nai.baseUrl || 'https://nai.sta1n.cn');
      setVal('ayNaiModel', nai.model || 'nai-diffusion-4-5-full');
      setVal('ayNaiSampler', nai.sampler || 'k_dpmpp_2m_sde');
      setVal('ayNaiSize', nai.size || '832x1216');
      setVal('ayNaiSteps', nai.steps || 28);
      setVal('ayNaiScale', nai.scale ?? 6);
      setVal('ayNaiArtist', nai.artistPrompt || '');
      setVal('ayNaiAppearance', nai.appearancePrompt || '');

      const naiPill = document.getElementById('ayNaiStatusPill');
      if (naiPill) {
        if (nai.hasToken && c.nai?.enabled !== false) {
          naiPill.textContent = `已就绪 (${nai.tokenHint || '已配置'})`;
          naiPill.className = 'pill g';
        } else if (!nai.hasToken) {
          naiPill.textContent = '未配置 Token';
          naiPill.className = 'pill';
        } else {
          naiPill.textContent = '已停用';
          naiPill.className = 'pill';
        }
      }

      setVal('ayBvEnabled', c.breezeVoice?.enabled !== false);
      setVal('ayBvForceJa', c.breezeVoice?.forceJapanese !== false);
      setVal('ayBvDirectFetch', c.breezeVoice?.preferDirectFetch !== false);
      setVal('ayBvStripSub', c.breezeVoice?.stripSubtitlePunctuation !== false);
      setVal('ayBvEveryN', c.breezeVoice?.everyNTurns ?? 3);

      const voicePill = document.getElementById('ayVoiceStatusPill');
      if (voicePill) {
        const on = c.breezeVoice?.enabled !== false;
        voicePill.textContent = on ? '已启用' : '已停用';
        voicePill.className = on ? 'pill g' : 'pill';
      }

      setVal('ayOwnerOnlyImg', c.ownerImageGuard?.ownerOnlyImageGen !== false);
      setVal('ayBananaLock', c.ownerImageGuard?.bananaLockFace !== false);
      setVal('ayReadOnlyBypass', c.readOnlyPolicyBypass?.enabled !== false);

      const refPill = document.getElementById('ayRefImgPill');
      if (refPill) {
        const cnt = Number(res.refImages?.count || 0);
        refPill.textContent = `roles/ref-images：${cnt} 张参考图`;
        refPill.className = cnt > 0 ? 'pill g' : 'pill';
      }
      const bananaDesc = document.getElementById('ayBananaDesc');
      if (bananaDesc) {
        bananaDesc.textContent = res.banana?.exists
          ? `已检测到 banana-prompt.md（${res.banana.length} 字），开启时自动注入主人自拍/生图提示词。`
          : '未检测到 banana-prompt.md（可将锁脸词放入数据目录 roles/banana-prompt.md 自动生效）。';
      }

      setVal('ayWdEnabled', c.portWatchdog?.enabled !== false);
      setVal('ayWdInterval', c.portWatchdog?.intervalMs || 5000);
      renderWatchdogState(res.watchdog);
      setVal('ayLocalTtsEnabled', Boolean(c.localTtsLauncher?.enabled));
      setVal('ayLocalTtsOnlyLocal', c.localTtsLauncher?.onlyWhenLocalEngine !== false);
      setVal('ayLocalTtsExec', c.localTtsLauncher?.executablePath || '');
      setVal('ayLocalTtsArgs', c.localTtsLauncher?.args || '');
      setVal('ayLocalTtsCwd', c.localTtsLauncher?.cwd || '');
      setVal('ayLocalTtsPort', c.localTtsLauncher?.port || 7860);
      renderLocalTtsState(res.localTts);
      if (typeof window.loadAfterYouLifePanel === 'function') {
        void window.loadAfterYouLifePanel();
      }
    } catch {}
  }

  function bindEvents() {
    if (bound) return;
    bound = true;

    const tabsEl = document.getElementById('afterYouMainTabs');
    if (tabsEl) {
      if (!tabsEl.__lgSeg && typeof mountLiquidSegmented === 'function') {
        const seg = mountLiquidSegmented(tabsEl, {
          itemSelector: '[data-after-you-tab]',
          activeClass: 'is-active',
          onPick: (btn) => setAfterYouTab(btn.dataset.afterYouTab, { animate: true }),
        });
        if (seg) requestAnimationFrame(() => seg.sync({ immediate: true }));
      }
      tabsEl.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-after-you-tab]');
        if (!btn) return;
        setAfterYouTab(btn.dataset.afterYouTab, { animate: true });
      });
    }

    const switchIds = [
      'ayNaiEnabled', 'ayBvEnabled', 'ayBvForceJa', 'ayBvDirectFetch',
      'ayBvStripSub', 'ayOwnerOnlyImg', 'ayBananaLock', 'ayReadOnlyBypass', 'ayWdEnabled',
      'ayLocalTtsEnabled', 'ayLocalTtsOnlyLocal',
    ];
    for (const id of switchIds) {
      document.getElementById(id)?.addEventListener('change', () => {
        void saveAfterYouConfig({ includeNai: false, toastMsg: '设置已热生效' });
      });
    }
    for (const id of ['ayBvEveryN', 'ayWdInterval']) {
      document.getElementById(id)?.addEventListener('change', () => {
        void saveAfterYouConfig({ includeNai: false, toastMsg: '参数已热生效' });
      });
    }
    document.getElementById('ayLocalTtsSaveBtn')?.addEventListener('click', () => {
      void saveAfterYouConfig({ includeNai: false, toastMsg: '本地语音托管配置已保存并同步' });
    });
    document.getElementById('aySaveAllBtn')?.addEventListener('click', () => {
      void saveAfterYouConfig({ includeNai: true, includeAccounts: true, toastMsg: '已保存全部定制与 NAI 参数' });
    });
    document.getElementById('aySaveNaiBtn')?.addEventListener('click', () => {
      void saveAfterYouConfig({ includeNai: true, toastMsg: 'NAI 配置已保存' });
    });
    document.getElementById('aySaveAccountsBtn')?.addEventListener('click', () => {
      void saveAfterYouConfig({ includeAccounts: true, toastMsg: 'Breeze 多账号配置已保存' });
    });
    document.getElementById('ayAddBreezeAccBtn')?.addEventListener('click', () => {
      accountsState.push({
        id: `brz_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        label: `Breeze 账号 ${accountsState.length + 1}`,
        hasApiKey: false,
        apiKeyHint: '',
        voiceId: '',
        browser: 'chrome',
        profileDir: '',
        profileLabel: '',
        claimedDate: '',
        claimedToday: false,
      });
      renderBreezeAccountsList();
    });
    document.getElementById('ayScanProfilesBtn')?.addEventListener('click', async function () {
      const btn = this;
      btn.disabled = true;
      try {
        const res = await api('/api/custom-patches/browser-profiles');
        if (res?.ok && Array.isArray(res.profiles)) {
          scannedProfiles = res.profiles;
          const hint = document.getElementById('ayBreezeProfilesHint');
          if (hint) {
            hint.style.display = 'block';
            hint.textContent = scannedProfiles.length > 0
              ? `已扫描到 ${scannedProfiles.length} 个本机 Chrome / Edge 浏览器配置，可在下方每个账号行里直接下拉绑定。`
              : '未在默认路径扫描到 Chrome / Edge 配置，点击「打开领取窗口」时将使用系统默认浏览器打开。';
          }
          renderBreezeAccountsList();
          if (typeof showConsoleToast === 'function') {
            showConsoleToast(`🔍 扫描到 ${scannedProfiles.length} 个浏览器配置`);
          }
        }
      } catch (err) {
        if (typeof showConsoleToast === 'function') {
          showConsoleToast('⚠️ 扫描失败：' + (err?.message ?? err));
        }
      } finally {
        btn.disabled = false;
      }
    });
    const warnDuplicateProfiles = (list) => {
      if (list.length <= 1) return false;
      const keys = list.map((a) => `${a.browser || 'chrome'}::${a.profileDir || ''}`);
      const unique = new Set(keys);
      const hasUnbound = list.some((a) => !a.profileDir);
      if (hasUnbound || unique.size < list.length) {
        if (typeof showConsoleToast === 'function') {
          showConsoleToast('⚠️ 请先在每行下拉框为各账号分别选择不同的 Chrome/Edge 浏览器配置，否则会重复打开同一个账号窗口');
        }
        return true;
      }
      return false;
    };
    document.getElementById('ayOpenUnclaimedWinBtn')?.addEventListener('click', async () => {
      await saveAccountsQuietIfDirty();
      const unclaimed = accountsState.filter((a) => !a.claimedToday);
      if (warnDuplicateProfiles(unclaimed)) return;
      const res = await api('/api/custom-patches/breeze-open-windows', 'POST', { mode: 'unclaimed' });
      if (typeof showConsoleToast === 'function') {
        const cnt = res?.opened?.length || 0;
        showConsoleToast(res?.ok ? `🪟 已调出 ${cnt} 个未领账号窗口` : `⚠️ 调出失败：${res?.error || ''}`);
      }
    });
    document.getElementById('ayOpenAllWinBtn')?.addEventListener('click', async () => {
      await saveAccountsQuietIfDirty();
      if (warnDuplicateProfiles(accountsState)) return;
      const res = await api('/api/custom-patches/breeze-open-windows', 'POST', { mode: 'all' });
      if (typeof showConsoleToast === 'function') {
        const cnt = res?.opened?.length || 0;
        showConsoleToast(res?.ok ? `🪟 已调出 ${cnt} 个账号窗口` : `⚠️ 调出失败：${res?.error || ''}`);
      }
    });
    document.getElementById('ayMarkAllClaimedBtn')?.addEventListener('click', async () => {
      await saveAccountsQuietIfDirty();
      const res = await api('/api/custom-patches/breeze-accounts/claim-mark', 'POST', { all: true, claimed: true });
      if (res?.ok && Array.isArray(res.config?.breezeAccounts)) {
        accountsState = res.config.breezeAccounts;
        renderBreezeAccountsList();
        if (typeof showConsoleToast === 'function') showConsoleToast('✅ 已将全部账号标记为今日已领');
      }
    });
    document.getElementById('ayWatchdogProbeBtn')?.addEventListener('click', async function () {
      const btn = this;
      btn.disabled = true;
      try {
        const res = await api('/api/custom-patches/watchdog-probe', 'POST', {});
        if (res?.watchdog) renderWatchdogState(res.watchdog);
        if (typeof showConsoleToast === 'function') {
          showConsoleToast('🔍 探活结果：' + (res?.result?.detail || '已完成'));
        }
      } catch (err) {
        if (typeof showConsoleToast === 'function') {
          showConsoleToast('⚠️ 探活失败：' + (err?.message ?? err));
        }
      } finally {
        btn.disabled = false;
      }
    });
  }

  window.loadAfterYouPanel = loadAfterYouPanel;
  window.setAfterYouTab = setAfterYouTab;
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/after-you', () => ({ registered: true }));
}
