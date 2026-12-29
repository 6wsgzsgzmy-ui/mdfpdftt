// Petit serveur local pour essayer l'app : node tools/serve.mjs [port]
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), port = +process.argv[2] || 8080;
const T = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', png: 'image/png', ttf: 'font/ttf', pdf: 'application/pdf', webmanifest: 'application/manifest+json' };
http.createServer(async (q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/mdfpdftt\//, '/'); if (p.endsWith('/')) p += 'index.html';
  const f = path.normalize(path.join(root, p)); if (!f.startsWith(root)) { r.writeHead(403).end(); return; }
  try { const b = await readFile(f); r.writeHead(200, { 'content-type': T[f.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(b); } catch { r.writeHead(404).end('introuvable'); }
}).listen(port, () => console.log('http://localhost:' + port + '/mdfpdftt/'));
