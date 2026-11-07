/* ==========================================================================
   llm-panel.js — 设置面板里的「AI 助手」区块
   从 settings.js 拆出来，避免那个文件继续膨胀（单个文件 400 行目标）。
   职责：配置 OpenAI 兼容接口（服务商 / Base URL / 模型 / Key）、测试连接、开关。
   ========================================================================== */

import { icon } from './icons.js';
import { el } from './utils.js';
import { toast } from './dialogs.js';
import { LLM } from './llm.js';

export function section(title, children) {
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

/**
 * 往设置面板里填充 AI 区块。
 * @param {HTMLElement} host 容器
 * @param {() => void} onClose 关闭设置面板（跳转到编辑器用不到，预留）
 */
export function buildLLMSection(host, onClose) {
  const cfg = LLM.getConfig();
  const key = LLM.getKey();

  /* —— 启用开关 —— */
  const sw = el('button', {
    class: 'switch' + (cfg.enabled ? ' is-on' : ''), type: 'button', role: 'switch',
    'aria-checked': String(cfg.enabled), 'aria-label': '启用 AI 助手',
  });

  /* —— 服务商 —— */
  const providerSel = el('select', { class: 'input', style: 'width:180px' },
    LLM.PROVIDERS.map((p) => el('option', { value: p.id, text: p.label })));
  providerSel.value = cfg.provider;

  /* —— Base URL / 模型 / Key —— */
  const baseInput = el('input', {
    class: 'input', type: 'text', value: cfg.baseURL,
    placeholder: 'https://api.example.com/v1', spellcheck: 'false',
    style: 'width:100%;font-family:var(--font-mono);font-size:12.5px',
  });
  const modelInput = el('input', {
    class: 'input', type: 'text', value: cfg.model,
    placeholder: 'gpt-4o-mini', spellcheck: 'false',
    style: 'width:100%;font-family:var(--font-mono);font-size:12.5px',
  });
  const keyInput = el('input', {
    class: 'input', type: 'password', value: key,
    placeholder: 'sk-…', spellcheck: 'false', autocomplete: 'off',
    style: 'width:100%;font-family:var(--font-mono);font-size:12.5px',
  });

  const streamSw = el('button', {
    class: 'switch' + (cfg.stream ? ' is-on' : ''), type: 'button', role: 'switch',
    'aria-checked': String(cfg.stream), 'aria-label': '流式输出',
  });

  /* —— 字段可用性：关掉总开关或选了不需要 Key 的服务商时置灰 —— */
  const isLocal = () => (LLM.PROVIDERS.find((p) => p.id === providerSel.value) || {}).noKey === true;
  const fields = [baseInput, modelInput, keyInput, streamSw, providerSel];

  function syncEnabledState() {
    const on = sw.classList.contains('is-on');
    for (const f of fields) f.disabled = !on;
    const local = isLocal();
    keyInput.disabled = !on || local;
    keyInput.placeholder = local ? '本地服务通常无需密钥' : 'sk-…';
    for (const r of body.querySelectorAll('.llm-row')) r.style.opacity = on ? '1' : '0.5';
  }

  /* —— 测试连接 —— */
  const testBtn = el('button', {
    class: 'btn btn--sm', type: 'button',
    html: icon('plug', 14) + '<span>测试连接</span>',
  });
  const testOut = el('span', { class: 'setting__desc', style: 'margin-top:0' });

  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    const old = testBtn.innerHTML;
    testBtn.innerHTML = icon('refresh', 14) + '<span>测试中…</span>';
    testOut.textContent = '';
    try {
      const r = await LLM.testConnection({
        enabled: true,
        provider: providerSel.value,
        baseURL: baseInput.value,
        model: modelInput.value,
        apiKey: keyInput.value,
      });
      testOut.style.color = 'var(--success)';
      testOut.textContent = `连接正常（${r.ms} ms）`;
      toast('AI 服务连接正常', 'ok');
    } catch (err) {
      testOut.style.color = 'var(--danger)';
      testOut.textContent = LLM.describeError(err);
      toast('连接失败，详情见下方提示', 'err', 3200);
    } finally {
      testBtn.disabled = false;
      testBtn.innerHTML = old;
    }
  });

  /* —— 持久化：输入即存，不需要点「保存」 —— */
  const persist = () => LLM.save({
    enabled: sw.classList.contains('is-on'),
    provider: providerSel.value,
    baseURL: baseInput.value,
    model: modelInput.value,
    stream: streamSw.classList.contains('is-on'),
  }).catch(() => {});

  sw.addEventListener('click', () => {
    const on = !sw.classList.contains('is-on');
    sw.classList.toggle('is-on', on);
    sw.setAttribute('aria-checked', String(on));
    syncEnabledState();
    persist();
    toast(on ? 'AI 助手已启用' : 'AI 助手已关闭', 'info', 1600);
  });

  streamSw.addEventListener('click', () => {
    const on = !streamSw.classList.contains('is-on');
    streamSw.classList.toggle('is-on', on);
    streamSw.setAttribute('aria-checked', String(on));
    persist();
  });

  providerSel.addEventListener('change', () => {
    const p = LLM.PROVIDERS.find((x) => x.id === providerSel.value);
    if (p && p.id !== 'custom') {
      baseInput.value = p.baseURL;
      modelInput.value = p.model;
    }
    syncEnabledState();
    persist();
  });

  baseInput.addEventListener('change', persist);
  modelInput.addEventListener('change', persist);
  keyInput.addEventListener('change', async () => {
    await LLM.setKey(keyInput.value);
    toast(keyInput.value.trim() ? 'API Key 已保存在本机浏览器' : 'API Key 已清除', 'ok', 2000);
  });

  /* —— 组装 —— */
  const field = (label, node) => el('div', { class: 'llm-row', style: 'margin-bottom:8px' }, [
    el('div', { class: 'field__label', style: 'margin-bottom:4px', text: label }),
    node,
  ]);

  const body = el('div', {}, [
    settingRow('AI 润色 / 拟标题', '默认关闭。关闭时应用不会发起任何网络请求', sw),
    el('div', { class: 'card', style: 'padding:13px;margin-top:8px' }, [
      el('div', { class: 'llm-row', style: 'margin-bottom:8px' }, [
        el('div', { class: 'field__label', style: 'margin-bottom:4px', text: '服务商' }),
        providerSel,
      ]),
      field('Base URL（OpenAI 兼容接口根路径）', baseInput),
      field('模型名', modelInput),
      field('API Key', keyInput),
      settingRow('流式输出', '边生成边显示，长文润色时体感更快', streamSw),
      el('div', { class: 'row', style: 'gap:8px;margin-top:4px' }, [testBtn, testOut]),
      el('div', { style: 'margin-top:10px;font-size:11.5px;line-height:1.6;color:var(--text-3)' }, [
        el('div', { text: '· API Key 只保存在本机浏览器的 IndexedDB，不会写进 journal.json，也不随「导出整库 zip」带走。' }),
        el('div', { text: '· 应用直接访问你填写的接口地址，不经过任何中间服务器。' }),
        el('div', { text: '· 若浏览器报跨域（CORS）错误，说明该服务商未开放浏览器直连；可改用本地 Ollama / LM Studio，或走自己的中转。' }),
        el('div', { text: '· 启用后，你选中的日记正文会被发送到该接口——请自行确认服务方可信。' }),
      ]),
    ]),
  ]);

  syncEnabledState();
  host.append(section('AI 助手', [body]));
}
