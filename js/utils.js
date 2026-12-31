/* ==========================================================================
   utils.js — 哈希 / 日期 / Frontmatter / 图片压缩 / DOM 小工具
   零依赖，全部本地实现
   ========================================================================== */

/* ========================= ID 与哈希 ========================= */

export function uid() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ========================= 日期 ========================= */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function pad2(n) { return String(n).padStart(2, '0'); }

/** 本地时区的 YYYY-MM-DD */
export function toISODate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 本地时区的 ISO8601 带偏移，如 2026-10-01T21:04:10+08:00 */
export function toISODateTime(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return `${toISODate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` +
         `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 把各种日期输入统一成 Date。
 *
 * 两个必须小心的地方（都曾经造成过真实缺陷）：
 *
 * 1. **Date 实例要原样返回**。早期实现无条件走 `String(value).replace(' ', 'T')`，
 *    而 `String(new Date())` 是 "Sun Oct 04 2026 00:00:00 GMT+0800 (...)"，
 *    首个空格被换成 T 之后变成 "SunTOct ..." —— 解析失败，于是**静默回退成「现在」**。
 *    后果：`addDays(任意日期, n)` 恒等于「今天 ± n」，与传入日期无关。
 *    这直接导致 `streak()` 里 `cursor = addDays(cursor, -1)` 永远停在同一天 → 死循环 → 页面卡死。
 *
 * 2. **'YYYY-MM-DD' 要按本地时间解析**。`new Date('2026-10-01')` 会被当成 UTC 午夜，
 *    在西半球时区会退到前一天（`.getDate()` 变成 30）。这里显式构造本地日期。
 */
export function parseDate(value) {
  if (value instanceof Date) {
    // 返回副本，避免调用方无意中改到外部持有的 Date
    return isNaN(value.getTime()) ? new Date() : new Date(value.getTime());
  }
  if (!value) return new Date();

  const s = String(value).trim();

  const m = s.match(DATE_ONLY);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d.getTime()) ? new Date() : d;
}

export function weekdayCN(d) { return WEEKDAYS[parseDate(d).getDay()]; }

/** 2026年10月1日 周四 */
export function formatFullDate(d) {
  const t = parseDate(d);
  return `${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日 ${weekdayCN(t)}`;
}

/** 10月1日 */
export function formatShortDate(d) {
  const t = parseDate(d);
  return `${t.getMonth() + 1}月${t.getDate()}日`;
}

/** HH:MM */
export function formatClock(d) {
  const t = parseDate(d);
  return `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
}

/** 相对日期：今天 / 昨天 / 10月1日 */
export function relativeDay(d) {
  const t = parseDate(d);
  const today = new Date();
  const diff = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()) -
     new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 86400000
  );
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff === 2) return '前天';
  if (diff > 2 && diff < 7) return `${diff} 天前`;
  if (t.getFullYear() !== today.getFullYear()) {
    return `${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日`;
  }
  return formatShortDate(t);
}

export function addDays(d, n) {
  const t = parseDate(d);
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + n);
}

/* ========================= Frontmatter ========================= */

const FM_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (/^\[.*\]$/.test(v)) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => unquote(s.trim())).filter(Boolean);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  return unquote(v);
}

function unquote(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/** 解析 YAML Frontmatter → { meta, body } */
export function parseFrontmatter(text) {
  const src = String(text ?? '').replace(/\r\n/g, '\n');
  const m = src.match(FM_RE);
  if (!m) return { meta: {}, body: src };

  const meta = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    if (!key) continue;
    meta[key] = parseScalar(line.slice(idx + 1));
  }
  return { meta, body: src.slice(m[0].length) };
}

function serializeValue(v) {
  if (Array.isArray(v)) return `[${v.map((x) => serializeValue(x)).join(', ')}]`;
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v ?? '');
  // 需要引号的情况：含冒号、井号、首尾空格、以特殊符号开头
  if (s === '' || /[:#[\]{}",'\n]/.test(s) || /^\s|\s$/.test(s)) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return s;
}

const FM_ORDER = ['id', 'title', 'date', 'updated', 'mood', 'weather',
                  'tags', 'notebook', 'pinned', 'wordcount'];

/** 组装 Frontmatter + 正文 */
export function stringifyFrontmatter(meta, body) {
  const keys = [
    ...FM_ORDER.filter((k) => meta[k] !== undefined && meta[k] !== '' && !(Array.isArray(meta[k]) && !meta[k].length)),
    ...Object.keys(meta).filter((k) => !FM_ORDER.includes(k) && meta[k] !== undefined && meta[k] !== ''),
  ];
  const lines = keys.map((k) => `${k}: ${serializeValue(meta[k])}`);
  return `---\n${lines.join('\n')}\n---\n\n${String(body ?? '').replace(/^\n+/, '')}`;
}

/* ========================= 文本 ========================= */

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeAttr(s) { return escapeHtml(s); }

/** 文件名安全化（保留中文，去掉路径分隔与保留字符） */
export function safeFilename(name, fallback = '未命名') {
  const s = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60);
  return s || fallback;
}

/** 取正文前 N 个字的纯文本摘要 */
export function excerpt(md, len = 90) {
  return String(md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_~`>#-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, len);
}

/** 统计字数：中文按字，西文按词 */
export function countWords(text) {
  const s = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  const cjk = (s.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]/g) || []).length;
  const latin = (s.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]/g, ' ')
    .match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
  return cjk + latin;
}

/* ========================= 图片 ========================= */

/** 超过 maxDim 时等比缩小，返回 Blob（PNG 保持透明，其余转 JPEG） */
export async function compressImage(file, maxDim = 2048, quality = 0.88) {
  const keepPng = /png|gif|webp|svg/i.test(file.type);
  const bitmap = await loadBitmap(file);
  let { width, height } = bitmap;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));

  if (scale === 1 && !keepPng) {
    // 无需缩放，直接沿用原图（避免无谓重编码损失）
    if (bitmap.close) bitmap.close();
    return { blob: file, width: bitmap.width || width, height: bitmap.height || height };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  if (bitmap.close) bitmap.close();

  const type = keepPng ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((res) => canvas.toBlob(res, type, quality));
  return { blob: blob || file, width, height };
}

async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file); } catch { /* 回退 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function blobToDataURL(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

export function readAsText(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsText(file, 'utf-8');
  });
}

export function readAsArrayBuffer(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsArrayBuffer(blob);
  });
}

const MIME_EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
  'image/bmp': 'bmp',
};

export function extFromMime(type, fallback = 'png') {
  return MIME_EXT[String(type || '').toLowerCase()] || fallback;
}

/* ========================= DOM ========================= */

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function qs(sel, root = document) { return root.querySelector(sel); }
export function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

/* ========================= 函数工具 ========================= */

export function debounce(fn, ms = 300) {
  let t = 0;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
  return wrapped;
}

export function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ========================= 下载 ========================= */

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ========================= 颜色（标签色） ========================= */

/* 标签色：纸感降饱和的一组，亮暗主题下都耐看（哈希取色逻辑不变） */
const TAG_COLORS = ['#0E7466', '#9A4FCB', '#C77E23', '#3E8E5A',
                    '#C2452D', '#2F5D8A', '#B08900', '#7A756E'];

export function colorForTag(tag) {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}

/* ========================= 作者主页 ========================= */

export const AUTHOR_URL = 'https://github.com/WWKKX2';

/**
 * 打开作者主页。
 * exe 宿主里 window.__wbOpenAuthor 由 Go 外壳绑定（ShellExecuteW → 系统默认浏览器打开，
 * 不在 WebView2 里弹 _blank 小窗、也不把当前页面导航走）；
 * 浏览器里则新标签页打开。
 */
export function openAuthorPage(e) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
  try {
    if (typeof window.__wbOpenAuthor === 'function') { window.__wbOpenAuthor(); return; }
  } catch { /* 壳层调用失败时继续走浏览器路径 */ }
  window.open(AUTHOR_URL, '_blank', 'noopener,noreferrer');
}
