/* ==========================================================================
   library.js — 日记库领域层
   职责：journal.json 配置、entries 读写、assets 落盘、trash 软删除、.history 版本
   数据布局：
     MyJournal/
       journal.json
       entries/YYYY-MM-DD-标题.md
       assets/<sha256>.png
       trash/
       .history/<entryId>/<时间戳>.md
       templates/
   ========================================================================== */

import { Storage } from './storage.js';
import {
  uid, sha256Hex, toISODate, toISODateTime, parseFrontmatter, stringifyFrontmatter,
  safeFilename, excerpt, countWords, extFromMime, readAsArrayBuffer,
} from './utils.js';

export const DIR = {
  entries: 'entries',
  assets: 'assets',
  trash: 'trash',
  templates: 'templates',
  history: '.history',
  config: 'journal.json',
  weight: 'weight.json',
};

const TRASH_DAYS = 30;
const HISTORY_KEEP = 50;

export const DEFAULT_CONFIG = {
  version: 1,
  notebooks: ['个人'],
  tags: ['生活', '阅读', '随笔'],
  goal: 500,
  prefs: {
    theme: 'system',
    accent: 'teal',
    mode: 'split',
    sidebarWidth: 232,
    listWidth: 320,
    fontSize: 17,
    splitRatio: 0.5,
    lastNotebook: 'all',
    // 快捷键绑定，形如 { new: 'Mod+N', ... }；留空表示全部用默认
    shortcuts: {},
  },
};

export const BUILTIN_TEMPLATES = [
  {
    id: 'daily', name: '每日随记', builtin: true,
    body: '## 今天发生了什么\n\n\n\n## 感受\n\n\n\n## 明天要做\n\n- [ ] \n',
  },
  {
    id: 'reading', name: '读书笔记', builtin: true,
    body: '## 书名\n\n\n## 摘录\n\n> \n\n## 我的想法\n\n\n\n## 行动\n\n- [ ] \n',
  },
  {
    id: 'weekly', name: '周复盘', builtin: true,
    body: '## 本周做成的事\n\n- \n\n## 卡住的地方\n\n- \n\n## 下周重点\n\n- [ ] \n',
  },
  {
    id: 'gratitude', name: '三件好事', builtin: true,
    body: '1. \n2. \n3. \n',
  },
];

export const Library = {
  /** @type {typeof DEFAULT_CONFIG} */
  config: structuredClone(DEFAULT_CONFIG),
  /** @type {Array<object>} */
  entries: [],
  templates: [],

  /* ==================== 初始化 ==================== */

  async load() {
    await this.loadConfig();
    this.templates = await this.loadTemplates();
    await this.reloadEntries();
    return { entries: this.entries.length };
  },

  async loadConfig() {
    const raw = await Storage.readText(DIR.config, null);
    if (!raw) {
      this.config = structuredClone(DEFAULT_CONFIG);
      await this.saveConfig();
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      this.config = {
        ...structuredClone(DEFAULT_CONFIG),
        ...parsed,
        prefs: { ...DEFAULT_CONFIG.prefs, ...(parsed.prefs || {}) },
        notebooks: Array.isArray(parsed.notebooks) && parsed.notebooks.length
          ? parsed.notebooks : [...DEFAULT_CONFIG.notebooks],
        tags: Array.isArray(parsed.tags) ? parsed.tags : [...DEFAULT_CONFIG.tags],
      };
    } catch {
      this.config = structuredClone(DEFAULT_CONFIG);
    }
  },

  saveConfig() {
    return Storage.writeText(DIR.config, JSON.stringify(this.config, null, 2));
  },

  /* ==================== 条目读取 ==================== */

  /** 全量扫描 entries/ 并解析 frontmatter */
  async reloadEntries() {
    const files = await Storage.listDir(DIR.entries).catch(() => []);
    const list = [];
    for (const f of files) {
      if (f.kind !== 'file' || !f.name.toLowerCase().endsWith('.md')) continue;
      const rec = await this.readEntry(f.path).catch(() => null);
      if (rec) list.push(rec);
    }
    this.entries = list;
    this.sort();
    return this.entries;
  },

  sort() {
    this.entries.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const ad = a.date || '', bd = b.date || '';
      if (ad !== bd) return bd.localeCompare(ad);
      return String(b.updated || '').localeCompare(String(a.updated || ''));
    });
  },

  async readEntry(path) {
    const raw = await Storage.readText(path);
    return this.parseEntry(path, raw);
  },

  parseEntry(path, raw) {
    const { meta, body } = parseFrontmatter(raw);
    const filename = path.split('/').pop().replace(/\.md$/i, '');
    const dateFromName = (filename.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
    return {
      path,
      id: meta.id || filename,
      title: meta.title || '',
      date: String(meta.date || dateFromName || toISODate()),
      updated: String(meta.updated || ''),
      mood: meta.mood || '',
      weather: meta.weather || '',
      tags: Array.isArray(meta.tags) ? meta.tags : (meta.tags ? [String(meta.tags)] : []),
      notebook: meta.notebook || (this.config.notebooks[0] || '个人'),
      pinned: meta.pinned === true,
      deleted: meta.deleted || '',
      body,
      words: countWords(body),
      excerpt: excerpt(body),
      images: this.extractImages(body),
    };
  },

  extractImages(body) {
    const out = [];
    const re = /!\[[^\]]*\]\(([^)\s]+)\)/g;
    let m;
    while ((m = re.exec(body))) {
      if (!/^https?:|^data:/.test(m[1])) out.push(m[1]);
    }
    return out;
  },

  getById(id) { return this.entries.find((e) => e.id === id) || null; },
  getByPath(p) { return this.entries.find((e) => e.path === p) || null; },

  /* ==================== 条目写入 ==================== */

  /** 组装完整文件文本（含 frontmatter） */
  compose(entry) {
    const meta = {
      id: entry.id,
      title: entry.title || '无标题',
      date: entry.date,
      updated: entry.updated || toISODateTime(),
      mood: entry.mood || '',
      weather: entry.weather || '',
      tags: entry.tags || [],
      notebook: entry.notebook || '个人',
      pinned: entry.pinned === true,
    };
    if (entry.wordcount !== undefined) meta.wordcount = entry.wordcount;
    if (entry.deleted) meta.deleted = entry.deleted;
    return stringifyFrontmatter(meta, entry.body || '');
  },

  /** 新建条目（返回条目对象，尚未落盘） */
  async create({ date = toISODate(), title = '', notebook = null, body = '', tags = [] } = {}) {
    const existing = new Set((await Storage.listDir(DIR.entries).catch(() => [])).map((f) => f.name));
    const base = `${date}-${safeFilename(title || '无标题')}`;
    let name = `${base}.md`;
    let i = 2;
    while (existing.has(name)) name = `${base}-${i++}.md`;

    const entry = {
      path: `${DIR.entries}/${name}`,
      id: uid(),
      title,
      date,
      updated: toISODateTime(),
      mood: '',
      weather: '',
      tags: [...tags],
      notebook: notebook || this.config.notebooks[0] || '个人',
      pinned: false,
      body,
      words: countWords(body),
      excerpt: excerpt(body),
      images: [],
    };
    return entry;
  },

  /** 保存条目（含改标题时的文件重命名） */
  async save(entry) {
    entry.updated = toISODateTime();
    entry.words = countWords(entry.body || '');
    entry.excerpt = excerpt(entry.body || '');
    entry.images = this.extractImages(entry.body || '');

    const desired = `${DIR.entries}/${entry.date}-${safeFilename(entry.title || '无标题')}.md`;
    if (desired !== entry.path) {
      const exists = await Storage.exists(desired);
      if (!exists) {
        await Storage.writeText(desired, this.compose(entry));
        await Storage.deleteFile(entry.path).catch(() => {});
        entry.path = desired;
      } else {
        await Storage.writeText(entry.path, this.compose(entry));
      }
    } else {
      await Storage.writeText(entry.path, this.compose(entry));
    }

    const idx = this.entries.findIndex((e) => e.id === entry.id);
    if (idx >= 0) this.entries[idx] = entry; else this.entries.push(entry);
    this.sort();
    this.registerTags(entry.tags);
    return entry;
  },

  /** 软删除 → trash/，保留 frontmatter 中的 deleted 时间 */
  async trash(entry) {
    entry.deleted = toISODateTime();
    const name = entry.path.split('/').pop();
    await Storage.writeText(`${DIR.trash}/${name}`, this.compose(entry));
    await Storage.deleteFile(entry.path).catch(() => {});
    this.entries = this.entries.filter((e) => e.id !== entry.id);
    return `${DIR.trash}/${name}`;
  },

  async listTrash() {
    const files = await Storage.listDir(DIR.trash).catch(() => []);
    const out = [];
    for (const f of files) {
      if (f.kind !== 'file' || !f.name.toLowerCase().endsWith('.md')) continue;
      const rec = await this.readEntry(f.path).catch(() => null);
      if (rec) out.push(rec);
    }
    out.sort((a, b) => String(b.deleted).localeCompare(String(a.deleted)));
    return out;
  },

  /** 还原：trash → entries */
  async restore(entry) {
    delete entry.deleted;
    const name = entry.path.split('/').pop();
    const target = `${DIR.entries}/${name}`;
    await Storage.writeText(target, this.compose(entry));
    await Storage.deleteFile(entry.path).catch(() => {});
    const rec = await this.readEntry(target);
    this.entries.push(rec);
    this.sort();
    return rec;
  },

  async purge(path) {
    await Storage.deleteFile(path).catch(() => {});
  },

  /** 清理超过 30 天的回收站文件 */
  async purgeExpiredTrash() {
    const list = await this.listTrash();
    const limit = Date.now() - TRASH_DAYS * 86400000;
    let n = 0;
    for (const t of list) {
      const ts = Date.parse(t.deleted || t.updated || t.date);
      if (!isNaN(ts) && ts < limit) { await this.purge(t.path); n++; }
    }
    return n;
  },

  /* ==================== 图片资源 ==================== */

  /**
   * 落盘图片：内容哈希命名去重
   * @returns {Promise<{path:string, width:number, height:number, deduped:boolean}>}
   */
  async saveAsset(blob, ext = null) {
    const buf = await readAsArrayBuffer(blob);
    const hash = await sha256Hex(buf);
    const e = ext || extFromMime(blob.type, 'png');
    const path = `${DIR.assets}/${hash}.${e}`;
    const deduped = await Storage.exists(path);
    if (!deduped) await Storage.writeFile(path, blob);
    return { path, deduped, hash };
  },

  /** 资源路径 → 可直接给 <img src> 的 URL（object URL，需调用方负责释放） */
  async assetURL(relPath) {
    try {
      const blob = await Storage.readBlob(relPath);
      return URL.createObjectURL(blob);
    } catch { return ''; }
  },

  /* ==================== 版本历史 ==================== */

  async pushHistory(entry) {
    const dir = `${DIR.history}/${entry.id}`;
    await Storage.mkdir(dir).catch(() => {});

    // 时间戳固定追加序号：既避免同一毫秒内互相覆盖，也保证文件名排序 == 时间排序
    // （`-` 的 ASCII 码小于 `.`，若只在冲突时才加后缀会导致排序错乱）
    const base = new Date().toISOString().replace(/[:.]/g, '-');
    let seq = 0;
    let stamp = `${base}-${String(seq).padStart(3, '0')}`;
    while (await Storage.exists(`${dir}/${stamp}.md`)) {
      stamp = `${base}-${String(++seq).padStart(3, '0')}`;
    }
    await Storage.writeText(`${dir}/${stamp}.md`, this.compose(entry));

    const files = (await Storage.listDir(dir).catch(() => []))
      .filter((f) => f.kind === 'file' && f.name.endsWith('.md'))
      .sort((a, b) => a.name.localeCompare(b.name));
    while (files.length > HISTORY_KEEP) {
      await Storage.deleteFile(files.shift().path).catch(() => {});
    }
  },

  async listHistory(entryId) {
    const dir = `${DIR.history}/${entryId}`;
    const files = await Storage.listDir(dir).catch(() => []);
    return files
      .filter((f) => f.kind === 'file' && f.name.endsWith('.md'))
      .sort((a, b) => b.name.localeCompare(a.name))
      .map((f) => ({ path: f.path, stamp: f.name.replace(/\.md$/, ''), label: stampLabel(f.name) }));
  },

  /* ==================== 标签 / 日记本 ==================== */

  registerTags(tags) {
    let changed = false;
    for (const t of tags || []) {
      if (t && !this.config.tags.includes(t)) { this.config.tags.push(t); changed = true; }
    }
    if (changed) this.saveConfig().catch(() => {});
  },

  allTags() {
    const set = new Set(this.config.tags);
    for (const e of this.entries) for (const t of e.tags) set.add(t);
    return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh'));
  },

  countByTag() {
    const map = new Map();
    for (const e of this.entries) for (const t of e.tags) map.set(t, (map.get(t) || 0) + 1);
    return map;
  },

  countByNotebook() {
    const map = new Map();
    for (const e of this.entries) map.set(e.notebook, (map.get(e.notebook) || 0) + 1);
    return map;
  },

  /* ==================== 模板 ==================== */

  async loadTemplates() {
    const custom = [];
    const files = await Storage.listDir(DIR.templates).catch(() => []);
    for (const f of files) {
      if (f.kind !== 'file' || !f.name.toLowerCase().endsWith('.md')) continue;
      const body = await Storage.readText(f.path, '').catch(() => '');
      custom.push({ id: f.path, name: f.name.replace(/\.md$/i, ''), builtin: false, body });
    }
    return [...BUILTIN_TEMPLATES, ...custom];
  },

  async saveTemplate(name, body) {
    const file = `${DIR.templates}/${safeFilename(name, '模板')}.md`;
    await Storage.writeText(file, body);
    this.templates = await this.loadTemplates();
    return file;
  },
};

function stampLabel(name) {
  const m = name.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return name.replace(/\.md$/, '');
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
}
