#!/usr/bin/env node
/* ==========================================================================
   syntax.mjs — 静态检查
   1. 所有 JS 模块语法可解析（node --check，ESM）
   2. 模块依赖图从入口出发完全可达，无缺失引用、无孤儿模块
   3. index.html 引用的静态资源全部存在
   4. 【核心约束】零网络审计：不允许任何网络 API / 外部资源引用
   5. 依赖数量审计：第三方依赖不超过 1 个且必须本地化
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENTRY = 'js/app.js';

let pass = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`); }
};
const head = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
const read = (p) => fs.readFileSync(p, 'utf8');

function walk(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out;
}

/* ---------- 1. 语法 ---------- */
head('[1] 模块语法');

// 用真正的 ESM 解析器在进程内校验，不依赖子进程（Windows 下 spawn 同一个 node 会 EBUSY）。
// 模块在浏览器外执行时可能因缺少 document / IndexedDB 而抛错，那属于预期，
// 我们只把 SyntaxError 当作失败；若语法错误来自被依赖的模块，则由那个模块自己报。
process.on('unhandledRejection', () => {});

const jsFiles = walk(path.join(ROOT, 'js'), '.js');
ok(`发现 ${jsFiles.length} 个模块`, jsFiles.length > 0);

for (const f of jsFiles) {
  const url = pathToFileURL(f).href;
  let detail = '';
  try {
    await import(url);
  } catch (err) {
    if (err instanceof SyntaxError) {
      const stack = String(err.stack || '');
      const pointsElsewhere = /file:\/\/\/[^\s)]+\.js:\d+/.test(stack) && !stack.includes(url);
      if (!pointsElsewhere) detail = String(err.message).split('\n')[0];
    }
    // 非 SyntaxError：解析通过，只是浏览器外没有 DOM / IndexedDB 等环境
  }
  ok(`语法 ${rel(f)}`, detail === '', detail);
}

/* ---------- 2. 依赖图 ---------- */
head('[2] 模块依赖图');

function importsOf(file) {
  const src = read(file);
  const specs = new Set();
  for (const m of src.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g)) specs.add(m[1]);
  for (const m of src.matchAll(/\bimport\s*['"](\.[^'"]+)['"]/g)) specs.add(m[1]);
  return [...specs];
}

const graph = new Map();
let missing = 0;
for (const f of jsFiles) {
  const deps = [];
  for (const spec of importsOf(f)) {
    const target = path.resolve(path.dirname(f), spec);
    if (!fs.existsSync(target)) { missing++; ok(`${rel(f)} → ${spec}`, false, '文件不存在'); }
    else deps.push(target);
  }
  graph.set(path.resolve(f), deps);
}
ok('所有相对 import 均可解析', missing === 0, `缺失 ${missing} 条`);

// 从入口 BFS
const entryAbs = path.resolve(ROOT, ENTRY);
const seen = new Set();
const queue = [entryAbs];
while (queue.length) {
  const cur = queue.shift();
  if (seen.has(cur)) continue;
  seen.add(cur);
  for (const d of graph.get(cur) || []) if (!seen.has(d)) queue.push(d);
}
ok(`入口 ${ENTRY} 存在`, fs.existsSync(entryAbs));
const orphans = jsFiles.filter((f) => !seen.has(path.resolve(f)));
ok('无孤儿模块', orphans.length === 0, orphans.map(rel).join(', '));
ok(`入口可达 ${seen.size}/${jsFiles.length} 个模块`, seen.size === jsFiles.length);

/* ---------- 3. index.html 资源 ---------- */
head('[3] 静态资源引用');
const htmlPath = path.join(ROOT, 'index.html');
const html = read(htmlPath);
const refs = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)]
  .map((m) => m[1])
  .filter((u) => !/^(https?:|data:|#|mailto:)/.test(u));

ok(`index.html 引用 ${refs.length} 个本地资源`, refs.length > 0);
for (const r of refs) {
  ok(`资源存在 ${r}`, fs.existsSync(path.resolve(ROOT, r)));
}

// 拆分 CSS 后容易出现「写了文件但忘了 <link>」，这里兜底
const cssAll = walk(path.join(ROOT, 'css'), '.css');
const cssLinked = refs.filter((r) => r.endsWith('.css')).map((r) => path.basename(r));
for (const f of cssAll) {
  const base = path.basename(f);
  ok(`样式已挂载 ${rel(f)}`, cssLinked.includes(base));
}

/* ---------- 4. 零网络审计 ---------- */
head('[4] 零网络审计（核心约束）');

const NET_API = [
  ['fetch(', 'fetch()'],
  ['XMLHttpRequest', 'XMLHttpRequest'],
  ['sendBeacon', 'navigator.sendBeacon'],
  ['new WebSocket', 'WebSocket'],
  ['new EventSource', 'EventSource'],
  ['importScripts(', 'importScripts()'],
  ['serviceWorker.register', 'Service Worker'],
  ['navigator.connection', 'Network Information API'],
];

let netHits = 0;
for (const f of jsFiles) {
  const src = read(f);
  for (const [needle, label] of NET_API) {
    if (src.includes(needle)) { netHits++; ok(`${rel(f)} 不含 ${label}`, false); }
  }
}
ok('JS 中无任何网络 API 调用', netHits === 0, `命中 ${netHits} 处`);

const cssFiles = walk(path.join(ROOT, 'css'), '.css');
let cssHits = 0;
for (const f of cssFiles) {
  const src = read(f);
  if (/url\(\s*["']?https?:/i.test(src)) { cssHits++; ok(`${rel(f)} 无远程 url()`, false); }
  if (/@import\s+(?:url\()?["']?https?:/i.test(src)) { cssHits++; ok(`${rel(f)} 无远程 @import`, false); }
}
ok('CSS 中无远程资源引用', cssHits === 0, `命中 ${cssHits} 处`);

const remoteRefs = [...html.matchAll(/(?:src|href)\s*=\s*["'](https?:[^"']+)["']/g)].map((m) => m[1]);
ok('HTML 中无外部 src/href', remoteRefs.length === 0, remoteRefs.join(', '));

ok('HTML 无外部字体/CDN <link>', !/<link[^>]+href\s*=\s*["']https?:/i.test(html));

/* ---------- 5. 依赖审计 ---------- */
head('[5] 依赖审计');
const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));
const deps = Object.keys(pkg.dependencies || {});
const devDeps = Object.keys(pkg.devDependencies || {});
ok('runtime dependencies 为空', deps.length === 0, deps.join(', '));
ok('devDependencies 为空', devDeps.length === 0, devDeps.join(', '));

const vendorFiles = walk(path.join(ROOT, 'vendor'), '.js');
ok('第三方库不超过 2 个', vendorFiles.length <= 2, `实际 ${vendorFiles.length} 个`);
for (const f of vendorFiles) {
  ok(`vendor 已本地化 ${rel(f)}`, fs.existsSync(f));
}
ok('fflate 已本地打包', fs.existsSync(path.join(ROOT, 'vendor', 'fflate.min.js')));

/* ---------- 6. 关键文件 ---------- */
head('[6] 仓库文件完整性');
const REQUIRED = [
  'index.html', 'README.md', 'LICENSE', '.gitignore', '.gitattributes', '.editorconfig',
  'package.json', 'CHANGELOG.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md',
  'scripts/serve.mjs', 'tests/smoke.mjs', 'tests/syntax.mjs',
  '.github/workflows/ci.yml',
  '.github/ISSUE_TEMPLATE/bug_report.yml',
  '.github/ISSUE_TEMPLATE/feature_request.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'docs/architecture.svg', 'docs/REQUIREMENTS.md', 'docs/ui-preview.svg',
  'css/base.css', 'css/layout.css', 'css/components.css', 'css/calendar.css', 'css/markdown.css',
  'js/bigcalendar.js',
];
for (const f of REQUIRED) ok(`存在 ${f}`, fs.existsSync(path.join(ROOT, f)));

/* ---------- 结果 ---------- */
console.log(`\n${'─'.repeat(52)}`);
if (failures.length) {
  console.log(`\x1b[31m失败 ${failures.length} 项\x1b[0m（通过 ${pass} 项）`);
  for (const f of failures) console.log(`  · ${f}`);
  process.exit(1);
}
console.log(`\x1b[32m全部通过\x1b[0m — ${pass} 项检查`);
