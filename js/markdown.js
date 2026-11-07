/* ==========================================================================
   markdown.js — 自研精简 Markdown 渲染器 + 工具栏语法插入
   支持：H1–H6 / 加粗 / 斜体 / 删除线 / 行内代码 / 代码块（含轻量高亮）/
        引用 / 分割线 / 有序·无序·任务列表（可嵌套）/ 链接 / 图片 / 表格 /
        [[双向链接]]
   安全：先整体 HTML 转义，再插入自有标签，从根上杜绝 XSS
   ========================================================================== */

import { escapeHtml } from './utils.js';

/* ========================= 内联 ========================= */

/** 只拦截危险协议，放行相对路径（assets/xxx.png）、锚点、http(s) 等 */
function safeUrl(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^data:/i.test(u)) return /^data:image\//i.test(u);
  return !/^(javascript|vbscript|file|blob)\s*:/i.test(u);
}

const PUA = (i) => String.fromCharCode(0xe000 + i);
const PUA_RE = /[\uE000-\uF8FF]/g;

/**
 * 行内阶段：把「纯文本」中的空格与换行转换为 HTML 可保留的形式。
 * 为什么需要这一步：HTML 默认把连续空格与换行折叠成单个空格，
 * 于是「预览区空格丢失」和「段内换行不生效」都出在这里。
 * 处理方式与成熟渲染器（marked / markdown-it + GFM）一致：
 *   - 单个换行 → <br>（GFM 软换行；否则必须空一行才换行）
 *   - 行首缩进、行内连续的第 2 个及以后的空格 → &nbsp; 保留宽度
 *   - 制表符按 4 空格计
 * 只作用于普通文本；行内代码 / 代码块 / 表格分隔等内容不在此处理。
 */
const SP_MARK = '\u0001';

function preserveSpaces(text) {
  return String(text)
    .replace(/\t/g, '    ')
    .split('\n')
    .map((line) => {
      const stripped = line.replace(/[ ]+$/, '');
      // 行首缩进：全部转为占位符，保证缩进在 HTML 中可见
      const leading = stripped.match(/^ +/)?.[0].length || 0;
      let rest = stripped.slice(leading);
      // 行内第 2 个及以后的连续空格 → 占位符（保留第 1 个普通空格以便正常断行）
      rest = rest.replace(/ {2,}/g, (m) => ' ' + SP_MARK.repeat(m.length - 1));
      return SP_MARK.repeat(leading) + rest;
    })
    .join('\n');
}

function inline(text) {
  const stash = [];
  const keep = (html) => { stash.push(html); return PUA(stash.length - 1); };

  let s = escapeHtml(text);

  // 行内代码最先抽出并暂存：其内部空格、星号、下划线都必须原样保留
  s = s.replace(/(`+)([\s\S]*?)\1/g, (m, tick, code) => keep(`<code>${code.trim()}</code>`));

  // 空格 / 换行保护（此时代码已被暂存，不会误伤）
  s = preserveSpaces(s);
  s = s.replace(/\n/g, keep('<br>'));
  s = s.replace(new RegExp(SP_MARK, 'g'), '&nbsp;');

  // 图片
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, src) =>
    safeUrl(src) ? `<img src="${src}" alt="${alt}" loading="lazy" decoding="async">` : m);

  // 链接
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, txt, href) => {
    if (!safeUrl(href)) return m;
    const ext = /^https?:/i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${href}"${ext}>${txt}</a>`;
  });

  // 双向链接
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, target, label) =>
    `<a class="wikilink" data-wikilink="${target.trim()}">${(label || target).trim()}</a>`);

  // 删除线
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 加粗
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');

  // 斜体
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^_\w])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');

  // 还原行内代码
  s = s.replace(PUA_RE, (ch) => stash[ch.charCodeAt(0) - 0xe000] ?? ch);
  return s;
}

/* ========================= 语法高亮（极简） ========================= */

const KW = {
  js: 'const let var function return if else for while do break continue new class extends import from export default async await try catch finally throw typeof instanceof in of delete void yield static get set super this null undefined true false',
  ts: 'const let var function return if else for while do break continue new class extends implements interface type enum import from export default async await try catch finally throw typeof instanceof in of delete void yield static get set super this null undefined true false public private protected readonly as any string number boolean',
  py: 'def return if elif else for while break continue import from as class try except finally raise with lambda pass None True False and or not in is global nonlocal yield async await del assert',
  css: 'important media supports keyframes import',
  json: 'true false null',
  html: '',
  md: '',
};

function highlight(code, lang) {
  const l = (lang || '').toLowerCase();
  const key = KW[l] !== undefined ? l : (KW[l.slice(0, 2)] !== undefined ? l.slice(0, 2) : 'js');
  const isCss = key === 'css';
  const isPy = key === 'py';

  let s = escapeHtml(code);
  const stash = [];
  const keep = (html) => { stash.push(html); return PUA(stash.length - 1); };

  // 注释
  if (isCss) {
    s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => keep(`<span class="hl-com">${m}</span>`));
  } else if (isPy) {
    s = s.replace(/#[^\n]*/g, (m) => keep(`<span class="hl-com">${m}</span>`));
  } else {
    s = s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => keep(`<span class="hl-com">${m}</span>`));
  }

  // 字符串
  s = s.replace(/(&quot;(?:\\.|[^&\\])*?&quot;|&#39;(?:\\.|[^&\\])*?&#39;|`[^`]*`)/g,
    (m) => keep(`<span class="hl-str">${m}</span>`));

  // 关键词 / 数字 / 函数名（单遍扫描，避免污染已插入的标签）
  const kws = (KW[key] || '').split(/\s+/).filter(Boolean);
  const kwRe = kws.length ? new RegExp(`\\b(?:${kws.join('|')})\\b`) : null;
  s = s.replace(/\b0x[\da-fA-F]+\b|\b\d+\.?\d*\b|\b[A-Za-z_$][\w$]*\b/g, (m) => {
    if (/^\d/.test(m) || /^0x/i.test(m)) return `<span class="hl-num">${m}</span>`;
    if (kwRe && kwRe.test(m)) return `<span class="hl-key">${m}</span>`;
    return m;
  });

  s = s.replace(PUA_RE, (ch) => stash[ch.charCodeAt(0) - 0xe000] ?? ch);
  return s;
}

/* ========================= 块级 ========================= */

const RE = {
  fence: /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/,
  hr: /^\s{0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/,
  heading: /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/,
  quote: /^\s{0,3}>/,
  item: /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/,
  tableSep: /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/,
};

function isBlockStart(line) {
  return RE.fence.test(line) || RE.hr.test(line) || RE.heading.test(line) ||
         RE.quote.test(line) || RE.item.test(line) || /^\s{0,3}```/.test(line);
}

function indentOf(line) { return line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length; }

export function render(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  return renderBlocks(lines);
}

function renderBlocks(lines) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 围栏代码块
    const fence = line.match(RE.fence);
    if (fence) {
      const ch = fence[1][0];
      const lang = fence[2] || '';
      const buf = [];
      i++;
      const closeRe = new RegExp(`^\\s{0,3}${ch === '`' ? '`' : '~'}{3,}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) { buf.push(lines[i]); i++; }
      if (i < lines.length) i++;
      const code = buf.join('\n');
      out.push(`<pre><code class="lang-${escapeHtml(lang)}">${lang ? highlight(code, lang) : escapeHtml(code)}</code></pre>`);
      continue;
    }

    if (!line.trim()) { i++; continue; }

    if (RE.hr.test(line) && !RE.item.test(line)) { out.push('<hr>'); i++; continue; }

    const h = line.match(RE.heading);
    if (h) {
      const lv = h[1].length;
      out.push(`<h${lv}>${inline(h[2])}</h${lv}>`);
      i++;
      continue;
    }

    if (RE.quote.test(line)) {
      const buf = [];
      while (i < lines.length && RE.quote.test(lines[i])) {
        buf.push(lines[i].replace(/^\s{0,3}>[ \t]?/, ''));
        i++;
      }
      out.push(`<blockquote>${renderBlocks(buf)}</blockquote>`);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const r = parseTable(lines, i);
      out.push(r.html);
      i = r.next;
      continue;
    }

    if (RE.item.test(line)) {
      const r = parseList(lines, i);
      out.push(r.html);
      i = r.next;
      continue;
    }

    // 段落
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) { buf.push(lines[i]); i++; }
    out.push(`<p>${inline(buf.join('\n'))}</p>`);
  }

  return out.join('\n');
}

/* ========================= 列表 ========================= */

function parseList(lines, start) {
  const flat = [];
  let i = start;
  let lastIndent = null;

  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(RE.item);
    if (m) {
      const indent = indentOf(line);
      flat.push({ indent, marker: m[2], content: m[3] });
      lastIndent = indent;
      i++;
      continue;
    }
    if (!line.trim()) {
      const nxt = lines[i + 1] || '';
      if (RE.item.test(nxt) && indentOf(nxt) >= (lastIndent ?? 0)) { i++; continue; }
      break;
    }
    // 缩进续行
    if (lastIndent !== null && indentOf(line) > lastIndent) {
      flat[flat.length - 1].content += '\n' + line.trim();
      i++;
      continue;
    }
    break;
  }

  // 按缩进建树
  const root = { children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const it of flat) {
    const node = { ...it, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].indent >= it.indent) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent: it.indent, node });
  }

  return { html: renderList(root), next: i };
}

function renderList(node) {
  const groups = [];
  let cur = null;
  for (const child of node.children) {
    const tag = /\d/.test(child.marker) ? 'ol' : 'ul';
    if (!cur || cur.tag !== tag) { cur = { tag, items: [] }; groups.push(cur); }
    cur.items.push(child);
  }

  return groups.map(({ tag, items }) => {
    const isTask = tag === 'ul' && items.some((it) => /^\[[ xX]\]/.test(it.content));
    const lis = items.map((it) => {
      const sub = it.children.length ? renderList(it) : '';
      const task = it.content.match(/^\[([ xX])\][ \t]+([\s\S]*)$/);
      if (task) {
        const done = task[1].toLowerCase() === 'x';
        return `<li${done ? ' class="done"' : ''}><input type="checkbox" disabled${done ? ' checked' : ''}>` +
               `<span>${inline(task[2])}</span>${sub}</li>`;
      }
      const first = it.content.indexOf('\n');
      const head = first < 0 ? it.content : it.content.slice(0, first);
      const rest = first < 0 ? '' : it.content.slice(first + 1);
      const tail = rest ? `<p>${inline(rest)}</p>` : '';
      return `<li>${inline(head)}${tail}${sub}</li>`;
    }).join('');
    return `<${tag}${isTask ? ' class="tasklist"' : ''}>${lis}</${tag}>`;
  }).join('');
}

/* ========================= 表格 ========================= */

function splitRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
}

function parseTable(lines, start) {
  const head = splitRow(lines[start]);
  const align = splitRow(lines[start + 1]).map((c) => {
    const l = c.startsWith(':'), r = c.endsWith(':');
    return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
  });

  let i = start + 2;
  const rows = [];
  while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
    rows.push(splitRow(lines[i]));
    i++;
  }

  const cell = (txt, a) => `<td${a ? ` style="text-align:${a}"` : ''}>${inline(txt || '')}</td>`;
  const th = head.map((c, k) => `<th${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(c)}</th>`).join('');
  const tb = rows.map((r) =>
    `<tr>${head.map((_, k) => cell(r[k], align[k])).join('')}</tr>`).join('');

  return { html: `<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>`, next: i };
}

/* ========================= 工具栏语法插入 ========================= */

/** 用标记包裹选区（无选区则插入占位文本） */
export function wrapSelection(ta, before, after = before, placeholder = '文本') {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e);
  const text = sel || placeholder;
  ta.setRangeText(before + text + after, s, e, 'end');
  if (!sel) {
    ta.setSelectionRange(s + before.length, s + before.length + placeholder.length);
  }
  return ta.value;
}

/** 给光标所在行（或选中行）加行首前缀，已是该前缀则移除 */
export function toggleLinePrefix(ta, prefix, pattern = null) {
  const { value } = ta;
  const lineStart = value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  let lineEnd = value.indexOf('\n', ta.selectionEnd);
  if (lineEnd < 0) lineEnd = value.length;

  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const re = pattern || new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const allHave = lines.every((l) => re.test(l));

  const next = lines
    .map((l) => (allHave ? l.replace(re, '') : prefix + l))
    .join('\n');

  ta.setRangeText(next, lineStart, lineEnd, 'select');
  ta.setSelectionRange(lineStart, lineStart + next.length);
  return ta.value;
}

/** 在光标处插入独立块（前后自动补空行） */
export function insertBlock(ta, block) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const before = value.slice(0, s);
  const after = value.slice(e);
  const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const tail = after.startsWith('\n') ? '' : '\n';
  const text = lead + block + tail;
  ta.setRangeText(text, s, e, 'end');
  ta.setSelectionRange(s + text.length, s + text.length);
  return ta.value;
}

/** 标题切换：H1–H6 */
export function setHeading(ta, level) {
  return toggleLinePrefix(ta, '#'.repeat(level) + ' ', /^#{1,6}\s+/);
}

/** 有序列表：整体重新编号 */
export function insertOrderedList(ta) {
  const { value } = ta;
  const lineStart = value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  let lineEnd = value.indexOf('\n', ta.selectionEnd);
  if (lineEnd < 0) lineEnd = value.length;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const isOl = lines.every((l) => /^\d{1,9}[.)]\s+/.test(l));
  const next = lines.map((l, k) => (isOl ? l.replace(/^\d{1,9}[.)]\s+/, '') : `${k + 1}. ${l}`)).join('\n');
  ta.setRangeText(next, lineStart, lineEnd, 'select');
  ta.setSelectionRange(lineStart, lineStart + next.length);
  return ta.value;
}

/* ========================= 光标处格式探测 =========================
   工具栏按钮的「当前生效」高亮用：给文本 + 选区，返回哪些格式处于开启状态。
   纯函数，不碰 DOM，便于单测。
   ================================================================ */

/** 行首的块级前缀：缩进 + 引用 + 列表/任务列表 */
const BLOCK_PREFIX = /^\s*(?:>\s*)*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)?/;

/**
 * 扫描一行里的行内标记，返回闭合区间 { kind, from, to }。
 * to 是**闭合标记的起始位**，即内容区间为 [from+len(open), to)。
 *
 * 逐字符走一遍而不是用正则：`**` 与 `*` 交错时正则很难正确配对，
 * 而 `*` 还可能是列表符号，只有按位置扫描才不会误判。
 */
function scanInlineMarks(line) {
  const out = [];
  const open = { bold: -1, italic: -1, strike: -1, code: -1 };
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\') { i += 2; continue; }          // 转义：跳过下一个字符

    if (ch === '`') {
      if (open.code === -1) open.code = i;
      else { out.push({ kind: 'code', from: open.code, to: i }); open.code = -1; }
      i += 1; continue;
    }
    if (ch === '*' && line[i + 1] === '*') {
      if (open.bold === -1) open.bold = i;
      else { out.push({ kind: 'bold', from: open.bold, to: i }); open.bold = -1; }
      i += 2; continue;
    }
    if (ch === '*') {
      if (open.italic === -1) open.italic = i;
      else { out.push({ kind: 'italic', from: open.italic, to: i }); open.italic = -1; }
      i += 1; continue;
    }
    if (ch === '~' && line[i + 1] === '~') {
      if (open.strike === -1) open.strike = i;
      else { out.push({ kind: 'strike', from: open.strike, to: i }); open.strike = -1; }
      i += 2; continue;
    }
    i += 1;
  }
  return out;
}

/**
 * 判断选区/光标处哪些格式是开启的。
 * @param {string} text 全文
 * @param {number} start 选区起点
 * @param {number} end 选区终点
 * @returns {{bold:boolean, italic:boolean, strike:boolean, code:boolean,
 *            quote:boolean, ul:boolean, ol:boolean, task:boolean}}
 */
export function detectFormats(text, start, end) {
  const t = String(text ?? '');
  const len = t.length;
  const s = Math.max(0, Math.min(Number(start) || 0, len));
  const e = Math.max(s, Math.min(Number(end) || s, len));

  // 只取**选区起点所在的那一行**：跨行选择时按第一行判断，
  // 否则整段选区会跨过闭合标记，永远算不出「在格式里」。
  const lineStart = t.lastIndexOf('\n', s - 1) + 1;
  const nl = t.indexOf('\n', s);
  const lineEnd = nl === -1 ? len : nl;
  const line = t.slice(lineStart, lineEnd);

  const res = {
    bold: false, italic: false, strike: false, code: false,
    quote: false, ul: false, ol: false, task: false,
  };

  // 块级标记：只看选区起始所在行
  res.quote = /^\s*>/.test(line);
  res.task = /^\s*(?:>\s*)*[-*+]\s+\[[ xX]\]\s+/.test(line);
  res.ul = !res.task && /^\s*(?:>\s*)*[-*+]\s+/.test(line);
  res.ol = /^\s*(?:>\s*)*\d{1,9}[.)]\s+/.test(line);

  // 行内标记：把选区换算到「去掉行首前缀」后的坐标系，避免 `- *a*` 里的 `-` 干扰
  const pm = line.match(BLOCK_PREFIX);
  const prefixLen = pm ? pm[0].length : 0;
  const body = line.slice(prefixLen);
  const cs = Math.max(0, s - lineStart - prefixLen);
  const ce = Math.max(cs, Math.min(e, lineEnd) - lineStart - prefixLen);

  // 选区跨出了本行时只看起点是否落在格式内（例如从加粗处一路拖到下一行）
  const spills = e > lineEnd;
  for (const r of scanInlineMarks(body)) {
    // 起点要求严格在开标记之后：光标停在行首 `**` 之前时不该算「加粗中」
    if (cs > r.from && cs <= r.to && (spills || ce <= r.to)) res[r.kind] = true;
  }
  return res;
}

export const Markdown = { render, inline, highlight };
