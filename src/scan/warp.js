// Mise à plat : calage fin des bords, vraies proportions de la feuille, redressement de la perspective.

const luma = (d, j) => 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
const meet = (a, b) => { const d = a.c * b.s - a.s * b.c; return Math.abs(d) < 1e-9 ? null : [(a.r * b.s - b.r * a.s) / d, (a.c * b.r - b.c * a.r) / d]; };

/** Cale chaque côté sur le vrai bord de la feuille, en pleine résolution : droites robustes, coins à leurs croisements. */
export function refine(src, w, h, quad) {
  const diag = Math.hypot(quad[0][0] - quad[2][0], quad[0][1] - quad[2][1]), cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
  let q = quad;
  for (const reach of [0.012, 0.005]) {
    const R = Math.max(5, Math.round(reach * diag)), side = [];
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len; let nx = -uy, ny = ux; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
      const base = { c: nx, s: ny, r: a[0] * nx + a[1] * ny }, n = 72, P = 2 * R + 1, prof = new Float32Array(P), hits = [], sg = Math.max(1.2, R / 14), K = Math.ceil(2.5 * sg), ker = []; for (let i = -K; i <= K; i++) ker.push(-i * Math.exp(-i * i / (2 * sg * sg)));
      const norm = ker.reduce((s, v) => s + Math.abs(v), 0) / 2, gap = Math.max(1, len / 700), found = [];
      for (let i = 0; i < n; i++) {
        const t = 0.015 + 0.97 * i / (n - 1), x0 = a[0] + dx * t, y0 = a[1] + dy * t; prof.fill(0); let ok = true;
        for (let m = -2; m <= 2 && ok; m++) for (let d = -R; d <= R; d++) { const x = Math.round(x0 + nx * d + ux * m * gap), y = Math.round(y0 + ny * d + uy * m * gap); if (x < 0 || y < 0 || x >= w || y >= h) { if (d > 0) { ok = false; break; } prof[d + R] = NaN; } else prof[d + R] += luma(src, (y * w + x) * 4) / 5; }
        if (!ok) continue;
        // Réponse au passage dehors → dedans ; la feuille est d'ordinaire plus claire que la table.
        const r = new Float32Array(P); for (let d = K; d < P - K; d++) { let s = 0; for (let m = -K; m <= K; m++) s += prof[d + m] * -ker[m + K]; r[d] = Number.isNaN(s) ? 0 : s / norm; }
        found.push([t, r]);
      }
      let pos = 0, neg = 0; for (const [, r] of found) { let u = 0, v = 0; for (let d = 0; d < P; d++) { const g = Math.exp(-(((d - R) / (0.6 * R)) ** 2)); if (r[d] * g > u) u = r[d] * g; if (-r[d] * g > v) v = -r[d] * g; } pos += u; neg += v; }
      const sign = pos >= neg * 0.8 ? 1 : -1;
      for (const [t, r] of found) {
        let best = 1.2, at = -1; for (let d = 1; d < P - 1; d++) { const g = r[d] * sign * Math.exp(-(((d - R) / (0.75 * R)) ** 2)); if (g > best) { best = g; at = d; } }
        if (at < 0) continue; const p = r[at - 1] * sign, m = r[at] * sign, z = r[at + 1] * sign, den = p + z - 2 * m, off = den < 0 ? Math.max(-0.5, Math.min(0.5, (p - z) / (2 * den))) : 0;
        hits.push([t * len, at - R + off, Math.min(1, m / 12)]);
      }
      side.push(settle(hits, R, n, base, ux, uy, nx, ny, a));
    }
    const c = [meet(side[3], side[0]), meet(side[0], side[1]), meet(side[1], side[2]), meet(side[2], side[3])];
    if (c.some((p, i) => !p || Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) > 2.6 * R)) break;
    q = c;
  }
  return q;
}
/** Droite robuste à travers les points trouvés le long d'un côté. */
function settle(hits, R, n, base, ux, uy, nx, ny, a) {
  if (hits.length < n * 0.3) return base;
  let A = 0, B = 0, sc = R;
  // Départ : la droite qui rassemble le plus de points.
  let top = 0; for (let i = 0; i < hits.length; i += 3) for (let j = i + 12; j < hits.length; j += 5) { const b = (hits[j][1] - hits[i][1]) / (hits[j][0] - hits[i][0]), c = hits[i][1] - b * hits[i][0]; let s = 0; for (const [t, d, w] of hits) { const e = Math.abs(d - c - b * t); if (e < 0.16 * R + 1) s += w; } if (s > top) { top = s; A = c; B = b; } }
  for (let it = 0; it < 6; it++) {
    const e = hits.map(([t, d]) => Math.abs(d - A - B * t)).sort((x, y) => x - y); sc = Math.max(0.6, 2.5 * e[Math.floor(e.length * 0.5)]); let sw = 0, st = 0, sd = 0, tt = 0, td = 0;
    for (const [t, d, w0] of hits) { const z = (d - A - B * t) / (2 * sc); if (z > 1 || z < -1) continue; const w = w0 * (1 - z * z) ** 2; sw += w; st += w * t; sd += w * d; tt += w * t * t; td += w * t * d; }
    const D = sw * tt - st * st; if (sw < 3 || D < 1e-6) return base; B = (sw * td - st * sd) / D; A = (sd - B * st) / sw;
  }
  const near = hits.filter(([t, d]) => Math.abs(d - A - B * t) < 2 * sc); if (near.length < 0.3 * n) return base;
  const c = nx - B * ux, s = ny - B * uy, m = Math.hypot(c, s), px = a[0] + nx * A, py = a[1] + ny * A;
  return { c: c / m, s: s / m, r: (px * c + py * s) / m };
}
/**
 * Feuille bombée (livre ouvert, courrier plié) : suit chaque bord sur toute sa longueur, courbure comprise.
 * Renvoie { quad, bow } avec les vrais coins et la flèche de chaque côté, ou null si la feuille est plate.
 */
export function follow(src, w, h, quad) {
  const cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4, diag = Math.hypot(quad[0][0] - quad[2][0], quad[0][1] - quad[2][1]), step = Math.max(1, diag / 1400), R = 70, P = 2 * R + 1, N = 90, side = []; let bent = false;
  for (let k = 0; k < 4; k++) {
    const a = quad[k], b = quad[(k + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len; let nx = -uy, ny = ux; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const resp = new Float32Array(N * P), prof = new Float32Array(P + 8), T = (i) => len * (0.012 + 0.976 * i / (N - 1));
    for (let i = 0; i < N; i++) {
      const t = T(i); prof.fill(0);
      for (let d = -R - 4; d <= R + 3; d++) { let s = 0, m = 0; for (let j = -2; j <= 2; j++) { const x = Math.round(a[0] + ux * (t + j * step) + nx * d * step), y = Math.round(a[1] + uy * (t + j * step) + ny * d * step); if (x >= 0 && y >= 0 && x < w && y < h) { s += luma(src, (y * w + x) * 4); m++; } } prof[d + R + 4] = m ? s / m : NaN; }
      for (let d = 0; d < P; d++) { const q = d + 4, v = (prof[q + 1] + prof[q + 2] + prof[q + 3 < P + 8 ? q + 3 : q + 2]) - (prof[q - 1] + prof[q - 2] + prof[q - 3]); resp[i * P + d] = Number.isNaN(v) ? 0 : Math.max(-60, Math.min(60, v / 3)); }
    }
    let pos = 0, neg = 0; for (let i = 0; i < N; i++) { let u = 0, v = 0; for (let d = 0; d < P; d++) { const r = resp[i * P + d]; if (r > u) u = r; if (-r > v) v = -r; } pos += u; neg += v; }
    // Chemin continu le plus contrasté d'un bout à l'autre du côté.
    const sg = pos >= 0.75 * neg ? 1 : -1, cost = new Float32Array(N * P), from = new Int8Array(N * P);
    for (let i = 0; i < N; i++) for (let d = 0; d < P; d++) { let best = 0, f = 0; if (i) { best = -1e9; for (let j = -3; j <= 3; j++) { const e = d + j; if (e < 0 || e >= P) continue; const v = cost[(i - 1) * P + e] - 1.5 * Math.abs(j); if (v > best) { best = v; f = j; } } } cost[i * P + d] = best + Math.max(0, sg * resp[i * P + d]); from[i * P + d] = f; }
    let e = 0; for (let d = 1; d < P; d++) if (cost[(N - 1) * P + d] > cost[(N - 1) * P + e]) e = d;
    const pts = []; for (let i = N - 1; i >= 0; i--) { pts.push([T(i) / len, (e - R) * step, Math.min(1, Math.max(0, sg * resp[i * P + e]) / 14)]); e += from[i * P + e]; }
    // Courbe retenue si elle est bien suivie, franche, et nettement mieux posée sur le bord que la droite.
    const c = smooth(pts, 4, step); let curved = false, peak = 0, on = 0, off = 0, touch = 0;
    if (c) {
      const f0 = c.at(0), f1 = c.at(1); for (let t = 0; t <= 1.001; t += 0.05) peak = Math.max(peak, Math.abs(c.at(t) - f0 - (f1 - f0) * t));
      const read = (i, d) => { const q = Math.round(d / step) + R; let v = 0; for (let j = Math.max(0, q - 1); j <= Math.min(P - 1, q + 1); j++) v = Math.max(v, sg * resp[i * P + j]); return v; };
      for (let i = 0; i < N; i++) { const d = c.at(T(i) / len); on += read(i, d); off += read(i, 0); if (Math.abs(d) < 2.5 * step) touch++; }
      curved = c.part > 0.8 && on / N > 13 && on > 1.2 * off && touch > 0.1 * N && peak > 0.009 * len && peak < 0.075 * len;
    }
    if (curved) bent = true;
    side.push({ a, ux, uy, nx, ny, len, f: curved ? c.at : () => 0, curved });
  }
  if (!bent) return null;
  // Vrais coins : là où deux bords voisins se croisent.
  const at = (s, t) => [s.a[0] + s.ux * t * s.len + s.nx * s.f(t), s.a[1] + s.uy * t * s.len + s.ny * s.f(t)], q = [], ends = side.map(() => [0, 1]);
  for (let k = 0; k < 4; k++) {
    const A = side[(k + 3) % 4], B = side[k]; let u = 1, v = 0;
    for (let i = 0; i < 12; i++) { const p = at(A, u), z = at(B, v), p2 = at(A, u + 0.002), z2 = at(B, v + 0.002), a = (p2[0] - p[0]) / 0.002, b = -(z2[0] - z[0]) / 0.002, c = (p2[1] - p[1]) / 0.002, d = -(z2[1] - z[1]) / 0.002, D = a * d - b * c, ex = z[0] - p[0], ey = z[1] - p[1]; if (Math.abs(D) < 1e-6) return null; u += (ex * d - b * ey) / D; v += (a * ey - c * ex) / D; if (!(u > 0.85 && u < 1.15 && v > -0.15 && v < 0.15)) return null; }
    q.push(at(B, v)); ends[(k + 3) % 4][1] = u; ends[k][0] = v;
  }
  const bow = side.map((s, k) => {
    const a = q[k], b = q[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; let nx = -uy, ny = ux; if (nx * s.nx + ny * s.ny < 0) { nx = -nx; ny = -ny; }
    if (!s.curved) return null; const M = [[1e-6, 0, 0, 0], [0, 1e-6, 0, 0], [0, 0, 1e-6, 0]];
    for (let i = 1; i < 40; i++) { const p = at(s, ends[k][0] + (ends[k][1] - ends[k][0]) * i / 40), u = 2 * ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l - 1, d = (p[0] - a[0]) * nx + (p[1] - a[1]) * ny, z = 1 - u * u, f = [z, z * u, z * u * u]; for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) M[r][c] += f[r] * f[c]; M[r][3] += f[r] * d; } }
    return solve(M);
  });
  return { quad: q, bow };
}
/** Résout un petit système linéaire (matrice augmentée). */
function solve(M) { const n = M.length; for (let i = 0; i < n; i++) { const v = M[i][i] || 1e-12; for (let j = i; j <= n; j++) M[i][j] /= v; for (let k = 0; k < n; k++) if (k !== i) { const m = M[k][i]; for (let j = i; j <= n; j++) M[k][j] -= m * M[i][j]; } } return M.map((r) => r[n]); }
/** Polynôme robuste d = f(t) à travers des points pondérés. */
function smooth(pts, deg, step) {
  const f = (t) => { const u = 2 * t - 1, o = [1]; for (let i = 1; i <= deg; i++) o.push(o[i - 1] * u); return o; }, val = (c, t) => { const u = 2 * t - 1; let v = 0; for (let i = deg; i >= 0; i--) v = v * u + c[i]; return v; };
  let c = null, sc = 1e9, err = 0, part = 0;
  for (let it = 0; it < 9; it++) {
    const M = Array.from({ length: deg + 1 }, (_, i) => { const r = new Array(deg + 2).fill(0); r[i] = i > 1 ? 0.02 : 1e-6; return r; }); let m = 0;
    for (const [t, d, w0] of pts) { const z = c ? (d - val(c, t)) / sc : 0; if (z > 1 || z < -1) continue; const w = (0.05 + w0) * (1 - z * z) ** 2, p = f(t); m++; for (let i = 0; i <= deg; i++) { for (let j = 0; j <= deg; j++) M[i][j] += w * p[i] * p[j]; M[i][deg + 1] += w * p[i] * d; } }
    if (m < deg + 6) return null; c = solve(M);
    const e = pts.map(([t, d]) => Math.abs(d - val(c, t))).sort((a, b) => a - b); err = e[Math.floor(e.length * 0.6)] + 0.3 * step; sc = Math.max(3 * step, 3.2 * err); part = e.filter((v) => v < Math.max(2.5 * step, 2.5 * err)).length / e.length;
  }
  return { at: (t) => val(c, t), err, part };
}

const NORMS = [[Math.SQRT2, 0.05], [85.6 / 53.98, 0.035], [11 / 8.5, 0.022]];
/** Rapport longueur/largeur réel de la feuille (hauteur ÷ largeur), d'après la perspective ; `zoom` : grossissement de l'appareil. */
export function proportion(quad, w, h, zoom = 1) {
  const L = Math.max(w, h), m = quad.map((p) => [(p[0] - w / 2) / L, (p[1] - h / 2) / L, 1]), X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], S = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [m1, m2, m4, m3] = m, k2 = S(X(m1, m4), m3) / S(X(m2, m4), m3), k3 = S(X(m1, m4), m2) / S(X(m3, m4), m2), n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
  const rate = (f) => Math.sqrt(((n3[0] ** 2 + n3[1] ** 2) / (f * f) + n3[2] ** 2) / ((n2[0] ** 2 + n2[1] ** 2) / (f * f) + n2[2] ** 2));
  // Focale lue dans la perspective quand elle est nette, sinon celle d'un téléphone.
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]), usual = 0.74 * zoom, sure = Math.min(Math.abs(n2[2]), Math.abs(n3[2])) > 0.12 && f2 > 0.2 && f2 < 9;
  let r = rate(usual); if (!(r > 0.05 && r < 20)) r = (Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]) + Math.hypot(quad[2][0] - quad[1][0], quad[2][1] - quad[1][1])) / (Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]) + Math.hypot(quad[2][0] - quad[3][0], quad[2][1] - quad[3][1]));
  const tries = sure ? [r, rate(Math.sqrt(f2))] : [r]; let best = null;
  for (const v of tries) { const z = v < 1 ? 1 / v : v; for (const [n, tol] of NORMS) { const e = Math.abs(z / n - 1) / tol; if (e < 1 && (!best || e < best.e)) best = { e, r: v < 1 ? 1 / n : n }; } }
  return best ? best.r : r;
}

/** Coins exacts d'une page repérée : bords droits, ou courbes si la feuille est bombée. */
export function snap(src, w, h, quad) { const flat = refine(src, w, h, quad), c = follow(src, w, h, flat); return c || { quad: flat, bow: null }; }

/** Rentre très légèrement les côtés, pour ne pas garder un filet de table. */
export function inset(quad, part = 0.0014) {
  const d = Math.hypot(quad[0][0] - quad[2][0], quad[0][1] - quad[2][1]) * part, cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
  const l = quad.map((a, k) => { const b = quad[(k + 1) % 4], n = Math.hypot(b[0] - a[0], b[1] - a[1]); let c = -(b[1] - a[1]) / n, s = (b[0] - a[0]) / n; if ((cx - a[0]) * c + (cy - a[1]) * s < 0) { c = -c; s = -s; } return { c, s, r: a[0] * c + a[1] * s + d }; });
  const q = [meet(l[3], l[0]), meet(l[0], l[1]), meet(l[1], l[2]), meet(l[2], l[3])]; return q.every(Boolean) ? q : quad;
}

/** Dimensions de la page redressée : la finesse de la photo, sans dépasser `max` pixels de long. */
export function plan(quad, ratio, max = 3508, least = 0) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), W = Math.max(d(quad[0], quad[1]), d(quad[3], quad[2])), H = Math.max(d(quad[0], quad[3]), d(quad[1], quad[2]));
  let w = Math.max(W, H / ratio), h = w * ratio, k = Math.min(1, max / Math.max(w, h)); if (least && Math.max(w, h) * k < least) k = Math.min(1.8, least / Math.max(w, h));
  return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))];
}

/** Homographie du rectangle W × H vers les quatre coins. */
export function homography(q, W, H) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, D = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / D, k = (dx1 * sy - sx * dy1) / D;
  return [(x1 - x0 + g * x1) / W, (x3 - x0 + k * x3) / H, x0, (y1 - y0 + g * y1) / W, (y3 - y0 + k * y3) / H, y0, g / W, k / H, 1];
}
const PH = 64, CUB = (() => { const t = new Float32Array((PH + 1) * 4), a = -0.6; for (let i = 0; i <= PH; i++) { const f = i / PH, w = (x) => { x = Math.abs(x); return x < 1 ? (a + 2) * x ** 3 - (a + 3) * x * x + 1 : x < 2 ? a * x ** 3 - 5 * a * x * x + 8 * a * x - 4 * a : 0; }; for (let j = 0; j < 4; j++) t[i * 4 + j] = w(f + 1 - j); } return t; })();

/** Redresse la page : image RGBA de W × H pixels (interpolation bicubique, réduction préalable si besoin). */
export function straighten(src, w, h, quad, W, H, bow) {
  // Réduction entière quand la photo est bien plus fine que le résultat demandé.
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), k = Math.floor(Math.min(Math.max(d(quad[0], quad[1]), d(quad[3], quad[2])) / W, Math.max(d(quad[0], quad[3]), d(quad[1], quad[2])) / H) + 0.25);
  if (k >= 2) { const s = halve(src, w, h, k); src = s.data; w = s.w; h = s.h; quad = quad.map((p) => [(p[0] + 0.5) / k - 0.5, (p[1] + 0.5) / k - 0.5]); if (bow) bow = bow.map((b) => b && b.map((v) => v / k)); }
  const m = homography(quad, W, H), out = new Uint8ClampedArray(W * H * 4), N = 8, curve = bow && sides(quad, bow, W, H), wm = w - 1, hm = h - 1;
  const px = new Float32Array(W + N + 1), py = new Float32Array(W + N + 1);
  for (let Y = 0, o = 0; Y < H; Y++) {
    const y = Y + 0.5, a = m[1] * y + m[2], b = m[4] * y + m[5], c = m[7] * y + m[8];
    let u0 = 0, v0 = 0;
    for (let X = 0; X <= W + N - 1; X += N) {
      const x = X + 0.5, z = 1 / (m[6] * x + c); let u = (m[0] * x + a) * z - 0.5, v = (m[3] * x + b) * z - 0.5; if (curve) { const e = curve(x, y); u += e[0]; v += e[1]; }
      if (X) { const p = X - N, du = (u - u0) / N, dv = (v - v0) / N; for (let i = 0; i < N; i++) { px[p + i] = u0 + du * i; py[p + i] = v0 + dv * i; } } u0 = u; v0 = v; px[X] = u; py[X] = v;
    }
    for (let X = 0; X < W; X++, o += 4) {
      const u = px[X], v = py[X], i = Math.floor(u), j = Math.floor(v), fu = (((u - i) * PH + 0.5) | 0) * 4, fv = (((v - j) * PH + 0.5) | 0) * 4;
      let r = 0, g = 0, bl = 0;
      if (i >= 1 && j >= 1 && i < w - 2 && j < h - 2) {
        const w0 = CUB[fu], w1 = CUB[fu + 1], w2 = CUB[fu + 2], w3 = CUB[fu + 3]; let p = ((j - 1) * w + i - 1) * 4; const step = w * 4;
        for (let n = 0; n < 4; n++, p += step) { const q = CUB[fv + n]; r += q * (w0 * src[p] + w1 * src[p + 4] + w2 * src[p + 8] + w3 * src[p + 12]); g += q * (w0 * src[p + 1] + w1 * src[p + 5] + w2 * src[p + 9] + w3 * src[p + 13]); bl += q * (w0 * src[p + 2] + w1 * src[p + 6] + w2 * src[p + 10] + w3 * src[p + 14]); }
      } else { const p = (Math.max(0, Math.min(hm, Math.round(v))) * w + Math.max(0, Math.min(wm, Math.round(u)))) * 4; r = src[p]; g = src[p + 1]; bl = src[p + 2]; }
      out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = 255;
    }
  }
  return out;
}
/** Déplacement à ajouter en chaque point quand les bords de la feuille sont bombés : fondu entre les quatre côtés. */
function sides(q, bow, W, H) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4, T = 65;
  const tab = bow.map((cf, k) => {
    const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); let nx = -dy / l, ny = dx / l; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const v = new Float32Array(T + 1); if (cf) for (let i = 0; i < T; i++) { const u = 2 * i / (T - 1) - 1, z = 1 - u * u; v[i] = z * (cf[0] + cf[1] * u + cf[2] * u * u); } v[T] = v[T - 1]; return { v, nx, ny };
  });
  const at = (s, t) => { const x = Math.max(0, Math.min(1, t)) * (T - 1), i = x | 0; return s.v[i] + (s.v[i + 1] - s.v[i]) * (x - i); }, [t, r, b, l] = tab, e = [0, 0];
  return (x, y) => { const u = x / W, v = y / H, p = at(t, u) * (1 - v), s = at(r, v) * u, n = at(b, 1 - u) * v, m = at(l, 1 - v) * (1 - u); e[0] = p * t.nx + s * r.nx + n * b.nx + m * l.nx; e[1] = p * t.ny + s * r.ny + n * b.ny + m * l.ny; return e; };
}
function halve(src, w, h, k) {
  const W = (w / k) | 0, H = (h / k) | 0, out = new Uint8ClampedArray(W * H * 4), n = 1 / (k * k);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) { let r = 0, g = 0, b = 0; for (let j = 0; j < k; j++) for (let i = 0, p = ((y * k + j) * w + x * k) * 4; i < k; i++, p += 4) { r += src[p]; g += src[p + 1]; b += src[p + 2]; } out[o] = r * n + 0.5; out[o + 1] = g * n + 0.5; out[o + 2] = b * n + 0.5; out[o + 3] = 255; }
  return { data: out, w: W, h: H };
}
/** Quart de tour ×n dans le sens des aiguilles d'une montre. */
export function turn(src, w, h, n) {
  n = ((n % 4) + 4) % 4; if (!n) return { data: src, w, h };
  const a = new Uint32Array(src.buffer, src.byteOffset, w * h), W = n % 2 ? h : w, H = n % 2 ? w : h, b = new Uint32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) b[n === 1 ? x * W + (h - 1 - y) : n === 2 ? (h - 1 - y) * W + (w - 1 - x) : (w - 1 - x) * W + y] = a[i];
  return { data: new Uint8ClampedArray(b.buffer), w: W, h: H };
}
