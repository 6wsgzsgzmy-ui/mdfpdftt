// Ouverture de fichiers, mots de passe, vignettes, partage.
import { askText, h, icon, fmtSize, paint, pickFiles, sheet, toast } from './dom.js';
import { call } from './engine.js';
import * as store from './store.js';

export const MESSAGES = {
  format: 'Ce fichier n\u2019est pas un PDF lisible. Vérifiez qu\u2019il s\u2019ouvre dans Fichiers, puis réessayez.',
  illisible: 'Ce PDF est trop abîmé pour être modifié.',
  protege: 'Ce PDF est protégé contre la modification par son auteur.',
  memoire: 'Ce PDF est trop lourd pour la mémoire de l\u2019appareil.',
  moteur: 'Le moteur PDF s\u2019est arrêté, sans doute par manque de mémoire. Rouvrez le document.',
};
export const explain = (e) => MESSAGES[e && e.code] || 'L\u2019opération a échoué. Réessayez.';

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

export const cleanName = (n) => n.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Document';

/** Importe un fichier dans l'app et renvoie son identifiant. */
export async function importFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const p = await withPassword(file.name, (password) => call('peek', { bytes, password })); if (!p) return null;
  const now = Date.now(), doc = { id: store.newId(), name: cleanName(file.name), size: bytes.length, pages: p.r.pages, created: now, modified: now, thumb: thumbUrl(p.r.thumb) };
  await store.save(doc, bytes); store.persist();
  return { id: doc.id, password: p.password };
}

export async function addDoc(name, bytes, pages, plain = false) {
  const now = Date.now(), p = await call('peek', { bytes });
  const doc = { id: store.newId(), name: cleanName(name), size: bytes.length, pages: pages || p.pages, created: now, modified: now, thumb: thumbUrl(p.thumb), plain };
  await store.save(doc, bytes); store.persist(); return doc.id;
}

export const pickPdf = async (multiple) => { const f = await pickFiles('application/pdf,.pdf', multiple); const ok = f.filter((x) => /\.pdf$/i.test(x.name) || x.type === 'application/pdf'); if (f.length && !ok.length) toast('Choisissez un fichier PDF.'); return ok; };

/** Partage ou enregistrement du PDF : la feuille de partage d'iOS propose « Enregistrer dans Fichiers ». */
export function shareSheet(name, getBytes, onName, note) {
  return sheet('Enregistrer le PDF', (close) => {
    const inp = h('input', { type: 'text', value: name, 'aria-label': 'Nom du fichier', enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' });
    const size = h('p', { class: 'muted' }, 'Préparation…'), more = h('p', { class: 'muted', hidden: true });
    const go = h('button', { type: 'button', class: 'big primary', disabled: true }, icon('share'), h('span', {}, 'Partager ou enregistrer'));
    const dl = h('button', { type: 'button', class: 'big', disabled: true }, icon('folder'), h('span', {}, 'Télécharger'));
    let bytes = null;
    const file = () => new File([bytes], cleanName(inp.value) + '.pdf', { type: 'application/pdf' });
    getBytes().then((b) => {
      bytes = b; size.textContent = fmtSize(b.length); dl.disabled = false;
      const t = note && note(); if (t) { more.textContent = t; more.hidden = false; }
      const can = navigator.canShare && navigator.canShare({ files: [file()] });
      if (can) go.disabled = false; else { go.hidden = true; dl.classList.add('primary'); }
    }).catch((e) => { size.textContent = explain(e); });
    go.addEventListener('click', async () => {
      onName(cleanName(inp.value));
      try { await navigator.share({ files: [file()] }); close(true); } catch (e) { if (e.name !== 'AbortError') toast('Le partage n\u2019a pas abouti. Essayez « Télécharger ».'); }
    });
    dl.addEventListener('click', () => {
      onName(cleanName(inp.value));
      const u = URL.createObjectURL(file()), a = h('a', { href: u, download: cleanName(inp.value) + '.pdf' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); close(true);
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    return [h('label', { class: 'field' }, h('span', {}, 'Nom du fichier'), inp), size, more, go, dl];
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
