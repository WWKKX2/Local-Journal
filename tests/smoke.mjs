#!/usr/bin/env node
/* ==========================================================================
   smoke.mjs — 行为冒烟测试
   在 Node 里跑纯逻辑层（渲染器 / Frontmatter / 工具函数 / 存储抽象 / 日记库）
   浏览器专属部分（File System Access API、图片压缩、DOM）不在覆盖范围内。

   运行：node tests/smoke.mjs   或   npm test
   ========================================================================== */

import { render } from '../js/markdown.js';
import {
  parseFrontmatter, stringifyFrontmatter, countWords, excerpt, safeFilename, toISODate,
} from '../js/utils.js';
import { Storage } from '../js/storage.js';
import { Library } from '../js/library.js';
import { buildMonthGrid } from '../js/bigcalendar.js';

let pass = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`); }
};
const head = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);

/* ==========================================================================
   1. Markdown 渲染
   ========================================================================== */
head('[1] Markdown 渲染');

const src = [
  '# 标题一',
  '## 标题二',
  '',
  '这是**加粗**、*斜体*、~~删除线~~、`行内代码` 的段落。',
  '',
  '> 引用第一行',
  '> 引用第二行',
  '',
  '- 无序项 A',
  '- 无序项 B',
  '  - 嵌套项 B1',
  '- [ ] 待办',
  '- [x] 已完成',
  '',
  '1. 第一',
  '2. 第二',
  '',
  '| 列1 | 列2 |',
  '| --- | :--: |',
  '| a | b |',
  '',
  '```js',
  'const x = 1; // 注释',
  'function foo() { return "hi"; }',
  '```',
  '',
  '---',
  '',
  '[链接](https://example.com) 和 ![图](assets/abc.png) 以及 [[某篇日记]]',
  '',
  '<script>alert(1)</script>',
].join('\n');

const html = render(src);
ok('H1', html.includes('<h1>标题一</h1>'));
ok('H2', html.includes('<h2>标题二</h2>'));
ok('加粗', html.includes('<strong>加粗</strong>'));
ok('斜体', html.includes('<em>斜体</em>'));
ok('删除线', html.includes('<del>删除线</del>'));
ok('行内代码', html.includes('<code>行内代码</code>'));
ok('引用', html.includes('<blockquote>'));
ok('无序列表', html.includes('<ul>'));
ok('嵌套列表', html.includes('嵌套项 B1') && /<li>无序项B<ul>/.test(html.replace(/\s+/g, '')));
ok('任务列表', html.includes('class="tasklist"') && html.includes('checked'));
ok('有序列表', html.includes('<ol>'));
ok('表格', html.includes('<table>') && html.includes('<th'));
ok('表格对齐', html.includes('text-align:center'));
ok('代码块', html.includes('<pre><code class="lang-js">'));
ok('语法高亮', html.includes('hl-key') && html.includes('hl-com') && html.includes('hl-str'));
ok('分割线', html.includes('<hr>'));
ok('链接', html.includes('href="https://example.com"'));
ok('相对路径图片', html.includes('<img src="assets/abc.png"'), '相对路径不应被 URL 安全策略拦截');
ok('双向链接', html.includes('data-wikilink="某篇日记"'));
ok('XSS 转义', !html.includes('<script>') && html.includes('&lt;script&gt;'));

/* ==========================================================================
   2. URL 安全
   ========================================================================== */
head('[2] URL 安全');

const danger = render('![x](javascript:alert(1))\n\n[y](javascript:void(0))\n\n[z](vbscript:x)');
ok('拦截 javascript: 图片', !danger.includes('<img'));
ok('拦截 javascript: 链接', !danger.includes('href="javascript:'));
ok('拦截 vbscript:', !danger.includes('href="vbscript:'));

const allow = render('[a](assets/pic.png)\n\n[b](/abs/path.png)\n\n[c](#anchor)\n\n[d](mailto:a@b.c)\n\n[e](https://x.com)');
ok('放行相对路径', allow.includes('href="assets/pic.png"'));
ok('放行根路径', allow.includes('href="/abs/path.png"'));
ok('放行锚点', allow.includes('href="#anchor"'));
ok('放行 mailto', allow.includes('href="mailto:a@b.c"'));
ok('放行 https', allow.includes('href="https://x.com"'));

ok('data:image 放行', render('![a](data:image/png;base64,AAAA)').includes('<img'));
ok('非图片 data: 拦截', !render('![a](data:text/html,x)').includes('<img'));

/* ==========================================================================
   3. Frontmatter
   ========================================================================== */
head('[3] Frontmatter 往返');

const meta = {
  id: '20261001-abc', title: '今天的标题', date: '2026-10-01',
  updated: '2026-10-01T21:04:10+08:00', mood: '😊', weather: '☀️',
  tags: ['生活', '阅读'], notebook: '个人', pinned: true,
};
const composed = stringifyFrontmatter(meta, '正文第一行\n\n正文第二行');
const back = parseFrontmatter(composed);

ok('id 往返', back.meta.id === meta.id);
ok('title 往返', back.meta.title === meta.title);
ok('date 往返', back.meta.date === meta.date);
ok('updated 含时区往返', back.meta.updated === meta.updated);
ok('tags 数组往返', Array.isArray(back.meta.tags) && back.meta.tags.join() === '生活,阅读');
ok('pinned 布尔往返', back.meta.pinned === true);
ok('emoji 往返', back.meta.mood === '😊');
ok('正文往返', back.body.trim() === '正文第一行\n\n正文第二行', JSON.stringify(back.body));
ok('无 frontmatter 时原样返回', parseFrontmatter('纯正文').body === '纯正文');
ok('frontmatter 顺序稳定', composed.indexOf('id:') < composed.indexOf('title:'));

const tricky = parseFrontmatter(stringifyFrontmatter({ title: '含: 冒号 # 井号' }, 'b'));
ok('特殊字符自动加引号', tricky.meta.title === '含: 冒号 # 井号', JSON.stringify(tricky.meta.title));

/* ==========================================================================
   4. 工具函数
   ========================================================================== */
head('[4] 工具函数');

ok('countWords 纯中文', countWords('你好世界') === 4);
ok('countWords 中英混排', countWords('hello world 你好') === 4, String(countWords('hello world 你好')));
ok('countWords 忽略代码块', countWords('abc\n```\nvery long code here\n```') === 1);
ok('countWords 忽略图片语法', countWords('![](assets/a.png)') === 0, String(countWords('![](assets/a.png)')));
ok('excerpt 去除语法符号', !excerpt('## 标题\n\n**加粗**内容').includes('#'));
ok('excerpt 截断长度', excerpt('一'.repeat(300), 50).length === 50);

ok('safeFilename 去非法字符', safeFilename('a/b:c*d?e"f<g>h|i') === 'a b c d e f g h i', safeFilename('a/b:c*d?e"f<g>h|i'));
ok('safeFilename 保留中文', safeFilename('今天的标题') === '今天的标题');
ok('safeFilename 空值兜底', safeFilename('') === '未命名');
ok('safeFilename 去除首部点号', safeFilename('...hidden') === 'hidden');

/* ==========================================================================
   5. 存储抽象层
   ========================================================================== */
head('[5] 存储抽象层');

await Storage.useMemory('MyJournal');
ok('适配器类型为 memory', Storage.kind === 'memory');
ok('根目录名', Storage.rootName === 'MyJournal');
ok('自动创建标准目录', (await Storage.exists('entries')) && (await Storage.exists('assets'))
  && (await Storage.exists('trash')) && (await Storage.exists('templates')));

await Storage.writeText('entries/a.md', 'hello');
ok('写入后存在', await Storage.exists('entries/a.md'));
ok('读取内容一致', (await Storage.readText('entries/a.md')) === 'hello');

// 回归：readText 的 fallback 语义（曾用 null 同时表示「无 fallback」和「fallback 就是 null」）
ok('readText 缺文件 + 传 fallback 返回 fallback', (await Storage.readText('nope.md', null)) === null);
ok('readText 缺文件 + 传字符串 fallback', (await Storage.readText('nope.md', '默认')) === '默认');
let threw = false;
try { await Storage.readText('nope.md'); } catch { threw = true; }
ok('readText 缺文件 + 不传 fallback 抛错', threw);

const listed = await Storage.listDir('entries');
ok('listDir 返回文件条目', listed.length === 1 && listed[0].kind === 'file' && listed[0].path === 'entries/a.md');

await Storage.mkdir('deep/nested');
await Storage.writeText('deep/nested/x.md', 'x');
ok('mkdir 递归创建', await Storage.exists('deep/nested/x.md'));
ok('listFilesDeep 递归列举', (await Storage.listFilesDeep('deep')).length === 1);

await Storage.deleteFile('entries/a.md');
ok('删除后不存在', !(await Storage.exists('entries/a.md')));

/* ==========================================================================
   6. 日记库领域层
   ========================================================================== */
head('[6] 日记库领域层');

await Library.load();
ok('生成默认配置', Library.config.notebooks.length >= 1 && Library.config.goal > 0);
ok('journal.json 已落盘', (await Storage.readText('journal.json', '')).includes('notebooks'));
ok('内置模板 4 个', Library.templates.filter((t) => t.builtin).length === 4);

const e1 = await Library.create({ date: '2026-10-01', title: '第一篇', body: '你好世界，这是一篇测试日记。' });
await Library.save(e1);
ok('文件名符合约定', e1.path === 'entries/2026-10-01-第一篇.md', e1.path);

const raw1 = await Storage.readText(e1.path);
ok('落盘为可读 Markdown', raw1.startsWith('---\n') && raw1.includes('title: 第一篇'));
ok('落盘含正文', raw1.includes('你好世界，这是一篇测试日记。'));
ok('回读可被解析', parseFrontmatter(raw1).meta.title === '第一篇');

const e2 = await Library.create({ date: '2026-10-02', title: '第二篇', body: '第二天的内容', tags: ['测试'] });
await Library.save(e2);
ok('标签写入配置', Library.config.tags.includes('测试'));

await Library.reloadEntries();
ok('重新扫描条目数', Library.entries.length === 2, String(Library.entries.length));
ok('派生摘要', !!Library.entries[0].excerpt);
ok('派生字数', Library.entries.every((e) => typeof e.words === 'number'));

// 同名新建不覆盖
const dup = await Library.create({ date: '2026-10-01', title: '第一篇' });
ok('同名文件自动加序号', dup.path === 'entries/2026-10-01-第一篇-2.md', dup.path);

// 改名 → 文件重命名
e1.title = '第一篇改名';
await Library.save(e1);
ok('改名后路径更新', e1.path === 'entries/2026-10-01-第一篇改名.md', e1.path);
ok('改名后旧文件已删除', !(await Storage.exists('entries/2026-10-01-第一篇.md')));

// 置顶排序
e2.pinned = true;
await Library.save(e2);
ok('置顶排最前', Library.entries[0].title === '第二篇');

// 软删除 → 回收站 → 还原
await Library.trash(e1);
ok('删除后不在列表', !Library.entries.some((x) => x.id === e1.id));
const trashList = await Library.listTrash();
ok('回收站有 1 篇', trashList.length === 1, String(trashList.length));
ok('回收站记录删除时间', !!trashList[0].deleted);
ok('回收站文件真实存在', await Storage.exists(trashList[0].path));

const restored = await Library.restore(trashList[0]);
ok('还原后回到列表', Library.entries.some((x) => x.title === '第一篇改名'));
ok('还原后回收站清空', (await Library.listTrash()).length === 0);
ok('还原后 frontmatter 不含 deleted', !Library.compose(restored).includes('deleted:'));

// 图片引用提取
const parsedImg = Library.parseEntry('entries/t.md', '![](assets/a.png)\n![](https://x.com/b.png)');
ok('extractImages 只取本地相对路径', parsedImg.images.length === 1 && parsedImg.images[0] === 'assets/a.png',
   JSON.stringify(parsedImg.images));

// 版本历史
await Library.pushHistory(e2);
await Library.pushHistory(e2);
const hist = await Library.listHistory(e2.id);
ok('版本历史写入 2 版', hist.length === 2, String(hist.length));
ok('版本按时间倒序', hist[0].stamp > hist[1].stamp);
ok('版本有可读标签', /^\d{4}-\d{2}-\d{2} /.test(hist[0].label), hist[0].label);

// 模板
await Library.saveTemplate('我的模板', '# 模板正文');
ok('自定义模板保存', Library.templates.some((t) => t.name === '我的模板'));

// 标签统计
ok('allTags 汇总', Library.allTags().includes('测试'));
ok('countByTag 计数', Library.countByTag().get('测试') === 1);

/* ==========================================================================
   7. 全屏大日历的网格计算
   ========================================================================== */
head('[7] 大日历网格');

// 2026-10-01 是周四（2026-10-04 为周日），因此 10 月首格落在 2026-09-27（周日）
const oct = buildMonthGrid(2026, 9, [
  { date: '2026-10-01', title: '国庆', pinned: false, updated: '2026-10-01T09:00:00+08:00', words: 100 },
  { date: '2026-10-01', title: '置顶的那篇', pinned: true, updated: '2026-10-01T20:00:00+08:00', words: 200 },
  { date: '2026-10-04', title: '今天', pinned: false, updated: '2026-10-04T21:00:00+08:00', words: 300 },
]);

ok('格子数 = 周数 × 7', oct.cells.length === oct.weeks * 7, `${oct.weeks} 周 / ${oct.cells.length} 格`);
ok('周数为 5 或 6', oct.weeks === 5 || oct.weeks === 6, String(oct.weeks));
ok('首格是上一月的周日', oct.cells[0].iso === '2026-09-27' && oct.cells[0].inMonth === false, oct.cells[0].iso);
ok('第 5 格是 10 月 1 日', oct.cells[4].iso === '2026-10-01' && oct.cells[4].inMonth === true, oct.cells[4].iso);
ok('首格标记为周日', oct.cells[0].isWeekend === true);
ok('次格不是周末', oct.cells[1].isWeekend === false);

const oct1 = oct.cells.find((c) => c.iso === '2026-10-01');
ok('同一天归组两篇', oct1.entries.length === 2, String(oct1.entries.length));
ok('置顶条目排最前', oct1.entries[0].title === '置顶的那篇');
ok('非置顶按更新时间升序', oct1.entries[1].title === '国庆');

ok('本月篇数统计', oct.monthCount === 3, String(oct.monthCount));
ok('本月字数统计', oct.monthWords === 600, String(oct.monthWords));
ok('跨月格子不计入统计', oct.cells.filter((c) => !c.inMonth).every((c) => c.entries.length === 0));

ok('覆盖到月末 10-31', oct.cells.some((c) => c.iso === '2026-10-31' && c.inMonth));
ok('无日记的格子 entries 为空数组', oct.cells.every((c) => Array.isArray(c.entries)));

const empty = buildMonthGrid(2026, 9, []);
ok('空数据月统计为 0', empty.monthCount === 0 && empty.monthWords === 0);
ok('空数据仍有完整格子', empty.cells.length === empty.weeks * 7);

const now = new Date();
const cur = buildMonthGrid(now.getFullYear(), now.getMonth(), []);
const todayCell = cur.cells.find((c) => c.isToday);
ok('今天被正确标记且唯一', !!todayCell && todayCell.iso === toISODate()
  && cur.cells.filter((c) => c.isToday).length === 1);

/* ==========================================================================
   结果
   ========================================================================== */
console.log(`\n${'─'.repeat(52)}`);
if (failures.length) {
  console.log(`\x1b[31m失败 ${failures.length} 项\x1b[0m（通过 ${pass} 项）`);
  for (const f of failures) console.log(`  · ${f}`);
  process.exit(1);
}
console.log(`\x1b[32m全部通过\x1b[0m — ${pass} 项断言`);
