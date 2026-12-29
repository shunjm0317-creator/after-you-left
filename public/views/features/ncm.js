// ── 网易云接入 · 动态黑胶播放器、同步歌词、小号扫码与一起听面板 ────────────────
(function () {
  window.__ncmFormLoaded = false;
  let ncmLastSnap = null;
  let ncmSnapReceivedAt = 0;
  let ncmQrPollTimer = null;
  let ncmActiveUnikey = '';
  let ncmTickTimer = null;
  let ncmPollTimer = null;
  let ncmPollInFlight = false;
  let ncmEndSyncTriggeredFor = '';
  let ncmLastCardsSig = '';
  let ncmExpandedCardIds = new Set();
  let ncmRailBound = false;
  let ncmRightPaneMode = 'auto'; // 'auto' | 'lyrics' | 'notes'
  let ncmLastSongIdForPane = '';
  let ncmLastLyricsSig = '';
  let ncmLastActiveLyricIdx = -1;
  let ncmLastCurText = '';
  let ncmLyricsUserScrollUntil = 0;
  let ncmScrollAnimRaf = 0;
  let ncmLiveLoopRaf = 0;
  let ncmLastNotesSig = '';

  function cancelLyricsScrollAnim() {
    if (ncmScrollAnimRaf) {
      cancelAnimationFrame(ncmScrollAnimRaf);
      ncmScrollAnimRaf = 0;
    }
  }

  function animateLyricsScrollTo(box, targetTop, { immediate = false } = {}) {
    if (!box) return;
    const clamped = Math.max(0, Math.min(targetTop, Math.max(0, box.scrollHeight - box.clientHeight)));
    cancelLyricsScrollAnim();
    if (immediate) {
      box.scrollTop = clamped;
      return;
    }
    const startTop = box.scrollTop;
    const delta = clamped - startTop;
    if (Math.abs(delta) < 1) {
      box.scrollTop = clamped;
      return;
    }
    const duration = Math.min(680, Math.max(460, 420 + Math.abs(delta) * 0.45));
    const startMs = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - startMs) / duration);
      // 网易云质感：顺滑四次缓出，起滑果断、落位柔和无卡顿
      const eased = 1 - Math.pow(1 - t, 4);
      box.scrollTop = startTop + delta * eased;
      if (t < 1) {
        ncmScrollAnimRaf = requestAnimationFrame(step);
      } else {
        ncmScrollAnimRaf = 0;
      }
    };
    ncmScrollAnimRaf = requestAnimationFrame(step);
  }

  function getNcmLivePosSec(snap) {
    const room = snap?.room;
    if (!room) return 0;
    const dur = Number(room.durationSec || 0);
    let pos = Number(room.positionSec || 0);
    if (room.active && room.playing && ncmSnapReceivedAt > 0) {
      pos += Math.max(0, (Date.now() - ncmSnapReceivedAt) / 1000);
      if (dur > 0) pos = Math.min(dur, pos);
    }
    return Math.max(0, pos);
  }

  function findActiveLyricIndex(lines, posSec) {
    if (!Array.isArray(lines) || !lines.length) return -1;
    const pos = Math.max(0, Number(posSec) || 0);
    let idx = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (Number(lines[i]?.timeSec) <= pos + 0.25) idx = i;
      else break;
    }
    return idx;
  }

  function updateNcmLiveClockAndLyrics(snap, { forceScroll = false } = {}) {
    if (!snap?.room) return;
    const room = snap.room;
    const dur = Number(room.durationSec || 0);
    const pos = getNcmLivePosSec(snap);
    const curText = fmtMmSs(pos);
    if (curText !== ncmLastCurText) {
      ncmLastCurText = curText;
      const curEl = document.getElementById('ncmTimeCur');
      if (curEl) curEl.textContent = curText;
    }
    const fillEl = document.getElementById('ncmProgressFill');
    if (fillEl && dur > 0) {
      fillEl.style.width = `${Math.min(100, Math.max(0, (pos / dur) * 100)).toFixed(3)}%`;
    }

    // 曲目自然播完到尾时立刻拉取一次后端同步，秒切下一首
    const sid = String(room.songId || '');
    if (room.active && room.playing && dur > 5 && pos >= dur - 0.25 && sid && ncmEndSyncTriggeredFor !== sid) {
      ncmEndSyncTriggeredFor = sid;
      setTimeout(() => void refreshNcmAdmin({ fillForm: false }), 900);
    }

    const lyricsEl = document.getElementById('ncmLyricsBox');
    if (!lyricsEl || lyricsEl.hidden) return;
    const fullLines = Array.isArray(snap.lyrics?.lines) && snap.lyrics.lines.length
      ? snap.lyrics.lines
      : (Array.isArray(snap.lyrics?.window) ? snap.lyrics.window : []);
    if (!fullLines.length || isInstrumentalLyrics(fullLines)) return;

    const lineNodes = lyricsEl.querySelectorAll('.ncm-lyric-line[data-lidx]');
    if (!lineNodes.length) return;
    const nextIdx = findActiveLyricIndex(fullLines, pos);
    const activeNode = lineNodes[nextIdx] || null;

    // 逐句推进：平滑更新当前高亮行 + 级联错峰滑移（38% 网易云黄金视点）
    if (nextIdx !== ncmLastActiveLyricIdx || forceScroll) {
      ncmLastActiveLyricIdx = nextIdx;
      lineNodes.forEach((node, i) => {
        const dist = Math.abs(i - nextIdx);
        const isCur = i === nextIdx;
        node.style.setProperty('--lyr-delay', `${Math.min(5, dist) * 24}ms`);
        node.classList.toggle('is-current', isCur);
        node.classList.toggle('is-active', isCur);
        node.classList.toggle('is-passed', i < nextIdx);
        node.classList.toggle('is-near', !isCur && dist === 1);
        node.classList.toggle('is-far', !isCur && dist >= 2);
        if (!isCur) node.style.removeProperty('--lyr-p');
      });

      if (activeNode && (forceScroll || Date.now() > ncmLyricsUserScrollUntil)) {
        const targetTop = activeNode.offsetTop - (lyricsEl.clientHeight * 0.36) + (activeNode.offsetHeight * 0.5);
        animateLyricsScrollTo(lyricsEl, targetTop, { immediate: forceScroll });
      }
    }

    // 60fps 网易云风格当前句从左到右高亮扫字进度
    if (activeNode) {
      const curT = Number(fullLines[nextIdx]?.timeSec) || 0;
      const nextT = nextIdx + 1 < fullLines.length
        ? Number(fullLines[nextIdx + 1]?.timeSec)
        : (dur > curT ? dur : curT + 4.5);
      const lineDur = Math.max(0.8, Math.min(10, (nextT - curT) * 0.92));
      const pct = Math.max(0, Math.min(100, ((pos - curT) / lineDur) * 100));
      activeNode.style.setProperty('--lyr-p', `${pct.toFixed(1)}%`);
    }
  }

  function isNcmPageVisible() {
    if (document.hidden) return false;
    return typeof window.isBlueprintSubViewActive === 'function'
      ? window.isBlueprintSubViewActive('ncm')
      : (typeof currentConsolePage !== 'undefined' && currentConsolePage === 'ncm');
  }

  function ensureNcmLiveRafLoop() {
    if (ncmLiveLoopRaf) return;
    const tick = () => {
      if (!isNcmPageVisible() || !ncmLastSnap?.room?.active || !ncmLastSnap?.room?.playing) {
        ncmLiveLoopRaf = 0;
        return;
      }
      updateNcmLiveClockAndLyrics(ncmLastSnap);
      ncmLiveLoopRaf = requestAnimationFrame(tick);
    };
    ncmLiveLoopRaf = requestAnimationFrame(tick);
  }

  function splitTagTokens(raw, sepRe, maxCount = 4) {
    return String(raw || '')
      .split(sepRe)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, maxCount);
  }

  function isInstrumentalLyrics(win) {
    if (!Array.isArray(win) || !win.length) return false;
    if (win.length > 2) return false;
    return win.every((l) => /^(?:纯音乐|请欣赏|纯音乐[，,\s]*请欣赏|无歌词|instrumental)/i.test(String(l?.text || '').trim()));
  }

  function syncNcmRightPaneVisibility(activePane) {
    const lyricsEl = document.getElementById('ncmLyricsBox');
    const notesEl = document.getElementById('ncmNotesPane');
    const tabsEl = document.getElementById('ncmRightTabs');
    const showNotes = activePane === 'notes';
    if (lyricsEl) lyricsEl.hidden = showNotes;
    if (notesEl) notesEl.hidden = !showNotes;
    if (tabsEl) {
      tabsEl.querySelectorAll('[data-ncm-pane]').forEach((btn) => {
        const on = btn.getAttribute('data-ncm-pane') === activePane;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
      });
    }
  }

  function fmtMmSs(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function fmtCardDate(ts) {
    const n = Number(ts) || 0;
    if (!n) return '';
    try {
      const d = new Date(n);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      return `${mm}-${dd} ${hh}:${mi}`;
    } catch {
      return '';
    }
  }

  function syncNcmWidgetDots(rail) {
    const dotsEl = document.getElementById('ncmCardsDots');
    if (!rail || !dotsEl) return;
    const cards = rail.querySelectorAll('.ncm-widget-card');
    if (cards.length <= 1) return;
    const railRect = rail.getBoundingClientRect();
    const centerX = railRect.left + railRect.width / 2;
    let bestIdx = 0;
    let bestDist = Infinity;
    cards.forEach((el, idx) => {
      const r = el.getBoundingClientRect();
      const d = Math.abs((r.left + r.width / 2) - centerX);
      if (d < bestDist) { bestDist = d; bestIdx = idx; }
    });
    dotsEl.querySelectorAll('.ncm-widget-dot').forEach((dot, idx) => {
      dot.classList.toggle('is-active', idx === bestIdx);
    });
  }

  function bindNcmWidgetRailInteractions() {
    if (ncmRailBound) return;
    const rail = document.getElementById('ncmCardsGrid');
    const prevBtn = document.getElementById('ncmCardPrevBtn');
    const nextBtn = document.getElementById('ncmCardNextBtn');
    if (!rail) return;
    ncmRailBound = true;

    let dragging = false;
    let dragged = false;
    let startX = 0;
    let startScrollLeft = 0;

    rail.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      dragging = true;
      dragged = false;
      startX = e.clientX;
      startScrollLeft = rail.scrollLeft;
      rail.classList.add('is-dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 6) dragged = true;
      if (dragged) rail.scrollLeft = startScrollLeft - dx;
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      rail.classList.remove('is-dragging');
      setTimeout(() => { dragged = false; }, 60);
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    rail.addEventListener('wheel', (e) => {
      if (rail.scrollWidth <= rail.clientWidth + 4) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const atStart = rail.scrollLeft <= 1 && e.deltaY < 0;
        const atEnd = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2 && e.deltaY > 0;
        if (!atStart && !atEnd) {
          e.preventDefault();
          rail.scrollBy({ left: e.deltaY * 1.4, behavior: 'smooth' });
        }
      }
    }, { passive: false });

    rail.addEventListener('scroll', () => syncNcmWidgetDots(rail), { passive: true });

    rail.addEventListener('click', (e) => {
      if (dragged) return;
      const card = e.target.closest('.ncm-widget-card');
      if (!card) return;
      const sid = card.getAttribute('data-sid') || '';
      if (!sid) return;
      const expanded = card.classList.toggle('is-expanded');
      if (expanded) ncmExpandedCardIds.add(sid);
      else ncmExpandedCardIds.delete(sid);
      const toggleLabel = card.querySelector('.ncm-widget-expand-label');
      if (toggleLabel) toggleLabel.textContent = expanded ? '收起详情' : '轻点展开完整听感';
    });

    const scrollByCard = (dir) => {
      const card = rail.querySelector('.ncm-widget-card');
      const step = card ? (card.offsetWidth + 16) : 312;
      rail.scrollBy({ left: dir * step, behavior: 'smooth' });
    };
    prevBtn?.addEventListener('click', () => scrollByCard(-1));
    nextBtn?.addEventListener('click', () => scrollByCard(1));
  }

  function renderNcmWidgetCards(snap) {
    const cardsGrid = document.getElementById('ncmCardsGrid');
    const countBadge = document.getElementById('ncmCardsCountBadge');
    const navWrap = document.getElementById('ncmWidgetNav');
    const dotsEl = document.getElementById('ncmCardsDots');
    if (!cardsGrid) return;
    bindNcmWidgetRailInteractions();

    const list = Array.isArray(snap.recentCards) ? snap.recentCards : [];
    const totalCount = Number(snap.songCardsCount ?? list.length) || 0;
    if (countBadge) countBadge.textContent = `${totalCount} 首`;

    const sig = list.map((c) => `${c.songId}:${c.listenedAt || 0}:${c.listenCount || 1}:${c.climaxSec || 0}:${c.name || ''}:${c.artist || ''}:${(c.coverDataUrl || '').length}:${(c.summary || '').length}:${(c.lyricsTheme || '').length}:${(c.highlight || '').length}`).join('|');
    if (sig === ncmLastCardsSig && cardsGrid.children.length > 0) return;
    ncmLastCardsSig = sig;

    if (!list.length) {
      if (navWrap) navWrap.hidden = true;
      if (dotsEl) { dotsEl.hidden = true; dotsEl.innerHTML = ''; }
      cardsGrid.innerHTML = '<div class="meta">暂无已缓存的听感卡片（听过的 Song ID 会自动永久保存在这里）</div>';
      return;
    }

    if (navWrap) navWrap.hidden = list.length <= 1;
    cardsGrid.innerHTML = list.map((c, idx) => {
      const sid = String(c.songId || '');
      const expanded = ncmExpandedCardIds.has(sid);
      const hasCover = Boolean(c.coverDataUrl);
      const title = c.name || (`Song ${sid}`);
      const sub = [c.artist, c.album].filter(Boolean).join(' · ') || `ID ${sid}`;
      const listenCount = Math.max(1, Number(c.listenCount) || 1);
      const durText = c.durationSec > 0 ? fmtMmSs(c.durationSec) : '';
      const climaxText = Number(c.climaxSec) > 0 ? fmtMmSs(c.climaxSec) : '';
      const dateText = fmtCardDate(c.lastListenedAt || c.listenedAt);
      const topTag = c.style || c.mood || '已收录听感';
      const rightTag = `共听 ${listenCount} 次${durText ? ` · ${durText}` : ''}`;
      const detailItems = [
        c.lyricsTheme ? `<div class="ncm-widget-detail-row"><span class="ncm-widget-detail-key">歌词意境</span><span class="ncm-widget-detail-val">${esc(c.lyricsTheme)}</span></div>` : '',
        c.highlight ? `<div class="ncm-widget-detail-row"><span class="ncm-widget-detail-key">高潮记忆${climaxText ? ` (${esc(climaxText)})` : ''}</span><span class="ncm-widget-detail-val">${esc(c.highlight)}</span></div>` : (climaxText ? `<div class="ncm-widget-detail-row"><span class="ncm-widget-detail-key">高潮时间</span><span class="ncm-widget-detail-val">${esc(climaxText)}</span></div>` : ''),
        c.vocals ? `<div class="ncm-widget-detail-row"><span class="ncm-widget-detail-key">人声器乐</span><span class="ncm-widget-detail-val">${esc(c.vocals)}</span></div>` : '',
        c.rhythm ? `<div class="ncm-widget-detail-row"><span class="ncm-widget-detail-key">节奏编曲</span><span class="ncm-widget-detail-val">${esc(c.rhythm)}</span></div>` : '',
      ].filter(Boolean).join('');
      const hasExtra = Boolean(detailItems) || String(c.summary || '').length > 68;
      return `<article class="ncm-widget-card${hasCover ? ' has-cover' : ''}${expanded ? ' is-expanded' : ''}" data-sid="${esc(sid)}" data-idx="${idx}">`
        + (hasCover ? `<div class="ncm-widget-bg" style="background-image:url('${c.coverDataUrl}')"></div>` : '<div class="ncm-widget-bg is-fallback"></div>')
        + `<div class="ncm-widget-hero">`
        + (hasCover
          ? `<img class="ncm-widget-cover" src="${c.coverDataUrl}" alt="${esc(title)}" loading="lazy">`
          : `<div class="ncm-widget-cover is-fallback" aria-hidden="true">♪</div>`)
        + `<div class="ncm-widget-top-bar">`
        + `<span class="ncm-widget-pill">${esc(topTag.slice(0, 18))}</span>`
        + `<span class="ncm-widget-pill is-time">${esc(rightTag)}</span>`
        + `</div>`
        + `</div>`
        + `<div class="ncm-widget-glass">`
        + `<div class="ncm-widget-head">`
        + `<div class="ncm-widget-title" title="${esc(title)}">${esc(title)}</div>`
        + `<div class="ncm-widget-sub" title="${esc(sub)}">${esc(sub)}</div>`
        + `</div>`
        + (c.mood ? `<div class="ncm-widget-mood">${esc(c.mood)}</div>` : '')
        + (c.summary ? `<div class="ncm-widget-summary">${esc(c.summary)}</div>` : '<div class="ncm-widget-summary is-muted">已缓存该曲目听感卡片</div>')
        + (detailItems ? `<div class="ncm-widget-details">${detailItems}</div>` : '')
        + `<div class="ncm-widget-foot">`
        + `<span>${esc(dateText || `ID ${sid}`)}</span>`
        + (hasExtra ? `<span class="ncm-widget-expand-label">${expanded ? '收起详情' : '轻点展开完整听感'}</span>` : '<span>0 音频消耗</span>')
        + `</div>`
        + `</div>`
        + `</article>`;
    }).join('');

    if (dotsEl) {
      if (list.length > 1) {
        dotsEl.hidden = false;
        dotsEl.innerHTML = list.map((_, idx) => `<button type="button" class="ncm-widget-dot${idx === 0 ? ' is-active' : ''}" data-dot-idx="${idx}" aria-label="第 ${idx + 1} 张卡片"></button>`).join('');
        dotsEl.querySelectorAll('.ncm-widget-dot').forEach((dot) => {
          dot.addEventListener('click', () => {
            const idx = Number(dot.getAttribute('data-dot-idx')) || 0;
            const target = cardsGrid.querySelector(`.ncm-widget-card[data-idx="${idx}"]`);
            target?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
          });
        });
      } else {
        dotsEl.hidden = true;
        dotsEl.innerHTML = '';
      }
    }
    syncNcmWidgetDots(cardsGrid);
  }

  function stopNcmQrPoll() {
    if (ncmQrPollTimer) { clearInterval(ncmQrPollTimer); ncmQrPollTimer = null; }
  }

  function renderNcmStage(snap) {
    if (!snap) return;
    const stageEl = document.getElementById('section-ncm-stage');
    const backdropImg = document.getElementById('ncmBackdropImg');
    const navBadge = document.getElementById('navNcmBadge');
    const stageBadge = document.getElementById('ncmStageBadge');
    const roomMetaBadge = document.getElementById('ncmRoomMetaBadge');
    const hookBadge = document.getElementById('ncmClientHookBadge');
    const vinyl = document.getElementById('ncmVinylDisc');
    const coverImg = document.getElementById('ncmCoverImg');
    const fallback = document.getElementById('ncmVinylFallback');
    const titleEl = document.getElementById('ncmTrackTitle');
    const artistEl = document.getElementById('ncmTrackArtist');
    const statsEl = document.getElementById('ncmTrackStats');
    const fillEl = document.getElementById('ncmProgressFill');
    const climaxDotEl = document.getElementById('ncmClimaxDot');
    const climaxHintEl = document.getElementById('ncmClimaxHint');
    const curEl = document.getElementById('ncmTimeCur');
    const durEl = document.getElementById('ncmTimeDur');
    const pillsEl = document.getElementById('ncmTrackCardPills');
    const lyricsEl = document.getElementById('ncmLyricsBox');
    const notesEl = document.getElementById('ncmNotesPane');
    const rightHintEl = document.getElementById('ncmRightHintBadge');
    const copyInviteBtn = document.getElementById('ncmStageCopyInviteBtn');
    const stageNextBtn = document.getElementById('ncmStageNextBtn');

    const room = snap.room;
    const inRoom = Boolean(room && room.active);
    const playing = Boolean(inRoom && room.playing);
    const card = room?.cachedCard || null;
    const songIdNow = String(room?.songId || '');
    if (songIdNow !== ncmLastSongIdForPane) {
      ncmLastSongIdForPane = songIdNow;
      ncmRightPaneMode = 'auto';
    }

    if (navBadge) {
      if (!snap.loggedIn) navBadge.textContent = '扫码';
      else if (playing) navBadge.textContent = '听歌中';
      else if (inRoom) navBadge.textContent = '在房';
      else navBadge.textContent = '空闲';
    }
    if (stageBadge) {
      stageBadge.textContent = playing ? '一起听 · 播放中' : (inRoom ? '一起听 · 已暂停' : (snap.clientRunning ? '本机网易云运行中' : '未在房间'));
      stageBadge.className = 'v2-op-badge ncm-glass-badge' + (playing ? ' is-high' : (inRoom ? ' is-mid' : ''));
    }
    if (roomMetaBadge) {
      const metaParts = [];
      if (inRoom && Number(room.userCount) > 0) metaParts.push(`${room.userCount} 人同听`);
      if (inRoom && Array.isArray(room.queueIds) && room.queueIds.length > 0) metaParts.push(`队列 ${room.queueIds.length} 首`);
      if (metaParts.length) {
        roomMetaBadge.textContent = metaParts.join(' · ');
        roomMetaBadge.hidden = false;
      } else {
        roomMetaBadge.hidden = true;
      }
    }
    if (hookBadge) {
      hookBadge.textContent = snap.clientRunning
        ? '本机 10s 监控中'
        : (snap.config?.processHookEnabled ? '进程钩子静默待命' : '进程钩子已关');
      hookBadge.className = 'v2-op-badge ncm-glass-badge' + (snap.clientRunning ? ' is-mid' : '');
    }

    const isActivelySpinning = playing || Boolean(snap.localTrack?.playing);
    if (vinyl) vinyl.classList.toggle('is-playing', isActivelySpinning);
    if (stageEl) stageEl.classList.toggle('is-playing-stage', isActivelySpinning);
    if (stageNextBtn) stageNextBtn.disabled = !inRoom;
    if (copyInviteBtn) {
      copyInviteBtn.hidden = !(inRoom && room.inviteUrl);
      copyInviteBtn.dataset.inviteUrl = inRoom && room.inviteUrl ? String(room.inviteUrl) : '';
    }

    const showTitle = (inRoom && room.name) || snap.localTrack?.title || '暂未播放歌曲';
    const showArtist = (inRoom && room.artist)
      ? `${room.artist}${room.album ? ` · ${room.album}` : ''}`
      : (snap.localTrack?.artist || '开启一起听或在 QQ 发送网易云链接后，这里会实时展示歌曲与滚动歌词');

    if (titleEl) {
      titleEl.textContent = showTitle;
      titleEl.title = showTitle;
    }
    if (artistEl) {
      artistEl.textContent = showArtist;
      artistEl.title = showArtist;
    }

    if (coverImg && fallback) {
      const dataUrl = inRoom ? String(room.coverDataUrl || '') : '';
      if (dataUrl) {
        if (coverImg.getAttribute('data-sid') !== songIdNow) {
          coverImg.setAttribute('data-sid', songIdNow);
          coverImg.src = dataUrl;
          if (backdropImg) {
            backdropImg.style.backgroundImage = `url('${dataUrl}')`;
            backdropImg.classList.add('has-art');
          }
        }
        coverImg.hidden = false;
        fallback.hidden = true;
      } else {
        coverImg.hidden = true;
        fallback.hidden = false;
        if (backdropImg) {
          backdropImg.style.backgroundImage = '';
          backdropImg.classList.remove('has-art');
        }
      }
    }

    const dur = Number(room?.durationSec || 0);
    const pos = getNcmLivePosSec(snap);
    if (curEl) curEl.textContent = fmtMmSs(pos);
    if (durEl) durEl.textContent = fmtMmSs(dur);
    if (fillEl) fillEl.style.width = dur > 0 ? `${Math.min(100, Math.max(0, (pos / dur) * 100)).toFixed(2)}%` : '0%';

    const climaxSec = Number(card?.climaxSec || 0);
    if (climaxDotEl && climaxHintEl) {
      if (dur > 0 && climaxSec > 0 && climaxSec < dur) {
        const pct = Math.min(98, Math.max(2, (climaxSec / dur) * 100));
        climaxDotEl.style.left = `${pct.toFixed(1)}%`;
        climaxDotEl.title = `高潮记忆点 ${fmtMmSs(climaxSec)}`;
        climaxDotEl.hidden = false;
        climaxHintEl.textContent = `高潮 ${fmtMmSs(climaxSec)}`;
        climaxHintEl.hidden = false;
      } else {
        climaxDotEl.hidden = true;
        climaxHintEl.hidden = true;
      }
    }

    if (statsEl) {
      if (card) {
        const cnt = Math.max(1, Number(card.listenCount) || 1);
        statsEl.innerHTML = [
          `<span class="ncm-stat-pill is-accent">已缓存 · 0 音频消耗</span>`,
          `<span class="ncm-stat-pill">共听 ${cnt} 次</span>`,
        ].join('');
      } else if (inRoom && songIdNow) {
        statsEl.innerHTML = '<span class="ncm-stat-pill">实时解析中</span>';
      } else {
        statsEl.innerHTML = '';
      }
    }

    if (pillsEl) {
      if (card) {
        const styleTags = splitTagTokens(card.style, /[/、|]/, 3);
        const moodTags = splitTagTokens(card.mood, /[,，/]/, 4);
        const chips = [
          ...styleTags.map((t) => `<span class="ncm-tag-pill is-style" title="${esc(t)}">${esc(t)}</span>`),
          ...moodTags.map((t) => `<span class="ncm-tag-pill is-mood" title="${esc(t)}">${esc(t)}</span>`),
        ];
        pillsEl.innerHTML = chips.join('');
        pillsEl.hidden = !chips.length;
      } else {
        pillsEl.innerHTML = '';
        pillsEl.hidden = true;
      }
    }

    const fullLines = Array.isArray(snap.lyrics?.lines) && snap.lyrics.lines.length
      ? snap.lyrics.lines
      : (Array.isArray(snap.lyrics?.window) ? snap.lyrics.window : []);
    const instrumental = isInstrumentalLyrics(fullLines);
    const hasVocalLyrics = fullLines.length > 0 && !instrumental;
    const activeNotesCard = card || (!inRoom && Array.isArray(snap.recentCards) && snap.recentCards[0]) || null;

    // Smart auto-selection: vocal songs default to Lyrics; instrumental songs with cached notes default to Notes so right pane is NEVER empty!
    const effectivePane = ncmRightPaneMode === 'auto'
      ? (hasVocalLyrics ? 'lyrics' : (activeNotesCard ? 'notes' : 'lyrics'))
      : ncmRightPaneMode;
    syncNcmRightPaneVisibility(effectivePane);

    if (rightHintEl) {
      if (effectivePane === 'notes') {
        rightHintEl.textContent = instrumental
          ? '纯音乐 · AI 听感手记'
          : (card ? '当前曲目听感手记' : (activeNotesCard ? `最近听过 · ${activeNotesCard.name || ''}` : '等待听感积累'));
      } else if (hasVocalLyrics) {
        rightHintEl.textContent = playing ? '实时联动同步中' : '歌词已就绪';
      } else if (instrumental) {
        rightHintEl.textContent = '纯音乐 · 静心欣赏';
      } else {
        rightHintEl.textContent = '等待同步';
      }
    }

    if (lyricsEl) {
      const lyrSig = instrumental
        ? `inst:${songIdNow}:${showTitle}`
        : (hasVocalLyrics ? `full:${songIdNow}:${fullLines.length}:${fullLines[0]?.text || ''}` : `empty:${inRoom ? '1' : '0'}`);
      const rebuiltLyrics = lyrSig !== ncmLastLyricsSig;
      if (rebuiltLyrics) {
        ncmLastLyricsSig = lyrSig;
        ncmLastActiveLyricIdx = -1;
        if (hasVocalLyrics) {
          lyricsEl.innerHTML = `<div class="ncm-lyrics-flow is-scrollable">${fullLines.map((l, idx) =>
            `<div class="ncm-lyric-line is-far" data-lidx="${idx}">`
            + `<span class="ncm-lyric-main">${esc(l.text)}</span>`
            + (l.trans ? `<span class="ncm-lyric-trans">${esc(l.trans)}</span>` : '')
            + `</div>`
          ).join('')}</div>`;
        } else if (instrumental) {
          const moodLine = card?.mood || card?.style || '器乐氛围 · 沉浸聆听中';
          lyricsEl.innerHTML = `<div class="ncm-lyric-empty-stage is-instrumental">`
            + `<div class="ncm-inst-waves" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>`
            + `<strong>纯音乐 · 请静心欣赏</strong>`
            + `<span>${esc(moodLine)}</span>`
            + `</div>`;
        } else {
          lyricsEl.innerHTML = `<div class="ncm-lyric-empty-stage">`
            + `<span class="ncm-ambient-rings" aria-hidden="true"><span></span><span></span></span>`
            + `<strong>${inRoom ? '正在同步逐字歌词…' : '等待同步播放进度与歌词'}</strong>`
            + `<span>${inRoom ? '当前曲目暂无同步歌词，可切换上方「听感手记」查看赏析' : '在网易云发起「一起听」或发送歌曲链接即可点亮实时舞台'}</span>`
            + `</div>`;
        }
      }
      if (hasVocalLyrics && !lyricsEl.hidden) {
        updateNcmLiveClockAndLyrics(snap, { forceScroll: rebuiltLyrics });
      }
    }
    if (inRoom && playing && isNcmPageVisible()) {
      ensureNcmLiveRafLoop();
    }

    if (notesEl) {
      const noteSig = activeNotesCard
        ? `${activeNotesCard.songId}:${instrumental ? 1 : 0}:${(activeNotesCard.summary || '').length}:${(activeNotesCard.highlight || '').length}`
        : 'none';
      if (noteSig !== ncmLastNotesSig) {
        ncmLastNotesSig = noteSig;
        if (activeNotesCard) {
          const subTitle = [activeNotesCard.artist, activeNotesCard.album].filter(Boolean).join(' · ');
          const gridCards = [
            activeNotesCard.highlight
              ? `<div class="ncm-note-tile"><span class="ncm-note-label">高潮瞬间${Number(activeNotesCard.climaxSec) > 0 ? ` · ${fmtMmSs(activeNotesCard.climaxSec)}` : ''}</span><p>${esc(activeNotesCard.highlight)}</p></div>`
              : '',
            activeNotesCard.lyricsTheme
              ? `<div class="ncm-note-tile"><span class="ncm-note-label">意境主题</span><p>${esc(activeNotesCard.lyricsTheme)}</p></div>`
              : '',
            activeNotesCard.vocals
              ? `<div class="ncm-note-tile"><span class="ncm-note-label">人声与音色</span><p>${esc(activeNotesCard.vocals)}</p></div>`
              : '',
            activeNotesCard.rhythm
              ? `<div class="ncm-note-tile"><span class="ncm-note-label">编曲与律动</span><p>${esc(activeNotesCard.rhythm)}</p></div>`
              : '',
          ].filter(Boolean).join('');
          notesEl.innerHTML = (instrumental
            ? `<div class="ncm-inst-banner"><span class="ncm-inst-dot" aria-hidden="true"></span><strong>纯音乐，请欣赏</strong><span>已自动展开本曲 AI 听感手记</span></div>`
            : (!card && activeNotesCard.name
              ? `<div class="ncm-inst-banner"><span class="ncm-inst-dot" aria-hidden="true"></span><strong>最近共听 · ${esc(activeNotesCard.name)}</strong><span>${esc(subTitle)}</span></div>`
              : ''))
            + (activeNotesCard.summary
              ? `<div class="ncm-note-summary"><span class="ncm-note-label">听感手记</span><p>${esc(activeNotesCard.summary)}</p></div>`
              : '')
            + (gridCards ? `<div class="ncm-note-grid">${gridCards}</div>` : '');
        } else {
          notesEl.innerHTML = `<div class="ncm-lyric-empty-stage">`
            + `<span class="ncm-ambient-rings" aria-hidden="true"><span></span><span></span></span>`
            + `<strong>暂无本曲听感手记</strong>`
            + `<span>共听完一首歌或解析单曲链接后，猫猫会自动生成完整听感卡片</span>`
            + `</div>`;
        }
      }
    }

    const accEl = document.getElementById('ncmAccountStatus');
    const accSec = document.getElementById('section-ncm-account');
    const qrStage = document.getElementById('ncmQrStage');
    const logoutBtn = document.getElementById('ncmLogoutBtn');
    const leaveBtn = document.getElementById('ncmRoomLeaveBtn');
    const inviteEl = document.getElementById('ncmRoomInviteRow');
    if (accEl) {
      accEl.textContent = snap.loggedIn
        ? `已登录小号：${snap.account?.nickname || '网易云用户'}（UID ${snap.account?.userId || ''} · ${snap.account?.vipType ? 'VIP' : '非 VIP'}）`
        : '尚未登录网易云小号（请使用独立小号扫码，避免主号风控）。';
    }
    if (accSec) accSec.classList.toggle('is-connected-compact', Boolean(snap.loggedIn));
    if (qrStage && snap.loggedIn && !ncmActiveUnikey) qrStage.hidden = true;
    if (logoutBtn) logoutBtn.hidden = !snap.loggedIn;
    if (leaveBtn) leaveBtn.hidden = !inRoom;
    if (inviteEl) {
      if (inRoom && room.inviteUrl) {
        inviteEl.hidden = false;
        inviteEl.innerHTML = `当前房间：<code>${esc(room.roomId)}</code> · 邀请链接：<code>${esc(room.inviteUrl)}</code>`;
      } else {
        inviteEl.hidden = true;
      }
    }
    const onNcm = typeof window.isBlueprintSubViewActive === 'function' ? window.isBlueprintSubViewActive('ncm') : (typeof currentConsolePage === 'string' && currentConsolePage === 'ncm');
    if (onNcm && typeof window.syncActivePageSubTabs === 'function') {
      window.syncActivePageSubTabs('ncm');
    }

    renderNcmWidgetCards(snap);

    const logsBox = document.getElementById('ncmLogsBox');
    if (logsBox) {
      const logs = Array.isArray(snap.logs) ? snap.logs : [];
      logsBox.textContent = logs.length ? logs.map((x) => x.text || x).join('\n') : '暂无运行日志';
    }
  }

  function hydrateNcmForm(cfg) {
    if (!cfg) return;
    const setCk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    setCk('ncmCfgEnabled', cfg.enabled);
    setCk('ncmCfgHook', cfg.processHookEnabled);
    setCk('ncmCfgSoloOpen', cfg.notifyOnSoloOpen);
    setCk('ncmCfgAutoStop', cfg.autoStopOnClientExit);
    setCk('ncmCfgAutoLink', cfg.autoReactOnLink);
    setVal('ncmCfgClientPath', cfg.clientPath || '');
    setVal('ncmCfgSoloCdMin', cfg.soloOpenCooldownMin ?? 30);
    setVal('ncmCfgDebounceSec', cfg.trackChangeDebounceSec ?? 15);
    setVal('ncmCfgListenClipSec', cfg.listenClipSec ?? 0);
  }

  async function refreshNcmAdmin({ fillForm = false } = {}) {
    if (ncmPollInFlight && !fillForm) return;
    ncmPollInFlight = true;
    try {
      const r = await api('/api/ncm/status');
      if (!r?.ok) return;
      ncmLastSnap = r;
      ncmSnapReceivedAt = Date.now();
      if (r.room?.songId && String(r.room.songId) !== ncmEndSyncTriggeredFor) {
        ncmEndSyncTriggeredFor = '';
      }
      renderNcmStage(r);
      if (fillForm || !window.__ncmFormLoaded) {
        hydrateNcmForm(r.config);
        window.__ncmFormLoaded = true;
      }
    } catch {} finally {
      ncmPollInFlight = false;
    }
  }
  window.refreshNcmAdmin = refreshNcmAdmin;

  // 手动滚动歌词时立即取消自动补间并暂缓 4 秒自动居中，方便自由翻看
  document.getElementById('ncmLyricsBox')?.addEventListener('wheel', () => {
    cancelLyricsScrollAnim();
    ncmLyricsUserScrollUntil = Date.now() + 4000;
  }, { passive: true });
  document.getElementById('ncmLyricsBox')?.addEventListener('touchstart', () => {
    cancelLyricsScrollAnim();
    ncmLyricsUserScrollUntil = Date.now() + 4000;
  }, { passive: true });

  // 回到网易云页或切回前景时立刻唤醒 60fps 顺滑歌词循环
  ncmTickTimer = setInterval(() => {
    if (isNcmPageVisible() && ncmLastSnap?.room?.active && ncmLastSnap?.room?.playing) {
      ensureNcmLiveRafLoop();
    }
  }, 500);

  // 3.5 秒轻量后台联动同步（自动感知网易云切歌、拖动进度、暂停/继续与房间状态）
  ncmPollTimer = setInterval(() => {
    if (isNcmPageVisible()) {
      void refreshNcmAdmin({ fillForm: false });
    }
  }, 3500);

  document.getElementById('ncmRefreshBtn')?.addEventListener('click', () => {
    void refreshNcmAdmin({ fillForm: true });
    showConsoleToast('✅ 已刷新网易云状态');
  });

  document.getElementById('ncmRightTabs')?.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('[data-ncm-pane]');
    if (!btn) return;
    const mode = btn.getAttribute('data-ncm-pane');
    if (mode !== 'lyrics' && mode !== 'notes') return;
    ncmRightPaneMode = mode;
    if (ncmLastSnap) {
      renderNcmStage(ncmLastSnap);
      if (mode === 'lyrics') updateNcmLiveClockAndLyrics(ncmLastSnap, { forceScroll: true });
    } else {
      syncNcmRightPaneVisibility(mode);
    }
  });

  document.getElementById('ncmStageNextBtn')?.addEventListener('click', async () => {
    const r = await api('/api/ncm/queue', 'POST', { action: 'next' });
    if (r?.ok) {
      showConsoleToast('⏭ 已发送切歌指令');
      setTimeout(() => void refreshNcmAdmin({ fillForm: false }), 650);
    } else {
      showConsoleToast('❌ 切歌失败：' + (r?.error || '当前未在房间'));
    }
  });

  document.getElementById('ncmStageCopyInviteBtn')?.addEventListener('click', async (ev) => {
    const url = ev.currentTarget?.dataset?.inviteUrl || ncmLastSnap?.room?.inviteUrl || '';
    if (!url) return showConsoleToast('当前暂无邀请链接');
    const ok = typeof window.copyTextWithFallback === 'function' ? await window.copyTextWithFallback(url) : false;
    showConsoleToast(ok ? '✅ 已复制一起听邀请链接' : '⚠️ 复制失败，可在下方房间区手动复制');
  });

  document.getElementById('ncmStageJumpRoomBtn')?.addEventListener('click', () => {
    const sec = document.getElementById('section-ncm-room');
    if (sec) {
      sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => document.getElementById('ncmQueueInput')?.focus?.(), 320);
    }
  });

  document.getElementById('ncmQrStartBtn')?.addEventListener('click', async () => {
    const stage = document.getElementById('ncmQrStage');
    const img = document.getElementById('ncmQrImg');
    const title = document.getElementById('ncmQrTitle');
    const hint = document.getElementById('ncmQrHint');
    stopNcmQrPoll();
    try {
      const r = await api('/api/ncm/qr/create', 'POST', {});
      if (!r?.ok || !r.unikey) throw new Error(r?.error || '生成二维码失败');
      ncmActiveUnikey = r.unikey;
      if (img && r.image) img.src = r.image;
      if (title) title.textContent = '请使用网易云小号手机 App 扫码';
      if (hint) hint.textContent = '扫码后在手机点击确认，页面会自动完成绑定。';
      if (stage) stage.hidden = false;
      ncmQrPollTimer = setInterval(async () => {
        if (!ncmActiveUnikey) return;
        try {
          const p = await api('/api/ncm/qr/check', 'POST', { unikey: ncmActiveUnikey });
          if (p?.loggedIn) {
            stopNcmQrPoll();
            ncmActiveUnikey = '';
            if (stage) stage.hidden = true;
            showConsoleToast('✅ 网易云小号登录成功');
            void refreshNcmAdmin({ fillForm: false });
          } else if (p?.code === 800) {
            stopNcmQrPoll();
            if (title) title.textContent = '二维码已过期，请重新点击生成';
          } else if (p?.code === 802 && title) {
            title.textContent = '已扫码，请在手机端点击确认登录…';
          }
        } catch {}
      }, 2500);
    } catch (err) {
      showConsoleToast('❌ 生成扫码二维码失败：' + (err?.message ?? err));
    }
  });

  document.getElementById('ncmLogoutBtn')?.addEventListener('click', async () => {
    if (!(await uiConfirm('确定退出网易云小号登录？'))) return;
    const r = await api('/api/ncm/logout', 'POST', {});
    if (r?.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
    showConsoleToast('✅ 已退出网易云小号');
  });

  document.getElementById('ncmRoomJoinBtn')?.addEventListener('click', async () => {
    const input = document.getElementById('ncmRoomInput')?.value || '';
    const msg = document.getElementById('ncmActionMsg');
    if (msg) msg.textContent = '正在连接一起听房间…';
    try {
      const r = await api('/api/ncm/room/join', 'POST', { input });
      if (!r?.ok) throw new Error(r?.error || '操作失败');
      if (r.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
      if (msg) msg.textContent = r.inviteUrl ? `✅ 已进入房间，邀请链接已显示在上方` : '✅ 已进入一起听房间';
      showConsoleToast('✅ 已进入网易云一起听房间');
    } catch (err) {
      if (msg) msg.textContent = '❌ ' + (err?.message ?? err);
      showConsoleToast('❌ ' + (err?.message ?? err));
    }
  });

  document.getElementById('ncmRoomLeaveBtn')?.addEventListener('click', async () => {
    const r = await api('/api/ncm/room/leave', 'POST', {});
    if (r?.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
    showConsoleToast('✅ 已退出一起听房间');
  });

  document.getElementById('ncmQueueAddBtn')?.addEventListener('click', async () => {
    const query = document.getElementById('ncmQueueInput')?.value?.trim() || '';
    if (!query) return showConsoleToast('请先输入歌名或歌手');
    const r = await api('/api/ncm/queue', 'POST', { action: 'add', query });
    if (r?.ok) {
      if (r.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
      showConsoleToast(`✅ 已推歌：${r.song?.name || query}`);
    } else {
      showConsoleToast('❌ 推歌失败：' + (r?.error || '未知错误'));
    }
  });

  document.getElementById('ncmQueueNextBtn')?.addEventListener('click', async () => {
    const r = await api('/api/ncm/queue', 'POST', { action: 'next' });
    if (r?.ok) showConsoleToast('⏭ 已发送切歌指令');
    else showConsoleToast('❌ 切歌失败：' + (r?.error || '未知错误'));
  });

  document.getElementById('ncmLinkTestBtn')?.addEventListener('click', async () => {
    const text = document.getElementById('ncmLinkTestInput')?.value?.trim() || '';
    const msg = document.getElementById('ncmActionMsg');
    if (!text) return showConsoleToast('请粘贴网易云歌曲链接');
    if (msg) msg.textContent = '正在解析歌曲与歌词…';
    try {
      const r = await api('/api/ncm/link/preview', 'POST', { text });
      if (!r?.ok) throw new Error(r?.error || '解析失败');
      if (msg) {
        msg.textContent = `✅ 《${r.detail?.name}》- ${r.detail?.artist}（${r.cached ? '命中 Song ID 缓存 · 0 音频消耗' : (r.audioNote || r.mode)}，歌词 ${r.lyricsCount} 行）`;
      }
      void refreshNcmAdmin({ fillForm: false });
    } catch (err) {
      if (msg) msg.textContent = '❌ ' + (err?.message ?? err);
    }
  });

  document.getElementById('ncmSaveCfgBtn')?.addEventListener('click', async () => {
    const msg = document.getElementById('ncmSaveCfgMsg');
    if (msg) msg.textContent = '保存中…';
    try {
      const payload = {
        enabled: document.getElementById('ncmCfgEnabled')?.checked === true,
        clientPath: document.getElementById('ncmCfgClientPath')?.value?.trim() || '',
        processHookEnabled: document.getElementById('ncmCfgHook')?.checked === true,
        notifyOnSoloOpen: document.getElementById('ncmCfgSoloOpen')?.checked === true,
        autoStopOnClientExit: document.getElementById('ncmCfgAutoStop')?.checked === true,
        autoReactOnLink: document.getElementById('ncmCfgAutoLink')?.checked === true,
        soloOpenCooldownMin: Number(document.getElementById('ncmCfgSoloCdMin')?.value) || 30,
        trackChangeDebounceSec: Number(document.getElementById('ncmCfgDebounceSec')?.value) || 15,
        listenClipSec: String(document.getElementById('ncmCfgListenClipSec')?.value ?? '').trim() === ''
          ? 0
          : Number(document.getElementById('ncmCfgListenClipSec')?.value),
      };
      const r = await api('/api/ncm/config', 'POST', payload);
      if (!r?.ok) throw new Error(r?.error || '保存失败');
      if (r.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
      if (msg) msg.textContent = '✅ 已保存并同步进程事件钩子';
      showConsoleToast('✅ 网易云设置已保存');
    } catch (err) {
      if (msg) msg.textContent = '❌ ' + (err?.message ?? err);
    }
  });

  document.getElementById('ncmClearLogsBtn')?.addEventListener('click', async () => {
    const r = await api('/api/ncm/logs/clear', 'POST', {});
    if (r?.status) { ncmLastSnap = r.status; renderNcmStage(r.status); }
    showConsoleToast('✅ 已清空网易云运行日志');
  });

  // 启动时轻量拉取一次以更新左侧导航角标
  setTimeout(() => { void refreshNcmAdmin({ fillForm: false }); }, 1500);
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('features/ncm', () => ({ registered: true }));
}
