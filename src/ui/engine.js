// Dialogue avec le Web Worker.
let worker = null, seq = 0; const wait = new Map();
function start() {
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = (e) => { const p = wait.get(e.data.id); if (!p) return; wait.delete(e.data.id); if (e.data.e) p.no(Object.assign(new Error(e.data.e.message), e.data.e)); else p.ok(e.data.r); };
  worker.onerror = (e) => { const err = Object.assign(new Error(e.message || 'moteur arrêté'), { code: 'moteur' }); for (const p of wait.values()) p.no(err); wait.clear(); worker.terminate(); worker = null; };
}
export function call(cmd, args, transfer) {
  if (!worker) start();
  return new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no }); worker.postMessage({ id, cmd, args }, transfer || []); });
}
