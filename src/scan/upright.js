// Sens de lecture : lignes de texte couchées ou debout, puis haut et bas (les lettres montent plus souvent qu'elles ne descendent).
import { turn } from './warp.js';

/** Encre d'une page traitée (0 à 1), à petite taille. */
function inkOf(rgba, W, H, max = 1100) {
  const k = Math.max(1, Math.max(W, H) / max), w = Math.floor(W / k), h = Math.floor(H / k), v = new Float32Array(w * h), n = new Float32Array(w * h);
  for (let y = 0; y < H; y++) { const Y = Math.min(h - 1, (y / k) | 0) * w; for (let x = 0, p = y * W * 4; x < W; x++, p += 4) { const i = Y + Math.min(w - 1, (x / k) | 0); v[i] += 255 - (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]); n[i]++; } }
  for (let i = 0; i < v.length; i++) v[i] /= n[i] * 255; return { v, w, h };
}
/** Contraste entre lignes successives, mesuré par bandes étroites : fort quand le texte court dans ce sens. */
function rhythm({ v, w, h }) {
  const B = 14; let e = 0, m = 0;
  for (let b = 0; b < B; b++) {
    const a = Math.round(b * w / B), z = Math.round((b + 1) * w / B), p = new Float32Array(h); for (let y = 0; y < h; y++) { let s = 0; for (let x = a; x < z; x++) s += v[y * w + x]; p[y] = s / Math.max(1, z - a); }
    // Les grands aplats et les filets pleins ne disent rien du sens de lecture.
    for (let y = 2; y < h; y++) if (p[y] < 0.6 && p[y - 2] < 0.6) { const d = p[y] - p[y - 2]; e += d * d; m += p[y]; }
  }
  return m ? e / m : 0;
}
/** Blanc moyen entre deux traits qui se suivent sur une même ligne de pixels : court entre les lettres d'un mot, long d'une ligne à l'autre. */
function gaps({ v, w, h }) {
  const top = w * 0.12; let s = 0, n = 0;
  for (let y = 0; y < h; y++) { let last = -1; for (let x = 0, i = y * w; x < w; x++, i++) if (v[i] > 0.35) { const g = x - last - 1; if (last >= 0 && g > 1 && g < top) { s += Math.log(g); n++; } last = x; } }
  return n > 50 ? Math.exp(s / n) : 1;
}
/** Différence entre l'encre au-dessus et au-dessous du corps des lettres, ligne par ligne ; positif si la page est à l'endroit. */
function headroom({ v, w, h }) {
  const B = 10; let up = 0, down = 0, lines = 0, left = 0, right = 0;
  for (let b = 0; b < B; b++) {
    const a = Math.round(b * w / B), z = Math.round((b + 1) * w / B), p = new Float32Array(h); for (let y = 0; y < h; y++) { let s = 0; for (let x = a; x < z; x++) s += v[y * w + x]; p[y] = s / Math.max(1, z - a); }
    for (let y = 0; y < h;) {
      if (!(p[y] >= 0.012)) { y++; continue; }
      let e = y, top = 0; while (e < h && p[e] >= 0.012) { if (p[e] > top) top = p[e]; e++; }
      const t = e - y;
      // Une ligne de texte : ni un filet, ni un bloc.
      if (t >= 6 && t <= 46 && top > 0.06 && top < 0.62) {
        let i = y, j = e - 1; const cut = 0.52 * top; while (p[i] < cut) i++; while (p[j] < cut) j--; const body = j - i + 1;
        if (body >= 3 && body < 0.86 * t) { let u = 0, d = 0; for (let k = y; k < i; k++) u += p[k]; for (let k = j + 1; k < e; k++) d += p[k]; const all = u + d; if (all > 0) { up += u / all; down += d / all; lines++; } }
      }
      y = e;
    }
  }
  return { score: lines ? (up - down) / lines : 0, lines, left, right };
}

/** Nombre de quarts de tour (sens horaire) à appliquer pour lire la page à l'endroit ; 0 dans le doute. */
export function upright(rgba, W, H, trace) {
  const flat = inkOf(rgba, W, H), s = turn(rgba, W, H, 1), side = inkOf(s.data, s.w, s.h), ga = gaps(flat), gb = gaps(side), a = rhythm(flat) * (gb / ga) ** 1.5, b = rhythm(side) * (ga / gb) ** 1.5, lying = b > 1.35 * a; if (trace) Object.assign(trace, { a, b, ga, gb });
  if (!lying && a < 1.35 * b) return 0;
  const r = headroom(lying ? side : flat); if (trace) Object.assign(trace, r);
  // Retourner une page déjà droite serait pire que de laisser une page à l'envers : il faut en être sûr.
  if (!lying) return r.lines >= 40 && r.score < -0.3 ? 2 : 0;
  return r.lines < 12 || Math.abs(r.score) < 0.1 ? 0 : r.score > 0 ? 1 : 3;
}
