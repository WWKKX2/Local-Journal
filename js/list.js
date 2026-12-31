/* ==========================================================================
   list.js — 中间栏：时间线列表 / 日历视图 / 回收站
   ========================================================================== */

import { state, bus, EV } from './store.js';
import { Library } from './library.js';
import { icon } from './icons.js';
import {
  el, relativeDay, formatClock, formatShortDate, formatFullDate,
  colorForTag, escapeHtml, pad2, toISODate,
} from './utils.js';
import { searchEntries, mark } from './search.js';
import { resolveAsset } from './images.js';
import { confirmDialog, toast } from './dialogs.js';

let refs = {};
let renderToken = 0;

/* 入场瀑布只在「用户导航」（首次挂载 / 切视图 / 换筛选 / 搜索）时播放；
   保存触发的重渲染签名不变，绝不重放，避免每次落盘列表都闪一遍。 */
let lastSig = '';
let freshRender = false;
let freshTimer = 0;
let staggerIdx = 0;

export const List = {
  mount,
  render,
  setActive,
  stripContainer: () => refs.strip,
};

/* ========================= 构建 ========================= */

function mount() {
  const pane = document.getElementById('listpane');
  pane.innerHTML = '';

  refs.title = el('h2', { class: 'listpane__title', text: '全部日记' });

  refs.viewSeg = el('div', { class: 'segmented' }, [
    el('button', {
      class: 'segmented__item', type: 'button', dataset: { view: 'timeline' },
      'data-tip': '时间线', html: icon('list', 14), onclick: () => setView('timeline'),
    }),
    el('button', {
      class: 'segmented__item', type: 'button', dataset: { view: 'calendar' },
      'data-tip': '日历', html: icon('calendar', 14), onclick: () => setView('calendar'),
    }),
  ]);

  refs.bigCalBtn = el('button', {
    class: 'iconbtn', type: 'button', 'data-tip': '大日历',
    html: icon('grid', 16), onclick: () => bus.emit(EV.BIGCAL, 'open'),
  });

  refs.newBtn = el('button', {
    class: 'iconbtn', type: 'button', 'data-tip': '新建日记  ⌘N',
    html: icon('plus', 17), onclick: () => bus.emit(EV.NEW),
  });

  refs.searchInput = el('input', {
    type: 'search', placeholder: '搜索日记内容…', 'aria-label': '搜索',
    autocomplete: 'off',
  });
  refs.searchClear = el('button', {
    class: 'searchbox__clear', type: 'button', 'aria-label': '清空搜索',
    html: icon('x', 13), hidden: true,
    onclick: () => { refs.searchInput.value = ''; refs.searchClear.hidden = true; setQuery(''); },
  });

  refs.searchInput.addEventListener('input', () => {
    refs.searchClear.hidden = !refs.searchInput.value;
    setQuery(refs.searchInput.value);
  });

  const head = el('div', { class: 'listpane__head' }, [
    el('div', { class: 'listpane__title-row' }, [refs.title, el('div', { class: 'listpane__tools' }, [refs.bigCalBtn, refs.viewSeg, refs.newBtn])]),
    el('div', { class: 'searchbox' }, [el('span', { class: 'searchbox__icon', html: icon('search', 15) }), refs.searchInput, refs.searchClear]),
  ]);

  refs.strip = el('div');
  refs.body = el('div', { class: 'listpane__body scroll-y' });

  pane.append(head, refs.strip, refs.body);
  setView(state.view, false);
}

function setView(v, doRender = true) {
  state.view = v;
  for (const b of refs.viewSeg.querySelectorAll('.segmented__item')) {
    b.classList.toggle('is-active', b.dataset.view === v);
  }
  if (doRender) render();
}

let queryTimer = 0;
function setQuery(q) {
  state.query = q;
  clearTimeout(queryTimer);
  queryTimer = setTimeout(() => render(), 160);
}

/* ========================= 渲染 ========================= */

function render() {
  if (!refs.body) return;
  renderTitle();
  refs.strip.hidden = !!(state.query || state.view !== 'timeline');
  refs.body.innerHTML = '';

  const sig = [state.view, state.query, state.activeTag, state.activeNotebook, state.pinnedOnly].join('|');
  freshRender = sig !== lastSig;
  lastSig = sig;
  staggerIdx = 0;
  refs.body.classList.toggle('is-fresh', freshRender);
  clearTimeout(freshTimer);
  if (freshRender) {
    freshTimer = setTimeout(() => {
      if (refs.body) refs.body.classList.remove('is-fresh');
    }, 900);
  }

  if (state.view === 'trash') { renderTrash(); return; }
  if (state.view === 'calendar') { renderCalendar(); return; }
  renderTimeline();
}

function renderTitle() {
  refs.title.textContent = headerTitle();
}

/**
 * 只更新「当前选中」高亮，不重建列表。
 * 选中日记是高频操作，而列表内容并未变化——整表重建纯属浪费，
 * 是此前可感知卡顿的主要来源之一。
 */
function setActive(id) {
  if (!refs.body) return;
  for (const node of refs.body.querySelectorAll('.entry')) {
    node.classList.toggle('is-active', node.dataset.id === id);
  }
}

function headerTitle() {
  if (state.view === 'trash') return '回收站';
  if (state.view === 'calendar') return '日历';
  if (state.query) return `搜索「${state.query}」`;
  if (state.pinnedOnly) return '置顶';
  if (state.activeTag) return `#${state.activeTag}`;
  if (state.activeNotebook !== 'all') return state.activeNotebook;
  return '全部日记';
}

function baseFiltered() {
  let list = Library.entries.slice();
  if (state.activeNotebook !== 'all') list = list.filter((e) => e.notebook === state.activeNotebook);
  if (state.activeTag) list = list.filter((e) => (e.tags || []).includes(state.activeTag));
  if (state.pinnedOnly) list = list.filter((e) => e.pinned);
  return list;
}

/* ========================= 时间线 ========================= */

function renderTimeline() {
  const q = state.query.trim();

  if (q) {
    const results = searchEntries(q);
    if (!results.length) return empty(refs.body, 'search', `没有找到包含「${q}」的日记`, '试试其它关键词，或换个标签筛选');
    const info = el('div', { class: 'daygroup__label', text: `找到 ${results.length} 篇` });
    refs.body.append(info);
    for (const r of results) refs.body.append(entryCard(r.entry, q, r.snippet));
    return;
  }

  const list = baseFiltered();
  if (!list.length) {
    return empty(refs.body, 'feather',
      Library.entries.length ? '这里还没有日记' : '还没有任何日记',
      Library.entries.length ? '换个日记本或标签看看' : '点击右上角 + 开始写第一篇');
  }

  const pinned = list.filter((e) => e.pinned);
  const rest = list.filter((e) => !e.pinned);

  if (pinned.length) {
    refs.body.append(el('div', { class: 'daygroup__label', text: '置顶' }));
    for (const e of pinned) refs.body.append(entryCard(e));
  }

  const groups = new Map();
  for (const e of rest) {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(e);
  }
  const dates = [...groups.keys()].sort((a, b) => b.localeCompare(a));

  for (const d of dates) {
    refs.body.append(el('div', { class: 'daygroup__label', text: `${relativeDay(d)} · ${groups.get(d).length} 篇` }));
    for (const e of groups.get(d)) refs.body.append(entryCard(e));
  }
}

/* ========================= 条目卡片 =========================
   「日历撕页」式卡片：左侧衬线大日期 + 虚线撕口，右侧标题 / 摘要 / 元信息。
   data-tilt="soft" 交给 fx.js 做微倾斜与指针高光，日期页 translateZ 浮得更高。 */

function entryCard(e, q = '', snippet = '') {
  const node = el('button', {
    class: 'entry' + (state.activeId === e.id ? ' is-active' : '') +
           (e.date === toISODate() ? ' is-today' : ''),
    type: 'button', dataset: { id: e.id, tilt: 'soft' },
    style: freshRender ? `--i:${Math.min(staggerIdx++, 10)}` : null,
    onclick: () => bus.emit(EV.SELECT, e),
  });

  const leaf = el('div', { class: 'entry__leaf' }, [
    el('div', { class: 'entry__day', text: String(Number(e.date.slice(8, 10)) || '') }),
    el('div', { class: 'entry__mon', text: `${Number(e.date.slice(5, 7)) || ''}月` }),
  ]);
  const body = el('div', { class: 'entry__body' });

  const top = el('div', { class: 'entry__top' });
  if (e.pinned) top.append(el('span', { class: 'entry__pin', html: icon('pin', 13) }));
  top.append(el('div', {
    class: 'entry__title',
    html: q ? mark(e.title || '无标题', q) : escapeHtml(e.title || '无标题'),
  }));
  top.append(el('span', { class: 'entry__time', text: e.updated ? formatClock(e.updated) : '' }));
  body.append(top);

  const text = snippet || e.excerpt;
  if (text) body.append(el('div', { class: 'entry__excerpt', html: q ? mark(text, q) : escapeHtml(text) }));

  const meta = el('div', { class: 'entry__meta' });
  if (e.mood) meta.append(el('span', { class: 'entry__emoji', text: e.mood }));
  if (e.weather) meta.append(el('span', { class: 'entry__emoji', text: e.weather }));
  for (const t of (e.tags || []).slice(0, 3)) {
    meta.append(el('span', {
      class: 'pill pill--sm',
      style: `color:${colorForTag(t)};background:${colorForTag(t)}1f`,
      text: t,
    }));
  }
  if ((e.tags || []).length > 3) meta.append(el('span', { class: 'muted', style: 'font-size:11px', text: `+${e.tags.length - 3}` }));
  if (e.notebook && e.notebook !== Library.config.notebooks[0]) {
    meta.append(el('span', { class: 'pill pill--sm', text: e.notebook }));
  }
  if (meta.childElementCount) body.append(meta);

  if (e.images && e.images.length) {
    const thumb = el('img', { class: 'entry__thumb', alt: '', loading: 'lazy' });
    resolveAsset(e.images[0]).then((url) => { if (url) thumb.src = url; else thumb.remove(); });
    body.append(thumb);
  }

  node.append(leaf, body);
  return node;
}

/* ========================= 日历 ========================= */

function renderCalendar() {
  const view = state.calMonth;
  const year = view.getFullYear();
  const month = view.getMonth();
  // 必须用「今天」的真实日期。曾经写成 `${view.year}-${view.month}-${today.getDate()}`，
  // 于是翻到任意月份时，该月与今天同号的那一天都会被错误地标成「今天」。
  const todayISO = toISODate();

  const counts = new Map();
  for (const e of Library.entries) counts.set(e.date, (counts.get(e.date) || 0) + 1);

  const cal = el('div', { class: 'cal' });

  const monthLabel = el('div', { class: 'cal__month', text: `${year} 年 ${month + 1} 月` });
  cal.append(el('div', { class: 'cal__head' }, [
    monthLabel,
    el('div', { class: 'cal__nav' }, [
      el('button', { class: 'iconbtn iconbtn--sm', type: 'button', html: icon('chevronLeft', 15), onclick: () => shiftMonth(-1) }),
      el('button', { class: 'iconbtn iconbtn--sm', type: 'button', 'data-tip': '回到本月', html: icon('target2', 15), onclick: () => { state.calMonth = new Date(); state.calSelected = null; render(); } }),
      el('button', { class: 'iconbtn iconbtn--sm', type: 'button', html: icon('chevronRight', 15), onclick: () => shiftMonth(1) }),
    ]),
  ]));

  const grid = el('div', { class: 'cal__grid' });
  for (const d of ['日', '一', '二', '三', '四', '五', '六']) {
    grid.append(el('div', { class: 'cal__dow', text: d }));
  }

  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();
  const selected = state.calSelected;

  const cell = (day, isoDate, isOut) => {
    const c = el('button', {
      class: 'cal__day' + (isOut ? ' is-out' : '') +
             (isoDate === todayISO && !isOut ? ' is-today' : '') +
             (isoDate === selected ? ' is-selected' : ''),
      type: 'button', text: String(day),
      onclick: () => { state.calSelected = isoDate; render(); },
    });
    const n = counts.get(isoDate) || 0;
    if (n) {
      const dots = el('div', { class: 'cal__dots' });
      for (let k = 0; k < Math.min(n, 3); k++) dots.append(el('span', { class: 'cal__dot' }));
      c.append(dots);
    }
    return c;
  };

  for (let i = firstDow - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    const d = new Date(year, month - 1, day);
    grid.append(cell(day, `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(day)}`, true));
  }
  for (let day = 1; day <= daysInMonth; day++) {
    grid.append(cell(day, `${year}-${pad2(month + 1)}-${pad2(day)}`, false));
  }
  const tail = (7 - ((firstDow + daysInMonth) % 7)) % 7;
  for (let day = 1; day <= tail; day++) {
    const d = new Date(year, month + 1, day);
    grid.append(cell(day, `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(day)}`, true));
  }

  cal.append(grid);
  refs.body.append(cal);

  // 选中日的日记
  const sel = state.calSelected;
  const dayEntries = sel
    ? Library.entries.filter((e) => e.date === sel)
    : Library.entries.filter((e) => e.date.startsWith(`${year}-${pad2(month + 1)}`));

  const label = sel ? formatFullDate(sel) : `${month + 1} 月共 ${dayEntries.length} 篇`;
  refs.body.append(el('div', { class: 'daygroup__label', text: label }));

  if (!dayEntries.length) {
    refs.body.append(el('div', { class: 'empty', style: 'height:auto;padding:26px 12px' }, [
      el('div', { class: 'empty__desc', text: sel ? '这一天还没有日记' : '这个月还没有日记' }),
      el('button', {
        class: 'btn btn--tinted btn--sm', type: 'button', text: sel ? '补写这一天' : '写今天的日记',
        onclick: () => bus.emit(EV.NEW, sel || undefined),
      }),
    ]));
    return;
  }
  for (const e of dayEntries) refs.body.append(entryCard(e));
}

function shiftMonth(delta) {
  const d = state.calMonth;
  state.calMonth = new Date(d.getFullYear(), d.getMonth() + delta, 1);
  state.calSelected = null;
  render();
}

/* ========================= 回收站 ========================= */

async function renderTrash() {
  const token = ++renderToken;
  const list = await Library.listTrash();
  if (token !== renderToken) return;

  const bar = el('div', { class: 'row', style: 'padding:6px 6px 10px' }, [
    el('span', { class: 'muted', style: 'font-size:12px', text: `${list.length} 篇 · 超过 30 天自动清理` }),
    el('div', { class: 'grow' }),
    list.length ? el('button', {
      class: 'btn btn--sm btn--danger', type: 'button', text: '清空回收站',
      onclick: async () => {
        const ok = await confirmDialog({
          title: '清空回收站？', danger: true, confirmText: '彻底删除',
          message: `将永久删除 ${list.length} 篇日记，此操作不可撤销。`,
        });
        if (!ok) return;
        for (const t of list) await Library.purge(t.path);
        toast('回收站已清空', 'ok');
        render();
      },
    }) : null,
  ]);
  refs.body.append(bar);

  if (!list.length) {
    return empty(refs.body, 'trash', '回收站是空的', '删除的日记会先放到这里，30 天内都可以还原');
  }

  for (const t of list) {
    const card = el('div', { class: 'card', style: 'margin-bottom:8px;padding:12px' }, [
      el('div', { class: 'entry__title', text: t.title || '无标题' }),
      el('div', { class: 'muted', style: 'font-size:11.5px;margin:4px 0 10px', text: `删除于 ${t.deleted ? t.deleted.replace('T', ' ').slice(0, 16) : '未知'}` }),
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn--sm', type: 'button', html: icon('undo', 14) + '<span>还原</span>',
          onclick: async () => { await Library.restore(t); toast('已还原', 'ok'); bus.emit(EV.ENTRIES); render(); },
        }),
        el('button', {
          class: 'btn btn--sm btn--danger', type: 'button', html: icon('trash', 14) + '<span>彻底删除</span>',
          onclick: async () => {
            const ok = await confirmDialog({ title: '彻底删除？', danger: true, confirmText: '删除', message: `「${t.title || '无标题'}」将被永久删除，无法恢复。` });
            if (!ok) return;
            await Library.purge(t.path);
            toast('已永久删除', 'ok');
            render();
          },
        }),
      ]),
    ]);
    refs.body.append(card);
  }
}

/* ========================= 空状态 ========================= */

function empty(host, ic, title, desc) {
  host.append(el('div', { class: 'empty' }, [
    el('div', { class: 'empty__icon', html: icon(ic, 24) }),
    el('div', { class: 'empty__title', text: title }),
    el('div', { class: 'empty__desc', text: desc }),
  ]));
}
