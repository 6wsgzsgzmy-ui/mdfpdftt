// Repérage de la page dans une photo : on efface le texte, on cherche les droites des contours,
// puis le quadrilatère dont les quatre côtés sont vraiment des bords de feuille.

/** Réduit une image RGBA (moyenne des pixels) pour que son grand côté ne dépasse pas `max`. */
export function shrink(src, w, h, max) {
  const k = Math.max(1, Math.max(w, h) / max), W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k));
  if (W === w && H === h) return { data: src, w, h, k: 1 };
  const out = new Uint8ClampedArray(W * H * 4), sum = new Float64Array(W * 3), cnt = new Uint32Array(W), xi = new Uint16Array(w);
  for (let x = 0; x < w; x++) xi[x] = Math.min(W - 1, (x * W / w) | 0) * 3;
  let y = 0;
  for (let Y = 0; Y < H; Y++) {
    const end = Y === H - 1 ? h : Math.max(y + 1, Math.round((Y + 1) * h / H)); sum.fill(0); cnt.fill(0);
    // Une ligne sur deux suffit quand la réduction est forte.
    const step = k > 5 ? 2 : 1;
    for (; y < end; y += step) for (let x = 0, p = y * w * 4; x < w; x += step, p += 4 * step) { const q = xi[x]; sum[q] += src[p]; sum[q + 1] += src[p + 1]; sum[q + 2] += src[p + 2]; cnt[q / 3]++; }
    y = end;
    for (let X = 0, p = Y * W * 4; X < W; X++, p += 4) { const n = cnt[X] || 1; out[p] = sum[X * 3] / n; out[p + 1] = sum[X * 3 + 1] / n; out[p + 2] = sum[X * 3 + 2] / n; out[p + 3] = 255; }
  }
  return { data: out, w: W, h: H, k: w / W };
}

/** Maximum (ou minimum) glissant sur une fenêtre de 2r+1, en temps constant par pixel. */
function slide(src, dst, n, stride, lines, jump, r, min) {
  const k = 2 * r + 1, m = n + 2 * r, a = new Uint8Array(m + k), f = new Uint8Array(m + k), b = new Uint8Array(m + k), flip = min ? 255 : 0;
  for (let l = 0; l < lines; l++) {
    const o = l * jump;
    for (let i = 0; i < m; i++) { const j = i < r ? 0 : i >= n + r ? n - 1 : i - r; a[i] = src[o + j * stride] ^ flip; }
    for (let i = 0; i < m; i++) f[i] = i % k === 0 || a[i] > f[i - 1] ? a[i] : f[i - 1];
    for (let i = m - 1; i >= 0; i--) b[i] = i === m - 1 || i % k === k - 1 || a[i] > b[i + 1] ? a[i] : b[i + 1];
    for (let i = 0; i < n; i++) { const u = b[i], v = f[i + 2 * r]; dst[o + i * stride] = (u > v ? u : v) ^ flip; }
  }
}
/** Fermeture : les traits sombres plus fins que 2r disparaissent dans le papier qui les entoure. */
export function closing(src, w, h, r) {
  const t = new Uint8Array(w * h), u = new Uint8Array(w * h);
  slide(src, t, w, 1, h, w, r, false); slide(t, u, h, w, w, 1, r, false); slide(u, t, w, 1, h, w, r, true); slide(t, u, h, w, w, 1, r, true);
  return u;
}
/** Lissage 1-2-1 dans les deux sens. */
export function soften(src, w, h) {
  const t = new Float32Array(w * h), u = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) t[i] = (src[x ? i - 1 : i] + 2 * src[i] + src[x < w - 1 ? i + 1 : i]) / 4;
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) u[i] = (t[y ? i - w : i] + 2 * t[i] + t[y < h - 1 ? i + w : i]) / 4;
  return u;
}

/** Clarté et deux couleurs opposées, texte effacé et bruit lissé. */
function channels(rgba, w, h, r) {
  const n = w * h, p = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)];
  for (let i = 0, j = 0; i < n; i++, j += 4) { p[0][i] = rgba[j]; p[1][i] = rgba[j + 1]; p[2][i] = rgba[j + 2]; }
  const [R, G, B] = r ? p.map((c) => closing(c, w, h, r)) : p, L = new Float32Array(n), A = new Float32Array(n), C = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i]; A[i] = 0.8 * (R[i] - G[i]); C[i] = 0.8 * ((R[i] + G[i]) / 2 - B[i]); }
  return [soften(L, w, h), soften(A, w, h), soften(C, w, h)];
}

/** Points de contour amincis : position, direction, force. */
function edges(ch, w, h) {
  const n = w * h, M = new Float32Array(n), GX = new Float32Array(n), GY = new Float32Array(n);
  for (const c of ch) for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    const a = c[i - w - 1], b = c[i - w], d = c[i - w + 1], e = c[i - 1], f = c[i + 1], g = c[i + w - 1], k = c[i + w], l = c[i + w + 1];
    const gx = (3 * (d - a) + 10 * (f - e) + 3 * (l - g)) / 32, gy = (3 * (g - a) + 10 * (k - b) + 3 * (l - d)) / 32, m = Math.sqrt(gx * gx + gy * gy);
    if (m > M[i]) { M[i] = m; GX[i] = gx; GY[i] = gy; }
  }
  // Le seuil suit le grain de chaque zone : un bord discret compte sur une table unie, pas sur du bois veiné.
  const g = 24, gw = Math.ceil(w / g), gh = Math.ceil(h / g), grain = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    const hist = new Uint16Array(256); let seen = 0;
    for (let y = by * g; y < Math.min(h, by * g + g); y++) for (let x = bx * g, i = y * w + x; x < Math.min(w, bx * g + g); x++, i++) { hist[Math.min(255, (M[i] * 12) | 0)]++; seen++; }
    let k = 0; for (let c = 0; k < 255; k++) { c += hist[k]; if (c >= seen * 0.5) break; } grain[by * gw + bx] = (k + 0.5) / 12;
  }
  const noise = (x, y) => { const u = Math.max(0, Math.min(gw - 1.001, x / g - 0.5)), v = Math.max(0, Math.min(gh - 1.001, y / g - 0.5)), i = u | 0, j = v | 0, a = u - i, b = v - j, G = (p, q) => grain[Math.min(gh - 1, q) * gw + Math.min(gw - 1, p)]; return (G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b; };
  const xs = [], ys = [], as = [], ms = [], ws = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    const m = M[i]; if (m < 0.7) continue;
    const gx = GX[i], gy = GY[i], ax = Math.abs(gx), ay = Math.abs(gy); let p, q;
    if (ax > ay) { const t = gy / gx, s = t >= 0 ? w : -w, f = Math.abs(t); p = M[i + 1] * (1 - f) + M[i + 1 + s] * f; q = M[i - 1] * (1 - f) + M[i - 1 - s] * f; }
    else { const t = gx / gy, s = t >= 0 ? 1 : -1, f = Math.abs(t); p = M[i + w] * (1 - f) + M[i + w + s] * f; q = M[i - w] * (1 - f) + M[i - w - s] * f; }
    if (m < p || m <= q) continue;
    const s = Math.min(6, 0.35 + noise(x, y)), z = m / s; if (z < 1.8) continue;
    // Position plus fine que le pixel, le long du gradient.
    const den = p + q - 2 * m, off = den < 0 ? Math.max(-0.5, Math.min(0.5, (q - p) / (2 * den))) : 0, L = Math.max(ax, ay) || 1;
    xs.push(x + off * gx / L); ys.push(y + off * gy / L); as.push(Math.atan2(gy, gx)); ms.push(m); ws.push(Math.min(1, z * z / (z * z + 14)));
  }
  return { n: xs.length, x: Float32Array.from(xs), y: Float32Array.from(ys), a: Float32Array.from(as), m: Float32Array.from(ms), w: Float32Array.from(ws) };
}

const NT = 120, STEP = Math.PI / NT;
/** Droites les mieux soutenues par les contours : { c, s, r } avec x·c + y·s = r. */
function lines(E, w, h, want) {
  const cx = w / 2, cy = h / 2, D = Math.hypot(w, h) / 2, rs = 1.5, NR = 2 * Math.ceil(D / rs) + 3, acc = new Float32Array(NT * NR), cos = new Float32Array(NT), sin = new Float32Array(NT);
  for (let t = 0; t < NT; t++) { cos[t] = Math.cos(t * STEP); sin[t] = Math.sin(t * STEP); }
  const W = E.w;
  for (let i = 0; i < E.n; i++) {
    let a = E.a[i]; if (a < 0) a += Math.PI; const t0 = Math.round(a / STEP), x = E.x[i] - cx, y = E.y[i] - cy;
    for (let d = -2; d <= 2; d++) { const t = (t0 + d + NT) % NT, r = (x * cos[t] + y * sin[t]) / rs + NR / 2, k = Math.floor(r), f = r - k, v = W[i] * (d === 0 ? 1 : d * d === 1 ? 0.8 : 0.4); acc[t * NR + k] += v * (1 - f); acc[t * NR + k + 1] += v * f; }
  }
  const at = (t, r) => { if (t < 0) { t += NT; r = NR - r; } else if (t >= NT) { t -= NT; r = NR - r; } return r >= 0 && r < NR ? acc[t * NR + Math.round(r)] : 0; };
  const peaks = [];
  for (let t = 0; t < NT; t++) for (let r = 2; r < NR - 2; r++) {
    const v = acc[t * NR + r]; if (v < 0.06 * Math.min(w, h)) continue;
    let top = true; for (let dt = -3; dt <= 3 && top; dt++) for (let dr = -3; dr <= 3; dr++) { const u = at(t + dt, r + dr); if (u > v || (u === v && (dt > 0 || (dt === 0 && dr > 0)))) { top = false; break; } }
    if (top) peaks.push([v, t, r]);
  }
  peaks.sort((a, b) => b[0] - a[0]);
  const out = [];
  for (const [, t, r] of peaks.slice(0, want * 2)) {
    const l = fit(E, cos[t], sin[t], (r - NR / 2) * rs + cx * cos[t] + cy * sin[t]);
    if (known(out, l)) continue;
    out.push(support(E, l, w, h)); if (out.length >= want) break;
  }
  return out;
}
const known = (L, l) => L.some((o) => { const k = o.c * l.c + o.s * l.s; return Math.abs(k) > 0.9985 && Math.abs(o.r - (k > 0 ? l.r : -l.r)) < 2.5; });
/** Droite ajustée sur les points qui la portent (tous, ou seulement ceux de `only`). */
function fit(E, c, s, r, only) {
  const N = only ? only.length : E.n;
  for (const [tol, ang] of [[3, 0.2], [1.8, 0.14]]) {
    const an = Math.atan2(s, c); let sw = 0, sx = 0, sy = 0, xx = 0, xy = 0, yy = 0;
    for (let k = 0; k < N; k++) {
      const i = only ? only[k] : k, x = E.x[i], y = E.y[i], d = x * c + y * s - r; if (d > tol || d < -tol) continue;
      let da = Math.abs(E.a[i] - an) % Math.PI; if (da > Math.PI / 2) da = Math.PI - da; if (da > ang) continue;
      const v = E.w[i]; sw += v; sx += v * x; sy += v * y; xx += v * x * x; xy += v * x * y; yy += v * y * y;
    }
    if (sw < 3) break;
    const mx = sx / sw, my = sy / sw, a = xx / sw - mx * mx, b = xy / sw - mx * my, d = yy / sw - my * my, th = 0.5 * Math.atan2(2 * b, a - d) + Math.PI / 2;
    let nc = Math.cos(th), ns = Math.sin(th); if (nc * c + ns * s < 0) { nc = -nc; ns = -ns; } c = nc; s = ns; r = mx * c + my * s;
  }
  return { c, s, r };
}
/** Soutien le long d'une droite, en sommes cumulées : le côté d'un quadrilatère se note en deux lectures. */
function support(E, o, w, h) {
  const L = Math.ceil(Math.hypot(w, h)) + 4, v = new Float32Array(2 * L + 1), an = Math.atan2(o.s, o.c);
  for (let i = 0; i < E.n; i++) {
    const d = E.x[i] * o.c + E.y[i] * o.s - o.r; if (d > 2 || d < -2) continue;
    let da = Math.abs(E.a[i] - an) % Math.PI; if (da > Math.PI / 2) da = Math.PI - da; if (da > 0.24) continue;
    const t = Math.round(-E.x[i] * o.s + E.y[i] * o.c) + L, k = Math.min(1, 0.25 + 0.9 * E.w[i]);
    for (let j = -2; j <= 2; j++) { const z = j === 2 || j === -2 ? k * 0.6 : k; if (t + j >= 0 && t + j <= 2 * L && v[t + j] < z) v[t + j] = z; }
  }
  const S = new Float32Array(2 * L + 2); for (let i = 0; i <= 2 * L; i++) S[i + 1] = S[i] + v[i];
  // Plus longue portion continue ; une droite qui traverse toute l'image est rarement un bord de feuille.
  let run = 0, from = -1, last = -99, A = 0, B = 0;
  for (let i = 0; i <= 2 * L; i++) if (v[i] > 0.3) { if (i - last > 7) from = i; last = i; if (i - from > run) { run = i - from; A = from - L; B = i - L; } }
  const edge = (t) => { const x = o.r * o.c - t * o.s, y = o.r * o.s + t * o.c, m = 0.015 * L; return x < m || y < m || x > w - 1 - m || y > h - 1 - m; }, ends = run ? edge(A) + edge(B) : 0;
  o.run = run ? (S[B + L + 1] - S[A + L]) * (ends === 2 ? 0.3 : ends ? 0.75 : 1) : 0;
  o.sum = (a, b) => { if (a > b) { const t = a; a = b; b = t; } a = Math.max(0, Math.min(2 * L + 1, a + L)); b = Math.max(0, Math.min(2 * L + 1, b + L)); const i = a | 0, j = b | 0; return (j <= 2 * L ? S[j] + (S[j + 1] - S[j]) * (b - j) : S[j]) - (S[i] + (i <= 2 * L ? (S[i + 1] - S[i]) * (a - i) : 0)); };
  return o;
}
/** Côtés en travers d'une bande : un petit côté se perd dans toute l'image, pas entre deux longs bords déjà trouvés. */
function across(E, p, w, h) {
  const { a, b } = p, k = a.c * b.c + a.s * b.s > 0 ? 1 : -1, an = Math.atan2(p.c, -p.s), NA = 37, rs = 2, D = Math.hypot(w, h) / 2, NR = 2 * Math.ceil(D / rs) + 3, acc = new Float32Array(NA * NR), only = [], cs = [];
  for (let i = 0; i < NA; i++) cs.push([Math.cos(an + (i - 18) * 0.035), Math.sin(an + (i - 18) * 0.035)]);
  for (let i = 0; i < E.n; i++) {
    const x = E.x[i], y = E.y[i], da = x * a.c + y * a.s - a.r, db = k * (x * b.c + y * b.s - b.r); if (da * db > 0 || Math.abs(da) < 2 || Math.abs(db) < 2) continue;
    let t = (E.a[i] - an) % Math.PI; if (t > Math.PI / 2) t -= Math.PI; else if (t < -Math.PI / 2) t += Math.PI; const m = Math.round(t / 0.035) + 18; if (m < 0 || m >= NA) continue;
    only.push(i);
    for (let d = -2; d <= 2; d++) { const u = m + d; if (u < 0 || u >= NA) continue; const r = ((x - w / 2) * cs[u][0] + (y - h / 2) * cs[u][1]) / rs + NR / 2, q = Math.floor(r), f = r - q, v = E.w[i] * (d === 0 ? 1 : d * d === 1 ? 0.8 : 0.4); acc[u * NR + q] += v * (1 - f); acc[u * NR + q + 1] += v * f; }
  }
  const out = [];
  for (let n = 0; n < 6; n++) {
    let best = 0, at = -1; for (let i = 0; i < acc.length; i++) if (acc[i] > best) { best = acc[i]; at = i; }
    if (at < 0 || best < 4) break;
    const u = (at / NR) | 0, q = at % NR, [c, s] = cs[u], l = fit(E, c, s, (q - NR / 2) * rs + (w * c + h * s) / 2, only); if (!known(out, l)) out.push(support(E, l, w, h));
    // Efface ce sommet et ses voisins : ce sont les mêmes points.
    for (let i = Math.max(0, u - 6); i <= Math.min(NA - 1, u + 6); i++) for (let j = Math.max(0, q - 4 - Math.abs(i - u)); j <= Math.min(NR - 1, q + 4 + Math.abs(i - u)); j++) acc[i * NR + j] = 0;
  }
  return out;
}

const cross = (a, b) => { const d = a.c * b.s - a.s * b.c; return Math.abs(d) < 1e-6 ? null : [(a.r * b.s - b.r * a.s) / d, (a.c * b.r - b.c * a.r) / d]; };
const area = (q) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
/** Coins dans l'ordre haut-gauche, haut-droite, bas-droite, bas-gauche. */
export function order(q) {
  let p = area(q) < 0 ? [q[0], q[3], q[2], q[1]] : q.slice(), best = 0;
  for (let i = 1; i < 4; i++) if (p[i][0] + p[i][1] < p[best][0] + p[best][1]) best = i;
  // Pour une page très penchée, le premier côté doit rester le plus proche de l'horizontale.
  const turn = (k) => { const a = p[k % 4], b = p[(k + 1) % 4], c = p[(k + 2) % 4], d = p[(k + 3) % 4]; return (b[0] - a[0]) + (c[0] - d[0]) - Math.abs((b[1] - a[1]) + (c[1] - d[1])); };
  for (let k = 0; k < 4; k++) if (turn(k) > turn(best) + 1e-6) best = k;
  return [p[best % 4], p[(best + 1) % 4], p[(best + 2) % 4], p[(best + 3) % 4]];
}

/**
 * Cherche la page dans une petite image RGBA (grand côté conseillé : 320 à 480 pixels).
 * Renvoie { quad, score } (coins dans l'ordre, coordonnées de l'image) ou null.
 */
export function findPage(rgba, w, h, trace) {
  const a = search(rgba, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.011)), trace); if (a && a.score > 0.42) return a;
  // Feuille blanche sur table blanche : il ne reste qu'un filet d'ombre au bord, que l'effacement du texte emporte aussi.
  const b = search(rgba, w, h, 0, trace);
  return b && b.score > 0.3 && (!a || b.score > a.score * 1.1 || (b.area > 1.4 * a.area && b.score > 0.8 * a.score)) ? b : a;
}
function search(rgba, w, h, r, trace) {
  const min = Math.min(w, h), diag = Math.hypot(w, h), ch = channels(rgba, w, h, r), E = edges(ch, w, h);
  if (E.n < 40) return null;
  const L = lines(E, w, h, 30), N = L.length, P = [];
  // Paires de côtés opposés : à peu près parallèles, assez écartées.
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const a = L[i], b = L[j], k = a.c * b.c + a.s * b.s; if (Math.abs(k) < 0.78) continue;
    const s = k > 0 ? 1 : -1, mc = a.c + s * b.c, ms = a.s + s * b.s, ml = Math.hypot(mc, ms), da = a.r - (a.c * w + a.s * h) / 2, db = s * (b.r - (b.c * w + b.s * h) / 2); if (Math.abs(da - db) < 0.13 * min) continue;
    P.push({ a, b, c: mc / ml, s: ms / ml });
  }
  const cand = [], pad = 0.06 * min, ext = 0.07 * diag, gap = 0.012 * diag, minA = 0.05 * w * h;
  const weigh = (p, qa, qb) => {
    const c = [cross(p.a, qa), cross(qa, p.b), cross(p.b, qb), cross(qb, p.a)]; if (c.some((z) => !z || z[0] < -pad || z[1] < -pad || z[0] > w + pad || z[1] > h + pad)) return;
    const A = Math.abs(area(c)); if (A < minA) return;
    const side = [qa, p.b, qb, p.a]; let tot = 0, sup = 0, low = 1, over = 0;
    for (let k = 0; k < 4; k++) {
      const l = side[k], u = c[k], v = c[(k + 1) % 4], t1 = -u[0] * l.s + u[1] * l.c, t2 = -v[0] * l.s + v[1] * l.c, len = Math.abs(t2 - t1); if (len < 0.1 * min) return;
      const s = l.sum(t1, t2) / len; tot += len; sup += s * len; if (s < low) low = s;
      const g = Math.sign(t2 - t1); over += Math.min(1, l.sum(t2 + g * gap, t2 + g * ext) / (ext - gap)) + Math.min(1, l.sum(t1 - g * gap, t1 - g * ext) / (ext - gap));
    }
    if (low < 0.12) return;
    // Angles plausibles pour une feuille vue de biais.
    let bend = 0; for (let k = 0; k < 4; k++) { const a = c[(k + 3) % 4], b = c[k], d = c[(k + 1) % 4], ux = a[0] - b[0], uy = a[1] - b[1], vx = d[0] - b[0], vy = d[1] - b[1]; bend = Math.max(bend, Math.abs((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)))); }
    if (bend > 0.66) return;
    // Un bord qui se prolonge au-delà du coin n'est pas celui d'une feuille.
    cand.push({ c, d: [sup / tot, low, over / 8, bend, A / (w * h)], s: (sup / tot) * (0.45 + 0.55 * low) * Math.max(0.25, 1 - 1.25 * over / 8) * (1 - 0.25 * bend) * Math.pow(A / (w * h), 0.22) });
  };
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const p = P[i], q = P[j]; if (Math.abs(p.c * q.c + p.s * q.s) <= 0.64) weigh(p, q.a, q.b); }
  // Les meilleures paires de longs bords cherchent elles-mêmes leurs deux petits côtés.
  P.sort((p, q) => Math.min(q.a.run, q.b.run) - Math.min(p.a.run, p.b.run));
  for (const p of P.slice(0, 12)) { const t = across(E, p, w, h); for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (Math.abs(t[i].c * t[j].c + t[i].s * t[j].s) > 0.78) weigh(p, t[i], t[j]); }
  cand.sort((a, b) => b.s - a.s);
  // Les droites voisines donnent dix fois le même quadrilatère : on n'en garde qu'un de chaque.
  const top = []; for (const o of cand) { if (top.length >= 40) break; if (!top.some((q) => o.c.every((p) => q.c.some((z) => Math.abs(p[0] - z[0]) + Math.abs(p[1] - z[1]) < 3)))) top.push(o); }
  let best = null;
  for (const o of top) { const j = judge(ch, w, h, o.c); o.t = o.s * j.k; o.j = j; if (!best || o.t > best.t) best = o; }
  // Bandeau de titre ou image pleine largeur : la feuille continue au-delà de cette limite, sur les mêmes bords.
  for (let again = best ? 4 : 0; again--;) {
    const o = top.filter((o) => o !== best && o.t > 0.78 * best.t && o.d[0] > 0.8 * best.d[0] && o.d[1] > 0.45 && o.d[2] < best.d[2] - 0.085 && o.d[4] > 1.03 * best.d[4] && Math.min(...o.j.per) > 0.5 && wraps(o.c, best.c)).sort((a, b) => b.t - a.t)[0];
    if (!o) break; best = o;
  }
  if (trace) { trace.cand = cand; trace.lines = L; trace.edges = E.n; }
  if (!best || best.t < 0.12) return null;
  return { quad: order(best.c), score: best.t, area: Math.abs(area(best.c)) / (w * h), contrast: best.j.contrast, cand: cand.length };
}

/** Vrai si `big` prolonge `small` d'un seul côté : deux coins communs, les deux autres plus loin sur les mêmes bords. */
function wraps(big, small) {
  const near = small.map((p) => big.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 4)); if (near.filter(Boolean).length !== 2) return false;
  const sg = Math.sign(area(big));
  return small.every((p, i) => near[i] || big.some((a, k) => { const b = big[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l < 3.5; })) && small.every((p) => big.every((a, k) => { const b = big[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return sg * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l > -4; }));
}

/** Les bords d'une feuille séparent deux matières : même papier dedans, autre chose dehors. */
function judge(ch, w, h, c) {
  const [L, A, B] = ch, inn = [], per = [], cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, cy = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
  const read = (x, y) => { const i = Math.round(y) * w + Math.round(x); return [L[i], A[i], B[i]]; };
  let good = 0, all = 0, bright = 0, cont = 0;
  for (let k = 0; k < 4; k++) {
    const a = c[k], b = c[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy); let nx = -dy / len, ny = dx / len; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
    let ok = 0, n = 0;
    for (let i = 0; i < 20; i++) {
      const t = 0.05 + 0.9 * i / 19, x = a[0] + t * dx, y = a[1] + t * dy; let I = null, O = null;
      for (const d of [3, 5]) { const X = x + nx * d, Y = y + ny * d, U = x - nx * d, V = y - ny * d; if (X >= 0 && Y >= 0 && X <= w - 1 && Y <= h - 1) { const v = read(X, Y); I = I ? I.map((z, q) => (z + v[q]) / 2) : v; } if (U >= 0 && V >= 0 && U <= w - 1 && V <= h - 1) { const v = read(U, V); O = O ? O.map((z, q) => (z + v[q]) / 2) : v; } }
      if (!I) continue; inn.push(I); if (!O) { n += 0.5; continue; }
      n++; const dl = I[0] - O[0], z = [-1, 0, 1].map((d) => read(Math.max(0, Math.min(w - 1, x + nx * d)), Math.max(0, Math.min(h - 1, y + ny * d)))[0]), fine = 2 * (Math.min(I[0], O[0]) - Math.min(...z));
      const dist = Math.max(fine, Math.sqrt(dl * dl + (I[1] - O[1]) ** 2 + (I[2] - O[2]) ** 2)); cont += dist; if (dist > 3.5) ok += Math.min(1, 0.5 + dist / 30); if (dl > 0) bright++; all++;
    }
    per.push(n ? ok / n : 0); good += n ? ok / n : 0;
  }
  if (!inn.length || !all) return { k: 0, contrast: 0 };
  // Teinte et clarté du papier le long du bord : proches d'un côté à l'autre (l'éclairage, lui, varie doucement).
  const med = (i) => { const v = inn.map((z) => z[i]).sort((a, b) => a - b); return v[v.length >> 1]; }, m = [med(0), med(1), med(2)];
  let same = 0; for (const v of inn) { const f = m[0] / Math.max(1, v[0]), dc = Math.hypot(v[1] * Math.min(2, f) - m[1], v[2] * Math.min(2, f) - m[2]); if (dc < 16 && f < 1.9 && f > 0.6) same++; }
  const low = Math.min(...per), b = bright / all;
  return { k: (0.25 + 0.5 * good / 4 + 0.25 * low) * (0.62 + 0.38 * same / inn.length) * (0.75 + 0.25 * b), contrast: cont / all, per, same: same / inn.length, b };
}
