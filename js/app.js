/* ==========================================================================
   app.js — 应用入口
   引导流程 → 存储装配 → 挂载各模块 → 事件编排 → 全局快捷键
   ========================================================================== */

import { state, bus, EV, applyTheme } from './store.js';
import { Storage } from './storage.js';
import { Library } from './library.js';
import { Editor } from './editor.js';
import { List } from './list.js';
import { Sidebar } from './sidebar.js';
import { Insights } from './insights.js';
import { Settings } from './settings.js';
import { Versions } from './versions.js';
import { BigCalendar } from './bigcalendar.js';
import { openTemplatePicker } from './templates.js';
import { exportEntryMarkdown, exportEntryHTML } from './transfer.js';
import { findByTitle } from './search.js';
import { icon } from './icons.js';
import { el, clamp, toISODate } from './utils.js';
import { toast, confirmDialog, closePopover } from './dialogs.js';

/* ========================= 引导 ========================= */

async function boot() {
  applyTheme(readCachedTheme());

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

/* ========================= 欢迎屏 ========================= */

function renderWelcome(reason) {
  const w = document.getElementById('welcome');
  w.hidden = false;
  w.innerHTML = '';

  const fsOk = Storage.fsSupported;
  const actions = el('div', { class: 'welcome__actions' });

  if (reason === 'permission') {
    actions.append(el('button', {
      class: 'btn btn--primary btn--block', type: 'button',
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

  w.append(el('div', { class: 'welcome__card' }, [
    el('div', { class: 'welcome__mark', html: icon('feather', 32) }),
    el('h1', { class: 'welcome__title', text: '日记' }),
    el('p', { class: 'welcome__desc', text: '完全运行在浏览器里的本地 Markdown 日记本。没有账号，没有云端，没有后端——你的日记就是你自己文件夹里的几个 .md 文件。' }),
    actions,
    el('div', { class: 'welcome__facts' }, facts.map(([t, d]) => el('div', {}, [
      el('div', { class: 'welcome__fact-title', text: t }),
      el('div', { class: 'welcome__fact-desc', text: d }),
    ]))),
    fsOk ? null : el('div', { class: 'welcome__warn', text: '当前浏览器不支持 File System Access API（Firefox / Safari 均不支持），因此无法直接读写本地文件夹。建议改用 Chrome 或 Edge 打开本页面，以获得完整的本地落盘体验；临时试用模式的数据在关闭页面后即消失，请务必用「导出 zip」备份。' }),
    el('div', { class: 'welcome__warn', style: 'background:var(--bg-hover);color:var(--text-3)' }, [
      el('div', { text: '提示：若用 file:// 直接双击打开，ES Modules 会被浏览器 CORS 策略拦截。请在项目目录下执行 `python -m http.server 8000`，再访问 http://localhost:8000 。' }),
    ]),
  ]));
}

/* ========================= 启动 ========================= */

async function start() {
  state.storageKind = Storage.kind;
  state.rootName = Storage.rootName;

  await Library.load();
  state.goal = Library.config.goal || 500;

  const prefs = Library.config.prefs || {};
  applyTheme(prefs.theme || 'system');
  cacheTheme(prefs.theme || 'system');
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

function wire() {
  bus.on(EV.ENTRIES, () => {
    List.render();
    Sidebar.render();
    Insights.renderStrip(List.stripContainer());
  });
  bus.on(EV.CONFIG, () => Sidebar.render());
  bus.on(EV.STATE, () => { List.render(); Sidebar.render(); });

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

  bus.on(EV.BIGCAL, () => { BigCalendar.toggle(); Sidebar.render(); });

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

  // 切换/关闭页面前尽量落盘
  document.addEventListener('visibilitychange', () => { if (document.hidden) Editor.flush(); });
  window.addEventListener('beforeunload', () => { Editor.flush(); });
}

async function selectEntry(entry) {
  if (state.draft && state.dirty) await Editor.flush();
  Editor.open(entry);
  Sidebar.render();
  List.render();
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

function toggleFocus() {
  state.focus = !state.focus;
  document.getElementById('app').classList.toggle('is-focus', state.focus);
  toast(state.focus ? '已进入专注模式（Esc 退出）' : '已退出专注模式', 'info', 1500);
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

document.addEventListener('keydown', (e) => {
  if (!state.ready) return;
  // 全屏大日历打开时由它自己接管键盘
  if (state.bigcalOpen) return;
  const mod = e.metaKey || e.ctrlKey;
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea';

  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); Editor.save(); return; }

  if (mod && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    bus.emit(EV.NEW);
    return;
  }

  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const box = document.querySelector('.searchbox input');
    if (box) { box.focus(); box.select(); }
    return;
  }

  if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    bus.emit(EV.FOCUS);
    return;
  }

  if (e.key === 'Escape') {
    if (state.focus) { bus.emit(EV.FOCUS); return; }
    closePopover();
    if (typing) e.target.blur();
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
