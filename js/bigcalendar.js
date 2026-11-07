/* ==========================================================================
   bigcalendar.js — 全屏大日历模式
   铺满视口展示整月，每格显示当天的日记标题、天气与心情
   交互：点格子 → 该日详情气泡（列出当天所有日记 + 写这一天）
        ← → 切换月份 / ↑ ↓ 切换年份 / T 回到今天 / Esc 关闭

   注意：open() / close() 只改变自身显隐，不再向外 emit 切换事件。
   切换由外部通过 bus.emit(EV.BIGCAL, 'open' | 'close') 触发，
   避免「emit → toggle → emit」的递归回环（曾导致无法退出与卡死）。
   ========================================================================== */

import { Library } from './library.js';
import { bus, EV, state } from './store.js';
import { icon } from './icons.js';
import { el, toISODate, pad2, formatFullDate } from './utils.js';
import { popover, closePopover, toast } from './dialogs.js';

const DOW = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MAX_ITEMS = 3;

let refs = {};
let root = null;
let cursor = new Date();
let onDocKey = null;

export const BigCalendar = { mount, open, close, toggle, isOpen, render, buildMonthGrid };

/* ==========================================================================
   纯数据层：生成某个月的日历网格（可单测，不碰 DOM）
   ========================================================================== */

/**
 * @param {number} year  完整年份
 * @param {number} month 0–11
 * @param {Array<object>} entries 全部日记（不必预先过滤）
 * @returns {{cells: Array<object>, weeks: number, monthCount: number, monthWords: number}}
 *   cell = { iso, day, inMonth, isToday, isWeekend, entries }
 */
export function buildMonthGrid(year, month, entries = []) {
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const weeks = Math.ceil((firstDow + daysInMonth) / 7);
  const todayISO = toISODate();

  // 按日期归组；同一天内：置顶在前，其余按更新时间升序（保持书写顺序）
  const byDate = new Map();
  for (const e of entries) {
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return String(a.updated).localeCompare(String(b.updated));
    });
  }

  const cells = [];
  let monthCount = 0;
  let monthWords = 0;

  for (let i = 0; i < weeks * 7; i++) {
    // 第 i 格相对本月 1 日的偏移是 (i - firstDow)；
    // 注意 Date 的「日」从 1 起算，0 表示上个月最后一天，所以要写成 1 + i - firstDow
    const d = new Date(year, month, 1 + i - firstDow);
    const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const inMonth = d.getMonth() === month;
    const dayEntries = byDate.get(iso) || [];

    if (inMonth) {
      monthCount += dayEntries.length;
      for (const e of dayEntries) monthWords += e.words || 0;
    }

    cells.push({
      iso,
      day: d.getDate(),
      inMonth,
      isToday: iso === todayISO,
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      entries: dayEntries,
    });
  }

  return { cells, weeks, monthCount, monthWords };
}

/* ==========================================================================
   挂载与渲染
   ========================================================================== */

function mount() {
  if (root) return;

  refs.title = el('h2', { class: 'bigcal__title' });
  refs.sub = el('span', { class: 'bigcal__sub' });

  const navBtn = (ic, tip, fn) => el('button', {
    class: 'iconbtn', type: 'button', 'data-tip': tip, 'aria-label': tip,
    html: icon(ic, 17), onclick: fn,
  });

  refs.head = el('header', { class: 'bigcal__head' }, [
    refs.title,
    refs.sub,
    el('div', { class: 'bigcal__spacer' }),
    el('div', { class: 'bigcal__nav' }, [
      navBtn('chevronsLeft', '上一年', () => shift(-12)),
      navBtn('chevronLeft', '上一月', () => shift(-1)),
      el('button', { class: 'btn btn--sm', type: 'button', text: '今天', onclick: goToday }),
      navBtn('chevronRight', '下一月', () => shift(1)),
      navBtn('chevronsRight', '下一年', () => shift(12)),
    ]),
    el('div', { class: 'bigcal__vsep' }),
    navBtn('x', '关闭  Esc', () => bus.emit(EV.BIGCAL, 'close')),
  ]);

  refs.dow = el('div', { class: 'bigcal__dow' }, DOW.map((d, i) =>
    el('span', { class: i === 0 || i === 6 ? 'is-weekend' : '', text: d })));

  refs.grid = el('div', { class: 'bigcal__grid' });

  refs.foot = el('div', { class: 'bigcal__foot' }, [
    refs.stat = el('span'),
    el('div', { class: 'bigcal__foot-keys' }, [
      el('span', { html: `${keyHint('←')}${keyHint('→')} 切换月份` }),
      el('span', { html: `${keyHint('↑')}${keyHint('↓')} 切换年份` }),
      el('span', { html: `${keyHint('T')} 回到今天` }),
      el('span', { html: `${keyHint('Esc')} 关闭` }),
    ]),
  ]);

  root = el('div', {
    class: 'bigcal', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': '全屏日历',
  }, [
    refs.head,
    el('div', { class: 'bigcal__body' }, [refs.dow, refs.grid, refs.foot]),
  ]);

  document.body.append(root);

  bus.on(EV.ENTRIES, () => { if (isOpen()) render(); });
}

function keyHint(text) {
  return `<span class="kbd" style="margin-right:3px">${text}</span>`;
}

/* ========================= 开关 ========================= */

function isOpen() { return !!root && !root.hidden; }

function open() {
  mount();
  const base = state.calMonth instanceof Date ? state.calMonth : new Date();
  cursor = new Date(base.getFullYear(), base.getMonth(), 1);
  root.hidden = false;
  state.bigcalOpen = true;
  render();
  onDocKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    let handled = true;
    switch (e.key) {
      case 'Escape': bus.emit(EV.BIGCAL, 'close'); break;
      case 'ArrowLeft': shift(-1); break;
      case 'ArrowRight': shift(1); break;
      case 'ArrowUp': shift(-12); break;
      case 'ArrowDown': shift(12); break;
      default:
        if (e.key.toLowerCase() === 't') goToday();
        else handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  document.addEventListener('keydown', onDocKey, true);
}

function close() {
  if (!isOpen()) return;
  closePopover();
  root.hidden = true;
  state.bigcalOpen = false;
  if (onDocKey) {
    document.removeEventListener('keydown', onDocKey, true);
    onDocKey = null;
  }
}

/**
 * 显式开关：'open' / 'close' / undefined（未指定则按当前状态取反）
 * 幂等：已是目标状态时不做任何事，因此反复点击不会产生副作用。
 */
function toggle(mode) {
  if (mode === 'open') { if (!isOpen()) open(); return; }
  if (mode === 'close') { if (isOpen()) close(); return; }
  isOpen() ? close() : open();
}

/* ========================= 导航 ========================= */

function shift(months) {
  cursor = new Date(cursor.getFullYear(), cursor.getMonth() + months, 1);
  render();
}

function goToday() {
  const now = new Date();
  cursor = new Date(now.getFullYear(), now.getMonth(), 1);
  render();
}

/* ========================= 渲染 ========================= */

function render() {
  if (!root) return;

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const grid = buildMonthGrid(year, month, Library.entries);

  refs.title.textContent = `${year} 年 ${month + 1} 月`;
  refs.sub.textContent = grid.monthCount
    ? `${grid.monthCount} 篇 · ${grid.monthWords.toLocaleString('zh-CN')} 字`
    : '还没有日记';

  refs.grid.style.gridTemplateRows = `repeat(${grid.weeks}, minmax(0, 1fr))`;
  refs.grid.innerHTML = '';
  for (const cell of grid.cells) refs.grid.append(cellNode(cell));

  refs.stat.textContent = grid.monthCount
    ? `本月共 ${grid.monthCount} 篇，点任意日期查看详情`
    : '点任意日期开始写';
}

function cellNode(cell) {
  const classes = ['bigcal__cell'];
  if (!cell.inMonth) classes.push('is-out');
  if (cell.isToday) classes.push('is-today');
  if (cell.isWeekend) classes.push('is-weekend');

  const node = el('button', {
    class: classes.join(' '),
    type: 'button',
    dataset: { iso: cell.iso },
    'aria-label': formatFullDate(cell.iso),
    onclick: () => openDay(node, cell),
  });

  const first = cell.entries[0];
  const emoji = first ? `${first.weather || ''}${first.mood || ''}`.trim() : '';

  node.append(el('div', { class: 'bigcal__top' }, [
    el('span', { class: 'bigcal__daynum', text: String(cell.day) }),
    emoji ? el('span', { class: 'bigcal__emoji', text: emoji }) : null,
  ]));

  if (cell.entries.length) {
    const list = el('div', { class: 'bigcal__list' });
    for (const e of cell.entries.slice(0, MAX_ITEMS)) {
      list.append(el('div', { class: 'bigcal__item' + (e.pinned ? ' is-pinned' : '') }, [
        el('span', { class: 'bigcal__item-title', text: e.title || '无标题' }),
      ]));
    }
    node.append(list);
    if (cell.entries.length > MAX_ITEMS) {
      node.append(el('div', { class: 'bigcal__more', text: `还有 ${cell.entries.length - MAX_ITEMS} 篇` }));
    }
  } else if (cell.inMonth) {
    node.append(el('div', { class: 'bigcal__hint', text: '＋ 写这一天' }));
  }

  return node;
}

/* ========================= 日详情气泡 ========================= */

function openDay(anchor, cell) {
  const items = [
    el('div', { class: 'bigcal__pop-date', text: formatFullDate(cell.iso) }),
  ];

  for (const e of cell.entries) {
    items.push(el('button', {
      class: 'menu-item', type: 'button',
      onclick: () => { closePopover(); bus.emit(EV.BIGCAL, 'close'); bus.emit(EV.SELECT, e); },
    }, [
      el('span', { html: icon('fileText', 15) }),
      el('span', { class: 'grow', text: e.title || '无标题' }),
      e.pinned ? el('span', { html: icon('pin', 13), style: 'color:var(--mood)' }) : null,
    ]));
  }

  if (cell.entries.length) items.push(el('div', { class: 'menu-sep' }));

  items.push(el('button', {
    class: 'menu-item', type: 'button',
    onclick: async () => {
      closePopover();
      const entry = await Library.create({ date: cell.iso });
      await Library.save(entry);
      bus.emit(EV.ENTRIES);
      bus.emit(EV.BIGCAL, 'close');
      bus.emit(EV.SELECT, entry);
      toast('已新建日记', 'ok', 1400);
    },
  }, [
    el('span', { html: icon('plus', 15) }),
    el('span', { class: 'grow', text: cell.entries.length ? '再写一篇' : '写这一天' }),
  ]));

  popover(anchor, el('div', { class: 'bigcal__pop' }, items), { gap: 4 });
}
