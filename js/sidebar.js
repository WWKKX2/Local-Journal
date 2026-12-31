/* ==========================================================================
   sidebar.js — 左侧毛玻璃侧边栏
   导航 / 日记本 / 标签 / 主题 / 设置
   ========================================================================== */

import { state, bus, EV, applyTheme, applyAccent, ACCENTS } from './store.js';
import { Library } from './library.js';
import { Storage } from './storage.js';
import { icon, iconFilled } from './icons.js';
import { el, colorForTag, openAuthorPage } from './utils.js';
import { promptDialog, confirmDialog, toast, popover, closePopover } from './dialogs.js';

let refs = {};

export const Sidebar = { mount, render };

function mount() {
  const side = document.getElementById('sidebar');
  side.innerHTML = '';

  refs.count = el('span', { class: 'sidebar__brand-count' });

  const brand = el('div', { class: 'sidebar__brand' }, [
    el('div', { class: 'sidebar__brand-mark', html: icon('feather', 15) }),
    el('div', { class: 'sidebar__brand-text', text: '日记' }),
    refs.count,
  ]);

  refs.nav = el('nav', { class: 'sidebar__section' });
  refs.notebooks = el('div', { class: 'sidebar__section' });
  refs.tags = el('div', { class: 'sidebar__section' });

  refs.scroll = el('div', { class: 'sidebar__scroll scroll-y' }, [refs.nav, refs.notebooks, refs.tags]);

  refs.themeBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '外观', html: icon('sun', 17) });
  refs.themeBtn.addEventListener('click', openThemeMenu);

  refs.settingsBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '设置', html: icon('sliders', 17) });
  refs.settingsBtn.addEventListener('click', () => bus.emit(EV.ACTION_SETTINGS));

  refs.switchBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '切换日记库', html: icon('folderOpen', 17) });
  refs.switchBtn.addEventListener('click', switchLibrary);

  // 作者主页：exe 里走系统默认浏览器（__wbOpenAuthor），浏览器里新标签页打开
  refs.homeBtn = el('button', { class: 'iconbtn', type: 'button', 'data-tip': '作者主页 · GitHub', 'aria-label': '作者主页 · GitHub', html: iconFilled('github', 15) });
  refs.homeBtn.addEventListener('click', openAuthorPage);

  const foot = el('div', { class: 'sidebar__foot' }, [
    refs.themeBtn, refs.settingsBtn, refs.homeBtn,
    el('div', { class: 'grow' }),
    refs.switchBtn,
  ]);

  side.append(brand, refs.scroll, foot);
  render();
}

/* ========================= 渲染 ========================= */

function render() {
  if (!refs.nav) return;
  refs.count.textContent = `${Library.entries.length}`;
  renderNav();
  renderNotebooks();
  renderTags();
  renderThemeIcon();
}

function sectionLabel(text, onAdd = null, tip = '') {
  const node = el('div', { class: 'sidebar__label' }, [text]);
  if (onAdd) {
    const btn = el('button', {
      class: 'sidebar__label-add', type: 'button', 'data-tip': tip,
      html: icon('plus', 14), onclick: onAdd,
    });
    node.append(btn);
  }
  return node;
}

function navRow({ ic, text, count, active, onClick, color = null, more = null }) {
  const node = el('button', { class: 'navrow' + (active ? ' is-active' : ''), type: 'button' });
  node.append(color
    ? el('span', { class: 'navrow__dot', style: `background:${color}` })
    : el('span', { class: 'navrow__icon', html: icon(ic, 15) }));
  node.append(el('span', { class: 'navrow__text', text }));
  if (count !== undefined && count !== null) node.append(el('span', { class: 'navrow__count', text: String(count) }));
  if (more) {
    const mb = el('span', {
      class: 'navrow__more', role: 'button', tabindex: '0',
      html: icon('more', 14),
      onclick: (e) => { e.stopPropagation(); more(mb); },
    });
    node.append(mb);
  }
  node.addEventListener('click', (e) => { if (!e.target.closest('.navrow__more')) onClick(); });
  return node;
}

function renderNav() {
  refs.nav.innerHTML = '';
  const pinnedCount = Library.entries.filter((e) => e.pinned).length;

  refs.nav.append(navRow({
    ic: 'list', text: '全部日记', count: Library.entries.length,
    active: state.view === 'timeline' && !state.activeTag && state.activeNotebook === 'all' && !state.pinnedOnly,
    onClick: () => { resetFilters(); state.view = 'timeline'; bus.emit(EV.STATE); },
  }));
  refs.nav.append(navRow({
    ic: 'pin', text: '置顶', count: pinnedCount,
    active: state.pinnedOnly,
    onClick: () => { resetFilters(); state.pinnedOnly = true; bus.emit(EV.STATE); },
  }));
  refs.nav.append(navRow({
    ic: 'grid', text: '大日历',
    active: state.bigcalOpen,
    onClick: () => bus.emit(EV.BIGCAL, 'open'),
  }));
  refs.nav.append(navRow({
    ic: 'shuffle', text: '随机回顾',
    onClick: () => bus.emit(EV.ACTION_RANDOM),
  }));
  refs.nav.append(navRow({
    ic: 'scale', text: '体重记录',
    onClick: () => bus.emit(EV.WEIGHT),
  }));
  refs.nav.append(navRow({
    ic: 'trash', text: '回收站',
    active: state.view === 'trash',
    onClick: () => { state.view = 'trash'; bus.emit(EV.STATE); },
  }));
}

function renderNotebooks() {
  refs.notebooks.innerHTML = '';
  refs.notebooks.append(sectionLabel('日记本', addNotebook, '新建日记本'));
  const counts = Library.countByNotebook();

  for (const nb of Library.config.notebooks) {
    refs.notebooks.append(navRow({
      ic: 'book', text: nb, count: counts.get(nb) || 0,
      active: state.activeNotebook === nb,
      onClick: () => { resetFilters(); state.activeNotebook = nb; state.view = 'timeline'; bus.emit(EV.STATE); },
      more: (anchor) => notebookMenu(anchor, nb),
    }));
  }
}

function renderTags() {
  refs.tags.innerHTML = '';
  const tags = Library.allTags();
  if (!tags.length) return;

  refs.tags.append(sectionLabel('标签', null));
  const counts = Library.countByTag();
  for (const t of tags) {
    refs.tags.append(navRow({
      text: t, count: counts.get(t) || 0, color: colorForTag(t),
      active: state.activeTag === t,
      onClick: () => { resetFilters(); state.activeTag = t; state.view = 'timeline'; bus.emit(EV.STATE); },
      more: (anchor) => tagMenu(anchor, t),
    }));
  }
}

function resetFilters() {
  state.activeTag = null;
  state.activeNotebook = 'all';
  state.pinnedOnly = false;
  state.query = '';
  const input = document.querySelector('.searchbox input');
  if (input) input.value = '';
}

/* ========================= 菜单 ========================= */

function notebookMenu(anchor, nb) {
  popover(anchor, el('div', { style: 'width:168px' }, [
    el('button', {
      class: 'menu-item', type: 'button', html: icon('edit', 15) + '<span>重命名</span>',
      onclick: async () => {
        closePopover();
        const name = await promptDialog({ title: '重命名日记本', value: nb });
        if (!name || name === nb) return;
        if (Library.config.notebooks.includes(name)) return toast('已存在同名日记本', 'err');
        Library.config.notebooks = Library.config.notebooks.map((x) => (x === nb ? name : x));
        for (const e of Library.entries) if (e.notebook === nb) e.notebook = name;
        if (state.activeNotebook === nb) state.activeNotebook = name;
        await Library.saveConfig();
        for (const e of Library.entries.filter((x) => x.notebook === name)) await Library.save(e);
        toast('已重命名', 'ok');
        bus.emit(EV.ENTRIES);
      },
    }),
    el('div', { class: 'menu-sep' }),
    el('button', {
      class: 'menu-item menu-item--danger', type: 'button', html: icon('trash', 15) + '<span>删除日记本</span>',
      onclick: async () => {
        closePopover();
        if (Library.config.notebooks.length <= 1) return toast('至少保留一个日记本', 'err');
        const n = Library.entries.filter((e) => e.notebook === nb).length;
        const ok = await confirmDialog({
          title: `删除「${nb}」？`, danger: true, confirmText: '删除',
          message: n ? `该日记本下有 ${n} 篇日记，删除日记本不会删除日记，它们会归入第一个日记本。` : '该日记本为空。',
        });
        if (!ok) return;
        const fallback = Library.config.notebooks.find((x) => x !== nb);
        Library.config.notebooks = Library.config.notebooks.filter((x) => x !== nb);
        for (const e of Library.entries.filter((x) => x.notebook === nb)) {
          e.notebook = fallback;
          await Library.save(e);
        }
        if (state.activeNotebook === nb) state.activeNotebook = 'all';
        await Library.saveConfig();
        toast('已删除日记本', 'ok');
        bus.emit(EV.ENTRIES);
      },
    }),
  ]), { align: 'right' });
}

function tagMenu(anchor, tag) {
  popover(anchor, el('div', { style: 'width:168px' }, [
    el('button', {
      class: 'menu-item', type: 'button', html: icon('edit', 15) + '<span>重命名</span>',
      onclick: async () => {
        closePopover();
        const name = await promptDialog({ title: '重命名标签', value: tag });
        if (!name || name === tag) return;
        Library.config.tags = Library.config.tags.map((x) => (x === tag ? name : x));
        for (const e of Library.entries) {
          if ((e.tags || []).includes(tag)) {
            e.tags = e.tags.map((x) => (x === tag ? name : x));
            await Library.save(e);
          }
        }
        if (state.activeTag === tag) state.activeTag = name;
        await Library.saveConfig();
        toast('已重命名', 'ok');
        bus.emit(EV.ENTRIES);
      },
    }),
    el('button', {
      class: 'menu-item menu-item--danger', type: 'button', html: icon('x', 15) + '<span>删除标签</span>',
      onclick: async () => {
        closePopover();
        const ok = await confirmDialog({
          title: `删除标签「${tag}」？`, danger: true, confirmText: '删除',
          message: '将从所有日记中移除该标签，日记本身不受影响。',
        });
        if (!ok) return;
        Library.config.tags = Library.config.tags.filter((x) => x !== tag);
        for (const e of Library.entries) {
          if ((e.tags || []).includes(tag)) {
            e.tags = e.tags.filter((x) => x !== tag);
            await Library.save(e);
          }
        }
        if (state.activeTag === tag) state.activeTag = null;
        await Library.saveConfig();
        toast('已删除标签', 'ok');
        bus.emit(EV.ENTRIES);
      },
    }),
  ]), { align: 'right' });
}

async function addNotebook() {
  const name = await promptDialog({ title: '新建日记本', label: '名称', placeholder: '如：工作 / 旅行' });
  if (!name) return;
  if (Library.config.notebooks.includes(name)) return toast('已存在同名日记本', 'err');
  Library.config.notebooks.push(name);
  await Library.saveConfig();
  toast(`已创建「${name}」`, 'ok');
  bus.emit(EV.CONFIG);
}

function openThemeMenu() {
  const opts = [
    { id: 'system', label: '跟随系统', ic: 'sliders' },
    { id: 'light', label: '浅色', ic: 'sun' },
    { id: 'dark', label: '深色', ic: 'moon' },
  ];
  const box = el('div', { style: 'width:180px' });
  for (const o of opts) {
    box.append(el('button', {
      class: 'menu-item', type: 'button',
      html: icon(state.theme === o.id ? 'check' : o.ic, 15) + `<span>${o.label}</span>`,
      onclick: async (e) => {
        closePopover();
        applyTheme(o.id, e);
        Library.config.prefs.theme = o.id;
        renderThemeIcon();
        bus.emit(EV.CONFIG);
        await Library.saveConfig();
      },
    }));
  }

  // 强调色三选一：黛青 / 琥珀 / 藏蓝，与亮暗主题正交
  box.append(el('div', { class: 'menu-sep' }));
  box.append(el('div', {
    style: 'padding:2px 9px 4px;font-size:11px;color:var(--text-3);letter-spacing:.04em',
    text: '强调色',
  }));
  for (const a of ACCENTS) {
    box.append(el('button', {
      class: 'menu-item', type: 'button',
      html: (state.accent === a.id ? icon('check', 15) : `<span class="swatch swatch--${a.id}"></span>`)
        + `<span>${a.label}</span>`,
      onclick: async (e) => {
        closePopover();
        applyAccent(a.id, e);
        Library.config.prefs.accent = a.id;
        bus.emit(EV.CONFIG);
        toast(`已切换到「${a.label}」`, 'ok', 1400);
        await Library.saveConfig();
      },
    }));
  }
  popover(refs.themeBtn, box);
}

function renderThemeIcon() {
  const actual = document.documentElement.getAttribute('data-theme');
  refs.themeBtn.innerHTML = icon(actual === 'dark' ? 'moon' : 'sun', 17);
}

/* ========================= 切换日记库 ========================= */

async function switchLibrary() {
  if (state.storageKind !== 'fsa') {
    return toast('当前为内存模式，刷新页面后数据会清空，请先导出 zip 备份', 'err', 4200);
  }
  const ok = await confirmDialog({
    title: '切换日记库？', confirmText: '选择新文件夹',
    message: `当前日记库：${Storage.rootName}\n\n切换后会断开当前文件夹，原文件不受影响，可以随时切回来。`,
  });
  if (!ok) return;
  try {
    await Storage.forget();
    await Storage.pickAndUse();
    bus.emit(EV.LIBRARY_SWITCH);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    toast(`切换失败：${err.message}`, 'err');
  }
}
