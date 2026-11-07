/* ==========================================================================
   ai-actions.js — AI 润色 / 拟标题的交互层
   从 editor.js 拆出来，避免那个文件继续膨胀（它已接近 600 行硬上限）。

   两条铁律：
     1. **绝不静默改写正文**。日记是私密内容，任何 AI 结果都必须先给用户看，
        由用户点「采用」才落笔。
     2. **不配置就不联网**。未启用时按钮直接给提示，不发起任何请求。
   ========================================================================== */

import { state, bus, EV } from './store.js';
import { LLM } from './llm.js';
import { icon } from './icons.js';
import { el, escapeHtml, countWords } from './utils.js';
import { openModal, toast } from './dialogs.js';

const TITLE_CANDIDATES = 3;

/** 当前是否可用（供工具栏按钮决定置灰与否） */
export function aiReady() { return LLM.isConfigured(); }

function warnUnconfigured() {
  toast('请先在「设置 → AI 助手」里配置接口并启用', 'err', 3400);
  bus.emit(EV.ACTION_SETTINGS);
}

/* ========================= 润色 ========================= */

/**
 * 润色当前日记。
 * 有选区时**只润色选中部分**（局部改写不牵连全文），无选区时润色全文。
 */
export async function polishEntry(refs) {
  if (!aiReady()) return warnUnconfigured();
  const { ta } = refs;
  if (!state.draft || !ta) { toast('请先打开一篇日记', 'err'); return; }

  const hasSelection = ta.selectionEnd > ta.selectionStart;
  const source = hasSelection ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ta.value;

  if (!source.trim()) { toast('这里没有可润色的内容', 'err'); return; }
  if (countWords(source) < 5) { toast('内容太短，不需要润色', 'info', 1800); return; }

  const adopted = await runPreview({
    title: 'AI 润色',
    source,
    emptyHint: '模型没有返回内容。可以换个模型，或在设置里关掉「流式输出」再试。',
    call: (onDelta, signal) => LLM.polish(source, { onDelta, signal }).then((r) => r.text),
  });
  if (adopted === null) return;

  if (hasSelection) ta.setRangeText(adopted, ta.selectionStart, ta.selectionEnd, 'end');
  else ta.value = adopted;

  state.draft.body = ta.value;
  // 借用 input 事件走编辑器既有的 markDirty 链路（自动保存 / 预览 / 统计 / 版本历史）
  ta.dispatchEvent(new Event('input', { bubbles: false }));
  ta.focus();
  toast(hasSelection ? '已替换选中片段' : '已替换全文', 'ok');
}

/* ========================= 拟标题 ========================= */

export async function suggestTitleForEntry(refs) {
  if (!aiReady()) return warnUnconfigured();
  const d = state.draft;
  if (!d) { toast('请先打开一篇日记', 'err'); return; }
  if (!String(d.body || '').trim()) { toast('正文是空的，拟不出标题', 'err'); return; }

  // 让模型一次给几个备选，用户挑一个 —— 比「只给一个、不满意就重来」顺手
  const { messages } = LLM.buildMessages('title', d.body);
  messages[0].content += `\n5. 一次给出 ${TITLE_CANDIDATES} 个不同角度的备选，每行一个，不要编号。`;

  const raw = await runPreview({
    title: 'AI 拟标题',
    source: null,                 // 标题场景不做左右对比（原文是正文，不是标题）
    emptyHint: '模型没有返回内容，换个模型再试。',
    call: (onDelta, signal) => LLM.chat(messages, { onDelta, signal }),
  });
  if (raw === null) return;

  const list = String(raw).split('\n')
    .map((l) => LLM.cleanTitle(l))
    .filter(Boolean)
    .slice(0, TITLE_CANDIDATES);
  if (!list.length) { toast('没能生成有效的标题', 'err'); return; }

  const chosen = (d.title || '').trim() ? await pickCandidate(list, d.title) : list[0];
  if (!chosen) return;

  state.draft.title = chosen;
  refs.title.value = chosen;
  refs.title.dispatchEvent(new Event('input', { bubbles: false }));
  toast('标题已更新', 'ok', 1600);
}

function pickCandidate(list, current) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };

    const rows = list.map((c) => el('button', {
      class: 'menu-item', type: 'button', style: 'height:auto;padding:9px 10px;text-align:left',
      html: icon('heading2', 15) + `<span style="white-space:normal">${escapeHtml(c)}</span>`,
      onclick: () => { finish(c); dlg.close(); },
    }));

    const dlg = openModal({
      title: '选择一个标题',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'setting__desc', text: `当前标题：「${current}」` }),
        el('div', { class: 'stack', style: 'gap:2px' }, rows),
      ]),
      footer: [el('button', { class: 'btn', type: 'button', text: '取消', onclick: () => { finish(null); dlg.close(); } })],
      onClose: () => finish(null),
    });
  });
}

/* ========================= 通用：调用 + 预览确认 ========================= */

/**
 * 跑一次 AI 调用，结果先进弹窗给用户过目。
 * @param {object} o
 * @param {string} o.title      弹窗标题
 * @param {string|null} o.source 原文（用于左右对比；传 null 则单栏显示）
 * @param {(onDelta, signal) => Promise<string>} o.call 实际调用
 * @param {string} o.emptyHint  模型返回空时的提示
 * @returns {Promise<string|null>} 用户采用的内容；取消/关闭返回 null
 */
function runPreview({ title, source, call, emptyHint }) {
  return new Promise((resolve) => {
    let settled = false;
    let produced = '';
    let running = false;
    const ac = new AbortController();

    const outText = el('div', { class: 'ai-preview__text' });
    const status = el('div', { class: 'setting__desc', text: '正在生成…' });
    const acceptBtn = el('button', { class: 'btn btn--primary', type: 'button', text: '采用', disabled: true });
    const retryBtn = el('button', { class: 'btn', type: 'button', html: icon('refresh', 14) + '<span>重试</span>' });

    function finish(value) {
      if (settled) return;
      settled = true;
      ac.abort();
      resolve(value);
    }

    const resultCol = el('div', { class: 'ai-preview__col' }, [
      el('div', { class: 'ai-preview__head', text: 'AI 结果' }),
      outText,
    ]);

    const body = el('div', {}, [
      source === null
        ? el('div', { class: 'ai-preview ai-preview--single' }, [resultCol])
        : el('div', { class: 'ai-preview' }, [
            el('div', { class: 'ai-preview__col' }, [
              el('div', { class: 'ai-preview__head', text: '原文' }),
              el('div', { class: 'ai-preview__text', text: source }),
            ]),
            resultCol,
          ]),
      el('div', { style: 'margin-top:10px' }, [status]),
    ]);

    const dlg = openModal({
      title,
      wide: true,
      body,
      footer: [
        retryBtn,
        el('button', { class: 'btn', type: 'button', text: '放弃', onclick: () => { finish(null); dlg.close(); } }),
        acceptBtn,
      ],
      onClose: () => finish(null),
    });

    acceptBtn.addEventListener('click', () => { finish(produced); dlg.close(); });

    async function attempt() {
      if (running) return;
      running = true;
      produced = '';
      outText.textContent = '';
      outText.classList.remove('is-error');
      acceptBtn.disabled = true;
      retryBtn.disabled = true;
      status.style.color = '';
      status.textContent = '正在生成…';

      try {
        const r = await call((delta) => {
          produced += delta;
          outText.textContent = produced;
          acceptBtn.disabled = !produced.trim();
          status.textContent = `生成中… ${countWords(produced)} 字`;
        }, ac.signal);

        // 流式模式下 call 已经把增量喂给 onDelta，返回值是空的
        if (!produced && typeof r === 'string') {
          produced = r;
          outText.textContent = produced;
        }

        if (!produced.trim()) {
          status.style.color = 'var(--danger)';
          status.textContent = emptyHint;
        } else {
          acceptBtn.disabled = false;
          status.style.color = 'var(--text-3)';
          status.textContent = source === null
            ? `完成 · 共 ${countWords(produced)} 字`
            : `完成 · ${countWords(produced)} 字（原文 ${countWords(source)} 字）`;
        }
      } catch (err) {
        if (err && err.kind === 'abort') return;
        outText.classList.add('is-error');
        status.style.color = 'var(--danger)';
        status.textContent = LLM.describeError(err);
      } finally {
        running = false;
        retryBtn.disabled = false;
      }
    }

    retryBtn.addEventListener('click', attempt);
    attempt();
  });
}
