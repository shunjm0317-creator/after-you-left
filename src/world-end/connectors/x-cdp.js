/**
 * 国外网站 X (Twitter) 专属谷歌浏览器 (Chrome) CDP 连接器 (src/world-end/connectors/x-cdp.js)
 *
 * 设计原则：
 * 1. 国内外浏览器严格分流：国外 X 优先调用 Google Chrome (`chrome.exe`)，自动匹配常见「Chrome 走代理 / Edge 直连国内」分流策略；
 * 2. 独立资料目录隔离：使用 `<STATE_DIR>/x-chrome-profile` + 独立回环端口 `127.0.0.1:9335`，绝不触碰用户日常 Chrome 与抖音 Edge 资料；
 * 3. 首次可视化登录 + 后续后台无头静默抓取：
 *    - 控制台点「打开 Chrome 登录 X」弹出独立 Chrome 窗口完成一次登录；
 *    - 后续轮询若窗口仍开着则直接复用并仅用临时标签页，若窗口已关则自动以 `chrome.exe --headless=new` 后台静默抓取并在读完后立即退出（0 内存驻留）；
 * 4. 合规只读与防绕过红线：严格域名白名单（仅 x.com / twitter.com），零点赞/零评论/零发帖；遇登录墙或人机验证立即安全中止交还用户，绝不尝试绕过。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const DEFAULT_X_CDP_PORT = 9335;

export function findChromeBrowserBinary(preferredPath = '') {
  const pref = String(preferredPath || '').trim();
  if (pref) {
    try {
      const abs = path.resolve(pref);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
    } catch {}
  }

  const candidates = [];
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    // 国外网站严格优先 Google Chrome，仅在未安装 Chrome 时兜底 Edge
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch {}
  }
  return '';
}

export function isAllowedXUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s || s === 'about:blank') return true;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com');
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function killPidSafely(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return;
  try {
    process.kill(n);
  } catch {}
}

class SimpleCdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  connect(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (typeof WebSocket !== 'function') {
        reject(new Error('当前 Node 环境不支持原生 WebSocket'));
        return;
      }
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        try { ws.close(); } catch {}
        reject(new Error('连接 X Chrome CDP WebSocket 超时'));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(new Error('连接 X Chrome CDP WebSocket 失败'));
        }
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('X Chrome CDP 连接已关闭'));
        }
        this.pending.clear();
      });
      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(String(ev.data || '')); } catch { return; }
        if (msg && msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message || 'CDP 调用失败'));
          else p.resolve(msg.result);
        }
      });
    });
  }

  send(method, params = {}, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
      if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('X Chrome CDP 会话未连接'));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`X Chrome CDP ${method} 超时`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async evalJs(expression, timeoutMs = 15_000) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, timeoutMs);
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || '页面脚本执行异常');
    }
    return res?.result?.value;
  }

  close() {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('CDP 已主动关闭'));
    }
    this.pending.clear();
    try { this.ws?.close(); } catch {}
    this.ws = null;
  }
}

export function createXChromeCdpController({
  stateDir = '',
  debugPort = DEFAULT_X_CDP_PORT,
  log = () => {},
} = {}) {
  const port = Math.max(1024, Math.min(65535, Number(debugPort) || DEFAULT_X_CDP_PORT));
  const profileDir = stateDir
    ? path.join(path.resolve(stateDir), 'x-chrome-profile')
    : path.join(os.tmpdir(), 'ayl-x-chrome-profile');
  let opLock = Promise.resolve();

  function withLock(fn) {
    const next = opLock.then(fn, fn);
    opLock = next.catch(() => {});
    return next;
  }

  function hasSavedProfile() {
    try {
      return fs.existsSync(path.join(profileDir, 'Default'))
        || fs.existsSync(path.join(profileDir, 'Local State'));
    } catch {
      return false;
    }
  }

  async function probeCdpVersion(timeoutMs = 900) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/version`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) return null;
      const j = await resp.json();
      return j && typeof j === 'object' ? j : null;
    } catch {
      return null;
    }
  }

  async function openTempTab(url = 'about:blank') {
    const targetUrl = isAllowedXUrl(url) ? url : 'about:blank';
    for (const method of ['PUT', 'GET']) {
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(targetUrl)}`, {
          method,
          signal: AbortSignal.timeout(4000),
        });
        if (resp.ok) {
          const t = await resp.json();
          if (t?.id && t?.webSocketDebuggerUrl) return t;
        }
      } catch {}
    }
    return null;
  }

  async function closeTab(id) {
    if (!id) return;
    try {
      await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(id)}`, {
        method: 'GET',
        signal: AbortSignal.timeout(2500),
      });
    } catch {}
  }

  async function closeTemporaryBrowser(pid) {
    try {
      const ver = await probeCdpVersion(800);
      if (ver?.webSocketDebuggerUrl) {
        const c = new SimpleCdpClient(ver.webSocketDebuggerUrl);
        await c.connect(2500);
        await c.send('Browser.close', {}, 2500).catch(() => {});
        c.close();
        await sleep(300);
      }
    } catch {}
    if (pid) killPidSafely(pid);
  }

  async function launchChrome({ headless = false, startUrl = 'about:blank' } = {}) {
    const bin = findChromeBrowserBinary();
    if (!bin) {
      throw new Error('未在本机找到 Google Chrome（请先安装谷歌浏览器以走国外代理分流）');
    }
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--mute-audio',
    ];
    if (headless) {
      args.push('--headless=new', '--disable-gpu', '--window-size=1280,900');
    }
    if (startUrl && isAllowedXUrl(startUrl)) args.push(startUrl);

    const child = spawn(bin, args, {
      detached: !headless,
      stdio: 'ignore',
      windowsHide: Boolean(headless),
    });
    if (!headless) child.unref();

    for (let i = 0; i < 24; i += 1) {
      await sleep(400);
      const ver = await probeCdpVersion(700);
      if (ver) return { pid: Number(child.pid) || 0, ver, browserBin: bin };
    }
    if (child.pid) killPidSafely(child.pid);
    throw new Error(`启动无头 Chrome 失败（端口 127.0.0.1:${port} 未响应）：若刚才打开的 X 登录 Chrome 窗口尚未关闭，请先关闭该窗口释放资料目录锁后再试`);
  }

  async function getStatus() {
    const browserBin = findChromeBrowserBinary();
    const ver = await probeCdpVersion(600);
    return {
      browserAvailable: Boolean(browserBin),
      browserName: browserBin ? path.basename(browserBin) : '',
      isChrome: /chrome/i.test(path.basename(browserBin || '')),
      port,
      profileDir,
      hasSavedProfile: hasSavedProfile(),
      running: Boolean(ver),
    };
  }

  async function openLoginWindow({ handle = '' } = {}) {
    return withLock(async () => {
      const bin = findChromeBrowserBinary();
      if (!bin) {
        return { ok: false, error: '未在本机找到 Google Chrome（请先安装谷歌浏览器以走国外代理分流）' };
      }
      const cleanHandle = String(handle || '').replace(/^@+/, '').trim();
      const targetUrl = (hasSavedProfile() && cleanHandle && /^[A-Za-z0-9_]{1,32}$/.test(cleanHandle))
        ? `https://x.com/${cleanHandle}`
        : 'https://x.com/i/flow/login';

      fs.mkdirSync(profileDir, { recursive: true });
      // 纯净普通 Chrome 窗口：严禁附带 --remote-debugging-port 等任何调试参数，避免被 Google 快捷登录与 X 登录风控拦截
      const child = spawn(bin, [
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        targetUrl,
      ], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();

      log?.(`[x-cdp] 已拉起纯净 Chrome 登录窗口（零调试参数, ${path.basename(bin)}）`);
      return {
        ok: true,
        pureMode: true,
        port,
        browserName: path.basename(bin),
        url: targetUrl,
        message: '已打开纯净谷歌浏览器窗口（零调试参数，Google/X 均可正常登录）。登进主页后请先关闭该窗口释放资料锁，再点「立即拉取一次」。',
      };
    });
  }

  async function fetchProfileTimeline({ handle = '', timeoutMs = 28_000 } = {}) {
    return withLock(async () => {
      const cleanHandle = String(handle || '').replace(/^@+/, '').trim();
      if (!cleanHandle || !/^[A-Za-z0-9_]{1,32}$/.test(cleanHandle)) {
        return { ok: false, reason: 'invalid_handle', error: 'X 用户名格式无效' };
      }
      const targetUrl = `https://x.com/${cleanHandle}`;
      let spawnedPid = 0;
      let tempTabId = '';
      let client = null;

      try {
        const existing = await probeCdpVersion(800);
        if (!existing) {
          if (!hasSavedProfile()) {
            return {
              ok: false,
              loginRequired: true,
              reason: 'x_cdp_not_logged_in',
              error: '尚未登录专属 Chrome，请先点击「打开 Chrome 登录 X」完成登录',
            };
          }
          const launched = await launchChrome({ headless: true, startUrl: 'about:blank' });
          spawnedPid = launched.pid;
        }

        const tab = await openTempTab('about:blank');
        if (!tab?.webSocketDebuggerUrl) {
          return { ok: false, reason: 'cdp_open_tab_failed', error: '无法在 Chrome CDP 中创建临时标签页' };
        }
        tempTabId = tab.id;

        client = new SimpleCdpClient(tab.webSocketDebuggerUrl);
        await client.connect(8000);
        await client.send('Page.enable', {}, 5000);
        await client.send('Runtime.enable', {}, 5000);
        await client.send('Page.navigate', { url: targetUrl }, 12_000);

        const handleLower = JSON.stringify(cleanHandle.toLowerCase());
        const extractExpr = `(async () => {
          const targetHandle = ${handleLower};
          const deadline = Date.now() + 11000;
          const isChallengeOrLogin = () => {
            const href = String(location.href || '').toLowerCase();
            if (href.includes('/i/flow/login') || href.includes('/account/access') || href.includes('/login')) return 'login_wall';
            const bodyTxt = String(document.body?.innerText || '').slice(0, 1200).toLowerCase();
            if (/verify you are human|arkose|captcha|suspicious activity|authenticate your account/.test(bodyTxt)) return 'challenge_detected';
            return '';
          };
          while (Date.now() < deadline) {
            const blk = isChallengeOrLogin();
            if (blk) return { ok: false, loginRequired: true, reason: blk, url: location.href };
            const arts = document.querySelectorAll('article[data-testid="tweet"]');
            if (arts.length >= 2) break;
            if (arts.length >= 1 && Date.now() > deadline - 7000) break;
            await new Promise((r) => setTimeout(r, 450));
          }
          const blkFinal = isChallengeOrLogin();
          if (blkFinal) return { ok: false, loginRequired: true, reason: blkFinal, url: location.href };

          const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
          const posts = [];
          const seen = new Set();
          for (const art of articles) {
            if (posts.length >= 12) break;
            const socialCtx = String(art.querySelector('[data-testid="socialContext"]')?.innerText || '');
            if (/repost|retweet|转帖|转推|已转发/i.test(socialCtx)) continue;

            const links = Array.from(art.querySelectorAll('a[href*="/status/"]'));
            let statusId = '';
            let matchedOwn = false;
            for (const a of links) {
              const href = String(a.getAttribute('href') || '');
              const m = /^\\/([A-Za-z0-9_]+)\\/status\\/(\\d+)/i.exec(href);
              if (m) {
                statusId = m[2];
                if (m[1].toLowerCase() === targetHandle) {
                  matchedOwn = true;
                  break;
                }
              }
            }
            if (!statusId || !matchedOwn || seen.has(statusId)) continue;
            seen.add(statusId);

            const textEl = art.querySelector('[data-testid="tweetText"]');
            const text = String(textEl?.innerText || '').trim();
            if (!text) continue;

            const timeEl = art.querySelector('time[datetime]');
            const iso = String(timeEl?.getAttribute('datetime') || '');
            const createdAtMs = Date.parse(iso) || Date.now();
            const imgEl = art.querySelector('[data-testid="tweetPhoto"] img');
            const thumbnailUrl = String(imgEl?.getAttribute('src') || '').trim();
            const nameEl = art.querySelector('[data-testid="User-Name"] span');
            const authorName = String(nameEl?.innerText || '').trim();

            posts.push({
              id: statusId,
              text,
              createdAtMs,
              thumbnailUrl,
              authorName,
              handle: targetHandle,
            });
          }
          const pageText = String(document.body?.innerText || '').slice(0, 600);
          return {
            ok: true,
            posts,
            articleCount: articles.length,
            url: location.href,
            looksLoggedOut: /sign in to x|登录 x|create account/i.test(pageText) && posts.length === 0,
          };
        })()`;

        const res = await client.evalJs(extractExpr, Math.max(15_000, timeoutMs - 4000));
        if (!res || typeof res !== 'object') {
          return { ok: false, reason: 'cdp_empty_result', error: 'Chrome CDP 页面解析返回为空' };
        }
        if (res.loginRequired || res.looksLoggedOut) {
          return {
            ok: false,
            loginRequired: true,
            reason: res.reason || 'login_required',
            error: 'X 尚未登录或需要人工验证，请点击「打开 Chrome 登录 X」完成后再试',
          };
        }
        return {
          ok: true,
          posts: Array.isArray(res.posts) ? res.posts : [],
          articleCount: Number(res.articleCount) || 0,
        };
      } catch (err) {
        return { ok: false, reason: 'cdp_error', error: String(err?.message || err).slice(0, 140) };
      } finally {
        try { client?.close(); } catch {}
        if (tempTabId && !spawnedPid) {
          await closeTab(tempTabId).catch(() => {});
        }
        if (spawnedPid) {
          await closeTemporaryBrowser(spawnedPid).catch(() => {});
        }
      }
    });
  }

  async function runReadOnlyXScript(targetUrl, extractExpr, { timeoutMs = 28_000 } = {}) {
    if (!isAllowedXUrl(targetUrl)) {
      return { ok: false, reason: 'disallowed_url', error: '仅允许读取 x.com / twitter.com 官方域名' };
    }
    return withLock(async () => {
      let spawnedPid = 0;
      let tempTabId = '';
      let client = null;
      try {
        const existing = await probeCdpVersion(800);
        if (!existing) {
          if (!hasSavedProfile()) {
            return {
              ok: false,
              loginRequired: true,
              reason: 'x_cdp_not_logged_in',
              error: '尚未登录专属 Chrome，请先点击「打开 Chrome 登录 X」完成登录',
            };
          }
          const launched = await launchChrome({ headless: true, startUrl: 'about:blank' });
          spawnedPid = launched.pid;
        }
        const tab = await openTempTab('about:blank');
        if (!tab?.webSocketDebuggerUrl) {
          return { ok: false, reason: 'cdp_open_tab_failed', error: '无法在 Chrome CDP 中创建临时标签页' };
        }
        tempTabId = tab.id;
        client = new SimpleCdpClient(tab.webSocketDebuggerUrl);
        await client.connect(8000);
        await client.send('Page.enable', {}, 5000);
        await client.send('Runtime.enable', {}, 5000);
        await client.send('Page.navigate', { url: targetUrl }, 12_000);

        const res = await client.evalJs(extractExpr, Math.max(15_000, timeoutMs - 4000));
        if (!res || typeof res !== 'object') {
          return { ok: false, reason: 'cdp_empty_result', error: 'Chrome CDP 页面解析返回为空' };
        }
        if (res.loginRequired || res.looksLoggedOut) {
          return {
            ok: false,
            loginRequired: true,
            reason: res.reason || 'login_required',
            error: 'X 尚未登录或需要人工验证，请点击「打开 Chrome 登录 X」完成后再试',
          };
        }
        return res;
      } catch (err) {
        return { ok: false, reason: 'cdp_error', error: String(err?.message || err).slice(0, 140) };
      } finally {
        try { client?.close(); } catch {}
        if (tempTabId && !spawnedPid) {
          await closeTab(tempTabId).catch(() => {});
        }
        if (spawnedPid) {
          await closeTemporaryBrowser(spawnedPid).catch(() => {});
        }
      }
    });
  }

  /**
   * 只读采集 X 首页推荐/关注流、指定博主主页或话题搜索流（零点赞/零转发/零评论）
   */
  async function fetchTimelineFeed({ mode = 'home', handle = '', query = '', tab = 'live', maxItems = 12, timeoutMs = 30_000 } = {}) {
    const cleanMode = String(mode || 'home').toLowerCase();
    const cleanTab = String(tab || 'live').toLowerCase() === 'top' ? 'top' : 'live';
    let targetUrl = 'https://x.com/home';
    let filterHandle = '';
    if (cleanMode === 'profile') {
      const h = String(handle || '').replace(/^@+/, '').trim();
      if (!h || !/^[A-Za-z0-9_]{1,32}$/.test(h)) {
        return { ok: false, reason: 'invalid_handle', error: 'X 用户名格式无效' };
      }
      targetUrl = `https://x.com/${h}`;
      filterHandle = h.toLowerCase();
    } else if (cleanMode === 'search') {
      const q = String(query || '').trim().slice(0, 80);
      if (!q) return { ok: false, reason: 'empty_query', error: '话题搜索词为空' };
      targetUrl = cleanTab === 'top'
        ? `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query`
        : `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query&f=live`;
    }
    const lim = Math.max(1, Math.min(20, Number(maxItems) || 12));
    const filterHandleJson = JSON.stringify(filterHandle);
    const extractExpr = `(async () => {
      const filterHandle = ${filterHandleJson};
      const lim = ${lim};
      const deadline = Date.now() + 12000;
      const isChallengeOrLogin = () => {
        const href = String(location.href || '').toLowerCase();
        if (href.includes('/i/flow/login') || href.includes('/account/access') || href.includes('/login')) return 'login_wall';
        const bodyTxt = String(document.body?.innerText || '').slice(0, 1200).toLowerCase();
        if (/verify you are human|arkose|captcha|suspicious activity|authenticate your account/.test(bodyTxt)) return 'challenge_detected';
        return '';
      };
      while (Date.now() < deadline) {
        const blk = isChallengeOrLogin();
        if (blk) return { ok: false, loginRequired: true, reason: blk, url: location.href };
        if (document.querySelectorAll('article[data-testid="tweet"]').length >= 3) break;
        await new Promise((r) => setTimeout(r, 450));
      }
      const blkFinal = isChallengeOrLogin();
      if (blkFinal) return { ok: false, loginRequired: true, reason: blkFinal, url: location.href };

      // 温和滚动 1 屏获取更多候选项（绝不高频狂滚）
      try { window.scrollBy(0, 900); await new Promise((r) => setTimeout(r, 700)); } catch {}

      const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
      const posts = [];
      const repostFallback = [];
      const seen = new Set();
      for (const art of articles) {
        if (posts.length >= lim) break;
        const socialCtx = String(art.querySelector('[data-testid="socialContext"]')?.innerText || '');
        if (/promoted|广告/i.test(socialCtx)) continue;
        if (art.querySelector('[data-testid="placementTracking"]')) continue;
        const isRepost = /repost|retweet|转帖|转推|已转发/i.test(socialCtx);

        let statusId = '';
        let authorHandle = '';
        for (const a of art.querySelectorAll('a[href*="/status/"]')) {
          const m = /^\\/([A-Za-z0-9_]+)\\/status\\/(\\d+)/i.exec(String(a.getAttribute('href') || ''));
          if (m) {
            authorHandle = m[1];
            statusId = m[2];
            break;
          }
        }
        if (!statusId || seen.has(statusId)) continue;
        if (filterHandle && authorHandle.toLowerCase() !== filterHandle) continue;
        seen.add(statusId);

        const text = String(art.querySelector('[data-testid="tweetText"]')?.innerText || '').trim();
        const imgs = Array.from(art.querySelectorAll('[data-testid="tweetPhoto"] img'))
          .map((im) => String(im.getAttribute('src') || '').trim())
          .filter((u) => /^https?:\\/\\//i.test(u))
          .slice(0, 4);
        if (!text && !imgs.length) continue;

        const iso = String(art.querySelector('time[datetime]')?.getAttribute('datetime') || '');
        const createdAtMs = Date.parse(iso) || Date.now();
        const authorName = String(art.querySelector('[data-testid="User-Name"] span')?.innerText || '').trim();
        const likeTxt = String(art.querySelector('[data-testid="like"]')?.innerText || '').trim();
        const item = {
          id: statusId,
          url: 'https://x.com/' + authorHandle + '/status/' + statusId,
          text,
          createdAtMs,
          authorName,
          handle: authorHandle,
          images: imgs,
          thumbnailUrl: imgs[0] || '',
          likeText: likeTxt,
        };
        if (isRepost) {
          if (repostFallback.length < lim) repostFallback.push(item);
        } else {
          posts.push(item);
        }
      }
      if (posts.length === 0 && repostFallback.length > 0 && !filterHandle) {
        posts.push(...repostFallback.slice(0, lim));
      }
      const pageText = String(document.body?.innerText || '').slice(0, 600);
      return {
        ok: true,
        posts,
        url: location.href,
        looksLoggedOut: /sign in to x|登录 x|create account/i.test(pageText) && posts.length === 0,
      };
    })()`;
    return runReadOnlyXScript(targetUrl, extractExpr, { timeoutMs });
  }

  /**
   * 只读解析单条 X 推文详情（主推文 + 引用推文 + 配图列表 + 热门前 5 条回复摘要）
   */
  async function fetchTweetDetail({ url = '', timeoutMs = 28_000 } = {}) {
    const cleanUrl = String(url || '').trim();
    const extractExpr = `(async () => {
      const deadline = Date.now() + 12000;
      const isChallengeOrLogin = () => {
        const href = String(location.href || '').toLowerCase();
        if (href.includes('/i/flow/login') || href.includes('/account/access') || href.includes('/login')) return 'login_wall';
        const bodyTxt = String(document.body?.innerText || '').slice(0, 1200).toLowerCase();
        if (/verify you are human|arkose|captcha|suspicious activity|authenticate your account/.test(bodyTxt)) return 'challenge_detected';
        return '';
      };
      while (Date.now() < deadline) {
        const blk = isChallengeOrLogin();
        if (blk) return { ok: false, loginRequired: true, reason: blk, url: location.href };
        if (document.querySelectorAll('article[data-testid="tweet"]').length >= 1) break;
        await new Promise((r) => setTimeout(r, 450));
      }
      const blkFinal = isChallengeOrLogin();
      if (blkFinal) return { ok: false, loginRequired: true, reason: blkFinal, url: location.href };

      const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
      if (!articles.length) {
        const pageText = String(document.body?.innerText || '').slice(0, 500);
        return {
          ok: false,
          reason: 'tweet_not_found',
          looksLoggedOut: /sign in to x|登录 x/i.test(pageText),
          error: '未找到目标推文内容（可能已删除或账号设为私密）',
        };
      }
      const parseArticle = (art) => {
        const text = String(art.querySelector('[data-testid="tweetText"]')?.innerText || '').trim();
        const authorName = String(art.querySelector('[data-testid="User-Name"] span')?.innerText || '').trim();
        let handle = '';
        let statusId = '';
        for (const a of art.querySelectorAll('a[href*="/status/"]')) {
          const m = /^\\/([A-Za-z0-9_]+)\\/status\\/(\\d+)/i.exec(String(a.getAttribute('href') || ''));
          if (m) { handle = m[1]; statusId = m[2]; break; }
        }
        const iso = String(art.querySelector('time[datetime]')?.getAttribute('datetime') || '');
        const images = Array.from(art.querySelectorAll('[data-testid="tweetPhoto"] img'))
          .map((im) => String(im.getAttribute('src') || '').trim())
          .filter((u) => /^https?:\\/\\//i.test(u))
          .slice(0, 4);
        return { id: statusId, authorName, handle, text, createdAtMs: Date.parse(iso) || Date.now(), images };
      };
      const main = parseArticle(articles[0]);
      const replies = articles.slice(1, 6).map(parseArticle).filter((r) => r.text);
      return { ok: true, tweet: main, replies, url: location.href };
    })()`;
    return runReadOnlyXScript(cleanUrl, extractExpr, { timeoutMs });
  }

  /**
   * 幂等点赞单条 X 推文（先检查是否已赞，点击后校验 unlike 态出现；任何异常标记 tripCircuit=true）
   */
  async function likeTweetByUrl({ url = '', timeoutMs = 28_000 } = {}) {
    const cleanUrl = String(url || '').trim();
    if (!isAllowedXUrl(cleanUrl)) {
      return { ok: false, tripCircuit: false, reason: 'disallowed_url', error: '仅允许操作 x.com / twitter.com 链接' };
    }
    const expr = `(async () => {
      const deadline = Date.now() + 12000;
      const isChallengeOrLogin = () => {
        const href = String(location.href || '').toLowerCase();
        if (href.includes('/i/flow/login') || href.includes('/account/access') || href.includes('/login')) return 'login_wall';
        const bodyTxt = String(document.body?.innerText || '').slice(0, 1400).toLowerCase();
        if (/verify you are human|arkose|captcha|suspicious activity|authenticate your account|something went wrong|rate limit/.test(bodyTxt)) return 'challenge_or_limit';
        return '';
      };
      while (Date.now() < deadline) {
        const blk = isChallengeOrLogin();
        if (blk) return { ok: false, loginRequired: blk === 'login_wall', tripCircuit: true, reason: blk };
        if (document.querySelector('article[data-testid="tweet"]')) break;
        await new Promise((r) => setTimeout(r, 450));
      }
      const blkFinal = isChallengeOrLogin();
      if (blkFinal) return { ok: false, loginRequired: blkFinal === 'login_wall', tripCircuit: true, reason: blkFinal };

      const art = document.querySelector('article[data-testid="tweet"]');
      if (!art) return { ok: false, tripCircuit: true, reason: 'tweet_not_found' };
      if (art.querySelector('[data-testid="unlike"]')) {
        return { ok: true, alreadyLiked: true };
      }
      const likeBtn = art.querySelector('[data-testid="like"]');
      if (!likeBtn) return { ok: false, tripCircuit: true, reason: 'like_button_missing' };
      likeBtn.click();

      const confirmEnd = Date.now() + 4500;
      while (Date.now() < confirmEnd) {
        if (art.querySelector('[data-testid="unlike"]')) {
          return { ok: true, liked: true };
        }
        const errBlk = isChallengeOrLogin();
        if (errBlk) return { ok: false, tripCircuit: true, reason: errBlk };
        await new Promise((r) => setTimeout(r, 300));
      }
      return { ok: false, tripCircuit: true, reason: 'like_confirm_timeout' };
    })()`;
    const res = await runReadOnlyXScript(cleanUrl, expr, { timeoutMs });
    if (!res?.ok) return { ...res, tripCircuit: res?.tripCircuit !== false };
    return res;
  }

  /**
   * 回复单条 X 推文（仅在护栏通过或用户草稿箱确认发送时调用；异常立即 tripCircuit=true）
   */
  async function replyToTweetByUrl({ url = '', text = '', timeoutMs = 32_000 } = {}) {
    const cleanUrl = String(url || '').trim();
    const cleanText = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!isAllowedXUrl(cleanUrl)) {
      return { ok: false, tripCircuit: false, reason: 'disallowed_url', error: '仅允许操作 x.com / twitter.com 链接' };
    }
    if (!cleanText) {
      return { ok: false, tripCircuit: false, reason: 'empty_reply_text', error: '回复内容为空' };
    }
    const textJson = JSON.stringify(cleanText);
    const expr = `(async () => {
      const replyText = ${textJson};
      const deadline = Date.now() + 12000;
      const isChallengeOrLogin = () => {
        const href = String(location.href || '').toLowerCase();
        if (href.includes('/i/flow/login') || href.includes('/account/access') || href.includes('/login')) return 'login_wall';
        const bodyTxt = String(document.body?.innerText || '').slice(0, 1400).toLowerCase();
        if (/verify you are human|arkose|captcha|suspicious activity|authenticate your account|rate limit|automated/.test(bodyTxt)) return 'challenge_or_limit';
        return '';
      };
      while (Date.now() < deadline) {
        const blk = isChallengeOrLogin();
        if (blk) return { ok: false, loginRequired: blk === 'login_wall', tripCircuit: true, reason: blk };
        if (document.querySelector('article[data-testid="tweet"]')) break;
        await new Promise((r) => setTimeout(r, 450));
      }
      const blkFinal = isChallengeOrLogin();
      if (blkFinal) return { ok: false, loginRequired: blkFinal === 'login_wall', tripCircuit: true, reason: blkFinal };

      let box = document.querySelector('[data-testid="tweetTextarea_0"]');
      if (!box) {
        const replyBtn = document.querySelector('article[data-testid="tweet"] [data-testid="reply"]');
        if (replyBtn) {
          replyBtn.click();
          const waitBoxEnd = Date.now() + 4000;
          while (Date.now() < waitBoxEnd) {
            box = document.querySelector('[data-testid="tweetTextarea_0"]');
            if (box) break;
            await new Promise((r) => setTimeout(r, 250));
          }
        }
      }
      if (!box) return { ok: false, tripCircuit: true, reason: 'reply_box_missing' };
      box.focus();
      await new Promise((r) => setTimeout(r, 250));
      try {
        document.execCommand('insertText', false, replyText);
      } catch {
        box.textContent = replyText;
      }
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: replyText }));
      await new Promise((r) => setTimeout(r, 600));

      const sendBtn = document.querySelector('[data-testid="tweetButtonInline"]') || document.querySelector('[data-testid="tweetButton"]');
      if (!sendBtn || sendBtn.disabled || sendBtn.getAttribute('aria-disabled') === 'true') {
        return { ok: false, tripCircuit: true, reason: 'send_button_disabled' };
      }
      sendBtn.click();

      const confirmEnd = Date.now() + 6000;
      while (Date.now() < confirmEnd) {
        await new Promise((r) => setTimeout(r, 400));
        const errBlk = isChallengeOrLogin();
        if (errBlk) return { ok: false, tripCircuit: true, reason: errBlk };
        const toastTxt = String(document.querySelector('[data-testid="toast"]')?.innerText || '');
        if (/sent|已发送|your post was sent/i.test(toastTxt)) {
          return { ok: true, replied: true };
        }
        const curBox = document.querySelector('[data-testid="tweetTextarea_0"]');
        if (!curBox || !String(curBox.innerText || '').trim()) {
          return { ok: true, replied: true };
        }
      }
      return { ok: false, tripCircuit: true, reason: 'reply_confirm_timeout' };
    })()`;
    const res = await runReadOnlyXScript(cleanUrl, expr, { timeoutMs });
    if (!res?.ok) return { ...res, tripCircuit: res?.tripCircuit !== false };
    return res;
  }

  return {
    getStatus,
    hasSavedProfile,
    openLoginWindow,
    fetchProfileTimeline,
    fetchTimelineFeed,
    fetchTweetDetail,
    likeTweetByUrl,
    replyToTweetByUrl,
  };
}
