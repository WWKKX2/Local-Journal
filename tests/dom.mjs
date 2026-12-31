#!/usr/bin/env node
/* ==========================================================================
   dom.mjs — DOM 组装与交互路径测试
   本项目零构建、零浏览器测试，纯逻辑断言（smoke.mjs）覆盖不到「DOM 组装 / 交互绑定」这一层。
   这里用一个极简 DOM shim 真实调用模块函数，捕获 el() 用法错误、选择器写错、
   属性名拼错之类的运行时异常。
   注意：这不是渲染测试，只保证「不抛错 + 结构合理」。

   运行：node tests/dom.mjs
   ========================================================================== */

/* ---------- 极简 DOM shim（必须在导入业务模块之前装好） ---------- */

const registry = new Map();   // id -> node，供 getElementById 使用

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase();
    this.children = [];
    this.parent = null;
    this.dataset = {};
    this.attrs = {};
    this.style = {
      _v: {},
      setProperty(k, v) { this._v[k] = v; },
      getPropertyValue(k) { return this._v[k] ?? ''; },
    };
    this._text = '';
    this._html = '';
    this._classes = new Set();
    this.clientWidth = 1200;
    this.clientHeight = 600;
  }

  /* --- class --- */
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() {
    const self = this;
    return {
      add: (...c) => c.forEach((x) => self._classes.add(x)),
      remove: (...c) => c.forEach((x) => self._classes.delete(x)),
      contains: (c) => self._classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !self._classes.has(c) : !!force;
        if (on) self._classes.add(c); else self._classes.delete(c);
        return on;
      },
    };
  }

  /* --- 文本 / HTML --- */
  set innerHTML(v) { this._html = v; this.children = []; }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = v; }
  get textContent() { return this._text; }

  /* --- 属性 --- */
  setAttribute(k, v) {
    if (k === 'class') { this.className = v; return; }
    this.attrs[k] = v;
    if (k === 'id') registry.set(v, this);
  }
  getAttribute(k) { return k === 'class' ? this.className : this.attrs[k]; }
  set hidden(v) { this.attrs.hidden = v; }
  get hidden() { return !!this.attrs.hidden; }

  /* --- value（表单控件：input / select / textarea） ---
     真实 DOM 里 value 与 value 属性是两套东西，shim 里合并成一份即可。 */
  set value(v) { this.attrs.value = v; }
  get value() { return this.attrs.value ?? ''; }
  set disabled(v) { this.attrs.disabled = !!v; }
  get disabled() { return !!this.attrs.disabled; }
  set selected(v) { this.attrs.selected = !!v; }
  get selected() { return !!this.attrs.selected; }

  /* --- 树操作 --- */
  append(...cs) {
    for (const c of cs) { if (c && typeof c === 'object') { c.parent = this; } this.children.push(c); }
  }
  /** dialogs.js 的 toast 用的是 appendChild，与 append 等价 */
  appendChild(c) {
    if (c && typeof c === 'object') c.parent = this;
    this.children.push(c);
    return c;
  }
  insertBefore(node, ref) {
    const i = this.children.indexOf(ref);
    node.parent = this;
    if (i < 0) this.children.push(node); else this.children.splice(i, 0, node);
  }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  /** Node.contains：沿 parent 链上溯，用于「点击是否落在某个容器内」的判断 */
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parent;
    }
    return false;
  }

  /* --- 查询 ---
     支持三种写法（够本项目用，不实现完整 CSS 选择器）：
       'div'           标签
       '.a' / '.a.b'   单个或多个 class
       '.a .b'         后代（祖先后代关系）
     不支持 :hover / [attr] / > 等，需要时再加。 */
  _matches(sel) {
    const tag = (sel.match(/^[a-zA-Z][\w-]*/) || [null])[0];
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    const classes = [...sel.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
    return classes.every((c) => this._classes.has(c));
  }
  /** 后代选择器：末段匹配自身，前面的段按祖先链依次匹配 */
  _matchesChain(parts) {
    if (!this._matches(parts[parts.length - 1])) return false;
    let p = this.parent;
    let i = parts.length - 2;
    while (i >= 0) {
      if (!p || typeof p._matches !== 'function') return false;
      if (p._matches(parts[i])) i--;
      p = p.parent;
    }
    return true;
  }
  _match(sel) {
    const parts = String(sel).trim().split(/\s+/).filter(Boolean);
    return parts.length > 1 ? this._matchesChain(parts) : this._matches(parts[0]);
  }
  querySelector(sel) {
    for (const c of this.children) {
      if (c instanceof FakeNode) {
        if (c._match(sel)) return c;
        const deep = c.querySelector(sel);
        if (deep) return deep;
      }
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (!(c instanceof FakeNode)) continue;
        if (c._match(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  /* --- 事件 / 其它 --- */
  addEventListener(type, fn) {
    if (!this._handlers) this._handlers = {};
    (this._handlers[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._handlers?.[type];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  /** 测试用：手动派发事件 */
  fire(type, ev) {
    for (const fn of [...(this._handlers?.[type] || [])]) fn(ev);
  }
  focus() {}
  setPointerCapture() {}
  getBoundingClientRect() {
    return { top: 0, left: 0, width: this.clientWidth, height: this.clientHeight,
             right: this.clientWidth, bottom: this.clientHeight };
  }
}

globalThis.Node = FakeNode;

/* 记录挂在 document 上的监听器，便于手动派发 keydown（全局快捷键测试用） */
const docHandlers = new Map();
const fireDoc = (type, ev) => { for (const fn of [...(docHandlers.get(type) || [])]) fn(ev); };

globalThis.document = {
  createElement: (t) => new FakeNode(t),
  createTextNode: (s) => { const n = new FakeNode('#text'); n._text = String(s); return n; },
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: (id) => registry.get(id) || null,
  addEventListener: (t, fn) => { (docHandlers.get(t) || docHandlers.set(t, new Set()).get(t)).add(fn); },
  removeEventListener: (t, fn) => { docHandlers.get(t)?.delete(fn); },
  documentElement: new FakeNode('html'),
  body: new FakeNode('body'),
  // 全屏 API 在 Node 里不存在 —— app.js 的专注模式必须能在缺失时安全降级
  fullscreenElement: null,
};

/* window 上的事件要能被手动触发（拖拽的 pointermove / pointerup 挂在 window 上） */
const winHandlers = new Map();
globalThis.window = {
  matchMedia: () => ({ matches: false }),
  addEventListener: (t, fn) => { (winHandlers.get(t) || winHandlers.set(t, new Set()).get(t)).add(fn); },
  removeEventListener: (t, fn) => { winHandlers.get(t)?.delete(fn); },
};
const fireWindow = (type, ev) => { for (const fn of [...(winHandlers.get(type) || [])]) fn(ev); };

globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);

/* 可手动触发的 ResizeObserver 替身 */
let resizeCb = null;
globalThis.ResizeObserver = class {
  constructor(cb) { resizeCb = cb; }
  observe() {}
  disconnect() { resizeCb = null; }
};
const fireResize = () => resizeCb && resizeCb([], {});

/* ---------- 断言工具 ---------- */

let pass = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`); }
};
const head = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);
const noThrow = (name, fn) => {
  try { const v = fn(); ok(name, true); return v; }
  catch (err) { ok(name, false, err.message); return null; }
};

/* ---------- 数据准备 ---------- */

const { Library } = await import('../js/library.js');
const { Storage } = await import('../js/storage.js');
const { el, toISODate, addDays } = await import('../js/utils.js');
const { buildMoodChart, Insights } = await import('../js/insights.js');
const { Split } = await import('../js/split.js');

await Storage.useMemory('DomTest');
await Library.load();
Library.entries.length = 0;
const dayOf = (n) => toISODate(addDays(new Date(), n));

/* ==========================================================================
   1. 心情趋势图：空数据分支
   ========================================================================== */
head('[1] 心情趋势图 · 空数据');

const emptyNode = noThrow('空数据不抛异常', () => buildMoodChart(30));
ok('空数据返回空状态卡片', emptyNode && emptyNode.className === 'empty', emptyNode && emptyNode.className);

Library.entries.push({ date: dayOf(-2), mood: '' });
const stillEmpty = noThrow('仅有「无心情」日记时仍走空状态', () => buildMoodChart(30));
ok('无有效心情时为空状态', stillEmpty && stillEmpty.className === 'empty');

/* ==========================================================================
   2. 心情趋势图：有数据分支
   ========================================================================== */
head('[2] 心情趋势图 · 有数据');

Library.entries.push(
  { date: dayOf(0), mood: '🤩', words: 10 },
  { date: dayOf(-1), mood: '😢', words: 10 },
  { date: dayOf(-3), mood: '😐', words: 10 },
);

const chart = noThrow('有数据不抛异常', () => buildMoodChart(30));
ok('图表容器含 3 个区块（统计 / 图 / 分布）', chart && chart.children.length === 3, String(chart && chart.children.length));

const svgWrap = chart && chart.children[1].children[1];
ok('第二块内嵌了完整 SVG', !!(svgWrap && /^<svg[\s\S]*<\/svg>$/.test(svgWrap.innerHTML)));

const dist = chart && chart.children[2].children[1];
ok('分布区渲染出 3 种心情', dist && dist.children.length === 3, String(dist && dist.children.length));

ok('三档区间均可渲染', [30, 90, 365].every((d) => {
  try { return buildMoodChart(d).children.length === 3; } catch { return false; }
}));

Library.entries.push({ date: dayOf(-200), mood: '🙂', words: 10 });
ok('长区间含稀疏数据不抛异常', (() => {
  try { return buildMoodChart(365).children.length === 3; } catch { return false; }
})());

/* ==========================================================================
   3. 分栏比例：读写与夹取
   ========================================================================== */
head('[3] 分栏比例 · 读写');

// 先清掉，验证缺省值
delete Library.config.prefs.splitRatio;
ok('未设置时默认 0.5', Split.getRatio() === 0.5, String(Split.getRatio()));

Library.config.prefs.splitRatio = 0.4;
ok('读取已保存的值', Split.getRatio() === 0.4, String(Split.getRatio()));

ok('低于下限被夹到 0.25', Split.setRatio(0.1) === 0.25, String(Split.setRatio(0.1)));
ok('高于上限被夹到 0.75', Split.setRatio(0.9) === 0.75, String(Split.setRatio(0.9)));
ok('夹取后的值写回了 prefs', Library.config.prefs.splitRatio === 0.75, String(Library.config.prefs.splitRatio));
ok('非法值回落 0.5', Split.setRatio('abc') === 0.5, String(Split.setRatio('abc')));
ok('MIN / MAX 已导出', Split.MIN === 0.25 && Split.MAX === 0.75);

Library.config.prefs.splitRatio = 0.3;
ok('reset() 回到均分', Split.reset() === 0.5 && Library.config.prefs.splitRatio === 0.5);

/* ==========================================================================
   4. 分栏条：挂载与交互属性
   ========================================================================== */
head('[4] 分栏条 · 挂载');

// 复刻 editor.js 的 DOM 结构
const editorBody = el('div', { class: 'editorpane__body', id: 'editorbody' }, [
  el('section', { class: 'pane pane--editor' }),
  el('section', { class: 'pane pane--preview' }),
]);

Library.config.prefs.splitRatio = 0.35;
const mounted = noThrow('mount() 不抛异常', () => { Split.mount(); return true; });
ok('mount() 成功返回', mounted === true);

const bar = editorBody.querySelector('.pane-split');
ok('分隔条已插入', !!bar);
ok('分隔条位于两栏之间', editorBody.children.map((c) => c.className).join('|') ===
   'pane pane--editor|pane-split|pane pane--preview',
   editorBody.children.map((c) => c.className).join('|'));
ok('分隔条可键盘聚焦（tabindex）', bar && bar.getAttribute('tabindex') === '0');
ok('分隔条角色为 separator', bar && bar.getAttribute('role') === 'separator');
ok('分隔条默认纵向', bar && bar.getAttribute('aria-orientation') === 'vertical');
ok('aria-valuenow 反映当前比例', bar && bar.getAttribute('aria-valuenow') === '35', bar && bar.getAttribute('aria-valuenow'));
ok('aria-valuemin / max 正确', bar && bar.getAttribute('aria-valuemin') === '25' && bar.getAttribute('aria-valuemax') === '75');
ok('含抓手元素', !!(bar && bar.querySelector('.pane-split__grip')));
ok('--split-pct 已按 prefs 写入', editorBody.style.getPropertyValue('--split-pct') === '35',
   editorBody.style.getPropertyValue('--split-pct'));

// 比例变化时同步 CSS 变量
Split.setRatio(0.6);
ok('setRatio 更新 CSS 变量', editorBody.style.getPropertyValue('--split-pct') === '60',
   editorBody.style.getPropertyValue('--split-pct'));
ok('setRatio 更新 aria-valuenow', bar.getAttribute('aria-valuenow') === '60', bar.getAttribute('aria-valuenow'));

/* ==========================================================================
   5. 分栏条：窄屏上下堆叠
   ========================================================================== */
head('[5] 分栏条 · 窄屏堆叠');

editorBody.clientWidth = 1200;
fireResize();
ok('宽容器不堆叠', !editorBody.classList.contains('is-stacked'));
ok('宽容器 aria-orientation 为 vertical', bar.getAttribute('aria-orientation') === 'vertical');

editorBody.clientWidth = 560;
fireResize();
ok('窄容器切到 is-stacked', editorBody.classList.contains('is-stacked'));
ok('窄容器 aria-orientation 变为 horizontal', bar.getAttribute('aria-orientation') === 'horizontal');

editorBody.clientWidth = 1100;
fireResize();
ok('变宽后取消堆叠', !editorBody.classList.contains('is-stacked'));

// 重复 mount 不应留下两个分隔条（Editor.mount 会重建 DOM）
Split.mount();
ok('重复 mount 不会重复插入', editorBody.querySelectorAll('.pane-split').length === 1,
   String(editorBody.querySelectorAll('.pane-split').length));

/* ==========================================================================
   6. 分栏条：拖拽 / 双击 / 键盘
   ========================================================================== */
head('[6] 分栏条 · 交互');

const ptr = (x, y = 300) => ({ button: 0, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
const key = (k) => ({ key: k, preventDefault() {}, stopPropagation() {} });

editorBody.clientWidth = 1200;
editorBody.clientHeight = 600;
fireResize();
let curBar = editorBody.querySelector('.pane-split');

Split.setRatio(0.5);
curBar.fire('pointerdown', ptr(600));
ok('拖拽开始：分隔条标记 is-dragging', curBar.classList.contains('is-dragging'));
ok('拖拽开始：body 标记 is-resizing', document.body.classList.contains('is-resizing'));

fireWindow('pointermove', ptr(840));
ok('拖拽中比例跟随指针', Math.abs(Split.getRatio() - 0.7) < 1e-9, String(Split.getRatio()));

fireWindow('pointerup', ptr(840));
ok('拖拽结束：清理 is-dragging', !curBar.classList.contains('is-dragging'));
ok('拖拽结束：清理 body 类名', !document.body.classList.contains('is-resizing'));
ok('拖拽结束：比例已落盘', Library.config.prefs.splitRatio === 0.7, String(Library.config.prefs.splitRatio));

// 越界夹取
curBar.fire('pointerdown', ptr(600));
fireWindow('pointermove', ptr(1400));
ok('拖过右边界夹到 0.75', Split.getRatio() === 0.75, String(Split.getRatio()));
fireWindow('pointermove', ptr(-200));
ok('拖过左边界夹到 0.25', Split.getRatio() === 0.25, String(Split.getRatio()));
fireWindow('pointerup', ptr(-200));
ok('越界拖拽后仍能正常收尾', !curBar.classList.contains('is-dragging'));

// 双击均分
Split.setRatio(0.3);
curBar.fire('dblclick', ptr(300));
ok('双击回到均分', Split.getRatio() === 0.5, String(Split.getRatio()));

// 键盘
Split.setRatio(0.5);
curBar.fire('keydown', key('ArrowRight'));
ok('→ 增加一个步长', Math.abs(Split.getRatio() - 0.52) < 1e-9, String(Split.getRatio()));
curBar.fire('keydown', key('ArrowLeft'));
ok('← 减少一个步长', Math.abs(Split.getRatio() - 0.5) < 1e-9, String(Split.getRatio()));
curBar.fire('keydown', key('Home'));
ok('Home 跳到下限 0.25', Split.getRatio() === 0.25, String(Split.getRatio()));
curBar.fire('keydown', key('End'));
ok('End 跳到上限 0.75', Split.getRatio() === 0.75, String(Split.getRatio()));
curBar.fire('keydown', key('Enter'));
ok('Enter 回到均分', Split.getRatio() === 0.5, String(Split.getRatio()));
curBar.fire('keydown', key('Escape'));
ok('未绑定的按键不改比例', Split.getRatio() === 0.5, String(Split.getRatio()));

// 上下堆叠时按纵向坐标换算
editorBody.clientWidth = 500;
fireResize();
ok('窄容器已堆叠', editorBody.classList.contains('is-stacked'));
curBar.fire('pointerdown', ptr(0, 150));
ok('堆叠拖拽时 body 标记 is-resizing-row', document.body.classList.contains('is-resizing-row'));
fireWindow('pointermove', ptr(0, 450));
ok('堆叠时按 clientY 换算比例', Math.abs(Split.getRatio() - 0.75) < 1e-9, String(Split.getRatio()));
fireWindow('pointerup', ptr(0, 450));
ok('堆叠拖拽收尾清理 is-resizing-row', !document.body.classList.contains('is-resizing-row'));

/* ==========================================================================
   7. 模块导出面
   ========================================================================== */
head('[7] 模块导出面');

ok('Insights.openMoodTrend 已导出', typeof Insights.openMoodTrend === 'function');
ok('Insights.openHeatmap 已导出', typeof Insights.openHeatmap === 'function');
ok('Insights.renderStrip 已导出', typeof Insights.renderStrip === 'function');
ok('Insights.random 已导出', typeof Insights.random === 'function');
ok('Split.apply / getRatio / setRatio / reset 已导出',
  ['apply', 'getRatio', 'setRatio', 'reset'].every((k) => typeof Split[k] === 'function'));

/* ==========================================================================
   8. AI 设置区块（llm-panel.js）
   ========================================================================== */
head('[8] AI 设置区块');

const { buildLLMSection } = await import('../js/llm-panel.js');
const { LLM: LLMmod } = await import('../js/llm.js');

// 默认状态：未启用
await LLMmod.save({ enabled: false });
const panelHost = el('div', {});
const built = noThrow('buildLLMSection 不抛异常', () => { buildLLMSection(panelHost, () => {}); return true; });
ok('成功构建', built === true);

const card = panelHost.querySelector('.card');
ok('渲染出配置卡片', !!card);

// 面板里带 .input 的控件：服务商 select + Base URL + 模型 + Key（Key 是 password）
const inputs = panelHost.querySelectorAll('.input');
ok('包含服务商 / Base URL / 模型 / Key 四个输入控件', inputs.length === 4, String(inputs.length));
const baseInput = inputs.find((n) => n.getAttribute('type') === 'text' && n.value.includes('://'));
const modelInput = inputs.find((n) => n.getAttribute('type') === 'text' && !n.value.includes('://'));
const keyInput = inputs.find((n) => n.getAttribute('type') === 'password');
ok('Base URL 输入框存在', !!baseInput);
ok('模型名输入框存在', !!modelInput);
ok('API Key 输入框是 password 类型', !!keyInput);

const switches = panelHost.querySelectorAll('.switch');
ok('包含启用开关与流式开关', switches.length === 2, String(switches.length));
ok('默认未启用时开关是关闭态', !switches[0].classList.contains('is-on'));

const selects = panelHost.querySelectorAll('select');
ok('服务商下拉已渲染', selects.length === 1);
ok('下拉含全部预设服务商',
  selects[0] && selects[0].children.length === LLMmod.PROVIDERS.length,
  String(selects[0] && selects[0].children.length));

const btnLabels = panelHost.querySelectorAll('button').map((b) => b.textContent || b._html || '');
ok('含「测试连接」按钮', btnLabels.some((t) => t.includes('测试连接')));

/* 启用后应写入配置（此处 IndexedDB 不可用，走内存态） */
switches[0].fire('click', {});
ok('点开关后变为启用态', switches[0].classList.contains('is-on'));
ok('aria-checked 同步', switches[0].getAttribute('aria-checked') === 'true');
ok('配置写入内存态', LLMmod.getConfig().enabled === true);

switches[0].fire('click', {});
ok('再点一次关闭', !switches[0].classList.contains('is-on') && LLMmod.getConfig().enabled === false);

/* 未启用时字段应置灰 */
ok('未启用时 Base URL 置灰', baseInput.disabled === true);
switches[0].fire('click', {});
ok('启用后 Base URL 可用', baseInput.disabled === false);
switches[0].fire('click', {});

/* 切换服务商应回填 URL 与模型 */
{
  const sel = selects[0];
  sel.value = 'ollama';
  sel.fire('change', {});
  ok('切换服务商回填 Base URL', baseInput.value.includes('11434'), baseInput.value);
  ok('切换服务商回填模型名', modelInput.value === 'llama3.1', modelInput.value);
  ok('本地服务无需 Key → Key 输入框置灰', keyInput.disabled === true);
}

/* ==========================================================================
   9. 编辑器 AI 按钮（ai-actions.js 契约）
   ========================================================================== */
head('[9] 编辑器 AI 按钮');

const { aiReady, polishEntry, suggestTitleForEntry } = await import('../js/ai-actions.js');

ok('aiReady / polishEntry / suggestTitleForEntry 已导出',
  [aiReady, polishEntry, suggestTitleForEntry].every((f) => typeof f === 'function'));

await LLMmod.save({ enabled: false });
ok('未配置时 aiReady() 为 false', aiReady() === false);
await LLMmod.save({ enabled: true, provider: 'openai' });
await LLMmod.setKey('');
ok('启用但无 Key 时仍为 false', aiReady() === false);
await LLMmod.setKey('sk-dom-test');
ok('启用且有 Key 时 aiReady() 为 true', aiReady() === true);

/* 未配置时调用不应抛异常，只给提示（此处只验证不抛错） */
await LLMmod.save({ enabled: false });
{
  const fakeRefs = { ta: el('textarea'), title: el('input') };
  let threw4 = false;
  try { await polishEntry(fakeRefs); } catch { threw4 = true; }
  ok('未配置时润色不抛异常', !threw4);
  threw4 = false;
  try { await suggestTitleForEntry(fakeRefs); } catch { threw4 = true; }
  ok('未配置时拟标题不抛异常', !threw4);
}

/* 收尾：恢复未配置状态，避免影响其它测试 */
await LLMmod.save({ enabled: false });
await LLMmod.setKey('');

/* ==========================================================================
   10. 专注模式快捷键（app.js 全局 keydown）
   ========================================================================== */
head('[10] 专注模式快捷键');

/* app.js 在 import 期会 boot()，但 shim 里没有真实存储，boot 会停在欢迎屏、
   state.ready 保持 false，全局快捷键会被守卫挡掉。这里只关心 keydown 绑定本身，
   所以 import 之后直接把 ready 置为 true（state 是 store.js 导出的普通对象），
   绕开「必须有一个可用日记库」的前置条件。
   重点回归：以前专注模式是 ⌘/Ctrl+Shift+F，被 Chrome 的「在页面中查找」抢走。 */
registry.set('welcome', el('div', { id: 'welcome' }));
const appEl = el('div', { id: 'app' });
registry.set('app', appEl);
registry.set('toasts', el('div', { id: 'toasts' }));
registry.set('sidebar', el('aside', { id: 'sidebar' }));
registry.set('listpane', el('section', { id: 'listpane' }));
registry.set('editorpane', el('main', { id: 'editorpane' }));

/* 构造一个最小可用的键盘事件对象（shim 里没有 KeyboardEvent） */
const keyEv = (key, { mod = false, shift = false, code } = {}) => ({
  key,
  code: code || key,
  metaKey: mod,
  ctrlKey: mod,
  altKey: false,
  shiftKey: shift,
  target: el('div'),
  preventDefault() { this._prevented = true; },
  stopPropagation() { this._stopped = true; },
  _prevented: false,
  _stopped: false,
});

await import('../js/app.js');

/* boot() 在 shim 里会停在欢迎屏（没有真实存储），手动放行快捷键守卫 */
const { state: appState } = await import('../js/store.js');
appState.ready = true;
appState.bigcalOpen = false;
appState.focus = false;
appEl.classList.remove('is-focus');

/* 未就绪时段（state.ready 为 false）快捷键应当被忽略，先确认 handler 已挂上 */
ok('app.js 挂上了全局 keydown', (docHandlers.get('keydown')?.size || 0) > 0);

const pressKey = (key, opts) => {
  const ev = keyEv(key, opts);
  fireDoc('keydown', ev);
  return ev;
};

/* F11 是专注模式的默认键位 */
pressKey('F11', { code: 'F11' });
ok('按 F11 进入专注模式', appEl.classList.contains('is-focus'));

pressKey('F11', { code: 'F11' });
ok('再按 F11 退出专注模式', !appEl.classList.contains('is-focus'));

/* 自定义键位能生效：把 focus 改成 ⌘⇧G，原 F11 应失效 */
const { Library: Lib2 } = await import('../js/library.js');
const { bus: bus2 } = await import('../js/store.js');
Lib2.config.prefs.shortcuts = { focus: 'Mod+Shift+G' };
bus2.emit('shortcuts:changed');
pressKey('F11', { code: 'F11' });
ok('改键后 F11 不再触发专注模式', !appEl.classList.contains('is-focus'));
pressKey('G', { mod: true, shift: true });
ok('改键后自定义键 ⌘⇧G 能进入专注模式', appEl.classList.contains('is-focus'));
pressKey('G', { mod: true, shift: true });
ok('自定义键可再次退出', !appEl.classList.contains('is-focus'));
/* 复原为默认，避免影响后续断言 */
Lib2.config.prefs.shortcuts = {};
bus2.emit('shortcuts:changed');

/* 不进全屏时，Esc 要能退出专注模式（此处 fullscreenElement 为 null） */
pressKey('F11', { code: 'F11' });
ok('进入专注模式（Esc 用例前置）', appEl.classList.contains('is-focus'));
pressKey('Escape');
ok('无全屏时按 Esc 退出专注模式', !appEl.classList.contains('is-focus'));

/* 全屏 API 缺失（Node shim）时不得抛异常 —— 上面几次切换已经验证过，
   这里再显式断言一次回归意图 */
{
  let threw5 = false;
  try { pressKey('F11', { code: 'F11' }); pressKey('F11', { code: 'F11' }); } catch { threw5 = true; }
  ok('全屏 API 不存在时切换不抛异常', !threw5);
  ok('（收尾）已退出专注模式', !appEl.classList.contains('is-focus'));
}

/* ==========================================================================
   11. 快捷键设置面板（shortcut-panel.js）
   ========================================================================== */
head('[11] 快捷键设置面板');

/* 面板里多处逻辑是异步的（persist 里 await saveConfig、recCanceller 用 setTimeout 注册），
   断言前需要让出一个宏任务，否则会读到更新前的 DOM。 */
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  const { buildShortcutSection } = await import('../js/shortcut-panel.js');
  const { Library: Lib3 } = await import('../js/library.js');
  const { ACTIONS, format, normalizeBindings } = await import('../js/shortcuts.js');

  Lib3.config.prefs = Lib3.config.prefs || {};
  Lib3.config.prefs.shortcuts = {};
  Lib3.saveConfig = async () => {};

  const host = el('div', {});
  const api = buildShortcutSection(host);

  const rows = host.querySelectorAll('.sc-row');
  ok('渲染出全部动作行', rows.length === ACTIONS.length, `得到 ${rows.length}，期望 ${ACTIONS.length}`);
  const keys = host.querySelectorAll('.sc-key');
  ok('每个动作有一个键位按钮', keys.length === ACTIONS.length);
  ok('返回 getBindings()', typeof api.getBindings === 'function');
  ok('默认态下 getBindings 等于默认表',
    JSON.stringify(api.getBindings()) === JSON.stringify(normalizeBindings({})));

  /* 点键位按钮进入录制态 */
  const firstKey = keys[0];
  firstKey.fire('click', { stopPropagation() {} });
  const afterClick = host.querySelectorAll('.sc-key');
  ok('点击键位进入录制态（出现 is-recording）',
    afterClick.some((k) => k.classList.contains('is-recording')));
  /* shim 的 textContent 只返回节点自身文本，子节点文案要取 children[0] */
  ok('录制态文案提示「按下组合键」',
    afterClick.some((k) => (k.children[0]?.textContent || '').includes('按下组合键')));

  /* Esc 取消录制（录制监听挂在 document 上，用 fireDoc 触发） */
  fireDoc('keydown', keyEv('Escape', { code: 'Escape' }));
  const afterEsc = host.querySelectorAll('.sc-key');
  ok('按 Esc 退出录制态', !afterEsc.some((k) => k.classList.contains('is-recording')));

  /* 非法键位被拒绝，不写入 */
  const before = api.getBindings();
  host.querySelectorAll('.sc-key')[0].fire('click', { stopPropagation() {} });
  fireDoc('keydown', keyEv('a', { code: 'KeyA' }));   // 裸字母非法
  ok('裸字母不被接受', JSON.stringify(api.getBindings()) === JSON.stringify(before));

  /* 合法键位写入并持久化到 Library.config */
  fireDoc('keydown', keyEv('G', { mod: true, shift: true, code: 'KeyG' }));
  ok('合法组合键写入绑定表', api.getBindings().new === 'Mod+Shift+G',
    `实际 ${api.getBindings().new}`);
  ok('写入后同步到 Library.config.prefs.shortcuts',
    Lib3.config.prefs.shortcuts.new === 'Mod+Shift+G');

  /* destroy() 应清掉在途录制，不残留监听 */
  const host2 = el('div', {});
  const api2 = buildShortcutSection(host2);
  host2.querySelectorAll('.sc-key')[0].fire('click', { stopPropagation() {} });
  let threw = false;
  try { api2.destroy(); } catch { threw = true; }
  ok('destroy() 清理录制态不抛异常', !threw);

  /* 录制中改点另一个动作 → 录制目标切换，不叠加两个录制态 */
  const host3 = el('div', {});
  const api3 = buildShortcutSection(host3);
  host3.querySelectorAll('.sc-key')[0].fire('click', { stopPropagation() {} });
  host3.querySelectorAll('.sc-key')[1].fire('click', { stopPropagation() {} });
  const recCount = host3.querySelectorAll('.sc-key').filter((k) => k.classList.contains('is-recording')).length;
  ok('同时只允许一个录制态', recCount === 1, `实际 ${recCount}`);

  /* 录制中在面板外部点击 → 取消录制（recCanceller 依赖 Node.contains）。
     recCanceller 是用 setTimeout(...,0) 注册的（避免刚点开就被同一次点击取消），
     所以要先等一个 tick 再派发点击。 */
  await tick();
  const outside = el('div', {});
  let clickThrew = false;
  try { fireDoc('click', { target: outside }); } catch { clickThrew = true; }
  ok('面板外点击取消录制不抛异常', !clickThrew);
  ok('面板外点击后录制态已清除',
    !host3.querySelectorAll('.sc-key').some((k) => k.classList.contains('is-recording')));

  /* 单独恢复默认：改过的动作才出现 .sc-reset，点击后回到默认。
     构造前先清空自定义配置，保证起点是「全部默认」。 */
  Lib3.config.prefs.shortcuts = {};
  const host4 = el('div', {});
  const api4 = buildShortcutSection(host4);
  ok('未改动时不显示「恢复默认」按钮', host4.querySelectorAll('.sc-reset').length === 0);
  host4.querySelectorAll('.sc-key')[0].fire('click', { stopPropagation() {} });
  fireDoc('keydown', keyEv('J', { mod: true, code: 'KeyJ' }));
  await tick();   // assign() 里 await persist() 之后才 render
  ok('改动后出现「恢复默认」按钮', host4.querySelectorAll('.sc-reset').length === 1);
  host4.querySelectorAll('.sc-reset')[0].fire('click', { stopPropagation() {} });
  await tick();   // resetOne 里有 await persist()，render 在之后才跑
  ok('点「恢复默认」后回到默认键位', api4.getBindings().new === 'Mod+N',
    `实际 ${api4.getBindings().new}`);
  ok('恢复后「恢复默认」按钮消失', host4.querySelectorAll('.sc-reset').length === 0);

  /* 复原，避免影响后续 */
  Lib3.config.prefs.shortcuts = {};
}

/* ==========================================================================
   12. 体重面板（weight-panel.js）
   ========================================================================== */
head('[12] 体重面板');

{
  const { openWeightPanel } = await import('../js/weight-panel.js');
  const { Weight } = await import('../js/weight-store.js');

  await Weight.clear();

  const panel = openWeightPanel();
  const root = panel.modal.root;

  ok('渲染出录入表单', root.querySelectorAll('.weight-form').length === 1);
  ok('有数值输入框', root.querySelectorAll('.weight-input').length === 1);
  ok('单位有两个选项（千克 / 斤）',
    root.querySelectorAll('.weight-unit .segmented__item').length === 2);
  ok('有时间输入框', root.querySelectorAll('.weight-time').length === 1);
  ok('有记录按钮', root.querySelectorAll('.weight-add').length === 1);
  ok('空数据时显示空状态', root.querySelectorAll('.empty').length === 1);
  ok('空数据时没有统计格', root.querySelectorAll('.weight-stat').length === 0);

  /* ---- 录入一条 ---- */
  const num = root.querySelectorAll('.weight-input')[0];
  const addBtn = root.querySelectorAll('.weight-add')[0];

  num.value = '65.4';
  addBtn.fire('click', { stopPropagation() {} });
  await tick();

  ok('录入后写入数据', Weight.records.length === 1);
  ok('按千克录入存为 kg', Weight.records[0].kg === 65.4);
  ok('录入后出现记录行', root.querySelectorAll('.weight-row').length === 1);
  ok('录入后出现 4 个统计格', root.querySelectorAll('.weight-stat').length === 4);
  ok('录入后空状态消失', root.querySelectorAll('.empty').length === 0);
  ok('录入后渲染出图表',
    root.querySelectorAll('.weight-chart__svgwrap').length === 1
    && root.querySelectorAll('.weight-chart__svgwrap')[0].innerHTML.includes('<svg'));
  ok('录入后清空输入框', num.value === '');
  ok('首次记录标注「首次」',
    root.querySelectorAll('.weight-row__delta.is-none').length === 1);

  /* ---- 切换单位：已填数值应同步换算 ---- */
  num.value = '70';
  const unitBtns = root.querySelectorAll('.weight-unit .segmented__item');
  unitBtns[1].fire('click', { stopPropagation() {} });
  ok('切到斤后 70 kg → 140', num.value === '140');
  ok('面板记住当前单位', panel.getUnit() === 'jin');

  /* ---- 按斤录入（换一个时刻，避免与上一条落在同一分钟） ---- */
  /* 时间一律相对「今天」动态生成：写死日期的话，隔些天就会落到默认 30 天区间外 */
  const timeInput = root.querySelectorAll('.weight-time')[0];
  timeInput.value = `${dayOf(-1)}T08:00`;
  num.value = '132';
  addBtn.fire('click', { stopPropagation() {} });
  await tick();
  ok('按斤录入换算成 kg（132 斤 = 66 kg）',
    Weight.records.some((r) => r.kg === 66));
  ok('两条记录都出现在列表', root.querySelectorAll('.weight-row').length === 2);
  ok('列表里显示「斤」', root.querySelectorAll('.weight-row__kg')[0].textContent.includes('斤'));

  /* ---- 同一分钟重复提交：覆盖而不是追加 ---- */
  {
    const n = Weight.records.length;
    timeInput.value = `${dayOf(-1)}T08:00`;   // 与上一条同一分钟
    num.value = '134';                       // 134 斤 = 67 kg
    addBtn.fire('click', { stopPropagation() {} });
    await tick();
    ok('同一分钟重复提交不新增记录', Weight.records.length === n,
      `实际 ${Weight.records.length}，期望 ${n}`);
    ok('同一分钟重复提交会覆盖数值',
      Weight.records.some((r) => r.kg === 67));
    ok('覆盖后列表条数不变', root.querySelectorAll('.weight-row').length === n);
  }

  /* ---- 区间切换 ---- */
  const rangeBtns = root.querySelectorAll('.segmented__item');
  // 区间段的按钮文案里有「全部」，据此定位，避免和单位段混淆
  const allBtn = rangeBtns.find((b) => b.textContent === '全部');
  ok('存在「全部」区间按钮', !!allBtn);
  allBtn.fire('click', { stopPropagation() {} });
  ok('区间切到全部', panel.getRange() === null);
  ok('切换区间后仍渲染图表',
    root.querySelectorAll('.weight-chart__svgwrap').length === 1);

  /* ---- 非法输入不写入 ---- */
  const before = Weight.records.length;
  num.value = '999';
  addBtn.fire('click', { stopPropagation() {} });
  await tick();
  ok('超范围数值不写入', Weight.records.length === before);

  /* ---- 身高与 BMI ---- */
  const heightInput = root.querySelectorAll('.weight-height')[0];
  ok('有身高输入框', !!heightInput);
  ok('未填身高时没有 BMI 统计格',
    !root.querySelectorAll('.weight-stat__value').some((v) => v.classList.contains('is-bmi-normal')));

  heightInput.value = '170';
  heightInput.fire('change', {});
  await tick();

  ok('填身高后多出一个 BMI 统计格', root.querySelectorAll('.weight-stat').length === 5,
    `实际 ${root.querySelectorAll('.weight-stat').length}`);
  ok('BMI 分级为「正常」（66 kg / 170 cm ≈ 22.8）',
    root.querySelectorAll('.weight-stat__value').some((v) => v.classList.contains('is-bmi-normal')));
  ok('BMI 标签里带分级文案',
    root.querySelectorAll('.weight-stat__label').some((l) => l.textContent.includes('BMI')));
  ok('身高已写入数据', Weight.heightCm === 170);

  /* 非法身高被拒绝，且回退到原值 */
  heightInput.value = '40';
  heightInput.fire('change', {});
  await tick();
  ok('非法身高不写入', Weight.heightCm === 170);
  ok('非法身高后输入框回退', heightInput.value === '170');

  /* ---- 聚合方式切换 ---- */
  const aggBtns = root.querySelectorAll('.weight-agg .segmented__item');
  ok('聚合方式有三个选项（按次 / 周均 / 月均）', aggBtns.length === 3,
    `实际 ${aggBtns.length}`);
  ok('默认按次', panel.getAgg() === 'raw');

  const weekBtn = aggBtns.find((b) => b.textContent === '周均');
  ok('存在「周均」按钮', !!weekBtn);
  weekBtn.fire('click', { stopPropagation() {} });
  ok('切到周均', panel.getAgg() === 'week');
  ok('图例标注「周均」',
    root.querySelectorAll('.weight-chart__legend-main').some((n) => n.textContent.includes('周均')));
  ok('聚合后仍渲染图表',
    root.querySelectorAll('.weight-chart__svgwrap').length === 1
    && root.querySelectorAll('.weight-chart__svgwrap')[0].innerHTML.includes('<svg'));

  const monthBtn = root.querySelectorAll('.weight-agg .segmented__item').find((b) => b.textContent === '月均');
  monthBtn.fire('click', { stopPropagation() {} });
  ok('切到月均', panel.getAgg() === 'month');
  ok('图例标注「月均」',
    root.querySelectorAll('.weight-chart__legend-main').some((n) => n.textContent.includes('月均')));

  const rawBtn = root.querySelectorAll('.weight-agg .segmented__item').find((b) => b.textContent === '按次');
  rawBtn.fire('click', { stopPropagation() {} });
  ok('切回按次', panel.getAgg() === 'raw');

  /* 聚合只影响图表，明细列表仍是每次记录 */
  ok('明细列表条数与记录数一致', root.querySelectorAll('.weight-row').length === Weight.records.length);
  ok('明细区有标题', root.querySelectorAll('.weight-list__title').length === 1);

  /* ---- 目标与完成度 ---- */
  // 先切回千克：目标输入框按当前单位解释，留在斤里填 63 会变成 31.5 kg
  root.querySelectorAll('.weight-unit .segmented__item')[0].fire('click', { stopPropagation() {} });
  ok('切回千克', panel.getUnit() === 'kg');

  const goalInput = root.querySelectorAll('.weight-goal-input')[0];
  ok('有目标输入框', !!goalInput);

  goalInput.value = '63';
  goalInput.fire('change', {});
  await tick();
  ok('目标写入数据', Weight.goalKg === 63);
  ok('目标进度条出现', root.querySelectorAll('.weight-goal__bar').length === 1);
  ok('刚设目标时完成度为 0%',
    root.querySelectorAll('.weight-goal__pct')[0].textContent === '0%');

  timeInput.value = `${dayOf(1)}T08:00`;
  num.value = '64.4';
  addBtn.fire('click', { stopPropagation() {} });
  await tick();
  ok('目标完成后进度更新（(65.4-64.4)/(65.4-63) ≈ 42%）',
    root.querySelectorAll('.weight-goal__pct')[0].textContent === '42%',
    root.querySelectorAll('.weight-goal__pct')[0].textContent);
  ok('未达成时提示还差多少',
    root.querySelectorAll('.weight-goal__remain').some((n) => n.textContent.includes('还差')));

  // 记到目标值，应显示「已达成」
  timeInput.value = `${dayOf(2)}T08:00`;
  num.value = '63';
  addBtn.fire('click', { stopPropagation() {} });
  await tick();
  ok('到达目标后进度为 100%',
    root.querySelectorAll('.weight-goal__pct')[0].textContent === '100%');
  ok('到达目标后提示「已达成」',
    root.querySelectorAll('.weight-goal__remain').some((n) => n.textContent.includes('已达成')));
  ok('达成时进度条换成完成色',
    root.querySelectorAll('.weight-goal__fill').some((n) => n.classList.contains('is-done')));

  /* ---- 指标切换：体重 / BMI ---- */
  const metricBtns = root.querySelectorAll('.weight-metric .segmented__item');
  ok('指标有两个选项（体重 / BMI）', metricBtns.length === 2);
  ok('默认指标是体重', panel.getMetric() === 'weight');
  ok('有身高时 BMI 按钮可用', metricBtns.find((b) => b.textContent === 'BMI').disabled !== true);

  metricBtns.find((b) => b.textContent === 'BMI').fire('click', { stopPropagation() {} });
  ok('切到 BMI 指标', panel.getMetric() === 'bmi');
  ok('图例变成「BMI 走势」',
    root.querySelectorAll('.weight-chart__legend-main').some((n) => n.textContent.includes('BMI')));
  ok('BMI 图正常渲染',
    root.querySelectorAll('.weight-chart__svgwrap').length === 1
    && root.querySelectorAll('.weight-chart__svgwrap')[0].innerHTML.includes('<svg'));
  ok('BMI 图提示文案用 BMI 而不是 kg',
    root.querySelectorAll('.weight-chart__svgwrap')[0].innerHTML.includes('BMI ')
    && !root.querySelectorAll('.weight-chart__svgwrap')[0].innerHTML.includes(' kg'));
  ok('BMI 图脚注不含 kg',
    !root.querySelectorAll('.weight-chart__foot')[0].textContent.includes('kg'));

  /* ---- 显示偏好已持久化 ---- */
  ok('视图偏好写入 weight.json',
    Weight.view.metric === 'bmi' && Weight.view.agg === 'raw' && Weight.view.range === 'all',
    JSON.stringify(Weight.view));

  panel.modal.close();

  /* ---- 重开面板应沿用上次的区间 / 聚合 / 指标 ---- */
  const panel2 = openWeightPanel();
  ok('重开后沿用上次区间', panel2.getRange() === null);
  ok('重开后沿用上次聚合', panel2.getAgg() === 'raw');
  ok('重开后沿用上次指标', panel2.getMetric() === 'bmi');
  panel2.modal.close();

  await Weight.clear();
}

/* ==========================================================================
   13. 动效引擎与新版卡片（fx.js / list.js / insights.js / store.js）
   ========================================================================== */
head('[13] 动效引擎与新版卡片');

{
  const { Fx } = await import('../js/fx.js');
  const { applyAccent, state: st } = await import('../js/store.js');
  const { List } = await import('../js/list.js');

  noThrow('Fx.mount() 在 shim 环境不抛异常', () => Fx.mount());
  noThrow('重复 mount 有守卫', () => Fx.mount());

  /* 强调色切换写入 <html data-accent>，非法值回落 */
  applyAccent('amber');
  ok('applyAccent 写入 data-accent', document.documentElement.getAttribute('data-accent') === 'amber');
  ok('applyAccent 同步 state', st.accent === 'amber');
  applyAccent('bogus');
  ok('非法强调色回落黛青', st.accent === 'teal'
    && document.documentElement.getAttribute('data-accent') === 'teal');

  /* countUp：ms=0 同步落定（shim 的 rAF 是 setTimeout，避免异步等待） */
  const tn = document.createTextNode('0');
  Fx.countUp(tn, 7, 0);
  ok('countUp 落定到目标值', tn.textContent === '7');

  /* 文档级 click 委托遇到无 closest 的目标必须静默跳过
     （回归：快捷键面板的「外部点击取消录制」用裸节点 fireDoc('click')） */
  let fxClickThrew = false;
  try { fireDoc('click', { target: el('div') }); } catch { fxClickThrew = true; }
  ok('fx 的 click 委托对裸节点不抛错', !fxClickThrew);

  /* ---- 条目卡片：日历撕页结构 ---- */
  Library.entries.length = 0;
  Library.entries.push(
    { id: 'e1', title: '岁末随笔', date: dayOf(0), updated: `${dayOf(0)}T10:00`,
      excerpt: '给这一年画个逗号', mood: '😄', tags: ['生活'], words: 120, images: [], pinned: false, notebook: '个人' },
    { id: 'e2', title: '旧日笔记', date: dayOf(-1), updated: `${dayOf(-1)}T09:00`,
      excerpt: '', mood: '', tags: [], words: 30, images: [], pinned: false, notebook: '个人' },
  );
  st.view = 'timeline';
  st.query = '';
  List.mount();
  List.render();

  const listBody = document.getElementById('listpane').querySelector('.listpane__body');
  const entries = listBody.querySelectorAll('.entry');
  ok('渲染出两条条目', entries.length === 2, String(entries.length));
  ok('条目带软倾斜档位', entries[0].dataset.tilt === 'soft');
  ok('日期撕页显示今天的日号',
    entries[0].querySelector('.entry__day').textContent === String(new Date().getDate()));
  ok('日期撕页带月份', entries[0].querySelector('.entry__mon').textContent.includes('月'));
  ok('今天的条目带朱砂印记类', entries[0].classList.contains('is-today'));
  ok('昨天的条目不带今日印记', !entries[1].classList.contains('is-today'));
  ok('标题与摘要在正文列', !!entries[0].querySelector('.entry__body .entry__title')
    && !!entries[0].querySelector('.entry__body .entry__excerpt'));

  /* ---- 欢迎屏：boot 停在欢迎屏时应已盖好「私記」印 ---- */
  const wel = document.getElementById('welcome');
  ok('欢迎卡是 hero 倾斜档', wel.querySelector('.welcome__card')?.dataset.tilt === 'hero');
  ok('欢迎卡盖了私記印', !!wel.querySelector('.welcome__seal'));

  /* ---- 入场瀑布：导航才播，保存重渲染不重放 ---- */
  ok('首次渲染带 is-fresh', listBody.classList.contains('is-fresh'));
  List.render();
  ok('同签名重渲染不重放入场', !listBody.classList.contains('is-fresh'));
  st.view = 'calendar';
  List.render();
  ok('切换视图重新入场', listBody.classList.contains('is-fresh'));
  st.view = 'timeline';
  List.render();

  /* ---- 回顾条：类名驱动，不再依赖内联样式 ---- */
  const stripHost = el('div');
  noThrow('renderStrip 首次构建', () => Insights.renderStrip(stripHost));
  ok('回顾条容器存在', !!stripHost.querySelector('.strip'));
  ok('统计卡带 3 个统计块', stripHost.querySelectorAll('.stat-block').length === 3);
  ok('统计卡可倾斜', stripHost.querySelectorAll('.stats-card')[0].dataset.tilt === 'card');
  ok('三个回顾按钮', stripHost.querySelectorAll('.stats-card__actions .btn').length === 3);
  noThrow('renderStrip 重渲染不抛异常', () => Insights.renderStrip(stripHost));

  Library.entries.length = 0;
  Insights.renderStrip(stripHost);
  ok('无日记时回顾条为空', stripHost.children.length === 0);
}

/* ==========================================================================
   结果
   ========================================================================== */
console.log(`\n${'─'.repeat(52)}`);
if (failures.length) {
  console.log(`\x1b[31m失败 ${failures.length} 项\x1b[0m（通过 ${pass} 项）`);
  for (const f of failures) console.log(`  · ${f}`);
  process.exit(1);
}
console.log(`\x1b[32m全部通过\x1b[0m — ${pass} 项断言`);
