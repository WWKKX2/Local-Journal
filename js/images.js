/* ==========================================================================
   images.js — 图片管线
   落盘：压缩（>2048px 等比缩小）→ SHA-256 → assets/<hash>.<ext>（内容去重）
   预览：assets 相对路径 → objectURL，全程不发任何网络请求
   ========================================================================== */

import { Storage } from './storage.js';
import { Library } from './library.js';
import { Markdown } from './markdown.js';
import { compressImage } from './utils.js';

/** relPath → objectURL（内容哈希命名，天然不可变，可长期缓存） */
const cache = new Map();

export async function resolveAsset(rel) {
  const key = String(rel || '').replace(/^\.\//, '');
  if (cache.has(key)) return cache.get(key);
  try {
    const blob = await Storage.readBlob(key);
    const url = URL.createObjectURL(blob);
    cache.set(key, url);
    return url;
  } catch {
    cache.set(key, '');
    return '';
  }
}

export function forgetAsset(rel) {
  const key = String(rel || '');
  if (cache.has(key)) {
    const url = cache.get(key);
    if (url) URL.revokeObjectURL(url);
    cache.delete(key);
  }
}

export function revokeAllAssets() {
  for (const url of cache.values()) if (url) URL.revokeObjectURL(url);
  cache.clear();
}

/**
 * 渲染 Markdown 并还原图片为本地 objectURL
 * - data: URL 原样保留（自包含导出用）
 * - http(s): 一律不加载（遵守零网络约束），改为占位提示
 */
export async function renderWithAssets(md) {
  const host = document.createElement('div');
  host.innerHTML = Markdown.render(md);

  const imgs = Array.from(host.querySelectorAll('img'));
  await Promise.all(imgs.map(async (img) => {
    const src = img.getAttribute('src') || '';
    if (/^data:/i.test(src)) return;

    if (/^https?:/i.test(src)) {
      img.removeAttribute('src');
      img.setAttribute('data-blocked', '1');
      img.setAttribute('alt', img.getAttribute('alt') || '外部图片（离线模式不加载）');
      return;
    }

    const url = await resolveAsset(src);
    if (url) {
      img.setAttribute('src', url);
    } else {
      img.removeAttribute('src');
      img.setAttribute('alt', img.getAttribute('alt') || `缺失图片：${src}`);
    }
  }));

  return host.innerHTML;
}

/**
 * 保存图片文件到 assets/ 并返回相对路径
 * @param {File|Blob} file
 * @param {number} maxDim
 */
export async function saveImageFile(file, maxDim = 2048) {
  const { blob } = await compressImage(file, maxDim);
  const { path, deduped } = await Library.saveAsset(blob);
  return { path, deduped };
}

/** 在光标处插入文本 */
export function insertAtCursor(ta, text, selectOffset = null) {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const before = ta.value.slice(0, s);
  const after = ta.value.slice(e);
  const lead = before && !before.endsWith('\n') ? '\n' : '';
  const tail = after && !after.startsWith('\n') ? '\n' : '';
  const payload = lead + text + tail;
  ta.setRangeText(payload, s, e, 'end');
  const pos = s + payload.length - tail.length;
  ta.setSelectionRange(selectOffset === null ? pos : s + lead.length + selectOffset,
                       selectOffset === null ? pos : s + lead.length + selectOffset);
  return ta.value;
}

/** 取剪贴板 / 拖拽事件中的图片文件 */
export function imageFilesFrom(event) {
  const out = [];
  const dt = event.clipboardData || event.dataTransfer;
  if (!dt) return out;

  if (dt.items) {
    for (const it of dt.items) {
      if (it.kind === 'file' && /^image\//i.test(it.type)) {
        const f = it.getAsFile();
        if (f) out.push(f);
      }
    }
  }
  if (!out.length && dt.files) {
    for (const f of dt.files) if (/^image\//i.test(f.type)) out.push(f);
  }
  return out;
}
