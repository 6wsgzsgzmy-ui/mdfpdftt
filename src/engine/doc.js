// Document modifiable : pages, historique d'annulation, fusion, export.
import { PDFContext, readPdf } from './pdflib.js';
import {
  N, PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString,
  deref, get, nameOf, numOf, numsOf, raw, textOf,
} from './obj.js';
import { Interpreter, hiddenLayers, pageGeometry } from './interpret.js';
import { buildLayout } from './layout.js';
import { writePdf } from './writer.js';

const INHERIT = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
let uid = 1;

export class EditableDoc {
  constructor(ctx, faces) {
    this.ctx = ctx; this.faces = faces;
    this.pages = []; this.undoStack = []; this.redoStack = [];
    this.fonts = new Map(); this.models = new WeakMap(); this.faceRefs = new Map(); this.hidden = new Set();
    this.version = 0; this.everRefs = new Set();
  }

  static async open(bytes, faces) {
    let ctx;
    try { ctx = await readPdf(bytes); } catch (e) { throw new Error('PARSE: ' + (e && e.message)); }
    const doc = new EditableDoc(ctx, faces);
    doc.readPages();
    if (!doc.pages.length) throw new Error('PARSE: aucune page');
    doc.hidden = hiddenLayers(doc.ctx);
    return doc;
  }

  static empty(faces) {
    const ctx = PDFContext.create();
    ctx.trailerInfo.Root = ctx.register(ctx.obj({ Type: 'Catalog' }));
    return new EditableDoc(ctx, faces);
  }

  get root() { return deref(this.ctx, this.ctx.trailerInfo.Root); }

  readPages() {
    const { ctx } = this, seen = new Set();
    const walk = (ref, inh, depth) => {
      const o = deref(ctx, ref);
      if (!(o instanceof PDFDict) || seen.has(o) || depth > 60) return;
      seen.add(o);
      const cur = { ...inh };
      for (const k of INHERIT) { const v = o.get(N(k)); if (v !== undefined && v !== PDFNull) cur[k] = v; }
      const kids = get(ctx, o, 'Kids');
      if (kids instanceof PDFArray && nameOf(get(ctx, o, 'Type')) !== 'Page') { for (let i = 0; i < kids.size(); i++) walk(kids.get(i), cur, depth + 1); return; }
      const d = PDFDict.withContext(ctx);
      for (const [k, v] of o.entries()) if (k !== N('Parent')) d.set(k, v);
      for (const k of INHERIT) if (cur[k] !== undefined) d.set(N(k), cur[k]);
      d.set(N('Type'), N('Page'));
      this.pages.push({ id: uid++, ref: ref instanceof PDFRef ? ref : ctx.register(d), dict: d, origin: this.pages.length });
    };
    walk(raw(this.root, 'Pages'), {}, 0);
    for (const p of this.pages) this.everRefs.add(p.ref.toString());
  }

  faceRef(face) {
    let r = this.faceRefs.get(face.id);
    if (r) return r;
    // Déjà incorporée lors d'une modification précédente ?
    const want = 'MDFPDF+' + face.meta.ps;
    for (const [ref, o] of this.ctx.enumerateIndirectObjects()) {
      if (!(o instanceof PDFDict) || nameOf(o.get(N('BaseFont'))) !== want || nameOf(o.get(N('Subtype'))) !== 'Type0') continue;
      const df = get(this.ctx, o, 'DescendantFonts'), f = df && get(this.ctx, get(this.ctx, deref(this.ctx, df.get(0)), 'FontDescriptor'), 'FontFile2');
      if (f instanceof PDFStream && numOf(get(this.ctx, f, 'Length1')) === face.bytes.length) { r = ref; break; }
    }
    if (!r) r = face.embed(this.ctx);
    this.faceRefs.set(face.id, r);
    return r;
  }

  /** Analyse d'une page (mise en cache tant que la page ne change pas). */
  model(i) {
    const p = this.pages[i];
    let m = this.models.get(p.dict);
    if (!m) {
      const it = new Interpreter(this.ctx, this.fonts, this.hidden).page(p.dict);
      const geom = pageGeometry(this.ctx, p.dict);
      const lay = buildLayout(it, geom);
      m = { it, geom, ...lay };
      this.models.set(p.dict, m);
    }
    return m;
  }

  // --- historique
  /** objs : objets partagés modifiés (champs de formulaire), sous la forme [réf, avant, après]. */
  commit(pages, label, objs = null) {
    if (objs) for (const [r, , after] of objs) this.ctx.assign(r, after);
    this.undoStack.push({ pages: this.pages, label, objs });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = []; this.pages = pages; this.version++;
  }
  /** Remplace l'état courant sans créer d'étape (aperçu pendant la saisie). */
  setPage(i, dict) { const a = this.pages.slice(); a[i] = { ...a[i], dict, origin: null }; return a; }
  undo() { const s = this.undoStack.pop(); if (!s) return null; if (s.objs) for (const [r, old] of s.objs) this.ctx.assign(r, old); this.redoStack.push({ pages: this.pages, label: s.label, objs: s.objs }); const before = this.pages; this.pages = s.pages; this.version++; return { label: s.label, page: firstDiff(before, s.pages) }; }
  redo() { const s = this.redoStack.pop(); if (!s) return null; if (s.objs) for (const [r, , after] of s.objs) this.ctx.assign(r, after); this.undoStack.push({ pages: this.pages, label: s.label, objs: s.objs }); const before = this.pages; this.pages = s.pages; this.version++; return { label: s.label, page: firstDiff(before, s.pages) }; }

  // --- pages
  reorder(ids) { const m = new Map(this.pages.map((p) => [p.id, p])); this.commit(ids.map((i) => m.get(i)).filter(Boolean), 'Ordre des pages'); }
  removePages(ids) { const s = new Set(ids); this.commit(this.pages.filter((p) => !s.has(p.id)), ids.length > 1 ? 'Suppression de pages' : 'Suppression de page'); }
  rotatePages(ids, by = 90) {
    const s = new Set(ids);
    this.commit(this.pages.map((p) => {
      if (!s.has(p.id)) return p;
      const d = p.dict.clone(); d.set(N('Rotate'), PDFNumber.of((((numOf(get(this.ctx, d, 'Rotate'), 0) + by) % 360) + 360) % 360));
      return { ...p, dict: d, origin: null };
    }), 'Rotation');
  }

  // --- export
  signed() {
    const f = get(this.ctx, get(this.ctx, this.root, 'AcroForm'), 'SigFlags');
    return !!(numOf(f, 0) & 1);
  }

  save() {
    const { ctx } = this, override = new Map();
    const pagesRef = ctx.nextRef(), kids = [];
    const used = new Set();
    for (const p of this.pages) {
      let ref = p.ref; if (used.has(ref.toString())) ref = ctx.nextRef();
      used.add(ref.toString());
      const d = p.dict.clone(); d.set(N('Parent'), pagesRef);
      override.set(ref.toString(), d); kids.push(ref);
    }
    // Pages retirées : leurs références éventuelles (liens, signets) deviennent nulles
    let removed = false;
    for (const k of this.everRefs) if (!used.has(k)) { override.set(k, PDFNull); removed = true; }
    const pg = ctx.obj({ Type: 'Pages', Count: kids.length }); pg.set(N('Kids'), ctx.obj(kids));
    override.set(pagesRef.toString(), pg);
    const root = this.root.clone(); root.set(N('Pages'), pagesRef);
    for (const k of ['Version', 'PageLabels']) root.delete(N(k));
    this.cleanRoot(root, used, removed);
    const infoSrc = deref(ctx, ctx.trailerInfo.Info), info = infoSrc instanceof PDFDict ? infoSrc.clone() : ctx.obj({});
    const now = new Date(), z = (x) => String(x).padStart(2, '0');
    info.set(N('ModDate'), PDFString.of(`D:${now.getUTCFullYear()}${z(now.getUTCMonth() + 1)}${z(now.getUTCDate())}${z(now.getUTCHours())}${z(now.getUTCMinutes())}${z(now.getUTCSeconds())}Z`));
    const ids = numsId(ctx);
    return writePdf(ctx, root, { info, id: ids, override });
  }

  /** Retire du catalogue ce qui pointe vers des pages supprimées. */
  cleanRoot(root, used, removed) {
    const { ctx } = this;
    const oa = get(ctx, root, 'OpenAction');
    const target = oa instanceof PDFArray ? oa.get(0) : null;
    if (target instanceof PDFRef && !used.has(target.toString())) root.delete(N('OpenAction'));
    const af = get(ctx, root, 'AcroForm');
    if (af instanceof PDFDict && removed) {
      // Champs dont la page a été supprimée
      const live = new Set();
      for (const p of this.pages) { const a = get(ctx, p.dict, 'Annots'); if (a instanceof PDFArray) for (let i = 0; i < a.size(); i++) live.add(String(a.get(i))); }
      const keep = (ref, d = 0) => { const f = deref(ctx, ref); if (!(f instanceof PDFDict) || d > 30) return false; if (live.has(String(ref))) return true; const k = get(ctx, f, 'Kids'); if (!(k instanceof PDFArray)) return !get(ctx, f, 'Subtype'); return k.asArray().some((x) => keep(x, d + 1)); };
      const fl = get(ctx, af, 'Fields');
      if (fl instanceof PDFArray) { const n = af.clone(); n.set(N('Fields'), ctx.obj(fl.asArray().filter((r) => keep(r)))); root.set(N('AcroForm'), n); }
    }
  }

  /** PDF d'une seule page, pour l'afficher après modification. */
  renderBytes(dict) {
    const { ctx } = this;
    const pr = ctx.nextRef(), pg = ctx.nextRef(), override = new Map();
    let d = dict.clone(); d.set(N('Parent'), pg);
    const an = get(ctx, d, 'Annots');
    const fields = [];
    if (an instanceof PDFArray) {
      const l = [];
      for (const r of an.asArray()) {
        const x = deref(ctx, r), sub = x instanceof PDFDict ? nameOf(get(ctx, x, 'Subtype')) : 'Popup'; if (sub === 'Popup') continue;
        if (sub !== 'Widget') { l.push(r); continue; }
        // Champ de formulaire : copie autonome, avec ce qu'il hérite de ses parents
        const w = x.clone(); let g = 0;
        for (let up = get(ctx, x, 'Parent'); up instanceof PDFDict && g++ < 30; up = get(ctx, up, 'Parent')) for (const k of ['FT', 'Ff', 'V', 'DA', 'Q', 'MaxLen', 'Opt']) if (!w.get(N(k)) && up.get(N(k))) w.set(N(k), up.get(N(k)));
        w.delete(N('Parent')); w.delete(N('Kids')); w.set(N('T'), PDFString.of('c' + fields.length));
        const wr = ctx.nextRef(); override.set(wr.toString(), w); fields.push(wr); l.push(wr);
      }
      d.set(N('Annots'), ctx.obj(l));
    }
    override.set(pr.toString(), d);
    const pages = ctx.obj({ Type: 'Pages', Count: 1 }); pages.set(N('Kids'), ctx.obj([pr])); override.set(pg.toString(), pages);
    const root = ctx.obj({ Type: 'Catalog' }); root.set(N('Pages'), pg);
    const oc = raw(this.root, 'OCProperties'); if (oc) root.set(N('OCProperties'), oc);
    if (fields.length) {
      const af = get(ctx, this.root, 'AcroForm'), f = ctx.obj({}); f.set(N('Fields'), ctx.obj(fields));
      for (const k of ['DR', 'DA', 'Q']) { const v = raw(af, k); if (v) f.set(N(k), v); }
      root.set(N('AcroForm'), f);
    }
    return writePdf(ctx, root, { render: true, compress: false, override });
  }

  /** Ajoute les pages d'un autre document (fusion) à la position `at`. */
  append(src, { at = this.pages.length, title = null, outline = false, label = 'Fusion' } = {}) {
    const cp = new Copier(src, this), add = [];
    for (const p of src.pages) { const ref = this.ctx.nextRef(); cp.pageRefs.set(p.ref.toString(), ref); add.push({ p, ref }); }
    const pages = add.map(({ p, ref }) => {
      const d = cp.dict(p.dict, true); this.ctx.assign(ref, d); this.everRefs.add(ref.toString());
      return { id: uid++, ref, dict: d, origin: null };
    });
    cp.run();
    mergeForms(src, this, cp); mergeLayers(src, this, cp);
    if (outline) mergeOutlines(src, this, cp, title, pages[0]);
    cp.run();
    this.hidden = hiddenLayers(this.ctx);
    const a = this.pages.slice(); a.splice(at, 0, ...pages);
    this.commit(a, label);
    return pages.map((p) => p.id);
  }
}

function firstDiff(a, b) { const n = Math.max(a.length, b.length); for (let i = 0; i < n; i++) if (!a[i] || !b[i] || a[i].dict !== b[i].dict || a[i].id !== b[i].id) return Math.min(i, b.length - 1); return 0; }
function numsId(ctx) {
  const a = deref(ctx, ctx.trailerInfo.ID);
  const f = a instanceof PDFArray ? deref(ctx, a.get(0)) : null;
  if (f && f.asBytes) { const b = f.asBytes(); if (b.length === 16) return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); }
  return null;
}

/* ---------------- copie d'objets entre documents ---------------- */
const DROP = new Set(['StructParent', 'StructParents', 'PieceInfo', 'B', 'Parent0']);
class Copier {
  constructor(src, dst) { this.s = src.ctx; this.d = dst.ctx; this.src = src; this.map = new Map(); this.pageRefs = new Map(); this.queue = []; this.allPages = new Set(src.pages.map((p) => p.ref.toString())); }
  ref(r) {
    const k = r.toString();
    if (this.pageRefs.has(k)) return this.pageRefs.get(k);
    let t = this.map.get(k);
    if (!t) {
      const o = this.s.lookup(r);
      if (o === undefined || o === PDFNull) return PDFNull;
      if (o instanceof PDFDict && nameOf(get(this.s, o, 'Type')) === 'Page') return PDFNull;
      t = this.d.nextRef(); this.map.set(k, t); this.queue.push([o, t]);
    }
    return t;
  }
  val(o) {
    if (o instanceof PDFRef) return this.ref(o);
    if (o instanceof PDFDict) return this.dict(o);
    if (o instanceof PDFArray) { const a = PDFArray.withContext(this.d); for (const x of o.asArray()) a.push(this.val(x)); return a; }
    if (o instanceof PDFStream) return this.stream(o);
    return o;
  }
  dict(o, isPage = false) {
    const d = PDFDict.withContext(this.d);
    const sub = nameOf(get(this.s, o, 'Subtype')), act = nameOf(get(this.s, o, 'S'));
    for (const [k, v] of o.entries()) {
      const n = k.decodeText();
      if (DROP.has(n) || (isPage && n === 'Parent')) continue;
      if ((n === 'Dest' && sub === 'Link') || (n === 'D' && act === 'GoTo')) { const x = resolveDest(this.src, v); if (x) d.set(k, this.val(x)); continue; }
      const c = this.val(v);
      if (c !== PDFNull) d.set(k, c);
    }
    return d;
  }
  stream(o) { return PDFRawStream.of(this.dict(o.dict), o instanceof PDFRawStream ? o.contents : o.getContents()); }
  run() { while (this.queue.length) { const [o, t] = this.queue.pop(); this.d.assign(t, o instanceof PDFStream ? this.stream(o) : this.val(o)); } }
}

/** Destination nommée -> destination explicite. */
function resolveDest(doc, v) {
  const { ctx } = doc; let o = deref(ctx, v);
  if (o instanceof PDFArray) return o;
  const key = o instanceof PDFName ? nameOf(o) : textOf(o);
  if (key === undefined) return null;
  if (!doc.dests) {
    doc.dests = new Map();
    const old = get(ctx, doc.root, 'Dests'); if (old instanceof PDFDict) for (const [k, x] of old.entries()) doc.dests.set(k.decodeText(), x);
    const seen = new Set();
    const walk = (n) => {
      if (!(n instanceof PDFDict) || seen.has(n)) return; seen.add(n);
      const a = get(ctx, n, 'Names'); if (a instanceof PDFArray) for (let i = 0; i + 1 < a.size(); i += 2) { const t = textOf(deref(ctx, a.get(i))); if (t !== undefined) doc.dests.set(t, a.get(i + 1)); }
      const k = get(ctx, n, 'Kids'); if (k instanceof PDFArray) for (let i = 0; i < k.size(); i++) walk(deref(ctx, k.get(i)));
    };
    walk(get(ctx, get(ctx, doc.root, 'Names'), 'Dests'));
  }
  o = deref(ctx, doc.dests.get(key));
  if (o instanceof PDFDict) o = get(ctx, o, 'D');
  return o instanceof PDFArray ? o : null;
}

function mergeForms(src, dst, cp) {
  const sf = get(src.ctx, src.root, 'AcroForm');
  if (!(sf instanceof PDFDict)) return;
  const roots = new Map();
  for (const p of src.pages) {
    const an = get(src.ctx, p.dict, 'Annots'); if (!(an instanceof PDFArray)) continue;
    for (let i = 0; i < an.size(); i++) {
      let r = an.get(i), d = deref(src.ctx, r), g = 0;
      if (!(d instanceof PDFDict) || nameOf(get(src.ctx, d, 'Subtype')) !== 'Widget') continue;
      for (let up = raw(d, 'Parent'); up instanceof PDFRef && g++ < 30; up = raw(d, 'Parent')) { r = up; d = deref(src.ctx, up); }
      if (r instanceof PDFRef) roots.set(r.toString(), r);
    }
  }
  if (!roots.size) return;
  let df = get(dst.ctx, dst.root, 'AcroForm');
  const base = df instanceof PDFDict ? df.clone() : dst.ctx.obj({});
  const fields = get(dst.ctx, base, 'Fields') instanceof PDFArray ? get(dst.ctx, base, 'Fields').asArray().slice() : [];
  const names = new Set(fields.map((r) => textOf(get(dst.ctx, deref(dst.ctx, r), 'T'))));
  cp.run();
  for (const r of roots.values()) {
    const t = cp.ref(r); cp.run();
    const f = deref(dst.ctx, t); if (!(f instanceof PDFDict)) continue;
    let nm = textOf(get(dst.ctx, f, 'T'));
    if (nm !== undefined && names.has(nm)) { let k = 2; while (names.has(`${nm}_${k}`)) k++; nm = `${nm}_${k}`; f.set(N('T'), PDFHexString.fromText(nm)); }
    names.add(nm); fields.push(t);
  }
  base.set(N('Fields'), dst.ctx.obj(fields));
  if (!base.get(N('DA')) && sf.get(N('DA'))) base.set(N('DA'), cp.val(sf.get(N('DA'))));
  if (get(src.ctx, sf, 'NeedAppearances') === PDFBool.True) base.set(N('NeedAppearances'), PDFBool.True);
  const sdr = get(src.ctx, sf, 'DR');
  if (sdr instanceof PDFDict) {
    const cur = get(dst.ctx, base, 'DR');
    if (!(cur instanceof PDFDict)) base.set(N('DR'), cp.val(sdr));
    else {
      const n = cur.clone(), sfont = get(src.ctx, sdr, 'Font'), dfont = get(dst.ctx, cur, 'Font');
      if (sfont instanceof PDFDict) { const m = dfont instanceof PDFDict ? dfont.clone() : dst.ctx.obj({}); for (const [k, v] of sfont.entries()) if (!m.get(k)) m.set(k, cp.val(v)); n.set(N('Font'), m); }
      base.set(N('DR'), n);
    }
  }
  dst.root.set(N('AcroForm'), dst.ctx.register(base));
}

function mergeLayers(src, dst, cp) {
  const so = get(src.ctx, src.root, 'OCProperties'); if (!(so instanceof PDFDict)) return;
  const sd = get(src.ctx, so, 'D'), cur = get(dst.ctx, dst.root, 'OCProperties');
  const arr = (ctx, d, k) => { const a = get(ctx, d, k); return a instanceof PDFArray ? a.asArray() : []; };
  const groups = arr(src.ctx, so, 'OCGs').map((r) => cp.val(r));
  let off = arr(src.ctx, sd, 'OFF');
  if (nameOf(get(src.ctx, sd, 'BaseState')) === 'OFF') { const on = new Set(arr(src.ctx, sd, 'ON').map(String)); off = arr(src.ctx, so, 'OCGs').filter((r) => !on.has(String(r))); }
  off = off.map((r) => cp.val(r));
  const cd = get(dst.ctx, cur, 'D');
  const D = cd instanceof PDFDict ? cd.clone() : dst.ctx.obj({});
  D.set(N('OFF'), dst.ctx.obj([...arr(dst.ctx, cd, 'OFF'), ...off]));
  D.set(N('Order'), dst.ctx.obj([...arr(dst.ctx, cd, 'Order'), ...groups]));
  const O = dst.ctx.obj({}); O.set(N('OCGs'), dst.ctx.obj([...arr(dst.ctx, cur, 'OCGs'), ...groups])); O.set(N('D'), D);
  dst.root.set(N('OCProperties'), dst.ctx.register(O));
}

/** Un signet par document fusionné, contenant ses propres signets. */
function mergeOutlines(src, dst, cp, title, page) {
  const { ctx } = dst;
  let oref = raw(dst.root, 'Outlines');
  if (!(deref(ctx, oref) instanceof PDFDict)) { oref = ctx.register(ctx.obj({ Type: 'Outlines', Count: 0 })); dst.root.set(N('Outlines'), oref); }
  const o = deref(ctx, oref), item = ctx.nextRef(), d = ctx.obj({});
  d.set(N('Title'), PDFHexString.fromText(title || 'Document')); d.set(N('Parent'), oref);
  d.set(N('Dest'), ctx.obj([page.ref, N('Fit')]));
  const seen = new Set();
  const copy = (first, parent) => { // liste chaînée d'éléments
    const refs = []; let r = first;
    while (r instanceof PDFRef && !seen.has(r.toString()) && refs.length < 5000) {
      seen.add(r.toString());
      const s = deref(src.ctx, r); if (!(s instanceof PDFDict)) break;
      const t = ctx.nextRef(), nd = ctx.obj({});
      for (const k of ['Title', 'C', 'F', 'Count']) { const v = s.get(N(k)); if (v) nd.set(N(k), cp.val(v)); }
      const act = get(src.ctx, s, 'A'), ds = s.get(N('Dest')) || (nameOf(get(src.ctx, act, 'S')) === 'GoTo' ? act.get(N('D')) : null);
      const x = ds && resolveDest(src, ds); if (x) nd.set(N('Dest'), cp.val(x)); else if (act) nd.set(N('A'), cp.val(act));
      nd.set(N('Parent'), parent); ctx.assign(t, nd);
      const ch = copy(s.get(N('First')), t); if (ch.length) { nd.set(N('First'), ch[0]); nd.set(N('Last'), ch[ch.length - 1]); } else nd.delete(N('Count'));
      refs.push(t); r = s.get(N('Next'));
    }
    refs.forEach((x, i) => { const nd = deref(ctx, x); if (i) nd.set(N('Prev'), refs[i - 1]); if (i + 1 < refs.length) nd.set(N('Next'), refs[i + 1]); });
    return refs;
  };
  const kids = copy(raw(get(src.ctx, src.root, 'Outlines'), 'First'), item);
  if (kids.length) { d.set(N('First'), kids[0]); d.set(N('Last'), kids[kids.length - 1]); d.set(N('Count'), PDFNumber.of(-kids.length)); }
  ctx.assign(item, d);
  const last = raw(o, 'Last');
  if (last instanceof PDFRef) { deref(ctx, last).set(N('Next'), item); d.set(N('Prev'), last); } else o.set(N('First'), item);
  o.set(N('Last'), item); o.set(N('Count'), PDFNumber.of(Math.abs(numOf(get(ctx, o, 'Count'), 0)) + 1));
}

export { numsOf };
