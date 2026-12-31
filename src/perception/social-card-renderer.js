/**
 * 独立公开动态凭证卡片图渲染器 (src/perception/social-card-renderer.js)
 *
 * 蓝图 §3.3 规范：
 * - 彻底摆脱桌面截屏依赖：即使主人在手机上发 X / 抖音，也能精准渲染单条动态干净卡片图，0 桌面隐私泄露；
 * - 优先调用本机 Edge/Chrome --headless=new --screenshot（~400ms，完美支持中日韩与 Emoji）；
 * - 兜底纯原生 Node zlib PNG 生成器（零外部依赖，无浏览器环境仍保证产出合规有效 PNG）；
 * - 输出路径严格匹配 guard-hook.mjs 的 ALLOWED_NATIVE_MEDIA_FILE_RE：
 *   `state/media-cache/img_<24位hex>.png`（扁平无子目录，24h 自动清理）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';

const CARD_TTL_MS = 24 * 3_600_000;

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

/**
 * 国内外无头浏览器分流查找：
 * - domestic（国内网站如抖音/B站）：优先 Microsoft Edge (`msedge.exe`) 直连，未安装时回退 Chrome；
 * - overseas（国外网站如 X/Twitter）：优先 Google Chrome (`chrome.exe`) 走代理，未安装时回退 Edge。
 */
export function findLocalHeadlessBrowser(region = 'domestic') {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localApp = process.env.LOCALAPPDATA || '';
  const edgePaths = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  const chromePaths = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  ].filter(Boolean);
  const candidates = region === 'overseas'
    ? [...chromePaths, ...edgePaths]
    : [...edgePaths, ...chromePaths];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return '';
}

function formatBeijingTimeStr(tsMs) {
  const d = new Date((Number(tsMs) || Date.now()) + 8 * 3_600_000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function buildSocialCardHtml({
  platform = 'x',
  authorName = '',
  handle = '',
  text = '',
  publishedAtMs = Date.now(),
  thumbnailUrl = '',
} = {}) {
  const isDouyin = String(platform).toLowerCase() === 'douyin';
  const badgeText = isDouyin ? 'DOUYIN' : 'X · POST';
  const accent = isDouyin ? '#fe2c55' : '#38bdf8';
  const safeAuthor = escHtml(authorName || handle || '本人动态');
  const safeHandle = handle ? escHtml(handle.startsWith('@') ? handle : `@${handle}`) : '';
  const safeText = escHtml(String(text || '').trim().slice(0, 320)).replace(/\n/g, '<br/>');
  const safeTime = escHtml(formatBeijingTimeStr(publishedAtMs));
  const safeThumb = /^https?:\/\//i.test(String(thumbnailUrl || '').trim())
    ? `<div class="thumb"><img src="${escHtml(thumbnailUrl)}" alt=""/></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 640px; min-height: 260px; background: #07090e;
    font-family: "Microsoft YaHei UI", "PingFang SC", "Segoe UI", system-ui, sans-serif;
    color: #eef2f8; padding: 20px;
  }
  .card {
    background: linear-gradient(180deg, #111520 0%, #0b0e16 100%);
    border: 1px solid rgba(255,255,255,0.12);
    border-top: 2px solid ${accent};
    border-radius: 14px;
    padding: 20px 22px;
    box-shadow: 0 18px 48px rgba(0,0,0,0.55);
  }
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
  .who { display: flex; align-items: center; gap: 10px; }
  .av {
    width: 38px; height: 38px; border-radius: 50%;
    background: rgba(56,189,248,0.16); border: 1px solid ${accent};
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 16px; color: #f8fafc;
  }
  .name { font-size: 16px; font-weight: 600; color: #f8fafc; }
  .handle { font-size: 12px; color: #8c97ad; margin-top: 2px; }
  .badge {
    font-family: Consolas, monospace; font-size: 11px; letter-spacing: 0.08em;
    padding: 3px 9px; border-radius: 99px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.14); color: ${accent};
  }
  .body { font-size: 17px; line-height: 1.68; color: #e8eef7; word-break: break-word; }
  .thumb { margin-top: 14px; border-radius: 10px; overflow: hidden; max-height: 220px; border: 1px solid rgba(255,255,255,0.08); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .foot { margin-top: 16px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.07); display: flex; justify-content: space-between; font-size: 12px; color: #7a859c; font-family: Consolas, monospace; }
</style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div class="who">
        <div class="av">${escHtml((authorName || handle || 'U').slice(0, 1).toUpperCase())}</div>
        <div>
          <div class="name">${safeAuthor}</div>
          ${safeHandle ? `<div class="handle">${safeHandle}</div>` : ''}
        </div>
      </div>
      <span class="badge">${badgeText}</span>
    </div>
    <div class="body">${safeText}</div>
    ${safeThumb}
    <div class="foot"><span>${safeTime} (UTC+8)</span><span>公开动态凭证</span></div>
  </div>
</body>
</html>`;
}

// ── 零依赖纯 Node PNG 兜底编码器（保证无 Chrome/CI 环境依然输出有效合规 PNG） ──
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function writeFallbackObsidianCardPng(outPath, { accentRgb = [56, 189, 248] } = {}) {
  const w = 640;
  const h = 320;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * (w * 3 + 1);
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + 1 + x * 3;
      const inCard = x >= 24 && x < w - 24 && y >= 24 && y < h - 24;
      const isTopAccent = inCard && y >= 24 && y <= 27;
      const isBorder = inCard && (x === 24 || x === w - 25 || y === h - 25);
      if (isTopAccent) {
        raw[p] = accentRgb[0]; raw[p + 1] = accentRgb[1]; raw[p + 2] = accentRgb[2];
      } else if (isBorder) {
        raw[p] = 44; raw[p + 1] = 52; raw[p + 2] = 68;
      } else if (inCard) {
        raw[p] = 15; raw[p + 1] = 19; raw[p + 2] = 28;
      } else {
        raw[p] = 7; raw[p + 1] = 9; raw[p + 2] = 14;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(outPath, png);
}

function pruneOldCards(mediaCacheDir, nowMs) {
  try {
    const cutoff = nowMs - CARD_TTL_MS;
    for (const f of fs.readdirSync(mediaCacheDir)) {
      if (!/^img_[0-9a-f]{24}\.png$/i.test(f)) continue;
      const full = path.join(mediaCacheDir, f);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {}
    }
  } catch {}
}

/**
 * 渲染独立公开动态凭证卡片图至 state/media-cache/img_<24位hex>.png
 */
export async function renderSocialPostCard({
  ROOT,
  platform = 'x',
  authorName = '',
  handle = '',
  text = '',
  publishedAtMs = Date.now(),
  thumbnailUrl = '',
  preferHeadless = true,
  timeoutMs = 7000,
} = {}) {
  const mediaCacheDir = path.join(String(ROOT || '.'), 'state', 'media-cache');
  fs.mkdirSync(mediaCacheDir, { recursive: true });
  pruneOldCards(mediaCacheDir, Date.now());

  // 严格匹配 guard-hook.mjs 的 ALLOWED_NATIVE_MEDIA_FILE_RE（扁平直落，24 位 hex）
  const outPath = path.join(mediaCacheDir, `img_${crypto.randomBytes(12).toString('hex')}.png`);
  const html = buildSocialCardHtml({ platform, authorName, handle, text, publishedAtMs, thumbnailUrl });

  const browserRegion = String(platform).toLowerCase() === 'x' ? 'overseas' : 'domestic';
  const browser = preferHeadless ? findLocalHeadlessBrowser(browserRegion) : '';
  if (browser) {
    const tmpHtml = path.join(mediaCacheDir, `.card_${crypto.randomBytes(6).toString('hex')}.html`);
    try {
      fs.writeFileSync(tmpHtml, html, 'utf8');
      const fileUrl = `file:///${tmpHtml.replace(/\\/g, '/')}`;
      const height = Math.min(680, Math.max(280, 220 + Math.ceil((String(text || '').length / 26) * 28) + (thumbnailUrl ? 200 : 0)));
      await new Promise((resolve, reject) => {
        execFile(browser, [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--no-sandbox',
          `--window-size=640,${height}`,
          `--screenshot=${outPath}`,
          fileUrl,
        ], { timeout: timeoutMs, windowsHide: true }, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 200) {
        return { ok: true, filePath: outPath, renderer: 'headless_browser' };
      }
    } catch {
      // 自动平滑降级到纯 Node PNG 兜底渲染
    } finally {
      try { if (fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml); } catch {}
    }
  }

  writeFallbackObsidianCardPng(outPath, {
    accentRgb: String(platform).toLowerCase() === 'douyin' ? [254, 44, 85] : [56, 189, 248],
  });
  return { ok: true, filePath: outPath, renderer: 'fallback_png' };
}
