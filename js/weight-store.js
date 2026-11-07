/* ==========================================================================
   weight-store.js — weight.json 的读写与默认结构

   单独成文件的原因：数据模型（weight.js）是纯函数、可单测；
   这一层负责碰文件系统，改动理由不同。合在一起会顶到 600 行上限。

   文件结构：
     {
       version, unit, heightCm, heightHistory,
       goalKg, goalStartKg, goalStartTs,
       view: { range, agg, metric },
       records: [{ id, ts, kg }]
     }
   ========================================================================== */

import { Storage } from './storage.js';
import { uid, toISODateTime } from './utils.js';
import {
  WEIGHT_FILE, DEFAULT_UNIT, MIN_KG, MAX_KG,
  normalizeUnit, toKg, toHeightCm, normalizeHeightHistory,
  normalizeRecords, normalizeView, parseTs, sortRecords,
  insertRecord, removeRecord, bmiOf, heightAt,
} from './weight.js';

export const DEFAULT_WEIGHT = {
  version: 1,
  unit: DEFAULT_UNIT,
  heightCm: null,
  /** 身高变更历史（升序）。BMI 曲线要按记录当时的升高来算。 */
  heightHistory: [],
  /** 目标体重（kg）。goalStartKg 是设定目标时的体重，用来算完成度。 */
  goalKg: null,
  goalStartKg: null,
  goalStartTs: null,
  /** 面板显示偏好，跟着 weight.json 走 */
  view: { range: '30', agg: 'raw', metric: 'weight' },
  records: [],
};

/** 解析 weight.json 文本；任何异常都回落到空数据，不让坏文件卡住启动 */
export function parseWeightFile(raw) {
  const base = structuredClone(DEFAULT_WEIGHT);
  if (!raw) return base;
  try {
    const p = JSON.parse(raw);
    const goalKg = toKg(p?.goalKg, 'kg');
    const startKg = toKg(p?.goalStartKg, 'kg');
    const startTs = parseTs(p?.goalStartTs);
    return {
      version: 1,
      unit: normalizeUnit(p?.unit),
      heightCm: toHeightCm(p?.heightCm),
      heightHistory: normalizeHeightHistory(p?.heightHistory),
      goalKg,
      // 起点体重只在「目标有效」时保留，否则一并清掉，避免留下半截状态
      goalStartKg: goalKg === null ? null : startKg,
      goalStartTs: goalKg === null || !startTs ? null : toISODateTime(startTs),
      view: normalizeView(p?.view),
      records: normalizeRecords(p?.records),
    };
  } catch {
    return base;
  }
}

export const Weight = {
  /** @type {typeof DEFAULT_WEIGHT} */
  data: structuredClone(DEFAULT_WEIGHT),

  async load() {
    const raw = await Storage.readText(WEIGHT_FILE, null).catch(() => null);
    this.data = parseWeightFile(raw);
    return this.data;
  },

  save() {
    return Storage.writeText(WEIGHT_FILE, JSON.stringify(this.data, null, 2));
  },

  get records() {
    return this.data.records;
  },

  get unit() {
    return this.data.unit;
  },

  get heightCm() {
    return this.data.heightCm;
  },

  get heightHistory() {
    return this.data.heightHistory;
  },

  get goalKg() {
    return this.data.goalKg;
  },

  get view() {
    return this.data.view;
  },

  /** 当前 BMI（缺身高或没有记录时返回 null） */
  get bmi() {
    const list = this.data.records;
    if (!list.length) return null;
    const last = list[list.length - 1];
    return bmiOf(last.kg, heightAt(last.ts, this.data.heightHistory, this.data.heightCm));
  },

  /**
   * 记住身高。会同时往 heightHistory 追加一条（值没变就不重复记），
   * 这样 BMI 历史曲线用的是「当时的升高」，而不是「现在」的。
   * 传 null / 空串表示清除——连历史一起清掉，否则 BMI 会从旧记录里「借」回身高，
   * 用户明明清了却还能看到 BMI。
   */
  async setHeight(value) {
    const cm = value === null || value === '' || value === undefined
      ? null : toHeightCm(value);
    this.data.heightCm = cm;

    if (cm === null) {
      this.data.heightHistory = [];
    } else {
      const hist = this.data.heightHistory;
      const last = hist[hist.length - 1];
      if (!last || last.cm !== cm) {
        hist.push({ ts: toISODateTime(new Date()), cm });
      }
    }
    await this.save();
    return cm;
  },

  /**
   * 设定目标体重。value 按 unit 计量（默认用上次记住的单位）；
   * 传 null / 空串清除目标。同时快照「当前体重」作为起点，用于算完成度。
   * @returns {number|null|undefined} kg / null=已清除 / undefined=非法
   */
  async setGoal(value, unit = this.data.unit) {
    if (value === null || value === '' || value === undefined) {
      this.data.goalKg = null;
      this.data.goalStartKg = null;
      this.data.goalStartTs = null;
      await this.save();
      return null;
    }

    const kg = toKg(value, unit);
    if (kg === null) return undefined;   // undefined = 非法，调用方提示

    const list = this.data.records;
    this.data.goalKg = kg;
    this.data.goalStartKg = list.length ? list[list.length - 1].kg : null;
    this.data.goalStartTs = toISODateTime(new Date());
    await this.save();
    return kg;
  },

  /** 记住面板显示偏好（区间 / 聚合 / 指标） */
  async setView(patch) {
    this.data.view = normalizeView({ ...this.data.view, ...(patch || {}) });
    await this.save();
    return this.data.view;
  },

  /** 记住用户上次选的输入单位 */
  async setUnit(unit) {
    this.data.unit = normalizeUnit(unit);
    await this.save();
    return this.data.unit;
  },

  /**
   * 新增一条。value 按 unit 计量。
   *
   * **同一分钟内的重复提交会覆盖而不是追加**：连点两下「记录」不该产生两条
   * 一模一样的记录。返回 replaced 让界面能提示「已更新」。
   *
   * @returns {{ok:boolean, reason?:string, record?:object, replaced?:boolean}}
   */
  async add({ value, unit, ts } = {}) {
    const kg = toKg(value, unit);
    if (kg === null) return { ok: false, reason: 'value' };

    const d = ts ? parseTs(ts) : new Date();
    if (!d) return { ok: false, reason: 'time' };

    const stamp = toISODateTime(d);
    const minuteKey = stamp.slice(0, 16);   // YYYY-MM-DDTHH:mm
    const existing = this.data.records.find((r) => String(r.ts).slice(0, 16) === minuteKey);

    this.data.unit = normalizeUnit(unit);

    if (existing) {
      // 同一时刻：只改数值，保留原 id 与顺序
      existing.kg = kg;
      this.data.records = sortRecords(this.data.records);
      await this.save();
      return { ok: true, record: { ...existing }, replaced: true };
    }

    const record = { id: uid(), ts: stamp, kg };
    this.data.records = insertRecord(this.data.records, record);
    await this.save();
    return { ok: true, record, replaced: false };
  },

  async remove(id) {
    this.data.records = removeRecord(this.data.records, id);
    await this.save();
  },

  /** 清空全部（供「清空日记库」调用） */
  async clear() {
    this.data = structuredClone(DEFAULT_WEIGHT);
    await this.save();
  },
};

/** 供界面提示用 */
export { MIN_KG, MAX_KG };
