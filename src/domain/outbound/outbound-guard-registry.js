/**
 * L2 出站发送守卫注册表 (src/domain/outbound/outbound-guard-registry.js)
 *
 * 零向上依赖的被动钩子容器：
 * - 供 BurstAndV2Sender (L4) 只读评估出站品控与主动回合检测；
 * - 供 AutonomySystemV3 (L9) 启动后单向注册 `beforeSendGuard` 与 `proactiveTurnChecker`，
 *   彻底斩断 `BurstAndV2Sender -> AutonomySystemV3` 的前向闭包依赖。
 */

export function createOutboundGuardRegistry({ log = () => {} } = {}) {
  /** @type {Array<{ id: string, priority: number, judge: Function }>} */
  const sendGuards = [];
  /** @type {Array<{ id: string, check: Function }>} */
  const proactiveCheckers = [];

  function registerBeforeSendGuard(id, judgeFn, { priority = 100 } = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId || typeof judgeFn !== 'function') {
      throw new TypeError('registerBeforeSendGuard requires (id, judgeFn)');
    }
    const idx = sendGuards.findIndex((g) => g.id === cleanId);
    const entry = { id: cleanId, priority: Number(priority) || 100, judge: judgeFn };
    if (idx >= 0) sendGuards[idx] = entry;
    else sendGuards.push(entry);
    sendGuards.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    return () => {
      const i = sendGuards.findIndex((g) => g.id === cleanId);
      if (i >= 0) sendGuards.splice(i, 1);
    };
  }

  function registerProactiveTurnChecker(id, checkFn) {
    const cleanId = String(id || '').trim();
    if (!cleanId || typeof checkFn !== 'function') {
      throw new TypeError('registerProactiveTurnChecker requires (id, checkFn)');
    }
    const idx = proactiveCheckers.findIndex((c) => c.id === cleanId);
    const entry = { id: cleanId, check: checkFn };
    if (idx >= 0) proactiveCheckers[idx] = entry;
    else proactiveCheckers.push(entry);
    return () => {
      const i = proactiveCheckers.findIndex((c) => c.id === cleanId);
      if (i >= 0) proactiveCheckers.splice(i, 1);
    };
  }

  function isProactiveTurnActive(key) {
    for (const c of proactiveCheckers) {
      try {
        if (c.check(key)) return true;
      } catch (err) {
        log(`[outbound-guard] proactiveChecker 异常 (${c.id}): ${err?.message ?? err}`);
      }
    }
    return false;
  }

  async function evaluateBeforeSend(key, text, ctx = {}) {
    let currentText = String(text ?? '');
    let rewritten = false;
    let lastGuardId = '';
    for (const g of sendGuards) {
      try {
        const res = await g.judge(key, currentText, ctx);
        if (res && res.decision === 'drop') {
          return { ...res, guardId: g.id };
        }
        if (res && res.decision === 'rewrite' && String(res.text || '').trim()) {
          currentText = String(res.text).trim();
          rewritten = true;
          lastGuardId = g.id;
        }
      } catch (err) {
        log(`[outbound-guard] beforeSendGuard 异常 (${g.id})，按放行降级: ${err?.message ?? err}`);
      }
    }
    if (rewritten) {
      return { decision: 'rewrite', text: currentText, guardId: lastGuardId, reason: 'rewritten' };
    }
    return { decision: 'pass', text: currentText, reason: 'ok' };
  }

  function stats() {
    return {
      sendGuards: sendGuards.map((g) => g.id),
      proactiveCheckers: proactiveCheckers.map((c) => c.id),
    };
  }

  return Object.freeze({
    registerBeforeSendGuard,
    registerProactiveTurnChecker,
    isProactiveTurnActive,
    evaluateBeforeSend,
    stats,
  });
}
