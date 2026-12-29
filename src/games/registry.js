/**
 * 小游戏中心统一注册表 (src/games/registry.js)
 *
 * 为【你离开后的世界】提供可扩展的多游戏大厅清单：
 * - 首期主打「斗地主」+ 预留「五子棋」扩展槽位；
 * - DeskPark 已内置的多款桌游（含 4 人牌桌，天然支持未来 1 本机 AI + 1 外机 AI + 2 真人）
 *   收纳在「更多玩法」折叠区，可按需开关启用。
 */

export const GAME_CATALOG = Object.freeze([
  {
    id: 'doudizhu',
    name: '斗地主',
    category: 'poker',
    tier: 'featured',
    status: 'ready',
    minPlayers: 3,
    maxPlayers: 3,
    defaultPlayers: 3,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '经典三人斗地主 · 叫分抢地主、炸弹春天翻倍、支持当前 AI 角色上桌陪玩与实时吐槽',
    defaultOptions: { baseScore: 1, rounds: 0 },
  },
  {
    id: 'gomoku',
    name: '五子棋',
    category: 'chess',
    tier: 'featured',
    status: 'planned',
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '即将接入 · 已预留 GameDefinition 扩展槽位与共享棋盘底座，后续可即插即用',
    defaultOptions: {},
  },
  {
    id: 'guandan',
    name: '掼蛋',
    category: 'poker',
    tier: 'extra',
    status: 'ready',
    minPlayers: 4,
    maxPlayers: 4,
    defaultPlayers: 4,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '四人组队双副牌 · 逢人配、进贡还贡、原生支持 4 人桌（可留外机猫咪席位）',
    defaultOptions: {},
  },
  {
    id: 'sichuan',
    name: '四川麻将 · 血战到底',
    category: 'mahjong',
    tier: 'extra',
    status: 'ready',
    minPlayers: 4,
    maxPlayers: 4,
    defaultPlayers: 4,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '四人血战麻将 · 换三张、定缺、刮风下雨，原生支持 4 人联机牌桌',
    defaultOptions: {},
  },
  {
    id: 'texas',
    name: '德州扑克',
    category: 'poker',
    tier: 'extra',
    status: 'ready',
    minPlayers: 2,
    maxPlayers: 6,
    defaultPlayers: 4,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '2–6 人无限注德州 · 盲注边池摊牌，支持多人联机与客座 AI 席位',
    defaultOptions: {},
  },
  {
    id: 'xiangqi',
    name: '中国象棋',
    category: 'chess',
    tier: 'extra',
    status: 'ready',
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '双人对弈 · 完整规则校验与在线观战',
    defaultOptions: {},
  },
  {
    id: 'chess',
    name: '国际象棋',
    category: 'chess',
    tier: 'extra',
    status: 'ready',
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '双人国际象棋 · 王车易位、升变与在线观战',
    defaultOptions: {},
  },
  {
    id: 'onecard',
    name: 'UON 四色牌',
    category: 'board',
    tier: 'extra',
    status: 'ready',
    minPlayers: 2,
    maxPlayers: 6,
    defaultPlayers: 4,
    supportsAi: true,
    supportsRemoteAgent: true,
    tagline: '2–6 人经典四色接龙 · +2/+4 质疑与欢乐互坑',
    defaultOptions: {},
  },
]);

export function listGameCatalog({ includeExtra = false } = {}) {
  return GAME_CATALOG.filter((g) => includeExtra || g.tier === 'featured').map((g) => ({ ...g }));
}

export function getGameCatalogItem(gameId) {
  const id = String(gameId || '').trim().toLowerCase();
  const hit = GAME_CATALOG.find((g) => g.id === id);
  return hit ? { ...hit } : null;
}
