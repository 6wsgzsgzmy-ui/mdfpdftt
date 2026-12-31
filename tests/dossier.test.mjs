// Tests du dossier dans Fichiers et de la recherche dans le contenu : npm test
import test from 'node:test'; import assert from 'node:assert/strict'; import { groupFiles, isCopied, namesFor } from '../src/ui/backup.js'; import { stampOf } from '../src/ui/reading.js'; import { fold, passage, plain, wordsOf } from '../src/ui/search.js';

let clock = 0; const doc = (name, o = {}) => ({ id: name + ++clock, name, created: clock, modified: 1, size: 10, ...o }), copied = (d, name) => { d.copied = { of: `${d.name}|${stampOf(d)}`, name }; return d; }, names = (docs, folders) => { const m = namesFor(docs, folders); return docs.map((d) => m.get(d.id)); };
test('un nom de fichier par document, sans doublon ni caractère interdit', () => {
  assert.deepEqual(names([doc('Facture'), doc('facture'), doc('Été'), doc('Ete'), doc('Bail : 2026/27')]), ['Facture', 'facture 2', 'Été', 'Ete 2', 'Bail 2026 27']);
  const folders = [{ id: 'm', name: 'Maison' }]; assert.deepEqual(names([doc('Facture'), doc('Facture', { folder: 'm' }), doc('Facture', { folder: 'm' })], folders), ['Facture', 'Facture (Maison)', 'Facture 2']);
});
test('le nom d’une copie ne change pas quand d’autres documents arrivent, sauf si on renomme', () => {
  const a = copied(doc('Reçu'), 'Reçu 2'), b = doc('Reçu', { created: 0 }); assert.deepEqual(names([a, b]), ['Reçu 2', 'Reçu']);
  const c = copied(doc('Facture 2026'), 'Facture 2026'); assert.equal(isCopied(c), true); c.name = 'Facture'; assert.equal(isCopied(c), false); assert.deepEqual(names([c]), ['Facture']);
});
test('une copie n’est plus à jour dès que le document change', () => { const d = copied(doc('Note'), 'Note'); assert.ok(isCopied(d)); d.rev = 5; assert.ok(!isCopied(d)); delete d.rev; assert.ok(isCopied(d)); d.size++; assert.ok(!isCopied(d)); });
test('le contenu du dossier redevient des documents', () => {
  const f = (p, type = '') => ({ name: p.split('/').pop(), webkitRelativePath: p, type, size: 1 }), g = groupFiles([f('Modif PDF/Reçu - page 10.jpg'), f('Modif PDF/Reçu - page 2.jpg'), f('Modif PDF/Reçu - page 1.jpg'), f('Modif PDF/Reçu.pdf'), f('Modif PDF/.DS_Store'), f('Modif PDF/note.txt'), f('Modif PDF/Impôts/2025/Avis.pdf'), f('Modif PDF/Avis.pdf')]);
  assert.deepEqual(g.map((x) => [x.name, x.sub, x.pdf, x.files.map((y) => y.name)]), [['Reçu', '', false, ['Reçu - page 1.jpg', 'Reçu - page 2.jpg', 'Reçu - page 10.jpg']], ['Reçu', '', true, ['Reçu.pdf']], ['Avis', 'Impôts', true, ['Avis.pdf']], ['Avis', '', true, ['Avis.pdf']]]);
});
test('passage trouvé par une recherche', () => {
  const p = ['Rien ici.', 'Madame, Monsieur,\nnous accusons\nréception de votre demande du 14 novembre.', 'accusons'], r = passage(p, ['accusons', 'reception']); assert.equal(r.page, 1); assert.equal(r.hit, 'accusons réception'); assert.ok(r.after.startsWith(' de votre')); assert.ok(r.before.endsWith('nous '));
  const q = passage(p, ['novembre', 'madame']); assert.equal(q.page, 1); assert.equal(q.hit, 'novembre'); assert.equal(passage(p, ['zèbre']), null);
});
test('la recherche ignore accents, apostrophes, ligatures et espaces des milliers', () => {
  assert.equal(plain('L’Œuvre – ÉTÉ'), "l'oeuvre - ete"); assert.equal(fold('Total :\t1 284,60 €\n\nle 14 novembre').flat, 'total : 1284,60 € le 14 novembre'); assert.deepEqual(wordsOf('  1 284,60  Été '), ['1284,60', 'ete']); assert.equal(fold('45000 123, 02 38 00 14 72, 2026 100 et 1 234 567').flat, '45000 123, 02 38 00 14 72, 2026 100 et 1234567');
  const p = ['Sous réserve de l’accord du syndic,\nle montant s’élève à 1\u202f284,60 € pour cette œuvre.']; for (const [q, hit] of [["l'accord du syndic", 'l’accord du syndic'], ['syndic, le montant', 'syndic, le montant'], ['1284,60', '1\u202f284,60'], ['1 284,60', '1\u202f284,60'], ['OEUVRE', 'œuvre']]) assert.equal(passage(p, wordsOf(q)).hit, hit.replace(/\s+/g, ' '), q);
});
