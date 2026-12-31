import { getSoftErrorSnapshot } from '../runtime-error-telemetry.js';
/**
 * 用量分析（Token / Prompt Audit）、环境体检 Doctor 与系统版本热更新 HTTP 路由模块 (src/routes/usage-and-system.js)
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { estimatePreToggleSavings } from '../prompt-audit.js';
import { ensureRuntimeInitialized, resolveNodeRuntimeExecutable } from '../runtime-paths.js';
import { runSystemDoctor } from '../doctor.js';
import { probeClientLsSpeedupHealth } from '../client-ls-runner.js';
import {
  checkPluginUpdate as defaultCheckPluginUpdate,
  getInstalledPluginDir as defaultGetInstalledPluginDir,
  getLocalVersionInfo as defaultGetLocalVersionInfo,
  isSafeGitBranchName,
  normalizeUpdaterConfig,
  performOnlineUpdate as defaultPerformOnlineUpdate,
  resolveUpdaterTarget,
} from '../self-updater.js';

const PROCESS_BOOT_ID = `${process.pid}-${Date.now().toString(36)}`;

/**
 * 在线热更新前静默备份用户配置、角色状态与角色卡，防止升级中断或外部覆盖导致配置丢失。
 * 保留最近 5 份快照。
 */
function backupUserDataBeforeUpdate(dataDir, log) {
  if (!dataDir) return;
  try {
    const backupsRoot = path.join(dataDir, 'state', 'update-backups');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const snapDir = path.join(backupsRoot, `backup-${stamp}-${process.pid}`);
    fs.mkdirSync(snapDir, { recursive: true });
    for (const rel of ['config.json', path.join('state', 'current-role.json'), path.join('state', 'mode.json')]) {
      const src = path.join(dataDir, rel);
      if (fs.existsSync(src)) {
        const dst = path.join(snapDir, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }
    const rolesSrcDir = path.join(dataDir, 'roles');
    if (fs.existsSync(rolesSrcDir)) {
      const rolesDstDir = path.join(snapDir, 'roles');
      fs.mkdirSync(rolesDstDir, { recursive: true });
      for (const entry of fs.readdirSync(rolesSrcDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        fs.copyFileSync(path.join(rolesSrcDir, entry.name), path.join(rolesDstDir, entry.name));
      }
    }
    const allSnaps = fs.readdirSync(backupsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('backup-'))
      .map((d) => d.name)
      .sort();
    while (allSnaps.length > 5) {
      const oldest = allSnaps.shift();
      try { fs.rmSync(path.join(backupsRoot, oldest), { recursive: true, force: true }); } catch {}
    }
    log?.(`[updater] 已在更新前自动备份用户配置与角色卡 -> ${snapDir}`);
  } catch (err) {
    log?.(`[updater] 更新前自动备份警告（已忽略，继续更新）: ${err?.message ?? err}`);
  }
}

/**
 * 创建用量账本、Prompt 构成剖析与系统热更新路由处理器。
 * @param {object} ctx
 */
export function createUsageAndSystemRoutes(ctx) {
  const {
    getCfg,
    CODE_ROOT,
    ROOT,
    readConfigObject,
    atomicWriteJson,
    tokenLedger,
    runtimeDb = null,
    sqliteMemory = null,
    elasticRollover = null,
    isOnebotConnected = null,
    promptAudit,
    runtimeMetrics,
    silenceJudge,
    getDefaultModel,
    priceTable,
    getConsoleAssetVer = null,
    getLocalVersionInfo = defaultGetLocalVersionInfo,
    getInstalledPluginDir = defaultGetInstalledPluginDir,
    checkPluginUpdate = defaultCheckPluginUpdate,
    performOnlineUpdate = defaultPerformOnlineUpdate,
    discoverClientLanguageServer,
    callClientLsRpc,
    saveState,
    saveSocialV2State,
    releaseLock,
    spawnDetached,
    appendActivity,
    log,
  } = ctx;

  return async function handleUsageAndSystemRoutes(req, _res, url, { readBody, sendJson }) {
    const cfg = getCfg();

    const buildSavingsSnapshot = (searchParams = null) => {
      const overrides = {};
      if (searchParams) {
        const dt = Number(searchParams.get('dailyTurns'));
        if (Number.isFinite(dt) && dt > 0) overrides.dailyTurns = dt;
        const sm = String(searchParams.get('silenceMode') ?? '').trim();
        if (['off', 'shadow', 'active'].includes(sm)) overrides.silenceMode = sm;
        const mct = Number(searchParams.get('maxContextTokens'));
        if (Number.isFinite(mct) && mct > 0) overrides.maxContextTokens = mct;
      }
      return estimatePreToggleSavings({
        cfg,
        auditReport: promptAudit?.getReport?.({ limit: 20 }) || null,
        runtimeMetrics: runtimeMetrics?.getSnapshot?.() || null,
        silenceStats: silenceJudge?.getStats?.() || null,
        priceTable,
        modelId: typeof getDefaultModel === 'function' ? getDefaultModel() : (cfg?.agy?.model || ''),
        overrides,
      });
    };

    if (req.method === 'GET' && url.pathname === '/api/usage/prompt-audit') {
      if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
        sendJson({ ok: false, error: '该接口仅控制台可用' }, 403);
        return true;
      }
      const key = String(url.searchParams.get('key') ?? '').trim();
      const limit = Math.min(40, Math.max(1, Number(url.searchParams.get('limit')) || 20));
      const backgroundBreakdown = typeof tokenLedger?.backgroundBreakdown === 'function'
        ? tokenLedger.backgroundBreakdown()
        : null;
      sendJson({
        ok: true,
        ...promptAudit.getReport({ key, limit }),
        backgroundBreakdown,
        savingsEstimate: buildSavingsSnapshot(null),
      });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/usage/savings-estimate') {
      if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
        sendJson({ ok: false, error: '该接口仅控制台可用' }, 403);
        return true;
      }
      sendJson({ ok: true, ...buildSavingsSnapshot(url.searchParams) });
      return true;
    }

    if (url.pathname === '/api/tokens/summary' || url.pathname.startsWith('/api/tokens/')) {
      if (req.headers['x-agent-token']) {
        sendJson({ ok: false, error: '该接口仅控制台可用' }, 403);
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/tokens/summary') {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 200));
        sendJson({ ...tokenLedger.summary({ limit }), ledger: tokenLedger.stats() });
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/tokens/series') {
        const hours = Math.min(24 * 90, Math.max(1, Number(url.searchParams.get('hours')) || 24));
        const maxBuckets = Math.min(120, Math.max(6, Number(url.searchParams.get('buckets')) || 48));
        sendJson(tokenLedger.series({ hours, maxBuckets }));
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/tokens/turns') {
        const key = String(url.searchParams.get('key') ?? '').trim();
        const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 200));
        const detail = tokenLedger.conversation(key, { turnLimit: limit });
        if (!detail) {
          sendJson({ ok: false, error: '未找到该会话的用量记录' }, 404);
          return true;
        }
        sendJson(detail);
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/tokens/daily-bill') {
        const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 14));
        const key = String(url.searchParams.get('key') ?? '').trim();
        const bill = runtimeDb && typeof runtimeDb.queryDailyBill === 'function'
          ? runtimeDb.queryDailyBill({ days, sessionKey: key })
          : { minDay: '', days: [], bySession: [], totals: { turns: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cacheHitRatePct: 0, estimatedCost: 0 } };
        sendJson({ ok: true, symbol: priceTable?.symbol || '¥', ...bill });
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/tokens/recent') {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        sendJson({ ok: true, symbol: priceTable.symbol, entries: tokenLedger.recent(limit) });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/tokens/reset') {
        tokenLedger.reset();
        try { runtimeDb?.resetTokenRollups?.(); } catch {}
        log('控制台：token 用量账本已重置');
        sendJson({ ok: true });
        return true;
      }
      sendJson({ ok: false, error: 'not found' }, 404);
      return true;
    }

    if (url.pathname.startsWith('/api/system/')) {
      if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
        sendJson({ ok: false, error: '该接口仅控制台管理员可用' }, 403);
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/system/doctor') {
        const report = await runSystemDoctor({
          rootDir: ROOT,
          cfg,
          sqliteMemory,
          runtimeDb,
          onebotConnected: typeof isOnebotConnected === 'function' ? Boolean(isOnebotConnected()) : null,
        });
        sendJson(report);
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/system/runtime-queue') {
        sendJson({
        softErrors: getSoftErrorSnapshot(),
          ok: true,
          runtimeQueue: runtimeDb?.getQueueStats?.() || null,
          elasticRollover: elasticRollover?.getPoolStats?.() || null,
          memoryDlq: sqliteMemory?.getDlqStats?.() || null,
        });
        return true;
      }
      const buildFastPathSummary = () => {
        const fp = cfg?.socialV2?.fastPath && typeof cfg.socialV2.fastPath === 'object' ? cfg.socialV2.fastPath : {};
        return {
          enabled: fp.enabled !== false,
          clientLsSlimMcp: fp.clientLsSlimMcp !== false,
          streamFirstBubble: fp.streamFirstBubble !== false,
          streamSentenceSplit: fp.streamSentenceSplit !== false,
          compactGroupLifePrompt: fp.compactGroupLifePrompt !== false,
          simpleQuestionCompact: fp.simpleQuestionCompact === true,
          promptDiet: fp.promptDiet !== false,
          debouncePrewarm: fp.debouncePrewarm !== false,
          punctFastDebounce: fp.punctFastDebounce !== false,
          directAtTurbo: fp.directAtTurbo === true,
          adaptiveQuestions: fp.adaptiveQuestions !== false,
          adaptiveMerge: fp.adaptiveMerge !== false,
          streamClosedShort: fp.streamClosedShort !== false,
          voiceQueueOverlap: fp.voiceQueueOverlap !== false,
          lazyToolGuides: fp.lazyToolGuides !== false,
          asyncVisionBackfill: fp.asyncVisionBackfill !== false,
          scopedReadOnlyMcp: fp.scopedReadOnlyMcp ?? 'auto',
        };
      };
      const speedupSnapshot = () => {
        const metrics = runtimeMetrics?.getSnapshot?.()?.clientLsSpeedup || null;
        return {
          backendMode: String(cfg?.agy?.backendMode || 'auto'),
          actualBackend: metrics?.actualBackend ?? null,
          fastPath: buildFastPathSummary(),
          metrics,
        };
      };
      if (req.method === 'GET' && url.pathname === '/api/system/client-ls-speedup') {
        sendJson({
          ok: true,
          ...speedupSnapshot(),
        });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/system/client-ls-speedup/bench') {
        try {
          let body = {};
          try {
            body = (await readBody()) || {};
          } catch {
            body = {};
          }
          const probe = await probeClientLsSpeedupHealth({
            refreshMcp: body?.refreshMcp === true,
            log,
          });
          sendJson({
            ok: true,
            ...speedupSnapshot(),
            probe,
          });
        } catch (err) {
          sendJson({ ok: false, error: err?.message ?? String(err) }, 500, { safeError: true });
        }
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/system/version') {
        sendJson({
          ok: true,
          bootId: PROCESS_BOOT_ID,
          uiAssetVer: typeof getConsoleAssetVer === 'function' ? getConsoleAssetVer() : '',
          local: getLocalVersionInfo(CODE_ROOT),
          installedDir: getInstalledPluginDir(),
        });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/system/update-channel') {
        const body = (await readBody()) || {};
        if (body.betaEnabled !== undefined && typeof body.betaEnabled !== 'boolean') {
          sendJson({ ok: false, error: 'betaEnabled 必须为布尔值' }, 400);
          return true;
        }
        if (body.channel !== undefined && body.channel !== 'stable' && body.channel !== 'beta') {
          sendJson({ ok: false, error: 'channel 仅支持 stable 或 beta' }, 400);
          return true;
        }
        if (body.betaBranch !== undefined && !isSafeGitBranchName(body.betaBranch)) {
          sendJson({ ok: false, error: '非法的 betaBranch 分支名' }, 400);
          return true;
        }
        if (body.branch !== undefined && body.branch !== '' && !isSafeGitBranchName(body.branch)) {
          sendJson({ ok: false, error: '非法的 branch 分支名' }, 400);
          return true;
        }
        const cfgFile = path.join(ROOT, 'config.json');
        const curDisk = typeof readConfigObject === 'function' ? (readConfigObject(cfgFile) || {}) : {};
        const prev = normalizeUpdaterConfig(curDisk.updater || cfg?.updater || {});
        const nextChannel = body.betaEnabled !== undefined
          ? (body.betaEnabled ? 'beta' : 'stable')
          : (body.channel || prev.channel);
        const nextBetaBranch = body.betaBranch !== undefined ? String(body.betaBranch).trim() : prev.betaBranch;
        const nextBranch = nextChannel === 'beta' ? nextBetaBranch : 'main';
        const nextUpdater = normalizeUpdaterConfig({
          ...prev,
          channel: nextChannel,
          betaEnabled: nextChannel === 'beta',
          betaBranch: nextBetaBranch,
          branch: nextBranch,
          ...(body.repo !== undefined ? { repo: body.repo } : {}),
        });
        curDisk.updater = nextUpdater;
        if (typeof atomicWriteJson === 'function') atomicWriteJson(cfgFile, curDisk);
        if (cfg && typeof cfg === 'object') cfg.updater = nextUpdater;
        sendJson({
          ok: true,
          betaEnabled: nextUpdater.channel === 'beta',
          updaterConfig: { ...nextUpdater, betaEnabled: nextUpdater.channel === 'beta' },
        });
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/system/update-check') {
        const qChannel = url.searchParams.get('channel');
        const qBeta = url.searchParams.get('beta');
        const qBranch = url.searchParams.get('branch');
        if (qChannel && qChannel !== 'stable' && qChannel !== 'beta') {
          sendJson({ ok: false, error: 'channel 仅支持 stable 或 beta' }, 400);
          return true;
        }
        if (qBeta !== null && !['0', '1', 'true', 'false'].includes(qBeta.toLowerCase())) {
          sendJson({ ok: false, error: 'beta 参数非法' }, 400);
          return true;
        }
        if (qBranch && !isSafeGitBranchName(qBranch)) {
          sendJson({ ok: false, error: 'branch 参数非法' }, 400);
          return true;
        }
        try {
          const saved = normalizeUpdaterConfig(cfg?.updater || {});
          const ovChannel = qChannel || (qBeta !== null ? (['1', 'true'].includes(qBeta.toLowerCase()) ? 'beta' : 'stable') : '');
          const target = resolveUpdaterTarget(saved, { channel: ovChannel, branch: qBranch || '' });
          const result = await checkPluginUpdate({
            codeRoot: CODE_ROOT,
            repo: target.repo,
            channel: target.channel,
            branch: target.branch,
            betaBranch: saved.betaBranch,
          });
          sendJson({
            ...result,
            betaEnabled: target.channel === 'beta',
            updaterConfig: { ...saved, betaEnabled: saved.channel === 'beta' },
          });
        } catch (err) {
          sendJson({ ok: false, error: err?.message ?? String(err) }, 502, { safeError: true });
        }
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/system/update-apply') {
        const body = (await readBody()) || {};
        if (body.betaEnabled !== undefined && typeof body.betaEnabled !== 'boolean') {
          sendJson({ ok: false, error: 'betaEnabled 必须为布尔值' }, 400);
          return true;
        }
        try {
          const cfgFile = path.join(ROOT, 'config.json');
          const curDisk = typeof readConfigObject === 'function' ? (readConfigObject(cfgFile) || {}) : {};
          const saved = normalizeUpdaterConfig(curDisk.updater || cfg?.updater || {});
          const nextChannel = body.betaEnabled !== undefined
            ? (body.betaEnabled ? 'beta' : 'stable')
            : (body.channel || saved.channel);
          const nextBetaBranch = body.betaBranch && isSafeGitBranchName(body.betaBranch)
            ? String(body.betaBranch).trim()
            : saved.betaBranch;
          if (body.betaEnabled !== undefined || body.channel || body.betaBranch) {
            const persisted = normalizeUpdaterConfig({
              ...saved,
              channel: nextChannel,
              betaEnabled: nextChannel === 'beta',
              betaBranch: nextBetaBranch,
              branch: nextChannel === 'beta' ? nextBetaBranch : 'main',
            });
            curDisk.updater = persisted;
            if (typeof atomicWriteJson === 'function') atomicWriteJson(cfgFile, curDisk);
            if (cfg && typeof cfg === 'object') cfg.updater = persisted;
          }
          const target = resolveUpdaterTarget(cfg?.updater || saved, {
            channel: nextChannel,
            branch: body.branch && isSafeGitBranchName(body.branch) ? String(body.branch).trim() : '',
          });
          backupUserDataBeforeUpdate(ROOT, log);
          const targetDir = typeof getInstalledPluginDir === 'function' ? getInstalledPluginDir() : CODE_ROOT;
          const res = await performOnlineUpdate({
            codeRoot: CODE_ROOT,
            targetPluginDir: targetDir,
            repo: target.repo,
            channel: target.channel,
            branch: target.branch,
            betaBranch: nextBetaBranch,
          });
          try {
            const ep = typeof discoverClientLanguageServer === 'function'
              ? await discoverClientLanguageServer({ force: true })
              : null;
            if (ep && typeof callClientLsRpc === 'function') {
              for (const srvName of [
                'after-you-left_console',
                'after-you-left_onebot',
                'after-you-left_onebot-host',
                'after-you-left_web-search-safe',
              ]) {
                await callClientLsRpc(ep, 'exa.language_server_pb.LanguageServerService/RefreshMcpServers', { serverName: srvName });
              }
            }
          } catch {}
          appendActivity?.('updater', `在线热更新完成：v${res?.current?.version || ''} (${res?.current?.shortSha || ''})`);
          sendJson({ ...res, restartRequired: body.restart !== false });
          if (body.restart !== false && typeof saveState === 'function') {
            setTimeout(() => {
              try { saveState(); } catch {}
              try { saveSocialV2State?.(); } catch {}
              try { releaseLock?.(); } catch {}
              process.exit(0);
            }, 900);
          }
        } catch (err) {
          sendJson({ ok: false, error: err?.message ?? String(err) }, 500, { safeError: true });
        }
        return true;
      }
    }

    return false;
  };
}
