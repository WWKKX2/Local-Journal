/* ==========================================================================
   store.js — 全局状态 + 极简事件总线
   状态集中在这里，任何模块改动 state 后 emit 对应事件，订阅者自行重渲染
   ========================================================================== */

function createBus() {
  const map = new Map();
  return {
    on(evt, fn) {
      if (!map.has(evt)) map.set(evt, new Set());
      map.get(evt).add(fn);
      return () => map.get(evt).delete(fn);
    },
    off(evt, fn) { map.get(evt)?.delete(fn); },
    emit(evt, payload) {
      map.get(evt)?.forEach((fn) => {
        try { fn(payload); } catch (err) { console.error(`[bus:${evt}]`, err); }
      });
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
