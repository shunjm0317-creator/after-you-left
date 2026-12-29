/**
 * Tessera Daylight 零依赖纯 CSS/SVG 微图表工具 (public/views/tessera-charts.js)
 *
 * 严格遵循零构建与 XSS 安全原则（所有文案均转义或走 textContent）。
 */
(function initView_tessera_charts(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const TONE_MAP = {
      blue: 'var(--tone-blue, #3B82F6)',
      green: 'var(--tone-green, #22C55E)',
      amber: 'var(--tone-amber, #F59E0B)',
      purple: 'var(--tone-purple, #8B5CF6)',
      red: 'var(--tone-red, #EF4444)',
      dark: 'var(--text-primary, #111827)',
      muted: 'var(--border-strong, #D0D5DD)',
      neutral: 'var(--tone-neutral, #6B7280)',
    };

    const TONE_CLASS_MAP = {
      blue: 'is-blue',
      green: 'is-green',
      amber: 'is-amber',
      purple: 'is-purple',
      red: 'is-red',
      dark: 'is-dark',
      muted: 'is-muted',
      neutral: 'is-neutral',
    };

    function escapeHtml(raw) {
      return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function clampPct(val) {
      const n = Number(val);
      if (!Number.isFinite(n)) return 0;
      return Math.max(0, Math.min(100, n));
    }

    function resolveToneColor(tone) {
      return TONE_MAP[tone] || TONE_MAP.blue;
    }

    function resolveToneClass(tone) {
      return TONE_CLASS_MAP[tone] || 'is-blue';
    }

    /**
     * 渲染带进度弧的环形微状态徽章 HTML 字符串（38px Studio Daylight 标准）
     */
    function renderRingBadge({ value = '0', percent = 0, tone = 'blue', size = 38, dashed = false } = {}) {
      const px = Math.max(24, Math.min(64, Math.round(Number(size) || 38)));
      const stroke = 3.2;
      const r = (px - stroke) / 2;
      const c = 2 * Math.PI * r;
      const pct = clampPct(percent);
      const offset = c * (1 - pct / 100);
      const color = resolveToneColor(tone);
      const dashAttr = dashed ? ' stroke-dasharray="3 2.5"' : '';
      const valText = escapeHtml(value);
      return (
        `<span class="ts-ring-badge" style="width:${px}px;height:${px}px" aria-hidden="true">`
        + `<svg viewBox="0 0 ${px} ${px}" width="${px}" height="${px}" fill="none">`
        + `<circle cx="${px / 2}" cy="${px / 2}" r="${r.toFixed(2)}" stroke="var(--ln-border-default, #EBEEF3)" stroke-width="${stroke}"${dashAttr}/>`
        + (pct > 0
          ? `<circle cx="${px / 2}" cy="${px / 2}" r="${r.toFixed(2)}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"/>`
          : '')
        + `</svg>`
        + `<span class="ts-ring-val">${valText}</span>`
        + `</span>`
      );
    }

    /**
     * 渲染 Bencho 极简迷你折线面积图 SVG（74×28）
     */
    let sparkUidSeq = 0;
    function renderSparklineSvg(values, color = '#3B82F6') {
      const arr = Array.isArray(values) && values.length >= 2
        ? values.map((v) => Math.max(0, Number(v) || 0))
        : [14, 18, 16, 22, 20, 26, 28];
      const maxV = Math.max(...arr, 1);
      const minV = Math.min(...arr, 0);
      const span = Math.max(maxV - minV, 1);
      const w = 74;
      const h = 28;
      const pts = arr.map((v, i) => {
        const x = (i / (arr.length - 1)) * w;
        const norm = (v - minV) / span;
        const y = 23 - norm * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      sparkUidSeq += 1;
      const gid = `tsSparkG_${sparkUidSeq}`;
      const safeCol = escapeHtml(color);
      return (
        `<svg class="ts-kpi-spark" viewBox="0 0 74 28" aria-hidden="true">`
        + `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">`
        + `<stop offset="0%" stop-color="${safeCol}" stop-opacity="0.24"/>`
        + `<stop offset="100%" stop-color="${safeCol}" stop-opacity="0"/>`
        + `</linearGradient></defs>`
        + `<polygon points="0,28 ${pts} 74,28" fill="url(#${gid})"/>`
        + `<polyline points="${pts}" fill="none" stroke="${safeCol}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
        + `</svg>`
      );
    }

    /**
     * 渲染水平分段容量条到指定容器 DOM
     */
    function renderCapacityBar(el, { headline = '0', unit = '', subtitle = '', segments = [] } = {}) {
      if (!el) return;
      const list = Array.isArray(segments) ? segments : [];
      const vals = list.map((s) => Math.max(0, Number(s && s.value) || 0));
      const total = vals.reduce((acc, v) => acc + v, 0);
      const safeTotal = total > 0 ? total : 1;

      // Largest-remainder rounding so non-empty segment percentages always sum to 100%
      let pcts = vals.map(() => 0);
      if (total > 0) {
        const exact = vals.map((v) => (v / total) * 100);
        const floors = exact.map((e) => Math.floor(e));
        let rem = 100 - floors.reduce((a, b) => a + b, 0);
        const order = exact
          .map((e, i) => ({ i, frac: e - floors[i] }))
          .sort((a, b) => b.frac - a.frac);
        pcts = floors.slice();
        for (let k = 0; k < order.length && rem > 0; k += 1) {
          pcts[order[k].i] += 1;
          rem -= 1;
        }
      }

      const markersHtml = list.map((seg, idx) => {
        const val = vals[idx];
        const pct = pcts[idx];
        const grow = Math.max(val, safeTotal * 0.22);
        return (
          `<div class="ts-cap-marker" style="flex:${grow.toFixed(2)} 1 0">`
          + `<strong>${pct}%</strong>`
          + `<span>${escapeHtml(seg && seg.label)}</span>`
          + `</div>`
        );
      }).join('');

      const barHtml = list.map((seg) => {
        const val = Math.max(0, Number(seg && seg.value) || 0);
        if (val <= 0 && total > 0) return '';
        const grow = total > 0 ? val : 1;
        const cls = resolveToneClass(seg && seg.tone);
        const title = `${seg && seg.label ? seg.label : ''}: ${val}`;
        return `<span class="ts-cap-seg ${cls}" style="flex:${grow.toFixed(2)} 1 0" title="${escapeHtml(title)}"></span>`;
      }).join('');

      const legendHtml = list.map((seg) => {
        const color = resolveToneColor(seg && seg.tone);
        const valText = seg && seg.display !== undefined ? seg.display : (seg && seg.value !== undefined ? seg.value : '');
        return (
          `<span class="ts-cap-legend-item">`
          + `<span class="ts-cap-dot" style="background:${color}"></span>`
          + `<span>${escapeHtml(seg && seg.label)}</span>`
          + (valText !== '' ? `<strong style="color:var(--text-primary);font-variant-numeric:tabular-nums">${escapeHtml(valText)}</strong>` : '')
          + `</span>`
        );
      }).join('');

      el.innerHTML = (
        `<div class="ts-cap-headline">`
        + `<span class="ts-cap-num">${escapeHtml(headline)}</span>`
        + (unit ? `<span class="ts-cap-unit">${escapeHtml(unit)}</span>` : '')
        + (subtitle ? `<span class="ts-section-meta" style="margin-left:auto">${escapeHtml(subtitle)}</span>` : '')
        + `</div>`
        + `<div class="ts-cap-markers">${markersHtml}</div>`
        + `<div class="ts-cap-bar" role="img" aria-label="${escapeHtml(headline + ' ' + unit)}">${barHtml}</div>`
        + `<div class="ts-cap-legend">${legendHtml}</div>`
      );
    }

    /**
     * 渲染斜纹底槽柱状图到指定容器 DOM（支持全柱悬浮数值胶囊）
     */
    function renderStripedBarChart(el, { title = '', subtitle = '', meta = '', targetPct = null, targetLabel = '', bars = [], showAllTooltips = true } = {}) {
      if (!el) return;
      const list = Array.isArray(bars) ? bars : [];
      const hasTarget = Number.isFinite(Number(targetPct));
      const clampedTarget = hasTarget ? clampPct(targetPct) : 0;

      const headHtml = (title || meta)
        ? (
          `<div class="ts-section-head" style="margin-bottom:8px">`
          + `<div>`
          + (title ? `<h3 class="ts-section-title">${escapeHtml(title)}</h3>` : '')
          + (subtitle ? `<div class="ts-act-meta">${escapeHtml(subtitle)}</div>` : '')
          + `</div>`
          + (meta ? `<span class="ts-section-meta">${escapeHtml(meta)}</span>` : '')
          + `</div>`
        )
        : '';

      const targetFrac = 1 - (clampedTarget / 100);
      const targetHtml = hasTarget
        ? (
          `<div class="ts-target-line" style="top:calc(26px + (100% - 48px) * ${targetFrac.toFixed(4)})">`
          + (targetLabel ? `<span class="ts-target-tag">${escapeHtml(targetLabel)}</span>` : '')
          + `</div>`
        )
        : '';

      const colsHtml = list.map((bar) => {
        const pct = clampPct(bar && bar.percent);
        const cls = resolveToneClass(bar && bar.tone);
        const tipText = bar && (bar.tooltip !== undefined ? bar.tooltip : `${Math.round(pct)}%`);
        const showTip = Boolean(showAllTooltips || (bar && bar.highlight));
        const ariaText = `${bar && bar.label ? bar.label : ''}: ${tipText}`;
        return (
          `<div class="ts-striped-col" title="${escapeHtml(ariaText)}">`
          + `<div class="ts-striped-track">`
          + `<div class="ts-striped-fill ${cls}" style="height:${Math.max(pct > 0 ? 12 : 6, pct).toFixed(1)}%">`
          + (showTip ? `<span class="ts-striped-tooltip">${escapeHtml(tipText)}</span>` : '')
          + `</div>`
          + `</div>`
          + `<span class="ts-striped-label">${escapeHtml(bar && bar.label)}</span>`
          + `</div>`
        );
      }).join('');

      el.innerHTML = `${headHtml}<div class="ts-striped-chart" role="img" aria-label="${escapeHtml(title || '趋势柱状图')}">${targetHtml}${colsHtml}</div>`;
    }

    /**
     * 渲染带 6px 圆点的柔和状态胶囊 HTML 字符串
     */
    function renderStatusPill({ label = '', tone = 'neutral' } = {}) {
      const cls = resolveToneClass(tone);
      return `<span class="ts-pill ${cls}"><span class="ts-pill-dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span></span>`;
    }

    const TesseraCharts = Object.freeze({
      renderRingBadge,
      renderSparklineSvg,
      renderCapacityBar,
      renderStripedBarChart,
      renderStatusPill,
      escapeHtml,
    });

    const __pub = { TesseraCharts };
    if (AYL) {
      AYL.exportGlobal(__pub, 'tessera-charts');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('tessera-charts', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
