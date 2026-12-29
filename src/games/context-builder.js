/**
 * 小游戏上下文与合法认人构建器 (src/games/context-builder.js)
 *
 * 严格遵循双向隔离原则：
 * 1. 双人私密牌桌（hasExternalHumans=false）：
 *    注入 Memory V3 主人私聊 L0 核心 + HOT 今日记忆 + 最近 15 条 QQ 私聊 + 近期 3~5 条群聊趣事。
 * 2. 多人好友牌桌（hasExternalHumans=true，物理零私密沙箱）：
 *    严禁读取任何私聊 L0、私聊记录或亲密备注；仅注入公开 L0 基础设定 + 命中的「群聊公开人物画像」。
 * 3. 合法精准认人：
 *    优先按本机点对点短码映射的 identityKey 匹配公开群友画像，其次按好友自填牌桌昵称做唯一精确匹配，
 *    绝不向网页或公网暴露任何 QQ 号。
 */

const GENERIC_PLACEHOLDER_NAMES = new Set([
  '玩家', '房主', '游客', 'guest', 'player', '路人', '好友', '朋友', '测试', 'test',
]);

function clipText(raw = '', maxLen = 120) {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function formatClock(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  try {
    return new Date(n).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

/**
 * 收集双人私密牌桌首手上下文包（L0 核心 + HOT 今日记忆 + 最近 15 条 QQ 私聊 + 近期群聊轻动态）
 */
export function buildPrivateTableSeedContext({
  sqliteMemory = null,
  socialV2 = null,
  ownerKey = '',
  ownerQQ = '',
} = {}) {
  const blocks = [];

  // 1) Memory V3 主人私聊 L0 核心事实与长期设定
  if (sqliteMemory && typeof sqliteMemory.buildFrozenZoneABlock === 'function') {
    try {
      const zoneA = sqliteMemory.buildFrozenZoneABlock('owner_private');
      const txt = String(zoneA?.text || '').trim();
      if (txt) {
        blocks.push(txt.slice(0, 1500));
      }
    } catch {}
  }

  // 2) Memory V3 今日 HOT 与近期记忆召回
  if (sqliteMemory) {
    try {
      let recalled = [];
      if (typeof sqliteMemory.recall === 'function') {
        const res = sqliteMemory.recall('owner_private', '今天 刚才 最近 聊天 斗地主 玩游戏', { limit: 6 });
        if (Array.isArray(res)) recalled = res;
        else if (Array.isArray(res?.cards)) recalled = res.cards;
        else if (Array.isArray(res?.items)) recalled = res.items;
      }
      const lines = recalled
        .map((c) => clipText(c?.body || c?.content || c?.title || '', 110))
        .filter(Boolean)
        .slice(0, 6);
      if (lines.length) {
        blocks.push(`【近期与今日记忆】\n${lines.map((l) => `- ${l}`).join('\n')}`);
      }
    } catch {}
  }

  // 3) 最近 15 条 QQ 主人私聊真实对话（内存优先，内存为空时回退 SQLite 历史）
  const resolvedOwnerKey = ownerKey || (ownerQQ ? `qq:private:${ownerQQ}` : '');
  let recentPrivateLines = [];
  if (socialV2?.conversations instanceof Map && resolvedOwnerKey) {
    const st = socialV2.conversations.get(resolvedOwnerKey);
    const msgs = Array.isArray(st?.recentMessages) ? st.recentMessages : [];
    recentPrivateLines = msgs
      .slice(-15)
      .map((m) => {
        const who = m?.isSelf ? '你' : '主人';
        const body = clipText(m?.plain || m?.text || '', 90);
        if (!body) return '';
        const clk = formatClock(m?.time || m?.ts || m?.at);
        return `${clk ? `[${clk}] ` : ''}${who}：${body}`;
      })
      .filter(Boolean);
  }
  if (recentPrivateLines.length === 0 && sqliteMemory && typeof sqliteMemory.getHistoryContext === 'function') {
    try {
      const h = sqliteMemory.getHistoryContext('owner_private', { limit: 15 });
      const rows = Array.isArray(h?.items) ? h.items : (Array.isArray(h?.rows) ? h.rows : []);
      recentPrivateLines = rows
        .slice(-15)
        .map((r) => {
          const who = r?.isSelf || r?.is_self ? '你' : '主人';
          const body = clipText(r?.text || r?.content || r?.plain || '', 90);
          return body ? `${who}：${body}` : '';
        })
        .filter(Boolean);
    } catch {}
  }
  if (recentPrivateLines.length) {
    blocks.push(`【你们刚才在 QQ 私聊的最近对话（可自然顺着话茬聊）】\n${recentPrivateLines.join('\n')}`);
  }

  // 4) 近期活跃群聊轻动态（最多 5 条，脱敏不含 QQ 号，便于双人私密局偶尔自然吐槽群友趣事）
  if (socialV2?.conversations instanceof Map) {
    const now = Date.now();
    const recentGroupSnippets = [];
    for (const [key, st] of socialV2.conversations.entries()) {
      if (!String(key).startsWith('qq:group:')) continue;
      const msgs = Array.isArray(st?.recentMessages) ? st.recentMessages : [];
      for (const m of msgs.slice(-12)) {
        if (!m || m.isSelf) continue;
        const ts = Number(m.time || m.ts || m.at || 0);
        if (ts > 0 && now - ts > 6 * 3600_000) continue;
        const txt = clipText(m.plain || m.text || '', 70);
        if (!txt || txt.length < 4 || /^\[(?:图片|表情|语音|视频)\]$/.test(txt)) continue;
        const nick = clipText(m.senderName || m.nickname || m.card || '群友', 16) || '群友';
        recentGroupSnippets.push({ ts, line: `${nick}：「${txt}」` });
      }
    }
    recentGroupSnippets.sort((a, b) => b.ts - a.ts);
    const picked = recentGroupSnippets.slice(0, 5).map((x) => `- ${x.line}`);
    if (picked.length) {
      blocks.push(`【近期 QQ 群聊趣事摘录（仅供双人私密局偶尔顺口吐槽，勿强行提起）】\n${picked.join('\n')}`);
    }
  }

  return blocks.join('\n\n').slice(0, 3200);
}

function collectPublicGroupProfiles(sqliteMemory) {
  if (!sqliteMemory || typeof sqliteMemory.listProfiles !== 'function') return [];
  try {
    const rows = sqliteMemory.listProfiles({ limit: 200 });
    if (!Array.isArray(rows)) return [];
    // 严格只取群聊公开画像，物理过滤掉 owner_private 等私聊档案
    return rows.filter((p) => p && String(p.scope || '').startsWith('group:'));
  } catch {
    return [];
  }
}

function describePublicProfile(p) {
  if (!p) return '';
  const name = clipText(p.displayName || p.display_name || p.nickname || '', 20);
  const tags = Array.isArray(p.tags) ? p.tags.map((t) => clipText(t, 16)).filter(Boolean).slice(0, 4) : [];
  const summary = clipText(p.summary || p.notes || p.bio || '', 72);
  const aff = Number(p.affectionScore ?? p.affection_score);
  const fam = Number.isFinite(aff)
    ? (aff >= 60 ? '熟人' : (aff >= 30 ? '常聊群友' : '普通群友'))
    : '群友';
  const extras = [
    fam,
    tags.length ? `标签：${tags.join('、')}` : '',
    summary ? `群内印象：${summary}` : '',
  ].filter(Boolean).join('；');
  return name ? `${name}（${extras}）` : extras;
}

/**
 * 合法精准认人：在多人好友局里将牌桌玩家映射至「群聊公开画像」（不露 QQ 号、零私聊隐私）
 */
export function matchTablePlayersToGroupProfiles({
  players = [],
  sqliteMemory = null,
} = {}) {
  const pubProfiles = collectPublicGroupProfiles(sqliteMemory);
  const matchedLines = [];

  for (const pl of Array.isArray(players) ? players : []) {
    if (!pl || pl.driver === 'local-agent' || pl.driver === 'rule-bot') continue;
    const seatLabel = `${Number(pl.seat) + 1}号位「${clipText(pl.name || '玩家', 16)}」`;
    if (pl.isOwner) {
      matchedLines.push(`- ${seatLabel}：群友/房主（多人局请统一叫他牌桌名「${clipText(pl.name || '房主', 16)}」，严禁叫私聊称呼）`);
      continue;
    }

    let hit = null;
    let via = '';
    const idKey = String(pl.identityKey || '').trim();
    if (idKey) {
      const uin = idKey.replace(/^(?:qq|uid):/i, '').trim();
      if (uin) {
        hit = pubProfiles.find((p) => String(p.uin || p.userId || '').trim() === uin) || null;
        if (hit) via = '专属邀请确认';
      }
    }

    if (!hit) {
      const cleanNick = String(pl.name || '').trim().toLowerCase();
      if (cleanNick && cleanNick.length >= 2 && !GENERIC_PLACEHOLDER_NAMES.has(cleanNick) && !/^玩家\d*$/.test(cleanNick)) {
        const candidates = pubProfiles.filter((p) => {
          const names = [
            p.displayName,
            p.display_name,
            p.nickname,
            ...(Array.isArray(p.aliases) ? p.aliases : []),
          ]
            .map((x) => String(x || '').trim().toLowerCase())
            .filter(Boolean);
          return names.includes(cleanNick);
        });
        // 去重同 uin 后仅在命中唯一群友时认人，杜绝重名张冠李戴
        const uniqueUins = new Set(candidates.map((c) => String(c.uin || c.userId || c.displayName || '')));
        if (candidates.length > 0 && uniqueUins.size === 1) {
          hit = candidates[0];
          via = '昵称匹配群友';
        }
      }
    }

    if (hit) {
      matchedLines.push(`- ${seatLabel}（${via}）：${describePublicProfile(hit)}`);
    } else {
      matchedLines.push(`- ${seatLabel}：牌友（按牌桌昵称礼貌称呼即可，不要瞎猜身份）`);
    }
  }
  return matchedLines;
}

/**
 * 收集多人好友局的「物理零私密沙箱」首手上下文包
 */
export function buildGroupSandboxSeedContext({
  sqliteMemory = null,
  players = [],
} = {}) {
  const blocks = [];

  // 仅读取公开 L0 事实，物理上绝不加载 owner_private
  if (sqliteMemory && typeof sqliteMemory.buildFrozenZoneABlock === 'function') {
    try {
      const zoneA = sqliteMemory.buildFrozenZoneABlock('group:public');
      const txt = String(zoneA?.text || '').trim();
      if (txt) blocks.push(txt.slice(0, 700));
    } catch {}
  }

  const rosterLines = matchTablePlayersToGroupProfiles({ players, sqliteMemory });
  if (rosterLines.length) {
    blocks.push(`【当前牌桌成员（仅含群聊公开印象，严禁提私聊）】\n${rosterLines.join('\n')}`);
  }

  return blocks.join('\n\n').slice(0, 1600);
}

/**
 * 从本机 contactsCache 与公开群档案里为指定 QQ 号解析友好昵称（用于点对点专属邀请自动预填昵称）
 */
export function resolveFriendDisplayName({ targetId = '', contactsCache = null, sqliteMemory = null } = {}) {
  const uid = String(targetId || '').trim();
  if (!uid) return '好友';
  try {
    if (contactsCache?.friendMap instanceof Map) {
      const f = contactsCache.friendMap.get(uid);
      const name = typeof f === 'string' ? f : (f?.remark || f?.nickname || f?.name);
      if (name) return clipText(name, 12);
    }
    if (Array.isArray(contactsCache?.friends)) {
      const hit = contactsCache.friends.find((f) => String(f?.user_id ?? f?.uin ?? f?.id ?? '') === uid);
      const name = hit?.remark || hit?.nickname || hit?.name;
      if (name) return clipText(name, 12);
    }
  } catch {}
  const pubProfiles = collectPublicGroupProfiles(sqliteMemory);
  const prof = pubProfiles.find((p) => String(p.uin || p.userId || '').trim() === uid);
  if (prof) {
    const name = prof.displayName || prof.display_name || prof.nickname;
    if (name) return clipText(name, 12);
  }
  return '好友';
}

/**
 * 列出已知的好友与群友清单（供控制台下拉快速生成点对点专属邀请链接，不对外网暴露）
 */
export function listKnownInvitableFriends({ contactsCache = null, sqliteMemory = null, ownerQQ = '' } = {}) {
  const owner = String(ownerQQ || '').trim();
  const byUid = new Map();
  try {
    if (Array.isArray(contactsCache?.friends)) {
      for (const f of contactsCache.friends) {
        const uid = String(f?.user_id ?? f?.uin ?? f?.id ?? '').trim();
        if (!uid || uid === owner) continue;
        const name = clipText(f?.remark || f?.nickname || f?.name || '', 16);
        if (name) byUid.set(uid, { uid, name, source: 'QQ好友' });
      }
    }
  } catch {}
  for (const p of collectPublicGroupProfiles(sqliteMemory)) {
    const uid = String(p.uin || p.userId || '').trim();
    if (!uid || uid === owner || byUid.has(uid)) continue;
    const name = clipText(p.displayName || p.display_name || p.nickname || '', 16);
    if (name) byUid.set(uid, { uid, name, source: '群友' });
  }
  return [...byUid.values()].slice(0, 80);
}
