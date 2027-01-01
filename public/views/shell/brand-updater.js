(function initView_shell_brand_updater(globalScope) {
  const __run = function (AYL) {
    const triggerBtn = document.getElementById('brandUpdateTrigger');
    const dotEl = document.getElementById('brandUpdateDot');
    const verBadgeEl = document.getElementById('brandVersionBadge');
    const popoverEl = document.getElementById('brandUpdatePopover');
    const closeBtn = document.getElementById('brandUpdCloseBtn');
    const checkBtn = document.getElementById('brandUpdCheckBtn');
    const applyBtn = document.getElementById('brandUpdApplyBtn');
    const statusPillEl = document.getElementById('brandUpdStatusPill');
    const repoEl = document.getElementById('brandUpdRepo');
    const localVerEl = document.getElementById('brandUpdLocalVer');
    const localShaEl = document.getElementById('brandUpdLocalSha');
    const remoteVerEl = document.getElementById('brandUpdRemoteVer');
    const remoteShaEl = document.getElementById('brandUpdRemoteSha');
    const remoteCardEl = document.getElementById('brandUpdRemoteCard');
    const noteEl = document.getElementById('brandUpdNote');

    const bannerEl = document.getElementById('brandUpdateBanner');
    const bannerTitleEl = document.getElementById('brandUpdBannerTitle');
    const bannerDescEl = document.getElementById('brandUpdBannerDesc');
    const bannerOpenBtn = document.getElementById('brandUpdBannerOpenBtn');
    const bannerCloseBtn = document.getElementById('brandUpdBannerCloseBtn');

    if (!triggerBtn || !popoverEl) return;

    let lastCheckData = null;
    let lastCheckedAtMs = 0;
    let checking = false;
    let applying = false;
    let bannerDismissedForKey = '';

    function fmtVer(v) {
      const s = String(v || '').trim();
      if (!s) return '未知';
      return s.startsWith('v') ? s : `v${s}`;
    }

    function fmtSha(sha, branch) {
      const short = String(sha || '').trim().slice(0, 7);
      const br = String(branch || '').trim();
      if (short && br) return `#${short} · ${br}`;
      if (short) return `#${short}`;
      if (br) return br;
      return '本地工作树';
    }

    function fmtTime(iso) {
      if (!iso) return '';
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      } catch {
        return '';
      }
    }

    function positionPopover() {
      if (popoverEl.hidden) return;
      const rect = triggerBtn.getBoundingClientRect();
      const top = Math.max(12, Math.round(rect.bottom + 8));
      const left = Math.max(12, Math.min(window.innerWidth - popoverEl.offsetWidth - 12, Math.round(rect.left)));
      popoverEl.style.top = `${top}px`;
      popoverEl.style.left = `${left}px`;
    }

    function setPopoverOpen(open) {
      const next = Boolean(open);
      popoverEl.hidden = !next;
      triggerBtn.setAttribute('aria-expanded', String(next));
      if (next) {
        if (bannerEl) bannerEl.hidden = true;
        positionPopover();
        if (!lastCheckData || (Date.now() - lastCheckedAtMs > 180_000)) {
          void runUpdateCheck({ silent: false });
        }
      }
    }

    function setDotVisible(hasUpdate, localVerText) {
      if (dotEl) dotEl.hidden = !hasUpdate;
      if (verBadgeEl) {
        verBadgeEl.classList.toggle('has-update', Boolean(hasUpdate));
        if (hasUpdate) {
          verBadgeEl.textContent = '有更新';
        } else if (localVerText) {
          verBadgeEl.textContent = fmtVer(localVerText);
        }
      }
    }

    function showUpdateBanner(data) {
      if (!bannerEl || !data || !data.hasUpdate) return;
      const remoteKey = `${data.remote?.version || ''}:${data.remote?.shortSha || data.remote?.commitSha || ''}`;
      if (bannerDismissedForKey === remoteKey) return;
      if (!popoverEl.hidden) return;
      const rVer = fmtVer(data.remote?.displayVersion || data.remote?.version || '');
      if (bannerTitleEl) bannerTitleEl.textContent = `发现新版本 ${rVer}`;
      if (bannerDescEl) bannerDescEl.textContent = '点击左上角「你离开后的世界」查看版本对比并一键更新';
      bannerEl.hidden = false;
    }

    function renderCheckState(data) {
      if (!data) return;
      const local = data.local || {};
      const remote = data.remote || {};
      const hasUpdate = Boolean(data.hasUpdate);
      const localVer = local.displayVersion || local.version || '';
      const remoteVer = remote.displayVersion || remote.version || '';

      setDotVisible(hasUpdate, localVer);
      if (repoEl && (remote.repo || local.repo)) {
        repoEl.textContent = String(remote.repo || local.repo);
      }
      if (localVerEl) localVerEl.textContent = fmtVer(localVer);
      if (localShaEl) localShaEl.textContent = fmtSha(local.shortSha || local.commitSha, local.branch || 'main');
      if (remoteVerEl) remoteVerEl.textContent = remoteVer ? fmtVer(remoteVer) : '未获取';
      if (remoteShaEl) remoteShaEl.textContent = fmtSha(remote.shortSha || remote.commitSha, remote.branch || data.branch || 'main');
      if (remoteCardEl) remoteCardEl.classList.toggle('is-highlight', hasUpdate);

      if (statusPillEl) {
        statusPillEl.classList.remove('is-has-update', 'is-up-to-date');
        if (hasUpdate) {
          statusPillEl.textContent = '发现新版本';
          statusPillEl.classList.add('is-has-update');
        } else {
          statusPillEl.textContent = '已是最新';
          statusPillEl.classList.add('is-up-to-date');
        }
      }

      if (noteEl) {
        const msg = String(remote.commitMessage || '').trim();
        const dt = fmtTime(remote.commitDate);
        if (hasUpdate) {
          noteEl.textContent = msg
            ? `上游最新变更${dt ? `（${dt}）` : ''}：${msg}`
            : '上游仓库已发布新版本，更新将自动备份你的个人配置与角色卡。';
        } else if (msg) {
          noteEl.textContent = `当前已是最新版本 · 上游最近提交${dt ? `（${dt}）` : ''}：${msg}`;
        } else {
          noteEl.textContent = '当前插件代码已与上游仓库保持同步。';
        }
      }

      if (applyBtn) {
        applyBtn.disabled = applying || !hasUpdate;
        applyBtn.textContent = applying ? '正在更新…' : (hasUpdate ? '立即在线更新' : '已是最新版本');
      }
    }

    async function loadLocalVersion() {
      if (typeof globalScope.api !== 'function') return;
      try {
        const res = await globalScope.api('/api/system/version');
        if (res && res.ok && res.local) {
          const ver = res.local.displayVersion || res.local.version || '1.0.0';
          if (verBadgeEl && !verBadgeEl.classList.contains('has-update')) {
            verBadgeEl.textContent = fmtVer(ver);
          }
          if (localVerEl && localVerEl.textContent === '—') localVerEl.textContent = fmtVer(ver);
          if (localShaEl && localShaEl.textContent === '—') {
            localShaEl.textContent = fmtSha(res.local.shortSha || res.local.commitSha, res.local.branch || 'main');
          }
          if (repoEl && res.local.repo) repoEl.textContent = String(res.local.repo);
        }
      } catch {}
    }

    async function runUpdateCheck({ silent = false } = {}) {
      if (checking || applying || typeof globalScope.api !== 'function') return;
      checking = true;
      if (checkBtn) {
        checkBtn.disabled = true;
        checkBtn.textContent = '检查中…';
      }
      if (!silent && statusPillEl) {
        statusPillEl.classList.remove('is-has-update', 'is-up-to-date');
        statusPillEl.textContent = '检查中…';
      }
      try {
        const res = await globalScope.api('/api/system/update-check');
        if (res && res.ok) {
          lastCheckData = res;
          lastCheckedAtMs = Date.now();
          renderCheckState(res);
          if (res.hasUpdate) {
            showUpdateBanner(res);
          }
        } else if (!silent) {
          if (statusPillEl) statusPillEl.textContent = '暂不可达';
          if (noteEl) noteEl.textContent = `检查更新失败：${res?.error || '上游仓库尚未公开或网络暂不可达'}`;
        }
      } catch (err) {
        if (!silent) {
          if (statusPillEl) statusPillEl.textContent = '暂不可达';
          if (noteEl) noteEl.textContent = `检查更新失败：${err?.message || '请确认网络可访问 GitHub 或仓库已公开'}`;
        }
      } finally {
        checking = false;
        if (checkBtn) {
          checkBtn.disabled = false;
          checkBtn.textContent = '检查更新';
        }
      }
    }

    async function runUpdateApply() {
      if (applying || typeof globalScope.api !== 'function') return;
      const remoteVer = fmtVer(lastCheckData?.remote?.displayVersion || lastCheckData?.remote?.version || '');
      const confirmFn = typeof globalScope.uiConfirm === 'function' ? globalScope.uiConfirm : null;
      if (confirmFn) {
        const ok = await confirmFn(`确定将插件在线热更新至上游版本 ${remoteVer}？个人记忆、角色卡与配置将自动备份并完整保留。`);
        if (!ok) return;
      }
      applying = true;
      if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.textContent = '正在更新…';
      }
      if (checkBtn) checkBtn.disabled = true;
      if (statusPillEl) {
        statusPillEl.classList.remove('is-has-update', 'is-up-to-date');
        statusPillEl.textContent = '更新中…';
      }
      if (noteEl) noteEl.textContent = '正在自动备份个人数据并从 GitHub 差量拉取最新代码，请稍候…';
      try {
        const res = await globalScope.api('/api/system/update-apply', 'POST', { restart: true });
        if (!res || !res.ok) {
          throw new Error(res?.error || '热更新失败');
        }
        setDotVisible(false, res.current?.version || '');
        if (statusPillEl) {
          statusPillEl.textContent = '更新完成';
          statusPillEl.classList.add('is-up-to-date');
        }
        if (noteEl) noteEl.textContent = `✅ 已更新至 ${fmtVer(res.current?.version || '')}（#${res.current?.shortSha || ''}），服务正在热重启，稍后自动刷新界面…`;
        if (typeof globalScope.showConsoleToast === 'function') {
          globalScope.showConsoleToast('✅ 插件热更新完成，正在重新连接服务…');
        }
        setTimeout(() => {
          try { globalScope.location.reload(); } catch {}
        }, 3200);
      } catch (err) {
        if (statusPillEl) statusPillEl.textContent = '更新失败';
        if (noteEl) noteEl.textContent = `❌ 热更新失败：${err?.message || err}`;
        if (applyBtn) {
          applyBtn.disabled = false;
          applyBtn.textContent = '重试更新';
        }
      } finally {
        applying = false;
        if (checkBtn) checkBtn.disabled = false;
      }
    }

    triggerBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setPopoverOpen(popoverEl.hidden);
    });
    if (closeBtn) closeBtn.addEventListener('click', () => setPopoverOpen(false));
    if (checkBtn) checkBtn.addEventListener('click', () => void runUpdateCheck({ silent: false }));
    if (applyBtn) applyBtn.addEventListener('click', () => void runUpdateApply());

    if (bannerOpenBtn) {
      bannerOpenBtn.addEventListener('click', () => {
        if (bannerEl) bannerEl.hidden = true;
        setPopoverOpen(true);
      });
    }
    if (bannerCloseBtn) {
      bannerCloseBtn.addEventListener('click', () => {
        if (lastCheckData?.remote) {
          bannerDismissedForKey = `${lastCheckData.remote.version || ''}:${lastCheckData.remote.shortSha || lastCheckData.remote.commitSha || ''}`;
        }
        if (bannerEl) bannerEl.hidden = true;
      });
    }

    document.addEventListener('click', (ev) => {
      if (popoverEl.hidden) return;
      if (popoverEl.contains(ev.target) || triggerBtn.contains(ev.target)) return;
      setPopoverOpen(false);
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !popoverEl.hidden) {
        setPopoverOpen(false);
      }
    });
    window.addEventListener('resize', positionPopover);

    // One-click copy for community chips (topbar, update card, page footer)
    async function copyCommunityText(btn) {
      const text = String(btn.getAttribute('data-copy-text') || '').trim();
      const label = String(btn.getAttribute('data-copy-label') || '内容').trim();
      if (!text) return;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {}
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      if (copied) {
        btn.classList.add('is-copied');
        clearTimeout(btn._copyResetTimer);
        btn._copyResetTimer = setTimeout(() => btn.classList.remove('is-copied'), 1200);
        if (typeof globalScope.showConsoleToast === 'function') {
          globalScope.showConsoleToast(`已复制${label}：${text}`);
        }
      }
    }
    document.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('[data-copy-text]') : null;
      if (!btn) return;
      ev.preventDefault();
      void copyCommunityText(btn);
    });

    // Boot: load local version immediately, then run silent upstream check
    void loadLocalVersion();
    setTimeout(() => {
      void runUpdateCheck({ silent: true });
    }, 2200);

    AYL.exportGlobal({
      openBrandUpdatePopover: () => setPopoverOpen(true),
      checkBrandUpdate: (opts) => runUpdateCheck(opts),
    }, 'brand-updater');
  };
  if (globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('brand-updater', __run);
  } else {
    __run({ exportGlobal: function () {} });
  }
})(window);
