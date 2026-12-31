/* ==========================================================================
   settings.js — 设置面板
   日记库 / 外观 / 写作目标 / 快捷键 / 危险操作 / 关于
   ========================================================================== */

import { state, bus, EV, applyTheme, applyAccent, ACCENTS } from './store.js';
import { Library } from './library.js';
import { Storage } from './storage.js';
import { Editor } from './editor.js';
import { Split } from './split.js';
import { icon, iconFilled } from './icons.js';
import { el, AUTHOR_URL, openAuthorPage } from './utils.js';
import { openModal, confirmDialog, toast } from './dialogs.js';
import { buildShortcutSection } from './shortcut-panel.js';
import { Weight } from './weight-store.js';
import { exportLibraryZip, pickZipFile, askImportMode, importLibraryZip, confirmWipe } from './transfer.js';
import { buildLLMSection } from './llm-panel.js';

export const Settings = { open };

function open() {
  const body = el('div', {});
  const modal = openModal({
    title: '设置',
    wide: true,
    body,
    footer: [el('button', { class: 'btn btn--primary', type: 'button', text: '完成', onclick: () => modal.close() })],
  });
  fill(body, modal);
}

function section(title, children) {
  return el('div', { style: 'margin-bottom:20px' }, [
    el('div', { style: 'font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3);margin-bottom:4px', text: title }),
    ...children,
  ]);
}

function settingRow(name, desc, control) {
  return el('div', { class: 'setting' }, [
    el('div', { class: 'setting__main' }, [
      el('div', { class: 'setting__name', text: name }),
      desc ? el('div', { class: 'setting__desc', text: desc }) : null,
    ]),
    control,
  ]);
}

function fill(host, modal) {
  const prefs = Library.config.prefs;

  /* —— 日记库 —— */
  const isFsa = state.storageKind === 'fsa';
  host.append(section('日记库', [
    el('div', { class: 'card', style: 'padding:13px;margin-bottom:8px' }, [
      el('div', { class: 'row', style: 'gap:8px' }, [
        el('span', { style: 'color:var(--text-3)', html: icon(isFsa ? 'folderOpen' : 'alert', 17) }),
        el('div', { class: 'grow' }, [
          el('div', { style: 'font-weight:600;font-size:13.5px', text: isFsa ? Storage.rootName : '内存模式（降级）' }),
          el('div', { class: 'setting__desc', text: isFsa
            ? '日记以明文 .md 保存，可用资源管理器直接打开查看'
            : '当前浏览器不支持文件夹授权，数据仅存在内存中，关闭页面即清空' }),
        ]),
      ]),
    ]),
    el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, [
      el('button', {
        class: 'btn btn--sm', type: 'button',
        html: icon('download', 14) + '<span>导出整库 zip</span>',
        onclick: () => exportLibraryZip().catch((e) => toast(e.message, 'err')),
      }),
      el('button', {
        class: 'btn btn--sm', type: 'button',
        html: icon('upload', 14) + '<span>从 zip 导入</span>',
        onclick: async () => {
          const file = await pickZipFile();
          if (!file) return;
          const mode = await askImportMode();
          if (!mode) return;
          try {
            const r = await importLibraryZip(file, mode);
            Editor.clear();
            await reloadLibrary();
            modal.close();
            toast(`导入完成：写入 ${r.written}，跳过 ${r.skipped}，重命名 ${r.renamed}`, 'ok', 4000);
          } catch (err) { toast(`导入失败：${err.message}`, 'err', 4000); }
        },
      }),
      isFsa ? el('button', {
        class: 'btn btn--sm', type: 'button',
        html: icon('refresh', 14) + '<span>切换文件夹</span>',
        onclick: async () => {
          try {
            await Storage.forget();
            await Storage.pickAndUse();
            modal.close();
            bus.emit(EV.LIBRARY_SWITCH);
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            toast(`切换失败：${err.message}`, 'err');
          }
        },
      }) : null,
    ]),
  ]));

  /* —— 外观 —— */
  const themeSeg = el('div', { class: 'segmented' });
  for (const o of [{ id: 'system', label: '跟随系统' }, { id: 'light', label: '浅色' }, { id: 'dark', label: '深色' }]) {
    themeSeg.append(el('button', {
      class: 'segmented__item' + (state.theme === o.id ? ' is-active' : ''),
      type: 'button', dataset: { t: o.id }, text: o.label,
      onclick: async (e) => {
        for (const b of themeSeg.querySelectorAll('.segmented__item')) b.classList.toggle('is-active', b.dataset.t === o.id);
        applyTheme(o.id, e);
        prefs.theme = o.id;
        bus.emit(EV.CONFIG);
        await Library.saveConfig();
      },
    }));
  }

  /* 强调色：黛青 / 琥珀 / 藏蓝，三套主题与亮暗正交 */
  const accentSeg = el('div', { class: 'segmented' });
  for (const a of ACCENTS) {
    accentSeg.append(el('button', {
      class: 'segmented__item' + (state.accent === a.id ? ' is-active' : ''),
      type: 'button', dataset: { accent: a.id },
      html: `<span class="swatch swatch--${a.id}"></span><span>${a.label}</span>`,
      onclick: async (e) => {
        for (const b of accentSeg.querySelectorAll('.segmented__item')) b.classList.toggle('is-active', b.dataset.accent === a.id);
        applyAccent(a.id, e);
        prefs.accent = a.id;
        bus.emit(EV.CONFIG);
        await Library.saveConfig();
      },
    }));
  }

  const sizeInput = el('input', {
    type: 'range', min: '14', max: '21', step: '1', value: String(prefs.fontSize || 17),
    style: 'width:130px',
  });
  const sizeLabel = el('span', { class: 'mono', style: 'width:38px;text-align:right', text: `${prefs.fontSize || 17}px` });
  sizeInput.addEventListener('input', () => {
    const v = Number(sizeInput.value);
    sizeLabel.textContent = `${v}px`;
    document.documentElement.style.setProperty('--content-size', `${v}px`);
    prefs.fontSize = v;
  });
  sizeInput.addEventListener('change', () => Library.saveConfig().catch(() => {}));

  /* 分屏比例：与拖拽分隔条共用 prefs.splitRatio（0.25–0.75） */
  const ratioPct = Math.round(Split.getRatio() * 100);
  const splitInput = el('input', {
    type: 'range', min: String(Math.round(Split.MIN * 100)), max: String(Math.round(Split.MAX * 100)),
    step: '1', value: String(ratioPct), style: 'width:130px',
  });
  const splitLabel = el('span', { class: 'mono', style: 'width:38px;text-align:right', text: `${ratioPct}%` });
  splitInput.addEventListener('input', () => {
    const v = Number(splitInput.value);
    splitLabel.textContent = `${v}%`;
    Split.setRatio(v / 100);
  });
  splitInput.addEventListener('change', () => Split.setRatio(Number(splitInput.value) / 100, true));

  host.append(section('外观', [
    settingRow('主题', '深色 / 浅色 / 跟随系统', themeSeg),
    settingRow('强调色', '黛青 / 琥珀 / 藏蓝，三套主题任选', accentSeg),
    settingRow('正文字号', '编辑区与预览区同步生效', el('div', { class: 'row', style: 'gap:8px' }, [sizeInput, sizeLabel])),
    settingRow('分屏比例', '编辑区占的宽度；窄屏会自动改为上下堆叠', el('div', { class: 'row', style: 'gap:8px' }, [splitInput, splitLabel])),
  ]));

  /* —— 写作 —— */
  const goalInput = el('input', {
    class: 'input', type: 'number', min: '50', max: '20000', step: '50',
    value: String(Library.config.goal || 500), style: 'width:110px',
  });
  goalInput.addEventListener('change', async () => {
    const v = Math.max(50, Number(goalInput.value) || 500);
    Library.config.goal = v;
    state.goal = v;
    await Library.saveConfig();
    bus.emit(EV.CONFIG);
    toast(`每日目标已设为 ${v} 字`, 'ok', 1600);
  });

  host.append(section('写作', [
    settingRow('每日字数目标', '用于进度环与写作热力图的分级', el('div', { class: 'row', style: 'gap:6px' }, [goalInput, el('span', { class: 'muted', style: 'font-size:12px', text: '字' })])),
  ]));

  /* —— AI 助手 —— */
  buildLLMSection(host, modal.close);

  /* —— 快捷键（可自定义） —— */
  buildShortcutSection(host);

  /* —— 危险操作 —— */
  host.append(section('危险操作', [
    settingRow('清空当前日记库', '删除全部日记、图片与配置，不可撤销', el('button', {
      class: 'btn btn--sm btn--danger', type: 'button', text: '清空',
      onclick: async () => {
        const ok = await confirmWipe();
        if (!ok) return;
        const files = await Storage.listFilesDeep('entries').catch(() => []);
        for (const f of files) await Storage.deleteFile(f.path).catch(() => {});
        const assets = await Storage.listFilesDeep('assets').catch(() => []);
        for (const f of assets) await Storage.deleteFile(f.path).catch(() => {});
        const trash = await Storage.listFilesDeep('trash').catch(() => []);
        for (const f of trash) await Storage.deleteFile(f.path).catch(() => {});
        await Storage.writeText('journal.json', JSON.stringify({ ...Library.config, notebooks: ['个人'], tags: [] }, null, 2));
        // 体重记录也是用户数据，清空日记库时一并重置
        await Weight.clear().catch(() => {});
        Editor.clear();
        await reloadLibrary();
        modal.close();
        toast('日记库已清空', 'ok');
      },
    })),
  ]));

  /* —— 关于 —— */
  host.append(section('关于', [
    el('div', { class: 'card', style: 'padding:13px' }, [
      el('div', { style: 'font-size:13px;line-height:1.7;color:var(--text-2)' }, [
        el('div', { style: 'font-weight:600;color:var(--text-1);margin-bottom:5px', text: '日记 · 纯前端本地应用' }),
        el('div', { text: '不依赖任何后端服务。所有数据都是你本地文件夹里的明文 Markdown 文件，随时可以带走。' }),
        el('div', { text: '默认不发起任何网络请求；只有你主动启用上面的「AI 助手」后，应用才会按你的配置访问接口。' }),
        el('div', { style: 'margin-top:8px;font-size:12px;color:var(--text-3)', text: '依赖：fflate（本地打包，用于 zip 导入导出）· 图标与 Markdown 渲染均为手写实现' }),
        el('div', { style: 'margin-top:10px;padding-top:10px;border-top:1px solid var(--divider);display:flex;align-items:center;gap:6px' }, [
          el('span', { style: 'display:inline-flex;color:var(--text-3)', html: iconFilled('github', 14) }),
          el('a', {
            href: AUTHOR_URL, target: '_blank', rel: 'noopener noreferrer', onclick: openAuthorPage,
            style: 'display:inline-flex;align-items:center;gap:4px;font-size:12.5px;font-weight:500',
            html: '<span>github.com/WWKKX2</span>' + icon('external', 12),
          }),
        ]),
      ]),
    ]),
  ]));
}

async function reloadLibrary() {
  await Library.load();
  state.goal = Library.config.goal || 500;
  bus.emit(EV.ENTRIES);
  bus.emit(EV.CONFIG);
}
