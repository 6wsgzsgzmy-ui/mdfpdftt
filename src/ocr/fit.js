// Police, graisse et taille d'un texte photographié : on compare la largeur des mots à celle qu'ils auraient dans chaque police de l'app.
import { CHARS, METRICS } from './data/metrics.js';

const AT = new Map(Array.from(CHARS, (c, i) => [c, i * 3])), FACES = Object.entries(METRICS).map(([id, m]) => ({ id, key: id.slice(0, -2), bold: id.endsWith('B'), ...m }));
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
/** Moyenne des trois quarts les plus sûrs : un mot mal découpé ne fausse pas la comparaison. */
const calm = (a) => { const s = a.slice().sort((x, y) => x - y), n = Math.max(1, Math.ceil(0.75 * s.length)); let t = 0; for (let i = 0; i < n; i++) t += s[i] || 0; return t / n; };
export const baseAt = (l, x) => { const [x0, y0, x1, y1] = l.base; return x1 === x0 ? y0 : y0 + (y1 - y0) * (x - x0) / (x1 - x0); };

/** Largeur d'encre d'un mot, en cadratins, ou 0 si une lettre manque aux mesures. */
function span(f, t) {
  let s = 0, a = -1, z = 0; for (const c of t) { const i = AT.get(c); if (i === undefined || !f.w[i]) return 0; if (a < 0) a = i; z = i; s += f.w[i]; }
  return a < 0 ? 0 : (s - f.w[a + 1] - (f.w[z] - f.w[z + 2])) / 1000;
}
/** Épaisseur habituelle des jambages d'une ligne, au dixième de pixel : les gris du bord comptent pour ce qu'ils valent. */
function stems(g, w, h, l) {
  const runs = [], xh = l.xh > 4 ? l.xh : med(l.words.map((o) => o.y1 - o.y0)) * 0.6, max = 0.62 * xh;
  const a = l.words[0], b = l.words[l.words.length - 1]; let sum = 0, n = 0; for (let y = Math.max(0, a.y0); y < Math.min(h, a.y1); y += 2) for (let x = Math.max(0, a.x0); x < Math.min(w, b.x1); x += 3) { sum += g[y * w + x]; n++; } const neg = n && sum / n < 110; // texte clair sur fond sombre
  for (const o of l.words) {
    const y1 = baseAt(l, (o.x0 + o.x1) / 2), from = Math.max(0, Math.round(y1 - 0.75 * xh)), to = Math.min(h - 1, Math.round(y1 - 0.25 * xh)); if (o.c < 60) continue;
    for (let y = from; y <= to; y++) { let ink = 0, low = 255; for (let x = Math.max(0, o.x0 - 2), p = y * w + x, z = Math.min(w - 1, o.x1 + 2); x <= z; x++, p++) { const v = neg ? 255 - g[p] : g[p]; if (v < 215) { ink += 255 - v; if (v < low) low = v; } else if (ink) { if (low < 120) { const k = ink / (255 - low); if (k > 1 && k < max) runs.push(k); } ink = 0; low = 255; } } }
  }
  runs.sort((x, y) => x - y); return runs.length > 24 ? runs[Math.round(runs.length * 0.45)] : 0;
}

/**
 * Titre et petit texte côte à côte : Tesseract n'y voit qu'une ligne, et coupe parfois le titre en deux mots.
 * Un grand blanc et un net écart de taille séparent les morceaux ; chacun retrouve sa ligne de base.
 */
export function part(lines) {
  const f = FACES.find((x) => x.id === 'arimo-R'), em = (o) => { const k = Array.from(o.t).length > 1 ? span(f, o.t) : 0; return k ? (o.x1 - o.x0) / k : 0; }, usual = (ws) => med(ws.map(em).filter((v) => v)) || med(ws.map((o) => o.y1 - o.y0)) * 1.2;
  const lean = med(lines.filter((l) => l.words.length > 4 && l.base[2] > l.base[0]).map((l) => (l.base[3] - l.base[1]) / (l.base[2] - l.base[0]))), out = [], letter = /\p{L}/u;
  /** Recolle deux bouts de mot que rien ne sépare. */
  const heal = (ws, s) => ws.reduce((r, o) => { const p = r[r.length - 1]; if (p && o.x0 - p.x1 < 0.17 * s && letter.test(p.t.slice(-1)) && letter.test(o.t[0])) r[r.length - 1] = { t: p.t + o.t, c: Math.min(p.c, o.c), x0: p.x0, y0: Math.min(p.y0, o.y0), x1: o.x1, y1: Math.max(p.y1, o.y1) }; else r.push(o); return r; }, []);
  for (const l of lines) {
    const sets = [[l.words[0]]]; for (let i = 1; i < l.words.length; i++) { const p = l.words[i - 1], o = l.words[i], s = Math.min(em(p) || 1e9, em(o) || 1e9); if (o.x0 - p.x1 > 1.2 * (s < 1e9 ? s : p.y1 - p.y0)) sets.push([o]); else sets[sets.length - 1].push(o); }
    const parts = [sets[0]]; for (const x of sets.slice(1)) { const p = parts[parts.length - 1], a = usual(p), z = usual(x); if (Math.max(a, z) > 1.4 * Math.min(a, z) && worthy(p) && worthy(x)) parts.push(x); else p.push(...x); }
    if (parts.length < 2) { out.push(l); continue; }
    parts.forEach((ws, i) => {
      const flat = ws.filter((o) => !/[gjpqyçQ,;()[\]{}|/$]/.test(o.t)), x0 = ws[0].x0, x1 = ws[ws.length - 1].x1, y = flat.length ? med(flat.map((o) => o.y1 - lean * (o.x0 + o.x1) / 2)) : baseAt(l, (x0 + x1) / 2) - lean * (x0 + x1) / 2;
      out.push({ b: l.b, p: l.p + i / 10, base: [x0, y + lean * x0, x1, y + lean * x1], xh: 0, words: heal(ws, usual(ws)) });
    });
  }
  return out;
}
/** Un morceau de ligne ne compte que s'il contient un vrai mot : une puce ou un chiffre isolé ne fait pas un titre. */
const worthy = (ws) => ws.some((o) => o.c > 40 && Array.from(o.t).filter((c) => /\p{L}/u.test(c)).length > 2);

/** Donne à chaque ligne sa police `f` (ex. « tinos-B ») et sa taille `s` en pixels, puis allège la fiche. */
export function dress(lines, g, w, h, trace) {
  const data = lines.map((l) => { const ws = l.words.filter((o) => o.c > 70 && Array.from(o.t).length > 2).map((o) => [o.t, o.x1 - o.x0]); return { l, ws, stem: stems(g, w, h, l) }; });
  // Pour chaque police : taille qui explique le mieux la ligne, et écart de chaque mot à cette taille
  for (const d of data) d.fit = FACES.map((f) => { const r = []; for (const [t, W] of d.ws) { const k = span(f, t); if (k) r.push(W / k); } if (!r.length) return null; const em = med(r); return { em, off: r.length > 1 ? r.map((v) => Math.abs(v / em - 1)) : [], x: d.l.xh > 4 ? Math.abs(1 - em * f.x / 1000 / d.l.xh) : 0 }; });
  const score = (list, i) => { const e = [], x = []; for (const d of list) if (d.fit[i]) { e.push(...d.fit[i].off); x.push(d.fit[i].x); } return e.length > 3 ? calm(e) + 0.12 * Math.min(0.12, calm(x)) : 1; };
  let plain = 0, low = 1e9; FACES.forEach((f, i) => { if (f.bold) return; const s = score(data, i); if (s < low) { low = s; plain = i; } });
  if (trace) trace.faces = FACES.map((f, i) => [f.key, +score(data, i).toFixed(4), f.bold]).filter((x) => !x[2]).map((x) => x.slice(0, 2)).sort((x, y) => x[1] - y[1]);
  const F = FACES[plain], heavy = FACES.findIndex((f) => f.key === F.key && f.bold), size = (d, i) => (d.fit[i] ? d.fit[i].em : d.l.xh > 4 ? d.l.xh * 1000 / FACES[i].x : med(d.l.words.map((o) => o.y1 - o.y0)) * 1.15);
  const thin = data.filter((d) => d.stem && d.ws.length > 1).map((d) => d.stem / size(d, plain)).sort((a, b) => a - b), usual = thin.length ? thin[Math.floor(thin.length * 0.4)] : 0;
  const out = data.map((d) => {
    const l = d.l, r = d.stem / size(d, plain), a = d.fit[plain], b = heavy >= 0 && d.fit[heavy], leans = a && b && a.off.length > 1 && calm(b.off) < 0.75 * calm(a.off), bold = heavy >= 0 && d.stem > 0 && (r > 1.3 * usual || (r > 1.12 * usual && leans) || r > 0.14), i = bold ? heavy : plain;
    if (trace) (trace.lines = trace.lines || []).push({ t: l.words.map((o) => o.t).join(' '), r, usual, bold, em: size(d, i), xh: l.xh }); return { l, f: FACES[i], s: size(d, i) };
  });
  // La mesure d'une photo tremble, pas la mise en page d'origine : tailles et marges presque égales sont ramenées à la même valeur
  level(out.map((o) => o.s), (v) => 0.05 * v).forEach((v, i) => { out[i].s = v; });
  for (const o of out) o.w = o.l.words.map((x) => { const [a, b] = sides(o.f, x.t); return [x.t, x.x0 - a * o.s, x.x1 + b * o.s]; });
  const near = (v, i) => 0.17 * out[i].s; level(out.map((o) => o.w[0][1]), near).forEach((v, i) => { out[i].w[0][1] = v; }); level(out.map((o) => o.w[o.w.length - 1][2]), near).forEach((v, i) => { const w = out[i].w[out[i].w.length - 1]; w[2] = Math.max(v, w[1] + 1); });
  const r1 = (v) => Math.round(v * 10) / 10;
  return out.map(({ l, f, s: em, w: ws }) => ({ b: l.b, p: l.p, f: f.id, s: r1(em), y: [r1(baseAt(l, l.words[0].x0)), r1(baseAt(l, l.words[l.words.length - 1].x1))], w: ws.map(([t, a, b]) => [t, r1(a), r1(b)]) }));
}
/** Blanc à gauche de la première lettre et à droite de la dernière, en cadratins. */
function sides(f, t) { const c = Array.from(t), a = AT.get(c[0]), z = AT.get(c[c.length - 1]); return [a === undefined || !f.w[a] ? 0.03 : f.w[a + 1] / 1000, z === undefined || !f.w[z] ? 0.03 : (f.w[z] - f.w[z + 2]) / 1000]; }
/** Valeurs presque égales -> leur médiane. `tol(valeur, i)` : écart admis. */
function level(vals, tol) {
  const out = vals.slice(), ord = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]); let k = 0;
  while (k < ord.length) { let e = k + 1; while (e < ord.length && vals[ord[e]] - vals[ord[k]] <= tol(vals[ord[e]], ord[e])) e++; const m = med(ord.slice(k, e).map((i) => vals[i])); for (let q = k; q < e; q++) out[ord[q]] = m; k = e; }
  return out;
}
