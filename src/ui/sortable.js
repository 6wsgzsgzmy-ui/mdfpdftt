// Réorganisation au doigt : par une poignée, ou par appui long.
export function sortable(box, { handle, hold = 0, done, scroller }) {
  let drag = null, timer = 0;
  const items = () => Array.from(box.children).filter((c) => c.dataset.sort !== undefined);
  const lift = (el, e) => {
    const r = el.getBoundingClientRect();
    drag = { el, id: e.pointerId, gx: e.clientX - r.left, gy: e.clientY - r.top, x: e.clientX, y: e.clientY, moved: false, from: items().indexOf(el) };
    el.classList.add('lift'); try { box.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    if (navigator.vibrate) navigator.vibrate(8);
  };
  const place = () => {
    const { el } = drag; el.style.transform = '';
    const r = el.getBoundingClientRect(); el.style.transform = `translate(${drag.x - drag.gx - r.left}px, ${drag.y - drag.gy - r.top}px)`;
  };
  box.addEventListener('pointerdown', (e) => {
    if (drag || e.button) return;
    const h = handle ? e.target.closest(handle) : e.target.closest('[data-sort]'); if (!h || !box.contains(h)) return;
    const el = h.closest('[data-sort]'); if (!el) return;
    if (!hold) { e.preventDefault(); lift(el, e); return; }
    const x = e.clientX, y = e.clientY; clearTimeout(timer);
    timer = setTimeout(() => lift(el, e), hold);
    const stop = (v) => { if (v.type !== 'pointermove' || Math.hypot(v.clientX - x, v.clientY - y) > 8) { if (!drag) clearTimeout(timer); box.removeEventListener('pointermove', stop); } };
    box.addEventListener('pointermove', stop);
  });
  box.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  box.addEventListener('contextmenu', (e) => { if (hold) e.preventDefault(); });
  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX; drag.y = e.clientY; drag.moved = true;
    const all = items(), cx = drag.x, cy = drag.y;
    for (const o of all) {
      if (o === drag.el) continue;
      const r = o.getBoundingClientRect();
      if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const i = all.indexOf(drag.el), k = all.indexOf(o);
      box.insertBefore(drag.el, k > i ? o.nextSibling : o); break;
    }
    if (scroller) { const s = scroller.getBoundingClientRect(); if (cy > s.bottom - 60) scroller.scrollTop += 9; else if (cy < s.top + 60) scroller.scrollTop -= 9; }
    place();
  });
  const end = (e) => {
    clearTimeout(timer); if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null; d.el.classList.remove('lift'); d.el.style.transform = '';
    const to = items().indexOf(d.el);
    if (d.moved) { box.dataset.dragged = '1'; setTimeout(() => { delete box.dataset.dragged; }, 60); }
    if (to !== d.from) done(items());
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
}
