// Documents conservés sur l'appareil (IndexedDB) : rien n'est envoyé ailleurs.
// « docs » : les PDF (sans `kind`), les pages en JPEG (`kind: 'images'`) et les dossiers (`kind: 'dossier'`).
// « data » : leurs octets. Un PDF est rangé sous son identifiant, une image sous « document/page/src » ou « /out »,
// le texte reconnu d'une page sous « document/page/texte », et le texte d'un document, pour la recherche, sous « document/texte ».
const KEEP = 30 * 864e5; // les documents supprimés restent récupérables 30 jours
let dbp = null;
function db() {
  return (dbp = dbp || new Promise((ok, no) => {
    const r = indexedDB.open('modif-pdf', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('data'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; r.result.onclose = () => { dbp = null; }; ok(r.result); };
    r.onerror = () => { dbp = null; no(r.error); };
  }));
}
const run = async (stores, mode, f) => {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(stores, mode); let out; const r = f(t); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => ok(out); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('stockage')); });
};
const inside = (id) => IDBKeyRange.bound(id + '/', id + '/\uffff');

/** Tout ce qui est rangé, trié en une seule lecture. */
export async function all() {
  const a = (await run('docs', 'readonly', (t) => t.objectStore('docs').getAll())).sort((x, y) => y.modified - x.modified);
  return { docs: a.filter((d) => d.kind !== 'dossier' && !d.deleted && !d.draft), folders: a.filter((d) => d.kind === 'dossier').sort((x, y) => x.name.localeCompare(y.name, 'fr', { numeric: true })), trash: a.filter((d) => d.deleted).sort((x, y) => y.deleted - x.deleted), drafts: a.filter((d) => d.draft && !d.deleted) };
}
export const list = async () => (await all()).docs;
export const info = (id) => run('docs', 'readonly', (t) => t.objectStore('docs').get(id));
export const bytes = (id) => run('data', 'readonly', (t) => t.objectStore('data').get(id));
/** Enregistre un document, avec ses octets s'ils ont changé. */
export const save = (doc, buf) => put(doc, buf ? [[doc.id, buf]] : []);
/** Enregistre un document et plusieurs morceaux de données d'un coup : tout passe, ou rien. */
export const put = (doc, pairs = [], gone = []) => run(['docs', 'data'], 'readwrite', (t) => { t.objectStore('docs').put(doc); const s = t.objectStore('data'); for (const [k, b] of pairs) s.put(b, k); for (const k of gone) s.delete(k); });
/** Range des données annexes, sans toucher à la fiche. */
export const keep = (pairs) => run('data', 'readwrite', (t) => { const s = t.objectStore('data'); for (const [k, b] of pairs) s.put(b, k); });
/** Modifie des fiches sans toucher à leurs octets. */
export const patch = (ids, change) => run('docs', 'readwrite', (t) => { const s = t.objectStore('docs'); for (const id of ids) { const r = s.get(id); r.onsuccess = () => { if (r.result) { change(r.result); s.put(r.result); } }; } });
export const move = (ids, folder) => patch(ids, (d) => { if (folder) d.folder = folder; else delete d.folder; });
export const trash = (ids) => patch(ids, (d) => { d.deleted = Date.now(); });
export const restore = (ids) => patch(ids, (d) => { delete d.deleted; });
/** Efface pour de bon. */
export const remove = (...ids) => run(['docs', 'data'], 'readwrite', (t) => { for (const id of ids) { t.objectStore('docs').delete(id); t.objectStore('data').delete(id); t.objectStore('data').delete(inside(id)); } });
export async function copy(doc, extra) {
  const id = newId(), pairs = doc.kind === 'images' ? doc.shots.flatMap((s) => ['src', 'out', 'texte'].map((k) => `${s.id}/${k}`)) : [null], got = [];
  for (const p of pairs) { const b = await bytes(p ? `${doc.id}/${p}` : doc.id); if (b) got.push([p ? `${id}/${p}` : id, b]); }
  const d = { ...doc, ...extra, id }; delete d.copied; await put(d, got); return id;
}
/** Un dossier supprimé laisse ses documents dans « Mes documents ». */
export const dropFolder = async (id) => { const a = await all(); await move([...a.docs, ...a.trash, ...a.drafts].filter((d) => d.folder === id).map((d) => d.id), null); await remove(id); };
/** Vide ce qui est supprimé depuis plus de 30 jours. */
export const sweep = async () => { const old = (await all()).trash.filter((d) => d.deleted < Date.now() - KEEP).map((d) => d.id); if (old.length) await remove(...old); };
export const daysLeft = (d) => Math.max(1, Math.ceil((d.deleted + KEEP - Date.now()) / 864e5));
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
/** Demande au système de ne pas effacer les documents en cas de manque de place. */
export const persist = () => { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); };
