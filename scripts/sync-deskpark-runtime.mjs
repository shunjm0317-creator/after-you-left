#!/usr/bin/env node
/**
 * 将本地已编译的 DeskPark 精简运行产物同步至插件内置目录 assets/vendor/deskpark/
 * 仅复制单文件服务端 (server/main.js)、静态网页 (web/*)、MIT LICENSE 与最小 ESM package.json，
 * 不含源码与 node_modules，打包分发给其他用户时开箱即用。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.resolve(__dirname, '..');
const srcRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(os.homedir(), '.gemini', 'after-you-left', 'games-runtime', 'deskpark');
const dstRoot = path.join(CODE_ROOT, 'assets', 'vendor', 'deskpark');

const srcServer = path.join(srcRoot, 'apps', 'server', 'dist', 'main.js');
const srcWeb = path.join(srcRoot, 'apps', 'web', 'dist');
const srcLicense = path.join(srcRoot, 'LICENSE');

if (!fs.existsSync(srcServer) || !fs.existsSync(path.join(srcWeb, 'index.html'))) {
  console.error(`[sync-deskpark-runtime] 缺少编译产物：请先在 ${srcRoot} 执行 npm run build`);
  process.exit(1);
}

fs.rmSync(dstRoot, { recursive: true, force: true });
fs.mkdirSync(path.join(dstRoot, 'server'), { recursive: true });
fs.copyFileSync(srcServer, path.join(dstRoot, 'server', 'main.js'));
fs.cpSync(srcWeb, path.join(dstRoot, 'web'), { recursive: true });
if (fs.existsSync(srcLicense)) {
  fs.copyFileSync(srcLicense, path.join(dstRoot, 'LICENSE'));
}
fs.writeFileSync(
  path.join(dstRoot, 'package.json'),
  JSON.stringify(
    {
      name: 'deskpark-runtime-bundle',
      private: true,
      type: 'module',
      license: 'MIT',
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

function dirSize(dir) {
  let total = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    total += ent.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return total;
}

const totalMb = (dirSize(dstRoot) / 1024 / 1024).toFixed(2);
console.log(`[sync-deskpark-runtime] ✅ 已同步内置牌桌运行时至 ${dstRoot}（共 ${totalMb} MB，零 node_modules 依赖）`);
