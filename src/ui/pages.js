// Pages du document : ordre, rotation, suppression, ajout de pages (scan, fichier, autre document).
import { btn, h, icon, paint, plural, sheet, toast } from './dom.js';
import { call } from './engine.js';
import { cleanName, explain, isPdf, pickAny, withPassword } from './files.js';
import { imagesToPdf, importImages, isImages } from './library.js';
import { pickDoc } from './merge.js';
import { Review } from './review.js';
import { scanPages } from './scanner.js';
import { sortable } from './sortable.js';
import * as store from './store.js';

export function pagesSheet(ed) {
  return sheet('Pages', () => {
    const chosen = new Set(); let list = ed.pages.slice(); const cells = new Map();
    const grid = h('div', { class: 'grid', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Pages du document' });
    const bar = h('div', { class: 'tools inline', role: 'toolbar', 'aria-label': 'Actions sur les pages' });
    const hint = h('p', { class: 'muted' });
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) draw(e.target.dataset.key); }, { rootMargin: '300px' });

    const draw = async (key) => {
      const c = cells.get(key); if (!c || c.done === c.rev) return; c.done = c.rev;
      const p = list.find((x) => x.id === key); if (!p) return;
      const im = await call('render', { key, scale: Math.min(320 / p.w, 420 / p.h) }).catch(() => null); if (im) { paint(c.cv, im); c.cv.classList.add('on'); }
    };
    const refresh = () => {
      const gone = new Set(cells.keys());
      list.forEach((p, i) => {
        gone.delete(p.id); let c = cells.get(p.id);
        if (!c) {
          const cv = h('canvas', {}), n = h('span', { class: 'n' });
          c = { cv, n, el: h('button', { type: 'button', class: 'cell', role: 'option', 'data-sort': '', 'data-key': p.id, on: { click: () => { if (grid.dataset.dragged) return; chosen.has(p.id) ? chosen.delete(p.id) : chosen.add(p.id); refresh(); } } }, h('span', { class: 'sheetbox' }, cv), n) };
          cells.set(p.id, c); seen.observe(c.el);
        }
        c.rev = p.rev; c.cv.style.aspectRatio = `${p.w} / ${p.h}`; c.n.textContent = i + 1; c.el.setAttribute('aria-selected', String(chosen.has(p.id))); c.el.setAttribute('aria-label', `Page ${i + 1}`);
        if (grid.children[i] !== c.el) grid.insertBefore(c.el, grid.children[i] || null);
        if (c.done !== undefined && c.done !== c.rev) draw(p.id);
      });
      for (const k of gone) { cells.get(k).el.remove(); cells.delete(k); chosen.delete(k); }
      const n = chosen.size;
      hint.textContent = n ? plural(n, 'page choisie', 'pages choisies') : 'Touchez une page pour la choisir. Appuyez longuement pour la déplacer.';
      const keys = () => list.filter((p) => chosen.has(p.id)).map((p) => p.id);
      bar.replaceChildren(
        btn('Pivoter', { icon: 'rotate', class: 'tool', disabled: !n, click: () => op({ type: 'rotate', keys: keys() }) }),
        btn('Avant', { icon: 'back', class: 'tool', disabled: !n || chosen.has(list[0].id), click: () => shift(-1) }),
        btn('Après', { icon: 'back', class: 'tool flip', disabled: !n || chosen.has(list[list.length - 1].id), click: () => shift(1) }),
        btn('Supprimer', { icon: 'trash', class: 'tool del', disabled: !n || n === list.length, click: () => { const k = keys(); op({ type: 'delete', keys: k }).then(() => toast(k.length > 1 ? 'Pages supprimées' : 'Page supprimée', { action: 'Annuler', run: async () => { take(await call('undo')); } })); } }),
        btn('Ajouter', { icon: 'plus', class: 'tool', click: () => add() }));
    };
    const take = (r) => { if (!r) return; list = r.pages; ed.sync(r); ed.touch(); refresh(); };
    const op = async (o) => { try { take(await call('pages', { op: o })); } catch (e) { toast(explain(e)); } };
    const shift = (d) => {
      const a = list.map((p) => p.id), sel = a.filter((k) => chosen.has(k));
      for (const k of d < 0 ? sel : sel.reverse()) { const i = a.indexOf(k), j = i + d; if (j >= 0 && j < a.length && !chosen.has(a[j])) [a[i], a[j]] = [a[j], a[i]]; }
      op({ type: 'order', keys: a });
    };
    /** Insère un PDF après la dernière page choisie, ou à la fin. */
    const insert = async (name, bytes) => {
      const n0 = list.length, last = list.map((p, i) => (chosen.has(p.id) ? i : -1)).filter((i) => i >= 0).pop(), at = last === undefined ? n0 : last + 1;
      const o = await withPassword(name, (password) => call('insert', { bytes, password, at, title: name })); if (!o) return; if (o.password) ed.plain = true; take(o.r);
      // Les suivantes se rangent après celles-ci.
      if (last !== undefined) { chosen.clear(); chosen.add(list[at + list.length - n0 - 1].id); refresh(); }
    };
    const add = async () => {
      const mine = (await store.list().catch(() => [])).filter((d) => d.id !== ed.id);
      const k = await sheet('Ajouter des pages', (close) => h('div', { class: 'rows' }, ...[['scan', 'scan', 'Scanner un papier'], ['file', 'folder', 'Choisir dans Fichiers ou Photos'], mine.length && ['mine', 'pages', 'Prendre dans Mes documents']].filter(Boolean).map(([v, ic, l]) => h('button', { type: 'button', class: 'row', on: { click: () => close(v) } }, icon(ic, 22), h('span', {}, l))))); if (!k) return; const n0 = list.length;
      try {
        if (k === 'scan') await scanned(insert);
        else if (k === 'mine') { const id = await pickDoc(mine), d = id && mine.find((x) => x.id === id); if (d) await insert(d.name, isImages(d) ? await imagesToPdf(await store.info(d.id)) : new Uint8Array(await store.bytes(d.id))); }
        else for (const f of await pickAny(true)) { if (isPdf(f)) await insert(f.name, new Uint8Array(await f.arrayBuffer())); else { const id = await importImages([f]); try { await insert(cleanName(f.name), await imagesToPdf(await store.info(id))); } finally { await store.remove(id); } } }
      } catch (e) { console.error(e); toast(explain(e), { ms: 7000 }); }
      if (list.length > n0) toast(`${plural(list.length - n0, 'page ajoutée', 'pages ajoutées')}.`);
    };
    refresh();
    const wrap = h('div', { class: 'pagesbox' }, hint, grid, bar);
    sortable(grid, { hold: 280, scroller: grid, done: (els) => op({ type: 'order', keys: els.map((e) => e.dataset.key) }) });
    return wrap;
  }, { cancel: 'Terminé', wide: true });
}

/** Scan, puis relecture par-dessus le document ouvert ; les pages y sont ajoutées à la fin. */
async function scanned(insert) {
  const r = await scanPages(); if (!r) return; if (r.later) { toast('Pages gardées. Retrouvez-les dans « Mes documents ».'); return; }
  await new Promise((resolve, reject) => {
    const box = h('div', { class: 'full' }), dlg = h('dialog', { class: 'over-all', 'aria-label': 'Pages scannées' }, box); let rv = null; const end = async () => { await rv.close(); dlg.close(); dlg.remove(); resolve(); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); end(); }); document.body.append(dlg); dlg.showModal();
    rv = new Review(box, r.doc.id, { home: end, openDoc: () => {}, into: async (bytes) => { try { await insert(r.doc.name, bytes); } finally { await end(); } } }); rv.open().catch((e) => { dlg.remove(); reject(e); });
  });
}
