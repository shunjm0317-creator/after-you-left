/**
 * 「世界的尽头 v2.0 (world-end)」统一导出出口 (src/world-end/index.js)
 */
export {
  WORLD_END_DIMENSIONS,
  DIMENSION_META,
  TRAIT_STATES,
  REGIME_CODES,
  EXTERNAL_PROVIDERS,
  RELATION_CONTEXTS,
  RELATION_LABELS,
  TRAIT_LAYERS,
  MOOD_STATES,
  MOOD_LABELS,
  JOURNAL_MOODS,
  WORLD_END_V2_DDL,
  WORLD_END_V3_DDL,
  ensureWorldEndSchema,
  openInMemoryWorldEndDb,
  computeBioDayKey,
  resolveVerifiedHalfLifeDays,
  redactSensitivePii,
} from './schema.js';

export {
  scoreExternalEventSnr,
  parseMoectFile,
  resolveMoectFiles,
  computeIsolatedSourceBaseline,
  ingestWeChatMoectSource,
} from './connectors/wechat-moect.js';

export {
  buildAnchorGoldenBatchesForSource,
  createAnchorDistiller,
  extractSourceMaskNames,
  scrubPartnerNames,
} from './anchor-distiller.js';

export {
  createRollingAndDriftEngine,
} from './rolling-and-drift.js';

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
  enforceThirdPersonPerspective,
  hasUnquotedFirstPerson,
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
export { pickLocalPath, deriveFriendlySourceLabel } from './local-path-picker.js';
