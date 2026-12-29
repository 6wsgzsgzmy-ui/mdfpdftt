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

// Petit PDF fait à la main : une page, Helvetica, une ligne par entrée [x, y, texte]
const esc = (t) => '<' + Array.from(t, (c) => ({ '’': 0x92, '€': 0x80, 'œ': 0x9c }[c] ?? c.charCodeAt(0)).toString(16).padStart(2, '0')).join('') + '>';
async function make(lines, { size = 12, before = '', mode = 0 } = {}) {
  const ops = lines.map(([x, y, t, s = size]) => `BT /F ${s} Tf ${mode} Tr ${x} ${y} Td ${esc(t)} Tj ET`).join('\n'), body = before + ops;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 595]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>', `<</Length ${body.length}>>\nstream\n${body}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
  let out = '%PDF-1.7\n'; const pos = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length; out += `xref\n0 6\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  const S = new Session(P, faces), r = S.open(Uint8Array.from(out, (c) => c.charCodeAt(0))), k = r.pages[0].id; return { S, k, m: await S.model(k) };
}

test('couleur et texte changés ensemble : tout le paragraphe suit', async () => {
  const { S, k, m } = await open(), u = unit(m, 'Changez un prix'); await S.apply(k, { type: 'text', unit: u.id, text: u.text.replace('sur la page', 'sur cette page'), color: '#c8102e' });
  const n = await S.model(k), v = unit(n, 'Changez un prix'), D = S.doc.model(0).units[v.id]; assert.ok(v.text.endsWith('sur cette page.')); assert.equal(v.lines.length, u.lines.length);
  for (const l of D.lines) for (const c of l.chars) if (c.g && c.ch !== ' ') assert.deepEqual(c.g.show.fill.rgb.map((x) => Math.round(x * 255)), [200, 16, 46]);
});

test('mots coupés en fin de ligne : recollés, recoupés seulement au bord', async () => {
  const L = ['Un paragraphe peut contenir des mots cou-', 'pés en fin de ligne, et il doit rester lisi-', 'ble quand on le modifie, sans trait au mi-', 'lieu des mots. Ce sera peut-être, ou peut-', 'être pas, vrai dans tous les cas.'];
  const { S, k, m } = await make(L.map((t, i) => [60, 500 - 14 * i, t])), u = m.units[0], full = 'Un paragraphe peut contenir des mots coupés en fin de ligne, et il doit rester lisible quand on le modifie, sans trait au milieu des mots. Ce sera peut-être, ou peut-être pas, vrai dans tous les cas.';
  assert.equal(m.units.length, 1); assert.equal(u.text, full);
  for (const [a, b] of [['contenir des', 'contenir quelques'], ['sera', 'serait'], ['doit rester', 'doit toujours rester'], ['fin de ', '']]) {
    const w = full.replace(a, b); await S.apply(k, { type: 'text', unit: u.id, text: w }); const v = (await S.model(k)).units; assert.equal(v.length, 1); assert.equal(v[0].text, w);
    for (const l of v[0].lines) assert.ok(!/cou-pés|lisi-ble|mi-lieu/.test(l.text), l.text); S.undo();
  }
});

test('un texte déplacé près d’un autre reste un bloc à part', async () => {
  const { S, k } = await make([[60, 500, 'Première ligne d’un paragraphe assez long,'], [60, 486, 'suivie de la deuxième.'], [60, 300, 'une note isolée'], [250, 300, 'à droite']]);
  let m = await S.model(k); const u = unit(m, 'une note'); await S.apply(k, { type: 'text', unit: u.id, dx: 0, dy: -172 }); m = await S.model(k);
  assert.ok(m.units.some((x) => x.text === 'une note isolée')); assert.ok(m.units.some((x) => x.text === 'Première ligne d’un paragraphe assez long, suivie de la deuxième.'));
  await S.apply(k, { type: 'text', unit: unit(m, 'à droite').id, dx: -95, dy: -172 }); m = await S.model(k); assert.ok(m.units.some((x) => x.text === 'à droite')); assert.ok(m.units.some((x) => x.text === 'une note isolée'));
  await S.apply(k, { type: 'text', unit: unit(m, 'une note').id, text: 'une note bien isolée\nsur deux lignes' }); m = await S.model(k); assert.ok(m.units.some((x) => x.text === 'une note bien isolée\nsur deux lignes'));
});

test('modifications successives : largeur, alignement et découpage ne dérivent pas', async () => {
  const { S, k, m } = await open(), u0 = unit(m, 'Touchez cette phrase'), w = Math.max(...u0.lines.map((l) => l.quad[1][0])), octets = [];
  let v = u0; const words = ['réorganise', 'recompose', 'remet', 'range', 'arrange', 'recompose', 'refait', 'réorganise'];
  for (let i = 1; i < words.length; i++) { await S.apply(k, { type: 'text', unit: v.id, text: v.text.replace(words[i - 1], words[i]) }); v = unit(await S.model(k), 'Touchez cette'); octets.push(S.doc.model(0).it.root.bytes.length); }
  assert.equal(v.text, u0.text); assert.ok(Math.max(...v.lines.map((l) => l.quad[1][0])) > w - 1); assert.equal(v.lines.length, 3);
  assert.ok(octets[octets.length - 1] < octets[1] + 60, 'le contenu ne gonfle pas : ' + octets);
});

test('mode « Ligne » : le paragraphe reste entier', async () => {
  const { S, k, m } = await open(), u = unit(m, 'Touchez cette phrase'), t = u.lines[1].text; await S.apply(k, { type: 'text', unit: u.id, scope: 'line', line: 1, text: t.replace('toute seule', 'seule') });
  const v = unit(await S.model(k), 'Touchez cette phrase'); assert.equal(v.lines.length, 3); assert.equal(v.text, u.text.replace('toute seule', 'seule'));
});

test('alignement choisi : effet visible sur une ligne seule, conservé ensuite', async () => {
  const { S, k, m } = await make([[60, 520, 'Titre'], [60, 480, 'Une ligne de texte qui donne sa largeur à la page'], [60, 460, 'Une autre']]), mid = (u) => (u.quad[0][0] + u.quad[1][0]) / 2, L = m.units.find((u) => u.text.startsWith('Une ligne'));
  await S.apply(k, { type: 'text', unit: unit(m, 'Titre').id, align: 'center' }); let u = unit(await S.model(k), 'Titre'); assert.ok(Math.abs(mid(u) - mid(L)) < 0.5); assert.equal(u.align, 'center');
  await S.apply(k, { type: 'text', unit: u.id, text: 'Titre bien plus long' }); u = unit(await S.model(k), 'Titre'); assert.ok(Math.abs(mid(u) - mid(L)) < 0.5);
  await S.apply(k, { type: 'text', unit: u.id, align: 'right' }); u = unit(await S.model(k), 'Titre'); assert.ok(Math.abs(u.quad[1][0] - L.quad[1][0]) < 0.5);
  await S.apply(k, { type: 'text', unit: u.id, align: 'left' }); u = unit(await S.model(k), 'Titre'); assert.ok(Math.abs(u.quad[0][0] - 60) < 0.5);
});

test('liste à puces : la suite d’une ligne allongée s’aligne sur son texte', async () => {
  const { S, k, m } = await make([[60, 500, '- Premier point'], [60, 480, '- Deuxième point']]), u = unit(m, 'Premier'); const t = u.text + ' avec une longue explication qui ne tient plus sur une seule ligne de la page';
  await S.apply(k, { type: 'text', unit: u.id, text: t }); const v = unit(await S.model(k), 'Premier'); assert.equal(v.text, t); assert.equal(v.lines.length, 2); assert.ok(v.lines[1].quad[0][0] > 66 && v.lines[1].quad[0][0] < 69, String(v.lines[1].quad[0][0]));
});

test('page numérisée : corriger une ligne ne fait pas disparaître les autres', async () => {
  const { S, k, m } = await make([[60, 500, 'Texte reconnu sur la première ligne du scan,'], [60, 486, 'puis la deuxième ligne avec une erreur,'], [60, 472, 'et enfin la troisième.']], { before: 'q 1 1 0.9 rg 0 0 420 595 re f Q\n', mode: 3 }), u = m.units[0];
  assert.ok(u.scan); await S.apply(k, { type: 'text', unit: u.id, text: u.text.replace('une erreur', 'un correctif') }); const n = await again(S), v = n.m.units.filter((x) => !x.scan);
  assert.equal(v.map((x) => x.text).join(' '), u.text.replace('une erreur', 'un correctif'));
});

test('correspondance ancien / nouveau texte', () => {
  const r = alignText(Array.from('contact@exemple.fr'), Array.from('facturation@exemple.fr')); assert.equal(r.suffix >= 11, true); assert.deepEqual(Array.from(alignText(['a', 'b'], ['a', 'x', 'b']).map), [0, -1, 1]);
});
