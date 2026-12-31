// Web Worker : PDFium et le moteur de modification, hors du fil de l'interface.
import { Pdfium } from './engine/pdfium.js';
import { FaceStore } from './engine/appfonts.js';
import { Session } from './engine/session.js';

const get = async (path) => { const r = await fetch(new URL(path, self.location.href)); if (!r.ok) throw new Error(path + ' ' + r.status); return new Uint8Array(await r.arrayBuffer()); };
let ready = null, session = null;
const boot = () => (ready = ready || (async () => {
  const faces = new FaceStore((f) => get('fonts/' + f));
  session = new Session(await Pdfium.create(await get('pdfium.wasm')), faces);
})().catch((e) => { ready = null; throw e; }));

const img = (r) => (r ? { data: r.data.buffer, w: r.w, h: r.h } : null);
const api = {
  open: (a) => session.open(a.bytes, a.password),
  close: () => session.close(),
  render: (a) => img(session.render(a.key, a.scale, a.rect)),
  model: (a) => session.model(a.key), words: (a) => session.words(a.key), texts: (a) => session.texts(a.bytes, a.password), blockText: (a) => session.blockText(a.key, a.unit),
  apply: (a) => session.apply(a.key, a.op, a.label),
  preview: async (a) => { const r = await session.preview(a.key, a.op, a.scale, a.rect); return { ...r, image: img(r.image) }; },
  undo: () => session.undo(), redo: () => session.redo(), state: () => session.state(),
  pages: (a) => session.pagesOp(a.op),
  insert: (a) => session.insert(a.bytes, a.password, a.at, a.title),
  peek: (a) => { const r = session.peek(a.bytes, a.password, a.width); return { ...r, thumb: img(r.thumb) }; },
  merge: (a) => session.merge(a.files),
  save: () => session.save(), signed: () => session.signed(),
};

// Une commande à la fois, dans l'ordre : le moteur n'est pas réentrant.
let chain = Promise.resolve();
self.onmessage = (e) => {
  const { id, cmd, args } = e.data;
  chain = chain.then(async () => {
    try {
      await boot();
      const r = await api[cmd](args || {});
      const tr = [];
      if (r && r.data instanceof ArrayBuffer) tr.push(r.data);
      if (r && r.image && r.image.data instanceof ArrayBuffer) tr.push(r.image.data);
      if (r && r.thumb && r.thumb.data instanceof ArrayBuffer) tr.push(r.thumb.data);
      self.postMessage({ id, r }, tr);
    } catch (err) {
      self.postMessage({ id, e: { code: err.code || 'erreur', message: String(err && err.message), stack: String(err && err.stack).slice(0, 600) } });
    }
  });
};
