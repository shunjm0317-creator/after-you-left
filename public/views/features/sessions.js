(function initView_features_sessions(globalScope) {
  const __run = function (AYL) {
function fmtCtxTokens(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0 (新会话)';
  if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
  return String(v);
}

let sessionListCache = [];
let sessionWakeMapCache = new Map();
let sessionRoleOverridesCache = {};
let sessionWakeOverridesCache = {};
let allRoleNamesCache = [];
let globalRoleNameCache = '';
let globalPromptHintsCache = { participationHintEnabled: true, proactiveHintEnabled: true };
let sessionHintOverridesCache = {};
let lastContextGuardCache = { maxContextTokens: 80000, maxTurnsPerConv: 25, idleResetMinutes: 30, carryoverMessages: 14, enabled: true };
let activeSessionDrawerKey = '';
let sessUiFilter = 'enabled';
let sessFilterUserTouched = false;
let sessSearchQuery = '';
let sessUiKind = 'group';
let sessKindUserTouched = false;

function rowMatchesKind(row, kind) {
  return kind === 'group' ? row.kind === 'group' : row.kind !== 'group';
}

/**
 * 用已拉取的好友列表填充管理员下拉框，并与手填输入框保持同步。
 */
function renderOwnerPicker() {
  const wrap = document.getElementById('obOwnerPickerWrap');
  const sel = document.getElementById('obOwnerPicker');
  if (!wrap || !sel) return;
  const friends = typeof obLoadedFriendsMeta !== 'undefined' && obLoadedFriendsMeta instanceof Map
    ? [...obLoadedFriendsMeta.values()].filter((f) => f && f.platform !== 'wechat')
    : [];
  if (!friends.length) {
    wrap.hidden = true;
    return;
  }
  const cur = String(document.getElementById('obOwnerQQ')?.value || '').trim();
  const nameOf = (f) => String(f.remark || f.nickname || '').trim();
  friends.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh-CN'));
  const opts = ['<option value="">从好友中选择管理员…</option>'];
  let found = false;
  for (const f of friends) {
    const uid = String(f.user_id || '').trim();
    if (!uid) continue;
    if (uid === cur) found = true;
    const label = f.remark && f.nickname && f.remark !== f.nickname
      ? `${f.remark}（${f.nickname}）`
      : (nameOf(f) || '好友');
    opts.push(`<option value="${esc(uid)}">${esc(label)} · ${esc(uid)}</option>`);
  }
  if (cur && !found) opts.splice(1, 0, `<option value="${esc(cur)}">当前：${esc(cur)}（不在好友列表）</option>`);
  const sig = opts.join('');
  if (sel.dataset.sig !== sig) {
    sel.innerHTML = sig;
    sel.dataset.sig = sig;
  }
  if (sel.value !== cur) sel.value = cur;
  wrap.hidden = false;
}

function applyOwnerFromPicker(uid) {
  if (!/^\d+$/.test(uid)) return;
  const ownerEl = document.getElementById('obOwnerQQ');
  if (ownerEl) ownerEl.value = uid;
  const pSet = readDraftIdSetSafe('obAllowPrivate');
  pSet.add(uid);
  writeDraftIdSetSafe('obAllowPrivate', pSet);
  if (typeof syncWlSaveBar === 'function') syncWlSaveBar();
  if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
  renderUnifiedSessionsTable();
  syncDrawerWhitelistButton();
  showConsoleToast(`已将 ${uid} 设为管理员并加入私聊白名单，请点击底部「保存白名单」生效`);
}

document.getElementById('obOwnerPicker')?.addEventListener('change', function () {
  if (this.value) applyOwnerFromPicker(this.value);
});

function parseWhitelistDraftToken(rawToken, defaultKind) {
  const s = String(rawToken || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    return { platform: 'any', kind: defaultKind || '', rawId: s, token: s };
  }
  const m = /^(qq|wechat):(?:(group|private):)?(\d+)$/i.exec(s);
  if (!m) return null;
  const platform = m[1].toLowerCase();
  const explicitKind = m[2] ? m[2].toLowerCase() : '';
  const rawId = m[3];
  const token = explicitKind ? `${platform}:${explicitKind}:${rawId}` : `${platform}:${rawId}`;
  return { platform, kind: explicitKind || defaultKind || '', explicitKind, rawId, token };
}

function readDraftIdSetSafe(inputId) {
  if (typeof parseCsvIdSet === 'function') return parseCsvIdSet(inputId);
  const el = document.getElementById(inputId);
  const out = new Set();
  for (const part of String(el?.value || '').split(/[,，\s]+/)) {
    const p = parseWhitelistDraftToken(part);
    if (p) out.add(p.token);
  }
  return out;
}

function writeDraftIdSetSafe(inputId, idSet) {
  if (typeof writeCsvIdSet === 'function') {
    writeCsvIdSet(inputId, idSet);
    return;
  }
  const el = document.getElementById(inputId);
  if (el) el.value = [...idSet].join(', ');
}

function parseUnifiedSessionKey(rawKey) {
  const k = String(rawKey || '').trim();
  if (!k) return null;
  if (k.startsWith('bili-')) {
    return { isBili: true, platform: 'bili', kind: 'bili', rawId: k, key: k, mapKey: k, hasPlatformPrefix: true };
  }
  const mPlat = /^(qq|wechat):(group|private):(\S+)$/i.exec(k);
  if (mPlat) {
    const platform = mPlat[1].toLowerCase();
    const kind = mPlat[2].toLowerCase();
    const rawId = mPlat[3];
    const normKey = `${platform}:${kind}:${rawId}`;
    return { isBili: false, platform, kind, rawId, key: normKey, mapKey: normKey, hasPlatformPrefix: true };
  }
  const mBare = /^(group|private):(\S+)$/i.exec(k);
  if (mBare) {
    const kind = mBare[1].toLowerCase();
    const rawId = mBare[2];
    const normKey = `${kind}:${rawId}`;
    return { isBili: false, platform: 'qq', kind, rawId, key: normKey, mapKey: `qq:${kind}:${rawId}`, hasPlatformPrefix: false };
  }
  return { isBili: false, platform: 'qq', kind: 'group', rawId: k, key: k, mapKey: k, hasPlatformPrefix: false };
}

function hasPeerPlatformEntity(platform, kind, rawId) {
  const peer = platform === 'wechat' ? 'qq' : 'wechat';
  const peerMapKey = `${peer}:${kind}:${rawId}`;
  for (const s of sessionListCache) {
    if (parseUnifiedSessionKey(s?.key)?.mapKey === peerMapKey) return true;
  }
  if (kind === 'group' && typeof obLoadedGroupsMeta !== 'undefined' && obLoadedGroupsMeta instanceof Map) {
    if (obLoadedGroupsMeta.has(`${peer}:${rawId}`) || obLoadedGroupsMeta.has(`${peer}:group:${rawId}`)) return true;
    if (peer === 'qq' && obLoadedGroupsMeta.has(rawId)) return true;
  }
  if (kind === 'private' && typeof obLoadedFriendsMeta !== 'undefined' && obLoadedFriendsMeta instanceof Map) {
    if (obLoadedFriendsMeta.has(`${peer}:${rawId}`) || obLoadedFriendsMeta.has(`${peer}:private:${rawId}`)) return true;
    if (peer === 'qq' && obLoadedFriendsMeta.has(rawId)) return true;
  }
  return false;
}

function draftSetHasSessionTarget(set, platform, kind, rawId) {
  if (!(set instanceof Set) || !rawId) return false;
  const normPlat = platform === 'wechat' ? 'wechat' : 'qq';
  for (const raw of set) {
    const tok = parseWhitelistDraftToken(raw, kind);
    if (!tok || tok.rawId !== rawId) continue;
    if (tok.explicitKind && tok.explicitKind !== kind) continue;
    if (tok.platform === 'any' || tok.platform === normPlat) return true;
  }
  return false;
}

function toggleKeyInWhitelistDraft(key, nextChecked) {
  const parsed = parseUnifiedSessionKey(key);
  if (!parsed || parsed.isBili || (parsed.kind !== 'group' && parsed.kind !== 'private')) return;
  if (parsed.platform !== 'qq' && parsed.platform !== 'wechat') return;
  const rawId = parsed.rawId;
  if (!/^\d+$/.test(rawId)) return;
  const inputId = parsed.kind === 'group' ? 'obAllowGroups' : 'obAllowPrivate';
  const set = readDraftIdSetSafe(inputId);
  const currentlyOn = draftSetHasSessionTarget(set, parsed.platform, parsed.kind, rawId);
  const enable = typeof nextChecked === 'boolean' ? nextChecked : !currentlyOn;
  if (enable) {
    if (parsed.platform === 'wechat') {
      set.add(`wechat:${parsed.kind}:${rawId}`);
    } else if (hasPeerPlatformEntity('qq', parsed.kind, rawId)) {
      set.add(`qq:${parsed.kind}:${rawId}`);
    } else {
      set.add(rawId);
    }
  } else {
    let removedBare = false;
    for (const entry of [...set]) {
      const tok = parseWhitelistDraftToken(entry, parsed.kind);
      if (!tok || tok.rawId !== rawId) continue;
      if (tok.explicitKind && tok.explicitKind !== parsed.kind) continue;
      if (tok.platform === parsed.platform) {
        set.delete(entry);
      } else if (tok.platform === 'any') {
        set.delete(entry);
        removedBare = true;
      }
    }
    if (removedBare && hasPeerPlatformEntity(parsed.platform, parsed.kind, rawId)) {
      const peer = parsed.platform === 'wechat' ? 'qq' : 'wechat';
      set.add(`${peer}:${parsed.kind}:${rawId}`);
    }
  }
  writeDraftIdSetSafe(inputId, set);
  if (typeof syncWlSaveBar === 'function') syncWlSaveBar();
  if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
  if (!patchUnifiedSessionRowToggleInPlace(key, enable)) {
    renderUnifiedSessionsTable();
  }
  syncDrawerWhitelistButton();
}

function patchUnifiedSessionRowToggleInPlace(key, enable) {
  if (sessUiFilter !== 'all') return false;
  const box = document.getElementById('sessionList');
  if (!box) return false;
  const rows = Array.from(box.querySelectorAll('tr.sess-row[data-session-key]'));
  const tr = rows.find((el) => el.dataset.sessionKey === key);
  if (!tr) return false;
  const everyRow = buildUnifiedTargetRows();
  const target = everyRow.find((r) => r.key === key);
  if (!target || target.session) return false;
  const kindCounts = {
    group: everyRow.filter((r) => rowMatchesKind(r, 'group')).length,
    private: everyRow.filter((r) => rowMatchesKind(r, 'private')).length,
  };
  const allRows = everyRow.filter((r) => rowMatchesKind(r, sessUiKind));
  const enabledCount = allRows.filter((r) => r.inEnabledBucket).length;
  syncSessFilterTabsUi({ enabled: enabledCount, disabled: allRows.length - enabledCount, all: allRows.length }, kindCounts);
  tr.classList.toggle('is-disabled', !enable);
  const sw = tr.querySelector('label.v2-switch');
  if (sw) sw.title = enable ? '白名单已开启（点击关闭）' : '未加入白名单（点击开启）';
  const inp = tr.querySelector('[data-wl-toggle-key]');
  if (inp) {
    if (inp.checked !== enable) inp.checked = enable;
    inp.setAttribute('aria-checked', enable ? 'true' : 'false');
  }
  const tds = tr.querySelectorAll('td');
  if (tds[2]) {
    tds[2].innerHTML = enable
      ? '<span class="meta">未激活（收到首条消息后建立）</span>'
      : '<span class="meta">未启用</span>';
  }
  if (tds[3] && !target.v2State) {
    tds[3].innerHTML = enable
      ? '<span class="pill b">待激活</span>'
      : '<span class="pill" style="opacity:.68">未启用</span>';
  }
  __lastUnifiedSessionsHtml = '';
  return true;
}

function maybeSwitchSessionsFilterForEmptySetup() {
  if (sessFilterUserTouched) return;
  const gSet = readDraftIdSetSafe('obAllowGroups');
  const pSet = readDraftIdSetSafe('obAllowPrivate');
  const hasAnyEnabled = gSet.size > 0 || pSet.size > 0 || sessionListCache.length > 0;
  const hasContacts = (obLoadedGroupsMeta && obLoadedGroupsMeta.size > 0)
    || (typeof obLoadedFriendsMeta !== 'undefined' && obLoadedFriendsMeta.size > 0);
  if (!hasAnyEnabled && hasContacts) {
    sessUiFilter = 'all';
  }
}

/**
 * 合并活跃会话、草稿白名单与机器人拉取的群/好友元数据为统一列表项。
 */
function buildUnifiedTargetRows() {
  const draftGroups = readDraftIdSetSafe('obAllowGroups');
  const draftPrivate = readDraftIdSetSafe('obAllowPrivate');
  const draftOwner = String(document.getElementById('obOwnerQQ')?.value || '').trim();
  const map = new Map();

  const ensureRow = (rawKey) => {
    const parsed = parseUnifiedSessionKey(rawKey);
    if (!parsed) return null;
    let row = map.get(parsed.mapKey);
    if (!row) {
      row = {
        key: parsed.key,
        platform: parsed.platform,
        kind: parsed.kind,
        rawId: parsed.rawId,
        isBili: parsed.isBili,
        hasPlatformPrefix: parsed.hasPlatformPrefix,
        session: null,
        groupMeta: null,
        friendMeta: null,
      };
      map.set(parsed.mapKey, row);
    } else if (parsed.hasPlatformPrefix && !row.hasPlatformPrefix) {
      // 裸 key 与带平台前缀的 qq: key 合并时，优先升级为带平台的规范 key
      row.key = parsed.key;
      row.hasPlatformPrefix = true;
    }
    return { row, parsed };
  };

  for (const s of sessionListCache) {
    if (!s || !s.key) continue;
    const res = ensureRow(s.key);
    if (!res) continue;
    const { row, parsed } = res;
    if (s.bili) row.isBili = true;
    const prevAt = Number(row.session?.context?.lastTurnEndedAt || row.session?.updatedAt || 0);
    const nextAt = Number(s?.context?.lastTurnEndedAt || s?.updatedAt || 0);
    const prevHasPrefix = Boolean(parseUnifiedSessionKey(row.session?.key)?.hasPlatformPrefix);
    if (!row.session || nextAt > prevAt || (nextAt === prevAt && parsed.hasPlatformPrefix && !prevHasPrefix)) {
      row.session = s;
    }
  }
  for (const gid of draftGroups) {
    const tok = parseWhitelistDraftToken(gid, 'group');
    if (!tok || (tok.explicitKind && tok.explicitKind !== 'group')) continue;
    const plat = tok.platform === 'wechat' ? 'wechat' : 'qq';
    ensureRow(`${plat}:group:${tok.rawId}`);
  }
  for (const uid of draftPrivate) {
    const tok = parseWhitelistDraftToken(uid, 'private');
    if (!tok || (tok.explicitKind && tok.explicitKind !== 'private')) continue;
    const plat = tok.platform === 'wechat' ? 'wechat' : 'qq';
    ensureRow(`${plat}:private:${tok.rawId}`);
  }
  if (obLoadedGroupsMeta instanceof Map) {
    for (const [gid, g] of obLoadedGroupsMeta.entries()) {
      const gidStr = String(gid || '').trim();
      const plat = (g?.platform === 'wechat' || gidStr.startsWith('wechat:')) ? 'wechat' : 'qq';
      const cleanId = gidStr.replace(/^(?:qq|wechat):(?:group:)?/i, '');
      const res = ensureRow(`${plat}:group:${cleanId}`);
      if (res) res.row.groupMeta = g;
    }
  }
  if (typeof obLoadedFriendsMeta !== 'undefined' && obLoadedFriendsMeta instanceof Map) {
    for (const [uid, f] of obLoadedFriendsMeta.entries()) {
      const uidStr = String(uid || '').trim();
      const plat = (f?.platform === 'wechat' || uidStr.startsWith('wechat:')) ? 'wechat' : 'qq';
      const cleanId = uidStr.replace(/^(?:qq|wechat):(?:private:)?/i, '');
      const res = ensureRow(`${plat}:private:${cleanId}`);
      if (res) res.row.friendMeta = f;
    }
  }

  const rows = [];
  for (const row of map.values()) {
    const s = row.session;
    const g = row.groupMeta;
    const f = row.friendMeta;
    const whitelisted = row.isBili
      ? true
      : draftSetHasSessionTarget(row.kind === 'group' ? draftGroups : draftPrivate, row.platform, row.kind, row.rawId);
    const inEnabledBucket = whitelisted || Boolean(s);
    const isOwner = (row.kind === 'private' && row.platform !== 'wechat' && Boolean(draftOwner) && row.rawId === draftOwner) || Boolean(s?.owner);

    let displayName = String(s?.displayName || '').trim();
    if (!displayName && row.kind === 'group' && g?.group_name) displayName = String(g.group_name).trim();
    if (!displayName && row.kind === 'private' && f) displayName = String(f.remark || f.nickname || '').trim();
    if (!displayName && typeof getLiveSessionDisplayName === 'function') {
      displayName = String(getLiveSessionDisplayName(row.key) || (!row.isBili ? getLiveSessionDisplayName(`${row.kind}:${row.rawId}`) : '') || '').trim();
    }

    const nickname = String(s?.nickname || f?.nickname || '').trim();
    const remark = String(s?.remark || f?.remark || '').trim();
    const memberCount = Number(g?.member_count) || 0;
    const v2State = sessionWakeMapCache.get(row.key) || (!row.isBili ? sessionWakeMapCache.get(`${row.kind}:${row.rawId}`) : null);
    const lastSpokeAt = Number(v2State?.lastAiReplyAt) || Number(s?.context?.lastTurnEndedAt) || 0;

    rows.push({
      ...row,
      whitelisted,
      inEnabledBucket,
      isOwner,
      displayName,
      nickname,
      remark,
      memberCount,
      v2State,
      lastSpokeAt,
    });
  }

  rows.sort((a, b) => {
    if (a.inEnabledBucket !== b.inEnabledBucket) return a.inEnabledBucket ? -1 : 1;
    if (a.whitelisted !== b.whitelisted) return a.whitelisted ? -1 : 1;
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    if (Boolean(a.session) !== Boolean(b.session)) return a.session ? -1 : 1;
    if (a.lastSpokeAt !== b.lastSpokeAt) return b.lastSpokeAt - a.lastSpokeAt;
    if (a.kind !== b.kind) {
      const order = { group: 0, private: 1, bili: 2 };
      return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
    }
    if (a.memberCount !== b.memberCount) return b.memberCount - a.memberCount;
    return (a.displayName || a.rawId).localeCompare(b.displayName || b.rawId, 'zh-CN');
  });

  return rows;
}

function updateContextGuardSummary(cg) {
  const el = document.getElementById('cgSummaryText');
  if (!el || !cg || typeof cg !== 'object') return;
  if (cg.enabled === false) {
    el.textContent = '已关闭（持久会话将持续累积历史上下文）';
    return;
  }
  const idleMin = Number(cg.idleResetMinutes ?? 30);
  const idleText = idleMin > 0 ? ` · 空闲 ${idleMin} 分钟换新` : '';
  const priv = cg.privateOverride;
  const privText = (priv && priv.enabled)
    ? ` · 私聊独立 ${fmtCtxTokens(priv.maxContextTokens || 120000)}/${Number(priv.maxTurnsPerConv) || 35}轮`
    : '';
  el.textContent = `上限 ${fmtCtxTokens(cg.maxContextTokens || 80000)} · ${Number(cg.maxTurnsPerConv) || 25} 轮${idleText} · 接力 ${Number(cg.carryoverMessages ?? 14)} 条${privText}`;
}

/**
 * 同步上下文瘦身护栏各液态玻璃滑动条的读数标签与进度位置。
 */
function syncContextGuardSlidersUi() {
  const fmt = (id, labelId, formatFn) => {
    const el = document.getElementById(id);
    const lbl = document.getElementById(labelId);
    if (!el) return;
    const val = Number(el.value) || 0;
    if (lbl) lbl.textContent = formatFn(val);
    if (typeof setLgSliderPct === 'function') setLgSliderPct(el);
  };
  fmt('cgMaxTokens', 'cgMaxTokensVal', (v) => fmtCtxTokens(v));
  fmt('cgMaxTurns', 'cgMaxTurnsVal', (v) => `${v} 轮`);
  fmt('cgIdleMinutes', 'cgIdleMinutesVal', (v) => (v <= 0 ? '关闭' : `${v} 分钟`));
  fmt('cgCarryover', 'cgCarryoverVal', (v) => (v <= 0 ? '不接力' : `${v} 条`));
  fmt('cgPrivMaxTokens', 'cgPrivMaxTokensVal', (v) => fmtCtxTokens(v));
  fmt('cgPrivMaxTurns', 'cgPrivMaxTurnsVal', (v) => `${v} 轮`);
  fmt('cgPrivCarryover', 'cgPrivCarryoverVal', (v) => (v <= 0 ? '不接力' : `${v} 条`));

  const privEnabled = Boolean(document.getElementById('cgPrivateEnabled')?.checked);
  const privFields = document.getElementById('cgPrivateOverrideFields');
  if (privFields) {
    privFields.style.opacity = privEnabled ? '' : '0.55';
    privFields.querySelectorAll('input, select').forEach((inp) => {
      inp.disabled = !privEnabled;
    });
  }
}

['cgMaxTokens', 'cgMaxTurns', 'cgIdleMinutes', 'cgCarryover', 'cgPrivMaxTokens', 'cgPrivMaxTurns', 'cgPrivCarryover'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', syncContextGuardSlidersUi);
});
document.getElementById('cgPrivateEnabled')?.addEventListener('change', syncContextGuardSlidersUi);

/**
 * 为护栏滑块读数绑定点击/回车原地数字输入，提交后自动夹逼并同步滑块推杆。
 */
function bindContextGuardEditableValues() {
  const pairs = [
    ['cgMaxTokens', 'cgMaxTokensVal', true],
    ['cgMaxTurns', 'cgMaxTurnsVal', false],
    ['cgIdleMinutes', 'cgIdleMinutesVal', false],
    ['cgCarryover', 'cgCarryoverVal', false],
    ['cgPrivMaxTokens', 'cgPrivMaxTokensVal', true],
    ['cgPrivMaxTurns', 'cgPrivMaxTurnsVal', false],
    ['cgPrivCarryover', 'cgPrivCarryoverVal', false],
  ];
  const parseInputNum = (raw, allowK) => {
    const s = String(raw || '').trim();
    if (!s) return NaN;
    if (allowK && /k$/i.test(s)) {
      const base = Number(s.slice(0, -1).trim());
      return Number.isFinite(base) ? base * 1000 : NaN;
    }
    return Number(s);
  };
  for (const [sliderId, labelId, allowK] of pairs) {
    const label = document.getElementById(labelId);
    if (!label || label.dataset.cgEditableBound === '1') continue;
    label.dataset.cgEditableBound = '1';
    const openEditor = () => {
      const slider = document.getElementById(sliderId);
      if (!slider || label.hidden) return;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cg-inline-num-input';
      input.setAttribute('inputmode', allowK ? 'decimal' : 'numeric');
      input.setAttribute('aria-label', `${sliderId} 数值输入`);
      input.value = String(slider.value || '');
      label.hidden = true;
      label.parentNode?.insertBefore(input, label.nextSibling);
      input.focus();
      input.select();

      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        if (commit) {
          const parsed = parseInputNum(input.value, allowK);
          if (Number.isFinite(parsed)) {
            const prevVal = String(slider.value || '');
            const minV = slider.min !== '' ? Number(slider.min) : -Infinity;
            const maxV = slider.max !== '' ? Number(slider.max) : Infinity;
            const clamped = Math.round(Math.min(maxV, Math.max(minV, parsed)));
            slider.value = String(clamped);
            syncContextGuardSlidersUi();
            if (String(clamped) !== prevVal) {
              slider.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
        }
        input.remove();
        label.hidden = false;
      };
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
    };
    label.addEventListener('click', openEditor);
    label.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openEditor(); }
    });
  }
}

syncContextGuardSlidersUi();
bindContextGuardEditableValues();

function fillContextGuardForm(cg) {
  if (!cg || typeof cg !== 'object') return;
  if (typeof window !== 'undefined') window.__cgHydratingForm = true;
  try {
    lastContextGuardCache = cg;
    const cold = document.getElementById('cgColdGroup');
    if (cold && document.activeElement !== cold) cold.checked = cg.coldGroupRotation === true;
    const warm = document.getElementById('cgWarmGroup');
    const groupsOnly = document.getElementById('cgQQGroupsOnly');
    if (groupsOnly && document.activeElement !== groupsOnly) groupsOnly.checked = cg.qqGroupsOnly === true;
    if (warm && document.activeElement !== warm) warm.checked = cg.warmGroupGrace === true;
    const elEn = document.getElementById('cgEnabled');
    if (elEn && document.activeElement !== elEn) elEn.checked = cg.enabled !== false;
    const setNum = (id, val) => {
      const el = document.getElementById(id);
      if (!el || document.activeElement === el) return;
      const num = Number(val);
      if (Number.isFinite(num)) {
        if (el.max !== '' && num > Number(el.max)) el.max = String(num);
        if (el.min !== '' && num < Number(el.min)) el.min = String(num);
        el.value = String(num);
      }
    };
    setNum('cgMaxTokens', cg.maxContextTokens || 80000);
    setNum('cgMaxTurns', cg.maxTurnsPerConv || 25);
    setNum('cgIdleMinutes', cg.idleResetMinutes ?? 30);
    setNum('cgCarryover', cg.carryoverMessages ?? 14);
    const priv = (cg.privateOverride && typeof cg.privateOverride === 'object') ? cg.privateOverride : {};
    const privEn = document.getElementById('cgPrivateEnabled');
    if (privEn && document.activeElement !== privEn) privEn.checked = Boolean(priv.enabled);
    setNum('cgPrivMaxTokens', priv.maxContextTokens || 120000);
    setNum('cgPrivMaxTurns', priv.maxTurnsPerConv || 35);
    setNum('cgPrivCarryover', priv.carryoverMessages ?? 16);
    const privMode = document.getElementById('cgPrivCompressMode');
    if (privMode && document.activeElement !== privMode) {
      privMode.value = (priv.compressMode === 'zero_token' || priv.compressMode === 'auto') ? priv.compressMode : 'auto';
    }
    cgFormInitialized = true;
    updateContextGuardSummary(cg);
    syncContextGuardSlidersUi();
  } finally {
    if (typeof window !== 'undefined') window.__cgHydratingForm = false;
  }
}

function fmtRelativeTs(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const ago = Math.max(0, Date.now() - n);
  if (typeof fmtAgoMs === 'function') return fmtAgoMs(ago) + '前';
  const min = Math.round(ago / 60000);
  return min < 1 ? '刚刚' : `${min} 分钟前`;
}

function renderSessionWakeCell(st) {
  if (!st || typeof st !== 'object') return '<span class="meta">—</span>';
  const wc = st.wakeConfig || {};
  const tr = wc.triggers || {};
  const isActiveAll = wc.mode === 'active' || tr.anyMessage === true;
  let pill = isActiveAll ? '<span class="pill r">活跃</span>' : '<span class="pill g">潜水</span>';
  let sub = '';
  if (!isActiveAll && wc.sleepUntil) {
    const remain = new Date(wc.sleepUntil).getTime() - Date.now();
    if (Number.isFinite(remain) && remain > 0) {
      const sec = Math.max(1, Math.round(remain / 1000));
      sub = sec >= 60 ? `${Math.round(sec / 60)}m 倒计时` : `${sec}s 倒计时`;
    }
  }
  const hrCnt = Number(st.wakesLastHour) || 0;
  const subParts = [sub, hrCnt > 0 ? `本小时 ${hrCnt} 次` : ''].filter(Boolean);
  return pill + (subParts.length ? `<div class="meta" style="font-size:11px;margin-top:2px">${esc(subParts.join(' · '))}</div>` : '');
}

function syncSessFilterTabsUi(counts, kindCounts) {
  const kindWrap = document.getElementById('sessKindTabs');
  if (kindWrap && kindCounts) {
    const kindLabels = { group: `群聊 ${kindCounts.group}`, private: `好友 ${kindCounts.private}` };
    kindWrap.querySelectorAll('[data-sess-kind]').forEach((btn) => {
      const k = btn.dataset.sessKind;
      const active = k === sessUiKind;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      if (kindLabels[k] && btn.textContent !== kindLabels[k]) btn.textContent = kindLabels[k];
    });
  }
  const searchEl = document.getElementById('sessSearchInput');
  const nextPh = sessUiKind === 'group' ? '搜索群名或群号…' : '搜索好友备注、昵称或 QQ 号…';
  if (searchEl && searchEl.placeholder !== nextPh) searchEl.placeholder = nextPh;
  const wrap = document.getElementById('sessFilterTabs');
  if (!wrap) return;
  const labels = {
    enabled: `已启用 ${counts.enabled}`,
    disabled: `未启用 ${counts.disabled}`,
    all: `全部 ${counts.all}`,
  };
  wrap.querySelectorAll('[data-sess-filter]').forEach((btn) => {
    const key = btn.dataset.sessFilter;
    const active = key === sessUiFilter;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    if (labels[key] && btn.textContent !== labels[key]) btn.textContent = labels[key];
  });
  syncSessTabIndicators({ immediate: true });
}

function renderUnifiedSessionsTable() {
  renderUnifiedSessionsTableCore();
  if (sessAnimateNextRender) {
    sessAnimateNextRender = false;
    const box = document.getElementById('sessionList');
    if (box) animateSessListEnter(box);
  }
}

let sessAnimateNextRender = false;

var sessTransitionDir = 1;

/**
 * 切换分类/筛选后按水滴滑块移动方向执行空间同向凝结滑入，避免整表瞬间替换的生硬感。
 */
function animateSessListEnter(box) {
  const dir = sessTransitionDir < 0 ? -1 : 1;
  box.classList.remove('is-lg-tab-enter');
  void box.offsetWidth;
  box.style.setProperty('--lg-tab-shift', `${dir * 13}px`);
  box.style.setProperty('--lg-tab-dir', String(dir));
  box.classList.add('is-lg-tab-enter');
  box.addEventListener('animationend', () => {
    box.classList.remove('is-lg-tab-enter');
    box.style.removeProperty('--lg-tab-shift');
    box.style.removeProperty('--lg-tab-dir');
  }, { once: true });
}

/**
 * 复用液态玻璃分段滑块组件（mountLiquidSegmented），为「群聊 / 好友」与「已启用 / 未启用 / 全部」
 * 提供弹簧水滴透镜与拖拽切换体验。
 */
function ensureSessLiquidTabs() {
  if (typeof mountLiquidSegmented !== 'function') return;
  const kindBar = document.getElementById('sessKindTabs');
  if (kindBar && !kindBar.__lgSeg) {
    mountLiquidSegmented(kindBar, {
      itemSelector: '[data-sess-kind]',
      activeClass: 'is-active',
      onPick: (btn) => {
        const nextKind = btn.dataset.sessKind === 'private' ? 'private' : 'group';
        if (typeof window.resolveTabDirection === 'function') {
          sessTransitionDir = window.resolveTabDirection(['group', 'private'], sessUiKind, nextKind).dir;
        }
        sessUiKind = nextKind;
        sessKindUserTouched = true;
        sessAnimateNextRender = true;
        renderUnifiedSessionsTable();
      },
    });
  }
  const filterBar = document.getElementById('sessFilterTabs');
  if (filterBar && !filterBar.__lgSeg) {
    mountLiquidSegmented(filterBar, {
      itemSelector: '[data-sess-filter]',
      activeClass: 'is-active',
      onPick: (btn) => {
        const nextFilter = btn.dataset.sessFilter || 'enabled';
        if (typeof window.resolveTabDirection === 'function') {
          sessTransitionDir = window.resolveTabDirection(['enabled', 'disabled', 'all'], sessUiFilter, nextFilter).dir;
        }
        sessUiFilter = nextFilter;
        sessFilterUserTouched = true;
        sessAnimateNextRender = true;
        renderUnifiedSessionsTable();
      },
    });
  }
}
window.ensureSessLiquidTabs = ensureSessLiquidTabs;

function syncSessTabIndicators({ immediate = false } = {}) {
  ensureSessLiquidTabs();
  ['sessKindTabs', 'sessFilterTabs'].forEach((id) => {
    const bar = document.getElementById(id);
    if (bar?.__lgSeg) bar.__lgSeg.sync({ immediate });
  });
}
window.addEventListener('resize', () => syncSessTabIndicators({ immediate: true }));

let __lastUnifiedSessionsHtml = '';

function ensureSessionListDelegation(box) {
  if (!box || box.__catSessDelegated) return;
  box.__catSessDelegated = true;

  box.addEventListener('change', (ev) => {
    const input = ev.target?.closest?.('[data-wl-toggle-key]');
    if (!input) return;
    input.setAttribute('aria-checked', String(input.checked));
    toggleKeyInWhitelistDraft(input.dataset.wlToggleKey, input.checked);
  });

  box.addEventListener('click', async (ev) => {
    const showAllBtn = ev.target?.closest?.('#sessEmptyShowAllBtn');
    if (showAllBtn) {
      sessUiFilter = 'all';
      sessFilterUserTouched = true;
      sessAnimateNextRender = true;
      renderUnifiedSessionsTable();
      return;
    }

    const ownerBtn = ev.target?.closest?.('[data-set-owner]');
    if (ownerBtn) {
      const uid = ownerBtn.dataset.setOwner;
      if (!uid) return;
      const ownerEl = document.getElementById('obOwnerQQ');
      if (ownerEl) ownerEl.value = uid;
      const pSet = readDraftIdSetSafe('obAllowPrivate');
      pSet.add(uid);
      writeDraftIdSetSafe('obAllowPrivate', pSet);
      if (typeof syncWlSaveBar === 'function') syncWlSaveBar();
      if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
      renderUnifiedSessionsTable();
      syncDrawerWhitelistButton();
      showConsoleToast(`已将 ${uid} 设为管理员并加入私聊白名单，请点击底部「保存白名单」生效`);
      return;
    }

    const detailBtn = ev.target?.closest?.('[data-detail-key]');
    if (detailBtn) {
      const k = detailBtn.dataset.detailKey;
      if (k) void openSessionDetailDrawer(k);
      return;
    }

    const compactBtn = ev.target?.closest?.('[data-compact-key]');
    if (compactBtn) {
      const key = compactBtn.dataset.compactKey;
      const label = compactBtn.dataset.compactLabel || key;
      compactBtn.disabled = true;
      try {
        const r = await api('/api/context-guard/compact', 'POST', { key });
        if (r.ok) {
          const item = (r.compacted || [])[0];
          showConsoleToast(item
            ? `🧹 ${label} 已无损瘦身（释放 ${fmtCtxTokens(item.prevTokens)} 上下文，记忆已保留）`
            : `✨ ${label} 当前已是干净新会话，无需瘦身`);
          await refreshSessions();
          if (activeSessionDrawerKey === key) void loadSessionDrawerData(key);
        } else {
          uiAlert('❌ ' + (r.error || '瘦身失败'));
        }
      } finally {
        compactBtn.disabled = false;
      }
      return;
    }

    if (ev.target?.closest?.('button, label.v2-switch, input')) return;
    const tr = ev.target?.closest?.('tr.sess-row');
    if (tr?.dataset.sessionKey) void openSessionDetailDrawer(tr.dataset.sessionKey);
  });
}

function renderUnifiedSessionsTableCore() {
  const box = document.getElementById('sessionList');
  if (!box) return;
  ensureSessionListDelegation(box);
  const cg = lastContextGuardCache || { maxContextTokens: 80000, maxTurnsPerConv: 25 };
  renderOwnerPicker();
  const everyRow = buildUnifiedTargetRows();
  const kindCounts = {
    group: everyRow.filter((r) => rowMatchesKind(r, 'group')).length,
    private: everyRow.filter((r) => rowMatchesKind(r, 'private')).length,
  };
  if (!sessKindUserTouched && kindCounts[sessUiKind] === 0) {
    const other = sessUiKind === 'group' ? 'private' : 'group';
    if (kindCounts[other] > 0) sessUiKind = other;
  }
  const allRows = everyRow.filter((r) => rowMatchesKind(r, sessUiKind));
  const enabledCount = allRows.filter((r) => r.inEnabledBucket).length;
  const disabledCount = allRows.length - enabledCount;
  syncSessFilterTabsUi({ enabled: enabledCount, disabled: disabledCount, all: allRows.length }, kindCounts);
  const kindName = sessUiKind === 'group' ? '群聊' : '好友';

  const q = sessSearchQuery.trim().toLowerCase();
  const filtered = allRows.filter((r) => {
    if (sessUiFilter === 'enabled' && !r.inEnabledBucket) return false;
    if (sessUiFilter === 'disabled' && r.inEnabledBucket) return false;
    if (!q) return true;
    const hay = `${r.displayName} ${r.nickname} ${r.remark} ${r.rawId} ${r.key}`.toLowerCase();
    return hay.includes(q);
  });

  let nextHtml = '';
  const sfUsers = '<svg class="lg-sf-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const sfLock = '<svg class="lg-sf-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const sfSearch = '<svg class="lg-sf-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>';
  if (!allRows.length) {
    nextHtml = `<div class="empty-state"><div class="empty-state-icon">${sfUsers}</div><strong>暂无${kindName}数据</strong><div class="empty-state-desc">从机器人一键拉取群聊与好友列表，或展开下方手动填入群号 / 私聊 QQ 号。</div><div class="empty-state-actions"><button type="button" class="small primary" data-trigger-click="obLoadContactsBtn">从机器人拉取群与好友</button></div></div>`;
  } else if (!filtered.length) {
    if (!q && sessUiFilter === 'enabled' && disabledCount > 0) {
      nextHtml = `<div class="empty-state"><div class="empty-state-icon">${sfLock}</div><strong>当前尚未启用任何${kindName}白名单</strong><div class="empty-state-desc">已同步到 ${disabledCount} 个${kindName}，开启行首开关并保存即可生效。</div><div class="empty-state-actions"><button type="button" class="small primary" id="sessEmptyShowAllBtn">查看全部 ${allRows.length} 个${kindName} →</button></div></div>`;
    } else {
      nextHtml = `<div class="empty-state"><div class="empty-state-icon">${sfSearch}</div><strong>没有匹配的条目</strong><div class="empty-state-desc">试试切换上方「已启用 / 未启用 / 全部」筛选或清空搜索关键词。</div></div>`;
    }
  }

  if (nextHtml) {
    if (__lastUnifiedSessionsHtml !== nextHtml) {
      __lastUnifiedSessionsHtml = nextHtml;
      box.innerHTML = nextHtml;
    }
    return;
  }

  let html = '<table><tr><th style="width:68px">白名单</th><th>会话 / 名称</th><th>上下文水位</th><th>唤醒状态</th><th>最近发言</th><th>操作</th></tr>';
  for (const x of filtered) {
    const s = x.session;
    const typeTag = x.isBili
      ? '<span class="pill b">B站</span>'
      : (x.kind === 'private' ? '<span class="pill b">私聊</span>' : '<span class="pill g">群</span>');
    const ownerTag = x.isOwner ? ' <span class="pill r">管理员</span>' : '';
    const customRole = sessionRoleOverridesCache[x.key] || '';
    const roleTag = customRole ? ` <span class="pill b" style="font-size:11px;padding:1px 6px" title="本会话专属人设">${esc(customRole)}</span>` : '';
    const wakeOv = x.kind === 'group' ? resolveWakeOverrideEntry(x.key) : null;
    const wakeBadgeMap = {
      at_only: '<span class="pill y" style="font-size:11px;padding:1px 6px" title="本群已锁定：仅@唤醒">仅@</span>',
      eco: '<span class="pill" style="font-size:11px;padding:1px 6px" title="本群活跃度：极简省流">省流</span>',
      balanced: '<span class="pill g" style="font-size:11px;padding:1px 6px" title="本群活跃度：日常均衡">均衡</span>',
      lively: '<span class="pill r" style="font-size:11px;padding:1px 6px" title="本群活跃度：活跃群聊">活跃</span>',
    };
    const wakeOvTag = wakeOv?.preset && wakeBadgeMap[wakeOv.preset] ? ` ${wakeBadgeMap[wakeOv.preset]}` : '';
    const countNote = (x.kind === 'group' && x.memberCount > 0)
      ? ` <span class="meta" style="font-size:12px">(${x.memberCount}人)</span>`
      : '';
    const nickNote = (x.kind === 'private' && x.remark && x.nickname && x.remark !== x.nickname)
      ? ` <span class="meta" style="font-size:12px">(${esc(x.nickname)})</span>`
      : '';
    const mainTitle = x.displayName
      ? `<strong>${esc(x.displayName)}</strong>${countNote}${nickNote} ${typeTag}${ownerTag}${roleTag}${wakeOvTag}`
      : `<strong>${esc(x.rawId)}</strong>${countNote} ${typeTag}${ownerTag}${roleTag}${wakeOvTag}`;
    const subParts = [esc(x.key)];
    if (s?.sessionId) subParts.push(`<code>${esc(s.sessionId)}</code>`);
    const subHtml = subParts.join(' · ');
    const compactLabel = x.displayName ? `${x.displayName} (${x.key})` : x.key;

    const wlCell = x.isBili
      ? '<span class="pill b" title="B 站通道独立管理">B站</span>'
      : `<label class="v2-switch" title="${x.whitelisted ? '白名单已开启（点击关闭）' : '未加入白名单（点击开启）'}"><input type="checkbox" role="switch" aria-checked="${x.whitelisted ? 'true' : 'false'}" data-wl-toggle-key="${esc(x.key)}"${x.whitelisted ? ' checked' : ''} aria-label="切换 ${esc(compactLabel)} 白名单"><span></span></label>`;

    let ctxCell = '';
    if (s) {
      const ctx = s.context || {};
      const tok = Number(ctx.lastPromptTokens) || 0;
      const maxTok = Number(cg.maxContextTokens) || 80000;
      const pct = maxTok > 0 ? Math.min(100, Math.round((tok / maxTok) * 100)) : 0;
      const overTok = maxTok > 0 && tok >= maxTok;
      const warnTok = !overTok && maxTok > 0 && tok >= maxTok * 0.75;
      const meterCls = overTok ? ' over' : (warnTok ? ' warn' : '');
      const offNote = !x.whitelisted ? ' <span class="pill" style="font-size:11px;opacity:.8">白名单已关</span>' : '';
      const overBadge = overTok ? ' <span class="pill r" style="font-size:11px;padding:1px 6px">超限</span>' : '';
      const tokLine = `<span>${esc(fmtCtxTokens(tok))} / ${esc(fmtCtxTokens(maxTok))}${overBadge}</span>`
        + `<span class="meta" style="margin-left:6px">第 ${Number(ctx.convTurns) || 0}/${Number(cg.maxTurnsPerConv) || 25} 轮`
        + (ctx.rotationCount ? ` · 换新 ${Number(ctx.rotationCount)} 次` : '') + '</span>' + offNote;
      ctxCell = `<div>${tokLine}</div><div class="sess-meter"><div class="sess-meter-fill${meterCls}" style="width:${pct}%"></div></div>`;
    } else if (x.whitelisted) {
      ctxCell = '<span class="meta">未激活（收到首条消息后建立）</span>';
    } else {
      ctxCell = '<span class="meta">未启用</span>';
    }

    let wakeCell = '';
    if (x.v2State) {
      wakeCell = renderSessionWakeCell(x.v2State);
    } else if (s) {
      wakeCell = '<span class="meta">—</span>';
    } else if (x.whitelisted) {
      wakeCell = '<span class="pill b">待激活</span>';
    } else {
      wakeCell = '<span class="pill" style="opacity:.68">未启用</span>';
    }

    const actionBtns = [];
    if (x.kind === 'private' && x.platform !== 'wechat' && !x.isOwner && /^\d+$/.test(x.rawId)) {
      actionBtns.push(`<button type="button" class="small" data-set-owner="${esc(x.rawId)}" title="设为管理员 QQ 并加入私聊白名单">设为管理员</button>`);
    }
    if (s) {
      actionBtns.push(`<button type="button" class="small" data-compact-key="${esc(x.key)}" data-compact-label="${esc(compactLabel)}" title="归档旧长上下文，保留长期记忆、角色卡与近期前情">瘦身</button>`);
    }
    actionBtns.push(`<button type="button" class="small sess-detail-chevron" data-detail-key="${esc(x.key)}" aria-label="打开会话详情" title="查看并配置此会话详情"><span aria-hidden="true">›</span></button>`);

    const rowCls = [
      'sess-row',
      activeSessionDrawerKey === x.key ? 'is-active' : '',
      !x.whitelisted && !s ? 'is-disabled' : '',
    ].filter(Boolean).join(' ');

    html += `<tr class="${rowCls}" data-session-key="${esc(x.key)}">`
      + `<td>${wlCell}</td>`
      + `<td>${mainTitle}<div class="meta" style="font-size:11px">${subHtml}</div></td>`
      + `<td>${ctxCell}</td>`
      + `<td>${wakeCell}</td>`
      + `<td><span class="meta">${esc(fmtRelativeTs(x.lastSpokeAt))}</span></td>`
      + `<td style="white-space:nowrap">${actionBtns.join(' ')}</td>`
      + '</tr>';
  }
  const finalTableHtml = html + '</table>';
  if (__lastUnifiedSessionsHtml !== finalTableHtml) {
    __lastUnifiedSessionsHtml = finalTableHtml;
    box.innerHTML = finalTableHtml;
  }
}

let __whitelistLoadPromise = null;
async function loadWhitelistConfig() {
  if (__whitelistLoadPromise) return __whitelistLoadPromise;
  __whitelistLoadPromise = (async () => {
    try {
      const w = await api('/api/whitelist');
      if (w) {
        if (typeof applySavedWhitelistSnapshot === 'function') {
          applySavedWhitelistSnapshot(w);
        } else {
          const ownerEl = document.getElementById('obOwnerQQ');
          const gEl = document.getElementById('obAllowGroups');
          const pEl = document.getElementById('obAllowPrivate');
          if (ownerEl) ownerEl.value = w.ownerQQ != null ? String(w.ownerQQ) : '';
          if (gEl) gEl.value = (w.allow?.groups || []).join(', ');
          if (pEl) pEl.value = (w.allow?.private || []).join(', ');
        }
        if (typeof evaluateObQuotaRisk === 'function') evaluateObQuotaRisk();
        if (typeof syncWlSaveBar === 'function') syncWlSaveBar();
        renderUnifiedSessionsTable();
      }
      return w;
    } catch {
      return null;
    } finally {
      __whitelistLoadPromise = null;
    }
  })();
  return __whitelistLoadPromise;
}

let __refreshSessionsPromise = null;
let __lastSessionsMetaLoadedAt = 0;

async function refreshSessions({ lightweight = false } = {}) {
  if (__refreshSessionsPromise) return __refreshSessionsPromise;
  __refreshSessionsPromise = (async () => {
    try {
      const now = Date.now();
      const needMeta = !lightweight || __lastSessionsMetaLoadedAt === 0 || (now - __lastSessionsMetaLoadedAt) > 60_000;
      const reqs = [
        api('/api/sessions'),
        api('/api/socialV2/states'),
      ];
      if (needMeta) {
        reqs.push(api('/api/roles'), api('/api/socialV2/config'));
      }
      const results = await Promise.allSettled(reqs);
      const [sessRes, wakeRes, roleRes, cfgRes] = results;
      if (needMeta) {
        if (roleRes && roleRes.status === 'fulfilled' && roleRes.value) {
          allRoleNamesCache = Array.isArray(roleRes.value.roles) ? roleRes.value.roles : [];
          globalRoleNameCache = String(roleRes.value.current || '');
          sessionRoleOverridesCache = (roleRes.value.overrides && typeof roleRes.value.overrides === 'object') ? roleRes.value.overrides : {};
        }
        if (cfgRes && cfgRes.status === 'fulfilled' && cfgRes.value?.config?.wake) {
          const w = cfgRes.value.config.wake;
          sessionWakeOverridesCache = (w.sessionWakeOverrides && typeof w.sessionWakeOverrides === 'object') ? w.sessionWakeOverrides : {};
        }
        __lastSessionsMetaLoadedAt = now;
      }
      if (sessRes.status !== 'fulfilled' || !sessRes.value) return;
      const s = sessRes.value;
      if (wakeRes.status === 'fulfilled' && Array.isArray(wakeRes.value?.conversations)) {
        const nextMap = new Map();
        for (const c of wakeRes.value.conversations) {
          if (c?.key) nextMap.set(c.key, c);
        }
        sessionWakeMapCache = nextMap;
      }

      if (typeof applyLiveSessionNames === 'function' && Array.isArray(s?.sessions)) {
        const namePatch = {};
        for (const x of s.sessions) {
          if (x?.key && x?.displayName) namePatch[x.key] = x.displayName;
        }
        applyLiveSessionNames(namePatch);
      }
      sessionListCache = Array.isArray(s.sessions) ? s.sessions : [];
      const cg = s.contextGuard || { maxContextTokens: 80000, maxTurnsPerConv: 25 };
      lastContextGuardCache = cg;
      if (!cgFormInitialized && s.contextGuard) fillContextGuardForm(s.contextGuard);
      else updateContextGuardSummary(cg);

      const metricEl = document.getElementById('metricSessions');
      if (metricEl) metricEl.textContent = sessionListCache.length;
      maybeSwitchSessionsFilterForEmptySetup();
      renderUnifiedSessionsTable();
      if (typeof syncReminderKeyPicker === 'function') syncReminderKeyPicker();
      if (!lightweight && typeof refreshReminders === 'function') {
        const remDetails = document.getElementById('v2RemindersDetails');
        if (remDetails?.open) void refreshReminders();
      }
    } catch {} finally {
      __refreshSessionsPromise = null;
    }
  })();
  return __refreshSessionsPromise;
}

document.getElementById('sessionsRefreshBtn')?.addEventListener('click', () => {
  void refreshSessions();
  if (typeof fetchContactsQuietly === 'function') void fetchContactsQuietly({ manual: false });
});

document.getElementById('sessionsCompactAllBtn')?.addEventListener('click', () => {
  document.getElementById('cgCompactAllBtn')?.click();
});

document.getElementById('sessKindTabs')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-sess-kind]');
  if (!btn) return;
  sessUiKind = btn.dataset.sessKind === 'private' ? 'private' : 'group';
  sessKindUserTouched = true;
  sessAnimateNextRender = true;
  renderUnifiedSessionsTable();
});

document.getElementById('sessFilterTabs')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-sess-filter]');
  if (!btn) return;
  sessUiFilter = btn.dataset.sessFilter || 'enabled';
  sessFilterUserTouched = true;
  sessAnimateNextRender = true;
  renderUnifiedSessionsTable();
});

document.getElementById('sessSearchInput')?.addEventListener('input', function () {
  sessSearchQuery = this.value || '';
  renderUnifiedSessionsTable();
});

  const __pub = { fmtCtxTokens, rowMatchesKind, parseWhitelistDraftToken, readDraftIdSetSafe, writeDraftIdSetSafe, parseUnifiedSessionKey, hasPeerPlatformEntity, draftSetHasSessionTarget, toggleKeyInWhitelistDraft, maybeSwitchSessionsFilterForEmptySetup, buildUnifiedTargetRows, fillContextGuardForm, fmtRelativeTs, renderUnifiedSessionsTable, ensureSessLiquidTabs, syncSessTabIndicators, loadWhitelistConfig, refreshSessions };
  const __live = [
    ['sessionListCache', () => sessionListCache, (v) => { sessionListCache = v; }],
    ['sessionWakeMapCache', () => sessionWakeMapCache, (v) => { sessionWakeMapCache = v; }],
    ['sessionRoleOverridesCache', () => sessionRoleOverridesCache, (v) => { sessionRoleOverridesCache = v; }],
    ['sessionWakeOverridesCache', () => sessionWakeOverridesCache, (v) => { sessionWakeOverridesCache = v; }],
    ['allRoleNamesCache', () => allRoleNamesCache, (v) => { allRoleNamesCache = v; }],
    ['globalRoleNameCache', () => globalRoleNameCache, (v) => { globalRoleNameCache = v; }],
    ['globalPromptHintsCache', () => globalPromptHintsCache, (v) => { globalPromptHintsCache = v; }],
    ['sessionHintOverridesCache', () => sessionHintOverridesCache, (v) => { sessionHintOverridesCache = v; }],
    ['lastContextGuardCache', () => lastContextGuardCache, (v) => { lastContextGuardCache = v; }],
    ['activeSessionDrawerKey', () => activeSessionDrawerKey, (v) => { activeSessionDrawerKey = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'features/sessions');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/sessions', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
