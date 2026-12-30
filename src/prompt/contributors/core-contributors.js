/**
 * L4 核心 Prompt 贡献者集合 (src/prompt/contributors/core-contributors.js)
 *
 * 将核心静态前缀（Zone A）与动态隐私隔离上下文（Zone B）标准化注册到 `PromptContributorRegistry`，
 * 并严格落实 2 项关键本地修正：
 * - `zone_b.circadian` 与 `zone_b.tail_persona_anchor` 均为 `reserved: true`（`evictionRank >= 900`），
 *   绝不在紧凑预算下被驱逐（保护 12 小时清醒护栏与末梢人设锚定）；
 * - 全部主人专属块强制标注 `privacyScope: 'owner_private_only'`，由 `PromptAssembler` Fail-Closed 门控保障群聊零泄露。
 */

export function registerCorePromptContributors(registry, { allowOverride = true } = {}) {
  if (!registry || typeof registry.register !== 'function') {
    throw new TypeError('registerCorePromptContributors requires a PromptContributorRegistry');
  }
  const disposers = [];
  const reg = (spec) => disposers.push(registry.register(spec, { allowOverride }));

  // ── Zone A：静态 KV-Cache 冻结前缀（纯同步，严禁读取时间/未读） ─────────────
  reg({
    id: 'zone_a.role_card',
    zone: 'A',
    priority: 10,
    privacyScope: 'all',
    cacheKeyDeps: ['roleName', 'roleHash'],
    build: (ctx) => String(ctx?.roleCfg?.roleLine || ''),
  });
  reg({
    id: 'zone_a.self_identity',
    zone: 'A',
    priority: 20,
    privacyScope: 'all',
    cacheKeyDeps: ['selfIdentity'],
    build: (ctx) => String(ctx?.roleCfg?.identityLine || ''),
  });
  reg({
    id: 'zone_a.initial_prompt',
    zone: 'A',
    priority: 30,
    privacyScope: 'all',
    cacheKeyDeps: ['initialPromptHash'],
    build: (ctx) => String(ctx?.promptCfg?.initialPromptLine || ''),
  });
  reg({
    id: 'zone_a.send_style',
    zone: 'A',
    priority: 40,
    privacyScope: 'all',
    cacheKeyDeps: ['sendStyleHash'],
    build: (ctx) => String(ctx?.promptCfg?.sendStyleLine || ''),
  });
  reg({
    id: 'zone_a.memory_frozen_profile',
    zone: 'A',
    priority: 50,
    privacyScope: 'all',
    cacheKeyDeps: ['memoryZoneAHash'],
    build: (ctx) => String(ctx?.frozenMemoryBlock || ''),
  });
  reg({
    id: 'zone_a.anti_ai_persona',
    zone: 'A',
    priority: 60,
    privacyScope: 'all',
    cacheKeyDeps: ['antiAiVersion'],
    build: (ctx) => String(ctx?.promptCfg?.antiAiLine || ''),
  });
  reg({
    id: 'zone_a.thinking_language',
    zone: 'A',
    priority: 70,
    privacyScope: 'all',
    cacheKeyDeps: ['chineseThinking'],
    build: (ctx) => String(ctx?.promptCfg?.chineseThinkingLine || ''),
  });
  reg({
    id: 'zone_a.proactive_rules',
    zone: 'A',
    priority: 80,
    privacyScope: 'all',
    cacheKeyDeps: ['proactiveRulesHash'],
    build: (ctx) => String(ctx?.promptCfg?.proactiveLine || ''),
  });
  reg({
    id: 'zone_a.protocol_contract',
    zone: 'A',
    priority: 90,
    privacyScope: 'all',
    cacheKeyDeps: ['protocolVersion'],
    build: (ctx) => String(ctx?.promptCfg?.protocolLine || ''),
  });

  // ── Zone B：动态上下文（Fail-Closed 隐私隔离 + 两阶段预算保护） ────────────
  reg({
    id: 'zone_b.session_token_header',
    zone: 'B',
    priority: 10,
    privacyScope: 'all',
    reserved: true,
    evictionRank: 950,
    build: (ctx) => String(ctx?.blocks?.tokenHeader || ''),
  });
  reg({
    id: 'zone_b.circadian',
    zone: 'B',
    priority: 15,
    privacyScope: 'owner_private_only',
    reserved: true,
    evictionRank: 900,
    tokenBudget: { owner_private: 240, default: 0 },
    build: (ctx) => String(ctx?.blocks?.circadian || ''),
  });
  reg({
    id: 'zone_b.memory_v3_facts',
    zone: 'B',
    priority: 30,
    privacyScope: 'all',
    evictionRank: 800,
    tokenBudget: { owner_private: 900, group: 450, other_private: 500, default: 450 },
    build: (ctx) => String(ctx?.blocks?.sqliteMemory || ''),
  });
  reg({
    id: 'zone_b.shared_memory',
    zone: 'B',
    priority: 35,
    privacyScope: 'all',
    evictionRank: 750,
    tokenBudget: { owner_private: 450, group: 220, other_private: 220, default: 220 },
    build: (ctx) => String(ctx?.blocks?.sharedMemory || ''),
  });
  reg({
    id: 'zone_b.owner_schedule_wardrobe',
    zone: 'B',
    priority: 45,
    privacyScope: 'owner_private_only',
    evictionRank: 650,
    tokenBudget: { owner_private: 420, default: 0 },
    build: (ctx) => String(ctx?.blocks?.ownerSchedule || ''),
  });
  reg({
    id: 'zone_b.owner_autonomy_notebook',
    zone: 'B',
    priority: 50,
    privacyScope: 'owner_private_only',
    evictionRank: 600,
    tokenBudget: { owner_private: 320, default: 0 },
    build: (ctx) => String(ctx?.blocks?.ownerNotebook || ''),
  });
  reg({
    id: 'zone_b.owner_pet_screen_l0',
    zone: 'B',
    priority: 55,
    privacyScope: 'owner_private_only',
    evictionRank: 550,
    tokenBudget: { owner_private: 180, default: 0 },
    build: (ctx) => String(ctx?.blocks?.ownerPetScreen || ''),
  });
  reg({
    id: 'zone_b.owner_world_end',
    zone: 'B',
    priority: 57,
    privacyScope: 'owner_private_only',
    evictionRank: 540,
    tokenBudget: { owner_private: 360, default: 0 },
    build: (ctx) => String(ctx?.blocks?.ownerWorldEnd || ''),
  });
  reg({
    id: 'zone_b.group_style',
    zone: 'B',
    priority: 60,
    privacyScope: 'group_only',
    evictionRank: 500,
    tokenBudget: { group: 260, default: 0 },
    build: (ctx) => String(ctx?.blocks?.groupStyle || ''),
  });
  reg({
    id: 'zone_b.lorebook',
    zone: 'B',
    priority: 70,
    privacyScope: 'all',
    evictionRank: 400,
    tokenBudget: 350,
    build: (ctx) => String(ctx?.blocks?.lorebook || ''),
  });
  reg({
    id: 'zone_b.sticker_kaomoji',
    zone: 'B',
    priority: 80,
    privacyScope: 'all',
    evictionRank: 300,
    build: (ctx) => String(ctx?.blocks?.stickerKaomoji || ''),
  });
  reg({
    id: 'zone_b.tool_guides',
    zone: 'B',
    priority: 85,
    privacyScope: 'all',
    evictionRank: 250,
    build: (ctx) => String(ctx?.blocks?.toolGuides || ''),
  });
  reg({
    id: 'zone_b.status_and_time',
    zone: 'B',
    priority: 95,
    privacyScope: 'all',
    evictionRank: 700,
    build: (ctx) => String(ctx?.blocks?.statusAndTime || ''),
  });
  reg({
    id: 'zone_b.tail_persona_anchor',
    zone: 'B',
    priority: 990,
    privacyScope: 'all',
    reserved: true,
    evictionRank: 990,
    build: (ctx) => String(ctx?.blocks?.tailPersonaAnchor || ''),
  });

  // ── Zone C：本轮唤醒指令与消息快照 ─────────────────────────────────────────
  reg({
    id: 'zone_c.wake_directive',
    zone: 'C',
    priority: 10,
    privacyScope: 'all',
    build: (ctx) => String(ctx?.wakeDirective || ''),
  });

  return () => {
    for (const fn of disposers) {
      try { fn(); } catch {}
    }
  };
}
