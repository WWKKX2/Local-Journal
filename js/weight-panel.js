/* ==========================================================================
   weight-panel.js — 体重记录面板（录入 + 目标 + 图表 + 列表）

   交互约定：
   - 数值按当前单位输入，**存库永远换算成千克**（见 weight.js 的说明）
   - 切换单位时，输入框里已经填好的数字会同步换算，
     避免「本来想记 65.4 kg，切到斤后变成 65.4 斤 = 32.7 kg」这种错。
   - 新增 / 删除后立即重算图表与统计，不需要手动刷新。
   - 区间、聚合方式、指标（体重/BMI）会存进 weight.json 的 view，
     下次打开保持上次的选择。
   ========================================================================== */

import { el, toISODateTime, parseDate } from './utils.js';
import { openModal, toast, confirmDialog } from './dialogs.js';
import { icon } from './icons.js';
import {
  UNITS, unitMeta, normalizeUnit, toKg, formatWeight,
  formatWithUnit, formatDelta, seriesInRange, statsOf,
  toHeightCm, bmiOf, bmiCategory, AGG_MODES, aggregatePoints,
  MIN_HEIGHT_CM, MAX_HEIGHT_CM, MIN_KG, MAX_KG,
  normalizeView, rangeDays, METRICS, bmiSeries, goalProgress,
} from './weight.js';
import { Weight } from './weight-store.js';
import { buildWeightSvg } from './weight-chart.js';

const RANGES = [
  { key: '30', label: '近 30 天' },
  { key: '90', label: '近 90 天' },
  { key: '365', label: '近一年' },
  { key: 'all', label: '全部' },
];

/** 供 <input type="datetime-local"> 用的本地时间串：YYYY-MM-DDTHH:mm */
function nowLocalInput() {
  return toISODateTime(new Date()).slice(0, 16);
}

/** 2026-10-17T08:30:00+08:00 → 「10月17日 08:30」 */
function fmtWhen(ts) {
  const d = parseDate(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

export function openWeightPanel() {
  /* ---------------- 初始状态：读上次的显示偏好 ---------------- */
  const saved = normalizeView(Weight.view);
  let rangeKey = saved.range;
  let agg = saved.agg;
  let metric = saved.metric;
  let unit = normalizeUnit(Weight.unit);

  // 没有身高却记着 BMI 指标 → 回落到体重，避免一打开就是空图
  if (metric === 'bmi' && Weight.heightCm === null) metric = 'weight';

  const days = () => rangeDays(rangeKey);
  const saveView = () => { Weight.setView({ range: rangeKey, agg, metric }).catch(() => {}); };

  /* ---------------- 录入区 ---------------- */

  const numInput = el('input', {
    class: 'input weight-input', type: 'number', inputmode: 'decimal',
    step: unitMeta(unit).step, min: '0', placeholder: '体重',
    'aria-label': '体重数值',
  });

  const unitSeg = el('div', { class: 'segmented weight-unit' });
  const timeInput = el('input', {
    class: 'input weight-time', type: 'datetime-local',
    value: nowLocalInput(), step: '60', 'aria-label': '测量时间',
  });

  const renderUnitSeg = () => {
    unitSeg.innerHTML = '';
    for (const u of UNITS) {
      unitSeg.append(el('button', {
        class: 'segmented__item' + (u.id === unit ? ' is-active' : ''),
        type: 'button', text: u.label,
        onclick: () => switchUnit(u.id),
      }));
    }
  };

  /** 切换单位：输入框与目标框里已填的数值同步换算，并重绘展示区 */
  function switchUnit(next) {
    const n = normalizeUnit(next);
    if (n === unit) return;

    const raw = numInput.value.trim();
    if (raw !== '') {
      const kg = toKg(raw, unit);
      if (kg !== null) numInput.value = formatWeight(kg, n);
    }
    const graw = goalInput.value.trim();
    if (graw !== '') {
      const gkg = toKg(graw, unit);
      if (gkg !== null) goalInput.value = formatWeight(gkg, n);
    }

    unit = n;
    numInput.setAttribute('step', unitMeta(unit).step);
    goalUnit.textContent = unitMeta(unit).suffix;
    Weight.setUnit(unit).catch(() => {});
    renderUnitSeg();
    refresh();   // 统计格与列表都按单位显示，必须重绘
  }

  let busy = false;
  const addBtn = el('button', {
    class: 'btn btn--primary weight-add', type: 'button',
    html: icon('plus', 15) + '<span>记录</span>',
  });

  addBtn.addEventListener('click', async () => {
    if (busy) return;              // 防连点：连点两下不该产生两条记录
    busy = true;
    addBtn.disabled = true;
    try {
      const res = await Weight.add({ value: numInput.value, unit, ts: timeInput.value });
      if (!res.ok) {
        toast(res.reason === 'time' ? '测量时间无法识别' : `请输入 ${MIN_KG}–${MAX_KG} kg 之间的体重`, 'err');
        return;
      }
      toast(
        res.replaced
          ? `已更新该时刻的记录：${formatWithUnit(res.record.kg, unit)}`
          : `已记录 ${formatWithUnit(res.record.kg, unit)}`,
        'ok', 1600,
      );
      numInput.value = '';
      timeInput.value = nowLocalInput();
      refresh();
    } finally {
      busy = false;
      addBtn.disabled = false;
    }
  });

  // 回车即记录
  numInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); }
  });

  const form = el('div', { class: 'weight-form' }, [
    numInput,
    unitSeg,
    timeInput,
    addBtn,
  ]);

  /* ---------------- 身高 / 目标 ---------------- */

  const heightInput = el('input', {
    class: 'input weight-height', type: 'number', inputmode: 'numeric',
    min: String(MIN_HEIGHT_CM), max: String(MAX_HEIGHT_CM), step: '1',
    value: Weight.heightCm ? String(Weight.heightCm) : '',
    placeholder: '身高', 'aria-label': '身高（厘米）',
  });

  const goalInput = el('input', {
    class: 'input weight-goal-input', type: 'number', inputmode: 'decimal',
    step: unitMeta(unit).step, min: '0',
    value: Weight.goalKg !== null ? formatWeight(Weight.goalKg, unit) : '',
    placeholder: '目标', 'aria-label': '目标体重',
  });
  const goalUnit = el('span', { class: 'weight-height-row__unit', text: unitMeta(unit).suffix });
  const heightHint = el('span', {
    class: 'weight-height-row__hint',
    text: Weight.heightCm ? '' : '填身高可算 BMI',
  });

  heightInput.addEventListener('change', async () => {
    const raw = heightInput.value.trim();
    const cm = raw === '' ? null : toHeightCm(raw);
    if (raw !== '' && cm === null) {
      toast(`身高请填 ${MIN_HEIGHT_CM}–${MAX_HEIGHT_CM} cm`, 'err', 2200);
      heightInput.value = Weight.heightCm ? String(Weight.heightCm) : '';
      return;
    }
    await Weight.setHeight(cm);
    heightHint.textContent = Weight.heightCm ? '' : '填身高可算 BMI';
    if (Weight.heightCm === null && metric === 'bmi') {
      metric = 'weight';
      saveView();
    }
    renderMetricSeg();
    toast(cm ? `身高已记为 ${cm} cm` : '已清除身高', 'ok', 1600);
    refresh();
  });

  goalInput.addEventListener('change', async () => {
    const raw = goalInput.value.trim();
    const res = await Weight.setGoal(raw === '' ? null : raw, unit);
    if (raw !== '' && res === undefined) {
      toast(`目标请填 ${MIN_KG}–${MAX_KG} kg 之间的体重`, 'err', 2200);
      goalInput.value = Weight.goalKg !== null ? formatWeight(Weight.goalKg, unit) : '';
      return;
    }
    if (raw === '') {
      toast('已清除目标', 'ok', 1500);
    } else {
      toast(`目标设为 ${formatWithUnit(res, unit)}`, 'ok', 1600);
    }
    refresh();
  });

  const metaRow = el('div', { class: 'weight-meta-row' }, [
    el('div', { class: 'weight-meta' }, [
      el('span', { class: 'weight-height-row__label', text: '身高' }),
      heightInput,
      el('span', { class: 'weight-height-row__unit', text: 'cm' }),
    ]),
    el('div', { class: 'weight-meta' }, [
      el('span', { class: 'weight-height-row__label', text: '目标' }),
      goalInput,
      goalUnit,
    ]),
    heightHint,
  ]);

  /* ---------------- 目标进度 ---------------- */

  const goalBox = el('div', { class: 'weight-goal' });

  function renderGoal(st) {
    goalBox.innerHTML = '';
    const goalKg = Weight.goalKg;
    if (goalKg === null || !st.count) { goalBox.hidden = true; return; }

    // 起点优先用「设定目标时的体重」，没有就用区间内第一条
    const start = Number.isFinite(Number(Weight.data.goalStartKg))
      ? Number(Weight.data.goalStartKg) : st.first;
    const p = goalProgress(start, st.current, goalKg);
    if (!p) { goalBox.hidden = true; return; }

    goalBox.hidden = false;
    goalBox.append(
      el('div', { class: 'weight-goal__head' }, [
        el('span', { class: 'weight-goal__label', text: `目标 ${formatWithUnit(goalKg, unit)}` }),
        el('span', { class: 'weight-goal__pct', text: `${p.percent}%` }),
      ]),
      el('div', { class: 'weight-goal__bar' }, [
        el('span', {
          class: 'weight-goal__fill' + (p.reached ? ' is-done' : ''),
          style: `width:${p.percent}%`,
        }),
      ]),
      el('div', { class: 'weight-goal__foot' }, [
        el('span', {
          class: 'weight-goal__remain',
          text: p.reached
            ? '已达成目标'
            : `还差 ${formatWithUnit(p.remainingKg, unit)}`,
        }),
        el('span', {
          class: 'weight-goal__from',
          text: `起点 ${formatWithUnit(start, unit)}`,
        }),
      ]),
    );
  }

  /* ---------------- 区间 / 聚合 / 指标 ---------------- */

  const rangeSeg = el('div', { class: 'segmented' });
  const renderRangeSeg = () => {
    rangeSeg.innerHTML = '';
    for (const r of RANGES) {
      rangeSeg.append(el('button', {
        class: 'segmented__item' + (r.key === rangeKey ? ' is-active' : ''),
        type: 'button', text: r.label,
        onclick: () => { rangeKey = r.key; renderRangeSeg(); saveView(); refresh(); },
      }));
    }
  };

  const aggSeg = el('div', { class: 'segmented weight-agg' });
  const renderAggSeg = () => {
    aggSeg.innerHTML = '';
    for (const m of AGG_MODES) {
      aggSeg.append(el('button', {
        class: 'segmented__item' + (m.id === agg ? ' is-active' : ''),
        type: 'button', text: m.label,
        onclick: () => { agg = m.id; renderAggSeg(); saveView(); refresh(); },
      }));
    }
  };

  const metricSeg = el('div', { class: 'segmented weight-metric' });
  const renderMetricSeg = () => {
    metricSeg.innerHTML = '';
    const hasHeight = Weight.heightCm !== null;
    for (const m of METRICS) {
      const disabled = m.id === 'bmi' && !hasHeight;
      metricSeg.append(el('button', {
        class: 'segmented__item' + (m.id === metric ? ' is-active' : ''),
        type: 'button', text: m.label,
        disabled,
        title: disabled ? '先填身高才能看 BMI' : '',
        onclick: () => {
          if (disabled) return;
          metric = m.id;
          renderMetricSeg();
          saveView();
          refresh();
        },
      }));
    }
  };

  /* ---------------- 图表 / 统计 / 列表 ---------------- */

  const statsBox = el('div', { class: 'weight-stats' });
  const chartBox = el('div', { class: 'weight-chart' });
  const listBox = el('div', { class: 'weight-list' });

  const statCell = (value, label, tone = null) => el('div', { class: 'weight-stat' }, [
    el('div', {
      class: 'weight-stat__value' + (tone ? ` is-${tone}` : ''),
      text: value,
    }),
    el('div', { class: 'weight-stat__label', text: label }),
  ]);

  /** 涨跌用色：增重/减重本身没有好坏，只用中性色 + 箭头表达方向 */
  const deltaTone = (d) => (d === null || d === 0 ? null : d > 0 ? 'up' : 'down');

  function renderStats(st) {
    statsBox.innerHTML = '';
    if (!st.count) return;

    const lastTxt = st.lastDelta === null
      ? '—'
      : `${formatDelta(st.lastDelta, unit)} ${unitMeta(unit).suffix}`;
    const totalTxt = `${formatDelta(st.totalDelta, unit)} ${unitMeta(unit).suffix}`;

    const cells = [statCell(formatWithUnit(st.current, unit), '当前体重')];

    // 有身高才算 BMI；用**当前**体重（最后一条实测），不用聚合值
    const bmi = bmiOf(st.current, Weight.heightCm);
    if (bmi !== null) {
      const cat = bmiCategory(bmi);
      cells.push(statCell(String(bmi), `BMI · ${cat.label}`, `bmi-${cat.id}`));
    }

    cells.push(
      statCell(lastTxt, '较上次', deltaTone(st.lastDelta)),
      statCell(totalTxt, '累计变化', deltaTone(st.totalDelta)),
      statCell(`${st.count}`, '记录条数'),
    );
    statsBox.append(...cells);
  }

  /** 图表要画的数据：体重直接聚合；BMI 先按当时身高换算再聚合 */
  function chartPoints(points) {
    if (metric === 'bmi') {
      return aggregatePoints(
        bmiSeries(points, Weight.heightHistory, Weight.heightCm), agg, 'bmi',
      );
    }
    return aggregatePoints(points, agg);
  }

  function renderChart(points) {
    chartBox.innerHTML = '';

    if (!points.length) {
      chartBox.append(el('div', { class: 'empty', style: 'height:auto;padding:30px 12px' }, [
        el('div', { class: 'empty__icon', html: icon('scale', 24) }),
        el('div', { class: 'empty__title', text: '还没有体重记录' }),
        el('div', { class: 'empty__desc', text: '在上面填一个数字，点「记录」就会出现在这里' }),
      ]));
      return;
    }

    // 图表按所选方式聚合；统计格与列表仍基于**每次实测**，
    // 否则「当前体重」会变成上周平均值，失去意义。
    const shown = chartPoints(points);
    const modeLabel = AGG_MODES.find((m) => m.id === agg)?.label || '按次';
    const rangeLabel = RANGES.find((r) => r.key === rangeKey)?.label || '全部';
    const subject = metric === 'bmi' ? 'BMI 走势' : '体重走势';

    if (!shown.length) {
      chartBox.append(el('div', { class: 'empty', style: 'height:auto;padding:30px 12px' }, [
        el('div', { class: 'empty__icon', html: icon('scale', 24) }),
        el('div', { class: 'empty__title', text: '还差一个身高' }),
        el('div', { class: 'empty__desc', text: '填上身高才能把体重换算成 BMI' }),
      ]));
      return;
    }

    chartBox.append(el('div', { class: 'weight-chart__legend' }, [
      el('span', { class: 'weight-chart__legend-main', text: `${subject} · ${modeLabel}` }),
      el('span', { class: 'weight-chart__legend-sub', text: rangeLabel }),
    ]));

    const svg = metric === 'bmi'
      ? buildWeightSvg(shown, {
          days: days(), agg,
          getValue: (p) => p.bmi,
          axisText: (v) => v.toFixed(1),
          tipText: (v) => `BMI ${v.toFixed(1)}`,
          ariaLabel: 'BMI 变化折线图',
        })
      : buildWeightSvg(shown, { unit, days: days(), agg });

    chartBox.append(el('div', { class: 'weight-chart__svgwrap', html: svg }));

    // 脚注描述「图上画的是什么」，所以用聚合后的点，避免和折线对不上
    const st = statsOf(shown, metric === 'bmi' ? 'bmi' : 'kg');
    if (st.count >= 1) {
      const fmtV = (v) => (metric === 'bmi' ? v.toFixed(1) : formatWithUnit(v, unit));
      chartBox.append(el('div', {
        class: 'weight-chart__foot',
        text: `最高 ${fmtV(st.max)} · 最低 ${fmtV(st.min)} · 平均 ${fmtV(st.avg)}`,
      }));
    }
  }

  function renderList(points) {
    listBox.innerHTML = '';
    if (!points.length) return;

    // 明确标注「按次」：图表可能已聚合成周均/月均，但明细永远是每次记录
    listBox.append(el('div', { class: 'weight-list__title' }, [
      el('span', { text: '记录明细' }),
      el('span', { class: 'weight-list__count', text: `${points.length} 条` }),
    ]));

    // 列表按时间倒序，最近的在上面
    const desc = [...points].reverse();
    for (let i = 0; i < desc.length; i++) {
      const rec = desc[i];
      // 与「更早一条」比较：倒序里下一条就是更早的
      const prev = desc[i + 1];
      const delta = prev ? rec.kg - prev.kg : null;

      const del = el('button', {
        class: 'weight-row__del iconbtn', type: 'button', title: '删除这条记录',
        'aria-label': `删除 ${fmtWhen(rec.ts)} 的记录`,
        html: icon('trash', 14),
      });
      del.addEventListener('click', async () => {
        const yes = await confirmDialog({
          title: '删除体重记录',
          message: `确定删除 ${fmtWhen(rec.ts)} · ${formatWithUnit(rec.kg, unit)} 这条记录吗？`,
          confirmText: '删除',
          danger: true,
        });
        if (!yes) return;
        await Weight.remove(rec.id);
        toast('已删除', 'ok', 1400);
        refresh();
      });

      listBox.append(el('div', { class: 'weight-row' }, [
        el('div', { class: 'weight-row__main' }, [
          el('div', { class: 'weight-row__when', text: fmtWhen(rec.ts) }),
          el('div', { class: 'weight-row__kg', text: formatWithUnit(rec.kg, unit) }),
        ]),
        delta === null
          ? el('span', { class: 'weight-row__delta is-none', text: '首次' })
          : el('span', {
              class: 'weight-row__delta' + (delta === 0 ? '' : delta > 0 ? ' is-up' : ' is-down'),
              text: `${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${formatDelta(delta, unit)}`,
            }),
        del,
      ]));
    }
  }

  function refresh() {
    const points = seriesInRange(Weight.records, days());
    const st = statsOf(points);
    renderStats(st);
    renderGoal(st);
    renderChart(points);
    renderList(points);
  }

  renderUnitSeg();
  renderRangeSeg();
  renderAggSeg();
  renderMetricSeg();
  refresh();

  const body = el('div', { class: 'stack', style: 'gap:16px' }, [
    form,
    metaRow,
    goalBox,
    el('div', { class: 'weight-controls' }, [
      rangeSeg,
      aggSeg,
      metricSeg,
      el('div', { class: 'grow' }),
      el('span', { class: 'muted weight-controls__hint', text: '数据存于 weight.json' }),
    ]),
    statsBox,
    chartBox,
    listBox,
  ]);

  const modal = openModal({ title: '体重记录', wide: true, body });

  // 打开后直接聚焦输入框，少点一次
  setTimeout(() => { try { numInput.focus(); } catch { /* 忽略 */ } }, 0);

  return {
    modal,
    refresh,
    getUnit: () => unit,
    getRange: () => days(),
    getAgg: () => agg,
    getMetric: () => metric,
  };
}
