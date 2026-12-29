// Couleur approchée (RVB 0-1) d'une couleur PDF : sert à l'affichage dans l'interface
// et lorsqu'un texte doit être redessiné hors de son contexte d'origine.
import { PDFArray, PDFDict, PDFName, PDFStream, deref, get, nameOf, numOf, numsOf, streamBytes } from './obj.js';

const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const cmyk2rgb = (c, m, y, k) => [clamp((1 - c) * (1 - k)), clamp((1 - m) * (1 - k)), clamp((1 - y) * (1 - k))];

function lab2rgb(L, a, b) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const f = (t) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  const X = 0.9505 * f(fx), Y = f(fy), Z = 1.089 * f(fz);
  const g = (v) => clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return [g(3.2406 * X - 1.5372 * Y - 0.4986 * Z), g(-0.9689 * X + 1.8758 * Y + 0.0415 * Z), g(0.0557 * X - 0.204 * Y + 1.057 * Z)];
}

function evalFn(ctx, fn, xs) {
  if (fn instanceof PDFArray) { const r = []; for (let i = 0; i < fn.size(); i++) { const v = evalFn(ctx, deref(ctx, fn.get(i)), xs); if (!v) return null; r.push(v[0]); } return r; }
  const d = fn instanceof PDFStream ? fn.dict : fn;
  if (!(d instanceof PDFDict)) return null;
  const type = numOf(get(ctx, d, 'FunctionType'));
  const dom = numsOf(ctx, get(ctx, d, 'Domain')) || [0, 1];
  const x = Math.min(Math.max(xs[0], dom[0]), dom[1]);
  if (type === 2) {
    const c0 = numsOf(ctx, get(ctx, d, 'C0')) || [0], c1 = numsOf(ctx, get(ctx, d, 'C1')) || [1], n = numOf(get(ctx, d, 'N'), 1);
    return c0.map((c, i) => c + x ** n * (c1[i] - c));
  }
  if (type === 3) {
    const fns = get(ctx, d, 'Functions'), b = numsOf(ctx, get(ctx, d, 'Bounds')) || [], e = numsOf(ctx, get(ctx, d, 'Encode')) || [];
    let k = 0; while (k < b.length && x >= b[k]) k++;
    const lo = k ? b[k - 1] : dom[0], hi = k < b.length ? b[k] : dom[1];
    const e0 = e[2 * k] ?? 0, e1 = e[2 * k + 1] ?? 1;
    return evalFn(ctx, deref(ctx, fns.get(k)), [hi === lo ? e0 : e0 + ((x - lo) * (e1 - e0)) / (hi - lo)]);
  }
  if (type === 0 && fn instanceof PDFStream && dom.length === 2) {
    const size = numsOf(ctx, get(ctx, d, 'Size'))[0], bps = numOf(get(ctx, d, 'BitsPerSample'), 8), range = numsOf(ctx, get(ctx, d, 'Range'));
    if (bps !== 8 && bps !== 16) return null;
    const n = range.length / 2, b = streamBytes(fn), pos = ((x - dom[0]) / (dom[1] - dom[0])) * (size - 1), i0 = Math.floor(pos), i1 = Math.min(size - 1, i0 + 1), t = pos - i0;
    const at = (i, k) => (bps === 8 ? b[i * n + k] / 255 : ((b[(i * n + k) * 2] << 8) | b[(i * n + k) * 2 + 1]) / 65535);
    const dec = numsOf(ctx, get(ctx, d, 'Decode')) || range;
    return Array.from({ length: n }, (_, k) => { const v = at(i0, k) * (1 - t) + at(i1, k) * t; return dec[2 * k] + v * (dec[2 * k + 1] - dec[2 * k]); });
  }
  return null;
}

/** cs : nom d'espace ou objet PDF ; comps : composantes numériques. */
export function toRgb(ctx, res, cs, comps, depth = 0) {
  if (depth > 6) return [0, 0, 0];
  let o = cs;
  if (typeof cs === 'string') {
    if (cs === 'DeviceGray' || cs === 'G' || cs === 'CalGray') return [clamp(comps[0]), clamp(comps[0]), clamp(comps[0])];
    if (cs === 'DeviceRGB' || cs === 'RGB' || cs === 'CalRGB') return comps.slice(0, 3).map(clamp);
    if (cs === 'DeviceCMYK' || cs === 'CMYK') return cmyk2rgb(...comps);
    if (cs === 'Pattern') return null;
    o = get(ctx, get(ctx, res, 'ColorSpace'), cs);
  }
  if (o instanceof PDFName) return toRgb(ctx, res, nameOf(o), comps, depth + 1);
  if (!(o instanceof PDFArray)) return [0, 0, 0];
  const kind = nameOf(deref(ctx, o.get(0)));
  if (kind === 'ICCBased') {
    const n = numOf(get(ctx, deref(ctx, o.get(1)), 'N'), comps.length);
    return n === 1 ? toRgb(ctx, res, 'DeviceGray', comps) : n === 4 ? toRgb(ctx, res, 'DeviceCMYK', comps) : toRgb(ctx, res, 'DeviceRGB', comps);
  }
  if (kind === 'CalGray') return toRgb(ctx, res, 'DeviceGray', comps);
  if (kind === 'CalRGB') return toRgb(ctx, res, 'DeviceRGB', comps);
  if (kind === 'Lab') return lab2rgb(...comps);
  if (kind === 'Separation' || kind === 'DeviceN') {
    const alt = deref(ctx, o.get(2)), fn = deref(ctx, o.get(3));
    const v = comps.length === 1 ? evalFn(ctx, fn, comps) : null;
    if (v) return toRgb(ctx, res, alt instanceof PDFName ? nameOf(alt) : alt, v, depth + 1);
    const t = clamp(1 - Math.max(0, ...comps)); return [t, t, t];
  }
  if (kind === 'Indexed') {
    const base = deref(ctx, o.get(1)), lut = deref(ctx, o.get(3));
    const b = lut instanceof PDFStream ? streamBytes(lut) : lut && lut.asBytes ? lut.asBytes() : null;
    if (!b) return [0, 0, 0];
    const bk = base instanceof PDFName ? nameOf(base) : nameOf(deref(ctx, base.get(0)));
    const n = bk === 'DeviceGray' ? 1 : bk === 'DeviceCMYK' ? 4 : bk === 'ICCBased' ? numOf(get(ctx, deref(ctx, base.get(1)), 'N'), 3) : 3;
    const i = Math.max(0, Math.round(comps[0])) * n;
    return toRgb(ctx, res, base instanceof PDFName ? bk : base, Array.from(b.subarray(i, i + n), (x) => x / 255), depth + 1);
  }
  return kind === 'Pattern' ? null : [0, 0, 0];
}

export const hexOf = (rgb) => '#' + (rgb || [0, 0, 0]).map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('');
export const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
