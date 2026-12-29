// Affichage des pages : défilement natif, pincement pour zoomer, rendu à la demande.
import { h, paint } from './dom.js';
import { call } from './engine.js';

const MAX_PX = 5.5e6; // taille maximale d'une surface de dessin (mémoire limitée sur iPhone)
const ZMIN = 1, ZMAX = 8;

export class Viewer {
  constructor(root, { onTap, onSettle, onPage, onView }) {
    this.root = root; this.onTap = onTap; this.onView = onView; this.onSettle = onSettle; this.onPage = onPage;
    this.z = 1; this.pages = []; this.busy = false; this.dead = false;
    this.stack = h('div', { class: 'stack' }); root.replaceChildren(this.stack);
    this.bind();
  }

  destroy() { this.dead = true; this.ro.disconnect(); clearTimeout(this.timer); this.root.replaceChildren(); }

  // --- mise en place
  setPages(list) {
    const old = new Map(this.pages.map((p) => [p.id, p]));
    this.pages = list.map((q, i) => {
      const p = old.get(q.id) || this.make(q.id);
      p.w = q.w; p.h = q.h; p.i = i;
      if (p.rev !== q.rev) { p.rev = q.rev; }
      p.el.setAttribute('aria-label', `Page ${i + 1} sur ${list.length}`);
      old.delete(q.id); return p;
    });
    for (const p of old.values()) { this.drop(p); p.el.remove(); }
    this.pages.forEach((p, i) => { if (this.stack.children[i] !== p.el) this.stack.insertBefore(p.el, this.stack.children[i] || null); });
    this.layout(); this.schedule(0);
  }

  make(id) {
    const base = h('canvas', { class: 'base' }), over = h('div', { class: 'over' });
    const el = h('div', { class: 'page', 'data-key': id, role: 'group' }, base, over);
    return { id, el, base, over, detail: null, baseRev: -1, baseScale: 0 };
  }

  layout() {
    const W = this.root.clientWidth, g = W > 700 ? 28 : 10;
    this.fit = Math.min(W - 2 * g, 880);
    const w = this.fit * this.z;
    this.stack.style.width = Math.max(W, w + 2 * g) + 'px';
    for (const p of this.pages) { p.css = w / p.w; p.el.style.width = w + 'px'; p.el.style.height = p.h * p.css + 'px'; }
  }

  get(key) { return this.pages.find((p) => p.id === key); }

  // --- zoom
  anchorAt(cx, cy) { // point de page situé sous (cx, cy) à l'écran
    let best = null, bd = 1e9;
    for (const p of this.pages) {
      const r = p.el.getBoundingClientRect(), d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0;
      if (d < bd) { bd = d; best = { p, fx: (cx - r.left) / r.width, fy: (cy - r.top) / r.height }; }
      if (!d) break;
    }
    return best;
  }
  restore(a, cx, cy) {
    if (!a) return;
    const r = a.p.el.getBoundingClientRect();
    this.root.scrollLeft += r.left + a.fx * r.width - cx; this.root.scrollTop += r.top + a.fy * r.height - cy;
  }
  setZoom(z, cx, cy) {
    z = Math.min(ZMAX, Math.max(ZMIN, z)); if (Math.abs(z - 1) < 0.04) z = 1;
    const r = this.root.getBoundingClientRect(); cx = cx ?? r.left + r.width / 2; cy = cy ?? r.top + r.height / 2;
    const a = this.anchorAt(cx, cy);
    this.z = z; this.layout(); this.restore(a, cx, cy); this.schedule(0);
  }

  bind() {
    const { root, stack } = this; let g = null;
    const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)];
    root.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      const [x, y, d] = mid(e.touches), s = stack.getBoundingClientRect();
      g = { x, y, d, ox: x - s.left, oy: y - s.top, a: this.anchorAt(x, y), r: 1 };
      stack.style.transformOrigin = `${g.ox}px ${g.oy}px`; root.classList.add('pinch'); this.pinching = true;
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (!g || e.touches.length !== 2) return;
      e.preventDefault();
      const [x, y, d] = mid(e.touches);
      g.r = Math.min(ZMAX / this.z, Math.max((ZMIN * 0.75) / this.z, d / g.d)); g.x1 = x; g.y1 = y;
      stack.style.transform = `translate(${x - g.x}px, ${y - g.y}px) scale(${g.r})`;
    }, { passive: false });
    const end = (e) => {
      if (!g || (e.touches && e.touches.length > 1)) return;
      const k = g; g = null; stack.style.transform = ''; root.classList.remove('pinch');
      this.z = Math.min(ZMAX, Math.max(ZMIN, this.z * k.r)); if (Math.abs(this.z - 1) < 0.06) this.z = 1;
      this.layout(); this.restore(k.a, k.x1 ?? k.x, k.y1 ?? k.y); this.schedule(0);
      setTimeout(() => { this.pinching = false; }, 250);
    };
    root.addEventListener('touchend', end); root.addEventListener('touchcancel', end);
    for (const n of ['gesturestart', 'gesturechange']) root.addEventListener(n, (e) => e.preventDefault());
    root.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); this.setZoom(this.z * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); }, { passive: false });
    root.addEventListener('scroll', () => { this.schedule(60); this.track(); if (this.frozen && this.onView) this.onView(); }, { passive: true });
    root.addEventListener('click', (e) => {
      if (this.pinching) return;
      const el = e.target.closest('.page'); const p = el && this.get(el.dataset.key);
      this.onTap(p ? { key: p.id, ...this.toPage(p, e.clientX, e.clientY) } : null, e);
    });
    this.ro = new ResizeObserver(() => {
      if (this.pages.length && this.root.clientWidth !== this.lastW) { const r = this.root.getBoundingClientRect(), a = this.anchorAt(r.left + r.width / 2, r.top + 40); this.layout(); this.restore(a, r.left + r.width / 2, r.top + 40); }
      this.lastW = this.root.clientWidth; this.schedule(80); if (this.frozen && this.onView) this.onView();
    });
    this.ro.observe(root);
  }

  toPage(p, cx, cy) { const r = p.el.getBoundingClientRect(); return { x: ((cx - r.left) / r.width) * p.w, y: ((cy - r.top) / r.height) * p.h }; }

  /** Amène une zone de page dans la partie visible, en zoomant si le texte serait illisible. */
  reveal(key, box, { size = 0, top = 0.3, instant } = {}) {
    const p = this.get(key); if (!p) return;
    if (size) {
      const want = 15 / (size * (this.fit / p.w));
      if (want > this.z * 1.15) { // on agrandit sans perdre des yeux le texte touché
        const mid = () => { const e = p.el.getBoundingClientRect(); return [e.left + ((box[0] + Math.min(box[2], box[0] + 60)) / 2) * p.css, e.top + ((box[1] + box[3]) / 2) * p.css]; };
        const [x, y] = mid(); this.z = Math.min(want, 3.2); this.layout(); const [x2, y2] = mid();
        this.root.scrollLeft += x2 - x; this.root.scrollTop += y2 - y;
      }
    }
    const W = this.root.clientWidth, H = this.root.clientHeight, r = this.root.getBoundingClientRect(), e = p.el.getBoundingClientRect();
    const x0 = e.left - r.left + box[0] * p.css, x1 = e.left - r.left + box[2] * p.css, y0 = e.top - r.top + box[1] * p.css, y1 = e.top - r.top + box[3] * p.css;
    let dx = 0, dy = 0;
    if (x1 - x0 > W - 24) dx = x0 - 12; else if (x0 < 12) dx = x0 - 12; else if (x1 > W - 12) dx = x1 - W + 12;
    if (y0 < 12 || y1 > H - 12) dy = y1 - y0 > H - 24 ? y0 - 12 : y0 - Math.max(12, Math.min(H * top, H - 12 - (y1 - y0)));
    if (dx || dy) this.root.scrollBy({ left: dx, top: dy, behavior: instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    this.schedule(60);
  }

  track() {
    const r = this.root.getBoundingClientRect(), y = r.top + r.height * 0.4; let k = 0;
    for (const p of this.pages) { if (p.el.getBoundingClientRect().top <= y) k = p.i; else break; }
    this.current = k; this.onPage && this.onPage(k, this.pages.length);
  }

  // --- rendu
  schedule(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.pump(), ms); }

  visible(margin = 0.6) {
    const r = this.root.getBoundingClientRect(), m = r.height * margin, out = [];
    for (const p of this.pages) {
      const e = p.el.getBoundingClientRect();
      if (e.bottom < r.top - m || e.top > r.bottom + m) continue;
      out.push([Math.abs((e.top + e.bottom) / 2 - (r.top + r.bottom) / 2), p, e, r]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  /** Portion visible d'une page, en pixels à l'échelle voulue. */
  region(p, limit = MAX_PX) {
    const dpr = Math.min(3, window.devicePixelRatio || 1), e = p.el.getBoundingClientRect(), r = this.root.getBoundingClientRect();
    const s = p.css * dpr, pad = 30;
    const x0 = Math.max(0, r.left - e.left - pad), y0 = Math.max(0, r.top - e.top - pad), x1 = Math.min(e.width, r.right - e.left + pad), y1 = Math.min(e.height, r.bottom - e.top + pad);
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    const k = Math.min(1, Math.sqrt(limit / ((x1 - x0) * (y1 - y0) * dpr * dpr))), sc = s * k, u = sc / p.css;
    const rect = [Math.floor(x0 * u), Math.floor(y0 * u), Math.ceil((x1 - x0) * u), Math.ceil((y1 - y0) * u)];
    return { scale: sc, rect, css: rect.map((v) => v / u) };
  }

  next() {
    const dpr = Math.min(3, window.devicePixelRatio || 1), vis = this.visible();
    for (const [, p] of vis) {
      const want = Math.min(p.css * dpr, Math.sqrt(MAX_PX / (p.w * p.h)));
      if (p.baseRev !== p.rev || p.baseScale < want * 0.8) return { kind: 'base', p, scale: want };
    }
    if (this.pinching || this.frozen) return null;
    for (const [, p] of this.visible(0)) {
      const s = p.css * dpr;
      if (s <= p.baseScale * 1.15) { if (p.detail && !p.keep) { p.detail.remove(); p.detail = null; } continue; }
      const rg = this.region(p); if (!rg) continue;
      const d = p.dinfo;
      if (p.detail && d && d.rev === p.rev && Math.abs(d.scale - rg.scale) < 0.01 * rg.scale && d.css[0] <= rg.css[0] + 31 && d.css[1] <= rg.css[1] + 31 && d.css[0] + d.css[2] >= rg.css[0] + rg.css[2] - 31 && d.css[1] + d.css[3] >= rg.css[1] + rg.css[3] - 31) continue;
      return { kind: 'detail', p, ...rg };
    }
    return null;
  }

  async pump() {
    if (this.busy || this.dead) return;
    this.busy = true;
    try {
      for (;;) {
        const j = this.next(); if (!j || this.dead) break;
        const { p } = j, rev = p.rev;
        const im = await call('render', { key: p.id, scale: j.scale, rect: j.kind === 'detail' ? j.rect : null }).catch((e) => { console.error(e); return null; });
        if (this.dead) return;
        if (!im) { if (j.kind === 'base') { p.baseRev = rev; p.baseScale = 99; } else break; continue; }
        if (j.kind === 'base') { paint(p.base, im); p.baseRev = rev; p.baseScale = j.scale; p.el.classList.add('on'); if (p.detail && (!p.dinfo || p.dinfo.rev !== rev) && p.css * Math.min(3, window.devicePixelRatio || 1) <= p.baseScale * 1.15) { p.detail.remove(); p.detail = null; } }
        else if (rev === p.rev) this.putDetail(p, im, j, rev);
      }
      const r = this.root.getBoundingClientRect(), far = r.height * 3;
      for (const p of this.pages) { const e = p.el.getBoundingClientRect(); if (p.baseScale && (e.bottom < r.top - far || e.top > r.bottom + far)) this.drop(p); }
    } finally { this.busy = false; }
    this.onSettle && this.onSettle(this.visible(0).map((v) => v[1].id));
  }

  putDetail(p, im, j, rev) {
    if (!p.detail) { p.detail = h('canvas', { class: 'detail' }); p.el.insertBefore(p.detail, p.over); }
    paint(p.detail, im); p.dinfo = { rev, scale: j.scale, css: j.css };
    Object.assign(p.detail.style, { left: (j.css[0] / (p.w * p.css)) * 100 + '%', top: (j.css[1] / (p.h * p.css)) * 100 + '%', width: (j.css[2] / (p.w * p.css)) * 100 + '%', height: (j.css[3] / (p.h * p.css)) * 100 + '%' });
  }

  drop(p) { p.base.width = p.base.height = 0; p.baseScale = 0; p.baseRev = -1; if (p.detail) { p.detail.width = 0; p.detail.remove(); p.detail = null; } p.el.classList.remove('on'); }

  /** Découpe du rendu actuel, pour montrer ce qu'on déplace. */
  snippet(key, box) {
    const p = this.get(key); if (!p || !p.baseScale) return null;
    const s = p.base.width / p.w, x = Math.max(0, box[0] * s), y = Math.max(0, box[1] * s), w = Math.max(1, (box[2] - box[0]) * s), ht = Math.max(1, (box[3] - box[1]) * s);
    const c = h('canvas', { width: Math.min(2000, Math.round(w)), height: Math.min(2000, Math.round(ht)) });
    c.getContext('2d').drawImage(p.base, x, y, w, ht, 0, 0, c.width, c.height);
    return c;
  }
}
