(function initView_shell_router_core(globalScope) {
  const __run = function (AYL) {
// Presentation layer: keep every existing control mounted so drafts and API contracts survive navigation.
const consolePages = {
  overview: ['猫的世界', '让每一次连接，都自然发生。', '首页保持晴空极简呼吸感，模型路由、极速测速与日程衣柜收进顶部标签。'],
  live: ['猫猫围观', '所思所行，尽收眼底。', '实时透视智能体思考摘要与工具调用流水，支持随时注入管理员指令。'],
  memory: ['记忆中心', '记住每一份默契，也守住边界。', '分层记忆档案、今日滚动记忆与日志手账、L0 真源与人物档案。'],
  'world-end': ['世界的尽头', '最懂你的镜子，而非复刻你。', '全插件唯一学习与 AI 蒸馏总入口，含按需断电门禁、四列光纤矩阵与只读 3D 记忆神经星环。'],
  life: ['自驱中心', '自主作息节律与深度夜思编排。', '自驱心跳、作息节律、主动陪伴触发器与思绪夜思统一调度。'],
  persona: ['形象与声音', '赋予角色独特灵魂与声音。', '角色卡与世界书、声线 TTS（配 Voice Glow 试听）、生图锁脸与表情包统一归口。'],
  'social-v2': ['聊天策略', '自主参与，恰到好处。', '场景预设、群聊白名单、分群主动冒泡、工具开关与扩展玩法。'],
  channels: ['平台接入', '一个入口管理全部外部频道与全局感知。', '微信 Moect 流、B站、抖音、网易云、本机电脑、苹果手机与 X 统一集中接入。'],
  interact: ['互动桌面', '在桌面与牌桌间随时互动。', 'Live2D 桌宠交互标定与联机小游戏牌桌同台收纳。'],
  onboarding: ['QQ 与微信', '稳定接入，实时在线。', 'OneBot / SnowLuma 协议端连接、后台进程托管、微信并发通道与端口自愈守护。'],
  usage: ['花费账本', '每一次思考，都算得清楚。', '丝滑曲线滑动查询全天 Token 花费、吞吐量与缓存节省，附单轮 Prompt 构成与模型明细。'],
  ops: ['安全与运维', '明确边界，井然有序。', '22 项动作权限、入群 0-Token 审批、/agy 远程派活与一键环境体检自愈。'],
  'social-v1': ['一代仿真', '为自然对话，设定合适的节奏。', '调整一代仿真参与概率、周期与分条发送。'],
  market: ['插件商店', '按需扩展，即装即用。', '浏览并一键安装热插拔扩展插件，管理插件胶囊与索引源。'],
  reference: ['工具参考', '每一种能力，都清晰可见。', '查看全部内置工具与用途说明。']
};

const consolePageAliases = {
  qq: 'onboarding',
  'qq-wechat': 'onboarding',
  sessions: 'social-v2',
  whitelist: 'social-v2',
  bilibili: 'channels',
  bili: 'channels',
  douyin: 'channels',
  dy: 'channels',
  ncm: 'channels',
  music: 'channels',
  netease: 'channels',
  'after-you': 'life',
  autonomy: 'life',
  pet: 'interact',
  games: 'interact',
  slang: 'world-end',
  distill: 'world-end',
  'group-styles': 'world-end',
  strategy: 'social-v2',
  roles: 'persona',
  role: 'persona',
  mem: 'memory',
  v2: 'social-v2',
  v1: 'social-v1',
  access: 'ops',
  operations: 'ops',
  store: 'market',
  plugins: 'market',
};
function normalizeConsolePage(page) {
  const raw = String(page || '').trim();
  if (raw.startsWith('ext:')) {
    const extId = raw.slice(4).trim();
    if (extId && window.__installedExtensionsMap instanceof Map && window.__installedExtensionsMap.has(extId)) {
      return `ext:${extId}`;
    }
    return 'overview';
  }
  const extAliasMap = window.__extCapsuleAliases;
  if (extAliasMap && Object.hasOwn(extAliasMap, raw)) {
    const extView = String(extAliasMap[raw] || '');
    const extId = extView.startsWith('ext:') ? extView.slice(4) : '';
    if (extId && window.__installedExtensionsMap instanceof Map && window.__installedExtensionsMap.has(extId)) {
      return `ext:${extId}`;
    }
  }
  const mapped = Object.hasOwn(consolePageAliases, raw) ? consolePageAliases[raw] : raw;
  return Object.hasOwn(consolePages, mapped) ? mapped : 'overview';
}

const __bootLoadedPages = new Set();
function ensurePageBootLoaded(page) {
  page = normalizeConsolePage(page);
  if (!window.__allViewsBootstrapped || __bootLoadedPages.has(page)) return;
  __bootLoadedPages.add(page);
  if (page === 'overview') {
    if (typeof refreshSessions === 'function') void refreshSessions();
    if (typeof refreshOverviewLivePreview === 'function') void refreshOverviewLivePreview();
  } else if (page === 'persona') {
    if (typeof refreshRoles === 'function') void refreshRoles();
    if (typeof refreshSharedMemory === 'function') void refreshSharedMemory({ fillForm: true });
    if (typeof refreshSimPrompt === 'function') void refreshSimPrompt();
  } else if (page === 'memory') {
    if (typeof window.refreshMemoryV3Center === 'function') void window.refreshMemoryV3Center();
    else if (typeof refreshSqliteMemoryOverview === 'function') void refreshSqliteMemoryOverview();
    if (typeof refreshSharedMemory === 'function') void refreshSharedMemory({ fillForm: true });
  } else if (page === 'world-end') {
    if (typeof window.mountWorldEndView === 'function') window.mountWorldEndView();
  } else if (page === 'life') {
    if (typeof window.hydrateBlueprintHub === 'function') window.hydrateBlueprintHub('life');
  } else if (page === 'channels') {
    if (typeof window.hydrateBlueprintHub === 'function') window.hydrateBlueprintHub('channels');
  } else if (page === 'onboarding') {
    if (typeof loadOnboardingConfig === 'function') void loadOnboardingConfig();
    if (typeof loadAfterYouPanel === 'function') void loadAfterYouPanel();
  } else if (page === 'interact') {
    if (typeof window.hydrateBlueprintHub === 'function') window.hydrateBlueprintHub('interact');
  } else if (page === 'social-v2') {
    if (typeof loadV2Config === 'function') void loadV2Config();
    if (typeof refreshV2Activity === 'function') void refreshV2Activity();
    if (typeof loadV2ToolLog === 'function') void loadV2ToolLog();
  } else if (page === 'social-v1') {
    if (typeof loadSocialForm === 'function') void loadSocialForm();
  } else if (page === 'ops') {
    if (typeof window.hydrateBlueprintHub === 'function') window.hydrateBlueprintHub('ops');
  } else if (page === 'usage') {
    if (typeof refreshUsage === 'function') void refreshUsage();
    if (typeof refreshUsageChart === 'function') void refreshUsageChart();
    if (typeof refreshUsageRecent === 'function') void refreshUsageRecent();
  }
}
window.ensurePageBootLoaded = ensurePageBootLoaded;

var __pageSwitchHydrateTimer = 0;
var __pageSliderSyncRaf = 0;

var LG_BOTTOM_DOCK_SPECS = [
  { id: 'lifeMainTabs', page: 'life' },
  { id: 'personaMainTabs', page: 'persona' },
  { id: 'channelsMainTabs', page: 'channels' },
  { id: 'interactMainTabs', page: 'interact' },
  { id: 'opsMainTabs', page: 'ops' },
  {
    id: 'memMainTabs',
    page: 'memory',
    isVisible: () => {
      const sec = document.getElementById('section-memory-v3-center') || document.getElementById('section-sqlite-memory');
      return Boolean(!sec || !sec.hidden);
    },
  },
  { id: 'v2MainTabs', page: 'social-v2' },
  { id: 'marketMainTabs', page: 'market' },
  { id: 'gamesMainTabs', page: 'interact', isVisible: () => typeof window.getBlueprintHubTab === 'function' && window.getBlueprintHubTab('interact') === 'games' },
];

function syncLiquidBottomDock(page) {
  // Tessera Daylight: 保持所有二级导航栏原地处于自然文档流并应用平直下划线 .ts-subtabs，不再迁移至底部悬浮 Dock
  const activePage = normalizeConsolePage(page || (typeof currentConsolePage === 'string' ? currentConsolePage : 'overview'));
  const pWrap = document.getElementById('personaSubNavWrap');
  if (pWrap) pWrap.classList?.remove('is-dock-emptied');
  const ayWrap = document.getElementById('afterYouSubNavWrap');
  if (ayWrap) ayWrap.classList?.remove('is-dock-emptied');

  let activeBar = null;
  for (const spec of LG_BOTTOM_DOCK_SPECS) {
    const bar = document.getElementById(spec.id);
    if (!bar) continue;
    bar.classList?.remove('lg-bottom-dock', 'is-dock-active');
    bar.classList?.add('ts-subtabs');
    const isCurrentPage = spec.page === activePage;
    const isAllowed = typeof spec.isVisible === 'function' ? spec.isVisible() : true;
    const show = Boolean(isCurrentPage && isAllowed);
    if (bar.dataset?.page) {
      bar.hidden = !show;
    } else if (isCurrentPage) {
      bar.hidden = !isAllowed;
    }
    if (show) activeBar = bar;
  }
  if (document.documentElement?.dataset) {
    document.documentElement.dataset.lgHasBottomDock = '0';
  }
  return activeBar;
}
window.syncLiquidBottomDock = syncLiquidBottomDock;

function setConsolePage(page, { updateHash = true, focus = false, target = '' } = {}) {
  flushActiveSubTabExits();
  if (__pageSwitchHydrateTimer) {
    clearTimeout(__pageSwitchHydrateTimer);
    __pageSwitchHydrateTimer = 0;
  }
  const routeHint = typeof window.resolveBlueprintRoute === 'function'
    ? window.resolveBlueprintRoute(page, target)
    : null;
  page = normalizeConsolePage(routeHint?.page || page);
  const resolvedTarget = routeHint?.subTarget || target || '';
  const prevPage = typeof currentConsolePage === 'string' ? currentConsolePage : '';
  if (AYL && AYL.bus && prevPage && prevPage !== page) {
    AYL.bus.emit('view:leave', { viewId: prevPage, nextViewId: page });
  }
  if (AYL && AYL.state) AYL.state.set('currentPage', page);
  if (AYL && AYL.bus) AYL.bus.emit('view:enter', { viewId: page, prevViewId: prevPage });
  const navMotion = resolvePrimaryNavDirection(prevPage, page);
  const isInteractiveSwitch = Boolean(window.__allViewsBootstrapped && navMotion.changed);
  const gpPage = document.getElementById('v2GroupProactivePage');
  if (currentConsolePage === 'social-v2' && page !== currentConsolePage && gpPage && !gpPage.hidden) {
    if (typeof closeProactiveGroups === 'function') closeProactiveGroups(false);
  }
  const opPage = document.getElementById('v2OwnerProactivePage');
  if (currentConsolePage === 'social-v2' && page !== currentConsolePage && opPage && !opPage.hidden) {
    if (typeof closeOwnerProactivePage === 'function') closeOwnerProactivePage(false);
  }
  const mcPage = document.getElementById('v2MusicConfigPage');
  if (currentConsolePage === 'social-v2' && page !== currentConsolePage && mcPage && !mcPage.hidden) {
    if (typeof closeMusicConfigPage === 'function') closeMusicConfigPage(false);
  }
  const sessDrawer = document.getElementById('sessionDetailDrawer');
  if (page !== currentConsolePage && sessDrawer && (!sessDrawer.hidden || sessDrawer.classList.contains('is-open'))) {
    if (typeof closeSessionDetailDrawer === 'function') closeSessionDetailDrawer();
  }
  currentConsolePage = page;
  const isExtPage = page.startsWith('ext:');
  const activeExtId = isExtPage ? page.slice(4) : '';
  const activeExt = isExtPage && window.__installedExtensionsMap instanceof Map
    ? window.__installedExtensionsMap.get(activeExtId)
    : null;
  const extPageEl = document.getElementById('extCapsulePage');
  if (extPageEl && isExtPage) {
    extPageEl.dataset.page = page;
  }
  ensurePageBootLoaded(page);
  document.querySelectorAll('[data-page]').forEach((el) => {
    if (el.id === 'onboardingQuickBanner') {
      el.hidden = page !== 'overview' || el.dataset?.shouldShow !== '1';
      return;
    }
    el.hidden = isExtPage ? el.id !== 'extCapsulePage' : el.dataset.page !== page;
  });
  // 紧跟在全局 [data-page] 切换后同步二级单焦点分栏与聚合工作区，杜绝跨页泄漏与整页长墙堆叠
  if (typeof window.syncOverviewExtraSections === 'function') {
    window.syncOverviewExtraSections(page === 'overview' ? (routeHint?.ovTab || '') : '');
  }
  if (page === 'social-v2' && typeof setV2MainTab === 'function') {
    if (routeHint?.v2Tab) {
      setV2MainTab(routeHint.v2Tab, { animate: false, subTarget: resolvedTarget });
    } else if (routeHint?.hubTab === 'slang' || resolvedTarget === 'section-slang') {
      setV2MainTab('slang', { animate: false });
    } else if (resolvedTarget === 'section-whitelist-hub' || resolvedTarget === 'section-sessions' || resolvedTarget === 'section-sessions-v2-tools') {
      setV2MainTab('sessions', { animate: false, subTarget: resolvedTarget });
    } else if (resolvedTarget === 'section-v2-factcheck' || resolvedTarget === 'section-v2-trpg' || resolvedTarget === 'section-v2-qzone') {
      setV2MainTab('addons', { animate: false });
    } else {
      setV2MainTab(typeof currentV2MainTab === 'string' ? currentV2MainTab : 'wake', { animate: false });
    }
  } else {
    for (const hideId of [
      'section-v2-factcheck',
      'section-v2-trpg',
      'section-v2-qzone',
      'section-slang',
      'sessionsJumpNav',
      'section-whitelist-hub',
      'section-sessions',
      'section-sessions-v2-tools',
      'wlSaveBar',
    ]) {
      const el = document.getElementById(hideId);
      if (el) el.hidden = true;
    }
  }
  if (page === 'persona' && typeof setPersonaMainTab === 'function') {
    const targetPersonaPanel = routeHint?.personaTab
      || (resolvedTarget ? document.getElementById(resolvedTarget)?.dataset?.personaPanel : '');
    setPersonaMainTab(targetPersonaPanel || (typeof currentPersonaTab === 'string' ? currentPersonaTab : 'role'), { animate: false });
  }
  if (typeof window.syncBlueprintHubVisibility === 'function') {
    const wantChannelsHome = page === 'channels' && !routeHint?.hubTab && !resolvedTarget;
    window.syncBlueprintHubVisibility(page, {
      tab: routeHint?.hubTab || (wantChannelsHome ? 'home' : ''),
      subTarget: resolvedTarget,
      animate: wantChannelsHome && isInteractiveSwitch,
    });
  } else if (resolvedTarget && typeof window.revealSectionInSubTabs === 'function') {
    window.revealSectionInSubTabs(page, resolvedTarget);
  } else if (typeof window.syncActivePageSubTabs === 'function') {
    window.syncActivePageSubTabs(page);
  }
  if (page === 'onboarding') {
    if (resolvedTarget && typeof window.setOnboardingSubTab === 'function') {
      window.setOnboardingSubTab(resolvedTarget, { animate: false });
    } else if (typeof window.syncOnboardingSectionVisibility === 'function') {
      window.syncOnboardingSectionVisibility();
    }
  } else if (typeof window.syncOnboardingSectionVisibility === 'function') {
    window.syncOnboardingSectionVisibility();
  }
  syncLiquidBottomDock(page);
  let activePrimaryNavBtn = null;
  const primaryNavRoot = document.getElementById('mainNav');
  (primaryNavRoot && typeof primaryNavRoot.querySelectorAll === 'function' ? primaryNavRoot.querySelectorAll('[data-view]') : []).forEach(button => {
    const selected = button.dataset.view === page;
    button.classList.toggle('active', selected);
    if (selected) {
      button.setAttribute('aria-current', 'page');
      activePrimaryNavBtn = button;
    } else {
      button.removeAttribute('aria-current');
    }
  });
  if (activePrimaryNavBtn && typeof window !== 'undefined' && Number(window.innerWidth) > 0 && window.innerWidth <= 860) {
    const navEl = document.getElementById('mainNav');
    if (navEl && (Number(navEl.scrollWidth) || 0) > (Number(navEl.clientWidth) || 0) + 4) {
      const targetLeft = Math.max(
        0,
        Math.round((Number(activePrimaryNavBtn.offsetLeft) || 0) + (Number(activePrimaryNavBtn.offsetWidth) || 0) * 0.5 - (Number(navEl.clientWidth) || 0) * 0.5)
      );
      const reduced = Boolean((__reducedMotionQuery && __reducedMotionQuery.matches) || document.documentElement?.classList?.contains('spring-reduced-motion'));
      if (typeof navEl.scrollTo === 'function' && window.__allViewsBootstrapped && !reduced) {
        navEl.scrollTo({ left: targetLeft, behavior: 'smooth' });
      } else {
        navEl.scrollLeft = targetLeft;
      }
      if (window.__lgHorizontalScrollMask?.syncElement) {
        window.__lgHorizontalScrollMask.syncElement(navEl);
      }
    }
  }
  if (typeof window.onConsolePageChangedForSidebar === 'function') {
    window.onConsolePageChangedForSidebar(page);
  }
  const bc = document.getElementById('breadcrumbPage');
  const pageTitleText = isExtPage
    ? (activeExt?.capsuleLabel || activeExt?.name || activeExtId || '扩展插件')
    : consolePages[page][0];
  const pageDescText = isExtPage
    ? (activeExt?.description || `扩展插件 ${activeExtId}`)
    : consolePages[page][2];
  if (bc) bc.textContent = pageTitleText;
  document.getElementById('pageTitle').textContent = pageTitleText;
  document.getElementById('pageDescription').textContent = pageDescText;
  document.title = pageTitleText + ' · 你离开后的世界';
  if (isExtPage && typeof window.renderExtensionCapsulePage === 'function') {
    window.renderExtensionCapsulePage(activeExtId);
  }
  if (updateHash && location.hash !== '#' + page) {
    try { history.pushState({}, '', '#' + page); } catch {}
  }
  if (typeof closeConsoleSearch === 'function') closeConsoleSearch();
  // 所有文本与显隐 DOM 写入已全部完成，集中读取侧栏与主画布几何尺寸（全局单次布局计算）
  if (typeof window.syncPrimaryNavThumb === 'function') {
    window.syncPrimaryNavThumb({ immediate: !window.__allViewsBootstrapped });
  }
  // 触发当前页面所有顶层卡片按侧边栏相对上下方向执行纵向空间同频滑移与焦平面凝结
  triggerPageCardCascade(page, { dirY: navMotion.dirY, span: navMotion.span });
  if (AYL && AYL.bus) AYL.bus.emit('view:rendered', { viewId: page, prevViewId: prevPage, dirY: navMotion.dirY, changed: navMotion.changed });

  // 单帧合并全页所有液态滑块校准回调，杜绝分散多组 rAF 反复读写布局
  if (__pageSliderSyncRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(__pageSliderSyncRaf);
    __pageSliderSyncRaf = 0;
  }
  __pageSliderSyncRaf = requestAnimationFrame(() => {
    __pageSliderSyncRaf = 0;
    if (currentConsolePage !== page) return;
    document.querySelector(`.page-jump-nav[data-page="${page}"]`)?.__lgSeg?.sync?.({ immediate: true });
    document.querySelectorAll(`[data-page="${page}"].has-lg-thumb, [data-page="${page}"] .has-lg-thumb, [data-page="${page}"] .v2-main-tabs, [data-page="${page}"] .sess-filter-tabs, [data-page="${page}"] .ts-subtabs`).forEach((bar) => {
      bar?.__lgSeg?.sync?.({ immediate: true });
    });
    if (page === 'overview' && typeof syncLiquidEffortThumb === 'function') syncLiquidEffortThumb({ immediate: true });
    if (page === 'social-v2' && typeof currentV2MainTab === 'string' && currentV2MainTab === 'slang' && typeof syncSlangTabIndicator === 'function') syncSlangTabIndicator();
    if (page === 'social-v2' && typeof currentV2MainTab === 'string' && currentV2MainTab === 'sessions' && typeof syncSessTabIndicators === 'function') syncSessTabIndicators({ immediate: true });
    if (typeof window.syncStudioSubtabInks === 'function') window.syncStudioSubtabInks({ animate: false });
    if (page === 'usage' && typeof window.resizeUsageChart === 'function') window.resizeUsageChart();
  });

  if (page === 'overview' && typeof tickBridgeUptimeDisplay === 'function') tickBridgeUptimeDisplay();
  if (typeof window.stopInactiveBlueprintTimers === 'function') {
    window.stopInactiveBlueprintTimers(page);
  } else {
    if (page !== 'bilibili' && typeof stopBiliQrPollLoop === 'function') stopBiliQrPollLoop();
    if (page !== 'autonomy' && typeof stopAutonomyCenterTimers === 'function') stopAutonomyCenterTimers();
    if (page !== 'pet' && typeof stopPetCenterTimers === 'function') stopPetCenterTimers();
    if (page !== 'games' && typeof stopGameCenterTimers === 'function') stopGameCenterTimers();
  }

  const runPageHydration = () => {
    __pageSwitchHydrateTimer = 0;
    if (currentConsolePage !== page) return;
    if (page === 'overview') {
      if (typeof loadOnboardingConfig === 'function') void loadOnboardingConfig();
      void refreshOverviewCostMetric();
      void refreshOverviewLivePreview();
      void refreshOverviewExtras(lastKnownStatus, { force: true });
    } else if (page === 'persona') {
      if (typeof refreshRoles === 'function') void refreshRoles({ force: true });
      if (typeof currentPersonaTab === 'string' && currentPersonaTab === 'stickers') {
        if (typeof loadStickerManager === 'function') void loadStickerManager();
        if (typeof loadKaomojiConfig === 'function') void loadKaomojiConfig();
      } else if (typeof currentPersonaTab === 'string' && (currentPersonaTab === 'voice' || currentPersonaTab === 'nai')) {
        if (typeof loadAfterYouPanel === 'function') void loadAfterYouPanel();
        if (currentPersonaTab === 'voice' && typeof loadVoiceLibrary === 'function') void loadVoiceLibrary();
      }
    } else if (page === 'memory') {
      if (typeof refreshMemoryV3Center === 'function') void refreshMemoryV3Center();
    } else if (page === 'life' || page === 'channels' || page === 'interact' || page === 'ops') {
      if (typeof window.hydrateBlueprintHub === 'function') window.hydrateBlueprintHub(page);
    } else if (page === 'onboarding') {
      if (typeof loadOnboardingConfig === 'function') void loadOnboardingConfig();
      if (typeof loadAfterYouPanel === 'function') void loadAfterYouPanel();
    } else if (page === 'market') {
      if (typeof renderMarketPage === 'function') renderMarketPage();
      if (typeof refreshExtensionMarket === 'function') void refreshExtensionMarket({ force: false });
    } else if (page === 'social-v2') {
      if (typeof currentV2MainTab === 'string' && currentV2MainTab === 'slang') {
        if (typeof refreshSlang === 'function') void refreshSlang();
        if (typeof loadSlangConfig === 'function') void loadSlangConfig();
      } else if (typeof currentV2MainTab === 'string' && currentV2MainTab === 'sessions') {
        if (typeof loadWhitelistConfig === 'function') void loadWhitelistConfig();
        if (typeof refreshSessions === 'function') void refreshSessions({ lightweight: false });
        if (!window.wlContactsAutoFetched && typeof fetchContactsQuietly === 'function') {
          window.wlContactsAutoFetched = true;
          void fetchContactsQuietly({ manual: false });
        }
      } else {
        if (typeof loadVoiceLibrary === 'function') loadVoiceLibrary();
        if (typeof renderV2WakeMonitor === 'function') void renderV2WakeMonitor();
        if (typeof loadSilenceJudge === 'function') void loadSilenceJudge();
        if (!cgFormInitialized && typeof refreshSessions === 'function') void refreshSessions({ lightweight: true });
      }
    } else if (page === 'usage') {
      if (typeof refreshUsage === 'function') void refreshUsage();
      if (typeof refreshUsageChart === 'function') void refreshUsageChart();
      if (typeof refreshUsageRecent === 'function') void refreshUsageRecent();
    }
  };

  if (page === 'market' && typeof renderMarketPage === 'function') {
    renderMarketPage();
  }

  // 用户主动交互切页期间：
  // 1) 将后台 API 拉取推迟至 340ms（等主卡片弹簧与侧栏水滴完全落稳后再静默执行，彻底消除 155ms 撞在动画半山腰的二次掉帧）；
  // 2) 20 秒热缓存：刚访问过的页面来回切换时 0 请求、0 列表重建，秒切满帧；首屏引导与无哈希程序跳转则同步直发。
  window.__pageLastHydratedAt = window.__pageLastHydratedAt || Object.create(null);
  if (isInteractiveSwitch && (updateHash || focus)) {
    const lastAt = Number(window.__pageLastHydratedAt[page]) || 0;
    const isFresh = lastAt > 0 && (Date.now() - lastAt) < 20000;
    if (!isFresh) {
      __pageSwitchHydrateTimer = setTimeout(() => {
        window.__pageLastHydratedAt[page] = Date.now();
        runPageHydration();
      }, 340);
    }
  } else {
    window.__pageLastHydratedAt[page] = Date.now();
    runPageHydration();
  }

  if (page === 'world-end') {
    if (typeof window.mountWorldEndView === 'function') {
      window.mountWorldEndView({ subTab: routeHint?.worldEndTab || '' });
    }
  } else if (prevPage === 'world-end' && typeof window.unmountWorldEndView === 'function') {
    window.unmountWorldEndView();
  }
  // 实时围观仅在 live 页且前台可见时建立 SSE 流，切离页面立即释放连接，杜绝占满 Chromium 同源 6 连接上限。
  if (page === 'live' && !document.hidden && typeof ensureLiveStream === 'function') {
    ensureLiveStream();
    if (typeof scheduleLiveAutoScroll === 'function') scheduleLiveAutoScroll();
  } else if (page !== 'live' && typeof teardownLiveStream === 'function') {
    teardownLiveStream();
  }
  if (focus) {
    document.getElementById('mainContent')?.focus({ preventScroll: true });
    if (target) {
      document.getElementById(target)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    } else if (typeof window !== 'undefined' && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
}
const __origSetConsolePage = setConsolePage;
setConsolePage = function wrappedSetConsolePage(page, opts) {
  const res = __origSetConsolePage(page, opts);
  try { window.HakimiPollScheduler?.notifyPageChange?.(currentConsolePage); } catch {}
  return res;
};
window.setConsolePage = setConsolePage;

// Tessera Daylight: 左侧导航使用原生发丝平底高亮，保留轻量桩兼容旧调用。
(function mountPrimaryNavStub() {
  const nav = document.getElementById('mainNav');
  const noop = () => {};
  window.syncPrimaryNavThumb = noop;
  if (nav) nav.__lgNav = { sync: noop, _state: null, getNavOffset: () => ({ x: 0, y: 0 }) };
})();

document.querySelectorAll('[data-view]').forEach(button => {
  button.__catViewBound = true;
  button.addEventListener('click', (ev) => {
    const nav = document.getElementById('mainNav');
    if (nav?.__suppressNextClick && button.closest?.('#mainNav')) {
      ev.preventDefault?.();
      return;
    }
    setConsolePage(button.dataset.view, { focus: true, target: button.dataset.target });
  });
});
function decodeConsoleHashRoute(rawHash) {
  const trimmed = String(rawHash || '').replace(/^#/, '').trim();
  if (!trimmed) return '';
  try {
    return decodeURIComponent(trimmed).trim();
  } catch {
    return trimmed;
  }
}

window.addEventListener('hashchange', () => {
  const raw = decodeConsoleHashRoute(location.hash);
  if (!raw) {
    setConsolePage('overview', { updateHash: false });
    return;
  }
  if (raw.startsWith('ext:')) {
    const extId = raw.slice(4).trim();
    const isInstalled = Boolean(extId && window.__installedExtensionsMap instanceof Map && window.__installedExtensionsMap.has(extId));
    setConsolePage(isInstalled ? `ext:${extId}` : 'market', { updateHash: false });
    return;
  }
  const extAliases = window.__extCapsuleAliases;
  if (extAliases && Object.hasOwn(extAliases, raw)) {
    setConsolePage(raw, { updateHash: false });
    return;
  }
  if (Object.hasOwn(consolePages, raw) || Object.hasOwn(consolePageAliases, raw)) {
    setConsolePage(raw, { updateHash: false });
  }
});
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  document.getElementById('mainContent').focus();
  document.getElementById('mainContent').scrollIntoView({ block: 'start', behavior: 'instant' });
});


if (typeof window !== 'undefined' && window.HakimiViews && typeof window.HakimiViews.register === 'function') {
  window.HakimiViews.register('router', {
    loadedAt: Date.now(),
  }, { allowOverride: true });
}

  const __pub = { consolePages, consolePageAliases, normalizeConsolePage, ensurePageBootLoaded, syncLiquidBottomDock, setConsolePage };

  if (AYL) {
    AYL.exportGlobal(__pub, 'shell/router-core');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('shell/router-core', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
