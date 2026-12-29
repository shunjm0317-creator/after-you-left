/**
 * Memory V3 卡片衰减与语义内容哈希纯算法 (src/memory-v3/card-math.js)
 *
 * 独立于 retrieval.js / dream-and-distill.js / retraction-and-self-write.js，
 * 打破三文件静态循环依赖，供记忆域内部无环复用。
 */
import { sha256Hex } from './fs-safe.js';

/** FadeMem 分类型拉伸指数衰减（pin/L0 永不衰减） */
export function computeFadeAvailability(card, nowMs = Date.now()) {
  if (card.tier === 'L0' || Number(card.importance) >= 0.88 || Number(card.pinned) === 1 || card.pinned === true) return 1.0;
  const anchor = Number(card.last_referenced_ms) || Number(card.event_ts_ms) || Number(card.created_at_ms) || nowMs;
  const days = Math.max(0, (nowMs - anchor) / 86_400_000);
  const reinforce = Math.max(0, Number(card.reinforce_count) || 0);
  const paramsByKind = {
    core: { lambda: 0.012, beta: 0.60 },
    milestone: { lambda: 0.015, beta: 0.62 },
    decision: { lambda: 0.035, beta: 0.70 },
    experience: { lambda: 0.040, beta: 0.72 },
    diary: { lambda: 0.055, beta: 0.75 },
    fact: { lambda: 0.045, beta: 0.75 },
    narrative: { lambda: 0.080, beta: 0.80 },
  };
  const { lambda, beta } = paramsByKind[card.kind] || { lambda: 0.05, beta: 0.75 };
  const effLambda = lambda / (1 + 0.45 * reinforce);
  return Math.exp(-effLambda * Math.pow(days, beta));
}

/** 计算卡片纯语义内容哈希（排除 last_referenced_ms / reinforce_count / pinned，防止回想升温或钉住误触发撤回警告） */
export function computeCardContentHash(card) {
  if (!card) return '';
  return sha256Hex(`${String(card.title || '').trim()}\n${String(card.body || '').trim()}\n${String(card.fact_key || '').trim()}`);
}

export const BOT_SELF_SPECULATION_RE = /(?:\[Bot提问(?:参考|上下文)-[^\]]*\]|我猜你|本喵猜|本猫猜|本喵觉得|本猫觉得|瞎猜|八成是|多半在|口胡|哼，才不是|喵呜~)/i;

/**
 * 记忆「防反馈防火墙」（Anti-Feedback Firewall）：
 * 剔除 Bot 自身随口编的傲娇吐槽、口癖与主观臆测，仅保留极短提问作为对话上下文对齐。
 */
export function filterEventsWithAntiFeedbackFirewall(events = []) {
  const list = Array.isArray(events) ? events : [];
  const filtered = [];
  let droppedBotMessages = 0;
  let taggedBotQuestions = 0;
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    const isSelf = Boolean(ev.isSelf || ev.is_self === 1);
    const rawText = String(ev.text ?? ev.plain ?? '').trim();
    if (!rawText) continue;
    if (!isSelf) {
      filtered.push(ev);
      continue;
    }
    if (BOT_SELF_SPECULATION_RE.test(rawText) || !/[?？]/.test(rawText) || rawText.length > 72) {
      droppedBotMessages += 1;
      continue;
    }
    taggedBotQuestions += 1;
    filtered.push({
      ...ev,
      isSelf: true,
      firewallContextOnly: true,
      text: `[Bot提问参考-严禁作为群友既定事实提炼] ${rawText.slice(0, 60)}`,
    });
  }
  return { events: filtered, droppedBotMessages, taggedBotQuestions };
}
