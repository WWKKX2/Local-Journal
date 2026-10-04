/* ==========================================================================
   memory.js — 内存降级适配器
   用于浏览器不支持 File System Access API 时（Firefox / Safari / file://）
   数据仅存活于当前会话，用户需通过「导出 zip」备份
   ========================================================================== */

export function createMemoryAdapter(rootName = 'MyJournal') {
  /** @type {Map<string, string|Blob>} */
  const files = new Map();
  const dirs = new Set(['']);

  const norm = (p) => String(p ?? '').split('/').filter(Boolean).join('/');
  const parentOf = (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
  const join = (a, b) => (a ? `${a}/${b}` : b);

  function ensureDir(path) {
    const p = norm(path);
    if (!p) return;
    const parts = p.split('/');
    let cur = '';
    for (const seg of parts) {
      cur = join(cur, seg);
      dirs.add(cur);
    }
  }

  return {
    kind: 'memory',
    name: rootName,

    async init() {
      ensureDir('entries');
      ensureDir('assets');
      ensureDir('trash');
      ensureDir('templates');
      return { name: rootName };
    },

    async listDir(path) {
      const p = norm(path);
      const seen = new Map();
      for (const key of files.keys()) {
        if (parentOf(key) !== p) continue;
        seen.set(key.slice(p ? p.length + 1 : 0), { name: key.slice(p ? p.length + 1 : 0), kind: 'file', path: key });
      }
      for (const d of dirs) {
        if (!d || d === p) continue;
        if (parentOf(d) !== p) continue;
        const name = d.slice(p ? p.length + 1 : 0);
        seen.set(name, { name, kind: 'dir', path: d });
      }
      return [...seen.values()].sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name, 'zh') : (a.kind === 'dir' ? -1 : 1));
    },

    async readText(path) {
      const v = files.get(norm(path));
      if (v === undefined) throw new Error(`文件不存在：${path}`);
      return typeof v === 'string' ? v : await v.text();
    },

    async readBlob(path) {
      const v = files.get(norm(path));
      if (v === undefined) throw new Error(`文件不存在：${path}`);
      return typeof v === 'string' ? new Blob([v], { type: 'text/plain' }) : v;
    },

    async writeFile(path, data) {
      const p = norm(path);
      ensureDir(parentOf(p));
      files.set(p, data);
    },

    async deleteFile(path) {
      const p = norm(path);
      if (!files.delete(p)) throw new Error(`文件不存在：${path}`);
    },

    async mkdir(path) { ensureDir(path); },

    async exists(path) {
      const p = norm(path);
      return files.has(p) || dirs.has(p);
    },

    async getRootInfo() { return { name: rootName }; },

    /* —— 仅供 zip 导入导出使用 —— */
    _dump() { return new Map(files); },
    _load(map) { for (const [k, v] of map) files.set(norm(k), v); },
  };
}
