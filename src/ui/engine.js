// Dialogue avec les Web Workers : le moteur PDF, le traitement des scans, le repérage en direct.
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
  return call;
}
export const call = link('worker.js');
export const scan = link('scan.js');
export const watch = link('scan.js');
