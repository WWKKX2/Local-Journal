/* ==========================================================================
   app.js — 应用入口
   引导流程 → 存储装配 → 挂载各模块 → 事件编排 → 全局快捷键
   ========================================================================== */

import { state, bus, EV, applyTheme, applyAccent } from './store.js';
import { Storage } from './storage.js';
import { Library } from './library.js';
import { Editor } from './editor.js';
import { List } from './list.js';
import { Sidebar } from './sidebar.js';
import { Insights } from './insights.js';
import { Settings } from './settings.js';
import { Versions } from './versions.js';
import { BigCalendar } from './bigcalendar.js';
import { Split } from './split.js';
import { Fx } from './fx.js';
import { openTemplatePicker } from './templates.js';
import { exportEntryMarkdown, exportEntryHTML } from './transfer.js';
import { findByTitle } from './search.js';
import { icon, iconFilled } from './icons.js';
import { el, clamp, toISODate, AUTHOR_URL, openAuthorPage } from './utils.js';
import { toast, confirmDialog, closePopover } from './dialogs.js';
import { LLM } from './llm.js';
import { Weight } from './weight-store.js';
import { openWeightPanel } from './weight-panel.js';
import { normalizeBindings, fromEvent, defaultBindings } from './shortcuts.js';
import { polishEntry, suggestTitleForEntry, aiReady } from './ai-actions.js';

/* ========================= 引导 ========================= */

async function boot() {
  applyTheme(readCachedTheme());
  applyAccent(readCachedAccent());
  // 动效引擎只挂一次（内部有 mounted 守卫），欢迎屏与主界面共用
  Fx.mount();

  // 从 IndexedDB 读回 AI 配置（含 API Key）。失败不影响主流程：
  // 隐私模式 / 老浏览器下 IndexedDB 不可用，AI 功能降级为「本次会话内有效」。
  await LLM.load().catch(() => {});

  const r = await Storage.restore();
  if (r.ok) { await start(); return; }

  if (r.reason === 'permission') {
    renderWelcome('permission');
    return;
  }
  renderWelcome('fresh');
}

function readCachedTheme() {
  try { return localStorage.getItem('journal:theme') || 'system'; } catch { return 'system'; }
}

function cacheTheme(pref) {
  try { localStorage.setItem('journal:theme', pref); } catch { /* 忽略 */ }
}

function readCachedAccent() {
  try { return localStorage.getItem('journal:accent') || 'teal'; } catch { return 'teal'; }
}

function cacheAccent(id) {
  try { localStorage.setItem('journal:accent', id); } catch { /* 忽略 */ }
}

/* ========================= 欢迎屏 ========================= */

function renderWelcome(reason) {
  const w = document.getElementById('welcome');
  w.hidden = false;
  w.innerHTML = '';

  const fsOk = Storage.fsSupported;
  const actions = el('div', { class: 'welcome__actions' });

  if (reason === 'permission') {
    actions.append(el('button', {
      class: 'btn btn--primary btn--block', type: 'button', dataset: { magnet: '' },
      html: icon('folderOpen', 16) + `<span>继续使用「${Storage.pendingHandle?.name || '上次的日记库'}」</span>`,
      onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const ok = await Storage.grantPending();
        btn.disabled = false;
        if (ok) await start();
        else toast('未获得授权，可以改用其它文件夹', 'err');
      },
    }));
  }

  if (fsOk) {
    actions.append(el('button', {
      class: reason === 'permission' ? 'btn btn--block' : 'btn btn--primary btn--block',
      type: 'button',
      dataset: reason === 'permission' ? {} : { magnet: '' },
      html: icon('folder', 16) + '<span>选择本地文件夹作为日记库</span>',
      onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await Storage.pickAndUse();
          await start();
        } catch (err) {
          btn.disabled = false;
          if (err && err.name === 'AbortError') return;
          toast(`打开失败：${err.message}`, 'err', 4000);
        }
      },
    }));
  }

  actions.append(el('button', {
    class: 'btn btn--block', type: 'button',
    html: icon('zap', 16) + '<span>临时试用（内存模式，不落盘）</span>',
    onclick: async () => { await Storage.useMemory(); await start(); },
  }));

  const facts = [
    ['零网络', '运行时不发任何请求'],
    ['明文存储', '普通 .md 文件，可读可带走'],
    ['数据自持', '文件在你的文件夹里'],
  ];

  w.append(el('div', { class: 'welcome__card', dataset: { tilt: 'hero', magnetZone: '' } }, [
    el('div', { class: 'welcome__mark', html: icon('feather', 30) }),
    el('div', { class: 'welcome__seal', text: '私記', 'aria-hidden': 'true' }),
    el('div', { class: 'welcome__kicker', text: '本地 · 私有 · MARKDOWN' }),
    el('h1', { class: 'welcome__title', text: '日记' }),
    el('p', { class: 'welcome__desc', text: '完全运行在浏览器里的本地 Markdown 日记本。没有账号，没有云端，没有后端——你的日记就是你自己文件夹里的几个 .md 文件。' }),
    actions,
    el('div', { class: 'welcome__facts' }, facts.map(([t, d], i) => el('div', {
      class: 'welcome__fact', style: `--i:${i}`,
    }, [
      el('div', { class: 'welcome__fact-idx', text: `0${i + 1}` }),
      el('div', { class: 'welcome__fact-title', text: t }),
      el('div', { class: 'welcome__fact-desc', text: d }),
    ]))),
    fsOk ? null : el('div', { class: 'welcome__warn', text: '当前浏览器不支持 File System Access API（Firefox / Safari 均不支持），因此无法直接读写本地文件夹。建议改用 Chrome 或 Edge 打开本页面，以获得完整的本地落盘体验；临时试用模式的数据在关闭页面后即消失，请务必用「导出 zip」备份。' }),
    el('div', { class: 'welcome__warn', style: 'background:var(--bg-hover);color:var(--text-3)' }, [
      el('div', { text: '提示：若用 file:// 直接双击打开，ES Modules 会被浏览器 CORS 策略拦截。请在项目目录下执行 `python -m http.server 8000`，再访问 http://localhost:8000 。' }),
    ]),
    el('div', { class: 'welcome__author' }, [
      el('a', {
        class: 'welcome__author-link', href: AUTHOR_URL, target: '_blank', rel: 'noopener noreferrer',
        title: '作者主页 · GitHub', onclick: openAuthorPage,
        html: iconFilled('github', 14) + '<span>GitHub · WWKKX2</span>',
      }),
    ]),
  ]));
}

/* ========================= 启动 ========================= */

async function start() {
  state.storageKind = Storage.kind;
  state.rootName = Storage.rootName;

  await Library.load();
  state.goal = Library.config.goal || 500;
  // 体重数据独立于日记条目，读失败不应该影响主流程
  await Weight.load().catch(() => {});
  reloadShortcuts();   // 从配置里装载用户自定义键位（未设置则用默认）

  const prefs = Library.config.prefs || {};
  applyTheme(prefs.theme || 'system');
  cacheTheme(prefs.theme || 'system');
  applyAccent(prefs.accent || 'teal');
  cacheAccent(state.accent);
  document.documentElement.style.setProperty('--content-size', `${prefs.fontSize || 17}px`);
  if (prefs.sidebarWidth) document.documentElement.style.setProperty('--sidebar-w', `${prefs.sidebarWidth}px`);
  if (prefs.listWidth) document.documentElement.style.setProperty('--list-w', `${prefs.listWidth}px`);

  document.getElementById('welcome').hidden = true;
  const app = document.getElementById('app');
  app.hidden = false;
  app.dataset.mode = prefs.mode || 'split';

  Sidebar.mount();
  List.mount();
  Editor.mount();
  Editor.clear();
  Editor.setMode(prefs.mode || 'split');
  // Editor.mount() 会重建编辑区 DOM，所以分栏条要在其后重新挂载
  Split.mount();
  BigCalendar.mount();

  wire();
  initResizers();

  Insights.renderStrip(List.stripContainer());
  List.render();
  Sidebar.render();

  state.ready = true;
  bus.emit(EV.READY);

  // 后台清理过期回收站
  Library.purgeExpiredTrash().then((n) => {
    if (n) toast(`已自动清理 ${n} 篇超过 30 天的回收站日记`, 'info', 3200);
  }).catch(() => {});
}

/* ========================= 事件编排 ========================= */

let wired = false;

/**
 * 把「列表 / 侧边栏 / 回顾条」的重渲染合并到同一帧。
 * ENTRIES 与 STATE 常常在同一次操作里接连触发（例如保存后立即选中），
 * 若各自立即重绘，同一帧内会重复整表重建多次——这是卡顿的主要来源。
 */
let renderQueued = false;

function scheduleChromeRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    List.render();
    Sidebar.render();
    Insights.renderStrip(List.stripContainer());
  });
}

function wire() {
  // start() 会在「切换日记库」时被再次调用；这里保证全局事件只绑定一次，
  // 否则监听器会随切换次数线性累积，导致一次 emit 触发多次全量重渲染（卡顿）。
  if (wired) return;
  wired = true;

  bus.on(EV.ENTRIES, () => scheduleChromeRender());
  bus.on(EV.CONFIG, () => Sidebar.render());
  bus.on(EV.STATE, () => scheduleChromeRender());
  // AI 开关变化后，工具栏按钮的可用态要跟着变（关掉开关应立即置灰）
  bus.on(EV.CONFIG, () => { if (state.draft) Editor.refreshStats(); });

  bus.on(EV.SELECT, (entry) => selectEntry(entry));
  bus.on(EV.NEW, (date) => newEntry(date));

  bus.on(EV.ACTION_DELETE, () => deleteCurrent());
  bus.on(EV.ACTION_HISTORY, () => { if (state.draft) Versions.open(state.draft); });
  bus.on(EV.ACTION_TEMPLATE, () => openTemplatePicker({
    currentBody: state.draft ? state.draft.body : '',
    onPick: (t) => Editor.insertTemplate(t.body),
  }));
  bus.on(EV.ACTION_EXPORT_MD, () => { if (state.draft) exportEntryMarkdown(state.draft); });
  bus.on(EV.ACTION_EXPORT_HTML, () => { if (state.draft) exportEntryHTML(state.draft).catch((e) => toast(e.message, 'err')); });
  bus.on(EV.ACTION_SETTINGS, () => Settings.open());
  bus.on(EV.ACTION_RANDOM, () => Insights.random());

  bus.on(EV.FOCUS, () => toggleFocus());
  bus.on(EV.WIKILINK, (title) => openWikilink(title));
  bus.on(EV.WEIGHT, () => openWeightPanel());

  // AI 动作：快捷键与编辑器工具栏按钮共用同一条链路，避免两处逻辑漂移
  bus.on(EV.ACTION_POLISH, () => Editor.aiPolish());
  bus.on(EV.ACTION_TITLE, () => Editor.aiTitle());

  // F11 / Esc 引起的全屏状态变化交回浏览器原生处理，我们只同步界面布局。
  // 用两个事件名是为了兼容 Firefox 未来可能移除 webkit 前缀的情况。
  const onFsChange = () => {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    // 全屏 ↔ 专注布局严格对应：进全屏就收起侧栏，退全屏就展开。
    if (isFs !== state.focus) syncFocusChrome(isFs);
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);

  // 大日历：payload 为 'open' | 'close'，未指定时按当前状态取反。
  // 注意 bigcalendar 内部的 open()/close() 不会再 emit 本事件，避免递归回环。
  bus.on(EV.BIGCAL, (mode) => { BigCalendar.toggle(mode); Sidebar.render(); });

  bus.on(EV.RELOAD, (entry) => {
    state.activeId = null;
    state.draft = null;
    Editor.open(entry);
  });

  bus.on(EV.LIBRARY_SWITCH, async () => {
    Editor.clear();
    await start();
    toast('已切换日记库', 'ok');
  });

  // 主题偏好同步到 localStorage（防闪白用）
  bus.on(EV.CONFIG, () => cacheTheme(state.theme));
  bus.on(EV.CONFIG, () => cacheAccent(state.accent));

  // 切换/关闭页面前尽量落盘
  document.addEventListener('visibilitychange', () => { if (document.hidden) Editor.flush(); });
  window.addEventListener('beforeunload', () => { Editor.flush(); });
}

async function selectEntry(entry) {
  if (state.draft && state.dirty) await Editor.flush();
  Editor.open(entry);
  // 侧边栏的选中态不依赖 activeId，无需重建；列表只更新高亮即可。
  List.setActive(entry.id);
}

async function newEntry(date) {
  if (state.draft && state.dirty) await Editor.flush();
  const nb = state.activeNotebook !== 'all' ? state.activeNotebook : undefined;
  const entry = await Library.create({ date: date || toISODate(), notebook: nb });
  await Library.save(entry);
  bus.emit(EV.ENTRIES);
  Editor.open(entry);
  Editor.focusTextarea();
  toast('已新建日记', 'ok', 1400);
}

async function deleteCurrent() {
  const e = state.draft;
  if (!e) return;
  const ok = await confirmDialog({
    title: '删除这篇日记？',
    danger: true,
    confirmText: '移到回收站',
    message: `「${e.title || '无标题'}」将被移到 trash/ 目录，30 天内都可以还原。`,
  });
  if (!ok) return;
  await Library.trash(e);
  Editor.clear();
  bus.emit(EV.ENTRIES);
  toast('已移到回收站', 'ok');
}

async function openWikilink(title) {
  const found = findByTitle(title);
  if (found) { await selectEntry(found); return; }
  const ok = await confirmDialog({
    title: '新建这篇日记？',
    confirmText: '新建',
    message: `还没有标题为「${title}」的日记，现在新建一篇？`,
  });
  if (!ok) return;
  const entry = await Library.create({ date: toISODate(), title });
  await Library.save(entry);
  bus.emit(EV.ENTRIES);
  Editor.open(entry);
  Editor.focusTextarea();
}

/**
 * 专注模式 = 隐藏侧栏 / 列表 + 进入浏览器全屏。
 *
 * 这里刻意不自己监听 F11 —— 浏览器对 F11 有原生全屏实现，且那个 keydown
 * 往往不派发到页面（被浏览器自己吞掉），所以「真全屏」交给浏览器原生行为，
 * 我们只在 `fullscreenchange` 事件里把界面切到专注布局，两边保持同步。
 *
 * 全屏 API 相关的调用全部做了防御：Node 环境的 DOM shim 里不存在这些方法，
 * 测试脚本会直接 import 本模块，不能让它在 import 期或调用期抛异常。
 */
function syncFocusChrome(on) {
  state.focus = on;
  document.getElementById('app').classList.toggle('is-focus', on);
}

/** 仅在支持且非全屏时主动请求全屏；不支持则降级为「只切布局」。 */
function requestFullscreen(el) {
  const fn = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!fn) return;
  const ret = fn.call(el);
  if (ret && typeof ret.catch === 'function') ret.catch(() => {});
}

function exitFullscreen() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen;
  if (!fn) return;
  const ret = fn.call(document);
  if (ret && typeof ret.catch === 'function') ret.catch(() => {});
}

/**
 * 切换专注模式。
 * - 从菜单 / 按钮调用（wantFullscreen 默认 true）：在支持的浏览器里顺带进全屏。
 * - 从 `fullscreenchange` 或 Esc 调用（传 false）：只切布局，不再去碰全屏状态。
 */
function toggleFocus(wantFullscreen = true) {
  const next = !state.focus;
  syncFocusChrome(next);
  if (wantFullscreen) {
    const el = document.documentElement;
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (next && !isFs) requestFullscreen(el);
    else if (!next && isFs) exitFullscreen();
  }
  toast(next ? '已进入专注模式（F11 或 Esc 退出）' : '已退出专注模式', 'info', 1500);
}

/* ========================= 栏宽拖拽 ========================= */

function initResizers() {
  for (const r of document.querySelectorAll('.resizer')) {
    r.addEventListener('mousedown', (e) => startDrag(e, r));
  }
}

function startDrag(e, handle) {
  e.preventDefault();
  const which = handle.dataset.resize;
  const root = document.documentElement;
  const varName = which === 'sidebar' ? '--sidebar-w' : '--list-w';
  const min = which === 'sidebar' ? 168 : 232;
  const max = which === 'sidebar' ? 400 : 560;

  const startX = e.clientX;
  const startVal = parseFloat(getComputedStyle(root).getPropertyValue(varName)) || min;

  handle.classList.add('is-dragging');
  document.body.classList.add('is-resizing');

  const move = (ev) => {
    const next = clamp(startVal + (ev.clientX - startX), min, max);
    root.style.setProperty(varName, `${next}px`);
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    handle.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing');

    const v = Math.round(parseFloat(getComputedStyle(root).getPropertyValue(varName)));
    if (which === 'sidebar') Library.config.prefs.sidebarWidth = v;
    else Library.config.prefs.listWidth = v;
    Library.saveConfig().catch(() => {});
  };

  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

/* ========================= 全局快捷键 ========================= */

/**
 * 当前生效的键位表（actionId -> 归一化键位）。
 * 由 Library.config.prefs.shortcuts 归一化得来，设置面板改动后重新计算。
 */
let bindings = defaultBindings();

/** 从配置里重算键位表。设置面板保存后调用。 */
export function reloadShortcuts() {
  bindings = normalizeBindings(Library.config?.prefs?.shortcuts || {});
  return bindings;
}

/* 订阅放在模块作用域：键位表是纯计算，不依赖 start() 是否跑完，
   这样即使应用停在欢迎屏，改键也能立即生效、测试也更好写。 */
bus.on(EV.SHORTCUTS, () => reloadShortcuts());

/** 供设置面板 / 测试读取当前生效的键位。 */
export function getShortcuts() {
  return { ...bindings };
}

/** 各动作的处理函数。键位只是「怎么触发」，动作本身在这里。 */
const SHORTCUT_HANDLERS = {
  new: () => bus.emit(EV.NEW),
  save: () => Editor.save(),
  search: () => {
    const box = document.querySelector('.searchbox input');
    if (box) { box.focus(); box.select(); }
  },
  focus: () => toggleFocus(),
  cycleMode: () => {
    const order = ['edit', 'split', 'preview'];
    const cur = document.getElementById('app')?.dataset.mode || 'split';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    Editor.setMode(next);
    toast(`已切换到「${next === 'edit' ? '编辑' : next === 'split' ? '分屏' : '预览'}」`, 'info', 1200);
  },
  aiPolish: () => { if (aiReady()) bus.emit(EV.ACTION_POLISH); },
  aiTitle: () => { if (aiReady()) bus.emit(EV.ACTION_TITLE); },
};

document.addEventListener('keydown', (e) => {
  if (!state.ready) return;
  // 全屏大日历打开时由它自己接管键盘
  if (state.bigcalOpen) return;
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea';

  // Esc 永远保留：关闭弹层 / 退出专注模式，不参与自定义
  if (e.key === 'Escape') {
    if (state.focus) {
      // 全屏由浏览器自己接管 Esc（它先退全屏、我们不抢），这里只处理布局。
      // 若没有全屏可退（例如从菜单进入、全屏请求被拒），才主动切回普通布局。
      const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      if (!isFs) toggleFocus(false);
      return;
    }
    closePopover();
    if (typing) e.target.blur();
    return;
  }

  const hit = fromEvent(e);
  if (!hit) return;

  for (const id of Object.keys(bindings)) {
    if (bindings[id] !== hit) continue;
    const handler = SHORTCUT_HANDLERS[id];
    if (!handler) continue;
    e.preventDefault();
    handler();
    return;
  }
});

/* ========================= 启动 ========================= */

boot().catch((err) => {
  console.error(err);
  const w = document.getElementById('welcome');
  w.hidden = false;
  w.innerHTML = '';
  w.append(el('div', { class: 'welcome__card' }, [
    el('div', { class: 'welcome__mark', style: 'background:var(--danger)', html: icon('alert', 30) }),
    el('h1', { class: 'welcome__title', text: '启动失败' }),
    el('p', { class: 'welcome__desc', text: err.message || String(err) }),
    el('button', { class: 'btn btn--primary btn--block', type: 'button', text: '重新加载', onclick: () => location.reload() }),
  ]));
});
