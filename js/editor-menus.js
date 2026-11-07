/* ==========================================================================
   editor-menus.js — 编辑区里的三个气泡面板
   从 editor.js 拆出来，那个文件已接近 600 行硬上限（CONTRIBUTING）。
   这里只负责「弹什么」，不负责编辑区的状态管理 —— 状态仍由 editor.js 持有，
   通过传入的回调（onChange / onTagsChanged）驱动它重渲染与标脏。
   ========================================================================== */

import { state, bus, EV } from './store.js';
import { Library } from './library.js';
import { icon } from './icons.js';
import { el } from './utils.js';
import { toast, popover, closePopover } from './dialogs.js';

/**
 * 心情 / 天气选择气泡。
 * @param {HTMLElement} anchor 锚点
 * @param {string[]} list 候选表情
 * @param {string} field state.draft 上的字段名（mood / weather）
 * @param {() => void} onChange 选中后回调（editor.js 负责 renderChrome + markDirty）
 */
export function pickEmoji(anchor, list, field, onChange) {
  const grid = el('div', { class: 'emoji-grid' });
  for (const e of list) {
    grid.append(el('button', {
      class: 'emoji-btn' + (state.draft?.[field] === e ? ' is-active' : ''),
      type: 'button', text: e,
      onclick: () => {
        state.draft[field] = state.draft[field] === e ? '' : e;
        closePopover();
        onChange();
      },
    }));
  }
  popover(anchor, grid);
}

/**
 * 标签选择 / 新增气泡。
 * @param {HTMLElement} anchor 锚点（通常是标签区最后一个「+ 标签」按钮）
 * @param {() => void} onChange 标签变化后回调
 */
export function openTagPicker(anchor, onChange) {
  const input = el('input', { class: 'input', placeholder: '输入标签后回车', style: 'width:100%' });
  const listBox = el('div', { class: 'stack', style: 'gap:2px;max-height:220px;overflow:auto;margin-top:8px' });

  const renderList = () => {
    listBox.innerHTML = '';
    const all = Library.allTags();
    if (!all.length) {
      listBox.append(el('div', { class: 'muted', style: 'font-size:12px;padding:6px', text: '还没有标签' }));
    }
    for (const t of all) {
      const on = (state.draft.tags || []).includes(t);
      listBox.append(el('button', {
        class: 'menu-item', type: 'button',
        html: icon(on ? 'check' : 'tag', 15) + `<span>${t}</span>`,
        onclick: () => {
          const cur = state.draft.tags || [];
          state.draft.tags = on ? cur.filter((x) => x !== t) : [...cur, t];
          onChange();
          renderList();
        },
      }));
    }
  };

  const add = () => {
    const v = input.value.trim().replace(/^#/, '');
    if (!v) return;
    if (!(state.draft.tags || []).includes(v)) {
      state.draft.tags = [...(state.draft.tags || []), v];
      onChange();
      renderList();
    }
    input.value = '';
  };

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  renderList();

  popover(anchor, el('div', { style: 'width:212px' }, [
    el('div', { class: 'row' }, [input, el('button', { class: 'btn btn--sm', type: 'button', text: '添加', onclick: add })]),
    listBox,
  ]));
}

/**
 * 编辑区右上角「更多」菜单。
 * @param {HTMLElement} anchor 锚点
 * @param {() => string} getBody 取当前正文（复制 Markdown 用）
 */
export function openMoreMenu(anchor, getBody) {
  const item = (ic, label, onclick, hint = '', danger = false) => el('button', {
    class: 'menu-item' + (danger ? ' menu-item--danger' : ''), type: 'button',
    html: icon(ic, 15) + `<span>${label}</span>` + (hint ? `<span class="menu-item__hint">${hint}</span>` : ''),
    onclick: () => { closePopover(); onclick(); },
  });

  popover(anchor, el('div', { style: 'width:200px' }, [
    item('history', '版本历史', () => bus.emit(EV.ACTION_HISTORY)),
    item('template', '插入模板', () => bus.emit(EV.ACTION_TEMPLATE)),
    el('div', { class: 'menu-sep' }),
    item('fileText', '导出 Markdown', () => bus.emit(EV.ACTION_EXPORT_MD)),
    item('external', '导出 HTML', () => bus.emit(EV.ACTION_EXPORT_HTML)),
    item('copy', '复制 Markdown', async () => {
      try { await navigator.clipboard.writeText(getBody()); toast('已复制到剪贴板', 'ok'); }
      catch { toast('复制失败，请手动选择', 'err'); }
    }),
    el('div', { class: 'menu-sep' }),
    item('maximize', '专注模式', () => bus.emit('focus:toggle'), 'F11'),
    item('trash', '删除本篇', () => bus.emit(EV.ACTION_DELETE), '', true),
  ]), { align: 'right' });
}
