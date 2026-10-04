/* ==========================================================================
   search.js — 全文搜索（遍历本地文件内容，不依赖索引）
   ========================================================================== */

import { Library } from './library.js';
import { escapeHtml } from './utils.js';

/** 把查询词包进 <mark>（先转义再高亮，安全） */
export function mark(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  return safe.replace(re, '<mark>$1</mark>');
}

/** 截取命中位置附近的片段 */
export function makeSnippet(body, q, radius = 46) {
  if (!q) return '';
  const lower = String(body).toLowerCase();
  const i = lower.indexOf(q.toLowerCase());
  if (i < 0) return '';
  const start = Math.max(0, i - radius);
  const end = Math.min(body.length, i + q.length + radius);
  let s = body.slice(start, end).replace(/\s+/g, ' ').trim();
  if (start > 0) s = '…' + s;
  if (end < body.length) s += '…';
  return s;
}

function countOccurrences(hay, needle) {
  if (!needle) return 0;
  let n = 0, i = 0;
  const h = hay.toLowerCase(), nd = needle.toLowerCase();
  while ((i = h.indexOf(nd, i)) >= 0) { n++; i += nd.length; }
  return n;
}

/**
 * 全文检索
 * @returns {Array<{entry:object, score:number, snippet:string, hits:number}>}
 */
export function searchEntries(query) {
  const q = String(query || '').trim();
  if (!q) return [];

  const out = [];
  for (const e of Library.entries) {
    const titleHit = e.title.toLowerCase().includes(q.toLowerCase());
    const tagHit = (e.tags || []).some((t) => t.toLowerCase().includes(q.toLowerCase()));
    const bodyHits = countOccurrences(e.body || '', q);

    if (!titleHit && !tagHit && !bodyHits) continue;

    const score = (titleHit ? 100 : 0) + (tagHit ? 40 : 0) + Math.min(bodyHits, 20);
    out.push({
      entry: e,
      score,
      hits: bodyHits + (titleHit ? 1 : 0) + (tagHit ? 1 : 0),
      snippet: makeSnippet(e.body || '', q) || e.excerpt,
    });
  }

  return out.sort((a, b) => b.score - a.score || String(b.entry.date).localeCompare(String(a.entry.date)));
}

/** 双向链接：找出所有引用了 title 的条目 */
export function backlinks(title) {
  const key = String(title || '').trim();
  if (!key) return [];
  const re = new RegExp(`\\[\\[${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\|[^\\]]*)?\\]\\]`, 'i');
  return Library.entries.filter((e) => re.test(e.body || ''));
}

/** 按标题模糊定位一篇日记（用于 [[链接]] 跳转） */
export function findByTitle(title) {
  const key = String(title || '').trim().toLowerCase();
  if (!key) return null;
  return Library.entries.find((e) => e.title.toLowerCase() === key)
      || Library.entries.find((e) => e.title.toLowerCase().includes(key))
      || Library.entries.find((e) => e.path.toLowerCase().includes(key))
      || null;
}
