import { computeAdaptiveCursorPollIntervalMs } from '../src/desktop-cursor-backoff.js';
// 你离开后的世界 —— 透明桌面 Live2D 窗口外壳 (desktop/main.mjs)
// 保留已验证的 Windows 透明窗防灰框、非聚焦像素级穿透、多屏适配、自动隐身截屏与宿主 PID 看门狗。
import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, Menu, nativeImage, powerMonitor, screen, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.HAGEMI_PANEL_PORT);
const token = process.env.HAGEMI_PANEL_TOKEN || '';
const hostPid = Number(process.env.HAGEMI_HOST_PID);
const dataDir = process.env.HAGEMI_DATA_DIR;
const petPath = String(process.env.HAGEMI_PET_PATH || '/pet').startsWith('/')
  ? String(process.env.HAGEMI_PET_PATH || '/pet')
  : '/pet';
const SHORTCUTS = ['Control+Alt+H', 'Control+Alt+Shift+H'];
let shortcut = '';
const CAPTURE_WIDTH = 1920;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('HAGEMI_PANEL_PORT is missing: the bridge starts this window.');
  app.exit(2);
}
const ORIGIN = `http://127.0.0.1:${port}`;
const PAGE = `${ORIGIN}${petPath}?host=desktop${token ? `&token=${encodeURIComponent(token)}` : ''}`;
const CHAT_PAGE = `${ORIGIN}${petPath}?host=desktop&mode=chat${token ? `&token=${encodeURIComponent(token)}` : ''}`;
const CONSOLE_PET_URL = `${ORIGIN}/?${token ? `token=${encodeURIComponent(token)}&` : ''}view=pet#pet`;

app.setName('你离开后的世界');
if (dataDir) app.setPath('userData', join(dataDir, 'desktop-profile'));
if (process.platform === 'win32') app.setAppUserModelId('AfterYouLeft.Pet');
// 允许失焦状态下继续驱动 Live2D 动画与口型
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// 防止透明交换链局部脏矩形与 MPO 色彩空间偏移导致灰框或偏色
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.commandLine.appendSwitch('disable-accelerated-2d-canvas');
app.commandLine.appendSwitch('ui-disable-partial-swap');
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-direct-composition-video-overlays');
  app.commandLine.appendSwitch('disable-features', 'DirectCompositionOverlays,DirectCompositionSoftwareOverlays,CanvasOopRasterization');
}

let win = null, chatWin = null, tray = null, interactive = false, focused = false, shown = true;
let petHidden = false;
let lastForegroundInfo = { process: '', title: '', fullscreen: false };
let chatAnchor = { x: 0.5, y: 0.86 };
let chatOpenedAt = 0;
let chatRecording = false;
let chatDragging = false;
let chatDragStartWinPos = null;
const CHAT_WIN_W = 360;
const CHAT_WIN_H = 68;
let displayId = Number(process.env.HAGEMI_DESKTOP_DISPLAY) || null;
let labels = {
  show: '显示桌宠',
  hide: '隐藏桌宠',
  chat: '快聊…',
  settings: '打开控制台…',
  display: '切换到显示器',
  pause: '关闭桌宠',
  shortcut: '显示或隐藏',
};

const display = () => screen.getAllDisplays().find(d => d.id === displayId) || screen.getPrimaryDisplay();
const alive = () => win && !win.isDestroyed();
const chatAlive = () => chatWin && !chatWin.isDestroyed();
const fromPage = event => alive() && event.sender === win.webContents;
const fromChatPage = event => chatAlive() && event.sender === chatWin.webContents;
const command = name => { if (alive()) win.webContents.send('hagemi:command', name); };

function applyTopSafeClip(workArea) {
  if (!alive() || process.platform !== 'win32') return;
  // 在 Windows 11 上将窗口内核 HRGN 顶部 32px 物理裁出，DWM 绝无法在顶部绘制 22px 白色标题栏
  const topClip = 32;
  const h = Math.max(1, Math.round(workArea.height) - topClip);
  const w = Math.max(1, Math.round(workArea.width));
  try { win.setShape([{ x: 0, y: topClip, width: w, height: h }]); } catch {}
}

function fit() {
  if (!alive()) return;
  const { workArea } = display();
  const cur = win.getBounds();
  if (cur.x !== workArea.x || cur.y !== workArea.y || cur.width !== workArea.width || cur.height !== workArea.height) {
    win.setResizable(true);
    win.setBounds(workArea);
    win.setBounds(workArea);
    win.setResizable(false);
  }
  applyTopSafeClip(workArea);
  positionChatWin();
}

function positionChatWin() {
  if (!chatAlive()) return;
  const { workArea } = display();
  const cx = Math.max(0.08, Math.min(0.92, Number(chatAnchor.x) || 0.5));
  const cy = Math.max(0.06, Math.min(0.95, Number(chatAnchor.y) || 0.86));
  const x = Math.round(Math.max(workArea.x, Math.min(workArea.x + workArea.width - CHAT_WIN_W, workArea.x + workArea.width * cx - CHAT_WIN_W / 2)));
  const y = Math.round(Math.max(workArea.y, Math.min(workArea.y + workArea.height - CHAT_WIN_H, workArea.y + workArea.height * cy - CHAT_WIN_H / 2)));
  try { chatWin.setBounds({ x, y, width: CHAT_WIN_W, height: CHAT_WIN_H }); } catch {}
}

function getWindowHwndStr(targetWin) {
  if (!targetWin || targetWin.isDestroyed()) return '';
  try {
    const buf = targetWin.getNativeWindowHandle();
    if (buf.length >= 8) return buf.readBigUInt64LE(0).toString();
    if (buf.length >= 4) return String(buf.readUInt32LE(0));
  } catch {}
  return '';
}

function requestNativeFocus(targetWin = chatWin) {
  if (process.platform !== 'win32' || !mouseHookProc?.stdin?.writable) return;
  const hwndStr = getWindowHwndStr(targetWin);
  if (!hwndStr) return;
  try { mouseHookProc.stdin.write(`focus ${hwndStr}\n`); } catch {}
}

let chatFocusTimer = null;
function openChatWin() {
  if (!chatAlive()) return;
  if (chatFocusTimer) { clearTimeout(chatFocusTimer); chatFocusTimer = null; }
  chatOpenedAt = Date.now();
  focused = true;
  positionChatWin();
  try { chatWin.setAlwaysOnTop(true, 'screen-saver'); } catch {}
  chatWin.show();
  try { chatWin.moveTop(); } catch {}
  requestNativeFocus(chatWin);
  try { chatWin.focus(); } catch {}
  try { chatWin.webContents.focus(); } catch {}
  chatWin.webContents.send('hagemi:chat-open');
  chatFocusTimer = setTimeout(() => {
    chatFocusTimer = null;
    if (!chatAlive() || !chatWin.isVisible()) return;
    requestNativeFocus(chatWin);
    try { chatWin.focus(); } catch {}
    try { chatWin.webContents.focus(); } catch {}
    chatWin.webContents.send('hagemi:chat-open');
  }, 85);
}

function hideChatWin() {
  if (chatFocusTimer) { clearTimeout(chatFocusTimer); chatFocusTimer = null; }
  focused = false;
  chatDragging = false;
  chatDragStartWinPos = null;
  if (chatAlive() && chatWin.isVisible()) {
    try { chatWin.hide(); } catch {}
  }
}

function toggleChatWin() {
  if (!chatAlive()) return;
  if (chatWin.isVisible()) hideChatWin();
  else openChatWin();
}

function setVisible(visible) {
  if (!alive()) return;
  shown = visible;
  if (visible) win.showInactive(); else win.hide();
  buildTray();
}

const inSight = () => shown && !petHidden;
function toggle() {
  if (inSight()) { setVisible(false); return; }
  setVisible(true);
  if (petHidden) command('unhide');
}

function create() {
  const { workArea } = display();
  win = new BrowserWindow({
    ...workArea,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: join(HERE, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: !!process.env.HAGEMI_DEVTOOLS,
    },
  });
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyTopSafeClip(workArea);
  win.on('show', () => applyTopSafeClip(display().workArea));
  win.setIgnoreMouseEvents(true);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const reqUrl = String(details?.requestingUrl || wc?.getURL?.() || '');
    callback(permission === 'media' && reqUrl.startsWith(`${ORIGIN}/`));
  });
  win.webContents.session.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    const orig = String(requestingOrigin || wc?.getURL?.() || '');
    return permission === 'media' && orig.startsWith(ORIGIN);
  });
  win.webContents.on('did-fail-load', (_event, code) => {
    if (code !== -3) setTimeout(() => alive() && win.loadURL(PAGE), 2000);
  });
  win.webContents.on('render-process-gone', () => {
    setTimeout(() => alive() && win.loadURL(PAGE), 1000);
  });
  win.webContents.on('did-start-navigation', (_event, _url, _inPage, isMainFrame) => {
    if (isMainFrame && petHidden) { petHidden = false; buildTray(); }
  });
  win.webContents.on('console-message', (details) => {
    const level = typeof details === 'object' && details !== null ? Number(details.level) : 0;
    const message = typeof details === 'object' && details !== null ? String(details.message || '') : String(details || '');
    if (level >= 2 || details?.level === 'warning' || details?.level === 'error') {
      console.error(`[pet-renderer:${details?.level ?? level}] ${message}`);
    }
  });
  win.once('ready-to-show', () => {
    if (!alive()) return;
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch {}
    if (shown) win.showInactive();
  });
  win.loadURL(PAGE);
  if (process.env.HAGEMI_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });

  // 独立超轻量快聊窗：平时隐藏，呼出时立即抢占键盘焦点，失焦即隐藏（杜绝 Windows 11 透明窗失焦白色标题栏）
  chatWin = new BrowserWindow({
    width: CHAT_WIN_W,
    height: CHAT_WIN_H,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: true,
    show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: join(HERE, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  chatWin.setAlwaysOnTop(true, 'screen-saver');
  positionChatWin();
  chatWin.on('blur', () => {
    if (Date.now() - chatOpenedAt < 280) return;
    if (chatRecording || chatDragging) return;
    hideChatWin();
  });
  chatWin.webContents.on('did-fail-load', (_event, code) => {
    if (code !== -3) setTimeout(() => chatAlive() && chatWin.loadURL(CHAT_PAGE), 2000);
  });
  chatWin.loadURL(CHAT_PAGE);
  win.on('closed', () => {
    if (chatAlive()) {
      try { chatWin.destroy(); } catch {}
    }
  });
}

let lastPoint = { x: NaN, y: NaN }, lastSentAt = 0, lastMovedAt = 0;
let cachedIdleSec = 0, cachedIdleReadAt = 0;
export { computeAdaptiveCursorPollIntervalMs };
function pollCursor() {
  if (!alive() || !shown) return 250;
  const point = screen.getCursorScreenPoint(), bounds = win.getBounds(), now = Date.now();
  const moved = point.x !== lastPoint.x || point.y !== lastPoint.y;
  if (moved) lastMovedAt = now;
  if (now - cachedIdleReadAt >= 1000) {
    cachedIdleSec = powerMonitor.getSystemIdleTime();
    cachedIdleReadAt = now;
  }
  const margin = 140;
  const nearWindow = point.x >= bounds.x - margin && point.x <= bounds.x + bounds.width + margin
    && point.y >= bounds.y - margin && point.y <= bounds.y + bounds.height + margin;
  const nextInterval = computeAdaptiveCursorPollIntervalMs({
    shown,
    petHidden,
    interactive,
    focused,
    nearWindow,
    stationaryMs: lastMovedAt > 0 ? (now - lastMovedAt) : 0,
    idleSec: cachedIdleSec,
  });
  if (!moved && now - lastSentAt < 1000) return nextInterval;
  lastPoint = point;
  lastSentAt = now;
  win.webContents.send('hagemi:cursor', { x: point.x - bounds.x, y: point.y - bounds.y, idleMs: cachedIdleSec * 1000 });
  return nextInterval;
}

ipcMain.on('hagemi:interactive', (event, value) => {
  if (!fromPage(event) || !!value === interactive) return;
  interactive = !!value;
  win.setIgnoreMouseEvents(!interactive);
});

ipcMain.on('hagemi:focus', (event, value) => {
  if (!fromPage(event) && !fromChatPage(event)) return;
  if (value) openChatWin();
  else hideChatWin();
});

ipcMain.on('hagemi:chat-anchor', (event, pos) => {
  if (!fromPage(event) && !fromChatPage(event)) return;
  const nx = Number(pos?.x);
  const ny = Number(pos?.y);
  if (Number.isFinite(nx)) chatAnchor.x = Math.max(0.08, Math.min(0.92, nx));
  if (Number.isFinite(ny)) chatAnchor.y = Math.max(0.06, Math.min(0.95, ny));
  if (!chatDragging) positionChatWin();
});

ipcMain.on('hagemi:chat-close', (event) => {
  if (!fromChatPage(event) && !fromPage(event)) return;
  hideChatWin();
});

ipcMain.on('hagemi:chat-recording', (event, value) => {
  if (!fromChatPage(event)) return;
  chatRecording = !!value;
});

ipcMain.on('hagemi:chat-drag', (event, delta) => {
  if (!fromChatPage(event) || !chatAlive()) return;
  const dx = Number(delta?.dx);
  const dy = Number(delta?.dy);
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  if (!chatDragging) {
    chatDragging = true;
    const b = chatWin.getBounds();
    chatDragStartWinPos = { x: b.x, y: b.y };
  }
  const { workArea } = display();
  const nextX = Math.round(Math.max(workArea.x, Math.min(workArea.x + workArea.width - CHAT_WIN_W, chatDragStartWinPos.x + dx)));
  const nextY = Math.round(Math.max(workArea.y, Math.min(workArea.y + workArea.height - CHAT_WIN_H, chatDragStartWinPos.y + dy)));
  try { chatWin.setBounds({ x: nextX, y: nextY, width: CHAT_WIN_W, height: CHAT_WIN_H }); } catch {}
  chatAnchor.x = Math.round(Math.max(0.08, Math.min(0.92, (nextX + CHAT_WIN_W / 2 - workArea.x) / Math.max(1, workArea.width))) * 1000) / 1000;
  chatAnchor.y = Math.round(Math.max(0.06, Math.min(0.95, (nextY + CHAT_WIN_H / 2 - workArea.y) / Math.max(1, workArea.height))) * 1000) / 1000;
});

ipcMain.on('hagemi:chat-drag-end', (event) => {
  if (!fromChatPage(event)) return;
  chatDragging = false;
  chatDragStartWinPos = null;
  if (alive()) win.webContents.send('hagemi:chat-saved-anchor', { ...chatAnchor });
});

ipcMain.on('hagemi:hidden', (event, value) => {
  if (!fromPage(event) || !!value === petHidden) return;
  petHidden = !!value;
  buildTray();
});

ipcMain.on('hagemi:quit', (event) => {
  if (!fromPage(event)) return;
  app.quit();
});
ipcMain.on('hagemi:stop-win-watch', (event) => {
  if (!fromPage(event)) return;
  stopWinWatch();
});

ipcMain.handle('hagemi:shortcut', () => shortcut);
ipcMain.on('hagemi:labels', (event, next) => {
  if (!fromPage(event)) return;
  for (const key of Object.keys(labels)) {
    if (typeof next[key] === 'string' && next[key].length < 80) labels[key] = next[key];
  }
  buildTray();
});

function isNearlyBlackThumbnail(nativeImg) {
  try {
    if (!nativeImg || nativeImg.isEmpty()) return true;
    const tiny = nativeImg.resize({ width: 16, height: 9, quality: 'good' });
    const bmp = tiny.toBitmap();
    if (!bmp || bmp.length < 16 * 9 * 4) return true;
    let dark = 0;
    const total = 16 * 9;
    for (let i = 0; i < total; i += 1) {
      const p = i * 4;
      const b = bmp[p];
      const g = bmp[p + 1];
      const r = bmp[p + 2];
      if (r < 8 && g < 8 && b < 8) dark += 1;
    }
    return dark / total >= 0.98;
  } catch {
    return false;
  }
}

ipcMain.handle('hagemi:capture', async (event, opts = {}) => {
  if (!fromPage(event)) return null;
  const target = screen.getDisplayMatching(win.getBounds());
  const maxWidth = Math.min(CAPTURE_WIDTH, Math.max(320, Number(opts?.maxWidth) || 1280));
  const quality = Math.min(92, Math.max(40, Math.round(Number(opts?.quality) || 78)));
  const width = Math.min(maxWidth, Math.round(target.size.width * target.scaleFactor));
  const height = Math.round((width * target.size.height) / target.size.width);
  // 不调用 setContentProtection（防诱发透明窗标题栏）也不改 opacity（防每 8s 闪隐）；
  // 全屏游戏抓屏若屏幕源返回黑帧，自动尝试匹配前台游戏窗口的 WGC 窗口源兜底。
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height }, fetchWindowIcons: false });
    const source = sources.find(s => String(s.display_id) === String(target.id)) || sources[0];
    let pickedImg = source && !source.thumbnail.isEmpty() ? source.thumbnail : null;
    let blackFrame = isNearlyBlackThumbnail(pickedImg);
    let sourceMode = 'screen';

    if (blackFrame && (lastForegroundInfo.fullscreen || lastForegroundInfo.title)) {
      try {
        const winSources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height }, fetchWindowIcons: false });
        const fgTitleLow = String(lastForegroundInfo.title || '').trim().toLowerCase();
        const fgProcLow = String(lastForegroundInfo.process || '').trim().toLowerCase();
        const match = winSources.find((s) => {
          const nm = String(s.name || '').trim().toLowerCase();
          if (!nm || nm.includes('你离开后的世界')) return false;
          return (fgTitleLow && (nm === fgTitleLow || nm.includes(fgTitleLow) || fgTitleLow.includes(nm)))
            || (fgProcLow && nm.includes(fgProcLow));
        });
        if (match && !match.thumbnail.isEmpty() && !isNearlyBlackThumbnail(match.thumbnail)) {
          pickedImg = match.thumbnail;
          blackFrame = false;
          sourceMode = 'window_fallback';
        }
      } catch {}
    }

    if (!pickedImg || pickedImg.isEmpty()) return null;
    if (blackFrame) {
      console.error(`[capture] 检测到全屏黑帧 (${lastForegroundInfo.process || 'unknown'} / ${lastForegroundInfo.title || ''})：若游戏为独占全屏或反作弊保护，请改为无边框全屏`);
    }
    return { data: pickedImg.toJPEG(quality).toString('base64'), width, height, blackFrame, sourceMode };
  } catch (error) {
    console.error(`capture failed: ${error.message}`);
    return null;
  }
});

function moveTo(id) {
  displayId = id;
  fit();
  if (alive()) win.webContents.send('hagemi:display', id);
  buildTray();
}

function trayIcon() {
  const candidates = [
    process.env.HAGEMI_TRAY_ICON || '',
    join(HERE, '..', 'assets', 'plugin-logo.jpg'),
    join(HERE, '..', 'assets', 'author-avatar.jpg'),
    join(HERE, '..', 'assets', 'cat-avatar.png'),
  ].filter(Boolean);
  const file = candidates.find(candidate => existsSync(candidate)) || '';
  const image = file ? nativeImage.createFromPath(file) : nativeImage.createEmpty();
  return image.isEmpty() ? image : image.resize({ width: process.platform === 'darwin' ? 18 : 16, height: process.platform === 'darwin' ? 18 : 16, quality: 'best' });
}

function buildTray() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  const current = display().id;
  const template = [
    { label: inSight() ? labels.hide : labels.show, accelerator: shortcut || undefined, click: toggle },
    { label: '唤出/收起快聊框', click: () => toggleChatWin() },
    { label: '开关看屏陪玩', click: () => command('toggle_screen_watch') },
    { label: '打断当前语音', click: () => command('stop_audio') },
    { label: '重置体感曲线', click: () => command('reset_tactile') },
    { type: 'separator' },
    { label: labels.settings, click: () => shell.openExternal(CONSOLE_PET_URL) },
    { label: '重置位置', click: () => command('reset_position') },
  ];
  if (displays.length > 1) {
    template.push({
      label: labels.display,
      submenu: displays.map((d, index) => ({
        label: `${index + 1}: ${d.size.width}×${d.size.height}`,
        type: 'radio',
        checked: d.id === current,
        click: () => moveTo(d.id),
      })),
    });
  }
  template.push({ type: 'separator' }, { label: labels.pause, click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

let mouseHookProc = null;
let mouseHookBuf = '';
function startMouseHook() {
  if (process.platform !== 'win32') return;
  const hookExe = join(HERE, 'bin', 'mouse-hook.exe');
  if (!existsSync(hookExe)) return;
  try {
    const proc = spawn(hookExe, [String(process.pid)], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    mouseHookProc = proc;
    proc.stdout.on('data', (chunk) => {
      mouseHookBuf += chunk.toString('utf8');
      const lines = mouseHookBuf.split(/\r?\n/);
      mouseHookBuf = lines.pop() || '';
      for (const ln of lines) {
        const btn = ln.trim();
        if (btn === 'forward') {
          toggleChatWin();
        } else if ((btn === 'back' || btn === 'back_up') && alive()) {
          win.webContents.send('hagemi:mouse-button', btn);
        }
      }
    });
    proc.on('error', (err) => console.error(`[mouse-hook] ${err.message}`));
    proc.on('exit', () => { if (mouseHookProc === proc) mouseHookProc = null; });
  } catch (err) {
    console.error(`[mouse-hook] spawn failed: ${err.message}`);
  }
}

function stopMouseHook() {
  if (!mouseHookProc) return;
  try { mouseHookProc.kill(); } catch {}
  mouseHookProc = null;
}

let winWatchProc = null;
let winWatchBuf = '';
let fgIdleHeartbeatTimer = null;
function startWinWatch() {
  if (process.platform !== 'win32') return;
  // 主插件全局感知中枢已托管单实例 win-watch.exe 时，桌宠严禁重复拉起，改为被动订阅 pet_foreground_sync
  if (process.env.AYL_PERCEPTION_HUB_ACTIVE === '1') return;
  const exe = join(HERE, 'bin', 'win-watch.exe');
  if (!existsSync(exe)) return;
  try {
    const proc = spawn(exe, [String(process.pid)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    winWatchProc = proc;
    proc.stdout.on('data', (chunk) => {
      winWatchBuf += chunk.toString('utf8');
      const lines = winWatchBuf.split(/\r?\n/);
      winWatchBuf = lines.pop() || '';
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (!trimmed || trimmed === 'ready' || !trimmed.startsWith('{')) continue;
        try {
          const info = JSON.parse(trimmed);
          lastForegroundInfo = {
            process: String(info.process || ''),
            title: String(info.title || ''),
            fullscreen: Boolean(info.fullscreen),
          };
          if (alive()) {
            if (shown && !petHidden && !win.isAlwaysOnTop()) {
              try { win.setAlwaysOnTop(true, 'screen-saver'); } catch {}
            }
            win.webContents.send('hagemi:foreground', { ...info, idleSec: cachedIdleSec });
          }
        } catch {}
      }
    });
    if (fgIdleHeartbeatTimer) clearInterval(fgIdleHeartbeatTimer);
    fgIdleHeartbeatTimer = setInterval(() => {
      if (!alive() || !lastForegroundInfo.process) return;
      try {
        cachedIdleSec = powerMonitor.getSystemIdleTime();
        cachedIdleReadAt = Date.now();
      } catch {}
      try {
        win.webContents.send('hagemi:foreground', { ...lastForegroundInfo, idleSec: cachedIdleSec, heartbeat: true });
      } catch {}
    }, 15_000);
    fgIdleHeartbeatTimer.unref?.();
    proc.on('error', (err) => console.error(`[win-watch] ${err.message}`));
    proc.on('exit', () => { if (winWatchProc === proc) winWatchProc = null; });
  } catch (err) {
    console.error(`[win-watch] spawn failed: ${err.message}`);
  }
}

function stopWinWatch() {
  if (fgIdleHeartbeatTimer) { clearInterval(fgIdleHeartbeatTimer); fgIdleHeartbeatTimer = null; }
  if (!winWatchProc) return;
  try { winWatchProc.kill(); } catch {}
  winWatchProc = null;
}

function watchHost() {
  if (!Number.isInteger(hostPid) || hostPid <= 1) return;
  setInterval(() => {
    try { process.kill(hostPid, 0); } catch (error) { if (error.code === 'ESRCH') app.quit(); }
  }, 2000);
}

app.whenReady().then(() => {
  if (process.platform === 'darwin') app.dock?.hide();
  create();
  tray = new Tray(trayIcon());
  tray.setToolTip('你离开后的世界');
  tray.on('click', toggle);
  buildTray();
  for (const candidate of SHORTCUTS) {
    try { if (globalShortcut.register(candidate, toggle)) { shortcut = candidate; break; } } catch {}
  }
  buildTray();
  for (const change of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(change, () => { fit(); buildTray(); });
  }
  const scheduleCursorTick = () => {
    const waitMs = pollCursor() || 64;
    setTimeout(scheduleCursorTick, waitMs);
  };
  scheduleCursorTick();
  startMouseHook();
  startWinWatch();
  watchHost();
});

app.on('will-quit', () => {
  stopMouseHook();
  stopWinWatch();
  globalShortcut.unregisterAll();
});
app.on('window-all-closed', () => app.quit());
