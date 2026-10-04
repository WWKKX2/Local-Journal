/* ==========================================================================
   templates.js — 模板系统（内置 4 个 + 自定义模板）
   ========================================================================== */

import { Library } from './library.js';
import { icon } from './icons.js';
import { el, escapeHtml } from './utils.js';
import { openModal, promptDialog, toast } from './dialogs.js';

export function openTemplatePicker({ currentBody = '', onPick }) {
  const list = el('div', { class: 'stack', style: 'gap:8px' });

  const render = () => {
    list.innerHTML = '';
    for (const t of Library.templates) {
      list.append(el('button', {
        class: 'card', type: 'button',
        style: 'text-align:left;cursor:pointer;padding:13px',
        html: `<div class="row" style="gap:7px;margin-bottom:5px">
                 ${icon(t.builtin ? 'template' : 'fileText', 14)}
                 <span style="font-weight:600;font-size:13.5px">${escapeHtml(t.name)}</span>
                 ${t.builtin ? '' : '<span class="pill pill--sm" style="margin-left:auto">自定义</span>'}
               </div>
               <div style="font-size:11.5px;color:var(--text-3);white-space:pre-wrap;max-height:44px;overflow:hidden">${escapeHtml(t.body.slice(0, 90))}</div>`,
        onclick: () => { modal.close(); onPick(t); },
      }));
    }
  };

  const addBtn = el('button', {
    class: 'btn btn--sm btn--tinted', type: 'button',
    html: icon('plus', 14) + '<span>保存当前正文为模板</span>',
    onclick: async () => {
      const name = await promptDialog({ title: '另存为模板', label: '模板名称', placeholder: '如：晨间日记' });
      if (!name) return;
      if (!String(currentBody).trim()) return toast('当前正文为空', 'err');
      await Library.saveTemplate(name, currentBody);
      toast('模板已保存', 'ok');
      render();
    },
  });

  const modal = openModal({
    title: '插入模板',
    body: el('div', { class: 'stack' }, [list]),
    footer: [addBtn, el('button', { class: 'btn', type: 'button', text: '关闭', onclick: () => modal.close() })],
  });

  render();
}
