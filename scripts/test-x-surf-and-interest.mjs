/**
 * 模块 A/B/C 综合单测：抖音双向防冲突、公开记忆兴趣反哺防火墙、X 自主刷推三层热度 & 推文读图权限隔离
 * 运行：node --test scripts/test-x-surf-and-interest.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDouyinPersonalConnector } from '../src/world-end/connectors/douyin-personal.js';
import {
  collectPublicInterestSeeds,
  computeContentResonance,
} from '../src/autonomy/interest-feed.js';
import { createMoodEngineController } from '../src/autonomy/mood-engine.js';
import {
  parseXStatusUrl,
  normalizeXWatchlist,
  createXWatchAndReaderController,
} from '../src/perception/x-watch-and-reader.js';
import { createPerceptionRoutes } from '../src/routes/perception.js';
import { resolveMcpToolRegistrationPolicy } from '../src/mcp-onebot-safe.js';
import { sniffWakePromptIntents, buildXPromptHints } from '../src/v2-hybrid-speedup.js';

function makeTmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-x-interest-'));
}

test('T1: 抖音 8h 个人点赞采集与自驱刷抖音双向温和让路（defer -> onAutonomousWatchStopped 立即补跑）', async () => {
  let watchRunning = true;
  let pollExecuted = 0;

  const conn = createDouyinPersonalConnector({
    runtimeDb: { prepare: () => ({ run: () => ({ changes: 1 }) }) },
    worldEndManager: {
      sources: {
        list: () => [{ sourceId: 'src_dy_test', provider: 'douyin_personal' }],
      },
    },
    getConfig: () => ({
      socialWatch: { douyinPersonalEnabled: true, douyinPollIntervalHours: 8 },
    }),
    getDouyinWatch: () => ({
      getWatchSnapshot: () => ({ runtime: { running: watchRunning } }),
    }),
    getDouyinCdp: () => ({
      getRuntimeStatus: async () => ({ connected: true }),
      fetchOwnerPersonalSummary: async () => {
        pollExecuted += 1;
        return { ok: true, likes: [{ id: 'v1', title: '机械键盘客制化轴体测评', author: 'UP' }], favorites: [], ownWorks: [] };
      },
    }),
  });

  // 自主刷抖音进行中 -> 8h 定时温和让路，不抢占 Edge
  const deferred = await conn.pollOnce();
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.reason, 'yield_to_active_watch');
  assert.equal(conn.hasPendingPoll(), true);
  assert.equal(pollExecuted, 0);

  // 自主刷抖音结束后回调 -> 自动补跑此前挂起的 8h 采集
  watchRunning = false;
  const resumed = await conn.onAutonomousWatchStopped({ delayMs: 0 });
  assert.equal(resumed.ok, true);
  assert.equal(pollExecuted, 1);
  assert.equal(conn.hasPendingPoll(), false);
});

test('T2: 公开记忆兴趣反哺三道隐私防火墙 + 用户一键屏蔽词生效', () => {
  const fakeSqlite = {
    getSnapshot: () => ({
      cards: [
        { visibility: 'global', scope: 'global', tier: 'L0', tags: ['机械键盘', '猫咪', '支付宝密码'], updatedAt: Date.now() },
        { visibility: 'private', scope: 'owner_private', tier: 'L0', tags: ['私密情感测试词'], updatedAt: Date.now() },
      ],
    }),
  };
  const fakeWorldEnd = {
    getState: () => ({
      ownerProfile: [
        { status: 'confirmed', category: 'interest', title: '「手冲咖啡」', text: '' },
        { status: 'confirmed', category: 'emotion', title: '「焦虑崩溃」', text: '' },
        { status: 'candidate', category: 'interest', title: '「未确认词」', text: '' },
      ],
    }),
  };
  const fakeDouyinPersonal = {
    getPromotedThemes: () => [{ themeKey: '高达模型' }],
  };

  const res = collectPublicInterestSeeds({
    sqliteMemory: fakeSqlite,
    worldEndManager: fakeWorldEnd,
    douyinPersonal: fakeDouyinPersonal,
    xWatchlist: [{ kind: 'topic', target: '显卡', priority: 'focus' }],
    blockedKeywords: ['猫咪'],
  });

  const terms = res.seeds.map((s) => s.term);
  assert.ok(terms.includes('机械键盘'));
  assert.ok(terms.includes('手冲咖啡'));
  assert.ok(terms.includes('高达模型'));
  assert.ok(terms.includes('显卡'));
  // 隐私词 / 私聊卡 / 情绪卡 / 用户手动屏蔽词均被物理拦截
  assert.ok(!terms.some((t) => t.includes('密码') || t.includes('私密') || t.includes('焦虑') || t.includes('未确认') || t === '猫咪'));
});

test('T3: 废除 X 独立三层热度分流 — 同一条高共鸣推文完全由心情引擎裁决 + 关注清单轮转持久化 + 失败退避不倒置', async () => {
  const tmpRoot = makeTmpRoot();
  const enqueued = [];
  const savedWatchlists = [];
  const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(400, 0x42)]);
  const kvMap = new Map();
  const moodCtrl = createMoodEngineController({
    repo: { getKv: (k) => kvMap.get(k), setKv: (k, v) => kvMap.set(k, v) },
  });

  let currentWatchlist = [
    { id: 'w1', kind: 'user', target: 'focus_dev', priority: 'focus', createdAtMs: 1000, lastCheckedAtMs: 0 },
    { id: 'w2', kind: 'user', target: 'dev_two', priority: 'normal', createdAtMs: 1000, lastCheckedAtMs: 0 },
    { id: 'w3', kind: 'user', target: 'dev_three', priority: 'normal', createdAtMs: 1000, lastCheckedAtMs: 0 },
  ];
  const polledHandles = [];
  let forceLoginWall = false;

  const ctrl = createXWatchAndReaderController({
    ROOT: tmpRoot,
    getConfig: () => ({
      socialWatch: {
        xEnabled: true,
        xBrowseHome: false,
        xWatchlist: currentWatchlist,
      },
    }),
    saveWatchlist: async (next) => {
      currentWatchlist = next;
      savedWatchlists.push(next);
    },
    xChromeCdp: {
      fetchTimelineFeed: async ({ mode, handle }) => {
        if (forceLoginWall) {
          return { ok: false, loginRequired: true, reason: 'login_wall', error: '请先登录 X' };
        }
        if (mode === 'profile') polledHandles.push(handle);
        if (handle === 'focus_dev') {
          return {
            ok: true,
            posts: [
              {
                id: '1900000001',
                url: 'https://x.com/focus_dev/status/1900000001',
                handle: 'focus_dev',
                authorName: 'Focus Dev',
                text: '新发布的机械键盘限量套件实拍来了！',
                images: ['https://pbs.twimg.com/media/TestPhoto123.jpg'],
                likes: 12000,
              },
            ],
          };
        }
        return {
          ok: true,
          posts: [
            {
              id: `1900000_${handle}`,
              url: `https://x.com/${handle}/status/19000001`,
              handle,
              authorName: handle,
              text: '今天路上买了杯美式咖啡',
              images: [],
              likes: 5,
            },
          ],
        };
      },
    },
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => fakePng,
    }),
    getInterestSeeds: () => [
      { term: '机械键盘', score: 0.9, isCoreL0: true, recentBoost: true },
    ],
    enqueueThought: (t) => enqueued.push(t),
    evaluateSurfWithMood: (o) => moodCtrl.evaluateSurfStimulus(o),
  });

  // 1) 平稳心境下刷到重点博主 + 核心兴趣 -> 心情引擎点燃并裁决 excited_share（原图落盘合规沙盒）
  const t1 = Date.UTC(2027, 0, 1, 14, 0, 0);
  const r1 = await ctrl.runAutonomousXSurf({ allowBrowseHome: false, nowMs: t1 });
  assert.equal(r1.ok, true);
  assert.equal(r1.action, 'excited_share');
  assert.equal(r1.tier, undefined, '绝不应残留旧三层热度 tier 字段');
  const hotThought = enqueued.find((t) => t.category === 'x_share_hot');
  assert.ok(hotThought?.evidence?.cardImagePath);
  assert.match(path.basename(hotThought.evidence.cardImagePath), /^img_[0-9a-f]{24}\.(?:png|jpg|webp)$/);
  assert.ok(fs.existsSync(hotThought.evidence.cardImagePath));

  // 2) 验证 lastCheckedAtMs 持久化轮转：第 2 轮必须轮到第 3 个博主 dev_three
  assert.equal(savedWatchlists.length, 1);
  const r2 = await ctrl.runAutonomousXSurf({ allowBrowseHome: false, nowMs: t1 + 60_000 });
  assert.equal(r2.ok, true);
  assert.ok(polledHandles.includes('dev_three'), `关注清单未持久化轮转到第 3 位博主: ${polledHandles.join(',')}`);

  // 3) 同一条高共鸣重点推文，但猫猫此刻正处于 P0 共情牵挂 -> 心情引擎压制兴奋，裁决 silent_digest（不跳戏甩图）
  moodCtrl.emitEvent({ type: 'owner_mood_distressed', scope: 'owner_private', nowMs: t1 + 120_000 }, { ownerDistressed: true });
  const rEmpathy = await ctrl.runAutonomousXSurf({
    inlineCandidates: [{
      id: '1900009999',
      url: 'https://x.com/focus_dev/status/1900009999',
      handle: 'focus_dev',
      authorName: 'Focus Dev',
      text: '机械键盘旗舰版限量开售',
      images: ['https://pbs.twimg.com/media/TestPhoto999.jpg'],
      likes: 20000,
    }],
    nowMs: t1 + 125_000,
  });
  assert.equal(rEmpathy.ok, true);
  assert.equal(rEmpathy.action, 'silent_digest');

  // 4) 登录墙/抓取全失败 -> 必须返回 ok:false + loginRequired:true，防限流语义倒置
  forceLoginWall = true;
  const rFail = await ctrl.runAutonomousXSurf({ allowBrowseHome: false, nowMs: t1 + 180_000 });
  assert.equal(rFail.ok, false);
  assert.equal(rFail.loginRequired, true);

  // 5) 客观共鸣度纯函数无 tier 字段
  const resObj = computeContentResonance({ text: '机械键盘真好看', seeds: [{ term: '机械键盘', isCoreL0: true }] });
  assert.ok(resObj.resonance > 0.5);
  assert.equal('tier' in resObj, false);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('T4: qq_read_x_tweet 群聊与主人私聊均放行，qq_x_watchlist_manage 群聊严格 403 拦截', async () => {
  const tmpRoot = makeTmpRoot();
  const savedLists = [];
  const fakeJpg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 0x11)]);

  const xWatch = createXWatchAndReaderController({
    ROOT: tmpRoot,
    getConfig: () => ({ socialWatch: { xWatchlist: savedLists.at(-1) || [] } }),
    saveWatchlist: async (list) => savedLists.push(list),
    fetchImpl: async (url) => {
      if (String(url).includes('api.fxtwitter.com')) {
        return {
          ok: true,
          json: async () => ({
            tweet: {
              id: '1888888888',
              text: 'Hello from fxtwitter test!',
              author: { screen_name: 'openai', name: 'OpenAI' },
              media: { photos: [{ url: 'https://pbs.twimg.com/media/AbCdEf.jpg' }] },
            },
          }),
        };
      }
      return {
        ok: true,
        headers: { get: () => 'image/jpeg' },
        arrayBuffer: async () => fakeJpg,
      };
    },
  });

  const handler = createPerceptionRoutes({
    xWatchAndReader: xWatch,
    resolveAgentTokenIdentity: (tok) => (
      tok === 'owner_tok'
        ? { valid: true, kind: 'qq-owner' }
        : (tok === 'group_tok' ? { valid: true, kind: 'qq-group' } : { valid: false })
    ),
    isOwnerAgentToken: (tok) => tok === 'owner_tok',
  });

  const invoke = async (pathname, tok, body) => {
    let outStatus = 200;
    let outData = null;
    await handler(
      { method: 'POST', headers: tok ? { 'x-agent-token': tok } : {} },
      {},
      new URL(`http://127.0.0.1${pathname}`),
      {
        readBody: async () => body,
        sendJson: (d, st = 200) => { outData = d; outStatus = st; },
      },
    );
    return { status: outStatus, data: outData };
  };

  // 1) 群聊读推文链接 -> 200 放行且配图落盘合规沙盒
  const grpRead = await invoke('/api/perception/agent/x-read', 'group_tok', {
    url: 'https://x.com/openai/status/1888888888',
  });
  assert.equal(grpRead.status, 200);
  assert.equal(grpRead.data.ok, true);
  assert.equal(grpRead.data.localImages.length, 1);
  assert.match(path.basename(grpRead.data.localImages[0].filePath), /^img_[0-9a-f]{24}\.jpg$/);

  // 2) 无效令牌 -> 403
  const badRead = await invoke('/api/perception/agent/x-read', 'invalid_tok', {
    url: 'https://x.com/openai/status/1888888888',
  });
  assert.equal(badRead.status, 403);

  // 3) 群聊试图改 X 关注清单 -> 403 Fail-Closed
  const grpWatch = await invoke('/api/perception/agent/x-watchlist', 'group_tok', {
    action: 'add',
    kind: 'user',
    target: 'elonmusk',
  });
  assert.equal(grpWatch.status, 403);

  // 4) 主人私聊增删 X 关注清单 -> 200 成功
  const ownWatch = await invoke('/api/perception/agent/x-watchlist', 'owner_tok', {
    action: 'add',
    kind: 'user',
    target: '@elonmusk',
    priority: 'focus',
  });
  assert.equal(ownWatch.status, 200);
  assert.equal(ownWatch.data.items.length, 1);
  assert.equal(ownWatch.data.items[0].target, 'elonmusk');
  assert.equal(ownWatch.data.items[0].priority, 'focus');

  // 5) MCP 策略门控 + 0-Token 意图嗅探验证
  const grpPolicyWatch = resolveMcpToolRegistrationPolicy('qq_x_watchlist_manage', { selfKey: 'group:12345' });
  assert.equal(grpPolicyWatch.allowed, false);
  const grpPolicyReadIdle = resolveMcpToolRegistrationPolicy('qq_read_x_tweet', {
    selfKey: 'group:12345',
    mcpProfile: 'group_readonly',
    allowedCategories: 'poke',
  });
  assert.equal(grpPolicyReadIdle.allowed, false);
  const grpPolicyReadActive = resolveMcpToolRegistrationPolicy('qq_read_x_tweet', {
    selfKey: 'group:12345',
    mcpProfile: 'group_readonly',
    allowedCategories: 'poke,xRead',
  });
  assert.equal(grpPolicyReadActive.allowed, true);

  const sniffIdle = sniffWakePromptIntents({ contextQuery: '今晚吃什么' });
  assert.equal(sniffIdle.needsXRead, false);
  const sniffLink = sniffWakePromptIntents({ contextQuery: '快看这条 https://x.com/openai/status/1888888888' });
  assert.equal(sniffLink.needsXRead, true);
  assert.equal(parseXStatusUrl('https://twitter.com/openai/status/1888888888')?.statusId, '1888888888');
  assert.equal(normalizeXWatchlist([{ kind: 'user', target: '@OpenAI' }])[0].target, 'OpenAI');

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('T5: qq_browse_x 主动刷推荐流/搜索(top|live)/博主主页、45s 缓存、xBrowseHome 门控与群聊 403 隔离', async () => {
  const cdpCalls = [];
  let browseHomeEnabled = true;
  let fakeNow = 1_700_000_000_000;

  const xWatch = createXWatchAndReaderController({
    getConfig: () => ({ socialWatch: { xBrowseHome: browseHomeEnabled } }),
    now: () => fakeNow,
    xChromeCdp: {
      fetchTimelineFeed: async (opts) => {
        cdpCalls.push(opts);
        if (opts.mode === 'search') {
          return {
            ok: true,
            posts: [
              { id: '9001', url: 'https://x.com/dev/status/9001', authorName: 'Dev', handle: 'dev', text: `关于 ${opts.query} 的热门讨论 (${opts.tab})`, createdAtMs: fakeNow - 120_000, likeText: '320', images: ['https://pbs.twimg.com/media/a.jpg'] },
            ],
          };
        }
        if (opts.mode === 'profile') {
          return {
            ok: true,
            posts: [
              { id: '9002', url: `https://x.com/${opts.handle}/status/9002`, authorName: opts.handle, handle: opts.handle, text: '博主最新动态', createdAtMs: fakeNow - 300_000, likeText: '1.2K', images: [] },
            ],
          };
        }
        return {
          ok: true,
          posts: [
            { id: '9003', url: 'https://x.com/homeuser/status/9003', authorName: 'HomeUser', handle: 'homeuser', text: '首页推荐流测试动态', createdAtMs: fakeNow - 60_000, likeText: '88', images: [] },
          ],
        };
      },
    },
  });

  const handler = createPerceptionRoutes({
    xWatchAndReader: xWatch,
    isOwnerAgentToken: (tok) => tok === 'owner_tok',
  });

  const invoke = async (tok, body) => {
    let outStatus = 200;
    let outData = null;
    await handler(
      { method: 'POST', headers: tok ? { 'x-agent-token': tok } : {} },
      {},
      new URL('http://127.0.0.1/api/perception/agent/x-browse'),
      {
        readBody: async () => body,
        sendJson: (d, st = 200) => { outData = d; outStatus = st; },
      },
    );
    return { status: outStatus, data: outData };
  };

  // 1) 群聊 / 非主人调用 -> 严格 403 Fail-Closed
  const grpRes = await invoke('group_tok', { mode: 'home' });
  assert.equal(grpRes.status, 403);

  // 2) 主人私聊刷首页推荐流 -> 200 成功，二次命中 45s 短缓存，forceRefresh 穿透缓存
  const home1 = await invoke('owner_tok', { mode: 'home', limit: 5 });
  assert.equal(home1.status, 200);
  assert.equal(home1.data.ok, true);
  assert.equal(home1.data.fromCache, false);
  assert.equal(home1.data.posts.length, 1);
  assert.equal(home1.data.posts[0].id, '9003');

  const home2 = await invoke('owner_tok', { mode: 'home', limit: 5 });
  assert.equal(home2.data.fromCache, true);
  assert.equal(cdpCalls.length, 1);

  const home3 = await invoke('owner_tok', { mode: 'home', limit: 5, forceRefresh: true });
  assert.equal(home3.data.fromCache, false);
  assert.equal(cdpCalls.length, 2);

  // 3) 主人私聊搜索（默认 top 热门，支持 live 最新）与看博主主页
  const searchTop = await invoke('owner_tok', { mode: 'search', query: '#反重力' });
  assert.equal(searchTop.status, 200);
  assert.equal(searchTop.data.tab, 'top');
  assert.equal(searchTop.data.posts[0].imageCount, 1);
  assert.equal(cdpCalls.at(-1).tab, 'top');
  assert.equal(cdpCalls.at(-1).query, '反重力');

  const searchLive = await invoke('owner_tok', { mode: 'search', query: 'AI', tab: 'live' });
  assert.equal(searchLive.status, 200);
  assert.equal(searchLive.data.tab, 'live');
  assert.equal(cdpCalls.at(-1).tab, 'live');

  const profRes = await invoke('owner_tok', { mode: 'profile', handle: '@openai' });
  assert.equal(profRes.status, 200);
  assert.equal(profRes.data.handle, 'openai');

  // 4) 控制台关闭 xBrowseHome 时仅拦截 home，不影响 search
  browseHomeEnabled = false;
  const homeBlocked = await invoke('owner_tok', { mode: 'home' });
  assert.equal(homeBlocked.status, 400);
  assert.equal(homeBlocked.data.reason, 'x_browse_home_disabled');
  const searchStillOk = await invoke('owner_tok', { mode: 'search', query: 'Claude' });
  assert.equal(searchStillOk.status, 200);

  // 5) MCP 策略隔离与提示词引导校验
  assert.equal(resolveMcpToolRegistrationPolicy('qq_browse_x', { selfKey: 'group:12345' }).allowed, false);
  assert.equal(resolveMcpToolRegistrationPolicy('qq_browse_x', { mcpHost: 'client-ls', selfKey: '' }).allowed, true);
  assert.match(buildXPromptHints({ contextQuery: '老婆你现在能自己刷X吗', isOwnerPrivate: true }), /qq_browse_x/);
  assert.match(buildXPromptHints({ contextQuery: '帮我在推特上搜一下反重力', isOwnerPrivate: true }), /qq_browse_x/);
  assert.equal(buildXPromptHints({ contextQuery: '帮我在推特上搜一下反重力', isOwnerPrivate: false }).includes('qq_browse_x'), false);
});
