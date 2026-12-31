/**
 * Studio Daylight 10 入口蓝图聚合工作区控制器 (public/views/blueprint-hubs.js)
 *
 * 零构建 IIFE + AYL 微内核封装：
 * - 统一编排 4 大新建聚合页（life / channels / interact / ops）的二级 Tab 显隐、懒加载与定时器生命周期
 * - 提供向后兼容的旧路由/目标锚点映射（onboarding / bilibili / douyin / ncm / sessions / after-you / autonomy / pet / games / slang / access / operations）
 * - 提供统一的 isBlueprintSubViewActive(legacyPage) 给既有视图脚本复用，零破坏原 DOM ID 与后端 API 契约
 */
(function initView_blueprint_hubs(globalScope) {
  'use strict';

  const __run = function (AYL) {
    const HUB_STORAGE_PREFIX = 'ayl-bp-hub-tab-';

    const HUB_SPECS = {
      life: {
        navId: 'lifeMainTabs',
        attr: 'data-life-tab',
        defaultTab: 'schedule',
        tabs: ['schedule', 'autonomy', 'thoughts'],
      },
      channels: {
        navId: 'channelsMainTabs',
        attr: 'data-channels-tab',
        defaultTab: 'qq',
        tabs: ['qq', 'bilibili', 'douyin', 'ncm', 'pc', 'mobile', 'x'],
      },
      interact: {
        navId: 'interactMainTabs',
        attr: 'data-interact-tab',
        defaultTab: 'pet',
        tabs: ['pet', 'games'],
      },
      ops: {
        navId: 'opsMainTabs',
        attr: 'data-ops-tab',
        defaultTab: 'permissions',
        tabs: ['permissions', 'remote', 'doctor', 'appearance'],
      },
    };

    const hubState = {
      life: 'schedule',
      channels: 'qq',
      interact: 'pet',
      ops: 'permissions',
    };

    function safeReadTab(hubKey) {
      const spec = HUB_SPECS[hubKey];
      if (!spec) return '';
      try {
        const saved = sessionStorage.getItem(HUB_STORAGE_PREFIX + hubKey);
        if (saved && spec.tabs.includes(saved)) return saved;
      } catch {}
      return spec.defaultTab;
    }

    function safeWriteTab(hubKey, tab) {
      try { sessionStorage.setItem(HUB_STORAGE_PREFIX + hubKey, String(tab)); } catch {}
    }

    Object.keys(HUB_SPECS).forEach((k) => {
      hubState[k] = safeReadTab(k);
    });

    const LEGACY_ROUTE_MAP = {
      onboarding: { page: 'channels', hubTab: 'qq' },
      bilibili: { page: 'channels', hubTab: 'bilibili' },
      bili: { page: 'channels', hubTab: 'bilibili' },
      douyin: { page: 'channels', hubTab: 'douyin' },
      dy: { page: 'channels', hubTab: 'douyin' },
      ncm: { page: 'channels', hubTab: 'ncm' },
      music: { page: 'channels', hubTab: 'ncm' },
      netease: { page: 'channels', hubTab: 'ncm' },
      sessions: { page: 'social-v2', v2Tab: 'sessions' },
      whitelist: { page: 'social-v2', v2Tab: 'sessions' },
      autonomy: { page: 'life', hubTab: 'autonomy' },
      'after-you': { page: 'life', hubTab: 'schedule' },
      pet: { page: 'interact', hubTab: 'pet' },
      games: { page: 'interact', hubTab: 'games' },
      slang: { page: 'world-end', worldEndTab: 'slang' },
      distill: { page: 'world-end', worldEndTab: 'overview' },
      'group-styles': { page: 'world-end', worldEndTab: 'groups' },
      strategy: { page: 'social-v2' },
      v2: { page: 'social-v2' },
      v1: { page: 'social-v1' },
      roles: { page: 'persona', hubTab: 'role' },
      role: { page: 'persona', hubTab: 'role' },
      mem: { page: 'memory' },
      access: { page: 'ops', hubTab: 'permissions' },
      operations: { page: 'ops', hubTab: 'doctor' },
      store: { page: 'market' },
      plugins: { page: 'market' },
    };

    const TARGET_ROUTING_HINTS = {
      'section-silent': { page: 'overview', ovTab: 'engine' },
      'section-engine': { page: 'overview', ovTab: 'engine' },
      'section-observability': { page: 'overview', ovTab: 'summary' },
      'section-persona': { page: 'persona', personaTab: 'role' },
      'section-group-styles': { page: 'world-end', worldEndTab: 'groups' },
      'section-voice-tts': { page: 'persona', personaTab: 'voice' },
      'section-after-you-voice': { page: 'persona', personaTab: 'voice' },
      'section-after-you-breeze-accounts': { page: 'persona', personaTab: 'voice' },
      'section-after-you-nai': { page: 'persona', personaTab: 'nai' },
      'section-after-you-guard': { page: 'persona', personaTab: 'nai' },
      'section-sticker-ops': { page: 'persona', personaTab: 'stickers' },
      'section-after-you-life': { page: 'life', hubTab: 'schedule' },
      'section-autonomy-center': { page: 'life', hubTab: 'autonomy' },
      'section-slang': { page: 'world-end', worldEndTab: 'slang' },
      'section-world-end': { page: 'world-end', worldEndTab: 'overview' },
      'section-v2-factcheck': { page: 'social-v2', v2Tab: 'addons' },
      'section-v2-qzone': { page: 'social-v2', v2Tab: 'addons' },
      'section-v2-trpg': { page: 'social-v2', v2Tab: 'addons' },
      'section-onboarding-status': { page: 'channels', hubTab: 'qq', subTarget: 'section-onboarding-status' },
      'section-onboarding-step2': { page: 'channels', hubTab: 'qq', subTarget: 'section-onboarding-step2' },
      'section-onboarding-launcher': { page: 'channels', hubTab: 'qq', subTarget: 'section-onboarding-launcher' },
      'section-onboarding-wechat-dual': { page: 'channels', hubTab: 'qq', subTarget: 'section-onboarding-wechat-dual' },
      'section-perception-wechat-moect': { page: 'channels', hubTab: 'qq', subTarget: 'section-perception-wechat-moect' },
      'section-perception-pc': { page: 'channels', hubTab: 'pc' },
      'section-perception-mobile': { page: 'channels', hubTab: 'mobile' },
      'section-perception-x': { page: 'channels', hubTab: 'x' },
      'section-onboarding-checklist': { page: 'channels', hubTab: 'qq', subTarget: 'section-onboarding-checklist' },
      'section-after-you-watchdog': { page: 'channels', hubTab: 'qq', subTarget: 'section-after-you-watchdog' },
      'section-bili-auth': { page: 'channels', hubTab: 'bilibili', subTarget: 'section-bili-config' },
      'section-bili-config': { page: 'channels', hubTab: 'bilibili', subTarget: 'section-bili-config' },
      'section-bili-roam': { page: 'channels', hubTab: 'bilibili', subTarget: 'section-bili-roam' },
      'section-bili-test-dm': { page: 'channels', hubTab: 'bilibili', subTarget: 'section-bili-test-dm' },
      'section-bili-test-video': { page: 'channels', hubTab: 'bilibili', subTarget: 'section-bili-test-dm' },
      'section-douyin-browser': { page: 'channels', hubTab: 'douyin', subTarget: 'section-douyin-now' },
      'section-douyin-now': { page: 'channels', hubTab: 'douyin', subTarget: 'section-douyin-now' },
      'section-douyin-config': { page: 'channels', hubTab: 'douyin', subTarget: 'section-douyin-now' },
      'section-douyin-social': { page: 'channels', hubTab: 'douyin', subTarget: 'section-douyin-social' },
      'section-douyin-report': { page: 'channels', hubTab: 'douyin', subTarget: 'section-douyin-report' },
      'section-ncm-stage': { page: 'channels', hubTab: 'ncm', subTarget: 'section-ncm-stage' },
      'section-ncm-account': { page: 'channels', hubTab: 'ncm', subTarget: 'section-ncm-stage' },
      'section-ncm-room': { page: 'channels', hubTab: 'ncm', subTarget: 'section-ncm-stage' },
      'section-ncm-config': { page: 'channels', hubTab: 'ncm', subTarget: 'section-ncm-config' },
      'section-ncm-cards': { page: 'channels', hubTab: 'ncm', subTarget: 'section-ncm-cards' },
      'section-whitelist-hub': { page: 'social-v2', v2Tab: 'sessions', subTarget: 'section-sessions' },
      'section-sessions': { page: 'social-v2', v2Tab: 'sessions', subTarget: 'section-sessions' },
      'section-sessions-v2-tools': { page: 'social-v2', v2Tab: 'sessions', subTarget: 'section-sessions-v2-tools' },
      'section-pet-center': { page: 'interact', hubTab: 'pet' },
      'section-game-center': { page: 'interact', hubTab: 'games' },
      'section-bot-permissions': { page: 'ops', hubTab: 'permissions' },
      'section-join-requests': { page: 'ops', hubTab: 'permissions' },
      'section-security': { page: 'ops', hubTab: 'permissions' },
      'section-token': { page: 'ops', hubTab: 'permissions' },
      'section-remote-task': { page: 'ops', hubTab: 'remote' },
      'section-generic-channel': { page: 'ops', hubTab: 'remote' },
      'section-doctor': { page: 'ops', hubTab: 'doctor' },
      'section-test-send': { page: 'ops', hubTab: 'doctor' },
      'section-maintenance': { page: 'ops', hubTab: 'doctor' },
      'section-appearance-ops': { page: 'ops', hubTab: 'appearance' },
    };

    function resolveBlueprintRoute(rawPage, target) {
      const cleanRaw = String(rawPage || '').trim();
      const cleanTarget = String(target || '').trim();
      if (cleanTarget && Object.hasOwn(TARGET_ROUTING_HINTS, cleanTarget)) {
        return Object.assign({}, TARGET_ROUTING_HINTS[cleanTarget]);
      }
      if (Object.hasOwn(LEGACY_ROUTE_MAP, cleanRaw)) {
        const mapped = Object.assign({}, LEGACY_ROUTE_MAP[cleanRaw]);
        if (cleanTarget) mapped.subTarget = cleanTarget;
        return mapped;
      }
      return { page: cleanRaw || 'overview', subTarget: cleanTarget || '' };
    }

    function getCurrentPage() {
      if (typeof globalScope.currentConsolePage === 'string' && globalScope.currentConsolePage) {
        return globalScope.currentConsolePage;
      }
      return 'overview';
    }

    function getBlueprintHubTab(hubKey) {
      const spec = HUB_SPECS[hubKey];
      if (!spec) return '';
      return spec.tabs.includes(hubState[hubKey]) ? hubState[hubKey] : spec.defaultTab;
    }

    function isBlueprintSubViewActive(legacyPage) {
      const cur = getCurrentPage();
      switch (legacyPage) {
        case 'onboarding':
          return cur === 'onboarding' || (cur === 'channels' && hubState.channels === 'qq');
        case 'bilibili':
          return cur === 'bilibili' || (cur === 'channels' && hubState.channels === 'bilibili');
        case 'douyin':
          return cur === 'douyin' || (cur === 'channels' && hubState.channels === 'douyin');
        case 'ncm':
          return cur === 'ncm' || (cur === 'channels' && hubState.channels === 'ncm');
        case 'sessions':
          return cur === 'sessions' || (cur === 'social-v2' && globalScope.currentV2MainTab === 'sessions');
        case 'pet':
          return cur === 'pet' || (cur === 'interact' && hubState.interact === 'pet');
        case 'games':
          return cur === 'games' || (cur === 'interact' && hubState.interact === 'games');
        case 'autonomy':
          return cur === 'autonomy' || (cur === 'life' && (hubState.life === 'autonomy' || hubState.life === 'thoughts'));
        case 'slang':
          return cur === 'slang' || cur === 'world-end';
        case 'access':
          return cur === 'access' || (cur === 'ops' && (hubState.ops === 'permissions' || hubState.ops === 'remote'));
        case 'operations':
          return cur === 'operations' || (cur === 'ops' && hubState.ops === 'doctor');
        default:
          return cur === legacyPage;
      }
    }

    function syncHubTabBar(hubKey, activeTab) {
      const spec = HUB_SPECS[hubKey];
      if (!spec) return;
      const bar = document.getElementById(spec.navId);
      if (!bar) return;
      bar.querySelectorAll('[' + spec.attr + ']').forEach((btn) => {
        const on = btn.getAttribute(spec.attr) === activeTab;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
        btn.setAttribute('tabindex', on ? '0' : '-1');
      });
    }

    const CHANNELS_ALL_SECTIONS = {
      qq: [
        'obJumpNav',
        'section-onboarding-status',
        'section-onboarding-step2',
        'section-onboarding-launcher',
        'section-onboarding-wechat-dual',
        'section-perception-wechat-moect',
        'section-onboarding-checklist',
        'section-after-you-watchdog',
      ],
      bilibili: [
        'biliJumpNav',
        'section-bili-auth',
        'section-bili-config',
        'section-bili-roam',
        'section-bili-test-dm',
        'section-bili-test-video',
      ],
      douyin: [
        'douyinJumpNav',
        'section-douyin-browser',
        'section-douyin-now',
        'section-douyin-config',
        'section-douyin-social',
        'section-douyin-report',
      ],
      ncm: [
        'ncmJumpNav',
        'section-ncm-stage',
        'section-ncm-account',
        'section-ncm-room',
        'section-ncm-config',
        'section-ncm-cards',
      ],
      pc: ['section-perception-pc'],
      mobile: ['section-perception-mobile'],
      x: ['section-perception-x'],
    };

    const OPS_SECTIONS = {
      permissions: ['section-bot-permissions', 'section-join-requests', 'section-security', 'section-token'],
      remote: ['section-remote-task', 'section-generic-channel'],
      doctor: ['section-doctor', 'section-test-send', 'section-maintenance'],
      appearance: ['section-appearance-ops'],
    };

    function setElHidden(id, hide) {
      const el = document.getElementById(id);
      if (el) el.hidden = Boolean(hide);
    }

    function applyLifeVisibility(onPage, subTarget) {
      const active = hubState.life;
      syncHubTabBar('life', active);
      const lifeSec = document.getElementById('section-after-you-life');
      const acSec = document.getElementById('section-autonomy-center');
      if (!onPage) {
        if (lifeSec) lifeSec.hidden = true;
        if (acSec) acSec.hidden = true;
        return;
      }
      if (lifeSec) {
        lifeSec.classList.remove('persona-tab-hidden');
        lifeSec.hidden = active !== 'schedule';
      }
      if (acSec) {
        acSec.hidden = active === 'schedule';
      }
      if (active === 'thoughts') {
        const ecoBtn = document.querySelector('#acSubTabs [data-ac-tab="ecosystem"]');
        if (ecoBtn && !ecoBtn.classList.contains('active')) {
          ecoBtn.click();
        }
      } else if (active === 'autonomy') {
        const wantRhythm = subTarget === 'autonomy-rhythm' || subTarget === 'rhythm';
        if (wantRhythm) {
          document.querySelector('#acSubTabs [data-ac-tab="rhythm"]')?.click();
        } else {
          const curAcActive = document.querySelector('#acSubTabs .active[data-ac-tab]')?.getAttribute('data-ac-tab');
          if (curAcActive === 'ecosystem') {
            document.querySelector('#acSubTabs [data-ac-tab="dashboard"]')?.click();
          }
        }
      }
    }

    function applyChannelsVisibility(onPage, subTarget) {
      const active = hubState.channels;
      syncHubTabBar('channels', active);
      // 先统一收起所有非激活频道的分组栏与卡片
      Object.keys(CHANNELS_ALL_SECTIONS).forEach((chKey) => {
        if (!onPage || chKey !== active) {
          CHANNELS_ALL_SECTIONS[chKey].forEach((id) => setElHidden(id, true));
        }
      });
      if (!onPage) return;

      if (active === 'qq') {
        if (subTarget && typeof globalScope.setOnboardingSubTab === 'function') {
          globalScope.setOnboardingSubTab(subTarget, { animate: false });
        } else if (typeof globalScope.syncOnboardingSectionVisibility === 'function') {
          globalScope.syncOnboardingSectionVisibility();
        }
      } else if (active === 'bilibili' || active === 'douyin' || active === 'ncm') {
        if (subTarget && typeof globalScope.revealSectionInSubTabs === 'function') {
          globalScope.revealSectionInSubTabs(active, subTarget);
        } else if (typeof globalScope.syncActivePageSubTabs === 'function') {
          globalScope.syncActivePageSubTabs(active);
        }
      } else if (active === 'pc' || active === 'mobile' || active === 'x') {
        (CHANNELS_ALL_SECTIONS[active] || []).forEach((id) => setElHidden(id, false));
      }
    }

    function applyInteractVisibility(onPage) {
      const active = hubState.interact;
      syncHubTabBar('interact', active);
      setElHidden('section-pet-center', !onPage || active !== 'pet');
      setElHidden('section-game-center', !onPage || active !== 'games');
      const gamesTabs = document.getElementById('gamesMainTabs');
      if (gamesTabs) gamesTabs.hidden = !onPage || active !== 'games';
    }

    function applyOpsVisibility(onPage) {
      const active = hubState.ops;
      syncHubTabBar('ops', active);
      setElHidden('accessJumpNav', true);
      setElHidden('opsJumpNav', true);
      Object.keys(OPS_SECTIONS).forEach((tabKey) => {
        const show = Boolean(onPage && tabKey === active);
        OPS_SECTIONS[tabKey].forEach((id) => setElHidden(id, !show));
      });
    }

    function stopInactiveBlueprintTimers(page) {
      const p = page || getCurrentPage();
      if (!(p === 'channels' && hubState.channels === 'bilibili') && typeof globalScope.stopBiliQrPollLoop === 'function') {
        globalScope.stopBiliQrPollLoop();
      }
      if (!(p === 'life' && (hubState.life === 'autonomy' || hubState.life === 'thoughts')) && typeof globalScope.stopAutonomyCenterTimers === 'function') {
        globalScope.stopAutonomyCenterTimers();
      }
      if (!(p === 'interact' && hubState.interact === 'pet') && typeof globalScope.stopPetCenterTimers === 'function') {
        globalScope.stopPetCenterTimers();
      }
      if (!(p === 'interact' && hubState.interact === 'games') && typeof globalScope.stopGameCenterTimers === 'function') {
        globalScope.stopGameCenterTimers();
      }
    }

    function hydrateBlueprintHub(page) {
      const p = page || getCurrentPage();
      if (p === 'life') {
        if (hubState.life === 'schedule') {
          if (typeof globalScope.loadAfterYouPanel === 'function') void globalScope.loadAfterYouPanel();
          if (typeof globalScope.loadAfterYouLifePanel === 'function') void globalScope.loadAfterYouLifePanel();
        } else if (typeof globalScope.loadAutonomyCenter === 'function') {
          void globalScope.loadAutonomyCenter();
        }
      } else if (p === 'channels') {
        const ch = hubState.channels;
        if (ch === 'qq') {
          if (typeof globalScope.loadOnboardingConfig === 'function') void globalScope.loadOnboardingConfig();
          if (typeof globalScope.loadAfterYouPanel === 'function') void globalScope.loadAfterYouPanel();
          if (typeof globalScope.refreshExternalSourcesLists === 'function') void globalScope.refreshExternalSourcesLists();
          if (typeof globalScope.refreshPerceptionPanels === 'function') void globalScope.refreshPerceptionPanels();
        } else if (ch === 'bilibili') {
          if (typeof globalScope.refreshBiliAdmin === 'function') {
            void globalScope.refreshBiliAdmin({ fillForm: !globalScope.biliFormLoaded });
          }
        } else if (ch === 'douyin') {
          if (typeof globalScope.refreshDouyinAdmin === 'function') {
            void globalScope.refreshDouyinAdmin({ fillForm: !globalScope.dyFormLoaded });
          }
          if (typeof globalScope.refreshPerceptionPanels === 'function') void globalScope.refreshPerceptionPanels();
        } else if (ch === 'ncm') {
          if (typeof globalScope.refreshNcmAdmin === 'function') {
            void globalScope.refreshNcmAdmin({ fillForm: !globalScope.__ncmFormLoaded });
          }
        } else if (ch === 'pc' || ch === 'mobile' || ch === 'x') {
          if (typeof globalScope.refreshPerceptionPanels === 'function') void globalScope.refreshPerceptionPanels();
        }
      } else if (p === 'interact') {
        if (hubState.interact === 'pet') {
          if (typeof globalScope.loadPetCenter === 'function') void globalScope.loadPetCenter();
        } else if (typeof globalScope.loadGameCenter === 'function') {
          void globalScope.loadGameCenter();
        }
      } else if (p === 'ops') {
        if (hubState.ops === 'permissions') {
          if (typeof globalScope.loadBotPermissions === 'function') void globalScope.loadBotPermissions();
          if (typeof globalScope.loadJoinRequestsPanel === 'function') void globalScope.loadJoinRequestsPanel({ fillForm: true });
          if (typeof globalScope.loadSecurity === 'function') void globalScope.loadSecurity();
        } else if (hubState.ops === 'remote') {
          if (typeof globalScope.loadRemoteTaskPanel === 'function') void globalScope.loadRemoteTaskPanel({ fillForm: true });
          if (typeof globalScope.loadGenericChannelConfig === 'function') void globalScope.loadGenericChannelConfig();
        } else if (hubState.ops === 'doctor') {
          if (typeof globalScope.refreshPresets === 'function') void globalScope.refreshPresets();
          if (typeof globalScope.refreshSimPrompt === 'function') void globalScope.refreshSimPrompt();
        }
      }
    }

    function syncBlueprintHubVisibility(page, { tab = '', subTarget = '', animate = false } = {}) {
      const p = page || getCurrentPage();
      if (tab && HUB_SPECS[p] && HUB_SPECS[p].tabs.includes(tab)) {
        hubState[p] = tab;
        safeWriteTab(p, tab);
      }
      applyLifeVisibility(p === 'life', p === 'life' ? subTarget : '');
      applyChannelsVisibility(p === 'channels', p === 'channels' ? subTarget : '');
      applyInteractVisibility(p === 'interact');
      applyOpsVisibility(p === 'ops');

      if (typeof globalScope.syncStudioSubtabInks === 'function') {
        requestAnimationFrame(() => globalScope.syncStudioSubtabInks({ animate: Boolean(animate) }));
      }
    }

    function setBlueprintHubTab(hubKey, tab, { subTarget = '', animate = true, hydrate = true } = {}) {
      const spec = HUB_SPECS[hubKey];
      if (!spec || !spec.tabs.includes(tab)) return;
      hubState[hubKey] = tab;
      safeWriteTab(hubKey, tab);
      syncBlueprintHubVisibility(getCurrentPage(), { subTarget, animate });
      stopInactiveBlueprintTimers(getCurrentPage());
      if (hydrate && getCurrentPage() === hubKey) {
        hydrateBlueprintHub(hubKey);
      }
    }

    function bindHubTabBars() {
      Object.keys(HUB_SPECS).forEach((hubKey) => {
        const spec = HUB_SPECS[hubKey];
        const bar = document.getElementById(spec.navId);
        if (!bar || bar.__bpHubBound) return;
        bar.__bpHubBound = true;
        bar.addEventListener('click', (ev) => {
          const btn = ev.target && ev.target.closest ? ev.target.closest('[' + spec.attr + ']') : null;
          if (!btn) return;
          const nextTab = btn.getAttribute(spec.attr);
          if (nextTab) setBlueprintHubTab(hubKey, nextTab, { animate: true, hydrate: true });
        });
        bar.addEventListener('keydown', (ev) => {
          const curIdx = spec.tabs.indexOf(hubState[hubKey]);
          if (ev.key === 'ArrowRight') {
            ev.preventDefault();
            const next = spec.tabs[(curIdx + 1) % spec.tabs.length];
            setBlueprintHubTab(hubKey, next, { animate: true, hydrate: true });
            bar.querySelector('[' + spec.attr + '="' + next + '"]')?.focus?.();
          } else if (ev.key === 'ArrowLeft') {
            ev.preventDefault();
            const next = spec.tabs[(curIdx - 1 + spec.tabs.length) % spec.tabs.length];
            setBlueprintHubTab(hubKey, next, { animate: true, hydrate: true });
            bar.querySelector('[' + spec.attr + '="' + next + '"]')?.focus?.();
          }
        });
      });
    }

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindHubTabBars, { once: true });
      } else {
        bindHubTabBars();
      }
    }

    const __pub = {
      resolveBlueprintRoute,
      getBlueprintHubTab,
      isBlueprintSubViewActive,
      syncBlueprintHubVisibility,
      setBlueprintHubTab,
      hydrateBlueprintHub,
      stopInactiveBlueprintTimers,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'blueprint-hubs');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('blueprint-hubs', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
