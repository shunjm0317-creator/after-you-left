(function initView_access_permissions_and_judge(globalScope) {
  const __run = function (AYL) {
// ── 现役三维权限矩阵、沉默轮判官与跨群档案合并工具 (public/views/access-permissions-and-judge.js) ──
// 自旧版 memory.js / memory-audit-wiki.js 剥离的现役功能模块（清退 ~6,100 行旧 Memory V2 死视图）

const PERM_UI_ACTIONS = [
  ['sendText', '发送文本消息', false],
  ['atMention', '@ 提及群友', false],
  ['sendSticker', '发送收藏表情', false],
  ['sendImage', '发送 / 生成图片', false],
  ['sendPoke', '发送 QQ 拍一拍', false],
  ['emojiLike', '消息贴表情回应', false],
  ['deleteMsg', '撤回自发消息', false],
  ['sendForward', '打包合并转发', false],
  ['webSearch', '只读联网搜索', false],
  ['sendVoice', '发送 TTS / 语音条', false],
  ['shareMusic', '点歌 / 分享音乐卡片', false],
  ['collectSticker', '偷图收藏群表情', false],
  ['fetchExternalMedia', '抓取外链媒体（防 SSRF）', false],
  ['readBilibili', '解析 B 站视频 / 分镜', false],
  ['trpgRoll', 'TRPG 跑团投骰', false],
  ['manageReminders', '创建 / 管理持久化提醒', false],
  ['atAll', '@ 全体成员', true],
  ['kickMember', '踢出群成员', true],
  ['muteMember', '禁言群成员', true],
  ['setGroupCard', '修改群名片 / 头衔', true],
  ['approveGroupJoin', '自动审批入群请求', true],
  ['approveFriendAdd', '自动审批好友申请', true],
  ['postQzone', '发布 / 互动 QQ 空间说说', true],
];
let botPermCache = null;

function isPermActionDisabledInSocialV2(act, v2Cfg) {
  if (!v2Cfg || typeof v2Cfg !== 'object') return false;
  const tools = v2Cfg.tools && typeof v2Cfg.tools === 'object' ? v2Cfg.tools : null;
  switch (act) {
    case 'sendText':
      return Boolean(tools
        && tools.sendMessage === false
        && tools.sendGroup === false
        && tools.sendPrivate === false
        && tools.reply === false
        && tools.sendBurst === false);
    case 'sendSticker':
      return Boolean(((v2Cfg.sticker ?? v2Cfg.stickers)?.enabled === false) || (tools && tools.sendSticker === false));
    case 'sendPoke':
      return Boolean(tools && tools.sendPoke === false);
    case 'emojiLike':
      return Boolean(tools && tools.reactEmoji === false);
    case 'deleteMsg':
      return Boolean(tools && tools.recallMessage === false);
    case 'sendForward':
      return Boolean((v2Cfg.longForward ?? v2Cfg.longReplyForward)?.enabled === false);
    case 'sendVoice':
      return Boolean(tools && tools.sendVoice === false);
    default:
      return false;
  }
}

function renderPermGroupOverrides(groupsObj = {}) {
  const listEl = document.getElementById('permGroupOverridesList');
  if (!listEl) return;
  const entries = Object.entries(groupsObj || {});
  if (!entries.length) {
    listEl.textContent = '当前未设置单群独立覆写（所有白名单群均遵循上方全局 22 项细粒度权限表）。';
    return;
  }
  listEl.innerHTML = '已配置单群覆写：'
    + entries.map(([gid, map]) => {
      const summary = Object.entries(map || {})
        .map(([k, v]) => `${k}=${v ? '开' : '关'}`)
        .join(', ');
      return `<span class="pill" style="margin:2px 4px">群 ${esc(gid)}（${esc(summary)}）<button type="button" class="text-button" data-perm-rm-group="${esc(gid)}" style="margin-left:4px;padding:0">×</button></span>`;
    }).join('');
  listEl.querySelectorAll('[data-perm-rm-group]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rmGid = btn.dataset.permRmGroup;
      const nextGroups = { ...(botPermCache?.groups || {}) };
      delete nextGroups[rmGid];
      const r = await api('/api/permissions', 'POST', { replaceGroups: true, groups: nextGroups });
      if (r?.ok) {
        showConsoleToast(`已移除群 ${rmGid} 的独立权限覆写`);
        void loadBotPermissions();
      }
    });
  });
}

async function loadBotPermissions() {
  const box = document.getElementById('permMatrixTable');
  if (!box) return;
  try {
    const [r, v2Res] = await Promise.all([
      api('/api/permissions'),
      api('/api/socialV2/config').catch(() => null),
    ]);
    if (!r || !r.ok || !r.config) return;
    botPermCache = r.config;
    const lim = r.config.limits || {};
    const imgEl = document.getElementById('permLimitImages');
    const atsEl = document.getElementById('permLimitAts');
    const pokeEl = document.getElementById('permLimitPokeSec');
    if (imgEl) imgEl.value = lim.maxImagesPerTurn ?? 2;
    if (atsEl) atsEl.value = lim.maxAtsPerMessage ?? 3;
    if (pokeEl) pokeEl.value = lim.pokeCooldownSec ?? 60;

    const v2Cfg = v2Res && v2Res.config ? v2Res.config : null;
    const g = r.config.global || {};
    const autoCfg = r.config.roles?.autonomous || {};
    const ownerCfg = r.config.roles?.owner || {};
    const memberCfg = r.config.roles?.member || {};
    const rowsHtml = PERM_UI_ACTIONS.map(([act, label, isHighRisk]) => {
      const defaultBool = !isHighRisk;
      const gVal = typeof g[act] === 'boolean' ? g[act] : defaultBool;
      const autoVal = typeof autoCfg[act] === 'boolean' ? autoCfg[act] : gVal;
      const allowed = isHighRisk ? (gVal === true && autoVal === true) : (gVal !== false && autoVal !== false);
      const checked = allowed ? 'checked' : '';
      const toolOff = isPermActionDisabledInSocialV2(act, v2Cfg);
      const riskBadge = isHighRisk
        ? ' <span class="pill r" style="margin-left:6px;font-size:11px">高危默认关</span>'
        : '';
      const badgeHtml = toolOff
        ? ' <span class="pill" style="margin-left:6px;opacity:.78;font-size:11px;font-weight:500" title="已在「发言模式 → 功能与工具开关」中关闭">工具已关闭</span>'
        : '';
      const roleInfo = isHighRisk
        ? `<span class="meta">主人:${ownerCfg[act] === true ? '放行' : '锁死'} · 群友:${memberCfg[act] === true ? '放行' : '锁死'}</span>`
        : `<span class="meta">常规交互动作</span>`;
      return `<tr${toolOff ? ' style="opacity:.72"' : ''}>`
        + `<td><b>${esc(label)}</b> <code style="font-size:11px">${esc(act)}</code>${riskBadge}${badgeHtml}</td>`
        + `<td>${roleInfo}</td>`
        + `<td><label><input type="checkbox" data-perm-global="${esc(act)}" data-perm-risk="${isHighRisk ? '1' : '0'}" ${checked}> ${isHighRisk ? '允许执行（谨慎）' : '网关放行'}</label></td>`
        + `</tr>`;
    }).join('');
    box.innerHTML = `<table class="table"><thead><tr><th>动作项（共 ${PERM_UI_ACTIONS.length} 项细粒度开关）</th><th>分级策略</th><th>网关总闸（热生效）</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
    renderPermGroupOverrides(r.config.groups || {});
  } catch {}
}

document.getElementById('permSaveBtn')?.addEventListener('click', async () => {
  const msgEl = document.getElementById('permSaveMsg');
  const globalPatch = {};
  const autoPatch = {};
  const ownerPatch = {};
  const memberPatch = {};
  document.querySelectorAll('[data-perm-global]').forEach((el) => {
    const act = el.dataset.permGlobal;
    const isRisk = el.dataset.permRisk === '1';
    globalPatch[act] = el.checked;
    autoPatch[act] = el.checked;
    if (isRisk) {
      ownerPatch[act] = el.checked;
      memberPatch[act] = false;
    }
  });
  const gid = document.getElementById('permGroupOverrideId')?.value?.replace(/\D/g, '') || '';
  const groupsPatch = {};
  if (gid) {
    groupsPatch[gid] = {
      sendImage: document.getElementById('permGroupSendImage')?.checked !== false,
      sendPoke: document.getElementById('permGroupSendPoke')?.checked !== false,
      atAll: document.getElementById('permGroupAtAll')?.checked === true,
      muteMember: document.getElementById('permGroupMuteMember')?.checked === true,
      kickMember: document.getElementById('permGroupKickMember')?.checked === true,
    };
  }
  const r = await api('/api/permissions', 'POST', {
    global: globalPatch,
    roles: { owner: ownerPatch, member: memberPatch, autonomous: autoPatch },
    groups: groupsPatch,
    limits: {
      maxImagesPerTurn: Math.max(0, Number(document.getElementById('permLimitImages')?.value) || 0),
      maxAtsPerMessage: Math.max(0, Number(document.getElementById('permLimitAts')?.value) || 0),
      pokeCooldownSec: Math.max(0, Number(document.getElementById('permLimitPokeSec')?.value) || 0),
    },
  });
  if (r && r.ok) {
    if (msgEl) { msgEl.textContent = gid ? `✅ 已保存 22 项权限表并覆写群 ${gid}` : '✅ 22 项三维权限矩阵已保存生效'; msgEl.className = 'meta ok'; }
    showConsoleToast('✅ 22 项细粒度动作权限表已保存');
    void loadBotPermissions();
  } else if (msgEl) {
    msgEl.textContent = '❌ ' + (r?.error || '保存失败'); msgEl.className = 'meta err';
  }
});

// ── 沉默轮旁路判官 UI ────────────────────────────────────────────────────────
async function loadSilenceJudge() {
  try {
    const r = await api('/api/silence-judge');
    if (!r || !r.ok) return;
    const cfg = r.config || {};
    const st = r.stats || {};
    const sel = document.getElementById('sjModeSelect');
    const sl = document.getElementById('sjThresholdSlider');
    const lbl = document.getElementById('sjThresholdVal');
    const sum = document.getElementById('sjStatsSummary');
    if (sel) sel.value = cfg.mode || 'shadow';
    if (sl) {
      sl.value = String(Math.round((Number(cfg.threshold) || 0.45) * 100));
      if (typeof setLgSliderPct === 'function') setLgSliderPct(sl);
    }
    if (lbl) lbl.textContent = (Number(cfg.threshold) || 0.45).toFixed(2);
    if (sum) {
      sum.textContent = `已预审 ${st.totalEvaluated || 0} 次 · 建议跳过 ${st.wouldSkip || 0} 次 (${st.skipRatePct || 0}%) · 实际拦截 ${st.actuallyBlocked || 0} 次（约省 ${(Math.round((st.estimatedSavedTokens || 0) / 1000))}k tokens）`;
    }
  } catch {}
}

document.getElementById('sjThresholdSlider')?.addEventListener('input', function () {
  const lbl = document.getElementById('sjThresholdVal');
  if (lbl) lbl.textContent = (Number(this.value) / 100).toFixed(2);
  if (typeof setLgSliderPct === 'function') setLgSliderPct(this);
});
document.getElementById('sjModeSelect')?.addEventListener('change', async function () {
  const th = Number(document.getElementById('sjThresholdSlider')?.value || 45) / 100;
  const r = await api('/api/silence-judge', 'POST', { mode: this.value, threshold: th });
  if (r && r.ok) {
    showConsoleToast(`⚖️ 沉默轮判官已切换为「${this.value}」`);
    void loadSilenceJudge();
  }
});
document.getElementById('sjThresholdSlider')?.addEventListener('change', async function () {
  const mode = document.getElementById('sjModeSelect')?.value || 'shadow';
  const r = await api('/api/silence-judge', 'POST', { mode, threshold: Number(this.value) / 100 });
  if (r && r.ok) void loadSilenceJudge();
});
document.getElementById('sjResetStatsBtn')?.addEventListener('click', async () => {
  await api('/api/silence-judge', 'POST', { resetStats: true });
  showConsoleToast('已清空沉默轮判官统计');
  void loadSilenceJudge();
});

document.getElementById('v2LockAgentWakeOverride')?.addEventListener('change', async function () {
  const locked = this.checked;
  const r = await api('/api/socialV2/config', 'POST', { wake: { lockAgentWakeOverride: locked } });
  if (r && r.ok) {
    showConsoleToast(locked ? '🔒 已锁定控制台档位：禁止猫自行切活跃或调高概率' : '🔓 已解除档位锁定：允许猫自主调整唤醒模式');
  }
});

// ── 跨群档案去重计数工具（供 overview-dashboard.js 复用） ────────────────────
function mergeProfilesByUser(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const groupsMap = new Map();
  for (const p of list) {
    const rawUid = String(p?.userId || p?.uin || '').trim();
    const isWc = String(p?.groupId || p?.scope || '').toLowerCase().includes('wechat');
    const lnk = p?.linkedIdentity;
    const uidKey = lnk
      ? `link:${lnk.qq}:${lnk.wechat}`
      : (rawUid ? `${isWc ? 'wc' : 'qq'}:${rawUid}` : `${String(p?.groupId || '')}:${rawUid}`);
    if (!groupsMap.has(uidKey)) groupsMap.set(uidKey, p);
  }
  return Array.from(groupsMap.values());
}

if (typeof window !== 'undefined' && window.HakimiViews && typeof window.HakimiViews.register === 'function') {
  window.HakimiViews.register('access-permissions-and-judge', {
    loadBotPermissions,
    loadSilenceJudge,
    mergeProfilesByUser,
  }, { allowOverride: true });
}

  const __pub = { loadBotPermissions, loadSilenceJudge, mergeProfilesByUser };
  if (AYL) {
    AYL.exportGlobal(__pub, 'access-permissions-and-judge');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('access-permissions-and-judge', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
