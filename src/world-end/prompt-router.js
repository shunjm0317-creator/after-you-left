/**
 * 「世界的尽头 v2.0」宪法隔离双轨 Prompt 路由器与 3~5 轮轨迹隐式反馈闭环 (src/world-end/prompt-router.js)
 *
 * 核心保障：
 * 1. Fail-Closed 物理隔离：非 owner_private 或群聊在 I/O 前直接短路返回空串，0 查询、0 泄露；
 * 2. 双重宪法净化：任何输出标点/句长/格式指令永不进入 Slow Core 与 Zone D，Zone A 发言与标点宪法绝对最高；
 * 3. 适配 Antigravity Client-LS 持久会话 + 外部 API 双轨：
 *    - Zone B Compact Slow Core (<=220 tok，按 slow_core_version 哈希冻结，0 时间戳、0 浮动均值)；
 *    - Zone D 瞬态情境直觉 (<turn_intuition for_seq="..." scope="this_turn_only">，<=140 tok，最多 2 卡)；
 * 4. LLM 编译私人 0-Token 触发器 + 习惯缺失检测 + 情绪保护静默门（脆弱期禁盲区镜子）+ 共同记忆召回钩子；
 * 5. 3~5 轮微会话轨迹隐式反馈闭环（防误杀嘴硬/傲娇短回复，三重混淆因子优先弃权）。
 */
import crypto from 'node:crypto';
import { cleanStr, DIMENSION_META, extractCharBigrams, jaccardSimilarity, TRAIT_STATES } from './schema.js';
import { computeBetaStats, sanitizeConstitutionText } from './funnel-and-distiller.js';

const CONFOUNDER_BUSY_OR_BYE_RE = /(?:开会|在忙|忙着|吃饭|去吃|洗澡|外出|出门|工作|上课|刚看到|刚才在|晚安|去睡|睡了|先这样|明天聊|下了|拜拜|回头聊)/;
const CONFOUNDER_TOPIC_SHIFT_RE = /^(?:对了|话说|突然想到|顺便问|换个话题|刚看到一个)/;
const EXPLICIT_WARMTH_RE = /(?:谢谢|懂我|好暖|抱抱|贴贴|爱你|老婆最好|开心|舒服多了|好多了|哈哈|嘿嘿|呜呜|被你戳中|太懂我|真好|mua)/i;
const EXPLICIT_FRICTION_RE = /(?:别讲道理|别说教|算了不说了|好烦|烦死了|别提了|不想听|敷衍|你不懂|闭嘴|滚|别分析我|跟机器人一样)/;

const CAT_MAX_PROB = 0.12;
const CAT_COOLDOWN_TURNS = 6;
const FEEDBACK_WINDOW_MS = 30 * 60_000;
const FEEDBACK_MAX_TURNS = 4;

export function createPromptRouter({
  runtimeDb,
  getConfig = () => ({}),
  getActiveRoleName = () => '',
  getCircadianStatus = () => null,
  getStatsEngine = () => null,
  getFunnel = () => null,
  getAnchorDistiller = () => null,
  getRollingAndDrift = () => null,
  getSoftLiveContextForPrompt = () => '',
  now = () => Date.now(),
  rng = Math.random,
} = {}) {
  let cachedCore = { version: -1, hash: '', persona: '', text: '' };
  let catTurnsSinceMicroHabit = CAT_COOLDOWN_TURNS;
  let activeTrajectory = null; // { traitIds: [], activatedAtMs, baselineP50, turns: [{ text, ts, len, warm, friction }], settled: false }

  /**
   * 从已证实特质中编译该主人专属的本地 0-Token 信号词表，供 stats-engine 与路由共享。
   */
  function rebuildCompiledSignals(personaName = '') {
    const activePersona = cleanStr(personaName || getActiveRoleName?.() || '', 32);
    const rows = runtimeDb.prepare(`
      SELECT dimension, sub_type, scope, persona_id, payload_json
      FROM world_end_traits
      WHERE state = 'VERIFIED'
        AND (scope = 'owner_universal' OR persona_id = '' OR persona_id = ?)
    `).all(activePersona);

    const map = {
      emotional_playbook: [],
      subtext_bid_decoder: [],
      dyadic_resonance: [],
      attachment_anchors_boundaries: [],
      blindspot_mirror: [],
      pet_names: [],
    };
    for (const r of rows) {
      let p = {};
      try { p = JSON.parse(r.payload_json || '{}') || {}; } catch {}
      const sigs = Array.isArray(p.surface_signals) ? p.surface_signals : [];
      if (map[r.dimension]) {
        for (const s of sigs) {
          const cs = cleanStr(s, 24);
          if (cs.length >= 2) map[r.dimension].push(cs);
        }
      }
      if (r.dimension === 'dyadic_resonance' && r.sub_type === 'pet_name') {
        for (const s of sigs) {
          const cs = cleanStr(s, 16);
          if (cs.length >= 1 && cs.length <= 6 && !/^(?:叫|喊|称呼?|管)/.test(cs)) map.pet_names.push(cs);
        }
      }
    }
    for (const k of Object.keys(map)) map[k] = [...new Set(map[k])];
    getStatsEngine?.()?.setCompiledSignals?.(map);
    const radar = getAnchorDistiller?.()?.compileApprovedDecodersForRadar?.();
    if (radar) getStatsEngine?.()?.setCompiledDecoders?.(radar);
    return map;
  }

  /**
   * Zone B：预渲染冻结慢变量核心 (Compact Slow Core, <= 260 tokens / ~380 汉字)
   * 0 时间戳、0 浮动均值、0 输出格式标点指令，按版本哈希缓存最大化 KV Prefix Cache 命中率。
   * v3.0：优先来自已确认一次性底色锚点（L1 性格喜好 + L3 零衰减硬雷区/安全感 + 核心默契）。
   */
  function buildCompactSlowCore({ isOwnerPrivate = false, isGroup = false, activeRoleName = '', maxChars = 380 } = {}) {
    // Fail-Closed 物理隐私隔离：非主人私聊绝不查询数据库
    if (isOwnerPrivate !== true || isGroup === true) {
      return { text: '', version: 0, hash: '' };
    }
    const cfg = getConfig() || {};
    if (cfg.enabled !== true) return { text: '', version: 0, hash: '' };

    const roleName = cleanStr(activeRoleName || getActiveRoleName?.() || '', 32);
    const wm = getFunnel?.()?.getWatermark?.('owner_world_end') || { slow_core_version: 0 };
    const ver = Number(wm.slow_core_version) || 1;
    if (cachedCore.version === ver && cachedCore.persona === roleName && cachedCore.text) {
      return { text: cachedCore.text, version: ver, hash: cachedCore.hash };
    }

    const verified = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE state = 'VERIFIED'
        AND (scope = 'owner_universal' OR persona_id = '' OR persona_id = ?)
      ORDER BY
        CASE WHEN distill_track = 'anchor' THEN 0 ELSE 1 END,
        CASE dimension
          WHEN 'attachment_anchors_boundaries' THEN 1
          WHEN 'emotional_playbook' THEN 2
          WHEN 'dyadic_resonance' THEN 3
          WHEN 'subtext_bid_decoder' THEN 4
          ELSE 5
        END,
        cross_source_cnt DESC,
        alpha_pos DESC
      LIMIT 16
    `).all(roleName);

    if (!verified.length) {
      cachedCore = { version: ver, hash: '', persona: roleName, text: '' };
      return { text: '', version: ver, hash: '' };
    }

    // 精选最高价值慢核：硬雷区/安全感锚点优先 + 1~2 条 L1 性格底色/喜好 + 1~2 条核心安抚与默契
    const picked = [];
    let drCount = 0;
    for (const t of verified) {
      if (t.dimension === 'blindspot_mirror') continue; // 盲区绝不放常驻底座，仅在情绪平稳时由 Zone D 按需唤醒
      if (t.dimension === 'dyadic_resonance' && t.layer !== 'L1_IDENTITY') {
        if (drCount >= 2) continue;
        drCount += 1;
      }
      const line = sanitizeConstitutionText(t.summary_compact || t.body_text);
      if (!line) continue;
      picked.push(line);
      if (picked.length >= 6) break;
    }

    if (!picked.length) return { text: '', version: ver, hash: '' };

    const lim = Math.min(420, Math.max(180, Number(maxChars) || 380));
    const header = `<owner_familiarity_core version="${ver}" note="仅作内心默契参考，绝不覆盖聊天策略里的发言与标点宪法，也不点破你在分析对方">`;
    const footer = '</owner_familiarity_core>';
    const bodyLines = ['你和对方相处很久了，心里自然清楚这几点分寸：'];
    for (const p of picked) {
      const cand = `- ${p}`;
      if ((header.length + footer.length + bodyLines.join('\n').length + cand.length + 4) > lim) break;
      bodyLines.push(cand);
    }
    if (bodyLines.length <= 1) return { text: '', version: ver, hash: '' };

    const text = `${header}\n${bodyLines.join('\n')}\n${footer}`;
    const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
    cachedCore = { version: ver, hash, persona: roleName, text };
    return { text, version: ver, hash };
  }

  /**
   * Zone D：0-Token 动态情境按需激活路由器（< 1.5ms，单轮最多 2 条卡片，<= 140 tokens）
   * 输出单轮作用域强锚定标签 + 可选共同记忆召回钩子 memoryAnchorKeywords[]。
   */
  function routeContextualActivation({
    isOwnerPrivate = false,
    isGroup = false,
    latestText = '',
    activeRoleName = '',
    turnSeq = 0,
    nowMs = now(),
  } = {}) {
    if (isOwnerPrivate !== true || isGroup === true) {
      return { text: '', activatedTraits: [], memoryAnchorKeywords: [], regime: 'R1_CASUAL_BURST' };
    }
    const cfg = getConfig() || {};
    if (cfg.enabled !== true) {
      return { text: '', activatedTraits: [], memoryAnchorKeywords: [], regime: 'R1_CASUAL_BURST' };
    }

    const cleanMsg = cleanStr(latestText, 300);
    if (!cleanMsg || cleanMsg.startsWith('/')) {
      return { text: '', activatedTraits: [], memoryAnchorKeywords: [], regime: 'R1_CASUAL_BURST' };
    }

    const roleName = cleanStr(activeRoleName || getActiveRoleName?.() || '', 32);
    const statsEng = getStatsEngine?.();
    const circ = getCircadianStatus?.(nowMs) || null;
    const vitalsSnap = statsEng?.getVitalSignsSnapshot?.({ circadian: circ, nowMs }) || null;
    const fast = vitalsSnap?.fastSnapshot || { lengthState: 'STABLE', acuteState: 'NORMAL', absenceAlert: false, slowP75: 18, slowP50: 11 };

    const regime = statsEng?.classifyTurnRegime?.(cleanMsg, {
      slowP75: fast.slowP75 || 18,
      bioSleepPressureS: Number(circ?.aiSleepPressureS) || 0,
    }) || 'R1_CASUAL_BURST';

    const bioClarity = circ ? Math.max(0, 1 - (Number(circ.aiSleepPressureS) || 0.25)) : 0.75;
    const muteBlindspot = (
      cfg.blindspotObserve === false
      || regime === 'R2_EMOTIONAL_VULNERABLE'
      || regime === 'R4_PROBE_GUARDED'
      || fast.acuteState === 'ACUTE_TERSE_DROP'
      || bioClarity < 0.35
    );

    const candidates = runtimeDb.prepare(`
      SELECT * FROM world_end_traits
      WHERE state = 'VERIFIED'
        AND cooldown_until_ms <= ?
        AND (scope = 'owner_universal' OR persona_id = '' OR persona_id = ?)
    `).all(nowMs, roleName);

    const scored = [];
    const lowMsg = cleanMsg.toLowerCase();

    for (const t of candidates) {
      if (t.dimension === 'blindspot_mirror' && muteBlindspot) continue;
      let payload = {};
      try { payload = JSON.parse(t.payload_json || '{}') || {}; } catch {}
      const sigs = Array.isArray(payload.surface_signals) ? payload.surface_signals : [];

      let hits = 0;
      for (const s of sigs) {
        if (s && lowMsg.includes(String(s).toLowerCase())) hits += 1;
      }
      const signalOverlap = sigs.length > 0 ? Math.min(1, hits / Math.min(2, sigs.length)) : 0;

      let regimeMatch = 0;
      if (t.dimension === 'subtext_bid_decoder' && regime === 'R4_PROBE_GUARDED') regimeMatch = 1.0;
      else if (t.dimension === 'emotional_playbook' && (regime === 'R2_EMOTIONAL_VULNERABLE' || fast.acuteState === 'ACUTE_VERBOSE_BURST')) regimeMatch = 1.0;
      else if (t.dimension === 'attachment_anchors_boundaries' && (regime === 'R4_PROBE_GUARDED' || regime === 'R2_EMOTIONAL_VULNERABLE' || fast.absenceAlert)) regimeMatch = 0.85;
      else if (t.dimension === 'blindspot_mirror' && regime === 'R3_DEEP_RANT_DISCUSS') regimeMatch = 0.9;
      else if (t.dimension === 'dyadic_resonance' && regime === 'R1_CASUAL_BURST') regimeMatch = 0.5;

      const beta = computeBetaStats(t.alpha_pos, t.beta_neg);
      let stateBoost = 0;
      if (fast.absenceAlert && (t.dimension === 'subtext_bid_decoder' || t.dimension === 'attachment_anchors_boundaries')) stateBoost = 0.9;
      else if (fast.acuteState !== 'NORMAL' && t.dimension === 'emotional_playbook') stateBoost = 0.8;
      else if (fast.lengthState !== 'STABLE' && (t.dimension === 'emotional_playbook' || t.dimension === 'subtext_bid_decoder')) stateBoost = 0.6;

      const score = 0.45 * signalOverlap + 0.25 * regimeMatch + 0.15 * beta.lcb20 + 0.15 * stateBoost;
      if (score >= 0.42 || (t.sub_type === 'boundary_hard' && signalOverlap > 0)) {
        scored.push({ trait: t, payload, score });
      }
    }

    // 优先级排序：硬雷区 > 潜台词/安抚 > 近期偏移 > 盲区 > 默契
    const dimPriority = {
      attachment_anchors_boundaries: 5,
      subtext_bid_decoder: 4,
      emotional_playbook: 4,
      blindspot_mirror: 2,
      dyadic_resonance: 1,
    };
    scored.sort((a, b) => (b.score - a.score) || ((dimPriority[b.trait.dimension] || 0) - (dimPriority[a.trait.dimension] || 0)));

    catTurnsSinceMicroHabit += 1;
    const isCalmCasual = regime === 'R1_CASUAL_BURST' && fast.acuteState === 'NORMAL' && fast.lengthState === 'STABLE' && !fast.absenceAlert;
    const picked = [];
    for (const item of scored) {
      if (picked.length >= 2) break;
      if (item.trait.dimension === 'dyadic_resonance' && isCalmCasual) {
        if (catTurnsSinceMicroHabit < CAT_COOLDOWN_TURNS || Number(rng()) > CAT_MAX_PROB) continue;
        catTurnsSinceMicroHabit = 0;
      } else if (isCalmCasual && item.score < 0.62) {
        continue;
      }
      picked.push(item);
    }

    const intuitionLines = [];
    const memoryAnchorKeywords = [];
    for (const p of picked) {
      const cleanBody = sanitizeConstitutionText(p.trait.body_text || p.trait.summary_compact);
      if (!cleanBody) continue;
      if (p.trait.dimension === 'blindspot_mirror') {
        intuitionLines.push(`温和镜子（用${roleName ? `「${roleName}」` : '当前角色'}本色口吻轻声点一句，绝不说教）：${cleanBody}`);
      } else if (p.trait.dimension === 'attachment_anchors_boundaries' && p.trait.sub_type === 'boundary_hard') {
        intuitionLines.push(`重要分寸雷区（务必避开）：${cleanBody}`);
      } else {
        intuitionLines.push(cleanBody);
      }
      if (Array.isArray(p.payload?.memory_anchors)) {
        for (const kw of p.payload.memory_anchors) {
          if (kw && !memoryAnchorKeywords.includes(kw)) memoryAnchorKeywords.push(kw);
        }
      }
    }

    // v3.0 四路瞬态动态信号融合（严守 <= 180 tokens，最多激活 2 条）：
    // 1) L2 0-Token 私人文字微表情雷达命中
    if (intuitionLines.length < 2) {
      const decHits = statsEng?.matchEmotionDecoders?.(cleanMsg) || [];
      if (decHits.length > 0) {
        const top = decHits[0].decoder;
        const soothe = sanitizeConstitutionText(top.effectiveSoothe || '').slice(0, 56);
        const avoid = sanitizeConstitutionText(top.avoidActions || '').slice(0, 42);
        const hint = [
          `微表情直觉(${top.moodLabel})`,
          soothe ? `宜：${soothe}` : '',
          avoid ? `忌：${avoid}` : '',
        ].filter(Boolean).join('；');
        if (hint) intuitionLines.push(hint);
      }
    }

    if (fast.absenceAlert && fast.absenceDetail && intuitionLines.length < 2) {
      intuitionLines.push(`细微察觉：${fast.absenceDetail}，语气先轻柔接住，别直接审问`);
    } else if (fast.acuteState === 'ACUTE_TERSE_DROP' && intuitionLines.length < 2) {
      intuitionLines.push('细微察觉：对方这轮明显比平时短冷，先放柔语气接住情绪，别追着讲道理');
    } else if (fast.lengthState === 'TERSER_RECENTLY' && regime !== 'R1_CASUAL_BURST' && intuitionLines.length < 2) {
      intuitionLines.push('近期状态：对方近两天整体话比平时少，多一点温柔陪伴感');
    }

    // 2) B 级柔化生活背景（来自 perceptionHub，严禁精确分钟数/切窗次数）
    if (intuitionLines.length < 2 && typeof getSoftLiveContextForPrompt === 'function') {
      const softLive = sanitizeConstitutionText(getSoftLiveContextForPrompt(nowMs) || '').slice(0, 72);
      if (softLive) intuitionLines.push(`当下氛围参考：${softLive}`);
    }

    // 3) 近期 3d/7d 底色对比偏移软提示（live_shift_hint，7天内有效）
    const rolling = getRollingAndDrift?.();
    if (intuitionLines.length < 2 && rolling) {
      const latestDrift = rolling.getLatestDriftReport?.();
      if (latestDrift && latestDrift.overallStatus !== 'aligned' && latestDrift.liveShiftHint && (nowMs - latestDrift.createdAt) <= 7 * 86_400_000) {
        const cleanShift = sanitizeConstitutionText(latestDrift.liveShiftHint).slice(0, 76);
        if (cleanShift) intuitionLines.push(`近况体感：${cleanShift}`);
      }
    }

    // 4) 近期高优未完成待办（仅话题相关或 24h 内临近截止时自然浮现 1 条）
    if (intuitionLines.length < 2 && rolling) {
      const openTodos = rolling.listTodos?.({ status: 'open' }) || [];
      const msgGrams = extractCharBigrams(cleanMsg);
      const hitTodo = openTodos.find((td) => {
        const dueSoon = td.dueAtMs > 0 && td.dueAtMs >= nowMs - 2 * 3_600_000 && td.dueAtMs <= nowMs + 24 * 3_600_000;
        const topicHit = msgGrams.length >= 2 && jaccardSimilarity(msgGrams, extractCharBigrams(`${td.title} ${td.detail}`)) >= 0.22;
        return dueSoon || topicHit;
      });
      if (hitTodo) {
        intuitionLines.push(`对方近期挂念的事：${cleanStr(hitTodo.title, 36)}（仅在话头自然贴合时顺口关心）`);
      }
    }

    if (!intuitionLines.length) {
      return { text: '', activatedTraits: [], memoryAnchorKeywords, regime };
    }

    const seqAttr = turnSeq > 0 ? ` for_seq="${turnSeq}"` : '';
    const block = `<turn_intuition${seqAttr} scope="this_turn_only">\n直觉提醒（仅对本轮生效，顺着本色人格与既定标点规则自然回应，绝不点破你在分析对方）：\n${intuitionLines.slice(0, 2).map((l) => `- ${l}`).join('\n')}\n</turn_intuition>`;

    // 启动 3~5 轮微会话轨迹隐式反馈观察
    if (picked.length > 0) {
      activeTrajectory = {
        traitIds: picked.map((p) => p.trait.trait_id),
        dims: picked.map((p) => p.trait.dimension),
        activatedAtMs: nowMs,
        baselineP50: fast.slowP50 || 11,
        turns: [],
        settled: false,
      };
    }

    return {
      text: block.slice(0, 360),
      activatedTraits: picked.map((p) => p.trait),
      memoryAnchorKeywords: memoryAnchorKeywords.slice(0, 3),
      regime,
    };
  }

  /**
   * 3~5 轮微会话轨迹隐式反馈评估（彻底免疫“傲娇/嘴硬首句短回”误杀！）
   */
  function observeTrajectoryReply({ text = '', ts = now() } = {}) {
    if (!activeTrajectory || activeTrajectory.settled) return { action: 'NONE' };
    const tsMs = Number(ts) || now();
    const elapsed = tsMs - activeTrajectory.activatedAtMs;
    if (elapsed > FEEDBACK_WINDOW_MS) {
      return settleTrajectory(tsMs, { timedOut: true });
    }

    const clean = cleanStr(text, 200);
    if (!clean || clean.startsWith('/')) return { action: 'NONE' };
    const warm = EXPLICIT_WARMTH_RE.test(clean);
    const friction = EXPLICIT_FRICTION_RE.test(clean);
    const busyOrBye = CONFOUNDER_BUSY_OR_BYE_RE.test(clean);
    const topicShift = CONFOUNDER_TOPIC_SHIFT_RE.test(clean);

    // 首条回复即命中现实忙碌/晚安/自然切题且零显式摩擦 -> 立即安全弃权 (ABSTAIN)
    if (activeTrajectory.turns.length === 0 && !friction && (busyOrBye || topicShift || elapsed > 600_000)) {
      activeTrajectory.settled = true;
      activeTrajectory = null;
      return { action: 'ABSTAIN', reason: busyOrBye ? 'busy_or_bye' : (topicShift ? 'topic_shift' : 'long_delay') };
    }

    activeTrajectory.turns.push({ text: clean, ts: tsMs, len: clean.length, warm, friction, elapsed });

    // 显式排斥摩擦（如“别讲道理/烦死了/算了不说了”）-> 立即止损冷却！
    if (friction) {
      return settleTrajectory(tsMs, { explicitFriction: true });
    }

    // 达到 3 轮或已有明显暖意回温且续聊 >= 2 轮 -> 轨迹结算
    if (activeTrajectory.turns.length >= 3 || (activeTrajectory.turns.length >= 2 && warm)) {
      return settleTrajectory(tsMs, {});
    }

    // 第 1 句如果短回（如“才没有/切/是吗”），先不判死刑，等待后续 2~3 轮轨迹！
    return { action: 'OBSERVING', turnsObserved: activeTrajectory.turns.length };
  }

  function settleTrajectory(nowMs = now(), { timedOut = false, explicitFriction = false } = {}) {
    if (!activeTrajectory || activeTrajectory.settled) return { action: 'NONE' };
    const traj = activeTrajectory;
    traj.settled = true;
    activeTrajectory = null;

    const funnel = getFunnel?.();
    if (!funnel) return { action: 'ABSTAIN', reason: 'no_funnel' };

    // 1) 显式排斥摩擦 -> COOLDOWN (24h 冷却锁 + 负向证据 -0.25)
    if (explicitFriction) {
      const cdUntil = nowMs + 24 * 3_600_000;
      for (const tid of traj.traitIds) {
        runtimeDb.prepare('UPDATE world_end_traits SET cooldown_until_ms = ? WHERE trait_id = ?').run(cdUntil, tid);
        funnel.applyEvidence({
          traitId: tid,
          source: 'implicit_fb',
          polarity: -1,
          rawWeight: 0.25,
          quote: traj.turns[traj.turns.length - 1]?.text || '',
          nowMs,
        });
      }
      return { action: 'COOLDOWN', reason: 'explicit_friction', traitIds: traj.traitIds };
    }

    // 2) 超时结算：如果完全没回 -> 外部中断 ABSTAIN；如果只回了 1 条极冷短句（<=3 字无暖意）且彻底断聊 30 分钟 -> 温和冷却
    if (timedOut) {
      if (traj.turns.length === 0) return { action: 'ABSTAIN', reason: 'timeout_no_reply' };
      const only = traj.turns[0];
      if (traj.turns.length === 1 && only.len <= 3 && !only.warm && only.elapsed < 120_000) {
        const cdUntil = nowMs + 12 * 3_600_000;
        for (const tid of traj.traitIds) {
          runtimeDb.prepare('UPDATE world_end_traits SET cooldown_until_ms = ? WHERE trait_id = ?').run(cdUntil, tid);
          funnel.applyEvidence({ traitId: tid, source: 'implicit_fb', polarity: -1, rawWeight: 0.20, quote: only.text, nowMs });
        }
        return { action: 'COOLDOWN', reason: 'cold_short_and_abandoned', traitIds: traj.traitIds };
      }
      return { action: 'ABSTAIN', reason: 'timeout_neutral' };
    }

    // 3) 3~5 轮轨迹综合评估：只要持续续聊且有暖意或后两轮字数回暖 -> 温和正强化 (+0.18，绝不增加 llm_support_count 绕过晋升)
    const warmCount = traj.turns.filter((t) => t.warm).length;
    const totalLen = traj.turns.reduce((a, b) => a + b.len, 0);
    const recoveredLen = traj.turns.length >= 2 && traj.turns[traj.turns.length - 1].len >= Math.max(6, traj.baselineP50 * 0.7);

    if (warmCount >= 1 || (traj.turns.length >= 3 && totalLen >= traj.baselineP50 * 2.0 && recoveredLen)) {
      for (const tid of traj.traitIds) {
        funnel.applyEvidence({
          traitId: tid,
          source: 'implicit_fb',
          polarity: 1,
          rawWeight: 0.18,
          quote: traj.turns[traj.turns.length - 1]?.text || '',
          nowMs,
        });
      }
      return { action: 'REINFORCE', reason: 'trajectory_warm_or_recovered', traitIds: traj.traitIds };
    }

    return { action: 'ABSTAIN', reason: 'trajectory_neutral' };
  }

  function invalidateSlowCoreCache() {
    cachedCore = { version: -1, hash: '', persona: '', text: '' };
  }

  return {
    rebuildCompiledSignals,
    buildCompactSlowCore,
    routeContextualActivation,
    observeTrajectoryReply,
    settleTrajectory,
    invalidateSlowCoreCache,
  };
}
