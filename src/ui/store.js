// Documents conservés sur l'appareil (IndexedDB) : rien n'est envoyé ailleurs.
let dbp = null;
function db() {
  return (dbp = dbp || new Promise((ok, no) => {
    const r = indexedDB.open('modif-pdf', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('data'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); };
    r.onerror = () => { dbp = null; no(r.error); };
  }));
}
const run = async (stores, mode, f) => {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(stores, mode); let out; const r = f(t); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => ok(out); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('stockage')); });
};
export const list = async () => (await run('docs', 'readonly', (t) => t.objectStore('docs').getAll())).sort((a, b) => b.modified - a.modified);
export const info = (id) => run('docs', 'readonly', (t) => t.objectStore('docs').get(id));
export const bytes = (id) => run('data', 'readonly', (t) => t.objectStore('data').get(id));
export const save = (doc, buf) => run(['docs', 'data'], 'readwrite', (t) => { t.objectStore('docs').put(doc); if (buf) t.objectStore('data').put(buf, doc.id); });
export const remove = (id) => run(['docs', 'data'], 'readwrite', (t) => { t.objectStore('docs').delete(id); t.objectStore('data').delete(id); });
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
/** Demande au système de ne pas effacer les documents en cas de manque de place. */
export const persist = () => { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); };
