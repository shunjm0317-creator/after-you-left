/**
 * 「离开之后的你」私有定制配置 HTTP 路由 (src/routes/custom-patches.js)
 */
import fs from 'node:fs';
import path from 'node:path';
import { ensureConfigStore } from '../kernel/config-store.js';
import {
  getLocalDateStamp,
  launchBreezeClaimWindows,
  listRoleRefImages,
  loadCustomPatchesConfig,
  maskBreezeAccountsForUi,
  readBananaPromptStatus,
  readNaiConfigSummary,
  saveCustomPatchesConfig,
  saveNaiConfigPatch,
  scanLocalBrowserProfiles,
} from '../custom-patches.js';
import { maskTtsConfig, normalizeTtsConfig } from '../tts-engine.js';
import { clearConsoleTemplateCache } from '../console-template-assembler.js';

export function createCustomPatchesRoutes(ctx) {
  const { ROOT, onebotPortWatchdog, localTtsManager, log = () => {} } = ctx;

  const isPatchesPath = (p) => (
    p === '/api/custom-patches'
    || p === '/api/custom-patches/watchdog-probe'
    || p === '/api/custom-patches/browser-profiles'
    || p === '/api/custom-patches/breeze-open-windows'
    || p === '/api/custom-patches/breeze-accounts/activate'
    || p === '/api/custom-patches/breeze-accounts/claim-mark'
    || p === '/api/custom-patches/clear-frontend-cache'
  );

  const maskConfigForUi = (cfgObj) => {
    const today = getLocalDateStamp();
    return {
      ...cfgObj,
      breezeAccounts: maskBreezeAccountsForUi(cfgObj?.breezeAccounts, today),
    };
  };

  return async function handleCustomPatchesRoutes(req, res, url, { readBody, sendJson }) {
    if (!isPatchesPath(url.pathname)) {
      return false;
    }
    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '该接口仅控制台管理员可用' }, 403);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/custom-patches') {
      const config = loadCustomPatchesConfig(ROOT);
      const nai = readNaiConfigSummary(ROOT);
      const banana = readBananaPromptStatus(ROOT);
      const refImages = listRoleRefImages(ROOT);
      const watchdogStatus = onebotPortWatchdog?.getStatus?.() || {
        running: false,
        enabled: config.portWatchdog.enabled,
        intervalMs: config.portWatchdog.intervalMs,
        probeCount: 0,
        healCount: 0,
        lastProbeAt: 0,
        lastResult: 'idle',
      };
      sendJson({
        ok: true,
        today: getLocalDateStamp(),
        config: maskConfigForUi(config),
        nai,
        banana: { exists: banana.exists, length: banana.length, path: banana.path },
        refImages,
        watchdog: watchdogStatus,
        localTts: localTtsManager?.getStatus?.() || null,
      });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches') {
      try {
        const body = (await readBody()) || {};
        const nextConfig = saveCustomPatchesConfig(ROOT, body?.config || body);
        let nextNai = readNaiConfigSummary(ROOT);
        if (body?.naiConfig && typeof body.naiConfig === 'object') {
          nextNai = saveNaiConfigPatch(ROOT, {
            ...body.naiConfig,
            enabled: nextConfig.nai.enabled,
          });
        } else if (body?.config?.nai?.enabled !== undefined && nextNai.exists) {
          nextNai = saveNaiConfigPatch(ROOT, { enabled: nextConfig.nai.enabled });
        }
        onebotPortWatchdog?.reconfigure?.({
          enabled: nextConfig.portWatchdog.enabled,
          intervalMs: nextConfig.portWatchdog.intervalMs,
        });
        await localTtsManager?.sync?.({ reason: 'custom_patches_saved' }).catch(() => {});
        log('[after-you] 已更新「离开之后的你」私有定制配置');
        sendJson({
          ok: true,
          today: getLocalDateStamp(),
          config: maskConfigForUi(nextConfig),
          nai: nextNai,
          watchdog: onebotPortWatchdog?.getStatus?.() || null,
          localTts: localTtsManager?.getStatus?.() || null,
        });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/custom-patches/browser-profiles') {
      try {
        const profiles = scanLocalBrowserProfiles();
        sendJson({ ok: true, profiles });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches/breeze-open-windows') {
      try {
        const body = (await readBody()) || {};
        const config = loadCustomPatchesConfig(ROOT);
        const today = getLocalDateStamp();
        const allAccounts = Array.isArray(config.breezeAccounts) ? config.breezeAccounts : [];
        let targets = [];
        if (body.accountId) {
          const hit = allAccounts.find((a) => a.id === String(body.accountId));
          if (hit) targets = [hit];
        } else if (body.mode === 'unclaimed') {
          targets = allAccounts.filter((a) => a.claimedDate !== today);
        } else if (body.mode === 'all') {
          targets = allAccounts;
        }
        const launched = launchBreezeClaimWindows(targets, config.breezeDailyReminder?.claimUrl);
        log(`[after-you] 已调出 ${launched.opened.length} 个 BreezeBlue 积分领取窗口`);
        sendJson({ ok: true, ...launched });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches/breeze-accounts/activate') {
      try {
        const body = (await readBody()) || {};
        const accountId = String(body.accountId || '').trim();
        const config = loadCustomPatchesConfig(ROOT);
        const target = (config.breezeAccounts || []).find((a) => a.id === accountId);
        if (!target) {
          sendJson({ ok: false, error: '未找到对应的 Breeze 账号' }, 404);
          return true;
        }
        if (!target.apiKey) {
          sendJson({ ok: false, error: `账号「${target.label}」尚未填写 API Key` }, 400);
          return true;
        }
        if (ctx.cfg) {
          ctx.cfg.socialV2 = ctx.cfg.socialV2 || {};
          ctx.cfg.socialV2.voice = ctx.cfg.socialV2.voice || {};
          const curTts = ctx.cfg.socialV2.voice.tts || {};
          const patchTts = {
            ...curTts,
            engine: 'breeze',
            breezeApiKey: target.apiKey,
            ...(target.voiceId ? { breezeVoiceId: target.voiceId } : {}),
          };
          const normalizedTts = normalizeTtsConfig(patchTts, curTts);
          ensureConfigStore({
            ...ctx,
            ROOT,
            readConfigObject: ctx.readConfigObject || ((f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {})),
            atomicWriteJson: ctx.atomicWriteJson || ((f, obj) => fs.writeFileSync(f, JSON.stringify(obj, null, 2) + '\n', 'utf8')),
          }).patchSection('socialV2.voice.tts', normalizedTts, { reason: 'route_custom_patches_breeze' });
          log(`[after-you] 已切换当前 Breeze 语音账号 -> ${target.label}`);
          sendJson({
            ok: true,
            activated: { id: target.id, label: target.label, voiceId: normalizedTts.breezeVoiceId },
            tts: maskTtsConfig(normalizedTts),
          });
          return true;
        }
        sendJson({ ok: false, error: '当前运行环境不支持保存主配置' }, 500);
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches/breeze-accounts/claim-mark') {
      try {
        const body = (await readBody()) || {};
        const today = getLocalDateStamp();
        const config = loadCustomPatchesConfig(ROOT);
        const accounts = Array.isArray(config.breezeAccounts) ? config.breezeAccounts : [];
        const claimed = body.claimed !== false;
        const accountId = String(body.accountId || '').trim();
        const nextAccounts = accounts.map((a) => {
          if (body.all === true || a.id === accountId) {
            return { ...a, claimedDate: claimed ? today : '' };
          }
          return a;
        });
        const nextConfig = saveCustomPatchesConfig(ROOT, { breezeAccounts: nextAccounts });
        sendJson({ ok: true, today, config: maskConfigForUi(nextConfig) });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches/clear-frontend-cache') {
      try {
        clearConsoleTemplateCache();
        log('[after-you] 已清理控制台服务端 HTML 模板缓存');
        sendJson({ ok: true, clearedAt: Date.now() });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/custom-patches/watchdog-probe') {
      try {
        const result = onebotPortWatchdog?.probeNow
          ? await onebotPortWatchdog.probeNow()
          : { ok: false, detail: '守护器未初始化' };
        sendJson({ ok: true, result, watchdog: onebotPortWatchdog?.getStatus?.() || null });
      } catch (err) {
        sendJson({ ok: false, error: err?.message ?? String(err) }, 500);
      }
      return true;
    }

    return false;
  };
}
