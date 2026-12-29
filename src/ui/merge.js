// Fusion : plusieurs PDF, dans l'ordre choisi, réunis en un seul document.
import { btn, h, icon, plural, sheet, toast, fmtSize, when } from './dom.js';
import { call } from './engine.js';
import { addDoc, cleanName, explain, pickPdf, thumbUrl, withPassword } from './files.js';
import { sortable } from './sortable.js';
import * as store from './store.js';

export class Merge {
  constructor(root, { home, open }) { this.root = root; this.home = home; this.openDoc = open; this.items = []; this.n = 0; }

  open() {
    this.list = h('div', { class: 'mlist', role: 'list' });
    this.name = h('input', { type: 'text', 'aria-label': 'Nom du PDF fusionné', value: 'Fusion du ' + new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }), enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' });
    this.name.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.name.blur(); });
    this.go = h('button', { type: 'button', class: 'big primary', on: { click: () => this.run() } });
    this.hint = h('p', { class: 'lead' });
    this.scroll = h('div', { class: 'scroll' }, this.hint, this.list,
      h('div', { class: 'adders' }, h('button', { type: 'button', class: 'big', on: { click: () => this.pick() } }, icon('plus'), h('span', {}, 'Ajouter depuis Fichiers')), this.lib = h('button', { type: 'button', class: 'big', hidden: true, on: { click: () => this.fromLibrary() } }, icon('folder'), h('span', {}, 'Ajouter depuis Mes documents'))),
      this.field = h('label', { class: 'field' }, h('span', {}, 'Nom du PDF fusionné'), this.name));
    this.root.replaceChildren(h('section', { class: 'merge' }, h('header', { class: 'bar' }, btn('', { icon: 'back', aria: 'Mes documents', class: 'ib', click: () => this.home() }), h('h1', { class: 'title' }, 'Fusionner des PDF')), this.scroll, h('footer', { class: 'foot' }, this.go)));
    sortable(this.list, { handle: '.grip', scroller: this.scroll, done: (els) => { this.items = els.map((e) => this.items.find((i) => i.k === +e.dataset.k)); this.draw(); } });
    store.list().then((l) => { this.docs = l; this.lib.hidden = !l.length; }).catch(() => {});
    this.draw();
  }
  close() { this.dead = true; this.items = []; }

  draw() {
    const n = this.items.length, pages = this.items.reduce((s, i) => s + i.pages, 0);
    this.hint.textContent = n > 1 ? 'Le PDF final suivra cet ordre. Faites glisser la poignée pour le changer.' : 'Choisissez au moins deux PDF à réunir en un seul document.';
    this.list.replaceChildren(...this.items.map((it, i) => h('div', { class: 'mitem', role: 'listitem', 'data-sort': '', 'data-k': it.k },
      h('span', { class: 'grip', 'aria-hidden': 'true' }, icon('grip')), h('img', { src: it.thumb, alt: '', draggable: 'false' }),
      h('div', { class: 'tx' }, h('strong', {}, it.name), h('span', { class: 'muted' }, `${plural(it.pages, 'page')}, ${fmtSize(it.size)}`)),
      h('div', { class: 'mv' }, h('button', { type: 'button', class: 'ib sm', 'aria-label': `Monter ${it.name}`, disabled: !i, on: { click: () => this.move(i, -1) } }, icon('down', 20)), h('button', { type: 'button', class: 'ib sm', 'aria-label': `Descendre ${it.name}`, disabled: i === n - 1, on: { click: () => this.move(i, 1) } }, icon('down', 20))),
      h('button', { type: 'button', class: 'ib sm', 'aria-label': `Retirer ${it.name}`, on: { click: () => { this.items.splice(i, 1); this.draw(); } } }, icon('close', 20)))));
    this.field.hidden = n < 2; this.go.disabled = n < 2;
    this.go.replaceChildren(icon('merge'), h('span', {}, n < 2 ? 'Fusionner' : `Fusionner ${n} PDF (${plural(pages, 'page')})`));
  }
  move(i, d) { const j = i + d; if (j < 0 || j >= this.items.length) return; [this.items[i], this.items[j]] = [this.items[j], this.items[i]]; this.draw(); }

  async add(name, bytes) {
    const o = await withPassword(name, async (password) => { const r = await call('peek', { bytes, password, width: 160 }); if (!r.canMerge) throw Object.assign(new Error(), { code: 'protege' }); return r; }); if (!o || this.dead) return;
    this.items.push({ k: ++this.n, name: cleanName(name), bytes, password: o.password, pages: o.r.pages, size: bytes.length, thumb: thumbUrl(o.r.thumb) }); this.draw();
  }
  async pick() {
    for (const f of await pickPdf(true)) { try { await this.add(f.name, new Uint8Array(await f.arrayBuffer())); } catch (e) { toast(`${f.name}\u00a0: ${explain(e)}`); } }
  }
  async fromLibrary() {
    const id = await sheet('Mes documents', (close) => h('div', { class: 'rows' }, ...this.docs.map((d) => h('button', { type: 'button', class: 'row doc', on: { click: () => close(d.id) } }, h('img', { src: d.thumb, alt: '' }), h('span', { class: 'tx' }, h('strong', {}, d.name), h('span', { class: 'muted' }, `${plural(d.pages, 'page')}, modifié ${when(d.modified)}`))))));
    const d = id && this.docs.find((x) => x.id === id); if (!d) return;
    try { await this.add(d.name, new Uint8Array(await store.bytes(d.id))); } catch (e) { toast(explain(e)); }
  }

  async run() {
    if (this.items.length < 2 || this.busy) return;
    this.busy = true; this.go.disabled = true; this.go.lastChild.textContent = 'Fusion en cours…';
    try {
      const r = await call('merge', { files: this.items.map((i) => ({ name: i.name, bytes: i.bytes, password: i.password })) });
      const id = await addDoc(this.name.value || 'Fusion', r.bytes, r.pages, this.items.some((i) => i.password)); this.items = []; this.openDoc(id); toast(`${plural(r.pages, 'page')} réunies dans un seul PDF.`);
    } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); this.draw(); } finally { this.busy = false; }
  }
}
