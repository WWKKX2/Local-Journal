/* ==========================================================================
   shortcut-panel.js — 设置面板里的「快捷键」区块

   交互：点某个动作右侧的键位按钮进入录制态，然后直接按下想要的组合键。
   规则：
   - 只接受「修饰键 + 字母/数字/符号」或单独的 F1–F12（见 shortcuts.js）
   - 撞车时提示被哪个动作占用，并询问是否替换
   - 每个动作可单独恢复默认，也支持全部恢复
   ========================================================================== */

import { el } from './utils.js';
import { toast, confirmDialog } from './dialogs.js';
import { Library } from './library.js';
import { bus, EV } from './store.js';
import {
  ACTIONS, defaultBindings, normalizeBindings, normalize,
  format, fromEvent, findConflict, actionById,
} from './shortcuts.js';
import { icon } from './icons.js';

/** 与 settings.js 里的 section() 保持一致的标题样式 */
function section(title, desc, children) {
  return el('div', { class: 'sc-section' }, [
    el('div', {
      style: 'font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3);margin-bottom:4px',
      text: title,
    }),
    desc ? el('div', { class: 'muted', style: 'font-size:12.5px;margin-bottom:8px', text: desc }) : null,
    ...children,
  ]);
}

/**
 * 构建快捷键区块。
 * @param {HTMLElement} host 设置面板容器
 * @returns {{ render: Function, getBindings: Function, destroy: Function }}
 */
export function buildShortcutSection(host) {
  let bindings = normalizeBindings(Library.config?.prefs?.shortcuts || {});
  let recording = null;   // 正在录制的 actionId

  const list = el('div', { class: 'card sc-list' });

  /** 持久化并通知全局重新装载 */
  const persist = async () => {
    Library.config.prefs = Library.config.prefs || {};
    Library.config.prefs.shortcuts = { ...bindings };
    await Library.saveConfig();
    bus.emit(EV.SHORTCUTS);
  };

  /** 重新渲染整个列表（键位变化后调用，保证展示与数据一致） */
  const render = () => {
    list.innerHTML = '';
    for (const a of ACTIONS) {
      const isRec = recording === a.id;
      const key = bindings[a.id];
      const isDefault = key === a.def;

      const keyBtn = el('button', {
        class: `sc-key${isRec ? ' is-recording' : ''}${isDefault ? '' : ' is-custom'}`,
        type: 'button',
        title: isRec ? '按 Esc 取消' : '点击后按下新的组合键',
        onclick: (e) => {
          e.stopPropagation();
          if (isRec) { stopRecording(); render(); return; }
          startRecording(a.id);
        },
      }, [
        el('span', { text: isRec ? '按下组合键…' : format(key) }),
      ]);

      const row = el('div', { class: 'setting sc-row' }, [
        el('div', { class: 'setting__name', text: a.label }),
        el('div', { class: 'grow' }),
        !isDefault ? el('button', {
          class: 'sc-reset', type: 'button', title: '恢复默认',
          html: icon('undo', 14),
          onclick: (e) => { e.stopPropagation(); resetOne(a.id); },
        }) : null,
        keyBtn,
      ]);
      list.append(row);
    }
  };

  /* ---------------- 录制 ---------------- */

  let recHandler = null;
  let recCanceller = null;

  function stopRecording() {
    if (recHandler) document.removeEventListener('keydown', recHandler, true);
    if (recCanceller) document.removeEventListener('click', recCanceller, true);
    recHandler = null;
    recCanceller = null;
    recording = null;
  }

  function startRecording(id) {
    stopRecording();
    recording = id;
    render();

    recHandler = async (e) => {
      e.preventDefault();
      e.stopPropagation();

      // 录制期间 Esc = 取消
      if (e.key === 'Escape') { stopRecording(); render(); return; }

      const key = fromEvent(e);
      if (!key) {
        // 只按了修饰键（还没按主键），继续等
        if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Shift') return;
        toast('这个键位不能用：请用「⌘/Ctrl + 字母」或单独的 F1–F12', 'err', 2400);
        return;
      }

      stopRecording();
      await assign(id, key);
    };

    // 用局部常量捕获本次录制的 canceller，不要依赖外层 recCanceller：
    // setTimeout 在回调执行时才读变量，若期间已经 stopRecording()，
    // 外层变量已被置 null，就会把 null 注册成点击监听器（浏览器会直接抛错）。
    const canceller = (e) => {
      if (list.contains(e.target)) return;
      stopRecording();
      render();
    };
    recCanceller = canceller;

    document.addEventListener('keydown', recHandler, true);
    setTimeout(() => {
      // 期间若已换目标 / 已取消，就不要再注册，避免残留监听器
      if (recCanceller === canceller) {
        document.addEventListener('click', canceller, true);
      }
    }, 0);
  }

  /** 写入一个键位，处理冲突。 */
  async function assign(id, key) {
    const n = normalize(key);
    if (!n) { toast('无法识别的键位', 'err'); render(); return; }

    const conflictId = findConflict(bindings, n, id);
    if (conflictId) {
      const other = actionById(conflictId);
      const yes = await confirmDialog({
        title: '快捷键冲突',
        message: `「${format(n)}」已经被「${other?.label || conflictId}」占用。要用它替换吗？`,
        confirmText: '替换',
        danger: true,
      });
      if (!yes) { render(); return; }
      // 原占用者回落到自己的默认键位；若与目标键位相同则清空，避免再次撞车
      const d = defaultBindings()[conflictId];
      if (d && d !== n) bindings[conflictId] = d;
      else delete bindings[conflictId];
    }

    bindings[id] = n;
    await persist();
    render();
    toast(`「${actionById(id)?.label}」已设为 ${format(n)}`, 'ok', 1800);
  }

  async function resetOne(id) {
    bindings[id] = defaultBindings()[id];
    await persist();
    render();
    toast(`已恢复默认：${format(bindings[id])}`, 'ok', 1600);
  }

  async function resetAll() {
    const yes = await confirmDialog({
      title: '恢复默认快捷键',
      message: '所有自定义键位都会被清除，恢复成默认设置。',
      confirmText: '恢复',
    });
    if (!yes) return;
    bindings = defaultBindings();
    await persist();
    render();
    toast('已恢复全部默认快捷键', 'ok', 1800);
  }

  render();

  host.append(section('快捷键', '点右侧键位进入录制，然后直接按想要的组合键。', [
    list,
    el('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, [
      el('button', {
        class: 'btn btn--sm', type: 'button', text: '全部恢复默认',
        onclick: resetAll,
      }),
      el('span', {
        class: 'muted', style: 'font-size:12px',
        text: 'Esc、Tab、方向键不可修改，它们保留给基础操作。',
      }),
    ]),
  ]));

  return {
    render,
    getBindings: () => ({ ...bindings }),
    destroy: () => { if (recording) stopRecording(); },
  };
}
