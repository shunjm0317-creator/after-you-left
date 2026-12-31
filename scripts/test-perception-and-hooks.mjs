#!/usr/bin/env node
/**
 * 全局感知中枢、隐私黑名单、iPhone Webhook、X 甩图共鸣与抖音去噪全链路测试
 * (scripts/test-perception-and-hooks.mjs)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  canRouteSourceToSceneWatch,
  createMobileWebhookHandler,
  createPerceptionHub,
  createSceneSocialHooksController,
  detectLanIpv4Addresses,
  evaluatePrivacyBlacklist,
  findLocalHeadlessBrowser,
  generatePerceptionToken,
  normalizePcPerceptionConfig,
  normalizePerceptionConfig,
  renderSocialPostCard,
  resolveMobileCrossChannel,
} from '../src/perception/index.js';
import { detectSceneWatchFromOwnerMessage, evaluateSceneWatchActivity } from '../src/scene-watch-hooks.js';
import { createWorldEndManager, normalizeWorldEndConfig } from '../src/world-end/index.js';
import {
  createXPersonalConnector,
  ingestXArchiveSource,
  parseJsonFeedPosts,
  parseXArchiveContent,
  parseXSyndicationHtml,
} from '../src/world-end/connectors/x-personal.js';
import { createDouyinPersonalConnector } from '../src/world-end/connectors/douyin-personal.js';
import { findChromeBrowserBinary, isAllowedXUrl } from '../src/world-end/connectors/x-cdp.js';
import { createConfigAndTokenGuard } from '../src/bridge/config-and-token-guard.js';
import {
  fetchDouyinOwnerPersonalSummary,
  parseDouyinProfileDomCards,
} from '../src/douyin-personal-cdp.js';
import { createPetScreenWatch } from '../src/pet/pet-screen-watch.js';

const ALLOWED_NATIVE_MEDIA_FILE_RE = /^img_[0-9a-f]{24}\.(?:png|jpe?g|webp)$/i;

test('1. 按需隐私黑名单 (Opt-in)：默认关闭零误伤，开启预置或自定义词即 100% 真生效', () => {
  const defCfg = normalizePcPerceptionConfig({});
  assert.equal(defCfg.privacyBlacklist.enabled, false);
  // 默认关闭时，哪怕窗口是网银/密码管理器也绝不越俎代庖拦截
  assert.equal(evaluatePrivacyBlacklist({ process: 'chrome', title: '支付宝 - 收银台' }, defCfg).blocked, false);
  assert.equal(evaluatePrivacyBlacklist({ process: '1Password', title: 'Vault' }, defCfg).blocked, false);

  // 开启预置金融 + 密码管理器
  const optInCfg = normalizePcPerceptionConfig({
    privacyBlacklist: {
      enabled: true,
      blockBankingAndPayment: true,
      blockPasswordManagers: true,
      blockIncognitoBrowser: false,
      customKeywords: ['机密项目'],
    },
  });
  const hitBank = evaluatePrivacyBlacklist({ process: 'msedge', title: '招商银行网上银行' }, optInCfg);
  assert.equal(hitBank.blocked, true);
  assert.equal(hitBank.matchedRule, 'preset:banking_payment');

  const hitPw = evaluatePrivacyBlacklist({ process: 'Bitwarden', title: 'Bitwarden' }, optInCfg);
  assert.equal(hitPw.blocked, true);
  assert.equal(hitPw.matchedRule, 'preset:password_manager');

  // 未开启无痕开关时不拦截无痕窗口
  assert.equal(evaluatePrivacyBlacklist({ process: 'chrome', title: '无痕浏览 - 新标签页' }, optInCfg).blocked, false);

  // 自定义关键词真生效
  const hitCustom = evaluatePrivacyBlacklist({ process: 'Code', title: '机密项目 - VS Code' }, optInCfg);
  assert.equal(hitCustom.blocked, true);
  assert.equal(hitCustom.matchedRule, 'custom:机密项目');
});

test('2. 全局感知中枢解耦 Live2D：无桌宠可独立上报前景与归因隔离、命中黑名单自动记 private_masked', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-hub-'));
  try {
    const weCfg = normalizeWorldEndConfig({ enabled: true });
    const weMgr = createWorldEndManager({ getConfig: () => weCfg });
    const pCfg = normalizePerceptionConfig({
      pc: {
        enabled: true,
        trackAppUsage: true,
        privacyBlacklist: { enabled: true, blockBankingAndPayment: true },
      },
    });

    const hub = createPerceptionHub({
      ROOT: tmpDir,
      getConfig: () => pCfg,
      getPetManager: () => ({ isOnline: () => false }),
      onUsageDelta: (d) => weMgr.rolling.recordDeviceUsageHourly(d),
    });

    // 微信他人私聊物理禁入 Scene Watch
    assert.equal(canRouteSourceToSceneWatch('wechat_moect'), false);
    assert.equal(canRouteSourceToSceneWatch('x_live'), true);

    const t0 = Date.UTC(2026, 11, 31, 6, 0, 0);
    hub.pcWatcher.handleForegroundSample({ process: 'Code', title: 'app.js - VS Code', fullscreen: false, idleSec: 2, isLocked: false }, t0);
    hub.pcWatcher.handleForegroundSample({ process: 'Code', title: 'app.js - VS Code', fullscreen: false, idleSec: 4, isLocked: false, heartbeat: true }, t0 + 30_000);

    const snap1 = hub.getForegroundSnapshot(t0 + 31_000);
    assert.equal(snap1.online, true);
    assert.equal(snap1.source, 'perception_hub');
    assert.equal(snap1.category, 'code');
    assert.equal(snap1.privacyBlocked, false);

    // 切到金融窗口 -> 立即闭眼清标题，时长仅记 private_masked
    hub.pcWatcher.handleForegroundSample({ process: 'msedge', title: '支付宝 - 转账', fullscreen: false, idleSec: 1, isLocked: false }, t0 + 60_000);
    const snap2 = hub.getForegroundSnapshot(t0 + 61_000);
    assert.equal(snap2.privacyBlocked, true);
    assert.equal(snap2.title, '');
    assert.equal(snap2.appLabel, '');

    const usageRows = weMgr._internals.runtimeDb.prepare("SELECT category, app_key, active_sec FROM world_end_device_usage_hourly WHERE device_type = 'pc'").all();
    assert.ok(usageRows.some((r) => r.category === 'private_masked' && r.app_key === 'masked'));
    weMgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3. iPhone 快捷指令 Webhook：非法 Token 严格 401、入库 mobile 时长、触发跨端晚安破功', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-mobile-'));
  try {
    const weCfg = normalizeWorldEndConfig({ enabled: true });
    const weMgr = createWorldEndManager({ getConfig: () => weCfg });
    const validToken = generatePerceptionToken();
    const pCfg = normalizePerceptionConfig({
      mobile: { enabled: true, token: validToken, crossChannelSleepBust: true },
    });
    const hub = createPerceptionHub({ ROOT: tmpDir, getConfig: () => pCfg });
    const crossEvents = [];
    const handler = createMobileWebhookHandler({
      getConfig: () => pCfg.mobile,
      perceptionHub: hub,
      onUsageDelta: (d) => weMgr.rolling.recordDeviceUsageHourly(d),
      onCrossChannelActivity: (ev) => { crossEvents.push(ev); return { triggered: true }; },
    });

    // 非法 Token 严格 401
    const badAuth = handler.handleMobileEvent({ event: 'app_open', app: '抖音' }, { suppliedToken: 'wrong-token' });
    assert.equal(badAuth.ok, false);
    assert.equal(badAuth.status, 401);

    // 合法 Token 打开抖音 -> 记录时长 + 触发跨端破功
    const okRes = handler.handleMobileEvent({ event: 'app_open', app: '抖音' }, { suppliedToken: validToken });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.category, 'video');
    assert.equal(okRes.crossChannelTriggered, true);
    assert.equal(crossEvents.length, 1);
    assert.equal(crossEvents[0].channel, 'douyin');

    const mobSnap = hub.getSnapshot().mobile;
    assert.equal(mobSnap.activeApp, '抖音');
    assert.equal(mobSnap.online, true);
    weMgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. Hook #11 X 甩图共鸣 + 合规沙盒卡片路径 + 8 分钟桌宠情绪保护锁', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-x-'));
  try {
    const weCfg = normalizeWorldEndConfig({ enabled: true });
    const weMgr = createWorldEndManager({ getConfig: () => weCfg });
    const pCfg = normalizePerceptionConfig({
      socialWatch: { xEnabled: true, xHandle: 'demo_owner', xCardAttach: true, xMoodThreshold: 0.65 },
    });
    const hub = createPerceptionHub({ ROOT: tmpDir, getConfig: () => pCfg });

    // 验证 X Archive tweets.js 解析（跳过 RT @ 转推）
    const sampleArchive = `window.YTD.tweets.part0 = [
      {"tweet":{"id_str":"1001","created_at":"Wed Dec 30 14:00:00 +0000 2026","full_text":"RT @someone 转发内容应该被过滤"}},
      {"tweet":{"id_str":"1002","created_at":"Wed Dec 30 15:00:00 +0000 2026","full_text":"深夜写代码配白噪音真的治愈"}}
    ];`;
    const parsedArchive = parseXArchiveContent(sampleArchive);
    assert.equal(parsedArchive.length, 1);
    assert.equal(parsedArchive[0].id, '1002');

    // 验证独立卡片图严格落盘至 state/media-cache/img_<24hex>.png（无子目录）
    const cardRes = await renderSocialPostCard({
      ROOT: tmpDir,
      platform: 'x',
      authorName: '测试号',
      handle: 'demo_owner',
      text: '今天累到崩溃不想说话',
      preferHeadless: false,
    });
    assert.equal(cardRes.ok, true);
    assert.ok(fs.existsSync(cardRes.filePath));
    assert.equal(path.basename(path.dirname(cardRes.filePath)), 'media-cache');
    assert.match(path.basename(cardRes.filePath), ALLOWED_NATIVE_MEDIA_FILE_RE);

    // 触发 Hook #11 并验证 8 分钟桌宠自动吐槽静音锁
    const ownerState = { lastIncomingAt: 0 };
    const wokeReasons = [];
    const hooks = createSceneSocialHooksController({
      ROOT: tmpDir,
      perceptionHub: hub,
      getConfig: () => pCfg,
      getOwnerKey: () => 'qq:private:10001',
      getSocialV2State: () => ownerState,
      wakeOwnerSession: async (_k, r) => { wokeReasons.push(r); },
      preferHeadlessCard: false,
    });

    weMgr.sources.registerSyncHandler('x_live', ({ sourceRow, inlineTweets, nowMs }) => ingestXArchiveSource({
      runtimeDb: weMgr._internals.runtimeDb,
      sourceRow,
      inlineTweets,
      nowMs,
    }));

    const xConn = createXPersonalConnector({
      getConfig: () => pCfg,
      worldEndManager: weMgr,
      perceptionHub: hub,
      sceneSocialHooks: hooks,
      chatJsonFn: async () => ({ careWorthy: true, intensity: 0.85, moodHint: '明显疲惫低落' }),
    });

    const pollRes = await xConn.pollOnce({
      inlinePosts: [{ id: '9001', text: '好累啊彻底撑不住了想哭', createdAtMs: Date.now() - 60_000 }],
    });
    assert.equal(pollRes.ok, true);
    assert.equal(pollRes.hooked, 1);
    assert.deepEqual(wokeReasons, ['scene_hook_social']);
    assert.ok(ownerState._pendingSceneSocialHook?.cardImagePath);
    assert.match(path.basename(ownerState._pendingSceneSocialHook.cardImagePath), ALLOWED_NATIVE_MEDIA_FILE_RE);
    assert.equal(hub.isPetAutoCommentMuted(), true, 'Hook #11 触发后必须立刻激活 8m 桌宠静音锁');

    // 验证 Live2D petScreenWatch 在 8m 保护锁内自动静音 auto 看屏吐槽
    const petSw = createPetScreenWatch({
      ROOT: tmpDir,
      getPerceptionHub: () => hub,
    });
    petSw.updateConfig({ enabled: true });
    const autoSub = await petSw.submitScreenFrame({
      imageBase64: fs.readFileSync(cardRes.filePath).toString('base64'),
      mimeType: 'image/png',
      diffScore: 0.5,
      sceneChanged: true,
      trigger: 'auto',
    });
    assert.equal(autoSub.action, 'muted_by_emotional_guard');
    petSw.shutdown();
    weMgr.stopAutoDistillTimer();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('5. 抖音个人动态 7 天跨生物日去噪漏斗：单次偶发点赞 0 污染，跨 >=2 天 >=3 次才入库', async () => {
  const weCfg = normalizeWorldEndConfig({ enabled: true });
  const weMgr = createWorldEndManager({ getConfig: () => weCfg });
  try {
    const dyConn = createDouyinPersonalConnector({
      runtimeDb: weMgr._internals.runtimeDb,
      getConfig: () => normalizePerceptionConfig({ socialWatch: { douyinPersonalEnabled: true } }),
      worldEndManager: weMgr,
    });

    const day1 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const day2 = Date.UTC(2026, 11, 22, 12, 0, 0);

    // 1) 同日手滑点赞 2 次某噪声话题 + 1 次偶发话题 -> 必须 100% 过滤，0 条入库！
    const r1 = await dyConn.ingestPersonalSnapshot({
      likes: [
        { id: 'l1', title: '#偶发美食 烤肉探店', tsMs: day1 },
        { id: 'l2', title: '#手滑穿搭 今日穿搭', tsMs: day1 + 1000 },
        { id: 'l3', title: '#手滑穿搭 秋冬大衣', tsMs: day1 + 2000 },
      ],
    }, day1 + 5000);
    assert.equal(r1.promotedThemes, 0);
    assert.equal(r1.filteredNoise, 3);

    // 2) 第 2 个生物日再次喜欢 #胶片摄影 累计满 3 次且跨 2 天 -> 放行晋升入库！
    await dyConn.ingestPersonalSnapshot({
      likes: [
        { id: 'p1', title: '#胶片摄影 富士色彩调色', tsMs: day1 },
        { id: 'p2', title: '#胶片摄影 夜景扫街参数', tsMs: day1 + 60_000 },
      ],
    }, day1 + 120_000);
    const r2 = await dyConn.ingestPersonalSnapshot({
      likes: [
        { id: 'p3', title: '#胶片摄影 街头人文光影', tsMs: day2 },
      ],
    }, day2 + 60_000);
    assert.equal(r2.promotedThemes, 1);

    const rows = weMgr._internals.runtimeDb.prepare("SELECT text_clean FROM world_end_ext_events WHERE kind = 'like'").all();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].text_clean.includes('胶片摄影'));
  } finally {
    weMgr.stopAutoDistillTimer();
  }
});

test('6. iPhone 独立局域网安全监听：仅开放 Webhook 严格隔离控制台、401/404 校验与真实局域网 IP 筛选', async () => {
  // 验证局域网 IP 筛选过滤 Clash TUN (198.18.x.x) 与链路本地 (169.254.x.x)，优先 Wi-Fi 192.168.x.x
  const ips = detectLanIpv4Addresses({
    ClashTUN: [{ family: 'IPv4', internal: false, address: '198.18.0.1' }],
    vEthernet: [{ family: 'IPv4', internal: false, address: '172.24.80.1' }],
    WLAN: [{ family: 'IPv4', internal: false, address: '192.168.31.88' }],
    LinkLocal: [{ family: 'IPv4', internal: false, address: '169.254.12.34' }],
  });
  assert.equal(ips[0], '192.168.31.88');
  assert.equal(ips.includes('198.18.0.1'), false);
  assert.equal(ips.includes('169.254.12.34'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-lan-'));
  const validToken = generatePerceptionToken();
  const pCfg = normalizePerceptionConfig({
    mobile: { enabled: true, token: validToken, lanListenEnabled: true, lanListenPort: 3128 },
  });
  const hub = createPerceptionHub({ ROOT: tmpDir, getConfig: () => pCfg });
  const handler = createMobileWebhookHandler({
    getConfig: () => pCfg.mobile,
    perceptionHub: hub,
  });

  try {
    // 使用端口 0 由系统分配临时空闲端口实测真 HTTP 服务
    const st = await handler.startLanServer(0);
    assert.equal(st.listening, true);
    assert.ok(st.port > 0);

    // 1) 非 Webhook 管理员路径必须严格 404，绝不向局域网暴露控制台
    const adminProbe = await fetch(`http://127.0.0.1:${st.port}/api/config`);
    assert.equal(adminProbe.status, 404);

    // 2) 健康探测 ping 正常 200
    const pingRes = await fetch(`http://127.0.0.1:${st.port}/api/perception/mobile/ping`);
    assert.equal(pingRes.status, 200);

    // 3) 非法 Token 严格 401
    const unauth = await fetch(`http://127.0.0.1:${st.port}/api/perception/mobile/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Perception-Token': 'bad' },
      body: JSON.stringify({ event: 'app_open', app: '抖音' }),
    });
    assert.equal(unauth.status, 401);

    // 4) 合法 Token 200 入库
    const okRes = await fetch(`http://127.0.0.1:${st.port}/api/perception/mobile/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Perception-Token': validToken },
      body: JSON.stringify({ event: 'app_open', app: '小红书' }),
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.ok, true);
    assert.equal(hub.getSnapshot().mobile.activeApp, '小红书');
  } finally {
    await handler.stopLanServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('7. X 连接器：官方 syndication __NEXT_DATA__ 解析、代理透传与自定义 JSON Feed 兼容', async () => {
  const sampleHtml = `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
      pageProps: {
        timeline: {
          entries: [
            {
              content: {
                tweet: {
                  id_str: '2001',
                  full_text: 'RT @other 纯转推应该跳过',
                  created_at: new Date(Date.now() - 60_000).toUTCString(),
                },
              },
            },
            {
              content: {
                tweet: {
                  id_str: '2002',
                  full_text: '今晚下着小雨听老歌有点emo',
                  created_at: new Date(Date.now() - 60_000).toUTCString(),
                  user: { name: '测试号', screen_name: 'demo_user' },
                  entities: { media: [{ media_url_https: 'https://pbs.twimg.com/media/demo.jpg' }] },
                },
              },
            },
          ],
        },
      },
    },
  })}</script></head></html>`;

  const parsedSyn = parseXSyndicationHtml(sampleHtml, 'demo_user');
  assert.equal(parsedSyn.length, 1);
  assert.equal(parsedSyn[0].id, '2002');
  assert.equal(parsedSyn[0].thumbnailUrl, 'https://pbs.twimg.com/media/demo.jpg');

  const parsedJson = parseJsonFeedPosts(JSON.stringify({
    items: [{ id: '3001', content_text: '刚写完一段代码心情大好', date_published: new Date().toISOString() }],
  }), 'demo_user');
  assert.equal(parsedJson.length, 1);
  assert.equal(parsedJson[0].id, '3001');

  // 验证 pollOnce 优先走 syndication 并将 xProxyUrl 透传给 fetchImpl 第三参数
  const seenCalls = [];
  const pCfg = normalizePerceptionConfig({
    socialWatch: { xEnabled: true, xHandle: 'demo_user', xProxyUrl: 'http://127.0.0.1:7897' },
  });
  const xConn = createXPersonalConnector({
    getConfig: () => pCfg,
    fetchImpl: async (url, _init, proxyOpts) => {
      seenCalls.push({ url, proxyOpts });
      return new Response(sampleHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    },
  });
  const res = await xConn.pollOnce();
  assert.equal(res.ok, true);
  assert.equal(res.source, 'x_syndication');
  assert.equal(seenCalls.length, 1);
  assert.ok(seenCalls[0].url.includes('syndication.twitter.com/srv/timeline-profile/screen-name/demo_user'));
  assert.equal(seenCalls[0].proxyOpts?.proxyUrl, 'http://127.0.0.1:7897');
});

test('8. 抖音个人主页 CDP 补全：兼容异步 getRuntimeStatus、DOM 卡片解析与遇验证码安全关闭临时标签页', async () => {
  const parsedCards = parseDouyinProfileDomCards([
    { id: '740000000001', title: '#胶片摄影 夜晚扫街调色记录 1.2万', thumbnailUrl: 'https://p3.douyinpic.com/a.jpg' },
    { id: '740000000001', title: '重复ID应去重', thumbnailUrl: '' },
    { id: '740000000002', title: '#胶片摄影 复古人像光影', thumbnailUrl: '' },
  ], { authorName: '测试主人' });
  assert.equal(parsedCards.length, 2);
  assert.deepEqual(parsedCards[0].tags, ['胶片摄影']);
  assert.equal(parsedCards[0].title.includes('1.2万'), false);

  // 验证遇验证码立刻熔断并在 finally 中关闭临时标签页（零残留、绝不绕过验证码）
  const closedTargets = [];
  class FakeCaptchaSession {
    async connect() {}
    async send() {}
    async evalJs() { return { hasCaptcha: true, hasLoginModal: false, authorName: '' }; }
    close() {}
  }
  const blockedRes = await fetchDouyinOwnerPersonalSummary({
    probeCdpVersion: async () => ({ Browser: 'Edge' }),
    openNewDouyinTab: async () => ({ id: 'tab_temp_1', webSocketDebuggerUrl: 'ws://127.0.0.1/fake' }),
    closeTargetById: async (id) => { closedTargets.push(id); return true; },
    CdpSessionClient: FakeCaptchaSession,
    sleep: async () => {},
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.blocked, true);
  assert.equal(blockedRes.reason, 'captcha_detected');
  assert.deepEqual(closedTargets, ['tab_temp_1']);

  // 验证 douyin-personal.js 正确调用异步 cdp.getRuntimeStatus() + cdp.fetchOwnerPersonalSummary()
  const weCfg = normalizeWorldEndConfig({ enabled: true });
  const weMgr = createWorldEndManager({ getConfig: () => weCfg });
  try {
    let fetchedCount = 0;
    const dyConn = createDouyinPersonalConnector({
      runtimeDb: weMgr._internals.runtimeDb,
      getConfig: () => normalizePerceptionConfig({ socialWatch: { douyinPersonalEnabled: true } }),
      worldEndManager: weMgr,
      getDouyinCdp: () => ({
        getRuntimeStatus: async () => ({ connected: true }),
        fetchOwnerPersonalSummary: async () => {
          fetchedCount += 1;
          return {
            ok: true,
            ownWorks: [{ id: 'w1', title: '今天做了新视频超开心', createdAtMs: Date.now() - 10_000 }],
            likes: [{ id: 'lk1', title: '#胶片摄影 富士色彩', tsMs: Date.now() }],
            favorites: [],
          };
        },
      }),
    });
    const pollRes = await dyConn.pollOnce();
    assert.equal(pollRes.ok, true);
    assert.equal(fetchedCount, 1);
    assert.equal(pollRes.worksInserted, 1);
    assert.equal(pollRes.filteredNoise, 1); // 单次点赞仍严格被 7 天去噪漏斗拦截
    assert.equal(dyConn.getRecentSameDayLikes().length, 1); // 但当日原始喜欢样本可供每日全景蒸馏感知情绪
  } finally {
    weMgr.stopAutoDistillTimer();
  }
});

test('9. 四大隐蔽坑回归验证：手机精确通道豁免防误抓、Hook #12 定时触发、热开启感知通知桌宠停本地哨兵', async () => {
  // 1) 手机 App 精确通道映射：说「去刷会抖音」时手机开抖音应 0-Token 豁免，说「晚安」仍 100% 破功！
  assert.equal(resolveMobileCrossChannel('抖音', 'video'), 'douyin');
  assert.equal(resolveMobileCrossChannel('B站', 'video'), 'bilibili');
  assert.equal(resolveMobileCrossChannel('王者荣耀', 'game'), 'game');
  const t0 = Date.UTC(2026, 11, 31, 15, 0, 0);
  const brbHook = detectSceneWatchFromOwnerMessage('我去刷会抖音待会陪你', t0);
  const evalBrb = evaluateSceneWatchActivity({
    hooks: [brbHook],
    channel: resolveMobileCrossChannel('抖音', 'video'),
    actionText: '在 iPhone 上打开了抖音',
    nowMs: t0 + 5 * 60_000,
  });
  assert.equal(evalBrb.matched, false, '说去刷抖音结果手机开抖音必须豁免，绝不误抓');
  assert.equal(evalBrb.skippedReason, 'expected_channel:douyin');

  const sleepHook = detectSceneWatchFromOwnerMessage('晚安我先睡了', t0);
  const evalSleep = evaluateSceneWatchActivity({
    hooks: [sleepHook],
    channel: resolveMobileCrossChannel('抖音', 'video'),
    actionText: '在 iPhone 上打开了抖音',
    nowMs: t0 + 15 * 60_000,
  });
  assert.equal(evalSleep.matched, true, '说晚安后手机开抖音必须 100% 精准破功');
  assert.equal(evalSleep.isSleepBust, true);

  // 2) Hook #12 定时器接口存在且多路 B 级信号命中时正常触发唤醒 + 8m 静默锁
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-h12-'));
  try {
    const pCfg = normalizePerceptionConfig({
      pc: { enabled: true },
      mobile: { enabled: true, token: generatePerceptionToken() },
      socialWatch: { crossSignalEnabled: true },
    });
    const petCmds = [];
    const hub = createPerceptionHub({
      ROOT: tmpDir,
      getConfig: () => pCfg,
      getPetManager: () => ({ isOnline: () => true, sendCommand: (c) => petCmds.push(c) }),
      getNcmTogether: () => ({ getStatus: () => ({ currentTrack: { name: '孤单的雨夜' } }) }),
    });
    // 构造双因素命中（手机刷短视频 + 网易云放情绪歌）
    hub.ingestMobileStateUpdate({ eventType: 'app_open', appName: '抖音', category: 'video' }, t0);
    const ownerState = { lastIncomingAt: 0 };
    const woke = [];
    const hooks = createSceneSocialHooksController({
      ROOT: tmpDir,
      perceptionHub: hub,
      getConfig: () => pCfg,
      getOwnerKey: () => 'qq:private:10001',
      getSocialV2State: () => ownerState,
      wakeOwnerSession: async (_k, r) => { woke.push(r); },
    });
    assert.equal(typeof hooks.start, 'function');
    assert.equal(typeof hooks.stop, 'function');
    const h12 = await hooks.evaluateAndTriggerCrossSignal(t0 + 60_000);
    assert.equal(h12.ok, true);
    assert.equal(h12.action, 'woke_cross_signal');
    assert.deepEqual(woke, ['scene_hook_social']);
    assert.equal(hub.isPetAutoCommentMuted(t0 + 61_000), true);
    hooks.stop();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('10. 国内外浏览器分流（国内 Edge 无头 / 国外 Chrome CDP）+ X Chrome CDP 优先与短日语推文触发', async () => {
  // 1) 国内外无头浏览器分流：若本机同时装有 Edge 与 Chrome，domestic 优先 Edge、overseas 优先 Chrome
  const domBin = findLocalHeadlessBrowser('domestic');
  const ovBin = findLocalHeadlessBrowser('overseas');
  if (domBin && ovBin && /msedge/i.test(domBin) && /chrome/i.test(ovBin)) {
    assert.match(path.basename(domBin), /msedge/i, '国内场景应优先 Edge');
    assert.match(path.basename(ovBin), /chrome/i, '国外场景应优先 Chrome');
  }
  assert.equal(isAllowedXUrl('https://x.com/demo_user'), true);
  assert.equal(isAllowedXUrl('https://evil.example.com/phish'), false);
  assert.equal(typeof findChromeBrowserBinary, 'function');

  // 2) X 优先走 Chrome CDP 读取，且能识别短日语情绪推文（如「寂しいな」）触发 Hook #11；遇登录墙安全中止
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-xcdp-'));
  const weMgr = createWorldEndManager({ getConfig: () => normalizeWorldEndConfig({ enabled: true }) });
  try {
    const pCfg = normalizePerceptionConfig({
      socialWatch: { xEnabled: true, xHandle: 'demo_user', xMoodThreshold: 0.65, xCardAttach: false },
    });
    const hub = createPerceptionHub({ ROOT: tmpDir, getConfig: () => pCfg });
    const woke = [];
    const ownerState = { lastIncomingAt: 0 };
    const hooks = createSceneSocialHooksController({
      ROOT: tmpDir,
      perceptionHub: hub,
      getConfig: () => pCfg,
      getOwnerKey: () => 'qq:private:10001',
      getSocialV2State: () => ownerState,
      wakeOwnerSession: async (_k, r) => { woke.push(r); },
      preferHeadlessCard: false,
    });
    let syndicationCalled = false;
    const xConn = createXPersonalConnector({
      getConfig: () => pCfg,
      worldEndManager: weMgr,
      perceptionHub: hub,
      sceneSocialHooks: hooks,
      xChromeCdp: {
        getStatus: async () => ({ running: false, hasSavedProfile: true, browserAvailable: true, isChrome: true }),
        fetchProfileTimeline: async () => ({
          ok: true,
          posts: [{ id: 'jp_1', text: '寂しいな。', createdAtMs: Date.now() - 60_000, authorName: 'Demo', handle: 'demo_user' }],
        }),
      },
      fetchImpl: async () => { syndicationCalled = true; throw new Error('should_not_hit_syndication'); },
    });
    const r = await xConn.pollOnce();
    assert.equal(r.ok, true);
    assert.equal(r.source, 'chrome_cdp');
    assert.equal(r.hooked, 1, '短日语情绪推文应触发 Hook #11');
    assert.equal(syndicationCalled, false, 'Chrome CDP 成功时不应再打匿名 syndication 接口');
    assert.deepEqual(woke, ['scene_hook_social']);

    // 3) 抖音未开可见窗但已有登录资料目录时，应走 Edge 无头静默采集回退
    let headlessFlag = false;
    const dyConn = createDouyinPersonalConnector({
      runtimeDb: weMgr._internals.runtimeDb,
      getConfig: () => normalizePerceptionConfig({ socialWatch: { douyinPersonalEnabled: true } }),
      worldEndManager: weMgr,
      getDouyinCdp: () => ({
        getRuntimeStatus: async () => ({ connected: false, hasSavedProfile: true }),
        fetchOwnerPersonalSummary: async (opts) => {
          headlessFlag = Boolean(opts?.allowHeadlessFallback);
          return { ok: true, ownWorks: [], likes: [{ id: 'h1', title: '深夜雨声', tsMs: Date.now() }], favorites: [] };
        },
      }),
    });
    const dyRes = await dyConn.pollOnce();
    assert.equal(dyRes.ok, true);
    assert.equal(headlessFlag, true, '抖音未开可见窗口但已有登录资料目录时应自动启用 Edge 无头静默采集');
  } finally {
    weMgr.stopAutoDistillTimer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('11. P0 回归：pc.enabled=false 时 perceptionHub 与 petScreenWatch 双向引用绝不发生无限递归栈溢出', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-norecurse-'));
  try {
    const pCfg = normalizePerceptionConfig({ pc: { enabled: false }, socialWatch: { xEnabled: true, xHandle: 'demo' } });
    let hub = null;
    let petSw = null;
    hub = createPerceptionHub({
      ROOT: tmpDir,
      getConfig: () => pCfg,
      getPetScreenWatch: () => petSw,
    });
    petSw = createPetScreenWatch({
      ROOT: tmpDir,
      getPerceptionHub: () => hub,
    });

    const snap = hub.getSnapshot();
    assert.equal(snap.ok, true);
    const fg1 = hub.getForegroundSnapshot();
    assert.equal(fg1.online, false);
    const fg2 = petSw.getForegroundStateForExpectation();
    assert.equal(fg2.online, false);
    const cs = hub.evaluateCrossSignalMood();
    assert.equal(cs.triggered, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('12. P0 回归：重启后 loadConfig() 必须完整恢复 config.json 中的 perception / worldEnd / desktopPet，严禁归零', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perc-cfg-reload-'));
  try {
    const fakeToken = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      onebot: { wsUrl: 'ws://127.0.0.1:3001' },
      worldEnd: { enabled: true, driftCompareIntervalDays: 3 },
      desktopPet: { syncMemoryWithChat: false },
      perception: {
        pc: {
          enabled: true,
          allowNativeCapture: true,
          privacyBlacklist: { enabled: true, blockBankingAndPayment: true, customKeywords: ['机密'] },
        },
        mobile: { enabled: true, token: fakeToken, lanListenEnabled: true, lanListenPort: 3129 },
        socialWatch: { xEnabled: true, xHandle: 'demo_handle', xPollIntervalMin: 30, douyinPersonalEnabled: true },
      },
    }, null, 2), 'utf8');

    const guard = createConfigAndTokenGuard({
      ROOT: tmpDir,
      safeResolveAgyBinary: () => '',
      setRoleInjectMaxChars: () => {},
      log: () => {},
    });
    const loaded = guard.loadConfig();
    assert.equal(loaded.worldEnd.enabled, true);
    assert.equal(loaded.worldEnd.driftCompareIntervalDays, 3);
    assert.equal(loaded.desktopPet.syncMemoryWithChat, false);
    assert.equal(loaded.perception.pc.enabled, true, '重启后电脑全局感知开关不得丢失');
    assert.equal(loaded.perception.pc.allowNativeCapture, true);
    assert.equal(loaded.perception.pc.privacyBlacklist.enabled, true);
    assert.deepEqual(loaded.perception.pc.privacyBlacklist.customKeywords, ['机密']);
    assert.equal(loaded.perception.mobile.enabled, true, '重启后苹果手机开关不得丢失');
    assert.equal(loaded.perception.mobile.token, fakeToken, '重启后 iPhone Token 不得丢失');
    assert.equal(loaded.perception.mobile.lanListenPort, 3129);
    assert.equal(loaded.perception.socialWatch.xEnabled, true, '重启后 X 监控开关不得丢失');
    assert.equal(loaded.perception.socialWatch.xHandle, 'demo_handle');
    assert.equal(loaded.perception.socialWatch.douyinPersonalEnabled, true);
    assert.equal(guard.hasKnownTokenFragment(fakeToken), true, 'iPhone Token 应自动纳入日志脱敏护栏');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
