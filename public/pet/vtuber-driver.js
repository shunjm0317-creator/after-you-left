/* eslint-disable no-undef */
/**
 * 虚拟主播（VTS）参数驱动流水线引擎 (public/pet/vtuber-driver.js)
 * 移植自旧桌宠 jingyu 的 DriverPipeline + MotionEngine + blendExpression + whale-pet-patch:pointer/sticky：
 * 阶段顺序：idle(10) -> pointer(15) -> gaze(20) -> emotion(30) -> blink(40) -> sticky(45) -> tempExp(50) -> lipsync(55) -> commit(60)
 */
(function initVtuberDriverModule(globalObj) {
  'use strict';

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const smooth = (t) => t * t * (3 - 2 * t);

  class DriverPipeline {
    constructor() {
      this.stages = [];
    }

    add(name, order, run) {
      if (this.stages.some((s) => s.name === name)) {
        throw new Error(`duplicate driver stage: ${name}`);
      }
      if (!Number.isFinite(order) || typeof run !== 'function') {
        throw new Error('invalid driver stage');
      }
      this.stages.push({ name, order, run });
      this.stages.sort((a, b) => a.order - b.order);
      return this;
    }

    run(context) {
      for (const stage of this.stages) {
        stage.run(context);
      }
    }

    names() {
      return this.stages.map((s) => s.name);
    }
  }

  function blendExpression(base, value, weight, mode = 'Add') {
    const b = Number.isFinite(base) ? base : 0;
    const v = Number.isFinite(value) ? value : 0;
    const w = clamp(Number.isFinite(weight) ? weight : 0, 0, 1);
    if (mode === 'Add') return b + v * w;
    if (mode === 'Multiply') return b * (1 + (v - 1) * w);
    if (mode === 'Overwrite') return b + (v - b) * w;
    return b + v * w;
  }

  // 针对虚拟主播皮套的程序微表情叠加（与 .exp3.json 叠加让表情更生动）
  const EMOTION_MODIFIERS = {
    shy: [
      { id: 'ParamCheek', value: 0.9, blend: 'Overwrite' },
      { id: 'ParamBrowLY', value: -0.25, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.25, blend: 'Add' },
      { id: 'ParamAngleY', value: -4.5, blend: 'Add' },
      { id: 'ParamAngleZ', value: 3.5, blend: 'Add' },
      { id: 'ParamEyeLOpen', value: 0.85, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.85, blend: 'Multiply' },
    ],
    love: [
      { id: 'ParamCheek', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamEyeLSmile', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamEyeRSmile', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamMouthForm', value: 0.55, blend: 'Add' },
      { id: 'ParamAngleZ', value: -3.0, blend: 'Add' },
    ],
    excited: [
      { id: 'ParamEyeLSmile', value: 0.8, blend: 'Overwrite' },
      { id: 'ParamEyeRSmile', value: 0.8, blend: 'Overwrite' },
      { id: 'ParamBrowLY', value: 0.35, blend: 'Add' },
      { id: 'ParamBrowRY', value: 0.35, blend: 'Add' },
      { id: 'ParamMouthForm', value: 0.7, blend: 'Add' },
    ],
    angry: [
      { id: 'ParamBrowLAngle', value: -0.75, blend: 'Add' },
      { id: 'ParamBrowRAngle', value: -0.75, blend: 'Add' },
      { id: 'ParamBrowLY', value: -0.35, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.35, blend: 'Add' },
      { id: 'ParamMouthForm', value: -0.65, blend: 'Add' },
      { id: 'ParamAngleY', value: 2.5, blend: 'Add' },
    ],
    cry: [
      { id: 'ParamBrowLY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowLAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRForm2', value: -0.75, blend: 'Overwrite' },
      { id: 'ParamMouthForm', value: -0.65, blend: 'Add' },
      { id: 'ParamAngleY', value: -5.0, blend: 'Add' },
    ],
    dark: [
      { id: 'ParamEyeLOpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamMouthForm', value: -0.5, blend: 'Add' },
      { id: 'ParamAngleY', value: -3.5, blend: 'Add' },
    ],
    teasing: [
      { id: 'ParamMouthForm', value: 0.6, blend: 'Add' },
      { id: 'ParamEyeLOpen', value: 0.85, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.45, blend: 'Multiply' },
      { id: 'ParamAngleZ', value: -5.0, blend: 'Add' },
      { id: 'ParamBrowLY', value: 0.28, blend: 'Add' },
    ],
    sleepy: [
      { id: 'ParamEyeLOpen', value: 0.42, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.42, blend: 'Multiply' },
      { id: 'ParamAngleY', value: -5.5, blend: 'Add' },
      { id: 'ParamAngleZ', value: 6.0, blend: 'Add' },
      { id: 'ParamBreath', value: 0.2, blend: 'Add' },
    ],
    calm: [],
    '害羞': [
      { id: 'ParamCheek', value: 0.9, blend: 'Overwrite' },
      { id: 'ParamBrowLY', value: -0.25, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.25, blend: 'Add' },
      { id: 'ParamAngleY', value: -4.5, blend: 'Add' },
      { id: 'ParamAngleZ', value: 3.5, blend: 'Add' },
      { id: 'ParamEyeLOpen', value: 0.85, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.85, blend: 'Multiply' },
    ],
    '爱心眼': [
      { id: 'ParamCheek', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamEyeLSmile', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamEyeRSmile', value: 0.65, blend: 'Overwrite' },
      { id: 'ParamMouthForm', value: 0.55, blend: 'Add' },
      { id: 'ParamAngleZ', value: -3.0, blend: 'Add' },
    ],
    '星星眼': [
      { id: 'ParamEyeLSmile', value: 0.8, blend: 'Overwrite' },
      { id: 'ParamEyeRSmile', value: 0.8, blend: 'Overwrite' },
      { id: 'ParamBrowLY', value: 0.35, blend: 'Add' },
      { id: 'ParamBrowRY', value: 0.35, blend: 'Add' },
      { id: 'ParamMouthForm', value: 0.7, blend: 'Add' },
    ],
    '生气': [
      { id: 'ParamBrowLAngle', value: -0.75, blend: 'Add' },
      { id: 'ParamBrowRAngle', value: -0.75, blend: 'Add' },
      { id: 'ParamBrowLY', value: -0.35, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.35, blend: 'Add' },
      { id: 'ParamMouthForm', value: -0.65, blend: 'Add' },
      { id: 'ParamAngleY', value: 2.5, blend: 'Add' },
    ],
    'CRY': [
      { id: 'ParamBrowLY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowLAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRForm2', value: -0.75, blend: 'Overwrite' },
      { id: 'ParamMouthForm', value: -0.7, blend: 'Add' },
      { id: 'ParamAngleY', value: -5.5, blend: 'Add' },
    ],
    '哭哭': [
      { id: 'ParamBrowLY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.3, blend: 'Add' },
      { id: 'ParamBrowLAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRAngle', value: 0.65, blend: 'Add' },
      { id: 'ParamBrowRForm2', value: -0.75, blend: 'Overwrite' },
      { id: 'ParamMouthForm', value: -0.65, blend: 'Add' },
      { id: 'ParamAngleY', value: -5.0, blend: 'Add' },
    ],
    '黑化': [
      { id: 'ParamEyeLOpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamMouthForm', value: -0.45, blend: 'Add' },
      { id: 'ParamAngleY', value: -4.0, blend: 'Add' },
    ],
    '黑脸': [
      { id: 'ParamEyeLOpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamMouthForm', value: -0.5, blend: 'Add' },
      { id: 'ParamAngleY', value: -3.5, blend: 'Add' },
    ],
    '飞头': [
      { id: 'ParamAngleZ', value: 6.0, blend: 'Add' },
      { id: 'ParamAngleY', value: 2.0, blend: 'Add' },
    ],
  };

  const CANONICAL_EXP_CANDIDATES = {
    shy: ['害羞'],
    love: ['爱心眼'],
    excited: ['星星眼'],
    angry: ['生气'],
    cry: ['CRY', '哭哭'],
    dark: ['黑化', '黑脸'],
  };

  const READING_MODIFIERS = {
    squint: [
      { id: 'ParamEyeLOpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.72, blend: 'Multiply' },
      { id: 'ParamBrowLY', value: -0.18, blend: 'Add' },
      { id: 'ParamBrowRY', value: -0.18, blend: 'Add' },
      { id: 'ParamAngleZ', value: 3.5, blend: 'Add' },
      { id: 'ParamAngleX', value: 2.0, blend: 'Add' },
    ],
    tilt: [
      { id: 'ParamAngleZ', value: 8.5, blend: 'Add' },
      { id: 'ParamAngleY', value: -2.0, blend: 'Add' },
      { id: 'ParamEyeBallX', value: 0.25, blend: 'Add' },
      { id: 'ParamEyeBallY', value: 0.15, blend: 'Add' },
      { id: 'ParamBrowLY', value: 0.22, blend: 'Add' },
    ],
    glance_down: [
      { id: 'ParamAngleY', value: -7.5, blend: 'Add' },
      { id: 'ParamEyeBallY', value: -0.55, blend: 'Add' },
      { id: 'ParamEyeLOpen', value: 0.85, blend: 'Multiply' },
      { id: 'ParamEyeROpen', value: 0.85, blend: 'Multiply' },
      { id: 'ParamMouthForm', value: 0.15, blend: 'Add' },
    ],
    nod: [
      { id: 'ParamAngleY', value: -3.5, blend: 'Add' },
      { id: 'ParamMouthForm', value: 0.12, blend: 'Add' },
    ],
  };

  // 轻点微反应：根据 7 大语义部位给出柔和 0ms 本地微动（避免冲击 VTS 物理摆锤）
  const ZONE_MICRO_REACTIONS = {
    head: { durationMs: 1050, add: { ParamAngleZ: 3.4, ParamAngleY: -1.4, ParamEyeLSmile: 0.75, ParamEyeRSmile: 0.75, ParamEyeLOpen: -0.45, ParamEyeROpen: -0.45, ParamMouthForm: 0.3 } },
    face: { durationMs: 950, add: { ParamCheek: 0.45, ParamAngleX: -3.2, ParamAngleZ: 1.8, ParamEyeLOpen: -0.18, ParamEyeROpen: -0.18 } },
    neck_shoulder: { durationMs: 1150, add: { ParamCheek: 0.55, ParamBodyAngleZ: 2.0, ParamAngleY: -2.4, ParamAngleZ: -2.6, ParamBreath: 0.18 } },
    chest: { durationMs: 1200, add: { ParamCheek: 0.65, ParamBodyAngleY: -1.6, ParamAngleY: -2.8, ParamBreath: 0.22, ParamEyeLOpen: -0.2, ParamEyeROpen: -0.2 } },
    arm_hand: { durationMs: 850, add: { ParamBodyAngleX: 1.8, ParamAngleX: 2.2, ParamMouthForm: 0.2 } },
    waist_skirt: { durationMs: 1050, add: { ParamCheek: 0.4, ParamBodyAngleZ: -1.9, ParamAngleY: -1.8, ParamBreath: 0.16 } },
    leg_intimate: { durationMs: 1250, add: { ParamCheek: 0.7, ParamBodyAngleY: -1.8, ParamAngleY: -3.2, ParamAngleZ: 2.4, ParamBreath: 0.24, ParamEyeLOpen: -0.22, ParamEyeROpen: -0.22 } },
    intimate_core: { durationMs: 1300, add: { ParamCheek: 0.85, ParamBodyAngleY: -2.0, ParamAngleY: -3.5, ParamAngleZ: 2.8, ParamBreath: 0.28, ParamEyeLOpen: -0.28, ParamEyeROpen: -0.28 } },
  };

  class VtuberDriver {
    constructor(coreModel, modelMeta = {}) {
      this.core = coreModel;
      this.meta = modelMeta || {};
      this.params = new Map();
      this.managed = new Set();
      this.current = new Map();
      this.expMap = new Map();
      this.autoDefaults = new Map();
      this.sticky = new Map();
      this.activeStickyNames = new Set();
      this.readingPose = null; // { variant, startedAt, durationSec, mods }
      this.activeEmotion = null; // { name, startedAt, durationMs, fadeInMs, fadeOutMs }
      this.microReaction = null; // { zone, startedAt, durationMs, add }
      this.sensory = { stage: 0, sensitivity: 0, arousalLocal: 0, shyness: 0, melting: 0, moodKey: 'calm' };
      this.ecoState = { ecoMode: 'normal', ncmPlaying: false, circadianPhase: 'awake', drowsiness: 0, screenWatching: false };
      this.pull = { active: false, dx: 0, dy: 0, x: 0, y: 0, vx: 0, vy: 0, zone: '' };
      this.breathPhase = 0;
      this.shiverPulse = null;

      this.clock = 0;
      this.idle = true;
      this.pointer = null; // { x: -1..1, y: -1..1 }
      this.pointerStrength = 0.7;
      this.gaze = null;
      this.mouthValue = 0;
      this.mouthSpeaking = false;
      this.motionYieldUntil = 0;
      this.awakeUntilClock = 0;

      // 有机眨眼状态机（随机 2.8~6.2s 间隔 + 偶发双击眨眼）
      this.nextBlinkAt = 2.6 + Math.random() * 2.5;
      this.blinkStartAt = -10;
      this.blinkDuration = 0.26;
      this.doubleBlinkQueued = false;

      this._indexParameters();
      this._indexExpressions(this.meta.expressions || []);
      this._initAutoDefaults(this.meta.autoExpressions || []);

      this.pipeline = new DriverPipeline()
        .add('idle', 10, (ctx) => this.applyIdle(ctx))
        .add('eco', 12, (ctx) => this.applyEcoPosture(ctx))
        .add('pointer', 15, (ctx) => this.applyPointer(ctx))
        .add('gaze', 20, (ctx) => this.applyGaze(ctx))
        .add('reading', 25, (ctx) => this.applyReadingPose(ctx))
        .add('sensory', 28, (ctx) => this.applySensoryOverlay(ctx))
        .add('emotion', 30, (ctx) => this.applyEmotion(ctx))
        .add('blink', 40, (ctx) => this.applyBlink(ctx))
        .add('sticky', 45, (ctx) => this.applySticky(ctx))
        .add('autoDefault', 46, (ctx) => this.applyAutoDefaults(ctx))
        .add('tempExp', 50, (ctx) => this.applyMicroReaction(ctx))
        .add('pullSpring', 52, (ctx) => this.applyPullSpring(ctx))
        .add('lipsync', 55, (ctx) => this.applyLipSync(ctx))
        .add('commit', 60, (ctx) => this.commit(ctx));
    }

    _indexParameters() {
      const raw = this.core?._model?.parameters;
      if (!raw || !raw.ids) return;
      for (let i = 0; i < raw.count; i += 1) {
        const id = String(raw.ids[i] || '');
        if (!id) continue;
        const min = Number.isFinite(raw.minimumValues[i]) ? raw.minimumValues[i] : -1;
        const max = Number.isFinite(raw.maximumValues[i]) ? raw.maximumValues[i] : 1;
        const def = Number.isFinite(raw.defaultValues[i]) ? raw.defaultValues[i] : 0;
        this.params.set(id, { id, index: i, min, max, default: def });
      }
      // 默认纳管的标准虚拟主播参数
      const baseIds = [
        'ParamBreath', 'ParamAngleX', 'ParamAngleY', 'ParamAngleZ',
        'ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ',
        'ParamEyeBallX', 'ParamEyeBallY',
        'ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeLSmile', 'ParamEyeRSmile',
        'ParamBrowLY', 'ParamBrowRY', 'ParamBrowLAngle', 'ParamBrowRAngle', 'ParamBrowRForm2',
        'ParamMouthOpenY', 'ParamMouthForm', 'ParamCheek',
      ];
      for (const id of baseIds) {
        if (this.params.has(id)) this.managed.add(id);
      }
      this.mouthParamId = this.params.has('ParamMouthOpenY')
        ? 'ParamMouthOpenY'
        : ([...this.params.keys()].find((id) => /mouth.*open/i.test(id)) || '');
      this.hasBreath = this.params.has('ParamBreath');
    }

    _indexExpressions(list) {
      this.expMap.clear();
      if (!Array.isArray(list)) return;
      for (const exp of list) {
        if (!exp?.name || !Array.isArray(exp.parameters)) continue;
        this.expMap.set(String(exp.name), exp);
        this.expMap.set(String(exp.name).toLowerCase(), exp);
      }
    }

    _initAutoDefaults(explicitList = []) {
      this.autoDefaults.clear();
      const source = (Array.isArray(explicitList) && explicitList.length > 0)
        ? explicitList
        : (this.meta.expressions || []).filter((e) => e?.category === 'auto_default' || e?.autoActivate);
      for (const exp of source) {
        if (!exp || !Array.isArray(exp.parameters)) continue;
        for (const param of exp.parameters) {
          const p = this.params.get(param.id);
          if (!p) continue;
          const val = clamp(blendExpression(p.default, param.value, 1, param.blend || 'Add'), p.min, p.max);
          this.autoDefaults.set(param.id, { value: val, blend: param.blend || 'Add' });
          this.managed.add(param.id);
          // 构造阶段即刻写入底层参数并同步 current，杜绝首帧闪现水印声明卡
          this.current.set(param.id, val);
          this.core.setParameterValueByIndex(p.index, val);
        }
      }
    }

    applyAutoDefaults({ set }) {
      if (this.autoDefaults.size === 0) return;
      for (const [id, entry] of this.autoDefaults) {
        set(id, entry.value);
      }
    }

    getExpressionMeta(name) {
      const key = String(name || '').trim();
      return this.expMap.get(key) || this.expMap.get(key.toLowerCase()) || null;
    }

    setSticky(name, on = true) {
      const exp = this.getExpressionMeta(name);
      if (!exp) return false;
      const canonical = exp.name;
      if (!on) {
        this.activeStickyNames.delete(canonical);
        for (const [id, entry] of [...this.sticky]) {
          if (entry.name === canonical) this.sticky.delete(id);
        }
        return true;
      }
      // 先清除同一参数冲突的其他常驻项
      for (const param of exp.parameters) {
        const cur = this.sticky.get(param.id);
        if (cur && cur.name !== canonical) {
          this.activeStickyNames.delete(cur.name);
          for (const [id, e2] of [...this.sticky]) {
            if (e2.name === cur.name) this.sticky.delete(id);
          }
        }
      }
      this.activeStickyNames.add(canonical);
      for (const param of exp.parameters) {
        if (!this.params.has(param.id)) continue;
        this.sticky.set(param.id, {
          name: canonical,
          value: param.value,
          blend: param.blend || 'Add',
          strength: 1,
        });
        this.managed.add(param.id);
      }
      return true;
    }

    syncStickies(names = []) {
      const wanted = new Set(Array.isArray(names) ? names.map((s) => String(s || '').trim()).filter(Boolean) : []);
      // 关闭不再选中的
      for (const curName of [...this.activeStickyNames]) {
        if (!wanted.has(curName)) this.setSticky(curName, false);
      }
      // 开启新选中的
      for (const name of wanted) {
        if (!this.activeStickyNames.has(name)) this.setSticky(name, true);
      }
    }

    getActiveStickies() {
      return [...this.activeStickyNames];
    }

    wakeFromSleep(durationSec = 1800) {
      const dur = Math.max(10, Number(durationSec) || 1800);
      this.awakeUntilClock = Math.max(this.awakeUntilClock, this.clock + dur);
    }

    triggerReadingPose(variant = 'tilt', durationMs = 6500) {
      this.wakeFromSleep(1800);
      const key = READING_MODIFIERS[variant] ? variant : 'tilt';
      const mods = READING_MODIFIERS[key];
      for (const m of mods) {
        if (this.params.has(m.id)) this.managed.add(m.id);
      }
      this.readingPose = {
        variant: key,
        mods,
        startedAt: this.clock,
        durationSec: Math.max(1.2, (Number(durationMs) || 6500) / 1000),
      };
      return true;
    }

    clearReadingPose() {
      this.readingPose = null;
    }

    triggerEmotion(name, durationMs = 4500) {
      const rawName = String(name || '').trim();
      if (!rawName) return false;
      this.wakeFromSleep(1800);
      this.readingPose = null;
      const lower = rawName.toLowerCase();
      let exp = this.getExpressionMeta(rawName);
      if (!exp && CANONICAL_EXP_CANDIDATES[lower]) {
        for (const cand of CANONICAL_EXP_CANDIDATES[lower]) {
          exp = this.getExpressionMeta(cand);
          if (exp) break;
        }
      }
      const cleanName = exp ? exp.name : rawName;
      if (exp) {
        for (const p of exp.parameters) {
          if (this.params.has(p.id)) this.managed.add(p.id);
        }
      }
      const mods = EMOTION_MODIFIERS[cleanName]
        || EMOTION_MODIFIERS[cleanName.toUpperCase()]
        || EMOTION_MODIFIERS[lower]
        || [];
      for (const m of mods) {
        if (this.params.has(m.id)) this.managed.add(m.id);
      }
      this.activeEmotion = {
        name: cleanName,
        exp,
        mods,
        startedAt: this.clock,
        durationSec: Math.max(1.0, (Number(durationMs) || 4500) / 1000),
        fadeInSec: 0.28,
        fadeOutSec: 0.45,
      };
      return true;
    }

    clearEmotion() {
      this.activeEmotion = null;
    }

    getActiveEmotionName() {
      return this.activeEmotion ? this.activeEmotion.name : '';
    }

    setEcoState(patch = {}) {
      if (!patch || typeof patch !== 'object') return;
      this.ecoState = {
        ecoMode: String(patch.ecoMode || this.ecoState.ecoMode || 'normal').toLowerCase(),
        ncmPlaying: Boolean(patch.ncm?.playing ?? patch.ncmPlaying ?? this.ecoState.ncmPlaying),
        circadianPhase: String(patch.circadianPhase || this.ecoState.circadianPhase || 'awake').toLowerCase(),
        drowsiness: clamp(Number(patch.drowsiness ?? this.ecoState.drowsiness) || 0, 0, 1),
        screenWatching: Boolean(patch.screenWatching ?? this.ecoState.screenWatching),
      };
    }

    setSensoryState(state = {}) {
      if (!state || typeof state !== 'object') return;
      this.sensory = {
        stage: clamp(Number(state.stage) || 0, 0, 4),
        sensitivity: clamp(Number(state.sensitivity) || 0, 0, 100),
        arousalLocal: clamp(Number(state.arousalLocal) || 0, 0, 100),
        shyness: clamp(Number(state.shyness) || 0, 0, 100),
        melting: clamp(Number(state.melting) || 0, 0, 100),
        moodKey: String(state.moodKey || this.sensory.moodKey || 'calm').toLowerCase(),
      };
      for (const id of [
        'ParamBreath', 'ParamCheek', 'ParamAngleX', 'ParamAngleY', 'ParamAngleZ',
        'ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ',
        'ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeBallX', 'ParamEyeBallY',
      ]) {
        if (this.params.has(id)) this.managed.add(id);
      }
    }

    setPullOffset(dx, dy, zone = '') {
      this.wakeFromSleep(1800);
      this.pull.active = true;
      this.pull.dx = clamp((Number(dx) || 0) / 140, -1, 1);
      this.pull.dy = clamp((Number(dy) || 0) / 140, -1, 1);
      this.pull.zone = String(zone || '');
    }

    releasePull() {
      this.pull.active = false;
    }

    triggerShiver(stage = 2, arousalLocal = 40) {
      this.shiverPulse = {
        startedAt: this.clock,
        durationSec: 0.65,
        amp: clamp(0.12 + Math.max(0, Number(stage) - 1) * 0.08 + ((Number(arousalLocal) || 0) / 100) * 0.1, 0.1, 0.36),
      };
    }

    triggerMicroReaction(zone, opts = {}) {
      this.wakeFromSleep(1800);
      const preset = ZONE_MICRO_REACTIONS[zone] || ZONE_MICRO_REACTIONS.waist_skirt;
      const gesture = String(opts?.gesture || 'tap');
      const gentleness = clamp(opts?.gentleness !== undefined ? Number(opts.gentleness) : 0.72, 0, 1);
      const ampScale = gesture === 'multi_tap' || gesture === 'drag_pull'
        ? (1.15 + (1 - gentleness) * 0.3)
        : (gesture === 'hold' ? 0.92 : (gesture === 'pat_rub' ? 1.0 : 0.95));
      const scaledAdd = {};
      for (const [id, delta] of Object.entries(preset.add)) {
        if (this.params.has(id)) this.managed.add(id);
        scaledAdd[id] = delta * ampScale;
      }
      this.microReaction = {
        zone: String(zone || 'body'),
        add: scaledAdd,
        startedAt: this.clock,
        durationSec: ((preset.durationMs || 1000) * (gesture === 'hold' ? 1.25 : 1.0)) / 1000,
      };
    }

    setMouthInput(val, speaking = false) {
      this.mouthValue = clamp(Number(val) || 0, 0, 1);
      this.mouthSpeaking = Boolean(speaking);
      if (this.mouthSpeaking) {
        this.wakeFromSleep(1800);
        this.readingPose = null;
      }
    }

    setMotionYield(durationMs = 0) {
      const durSec = Math.max(0, (Number(durationMs) || 0) / 1000);
      this.motionYieldUntil = durSec > 0 ? this.clock + durSec : 0;
    }

    isYieldingToMotion() {
      return this.clock < this.motionYieldUntil;
    }

    tick(deltaMs) {
      const rawDt = Math.max(0.001, (Number(deltaMs) || 16) / 1000);
      const dt = Math.min(rawDt, 0.1);
      this.clock += rawDt;

      // 播放原生 VTS .motion3.json（如 喂奶）期间，仅锁定 autoDefault（隐藏水印）与 sticky（常驻外观）
      if (this.isYieldingToMotion()) {
        const yieldTarget = new Map();
        const yieldCtx = {
          target: yieldTarget,
          set: (id, v) => {
            if (this.params.has(id) && Number.isFinite(v)) yieldTarget.set(id, v);
          },
          phase: this.clock,
          dt,
        };
        for (const [id] of this.sticky) {
          const p = this.params.get(id);
          if (p) yieldTarget.set(id, p.default);
        }
        this.applySticky(yieldCtx);
        this.applyAutoDefaults(yieldCtx);
        this.commit(yieldCtx);
        return;
      }

      const target = new Map();
      for (const id of this.managed) {
        const p = this.params.get(id);
        if (p) target.set(id, p.default);
      }

      const ctx = {
        target,
        set: (id, v) => {
          if (this.params.has(id) && Number.isFinite(v)) target.set(id, v);
        },
        phase: this.clock,
        dt,
        explicit: new Set(),
      };
      this.pipeline.run(ctx);
    }

    applyIdle({ set, phase, dt }) {
      if (!this.idle) return;
      // 柔和呼吸（相位积分连续推进，消除唤醒度变化时的相位跳变）+ 多频自然微晃
      if (this.hasBreath) {
        const aroNorm = clamp((this.sensory?.arousalLocal || 0) / 100, 0, 1);
        const awakeOverride = this.clock < this.awakeUntilClock || this.mouthSpeaking || Boolean(this.activeEmotion) || Boolean(this.readingPose);
        const ecoSleep = !awakeOverride && (this.ecoState?.ecoMode === 'drowsy' || this.ecoState?.ecoMode === 'sleeping');
        const sleepyDamp = (ecoSleep || (!awakeOverride && this.sensory?.moodKey === 'sleepy' && (this.sensory?.stage || 0) === 0)) ? 0.72 : 1.0;
        const breathSpeed = (1.48 + aroNorm * 1.15) * sleepyDamp;
        const breathAmp = 0.34 + aroNorm * 0.15;
        this.breathPhase += dt * breathSpeed;
        set('ParamBreath', clamp(0.48 + breathAmp * Math.sin(this.breathPhase), 0, 1));
      }
      set('ParamAngleX', 2.4 * Math.sin(phase * 0.52) + 0.8 * Math.sin(phase * 1.13));
      set('ParamAngleY', 1.6 * Math.sin(phase * 0.71 + 0.5) + 0.5 * Math.cos(phase * 0.34));
      set('ParamAngleZ', 1.8 * Math.sin(phase * 0.44 + 0.9));
      set('ParamBodyAngleX', 1.3 * Math.sin(phase * 0.38 - 0.3));
      set('ParamBodyAngleY', 0.85 * Math.sin(phase * 0.62 + 0.2));
      set('ParamBodyAngleZ', 1.1 * Math.sin(phase * 0.31 + 0.6));
    }

    applyEcoPosture({ target, set, phase }) {
      const mode = this.ecoState?.ecoMode || 'normal';
      if (mode === 'listening_music') {
        if (this.params.has('ParamAngleZ')) set('ParamAngleZ', (target.get('ParamAngleZ') ?? 0) + Math.sin(phase * 1.55) * 2.2);
        if (this.params.has('ParamBodyAngleZ')) set('ParamBodyAngleZ', (target.get('ParamBodyAngleZ') ?? 0) + Math.sin(phase * 0.775) * 1.2);
        if (this.params.has('ParamMouthForm')) set('ParamMouthForm', (target.get('ParamMouthForm') ?? 0) + 0.14);
      } else if (mode === 'drowsy' || mode === 'sleeping') {
        if (this.clock < this.awakeUntilClock || this.mouthSpeaking || this.activeEmotion || this.readingPose) return;
        const eyeMul = mode === 'sleeping' ? 0.22 : 0.62;
        for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
          if (this.params.has(id)) set(id, (target.get(id) ?? 1) * eyeMul);
        }
        if (this.params.has('ParamAngleY')) set('ParamAngleY', (target.get('ParamAngleY') ?? 0) - 3.2);
        if (this.params.has('ParamAngleZ')) set('ParamAngleZ', (target.get('ParamAngleZ') ?? 0) + 3.0);
      } else if (mode === 'watching_screen') {
        if (this.params.has('ParamAngleY')) set('ParamAngleY', (target.get('ParamAngleY') ?? 0) - 1.2);
      }
    }

    applyPointer({ set, target }) {
      if (!this.pointer) return;
      const x = clamp(this.pointer.x, -1, 1);
      const y = clamp(this.pointer.y, -1, 1);
      const s = clamp(this.pointerStrength, 0, 1.5);
      // 移植 whale-pet-patch:pointer：保留三成待机底噪，拒绝僵硬死盯
      const blendAdd = (id, delta, keep = 0.35) => {
        if (!this.params.has(id)) return;
        set(id, (target.get(id) ?? 0) * keep + delta);
      };
      blendAdd('ParamAngleX', x * 18 * s, 0.35);
      blendAdd('ParamAngleY', y * 13 * s, 0.35);
      blendAdd('ParamAngleZ', x * 5.5 * s, 0.35);
      blendAdd('ParamBodyAngleX', x * 7.0 * s, 0.3);
      blendAdd('ParamBodyAngleY', y * 4.2 * s, 0.3);
      blendAdd('ParamEyeBallX', x * 0.92 * s, 0.2);
      blendAdd('ParamEyeBallY', y * 0.82 * s, 0.2);
    }

    applyGaze({ set }) {
      if (!this.gaze) return;
      set('ParamEyeBallX', clamp(this.gaze.x, -1, 1) * 0.65);
      set('ParamEyeBallY', clamp(this.gaze.y, -1, 1) * 0.55);
    }

    applyReadingPose({ target, set, phase }) {
      const rp = this.readingPose;
      if (!rp) return;
      const elapsed = phase - rp.startedAt;
      if (elapsed >= rp.durationSec) {
        this.readingPose = null;
        return;
      }
      let w = 1;
      if (elapsed < 0.25) w = smooth(clamp(elapsed / 0.25, 0, 1));
      else if (elapsed > rp.durationSec - 0.5) w = smooth(clamp((rp.durationSec - elapsed) / 0.5, 0, 1));
      for (const m of rp.mods) {
        if (!this.params.has(m.id)) continue;
        const base = target.get(m.id) ?? this.params.get(m.id).default;
        set(m.id, blendExpression(base, m.value, w, m.blend || 'Add'));
      }
      if (rp.variant === 'nod' && this.params.has('ParamAngleY')) {
        const baseY = target.get('ParamAngleY') ?? 0;
        set('ParamAngleY', baseY + Math.sin(elapsed * 5.2) * 3.2 * w);
      }
    }

    applyEmotion({ target, set, phase }) {
      const em = this.activeEmotion;
      if (!em) return;
      const elapsed = phase - em.startedAt;
      if (elapsed >= em.durationSec) {
        this.activeEmotion = null;
        return;
      }
      let w = 1;
      if (elapsed < em.fadeInSec) {
        w = smooth(clamp(elapsed / em.fadeInSec, 0, 1));
      } else if (elapsed > em.durationSec - em.fadeOutSec) {
        w = smooth(clamp((em.durationSec - elapsed) / em.fadeOutSec, 0, 1));
      }
      if (em.exp?.parameters) {
        for (const p of em.exp.parameters) {
          if (!this.params.has(p.id)) continue;
          const base = target.get(p.id) ?? this.params.get(p.id).default;
          set(p.id, blendExpression(base, p.value, w, p.blend || 'Add'));
        }
      }
      for (const m of (em.mods || [])) {
        if (!this.params.has(m.id)) continue;
        const base = target.get(m.id) ?? this.params.get(m.id).default;
        set(m.id, blendExpression(base, m.value, w, m.blend || 'Add'));
      }
    }

    applyBlink({ set, target, phase }) {
      if (!this.idle) return;
      if (phase >= this.nextBlinkAt) {
        this.blinkStartAt = phase;
        this.blinkDuration = 0.22 + Math.random() * 0.08;
        if (!this.doubleBlinkQueued && Math.random() < 0.22) {
          this.doubleBlinkQueued = true;
          this.nextBlinkAt = phase + 0.34;
        } else {
          this.doubleBlinkQueued = false;
          this.nextBlinkAt = phase + 2.8 + Math.random() * 3.4;
        }
      }
      const t = phase - this.blinkStartAt;
      if (t >= 0 && t <= this.blinkDuration) {
        const closeEnd = this.blinkDuration * 0.38;
        const openFactor = t < closeEnd
          ? 1 - smooth(t / closeEnd)
          : smooth((t - closeEnd) / Math.max(0.01, this.blinkDuration - closeEnd));
        for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
          if (!this.params.has(id)) continue;
          const base = target.get(id) ?? 1;
          set(id, base * openFactor);
        }
      }
    }

    applySticky({ target, set }) {
      if (this.sticky.size === 0) return;
      for (const [id, entry] of this.sticky) {
        const p = this.params.get(id);
        if (!p) continue;
        const base = target.get(id) ?? p.default;
        set(id, blendExpression(base, entry.value, entry.strength, entry.blend));
      }
    }

    applySensoryOverlay({ target, set, phase }) {
      const s = this.sensory;
      if (!s) return;
      const sensNorm = s.sensitivity / 100;
      const shyNorm = s.shyness / 100;
      const meltNorm = s.melting / 100;
      const stage = s.stage || 0;

      if (sensNorm > 0.03 || shyNorm > 0.03) {
        const blush = clamp(Math.max(shyNorm, sensNorm * 0.7) * 0.95, 0, 1);
        if (this.params.has('ParamCheek')) {
          const base = target.get('ParamCheek') ?? 0;
          set('ParamCheek', Math.max(base, blush));
        }
      }

      if (this.shiverPulse) {
        const sp = this.shiverPulse;
        const elapsed = phase - sp.startedAt;
        if (elapsed >= sp.durationSec) {
          this.shiverPulse = null;
        } else {
          const env = Math.sin(elapsed * 14) * Math.exp(-elapsed * 5.2) * sp.amp;
          if (this.params.has('ParamAngleZ')) {
            set('ParamAngleZ', (target.get('ParamAngleZ') ?? 0) + env * 1.0);
          }
          if (this.params.has('ParamBodyAngleY')) {
            set('ParamBodyAngleY', (target.get('ParamBodyAngleY') ?? 0) + env * 0.5);
          }
        }
      }

      if (stage >= 3) {
        const eyeMul = clamp(1 - meltNorm * 0.26, 0.68, 1);
        for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
          if (!this.params.has(id)) continue;
          set(id, (target.get(id) ?? 1) * eyeMul);
        }
        if (this.params.has('ParamAngleY')) {
          set('ParamAngleY', (target.get('ParamAngleY') ?? 0) - meltNorm * 2.2);
        }
        if (this.params.has('ParamEyeBallX') && stage === 3) {
          set('ParamEyeBallX', (target.get('ParamEyeBallX') ?? 0) + 0.22);
        }
        if (this.params.has('ParamEyeBallY')) {
          set('ParamEyeBallY', (target.get('ParamEyeBallY') ?? 0) - (stage === 3 ? 0.14 : 0.12));
        }
      }
    }

    applyPullSpring({ target, set, dt }) {
      const p = this.pull;
      if (!p) return;
      if (p.active) {
        const k = 1 - Math.exp(-dt / 0.04);
        p.x += (p.dx - p.x) * k;
        p.y += (p.dy - p.y) * k;
        p.vx = 0;
        p.vy = 0;
      } else if (Math.abs(p.x) > 0.001 || Math.abs(p.y) > 0.001 || Math.abs(p.vx) > 0.001 || Math.abs(p.vy) > 0.001) {
        const stiffness = 78;
        const damping = 18.5;
        const ax = -stiffness * p.x - damping * p.vx;
        const ay = -stiffness * p.y - damping * p.vy;
        p.vx += ax * dt;
        p.vy += ay * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (Math.abs(p.x) < 0.002 && Math.abs(p.vx) < 0.01) { p.x = 0; p.vx = 0; }
        if (Math.abs(p.y) < 0.002 && Math.abs(p.vy) < 0.01) { p.y = 0; p.vy = 0; }
      } else {
        return;
      }
      if (this.params.has('ParamAngleX')) set('ParamAngleX', (target.get('ParamAngleX') ?? 0) + p.x * 11);
      if (this.params.has('ParamAngleY')) set('ParamAngleY', (target.get('ParamAngleY') ?? 0) + p.y * -7.5);
      if (this.params.has('ParamAngleZ')) set('ParamAngleZ', (target.get('ParamAngleZ') ?? 0) + p.x * 6);
      if (this.params.has('ParamBodyAngleX')) set('ParamBodyAngleX', (target.get('ParamBodyAngleX') ?? 0) + p.x * 4.5);
      if (this.params.has('ParamBodyAngleY')) set('ParamBodyAngleY', (target.get('ParamBodyAngleY') ?? 0) + p.y * -3.2);
    }

    applyMicroReaction({ target, set, phase }) {
      const mr = this.microReaction;
      if (!mr) return;
      const elapsed = phase - mr.startedAt;
      if (elapsed >= mr.durationSec) {
        this.microReaction = null;
        return;
      }
      // 柔和起落
      const norm = elapsed / mr.durationSec;
      const w = norm < 0.3 ? smooth(norm / 0.3) : Math.pow(1 - (norm - 0.3) / 0.7, 1.6);
      for (const [id, delta] of Object.entries(mr.add)) {
        if (!this.params.has(id)) continue;
        const base = target.get(id) ?? this.params.get(id).default;
        set(id, base + delta * w);
      }
    }

    applyLipSync({ target, set, phase }) {
      if (!this.mouthParamId) return;
      if (this.mouthSpeaking || this.mouthValue > 0.01) {
        set(this.mouthParamId, this.mouthValue);
        if (this.mouthSpeaking && this.params.has('ParamAngleY')) {
          set('ParamAngleY', (target.get('ParamAngleY') ?? 0) + Math.sin(phase * 9.5) * this.mouthValue * 1.6);
        }
        if (this.mouthSpeaking && this.params.has('ParamMouthForm')) {
          set('ParamMouthForm', (target.get('ParamMouthForm') ?? 0) + this.mouthValue * 0.18);
        }
      }
    }

    commit({ target, dt }) {
      for (const [id, rawVal] of target) {
        const p = this.params.get(id);
        if (!p || !Number.isFinite(rawVal)) continue;
        const prev = this.current.get(id) ?? p.default;
        let tau = 0.065;
        if (this.autoDefaults.has(id)) {
          this.current.set(id, clamp(rawVal, p.min, p.max));
          this.core.setParameterValueByIndex(p.index, clamp(rawVal, p.min, p.max));
          continue;
        }
        if (id.includes('Eye') && id.includes('Open')) tau = 0.016;
        else if (id.includes('EyeBall')) tau = 0.032;
        else if (id === this.mouthParamId) tau = 0.028;
        else if (this.sticky.has(id)) tau = 0.05;
        const nextVal = clamp(prev + (rawVal - prev) * (1 - Math.exp(-dt / tau)), p.min, p.max);
        this.current.set(id, nextVal);
        this.core.setParameterValueByIndex(p.index, nextVal);
      }
    }
  }

  globalObj.AylVtuberDriver = {
    DriverPipeline,
    blendExpression,
    VtuberDriver,
  };
})(window);
