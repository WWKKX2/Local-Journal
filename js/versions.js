/* ==========================================================================
   versions.js — 版本历史
   每次保存前把上一版写入 .history/<entryId>/<时间戳>.md，保留最近 50 版
   ========================================================================== */

import { Storage } from './storage.js';
import { Library } from './library.js';
import { bus, EV } from './store.js';
import { parseFrontmatter, el, formatFullDate } from './utils.js';
import { icon } from './icons.js';
import { openModal, confirmDialog, toast } from './dialogs.js';
import { renderWithAssets } from './images.js';

export const Versions = { open };

async function open(entry) {
  const versions = await Library.listHistory(entry.id);
  if (!versions.length) {
    toast('这篇日记还没有历史版本', 'info');
    return;
  }

  const preview = el('div', { class: 'md scroll-y', style: 'padding:4px 2px 20px;flex:1 1 auto;min-height:0' });
  const listBox = el('div', { class: 'scroll-y', style: 'width:150px;flex:0 0 auto;border-right:1px solid var(--divider);padding-right:8px;overflow-y:auto' });

  let current = null;

  async function show(v) {
    current = v;
    for (const b of listBox.querySelectorAll('button')) b.classList.toggle('is-active', b.dataset.path === v.path);
    preview.innerHTML = '<div class="muted" style="font-size:13px;padding:12px">载入中…</div>';
    const raw = await Storage.readText(v.path, '');
    const { body } = parseFrontmatter(raw);
    preview.innerHTML = await renderWithAssets(body);
    preview.scrollTop = 0;
  }

  for (let i = 0; i < versions.length; i++) {
    const v = versions[i];
    listBox.append(el('button', {
      class: 'menu-item' + (i === 0 ? ' is-active' : ''), type: 'button',
      dataset: { path: v.path },
      style: 'font-size:12px;height:auto;padding:7px 8px;flex-direction:column;align-items:flex-start;gap:2px',
      html: `<span style="font-weight:600">${v.label.slice(5)}</span>` +
            `<span style="font-size:11px;color:var(--text-3)">${i === 0 ? '最近一版' : `第 ${versions.length - i} 版`}</span>`,
      onclick: () => show(v),
    }));
  }

  const rollbackBtn = el('button', {
    class: 'btn btn--primary', type: 'button',
    html: icon('undo', 15) + '<span>回滚到这一版</span>',
    onclick: async () => {
      if (!current) return;
      const ok = await confirmDialog({
        title: '回滚到该版本？', confirmText: '回滚',
        message: '当前内容会先被保存为一个新版本，之后仍可从历史里找回。',
      });
      if (!ok) return;
      const raw = await Storage.readText(current.path, '');
      const { body } = parseFrontmatter(raw);
      await Library.pushHistory(entry);
      entry.body = body;
      await Library.save(entry);
      dlg.close();
      toast('已回滚', 'ok');
      bus.emit(EV.ENTRIES);
      bus.emit(EV.RELOAD, entry);
    },
  });

  const body = el('div', { style: 'display:flex;gap:14px;height:min(56vh,460px)' }, [listBox, preview]);

  const dlg = openModal({
    title: `版本历史 · ${entry.title || '无标题'}`,
    body,
    wide: true,
    footer: [
      el('span', { class: 'muted', style: 'font-size:12px;margin-right:auto;align-self:center', text: `共 ${versions.length} 版 · 每篇保留最近 50 版` }),
      el('button', { class: 'btn', type: 'button', text: '关闭', onclick: () => dlg.close() }),
      rollbackBtn,
    ],
  });

  show(versions[0]);
}
