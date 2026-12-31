/* ==========================================================================
   store.js — 全局状态 + 极简事件总线
   状态集中在这里，任何模块改动 state 后 emit 对应事件，订阅者自行重渲染
   ========================================================================== */

function createBus() {
  const map = new Map();
  // 正在派发中的事件集合。若某事件在「自己的回调里」被再次 emit，
  // 直接丢弃并告警——这正是大日历曾出现的故障模式：
  //   emit(BIGCAL) → 回调里 toggle() → open()/close() 内部又 emit(BIGCAL) → 无限递归 → 卡死。
  // 本仓库不存在「回调里必须重发同一事件」的合法场景，因此丢弃是安全的。
  const dispatching = new Set();

  return {
    on(evt, fn) {
      if (!map.has(evt)) map.set(evt, new Set());
      map.get(evt).add(fn);
      return () => map.get(evt).delete(fn);
    },
    off(evt, fn) { map.get(evt)?.delete(fn); },
    emit(evt, payload) {
      if (dispatching.has(evt)) {
        console.warn(`[bus:${evt}] 检测到事件重入，已忽略该次派发（避免无限递归）`);
        return;
      }
      dispatching.add(evt);
      try {
        // 复制一份再遍历：即使回调里 on/off，也不影响本轮派发
        const fns = map.has(evt) ? [...map.get(evt)] : [];
        for (const fn of fns) {
          try { fn(payload); } catch (err) { console.error(`[bus:${evt}]`, err); }
        }
      } finally {
        dispatching.delete(evt);
      }
    },
  };
}

export const bus = createBus();

/** 事件名 */
export const EV = {
  READY: 'app:ready',
  ENTRIES: 'entries:changed',
  OPEN: 'entry:open',
  SAVED: 'entry:saved',
  DELETED: 'entry:deleted',
  CONFIG: 'config:changed',
  STATE: 'state:changed',
  TOAST: 'toast',
  LIBRARY_SWITCH: 'library:switch',
  ACTION_HISTORY: 'action:history',
  ACTION_EXPORT_MD: 'action:export:md',
  ACTION_EXPORT_HTML: 'action:export:html',
  ACTION_DELETE: 'action:delete',
  ACTION_TEMPLATE: 'action:template',
  ACTION_SETTINGS: 'action:settings',
  ACTION_RANDOM: 'action:random',
  ACTION_POLISH: 'action:ai:polish',
  ACTION_TITLE: 'action:ai:title',
  SHORTCUTS: 'shortcuts:changed',
  WEIGHT: 'weight:open',
  SELECT: 'entry:select',
  NEW: 'entry:new',
  WIKILINK: 'wikilink:open',
  FOCUS: 'focus:toggle',
  RELOAD: 'entry:reload',
  BIGCAL: 'bigcal:toggle',
};

export const state = {
  /* 运行环境 */
  ready: false,
  storageKind: 'memory',      // fsa | memory
  rootName: '',

  /* 界面 */
  theme: 'system',            // light | dark | system
  accent: 'teal',             // teal 黛青 | amber 琥珀 | navy 藏蓝
  mode: 'split',              // edit | preview | split
  view: 'timeline',           // timeline | calendar | trash
  focus: false,
  drawer: 'closed',
  bigcalOpen: false,

  /* 筛选 */
  activeNotebook: 'all',
  activeTag: null,
  query: '',
  pinnedOnly: false,

  /* 当前编辑 */
  activeId: null,
  draft: null,                // 正在编辑的条目对象（引用 Library.entries 中的同一个对象）
  dirty: false,
  saving: false,

  /* 统计 */
  goal: 500,
  calMonth: new Date(),
  calSelected: null,
};

/* ========================= 小工具 ========================= */

export function setState(patch, evt = EV.STATE) {
  Object.assign(state, patch);
  if (evt) bus.emit(evt, patch);
}

/** 按主题偏好解析出实际的 light / dark */
export function resolveTheme(pref = state.theme) {
  if (pref === 'light' || pref === 'dark') return pref;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/* ========================= 主题切换动效 =========================
   直接改 data-theme 只有 body 的 background/color 有 220ms 过渡，三栏、卡片、弹窗都是瞬间跳变，观感生硬。
   支持 View Transitions 的环境（Chrome / Edge / WebView2）：旧画面定格，新画面用径向渐变软边蒙版
   从点击处「绽开」——实心区到 78% 才开始渐隐（柔边带约 100–160px），0.86s 慢起—加速—长尾收束。
   不支持时退回给 <html> 挂 .theme-fade 做 0.58s 全页颜色过渡；prefers-reduced-motion 直接切换。
   关键帧与蒙版定义在 css/base.css。 */

const reduceMotion = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

const canViewTransition = () => typeof document !== 'undefined' &&
  typeof document.startViewTransition === 'function' &&
  typeof CSS !== 'undefined' && typeof CSS.registerProperty === 'function';

/** 计算揭示圆心（点击事件取指针位置，元素取中心，都没有用视口中心）与到最远角的半径终点 */
function bloomOf(origin) {
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 0;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 0;
  let x = vw / 2;
  let y = vh / 2;
  if (origin) {
    if (typeof origin.clientX === 'number' && typeof origin.clientY === 'number' && (origin.clientX || origin.clientY)) {
      x = origin.clientX; y = origin.clientY;
    } else if (typeof origin.getBoundingClientRect === 'function') {
      const r = origin.getBoundingClientRect();
      x = r.left + r.width / 2; y = r.top + r.height / 2;
    }
  }
  // 远角距离 / 0.70 + 12：实心蒙版占半径的 78%，留点余量保证最远角被完整覆盖
  const far = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));
  return { x, y, r: far / 0.70 + 12 };
}

let vtSeq = 0; // 连续快速点主题时只让「最新一次」过渡负责收尾，避免旧过渡的 finished 把新过渡的类摘掉

/**
 * 执行一次带主题切换动效的 DOM 变更。
 * @param {() => void} mutate 实际改 data-theme / data-accent 的函数
 * @param {Event|Element|null} origin 触发来源（点击事件或元素）；为空表示非用户切换（启动 / 恢复配置），不播动画
 */
function withThemeBloom(mutate, origin = null) {
  if (!origin || reduceMotion()) { mutate(); return; }

  const root = document.documentElement;
  if (!canViewTransition()) {
    // 降级：给 <html> 临时挂全页颜色过渡类（base.css 的 html.theme-fade 规则）
    root.classList.add('theme-fade');
    mutate();
    setTimeout(() => root.classList.remove('theme-fade'), 620);
    return;
  }

  const { x, y, r } = bloomOf(origin);
  root.style.setProperty('--vt-x', `${x}px`);
  root.style.setProperty('--vt-y', `${y}px`);
  root.style.setProperty('--vt-r-end', `${r}px`);
  root.classList.add('vt-theme');
  const seq = ++vtSeq;
  let vt;
  try {
    vt = document.startViewTransition(() => { mutate(); });
  } catch {
    root.classList.remove('vt-theme');
    mutate();
    return;
  }
  const settle = () => { if (seq === vtSeq) root.classList.remove('vt-theme'); };
  if (vt && vt.finished && typeof vt.finished.then === 'function') vt.finished.then(settle, settle);
  else setTimeout(settle, 900);
}

/**
 * 应用主题偏好。
 * @param {string} pref light | dark | system
 * @param {Event|Element|null} origin 用户点击来源：给了才播切换动效；启动 / 恢复配置时不传
 */
export function applyTheme(pref = state.theme, origin = null) {
  state.theme = pref;
  const actual = resolveTheme(pref);
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const commit = () => {
    root.setAttribute('data-theme', actual);
    if (meta) meta.setAttribute('content', actual === 'dark' ? '#161412' : '#F6F3EE');
  };
  // 解析出的实际主题没变（如 深色 → 跟随系统，而系统本来就是深色）：不播动画，直接落值
  if (root.getAttribute('data-theme') === actual) { commit(); return actual; }
  withThemeBloom(commit, origin);
  return actual;
}

/* ========================= 强调色 ========================= */

/** 三套强调色主题（与亮/暗正交），id 与 CSS 的 [data-accent] 对应 */
export const ACCENTS = [
  { id: 'teal', label: '黛青' },
  { id: 'amber', label: '琥珀' },
  { id: 'navy', label: '藏蓝' },
];

/** 非法 / 缺省值一律回落默认黛青 */
export function normalizeAccent(id) {
  return ACCENTS.some((a) => a.id === id) ? id : 'teal';
}

/**
 * 应用强调色（黛青 / 琥珀 / 藏蓝）。
 * @param {string} id 强调色 id
 * @param {Event|Element|null} origin 用户点击来源：给了才播与主题切换同款的绽放动效
 */
export function applyAccent(id = state.accent, origin = null) {
  const accent = normalizeAccent(id);
  state.accent = accent;
  const root = document.documentElement;
  if (root.getAttribute('data-accent') === accent) return accent;
  withThemeBloom(() => root.setAttribute('data-accent', accent), origin);
  return accent;
}
