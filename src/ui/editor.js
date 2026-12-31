// Écran de modification : sélection au doigt, saisie du texte, images, caches, pages.
import { askText, btn, h, hideToast, icon, pickFiles, sheet, toast } from './dom.js';
import { aside, call } from './engine.js';
import { Viewer } from './viewer.js';
import { FAMILIES } from '../engine/data/faces.js';
import { cleanName, explain, readImage, shareSheet, thumbUrl, withPassword } from './files.js';
import { drawn } from './library.js';
import { pagesSheet } from './pages.js';
import { HAND, copyText, readPages, steps, textSheet } from './reading.js';
import { fold } from './search.js';
import * as store from './store.js';

const COLORS = [['#000000', 'Noir'], ['#5b6670', 'Gris'], ['#0b4f8a', 'Bleu'], ['#c8102e', 'Rouge'], ['#1f7a3d', 'Vert'], ['#ffffff', 'Blanc']];
const num = (v) => (Math.round(v * 10) / 10).toLocaleString('fr-FR');
const box = (q) => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
const rectQuad = (b) => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
function inside(q, x, y, m) { // point dans un quadrilatère élargi de m
  const [a, b, , d] = q, ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - a[0], vy = d[1] - a[1], lu = Math.hypot(ux, uy) || 1, lv = Math.hypot(vx, vy) || 1;
  const px = x - a[0], py = y - a[1], s = (px * ux + py * uy) / lu, t = (px * vx + py * vy) / lv;
  return s > -m && s < lu + m && t > -m && t < lv + m;
}
const area = (q) => Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) * Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);

export class Editor {
  /** `goal` : { page, words } trouvé par une recherche, à montrer à l'ouverture. */
  constructor(root, id, { password = '', goal = null, home }) {
    this.root = root; this.id = id; this.goal = goal; this.password = password; this.home = home;
    this.models = new Map(); this.sel = null; this.mode = null; this.typer = null; this.undoN = 0; this.redoN = 0; this.dirty = false; this.dead = false; this.queue = Promise.resolve();
  }

  async open() {
    this.info = await store.info(this.id); if (!this.info) throw Object.assign(new Error('absent'), { code: 'absent' });
    this.build();
    const o = await withPassword(this.info.name, async (password) => { const bytes = await store.bytes(this.id); return call('open', { bytes, password: password || this.password }, [bytes.buffer]); });
    if (!o) { this.home(); return; }
    if (this.dead) return;
    this.password = o.password || this.password; this.locked = o.r.locked; this.plain = o.r.unlocked; this.pages = o.r.pages;
    this.viewer = new Viewer(this.table, { onTap: (p, e) => this.tap(p, e), onSettle: (keys) => this.settled(keys), onPage: (k, n) => this.counter(k, n), onView: () => { if (this.typer) this.preview(); } });
    this.viewer.setPages(this.pages); this.counter(0, this.pages.length); this.tools();
    if (this.locked) this.lockBanner(); if (this.goal) this.seek(this.goal);
    this.onHide = () => { if (document.visibilityState === 'hidden') this.flush(); };
    document.addEventListener('visibilitychange', this.onHide);
    this.onKey = (e) => this.key(e); document.addEventListener('keydown', this.onKey);
  }

  build() {
    this.title = h('button', { type: 'button', class: 'title', 'aria-label': 'Renommer le document', on: { click: () => this.rename() } }, h('span', {}, this.info.name));
    this.bUndo = btn('', { icon: 'undo', aria: 'Annuler la dernière modification', class: 'ib', disabled: true, click: () => this.history('undo') });
    this.bRedo = btn('', { icon: 'redo', aria: 'Rétablir', class: 'ib', disabled: true, click: () => this.history('redo') });
    this.table = h('div', { class: 'table', tabindex: '-1' }, h('p', { class: 'wait' }, 'Ouverture du document…'));
    this.count = h('div', { class: 'count', 'aria-live': 'off' });
    this.banner = h('div', { class: 'banner', hidden: true, role: 'status' });
    this.foot = h('footer', { class: 'tools', role: 'toolbar', 'aria-label': 'Outils' });
    this.el = h('section', { class: 'editor' },
      h('header', { class: 'bar' }, btn('', { icon: 'back', aria: 'Mes documents', class: 'ib', click: () => this.home() }), this.title, this.bUndo, this.bRedo, btn('', { icon: 'share', aria: 'Partager ou enregistrer', class: 'ib main', click: () => this.share() })),
      this.banner, h('div', { class: 'stage' }, this.table, this.count), this.foot);
    this.root.replaceChildren(this.el);
  }

  async close() {
    this.dead = true;
    document.removeEventListener('visibilitychange', this.onHide); document.removeEventListener('keydown', this.onKey);
    if (this.typer) this.endTyper(false);
    await this.flush(); if (this.viewer) this.viewer.destroy();
    call('close').catch(() => {});
  }

  counter(k, n) {
    this.count.textContent = `${k + 1} / ${n}`; this.count.hidden = n < 2;
    this.count.classList.add('on'); clearTimeout(this.ct); this.ct = setTimeout(() => this.count.classList.remove('on'), 1400);
  }

  // --- barre d'outils
  tools() {
    const s = this.sel; let list;
    const t = (label, ic, click, cls = '') => btn(label, { icon: ic, class: 'tool ' + cls, click });
    if (this.typer) { this.foot.hidden = true; return; }
    this.foot.hidden = false;
    if (this.mode) list = [t('Annuler', 'close', () => this.setMode(null))];
    else if (!s) list = [t('Texte', 'text', () => this.setMode('text')), t('Image', 'image', () => this.addImage()), t('Masquer', 'cover', () => this.setMode('cover')), t('Pages', 'pages', () => this.openPages())];
    else if (s.kind === 'text') list = [t('Modifier', 'edit', () => this.openTyper('text'), 'pri'), t('Copier', 'copy', () => this.copy()), t('Style', 'style', () => this.openTyper('style')), s.item.blockQuad ? t(s.scope ? 'Une ligne' : 'Le bloc', 'frame', () => this.widen()) : null, t('Supprimer', 'trash', () => this.remove(), 'del')];
    else if (s.kind === 'image') list = [t('Remplacer', 'swap', () => this.replaceImage(), 'pri'), s.swap ? t(s.swap.fill ? 'Image entière' : 'Remplir', 'frame', () => this.toggleFill()) : t('Pivoter', 'rotate', () => this.rotateImage()), t('Supprimer', 'trash', () => this.remove(), 'del')];
    else if (s.kind === 'annot') list = [s.item.sub === 'FreeText' ? t('Modifier', 'edit', () => this.openTyper('text'), 'pri') : null, t('Supprimer', 'trash', () => this.remove(), 'del')];
    else list = [t('Couleur', 'edit', () => this.coverColor(), 'pri'), t('Supprimer', 'trash', () => this.remove(), 'del')];
    this.foot.replaceChildren(...list.filter(Boolean));
  }

  setMode(m) {
    if (m && this.guard()) return;
    this.mode = m; if (m) this.select(null); this.el.dataset.mode = m || '';
    if (m === 'text') this.say('Touchez l\u2019endroit où écrire.');
    else if (m === 'cover') this.say('Tracez un rectangle sur la zone à masquer.');
    else if (this.locked) this.lockBanner(); else this.say(null);
    this.table.classList.toggle('draw', m === 'cover');
    if (m === 'cover') this.armDraw(); else if (this.disarm) { this.disarm(); this.disarm = null; }
    this.tools();
  }

  say(text, action, run) { this.banner.hidden = !text; this.banner.replaceChildren(text ? h('span', {}, text) : '', action ? h('button', { type: 'button', on: { click: run } }, action) : ''); }
  lockBanner() { this.say('PDF protégé contre la modification par son auteur.', 'Déverrouiller', () => this.unlock()); }
  guard() { if (this.locked) { this.lockBanner(); this.banner.classList.remove('hop'); void this.banner.offsetWidth; this.banner.classList.add('hop'); } return this.locked; }
  async unlock() {
    const o = await withPassword(this.info.name, async (password) => {
      if (!password) throw Object.assign(new Error(), { code: 'protege' });
      const bytes = await store.bytes(this.id), r = await call('open', { bytes, password }, [bytes.buffer]);
      if (r.locked) throw Object.assign(new Error(), { code: 'protege' }); return r;
    }).catch((e) => { toast(explain(e)); return null; });
    if (!o) { const bytes = await store.bytes(this.id); await call('open', { bytes, password: this.password }, [bytes.buffer]).catch(() => {}); return; }
    this.locked = false; this.plain = o.r.unlocked; this.password = o.password; this.models.clear(); this.say(null); this.sync(o.r); toast('Document déverrouillé : vous pouvez le modifier.');
  }

  // --- modèle des pages
  model(key) {
    const p = this.viewer.get(key); if (!p) return Promise.resolve(null);
    const k = key + ':' + p.rev; let m = this.models.get(k);
    if (!m) { m = call('model', { key }).then((r) => ((m.v = r), r)); this.models.set(k, m); m.catch(() => this.models.delete(k)); if (this.models.size > 40) this.models.delete(this.models.keys().next().value); }
    return m;
  }

  /** Modèle déjà reçu, sans attendre. */
  known(key) { const p = this.viewer.get(key), m = p && this.models.get(key + ':' + p.rev); return (m && m.v) || null; }

  settled(keys) {
    if (this.locked || this.dead || !keys.length || this.typer) return;
    const key = keys[0];
    clearTimeout(this.pre);
    this.pre = setTimeout(async () => {
      const m = await this.model(key).catch((e) => { if (!this.warned) { this.warned = true; toast(explain(e)); } return null; });
      if (!m || this.dead || this.flashed) return;
      this.flashed = true; this.flash(key, m);
      if (m.unread && !this.info.read) this.say('Page numérisée\u00a0: son texte n\u2019est pas encore reconnu.', 'Reconnaître', () => this.readAll());
      else if (m.scan && !m.units.length) this.say('Cette page est une image\u00a0: utilisez « Masquer », puis « Texte » pour la corriger.', 'Compris', () => this.say(null));
      else if (await call('signed').catch(() => false)) this.say('Ce PDF est signé : le modifier rendra la signature invalide.', 'Compris', () => this.say(null));
    }, 160);
  }

  // --- texte reconnu
  /** Reconnaît le texte de toutes les pages numérisées, à partir de celle qu'on regarde. */
  async readAll() {
    if (this.reading || this.guard()) return; this.reading = true; hideToast(); this.select(null); let stop = false;
    const show = (i, n) => { if (!stop) this.say(steps(i, n), 'Arrêter', () => { stop = true; this.say('Arrêt après cette page…'); }); }; show(0, 1);
    try {
      await this.queue; const k = this.viewer.current || 0, order = [...this.pages.slice(k), ...this.pages.slice(0, k)];
      const r = await readPages(call, order, { say: show, stopped: () => stop || this.dead, gone: () => this.dead, done: (a, key) => { if (this.dead) return; this.sync(a); this.touch(); const p = this.viewer.pages[this.viewer.current || 0]; if (p && p.id === key) this.model(key).then((m) => m && !this.dead && this.flash(key, m)).catch(() => {}); } });
      if (this.dead) return; if (r.left) this.say(r.left > 1 ? `Il reste ${r.left} pages à lire.` : 'Il reste une page à lire.', 'Reprendre', () => this.readAll()); else this.say(null); if (!stop) { this.info.read = true; store.patch([this.id], (d) => { d.read = true; }).catch(() => {}); }
      if (r.found) toast(`Texte reconnu${r.found > 1 ? ` sur ${r.found} pages` : ''}. Touchez-le pour le corriger ou le copier.`, { ms: 6500 }); else if (!stop) toast(r.asked ? 'Aucun texte lisible sur ces pages. ' + HAND : 'Le texte de ce document est déjà là\u00a0: touchez-le.', { ms: 6500 });
    } catch (e) { if (this.dead) return; console.error(e); this.say(null); toast(explain(e)); } finally { this.reading = false; }
  }
  /** Copie le texte sélectionné, ou tout son bloc. */
  copy() { const s = this.sel; if (s && s.kind === 'text') copyText(s.scope === 'block' ? call('blockText', { key: s.key, unit: s.id }) : s.item.text); }
  /** Texte de tout le document, à lire, copier ou partager. */
  words() {
    return textSheet(this.info.name, this.pages.length, async (put, say, stopped) => {
      if (this.locked) { (await aside('texts', { bytes: new Uint8Array(await store.bytes(this.id)), password: this.password })).forEach((t, i) => put(i, t.text)); return; }
      await this.queue; const r = await readPages(call, this.pages.slice(), { say: (i, n) => say(steps(i, n)), stopped, gone: () => this.dead, done: (a) => { this.sync(a); this.touch(); } }); if (stopped()) return; if (r.asked) this.info.read = true; say(''); this.say(null);
      for (const [i, p] of this.pages.entries()) { if (stopped()) return; put(i, await call('words', { key: p.id })); }
    }, this.viewer.current || 0);
  }
  /** Va à la page où une recherche a trouvé les mots, et les éclaire. */
  async seek({ page, words }) {
    const p = this.viewer.pages[page]; if (!p) return; this.flashed = true; p.el.scrollIntoView({ block: 'start' }); if (this.locked) return; const m = await this.model(p.id).catch(() => null); if (!m || this.dead) return;
    const n = (u) => { const t = fold(u.text).flat; return words.filter((w) => t.includes(w)).length; }, most = Math.max(0, ...m.units.map(n)); if (!most) return; const hits = m.units.filter((u) => n(u) === most); this.viewer.reveal(p.id, box(hits[0].quad), { top: 0.3 }); this.flash(p.id, { units: hits, images: [], annots: [] }, 'long');
  }

  /** À l'ouverture, les textes modifiables s'éclairent brièvement au crayon bleu. */
  flash(key, m, cls = '') {
    const p = this.viewer.get(key); if (!p) return;
    const g = h('div', { class: 'flash ' + cls, 'aria-hidden': 'true' });
    for (const u of [...m.units, ...m.images.filter((i) => !i.background), ...m.annots].slice(0, 400)) g.append(this.place(h('i', {}), u.kind === 'image' ? rectQuad(u.box) : u.quad, p));
    p.over.append(g); setTimeout(() => g.remove(), cls ? 3600 : 1500);
  }

  place(el, q, p, pad = 0) {
    const [a, b, , d] = q, w = Math.hypot(b[0] - a[0], b[1] - a[1]), ht = Math.hypot(d[0] - a[0], d[1] - a[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ox = a[0] - pad * Math.cos(ang) + pad * Math.sin(ang), oy = a[1] - pad * Math.sin(ang) - pad * Math.cos(ang);
    Object.assign(el.style, { left: (ox / p.w) * 100 + '%', top: (oy / p.h) * 100 + '%', width: ((w + 2 * pad) / p.w) * 100 + '%', height: ((ht + 2 * pad) / p.h) * 100 + '%', rotate: Math.abs(ang) > 1e-4 ? ang + 'rad' : '' });
    el.dataset.flip = ang > 2.4 || ang < -2.4 ? '1' : '';
    return el;
  }

  // --- toucher
  async tap(pt, e) {
    if (this.dead || this.dragged) return;
    if (this.typer) { if (!e.target.closest('.sel')) this.endTyper(true); return; }
    if (this.mode === 'text') { if (pt) { this.setMode(null); this.newText(pt); } return; }
    if (this.mode === 'cover') return;
    if (!pt) { this.select(null); return; }
    if (this.guard()) return;
    const p = this.viewer.get(pt.key), tol = 9 / p.css, s = this.sel;
    // Tout reste synchrone quand c'est possible : iOS n'ouvre le clavier que pendant le geste
    if (s && s.key === pt.key && s.kind === 'text' && inside(s.quad, pt.x, pt.y, tol)) { this.openTyper('text'); return; }
    let m = this.known(pt.key);
    if (!m) { try { m = await this.model(pt.key); } catch (err) { toast(explain(err)); return; } }
    if (!m || this.dead) return;
    const hits = (l, t) => l.filter((u) => inside(u.quad, pt.x, pt.y, t)).sort((a, b) => area(a.quad) - area(b.quad));
    const an = hits(m.annots, 3 / p.css)[0];
    if (an && an.kind === 'check') { if (an.ro) toast('Cette case est en lecture seule.'); else this.run(pt.key, { type: 'check', annot: an.id }, 'Case à cocher'); return; }
    if (an && an.kind === 'field') { this.select(null); if (an.ro || an.secret) toast('Ce champ est en lecture seule.'); else if (an.choice) this.pickChoice(pt.key, an); else this.startTyper({ key: pt.key, unit: null, field: an, view: 'text', orig: { text: an.text, size: 12, color: '#000000', align: 'left' } }); return; }
    let it = an || hits(m.covers, 2 / p.css)[0] || hits(m.units, 1 / p.css)[0] || hits(m.images.filter((i) => !i.background), 0)[0] || hits(m.units, tol)[0];
    if (!it) {
      const bg = m.images.find((i) => i.background && inside(i.quad, pt.x, pt.y, 0));
      if (bg && m.scan) { if (s) this.select(null); else if (m.unread && !this.reading) toast('Cette page est une image.', { action: 'Reconnaître le texte', run: () => this.readAll() }); else if (!this.reading) toast('Pas de texte reconnu ici\u00a0: masquez la zone, puis écrivez par-dessus.', { action: 'Masquer', run: () => this.setMode('cover') }); return; }
      if (bg && !s) it = bg;
    }
    this.select(it ? { key: pt.key, kind: it.kind, id: it.id, line: it.kind === 'text' ? this.lineAt(it, pt) : 0 } : null);
  }
  lineAt(u, pt) { let k = 0, bd = 1e9; u.lines.forEach((l, i) => { const c = box(l.quad), d = Math.abs((c[1] + c[3]) / 2 - pt.y) + Math.max(0, c[0] - pt.x, pt.x - c[2]); if (d < bd) { bd = d; k = i; } }); return k; }

  select(s) {
    if (this.box) { this.box.remove(); this.box = null; }
    this.sel = null;
    if (s) {
      const p = this.viewer.get(s.key), m = this.models.get(s.key + ':' + (p && p.rev)), v = m && m.v;
      const it = v && ({ text: v.units, image: v.images, cover: v.covers, annot: v.annots }[s.kind]).find((u) => u.id === s.id);
      if (p && it) {
        const quad = s.kind === 'image' && it.cropped ? rectQuad(it.box) : s.scope && it.blockQuad ? it.blockQuad : it.quad;
        this.sel = { ...s, item: it, quad }; this.drawBox(p);
      }
    }
    this.tools();
  }

  /** Étend la sélection aux lignes voisines du même bloc (adresse, liste…). */
  widen() { const s = this.sel; this.select({ key: s.key, kind: 'text', id: s.id, line: s.line, scope: s.scope ? undefined : 'block' }); }

  drawBox(p) {
    const s = this.sel, b = h('div', { class: 'sel ' + s.kind, role: 'img', 'aria-label': s.kind === 'text' ? 'Texte sélectionné : ' + s.item.text.slice(0, 80) : s.kind === 'image' ? 'Image sélectionnée' : s.kind === 'annot' ? 'Annotation sélectionnée' : 'Cache sélectionné' });
    this.place(b, s.quad, p, s.kind === 'text' ? 2.5 / p.css : 0);
    if (s.kind !== 'text') for (const c of ['nw', 'ne', 'se', 'sw']) b.append(h('i', { class: 'hd ' + c, 'data-c': c }));
    p.over.append(b); this.box = b; this.armDrag(b, p);
  }

  // --- glisser, redimensionner
  armDrag(b, p) {
    let d = null;
    b.addEventListener('pointerdown', (e) => {
      if (this.typer || e.button) return;
      e.preventDefault(); b.setPointerCapture(e.pointerId);
      d = { x: e.clientX, y: e.clientY, c: e.target.dataset.c || null, on: false };
    });
    b.addEventListener('pointermove', (e) => {
      if (!d) return;
      let dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on) { if (Math.hypot(dx, dy) < 6) return; d.on = true; if (!d.c) { const s = this.viewer.snippet(this.sel.key, box(this.sel.quad)); if (s && !b.style.rotate) { s.className = 'ghost'; b.prepend(s); } } b.classList.add('drag'); }
      if (!d.c) { if (Math.abs(dx) < 5) dx = 0; if (Math.abs(dy) < 5) dy = 0; d.dx = dx; d.dy = dy; b.style.translate = `${dx}px ${dy}px`; return; }
      d.q = this.resized(d.c, dx / p.css, dy / p.css); this.place(b, d.q, p);
    });
    const end = (e) => {
      if (!d) return; const k = d; d = null; b.classList.remove('drag');
      if (!k.on) return;
      this.dragged = true; setTimeout(() => { this.dragged = false; }, 80);
      if (e.type === 'pointercancel') { this.select(this.sel); return; }
      if (k.c) this.commitQuad(k.q); else if (k.dx || k.dy) this.moveBy(k.dx / p.css, k.dy / p.css); else this.select(this.sel);
    };
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
  }

  resized(c, dx, dy) {
    const s = this.sel, [a, b2, , d] = s.quad, w = Math.hypot(b2[0] - a[0], b2[1] - a[1]), ht = Math.hypot(d[0] - a[0], d[1] - a[1]);
    const u = [(b2[0] - a[0]) / w, (b2[1] - a[1]) / w], v = [(d[0] - a[0]) / ht, (d[1] - a[1]) / ht];
    let du = dx * u[0] + dy * u[1], dv = dx * v[0] + dy * v[1]; const sx = c[1] === 'e' ? 1 : -1, sy = c[0] === 's' ? 1 : -1;
    let nw = Math.max(8, w + sx * du), nh = Math.max(8, ht + sy * dv);
    if (s.kind === 'image' || s.kind === 'annot') { const k = Math.max(nw / w, nh / ht, 8 / Math.min(w, ht)); nw = w * k; nh = ht * k; }
    const ox = sx < 0 ? w - nw : 0, oy = sy < 0 ? ht - nh : 0, P = (x, y) => [a[0] + u[0] * x + v[0] * y, a[1] + u[1] * x + v[1] * y];
    return [P(ox, oy), P(ox + nw, oy), P(ox + nw, oy + nh), P(ox, oy + nh)];
  }

  commitQuad(q) {
    const s = this.sel;
    if (s.kind === 'cover') return this.run(s.key, { type: 'moveCover', cover: s.id, quad: q }, 'Cache');
    if (s.kind === 'annot') return this.run(s.key, { type: 'moveAnnot', annot: s.id, quad: q }, 'Annotation');
    // Image rognée : l'interface montre la partie visible, on applique la même transformation à l'image entière
    let quad = q;
    if (s.item.cropped) { const a = box(s.quad), b = box(q), kx = (b[2] - b[0]) / (a[2] - a[0]), ky = (b[3] - b[1]) / (a[3] - a[1]); quad = s.item.quad.map(([x, y]) => [b[0] + (x - a[0]) * kx, b[1] + (y - a[1]) * ky]); }
    return this.run(s.key, { type: 'moveImage', image: s.id, quad }, 'Image', { swap: s.swap });
  }
  moveBy(dx, dy) {
    const s = this.sel, mv = (q) => q.map(([x, y]) => [x + dx, y + dy]);
    if (s.kind === 'text') return this.run(s.key, { type: 'text', unit: s.id, scope: s.scope, dx, dy }, 'Déplacement');
    if (s.kind === 'cover') return this.run(s.key, { type: 'moveCover', cover: s.id, quad: mv(s.quad) }, 'Cache');
    if (s.kind === 'annot') return this.run(s.key, { type: 'moveAnnot', annot: s.id, quad: mv(s.quad) }, 'Annotation');
    return this.run(s.key, { type: 'moveImage', image: s.id, quad: mv(s.item.quad) }, 'Image');
  }

  // --- exécution d'une modification
  run(key, op, label, keep = {}) {
    const go = async () => {
      if (this.dead) return null;
      this.el.classList.add('busy');
      try {
        const r = await call('apply', { key, op, label });
        this.after(r.report);
        if (!r.changed) { this.select(this.sel); return r; }
        this.sync(r); this.touch();
        if (r.select) { await this.model(key); if (!this.dead) this.select({ key, ...r.select, line: 0, ...keep }); } else this.select(null);
        return r;
      } catch (e) { console.error(e); toast(explain(e)); this.select(null); return null; } finally { this.el.classList.remove('busy'); }
    };
    return (this.queue = this.queue.then(go, go));
  }
  after(rep) {
    if (!rep) return;
    if (rep.missing && rep.missing.length) toast(`Impossible d\u2019écrire ${rep.missing.slice(0, 5).join(' ')} dans un PDF avec les polices de l\u2019app.`, { ms: 6000 });
    else if (rep.link) toast(`Le lien ouvre maintenant ${rep.link}`);
    else if (rep.overflow) toast('Le texte agrandi recouvre la suite. Réduisez-le ou déplacez le bloc du dessous.', { ms: 6500 });
  }
  sync(r) { this.pages = r.pages; this.viewer.setPages(r.pages); this.undoN = r.undo || 0; this.redoN = r.redo || 0; this.bUndo.disabled = !this.undoN; this.bRedo.disabled = !this.redoN; }

  history(w) {
    if (this.typer) return;
    const go = async () => {
      const r = await call(w).catch((e) => { toast(explain(e)); return null; }); if (!r || this.dead) return;
      this.select(null); this.sync(r); this.touch();
      const p = this.viewer.pages[r.page]; if (p) { const e = p.el.getBoundingClientRect(), t = this.table.getBoundingClientRect(); if (e.bottom < t.top || e.top > t.bottom) p.el.scrollIntoView({ block: 'start' }); }
    };
    this.queue = this.queue.then(go, go);
  }

  remove() {
    const s = this.sel; if (!s) return;
    const op = s.kind === 'text' ? { type: 'text', unit: s.id, scope: s.scope, text: '' } : s.kind === 'image' ? { type: 'removeImage', image: s.id } : s.kind === 'annot' ? { type: 'removeAnnot', annot: s.id } : { type: 'removeCover', cover: s.id };
    this.run(s.key, op, 'Suppression').then((r) => { if (r && r.changed) toast({ text: 'Texte supprimé', image: 'Image supprimée', annot: 'Annotation supprimée', cover: 'Cache retiré' }[s.kind], { action: 'Annuler', run: () => this.history('undo'), ms: 3500 }); });
  }

  // --- saisie du texte et style
  openTyper(view) {
    const s = this.sel; if (!s || this.typer) return;
    if (s.kind === 'annot') { // texte posé avec « Annoter » : il devient un texte de la page
      const a = s.item, b = box(s.quad);
      this.startTyper({ key: s.key, unit: null, annot: a, at: { x: b[0] + 2, x2: b[2] - 2, y: b[1] + 2 }, view: 'text', orig: { text: a.text, size: a.size, color: a.color, face: a.key, bold: a.bold, italic: false, align: a.align } }); return;
    }
    if (s.kind !== 'text') return;
    const u = s.item, wide = s.scope === 'block';
    if (view === 'text' && u.rtl) { toast('L\u2019écriture de droite à gauche ne peut pas être modifiée ici. Vous pouvez la déplacer ou la supprimer.'); return; }
    const o = { text: u.text, size: u.size, color: u.color, face: undefined, bold: u.bold, italic: u.italic, align: u.align };
    this.startTyper({ key: s.key, unit: u, line: s.line || 0, view, orig: o, scopeV: wide ? 'block' : undefined });
    if (wide && view === 'text') this.setScope('block');
  }
  newText(pt) {
    const m = this.known(pt.key); let near = null, bd = 1e9;
    if (m) for (const u of m.units) { const b = box(u.quad), d = Math.hypot(Math.max(b[0] - pt.x, 0, pt.x - b[2]), Math.max(b[1] - pt.y, 0, pt.y - b[3])); if (d < bd) { bd = d; near = u; } }
    const size = near ? Math.min(36, Math.max(6, near.size)) : 12;
    const light = near && /^#[c-f].[c-f].[c-f]./i.test(near.color);
    const o = { text: '', size, color: near && !light && !near.scan ? near.color : '#000000', face: near ? near.key : 'arimo', bold: false, italic: false, align: 'left' };
    this.startTyper({ key: pt.key, unit: null, at: { x: pt.x, y: Math.max(0, pt.y - size * 0.6) }, view: 'text', orig: o });
  }

  startTyper(t) {
    hideToast();
    this.typer = t; t.cur = { ...t.orig }; this.viewer.frozen = true;
    const u = t.unit;
    t.area = h('textarea', { rows: '1', 'aria-label': 'Texte', placeholder: 'Écrivez ici', autocapitalize: 'sentences', spellcheck: 'true', lang: 'fr' }); t.area.value = t.cur.text;
    t.note = h('p', { class: 'note', role: 'status' });
    t.row = h('div', { class: 'styles' });
    t.scope = h('div', { class: 'seg', role: 'group', 'aria-label': 'Portée', hidden: true });
    if (u && t.view === 'text' && (u.lines.length > 1 || u.block > 1)) {
      const opts = u.lines.length > 1 ? [['unit', 'Paragraphe'], ['line', 'Ligne']] : [['unit', 'Ligne'], ['block', 'Bloc']];
      t.scope.hidden = false;
      t.scope.append(...opts.map(([k, l]) => h('button', { type: 'button', 'data-k': k, 'aria-pressed': String(k === 'unit'), on: { click: () => this.setScope(k) } }, l)));
    }
    t.el = h('form', { class: 'typer ' + t.view, on: { submit: (e) => { e.preventDefault(); this.endTyper(true); } } },
      h('div', { class: 'head' }, h('button', { type: 'button', class: 'link', on: { click: () => this.endTyper(false) } }, 'Annuler'), t.scope, h('button', { type: 'submit', class: 'link strong' }, 'OK')),
      t.view === 'text' && t.area, t.note, !t.field && t.row);
    this.el.append(t.el); this.el.classList.add('typing'); if (!t.field) this.styleRow(); this.tools();
    if (t.field) { if (t.field.max) t.area.maxLength = t.field.max; if (!t.field.multi) { t.area.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.endTyper(true); } }); } }
    t.area.addEventListener('input', () => { t.cur.text = t.area.value; this.grow(); this.preview(); });
    if (t.view === 'text') { t.area.focus({ preventScroll: true }); t.area.setSelectionRange(t.area.value.length, t.area.value.length); this.grow(); }
    const q = u ? u.quad : t.field ? t.field.quad : rectQuad([t.at.x, t.at.y, t.at.x + 40, t.at.y + t.cur.size * 1.2]);
    if (t.field) { const p = this.viewer.get(t.key); t.mark = this.place(h('div', { class: 'sel live' }), q, p); p.over.append(t.mark); } else if (!u && !t.annot) { const p = this.viewer.get(t.key); t.mark = this.place(h('div', { class: 'caret' }), rectQuad([t.at.x, t.at.y, t.at.x + 1, t.at.y + t.cur.size]), p); p.over.append(t.mark); }
    const show = () => { if (this.typer === t) this.viewer.reveal(t.key, box(q), { size: u ? u.size : t.cur.size, top: 0.35 }); };
    requestAnimationFrame(show); setTimeout(show, 380); // après l'ouverture du clavier
  }
  grow() { const a = this.typer.area; a.style.height = 'auto'; a.style.height = Math.min(a.scrollHeight + 2, 148) + 'px'; }

  setScope(k) {
    const t = this.typer, u = t.unit;
    const same = t.cur.text === t.orig.text; if (!same && t.scopeK !== k) { toast('Validez ou annulez d\u2019abord le texte en cours.'); return; }
    t.scopeK = k; t.scopeV = k === 'unit' ? undefined : k;
    const txt = k === 'line' ? u.lines[t.line].text : k === 'block' ? null : u.text;
    for (const b of t.scope.children) b.setAttribute('aria-pressed', String(b.dataset.k === k));
    const put = (s) => { t.orig.text = t.cur.text = t.area.value = s; this.grow(); t.area.focus({ preventScroll: true }); };
    if (txt !== null) put(txt); else call('blockText', { key: t.key, unit: u.id }).then(put).catch(() => this.setScope('unit'));
  }

  styleRow() {
    const t = this.typer, c = t.cur;
    const set = (k, v) => { c[k] = v; this.styleRow(); this.preview(); };
    const tog = (k, label, txt, cls) => h('button', { type: 'button', class: 'sq ' + cls, 'aria-pressed': String(!!c[k]), 'aria-label': label, on: { click: () => set(k, !c[k]) } }, txt);
    const step = (d) => set('size', Math.max(3, Math.min(200, Math.round((c.size + d * (c.size >= 30 ? 2 : c.size >= 14 ? 1 : 0.5)) * 2) / 2)));
    const al = [['left', 'À gauche'], ['center', 'Centré'], ['right', 'À droite']];
    if (t.unit && (t.unit.lines.length > 1 || c.align === 'justify')) al.push(['justify', 'Justifié']);
    const custom = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#000000', 'aria-label': 'Autre couleur', on: { input: (e) => { c.color = e.target.value; this.preview(); }, change: (e) => set('color', e.target.value) } });
    const fam = c.face ? FAMILIES.find((f) => f.key === c.face) : null;
    const keep = t.row.scrollLeft;
    t.row.replaceChildren(
      h('div', { class: 'grp' }, tog('bold', 'Gras', 'G', 'b'), tog('italic', 'Italique', 'I', 'i')),
      h('div', { class: 'grp size', role: 'group', 'aria-label': 'Taille' }, h('button', { type: 'button', class: 'sq', 'aria-label': 'Réduire', on: { click: () => step(-1) } }, icon('minus', 20)), h('output', { 'aria-label': 'Taille du texte' }, num(c.size)), h('button', { type: 'button', class: 'sq', 'aria-label': 'Agrandir', on: { click: () => step(1) } }, icon('plus', 20))),
      h('div', { class: 'grp colors', role: 'group', 'aria-label': 'Couleur' }, ...COLORS.map(([v, l]) => h('button', { type: 'button', class: 'dot', style: { '--c': v }, 'aria-label': l, 'aria-pressed': String(c.color.toLowerCase() === v), on: { click: () => set('color', v) } })), h('label', { class: 'dot any', style: { '--c': c.color } }, custom)),
      h('div', { class: 'grp' }, h('button', { type: 'button', class: 'font', on: { click: () => this.pickFont() } }, h('span', {}, fam ? fam.label : (t.unit && t.unit.font) || 'Police d\u2019origine'), icon('down', 18))),
      h('div', { class: 'grp', role: 'group', 'aria-label': 'Alignement' }, ...al.map(([v, l]) => h('button', { type: 'button', class: 'sq', 'aria-label': l, 'aria-pressed': String(c.align === v), on: { click: () => set('align', v) } }, icon(v, 20)))));
    t.row.scrollLeft = keep;
  }

  async pickFont() {
    const t = this.typer;
    const v = await sheet('Police', (close) => {
      const it = (key, label, note, face) => h('button', { type: 'button', class: 'row', 'aria-pressed': String((t.cur.face || '') === key), on: { click: () => close(key) } }, h('span', { class: 'nm', style: face ? { 'font-family': face } : null }, label), note && h('span', { class: 'muted' }, note), (t.cur.face || '') === key && icon('check', 20));
      const list = FAMILIES.filter((f) => !f.hidden).map((f) => { loadFace(f); return it(f.key, f.label, f.key === f.label.toLowerCase().replace(/ /g, '') ? '' : 'équivalent libre', 'mdf-' + f.key); });
      return h('div', { class: 'rows' }, t.unit && it('', 'Police d\u2019origine', t.unit.font || ''), ...list);
    });
    if (v === undefined || this.typer !== t) return;
    t.cur.face = v || undefined; this.styleRow(); this.preview();
  }

  buildOp() {
    const t = this.typer, { cur: c, orig: o, unit: u } = t;
    if (t.field) return c.text !== o.text ? { type: 'field', annot: t.field.id, text: c.text } : null;
    if (t.annot) { if (JSON.stringify(c) === JSON.stringify(o)) return null; if (!c.text.trim()) return { type: 'removeAnnot', annot: t.annot.id }; return { type: 'freeText', annot: t.annot.id, x: t.at.x, x2: t.at.x2, y: t.at.y, text: c.text.replace(/\s+$/, ''), size: c.size, color: c.color, face: c.face, bold: c.bold, italic: c.italic, align: c.align }; }
    if (!u) return c.text.trim() ? { type: 'addText', x: t.at.x, y: t.at.y, text: c.text.replace(/\s+$/, ''), size: c.size, color: c.color, face: c.face, bold: c.bold, italic: c.italic, align: c.align === 'justify' ? 'left' : c.align } : null;
    const op = { type: 'text', unit: u.id, scope: t.scopeV, line: t.line }; let ch = false;
    if (t.view === 'text' && c.text !== o.text) { op.text = c.text; ch = true; }
    if (Math.abs(c.size - o.size) > 0.04) { op.size = c.size; ch = true; }
    if (c.color.toLowerCase() !== o.color.toLowerCase()) { op.color = c.color; ch = true; }
    if (c.face) { op.face = c.face; op.bold = c.bold; op.italic = c.italic; ch = true; }
    if (c.bold !== o.bold) { op.bold = c.bold; ch = true; }
    if (c.italic !== o.italic) { op.italic = c.italic; ch = true; }
    if (c.align !== o.align) { op.align = c.align; ch = true; }
    return ch ? op : null;
  }

  /** Aperçu : la page affiche le vrai résultat pendant la frappe. */
  preview() {
    const t = this.typer; clearTimeout(t.pt);
    t.pt = setTimeout(async () => {
      if (t.busy) { t.again = true; return; }
      const p = this.viewer.get(t.key), rg = p && this.viewer.region(p, 2.6e6); if (!rg) { if (p && this.typer === t) t.pt = setTimeout(() => this.preview(), 250); return; }
      const op = this.buildOp();
      if (!op && !(p.dinfo && p.keep) && rg.scale <= p.baseScale * 1.15) return; // rien à montrer de plus que la page
      t.busy = true;
      try {
        const r = op ? await call('preview', { key: t.key, op, scale: rg.scale, rect: rg.rect }) : { image: await call('render', { key: t.key, scale: rg.scale, rect: rg.rect }) };
        if (this.typer !== t) return;
        if (r.image) { p.keep = true; this.viewer.putDetail(p, r.image, rg, 'aperçu'); }
        if (t.mark && !t.field) t.mark.hidden = !!op; if (this.box) { this.box.classList.toggle('live', !!op); if (this.sel) this.place(this.box, r.quad || this.sel.quad, p, 2.5 / p.css); }
        this.notes(r.report);
      } catch (e) { console.error(e); if (this.typer === t) t.note.textContent = explain(e); } finally { t.busy = false; if (t.again && this.typer === t) { t.again = false; this.preview(); } }
    }, 130);
  }
  notes(rep) {
    const n = this.typer.note; let s = '';
    if (rep && rep.missing && rep.missing.length) s = `Caractère impossible à écrire : ${rep.missing.slice(0, 6).join(' ')}`;
    else if (rep && rep.fallback) { const l = [...new Set(rep.fallback.chars)].slice(0, 8).join(' '); s = `La police du PDF ne contient pas ${l}\u00a0: police proche (${rep.fallback.family}) pour ce mot.`; }
    else if (rep && rep.overflow) s = 'Le texte recouvre la suite de la page.';
    n.textContent = s;
  }

  endTyper(ok) {
    const t = this.typer; if (!t) return;
    const op = ok ? this.buildOp() : null; clearTimeout(t.pt);
    this.typer = null; t.el.remove(); if (t.mark) t.mark.remove(); this.el.classList.remove('typing');
    const p = this.viewer.get(t.key); if (p) p.keep = false; this.viewer.frozen = false;
    if (document.activeElement) document.activeElement.blur();
    if (op) this.run(t.key, op, t.field ? 'Formulaire' : t.unit || t.annot ? 'Texte' : 'Ajout de texte'); else {
      if (p && p.dinfo && p.dinfo.rev === 'aperçu') { if (p.detail) p.detail.remove(); p.detail = null; }
      this.select(this.sel);
    }
    this.viewer.schedule(0);
  }

  async pickChoice(key, f) {
    const v = await sheet('Choisir une valeur', (close) => h('div', { class: 'rows' }, ...f.choice.map(([k, l]) => h('button', { type: 'button', class: 'row', on: { click: () => close(k) } }, h('span', { class: 'nm' }, l), k === f.text && icon('check', 20)))));
    if (v !== undefined && v !== f.text) this.run(key, { type: 'field', annot: f.id, text: v }, 'Formulaire');
  }

  // --- images
  async choose() { const [f] = await pickFiles('image/*'); return f || null; }
  async addImage() {
    if (this.guard()) return;
    const f = await this.choose(); if (!f) return;
    const p = this.viewer.pages[this.viewer.current || 0]; if (!p) return;
    try {
      const im = await readImage(f), rg = this.viewer.region(p) || { css: [0, 0, p.w * p.css, p.h * p.css] };
      const cx = (rg.css[0] + rg.css[2] / 2) / p.css, cy = (rg.css[1] + rg.css[3] / 2) / p.css, k = Math.min((p.w * 0.5) / im.w, (p.h * 0.32) / im.h), w = im.w * k, ht = im.h * k;
      const x = Math.min(Math.max(4, cx - w / 2), p.w - w - 4), y = Math.min(Math.max(4, cy - ht / 2), p.h - ht - 4);
      await this.run(p.id, { type: 'addImage', file: im, quad: rectQuad([x, y, x + w, y + ht]) }, 'Ajout d\u2019image');
    } catch (e) { toast(e.code === 'image' ? 'Cette image n\u2019est pas lisible. Choisissez une photo JPEG, PNG ou HEIC.' : explain(e)); }
  }
  async replaceImage() { const s = this.sel, f = await this.choose(); if (f && s) this.swapImage(s.key, s.id, s.quad, f, false); }
  /** Nouvelle image dans l'ancien cadre : entière (par défaut) ou recadrée pour le remplir. */
  async swapImage(key, id, quad, file, fill) {
    const [a, b, , d] = quad, w = Math.hypot(b[0] - a[0], b[1] - a[1]), ht = Math.hypot(d[0] - a[0], d[1] - a[1]);
    try {
      const im = await readImage(file, fill ? w / ht : 0); let q = quad;
      if (!fill) {
        const k = Math.min(w / im.w, ht / im.h), nw = im.w * k, nh = im.h * k, u = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], v = [(d[0] - a[0]) / ht, (d[1] - a[1]) / ht];
        const P = (x, y) => [a[0] + u[0] * x + v[0] * y, a[1] + u[1] * x + v[1] * y], ox = (w - nw) / 2, oy = (ht - nh) / 2; q = [P(ox, oy), P(ox + nw, oy), P(ox + nw, oy + nh), P(ox, oy + nh)];
      }
      const ratio = Math.abs(im.w / im.h / (w / ht) - 1) > 0.03 || fill;
      await this.run(key, { type: 'replaceImage', image: id, file: im, quad: q }, 'Remplacement d\u2019image', { swap: ratio ? { file, quad, fill } : null });
    } catch (e) { toast(e.code === 'image' ? 'Cette image n\u2019est pas lisible. Choisissez une photo JPEG, PNG ou HEIC.' : explain(e)); }
  }
  toggleFill() { const s = this.sel; this.swapImage(s.key, s.id, s.swap.quad, s.swap.file, !s.swap.fill); }
  rotateImage() {
    const s = this.sel, q = s.item.quad, cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2;
    this.run(s.key, { type: 'moveImage', image: s.id, quad: q.map(([x, y]) => [cx - (y - cy), cy + (x - cx)]) }, 'Rotation d\u2019image');
  }

  // --- cache
  armDraw() {
    let d = null; const t = this.table;
    const down = (e) => { const el = e.target.closest('.page'); if (!el || e.button) return; const p = this.viewer.get(el.dataset.key); e.preventDefault(); t.setPointerCapture(e.pointerId); const a = this.viewer.toPage(p, e.clientX, e.clientY); d = { p, a, b: a, el: h('div', { class: 'sel cover draft' }) }; p.over.append(d.el); };
    const move = (e) => { if (!d) return; const b = this.viewer.toPage(d.p, e.clientX, e.clientY); d.b = { x: Math.min(Math.max(b.x, 0), d.p.w), y: Math.min(Math.max(b.y, 0), d.p.h) }; this.place(d.el, rectQuad([Math.min(d.a.x, d.b.x), Math.min(d.a.y, d.b.y), Math.max(d.a.x, d.b.x), Math.max(d.a.y, d.b.y)]), d.p); };
    const up = (e) => {
      if (!d) return; const k = d; d = null; k.el.remove();
      const q = [Math.min(k.a.x, k.b.x), Math.min(k.a.y, k.b.y), Math.max(k.a.x, k.b.x), Math.max(k.a.y, k.b.y)];
      if (e.type === 'pointercancel' || q[2] - q[0] < 4 || q[3] - q[1] < 3) return;
      this.dragged = true; setTimeout(() => { this.dragged = false; }, 80); this.setMode(null);
      this.run(k.p.id, { type: 'cover', quad: rectQuad(q) }, 'Cache').then((r) => { if (r && r.changed && !this.told) { this.told = true; toast('Zone masquée à l\u2019écran et à l\u2019impression. Ce qui est dessous reste dans le fichier.', { ms: 6500 }); } });
    };
    t.addEventListener('pointerdown', down); t.addEventListener('pointermove', move); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up);
    this.disarm = () => { t.removeEventListener('pointerdown', down); t.removeEventListener('pointermove', move); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up); };
  }
  async coverColor() {
    const s = this.sel;
    const v = await sheet('Couleur du cache', (close) => h('div', { class: 'grp colors large' }, ...[['', 'Couleur du fond'], ['#ffffff', 'Blanc'], ['#000000', 'Noir'], ['#f2f2f2', 'Gris clair'], ['#fff3b0', 'Jaune']].map(([c, l]) => h('button', { type: 'button', class: 'row', on: { click: () => close(c) } }, h('span', { class: 'dot', style: { '--c': c || 'transparent' } }), l))));
    if (v !== undefined) this.run(s.key, { type: 'moveCover', cover: s.id, quad: s.quad, color: v || undefined }, 'Cache');
  }

  // --- pages, titre, partage
  async openPages() {
    if (this.guard()) return;
    this.select(null); await this.queue;
    await pagesSheet(this); if (this.dead) return;
    this.sync(await call('state'));
  }
  async rename() {
    if (this.typer) return;
    const v = await askText('Renommer', { label: 'Nom du document', value: this.info.name }); if (v && v.trim()) this.setName(cleanName(v));
  }
  setName(n) { if (n === this.info.name) return; this.info.name = n; this.title.firstChild.textContent = n; store.save(this.info).catch(() => {}); }

  async share() {
    if (this.typer) this.endTyper(true);
    await this.queue; this.select(null);
    await shareSheet(this.info.name, { pdf: async () => { await this.flush(); return new Uint8Array(await store.bytes(this.id)); }, jpeg: (step) => drawn(this.pages, step) }, { pages: this.pages.length, text: () => this.words(), onName: (n) => this.setName(n), note: () => (this.info.plain ? 'L\u2019original était protégé par un mot de passe. Ce PDF modifié ne l\u2019est plus.' : '') });
  }

  // --- enregistrement automatique
  touch() { this.dirty = true; clearTimeout(this.sv); this.sv = setTimeout(() => this.flush(), 1200); }
  flush() {
    clearTimeout(this.sv);
    if (!this.dirty) return this.saving || Promise.resolve();
    this.dirty = false;
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      try {
        const bytes = await call('save'); const p = this.pages[0];
        const th = p ? await call('render', { key: p.id, scale: 360 / p.w }).catch(() => null) : null;
        Object.assign(this.info, { plain: this.info.plain || this.plain, size: bytes.length, pages: this.pages.length, modified: Date.now(), thumb: th ? thumbUrl(th) : this.info.thumb });
        await store.save(this.info, bytes); this.password = '';
      } catch (e) { console.error(e); this.dirty = true; toast(e && e.name === 'QuotaExceededError' ? 'Plus de place sur l\u2019appareil : exportez ce PDF, puis supprimez des documents.' : 'Enregistrement impossible pour le moment. Exportez le PDF pour ne rien perdre.', { ms: 8000 }); }
    });
    return this.saving;
  }

  key(e) {
    if (document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (this.typer) { if (k === 'escape') { e.preventDefault(); this.endTyper(false); } else if (mod && k === 'enter') { e.preventDefault(); this.endTyper(true); } return; }
    if (/^(input|textarea)$/i.test(e.target.tagName)) return;
    if (mod && k === 'z') { e.preventDefault(); this.history(e.shiftKey ? 'redo' : 'undo'); } else if (mod && k === 'y') { e.preventDefault(); this.history('redo'); }
    else if (k === 'escape') { if (this.mode) this.setMode(null); else this.select(null); }
    else if (this.sel && (k === 'delete' || k === 'backspace')) { e.preventDefault(); this.remove(); }
    else if (this.sel && k === 'enter' && this.sel.kind === 'text') { e.preventDefault(); this.openTyper('text'); }
    else if (this.sel && k.startsWith('arrow')) { e.preventDefault(); const d = e.shiftKey ? 10 : 1; this.moveBy(k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0); }
    else if (mod && (k === '+' || k === '=')) { e.preventDefault(); this.viewer.setZoom(this.viewer.z * 1.25); } else if (mod && k === '-') { e.preventDefault(); this.viewer.setZoom(this.viewer.z / 1.25); } else if (mod && k === '0') { e.preventDefault(); this.viewer.setZoom(1); }
  }
}

const loaded = new Set();
/** Affiche chaque police de la liste avec son propre dessin. */
function loadFace(f) {
  if (loaded.has(f.key)) return; loaded.add(f.key);
  const ff = new FontFace('mdf-' + f.key, `url(fonts/${f.faces.R.file})`); ff.load().then((x) => document.fonts.add(x)).catch(() => loaded.delete(f.key));
}
