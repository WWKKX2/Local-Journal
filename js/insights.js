/* ==========================================================================
   insights.js — P1 增强：那年今日 / 连续记录 / 写作热力图 / 随机回顾
   ========================================================================== */

import { Library } from './library.js';
import { bus, EV, state } from './store.js';
import { icon } from './icons.js';
import { el, toISODate, addDays, parseDate, escapeHtml, excerpt } from './utils.js';
import { openModal, toast } from './dialogs.js';

const HEAT_WEEKS = 26;

export const Insights = { renderStrip, openHeatmap, openMoodTrend, random, streak, onThisDay };

/** 供测试使用（纯数据 / 纯字符串生成 / 无副作用的 DOM 组装） */
export { MOOD_SCORE, moodPoints, moodLabel, buildMoodSvg, buildMoodChart };

/* ========================= 心情量化 =========================
   把编辑器的 10 个心情表情映射到 1–5 分，用于画趋势折线。
   分值只影响「同一张图里的相对高低」，不代表绝对的心理评估。
   ========================= */

const MOOD_SCORE = {
  '🤩': 5.0,  // 兴奋
  '🥰': 4.7,  // 甜蜜
  '😄': 4.5,  // 开心
  '🙂': 4.0,  // 平静偏好
  '😴': 3.2,  // 疲惫但安稳
  '😐': 3.0,  // 一般
  '😮💨': 2.5, // 无奈
  '😔': 2.0,  // 低落
  '😡': 1.5,  // 生气
  '😢': 1.2,  // 难过
};

/** 按分值从高到低排列，用于分布条 */
const MOOD_ORDER = Object.keys(MOOD_SCORE).sort((a, b) => MOOD_SCORE[b] - MOOD_SCORE[a]);

function moodLabel(score) {
  if (score >= 4.5) return '很棒';
  if (score >= 3.5) return '不错';
  if (score >= 2.8) return '一般';
  if (score >= 2.0) return '低落';
  return '很难过';
}

/* ========================= 数据 ========================= */

function wordsByDate() {
  const map = new Map();
  for (const e of Library.entries) {
    map.set(e.date, (map.get(e.date) || 0) + (e.words || 0));
  }
  return map;
}

/**
 * 连续记录天数（今天没写则从昨天往前算）
 *
 * 这里刻意加了步数上限：这个循环曾经因为 `addDays()` 对 Date 入参算错日期
 * （永远返回同一天）而**死循环**，把主线程卡死、整个页面「未响应」。
 * 日期计算再出问题也只会让数字不准，绝不该让 UI 挂掉。
 */
const MAX_STREAK = 10000;   // 约 27 年，足够覆盖任何真实使用

function streak() {
  const dates = new Set(Library.entries.map((e) => e.date));
  const today = toISODate();
  let cursor = dates.has(today) ? new Date() : addDays(new Date(), -1);
  if (!dates.has(toISODate(cursor))) return 0;

  let n = 0;
  while (dates.has(toISODate(cursor)) && n < MAX_STREAK) {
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
      el('button', {
        class: 'btn btn--sm', type: 'button', style: 'flex:1',
        html: icon('smile', 14) + '<span>心情趋势</span>',
        onclick: () => openMoodTrend(),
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

/* ========================= 心情趋势图 ========================= */

const MOOD_RANGES = [
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
  { days: 365, label: '近一年' },
];

/** 把区间内有心情的日记按天聚合为 { iso, score, count }[]，按日期升序 */
function moodPoints(days) {
  const end = new Date();
  const start = addDays(end, -(days - 1));
  const startISO = toISODate(start);
  const endISO = toISODate(end);

  const byDate = new Map();
  for (const e of Library.entries) {
    const s = MOOD_SCORE[e.mood];
    if (s === undefined) continue;
    if (e.date < startISO || e.date > endISO) continue;
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(s);
  }

  return [...byDate.entries()]
    .map(([iso, arr]) => ({ iso, score: arr.reduce((a, b) => a + b, 0) / arr.length, count: arr.length }))
    .sort((a, b) => a.iso.localeCompare(b.iso));
}

const SVG_W = 640;
const SVG_H = 200;
const PAD = { l: 34, r: 14, t: 14, b: 28 };
const PLOT_W = SVG_W - PAD.l - PAD.r;
const PLOT_H = SVG_H - PAD.t - PAD.b;
const SCORE_MIN = 1;
const SCORE_MAX = 5;

const yFor = (score) => PAD.t + ((SCORE_MAX - score) / (SCORE_MAX - SCORE_MIN)) * PLOT_H;
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);

/**
 * 生成心情趋势折线图的 SVG 字符串。
 * 纯函数（只依赖传入的 points 与 days），因此可以在 Node 里单测，
 * 也便于单独渲染预览。项目零依赖、零网络，故不使用任何图表库。
 *
 * 折线只连接「相隔不超过 maxGap 天」的相邻记录点：
 * 跨越大段空白的部分断开，避免把两个月的空档画成一条连续上升的线。
 */
function buildMoodSvg(points, days) {
  const end = new Date();
  const start = addDays(end, -(days - 1));
  const span = Math.max(1, days - 1);
  const xFor = (iso) => PAD.l + (daysBetween(start, iso) / span) * PLOT_W;

  // 断开阈值：区间越长，允许的间隔越大
  // （30 天 → 3 天；90 天 → 5 天；一年 → 18 天）
  const maxGap = Math.max(3, Math.round(days / 20));

  const segs = [];
  let cur = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (daysBetween(points[i - 1].iso, points[i].iso) <= maxGap) cur.push(points[i]);
    else { segs.push(cur); cur = [points[i]]; }
  }
  segs.push(cur);

  const yBottom = yFor(SCORE_MIN);
  const parts = [];

  // 横向网格与分值刻度
  for (let s = SCORE_MIN; s <= SCORE_MAX; s++) {
    const y = yFor(s);
    parts.push(`<line x1="${PAD.l}" y1="${y.toFixed(1)}" x2="${SVG_W - PAD.r}" y2="${y.toFixed(1)}" stroke="var(--divider)" stroke-width="1"/>`);
    parts.push(`<text x="${PAD.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-3)">${s}</text>`);
  }

  // 折线 + 面积
  for (const seg of segs) {
    if (seg.length >= 2) {
      const d = seg.map((p, i) => `${i ? 'L' : 'M'}${xFor(p.iso).toFixed(1)},${yFor(p.score).toFixed(1)}`).join(' ');
      parts.push(`<path d="${d} L${xFor(seg[seg.length - 1].iso).toFixed(1)},${yBottom.toFixed(1)} L${xFor(seg[0].iso).toFixed(1)},${yBottom.toFixed(1)} Z" fill="var(--accent-soft)" stroke="none"/>`);
      parts.push(`<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
  }

  // 数据点（含原生 title 提示）
  for (const p of points) {
    parts.push(
      `<circle cx="${xFor(p.iso).toFixed(1)}" cy="${yFor(p.score).toFixed(1)}" r="3.6" ` +
      `fill="var(--accent)" stroke="var(--bg-elevated)" stroke-width="1.6">` +
      `<title>${p.iso} · ${p.score.toFixed(1)} 分 · ${p.count} 篇</title></circle>`
    );
  }

  // 时间轴刻度（均匀取 5 个位置）
  for (let i = 0; i < 5; i++) {
    const idx = Math.round((i * span) / 4);
    const d = addDays(start, idx);
    const x = PAD.l + (idx / span) * PLOT_W;
    const anchor = i === 0 ? 'start' : i === 4 ? 'end' : 'middle';
    parts.push(`<text x="${x.toFixed(1)}" y="${SVG_H - 8}" text-anchor="${anchor}" font-size="10" fill="var(--text-3)">${d.getMonth() + 1}/${d.getDate()}</text>`);
  }

  return `<svg class="mood-chart__svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="心情趋势折线图">${parts.join('')}</svg>`;
}

function buildMoodChart(days) {
  const points = moodPoints(days);

  if (!points.length) {
    return el('div', { class: 'empty', style: 'height:auto;padding:34px 12px' }, [
      el('div', { class: 'empty__icon', html: icon('heart', 24) }),
      el('div', { class: 'empty__title', text: '这段时间还没有心情记录' }),
      el('div', { class: 'empty__desc', text: '在日记顶部点心情表情选一个，就会出现在趋势图里' }),
    ]);
  }

  const end = new Date();
  const svg = buildMoodSvg(points, days);

  // ---- 统计 ----
  const all = points.reduce((n, p) => n + p.count, 0);
  const avg = points.reduce((n, p) => n + p.score * p.count, 0) / all;
  const best = points.reduce((a, b) => (b.score > a.score ? b : a));
  const worst = points.reduce((a, b) => (b.score < a.score ? b : a));

  const stat = (value, label, unit = '') => el('div', { style: 'flex:1;text-align:center' }, [
    el('div', { style: 'font-size:19px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums' }, [
      document.createTextNode(String(value)),
      unit ? el('span', { style: 'font-size:11px;font-weight:500;color:var(--text-3);margin-left:2px', text: unit }) : null,
    ]),
    el('div', { style: 'font-size:11px;color:var(--text-3);margin-top:1px', text: label }),
  ]);

  // ---- 分布 ----
  const counts = new Map();
  for (const e of Library.entries) {
    if (MOOD_SCORE[e.mood] === undefined) continue;
    if (e.date < toISODate(addDays(end, -(days - 1)))) continue;
    counts.set(e.mood, (counts.get(e.mood) || 0) + 1);
  }
  const maxCount = Math.max(1, ...counts.values());
  const dist = el('div', { class: 'mood-dist' });
  for (const m of MOOD_ORDER) {
    const n = counts.get(m) || 0;
    if (!n) continue;
    dist.append(el('div', { class: 'mood-dist__row' }, [
      el('span', { class: 'mood-dist__emoji', text: m }),
      el('span', { class: 'mood-dist__bar' }, [
        el('span', {
          class: 'mood-dist__fill',
          style: `width:${Math.round((n / maxCount) * 100)}%`,
        }),
      ]),
      el('span', { class: 'mood-dist__num', text: String(n) }),
    ]));
  }

  const wrap = el('div', { class: 'stack', style: 'gap:14px' });
  wrap.append(
    el('div', { class: 'row', style: 'gap:0' }, [
      stat(avg.toFixed(1), '平均心情', '/5'),
      stat(points.length, '有记录', '天'),
      stat(best.iso.slice(5), '最好的一天', ''),
      stat(worst.iso.slice(5), '最低的一天', ''),
    ]),
    el('div', { class: 'mood-chart' }, [
      el('div', { class: 'mood-chart__legend' }, [
        el('span', { text: `心情走势 · ${moodLabel(avg)}（越高越好）` }),
      ]),
      el('div', { class: 'mood-chart__svgwrap', html: svg }),
    ]),
    el('div', {}, [
      el('div', { style: 'font-size:12px;color:var(--text-3);margin-bottom:8px', text: '心情分布' }),
      dist,
    ]),
  );
  return wrap;
}

function openMoodTrend() {
  let range = 30;

  const seg = el('div', { class: 'segmented' });
  for (const r of MOOD_RANGES) {
    seg.append(el('button', {
      class: 'segmented__item' + (r.days === range ? ' is-active' : ''), type: 'button',
      dataset: { days: String(r.days) },
      text: r.label,
      onclick: () => { range = r.days; renderRange(); },
    }));
  }

  const chartBox = el('div');
  const renderRange = () => {
    for (const b of seg.querySelectorAll('.segmented__item')) {
      b.classList.toggle('is-active', Number(b.dataset.days) === range);
    }
    chartBox.innerHTML = '';
    chartBox.append(buildMoodChart(range));
  };
  renderRange();

  const modal = openModal({
    title: '心情趋势',
    wide: true,
    body: el('div', { class: 'stack', style: 'gap:14px' }, [
      el('div', { class: 'row' }, [seg, el('div', { class: 'grow' })]),
      chartBox,
    ]),
    footer: [el('button', { class: 'btn', type: 'button', text: '关闭', onclick: () => modal.close() })],
  });
}

