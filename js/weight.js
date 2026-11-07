/* ==========================================================================
   weight.js — 体重记录的**纯数据层**：单位换算、BMI、目标、区间统计、周月聚合

   设计要点：
   - **规范值永远是千克（kg）**。单位只影响「输入/显示」，不进存储。
     否则同一份数据里混着 kg 与斤，换个单位看就会全乱。
   - 1 斤 = 0.5 kg，即 1 kg = 2 斤。
   - 记录存 `weight.json`（与 journal.json 平级）。不塞进 journal.json：
     那是配置，每次改偏好都会整体重写，而体重是持续增长的数据。
   - 所有计算都是纯函数，不碰 DOM、不碰存储，便于在 Node 里单测。
   - 文件拆分：本文件只管算，读写文件在 weight-store.js，画图在 weight-chart.js。
   ========================================================================== */

import { uid, toISODateTime, toISODate, addDays } from './utils.js';

export const WEIGHT_FILE = 'weight.json';

/** 可选单位。perKg 表示「1 千克等于多少该单位」。 */
export const UNITS = [
  { id: 'kg', label: '千克', suffix: 'kg', perKg: 1, step: '0.1', digits: 1 },
  { id: 'jin', label: '斤', suffix: '斤', perKg: 2, step: '0.2', digits: 1 },
];

export const DEFAULT_UNIT = 'kg';

/** 合理范围（kg）。超出基本是输错了，直接拒绝比存进去更安全。 */
export const MIN_KG = 20;
export const MAX_KG = 300;

/** 身高合理范围（cm）。同样存规范值，单位只做展示。 */
export const MIN_HEIGHT_CM = 100;
export const MAX_HEIGHT_CM = 250;

/** 区间用字符串键存，避免 null 同时表示「全部」和「未设置」 */
export const RANGE_KEYS = ['30', '90', '365', 'all'];

export function normalizeRangeKey(key) {
  return RANGE_KEYS.includes(String(key)) ? String(key) : '30';
}

export function rangeDays(key) {
  return normalizeRangeKey(key) === 'all' ? null : Number(normalizeRangeKey(key));
}

export const METRICS = [
  { id: 'weight', label: '体重' },
  { id: 'bmi', label: 'BMI' },
];

export function normalizeMetric(m) {
  return m === 'bmi' ? 'bmi' : 'weight';
}

/* ========================= 单位换算 ========================= */

export function normalizeUnit(u) {
  return u === 'jin' ? 'jin' : 'kg';
}

export function unitMeta(u) {
  return UNITS.find((x) => x.id === normalizeUnit(u)) || UNITS[0];
}

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * 输入值（按 unit 计量）→ 千克。
 * 返回 null 表示非法（非数字或超出合理范围）。
 */
export function toKg(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const kg = round(n / unitMeta(unit).perKg, 2);
  if (kg < MIN_KG || kg > MAX_KG) return null;
  return kg;
}

/** 千克 → 按 unit 计量的数值 */
export function fromKg(kg, unit) {
  const n = Number(kg);
  if (!Number.isFinite(n)) return null;
  return round(n * unitMeta(unit).perKg, 2);
}

/** 千克 → 展示字符串（不带单位），默认 1 位小数 */
export function formatWeight(kg, unit, digits = unitMeta(unit).digits) {
  const v = fromKg(kg, unit);
  if (v === null) return '';
  return v.toFixed(digits).replace(/\.0+$/, '');
}

/** 千克 → 「65.4 kg」/「130.8 斤」 */
export function formatWithUnit(kg, unit) {
  const m = unitMeta(unit);
  return `${formatWeight(kg, unit)} ${m.suffix}`;
}

/** 带正负号的差值，用于「较上次」 */
export function formatDelta(deltaKg, unit) {
  if (deltaKg === null || deltaKg === undefined || !Number.isFinite(deltaKg)) return '—';
  const v = fromKg(Math.abs(deltaKg), unit);
  if (v === null) return '—';
  const sign = deltaKg > 0 ? '+' : deltaKg < 0 ? '−' : '';
  return `${sign}${v.toFixed(1).replace(/\.0+$/, '')}`;
}

/* ========================= 身高与 BMI ========================= */

/** 身高归一化（cm 整数）；非法返回 null */
export function toHeightCm(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const cm = Math.round(n);
  if (cm < MIN_HEIGHT_CM || cm > MAX_HEIGHT_CM) return null;
  return cm;
}

/**
 * BMI = kg / (m²)。缺身高或体重时返回 null。
 * 保留 1 位小数——再多也没有实际意义。
 */
export function bmiOf(kg, heightCm) {
  const h = Number(heightCm);
  const w = Number(kg);
  if (!Number.isFinite(h) || !Number.isFinite(w) || h <= 0 || w <= 0) return null;
  const m = h / 100;
  return round(w / (m * m), 1);
}

/**
 * BMI 分级用**中国标准**（WS/T 428-2013）：
 *   < 18.5 偏瘦 / 18.5–23.9 正常 / 24–27.9 超重 / ≥ 28 肥胖
 * 与 WHO 国际标准（25 / 30）不同，中文用户更常用前者。
 */
export const BMI_LEVELS = [
  { id: 'thin', label: '偏瘦', below: 18.5 },
  { id: 'normal', label: '正常', below: 24 },
  { id: 'over', label: '超重', below: 28 },
  { id: 'obese', label: '肥胖', below: Infinity },
];

/** 返回 BMI 分级对象；非法输入返回 null */
export function bmiCategory(bmi) {
  if (bmi === null || bmi === undefined) return null;
  const n = Number(bmi);
  if (!Number.isFinite(n)) return null;
  return BMI_LEVELS.find((l) => n < l.below) || BMI_LEVELS[BMI_LEVELS.length - 1];
}

/* ========================= 身高历史 =========================
   身高会变（长个子、测量误差修正），所以 BMI 曲线不能统一用「现在」的身高，
   否则改一次身高，整条历史曲线都会跟着变，看起来像体重全变了。
   ========================================================== */

/** 归一化身高历史：丢弃非法项，按时间升序 */
export function normalizeHeightHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    const cm = toHeightCm(it?.cm);
    const d = parseTs(it?.ts);
    if (cm === null || !d) continue;
    out.push({ ts: toISODateTime(d), cm });
  }
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}

/**
 * 取某时刻生效的身高：历史上**不晚于**该时刻的最后一条。
 * 若记录早于第一条身高记录，就用最早那条（总比没有强）。
 */
export function heightAt(ts, history, fallback = null) {
  const list = Array.isArray(history) ? history : [];
  const d = parseTs(ts);
  if (!d) return fallback;
  let hit = null;
  for (const h of list) {
    const hd = parseTs(h.ts);
    if (!hd) continue;
    if (hd <= d) hit = h.cm;
    else break;
  }
  if (hit !== null) return hit;
  return list.length ? list[0].cm : fallback;
}

/**
 * 把记录换算成 BMI 序列（保留 ts / count，便于和体重图共用聚合逻辑）。
 * 缺身高时返回空数组。
 */
export function bmiSeries(records, history, fallback) {
  const list = sortRecords(records || []);
  const out = [];
  for (const r of list) {
    const cm = heightAt(r.ts, history, fallback);
    const bmi = bmiOf(r.kg, cm);
    if (bmi === null) continue;
    out.push({ ts: r.ts, bmi, count: r.count || 1 });
  }
  return out;
}

/* ========================= 目标与完成度 ========================= */

/**
 * 目标完成度。
 * @param {number} startKg 起点体重（设定目标时的体重）
 * @param {number} currentKg 当前体重
 * @param {number} goalKg 目标体重
 * @returns {{ratio:number, percent:number, reached:boolean,
 *            remainingKg:number, direction:'down'|'up'|'keep'}|null}
 */
export function goalProgress(startKg, currentKg, goalKg) {
  // 先排掉空值：Number(null) === 0 是有限数，只靠 isFinite 会漏掉
  const raw = [startKg, currentKg, goalKg];
  if (raw.some((v) => v === null || v === undefined || v === '')) return null;

  const s = Number(startKg);
  const c = Number(currentKg);
  const g = Number(goalKg);
  if (![s, c, g].every(Number.isFinite)) return null;

  const total = s - g;          // >0 减重，<0 增重
  const done = s - c;
  let ratio;
  if (Math.abs(total) < 1e-9) {
    // 起点就是目标：只看现在是否到位
    ratio = Math.abs(c - g) <= 0.05 ? 1 : 0;
  } else {
    ratio = done / total;
  }
  ratio = Math.max(0, Math.min(1, ratio));

  const direction = g < s ? 'down' : g > s ? 'up' : 'keep';
  return {
    ratio,
    percent: Math.round(ratio * 100),
    reached: Math.abs(c - g) <= 0.05 || ratio >= 1,
    remainingKg: round(Math.abs(c - g), 2),
    direction,
  };
}

/** 面板显示偏好的归一化 */
export function normalizeView(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  return {
    range: normalizeRangeKey(v.range),
    agg: normalizeAgg(v.agg),
    metric: normalizeMetric(v.metric),
  };
}

/* ========================= 记录归一化 ========================= */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 解析时间戳。返回 null 表示无法解析（调用方应丢弃该条记录）。
 * 注意不要直接用 parseDate：它在解析失败时会**静默回退成「现在」**，
 * 对日记是合理兜底，对体重记录会把脏数据变成今天的数据，反而更糟。
 */
export function parseTs(value) {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (!value) return null;
  const s = String(value).trim();
  const m = s.match(DATE_ONLY);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

/** 单条记录归一化；非法返回 null */
export function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kg = Number(raw.kg);
  if (!Number.isFinite(kg) || kg < MIN_KG || kg > MAX_KG) return null;
  const d = parseTs(raw.ts);
  if (!d) return null;
  return {
    id: String(raw.id || uid()),
    ts: toISODateTime(d),
    kg: round(kg, 2),
  };
}

/** 按时间升序排序（同一时刻按 id 稳定排序，避免每次渲染顺序抖动） */
export function sortRecords(list) {
  return [...list].sort((a, b) => {
    const c = String(a.ts).localeCompare(String(b.ts));
    return c !== 0 ? c : String(a.id).localeCompare(String(b.id));
  });
}

/** 批量归一化：丢弃非法项并排序 */
export function normalizeRecords(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const rec = normalizeRecord(item);
    if (rec) out.push(rec);
  }
  return sortRecords(out);
}


/** 插入一条记录并保持升序（不修改原数组） */
export function insertRecord(records, rec) {
  return sortRecords([...(records || []), rec]);
}

/** 删除指定 id（不修改原数组） */
export function removeRecord(records, id) {
  return (records || []).filter((r) => r.id !== id);
}

/* ========================= 区间与统计 ========================= */

export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);

/**
 * 取区间内的记录（升序）。
 * @param {Array} records 全部记录
 * @param {number|null} days 最近 N 天（含今天）；null / 0 表示全部
 * @param {Date} now 参照时间（便于测试注入）
 */
export function seriesInRange(records, days, now = new Date()) {
  const list = sortRecords(records || []);
  if (!days || days <= 0) return list;
  const start = startOfDay(addDays(now, -(days - 1)));
  return list.filter((r) => {
    const d = parseTs(r.ts);
    return d ? d >= start : false;
  });
}

/* ========================= 周均 / 月均聚合 ========================= */

export const AGG_MODES = [
  { id: 'raw', label: '按次' },
  { id: 'week', label: '周均' },
  { id: 'month', label: '月均' },
];

export function normalizeAgg(mode) {
  return mode === 'week' || mode === 'month' ? mode : 'raw';
}

/** 所在周的周一 00:00（中文习惯：周一为一周之始） */
export function weekStart(value) {
  const t = parseTs(value);
  if (!t) return null;
  const offset = (t.getDay() + 6) % 7;   // 周一 = 0，周日 = 6
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() - offset, 0, 0, 0);
}

/** 所在月的 1 号 00:00 */
export function monthStart(value) {
  const t = parseTs(value);
  if (!t) return null;
  return new Date(t.getFullYear(), t.getMonth(), 1, 0, 0, 0);
}

/**
 * 把记录按周 / 月聚合成平均值。
 * - mode 为 raw 时原样返回（仍按时间升序）
 * - 聚合点的 ts 取**周期起点**，count 是参与的次数
 * - valueKey 指定对哪个字段求均值：体重用 'kg'，BMI 曲线用 'bmi'
 * - 统计量（当前体重等）不要用聚合结果，否则「当前」会变成上周平均
 */
export function aggregatePoints(points, mode, valueKey = 'kg') {
  const list = sortRecords(points || []);
  const agg = normalizeAgg(mode);
  if (agg === 'raw') return list;

  const buckets = new Map();
  for (const p of list) {
    const v = Number(p[valueKey]);
    if (!Number.isFinite(v)) continue;
    const start = agg === 'week' ? weekStart(p.ts) : monthStart(p.ts);
    if (!start) continue;
    const key = toISODate(start);
    if (!buckets.has(key)) buckets.set(key, { start, values: [], count: 0 });
    const b = buckets.get(key);
    b.values.push(v);
    b.count++;
  }

  return [...buckets.values()]
    .map((b) => ({
      ts: toISODateTime(b.start),
      [valueKey]: round(b.values.reduce((a, c) => a + c, 0) / b.values.length, 2),
      count: b.count,
    }))
    .sort((a, b) => a.ts.localeCompare(b.ts));
}

/** 聚合点的可读标签：10月13日当周 / 2026年10月 */
export function periodLabel(ts, mode) {
  const d = parseTs(ts);
  if (!d) return '';
  const agg = normalizeAgg(mode);
  if (agg === 'month') return `${d.getFullYear()}年${d.getMonth() + 1}月`;
  if (agg === 'week') return `${d.getMonth() + 1}月${d.getDate()}日当周`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * 统计量。空数组返回零值对象，便于界面直接渲染。
 * valueKey 指定统计哪个字段：体重用 'kg'，BMI 曲线用 'bmi'。
 * @returns {{count:number, current:number|null, first:number|null,
 *            lastDelta:number|null, totalDelta:number|null,
 *            min:number|null, max:number|null, avg:number|null}}
 */
export function statsOf(points, valueKey = 'kg') {
  const list = sortRecords(points || []);
  const val = (r) => Number(r[valueKey]);
  if (!list.length) {
    return {
      count: 0, current: null, first: null, lastDelta: null,
      totalDelta: null, min: null, max: null, avg: null,
    };
  }
  const kgs = list.map(val).filter((n) => Number.isFinite(n));
  if (!kgs.length) {
    return {
      count: 0, current: null, first: null, lastDelta: null,
      totalDelta: null, min: null, max: null, avg: null,
    };
  }
  const current = val(list[list.length - 1]);
  const first = val(list[0]);
  const lastDelta = list.length >= 2 ? current - val(list[list.length - 2]) : null;
  return {
    count: list.length,
    current,
    first,
    lastDelta,
    totalDelta: current - first,
    min: Math.min(...kgs),
    max: Math.max(...kgs),
    avg: kgs.reduce((a, b) => a + b, 0) / kgs.length,
  };
}
