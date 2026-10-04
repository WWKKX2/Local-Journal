/* ==========================================================================
   insights.js — P1 增强：那年今日 / 连续记录 / 写作热力图 / 随机回顾
   ========================================================================== */

import { Library } from './library.js';
import { bus, EV, state } from './store.js';
import { icon } from './icons.js';
import { el, toISODate, addDays, escapeHtml, excerpt } from './utils.js';
import { openModal, toast } from './dialogs.js';

const HEAT_WEEKS = 26;

export const Insights = { renderStrip, openHeatmap, random, streak, onThisDay };

/* ========================= 数据 ========================= */

function wordsByDate() {
  const map = new Map();
  for (const e of Library.entries) {
    map.set(e.date, (map.get(e.date) || 0) + (e.words || 0));
  }
  return map;
}

/** 连续记录天数（今天没写则从昨天往前算） */
function streak() {
  const dates = new Set(Library.entries.map((e) => e.date));
  const today = toISODate();
  let cursor = dates.has(today) ? new Date() : addDays(new Date(), -1);
  if (!dates.has(toISODate(cursor))) return 0;

  let n = 0;
  while (dates.has(toISODate(cursor))) {
    n++;
    cursor = addDays(cursor, -1);
  }
  return n;
}

/** 那年今日：同月同日、不同年份 */
function onThisDay() {
  const now = new Date();
  const mmdd = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return Library.entries
    .filter((e) => e.date.slice(5) === mmdd && Number(e.date.slice(0, 4)) < now.getFullYear())
    .sort((a, b) => b.date.localeCompare(a.date));
}

function totals() {
  let words = 0;
  for (const e of Library.entries) words += e.words || 0;
  return { words, count: Library.entries.length, days: new Set(Library.entries.map((e) => e.date)).size };
}

/* ========================= 顶部回顾条 ========================= */

function renderStrip(container) {
  if (!container) return;
  container.innerHTML = '';
  if (!Library.entries.length) return;

  const box = el('div', { style: 'padding:0 6px 10px;display:flex;flex-direction:column;gap:8px' });

  const otd = onThisDay();
  if (otd.length) {
    const e = otd[0];
    const years = new Date().getFullYear() - Number(e.date.slice(0, 4));
    box.append(el('button', {
      class: 'card', type: 'button',
      style: 'text-align:left;cursor:pointer;padding:12px;border-color:rgba(0,122,255,.28);background:var(--accent-soft)',
      html: `<div class="row" style="gap:6px;margin-bottom:5px;color:var(--accent);font-size:11.5px;font-weight:600">
               ${icon('sparkles', 13)}<span>${years} 年前的今天</span></div>
             <div style="font-size:13.5px;font-weight:600;margin-bottom:3px">${escapeHtml(e.title || '无标题')}</div>
             <div style="font-size:12px;color:var(--text-2);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${escapeHtml(excerpt(e.body, 70))}</div>`,
      onclick: () => bus.emit(EV.SELECT, e),
    }));
  }

  const t = totals();
  const s = streak();

  box.append(el('div', { class: 'card', style: 'padding:12px' }, [
    el('div', { class: 'row', style: 'gap:0' }, [
      statBlock(s, '连续记录', '天'),
      statBlock(t.count, '累计', '篇'),
      statBlock(t.words, '累计', '字'),
    ]),
    el('div', { class: 'row', style: 'gap:6px;margin-top:11px' }, [
      el('button', {
        class: 'btn btn--sm btn--tinted', type: 'button', style: 'flex:1',
        html: icon('shuffle', 14) + '<span>随机回顾</span>',
        onclick: () => random(),
      }),
      el('button', {
        class: 'btn btn--sm', type: 'button', style: 'flex:1',
        html: icon('flame', 14) + '<span>热力图</span>',
        onclick: () => openHeatmap(),
      }),
    ]),
  ]));

  container.append(box);
}

function statBlock(value, label, unit) {
  return el('div', { style: 'flex:1;text-align:center' }, [
    el('div', { style: 'font-size:19px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums' }, [
      document.createTextNode(String(value)),
      el('span', { style: 'font-size:11px;font-weight:500;color:var(--text-3);margin-left:2px', text: unit }),
    ]),
    el('div', { style: 'font-size:11px;color:var(--text-3);margin-top:1px', text: label }),
  ]);
}

/* ========================= 随机回顾 ========================= */

function random() {
  const pool = Library.entries.filter((e) => e.body && e.body.trim());
  if (!pool.length) { toast('还没有可回顾的日记', 'info'); return; }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  bus.emit(EV.SELECT, pick);
  toast('随机回顾一篇', 'info', 1400);
}

/* ========================= 热力图 ========================= */

function openHeatmap() {
  const counts = wordsByDate();
  const goal = Math.max(1, state.goal || 500);
  const today = new Date();

  // 对齐到本周日，往前推 HEAT_WEEKS 周
  const end = addDays(today, 6 - today.getDay());
  const start = addDays(end, -(HEAT_WEEKS * 7 - 1));

  const grid = el('div', { class: 'heat' });
  const monthRow = el('div', { style: 'display:flex;gap:3px;margin-bottom:4px' });

  let cursor = new Date(start);
  let lastMonth = -1;

  for (let w = 0; w < HEAT_WEEKS; w++) {
    const col = el('div', { class: 'heat__col' });
    for (let d = 0; d < 7; d++) {
      const iso = toISODate(cursor);
      const words = counts.get(iso) || 0;
      const future = cursor > today;
      const lv = words === 0 ? 0 : words >= goal ? 4 : words >= goal * 0.6 ? 3 : words >= goal * 0.3 ? 2 : 1;

      const cell = el('div', {
        class: 'heat__cell',
        dataset: { lv: String(lv) },
        style: future ? 'opacity:.25' : '',
        'data-tip': `${iso} · ${words} 字`,
      });
      col.append(cell);
      cursor = addDays(cursor, 1);
    }
    grid.append(col);

    const m = addDays(start, w * 7).getMonth();
    if (m !== lastMonth) {
      lastMonth = m;
      monthRow.append(el('div', {
        style: 'width:11px;font-size:10px;color:var(--text-3);white-space:nowrap;overflow:visible',
        text: `${m + 1}月`,
      }));
    } else {
      monthRow.append(el('div', { style: 'width:11px' }));
    }
  }

  const t = totals();
  const s = streak();
  const activeDays = [...counts.values()].filter((v) => v > 0).length;

  const legend = el('div', { class: 'row', style: 'gap:5px;justify-content:flex-end;margin-top:10px;font-size:11px;color:var(--text-3)' }, [
    el('span', { text: '少' }),
    ...[0, 1, 2, 3, 4].map((lv) => el('div', { class: 'heat__cell', dataset: { lv: String(lv) } })),
    el('span', { text: '多' }),
  ]);

  const modal = openModal({
    title: '写作热力图',
    wide: true,
    body: el('div', {}, [
      el('div', { class: 'row', style: 'gap:0;margin-bottom:16px' }, [
        statBlock(s, '当前连续', '天'),
        statBlock(t.days, '有记录', '天'),
        statBlock(activeDays, '近半年活跃', '天'),
        statBlock(t.words, '累计', '字'),
      ]),
      el('div', { style: 'font-size:12px;color:var(--text-3);margin-bottom:6px', text: `最近 ${HEAT_WEEKS} 周` }),
      monthRow,
      grid,
      legend,
    ]),
    footer: [el('button', { class: 'btn', type: 'button', text: '关闭', onclick: () => modal.close() })],
  });
}
