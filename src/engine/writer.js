// Écriture d'un PDF à partir des seuls objets encore utilisés : ce qui a été supprimé
// (texte, images) ne subsiste donc nulle part dans le fichier exporté.
import { N, PDFArray, PDFDict, PDFName, PDFNull, PDFRawStream, PDFRef, PDFStream, concat, latin1 } from './obj.js';
import { zlibSync } from 'fflate';

const SKIP_RENDER = new Set(['Parent', 'P', 'StructParent', 'StructParents', 'A', 'AA', 'Dest', 'Popup', 'IRT', 'B', 'PieceInfo', 'Metadata', 'Thumb', 'PresSteps', 'Tabs']);

/**
 * roots : objets de départ (PDFRef). render : version allégée d'une page, pour l'affichage.
 * override : Map(refString -> objet) remplaçant le contenu d'une référence.
 */
export function writePdf(ctx, rootObj, { info = null, render = false, compress = true, id = null, override = null } = {}) {
  const num = new Map(), queue = []; let n = 0;
  const refNum = (r) => {
    const k = r.toString(); let i = num.get(k);
    if (i === undefined) { i = ++n; num.set(k, i); queue.push([i, r]); }
    return i;
  };
  const skip = (k, v) => render && SKIP_RENDER.has(k) && !(v instanceof PDFName);
  const ser = (o, depth) => {
    if (o instanceof PDFRef) {
      const t = override && override.has(o.toString()) ? override.get(o.toString()) : ctx.lookup(o);
      return t === undefined || t === PDFNull ? 'null' : refNum(o) + ' 0 R';
    }
    if (o instanceof PDFDict) {
      let s = '<<';
      for (const [k, v] of o.entries()) { const kn = k.decodeText(); if (skip(kn, v)) continue; const t = ser(v, depth + 1); if (t !== 'null') s += k.toString() + (/^[/<([]/.test(t) ? '' : ' ') + t; }
      return s + '>>';
    }
    if (o instanceof PDFArray) { const a = o.asArray(); let s = '['; for (let i = 0; i < a.length; i++) s += (i ? ' ' : '') + ser(a[i], depth + 1); return s + ']'; }
    if (o === undefined || o === null) return 'null';
    return o.toString();
  };

  const parts = [latin1('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n')]; let pos = parts[0].length;
  const push = (b) => { parts.push(b); pos += b.length; };
  const offs = []; // [type, champ2, champ3] par numéro d'objet
  const rootTxtRef = { i: ++n };
  const small = [];
  const emit = (i, body) => { offs[i] = [1, pos, 0]; push(latin1(`${i} 0 obj\n`)); push(body); push(latin1('\nendobj\n')); };
  const store = (i, txt) => { if (compress) small.push([i, txt]); else emit(i, latin1(txt)); };

  store(rootTxtRef.i, ser(rootObj, 0));
  let infoNum = null;
  if (info) { infoNum = ++n; store(infoNum, ser(info, 0)); }
  while (queue.length) {
    const [i, r] = queue.pop();
    const o = override && override.has(r.toString()) ? override.get(r.toString()) : ctx.lookup(r);
    if (o instanceof PDFStream) {
      let d = o.dict, data = o instanceof PDFRawStream ? o.contents : o.getContents();
      if (compress && !d.get(N('Filter')) && data.length > 60) { const z = zlibSync(data, { level: 6 }); if (z.length < data.length) { data = z; d = d.clone(); d.set(N('Filter'), N('FlateDecode')); d.delete(N('DecodeParms')); } }
      let t = '<<';
      for (const [k, v] of d.entries()) { const kn = k.decodeText(); if (kn === 'Length' || skip(kn, v)) continue; const x = ser(v, 0); if (x !== 'null') t += k.toString() + (/^[/<([]/.test(x) ? '' : ' ') + x; }
      t += `/Length ${data.length}>>\nstream\n`;
      offs[i] = [1, pos, 0];
      push(latin1(`${i} 0 obj\n${t}`)); push(data); push(latin1('\nendstream\nendobj\n'));
    } else store(i, ser(o, 0));
  }
  if (!compress) {
    const x = pos; let s = `xref\n0 ${n + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= n; i++) s += String(offs[i][1]).padStart(10, '0') + ' 00000 n \n';
    push(latin1(`${s}trailer\n<</Size ${n + 1}/Root ${rootTxtRef.i} 0 R${infoNum ? `/Info ${infoNum} 0 R` : ''}>>\nstartxref\n${x}\n%%EOF\n`));
    return concat(parts);
  }
  for (let a = 0; a < small.length; a += 150) {
    const grp = small.slice(a, a + 150), si = ++n; let head = '', body = '', off = 0;
    grp.forEach(([i, t], k) => { head += `${i} ${off} `; body += t + '\n'; off += t.length + 1; offs[i] = [2, si, k]; });
    const z = zlibSync(latin1(head + body), { level: 6 });
    offs[si] = [1, pos, 0];
    push(latin1(`${si} 0 obj\n<</Type/ObjStm/N ${grp.length}/First ${head.length}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`)); push(z); push(latin1('\nendstream\nendobj\n'));
  }
  const xi = ++n, x = pos, rows = new Uint8Array((n + 1) * 7);
  offs[xi] = [1, x, 0];
  rows.set([0, 0, 0, 0, 0, 255, 255], 0);
  for (let i = 1; i <= n; i++) { const [t, b, c] = offs[i], q = i * 7; rows[q] = t; rows[q + 1] = (b / 16777216) & 255; rows[q + 2] = (b >> 16) & 255; rows[q + 3] = (b >> 8) & 255; rows[q + 4] = b & 255; rows[q + 5] = c >> 8; rows[q + 6] = c & 255; }
  const z = zlibSync(rows, { level: 6 });
  const ids = id || Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
  const id2 = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
  push(latin1(`${xi} 0 obj\n<</Type/XRef/Size ${n + 1}/W[1 4 2]/Root ${rootTxtRef.i} 0 R${infoNum ? `/Info ${infoNum} 0 R` : ''}/ID[<${ids}><${id2}>]/Filter/FlateDecode/Length ${z.length}>>\nstream\n`));
  push(z); push(latin1(`\nendstream\nendobj\nstartxref\n${x}\n%%EOF\n`));
  return concat(parts);
}
