// Tests du moteur sur le document d'exemple : npm test
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { Pdfium } from '../src/engine/pdfium.js'; import { FaceStore } from '../src/engine/appfonts.js'; import { Session } from '../src/engine/session.js'; import { alignText } from '../src/engine/edit.js';

const at = (p) => new URL('../' + p, import.meta.url), file = () => new Uint8Array(readFileSync(at('src/static/exemple.pdf')));
const P = await Pdfium.create(readFileSync(at('pdfium.wasm'))), faces = new FaceStore(async (f) => new Uint8Array(readFileSync(at('fonts/' + f))));
const open = async () => { const S = new Session(P, faces), r = S.open(file()), k = r.pages[0].id; return { S, k, m: await S.model(k) }; };
const again = async (S) => { const T = new Session(P, faces), r = T.open(await S.save()); return { S: T, k: r.pages[0].id, m: await T.model(r.pages[0].id), pages: r.pages }; };
const unit = (m, t) => m.units.find((u) => u.text.includes(t));
const text = (m) => m.units.map((u) => u.text).join('\n');
const pixels = (a, b, box) => { let n = 0; for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) { if (box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) continue; const i = (y * a.w + x) * 4; if (Math.abs(a.data[i] - b.data[i]) > 48) n++; } return n; };

test('retrouve titres, paragraphes et alignements', async () => {
  const { m } = await open();
  assert.equal(unit(m, 'Le marché').text, 'Le marché du samedi');
  assert.equal(unit(m, 'Touchez cette phrase').lines.length, 3);
  assert.equal(unit(m, '9,50').align, 'right'); assert.equal(m.images.length, 1);
});

test('modifie un texte en gardant son style, sans toucher au reste', async () => {
  const { S, k, m } = await open(), u = unit(m, 'Miel de tilleul'), avant = S.render(k, 1.5);
  const r = await S.apply(k, { type: 'text', unit: u.id, text: 'Miel de lavande, le pot' }); assert.ok(r.changed);
  const b = [Math.min(...u.quad.map((p) => p[0])), u.quad[0][1], Math.max(...u.quad.map((p) => p[0])) + 40, u.quad[2][1]].map((v, i) => v * 1.5 + (i < 2 ? -6 : 6));
  assert.equal(pixels(avant, S.render(k, 1.5), b), 0);
  const n = await again(S), v = unit(n.m, 'lavande'); assert.ok(v); assert.ok(!text(n.m).includes('tilleul'));
  assert.ok(Math.abs(v.size - u.size) < 0.05); assert.equal(v.color, u.color); assert.ok(Math.abs(v.quad[0][0] - u.quad[0][0]) < 0.3);
});

test('un montant reste aligné à droite', async () => {
  const { S, k, m } = await open(), u = unit(m, '9,50'); await S.apply(k, { type: 'text', unit: u.id, text: '1 119,50 €' });
  const v = unit((await again(S)).m, '1 119,50'); assert.ok(Math.abs(v.quad[1][0] - u.quad[1][0]) < 0.4);
});

test('un paragraphe allongé se recompose et décale la suite', async () => {
  const { S, k, m } = await open(), u = unit(m, 'Changez un prix');
  await S.apply(k, { type: 'text', unit: u.id, text: u.text.replace('Changez un prix', 'Changez un prix, une fois, puis deux, puis trois, pour voir ce que devient la mise en page de ce paragraphe') });
  const v = unit((await again(S)).m, 'Changez un prix'); assert.equal(v.lines.length, 4); assert.ok(v.text.endsWith('sur la page.'));
  const w = (l) => l.quad[1][0]; assert.ok(Math.max(...v.lines.map(w)) < Math.max(...u.lines.map(w)) + 1);
});

test('un caractère absent passe dans une police proche', async () => {
  const { S, k, m } = await open(), u = unit(m, 'Prix de la semaine'), r = await S.apply(k, { type: 'text', unit: u.id, text: 'Prix de la semaine n° 52 ✔' });
  assert.ok(r.report.fallback); assert.equal(r.report.missing.length, 0); assert.ok(unit((await again(S)).m, 'n° 52 ✔'));
});

test('supprime réellement le texte, annule et rétablit', async () => {
  const { S, k, m } = await open(); await S.apply(k, { type: 'text', unit: unit(m, 'Pain au levain').id, text: '' });
  assert.ok(!text((await again(S)).m).includes('levain')); S.undo(); assert.ok(text(await S.model(k)).includes('levain')); S.redo(); assert.ok(!text(await S.model(k)).includes('levain'));
});

test('ajoute du texte sur plusieurs lignes, en un seul bloc', async () => {
  const { S, k } = await open(); await S.apply(k, { type: 'addText', x: 80, y: 760, text: 'Fermé le 1er mai\n« œuvre » à 3 €', size: 12, color: '#c8102e', face: 'arimo' });
  const v = unit((await again(S)).m, 'Fermé'); assert.equal(v.text, 'Fermé le 1er mai\n« œuvre » à 3 €'); assert.equal(v.color, '#c8102e');
  // trop long pour la page : retour automatique, et le texte reste d'un seul tenant quand on le modifie
  const long = 'Une phrase bien trop longue pour tenir sur une seule ligne entre ce point de départ et le bord droit de la page';
  await S.apply(k, { type: 'addText', x: 200, y: 700, text: long, size: 12, color: '#000000', face: 'arimo' }); let m2 = await S.model(k), u = unit(m2, 'Une phrase'); assert.equal(u.text, long); assert.equal(u.lines.length, 2);
  await S.apply(k, { type: 'text', unit: u.id, text: long + ', vraiment.' }); m2 = await S.model(k); u = unit(m2, 'Une phrase'); assert.equal(u.text, long + ', vraiment.');
});

test('images : remplacer, déplacer, supprimer', async () => {
  const { S, k, m } = await open(), im = m.images[0], w = 8, h = 4, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < rgba.length; i += 4) rgba[i + 1] = 0;
  await S.apply(k, { type: 'replaceImage', image: im.id, file: { kind: 'rgba', rgba, w, h }, quad: im.quad }); let n = await again(S); assert.equal(n.m.images.length, 1); assert.equal(n.m.images[0].w, 8);
  await S.apply(k, { type: 'moveImage', image: 0, quad: im.quad.map(([x, y]) => [x + 10, y + 20]) }); n = await again(S); assert.ok(Math.abs(n.m.images[0].quad[0][1] - im.quad[0][1] - 20) < 0.1);
  await S.apply(k, { type: 'removeImage', image: 0 }); n = await again(S); assert.equal(n.m.images.length, 0); assert.ok((await S.save()).length < file().length);
});

test('fusionne des PDF, puis réordonne, pivote et supprime des pages', async () => {
  const { S, k, m } = await open(); await S.apply(k, { type: 'text', unit: unit(m, 'Le marché').id, text: 'Deuxième' });
  const r = await S.merge([{ name: 'un.pdf', bytes: file() }, { name: 'deux.pdf', bytes: await S.save() }]); assert.equal(r.pages, 2);
  const T = new Session(P, faces), o = T.open(r.bytes), [a, b] = o.pages.map((p) => p.id);
  assert.ok(text(await T.model(a)).includes('marché du samedi')); assert.ok(text(await T.model(b)).includes('Deuxième'));
  await T.pagesOp({ type: 'order', keys: [b, a] }); await T.pagesOp({ type: 'rotate', keys: [a] }); let n = await again(T); assert.ok(text(n.m).includes('Deuxième')); assert.ok(n.pages[1].w > n.pages[1].h);
  await T.pagesOp({ type: 'delete', keys: [b] }); n = await again(T); assert.equal(n.pages.length, 1);
});

test('correspondance ancien / nouveau texte', () => {
  const r = alignText(Array.from('contact@exemple.fr'), Array.from('facturation@exemple.fr')); assert.equal(r.suffix >= 11, true); assert.deepEqual(Array.from(alignText(['a', 'b'], ['a', 'x', 'b']).map), [0, -1, 1]);
});
