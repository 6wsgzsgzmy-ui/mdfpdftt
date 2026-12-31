// Mes documents : scanner, ouvrir, ranger, chercher (dans les noms et dans le texte), trier, partager, copier dans Fichiers, jeter et retrouver.
import { askText, btn, confirmSheet, fmtSize, h, hideToast, icon, placeToast, plural, sheet, toast, when } from './dom.js';
import { cleanName, explain, importFile, isPdf, pickAny, shareMany, shareSheet } from './files.js';
import { about, convert, imagesToPdf, importImages, isImages, newFolder, pdfToImages, pickFolder, settle } from './library.js';
import { FOLDER, canCopy, checkFolder, copyOut, folderSheet, isCopied } from './backup.js';
import { readMany, showText, stampOf, wordsIn } from './reading.js';
import { pref, scanPages } from './scanner.js';
import { fold, foldAll, passage, plain, wordsOf } from './search.js';
import * as store from './store.js';

const SORTS = [['date', 'Plus récents', (a, b) => b.modified - a.modified], ['nom', 'Nom', (a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })], ['taille', 'Taille', (a, b) => b.size - a.size]];

export class Home {
  /** `view` : { folder } pour un dossier, { trash: true } pour les documents supprimés, {} pour l'accueil. */
  constructor(root, { view = {}, go, open, review, merge, status }) { this.root = root; this.view = view; this.go = go; this.openDoc = open; this.review = review; this.merge = merge; this.status = status; this.query = ''; this.chosen = null; this.texts = new Map(); }

  async open() {
    this.sort = pref.get('tri', 'date'); this.tiles = pref.get('vue', 'liste') === 'grille'; await this.load(); if (this.dead) return;
    if (this.view.folder && !this.folder) throw Object.assign(new Error('absent'), { code: 'absent' });
    this.build();
  }
  close() { this.dead = true; }
  async load() { this.data = await store.all().catch((e) => { console.error(e); toast('Vos documents ne peuvent pas être lus pour le moment. Fermez l\u2019app, puis rouvrez-la.', { ms: 9000 }); return { docs: [], folders: [], trash: [], drafts: [] }; }); this.folder = this.view.folder ? this.data.folders.find((f) => f.id === this.view.folder) : null; }
  /** Relit les documents et redessine sans perdre la recherche ni le défilement. */
  async refresh() { const y = this.scroll ? this.scroll.scrollTop : 0, was = this.empty; await this.load(); if (this.dead) return; if (this.view.folder && !this.folder) { this.go(''); return; } if (was || this.blank()) this.build(); else { this.draw(); if (this.used) this.space(); if (this.query.trim()) this.learn(); } if (this.scroll) this.scroll.scrollTop = y; }
  blank() { const d = this.data; return !this.view.folder && !this.view.trash && !d.docs.length && !d.folders.length && !d.trash.length && !d.drafts.length; }

  build() {
    this.empty = this.blank(); this.note = h('div', { class: 'state', role: 'status' }); if (this.empty) { this.welcome(); return; }
    const head = this.view.trash ? 'Supprimés récemment' : this.folder ? this.folder.name : 'Mes documents', inside = this.view.trash || this.folder;
    this.h1 = h('h1', {}, head); this.search = h('input', { type: 'search', placeholder: this.folder ? 'Chercher dans ce dossier' : 'Chercher un document', 'aria-label': 'Chercher un document', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
    this.search.addEventListener('input', () => { this.query = this.search.value; this.draw(); if (this.query.trim()) this.learn(); }); this.search.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.search.blur(); });
    this.tidy = h('div', { class: 'tidy' }); this.top = h('div', { class: 'topline' }); this.list = h('div', { class: 'content' }); this.foot = h('footer', { class: 'foot' });
    this.scroll = h('div', { class: 'scroll' }, this.top, this.h1, this.view.trash ? h('p', { class: 'muted' }, 'Ils sont effacés pour de bon au bout de 30 jours.') : h('label', { class: 'find' }, icon('search', 20), this.search), this.list, !inside && this.note, !inside && (this.used = h('p', { class: 'state muted', hidden: true })), !inside && h('p', { class: 'state' }, h('a', { class: 'muted', href: 'licences.html' }, 'Composants libres et licences')));
    this.root.replaceChildren(h('section', { class: 'home' }, this.scroll, this.foot)); if (!inside) { this.status(this.note); this.space(); } this.hold(); this.draw();
  }
  /** Place prise sur l'appareil, app comprise. */
  async space() { const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null; if (e && e.usage && !this.dead) { const n = this.data.docs.length; this.used.textContent = `${n ? plural(n, 'document') + ', ' : ''}${fmtSize(e.usage)} utilisés sur cet appareil`; this.used.hidden = false; } }
  welcome() {
    const big = (cls, ic, l, f) => h('button', { type: 'button', class: 'big ' + cls, on: { click: f } }, icon(ic), h('span', {}, l));
    this.root.replaceChildren(h('section', { class: 'home empty' }, h('div', { class: 'scroll' }, this.hero(), h('div', { class: 'acts' }, big('primary', 'scan', 'Scanner un document', () => this.scan()), big('', 'folder', 'Ouvrir un PDF ou une image', () => this.pick()), big('', 'merge', 'Fusionner des PDF', () => this.merge([]))), h('button', { type: 'button', class: 'link', on: { click: () => this.sample() } }, 'Essayer avec un document d\u2019exemple'), canCopy() && h('button', { type: 'button', class: 'link', on: { click: () => checkFolder() } }, 'Récupérer mes documents depuis Fichiers'), this.note)));
    this.status(this.note); this.note.after(h('p', { class: 'state' }, h('a', { class: 'muted', href: 'licences.html' }, 'Composants libres et licences')));
  }
  /** L'accroche se modifie vraiment : c'est le geste de l'app, à essayer tout de suite. */
  hero() {
    const say = h('p', {}, 'Ouvrez un PDF ou scannez un papier\u00a0: corrigez les textes, remplacez les images, rangez le tout. Tout se passe sur cet appareil, même sans internet.');
    const t = h('h1', { contenteditable: 'plaintext-only', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'done' }, 'Touchez un texte, changez-le.');
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
    t.addEventListener('input', () => { say.textContent = 'Voilà\u00a0: c\u2019est le même geste dans vos PDF. Ouvrez-en un pour continuer.'; });
    return h('div', { class: 'hero' }, t, say);
  }

  // --- contenu
  items() {
    const words = wordsOf(this.query), known = new Set(this.data.folders.map((f) => f.id)), by = SORTS.find((s) => s[0] === this.sort) || SORTS[0];
    if (this.view.trash) return { folders: [], docs: this.data.trash };
    const docs = this.data.docs.filter((d) => (this.folder ? d.folder === this.folder.id : words.length ? true : !d.folder || !known.has(d.folder))).sort(by[2]); this.spots = new Map();
    if (!words.length) return { folders: this.folder ? [] : this.data.folders, docs };
    // D'abord les noms qui correspondent, puis les documents dont le texte contient les mots
    const has = (n) => { const t = fold(n).flat; return (w) => t.includes(w); }, hit = (n) => words.every(has(n)), inside = (d) => { const t = this.texts.get(d.id), named = has(d.name); return !!t && words.every((w) => t.flat.includes(w) || named(w)); };
    const named = docs.filter((d) => hit(d.name)), found = docs.filter((d) => !named.includes(d) && inside(d)); for (const d of found) this.spots.set(d.id, passage(this.texts.get(d.id).pages, words));
    return { folders: this.folder ? [] : this.data.folders.filter((f) => hit(f.name)), docs: [...named, ...found], words, unread: docs.filter((d) => { const t = this.texts.get(d.id); return t && t.bare >= Math.max(1, t.pages.length / 2) && !d.read; }) };
  }
  /** Relit le texte des documents dès la première recherche ; la liste se complète au fur et à mesure. */
  async learn() {
    if (this.learning) return; this.learning = true; let last = performance.now();
    for (const d of this.data.docs) {
      if (this.dead) return; const had = this.texts.get(d.id); if (had && had.of === stampOf(d)) continue; let t = { pages: [], bare: 0 };
      try { t = await wordsIn(d); } catch (e) { console.warn(e); } this.texts.set(d.id, { pages: t.pages, bare: t.bare, of: stampOf(d), flat: foldAll(t.pages).map((f) => f.flat).join(' ') });
      if (performance.now() - last > 300) { last = performance.now(); if (this.query.trim()) this.draw(); }
    }
    this.learning = false; if (!this.dead && this.query.trim()) this.draw();
  }
  draw() {
    const { folders, docs, words = [], unread = [] } = this.items(), sel = this.chosen, d = this.data; this.shown = docs; if (sel) for (const id of [...sel]) if (!docs.some((x) => x.id === id)) sel.delete(id);
    const link = (l, f, cls = 'link') => h('button', { type: 'button', class: cls, on: { click: f } }, l), all = docs.length && sel && sel.size === docs.length;
    if (sel) this.top.replaceChildren(link(all ? 'Aucun' : 'Tout choisir', () => { this.chosen = new Set(all ? [] : docs.map((x) => x.id)); this.draw(); }), h('span', { class: 'gap' }), link('Terminé', () => this.select(false), 'link strong'));
    else this.top.replaceChildren(...(this.folder || this.view.trash ? [h('button', { type: 'button', class: 'link backl', on: { click: () => this.go('') } }, icon('back', 22), h('span', {}, 'Mes documents'))] : []), h('span', { class: 'gap' }), ...(this.view.trash ? [] : [docs.length > 0 && link('Sélectionner', () => this.select(true)), this.folder ? btn('', { icon: 'more', aria: 'Actions sur ce dossier', class: 'ib', click: () => this.folderMenu() }) : btn('', { icon: 'newfolder', aria: 'Nouveau dossier', class: 'ib', click: async () => { if (await newFolder()) this.refresh(); } })].filter(Boolean)));
    if (sel) this.h1.textContent = sel.size ? plural(sel.size, 'document choisi', 'documents choisis') : 'Touchez les documents'; else this.h1.textContent = this.view.trash ? 'Supprimés récemment' : this.folder ? this.folder.name : 'Mes documents';
    const kids = [];
    if (!this.folder && !this.view.trash && !sel && !words.length) for (const x of d.drafts) kids.push(this.draftRow(x));
    const late = canCopy() ? d.docs.filter((x) => !isCopied(x)) : [], root = !this.folder && !this.view.trash && !sel && !words.length;
    if (root && late.length) kids.push(h('div', { class: 'vault' }, icon('tofiles'), h('span', { class: 'tx' }, h('strong', {}, plural(late.length, 'document à copier', 'documents à copier')), h('span', { class: 'muted' }, `dans le dossier ${FOLDER}`)), h('button', { type: 'button', class: 'go', on: { click: () => copyOut(late) } }, 'Copier')));
    if (folders.length && !sel) kids.push(h('div', { class: 'folders' }, ...folders.map((f) => { const n = d.docs.filter((x) => x.folder === f.id).length; return h('button', { type: 'button', class: 'folder', on: { click: () => this.go('#dossier/' + f.id) } }, icon('folder', 26), h('span', { class: 'tx' }, h('strong', {}, f.name), h('span', { class: 'muted' }, n ? plural(n, 'document') : 'Vide'))); })));
    if (docs.length && !this.view.trash) {
      const by = h('select', { 'aria-label': 'Trier les documents', on: { change: () => { this.sort = by.value; pref.set('tri', this.sort); this.draw(); } } }, ...SORTS.map(([k, l]) => h('option', { value: k, selected: k === this.sort }, l)));
      this.tidy.replaceChildren(h('label', { class: 'sortby' }, icon('sort', 20), by), h('span', { class: 'gap' }), btn('', { icon: this.tiles ? 'list' : 'grid', aria: this.tiles ? 'Afficher en liste' : 'Afficher en vignettes', class: 'ib', click: () => { this.tiles = !this.tiles; pref.set('vue', this.tiles ? 'grille' : 'liste'); this.draw(); } })); kids.push(this.tidy);
    }
    if (docs.length) kids.push(h('ul', { class: this.tiles && !this.view.trash ? 'docs tiles' : 'docs' }, ...docs.map((x) => this.row(x, words.length > 0))));
    else if (words.length && !folders.length) kids.push(h('p', { class: 'none', role: 'status' }, this.learning ? 'Recherche dans le texte des documents…' : `Aucun document ne contient « ${this.query.trim()} ».`));
    else if (this.view.trash) kids.push(h('p', { class: 'none' }, 'Rien à récupérer ici.'));
    else if (this.folder && !words.length) kids.push(h('p', { class: 'none' }, 'Ce dossier est vide. Scannez ou ouvrez un document ici, ou déplacez-en un depuis « Mes documents ».'));
    if (words.length && unread.length && !this.learning) kids.push(h('button', { type: 'button', class: 'binrow', on: { click: async () => { const n = await readMany(unread); if (n) { this.texts.clear(); await this.refresh(); } } } }, icon('letters', 22), h('span', { class: 'nm2 two' }, `${plural(unread.length, 'scan n\u2019a pas encore été lu', 'scans n\u2019ont pas encore été lus')}`), h('span', { class: 'go' }, 'Reconnaître')));
    if (root && canCopy() && d.docs.length) kids.push(h('button', { type: 'button', class: 'binrow', on: { click: () => folderSheet(late) } }, icon('tofiles', 22), h('span', { class: 'nm2' }, 'Dossier dans Fichiers'), h('span', { class: 'muted' }, late.length ? `${late.length} à copier` : 'à jour'), h('span', { class: 'chev' }, icon('back', 18))));
    if (!this.folder && !this.view.trash && !words.length && !sel && d.trash.length) kids.push(h('button', { type: 'button', class: 'binrow', on: { click: () => this.go('#corbeille') } }, icon('trash', 22), h('span', { class: 'nm2' }, 'Supprimés récemment'), h('span', { class: 'muted' }, String(d.trash.length)), h('span', { class: 'chev' }, icon('back', 18))));
    this.list.replaceChildren(...kids); this.root.firstChild.classList.toggle('choosing', !!sel); this.bar(); placeToast();
  }
  draftRow(d) {
    return h('div', { class: 'draft' }, h('button', { type: 'button', class: 'doc', on: { click: () => this.review(d.id, true) } }, h('span', { class: 'th' }, d.thumb && h('img', { src: d.thumb, alt: '' })), h('span', { class: 'tx' }, h('strong', {}, 'Scan à enregistrer'), h('span', { class: 'muted' }, `${plural(d.shots.length, 'page')}, ${when(d.modified)}`)), h('span', { class: 'go' }, 'Reprendre')),
      btn('', { icon: 'close', aria: 'Abandonner ce scan', class: 'ib sm', click: async () => { if (await confirmSheet('Abandonner ce scan ?', `${plural(d.shots.length, 'page prise sera effacée', 'pages prises seront effacées')}. Pour les garder, touchez « Reprendre », puis « Enregistrer ».`, 'Abandonner', true)) { await store.remove(d.id); this.refresh(); } } }));
  }
  row(d, where) {
    const sel = this.chosen, on = sel && sel.has(d.id), f = where && d.folder && this.data.folders.find((x) => x.id === d.folder), spot = where && this.spots.get(d.id), info = this.view.trash ? `encore ${plural(store.daysLeft(d), 'jour')}` : this.sort === 'taille' ? fmtSize(d.size) : `${when(d.modified)}`;
    const main = h('button', { type: 'button', class: 'doc', 'data-id': d.id, ...(sel ? { role: 'checkbox', 'aria-checked': String(!!on) } : {}), on: { click: () => this.tap(d) } }, sel && h('span', { class: 'tick' }, on && icon('check', 18)), h('span', { class: 'th' }, h('img', { src: d.thumb, alt: '', loading: 'lazy', draggable: 'false' })), h('span', { class: 'tx' }, h('strong', {}, d.name), h('span', { class: 'muted' }, `${about(d)}, ${info}${f ? `, dans ${f.name}` : ''}`), spot && h('span', { class: 'bit' }, d.pages > 1 && h('b', {}, `Page ${spot.page + 1} `), spot.before, spot.hit && h('mark', {}, spot.hit), spot.after)));
    return h('li', { class: on ? 'on' : null }, main, !sel && btn('', { icon: 'more', aria: `Actions pour ${d.name}`, class: 'ib', click: () => (this.view.trash ? this.lost(d) : this.menu(d)) }));
  }
  bar() {
    const sel = this.chosen, n = sel ? sel.size : 0, t = (l, ic, f, c = '') => btn(l, { icon: ic, class: 'tool ' + c, disabled: !n, click: f }), act = (l, ic, f, c = '') => h('button', { type: 'button', class: 'act ' + c, on: { click: f } }, icon(ic), h('span', {}, l));
    this.foot.className = sel ? 'tools' : 'foot'; this.foot.hidden = !!this.view.trash && !this.data.trash.length;
    if (this.view.trash) this.foot.replaceChildren(h('button', { type: 'button', class: 'big', on: { click: () => this.purge() } }, icon('trash'), h('span', {}, 'Tout effacer définitivement')));
    else if (sel) this.foot.replaceChildren(t('Partager', 'share', () => this.shareAll()), t('Déplacer', 'move', () => this.moveAll([...sel])), t('Fusionner', 'merge', () => this.merge(this.shown.filter((d) => sel.has(d.id)).map((d) => d.id), this.here)), t('Supprimer', 'trash', () => this.bin([...sel]), 'del'));
    else this.foot.replaceChildren(h('div', { class: 'trio' }, act('Scanner', 'scan', () => this.scan(), 'pri'), act('Ouvrir', 'folder', () => this.pick()), act('Fusionner', 'merge', () => this.merge([], this.here))));
  }

  // --- choix de plusieurs documents
  select(on, id) { this.chosen = on ? new Set(id ? [id] : []) : null; this.draw(); }
  tap(d) { if (this.pressed) { this.pressed = false; return; } if (this.chosen) { if (this.chosen.has(d.id)) this.chosen.delete(d.id); else this.chosen.add(d.id); const y = this.scroll.scrollTop; this.draw(); this.scroll.scrollTop = y; const b = this.list.querySelector(`[data-id="${d.id}"]`); if (b) b.focus({ preventScroll: true }); return; } if (this.view.trash) { this.lost(d); return; } this.launch(d); }
  launch(d) { const spot = this.query.trim() && this.spots.get(d.id), to = spot ? { page: spot.page, words: wordsOf(this.query) } : null; if (isImages(d)) this.review(d.id, false, to); else this.openDoc(d.id, '', to); }
  /** Appui long sur un document : on passe à la sélection. */
  hold() {
    let t = 0, x = 0, y = 0; const off = () => clearTimeout(t);
    this.list.addEventListener('pointerdown', (e) => { const b = e.target.closest('.docs .doc'); if (!b || e.button || this.chosen || this.view.trash) return; x = e.clientX; y = e.clientY; off(); t = setTimeout(() => { this.pressed = true; setTimeout(() => { this.pressed = false; }, 700); if (navigator.vibrate) navigator.vibrate(8); this.select(true, b.dataset.id); }, 480); });
    this.list.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 9) off(); }); for (const n of ['pointerup', 'pointercancel']) this.list.addEventListener(n, off); this.scroll.addEventListener('scroll', off, { passive: true });
    this.list.addEventListener('contextmenu', (e) => { if (e.target.closest('.docs .doc')) e.preventDefault(); });
  }

  // --- actions
  async menu(d) {
    const im = isImages(d), a = await sheet(d.name, (close) => h('div', { class: 'rows' }, ...[['share', 'share', 'Partager ou enregistrer'], canCopy() && ['files', 'tofiles', isCopied(d) ? 'Copier de nouveau dans Fichiers' : 'Copier dans Fichiers'], ['words', 'letters', 'Voir et copier le texte'], ['name', 'edit', 'Renommer'], ['move', 'move', 'Déplacer'], ['copy', 'pages', 'Dupliquer'], ['conv', 'swap', im ? 'Convertir en PDF' : 'Convertir en images JPEG'], ['del', 'trash', 'Supprimer']].filter(Boolean).map(([k, ic, l]) => h('button', { type: 'button', class: 'row' + (k === 'del' ? ' del' : ''), on: { click: () => close(k) } }, icon(ic, 22), h('span', {}, l))))); if (!a) return;
    try {
      if (a === 'share') await this.share(d);
      else if (a === 'files') { copyOut([d]); return; }
      else if (a === 'words') await this.words(d);
      else if (a === 'name') { const v = await askText('Renommer', { label: 'Nom du document', value: d.name }); if (v && v.trim()) await store.patch([d.id], (x) => { x.name = cleanName(v); }); }
      else if (a === 'move') { await this.moveAll([d.id], d.folder); return; }
      else if (a === 'copy') { const now = Date.now(); await store.copy(await store.info(d.id), { name: d.name + ' (copie)', created: now, modified: now }); }
      else if (a === 'conv') { toast(im ? 'Création du PDF…' : 'Création des images…', { ms: 0 }); const id = await convert(d, (i, n) => { if (n > 1) toast(`Page ${i + 1} sur ${n}…`, { ms: 0 }); }); if (id) toast(im ? 'PDF créé à côté des images.' : 'Images créées à côté du PDF.', { action: 'Ouvrir', run: () => (im ? this.openDoc(id) : this.review(id, false)) }); }
      else { await this.bin([d.id]); return; }
    } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); }
    if (!this.dead) this.refresh();
  }
  async words(d) { if (await showText(await store.info(d.id)) && !this.dead) this.refresh(); }
  share(d) {
    const im = isImages(d), bytes = async () => new Uint8Array(await store.bytes(d.id)), named = async (n) => { if (n !== d.name) { d.name = n; await store.patch([d.id], (x) => { x.name = n; }); } };
    return shareSheet(d.name, im ? { jpeg: async (s) => settle(await store.info(d.id), s), pdf: async (s) => imagesToPdf(await store.info(d.id), d.name, s) } : { pdf: bytes, jpeg: async (s) => pdfToImages(d.name, await bytes(), s) }, { first: im ? 'jpeg' : 'pdf', pages: d.pages, text: () => this.words(d), onName: named });
  }
  shareAll() {
    const list = this.shown.filter((d) => this.chosen.has(d.id)); if (list.length === 1) { this.share(list[0]).then(() => this.refresh()); return; }
    shareMany(`Partager ${plural(list.length, 'document')}`, async (say) => {
      const out = [], seen = new Set(), name = (n, x) => { let v = n + x, i = 2; while (seen.has(plain(v))) v = `${n} (${i++})${x}`; seen.add(plain(v)); return v; };
      for (const [i, d] of list.entries()) { say(`Préparation du document ${i + 1} sur ${list.length}…`); if (isImages(d)) { const l = await settle(await store.info(d.id)); l.forEach((f, k) => out.push(new File([f.bytes], name(l.length > 1 ? `${d.name} - page ${k + 1}` : d.name, '.jpg'), { type: 'image/jpeg' }))); } else out.push(new File([await store.bytes(d.id)], name(d.name, '.pdf'), { type: 'application/pdf' })); } return out;
    }).then((ok) => { if (ok) this.select(false); });
  }
  async moveAll(ids, now = this.folder ? this.folder.id : null) {
    const r = await pickFolder(ids.length > 1 ? `Déplacer ${ids.length} documents` : 'Déplacer dans', now); if (!r) return; if ((r.folder || null) === (now || null)) { this.refresh(); return; } await store.move(ids, r.folder); const f = r.folder && (await store.info(r.folder)); this.chosen = null; await this.refresh();
    toast(ids.length > 1 ? `${ids.length} documents déplacés dans « ${f ? f.name : 'Mes documents'} ».` : `Déplacé dans « ${f ? f.name : 'Mes documents'} ».`);
  }
  async bin(ids) { await store.trash(ids); this.chosen = null; await this.refresh(); toast(ids.length > 1 ? `${ids.length} documents supprimés` : 'Document supprimé', { action: 'Annuler', run: async () => { await store.restore(ids); if (!this.dead) this.refresh(); }, ms: 6000 }); }
  async lost(d) {
    const a = await sheet(d.name, (close) => h('div', { class: 'rows' }, h('button', { type: 'button', class: 'row', on: { click: () => close('back') } }, icon('restore', 22), h('span', {}, 'Récupérer')), h('button', { type: 'button', class: 'row del', on: { click: () => close('del') } }, icon('trash', 22), h('span', {}, 'Effacer définitivement')))); if (!a) return;
    if (a === 'back') { await store.restore([d.id]); toast('Document récupéré.'); } else if (await confirmSheet('Effacer définitivement ?', `« ${d.name} » ne pourra plus être récupéré.`, 'Effacer', true)) await store.remove(d.id); this.refresh();
  }
  async purge() { const n = this.data.trash.length; if (await confirmSheet('Tout effacer ?', `${plural(n, 'document ne pourra plus être récupéré', 'documents ne pourront plus être récupérés')}.`, 'Tout effacer', true)) { await store.remove(...this.data.trash.map((d) => d.id)); this.refresh(); } }
  async folderMenu() {
    const f = this.folder, a = await sheet(f.name, (close) => h('div', { class: 'rows' }, h('button', { type: 'button', class: 'row', on: { click: () => close('name') } }, icon('edit', 22), h('span', {}, 'Renommer le dossier')), h('button', { type: 'button', class: 'row del', on: { click: () => close('del') } }, icon('trash', 22), h('span', {}, 'Supprimer le dossier')))); if (!a) return;
    if (a === 'name') { const v = await askText('Renommer le dossier', { label: 'Nom du dossier', value: f.name }); if (v && v.trim()) await store.patch([f.id], (x) => { x.name = v.trim().slice(0, 80); }); this.refresh(); return; }
    const n = this.data.docs.filter((d) => d.folder === f.id).length; if (n && !(await confirmSheet('Supprimer ce dossier ?', `Ses ${n > 1 ? n + ' documents ne sont pas effacés\u00a0: ils retournent' : 'documents ne sont pas effacés\u00a0: ils retournent'} dans « Mes documents ».`, 'Supprimer le dossier', true))) return; await store.dropFolder(f.id); this.go('');
  }

  // --- ajouter
  get here() { return this.folder ? this.folder.id : null; }
  async scan() { const r = await scanPages({ folder: this.here }); if (!r) return; if (r.later) { dispatchEvent(new Event('documents')); toast(`${plural(r.doc.shots.length, 'page gardée', 'pages gardées')}. Touchez « Reprendre » pour terminer.`); return; } this.review(r.doc.id, true); }
  async pick() { const f = await pickAny(true); if (f.length) this.take(f); }
  /** Un seul fichier s'ouvre aussitôt ; plusieurs rejoignent la liste. */
  async take(files) {
    const pdf = files.filter(isPdf), im = files.filter((f) => !pdf.includes(f)); let last = null, n = 0;
    if (files.length > 1 || im.length) toast('Ajout en cours…', { ms: 0 });
    for (const f of pdf) { try { const r = await importFile(f, this.here); if (r) { last = () => this.openDoc(r.id, r.password); n++; } } catch (e) { console.error(e); toast(files.length > 1 ? `${f.name}\u00a0: ${explain(e)}` : explain(e), { ms: 7000 }); } }
    if (im.length) { try { const id = await importImages(im, this.here); last = () => this.review(id, false); n++; } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); } }
    if (!n) { if (!this.dead) this.refresh(); return; } if (n === 1 && (files.length === 1 || !pdf.length)) { hideToast(); last(); return; } toast(`${plural(n, 'document ajouté', 'documents ajoutés')}.`); if (!this.dead) this.refresh();
  }
  async sample() {
    try { const r = await fetch('exemple.pdf'); if (!r.ok) throw new Error('exemple'); this.take([new File([await r.arrayBuffer()], 'Document d\u2019exemple.pdf', { type: 'application/pdf' })]); } catch (e) { toast('L\u2019exemple n\u2019est pas encore disponible hors ligne. Réessayez avec internet.'); }
  }
}
