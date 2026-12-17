// Envoltorio mínimo de IndexedDB.
const PROFILE = new URLSearchParams(location.search).get('profile');
const DB_NAME = 'tlachialoyan' + // id interno: no cambiar o se pierden los datos guardados
  (PROFILE ? '-' + PROFILE : '');
let dbp;
function open() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('kv');
      db.createObjectStore('ops', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: 'hash' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return open().then((db) => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
export const kvGet = (k) => tx('kv', 'readonly', (s) => s.get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => { s.put(v, k); });
export const kvDel = (k) => tx('kv', 'readwrite', (s) => { s.delete(k); });
export const opsAll = () => tx('ops', 'readonly', (s) => s.getAll());
export const opsPut = (ops) => tx('ops', 'readwrite', (s) => { for (const o of ops) s.put(o); });
export const fileGet = (h) => tx('files', 'readonly', (s) => s.get(h));
export const filePut = (f) => tx('files', 'readwrite', (s) => { s.put(f); });
export const fileKeys = () => tx('files', 'readonly', (s) => s.getAllKeys());
export async function wipeAll() {
  const db = await open();
  db.close(); dbp = null;
  await new Promise((res) => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}
