#!/usr/bin/env node
/**
 * 架构依赖与解耦进度哨兵 (scripts/check-arch-deps.mjs)
 *
 * 量化追踪以下 6 项核心解耦健康指标（默认输出仪表盘，传入 --json 输出机器可读 JSON）：
 * 1. 静态 ES Module 循环依赖（Tarjan SCC）
 * 2. bridge.js 运行时工厂闭包环（Tarjan SCC）
 * 3. 单工厂最大注入参数数（DI 袋膨胀度）
 * 4. config.json 读写文件数（配置收敛度）
 * 5. globalThis.__* 隐式全局后门数
 * 6. 前端 public/views/*.js 全局作用域脚本占比与 window.* 写入数
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const strictMode = argv.includes('--strict');

const SKIP_DIRS = new Set(['node_modules', '.git', '_archived', 'assets', 'dist', 'build', 'coverage']);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

function tarjanScc(nodes, getNeighbors) {
  let idx = 0;
  const idxMap = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function dfs(v) {
    idxMap.set(v, idx);
    low.set(v, idx);
    idx += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of getNeighbors(v) || []) {
      if (!idxMap.has(w)) {
        dfs(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), idxMap.get(w)));
      }
    }
    if (low.get(v) === idxMap.get(v)) {
      const comp = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) sccs.push(comp);
    }
  }

  for (const v of nodes) {
    if (!idxMap.has(v)) dfs(v);
  }
  return sccs;
}

const allFiles = walk(ROOT);
const backendJs = [];
const frontendViews = [];

for (const f of allFiles) {
  const r = rel(f);
  const ext = path.extname(f).toLowerCase();
  if (!['.js', '.mjs', '.cjs'].includes(ext)) continue;
  if (r.startsWith('src/') || r.startsWith('hooks/')) {
    backendJs.push({ rel: r, text: fs.readFileSync(f, 'utf8') });
  } else if (r.startsWith('public/views/') && ext === '.js') {
    frontendViews.push({ rel: r, text: fs.readFileSync(f, 'utf8') });
  }
}

// 1. Static import SCCs
const fileSet = new Set(backendJs.map((f) => f.rel));
const staticEdges = new Map(backendJs.map((f) => [f.rel, new Set()]));
const importRe = /(?:import\s+(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g;

function resolveRel(fromRel, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.dirname(fromRel);
  const joined = path.posix.normalize(path.posix.join(base, spec));
  for (const c of [joined, `${joined}.js`, `${joined}.mjs`, `${joined}.cjs`, `${joined}/index.js`, `${joined}/index.mjs`]) {
    if (fileSet.has(c)) return c;
  }
  return null;
}

for (const f of backendJs) {
  let m;
  importRe.lastIndex = 0;
  while ((m = importRe.exec(f.text)) !== null) {
    const t = resolveRel(f.rel, m[1]);
    if (t && t !== f.rel) staticEdges.get(f.rel).add(t);
  }
}
const staticSccs = tarjanScc(staticEdges.keys(), (v) => staticEdges.get(v));

// 2. Runtime factory closure SCCs across src/bridge.js + src/bootstrap/*.js
const bridgePath = path.join(ROOT, 'src', 'bridge.js');
const bootstrapDir = path.join(ROOT, 'src', 'bootstrap');
const runtimeSccs = [];
let bridgeLines = 0;
const assemblyFiles = [];
if (fs.existsSync(bridgePath)) {
  const bText = fs.readFileSync(bridgePath, 'utf8');
  bridgeLines = bText.split(/\r?\n/).length;
  assemblyFiles.push({ rel: 'src/bridge.js', text: bText });
}
if (fs.existsSync(bootstrapDir)) {
  for (const name of fs.readdirSync(bootstrapDir).sort()) {
    if (!name.endsWith('.js')) continue;
    assemblyFiles.push({
      rel: `src/bootstrap/${name}`,
      text: fs.readFileSync(path.join(bootstrapDir, name), 'utf8'),
    });
  }
}
if (assemblyFiles.length > 0) {
  const factories = [];
  for (const af of assemblyFiles) {
    const lines = af.text.split(/\r?\n/);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const mSingle = line.match(/^\s*(?:const|let)?\s*([A-Za-z0-9_]+)\s*=\s*(create[A-Za-z0-9_]+|startConsoleServerRuntime)\s*\(\s*\{/);
      const mDestrStart = line.match(/^\s*const\s*\{/);
      let prod = [];
      let fnName = null;
      let bodyStart = -1;
      if (mSingle) {
        prod = [mSingle[1]];
        fnName = mSingle[2];
        bodyStart = i;
      } else if (mDestrStart) {
        let buf = '';
        for (let j = i; j < Math.min(i + 20, lines.length); j++) {
          buf += ' ' + lines[j];
          const dm = buf.match(/const\s*\{([^}]+)\}\s*=\s*(create[A-Za-z0-9_]+)\s*\(\s*\{/);
          if (dm) {
            prod = dm[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => (s.split(':')[1] || s.split(':')[0]).trim());
            fnName = dm[2];
            bodyStart = j;
            break;
          }
        }
      }
      if (fnName && bodyStart >= 0) {
        let depth = 0, started = false, k = bodyStart, argText = '';
        while (k < lines.length) {
          for (const ch of lines[k]) {
            if (ch === '(') { depth++; started = true; }
            else if (ch === ')') depth--;
          }
          argText += lines[k] + '\n';
          if (started && depth <= 0) break;
          k++;
        }
        factories.push({ fnName, prod, argText, file: af.rel });
        i = k + 1;
        continue;
      }
      i++;
    }
  }
  const symToFac = new Map();
  for (const f of factories) for (const p of f.prod) symToFac.set(p, f.fnName);
  const fEdges = new Map(factories.map((f) => [f.fnName, new Set()]));
  const stripNonRefTokens = (src) => src
    // 去掉注释与字符串字面量（如 services.get('portName') 中的端口名字符串）
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, ' ')
    // 去掉对象字面量键名 `key:`（保留 shorthand `{ key }` 与值表达式中的真实标识符）
    .replace(/(^|[{,;\n]\s*)[A-Za-z_$][A-Za-z0-9_$]*\s*:(?!\s*:)/gm, '$1 ')
    // 去掉成员访问属性 `.prop`
    .replace(/\.[A-Za-z_$][A-Za-z0-9_$]*/g, ' ');
  for (const f of factories) {
    const cleaned = stripNonRefTokens(f.argText);
    const ids = new Set(cleaned.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || []);
    for (const id of ids) {
      const owner = symToFac.get(id);
      if (owner && owner !== f.fnName) fEdges.get(f.fnName).add(owner);
    }
  }
  runtimeSccs.push(...tarjanScc(fEdges.keys(), (v) => fEdges.get(v)));
}

// 3. Max factory params, config.json refs, globalThis.__* refs
let maxFactoryParams = 0;
let maxFactoryName = '';
const configJsonFiles = new Set();
const globalThisSymbols = new Set();
const destructRe = /function\s+(create[A-Za-z0-9_]+|register[A-Za-z0-9_]+)\s*\(\s*\{([\s\S]*?)\}\s*(?:=\s*\{\})?\s*\)/g;
const gRe = /globalThis\.(__[A-Za-z0-9_]+)/g;

for (const f of backendJs) {
  if (/['"]config\.json['"]/.test(f.text)) configJsonFiles.add(f.rel);
  let m;
  destructRe.lastIndex = 0;
  while ((m = destructRe.exec(f.text)) !== null) {
    const cleaned = m[2].replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const cnt = cleaned.split(',').map((s) => s.trim()).filter(Boolean).length;
    if (cnt > maxFactoryParams) {
      maxFactoryParams = cnt;
      maxFactoryName = `${f.rel}::${m[1]}`;
    }
  }
  gRe.lastIndex = 0;
  while ((m = gRe.exec(f.text)) !== null) globalThisSymbols.add(m[1]);
}

// 4. Frontend global-scope views, layered structure, partials purity & window.* writes
let feIife = 0;
let feGlobal = 0;
let feViewsFlat = 0;
let feViewsMaxLines = 0;
let feViewsMaxFile = '';
const winWritten = new Set();
const wWriteRe = /\bwindow\.([A-Za-z0-9_$]+)\s*=/g;
for (const f of frontendViews) {
  const t = f.text.trim();
  const isIife = /^(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*|['"]use strict['"];?\s*)*(\(?function(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?\s*\(|\(\s*\(\)\s*=>|\(\(\)\s*=>|AYL\.define)/.test(t);
  if (isIife) feIife += 1;
  else feGlobal += 1;
  const subRel = f.rel.slice('public/views/'.length);
  if (!subRel.includes('/')) feViewsFlat += 1;
  const lc = f.text.split(/\r?\n/).length;
  if (lc > feViewsMaxLines) {
    feViewsMaxLines = lc;
    feViewsMaxFile = f.rel;
  }
  let m;
  wWriteRe.lastIndex = 0;
  while ((m = wWriteRe.exec(f.text)) !== null) winWritten.add(m[1]);
}

// 5. Frontend partials embedded <style> count & CSS @layer compliance
let fePartialsEmbeddedStyle = 0;
let fePartialsCount = 0;
let feStylesLayered = fs.existsSync(path.join(ROOT, 'public', 'styles', 'layers.css'));
for (const f of allFiles) {
  const r = rel(f);
  if (r.startsWith('public/partials/') && r.endsWith('.html')) {
    fePartialsCount += 1;
    const htmlTxt = fs.readFileSync(f, 'utf8');
    const styleHits = htmlTxt.match(/<style\b/gi);
    if (styleHits) fePartialsEmbeddedStyle += styleHits.length;
  } else if (r.startsWith('public/styles/') && r.endsWith('.css') && r !== 'public/styles/layers.css') {
    const cssTxt = fs.readFileSync(f, 'utf8');
    if (!/@layer\s+[a-z0-9-]+\s*\{/i.test(cssTxt)) feStylesLayered = false;
  }
}

const consoleRuntimePath = path.join(ROOT, 'src', 'bridge', 'console-server-runtime.js');
const consoleServerRuntimeLines = fs.existsSync(consoleRuntimePath)
  ? fs.readFileSync(consoleRuntimePath, 'utf8').split(/\r?\n/).length
  : 0;

const report = {
  generatedAt: new Date().toISOString(),
  backendJsCount: backendJs.length,
  bridgeLines,
  consoleServerRuntimeLines,
  staticCycles: staticSccs.length,
  staticCycleDetails: staticSccs,
  runtimeFactoryCycles: runtimeSccs.length,
  runtimeFactoryMaxScc: runtimeSccs.reduce((m, c) => Math.max(m, c.length), 0),
  maxFactoryParams,
  maxFactoryName,
  configJsonRefFiles: configJsonFiles.size,
  globalThisBackdoors: globalThisSymbols.size,
  frontendViewsTotal: frontendViews.length,
  frontendViewsIife: feIife,
  frontendViewsGlobal: feGlobal,
  frontendViewsFlat: feViewsFlat,
  frontendViewsMaxLines: feViewsMaxLines,
  frontendViewsMaxFile: feViewsMaxFile,
  frontendPartialsCount: fePartialsCount,
  frontendPartialsEmbeddedStyle: fePartialsEmbeddedStyle,
  frontendStylesLayered: feStylesLayered,
  frontendWindowWrites: winWritten.size,
};

const strictFailures = [];
if (strictMode) {
  if (report.staticCycles > 0) strictFailures.push(`Static SCCs must be 0 (got ${report.staticCycles})`);
  if (report.runtimeFactoryCycles > 0) strictFailures.push(`Runtime factory SCCs must be 0 (got ${report.runtimeFactoryCycles})`);
  if (report.bridgeLines >= 200) strictFailures.push(`src/bridge.js must be < 200 lines (got ${report.bridgeLines})`);
  if (report.consoleServerRuntimeLines >= 550) strictFailures.push(`console-server-runtime.js must be < 550 lines (got ${report.consoleServerRuntimeLines})`);
  if (report.globalThisBackdoors > 4) strictFailures.push(`globalThis.__* backdoors must be <= 4 (got ${report.globalThisBackdoors})`);
  if (report.frontendViewsGlobal > 0) strictFailures.push(`frontend global naked scripts must be 0 (got ${report.frontendViewsGlobal})`);
  if (report.frontendViewsFlat > 0) strictFailures.push(`frontend flat root scripts in public/views/ must be 0 (got ${report.frontendViewsFlat})`);
  if (report.frontendViewsMaxLines >= 1550) strictFailures.push(`frontend view max lines must be < 1550 (got ${report.frontendViewsMaxLines} in ${report.frontendViewsMaxFile})`);
  if (report.frontendPartialsEmbeddedStyle > 0) strictFailures.push(`frontend partials embedded <style> blocks must be 0 (got ${report.frontendPartialsEmbeddedStyle})`);
  if (!report.frontendStylesLayered) strictFailures.push('frontend stylesheets must declare @layer cascade');
}

if (asJson) {
  console.log(JSON.stringify({ ...report, ...(strictMode ? { strictPassed: strictFailures.length === 0, strictFailures } : {}) }, null, 2));
} else {
  console.log('\n📐 [after-you-left] 架构依赖健康度哨兵报告');
  console.log(`  1. 静态循环依赖 (Static SCCs)    : ${report.staticCycles}`);
  for (const c of report.staticCycleDetails) console.log(`     - ${c.join(' <-> ')}`);
  console.log(`  2. 运行时工厂巨环 (Runtime SCCs) : ${report.runtimeFactoryCycles} 个（最大环含 ${report.runtimeFactoryMaxScc} 个工厂）`);
  console.log(`  3. 最大工厂入参 (Max DI Params)  : ${report.maxFactoryParams} (${report.maxFactoryName})`);
  console.log(`  4. bridge.js / gateway 行数      : ${report.bridgeLines} / ${report.consoleServerRuntimeLines}`);
  console.log(`  5. config.json 提及文件数        : ${report.configJsonRefFiles}`);
  console.log(`  6. globalThis.__* 后门符号数     : ${report.globalThisBackdoors}`);
  console.log(`  7. 前端视图封装度                : IIFE=${report.frontendViewsIife} / 全局裸脚本=${report.frontendViewsGlobal} / 扁平脚本=${report.frontendViewsFlat} (共 ${report.frontendViewsTotal}，最大单文件=${report.frontendViewsMaxLines}L ${report.frontendViewsMaxFile}，window.* 写入=${report.frontendWindowWrites})`);
  console.log(`  8. 前端模板与样式分层            : 分片=${report.frontendPartialsCount} / 内嵌<style>=${report.frontendPartialsEmbeddedStyle} / CSS @layer=${report.frontendStylesLayered ? 'OK' : 'FAIL'}\n`);
  if (strictMode) {
    if (strictFailures.length === 0) {
      console.log('  ✅ --strict 架构解耦门禁全部通过\n');
    } else {
      console.error('  ❌ --strict 架构解耦门禁失败:');
      for (const msg of strictFailures) console.error(`     - ${msg}`);
    }
  }
}

if (strictMode && strictFailures.length > 0) {
  process.exit(1);
}
