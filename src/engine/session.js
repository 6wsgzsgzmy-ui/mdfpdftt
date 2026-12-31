// Séance de travail sur un document : ouverture, affichage, modifications, export.
// Aucune dépendance à l'interface : ce module tourne dans un Web Worker (et dans les tests).
import { EditableDoc } from './doc.js';
import { matchFamily } from './appfonts.js';
import { hexOf, rgbOf } from './color.js';
import * as E from './edit.js';
import * as A from './annots.js';
import { joinLines, unitQuad } from './layout.js';
import { apply } from './obj.js';

const fail = (code, message) => Object.assign(new Error(message || code), { code });

export class Session {
  constructor(pdfium, faces) { this.P = pdfium; this.faces = faces; this.live = new Map(); this.base = null; this.doc = null; }

  close() {
    for (const o of this.live.values()) this.P.close(o);
    this.live.clear(); this.P.close(this.base); this.base = null; this.doc = null; this.bytes = null;
  }

  /** Ouvre un PDF. Erreurs : motdepasse, format, protege. */
  open(bytes, password = '') {
    this.close();
    let base = this.P.open(bytes, password);
    const sec = this.P.security(base);
    this.info = { encrypted: sec.encrypted, locked: !sec.canEdit, unlocked: false };
    if (sec.encrypted && sec.canEdit) {
      bytes = this.P.rewrite(base); this.P.close(base); base = this.P.open(bytes); this.info.unlocked = true;
    }
    this.base = base; this.bytes = bytes;
    this.sizes = []; for (let i = 0; i < base.pages; i++) this.sizes.push(this.P.size(base, i));
    return { pages: this.pageList(), ...this.info };
  }

  /** L'analyse complète n'a lieu qu'au premier besoin : l'affichage reste immédiat. */
  async edit() {
    if (this.doc) return this.doc;
    if (this.info.locked) throw fail('protege');
    let doc = null;
    try { doc = await EditableDoc.open(this.bytes, this.faces); } catch { /* fichier abîmé : tentative de réparation */ }
    if (!doc || doc.pages.length !== this.base.pages) {
      const fixed = this.P.rewrite(this.base);
      doc = await EditableDoc.open(fixed, this.faces).catch(() => { throw fail('illisible'); });
      this.P.close(this.base); this.base = this.P.open(fixed);
    }
    this.doc = doc; this.bytes = null;
    this.ids0 = doc.pages.map((p) => p.id);
    return doc;
  }

  pageList() {
    if (!this.doc) return this.sizes.map(([w, h], i) => ({ id: 'o' + i, w, h, rev: 0 }));
    return this.doc.pages.map((p) => { const g = this.geom(p); return { id: this.key(p), w: g.w, h: g.h, rev: this.rev(p) }; });
  }
  // Les pages d'origine gardent le même identifiant avant et après l'analyse
  key(p) { const i = this.ids0.indexOf(p.id); return i >= 0 ? 'o' + i : 'n' + p.id; }
  rev(p) { if (p.origin !== null) return 0; if (!this.revs) this.revs = new WeakMap(); let r = this.revs.get(p.dict); if (!r) { r = this.revN = (this.revN || 0) + 1; this.revs.set(p.dict, r); } return r; }
  geom(p) { if (!this.geoms) this.geoms = new WeakMap(); let g = this.geoms.get(p.dict); if (!g) { g = E.geometry(this.doc.ctx, p.dict); this.geoms.set(p.dict, g); } return g; }
  index(key) { if (!this.doc) return +key.slice(1); return this.doc.pages.findIndex((p) => this.key(p) === key); }
  at(key) { const i = this.index(key); if (i < 0) throw fail('page'); return i; }

  // --- affichage
  source(p) {
    if (p.origin !== null && this.base) return [this.base, p.origin];
    return [this.liveDoc(p.dict), 0];
  }
  liveDoc(dict) {
    let o = this.live.get(dict);
    if (o) { this.live.delete(dict); this.live.set(dict, o); return o; }
    o = this.P.open(this.doc.renderBytes(dict)); this.live.set(dict, o);
    while (this.live.size > 4) { const [k, v] = this.live.entries().next().value; this.live.delete(k); this.P.close(v); }
    return o;
  }
  render(key, scale, rect) {
    let src;
    if (!this.doc) src = [this.base, +key.slice(1)];
    else { const i = this.index(key); if (i < 0) return null; src = this.source(this.doc.pages[i]); }
    return rect ? this.P.render(src[0], src[1], scale, ...rect) : this.P.render(src[0], src[1], scale);
  }

  // --- ce que l'interface peut sélectionner
  async model(key) {
    const doc = await this.edit(), i = this.at(key), m = doc.model(i), g = m.geom, V = ([x, y]) => apply(g.toView, x, y);
    const area = g.w * g.h;
    const units = m.units.map((u) => ({
      id: u.id, kind: 'text', quad: u.quad, text: u.text, size: u.style.em, color: hexOf(u.style.fill.rgb), align: u.align,
      font: u.style.font.label, key: matchFamily(u.style.font), bold: u.style.bold, italic: u.style.italic,
      lines: u.lines.map((l) => ({ text: l.text, quad: E.lineQuad(l, g) })), block: u.block.lines.length, blockQuad: u.block.lines.length > u.lines.length ? unitQuad(u.block.lines, g) : null, scan: u.invisible, rtl: u.rtl, unknown: u.unknown,
    })).filter((u) => { const b = E.bbox(u.quad); return b[2] > -20 && b[3] > -20 && b[0] < g.w + 20 && b[1] < g.h + 20; });
    const images = m.it.images.filter((im) => !im.hidden && im.quad).map((im) => {
      const q = im.quad.map(V), b = E.bbox(q);
      let vis = b;
      if (im.clip) { const c = E.bbox([[im.clip[0], im.clip[1]], [im.clip[2], im.clip[1]], [im.clip[2], im.clip[3]], [im.clip[0], im.clip[3]]].map(V)); vis = [Math.max(b[0], c[0]), Math.max(b[1], c[1]), Math.min(b[2], c[2]), Math.min(b[3], c[3])]; }
      const cropped = (vis[2] - vis[0]) * (vis[3] - vis[1]) < 0.97 * (b[2] - b[0]) * (b[3] - b[1]);
      return { id: im.id, kind: 'image', quad: upright(q), box: vis, cropped, w: im.w, h: im.h, mask: im.mask, background: (vis[2] - vis[0]) * (vis[3] - vis[1]) > 0.8 * area };
    }).filter((im) => im.box[2] - im.box[0] > 1.5 && im.box[3] - im.box[1] > 1.5);
    const covers = m.it.covers.map((c, id) => ({ id, kind: 'cover', quad: boxQuad(E.bbox(c.quad.map(V))) }));
    const annots = A.listAnnots(doc, doc.pages[i].dict, g);
    // Page numérisée dont le texte reste à reconnaître : rien d'écrit, ou très peu à côté d'une grande image
    const letters = units.reduce((n, u) => n + u.text.length, 0), seen = images.reduce((s, x) => s + Math.max(0, Math.min(g.w, x.box[2]) - Math.max(0, x.box[0])) * Math.max(0, Math.min(g.h, x.box[3]) - Math.max(0, x.box[1])), 0) / area;
    const unread = !units.some((u) => u.scan) && (letters < 8 ? images.length > 0 || m.it.paths.length > 30 : seen > 0.5 && letters < 200);
    return { key, w: g.w, h: g.h, units, images, covers, annots, unread, scan: images.some((x) => x.background) && !units.some((u) => !u.scan) };
  }

  /** Texte de tout le bloc auquel appartient une ligne (retours compris). */
  async blockText(key, unit) { const m = (await this.edit()).model(this.at(key)); return joinLines(m.units[unit].block.lines); }

  /** Texte d'une page dans l'ordre de lecture : une ligne par rangée (colonnes séparées par une tabulation), une ligne vide entre les blocs. */
  async words(key) {
    const m = (await this.edit()).model(this.at(key)), first = (u) => { for (const l of u.lines) for (const c of l.chars) if (c.g) return c.g; return null; };
    const list = m.units.filter((u) => u.text.trim()).map((u) => { const g = first(u); return { u, id: g ? g.show.id : 0, i: g ? g.i : 0, a: u.lines[0], z: u.lines[u.lines.length - 1] }; }).sort((a, b) => a.id - b.id || a.i - b.i);
    let out = '', p = null, from = 0, to = 0; // étendue de la rangée précédente
    for (const { u, a, z } of list) {
      const em = p && Math.max(a.em, p.z.em), row = p && a.key === p.z.key && Math.abs(a.t - p.z.t) < 0.45 * em && a.s0 > p.z.s0, gap = p ? p.z.t - a.t : 0;
      if (row) out += a.s0 - p.z.s1 < 0.6 * a.em ? ' ' : '\t'; else if (p) out += u.block === p.u.block || (a.key === p.z.key && gap > 0 && gap < 1.55 * em && a.s0 < to && a.s1 > from) ? '\n' : '\n\n';
      out += u.text; from = row ? Math.min(from, z.s0) : z.s0; to = row ? Math.max(to, z.s1) : z.s1; p = { u, z };
    }
    return out;
  }
  /** Texte brut de chaque page d'un fichier, sans l'ouvrir dans l'éditeur : pour la recherche. `bare` : la page montre quelque chose mais n'a pas de texte. */
  texts(bytes, password = '') {
    const o = this.P.open(bytes, password); try { return Array.from({ length: o.pages }, (_, i) => this.P.text(o, i)); } finally { this.P.close(o); }
  }

  // --- modifications
  async compute(key, op) {
    const doc = await this.edit(), i = this.at(key), m = doc.model(i), g = m.geom, page = doc.pages[i].dict;
    const M = (q) => E.quadToMatrix(g, q);
    switch (op.type) {
      case 'text': {
        const u = m.units[op.unit]; if (!u) throw fail('selection');
        const lines = op.scope === 'line' ? [u.lines[op.line || 0]] : op.scope === 'block' ? u.block.lines : u.lines;
        const o = { ...op, autoAlign: u.align, em0: u.style.em };
        if (op.dx || op.dy) { o.dx = g.fromView[0] * (op.dx || 0) + g.fromView[2] * (op.dy || 0); o.dy = g.fromView[1] * (op.dx || 0) + g.fromView[3] * (op.dy || 0); }
        if (u.invisible) { const b = E.unitBox(lines, g), t = this.sample(key, b, false, 0.9); o.scan = { ...t, face: matchFamily(u.style.font), paper: this.paper(key, b, t) }; }
        return E.editText(doc, page, m, lines, o);
      }
      case 'addText': return E.addText(doc, page, m, op);
      case 'moveImage': return E.moveImage(doc, page, m, m.it.images[op.image], M(this.unflip(m.it.images[op.image], g, op.quad)));
      case 'replaceImage': return E.replaceImage(doc, page, m, m.it.images[op.image], op.file, M(op.quad));
      case 'removeImage': return E.removeImage(doc, page, m, m.it.images[op.image]);
      case 'addImage': return E.addImage(doc, page, m, op.file, M(op.quad));
      case 'cover': return E.addCover(doc, page, m, op.quad, op.color || this.sample(key, E.bbox(op.quad), true).bg);
      case 'moveCover': return E.changeCover(doc, page, m, m.it.covers[op.cover], op.quad, op.color || this.sample(key, E.bbox(op.quad), true).bg);
      case 'removeAnnot': return { page: A.removeAnnot(doc, page, op.annot) };
      case 'moveAnnot': return { page: A.moveAnnot(doc, page, g, op.annot, op.quad) };
      case 'freeText': { // annotation de texte -> vrai texte de la page
        const p = A.removeAnnot(doc, page, op.annot); return E.addText(doc, p, m, op);
      }
      case 'check': return { page: page.clone(), objs: A.toggleCheck(doc, page, op.annot) };
      case 'field': { const r = await A.fillField(doc, page, op.annot, op.text); return { page: page.clone(), objs: r.objs, report: { missing: r.missing } }; }
      case 'read': return E.addReading(doc, page, m, op.read);
      case 'removeCover': return E.changeCover(doc, page, m, m.it.covers[op.cover], null);
      default: throw fail('operation');
    }
  }

  /** L'interface manipule l'image « à l'endroit » ; on restitue ici son éventuel retournement interne. */
  unflip(img, g, quad) {
    const q = img.quad.map(([x, y]) => apply(g.toView, x, y)), f = flips(q);
    return f.map((k) => quad[k]);
  }

  async apply(key, op, label) {
    const r = await this.compute(key, op);
    if (!r || !r.page) return { changed: false, report: r ? r.report : null };
    const doc = this.doc, i = this.at(key);
    doc.commit(doc.setPage(i, r.page), label || op.type, r.objs);
    let select = null;
    if (r.anchor) {
      const m = doc.model(i); let bd = 4;
      for (const u of m.units) for (const l of u.lines) for (const c of l.chars) { if (!c.g) continue; const d = Math.hypot(c.g.x - r.anchor.x, c.g.y - r.anchor.y); if (d < bd) { bd = d; select = { kind: 'text', id: u.id }; } }
    } else if (/Image$/.test(op.type) && op.type !== 'removeImage') {
      const m = await this.model(key), b = E.bbox(op.quad); let bd = 6;
      for (const im of m.images) { const c = E.bbox(im.quad), d = Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]) + Math.abs(c[2] - b[2]) + Math.abs(c[3] - b[3]); if (d < bd) { bd = d; select = { kind: 'image', id: im.id }; } }
    } else if (op.type === 'moveAnnot') select = { kind: 'annot', id: op.annot };
    else if (/cover$/i.test(op.type) && op.quad) { const n = doc.model(i).it.covers.length; select = { kind: 'cover', id: op.type === 'cover' ? n - 1 : op.cover }; }
    return { changed: true, report: r.report || null, select, ...this.state() };
  }

  /** Aperçu pendant la saisie : rien n'est enregistré dans l'historique. */
  async preview(key, op, scale, rect) {
    const r = await this.compute(key, op);
    if (!r || !r.page) return { image: this.render(key, scale, rect), report: r ? r.report : null };
    const put = (k) => { for (const x of r.objs || []) this.doc.ctx.assign(x[0], x[k]); };
    put(2); let o; try { o = this.P.open(this.doc.renderBytes(r.page)); } finally { put(1); }
    const g = this.geom(this.doc.pages[this.at(key)]), quad = r.frame ? r.frame.map(([x, y]) => apply(g.toView, x, y)) : null;
    try { return { image: rect ? this.P.render(o, 0, scale, ...rect) : this.P.render(o, 0, scale), report: r.report || null, quad }; } finally { this.P.close(o); }
  }

  state() { return { pages: this.pageList(), undo: this.doc ? this.doc.undoStack.length : 0, redo: this.doc ? this.doc.redoStack.length : 0 }; }
  undo() { const r = this.doc && this.doc.undo(); return { page: r ? r.page : null, ...this.state() }; }
  redo() { const r = this.doc && this.doc.redo(); return { page: r ? r.page : null, ...this.state() }; }

  // --- pages
  async pagesOp(op) {
    const doc = await this.edit(), id = (k) => doc.pages[this.at(k)].id;
    if (op.type === 'order') doc.reorder(op.keys.map(id));
    else if (op.type === 'delete') doc.removePages(op.keys.map(id));
    else if (op.type === 'rotate') doc.rotatePages(op.keys.map(id), op.by || 90);
    return this.state();
  }
  async insert(bytes, password, at, title) {
    const doc = await this.edit(), src = await this.load(bytes, password);
    doc.append(src, { at, title, label: 'Ajout de pages' });
    return this.state();
  }

  /** Charge un autre PDF pour le fusionner. */
  async load(bytes, password = '') {
    const o = this.P.open(bytes, password);
    try {
      const s = this.P.security(o);
      if (!s.canAssemble) throw fail('protege');
      if (s.encrypted) bytes = this.P.rewrite(o);
      let d = await EditableDoc.open(bytes, this.faces).catch(() => null);
      if (!d || d.pages.length !== o.pages) d = await EditableDoc.open(this.P.rewrite(o), this.faces).catch(() => { throw fail('illisible'); });
      return d;
    } finally { this.P.close(o); }
  }

  /** Nombre de pages et vignette d'un fichier, sans l'ouvrir dans l'éditeur. */
  peek(bytes, password = '', width = 240) {
    const o = this.P.open(bytes, password);
    try { const s = this.P.security(o), [w] = this.P.size(o, 0); return { pages: o.pages, encrypted: s.encrypted, canMerge: s.canAssemble, thumb: this.P.render(o, 0, width / w) }; } finally { this.P.close(o); }
  }

  async merge(files) {
    const dst = EditableDoc.empty(this.faces);
    for (const f of files) dst.append(await this.load(f.bytes, f.password), { title: f.name.replace(/\.pdf$/i, ''), outline: true });
    return { bytes: dst.save(), pages: dst.pages.length };
  }

  async save() { if (!this.doc) return this.bytes; return this.doc.save(); }
  async signed() { return (await this.edit()).signed(); }

  /** Couleur du papier le long d'une bande de texte, dans la zone affichée `b` : rend une fonction (coins de la bande, nombre de morceaux) -> couleurs, une seule si le papier est uni. */
  paper(key, b, { bg, fg }) {
    const g = this.geom(this.doc.pages[this.at(key)]), s = Math.min(2, 1400 / Math.max(g.w, g.h)), W = Math.round(g.w * s), H = Math.round(g.h * s), pad = 8 * s, back = rgbOf(bg).map((v) => v * 255), far = 0.4 * rgbOf(fg).reduce((t, v, c) => t + Math.abs(v * 255 - back[c]), 0), mid = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const x0 = Math.max(0, Math.floor(b[0] * s - pad)), y0 = Math.max(0, Math.floor(b[1] * s - pad)), w = Math.min(W, Math.ceil(b[2] * s + pad)) - x0, h = Math.min(H, Math.ceil(b[3] * s + pad)) - y0; let im = null;
    return (pts, n) => {
      if (w < 2 || h < 2) return [bg]; im = im || this.render(key, s, [x0, y0, w, h]); const [p, q, , r] = pts.map(([x, y]) => { const v = apply(g.toView, x, y); return [v[0] * s - x0, v[1] * s - y0]; }), tones = [];
      for (let k = 0; k < n; k++) {
        const px = []; for (let i = 0; i < 14; i++) for (let j = 0; j < 12; j++) { const e = (k + (i + 0.5) / 14) / n, f = (j + 0.5) / 12, x = Math.round(p[0] + (q[0] - p[0]) * e + (r[0] - p[0]) * f), y = Math.round(p[1] + (q[1] - p[1]) * e + (r[1] - p[1]) * f); if (x < 0 || y < 0 || x >= w || y >= h) continue; const o = (y * w + x) * 4; px.push([Math.abs(im.data[o] - back[0]) + Math.abs(im.data[o + 1] - back[1]) + Math.abs(im.data[o + 2] - back[2]), im.data[o], im.data[o + 1], im.data[o + 2]]); }
        if (!px.length) { tones.push(tones[k - 1] || back); continue; } px.sort((a, c) => a[0] - c[0]); const clear = px.filter((v) => v[0] < far), near = clear.length > 0.3 * px.length ? clear : px.slice(0, Math.ceil(px.length / 2)); tones.push([1, 2, 3].map((c) => mid(near.map((v) => v[c])))); // le papier, sans l'encre
      }
      const soft = tones.map((t, k) => t.map((v, c) => ((tones[k - 1] || t)[c] + 2 * v + (tones[k + 1] || t)[c]) / 4)), flat = [0, 1, 2].every((c) => Math.max(...soft.map((t) => t[c])) - Math.min(...soft.map((t) => t[c])) < 3);
      return flat ? [bg] : soft.map((t) => hexOf(t.map((v) => v / 255)));
    };
  }

  /** Couleurs du fond et de l'encre dans une zone affichée. `ring` : fond pris autour de la zone ; `deep` : part de l'écart au fond à partir de laquelle un point compte comme de l'encre. */
  sample(key, b, ring = false, deep = 0.72) {
    const i = this.at(key), g = this.geom(this.doc.pages[i]), s = Math.min(3, 1400 / Math.max(g.w, g.h)), pad = ring ? 5 : 1;
    const W = Math.round(g.w * s), H = Math.round(g.h * s);
    const x0 = Math.max(0, Math.floor((b[0] - pad) * s)), y0 = Math.max(0, Math.floor((b[1] - pad) * s)), x1 = Math.min(W, Math.ceil((b[2] + pad) * s)), y1 = Math.min(H, Math.ceil((b[3] + pad) * s));
    if (x1 - x0 < 2 || y1 - y0 < 2) return { bg: '#ffffff', fg: '#000000' };
    const im = this.render(key, s, [x0, y0, x1 - x0, y1 - y0]), d = im.data, h = new Map(), pw = Math.round(pad * s);
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      if (ring && x > pw && y > pw && x < im.w - pw && y < im.h - pw) continue;
      const k = (y * im.w + x) * 4, q = ((d[k] >> 4) << 8) | ((d[k + 1] >> 4) << 4) | (d[k + 2] >> 4);
      const e = h.get(q) || [0, 0, 0, 0]; e[0]++; e[1] += d[k]; e[2] += d[k + 1]; e[3] += d[k + 2]; h.set(q, e);
    }
    let bg = null; for (const e of h.values()) if (!bg || e[0] > bg[0]) bg = e;
    const B = [bg[1] / bg[0], bg[2] / bg[0], bg[3] / bg[0]];
    let mx = 0; for (let k = 0; k < d.length; k += 4) mx = Math.max(mx, Math.abs(d[k] - B[0]) + Math.abs(d[k + 1] - B[1]) + Math.abs(d[k + 2] - B[2]));
    let n = 0; const F = [0, 0, 0];
    for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - B[0]) + Math.abs(d[k + 1] - B[1]) + Math.abs(d[k + 2] - B[2]) > deep * mx) { n++; F[0] += d[k]; F[1] += d[k + 1]; F[2] += d[k + 2]; }
    const hx = (c) => hexOf(c.map((v) => v / 255));
    return { bg: hx(B), fg: mx > 90 && n ? hx(F.map((v) => v / n)) : '#000000' };
  }
}

const boxQuad = (b) => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
/** quad donné dans l'ordre du carré unité [bg, bd, hd, hg] -> ordre affiché [hg, hd, bd, bg], sans retournement. */
function flips(q) {
  const view = [q[3], q[2], q[1], q[0]]; // hg, hd, bd, bg selon l'image
  const [a, b, , d] = view, ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - a[0], vy = d[1] - a[1];
  if (ux * vy - uy * vx >= 0) return [0, 1, 2, 3]; // pas d'effet miroir
  return vy < 0 || (Math.abs(vy) < 1e-6 && ux > 0) ? [3, 2, 1, 0] : [1, 0, 3, 2];
}
function upright(q) {
  const view = [q[3], q[2], q[1], q[0]], f = flips(q), r = [];
  f.forEach((k, i) => { r[k] = view[i]; });
  return r;
}
