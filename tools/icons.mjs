// Icônes PNG à partir de src/static/icon.svg (nécessite Playwright avec Chromium).
import { createRequire } from 'node:module'; import { readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'); const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const svg = readFileSync(path.join(root, 'src/static/icon.svg'), 'utf8'), b = await chromium.launch(), p = await b.newPage();
for (const [n, s] of [['icon-180', 180], ['icon-192', 192], ['icon-512', 512], ['icon-maskable', 512]]) {
  await p.setViewportSize({ width: s, height: s }); await p.setContent(`<style>*{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>${svg}`);
  writeFileSync(path.join(root, 'icons', n + '.png'), await p.screenshot());
}
await b.close();
