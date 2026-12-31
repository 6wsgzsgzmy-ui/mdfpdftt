// Web Worker du scanner : repérage en direct, mise à plat et traitement des pages, fabrication du PDF.
import { findPage, shrink } from './detect.js';
import { enhance } from './enhance.js';
import { makePdf } from './pdf.js';
import { upright } from './upright.js';
import { homography, inset, plan, proportion, snap, straighten, turn } from './warp.js';

const FULL = 3508, FINE = 2339, VIEW = 1400, SIDE = 4096; // pixels du grand côté : 300 dpi, 200 dpi et écran pour une page A4 ; limite des photos

// --- lecture des images
const TEST = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L2u71////m8H////6/+b9//j/2wBDASstLTw1PHZBQXb4pYyl+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj/wAARCAAIABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCYASg//9k=';
let obeys = null;
/** Certains navigateurs ignorent ici l'orientation notée dans la photo : on le vérifie une fois sur une image témoin. */
const honours = () => (obeys = obeys || createImageBitmap(new Blob([Uint8Array.from(atob(TEST), (c) => c.charCodeAt(0))], { type: 'image/jpeg' })).then((b) => { const ok = b.height > b.width; b.close(); return ok; }).catch(() => true));
/** Orientation EXIF d'un JPEG (1 à 8). */
export function exif(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  for (let p = 2; p + 10 < b.length && b[p] === 0xff;) {
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
      const t = p + 10, le = b[t] === 0x49, u16 = (i) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]), u32 = (i) => (le ? u16(i) | (u16(i + 2) << 16) : (u16(i) << 16) | u16(i + 2)) >>> 0, d = t + u32(t + 4), n = u16(d);
      for (let i = 0; i < n && d + 14 + i * 12 <= b.length; i++) if (u16(d + 2 + i * 12) === 0x0112) { const v = u16(d + 2 + i * 12 + 8); return v >= 1 && v <= 8 ? v : 1; }
      return 1;
    }
    if (m === 0xda) break; p += 2 + len;
  }
  return 1;
}
const pixels = (w, h, draw) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); draw(g); const d = g.getImageData(0, 0, w, h).data; c.width = c.height = 1; return d; };
/** Image -> pixels RVBA à l'endroit, grand côté limité ; `same` dit si le fichier reçu peut être gardé tel quel. */
async function decode(bytes, type) {
  let bmp; try { bmp = await createImageBitmap(new Blob([bytes], { type: type || 'image/jpeg' })); } catch { throw Object.assign(new Error('image'), { code: 'image' }); }
  const k = Math.min(1, SIDE / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k)), o = exif(bytes);
  let im = { data: pixels(w, h, (g) => g.drawImage(bmp, 0, 0, w, h)), w, h }; bmp.close();
  if (o > 1 && !(await honours())) { if (o === 2 || o === 4 || o === 5 || o === 7) im = mirror(im); const n = { 3: 2, 4: 2, 5: 3, 6: 1, 7: 1, 8: 3 }[o] || 0; im = turn(im.data, im.w, im.h, n); }
  return { ...im, same: k === 1 && o === 1 && bytes[0] === 0xff && bytes[1] === 0xd8 };
}
const mirror = ({ data, w, h }) => { const a = new Uint32Array(data.buffer), b = new Uint32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = a[y * w + w - 1 - x]; return { data: new Uint8ClampedArray(b.buffer), w, h }; };
async function jpeg(data, w, h, q) {
  const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); const b = await c.convertToBlob({ type: 'image/jpeg', quality: q }), r = new Uint8Array(await b.arrayBuffer()); c.width = c.height = 1; return r;
}

// --- mémoire courte : la dernière photo, et les dernières pages déjà mises à plat à la taille de l'écran
let held = null; const flats = new Map();
const hold = (id, im) => { held = { id, ...im }; };
async function source(a) { if (held && held.id === a.id) return held; held = null; const im = await decode(new Uint8Array(a.bytes), a.type); hold(a.id, im); return held; }
async function flatten(a, max, least) {
  const s = await source(a), q = a.found ? inset(a.quad) : a.quad, [W, H] = plan(q, a.ratio, max, least);
  return turn(straighten(s.data, s.w, s.h, q, W, H, a.bow), W, H, a.turn);
}
async function screen(a) {
  const key = JSON.stringify([a.id, a.quad, a.ratio, !!a.bow]); let f = flats.get(key); flats.delete(key);
  if (!f) f = await flatten({ ...a, turn: 0 }, VIEW); flats.set(key, f); while (flats.size > 3) flats.delete(flats.keys().next().value);
  return turn(f.data.slice(), f.w, f.h, a.turn);
}
/** Page à plat en pleine finesse, dans son sens d'origine. Celle qu'on vient de lire attend son rendu, qui suit aussitôt. */
let full = null; const framing = (a) => JSON.stringify([a.id, a.quad, a.ratio, !!a.bow]);
async function whole300(a) { const f = full && full.key === framing(a) ? full.f : null; full = null; return f || flatten({ ...a, turn: 0 }, FULL, a.found ? FINE : 0); }
/** Une image importée telle quelle n'est pas retouchée tant qu'on ne choisit pas un autre rendu. */
const treat = (a, f) => (a.plain && a.filter === 'photo' ? { part: 1 } : enhance(f.data, f.w, f.h, a.filter));
/** Vignette de 360 pixels de large, prête à ranger dans la fiche du document. */
async function stampOf(f) { const s = shrink(f.data, f.w, f.h, Math.max(360, Math.round(360 * f.h / f.w))), b = await jpeg(s.data.slice(), s.w, s.h, 0.74); let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return 'data:image/jpeg;base64,' + btoa(t); }

/** Quart de tour à donner à la photo pour qu'elle se présente comme l'image vue à l'écran, et ressemblance des deux (0 à 1). */
function align(im, ref) {
  const N = 40, small = (d, w, h, aspect) => { // carré central aux proportions communes, ramené à N × N, centré et normé
    let cw = w, ch = h; if (w / h > aspect) cw = h * aspect; else ch = w / aspect; const x0 = (w - cw) / 2, y0 = (h - ch) / 2, v = new Float32Array(N * N), s = 3; let m = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let t = 0; for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const p = ((Math.min(h - 1, (y0 + (y + (j + 0.5) / s) * ch / N) | 0)) * w + Math.min(w - 1, (x0 + (x + (i + 0.5) / s) * cw / N) | 0)) * 4; t += d[p] + 2 * d[p + 1] + d[p + 2]; } v[y * N + x] = t; m += t; }
    m /= N * N; let e = 0; for (let i = 0; i < v.length; i++) { v[i] -= m; e += v[i] * v[i]; } e = Math.sqrt(e) || 1; for (let i = 0; i < v.length; i++) v[i] /= e; return v;
  };
  const s = shrink(im.data, im.w, im.h, 240), score = [];
  for (let n = 0; n < 4; n++) { const t = turn(s.data, s.w, s.h, n), asp = Math.min(Math.max(ref.w / ref.h, 0.5), 2), a = small(t.data, t.w, t.h, asp), b = small(ref.data, ref.w, ref.h, asp); let c = 0; for (let i = 0; i < a.length; i++) c += a[i] * b[i]; score.push(c); }
  let best = 0; for (let n = 1; n < 4; n++) if (score[n] > score[best]) best = n;
  const n = best && score[best] > 0.55 && score[best] > score[0] + 0.15 ? best : 0; return { n, like: score[n] };
}
/** Page repérée dans la photo, ou null si la photo est floue, noire ou prise trop tard : l'image de la vidéo qu'on avait sous les yeux vaut alors mieux. */
function judge(photo, video, like, hint, zoom) {
  if (like < 0.3) return null; const a = locate(photo, hint, zoom), b = locate(video, hint, zoom), W = 640, H = 900, look = (im, l) => {
    const d = straighten(im.data, im.w, im.h, l.quad, W, H, null); let m = 0, s = 0; for (let y = 8; y < H - 8; y += 2) for (let x = 8, p = (y * W + 8) * 4 + 1; x < W - 8; x++, p += 4) { m += d[p]; s += Math.abs(4 * d[p] - d[p - 8] - d[p + 8] - d[p - 8 * W] - d[p + 8 * W]); } return { m, s: s / m };
  }, p = look(photo, a), v = look(video, b); return p.m < 0.45 * v.m || (b.found && p.s < 0.6 * v.s) ? null : a;
}

/** Empreinte d'une page vue dans une petite image : la répartition du texte, sans l'éclairage. Sert à reconnaître la page déjà prise. */
function print(d, w, h, quad) {
  const N = 24, S = 4, m = homography(quad, N, N), v = new Float32Array(N * N), o = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let t = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const X = x + (i + 0.5) / S, Y = y + (j + 0.5) / S, z = 1 / (m[6] * X + m[7] * Y + 1), p = (Math.max(0, Math.min(h - 1, ((m[3] * X + m[4] * Y + m[5]) * z) | 0)) * w + Math.max(0, Math.min(w - 1, ((m[0] * X + m[1] * Y + m[2]) * z) | 0))) * 4; t += d[p] + 2 * d[p + 1] + d[p + 2]; } v[y * N + x] = t + 1; }
  let s = 0; for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { let a = 0, n = 0; for (let Y = Math.max(0, y - 2); Y <= Math.min(N - 1, y + 2); Y++) for (let X = Math.max(0, x - 2); X <= Math.min(N - 1, x + 2); X++) { a += v[Y * N + X]; n++; } s += o[y * N + x] = v[y * N + x] * n / a - 1; }
  s /= N * N; let e = 0; for (let i = 0; i < o.length; i++) { o[i] -= s; e += o[i] * o[i]; } e = Math.sqrt(e) || 1; for (let i = 0; i < o.length; i++) o[i] /= e; return o;
}

const whole = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
/** Page dans une grande image : repérage sur une réduction, calage en pleine finesse. */
function locate(im, hint, zoom) {
  const s = shrink(im.data, im.w, im.h, 420), f = findPage(s.data, s.w, s.h), big = (q) => q.map((p) => p.map((v) => (v + 0.5) * s.k - 0.5));
  // Le cadre suivi à l'écran l'emporte sur un repérage hésitant qui montrerait autre chose.
  const seen = hint && hint.map((p) => [p[0] * im.w, p[1] * im.h]), away = f && hint ? Math.max(...f.quad.map((p, i) => Math.hypot(p[0] / s.w - hint[i][0], p[1] / s.h - hint[i][1]))) : 0;
  let quad = f && f.score > 0.16 && !(away > 0.1 && f.score < 0.42) ? big(f.quad) : seen || (f && f.score > 0.16 ? big(f.quad) : null); if (!quad) return { quad: whole(im.w, im.h), bow: null, ratio: im.h / im.w, found: false };
  const r = snap(im.data, im.w, im.h, quad); return { quad: r.quad, bow: r.bow, ratio: proportion(r.quad, im.w, im.h, zoom), found: true };
}
async function pack4(data, w, h) {
  const stride = (w + 1) >> 1, b = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.min(15, (data[(y * w + x) * 4] + 8) / 17 | 0), i = y * stride + (x >> 1); b[i] |= x & 1 ? v : v << 4; }
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

const wrap = async (v) => { const thumb = await stampOf(v), b = await jpeg(v.data, v.w, v.h, 0.86); return { jpeg: b.buffer, w: v.w, h: v.h, thumb }; };

const api = {
  /** Image réduite de la vidéo : où est la page, est-elle nette, est-ce celle qu'on vient de prendre ? */
  track({ data, w, h, last }) {
    const d = new Uint8ClampedArray(data), f = findPage(d, w, h); let lum = 0, n = 0; for (let p = 0; p < d.length; p += 68) { lum += 0.3 * d[p] + 0.6 * d[p + 1] + 0.1 * d[p + 2]; n++; }
    const r = { lum: lum / n }; if (!f) return r;
    // Netteté mesurée sur la page seule : le décor ne compte pas.
    const N = 56, m = homography(f.quad, N, N); let sharp = 0, k = 0;
    for (let y = 3; y < N - 3; y++) for (let x = 3; x < N - 3; x++) { const z = 1 / (m[6] * x + m[7] * y + 1), X = ((m[0] * x + m[1] * y + m[2]) * z) | 0, Y = ((m[3] * x + m[4] * y + m[5]) * z) | 0; if (X < 1 || Y < 1 || X > w - 2 || Y > h - 2) continue; const p = (Y * w + X) * 4 + 1; sharp += Math.abs(4 * d[p] - d[p - 4] - d[p + 4] - d[p - w * 4] - d[p + w * 4]); k++; }
    const sig = print(d, w, h, f.quad); let same = 0; if (last) for (let i = 0; i < sig.length; i++) same += sig[i] * last[i];
    return { ...r, sharp: k ? sharp / k : 0, quad: f.quad.map((p) => [p[0] / w, p[1] / h]), score: f.score, area: f.area, sig, same };
  },
  /** Nouvelle page : photo (ou image de la vidéo) -> photo redressée à garder, coins, sens de lecture, aperçu. */
  async take(a) {
    const spare = a.spare && { data: new Uint8ClampedArray(a.spare.data), w: a.spare.w, h: a.spare.h, same: false }; let im = null, keep = false, spot = null;
    // Le cadre vu à l'écran ne vaut pour la photo que si elle montre le même champ.
    const hint = (x) => (a.hint && (!a.ref || Math.abs(x.w / x.h - a.ref.w / a.ref.h) < 0.05) ? a.hint : null);
    if (a.bytes) {
      try { im = await decode(new Uint8Array(a.bytes), a.type); } catch (e) { if (!spare) throw e; }
      if (im) {
        keep = im.same && a.bytes.byteLength < (spare ? 4e6 : 12e6); let like = 1; if (a.ref) { const r = align(im, { data: new Uint8ClampedArray(a.ref.data), w: a.ref.w, h: a.ref.h }); like = r.like; if (r.n) { im = turn(im.data, im.w, im.h, r.n); keep = false; } }
        if (spare) { spot = judge(im, spare, like, hint(im), a.zoom); if (!spot) im = null; }
      }
    }
    if (!im) { im = spare; keep = false; }
    const src = keep ? null : await jpeg(im.data, im.w, im.h, im === spare ? 0.94 : 0.88); hold(a.id, im);
    const p = a.plain ? { quad: whole(im.w, im.h), bow: null, ratio: im.h / im.w, found: false } : spot || locate(im, hint(im), a.zoom), shot = { id: a.id, w: im.w, h: im.h, ...p, turn: 0, filter: a.filter || 'couleur', ...(a.plain && { plain: true }) };
    let view = null;
    if (!a.plain) {
      const v = await screen(shot), e = enhance(v.data, v.w, v.h, 'couleur'); shot.turn = upright(v.data, v.w, v.h); shot.part = e.part; if (!a.filter && e.part < 0.35) shot.filter = 'photo';
      if (shot.filter === 'couleur') view = await wrap(turn(v.data, v.w, v.h, shot.turn));
    }
    return { shot, src: src && src.buffer, view: view || await api.view(shot) };
  },
  /** Aperçu d'une page à la taille de l'écran. */
  async view(a) { const v = await screen(a); treat(a, v); return wrap(v); },
  /** Page finie, en pleine finesse. `pack` : noir et blanc compact pour le PDF. */
  async final(a) {
    const p = await whole300(a), f = turn(p.data, p.w, p.h, a.turn); treat(a, f);
    if (a.pack && a.filter === 'nb') return { kind: 'gris4', bytes: (await pack4(f.data, f.w, f.h)).buffer, w: f.w, h: f.h };
    return { kind: 'jpeg', bytes: (await jpeg(f.data, f.w, f.h, a.filter === 'photo' ? 0.88 : 0.82)).buffer, w: f.w, h: f.h };
  },
  /** Page à plat en pleine finesse, sans retouche : pour la reconnaissance du texte. `keep` : son rendu est pour tout de suite. */
  async flat(a) { const p = await whole300(a), f = turn(a.keep && !a.turn ? p.data.slice() : p.data, p.w, p.h, a.turn); if (a.keep) full = { key: framing(a), f: p }; return { data: f.data.buffer.byteLength === f.w * f.h * 4 ? f.data.buffer : f.data.slice().buffer, w: f.w, h: f.h }; },
  /** Nouveau repérage automatique sur la photo d'origine. */
  async find(a) { return locate(await source(a), null, a.zoom); },
  ratio(a) { return proportion(a.quad, a.w, a.h, a.zoom); },
  pdf(a) { return { bytes: makePdf(a.pages.map((p) => ({ ...p, bytes: p.bytes && new Uint8Array(p.bytes) })), a.title).buffer }; },
  forget() { held = full = null; flats.clear(); },
};

let chain = Promise.resolve();
self.onmessage = (e) => {
  const { id, cmd, args } = e.data;
  chain = chain.then(async () => {
    try {
      const r = await api[cmd](args || {}), tr = []; for (const b of [r && r.data, r && r.bytes, r && r.jpeg, r && r.src, r && r.view && r.view.jpeg]) if (b instanceof ArrayBuffer) tr.push(b);
      self.postMessage({ id, r }, tr);
    } catch (err) { self.postMessage({ id, e: { code: err.code || 'erreur', message: String(err && err.message), stack: String(err && err.stack).slice(0, 600) } }); }
  });
};
