// Modification d'une page : réécrit uniquement les opérateurs concernés, le reste du flux
// est conservé à l'octet près. Le texte supprimé est réellement retiré du fichier.
import { Dict, Name } from './lexer.js';
import { FAMILY, faceId, similarFace } from './appfonts.js';
import { addSteps, dropSteps, planShift } from './flow.js';
import { bboxOf, pageGeometry } from './interpret.js';
import { ALIGN, markerEnd, showTag, unitQuad } from './layout.js';
import { rgbOf } from './color.js';
import { TAG, facesOf, fontOf, layer, place } from '../ocr/layer.js';
import {
  IDENT, N, PDFArray, PDFDict, PDFHexString, PDFNumber, PDFRawStream, apply, concat, deref, fmt, fmtM, get, invert, latin1, mul, nameOf, numsOf, pdfName,
} from './obj.js';

const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const hex = (b) => { let s = ''; for (const x of b) s += x.toString(16).padStart(2, '0'); return s; };

/* ------------------------------------------------------------------ */
/* Assemblage d'une page modifiée                                      */
/* ------------------------------------------------------------------ */
export class PageEdit {
  constructor(doc, page, it) {
    this.doc = doc; this.ctx = doc.ctx; this.page = page; this.it = it;
    this.patches = new Map(); this.resd = new Map(); this.tails = new Map(); this.done = new Set(); this.out = null;
    this.dropped = new Map(); this.gone = new Map(); this.lost = new Map(); this.holes = new Map(); this.fresh = new Map(); this.next = idsOf(it);
  }

  patch(c, start, end, data) {
    let l = this.patches.get(c); if (!l) this.patches.set(c, (l = []));
    l.push({ start, end, data, k: l.length });
  }

  tail(c, data) { this.tails.set(c, (this.tails.get(c) || '') + data); }

  sub(c, kind) {
    let r = this.resd.get(c);
    if (!r) { r = { dict: c.res ? c.res.clone() : this.ctx.obj({}), subs: {} }; this.resd.set(c, r); }
    if (!r.subs[kind]) {
      const cur = get(this.ctx, r.dict, kind);
      r.subs[kind] = cur instanceof PDFDict ? cur.clone() : this.ctx.obj({});
      r.dict.set(N(kind), r.subs[kind]);
    }
    return r.subs[kind];
  }

  /** Nom de ressource pour `ref` dans le contexte c (créé si besoin). */
  name(c, kind, ref, hint) {
    const r = this.resd.get(c);
    const cur = r && r.subs[kind] ? r.subs[kind] : get(this.ctx, c.res, kind);
    if (cur instanceof PDFDict) for (const [k, v] of cur.entries()) if (v === ref) return nameOf(k);
    const s = this.sub(c, kind);
    let i = 0, n; do { n = hint + i++; } while (s.get(N(n)));
    s.set(N(n), ref);
    return n;
  }

  fontName(c, st) {
    if (st.app) return this.name(c, 'Font', this.doc.faceRef(st.app), 'MDF');
    if (st.ctx === c) return st.name;
    let ref = st.pdf.ref;
    if (!ref) { ref = st.pdf.sharedRef || (st.pdf.sharedRef = this.ctx.register(st.pdf.dict)); }
    return this.name(c, 'Font', ref, 'MDFd');
  }

  /** Retire des glyphes de leurs opérateurs, sans déplacer ceux qui restent (écrit une seule fois, à la fin). */
  removeGlyphs(set) {
    for (const g of set) {
      const s = g.show; let l = this.gone.get(s);
      if (!l) { this.gone.set(s, (l = new Set())); for (const m of s.marks || []) if (m.actual) this.stripActualText(m); }
      l.add(g);
    }
  }

  /** Un dessin disparaît : décompte par groupe q…Q, pour retirer en entier ceux que l'app avait écrits. */
  lose(x) { for (let l = x.level; l; l = l.parent) this.lost.set(l, (this.lost.get(l) || 0) + 1); }
  settle() {
    for (const [sh, gs] of this.gone) { this.patch(sh.ctx, sh.start, sh.end, rewriteShow(sh, gs)); if (gs.size === sh.glyphs.length) this.lose(sh); }
    this.gone.clear();
    for (const [l, n] of this.lost) if (l.own && l.close !== null && n === l.paints) { if (!this.holes.has(l.ctx)) this.holes.set(l.ctx, []); this.holes.get(l.ctx).push([l.open, l.close]); this.patch(l.ctx, l.close, l.close, ''); }
  }

  /** Marque des lignes laissées telles quelles, sans toucher à leurs opérateurs. Faux si l'un d'eux sert aussi à une autre ligne. */
  markLines(list) {
    const todo = [];
    for (const [L, mark] of list) {
      const own = new Set(L.glyphs); for (const r of L.shadows) for (const g of r.glyphs) own.add(g);
      for (const sh of new Set(Array.from(own, (g) => g.show))) {
        if (sh.glyphs.some((g) => !own.has(g) && g.g.uni !== ' ')) return false;
        todo.push([sh, mark]);
      }
    }
    todo.sort((a, b) => a[0].id - b[0].id);
    for (const [sh, mark] of todo) { this.patch(sh.ctx, sh.start, sh.start, '\n' + mark); this.patch(sh.ctx, sh.end, sh.end, '\nEMC\n'); }
    return true;
  }

  // Un /ActualText laisserait l'ancien texte dans le fichier (copie, recherche).
  stripActualText(m) {
    if (this.done.has(m)) return;
    this.done.add(m);
    let mcid = null;
    if (m.prop instanceof Dict) mcid = m.prop.get('MCID');
    else if (m.prop instanceof Name) { const d = get(this.ctx, get(this.ctx, m.ctx.res, 'Properties'), m.prop.n); const v = get(this.ctx, d, 'MCID'); if (v instanceof PDFNumber) mcid = v.asNumber(); }
    this.patch(m.ctx, m.start, m.end, `${pdfName(m.tag)} <<${typeof mcid === 'number' ? `/MCID ${mcid}` : ''}>> BDC`);
  }

  removeThin(t) {
    if (this.done.has(t)) return;
    this.done.add(t); this.patch(t.ctx, t.start, t.end, ''); this.lose(t);
  }

  /** Meilleur endroit pour dessiner près de `anchor` sans être rogné par un détourage. */
  target(anchor, bbox, em = 10) {
    const m = 0.3 * em + 0.5;
    const fits = (g) => !g.clip || (bbox[0] >= g.clip[0] - m && bbox[1] >= g.clip[1] - m && bbox[2] <= g.clip[2] + m && bbox[3] <= g.clip[3] + m);
    let c = anchor.ctx, bt = anchor.bt, level = anchor.level, own = null;
    for (let l = level; l; l = l.parent) if (l.own) own = l; // à la suite du groupe de l'app, jamais dedans
    if (own && own.close !== null && fits(own.saved) && invert(own.saved.ctm)) return { c, pos: own.close, gs: own.saved };
    if (bt && bt.etEnd != null && fits(bt.after) && invert(bt.after.ctm)) return { c, pos: bt.etEnd, gs: bt.after };
    if (!bt && anchor.end != null && fits(anchor.gs) && invert(anchor.gs.ctm)) return { c, pos: anchor.end, gs: anchor.gs };
    for (;;) {
      for (let l = level; l && l.parent; l = l.parent) {
        if (l.close == null) break;
        if (fits(l.saved) && invert(l.saved.ctm)) return { c, pos: l.close, gs: l.saved };
      }
      if (!c.parent) return { c, pos: null, gs: { ctm: IDENT, clip: null, ca: 1 } };
      if (fits(c.gs0)) return { c, pos: null, gs: c.gs0 };
      if (fits(c.doGs) && invert(c.doGs.ctm)) return { c: c.parent, pos: c.doEnd, gs: c.doGs };
      level = c.doLevel; c = c.parent;
    }
  }

  put(t, data) { if (t.pos == null) this.tail(t.c, data + '\n'); else this.patch(t.c, t.pos, t.pos, '\n' + data + '\n'); }

  build(c) {
    const tail = this.tails.get(c);
    let pre = '', post = '';
    if (tail) {
      if (c.openText) post += '\nET';
      for (let i = 0; i < c.openMarks; i++) post += '\nEMC';
      for (let i = 0; i < c.unclosed; i++) post += '\nQ';
      if (c.dirty || c.underflow.length || c.unclosed) { pre = 'q\n'; post += '\nQ'; for (const [a, b] of c.underflow) this.patch(c, a, b, ''); }
      post += '\n' + tail;
    }
    const holes = this.holes.get(c) || [], ps = (this.patches.get(c) || []).filter((x) => !holes.some(([a, b]) => (x.end > x.start ? x.start >= a && x.end <= b : x.start > a && x.start < b)))
      .concat(holes.map(([start, end]) => ({ start, end, data: '', k: 1e9 }))).sort((a, b) => a.start - b.start || a.end - b.end || a.k - b.k);
    const parts = [latin1(pre)];
    let p = 0;
    for (const x of ps) {
      if (x.start < p && x.end > x.start) continue; // chevauchement : déjà réécrit
      if (x.start > p) { parts.push(c.bytes.subarray(p, x.start)); p = x.start; }
      parts.push(typeof x.data === 'string' ? latin1(x.data) : x.data);
      if (x.end > p) p = x.end;
    }
    parts.push(c.bytes.subarray(p), latin1(post));
    return concat(parts);
  }

  /** Retire des ressources une image qui n'est plus dessinée, pour qu'elle disparaisse du fichier. */
  dropXObject(c, name) { if (!this.dropped.has(c)) this.dropped.set(c, new Set()); this.dropped.get(c).add(name); }

  finish() {
    const { ctx } = this;
    this.settle();
    const set = new Set([...this.patches.keys(), ...this.resd.keys(), ...this.tails.keys()]);
    for (const c of [...set]) for (let p = c.parent; p; p = p.parent) set.add(p);
    const page = this.out || this.page.clone();
    for (const c of [...set].sort((a, b) => b.depth - a.depth)) {
      const bytes = this.build(c);
      for (const n of this.dropped.get(c) || []) {
        const used = this.it.images.some((i) => i.ctx.res === c.res && i.name === n && !this.done.has(i)) || this.it.ctxs.some((x) => x.res === c.res && x !== c && x.inheritsRes);
        if (!used) this.sub(c, 'XObject').delete(N(n));
      }
      const res = this.resd.get(c);
      const resRef = res ? ctx.register(res.dict) : null;
      if (!c.parent) {
        page.set(N('Contents'), ctx.register(ctx.flateStream(bytes, {})));
        if (resRef) page.set(N('Resources'), resRef);
      } else {
        const st = ctx.flateStream(bytes, {});
        const d = c.stream.dict.clone();
        for (const k of ['Length', 'Filter', 'DecodeParms', 'DL']) d.delete(N(k));
        for (const [k, v] of st.dict.entries()) d.set(k, v);
        if (resRef) d.set(N('Resources'), resRef);
        const ref = ctx.register(PDFRawStream.of(d, st.contents));
        this.patch(c.parent, c.doStart, c.doEnd, `${pdfName(this.name(c.parent, 'XObject', ref, 'MDFx'))} Do`);
        // Forme d'origine : à retirer des ressources si plus rien ne la dessine
        const still = this.it.ctxs.some((x) => x !== c && x.parent && x.parent.res === c.parent.res && x.name === c.name && !set.has(x));
        if (!still && c.name) this.sub(c.parent, 'XObject').delete(N(c.name));
      }
    }
    return page;
  }
}

function rewriteShow(sh, gone) {
  const pre = sh.op === "'" ? 'T* ' : sh.op === '"' ? `${fmt(sh.extra[0])} Tw ${fmt(sh.extra[1])} Tc T* ` : '';
  const out = []; let run = [], adj = 0, any = false;
  const flush = () => { if (run.length) { out.push('<' + hex(run) + '>'); run = []; } };
  for (const it of sh.items) {
    if (typeof it === 'number') { adj += it; continue; }
    if (gone.has(it)) { adj -= it.g.w * 1000 + ((sh.Tc + (it.g.space ? sh.Tw : 0)) * 1000) / sh.size; continue; }
    if (Math.abs(adj) > 1e-4) { flush(); out.push(fmt(adj, 3)); }
    adj = 0; any = true;
    run.push(...sh.font.bytesOf(it.g));
  }
  flush();
  if (sh.dependent && Math.abs(adj) > 1e-4) out.push(fmt(adj, 3));
  if (!any && !sh.dependent) return pre.trim();
  return out.length ? pre + '[' + out.join(' ') + '] TJ' : pre.trim();
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */
const styleCache = new WeakMap();
function styleOf(sh) {
  let s = styleCache.get(sh);
  if (!s) {
    const [a, b, c, d] = sh.lin, l = Math.hypot(a, b) || 1, det = a * d - b * c;
    const u = [a / l, b / l], sg = det < 0 ? -1 : 1, n = [-u[1] * sg, u[0] * sg];
    s = {
      pdf: sh.font, name: sh.fontName, ctx: sh.ctx, size: sh.size, Tz: sh.Tz, lin: sh.lin, ux: l, ny: Math.abs(c * n[0] + d * n[1]) || 1,
      fill: sh.fill, stroke: sh.stroke, Tr: sh.Tr, lw: sh.lw, ca: sh.ca, caGs: sh.caGs, Tc: sh.Tc, Tw: sh.Tw,
      bold: sh.font.bold, italic: sh.font.italic,
    };
    s.em = s.size * s.ny * sh.font.emScale;
    styleCache.set(sh, s);
  }
  return s;
}

function colorOps(col, st, c, stroke) {
  if (col) return `${rgbOf(col).map((v) => fmt(v, 4)).join(' ')} ${stroke ? 'RG' : 'rg'}`;
  const f = stroke ? st.stroke : st.fill;
  if (f.device && !stroke) return f.ops;
  if (f.ctx === c) return f.ops;
  if (stroke && f.device && f.ctx) return f.ops;
  return `${(f.rgb || [0, 0, 0]).map((v) => fmt(v, 4)).join(' ')} ${stroke ? 'RG' : 'rg'}`;
}

/** Marque d'une ligne écrite par l'app (voir showTag). U nul : ligne sans identité, même à l'intérieur d'une autre marque. */
const REST = { V: 0, K: 0, L: 0, R: 0, S: [] }; // rien de décalé
const group = (ops) => `q\n/MDFbloc BMC\n${ops}EMC\nQ`; // tout ce que l'app écrit d'un coup
const markOf = (t) => (t ? `/MDFtexte <</U ${t.U}${Array.from('PEBAWVKLR').map((k) => (t[k] ? `/${k} ${fmt(t[k], 2)}` : '')).join('')}${t.S && t.S.length ? `/S [${t.S.flat().map((v) => fmt(v, 2)).join(' ')}]` : ''}>> BDC\n` : '');
/** Numéros encore libres sur la page. */
function idsOf(it) { let n = 0; for (const sh of it.shows) { const t = showTag(sh); if (t) n = Math.max(n, t.U, t.B); } return () => ++n; }

/** Opérateurs dessinant des segments de glyphes positionnés en coordonnées de page. */
function emitSegments(edit, t, segs, u, n) {
  const inv = invert(t.gs.ctm);
  let mark = segs[0].mark || '', last = null, lastCol = null, lastFont = null, s = mark + 'BT\n0 Tc 0 Tw 0 Ts\n';
  for (const sg of segs) {
    const st = sg.st, mk = sg.mark || '';
    if (mk !== mark) { s += 'ET\n' + (mark ? 'EMC\n' : '') + mk + 'BT\n'; mark = mk; }
    if (st !== last) {
      const f = `${pdfName(edit.fontName(t.c, st))} ${fmt(st.size)} Tf ${fmt(st.Tz * 100, 3)} Tz ${st.Tr === 3 || st.Tr === 7 || st.Tr > 3 ? 0 : st.Tr} Tr`;
      if (f !== lastFont) { s += f + '\n'; lastFont = f; }
      let col = colorOps(st.color, st, t.c, false);
      if (st.Tr === 1 || st.Tr === 2) col += ' ' + colorOps(st.color, st, t.c, true) + ` ${fmt(st.lw)} w`;
      if (col !== lastCol) { s += col + '\n'; lastCol = col; }
      if (st.ca !== undefined && Math.abs(st.ca - (t.gs.ca ?? 1)) > 1e-3) {
        const g = st.ctx === t.c && st.caGs ? st.caGs : edit.name(t.c, 'ExtGState', edit.ctx.register(edit.ctx.obj({ Type: 'ExtGState', ca: st.ca })), 'MDFg');
        s += `${pdfName(g)} gs\n`;
      }
      last = st;
    }
    const g0 = sg.glyphs[0];
    const P = (x) => [x.s * u[0] + x.t * n[0], x.s * u[1] + x.t * n[1]];
    const [x, y] = P(g0);
    s += fmtM(mul([...st.lin, x, y], inv)) + ' Tm [';
    const unit = (st.ux * st.Tz * st.size) / 1000;
    let pos = g0.s, run = [];
    for (const g of sg.glyphs) {
      const N1 = -(g.s - pos) / unit;
      if (Math.abs(N1) >= 0.4) { const w = Math.round(N1 * 10) / 10; if (run.length) s += '<' + hex(run) + '>'; run = []; s += fmt(w, 1); pos -= w * unit; }
      run.push(...g.bytes); pos += g.w;
    }
    s += (run.length ? '<' + hex(run) + '>' : '') + '] TJ\n';
  }
  return s + 'ET\n' + (mark ? 'EMC\n' : '');
}

/* ------------------------------------------------------------------ */
/* Correspondance ancien texte / nouveau texte                         */
/* ------------------------------------------------------------------ */
const SHY = '\u00ad';
const norm = (c) => (c === '\u00a0' || c === '\u202f' ? ' ' : c);
export function alignText(a, b) {
  const map = new Int32Array(b.length).fill(-1);
  let p = 0; while (p < a.length && p < b.length && norm(a[p]) === norm(b[p])) { map[p] = p; p++; }
  let ea = a.length, eb = b.length;
  while (ea > p && eb > p && norm(a[ea - 1]) === norm(b[eb - 1])) { ea--; eb--; map[eb] = ea; }
  const n = ea - p, m = eb - p;
  if (n && m && n * m <= 6_000_000) {
    const W = m + 1, T = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i * W + j] = norm(a[p + i]) === norm(b[p + j]) ? T[(i + 1) * W + j + 1] + 1 : Math.max(T[(i + 1) * W + j], T[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (norm(a[p + i]) === norm(b[p + j])) { map[p + j] = p + i; i++; j++; } else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) i++; else j++;
    }
  }
  return { map, prefix: p, suffix: b.length - eb };
}

/** Texte saisi -> texte à écrire : les coupures de mots, absentes de la saisie, reviennent là où le mot n'a pas changé. */
function matchText(old, typed) {
  const at = []; old.forEach((e, i) => { if (e.ch !== SHY) at.push(i); });
  const r = alignText(at.map((i) => old[i].ch), typed);
  if (at.length === old.length) return { txt: typed, ...r };
  const txt = [], map = [];
  typed.forEach((ch, j) => {
    const i = r.map[j] < 0 ? -1 : at[r.map[j]];
    if (i > 1 && old[i - 1].ch === SHY && map[map.length - 1] === i - 2) { txt.push(SHY); map.push(i - 1); }
    txt.push(ch); map.push(i);
  });
  let prefix = 0, suffix = 0;
  while (prefix < map.length && map[prefix] === prefix) prefix++;
  while (suffix < map.length - prefix && map[map.length - 1 - suffix] === old.length - 1 - suffix) suffix++;
  return { txt, map, prefix, suffix };
}

/* ------------------------------------------------------------------ */
/* Modifier un texte existant                                          */
/* ------------------------------------------------------------------ */
function decorations(it, L) {
  if (L.deco) return L.deco;
  const { u, n } = L, out = [];
  for (const th of it.thin) {
    const ss = th.pts.map((p) => p[0] * u[0] + p[1] * u[1]), ts = th.pts.map((p) => p[0] * n[0] + p[1] * n[1]);
    const a = Math.min(...ss), b = Math.max(...ss), c = Math.min(...ts), d = Math.max(...ts);
    const sc = Math.sqrt(Math.abs(th.gs.ctm[0] * th.gs.ctm[3] - th.gs.ctm[1] * th.gs.ctm[2])) || 1;
    const line = th.painted === 'stroke' && d - c < 0.05, h = th.painted === 'fill' ? d - c : line ? th.gs.lw * sc : Math.max(0.35, th.gs.lw * sc) + (d - c);
    if (h > 0.15 * L.em || b - a < 0.35 * L.em || b - a < 2 * h) continue;
    const o = ((c + d) / 2 - L.t) / L.em;
    if (!((o >= -0.34 && o <= -0.02) || (o >= 0.14 && o <= 0.44))) continue;
    if (a < L.s0 - 0.4 * L.em || b > L.s1 + 0.45 * L.em) continue;
    out.push({ thin: th, a, b, dt: (c + d) / 2 - L.t, h, line, paint: th.painted === 'fill' ? th.gs.fill : th.gs.stroke });
  }
  return (L.deco = out);
}

/** Largeur notée dans la marque d'une ligne : [gauche, droite] le long de la ligne. */
function tagBox(L) {
  const { A, W } = L.tag || {}, m = (L.s0 + L.s1) / 2;
  return !W ? null : A === 2 ? [m - W / 2, m + W / 2] : A === 3 ? [L.s1 - W, L.s1] : [L.s0, L.s0 + W];
}

/** Place d'un texte sans retour automatique. in : où l'aligner (cellule, sinon largeur du texte de la page) ; out : jusqu'où il peut s'étendre. */
function roomOf({ it, lines: all, geom }, lines) {
  const { u, n, key, em } = lines[0], own = new Set(lines), L = { s0: Math.min(...lines.map((l) => l.s0)), s1: Math.max(...lines.map((l) => l.s1)) };
  const lo = lines[lines.length - 1].t - 0.2 * em, hi = lines[0].t + 0.7 * em, mine = all.filter((o) => o.key === key);
  let a = -Infinity, b = Infinity, wa = null, wb = null;
  for (const o of mine) if (!own.has(o) && o.t - 0.2 * o.em < hi && o.t + 0.7 * o.em > lo) { if (o.s1 <= L.s0 + 1) a = Math.max(a, o.s1); else if (o.s0 >= L.s1 - 1) b = Math.min(b, o.s0); }
  for (const th of it.thin) {
    const ss = th.pts.map((p) => p[0] * u[0] + p[1] * u[1]), ts = th.pts.map((p) => p[0] * n[0] + p[1] * n[1]), s = (Math.min(...ss) + Math.max(...ss)) / 2;
    if (Math.max(...ss) - Math.min(...ss) > 4 || Math.min(...ts) > lo || Math.max(...ts) < hi) continue;
    if (s <= L.s0 + 1 && s >= a) a = wa = s; else if (s >= L.s1 - 1 && s <= b) b = wb = s;
  }
  for (const p of it.paths) if (p.simple) { // cellule ou cadre dessiné par un rectangle
    const ss = [[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[1]], [p.bbox[2], p.bbox[3]], [p.bbox[0], p.bbox[3]]].map((q) => q[0] * u[0] + q[1] * u[1]), ts = [[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[1]], [p.bbox[2], p.bbox[3]], [p.bbox[0], p.bbox[3]]].map((q) => q[0] * n[0] + q[1] * n[1]);
    const l = Math.min(...ss), r = Math.max(...ss); if (l > L.s0 + 1 || r < L.s1 - 1 || Math.min(...ts) > lo || Math.max(...ts) < hi - 0.1 * em || r - l > 0.92 * (geom.w || 1e9)) continue;
    if (l >= a) a = wa = l; if (r <= b) b = wb = r;
  }
  const col = mine.filter((o) => o.s0 > a - 0.5 && o.s1 < b + 0.5), l = Math.min(...col.map((o) => o.s0)), r = Math.max(...col.map((o) => o.s1));
  const e = [[geom.box[0], geom.box[1]], [geom.box[2], geom.box[1]], [geom.box[2], geom.box[3]], [geom.box[0], geom.box[3]]].map(([x, y]) => x * u[0] + y * u[1]), p0 = Math.min(...e), p1 = Math.max(...e);
  // Marges supposées égales de part et d'autre de la page ; à côté d'un filet ou d'un autre texte, on s'arrête avant
  const all0 = Math.min(...mine.map((o) => o.s0)), all1 = Math.max(...mine.map((o) => o.s1)), m = Math.max(14, Math.min(all0 - p0, p1 - all1, 90));
  const pad = wa !== null && wb !== null && wa === a && wb === b ? Math.max(2, Math.min(12, l - a, b - r)) : 0;
  const out = [Math.min(L.s0, a === -Infinity ? p0 + m : a + (wa === a ? pad || 2 : 0.6 * em)), Math.max(L.s1, b === Infinity ? p1 - m : b - (wb === b ? pad || 2 : 0.6 * em))];
  return { in: pad ? [a + pad, b - pad] : r - l > L.s1 - L.s0 + 1 || a > -Infinity || b < Infinity ? [l, r] : [p0 + m, p1 - m], out };
}

const poly = (pts) => pts.map(([x, y], i) => `${fmt(x, 3)} ${fmt(y, 3)} ${i ? 'l' : 'm'}`).join(' ') + ' h f';
/** Trait de soulignement : même nature (trait ou rectangle plein) que l'original. */
const bar = (inv, u, n, a, b, y, h, rgb, line) => {
  const P = ([s, t]) => apply(inv, s * u[0] + t * n[0], s * u[1] + t * n[1]), c = rgb.map((v) => fmt(v)).join(' ');
  if (line) { const [p, q] = [P([a, y]), P([b, y])], sc = Math.sqrt(Math.abs(inv[0] * inv[3] - inv[1] * inv[2])); return `[] 0 d 0 J ${fmt(h * sc, 3)} w ${c} RG ${fmt(p[0], 3)} ${fmt(p[1], 3)} m ${fmt(q[0], 3)} ${fmt(q[1], 3)} l S`; }
  return `${c} rg ` + poly([[a, y - h / 2], [b, y - h / 2], [b, y + h / 2], [a, y + h / 2]].map(P));
};

/** Nouvelle identité pour des lignes redessinées telles quelles : même découpage, même alignement, même largeur. */
function tagsFor(edit, lines, B = 0) {
  const ids = new Map();
  return lines.map((L) => {
    if (!ids.has(L.unit)) ids.set(L.unit, edit.next());
    const A = Math.max(1, ALIGN.indexOf(L.unit.align)), b = L.unit.lines.length > 1 ? L.block.lines : null, R = b ? Math.max(...b.map((x) => x.s1)) : 0;
    return { U: ids.get(L.unit), P: L.tag ? L.tag.P : 0, E: L.hyph || 0, B, A, W: L.tag ? L.tag.W : b ? R - (A === 2 || A === 3 ? Math.min(...b.map((x) => x.s0)) : L.s0) : 0 };
  });
}

/** Redessine des lignes telles quelles, déplacées de (ds, dt) et/ou recolorées. tags : identité de chaque ligne, sinon la sienne. */
function relocate(edit, it, lines, { ds = 0, dt = 0, color = null, tags = null } = {}) {
  const { u, n } = lines[0], set = new Set(), segs = [], bars = [];
  let anchor = null, box = null, top = null;
  const memo = new Map();
  const tint = (st) => { if (!color) return st; let r = memo.get(st); if (!r) memo.set(st, (r = { ...st, color })); return r; };
  for (const [i, L] of lines.entries()) {
    const runs = [...L.runs, ...L.shadows], mark = tags ? markOf(tags[i]) : edit.fresh.get(L) ?? markOf(L.tag);
    for (const r of runs) {
      let seg = null;
      for (const g of r.glyphs) {
        set.add(g); if (!anchor || g.show.id > anchor.id) anchor = g.show;
        const st = tint(styleOf(g.show)), t = g.t + dt;
        if (!seg || seg.st !== st || Math.abs(seg.t - t) > 0.004 * st.em) { seg = { st, t, mark, glyphs: [] }; segs.push(seg); }
        seg.glyphs.push({ s: g.s + ds, t, bytes: g.show.font.bytesOf(g.g), w: g.nat });
      }
    }
    for (const d of decorations(it, L)) { edit.removeThin(d.thin); bars.push([d.a + ds, d.b + ds, L.t + d.dt + dt, d.h, color ? rgbOf(color) : d.paint.rgb || [0, 0, 0], d.line]); }
    for (const [s, t] of [[L.s0 - 0.05 * L.em, L.t - 0.25 * L.em], [L.s1 + 0.05 * L.em, L.t + 0.85 * L.em]]) {
      const x = (s + ds) * u[0] + (t + dt) * n[0], y = (s + ds) * u[1] + (t + dt) * n[1];
      box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
    }
    if (!top) { const g = L.chars[0].g; top = { x: (g.s + ds) * u[0] + (g.t + dt) * n[0], y: (g.s + ds) * u[1] + (g.t + dt) * n[1] }; }
  }
  edit.removeGlyphs(set);
  const tg = edit.target(anchor, box, lines[0].em), inv = invert(tg.gs.ctm);
  edit.put(tg, group((bars.length ? 'q\n' + bars.map((b) => bar(inv, u, n, ...b)).join('\n') + '\nQ\n' : '') + emitSegments(edit, tg, segs.filter((x) => x.glyphs.length), u, n)));
  return top;
}

/** Applique une transformation de la page à un tracé ou à une image déjà présents. Renvoie de quoi le faire, ou null si un détourage gêne. */
function transformer(edit, x, D, box) {
  const c = x.ctx, g = x.gs || x, lv = soleLevel(x), C = lv ? lv.saved.ctm : g.ctm, inv = invert(C), clip = lv ? lv.saved.clip : g.clip;
  if (!inv || x.fixed || (!lv && x.clips)) return null;
  const to = bboxOf([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([p, q]) => apply(D, p, q)));
  if (clip && !(to[0] >= clip[0] - 1 && to[1] >= clip[1] - 1 && to[2] <= clip[2] + 1 && to[3] <= clip[3] + 1)) return null;
  const M = fmtM(mul(mul(C, D), inv));
  return () => { if (lv) edit.patch(c, lv.bodyStart, lv.bodyStart, ` ${M} cm `); else { edit.patch(c, x.start, x.start, `q ${M} cm `); edit.patch(c, x.end, x.end, ' Q'); } };
}

/**
 * Le bloc a grandi de `grow` : ce qui suit descend d'un seul tenant (textes, images, filets), et sa cellule ou son cadre s'allonge.
 * Avec une valeur négative, la suite remonte d'autant. V : vide laissé plus tôt sous le bloc. Renvoie null si la place manque.
 */
function pushDown(edit, model, lines, grow, ext, note) {
  const { units, it, geom } = model, { u, n } = lines[0], mine = new Set(lines.map((l) => l.unit)), last = lines[lines.length - 1];
  const span = (pts) => { const s = pts.map((p) => p[0] * u[0] + p[1] * u[1]), t = pts.map((p) => p[0] * n[0] + p[1] * n[1]); return { a: Math.min(...s), b: Math.max(...s), top: Math.max(...t), bot: Math.min(...t) }; };
  const four = (b) => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  const page = span(four(geom.box)), E = { a: Math.min(...lines.map((l) => l.s0)), b: Math.max(...lines.map((l) => l.s1)), bot: last.t - 0.22 * last.em };
  const items = [], deco = new Set(), pad = (x) => ({ a: x.a - 0.3, b: x.b + 0.3, top: x.top + 0.3, bot: x.bot - 0.3 });
  for (const U of units) for (const L of U.lines) for (const d of decorations(it, L)) deco.add(d.thin); // les soulignements suivent leur texte
  // En mode « Ligne », la fin du paragraphe descend aussi
  const texts = units.filter((U) => !mine.has(U)).concat([...mine].map((U) => ({ lines: U.lines.filter((l) => !lines.includes(l) && l.t < last.t) })).filter((U) => U.lines.length));
  const pageNo = (U) => U.lines.length === 1 && /^\W*(?:(?:page|p\.)\s*)?\d{1,4}(?:\s*(?:\/|sur|of|de)\s*\d{1,4})?\W*$/i.test(U.lines[0].text);
  for (const U of texts) items.push({ U, text: true, foot: pageNo(U), ...span(U.lines.flatMap((L) => [[L.s0, L.t - 0.22 * L.em], [L.s1, L.t - 0.22 * L.em], [L.s0, L.t + 0.72 * L.em], [L.s1, L.t + 0.72 * L.em]].map(([p, q]) => [p * L.u[0] + q * L.n[0], p * L.u[1] + q * L.n[1]]))) });
  for (const p of it.paths) if (!deco.has(p)) { const w = p.painted === 'fill' ? 0 : p.gs.lw * Math.sqrt(Math.abs(p.gs.ctm[0] * p.gs.ctm[3] - p.gs.ctm[1] * p.gs.ctm[2])) / 2 || 0, b = p.bbox; items.push({ op: p, box: b, simple: p.simple, ...pad(span(four([b[0] - w, b[1] - w, b[2] + w, b[3] + w]))) }); }
  let photo = false;
  for (const im of it.images) if (!im.hidden) {
    const q = bboxOf(im.quad), b = im.clip ? [Math.max(q[0], im.clip[0]), Math.max(q[1], im.clip[1]), Math.min(q[2], im.clip[2]), Math.min(q[3], im.clip[3])] : q; if (b[2] <= b[0] || b[3] <= b[1]) continue;
    if ((b[2] - b[0]) * (b[3] - b[1]) > 0.8 * (geom.box[2] - geom.box[0]) * (geom.box[3] - geom.box[1])) photo = true;
    items.push({ op: im, box: b, ...pad(span(four(b))) });
  }
  if (grow > 0 && note.V > 0) {
    const near = Math.max(-Infinity, ...items.filter((x) => x.top <= E.bot + 2 && Math.min(x.b, ext.b) > Math.max(x.a, ext.a)).map((x) => x.top));
    const used = Math.max(0, Math.min(note.V, grow, E.bot - near - 4)); E.bot -= used; grow -= used; if (grow < 0.4) return { how: { ...REST } };
  }
  const plan = planShift(items, E, grow, page, last.em, note); if (!plan) return null;
  const low0 = last.t - 0.22 * last.em - E.bot; for (const w of plan.how.S) if (w[1]) w[1] += low0; // profondeurs comptées depuis le vrai bas du bloc
  if (!plan.moves.length && !plan.stretch.length) return plan;
  // Page numérisée : rien ne doit glisser par rapport à l'image de fond
  if (it.crowded || (photo && !units.some((U) => !U.invisible && !U.lines[0].tag))) return null;
  const shift = (v) => [-v * n[0], -v * n[1]], todo = [];
  for (const [x, v] of plan.moves) if (x.op) { const [dx, dy] = shift(v), f = transformer(edit, x.op, [1, 0, 0, 1, dx, dy], x.box); if (!f) return null; todo.push(f); }
  for (const [x, v] of plan.stretch) {
    const h = x.top - x.bot - 0.6, k = v / Math.max(h, 0.5), t0 = x.top - 0.3, D = [1 + k * n[0] * n[0], k * n[0] * n[1], k * n[0] * n[1], 1 + k * n[1] * n[1], -k * n[0] * t0, -k * n[1] * t0], f = transformer(edit, x.op, D, x.box);
    if (!f) return null; todo.push(f);
  }
  // Champs et annotations dans la zone qui bouge : leur place est notée ailleurs dans le fichier, on n'y touche pas
  const low = Math.min(...plan.moves.map(([x]) => x.bot)), an = get(edit.ctx, edit.page, 'Annots');
  if (plan.moves.length && an instanceof PDFArray) for (let i = 0; i < an.size(); i++) {
    const d = deref(edit.ctx, an.get(i)); if (!(d instanceof PDFDict) || /^(Link|Popup)$/.test(nameOf(get(edit.ctx, d, 'Subtype')) || '')) continue;
    const r = numsOf(edit.ctx, get(edit.ctx, d, 'Rect')); if (!r || r.length < 4) continue;
    const q = span(four(r)), m = (q.top + q.bot) / 2; if (m < E.bot && m > low - 20) return null;
  }
  for (const [x, v] of plan.moves) {
    const [dx, dy] = shift(v);
    if (x.U) { const l = x.U.lines[0]; relocate(edit, it, x.U.lines, { ds: dx * l.u[0] + dy * l.u[1], dt: dx * l.n[0] + dy * l.n[1], tags: x.U.quad && !l.tag ? tagsFor(edit, x.U.lines) : null }); shiftLinks(edit, x.U.lines, dx, dy); } else for (const l of pageLinks(edit)) {
      const cx = (l.r[0] + l.r[2]) / 2, cy = (l.r[1] + l.r[3]) / 2, b = x.box; if (!l.boxes && cx > b[0] && cx < b[2] && cy > b[1] && cy < b[3]) l.boxes = [[l.r[0] + dx, l.r[1] + dy, l.r[2] + dx, l.r[3] + dy]];
    }
  }
  for (const f of todo) f();
  return plan;
}

/**
 * lines : lignes concernées (consécutives d'un même bloc).
 * o : { text, size, color, face, bold, italic, align, dx, dy, scan }
 */
export async function editText(doc, page, model, lines, o) {
  const { it, geom } = model;
  const edit = new PageEdit(doc, page, it);
  const { u, n } = lines[0];
  const em0 = o.em0 || lines[0].em, k = o.size ? o.size / em0 : 1;
  const block = lines[0].block;
  const report = { fallback: null, missing: [] };

  // --- ancien texte, caractère par caractère
  const old = [], startOf = [];
  lines.forEach((L, i) => {
    startOf.push(old.length);
    const deco = decorations(it, L);
    for (const c of L.chars) {
      const e = { ch: c.ch, g: c.g, sub: c.sub, n: c.n, extra: c.extra, line: i, gap: c.gap, after: c.after };
      e.s = c.g ? c.g.s : c.after.s + c.after.adv; e.e = c.g ? c.g.s + c.g.adv : e.s + c.gap;
      e.links = e.ch === ' ' && !c.g ? [] : linksAt(edit, ((e.s + e.e) / 2) * u[0] + (L.t + 0.3 * L.em) * n[0], ((e.s + e.e) / 2) * u[1] + (L.t + 0.3 * L.em) * n[1]);
      e.deco = deco.filter((d) => (e.s + e.e) / 2 > d.a - 0.05 * L.em && (e.s + e.e) / 2 < d.b + 0.05 * L.em);
      old.push(e);
    }
    if (i + 1 === lines.length) return;
    if (!L.soft) old.push({ ch: '\n', line: i, brk: 'hard' });
    else if (!L.hyph) old.push({ ch: ' ', line: i, brk: 'soft' });
    else if (L.hyph === 1) old[old.length - 1].ch = SHY; // mot coupé : le trait n'existe qu'en fin de ligne
  });
  let txt = o.text === undefined ? old.map((e) => e.ch) : Array.from(o.text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\u00ad/g, '').normalize('NFC'));
  while (txt.length && /\s/.test(txt[txt.length - 1])) txt.pop();
  const removeAll = !txt.length || !txt.some((c) => c !== ' ' && c !== '\n');

  const dx = o.dx || 0, dy = o.dy || 0, ds = dx * u[0] + dy * u[1], dt = dx * n[0] + dy * n[1];
  const align = o.align || o.autoAlign || 'left';
  const restyled = k !== 1 || o.face !== undefined || o.bold !== undefined || o.italic !== undefined;
  const moved = !!(ds || dt), realigned = !!(o.align && o.align !== o.autoAlign);
  const cosmetic = !!(o.color || moved), touch = !!o.scan && o.text !== undefined && !removeAll && !restyled && !realigned && !cosmetic; // retouche d'un scan : l'image reste, sauf sous les mots changés

  // --- correspondances
  let map, prefix, suffix;
  if (o.text === undefined) { map = txt.map((_, i) => i); prefix = suffix = txt.length; } else ({ txt, map, prefix, suffix } = matchText(old, txt));
  if (!removeAll && prefix === txt.length && txt.length === old.length && !restyled && !cosmetic && !realigned) return null;

  const { next } = edit, tagged = lines.some((L) => L.tag);
  const reflow = o.text !== undefined || restyled || realigned;
  if (!reflow && !o.scan) {
    let tags = null;
    if (moved) tags = tagsFor(edit, lines, next()); // un texte déplacé forme un bloc à part, avec le même découpage
    else if (tagged) tags = lines.map((L) => L.tag || { U: 0 });
    const top = relocate(edit, it, lines, { ds, dt, color: o.color, tags });
    if (moved) { shiftLinks(edit, lines, dx, dy); commitLinks(edit); }
    return { page: edit.finish(), anchor: top, report };
  }

  // --- style de chaque caractère
  const memo = new Map(), near = new Map();
  for (const L of lines) for (const r of L.runs) { const f = r.show.font; if (!near.has(f)) near.set(f, null); }
  const similar = async () => { for (const f of near.keys()) if (!near.get(f)) near.set(f, await similarFace(f, doc.faces)); };
  if (o.face === undefined && (o.bold !== undefined || o.italic !== undefined)) await similar();
  const restyle = (st) => {
    let r = memo.get(st);
    if (!r) {
      r = { ...st, size: st.size * k, em: st.em * k };
      if (o.color) r.color = o.color;
      const nb = o.bold !== undefined && o.bold !== st.bold, ni = o.italic !== undefined && o.italic !== st.italic;
      if (o.scan) { // le calque d'un scan n'a pas de vraie police : on écrit dans celle de l'app qui lui ressemble
        r.Tr = 0; r.color = o.color || o.scan.fg; r.Tz = 1; r.Tc = 0; r.Tw = 0; if (!st.app) r.want = faceId(o.face || o.scan.face || 'arimo', o.bold ?? st.bold, o.italic ?? st.italic);
      } else if (o.face !== undefined || nb || ni) {
        const nf = near.get(st.pdf);
        r.want = faceId(o.face || nf.key, o.bold ?? (st.bold || !!(nf && nf.bold)), o.italic ?? st.italic);
      }
      memo.set(st, r);
    }
    return r;
  };
  const styleOfOld = (i) => { for (let d = 0; d < old.length; d++) for (const j of [i - d, i + d]) { const e = old[j]; if (e && (e.g || e.after)) return { st: styleOf((e.g || e.after).show), e }; } return null; };
  // Mots ajoutés à part : le style courant du texte, pas celui d'un exposant ou d'un lien voisin
  const plain = (e) => e && e.g && e.ch !== ' ' && e.g.em > 0.85 * lines[e.line].em && !(e.links && e.links.length) && !(e.deco && e.deco.length);
  const plainNear = (i) => { for (let d = 0; d < old.length; d++) for (const k of [i - d, i + d]) if (plain(old[k])) return { st: styleOf(old[k].g.show), e: old[k] }; return null; };
  const src = new Array(txt.length);
  {
    let j = 0;
    while (j < txt.length) {
      if (map[j] >= 0) { src[j] = styleOfOld(map[j]); j++; continue; }
      let j1 = j; while (j1 < txt.length && map[j1] < 0) j1++;
      const oa = j > 0 ? map[j - 1] + 1 : 0, ob = j1 < txt.length ? map[j1] : old.length;
      for (let q = j; q < j1; q++) {
        let s = null;
        if (ob > oa) { // remplacement : on reprend le style du texte remplacé
          let i = Math.min(ob - 1, oa + (q - j));
          while (i > oa && !(old[i].g && old[i].ch !== ' ')) i--;
          if (old[i].g) s = styleOfOld(i);
        }
        if (!s) { // insertion : style du mot touché, à gauche d'abord, sinon à droite
          const glued = j > 0 && txt[j - 1] !== ' ' && txt[j - 1] !== '\n' && txt[j] !== ' ';
          const right = j1 < txt.length && txt[j1] !== ' ' && txt[j1] !== '\n' && txt[j1 - 1] !== ' ';
          s = !glued && right && ob < old.length ? styleOfOld(ob) : oa > 0 ? styleOfOld(oa - 1) : styleOfOld(ob < old.length ? ob : 0);
          const gap = (a, b) => txt.slice(a, b).some((c) => c === ' ' || c === '\n');
          if (ob === oa && s && !plain(s.e) && (!j || gap(j - 1, q + 1)) && (j1 === txt.length || gap(q, j1 + 1))) s = plainNear(Math.max(0, oa - 1)) || s;
        }
        src[q] = s;
      }
      j = j1;
    }
  }

  // --- atomes (grappes indivisibles)
  let atoms = [];
  // Même lettre, même glyphe que dans le texte modifié (petites capitales, chiffres elzéviriens…)
  const local = new Map();
  for (const e of old) if (e.g && e.n === 1 && !e.extra) { const f = e.g.show.font; if (!local.has(f)) local.set(f, new Map()); if (!local.get(f).has(e.ch)) local.get(f).set(e.ch, e.g.g); }
  const encodeDoc = (st, ch) => { const g = (local.get(st.pdf) && local.get(st.pdf).get(ch)) || st.pdf.encode(ch); return g ? { bytes: st.pdf.bytesOf(g), w: g.w } : null; };
  const adv = (st, w) => (w * st.size + (st.Tc || 0) * k) * st.Tz * st.ux;
  for (let j = 0; j < txt.length;) {
    const ch = txt[j], oi = map[j], e = oi >= 0 ? old[oi] : null;
    if (ch === '\n') { atoms.push({ nl: true, i0: oi, i1: oi, j }); j++; continue; }
    const st = restyle(src[j].st), from = e && !e.brk ? e : src[j].e, deco = from.deco, links = from.links;
    if (ch === SHY) { // visible seulement si la ligne s'arrête là
      const g = e.g; atoms.push({ ch, shy: true, st, i0: oi, i1: oi, j, deco, links, draw: st.want ? null : [{ st, bytes: g.show.font.bytesOf(g.g), w: g.nat * k, ds: 0, dt: (g.t - lines[e.line].t) * k }], hw: g.nat * k, nat: 0, vis: 0 });
      j++; continue;
    }
    if (e && e.g && !st.want) {
      let ok = e.sub === 0;
      for (let q = 1; q < e.n && ok; q++) ok = map[j + q] === oi + q;
      if (ok) {
        const gs = [e.g, ...(e.extra || [])], L = lines[e.line];
        atoms.push({
          ch: txt.slice(j, j + e.n).join(''), st, space: ch === ' ' && e.n === 1, i0: oi, i1: oi + e.n - 1, j, deco, links, nb: e.g.g.nb,
          draw: gs.map((g) => ({ st: restyle(styleOf(g.show)), bytes: g.show.font.bytesOf(g.g), w: g.nat * k, ds: (g.s - e.g.s) * k, dt: (g.t - L.t) * k })),
          nat: (ch === ' ' ? g0nat(e.g) : e.g.adv) * k, vis: e.g.nat * k,
        });
        j += e.n; continue;
      }
    }
    if (ch === ' ') {
      const gap = e && e.gap && !st.want && align !== 'justify' ? e.gap * k : null;
      const enc = st.want || (e && !e.g && !e.brk) ? null : encodeDoc(st, ' ');
      atoms.push({ ch, st, space: true, i0: oi, i1: oi, j, deco, links, draw: enc ? [{ st, bytes: enc.bytes, w: adv({ ...st, Tc: 0 }, enc.w), ds: 0, dt: 0 }] : [], nat: gap ?? ((enc ? adv(st, enc.w) : st.pdf.spaceWidth * st.size * st.Tz * st.ux) + (align === 'justify' ? 0 : (st.Tw || 0) * k * st.Tz * st.ux)), vis: 0, wantSpace: !!st.want });
      j++; continue;
    }
    const enc = st.want ? null : encodeDoc(st, ch);
    const lift = o.scan ? 0 : e && e.g ? (e.g.t - lines[e.line].t) * k : src[j].e.g && src[j].e.g.em < 0.85 * lines[src[j].e.line].em && oi < 0 ? (src[j].e.g.t - lines[src[j].e.line].t) * k : 0;
    atoms.push({ ch, st, i0: oi, i1: oi, j, deco, links, lift, enc, nb: ch === '\u00a0' || ch === '\u202f', draw: enc ? [{ st, bytes: enc.bytes, w: adv({ ...st, Tc: 0 }, enc.w), ds: 0, dt: lift }] : null, nat: enc ? adv(st, enc.w) : 0, vis: enc ? adv({ ...st, Tc: 0 }, enc.w) : 0 });
    j++;
  }

  // --- caractères absents : le mot entier passe dans une police proche
  const appStyle = new Map();
  const appOf = async (st, id) => {
    const key = id; let m = appStyle.get(st); if (!m) appStyle.set(st, (m = new Map()));
    if (!m.has(key)) {
      const face = await doc.faces.get(id);
      m.set(key, { ...st, app: face, pdf: null, size: st.em / st.ny, Tc: 0, Tr: st.Tr === 3 ? 0 : st.Tr });
    }
    return m.get(key);
  };
  const toApp = async (list, why) => {
    const out = [];
    for (const a of list) {
      for (const ch of Array.from(a.shy ? '-' : a.ch)) {
        const nf = near.get(a.st.pdf), id = a.st.want || faceId(nf.key, a.st.bold || nf.bold, a.st.italic);
        let st = await appOf(a.st, id), g = st.app.encode(ch);
        if (!g) { for (const alt of [faceId('arimo', a.st.bold, a.st.italic), 'symboles-R']) { const s2 = await appOf(a.st, alt); g = s2.app.encode(ch); if (g) { st = s2; break; } } }
        if (!g) { if (!report.missing.includes(ch)) report.missing.push(ch); continue; }
        if (why && !report.fallback) report.fallback = { family: FAMILY.get(st.app.key).label, chars: why };
        const w = g.w * st.size * st.Tz * st.ux, lift = a.lift ?? (a.draw && a.draw[0] ? a.draw[0].dt : 0);
        if (a.shy) { out.push({ ...a, st, draw: [{ st, bytes: g.bytes, w, ds: 0, dt: lift }], hw: w, conv: true }); continue; }
        out.push({ ch, st, space: a.space, i0: a.i0, i1: a.i1, j: a.j, deco: a.deco, links: a.links, draw: [{ st, bytes: g.bytes, w, ds: 0, dt: lift }], nat: w, vis: a.space ? 0 : w, conv: true });
      }
    }
    return out;
  };
  {
    const out = []; let word = [];
    const flush = async () => {
      if (!word.length) return;
      const bad = word.filter((a) => !a.draw);
      if (bad.some((a) => !a.st.want)) await similar();
      if (bad.length) out.push(...await toApp(word, bad.some((a) => !a.st.want) ? bad.filter((a) => !a.st.want).map((a) => a.ch).join('') : null)); else out.push(...word);
      word = [];
    };
    for (const a of atoms) {
      if (a.nl) { await flush(); out.push(a); } else if (a.space) { await flush(); if (a.wantSpace) out.push(...await toApp([a], null)); else out.push(a); } else word.push(a);
    }
    await flush();
    atoms = out;
  }

  // --- avance de chaque atome : on garde les espacements d'origine entre lettres conservées
  const just = align === 'justify';
  for (let q = 0; q < atoms.length; q++) {
    const a = atoms[q], b = atoms[q + 1];
    a.adv = a.nat;
    if (a.nl || a.conv || !b || b.nl || b.conv || a.i1 < 0 || b.i0 !== a.i1 + 1) continue;
    const ea = old[a.i0], eb = old[b.i0];
    if (ea.brk || eb.brk || ea.line !== eb.line) continue;
    if (a.space && just) continue;
    a.adv = (eb.s - ea.s) * k;
  }

  // --- mise en lignes
  const lead = lines.length > 1 ? med(lines.slice(1).map((L, i) => lines[i].t - L.t)) : block && block.lines.length > 1 ? med(block.lines.slice(1).map((L, i) => block.lines[i].t - L.t)) : 1.2 * lines[0].em;
  const cont = lines.slice(1).filter((L, i) => lines[i].soft).map((L) => L.s0);
  const bullet = lines.length === 1 && !/^[\u2013\u2014]/.test(lines[0].text) ? markerEnd(lines[0]) : null; // la suite d'une puce s'aligne sur son texte
  let first = lines[0].s0, contLeft = cont.length ? med(cont) : lines.length > 1 ? med(lines.slice(1).map((l) => l.s0)) : bullet ?? first;
  const bl = lines.length > 1 && block ? block.lines : lines, part = lines.length < lines[0].unit.lines.length;
  let boxL = Math.min(...lines.map((l) => l.s0)), boxR = lines.length > 1 ? Math.max(...bl.map((l) => l.s1)) : lines[0].s1;
  const room = roomOf(model, lines);
  const noted = part ? [] : lines.map(tagBox).filter(Boolean); let known = noted.length === lines.length;
  if (known) { boxL = Math.min(...noted.map((b) => b[0])); boxR = Math.max(...noted.map((b) => b[1])); }
  else if (realigned && lines.length === 1 && !part) { // ligne seule : alignée dans sa cellule ou dans la colonne
    [boxL, boxR] = room.in; known = true; if (align === 'left') first = contLeft = boxL;
  }
  const cen = !known && lines.length > 1 && align === 'center' && !o.align ? med(bl.map((l) => (l.s0 + l.s1) / 2)) : (boxL + boxR) / 2;
  // Sans retour automatique (ligne seule, adresse, liste), la ligne peut s'étendre jusqu'à la marge ou au texte voisin
  const single = !known && !lines.some((l, i) => l.soft && i < lines.length - 1);
  const flush = realigned && (o.autoAlign === 'center' || o.autoAlign === 'right'); // plus de décalage propre à chaque ligne
  const leftOf = (i, paraStart, atom) => {
    if (flush) return boxL;
    if (!paraStart) return contLeft;
    if (i === 0) return first;
    const e = atom && atom.i0 >= 0 ? old[atom.i0] : null;
    return e && atom.i0 === startOf[e.line] ? lines[e.line].s0 : contLeft;
  };
  const widthMax = (x0) => {
    if (align === 'center') return single ? Math.max(boxR - boxL, 2 * Math.min(cen - room.out[0], room.out[1] - cen)) : Math.max(boxR - boxL, 4);
    if (align === 'right') return boxR - (single ? room.out[0] : boxL);
    return (single ? Math.max(boxR, room.out[1]) : boxR) - x0 + 0.02 * lines[0].em * k;
  };

  // Lignes hors de la partie modifiée : même découpage ; inutile de les réécrire si leur aspect ne change pas
  const steady = !restyled && !realigned, stay = steady && !cosmetic;
  const dashed = (a) => (a.shy ? { ...a, shy: false, adv: a.hw, vis: a.hw } : a);
  let plan = []; // { atoms | from (ligne reprise), i (indice de ligne), hard, para, E, keep }
  if (removeAll) plan = [];
  else {
    // Les lignes situées avant la modification gardent leur découpage et leur place.
    let from = 0, line = 0;
    if (steady) {
      const pOld = Math.min(prefix, old.length - 1);
      let lp = lines.length - 1; while (lp > 0 && startOf[lp] > pOld) lp--;
      if (prefix >= old.length) lp = lines.length - 1;
      if (lp > 0 && lines[lp - 1].soft) { let sp = false; for (let q = startOf[lp]; q < Math.min(prefix, old.length); q++) if (old[q].ch === ' ') sp = true; if (!sp) lp--; }
      line = lp;
      while (from < atoms.length && atoms[from].j < startOf[lp]) from++;
      for (let q = 0; q < lp; q++) plan.push({ i: q, from: q, keep: stay, para: !q || !lines[q - 1].soft, E: lines[q].hyph });
    }
    let cur = [], w = 0, brk = -1, para = line === 0 || !lines[line - 1].soft;
    const close = (list, hard) => {
      let a = 0, b = list.length; while (a < b && list[a].space) a++; while (b > a && list[b - 1].space) b--;
      const z = list[list.length - 1], E = hard || !z || z.space ? 0 : z.shy ? 1 : list === cur ? (/[-\u2010]$/.test(z.ch) ? lines[lines.length - 1].hyph : 0) : 2;
      plan.push({ atoms: list.slice(a, b).filter((x, i, l) => !x.shy || (!hard && i === l.length - 1)).map(dashed), i: plan.length, hard, para, E }); para = hard;
    };
    const sfx = txt.length - suffix;
    let q = from;
    const newLine = () => { cur = []; w = 0; brk = -1; };
    newLine();
    while (q < atoms.length) {
      // Rattrapage : la suite est identique et commence une ancienne ligne -> on garde ses coupures
      const a = atoms[q];
      if (!cur.length && q > from && steady && a.i0 >= 0 && a.j >= sfx && !a.nl) {
        const ol = startOf.indexOf(a.i0);
        if (ol > 0 && (touch || atoms.slice(q).every((x) => !x.conv))) {
          const shift = plan.length - ol;
          for (let z = ol; z < lines.length; z++) plan.push({ i: z + shift, keep: stay && !shift && (touch || !tagged), from: z, para: z === ol ? para : !lines[z - 1].soft, E: lines[z].hyph });
          q = atoms.length; cur = null; break;
        }
      }
      if (a.nl) { close(cur, true); newLine(); q++; continue; }
      if (!cur.length && a.space && !para) { q++; continue; }
      const limit = widthMax(leftOf(plan.length, para, cur[0] || a));
      if (w + a.vis > limit && brk > 0 && !a.space) {
        const back = cur.length - brk; const head = cur.slice(0, brk);
        close(head, false); q -= back; newLine();
        while (q < atoms.length && atoms[q].space) q++;
        continue;
      }
      cur.push(a); w += a.adv;
      const nx = atoms[q + 1];
      const glue = a.nb || (nx && /^[:;!?»\u226b%€)\]]/.test(nx.ch || '')) || (cur.length > 1 && /[«\u226a]/.test(cur[cur.length - 2].ch));
      if (a.space && !glue) brk = cur.length;
      else if (a.shy) { if (w + a.hw <= limit) brk = cur.length; } else if (a.ch === '-' && cur.length > 3 && nx && /^[a-zà-ÿ]/i.test(nx.ch || '')) brk = cur.length;
      q++;
    }
    if (cur && cur.length) close(cur, !(part && lines[lines.length - 1].soft));
  }

  // --- identité : un bloc modifié reste un seul bloc, distinct de ses voisins, avec son alignement et sa largeur
  const A = ALIGN.indexOf(align), wrapped = known || !single || plan.some((p) => p.atoms && !p.hard);
  if (touch) for (const p of plan) if (p.atoms && p.i < lines.length) p.cut = cutOf(p.atoms, lines[p.i], startOf[p.i], old, align);
  const noteOf = (p, x0) => p.tag && { ...p.tag, E: p.E || 0, A, W: wrapped && !part ? (A === 2 || A === 3 ? widthMax(0) : widthMax(0) - x0 - 0.02 * lines[0].em * k) : p.tag.W, ...REST };
  if (!touch) {
    const unit = lines[0].unit, t0 = lines[0].tag, solo = lines.every((L) => L.unit === unit), groups = [], still = [];
    for (const p of plan) { if (p.para || !groups.length) groups.push([]); groups[groups.length - 1].push(p); }
    const B = moved ? next() : lines.every((L) => L.B === lines[0].B) ? lines[0].B : 0;
    const U = !solo ? 0 : t0 && !moved ? t0.U : next(); let P = solo && t0 ? Math.max(...unit.lines.map((L) => L.tag.P)) : 0;
    groups.forEach((g, i) => {
      const kept = g.filter((p) => p.keep), kt = kept.length ? lines[kept[0].from].tag : null; let t;
      if (kt) t = kt;
      else if (solo) t = { U, B, P: !i ? (t0 ? t0.P : 0) : ++P, W: part && t0 ? t0.W : 0 };
      else if (kept.length === g.length) return;
      else t = { U: next(), B, P: 0 };
      for (const p of g) { p.tag = t; if (p.keep && !kt) still.push([lines[p.from], p]); }
    });
    if (solo && !t0 && !moved && part) { // une seule ligne modifiée : le reste du paragraphe reçoit la même identité
      const at = unit.lines.indexOf(lines[0]), last = groups.length ? groups[groups.length - 1][0].tag : null;
      if (last) unit.lines.forEach((L, i) => { if (!lines.includes(L)) still.push([L, { E: L.hyph, tag: i < at ? groups[0][0].tag : last }]); });
    }
    const notes = still.map(([L, p]) => [L, markOf(noteOf(p, L.s0))]);
    if (still.length && !edit.markLines(notes)) for (const p of plan) p.tag = tagged ? { U: 0 } : null; else edit.fresh = new Map(notes);
  }

  // --- ce qui disparaît, ce qui se redessine
  const keepLines = new Set(plan.filter((p) => p.keep).map((p) => p.from));
  const gone = new Set(), decoGone = new Set(), cuts = new Map(plan.filter((p) => p.cut).map((p) => [p.i, p.cut])); let anchor = null;
  lines.forEach((L, i) => {
    if (keepLines.has(i)) return; const c = cuts.get(i);
    if (c) { for (let q = c.from; q < c.to; q++) if (old[q].g) for (const g of [old[q].g, ...(old[q].extra || [])]) gone.add(g); return; }
    for (const g of L.glyphs) gone.add(g);
    for (const r of L.shadows) for (const g of r.glyphs) gone.add(g);
    for (const d of decorations(it, L)) decoGone.add(d);
  });
  if (!gone.size && !cuts.size) return null;
  if (!gone.size) anchor = lines[0].chars.find((c) => c.g).g.show;
  for (const g of gone) if (!anchor || g.show.id > anchor.id) anchor = g.show;
  edit.removeGlyphs(gone);
  for (const d of decoGone) edit.removeThin(d.thin);

  const segs = [], polys = [], reach = [Infinity, -Infinity]; let top = null, box = null;
  const grow = (s, t) => { const x = s * u[0] + t * n[0], y = s * u[1] + t * n[1]; box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]; };
  const lineT = (i) => dt + (k !== 1 ? lines[0].t - i * lead * k : i < lines.length ? lines[i].t : lines[lines.length - 1].t - (i - lines.length + 1) * lead);
  const drawLine = (list, x0, t, L0, mark, lean = null) => {
    let s = x0, off = 0, fresh_ = true; const placed = [];
    for (const a of list) { if (lean && fresh_) off = lean(s); fresh_ = !!a.space; placed.push([a, s, off]); s += a.adv; } // sur un scan, chaque mot suit la pente de la ligne photographiée
    const lastA = list[list.length - 1];
    const x1 = lastA ? placed[placed.length - 1][1] + (lastA.vis || lastA.adv) : x0;
    const offs = [[0, 0]];
    if (L0) for (const r of L0.shadows) { const g = r.glyphs[0]; const m = L0.runs.find((q) => (q.shadows || []).includes(r)); if (m) { const f = m.glyphs[0]; const o2 = [(g.s - f.s) * k, (g.t - f.t) * k]; if (!offs.some((z) => Math.abs(z[0] - o2[0]) + Math.abs(z[1] - o2[1]) < 0.02 * L0.em) && offs.length < 5) offs.push(o2); } }
    for (const [ox, ot] of offs) {
      let seg = null;
      for (const [a, x, dy_] of placed) for (const d of a.draw) {
        const g = { s: x + d.ds + ox, t: t + d.dt + ot + dy_, bytes: d.bytes, w: d.w };
        if (!seg || seg.st !== d.st || Math.abs(seg.t - g.t) > 0.004 * d.st.em) { seg = { st: d.st, t: g.t, mark, glyphs: [] }; segs.push(seg); }
        seg.glyphs.push(g);
        if (!top) top = { x: g.s * u[0] + g.t * n[0], y: g.s * u[1] + g.t * n[1] };
      }
    }
    const em = Math.max(...list.map((a) => (a.st ? a.st.em : 0)), 1); reach[0] = Math.min(reach[0], x0); reach[1] = Math.max(reach[1], x1);
    grow(x0 - 0.05 * em, t - 0.25 * em); grow(x1 + 0.05 * em, t + 0.85 * em);
    for (const l of touched) { // nouvelle étendue de chaque lien sur cette ligne
      const on = placed.filter(([a]) => (a.links || []).includes(l)), vis_ = on.filter(([a]) => !a.space); if (!vis_.length) continue;
      const q = vis_[0][1], z = vis_[vis_.length - 1], r = z[1] + (z[0].vis || z[0].adv);
      l.now = (l.now || '') + on.map(([a]) => a.ch).join('');
      l.boxes.push(bboxOf([[q, t - 0.24 * em], [r, t - 0.24 * em], [r, t + 0.85 * em], [q, t + 0.85 * em]].map(([a, b]) => [a * u[0] + b * n[0], a * u[1] + b * n[1]])));
    }
    // Soulignements et barrés : retracés à la nouvelle longueur
    let cur = null;
    const flush = () => { if (cur) polys.push(cur); cur = null; };
    for (const [a, x] of placed) {
      const d = (a.deco || [])[0];
      if (!d) { flush(); continue; }
      if (cur && cur.d.thin !== d.thin && Math.abs(cur.d.dt - d.dt) > 0.05 * em) flush();
      if (!cur) cur = { d, a: x, b: x, t, k, col: o.color || (o.scan ? o.scan.fg : null), txt: a.st };
      cur.b = x + (a.vis || a.adv);
    }
    flush();
    return x1;
  };

  // Liens touchés par les lignes réécrites : leur zone est recalculée
  const touched = new Set(), was = new Map();
  for (const e of old) if (e.links && !keepLines.has(e.line)) for (const l of e.links) { touched.add(l); l.boxes = []; }
  for (const e of old) for (const l of e.links || []) if (touched.has(l)) {
    was.set(l, (was.get(l) || '') + e.ch);
    if (keepLines.has(e.line)) { const k0 = 'k' + e.line; l.kept = l.kept || {}; const b = l.kept[k0] || (l.kept[k0] = [e.s, e.e, e.line]); b[1] = e.e; }
  }
  for (const l of touched) for (const [a, b, i] of Object.values(l.kept || {})) { const L = lines[i]; l.boxes.push(bboxOf([[a, L.t - 0.24 * L.em], [b, L.t - 0.24 * L.em], [b, L.t + 0.85 * L.em], [a, L.t + 0.85 * L.em]].map(([x, y]) => [x * u[0] + y * n[0], x * u[1] + y * n[1]]))); }

  for (const p of plan) {
    if (p.keep) continue;
    if (p.from !== undefined) { // ligne identique, seulement décalée verticalement
      const L = lines[p.from];
      const list = atoms.filter((a) => a.i0 >= 0 && !a.nl && old[a.i0].line === p.from && !old[a.i0].brk).map(dashed);
      restoreSteps(list, old);
      drawLine(list, L.s0 + ds, lineT(p.i), L, noteOf(p, L.s0), o.scan && leanOf(L, ds));
      continue;
    }
    if (!p.atoms.length) continue;
    if (p.cut) {
      const l = p.cut.atoms, sp = l.filter((a) => a.space), z = l[l.length - 1]; if (just && !p.hard && p.cut.end && sp.length) { const slack = boxR - p.cut.x - l.slice(0, -1).reduce((s, a) => s + a.adv, 0) - (z.vis || z.adv); if (Math.abs(slack) < sp.length * 0.35 * lines[0].em) for (const a of sp) a.adv += slack / sp.length; } // fin de ligne justifiée comme les autres
      if (l.length) drawLine(l, p.cut.x, lineT(p.i), null, null, leanOf(lines[p.i])); continue;
    }
    const L0 = lines[Math.min(p.i, lines.length - 1)];
    const lastA = p.atoms[p.atoms.length - 1];
    const width = p.atoms.slice(0, -1).reduce((s, a) => s + a.adv, 0) + (lastA.vis || lastA.adv);
    let x0 = leftOf(p.i, p.para, p.atoms[0]);
    if (align === 'right') x0 = boxR - width;
    else if (align === 'center') x0 = cen - width / 2;
    else if (just && !p.hard) {
      const sp = p.atoms.filter((a) => a.space); const slack = boxR - x0 - width;
      if (sp.length && slack > -0.4 * sp.length * lines[0].em * k * 0.26 && slack < sp.length * 0.9 * lines[0].em * k) for (const a of sp) a.adv += slack / sp.length;
    }
    drawLine(p.atoms, x0 + ds, lineT(p.i), L0, noteOf(p, x0), o.scan && leanOf(L0, ds));
  }

  // --- texte d'une page numérisée : on recouvre l'image avant d'écrire
  let cover = '';
  if (o.scan) {
    const em = lines[0].em;
    for (const [i, L] of lines.entries()) {
      if (keepLines.has(i)) continue; const c = cuts.get(i); if (c && c.b <= c.a) continue; const [a, b] = c ? [c.a, c.b] : [L.s0 - 0.12 * em, L.s1 + 0.12 * em];
      const ts = L.glyphs.filter((g) => g.s + g.adv > a && g.s < b).map((g) => g.t), lo = Math.min(L.t, ...ts), hi = Math.max(L.t, ...ts), pts = [[a, lo - 0.27 * em], [b, lo - 0.27 * em], [b, hi + 0.86 * em], [a, hi + 0.86 * em]].map(([s, t]) => [s * u[0] + t * n[0], s * u[1] + t * n[1]]);
      for (const p of pts) box = box ? [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])] : [p[0], p[1], p[0], p[1]];
      // Une photo de page a des ombres : le cache est fait de bandes, chacune de la couleur du papier à cet endroit
      const n_ = Math.max(1, Math.ceil((b - a) / (1.6 * em))), tones = o.scan.paper ? o.scan.paper(pts, n_) : [o.scan.bg], at = (q, z) => [0, 1].map((k_) => pts[0][k_] + (pts[1][k_] - pts[0][k_]) * q + (pts[3][k_] - pts[0][k_]) * z);
      tones.forEach((c_, i_) => { const q = i_ / tones.length, r = Math.min(1, (i_ + 1) / tones.length + 0.4 / (b - a)); cover += `${rgbOf(c_).map((v) => fmt(v)).join(' ')} rg ${poly([at(q, 0), at(r, 0), at(r, 1), at(q, 1)])}\n`; });
    }
  }
  // Hauteur gagnée : le vide laissé plus tôt sert d'abord, puis la suite descend. Hauteur perdue : la suite remonte de ce dont on l'avait poussée.
  const used = plan.filter((p) => p.keep || p.from !== undefined || p.atoms.length), lastI = used.length ? Math.max(...used.map((p) => p.i)) : 0;
  const grown = removeAll ? 0 : lines[lines.length - 1].t - (lineT(lastI) - dt), whole = !part && lines.every((L) => L.unit === lines[0].unit), z = (whole && lines[lines.length - 1].tag) || {};
  let note = Object.fromEntries(Object.keys(REST).map((q) => [q, z[q] || REST[q]]));
  if (Math.abs(grown) > 0.3 * lines[0].em && !moved && !o.scan) {
    const ext = { a: Math.min(reach[0], ...lines.map((l) => l.s0)), b: Math.max(reach[1], ...lines.map((l) => l.s1)) };
    if (grown > 0) {
      const r = pushDown(edit, model, lines, grown, ext, note), w = r ? r.how : REST, v = w.S.length ? w.S[0][0] : 0; if (!r) report.overflow = true;
      note.V += v - grown;
      if (v) { const same = note.S.length && ['K', 'L', 'R'].every((q) => Math.abs(note[q] - w[q]) < 1), S = addSteps(same ? note.S : [], w.S, grown); note = { ...w, V: note.V, S: S.length > 5 ? [] : S }; }
    } else {
      let s = -grown; if (note.V < 0) { const c = Math.min(s, -note.V); note.V += c; s -= c; }
      const back = note.S.length ? Math.min(s, note.S[0][0]) : 0;
      if (back > 0.4 && pushDown(edit, model, lines, -back, ext, note)) { s -= back; note.S = dropSteps(note.S, back, -grown); if (!note.S.length) note = { ...REST, V: note.V }; }
      note.V += s; if (Math.abs(note.V) < 0.1) note.V = 0;
    }
  }
  for (const sg of segs) sg.mark = markOf(sg.mark && (whole ? { ...sg.mark, ...note } : sg.mark));

  if (segs.length || cover) {
    const tg = o.scan ? { c: it.root, pos: null, gs: { ctm: IDENT, clip: null, ca: 1 } } : edit.target(anchor, box, lines[0].em * k);
    const inv = invert(tg.gs.ctm);
    let out = '';
    if (cover) out += `q\n${cover}Q\n`;
    if (polys.length) {
      out += 'q\n';
      for (const p of polys) {
        out += bar(inv, u, n, p.a, p.b, p.t + p.d.dt * p.k, p.d.h * Math.max(1, Math.sqrt(p.k)), p.col ? rgbOf(p.col) : p.d.paint.rgb || [0, 0, 0], p.d.line) + '\n';
      }
      out += 'Q\n';
    }
    if (segs.length) out += emitSegments(edit, tg, segs, u, n);
    edit.put(tg, group(out));
  }
  // Contour du bloc tel qu'il vient d'être mis en lignes, pour l'aperçu
  const still = plan.filter((p) => p.keep).map((p) => lines[p.from]), sa = Math.min(reach[0], ...still.map((l) => l.s0)), sb = Math.max(reach[1], ...still.map((l) => l.s1)), ta = lineT(0) + 0.82 * lines[0].em * k, tb = lineT(lastI) - 0.24 * lines[0].em * k;
  const frame = removeAll ? null : [[sa, ta], [sb, ta], [sb, tb], [sa, tb]].map(([s, t]) => [s * u[0] + t * n[0], s * u[1] + t * n[1]]);
  if (o.text !== undefined) for (const l of touched) if (l.boxes.length && !l.kept) { const t = newTarget(edit.ctx, l.d, was.get(l), l.now || ''); if (t) { l.uri = t; report.link = t.replace(/^(mailto|tel):/i, ''); } }
  commitLinks(edit);
  return { page: edit.finish(), anchor: top, report, frame };
}

/**
 * Retouche d'une ligne de scan : les mots inchangés du début (et de la fin s'ils n'ont pas à bouger) restent dans l'image.
 * Renvoie les atomes à écrire à partir de `x`, la zone [a, b] à recouvrir et les caractères [from, to[ à retirer du calque.
 */
function cutOf(atoms, L, lo, old, align) {
  const hi = lo + L.chars.length, em = L.em, all = { atoms, x: L.s0, a: L.s0 - 0.12 * em, b: L.s1 + 0.12 * em, from: lo, to: hi }; if (align === 'center') return null;
  let m = 0, e = lo; while (m < atoms.length && atoms[m].i0 === e) { e = atoms[m].i1 + 1; m++; }
  if (m === atoms.length && e >= hi) return { atoms: [], x: 0, a: 0, b: 0, from: hi, to: hi }; // ligne inchangée
  while (m > 0 && (m === atoms.length ? e < hi && !atoms[m - 1].space : !atoms[m - 1].space)) { m--; e = atoms[m].i0; } // au début d'un mot
  let n = 0, z = hi - 1; while (n < atoms.length - m && atoms[atoms.length - 1 - n].i1 === z) { z = atoms[atoms.length - 1 - n].i0 - 1; n++; }
  while (n > 0 && !(atoms.length - n > 0 && atoms[atoms.length - n - 1].space && (z < lo || old[z].ch === ' '))) { z = atoms[atoms.length - n].i1; n--; }
  const at = (q) => (q < hi ? old[q].s : L.s1), wide = (l) => { let k = l.length; while (k && l[k - 1].space) k--; return l.slice(0, k).reduce((s, a, i) => s + (i === k - 1 ? a.vis || a.adv : a.adv), 0); }, inkEnd = (q) => { while (q > lo && old[q - 1].ch === ' ') q--; return q > lo ? old[q - 1].e : L.s0; };
  if (align === 'right') { // la fin reste, le début se décale
    if (!n) return null; const to = z + 1, mid = atoms.slice(0, atoms.length - n), w = wide(mid), gap = at(to) - inkEnd(to); return { atoms: mid, x: at(to) - Math.max(gap, 0.2 * em) - w, a: L.s0 - 0.12 * em, b: inkEnd(to) + 0.06 * em, from: lo, to };
  }
  if (!m && !n) return all; const x = at(e), mid = atoms.slice(m, atoms.length - n), to = z + 1;
  if (n) { const w = wide(mid), slack = at(to) - x - w; if (!mid.length || (slack > 0.12 * em && slack < 0.46 * em)) return { atoms: mid, x, a: x - 0.06 * em, b: Math.max(x - 0.06 * em, inkEnd(to) + 0.06 * em), from: e, to }; }
  return { atoms: atoms.slice(m), x, a: x - 0.06 * em, b: L.s1 + 0.12 * em, from: e, to: hi, end: true };
}

/** Pente d'une ligne photographiée : écart à sa hauteur moyenne, en fonction de l'abscisse. */
function leanOf(L, ds = 0) {
  let n = 0, a = 0, b = 0, c = 0, d = 0; for (const g of L.glyphs) { const s = g.s - L.s0, t = g.t - L.t; n++; a += s; b += t; c += s * s; d += s * t; } const v = n * c - a * a, k = v > 1e-6 ? (n * d - a * b) / v : 0, z = n ? (b - k * a) / n : 0, max = 0.3 * L.em;
  return (s) => Math.max(-max, Math.min(max, z + k * (s - ds - L.s0)));
}

const g0nat = (g) => g.nat + g.show.Tc * g.show.Tz * Math.hypot(g.show.lin[0], g.show.lin[1]);
function restoreSteps(list, old, k = 1) {
  for (let q = 0; q < list.length; q++) {
    const a = list[q], b = list[q + 1];
    if (a.conv) continue;
    a.adv = b && !b.conv ? (old[b.i0].s - old[a.i0].s) * k : (old[a.i1].e - old[a.i0].s) * k;
  }
}

/* Liens cliquables : ils suivent leur texte (position, longueur, suppression). */
function pageLinks(edit) {
  if (edit.links) return edit.links;
  const { ctx } = edit, an = get(ctx, edit.page, 'Annots'), out = [];
  if (an instanceof PDFArray) for (let i = 0; i < an.size(); i++) {
    const d = deref(ctx, an.get(i)); if (!(d instanceof PDFDict) || nameOf(get(ctx, d, 'Subtype')) !== 'Link') continue;
    const q = numsOf(ctx, get(ctx, d, 'Rect')); if (!q || q.length < 4) continue;
    out.push({ i, d, r: [Math.min(q[0], q[2]), Math.min(q[1], q[3]), Math.max(q[0], q[2]), Math.max(q[1], q[3])], boxes: null });
  }
  return (edit.links = out);
}
const linksAt = (edit, x, y, tol = 1) => pageLinks(edit).filter((l) => x >= l.r[0] - tol && x <= l.r[2] + tol && y >= l.r[1] - tol && y <= l.r[3] + tol);

/** Liens posés sur des lignes déplacées telles quelles. */
function shiftLinks(edit, lines, dx, dy) {
  const { u, n } = lines[0];
  for (const L of lines) for (const c of L.chars) {
    if (!c.g || c.ch === ' ') continue;
    const s = c.g.s + c.g.adv / 2, t = L.t + 0.3 * L.em;
    for (const l of linksAt(edit, s * u[0] + t * n[0], s * u[1] + t * n[1])) if (!l.boxes) l.boxes = [[l.r[0] + dx, l.r[1] + dy, l.r[2] + dx, l.r[3] + dy]];
  }
}

/** Écrit les annotations mises à jour dans la page. */
function commitLinks(edit) {
  const { ctx, page } = edit, ch = (edit.links || []).filter((l) => l.boxes || l.uri);
  if (!ch.length) return;
  const by = new Map(ch.map((l) => [l.i, l])), an = get(ctx, page, 'Annots'), list = [];
  for (let i = 0; i < an.size(); i++) {
    const l = by.get(i); if (!l) { list.push(an.get(i)); continue; }
    for (const b of l.boxes || [l.r]) {
      const d = l.d.clone(); d.set(N('Rect'), ctx.obj(b.map((v) => Math.round(v * 100) / 100))); d.delete(N('QuadPoints')); d.delete(N('NM'));
      if (l.uri) { const A = get(ctx, d, 'A').clone(); A.set(N('URI'), PDFHexString.of(hex(new TextEncoder().encode(l.uri)))); d.set(N('A'), A); }
      list.push(ctx.register(d));
    }
  }
  edit.out = edit.out || page.clone(); edit.out.set(N('Annots'), ctx.obj(list));
}

/** Adresse à jour quand le texte du lien était l'adresse elle-même (courriel, site, téléphone). */
function newTarget(ctx, d, before, after) {
  const A = get(ctx, d, 'A'); if (!(A instanceof PDFDict) || nameOf(get(ctx, A, 'S')) !== 'URI') return null;
  const v = get(ctx, A, 'URI'), uri = v && v.asBytes ? new TextDecoder().decode(v.asBytes()) : ''; if (!uri) return null;
  const o = before.replace(/\u00ad/g, '').trim(), n = after.replace(/\u00ad/g, '').trim(); if (o.length < 4 || !n || o === n) return null;
  const digits = (x) => x.replace(/\D/g, '');
  if (/^tel:/i.test(uri) && digits(o).length > 5 && digits(uri).endsWith(digits(o).replace(/^0/, '')) && digits(n).length > 5) return 'tel:' + n.replace(/[^\d+]/g, '');
  const at = uri.toLowerCase().indexOf(o.toLowerCase()); if (at < 0 || /\s/.test(n)) return null;
  return uri.slice(0, at) + n + uri.slice(at + o.length);
}

/* ------------------------------------------------------------------ */
/* Ajouter du texte                                                    */
/* ------------------------------------------------------------------ */
const viewAxes = (geom) => {
  const m = geom.fromView;
  return { u: [m[0], m[1]], n: [-m[2], -m[3]] };
};

/** o : { x, y (haut du texte, repère affiché), x2 (bord droit de la zone, sinon x), text, size, color, face, bold, italic, align } */
export async function addText(doc, page, model, o) {
  const { it, geom } = model, edit = new PageEdit(doc, page, it), { u, n } = viewAxes(geom);
  const report = { fallback: null, missing: [] };
  const base = { size: o.size, Tz: 1, lin: [u[0], u[1], n[0], n[1]], ux: 1, ny: 1, em: o.size, Tr: 0, ca: 1, color: o.color, Tc: 0 };
  const st0 = { ...base, app: await doc.faces.get(faceId(o.face || 'arimo', o.bold, o.italic)) };
  const alts = [];
  const x2 = o.x2 ?? o.x, ax = o.align === 'right' ? x2 : o.align === 'center' ? (o.x + x2) / 2 : o.x; // le point touché est le début, le milieu ou la fin
  const p0 = apply(geom.fromView, ax, o.y);
  const s0 = p0[0] * u[0] + p0[1] * u[1], t0 = p0[0] * n[0] + p0[1] * n[1] - 0.82 * o.size;
  const rows = o.text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\u00ad/g, '').normalize('NFC').split('\n');
  const laid = []; let para = 0, W = 0;
  for (const row of rows) {
    let gl = [], w = 0;
    for (const ch of Array.from(row)) {
      let st = st0, g = st0.app.encode(ch);
      if (!g) for (const id of [faceId('arimo', o.bold, o.italic), 'symboles-R']) { let a = alts.find((x) => x.app.id === id); if (!a) { a = { ...base, app: await doc.faces.get(id) }; alts.push(a); } g = a.app.encode(ch); if (g) { st = a; break; } }
      if (!g) { if (!report.missing.includes(ch)) report.missing.push(ch); continue; }
      gl.push({ st, bytes: g.bytes, w: g.w * o.size, s: w, sp: ch === ' ' }); w += g.w * o.size;
    }
    // Retour automatique avant le bord de la page
    const max = Math.max(60, o.align === 'right' ? ax - 14 : o.align === 'center' ? 2 * Math.min(ax, geom.w - ax) - 28 : geom.w - ax - 14);
    while (w > max) {
      let k = gl.findIndex((g) => g.s + g.w > max); while (k > 0 && !gl[k - 1].sp) k--;
      if (k <= 0) break;
      const rest = gl.slice(k), x0 = rest[0].s; gl = gl.slice(0, k); while (gl.length && gl[gl.length - 1].sp) gl.pop();
      const e = gl[gl.length - 1]; laid.push({ gl, w: e ? e.s + e.w : 0, para }); gl = rest.map((g) => ({ ...g, s: g.s - x0 })); w -= x0; W = max;
    }
    laid.push({ gl, w, para }); para++;
  }
  const next = idsOf(it), U = next(), B = next(), A = Math.max(1, ALIGN.indexOf(o.align)), segs = []; let top = null;
  laid.forEach((l, i) => {
    const off = s0 - (o.align === 'right' ? l.w : o.align === 'center' ? l.w / 2 : 0), t = t0 - i * 1.2 * o.size;
    let seg = null;
    for (const g of l.gl) {
      if (!seg || seg.st !== g.st) { seg = { st: g.st, mark: markOf({ U, P: l.para, B, A, W }), glyphs: [] }; segs.push(seg); }
      seg.glyphs.push({ s: g.s + off, t, bytes: g.bytes, w: g.w });
    }
    if (!top && l.gl.length) top = { x: off * u[0] + t * n[0], y: off * u[1] + t * n[1] };
  });
  if (!segs.length) return report.missing.length ? { page: null, report } : null;
  const tg = { c: it.root, pos: null, gs: { ctm: IDENT, clip: null, ca: 1 } };
  edit.put(tg, group(emitSegments(edit, tg, segs, u, n)));
  return { page: edit.finish(), anchor: top, report };
}

/* ------------------------------------------------------------------ */
/* Images et caches                                                    */
/* ------------------------------------------------------------------ */
/** quad affiché [hg, hd, bd, bg] -> matrice du carré unité vers la page */
export function quadToMatrix(geom, q) {
  const [tl, , br, bl] = q.map(([x, y]) => apply(geom.fromView, x, y));
  return [br[0] - bl[0], br[1] - bl[1], tl[0] - bl[0], tl[1] - bl[1], bl[0], bl[1]];
}

export function embedImage(ctx, im) {
  if (im.ref) return im.ref;
  if (im.kind === 'jpeg') {
    im.ref = ctx.register(ctx.stream(im.bytes, { Type: 'XObject', Subtype: 'Image', Width: im.w, Height: im.h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }));
    return im.ref;
  }
  const n = im.w * im.h, d = im.rgba, rgb = new Uint8Array(n * 3), al = new Uint8Array(n); let opaque = true, gray = true;
  for (let i = 0, p = 0, q = 0; i < n; i++, p += 4) {
    const r = d[p], g = d[p + 1], b = d[p + 2];
    rgb[q++] = r; rgb[q++] = g; rgb[q++] = b; al[i] = d[p + 3];
    if (d[p + 3] !== 255) opaque = false;
    if (r !== g || g !== b) gray = false;
  }
  const base = { Type: 'XObject', Subtype: 'Image', Width: im.w, Height: im.h, BitsPerComponent: 8 };
  const data = gray ? rgb.filter((_, i) => i % 3 === 0) : rgb;
  const extra = opaque ? {} : { SMask: ctx.register(ctx.flateStream(al, { ...base, ColorSpace: 'DeviceGray' })) };
  im.ref = ctx.register(ctx.flateStream(data, { ...base, ColorSpace: gray ? 'DeviceGray' : 'DeviceRGB', ...extra }));
  return im.ref;
}

/** Plus grand groupe q…Q ne dessinant que cette image (son détourage la suit alors). */
function soleLevel(img) {
  let best = null;
  for (let l = img.level; l && l.parent && l.close != null; l = l.parent) { if (l.paints === 1) best = l; else break; }
  return best;
}

/** Déplace, redimensionne ou pivote une image : `to` est la nouvelle matrice page. */
export function moveImage(doc, page, model, img, to) {
  const edit = new PageEdit(doc, page, model.it), c = img.ctx, inv = invert(img.ctm);
  if (!inv) return null;
  const D = mul(inv, to); // transformation page -> page
  const lv = soleLevel(img), box = bboxOf([[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => apply(to, x, y)));
  const outer = lv ? lv.saved.clip : img.clip;
  const inside = !outer || (box[0] >= outer[0] - 0.5 && box[1] >= outer[1] - 0.5 && box[2] <= outer[2] + 0.5 && box[3] <= outer[3] + 0.5);
  if (lv && inside && invert(lv.saved.ctm)) {
    const C = lv.saved.ctm;
    edit.patch(c, lv.bodyStart, lv.bodyStart, ` ${fmtM(mul(mul(C, D), invert(C)))} cm `);
    return { page: edit.finish() };
  }
  if (inside || img.inline) {
    const body = c.bytes.subarray(img.start, img.end), M = fmtM(mul(to, inv));
    edit.patch(c, img.start, img.end, concat([latin1(`q ${M} cm `), body, latin1(' Q')]));
    return { page: edit.finish() };
  }
  // Hors du détourage d'origine : on redessine plus haut dans la pile
  edit.patch(c, img.start, img.end, '');
  const tg = edit.target({ ctx: c, level: img.level, bt: null, end: null }, box, 1), ti = invert(tg.gs.ctm);
  let clip = '';
  if (img.clip && lv) {
    const q = [[img.clip[0], img.clip[1]], [img.clip[2], img.clip[1]], [img.clip[2], img.clip[3]], [img.clip[0], img.clip[3]]].map(([x, y]) => apply(mul(D, ti), x, y));
    clip = q.map(([x, y], i) => `${fmt(x, 3)} ${fmt(y, 3)} ${i ? 'l' : 'm'}`).join(' ') + ' h W n ';
  }
  const nm = edit.name(tg.c, 'XObject', img.ref || doc.ctx.register(img.stream), 'MDFi');
  edit.put(tg, `q ${clip}${fmtM(mul(to, ti))} cm ${pdfName(nm)} Do Q`);
  return { page: edit.finish() };
}

/** Remplace une image par une autre, dessinée selon la matrice page `to`. */
export function replaceImage(doc, page, model, img, im, to) {
  const edit = new PageEdit(doc, page, model.it), c = img.ctx, inv = invert(img.ctm);
  const ref = embedImage(doc.ctx, im);
  edit.done.add(img);
  if (inv) {
    const nm = edit.name(c, 'XObject', ref, 'MDFi');
    edit.patch(c, img.start, img.end, `q ${fmtM(mul(to, inv))} cm ${pdfName(nm)} Do Q`);
  } else return addImage(doc, page, model, im, to);
  if (img.name) edit.dropXObject(c, img.name);
  return { page: edit.finish() };
}

export function removeImage(doc, page, model, img) {
  const edit = new PageEdit(doc, page, model.it);
  edit.done.add(img);
  edit.patch(img.ctx, img.start, img.end, '');
  if (img.name) edit.dropXObject(img.ctx, img.name);
  return { page: edit.finish() };
}

export function addImage(doc, page, model, im, to) {
  const edit = new PageEdit(doc, page, model.it), c = model.it.root;
  const nm = edit.name(c, 'XObject', embedImage(doc.ctx, im), 'MDFi');
  edit.tail(c, `q ${fmtM(to)} cm ${pdfName(nm)} Do Q\n`);
  return { page: edit.finish() };
}

/** Ce qu'un cache recouvre ne doit plus pouvoir être cherché ni copié : le texte lu sur un scan est retiré dessous. */
function hush(edit, b) {
  const set = new Set(); for (const sh of edit.it.shows) if (sh.Tr === 3 || sh.Tr === 7) for (const g of sh.glyphs) { const l = Math.hypot(sh.lin[0], sh.lin[1]) || 1, x = g.x + (sh.lin[0] / l) * g.adv / 2 + sh.lin[2] * sh.size * 0.3, y = g.y + (sh.lin[1] / l) * g.adv / 2 + sh.lin[3] * sh.size * 0.3; if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) set.add(g); }
  if (set.size) edit.removeGlyphs(set);
}
/** Cache : rectangle opaque, balisé pour rester sélectionnable ensuite. */
export function addCover(doc, page, model, quad, color) {
  const edit = new PageEdit(doc, page, model.it), pts = quad.map(([x, y]) => apply(model.geom.fromView, x, y)), b = bboxOf(pts); hush(edit, b);
  edit.tail(model.it.root, coverOps(b, color) + '\n');
  return { page: edit.finish() };
}
const coverOps = (b, color) => `/MDFcover BMC q ${rgbOf(color).map((v) => fmt(v)).join(' ')} rg ${fmt(b[0], 3)} ${fmt(b[1], 3)} ${fmt(b[2] - b[0], 3)} ${fmt(b[3] - b[1], 3)} re f Q EMC`;
export function changeCover(doc, page, model, cv, quad, color) {
  const edit = new PageEdit(doc, page, model.it);
  if (!quad) edit.patch(cv.ctx, cv.start, cv.close, '');
  else { const b = bboxOf(quad.map(([x, y]) => apply(model.geom.fromView, x, y))); hush(edit, b); edit.patch(cv.ctx, cv.start, cv.close, coverOps(b, color)); }
  return { page: edit.finish() };
}

/* ------------------------------------------------------------------ */
/* Texte lu sur une page numérisée                                     */
/* ------------------------------------------------------------------ */
/** `read` : résultat de readPage pour la page telle qu'elle est affichée. Pose le calque de texte, et remet la page à l'endroit si elle ne l'était pas. */
export function addReading(doc, page, model, read) {
  const { it, geom } = model, edit = new PageEdit(doc, page, it), c = it.root, V = place(read, geom.w, geom.h), solid = model.units.filter((u) => !u.invisible).map((u) => bboxOf(u.quad));
  for (const mk of it.layers) edit.patch(mk.ctx, mk.start, mk.close, ''); // nouvelle lecture : l'ancienne disparaît
  // Un texte déjà écrit pour de vrai sur la page n'est pas doublé
  const lines = read.lines.map((l) => ({ ...l, w: l.w.filter((o) => { const [x, y] = apply(V, (o[1] + o[2]) / 2, (l.y[0] + l.y[1]) / 2 - 0.3 * l.s); return !solid.some((b) => x > b[0] - 1 && x < b[2] + 1 && y > b[1] - 1 && y < b[3] + 1); }) })).filter((l) => l.w.length);
  if (!lines.length && !read.turn && !it.layers.length) return null;
  const fonts = doc.readFonts || (doc.readFonts = new Map()), names = new Map(); for (const f of facesOf(lines)) { if (!fonts.has(f)) fonts.set(f, doc.ctx.register(doc.ctx.obj(fontOf(f)))); names.set(f, edit.name(c, 'Font', fonts.get(f), TAG)); }
  const ops = layer(lines, mul(V, geom.fromView), (f) => names.get(f)); if (ops) edit.tail(c, ops + '\n'); const out = edit.finish();
  if (read.turn) { const r = get(doc.ctx, out, 'Rotate'), v = r instanceof PDFNumber ? r.asNumber() : 0; out.set(N('Rotate'), PDFNumber.of((((v + 90 * read.turn) % 360) + 360) % 360)); }
  return { page: out };
}

export const geometry = pageGeometry;
export const bbox = bboxOf;
export const lineQuad = (l, g) => unitQuad([l], g);
export const unitBox = (lines, g) => bboxOf(unitQuad(lines, g));
