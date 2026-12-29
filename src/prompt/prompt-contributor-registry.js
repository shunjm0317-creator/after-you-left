/**
 * L2 插件化 Prompt 贡献者注册表 (src/prompt/prompt-contributor-registry.js)
 *
 * 零领域依赖的冻结注册契约：
 * - 启动期 Fail-Fast 校验：缺失 id / zone / privacyScope / priority 或 Zone A 缺失 cacheKeyDeps / 非同步超时立刻抛 TypeError
 * - 强制隐私作用域声明（owner_private_only | group_only | all），配合 PromptAssembler Fail-Closed 门控杜绝群聊泄露
 * - 按 (priority ASC, id ASC) 稳定排序，保障 Zone A 静态前缀逐字节恒定
 */

export const PROMPT_ZONES = Object.freeze(['A', 'B', 'C']);
export const PROMPT_PRIVACY_SCOPES = Object.freeze(['owner_private_only', 'group_only', 'all']);
export const TRUNCATE_STRATEGIES = Object.freeze(['tail', 'head', 'drop']);

export function createPromptContributorRegistry({ log = () => {} } = {}) {
  /** @type {Map<string, Readonly<object>>} */
  const entries = new Map();

  function validateSpec(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new TypeError('PromptContributor spec must be an object');
    }
    const id = String(spec.id || '').trim();
    if (!id || !/^[a-z0-9_.-]{2,80}$/i.test(id)) {
      throw new TypeError(`Invalid PromptContributor id: "${spec.id}"`);
    }
    if (!PROMPT_ZONES.includes(spec.zone)) {
      throw new TypeError(`PromptContributor "${id}" has invalid zone: "${spec.zone}"`);
    }
    if (!PROMPT_PRIVACY_SCOPES.includes(spec.privacyScope)) {
      throw new TypeError(`PromptContributor "${id}" MUST declare valid privacyScope (owner_private_only | group_only | all), got: "${spec.privacyScope}"`);
    }
    const priority = Number(spec.priority);
    if (!Number.isFinite(priority) || priority < 0 || priority > 999) {
      throw new TypeError(`PromptContributor "${id}" priority must be 0..999, got: ${spec.priority}`);
    }
    if (typeof spec.build !== 'function') {
      throw new TypeError(`PromptContributor "${id}" requires a build(ctx) function`);
    }
    if (spec.zone === 'A') {
      if (!Array.isArray(spec.cacheKeyDeps) || spec.cacheKeyDeps.length === 0) {
        throw new TypeError(`Zone A contributor "${id}" MUST declare non-empty cacheKeyDeps`);
      }
      if (spec.timeoutMs !== undefined && Number(spec.timeoutMs) > 0) {
        throw new TypeError(`Zone A contributor "${id}" MUST be synchronous (timeoutMs <= 0)`);
      }
      if (spec.build.constructor?.name === 'AsyncFunction') {
        throw new TypeError(`Zone A contributor "${id}" MUST NOT be an async function`);
      }
    }
    const truncateStrategy = spec.truncateStrategy || 'tail';
    if (!TRUNCATE_STRATEGIES.includes(truncateStrategy)) {
      throw new TypeError(`PromptContributor "${id}" invalid truncateStrategy: "${truncateStrategy}"`);
    }
    const evictionRank = spec.evictionRank === undefined ? 50 : Number(spec.evictionRank);
    if (!Number.isFinite(evictionRank) || evictionRank < 0 || evictionRank > 999) {
      throw new TypeError(`PromptContributor "${id}" evictionRank must be 0..999`);
    }
    return Object.freeze({
      id,
      zone: spec.zone,
      priority,
      privacyScope: spec.privacyScope,
      tokenBudget: spec.tokenBudget ?? 0,
      reserved: Boolean(spec.reserved),
      evictionRank,
      truncateStrategy,
      cacheKeyDeps: Object.freeze(Array.isArray(spec.cacheKeyDeps) ? spec.cacheKeyDeps.map(String) : []),
      timeoutMs: spec.zone === 'A' ? 0 : Math.max(0, Number(spec.timeoutMs ?? 250)),
      fallbackText: String(spec.fallbackText ?? ''),
      build: spec.build,
    });
  }

  function register(spec, { allowOverride = false } = {}) {
    const validated = validateSpec(spec);
    if (entries.has(validated.id) && !allowOverride) {
      throw new Error(`Duplicate PromptContributor id: "${validated.id}"`);
    }
    entries.set(validated.id, validated);
    return () => {
      if (entries.get(validated.id) === validated) {
        entries.delete(validated.id);
      }
    };
  }

  function unregister(id) {
    return entries.delete(String(id || '').trim());
  }

  function listByZone(zone) {
    const list = [];
    for (const item of entries.values()) {
      if (item.zone === zone) list.push(item);
    }
    list.sort((a, b) => (a.priority - b.priority) || a.id.localeCompare(b.id));
    return Object.freeze(list);
  }

  function has(id) {
    return entries.has(String(id || '').trim());
  }

  function getMeta(id) {
    return entries.get(String(id || '').trim()) || null;
  }

  function stats() {
    const byZone = { A: 0, B: 0, C: 0 };
    for (const item of entries.values()) byZone[item.zone] += 1;
    return { total: entries.size, byZone, ids: [...entries.keys()].sort() };
  }

  return Object.freeze({
    ZONES: PROMPT_ZONES,
    PRIVACY_SCOPES: PROMPT_PRIVACY_SCOPES,
    register,
    unregister,
    listByZone,
    has,
    getMeta,
    stats,
    log,
  });
}
