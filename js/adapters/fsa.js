/* ==========================================================================
   fsa.js — File System Access API 适配器
   把 FileSystemDirectoryHandle 包装成统一的路径式文件接口
   支持：Chrome / Edge（含 Chromium 系）。Firefox / Safari 不支持 → 走 memory
   ========================================================================== */

export function supportsFsa() {
  return typeof window !== 'undefined' &&
         typeof window.showDirectoryPicker === 'function' &&
         window.isSecureContext !== false;
}

/** 路径拆分：'entries/a.md' → ['entries','a.md'] */
const segs = (p) => String(p ?? '').split('/').filter(Boolean);

export function createFsaAdapter(rootHandle) {
  async function getDir(path, create = false) {
    let h = rootHandle;
    for (const seg of segs(path)) {
      h = await h.getDirectoryHandle(seg, { create });
    }
    return h;
  }

  async function getFileHandle(path, create = false) {
    const parts = segs(path);
    if (!parts.length) throw new Error('非法文件路径');
    const name = parts.pop();
    const dir = await getDir(parts.join('/'), create);
    return dir.getFileHandle(name, { create });
  }

  return {
    kind: 'fsa',
    name: rootHandle.name,

    async init() {
      for (const d of ['entries', 'assets', 'trash', 'templates']) {
        await getDir(d, true);
      }
      return { name: rootHandle.name };
    },

    async listDir(path) {
      let dir;
      try { dir = await getDir(path, false); }
      catch { return []; }

      const out = [];
      const prefix = segs(path).join('/');
      for await (const h of dir.values()) {
        out.push({
          name: h.name,
          kind: h.kind === 'directory' ? 'dir' : 'file',
          path: prefix ? `${prefix}/${h.name}` : h.name,
        });
      }
      return out.sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name, 'zh') : (a.kind === 'dir' ? -1 : 1));
    },

    async readText(path) {
      const fh = await getFileHandle(path, false);
      const file = await fh.getFile();
      return file.text();
    },

    async readBlob(path) {
      const fh = await getFileHandle(path, false);
      return fh.getFile();
    },

    async writeFile(path, data) {
      const fh = await getFileHandle(path, true);
      const w = await fh.createWritable();
      try {
        await w.write(data);
      } finally {
        await w.close();
      }
    },

    async deleteFile(path) {
      const parts = segs(path);
      const name = parts.pop();
      const dir = await getDir(parts.join('/'), false);
      await dir.removeEntry(name);
    },

    async mkdir(path) { await getDir(path, true); },

    async exists(path) {
      try { await getFileHandle(path, false); return true; } catch { /* 继续 */ }
      try { await getDir(path, false); return true; } catch { /* 继续 */ }
      return false;
    },

    async getRootInfo() { return { name: rootHandle.name }; },

    /* —— 权限 —— */

    async queryPermission() {
      try { return await rootHandle.queryPermission({ mode: 'readwrite' }); }
      catch { return 'prompt'; }
    },

    async requestPermission() {
      try { return await rootHandle.requestPermission({ mode: 'readwrite' }); }
      catch { return 'denied'; }
    },

    get handle() { return rootHandle; },
  };
}

/** 弹出目录选择器（必须由用户手势触发） */
export async function pickDirectory() {
  return window.showDirectoryPicker({
    id: 'journal-root',
    mode: 'readwrite',
    startIn: 'documents',
  });
}
