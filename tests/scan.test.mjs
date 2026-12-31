// Tests du scanner sur des photos fabriquées : une feuille connue, posée de biais sur une table, mal éclairée.
import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import { deflateSync } from 'node:zlib'; import test from 'node:test';
import { closing, findPage, shrink } from '../src/scan/detect.js'; import { enhance } from '../src/scan/enhance.js'; import { makePdf, paper } from '../src/scan/pdf.js'; import { upright } from '../src/scan/upright.js';
import { homography, inset, plan, proportion, snap, straighten, turn } from '../src/scan/warp.js'; import { Pdfium } from '../src/engine/pdfium.js';

/** Suite de nombres toujours la même. */
const dice = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
/** Page A4 de 620 × 877 pixels : titre, lignes de mots avec jambages, encadré de couleur. */
function sheet(seed = 7) {
  const W = 620, H = 877, d = new Uint8ClampedArray(W * H * 4).fill(255), r = dice(seed), box = (x, y, w, h, c) => { for (let j = Math.max(0, y | 0); j < Math.min(H, y + h); j++) for (let i = Math.max(0, x | 0); i < Math.min(W, x + w); i++) { const p = (j * W + i) * 4; d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; } }, ink = [25, 25, 30];
  box(60, 60, 300, 22, ink); box(60, 640, 220, 90, [40, 110, 190]);
  for (let y = 120; y < 600; y += 17) for (let x = 60; x < 540;) { const n = 2 + ((r() * 8) | 0); for (let k = 0; k < n && x < 556; k++, x += 6) { box(x, y, 4, 7, ink); const z = r(); if (z < 0.32) box(x, y - 4, 1.5, 4, ink); else if (z < 0.42) box(x, y + 7, 1.5, 3, ink); } x += 6; }
  return { d, W, H };
}
/** Photo : la feuille projetée sur `quad`, table brune veinée, lumière inégale, ombre et grain. */
function photo(quad, { w = 900, h = 1200, shade = true, page = sheet(), grain = 5 } = {}) {
  const out = new Uint8ClampedArray(w * h * 4), m = homography(quad, page.W, page.H), r = dice(3), [a, b, c, d, e, f, g, k] = m, D = [e - f * k, c * k - b, b * f - c * e, f * g - d, a - c * g, c * d - a * f, d * k - e * g, b * g - a * k, a * e - b * d];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x + 0.5, Y = y + 0.5, z = D[6] * X + D[7] * Y + D[8], u = (D[0] * X + D[1] * Y + D[2]) / z, v = (D[3] * X + D[4] * Y + D[5]) / z, p = (y * w + x) * 4; let c3;
    if (u >= 0 && v >= 0 && u < page.W && v < page.H) { const i = ((v | 0) * page.W + (u | 0)) * 4; c3 = [page.d[i] * 0.93, page.d[i + 1] * 0.92, page.d[i + 2] * 0.86]; } else { const t = 1 + 0.1 * Math.sin(x * 0.09 + Math.sin(y * 0.01) * 3); c3 = [128 * t, 88 * t, 56 * t]; }
    let l = 1 - 0.4 * x / w - 0.1 * y / h; if (shade) l *= 1 - 0.45 / (1 + Math.exp(-(x + y - 1000) / 28)); const n = (r() + r() - 1) * grain; for (let q = 0; q < 3; q++) out[p + q] = c3[q] * l + n; out[p + 3] = 255;
  }
  return { data: out, w, h };
}
const off = (q, t) => Math.max(...q.map((p, i) => Math.hypot(p[0] - t[i][0], p[1] - t[i][1])));
const locate = (im) => { const s = shrink(im.data, im.w, im.h, 400), f = findPage(s.data, s.w, s.h); return f && { ...f, quad: f.quad.map((p) => p.map((v) => (v + 0.5) * s.k - 0.5)) }; };
const SCENES = { 'de face': [[120, 130], [790, 140], [780, 1080], [110, 1070]], 'de biais': [[190, 170], [760, 250], [700, 1090], [90, 960]], 'en perspective': [[240, 200], [680, 210], [830, 1060], [80, 1040]], 'petite': [[330, 420], [610, 440], [590, 840], [310, 820]] };

test('repère la page et cale ses bords au pixel près', () => {
  for (const [name, q] of Object.entries(SCENES)) { const im = photo(q), f = locate(im); assert.ok(f, name + ' : introuvable'); assert.ok(off(f.quad, q) < 12, `${name} : ${off(f.quad, q).toFixed(1)} px`); const r = snap(im.data, im.w, im.h, f.quad); assert.ok(off(r.quad, q) < 2.5, `${name} après calage : ${off(r.quad, q).toFixed(1)} px`); assert.equal(r.bow, null); }
});
test('ne voit pas de page sur une table vide', () => {
  const im = photo([[-900, -900], [-800, -900], [-800, -800], [-900, -800]]), f = locate(im); assert.ok(!f || f.score < 0.36, f && String(f.score));
});
test('retrouve le format A4 malgré la perspective', () => {
  // Vraie projection d'une feuille A4 inclinée, focale d'un téléphone.
  const F = 0.74 * 1200, cam = (X, Y) => { const a = 0.45, y = Y * Math.cos(a), z = Y * Math.sin(a) + 420; return [450 + X * F / z, 600 + y * F / z]; }, q = [cam(-105, -148.5), cam(105, -148.5), cam(105, 148.5), cam(-105, 148.5)];
  assert.equal(proportion(q, 900, 1200), Math.SQRT2);
});
test('blanchit le papier, noircit l\u2019encre, garde les couleurs et efface les ombres', () => {
  const page = sheet(), q = SCENES['en perspective'], im = photo(q, { page }), r = snap(im.data, im.w, im.h, locate(im).quad), [W, H] = plan(inset(r.quad), Math.SQRT2, 1400, 1400);
  for (const look of ['couleur', 'gris', 'nb']) {
    const px = straighten(im.data, im.w, im.h, inset(r.quad), W, H, null), e = enhance(px, W, H, look), at = (u, v) => { const p = (Math.round(v / page.H * H) * W + Math.round(u / page.W * W)) * 4; return [px[p], px[p + 1], px[p + 2]]; }; assert.ok(e.part > 0.8);
    // Marges : du blanc partout, à l'ombre comme à la lumière.
    for (const [u, v] of [[20, 20], [600, 20], [600, 860], [20, 860], [300, 800], [450, 620], [30, 400], [590, 400]]) assert.ok(Math.min(...at(u, v)) > 244, `${look} : ${at(u, v)} en ${u},${v}`);
    assert.ok(Math.max(...at(200, 71)) < 70, `${look} : titre ${at(200, 71)}`); const c = at(170, 685); if (look === 'couleur') assert.ok(c[2] > c[0] + 60, `bleu ${c}`); else assert.ok(Math.abs(c[0] - c[2]) < 3);
  }
});
test('remet la page dans le sens de la lecture', () => {
  const page = sheet(); for (let k = 0; k < 4; k++) { const t = turn(page.d, page.W, page.H, k); assert.equal(upright(t.data, t.w, t.h), (4 - k) % 4, `tournée de ${k} quarts`); }
});
test('quarts de tour réversibles', () => { const a = sheet().d, b = turn(a, 620, 877, 1), c = turn(b.data, b.w, b.h, 3); assert.deepEqual([c.w, c.h], [620, 877]); assert.deepEqual(Buffer.from(c.data.buffer), Buffer.from(a.buffer)); });
test('la fermeture efface les traits fins et garde les aplats', () => { const w = 60, h = 40, a = new Uint8Array(w * h).fill(200); for (let y = 0; y < h; y++) a[y * w + 20] = 10; for (let y = 5; y < 35; y++) for (let x = 35; x < 55; x++) a[y * w + x] = 30; const c = closing(a, w, h, 3); assert.equal(c[20 * w + 20], 200); assert.equal(c[20 * w + 45], 30); });
test('aucune image, même minuscule ou unie, ne bloque le traitement', { timeout: 20000 }, () => {
  for (const [w, h] of [[8, 8], [9, 300], [300, 9], [64, 64]]) for (const v of [0, 128, 255]) { const d = new Uint8ClampedArray(w * h * 4).fill(v); findPage(d, w, h); upright(d, w, h); for (const look of ['couleur', 'gris', 'nb', 'photo']) enhance(d.slice(), w, h, look); snap(d, w, h, [[0, 0], [w, 0], [w, h], [0, h]]); }
});
test('PDF d\u2019un scan : lisible par PDFium, bon format, titre accentué', async () => {
  const w = 1240, h = 1754, g = new Uint8Array((w / 2) * h).fill(255); for (let y = 200; y < 260; y++) g.fill(0, y * w / 2 + 60, y * w / 2 + 400);
  const pdf = makePdf([{ kind: 'gris4', bytes: new Uint8Array(deflateSync(g)), w, h }, { kind: 'gris4', bytes: new Uint8Array(deflateSync(g)), w: 1240, h: 1754 }], 'Été 2026 (n° 4)'), P = await Pdfium.create(new Uint8Array(readFileSync(new URL('../pdfium.wasm', import.meta.url)))), o = P.open(pdf, '');
  assert.equal(o.pages, 2); const [pw, ph] = P.size(o, 0); assert.ok(Math.abs(pw - 595.28) < 0.1 && Math.abs(ph - 841.89) < 0.1); const im = P.render(o, 0, 1), i = (Math.round(230 / h * im.h) * im.w + Math.round(400 / w * im.w)) * 4; assert.ok(im.data[i] < 20); assert.ok(im.data[(im.h - 10) * im.w * 4] > 250); P.close(o);
  assert.ok(Buffer.from(pdf).includes('00C9007400E9')); assert.deepEqual(paper(800, 1600 * 1.4).map(Math.round), [227, 635]);
});
