// Dialogue avec les Web Workers : le moteur PDF, le traitement des scans, le repérage en direct, la reconnaissance du texte.
function link(file) {
  let worker = null, seq = 0; const wait = new Map();
  const start = () => {
    worker = new Worker(file, { type: 'module' });
    worker.onmessage = (e) => { const p = wait.get(e.data.id); if (!p) return; wait.delete(e.data.id); if (e.data.e) p.no(Object.assign(new Error(e.data.e.message), e.data.e)); else p.ok(e.data.r); };
    worker.onerror = (e) => fail(Object.assign(new Error(e.message || 'moteur arrêté'), { code: 'moteur' }));
  };
  const fail = (err) => { for (const p of wait.values()) p.no(err); wait.clear(); if (worker) worker.terminate(); worker = null; };
  const call = (cmd, args, transfer) => {
    if (!worker) start();
    return new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no }); worker.postMessage({ id, cmd, args }, transfer || []); });
  };
  /** Libère la mémoire quand il n'y a plus rien à faire. */
  call.rest = () => { if (worker && !wait.size) { worker.terminate(); worker = null; } };
  /** Arrête sur-le-champ ce que ce Worker est en train de faire. */
  call.stop = () => fail(Object.assign(new Error('arrêt'), { code: 'arret' }));
  return call;
}
export const call = link('worker.js'); // le document ouvert dans l'éditeur
export const aside = link('worker.js'); // les documents rangés, sans déranger l'éditeur
export const scan = link('scan.js');
export const watch = link('scan.js');
const readers = [link('ocr.js'), link('ocr.js')], busy = [0, 0]; // deux pages à la fois à l'enregistrement d'un scan

const LONG = 90; // secondes d'écran allumé au-delà desquelles on renonce à une page
let rest = 0;
/** Reconnaît le texte d'une image RVBA { data, w, h } : voir src/ocr/read.js pour le résultat. */
export async function readPixels(im) {
  clearTimeout(rest); const k = busy[1] < busy[0] ? 1 : 0, ocr = readers[k]; busy[k]++; let n = 0, tick = 0;
  const late = new Promise((_, no) => { tick = setInterval(() => { if (document.visibilityState === 'visible' && (n += 3) > LONG) { no(Object.assign(new Error('lecture trop longue'), { code: 'lent' })); ocr.stop(); } }, 3000); });
  try { return await Promise.race([ocr('read', { data: im.data, w: im.w, h: im.h }, [im.data]), late]); } finally { busy[k]--; clearInterval(tick); clearTimeout(rest); rest = setTimeout(() => { for (const r of readers) r.rest(); }, 25000); }
}
