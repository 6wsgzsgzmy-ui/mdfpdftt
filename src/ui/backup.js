// Copie des documents dans l'app Fichiers, dans un dossier à eux.
// iOS ne laisse aucune app web écrire seule dans Fichiers : l'enregistrement passe par la feuille de partage, d'un geste.
// L'app retient ce qui a été copié, signale ce qui manque, et sait relire le dossier pour vérifier ou tout récupérer.
import { fmtSize, h, hideToast, icon, plural, sheet, toast } from './dom.js';
import { cleanName, explain, importFile, isPdf, isPicture } from './files.js';
import { importImages, isImages, settle } from './library.js';
import { stampOf } from './reading.js';
import { pref } from './scanner.js';
import { plain } from './search.js';
import * as store from './store.js';

export const FOLDER = 'Modif PDF';
const device = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : 'iPhone';
const mark = (d) => `${d.name}|${stampOf(d)}`;
export const isCopied = (d) => !!d.copied && d.copied.of === mark(d);
export const canCopy = () => { try { return !!navigator.canShare && navigator.canShare({ files: [new File(['a'], 'a.pdf', { type: 'application/pdf' })] }); } catch { return false; } };

/** Nom de fichier de chaque document : le sien, sauf si un autre le porte déjà. Il ne change pas d'une copie à l'autre. */
export function namesFor(docs, folders = []) {
  const used = new Set(), out = new Map(), take = (d, n) => { used.add(plain(n)); out.set(d.id, n); };
  const list = docs.slice().sort((a, b) => a.created - b.created), same = (d) => d.copied && d.copied.name && d.copied.of.startsWith(d.name + '|'); // pas renommé depuis sa copie
  for (const d of list) if (same(d) && !used.has(plain(d.copied.name))) take(d, d.copied.name);
  for (const d of list) {
    if (out.has(d.id)) continue; const base = cleanName(d.name), f = d.folder && folders.find((x) => x.id === d.folder); let n = base, i = 2;
    if (used.has(plain(n)) && f) n = cleanName(`${base} (${f.name})`); while (used.has(plain(n))) n = `${base} ${i++}`; take(d, n);
  }
  return out;
}
/** Fichiers d'un document : un PDF, ou une image par page. */
async function filesOf(d, name) {
  if (!isImages(d)) return { doc: d, files: [new File([await store.bytes(d.id)], name + '.pdf', { type: 'application/pdf' })] };
  const doc = await store.info(d.id), out = await settle(doc); return { doc, files: out.map((p, i) => new File([p.bytes], (out.length > 1 ? `${name} - page ${i + 1}` : name) + '.jpg', { type: 'image/jpeg' })) };
}
async function prepare(docs, say = () => {}) {
  const all = await store.all(), names = namesFor(all.docs, all.folders), sets = []; for (const [i, d] of docs.entries()) { if (docs.length > 3) say(`Préparation du document ${i + 1} sur ${docs.length}…`); sets.push(await filesOf(d, names.get(d.id) || cleanName(d.name))); }
  return { sets, names, files: sets.flatMap((s) => s.files) };
}
/** À la fin du partage, note ce qui vient d'être copié. */
async function share(p) {
  await navigator.share({ files: p.files }); const now = Date.now(), of = new Map(p.sets.map((s) => [s.doc.id, mark(s.doc)]));
  await store.patch([...of.keys()], (d) => { d.copied = { of: of.get(d.id), at: now, name: p.names.get(d.id) }; }); pref.set('copie', true); dispatchEvent(new Event('documents'));
  toast(p.sets.length > 1 ? `${p.sets.length} documents copiés dans Fichiers.` : 'Document copié dans Fichiers.');
}

/** Copie des documents : la feuille d'iOS s'ouvre aussitôt, sauf la première fois, où l'app explique les trois gestes. */
export async function copyOut(docs) {
  if (!docs.length) return; if (!pref.get('copie', false)) { folderSheet(docs); return; }
  let p = null; const slow = setTimeout(() => toast('Préparation…', { ms: 0 }), 350);
  try { p = await prepare(docs); clearTimeout(slow); hideToast(); await share(p); } catch (e) { clearTimeout(slow); hideToast(); if (e.name === 'AbortError') return; if (e.name !== 'NotAllowedError') console.error(e); folderSheet(docs, p); } // geste trop ancien pour iOS : un second toucher suffit
}

/** Feuille « Dossier dans Fichiers » : copier ce qui manque, vérifier le dossier, le relire. */
export function folderSheet(docs, ready = null) {
  const first = !pref.get('copie', false);
  return sheet('Dossier dans Fichiers', (close) => {
    const n = docs.length, info = h('p', { class: 'muted', role: 'status' }), go = h('button', { type: 'button', class: 'big primary', disabled: true }, icon('tofiles'), h('span', {}, n > 1 ? `Copier ${n} documents` : 'Copier le document')); let p = ready;
    const set = () => { info.textContent = `${plural(p.files.length, 'fichier')}, ${fmtSize(p.files.reduce((s, f) => s + f.size, 0))}`; go.disabled = !canCopy(); if (!canCopy()) info.textContent = 'Ouvrez l\u2019app sur l\u2019iPhone pour copier ses documents dans Fichiers.'; };
    if (n) { if (p) set(); else { info.textContent = 'Préparation…'; prepare(docs, (t) => { info.textContent = t; }).then((r) => { p = r; set(); }).catch((e) => { console.error(e); info.textContent = explain(e); }); } }
    go.addEventListener('click', async () => { try { await share(p); close(true); } catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('Le partage n\u2019a pas abouti. Réessayez.'); } } });
    const how = h('ol', { class: 'steps' }, h('li', {}, 'Touchez «\u00a0Enregistrer dans Fichiers\u00a0».'), h('li', {}, `Choisissez «\u00a0Sur mon ${device}\u00a0», puis le dossier «\u00a0${FOLDER}\u00a0». La première fois, créez-le avec l\u2019icône de dossier marquée d\u2019un +.`), h('li', {}, 'Touchez «\u00a0Enregistrer\u00a0». Si un fichier existe déjà, choisissez «\u00a0Remplacer\u00a0».'));
    return [h('p', {}, n ? (first ? 'Vos documents ne sont encore que dans l\u2019app. Rangez-en une copie dans un dossier à eux\u00a0: elle y reste même si l\u2019app est supprimée.' : `${plural(n, 'document n\u2019a pas encore de copie à jour', 'documents n\u2019ont pas encore de copie à jour')} dans le dossier.`) : `Tous vos documents ont leur copie dans Fichiers.`),
      n > 0 && how, n > 0 && h('p', { class: 'muted' }, 'iOS demande ce geste à chaque copie\u00a0: une app web n\u2019a pas le droit d\u2019écrire seule dans Fichiers. Il rouvre en général le dernier dossier utilisé.'), n > 0 && info, n > 0 && go,
      h('button', { type: 'button', class: 'big', on: { click: () => { close(); checkFolder(); } } }, icon('check'), h('span', {}, 'Vérifier ou récupérer le dossier'))];
  });
}

// --- relire le dossier
const pickFolder = () => new Promise((resolve) => {
  const i = h('input', { type: 'file', multiple: true, webkitdirectory: '', style: { position: 'fixed', left: '-99px', opacity: '0' } });
  i.addEventListener('change', () => { resolve(Array.from(i.files)); i.remove(); }); i.addEventListener('cancel', () => { resolve(null); i.remove(); }); document.body.append(i); i.click();
});
/** Fichiers d'un dossier -> documents : les images « Nom - page 2.jpg » se regroupent, le premier sous-dossier est retenu. */
export function groupFiles(files) {
  const out = new Map();
  for (const f of files) {
    if (/^\./.test(f.name) || !(isPdf(f) || isPicture(f))) continue; const path = (f.webkitRelativePath || f.name).split('/'), sub = path.length > 2 ? path[1] : '', base = f.name.replace(/\.[a-z0-9]+$/i, ''), m = isPdf(f) ? null : /^(.*) - page (\d+)$/.exec(base), name = m ? m[1] : base, key = `${sub}/${plain(name)}/${isPdf(f) ? 'pdf' : 'jpg'}`;
    if (!out.has(key)) out.set(key, { name, sub, pdf: isPdf(f), files: [] }); out.get(key).files.push([m ? +m[2] : 1, f]);
  }
  return [...out.values()].map((g) => ({ ...g, files: g.files.sort((a, b) => a[0] - b[0]).map((x) => x[1]) }));
}
/** Compare le dossier choisi aux documents de l'app : coche ce qui y est, signale ce qui manque, propose d'ajouter le reste. */
export async function checkFolder() {
  const files = await pickFolder(); if (!files) return; const groups = groupFiles(files), all = await store.all(), docs = all.docs; if (!groups.length && !docs.length) { toast('Aucun PDF ni image dans ce dossier.'); return; }
  const names = namesFor(docs, all.folders), unseen = new Set(groups), here = [], old = [], size = (x) => x.files.reduce((s, f) => s + f.size, 0);
  for (const d of docs) {
    const g = groups.filter((x) => x.pdf === !isImages(d) && plain(x.name) === plain(names.get(d.id))); for (const x of g) unseen.delete(x);
    (g.some((x) => size(x) === d.size && x.files.length === (isImages(d) ? d.pages : 1)) ? here : old).push(d);
  }
  // Aucun document retrouvé alors que des copies ont été faites : c'est sans doute un autre dossier, on ne défait rien.
  const astray = !here.length && docs.some(isCopied), fresh = [...unseen], n = fresh.length;
  if (!astray) {
    await store.patch(here.map((d) => d.id), (x) => { x.copied = { of: mark(x), at: Date.now(), name: names.get(x.id) }; }); await store.patch(old.map((d) => d.id), (x) => { delete x.copied; }); if (here.length) pref.set('copie', true); dispatchEvent(new Event('documents'));
  }
  await sheet(astray ? 'Est-ce le bon dossier ?' : 'Dossier vérifié', (close) => {
    const line = (ok, t) => h('p', { class: 'off' + (ok ? '' : ' attente') }, t), stat = h('p', { class: 'muted', role: 'status', hidden: true }), big = (cls, ic, t, run) => h('button', { type: 'button', class: 'big ' + cls, on: { click: run } }, icon(ic), h('span', {}, t));
    const add = big(old.length ? '' : 'primary', 'plus', n > 1 ? `Ajouter ces ${n} documents à l\u2019app` : 'Ajouter ce document à l\u2019app', async () => { add.disabled = true; stat.hidden = false; const k = await bringIn(fresh, all.folders, (i) => { stat.textContent = `Ajout du document ${i + 1} sur ${n}…`; }); close(true); if (k) toast(`${plural(k, 'document ajouté', 'documents ajoutés')}.`); });
    return [here.length > 0 && line(true, here.length === docs.length ? 'Tous les documents de l\u2019app sont dans ce dossier.' : `${plural(here.length, 'document de l\u2019app est', 'documents de l\u2019app sont')} dans ce dossier.`),
      astray ? line(false, 'Aucun document de l\u2019app n\u2019est dans ce dossier.') : old.length > 0 && line(false, `${plural(old.length, 'document n\u2019y a pas de copie à jour', 'documents n\u2019y ont pas de copie à jour')}.`), n > 0 && line(false, `${plural(n, 'document du dossier n\u2019est pas', 'documents du dossier ne sont pas')} dans l\u2019app.`), stat,
      astray && big('primary', 'folder', 'Choisir un autre dossier', () => { close(); checkFolder(); }), old.length > 0 && canCopy() && big(astray ? '' : 'primary', 'tofiles', old.length > 1 ? `Copier ${astray ? 'les' : 'ces'} ${old.length} documents` : 'Copier ce document', () => { close(); copyOut(old); }), n > 0 && add];
  });
}
/** Ajoute à l'app des documents retrouvés dans le dossier, en recréant leurs sous-dossiers. */
async function bringIn(groups, folders, say) {
  let k = 0; const known = new Map(folders.map((f) => [plain(f.name), f.id]));
  for (const [i, g] of groups.entries()) {
    say(i); let folder = null; if (g.sub) { folder = known.get(plain(g.sub)); if (!folder) { const now = Date.now(); folder = store.newId(); await store.save({ id: folder, kind: 'dossier', name: g.sub.slice(0, 80), created: now, modified: now }); known.set(plain(g.sub), folder); } }
    try {
      const id = g.pdf ? ((await importFile(g.files[0], folder)) || {}).id : await importImages(g.files, folder, g.name); if (!id) continue; k++;
      await store.patch([id], (d) => { const at = g.files[0].lastModified; if (at) d.modified = d.created = at; d.copied = { of: mark(d), at: Date.now(), name: cleanName(g.name) }; });
    } catch (e) { console.error(e); toast(`${g.name}\u00a0: ${explain(e)}`); }
  }
  dispatchEvent(new Event('documents')); return k;
}
