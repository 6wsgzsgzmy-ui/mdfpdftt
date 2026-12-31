// Documents de l'app : pages en JPEG et leur texte, conversions entre PDF et JPEG, dossiers, noms.
import { askText, h, icon, plural, sheet } from './dom.js';
import { call, readPixels, scan, watch } from './engine.js';
import { addDoc, cleanName, withPassword } from './files.js';
import { plain } from './search.js';
import * as store from './store.js';

export const isImages = (d) => d.kind === 'images';
export const about = (d) => (isImages(d) ? plural(d.pages, 'image JPEG', 'images JPEG') : 'PDF, ' + plural(d.pages, 'page'));
/** Nom libre : « Scan du 3 mai », puis « Scan du 3 mai 2 »… */
export async function freeName(base) { const a = await store.all(), used = new Set([...a.docs, ...a.drafts].map((d) => plain(d.name))); let n = base, i = 2; while (used.has(plain(n))) n = `${base} ${i++}`; return n; }

// --- pages en image
const stamp = (s) => JSON.stringify([s.quad, s.ratio, s.turn, s.filter, !!s.bow]);
export const untouched = (s) => s.plain && !s.turn && s.filter === 'photo';
export const shotArgs = async (doc, s) => ({ ...s, thumb: undefined, out: undefined, bytes: await store.bytes(`${doc.id}/${s.id}/src`), type: 'image/jpeg' });
/** JPEG fini d'une page, repris tel quel s'il est à jour. Met à jour `s.out` ; à l'appelant d'enregistrer la fiche. */
export async function finalJpeg(doc, s, via = scan) {
  const key = `${doc.id}/${s.id}/out`;
  if (untouched(s)) { const b = await store.bytes(`${doc.id}/${s.id}/src`); s.out = { w: s.w, h: s.h, size: b.byteLength, of: stamp(s) }; return { bytes: b, w: s.w, h: s.h, pairs: [] }; }
  if (s.out && s.out.of === stamp(s)) { const b = await store.bytes(key); if (b) return { bytes: b, w: s.out.w, h: s.out.h, pairs: [] }; }
  const r = await via('final', await shotArgs(doc, s)); s.out = { w: r.w, h: r.h, size: r.bytes.byteLength, of: stamp(s) };
  return { bytes: r.bytes, w: r.w, h: r.h, pairs: [[key, r.bytes]] };
}
// --- texte des pages
const shape = (s) => JSON.stringify([s.quad, s.ratio, s.turn, !!s.bow]), doing = new Map();
/** Texte déjà reconnu d'une page, s'il vaut encore pour son cadrage actuel. */
export async function knownText(doc, s) { const t = await store.bytes(`${doc.id}/${s.id}/texte`); return t && t.of === shape(s) ? t : null; }
/** Reconnaît le texte d'une page et le garde avec elle : { turn, w, h, conf, lines }, ou null si la lecture a échoué. `keep` : `via` fera aussitôt le rendu de la page. */
export function readShot(doc, s, via = watch, keep = false) {
  const key = `${doc.id}/${s.id}/texte`, id = key + shape(s); if (doing.has(id)) return doing.get(id);
  const job = (async () => {
    const had = await knownText(doc, s); if (had) return had; const r = await readPixels(await via('flat', { ...(await shotArgs(doc, s)), keep }));
    // Un scan pas encore enregistré se remet de lui-même à l'endroit, sauf si son sens a été choisi à la main.
    if (r.turn && doc.draft && !s.turned) { s.turn = (s.turn + r.turn) % 4; r.turn = 0; }
    const t = { of: shape(s), ...r }; await store.keep([[key, t]]); return t;
  })().catch((e) => { if (e.code !== 'arret') console.warn('lecture', e); return null; }).finally(() => doing.delete(id));
  doing.set(id, job); return job;
}
/** Une photo gardée telle quelle n'est lue que si on l'a demandé : ce n'est pas forcément un document. */
const textFor = (doc, s, via) => (s.plain ? knownText(doc, s) : readShot(doc, s, via, true));

/** Deux pages à la fois : le téléphone a plusieurs cœurs. `step(faites, total)` suit l'avancement. */
async function byTwo(list, job, step = () => {}) {
  const out = new Array(list.length), n = list.length; let next = 0, done = 0; step(0, n);
  const run = async (via) => { while (next < n) { const i = next++; out[i] = await job(list[i], via); if (++done < n) step(done, n); } };
  try { await Promise.all(n > 1 ? [run(scan), run(watch)] : [run(scan)]); } finally { watch.rest(); } return out;
}
/** Rend toutes les pages d'un document JPEG et range le résultat ; `text` : reconnaît aussi leur texte. */
export async function settle(doc, step, { text = false } = {}) {
  const out = await byTwo(doc.shots, async (s, via) => { if (text) await textFor(doc, s, via); return finalJpeg(doc, s, via); }, step);
  doc.size = doc.shots.reduce((n, s) => n + s.out.size, 0); doc.pages = doc.shots.length; doc.thumb = doc.shots[0] ? doc.shots[0].thumb : doc.thumb; await store.put(doc, out.flatMap((f) => f.pairs)); return out;
}
/** Un seul PDF à partir des pages d'un document JPEG (ou d'un scan en cours), avec leur texte. */
export async function imagesToPdf(doc, title, step) {
  const pages = await byTwo(doc.shots, async (s, via) => {
    const text = await textFor(doc, s, via), p = untouched(s) ? { kind: 'jpeg', bytes: await store.bytes(`${doc.id}/${s.id}/src`), w: s.w, h: s.h } : await via('final', { ...(await shotArgs(doc, s)), pack: true }); return { ...p, text };
  }, step);
  return new Uint8Array((await scan('pdf', { pages, title: title || doc.name })).bytes);
}
/** PDF fait du seul texte des pages lues, pour le mettre en paragraphes comme celui d'un vrai PDF. */
export const wordsPdf = async (texts) => new Uint8Array((await scan('pdf', { pages: texts.map((t) => ({ w: t.turn % 2 ? t.h : t.w, h: t.turn % 2 ? t.w : t.h, text: t })), title: 'texte' })).bytes);
/** Chaque page d'un PDF en JPEG, à 200 points par pouce. */
export async function pdfToImages(name, bytes, step) {
  const o = await withPassword(name, (password) => call('open', { bytes, password })); if (!o) return null;
  try { return await drawn(o.r.pages, step); } finally { call('close').catch(() => {}); }
}
export async function drawn(pages, step) {
  const out = []; for (const [i, p] of pages.entries()) {
    if (step) step(i, pages.length); const im = await call('render', { key: p.id, scale: Math.min(200 / 72, 3508 / Math.max(p.w, p.h)) }), c = document.createElement('canvas'); c.width = im.w; c.height = im.h; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.w, im.h), 0, 0);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88)), t = shrunk(c, 360); c.width = 0; out.push({ bytes: await b.arrayBuffer(), w: im.w, h: im.h, thumb: t });
  }
  return out;
}
export function shrunk(img, max) { const w = img.naturalWidth || img.width, k = Math.min(1, max / w), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * k)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); const u = c.toDataURL('image/jpeg', 0.74); c.width = 0; return u; }

const fresh = (o) => { const now = Date.now(); return { id: store.newId(), created: now, modified: now, ...o }; };
/** Range des images déjà prêtes comme un document JPEG. */
export async function addImages(name, list, folder) {
  const doc = fresh({ kind: 'images', name: cleanName(name), pages: list.length, size: 0, thumb: list[0].thumb, shots: [] }), pairs = []; if (folder) doc.folder = folder;
  for (const im of list) { const id = store.newId(), s = { id, w: im.w, h: im.h, quad: [[0, 0], [im.w, 0], [im.w, im.h], [0, im.h]], bow: null, ratio: im.h / im.w, turn: 0, filter: 'photo', plain: true, found: false, thumb: im.thumb }; s.out = { w: im.w, h: im.h, size: im.bytes.byteLength, of: stamp(s) }; doc.size += im.bytes.byteLength; doc.shots.push(s); pairs.push([`${doc.id}/${id}/src`, im.bytes]); }
  await store.put(doc, pairs); store.persist(); return doc.id;
}
/** Images choisies dans Fichiers ou Photos, gardées telles quelles. */
export async function importImages(files, folder, name) {
  const list = []; for (const f of files) { const id = store.newId(), b = await f.arrayBuffer(), r = await scan('take', { id, bytes: b, type: f.type, plain: true, filter: 'photo' }); list.push({ bytes: r.src || b, w: r.shot.w, h: r.shot.h, thumb: r.view.thumb }); }
  scan('forget').catch(() => {}); return addImages(name || (files.length === 1 ? files[0].name : await freeName('Images du ' + new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }))), list, folder);
}
/** Convertit un document dans l'autre format, à côté de l'original. */
export async function convert(doc, step) {
  if (isImages(doc)) return addDoc(doc.name, await imagesToPdf(doc, doc.name, step), doc.pages, false, doc.folder);
  const list = await pdfToImages(doc.name, new Uint8Array(await store.bytes(doc.id)), step); return list && addImages(doc.name, list, doc.folder);
}

// --- dossiers
export async function newFolder() {
  const v = await askText('Nouveau dossier', { label: 'Nom du dossier', ok: 'Créer le dossier' }); if (!v || !v.trim()) return null;
  const f = fresh({ kind: 'dossier', name: v.trim().slice(0, 80) }); await store.save(f); return f;
}
/** Choix d'un dossier. Renvoie { folder } (identifiant ou null), ou undefined si on renonce. */
export async function pickFolder(title, now) {
  const { folders } = await store.all();
  const v = await sheet(title, (close) => h('div', { class: 'rows' },
    h('button', { type: 'button', class: 'row', 'aria-current': !now ? 'true' : null, on: { click: () => close({ folder: null }) } }, icon('pages', 22), h('span', { class: 'nm2' }, 'Mes documents'), !now && icon('check', 20)),
    ...folders.map((f) => h('button', { type: 'button', class: 'row', 'aria-current': now === f.id ? 'true' : null, on: { click: () => close({ folder: f.id }) } }, icon('folder', 22), h('span', { class: 'nm2' }, f.name), now === f.id && icon('check', 20))),
    h('button', { type: 'button', class: 'row add', on: { click: () => close('nouveau') } }, icon('plus', 22), h('span', { class: 'nm2' }, 'Nouveau dossier'))), { cancel: 'Annuler' });
  if (v === 'nouveau') { const f = await newFolder(); return f ? { folder: f.id } : undefined; }
  return v;
}
