// Mode hors ligne : tous les fichiers de l'app sont gardés sur l'appareil.
// Chaque fichier est rangé avec son empreinte : une mise à jour ne retélécharge que ce qui a changé.
const VERSION = '32bcef8379';
const FILES = [["index.html","aae4e1b05fe0"],["app.css","2c4697bf6d69"],["app.js","5d0658463d8f"],["worker.js","781a49002bdf"],["scan.js","8de8b073fc37"],["ocr.js","ec7fbf078da1"],["pdfium.wasm","5e4cd023c3da"],["ocr/tesseract.wasm","34e8d50cac21"],["ocr/fra.traineddata","ced037562e8c"],["manifest.webmanifest","4f5cdc867b84"],["exemple.pdf","bff5db5ab2a2"],["licences.html","5ef50fdf60e1"],["fonts/arimo-B.ttf","d95fb52690d9"],["fonts/arimo-BI.ttf","b4ee542a26bc"],["fonts/arimo-I.ttf","7e5a63a1662f"],["fonts/arimo-R.ttf","8a6d31da0ad1"],["fonts/caladea-B.ttf","6bd9edf58af1"],["fonts/caladea-BI.ttf","cf52c0ecee1b"],["fonts/caladea-I.ttf","7906fff29ca6"],["fonts/caladea-R.ttf","c5d1b487224b"],["fonts/carlito-B.ttf","6deb21b7c23d"],["fonts/carlito-BI.ttf","8adacf45da95"],["fonts/carlito-I.ttf","e392a01364c1"],["fonts/carlito-R.ttf","43ec3f998a33"],["fonts/comic-B.ttf","8e4cf151679a"],["fonts/comic-R.ttf","fa452ae9a49b"],["fonts/cousine-B.ttf","041eb2004176"],["fonts/cousine-BI.ttf","fe0774749872"],["fonts/cousine-I.ttf","d676b18593ea"],["fonts/cousine-R.ttf","ea9b11792a7b"],["fonts/garamond-B.ttf","34961f7cb538"],["fonts/garamond-BI.ttf","575ffb5e8697"],["fonts/garamond-I.ttf","a49cfb3535f1"],["fonts/garamond-R.ttf","04b600ef866e"],["fonts/gelasio-B.ttf","2d333b2a40c0"],["fonts/gelasio-BI.ttf","ed5207e2a330"],["fonts/gelasio-I.ttf","9f6145b034af"],["fonts/gelasio-R.ttf","19f4e4af1ed1"],["fonts/inter-B.ttf","d152048cd106"],["fonts/inter-BI.ttf","84ccd39f562a"],["fonts/inter-I.ttf","80457a12f1d4"],["fonts/inter-R.ttf","166e9843f7f4"],["fonts/lato-B.ttf","10a517177d5c"],["fonts/lato-BI.ttf","7042be792101"],["fonts/lato-I.ttf","41749fd2a2a4"],["fonts/lato-R.ttf","b4b76144e08f"],["fonts/montserrat-B.ttf","5b565076607c"],["fonts/montserrat-BI.ttf","55224b839f38"],["fonts/montserrat-I.ttf","882de76abdf8"],["fonts/montserrat-R.ttf","139f6b50b920"],["fonts/opensans-B.ttf","93e3df22c9c3"],["fonts/opensans-BI.ttf","670c0f14fb43"],["fonts/opensans-I.ttf","aec54a0ea6dc"],["fonts/opensans-R.ttf","ddacf7212753"],["fonts/poppins-B.ttf","62510571b9ef"],["fonts/poppins-BI.ttf","158b55cd29d1"],["fonts/poppins-I.ttf","895c8dbbc6be"],["fonts/poppins-R.ttf","b3010d3ef2ca"],["fonts/roboto-B.ttf","8f0d9d9476df"],["fonts/roboto-BI.ttf","f891d7e44e1d"],["fonts/roboto-I.ttf","fa59071c80c8"],["fonts/roboto-R.ttf","d83145085037"],["fonts/symboles-R.ttf","86958989b9d2"],["fonts/tinos-B.ttf","15701334854e"],["fonts/tinos-BI.ttf","541d61bcc988"],["fonts/tinos-I.ttf","7d4576788d31"],["fonts/tinos-R.ttf","8285e19db04a"],["icons/icon-180.png","675d50a8f9c8"],["icons/icon-192.png","8a9db7f753b1"],["icons/icon-512.png","39cec2b7f9e2"],["icons/icon-maskable.png","39cec2b7f9e2"]];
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
