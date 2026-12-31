// PDF d'un scan : une image par page, au format réel de la feuille quand il est reconnu, et par-dessus le texte lu, invisible.
import { facesOf, fontOf, layer, place, written } from '../ocr/layer.js';
const MM = 72 / 25.4, A4 = Math.SQRT2, CARD = 85.6 / 53.98, LETTER = 11 / 8.5;

/** Dimensions de la page en points, d'après les proportions de l'image. */
export function paper(w, h) {
  const r = Math.max(w, h) / Math.min(w, h), near = (v) => Math.abs(r / v - 1) < 0.012; let s, l;
  if (near(A4)) [s, l] = [210 * MM, 297 * MM]; else if (near(LETTER)) [s, l] = [612, 792]; else if (near(CARD)) [s, l] = [53.98 * MM, 85.6 * MM];
  else if (r > 2.1) [s, l] = [80 * MM, 80 * MM * r]; // ticket de caisse : rouleau de 80 mm
  else { s = Math.min(210 * MM, 297 * MM / r); l = s * r; }
  return w <= h ? [s, l] : [l, s];
}

/** `pages` : [{ kind: 'jpeg' | 'gris4', bytes, w, h, text }], où `text` = { w, h, lines } est le texte lu sur la page ; sans `bytes`, la page ne contient que ce texte. Renvoie les octets du fichier. */
export function makePdf(pages, title) {
  const enc = new TextEncoder(), parts = [], at = []; let size = 0, n = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; }, num = (v) => +v.toFixed(3), take = () => ++n;
  const obj = (dict, stream, id = take()) => { at[id] = size; put(`${id} 0 obj\n${dict}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); return id; };
  put('%PDF-1.7\n'); put(Uint8Array.of(37, 226, 227, 207, 211, 10));
  const root = take(), tree = take(), kids = pages.map(take), fonts = new Map(), font = (f) => { if (!fonts.has(f)) fonts.set(f, obj(written(fontOf(f)))); return fonts.get(f); };
  const name = title || 'Scan', hex = Array.from({ length: name.length }, (_, i) => name.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase();
  const d = new Date(), z = (v) => String(v).padStart(2, '0'), stamp = `D:${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  obj(`<< /Type /Catalog /Pages ${tree} 0 R /Lang (fr-FR) >>`, null, root); obj(`<< /Type /Pages /Count ${pages.length} /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] >>`, null, tree);
  pages.forEach((p, i) => {
    const t = p.text && p.text.lines.length ? p.text : null, [w, h] = paper(p.w || t.w, p.h || t.h), faces = t ? facesOf(t.lines) : [], res = [], body = [];
    if (p.bytes) {
      const kind = p.kind === 'gris4' ? '/ColorSpace /DeviceGray /BitsPerComponent 4 /Filter /FlateDecode' : '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode';
      res.push(`/XObject << /Im0 ${obj(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} ${kind} /Length ${p.bytes.length} >>`, p.bytes)} 0 R >>`); body.push(`q\n${num(w)} 0 0 ${num(h)} 0 0 cm\n/Im0 Do\nQ`);
    }
    if (t) { res.push(`/Font << ${faces.map((f, k) => `/Lu${k} ${font(f)} 0 R`).join(' ')} >>`); const M = place(t, w, h); body.push(layer(t.lines, [M[0], -M[1], M[2], -M[3], M[4], h - M[5]], (f) => 'Lu' + faces.indexOf(f))); }
    const s = enc.encode(body.join('\n')), ct = obj(`<< /Length ${s.length} >>`, s);
    obj(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(w)} ${num(h)}] /Resources << ${res.join(' ')} >> /Contents ${ct} 0 R >>`, null, kids[i]);
  });
  const info = obj(`<< /Title <FEFF${hex}> /Producer (Modif PDF) /CreationDate (${stamp}) >>`), start = size;
  put(`xref\n0 ${n + 1}\n0000000000 65535 f \n`); for (let i = 1; i <= n; i++) put(`${String(at[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${n + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
}
