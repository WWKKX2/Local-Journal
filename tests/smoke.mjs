#!/usr/bin/env node
/* ==========================================================================
   smoke.mjs — 行为冒烟测试
   在 Node 里跑纯逻辑层（渲染器 / Frontmatter / 工具函数 / 存储抽象 / 日记库）
   浏览器专属部分（File System Access API、图片压缩、DOM）不在覆盖范围内。

   运行：node tests/smoke.mjs   或   npm test
   ========================================================================== */

import { render } from '../js/markdown.js';
import {
  parseFrontmatter, stringifyFrontmatter, countWords, excerpt, safeFilename, toISODate, addDays,
  parseDate, formatFullDate, weekdayCN,
} from '../js/utils.js';
import { Storage } from '../js/storage.js';
import { Library } from '../js/library.js';
import { buildMonthGrid } from '../js/bigcalendar.js';
import { bus } from '../js/store.js';
import { MOOD_SCORE, moodPoints, moodLabel, buildMoodSvg, Insights } from '../js/insights.js';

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
   8. Markdown 空格与换行（回归）
   —— 对应 issues.md「预览区空格未正确渲染」「换行需要两次回车」
   ========================================================================== */
head('[8] Markdown 空格与换行');

const br = render('第一行\n第二行');
ok('段内单次换行 → <br>', br.includes('第一行<br>第二行'), br);

const twoParas = render('第一段\n\n第二段');
ok('空行仍然分段', twoParas.includes('<p>第一段</p>') && twoParas.includes('<p>第二段</p>'));

const spaces = render('a    b');
ok('连续空格被保留', spaces.includes('a &nbsp;&nbsp;&nbsp;b'), spaces);

const indent = render('  缩进两格');
ok('行首缩进被保留', indent.includes('&nbsp;&nbsp;缩进两格'), indent);

const inlineCode = render('`a   b`');
ok('行内代码内空格不被转换', inlineCode.includes('<code>a   b</code>'), inlineCode);

const fenced = render('```\n  a   b\n```');
ok('代码块缩进与空格原样保留', fenced.includes('  a   b') && !fenced.includes('&nbsp;'), fenced);

const tableCell = render('| A |\n| --- |\n| 1 |');
ok('表格单元格不受影响', tableCell.includes('<td>1</td>'), tableCell);

ok('引用内换行 → <br>', render('> 引\n> 用').includes('<br>'));
ok('全角空格原样保留', render('你\u3000好').includes('你\u3000好'));

/* ==========================================================================
   9. 事件总线重入保护（回归）
   —— 对应 issues.md「大日历进入后无法退出 / 反复点击退出键偶发卡死」
   ========================================================================== */
head('[9] 事件总线重入保护');

// 复现大日历的故障模式：回调内部又 emit 同一事件
const RE = 'test:reentry';
let depth = 0;
let maxDepth = 0;
let calls = 0;
bus.on(RE, () => {
  depth++;
  maxDepth = Math.max(maxDepth, depth);
  calls++;
  if (calls === 1) bus.emit(RE); // 首次回调里重入，修复前会无限递归
  depth--;
});
bus.emit(RE);
ok('重入不会造成递归嵌套', maxDepth === 1, `maxDepth=${maxDepth}`);
ok('重入的那一次被忽略', calls === 1, `calls=${calls}`);

// 模拟 toggle 型循环：修复前会一路递归到栈溢出
const TOG = 'test:toggle';
let toggles = 0;
bus.on(TOG, () => {
  toggles++;
  if (toggles < 1000) bus.emit(TOG);
});
bus.emit(TOG);
ok('toggle 型自循环被截断', toggles === 1, `toggles=${toggles}`);

// 不同事件之间的环形依赖同样被截断
const P = 'test:ping';
const Q = 'test:pong';
let pings = 0;
bus.on(P, () => { pings++; bus.emit(Q); });
bus.on(Q, () => { bus.emit(P); });
bus.emit(P);
ok('跨事件环形依赖被截断', pings === 1, `pings=${pings}`);

// 正常派发仍然工作，且订阅者列表在本轮内稳定
const N = 'test:normal';
const seen = [];
const un = bus.on(N, () => { seen.push('a'); un(); });
bus.on(N, () => seen.push('b'));
bus.emit(N);
ok('本轮派发不受回调内 off 影响', seen.join(',') === 'a,b', seen.join(','));
bus.emit(N);
ok('下一轮 off 已生效', seen.join(',') === 'a,b,b', seen.join(','));

/* ==========================================================================
   10. 心情趋势数据层
   ========================================================================== */
head('[10] 心情趋势');

ok('MOOD_SCORE 覆盖 10 个心情', Object.keys(MOOD_SCORE).length === 10, String(Object.keys(MOOD_SCORE).length));
ok('心情分值都落在 1–5', Object.values(MOOD_SCORE).every((v) => v >= 1 && v <= 5));
ok('分值排序符合直觉（🤩 > 😢）', MOOD_SCORE['🤩'] > MOOD_SCORE['😢']);
ok('moodLabel 高分区', moodLabel(4.8) === '很棒');
ok('moodLabel 中分区', moodLabel(3.0) === '一般');
ok('moodLabel 低分区', moodLabel(1.3) === '很难过');

const dayOf = (n) => toISODate(addDays(new Date(), n));
Library.entries.push(
  { date: dayOf(0), mood: '🤩' },
  { date: dayOf(0), mood: '😐' },   // 同日两条 → 均值 (5+3)/2 = 4
  { date: dayOf(-1), mood: '😢' },
  { date: dayOf(-40), mood: '😄' },
  { date: dayOf(-2), mood: '' },    // 无心情 → 不计入
);

const mp30 = moodPoints(30);
ok('近 30 天聚合为 2 天', mp30.length === 2, String(mp30.length));
ok('同一天取平均分', Math.abs(mp30.find((x) => x.iso === dayOf(0)).score - 4) < 1e-9);
ok('结果按日期升序', mp30.every((x, i) => i === 0 || mp30[i - 1].iso < x.iso));
ok('无心情的日记被忽略', !mp30.some((x) => x.iso === dayOf(-2)));
ok('近 90 天纳入更早的记录', moodPoints(90).length === 3, String(moodPoints(90).length));
ok('近一年同为 3 天', moodPoints(365).length === 3);

Library.entries.push({ date: dayOf(-400), mood: '🙂' });
ok('区间外的记录被排除', moodPoints(365).length === 3, String(moodPoints(365).length));

/* ---- SVG 几何 ---- */

const pt = (back, score) => ({ iso: dayOf(-back), score, count: 1 });
const lineCount = (svg) => (svg.match(/stroke="var\(--accent\)"/g) || []).length;
const circleCount = (svg) => (svg.match(/<circle/g) || []).length;

const s2 = buildMoodSvg([pt(1, 1), pt(0, 5)], 30);
ok('SVG 含 5 条分值网格线', (s2.match(/<line/g) || []).length === 5);
ok('每个数据点一个圆', circleCount(s2) === 2, String(circleCount(s2)));
ok('相邻点连成一条折线', lineCount(s2) === 1, String(lineCount(s2)));
// 分 5 → 顶格 y=14.0；分 1 → 底格 y=172.0（PAD.t=14, PLOT_H=158）
ok('最高分贴顶部刻度', s2.includes('cy="14.0"'), s2.match(/cy="[\d.]+"/g)?.join(','));
ok('最低分贴底部刻度', s2.includes('cy="172.0"'));
ok('x 坐标随日期递增', (() => {
  const xs = [...s2.matchAll(/<circle cx="([\d.]+)"/g)].map((m) => Number(m[1]));
  return xs.length === 2 && xs[0] < xs[1];
})());

// 间隔超过阈值（30 天区间阈值为 3 天）应断开为两段，每段各 2 个点
const sGap = buildMoodSvg([pt(29, 4), pt(28, 5), pt(8, 2), pt(7, 3)], 30);
ok('跨越大空档的折线断开为两段', lineCount(sGap) === 2, String(lineCount(sGap)));
ok('断开后仍是 4 个数据点', circleCount(sGap) === 4, String(circleCount(sGap)));

// 只有一个数据点时不应画线（避免出现无意义的单点折线）
const sOne = buildMoodSvg([pt(0, 3)], 30);
ok('单点不画折线', lineCount(sOne) === 0, String(lineCount(sOne)));
ok('单点仍画圆', circleCount(sOne) === 1);

ok('SVG 带无障碍标签', s2.includes('aria-label="心情趋势折线图"'));
ok('数据点带原生提示', s2.includes('<title>'));
// 时间轴末端应是今天：曾因 addDays 对 Date 入参算错而整体偏移
{
  const now = new Date();
  ok('时间轴末端为今天', s2.includes(`>${now.getMonth() + 1}/${now.getDate()}</text>`),
    s2.match(/>\d+\/\d+<\/text>/g)?.join(' '));
}

/* ==========================================================================
   11. 启动脚本
   ========================================================================== */
head('[11] 启动脚本');

// CI 环境下 parseArgs 会强制关掉浏览器，这里先摘掉以保证断言确定性
const savedCI = process.env.CI;
delete process.env.CI;

const runMod = await import('../scripts/run.mjs');
const pa = runMod.parseArgs;

ok('默认参数', pa([]).port === 0 && pa([]).host === '127.0.0.1' && pa([]).open === true, JSON.stringify(pa([])));
ok('--port 5173', pa(['--port', '5173']).port === 5173);
ok('--port=5173', pa(['--port=5173']).port === 5173);
ok('-p 5173', pa(['-p', '5173']).port === 5173);
ok('--no-open 关掉浏览器', pa(['--no-open']).open === false);
ok('--host=0.0.0.0 允许局域网', pa(['--host=0.0.0.0']).host === '0.0.0.0');
ok('-h / --help', pa(['-h']).help === true && pa(['--help']).help === true);
ok('无法识别的参数不抛错', pa(['--whatever', 'x']).port === 0);

if (savedCI !== undefined) process.env.CI = savedCI;

// 端口探测（真实 bind，验证「被占用时往后找」这条逻辑）
const net = await import('node:net');
const freePort = await runMod.findFreePort(49600);
ok('findFreePort 返回空闲端口', freePort >= 49600, String(freePort));
ok('返回的端口确实空闲', await runMod.isPortFree(freePort));

const blocker = net.createServer();
await new Promise((res) => blocker.listen(freePort, '127.0.0.1', res));
ok('isPortFree 能识别被占用的端口', (await runMod.isPortFree(freePort)) === false);
ok('findFreePort 会跳过被占用的端口', (await runMod.findFreePort(freePort)) === freePort + 1);
await new Promise((res) => blocker.close(res));
ok('释放后端口重新可用', await runMod.isPortFree(freePort));

/* ==========================================================================
   12. 日期工具（回归）
   —— 对应「写入几篇日记后网页未响应」：addDays 对 Date 入参恒返回「今天±n」，
      于是 streak() 里 cursor = addDays(cursor, -1) 永远停在同一天 → 死循环 → 主线程卡死
   ========================================================================== */
head('[12] 日期工具');

const dOct4 = new Date(2026, 9, 4);
const dOct3 = new Date(2026, 9, 3);

ok('parseDate(Date) 保持原日期', toISODate(parseDate(dOct4)) === '2026-10-04', toISODate(parseDate(dOct4)));
ok('parseDate(Date) 返回副本', parseDate(dOct4) !== dOct4);
ok('parseDate("2026-10-01") 按本地时间零点', (() => {
  const d = parseDate('2026-10-01');
  return d.getFullYear() === 2026 && d.getMonth() === 9 && d.getDate() === 1 && d.getHours() === 0;
})());
ok('parseDate 带时区串仍可解析', toISODate(parseDate('2026-10-05T17:15:51+08:00')) === '2026-10-05');
ok('parseDate 空值回退到今天', toISODate(parseDate('')) === toISODate());

// 核心回归：addDays 必须与传入日期相关
ok('addDays(Date, -1) 退一天', toISODate(addDays(dOct4, -1)) === '2026-10-03', toISODate(addDays(dOct4, -1)));
ok('addDays(Date, -1) 随入参变化', toISODate(addDays(dOct3, -1)) === '2026-10-02', toISODate(addDays(dOct3, -1)));
ok('addDays(Date, +1) 进一天', toISODate(addDays(dOct4, 1)) === '2026-10-05', toISODate(addDays(dOct4, 1)));
ok('addDays 跨月', toISODate(addDays(new Date(2026, 9, 1), -1)) === '2026-09-30');
ok('addDays 跨年', toISODate(addDays(new Date(2026, 0, 1), -1)) === '2025-12-31');

// 性质测试：连续推进必须逐日递增。热力图（182 格）与心情趋势图的横轴都依赖这条性质，
// 旧版 addDays 忽略入参时，182 个格子会全部落到同一天。
{
  let c = new Date(2026, 0, 1);
  const seen = new Set();
  for (let i = 0; i < 400; i++) { seen.add(toISODate(c)); c = addDays(c, 1); }
  ok('addDays 连续推进 400 次得到 400 个不同日期', seen.size === 400, String(seen.size));
  ok('addDays(Date, 365) 恰好一年', toISODate(addDays(new Date(2026, 0, 1), 365)) === '2027-01-01',
    toISODate(addDays(new Date(2026, 0, 1), 365)));
}

// 星期显示：曾恒为「今天」的星期（因为 parseDate(Date) 回退成了 now）
ok('formatFullDate 星期正确（10-01 是周四）', formatFullDate('2026-10-01').includes('周四'), formatFullDate('2026-10-01'));
ok('formatFullDate 另一天也对（10-04 是周日）', formatFullDate('2026-10-04').includes('周日'), formatFullDate('2026-10-04'));
ok('weekdayCN(Date) 正确', weekdayCN(dOct4) === '周日', weekdayCN(dOct4));

// streak 必须能终止：这是本次页面卡死的直接原因
{
  const saved = Library.entries;
  // 用相对「今天」的日期而不是硬编码日期 —— 连续记录天数是从今天往回数的，
  // 写死 '2026-10-01' 这类字面量的话，隔几天再跑测试就必然失败（与实现无关）。
  Library.entries = [
    { date: dayOf(0) }, { date: dayOf(-1) },
    { date: dayOf(-2) }, { date: dayOf(-3) },
  ];
  const t0 = Date.now();
  const n = Insights.streak();
  const ms = Date.now() - t0;
  ok('streak() 能返回（不死循环）', typeof n === 'number' && ms < 200, `${n} / ${ms}ms`);
  ok('streak() 数值正确（今天起连续 4 天）', n === 4, String(n));

  // 间断应停止计数：昨天没写，连续天数只能是 1（今天）
  Library.entries = [{ date: dayOf(0) }, { date: dayOf(-2) }, { date: dayOf(-3) }];
  ok('streak() 遇到断档即停止', Insights.streak() === 1, String(Insights.streak()));

  Library.entries = saved;
}

/* ==========================================================================
   13. AI 客户端（llm.js）
   —— 全部用注入的 fetch 替身，测试本身不发任何网络请求
   ========================================================================== */
head('[13] AI 客户端');

const L = await import('../js/llm.js');

/* ---- 配置归一化 ---- */
ok('默认关闭（保住「默认零网络」）', L.normalizeConfig({}).enabled === false);
ok('Base URL 去掉尾斜杠', L.normalizeConfig({ baseURL: 'https://a.com/v1/' }).baseURL === 'https://a.com/v1');
ok('误粘的 /chat/completions 被剥掉',
  L.normalizeConfig({ baseURL: 'https://a.com/v1/chat/completions' }).baseURL === 'https://a.com/v1');
ok('temperature 上限夹到 2', L.normalizeConfig({ temperature: 9 }).temperature === 2);
ok('temperature 下限夹到 0', L.normalizeConfig({ temperature: -3 }).temperature === 0);
ok('temperature 非法值回落默认', L.normalizeConfig({ temperature: 'abc' }).temperature === L.DEFAULT_LLM.temperature);
ok('超时下限夹到 3s', L.normalizeConfig({ timeoutMs: 10 }).timeoutMs === 3000);
ok('模型名为空时回落默认', L.normalizeConfig({ model: '   ' }).model === L.DEFAULT_LLM.model);
ok('未知 provider 回落默认', L.normalizeConfig({ provider: 'nope' }).provider === L.DEFAULT_LLM.provider);

/* ---- 可用性判定 ---- */
ok('未启用 → 不可用', L.isConfigured(L.normalizeConfig({ enabled: false }), 'sk-x') === false);
ok('启用但无 Key → 不可用', L.isConfigured(L.normalizeConfig({ enabled: true, provider: 'openai' }), '') === false);
ok('启用且有 Key → 可用', L.isConfigured(L.normalizeConfig({ enabled: true, provider: 'openai' }), 'sk-x') === true);
ok('本地服务无需 Key 即可用', L.isConfigured(L.normalizeConfig({ enabled: true, provider: 'ollama' }), '') === true);
ok('maskKey 首尾保留', L.maskKey('sk-1234567890abcdef') === 'sk-1…cdef', L.maskKey('sk-1234567890abcdef'));
ok('maskKey 短串全遮挡', L.maskKey('sk-123') === '••••••');

/* ---- 输出清理 ---- */
ok('整体被围栏包裹时剥掉围栏', L.stripWrappers('```\n正文\n```') === '正文');
ok('带语言的围栏同样剥掉', L.stripWrappers('```md\n正文\n```') === '正文');
// 关键回归：日记正文里本来就有代码块时，不能把日记自己的围栏当成包裹删掉
ok('正文自带的代码块不被误删', L.stripWrappers('```js\nconst a=1;\n```') === 'const a=1;');
ok('非包裹的围栏保持原样',
  L.stripWrappers('前言\n```\ncode\n```') === '前言\n```\ncode\n```');
ok('「以下是…」开场白被删掉',
  L.stripWrappers('好的，以下是润色后的内容：\n\n今天去了书店。') === '今天去了书店。');
ok('单行「以下是…」也被删掉',
  L.stripWrappers('这是润色结果：\n\n今天去了书店。') === '今天去了书店。');

ok('标题去掉书名号与引号', L.cleanTitle('标题：「十月的第一个周末」') === '十月的第一个周末');
ok('标题去掉阿拉伯数字编号', L.cleanTitle('1. 秋日书店行。') === '秋日书店行');
ok('标题去掉中文数字编号', L.cleanTitle('一、秋日书店行') === '秋日书店行');
ok('标题去掉行尾句号', L.cleanTitle('周末去书店买书。') === '周末去书店买书');
ok('标题只取第一行', L.cleanTitle('秋日书店行\n备选二\n备选三') === '秋日书店行');
ok('标题长度被截断到 60', L.cleanTitle('一'.repeat(100)).length === 60);

/* ---- 响应解析 ---- */
ok('解析 message.content', L.extractContent({ choices: [{ message: { content: 'hi' } }] }) === 'hi');
ok('解析流式 delta.content', L.extractContent({ choices: [{ delta: { content: 'ab' } }] }) === 'ab');
ok('解析分段内容数组',
  L.extractContent({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }) === 'ab');
ok('空响应返回空串', L.extractContent({}) === '' && L.extractContent(null) === '');

/* ---- SSE 流式解析 ---- */
{
  let acc = '';
  const parser = L.createStreamParser((d) => { acc += d; });
  parser.push('data: {"choices":[{"delta":{"content":"你"}}]}\n\n');
  parser.push('data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n');
  parser.push('data: {"choices":[{"delta":{"content":"呀"}}]}\n\n');
  ok('SSE 增量按序累加', acc === '你好呀', JSON.stringify(acc));
}
{
  // 块边界不可靠是 SSE 常态：半个 JSON 落在本次 chunk 里，不该抛错
  let threw2 = false;
  const parser2 = L.createStreamParser(() => {});
  try {
    parser2.push('data: {"choi');
    parser2.push('ces":[]}\n\n');
  } catch { threw2 = true; }
  ok('跨块截断的 JSON 不抛异常', !threw2);
}

/* ---- Prompt 组装 ---- */
{
  const { messages, clipped } = L.buildMessages('polish', '今天去了书店。');
  ok('润色用 system + user 两条', messages.length === 2 && messages[0].role === 'system');
  ok('润色人设声明「只做润色」', messages[0].content.includes('只做润色'));
  ok('润色人设要求直接输出正文', messages[0].content.includes('不要解释'));
  ok('短文本不截断', clipped === false);
}
{
  const long = 'x'.repeat(L.MAX_INPUT_CHARS + 500);
  const { messages, clipped } = L.buildMessages('polish', long);
  ok('超长正文被截断', clipped === true);
  ok('截断后有明确标注', messages[1].content.includes('正文过长'));
}
{
  const { messages } = L.buildMessages('title', '正文');
  ok('拟标题人设要求只输出一个标题', messages[0].content.includes('只输出一个标题'));
}

/* ---- 请求链路（fetch 替身） ---- */
const goodCfg = L.normalizeConfig({
  enabled: true, provider: 'openai', baseURL: 'https://api.example.com/v1/',
  model: 'test-model', stream: false, timeoutMs: 5000,
});

let captured = null;
L.__setFetch(async (url, opt) => {
  captured = { url, headers: opt.headers, body: JSON.parse(opt.body) };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '润色完成' } }] }) };
});

{
  const r = await L.polish('原文', { config: goodCfg, key: 'sk-test' });
  ok('请求 URL 拼接为 /chat/completions', captured.url === 'https://api.example.com/v1/chat/completions', captured.url);
  ok('带上 Bearer 鉴权头', captured.headers.Authorization === 'Bearer sk-test');
  ok('请求体带 model', captured.body.model === 'test-model');
  ok('非流式请求 stream=false', captured.body.stream === false);
  ok('返回内容被清理后交给调用方', r.text === '润色完成', JSON.stringify(r.text));
}

{
  let deltas = [];
  L.__setFetch(async () => {
    const enc = new TextEncoder();
    const chunks = [
      'data: {"choices":[{"delta":{"content":"今"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"天"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    let i = 0;
    return {
      ok: true, status: 200,
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }) }) },
    };
  });
  const streamCfg = L.normalizeConfig({ ...goodCfg, stream: true });
  await L.polish('x', { config: streamCfg, key: 'k', onDelta: (d) => deltas.push(d) });
  ok('流式模式逐块回调增量', deltas.join('') === '今天', JSON.stringify(deltas));
}

/* ---- 错误分类 ---- */
{
  const cases = [[401, 'auth'], [403, 'auth'], [404, 'notfound'], [429, 'ratelimit'],
                 [400, 'badrequest'], [422, 'badrequest'], [500, 'server'], [503, 'server'], [418, 'unknown']];
  let allOk = true;
  let firstBad = '';
  for (const [status, kind] of cases) {
    L.__setFetch(async () => ({ ok: false, status, text: async () => 'boom' }));
    try {
      await L.chat([{ role: 'user', content: 'x' }], { config: goodCfg, key: 'k' });
      allOk = false; firstBad = `${status} 未抛错`;
    } catch (err) {
      if (err.kind !== kind) { allOk = false; firstBad = `${status} → ${err.kind}（期望 ${kind}）`; }
    }
  }
  ok('HTTP 状态码被正确归类', allOk, firstBad);
}

{
  L.__setFetch(async () => { throw new Error('Failed to fetch'); });
  let kind = '';
  try { await L.chat([{ role: 'user', content: 'x' }], { config: goodCfg, key: 'k' }); }
  catch (err) { kind = err.kind; }
  ok('网络异常归类为 network', kind === 'network', kind);
}

{
  let called = false;
  L.__setFetch(async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; });
  let threw3 = false;
  try { await L.chat([{ role: 'user', content: 'x' }], { config: L.normalizeConfig({ enabled: false }), key: '' }); }
  catch { threw3 = true; }
  ok('未配置时抛错', threw3);
  ok('未配置时不发出任何请求（默认零网络的兜底）', called === false);
}

{
  L.__setFetch(async (url, opt) => new Promise((_, rej) => {
    opt.signal.addEventListener('abort', () => rej(new Error('aborted')));
  }));
  let kind = '';
  try { await L.chat([{ role: 'user', content: 'x' }], { config: { ...goodCfg, timeoutMs: 3000 }, key: 'k' }); }
  catch (err) { kind = err.kind; }
  ok('超时归类为 timeout', kind === 'timeout', kind);
}

{
  const ctl = new AbortController();
  L.__setFetch(async (url, opt) => new Promise((_, rej) => {
    opt.signal.addEventListener('abort', () => rej(new Error('aborted')));
  }));
  setTimeout(() => ctl.abort(), 30);
  let kind = '';
  try {
    await L.chat([{ role: 'user', content: 'x' }], { config: { ...goodCfg, timeoutMs: 60000 }, key: 'k', signal: ctl.signal });
  } catch (err) { kind = err.kind; }
  ok('用户取消归类为 abort', kind === 'abort', kind);
}

/* ---- 错误文案 ---- */
{
  const kinds = ['network', 'auth', 'notfound', 'ratelimit', 'server', 'timeout', 'abort', 'badrequest', 'parse'];
  ok('每种错误都有中文提示', kinds.every((k) => L.describeError(new L.LLMError('x', { kind: k })) !== '未知错误'));
  ok('404 提示提到 Base URL', L.describeError(new L.LLMError('x', { kind: 'notfound' })).includes('Base URL'));
  ok('非 LLMError 透传原始信息', L.describeError(new Error('boom')) === 'boom');
}

/* ---- 测试连接 ---- */
{
  L.__setFetch(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '正常' } }] }) }));
  const r = await L.testConnection({ enabled: true, provider: 'openai', apiKey: 'sk-1' });
  ok('testConnection 返回耗时与样本', r.ok === true && typeof r.ms === 'number' && r.sample === '正常', JSON.stringify(r));
}

// 收尾：把替身撤掉，避免影响后续（本文件后续无网络调用，但保持干净）
L.__setFetch(null);

/* ==========================================================================
   14. 快捷键注册表（shortcuts.js）
   ========================================================================== */
head('[14] 快捷键注册表');

{
  const S = await import('../js/shortcuts.js');

  /* --- 动作表 --- */
  ok('ACTIONS 非空', Array.isArray(S.ACTIONS) && S.ACTIONS.length > 0);
  ok('每个动作都有 id/label/def', S.ACTIONS.every((a) => a.id && a.label && a.def));
  ok('动作 id 唯一', new Set(S.ACTION_IDS).size === S.ACTION_IDS.length);
  ok('包含关注的动作', ['new', 'save', 'search', 'focus', 'aiPolish'].every((id) => S.ACTION_IDS.includes(id)));
  ok('defaultBindings 覆盖全部动作', Object.keys(S.defaultBindings()).length === S.ACTIONS.length);
  ok('actionById 能取到元信息', S.actionById('new')?.label === '新建日记');
  ok('actionById 未知 id 返回 null', S.actionById('nope') === null);

  /* --- normalize：各种写法归一到同一结果 --- */
  ok('normalize Mod+N', S.normalize('Mod+N') === 'Mod+N');
  ok('normalize 小写', S.normalize('mod+n') === 'Mod+N');
  ok('normalize ⌘ 符号', S.normalize('⌘N') === 'Mod+N');
  ok('normalize 中文加号', S.normalize('⌘＋N') === 'Mod+N');
  ok('normalize Ctrl 等价 Mod', S.normalize('Ctrl+N') === 'Mod+N');
  ok('normalize cmd 别名', S.normalize('Cmd+N') === 'Mod+N');
  ok('normalize meta 别名', S.normalize('Meta+N') === 'Mod+N');
  ok('normalize 多修饰键顺序固定', S.normalize('shift+mod+p') === 'Mod+Shift+P');
  ok('normalize ⇧⌘P', S.normalize('⇧⌘P') === 'Mod+Shift+P');
  ok('normalize F11', S.normalize('f11') === 'F11');
  ok('normalize F1–F12 全部合法',
    Array.from({ length: 12 }, (_, i) => S.normalize(`f${i + 1}`)).every((v) => v));
  ok('normalize F13 不合法', S.normalize('f13') === '');
  // Esc / Tab / 方向键刻意不开放自定义（保留给基础操作），无修饰键时一律不合法
  ok('normalize Escape 不开放（保留给基础操作）', S.normalize('Escape') === '');
  ok('normalize Tab 不开放', S.normalize('Tab') === '');
  ok('normalize 方向键不开放', S.normalize('Up') === '' && S.normalize('ArrowUp') === '');
  ok('normalize Space 不开放（无修饰键）', S.normalize('Space') === '');
  ok('normalize Mod+Space 允许', S.normalize('Mod+Space') === 'Mod+Space');
  ok('normalize 裸字母不合法（避免打字冲突）', S.normalize('a') === '');
  ok('normalize 裸数字不合法', S.normalize('5') === '');
  ok('normalize 空串', S.normalize('') === '');
  ok('normalize null', S.normalize(null) === '');
  ok('normalize 只有修饰键不合法', S.normalize('Mod+Shift') === '');
  ok('normalize Alt 保留', S.normalize('alt+n') === 'Alt+N');

  /* --- format --- */
  ok('format Mac 用符号', S.format('Mod+Shift+P', true) === '⌘ ⇧ P');
  ok('format 非 Mac 用 Ctrl', S.format('Mod+Shift+P', false) === 'Ctrl + Shift + P');
  ok('format 功能键原样', S.format('F11', true) === 'F11');
  ok('format 空值返回空串', S.format('', true) === '');

  /* --- fromEvent：从键盘事件取键位 --- */
  const ev = (o) => Object.assign({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: '', code: '' }, o);
  ok('fromEvent ⌘P', S.fromEvent(ev({ metaKey: true, key: 'p', code: 'KeyP' })) === 'Mod+P');
  ok('fromEvent Ctrl+P 等价', S.fromEvent(ev({ ctrlKey: true, key: 'p', code: 'KeyP' })) === 'Mod+P');
  ok('fromEvent ⌘⇧P', S.fromEvent(ev({ metaKey: true, shiftKey: true, key: 'P', code: 'KeyP' })) === 'Mod+Shift+P');
  ok('fromEvent F11 无修饰', S.fromEvent(ev({ key: 'F11', code: 'F11' })) === 'F11');
  ok('fromEvent 裸字母返回空（含 key 与 code 兜底）',
    S.fromEvent(ev({ key: 'a', code: 'KeyA' })) === '');
  ok('fromEvent Shift+数字', S.fromEvent(ev({ metaKey: true, shiftKey: true, key: '1', code: 'Digit1' })) === 'Mod+Shift+1');
  ok('fromEvent ⌥ 保留', S.fromEvent(ev({ altKey: true, key: 'n', code: 'KeyN' })) === 'Alt+N');
  ok('fromEvent 用 code 兜底（key 为非拉丁字符时）',
    S.fromEvent(ev({ metaKey: true, key: 'Dead', code: 'KeyD' })) === 'Mod+D');
  ok('fromEvent 不可识别返回空', S.fromEvent(ev({ key: 'F13', code: 'F13' })) === '');

  /* --- normalizeBindings：容错 --- */
  const nb = S.normalizeBindings({ new: 'ctrl+n' });
  ok('normalizeBindings 归一化已有值', nb.new === 'Mod+N');
  ok('normalizeBindings 补齐缺失动作', nb.save === 'Mod+S');
  const nb2 = S.normalizeBindings({ new: 'zzz', save: null });
  ok('normalizeBindings 非法值回落默认', nb2.new === 'Mod+N' && nb2.save === 'Mod+S');
  const nb3 = S.normalizeBindings({ unknownAction: 'Mod+Q' });
  ok('normalizeBindings 丢弃未知动作', !('unknownAction' in nb3));
  ok('normalizeBindings 非对象输入返回默认',
    JSON.stringify(S.normalizeBindings(null)) === JSON.stringify(S.defaultBindings()));
  ok('normalizeBindings 键位表完整', Object.keys(S.normalizeBindings({})).length === S.ACTIONS.length);

  /* --- findConflict --- */
  const b = S.defaultBindings();
  ok('findConflict 命中已占用键位', S.findConflict(b, 'Mod+N') === 'new');
  ok('findConflict 排除自身', S.findConflict(b, 'Mod+N', 'new') === null);
  ok('findConflict 无冲突返回 null', S.findConflict(b, 'Mod+Alt+Q') === null);
  ok('findConflict 归一化后比对', S.findConflict(b, 'ctrl+n') === 'new');
  ok('findConflict 非法键位返回 null', S.findConflict(b, 'zzz') === null);

  /* --- 默认键位本身不自相冲突 --- */
  const defs = S.defaultBindings();
  const allKeys = Object.values(defs);
  ok('默认键位互不冲突', new Set(allKeys).size === allKeys.length,
    allKeys.join(','));

  /* --- cloneDefault 返回副本，改动不影响后续 --- */
  const c1 = S.cloneDefault();
  c1.new = 'Mod+Q';
  ok('cloneDefault 返回独立副本', S.defaultBindings().new === 'Mod+N');
}

/* ==========================================================================
   15. 体重记录（weight.js）
   ========================================================================== */
head('[15] 体重记录');

{
  const W = await import('../js/weight.js');
  const WC = await import('../js/weight-chart.js');
  const WS = await import('../js/weight-store.js');
  const Weight = WS.Weight;

  /* ---- 单位换算：存 kg，斤只是显示/输入单位 ---- */
  ok('65.4 kg 原样', W.toKg(65.4, 'kg') === 65.4);
  ok('130 斤 = 65 kg', W.toKg(130, 'jin') === 65);
  ok('字符串数字可转换', W.toKg('65.4', 'kg') === 65.4);
  ok('低于 20 kg 被拒绝', W.toKg(5, 'kg') === null);
  ok('高于 300 kg 被拒绝', W.toKg(999, 'kg') === null);
  ok('非数字被拒绝', W.toKg('abc', 'kg') === null);
  ok('空串被拒绝', W.toKg('', 'kg') === null);
  ok('斤的下限按 kg 判定（39 斤 ≈ 19.5 kg 被拒）', W.toKg(39, 'jin') === null);
  ok('65 kg → 130 斤', W.fromKg(65, 'jin') === 130);
  ok('fromKg 非法返回 null', W.fromKg('x', 'kg') === null);

  ok('formatWeight 去掉多余的 .0', W.formatWeight(65, 'kg') === '65');
  ok('formatWeight 保留 1 位小数', W.formatWeight(65.44, 'kg') === '65.4');
  ok('formatWithUnit kg', W.formatWithUnit(65.4, 'kg') === '65.4 kg');
  ok('formatWithUnit 斤', W.formatWithUnit(65, 'jin') === '130 斤');
  ok('formatDelta 正数带 +', W.formatDelta(1.2, 'kg') === '+1.2');
  ok('formatDelta 负数带 −', W.formatDelta(-1.2, 'kg') === '−1.2');
  ok('formatDelta 零不带符号', W.formatDelta(0, 'kg') === '0');
  ok('formatDelta null → —', W.formatDelta(null, 'kg') === '—');

  ok('normalizeUnit 认 jin', W.normalizeUnit('jin') === 'jin');
  ok('normalizeUnit 未知回落 kg', W.normalizeUnit('lb') === 'kg');
  ok('unitMeta 返回对应单位', W.unitMeta('jin').perKg === 2);

  /* ---- 记录归一化 ---- */
  const good = W.normalizeRecord({ id: 'x1', ts: '2026-10-01T08:30:00+08:00', kg: 66 });
  ok('合法记录保留 id', good.id === 'x1');
  ok('合法记录保留 kg', good.kg === 66);
  ok('ts 被规范成带偏移的 ISO', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(good.ts));
  ok('缺 id 会自动补', typeof W.normalizeRecord({ ts: '2026-10-01T08:30:00+08:00', kg: 66 }).id === 'string');
  ok('缺 kg 返回 null', W.normalizeRecord({ ts: '2026-10-01T08:30:00+08:00' }) === null);
  ok('坏时间返回 null（不静默变成今天）',
    W.normalizeRecord({ ts: 'not-a-date', kg: 66 }) === null);
  ok('缺时间返回 null', W.normalizeRecord({ kg: 66 }) === null);
  ok('超范围返回 null', W.normalizeRecord({ ts: '2026-10-01T08:30:00+08:00', kg: 999 }) === null);
  ok('非对象返回 null', W.normalizeRecord(null) === null);

  const messy = W.normalizeRecords([
    { id: 'b', ts: '2026-10-03T08:00:00+08:00', kg: 65 },
    { id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 },
    { id: 'bad', ts: 'oops', kg: 65 },
    { id: 'over', ts: '2026-10-02T08:00:00+08:00', kg: 999 },
  ]);
  ok('批量归一化丢弃非法项', messy.length === 2);
  ok('批量归一化按时间升序', messy[0].id === 'a' && messy[1].id === 'b');
  ok('非数组返回空数组', W.normalizeRecords('nope').length === 0);

  ok('parseWeightFile 空输入返回默认',
    JSON.stringify(WS.parseWeightFile(null)) === JSON.stringify(WS.DEFAULT_WEIGHT));
  ok('parseWeightFile 坏 JSON 返回默认',
    WS.parseWeightFile('{oops').records.length === 0);
  ok('parseWeightFile 保留单位',
    WS.parseWeightFile(JSON.stringify({ unit: 'jin', records: [] })).unit === 'jin');
  ok('parseWeightFile 归一化记录',
    WS.parseWeightFile(JSON.stringify({ records: [{ ts: 'bad', kg: 60 }] })).records.length === 0);

  /* ---- 插入 / 删除不修改原数组 ---- */
  const base = W.normalizeRecords([{ id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 }]);
  const ins = W.insertRecord(base, { id: 'b', ts: '2026-09-30T08:00:00+08:00', kg: 67 });
  ok('insertRecord 保持升序', ins[0].id === 'b' && ins[1].id === 'a');
  ok('insertRecord 不修改原数组', base.length === 1);
  const del = W.removeRecord(ins, 'a');
  ok('removeRecord 删掉指定项', del.length === 1 && del[0].id === 'b');
  ok('removeRecord 不修改原数组', ins.length === 2);

  /* ---- 区间筛选 ---- */
  const now = new Date(2026, 9, 17, 12, 0, 0);   // 2026-10-17 12:00 本地
  const series = W.normalizeRecords([
    { id: 'old', ts: '2026-08-01T08:00:00', kg: 70 },
    { id: 'recent', ts: '2026-10-10T08:00:00', kg: 66 },
    { id: 'today', ts: '2026-10-17T07:00:00', kg: 65 },
  ]);
  ok('days=null 返回全部', W.seriesInRange(series, null, now).length === 3);
  ok('days=30 只留近期', W.seriesInRange(series, 30, now).length === 2);
  ok('days=30 结果升序',
    W.seriesInRange(series, 30, now).map((r) => r.id).join(',') === 'recent,today');
  ok('区间包含今天（当天 0 点起算）',
    W.seriesInRange(series, 1, now).some((r) => r.id === 'today'));
  ok('区间不含昨天以前的（days=1）',
    W.seriesInRange(series, 1, now).length === 1);

  /* ---- 统计 ---- */
  const emptySt = W.statsOf([]);
  ok('空统计 count 为 0', emptySt.count === 0);
  ok('空统计 current 为 null', emptySt.current === null);
  const oneSt = W.statsOf([{ id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 }]);
  ok('单条：较上次为 null', oneSt.lastDelta === null);
  ok('单条：累计变化为 0', oneSt.totalDelta === 0);
  ok('单条：min=max=avg', oneSt.min === 66 && oneSt.max === 66 && oneSt.avg === 66);
  const multiSt = W.statsOf(W.normalizeRecords([
    { id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 },
    { id: 'b', ts: '2026-10-05T08:00:00+08:00', kg: 67 },
    { id: 'c', ts: '2026-10-10T08:00:00+08:00', kg: 65 },
  ]));
  ok('多条：当前为最后一条', multiSt.current === 65);
  ok('多条：较上次 = -2', multiSt.lastDelta === -2);
  ok('多条：累计 = -1', multiSt.totalDelta === -1);
  ok('多条：最高 67 / 最低 65', multiSt.max === 67 && multiSt.min === 65);
  ok('多条：平均 66', Math.abs(multiSt.avg - 66) < 1e-9);

  /* ---- 图表 ---- */
  ok('空数据不生成 SVG', WC.buildWeightSvg([], {}) === '');
  const svg1 = WC.buildWeightSvg([{ id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 }], {});
  ok('单点也画出圆点', svg1.includes('<circle'));
  ok('单点不画折线（至少两点才连线）', !svg1.includes('<path'));
  ok('SVG 含 viewBox', svg1.includes('viewBox="0 0 640 220"'));
  const svg2 = WC.buildWeightSvg(W.normalizeRecords([
    { id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 },
    { id: 'b', ts: '2026-10-10T08:00:00+08:00', kg: 65 },
  ]), { unit: 'kg', days: null });
  ok('两点画折线', svg2.includes('<path'));
  ok('每个点都有 title 提示', (svg2.match(/<title>/g) || []).length === 2);
  ok('x 轴 5 个刻度', (svg2.match(/text-anchor="(start|middle|end)"/g) || []).length >= 5);
  ok('SVG 不含 NaN/undefined', !/NaN|undefined/.test(svg2));
  const svgJin = WC.buildWeightSvg(W.normalizeRecords([
    { id: 'a', ts: '2026-10-01T08:00:00+08:00', kg: 66 },
    { id: 'b', ts: '2026-10-10T08:00:00+08:00', kg: 65 },
  ]), { unit: 'jin' });
  ok('斤单位下提示文案用斤', svgJin.includes('斤'));
  ok('斤单位下不含 kg', !svgJin.includes('kg'));

  /* ---- 存储往返（复用本文件已初始化的内存存储） ---- */
  await Weight.load();
  ok('无文件时初始为空', Weight.records.length === 0);

  const r1 = await Weight.add({ value: 65.4, unit: 'kg', ts: '2026-10-01T08:00' });
  ok('新增成功', r1.ok === true && r1.record.kg === 65.4);
  const r2 = await Weight.add({ value: 130, unit: 'jin', ts: '2026-10-05T08:00' });
  ok('按斤录入会换算成 kg', r2.ok === true && r2.record.kg === 65);
  ok('新增后记录数正确', Weight.records.length === 2);
  ok('新增后按时间升序', Weight.records[0].kg === 65.4);
  ok('记住最后使用的单位', Weight.unit === 'jin');

  const badAdd = await Weight.add({ value: 999, unit: 'kg' });
  ok('非法数值不写入', badAdd.ok === false && badAdd.reason === 'value');
  const badTime = await Weight.add({ value: 65, unit: 'kg', ts: 'nope' });
  ok('非法时间不写入', badTime.ok === false && badTime.reason === 'time');
  ok('失败的新增不改动记录', Weight.records.length === 2);

  // 重新从存储读取，验证真的落盘了
  await Weight.load();
  ok('重新加载后数据仍在', Weight.records.length === 2);
  ok('重新加载后单位仍在', Weight.unit === 'jin');
  ok('重新加载后数值未变', Weight.records[0].kg === 65.4);

  const target = Weight.records[0].id;
  await Weight.remove(target);
  ok('删除后记录减少', Weight.records.length === 1);
  await Weight.load();
  ok('删除已落盘', Weight.records.length === 1);

  await Weight.clear();
  ok('clear 清空记录', Weight.records.length === 0);
  await Weight.load();
  ok('clear 已落盘', Weight.records.length === 0);

  ok('体重文件路径常量正确', W.WEIGHT_FILE === 'weight.json');

  /* ---- 身高与 BMI ---- */
  ok('toHeightCm 接受 170', W.toHeightCm(170) === 170);
  ok('toHeightCm 取整', W.toHeightCm(170.4) === 170);
  ok('toHeightCm 接受字符串', W.toHeightCm('170') === 170);
  ok('toHeightCm 拒绝过矮（99）', W.toHeightCm(99) === null);
  ok('toHeightCm 拒绝过高（251）', W.toHeightCm(251) === null);
  ok('toHeightCm 空串 → null', W.toHeightCm('') === null);
  ok('toHeightCm null → null', W.toHeightCm(null) === null);
  ok('toHeightCm 非数字 → null', W.toHeightCm('abc') === null);

  ok('bmiOf(66.2, 170) ≈ 22.9', W.bmiOf(66.2, 170) === 22.9);
  ok('bmiOf(50, 160) ≈ 19.5', W.bmiOf(50, 160) === 19.5);
  ok('bmiOf 缺身高 → null', W.bmiOf(66.2, null) === null);
  ok('bmiOf 缺体重 → null', W.bmiOf(null, 170) === null);
  ok('bmiOf 零身高 → null', W.bmiOf(66.2, 0) === null);

  /* 中国标准：<18.5 偏瘦 / 18.5–23.9 正常 / 24–27.9 超重 / ≥28 肥胖 */
  ok('BMI 18.4 偏瘦', W.bmiCategory(18.4).id === 'thin');
  ok('BMI 18.5 正常（含下界）', W.bmiCategory(18.5).id === 'normal');
  ok('BMI 23.9 正常', W.bmiCategory(23.9).id === 'normal');
  ok('BMI 24 超重（含下界）', W.bmiCategory(24).id === 'over');
  ok('BMI 27.9 超重', W.bmiCategory(27.9).id === 'over');
  ok('BMI 28 肥胖', W.bmiCategory(28).id === 'obese');
  ok('bmiCategory(null) → null', W.bmiCategory(null) === null);
  ok('BMI 分级共四档', W.BMI_LEVELS.length === 4);
  ok('每档都有中文标签',
    W.BMI_LEVELS.every((l) => typeof l.label === 'string' && l.label.length > 0));

  /* ---- 周 / 月聚合 ---- */
  ok('normalizeAgg 认 week', W.normalizeAgg('week') === 'week');
  ok('normalizeAgg 认 month', W.normalizeAgg('month') === 'month');
  ok('normalizeAgg 未知回落 raw', W.normalizeAgg('day') === 'raw');

  // 2026-10-17 是周六，所在周的周一是 10-12
  {
    const ws = W.weekStart(new Date(2026, 9, 17, 15, 0));
    ok('weekStart 2026-10-17（周六）→ 10-12 周一',
      ws.getFullYear() === 2026 && ws.getMonth() === 9 && ws.getDate() === 12);
    ok('weekStart 时间归零', ws.getHours() === 0 && ws.getMinutes() === 0);
    const wsSun = W.weekStart(new Date(2026, 9, 18, 9, 0));
    ok('weekStart 周日归到同一个周一', wsSun.getDate() === 12);
    const wsMon = W.weekStart(new Date(2026, 9, 12, 9, 0));
    ok('weekStart 周一归到自己', wsMon.getDate() === 12);
    ok('weekStart 非法时间 → null', W.weekStart('nope') === null);
  }
  {
    const ms = W.monthStart(new Date(2026, 9, 17, 15, 0));
    ok('monthStart 归到 1 号', ms.getMonth() === 9 && ms.getDate() === 1);
    ok('monthStart 时间归零', ms.getHours() === 0);
    ok('monthStart 非法时间 → null', W.monthStart('nope') === null);
  }

  const aggRecs = W.normalizeRecords([
    { id: 'a', ts: '2026-10-12T07:00:00', kg: 66 },
    { id: 'b', ts: '2026-10-14T07:00:00', kg: 65 },
    { id: 'c', ts: '2026-10-15T07:00:00', kg: 64 },
    { id: 'd', ts: '2026-10-20T07:00:00', kg: 63 },
  ]);

  ok('raw 模式原样返回（升序）',
    W.aggregatePoints(aggRecs, 'raw').map((r) => r.id).join(',') === 'a,b,c,d');

  const weekly = W.aggregatePoints(aggRecs, 'week');
  ok('周均：两周两个点', weekly.length === 2);
  ok('周均：第一周平均 (66+65+64)/3 = 65', weekly[0].kg === 65);
  ok('周均：第一周计数 3', weekly[0].count === 3);
  ok('周均：第二周平均 63', weekly[1].kg === 63);
  ok('周均：按周期起点升序',
    weekly[0].ts < weekly[1].ts);
  ok('周均：点的 ts 是周一 00:00', weekly[0].ts.includes('T00:00:00'));

  const monthly = W.aggregatePoints(aggRecs, 'month');
  ok('月均：同月合成一个点', monthly.length === 1);
  ok('月均：平均 (66+65+64+63)/4 = 64.5', monthly[0].kg === 64.5);
  ok('月均：计数 4', monthly[0].count === 4);

  ok('aggregatePoints 空输入 → 空数组', W.aggregatePoints([], 'week').length === 0);
  ok('aggregatePoints 非数组 → 空数组', W.aggregatePoints(null, 'month').length === 0);

  ok('periodLabel 周', W.periodLabel('2026-10-12T00:00:00', 'week') === '10月12日当周');
  ok('periodLabel 月', W.periodLabel('2026-10-01T00:00:00', 'month') === '2026年10月');
  ok('periodLabel 按次', W.periodLabel('2026-10-12T00:00:00', 'raw') === '10月12日');

  /* ---- 聚合后的图表 ---- */
  const aggSvg = WC.buildWeightSvg(weekly, { unit: 'kg', days: null, agg: 'week' });
  ok('聚合图仍画出折线', aggSvg.includes('<path'));
  ok('聚合图提示含「当周」', aggSvg.includes('当周'));
  ok('聚合图提示含「平均」', aggSvg.includes('平均'));
  ok('聚合图提示含次数', aggSvg.includes('3 次'));
  ok('聚合图不含 NaN', !/NaN|undefined/.test(aggSvg));
  {
    // 区间从周中开始：聚合点（周一）落在区间之前，x 应被夹到绘图区内
    const clamped = WC.buildWeightSvg(weekly, {
      unit: 'kg', days: 7, now: new Date(2026, 9, 17, 12), agg: 'week',
    });
    const xs = [...clamped.matchAll(/<circle cx="(-?[\d.]+)"/g)].map((m) => Number(m[1]));
    ok('越界的聚合点被夹进绘图区', xs.every((x) => x >= 44 && x <= 624),
      `x=${xs.join(',')}`);
  }

  /* ---- 身高的存储往返 ---- */
  await Weight.clear();
  ok('clear 后没有身高', Weight.heightCm === null);
  await Weight.setHeight(170);
  ok('setHeight 生效', Weight.heightCm === 170);
  await Weight.load();
  ok('身高已落盘', Weight.heightCm === 170);

  await Weight.add({ value: 66.2, unit: 'kg', ts: '2026-10-17T07:00' });
  ok('Weight.bmi 用最后一条记录算', Weight.bmi === 22.9);
  await Weight.setHeight(null);
  ok('setHeight(null) 清除身高', Weight.heightCm === null);
  ok('没有身高时 bmi 为 null', Weight.bmi === null);
  await Weight.clear();
  ok('clear 同时清掉身高', Weight.heightCm === null);

  ok('parseWeightFile 保留身高',
    WS.parseWeightFile(JSON.stringify({ heightCm: 175, records: [] })).heightCm === 175);
  ok('parseWeightFile 丢弃非法身高',
    WS.parseWeightFile(JSON.stringify({ heightCm: 40, records: [] })).heightCm === null);
  ok('默认数据不含身高', WS.DEFAULT_WEIGHT.heightCm === null);

  /* ---- 区间键 / 指标 ---- */
  ok('rangeDays("30") = 30', W.rangeDays('30') === 30);
  ok('rangeDays("all") = null', W.rangeDays('all') === null);
  ok('rangeDays 未知回落 30', W.rangeDays('x') === 30);
  ok('normalizeRangeKey 保留 all', W.normalizeRangeKey('all') === 'all');
  ok('normalizeMetric 认 bmi', W.normalizeMetric('bmi') === 'bmi');
  ok('normalizeMetric 未知回落 weight', W.normalizeMetric('xx') === 'weight');
  ok('METRICS 有体重与 BMI 两项', W.METRICS.length === 2);

  /* ---- 身高历史 ---- */
  const hist = W.normalizeHeightHistory([
    { ts: '2026-09-01T08:00:00', cm: 170 },
    { ts: '2026-10-01T08:00:00', cm: 172 },
    { ts: 'bad', cm: 180 },
    { ts: '2026-09-15T08:00:00', cm: 30 },
  ]);
  ok('身高历史丢弃非法项', hist.length === 2);
  ok('身高历史按时间升序', hist[0].cm === 170 && hist[1].cm === 172);
  ok('heightAt 取当时生效的身高', W.heightAt('2026-09-20T08:00:00', hist) === 170);
  ok('heightAt 取最新一条', W.heightAt('2026-10-10T08:00:00', hist) === 172);
  ok('heightAt 早于第一条用最早那条', W.heightAt('2026-08-01T08:00:00', hist) === 170);
  ok('heightAt 空历史回落 fallback', W.heightAt('2026-10-10T08:00:00', [], 175) === 175);
  ok('heightAt 非法时间回落 fallback', W.heightAt('nope', hist, 180) === 180);

  const bmiRecs = W.normalizeRecords([
    { id: 'a', ts: '2026-09-20T08:00:00', kg: 70 },   // 当时身高 170 → 24.2
    { id: 'b', ts: '2026-10-10T08:00:00', kg: 70 },   // 当时身高 172 → 23.7
  ]);
  const bser = W.bmiSeries(bmiRecs, hist);
  ok('bmiSeries 按**当时**身高换算（170 → 24.2）', bser[0].bmi === 24.2, String(bser[0]?.bmi));
  ok('bmiSeries 用后来的身高（172 → 23.7）', bser[1].bmi === 23.7, String(bser[1]?.bmi));
  ok('bmiSeries 缺身高返回空', W.bmiSeries(bmiRecs, [], null).length === 0);
  ok('bmiSeries 保留时间顺序', bser[0].ts < bser[1].ts);

  /* ---- 目标完成度 ---- */
  const gp = W.goalProgress(70, 66, 62);
  ok('减重目标完成 50%', gp.percent === 50);
  ok('减重方向 down', gp.direction === 'down');
  ok('还差 4 kg', gp.remainingKg === 4);
  ok('未达成', gp.reached === false);
  const gp2 = W.goalProgress(70, 62, 62);
  ok('到达目标 → 100% 且 reached', gp2.percent === 100 && gp2.reached === true);
  ok('超过目标夹到 100%', W.goalProgress(70, 60, 62).percent === 100);
  const gp4 = W.goalProgress(60, 65, 70);
  ok('增重目标方向 up', gp4.direction === 'up');
  ok('增重目标完成 50%', gp4.percent === 50);
  ok('起点即目标且已到位 → 100%', W.goalProgress(65, 65, 65).percent === 100);
  ok('起点即目标但没到位 → 0%', W.goalProgress(65, 70, 65).percent === 0);
  ok('goalProgress 非法返回 null', W.goalProgress(null, 65, 60) === null);

  /* ---- 视图偏好 ---- */
  const nv = W.normalizeView({ range: 'all', agg: 'week', metric: 'bmi' });
  ok('normalizeView 保留合法值', nv.range === 'all' && nv.agg === 'week' && nv.metric === 'bmi');
  const nv2 = W.normalizeView(null);
  ok('normalizeView 给出默认值', nv2.range === '30' && nv2.agg === 'raw' && nv2.metric === 'weight');
  ok('parseWeightFile 保留视图偏好',
    WS.parseWeightFile(JSON.stringify({ view: { range: '365', agg: 'month', metric: 'bmi' } })).view.agg === 'month');
  ok('parseWeightFile 丢弃非法视图值',
    WS.parseWeightFile(JSON.stringify({ view: { range: 'x', agg: 'y', metric: 'z' } })).view.range === '30');

  /* ---- 按 bmi 字段聚合 ---- */
  const bmiAgg = W.aggregatePoints([
    { ts: '2026-10-12T07:00:00', bmi: 23 },
    { ts: '2026-10-13T07:00:00', bmi: 24 },
  ], 'week', 'bmi');
  ok('按 bmi 字段求均值', bmiAgg[0].bmi === 23.5);
  ok('bmi 聚合计数正确', bmiAgg[0].count === 2);
  ok('bmi 聚合结果不带 kg', bmiAgg[0].kg === undefined);

  const bmiSvg = WC.buildWeightSvg(
    [{ ts: '2026-10-12T07:00:00', bmi: 23 }, { ts: '2026-10-13T07:00:00', bmi: 24 }],
    {
      getValue: (p) => p.bmi,
      axisText: (v) => v.toFixed(1),
      tipText: (v) => `BMI ${v.toFixed(1)}`,
      ariaLabel: 'BMI 变化折线图',
    },
  );
  ok('BMI 图写入 aria-label', bmiSvg.includes('aria-label="BMI 变化折线图"'));
  ok('BMI 图提示用 BMI 文案', bmiSvg.includes('BMI 23.0'));
  ok('BMI 图不含 kg', !bmiSvg.includes('kg'));
  ok('statsOf 支持 bmi 字段',
    W.statsOf([
      { ts: '2026-10-12T07:00:00', bmi: 23 },
      { ts: '2026-10-13T07:00:00', bmi: 25 },
    ], 'bmi').current === 25);

  /* ---- 目标 / 视图 / 去重的存储往返 ---- */
  await Weight.clear();
  await Weight.add({ value: 70, unit: 'kg', ts: '2026-10-01T08:00' });

  const g1 = await Weight.setGoal(65, 'kg');
  ok('setGoal 返回 kg', g1 === 65);
  ok('目标已保存', Weight.goalKg === 65);
  ok('起点快照为设定时的体重', Weight.data.goalStartKg === 70);
  ok('setGoal 非法值返回 undefined', (await Weight.setGoal(999, 'kg')) === undefined);
  ok('非法目标不覆盖原目标', Weight.goalKg === 65);
  await Weight.setGoal(null);
  ok('setGoal(null) 清除目标', Weight.goalKg === null);
  ok('清除目标时起点也清掉', Weight.data.goalStartKg === null);

  await Weight.setView({ range: 'all', agg: 'week', metric: 'bmi' });
  await Weight.load();
  ok('视图偏好已落盘',
    Weight.view.range === 'all' && Weight.view.agg === 'week' && Weight.view.metric === 'bmi');

  /* 同一分钟去重 */
  await Weight.clear();
  const d1 = await Weight.add({ value: 70, unit: 'kg', ts: '2026-10-01T08:00' });
  const d2 = await Weight.add({ value: 71, unit: 'kg', ts: '2026-10-01T08:00' });
  ok('同一分钟第二条标记为覆盖', d2.replaced === true);
  ok('同一分钟不新增记录', Weight.records.length === 1);
  ok('覆盖后数值更新', Weight.records[0].kg === 71);
  ok('覆盖保留原 id', Weight.records[0].id === d1.record.id);
  const d3 = await Weight.add({ value: 72, unit: 'kg', ts: '2026-10-01T08:01' });
  ok('不同分钟正常新增', d3.replaced === false && Weight.records.length === 2);
  await Weight.clear();

  /* 身高历史写入 */
  await Weight.setHeight(170);
  ok('setHeight 写入历史', Weight.heightHistory.length === 1);
  await Weight.setHeight(170);
  ok('身高没变不重复记历史', Weight.heightHistory.length === 1);
  await Weight.setHeight(172);
  ok('身高变化追加历史', Weight.heightHistory.length === 2);
  await Weight.setHeight(null);
  ok('清除身高同时清空历史', Weight.heightHistory.length === 0);
  await Weight.clear();
}

/* ==========================================================================
   16. 光标处格式探测（markdown.js 的 detectFormats）
   工具栏按钮的「当前生效」高亮依赖它，纯函数，覆盖边界即可。
   ========================================================================== */
head('[16] 光标格式探测');

{
  const { detectFormats } = await import('../js/markdown.js');
  /** 把结果压成可读字符串，便于断言 */
  const on = (t, s, e) => Object.entries(detectFormats(t, s, e))
    .filter(([, v]) => v).map(([k]) => k).sort().join(',');

  ok('光标在加粗里 → bold', on('**加粗**', 2, 4) === 'bold');
  ok('光标在行首 → 不算加粗', on('**加粗**', 0, 0) === '');
  ok('光标在闭合标记之后 → 不算加粗', on('普通 **加粗** 文字', 13, 13) === '');
  ok('句中加粗也能识别', on('普通 **加粗** 文字', 5, 7) === 'bold');
  ok('斜体不会被当成加粗', on('*斜体*', 1, 3) === 'italic');
  ok('加粗不会被当成斜体', on('**加粗**', 2, 4) === 'bold');
  ok('删除线', on('~~删~~', 2, 3) === 'strike');
  ok('行内代码', on('`code`', 2, 3) === 'code');
  ok('引用行', on('> 引用', 2, 4) === 'quote');
  ok('无序列表', on('- 列表', 2, 4) === 'ul');
  ok('有序列表', on('1. 有序', 3, 5) === 'ol');
  ok('未完成任务', on('- [ ] 任务', 6, 8) === 'task');
  ok('已完成任务', on('- [x] 完成', 6, 8) === 'task');
  ok('任务列表不重复算成无序列表', on('- [ ] 任务', 6, 8) === 'task');
  ok('列表里的斜体同时报 italic 与 ul', on('- *斜体列表*', 4, 6) === 'italic,ul');
  ok('转义的星号不算斜体', on('\\*不是斜体\\*', 2, 4) === '');
  ok('空文本不报错', on('', 0, 0) === '');
  ok('第二行的加粗能识别', on('**a**\n**b**', 8, 9) === 'bold');
  ok('第二行行首不算加粗', on('**a**\n**b**', 6, 6) === '');
  ok('跨行选区按第一行判断', on('**a**\nplain', 2, 9) === 'bold');

  const r = detectFormats('**a**', 2, 4);
  ok('返回八个格式字段',
    ['bold', 'italic', 'strike', 'code', 'quote', 'ul', 'ol', 'task']
      .every((k) => typeof r[k] === 'boolean'));
  ok('越界下标被夹住', on('**a**', -9, 999) === '');
  ok('null 文本不抛错', on(null, 0, 0) === '');
}

/* ==========================================================================
   17. 动效引擎纯函数与强调色（fx.js / store.js）
   ========================================================================== */
head('[17] 动效引擎纯函数与强调色');

{
  const { tiltFor, TILT_MAX, countUp, MAGNET } = await import('../js/fx.js');
  const { ACCENTS, normalizeAccent, state } = await import('../js/store.js');

  const c = tiltFor(0.5, 0.5, 'hero');
  ok('指针在中心不倾斜', c.rx === 0 && c.ry === 0);

  const tl = tiltFor(0, 0, 'hero');
  ok('左上角倾斜到上限（rx+ / ry-）',
    Math.abs(tl.rx - TILT_MAX.hero) < 1e-9 && Math.abs(tl.ry + TILT_MAX.hero) < 1e-9,
    JSON.stringify(tl));
  const br = tiltFor(1, 1, 'hero');
  ok('右下角倾斜方向相反',
    Math.abs(br.rx + TILT_MAX.hero) < 1e-9 && Math.abs(br.ry - TILT_MAX.hero) < 1e-9);

  ok('越界坐标先夹取再计算',
    JSON.stringify(tiltFor(-3, 4, 'card')) === JSON.stringify(tiltFor(0, 1, 'card')));
  ok('未知档位回落 card', tiltFor(1, 1, 'xxx').ry === TILT_MAX.card);
  ok('列表条目档位更克制（5.5°）', TILT_MAX.soft === 5.5 && tiltFor(1, 0.5, 'soft').ry === 5.5);
  ok('写意档：欢迎卡 16° / 回顾卡 11°', TILT_MAX.hero === 16 && TILT_MAX.card === 11);
  ok('档位保持层级差 hero > card > soft',
    TILT_MAX.hero > TILT_MAX.card && TILT_MAX.card > TILT_MAX.soft);
  ok('磁吸参数（半径 140 / 最大位移 8）', MAGNET.radius === 140 && MAGNET.pull === 8);

  const fake = { textContent: '' };
  countUp(fake, 42, 0);
  ok('countUp 时长为 0 直接落定', fake.textContent === '42');
  countUp(fake, 0);
  ok('countUp 目标 0 直接落定', fake.textContent === '0');
  let cuThrew = false;
  try { countUp(null, 5); } catch { cuThrew = true; }
  ok('countUp 空节点不抛错', !cuThrew);

  ok('强调色共三套', ACCENTS.length === 3 && ACCENTS.map((a) => a.id).join(',') === 'teal,amber,navy');
  ok('合法强调色原样通过', normalizeAccent('amber') === 'amber' && normalizeAccent('navy') === 'navy');
  ok('非法 / 缺省强调色回落黛青', normalizeAccent('pink') === 'teal' && normalizeAccent(undefined) === 'teal');
  ok('默认强调色为黛青', state.accent === 'teal');
}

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
