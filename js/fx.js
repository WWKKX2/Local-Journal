/* ==========================================================================
   fx.js — 动效引擎：3D 倾斜 / 指针高光 / 磁吸按钮 / 分段滑动指示块 / 数字滚动
   原则：
   - 事件委托：全应用只挂一套 pointer 监听，移动中零布局读取
     （rect 只在 pointerover 时缓存一次），rAF 合帧后只写 CSS 变量。
   - transform 归倾斜管；入场 / 抬升用独立的 translate 属性（见 CSS）。
   - 守卫：仅精确指针（鼠标）且未开「减少动态效果」时启用倾斜；
     拖拽栏宽期间暂停；触屏与降级环境完全无副作用。
   - 不在模块顶层碰 DOM；由 app.js 调 Fx.mount()。
   ========================================================================== */

/* ========================= 纯函数（可 Node 单测） ========================= */

/** 各档倾斜上限（度）· 写意档：欢迎卡放到 16°，回顾卡 11°，
 *  密集列表条目 5.5°——夸张但仍有层级差，扫读时不会晃眼。 */
export const TILT_MAX = { hero: 16, card: 11, soft: 5.5 };

/** 磁吸参数：感应半径与最大吸附位移（px）。放开一档，让主按钮更「粘手」。 */
export const MAGNET = { radius: 140, pull: 8 };

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * 指针归一化坐标 (px, py ∈ [0,1]) → 倾斜角。
 * 中心为 0，边缘到上限；越界坐标先夹取，绝不放大。
 */
export function tiltFor(px, py, level = 'card') {
  const max = TILT_MAX[level] ?? TILT_MAX.card;
  const cx = clamp01(px) - 0.5;
  const cy = clamp01(py) - 0.5;
  return { rx: -cy * max * 2, ry: cx * max * 2 };
}

/**
 * 数字滚动：把 textNode 从 0 滚到 value（easeOutCubic）。
 * 减少动态效果 / 无 rAF / 时长为 0 时直接落定，测试里可用 ms=0 同步验证。
 */
export function countUp(node, value, ms = 620) {
  const target = Number(value) || 0;
  if (!node) return;
  const reduce = typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || typeof requestAnimationFrame !== 'function' || ms <= 0 || target === 0) {
    node.textContent = String(target);
    return;
  }
  const t0 = Date.now();
  const step = () => {
    const k = Math.min(1, (Date.now() - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    node.textContent = String(Math.round(target * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ========================= 运行时 ========================= */

let mounted = false;
let fine = { matches: false };
let reduce = { matches: false };

let active = null;    // { el, level, rect }
let magnet = null;    // { zone, btn, btnRect }
let pending = null;   // 最近一次指针位置 { x, y, target }
let raf = 0;

function canPlay() {
  return fine.matches && !reduce.matches
    && typeof document !== 'undefined'
    && !document.body.classList.contains('is-resizing');
}

function mount() {
  if (mounted) return;
  mounted = true;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (typeof window.matchMedia === 'function') {
    fine = window.matchMedia('(pointer: fine)');
    reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  }

  document.addEventListener('pointerover', onOver);
  document.addEventListener('pointerout', onOut);
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('click', onClick);
  if (typeof window.addEventListener === 'function') window.addEventListener('blur', endAll);

  observeSegs();
  syncSegs(document.body);
}

/* ---- 3D 倾斜 + 高光 ---- */

function onOver(e) {
  const t = e.target;
  if (!t || typeof t.closest !== 'function' || !canPlay()) return;
  if (e.pointerType === 'touch') return;

  const el = t.closest('[data-tilt]');
  if (el && (!active || active.el !== el)) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) {
      active = { el, level: el.dataset.tilt || 'card', rect };
      el.classList.add('is-tilting');
      queue(e);
    }
  }

  const zone = t.closest('[data-magnet-zone]');
  if (zone && (!magnet || magnet.zone !== zone)) {
    const btn = zone.querySelector('[data-magnet]');
    if (btn) {
      const btnRect = btn.getBoundingClientRect();
      if (btnRect.width > 1) magnet = { zone, btn, btnRect };
    }
  }
}

function onOut(e) {
  const t = e.target;
  if (!t || typeof t.closest !== 'function') return;
  const to = e.relatedTarget;
  if (active && (t === active.el || active.el.contains(t))
      && (!to || !active.el.contains(to))) endTilt();
  if (magnet && (t === magnet.zone || magnet.zone.contains(t))
      && (!to || !magnet.zone.contains(to))) endMagnet();
}

function onMove(e) {
  if (!active && !magnet) {
    // 没有悬浮目标时也要照顾欢迎屏的纸面光泽
    if (e.target && typeof e.target.closest === 'function' && e.target.closest('.welcome')) queue(e);
    return;
  }
  queue(e);
}

function queue(e) {
  pending = { x: e.clientX, y: e.clientY, target: e.target };
  if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(frame);
}

function frame() {
  raf = 0;
  const p = pending;
  if (!p) return;

  if (active) {
    const { el, rect, level } = active;
    const px = (p.x - rect.left) / rect.width;
    const py = (p.y - rect.top) / rect.height;
    const { rx, ry } = tiltFor(px, py, level);
    el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
    el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
    el.style.setProperty('--mx', `${(clamp01(px) * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${(clamp01(py) * 100).toFixed(1)}%`);
  }

  if (magnet) {
    const { btn, btnRect } = magnet;
    const cx = btnRect.left + btnRect.width / 2;
    const cy = btnRect.top + btnRect.height / 2;
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < MAGNET.radius) {
      const pull = (1 - dist / MAGNET.radius) * MAGNET.pull;
      btn.style.translate = `${(dx / dist * pull).toFixed(1)}px ${(dy / dist * pull).toFixed(1)}px`;
    } else {
      btn.style.translate = '0px 0px';
    }
  }

  const t = p.target;
  if (t && typeof t.closest === 'function') {
    const wel = t.closest('.welcome');
    if (wel && window.innerWidth > 0 && window.innerHeight > 0) {
      wel.style.setProperty('--wx', `${(p.x / window.innerWidth * 100).toFixed(1)}%`);
      wel.style.setProperty('--wy', `${(p.y / window.innerHeight * 100).toFixed(1)}%`);
    }
  }
}

function endTilt() {
  if (!active) return;
  const { el } = active;
  active = null;
  el.classList.remove('is-tilting');
  // 归零后交还 CSS 的弹簧过渡回正
  el.style.setProperty('--rx', '0deg');
  el.style.setProperty('--ry', '0deg');
}

function endMagnet() {
  if (!magnet) return;
  // 清掉内联 translate，把悬停抬升交还给 CSS
  magnet.btn.style.translate = '';
  magnet = null;
}

function endAll() { endTilt(); endMagnet(); }

/* ---- 分段控件滑动指示块 ---- */

function onClick(e) {
  const t = e.target;
  if (!t || typeof t.closest !== 'function') return;
  const item = t.closest('.segmented__item');
  if (!item) return;
  const seg = item.closest('.segmented');
  if (seg) placeThumb(seg);
}

/** 把指示块放到当前选中项下方。offsetLeft/offsetWidth 不可用时静默跳过。 */
function placeThumb(seg) {
  const item = seg.querySelector('.segmented__item.is-active');
  if (!item) return;
  const left = item.offsetLeft;
  const width = item.offsetWidth;
  if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return;
  let thumb = seg.querySelector('.segmented__thumb');
  if (!thumb) {
    thumb = document.createElement('span');
    thumb.className = 'segmented__thumb';
    seg.insertBefore(thumb, seg.firstChild);
    seg.classList.add('has-thumb');
  }
  thumb.style.left = `${left}px`;
  thumb.style.width = `${width}px`;
}

/** 同步 root 下所有分段控件（含 root 自身）。供渲染后调用。 */
function syncSegs(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  if (typeof root.matches === 'function' && root.matches('.segmented')) placeThumb(root);
  for (const seg of root.querySelectorAll('.segmented')) placeThumb(seg);
}

/** 新挂载的分段控件（弹窗 / 面板）自动补指示块；shim 无 MutationObserver 时跳过 */
function observeSegs() {
  if (typeof MutationObserver !== 'function' || !document.body) return;
  const mo = new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (typeof n.matches === 'function' && n.matches('.segmented')) placeThumb(n);
        else syncSegs(n);
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
}

export const Fx = { mount, syncSegs, countUp, endAll };