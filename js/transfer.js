/* ==========================================================================
   transfer.js — 导入 / 导出
   · 整库导出 zip（fflate 本地打包，不发网络请求）
   · 从 zip 导入合并
   · 单篇导出 Markdown / 自包含 HTML（图片转 base64 单文件）
   ========================================================================== */

import { Storage } from './storage.js';
import { Library, DIR } from './library.js';
import { Markdown } from './markdown.js';
import { blobToDataURL, downloadBlob, toISODate, readAsArrayBuffer, safeFilename, escapeHtml } from './utils.js';
import { toast, openModal, confirmDialog } from './dialogs.js';
import { icon } from './icons.js';
import { el } from './utils.js';

const TEXT_EXT = /\.(md|json|txt|css|js|html)$/i;

function fflate() {
  if (!window.fflate) throw new Error('打包库未加载，请检查 vendor/fflate.min.js');
  return window.fflate;
}

/* ========================= 整库导出 ========================= */

export async function exportLibraryZip() {
  const F = fflate();
  const zipData = {};

  // 配置文件
  zipData[DIR.config] = F.strToU8(JSON.stringify(Library.config, null, 2));

  // 体重记录：独立文件、不在任何目录下，需要单独带上，否则备份会丢
  const weightRaw = await Storage.readText(DIR.weight, null).catch(() => null);
  if (weightRaw) zipData[DIR.weight] = F.strToU8(weightRaw);

  // 全部目录
  for (const dir of [DIR.entries, DIR.assets, DIR.templates, DIR.trash, DIR.history]) {
    const files = await Storage.listFilesDeep(dir).catch(() => []);
    for (const f of files) {
      try {
        if (TEXT_EXT.test(f.name)) {
          zipData[f.path] = F.strToU8(await Storage.readText(f.path, ''));
        } else {
          const blob = await Storage.readBlob(f.path);
          zipData[f.path] = new Uint8Array(await readAsArrayBuffer(blob));
        }
      } catch { /* 跳过读不了的文件 */ }
    }
  }

  const keys = Object.keys(zipData);
  if (!keys.length) { toast('没有可导出的内容', 'err'); return; }

  const zipped = F.zipSync(zipData, { level: 6 });
  const name = `MyJournal-${toISODate()}.zip`;
  downloadBlob(name, new Blob([zipped], { type: 'application/zip' }));
  toast(`已导出 ${keys.length} 个文件`, 'ok', 3200);
}

/* ========================= 从 zip 导入 ========================= */

export function pickZipFile() {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept: '.zip,application/zip' });
    input.style.display = 'none';
    document.body.append(input);
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      input.remove();
      resolve(f || null);
    });
    input.click();
  });
}

/** 去掉 zip 内统一的顶层目录前缀 */
function stripCommonRoot(paths) {
  const parts = paths.filter((p) => p.includes('/')).map((p) => p.split('/')[0]);
  if (!parts.length) return (p) => p;
  const first = parts[0];
  if (parts.every((x) => x === first)) {
    return (p) => (p.startsWith(`${first}/`) ? p.slice(first.length + 1) : p);
  }
  return (p) => p;
}

/**
 * 导入 zip
 * @param {File} file
 * @param {'merge'|'replace'} mode merge=保留已有并合并；replace=覆盖同名
 */
export async function importLibraryZip(file, mode = 'merge') {
  const F = fflate();
  const buf = await readAsArrayBuffer(file);
  let entries;
  try {
    entries = F.unzipSync(new Uint8Array(buf));
  } catch (err) {
    throw new Error('不是有效的 zip 文件');
  }

  const allPaths = Object.keys(entries).filter((p) => !p.endsWith('/'));
  const strip = stripCommonRoot(allPaths);

  let written = 0, skipped = 0, renamed = 0;

  for (const rawPath of allPaths) {
    const path = strip(rawPath);
    if (!path || path.startsWith('__MACOSX') || path.split('/').pop().startsWith('.')) continue;
    if (/\.history\//.test(path) && mode === 'merge') { skipped++; continue; }

    const data = entries[rawPath];
    const isText = TEXT_EXT.test(path);
    const payload = isText ? F.strFromU8(data) : new Blob([data]);

    if (mode === 'merge' && await Storage.exists(path)) {
      // entries 下同名日记：保留双方，加序号
      if (path.startsWith(`${DIR.entries}/`)) {
        let n = 2;
        let target = path.replace(/\.md$/i, `-导入${n}.md`);
        while (await Storage.exists(target)) target = path.replace(/\.md$/i, `-导入${++n}.md`);
        await Storage.writeFile(target, payload);
        renamed++;
        continue;
      }
      skipped++;
      continue;
    }

    await Storage.writeFile(path, payload);
    written++;
  }

  return { written, skipped, renamed };
}

/* ========================= 单篇导出 ========================= */

export async function exportEntryMarkdown(entry) {
  const text = Library.compose(entry);
  const name = `${entry.date}-${safeFilename(entry.title || '无标题')}.md`;
  downloadBlob(name, new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  toast('已导出 Markdown', 'ok');
}

/** 把正文里的 assets 图片替换成 base64，生成自包含 HTML */
export async function exportEntryHTML(entry) {
  let body = entry.body || '';
  const refs = Library.extractImages(body);

  for (const rel of refs) {
    try {
      const blob = await Storage.readBlob(rel);
      const dataURL = await blobToDataURL(blob);
      body = body.split(`](${rel})`).join(`](${dataURL})`);
    } catch { /* 图片缺失则跳过 */ }
  }

  const html = standaloneHTML(entry.title || '无标题', Markdown.render(body));
  const name = `${entry.date}-${safeFilename(entry.title || '无标题')}.html`;
  downloadBlob(name, new Blob([html], { type: 'text/html;charset=utf-8' }));
  toast('已导出单文件 HTML（图片已内联）', 'ok', 3000);
}

function standaloneHTML(title, contentHTML) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{--accent:#007AFF;--text-1:rgba(0,0,0,.88);--text-2:rgba(0,0,0,.55);--text-3:rgba(0,0,0,.32);
--divider:rgba(0,0,0,.08);--divider-strong:rgba(0,0,0,.14);--bg-code:rgba(120,120,128,.10);
--font-ui:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif;
--font-mono:"SF Mono",ui-monospace,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--accent:#0A84FF;--text-1:rgba(255,255,255,.92);
--text-2:rgba(255,255,255,.58);--text-3:rgba(255,255,255,.34);--divider:rgba(255,255,255,.10);
--divider-strong:rgba(255,255,255,.18);--bg-code:rgba(255,255,255,.08)}
body{background:#1E1E1E}}
*{box-sizing:border-box}
body{margin:0;padding:56px 24px;background:#fff;color:var(--text-1);font-family:var(--font-ui);
font-size:17px;line-height:1.75;-webkit-font-smoothing:antialiased}
main{max-width:680px;margin:0 auto}
h1,h2,h3,h4,h5,h6{letter-spacing:-.02em;font-weight:650;margin:1.6em 0 .6em;line-height:1.3}
h1{font-size:1.72em;font-weight:700}
h2{font-size:1.42em;padding-bottom:.28em;border-bottom:1px solid var(--divider)}
h3{font-size:1.2em}p{margin:0 0 1.05em}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
code{font-family:var(--font-mono);font-size:.875em;padding:.16em .4em;border-radius:5px;background:var(--bg-code)}
pre{margin:0 0 1.15em;padding:14px 16px;border-radius:12px;background:var(--bg-code);
border:1px solid var(--divider);overflow-x:auto;line-height:1.6}
pre code{padding:0;background:none;font-size:13px}
blockquote{margin:0 0 1.05em;padding:.1em 0 .1em 1.05em;border-left:3px solid rgba(0,122,255,.2);color:var(--text-2)}
img{max-width:100%;border-radius:12px;display:block;margin:.4em 0}
table{width:100%;border-collapse:collapse;font-size:.9em;margin-bottom:1.15em}
th,td{padding:8px 12px;border:1px solid var(--divider-strong);text-align:left}
th{background:var(--bg-code);font-weight:600}
hr{border:none;height:1px;background:var(--divider-strong);margin:2em 0}
ul,ol{margin:0 0 1.05em;padding-left:1.5em}
ul.tasklist{list-style:none;padding-left:.2em}
ul.tasklist li{display:flex;gap:8px;align-items:flex-start}
ul.tasklist li.done span{color:var(--text-3);text-decoration:line-through}
del{color:var(--text-3)}
a.wikilink{background:rgba(0,122,255,.12);padding:.06em .34em;border-radius:5px}
.hl-key{color:#AF52DE}.hl-str{color:#34C759}.hl-num{color:#FF9500}
.hl-com{color:var(--text-3);font-style:italic}.hl-fn{color:#007AFF}
</style>
</head>
<body><main>${contentHTML}</main></body>
</html>`;
}

/* ========================= 导入方式选择 ========================= */

export function askImportMode() {
  return new Promise((resolve) => {
    let picked = null;
    const body = el('div', { class: 'stack', style: 'gap:10px' }, [
      el('p', { style: 'margin:0;color:var(--text-2)', text: '选择导入方式：' }),
      el('button', {
        class: 'card', type: 'button', style: 'text-align:left;cursor:pointer',
        html: `<div style="font-weight:600;margin-bottom:3px">合并（推荐）</div>
               <div style="font-size:12.5px;color:var(--text-3)">保留现有日记；同名日记自动加「-导入N」后缀，图片按内容去重</div>`,
        onclick: () => { picked = 'merge'; dlg.close(); },
      }),
      el('button', {
        class: 'card', type: 'button', style: 'text-align:left;cursor:pointer',
        html: `<div style="font-weight:600;margin-bottom:3px">覆盖</div>
               <div style="font-size:12.5px;color:var(--text-3)">zip 中的同名文件直接覆盖本地文件，请谨慎使用</div>`,
        onclick: () => { picked = 'replace'; dlg.close(); },
      }),
    ]);
    const dlg = openModal({
      title: '从 zip 导入',
      body,
      footer: [el('button', { class: 'btn', type: 'button', text: '取消', onclick: () => dlg.close() })],
      onClose: () => resolve(picked),
    });
  });
}

/* ========================= 危险操作：清空当前库 ========================= */

export async function confirmWipe() {
  return confirmDialog({
    title: '清空当前日记库？',
    danger: true,
    confirmText: '我确定要清空',
    message: '将删除当前日记库中的所有日记、图片与配置。建议先导出 zip 备份。此操作不可撤销。',
  });
}

export const Transfer = {
  exportLibraryZip, importLibraryZip, pickZipFile, askImportMode,
  exportEntryMarkdown, exportEntryHTML, confirmWipe,
};

export { icon };
