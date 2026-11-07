/* ==========================================================================
   shortcuts.js — 全局快捷键注册表与键位归一化

   设计要点：
   - 这里只放「应用级」动作（新建 / 保存 / 搜索 / 专注 / 切换模式 / AI），
     不放 Esc、Tab、方向键这类基础操作，也不放编辑器内部语法快捷键。
     理由：基础操作被改坏会让应用没法用，编辑器内部键在 app.js 之外注册。
   - 键位以「归一化字符串」存储（见 normalize），保证不同键盘布局、
     Mac/Windows 修饰键差异都能稳定比对。
   - 允许的组合形式：修饰键 + 字母/数字/符号，或单独的 F1–F12。
     单纯字母键不开放，避免和打字冲突。
   ========================================================================== */

/** 动作定义：id 稳定不变（存进配置里），label 用于界面展示。 */
export const ACTIONS = [
  { id: 'new', label: '新建日记', group: '编辑', def: 'Mod+N' },
  { id: 'save', label: '立即保存', group: '编辑', def: 'Mod+S' },
  { id: 'search', label: '聚焦搜索', group: '导航', def: 'Mod+K' },
  { id: 'focus', label: '专注模式', group: '视图', def: 'F11' },
  { id: 'cycleMode', label: '切换编辑 / 分屏 / 预览', group: '视图', def: 'Mod+E' },
  { id: 'aiPolish', label: 'AI 润色', group: 'AI', def: 'Mod+Shift+P' },
  { id: 'aiTitle', label: 'AI 拟标题', group: 'AI', def: 'Mod+Shift+T' },
];

export const ACTION_IDS = ACTIONS.map((a) => a.id);

/** 默认绑定：actionId -> 键位字符串 */
export function defaultBindings() {
  const out = {};
  for (const a of ACTIONS) out[a.id] = a.def;
  return out;
}

const KEY_ALIASES = {
  esc: 'Escape', escape: 'Escape',
  space: 'Space', spacebar: 'Space', 'space bar': 'Space',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  enter: 'Enter', return: 'Enter',
  del: 'Delete', delete: 'Delete', backspace: 'Backspace',
  tab: 'Tab',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
  insert: 'Insert',
  minus: '-', equal: '=',
  comma: ',', period: '.', slash: '/', backslash: '\\',
  semicolon: ';', quote: "'", backquote: '`',
  bracketleft: '[', bracketright: ']',
};

/**
 * 把任意写法归一化成稳定字符串，例如：
 *   'mod+shift+p' / '⌘⇧P' / 'Ctrl+Shift+P'  →  'Mod+Shift+P'
 *   'f11'                                    →  'F11'
 * 无法识别时返回 ''。
 */
export function normalize(input) {
  if (!input) return '';
  let s = String(input).trim();
  if (!s) return '';

  // 统一符号写法：⌘ / ⌃ / ⌥ / ⇧ 以及全角 ＋。
  // 注意：符号替换后统一用 '+' 连接，所以要先把它们转成 'X+' 形式。
  s = s.replace(/⌘/g, 'Mod+').replace(/⌃/g, 'Ctrl+')
       .replace(/⌥/g, 'Alt+').replace(/⇧/g, 'Shift+')
       .replace(/＋/g, '+');

  // 逐个扫描修饰键（用 match 会漏掉「相邻无分隔符」的写法，如 'ModShift'），
  // 这里改成按 token 切分后再识别，兼容 'mod+shift+p' 与 'Mod Shift P'。
  const mods = new Set();
  const rest = [];
  for (const tok of s.split(/[+\s]+/).filter(Boolean)) {
    const t = tok.toLowerCase();
    if (t === 'cmd' || t === 'command' || t === 'meta' || t === 'mod') mods.add('Mod');
    else if (t === 'ctrl' || t === 'control') mods.add('Ctrl');
    else if (t === 'alt' || t === 'option') mods.add('Alt');
    else if (t === 'shift') mods.add('Shift');
    else rest.push(tok);
  }

  // 主键 = 最后一个非修饰键 token（'Shift+P' 里的 P）
  if (rest.length !== 1) return '';
  const rawKey = rest[0];
  const lower = rawKey.toLowerCase();
  let main;
  if (KEY_ALIASES[lower]) main = KEY_ALIASES[lower];
  else if (/^f([1-9]|1[0-2])$/.test(lower)) main = lower.toUpperCase();
  else if (rawKey.length >= 1 && rawKey.length <= 2 && /^[^\w\s]+$/.test(rawKey)) main = rawKey;
  else if (rawKey.length === 1) main = rawKey.toUpperCase();
  else main = '';

  if (!main) return '';

  // Mod 与 Ctrl 语义等价（Mac 用 ⌘、其他平台用 Ctrl）。
  // 若只写了 Ctrl（未写 Mod），归一化成 Mod —— 这样同一个键位在
  // Mac 与 Windows 上都能命中，用户也不用关心平台差异。
  if (mods.has('Ctrl')) { mods.delete('Ctrl'); mods.add('Mod'); }

  // 无修饰键时只允许功能键，避免裸字母和打字冲突
  if (!mods.size && !/^F([1-9]|1[0-2])$/.test(main)) return '';

  // 固定输出顺序：Mod → Alt → Shift → 主键
  const order = ['Mod', 'Alt', 'Shift'];
  return [...order.filter((m) => mods.has(m)), main].join('+');
}

/** 把归一化键位转成展示用文案（Mac 显示 ⌘，其他平台显示 Ctrl）。 */
export function format(key, isMac = detectMac()) {
  if (!key) return '';
  const map = isMac
    ? { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  return key.split('+').map((p) => map[p] || p).join(isMac ? ' ' : ' + ');
}

export function detectMac() {
  try {
    return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  } catch { return false; }
}

/**
 * 从键盘事件取归一化键位。
 * 注意：不用 e.key 拼 Mod —— 在 Mac 上按 ⌘ 时 e.key 仍是 'p'，
 * 但 e.metaKey 才是真正的修饰键位，所以修饰键一律从布尔字段读。
 */
export function fromEvent(e) {
  const mods = [];
  if (e.metaKey || e.ctrlKey) mods.push('Mod');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  let key = '';
  const code = e.code || '';
  const raw = e.key || '';

  if (/^F([1-9]|1[0-2])$/.test(raw)) key = raw.toUpperCase();
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (code === 'Space') key = 'Space';
  else if (/^Arrow/.test(code)) key = code;
  else if (raw.length === 1) key = raw.toUpperCase();
  else if (raw === 'Escape' || raw === 'Enter' || raw === 'Tab') key = raw;

  if (!key) return '';

  // 无修饰键时只接受功能键
  if (!mods.length && !/^F([1-9]|1[0-2])$/.test(key)) return '';

  const order = ['Mod', 'Alt', 'Shift'];
  return [...order.filter((m) => mods.includes(m)), key].join('+');
}

/**
 * 归一化一份绑定表；非法值回落到默认，未知 action 丢弃。
 * @param {object} raw
 * @returns {Record<string,string>}
 */
export function normalizeBindings(raw) {
  const out = defaultBindings();
  if (!raw || typeof raw !== 'object') return out;
  for (const id of ACTION_IDS) {
    if (!(id in raw)) continue;
    const n = normalize(raw[id]);
    if (n) out[id] = n;
  }
  return out;
}

/**
 * 找出与给定键位冲突、且不是 exceptId 的动作。
 * @returns {string|null} 冲突动作的 id
 */
export function findConflict(bindings, key, exceptId = null) {
  const n = normalize(key);
  if (!n) return null;
  for (const id of ACTION_IDS) {
    if (id === exceptId) continue;
    if (bindings[id] === n) return id;
  }
  return null;
}

/** 取动作元信息。 */
export function actionById(id) {
  return ACTIONS.find((a) => a.id === id) || null;
}

/** 默认绑定表的一份副本。 */
export function cloneDefault() {
  return defaultBindings();
}
