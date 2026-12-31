// Texte des documents : reconnaissance des pages numérisées d'un PDF, recherche dans le contenu, affichage, copie.
import { h, icon, sheet, toast } from './dom.js';
import { aside, readPixels } from './engine.js';
import { cleanName, explain, withPassword } from './files.js';
import { isImages, knownText, readShot, wordsPdf } from './library.js';
import * as store from './store.js';

const HAND = 'L\u2019écriture à la main n\u2019est pas reconnue.';
/** Le Worker « à part » ne tient qu'un document ouvert : une tâche à la fois. */
let lane = Promise.resolve();
const alone = (f) => { const r = lane.then(f, f); lane = r.catch(() => {}); return r; };

/**
 * Reconnaît les pages numérisées du PDF ouvert dans `via` et pose leur texte dessus.
 * `say(i, n)` suit l'avancement, `stopped()` permet d'arrêter, `gone()` dit si le document n'est plus là pour recevoir la page en cours, `done(résultat, page)` annonce chaque page lue.
 */
export async function readPages(via, pages, { say = () => {}, stopped = () => false, gone = stopped, done = () => {} } = {}) {
  const todo = []; for (const p of pages) { if (stopped()) break; if ((await via('model', { key: p.id })).unread) todo.push(p); }
  let found = 0, turned = 0, left = todo.length;
  for (const [i, p] of todo.entries()) {
    if (stopped()) break; say(i, todo.length);
    const r = await readPixels(await via('render', { key: p.id, scale: Math.min(300 / 72, 3508 / Math.max(p.w, p.h)) })); if (gone()) break; left--; if (!r.lines.length && !r.turn) continue;
    const a = await via('apply', { key: p.id, op: { type: 'read', read: r }, label: 'Texte reconnu' }); if (!a.changed) continue; if (r.lines.length) found++; if (r.turn) turned++; done(a, p.id);
  }
  return { asked: todo.length, found, turned, left };
}

// --- documents rangés
export const stampOf = (d) => `${d.modified}/${d.rev || 0}/${d.size}`;
/** Ouvre un PDF rangé, à part de l'éditeur, le temps de `job(pages, verrouillé)`. Renvoie undefined si on renonce au mot de passe. */
const opened = (doc, job, bytes) => alone(async () => {
  const o = await withPassword(doc.name, async (password) => { const b = bytes ? bytes.slice() : new Uint8Array(await store.bytes(doc.id)); return aside('open', { bytes: b, password }, [b.buffer]); }); if (!o) return undefined;
  try { return await job(o.r.pages, o.r.locked, o.r.unlocked); } finally { aside('close').catch(() => {}); }
});
/** Reconnaît les pages numérisées d'un PDF rangé et l'enregistre avec son texte. */
async function readInto(doc, pages, unlocked, opt) {
  const r = await readPages(aside, pages, opt); if (!r.found && !r.turned) return r;
  const bytes = await aside('save'), d = await store.info(doc.id); if (!d) return r; Object.assign(d, { size: bytes.length, rev: Date.now() }); if (unlocked) d.plain = true; await store.save(d, bytes); return r;
}
/** Reconnaissance de plusieurs documents, l'un après l'autre, avec une feuille d'avancement. Renvoie le nombre de documents lus. */
export function readMany(docs) {
  let stop = false, n = 0;
  return sheet('Reconnaissance du texte', (close) => {
    const line = h('p', { role: 'status' }, 'Préparation…'), bar = h('progress', { max: 1, value: 0 });
    (async () => {
      for (const [k, d] of docs.entries()) {
        if (stop) break; const say = (i, m) => { line.textContent = docs.length > 1 ? `« ${d.name} », page ${i + 1} sur ${m}` : `Page ${i + 1} sur ${m}`; bar.value = (k + i / m) / docs.length; };
        try {
          if (isImages(d)) for (const [i, s] of d.shots.entries()) { if (stop) break; say(i, d.shots.length); await readShot(d, s); }
          else await opened(d, (pages, locked, unlocked) => (locked ? null : readInto(d, pages, unlocked, { say, stopped: () => stop })));
          if (!stop) { await store.patch([d.id], (x) => { x.read = true; }); n++; }
        } catch (e) { console.error(e); toast(`${d.name}\u00a0: ${explain(e)}`); }
      }
      bar.value = 1; close(n);
    })();
    return [line, bar, h('button', { type: 'button', class: 'big', on: { click: () => close(n) } }, 'Arrêter')];
  }, { cancel: 'Fermer' }).then((v) => { stop = true; return v || n; });
}

// --- recherche dans le contenu
/** Texte de chaque page d'un document, relu dans le fichier seulement s'il a changé : { pages, bare }. `bare` : nombre de pages encore sans texte. */
export async function wordsIn(doc) {
  const key = doc.id + '/texte', had = await store.bytes(key).catch(() => null); if (had && had.of === stampOf(doc) && !(isImages(doc) && had.bare)) return had;
  let pages = [], bare = 0;
  if (isImages(doc)) for (const s of doc.shots) { const t = await knownText(doc, s); if (!t) bare++; pages.push(t ? t.lines.map((l) => l.w.map((o) => o[0]).join(' ')).join('\n') : ''); }
  else {
    const load = async () => new Uint8Array(await store.bytes(doc.id)); let b = await load();
    try { for (const p of await aside('texts', { bytes: b }, [b.buffer])) { pages.push(p.text); if (p.bare) bare++; } } catch (e) { if (e.code !== 'motdepasse') throw e; }
    // Le moteur de l'éditeur remet les mots dans l'ordre de lecture et recolle les mots coupés ; sur un long document, le texte brut suffit
    if (pages.length <= 40 && pages.some((t) => t)) await alone(async () => { b = await load(); const o = await aside('open', { bytes: b, password: '' }, [b.buffer]); try { if (!o.locked) for (const [i, p] of o.pages.entries()) pages[i] = await aside('words', { key: p.id }); } finally { aside('close').catch(() => {}); } }).catch((e) => console.warn(e));
  }
  const t = { of: stampOf(doc), pages: pages.map((p) => p.normalize('NFC')), bare }; await store.keep([[key, t]]); return t;
}

// --- voir, copier et partager le texte
/** `load(put, say, stopped)` fournit le texte page par page : put(i, texte) ; null si on y renonce. `page` : première page à montrer. */
export function textSheet(name, count, load, page = 0) {
  let stop = false; const texts = new Array(count).fill(null);
  return sheet('Texte', (close) => {
    const say = h('p', { class: 'muted', role: 'status', hidden: true }), parts = texts.map((_, i) => h('section', { hidden: true }, count > 1 && h('h3', {}, `Page ${i + 1}`), h('div', { class: 'words' }))), box = h('div', { class: 'lu', tabindex: '0' }, ...parts);
    const whole = () => texts.filter((t) => t).join('\n\n'), copy = h('button', { type: 'button', class: 'big primary', disabled: true }, icon('copy'), h('span', {}, 'Copier le texte')), send = h('button', { type: 'button', class: 'big', disabled: true }, icon('share'), h('span', {}, 'Partager'));
    const put = (i, t) => { texts[i] = t.trim(); parts[i].lastChild.textContent = texts[i]; parts[i].hidden = !texts[i]; };
    copy.addEventListener('click', async () => { if (await copyText(whole())) copy.lastChild.textContent = 'Copié'; });
    send.addEventListener('click', () => sendText(name, whole()));
    load(put, (t) => { say.textContent = t; say.hidden = !t; }, () => stop).then((r) => {
      if (stop) return; if (r === null) { close(); return; } const any = !!whole(); copy.disabled = send.disabled = !any; say.hidden = any; if (!any) say.textContent = 'Aucun texte lisible ici. ' + HAND;
      if (page && !parts[page].hidden) parts[page].scrollIntoView({ block: 'start' });
    }).catch((e) => { console.error(e); if (stop) return; say.textContent = explain(e); say.hidden = false; copy.disabled = send.disabled = !whole(); });
    return [say, box, h('div', { class: 'pair' }, copy, send)];
  }, { cancel: 'Fermer', wide: true }).finally(() => { stop = true; });
}
/** Le presse-papiers n'accepte un texte que pendant le geste ; `text` peut être une promesse. */
export async function copyText(text) {
  try {
    if (typeof text === 'string') await navigator.clipboard.writeText(text); else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })]);
    toast('Texte copié.'); return true;
  } catch (e) { console.warn(e); toast('Copie impossible. Sélectionnez le texte avec le doigt, puis touchez Copier.'); return false; }
}
const textFile = (name, text) => new File([text], cleanName(name) + '.txt', { type: 'text/plain' });
async function sendText(name, text) { const files = [textFile(name, text)]; try { await navigator.share(navigator.canShare && navigator.canShare({ files }) ? { files } : { text }); } catch (e) { if (e.name !== 'AbortError') toast('Le partage n\u2019a pas abouti.'); } }

const steps = (i, n) => (n > 1 ? `Reconnaissance du texte\u00a0: page ${i + 1} sur ${n}…` : 'Reconnaissance du texte…');
/** Texte d'un document rangé ; ses pages numérisées sont d'abord lues si elles ne l'ont pas été. Renvoie vrai si le document a changé. */
export async function showText(doc, page = 0) {
  let changed = false;
  await textSheet(doc.name, doc.pages, async (put, say, stopped) => {
    if (isImages(doc)) {
      const texts = []; for (const [i, s] of doc.shots.entries()) { if (stopped()) return; if (!(await knownText(doc, s))) say(steps(i, doc.shots.length)); texts.push(await readShot(doc, s)); } say(''); await fromReadings(doc, texts, put); return;
    }
    return opened(doc, async (pages, locked, unlocked) => {
      if (!locked) { const r = await readInto(doc, pages, unlocked, { say: (i, n) => say(steps(i, n)), stopped }); changed = !!(r.found || r.turned); if (stopped()) return true; await store.patch([doc.id], (d) => { d.read = true; }); say(''); for (const [i, p] of pages.entries()) { if (stopped()) return true; put(i, await aside('words', { key: p.id })); } } else (await aside('texts', { bytes: new Uint8Array(await store.bytes(doc.id)) })).forEach((t, i) => put(i, t.text)); return true;
    }).then((r) => (r === undefined ? null : r));
  }, page);
  return changed;
}
/** Texte des pages lues d'un document JPEG, remis en paragraphes. */
export async function fromReadings(doc, texts, put) {
  const have = texts.map((t, i) => [t, i]).filter(([t]) => t && t.lines.length); if (!have.length) return; const pdf = await wordsPdf(have.map(([t]) => t));
  await opened(doc, async (pages) => { for (const [k, p] of pages.entries()) put(have[k][1], await aside('words', { key: p.id })); }, pdf);
}
export { HAND, steps };
