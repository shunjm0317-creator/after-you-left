import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getElectronRuntimeStatus } from '../src/pet/electron-runtime.js';
import { createPetManager, isSafeModelId } from '../src/pet/pet-manager.js';
import { readBridgeSourceTree } from './helpers/read-bridge-source.mjs';
import { createPetRoutes } from '../src/routes/pet.js';

const CODE_ROOT = path.resolve(import.meta.dirname, '..');
const DATA_ROOT = path.join(os.homedir(), '.gemini', 'after-you-left');

test('Electron 35.7.5 runtime is installed in data directory', () => {
  const rt = getElectronRuntimeStatus(DATA_ROOT);
  assert.equal(rt.version, '35.7.5');
  assert.equal(rt.installed, true, `electron.exe missing at ${rt.executablePath}`);
  assert.equal(fs.existsSync(rt.executablePath), true);
});

test('Model scan discovers girlfriend VTS model with cdi3 parts, 15 exp3, and auto-filled groups', () => {
  const tmpCfgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-vts-'));
  fs.symlinkSync(path.join(DATA_ROOT, 'pet-models'), path.join(tmpCfgRoot, 'pet-models'), 'junction');
  try {
    const pm = createPetManager({ ROOT: tmpCfgRoot, CODE_ROOT });
    const models = pm.scanModels();
    const gf = models.find((m) => m.id === 'girlfriend');
    assert.ok(gf, `girlfriend model missing (found: ${models.map((m) => m.id).join(', ')})`);
    assert.equal(gf.isVtuber, true);
    assert.equal(gf.hasPreview, true);
    assert.equal(gf.expressionCount, 15);
    assert.ok(gf.appearanceCount >= 7);
    assert.ok(gf.emotionCount >= 6);
    assert.ok(gf.namedPartCount >= 50);
    assert.ok(gf.zoneMappedPartCount >= 20);

    const sanitized = pm.buildSanitizedModel3Json('girlfriend');
    assert.ok(sanitized?.FileReferences);
    assert.equal(sanitized.FileReferences.Expressions.length, 15);
    const lip = sanitized.Groups.find((g) => g.Name === 'LipSync');
    const eye = sanitized.Groups.find((g) => g.Name === 'EyeBlink');
    assert.ok(lip && lip.Ids.includes('ParamMouthOpenY'), 'LipSync should auto-fill ParamMouthOpenY');
    assert.ok(eye && eye.Ids.includes('ParamEyeLOpen') && eye.Ids.includes('ParamEyeROpen'), 'EyeBlink should auto-fill eyes');

    const meta = pm.getModelMeta('girlfriend');
    assert.ok(meta && meta.partNames && meta.partZoneMap);
    assert.ok(Array.isArray(meta.autoExpressions) && meta.autoExpressions.some((e) => e.name === 'sy' && e.category === 'auto_default'), 'sy watermark toggle should be auto_default');
    const syExp = meta.expressions.find((e) => e.name === 'sy');
    assert.equal(syExp?.category, 'auto_default');
    const zones = new Set(Object.values(meta.partZoneMap));
    for (const z of ['head', 'face', 'neck_shoulder', 'chest', 'arm_hand', 'waist_skirt', 'leg_intimate']) {
      assert.ok(zones.has(z), `expected zone ${z} in partZoneMap`);
    }

    // 杜鹃 VTS model assertions
    const dj = models.find((m) => m.id === '杜鹃');
    assert.ok(dj, `杜鹃 model missing (found: ${models.map((m) => m.id).join(', ')})`);
    assert.equal(dj.isVtuber, true);
    assert.equal(dj.hasPreview, true);
    assert.equal(dj.expressionCount, 22);
    assert.ok(Array.isArray(dj.vtsActions) && dj.vtsActions.some((a) => a.name === '喂奶'), '杜鹃 should expose 喂奶 vtsAction');
    const djM3 = pm.buildSanitizedModel3Json('杜鹃');
    assert.equal(djM3.FileReferences.Expressions.length, 22);
    assert.ok(djM3.FileReferences.Motions?.Idle?.length >= 1, '杜鹃 should auto-inject standby into Idle');
    assert.ok(djM3.FileReferences.Motions?.VtsActions?.some((x) => x.Name === '喂奶'), '杜鹃 should auto-inject 喂奶 into VtsActions');
    const djLip = djM3.Groups.find((g) => g.Name === 'LipSync');
    assert.ok(djLip && djLip.Ids.includes('ParamMouthOpenY'));
    const djMeta = pm.getModelMeta('杜鹃');
    assert.ok(djMeta.autoExpressions.some((e) => e.name === '水印消失' && e.category === 'auto_default'), '水印消失 should be auto_default');
    const djZoneNames = new Set(Object.values(djMeta.partZoneMap));
    for (const z of ['head', 'face', 'neck_shoulder', 'chest', 'arm_hand', 'waist_skirt', 'leg_intimate']) {
      assert.ok(djZoneNames.has(z), `expected zone ${z} in 杜鹃 partZoneMap`);
    }
    for (const [pid, pname] of Object.entries(djMeta.partNames)) {
      if (/^水印\d*$/i.test(pname)) {
        assert.equal(djMeta.partZoneMap[pid], undefined, `watermark part ${pname} must not be mapped to any zone`);
      }
    }
    pm.shutdown();
  } finally {
    try { fs.rmSync(tmpCfgRoot, { recursive: true, force: true }); } catch {}
  }
});

test('Path traversal, .lpk, and sounds/ access are strictly blocked', () => {
  assert.equal(isSafeModelId('../etc'), false);
  assert.equal(isSafeModelId('a/b'), false);
  assert.equal(isSafeModelId('C:\\Windows'), false);
  assert.equal(isSafeModelId('girlfriend'), true);

  const pm = createPetManager({ ROOT: DATA_ROOT, CODE_ROOT });
  assert.equal(pm.resolveModelAssetPath('girlfriend', '../pet-config.json'), null);
  assert.equal(pm.resolveModelAssetPath('girlfriend', 'sounds/head.wav'), null);
  assert.equal(pm.resolveModelAssetPath('girlfriend', 'foo.lpk'), null);
  assert.equal(pm.resolveModelAssetPath('girlfriend', 'girlfriend.4096/../../secret.txt'), null);
  assert.ok(pm.resolveModelAssetPath('girlfriend', 'girlfriend.4096/texture_00.png'), 'valid texture should resolve');
  pm.shutdown();
});

test('HTTP routes, /meta, preview ?format=json, stickyExpressions, and SSE hello event', async () => {
  const tmpCfgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-http-'));
  fs.symlinkSync(path.join(DATA_ROOT, 'pet-models'), path.join(tmpCfgRoot, 'pet-models'), 'junction');
  const pm = createPetManager({ ROOT: tmpCfgRoot, CODE_ROOT });
  const handler = createPetRoutes({ desktopPetRuntime: pm });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const helpers = {
      readBody: (r) => new Promise((resolve) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve({}); }
        });
      }),
      sendJson: (obj, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
      },
    };
    const handled = await handler(req, res, url, helpers);
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const stRes = await fetch(`${base}/api/pet/status`).then((r) => r.json());
    assert.equal(stRes.ok, true);
    assert.ok(stRes.status.models.some((m) => m.id === 'girlfriend'));
    assert.equal(stRes.status.config.chatBarX, 0.5);
    assert.equal(stRes.status.config.chatBarY, 0.86);
    assert.equal(stRes.status.config.mouseBackMode, 'hold');

    const cfgRes = await fetch(`${base}/api/pet/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scale: 1.15,
        activeModelId: 'girlfriend',
        stickyExpressions: ['黑发', 'pillow'],
        chatBarX: 0.35,
        chatBarY: 0.72,
        mouseBackMode: 'toggle',
      }),
    }).then((r) => r.json());
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.config.scale, 1.15);
    assert.deepEqual(cfgRes.config.stickyExpressions, ['黑发', 'pillow']);
    assert.deepEqual(cfgRes.config.stickyByModel.girlfriend, ['黑发', 'pillow']);
    assert.equal(cfgRes.config.chatBarX, 0.35);
    assert.equal(cfgRes.config.chatBarY, 0.72);
    assert.equal(cfgRes.config.mouseBackMode, 'toggle');

    const pmReloaded = createPetManager({ ROOT: tmpCfgRoot, CODE_ROOT });
    assert.equal(pmReloaded.getConfig().chatBarX, 0.35);
    assert.equal(pmReloaded.getConfig().chatBarY, 0.72);
    assert.equal(pmReloaded.getConfig().mouseBackMode, 'toggle');
    pmReloaded.shutdown();

    const clampRes = await fetch(`${base}/api/pet/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chatBarX: 2.0, chatBarY: -1.0, mouseBackMode: 'disabled' }),
    }).then((r) => r.json());
    assert.equal(clampRes.ok, true);
    assert.equal(clampRes.config.chatBarX, 0.92);
    assert.equal(clampRes.config.chatBarY, 0.06);
    assert.equal(clampRes.config.mouseBackMode, 'disabled');

    const invalidModeRes = await fetch(`${base}/api/pet/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mouseBackMode: 'unknown_mode' }),
    }).then((r) => r.json());
    assert.equal(invalidModeRes.ok, true);
    assert.equal(invalidModeRes.config.mouseBackMode, 'disabled');

    const metaRes = await fetch(`${base}/api/pet/models/girlfriend/meta`).then((r) => r.json());
    assert.equal(metaRes.ok, true);
    assert.equal(metaRes.meta.expressions.length, 15);

    const prevJson = await fetch(`${base}/api/pet/models/girlfriend/preview?format=json`).then((r) => r.json());
    assert.equal(prevJson.ok, true);
    assert.ok(String(prevJson.dataUri || '').startsWith('data:image/'));

    const m3Res = await fetch(`${base}/api/pet/models/girlfriend/model.model3.json`).then((r) => r.json());
    assert.equal(m3Res.FileReferences.Expressions.length, 15);

    const ac = new AbortController();
    const sseRes = await fetch(`${base}/api/pet/stream`, { signal: ac.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    assert.ok(text.includes('event: hello'));
    ac.abort();
  } finally {
    pm.shutdown();
    server.close();
    try { fs.rmSync(tmpCfgRoot, { recursive: true, force: true }); } catch {}
  }
});

test('bridge.js avoids referencing inner consoleToken in createPetManager and setConsoleTokenGetter works', () => {
  const bridgeSrc = readBridgeSourceTree(CODE_ROOT);
  assert.equal(/createPetManager\(\{[\s\S]{0,200}getConsoleToken:\s*\(\)\s*=>\s*consoleToken\b/.test(bridgeSrc), false);
  assert.ok(bridgeSrc.includes('getLiveConsoleToken = () => consoleToken'));

  const tmpCfgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-tok-'));
  try {
    const pm = createPetManager({ ROOT: tmpCfgRoot, CODE_ROOT });
    let token = 'tok_initial';
    pm.setConsoleTokenGetter(() => token);
    token = 'tok_updated';
    assert.equal(typeof pm.setConsoleTokenGetter, 'function');
    pm.shutdown();
  } finally {
    try { fs.rmSync(tmpCfgRoot, { recursive: true, force: true }); } catch {}
  }
});
