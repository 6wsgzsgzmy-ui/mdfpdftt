// Annotations (texte ajouté avec « Annoter » d'iOS, traits, tampons…) et champs de formulaire.
import { FAMILY, faceId, matchFamily } from './appfonts.js';
import { hexOf, toRgb } from './color.js';
import {
  N, PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFRef, apply, deref, fmt, get, nameOf, numOf, numsOf, pdfName, raw, textOf,
} from './obj.js';

const MARKS = new Set(['FreeText', 'Stamp', 'Ink', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Text', 'Caret']);
const hex = (b) => { let s = ''; for (const x of b) s += x.toString(16).padStart(2, '0'); return s; };

/** Attribut hérité d'un champ de formulaire. */
function inherited(ctx, d, key) { let g = 0; for (let x = d; x instanceof PDFDict && g++ < 30; x = get(ctx, x, 'Parent')) { const v = get(ctx, x, key); if (v !== undefined) return v; } return undefined; }
const bitsOf = (ctx, d) => numOf(inherited(ctx, d, 'Ff'), 0);

/** « /Helv 12 Tf 0 0 0 rg » -> { size, color, font } */
function parseDA(s) {
  const o = { size: 0, color: '#000000', font: '' }; if (!s) return o;
  const f = /\/(\S+)\s+([\d.]+)\s+Tf/.exec(s); if (f) { o.font = f[1]; o.size = +f[2]; }
  const c = /((?:[\d.]+\s+){1,4})(rg|g|k)\b/.exec(s);
  if (c) o.color = hexOf(toRgb(null, null, { g: 'DeviceGray', rg: 'DeviceRGB', k: 'DeviceCMYK' }[c[2]], c[1].trim().split(/\s+/).map(Number)));
  return o;
}

export function listAnnots(doc, page, geom) {
  const { ctx } = doc, an = get(ctx, page, 'Annots'), out = [];
  if (!(an instanceof PDFArray)) return out;
  for (let i = 0; i < an.size(); i++) {
    const d = deref(ctx, an.get(i)); if (!(d instanceof PDFDict)) continue;
    const sub = nameOf(get(ctx, d, 'Subtype')), F = numOf(get(ctx, d, 'F'), 0), r = numsOf(ctx, get(ctx, d, 'Rect'));
    if (!r || r.length < 4 || F & 2 || F & 32) continue;
    const c = [[r[0], r[1]], [r[2], r[3]]].map(([x, y]) => apply(geom.toView, x, y));
    const b = [Math.min(c[0][0], c[1][0]), Math.min(c[0][1], c[1][1]), Math.max(c[0][0], c[1][0]), Math.max(c[0][1], c[1][1])];
    const base = { id: i, quad: [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]] };
    if (MARKS.has(sub)) {
      const it = { ...base, kind: 'annot', sub };
      if (sub === 'FreeText') {
        const s = parseDA(textOf(get(ctx, d, 'DA'))), ds = textOf(get(ctx, d, 'DS')) || '';
        const m = /([\d.]+)pt/.exec(ds), k = /color:\s*(#[0-9a-f]{6})/i.exec(ds);
        it.text = (textOf(get(ctx, d, 'Contents')) || '').replace(/\r\n?/g, '\n'); it.size = (m && +m[1]) || s.size || 12; it.color = (k && k[1].toLowerCase()) || s.color;
        it.key = matchFamily({ baseName: s.font + ds, serif: false, mono: false }); it.bold = /bold/i.test(s.font + ds); it.align = ['left', 'center', 'right'][numOf(get(ctx, d, 'Q'), 0)] || 'left';
      }
      out.push(it);
    } else if (sub === 'Widget') {
      const ft = nameOf(inherited(ctx, d, 'FT')), ff = bitsOf(ctx, d), ro = !!(ff & 1);
      if (ft === 'Tx') out.push({ ...base, kind: 'field', text: textOf(inherited(ctx, d, 'V')) || '', multi: !!(ff & 4096), secret: !!(ff & 8192), ro, max: numOf(inherited(ctx, d, 'MaxLen'), 0) });
      else if (ft === 'Btn' && !(ff & 65536)) { const on = onName(ctx, d); if (on) out.push({ ...base, kind: 'check', on: nameOf(get(ctx, d, 'AS')) === on, radio: !!(ff & 32768), ro }); }
      else if (ft === 'Ch') out.push({ ...base, kind: 'field', text: textOf(inherited(ctx, d, 'V')) || '', ro, choice: choices(ctx, d) });
    }
  }
  return out;
}
function choices(ctx, d) { const o = inherited(ctx, d, 'Opt'); return o instanceof PDFArray ? o.asArray().map((x) => { const v = deref(ctx, x); return v instanceof PDFArray ? [textOf(deref(ctx, v.get(0))) || '', textOf(deref(ctx, v.get(1))) || ''] : [textOf(v) || '', textOf(v) || '']; }) : []; }
function onName(ctx, d) { const n = get(ctx, get(ctx, d, 'AP'), 'N'); if (!(n instanceof PDFDict)) return null; for (const [k] of n.entries()) if (k.decodeText() !== 'Off') return k.decodeText(); return null; }

/** Champ nommé auquel appartient une case ou une zone de saisie. */
function fieldOf(ctx, ref) { let top = ref, g = 0; while (!get(ctx, deref(ctx, top), 'T') && raw(deref(ctx, top), 'Parent') instanceof PDFRef && g++ < 20) top = raw(deref(ctx, top), 'Parent'); return top; }

const withAnnots = (ctx, page, list) => { const p = page.clone(); p.set(N('Annots'), ctx.obj(list)); return p; };

export function removeAnnot(doc, page, i) {
  const { ctx } = doc, l = get(ctx, page, 'Annots').asArray(), d = deref(ctx, l[i]), pop = raw(d, 'Popup');
  return withAnnots(ctx, page, l.filter((r, k) => k !== i && !(pop instanceof PDFRef && String(r) === String(pop)) && !(l[i] instanceof PDFRef && String(raw(deref(ctx, r), 'IRT')) === String(l[i]))));
}

export function moveAnnot(doc, page, geom, i, quad) {
  const { ctx } = doc, l = get(ctx, page, 'Annots').asArray().slice(), d = deref(ctx, l[i]).clone(), r = numsOf(ctx, get(ctx, d, 'Rect'));
  const a = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])], q = quad.map(([x, y]) => apply(geom.fromView, x, y));
  const b = [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
  const kx = (b[2] - b[0]) / (a[2] - a[0] || 1), ky = (b[3] - b[1]) / (a[3] - a[1] || 1), map = (v) => v.map((x, k) => (k % 2 ? b[1] + (x - a[1]) * ky : b[0] + (x - a[0]) * kx));
  d.set(N('Rect'), ctx.obj(b));
  for (const k of ['QuadPoints', 'L', 'Vertices', 'CL']) { const v = numsOf(ctx, get(ctx, d, k)); if (v) d.set(N(k), ctx.obj(map(v))); }
  const ink = get(ctx, d, 'InkList'); if (ink instanceof PDFArray) d.set(N('InkList'), ctx.obj(ink.asArray().map((s) => ctx.obj(map(numsOf(ctx, deref(ctx, s)) || [])))));
  l[i] = ctx.register(d); return withAnnots(ctx, page, l);
}

/** Coche ou décoche une case ; renvoie les objets modifiés [réf, avant, après]. */
export function toggleCheck(doc, page, i) {
  const { ctx } = doc, ref = get(ctx, page, 'Annots').get(i), d = deref(ctx, ref), on = onName(ctx, d), was = nameOf(get(ctx, d, 'AS')) === on, objs = [];
  const set = (r, f) => { const o = deref(ctx, r); if (!(r instanceof PDFRef) || !(o instanceof PDFDict)) return; const prev = objs.find((x) => x[0] === r), n = (prev ? prev[2] : o).clone(); f(n); if (prev) prev[2] = n; else objs.push([r, o, n]); };
  const radio = !!(bitsOf(ctx, d) & 32768); if (radio && was) return objs; // un choix unique ne se décoche pas
  const top = fieldOf(ctx, ref), kids = get(ctx, deref(ctx, top), 'Kids'), val = was ? 'Off' : on;
  if (kids instanceof PDFArray) for (const r of kids.asArray()) { const n = onName(ctx, deref(ctx, r)); if (n) set(r, (x) => x.set(N('AS'), N(!was && n === on && (r === ref || !radio) ? on : 'Off'))); }
  set(ref, (x) => x.set(N('AS'), N(val))); set(top, (x) => x.set(N('V'), N(val)));
  return objs;
}

/** Remplit un champ de texte et recrée son apparence, pour qu'il s'affiche partout de la même façon. */
export async function fillField(doc, page, i, text) {
  const { ctx } = doc, ref = get(ctx, page, 'Annots').get(i), d = deref(ctx, ref), objs = [], missing = [];
  if (!(ref instanceof PDFRef)) return { objs, missing };
  const top = fieldOf(ctx, ref);
  const af = get(ctx, doc.root, 'AcroForm'), field = deref(ctx, top), kids = get(ctx, field, 'Kids');
  const widgets = kids instanceof PDFArray ? kids.asArray().filter((r) => r instanceof PDFRef && nameOf(get(ctx, deref(ctx, r), 'Subtype')) === 'Widget') : [ref];
  const opts = choices(ctx, d), shown = (opts.find((x) => x[0] === text) || [0, text])[1];
  for (const w of widgets) {
    const o = deref(ctx, w), r = numsOf(ctx, get(ctx, o, 'Rect')) || [0, 0, 100, 16], W = Math.abs(r[2] - r[0]), H = Math.abs(r[3] - r[1]);
    const s = parseDA(textOf(inherited(ctx, o, 'DA')) || textOf(get(ctx, af, 'DA'))), ff = bitsOf(ctx, o), multi = !!(ff & 4096), q = numOf(inherited(ctx, o, 'Q'), numOf(get(ctx, af, 'Q'), 0)), max = numOf(inherited(ctx, o, 'MaxLen'), 0);
    const face = await doc.faces.get(faceId(matchFamily({ baseName: s.font }), /bold|hebo/i.test(s.font), false)), alt = await doc.faces.get('arimo-R'), sym = await doc.faces.get('symboles-R');
    const enc = (ch) => { for (const f of [face, alt, sym]) { const g = f.encode(ch); if (g) return { f, ...g }; } if (ch.trim() && !missing.includes(ch)) missing.push(ch); return null; };
    const width = (t, z) => Array.from(t).reduce((k, ch) => { const g = enc(ch); return k + (g ? g.w * z : 0); }, 0);
    let size = s.size || (multi ? Math.min(12, H * 0.6) : Math.min(12, Math.max(4, H * 0.68)));
    let lines = shown.replace(/\r\n?/g, '\n').split('\n');
    if (multi) lines = lines.flatMap((l) => { const out = []; let cur = ''; for (const w2 of l.split(' ')) { const t = cur ? cur + ' ' + w2 : w2; if (cur && width(t, size) > W - 5) { out.push(cur); cur = w2; } else cur = t; } out.push(cur); return out; });
    else { lines = [lines.join(' ')]; if (!s.size) while (size > 4 && width(lines[0], size) > W - 4) size -= 0.5; }
    const fonts = {}, use = (f) => { const n = 'M' + f.id.replace('-', ''); fonts[n] = doc.faceRef(f); return n; };
    let c = ''; const mk = get(ctx, o, 'MK'), bg = numsOf(ctx, get(ctx, mk, 'BG')), bc = numsOf(ctx, get(ctx, mk, 'BC')), bw = numOf(get(ctx, get(ctx, o, 'BS'), 'W'), 1);
    const col = (a, st) => (a.length === 1 ? `${fmt(a[0])} ${st ? 'G' : 'g'}` : a.length === 3 ? `${a.map((v) => fmt(v)).join(' ')} ${st ? 'RG' : 'rg'}` : `${a.map((v) => fmt(v)).join(' ')} ${st ? 'K' : 'k'}`);
    if (bg && bg.length) c += `q ${col(bg)} 0 0 ${fmt(W)} ${fmt(H)} re f Q\n`;
    if (bc && bc.length && bw) c += `q ${col(bc, true)} ${fmt(bw)} w ${fmt(bw / 2)} ${fmt(bw / 2)} ${fmt(W - bw)} ${fmt(H - bw)} re S Q\n`;
    c += `/Tx BMC\nq 1 1 ${fmt(W - 2)} ${fmt(H - 2)} re W n\nBT\n${[1, 3, 5].map((k) => fmt(parseInt(s.color.slice(k, k + 2), 16) / 255)).join(' ')} rg\n`;
    lines.forEach((l, k) => {
      const y = multi ? H - 3 - size * 0.8 - k * size * 1.15 : (H - size * 0.72) / 2 + 0.02 * size, lw = width(l, size); let x = q === 1 ? (W - lw) / 2 : q === 2 ? W - lw - 2 : 2;
      const comb = !multi && max > 0 && ff & 16777216; let last = null, run = '', rx = x;
      const flush = () => { if (run) c += `1 0 0 1 ${fmt(rx, 2)} ${fmt(y, 2)} Tm <${run}> Tj\n`; run = ''; };
      Array.from(l).forEach((ch, z) => {
        const g = enc(ch); if (!g) return;
        if (comb) { flush(); x = (W / max) * (z + 0.5) - (g.w * size) / 2; rx = x; }
        if (g.f !== last) { flush(); c += `${pdfName(use(g.f))} ${fmt(size)} Tf\n`; last = g.f; rx = x; }
        run += hex(g.bytes); x += g.w * size;
      });
      flush();
    });
    c += 'ET\nQ\nEMC';
    const ap = ctx.flateStream(c, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Resources: { Font: fonts } }), n = o.clone();
    const A = ctx.obj({}); A.set(N('N'), ctx.register(ap)); n.set(N('AP'), A); objs.push([w, o, n]);
  }
  const v = PDFHexString.fromText(text), hit = objs.find((x) => x[0] === top);
  if (hit) { hit[2].set(N('V'), v); hit[2].delete(N('RV')); } else { const n = field.clone(); n.set(N('V'), v); n.delete(N('RV')); objs.push([top, field, n]); }
  // Sans cela, certains lecteurs redessinent les champs avec leur propre police
  if (af instanceof PDFDict && get(ctx, af, 'NeedAppearances') === PDFBool.True && raw(doc.root, 'AcroForm') instanceof PDFRef) { const n = af.clone(); n.delete(N('NeedAppearances')); objs.push([raw(doc.root, 'AcroForm'), af, n]); }
  return { objs, missing };
}
export { FAMILY, PDFName };
