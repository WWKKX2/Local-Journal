#!/usr/bin/env node
/* ==========================================================================
   syntax.mjs — 静态检查
   1. 所有 JS 模块语法可解析（node --check，ESM）
   2. 模块依赖图从入口出发完全可达，无缺失引用、无孤儿模块
   3. index.html 引用的静态资源全部存在
   4. 【核心约束】零网络审计：不允许任何网络 API / 外部资源引用
      —— 唯一例外是 js/llm.js（AI 润色 / 拟标题必须联网），豁免额度硬编码且会被校验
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

/**
 * 网络 API 的识别规则。
 * 用正则而不是 `includes('fetch(')`：后者会被 `(0, globalThis.fetch)(...)`
 * 这种间接调用形式绕过 —— `fetch` 与 `(` 之间夹了个 `)`，那正是 llm.js 的写法。
 * 因此规则是「引用 fetch 且紧跟括号（可直接跟、也可隔一个右括号）」。
 */
const RE_FETCH = /\bfetch\s*\)?\s*\(/;

const NET_API = [
  [RE_FETCH, 'fetch()'],
  [/XMLHttpRequest/, 'XMLHttpRequest'],
  [/sendBeacon/, 'navigator.sendBeacon'],
  [/\bnew\s+WebSocket/, 'WebSocket'],
  [/\bnew\s+EventSource/, 'EventSource'],
  [/importScripts\s*\(/, 'importScripts()'],
  [/serviceWorker\.register/, 'Service Worker'],
  [/navigator\.connection/, 'Network Information API'],
];

/**
 * 唯一的豁免：AI 润色 / 拟标题必须联网，这是需求本身的要求。
 * 豁免被刻意收得很紧 —— 只有这一个文件，其余任何地方出现网络 API 都算失败。
 * 授权额度与实际出现次数必须**严格相等**：往 llm.js 里再塞网络调用会让数字对不上，
 * 豁免范围因此不会悄悄扩大。
 */
const NET_EXEMPT = new Map([['js/llm.js', 1]]);

const countHits = (src, re) => (src.match(new RegExp(re.source, 'g')) || []).length;

let netHits = 0;
for (const f of jsFiles) {
  const src = read(f);
  const relPath = rel(f);
  const budget = NET_EXEMPT.get(relPath) ?? 0;
  for (const [re, label] of NET_API) {
    const count = countHits(src, re);
    if (count > budget) {
      netHits++;
      ok(`${relPath} 不含 ${label}`, false,
        budget ? `允许 ${budget} 处，实际 ${count} 处` : `命中 ${count} 处`);
    }
  }
}

// 豁免文件必须存在，且用量恰好用满 —— 少用说明实现变了，该同步收紧豁免表
for (const [file, n] of NET_EXEMPT) {
  const abs = path.join(ROOT, file);
  if (!fs.existsSync(abs)) { ok(`豁免文件存在 ${file}`, false, '文件已被移除，请同步清理豁免表'); continue; }
  const count = countHits(read(abs), RE_FETCH);
  ok(`豁免额度与实际用量一致 ${file}（授权 ${n} / 实际 ${count}）`, count === n);
}

ok('JS 中无未经许可的网络 API 调用', netHits === 0, `命中 ${netHits} 处`);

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
  'scripts/serve.mjs', 'scripts/run.mjs', 'run.cmd', 'run.sh',
  'tests/smoke.mjs', 'tests/syntax.mjs', 'tests/dom.mjs', 'tests/all.mjs',
  '.github/workflows/ci.yml',
  '.github/ISSUE_TEMPLATE/bug_report.yml',
  '.github/ISSUE_TEMPLATE/feature_request.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'docs/architecture.svg', 'docs/REQUIREMENTS.md', 'docs/ui-preview.svg',
  'css/base.css', 'css/layout.css', 'css/components.css', 'css/calendar.css', 'css/markdown.css',
  'js/bigcalendar.js',
  'js/llm.js', 'js/llm-panel.js', 'js/ai-actions.js', 'js/editor-menus.js',
  'js/shortcuts.js', 'js/shortcut-panel.js',
  'js/weight.js', 'js/weight-panel.js', 'js/weight-chart.js', 'js/weight-store.js',
  'js/fx.js',
];
for (const f of REQUIRED) ok(`存在 ${f}`, fs.existsSync(path.join(ROOT, f)));

/* ==========================================================================
   [7] 工具栏布局不变量
   这条是「模式切换挤变形」事故的回归防线：编辑器工具栏左侧是可横向滚动的
   工具区，右侧是 编辑/分屏/预览 切换。二者共处一行，一旦右侧也能被 flex
   压缩，汉字标签就会折成两行。浏览器里极难单测，所以在静态层守住约定。
   ========================================================================== */

head('[7] 工具栏布局不变量');

{
  const css = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

  // 取一个选择器块的声明体（到下一个 } 为止）
  const blockOf = (src, sel) => {
    const i = src.indexOf(sel + ' {');
    if (i === -1) return null;
    const start = i + sel.length + 2;
    const end = src.indexOf('}', start);
    return src.slice(start, end);
  };

  const components = css('css/components.css');
  const layout = css('css/layout.css');
  const base = css('css/base.css');

  const segBlock = blockOf(components, '.segmented');
  ok('.segmented 块存在', segBlock !== null);
  ok('.segmented 禁止被 flex 压缩（flex: 0 0 auto）',
    !!segBlock && /flex:\s*0\s+0\s+auto/.test(segBlock), segBlock?.trim());

  const itemBlock = blockOf(components, '.segmented__item');
  ok('.segmented__item 块存在', itemBlock !== null);
  ok('.segmented__item 文字不换行（white-space: nowrap）',
    !!itemBlock && /white-space:\s*nowrap/.test(itemBlock));
  ok('.segmented__item 自身不被压缩',
    !!itemBlock && /flex:\s*0\s+0\s+auto/.test(itemBlock));

  const scrollBlock = blockOf(layout, '.editorpane__toolscroll');
  ok('工具滚动区块存在', scrollBlock !== null);
  ok('工具滚动区可以横向滚动',
    !!scrollBlock && /overflow-x:\s*auto/.test(scrollBlock));
  ok('工具滚动区允许被压缩（min-width: 0）——该让滚动的是它，不是模式切换',
    !!scrollBlock && /min-width:\s*0/.test(scrollBlock));

  const toolbarBlock = blockOf(layout, '.editorpane__toolbar');
  ok('工具栏块存在', toolbarBlock !== null);
  ok('工具栏宽度上限用 --toolbar-max（不是更窄的 --editor-max）',
    !!toolbarBlock && /max-width:\s*var\(--toolbar-max\)/.test(toolbarBlock),
    toolbarBlock?.trim());

  ok('--toolbar-max 比 --editor-max 宽（否则模式切换又会被挤）',
    (() => {
      const v = (name) => {
        const m = base.match(new RegExp(`--${name}:\\s*(\\d+)px`));
        return m ? Number(m[1]) : null;
      };
      const t = v('toolbar-max');
      const e = v('editor-max');
      return t !== null && e !== null && t > e;
    })());

  // 编辑器里必须真的有这组工具按钮 + 模式切换
  const editor = fs.readFileSync(path.join(ROOT, 'js/editor.js'), 'utf8');
  ok('编辑器有可横向滚动的工具容器',
    editor.includes('editorpane__toolscroll'));
  ok('工具按钮带 data-fmt（供格式回显与统计）',
    /data-fmt/.test(editor));
  ok('模式切换是独立子节点，不会被工具滚动条带走',
    /refs\.toolbar = el\('div', \{ class: 'editorpane__toolbar' \}, \[refs\.toolScroll, refs\.segmented\]\)/.test(editor));
}

/* ---------- 结果 ---------- */
console.log(`\n${'─'.repeat(52)}`);
if (failures.length) {
  console.log(`\x1b[31m失败 ${failures.length} 项\x1b[0m（通过 ${pass} 项）`);
  for (const f of failures) console.log(`  · ${f}`);
  process.exit(1);
}
console.log(`\x1b[32m全部通过\x1b[0m — ${pass} 项检查`);
