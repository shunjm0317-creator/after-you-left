import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateClientHook, resolveCatConversationSession } from '../hooks/client-guard.mjs';
import { createAutonomySystemV3 } from '../src/autonomy/index.js';
import { computeMoodTypingScale } from '../src/autonomy-v20.js';
import { buildMcpConsoleHtml } from '../src/mcp-console-app.js';
import { createBootstrapFsAndLockManager } from '../src/bridge/bootstrap-fs-and-lock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('A1: self-updater REQUIRED_VERIFY_FILES 中所有核心路径真实存在于磁盘', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'self-updater.js'), 'utf8');
  const m = /const REQUIRED_VERIFY_FILES = \[([\s\S]*?)\];/.exec(src);
  assert.ok(m, '应能解析 REQUIRED_VERIFY_FILES');
  const entries = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((row) =>
    [...row[1].matchAll(/'([^']+)'/g)].map((x) => x[1]),
  );
  assert.ok(entries.length >= 20, '核心校验清单应包含完整文件项');
  for (const segs of entries) {
    const full = path.join(ROOT, ...segs);
    assert.equal(fs.existsSync(full), true, `校验清单中的文件必须真实存在: ${segs.join('/')}`);
  }
});

test('A2: install-local.mjs 在 Windows 下具备 HTTP 热重启与 PowerShell PID 兜底', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'install-local.mjs'), 'utf8');
  assert.match(src, /\/api\/restart\?recycle=1/, 'Windows 热重启应优先走本地管理接口');
  assert.match(src, /Get-CimInstance Win32_Process/, 'Windows 兜底应校验真实命令行再操作 PID');
});

test('A3 + B2: client-guard.mjs 懒加载 guard-hook、支持微信主人身份与扁平 tool_name 兼容', () => {
  const cgSrc = fs.readFileSync(path.join(ROOT, 'hooks', 'client-guard.mjs'), 'utf8');
  assert.equal(/^\s*import\s+.*guard-hook\.mjs/m.test(cgSrc), false, '不应在顶层无条件静态导入 guard-hook.mjs');

  // 1) 非猫猫会话兼容扁平 payload.tool_name
  const flatRead = evaluateClientHook(
    { conversationId: 'normal-conv-1', tool_name: 'read_file' },
    [],
    { normalSessionPolicy: 'conservative' },
  );
  assert.equal(flatRead.decision, 'allow');

  // 2) 微信主人私聊会话（直填 ID 与 wechat-id-map.json 映射数字 ID）均放行 B站/网易云主人工具
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-guard-wx-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'state'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      ownerQQ: '100001',
      wechat: { ownerWechatId: 'wxid_owner_demo' },
    }));
    fs.writeFileSync(path.join(tmpDir, 'state', 'wechat-id-map.json'), JSON.stringify({
      users: { wxid_owner_demo: { uid: '800000001', name: '主人微信号' } },
    }));
    fs.writeFileSync(path.join(tmpDir, 'state', 'client-ls-registry.json'), JSON.stringify({
      conversationIds: ['conv-wx-owner', 'conv-wx-stranger'],
    }));
    fs.writeFileSync(path.join(tmpDir, 'state', 'agy-sessions.json'), JSON.stringify({
      sessions: {
        'wechat:private:800000001': { conversationId: 'conv-wx-owner', sessionKey: 'wechat:private:800000001' },
        'wechat:private:800000099': { conversationId: 'conv-wx-stranger', sessionKey: 'wechat:private:800000099' },
      },
    }));

    const ctx = resolveCatConversationSession('conv-wx-owner', [tmpDir]);
    assert.ok(ctx.ownerWechatIds.includes('800000001'), '应从 wechat-id-map.json 解析出主人数字 UID');

    const ownerAllow = evaluateClientHook({
      conversationId: 'conv-wx-owner',
      toolCall: { name: 'mcp_after-you-left_onebot_ncm_room_join', args: {} },
    }, [tmpDir]);
    assert.equal(ownerAllow.decision, 'allow', '微信主人私聊调用 ncm_room_join 不应被误拦');

    const strangerDeny = evaluateClientHook({
      conversationId: 'conv-wx-stranger',
      toolCall: { name: 'mcp_after-you-left_onebot_bili_get_inbox', args: {} },
    }, [tmpDir]);
    assert.equal(strangerDeny.decision, 'deny', '微信非主人私聊调用 bili_get_inbox 必须硬拒绝');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A4: Autonomy getMoodSnapshot 正常输出心境快照且与 computeMoodTypingScale 联动', () => {
  const v3 = createAutonomySystemV3({
    getCfg: () => ({ ownerQQ: '10001' }),
    getSocialV2: () => ({ paused: false, conversations: new Map() }),
    getCurrentMode: () => 'reserved2',
    getDshReady: () => true,
  });
  try {
    const snap = v3.getMoodSnapshot();
    assert.ok(snap && typeof snap === 'object');
    assert.equal(typeof snap.valence, 'number');
    assert.equal(typeof snap.arousal, 'number');
    assert.equal(typeof snap.drowsiness, 'number');
    assert.equal(typeof snap.social, 'number');
    assert.equal(typeof snap.moodLabel, 'string');
    const scale = computeMoodTypingScale(snap);
    assert.ok(scale >= 0.78 && scale <= 1.42, `打字倍率应在 [0.78, 1.42] 内，当前 ${scale}`);
  } finally {
    v3.close();
  }

  const acmSrc = fs.readFileSync(path.join(ROOT, 'src', 'bootstrap', 'assemble-core-messaging.js'), 'utf8');
  assert.equal(acmSrc.includes('getMoodState: () => null'), false, 'getMoodState 不应再是恒 null 占位桩');
  assert.equal(acmSrc.includes('getTypingScale: () => 1'), false, 'getTypingScale 不应再是恒 1 占位桩');
});

test('B1: MCP 单文件控制台 HTML 品牌头像去重（仅内联 1 份大图 Base64，立省 400KB+）', () => {
  const html = buildMcpConsoleHtml();
  const totalKB = Buffer.byteLength(html, 'utf8') / 1024;
  const largeImages = (html.match(/data:image\/jpeg;base64,[A-Za-z0-9+/=]{10000,}/g) || []);
  assert.equal(largeImages.length, 1, `大图 Base64 应仅内联 1 次而非重复 5 次，当前 ${largeImages.length} 次`);
  assert.ok(html.includes('window.__AYL_BRAND_ASSETS__'), '应注入单次品牌资源水合脚本');
  assert.ok(totalKB < 3650, `去重后单文件 HTML 体积应 < 3650 KB，当前 ${totalKB.toFixed(1)} KB`);
});

test('B3 + B4: Sidecar 具备 Gzip 缓存与版本指纹；活动日志尾部读走内存环零读盘', () => {
  const sidecarSrc = fs.readFileSync(path.join(ROOT, 'sidecars', 'cat_studio', 'main.mjs'), 'utf8');
  assert.match(sidecarSrc, /readStaticAssetWithGzipCache/, 'Sidecar 应复用 Gzip 静态资源缓存');
  assert.match(sidecarSrc, /max-age=31536000, immutable/, 'Sidecar 带指纹静态资源应启用长缓存');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayl-act-ring-'));
  try {
    const actFile = path.join(tmpDir, 'qq-activity.log');
    fs.writeFileSync(actFile, '[00:00:01] seeded-line\n', 'utf8');
    const bfs = createBootstrapFsAndLockManager({
      CODE_ROOT: ROOT,
      ROOT: tmpDir,
      STATE_DIR: tmpDir,
      STATE_FILE: path.join(tmpDir, 'state.json'),
      ROLE_STATE_FILE: path.join(tmpDir, 'role.json'),
      getRolesDir: () => path.join(tmpDir, 'roles'),
      BRIDGE_LOG: path.join(tmpDir, 'bridge.log'),
      ACTIVITY_LOG: actFile,
      PLUGIN_VERSION: '1.0.3',
      canonicalV2Key: (k) => k,
      redactSensitiveText: (s) => s,
      setStateDirHardened: () => {},
      getState: () => ({}),
      setState: () => {},
    });

    assert.match(bfs.readActivityTail(10), /seeded-line/);
    bfs.appendActivity('live-memory-event');
    // 故意删除磁盘文件，验证 readActivityTail 走纯内存环形缓冲不依赖重复读盘
    fs.unlinkSync(actFile);
    const tail = bfs.readActivityTail(10);
    assert.match(tail, /seeded-line/);
    assert.match(tail, /live-memory-event/);

    bfs.readActivityTail.clear();
    assert.equal(bfs.readActivityTail(10), '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
