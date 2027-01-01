/**
 * 全局感知与跨通道仲裁中枢统一出口 (src/perception/index.js)
 */
export {
  DEFAULT_PC_PERCEPTION_CONFIG,
  normalizePcPerceptionConfig,
  evaluatePrivacyBlacklist,
  classifyPcCategory,
  createPcActivityWatcher,
} from './pc-activity-watcher.js';

export {
  EMOTIONAL_GUARD_DEFAULT_MS,
  DEFAULT_PERCEPTION_CONFIG,
  normalizePerceptionConfig,
  canRouteSourceToSceneWatch,
  createPerceptionHub,
} from './perception-hub.js';

export {
  MOBILE_EVENT_TYPES,
  generatePerceptionToken,
  detectLanIpv4Addresses,
  classifyMobileAppCategory,
  resolveMobileCrossChannel,
  timingSafeTokenEqual,
  createMobileWebhookHandler,
} from './mobile-webhook.js';

export {
  findLocalHeadlessBrowser,
  buildSocialCardHtml,
  renderSocialPostCard,
} from './social-card-renderer.js';

export {
  buildSocialOrDriftWakePrompt,
  createSceneSocialHooksController,
} from './scene-social-hooks.js';

export {
  formatRelativeAgoZh,
  describePcAmbientSoft,
  describeMobileAmbientSoft,
  classifyBriefTweetMood,
  buildLiveWorldBrief,
} from './live-world-brief.js';

export {
  parseXStatusUrl,
  normalizeXWatchlist,
  downloadTweetImagesToSandbox,
  createXWatchAndReaderController,
} from './x-watch-and-reader.js';
