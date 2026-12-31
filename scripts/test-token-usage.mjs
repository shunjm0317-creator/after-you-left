// Token 用量账本 + 价目表测试。
//
// 覆盖点（每一条都对应一个曾经容易写错的地方）：
// 1. 峰谷分时判定按北京时间，且排除中国法定节假日；
// 2. 四个计费桶互不重叠，金额 = Σ(桶 token × 单价)；
// 3. 未知模型走兜底价并标记 estimated；
// 4. 同一 (turn, step, retry) 的采样「后到覆盖先到」，不是累加；
// 5. 重连重放同一批 snapshot 记录不会让用量翻倍（幂等）；
// 6. `llm/retry-started` 之后同一步骤的第二次请求另算一次；
// 7. 权威总量 = 投影基线 + 基线之后 seq 的增量；
// 8. 逐轮明细与「未逐轮归属」差额自洽；
// 9. 半行（进程中断）不会让整个账本读不出来；
// 10. 日志行数超上限会压缩重写且不丢数据。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PRICE_TABLE,
  GOOGLE_OFFICIAL_PRICE_TABLE,
  CN_HOLIDAYS_2026,
  beijingParts,
  costOfBuckets,
  isPeakAt,
  normalizeUsage,
  priceUsage,
  ratesAt,
  resolvePriceTable,
  totalTokensOf
} from '../src/model-prices.js';
import { createTokenLedger, usageOfEvent, usageFromStream, BACKGROUND_MODULE_LABELS } from '../src/token-ledger.js';
import { normalizeAgyUsage } from '../src/agy/prompt-budget-and-preview.js';
import { createRuntimeDb } from '../src/runtime-db.js';
import { createTokenAndModeLifecycle, BACKGROUND_BILLING_SESSION_KEY } from '../src/bridge/token-and-mode-lifecycle.js';
import { createSemanticAuxClient } from '../src/semantic-backend.js';
import { createPromptAuditStore, PROMPT_AUDIT_LABELS } from '../src/prompt-audit.js';

let failed = 0;
function assert(cond, label) {
  if (cond) console.log(`✅ ${label}`);
  else { console.error(`❌ ${label}`); failed = 1; }
}
function near(a, b, eps = 1e-9) { return Math.abs(a - b) <= eps; }

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-token-ledger-'));
const ledgerFile = path.join(tmpDir, 'token-usage.jsonl');
function freshLedger(opts = {}) {
  try { fs.unlinkSync(ledgerFile); } catch {}
  return createTokenLedger({ file: ledgerFile, priceTable: DEFAULT_PRICE_TABLE, ...opts });
}

// ── 1. 峰谷分时 ─────────────────────────────────────────────────────────
// 北京时间 = UTC+8。2026-03-02 是周一。
const mon = (hhmm) => Date.parse(`2026-03-02T${hhmm}:00+08:00`);
assert(beijingParts(mon('10:00')).weekday === 1, '2026-03-02 是周一');
assert(isPeakAt(mon('10:00')) === true, '周一 10:00 属高峰时段');
assert(isPeakAt(mon('13:00')) === false, '周一 13:00（午休）属空闲时段');
assert(isPeakAt(mon('15:00')) === true, '周一 15:00 属高峰时段');
assert(isPeakAt(mon('08:59')) === false, '周一 08:59 属空闲时段');
assert(isPeakAt(mon('12:00')) === false, '窗口为半开区间：12:00 已不在高峰');
assert(isPeakAt(mon('18:00')) === false, '窗口为半开区间：18:00 已不在高峰');
// 周六（2026-03-07）全天空闲
assert(isPeakAt(Date.parse('2026-03-07T10:00:00+08:00')) === false, '周六 10:00 属空闲时段');
// 节假日：2026-10-01 是周四，但属国庆假期 → 空闲
assert(beijingParts(Date.parse('2026-10-01T10:00:00+08:00')).weekday === 4, '2026-10-01 是周四');
assert(isPeakAt(Date.parse('2026-10-01T10:00:00+08:00')) === false, '国庆节（周四）10:00 属空闲时段');
// 春节段
assert(isPeakAt(Date.parse('2026-02-17T10:00:00+08:00')) === false, '春节（周二）10:00 属空闲时段');
// 节假日表的边界不应误伤相邻工作日
assert(isPeakAt(Date.parse('2026-10-08T10:00:00+08:00')) === true, '2026-10-08（节后周四）10:00 恢复高峰');
assert(CN_HOLIDAYS_2026.length === 33, `2026 法定节假日共 33 天（实得 ${CN_HOLIDAYS_2026.length}）`);

// ── 2. 单价与金额 ───────────────────────────────────────────────────────
const offRates = ratesAt('deepseek-flash', mon('20:00'), DEFAULT_PRICE_TABLE);
const peakRates = ratesAt('deepseek-flash', mon('10:00'), DEFAULT_PRICE_TABLE);
assert(offRates.tier === 'off' && peakRates.tier === 'peak', '同一模型峰谷档位判定正确');
assert(near(peakRates.cacheMiss, offRates.cacheMiss * 2), '高峰单价为空闲单价的 2 倍');
assert(near(offRates.cacheHit, 0.02) && near(offRates.cacheMiss, 1) && near(offRates.output, 4), 'flash 空闲单价与官方一致（0.02/1/4）');

// 100 万 token 各桶 → 正好等于单价
const cost1M = costOfBuckets({ cacheHit: 1e6, cacheMiss: 1e6, cacheWrite: 0, output: 1e6 }, offRates);
assert(near(cost1M.cacheHit, 0.02) && near(cost1M.cacheMiss, 1) && near(cost1M.output, 4), '桶计价 = 单价 × 百万 token');
assert(near(cost1M.total, 5.02), '合计 = 分项之和');

// 桶互不重叠：normalizeUsage 不能把 cacheRead 也算进未命中
const norm = normalizeUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 900, cacheWriteTokens: 5 });
assert(norm.cacheMiss === 100 && norm.cacheHit === 900 && norm.cacheWrite === 5 && norm.output === 10,
  'normalizeUsage 四桶互不重叠（inputTokens 只算未命中）');
assert(totalTokensOf(norm) === 1015, 'token 总量 = 四桶之和');

// ── 3. 未知模型兜底 ─────────────────────────────────────────────────────
const unknown = ratesAt('some-future-model', mon('10:00'), DEFAULT_PRICE_TABLE);
assert(unknown.estimated === true, '未知模型标记 estimated');
assert(near(unknown.cacheMiss, 2), '未知模型按 flash 兜底（高峰期 1×2）');
const tbl = resolvePriceTable({ models: { 'my-model': { label: '自定义', off: { cacheHit: 0.5, cacheMiss: 3, output: 9 } } } });
assert(tbl.models['my-model'].off.cacheWrite === 3, '自定义模型未给 cacheWrite 时跟随 cacheMiss');
assert(tbl.models['deepseek-flash'].off.cacheMiss === 1, '自定义覆盖不影响内置模型');

// ── 4~8. 账本折叠语义 ───────────────────────────────────────────────────
const usage = (inputTokens, outputTokens, cacheReadTokens = 0, extra = {}) =>
  ({ inputTokens, outputTokens, cacheReadTokens, ...extra });
// ⚠️ `time` 必须显式给：账本对**没有时间戳**的采样会回退到 `now()`，
// 而 `now()` 落在高峰时段（周一至周五 9:00-12:00、14:00-18:00）时单价是 2 倍
// ⇒ 这个测试会随"跑测试的时刻"时红时绿（实测：周一 17:29 会失败，12:00-16:00 通过）。
// 这里统一钉到下面的 `at`（周一 20:00，空闲档），让期望值与任何跑测试的时刻无关。
const at = mon('20:00');
const evMsg = (seq, turn, step, u) => ({ seq, time: at, type: 'assistant/message', data: { turn, step, usage: u } });
const evRetry = (seq, turn, step, retry) => ({ seq, time: at, type: 'llm/retry-started', data: { turn, step, retry } });

let ledger = freshLedger({ resolveKey: (sid) => (sid === 's1' ? 'group:100' : undefined) });

// 流式采样 → 最终结算应覆盖，而不是累加
ledger.ingestEvent({ sessionId: 's1', event: { seq: 10, time: at, type: 'assistant/attempt', data: { turn: 1, step: 1, stream: [{ usage: usage(1000, 50, 0) }] } } });
ledger.ingestEvent({ sessionId: 's1', event: evMsg(11, 1, 1, usage(1200, 80, 4000)) });
let conv = ledger.conversation('group:100');
assert(conv.turns.length === 1, '同一 (turn, step) 只有一行逐轮明细（流式被结算覆盖）');
assert(conv.turns[0].buckets.cacheMiss === 1200 && conv.turns[0].buckets.output === 80,
  '覆盖语义：保留最终结算值 1200/80');
assert(conv.turns[0].steps === 1, 'steps 计为该回合的采样条数（1）');

// 同回合第二个 step 累加
ledger.ingestEvent({ sessionId: 's1', event: evMsg(12, 1, 2, usage(300, 20, 100)) });
conv = ledger.conversation('group:100');
assert(conv.turns[0].steps === 2, '同回合第 2 个 step 计入同一行');
assert(conv.turns[0].buckets.cacheMiss === 1500 && conv.turns[0].buckets.output === 100, '同回合跨 step 累加');
assert(conv.turns.length === 1, '两个 step 仍是同一轮对话');

// 重连重放：同 seq 同内容不得翻倍
const before = ledger.recent(50).length;
ledger.ingestEvent({ sessionId: 's1', event: evMsg(11, 1, 1, usage(1200, 80, 4000)) });
ledger.ingestEvent({ sessionId: 's1', event: evMsg(12, 1, 2, usage(300, 20, 100)) });
assert(ledger.recent(50).length === before, '重连重放同样的事件不新增采样（幂等）');
conv = ledger.conversation('group:100');
assert(conv.turns[0].buckets.cacheMiss === 1500, '重放后用量不翻倍');

// 旧快照不得覆盖新数据：seq 更旧、以及 seq 相等但内容不同，都必须被拒绝
ledger.ingestEvent({ sessionId: 's1', event: evMsg(5, 1, 1, usage(1, 1, 0)) });
conv = ledger.conversation('group:100');
assert(conv.turns[0].buckets.cacheMiss === 1500, 'seq 更旧的采样被拒绝（不回退）');
ledger.ingestEvent({ sessionId: 's1', event: evMsg(11, 1, 1, usage(1, 1, 0)) });
conv = ledger.conversation('group:100');
assert(conv.turns[0].buckets.cacheMiss === 1500, 'seq 相等但内容不同的采样被拒绝（只信严格更新的 seq）');

// 重试轴：同一步骤的第二次请求另算
ledger.ingestEvent({ sessionId: 's1', event: evMsg(20, 2, 1, usage(500, 10, 0)) });
ledger.ingestEvent({ sessionId: 's1', event: evRetry(21, 2, 1, 1) });
ledger.ingestEvent({ sessionId: 's1', event: evMsg(22, 2, 1, usage(600, 12, 0)) });
conv = ledger.conversation('group:100');
const t2 = conv.turns.find((r) => r.turn === 2);
assert(t2.buckets.cacheMiss === 1100 && t2.buckets.output === 22, 'llm/retry-started 之后同一 step 的第二次请求另算一次');
assert(t2.attempts === 1, '重试次数被记录');

// 基线：权威总量 = 基线 + 基线之后的增量
ledger = freshLedger({ resolveKey: () => 'group:100' });
ledger.ingestBaseline({ sessionId: 's1', projection: { asOfSeq: 100, values: { tokenUsage: { uncachedInputTokens: 5000, outputTokens: 500, cacheReadTokens: 50000, cacheWriteTokens: 0 } } }, at: mon('20:00'), model: 'deepseek-flash' });
// seq <= 100 的采样属于基线范围，只进逐轮明细、不再计入总量
ledger.ingestEvent({ sessionId: 's1', event: evMsg(80, 1, 1, usage(5000, 500, 50000)) });
// seq > 100 的采样是增量
ledger.ingestEvent({ sessionId: 's1', event: evMsg(120, 2, 1, usage(1000, 100, 0)) });
let sum = ledger.summary();
let c = sum.conversations.find((x) => x.key === 'group:100');
assert(c.buckets.cacheMiss === 6000, '权威总量 = 基线 5000 + 增量 1000');
assert(c.buckets.cacheHit === 50000, '基线命中量计入总量');
assert(c.buckets.output === 600, '基线输出计入总量');
const expectCost = (5000 / 1e6) * 1 + (50000 / 1e6) * 0.02 + (500 / 1e6) * 4 + (1000 / 1e6) * 1 + (100 / 1e6) * 4;
assert(near(c.cost, expectCost, 1e-9), `花费 = 基线 + 增量，实得 ${c.cost.toFixed(8)} 期望 ${expectCost.toFixed(8)}`);
assert(c.turns === 2, '基线范围内的回合仍出现在逐轮明细里（共 2 轮）');
assert(near(c.unattributedCost, Math.max(0, c.cost - c.attributedCost), 1e-9), '未逐轮归属差额自洽');
assert(near(sum.totals.cost, c.cost, 1e-9), '全局合计 = 各会话之和');
assert(sum.totals.cacheHitRate > 0.85, `缓存命中率按输入桶计算（${(sum.totals.cacheHitRate * 100).toFixed(1)}%）`);

// 峰谷混算：同一会话内高峰与空闲的采样各按各的档位
ledger = freshLedger({ resolveKey: () => 'group:100' });
ledger.ingestEvent({ sessionId: 's1', event: evMsg(10, 1, 1, usage(1e6, 1e6, 0)), at: mon('10:00') }); // 高峰：1 + 4 → ×2
ledger.ingestEvent({ sessionId: 's1', event: evMsg(20, 2, 1, usage(1e6, 1e6, 0)), at: mon('20:00') }); // 空闲：1 + 4
c = ledger.summary().conversations[0];
assert(near(c.cost, (1 + 4) * 2 + (1 + 4)), `峰谷分时计价：高峰轮 ¥10 + 空闲轮 ¥5 = ¥15（实得 ${c.cost}）`);
assert(near(c.byTier.peak, 10) && near(c.byTier.off, 5), '高峰期/空闲期花费分开统计');

// ── 9. 半行容错 ─────────────────────────────────────────────────────────
fs.appendFileSync(ledgerFile, '{"k":"turn","sid":"s1","turn":9,"ste', 'utf8');
ledger = createTokenLedger({ file: ledgerFile, priceTable: DEFAULT_PRICE_TABLE, resolveKey: () => 'group:100' });
assert(ledger.stats().droppedLines === 1, '进程中断留下的半行被跳过而不是让账本读不出来');
assert(ledger.summary().conversations.length === 1, '半行之后仍能读出既有数据');

// ── 10. 压缩与淘汰 ──────────────────────────────────────────────────────
// 逐轮明细超过上限时必须真的淘汰（否则每次采样都会整文件重写），
// 但**累计总量必须精确**——即使这个会话没有投影基线。
ledger = freshLedger({ resolveKey: () => 'group:100', maxLines: 20 });
for (let i = 0; i < 30; i += 1) {
  ledger.ingestEvent({ sessionId: 's1', event: evMsg(1000 + i, i + 1, 1, usage(10, 1, 0)), at: mon('20:00') });
}
const stats = ledger.stats();
assert(stats.samples <= 20, `逐轮明细被压到上限内（实得 ${stats.samples}）`);
assert(stats.journalLines <= 40, `压缩后磁盘行数受控（实得 ${stats.journalLines}）`);
const afterEvict = ledger.summary().totals;
const expectEvictCost = 30 * ((10 / 1e6) * 1 + (1 / 1e6) * 4);
assert(afterEvict.buckets.cacheMiss === 300, `淘汰后累计未命中输入仍为 30×10=300（实得 ${afterEvict.buckets.cacheMiss}）`);
assert(afterEvict.buckets.output === 30, `淘汰后累计输出仍为 30（实得 ${afterEvict.buckets.output}）`);
assert(near(afterEvict.cost, expectEvictCost, 1e-9), `淘汰后累计花费不变（实得 ${afterEvict.cost.toFixed(8)} 期望 ${expectEvictCost.toFixed(8)}）`);
assert(afterEvict.unattributedCost > 0, '被淘汰的回合归入「未逐轮归属」而不是凭空消失');
const reloaded = createTokenLedger({ file: ledgerFile, priceTable: DEFAULT_PRICE_TABLE, resolveKey: () => 'group:100' });
assert(reloaded.stats().samples === stats.samples, '淘汰后重新载入不丢采样');
assert(near(reloaded.summary().totals.cost, afterEvict.cost, 1e-9), '淘汰结果的累计花费可跨重启复现');

// ── 10b. 读取路径是单遍索引：总量不随采样数二次膨胀 ─────────────────────
ledger = freshLedger({ resolveKey: () => 'group:100', maxLines: 5000 });
for (let turn = 1; turn <= 40; turn += 1) {
  for (let step = 1; step <= 5; step += 1) {
    ledger.ingestEvent({ sessionId: 's1', event: evMsg(turn * 100 + step, turn, step, usage(100, 10, 0)), at: mon('20:00') });
  }
}
const multi = ledger.summary();
assert(multi.conversations.length === 1 && multi.conversations[0].turns === 40,
  `40 轮 × 5 步聚合成 40 行逐轮明细（实得 ${multi.conversations[0]?.turns}）`);
assert(multi.totals.steps === 200, `步数统计正确（实得 ${multi.totals.steps}）`);
assert(multi.totals.buckets.cacheMiss === 40 * 5 * 100, '多轮多步累计正确');
const detail = ledger.conversation('group:100');
assert(detail.turns.length === 40 && detail.turns[0].turn === 40, '逐轮明细按回合倒序返回');

// ── 11. 走势分桶（series） ───────────────────────────────────────────────
// 三条不能错的性质：空桶补零（否则图会撒谎）、桶的峰谷档位、图与数字自洽。
ledger = freshLedger({ resolveKey: () => 'group:100' });
const sBase = Date.parse('2026-03-02T09:00:00+08:00'); // 周一 09:00 = 高峰窗口起点
const sAt = sBase + 6 * 3600_000;                      // 观察时刻
const emitAt = (ms, turn, step, u) => ledger.ingestEvent({
  sessionId: 's1',
  event: { seq: turn * 100 + step, time: ms, type: 'assistant/message', data: { turn, step, usage: u } },
  at: ms
});
// 09:30、09:45（高峰）各一笔；13:00（午休空闲）一笔；中间留出 3 小时空档
const peak1 = sBase + 30 * 60_000;
const peak2 = sBase + 45 * 60_000;
const off1 = sBase + 4 * 3600_000;
emitAt(peak1, 1, 1, usage(1000, 100, 0));
emitAt(peak2, 1, 2, usage(1000, 100, 0));
emitAt(off1, 2, 1, usage(2000, 200, 0));

const ser = ledger.series({ hours: 6, at: sAt });
assert(ser.ok === true && Array.isArray(ser.buckets), 'series 返回桶数组');
assert(ser.bucketMs > 0 && ser.buckets.length > 0, `桶宽与桶数有效（${ser.bucketMs}ms × ${ser.buckets.length}）`);
assert(ser.buckets.length <= 48, `桶数不超过上限（实得 ${ser.buckets.length}）`);
assert(ser.buckets.every((b) => b.t % ser.bucketMs === 0), '桶边界对齐到桶宽整数倍（刷新之间不漂移）');
// 窗口按桶对齐：覆盖最近 hours 小时，起止最多各差一个桶（否则刷新时整条图会抖）
assert(ser.from % ser.bucketMs === 0 && ser.to % ser.bucketMs === 0, '窗口起止也对齐到桶边界');
assert(ser.to - ser.from >= 6 * 3600_000 && ser.to - ser.from < 6 * 3600_000 + ser.bucketMs,
  `窗口长度≈6 小时（实得 ${((ser.to - ser.from) / 3600_000).toFixed(2)}h）`);
assert(ser.buckets.filter((b) => b.cost === 0).length >= 3, '没有调用的时段被补成 0 值桶（不会在图上凭空消失）');
assert(ser.countedSamples === 3, `三笔采样全部落入窗口（实得 ${ser.countedSamples}）`);

// 峰谷档位：09:30/09:45 与 13:00 分别落在高峰与空闲
const tierAt = (ms) => ser.buckets.find((b) => ms >= b.t && ms < b.t + ser.bucketMs)?.tier;
assert(tierAt(peak1) === 'peak', '09:30（周一高峰）的桶标为 peak');
assert(tierAt(off1) === 'off', '13:00（午休空闲）的桶标为 off');
assert(ser.buckets.some((b) => b.tier === 'peak') && ser.buckets.some((b) => b.tier === 'off'),
  '空桶也有档位（图上能看出"这段时间本来就是 2 倍价"）');

// 合计：每笔按自己时刻的峰谷计价（高峰 2 倍）
const expectWindow = 2 * ((1000 / 1e6) * 2 + (100 / 1e6) * 8) + ((2000 / 1e6) * 1 + (200 / 1e6) * 4);
assert(near(ser.totals.cost, expectWindow, 1e-9),
  `窗口合计按各桶自身时刻的峰谷计价（实得 ${ser.totals.cost.toFixed(6)} 期望 ${expectWindow.toFixed(6)}）`);
assert(ser.totals.steps === 3 && ser.totals.turns === 2, `步数 3 / 轮次 2（实得 ${ser.totals.steps}/${ser.totals.turns}）`);
assert(ser.buckets.some((b) => b.t === peak1 - (peak1 % ser.bucketMs) || b.tier === 'peak'), '高峰桶确实存在');
assert(ser.busiest && tierAt(ser.busiest.t) === 'peak', '最贵的一格是高峰那一格');
assert(near(ser.buckets.reduce((s, b) => s + b.cost, 0), ser.totals.cost, 1e-12),
  '各桶花费之和 = 窗口合计（图与数字自洽）');
assert(near(ser.buckets.reduce((s, b) => s + b.tokens, 0), ser.totals.tokens, 1e-9), 'token 同样自洽');
assert(ser.offChartCost >= 0, '给出"时间轴之外"的花费，避免图合计 ≠ 总花费引起误解');

// 窗口大小决定桶宽；窗口外的采样不计入
const wide = ledger.series({ hours: 24 * 30, at: sAt, maxBuckets: 48 });
assert(wide.bucketMs > ser.bucketMs, `更大的窗口用更粗的桶（${ser.bucketMs} → ${wide.bucketMs}）`);
assert(wide.buckets.length <= 48, '放大窗口后桶数仍受上限约束');
const emptyWindow = ledger.series({ hours: 1, at: sBase - 60 * 60 * 1000 });
assert(emptyWindow.countedSamples === 0, '采样发生在窗口之后时不计入');
assert(emptyWindow.buckets.every((b) => b.cost === 0), '窗口内无用量时全为 0 桶');

// ── reset ───────────────────────────────────────────────────────────────
ledger.reset();
assert(ledger.summary().conversations.length === 0, 'reset 清空内存态');
assert(fs.readFileSync(ledgerFile, 'utf8') === '', 'reset 清空磁盘日志');

// ── usageOfEvent ────────────────────────────────────────────────────────
assert(usageOfEvent({ type: 'assistant/message', data: { usage: { inputTokens: 1 } } })?.inputTokens === 1, 'usageOfEvent 优先取 data.usage');
assert(usageFromStream([{ usage: { inputTokens: 7 } }, { text: 'x' }])?.inputTokens === 7, 'usageFromStream 从流尾部找 usage');
assert(usageOfEvent({ type: 'tool/call', data: {} }) === undefined, '非 assistant 事件不产生 usage');

// ── Google 官方价目表（USD，24 小时统一价，思考程度无关）─────────────────
const gTable = resolvePriceTable(null, GOOGLE_OFFICIAL_PRICE_TABLE);
assert(gTable.currency === 'USD' && gTable.symbol === '$', 'Google 价目表币种为 USD / $');
assert(gTable.version === '2026-12-06', `Google 价目表已更新至 2026-12-06（实得 ${gTable.version}）`);
assert(gTable.peakMultiplier === 1 && gTable.peakWindows.length === 0, 'Google 价目表全天统一单价（无峰谷倍乘）');
const gBaseNow = ratesAt(undefined, mon('10:00'), gTable);
assert(gBaseNow.estimated === false, '未指定模型时 nowTier 直接取基准 fallbackModel，不应误标 estimated=true');

// 同模型不同思考程度 + Orchestrator 路由名统一同价
const gNeonPeak = ratesAt('gemini-4-neon-high', mon('10:00'), gTable);
const gNeonOff = ratesAt('gemini-4-neon-low', mon('22:00'), gTable);
const gNeonXhigh = ratesAt('gemini-4-neon-xhigh', mon('10:00'), gTable);
const gNeonOrch = ratesAt('gemini-pro-orchestrator-neon', mon('10:00'), gTable);
assert(gNeonPeak.tierLabel === '统一价' && gNeonOff.tierLabel === '统一价', 'ratesAt 对统一价目表返回 tierLabel=统一价');
assert(gNeonPeak.estimated === false && gNeonOff.estimated === false && gNeonXhigh.estimated === false && gNeonOrch.estimated === false,
  'Neon 各思考程度与 Orchestrator 路由均精确命中基础模型（estimated=false）');
assert(gNeonPeak.cacheHit === 0.15 && gNeonPeak.cacheMiss === 3 && gNeonPeak.output === 15, 'gemini-4-neon 单价为 $0.15/$3/$15');
assert(
  gNeonPeak.output === gNeonOff.output
  && gNeonPeak.cacheMiss === gNeonXhigh.cacheMiss
  && gNeonPeak.output === gNeonOrch.output,
  'Neon 不同思考程度与 Orchestrator 单价完全一致'
);

// Carbon & Argon 自 2026-12-01 起执行正价 $0.20 / $4.00 / $20.00
const gCarbonMed = ratesAt('gemini-4-carbon-medium', mon('10:00'), gTable);
const gCarbonOrch = ratesAt('gemini-pro-orchestrator', mon('10:00'), gTable);
const gArgonHigh = ratesAt('gemini-4-argon-high', mon('10:00'), gTable);
assert(
  gCarbonMed.estimated === false && gCarbonOrch.estimated === false && gArgonHigh.estimated === false
  && gCarbonMed.cacheHit === 0.2 && gCarbonMed.cacheMiss === 4 && gCarbonMed.output === 20
  && gCarbonOrch.output === 20 && gArgonHigh.output === 20,
  'Carbon / Argon（含 Orchestrator）已更新为 2026-12-01 后正价 $0.20/$4/$20'
);

// Hydrogen & 3.6 Flash & Claude Haiku 5.5 & GPT-OSS 思考程度无关校验
const gHydLow = ratesAt('gemini-4-hydrogen-low', mon('10:00'), gTable);
const gHydXhigh = ratesAt('gemini-4-hydrogen-xhigh', mon('10:00'), gTable);
assert(gHydLow.estimated === false && gHydLow.cacheHit === 0.075 && gHydLow.cacheMiss === 1.5 && gHydLow.output === 7.5 && gHydLow.output === gHydXhigh.output,
  'gemini-4-hydrogen 全思考档位统一 $0.075/$1.5/$7.5');
const g36Flash = ratesAt('gemini-3.6-flash-medium', mon('10:00'), gTable);
assert(g36Flash.estimated === false && g36Flash.cacheHit === 0.075 && g36Flash.cacheMiss === 0.75 && g36Flash.output === 3.75,
  'gemini-3.6-flash 命中优惠价 $0.075/$0.75/$3.75');
const gHaiku = ratesAt('claude-haiku-5-5-low', mon('10:00'), gTable);
assert(gHaiku.estimated === false && gHaiku.cacheHit === 0.01 && gHaiku.cacheMiss === 0.1 && gHaiku.cacheWrite === 0.125 && gHaiku.output === 0.5,
  'claude-haiku-5-5 命中标准价 $0.01/$0.1/$0.125/$0.5');
const gGptOss = ratesAt('gpt-oss-120b-high', mon('10:00'), gTable);
assert(gGptOss.estimated === false && gGptOss.cacheMiss === 0.15 && gGptOss.output === 0.6,
  'gpt-oss-120b 剥离思考后缀后精确命中 $0.075/$0.15/$0.6');

const gSample = priceUsage({ cacheHit: 1e6, cacheMiss: 1e6, cacheWrite: 0, output: 1e6 }, {
  model: 'gemini-4-neon-high',
  at: mon('10:00'),
  table: gTable
});
assert(near(gSample.cost.total, 0.15 + 3 + 15, 1e-12), `gemini-4-neon-high 1M+1M+1M 总价 = $18.15（实得 $${gSample.cost.total}）`);
const gClaude = priceUsage({ cacheHit: 1e6, cacheMiss: 1e6, cacheWrite: 1e6, output: 1e6 }, {
  model: 'claude-opus-5-5-high',
  at: mon('10:00'),
  table: gTable
});
assert(near(gClaude.cost.total, 0.2 + 4 + 5 + 20, 1e-12), `claude-opus-5-5-high cacheWrite 单独计费 $5（实得 $${gClaude.cost.total}）`);
const gLedger = createTokenLedger({
  file: path.join(tmpDir, 'google-ledger.jsonl'),
  priceTable: gTable,
  resolveKey: () => 'group:100001'
});
gLedger.ingestEvent({
  sessionId: 'sg1',
  at: mon('10:00'),
  model: 'gemini-4-neon-high',
  event: { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6 } } }
});
const gSum = gLedger.summary();
assert(gSum.symbol === '$' && gSum.priceTable.currency === 'USD' && gSum.priceTable.fallbackModel === 'gemini-4-neon',
  '账本 summary() 正确透传 Google USD 价目表与 fallbackModel');
assert(near(gSum.totals.cost, 18.15, 1e-12), `Google 账本累计花费 = $18.15（实得 $${gSum.totals.cost}）`);

// ── 12. Embedding 价目表 + 独立思考 Token 计价 + 防重复计费 ────────────────
const gEmb = ratesAt('text-embedding-3-small', mon('10:00'), gTable);
assert(gEmb.estimated === false && near(gEmb.cacheMiss, 0.02) && gEmb.output === 0, 'Embedding 模型 text-embedding-3-small 精确命中 USD 价目表');
const cEmb = ratesAt('gemini-embedding-001', mon('10:00'), DEFAULT_PRICE_TABLE);
assert(cEmb.estimated === false && near(cEmb.cacheMiss, 1.09) && cEmb.output === 0, 'Embedding 模型 gemini-embedding-001 精确命中 CNY 价目表（不按高峰翻倍）');

// Gemini / agy-cli 拆报 thinking_tokens：outputTokens 保持原值，但计费输出桶合并思考 token
const agyDisjoint = normalizeAgyUsage({
  input_tokens: 1200,
  cache_read_tokens: 800,
  output_tokens: 45,
  thinking_tokens: 30,
  total_tokens: 1275,
}, 'gemini-4-neon-high');
assert(agyDisjoint.outputTokens === 45 && agyDisjoint.reasoningTokens === 30 && agyDisjoint.reasoningIncludedInOutput === false,
  'agy-cli 拆报 thinking_tokens 时保留展示字段并标定 reasoningIncludedInOutput=false');
const agyDisjointBuckets = normalizeUsage(agyDisjoint);
assert(agyDisjointBuckets.cacheMiss === 400 && agyDisjointBuckets.cacheHit === 800 && agyDisjointBuckets.output === 75 && agyDisjointBuckets.reasoning === 30,
  'normalizeUsage 将独立思考 token 并入计费输出桶（45+30=75）且保留 reasoning=30');
assert(totalTokensOf(agyDisjointBuckets) === 1275, '含独立思考 token 的 totalTokensOf 精确等于 1275');

// OpenAI completion_tokens 已含 reasoning_tokens：绝不重复计费
const oaInclusive = normalizeAgyUsage({
  prompt_tokens: 180,
  completion_tokens: 24,
  prompt_tokens_details: { cached_tokens: 100 },
  completion_tokens_details: { reasoning_tokens: 10 },
  total_tokens: 204,
  reasoningIncludedInOutput: true,
}, 'gpt-4o');
const oaBuckets = normalizeUsage(oaInclusive);
assert(oaBuckets.cacheMiss === 80 && oaBuckets.cacheHit === 100 && oaBuckets.output === 24 && oaBuckets.reasoning === 10,
  'OpenAI 已含 reasoning_tokens 的输出不重复叠加（output 保持 24）');

// 落盘重载不二次累加思考 token
const thinkLedgerFile = path.join(tmpDir, 'think-ledger.jsonl');
const thinkLedger = createTokenLedger({ file: thinkLedgerFile, priceTable: gTable, resolveKey: () => 'private:1' });
thinkLedger.ingestEvent({
  sessionId: 'st1',
  at: mon('10:00'),
  model: 'gemini-2.5-pro',
  event: { seq: 1, time: mon('10:00'), type: 'assistant/message', data: { turn: 1, step: 1, usage: agyDisjoint } },
});
const thinkLedgerReloaded = createTokenLedger({ file: thinkLedgerFile, priceTable: gTable, resolveKey: () => 'private:1' });
assert(thinkLedgerReloaded.summary().totals.buckets.output === 75, '含思考 token 落盘重载后保持 75（不重复叠加）');

// ── 13. 后台直连记账（semanticAux / 小游戏 / 远程派活）统一归并 + 模块拆解 + 淘汰保留 ──
const bgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-bg-billing-'));
const bgRuntimeDb = createRuntimeDb({ stateDir: bgDir });
const bgLedgerFile = path.join(bgDir, 'token-usage.jsonl');
const lifecycle = createTokenAndModeLifecycle({
  STATE_DIR: bgDir,
  TOKEN_USAGE_FILE: bgLedgerFile,
  TURN_BUSY_LEASE_MS: 60000,
  RESTORED_TURN_GRACE_MS: 5000,
  DSH_CONTROL_TIMEOUT_MS: 5000,
  getCfg: () => ({ agy: { model: 'gemini-4-neon-medium' }, dsh: { model: 'deepseek-flash' } }),
  getState: () => ({ sessions: {}, sessionPolicies: {} }),
  getApi: () => ({ getLiveStatus: () => ({ defaultModel: 'gemini-4-neon-medium' }) }),
  getIsAgyBackend: () => true,
  reverse: new Map([['sess-main', 'qq:private:10001']]),
  learnerSessions: new Set(),
  getSlangLearnerSessionId: () => '',
  runtimeDb: bgRuntimeDb,
  collectors: new Map(),
  v2TurnStartAt: new Map(),
  turnLeaseNoted: new Map(),
  toolCallNames: new Map(),
  pendingWakeKeys: new Set(),
  pendingWakeLeaseTimers: new Map(),
  getModelAppliedSessions: () => new Set(),
  sendToolSucceededSessions: new Set(),
  pendingSendToolCalls: new Map(),
  getLastSendFailed: () => new Map(),
  activeWaits: new Map(),
  slangSubmitTimes: new Map(),
  feedbackTimes: new Map(),
  turnNoticeTimes: new Map(),
  wakeConfigMissCount: new Map(),
  wakeConfigUpdatedKeys: new Set(),
  markReadCalledKeys: new Set(),
  getPending: () => new Map(),
  slangWindows: new Map(),
  getQqEntityIds: () => ({ groups: new Set(), friends: new Set() }),
  getWechatEntityIds: () => ({ groups: new Set(), friends: new Set() }),
  getSocial: () => ({}),
  getSocialV2: () => ({ conversations: new Map() }),
  getDshReady: () => true,
  setDshReady: () => {},
  getCurrentMode: () => 'reserved2',
  setCurrentMode: () => {},
  setModeKnown: () => {},
  getClosedAgentPreset: () => '',
  setClosedAgentPreset: () => {},
  getDshPresetIds: () => [],
  setDshPresetIds: () => {},
  getDshDefaultPreset: () => '',
  setDshDefaultPreset: () => {},
  settingFromDshNamespace: () => undefined,
  normalizeModeInput: () => null,
  normalizeOwnerQQ: (v) => v,
  isOwnerQqSessionKey: () => false,
  allowed: () => true,
  readJsonSafe: () => null,
  withTimeout: (p) => p,
  forgetDeliveryCursor: () => {},
  cancelPendingEntry: async () => {},
  clearSocialV2Timers: () => {},
  cancelSocialTimers: () => {},
  rememberAgentToken: () => {},
  saveState: () => {},
  saveSocialV2State: () => {},
  sendToQQ: async () => {},
  deliverPrompt: async () => ({ ok: true }),
  setupSleepTimerV2: () => {},
  syncProactiveTimersV2: () => {},
  triggerOwnerStartupProactiveCheckV2: () => {},
  maybeQueueSlangExtraction: () => {},
  cleanupSocialForModeChange: () => {},
  clearAllSocialV2Timers: () => {},
  drainAllPromptQueues: () => {},
  replayDeferredDeliveries: async () => {},
  onForgetConversation: () => {},
  stopSessionWorkFn: async () => {},
  log: () => {},
});

// 主会话 + 重复 seq 幂等验证（runtimeDb 不应重复累加）
const tNow = Date.now();
const mainEv = {
  seq: 1,
  time: tNow,
  type: 'assistant/message',
  data: {
    turn: 1,
    step: 1,
    model: 'gemini-4-neon-medium',
    usage: { inputTokens: 1000, cacheReadTokens: 4000, cacheWriteTokens: 500, outputTokens: 200 },
  },
};
lifecycle.recordSessionUsage('sess-main', mainEv);
lifecycle.recordSessionUsage('sess-main', mainEv); // 重复 seq 必须被幂等拦截

// 3 条漏计链路统一通过 recordDirectUsage 入账
lifecycle.recordDirectUsage({
  module: 'world_end_distill',
  model: 'gemini-4-neon-high',
  provider: 'antigravity',
  at: tNow,
  usage: { input_tokens: 2000, cache_read_tokens: 0, output_tokens: 300, total_tokens: 2300 },
});
lifecycle.recordDirectUsage({
  module: 'game_center',
  model: 'gemini-4-neon-medium',
  provider: 'antigravity',
  at: tNow,
  usage: { input_tokens: 1500, cache_read_tokens: 1000, output_tokens: 100, total_tokens: 2600 },
});
lifecycle.recordDirectUsage({
  module: 'remote_task',
  model: 'gemini-4-carbon-high',
  provider: 'antigravity',
  at: tNow,
  usage: { input_tokens: 5000, cache_read_tokens: 2000, output_tokens: 800, total_tokens: 7800 },
});

const bgSum = lifecycle.tokenLedger.summary();
const bgConv = bgSum.conversations.find((x) => x.key === BACKGROUND_BILLING_SESSION_KEY);
const mainConv = bgSum.conversations.find((x) => x.key === 'qq:private:10001');
assert(Boolean(bgConv) && bgConv.turns === 3, `三条后台链路合并为单一会话 ${BACKGROUND_BILLING_SESSION_KEY} 且计 3 轮（实得 ${bgConv?.turns}）`);
assert(Boolean(mainConv) && mainConv.turns === 1, '主会话重复 seq 幂等过滤后仅计 1 轮');

const bd = lifecycle.tokenLedger.backgroundBreakdown();
assert(bd.totalCalls === 3 && bd.modules.length === 3, `后台模块拆解含 3 个独立模块（实得 ${bd.modules.length}）`);
assert(bd.modules[0].id === 'remote_task' && bd.modules[0].label === BACKGROUND_MODULE_LABELS.remote_task, '后台模块拆解按 Token 倒序排列（remote_task 排第一）');
assert(bd.shareOfAllTokens > 0 && bd.shareOfAllCost > 0, '后台模块拆解正确计算占全账本 Token/花费比例');

const dailyBill = bgRuntimeDb.queryDailyBill({ days: 7 });
assert(dailyBill.totals.turns === 4, `runtimeDb 按日账单总轮数 = 主 1 + 后台 3 = 4（重复事件未翻倍，实得 ${dailyBill.totals.turns}）`);
assert(dailyBill.totals.cacheWriteTokens === 500, `runtimeDb 按日账单正确汇总 cacheWriteTokens=500（实得 ${dailyBill.totals.cacheWriteTokens}）`);
assert(dailyBill.bySession.some((s) => s.sessionKey === BACKGROUND_BILLING_SESSION_KEY && s.turns === 3), 'runtimeDb bySession 含合并后的 internal:后台蒸馏与辅助');

// semanticAux onUsage 回调实测（OpenAI chat + embedding + antigravityChatFn 透传 usageModule）
const auxEvents = [];
const auxClient = createSemanticAuxClient({
  getConfig: () => ({
    enabled: true,
    backend: 'openai-compatible',
    openaiBaseUrl: 'https://api.example.com/v1',
    openaiApiKey: 'test-key',
    openaiChatModel: 'gpt-4o-mini',
    embeddingEnabled: true,
    embeddingBackend: 'openai-compatible',
    embeddingBaseUrl: 'https://api.example.com/v1',
    embeddingModel: 'text-embedding-3-small',
  }),
  fetchImpl: async (url) => {
    const isEmbed = String(url).includes('/embeddings');
    const body = isEmbed
      ? { model: 'text-embedding-3-small', data: [{ embedding: [0.5, 0.5] }], usage: { prompt_tokens: 42, total_tokens: 42 } }
      : { model: 'gpt-4o-mini', choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 300, completion_tokens: 50, total_tokens: 350 } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  },
  onUsage: (ev) => auxEvents.push(ev),
});
await auxClient.chatJson({ systemPrompt: 'sys', userPrompt: 'usr', usageModule: 'world_end_distill' });
await auxClient.embedText('测试向量计费');
assert(auxEvents.length === 2 && auxEvents[0].module === 'world_end_distill' && auxEvents[0].usage.prompt_tokens === 300, 'semanticAux.chatJson 精确触发 onUsage 并保留 module=world_end_distill');
assert(auxEvents[1].module === 'embedding' && auxEvents[1].usage.input_tokens === 42, 'semanticAux.embedText 远程向量调用精确触发 onUsage');

// PromptAudit 新增模块标签校验
const pAudit = createPromptAuditStore();
pAudit.record({
  key: 'qq:private:10001',
  reason: 'private',
  sections: {
    role: '角色设定',
    sqliteMemory: '长期记忆',
    worldEnd: '【世界的尽头】主人伴侣档案',
    loreAndStyle: '【世界书】设定',
    toolsAndMedia: '【语音指南】日语配置',
    snapshot: '{"messages":[]}',
    systemGuide: '规则',
  },
});
const pRep = pAudit.getReport();
assert(pRep.averageBreakdown.length === Object.keys(PROMPT_AUDIT_LABELS).length, 'prompt-audit 输出全部 11 个模块组成项');
assert(pRep.averageBreakdown.some((x) => x.id === 'worldEnd' && x.avgTokens > 0), 'prompt-audit 已纳入「世界的尽头与伴侣档案」模块');
assert(pRep.averageBreakdown.some((x) => x.id === 'loreAndStyle' && x.avgTokens > 0), 'prompt-audit 已纳入「世界书与分群画风」模块');
assert(pRep.averageBreakdown.some((x) => x.id === 'toolsAndMedia' && x.avgTokens > 0), 'prompt-audit 已纳入「语音与媒体工具指南」模块');

bgRuntimeDb.close();
try { fs.rmSync(bgDir, { recursive: true, force: true }); } catch {}

// ── 收尾 ────────────────────────────────────────────────────────────────
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

if (failed) {
  console.error('\n❌ token 账本测试失败');
  process.exit(1);
}
console.log('\n🎉 token 账本 / 价目表测试通过');
