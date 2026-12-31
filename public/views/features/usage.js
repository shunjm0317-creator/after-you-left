(function initView_usage(globalScope) {
  const __run = function (AYL) {
// ── 消耗走势图（BoardUI Weather-Style 60fps Catmull-Rom 连续曲线 + 弹簧惯性滑动检视） ──
// 零外部图表库依赖（兼容控制台 default-src 'self' CSP 与单文件内联打包），
// 持久化 Canvas 实例在 4 秒后台轮询刷新时不重建节点、不打断用户滑动。
let usageChartHours = 24;
let usageChartMetric = 'cost';
let usageChartData = null;
let usageSelectedDayStr = '';
let usageDailyBillCache = null;
let usageScrubHoverIdx = -1;
let usageScrubPinnedIdx = -1;
let usageScrubRuntime = null;
let usageHeroLastNumeric = null;
let usageHeroLastMetric = '';

const SVG_NS = 'http://www.w3.org/2000/svg';
function usageBucketCachePct(b) {
  const hit = Math.max(0, Number(b?.cacheHit) || 0);
  const miss = Math.max(0, Number(b?.cacheMiss) || 0);
  const write = Math.max(0, Number(b?.cacheWrite) || 0);
  const totIn = hit + miss + write;
  return totIn > 0 ? (hit / totIn) * 100 : 0;
}
function usageBucketValue(b, metric) {
  if (metric === 'tokens') return Number(b?.tokens) || 0;
  if (metric === 'cache') return usageBucketCachePct(b);
  return Number(b?.cost) || 0;
}
function usageMetricLabel(metric) {
  if (metric === 'tokens') return 'Token';
  if (metric === 'cache') return '缓存命中率';
  return '花费';
}
function usageFormatMetricValue(v, metric, sym) {
  if (metric === 'tokens') return `${usageNum(v)} Token`;
  if (metric === 'cache') return `${Number(v || 0).toFixed(1)}%`;
  return usageMoney(v, sym);
}
function usageFormatCompactValue(v, metric, sym) {
  if (metric === 'tokens') return usageNum(v);
  if (metric === 'cache') return `${Math.round(Number(v) || 0)}%`;
  return usageMoney(v, sym);
}
function usageLocalDayKey(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function usageShortDayLabel(dayStr, todayKey) {
  if (dayStr === todayKey) return '今天';
  const parts = String(dayStr || '').split('-').map(Number);
  if (parts.length !== 3) return dayStr;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return weekdays[dt.getDay()] || dayStr.slice(5);
}
function usageBucketClock(ms, bucketMs) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  if (bucketMs >= 24 * 3600 * 1000) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
function usageSlotTickLabel(ms, bucketMs, prevMs) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  if (bucketMs >= 24 * 3600 * 1000) return `${d.getMonth() + 1}/${d.getDate()}`;
  const prevD = prevMs != null ? new Date(prevMs) : null;
  const crossedDay = !prevD || prevD.getDate() !== d.getDate() || prevD.getMonth() !== d.getMonth();
  if (usageSelectedDayStr || usageChartHours <= 24) {
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  return crossedDay ? `${d.getMonth() + 1}/${d.getDate()}` : `${p(d.getHours())}:00`;
}
function usageBucketRangeText(ms, bucketMs) {
  const d0 = new Date(ms);
  const d1 = new Date(ms + (Number(bucketMs) || 1800000));
  const p = (n) => String(n).padStart(2, '0');
  if (bucketMs >= 24 * 3600 * 1000) {
    return `${d0.getMonth() + 1}月${d0.getDate()}日`;
  }
  const sameDay = d0.getDate() === d1.getDate() && d0.getMonth() === d1.getMonth();
  const endStr = sameDay ? `${p(d1.getHours())}:${p(d1.getMinutes())}` : `${d1.getMonth() + 1}/${d1.getDate()} ${p(d1.getHours())}:${p(d1.getMinutes())}`;
  return `${d0.getMonth() + 1}/${d0.getDate()} ${p(d0.getHours())}:${p(d0.getMinutes())} – ${endStr}`;
}
function usageWindowTitle(hours) {
  if (usageSelectedDayStr) return `${usageSelectedDayStr} 全天合计`;
  const h = Number(hours) || 24;
  if (h <= 24) return '过去 24 小时合计';
  if (h <= 72) return '过去 3 天合计';
  if (h <= 168) return '过去 7 天合计';
  return `过去 ${Math.round(h / 24)} 天合计`;
}
function syncUsageLegendDom() {
  const legend = document.getElementById('usageLegend');
  if (!legend) return;
  legend.innerHTML = '<span><i class="off"></i>实时消耗曲线</span><span><i class="cache"></i>已滑过区间高亮</span><span><i class="avg"></i>左右滑动曲线逐时段检视 · 点击锁定</span>';
}

function animateUsageHeroTotal(el, targetVal, metric, sym, shouldRoll) {
  if (!el) return;
  const formatted = usageFormatMetricValue(targetVal, metric, sym);
  if (!shouldRoll || !Number.isFinite(usageHeroLastNumeric) || usageHeroLastMetric !== metric) {
    usageHeroLastNumeric = Number(targetVal) || 0;
    usageHeroLastMetric = metric;
    el.textContent = formatted;
    return;
  }
  const fromVal = usageHeroLastNumeric;
  const toVal = Number(targetVal) || 0;
  usageHeroLastNumeric = toVal;
  usageHeroLastMetric = metric;
  if (Math.abs(toVal - fromVal) < 1e-6 || typeof requestAnimationFrame !== 'function') {
    el.textContent = formatted;
    return;
  }
  const start = performance.now();
  const dur = 300;
  const token = (el.__tsRollToken || 0) + 1;
  el.__tsRollToken = token;
  const step = (now) => {
    if (el.__tsRollToken !== token) return;
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const cur = fromVal + (toVal - fromVal) * eased;
    el.textContent = p >= 1 ? formatted : usageFormatMetricValue(cur, metric, sym);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function drawCanvasRoundRect(ctx, x, y, w, h, r) {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function sampleCatmullRom(vals, u) {
  const len = vals.length;
  if (len === 0) return 0;
  if (len === 1) return vals[0];
  const n = len - 1;
  const clamped = Math.max(0, Math.min(1, u));
  const f = clamped * n;
  const i = Math.min(n - 1, Math.floor(f));
  const t = f - i;
  const p0 = vals[Math.max(0, i - 1)];
  const p1 = vals[i];
  const p2 = vals[Math.min(n, i + 1)];
  const p3 = vals[Math.min(n, i + 2)];
  const t2 = t * t;
  const t3 = t2 * t;
  const raw = 0.5 * (
    (2 * p1)
    + (-p0 + p2) * t
    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
  // Prevent cubic overshoot between steep peaks and troughs so curve stays faithful to real buckets
  const lo = Math.min(p1, p2);
  const hi = Math.max(p1, p2);
  return Math.max(lo, Math.min(hi, raw));
}

function updateUsageHeroTheme(cachePct, totalCost) {
  const hero = document.getElementById('usageCostHero');
  if (!hero) return;
  hero.classList.remove('is-tone-indigo', 'is-tone-teal');
  if (cachePct >= 66) hero.classList.add('is-tone-teal');
  else if (totalCost >= 1.2) hero.classList.add('is-tone-indigo');
}

function syncUsageDaySlider(animate) {
  const wrap = document.getElementById('usageDaysStrip');
  if (!wrap || wrap.hidden) return;
  let slider = wrap.querySelector('.ts-cost-day-slider');
  if (!slider) {
    slider = document.createElement('span');
    slider.className = 'ts-cost-day-slider';
    slider.setAttribute('aria-hidden', 'true');
    wrap.prepend(slider);
  }
  const active = wrap.querySelector('.ts-cost-day-btn.is-active');
  if (!active || active.offsetWidth <= 0) {
    slider.classList.remove('is-visible');
    return;
  }
  slider.classList.toggle('is-animated', Boolean(animate));
  slider.classList.add('is-visible');
  slider.style.width = `${active.offsetWidth}px`;
  slider.style.transform = `translateX(${active.offsetLeft}px)`;
}

function renderUsageDaysStrip(dailyData) {
  const wrap = document.getElementById('usageDaysStrip');
  if (!wrap) return;
  const sym = dailyData?.symbol || usageChartData?.symbol || '¥';
  const rawDays = Array.isArray(dailyData?.days) ? dailyData.days : [];
  const byDay = new Map();
  for (const d of rawDays) {
    if (d && d.day) byDay.set(String(d.day), d);
  }
  const todayMs = Date.now();
  const todayKey = usageLocalDayKey(todayMs);
  const sevenDays = [];
  for (let i = 0; i < 7; i += 1) {
    const key = usageLocalDayKey(todayMs - i * 86400000);
    const rec = byDay.get(key) || null;
    const cost = Number(rec?.estimatedCost) || 0;
    const totTok = (Number(rec?.inputTokens) || 0) + (Number(rec?.cacheReadTokens) || 0) + (Number(rec?.outputTokens) || 0);
    const inAll = (Number(rec?.inputTokens) || 0) + (Number(rec?.cacheReadTokens) || 0) + (Number(rec?.cacheWriteTokens) || 0);
    const hitPct = inAll > 0 ? ((Number(rec?.cacheReadTokens) || 0) / inAll) * 100 : 0;
    sevenDays.push({ key, label: usageShortDayLabel(key, todayKey), cost, totTok, hitPct });
  }

  wrap.hidden = false;
  const html = sevenDays.map((d) => {
    const isActive = usageSelectedDayStr === d.key;
    const tokLabel = d.totTok > 0 ? usageNum(d.totTok) : '0 tok';
    return (
      `<button type="button" class="ts-cost-day-btn${isActive ? ' is-active' : ''}" data-cost-day="${esc(d.key)}" role="tab" aria-selected="${isActive}" title="${esc(d.key)} · 缓存命中 ${d.hitPct.toFixed(0)}%">`
      + `<span class="ts-cost-day-lbl">${esc(d.label)}</span>`
      + `<span class="ts-cost-day-cost">${esc(usageMoney(d.cost, sym))}</span>`
      + `<span class="ts-cost-day-tok">${esc(tokLabel)}</span>`
      + `</button>`
    );
  }).join('');

  if (wrap.dataset.sig !== html) {
    wrap.dataset.sig = html;
    wrap.innerHTML = `<span class="ts-cost-day-slider" aria-hidden="true"></span>${html}`;
    wrap.querySelectorAll('[data-cost-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.costDay || '';
        usageSelectedDayStr = usageSelectedDayStr === picked ? '' : picked;
        usageScrubPinnedIdx = -1;
        usageScrubHoverIdx = -1;
        wrap.querySelectorAll('.ts-cost-day-btn').forEach((b) => {
          const on = b.dataset.costDay === usageSelectedDayStr;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', String(on));
        });
        syncUsageDaySlider(true);
        void refreshUsageChart({ rollHero: true });
      });
    });
    syncUsageDaySlider(false);
  } else {
    wrap.querySelectorAll('.ts-cost-day-btn').forEach((b) => {
      const on = b.dataset.costDay === usageSelectedDayStr;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    syncUsageDaySlider(true);
  }
}

function applyUsageScrubHeader({ rollHero = false } = {}) {
  const rt = usageScrubRuntime;
  if (!rt) return;
  const { series, buckets, values, sym, metric, windowHeadlineVal, avgPerBucket } = rt;
  const eyebrowEl = document.getElementById('usageChartEyebrow');
  const totalEl = document.getElementById('usageChartTotal');
  const hintEl = document.getElementById('usageChartHint');
  const resetBtn = document.getElementById('usageScrubReset');
  const calloutEl = document.getElementById('usageScrubCallout');
  if (calloutEl) calloutEl.hidden = true;

  const activeIdx = usageScrubPinnedIdx >= 0 && usageScrubPinnedIdx < buckets.length
    ? usageScrubPinnedIdx
    : (usageScrubHoverIdx >= 0 && usageScrubHoverIdx < buckets.length ? usageScrubHoverIdx : -1);

  if (resetBtn) resetBtn.hidden = usageScrubPinnedIdx < 0 && !usageSelectedDayStr;

  if (activeIdx < 0 || !buckets.length) {
    if (eyebrowEl) eyebrowEl.textContent = usageWindowTitle(series?.hours || usageChartHours);
    animateUsageHeroTotal(totalEl, windowHeadlineVal, metric, sym, rollHero);
    if (hintEl) {
      if (!buckets.length) {
        hintEl.textContent = '所选时段暂无调用采样';
      } else {
        const bMs = Number(series?.bucketMs) || 1800000;
        const bucketLabel = bMs >= 3600000
          ? (bMs >= 86400000 ? `${Math.round(bMs / 86400000)} 天` : `${Math.round(bMs / 3600000)} 小时`)
          : `${Math.round(bMs / 60000)} 分钟`;
        const busiest = series?.busiest;
        const peakPart = busiest && (metric === 'tokens' ? busiest.tokens > 0 : busiest.cost > 0)
          ? ` · 峰值 ${usageBucketClock(busiest.t, bMs)}（${usageFormatCompactValue(usageBucketValue(busiest, metric), metric, sym)}）`
          : '';
        const avgPart = avgPerBucket > 0
          ? ` · 格均 ${usageFormatCompactValue(avgPerBucket, metric, sym)}`
          : '';
        hintEl.textContent = `每格 ${bucketLabel}${avgPart}${peakPart}${series?.estimated ? ' · 含兜底估算模型' : ''}`;
      }
    }
    return;
  }

  const b = buckets[activeIdx];
  const v = values[activeIdx];
  const rangeStr = usageBucketRangeText(b.t, series?.bucketMs);
  const turnsStr = b.turns > 0 ? `${usageNum(b.turns)} 轮 (${usageNum(b.steps)} 步)` : '无调用';
  if (eyebrowEl) {
    eyebrowEl.textContent = `${rangeStr} · ${turnsStr}${usageScrubPinnedIdx >= 0 ? ' · 已锁定' : ''}`;
  }
  animateUsageHeroTotal(totalEl, v, metric, sym, false);
  const newIn = (Number(b.cacheMiss) || 0) + (Number(b.cacheWrite) || 0);
  const hitIn = Number(b.cacheHit) || 0;
  const outTok = Number(b.output) || 0;
  const sessionNames = Array.isArray(b.keys) && b.keys.length
    ? b.keys.slice(0, 3).map((k) => usageSessionLabel(k)).join('、') + (b.keys.length > 3 ? ` 等${b.keys.length}个` : '')
    : '';
  if (hintEl) {
    const nextHint = (b.tokens > 0 || b.cost > 0)
      ? `输出 ${usageNum(outTok)} · 新输入 ${usageNum(newIn)} · 缓存复用 ${usageNum(hitIn)}${sessionNames ? ' · ' + sessionNames : ''}`
      : '该时段无调用记录';
    hintEl.textContent = nextHint;
    hintEl.title = nextHint;
  }
}

function ensureUsageScrubRuntime(box) {
  if (usageScrubRuntime && usageScrubRuntime.canvas && usageScrubRuntime.canvas.isConnected) {
    return usageScrubRuntime;
  }
  box.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.className = 'ts-cost-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Token 花费连续滑动曲线');
  box.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const rt = {
    box,
    canvas,
    ctx,
    cw: 640,
    ch: 196,
    series: null,
    buckets: [],
    values: [],
    curVals: [],
    targetVals: [],
    sym: '¥',
    metric: 'cost',
    windowHeadlineVal: 0,
    avgPerBucket: 0,
    scrubNorm: 0.72,
    targetNorm: 0.72,
    isPointerActive: false,
    rafId: 0,
  };

  function resize() {
    const r = box.getBoundingClientRect ? box.getBoundingClientRect() : null;
    rt.cw = Math.max(260, Math.floor((r && r.width) || 640));
    rt.ch = Math.max(168, Math.floor((r && r.height) || 196));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(rt.cw * dpr);
    canvas.height = Math.floor(rt.ch * dpr);
    if (ctx && typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }
  resize();

  function drawFrame() {
    rt.rafId = 0;
    if (!canvas.isConnected) return;
    const isUsagePage = typeof currentConsolePage === 'undefined' || currentConsolePage === 'usage';
    if (!document.hidden && isUsagePage && ctx) {
      const cw = rt.cw;
      const ch = rt.ch;
      const padL = 14;
      const padR = 14;
      const padT = 40;
      const padB = 28;
      const plotW = Math.max(40, cw - padL - padR);
      const plotH = Math.max(40, ch - padT - padB);

      // Spring-morph curve points & scrub cursor smoothly
      let moving = rt.isPointerActive;
      for (let i = 0; i < rt.targetVals.length; i += 1) {
        const diff = rt.targetVals[i] - (rt.curVals[i] || 0);
        if (Math.abs(diff) > 1e-4) {
          rt.curVals[i] = (rt.curVals[i] || 0) + diff * 0.18;
          moving = true;
        } else {
          rt.curVals[i] = rt.targetVals[i];
        }
      }
      const normDiff = rt.targetNorm - rt.scrubNorm;
      if (Math.abs(normDiff) > 0.0005) {
        rt.scrubNorm += normDiff * 0.24;
        moving = true;
      } else {
        rt.scrubNorm = rt.targetNorm;
      }

      ctx.clearRect(0, 0, cw, ch);

      const vals = rt.curVals.length >= 2
        ? rt.curVals
        : (rt.curVals.length === 1 ? [rt.curVals[0], rt.curVals[0]] : [0, 0]);
      const rawMax = Math.max(...vals, 0);
      const maxV = rt.metric === 'cache' ? 100 : (rawMax > 0 ? rawMax * 1.18 : 1);
      const minV = 0;
      const range = Math.max(0.0001, maxV - minV);

      const toX = (u) => padL + u * plotW;
      const toY = (v) => padT + plotH - ((Math.max(0, v) - minV) / range) * plotH;

      // Subtle dashed midline
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, padT + plotH * 0.5);
      ctx.lineTo(padL + plotW, padT + plotH * 0.5);
      ctx.stroke();
      ctx.restore();

      const steps = 110;
      const pts = [];
      for (let s = 0; s <= steps; s += 1) {
        const u = s / steps;
        const v = Math.max(0, sampleCatmullRom(vals, u));
        pts.push({ x: toX(u), y: toY(v), u, v });
      }

      // Base translucent fill under curve
      const baseGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      baseGrad.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      baseGrad.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
      ctx.beginPath();
      ctx.moveTo(pts[0].x, padT + plotH);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(pts[pts.length - 1].x, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = baseGrad;
      ctx.fill();

      // Highlighted fill left of scrubbed cursor
      const curX = toX(rt.scrubNorm);
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT - 10, Math.max(0, curX - padL), plotH + 12);
      ctx.clip();
      const hiGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      hiGrad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      hiGrad.addColorStop(1, 'rgba(255, 255, 255, 0.06)');
      ctx.beginPath();
      ctx.moveTo(pts[0].x, padT + plotH);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(pts[pts.length - 1].x, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = hiGrad;
      ctx.fill();
      ctx.restore();

      // Luminous white spline stroke
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Bottom time ticks from real backend buckets
      const buckets = rt.buckets;
      if (buckets.length > 0) {
        const tickCount = Math.min(6, buckets.length);
        ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
        let prevTickTs = null;
        for (let k = 0; k < tickCount; k += 1) {
          const u = tickCount === 1 ? 0 : k / (tickCount - 1);
          const idx = Math.min(buckets.length - 1, Math.round(u * (buckets.length - 1)));
          const tx = toX(u);
          ctx.textAlign = k === 0 ? 'left' : (k === tickCount - 1 ? 'right' : 'center');
          const lbl = usageSlotTickLabel(buckets[idx].t, rt.series?.bucketMs, prevTickTs);
          prevTickTs = buckets[idx].t;
          ctx.fillText(lbl, tx, ch - 8);
        }
      }

      // Scrubbed vertical hairline + glowing dot + floating frosted readout
      const curVal = Math.max(0, sampleCatmullRom(vals, rt.scrubNorm));
      const curY = toY(curVal);
      const bucketIdx = buckets.length > 0
        ? Math.min(buckets.length - 1, Math.max(0, Math.round(rt.scrubNorm * (buckets.length - 1))))
        : -1;
      const timeStr = bucketIdx >= 0 ? usageBucketClock(buckets[bucketIdx].t, rt.series?.bucketMs) : '--:--';
      // Sync floating pill value with the exact focused bucket so it always matches the hero readout
      const displayVal = bucketIdx >= 0 && Number.isFinite(rt.values[bucketIdx]) ? rt.values[bucketIdx] : curVal;
      const valStr = usageFormatCompactValue(displayVal, rt.metric, rt.sym);

      const lineGrad = ctx.createLinearGradient(0, curY, 0, padT + plotH);
      lineGrad.addColorStop(0, 'rgba(255, 255, 255, 0.80)');
      lineGrad.addColorStop(1, 'rgba(255, 255, 255, 0.14)');
      ctx.beginPath();
      ctx.moveTo(curX, curY);
      ctx.lineTo(curX, padT + plotH);
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(curX, curY, rt.isPointerActive ? 10 : 7.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(curX, curY, 4.4, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      // Frosted floating callout pill above dot
      const pillW = Math.max(98, 22 + (timeStr.length + valStr.length) * 6.8);
      const pillH = 26;
      const px = Math.max(padL, Math.min(cw - padR - pillW, curX - pillW / 2));
      const py = Math.max(4, curY - pillH - 13);

      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = 1;
      drawCanvasRoundRect(ctx, px, py, pillW, pillH, 9);
      ctx.fill();
      ctx.stroke();

      ctx.font = '600 11px ui-monospace, "SF Mono", Consolas, monospace';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.textAlign = 'left';
      ctx.fillText(timeStr, px + 9, py + 16.5);

      ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'right';
      ctx.fillText(valStr, px + pillW - 9, py + 16.5);
      ctx.restore();

      if (moving && typeof requestAnimationFrame === 'function') {
        rt.rafId = requestAnimationFrame(drawFrame);
      }
    }
  }

  rt.kick = function kick() {
    if (!rt.rafId && typeof requestAnimationFrame === 'function') {
      rt.rafId = requestAnimationFrame(drawFrame);
    }
  };
  rt.resize = resize;

  function resolveNormFromEvent(ev) {
    const r = box.getBoundingClientRect ? box.getBoundingClientRect() : null;
    if (!r || r.width <= 0) return rt.targetNorm;
    const padL = 14;
    const padR = 14;
    return Math.max(0, Math.min(1, (ev.clientX - r.left - padL) / Math.max(1, r.width - padL - padR)));
  }

  function onScrubMove(ev) {
    if (usageScrubPinnedIdx >= 0 && ev.buttons === 0) return;
    rt.isPointerActive = true;
    const u = resolveNormFromEvent(ev);
    rt.targetNorm = u;
    if (rt.buckets.length > 0) {
      const idx = Math.min(rt.buckets.length - 1, Math.max(0, Math.round(u * (rt.buckets.length - 1))));
      if (ev.buttons === 1 && usageScrubPinnedIdx >= 0) usageScrubPinnedIdx = idx;
      if (usageScrubHoverIdx !== idx) {
        usageScrubHoverIdx = idx;
        applyUsageScrubHeader({ rollHero: false });
      }
    }
    rt.kick();
  }

  box.addEventListener('pointerdown', (ev) => {
    box.setPointerCapture?.(ev.pointerId);
    onScrubMove(ev);
  });
  box.addEventListener('pointermove', onScrubMove);
  box.addEventListener('pointerleave', () => {
    rt.isPointerActive = false;
    if (usageScrubPinnedIdx < 0 && usageScrubHoverIdx >= 0) {
      usageScrubHoverIdx = -1;
      applyUsageScrubHeader({ rollHero: false });
    }
    rt.kick();
  });
  box.addEventListener('click', (ev) => {
    if (!rt.buckets.length) return;
    const u = resolveNormFromEvent(ev);
    const idx = Math.min(rt.buckets.length - 1, Math.max(0, Math.round(u * (rt.buckets.length - 1))));
    usageScrubPinnedIdx = usageScrubPinnedIdx === idx ? -1 : idx;
    usageScrubHoverIdx = idx;
    rt.targetNorm = rt.buckets.length > 1 ? idx / (rt.buckets.length - 1) : 0.5;
    applyUsageScrubHeader({ rollHero: false });
    rt.kick();
  });

  window.addEventListener('resize', () => {
    if (!canvas.isConnected) return;
    resize();
    syncUsageDaySlider(false);
    rt.kick();
  });

  usageScrubRuntime = rt;
  return rt;
}

function renderUsageChart(series, { rollHero = false } = {}) {
  const box = document.getElementById('usageChart');
  const eyebrowEl = document.getElementById('usageChartEyebrow');
  const totalEl = document.getElementById('usageChartTotal');
  const hintEl = document.getElementById('usageChartHint');
  const noteEl = document.getElementById('usageChartNote');
  const kpisEl = document.getElementById('usageChartKpis');
  const calloutEl = document.getElementById('usageScrubCallout');
  usageChartData = series;
  syncUsageLegendDom();
  if (calloutEl) calloutEl.hidden = true;

  const sym = series?.symbol || '¥';
  const rawBuckets = Array.isArray(series?.buckets) ? series.buckets : [];
  const buckets = usageSelectedDayStr
    ? rawBuckets.filter((b) => usageLocalDayKey(b.t) === usageSelectedDayStr)
    : rawBuckets;

  const metric = usageChartMetric;
  const values = buckets.map((b) => usageBucketValue(b, metric));
  const activeBucketCount = values.filter((v) => v > 0).length;

  let sumOutMiss = 0;
  let sumCacheHit = 0;
  let sumTurns = 0;
  let sumCost = 0;
  let sumTok = 0;
  for (const b of buckets) {
    sumOutMiss += (Number(b.output) || 0) + (Number(b.cacheMiss) || 0) + (Number(b.cacheWrite) || 0);
    sumCacheHit += Number(b.cacheHit) || 0;
    sumTurns += Number(b.turns) || 0;
    sumCost += Number(b.cost) || 0;
    sumTok += Number(b.tokens) || 0;
  }
  const sumAllTok = sumOutMiss + sumCacheHit;
  const cacheSharePct = sumAllTok > 0 ? Math.round((sumCacheHit / sumAllTok) * 100) : 0;
  const genSharePct = sumAllTok > 0 ? Math.max(0, 100 - cacheSharePct) : 0;
  const windowHeadlineVal = metric === 'cache'
    ? (sumAllTok > 0 ? (sumCacheHit / sumAllTok) * 100 : 0)
    : (metric === 'tokens' ? sumTok : sumCost);
  const avgPerBucket = buckets.length > 0
    ? (metric === 'cache' ? windowHeadlineVal : windowHeadlineVal / buckets.length)
    : 0;

  updateUsageHeroTheme(cacheSharePct, sumCost);

  if (kpisEl) {
    const dispTurns = usageSelectedDayStr ? sumTurns : (Number(series?.totals?.turns) || sumTurns);
    kpisEl.innerHTML =
      `<div class="ub-kpi-item">`
      + `<span class="ub-kpi-label">活跃度</span>`
      + `<strong class="ub-kpi-val">${activeBucketCount}<small>/${buckets.length || 0} 格</small> · ${usageNum(dispTurns)} 轮</strong>`
      + `</div>`
      + `<div class="ub-kpi-item ub-kpi-split">`
      + `<div class="ub-kpi-split-head"><span>生成/新输入 <b>${genSharePct}%</b></span><span>缓存复用 <b>${cacheSharePct}%</b></span></div>`
      + `<div class="ub-battery-meter"><i class="ub-meter-gen" style="width:${genSharePct}%"></i><i class="ub-meter-cache" style="width:${cacheSharePct}%"></i></div>`
      + `</div>`;
  }

  if (!box) return;
  const rt = ensureUsageScrubRuntime(box);
  rt.series = series;
  rt.buckets = buckets;
  rt.values = values;
  rt.sym = sym;
  rt.metric = metric;
  rt.windowHeadlineVal = windowHeadlineVal;
  rt.avgPerBucket = avgPerBucket;

  // Smoothly align current interpolation array length to new bucket count
  const targetArr = values.length > 0 ? values : [0, 0];
  if (rt.curVals.length !== targetArr.length) {
    const prev = rt.curVals.length > 0 ? rt.curVals : [0, 0];
    rt.curVals = targetArr.map((_, idx) => {
      const u = targetArr.length > 1 ? idx / (targetArr.length - 1) : 0;
      return Math.max(0, sampleCatmullRom(prev, u));
    });
  }
  rt.targetVals = targetArr.slice();

  // Default cursor rests cleanly at busiest point when user is not scrubbing
  if (!rt.isPointerActive && usageScrubPinnedIdx < 0 && buckets.length > 1) {
    let bestIdx = buckets.length - 1;
    let bestVal = -1;
    for (let i = 0; i < values.length; i += 1) {
      if (values[i] > bestVal) { bestVal = values[i]; bestIdx = i; }
    }
    rt.targetNorm = bestVal > 0 ? bestIdx / (buckets.length - 1) : 0.72;
  }

  rt.resize();
  rt.kick();
  applyUsageScrubHeader({ rollHero });

  if (noteEl) {
    const notes = [];
    if (!usageSelectedDayStr && Number(series?.offChartCost) > 0.0001) {
      notes.push(`另有 ${usageMoney(series.offChartCost, sym)}（约 ${usageNum(series.offChartTokens)} token）属于更早的历史累计，未含逐时明细。`);
    }
    if (series?.countedSamples === 0) {
      notes.push('所选时间窗内暂无逐轮采样，产生对话后曲线将自动点亮。');
    }
    noteEl.textContent = notes.join(' ');
  }
}

document.getElementById('usageScrubReset')?.addEventListener('click', () => {
  usageScrubPinnedIdx = -1;
  usageScrubHoverIdx = -1;
  if (usageSelectedDayStr) {
    usageSelectedDayStr = '';
    if (usageDailyBillCache) renderUsageDaysStrip(usageDailyBillCache);
    void refreshUsageChart({ rollHero: true });
    return;
  }
  applyUsageScrubHeader({ rollHero: true });
  usageScrubRuntime?.kick?.();
});

let usageChartReqSeq = 0;
let usageTurnsReqSeq = 0;

async function refreshUsageChart({ rollHero = false } = {}) {
  const reqHours = usageSelectedDayStr ? 168 : usageChartHours;
  const maxBuckets = usageSelectedDayStr ? 120 : 48;
  const seq = ++usageChartReqSeq;
  try {
    const r = await api(`/api/tokens/series?hours=${reqHours}&buckets=${maxBuckets}`);
    if (seq !== usageChartReqSeq) return;
    renderUsageChart(r, { rollHero });
  } catch (error) {
    if (seq !== usageChartReqSeq) return;
    const hintEl = document.getElementById('usageChartHint');
    if (hintEl) hintEl.textContent = `走势读取失败：${error?.message || '未知错误'}`;
  }
}

document.getElementById('usageChartControls').addEventListener('click', async (ev) => {
  const hoursBtn = ev.target.closest('[data-usage-hours]');
  const metricBtn = ev.target.closest('[data-usage-metric]');
  if (hoursBtn) {
    usageChartHours = Number(hoursBtn.dataset.usageHours) || 24;
    usageSelectedDayStr = '';
    usageScrubPinnedIdx = -1;
    usageScrubHoverIdx = -1;
    if (usageDailyBillCache) renderUsageDaysStrip(usageDailyBillCache);
    document.querySelectorAll('#usageChartControls [data-usage-hours]').forEach((b) => b.classList.toggle('active', b === hoursBtn));
    hoursBtn.closest('.lg-tag-seg')?.__lgSeg?.sync?.();
    await refreshUsageChart({ rollHero: true });
  } else if (metricBtn) {
    const m = metricBtn.dataset.usageMetric;
    usageChartMetric = m === 'tokens' ? 'tokens' : (m === 'cache' ? 'cache' : 'cost');
    document.querySelectorAll('#usageChartControls [data-usage-metric]').forEach((b) => b.classList.toggle('active', b === metricBtn));
    metricBtn.closest('.lg-tag-seg')?.__lgSeg?.sync?.();
    if (usageChartData) renderUsageChart(usageChartData, { rollHero: true });
  }
});

// ── 令牌与花费 ───────────────────────────────────────────────────────────
// 数据分三层：累计总量 → 按会话归并 → 逐轮明细。
// 金额一律在渲染时算，价目表改了不需要重算历史。
let usageSelectedKey = '';
let usageConversationsCache = [];
let usageLastSummary = null;

function usageSessionDisplayName(key) {
  const k = String(key || '').trim();
  if (!k) return '';
  return typeof getLiveSessionDisplayName === 'function' ? String(getLiveSessionDisplayName(k) || '').trim() : '';
}
function usageSessionLabel(key) {
  const k = String(key || '').trim();
  if (!k) return '未归属';
  return usageSessionDisplayName(k) || k;
}
function usageSessionOptionText(key) {
  const k = String(key || '').trim();
  if (!k) return '未归属';
  const dn = usageSessionDisplayName(k);
  return dn ? `${dn} (${k})` : k;
}

function usageNum(n) {
  const v = Number(n) || 0;
  if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
  if (v >= 1e5) return (v / 1e4).toFixed(0) + ' 万';
  if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function usageMoney(n, sym) {
  const s = sym || '¥';
  const v = Number(n) || 0;
  if (v === 0) return s + '0';
  if (v < 0.01) return s + v.toFixed(4);
  return s + v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function usagePct(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}
function usageRate(buckets) {
  const b = buckets || {};
  const input = (b.cacheMiss || 0) + (b.cacheHit || 0) + (b.cacheWrite || 0);
  return input > 0 ? (b.cacheHit || 0) / input : 0;
}
function usageTime(ms) {
  if (!ms) return '—';
  try { return new Date(ms).toLocaleString('zh-CN', { hour12: false }); } catch (error) { return '—'; }
}
function usageBar(share) {
  const ratio = Math.max(0, Math.min(1, Number(share) || 0));
  const width = Math.max(2, Math.round(ratio * 100));
  return `<span class="usage-bar-wrap"><span class="usage-bar-track"><span class="usage-bar-fill" style="width:${width}%"></span></span><span class="meta">${(ratio * 100).toFixed(1)}%</span></span>`;
}
function usageTierTag(tier) {
  if (usageIsFlatPricing) return '<span class="pill g usage-tier">统一价</span>';
  if (tier === 'peak') return '<span class="pill r usage-tier">高峰</span>';
  if (tier === 'off') return '<span class="pill g usage-tier">空闲</span>';
  if (tier === 'mixed') return '<span class="pill b usage-tier">跨时段</span>';
  return '<span class="meta">—</span>';
}

function syncUsageKeySelect(keys) {
  const sel = document.getElementById('usageKeySelect');
  if (!sel) return;
  if (!keys.includes(usageSelectedKey)) usageSelectedKey = keys[0] || '';
  const signature = keys.map(k => `${k}\u0001${usageSessionDisplayName(k)}`).join('\u0000');
  if (sel.dataset.signature !== signature) {
    sel.dataset.signature = signature;
    sel.innerHTML = keys.length
      ? keys.map(k => `<option value="${esc(k)}">${esc(usageSessionOptionText(k))}</option>`).join('')
      : '<option value="">（暂无会话）</option>';
  }
  // 每 3 秒的轮询不得覆盖用户正在操作的控件。
  if (document.activeElement !== sel) sel.value = usageSelectedKey;
}

function renderUsageConversations(r) {
  usageLastSummary = r;
  const box = document.getElementById('usageConversations');
  const list = r.conversations || [];
  const sym = r.symbol || '¥';
  usageConversationsCache = list;
  if (!list.length) {
    patchHtmlIfChanged(box, '<div class="empty-state"><strong>还没有用量记录</strong><p>QQ 会话产生一次 LLM 调用后，这里会按群 / 好友列出 token 与花费。新账本从桥接重启后开始记账。</p></div>');
    return;
  }
  const maxCost = Math.max(...list.map(x => Number(x.cost) || 0), 0);
  let html = '<table><tr><th>会话</th><th class="usage-share-col">占比</th><th class="num">花费</th><th>类型</th><th class="num">轮数</th><th class="num">步数</th><th class="num">未命中输入</th><th class="num">命中输入</th><th class="num">命中率</th><th class="num">输出</th></tr>';
  for (const c of list) {
    const key = String(c.key ?? '');
    const isInternal = key.startsWith('internal:');
    const type = isInternal ? '<span class="pill b">内部</span>'
      : (/^(?:(?:qq|wechat):)?private:/i.test(key) ? '<span class="pill b">私聊</span>' : '<span class="pill g">群</span>');
    const b = c.buckets || {};
    const dn = usageSessionDisplayName(key);
    const label = dn || key;
    const tip = dn ? `${dn} (${key})` : key;
    html += '<tr>'
      + `<td class="usage-key"><button class="usage-key-button" data-usage-key="${esc(key)}" title="${esc(tip)}" aria-pressed="${key === usageSelectedKey}">${esc(label)}</button></td>`
      + `<td class="usage-share-cell">${usageBar(maxCost > 0 ? (Number(c.cost) || 0) / maxCost : 0)}</td>`
      + `<td class="num">${usageMoney(c.cost, sym)}</td>`
      + `<td>${type}</td>`
      + `<td class="num">${usageNum(c.turns)}</td>`
      + `<td class="num">${usageNum(c.steps)}</td>`
      + `<td class="num">${usageNum(b.cacheMiss)}</td>`
      + `<td class="num">${usageNum(b.cacheHit)}</td>`
      + `<td class="num">${usagePct(usageRate(b))}</td>`
      + `<td class="num">${usageNum(b.output)}</td>`
      + '</tr>';
  }
  html += '</table>';
  const totals = r.totals || {};
  if (Number(totals.unattributedCost) > 0) {
    html += `<div class="meta" style="padding:8px 10px">其中 ${usageMoney(totals.unattributedCost, sym)} 来自更早的回合：它们只剩累计值（在逐轮快照窗口之外），无法再拆到具体某一轮。</div>`;
  }
  if (totals.estimated) {
    const fallback = r.priceTable?.fallbackModel || '兜底模型';
    html += `<div class="meta" style="padding:8px 10px">⚠️ 有模型未登记在价目表里，这部分按 <code>${esc(fallback)}</code> 兜底价估算，可在 <code>config.json</code> 的 <code>pricing.models</code> 补充。</div>`;
  }
  if (patchHtmlIfChanged(box, html)) {
    box.querySelectorAll('[data-usage-key]').forEach(btn => btn.addEventListener('click', () => {
      usageSelectedKey = btn.dataset.usageKey;
      box.querySelectorAll('[data-usage-key]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.usageKey === usageSelectedKey)));
      const sel = document.getElementById('usageKeySelect');
      if (sel) sel.value = usageSelectedKey;
      refreshUsageTurns({ animate: true });
    }));
  }
}

function rerenderUsageSessionNames() {
  if (!usageLastSummary) return;
  renderUsageConversations(usageLastSummary);
  syncUsageKeySelect((usageLastSummary.conversations || []).map(c => String(c.key ?? '')));
}

function renderUsageTurns(r, { animate = false } = {}) {
  const box = document.getElementById('usageTurns');
  const scope = document.getElementById('usageTurnScope');
  const rows = r.turns || [];
  const sym = r.symbol || '¥';
  if (scope) {
    scope.textContent = `${usageSessionOptionText(r.key || '')} ｜ 共 ${rows.length} 轮可追溯 ｜ 已归属 ${usageMoney(r.attributedCost, sym)}`
      + (Number(r.unattributedCost) > 0 ? ` ｜ 未逐轮归属 ${usageMoney(r.unattributedCost, sym)}` : '');
  }
  if (!rows.length) {
    patchHtmlIfChanged(box, renderAppleEmptyState({ icon: 'clock', title: '该会话尚无逐轮明细', hint: '仅保留历史累计值，新唤醒后自动记录逐轮消耗' }));
  } else {
    let html = '<table><tr><th class="num">轮次</th><th>结束时间</th><th class="num">步数</th><th class="num">未命中输入</th><th class="num">命中输入</th><th class="num">命中率</th><th class="num">输出</th><th class="num">花费</th><th>时段</th></tr>';
    for (const t of rows) {
      const b = t.buckets || {};
      html += '<tr>'
        + `<td class="num">#${esc(t.turn)}</td>`
        + `<td>${esc(usageTime(t.endedAt))}</td>`
        + `<td class="num">${usageNum(t.steps)}</td>`
        + `<td class="num">${usageNum(b.cacheMiss)}</td>`
        + `<td class="num">${usageNum(b.cacheHit)}</td>`
        + `<td class="num">${usagePct(usageRate(b))}</td>`
        + `<td class="num">${usageNum(b.output)}</td>`
        + `<td class="num">${usageMoney(t.cost, sym)}</td>`
        + `<td>${usageTierTag(t.tier)}</td>`
        + '</tr>';
    }
    patchHtmlIfChanged(box, html + '</table>');
  }
  if (animate) {
    if (typeof window.staggerRevealCards === 'function') {
      window.staggerRevealCards([scope, box].filter(Boolean), {
        baseDelay: 10,
        stepMs: 45,
        sortVisual: false,
      });
    } else if (typeof window.animateSubPanel === 'function') {
      if (scope) window.animateSubPanel(scope);
      window.animateSubPanel(box);
    }
  }
}

function renderUsageRecent(r) {
  const box = document.getElementById('usageRecent');
  const list = r.entries || [];
  const sym = r.symbol || '¥';
  if (!list.length) { patchHtmlIfChanged(box, renderAppleEmptyState({ icon: 'clock', title: '暂无最近调用流水' })); return; }
  let html = '<table><tr><th>时间</th><th>会话</th><th class="num">轮</th><th class="num">步</th><th class="num">未命中</th><th class="num">命中</th><th class="num">输出</th><th class="num">花费</th><th>时段</th></tr>';
  for (const e of list) {
    html += '<tr>'
      + `<td>${esc(usageTime(e.time))}</td>`
      + `<td title="${esc(e.key || '未归属')}">${esc(usageSessionLabel(e.key))}</td>`
      + `<td class="num">#${esc(e.turn)}</td>`
      + `<td class="num">${esc(e.step)}</td>`
      + `<td class="num">${usageNum(e.cacheMiss)}</td>`
      + `<td class="num">${usageNum(e.cacheHit)}</td>`
      + `<td class="num">${usageNum(e.output)}</td>`
      + `<td class="num">${usageMoney(e.cost, sym)}</td>`
      + `<td>${usageTierTag(e.tier)}</td>`
      + '</tr>';
  }
  patchHtmlIfChanged(box, html + '</table>');
}

function renderUsagePrices(pt) {
  const box = document.getElementById('usagePrices');
  if (!pt || !pt.models) { box.textContent = '（价目表不可用）'; return; }
  const sym = pt.symbol || '¥';
  const tier = pt.nowTier;
  const isFlat = Number(pt.peakMultiplier) === 1 || !(pt.peakWindows && pt.peakWindows.length);
  const unitLabel = pt.currency === 'USD'
    ? '美元 / 百万 token'
    : (pt.currency === 'CNY' || sym === '¥' ? '元 / 百万 token' : `${pt.currency || sym} / 百万 token`);
  let html = isFlat
    ? `<div style="margin-bottom:6px">价目表版本 <code>${esc(pt.version)}</code> ｜ 官方 USD 价目表（全天统一单价，同模型不同思考程度同价，输出含思考 token）</div>`
    : `<div style="margin-bottom:6px">价目表版本 <code>${esc(pt.version)}</code> ｜ 高峰时段为北京时间的 ${esc(pt.peakMultiplier || 2)} 倍价（周一至周五 9:00-12:00、14:00-18:00，法定节假日除外，已内置 ${esc(pt.holidayCount)} 天假期）</div>`;
  html += '<table><tr><th>模型</th><th class="num">缓存命中</th><th class="num">缓存未命中</th><th class="num">输出</th></tr>';
  for (const [name, m] of Object.entries(pt.models)) {
    // 单价与货币符号都可能来自 config.json 的 pricing 覆盖项（运维可写），
    // 不能直接拼进 innerHTML：这里统一走 esc() （数字原样显示仍然是数字）。
    const price = (v) => esc(sym + (Number.isFinite(Number(v)) ? Number(v) : (v ?? '')));
    const hasCustomWrite = Number.isFinite(Number(m.off?.cacheWrite)) && Number(m.off?.cacheWrite) !== Number(m.off?.cacheMiss);
    const subLabel = hasCustomWrite ? `${m.label || name} · 缓存写入 ${sym}${Number(m.off.cacheWrite)}/M` : (m.label || name);
    html += `<tr><td><code>${esc(name)}</code><div class="meta">${esc(subLabel)}</div></td>`
      + `<td class="num">${price(m.off?.cacheHit)}</td>`
      + `<td class="num">${price(m.off?.cacheMiss)}</td>`
      + `<td class="num">${price(m.off?.output)}</td></tr>`;
  }
  html += '</table>';
  html += isFlat
    ? `<div class="meta" style="padding:8px 10px">上表为<b>官方统一单价</b>（${esc(unitLabel)}）。当前时刻属于 <b>${tier ? esc(tier.tierLabel) : '统一价'}</b>${tier?.estimated ? '，且价目表里没有 <code>' + esc(tier.model) + '</code>，按兜底价估算' : ''}。</div>`
    : `<div class="meta" style="padding:8px 10px">上表为<b>空闲时段</b>单价（${esc(unitLabel)}）。当前时刻属于 <b>${tier ? esc(tier.tierLabel) : '—'}</b>${tier?.estimated ? '，且价目表里没有 <code>' + esc(tier.model) + '</code>，按兜底价估算' : ''}。</div>`;
  patchHtmlIfChanged(box, html);
}

async function refreshUsage() {
  const msg = document.getElementById('usageMsg');
  try {
    const r = await api('/api/tokens/summary?limit=200');
    const t = r.totals || {};
    const b = t.buckets || {};
    const sym = r.symbol || '¥';
    const pt = r.priceTable || {};
    const prevFlat = usageIsFlatPricing;
    usageIsFlatPricing = Number(pt.peakMultiplier) === 1 || !(pt.peakWindows && pt.peakWindows.length);
    const desc = document.getElementById('usagePricingDesc');
    if (desc) {
      desc.innerHTML = usageIsFlatPricing
        ? '数据来源是会话事件里的 provider usage。金额按 <b>官方最新 USD 价目表</b>（24 小时统一单价、同模型不区分思考程度）折算；输出单价含思考（thinking/reasoning）token。'
        : `数据来源是会话事件里的实时 Token 用量统计，包含累计总量、各群/私聊分项归属与逐轮调用明细（时段倍乘系数 ${esc(pt.peakMultiplier || 1)}x）。`;
    }
    syncUsageLegendDom();
    if (prevFlat !== usageIsFlatPricing && usageChartData) {
      renderUsageChart(usageChartData);
    }
    document.getElementById('metricUsageCost').textContent = usageMoney(t.cost, sym);
    document.getElementById('metricUsageCostHint').textContent = usageIsFlatPricing
      ? `全天统一单价（${pt.currency || 'USD'}）`
      : `高峰 ${usageMoney(t.byTier?.peak, sym)} ｜ 空闲 ${usageMoney(t.byTier?.off, sym)}`;
    // 仅统计「今日」视图由 refreshOverviewCostMetric() 负责更新 #metricOverviewCost，避免历史累计值覆写总览页「今日花费」
    document.getElementById('metricUsageTokens').textContent = usageNum(t.totalTokens);
    document.getElementById('metricUsageTokensHint').textContent =
      `输入 ${usageNum(t.inputTokens)} · 输出 ${usageNum(b.output)}`;
    document.getElementById('metricUsageHitRate').textContent = usagePct(t.cacheHitRate);
    document.getElementById('metricUsageHitHint').textContent =
      `命中 ${usageNum(b.cacheHit)} · 漏 ${usageNum(b.cacheMiss)}`;
    document.getElementById('metricUsagePerTurn').textContent = usageMoney(t.avgCostPerTurn, sym);
    document.getElementById('metricUsagePerTurnHint').textContent = usageIsFlatPricing
      ? `${usageNum(t.turns)} 轮 · ${usageNum(t.steps)} 步`
      : `${usageNum(t.turns)} 轮 · ${usageNum(t.steps)} 步 · ${r.nowTier?.tier === 'peak' ? '高峰' : '空闲'}`;
    renderUsageConversations(r);
    renderUsagePrices(r.priceTable ? { ...r.priceTable, nowTier: r.nowTier } : null);
    syncUsageKeySelect((r.conversations || []).map(c => String(c.key ?? '')));
    if (!document.getElementById('usageTurns').dataset.loaded && usageSelectedKey) refreshUsageTurns();
    void refreshUsageDailyBill();
    void refreshPromptAudit();
    msg.textContent = `已同步于 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
    msg.className = 'meta ok';
  } catch (error) {
    msg.textContent = `❌ 读取失败：${error?.message || '未知错误'}`;
    msg.className = 'meta err';
  }
}

async function refreshUsageTurns({ animate = false } = {}) {
  const box = document.getElementById('usageTurns');
  if (!usageSelectedKey) {
    usageTurnsReqSeq += 1;
    box.innerHTML = '<span class="meta">选择一个会话后加载逐轮明细…</span>';
    box.dataset.loaded = '';
    return;
  }
  const reqKey = usageSelectedKey;
  const seq = ++usageTurnsReqSeq;
  try {
    const r = await api('/api/tokens/turns?key=' + encodeURIComponent(reqKey) + '&limit=200');
    if (seq !== usageTurnsReqSeq || reqKey !== usageSelectedKey) return;
    renderUsageTurns(r, { animate });
    box.dataset.loaded = '1';
  } catch (error) {
    if (seq !== usageTurnsReqSeq || reqKey !== usageSelectedKey) return;
    box.innerHTML = `<span class="meta err">读取失败：${esc(error?.message || '未知错误')}</span>`;
    box.dataset.loaded = '';
  }
}

async function refreshUsageRecent() {
  try {
    renderUsageRecent(await api('/api/tokens/recent?limit=40'));
  } catch (error) {
    document.getElementById('usageRecent').innerHTML = '<span class="meta">（读取失败）</span>';
  }
}

function buildAuditCapSegments(items, palette) {
  const sorted = items.filter((r) => r.pct > 0).sort((a, b) => b.pct - a.pct);
  const segs = [];
  if (sorted.length <= 4) {
    sorted.forEach((r, idx) => segs.push({ label: r.label, pct: r.pct, ...palette[idx % palette.length] }));
  } else {
    for (let i = 0; i < 3; i += 1) segs.push({ label: sorted[i].label, pct: sorted[i].pct, ...palette[i] });
    const restPct = sorted.slice(3).reduce((acc, r) => acc + r.pct, 0);
    if (restPct > 0) segs.push({ label: `其他 ${sorted.length - 3} 项`, pct: Number(restPct.toFixed(1)), ...palette[3] });
  }
  return segs;
}

function renderAuditCapVisual(segs, headLeftHtml, headRightHtml, ariaLabel) {
  const segSum = segs.reduce((acc, s) => acc + s.pct, 0) || 100;
  return `<div class="ts-prompt-audit-visual">`
    + `<div class="ts-prompt-audit-head">${headLeftHtml}${headRightHtml}</div>`
    + `<div class="ts-cap-bar ts-prompt-cap-bar" role="img" aria-label="${esc(ariaLabel)}">`
    + segs.map((s) => `<div class="ts-cap-seg ${s.tone}" style="flex:${Math.max(2, (s.pct / segSum) * 100).toFixed(2)} 1 0;background:${s.color}" title="${esc(s.label)} ${esc(s.pct)}%"></div>`).join('')
    + `</div><div class="ts-cap-legend">`
    + segs.map((s) => `<span class="ts-cap-legend-item"><span class="ts-cap-dot" style="background:${s.color}"></span><span>${esc(s.label)}</span><strong class="mono">${esc(s.pct)}%</strong></span>`).join('')
    + `</div></div>`;
}

function renderPromptAudit(data) {
  const box = document.getElementById('usagePromptAudit');
  if (!box) return;
  const count = Number(data?.count) || 0;
  const avg = Array.isArray(data?.averageBreakdown) ? data.averageBreakdown : [];
  const latest = data?.latest || null;
  const bg = data?.backgroundBreakdown || null;
  const bgMods = Array.isArray(bg?.modules) ? bg.modules : [];
  const palette = [
    { tone: 'is-blue', color: 'var(--tone-blue, #3B82F6)' },
    { tone: 'is-purple', color: 'var(--tone-purple, #8B5CF6)' },
    { tone: 'is-green', color: 'var(--tone-green, #22C55E)' },
    { tone: 'is-amber', color: 'var(--tone-amber, #F59E0B)' },
  ];

  if (!count && !latest && bgMods.length === 0) {
    patchHtmlIfChanged(box, renderAppleEmptyState({ icon: 'chart', title: '尚无唤醒 Prompt 与后台模块采样', hint: '产生对话唤醒或后台蒸馏 / 小游戏 / 远程派活后自动拆解各模块 Token 占比' }));
    return;
  }

  let html = '';
  if (count > 0 && latest) {
    const latestById = new Map((latest.breakdown || []).map((b) => [b.id, b]));
    const topText = latest.topSection
      ? `最大头：<b>${esc(latest.topSection.label)}</b>（${esc(latest.topSection.pct)}%，约 ${usageNum(latest.topSection.tokens)} tokens）`
      : '';
    const segs = buildAuditCapSegments(avg.map((r) => ({ label: r.label, pct: Math.max(0, Number(r.avgPct) || 0) })), palette);
    const headLeft = `<span class="meta">已统计最近 <b>${count}</b> 轮唤醒 · 最新（<code>${esc(latest.key || '-')}</code> / ${esc(latest.reason || '-')}）${topText ? ' · ' + topText : ''}</span>`;
    const headRight = `<span class="ts-pill is-neutral mono">估算 ${usageNum(latest.totalTokens)} tokens / 轮</span>`;
    html += segs.length
      ? renderAuditCapVisual(segs, headLeft, headRight, '单轮 Prompt Token 4 色构成条')
      : `<div class="meta" style="margin-bottom:8px">${headLeft} · 总计 <b>${usageNum(latest.totalTokens)}</b> tokens（${usageNum(latest.totalChars)} 字符）</div>`;

    html += '<table><tr><th>模块组成</th><th class="num">最近一轮估算</th><th class="num">字符数</th><th class="num">多轮平均占比</th></tr>';
    for (let i = 0; i < avg.length; i += 1) {
      const row = avg[i];
      const cur = latestById.get(row.id) || { tokens: 0, chars: 0, pct: 0 };
      const pct = Math.max(0, Math.min(100, Number(row.avgPct) || 0));
      const fillColor = palette[i % palette.length].color;
      html += '<tr>'
        + `<td><b>${esc(row.label)}</b></td>`
        + `<td class="num">${usageNum(cur.tokens)} <span class="meta">(${esc(cur.pct)}%)</span></td>`
        + `<td class="num">${usageNum(cur.chars)}</td>`
        + `<td class="num"><div class="usage-bar-wrap"><span class="usage-bar-track"><span class="usage-bar-fill" style="width:${pct}%;background:${fillColor}"></span></span><span>${esc(pct)}%</span></div></td>`
        + '</tr>';
    }
    html += '</table>';
  }

  // 后台蒸馏 / 小游戏 / 远程派活真实消耗模块拆解（均合并入 internal:后台蒸馏与辅助 并计入总账本）
  const bgSym = bg?.symbol || '¥';
  const bgHeadLeft = `<span class="meta"><b>后台消耗模块组成</b>（蒸馏 / 小游戏 / 远程派活，合并入 <code>internal:后台蒸馏与辅助</code>）${bgMods.length ? ` · 占全账本 <b>${esc(bg.shareOfAllCost ?? 0)}%</b> 花费 / <b>${esc(bg.shareOfAllTokens ?? 0)}%</b> Token` : ''}</span>`;
  const bgHeadRight = bgMods.length
    ? `<span class="ts-pill is-neutral mono">${usageNum(bg.totalCalls)} 次 · ${usageNum(bg.totalTokens)} tokens · ${usageMoney(bg.totalCost, bgSym)}</span>`
    : `<span class="ts-pill is-neutral mono">暂无后台调用</span>`;
  html += `<div style="margin-top:${html ? '14px;padding-top:12px;border-top:1px solid var(--border, rgba(148,163,184,.18))' : '0'}">`;
  if (bgMods.length > 0) {
    const bgSegs = buildAuditCapSegments(bgMods.map((m) => ({ label: m.label, pct: Math.max(0, Number(m.tokenPct) || 0) })), palette);
    html += bgSegs.length
      ? renderAuditCapVisual(bgSegs, bgHeadLeft, bgHeadRight, '后台消耗模块 4 色构成条')
      : `<div class="ts-prompt-audit-head">${bgHeadLeft}${bgHeadRight}</div>`;
    html += '<table><tr><th>后台模块组成</th><th class="num">调用次数</th><th class="num">累计 Token</th><th class="num">预估花费</th><th class="num">后台占比</th></tr>';
    for (let i = 0; i < bgMods.length; i += 1) {
      const m = bgMods[i];
      const pct = Math.max(0, Math.min(100, Number(m.tokenPct) || 0));
      const fillColor = palette[i % palette.length].color;
      html += '<tr>'
        + `<td><b>${esc(m.label)}</b></td>`
        + `<td class="num">${usageNum(m.calls)}</td>`
        + `<td class="num">${usageNum(m.tokens)} <span class="meta">(入 ${usageNum(m.inputTokens)} / 出 ${usageNum(m.outputTokens)})</span></td>`
        + `<td class="num">${usageMoney(m.cost, bgSym)}</td>`
        + `<td class="num"><div class="usage-bar-wrap"><span class="usage-bar-track"><span class="usage-bar-fill" style="width:${pct}%;background:${fillColor}"></span></span><span>${esc(pct)}%</span></div></td>`
        + '</tr>';
    }
    html += '</table>';
  } else {
    html += `<div class="ts-prompt-audit-head" style="margin-bottom:0">${bgHeadLeft}${bgHeadRight}</div>`;
  }
  html += '</div>';

  patchHtmlIfChanged(box, html);
}

function renderSavingsEstimate(est) {
  const box = document.getElementById('usageSavingsEstimate');
  if (!box) return;
  const items = Array.isArray(est?.items) ? est.items : [];
  if (!items.length) {
    patchHtmlIfChanged(box, renderAppleEmptyState({ icon: 'sparkle', title: '暂无省流预估数据' }));
    return;
  }
  const sym = est.currencySymbol || '¥';
  const summaryLine = `<div class="meta" style="margin-bottom:8px">`
    + `基准：按 <b>${usageNum(est.dailyTurnsBasis)}</b> 轮/天 × 单轮均值 <b>${usageNum(est.avgTurnTokens)}</b> tokens 估算`
    + ` · 当前已开策略日均已省约 <b>${usageNum(est.alreadySavedDailyTokens)}</b> tokens（约 <b>${usageMoney(est.alreadySavedDailyCost, sym)}/天</b>）`
    + ` · 还可再省约 <b>${usageNum(est.totalPotentialDailyTokens)}</b> tokens（约 <b>${usageMoney(est.totalPotentialDailyCost, sym)}/天</b>）</div>`;
  let html = '<table><tr><th>省流开关 / 策略</th><th>当前状态</th><th class="num">单次可省</th><th class="num">日均已省 / 可再省</th><th>建议</th></tr>';
  for (const it of items) {
    const badge = it.enabled
      ? `<span class="pill g">${esc(it.currentState)}</span>`
      : `<span class="pill y">${esc(it.currentState)}</span>`;
    const dailyCell = it.potentialDailyTokens > 0
      ? `<span class="ok">可再省 ${usageNum(it.potentialDailyTokens)}</span> <span class="meta">(${usageMoney(it.potentialDailyCost, sym)})</span>`
        + (it.savedDailyTokens > 0 ? `<div class="meta">已省 ${usageNum(it.savedDailyTokens)}</div>` : '')
      : `<span class="meta">已省 ${usageNum(it.savedDailyTokens)} (${usageMoney(it.savedDailyCost, sym)})</span>`;
    html += '<tr>'
      + `<td><b>${esc(it.label)}</b></td>`
      + `<td>${badge}</td>`
      + `<td class="num">${usageNum(it.perTriggerTokens)} tok</td>`
      + `<td class="num">${dailyCell}</td>`
      + `<td class="meta">${esc(it.recommendation || '')}</td>`
      + '</tr>';
  }
  patchHtmlIfChanged(box, summaryLine + html + '</table>');
}

async function refreshSavingsEstimate() {
  const box = document.getElementById('usageSavingsEstimate');
  if (!box) return;
  try {
    const sel = document.getElementById('usageSavingsDailyTurns');
    const dailyTurns = Number(sel?.value) || 60;
    const r = await api(`/api/usage/savings-estimate?dailyTurns=${encodeURIComponent(dailyTurns)}`);
    if (r?.ok) renderSavingsEstimate(r);
  } catch {
    box.innerHTML = '<span class="meta">（事前省流预估读取失败）</span>';
  }
}

async function refreshPromptAudit() {
  const box = document.getElementById('usagePromptAudit');
  if (!box) return;
  try {
    const r = await api('/api/usage/prompt-audit?limit=20');
    if (r?.ok) renderPromptAudit(r);
    const sel = document.getElementById('usageSavingsDailyTurns');
    if (r?.ok && r.savingsEstimate && (!sel || Number(sel.value) === 60)) {
      renderSavingsEstimate(r.savingsEstimate);
    } else {
      void refreshSavingsEstimate();
    }
  } catch {
    box.innerHTML = '<span class="meta">（Prompt 构成读取失败）</span>';
  }
}

function renderUsageDailyBill(data) {
  usageDailyBillCache = data;
  renderUsageDaysStrip(data);
  const box = document.getElementById('usageDailyBillBox');
  const strip = document.getElementById('usageDailySummaryStrip');
  if (!box) return;
  const sym = data?.symbol || '¥';
  const days = Array.isArray(data?.days) ? data.days : [];
  const bySession = Array.isArray(data?.bySession) ? data.bySession : [];
  const tot = data?.totals || {};
  if (strip) {
    strip.textContent = days.length
      ? `合计 ${usageNum(tot.turns)} 轮 · 缓存命中率 ${Number(tot.cacheHitRatePct || 0).toFixed(1)}% · 预估 ${usageMoney(tot.estimatedCost, sym)}`
      : '尚无按日聚合账单';
  }
  if (!days.length) {
    patchHtmlIfChanged(box, renderAppleEmptyState({ icon: 'chart', title: '所选时间窗内尚无按日账单', hint: '产生对话回复后自动按日与会话写入本地账本' }));
    return;
  }
  let html = '<table><tr><th>日期 (北京时间)</th><th class="num">对话轮数</th><th class="num">未命中输入</th><th class="num">缓存命中</th><th class="num">缓存命中率</th><th class="num">输出</th><th class="num">思考 Token</th><th class="num">当日预估花费</th></tr>';
  for (const d of days) {
    const inTok = Number(d.inputTokens) || 0;
    const hitTok = Number(d.cacheReadTokens) || 0;
    const writeTok = Number(d.cacheWriteTokens) || 0;
    const totIn = inTok + hitTok + writeTok;
    const hitPct = totIn > 0 ? `${((hitTok / totIn) * 100).toFixed(1)}%` : '—';
    html += '<tr>'
      + `<td><b>${esc(d.day)}</b></td>`
      + `<td class="num">${usageNum(d.turns)}</td>`
      + `<td class="num">${usageNum(inTok)}</td>`
      + `<td class="num">${usageNum(hitTok)}</td>`
      + `<td class="num">${esc(hitPct)}</td>`
      + `<td class="num">${usageNum(d.outputTokens)}</td>`
      + `<td class="num">${usageNum(d.reasoningTokens)}</td>`
      + `<td class="num"><b>${usageMoney(d.estimatedCost, sym)}</b></td>`
      + '</tr>';
  }
  html += '</table>';
  if (bySession.length > 0) {
    const topChips = bySession.slice(0, 6).map((s) => {
      const sIn = (Number(s.inputTokens) || 0) + (Number(s.cacheReadTokens) || 0);
      const sHit = sIn > 0 ? `${(((Number(s.cacheReadTokens) || 0) / sIn) * 100).toFixed(0)}%命中` : '';
      return `<span class="pill" style="margin:2px 4px">${esc(usageSessionLabel(s.sessionKey))}：${usageNum(s.turns)}轮 · ${usageMoney(s.estimatedCost, sym)}${sHit ? ` (${esc(sHit)})` : ''}</span>`;
    }).join('');
    html += `<div class="meta" style="padding:8px 10px">窗口内活跃会话消耗 Top：${topChips}</div>`;
  }
  patchHtmlIfChanged(box, html);
}

async function refreshUsageDailyBill() {
  const box = document.getElementById('usageDailyBillBox');
  if (!box) return;
  try {
    const sel = document.getElementById('usageDailyDaysSelect');
    const days = Math.min(365, Math.max(1, Number(sel?.value) || 14));
    const r = await api(`/api/tokens/daily-bill?days=${encodeURIComponent(days)}`);
    if (r?.ok) renderUsageDailyBill(r);
  } catch (err) {
    box.innerHTML = `<span class="meta err">按日账单读取失败：${esc(err?.message ?? err)}</span>`;
  }
}

document.getElementById('usageDailyDaysSelect')?.addEventListener('change', () => {
  void refreshUsageDailyBill();
});

document.getElementById('usageSavingsDailyTurns')?.addEventListener('change', () => {
  void refreshSavingsEstimate();
});

document.getElementById('usageRefresh').addEventListener('click', () => {
  refreshUsage();
  refreshUsageDailyBill();
  refreshUsageChart();
  refreshUsageTurns();
  refreshUsageRecent();
  refreshPromptAudit();
  refreshSavingsEstimate();
  showConsoleToast('用量已刷新');
});
document.getElementById('usageTurnsLoad').addEventListener('click', () => refreshUsageTurns({ animate: true }));
document.getElementById('usageKeySelect').addEventListener('change', (ev) => {
  usageSelectedKey = ev.target.value;
  refreshUsageTurns({ animate: true });
});
document.getElementById('usageClear').addEventListener('click', async () => {
  if (!(await uiConfirm('确定清空 token 用量账本？累计花费与逐轮明细都会被重置清空。'))) return;
  const msg = document.getElementById('usageMsg');
  try {
    const r = await api('/api/tokens/reset', 'POST', {});
    msg.textContent = r.ok ? '✅ 账本已清空' : ('❌ ' + (r.error || '失败'));
    msg.className = r.ok ? 'meta ok' : 'meta err';
  } catch (error) {
    msg.textContent = '❌ ' + (error?.message || '失败');
    msg.className = 'meta err';
  }
  usageSelectedKey = '';
  usageSelectedDayStr = '';
  usageScrubPinnedIdx = -1;
  usageScrubHoverIdx = -1;
  document.getElementById('usageTurnScope').textContent = '—';
  document.getElementById('usageTurns').dataset.loaded = '';
  refreshUsage();
  refreshUsageDailyBill();
  refreshUsageChart({ rollHero: true });
  refreshUsageRecent();
});

function resizeUsageChart() {
  if (usageScrubRuntime && typeof usageScrubRuntime.resize === 'function') {
    usageScrubRuntime.resize();
    usageScrubRuntime.kick();
  }
  syncUsageDaySlider(false);
}

  const __pub = { SVG_NS, refreshUsageChart, resizeUsageChart, usageNum, usageMoney, rerenderUsageSessionNames, refreshUsage, refreshUsageRecent };
  if (AYL) {
    AYL.exportGlobal(__pub, 'usage');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('usage', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
