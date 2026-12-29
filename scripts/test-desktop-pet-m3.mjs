/**
 * 原生 Live2D 桌宠 M3 触感引擎与部位标定测试 (scripts/test-desktop-pet-m3.mjs)
 * 覆盖：
 * 1. isLateNightBeijing / resolveAffectionMultipliers / resolveTactileStage 纯函数；
 * 2. 5 手势（tap/multi_tap/hold/pat_rub/drag_pull）驱动 Stage 0→4 递进与指数衰减；
 * 3. 双向 companion-state 反哺（委屈状态下轻揉头顶推高 Valence；粗暴拉扯/连戳扣愉悦并拉高 Arousal）；
 * 4. 深夜倍率与六级好感度倍率；
 * 5. 防抖合并唤醒至唯一主人会话 qq:private:100000001、短冷却拦截与阶段跃迁穿透冷却；
 * 6. 部位标定档案持久化/重置与 HTTP 路由（/api/pet/tactile*）；
 * 7. wake-prompt-and-scheduler.js 中 pet_tactile 注册与 pet_only 通道分流契约。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  TACTILE_ZONES,
  createPetTactileEngine,
  isLateNightBeijing,
  resolveAffectionMultipliers,
  resolveTactileStage,
} from '../src/pet/pet-tactile.js';
import { createPetSessionBridge } from '../src/pet/pet-session-bridge.js';
import { createPetRoutes } from '../src/routes/pet.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.resolve(__dirname, '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-m3-'));
}

// 北京时间构造（UTC+8）
function bjTs(hour, minute = 0) {
  return Date.UTC(2026, 11, 23, hour - 8, minute, 0, 0);
}

test('pure helpers: late-night Beijing, affection multipliers, and stage thresholds', () => {
  assert.equal(isLateNightBeijing(bjTs(23, 30)), true);
  assert.equal(isLateNightBeijing(bjTs(2, 15)), true);
  assert.equal(isLateNightBeijing(bjTs(14, 0)), false);

  const dis = resolveAffectionMultipliers(-10);
  const yearn = resolveAffectionMultipliers(92);
  assert.ok(yearn.sensMult > dis.sensMult);
  assert.ok(yearn.meltMult > dis.meltMult);
  assert.ok(yearn.shyMult < dis.shyMult);

  assert.equal(resolveTactileStage({ sensitivity: 0, arousalLocal: 0, shyness: 0, melting: 0 }).level, 0);
  assert.equal(resolveTactileStage({ sensitivity: 25, arousalLocal: 18, shyness: 10, melting: 12 }).level, 1);
  assert.equal(resolveTactileStage({ sensitivity: 45, arousalLocal: 40, shyness: 25, melting: 30 }).level, 2);
  assert.equal(resolveTactileStage({ sensitivity: 62, arousalLocal: 60, shyness: 70, melting: 40 }).level, 3);
  assert.equal(resolveTactileStage({ sensitivity: 88, arousalLocal: 82, shyness: 45, melting: 85 }).level, 4);
});

test('5 gestures progress stages 0->4 and decay cleanly without companion-state', () => {
  const tmpRoot = makeTempDir();
  try {
    let clock = bjTs(14, 0);
    const broadcasts = [];
    const engine = createPetTactileEngine({
      ROOT: tmpRoot,
      petManager: {
        getConfig: () => ({ activeModelId: 'girlfriend' }),
        getModelMeta: () => ({ partNames: { Part1: '前发' }, partZoneMap: { Part1: 'head' } }),
        broadcast: (ev, payload) => broadcasts.push({ ev, payload }),
      },
      getAffectionScore: () => 85,
      getOwnerKey: () => 'qq:private:100000001',
      getSocialV2State: () => ({}),
      now: () => clock,
    });

    const rPat = engine.recordTouch({ modelId: 'girlfriend', partId: 'Part1', zone: 'head', gesture: 'pat_rub', durationMs: 2200, gentleness: 0.9, nowMs: clock });
    assert.ok(rPat.state.metrics.melting > 0);
    assert.ok(broadcasts.some((b) => b.ev === 'pet_tactile_state'));

    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part9', zone: 'waist_skirt', gesture: 'drag_pull', intensity: 1.5, gentleness: 0.2, nowMs: (clock += 500) });

    // 覆盖其余手势推进至 Stage 4
    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part2', zone: 'chest', gesture: 'tap', intensity: 1.2, gentleness: 0.7, nowMs: (clock += 500) });
    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part2', zone: 'chest', gesture: 'multi_tap', tapCount: 4, intensity: 1.4, gentleness: 0.35, nowMs: (clock += 500) });
    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part3', zone: 'leg_intimate', gesture: 'hold', durationMs: 3600, intensity: 1.8, gentleness: 0.95, nowMs: (clock += 500) });
    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part3', zone: 'leg_intimate', gesture: 'pat_rub', durationMs: 3600, intensity: 1.8, gentleness: 0.9, nowMs: (clock += 500) });
    engine.recordTouch({ modelId: 'girlfriend', partId: 'Part3', zone: 'leg_intimate', gesture: 'hold', durationMs: 3600, intensity: 1.8, gentleness: 0.95, nowMs: (clock += 500) });
    const peak = engine.recordTouch({ modelId: 'girlfriend', partId: 'Part3', zone: 'leg_intimate', gesture: 'pat_rub', durationMs: 3600, intensity: 1.8, gentleness: 0.9, nowMs: (clock += 500) });
    assert.equal(peak.state.stage.level, 4, `expected Stage 4, got ${peak.state.stage.level} (${JSON.stringify(peak.state.metrics)})`);

    // 指数衰减（30 分钟后应回落至常态且接近 0；60 分钟后完全归零）
    const decayed30 = engine.getPublicSnapshot('girlfriend', clock + 30 * 60_000);
    assert.equal(decayed30.stage.level, 0);
    assert.ok(decayed30.metrics.sensitivity < 1);
    assert.ok(decayed30.metrics.melting < 1);
    const decayed60 = engine.getPublicSnapshot('girlfriend', clock + 60 * 60_000);
    assert.equal(decayed60.metrics.sensitivity, 0);
    assert.equal(decayed60.metrics.melting, 0);

    engine.shutdown();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('late-night and affection multipliers amplify sensory accumulation', () => {
  const runSingle = (ts, affScore) => {
    const dir = makeTempDir();
    try {
      const eng = createPetTactileEngine({
        ROOT: dir,
        getAffectionScore: () => affScore,
        now: () => ts,
      });
      const res = eng.recordTouch({ zone: 'neck_shoulder', gesture: 'hold', durationMs: 1500, gentleness: 0.85, nowMs: ts });
      eng.shutdown();
      return res.state.metrics;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const dayLow = runSingle(bjTs(14, 0), -5);
  const dayHigh = runSingle(bjTs(14, 0), 90);
  const nightHigh = runSingle(bjTs(23, 30), 90);
  assert.ok(dayHigh.sensitivity > dayLow.sensitivity);
  assert.ok(dayHigh.melting > dayLow.melting);
  assert.ok(nightHigh.sensitivity > dayHigh.sensitivity);
  assert.ok(nightHigh.arousalLocal > dayHigh.arousalLocal);
});

test('debounce merges touches, cooldown suppresses repeats, and stage transition bypasses cooldown', () => {
  const tmpRoot = makeTempDir();
  try {
    let clock = bjTs(22, 30);
    const ownerKey = 'qq:private:100000001';
    const stateMap = new Map([[ownerKey, {}]]);
    const wakes = [];
    const engine = createPetTactileEngine({
      ROOT: tmpRoot,
      getOwnerKey: () => ownerKey,
      getSocialV2State: (k) => stateMap.get(k) || null,
      getAffectionScore: () => 75,
      wakeOwnerSession: (k, r) => wakes.push({ k, r }),
      now: () => clock,
    });

    // 连续轻触合併为 1 次唤醒
    engine.recordTouch({ partId: 'Part1', partName: '前发', zone: 'head', gesture: 'pat_rub', durationMs: 800, nowMs: clock });
    engine.recordTouch({ partId: 'Part2', partName: '脸颊', zone: 'face', gesture: 'tap', tapCount: 1, nowMs: (clock += 400) });
    const f1 = engine.flushPendingBatch(clock + 2800);
    assert.equal(f1.woke, true);
    assert.equal(wakes.length, 1);
    assert.deepEqual(wakes[0], { k: ownerKey, r: 'pet_tactile' });
    assert.ok(stateMap.get(ownerKey)._pendingPetTactile.summaryText.includes('前发'));
    assert.ok(stateMap.get(ownerKey)._pendingPetTactile.summaryText.includes('脸颊'));

    // 冷却期内无阶段跃迁 -> 跳过唤醒
    clock += 3000;
    engine.recordTouch({ partId: 'Part1', zone: 'arm_hand', gesture: 'tap', intensity: 0.3, nowMs: clock });
    const f2 = engine.flushPendingBatch(clock + 2700);
    assert.equal(f2.woke, false);
    assert.equal(f2.skippedByCooldown, true);
    assert.equal(wakes.length, 1);

    // 冷却期内发生阶段跃迁 -> 穿透冷却立即唤醒
    clock += 1000;
    engine.recordTouch({ partId: 'Part3', zone: 'leg_intimate', gesture: 'hold', durationMs: 4000, intensity: 2.0, nowMs: clock });
    const f3 = engine.flushPendingBatch(clock + 2700);
    assert.equal(f3.woke, true);
    assert.equal(f3.summary.stageTransitioned, true);
    assert.equal(wakes.length, 2);

    engine.shutdown();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('calibration profile persistence and HTTP /api/pet/tactile* routes work end-to-end', async () => {
  const tmpRoot = makeTempDir();
  const prevEngine = globalThis.__AYL_PET_TACTILE__;
  try {
    const broadcasts = [];
    const fakePet = {
      getConfig: () => ({ activeModelId: 'girlfriend' }),
      getModelMeta: () => ({ partNames: { Part1: '前发', PartJunk: 'Reyecopy' }, partZoneMap: { Part1: 'head' } }),
      broadcast: (ev, payload) => broadcasts.push({ ev, payload }),
    };
    const engine = createPetTactileEngine({
      ROOT: tmpRoot,
      petManager: fakePet,
      getOwnerKey: () => 'qq:private:100000001',
      getSocialV2State: () => ({}),
    });
    const route = createPetRoutes({ desktopPetRuntime: fakePet, petTactile: engine });

    const callRoute = async (method, urlPath, body = null) => {
      let status = 0;
      let json = null;
      const handled = await route(
        { method },
        {},
        new URL(`http://127.0.0.1:3120${urlPath}`),
        {
          readBody: async () => body,
          sendJson: (obj, code = 200) => { json = obj; status = code; },
        },
      );
      assert.equal(handled, true);
      return { status, json };
    };

    const profSave = await callRoute('POST', '/api/pet/tactile/profile', {
      modelId: 'girlfriend',
      partId: 'Part1',
      label: '额前碎发',
      zone: 'face',
      sensitivityWeight: 1.6,
      customPrompt: '非常怕痒',
      settings: { debounceMs: 2500, cooldownMs: 9000 },
    });
    assert.equal(profSave.status, 200);
    assert.equal(profSave.json.ok, true);
    assert.equal(profSave.json.tactile.settings.debounceMs, 2500);
    assert.equal(profSave.json.tactile.settings.cooldownMs, 9000);
    assert.ok(broadcasts.some((b) => b.ev === 'tactile_profile_updated'));

    // 重新加载验证落盘持久化
    const engine2 = createPetTactileEngine({ ROOT: tmpRoot, petManager: fakePet });
    const reloaded = engine2.getModelProfile('girlfriend');
    assert.equal(reloaded.parts.Part1.label, '额前碎发');
    assert.equal(reloaded.parts.Part1.zone, 'face');
    assert.equal(reloaded.parts.Part1.sensitivityWeight, 1.6);
    assert.equal(reloaded.knownParts.some((p) => p.partId === 'PartJunk'), false, 'unmapped junk layer should be excluded from knownParts');
    assert.equal(engine2.getSettings().debounceMs, 2500);
    engine2.shutdown();

    const touchRes = await callRoute('POST', '/api/pet/tactile', {
      modelId: 'girlfriend',
      partId: 'Part1',
      gesture: 'pat_rub',
      durationMs: 1200,
    });
    assert.equal(touchRes.status, 200);
    assert.equal(touchRes.json.state.lastTouch.partName, '额前碎发');
    assert.equal(touchRes.json.state.lastTouch.zone, 'face');

    // 验证小穴空间热区与默认映射
    assert.equal(TACTILE_ZONES.intimate_core?.label, '小穴');
    const gfProf = engine.getModelProfile('girlfriend');
    assert.ok(gfProf.customRegions.some((r) => r.id === 'region_intimate_core' && r.zone === 'intimate_core'));
    assert.ok(gfProf.knownParts.some((p) => p.partId === 'region_intimate_core' && p.isRegion));
    const djProf = engine.getModelProfile('杜鹃');
    assert.ok(djProf.customRegions.some((r) => r.id === 'region_intimate_core' && r.zone === 'intimate_core'));
    const coreTouch = await callRoute('POST', '/api/pet/tactile', {
      modelId: 'girlfriend',
      partId: 'region_intimate_core',
      gesture: 'pat_rub',
      durationMs: 1000,
    });
    assert.equal(coreTouch.status, 200);
    assert.equal(coreTouch.json.state.lastTouch.partName, '小穴');
    assert.equal(coreTouch.json.state.lastTouch.zone, 'intimate_core');

    // 验证小穴空间热区几何坐标标定、持久化与重置
    const regSave = await callRoute('POST', '/api/pet/tactile/profile', {
      modelId: 'girlfriend',
      partId: 'region_intimate_core',
      label: '小穴',
      zone: 'intimate_core',
      sensitivityWeight: 1.8,
      regionRect: { cx: 0.45, cy: 0.68, rx: 0.22, ry: 0.11 },
    });
    assert.equal(regSave.status, 200);
    const engine3 = createPetTactileEngine({ ROOT: tmpRoot, petManager: fakePet });
    const profReg = engine3.getModelProfile('girlfriend');
    const savedReg = profReg.customRegions.find((r) => r.id === 'region_intimate_core');
    assert.equal(savedReg?.cx, 0.45);
    assert.equal(savedReg?.cy, 0.68);
    assert.equal(savedReg?.rx, 0.22);
    assert.equal(savedReg?.ry, 0.11);
    const knownReg = profReg.knownParts.find((p) => p.partId === 'region_intimate_core');
    assert.equal(knownReg?.cx, 0.45);
    assert.equal(knownReg?.ry, 0.11);
    engine3.shutdown();

    await callRoute('POST', '/api/pet/tactile/profile', { modelId: 'girlfriend', partId: 'region_intimate_core', reset: true });
    const restoredReg = engine.getModelProfile('girlfriend').customRegions.find((r) => r.id === 'region_intimate_core');
    assert.equal(restoredReg?.cx, 0.49);
    assert.equal(restoredReg?.cy, 0.665);

    const resetRes = await callRoute('POST', '/api/pet/tactile/reset', {});
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.tactile.metrics.sensitivity, 0);

    // 恢复默认标定
    await callRoute('POST', '/api/pet/tactile/profile', { modelId: 'girlfriend', partId: 'Part1', reset: true });
    assert.equal(engine.getModelProfile('girlfriend').parts.Part1, undefined);

    engine.shutdown();
  } finally {
    globalThis.__AYL_PET_TACTILE__ = prevEngine;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('pet_tactile is wired into wake-prompt-and-scheduler.js and routes pet_only', () => {
  const wakeSrc = fs.readFileSync(path.join(CODE_ROOT, 'src', 'bridge', 'wake-prompt-and-scheduler.js'), 'utf8');
  assert.ok(wakeSrc.includes("reason === 'pet_tactile'"), 'missing pet_tactile prompt branch');
  assert.ok(wakeSrc.includes('pet_tactile: 88'), 'missing pet_tactile WAKE_PRIORITY');
  assert.ok(wakeSrc.includes("'pet_tactile'"), 'missing pet_tactile in TIMER_WAKE_REASONS');
  assert.ok(wakeSrc.includes("startsWith('pet_') ? 'pet_only' : 'qq_and_pet'"), 'missing pet_only delivery routing');
  const mediaSrc = fs.readFileSync(path.join(CODE_ROOT, 'src', 'routes', 'social-v2-media.js'), 'utf8');
  assert.ok(mediaSrc.includes('captionOverride: rawZhText'), 'missing captionOverride: rawZhText for Chinese pet subtitles');

  const tmpRoot = makeTempDir();
  try {
    const ownerKey = 'qq:private:100000001';
    const bridge = createPetSessionBridge({
      ROOT: tmpRoot,
      petManager: { isOnline: () => true, broadcast: () => {} },
      getOwnerKey: () => ownerKey,
      getSocialV2State: () => ({}),
      isOwnerQqSessionKey: (k) => k === ownerKey,
    });
    bridge.setTurnDeliveryTarget(ownerKey, 'pet_only');
    assert.equal(bridge.isPetOnlyTurn(ownerKey), true);
    assert.equal(bridge.shouldTakeoverOwnerVoice(ownerKey), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
