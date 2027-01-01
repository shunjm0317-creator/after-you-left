/**
 * Live2D 桌宠深度亲密触感与感官曲线引擎 (src/pet/pet-tactile.js)
 *
 * 职责（M3）：
 * 1. 维护 4 维短期感官状态（sensitivity / arousalLocal / shyness / melting），
 *    按指数半衰期自然衰减，映射 Stage 0~4 递进阶段，叠加深夜与六级好感度倍率；
 * 2. 处理 5 类手势（tap / multi_tap / hold / pat_rub / drag_pull）与 7 大通用语义部位，
 *    实时双向反哺 companion-state（轻柔抚摸哄回愉悦度，粗暴拉扯/连戳扣分拉高唤醒）；
 * 3. 管理每款模型的部位标定档案（<ROOT>/pet-profiles/<modelId>.json）与全局防抖/冷却设置；
 * 4. 2.5~3s 防抖合并 + 8~15s 短冷却高频开口（阶段跃迁穿透冷却），
 *    100% 路由至唯一主人会话 qq:private:<ownerQQ> 且 pet_only（QQ 静默）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveAffectionStage } from '../affection-system.js';
import { isSafeModelId } from './pet-manager.js';

export const TACTILE_ZONES = Object.freeze({
  head: Object.freeze({ key: 'head', label: '头顶发丝', sens: 0.72, aro: 0.45, shy: 0.35, melt: 1.25, comfortBias: 1.35 }),
  face: Object.freeze({ key: 'face', label: '脸颊唇边', sens: 0.95, aro: 0.72, shy: 0.85, melt: 1.05, comfortBias: 1.15 }),
  neck_shoulder: Object.freeze({ key: 'neck_shoulder', label: '颈肩锁骨', sens: 1.22, aro: 1.18, shy: 1.08, melt: 0.95, comfortBias: 0.85 }),
  arm_hand: Object.freeze({ key: 'arm_hand', label: '手与手臂', sens: 0.65, aro: 0.48, shy: 0.38, melt: 1.1, comfortBias: 1.2 }),
  chest: Object.freeze({ key: 'chest', label: '胸前', sens: 1.48, aro: 1.42, shy: 1.38, melt: 0.82, comfortBias: 0.55 }),
  waist_skirt: Object.freeze({ key: 'waist_skirt', label: '腰腹裙摆', sens: 1.08, aro: 0.96, shy: 0.92, melt: 0.98, comfortBias: 0.9 }),
  leg_intimate: Object.freeze({ key: 'leg_intimate', label: '腿部丝袜/敏感区', sens: 1.56, aro: 1.52, shy: 1.46, melt: 0.88, comfortBias: 0.5 }),
  intimate_core: Object.freeze({ key: 'intimate_core', label: '小穴', sens: 1.85, aro: 1.8, shy: 1.72, melt: 1.15, comfortBias: 0.42 }),
});

const DEFAULT_CUSTOM_REGIONS_BY_MODEL = Object.freeze({
  girlfriend: Object.freeze([
    Object.freeze({ id: 'region_intimate_core', label: '小穴', zone: 'intimate_core', cx: 0.49, cy: 0.665, rx: 0.19, ry: 0.095, shape: 'ellipse', sensitivityWeight: 1.4 }),
  ]),
  '杜鹃': Object.freeze([
    Object.freeze({ id: 'region_intimate_core', label: '小穴', zone: 'intimate_core', cx: 0.50, cy: 0.65, rx: 0.17, ry: 0.09, shape: 'ellipse', sensitivityWeight: 1.4 }),
  ]),
});

const DEFAULT_FALLBACK_REGIONS = Object.freeze([
  Object.freeze({ id: 'region_intimate_core', label: '小穴', zone: 'intimate_core', cx: 0.50, cy: 0.66, rx: 0.16, ry: 0.085, shape: 'ellipse', sensitivityWeight: 1.3 }),
]);

function normalizeCustomRegion(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80);
  if (!id) return null;
  return {
    id,
    label: String(raw.label || id).trim().slice(0, 48),
    zone: raw.zone && TACTILE_ZONES[raw.zone] ? raw.zone : 'intimate_core',
    cx: round2(clampNum(raw.cx, 0, 1, 0.5)),
    cy: round2(clampNum(raw.cy, 0, 1, 0.66)),
    rx: round2(clampNum(raw.rx, 0.02, 0.5, 0.16)),
    ry: round2(clampNum(raw.ry, 0.02, 0.5, 0.085)),
    shape: raw.shape === 'rect' ? 'rect' : 'ellipse',
    sensitivityWeight: round2(clampNum(raw.sensitivityWeight, 0.3, 2.5, 1.3)),
  };
}

function getDefaultRegionsForModel(modelId) {
  const list = DEFAULT_CUSTOM_REGIONS_BY_MODEL[modelId] || DEFAULT_FALLBACK_REGIONS;
  return list.map((r) => ({ ...r }));
}

export const TACTILE_STAGES = Object.freeze([
  Object.freeze({ level: 0, key: 'normal', label: '常态', promptCue: '状态自然放松，正常贴身回应即可。' }),
  Object.freeze({ level: 1, key: 'ticklish', label: '轻抚微痒', promptCue: '刚被撩拨起轻微痒意与暖意，语气变软一点。' }),
  Object.freeze({ level: 2, key: 'sensitive', label: '酥痒敏感', promptCue: '开始明显敏感酥痒、呼吸变轻快，可带一点娇嗔或躲闪。' }),
  Object.freeze({ level: 3, key: 'trembling', label: '害羞微颤', promptCue: '脸颊发烫、呼吸急促且轻微发颤，会害羞抗拒、嘴硬或轻声喘息。' }),
  Object.freeze({ level: 4, key: 'melting', label: '软化顺从', promptCue: '防线完全软化下来，眼神迷离顺从，声音轻糯依赖、任由贴近。' }),
]);

export const TACTILE_GESTURES = Object.freeze({
  tap: '轻戳',
  multi_tap: '连戳',
  hold: '长按贴贴',
  pat_rub: '抚摸揉搓',
  drag_pull: '拉扯回弹',
});

export const DEFAULT_TACTILE_SETTINGS = Object.freeze({
  enabled: true,
  debounceMs: 2700,
  cooldownMs: 12000,
});

const HALF_LIVES_SEC = Object.freeze({
  sensitivity: 180,
  arousalLocal: 150,
  shyness: 200,
  melting: 240,
});

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round1(v) {
  const r = Math.round((Number(v) || 0) * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function round2(v) {
  const r = Math.round((Number(v) || 0) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function isLateNightBeijing(nowMs = Date.now()) {
  const d = new Date((Number(nowMs) || Date.now()) + 8 * 3600_000);
  const hour = d.getUTCHours();
  return hour >= 22 || hour < 5;
}

export function resolveAffectionMultipliers(score = 20) {
  const stage = resolveAffectionStage(score);
  switch (stage.key) {
    case 'dislike':
      return { stage, sensMult: 0.78, meltMult: 0.45, shyMult: 1.38 };
    case 'normal':
      return { stage, sensMult: 0.9, meltMult: 0.72, shyMult: 1.2 };
    case 'familiar':
      return { stage, sensMult: 1.0, meltMult: 0.95, shyMult: 1.05 };
    case 'close':
      return { stage, sensMult: 1.12, meltMult: 1.15, shyMult: 0.96 };
    case 'intimate':
      return { stage, sensMult: 1.24, meltMult: 1.35, shyMult: 0.9 };
    case 'yearning':
      return { stage, sensMult: 1.36, meltMult: 1.55, shyMult: 0.84 };
    default:
      return { stage, sensMult: 1.0, meltMult: 1.0, shyMult: 1.0 };
  }
}

export function resolveTactileStage(metrics = {}) {
  const sensitivity = clampNum(metrics.sensitivity, 0, 100, 0);
  const arousalLocal = clampNum(metrics.arousalLocal, 0, 100, 0);
  const shyness = clampNum(metrics.shyness, 0, 100, 0);
  const melting = clampNum(metrics.melting, 0, 100, 0);
  const curveScore = sensitivity * 0.42 + arousalLocal * 0.33 + melting * 0.25;

  if (curveScore >= 82 || (melting >= 68 && sensitivity >= 55)) return TACTILE_STAGES[4];
  if (curveScore >= 60 || (shyness >= 65 && melting < 62)) return TACTILE_STAGES[3];
  if (curveScore >= 36) return TACTILE_STAGES[2];
  if (curveScore >= 16) return TACTILE_STAGES[1];
  return TACTILE_STAGES[0];
}

function normalizeSettings(raw = {}, base = DEFAULT_TACTILE_SETTINGS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const prev = base && typeof base === 'object' ? base : DEFAULT_TACTILE_SETTINGS;
  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : Boolean(prev.enabled),
    debounceMs: Math.round(clampNum(src.debounceMs ?? prev.debounceMs, 1500, 6000, DEFAULT_TACTILE_SETTINGS.debounceMs)),
    cooldownMs: Math.round(clampNum(src.cooldownMs ?? prev.cooldownMs, 6000, 30000, DEFAULT_TACTILE_SETTINGS.cooldownMs)),
  };
}

function normalizeZoneKey(raw) {
  const k = String(raw || '').trim();
  return TACTILE_ZONES[k] ? k : 'waist_skirt';
}

function normalizeGestureKey(raw) {
  const k = String(raw || '').trim();
  return TACTILE_GESTURES[k] ? k : 'tap';
}

function normalizePartOverrideEntry(raw = {}) {
  const zone = raw.zone && TACTILE_ZONES[raw.zone] ? raw.zone : '';
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 48) : '';
  const customPrompt = typeof raw.customPrompt === 'string' ? raw.customPrompt.trim().slice(0, 140) : '';
  const sensitivityWeight = raw.sensitivityWeight !== undefined
    ? round2(clampNum(raw.sensitivityWeight, 0.3, 2.5, 1))
    : 1;
  return { label, zone, sensitivityWeight, customPrompt };
}

function normalizeZoneWeights(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(TACTILE_ZONES)) {
    if (raw[key] !== undefined && Number.isFinite(Number(raw[key]))) {
      out[key] = round2(clampNum(raw[key], 0.3, 2.5, 1));
    }
  }
  return out;
}

function gestureDeltaBase(gesture, intensity, gentleness, durationMs, tapCount) {
  const durFactor = clampNum((Number(durationMs) || 600) / 1500, 0.5, 2.4, 1);
  const taps = Math.max(1, Math.min(8, Math.round(Number(tapCount) || 1)));
  const soft = clampNum(gentleness, 0, 1, 0.7);
  const power = clampNum(intensity, 0.2, 2.0, 1.0);

  switch (gesture) {
    case 'hold':
      return {
        sens: 4.5 * durFactor * power,
        aro: 3.2 * durFactor * power,
        shy: 3.0 * durFactor * (1.05 - soft * 0.2),
        melt: 7.2 * durFactor * (0.6 + soft * 0.7),
      };
    case 'pat_rub':
      return {
        sens: 6.2 * durFactor * power,
        aro: 4.8 * durFactor * power,
        shy: (soft >= 0.55 ? 3.8 : 6.5) * durFactor,
        melt: (soft >= 0.5 ? 6.8 : 1.5) * durFactor,
      };
    case 'drag_pull':
      return {
        sens: 5.8 * power,
        aro: 7.2 * power * (1.2 - soft * 0.4),
        shy: 8.2 * power * (1.25 - soft * 0.35),
        melt: (soft >= 0.6 ? 2.2 : -1.8) * power,
      };
    case 'multi_tap': {
      const burst = 1 + Math.min(taps - 1, 5) * 0.38;
      return {
        sens: 3.8 * burst * power,
        aro: 5.4 * burst * power,
        shy: 5.2 * burst * (1.2 - soft * 0.35),
        melt: (soft >= 0.6 ? 2.0 : -1.2) * burst,
      };
    }
    case 'tap':
    default:
      return {
        sens: 2.8 * power,
        aro: 2.3 * power,
        shy: 2.6 * power,
        melt: 2.2 * (0.6 + soft * 0.6),
      };
  }
}

export function createPetTactileEngine({
  ROOT,
  petManager = null,
  petSessionBridge = null,
  getCompanionState = () => null,
  getAutonomyV3 = () => null,
  getAffectionScore = () => 40,
  getOwnerKey = () => '',
  getSocialV2State = () => null,
  wakeOwnerSession = null,
  getScreenWatch = () => null,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  if (!ROOT) throw new Error('createPetTactileEngine 缺少 ROOT');
  const settingsPath = path.join(ROOT, 'pet-tactile-settings.json');
  const profilesDir = path.join(ROOT, 'pet-profiles');

  let settings = normalizeSettings(readJsonSafe(settingsPath, {}), DEFAULT_TACTILE_SETTINGS);
  const profileCache = new Map();

  const state = {
    sensitivity: 0,
    arousalLocal: 0,
    shyness: 0,
    melting: 0,
    stage: 0,
    updatedAt: now(),
    lastTouchAt: 0,
    lastGesture: '',
    lastZone: '',
    lastPartName: '',
  };

  let pendingBatch = [];
  let pendingHadStageTransition = false;
  let pendingPrevStage = 0;
  let debounceTimer = null;
  let lastWakeAt = 0;

  function resolveOwnerKeySafe() {
    try {
      if (petSessionBridge?.resolveOwnerKey) return String(petSessionBridge.resolveOwnerKey() || '').trim();
      return String(getOwnerKey() || '').trim();
    } catch {
      return '';
    }
  }

  function safeAffectionScore() {
    try {
      const n = Number(getAffectionScore());
      return Number.isFinite(n) ? n : 40;
    } catch {
      return 40;
    }
  }

  // 已移除旧 companion-state，保留 4 维触感状态机独立运行
  function safeMoodState() { return null; }

  function profilePathFor(modelId) {
    if (!isSafeModelId(modelId)) return '';
    return path.join(profilesDir, `${modelId}.json`);
  }

  function loadRawProfile(modelId) {
    if (!isSafeModelId(modelId)) return { modelId: '', updatedAt: 0, parts: {}, zoneWeights: {} };
    if (profileCache.has(modelId)) return profileCache.get(modelId);
    const fp = profilePathFor(modelId);
    const raw = readJsonSafe(fp, null);
    const parts = {};
    if (raw?.parts && typeof raw.parts === 'object' && !Array.isArray(raw.parts)) {
      for (const [pid, entry] of Object.entries(raw.parts)) {
        const cleanPid = String(pid || '').trim();
        if (!cleanPid || !entry || typeof entry !== 'object') continue;
        parts[cleanPid] = normalizePartOverrideEntry(entry);
      }
    }
    const customRegions = Array.isArray(raw?.customRegions)
      ? raw.customRegions.map(normalizeCustomRegion).filter(Boolean)
      : [];
    const profile = {
      modelId,
      updatedAt: Number(raw?.updatedAt) || 0,
      parts,
      zoneWeights: normalizeZoneWeights(raw?.zoneWeights),
      customRegions,
    };
    profileCache.set(modelId, profile);
    return profile;
  }

  function saveRawProfile(modelId, profile) {
    const fp = profilePathFor(modelId);
    if (!fp) return;
    profile.updatedAt = now();
    writeJsonAtomic(fp, profile);
    profileCache.set(modelId, profile);
  }

  function getModelProfile(modelId) {
    const cleanId = String(modelId || '').trim();
    const raw = loadRawProfile(cleanId);
    const meta = cleanId ? (petManager?.getModelMeta?.(cleanId) || null) : null;
    const partNames = meta?.partNames || {};
    const partZoneMap = meta?.partZoneMap || {};
    const ids = new Set([
      ...Object.keys(partZoneMap),
      ...Object.keys(partNames),
      ...Object.keys(raw.parts),
    ]);
    const baseRegions = raw.customRegions?.length ? raw.customRegions : getDefaultRegionsForModel(cleanId);
    const customRegions = baseRegions.map((r) => {
      const ov = raw.parts[r.id] || null;
      return {
        ...r,
        label: ov?.label || r.label,
        zone: ov?.zone || r.zone,
        sensitivityWeight: ov?.sensitivityWeight ?? r.sensitivityWeight,
        customPrompt: ov?.customPrompt || '',
      };
    });
    const regionIds = new Set(customRegions.map((r) => r.id));
    const knownParts = [];
    for (const r of customRegions) {
      const ov = raw.parts[r.id] || null;
      knownParts.push({
        partId: r.id,
        defaultName: r.label,
        defaultZone: r.zone,
        label: ov?.label || r.label,
        zone: ov?.zone || r.zone,
        sensitivityWeight: ov?.sensitivityWeight ?? r.sensitivityWeight,
        customPrompt: ov?.customPrompt || '',
        calibrated: Boolean(ov),
        isRegion: true,
        cx: r.cx,
        cy: r.cy,
        rx: r.rx,
        ry: r.ry,
        shape: r.shape || 'ellipse',
      });
    }
    for (const partId of ids) {
      if (regionIds.has(partId)) continue;
      const ov = raw.parts[partId] || null;
      const defaultName = String(partNames[partId] || partId).trim();
      const defaultZone = partZoneMap[partId] && TACTILE_ZONES[partZoneMap[partId]] ? partZoneMap[partId] : '';
      // 仅展示已标定或已自动归入语义区的部件，避免未映射杂项图层膨胀状态响应
      if (!ov && !defaultZone) continue;
      knownParts.push({
        partId,
        defaultName,
        defaultZone,
        label: ov?.label || defaultName,
        zone: ov?.zone || defaultZone || 'waist_skirt',
        sensitivityWeight: ov?.sensitivityWeight ?? 1,
        customPrompt: ov?.customPrompt || '',
        calibrated: Boolean(ov),
      });
    }
    knownParts.sort((a, b) => {
      if (a.calibrated !== b.calibrated) return a.calibrated ? -1 : 1;
      if (Boolean(a.isRegion) !== Boolean(b.isRegion)) return a.isRegion ? -1 : 1;
      if (Boolean(a.defaultZone) !== Boolean(b.defaultZone)) return a.defaultZone ? -1 : 1;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
    return {
      modelId: cleanId,
      updatedAt: raw.updatedAt,
      parts: { ...raw.parts },
      zoneWeights: { ...raw.zoneWeights },
      customRegions,
      knownParts,
    };
  }

  function applyDecay(ts = now()) {
    const elapsedSec = Math.max(0, (ts - (state.updatedAt || ts)) / 1000);
    if (elapsedSec > 0.05) {
      for (const [k, halfLife] of Object.entries(HALF_LIVES_SEC)) {
        const next = state[k] * Math.pow(0.5, elapsedSec / halfLife);
        state[k] = next < 0.2 ? 0 : round1(clampNum(next, 0, 100, 0));
      }
      state.updatedAt = ts;
    }
    const stage = resolveTactileStage(state);
    state.stage = stage.level;
    return stage;
  }

  function buildLivePayload(ts = now()) {
    const stage = resolveTactileStage(state);
    const affScore = safeAffectionScore();
    const affStage = resolveAffectionStage(affScore);
    const mood = safeMoodState(ts);
    return {
      metrics: {
        sensitivity: round1(state.sensitivity),
        arousalLocal: round1(state.arousalLocal),
        shyness: round1(state.shyness),
        melting: round1(state.melting),
      },
      stage,
      isLateNight: isLateNightBeijing(ts),
      affection: { score: round1(affScore), stage: affStage },
      mood,
      settings: { ...settings },
      lastTouch: {
        at: state.lastTouchAt,
        gesture: state.lastGesture,
        zone: state.lastZone,
        partName: state.lastPartName,
      },
      ts,
    };
  }

  function getPublicSnapshot(modelId = '', ts = now()) {
    applyDecay(ts);
    return {
      ...buildLivePayload(ts),
      profile: modelId ? getModelProfile(modelId) : null,
    };
  }

  function clearDebounceTimer() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function updateSettings(patch = {}) {
    settings = normalizeSettings(patch, settings);
    writeJsonAtomic(settingsPath, settings);
    const payload = buildLivePayload(now());
    petManager?.broadcast?.('pet_tactile_state', payload);
    return { ...settings };
  }

  function updatePartOverride(modelId, payload = {}) {
    const cleanModelId = String(modelId || '').trim();
    if (!isSafeModelId(cleanModelId)) {
      return { ok: false, error: '无效的模型 ID' };
    }
    const profile = loadRawProfile(cleanModelId);
    if (payload.zoneWeights && typeof payload.zoneWeights === 'object') {
      profile.zoneWeights = { ...profile.zoneWeights, ...normalizeZoneWeights(payload.zoneWeights) };
    }
    const partId = String(payload.partId || '').trim().slice(0, 120);
    if (partId) {
      if (payload.reset === true) {
        delete profile.parts[partId];
        if (Array.isArray(profile.customRegions) && profile.customRegions.length > 0) {
          const defMatch = getDefaultRegionsForModel(cleanModelId).find((r) => r.id === partId);
          if (defMatch) {
            profile.customRegions = profile.customRegions.map((r) => (r.id === partId ? { ...defMatch } : r));
          }
        }
      } else {
        profile.parts[partId] = normalizePartOverrideEntry(payload);
        const rr = payload.regionRect && typeof payload.regionRect === 'object' ? payload.regionRect : payload;
        if (rr.cx !== undefined || rr.cy !== undefined || rr.rx !== undefined || rr.ry !== undefined) {
          const baseList = Array.isArray(profile.customRegions) && profile.customRegions.length > 0
            ? profile.customRegions.map((r) => ({ ...r }))
            : getDefaultRegionsForModel(cleanModelId);
          const idx = baseList.findIndex((r) => r.id === partId);
          if (idx >= 0) {
            baseList[idx] = normalizeCustomRegion({
              ...baseList[idx],
              cx: rr.cx ?? baseList[idx].cx,
              cy: rr.cy ?? baseList[idx].cy,
              rx: rr.rx ?? baseList[idx].rx,
              ry: rr.ry ?? baseList[idx].ry,
              shape: rr.shape ?? baseList[idx].shape,
              label: payload.label || baseList[idx].label,
              zone: payload.zone || baseList[idx].zone,
              sensitivityWeight: payload.sensitivityWeight ?? baseList[idx].sensitivityWeight,
            }) || baseList[idx];
            profile.customRegions = baseList;
          }
        }
      }
    }
    saveRawProfile(cleanModelId, profile);
    const merged = getModelProfile(cleanModelId);
    petManager?.broadcast?.('tactile_profile_updated', {
      modelId: cleanModelId,
      parts: merged.parts,
      zoneWeights: merged.zoneWeights,
      customRegions: merged.customRegions,
      ts: now(),
    });
    return { ok: true, profile: merged };
  }

  function resetSensory(ts = now()) {
    clearDebounceTimer();
    pendingBatch = [];
    pendingHadStageTransition = false;
    pendingPrevStage = 0;
    state.sensitivity = 0;
    state.arousalLocal = 0;
    state.shyness = 0;
    state.melting = 0;
    state.stage = 0;
    state.updatedAt = ts;
    state.lastGesture = '';
    state.lastZone = '';
    state.lastPartName = '';
    const payload = buildLivePayload(ts);
    petManager?.broadcast?.('pet_tactile_state', payload);
    return payload;
  }

  function formatBatchPrompt(batch, stage, prevStage, stageTransitioned, mood, affStage, lateNight, ts) {
    const grouped = new Map();
    const customNotes = [];
    let gentSum = 0;
    let dominant = batch[batch.length - 1];
    let bestScore = -1;

    for (const ev of batch) {
      const gKey = `${ev.gesture}::${ev.partLabel}::${ev.zone}`;
      const cur = grouped.get(gKey) || {
        gesture: ev.gesture,
        gestureLabel: TACTILE_GESTURES[ev.gesture] || ev.gesture,
        partLabel: ev.partLabel,
        zone: ev.zone,
        zoneLabel: TACTILE_ZONES[ev.zone]?.label || ev.zone,
        count: 0,
        totalDurMs: 0,
        totalTaps: 0,
      };
      cur.count += 1;
      cur.totalDurMs += Number(ev.durationMs) || 0;
      cur.totalTaps += Number(ev.tapCount) || 1;
      grouped.set(gKey, cur);
      gentSum += ev.gentleness;
      if (ev.customPrompt && !customNotes.includes(ev.customPrompt)) customNotes.push(ev.customPrompt);
      const score = cur.totalDurMs / 1000 + cur.totalTaps * 0.8 + (TACTILE_ZONES[ev.zone]?.sens || 1);
      if (score >= bestScore) {
        bestScore = score;
        dominant = ev;
      }
    }

    const parts = [];
    for (const g of grouped.values()) {
      const tail = g.gesture === 'hold' || g.gesture === 'pat_rub'
        ? `${(Math.max(400, g.totalDurMs) / 1000).toFixed(1)}s`
        : `${g.totalTaps}次`;
      parts.push(`${g.gestureLabel}「${g.partLabel}」(${g.zoneLabel}) ${tail}`);
    }
    const avgGentleness = round2(gentSum / Math.max(1, batch.length));
    const gentlenessLabel = avgGentleness >= 0.72 ? '轻柔' : (avgGentleness >= 0.45 ? '适中' : '偏重急促');
    const summaryText = parts.join('、');
    const lines = [
      `主人刚刚在桌面上${summaryText}（力度：${gentlenessLabel}）。`,
      `感官阶段：Stage ${stage.level}「${stage.label}」${stageTransitioned ? `（刚刚从 Stage ${prevStage} 跃迁）` : ''}——${stage.promptCue}`,
      `体感数值：敏感 ${round1(state.sensitivity)} / 心跳 ${round1(state.arousalLocal)} / 害羞 ${round1(state.shyness)} / 软化 ${round1(state.melting)}`,
      `环境加成：${lateNight ? '深夜时段（敏感度与软化倍率提高）' : '常规时段'}｜好感阶段：${affStage?.label || '正常'}｜心情：${mood?.label || '平静自然'}`,
    ];
    if (customNotes.length > 0) {
      lines.push(`部位专属备注：${customNotes.join('；')}`);
    }
    return {
      summaryText,
      dominantPart: dominant.partLabel,
      dominantZone: dominant.zone,
      dominantZoneLabel: TACTILE_ZONES[dominant.zone]?.label || dominant.zone,
      dominantGesture: dominant.gesture,
      avgGentleness,
      gentlenessLabel,
      stage: { level: stage.level, label: stage.label, promptCue: stage.promptCue },
      stageTransitioned,
      prevStage,
      metrics: {
        sensitivity: round1(state.sensitivity),
        arousalLocal: round1(state.arousalLocal),
        shyness: round1(state.shyness),
        melting: round1(state.melting),
      },
      isLateNight: lateNight,
      affectionStage: affStage?.label || '正常',
      mood: mood ? { key: mood.key, label: mood.label, valence: mood.valence, arousal: mood.arousal } : null,
      customPrompts: customNotes,
      promptBody: lines.join('\n'),
      at: ts,
    };
  }

  function flushPendingBatch(ts = now()) {
    clearDebounceTimer();
    if (pendingBatch.length === 0) return { woke: false };
    const batch = pendingBatch;
    const hadTransition = pendingHadStageTransition;
    const prevStage = pendingPrevStage;
    pendingBatch = [];
    pendingHadStageTransition = false;
    pendingPrevStage = state.stage;

    const inCooldown = lastWakeAt > 0 && (ts - lastWakeAt) < settings.cooldownMs;
    if (inCooldown && !hadTransition) {
      return { woke: false, skippedByCooldown: true };
    }

    const ownerKey = resolveOwnerKeySafe();
    if (!ownerKey) return { woke: false, error: '未配置 ownerQQ' };
    const st = getSocialV2State?.(ownerKey);
    if (!st || typeof wakeOwnerSession !== 'function') return { woke: false, error: '主人会话未就绪' };

    const stage = applyDecay(ts);
    const affStage = resolveAffectionStage(safeAffectionScore());
    const mood = safeMoodState(ts);
    const lateNight = isLateNightBeijing(ts);
    const summary = formatBatchPrompt(batch, stage, prevStage, hadTransition, mood, affStage, lateNight, ts);

    st._pendingPetTactile = summary;
    lastWakeAt = ts;
    void Promise.resolve(wakeOwnerSession(ownerKey, 'pet_tactile')).catch((err) => {
      log(`[pet-tactile] 唤醒主人会话失败: ${err?.message || err}`);
    });
    return { woke: true, ownerKey, summary };
  }

  function scheduleFlush() {
    clearDebounceTimer();
    debounceTimer = setTimeout(() => {
      flushPendingBatch(now());
    }, settings.debounceMs);
    debounceTimer.unref?.();
  }

  function recordTouch(input = {}) {
    const ts = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : now();
    getScreenWatch()?.noteInteractionWake?.(ts);
    const prevStageObj = applyDecay(ts);
    const prevStage = prevStageObj.level;

    const modelId = String(input.modelId || petManager?.getConfig?.()?.activeModelId || '').trim();
    const rawProfile = modelId ? loadRawProfile(modelId) : { parts: {}, zoneWeights: {} };
    const partId = String(input.partId || '').trim();
    const partOv = partId && rawProfile.parts[partId] ? rawProfile.parts[partId] : null;
    const regionDef = partId && modelId
      ? (getModelProfile(modelId).customRegions || []).find((r) => r.id === partId) || null
      : null;
    const zoneKey = normalizeZoneKey(partOv?.zone || regionDef?.zone || input.zone || 'waist_skirt');
    const zoneMeta = TACTILE_ZONES[zoneKey];
    const zoneWeight = Number(rawProfile.zoneWeights?.[zoneKey]) || 1;
    const basePartWeight = partOv?.sensitivityWeight ?? regionDef?.sensitivityWeight ?? 1;
    const partWeight = clampNum(basePartWeight * zoneWeight, 0.3, 3.0, 1);

    const metaNames = modelId ? (petManager?.getModelMeta?.(modelId)?.partNames || {}) : {};
    const partLabel = partOv?.label || regionDef?.label || String(input.partName || metaNames[partId] || partId || zoneMeta.label).trim().slice(0, 48);
    const gesture = normalizeGestureKey(input.gesture);
    const intensity = clampNum(input.intensity, 0.2, 2.0, 1.0);
    const gentleness = clampNum(input.gentleness, 0, 1, gesture === 'drag_pull' ? 0.35 : (gesture === 'multi_tap' ? 0.45 : 0.78));
    const durationMs = Math.max(0, Math.min(12000, Number(input.durationMs) || 600));
    const tapCount = Math.max(1, Math.min(8, Math.round(Number(input.tapCount) || 1)));

    const nightMult = isLateNightBeijing(ts) ? 1.28 : 1.0;
    const aff = resolveAffectionMultipliers(safeAffectionScore());
    const moodSnap = safeMoodState(ts);
    const moodKey = String(moodSnap?.key || moodSnap?.mood?.key || 'calm').toLowerCase();

    let moodAroMult = 1;
    let moodMeltMult = 1;
    let moodShyMult = 1;
    let comfortMult = 1;
    let roughPenalty = 1;
    if (moodKey === 'sleepy') { moodAroMult = 0.85; moodMeltMult = 1.15; }
    else if (moodKey === 'down' || moodKey === 'gloomy') { comfortMult = 1.45; }
    else if (moodKey === 'annoyed') { moodShyMult = 1.25; roughPenalty = 1.35; }
    else if (moodKey === 'cozy' || moodKey === 'ecstatic') { moodMeltMult = 1.12; }

    const base = gestureDeltaBase(gesture, intensity, gentleness, durationMs, tapCount);
    const scale = partWeight * nightMult;
    const dSens = base.sens * zoneMeta.sens * scale * aff.sensMult;
    const dAro = base.aro * zoneMeta.aro * scale * aff.sensMult * moodAroMult;
    const dShy = base.shy * zoneMeta.shy * scale * aff.shyMult * moodShyMult;
    const dMelt = base.melt * zoneMeta.melt * scale * aff.meltMult * moodMeltMult;

    state.sensitivity = round1(clampNum(state.sensitivity + dSens, 0, 100, 0));
    state.arousalLocal = round1(clampNum(state.arousalLocal + dAro, 0, 100, 0));
    state.shyness = round1(clampNum(state.shyness + dShy, 0, 100, 0));
    state.melting = round1(clampNum(state.melting + dMelt, 0, 100, 0));
    state.updatedAt = ts;
    state.lastTouchAt = ts;
    state.lastGesture = gesture;
    state.lastZone = zoneKey;
    state.lastPartName = partLabel;

    const nextStageObj = resolveTactileStage(state);
    state.stage = nextStageObj.level;
    const stageTransitioned = nextStageObj.level > prevStage;

    // 已移除旧 companion-state，保留 4 维触感状态机独立运行；向双时间尺度情感动力学同步轻抚/乱戳冲量
    try {
      const aut = getAutonomyV3?.();
      if (aut?.emitMoodEvent) {
        if ((zoneKey === 'head' || zoneKey === 'face') && (gesture === 'pat_rub' || gesture === 'hold' || gentleness >= 0.6)) {
          aut.emitMoodEvent({ type: 'pet_headpat', scope: 'owner_private', reason: '刚被轻轻摸了摸头顺毛', nowMs: ts });
        } else if (gesture === 'multi_tap' || (gesture === 'tap' && tapCount >= 3)) {
          aut.emitMoodEvent({ type: 'pet_poke_annoy', scope: 'owner_private', reason: '被连续乱戳了好几下', nowMs: ts });
        }
      }
    } catch {}

    const livePayload = buildLivePayload(ts);
    petManager?.broadcast?.('pet_tactile_state', livePayload);

    if (settings.enabled) {
      if (pendingBatch.length === 0) pendingPrevStage = prevStage;
      if (stageTransitioned) pendingHadStageTransition = true;
      pendingBatch.push({
        modelId,
        partId,
        partLabel,
        zone: zoneKey,
        gesture,
        intensity,
        gentleness,
        durationMs,
        tapCount,
        customPrompt: partOv?.customPrompt || '',
        at: ts,
      });
      scheduleFlush();
    }

    return {
      ok: true,
      stageTransitioned,
      prevStage,
      nextStage: nextStageObj.level,
      state: { ...livePayload, profile: modelId ? getModelProfile(modelId) : null },
    };
  }

  function shutdown() {
    clearDebounceTimer();
  }

  return {
    settingsPath,
    profilesDir,
    getSettings: () => ({ ...settings }),
    updateSettings,
    getModelProfile,
    updatePartOverride,
    recordTouch,
    flushPendingBatch,
    resetSensory,
    getPublicSnapshot,
    shutdown,
  };
}
