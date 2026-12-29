// Mode hors ligne : tous les fichiers de l'app sont gardés sur l'appareil.
// Chaque fichier est rangé avec son empreinte : une mise à jour ne retélécharge que ce qui a changé.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = 'modif-pdf-' + VERSION;
const MAP = new Map(FILES);
const keyOf = (f) => f + '?h=' + MAP.get(f);

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  for (const [f] of FILES) {
    const k = keyOf(f);
    if (await c.match(k)) continue; // déjà reçu lors d'un essai interrompu
    const old = await caches.match(k);
    if (old) { await c.put(k, old); continue; }
    const r = await fetch(f, { cache: 'no-cache' });
    if (!r.ok) throw new Error(f + ' ' + r.status);
    await c.put(k, r);
  }
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('modif-pdf-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('message', (e) => { if (e.data === 'maintenant') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url), base = new URL('./', self.location.href);
  if (request.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  let f = decodeURIComponent(url.pathname.slice(base.pathname.length));
  if (f === '' || (request.mode === 'navigate' && !MAP.has(f))) f = 'index.html';
  if (!MAP.has(f)) return;
  e.respondWith((async () => (await caches.match(keyOf(f))) || fetch(request))());
});
