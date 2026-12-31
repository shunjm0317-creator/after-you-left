/**
 * 抖音个人主页只读摘要采集器（复用已有 CDP 浏览器会话）(src/douyin-personal-cdp.js)
 *
 * 设计铁律：
 * 1. 绝不另起多余浏览器进程、绝不干扰用户正在看的抖音主标签页或私信窗口；
 * 2. 开启临时只读标签页访问 https://www.douyin.com/user/self（依次读取 post / like / favorite_collection 前 12 条摘要），
 *    采集完成或遇异常/验证码/未登录时在 finally 里无条件关闭临时标签页，零残留；
 * 3. 遇到登录弹窗或安全验证立刻熔断返回 { ok: false, blocked: true }，绝不尝试自动绕过验证。
 */

const SELF_TABS = Object.freeze([
  { key: 'ownWorks', url: 'https://www.douyin.com/user/self?showTab=post' },
  { key: 'likes', url: 'https://www.douyin.com/user/self?showTab=like' },
  { key: 'favorites', url: 'https://www.douyin.com/user/self?showTab=favorite_collection' },
]);

const CHECK_AUTH_EXPR = `(() => {
  const bodyText = String(document.body?.innerText || '').slice(0, 1200);
  const hasCaptcha = Boolean(
    document.querySelector('#captcha_container, .captcha_verify_container, [id*="secsdk"], [class*="secsdk"]')
    || /拖动滑块|安全验证|请完成下列验证|验证后继续/.test(bodyText)
  );
  const hasLoginModal = Boolean(
    document.querySelector('[id*="login-pannel"], [class*="login-guide"], [data-e2e="login-panel"]')
    || (/登录后即可查看|扫码登录|手机号登录/.test(bodyText) && !document.querySelector('a[href*="/video/"]'))
  );
  const authorName = String(
    document.querySelector('h1, [data-e2e="user-info-nickname"], [class*="nickname"]')?.innerText || ''
  ).trim().slice(0, 32);
  return { hasCaptcha, hasLoginModal, authorName, href: location.href };
})()`;

function buildExtractCardsExpr(maxItems = 12) {
  const lim = Math.max(1, Math.min(24, Number(maxItems) || 12));
  return `(() => {
    try { document.querySelectorAll('video').forEach((v) => { try { v.pause(); v.muted = true; } catch {} }); } catch {}
    const out = [];
    const seen = new Set();
    const anchors = Array.from(document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]'));
    for (const a of anchors) {
      const href = String(a.getAttribute('href') || '');
      const idM = /\\/(?:video|note)\\/(\\d{8,24})/.exec(href);
      if (!idM) continue;
      const id = idM[1];
      if (seen.has(id)) continue;
      seen.add(id);
      const img = a.querySelector('img');
      const alt = String(img?.getAttribute('alt') || '').trim();
      const pText = String(a.querySelector('p, [class*="title"], [class*="desc"]')?.innerText || '').trim();
      const rawTitle = (pText || alt || String(a.innerText || '')).replace(/\\s+/g, ' ').trim().slice(0, 140);
      const thumb = String(img?.getAttribute('src') || img?.getAttribute('data-src') || '').trim();
      out.push({ id, title: rawTitle, thumbnailUrl: thumb });
      if (out.length >= ${lim}) break;
    }
    return out;
  })()`;
}

/**
 * 纯函数清洗 DOM 卡片数组，抽离 #话题标签 与过滤纯数字点赞文本（方便确定性单元测试）。
 */
export function parseDouyinProfileDomCards(rawCards = [], { authorName = '', nowMs = Date.now() } = {}) {
  const list = Array.isArray(rawCards) ? rawCards : [];
  const seen = new Set();
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const id = String(c.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const cleanedTitle = String(c.title || '')
      .replace(/\b\d+(?:\.\d+)?[万wW]?\s*$/u, '')
      .replace(/^\d+(?:\.\d+)?[万wW]?\s+/u, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    if (!cleanedTitle) continue;
    const tags = [];
    const tagRe = /#([^\s#@]{2,18})/g;
    let tm;
    while ((tm = tagRe.exec(cleanedTitle)) !== null) {
      if (!tags.includes(tm[1])) tags.push(tm[1]);
    }
    out.push({
      id,
      title: cleanedTitle,
      tags: tags.slice(0, 5),
      thumbnailUrl: /^https?:\/\//i.test(String(c.thumbnailUrl || '').trim()) ? String(c.thumbnailUrl).trim() : '',
      authorName: authorName || undefined,
      tsMs: nowMs,
    });
  }
  return out;
}

/**
 * 复用现有抖音 CDP 会话打开临时后台标签页，只读采集本人作品 / 喜欢 / 收藏摘要。
 */
export async function fetchDouyinOwnerPersonalSummary({
  probeCdpVersion,
  openNewDouyinTab,
  closeTargetById,
  CdpSessionClient,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = () => {},
  maxPerTab = 12,
  now = () => Date.now(),
} = {}) {
  const ver = typeof probeCdpVersion === 'function' ? await probeCdpVersion(800) : null;
  if (!ver) {
    return { ok: false, reason: 'douyin_cdp_not_connected', ownWorks: [], likes: [], favorites: [] };
  }

  let tabTarget = null;
  let tempSession = null;
  const result = { ok: true, ownWorks: [], likes: [], favorites: [], authorName: '' };

  try {
    tabTarget = await openNewDouyinTab(SELF_TABS[0].url);
    const wsUrl = tabTarget?.webSocketDebuggerUrl;
    if (!tabTarget?.id || !wsUrl) {
      return { ok: false, reason: 'open_profile_tab_failed', ownWorks: [], likes: [], favorites: [] };
    }

    tempSession = new CdpSessionClient(wsUrl);
    await tempSession.connect(5000);
    await tempSession.send('Page.enable').catch(() => {});
    await tempSession.send('Runtime.enable').catch(() => {});

    for (let i = 0; i < SELF_TABS.length; i += 1) {
      const tab = SELF_TABS[i];
      if (i > 0) {
        await tempSession.send('Page.navigate', { url: tab.url });
      }
      // 等待个人页卡片渲染（最多 4.5s，每 750ms 探测一次）
      let auth = null;
      let rawCards = [];
      for (let step = 0; step < 6; step += 1) {
        await sleep(750);
        auth = await tempSession.evalJs(CHECK_AUTH_EXPR, { timeoutMs: 4000 }).catch(() => null);
        if (auth?.hasCaptcha || auth?.hasLoginModal) {
          return {
            ok: false,
            blocked: true,
            reason: auth.hasCaptcha ? 'captcha_detected' : 'login_required',
            ownWorks: result.ownWorks,
            likes: result.likes,
            favorites: result.favorites,
          };
        }
        rawCards = await tempSession.evalJs(buildExtractCardsExpr(maxPerTab), { timeoutMs: 4000 }).catch(() => []);
        if (Array.isArray(rawCards) && rawCards.length > 0) break;
      }

      if (auth?.authorName && !result.authorName) {
        result.authorName = auth.authorName;
      }
      result[tab.key] = parseDouyinProfileDomCards(rawCards, {
        authorName: tab.key === 'ownWorks' ? (result.authorName || '主人') : '',
        nowMs: now(),
      });
    }

    return result;
  } catch (err) {
    log?.(`[douyin-personal-cdp] 只读采集个人主页异常: ${err?.message || err}`);
    return {
      ok: false,
      error: String(err?.message || err),
      ownWorks: result.ownWorks,
      likes: result.likes,
      favorites: result.favorites,
    };
  } finally {
    if (tempSession) {
      try { tempSession.close(); } catch {}
    }
    if (tabTarget?.id && typeof closeTargetById === 'function') {
      await closeTargetById(tabTarget.id).catch(() => {});
    }
  }
}
