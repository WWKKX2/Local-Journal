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

function inline(text) {
  const stash = [];
  const keep = (html) => { stash.push(html); return PUA(stash.length - 1); };

  let s = escapeHtml(text);

  // 行内代码（最高优先级，内部不再解析）
  s = s.replace(/(`+)([\s\S]*?)\1/g, (m, tick, code) => keep(`<code>${code.trim()}</code>`));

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

export const Markdown = { render, inline, highlight };
