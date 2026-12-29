/**
 * 原生 Live2D 桌宠 M2 测试 (scripts/test-desktop-pet-m2.mjs)
 * 覆盖：
 * 1. stripAndExtractEmotionTag 隐式标签剥离与提取；
 * 2. resolveHybridEmotion 三级优先级（显式 > 关键词 > companion-state 二维心情）；
 * 3. createPetSessionBridge 唯一主人会话路由（text / native WAV / 可选 ASR）、
 *    pet_only / qq_and_pet 接管 / 离线回退分流、音频票据解析；
 * 4. /api/pet/input 与 /api/pet/audio/:token 路由契约；
 * 5. desktop/bin/mouse-hook.exe 存在、就绪输出与父进程退出自毁（零孤儿进程）。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createPetSessionBridge,
  resolveHybridEmotion,
  stripAndExtractEmotionTag,
} from '../src/pet/pet-session-bridge.js';
import { createPetRoutes } from '../src/routes/pet.js';
import { decide as guardDecide } from '../cat-workspace/.agents/plugins/qq-cat-runtime/guard-hook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.resolve(__dirname, '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-pet-m2-'));
}

function makeFakeWavBuffer(durationSec = 0.25, sampleRate = 16000) {
  const numSamples = Math.max(100, Math.round(durationSec * sampleRate));
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  return buf;
}

test('stripAndExtractEmotionTag strips bracket and xml tags cleanly', () => {
  const r1 = stripAndExtractEmotionTag('[emo:shy] 才没有想你呢');
  assert.equal(r1.emotion, 'shy');
  assert.equal(r1.cleanText, '才没有想你呢');

  const r2 = stripAndExtractEmotionTag('<emo name="害羞"/> 哼，笨蛋 [emo:angry]');
  assert.equal(r2.emotion, '害羞');
  assert.equal(r2.cleanText, '哼，笨蛋');

  const r3 = stripAndExtractEmotionTag('普通句子');
  assert.equal(r3.emotion, '');
  assert.equal(r3.cleanText, '普通句子');
});

test('resolveHybridEmotion obeys explicit > keyword > companion-state mood', () => {
  const moodDown = { mood: { key: 'down' }, valence: -50, arousal: 45 };
  assert.deepEqual(
    resolveHybridEmotion({ explicitEmotion: '生气', text: '好喜欢你', moodState: moodDown }),
    { emotion: 'angry', source: 'explicit' },
  );
  assert.deepEqual(
    resolveHybridEmotion({ explicitEmotion: '', text: '呜呜我好委屈', moodState: { mood: { key: 'cozy' } } }),
    { emotion: 'cry', source: 'keyword' },
  );
  assert.deepEqual(
    resolveHybridEmotion({ explicitEmotion: '', text: '嗯嗯我知道了', moodState: { mood: { key: 'sleepy' }, arousal: 20 } }),
    { emotion: 'sleepy', source: 'mood' },
  );
  assert.deepEqual(
    resolveHybridEmotion({ explicitEmotion: '', text: '好的', moodState: null }),
    { emotion: 'calm', source: 'default' },
  );
});

test('petSessionBridge enforces single owner session, delivery routing, audio tickets and ASR hook', async () => {
  const tmpRoot = makeTempDir();
  try {
    const ownerKey = 'qq:private:100000001';
    const stateMap = new Map([[ownerKey, {}]]);
    const events = [];
    const wakes = [];
    let online = true;
    const fakePet = {
      isOnline: () => online,
      broadcast: (ev, payload) => events.push({ ev, payload }),
    };

    const bridge = createPetSessionBridge({
      ROOT: tmpRoot,
      petManager: fakePet,
      getCompanionState: () => ({ getState: () => ({ mood: { key: 'cozy' }, valence: 40, arousal: 55 }) }),
      getOwnerKey: () => ownerKey,
      getSocialV2State: (k) => stateMap.get(k) || null,
      isOwnerQqSessionKey: (k) => k === ownerKey,
      wakeOwnerSession: (k, r) => wakes.push({ k, r }),
    });

    // 1. 桌面快聊路由到唯一主人会话（pet_chat）并 0ms 触发 reading
    const txtRes = await bridge.handleOwnerInput({ text: '宝宝我回来了', source: 'pet_chat_bar' });
    assert.equal(txtRes.ok, true);
    assert.equal(txtRes.ownerKey, ownerKey);
    assert.equal(stateMap.get(ownerKey)._pendingPetInput.text, '宝宝我回来了');
    assert.deepEqual(wakes[0], { k: ownerKey, r: 'pet_chat' });
    assert.equal(events[0].ev, 'pet_reading');

    // 2. 鼠标后退键原生 WAV 直传（默认无 ASR）
    const wavBuf = makeFakeWavBuffer();
    const audRes = await bridge.handleOwnerInput({
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      durationMs: 250,
      source: 'pet_mic_back',
    });
    assert.equal(audRes.ok, true);
    assert.equal(audRes.usedAsr, false);
    assert.deepEqual(wakes[1], { k: ownerKey, r: 'pet_voice' });
    const pendingAud = stateMap.get(ownerKey)._pendingPetInput;
    assert.equal(pendingAud.kind, 'voice');
    assert.equal(pendingAud.transcript, '');
    assert.ok(fs.existsSync(pendingAud.audioPath));
    // 验证桌宠语音文件直接通过 guard-hook.mjs read_file 白名单（state/media-cache/aud_<hex>.wav）
    const prevEnvDir = process.env.QQ_CAT_DATA_DIR;
    process.env.QQ_CAT_DATA_DIR = tmpRoot;
    try {
      const hookDecision = guardDecide({
        toolCall: { name: 'read_file', args: { Path: pendingAud.audioPath } },
      });
      assert.equal(hookDecision.decision, 'allow', `pet voice file must pass guard-hook: ${JSON.stringify(hookDecision)}`);
    } finally {
      if (prevEnvDir === undefined) delete process.env.QQ_CAT_DATA_DIR;
      else process.env.QQ_CAT_DATA_DIR = prevEnvDir;
    }

    // 3. 可插拔 ASR 钩子
    bridge.setAsrProvider(async () => '测试转写文本');
    const asrRes = await bridge.handleOwnerInput({
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      durationMs: 250,
      source: 'pet_mic_back',
    });
    assert.equal(asrRes.usedAsr, true);
    assert.equal(stateMap.get(ownerKey)._pendingPetInput.transcript, '测试转写文本');

    // 4. deliveryTarget 与在线接管 / 离线回退
    assert.equal(bridge.isPetOnlyTurn(ownerKey), false);
    assert.equal(bridge.shouldTakeoverOwnerVoice(ownerKey), true);
    assert.equal(bridge.shouldTakeoverOwnerVoice('qq:group:999999'), false);

    bridge.setTurnDeliveryTarget(ownerKey, 'pet_only');
    assert.equal(bridge.isPetOnlyTurn(ownerKey), true);
    assert.equal(bridge.shouldTakeoverOwnerVoice(ownerKey), false);

    bridge.setTurnDeliveryTarget(ownerKey, 'qq_and_pet');
    assert.equal(bridge.isPetOnlyTurn(ownerKey), false);
    online = false;
    assert.equal(bridge.shouldTakeoverOwnerVoice(ownerKey), false);

    // 5. pet_speak 音频票据注册与解析
    const speakInfo = bridge.emitPetSpeak({
      key: ownerKey,
      wavPath: pendingAud.audioPath,
      text: '[emo:love] 欢迎回家',
      source: 'qq_takeover',
    });
    assert.ok(speakInfo.audioToken);
    assert.equal(speakInfo.emotion, 'love');
    assert.equal(speakInfo.text, '欢迎回家');
    assert.equal(bridge.resolveAudioTicket(speakInfo.audioToken).filePath, path.resolve(pendingAud.audioPath));
    assert.equal(bridge.resolveAudioTicket('nonexistent'), null);

    // 6. 非主人会话绝不触发桌宠事件
    const beforeLen = events.length;
    assert.equal(bridge.emitOwnerReading('qq:group:123456'), false);
    assert.equal(bridge.emitPetBubble({ key: 'qq:group:123456', text: '路人消息' }), null);
    assert.equal(events.length, beforeLen);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('pet routes handle /api/pet/input and /api/pet/audio/:token', async () => {
  const tmpRoot = makeTempDir();
  const prevBridge = globalThis.__AYL_PET_BRIDGE__;
  try {
    const ownerKey = 'qq:private:100000001';
    const stateMap = new Map([[ownerKey, {}]]);
    const wavPath = path.join(tmpRoot, 'sample.wav');
    const wavBuf = makeFakeWavBuffer();
    fs.writeFileSync(wavPath, wavBuf);

    const bridge = createPetSessionBridge({
      ROOT: tmpRoot,
      petManager: { isOnline: () => true, broadcast: () => {} },
      getOwnerKey: () => ownerKey,
      getSocialV2State: (k) => stateMap.get(k) || null,
      isOwnerQqSessionKey: (k) => k === ownerKey,
      wakeOwnerSession: () => {},
    });
    const token = bridge.registerAudioFile(wavPath);

    const route = createPetRoutes({ desktopPetRuntime: {}, petBridge: bridge });

    let gotStatus = 0;
    let gotJson = null;
    const handledInput = await route(
      { method: 'POST' },
      {},
      new URL('http://127.0.0.1:3120/api/pet/input'),
      {
        readBody: async (opts) => {
          assert.ok(opts?.maxBytes >= 10_000_000, 'input route must allow large WAV bodies');
          return { text: '测试路由', source: 'pet_chat_bar' };
        },
        sendJson: (obj, status = 200) => { gotJson = obj; gotStatus = status; },
      },
    );
    assert.equal(handledInput, true);
    assert.equal(gotStatus, 200);
    assert.equal(gotJson.ok, true);

    // 音频流输出
    const chunks = [];
    let headCode = 0;
    let headHeaders = {};
    const { Writable } = await import('node:stream');
    const out = new Writable({
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
    });
    out.writeHead = (code, h) => { headCode = code; headHeaders = h; };
    await new Promise((resolve, reject) => {
      out.on('finish', resolve);
      out.on('error', reject);
      route(
        { method: 'GET' },
        out,
        new URL(`http://127.0.0.1:3120/api/pet/audio/${token}`),
        { readBody: async () => ({}), sendJson: reject },
      ).catch(reject);
    });
    assert.equal(headCode, 200);
    assert.equal(headHeaders['content-type'], 'audio/wav');
    assert.equal(Buffer.concat(chunks).length, wavBuf.length);
  } finally {
    globalThis.__AYL_PET_BRIDGE__ = prevBridge;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('mouse-hook.exe starts ready and exits cleanly when parent PID disappears', async () => {
  if (process.platform !== 'win32') return;
  const hookExe = path.join(CODE_ROOT, 'desktop', 'bin', 'mouse-hook.exe');
  assert.ok(fs.existsSync(hookExe), 'mouse-hook.exe must be compiled');

  const dummyParent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' });
  const hook = spawn(hookExe, [String(dummyParent.pid)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  const readyLine = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('mouse-hook ready timeout')), 4000);
    let buf = '';
    hook.stdout.on('data', (c) => {
      buf += c.toString('utf8');
      if (buf.includes('\n')) {
        clearTimeout(timer);
        resolve(buf.split(/\r?\n/)[0].trim());
      }
    });
    hook.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
  assert.equal(readyLine, 'ready');

  const exitedPromise = new Promise((resolve) => hook.on('exit', (code) => resolve(code)));
  dummyParent.kill();
  const exitCode = await Promise.race([
    exitedPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('mouse-hook orphan timeout')), 5000)),
  ]);
  assert.equal(exitCode, 0);
});
