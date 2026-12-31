// Page des licences des composants libres embarqués dans l'app.
import { readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const at = (...p) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', ...p), rd = (...p) => readFileSync(at(...p), 'utf8').trim(), esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const nm = (p, f) => rd('node_modules', p, f);
const fonts = JSON.parse(rd('fonts/notices.json'));
const parts = [
  ['PDFium', 'Affichage des pages.', nm('@embedpdf/pdfium', 'LICENSE.pdfium')],
  ['EmbedPDF (@embedpdf/pdfium)', 'PDFium compilé pour le web.', nm('@embedpdf/pdfium', 'LICENSE')],
  ['pdf-lib, version Cantoo', 'Lecture de la structure des fichiers.', nm('@cantoo/pdf-lib', 'LICENSE.md')],
  ['Tesseract', 'Reconnaissance du texte, compilée pour le web par le projet tesseract.js-core, avec le modèle français de tessdata_fast.', rd('ocr/LICENSE-tesseract.txt')],
  ['Bibliothèques d’images de Tesseract', 'Leptonica, libjpeg, libpng, zlib, libtiff, giflib, libwebp et OpenLibm. This software is based in part on the work of the Independent JPEG Group.', rd('ocr/LICENSES-images.txt')],
  ['fflate', 'Compression.', nm('fflate', 'LICENSE')],
  ['tslib', 'Fonctions utilitaires.', nm('tslib', 'LICENSE.txt')],
  ['Polices de texte', 'Sous-ensembles latins des polices suivantes, sous licence SIL Open Font License 1.1. Le sous-ensemble de Lato est renommé « MDF Lumen », son nom étant réservé.', fonts.map((f) => `${f[1]} : ${f[2]}`).join('\n') + '\n\n' + rd('fonts/OFL.txt').replace(/^Copyright.*\n+/, '')],
  ['DejaVu Sans', 'Symboles, sous le nom « MDF Symboles ».', rd('fonts/DejaVu-LICENSE.txt')],
];
writeFileSync(at('src/static/licences.html'), `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Licences – Modif PDF</title><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark">
<style>:root{color-scheme:light dark}body{margin:0 auto;max-width:720px;padding:calc(env(safe-area-inset-top) + 14px) 20px 60px;font:16px/1.45 -apple-system,system-ui,sans-serif;background:light-dark(#f5f8fa,#18232b);color:light-dark(#14212b,#e7eef3)}a{color:light-dark(#006d98,#74cdf0);display:inline-block;padding:10px 0}h1{font-size:26px}h2{font-size:18px;margin:26px 0 2px}p{margin:0 0 6px}summary{color:light-dark(#006d98,#74cdf0);padding:8px 0;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.4}</style></head><body>
<a href="./">Retour à Modif PDF</a><h1>Composants libres</h1><p>Modif PDF s’appuie sur ces logiciels et polices. Merci à leurs auteurs.</p>
${parts.map(([t, d, l]) => `<h2>${esc(t)}</h2><p>${esc(d)}</p><details><summary>Lire la licence</summary><pre>${esc(l)}</pre></details>`).join('\n')}
</body></html>
`);
