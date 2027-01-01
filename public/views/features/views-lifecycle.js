/**
 * 控制台主视图生命周期统一注册表 (public/views/features/views-lifecycle.js)
 *
 * 将全部 10 大主入口视图（及兼容视图）正式接入 AYL.views.register(viewId, { domain, title, mount, unmount, refresh })：
 * - router-core.js 切页时按注册表统一调度 mount / unmount / refresh 生命周期；
 * - 未来重构任意业务页或新增页面，只需在此注册或替换对应生命周期，无需修改路由器源码。
 */
(function initView_views_lifecycle(globalScope) {
  'use strict';

  const __run = function (AYL) {
    if (!AYL || !AYL.views || typeof AYL.views.register !== 'function') {
      return {};
    }

    const callIfFn = (name, ...args) => {
      const fn = globalScope && globalScope[name];
      if (typeof fn === 'function') return fn(...args);
      return undefined;
    };

    const specs = [
      {
        id: 'overview',
        domain: 'daily',
        title: '猫的世界',
        mount: () => { callIfFn('tickBridgeUptimeDisplay'); },
        refresh: () => {
          callIfFn('loadOnboardingConfig');
          callIfFn('refreshOverviewCostMetric');
          callIfFn('refreshOverviewLivePreview');
          callIfFn('refreshOverviewExtras', globalScope.lastKnownStatus, { force: true });
          return true;
        },
      },
      {
        id: 'live',
        domain: 'daily',
        title: '猫猫围观',
        mount: () => {
          if (typeof document !== 'undefined' && !document.hidden) {
            callIfFn('ensureLiveStream');
            callIfFn('scheduleLiveAutoScroll');
          }
        },
        unmount: () => { callIfFn('teardownLiveStream'); },
        refresh: () => {
          callIfFn('refreshLiveStatus');
          return true;
        },
      },
      {
        id: 'memory',
        domain: 'daily',
        title: '记忆中心',
        refresh: () => {
          callIfFn('refreshMemoryV3Center');
          return true;
        },
      },
      {
        id: 'world-end',
        domain: 'daily',
        title: '世界的尽头',
        mount: () => { callIfFn('mountWorldEndView'); },
        unmount: () => { callIfFn('unmountWorldEndView'); },
        refresh: () => {
          callIfFn('refreshWorldEnd');
          return true;
        },
      },
      {
        id: 'life',
        domain: 'behavior',
        title: '自驱中心',
        unmount: () => { callIfFn('stopAutonomyCenterTimers'); },
        refresh: () => {
          callIfFn('hydrateBlueprintHub', 'life');
          return true;
        },
      },
      {
        id: 'persona',
        domain: 'behavior',
        title: '形象与声音',
        refresh: () => {
          callIfFn('refreshRoles', { force: true });
          const tab = typeof globalScope.currentPersonaTab === 'string' ? globalScope.currentPersonaTab : 'role';
          if (tab === 'stickers') {
            callIfFn('loadStickerManager');
            callIfFn('loadKaomojiConfig');
          } else if (tab === 'voice' || tab === 'nai') {
            callIfFn('loadAfterYouPanel');
            if (tab === 'voice') callIfFn('loadVoiceLibrary');
          }
          return true;
        },
      },
      {
        id: 'social-v2',
        domain: 'behavior',
        title: '聊天策略',
        refresh: () => {
          const tab = typeof globalScope.currentV2MainTab === 'string' ? globalScope.currentV2MainTab : 'wake';
          if (tab === 'slang') {
            callIfFn('refreshSlang');
            callIfFn('loadSlangConfig');
          } else if (tab === 'sessions') {
            callIfFn('loadWhitelistConfig');
            callIfFn('refreshSessions', { lightweight: false });
          } else {
            callIfFn('loadVoiceLibrary');
            callIfFn('renderV2WakeMonitor');
            callIfFn('loadSilenceJudge');
            if (!globalScope.cgFormInitialized) callIfFn('refreshSessions', { lightweight: true });
          }
          return true;
        },
      },
      {
        id: 'channels',
        domain: 'behavior',
        title: '平台接入',
        unmount: () => { callIfFn('stopBiliQrPollLoop'); },
        refresh: () => {
          callIfFn('hydrateBlueprintHub', 'channels');
          return true;
        },
      },
      {
        id: 'interact',
        domain: 'behavior',
        title: '互动桌面',
        unmount: () => {
          callIfFn('stopPetCenterTimers');
          callIfFn('stopGameCenterTimers');
        },
        refresh: () => {
          callIfFn('hydrateBlueprintHub', 'interact');
          return true;
        },
      },
      {
        id: 'onboarding',
        domain: 'ops',
        title: 'QQ 与微信',
        refresh: () => {
          callIfFn('loadOnboardingConfig');
          callIfFn('loadAfterYouPanel');
          return true;
        },
      },
      {
        id: 'usage',
        domain: 'ops',
        title: '花费账本',
        refresh: () => {
          callIfFn('refreshUsage');
          callIfFn('refreshUsageChart');
          callIfFn('refreshUsageRecent');
          return true;
        },
      },
      {
        id: 'ops',
        domain: 'ops',
        title: '安全与运维',
        refresh: () => {
          callIfFn('hydrateBlueprintHub', 'ops');
          return true;
        },
      },
      {
        id: 'social-v1',
        domain: 'behavior',
        title: '一代仿真',
        refresh: () => {
          callIfFn('loadSocialForm');
          return true;
        },
      },
      {
        id: 'market',
        domain: 'ops',
        title: '插件商店',
        refresh: () => {
          callIfFn('renderMarketPage');
          callIfFn('refreshExtensionMarket', { force: false });
          return true;
        },
      },
      {
        id: 'reference',
        domain: 'ops',
        title: '工具参考',
        refresh: () => true,
      },
    ];

    for (const s of specs) {
      AYL.views.register(s.id, {
        domain: s.domain,
        title: s.title,
        mount: s.mount || null,
        unmount: s.unmount || null,
        refresh: s.refresh || null,
      });
    }

    return { registeredCount: specs.length };
  };

  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('features/views-lifecycle', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
