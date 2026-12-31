// Lisibilité : la lumière et les ombres sont mesurées sur le papier puis divisées, l'encre est noircie, le papier blanchi.
import { shrink, closing, soften } from './detect.js';

/** Complète une carte là où `ok` vaut 0, en étalant doucement les valeurs voisines (pyramide). */
function spread(v, ok, w, h) {
  const lev = [{ v: Float32Array.from(v), m: Float32Array.from(ok), w, h }];
  while (w > 1 || h > 1) {
    const p = lev[lev.length - 1], W = (w + 1) >> 1, H = (h + 1) >> 1, V = new Float32Array(W * H), M = new Float32Array(W * H);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, j = (y >> 1) * W + (x >> 1); V[j] += p.v[i] * p.m[i]; M[j] += p.m[i]; }
    for (let j = 0; j < V.length; j++) if (M[j] > 0) { V[j] /= M[j]; M[j] = Math.min(1, M[j]); }
    lev.push({ v: V, m: M, w: W, h: H }); w = W; h = H;
  }
  for (let k = lev.length - 2; k >= 0; k--) {
    const a = lev[k], b = lev[k + 1];
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const i = y * a.w + x; if (a.m[i] >= 1) continue;
      const u = Math.max(0, Math.min(b.w - 1, x / 2 - 0.25)), z = Math.max(0, Math.min(b.h - 1, y / 2 - 0.25)), p = u | 0, q = z | 0, fu = u - p, fz = z - q, P = Math.min(b.w - 1, p + 1), Q = Math.min(b.h - 1, q + 1);
      const s = (b.v[q * b.w + p] * (1 - fu) + b.v[q * b.w + P] * fu) * (1 - fz) + (b.v[Q * b.w + p] * (1 - fu) + b.v[Q * b.w + P] * fu) * fz; a.v[i] = a.v[i] * a.m[i] + s * (1 - a.m[i]);
    }
  }
  return lev[0].v;
}
/** Minimum glissant sur un carré de rayon r. */
function lowest(v, w, h, r) {
  const t = new Float32Array(v.length), u = new Float32Array(v.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1e9; for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) { const z = v[y * w + i]; if (z < m) m = z; } t[y * w + x] = m; }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { let m = 1e9; for (let i = Math.max(0, y - r); i <= Math.min(h - 1, y + r); i++) { const z = t[i * w + x]; if (z < m) m = z; } u[y * w + x] = m; }
  return u;
}

/**
 * Carte de la lumière reçue par le papier (trois couleurs, petite taille).
 * Le papier, même à l'ombre, est reconnu région par région ; photos, bandeaux et aplats n'en font pas partie.
 */
export function light(rgba, W, H, trace) {
  const s = shrink(rgba, W, H, 512), { w, h } = s, n = w * h, C = [0, 1, 2].map((c) => { const p = new Uint8Array(n); for (let i = 0; i < n; i++) p[i] = s.data[i * 4 + c]; return soften(closing(p, w, h, 4), w, h); }), [R, G, B] = C, L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = Math.max(1, 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i]);
  // Une ombre a des bords fondus, un aplat imprimé des bords nets : les bords nets séparent les régions.
  const wall = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = x ? i - 1 : i, b = x < w - 1 ? i + 1 : i, c = y ? i - w : i, d = y < h - 1 ? i + w : i; let g = 0;
    for (const P of C) { const u = P[b] - P[a], v = P[d] - P[c], m = Math.sqrt(u * u + v * v) / (2 * Math.max(12, P[i])); if (m > g) g = m; }
    if (g > 0.05) wall[i] = 1;
  }
  const lab = new Int32Array(n).fill(-1), reg = [], stack = new Int32Array(n);
  for (let i0 = 0; i0 < n; i0++) {
    if (wall[i0] || lab[i0] >= 0) continue; const id = reg.length, o = { n: 0, l: 0, rim: 0, deep: 0 }; let top = 0; stack[top++] = i0; lab[i0] = id;
    while (top) { const i = stack[--top], x = i % w, y = (i / w) | 0, e = Math.min(x, y, w - 1 - x, h - 1 - y); o.n++; o.l += L[i]; if (e < 2) o.rim++; if (e > o.deep) o.deep = e;
      if (x && !wall[i - 1] && lab[i - 1] < 0) { lab[i - 1] = id; stack[top++] = i - 1; } if (x < w - 1 && !wall[i + 1] && lab[i + 1] < 0) { lab[i + 1] = id; stack[top++] = i + 1; }
      if (y && !wall[i - w] && lab[i - w] < 0) { lab[i - w] = id; stack[top++] = i - w; } if (y < h - 1 && !wall[i + w] && lab[i + w] < 0) { lab[i + w] = id; stack[top++] = i + w; } }
    o.l /= o.n; reg.push(o);
  }
  const ok = new Float32Array(n), big = reg.map((o, i) => [o.n * (o.l / 255) ** 1.6, i]).sort((a, b) => b[0] - a[0]); if (!big.length) return null;
  const take = new Uint8Array(reg.length); take[big[0][1]] = 1; let I = null;
  const paint = () => {
    const low = new Float32Array(n); for (let i = 0; i < n; i++) { const t = lab[i] >= 0 && take[lab[i]]; ok[i] = t ? 1 : 0; low[i] = t ? L[i] : 1e9; }
    // Limite entre deux zones de papier (ombre franche) : on garde sa vraie valeur ; un trait imprimé, plus sombre que ses deux côtés, non.
    const m = lowest(low, w, h, 6); I = C.map((c) => spread(c, ok, w, h));
    for (let i = 0; i < n; i++) if (wall[i] && m[i] < 1e8 && L[i] >= 0.94 * m[i]) { const a = R[i] / Math.max(1, I[0][i]), b = G[i] / Math.max(1, I[1][i]), c = B[i] / Math.max(1, I[2][i]); if (Math.max(a, b, c) < 1.11 * Math.min(a, b, c)) ok[i] = 1; }
    I = C.map((c) => spread(c, ok, w, h));
  };
  for (let round = 0; round < 4; round++) {
    paint(); const sum = reg.map(() => [0, 0, 0]); for (let i = 0; i < n; i++) if (lab[i] >= 0 && !take[lab[i]]) for (let c = 0; c < 3; c++) sum[lab[i]][c] += C[c][i] / Math.max(1, I[c][i]);
    let more = false;
    reg.forEach((o, id) => {
      if (take[id] || o.n < 0.0003 * n) return; const r = sum[id].map((v) => v / o.n), lo = Math.min(...r), hi = Math.max(...r), mid = (r[0] + r[1] + r[2]) / 3;
      const paper = lo > 0.9 && hi / lo < 1.13, shade = hi / lo < 1.13 && mid > 0.32 && (o.rim > 0.03 * (w + h) || o.n > 0.1 * n) && o.deep > 0.035 * Math.min(w, h);
      if (paper || shade) { take[id] = 1; more = true; }
    });
    if (!more) break;
  }
  let part = 0; for (let i = 0; i < n; i++) part += ok[i];
  // Liseré de table resté au bord après le recadrage : à blanchir, s'il est fin et part vraiment du bord.
  const rim = new Uint8Array(n), band = Math.max(2, Math.round(0.016 * Math.min(w, h))); let any = false;
  if (part > 0.45 * n) {
    const off = (i) => { const r = s.data[i * 4] / Math.max(1, I[0][i]), g = s.data[i * 4 + 1] / Math.max(1, I[1][i]), b = s.data[i * 4 + 2] / Math.max(1, I[2][i]); return 0.299 * r + 0.587 * g + 0.114 * b < 0.86 || Math.max(r, g, b) - Math.min(r, g, b) > 0.13; };
    const side = (len, depth, at) => { for (let p = 0; p < len; p++) { let t = 0, last = -1; while (t <= band + 1 && t < depth) { if (off(at(p, t))) last = t; else if (t - last > 1) break; t++; } if (last < 0 || last > band) continue; any = true; for (let q = Math.max(0, p - 1); q <= Math.min(len - 1, p + 1); q++) for (let d = 0; d <= last + 1; d++) rim[at(q, d)] = 1; } };
    side(w, h, (p, t) => t * w + p); side(w, h, (p, t) => (h - 1 - t) * w + p); side(h, w, (p, t) => p * w + t); side(h, w, (p, t) => p * w + w - 1 - t);
  }
  const out = { map: I.map((c) => soften(c, w, h)), w, h, part: part / n, rim: any ? rim : null };
  if (trace) { out.wall = wall; out.ok = ok; out.reg = reg.map((o, i) => ({ ...o, take: take[i] })); out.closed = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) out.closed[i * 4 + c] = C[c][i]; out.closed[i * 4 + 3] = 255; } }
  return out;
}

/** Fermeture en pleine résolution : l'image sans ses traits sombres plus fins que 2r + 1 pixels. */
function fill(src, W, H, r) {
  const n = W * H, a = new Uint8Array(n), b = new Uint8Array(n); rows(src, a, W, H, r, 0); cols(a, b, W, H, r, 0); rows(b, a, W, H, r, 255); cols(a, b, W, H, r, 255); return b;
}
function rows(src, dst, W, H, r, flip) {
  const k = 2 * r + 1, m = W + 2 * r, a = new Uint8Array(m), f = new Uint8Array(m), g = new Uint8Array(m);
  for (let y = 0; y < H; y++) {
    const o = y * W; for (let i = 0; i < m; i++) a[i] = src[o + (i < r ? 0 : i >= W + r ? W - 1 : i - r)] ^ flip;
    for (let s = 0; s < m; s += k) { const e = Math.min(m, s + k); let v = 0; for (let i = s; i < e; i++) { if (a[i] > v) v = a[i]; f[i] = v; } v = 0; for (let i = e - 1; i >= s; i--) { if (a[i] > v) v = a[i]; g[i] = v; } }
    for (let i = 0; i < W; i++) { const u = g[i], v = f[i + 2 * r]; dst[o + i] = (u > v ? u : v) ^ flip; }
  }
}
/** Même chose en hauteur, ligne après ligne pour rester rapide. */
function cols(src, dst, W, H, r, flip) {
  const k = 2 * r + 1, m = H + 2 * r, at = (i) => (i < r ? 0 : i >= H + r ? H - 1 : i - r) * W, F = Array.from({ length: k }, () => new Uint8Array(W)), G = Array.from({ length: k }, () => new Uint8Array(W));
  // G : maxima à rebours du bloc courant ; F : maxima dans l'ordre du bloc suivant.
  const back = (s) => { for (let j = k - 1; j >= 0; j--) { const i = s + j, q = G[j], z = j < k - 1 ? G[j + 1] : null; if (i >= m) { q.fill(0); continue; } const o = at(i); if (z) for (let x = 0; x < W; x++) { const v = src[o + x] ^ flip, u = z[x]; q[x] = v > u ? v : u; } else for (let x = 0; x < W; x++) q[x] = src[o + x] ^ flip; } };
  const front = (s) => { for (let j = 0; j < k; j++) { const i = s + j, q = F[j], z = j ? F[j - 1] : null; if (i >= m) { if (z) q.set(z); else q.fill(0); continue; } const o = at(i); if (z) for (let x = 0; x < W; x++) { const v = src[o + x] ^ flip, u = z[x]; q[x] = v > u ? v : u; } else for (let x = 0; x < W; x++) q[x] = src[o + x] ^ flip; } };
  for (let s = 0; s < H; s += k) {
    back(s); front(s + k);
    // Fenêtre [y, y + 2r] : fin du bloc courant et début du suivant.
    for (let y = s; y < Math.min(H, s + k); y++) { const j = y - s, q = G[j], z = j ? F[j - 1] : null, o = y * W; if (z) for (let x = 0; x < W; x++) { const u = q[x], v = z[x]; dst[o + x] = (u > v ? u : v) ^ flip; } else for (let x = 0; x < W; x++) dst[o + x] = q[x] ^ flip; }
  }
}
/** Flou carré, en deux passages d'ordinaire, sur une image à un canal (valeurs de 0 à 255). */
function blur(src, W, H, r, passes = 2) {
  let a = src; const k = 2 * r + 1, inv = 65536 / k;
  for (let pass = 0; pass < passes; pass++) {
    const t = new Uint8Array(W * H), u = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) { const o = y * W; let s = a[o] * r; for (let x = 0; x < r; x++) s += a[o + Math.min(W - 1, x)]; for (let x = 0; x < W; x++) { s += a[o + Math.min(W - 1, x + r)]; t[o + x] = (s * inv + 32768) >> 16; s -= a[o + Math.max(0, x - r)]; } }
    const col = new Int32Array(W); for (let x = 0; x < W; x++) { let s = t[x] * r; for (let y = 0; y < r; y++) s += t[Math.min(H - 1, y) * W + x]; col[x] = s; }
    for (let y = 0; y < H; y++) { const o = y * W, p = Math.min(H - 1, y + r) * W, q = Math.max(0, y - r) * W; for (let x = 0; x < W; x++) { const s = col[x] + t[p + x]; u[o + x] = (s * inv + 32768) >> 16; col[x] = s - t[q + x]; } }
    a = u;
  }
  return a;
}

/**
 * Traite sur place une page redressée (RGBA de W × H). `filter` : 'couleur', 'gris', 'nb' ou 'photo'.
 * Renvoie { part } : la part de papier reconnue (faible pour une photo ou une carte illustrée).
 */
export function enhance(px, W, H, filter = 'couleur') {
  if (filter === 'photo') { levels(px, W, H); return { part: 1 }; }
  const li = light(px, W, H); if (!li) return { part: 0 };
  const { map: [IR, IG, IB], w, h, rim } = li, n = W * H, Y = new Uint8Array(n), kx = w / W, ky = h / H;
  // 1. Éclairage égalisé : le papier vaut partout 200 sur 255, dans les trois couleurs.
  const x0 = new Uint16Array(W), fx = new Float32Array(W); for (let x = 0; x < W; x++) { const u = Math.max(0, Math.min(w - 1.001, (x + 0.5) * kx - 0.5)); x0[x] = u; fx[x] = u - x0[x]; }
  const rowR = new Float32Array(w), rowG = new Float32Array(w), rowB = new Float32Array(w);
  for (let y = 0, i = 0, p = 0; y < H; y++) {
    const v = Math.max(0, Math.min(h - 1.001, (y + 0.5) * ky - 0.5)), a = (v | 0) * w, f = v - (v | 0), b = Math.min(h - 1, (v | 0) + 1) * w, rr = rim && Math.round(v) * w;
    for (let x = 0; x < w; x++) { rowR[x] = 200 / Math.max(8, IR[a + x] * (1 - f) + IR[b + x] * f); rowG[x] = 200 / Math.max(8, IG[a + x] * (1 - f) + IG[b + x] * f); rowB[x] = 200 / Math.max(8, IB[a + x] * (1 - f) + IB[b + x] * f); }
    for (let x = 0; x < W; x++, i++, p += 4) {
      const c = x0[x], g = fx[x], e = c + 1; let r = px[p] * (rowR[c] + (rowR[e] - rowR[c]) * g), q = px[p + 1] * (rowG[c] + (rowG[e] - rowG[c]) * g), s = px[p + 2] * (rowB[c] + (rowB[e] - rowB[c]) * g);
      if (rim && rim[rr + c]) r = q = s = 200;
      px[p] = r; px[p + 1] = q; px[p + 2] = s; Y[i] = Math.min(255, 0.299 * r + 0.587 * q + 0.114 * s + 0.5);
    }
  }
  // 2. Netteté : l'encre fine, un peu floue, retrouve son contraste.
  const big = Math.max(W, H), S = blur(Y, W, H, Math.max(1, Math.round(big / 1750)));
  for (let i = 0; i < n; i++) { const v = Y[i] + 0.9 * (Y[i] - S[i]); S[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
  // 3. L'encre, c'est ce qui est plus sombre que le fond immédiat et plus fin que quelques millimètres.
  const M = blur(S, W, H, 1, 1), F = fill(M, W, H, Math.max(3, Math.round(big * 0.0042))), cell = Math.max(6, Math.round(big / 230)), cw = Math.ceil(W / cell), chh = Math.ceil(H / cell), nc = cw * chh, soft = new Uint16Array(256), ink = new Float32Array(nc), gr = new Float32Array(nc);
  for (let cy = 0; cy < chh; cy++) for (let cx = 0; cx < cw; cx++) {
    soft.fill(0); let m = 0; for (let y = cy * cell; y < Math.min(H, cy * cell + cell); y++) for (let x = cx * cell, i = y * W + x; x < Math.min(W, cx * cell + cell); x++, i++) { soft[F[i] - M[i]]++; m++; }
    let k = 255; for (let c = 0; k > 0; k--) { c += soft[k]; if (c > 0.02 * m) break; } ink[cy * cw + cx] = k;
    let q = 0; for (let c = 0; q < 60; q++) { c += soft[q]; if (c > 0.45 * m) break; } gr[cy * cw + cx] = q;
  }
  // Grain du papier autour de chaque zone (plus fort dans les parties sombres de la photo), puis contraste de l'encre :
  // une encre pâle est renforcée, une encre franche reste comme elle est.
  const calm = soften(soften(lowest(gr, cw, chh, 2), cw, chh), cw, chh), near = lowest(ink.map((k, i) => (k > 5 + 4.4 * calm[i] ? -k : 0)), cw, chh, 2), gain = near.map((c) => (c < 0 ? Math.max(1, Math.min(4, 125 / -c)) : 1));
  const A = soften(gain, cw, chh), ux = new Uint16Array(W), gx = new Float32Array(W), col = new Float32Array(cw + 1), dust = new Float32Array(cw + 1), nb = filter === 'nb', gray = nb || filter === 'gris'; for (let x = 0; x < W; x++) { const u = Math.max(0, Math.min(cw - 1, (x + 0.5) / cell - 0.5)); ux[x] = Math.min(cw - 1, u | 0); gx[x] = u - ux[x]; }
  // 4. Courbe : papier blanc, encre noire, couleurs franches gardées, traces de teinte effacées.
  const lo = 30, hi = 184, tone = new Uint8Array(256); for (let k = 0; k < 256; k++) { let t = (k - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t; tone[k] = 10 + 245 * (0.4 * t + 0.6 * t * t * (3 - 2 * t)) + 0.5; }
  const line = new Uint8Array(W), amp = new Float32Array(W), pen = new Float32Array(W);
  for (let y = 0; y < H; y++) {
    const v = Math.max(0, Math.min(chh - 1, (y + 0.5) / cell - 0.5)), a = (v | 0) * cw, f = v - (v | 0), b = Math.min(chh - 1, (v | 0) + 1) * cw; for (let x = 0; x < cw; x++) { col[x] = A[a + x] * (1 - f) + A[b + x] * f; dust[x] = calm[a + x] * (1 - f) + calm[b + x] * f; } col[cw] = col[cw - 1]; dust[cw] = dust[cw - 1];
    for (let x = 0, i = y * W; x < W; x++, i++) {
      // Sur un aplat foncé, rien n'est renforcé : seul le papier porte de l'encre pâle.
      const c = ux[x], fo = F[i], g = 1 + (col[c] + (col[c + 1] - col[c]) * gx[x] - 1) * (fo >= 160 ? 1 : fo <= 110 ? 0 : (fo - 110) / 50), q = dust[c] + (dust[c + 1] - dust[c]) * gx[x], d = F[i] - S[i];
      // Un grain isolé ne passe pas : c'est l'encre moyennée avec ses voisins qui décide.
      let k = (F[i] - M[i] - 2 - 3 * q) / (3 + 1.4 * q); k = k < 0 ? 0 : k > 1 ? 1 : k; const e = d > 0 ? d * k : 0; amp[x] = 1 + (g - 1) * k; pen[x] = k;
      const z = fo - g * e; if (!nb) { line[x] = tone[z < 0 ? 0 : z | 0]; continue; }
      // Noir ou blanc, avec un léger fondu sur le contour des lettres ; le seuil suit le fond.
      let t = (z - 0.47 * fo - 17) / 46; t = t < 0 ? 0 : t > 1 ? 1 : t; line[x] = 255 * t * t * (3 - 2 * t) * (fo >= 104 ? 1 : fo <= 64 ? 0 : (fo - 64) / 40) + 0.5;
    }
    const o = y * W * 4;
    if (gray) { for (let x = 0, p = o; x < W; x++, p += 4) px[p] = px[p + 1] = px[p + 2] = line[x]; continue; }
    let pr = 0, pg = 0, pb = 0;
    for (let x = 0, p = o; x < W; x++, p += 4) {
      // Teinte moyennée avec les voisins de droite et de gauche : moins de grain coloré autour des lettres.
      const l = x ? p - 4 : p, r = x < W - 1 ? p + 4 : p, R = (px[l] + 2 * px[p] + px[r]) / 4, G = (px[l + 1] + 2 * px[p + 1] + px[r + 1]) / 4, Bl = (px[l + 2] + 2 * px[p + 2] + px[r + 2]) / 4, m = 0.299 * R + 0.587 * G + 0.114 * Bl, sat = Math.max(R, G, Bl) - Math.min(R, G, Bl), T = line[x];
      // Une encre noire un peu teintée devient noire ; une encre de couleur garde sa couleur, renforcée comme son contraste.
      // Dans une image ou un aplat, les couleurs douces restent.
      let g = 0; if (sat > 11) { const rel = sat / (212 - Math.min(200, m)), k = pen[x]; g = Math.min(1, (sat - 11) / 14) * Math.min(1, Math.max(0, (rel - 0.05 - 0.11 * k) / (0.08 + 0.08 * k))) * (1.15 + 0.15 * k) * Math.min(2.4, amp[x]); }
      if (x) { px[l] = pr; px[l + 1] = pg; px[l + 2] = pb; } pr = T + g * (R - m); pg = T + g * (G - m); pb = T + g * (Bl - m);
    }
    const e = o + (W - 1) * 4; px[e] = pr; px[e + 1] = pg; px[e + 2] = pb;
  }
  return { part: li.part };
}
/** Photo : couleurs d'origine, seulement un peu de clarté si l'image est sombre. */
function levels(px, W, H) {
  const hist = new Uint32Array(256), n = W * H, st = Math.max(1, (n / 200000) | 0); let m = 0; for (let i = 0; i < n; i += st) { hist[(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) | 0]++; m++; }
  let k = 255; for (let c = 0; k > 1; k--) { c += hist[k]; if (c > 0.01 * m) break; } const g = Math.min(1.5, 246 / k); if (g <= 1.02) return;
  const t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) t[i] = i * g; for (let p = 0; p < px.length; p += 4) { px[p] = t[px[p]]; px[p + 1] = t[px[p + 1]]; px[p + 2] = t[px[p + 2]]; }
}
