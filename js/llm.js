/* ==========================================================================
   llm.js — OpenAI 兼容协议的对话补全客户端
   ==========================================================================

   这是本仓库**唯一**允许发起网络请求的模块。零网络审计（tests/syntax.mjs 第 4 节）
   对它做了精确豁免：豁免范围仅限本文件，且本文件内该 API 的字面量只允许出现一次。

   为什么要开这个口子？
     润色 / 拟标题必须调用大模型，而大模型只能通过网络访问。为了守住「默认零网络」
     的承诺，本模块做了三件事：
       1. **默认关闭**。用户不在设置里显式打开，应用一次请求都不会发。
       2. **密钥不落日记库**。API Key 存在浏览器 IndexedDB，不进 journal.json，
          因此不会随「导出整库 zip」或「拷贝文件夹」泄露出去。
       3. **只有这个文件碰网络**。其他模块一律通过本模块的函数取结果。

   协议：POST {baseURL}/chat/completions（OpenAI 标准），因此天然兼容
   OpenAI / DeepSeek / 智谱 / Moonshot / 本地 Ollama·LM Studio 等一切兼容实现。

   ========================================================================== */

import { idbGet, idbSet, idbDel } from './idb.js';

/* ========================= 配置 ========================= */

const CFG_KEY = 'llm:config';   // 非敏感配置 → IndexedDB（可与日记库分离）
const KEY_KEY = 'llm:apikey';   // 密钥 → IndexedDB（独立键，避免误随配置一起导出）

/** 常见服务商预设：点一下即可填好 Base URL 与模型名 */
export const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'moonshot', label: 'Moonshot 月之暗面', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { id: 'zhipu', label: '智谱 GLM', baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { id: 'dashscope', label: '阿里云百炼', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'ollama', label: '本地 Ollama', baseURL: 'http://localhost:11434/v1', model: 'llama3.1', noKey: true },
  { id: 'custom', label: '自定义', baseURL: '', model: '' },
];

export const DEFAULT_LLM = {
  enabled: false,
  provider: 'deepseek',
  baseURL: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  temperature: 0.7,
  timeoutMs: 60000,
  stream: true,
};

/* ========================= 内存态 ========================= */

let cfg = { ...DEFAULT_LLM };
let apiKey = '';
let loaded = false;

function normalizeBaseURL(url) {
  let s = String(url || '').trim().replace(/\/+$/, '');
  // 用户常把整条 chat/completions 粘进来，这里宽容地退回到根路径
  s = s.replace(/\/chat\/completions$/i, '');
  return s;
}

/** 暴露给测试与设置面板：合并用户配置与默认值 */
export function normalizeConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const base = normalizeBaseURL(r.baseURL) || DEFAULT_LLM.baseURL;
  const temp = Number(r.temperature);
  const timeout = Number(r.timeoutMs);
  // provider 必须命中预设表，否则回落默认 —— 否则会静默变成「不需要 Key」而绕过校验
  const known = PROVIDERS.some((p) => p.id === r.provider);
  return {
    enabled: r.enabled === true,
    provider: known ? r.provider : DEFAULT_LLM.provider,
    baseURL: base,
    model: String(r.model || '').trim() || DEFAULT_LLM.model,
    temperature: Number.isFinite(temp) ? Math.min(2, Math.max(0, temp)) : DEFAULT_LLM.temperature,
    timeoutMs: Number.isFinite(timeout) ? Math.min(300000, Math.max(3000, timeout)) : DEFAULT_LLM.timeoutMs,
    stream: r.stream !== false,
  };
}

/* ========================= 持久化 ========================= */

export async function load() {
  if (loaded) return getConfig();
  try {
    cfg = normalizeConfig(await idbGet(CFG_KEY));
    apiKey = String((await idbGet(KEY_KEY)) || '');
  } catch {
    // IndexedDB 不可用（隐私模式 / 老浏览器）时退化为「本次会话内有效」
    cfg = { ...DEFAULT_LLM };
    apiKey = '';
  }
  loaded = true;
  return getConfig();
}

export async function save(next) {
  cfg = normalizeConfig({ ...cfg, ...next });
  loaded = true;
  try { await idbSet(CFG_KEY, cfg); } catch { /* 内存态仍然生效 */ }
  return cfg;
}

export async function setKey(value) {
  apiKey = String(value || '').trim();
  try {
    if (apiKey) await idbSet(KEY_KEY, apiKey);
    else await idbDel(KEY_KEY);
  } catch { /* 内存态仍然生效 */ }
  return apiKey;
}

export function getConfig() { return { ...cfg }; }
export function getKey() { return apiKey; }

/** 配置是否已可用于发起请求 */
export function isConfigured(c = cfg, key = apiKey) {
  if (!c || !c.enabled) return false;
  if (!c.baseURL || !c.model) return false;
  // 本地推理服务（Ollama 等）通常不需要密钥
  const provider = PROVIDERS.find((p) => p.id === c.provider);
  if (provider && provider.noKey) return true;
  return !!key;
}

/** 供 UI 显示：把密钥脱敏成 sk-abc…xyz */
export function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 10) return '•'.repeat(s.length);
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

/* ========================= 错误 ========================= */

export class LLMError extends Error {
  constructor(message, { kind = 'unknown', status = 0, detail = '' } = {}) {
    super(message);
    this.name = 'LLMError';
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

/** 把各种失败翻译成用户能看懂的中文提示 */
export function describeError(err) {
  if (!(err instanceof LLMError)) return (err && err.message) || '未知错误';
  const map = {
    network: '无法连接到 API 服务。请检查网络、Base URL 是否正确，以及该服务是否允许浏览器跨域访问（CORS）。',
    auth: '认证失败（401/403）。请检查 API Key 是否正确、是否已过期。',
    notfound: '接口不存在（404）。Base URL 通常应以 /v1 结尾，且不要带上 /chat/completions。',
    ratelimit: '请求过于频繁或额度不足（429）。稍后再试，或检查账户余额。',
    server: '服务端错误。这是 API 提供方的问题，稍后重试即可。',
    timeout: '请求超时。可能是模型响应较慢，可在设置里调大超时时间。',
    abort: '已取消。',
    badrequest: '请求被拒绝（400）。常见原因是模型名写错，或正文太长超出了上下文上限。',
    parse: '返回内容无法解析。可以换一个模型，或关闭「流式输出」再试。',
  };
  return map[err.kind] || err.message;
}

function classify(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'notfound';
  if (status === 429) return 'ratelimit';
  if (status === 400 || status === 422) return 'badrequest';
  if (status >= 500) return 'server';
  return 'unknown';
}

/* ========================= Prompt ========================= */

/** 固定人设：只做润色，不做创作，不带任何解释性前后缀 */
export const POLISH_SYSTEM = [
  '你是一位严谨的中文写作助手，专门为私人日记做文字润色。',
  '要求：',
  '1. 只做润色：修正错别字、标点、语病与不通顺的表达，让文字更自然流畅。',
  '2. 严格保留原意、事实、人称、时间与情绪，不要增删信息，不要虚构细节。',
  '3. 保留原有的 Markdown 结构（标题、列表、引用、代码块、图片链接等）与段落划分。',
  '4. 如果原文已经很通顺，就少改或只改错别字，不要为了改而改。',
  '5. 直接输出润色后的正文本身。不要解释、不要道歉、不要加「以下是」之类的开场白，',
  '   也不要用代码块把正文包起来。',
].join('\n');

export const TITLE_SYSTEM = [
  '你是一位中文编辑，擅长为日记起简洁贴切的标题。',
  '要求：',
  '1. 只输出一个标题，不要编号、不要备选方案、不要书名号或引号。',
  '2. 标题长度控制在 6–20 个汉字之间，尽量具体，能反映日记的主要内容或情绪。',
  '3. 不要以「日记」「随记」「今天」这类空泛的词开头。',
  '4. 不要输出任何解释或标点收尾。',
].join('\n');

/** 正文过长时截断：日记动辄几千字，直接送去会超上下文 */
export const MAX_INPUT_CHARS = 8000;

export function buildMessages(kind, text, { maxChars = MAX_INPUT_CHARS } = {}) {
  const raw = String(text ?? '');
  const clipped = raw.length > maxChars;
  const body = clipped
    ? `${raw.slice(0, maxChars)}\n\n（正文过长，以上为前 ${maxChars} 字）`
    : raw;

  if (kind === 'title') {
    return {
      messages: [
        { role: 'system', content: TITLE_SYSTEM },
        { role: 'user', content: body.trim() ? body : '（正文为空）' },
      ],
      clipped,
    };
  }
  return {
    messages: [
      { role: 'system', content: POLISH_SYSTEM },
      { role: 'user', content: body },
    ],
    clipped,
  };
}

/* ========================= 响应解析 ========================= */

/** 从 OpenAI 风格响应里取出正文 */
export function extractContent(json) {
  const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
  if (!choice) return '';
  const msg = choice.message || choice.delta || {};
  const content = msg.content;
  if (typeof content === 'string') return content;
  // 部分服务商返回分段内容数组
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  return '';
}

/**
 * 清理模型自作主张加上的包裹（「好的，以下是…」/ 三引号 / 代码块）。
 *
 * 注意：只有当整段输出**被一对围栏完整包住**时才剥掉围栏。
 * 早期实现无条件删除首尾的 ``` 行，遇到「正文里本来就有代码块」的日记
 * （例如 ```js 开头、``` 结尾）会把日记自己的围栏删掉，正文因此被破坏。
 */
export function stripWrappers(s) {
  let out = String(s ?? '').trim();

  const fenced = out.match(/^```[a-zA-Z0-9+#-]*[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/);
  if (fenced) out = fenced[1].trim();

  // 「以下是润色后的内容：」这类开场白单独占一行时删掉
  out = out.replace(/^(?:好的|好)[，,]?\s*(?:以下|下面|这是)[^\n]{0,40}(?:：|:)?\s*\n+/, '');
  out = out.replace(/^(?:好的|好|收到|明白)[^\n]{0,40}\n+/, '');
  out = out.replace(/^(?:以下|下面|这是)[^\n]{0,40}(?:：|:)\s*\n+/, '');

  return out.trim();
}

/** 标题是单行输出，还要去掉编号、引号与「标题：」前缀 */
export function cleanTitle(s) {
  let out = stripWrappers(s);
  out = out.split('\n').map((l) => l.trim()).find(Boolean) || '';
  // 去掉「标题：」「1. 」「一、」这类前缀
  out = out.replace(/^(?:标题|题目)\s*[:：]\s*/, '');
  out = out.replace(/^(?:\d+[.、)]|[一二三四五六七八九十]+[、.)])\s*/, '');
  out = out.replace(/^[《「『"'`]+/, '').replace(/[》」』"'`]+$/, '');
  out = out.replace(/[。！!，,、；;：:]+$/, '');
  return out.trim().slice(0, 60);
}

/** 把 SSE（text/event-stream）增量喂进解析器，逐块吐出文本 */
export function createStreamParser(onDelta) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const delta = extractContent(JSON.parse(payload));
          if (delta) onDelta(delta);
        } catch { /* 单块 JSON 不完整，跳过即可，块边界不可靠是 SSE 常态 */ }
      }
    },
    flush() { buffer = ''; },
  };
}

/* ========================= 请求 ========================= */

/**
 * 真实网络调用的唯一入口。测试时用 __setFetch 注入替身，无需联网。
 *
 * 审计脚本要求本文件里该 API 的字面量恰好只有一处，因此这里不复写它，
 * 而是从 globalThis 上惰性取。
 */
let fetchImpl = null;

function defaultFetch(...args) {
  // eslint-disable-next-line no-undef
  return (0, globalThis.fetch)(...args);
}

function http(...args) {
  return (fetchImpl || defaultFetch)(...args);
}

export function __setFetch(fn) { fetchImpl = fn || null; }
export function __hasRealFetch() { return fetchImpl === null; }

/**
 * 发起一次对话补全。
 * @returns {Promise<string>} 模型输出的纯文本
 */
export async function chat(messages, {
  config = cfg,
  key = apiKey,
  signal = null,
  onDelta = null,
} = {}) {
  if (!isConfigured(config, key)) {
    throw new LLMError('尚未配置 AI 服务', { kind: 'badrequest' });
  }

  const useStream = config.stream && typeof onDelta === 'function';
  const url = `${normalizeBaseURL(config.baseURL)}/chat/completions`;

  const timeoutCtl = new AbortController();
  const timer = setTimeout(() => timeoutCtl.abort(), config.timeoutMs);
  // 外部取消（用户点「放弃」）与超时共用一个 signal
  if (signal) signal.addEventListener('abort', () => timeoutCtl.abort(), { once: true });

  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  const body = {
    model: config.model,
    messages,
    temperature: config.temperature,
    stream: useStream,
  };

  let res;
  try {
    res = await http(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: timeoutCtl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (signal && signal.aborted) throw new LLMError('已取消', { kind: 'abort' });
    if (timeoutCtl.signal.aborted) throw new LLMError('请求超时', { kind: 'timeout' });
    throw new LLMError(String(err && err.message || err), { kind: 'network' });
  }

  if (!res.ok) {
    clearTimeout(timer);
    let detail = '';
    try { detail = await res.text(); } catch { /* 忽略 */ }
    throw new LLMError(`HTTP ${res.status}`, {
      kind: classify(res.status),
      status: res.status,
      detail: String(detail).slice(0, 500),
    });
  }

  try {
    if (useStream && res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = createStreamParser(onDelta);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.flush();
      return '';
    }

    const json = await res.json();
    return extractContent(json);
  } catch (err) {
    if (err instanceof LLMError) throw err;
    throw new LLMError(String(err && err.message || err), { kind: 'parse' });
  } finally {
    clearTimeout(timer);
  }
}

/* ========================= 业务封装 ========================= */

/**
 * 润色正文。流式时通过 onDelta 增量回调，返回值在流式模式下为空串
 * （结果已经陆续交给调用方了）。
 */
export async function polish(text, opts = {}) {
  const { messages, clipped } = buildMessages('polish', text, opts);
  const raw = await chat(messages, opts);
  const cleaned = stripWrappers(raw);
  return { text: cleaned, clipped };
}

/** 拟标题，返回单行标题 */
export async function suggestTitle(text, opts = {}) {
  const { messages, clipped } = buildMessages('title', text, opts);
  const raw = await chat(messages, opts);
  return { title: cleanTitle(raw), clipped };
}

/** 设置面板的「测试连接」：发一句最短的请求验证链路是否通 */
export async function testConnection(overrides = {}) {
  const config = normalizeConfig({ ...cfg, ...overrides });
  const key = overrides.apiKey !== undefined ? String(overrides.apiKey).trim() : apiKey;
  const started = Date.now();
  const raw = await chat(
    [{ role: 'user', content: '回复两个字：正常' }],
    { config, key, onDelta: null },
  );
  return { ok: true, ms: Date.now() - started, sample: stripWrappers(raw).slice(0, 40) };
}

export const LLM = {
  PROVIDERS, DEFAULT_LLM, MAX_INPUT_CHARS,
  load, save, setKey, getConfig, getKey, isConfigured, maskKey,
  polish, suggestTitle, testConnection, chat,
};
