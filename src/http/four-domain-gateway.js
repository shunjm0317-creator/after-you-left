/**
 * L6 四域 HTTP 路由网关 (src/http/four-domain-gateway.js)
 *
 * 将原 `src/routes/index.js` 中 23 个扁平子路由收敛到 4 个边界清晰的 HTTP 业务域：
 * 1. `console-admin`         — 控制台配置/系统状态/用量/插件/表情/黑话/补丁/会话监控/管理操作
 * 2. `agent-v2`              — 二代社交会话/收发/媒体/待办提醒/跑团/事实核查/生活日程/远程任务/加群管理
 * 3. `memory-and-autonomy`   — 记忆 V2/V3、跨端共享记忆与自驱引擎 V3
 * 4. `channels-and-companion`— B站、抖音、网易云/音乐、QQ空间、桌宠与联机游戏中心
 *
 * 严格保持既有路由匹配顺序与 `enableFullBridgeRoutes` 语义，同时提供：
 * - `classifyHttpDomain(pathname)` 纯确定性归域分类；
 * - 每个域独立的 `dispatch(req, res, url, helpers)` 入口（支撑后续按域整块替换或单域压测）；
 * - 实时分域命中统计 `getDomainStats()`。
 */
import { createMemoryV2Routes } from '../routes/memory-v2.js';
import { createSharedMemoryAndGenericRoutes } from '../routes/shared-memory.js';
import { createBilibiliRoutes } from '../routes/bilibili.js';
import { createDouyinRoutes } from '../routes/douyin.js';
import { createUsageAndSystemRoutes } from '../routes/usage-and-system.js';
import { createExtensionsAndStickersRoutes } from '../routes/extensions-and-stickers.js';
import { createSessionsAndLiveRoutes } from '../routes/sessions-and-live.js';
import { createConsoleAdminRoutes } from '../routes/console-admin.js';
import { createSocialV2CoreRoutes } from '../routes/social-v2-core.js';
import { createSocialV2MediaRoutes } from '../routes/social-v2-media.js';
import { createTrpgRoutes } from '../routes/trpg.js';
import { createFactCheckRoutes } from '../routes/fact-check.js';
import { createReminderRoutes } from '../routes/reminders.js';
import { createMusicRoutes } from '../routes/music.js';
import { createNcmTogetherRoutes } from '../routes/ncm-together.js';
import { createRemoteTaskRoutes } from '../routes/remote-task.js';
import { createJoinRequestRoutes } from '../routes/join-requests.js';
import { createQzoneRoutes } from '../routes/qzone.js';
import { createCustomPatchesRoutes } from '../routes/custom-patches.js';
import { createAfterYouLifeRoutes } from '../routes/after-you-life.js';
import { createAutonomyRoutes } from '../routes/autonomy.js';
import { createPetRoutes } from '../routes/pet.js';
import { createGamesRoutes } from '../routes/games.js';
import { createPerceptionRoutes } from '../routes/perception.js';

export const HTTP_DOMAINS = Object.freeze([
  'console-admin',
  'agent-v2',
  'memory-and-autonomy',
  'channels-and-companion',
]);

/**
 * 确定性 HTTP 路径归域分类器（用于日志、观测、熔断审计与单域路由分流）
 */
export function classifyHttpDomain(pathname) {
  const p = String(pathname || '').trim();
  if (
    p.startsWith('/api/memory-v2')
    || p.startsWith('/api/memory-v3')
    || p.startsWith('/api/shared-memory')
    || p.startsWith('/api/autonomy')
    || p.startsWith('/api/v3/autonomy')
    || p === '/api/socialV2/shared-memory'
    || p === '/api/socialV2/shared-memory-add'
  ) {
    return 'memory-and-autonomy';
  }
  if (
    p.startsWith('/api/bili')
    || p.startsWith('/api/douyin')
    || p.startsWith('/api/music')
    || p.startsWith('/api/ncm')
    || p.startsWith('/api/qzone')
    || p.startsWith('/api/pet')
    || p.startsWith('/api/games')
    || p.startsWith('/api/perception')
    || p.startsWith('/api/generic')
  ) {
    return 'channels-and-companion';
  }
  if (
    p.startsWith('/api/socialV2')
    || p.startsWith('/api/send')
    || p.startsWith('/api/images')
    || p.startsWith('/api/trpg')
    || p.startsWith('/api/fact-check')
    || p.startsWith('/api/reminders')
    || p.startsWith('/api/after-you-life')
    || p.startsWith('/api/remote-task')
    || p.startsWith('/api/join-requests')
    || p.startsWith('/api/group-admin')
  ) {
    return 'agent-v2';
  }
  return 'console-admin';
}

function buildDomainDispatcher(domainName, namedHandlers, statsCounter) {
  const list = namedHandlers.filter((entry) => typeof entry?.handler === 'function');
  const dispatch = async (req, res, url, helpers) => {
    for (const entry of list) {
      if (await entry.handler(req, res, url, helpers)) {
        statsCounter[domainName] = (statsCounter[domainName] || 0) + 1;
        return true;
      }
    }
    return false;
  };
  return Object.freeze({
    name: domainName,
    modules: Object.freeze(list.map((e) => e.name)),
    dispatch,
  });
}

export function createFourDomainGateway(ctx) {
  const full = ctx?.enableFullBridgeRoutes === true;
  const hitCounts = {
    'console-admin': 0,
    'agent-v2': 0,
    'memory-and-autonomy': 0,
    'channels-and-companion': 0,
  };

  // 1) memory-and-autonomy 域
  const memoryAndAutonomy = buildDomainDispatcher('memory-and-autonomy', [
    { name: 'memory-v2', handler: createMemoryV2Routes(ctx) },
    { name: 'shared-memory', handler: createSharedMemoryAndGenericRoutes(ctx) },
    { name: 'autonomy', handler: createAutonomyRoutes(ctx) },
  ], hitCounts);

  // 2) channels-and-companion 域
  const channelsAndCompanion = buildDomainDispatcher('channels-and-companion', [
    { name: 'bilibili', handler: createBilibiliRoutes(ctx) },
    { name: 'douyin', handler: createDouyinRoutes(ctx) },
    { name: 'music', handler: createMusicRoutes(ctx) },
    { name: 'ncm-together', handler: createNcmTogetherRoutes(ctx) },
    { name: 'qzone', handler: createQzoneRoutes(ctx) },
    { name: 'pet', handler: createPetRoutes(ctx) },
    { name: 'games', handler: createGamesRoutes(ctx) },
    { name: 'perception', handler: createPerceptionRoutes(ctx) },
  ], hitCounts);

  // 3) agent-v2 域
  const agentV2 = buildDomainDispatcher('agent-v2', [
    { name: 'remote-task', handler: createRemoteTaskRoutes(ctx) },
    { name: 'join-requests', handler: createJoinRequestRoutes(ctx) },
    { name: 'after-you-life', handler: createAfterYouLifeRoutes(ctx) },
    ...(full
      ? [
          { name: 'social-v2-core', handler: createSocialV2CoreRoutes(ctx) },
          { name: 'social-v2-media', handler: createSocialV2MediaRoutes(ctx) },
          { name: 'trpg', handler: createTrpgRoutes(ctx) },
          { name: 'fact-check', handler: createFactCheckRoutes(ctx) },
          { name: 'reminders', handler: createReminderRoutes(ctx) },
        ]
      : []),
  ], hitCounts);

  // 4) console-admin 域
  const consoleAdmin = buildDomainDispatcher('console-admin', [
    { name: 'usage-and-system', handler: createUsageAndSystemRoutes(ctx) },
    { name: 'extensions-and-stickers', handler: createExtensionsAndStickersRoutes(ctx) },
    { name: 'custom-patches', handler: createCustomPatchesRoutes(ctx) },
    ...(full
      ? [
          { name: 'console-admin', handler: createConsoleAdminRoutes(ctx) },
          { name: 'sessions-and-live', handler: createSessionsAndLiveRoutes(ctx) },
        ]
      : []),
  ], hitCounts);

  const domains = Object.freeze({
    'memory-and-autonomy': memoryAndAutonomy,
    'channels-and-companion': channelsAndCompanion,
    'agent-v2': agentV2,
    'console-admin': consoleAdmin,
  });

  // 按归域快速路径优先分发，未命中则按剩余域兜底（保证 100% 路由兼容且避免多余遍历）
  const fallbackOrder = [memoryAndAutonomy, consoleAdmin, channelsAndCompanion, agentV2];

  async function dispatch(req, res, url, helpers) {
    const primaryName = classifyHttpDomain(url?.pathname);
    const primary = domains[primaryName];
    if (primary && await primary.dispatch(req, res, url, helpers)) {
      return true;
    }
    for (const dom of fallbackOrder) {
      if (dom === primary) continue;
      if (await dom.dispatch(req, res, url, helpers)) {
        return true;
      }
    }
    return false;
  }

  dispatch.domains = domains;
  dispatch.classifyDomain = classifyHttpDomain;
  dispatch.getDomainStats = () => ({ ...hitCounts });

  return dispatch;
}
