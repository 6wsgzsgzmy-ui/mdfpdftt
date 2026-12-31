// Web Worker de la reconnaissance de texte : Tesseract compilé pour le web, avec son modèle français. Tout reste sur l'appareil.
import Core from 'tesseract.js-core/tesseract-core-simd-lstm.js';
import { readPage } from './read.js';

const get = async (path) => { const r = await fetch(new URL(path, self.location.href)); if (!r.ok) throw new Error(path + ' ' + r.status); return new Uint8Array(await r.arrayBuffer()); };
let ready = null;
const boot = () => (ready = ready || (async () => {
  const [wasmBinary, model] = await Promise.all([get('ocr/tesseract.wasm'), get('ocr/fra.traineddata')]), M = await Core({ wasmBinary, print() {}, printErr() {}, TesseractProgress() {} });
  M.FS.writeFile('/fra.traineddata', model); const api = new M.TessBaseAPI(); if (api.Init(null, 'fra', 1, null)) throw new Error('modèle de lecture');
  api.SetVariable('user_defined_dpi', '300'); return { M, api };
})().catch((e) => { ready = null; throw e; }));

const api = {
  /** Page en RVBA -> { turn, w, h, conf, lines } (voir read.js). */
  async read({ data, w, h }) { return readPage(await boot(), new Uint8ClampedArray(data), w, h); },
  async warm() { await boot(); return true; },
};
let chain = Promise.resolve();
self.onmessage = (e) => {
  const { id, cmd, args } = e.data;
  chain = chain.then(async () => { try { self.postMessage({ id, r: await api[cmd](args || {}) }); } catch (err) { self.postMessage({ id, e: { code: err.code || 'lecture', message: String(err && err.message), stack: String(err && err.stack).slice(0, 600) } }); } });
};
