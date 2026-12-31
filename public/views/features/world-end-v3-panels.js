/**
 * 「世界的尽头 v3.0」Tab 02 三轨分舱渲染与交互控制器 (public/views/features/world-end-v3-panels.js)
 *
 * 独立模块化拆分，保持 world-end.js 远低于单文件行数上限：
 * - 左侧折叠式「低频性格底色重铸」控制卡（进度条、启动/QQ冷启动/暂停/断点续传 + 自动轮询）
 * - 左侧 7天/3天 定时底色对比周期切换（日常汇总统一由顶栏「立即全景蒸馏」触发）
 * - 右侧三轨一级分舱：一次性底色锚点 (含 L2 情绪-文字微表情双栏解码卡) | 长期动态 (待办 + SVG心情轨迹) | 底色对比体检报告
 */
(function initWorldEndV3Panels(globalScope) {
  'use strict';

  const __run = function (AYL) {
    let activeTrack = 'anchor'; // anchor | rolling | drift
    let pollTimer = 0;
    let bound = false;
    let onRefreshRequest = null;

    function safeEsc(s) {
      if (typeof globalScope.esc === 'function') return globalScope.esc(s);
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function toast(msg) {
      if (typeof globalScope.showConsoleToast === 'function') globalScope.showConsoleToast(msg);
    }

    function setTrack(track) {
      const valid = ['anchor', 'rolling', 'drift'];
      activeTrack = valid.includes(track) ? track : 'anchor';
      document.querySelectorAll('#weTrackTabs [data-we-track]').forEach((b) => {
        const on = b.dataset.weTrack === activeTrack;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      });
      const map = {
        anchor: 'weTrackPaneAnchor',
        rolling: 'weTrackPaneRolling',
        drift: 'weTrackPaneDrift',
      };
      Object.entries(map).forEach(([k, id]) => {
        const el = document.getElementById(id);
        if (el) el.hidden = k !== activeTrack;
      });
    }

    function syncJobPolling(job) {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = 0;
      }
      if (job && job.status === 'running') {
        pollTimer = setInterval(async () => {
          if (document.hidden) return;
          try {
            const r = await globalScope.api('/api/world-end/anchor-distill/status');
            if (r?.ok) {
              renderAnchorJobBox(r.job);
              if (!r.job || r.job.status !== 'running') {
                clearInterval(pollTimer);
                pollTimer = 0;
                onRefreshRequest?.();
              }
            }
          } catch {}
        }, 2800);
      }
    }

    function renderAnchorJobBox(job) {
      const box = document.getElementById('weAnchorJobMeta');
      const fill = document.getElementById('weAnchorJobFill');
      const pauseBtn = document.getElementById('weAnchorPauseBtn');
      const resumeBtn = document.getElementById('weAnchorResumeBtn');
      const detailsEl = document.getElementById('weAnchorRebuildDetails');
      if (!box) return;
      if (!job) {
        box.textContent = '仅在首次导入多份历史微信/X Archive 或想重铸长久性格底色时点一次，平时无需操作。';
        if (fill) fill.style.transform = 'scaleX(0)';
        if (pauseBtn) pauseBtn.hidden = true;
        if (resumeBtn) resumeBtn.hidden = true;
        return;
      }
      if (detailsEl && (job.status === 'running' || job.status === 'paused' || job.status === 'failed')) {
        detailsEl.open = true;
      }
      const total = Math.max(1, Number(job.totalBatches) || 1);
      const done = Math.min(total, Number(job.doneBatches) || 0);
      const ratio = job.status === 'completed' ? 1 : (done / total);
      const stLabel = {
        queued: '排队中',
        running: '深潜运行中',
        paused: '已暂停 (可续传)',
        completed: '已完成',
        failed: '异常中断 (可续传)',
      }[job.status] || job.status;
      box.textContent = `${stLabel} · 批次 ${done}/${total} · 消费 ${job.processedMsgs ?? 0} 条 · 产出 ${job.producedItems ?? 0} 项${job.lastError ? ` · ${job.lastError}` : ''}`;
      if (fill) fill.style.transform = `scaleX(${Math.max(0.02, Math.min(1, ratio)).toFixed(3)})`;
      if (pauseBtn) pauseBtn.hidden = job.status !== 'running';
      if (resumeBtn) resumeBtn.hidden = !(job.status === 'paused' || job.status === 'failed');
    }

    function renderDriftCycleButtons(days) {
      const cur = Number(days) === 3 ? 3 : 7;
      document.querySelectorAll('#weDriftCycleSeg [data-we-drift-days]').forEach((b) => {
        b.classList.toggle('is-active', Number(b.dataset.weDriftDays) === cur);
      });
    }

    function renderDecoders(decoders) {
      const box = document.getElementById('weDecodersBox');
      if (!box) return;
      const list = Array.isArray(decoders) ? decoders : [];
      if (!list.length) {
        box.innerHTML = '<div class="we-meta-row">尚无 L2 情绪-文字微表情密码；运行一次「一次性底色深潜」后，系统会在此产出主人各情绪下的文字密码与安抚配方供你审阅。</div>';
        return;
      }
      box.innerHTML = list.map((d) => {
        const isPending = d.state === 'PENDING_OWNER_APPROVAL';
        const isVerified = d.state === 'VERIFIED';
        const cues = (d.textMicroCues || []).map((c) => `<span class="we-scope-pill we-mono">${safeEsc(c)}</span>`).join('');
        const abs = (d.absenceCues || []).map((c) => `<span class="we-scope-pill we-mono">缺:${safeEsc(c)}</span>`).join('');
        const quotes = (d.evidenceQuotes || []).slice(0, 2).map((q) => `“${safeEsc(q)}”`).join(' / ');
        return `<div class="we-decoder-card${isPending ? ' is-pending' : ''}" data-dec-id="${safeEsc(d.id)}">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><span class="we-badge ${isVerified ? 'is-emerald' : 'is-violet'}">L2 · ${safeEsc(d.moodLabel || d.moodState)}</span>`
          + `<span class="we-scope-pill we-mono">×${safeEsc(d.crossSourceCnt ?? 1)} 源 · ${safeEsc(d.relationLabel || d.relationScope)}</span>`
          + `<span class="we-mono we-muted">${isVerified ? '已编入 0-Token 雷达' : '待主人确认'}</span></div>`
          + `<div class="we-item-actions">`
          + (!isVerified ? `<button type="button" class="we-btn-primary we-btn-sm" data-dec-act="approve">确认编入雷达</button>` : '')
          + `<button type="button" class="we-btn-sm is-danger" data-dec-act="delete">移除</button>`
          + `</div></div>`
          + `<div class="we-decoder-cols">`
          + `<div><div class="we-decoder-lbl">文字微线索 &amp; 习惯缺席</div><div class="we-cue-wrap">${cues || '<span class="we-muted">无</span>'}${abs}</div></div>`
          + `<div><div class="we-decoder-lbl">安抚配方 vs 绝对忌讳</div>`
          + `<div class="we-decoder-text"><span class="we-accent-emerald">宜：</span>${safeEsc(d.effectiveSoothe || '—')}</div>`
          + `<div class="we-decoder-text"><span class="we-accent-amber">忌：</span>${safeEsc(d.avoidActions || '—')}</div></div>`
          + `</div>`
          + (quotes ? `<div class="we-meta-row we-mono">原话佐证：${quotes}</div>` : '')
          + `</div>`;
      }).join('');
    }

    function renderTodos(todos) {
      const box = document.getElementById('weTodosList');
      if (!box) return;
      const list = Array.isArray(todos) ? todos : [];
      if (!list.length) {
        box.innerHTML = '<div class="we-item-card"><p class="we-item-body">当前暂无提取到的近期待办或挂念事项；可在上方手动添加，或点击顶栏唯一的「立即全景蒸馏」自动汇总今日全源动态。</p></div>';
        return;
      }
      box.innerHTML = list.map((t) => {
        const done = t.status === 'done';
        const pCls = t.priority === 'high' ? 'is-amber' : (t.priority === 'low' ? 'is-cyan' : 'is-emerald');
        return `<div class="we-todo-row${done ? ' is-done' : ''}" data-todo-id="${safeEsc(t.id)}">`
          + `<button type="button" class="we-todo-chk" data-todo-act="toggle" aria-label="切换完成状态" title="${done ? '标为未完成' : '标为已完成'}">${done ? '✓' : ''}</button>`
          + `<div class="we-todo-body">`
          + `<div class="we-todo-top"><strong>${safeEsc(t.title)}</strong>`
          + `<span class="we-badge ${pCls}">${safeEsc(t.priority)}</span>`
          + `<span class="we-scope-pill we-mono">${safeEsc(t.sourceChannel || 'qq_owner')}</span></div>`
          + (t.detail ? `<div class="we-meta-row">${safeEsc(t.detail)}</div>` : '')
          + `</div>`
          + `<button type="button" class="we-btn-sm is-danger" data-todo-act="delete">删</button>`
          + `</div>`;
      }).join('');
    }

    function buildMoodSvg(entries) {
      const ordered = (Array.isArray(entries) ? entries : []).slice(0, 14).reverse();
      if (ordered.length < 2) {
        return '<div class="we-meta-row">积累满 2 个生物日心情日志后，此处自动绘制效价 / 精力双折线轨迹。</div>';
      }
      const w = 520;
      const h = 76;
      const pad = 10;
      const stepX = (w - pad * 2) / Math.max(1, ordered.length - 1);
      const valPts = ordered.map((e, i) => {
        const x = pad + i * stepX;
        const y = pad + ((1 - Math.max(-1, Math.min(1, Number(e.moodValence) || 0))) / 2) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      const engPts = ordered.map((e, i) => {
        const x = pad + i * stepX;
        const y = pad + (1 - Math.max(0, Math.min(1, Number(e.energyLevel) || 0.5))) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      return `<svg class="we-mood-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="近期心情效价与精力曲线">`
        + `<line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 3"/>`
        + `<polyline fill="none" stroke="#2dd4bf" stroke-width="1.8" points="${valPts}"/>`
        + `<polyline fill="none" stroke="#818cf8" stroke-width="1.5" stroke-dasharray="4 3" points="${engPts}"/>`
        + `</svg>`
        + `<div class="we-mood-legend we-mono"><span><i style="background:#2dd4bf"></i>情绪效价 (-1~+1)</span><span><i style="background:#818cf8"></i>精力水平 (0~1)</span><span>近 ${ordered.length} 生物日</span></div>`;
    }

    function renderMoodJournal(entries) {
      const chartBox = document.getElementById('weMoodChartBox');
      const listBox = document.getElementById('weMoodList');
      if (chartBox) chartBox.innerHTML = buildMoodSvg(entries);
      if (!listBox) return;
      const list = Array.isArray(entries) ? entries : [];
      if (!list.length) {
        listBox.innerHTML = '<div class="we-item-card"><p class="we-item-body">暂无生物日心情日志；每日全景蒸馏会在作息谷底或手动点击顶栏「立即全景蒸馏」时自动沉淀当日心情走势。</p></div>';
        return;
      }
      listBox.innerHTML = list.slice(0, 14).map((m) => {
        const triggers = (m.keyTriggers || []).map((k) => `<span class="we-scope-pill">${safeEsc(k)}</span>`).join('');
        return `<div class="we-item-card">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><span class="we-mono">${safeEsc(m.bioDayKey)}</span>`
          + `<span class="we-badge is-cyan">${safeEsc(m.dominantMood)}</span>`
          + `<span class="we-mono we-muted">效价 ${Number(m.moodValence || 0).toFixed(2)} · 精力 ${Math.round((Number(m.energyLevel) || 0.5) * 100)}%</span></div>`
          + `<div class="we-cue-wrap">${triggers}</div></div>`
          + `<p class="we-item-body">${safeEsc(m.summaryText || '（仅记录当日 0-Token 说话与行为快照）')}</p>`
          + `</div>`;
      }).join('');
    }

    function renderDriftReports(reports) {
      const box = document.getElementById('weDriftReportsBox');
      if (!box) return;
      const list = Array.isArray(reports) ? reports : [];
      if (!list.length) {
        box.innerHTML = '<div class="we-item-card"><p class="we-item-body">暂无 3 天 / 7 天底色对比体检报告；每日全景蒸馏会在到期时自动对比，也可点右上方「强制立即对比一次」（单次偏移绝不修改底色）。</p></div>';
        return;
      }
      const statusMap = {
        aligned: { label: '与底色一致 (ALIGNED)', cls: 'is-emerald' },
        short_term_shift: { label: '短期状态偏移 · 不改底色', cls: 'is-amber' },
        evolution_candidate: { label: '发现持续演化候选', cls: 'is-violet' },
      };
      const fmtApps = (arr) => (Array.isArray(arr) && arr.length ? arr.slice(0, 4).map((x) => `${x.app} ${x.minutes}m`).join(' · ') : '—');
      box.innerHTML = list.map((r) => {
        const st = statusMap[r.overallStatus] || { label: r.overallStatus, cls: 'is-cyan' };
        const sd = r.speechDiff || {};
        const deltaSign = Number(sd.turnLengthDeltaPct) > 0 ? '+' : '';
        const topAppsLine = (sd.mobileTopAppsMin?.length || sd.pcTopAppsMin?.length)
          ? `<div class="we-meta-row we-mono">常用 App：手机(${safeEsc(fmtApps(sd.mobileTopAppsMin))}) ｜ 电脑(${safeEsc(fmtApps(sd.pcTopAppsMin))})</div>`
          : '';
        return `<div class="we-item-card${r.overallStatus !== 'aligned' ? ' is-pending' : ''}">`
          + `<div class="we-item-head">`
          + `<div class="we-item-title"><span class="we-badge ${st.cls}">${st.label}</span>`
          + `<span class="we-scope-pill we-mono">${safeEsc(r.intervalDays)}天周期 · ${safeEsc(r.windowStartDay)} ~ ${safeEsc(r.windowEndDay)}</span>`
          + `<span class="we-mono we-muted">连续偏离计数 ${safeEsc(r.consecutiveStreak ?? 0)}</span></div></div>`
          + `<div class="we-drift-grid we-mono">`
          + `<div><span>中位字数</span><b>${safeEsc(sd.recentTurnP50 ?? '—')} / 锚 ${safeEsc(sd.baseTurnP50 ?? '—')} (${deltaSign}${safeEsc(sd.turnLengthDeltaPct ?? 0)}%)</b></div>`
          + `<div><span>连发气泡</span><b>${safeEsc(sd.recentBurstAvg ?? '—')} / 锚 ${safeEsc(sd.baseBurstAvg ?? '—')}</b></div>`
          + `<div><span>均情绪效价</span><b>${Number(sd.recentAvgValence || 0).toFixed(2)}</b></div>`
          + `<div><span>工作 / 娱乐</span><b>${safeEsc(sd.workMin ?? 0)}m / ${safeEsc(sd.entertainmentMin ?? 0)}m</b></div>`
          + `</div>`
          + topAppsLine
          + (r.moodTrendSummary ? `<p class="we-item-body">${safeEsc(r.moodTrendSummary)}</p>` : '')
          + (r.liveShiftHint ? `<div class="we-privacy-box"><strong>ZONE D 短期体感软提示（绝不覆写底色）</strong><p>${safeEsc(r.liveShiftHint)}</p></div>` : '')
          + ((r.evolutionCandidates || []).length ? `<div class="we-meta-row we-accent-violet">已产出 ${r.evolutionCandidates.length} 条底色演化提案，请切回「一次性底色锚点 → 待你确认」拍板。</div>` : '')
          + `</div>`;
      }).join('');
    }

    function render(worldEndData, { onRefresh } = {}) {
      if (typeof onRefresh === 'function') onRefreshRequest = onRefresh;
      const d = worldEndData || {};
      renderAnchorJobBox(d.anchorJob || null);
      syncJobPolling(d.anchorJob || null);
      renderDriftCycleButtons(d.config?.driftCompareIntervalDays ?? 7);
      renderDecoders(d.decoders || []);
      renderTodos(d.todos || []);
      renderMoodJournal(d.moodJournal || []);
      renderDriftReports(d.driftReports || []);
    }

    function bindEvents() {
      if (bound) return;
      bound = true;

      document.getElementById('weTrackTabs')?.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-we-track]');
        if (btn) setTrack(btn.dataset.weTrack);
      });

      document.getElementById('weDriftCycleSeg')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-we-drift-days]');
        if (!btn) return;
        const days = Number(btn.dataset.weDriftDays) === 3 ? 3 : 7;
        renderDriftCycleButtons(days);
        const r = await globalScope.api('/api/world-end/config', {
          method: 'POST',
          body: JSON.stringify({ driftCompareIntervalDays: days }),
        }).catch(() => null);
        if (r?.ok) toast(`定时底色对比周期已切为 ${days} 天`);
      });

      document.getElementById('weAnchorStartBtn')?.addEventListener('click', async () => {
        const r = await globalScope.api('/api/world-end/anchor-distill/start', {
          method: 'POST',
          body: JSON.stringify({ useQqColdStart: false }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        toast(r?.ok ? '已启动一次性底色深潜（后台串行断点续传）' : (r?.error || '启动失败'));
        if (r?.job) { renderAnchorJobBox(r.job); syncJobPolling(r.job); }
      });

      document.getElementById('weAnchorColdStartBtn')?.addEventListener('click', async () => {
        const r = await globalScope.api('/api/world-end/anchor-distill/start', {
          method: 'POST',
          body: JSON.stringify({ useQqColdStart: true }),
        }).catch((e) => ({ ok: false, error: e?.message }));
        toast(r?.ok ? '已启动 QQ 历史一次性底色冷启动' : (r?.error || '冷启动失败'));
        if (r?.job) { renderAnchorJobBox(r.job); syncJobPolling(r.job); }
      });

      document.getElementById('weAnchorPauseBtn')?.addEventListener('click', async () => {
        const r = await globalScope.api('/api/world-end/anchor-distill/pause', { method: 'POST', body: '{}' }).catch(() => null);
        toast(r?.ok ? '已请求安全暂停（本批完成后落盘）' : (r?.error || '暂停失败'));
        if (r?.job) renderAnchorJobBox(r.job);
      });

      document.getElementById('weAnchorResumeBtn')?.addEventListener('click', async () => {
        const r = await globalScope.api('/api/world-end/anchor-distill/resume', { method: 'POST', body: '{}' }).catch(() => null);
        toast(r?.ok ? '已断点续传恢复底色深潜' : (r?.error || '恢复失败'));
        if (r?.job) { renderAnchorJobBox(r.job); syncJobPolling(r.job); }
      });

      document.getElementById('weRunDriftNowBtn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const r = await globalScope.api('/api/world-end/drift-compare/run', { method: 'POST', body: '{}' });
          toast(r?.ok ? `底色对比体检完成：${r.report?.overallStatus || 'ok'}` : (r?.error || '体检失败'));
          setTrack('drift');
          onRefreshRequest?.();
        } finally { btn.disabled = false; }
      });

      document.getElementById('weDecodersBox')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-dec-act]');
        const card = btn?.closest?.('[data-dec-id]');
        const id = card?.dataset?.decId;
        if (!btn || !id) return;
        if (btn.dataset.decAct === 'approve') {
          const r = await globalScope.api(`/api/world-end/decoders/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ approve: true }),
          }).catch(() => null);
          if (r?.ok) { toast('已确认并编译入 0-Token 私人雷达'); onRefreshRequest?.(); }
        } else if (btn.dataset.decAct === 'delete') {
          await globalScope.api(`/api/world-end/decoders/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' }).catch(() => null);
          toast('已移除该情绪解码规则');
          onRefreshRequest?.();
        }
      });

      document.getElementById('weTodoAddBtn')?.addEventListener('click', async () => {
        const titleEl = document.getElementById('weTodoAddTitle');
        const prioEl = document.getElementById('weTodoAddPrio');
        const title = String(titleEl?.value || '').trim();
        if (!title) return;
        const r = await globalScope.api('/api/world-end/todos', {
          method: 'POST',
          body: JSON.stringify({ title, priority: prioEl?.value || 'normal', sourceChannel: 'manual' }),
        }).catch(() => null);
        if (r?.ok) {
          if (titleEl) titleEl.value = '';
          toast('已记录近期待办');
          onRefreshRequest?.();
        }
      });

      document.getElementById('weTodosList')?.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-todo-act]');
        const row = btn?.closest?.('[data-todo-id]');
        const id = row?.dataset?.todoId;
        if (!btn || !id) return;
        if (btn.dataset.todoAct === 'toggle') {
          const nextStatus = row.classList.contains('is-done') ? 'open' : 'done';
          await globalScope.api(`/api/world-end/todos/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus }),
          }).catch(() => null);
          onRefreshRequest?.();
        } else if (btn.dataset.todoAct === 'delete') {
          await globalScope.api(`/api/world-end/todos/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' }).catch(() => null);
          onRefreshRequest?.();
        }
      });
    }

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
      else bindEvents();
    }

    const __pub = { render, setTrack };
    if (AYL) AYL.exportGlobal({ WorldEndV3Panels: __pub }, 'world-end-v3-panels');
    else if (globalScope) globalScope.WorldEndV3Panels = __pub;
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('world-end-v3-panels', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
