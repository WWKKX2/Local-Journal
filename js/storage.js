/* ==========================================================================
   storage.js — 存储抽象门面
   上层只调用本模块，不关心底层是「真实文件夹」还是「内存」
   适配器选择：支持 File System Access API → fsaAdapter；否则 → memoryAdapter
   ========================================================================== */

import { createFsaAdapter, supportsFsa, pickDirectory } from './adapters/fsa.js';
import { createMemoryAdapter } from './adapters/memory.js';
import { idbGet, idbSet, idbDel } from './idb.js';

const HANDLE_KEY = 'journal-root-handle';

export const Storage = {
  /** @type {null | object} */
  adapter: null,
  kind: 'memory',
  ready: false,

  /** 待授权句柄（上次会话授权已过期，需用户手势重新确认） */
  pendingHandle: null,

  get fsSupported() { return supportsFsa(); },

  get rootName() { return this.adapter ? this.adapter.name : ''; },

  /* ==================== 装配 ==================== */

  /** 降级：内存模式 */
  async useMemory(rootName = 'MyJournal') {
    const a = createMemoryAdapter(rootName);
    await a.init();
    this.adapter = a;
    this.kind = 'memory';
    this.ready = true;
    return a;
  },

  /** 使用真实目录 */
  async useDirectory(handle) {
    const a = createFsaAdapter(handle);
    await a.init();
    this.adapter = a;
    this.kind = 'fsa';
    this.ready = true;
    try { await idbSet(HANDLE_KEY, handle); } catch { /* 隐私模式下可能失败 */ }
    return a;
  },

  /** 弹出选择器并接管（需在用户手势中调用） */
  async pickAndUse() {
    const handle = await pickDirectory();
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('未获得文件夹读写权限');
    return this.useDirectory(handle);
  },

  /**
   * 尝试恢复上次的目录句柄
   * @returns {Promise<{ok:boolean, reason?:'none'|'permission'|'error'}>}
   */
  async restore() {
    let handle = null;
    try { handle = await idbGet(HANDLE_KEY); } catch { return { ok: false, reason: 'none' }; }
    if (!handle) return { ok: false, reason: 'none' };

    let perm = 'prompt';
    try { perm = await handle.queryPermission({ mode: 'readwrite' }); } catch { /* 忽略 */ }

    if (perm === 'granted') {
      try { await this.useDirectory(handle); return { ok: true }; }
      catch { return { ok: false, reason: 'error' }; }
    }
    this.pendingHandle = handle;
    return { ok: false, reason: 'permission' };
  },

  /** 用户点击后重新授予待恢复句柄的权限 */
  async grantPending() {
    const h = this.pendingHandle;
    if (!h) return false;
    let perm = 'denied';
    try { perm = await h.requestPermission({ mode: 'readwrite' }); } catch { return false; }
    if (perm !== 'granted') return false;
    await this.useDirectory(h);
    this.pendingHandle = null;
    return true;
  },

  /** 忘记已保存的目录（切换日记库） */
  async forget() {
    this.pendingHandle = null;
    try { await idbDel(HANDLE_KEY); } catch { /* 忽略 */ }
  },

  /* ==================== 委托接口 ==================== */

  _a() {
    if (!this.adapter) throw new Error('存储尚未初始化');
    return this.adapter;
  },

  listDir(path) { return this._a().listDir(path); },
  mkdir(path) { return this._a().mkdir(path); },
  exists(path) { return this._a().exists(path); },
  deleteFile(path) { return this._a().deleteFile(path); },
  readBlob(path) { return this._a().readBlob(path); },
  writeFile(path, data) { return this._a().writeFile(path, data); },

  /** 读文本；传入第二个参数时，文件不存在则返回该值而不是抛错 */
  async readText(path, fallback) {
    try {
      return await this._a().readText(path);
    } catch (err) {
      if (arguments.length > 1) return fallback;
      throw new Error(`读取失败：${path}`);
    }
  },

  writeText(path, text) { return this._a().writeFile(path, text); },

  /** 递归列出某目录下所有文件（不含子目录条目本身） */
  async listFilesDeep(dir, ext = null) {
    const out = [];
    const walk = async (d) => {
      const items = await this.listDir(d).catch(() => []);
      for (const it of items) {
        if (it.kind === 'dir') await walk(it.path);
        else if (!ext || it.name.toLowerCase().endsWith(ext)) out.push(it);
      }
    };
    await walk(dir);
    return out;
  },
};
