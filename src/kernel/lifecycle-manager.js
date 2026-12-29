/**
 * L1 统一生命周期与优雅停机管理器 (src/kernel/lifecycle-manager.js)
 *
 * 替代全仓散落的 14+ 个 globalThis.__qqCatStop* / __*Close / __*Flush* 全局钩子：
 * - 按注册顺序的逆序（或显式 priority 分级）执行停机/落盘/关闭连接
 * - 单点异常严格隔离，支持幂等防重入
 */

export function createLifecycleManager({ log = () => {} } = {}) {
  const entries = [];
  let shuttingDown = false;
  let shutdownDone = false;

  /**
   * 注册一个停机/刷盘钩子。
   * priority 越小越先执行（默认：业务子系统 10 -> 传输/进程 20 -> 持久化刷盘 30 -> 数据库关闭 40 -> 锁释放 50）
   */
  function register(name, fn, { priority = 20, flushOnly = false } = {}) {
    const cleanName = String(name || '').trim() || `hook_${entries.length + 1}`;
    if (typeof fn !== 'function') return () => {};
    const rec = { name: cleanName, fn, priority: Number(priority) || 20, flushOnly: Boolean(flushOnly), seq: entries.length };
    entries.push(rec);
    return () => {
      const idx = entries.indexOf(rec);
      if (idx >= 0) entries.splice(idx, 1);
    };
  }

  function sortedEntries(filterFn = null) {
    const list = filterFn ? entries.filter(filterFn) : [...entries];
    return list.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.seq - a.seq; // 同优先级 LIFO 逆序关闭
    });
  }

  function flushAll() {
    let okCount = 0;
    let errCount = 0;
    for (const rec of sortedEntries((e) => e.flushOnly)) {
      try {
        rec.fn();
        okCount += 1;
      } catch (err) {
        errCount += 1;
        log(`[lifecycle] 刷盘钩子异常 (${rec.name}): ${err?.message ?? err}`);
      }
    }
    return { okCount, errCount };
  }

  function shutdownSync({ reason = 'shutdown' } = {}) {
    if (shuttingDown || shutdownDone) return { skipped: true, okCount: 0, errCount: 0 };
    shuttingDown = true;
    let okCount = 0;
    let errCount = 0;
    for (const rec of sortedEntries()) {
      try {
        rec.fn(reason);
        okCount += 1;
      } catch (err) {
        errCount += 1;
        log(`[lifecycle] 停机钩子异常 (${rec.name}): ${err?.message ?? err}`);
      }
    }
    shutdownDone = true;
    return { skipped: false, okCount, errCount };
  }

  function list() {
    return sortedEntries().map((e) => ({ name: e.name, priority: e.priority, flushOnly: e.flushOnly }));
  }

  function isShuttingDown() {
    return shuttingDown;
  }

  return Object.freeze({
    register,
    flushAll,
    shutdownSync,
    list,
    isShuttingDown,
  });
}
