/**
 * 三平台统一冲浪引擎、X 互动护栏与冲浪学梗四级闭环自动化测试
 * (scripts/test-unified-surf-and-memes.mjs)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openAutonomyDb, createAutonomyRepository } from '../src/autonomy/autonomy-db.js';
import { createDefaultAutonomyV3Config, normalizeAutonomyV3Config } from '../src/autonomy/drive-engine.js';
import {
  createUnifiedSurfEngine,
  createVideoBudgetTracker,
  evaluateVideoBudgetStep,
  isLowQualityOrAdVideo,
  parseDurationToSec,
  saveSurfMediaToCache,
} from '../src/autonomy/unified-surf-engine.js';
import { createMoodEngineController } from '../src/autonomy/mood-engine.js';
import {
  createSurfMemeEngine,
  extractSurfMemeCandidates,
} from '../src/autonomy/surf-meme-engine.js';
import { createBiliClient } from '../src/bili-client.js';
import {
  clearXInteractionCircuit,
  containsPrivateOrUnsafeXReply,
  createXWatchAndReaderController,
  getXInteractionLedger,
  isSensitiveOrBlockedXPost,
} from '../src/perception/x-watch-and-reader.js';
import { createMemoryV3Engine } from '../src/memory-v3/index.js';
import {
  evaluateSurfMemeFeedback,
  isDistressOrSeriousVenting,
} from '../src/turn-micro-tactics.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-unified-surf-'));
const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };

async function run() {
  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`  ✔ ${name}`);
  };

  // ── 1. 视频精力点预算矩阵 ──────────────────────────────────────────────
  await check('T1: 视频精力点预算矩阵（<=3m=1点、3~10m=2点、>10m=0点、剩1点跳长找短、8连跳熔断）', () => {
    assert.equal(parseDurationToSec('03:15'), 195);
    assert.equal(parseDurationToSec('1:02:05'), 3725);
    assert.equal(isLowQualityOrAdVideo({ title: '家人们点击下方小黄车限时秒杀' }), true);

    const t = createVideoBudgetTracker({ maxPoints: 6, maxConsecutiveSkips: 8, startedAtMs: 1_000_000 });
    // >10m -> 0 点划走
    let s = evaluateVideoBudgetStep(t, { durationSec: 650, nowMs: 1_001_000 });
    assert.equal(s.watch, false);
    assert.equal(s.cost, 0);
    assert.equal(s.reason, 'gt_10m');
    assert.equal(t.remaining, 6);

    // 直播 / 广告 -> 0 点划走
    assert.equal(evaluateVideoBudgetStep(t, { isLive: true, nowMs: 1_002_000 }).cost, 0);
    assert.equal(evaluateVideoBudgetStep(t, { isAd: true, nowMs: 1_003_000 }).cost, 0);

    // 3~10m -> 2 点 deep
    s = evaluateVideoBudgetStep(t, { durationSec: 240, nowMs: 1_004_000 });
    assert.equal(s.watch, true);
    assert.equal(s.cost, 2);
    assert.equal(s.depth, 'deep');
    assert.equal(t.remaining, 4);
    assert.equal(t.consecutiveSkips, 0);

    // 再看 1 条 3~10m (2 点) + 1 条 <=3m (1 点) -> 剩 1 点
    assert.equal(evaluateVideoBudgetStep(t, { durationSec: 300, nowMs: 1_005_000 }).cost, 2);
    assert.equal(evaluateVideoBudgetStep(t, { durationSec: 0, nowMs: 1_006_000 }).cost, 1); // 0 时长兜底 1 点
    assert.equal(t.remaining, 1);

    // 剩 1 点遇 3~10m -> 0 点划走继续找短片
    s = evaluateVideoBudgetStep(t, { durationSec: 250, nowMs: 1_007_000 });
    assert.equal(s.watch, false);
    assert.equal(s.reason, 'remaining_lt_2');
    assert.equal(t.remaining, 1);
    assert.equal(s.shouldStop, false);

    // 找到短片耗完最后 1 点 -> 停止
    s = evaluateVideoBudgetStep(t, { durationSec: 90, nowMs: 1_008_000 });
    assert.equal(s.watch, true);
    assert.equal(s.cost, 1);
    assert.equal(s.shouldStop, true);
    assert.equal(t.remaining, 0);

    // 连续 8 次跳过熔断
    const t2 = createVideoBudgetTracker({ maxPoints: 6, maxConsecutiveSkips: 8, startedAtMs: 1_000_000 });
    for (let i = 0; i < 7; i += 1) {
      assert.equal(evaluateVideoBudgetStep(t2, { durationSec: 999, nowMs: 1_001_000 }).shouldStop, false);
    }
    const s8 = evaluateVideoBudgetStep(t2, { durationSec: 999, nowMs: 1_002_000 });
    assert.equal(s8.shouldStop, true);
    assert.equal(s8.stopReason, 'max_consecutive_skips');
  });

  // ── 2. 分平台独立日上限 + 全局冷却 + 单平台 30m 独立退避 ──────────────────
  await check('T2: 分平台独立日上限、全局冷却与单平台 30m 退避互不牵连', () => {
    const dbh = openAutonomyDb({ stateDir: path.join(tmpDir, 'db-quota') });
    const repo = createAutonomyRepository(dbh.db, 'owner');
    const cfg = normalizeAutonomyV3Config(createDefaultAutonomyV3Config());
    assert.equal(cfg.lanes.surf.allowGroupProactiveMeme, false);
    assert.equal(cfg.lanes.surf.douyin.budgetPoints, 6);
    assert.equal(cfg.lanes.surf.x.maxPosts, 5);
    assert.equal(cfg.lanes.surf.x.allowLike, false);
    assert.equal(cfg.lanes.surf.x.allowComment, false);
    assert.equal(cfg.lanes.surf.x.commentMode, 'draft');

    const t0 = Date.UTC(2027, 0, 2, 6, 0, 0);
    // 预占并触发 X 单平台异常退避 30m
    const qx = repo.reserveQuota('surf:x', { dailyCap: 3, cooldownMin: 1, bypassCooldown: true, nowMs: t0 });
    assert.equal(qx.ok, true);
    repo.rollbackQuota('surf:x', { dayKey: qx.dayKey, platformError: true, immediatePlatformCooldown: true, platformCooldownMs: 30 * 60_000, nowMs: t0 });

    // X 处于 30m 退避被阻断，但抖音与 B 站完全不受影响
    const qx2 = repo.reserveQuota('surf:x', { dailyCap: 3, bypassCooldown: true, nowMs: t0 + 60_000 });
    assert.equal(qx2.ok, false);
    assert.equal(qx2.reasonCode, 'gate_t1_platform_cooldown');

    const qdy = repo.reserveQuota('surf:douyin', { dailyCap: 3, bypassCooldown: true, nowMs: t0 + 60_000 });
    assert.equal(qdy.ok, true);
    repo.commitQuota('surf:douyin', { dayKey: qdy.dayKey, cooldownMin: 1, countAsSent: true, nowMs: t0 + 65_000 });

    const qbl = repo.reserveQuota('surf:bili', { dailyCap: 3, bypassCooldown: true, nowMs: t0 + 65_000 });
    assert.equal(qbl.ok, true);
    repo.commitQuota('surf:bili', { dayKey: qbl.dayKey, cooldownMin: 1, countAsSent: true, nowMs: t0 + 70_000 });
    dbh.close();
  });

  // ── 3. B 站 60/40 混合流去偏 + 双深度读片 + 封面落盘 ───────────────────────
  await check('T3: B 站 60/40 混合流、每 3 轮全站热门去偏、短片不拉详情/长片拉字幕热评与封面落盘', async () => {
    const biliDir = path.join(tmpDir, 'bili-state');
    fs.mkdirSync(biliDir, { recursive: true });
    const bili = createBiliClient({ dataDir: biliDir });
    const detailCalled = [];
    let popularCalled = 0;
    let homeCalled = 0;

    const mockSearch = async (kw) => ({
      ok: true,
      items: [
        { bvid: 'BV1short01', title: `${kw}短片1`, author: 'UP甲', durationSec: 120, coverUrl: 'https://i0.hdslb.com/a.jpg', play: 10000 },
        { bvid: 'BV1deep002', title: `${kw}深度片2`, author: 'UP乙', durationSec: 360, coverUrl: 'https://i0.hdslb.com/b.jpg', play: 80000 },
        { bvid: 'BV1long003', title: `${kw}超长片`, author: 'UP丙', durationSec: 900, coverUrl: '', play: 5000 },
      ],
    });
    const mockHome = async () => {
      homeCalled += 1;
      return {
        ok: true,
        source: 'home_recommend',
        items: [
          { bvid: 'BV1home004', title: '首页短片4', author: 'UP丁', durationSec: 95, coverUrl: '', play: 30000 },
          { bvid: 'BV1home005', title: '首页深度5', author: 'UP戊', durationSec: 280, coverUrl: '', play: 60000 },
        ],
      };
    };
    const mockPopular = async () => {
      popularCalled += 1;
      return {
        ok: true,
        source: 'popular',
        items: [
          { bvid: 'BV1pop0006', title: '全站热门短片', author: 'UP己', durationSec: 110, coverUrl: '', play: 200000 },
        ],
      };
    };
    const mockRead = async (bvid) => {
      detailCalled.push(bvid);
      return {
        bvid,
        subtitle: { lines: ['第一句字幕', '第二句字幕'] },
        comments: [{ uname: '热评A', message: '太真实了哈哈', like: 520 }],
        coverUrl: 'https://i0.hdslb.com/deep.jpg',
      };
    };

    // 第 1 轮 (roundIndex=0): 走首页推荐，不走热门去偏
    const r0 = await bili.fetchBiliSurfBatch({
      bCfg: { roamKeywords: ['科技'] },
      seeds: [{ term: '开源', score: 0.9 }],
      budgetPoints: 6,
      maxSkips: 8,
      roundIndex: 0,
      searchVideosFn: mockSearch,
      fetchHomeFn: mockHome,
      fetchPopularFn: mockPopular,
      readVideoFn: mockRead,
    });
    assert.equal(r0.ok, true);
    assert.equal(r0.usedPopularDebias, false);
    assert.equal(homeCalled, 1);
    assert.equal(popularCalled, 0);
    assert.equal(r0.tracker.spent, 6);
    // 验证短片不调 readVideo，仅 3~10m 深片调 readVideo
    assert.ok(!detailCalled.includes('BV1short01'));
    assert.ok(!detailCalled.includes('BV1home004'));
    assert.ok(detailCalled.includes('BV1deep002'));
    assert.ok(detailCalled.includes('BV1home005'));
    const deepItem = r0.items.find((x) => x.bvid === 'BV1deep002');
    assert.equal(deepItem.depth, 'deep');
    assert.equal(deepItem.subtitleLines.length, 2);
    assert.equal(deepItem.comments.length, 1);

    // 第 3 轮 (roundIndex=2): 强制全站热门去偏
    const r2 = await bili.fetchBiliSurfBatch({
      bCfg: { roamKeywords: ['科技'] },
      seeds: [],
      budgetPoints: 3,
      roundIndex: 2,
      searchVideosFn: mockSearch,
      fetchHomeFn: mockHome,
      fetchPopularFn: mockPopular,
      readVideoFn: mockRead,
    });
    assert.equal(r2.usedPopularDebias, true);
    assert.equal(popularCalled, 1);

    // 封面缓存落盘 state/media-cache/img_<hex>.jpg
    const savedCover = await saveSurfMediaToCache({
      stateDir: biliDir,
      coverUrl: 'https://i0.hdslb.com/test.jpg',
      fetchCoverBytes: async () => ({ bytes: Buffer.alloc(128, 0xff), mimeType: 'image/jpeg' }),
    });
    assert.ok(savedCover && /media-cache[\\/]img_[0-9a-f]+\.jpg$/i.test(savedCover));
    assert.equal(fs.existsSync(savedCover), true);
  });

  // ── 4. X 5 贴配比 + 四重写护栏 + 草稿模式 + 24h 熔断 ───────────────────────
  await check('T4: X 5 贴配比（关注<=2+推荐<=5）、敏感/私密称呼硬拦截、草稿箱不直发、失败触发 24h 熔断', async () => {
    const dbh = openAutonomyDb({ stateDir: path.join(tmpDir, 'db-x') });
    const repo = createAutonomyRepository(dbh.db, 'owner');
    const nowMs = Date.UTC(2027, 0, 2, 8, 0, 0);

    // 敏感帖与私密称呼拦截校验
    assert.equal(isSensitiveOrBlockedXPost({ text: '美国大选最新选情分析', authorHandle: 'news' }).blocked, true);
    assert.equal(isSensitiveOrBlockedXPost({ text: '今天天气真不错', authorHandle: 'OwnerMe', ownerHandle: 'ownerme' }).blocked, true);
    assert.equal(containsPrivateOrUnsafeXReply('主人我来点赞啦'), true);
    assert.equal(containsPrivateOrUnsafeXReply('哥哥你看这个好酷'), true);
    assert.equal(containsPrivateOrUnsafeXReply('这构图确实很干净，质感不错。'), false);

    let likeCalls = 0;
    let replyCalls = 0;
    const mockCdp = {
      likeTweetByUrl: async () => {
        likeCalls += 1;
        return { ok: true, liked: true };
      },
      replyToTweetByUrl: async () => {
        replyCalls += 1;
        return { ok: false, tripCircuit: true, reason: 'rate_limit_429' };
      },
    };
    const xCtrl = createXWatchAndReaderController({
      ROOT: tmpDir,
      getConfig: () => ({ socialWatch: { xHandle: 'myowner', xBrowseHome: true } }),
      xChromeCdp: mockCdp,
      getInterestSeeds: () => [{ term: '摄影', score: 0.9, isCoreL0: true, recentBoost: true }],
      evaluateSurfWithMood: () => ({ action: 'casual_outbox', moodDominant: 'excite' }),
      now: () => nowMs,
    });

    const wEntry = { id: 'w1', kind: 'user', target: 'lens_artist', priority: 'focus' };
    const inline = [
      { id: '101', handle: 'lens_artist', text: '今天拍到超棒的摄影胶片质感', url: 'https://x.com/lens_artist/status/101', createdAtMs: nowMs - 1000, _watchlistEntry: wEntry },
      { id: '102', handle: 'lens_artist', text: '摄影暗房第二张样片', url: 'https://x.com/lens_artist/status/102', createdAtMs: nowMs - 2000, _watchlistEntry: wEntry },
      { id: '103', handle: 'lens_artist', text: '关注列表第3条应被<=2截断', url: 'https://x.com/lens_artist/status/103', createdAtMs: nowMs - 3000, _watchlistEntry: wEntry },
      { id: '201', handle: 'home1', text: '首页推荐摄影交流帖1', url: 'https://x.com/home1/status/201', createdAtMs: nowMs - 4000 },
      { id: '202', handle: 'home2', text: '首页推荐日常2', url: 'https://x.com/home2/status/202', createdAtMs: nowMs - 5000 },
      { id: '203', handle: 'home3', text: '首页推荐日常3', url: 'https://x.com/home3/status/203', createdAtMs: nowMs - 6000 },
      { id: '204', handle: 'home4', text: '首页推荐第4条应被总计<=5截断', url: 'https://x.com/home4/status/204', createdAtMs: nowMs - 7000 },
    ];

    // 默认关：0 点赞 0 评论；严格 2 关注 + 3 首页 = 5 贴
    const resDefault = await xCtrl.runAutonomousXSurf({
      inlineCandidates: inline,
      surfXConfig: { maxPosts: 5, maxWatchPosts: 2, allowLike: false, allowComment: false },
      repo,
      delayFn: async () => {},
      nowMs,
    });
    assert.equal(resDefault.ok, true);
    assert.equal(resDefault.watchCount, 2);
    assert.equal(resDefault.homeCount, 3);
    assert.equal(resDefault.scanned, 5);
    assert.equal(likeCalls, 0);
    assert.equal(replyCalls, 0);

    // 开点赞 + 开评论(draft 模式)：点赞执行，评论进草稿箱不直发；私密称呼会被拦
    const inline2 = [
      { id: '301', handle: 'photo_pro', text: '分享一组摄影构图和光影练习', url: 'https://x.com/photo_pro/status/301', createdAtMs: nowMs - 1000, _watchlistEntry: { id: 'w2', kind: 'user', target: 'photo_pro', priority: 'focus' } },
    ];
    const resDraft = await xCtrl.runAutonomousXSurf({
      inlineCandidates: inline2,
      surfXConfig: {
        maxPosts: 5,
        allowLike: true,
        dailyLikeCap: 6,
        allowComment: true,
        commentMode: 'draft',
        dailyCommentCap: 2,
        _mockReplyGenerator: async () => '这组光影层次看着真舒服。',
      },
      repo,
      delayFn: async () => {},
      nowMs: nowMs + 10_000,
    });
    assert.equal(resDraft.interactions.likesSucceeded, 1);
    assert.equal(resDraft.interactions.commentsDrafted, 1);
    assert.equal(replyCalls, 0);
    const pendingDrafts = repo.listSurfXDrafts({ status: 'pending' });
    assert.equal(pendingDrafts.length, 1);

    // 发送草稿遇到 rate_limit_429 -> 立即触发 24h 熔断
    const sendRes = await xCtrl.sendPendingXDraft({ draftId: pendingDrafts[0].draftId, repo, nowMs: nowMs + 20_000 });
    assert.equal(sendRes.ok, false);
    const ledgerAfterTrip = getXInteractionLedger(repo, nowMs + 20_000);
    assert.ok(ledgerAfterTrip.circuitUntilMs > nowMs + 23 * 3600_000);

    // 手动解除熔断
    clearXInteractionCircuit(repo, nowMs + 25_000);
    assert.equal(getXInteractionLedger(repo, nowMs + 25_000).circuitUntilMs, 0);
    dbh.close();
  });

  // ── 5. 冲浪学梗四级闭环、倾诉穿透、负反馈止损、public_memes L2 与迟滞翻红 ──
  await check('T5: 冲浪学梗四级闭环、烦恼倾诉笑声穿透、群聊开关、slang 去重、止损、public_memes L2 与迟滞翻红', async () => {
    const dbh = openAutonomyDb({ stateDir: path.join(tmpDir, 'db-meme') });
    const repo = createAutonomyRepository(dbh.db, 'owner');
    const memV3 = createMemoryV3Engine({ dataDir: path.join(tmpDir, 'mem-v3') });
    const moodCtrl = createMoodEngineController({ repo });
    const surfEngine = createUnifiedSurfEngine({ repo, moodEngine: moodCtrl });
    assert.ok(surfEngine);

    const lookupTerms = [];
    const mockAuxResponses = {
      '猫猫叹气': {
        isRealMeme: true, category: 'meme', safetyTier: 'L1_P',
        meaningThirdPerson: '网络温和自嘲梗，他人常用来表达淡淡的无奈和松弛感',
        origin: '萌宠短视频二创', triggerCue: '', playHint: '轻松聊天时偶尔温和自嘲即可',
      },
      '鬼畜烂梗': {
        isRealMeme: true, category: 'meme', safetyTier: 'L1_U',
        meaningThirdPerson: '网络抽象鬼畜热词，他人多用于夸张整活',
        origin: '短视频配音', triggerCue: '', playHint: '',
      },
      '狗哨暗语': {
        isRealMeme: true, category: 'meme', safetyTier: 'L0',
        meaningThirdPerson: '带有阵营站队与隐晦贬低含义的引战暗语',
        origin: '争议评论区', triggerCue: '', playHint: '',
      },
      '高能半句': {
        isRealMeme: true, category: 'snowclone', safetyTier: 'L1_E',
        meaningThirdPerson: '需要对方先起头的接龙梗',
        origin: 'B站弹幕', triggerCue: '今天又是', playHint: '仅对方说起前半句时轻接',
      },
    };
    const memeEngine = createSurfMemeEngine({
      repo,
      getSqliteMemory: () => memV3,
      getRoleName: () => '双子星猫',
      getRoleText: () => '清冷克制、细腻温和、不油腻的知心伙伴',
      webSearchFn: async (q) => {
        lookupTerms.push(q);
        return { results: [{ title: q, snippet: '这是近期抖音和B站流行的网络梗释义摘要' }] };
      },
      semanticAux: {
        chatJson: async ({ user }) => {
          for (const [k, v] of Object.entries(mockAuxResponses)) {
            if (user.includes(k)) return v;
          }
          return { isRealMeme: false, category: 'news_entity', safetyTier: 'L1_U' };
        },
      },
    });

    const t0 = Date.UTC(2027, 0, 2, 10, 0, 0);

    // 5.1 同作者发 2 条视频不触发查梗；带货话术被 0-Token 拦掉
    const candSingleAuthor = extractSurfMemeCandidates([
      { platform: 'douyin', itemId: 'v1', author: '主播A', title: '家人们上链接小黄车 #猫猫叹气#', comments: ['猫猫叹气'] },
      { platform: 'douyin', itemId: 'v2', author: '主播A', title: '今天也是 #猫猫叹气#', comments: ['猫猫叹气'] },
    ]);
    assert.equal(candSingleAuthor.find((c) => c.term === '猫猫叹气')?.authors.length, 1);
    const ing1 = await memeEngine.ingestSurfItems({
      platform: 'douyin',
      items: [
        { platform: 'douyin', itemId: 'v2', author: '主播A', title: '今天也是 #猫猫叹气#', comments: ['猫猫叹气'] },
        { platform: 'douyin', itemId: 'v3', author: '主播A', title: '再来一条 #猫猫叹气#', comments: ['猫猫叹气'] },
      ],
      nowMs: t0,
    });
    assert.equal(ing1.verified.length, 0);
    assert.equal(lookupTerms.length, 0);

    // 5.2 跨 >=2 不同作者触发查梗，四级通行证正确分流：
    // 猫猫叹气 -> L1_P (active), 鬼畜烂梗 -> L1_U (直接沉入 public_memes L2), 狗哨暗语 -> L0 (quarantined 不入 L2)
    const ing2 = await memeEngine.ingestSurfItems({
      platform: 'bili',
      items: [
        { platform: 'bili', itemId: 'b1', author: 'UP乙', title: '太真实了 #猫猫叹气# #鬼畜烂梗# #狗哨暗语#', comments: ['猫猫叹气', '鬼畜烂梗', '狗哨暗语'] },
        { platform: 'douyin', itemId: 'd2', author: '博主丙', title: '刷到 #鬼畜烂梗# 和 #狗哨暗语#', comments: ['鬼畜烂梗', '狗哨暗语'] },
      ],
      nowMs: t0 + 60_000,
    });
    assert.equal(ing2.verified.length, 3); // 刚好打满每日 3 次上限

    const mPlay = repo.getSurfMemeByKey('猫猫叹气');
    const mUnderstand = repo.getSurfMemeByKey('鬼畜烂梗');
    const mQuar = repo.getSurfMemeByKey('狗哨暗语');
    assert.equal(mPlay.status, 'active');
    assert.equal(mPlay.permTier, 'L1_P');
    assert.equal(mUnderstand.status, 'archived_l2');
    assert.equal(mUnderstand.permTier, 'L1_U');
    assert.ok(mUnderstand.l2CardId);
    assert.equal(mQuar.status, 'quarantined');
    assert.equal(mQuar.l2CardId, '');

    // 验证 L1_U 已存入 public_memes L2（imp=0.55<0.80, tier='L2', 不在 owner_private）
    const l2Hits = memV3.recallPublicMemeL2({ query: '大家都在刷鬼畜烂梗什么情况', nowMs: t0 + 120_000 });
    assert.equal(l2Hits.length, 1);
    assert.equal(l2Hits[0].term, '鬼畜烂梗');
    assert.equal(l2Hits[0].staleOldMeaning, false);
    // 确认 owner_private 不受污染，且 public_memes 卡严格落在 L2、importance < 0.80、visibility === 'global'
    const ownerCards = memV3.getGroupDetail('owner_private').facts || [];
    assert.ok(!ownerCards.some((c) => String(c.title || '').includes('鬼畜烂梗')));
    const pubMemeCards = memV3.getGroupDetail('public_memes').facts || [];
    const l2Card = pubMemeCards.find((c) => String(c.title || '').includes('鬼畜烂梗'));
    assert.ok(l2Card);
    assert.equal(l2Card.tier, 'L2');
    assert.ok(Number(l2Card.importance) < 0.80);
    assert.equal(l2Card.visibility, 'global');

    // 验证 >60 天沉淀后被动召回自动附旧义柔化前缀
    const staleHits = memV3.recallPublicMemeL2({ query: '又看到鬼畜烂梗', nowMs: t0 + 65 * 86_400_000 });
    assert.equal(staleHits.length, 1);
    assert.equal(staleHits[0].staleOldMeaning, true);
    assert.ok(staleHits[0].promptLine.includes('历史旧义参考'));

    // 5.3 Jefferson 烦恼倾诉笑声穿透门控：句尾带“哈哈/笑死”依然强制一票否决 L1_P
    assert.equal(isDistressOrSeriousVenting('今天被老板骂得好委屈，感觉撑不住了哈哈哈笑死').blocked, true);
    const blockedPrompt = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:private:10001',
      isGroup: false,
      latestText: '今天搞砸了好难过哈哈没事',
      nowMs: t0 + 180_000,
    });
    assert.ok(!blockedPrompt.includes('近期刷到的良性热梗'));

    // 5.4 群聊默认禁主动抛 L1_P；开 allowGroupProactiveMeme 后才放行
    const groupBlocked = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:group:8888',
      isGroup: true,
      latestText: '今天天气真不错',
      allowGroupProactiveMeme: false,
      nowMs: t0 + 180_000,
    });
    assert.ok(!groupBlocked.includes('猫猫叹气'));
    const groupAllowed = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:group:8888',
      isGroup: true,
      latestText: '今天天气真不错',
      allowGroupProactiveMeme: true,
      nowMs: t0 + 180_000,
    });
    assert.ok(groupAllowed.includes('猫猫叹气'));

    // 5.5 slang.json 冲突去重（被 slang 标为 understand_only/rejected 时冲浪梗不可越权）
    const slangDedup = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:private:10001',
      isGroup: false,
      latestText: '周末打算干嘛',
      slangEntries: [{ content: '猫猫叹气', status: 'confirmed', usageMode: 'understand_only' }],
      nowMs: t0 + 180_000,
    });
    assert.ok(!slangDedup.includes('猫猫叹气'));

    // 5.6 正常私聊放行 + 下一轮 0-Token 负反馈止损（困惑降级 L1_E / 反驳锁 L1_U 且不连坐其他会话）
    const privOk = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:private:10001',
      isGroup: false,
      latestText: '周末打算出去逛逛',
      nowMs: t0 + 180_000,
    });
    assert.ok(privOk.includes('猫猫叹气'));

    memeEngine.recordOutgoingReply({ sessionKey: 'qq:private:10001', replyText: '真是猫猫叹气了', nowMs: t0 + 190_000 });
    assert.equal(evaluateSurfMemeFeedback({ latestReplyText: '？啥意思' }).kind, 'confused');
    const fbConf = memeEngine.observeIncomingFeedback({
      sessionKey: 'qq:private:10001',
      incomingText: '？啥意思',
      isGroup: false,
      nowMs: t0 + 200_000,
    });
    assert.equal(fbConf.action, 'downgraded_L1_E');
    assert.equal(repo.getSurfMemeByKey('猫猫叹气').scopeOverrides['qq:private:10001'], 'L1_E');
    // 下一轮带半句轻解提醒
    const nextHint = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:private:10001',
      isGroup: false,
      latestText: '你刚说啥',
      nowMs: t0 + 210_000,
    });
    assert.ok(nextHint.includes('接梗轻解提醒'));

    // 5.7 群聊冷场忽略 -> 提前沉入 L2 且不刷 lastSeenAtMs
    memeEngine.recordOutgoingReply({ sessionKey: 'qq:group:9999', replyText: '猫猫叹气一下', nowMs: t0 + 220_000 });
    memeEngine.observeIncomingFeedback({ sessionKey: 'qq:group:9999', incomingText: '今晚吃什么', isGroup: true, nowMs: t0 + 230_000 });
    const fbCold = memeEngine.observeIncomingFeedback({ sessionKey: 'qq:group:9999', incomingText: '我去点外卖了', isGroup: true, nowMs: t0 + 240_000 });
    assert.equal(fbCold.action, 'archived_cold_ignore');
    const archivedM = repo.getSurfMemeByKey('猫猫叹气');
    assert.equal(archivedM.status, 'archived_l2');
    const savedLastSeen = archivedM.lastSeenAtMs;

    // 5.8 群聊与私聊均可按需被动秒懂 L2 老梗，且绝不刷新 lastSeenAtMs
    const passiveGroupPrompt = memeEngine.buildSurfMemePromptBlock({
      sessionKey: 'qq:group:7777',
      isGroup: true,
      latestText: '我刚才真的猫猫叹气',
      nowMs: t0 + 2 * 86_400_000,
    });
    assert.ok(passiveGroupPrompt.includes('冷记忆流行梗秒懂'));
    assert.ok(passiveGroupPrompt.includes('猫猫叹气'));
    assert.equal(repo.getSurfMemeByKey('猫猫叹气').lastSeenAtMs, savedLastSeen);

    // 5.9 迟滞翻红：沉寂满 14 天 + 48h 内撞见 >=3 新作者 + 重查通过 -> 允许复活 1 次（reviveCount=1）
    const tRevive = t0 + 16 * 86_400_000;
    const revRes = await memeEngine.ingestSurfItems({
      platform: 'douyin',
      items: [
        { platform: 'douyin', itemId: 'r1', author: '新博主1', title: '又火了 #猫猫叹气#', comments: ['猫猫叹气'] },
        { platform: 'douyin', itemId: 'r2', author: '新博主2', title: '二创 #猫猫叹气#', comments: ['猫猫叹气'] },
        { platform: 'bili', itemId: 'r3', author: '新UP3', title: '文艺复兴 #猫猫叹气#', comments: ['猫猫叹气'] },
      ],
      nowMs: tRevive,
    });
    assert.ok(revRes.verified.some((v) => v.action === 'revived'));
    const revivedM = repo.getSurfMemeByKey('猫猫叹气');
    assert.equal(revivedM.status, 'active');
    assert.equal(revivedM.reviveCount, 1);

    // 5.10 14 天硬天花板沉降 + 36h 速朽沉降
    const sweep14d = memeEngine.sweepDecayedMemes(tRevive + 15 * 86_400_000);
    assert.ok(sweep14d.archived.some((a) => a.term === '猫猫叹气' && a.reason === 'hard_ceiling_14d'));

    // 控制台一键升降级手动覆盖
    const manualTier = memeEngine.setMemeTier(revivedM.memeId, 'L1_E', { nowMs: tRevive + 16 * 86_400_000 });
    assert.equal(manualTier.ok, true);
    assert.equal(manualTier.meme.permTier, 'L1_E');
    assert.equal(manualTier.meme.manualOverride, true);

    memV3.close();
    dbh.close();
  });

  // ── 6. 前端「日常生态」页签位置、模板组装与 Chromium CSS 红线守卫 ───────────
  await check('T6: 前端「日常生态」位于「思绪与夜思」右侧、DOM/路由绑定完整且零违禁样式', () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
    const consoleHtml = fs.readFileSync(path.join(repoRoot, 'public', 'console.html'), 'utf8');
    const thoughtsIdx = consoleHtml.indexOf('data-life-tab="thoughts"');
    const dailyEcoIdx = consoleHtml.indexOf('data-life-tab="daily-eco"');
    assert.ok(thoughtsIdx > 0 && dailyEcoIdx > thoughtsIdx, '日常生态页签必须紧邻思绪与夜思右侧');
    assert.ok(consoleHtml.includes('data-life-tab="daily-eco" tabindex="-1">日常生态</button>'));

    const hubsJs = fs.readFileSync(path.join(repoRoot, 'public', 'views', 'shell', 'blueprint-hubs.js'), 'utf8');
    assert.ok(hubsJs.includes("'daily-eco'"), 'blueprint-hubs.js 必须纳管 daily-eco');

    const acHtml = fs.readFileSync(path.join(repoRoot, 'public', 'partials', 'life', 'autonomy-center.html'), 'utf8');
    assert.ok(acHtml.includes('data-ac-tab="daily-eco"'));
    assert.ok(acHtml.includes('data-ac-panel="daily-eco"'));
    assert.ok(acHtml.includes('id="acUnifiedSurfPanel"'));
    assert.ok(acHtml.includes('lanes.surf.allowGroupProactiveMeme'));
    assert.ok(acHtml.includes('id="acSurfXDraftsFold"'));
    assert.ok(acHtml.includes('id="acSurfDigestMemesFold"'));
    assert.ok(!/<style[\s>]/i.test(acHtml), 'HTML 分片严禁内嵌 <style>');

    const acCss = fs.readFileSync(path.join(repoRoot, 'public', 'styles', 'views', 'autonomy.css'), 'utf8');
    assert.ok(!/perspective\s*:|preserve-3d|scrollbar-width\s*:\s*thin|will-change/i.test(acCss), 'autonomy.css 严禁触发 Windows Chromium 模糊/违禁属性');
  });

  console.log(`\n✅ test-unified-surf-and-memes: 全部 ${passed} 组测试通过`);
}

run()
  .catch((err) => {
    console.error('❌ test-unified-surf-and-memes 失败:', err);
    process.exitCode = 1;
  })
  .finally(cleanup);
