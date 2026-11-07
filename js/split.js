/* ==========================================================================
   split.js — 编辑 / 预览分栏比例
   拖拽（25%–75%）· 双击均分 · ← → / Home / End / Enter 键盘微调
   窄屏（分栏容器过窄）自动改为上下堆叠 · 比例持久化到 prefs.splitRatio

   与侧边栏 / 列表栏的拖拽（app.js 里按像素存 prefs.sidebarWidth / listWidth）不同，
   这里存的是「比例」，这样窗口缩放时两栏会等比伸缩，不会出现一栏被挤没的情况。
   ========================================================================== */

import { Library } from './library.js';
import { el, clamp } from './utils.js';

const MIN = 0.25;          // 编辑区最小占比
const MAX = 0.75;          // 编辑区最大占比
const STEP = 0.02;         // 键盘微调步长
const STACK_BELOW = 720;   // 分栏容器宽度小于此值时改为上下堆叠

let bodyEl = null;
let barEl = null;
let observer = null;
let stacked = false;
let dragging = false;
let dragRatio = 0.5;

export const Split = { mount, apply, getRatio, setRatio, reset, MIN, MAX };

/* ========================= 比例读写 ========================= */

function prefs() {
  const p = Library.config && Library.config.prefs;
  return p && typeof p === 'object' ? p : null;
}

/** 当前比例（0.25–0.75）；未设置或非法时回落到 0.5 */
function getRatio() {
  const v = Number(prefs()?.splitRatio);
  return Number.isFinite(v) ? clamp(v, MIN, MAX) : 0.5;
}

/**
 * 应用比例。
 * @param {number} ratio 目标比例（会被夹到 25%–75%）
 * @param {boolean} persist 是否落盘——拖拽结束与键盘操作传 true，拖动过程中不写盘
 */
function setRatio(ratio, persist = false) {
  const v = clamp(Number(ratio) || 0.5, MIN, MAX);
  if (bodyEl) {
    // 只改 CSS 变量：宽度计算交给 flex-basis，避免逐帧读写布局造成抖动
    bodyEl.style.setProperty('--split-pct', String(v * 100));
    if (barEl) barEl.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  }
  const p = prefs();
  if (p) p.splitRatio = v;
  if (persist) Library.saveConfig().catch(() => {});
  return v;
}

/** 用 prefs 里的值刷新一次视图 */
function apply() { return setRatio(getRatio()); }

/** 双击 / 回车：均分 */
function reset() { return setRatio(0.5, true); }

/* ========================= 挂载 ========================= */

/**
 * 插入分隔条并绑定交互。
 * Editor.mount() 会重建 .editorpane__body，因此每次 start() 后都要重新挂载，
 * 这里做成可重复调用：先摘掉旧节点，再建新的。
 */
function mount() {
  bodyEl = document.getElementById('editorbody');
  if (!bodyEl) return;

  barEl?.remove();
  barEl = buildBar();

  // 插在编辑栏与预览栏之间；找不到预览栏时兜底追加到末尾
  const preview = bodyEl.querySelector('.pane--preview');
  if (preview) bodyEl.insertBefore(barEl, preview);
  else bodyEl.append(barEl);

  apply();
  bindPointer();
  bindKeys();
  observe();
  updateStacked();
}

function buildBar() {
  return el('div', {
    class: 'pane-split',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-label': '调整编辑与预览的分栏比例',
    'aria-valuemin': String(Math.round(MIN * 100)),
    'aria-valuemax': String(Math.round(MAX * 100)),
    'aria-valuenow': String(Math.round(getRatio() * 100)),
    'data-tip': '拖动调整 · 双击均分',
  }, [el('span', { class: 'pane-split__grip' })]);
}

/* ========================= 拖拽 ========================= */

/** 把指针位置换算成比例。上下堆叠时用纵向坐标，否则用横向 */
function ratioFromEvent(e) {
  if (!bodyEl) return 0.5;
  const r = bodyEl.getBoundingClientRect();
  if (stacked) return r.height ? (e.clientY - r.top) / r.height : 0.5;
  return r.width ? (e.clientX - r.left) / r.width : 0.5;
}

function bindPointer() {
  barEl.addEventListener('pointerdown', startDrag);
  // 双击均分；顺带阻止双击选中文字
  barEl.addEventListener('dblclick', (e) => { e.preventDefault(); reset(); });
}

function startDrag(e) {
  if (e.button !== 0 || dragging) return;
  // 刻意不调用 e.preventDefault()：在 pointerdown 上取消默认行为会连带压掉
  // 后续的 mousedown → click → dblclick 序列，「双击均分」就失效了。
  // 拖拽期间的文字选中改由 CSS 兜住（.pane-split 上 user-select: none）。
  barEl.focus({ preventScroll: true });

  dragging = true;
  dragRatio = getRatio();
  barEl.classList.add('is-dragging');
  // is-resizing 已隐含 col-resize；上下堆叠时再叠加 is-resizing-row 覆盖成 row-resize
  document.body.classList.add('is-resizing');
  if (stacked) document.body.classList.add('is-resizing-row');

  // 监听挂在 window 上：指针移出分隔条甚至移出窗口也不会丢事件
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
}

function onDragMove(e) {
  if (!dragging) return;
  dragRatio = setRatio(ratioFromEvent(e));
}

function endDrag() {
  if (!dragging) return;
  dragging = false;
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', endDrag);
  window.removeEventListener('pointercancel', endDrag);

  barEl.classList.remove('is-dragging');
  document.body.classList.remove('is-resizing', 'is-resizing-row');
  setRatio(dragRatio, true);   // 拖拽结束才落盘
}

/* ========================= 键盘 ========================= */

function bindKeys() {
  barEl.addEventListener('keydown', (e) => {
    const cur = getRatio();
    let next = null;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = cur - STEP;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = cur + STEP;
    else if (e.key === 'Home') next = MIN;
    else if (e.key === 'End') next = MAX;
    else if (e.key === 'Enter' || e.key === ' ') next = 0.5;   // 与双击一致：均分

    if (next === null) return;
    e.preventDefault();
    // 别让方向键等继续冒泡到 app.js 的全局快捷键
    e.stopPropagation();
    setRatio(next, true);
  });
}

/* ========================= 窄屏堆叠 ========================= */

function observe() {
  if (typeof ResizeObserver === 'undefined') return;
  observer?.disconnect();
  observer = new ResizeObserver(updateStacked);
  observer.observe(bodyEl);
}

/**
 * 分栏容器过窄时改为上下堆叠。
 * 这里量的是容器本身而不是视口：侧边栏 + 列表栏在中等屏幕上也会吃掉不少宽度，
 * 只看视口会在「视口够宽、编辑区却很窄」时误判。
 */
function updateStacked() {
  if (!bodyEl) return;
  const next = bodyEl.clientWidth < STACK_BELOW;
  if (next === stacked) return;
  stacked = next;
  bodyEl.classList.toggle('is-stacked', stacked);
  barEl?.setAttribute('aria-orientation', stacked ? 'horizontal' : 'vertical');
}
