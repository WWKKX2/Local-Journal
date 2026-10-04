/* ==========================================================================
   editor.js — 编辑区
   textarea 编辑 + 实时预览 + 编辑/预览/分屏三模式 + 工具栏插语法
   自动保存（停止输入 800ms 落盘）+ Ctrl/Cmd+S 手动保存 + 图片粘贴/拖拽落盘
   ========================================================================== */

import { state, bus, EV } from './store.js';
import { Library } from './library.js';
import { wrapSelection, toggleLinePrefix, insertBlock, setHeading, insertOrderedList } from './markdown.js';
import { icon } from './icons.js';
import { el, debounce, countWords, formatFullDate, clamp } from './utils.js';
import { toast, openLightbox, popover, closePopover } from './dialogs.js';
import { renderWithAssets, saveImageFile, insertAtCursor, imageFilesFrom } from './images.js';

const MOODS = ['😄', '🙂', '😐', '😔', '😢', '😡', '🤩', '😴', '🥰', '😮‍💨'];
const WEATHERS = ['☀️', '⛅️', '☁️', '🌧️', '⛈️', '❄️', '🌫️', '🌈'];

const TABLE_TPL = [
  '| 列 1 | 列 2 | 列 3 |',
  '| --- | :--: | ---: |',
  '| 内容 | 内容 | 内容 |',
].join('\n');

const TOOLS = [
  { ic: 'h1', tip: '一级标题', act: (t) => setHeading(t, 1) },
  { ic: 'h2', tip: '二级标题', act: (t) => setHeading(t, 2) },
  { ic: 'h3', tip: '三级标题', act: (t) => setHeading(t, 3) },
  { sep: true },
  { ic: 'bold', tip: '加粗  ⌘B', act: (t) => wrapSelection(t, '**', '**', '加粗文字') },
  { ic: 'italic', tip: '斜体  ⌘I', act: (t) => wrapSelection(t, '*', '*', '斜体文字') },
  { ic: 'strike', tip: '删除线', act: (t) => wrapSelection(t, '~~', '~~', '删除文字') },
  { ic: 'code', tip: '行内代码', act: (t) => wrapSelection(t, '`', '`', 'code') },
  { sep: true },
  { ic: 'quote', tip: '引用', act: (t) => toggleLinePrefix(t, '> ') },
  { ic: 'listUl', tip: '无序列表', act: (t) => toggleLinePrefix(t, '- ') },
  { ic: 'listOl', tip: '有序列表', act: (t) => insertOrderedList(t) },
  { ic: 'task', tip: '任务列表', act: (t) => toggleLinePrefix(t, '- [ ] ') },
  { sep: true },
  { ic: 'link', tip: '链接', act: (t) => wrapSelection(t, '[', '](https://)', '链接文字') },
  { ic: 'image', tip: '插入图片', act: () => refs.file.click() },
  { ic: 'table', tip: '表格', act: (t) => insertBlock(t, TABLE_TPL) },
  { ic: 'codeblock', tip: '代码块', act: (t) => insertBlock(t, '```js\n\n```') },
  { ic: 'hr', tip: '分割线', act: (t) => insertBlock(t, '---') },
];

const RING_C = 81.68; // 2πr, r = 13

let refs = {};
let lastSaved = { title: '', body: '' };
let previewToken = 0;

const scheduleSave = debounce(() => save(), 800);
const schedulePreview = debounce(() => refreshPreview(), 140);

/* ========================= 构建 DOM ========================= */

export const Editor = {
  mount,
  open,
  clear,
  setMode,
  save: () => save({ manual: true }),
  flush: () => save({ manual: false }),
  refreshPreview,
  refreshStats: () => updateStats(),
  insertTemplate,
  focusTextarea: () => refs.ta?.focus(),
  getRefs: () => refs,
};

function insertTemplate(text) {
  if (!state.draft) { toast('请先打开或新建一篇日记', 'err'); return; }
  insertBlock(refs.ta, text);
  state.draft.body = refs.ta.value;
  markDirty();
  refs.ta.focus();
}

function mount() {
  const pane = document.getElementById('editorpane');
  pane.innerHTML = '';

  refs.title = el('input', {
    class: 'editorpane__title-input', type: 'text',
    placeholder: '标题', spellcheck: 'false', 'aria-label': '日记标题',
  });

  refs.dateChip = el('button', { class: 'chip', type: 'button' });
  refs.moodChip = el('button', { class: 'chip chip--emoji', type: 'button', 'data-tip': '心情' });
  refs.weatherChip = el('button', { class: 'chip chip--emoji', type: 'button', 'data-tip': '天气' });
  refs.tagWrap = el('div', { class: 'tag-wrap', style: 'gap:4px' });
  refs.pinBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '置顶', html: icon('pin', 16) });
  refs.moreBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '更多', html: icon('more', 17) });

  refs.metabar = el('div', { class: 'editorpane__metabar' }, [
    refs.dateChip, refs.moodChip, refs.weatherChip, refs.tagWrap,
    el('div', { class: 'grow' }),
    refs.pinBtn, refs.moreBtn,
  ]);

  refs.toolbar = el('div', { class: 'editorpane__toolbar' });
  for (const t of TOOLS) {
    if (t.sep) { refs.toolbar.append(el('span', { class: 'toolbar-sep' })); continue; }
    refs.toolbar.append(el('button', {
      class: 'toolbar-btn', type: 'button', 'data-tip': t.tip, html: icon(t.ic, 16),
      onclick: () => { t.act(refs.ta); refs.ta.focus(); markDirty(); },
    }));
  }
  refs.toolbar.append(el('div', { class: 'grow' }));
  refs.segmented = el('div', { class: 'segmented' });
  refs.toolbar.append(refs.segmented);

  refs.ta = el('textarea', {
    class: 'editor scroll-y', spellcheck: 'false',
    placeholder: '开始写点什么…\n\n支持 Markdown：**加粗**、*斜体*、`代码`、- 列表、> 引用、| 表格 |',
    'aria-label': '日记正文',
  });
  refs.preview = el('div', { class: 'md' });

  refs.paneEditor = el('section', { class: 'pane pane--editor' }, [
    el('div', { class: 'pane__inner scroll-y', style: 'height:100%' }, [refs.ta]),
  ]);
  refs.panePreview = el('section', { class: 'pane pane--preview' }, [
    el('div', { class: 'pane__inner scroll-y', style: 'height:100%' }, [refs.preview]),
  ]);

  refs.file = el('input', {
    type: 'file', accept: 'image/*', multiple: true,
    style: 'position:absolute;width:0;height:0;opacity:0;pointer-events:none',
  });

  refs.dateInput = el('input', {
    type: 'date',
    style: 'position:absolute;width:0;height:0;opacity:0;pointer-events:none',
  });

  refs.wordcount = el('span', { class: 'mono' });
  refs.readtime = el('span', { class: 'mono' });
  refs.ringLabel = el('div', { class: 'ring__label' });
  refs.ringValue = el('circle', {
    class: 'ring__value', cx: 15, cy: 15, r: 13, fill: 'none', 'stroke-width': 3.5,
    'stroke-linecap': 'round', 'stroke-dasharray': RING_C, 'stroke-dashoffset': RING_C,
  });
  refs.savestate = el('span', { class: 'savestate', dataset: { state: 'saved' } }, [
    el('span', { class: 'savestate__dot' }), el('span', { class: 'savestate__text', text: '已保存' }),
  ]);

  const ring = el('div', { class: 'ring', 'data-tip': '当日字数目标' }, [
    el('span', { html: '<svg class="ring__svg" width="30" height="30" viewBox="0 0 30 30">' +
      '<circle class="ring__track" cx="15" cy="15" r="13" fill="none" stroke-width="3.5"></circle></svg>' }),
    refs.ringLabel,
  ]);
  ring.querySelector('svg').append(refs.ringValue);

  refs.foot = el('footer', { class: 'editorpane__foot' }, [
    refs.wordcount, refs.readtime,
    el('div', { class: 'editorpane__foot-spacer' }),
    refs.savestate, ring,
  ]);

  refs.head = el('header', { class: 'editorpane__head' }, [
    refs.title, refs.metabar, refs.toolbar,
  ]);

  refs.body = el('div', { class: 'editorpane__body' }, [refs.paneEditor, refs.panePreview]);

  pane.append(refs.head, refs.body, refs.foot, refs.file, refs.dateInput);

  refs.placeholder = el('div', { class: 'empty', style: 'flex:1 1 auto;min-height:0' });
  pane.append(refs.placeholder);

  buildSegmented();
  bind();
  renderChrome();
}

function buildSegmented() {
  const items = [
    { id: 'edit', label: '编辑', ic: 'edit' },
    { id: 'split', label: '分屏', ic: 'columns' },
    { id: 'preview', label: '预览', ic: 'eye' },
  ];
  refs.segmented.innerHTML = '';
  for (const it of items) {
    refs.segmented.append(el('button', {
      class: 'segmented__item', type: 'button', dataset: { mode: it.id },
      html: icon(it.ic, 14) + `<span>${it.label}</span>`,
      onclick: () => setMode(it.id),
    }));
  }
}

/* ========================= 事件绑定 ========================= */

function bind() {
  refs.title.addEventListener('input', () => {
    if (!state.draft) return;
    state.draft.title = refs.title.value;
    markDirty();
  });
  refs.title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); refs.ta.focus(); }
  });

  refs.ta.addEventListener('input', () => {
    if (!state.draft) return;
    state.draft.body = refs.ta.value;
    markDirty();
  });

  refs.ta.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save({ manual: true }); return; }
    if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); wrapSelection(refs.ta, '**', '**', '加粗文字'); markDirty(); return; }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); wrapSelection(refs.ta, '*', '*', '斜体文字'); markDirty(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = refs.ta.selectionStart;
      refs.ta.setRangeText('  ', s, refs.ta.selectionEnd, 'end');
      markDirty();
    }
  });

  // 图片：粘贴
  refs.ta.addEventListener('paste', async (e) => {
    const files = imageFilesFrom(e);
    if (!files.length) return;
    e.preventDefault();
    await handleImageFiles(files);
  });

  // 图片：拖拽
  for (const zone of [refs.ta, refs.paneEditor]) {
    zone.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    zone.addEventListener('drop', async (e) => {
      const files = imageFilesFrom(e);
      if (!files.length) return;
      e.preventDefault();
      await handleImageFiles(files);
    });
  }

  refs.file.addEventListener('change', async () => {
    const files = Array.from(refs.file.files || []);
    refs.file.value = '';
    if (files.length) await handleImageFiles(files);
  });

  refs.dateChip.addEventListener('click', () => {
    if (!state.draft) return;
    refs.dateInput.value = state.draft.date;
    if (typeof refs.dateInput.showPicker === 'function') refs.dateInput.showPicker();
    else refs.dateInput.click();
  });
  refs.dateInput.addEventListener('change', () => {
    if (!state.draft || !refs.dateInput.value) return;
    state.draft.date = refs.dateInput.value;
    renderChrome();
    markDirty();
  });

  refs.moodChip.addEventListener('click', () => pickEmoji(refs.moodChip, MOODS, 'mood'));
  refs.weatherChip.addEventListener('click', () => pickEmoji(refs.weatherChip, WEATHERS, 'weather'));
  refs.pinBtn.addEventListener('click', () => {
    if (!state.draft) return;
    state.draft.pinned = !state.draft.pinned;
    renderChrome();
    markDirty();
  });
  refs.moreBtn.addEventListener('click', openMoreMenu);

  refs.preview.addEventListener('click', (e) => {
    const img = e.target.closest('img');
    if (img && img.getAttribute('src')) { openLightbox(img.getAttribute('src')); return; }
    const wl = e.target.closest('[data-wikilink]');
    if (wl) {
      e.preventDefault();
      bus.emit('wikilink:open', wl.getAttribute('data-wikilink'));
    }
  });
}

/* ========================= 打开 / 关闭 ========================= */

function open(entry) {
  if (!entry) { clear(); return; }
  if (state.activeId === entry.id && state.draft === entry) return;

  scheduleSave.cancel();
  state.activeId = entry.id;
  state.draft = entry;
  state.dirty = false;

  refs.title.value = entry.title || '';
  refs.ta.value = entry.body || '';
  lastSaved = { title: entry.title || '', body: entry.body || '' };

  refs.placeholder.hidden = true;
  refs.head.hidden = false;
  refs.body.hidden = false;
  refs.foot.hidden = false;

  renderChrome();
  updateStats();
  setSaveState('saved');
  refreshPreview();
  bus.emit(EV.OPEN, entry);
}

function clear() {
  scheduleSave.cancel();
  state.activeId = null;
  state.draft = null;
  state.dirty = false;
  refs.head.hidden = true;
  refs.body.hidden = true;
  refs.foot.hidden = true;
  refs.placeholder.hidden = false;
  refs.placeholder.innerHTML = '';
  refs.placeholder.append(
    el('div', { class: 'empty__icon', html: icon('feather', 26) }),
    el('div', { class: 'empty__title', text: '选择一篇日记，或新建一篇' }),
    el('div', { class: 'empty__desc', text: '所有内容以明文 Markdown 保存在你指定的本地文件夹中' }),
    el('button', {
      class: 'btn btn--tinted', type: 'button',
      html: icon('plus', 15) + '<span>写今天的日记</span>',
      style: 'margin-top:6px',
      onclick: () => bus.emit(EV.NEW),
    }),
  );
}

/* ========================= 模式 / 外观 ========================= */

function setMode(mode) {
  state.mode = mode;
  const app = document.getElementById('app');
  if (app) app.dataset.mode = mode;
  for (const b of refs.segmented.querySelectorAll('.segmented__item')) {
    b.classList.toggle('is-active', b.dataset.mode === mode);
  }
  if (mode !== 'edit') refreshPreview();
}

function renderChrome() {
  const d = state.draft;
  if (!d) return;

  refs.dateChip.innerHTML = icon('calendar', 14) + `<span>${formatFullDate(d.date)}</span>`;
  refs.moodChip.textContent = d.mood || '🙂';
  refs.moodChip.classList.toggle('is-active', !!d.mood);
  refs.weatherChip.textContent = d.weather || '☀️';
  refs.weatherChip.classList.toggle('is-active', !!d.weather);

  refs.pinBtn.classList.toggle('is-active', !!d.pinned);
  refs.pinBtn.style.color = d.pinned ? 'var(--mood)' : '';

  renderTags();
  setMode(state.mode);
}

function renderTags() {
  const d = state.draft;
  refs.tagWrap.innerHTML = '';
  for (const t of d.tags || []) {
    const pill = el('span', { class: 'pill pill--sm' }, [t]);
    pill.append(el('button', {
      class: 'pill__x', type: 'button', 'aria-label': `移除标签 ${t}`,
      html: icon('x', 11),
      onclick: () => {
        state.draft.tags = state.draft.tags.filter((x) => x !== t);
        renderTags(); markDirty();
      },
    }));
    refs.tagWrap.append(pill);
  }
  refs.tagWrap.append(el('button', {
    class: 'chip chip--muted', type: 'button', 'data-tip': '添加标签',
    html: icon('plus', 13) + '<span style="font-size:12px">标签</span>',
    onclick: openTagPicker,
  }));
}

/* ========================= 弹层 ========================= */

function pickEmoji(anchor, list, field) {
  const grid = el('div', { class: 'emoji-grid' });
  for (const e of list) {
    grid.append(el('button', {
      class: 'emoji-btn' + (state.draft?.[field] === e ? ' is-active' : ''),
      type: 'button', text: e,
      onclick: () => {
        state.draft[field] = state.draft[field] === e ? '' : e;
        renderChrome(); markDirty(); closePopover();
      },
    }));
  }
  popover(anchor, grid);
}

function openTagPicker() {
  const input = el('input', { class: 'input', placeholder: '输入标签后回车', style: 'width:100%' });
  const listBox = el('div', { class: 'stack', style: 'gap:2px;max-height:220px;overflow:auto;margin-top:8px' });

  const renderList = () => {
    listBox.innerHTML = '';
    const all = Library.allTags();
    if (!all.length) listBox.append(el('div', { class: 'muted', style: 'font-size:12px;padding:6px', text: '还没有标签' }));
    for (const t of all) {
      const on = (state.draft.tags || []).includes(t);
      listBox.append(el('button', {
        class: 'menu-item', type: 'button',
        html: icon(on ? 'check' : 'tag', 15) + `<span>${t}</span>`,
        onclick: () => {
          const cur = state.draft.tags || [];
          state.draft.tags = on ? cur.filter((x) => x !== t) : [...cur, t];
          renderTags(); renderList(); markDirty();
        },
      }));
    }
  };

  const add = () => {
    const v = input.value.trim().replace(/^#/, '');
    if (!v) return;
    if (!(state.draft.tags || []).includes(v)) {
      state.draft.tags = [...(state.draft.tags || []), v];
      renderTags(); renderList(); markDirty();
    }
    input.value = '';
  };

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  renderList();

  popover(refs.tagWrap.lastElementChild, el('div', { style: 'width:212px' }, [
    el('div', { class: 'row' }, [input, el('button', { class: 'btn btn--sm', type: 'button', text: '添加', onclick: add })]),
    listBox,
  ]));
}

function openMoreMenu() {
  const item = (ic, label, onclick, hint = '', danger = false) => el('button', {
    class: 'menu-item' + (danger ? ' menu-item--danger' : ''), type: 'button',
    html: icon(ic, 15) + `<span>${label}</span>` + (hint ? `<span class="menu-item__hint">${hint}</span>` : ''),
    onclick: () => { closePopover(); onclick(); },
  });

  popover(refs.moreBtn, el('div', { style: 'width:200px' }, [
    item('history', '版本历史', () => bus.emit(EV.ACTION_HISTORY)),
    item('template', '插入模板', () => bus.emit(EV.ACTION_TEMPLATE)),
    el('div', { class: 'menu-sep' }),
    item('fileText', '导出 Markdown', () => bus.emit(EV.ACTION_EXPORT_MD)),
    item('external', '导出 HTML', () => bus.emit(EV.ACTION_EXPORT_HTML)),
    item('copy', '复制 Markdown', async () => {
      try { await navigator.clipboard.writeText(refs.ta.value); toast('已复制到剪贴板', 'ok'); }
      catch { toast('复制失败，请手动选择', 'err'); }
    }),
    el('div', { class: 'menu-sep' }),
    item('maximize', '专注模式', () => bus.emit('focus:toggle'), '⌘⇧F'),
    item('trash', '删除本篇', () => bus.emit(EV.ACTION_DELETE), '', true),
  ]), { align: 'right' });
}

/* ========================= 保存 ========================= */

function setSaveState(kind) {
  const map = { saved: '已保存', dirty: '未保存', saving: '保存中…', error: '保存失败' };
  refs.savestate.dataset.state = kind;
  refs.savestate.querySelector('.savestate__text').textContent = map[kind] || '';
}

function markDirty() {
  if (!state.draft) return;
  state.dirty = true;
  setSaveState('dirty');
  updateStats();
  scheduleSave();
  schedulePreview();
}

async function save({ manual = false } = {}) {
  const d = state.draft;
  if (!d) return;
  if (!state.dirty && !manual) return;

  state.saving = true;
  setSaveState('saving');
  try {
    const changed = d.body !== lastSaved.body || d.title !== lastSaved.title;
    if (changed && lastSaved.body.trim()) {
      await Library.pushHistory({ ...d, body: lastSaved.body, title: lastSaved.title });
    }
    await Library.save(d);
    lastSaved = { title: d.title, body: d.body };
    state.dirty = false;
    setSaveState('saved');
    bus.emit(EV.ENTRIES);
    bus.emit(EV.SAVED, d);
    if (manual) toast('已保存', 'ok', 1300);
  } catch (err) {
    console.error(err);
    setSaveState('error');
    toast(`保存失败：${err.message}`, 'err', 4000);
  } finally {
    state.saving = false;
  }
}

/* ========================= 预览 / 统计 ========================= */

async function refreshPreview() {
  if (!refs.preview) return;
  const token = ++previewToken;
  const html = await renderWithAssets(refs.ta.value);
  if (token !== previewToken) return;
  refs.preview.innerHTML = html;
}

function updateStats() {
  const words = countWords(refs.ta.value);
  refs.wordcount.textContent = `${words} 字`;
  refs.readtime.textContent = `约 ${Math.max(1, Math.round(words / 300))} 分钟`;

  const goal = Math.max(1, state.goal || 500);
  const pct = clamp(words / goal, 0, 1);
  refs.ringValue.setAttribute('stroke-dashoffset', String(RING_C * (1 - pct)));
  refs.ringLabel.textContent = words >= goal ? '✓' : `${Math.round(pct * 100)}%`;
}

/* ========================= 图片落盘 ========================= */

async function handleImageFiles(files) {
  if (!state.draft) { toast('请先打开或新建一篇日记', 'err'); return; }
  let inserted = 0;
  for (const f of files) {
    try {
      const { path, deduped } = await saveImageFile(f);
      const alt = (f.name || '').replace(/\.[^.]+$/, '') || '图片';
      insertAtCursor(refs.ta, `![${alt}](${path})`);
      inserted++;
      if (deduped) toast('图片已存在，直接复用', 'info', 1600);
    } catch (err) {
      console.error(err);
      toast(`图片保存失败：${err.message}`, 'err');
    }
  }
  if (inserted) {
    state.draft.body = refs.ta.value;
    markDirty();
    toast(`已插入 ${inserted} 张图片到 assets/`, 'ok');
  }
}
