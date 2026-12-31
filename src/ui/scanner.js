// Scanner : cadrage en direct, prise de vue automatique, pages mises de côté au fur et à mesure.
import { btn, h, icon, pickFiles, plural, toast } from './dom.js';
import { Camera } from './camera.js';
import { scan, watch } from './engine.js';
import { explain } from './files.js';
import { freeName } from './library.js';
import * as store from './store.js';

const pref = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sans mémoire */ } } };
export { pref };
const HOLD = 850; // durée sans bouger avant la prise de vue automatique
const far = (a, b) => (a && b ? Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]))) : 9);
export const today = () => new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

let current = null;
/** Ferme le scanner sans rien perdre, par exemple quand on revient en arrière. */
export const leaveScanner = () => { if (current) current.end(true); };
/**
 * Ouvre l'appareil photo. `doc` : scan déjà commencé, à compléter.
 * Promesse : { doc, later } (`later` si on ferme sans terminer), ou null si aucune page n'a été prise.
 */
export function scanPages({ doc = null, folder = null } = {}) { return new Promise((resolve) => { current = new Scanner(doc, folder, (r) => { current = null; resolve(r); }); current.open(); }); }

class Scanner {
  constructor(doc, folder, done) { this.doc = doc; this.folder = folder; this.done = done; this.start0 = doc ? doc.shots.length : 0; this.queue = Promise.resolve(); this.pending = 0; this.auto = pref.get('scan-auto', '1') === '1'; this.seen = 0; this.best = 0; this.tries = 0; }

  open() {
    this.video = h('video', { playsinline: true, autoplay: true, muted: true, 'aria-hidden': 'true' }); this.video.muted = true; this.cam = new Camera(this.video);
    this.poly = h('polygon', { points: '' }); this.net = h('svg', { class: 'net', 'aria-hidden': 'true' }, this.poly);
    this.say = h('p', { class: 'say', role: 'status', 'aria-live': 'polite' }, 'Démarrage de l\u2019appareil photo…'); this.view = h('div', { class: 'eye' }, this.video, this.net, this.say);
    this.bAuto = h('button', { type: 'button', class: 'pill', 'aria-pressed': String(this.auto), on: { click: () => this.setAuto(!this.auto) } }, 'Auto');
    this.bLight = btn('', { icon: 'flash', aria: 'Flash', class: 'ib', click: () => this.light() }); this.bLight.hidden = true; this.bLight.setAttribute('aria-pressed', 'false');
    this.bZoom = h('button', { type: 'button', class: 'pill', hidden: true, 'aria-label': 'Grossir deux fois', on: { click: () => this.zoom() } }, '×2'); this.bZoom.setAttribute('aria-pressed', 'false');
    this.ring = h('svg', { viewBox: '0 0 84 84', 'aria-hidden': 'true' }, h('circle', { cx: 42, cy: 42, r: 39 })); this.bShoot = h('button', { type: 'button', class: 'shoot', 'aria-label': 'Prendre la page en photo', disabled: true, on: { click: () => this.shoot() } }, this.ring, h('i', {}));
    this.pile = h('div', { class: 'pile' }); this.bDone = h('button', { type: 'button', class: 'done', disabled: true, on: { click: () => this.end(false) } }, 'Terminer');
    this.el = h('dialog', { class: 'cam', 'aria-label': 'Scanner un document' }, h('header', {}, btn('', { icon: 'close', aria: 'Fermer le scanner', class: 'ib', click: () => this.end(true) }), h('span', { class: 'gap' }), btn('', { icon: 'image', aria: 'Choisir dans Photos', class: 'ib', click: () => this.library() }), this.bZoom, this.bAuto, this.bLight), this.view, h('footer', {}, this.pile, this.bShoot, this.bDone));
    this.el.addEventListener('cancel', (e) => { e.preventDefault(); this.end(true); });
    document.body.append(this.el); this.el.showModal(); this.drawPile();
    this.onVis = () => { if (document.visibilityState === 'hidden') { this.cam.stop(); this.live = false; } else if (!this.over && !this.ending && !this.live && !this.panel) this.power(); }; document.addEventListener('visibilitychange', this.onVis);
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { if (this.over) l.release(); else this.awake = l; }).catch(() => {});
    this.power(); this.paint();
  }

  async power() {
    if (this.starting) return; this.starting = true; let again = false;
    try {
      // L'app est passée derrière une autre pendant le démarrage : on recommence une fois revenue.
      if (!(await this.cam.start())) { again = document.visibilityState === 'visible'; return; } if (this.over || this.ending) { this.cam.stop(); return; }
      this.live = true; this.problem(null); this.bShoot.disabled = false; this.bLight.hidden = !this.cam.canLight; this.bZoom.hidden = !this.cam.canZoom; this.since = this.lost = performance.now(); this.tell('Cadrez une page'); clearTimeout(this.timer); this.loop();
    } catch (e) { console.warn(e); if (!this.over) this.problem(e.code); } finally { this.starting = false; if (again && !this.over && !this.ending) this.power(); }
  }
  /** Sans appareil photo, on peut toujours passer par celui d'iOS ou par une photo existante. */
  problem(code) {
    if (this.panel) { this.panel.remove(); this.panel = null; } this.el.classList.toggle('halt', !!code); if (!code) return;
    this.live = false; this.bShoot.disabled = true; this.quad = this.shown = null;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), t = {
      refus: ['L\u2019appareil photo est bloqué', ios ? 'Autorisez-le dans Réglages, Apps, Safari, Appareil photo, puis rouvrez l\u2019app.' : 'Autorisez-le dans les réglages du navigateur, puis touchez Réessayer.'],
      'sans-camera': ['Aucun appareil photo trouvé', 'Choisissez une photo de votre document : elle sera redressée et nettoyée de la même façon.'],
      figee: ['L\u2019image s\u2019est arrêtée', 'Touchez Réessayer pour relancer l\u2019appareil photo.'],
    }[code] || ['L\u2019appareil photo ne répond pas', 'Une autre app l\u2019utilise peut-être. Fermez-la, puis touchez Réessayer.'];
    this.panel = h('div', { class: 'panel', role: 'alert' }, h('h2', {}, t[0]), h('p', {}, t[1]), code !== 'sans-camera' && h('button', { type: 'button', class: 'big primary', on: { click: () => { this.tries = 0; this.power(); } } }, 'Réessayer'), ios && h('button', { type: 'button', class: 'big', on: { click: () => this.library(true) } }, icon('scan'), h('span', {}, 'Utiliser l\u2019app Appareil photo')), h('button', { type: 'button', class: 'big', on: { click: () => this.library() } }, icon('image'), h('span', {}, 'Choisir dans Photos')));
    this.view.append(this.panel);
  }

  // --- repérage en direct
  loop() {
    if (this.over || !this.live) return; const t0 = performance.now(), next = (ms) => { this.timer = setTimeout(() => this.loop(), ms); };
    if (this.held) { next(60); return; }
    // iOS laisse parfois la vidéo noire ou figée, surtout au retour dans l'app : on relance.
    if (this.cam.idle > 3000) { this.live = false; if (this.tries++ < 2) this.power(); else this.problem('figee'); return; }
    const f = this.cam.small(); if (!f) { next(80); return; }
    watch('track', { data: f.data.buffer, w: f.w, h: f.h, last: this.taken }, [f.data.buffer]).then((r) => this.see(r)).catch((e) => console.warn(e)).finally(() => next(Math.max(15, 75 - (performance.now() - t0))));
  }
  see(r) {
    if (this.over || this.held || !this.live) return; const now = performance.now(), ok = r.quad && r.score > 0.2 && r.area > 0.06, v = this.video, tall = v.videoHeight / v.videoWidth;
    this.lum = r.lum; if (!ok) { this.seen = 0; if (now - this.lost > 220) this.fresh = true; if (now - this.lost > 450) { this.quad = null; this.sig = null; } if (!this.quad) this.progress(0); this.guide(now); return; }
    this.tries = 0; this.lost = now; this.seen++; if (this.seen < 2 && !this.quad) return;
    const q = r.quad.map(([x, y]) => [x, y]), sq = r.quad.map(([x, y]) => [x, y * tall]); this.quad = q; this.at = sq; this.sig = r.sig; this.area = r.area;
    if (far(sq, this.anchor) > 0.028) { this.anchor = sq; this.since = now; }
    this.best = Math.max(this.best * 0.96, r.sharp); this.blurred = r.sharp < 0.6 * this.best;
    // Après une prise, on attend que la feuille change : partie, déplacée, puis différente de la précédente.
    if (this.spot && far(sq, this.spot) > 0.07) this.fresh = true; this.again = !!this.taken && (!this.fresh || r.same > 0.42); this.cut = r.quad.some(([x, y]) => x < 0.006 || y < 0.006 || x > 0.994 || y > 0.994); this.near = r.area > 0.14;
    const good = r.score > 0.36 && this.near && !this.cut && !this.blurred && !this.again && r.lum > 24, p = good ? Math.min(1, (now - this.since) / HOLD) : 0; if (!good) this.since = Math.max(this.since, now - HOLD * 0.35);
    this.progress(this.auto ? p : 0); this.guide(now); if (this.auto && p >= 1) this.shoot(true);
  }
  guide(now) {
    let t;
    if (this.pause && now < this.pause) return;
    if (this.lum < 24) t = this.cam.canLight && !this.cam.light ? 'Il fait trop sombre\u00a0: allumez le flash' : 'Il fait trop sombre';
    else if (!this.quad) t = now - this.lost > 5000 ? 'Bords introuvables\u00a0: posez la page sur un fond plus foncé, ou touchez le bouton' : 'Cadrez une page';
    else if (this.again) t = 'Page prise. Passez à la suivante.';
    else if (this.cut) t = 'Reculez un peu\u00a0: la page dépasse';
    else if (!this.near) t = 'Rapprochez-vous';
    else t = this.auto ? 'Ne bougez plus' : 'Touchez le bouton pour prendre la page';
    this.tell(t);
  }
  tell(t) { if (this.said === t) return; this.said = t; this.say.textContent = t; }
  progress(p) { this.ring.style.setProperty('--p', String(p)); this.el.classList.toggle('lock', p > 0); }

  /** Contour bleu, posé en douceur sur la page. */
  paint() {
    if (this.over) return; requestAnimationFrame(() => this.paint());
    if (this.held) return; const q = this.quad, v = this.video; if (!q || !v.videoWidth) { if (this.shown) { this.shown = null; this.poly.setAttribute('points', ''); } return; }
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; if (!this.shown || far(q, this.shown) > 0.25) this.shown = q.map((p) => p.slice()); else for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) this.shown[i][k] += (q[i][k] - this.shown[i][k]) * (calm ? 1 : 0.3);
    const b = this.box(); this.poly.setAttribute('points', this.shown.map((p) => `${(b.x + p[0] * b.w).toFixed(1)},${(b.y + p[1] * b.h).toFixed(1)}`).join(' '));
  }
  /** Place de l'image vidéo dans son cadre : on voit tout ce qui sera pris. */
  box() { const v = this.video, W = this.view.clientWidth, H = this.view.clientHeight, k = Math.min(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, hh = v.videoHeight * k; return { x: (W - w) / 2, y: (H - hh) / 2, w, h: hh }; }

  // --- prise de vue
  async shoot() {
    if (this.held || !this.live || this.over) return; this.held = true; this.bShoot.disabled = true; this.tell('Ne bougez plus');
    const ref = this.cam.small(240), fresh = this.quad && performance.now() - this.lost < 500, hint = fresh ? this.quad : null, sig = this.sig;
    this.el.classList.add('flash'); setTimeout(() => this.el.classList.remove('flash'), 180);
    try {
      const spare = this.cam.frame(), b = await this.cam.photo(); if (this.over || this.ending) return; if (!b && !spare) throw new Error('image absente'); this.taken = sig; this.spot = sig && this.at; this.fresh = !sig; this.anchor = null; this.add({ blob: b, spare, ref, hint });
      this.pause = performance.now() + 900; this.tell('Page prise');
    } catch (e) { if (!this.ending) { console.warn(e); toast('La photo n\u2019a pas pu être prise. Réessayez.'); } } finally { this.held = false; this.bShoot.disabled = !this.live; this.progress(0); this.since = performance.now(); this.lost = performance.now(); }
  }
  add(o) { this.pending++; this.queue = this.queue.then(() => this.keep(o)).catch((e) => { console.error(e); toast(explain(e), { ms: 6000 }); }).finally(() => { this.pending--; this.drawPile(); }); this.drawPile(); }
  async keep({ blob, spare, ref, hint }) {
    if (!this.doc) { const now = Date.now(); this.doc = { id: store.newId(), kind: 'images', draft: true, name: await freeName('Scan du ' + today()), created: now, modified: now, pages: 0, size: 0, thumb: '', shots: [] }; if (this.folder) this.doc.folder = this.folder; }
    const id = store.newId(), bytes = blob && await blob.arrayBuffer(), raw = (f) => f && { data: f.data.buffer, w: f.w, h: f.h }, zoom = ref ? this.cam.zoom : 1;
    const r = await scan('take', { id, bytes, type: blob && blob.type, spare: raw(spare), ref: raw(ref), hint, zoom, filter: this.doc.filter }, spare ? [spare.data.buffer] : []);
    const s = { ...r.shot, thumb: r.view.thumb }; if (zoom !== 1) s.zoom = zoom; this.doc.shots.push(s); this.doc.pages = this.doc.shots.length; this.doc.modified = Date.now(); this.doc.thumb = this.doc.shots[0].thumb;
    await store.put(this.doc, [[`${this.doc.id}/${id}/src`, r.src || bytes]]); store.persist(); this.fly(s.thumb, r.view);
  }
  async library(native = false) {
    this.held = true; // l'appareil photo peut se figer derrière la fenêtre d'iOS
    const f = native ? await new Promise((ok) => { const i = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { position: 'fixed', left: '-99px', opacity: '0' } }); i.addEventListener('change', () => { ok(Array.from(i.files)); i.remove(); }); i.addEventListener('cancel', () => { ok([]); i.remove(); }); this.el.append(i); i.click(); }) : await pickFiles('image/*', true);
    this.cam.last = performance.now(); this.held = false; for (const x of f) this.add({ blob: x });
    if (f.length) this.tell(f.length > 1 ? `Traitement de ${f.length} photos…` : 'Traitement de la photo…');
  }

  // --- pile des pages prises
  drawPile() {
    if (!this.pile) return; const n = this.doc ? this.doc.shots.length : 0, last = n ? this.doc.shots[n - 1] : null;
    this.pile.replaceChildren(...(last ? [h('button', { type: 'button', class: 'top' + (n > 1 ? ' many' : ''), 'aria-label': `Voir ${plural(n, 'page prise', 'pages prises')}`, on: { click: () => this.end(false) } }, h('img', { src: last.thumb, alt: '' }), h('b', {}, String(n)))] : []), this.pending ? h('span', { class: 'spin', role: 'img', 'aria-label': 'Traitement en cours' }) : '');
    this.bDone.disabled = !n && !this.pending; this.bDone.classList.toggle('ready', n > 0 || this.pending > 0);
  }
  /** La page nettoyée rejoint la pile : on voit tout de suite le résultat. */
  fly(src, view) {
    this.drawPile(); if (this.over || matchMedia('(prefers-reduced-motion: reduce)').matches) return; const to = this.pile.querySelector('.top img'); if (!to) return;
    const a = this.view.getBoundingClientRect(), k = Math.min(a.width * 0.62 / view.w, a.height * 0.62 / view.h), w = view.w * k, hh = view.h * k, img = h('img', { class: 'fly', src, alt: '', style: { width: w + 'px', height: hh + 'px', left: a.left + (a.width - w) / 2 + 'px', top: a.top + (a.height - hh) / 2 + 'px' } });
    const b = to.getBoundingClientRect(), s = Math.max(b.width / w, 0.05); this.el.append(img); to.style.opacity = '0';
    const run = img.animate([{ transform: 'scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.2 }, { transform: 'none', opacity: 1, offset: 0.55 }, { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px, ${b.top + b.height / 2 - a.top - a.height / 2}px) scale(${s})`, opacity: 1 }], { duration: 900, easing: 'cubic-bezier(.4,0,.2,1)' });
    const stop = () => { img.remove(); to.style.opacity = ''; }; run.onfinish = stop; run.oncancel = stop;
  }

  // --- réglages
  setAuto(on) { this.auto = on; pref.set('scan-auto', on ? '1' : '0'); this.bAuto.setAttribute('aria-pressed', String(on)); this.since = performance.now(); this.pause = performance.now() + 1600; this.tell(on ? 'La photo se prend toute seule' : 'Touchez le bouton pour prendre la page'); }
  async light() { const on = !this.cam.light, ok = await this.cam.setLight(on); if (!ok) toast('Le flash n\u2019est pas disponible.'); this.bLight.setAttribute('aria-pressed', String(this.cam.light)); }
  async zoom() { await this.cam.setZoom(this.cam.zoom === 1 ? 2 : 1); this.bZoom.setAttribute('aria-pressed', String(this.cam.zoom !== 1)); this.quad = null; }

  /** Fin du scan : on attend les pages en cours de traitement. `later` : fermeture sans passer à la relecture. */
  async end(later) {
    if (this.over || this.ending) return; this.ending = true; this.live = false; clearTimeout(this.timer); this.cam.stop(); this.bShoot.disabled = this.bDone.disabled = true; if (this.pending) this.tell('Traitement de la dernière page…');
    await this.queue; this.over = true; document.removeEventListener('visibilitychange', this.onVis); if (this.awake) this.awake.release().catch(() => {}); watch.rest();
    this.el.close(); this.el.remove(); const n = this.doc ? this.doc.shots.length : 0; this.done(n ? { doc: this.doc, later, added: n - this.start0 } : null);
  }
}
