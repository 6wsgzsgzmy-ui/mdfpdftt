// Construit l'app à la racine du dépôt (dossier servi par GitHub Pages).
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(root, ...p);
await build({
  entryPoints: { app: at('src/ui/app.js'), worker: at('src/worker.js'), scan: at('src/scan/worker.js'), ocr: at('src/ocr/worker.js') }, outdir: root, bundle: true, format: 'esm', minify: true, target: ['safari17', 'chrome120'],
  charset: 'utf8', legalComments: 'none', platform: 'browser', conditions: ['browser'], logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' }, external: ['fs', 'crypto'], // jamais appelés dans un navigateur
});
for (const f of ['index.html', 'app.css', 'manifest.webmanifest', 'licences.html', 'exemple.pdf']) if (existsSync(at('src/static', f))) cpSync(at('src/static', f), at(f));
cpSync(at('node_modules/@embedpdf/pdfium/dist/pdfium.wasm'), at('pdfium.wasm'));
writeFileSync(at('ocr/tesseract.wasm'), readFileSync(at('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm')));

const files = ['index.html', 'app.css', 'app.js', 'worker.js', 'scan.js', 'ocr.js', 'pdfium.wasm', 'ocr/tesseract.wasm', 'ocr/fra.traineddata', 'manifest.webmanifest', ...['exemple.pdf', 'licences.html'].filter((f) => existsSync(at(f))),
  ...readdirSync(at('fonts')).filter((f) => f.endsWith('.ttf')).map((f) => 'fonts/' + f), ...readdirSync(at('icons')).filter((f) => f.endsWith('.png')).map((f) => 'icons/' + f)];
const list = files.map((f) => [f, createHash('sha256').update(readFileSync(at(f))).digest('hex').slice(0, 12)]);
const version = createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 10);
writeFileSync(at('sw.js'), readFileSync(at('src/static/sw.js'), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(list)));
const size = files.reduce((s, f) => s + readFileSync(at(f)).length, 0);
console.log(`version ${version} : ${files.length} fichiers, ${(size / 1048576).toFixed(1)} Mo`);
