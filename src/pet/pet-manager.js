/**
 * 原生 Live2D 桌宠管理器 (src/pet/pet-manager.js)
 *
 * 职责（M1-VTS 虚拟主播版）：
 * 1. 管理 `<ROOT>/pet-config.json` 原子持久化配置（含 stickyExpressions / stickyByModel）；
 * 2. 扫描 `<ROOT>/pet-models/`（兼容扁平与单层嵌套 VTS 目录），自动解析 `.cdi3.json` 中文部件名、
 *    7 类通用语义部位映射、以及全部 `*.exp3.json` 表情/外观开关；
 * 3. 输出清理并增强后的 `.model3.json`（物理静音剥离 Sound/Text/.wav，补齐空 LipSync/EyeBlink Ids，
 *    自动注入全部 *.exp3.json 到 FileReferences.Expressions）；
 * 4. 安全解析模型静态资源路径（拦截路径穿越、.lpk 与 sounds/）；
 * 5. 托管独立 Electron 透明窗口子进程启停与退树清理，维护 SSE 广播与部位命中遥测。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getElectronRuntimeStatus, installElectronRuntime } from './electron-runtime.js';

export const DEFAULT_PET_CONFIG = Object.freeze({
  enabled: false,
  activeModelId: '',
  scale: 1.0,
  anchorX: 0.84,
  anchorY: 0.98,
  chatBarX: 0.5,
  chatBarY: 0.86,
  mouseBackMode: 'hold',
  mouseFollow: true,
  mouseFollowStrength: 0.7,
  idleLoop: true,
  idleIndex: 0,
  maxFps: 60,
  idleFps: 24,
  alwaysOnTop: true,
  displayId: null,
  stickyExpressions: [],
  stickyByModel: {},
});

const MAX_SSE_CLIENTS = 8;
const MAX_DIAG_LOGS = 30;
const SSE_HEARTBEAT_MS = 15_000;
const PREVIEW_CANDIDATES = Object.freeze(['预览图.png', 'preview.png', 'preview.jpg', 'preview.webp', 'cover.png']);

const KNOWN_EXP_LABELS = Object.freeze({
  '黑发': { label: '黑发', category: 'appearance' },
  'hairbun': { label: '丸子头', category: 'appearance' },
  'hat': { label: '帽子', category: 'appearance' },
  'pillow': { label: '抱枕', category: 'appearance' },
  'facehand': { label: '双手捧脸', category: 'appearance' },
  'asmr': { label: 'ASMR 姿态', category: 'appearance' },
  'asmr1': { label: 'ASMR 姿态 2', category: 'appearance' },
  'hi': { label: '打招呼 Hi', category: 'appearance' },
  '摊手': { label: '摊手', category: 'appearance' },
  '麦克风': { label: '麦克风', category: 'appearance' },
  '眼罩': { label: '眼罩', category: 'appearance' },
  '关灯': { label: '关灯', category: 'appearance' },
  'wink开关': { label: 'Wink 开关', category: 'appearance' },
  '呼气开关': { label: '呼气开关', category: 'appearance' },
  '头纱消失': { label: '去头纱', category: 'appearance' },
  '翅膀消失': { label: '去翅膀', category: 'appearance' },
  '耳羽消失': { label: '去耳羽', category: 'appearance' },
  '绷带消失': { label: '去绷带', category: 'appearance' },
  '胸遮挡消失': { label: '去胸遮挡', category: 'appearance' },
  '嘴痣消失': { label: '去嘴痣', category: 'appearance' },
  '泪痣消失': { label: '去泪痣', category: 'appearance' },
  'sy': { label: '隐藏水印卡', category: 'auto_default', autoActivate: true },
  '水印消失': { label: '隐藏水印', category: 'auto_default', autoActivate: true },
  '害羞': { label: '害羞', category: 'emotion' },
  '爱心眼': { label: '爱心眼', category: 'emotion' },
  '星星眼': { label: '星星眼', category: 'emotion' },
  '生气': { label: '生气', category: 'emotion' },
  'cry': { label: '哭泣', category: 'emotion' },
  '哭哭': { label: '哭哭', category: 'emotion' },
  '黑脸': { label: '黑脸', category: 'emotion' },
  '黑化': { label: '黑化', category: 'emotion' },
  'ft': { label: '飞头', category: 'emotion' },
  '飞头': { label: '飞头', category: 'emotion' },
});

const EMOTION_NAME_RE = /(?:哭|泪|生气|怒|害羞|脸红|爱心|星星|黑化|黑脸|开心|笑|惊|委屈|晕|飞头)/i;
const WATERMARK_NAME_RE = /(?:^(?:sy|shuiyin|watermark)$|水印)/i;

const PART_ZONE_RULES = Object.freeze([
  { zone: 'head', re: /(?:前发|后发|垂发|白发|黑发|头发|丸子|帽子|头纱|头|毛球|耳环|耳羽|hair|hat|head|ear|horn|角)/i },
  { zone: 'face', re: /(?:脸|眉|眼|睫|嘴|唇|鼻|口|五官|tongue|cheek|face|eye|brow|mouth|nose|泪|哭)/i },
  { zone: 'neck_shoulder', re: /(?:脖子|脖颈|颈|肩膀|肩颈|锁骨|neck|shoulder|collar)/i },
  { zone: 'chest', re: /(?:胸|领结|乳|breast|chest|boob|ribbon)/i },
  { zone: 'arm_hand', re: /(?:左手|右手|小臂|大臂|手臂|胳膊|手|袖子|袖|奶瓶|摊手|arm|hand|wrist|sleeve|mic|麦克风|捧脸)/i },
  { zone: 'leg_intimate', re: /(?:左腿|右腿|大腿|小腿|下半身|膝|脚|丝袜|腿|leg|thigh|knee|calf|foot|sock|siwa)/i },
  { zone: 'waist_skirt', re: /(?:衣服|上身|下身|裙子|裙|腰|腹|抱枕|挂坠|蝴蝶结|翅膀|pillow|skirt|waist|belly|body|cloth|dress)/i },
]);

function classifyPartZone(partId, displayName) {
  const name = String(displayName || '').trim();
  const id = String(partId || '').trim();
  // 排除明显无语义容器、水印、参考图或阴影文件名
  if (
    !name
    || /\.png$/i.test(name)
    || /^(?:阴影|脸阴影|捧脸手阴影|头发阴影|文件夹|图层|动作|人|表情|Reyecopy)$/i.test(name)
    || /^水印\d*$/i.test(name)
    || /^\[.*参考图.*\]$/i.test(name)
    || /^组\s*\d+/i.test(name)
    || /^图层\s*\d+/i.test(name)
    || /未标题|未找到对应图层/i.test(name)
  ) {
    return null;
  }
  const combined = `${name} ${id}`;
  for (const rule of PART_ZONE_RULES) {
    if (rule.re.test(combined)) return rule.zone;
  }
  return null;
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeStringList(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const s = String(item || '').trim().slice(0, 80);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function normalizeStickyByModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isSafeModelId(k)) continue;
    out[k] = normalizeStringList(v);
  }
  return out;
}

export function normalizePetConfig(raw = {}, base = DEFAULT_PET_CONFIG) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = base && typeof base === 'object' ? base : DEFAULT_PET_CONFIG;
  const pickBool = (k, def) => (src[k] !== undefined ? Boolean(src[k]) : (prev[k] !== undefined ? Boolean(prev[k]) : def));
  const rawModelId = src.activeModelId !== undefined ? String(src.activeModelId ?? '').trim() : String(prev.activeModelId ?? '').trim();
  const safeModelId = isSafeModelId(rawModelId) ? rawModelId : '';
  const rawDisplayId = src.displayId !== undefined ? src.displayId : prev.displayId;
  const displayId = rawDisplayId === null || rawDisplayId === '' || rawDisplayId === undefined
    ? null
    : (Number.isFinite(Number(rawDisplayId)) ? Number(rawDisplayId) : null);

  const stickyByModel = {
    ...normalizeStickyByModel(prev.stickyByModel),
    ...(src.stickyByModel && typeof src.stickyByModel === 'object' ? normalizeStickyByModel(src.stickyByModel) : {}),
  };
  const stickyExpressions = src.stickyExpressions !== undefined
    ? normalizeStringList(src.stickyExpressions)
    : (safeModelId && Array.isArray(stickyByModel[safeModelId])
        ? [...stickyByModel[safeModelId]]
        : normalizeStringList(prev.stickyExpressions));

  if (safeModelId && src.stickyExpressions !== undefined) {
    stickyByModel[safeModelId] = [...stickyExpressions];
  }

  return {
    enabled: pickBool('enabled', DEFAULT_PET_CONFIG.enabled),
    activeModelId: safeModelId,
    scale: Math.round(clampNum(src.scale ?? prev.scale, 0.25, 1.8, DEFAULT_PET_CONFIG.scale) * 100) / 100,
    anchorX: Math.round(clampNum(src.anchorX ?? prev.anchorX, 0.05, 0.98, DEFAULT_PET_CONFIG.anchorX) * 1000) / 1000,
    anchorY: Math.round(clampNum(src.anchorY ?? prev.anchorY, 0.08, 1.0, DEFAULT_PET_CONFIG.anchorY) * 1000) / 1000,
    chatBarX: Math.round(clampNum(src.chatBarX ?? prev.chatBarX, 0.08, 0.92, DEFAULT_PET_CONFIG.chatBarX) * 1000) / 1000,
    chatBarY: Math.round(clampNum(src.chatBarY ?? prev.chatBarY, 0.06, 0.95, DEFAULT_PET_CONFIG.chatBarY) * 1000) / 1000,
    mouseBackMode: ['toggle', 'hold', 'disabled'].includes(src.mouseBackMode)
      ? src.mouseBackMode
      : (['toggle', 'hold', 'disabled'].includes(prev.mouseBackMode) ? prev.mouseBackMode : DEFAULT_PET_CONFIG.mouseBackMode),
    mouseFollow: pickBool('mouseFollow', DEFAULT_PET_CONFIG.mouseFollow),
    mouseFollowStrength: Math.round(clampNum(src.mouseFollowStrength ?? prev.mouseFollowStrength, 0, 1.5, DEFAULT_PET_CONFIG.mouseFollowStrength) * 100) / 100,
    idleLoop: pickBool('idleLoop', DEFAULT_PET_CONFIG.idleLoop),
    idleIndex: clampInt(src.idleIndex ?? prev.idleIndex, 0, 64, DEFAULT_PET_CONFIG.idleIndex),
    maxFps: clampInt(src.maxFps ?? prev.maxFps, 15, 120, DEFAULT_PET_CONFIG.maxFps),
    idleFps: clampInt(src.idleFps ?? prev.idleFps, 8, 60, DEFAULT_PET_CONFIG.idleFps),
    alwaysOnTop: pickBool('alwaysOnTop', DEFAULT_PET_CONFIG.alwaysOnTop),
    displayId,
    stickyExpressions,
    stickyByModel,
  };
}

export function isSafeModelId(modelId) {
  const s = String(modelId || '').trim();
  if (!s || s === '.' || s === '..') return false;
  if (s.includes('/') || s.includes('\\') || s.includes('\0') || s.includes('..')) return false;
  if (/^[a-zA-Z]:/.test(s)) return false;
  return true;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function findModel3File(modelDir) {
  let entries;
  try {
    entries = fs.readdirSync(modelDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const m3 = entries.find((e) => e.isFile() && /\.model3\.json$/i.test(e.name));
  const moc = entries.find((e) => e.isFile() && /\.moc3$/i.test(e.name));
  if (m3 && moc) {
    return {
      effectiveDir: modelDir,
      model3File: m3.name,
      model3Path: path.join(modelDir, m3.name),
      mocFile: moc.name,
    };
  }
  // 兼容单层嵌套 VTS 压缩包结构（如 girlfriend/girlfriend/*.model3.json）
  const subDirs = entries.filter((e) => e.isDirectory());
  if (subDirs.length === 1) {
    const subFull = path.join(modelDir, subDirs[0].name);
    let subEntries;
    try {
      subEntries = fs.readdirSync(subFull, { withFileTypes: true });
    } catch {
      return null;
    }
    const sm3 = subEntries.find((e) => e.isFile() && /\.model3\.json$/i.test(e.name));
    const smoc = subEntries.find((e) => e.isFile() && /\.moc3$/i.test(e.name));
    if (sm3 && smoc) {
      return {
        effectiveDir: subFull,
        model3File: sm3.name,
        model3Path: path.join(subFull, sm3.name),
        mocFile: smoc.name,
      };
    }
  }
  return null;
}

function findPreviewFile(effectiveDir) {
  for (const name of PREVIEW_CANDIDATES) {
    const full = path.join(effectiveDir, name);
    if (fs.existsSync(full)) return full;
  }
  // 兜底识别 VTS 截图命名（如 vts-2025-07-18_13h19_49.png）
  try {
    const entries = fs.readdirSync(effectiveDir, { withFileTypes: true });
    const vtsPng = entries.find((e) => e.isFile() && /^vts-.*\.(?:png|jpg|jpeg|webp)$/i.test(e.name));
    if (vtsPng) return path.join(effectiveDir, vtsPng.name);
    const anyImg = entries.find((e) => e.isFile() && /\.(?:png|jpg|jpeg|webp)$/i.test(e.name));
    if (anyImg) return path.join(effectiveDir, anyImg.name);
  } catch {}
  return null;
}

function sanitizeMotionsMap(motionsMap) {
  if (!motionsMap || typeof motionsMap !== 'object' || Array.isArray(motionsMap)) return {};
  const cleaned = {};
  for (const [group, list] of Object.entries(motionsMap)) {
    if (!Array.isArray(list)) continue;
    cleaned[group] = list.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const copy = { ...item };
      delete copy.Sound;
      delete copy.sound;
      delete copy.Text;
      delete copy.text;
      for (const k of Object.keys(copy)) {
        if (/^sound$/i.test(k)) delete copy[k];
        else if (typeof copy[k] === 'string' && /\.wav$/i.test(copy[k])) delete copy[k];
      }
      return copy;
    });
  }
  return cleaned;
}

function scanModelExpressions(effectiveDir, rawModel3 = {}) {
  const result = [];
  const seenFiles = new Set();

  const registerExpFile = (relFile, preferredName = '') => {
    const cleanRel = String(relFile || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || seenFiles.has(cleanRel.toLowerCase())) return;
    const fullPath = path.join(effectiveDir, ...cleanRel.split('/'));
    if (!fs.existsSync(fullPath)) return;
    const rawExp = readJsonSafe(fullPath, null);
    if (!rawExp || typeof rawExp !== 'object') return;
    const params = Array.isArray(rawExp.Parameters)
      ? rawExp.Parameters.filter((p) => p && typeof p.Id === 'string' && Number.isFinite(Number(p.Value)))
          .map((p) => ({
            id: p.Id,
            value: Number(p.Value),
            blend: ['Add', 'Multiply', 'Overwrite'].includes(p.Blend) ? p.Blend : 'Add',
          }))
      : [];
    if (params.length === 0) return;

    seenFiles.add(cleanRel.toLowerCase());
    const baseName = preferredName || path.basename(cleanRel).replace(/\.exp3\.json$/i, '');
    const meta = KNOWN_EXP_LABELS[baseName.toLowerCase()] || KNOWN_EXP_LABELS[baseName] || null;
    const isAutoWatermark = WATERMARK_NAME_RE.test(baseName);
    const category = meta?.category || (isAutoWatermark ? 'auto_default' : (EMOTION_NAME_RE.test(baseName) ? 'emotion' : 'appearance'));
    const autoActivate = Boolean(meta?.autoActivate || isAutoWatermark);
    result.push({
      name: baseName,
      label: meta?.label || (isAutoWatermark ? '隐藏水印' : baseName),
      category,
      autoActivate,
      file: cleanRel,
      parameters: params,
    });
  };

  // 1. 优先保留 model3.json 中已声明的表情
  const declared = Array.isArray(rawModel3?.FileReferences?.Expressions) ? rawModel3.FileReferences.Expressions : [];
  for (const item of declared) {
    if (item && item.File) registerExpFile(item.File, String(item.Name || ''));
  }

  // 2. 自动扫描模型根目录中的 *.exp3.json（解锁 VTS 热键里的隐藏表情）
  try {
    const entries = fs.readdirSync(effectiveDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const ent of entries) {
      if (ent.isFile() && /\.exp3\.json$/i.test(ent.name)) {
        registerExpFile(ent.name);
      }
    }
  } catch {}

  // 3. 尝试读取 expressions 子目录
  const expDir = path.join(effectiveDir, 'expressions');
  if (fs.existsSync(expDir)) {
    try {
      const sub = fs.readdirSync(expDir, { withFileTypes: true });
      sub.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      for (const ent of sub) {
        if (ent.isFile() && /\.exp3\.json$/i.test(ent.name)) {
          registerExpFile(`expressions/${ent.name}`);
        }
      }
    } catch {}
  }

  // 按 category 稳定排序（emotion 内部放前面，appearance 放一起）
  return result;
}

function scanVtsMotions(effectiveDir, rawModel3 = {}) {
  const declaredMotions = rawModel3?.FileReferences?.Motions;
  if (declaredMotions && typeof declaredMotions === 'object' && Object.keys(declaredMotions).length > 0) {
    return { injectedMotions: null, vtsActions: [] };
  }
  const injected = {};
  const vtsActions = [];
  for (const subName of ['动画', 'motions']) {
    const dir = path.join(effectiveDir, subName);
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const ent of entries) {
      if (!ent.isFile() || !/\.motion3\.json$/i.test(ent.name)) continue;
      const baseName = ent.name.replace(/\.motion3\.json$/i, '');
      const relFile = `${subName}/${ent.name}`;
      const rawMtn = readJsonSafe(path.join(dir, ent.name), null);
      const durationMs = Math.max(1000, Math.round((Number(rawMtn?.Meta?.Duration) || 3) * 1000));
      if (/(?:standby|idle)/i.test(baseName)) {
        injected.Idle = injected.Idle || [];
        injected.Idle.push({ Name: baseName, File: relFile });
      } else {
        injected.VtsActions = injected.VtsActions || [];
        const index = injected.VtsActions.length;
        injected.VtsActions.push({ Name: baseName, File: relFile });
        vtsActions.push({ name: baseName, label: baseName, group: 'VtsActions', index, file: relFile, durationMs });
      }
    }
  }
  return {
    injectedMotions: Object.keys(injected).length > 0 ? injected : null,
    vtsActions,
  };
}

function parseModelCdi3(effectiveDir, rawModel3 = {}) {
  const partNames = {};
  const paramNames = {};
  const partZoneMap = {};
  const cdiRel = rawModel3?.FileReferences?.DisplayInfo || '';
  let cdiPath = cdiRel ? path.join(effectiveDir, ...String(cdiRel).replace(/\\/g, '/').split('/')) : '';
  if (!cdiPath || !fs.existsSync(cdiPath)) {
    try {
      const entries = fs.readdirSync(effectiveDir, { withFileTypes: true });
      const found = entries.find((e) => e.isFile() && /\.cdi3\.json$/i.test(e.name));
      if (found) cdiPath = path.join(effectiveDir, found.name);
    } catch {}
  }
  if (!cdiPath || !fs.existsSync(cdiPath)) {
    return { partNames, paramNames, partZoneMap, hasCdi: false };
  }
  const cdi = readJsonSafe(cdiPath, null);
  if (!cdi || typeof cdi !== 'object') {
    return { partNames, paramNames, partZoneMap, hasCdi: false };
  }
  for (const p of (Array.isArray(cdi.Parameters) ? cdi.Parameters : [])) {
    if (p?.Id && p?.Name) paramNames[String(p.Id)] = String(p.Name).trim();
  }
  for (const part of (Array.isArray(cdi.Parts) ? cdi.Parts : [])) {
    const id = String(part?.Id || '').trim();
    const name = String(part?.Name || '').trim();
    if (!id) continue;
    if (name) partNames[id] = name;
    const zone = classifyPartZone(id, name);
    if (zone) partZoneMap[id] = zone;
  }
  return { partNames, paramNames, partZoneMap, hasCdi: true };
}

function killProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      });
    } catch {}
    return;
  }
  try { process.kill(pid, 'SIGTERM'); } catch {}
}

export function createPetManager({
  ROOT,
  CODE_ROOT,
  getConsoleToken = () => '',
  isPerceptionHubRunning = () => false,
  log = () => {},
  proxyUrl = 'http://127.0.0.1:7892',
} = {}) {
  if (!ROOT) throw new Error('createPetManager 缺少 ROOT');
  const modelsDir = path.join(ROOT, 'pet-models');
  const configPath = path.join(ROOT, 'pet-config.json');

  let tokenGetter = typeof getConsoleToken === 'function' ? getConsoleToken : () => '';
  let sessionBridge = null;
  let tactileEngine = null;
  let screenWatch = null;
  let config = normalizePetConfig(readJsonSafe(configPath, {}), DEFAULT_PET_CONFIG);
  let modelsCache = [];
  const modelMetaCache = new Map();
  let boundPort = 0;
  let child = null;
  let childPid = null;
  let startedAt = 0;
  let lastExitCode = null;
  let lastError = '';
  let diagLogs = [];
  let installState = { installing: false, phase: 'idle', received: 0, total: 0, error: '' };

  let telemetry = {
    ready: false,
    loadedModelId: '',
    fps: 0,
    effectiveFpsCap: 60,
    mouthParam: '',
    hasBreath: false,
    lastHitArea: '',
    lastHitMotion: '',
    lastHitPartId: '',
    lastHitPartName: '',
    lastHitZone: '',
    lastHitDrawable: '',
    lastHitAt: 0,
    activeStickies: [],
    activeEmotion: '',
    interactive: false,
    updatedAt: 0,
  };

  /** @type {Set<{ res: any, timer: any, evict: Function }>} */
  const sseClients = new Set();

  function pushDiagLog(line) {
    const clean = String(line ?? '').trim();
    if (!clean) return;
    diagLogs.push(`[${new Date().toISOString().slice(11, 19)}] ${clean.slice(0, 260)}`);
    if (diagLogs.length > MAX_DIAG_LOGS) {
      diagLogs = diagLogs.slice(-MAX_DIAG_LOGS);
    }
  }

  function saveConfig() {
    writeJsonAtomic(configPath, config);
  }

  function getActiveModelLocation(modelId) {
    if (!isSafeModelId(modelId)) return null;
    const baseResolved = path.resolve(modelsDir);
    const targetResolved = path.resolve(modelsDir, String(modelId));
    if (!targetResolved.startsWith(baseResolved + path.sep)) return null;
    if (!fs.existsSync(targetResolved) || !fs.statSync(targetResolved).isDirectory()) return null;
    return findModel3File(targetResolved);
  }

  function scanModels() {
    const list = [];
    modelMetaCache.clear();
    if (fs.existsSync(modelsDir)) {
      let entries = [];
      try {
        entries = fs.readdirSync(modelsDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      for (const ent of entries) {
        if (!ent.isDirectory() || !isSafeModelId(ent.name)) continue;
        const fullDir = path.join(modelsDir, ent.name);
        const found = findModel3File(fullDir);
        if (!found) continue;
        const raw = readJsonSafe(found.model3Path, null);
        if (!raw || typeof raw !== 'object') continue;
        const fr = raw.FileReferences && typeof raw.FileReferences === 'object' ? raw.FileReferences : {};
        const motions = fr.Motions && typeof fr.Motions === 'object' ? fr.Motions : {};
        const rawHitAreas = Array.isArray(raw.HitAreas) ? raw.HitAreas : [];
        const hitAreas = rawHitAreas.map((h) => ({
          name: String(h?.Name || h?.Id || '').trim(),
          id: String(h?.Id || h?.Name || '').trim(),
          motion: String(h?.Motion || '').trim(),
        })).filter((h) => h.name);
        const motionGroups = Object.entries(motions).map(([g, arr]) => ({
          group: g,
          count: Array.isArray(arr) ? arr.length : 0,
        }));
        const idleCount = Array.isArray(motions.Idle) ? motions.Idle.length : 0;
        const paramHitCount = Array.isArray(raw.Controllers?.ParamHit?.Items)
          ? raw.Controllers.ParamHit.Items.length
          : 0;

        const cdiInfo = parseModelCdi3(found.effectiveDir, raw);
        const expressions = scanModelExpressions(found.effectiveDir, raw);
        const autoExpressions = expressions.filter((e) => e.category === 'auto_default' || e.autoActivate);
        const appearanceCount = expressions.filter((e) => e.category === 'appearance').length;
        const emotionCount = expressions.filter((e) => e.category === 'emotion').length;
        const { vtsActions } = scanVtsMotions(found.effectiveDir, raw);
        const hasPreview = Boolean(findPreviewFile(found.effectiveDir));

        modelMetaCache.set(ent.name, {
          modelId: ent.name,
          hasCdi: cdiInfo.hasCdi,
          partNames: cdiInfo.partNames,
          paramNames: cdiInfo.paramNames,
          partZoneMap: cdiInfo.partZoneMap,
          expressions,
          autoExpressions,
          vtsActions,
        });

        list.push({
          id: ent.name,
          name: ent.name.replace(/_/g, ' · '),
          model3File: found.model3File,
          mocFile: found.mocFile,
          hasPreview,
          previewUrl: hasPreview ? `/api/pet/models/${encodeURIComponent(ent.name)}/preview` : '',
          modelUrl: `/api/pet/models/${encodeURIComponent(ent.name)}/model.model3.json`,
          metaUrl: `/api/pet/models/${encodeURIComponent(ent.name)}/meta`,
          hasCdi: cdiInfo.hasCdi,
          namedPartCount: Object.keys(cdiInfo.partNames).length,
          zoneMappedPartCount: Object.keys(cdiInfo.partZoneMap).length,
          expressionCount: expressions.length,
          appearanceCount,
          emotionCount,
          expressions: expressions.map((e) => ({ name: e.name, label: e.label, category: e.category, file: e.file })),
          vtsActions,
          hitAreaCount: hitAreas.length,
          hitAreas,
          motionGroups,
          motionGroupCount: motionGroups.length,
          idleCount,
          paramHitCount,
          isVtuber: motionGroups.length === 0 && (expressions.length > 0 || cdiInfo.hasCdi),
          hasHead: hitAreas.some((h) => /TouchHead/i.test(h.name)),
          hasBody: hitAreas.some((h) => /TouchBody/i.test(h.name)),
          hasSpecial: hitAreas.some((h) => /TouchSpecial/i.test(h.name)),
        });
      }
    }
    modelsCache = list;
    if (!config.activeModelId && list.length > 0) {
      config.activeModelId = list[0].id;
    } else if (config.activeModelId && list.length > 0 && !list.some((m) => m.id === config.activeModelId)) {
      config.activeModelId = list[0].id;
    }
    return list;
  }

  function getModels() {
    if (modelsCache.length === 0) return scanModels();
    return modelsCache;
  }

  function getModelMeta(modelId) {
    if (!modelMetaCache.has(modelId)) {
      scanModels();
    }
    return modelMetaCache.get(modelId) || null;
  }

  function buildSanitizedModel3Json(modelId) {
    const found = getActiveModelLocation(modelId);
    if (!found) return null;
    const raw = readJsonSafe(found.model3Path, null);
    if (!raw || typeof raw !== 'object') return null;

    const cloned = structuredClone(raw);
    cloned.FileReferences = cloned.FileReferences && typeof cloned.FileReferences === 'object'
      ? cloned.FileReferences
      : {};
    if (cloned.FileReferences.Motions) {
      cloned.FileReferences.Motions = sanitizeMotionsMap(cloned.FileReferences.Motions);
    } else {
      const { injectedMotions } = scanVtsMotions(found.effectiveDir, raw);
      if (injectedMotions) cloned.FileReferences.Motions = injectedMotions;
    }

    // 自动注入所有扫描到的 *.exp3.json（包括原 model3.json 未注册的 VTS 热键表情）
    const expressions = scanModelExpressions(found.effectiveDir, raw);
    if (expressions.length > 0) {
      cloned.FileReferences.Expressions = expressions.map((e) => ({
        Name: e.name,
        File: e.file,
      }));
    }

    const groups = Array.isArray(cloned.Groups) ? cloned.Groups : [];
    const lipGroup = groups.find((g) => String(g?.Name || '').toLowerCase() === 'lipsync');
    if (!lipGroup) {
      groups.push({ Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] });
    } else if (!Array.isArray(lipGroup.Ids) || lipGroup.Ids.length === 0) {
      lipGroup.Ids = ['ParamMouthOpenY'];
    }

    const eyeGroup = groups.find((g) => String(g?.Name || '').toLowerCase() === 'eyeblink');
    if (!eyeGroup) {
      groups.push({ Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] });
    } else if (!Array.isArray(eyeGroup.Ids) || eyeGroup.Ids.length === 0) {
      eyeGroup.Ids = ['ParamEyeLOpen', 'ParamEyeROpen'];
    }
    cloned.Groups = groups;
    return cloned;
  }

  function resolveModelPreviewPath(modelId) {
    const found = getActiveModelLocation(modelId);
    if (!found) return null;
    return findPreviewFile(found.effectiveDir);
  }

  function resolveModelAssetPath(modelId, rawRelPath) {
    const found = getActiveModelLocation(modelId);
    if (!found) return null;
    let decoded = '';
    try {
      decoded = decodeURIComponent(String(rawRelPath || ''));
    } catch {
      return null;
    }
    if (!decoded || decoded.includes('\0')) return null;
    const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
    const segments = normalized.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return null;
    if (segments[0].toLowerCase() === 'sounds') return null;
    if (/\.lpk$/i.test(normalized) || /\.wav$/i.test(normalized)) return null;

    const baseResolved = path.resolve(found.effectiveDir);
    const fullResolved = path.resolve(found.effectiveDir, ...segments);
    if (!fullResolved.startsWith(baseResolved + path.sep)) return null;
    try {
      const stat = fs.statSync(fullResolved);
      if (!stat.isFile()) return null;
    } catch {
      return null;
    }
    return fullResolved;
  }

  function broadcast(eventName, payload) {
    if (sseClients.size === 0) return;
    const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const rec of [...sseClients]) {
      try {
        rec.res.write(chunk);
      } catch {
        rec.evict();
      }
    }
  }

  function getStatus() {
    const runtime = getElectronRuntimeStatus(ROOT);
    const models = getModels();
    const running = Boolean(child && !child.killed && child.exitCode === null);
    return {
      running,
      online: running && sseClients.size > 0,
      pid: running ? (childPid || child?.pid || null) : null,
      startedAt: running ? startedAt : 0,
      sseClients: sseClients.size,
      boundPort,
      lastExitCode,
      lastError,
      runtime,
      installState: { ...installState },
      config: { ...config },
      modelsDir,
      models,
      telemetry: { ...telemetry },
      tactile: tactileEngine?.getPublicSnapshot?.(config.activeModelId) || null,
      screen: screenWatch?.getPublicSnapshot?.() || null,
      eco: screenWatch?.getEcosystemSnapshot?.() || null,
      diagLogs: diagLogs.slice(-15),
    };
  }

  function subscribeSse(res) {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      const oldest = sseClients.values().next().value;
      oldest?.evict?.();
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const record = { res, timer: null, evict: null };
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(record.timer);
      sseClients.delete(record);
      try { if (!res.writableEnded) res.end(); } catch {}
    };
    record.evict = cleanup;
    record.timer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, SSE_HEARTBEAT_MS);
    record.timer.unref?.();
    sseClients.add(record);

    res.on('close', cleanup);
    res.on('error', cleanup);
    try {
      res.write(`event: hello\ndata: ${JSON.stringify(getStatus())}\n\n`);
    } catch {
      cleanup();
    }
    return cleanup;
  }

  function updateConfig(patch = {}) {
    const prevModelId = config.activeModelId;
    const next = normalizePetConfig(patch, config);
    const models = getModels();
    if (next.activeModelId && models.length > 0 && !models.some((m) => m.id === next.activeModelId)) {
      next.activeModelId = prevModelId && models.some((m) => m.id === prevModelId) ? prevModelId : models[0].id;
    }
    if (next.activeModelId && next.activeModelId !== prevModelId && patch.stickyExpressions === undefined) {
      const savedForNext = next.stickyByModel?.[next.activeModelId];
      next.stickyExpressions = Array.isArray(savedForNext) ? [...savedForNext] : [];
    }
    config = next;
    saveConfig();
    broadcast('config_updated', { config: { ...config } });
    if (next.activeModelId && next.activeModelId !== prevModelId) {
      broadcast('model_switch', { modelId: next.activeModelId });
    }
    return { ...config };
  }

  function sendCommand(cmd = {}) {
    const action = String(cmd?.action || '').trim();
    if (!action) return { ok: false, error: '缺少 action 参数' };
    const payload = { ...cmd, action, ts: Date.now() };
    broadcast('command', payload);
    return { ok: true, deliveredClients: sseClients.size, command: payload };
  }

  function reportTelemetry(patch = {}) {
    if (!patch || typeof patch !== 'object') return { ...telemetry };
    const hasHitUpdate = Boolean(patch.lastHitArea || patch.lastHitPartId || patch.lastHitPartName);
    telemetry = {
      ready: patch.ready !== undefined ? Boolean(patch.ready) : telemetry.ready,
      loadedModelId: patch.loadedModelId !== undefined ? String(patch.loadedModelId).slice(0, 120) : telemetry.loadedModelId,
      fps: patch.fps !== undefined ? Math.round(clampNum(patch.fps, 0, 240, telemetry.fps)) : telemetry.fps,
      effectiveFpsCap: patch.effectiveFpsCap !== undefined ? Math.round(clampNum(patch.effectiveFpsCap, 1, 240, telemetry.effectiveFpsCap)) : telemetry.effectiveFpsCap,
      mouthParam: patch.mouthParam !== undefined ? String(patch.mouthParam).slice(0, 80) : telemetry.mouthParam,
      hasBreath: patch.hasBreath !== undefined ? Boolean(patch.hasBreath) : telemetry.hasBreath,
      lastHitArea: patch.lastHitArea !== undefined ? String(patch.lastHitArea).slice(0, 80) : telemetry.lastHitArea,
      lastHitMotion: patch.lastHitMotion !== undefined ? String(patch.lastHitMotion).slice(0, 120) : telemetry.lastHitMotion,
      lastHitPartId: patch.lastHitPartId !== undefined ? String(patch.lastHitPartId).slice(0, 80) : telemetry.lastHitPartId,
      lastHitPartName: patch.lastHitPartName !== undefined ? String(patch.lastHitPartName).slice(0, 80) : telemetry.lastHitPartName,
      lastHitZone: patch.lastHitZone !== undefined ? String(patch.lastHitZone).slice(0, 48) : telemetry.lastHitZone,
      lastHitDrawable: patch.lastHitDrawable !== undefined ? String(patch.lastHitDrawable).slice(0, 80) : telemetry.lastHitDrawable,
      lastHitAt: hasHitUpdate ? Date.now() : telemetry.lastHitAt,
      activeStickies: Array.isArray(patch.activeStickies) ? normalizeStringList(patch.activeStickies) : telemetry.activeStickies,
      activeEmotion: patch.activeEmotion !== undefined ? String(patch.activeEmotion).slice(0, 48) : telemetry.activeEmotion,
      interactive: patch.interactive !== undefined ? Boolean(patch.interactive) : telemetry.interactive,
      updatedAt: Date.now(),
    };
    broadcast('telemetry', { telemetry: { ...telemetry } });
    return { ...telemetry };
  }

  function startPet() {
    if (child && !child.killed && child.exitCode === null) {
      return { ok: true, alreadyRunning: true, pid: childPid || child.pid };
    }
    if (!boundPort || boundPort < 1) {
      lastError = '主桥接端口尚未就绪';
      return { ok: false, error: lastError };
    }
    const rt = getElectronRuntimeStatus(ROOT);
    if (!rt.installed) {
      lastError = `未检测到 Electron ${rt.version} 运行时，请先点击「安装 Electron 运行时」`;
      return { ok: false, error: lastError, needInstall: true };
    }
    const mainScript = path.join(CODE_ROOT, 'desktop', 'main.mjs');
    if (!fs.existsSync(mainScript)) {
      lastError = `缺失桌宠窗口脚本: ${mainScript}`;
      return { ok: false, error: lastError };
    }

    lastError = '';
    lastExitCode = null;
    telemetry.ready = false;
    let tok = '';
    try {
      tok = String((typeof tokenGetter === 'function' ? tokenGetter() : '') || '').trim();
    } catch {
      tok = '';
    }
    const env = {
      ...process.env,
      HAGEMI_PANEL_PORT: String(boundPort),
      HAGEMI_PANEL_TOKEN: tok,
      HAGEMI_HOST_PID: String(process.pid),
      HAGEMI_DATA_DIR: ROOT,
      HAGEMI_PET_PATH: '/pet',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      ...(isPerceptionHubRunning?.() ? { AYL_PERCEPTION_HUB_ACTIVE: '1' } : {}),
      ...(config.displayId ? { HAGEMI_DESKTOP_DISPLAY: String(config.displayId) } : {}),
    };
    delete env.ELECTRON_RUN_AS_NODE;

    try {
      const proc = spawn(rt.executablePath, [mainScript], {
        cwd: CODE_ROOT,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: false,
      });
      child = proc;
      childPid = proc.pid || null;
      startedAt = Date.now();
      pushDiagLog(`已拉起 Electron PID=${childPid}`);
      log(`[pet] 已启动 Live2D 桌宠 (PID=${childPid})`);

      proc.stdout?.on('data', (chunk) => {
        for (const ln of chunk.toString('utf8').split(/\r?\n/)) {
          if (ln.trim()) pushDiagLog(`out: ${ln}`);
        }
      });
      proc.stderr?.on('data', (chunk) => {
        for (const ln of chunk.toString('utf8').split(/\r?\n/)) {
          if (ln.trim()) pushDiagLog(`err: ${ln}`);
        }
      });
      proc.on('error', (err) => {
        lastError = String(err?.message || err);
        pushDiagLog(`进程错误: ${lastError}`);
        log(`[pet] Electron 进程错误: ${lastError}`);
      });
      proc.on('exit', (code, signal) => {
        lastExitCode = code;
        pushDiagLog(`已退出 (code=${code}, signal=${signal || 'none'})`);
        log(`[pet] Live2D 桌宠已退出 (code=${code}, signal=${signal || 'none'})`);
        if (child === proc) {
          child = null;
          childPid = null;
          startedAt = 0;
          telemetry.ready = false;
          broadcast('status', getStatus());
        }
      });

      broadcast('status', getStatus());
      return { ok: true, pid: childPid };
    } catch (err) {
      lastError = String(err?.message || err);
      pushDiagLog(`启动失败: ${lastError}`);
      return { ok: false, error: lastError };
    }
  }

  function stopPet({ persistDisabled = false } = {}) {
    if (persistDisabled) {
      config.enabled = false;
      saveConfig();
    }
    const proc = child;
    const pid = childPid || proc?.pid || null;
    child = null;
    childPid = null;
    startedAt = 0;
    telemetry.ready = false;
    if (pid) {
      pushDiagLog(`正在关闭 Electron PID=${pid}`);
      killProcessTree(pid);
    }
    if (proc) {
      try { proc.kill(); } catch {}
    }
    broadcast('status', getStatus());
    return { ok: true, stoppedPid: pid };
  }

  function setEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    config.enabled = nextEnabled;
    saveConfig();
    if (nextEnabled) {
      const res = startPet();
      if (!res.ok) {
        broadcast('status', getStatus());
        return res;
      }
      return { ok: true, enabled: true, ...res };
    }
    const res = stopPet({ persistDisabled: false });
    return { ok: true, enabled: false, ...res };
  }

  function triggerInstallRuntime() {
    if (installState.installing) {
      return { ok: true, alreadyInstalling: true, installState: { ...installState } };
    }
    const rt = getElectronRuntimeStatus(ROOT);
    if (rt.installed) {
      installState = { installing: false, phase: 'ready', received: 1, total: 1, error: '' };
      return { ok: true, alreadyInstalled: true, runtime: rt };
    }
    installState = { installing: true, phase: 'download', received: 0, total: 0, error: '' };
    broadcast('install_progress', { installState: { ...installState } });

    void installElectronRuntime({
      ROOT,
      log,
      proxyUrl,
      onProgress: (p) => {
        installState = {
          installing: p.phase !== 'ready',
          phase: p.phase,
          received: Number(p.received) || 0,
          total: Number(p.total) || 0,
          error: '',
        };
        broadcast('install_progress', { installState: { ...installState } });
      },
    }).then(() => {
      installState = { installing: false, phase: 'ready', received: 1, total: 1, error: '' };
      broadcast('status', getStatus());
      if (config.enabled && boundPort > 0) startPet();
    }).catch((err) => {
      installState = {
        installing: false,
        phase: 'error',
        received: 0,
        total: 0,
        error: String(err?.message || err),
      };
      broadcast('install_progress', { installState: { ...installState } });
      broadcast('status', getStatus());
    });

    return { ok: true, started: true, installState: { ...installState } };
  }

  function bindServerPort(port) {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return;
    boundPort = p;
    scanModels();
    if (config.enabled && getElectronRuntimeStatus(ROOT).installed) {
      startPet();
    }
  }

  function shutdown() {
    try { tactileEngine?.shutdown?.(); } catch {}
    try { screenWatch?.shutdown?.(); } catch {}
    stopPet({ persistDisabled: false });
    for (const rec of [...sseClients]) {
      rec.evict?.();
    }
  }

  scanModels();

  return {
    modelsDir,
    configPath,
    getConfig: () => ({ ...config }),
    updateConfig,
    scanModels,
    getModels,
    getModelMeta,
    buildSanitizedModel3Json,
    resolveModelPreviewPath,
    resolveModelAssetPath,
    getStatus,
    subscribeSse,
    broadcast,
    sendCommand,
    reportTelemetry,
    startPet,
    stopPet,
    setEnabled,
    triggerInstallRuntime,
    bindServerPort,
    setConsoleTokenGetter: (fn) => {
      if (typeof fn === 'function') tokenGetter = fn;
    },
    setSessionBridge: (bridge) => {
      sessionBridge = bridge || null;
    },
    setTactileEngine: (engine) => {
      tactileEngine = engine || null;
    },
    setScreenWatch: (sw) => {
      screenWatch = sw || null;
    },
    isOnline: () => Boolean(child && !child.killed && child.exitCode === null && sseClients.size > 0),
    shutdown,
    syncManifest: () => {},
    notifyCrossChannelOwnerMessage: (ev = {}) => {
      if (ev?.channel === 'qq' && ev?.direction === 'in') {
        sessionBridge?.emitOwnerReading?.(sessionBridge.resolveOwnerKey());
      }
    },
  };
}
