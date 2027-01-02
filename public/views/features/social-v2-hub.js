(function initView_features_social_v2_hub(globalScope) {
  const __run = function (AYL) {
// ── 发言模式：全部功能开关面板（拨动即保存、分类/状态筛选与搜索） ──────────────
const V2_HUB_CATS = [
  { id: 'trigger', name: '群聊触发与互动', desc: '主动冒泡、蹲守、复读与入群欢迎。', icon: '<path d="M21 14.5a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>' },
  { id: 'memory', name: '唤醒引导', desc: '唤醒参数参考引导（黑话词库已迁入「世界的尽头」）。', icon: '<ellipse cx="12" cy="5.5" rx="8" ry="2.8"/><path d="M4 5.5v6c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8v-6"/><path d="M4 11.5v6c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8v-6"/>' },
  { id: 'media', name: '表情与多媒体', desc: '收藏表情、语音条与事实核验。', icon: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>' },
  { id: 'tools', name: 'AI 工具', desc: '关闭可省 Token，重启 AGY 生效。', icon: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>' },
];
const V2_HUB_COST_LABEL = { high: '高耗', mid: '中耗', low: '低耗', zero: '0 Token' };
const V2_HUB_FEATURES = [
  { id: 'proactive', cat: 'trigger', name: '群聊主动冒泡', cost: 'high', short: '在已开启的群里按概率主动开话题', desc: '在已开启的群里，冷场一段时间后按概率主动开话题。点右侧齿轮按白名单群独立开关。', el: 'v2ProactiveEnabled', body: (on) => ({ proactive: { enabled: on } }) },
  { id: 'proactiveOwner', cat: 'trigger', name: '管理员私聊主动搭话', cost: 'mid', short: '已整合至「自驱中心」单核调度，点齿轮前往', desc: '管理员私聊主动联系已由「自驱中心」单核排他内核统一管理配额、作息与冷却（切换发言模式预设不会覆盖）。点右侧齿轮直接跳转自驱中心。', el: 'v2ProactiveOwnerPrivate', body: (on) => ({ proactive: { ownerPrivateEnabled: on } }) },
  { id: 'preSleep', cat: 'trigger', name: '结束前蹲守', cost: 'high', short: '回合结束前等一下续话', desc: '回合结束前多等一会儿看有没有人接话，对话更连贯但会拉长占用。', el: 'v2PreSleepWaitEnabled', body: (on) => ({ wake: { preSleepWaitEnabled: on } }), extra: 'preSleep' },
  { id: 'recQuestion', cat: 'trigger', name: '提问唤醒', cost: 'mid', short: '群里有人提问时主动唤醒', desc: '群里出现疑似提问时也唤醒回复。', el: 'v2RecQuestion', body: (on) => ({ wake: { recommendedQuestion: on } }) },
  { id: 'recPoke', cat: 'trigger', name: '拍一拍唤醒', cost: 'low', short: '被拍一拍时唤醒回应', desc: '被拍一拍时唤醒回应。', el: 'v2RecPoke', body: (on) => ({ wake: { recommendedPoke: on } }) },
  { id: 'burst', cat: 'trigger', name: '多条连发', cost: 'low', short: '一次回复按间隔分条发出', desc: '允许一次回复拆成多条，带真人化间隔依次发出。', el: 'v2BurstEnabled', body: (on) => ({ send: { burstEnabled: on } }) },
  { id: 'repeat', cat: 'trigger', name: '跟风复读', cost: 'zero', short: '多人同句时零耗时跟风复读', desc: '3 位以上群友连发相同短句时由网关直接复读一句，单群 3 分钟冷却。', el: 'v2RepeatChainEnabled', body: (on) => ({ repeatChain: { enabled: on } }) },
  { id: 'welcome', cat: 'trigger', name: '新人入群欢迎', cost: 'zero', short: '新群友进群时自动欢迎', desc: '自动欢迎新群友，单群 60 秒冷却；可选 0 Token 模板或 AI 人设欢迎。', el: 'v2GroupWelcomeEnabled', body: (on) => ({ groupWelcome: { enabled: on } }), extra: 'welcome' },
  { id: 'longForward', cat: 'trigger', name: '长回复合并转发', cost: 'zero', short: '长文本自动打包合并转发', desc: '回复超过 280 字或 8 行时打包成合并转发卡片，避免刷屏。', el: 'v2LongForwardEnabled', body: (on) => ({ longForward: { enabled: on } }) },
  { id: 'reminders', cat: 'trigger', name: '持久化每日闹钟与定时提醒', cost: 'zero', short: '聊天一句话设跨重启定时提醒', desc: '直接在聊天里说「每天 7:30 叫我起床」即可写入本地持久化闹钟，跨会话/重启不掉，平时 0 Token 消耗，到点自动唤醒。', el: 'v2RemindersEnabled', body: (on) => ({ tools: { reminders: on } }) },
  { id: 'messageMerge', cat: 'trigger', name: '对话合并（防抖等待）', cost: 'zero', short: '防抖合并连发消息再回复', desc: '收到消息后先等待几秒，期间连发的多条消息会自动顺延并一并交给模型处理，避免拆开刷屏并节省额度。', el: 'v2MessageMergeEnabled', body: (on) => ({ wake: { messageMergeEnabled: on } }), extra: 'messageMerge' },
  { id: 'recs', cat: 'memory', name: '唤醒推荐值引导', cost: 'mid', short: '在提示词附带潜水与唤醒参考', desc: '在提示词里附带推荐的潜水/唤醒参数；关闭后由角色完全自主判断。', el: 'v2ProvideRecommendations', body: (on) => ({ provideRecommendations: on }) },
  { id: 'sticker', cat: 'media', name: '表情包体系', cost: 'mid', short: '识别并发送群聊表情包', desc: '同步 QQ 收藏表情，让对话支持识别并发送表情包。', el: 'v2StickerEnabled', body: (on) => ({ sticker: { enabled: on } }) },
  { id: 'stickerBuiltin', cat: 'media', name: '启用内置表情包', cost: 'low', short: '附带插件内置三套表情包', desc: '启用插件自带内置表情包；关闭后仅用自定义目录与 QQ 收藏。', el: 'v2StickerIncludeBuiltin', body: (on) => ({ sticker: { includeBuiltinStickers: on } }) },
  { id: 'voiceTts', cat: 'media', name: 'AI 语音条合成 (TTS)', cost: 'low', short: '把回复合成为 QQ 语音条', desc: '默认内置免费 Edge-TTS，将口语回复合成为 QQ 语音条发出（支持豆包 / Fish Audio Drama 3 / Gemini / BreezeBlue / GPT-SoVITS）。', el: 'v2TtsEnabled', body: (on) => ({ voice: { tts: { enabled: on } } }) },
  { id: 'music', cat: 'media', name: '网易云 / QQ 音乐听歌与点歌', cost: 'low', short: '原生听歌识旋律歌词，也能搜歌发音乐卡片', desc: '解析网易云音乐与 QQ 音乐长短链/分享卡片，截取精华音轨供原生多模态收听旋律与唱腔（附双语歌词与热评），同时支持主动搜歌发音乐卡片。点右侧齿轮配置试听参数与可选 VIP Cookie。', el: 'v2MusicEnabled', body: (on) => ({ tools: { music: on } }) },
  { id: 'factCheck', cat: 'media', name: '事实核验（辟谣查证）', cost: 'low', short: '联网核验消息/图片真伪', desc: '引用消息/图片/合并转发说「求真」或「查真假」自动联网核验辟谣，支持可选自动嗅探与 24h 零 Token 缓存。', el: 'v2FcEnabled', body: (on) => ({ factCheck: { enabled: on } }) },
  { id: 'stickerPrompt', cat: 'media', name: '表情摘要注入提示词', cost: 'mid', short: '附带常用表情摘要提高命中率', desc: '每次唤醒附带常用表情摘要，发表情更准但会增加提示词体积。', el: 'v2StickerIncludePrompt', body: (on) => ({ sticker: { includeInPrompt: on } }) },
  { id: 'stickerCollect', cat: 'media', name: 'AI 收藏表情', cost: 'low', short: '自动收藏群友常用表情', desc: '自动收藏群友发的常用表情并记录简短备注。', el: 'v2StickerCollectEnabled', body: (on) => ({ sticker: { collect: { enabled: on } } }) },
];
let v2HubTab = 'trigger';
let v2HubFilter = 'all';
let v2HubQuery = '';
let v2HubSlangCfg = null;

function v2HubToolFeatures() {
  return Array.from(document.querySelectorAll('#section-social-v2 [data-v2-tool]')).map((input) => {
    const label = input.closest('label');
    const key = input.dataset.v2Tool;
    return {
      id: 'tool:' + key,
      cat: 'tools',
      tool: true,
      name: label?.querySelector('b')?.textContent?.trim() || key,
      cost: key === 'setStickerRemark' ? 'high' : 'low',
      desc: label?.querySelector('.meta')?.textContent?.trim() || '',
      input,
      body: (on) => ({ tools: { [key]: on } }),
    };
  });
}

function v2HubAllFeatures() {
  return [...V2_HUB_FEATURES, ...v2HubToolFeatures()];
}

function v2HubIsOn(f) {
  if (f.slang) return v2HubSlangCfg ? v2HubSlangCfg[f.slang] === true : false;
  const el = f.input || document.getElementById(f.el);
  return Boolean(el && el.checked);
}

function v2HubMatches(f) {
  if (!v2HubQuery && v2HubTab && v2HubTab !== 'all' && f.cat !== v2HubTab) return false;
  const on = v2HubIsOn(f);
  if (v2HubFilter === 'high' && f.cost !== 'high') return false;
  if (v2HubFilter === 'on' && !on) return false;
  if (v2HubFilter === 'off' && on) return false;
  if (v2HubQuery) {
    const hay = `${f.name} ${f.desc} ${f.id}`.toLowerCase();
    if (!hay.includes(v2HubQuery)) return false;
  }
  return true;
}

let __v2HubLastTabsHtml = '';
let __v2HubLastFiltersHtml = '';
let __v2HubLastBodySig = '';
let __v2HubLastSlangHtml = '';

function v2HubMergeConfigPatch(target, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {};
      v2HubMergeConfigPatch(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}

function v2HubCardHtml(f) {
  const on = v2HubIsOn(f);
  const title = f.tool ? `<code>${esc(f.name)}</code>` : `<strong>${esc(f.name)}</strong>`;
  const descStr = String(f.desc || '').trim();
  const shortStr = String(f.short || descStr).trim();
  const needInfo = descStr.length > shortStr.length || descStr.length > 20;
  const infoTag = needInfo
    ? `<span class="v2-feat-info" tabindex="0" title="${esc(descStr)}" aria-label="${esc(descStr)}">ⓘ</span>`
    : '';
  return `<div class="v2-feat${on ? '' : ' is-off'}" data-feat-id="${esc(f.id)}">`
    + `<div class="v2-feat-main"><div class="v2-feat-top">${title}<span class="v2-feat-cost ${f.cost}">${V2_HUB_COST_LABEL[f.cost] || ''}</span></div>`
    + `<div class="v2-feat-desc-row"><div class="v2-feat-desc" title="${esc(descStr)}">${esc(shortStr)}</div>${infoTag}</div><div class="v2-feat-extra"></div></div>`
    + (f.id === 'proactive' ? '<button type="button" class="v2-group-gear" data-open-proactive-groups aria-label="分群主动冒泡设置" title="按群独立设置主动冒泡" aria-controls="v2GroupProactivePage"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m10 2-.5 2.4-2 .9-2.2-.8-2 3.5L5 9.6v2.8L3.3 14l2 3.5 2.2-.8 2 .9.5 2.4h4l.5-2.4 2-.9 2.2.8 2-3.5-1.7-1.6V9.6L20.7 8l-2-3.5-2.2.8-2-.9L14 2z"/><circle cx="12" cy="11" r="3"/></svg></button>' : '')
    + (f.id === 'proactiveOwner' ? '<button type="button" class="v2-group-gear" data-open-proactive-owner aria-label="前往自驱中心管理主动搭话" title="已整合至「自驱中心」，点击跳转" aria-controls="section-autonomy-center"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m10 2-.5 2.4-2 .9-2.2-.8-2 3.5L5 9.6v2.8L3.3 14l2 3.5 2.2-.8 2 .9.5 2.4h4l.5-2.4 2-.9 2.2.8 2-3.5-1.7-1.6V9.6L20.7 8l-2-3.5-2.2.8-2-.9L14 2z"/><circle cx="12" cy="11" r="3"/></svg></button>' : '')
    + (f.id === 'music' ? '<button type="button" class="v2-group-gear" data-open-music-config aria-label="网易云与 QQ 音乐设置" title="配置试听截取时长、可选 VIP Cookie 与链接测试" aria-controls="v2MusicConfigPage"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m10 2-.5 2.4-2 .9-2.2-.8-2 3.5L5 9.6v2.8L3.3 14l2 3.5 2.2-.8 2 .9.5 2.4h4l.5-2.4 2-.9 2.2.8 2-3.5-1.7-1.6V9.6L20.7 8l-2-3.5-2.2.8-2-.9L14 2z"/><circle cx="12" cy="11" r="3"/></svg></button>' : '')
    + `<label class="v2-switch" title="${on ? '点击关闭' : '点击开启'}"><input type="checkbox" role="switch" aria-checked="${on ? 'true' : 'false'}" data-feat-toggle="${esc(f.id)}"${on ? ' checked' : ''} aria-label="${esc(f.name)}"><span></span></label>`
    + '</div>';
}

function v2HubMountWelcomeExtra(container) {
  const slot = container.querySelector('[data-feat-id="welcome"] .v2-feat-extra');
  const modeEl = document.getElementById('v2GroupWelcomeMode');
  const tplEl = document.getElementById('v2GroupWelcomeTemplate');
  if (!slot || !modeEl || !tplEl) return;
  modeEl.style.minWidth = '150px';
  tplEl.style.minWidth = '160px';
  tplEl.style.flex = '1';
  slot.append(modeEl, tplEl);
}

function v2HubBindToggles(container) {
  if (!container || container.__v2HubDelegated) return;
  container.__v2HubDelegated = true;
  container.addEventListener('change', (ev) => {
    const input = ev.target?.closest?.('[data-feat-toggle]');
    if (!input) return;
    input.setAttribute('aria-checked', String(input.checked));
    const id = input.dataset.featToggle;
    const f = v2HubAllFeatures().find((item) => item.id === id);
    if (f) void v2HubToggle(f, input);
  });
  container.addEventListener('click', (ev) => {
    const groupBtn = ev.target?.closest?.('[data-hub-group-toggle]');
    if (!groupBtn) return;
    const catId = groupBtn.dataset.hubGroupToggle;
    if (catId) void v2HubToggleGroup(catId, groupBtn);
  });
}

let v2HubWelcomeStash = null;
let v2HubMessageMergeStash = null;
let v2HubPreSleepStash = null;

function formatPreSleepHintText(minVal) {
  const secs = Math.round(minVal * 60);
  return minVal < 1 ? `${secs}秒` : `${minVal}分钟 (${secs}秒)`;
}

function syncPreSleepWaitUi(minVal) {
  const advEl = document.getElementById('v2PreSleepWaitMin');
  const cardEl = document.getElementById('v2PreSleepWaitCardMin');
  const hintEl = document.getElementById('v2PreSleepWaitCardHint');
  if (advEl) advEl.value = String(minVal);
  if (cardEl) cardEl.value = String(minVal);
  if (hintEl) hintEl.textContent = formatPreSleepHintText(minVal);
}

// 重绘前把欢迎模式/模板控件收回原位，避免 innerHTML 重写时把带事件的原始控件一起销毁。
function v2HubStashWelcomeExtra() {
  const modeEl = document.getElementById('v2GroupWelcomeMode');
  const tplEl = document.getElementById('v2GroupWelcomeTemplate');
  if (!modeEl || !tplEl) return;
  if (!v2HubWelcomeStash) v2HubWelcomeStash = modeEl.parentElement;
  if (v2HubWelcomeStash && modeEl.parentElement !== v2HubWelcomeStash) v2HubWelcomeStash.append(modeEl, tplEl);
}

// 重绘前把对话合并的等待秒数控件收回原位并隐藏，避免被 innerHTML 销毁。
function v2HubStashMessageMergeExtra() {
  const wrap = document.getElementById('v2MessageMergeExtraWrap');
  if (!wrap) return;
  if (!v2HubMessageMergeStash) v2HubMessageMergeStash = wrap.parentElement;
  wrap.hidden = true;
  if (v2HubMessageMergeStash && wrap.parentElement !== v2HubMessageMergeStash) v2HubMessageMergeStash.append(wrap);
}

function v2HubMountMessageMergeExtra(container) {
  const slot = container.querySelector('[data-feat-id="messageMerge"] .v2-feat-extra');
  const wrap = document.getElementById('v2MessageMergeExtraWrap');
  if (!slot || !wrap) return;
  wrap.hidden = false;
  slot.append(wrap);
}

// 重绘前把结束前蹲守的时长控件收回原位并隐藏，避免被 innerHTML 销毁。
function v2HubStashPreSleepExtra() {
  const wrap = document.getElementById('v2PreSleepExtraWrap');
  if (!wrap) return;
  if (!v2HubPreSleepStash) v2HubPreSleepStash = wrap.parentElement;
  wrap.hidden = true;
  if (v2HubPreSleepStash && wrap.parentElement !== v2HubPreSleepStash) v2HubPreSleepStash.append(wrap);
}

function v2HubMountPreSleepExtra(container) {
  const slot = container.querySelector('[data-feat-id="preSleep"] .v2-feat-extra');
  const wrap = document.getElementById('v2PreSleepExtraWrap');
  if (!slot || !wrap) return;
  wrap.hidden = false;
  slot.append(wrap);
}

let __v2HubLastStructSig = '';

function v2HubSyncCardNodeState(card, f) {
  if (!card || !f) return;
  const on = v2HubIsOn(f);
  card.classList.toggle('is-off', !on);
  const sw = card.querySelector('label.v2-switch');
  if (sw) sw.title = on ? '点击关闭' : '点击开启';
  const inp = card.querySelector('[data-feat-toggle]');
  if (inp) {
    if (inp.checked !== on) inp.checked = on;
    inp.setAttribute('aria-checked', on ? 'true' : 'false');
  }
}

function v2HubPatchFeatListInPlace(gridEl, feats) {
  if (!gridEl || !Array.isArray(feats)) return false;
  const cards = Array.from(gridEl.children).filter((el) => el && el.classList && el.classList.contains('v2-feat'));
  if (cards.length !== feats.length) return false;
  for (let i = 0; i < feats.length; i += 1) {
    if (cards[i].dataset.featId !== feats[i].id) return false;
  }
  for (let i = 0; i < feats.length; i += 1) {
    v2HubSyncCardNodeState(cards[i], feats[i]);
  }
  return true;
}

function renderV2FeatureHub({ animate = false, force = false } = {}) {
  const body = document.getElementById('v2HubBody');
  if (!body) {
    renderSlangQuickSwitches();
    return;
  }
  v2HubBindToggles(body);
  const all = v2HubAllFeatures();
  const totalEl = document.getElementById('v2HubTotal');
  if (totalEl) totalEl.textContent = String(all.length);

  if (!V2_HUB_CATS.some((c) => c.id === v2HubTab)) {
    v2HubTab = V2_HUB_CATS[0].id;
  }
  const tabsEl = document.getElementById('v2HubTabs');
  if (tabsEl) {
    const catSig = V2_HUB_CATS.map((t) => t.id).join(',');
    if (tabsEl.dataset.hubCatSig !== catSig || !tabsEl.querySelector('[data-hub-tab]')) {
      tabsEl.dataset.hubCatSig = catSig;
      tabsEl.innerHTML = V2_HUB_CATS.map((t) => (
        `<button type="button" role="tab" data-hub-tab="${t.id}" class="v2-hub-tab${v2HubTab === t.id ? ' is-active' : ''}" aria-selected="${v2HubTab === t.id}">`
        + `<svg class="lg-sf-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>`
        + `<span>${esc(t.name)}</span></button>`
      )).join('');
      if (typeof mountLiquidSegmented === 'function' && !tabsEl.__lgSeg) {
        mountLiquidSegmented(tabsEl, {
          itemSelector: '[data-hub-tab]',
          activeClass: 'is-active',
          onPick: (btn) => {
            const nextId = btn?.dataset?.hubTab;
            if (!nextId || nextId === v2HubTab) return;
            v2HubTab = nextId;
            renderV2FeatureHub({ animate: true });
          },
        });
      }
    } else {
      tabsEl.querySelectorAll('[data-hub-tab]').forEach((btn) => {
        const active = btn.dataset.hubTab === v2HubTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
    }
    tabsEl.__lgSeg?.sync?.();
  }
  const filtersEl = document.getElementById('v2HubFilters');
  if (filtersEl) {
    const onCount = all.filter(v2HubIsOn).length;
    const filters = [
      { id: 'all', name: '全部状态' },
      { id: 'high', name: `高耗 ${all.filter((f) => f.cost === 'high').length}` },
      { id: 'on', name: `已启用 ${onCount}` },
      { id: 'off', name: `已关闭 ${all.length - onCount}` },
    ];
    const nextFiltersHtml = filters.map((x) => `<button type="button" data-hub-filter="${x.id}" class="${v2HubFilter === x.id ? 'is-active' : ''}">${esc(x.name)}</button>`).join('');
    if (nextFiltersHtml !== __v2HubLastFiltersHtml) {
      __v2HubLastFiltersHtml = nextFiltersHtml;
      filtersEl.innerHTML = nextFiltersHtml;
    }
  }

  const nextBodySig = JSON.stringify([v2HubTab, v2HubFilter, v2HubQuery, all.map((f) => [f.id, v2HubIsOn(f)])]);
  if (!animate && !force && nextBodySig === __v2HubLastBodySig && body.children.length > 0) {
    renderSlangQuickSwitches();
    return;
  }

  const visibleGroups = V2_HUB_CATS.map((cat) => {
    const inCat = all.filter((f) => f.cat === cat.id);
    const shown = inCat.filter(v2HubMatches);
    return { cat, inCat, shown };
  }).filter((g) => g.shown.length > 0);

  const nextStructSig = JSON.stringify(visibleGroups.map((g) => [g.cat.id, g.shown.map((f) => f.id)]));
  if (!animate && !force && visibleGroups.length > 0 && nextStructSig === __v2HubLastStructSig) {
    const groupNodes = Array.from(body.querySelectorAll('.v2-hub-group'));
    if (groupNodes.length === visibleGroups.length) {
      let patchedAll = true;
      for (let i = 0; i < visibleGroups.length; i += 1) {
        const g = visibleGroups[i];
        const gNode = groupNodes[i];
        const gridEl = gNode.querySelector('.v2-hub-grid');
        if (!v2HubPatchFeatListInPlace(gridEl, g.shown)) {
          patchedAll = false;
          break;
        }
        const countBtn = gNode.querySelector('.v2-hub-group-count');
        if (countBtn) {
          const onInCat = g.inCat.filter(v2HubIsOn).length;
          const allOn = onInCat === g.inCat.length;
          countBtn.textContent = `${onInCat} / ${g.inCat.length} 已启用`;
          countBtn.title = `点击一键${allOn ? '关闭' : '开启'}本组全部 ${g.inCat.length} 项功能`;
        }
      }
      if (patchedAll) {
        __v2HubLastBodySig = nextBodySig;
        renderSlangQuickSwitches();
        return;
      }
    }
  }

  __v2HubLastBodySig = nextBodySig;
  __v2HubLastStructSig = nextStructSig;

  v2HubStashWelcomeExtra();
  v2HubStashMessageMergeExtra();
  v2HubStashPreSleepExtra();

  const groups = visibleGroups.map(({ cat, inCat, shown }) => {
    const onInCat = inCat.filter(v2HubIsOn).length;
    const allOn = onInCat === inCat.length;
    return `<div class="v2-hub-group"><div class="v2-hub-group-head"><div>`
      + `<div class="v2-hub-group-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cat.icon}</svg>${esc(cat.name)}</div>`
      + `<div class="v2-hub-group-desc">${esc(cat.desc)}</div></div>`
      + `<button type="button" class="v2-hub-group-count" data-hub-group-toggle="${esc(cat.id)}" title="点击一键${allOn ? '关闭' : '开启'}本组全部 ${inCat.length} 项功能">${onInCat} / ${inCat.length} 已启用</button></div>`
      + `<div class="v2-hub-grid">${shown.map(v2HubCardHtml).join('')}</div></div>`;
  }).join('');
  body.innerHTML = groups || '<div class="v2-hub-empty">没有符合条件的功能</div>';
  v2HubMountWelcomeExtra(body);
  v2HubMountMessageMergeExtra(body);
  v2HubMountPreSleepExtra(body);
  renderSlangQuickSwitches();
  if (animate) {
    const nodes = Array.from(body.querySelectorAll('.v2-hub-group-head, .v2-feat')).slice(0, 24);
    if (nodes.length > 0 && typeof window.staggerRevealCards === 'function') {
      window.staggerRevealCards(nodes, { baseDelay: 12, stepMs: 24, maxDelay: 280, sortVisual: false });
    } else if (typeof window.animateSubPanel === 'function') {
      window.animateSubPanel(body);
    }
  }
}

function renderSlangQuickSwitches() {
  const box = document.getElementById('slangQuickSwitches');
  if (!box) return;
  v2HubBindToggles(box);
  const feats = V2_HUB_FEATURES.filter((f) => f.slang);
  if (v2HubPatchFeatListInPlace(box, feats)) {
    __v2HubLastSlangHtml = feats.map(v2HubCardHtml).join('');
    return;
  }
  const nextHtml = feats.map(v2HubCardHtml).join('');
  if (nextHtml === __v2HubLastSlangHtml && box.children.length > 0) return;
  __v2HubLastSlangHtml = nextHtml;
  box.innerHTML = nextHtml;
}
window.renderSlangQuickSwitches = renderSlangQuickSwitches;
window.syncV2HubSlangCfg = function syncV2HubSlangCfg(nextCfg) {
  v2HubSlangCfg = nextCfg && typeof nextCfg === 'object' ? { ...nextCfg } : {};
  renderV2FeatureHub();
};
renderSlangQuickSwitches();

async function v2HubToggleGroup(catId, btn) {
  const cat = V2_HUB_CATS.find((c) => c.id === catId);
  const all = v2HubAllFeatures();
  const inCat = all.filter((f) => f.cat === catId);
  if (!inCat.length) return;
  const nextOn = inCat.some((f) => !v2HubIsOn(f));
  const targets = inCat.filter((f) => v2HubIsOn(f) !== nextOn);
  if (!targets.length) return;
  if (btn) btn.disabled = true;
  try {
    const slangPatch = {};
    const v2Patch = {};
    let hasSlang = false;
    let hasV2 = false;
    for (const f of targets) {
      if (f.slang) {
        slangPatch[f.slang] = nextOn;
        hasSlang = true;
      } else {
        v2HubMergeConfigPatch(v2Patch, f.body(nextOn));
        hasV2 = true;
      }
    }
    if (hasSlang) {
      const r = await api('/api/slang/config', 'POST', slangPatch);
      if (!r || !r.ok) throw new Error(r?.error || '黑话配置保存失败');
    }
    v2Patch.activePreset = '';
    let presetRes = null;
    if (hasV2) {
      const r = await api('/api/socialV2/config', 'POST', v2Patch);
      if (!r || !r.ok) throw new Error(r?.error || '功能开关批量保存失败');
      presetRes = r;
    } else if (hasSlang) {
      try { presetRes = await api('/api/socialV2/config', 'POST', { activePreset: '' }); } catch {}
    }
    for (const f of targets) {
      if (f.slang) {
        v2HubSlangCfg = { ...(v2HubSlangCfg || {}), [f.slang]: nextOn };
        const pageEl = document.getElementById({ enabled: 'slangEnabled', autoExtract: 'slangAutoExtract', autoResearch: 'slangAutoResearch', autoConfirm: 'slangAutoConfirm' }[f.slang]);
        if (pageEl) pageEl.checked = nextOn;
      } else {
        const src = f.input || document.getElementById(f.el);
        if (src) src.checked = nextOn;
      }
    }
    updateV2PromptOverheadCard();
    renderV2FeatureHub({ force: true });
    syncV2PresetCards(typeof presetRes?.config?.activePreset === 'string' ? presetRes.config.activePreset : '');
    showConsoleToast(`${nextOn ? '✅ 已整组开启' : '⏸ 已整组关闭'}「${cat?.name || catId}」(${targets.length} 项)${catId === 'tools' ? '（重启 AGY 后生效）' : ''}`);
  } catch (err) {
    showConsoleToast('❌ 整组切换失败：' + (err?.message ?? err));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function refreshV2HubSlangCfg() {
  try {
    const r = await api('/api/slang');
    v2HubSlangCfg = r?.config || {};
  } catch {
    v2HubSlangCfg = v2HubSlangCfg || {};
  }
  renderV2FeatureHub();
  updateV2PromptOverheadCard();
}

async function v2HubToggle(f, input) {
  if (input.__lgSaving) return;
  const on = input.checked;
  input.__lgSaving = true;
  const swWrap = input.closest('label.v2-switch');
  const cardEl = input.closest('.v2-feat');
  swWrap?.classList.add('is-toggle-saving');
  if (swWrap) swWrap.title = on ? '点击关闭' : '点击开启';
  cardEl?.classList.toggle('is-off', !on);
  input.setAttribute('aria-checked', String(on));
  try {
    let r;
    let presetRes = null;
    if (f.slang) {
      r = await api('/api/slang/config', 'POST', { [f.slang]: on });
      try { presetRes = await api('/api/socialV2/config', 'POST', { activePreset: '' }); } catch {}
    } else {
      r = await api('/api/socialV2/config', 'POST', { ...f.body(on), activePreset: '' });
      presetRes = r;
    }
    if (!r || !r.ok) throw new Error(r?.error || '保存失败');
    if (f.slang) {
      v2HubSlangCfg = { ...(v2HubSlangCfg || {}), [f.slang]: on };
      const pageEl = document.getElementById({ enabled: 'slangEnabled', autoExtract: 'slangAutoExtract', autoResearch: 'slangAutoResearch', autoConfirm: 'slangAutoConfirm' }[f.slang]);
      if (pageEl) pageEl.checked = on;
    } else {
      const src = f.input || document.getElementById(f.el);
      if (src) src.checked = on;
    }
    updateV2PromptOverheadCard();
    renderV2FeatureHub();
    syncV2PresetCards(typeof presetRes?.config?.activePreset === 'string' ? presetRes.config.activePreset : '');
    showConsoleToast(`${on ? '✅ 已开启' : '⏸ 已关闭'}「${f.name}」${f.tool ? '（重启 AGY 后从工具清单生效）' : ''}`);
  } catch (err) {
    input.checked = !on;
    input.setAttribute('aria-checked', String(!on));
    if (swWrap) swWrap.title = !on ? '点击关闭' : '点击开启';
    cardEl?.classList.toggle('is-off', on);
    window.__lgToggleEngine?.syncInput?.(input);
    showConsoleToast('❌ 切换失败：' + (err?.message ?? err));
  } finally {
    input.__lgSaving = false;
    swWrap?.classList.remove('is-toggle-saving');
  }
}

document.getElementById('v2HubTabs')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-hub-tab]');
  if (!btn || btn.dataset.hubTab === v2HubTab) return;
  v2HubTab = btn.dataset.hubTab;
  renderV2FeatureHub({ animate: true });
});

function getV2HubFeatureEntries() {
  const catNames = Object.fromEntries(V2_HUB_CATS.map((c) => [c.id, c.name]));
  return v2HubAllFeatures().map((f) => ({
    id: f.id,
    cat: f.cat,
    catName: catNames[f.cat] || '功能开关',
    name: f.name,
    short: f.short || '',
    desc: f.desc || '',
    elId: f.el || '',
  }));
}

function focusV2HubFeature(featureId) {
  const feat = v2HubAllFeatures().find((f) => f.id === featureId);
  if (!feat) return;
  if (typeof setConsolePage === 'function') setConsolePage('social-v2', { focus: false });
  if (typeof setV2MainTab === 'function') setV2MainTab('features', { animate: false });
  v2HubTab = feat.cat || 'trigger';
  v2HubFilter = 'all';
  v2HubQuery = '';
  const searchEl = document.getElementById('v2HubSearch');
  if (searchEl) searchEl.value = '';
  renderV2FeatureHub({ animate: false });
  requestAnimationFrame(() => {
    const safeId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(featureId) : String(featureId).replace(/"/g, '\\"');
    const card = document.querySelector(`#v2HubBody [data-feat-id="${safeId}"]`)
      || (feat.el ? document.getElementById(feat.el) : null);
    if (card) {
      card.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      card.classList?.add?.('search-highlight');
      setTimeout(() => card.classList?.remove?.('search-highlight'), 2200);
    }
  });
}

  const __pub = { formatPreSleepHintText, syncPreSleepWaitUi, renderV2FeatureHub, renderSlangQuickSwitches, refreshV2HubSlangCfg, getV2HubFeatureEntries, focusV2HubFeature };
  const __live = [
    ['v2HubFilter', () => v2HubFilter, (v) => { v2HubFilter = v; }],
    ['v2HubQuery', () => v2HubQuery, (v) => { v2HubQuery = v; }],
    ['v2HubSlangCfg', () => v2HubSlangCfg, (v) => { v2HubSlangCfg = v; }],
  ];
  if (AYL) {
    for (const [k, g, s] of __live) AYL.exportLive(k, g, s);
    AYL.exportGlobal(__pub, 'features/social-v2-hub');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
    for (const [k, g, s] of __live) Object.defineProperty(globalScope, k, { enumerable: true, configurable: true, get: g, set: s });
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/social-v2-hub', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
