// Pages en image : relecture d'un scan avant de l'enregistrer, et document JPEG déjà rangé.
import { askText, btn, confirmSheet, h, icon, segment, sheet, toast } from './dom.js';
import { cropPage } from './crop.js';
import { scan } from './engine.js';
import { cleanName, explain, shareSheet } from './files.js';
import { imagesToPdf, isImages, knownText, pickFolder, readShot, settle, shotArgs } from './library.js';
import { fromReadings, steps, textSheet } from './reading.js';
import { canCopy, copyOut } from './backup.js';
import { pref, scanPages } from './scanner.js';
import { sortable } from './sortable.js';
import * as store from './store.js';

const LOOKS = [['couleur', 'Couleur'], ['gris', 'Gris'], ['nb', 'Noir et blanc'], ['photo', 'Photo']];
const sig = (s) => JSON.stringify([s.quad, s.ratio, s.turn, s.filter, !!s.bow]);

export class Review {
  /** `into` : relecture ouverte par-dessus un PDF ; `into(octets)` reçoit les pages au lieu d'un enregistrement. */
  constructor(root, id, { home, openDoc, into = null, goal = null }) { this.root = root; this.id = id; this.k0 = goal ? goal.page : 0; this.home = home; this.openDoc = openDoc; this.into = into; this.k = 0; this.views = new Map(); this.unread = new Set(); }

  async open() {
    const d = await store.info(this.id); if (!d || !isImages(d) || d.deleted) throw Object.assign(new Error('absent'), { code: 'absent' });
    this.doc = d; this.draft = !!d.draft; this.build(); this.film(); this.deckAll(); this.show(this.k0, false); this.tools(); this.pump();
  }
  async close() {
    this.dead = true; clearTimeout(this.sv); for (const v of this.views.values()) URL.revokeObjectURL(v.url); if (this.src) URL.revokeObjectURL(this.src.url);
    await this.saving; if (this.changed && !this.draft && !this.gone) settle(this.doc).catch((e) => console.warn(e)).finally(() => scan('forget').catch(() => {})); else scan('forget').catch(() => {});
  }

  build() {
    this.title = h('button', { type: 'button', class: 'title', 'aria-label': 'Renommer', on: { click: () => this.rename() } }, h('span', {}, this.doc.name));
    const main = this.into ? h('button', { type: 'button', class: 'link strong', on: { click: () => this.give() } }, 'Ajouter') : this.draft ? h('button', { type: 'button', class: 'link strong', on: { click: () => this.save() } }, 'Enregistrer') : btn('', { icon: 'share', aria: 'Partager ou enregistrer', class: 'ib', click: () => this.share() });
    this.deck = h('div', { class: 'deck', tabindex: '-1' }); this.strip = h('div', { class: 'film', role: 'listbox', 'aria-label': 'Pages' }); this.count = h('div', { class: 'count' });
    this.look = segment('Rendu de la page', LOOKS, 'couleur', (v) => this.restyle(v)); this.every = h('button', { type: 'button', class: 'link', on: { click: () => this.styleAll() } }); this.foot = h('footer', { class: 'tools', role: 'toolbar', 'aria-label': 'Outils' });
    this.el = h('section', { class: 'review' }, h('header', { class: 'bar' }, btn('', { icon: 'back', aria: this.into ? 'Retour aux pages' : 'Mes documents', class: 'ib', click: () => this.home(this.doc.folder) }), this.title, main), h('div', { class: 'stage' }, this.deck, this.count), h('div', { class: 'under' }, this.strip, h('div', { class: 'looks' }, this.look, this.every)), this.foot);
    this.root.replaceChildren(this.el); let t = 0;
    this.deck.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => { if (this.jump) return; const i = Math.round(this.deck.scrollLeft / Math.max(1, this.deck.clientWidth)); if (i !== this.k && this.doc.shots[i]) this.show(i, null); }, 70); }, { passive: true });
    this.ro = new ResizeObserver(() => { if (this.deck.isConnected) this.deck.scrollLeft = this.k * this.deck.clientWidth; }); this.ro.observe(this.deck);
    sortable(this.strip, { hold: 260, scroller: null, done: (els) => { const s = this.shot; this.doc.shots = els.map((e) => this.doc.shots.find((x) => x.id === e.dataset.id)); this.k = this.doc.shots.indexOf(s); this.touch(); this.deckAll(); this.film(); this.show(this.k, false); } });
  }
  get shot() { return this.doc.shots[this.k]; }

  // --- pages affichées
  deckAll() {
    this.leaves = new Map([...(this.leaves || new Map())].filter(([id]) => this.doc.shots.some((s) => s.id === id)));
    this.deck.replaceChildren(...this.doc.shots.map((s, i) => { let l = this.leaves.get(s.id); if (!l) { const img = h('img', { alt: '', src: s.thumb, draggable: 'false' }); l = { img, el: h('figure', { class: 'leaf' }, img) }; this.leaves.set(s.id, l); } l.img.alt = `Page ${i + 1}`; return l.el; }));
  }
  film() {
    const n = this.doc.shots.length; this.strip.hidden = n < 2;
    this.strip.replaceChildren(...this.doc.shots.map((s, i) => h('button', { type: 'button', class: 'frame', role: 'option', 'data-sort': '', 'data-id': s.id, 'aria-label': `Page ${i + 1}`, 'aria-selected': String(i === this.k), on: { click: () => { if (!this.strip.dataset.dragged) this.show(this.doc.shots.findIndex((x) => x.id === s.id), true); } } }, h('img', { src: s.thumb, alt: '', draggable: 'false' }), h('span', {}, String(i + 1)))));
  }
  show(k, smooth) {
    this.k = Math.max(0, Math.min(this.doc.shots.length - 1, k)); const s = this.shot; if (!s) return;
    if (smooth !== null) { this.jump = true; this.deck.scrollTo({ left: this.k * this.deck.clientWidth, behavior: smooth ? 'smooth' : 'instant' }); setTimeout(() => { this.jump = false; }, smooth ? 420 : 60); }
    this.look.set(s.filter); this.marks(); this.count.textContent = `${this.k + 1} / ${this.doc.shots.length}`; this.count.hidden = this.doc.shots.length < 2; this.count.classList.add('on'); clearTimeout(this.ct); this.ct = setTimeout(() => this.count.classList.remove('on'), 1400); this.pump();
  }
  marks() {
    for (const [i, e] of Array.from(this.strip.children).entries()) { e.setAttribute('aria-selected', String(i === this.k)); if (i === this.k && !this.strip.hidden) { const a = e.offsetLeft - this.strip.clientWidth / 2 + e.offsetWidth / 2; this.strip.scrollTo({ left: a, behavior: 'smooth' }); } }
    const n = this.doc.shots.length, same = this.doc.shots.every((s) => s.filter === this.shot.filter); this.every.hidden = n < 2 || same; this.every.textContent = `Appliquer aux ${n} pages`;
  }
  /** Calcule les aperçus manquants, la page visible d'abord. */
  async pump() {
    if (this.pumping || this.dead) return; this.pumping = true;
    try {
      for (;;) {
        const s = [0, 1, -1, 2].map((d) => this.doc.shots[this.k + d]).find((x) => x && !this.unread.has(x.id) && (this.views.get(x.id) || {}).of !== sig(x)); if (!s || this.dead) break;
        const of = sig(s), l = this.leaves.get(s.id); if (l) l.el.classList.add('work');
        try {
          const r = await scan('view', await shotArgs(this.doc, s)); if (this.dead) break; const url = URL.createObjectURL(new Blob([r.jpeg], { type: 'image/jpeg' })), old = this.views.get(s.id); this.views.set(s.id, { of, url });
          if (l) { const im = new Image(); im.src = url; await im.decode().catch(() => {}); l.img.src = url; } if (old) setTimeout(() => URL.revokeObjectURL(old.url), 1000);
          if (of === sig(s) && s.thumb !== r.thumb) { s.thumb = r.thumb; const f = Array.from(this.strip.children).find((e) => e.dataset.id === s.id); if (f) f.firstChild.src = r.thumb; this.keep(); }
        } catch (e) { console.error(e); this.unread.add(s.id); if (s === this.shot) toast(explain(e)); } finally { if (l) l.el.classList.remove('work'); }
      }
    } finally { this.pumping = false; }
    this.study();
  }
  /** Reconnaît le texte des pages sans gêner la relecture, la page visible d'abord. Une page couchée ou à l'envers se redresse. */
  async study() {
    if (this.studying || this.dead) return; this.studying = true; const seen = new Set();
    try {
      while (!this.dead && !this.away && !this.pumping) {
        const s = [this.shot, ...this.doc.shots].find((x) => x && !x.plain && !seen.has(sig(x)) && !this.unread.has(x.id)); if (!s) break;
        const was = s.turn; await readShot(this.doc, s); if (this.dead) break; seen.add(sig(s)); if (s.turn !== was) { this.touch(); this.pump(); }
      }
    } finally { this.studying = false; }
  }

  // --- retouches
  touch() { this.changed = true; this.doc.modified = Date.now(); this.keep(); }
  /** Range la fiche du document (les photos, elles, ne changent pas). */
  keep() { this.doc.pages = this.doc.shots.length; if (this.doc.shots[0]) this.doc.thumb = this.doc.shots[0].thumb; clearTimeout(this.sv); this.sv = setTimeout(() => this.flush(), 350); }
  flush() { clearTimeout(this.sv); if (this.gone) return this.saving; const d = structuredClone(this.doc); this.saving = (this.saving || Promise.resolve()).then(() => store.put(d)).catch((e) => { console.error(e); toast(explain(e), { ms: 7000 }); }); return this.saving; }
  restyle(v) { const s = this.shot; s.filter = v; if (this.draft) this.doc.filter = v; this.touch(); this.marks(); this.pump(); }
  styleAll() { const v = this.shot.filter; for (const s of this.doc.shots) s.filter = v; this.touch(); this.marks(); this.pump(); }
  turn() { const s = this.shot; s.turn = (s.turn + 1) % 4; s.turned = true; this.touch(); this.pump(); }
  async crop() {
    const s = this.shot, bytes = await store.bytes(`${this.doc.id}/${s.id}/src`), url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })); const r = await cropPage(s, url, async () => scan('find', await shotArgs(this.doc, s))); URL.revokeObjectURL(url); if (!r || this.dead) return;
    Object.assign(s, { quad: r.quad, bow: r.bow || null, found: r.found, ratio: r.ratio || await scan('ratio', { quad: r.quad, w: s.w, h: s.h, zoom: s.zoom || 1 }) }); if (s.plain && r.found) delete s.plain; this.touch(); this.pump();
  }
  async drop() {
    const s = this.shot, i = this.k, last = this.doc.shots.length === 1;
    if (last) { if (!(await confirmSheet(this.draft ? 'Abandonner ce scan ?' : 'Supprimer ce document ?', this.draft ? 'C\u2019est la seule page prise.' : 'C\u2019est sa seule page. Vous pourrez le retrouver dans « Supprimés récemment ».', this.draft ? 'Abandonner' : 'Supprimer', true))) return; this.gone = true; clearTimeout(this.sv); await this.saving; if (this.draft) await store.remove(this.doc.id); else await store.trash([this.doc.id]); this.home(this.doc.folder); return; }
    this.doc.shots.splice(i, 1); this.touch(); this.deckAll(); this.film(); this.show(Math.min(i, this.doc.shots.length - 1), false);
    toast('Page supprimée', { action: 'Annuler', run: () => { if (this.dead) return; this.doc.shots.splice(i, 0, s); this.touch(); this.deckAll(); this.film(); this.show(i, false); } });
  }
  async add() {
    await this.flush(); this.away = true; const n = this.doc.shots.length, r = await scanPages({ doc: this.doc }); this.away = false; if (this.dead) return; if (!r || !r.added) { this.study(); return; }
    this.changed = true; this.deckAll(); this.film(); this.show(n, false);
  }
  tools() { const t = (l, ic, click, c = '') => btn(l, { icon: ic, class: 'tool ' + c, click: () => Promise.resolve(click()).catch((e) => { console.error(e); toast(explain(e)); }) }); this.foot.replaceChildren(t('Recadrer', 'crop', () => this.crop()), t('Pivoter', 'rotate', () => this.turn()), t('Texte', 'letters', () => this.words()), t('Ajouter', 'plus', () => this.add()), t('Supprimer', 'trash', () => this.drop(), 'del')); }

  /** Texte reconnu, à lire, copier ou partager. */
  words() {
    const d = this.doc; return textSheet(d.name, d.shots.length, async (put, say, stopped) => {
      const texts = []; for (const [i, s] of d.shots.entries()) { if (stopped()) return; const was = s.turn; if (!(await knownText(d, s))) say(steps(i, d.shots.length)); texts.push(await readShot(d, s)); if (s.turn !== was) { this.touch(); this.pump(); } } say(''); await fromReadings(d, texts, put);
    }, this.k);
  }

  // --- enregistrement
  async rename() { const v = await askText('Renommer', { label: 'Nom du document', value: this.doc.name }); if (v && v.trim()) this.setName(v); }
  setName(v) { this.doc.name = cleanName(v); this.title.firstChild.textContent = this.doc.name; this.keep(); }
  async give() { if (this.busy) return; this.busy = true; await this.flush(); toast('Ajout des pages…', { ms: 0 }); try { const b = await imagesToPdf(this.doc, this.doc.name); this.gone = true; await this.saving; await store.remove(this.doc.id); await this.into(b, this.doc.shots.length); } catch (e) { console.error(e); toast(explain(e)); this.gone = false; } finally { this.busy = false; } }

  save() {
    const d = this.doc, n = d.shots.length; let kind = pref.get('scan-format', 'pdf'), folder = d.folder || null;
    return sheet('Enregistrer le scan', (close) => {
      const inp = h('input', { type: 'text', value: d.name, 'aria-label': 'Nom du document', enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' }), say = h('p', { class: 'muted' }), go = h('button', { type: 'button', class: 'big primary' }, h('span', {}, 'Enregistrer')), where = h('span', { class: 'nm2' }, '');
      const tell = () => { say.textContent = kind === 'pdf' ? (n > 1 ? `Un seul fichier de ${n} pages, à corriger ou à annoter ensuite.` : 'Une page, à corriger ou à annoter ensuite.') : n > 1 ? `${n} images, une par page.` : 'Une image, à envoyer ou à garder dans Photos.'; };
      const name = async () => { const f = folder && (await store.info(folder)); if (folder && !f) folder = null; where.textContent = f ? f.name : 'Mes documents'; }; tell(); name();
      const pick = h('button', { type: 'button', class: 'row pickf', on: { click: async () => { const r = await pickFolder('Ranger dans', folder); if (r) { folder = r.folder; name(); } } } }, icon('folder', 22), where, h('span', { class: 'muted' }, 'Changer'));
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      go.addEventListener('click', async () => {
        if (this.busy) return; this.busy = true; go.disabled = true; const step = (i, m) => { go.firstChild.textContent = m > 1 ? `Page ${i + 1} sur ${m}…` : 'Enregistrement…'; }; step(0, n);
        try { const id = await this.store(cleanName(inp.value), kind, folder, step); pref.set('scan-format', kind); close(true); this.home(folder); toast(kind === 'pdf' ? 'Scan enregistré en PDF.' : n > 1 ? 'Scan enregistré en images JPEG.' : 'Scan enregistré en JPEG.', canCopy() ? { action: 'Copier dans Fichiers', run: async () => copyOut([await store.info(id)]), ms: 9000 } : { action: 'Ouvrir', run: () => this.openDoc(id, kind) }); } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); go.disabled = false; go.firstChild.textContent = 'Enregistrer'; } finally { this.busy = false; }
      });
      return [h('label', { class: 'field' }, h('span', {}, 'Nom'), inp), h('div', { class: 'field' }, h('span', {}, 'Format'), segment('Format', [['pdf', 'PDF'], ['jpeg', 'JPEG']], kind, (v) => { kind = v; tell(); }), say), h('div', { class: 'field' }, h('span', {}, 'Dossier'), pick), go];
    }, { cancel: 'Annuler' });
  }
  /** Transforme le scan en document : un PDF, ou des pages JPEG qu'on pourra encore recadrer. */
  async store(name, kind, folder, step) {
    clearTimeout(this.sv); await this.saving; const d = this.doc, now = Date.now(); d.name = name; if (folder) d.folder = folder; else delete d.folder;
    if (kind === 'pdf') {
      const b = await imagesToPdf(d, name, step), doc = { id: store.newId(), name, size: b.length, pages: d.shots.length, created: now, modified: now, thumb: d.shots[0].thumb }; if (folder) doc.folder = folder;
      await store.save(doc, b); this.gone = true; await store.remove(d.id); return doc.id;
    }
    const c = structuredClone(d); delete c.draft; delete c.filter; Object.assign(c, { created: now, modified: now }); await settle(c, step, { text: true }); this.gone = true; return c.id;
  }
  async share() {
    await this.flush(); const d = this.doc;
    await shareSheet(d.name, { jpeg: async (step) => { const l = await settle(d, step); this.changed = false; return l; }, pdf: (step) => imagesToPdf(d, d.name, step) }, { first: 'jpeg', pages: d.shots.length, text: () => this.words(), onName: (n) => { if (n !== d.name) this.setName(n); } });
  }
}
