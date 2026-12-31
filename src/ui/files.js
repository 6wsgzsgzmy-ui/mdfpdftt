// Ouverture de fichiers, mots de passe, vignettes, partage.
import { askText, h, icon, fmtSize, paint, pickFiles, plural, segment, sheet, toast } from './dom.js';
import { call } from './engine.js';
import * as store from './store.js';

export const MESSAGES = {
  format: 'Ce fichier n\u2019est pas un PDF lisible. Vérifiez qu\u2019il s\u2019ouvre dans Fichiers, puis réessayez.',
  illisible: 'Ce PDF est trop abîmé pour être modifié.',
  protege: 'Ce PDF est protégé contre la modification par son auteur.',
  memoire: 'Ce PDF est trop lourd pour la mémoire de l\u2019appareil.',
  moteur: 'Le moteur PDF s\u2019est arrêté, sans doute par manque de mémoire. Rouvrez le document.',
  image: 'Cette image ne peut pas être lue. Essayez avec une photo JPEG ou PNG.',
};
export const explain = (e) => (e && e.name === 'QuotaExceededError' ? 'Plus de place sur l\u2019appareil. Supprimez des documents, puis réessayez.' : MESSAGES[e && e.code] || 'L\u2019opération a échoué. Réessayez.');

export const thumbUrl = (im) => { if (!im) return ''; const c = document.createElement('canvas'); paint(c, im); const u = c.toDataURL('image/jpeg', 0.72); c.width = 0; return u; };

/** Répète une commande en demandant le mot de passe tant qu'il le faut. */
export async function withPassword(name, run) {
  let password = '', error = '';
  for (;;) {
    try { return { r: await run(password), password }; } catch (e) {
      if (e.code !== 'motdepasse' && e.code !== 'protege') throw e;
      if (e.code === 'protege') error = password ? 'Ce mot de passe n\u2019autorise pas la modification.' : '';
      else if (password) error = 'Mot de passe incorrect.';
      const v = await askText('Mot de passe', { label: 'Mot de passe', type: 'password', ok: 'Déverrouiller', note: e.code === 'protege' ? `« ${name} » est protégé contre la modification. Il faut le mot de passe du propriétaire.` : `« ${name} » est protégé par un mot de passe.`, error });
      if (!v) return null;
      password = v;
    }
  }
}

export const cleanName = (n) => n.replace(/\.(pdf|jpe?g|png|heic|heif|webp|gif)$/i, '').replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'Document';

/** Importe un PDF dans l'app et renvoie son identifiant. */
export async function importFile(file, folder) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const p = await withPassword(file.name, (password) => call('peek', { bytes, password, width: 360 })); if (!p) return null;
  const now = Date.now(), doc = { id: store.newId(), name: cleanName(file.name), size: bytes.length, pages: p.r.pages, created: now, modified: now, thumb: thumbUrl(p.r.thumb) }; if (folder) doc.folder = folder;
  await store.save(doc, bytes); store.persist();
  return { id: doc.id, password: p.password };
}

export async function addDoc(name, bytes, pages, plain = false, folder = null) {
  const now = Date.now(), p = await call('peek', { bytes, width: 360 });
  const doc = { id: store.newId(), name: cleanName(name), size: bytes.length, pages: pages || p.pages, created: now, modified: now, thumb: thumbUrl(p.thumb), plain }; if (folder) doc.folder = folder;
  await store.save(doc, bytes); store.persist(); return doc.id;
}

export const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
export const isPicture = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(f.name);
/** PDF et images, au choix. */
export const pickAny = async (multiple) => { const f = await pickFiles('application/pdf,.pdf,image/*', multiple), ok = f.filter((x) => isPdf(x) || isPicture(x)); if (f.length && !ok.length) toast('Choisissez un PDF ou une image.'); return ok; };

/** Remet des fichiers à iOS (feuille de partage) ou les télécharge. */
async function deliver(files, how) {
  if (how === 'partage') { await navigator.share({ files }); return; }
  for (const [i, f] of files.entries()) { if (i) await new Promise((r) => setTimeout(r, 350)); const u = URL.createObjectURL(f), a = h('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
}
/** Dans une app web posée sur l'écran d'accueil, iOS ouvre un téléchargement sur un écran sans retour : on s'en tient au partage. */
const installed = navigator.standalone === true;
const shareable = (files) => !!(navigator.canShare && navigator.canShare({ files }));
/** Deux boutons communs aux feuilles de partage. `files()` donne les fichiers prêts. */
function outlets(files, close, before = () => {}) {
  const go = h('button', { type: 'button', class: 'big primary', disabled: true }, icon('share'), h('span', {}, 'Partager ou enregistrer'));
  const dl = h('button', { type: 'button', class: 'big', disabled: true }, icon('folder'), h('span', {}, 'Télécharger')); dl.hidden = installed;
  go.addEventListener('click', async () => { before(); try { await deliver(files(), 'partage'); close(true); } catch (e) { if (e.name !== 'AbortError') toast(installed ? 'Le partage n\u2019a pas abouti. Réessayez.' : 'Le partage n\u2019a pas abouti. Essayez « Télécharger ».'); } });
  dl.addEventListener('click', () => { before(); deliver(files(), 'copie'); close(true); });
  const ready = (on) => { dl.disabled = !on; if (!on) { go.disabled = true; return; } const can = shareable(files()); go.disabled = !can; go.hidden = !can; dl.hidden = can && installed; dl.classList.toggle('primary', !can); };
  return { go, dl, ready };
}

/**
 * Partage ou enregistrement d'un document, en PDF ou en JPEG : la feuille de partage d'iOS propose « Enregistrer dans Fichiers » et « Enregistrer l'image ».
 * `make` : { pdf(), jpeg() } prépare les octets, seulement quand le format est choisi. `text` ouvre le texte du document.
 */
export function shareSheet(name, make, { onName = () => {}, note, first = 'pdf', pages = 1, text = null } = {}) {
  return sheet('Partager ou enregistrer', (close) => {
    const inp = h('input', { type: 'text', value: name, 'aria-label': 'Nom du fichier', enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' }), size = h('p', { class: 'muted', role: 'status' }), more = h('p', { class: 'muted', hidden: true }), done = {}; let kind = first;
    const files = () => { const n = cleanName(inp.value); return kind === 'pdf' ? [new File([done.pdf], n + '.pdf', { type: 'application/pdf' })] : done.jpeg.map((b, i, a) => new File([b.bytes], (a.length > 1 ? `${n} - page ${i + 1}` : n) + '.jpg', { type: 'image/jpeg' })); };
    const out = outlets(files, close, () => onName(cleanName(inp.value)));
    const prepare = async (k) => {
      kind = k; out.ready(false); more.hidden = true; size.textContent = 'Préparation…';
      try { if (!done[k]) { const r = await make[k]((i, n) => { if (kind === k && n > 1) size.textContent = `Préparation de la page ${i + 1} sur ${n}…`; }); if (!r) { size.textContent = ''; return; } done[k] = r; } } catch (e) { console.error(e); if (kind === k) size.textContent = explain(e); return; }
      if (kind !== k) return; const t = files(), total = t.reduce((s, f) => s + f.size, 0); size.textContent = t.length > 1 ? `${t.length} images, une par page, ${fmtSize(total)}` : fmtSize(total); out.ready(true); const m = k === 'pdf' && note && note(); if (m) { more.textContent = m; more.hidden = false; }
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); }); prepare(kind);
    return [h('label', { class: 'field' }, h('span', {}, 'Nom du fichier'), inp), segment('Format', [['pdf', 'PDF'], ['jpeg', pages > 1 ? 'Images JPEG' : 'Image JPEG']], kind, prepare), size, more, out.go, out.dl, text && h('button', { type: 'button', class: 'link mid', on: { click: () => { close(); text(); } } }, 'Voir et copier le texte')];
  });
}
/** Partage de plusieurs documents, chacun dans son format. `make(step)` renvoie les fichiers. */
export function shareMany(title, make) {
  return sheet(title, (close) => {
    let list = []; const size = h('p', { class: 'muted', role: 'status' }, 'Préparation…'), out = outlets(() => list, close);
    make((t) => { size.textContent = t; }).then((l) => { list = l; size.textContent = `${plural(l.length, 'fichier')}, ${fmtSize(l.reduce((s, f) => s + f.size, 0))}`; out.ready(true); }).catch((e) => { console.error(e); size.textContent = explain(e); });
    return [size, out.go, out.dl];
  });
}

/** Image choisie -> données prêtes à incorporer (orientation appliquée, taille raisonnable). */
export async function readImage(file, crop) {
  const url = URL.createObjectURL(file), im = new Image();
  try { im.src = url; await im.decode(); } catch { URL.revokeObjectURL(url); throw Object.assign(new Error('image'), { code: 'image' }); }
  const W = im.naturalWidth || 1000, H = im.naturalHeight || 1000;
  let sx = 0, sy = 0, sw = W, sh = H;
  if (crop) { if (W / H > crop) { sw = H * crop; sx = (W - sw) / 2; } else { sh = W / crop; sy = (H - sh) / 2; } }
  const lossless = /png|gif|svg|webp/i.test(file.type), max = lossless ? 1800 : 2400, k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const g = c.getContext('2d', { willReadFrequently: lossless }); g.imageSmoothingQuality = 'high'; g.drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const out = { w: c.width, h: c.height };
  if (lossless) {
    const d = g.getImageData(0, 0, c.width, c.height).data; let alpha = false; const seen = new Set();
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) { alpha = true; break; }
    for (let i = 0; i < d.length && seen.size < 4000; i += 4 * 7) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    if (alpha || seen.size < 4000 || c.width * c.height < 250000) { c.width = 0; return { ...out, kind: 'rgba', rgba: d }; }
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); c.width = 0;
  return { ...out, kind: 'jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) };
}
