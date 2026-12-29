// Accueil : ouvrir, fusionner, retrouver ses documents.
import { btn, confirmSheet, h, icon, plural, sheet, toast, when, askText } from './dom.js';
import { cleanName, explain, importFile, pickPdf, shareSheet } from './files.js';
import * as store from './store.js';

export class Home {
  constructor(root, { open, merge, status }) { this.root = root; this.openDoc = open; this.merge = merge; this.status = status; }

  async open() {
    const docs = await store.list().catch((e) => { console.error(e); return []; }); if (this.dead) return;
    const actions = h('div', { class: 'acts' }, h('button', { type: 'button', class: 'big primary', on: { click: () => this.pick() } }, icon('folder'), h('span', {}, 'Ouvrir un PDF')), h('button', { type: 'button', class: 'big', on: { click: () => this.merge() } }, icon('merge'), h('span', {}, 'Fusionner des PDF')));
    const foot = h('div', { class: 'state', role: 'status' }); this.foot = foot;
    this.root.replaceChildren(docs.length
      ? h('section', { class: 'home' }, h('div', { class: 'scroll' }, h('h1', {}, 'Mes documents'), h('ul', { class: 'docs' }, ...docs.map((d) => this.row(d))), foot), h('footer', { class: 'foot' }, actions))
      : h('section', { class: 'home empty' }, h('div', { class: 'scroll' }, this.hero(), actions, h('button', { type: 'button', class: 'link', on: { click: () => this.sample() } }, 'Essayer avec un document d\u2019exemple'), foot)));
    this.status(foot);
    foot.after(h('p', { class: 'state' }, h('a', { class: 'muted', href: 'licences.html' }, 'Composants libres et licences')));
  }
  close() { this.dead = true; }

  /** L'accroche se modifie vraiment : c'est le geste de l'app, à essayer tout de suite. */
  hero() {
    const say = h('p', {}, 'Ouvrez un PDF\u00a0: corrigez ses textes, remplacez ses images, ajoutez ou supprimez ce que vous voulez. Tout se passe sur cet appareil, même sans internet.');
    const t = h('h1', { contenteditable: 'plaintext-only', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'done' }, 'Touchez un texte, changez-le.');
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
    t.addEventListener('input', () => { say.textContent = 'Voilà\u00a0: c\u2019est le même geste dans vos PDF. Ouvrez-en un pour continuer.'; });
    return h('div', { class: 'hero' }, t, say);
  }

  row(d) {
    return h('li', {}, h('button', { type: 'button', class: 'doc', on: { click: () => this.openDoc(d.id) } }, h('span', { class: 'th' }, h('img', { src: d.thumb, alt: '' })), h('span', { class: 'tx' }, h('strong', {}, d.name), h('span', { class: 'muted' }, `${plural(d.pages, 'page')}, modifié ${when(d.modified)}`))), btn('', { icon: 'more', aria: `Actions pour ${d.name}`, class: 'ib', click: () => this.menu(d) }));
  }

  async menu(d) {
    const a = await sheet(d.name, (close) => h('div', { class: 'rows' }, ...[['share', 'share', 'Partager ou enregistrer'], ['name', 'edit', 'Renommer'], ['copy', 'pages', 'Dupliquer'], ['del', 'trash', 'Supprimer']].map(([k, ic, l]) => h('button', { type: 'button', class: 'row' + (k === 'del' ? ' del' : ''), on: { click: () => close(k) } }, icon(ic, 22), h('span', {}, l)))));
    if (!a) return;
    try {
      if (a === 'share') await shareSheet(d.name, async () => new Uint8Array(await store.bytes(d.id)), async (n) => { if (n !== d.name) { d.name = n; await store.save(d); } });
      else if (a === 'name') { const v = await askText('Renommer', { label: 'Nom du document', value: d.name }); if (v && v.trim()) { d.name = cleanName(v); await store.save(d); } }
      else if (a === 'copy') { const now = Date.now(); await store.save({ ...d, id: store.newId(), name: d.name + ' (copie)', created: now, modified: now }, await store.bytes(d.id)); }
      else if (await confirmSheet('Supprimer ce document ?', `« ${d.name} » sera effacé de l\u2019app, avec ses modifications. Le fichier d\u2019origine dans Fichiers n\u2019est pas touché.`, 'Supprimer', true)) await store.remove(d.id);
    } catch (e) { console.error(e); toast(explain(e)); }
    if (!this.dead) this.open();
  }

  async pick() { const [f] = await pickPdf(false); if (f) this.take(f); }
  async take(file) {
    try { const r = await importFile(file); if (r) this.openDoc(r.id, r.password); } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); }
  }
  async sample() {
    try { const r = await fetch('exemple.pdf'); if (!r.ok) throw new Error('exemple'); this.take(new File([await r.arrayBuffer()], 'Document d\u2019exemple.pdf', { type: 'application/pdf' })); } catch (e) { toast('L\u2019exemple n\u2019est pas encore disponible hors ligne. Réessayez avec internet.'); }
  }
}
