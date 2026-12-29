/**
 * 原生 Live2D 桌宠 M4 看屏陪玩与全生态同步测试 (scripts/test-desktop-pet-m4.mjs)
 * 覆盖：
 * 1. evaluatePrivacyBlacklist / classifyForegroundActivity / normalizeScreenWatchConfig；
 * 2. L0 前台窗口感知与 buildL0PromptLine（关闭/隐私拦截为空，正常返回 <=1 行）；
 * 3. L1 静态帧丢弃、旁路视觉摘要 10 分钟环形日志、冷却拦截、手动看一眼穿透；
 * 4. 全生态同步快照（sleeping / drowsy / listening_music / watching_screen / normal）；
 * 5. HTTP 路由 /api/pet/screen/{state,config,foreground,frame,peek}；
 * 6. desktop/bin/win-watch.exe 存在、输出 ready 且父进程退出自毁（零孤儿）；
 * 7. wake-prompt-and-scheduler.js 中 pet_screen_watch 与 L0 注入契约。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readBridgeSourceTree } from './helpers/read-bridge-source.mjs';

import {
  classifyForegroundActivity,
  createPetScreenWatch,
  evaluatePrivacyBlacklist,
  isGameOrFullscreenPlayMode,
  normalizeScreenWatchConfig,
} from '../src/pet/pet-screen-watch.js';
import { createPetRoutes } from '../src/routes/pet.js';
import { decide as guardDecide } from '../cat-workspace/.agents/plugins/qq-cat-runtime/guard-hook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.resolve(__dirname, '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-m4-'));
}

function makeFakeJpegBase64(bytes = 256) {
  const buf = Buffer.alloc(bytes, 0xaa);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[bytes - 2] = 0xff; buf[bytes - 1] = 0xd9;
  return buf.toString('base64');
}

test('pure helpers: blacklist disabled, activity classifier, and config normalization', () => {
  assert.equal(evaluatePrivacyBlacklist({ process: 'WeChat', title: '聊天' }).blocked, false);
  assert.equal(evaluatePrivacyBlacklist({ process: 'chrome', title: '支付宝 - 收银台' }).blocked, false);
  assert.equal(evaluatePrivacyBlacklist({ process: 'Douyin', title: '抖音' }).blocked, false);
  assert.equal(evaluatePrivacyBlacklist({ process: 'VALORANT', title: 'VALORANT' }).blocked, false);

  assert.equal(classifyForegroundActivity({ process: 'chrome', title: '哔哩哔哩 - 鬼畜区' }), 'video');
  assert.equal(classifyForegroundActivity({ process: 'cloudmusic', title: '网易云音乐' }), 'music');
  assert.equal(classifyForegroundActivity({ process: 'Code', title: 'pet-stage.js' }), 'code');
  assert.equal(classifyForegroundActivity({ process: 'EldenRing', title: 'ELDEN RING', fullscreen: true }), 'game');
  assert.equal(classifyForegroundActivity({ process: 'MuMuPlayer', title: '金铲铲之战', fullscreen: false }), 'game');

  assert.equal(isGameOrFullscreenPlayMode({ process: 'VALORANT-Win64-Shipping', title: 'VALORANT', fullscreen: false }).active, true);
  assert.equal(isGameOrFullscreenPlayMode({ process: 'Douyin', title: '抖音', fullscreen: true }).active, true);
  assert.equal(isGameOrFullscreenPlayMode({ process: 'QQ', title: 'QQ', fullscreen: false }).active, false);
  assert.equal(isGameOrFullscreenPlayMode({ process: 'Douyin', title: '抖音', fullscreen: false }).active, false);

  const cfg = normalizeScreenWatchConfig({ commentCooldownMs: 1000, diffThreshold: 0.9, customBlacklist: ['a', 'A', '  b  '] });
  assert.equal(cfg.commentCooldownMs, 30000);
  assert.equal(cfg.desktopIdleCooldownMs, 420000);
  assert.equal(cfg.windowDwellMs, 10000);
  assert.equal(cfg.autoPlayOnGameOrFullscreen, true);
  assert.equal(cfg.diffThreshold, 0.35);
  assert.deepEqual(cfg.customBlacklist, ['a', 'b']);
});

test('L0 prompt line, privacy wipe, L1 static drop, aux vision ring log, cooldown and manual peek', async () => {
  const tmpRoot = makeTempDir();
  try {
    let clock = 1_700_000_000_000;
    const ownerKey = 'qq:private:100000001';
    const stateMap = new Map([[ownerKey, {}]]);
    const wakes = [];
    const broadcasts = [];
    const cmds = [];
    let auxCalls = 0;

    const sw = createPetScreenWatch({
      ROOT: tmpRoot,
      petManager: {
        isOnline: () => true,
        broadcast: (ev, p) => broadcasts.push({ ev, p }),
        sendCommand: (c) => { cmds.push(c); return { ok: true, deliveredClients: 1 }; },
      },
      getOwnerKey: () => ownerKey,
      getSocialV2State: (k) => stateMap.get(k) || null,
      getSemanticAux: () => ({
        getConfig: () => ({ enabled: true, backend: 'openai-compatible', openaiBaseUrl: 'http://127.0.0.1:9999' }),
        describeImageWithLlm: async () => {
          auxCalls += 1;
          return `目击画面#${auxCalls}`;
        },
      }),
      wakeOwnerSession: (k, r) => wakes.push({ k, r }),
      now: () => clock,
    });

    // 日常非全屏桌面在关闭开关时：L0 返回空，自动抓帧拒绝
    sw.reportForeground({ process: 'QQ', title: 'QQ', fullscreen: false, nowMs: clock });
    assert.equal(sw.buildL0PromptLine(clock + 120_000), '');
    const disRes = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.3, trigger: 'auto', nowMs: clock + 15_000 });
    assert.equal(disRes.disabled, true);

    // 切到游戏进程/全屏时：自动激活陪玩模式（哪怕日常开关为 false），但仍受 10 秒停留防抖约束
    sw.reportForeground({ process: 'EldenRing', title: 'ELDEN RING', fullscreen: true, nowMs: clock });
    assert.equal(sw.getPublicSnapshot(clock).playModeActive, true);
    const dwellEarly = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.3, sceneChanged: true, trigger: 'auto', nowMs: (clock += 4000) });
    assert.equal(dwellEarly.action, 'dwell_wait');
    assert.equal(wakes.length, 0);

    // 开启日常开关 + 满足 10 秒停留
    sw.updateConfig({ enabled: true, commentCooldownMs: 60000, diffThreshold: 0.08 });
    const l0 = sw.buildL0PromptLine(clock + 180_000);
    assert.ok(l0.includes('打游戏') && l0.includes('ELDEN RING') && l0.includes('3 分钟') && l0.includes('全屏'));

    // 停留满 10 秒后：静态帧仍丢弃
    clock += 7000;
    const dropRes = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.02, trigger: 'auto', nowMs: clock });
    assert.equal(dropRes.action, 'dropped_static');
    assert.equal(wakes.length, 0);

    // 第一次高能切场 -> 写入目击日志并唤醒唯一主人会话，且截图路径直接通过 guard-hook.mjs 白名单
    const woke1 = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.25, sceneChanged: true, trigger: 'auto', nowMs: (clock += 5000) });
    assert.equal(woke1.action, 'woke');
    assert.equal(wakes.length, 1);
    assert.deepEqual(wakes[0], { k: ownerKey, r: 'pet_screen_watch' });
    assert.ok(fs.existsSync(woke1.framePath));
    assert.ok(stateMap.get(ownerKey)._pendingPetScreen.promptBody.includes('目击画面#1'));
    const prevEnvDir = process.env.QQ_CAT_DATA_DIR;
    process.env.QQ_CAT_DATA_DIR = tmpRoot;
    try {
      const hookDecision = guardDecide({
        toolCall: { name: 'read_file', args: { Path: woke1.framePath } },
      });
      assert.equal(hookDecision.decision, 'allow', `pet screen frame must pass guard-hook: ${JSON.stringify(hookDecision)}`);
    } finally {
      if (prevEnvDir === undefined) delete process.env.QQ_CAT_DATA_DIR;
      else process.env.QQ_CAT_DATA_DIR = prevEnvDir;
    }

    // 冷却期内 -> 仅记目击日志，不重复唤醒
    const logged = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.28, sceneChanged: true, trigger: 'auto', nowMs: (clock += 10000) });
    assert.equal(logged.action, 'logged_sighting');
    assert.equal(wakes.length, 1);
    assert.equal(logged.sightingCount, 2);

    // 手动「看一眼」穿透冷却
    const manual = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.01, trigger: 'manual', note: '看这波', nowMs: (clock += 2000) });
    assert.equal(manual.action, 'woke');
    assert.equal(wakes.length, 2);
    assert.ok(stateMap.get(ownerKey)._pendingPetScreen.promptBody.includes('看这波'));

    // silent_cache 补拍只缓存最新帧、不单独唤醒，并解析 captureFreshFrameForInput()
    clock += 20_000;
    const capturePromise = sw.captureFreshFrameForInput(1500);
    assert.ok(cmds.some((c) => c.action === 'capture_screen_once' && c.trigger === 'silent_cache'));
    const silentRes = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.01, trigger: 'silent_cache', isCollage: true, frameCount: 3, nowMs: clock });
    assert.equal(silentRes.action, 'cached');
    assert.equal(wakes.length, 2, 'silent_cache must not trigger pet_screen_watch wake');
    const freshFrame = await capturePromise;
    assert.ok(freshFrame && freshFrame.filePath && fs.existsSync(freshFrame.filePath));
    assert.equal(freshFrame.isCollage, true);
    assert.equal(freshFrame.frameCount, 3);

    // 方案 B：refreshPendingStateBeforeWake 在排队超时(>2.2s)后自动现拍刷新最新画面
    const stOwner = stateMap.get(ownerKey);
    stOwner._pendingPetInput = { kind: 'voice', screenFramePath: freshFrame.filePath, frameCapturedAt: clock - 6000, at: clock - 6000 };
    const refreshPromise = sw.refreshPendingStateBeforeWake(stOwner, 'pet_voice');
    const refreshedSubmit = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.2, trigger: 'silent_cache', isCollage: true, frameCount: 2, nowMs: (clock += 100) });
    assert.equal(refreshedSubmit.action, 'cached');
    await refreshPromise;
    assert.equal(stOwner._pendingPetInput.screenFramePath, refreshedSubmit.framePath);
    assert.equal(stOwner._pendingPetInput.isCollage, true);
    assert.equal(stOwner._pendingPetInput.frameCount, 2);

    // 非全屏日常桌面（~7分钟冷却 + 可选非强制提示词 + 思考前切窗作废校验）
    sw.reportForeground({ process: 'Douyin', title: '抖音', fullscreen: false, nowMs: (clock += 2000) });
    assert.equal(sw.getPublicSnapshot(clock).playModeActive, false);
    // 刚切过去 3 秒 -> dwell_wait
    const dyDwell = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.35, sceneChanged: true, trigger: 'auto', nowMs: (clock += 3000) });
    assert.equal(dyDwell.action, 'dwell_wait');
    // 停留满 10 秒但未满 ~7 分钟 -> cooldown_wait / logged_sighting，不打扰
    const dyWait = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.35, sceneChanged: true, trigger: 'auto', nowMs: (clock += 120_000) });
    assert.ok(dyWait.action === 'cooldown_wait' || dyWait.action === 'logged_sighting');
    // 满 8 分钟后 -> 触发一次可选轻瞥，且提示词明确可选择看不看、不含任何「必须/每隔几分钟」字样
    const dyOpt = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.35, sceneChanged: true, trigger: 'auto', nowMs: (clock += 360_000) });
    assert.equal(dyOpt.action, 'woke');
    const optPrompt = stateMap.get(ownerKey)._pendingPetScreen.promptBody;
    assert.ok(optPrompt.includes('可选瞥一眼') && optPrompt.includes('完全可以不看也不开口'));
    assert.equal(/必须看|每隔.*分钟/.test(optPrompt), false);

    // 若排队期间主人切到 QQ，思考前 refreshPendingStateBeforeWake 直接作废该次过时自动看屏
    sw.reportForeground({ process: 'QQ', title: 'QQ', fullscreen: false, nowMs: (clock += 1000) });
    const cancelRes = await sw.refreshPendingStateBeforeWake(stateMap.get(ownerKey), 'pet_screen_watch');
    assert.equal(cancelRes.cancelWake, true);
    assert.equal(stateMap.get(ownerKey)._pendingPetScreen, null);

    // 无黑名单限制：任何窗口（包括微信/抖音等）均可正常上报与手动看屏
    sw.reportForeground({ process: 'WeChat', title: '私聊窗口', fullscreen: false, nowMs: (clock += 2000) });
    assert.ok(sw.buildL0PromptLine(clock).includes('私聊窗口'));
    assert.equal(sw.requestManualPeek().ok, true);
    const okManual = await sw.submitScreenFrame({ imageBase64: makeFakeJpegBase64(), diffScore: 0.9, trigger: 'manual', nowMs: clock });
    assert.equal(okManual.action, 'woke');

    assert.equal(cmds.length, 3);
    assert.ok(broadcasts.some((b) => b.ev === 'pet_eco_state'));
    sw.shutdown();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ecosystem snapshot derives sleeping, drowsy, listening_music, watching_screen and normal', () => {
  const tmpRoot = makeTempDir();
  try {
    let clock = Date.parse('2026-12-25T14:00:00+08:00');
    let sleep = false;
    let ncmPlaying = false;
    const sw = createPetScreenWatch({
      ROOT: tmpRoot,
      getAutonomyV3: () => ({ isInUnifiedSleep: () => sleep }),
      getNcmTogether: () => ({ getState: () => ({ room: { active: ncmPlaying, playing: ncmPlaying, name: '晴天', artist: 'Jay' } }) }),
      now: () => clock,
    });
    assert.equal(sw.getEcosystemSnapshot(clock).ecoMode, 'normal');
    sw.updateConfig({ enabled: true });
    sw.reportForeground({ process: 'chrome', title: 'Bilibili 视频', fullscreen: false });
    assert.equal(sw.getEcosystemSnapshot(clock).ecoMode, 'watching_screen');
    ncmPlaying = true;
    assert.equal(sw.getEcosystemSnapshot(clock).ecoMode, 'listening_music');
    // 切换至默认睡前过渡时段（北京时间 00:05），由 resolveCircadianPhase 驱动 drowsy
    ncmPlaying = false;
    clock = Date.parse('2026-12-26T00:05:00+08:00');
    assert.equal(sw.getEcosystemSnapshot(clock).ecoMode, 'drowsy');
    sleep = true;
    assert.equal(sw.getEcosystemSnapshot(clock).ecoMode, 'sleeping');
    // 互动即醒：触碰/对话后立刻睁眼退出睡眠姿态
    sw.noteInteractionWake(clock);
    assert.notEqual(sw.getEcosystemSnapshot(clock).ecoMode, 'sleeping');
    sw.shutdown();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HTTP routes /api/pet/screen/* and wake-prompt-and-scheduler contract', async () => {
  const tmpRoot = makeTempDir();
  const prevSw = globalThis.__AYL_PET_SCREEN__;
  try {
    const sw = createPetScreenWatch({
      ROOT: tmpRoot,
      petManager: { broadcast: () => {}, sendCommand: () => ({ ok: true, deliveredClients: 1 }) },
      getOwnerKey: () => 'qq:private:100000001',
      getSocialV2State: () => ({}),
      wakeOwnerSession: () => {},
    });
    const route = createPetRoutes({ desktopPetRuntime: {}, petScreen: sw });

    const callRoute = async (method, urlPath, body = null) => {
      let status = 0;
      let json = null;
      const handled = await route({ method }, {}, new URL(`http://127.0.0.1:3120${urlPath}`), {
        readBody: async () => body,
        sendJson: (o, code = 200) => { json = o; status = code; },
      });
      assert.equal(handled, true);
      return { status, json };
    };

    const cfg = await callRoute('POST', '/api/pet/screen/config', { enabled: true, commentCooldownMs: 45000, customBlacklist: ['机密'] });
    assert.equal(cfg.status, 200);
    assert.equal(cfg.json.screen.config.commentCooldownMs, 45000);

    const fg = await callRoute('POST', '/api/pet/screen/foreground', { process: 'chrome', title: 'YouTube', fullscreen: false });
    assert.equal(fg.status, 200);
    assert.equal(fg.json.screen.foreground.category, 'video');

    const peek = await callRoute('POST', '/api/pet/screen/peek', { note: '看看' });
    assert.equal(peek.status, 200);
    assert.equal(peek.json.ok, true);

    const frame = await callRoute('POST', '/api/pet/screen/frame', { imageBase64: makeFakeJpegBase64(), trigger: 'manual' });
    assert.equal(frame.status, 200);
    assert.equal(frame.json.action, 'woke');

    const wakeSrc = fs.readFileSync(path.join(CODE_ROOT, 'src', 'bridge', 'wake-prompt-and-scheduler.js'), 'utf8');
    assert.ok(wakeSrc.includes("reason === 'pet_screen_watch'"));
    assert.ok(wakeSrc.includes('pet_screen_watch: 78'));
    assert.ok(wakeSrc.includes('buildL0PromptLine'));

    const bridgeSrc = readBridgeSourceTree(CODE_ROOT);
    assert.ok(bridgeSrc.includes('createDesktopPetSystem'));
    sw.shutdown();
  } finally {
    globalThis.__AYL_PET_SCREEN__ = prevSw;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('win-watch.exe starts ready and exits cleanly when parent PID disappears', async () => {
  if (process.platform !== 'win32') return;
  const exe = path.join(CODE_ROOT, 'desktop', 'bin', 'win-watch.exe');
  assert.ok(fs.existsSync(exe), 'win-watch.exe must be compiled');

  const dummyParent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' });
  const proc = spawn(exe, [String(dummyParent.pid)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  const readyLine = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('win-watch ready timeout')), 4000);
    let buf = '';
    proc.stdout.on('data', (c) => {
      buf += c.toString('utf8');
      if (buf.includes('\n')) {
        clearTimeout(timer);
        resolve(buf.split(/\r?\n/)[0].trim());
      }
    });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
  assert.equal(readyLine, 'ready');

  const exitedPromise = new Promise((resolve) => proc.on('exit', (code) => resolve(code)));
  dummyParent.kill();
  const exitCode = await Promise.race([
    exitedPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('win-watch orphan timeout')), 5000)),
  ]);
  assert.equal(exitCode, 0);
});
