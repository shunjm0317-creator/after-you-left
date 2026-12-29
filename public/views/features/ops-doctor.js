(function initView_features_ops_doctor(globalScope) {
  const __run = function (AYL) {
let lastDoctorReportCache = null;

function redactDoctorText(raw) {
  return String(raw || '')
    .replace(/\/Users\/[^/\s)]+/g, '~')
    .replace(/\/home\/[^/\s)]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s)]+/g, '~');
}

async function triggerDoctorFix(fixAction, btnEl = null) {
  const orig = btnEl ? btnEl.textContent : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '修复中…';
  }
  try {
    const res = await api('/api/doctor/fix', 'POST', { action: fixAction });
    if (res?.ok) {
      showConsoleToast(`✅ ${res.message || '自愈操作已完成'}`);
      await runConsoleDoctor({ manual: false });
    } else {
      showConsoleToast('❌ 修复失败：' + (res?.error || '未知错误'));
    }
  } catch (err) {
    showConsoleToast('❌ 修复请求失败：' + (err?.message ?? err));
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = orig;
    }
  }
}

async function runConsoleDoctor({ manual = false } = {}) {
  const box = document.getElementById('doctorReportBox');
  const scoreBanner = document.getElementById('doctorScoreBanner');
  const btn = document.getElementById('runDoctorBtn');
  const timeEl = document.getElementById('doctorCheckedAt');
  if (!box) return;
  const origLabel = btn ? btn.textContent : '立即全面体检';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '正在体检…';
  }
  if (manual) {
    box.innerHTML = '<div class="meta">正在逐项检测本机链路、端口冲突、沙箱隔离与客户端 MCP 状态…</div>';
  }
  try {
    const minSpin = manual ? new Promise((resolve) => setTimeout(resolve, 220)) : Promise.resolve();
    const [r] = await Promise.all([api('/api/doctor'), minSpin]);
    if (!r || !Array.isArray(r.checks)) {
      box.innerHTML = `<div class="meta err">体检接口异常：${esc(r?.error || '未知错误')}</div>`;
      if (manual) showConsoleToast('❌ 体检失败：' + (r?.error || '未知错误'));
      return;
    }
    lastDoctorReportCache = r;
    let okCount = 0;
    let warnCount = 0;
    let failCount = 0;
    const isDoctorCheckOk = (st) => st === 'ok' || st === 'pass' || st === 'healthy';
    for (const c of r.checks) {
      if (isDoctorCheckOk(c.status)) okCount += 1;
      else if (c.status === 'warn') warnCount += 1;
      else failCount += 1;
    }
    const score = Number.isFinite(Number(r.score))
      ? Number(r.score)
      : Math.max(0, Math.round(((okCount + warnCount * 0.6) / Math.max(1, r.checks.length)) * 100));

    if (scoreBanner) {
      const scoreCls = failCount > 0 ? 'r' : (warnCount > 0 ? 'b' : 'g');
      const barToneCls = failCount > 0 ? ' is-fail' : (warnCount > 0 ? ' is-warn' : '');
      const healthLabel = failCount > 0 ? '需处理异常' : (warnCount > 0 ? '运行良好（有优化建议）' : '全链路健康');
      const durText = Number.isFinite(Number(r.durationMs)) ? ` · 耗时 ${r.durationMs}ms` : '';
      const nodeLabel = r.nodeVersion ? `Node ${esc(r.nodeVersion)}` : '';
      scoreBanner.hidden = false;
      scoreBanner.innerHTML = `<div class="wake-monitor-top" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">`
        + `<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><strong>健康度评分：<span style="font-size:17px;color:var(--tone-blue-fg,#1D4ED8);font-variant-numeric:tabular-nums">${score} / 100</span></strong>`
        + ((nodeLabel || durText) ? `<span class="meta">${nodeLabel}${esc(durText)}</span>` : '')
        + `</div>`
        + `<div style="display:flex;gap:6px;flex-wrap:wrap">`
        + `<span class="pill ${scoreCls}">${healthLabel}</span>`
        + `<span class="pill g">${okCount} 正常</span>`
        + (warnCount ? `<span class="pill b">${warnCount} 注意</span>` : '')
        + (failCount ? `<span class="pill r">${failCount} 异常</span>` : '')
        + `</div></div>`
        + `<div class="ts-doc-score-bar" role="progressbar" aria-valuenow="${score}" aria-valuemin="0" aria-valuemax="100"><span class="ts-doc-score-fill${barToneCls}" style="width:${Math.max(4, Math.min(100, score))}%"></span></div>`
        + `<div class="meta" style="margin-top:8px">${esc(r.summary || `已完成 ${r.checks.length} 项环境与架构体检`)}</div>`;
    }

    box.innerHTML = r.checks.map((c, idx) => {
      const ok = isDoctorCheckOk(c.status);
      const pillCls = ok ? 'g' : (c.status === 'warn' ? 'b' : 'r');
      const pillText = ok ? '正常' : (c.status === 'warn' ? '注意' : '异常');
      const titleText = c.title || c.name || `检查项 #${idx + 1}`;
      const summaryText = c.detail || c.summary || '';
      const latBadge = Number.isFinite(Number(c.latencyMs)) && Number(c.latencyMs) > 0
        ? `<span class="pill">${Number(c.latencyMs)}ms</span>`
        : '';
      const qa = c.quickAction && typeof c.quickAction === 'object' ? c.quickAction : null;
      let actionHtml = '';
      if (qa && qa.type === 'fix' && qa.fixAction) {
        actionHtml = `<button type="button" class="small primary" data-doc-fix="${esc(qa.fixAction)}">${esc(qa.label || '一键修复')}</button>`;
      } else if (qa && qa.type === 'jump' && qa.page) {
        actionHtml = `<button type="button" class="small" data-doc-jump-page="${esc(qa.page)}" data-doc-jump-target="${esc(qa.target || '')}">${esc(qa.label || '前往设置')}</button>`;
      }
      return `<div class="wake-monitor-item ts-inset-row ts-doc-row">`
        + `<div class="ts-doc-row-copy"><strong>${esc(titleText)}</strong>`
        + `<div class="meta">${esc(summaryText)}</div>`
        + (c.advice ? `<div class="meta" style="color:var(--accent);margin-top:2px">建议：${esc(c.advice)}</div>` : '')
        + `</div>`
        + `<div class="ts-doc-row-actions">${latBadge}${actionHtml}<span class="pill ${pillCls}">${pillText}</span></div>`
        + `</div>`;
    }).join('');

    box.querySelectorAll('[data-doc-fix]').forEach((fixBtn) => {
      fixBtn.addEventListener('click', () => void triggerDoctorFix(fixBtn.dataset.docFix, fixBtn));
    });
    box.querySelectorAll('[data-doc-jump-page]').forEach((jmpBtn) => {
      jmpBtn.addEventListener('click', () => {
        const page = jmpBtn.dataset.docJumpPage;
        const target = jmpBtn.dataset.docJumpTarget;
        if (typeof setConsolePage === 'function' && page) {
          setConsolePage(page, { focus: true });
        }
        if (target) {
          setTimeout(() => {
            document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 80);
        }
      });
    });

    if (timeEl) {
      const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      timeEl.textContent = `更新于 ${nowStr}（${score}分 · ${okCount}/${r.checks.length} 正常）`;
    }
    if (typeof window.staggerRevealCards === 'function') {
      window.staggerRevealCards(box.querySelectorAll('.wake-monitor-item'), { baseDelay: 15, stepMs: 28, maxDelay: 240 });
    }
    if (manual) {
      showConsoleToast(`${failCount ? '⚠️' : '✅'} 体检完成（${score}/100）：${okCount} 正常，${warnCount} 注意，${failCount} 异常`);
    }
  } catch (err) {
    box.innerHTML = `<div class="meta err">体检请求失败：${esc(err?.message ?? err)}</div>`;
    if (manual) showConsoleToast('❌ 体检请求失败：' + (err?.message ?? err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel || '立即全面体检';
    }
  }
}
document.getElementById('runDoctorBtn')?.addEventListener('click', () => void runConsoleDoctor({ manual: true }));
document.getElementById('doctorAutoHealBtn')?.addEventListener('click', function () {
  void triggerDoctorFix('auto_heal', this);
});
document.getElementById('doctorCopyReportBtn')?.addEventListener('click', async () => {
  if (!lastDoctorReportCache || !Array.isArray(lastDoctorReportCache.checks)) {
    await runConsoleDoctor({ manual: false });
  }
  const rep = lastDoctorReportCache;
  if (!rep || !Array.isArray(rep.checks)) {
    showConsoleToast('⚠️ 暂无可复制的体检报告');
    return;
  }
  const lines = [
    `### AGY哈基米 · 环境与架构体检报告 (${rep.score ?? '-'} / 100)`,
    `- 时间：${rep.checkedAt || new Date().toISOString()} · Node ${rep.nodeVersion || ''} · 耗时 ${rep.durationMs ?? 0}ms`,
    `- 结论：${redactDoctorText(rep.summary || '')}`,
    '',
    ...rep.checks.map((c) => {
      const icon = c.status === 'ok' ? '✅' : (c.status === 'warn' ? '⚠️' : '❌');
      const adv = c.advice ? ` （建议：${redactDoctorText(c.advice)}）` : '';
      return `- ${icon} **${c.title || c.name}**：${redactDoctorText(c.detail || c.summary || '')}${adv}`;
    }),
  ];
  if (await copyTextWithFallback(lines.join('\n'))) {
    showConsoleToast('📋 已复制脱敏后的 Markdown 体检报告');
  } else {
    showConsoleToast('⚠️ 面板剪贴板受限，请重试');
  }
});
void runConsoleDoctor({ manual: false });

  const __pub = { redactDoctorText, triggerDoctorFix, runConsoleDoctor };

  if (AYL) {
    AYL.exportGlobal(__pub, 'features/ops-doctor');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/ops-doctor', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
