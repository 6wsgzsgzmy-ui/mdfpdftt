// Pages du document : ordre, rotation, suppression, ajout d'un autre PDF.
import { btn, h, paint, plural, sheet, toast } from './dom.js';
import { call } from './engine.js';
import { explain, pickPdf, withPassword } from './files.js';
import { sortable } from './sortable.js';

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
        btn('Ajouter un PDF', { icon: 'plus', class: 'tool', click: () => add() }));
    };
    const take = (r) => { if (!r) return; list = r.pages; ed.sync(r); ed.touch(); refresh(); };
    const op = async (o) => { try { take(await call('pages', { op: o })); } catch (e) { toast(explain(e)); } };
    const shift = (d) => {
      const a = list.map((p) => p.id), sel = a.filter((k) => chosen.has(k));
      for (const k of d < 0 ? sel : sel.reverse()) { const i = a.indexOf(k), j = i + d; if (j >= 0 && j < a.length && !chosen.has(a[j])) [a[i], a[j]] = [a[j], a[i]]; }
      op({ type: 'order', keys: a });
    };
    const add = async () => {
      const files = await pickPdf(true); let at = list.length;
      const last = list.map((p, i) => (chosen.has(p.id) ? i : -1)).filter((i) => i >= 0).pop(); if (last !== undefined) at = last + 1;
      for (const f of files) {
        const bytes = new Uint8Array(await f.arrayBuffer()), n0 = list.length;
        try { const o = await withPassword(f.name, (password) => call('insert', { bytes, password, at, title: f.name })); if (!o) continue; if (o.password) ed.plain = true; take(o.r); at += list.length - n0; } catch (e) { toast(explain(e)); }
      }
      if (at > 0 && files.length) toast(`Document de ${plural(list.length, 'page')}.`);
    };
    refresh();
    const wrap = h('div', { class: 'pagesbox' }, hint, grid, bar);
    sortable(grid, { hold: 280, scroller: grid, done: (els) => op({ type: 'order', keys: els.map((e) => e.dataset.key) }) });
    return wrap;
  }, { cancel: 'Terminé', wide: true });
}
