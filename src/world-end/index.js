/**
 * 「世界的尽头 v2.0 (world-end)」统一导出出口 (src/world-end/index.js)
 */
export {
  WORLD_END_DIMENSIONS,
  DIMENSION_META,
  TRAIT_STATES,
  REGIME_CODES,
  WORLD_END_V2_DDL,
  ensureWorldEndSchema,
  openInMemoryWorldEndDb,
  computeBioDayKey,
  resolveVerifiedHalfLifeDays,
} from './schema.js';

export {
  TD_LLH_NUM_BINS,
  bucketIndexForLength,
  quantileFromBins,
  classifyTurnRegime,
  createStatsEngine,
} from './stats-engine.js';

export {
  CONSTITUTION_FORBID_RE,
  sanitizeConstitutionText,
  hasBarnumOrClinicalNoise,
  isExplicitBoundaryDeclaration,
  computeBetaStats,
  buildDyadicEpisodes,
  createFunnelAndDistiller,
} from './funnel-and-distiller.js';

export { createPromptRouter } from './prompt-router.js';

export {
  normalizeDailyTimeHHMM,
  evaluateMaintenanceDecision,
  createCircadianMaintenanceScheduler,
} from './maintenance-scheduler.js';

export {
  analyzeOwnerFingerprint,
  formatCircadianTruthWindow,
  prescreenSlangCandidatesZeroToken,
  formatBeijingHHMM,
  formatBeijingHHMMSS,
  formatBeijingDate,
} from './fingerprint.js';

export {
  WORLD_END_CATEGORIES,
  WORLD_END_ITEM_STATUS,
  DEFAULT_WORLD_END_CONFIG,
  WORLD_END_FUTURE_SLOTS,
  normalizeWorldEndConfig,
  createWorldEndManager,
} from './engine.js';

export { createWorldEndHttpHandler } from './http-handlers.js';
