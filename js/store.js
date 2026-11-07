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

export function applyTheme(pref = state.theme) {
  state.theme = pref;
  const actual = resolveTheme(pref);
  document.documentElement.setAttribute('data-theme', actual);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', actual === 'dark' ? '#1E1E1E' : '#FFFFFF');
  return actual;
}
