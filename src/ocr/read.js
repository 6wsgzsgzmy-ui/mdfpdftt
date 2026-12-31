// Reconnaissance du texte d'une page : image -> lignes de mots, avec leur place, leur taille et la police la plus proche.
// Tesseract lit ; ce module prépare l'image, choisit la meilleure lecture, remet la page à l'endroit et écarte ce qui n'est pas du texte.
import { shrink } from '../scan/detect.js';
import { enhance } from '../scan/enhance.js';
import { upright } from '../scan/upright.js';
import { turn } from '../scan/warp.js';
import { dress, part } from './fit.js';

/** Niveaux de gris. Une photo ou une page grise est d'abord nettoyée ; une page déjà blanche est prise telle quelle. */
export function grey(rgba, w, h) {
  let white = 0, n = 0; for (let p = 0; p < rgba.length; p += 4 * 37) { if (rgba[p] > 246 && rgba[p + 1] > 246 && rgba[p + 2] > 244) white++; n++; }
  if (white < 0.45 * n) { rgba = rgba.slice(); enhance(rgba, w, h, 'gris'); }
  const g = new Uint8Array(w * h); for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8; return g;
}

/** Efface les filets des tableaux, des formulaires et des soulignés : ils se mêlent aux lettres et font lire de travers. */
export function unrule(g, w, h) {
  const big = Math.max(w, h), LIGHT = 238, DARK = 205, thick = Math.max(4, Math.round(big / 300)), long = Math.max(40, Math.round(big / 28)), found = [], run = new Uint16Array(w), hole = new Uint8Array(w), end = (x, y) => { if (run[x] >= long) found.push([x, y - run[x] - hole[x], y - hole[x], 1]); run[x] = hole[x] = 0; };
  for (let y = 1; y < h - 1; y++) {
    let from = -1, gap = 0;
    for (let x = 1, p = y * w + 1; x < w - 1; x++, p++) {
      const v = g[p]; // un trait un peu penché passe d'une rangée à la voisine
      if (v < LIGHT || g[p - w] < LIGHT || g[p + w] < LIGHT) { if (from < 0) from = x; gap = 0; } else if (from >= 0 && ++gap > 3) { if (x - gap - from >= long) found.push([y, from, x - gap + 1, 0]); from = -1; }
      if (v < LIGHT || g[p - 1] < LIGHT || g[p + 1] < LIGHT) { run[x] += 1 + hole[x]; hole[x] = 0; } else if (run[x] && ++hole[x] > 3) end(x, y + 1);
    }
    if (from >= 0 && w - 1 - from >= long) found.push([y, from, w - 1, 0]);
  }
  for (let x = 1; x < w - 1; x++) end(x, h - 1);
  for (const [c, a, b, up] of found) { // rien n'est effacé là où un trait croise une lettre : il y est plus épais
    const side = up ? 1 : w, max = up ? w : h, at = (i, d) => (c + d < 0 || c + d >= max ? 255 : g[(up ? i * w + c : c * w + i) + d * side]), thin = []; let n = 0, dark = 0;
    for (let i = a; i < b; i++) { const d = at(i, 0) < LIGHT ? 0 : at(i, -1) < LIGHT ? -1 : at(i, 1) < LIGHT ? 1 : 9; if (d > 1) continue; n++; let lo = d, hi = d, low = at(i, d); while (d - lo <= thick && at(i, lo - 1) < LIGHT) low = Math.min(low, at(i, --lo)); while (hi - d <= thick && at(i, hi + 1) < LIGHT) low = Math.min(low, at(i, ++hi)); if (hi - lo < thick) { thin.push([i, lo, hi]); if (low < DARK) dark++; } }
    if (n < 0.5 * long || thin.length < 0.8 * n || (dark < 0.25 * n && n < 2.5 * long)) continue; for (const [i, lo, hi] of thin) for (let d = lo - 1; d <= hi + 1; d++) if (c + d >= 0 && c + d < max) g[(up ? i * w + c : c * w + i) + d * side] = 255;
  }
  return g;
}

/** Une lecture complète. `mode` : découpage de la page selon Tesseract (3 : automatique, 4 : une seule colonne). */
function pass(E, g, w, h, mode) {
  const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), b = new Uint8Array(head.length + g.length); b.set(head); b.set(g, head.length); E.M.FS.writeFile('/input', b);
  E.api.SetVariable('tessedit_pageseg_mode', String(mode)); if (E.api.SetImageFile(1, 0) === 1) throw new Error('image'); E.api.Recognize(null);
  const lines = []; let nb = 0, np = 0;
  for (const B of JSON.parse(E.api.GetJSONText()).blocks || []) { nb++; for (const P of B.paragraphs || []) { np++; for (const L of P.lines || []) {
    const words = (L.words || []).filter((x) => x.text.trim()).map((x) => ({ t: x.text.trim(), c: x.confidence, x0: x.bbox.x0, y0: x.bbox.y0, x1: x.bbox.x1, y1: x.bbox.y1 }));
    if (words.length) lines.push({ b: nb, p: np, base: [L.baseline.x0, L.baseline.y0, L.baseline.x1, L.baseline.y1], xh: L.rowAttributes ? L.rowAttributes.rowHeight - L.rowAttributes.ascenders - L.rowAttributes.descenders : 0, words });
  } } }
  E.api.Clear(); return { lines, ...worth(lines) };
}
/** Relit un par un les mots mal lus au milieu de lignes bien lues : seuls, et débarrassés des filets voisins, ils se lisent souvent très bien. */
function again(E, g, w, h, lines, max = 24) {
  let plain = null, n = 0, won = 0;
  for (const l of lines) for (const [i, o] of l.words.entries()) {
    const H = o.y1 - o.y0, W = o.x1 - o.x0; if (o.c >= 70 || n >= max || H < 14 || W < 0.35 * H || W > 40 * H || !/[\p{L}\p{N}%]/u.test(o.t)) continue;
    const near = l.words.filter((x) => x !== o && x.c > 80), size = near.length ? near.map((x) => x.y1 - x.y0).sort((a, b) => a - b)[near.length >> 1] : 0; if (!size || H > 2.6 * size) continue;
    const p = l.words[i - 1], q = l.words[i + 1], m = Math.round(0.3 * size), x0 = Math.max(0, p ? Math.max(o.x0 - m, p.x1 + 2) : o.x0 - m), x1 = Math.min(w, q ? Math.min(o.x1 + m, q.x0 - 2) : o.x1 + m), y0 = Math.max(0, o.y0 - m), y1 = Math.min(h, o.y1 + m), P = 16, cw = x1 - x0 + 2 * P, ch = y1 - y0 + 2 * P; if (x1 - x0 < 8) continue;
    plain = plain || unrule(g.slice(), w, h); const c = new Uint8Array(cw * ch).fill(255); for (let y = y0; y < y1; y++) c.set(plain.subarray(y * w + x0, y * w + x1), (y - y0 + P) * cw + P);
    n++; const r = pass(E, c, cw, ch, 7).lines.flatMap((k) => k.words), v = worth([{ words: r }]); const t = r.map((k) => k.t).join(' '), as = t.toLowerCase() === o.t.toLowerCase();
    if (!r.length || v.conf < Math.max(75, o.c + 12) || v.n < 0.5 * Array.from(o.t).length || (!as && t === o.t.replace(/rn/g, 'm'))) continue; if (!as || o.c < 40) o.t = t; o.c = v.conf; won++; // relu pareil : le mot est confirmé ; « rn » se confond avec « m »
  }
  return { n, won };
}
/** Valeur d'une lecture : `note` monte avec le nombre de lettres sûres, `conf` est la sûreté moyenne (0 à 100). */
function worth(lines) { let note = 0, sum = 0, n = 0; for (const l of lines) for (const w of l.words) { const k = Array.from(w.t).length; note += k * Math.max(0, w.c - 40) / 60; sum += k * w.c; n += k; } return { note, conf: n ? sum / n : 0, n }; }
/** Sens de lecture d'après la suite des mots : 0 de gauche à droite, 1 de haut en bas, 3 de bas en haut. */
function heading(lines) {
  let flat = 0, down = 0, up = 0;
  for (const l of lines) for (let i = 1; i < l.words.length; i++) { const a = l.words[i - 1], z = l.words[i]; if (Math.min(a.c, z.c) < 50) continue; const dx = z.x0 + z.x1 - a.x0 - a.x1, dy = z.y0 + z.y1 - a.y0 - a.y1; if (Math.abs(dx) > Math.abs(dy)) flat++; else if (dy > 0) down++; else up++; }
  return down > 2 * (flat + up) && down > 4 ? 1 : up > 2 * (flat + down) && up > 4 ? 3 : 0;
}
/** Part de l'encre qui ressemble à du texte et qu'aucun mot lu ne recouvre. */
export function missed(g, w, h, lines) {
  const C = Math.max(8, Math.round(Math.max(w, h) / 220)), W = Math.ceil(w / C), H = Math.ceil(h / C), dark = new Uint16Array(W * H), seen = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) { const r = ((y / C) | 0) * W; for (let x = 0, p = y * w; x < w; x++, p++) if (g[p] < 128) dark[r + ((x / C) | 0)]++; }
  for (const l of lines) for (const o of l.words) { if (o.c < 25) continue; const m = 0.35 * (o.y1 - o.y0); for (let y = Math.max(0, ((o.y0 - m) / C) | 0); y <= Math.min(H - 1, ((o.y1 + m) / C) | 0); y++) for (let x = Math.max(0, ((o.x0 - m) / C) | 0); x <= Math.min(W - 1, ((o.x1 + m) / C) | 0); x++) seen[y * W + x] = 1; }
  let all = 0, out = 0; const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : dark[y * W + x] / (C * C));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = at(x, y); if (v < 0.06 || v > 0.6) continue;
    // Un filet passe droit d'un bord à l'autre de la case et de ses voisines : ce n'est pas du texte. Un aplat ou une photo non plus.
    let near = 0, full = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = at(x + i, y + j); if (u > 0.03) near++; if (u > 0.6) full++; } if (near < 3 || full > 2) continue;
    const row = at(x - 1, y) > 0.06 && at(x + 1, y) > 0.06, col = at(x, y - 1) > 0.06 && at(x, y + 1) > 0.06; if (v < 0.3 && ((row && at(x, y - 1) < 0.01 && at(x, y + 1) < 0.01 && at(x - 1, y - 1) < 0.01 && at(x + 1, y + 1) < 0.01) || (col && at(x - 1, y) < 0.01 && at(x + 1, y) < 0.01 && at(x - 1, y - 1) < 0.01 && at(x + 1, y + 1) < 0.01))) continue;
    all++; if (!seen[y * W + x]) out++;
  }
  return all < 12 ? 0 : out / all;
}
/** Écarte les signes sans queue ni tête que laissent les images, les taches, les cadres et l'écriture à la main. Plus la page est mal lue, plus il faut être sûr d'une ligne pour la garder. */
export function tidy(lines) {
  const page = worth(lines).conf, least = page >= 80 ? 48 : page >= 60 ? 60 : 74, out = [];
  for (const l of lines) {
    const all = worth([l]).conf, low = all >= 70 ? 12 : page >= 60 ? 40 : 62, words = l.words.filter((w) => (/[\p{L}\p{N}]/u.test(w.t) ? w.c >= low || (low < 20 && w.t.length > 2) : /^[=+*:;.,/%€$&!?()\-\u2013\u2014\u2022]+$/.test(w.t) && w.c >= 60));
    const v = worth([{ words }]); if (!v.n || v.conf < least || !words.some((w) => /[\p{L}\p{N}]/u.test(w.t)) || (v.n < 3 && v.conf < 80)) continue; out.push({ ...l, words });
  }
  const v = worth(out); return v.n < 3 || (page < 60 && v.n < 0.12 * worth(lines).n) ? [] : out;
}
/** Bande de la page la plus chargée en encre, un quart de sa hauteur : de quoi vérifier un sens de lecture à peu de frais. */
function band(g, w, h) {
  const H = Math.max(40, Math.round(h / 4)), row = new Float64Array(h + 1); for (let y = 0; y < h; y++) { let n = 0; for (let x = 0, p = y * w; x < w; x += 3, p += 3) if (g[p] < 128) n++; row[y + 1] = row[y] + Math.min(n, w / 12); }
  let top = 0; for (let y = 0; y + H <= h; y += 8) if (row[y + H] - row[y] > row[top + H] - row[top]) top = y; const z = Math.min(h, top + H); return { g: g.subarray(top * w, z * w), h: z - top, top };
}
const flip = (g) => { const r = new Uint8Array(g.length); for (let i = 0, j = g.length - 1; j >= 0; i++, j--) r[i] = g[j]; return r; };

/** `E` : { M, api } de Tesseract. Renvoie { turn, w, h, conf, lines } : `turn` est le nombre de quarts de tour (sens horaire) qui met la page à l'endroit, et tout le reste se lit dans la page ainsi tournée. */
export function readPage(E, rgba, w, h, trace) {
  let im = { data: rgba, w, h }, q = 0; const spin = (n) => { im = turn(im.data, im.w, im.h, n); q = (q + n) % 4; };
  const s = shrink(rgba, w, h, 1400); spin(upright(s.data, s.w, s.h)); let g = grey(im.data, im.w, im.h), best = pass(E, g, im.w, im.h, 3), passes = 1, mode = 3;
  const side = heading(best.lines); if (side) { spin(side === 1 ? 3 : 1); g = grey(im.data, im.w, im.h); best = pass(E, g, im.w, im.h, 3); passes++; }
  if (best.n > 16 && best.conf < 60) { // illisible ainsi : la page est peut-être à l'envers
    const b = band(g, im.w, im.h), here = worth(best.lines.filter((l) => l.base[1] > b.top && l.base[1] < b.top + b.h)), back = pass(E, flip(b.g), im.w, b.h, 3); passes += 0.25;
    if (back.n > 12 && back.conf > here.conf + 18) { spin(2); g = flip(g); best = pass(E, g, im.w, im.h, 3); passes++; }
  }
  if (best.conf < 45 && best.n > 6 && best.n < 200) for (const n of [1, 3]) { // peu de texte, couché : une carte, une étiquette
    const t = turn(im.data, im.w, im.h, n), g2 = grey(t.data, t.w, t.h), r = pass(E, g2, t.w, t.h, 3); passes++; if (r.conf > 62 && r.note > 1.5 * best.note) { im = t; q = (q + n) % 4; g = g2; best = r; break; }
  }
  const miss = missed(g, im.w, im.h, best.lines);
  if (miss > 0.12 && best.conf >= 60) { const r = pass(E, g, im.w, im.h, 4); passes++; if (r.note > 1.04 * best.note) { best = r; mode = 4; } }
  const more = best.conf >= 60 ? again(E, g, im.w, im.h, best.lines) : null; if (trace) trace.again = more;
  const lines = part(tidy(best.lines)); if (trace) Object.assign(trace, { passes, miss, mode, note: best.note, raw: best.lines, conf: best.conf });
  return { turn: q, w: im.w, h: im.h, conf: Math.round(worth(lines).conf), lines: dress(lines, g, im.w, im.h) };
}
