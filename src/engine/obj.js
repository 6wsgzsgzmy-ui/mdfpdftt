// Petits utilitaires au-dessus du modèle d'objets PDF.
import {
  PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, PDFBool, PDFNull,
  decodePDFRawStream,
} from '@cantoo/pdf-lib';

export { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, PDFBool, PDFNull };

export const N = (s) => PDFName.of(s);

export function deref(ctx, o) {
  let guard = 0;
  while (o instanceof PDFRef && guard++ < 20) o = ctx.lookup(o);
  return o === PDFNull ? undefined : o;
}
/** Valeur (déréférencée) d'une clé d'un dictionnaire ou d'un flux. */
export function get(ctx, d, key) {
  if (d instanceof PDFStream) d = d.dict;
  if (!(d instanceof PDFDict)) return undefined;
  return deref(ctx, d.get(N(key)));
}
export function raw(d, key) {
  if (d instanceof PDFStream) d = d.dict;
  return d instanceof PDFDict ? d.get(N(key)) : undefined;
}
export const isNum = (o) => o instanceof PDFNumber;
export const numOf = (o, def) => (o instanceof PDFNumber ? o.asNumber() : def);
export const nameOf = (o) => (o instanceof PDFName ? o.decodeText() : undefined);
export function numsOf(ctx, arr) {
  if (!(arr instanceof PDFArray)) return null;
  const r = [];
  for (let i = 0; i < arr.size(); i++) r.push(numOf(deref(ctx, arr.get(i)), 0));
  return r;
}
export function dictOf(o) { return o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined; }

const cache = new WeakMap();
/** Octets décodés d'un flux (Flate, LZW, ASCII85, ASCIIHex, RunLength). */
export function streamBytes(st) {
  if (!(st instanceof PDFStream)) return new Uint8Array(0);
  let b = cache.get(st);
  if (!b) {
    if (st instanceof PDFRawStream) b = decodePDFRawStream(st).decode();
    else if (st.getUnencodedContents) b = st.getUnencodedContents();
    else b = st.getContents();
    if (b.length < 4_000_000) cache.set(st, b);
  }
  return b;
}
export function textOf(o) {
  if (o instanceof PDFString || o instanceof PDFHexString) { try { return o.decodeText(); } catch { return ''; } }
  return undefined;
}

export const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function invert(m) {
  const d = m[0] * m[3] - m[1] * m[2];
  if (!d || !Number.isFinite(d)) return null;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
export const IDENT = [1, 0, 0, 1, 0, 0];

/** Nombre compact pour un flux de contenu. */
export function fmt(v, d = 4) {
  if (!Number.isFinite(v)) return '0';
  let s = v.toFixed(d);
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' || s === '' ? '0' : s;
}
export const fmtM = (m) => `${fmt(m[0], 6)} ${fmt(m[1], 6)} ${fmt(m[2], 6)} ${fmt(m[3], 6)} ${fmt(m[4], 3)} ${fmt(m[5], 3)}`;
export function pdfName(n) {
  let s = '/';
  for (const ch of new TextEncoder().encode(n)) {
    if (ch < 33 || ch > 126 || '()<>[]{}/%#'.includes(String.fromCharCode(ch))) s += '#' + ch.toString(16).padStart(2, '0');
    else s += String.fromCharCode(ch);
  }
  return s;
}
export const latin1 = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
export function concat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const o = new Uint8Array(n); let k = 0;
  for (const p of parts) { o.set(p, k); k += p.length; }
  return o;
}
