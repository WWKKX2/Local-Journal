/* ==========================================================================
   weight-chart.js — 体重 / BMI 折线图（手写 SVG，零依赖零网络）

   与 weight.js 分开的原因：图表是纯渲染，数据层是纯计算，两者的修改理由不同。
   合在一个文件里会同时逼近 600 行硬上限（见 CONTRIBUTING 的文件长度约定）。

   同一个函数既画体重也画 BMI，通过 getValue / axisText / tipText 注入差异，
   避免复制两份几乎一样的绘图代码。
   ========================================================================== */

import { addDays, toISODate } from './utils.js';
import {
  sortRecords, normalizeUnit, normalizeAgg, fromKg, formatWithUnit,
  periodLabel, parseTs, startOfDay,
} from './weight.js';

const SVG_W = 640;
const SVG_H = 220;
const PAD = { l: 44, r: 16, t: 16, b: 28 };
const PLOT_W = SVG_W - PAD.l - PAD.r;
const PLOT_H = SVG_H - PAD.t - PAD.b;

const axisNum = (n) => {
  const v = Number(n.toFixed(1));
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

/**
 * 生成折线图 SVG 字符串（纯函数，可在 Node 里单测）。
 *
 * 默认画体重；通过 getValue / axisText / tipText 可以改画别的指标（如 BMI）。
 *
 * 注意选项名不能叫 `valueOf`：任何普通对象都从 Object.prototype 继承了
 * `valueOf`，`typeof opts.valueOf === 'function'` 恒为真，会把内置函数当成取值器。
 *
 * @param {Array} points 记录（升序；也可以是 aggregatePoints 的聚合结果）
 * @param {{unit?:string, days?:number|null, now?:Date, agg?:string,
 *          getValue?:(p:object)=>number, axisText?:(v:number)=>string,
 *          tipText?:(v:number)=>string, ariaLabel?:string}} opts
 */
export function buildWeightSvg(points, opts = {}) {
  const list = sortRecords(points || []);
  if (!list.length) return '';

  const unit = normalizeUnit(opts.unit);
  const now = opts.now || new Date();
  const days = opts.days || null;
  const agg = normalizeAgg(opts.agg);

  const getValue = typeof opts.getValue === 'function' ? opts.getValue : (p) => p.kg;
  const axisText = typeof opts.axisText === 'function'
    ? opts.axisText : (v) => axisNum(fromKg(v, unit));
  const tipText = typeof opts.tipText === 'function'
    ? opts.tipText : (v) => formatWithUnit(v, unit);
  const ariaLabel = opts.ariaLabel || '体重变化折线图';

  // ---- x 轴范围 ----
  const firstD = parseTs(list[0].ts);
  const lastD = parseTs(list[list.length - 1].ts);
  let xStart;
  let xEnd;
  if (days && days > 0) {
    xStart = startOfDay(addDays(now, -(days - 1)));
    xEnd = now;
  } else {
    xStart = firstD;
    xEnd = lastD;
  }
  const spanMs = Math.max(1, xEnd - xStart);
  // 聚合点的周期起点可能落在区间外（例如「近 30 天」从周中开始，
  // 该周的周一在区间之前），夹到绘图区内，避免点跑到坐标轴外面。
  const xFor = (iso) => {
    const d = parseTs(iso);
    const x = PAD.l + ((d - xStart) / spanMs) * PLOT_W;
    return Math.min(SVG_W - PAD.r, Math.max(PAD.l, x));
  };

  // ---- y 轴范围：留 8% 余量；全等时上下各撑开一点 ----
  const vals = list.map(getValue).filter((v) => Number.isFinite(v));
  if (!vals.length) return '';
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 0.6) { lo -= 0.5; hi += 0.5; }
  const padY = (hi - lo) * 0.08;
  lo -= padY;
  hi += padY;
  const yFor = (v) => PAD.t + ((hi - v) / (hi - lo)) * PLOT_H;

  const parts = [];

  // ---- 横向网格 + y 轴刻度 ----
  const GRID = 4;
  for (let i = 0; i <= GRID; i++) {
    const v = hi - ((hi - lo) * i) / GRID;
    const y = yFor(v);
    parts.push(`<line x1="${PAD.l}" y1="${y.toFixed(1)}" x2="${SVG_W - PAD.r}" y2="${y.toFixed(1)}" stroke="var(--divider)" stroke-width="1"/>`);
    parts.push(`<text x="${PAD.l - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-3)">${axisText(v)}</text>`);
  }

  // ---- 面积 + 折线 ----
  if (list.length >= 2) {
    const d = list.map((p, i) => `${i ? 'L' : 'M'}${xFor(p.ts).toFixed(1)},${yFor(getValue(p)).toFixed(1)}`).join(' ');
    const yBottom = yFor(lo);
    parts.push(`<path class="mood-area" d="${d} L${xFor(list[list.length - 1].ts).toFixed(1)},${yBottom.toFixed(1)} L${xFor(list[0].ts).toFixed(1)},${yBottom.toFixed(1)} Z" fill="var(--accent-soft)" stroke="none"/>`);
    parts.push(`<path class="mood-line" pathLength="1" d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  // ---- 数据点 ----
  for (const p of list) {
    const d = parseTs(p.ts);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const shown = tipText(getValue(p));
    const tip = p.count && p.count > 1
      ? `${periodLabel(p.ts, agg)} · 平均 ${shown} · ${p.count} 次`
      : `${toISODate(d)} ${hm} · ${shown}`;
    parts.push(
      `<circle cx="${xFor(p.ts).toFixed(1)}" cy="${yFor(getValue(p)).toFixed(1)}" r="3.4" ` +
      `fill="var(--accent)" stroke="var(--bg-elevated)" stroke-width="1.6">` +
      `<title>${tip}</title></circle>`
    );
  }

  // ---- x 轴刻度：均匀取 5 个位置 ----
  for (let i = 0; i < 5; i++) {
    const t = xStart.getTime() + (spanMs * i) / 4;
    const d = new Date(t);
    const x = PAD.l + (PLOT_W * i) / 4;
    const anchor = i === 0 ? 'start' : i === 4 ? 'end' : 'middle';
    parts.push(`<text x="${x.toFixed(1)}" y="${SVG_H - 8}" text-anchor="${anchor}" font-size="10" fill="var(--text-3)">${d.getMonth() + 1}/${d.getDate()}</text>`);
  }

  return `<svg class="weight-chart__svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="${ariaLabel}">${parts.join('')}</svg>`;
}
