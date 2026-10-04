/* ==========================================================================
   idb.js — 极简 IndexedDB 键值封装
   用途：持久化 FileSystemDirectoryHandle（浏览器要求句柄必须存在 IDB）
   注意：正文绝不进 IndexedDB，正文只存用户本地文件夹的 .md 文件
   ========================================================================== */

const DB_NAME = 'journal-app';
const STORE = 'kv';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    try { result = fn(store); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export function idbGet(key) {
  return tx('readonly', (s) => s.get(key));
}

export function idbSet(key, value) {
  return tx('readwrite', (s) => s.put(value, key));
}

export function idbDel(key) {
  return tx('readwrite', (s) => s.delete(key));
}
