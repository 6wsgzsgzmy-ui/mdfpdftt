// Tests de la reconnaissance de texte : npm test
import test from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
import { Pdfium } from '../src/engine/pdfium.js'; import { FaceStore } from '../src/engine/appfonts.js'; import { Session } from '../src/engine/session.js';
import { readPage, tidy, unrule } from '../src/ocr/read.js'; import { part } from '../src/ocr/fit.js'; import { layer, place, winAnsi } from '../src/ocr/layer.js'; import { makePdf } from '../src/scan/pdf.js'; import { turn } from '../src/scan/warp.js';

const at = (p) => new URL('../' + p, import.meta.url), P = await Pdfium.create(readFileSync(at('pdfium.wasm'))), faces = new FaceStore(async (f) => new Uint8Array(readFileSync(at('fonts/' + f)))), open = (b) => { const S = new Session(P, faces), r = S.open(b); return { S, k: r.pages[0].id, pages: r.pages }; };
const Core = createRequire(import.meta.url)('tesseract.js-core/tesseract-core-simd-lstm.js'), M = await Core({ wasmBinary: readFileSync(at('ocr/tesseract.wasm')), print() {}, printErr() {}, TesseractProgress() {} }); M.FS.writeFile('/fra.traineddata', readFileSync(at('ocr/fra.traineddata')));
const E = { M, api: new M.TessBaseAPI() }; E.api.Init(null, 'fra', 1, null); E.api.SetVariable('user_defined_dpi', '300');

/** Page écrite par l'app, puis dessinée comme une image : une « page numérisée » dont on connaît le texte. */
async function photo(rows) {
  const { S, k } = open(new Uint8Array(readFileSync(at('src/static/exemple.pdf')))); let p = k; for (const u of (await S.model(p)).units.map((x) => x.id).reverse()) await S.apply(p, { type: 'text', unit: u, text: '' }); for (const im of (await S.model(p)).images.map((x) => x.id).reverse()) await S.apply(p, { type: 'removeImage', image: im });
  for (const [x, y, text, o] of rows) await S.apply(p, { type: 'addText', x, y, text, size: 11, color: '#000000', face: 'tinos', ...o }); return S.render(p, 300 / 72);
}
const ROWS = [[60, 60, 'Mairie de Saint-Aubin', { bold: true }], [60, 110, 'Madame, Monsieur, votre demande du 14 novembre a bien été reçue. Le montant des travaux'], [60, 126, 's’élève à 1 284,60 € toutes taxes comprises, payable en deux fois avant la fin du mois.'], [60, 170, 'Quantité'], [300, 170, '412,00'], [60, 186, 'Livraison'], [300, 186, '1 236,00']];
const said = (r) => r.lines.map((l) => l.w.map((o) => o[0]).join(' ')).join('\n'), im = await photo(ROWS), read = readPage(E, im.data, im.w, im.h);

test('lit une page, avec sa police, sa graisse et sa taille', () => {
  const t = said(read); for (const w of ['Mairie de Saint-Aubin', 'votre demande du 14 novembre', '1 284,60 €', '412,00', '1 236,00']) assert.ok(t.includes(w), `« ${w} » dans ${t}`); assert.equal(read.turn, 0); assert.ok(read.conf > 85);
  const l = read.lines.find((x) => x.w.some((o) => o[0] === 'novembre')); assert.equal(l.f, 'tinos-R'); assert.ok(Math.abs(l.s * 72 / 300 - 11) < 0.4, String(l.s)); assert.equal(read.lines[0].f, 'tinos-B');
});
test('un grand titre à côté d’un petit texte garde sa propre taille', async () => {
  const p = await photo([[60, 60, 'Facture', { size: 32, bold: true }], [340, 78, 'Zone artisanale des Aulnes'], [60, 130, 'Client : Monsieur Olivier Garnier, 4 impasse des Tilleuls, 41200 Romorantin'], [60, 150, 'Merci de régler cette somme sous trente jours, par chèque ou par virement.']]), r = readPage(E, p.data, p.w, p.h);
  const a = r.lines.find((l) => l.w[0][0].startsWith('Fact')), z = r.lines.find((l) => l.w[0][0] === 'Zone'); assert.ok(a && z, said(r)); assert.equal(a.w.map((o) => o[0]).join(' '), 'Facture'); assert.ok(Math.abs(a.s * 72 / 300 - 32) < 2, String(a.s * 72 / 300)); assert.ok(Math.abs(z.s * 72 / 300 - 11) < 0.6, String(z.s * 72 / 300));
  assert.equal(part([]).length, 0);
});
test('remet à l’endroit une page couchée ou à l’envers', () => {
  for (const n of [1, 2, 3]) { const t = turn(im.data, im.w, im.h, n), r = readPage(E, t.data, t.w, t.h); assert.equal((r.turn + n) % 4, 0, `tournée de ${n}`); assert.ok(said(r).includes('votre demande du 14 novembre')); }
});
test('une page blanche, un aplat ou du bruit ne donnent pas de texte', () => {
  const w = 900, h = 1200; for (const kind of [0, 1, 2]) { const d = new Uint8ClampedArray(w * h * 4); let s = 7; for (let i = 0; i < d.length; i += 4) { s = (s * 16807) % 2147483647; const v = kind === 0 ? 255 : kind === 1 ? 40 : 120 + (s % 130); d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } assert.equal(readPage(E, d, w, h).lines.length, 0, `cas ${kind}`); }
  assert.deepEqual(tidy([{ b: 1, p: 1, base: [0, 0, 9, 0], xh: 9, words: [{ t: '|~', c: 20, x0: 0, x1: 9, y0: 0, y1: 9 }] }]), []);
});
test('PDF d’un scan : le texte lu est invisible, à sa place, et se corrige', async () => {
  const pdf = makePdf([{ w: im.w, h: im.h, text: read }], 'Essai'), { S, k } = open(pdf), m = await S.model(k), u = m.units.find((x) => x.text.includes('1 284,60')); assert.ok(u.scan && u.text.startsWith('Madame, Monsieur') && u.lines.length === 2); assert.ok(Math.abs(u.size - 11) < 0.4);
  assert.ok(Math.abs(u.quad[0][0] - 60) < 1.5 && Math.abs(u.quad[0][1] - 112) < 5, JSON.stringify(u.quad[0])); assert.equal(S.render(k, 1).data.every((v) => v === 255), true, 'rien de visible');
  assert.match(await S.words(k), /Quantité\t412,00\nLivraison\t1 236,00/); assert.ok(S.texts(pdf)[0].text.includes('Saint-Aubin')); assert.equal(S.texts(pdf)[0].bare, false);
  await S.apply(k, { type: 'text', unit: u.id, text: u.text.replace('1 284,60', '1 450,00') }); const n = await S.model(k); assert.ok(n.units.some((x) => x.text.includes('s’élève à 1 450,00 € toutes') || x.text.includes("s'élève à 1 450,00 € toutes")));
});
test('texte posé sur un PDF existant, même tourné ; un cache le retire en dessous', async () => {
  for (const q of [0, 1, 2, 3]) {
    const t = turn(im.data, im.w, im.h, (4 - q) % 4), blank = makePdf([{ w: t.w, h: t.h, text: { turn: 0, w: t.w, h: t.h, lines: [{ b: 1, p: 1, f: 'arimo-R', s: 20, y: [30, 30], w: [['x', 10, 20]] }] } }], 'x'), { S, k } = open(blank); const x = (await S.model(k)).units[0]; await S.apply(k, { type: 'text', unit: x.id, text: '' });
    const r = await S.apply(k, { type: 'read', read: { ...read, turn: q } }); assert.ok(r.changed); const m = await S.model(k), u = m.units.find((z) => z.text.includes('Saint-Aubin')); assert.ok(u, `quart de tour ${q}`); assert.ok(Math.abs(u.quad[0][0] - 60) < 2 && Math.abs(u.quad[0][1] - 62) < 6, `quart de tour ${q} : ${u.quad[0]}`); assert.equal(Math.round(r.pages[0].w), 595);
    if (!q) { const b = u.quad; await S.apply(k, { type: 'cover', quad: [[b[0][0] - 2, b[0][1] - 2], [b[1][0] + 2, b[1][1] - 2], [b[2][0] + 2, b[2][1] + 2], [b[3][0] - 2, b[3][1] + 2]] }); const out = await S.save(); assert.ok(!S.texts(out)[0].text.includes('Aubin')); assert.ok(S.texts(out)[0].text.includes('novembre')); }
  }
});
test('nouvelle lecture : elle remplace la précédente', async () => { const { S, k } = open(makePdf([{ w: im.w, h: im.h, text: read }], 'x')); await S.apply(k, { type: 'read', read }); const m = await S.model(k); assert.equal(m.units.filter((u) => u.text.includes('Saint-Aubin')).length, 1); });
test('codage des caractères et matrices', () => {
  assert.deepEqual(winAnsi('é€’œ−'), [233, 128, 146, 156, 45]); assert.deepEqual(winAnsi('ﬁ\u00a0ő'), [102, 105, 32, 111]); assert.equal(layer([], [1, 0, 0, 1, 0, 0], () => 'x'), '');
  assert.deepEqual(place({ turn: 0, w: 100, h: 200 }, 50, 100), [0.5, 0, 0, 0.5, 0, 0]); assert.deepEqual(place({ turn: 2, w: 100, h: 200 }, 50, 100), [-0.5, 0, 0, -0.5, 50, 100]);
});
test('un filet de tableau ne gêne pas la lecture, et les lettres qui le touchent restent', () => {
  const w = 900, h = 300, g = new Uint8Array(w * h).fill(255), dark = (x0, y0, x1, y1, v = 30) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * w + x] = v; }; dark(40, 100, 860, 103); dark(300, 75, 304, 100); dark(100, 90, 106, 130); dark(40, 200, 90, 230); unrule(g, w, h);
  assert.equal(g[101 * w + 500], 255, 'filet effacé'); assert.equal(g[101 * w + 102], 30, 'jambage gardé là où il croise le filet'); assert.equal(g[215 * w + 60], 30, 'pavé gardé'); assert.equal(g[85 * w + 302], 30, 'trait court gardé');
});
