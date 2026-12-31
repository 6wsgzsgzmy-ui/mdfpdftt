// Exécute le contenu d'une page (et de ses formulaires XObject) pour relever chaque texte et
// chaque image avec : sa position à l'écran, son style, et l'endroit exact du flux qui le dessine.
import { Lexer, Name, Dict } from './lexer.js';
import { PdfFont } from './fonts.js';
import { toRgb } from './color.js';
import {
  IDENT, PDFArray, PDFDict, PDFName, PDFRef, PDFStream, apply, concat, deref, get, invert, mul, nameOf, numOf, numsOf, raw, streamBytes,
} from './obj.js';

const BLACK = { ops: '0 g', device: true, rgb: [0, 0, 0], ctx: null };
const MAX_DEPTH = 14;

export function pageContents(ctx, pageDict) {
  const c = get(ctx, pageDict, 'Contents');
  if (c instanceof PDFStream) return streamBytes(c);
  if (c instanceof PDFArray) {
    const parts = [];
    for (let i = 0; i < c.size(); i++) {
      const s = deref(ctx, c.get(i));
      if (s instanceof PDFStream) { parts.push(streamBytes(s)); parts.push(Uint8Array.of(10)); }
    }
    return concat(parts);
  }
  return new Uint8Array(0);
}

const quad = (m, x0 = 0, y0 = 0, x1 = 1, y1 = 1) => [apply(m, x0, y0), apply(m, x1, y0), apply(m, x1, y1), apply(m, x0, y1)];
export const bboxOf = (pts) => {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of pts) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a, b, c, d];
};
export const inter = (p, q) => (!p ? q : !q ? p : [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.min(p[2], q[2]), Math.min(p[3], q[3])]);

/** Calques masqués par défaut du document. */
export function hiddenLayers(ctx) {
  const off = new Set();
  const root = ctx.trailerInfo.Root && deref(ctx, ctx.trailerInfo.Root);
  const oc = get(ctx, root, 'OCProperties');
  const d = get(ctx, oc, 'D');
  if (!d) return off;
  if (nameOf(get(ctx, d, 'BaseState')) === 'OFF') { const a = get(ctx, oc, 'OCGs'); if (a instanceof PDFArray) for (let i = 0; i < a.size(); i++) off.add(String(a.get(i))); }
  const on = get(ctx, d, 'ON'); if (on instanceof PDFArray) for (let i = 0; i < on.size(); i++) off.delete(String(on.get(i)));
  const a = get(ctx, d, 'OFF'); if (a instanceof PDFArray) for (let i = 0; i < a.size(); i++) off.add(String(a.get(i)));
  return off;
}

export class Interpreter {
  constructor(ctx, fontCache, hidden) {
    this.ctx = ctx;
    this.fonts = fontCache || new Map();
    this.hidden = hidden || new Set();
    this.shows = []; this.images = []; this.covers = []; this.layers = []; this.thin = []; this.paths = []; this.dots = []; this.ctxs = [];
    this.budget = 3_000_000;
  }

  font(res, name) {
    const fd = get(this.ctx, res, 'Font');
    if (!(fd instanceof PDFDict)) return null;
    const r = fd.get(PDFName.of(name));
    const key = r instanceof PDFRef ? r.toString() : r;
    if (key === undefined) return null;
    let f = this.fonts.get(key);
    if (f === undefined) {
      const d = deref(this.ctx, r);
      try { f = d instanceof PDFDict ? new PdfFont(this.ctx, d, r instanceof PDFRef ? r : null) : null; } catch { f = null; }
      this.fonts.set(key, f);
    }
    return f;
  }

  page(pageDict) {
    const bytes = pageContents(this.ctx, pageDict);
    const res = get(this.ctx, pageDict, 'Resources');
    const root = { id: 0, bytes, res: res instanceof PDFDict ? res : null, parent: null, depth: 0, page: pageDict };
    const gs = {
      ctm: IDENT, clip: null, clipRect: true, fill: BLACK, stroke: BLACK, font: null, fontName: null, size: 0,
      Tc: 0, Tw: 0, Tz: 1, TL: 0, Ts: 0, Tr: 0, ca: 1, caGs: null, lw: 1,
    };
    this.run(root, gs);
    this.root = root;
    return this;
  }

  run(c, gs0) {
    this.ctxs.push(c);
    const { ctx } = this, lx = new Lexer(c.bytes), res = c.res;
    let gs = gs0;
    const top = { parent: null, saved: gs0, open: 0, bodyStart: 0, close: null, paints: 0 };
    let level = top;
    let args = [], argStart = -1;
    let bt = null, tm = IDENT, tlm = IDENT, lastShow = null;
    let path = null, pathStart = -1, segs = 0, pts = null, wantClip = false, pathRects = 0;
    let fillCS = 'DeviceGray', strokeCS = 'DeviceGray', fillOp = '/DeviceGray cs', strokeOp = '/DeviceGray CS';
    const text = (a, b) => { let r = ''; for (let i = a; i < b; i++) r += String.fromCharCode(c.bytes[i]); return r; };
    const marks = [];
    let hide = c.hide || 0;
    c.top = top; c.underflow = []; c.gs0 = gs0; c.dirty = false;

    const num = (i, d = 0) => (typeof args[i] === 'number' ? args[i] : d);
    const paint = () => { for (let l = level; l; l = l.parent) l.paints++; };
    const color = (kind, cs, comps, ops, device) => {
      let rgb = null;
      try { rgb = toRgb(ctx, res, cs, comps); } catch { rgb = [0, 0, 0]; }
      gs = { ...gs, [kind]: { ops, device, rgb, ctx: c, cs, pattern: rgb === null } };
    };
    const ext = (x, y) => {
      const [X, Y] = apply(gs.ctm, x, y);
      if (!path) path = [X, Y, X, Y];
      else { if (X < path[0]) path[0] = X; if (Y < path[1]) path[1] = Y; if (X > path[2]) path[2] = X; if (Y > path[3]) path[3] = Y; }
      return [X, Y];
    };
    const endPath = (start, end, painted) => {
      if (painted && path) {
        paint();
        // Traits et rectangles fins : candidats au rôle de soulignement
        const pw = path[2] - path[0], ph = path[3] - path[1];
        const corner = ([x, y]) => Math.min(Math.abs(x - path[0]), Math.abs(x - path[2])) < 0.02 && Math.min(Math.abs(y - path[1]), Math.abs(y - path[3])) < 0.02;
        const fixed = (painted !== 'stroke' && gs.fill.pattern) || (painted !== 'fill' && gs.stroke.pattern) || false; // motif ancré à la page : ne se déplace pas
        const rec = { ctx: c, start: pathStart, end, pts, bbox: path, painted, gs, level, clips: wantClip, fixed, simple: !fixed && !!pts && pathRects + segs < 6 && (pathRects ? pathRects === 1 && !segs : pts.length === segs + 1) && pts.every(corner) && (segs !== 1 || Math.min(pw, ph) < 0.6) };
        if (!hide && pts && (segs === 1 || pathRects === 1 || rec.simple) && Math.min(pw, ph) < 4 && Math.max(pw, ph) > 3) this.thin.push(rec);
        if (!hide) { if (this.paths.length < 5000) this.paths.push(rec); else this.crowded = true; }
        if (!hide && pw > 0.8 && ph > 0.8 && pw < 12 && ph < 12 && pw < 1.6 * ph && ph < 1.6 * pw && this.dots.length < 3000) this.dots.push([(path[0] + path[2]) / 2, (path[1] + path[3]) / 2]); // puces dessinées
      }
      if (wantClip && path) gs = { ...gs, clip: inter(gs.clip, path), clipRect: gs.clipRect && pathRects === 1 && segs === 0 && Math.abs(gs.ctm[1]) + Math.abs(gs.ctm[2]) < 1e-6 };
      path = null; pts = null; pathStart = -1; segs = 0; pathRects = 0; wantClip = false;
    };

    const show = (items, start, end, op, extra) => {
      const font = gs.font, size = gs.size, m0 = mul(tm, gs.ctm);
      const sg = size < 0 ? -1 : 1;
      const lin = [m0[0] * sg, m0[1] * sg, m0[2] * sg, m0[3] * sg];
      const ux = Math.hypot(lin[0], lin[1]);
      const rec = {
        ctx: c, start, end, op, extra, items: [], glyphs: [], font, fontName: gs.fontName, size: size * sg,
        Tc: gs.Tc * sg, Tw: gs.Tw * sg, Tz: gs.Tz, Ts: gs.Ts * sg, Tr: gs.Tr, lin, fill: gs.fill, stroke: gs.stroke, ca: gs.ca, caGs: gs.caGs, lw: gs.lw,
        bt, level, ctm: gs.ctm, dependent: false, marks: marks.length ? marks.slice() : null, hidden: hide > 0, id: this.shows.length,
      };
      if (lastShow && op !== "'" && op !== '"') lastShow.dependent = true;
      if (font && size && !font.vertical) {
        let x = 0; // avance dans l'espace texte
        for (const it of items) {
          if (typeof it === 'number') { x -= (it / 1000) * size * gs.Tz; rec.items.push(it); continue; }
          if (!(it instanceof Uint8Array)) continue;
          for (const [code, len] of font.codes(it)) {
            const g = font.info(code, len);
            font.used.set(code, (font.used.get(code) || 0) + 1);
            const adv = (g.w * size + gs.Tc + (g.space ? gs.Tw : 0)) * gs.Tz;
            const p = apply(m0, x, gs.Ts);
            const gl = { g, x: p[0], y: p[1], adv: adv * sg * ux, nat: g.w * size * sg * gs.Tz * ux, show: rec, i: rec.glyphs.length };
            rec.items.push(gl); rec.glyphs.push(gl);
            x += adv;
          }
        }
        tm = mul([1, 0, 0, 1, x, 0], tm);
      }
      paint();
      lastShow = rec;
      this.shows.push(rec);
    };

    for (;;) {
      lx.skip();
      const st = lx.p;
      const t = lx.next();
      if (t === null) break;
      if (!t.op) { if (!args.length) argStart = st; args.push(t.v); if (args.length > 64) args.shift(); continue; }
      const op = t.op, start = args.length ? argStart : lx.s, end = lx.p;
      if (--this.budget < 0) break;
      if (level === top && (op === 'cm' || op === 'gs' || op === 'W' || op === 'W*')) c.dirty = true;
      switch (op) {
        case 'q': {
          const l = { ctx: c, parent: level, own: false, saved: gs, open: start, bodyStart: end, close: null, closeStart: null, paints: 0, cs: [fillCS, strokeCS, fillOp, strokeOp] };
          level = l; break;
        }
        case 'Q':
          if (level.parent) { level.close = end; level.closeStart = start; gs = level.saved; [fillCS, strokeCS, fillOp, strokeOp] = level.cs; level = level.parent; }
          else c.underflow.push([start, end]);
          break;
        case 'cm': if (args.length >= 6) gs = { ...gs, ctm: mul(args.slice(-6).map(Number), gs.ctm) }; break;
        case 'w': gs = { ...gs, lw: num(0, 1) }; break;
        case 'gs': {
          const n = args[0] instanceof Name ? args[0].n : null;
          const d = n && get(ctx, get(ctx, res, 'ExtGState'), n);
          if (d) {
            const ca = numOf(get(ctx, d, 'ca')), f = get(ctx, d, 'Font');
            const upd = {};
            if (ca !== undefined) { upd.ca = ca; upd.caGs = n; }
            if (f instanceof PDFArray) { upd.font = null; upd.size = numOf(deref(ctx, f.get(1)), 0); }
            gs = { ...gs, ...upd };
          }
          break;
        }
        // Texte
        case 'BT': bt = { level, start, end, et: null, etEnd: null }; tm = tlm = IDENT; lastShow = null; break;
        case 'ET': if (bt) { bt.et = start; bt.etEnd = end; bt.after = gs; } bt = null; lastShow = null; break;
        case 'Tf': {
          const n = args[0] instanceof Name ? args[0].n : null;
          if (n) gs = { ...gs, font: this.font(res, n), fontName: n, size: num(1) };
          break;
        }
        case 'Tc': gs = { ...gs, Tc: num(0) }; break;
        case 'Tw': gs = { ...gs, Tw: num(0) }; break;
        case 'Tz': gs = { ...gs, Tz: num(0, 100) / 100 }; break;
        case 'TL': gs = { ...gs, TL: num(0) }; break;
        case 'Ts': gs = { ...gs, Ts: num(0) }; break;
        case 'Tr': gs = { ...gs, Tr: num(0) }; break;
        case 'Td': tlm = mul([1, 0, 0, 1, num(0), num(1)], tlm); tm = tlm; lastShow = null; break;
        case 'TD': gs = { ...gs, TL: -num(1) }; tlm = mul([1, 0, 0, 1, num(0), num(1)], tlm); tm = tlm; lastShow = null; break;
        case 'Tm': if (args.length >= 6) { tlm = args.slice(-6).map(Number); tm = tlm; } lastShow = null; break;
        case 'T*': tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; lastShow = null; break;
        case 'Tj': show([args[args.length - 1]], start, end, op); break;
        case 'TJ': show(Array.isArray(args[args.length - 1]) ? args[args.length - 1] : [], start, end, op); break;
        case "'": tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; show([args[args.length - 1]], start, end, op); break;
        case '"': gs = { ...gs, Tw: num(0), Tc: num(1) }; tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; show([args[2]], start, end, op, [num(0), num(1)]); break;
        // Couleurs
        case 'g': fillCS = 'DeviceGray'; fillOp = '/DeviceGray cs'; color('fill', fillCS, [num(0)], `${num(0)} g`, true); break;
        case 'G': strokeCS = 'DeviceGray'; strokeOp = '/DeviceGray CS'; color('stroke', strokeCS, [num(0)], `${num(0)} G`, true); break;
        case 'rg': fillCS = 'DeviceRGB'; fillOp = '/DeviceRGB cs'; color('fill', fillCS, [num(0), num(1), num(2)], `${num(0)} ${num(1)} ${num(2)} rg`, true); break;
        case 'RG': strokeCS = 'DeviceRGB'; strokeOp = '/DeviceRGB CS'; color('stroke', strokeCS, [num(0), num(1), num(2)], `${num(0)} ${num(1)} ${num(2)} RG`, true); break;
        case 'k': fillCS = 'DeviceCMYK'; fillOp = '/DeviceCMYK cs'; color('fill', fillCS, [num(0), num(1), num(2), num(3)], `${num(0)} ${num(1)} ${num(2)} ${num(3)} k`, true); break;
        case 'K': strokeCS = 'DeviceCMYK'; strokeOp = '/DeviceCMYK CS'; color('stroke', strokeCS, [num(0), num(1), num(2), num(3)], `${num(0)} ${num(1)} ${num(2)} ${num(3)} K`, true); break;
        case 'cs': case 'CS': {
          const n = args[0] instanceof Name ? args[0].n : 'DeviceGray';
          const k = op === 'cs' ? 'fill' : 'stroke';
          if (op === 'cs') { fillCS = n; fillOp = text(start, end); } else { strokeCS = n; strokeOp = text(start, end); }
          color(k, n, /CMYK/.test(n) ? [0, 0, 0, 1] : [0, 0, 0], text(start, end), /^Device/.test(n));
          break;
        }
        case 'sc': case 'scn': case 'SC': case 'SCN': {
          const f = op[0] === 's', k = f ? 'fill' : 'stroke', cs = f ? fillCS : strokeCS;
          const comps = args.filter((a) => typeof a === 'number');
          color(k, cs, comps, `${f ? fillOp : strokeOp} ${text(start, end)}`, /^Device/.test(cs));
          break;
        }
        // Chemins
        case 'm': { if (pathStart < 0) pathStart = start; const p = ext(num(0), num(1)); if (!pts) pts = [p]; else segs = 99; break; }
        case 'l': { const p = ext(num(0), num(1)); segs++; if (pts && pts.length < 5) pts.push(p); break; }
        case 'c': ext(num(0), num(1)); ext(num(2), num(3)); ext(num(4), num(5)); segs = 99; break;
        case 'v': case 'y': ext(num(0), num(1)); ext(num(2), num(3)); segs = 99; break;
        case 'h': break;
        case 're': {
          if (pathStart < 0) pathStart = start;
          const x = num(0), y = num(1), w = num(2), h = num(3);
          const q = [ext(x, y), ext(x + w, y), ext(x + w, y + h), ext(x, y + h)];
          pathRects++; if (!pts) pts = q; break;
        }
        case 'W': case 'W*': wantClip = true; break;
        case 'n': endPath(start, end, null); break;
        case 'f': case 'F': case 'f*': endPath(start, end, 'fill'); break;
        case 'S': case 's': endPath(start, end, 'stroke'); break;
        case 'B': case 'B*': case 'b': case 'b*': endPath(start, end, 'both'); break;
        case 'sh': paint(); if (!hide && gs.clip) this.paths.push({ ctx: c, start, end, bbox: gs.clip, gs, level, clips: true, simple: false }); break; // dégradé
        // Contenu balisé
        case 'BMC': case 'BDC': {
          const tag = args[0] instanceof Name ? args[0].n : '';
          const mk = { tag, start, end, ctx: c, prop: args[1], level };
          if (tag === 'MDFbloc' && !bt && level.parent && start - level.bodyStart < 3) level.own = true; // groupe écrit par l'app
          if (tag === 'OC' && args[1] instanceof Name) {
            const pr = raw(get(ctx, get(ctx, res, 'Properties') ? res : null, 'Properties'), args[1].n);
            if (pr && this.isHidden(pr)) { mk.hide = true; hide++; }
          }
          if (args[1] instanceof Dict && args[1].get('ActualText') !== undefined) mk.actual = true;
          else if (args[1] instanceof Name) { const pd = get(ctx, get(ctx, res, 'Properties'), args[1].n); if (pd instanceof PDFDict && pd.get(PDFName.of('ActualText'))) mk.actual = true; }
          marks.push(mk); break;
        }
        case 'EMC': {
          const mk = marks.pop();
          if (mk) {
            if (mk.hide) hide--;
            mk.close = end; mk.closeStart = start;
            if (mk.tag === 'MDFcover' && mk.quad) this.covers.push(mk); else if (mk.tag === 'MDFlu') this.layers.push(mk); // texte lu par l'app sur une page numérisée
          }
          break;
        }
        // Objets externes
        case 'Do': if (args[0] instanceof Name) this.xobject(c, args[0].n, gs, level, start, end, marks, hide, paint); break;
        case 'BI': {
          const d = {};
          for (;;) {
            const k = lx.next();
            if (!k || k.op === 'ID') break;
            if (k.op) continue;
            const v = lx.next();
            if (!v || v.op === 'ID') break;
            if (k.v instanceof Name) d[k.v.n] = v.v;
          }
          const W = d.W ?? d.Width ?? 0, H = d.H ?? d.Height ?? 0, bpc = (d.IM ?? d.ImageMask) ? 1 : d.BPC ?? d.BitsPerComponent ?? 8;
          const csn = d.CS ?? d.ColorSpace; const csName = csn instanceof Name ? csn.n : null;
          const nc = (d.IM ?? d.ImageMask) ? 1 : csName === 'G' || csName === 'DeviceGray' || Array.isArray(csn) ? 1 : csName === 'CMYK' || csName === 'DeviceCMYK' ? 4 : 3;
          lx.inlineData(d.F ?? d.Filter ? 0 : Math.ceil((W * bpc * nc) / 8) * H);
          paint();
          this.images.push({ ctx: c, start, end: lx.p, inline: true, w: W, h: H, mask: !!(d.IM ?? d.ImageMask), ctm: gs.ctm, clip: gs.clip, clipRect: gs.clipRect, level, quad: quad(gs.ctm), hidden: hide > 0, id: this.images.length });
          break;
        }
        default:
      }
      if (op === 're' && marks.length && marks[marks.length - 1].tag === 'MDFcover') marks[marks.length - 1].quad = pts;
      args = [];
    }
    if (bt) { bt.et = null; }
    c.unclosed = 0; for (let l = level; l.parent; l = l.parent) c.unclosed++;
    c.openText = !!bt; c.openMarks = marks.length;
    c.final = gs; c.endLevel = level;
  }

  isHidden(o) {
    if (o instanceof PDFRef && this.hidden.has(String(o))) return true;
    const d = deref(this.ctx, o);
    if (!(d instanceof PDFDict) || nameOf(get(this.ctx, d, 'Type')) !== 'OCMD') return false;
    const g = raw(d, 'OCGs'), list = deref(this.ctx, g) instanceof PDFArray ? deref(this.ctx, g).asArray() : [g];
    return list.length > 0 && list.every((r) => this.hidden.has(String(r)));
  }

  xobject(c, name, gs, level, start, end, marks, hide, paint) {
    const { ctx } = this;
    const xd = get(ctx, c.res, 'XObject');
    const ref = raw(xd, name), x = deref(ctx, ref);
    if (!(x instanceof PDFStream)) return;
    const oc = raw(x.dict, 'OC');
    const hidden = hide > 0 || !!(oc && this.isHidden(oc));
    const sub = nameOf(get(ctx, x, 'Subtype'));
    if (sub === 'Image') {
      paint();
      this.images.push({
        ctx: c, start, end, name, ref: ref instanceof PDFRef ? ref : null, stream: x, w: numOf(get(ctx, x, 'Width'), 0), h: numOf(get(ctx, x, 'Height'), 0),
        mask: String(get(ctx, x, 'ImageMask')) === 'true', ctm: gs.ctm, clip: gs.clip, clipRect: gs.clipRect, level, quad: quad(gs.ctm), hidden, id: this.images.length,
      });
      return;
    }
    if (sub !== 'Form' && !get(ctx, x, 'BBox')) return;
    paint();
    if (c.depth >= MAX_DEPTH) return;
    for (let p = c; p; p = p.parent) if (p.stream === x) return; // boucle
    const m = numsOf(ctx, get(ctx, x, 'Matrix')) || IDENT;
    const bb = numsOf(ctx, get(ctx, x, 'BBox'));
    const ctm = mul(m, gs.ctm);
    let bytes; try { bytes = streamBytes(x); } catch { return; }
    if (bytes.length > 40_000_000) return;
    const own = get(ctx, x, 'Resources');
    const clip = bb ? inter(gs.clip, bboxOf(quad(ctm, bb[0], bb[1], bb[2], bb[3]))) : gs.clip;
    const child = {
      id: this.ctxs.length, bytes, res: own instanceof PDFDict ? own : c.res, inheritsRes: !(own instanceof PDFDict), parent: c, depth: c.depth + 1,
      stream: x, ref, name, doStart: start, doEnd: end, doLevel: level, doGs: gs, hide: hidden ? 1 : 0,
    };
    this.run(child, { ...gs, ctm, clip });
  }
}

/** Matrice page -> affichage (origine en haut à gauche, y vers le bas), rotation comprise. */
export function pageGeometry(ctx, pageDict) {
  const box = (k) => { const b = numsOf(ctx, get(ctx, pageDict, k)); return b && b.length === 4 ? [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])] : null; };
  let mb = box('MediaBox');
  if (!mb || mb[2] - mb[0] < 1 || mb[3] - mb[1] < 1) mb = [0, 0, 612, 792];
  let cb = box('CropBox') || mb;
  cb = inter(mb, cb);
  if (cb[2] - cb[0] < 1 || cb[3] - cb[1] < 1) cb = mb;
  const rot = (((Math.round(numOf(get(ctx, pageDict, 'Rotate'), 0) / 90) * 90) % 360) + 360) % 360;
  const [x0, y0, x1, y1] = cb, w = x1 - x0, h = y1 - y0;
  let m;
  if (rot === 0) m = [1, 0, 0, -1, -x0, y1];
  else if (rot === 90) m = [0, 1, 1, 0, -y0, -x0];
  else if (rot === 180) m = [-1, 0, 0, 1, x1, -y0];
  else m = [0, -1, -1, 0, y1, x1];
  return { box: cb, rot, w: rot % 180 ? h : w, h: rot % 180 ? w : h, toView: m, fromView: invert(m) };
}
