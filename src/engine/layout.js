// Regroupe les glyphes d'une page en lignes puis en paragraphes, comme les perçoit le lecteur.
// Un PDF ne contient ni mots ni paragraphes : seulement des glyphes posés à des coordonnées.
import { apply } from './obj.js';

const med = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const BULLET = /^(?:[\u2022\u2023\u25aa\u25ab\u25a0\u25a1\u25cf\u25cb\u25e6\u2043\u2219\u00b7\uf0b7\u2013\u2014*-]\s|\(?[0-9]{1,3}[.)]\s|\(?[a-zA-Z][.)]\s)/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

function makeRuns(shows) {
  const runs = [];
  for (const sh of shows) {
    if (sh.hidden || !sh.font || !sh.glyphs.length) continue;
    const [a, b, c, d] = sh.lin, l = Math.hypot(a, b);
    if (!l) continue;
    const u = [a / l, b / l], sg = a * d - b * c < 0 ? -1 : 1, n = [-u[1] * sg, u[0] * sg];
    const em = Math.abs(c * n[0] + d * n[1]) * sh.size * sh.font.emScale;
    if (!(em > 0.4) || em > 5000) continue;
    const ang = Math.round((Math.atan2(u[1], u[0]) * 180) / Math.PI);
    const key = ((ang + 360) % 360) + (sg < 0 ? 'm' : '');
    let cur = null;
    for (const g of sh.glyphs) {
      g.s = g.x * u[0] + g.y * u[1];
      g.t = g.x * n[0] + g.y * n[1];
      g.em = em;
      const gap = cur ? g.s - cur.s1 : 0;
      if (!cur || gap > 1.5 * em || gap < -0.8 * em) {
        cur = { show: sh, glyphs: [], s0: g.s, s1: g.s, t: g.t, em, u, n, key };
        runs.push(cur);
      }
      cur.glyphs.push(g);
      cur.s1 = Math.max(cur.s1, g.s + g.adv);
    }
  }
  for (const r of runs) {
    r.text = r.glyphs.map((g) => g.g.uni || '\ufffd').join('');
    r.blank = /^\s*$/.test(r.text);
    // Les blancs de fin ne comptent pas dans l'étendue visible
    let k = r.glyphs.length - 1;
    while (k >= 0 && r.glyphs[k].g.uni === ' ') k--;
    r.v1 = k >= 0 ? r.glyphs[k].s + r.glyphs[k].adv : r.s0;
  }
  return runs;
}

const mcidOf = (sh) => {
  if (!sh.marks) return null;
  for (let i = sh.marks.length - 1; i >= 0; i--) { const p = sh.marks[i].prop; if (p && p.get && p.get('MCID') !== undefined) return p.get('MCID') + ':' + sh.ctx.id; }
  return null;
};

function linesOfRow(row, walls) {
  row.sort((a, b) => a.s0 - b.s0 || b.em - a.em);
  const lines = [];
  for (const r of row) {
    // Faux gras : même texte dessiné plusieurs fois avec un léger décalage
    let dup = null;
    for (let i = lines.length - 1; i >= 0 && !dup; i--) {
      const L = lines[i];
      for (let k = L.runs.length - 1; k >= 0 && k > L.runs.length - 6; k--) {
        const q = L.runs[k];
        if (q.text === r.text && Math.abs(q.s0 - r.s0) < 0.12 * r.em && Math.abs(q.t - r.t) < 0.12 * r.em && Math.abs(q.em - r.em) < 0.05 * r.em) { dup = q; break; }
      }
    }
    if (dup) { (dup.shadows || (dup.shadows = [])).push(r); continue; }
    let best = null;
    for (const L of lines) {
      const last = L.runs[L.runs.length - 1];
      const em = Math.max(last.em, r.em), gap = r.s0 - L.s1;
      if (gap < -0.35 * em) continue;
      let thr = 1.0 * em;
      if (last.show === r.show) thr = 0;
      const ratio = Math.max(last.em, r.em) / Math.min(last.em, r.em);
      if (ratio > 1.6) thr = 0.45 * em;
      const vgap = r.s0 - L.v1;
      if (thr && vgap > 0.45 * em) {
        const m1 = mcidOf(last.show), m2 = mcidOf(r.show);
        if (m1 !== null && m2 !== null && m1 !== m2) thr = 0.3 * em;
        if (walls.some((w) => w.s > L.v1 - 0.5 && w.s < r.s0 + 0.5 && w.t0 < r.t + 0.5 * r.em && w.t1 > r.t)) thr = -1;
      }
      if (gap > thr) continue;
      if (!best || L.s1 > best.s1) best = L;
    }
    if (best) { best.runs.push(r); best.s1 = Math.max(best.s1, r.s1); if (!r.blank) best.v1 = Math.max(best.v1, r.v1); } else lines.push({ runs: [r], s0: r.s0, s1: r.s1, v1: r.v1, t: r.t, u: r.u, n: r.n, key: r.key });
  }
  return lines;
}

const COMB = { '\u00b4': '\u0301', '`': '\u0300', '\u02cb': '\u0300', '\u02c6': '\u0302', '^': '\u0302', '\u00a8': '\u0308', '\u00b8': '\u0327', '\u02dc': '\u0303', '\u02da': '\u030a', '\u02c7': '\u030c' };
/** Accent posé sur une lettre par superposition (anciens PDF LaTeX) : un seul caractère. */
function overlay(p, g, em) {
  if (g.uni2 !== undefined || p.uni2 !== undefined) return null;
  const acc = COMB[p.g.uni] ? p : COMB[g.g.uni] ? g : null;
  if (!acc) return null;
  const let_ = acc === p ? g : p, u = let_.g.uni === '\u0131' ? 'i' : let_.g.uni === '\u0237' ? 'j' : let_.g.uni;
  if (!/^[a-zA-Z]$/.test(u)) return null;
  const c1 = acc.s + acc.adv / 2, c2 = let_.s + let_.adv / 2;
  if (Math.abs(c1 - c2) > 0.3 * em) return null;
  const r = (u + COMB[acc.g.uni]).normalize('NFC');
  return Array.from(r).length === 1 ? { ch: r, base: let_, acc } : null;
}

function finishLine(L) {
  L.runs.sort((a, b) => a.s0 - b.s0);
  const gl = [];
  for (const r of L.runs) for (const g of r.glyphs) gl.push(g);
  gl.sort((x, y) => x.s - y.s); // un exposant peut s'insérer au milieu d'une suite de glyphes
  // Corps dominant, pondéré par le nombre de caractères visibles
  const w = new Map();
  for (const g of gl) if (g.g.uni !== ' ') { const k = Math.round(g.em * 20) / 20; w.set(k, (w.get(k) || 0) + 1); }
  let em = 0, bw = -1; for (const [k, v] of w) if (v > bw || (v === bw && k > em)) { em = k; bw = v; }
  L.em = em || (gl[0] ? gl[0].em : 1);
  const main = L.runs.filter((r) => !r.blank && Math.abs(r.em - L.em) < 0.15 * L.em);
  L.t = main.length ? med(main.map((r) => r.t)) : L.t;
  // Espaces déduits des intervalles
  const gaps = [];
  for (let i = 1; i < gl.length; i++) if (gl[i].g.uni !== ' ' && gl[i - 1].g.uni !== ' ') gaps.push((gl[i].s - gl[i - 1].s - gl[i - 1].adv) / L.em);
  let base = 0;
  if (gaps.length >= 4) { const m = med(gaps); if (m > 0.09 && gaps.filter((g) => g > 0.09).length > 0.75 * gaps.length) base = m; }
  const chars = [];
  for (let i = 0; i < gl.length; i++) {
    const g = gl[i];
    const ov = i + 1 < gl.length ? overlay(g, gl[i + 1], L.em) : null;
    if (i) {
      let p = gl[i - 1]; const pc = chars[chars.length - 1];
      if (pc && pc.extra && pc.g.s + pc.g.adv > p.s + p.adv) p = pc.g;
      const gap = g.s - p.s - p.adv, sw = Math.min(0.17, 0.62 * (p.show.font.spaceWidth || 0.26));
      if (gap > (sw + base) * L.em && p.g.uni !== ' ' && g.g.uni !== ' ') chars.push({ ch: ' ', g: null, after: p, gap });
    }
    if (ov) { chars.push({ ch: ov.ch, g: ov.base, sub: 0, n: 1, extra: [ov.acc] }); i++; continue; }
    const u = g.g.uni;
    if (!u) { chars.push({ ch: '\ufffd', g, sub: 0, n: 1 }); continue; }
    const cps = Array.from(u);
    cps.forEach((ch, k) => chars.push({ ch, g, sub: k, n: cps.length }));
  }
  let a = 0, b = chars.length;
  while (a < b && chars[a].ch === ' ') a++;
  while (b > a && chars[b - 1].ch === ' ') b--;
  L.glyphs = gl;
  L.chars = chars.slice(a, b);
  L.text = L.chars.map((c) => c.ch).join('');
  if (!L.chars.length) return false;
  const f = L.chars[0].g, l = L.chars[L.chars.length - 1].g;
  L.s0 = f.s; L.s1 = Math.max(l.s + l.adv - (l.show.Tc || 0) * Math.hypot(l.show.lin[0], l.show.lin[1]), f.s + 0.2);
  L.shadows = [];
  for (const r of L.runs) for (const q of r.shadows || []) L.shadows.push(q);
  return true;
}

/** Abscisse du texte après une puce ou un numéro de liste, sinon null. */
function markerEnd(L) {
  if (L.mk === undefined) {
    const m = BULLET.exec(L.text);
    const c = m ? L.chars[Array.from(m[0]).length] : null;
    L.mk = c && c.g ? c.g.s : null;
  }
  return L.mk;
}

function firstWordWidth(L) {
  let end = null;
  for (const c of L.chars) { if (c.ch === ' ') break; end = c.g; }
  return end ? end.s + end.adv - L.s0 : 0;
}

const addedTag = (l) => (l.glyphs[0].show.marks || []).find((m) => m.tag === 'MDFtexte') || null;

/** Construit lignes, blocs et unités modifiables. */
export function buildLayout(it, geom) {
  const runs = makeRuns(it.shows);
  const buckets = new Map();
  for (const r of runs) { const k = r.key; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(r); }
  let all = [];
  for (const bucket of buckets.values()) {
    const { u, n } = bucket[0];
    // Filets verticaux (dans le repère du texte) : séparent les colonnes de tableau
    const walls = [], rules = [];
    for (const th of it.thin) {
      const ss = th.pts.map((p) => p[0] * u[0] + p[1] * u[1]), ts = th.pts.map((p) => p[0] * n[0] + p[1] * n[1]);
      const a = Math.min(...ss), b = Math.max(...ss), c = Math.min(...ts), d = Math.max(...ts);
      if (b - a < 4 && d - c > 6) walls.push({ s: (a + b) / 2, t0: c, t1: d });
      else if (d - c < 4 && b - a > 6) rules.push({ t: (c + d) / 2, s0: a, s1: b });
    }
    for (const r of bucket) { if (r.u !== u) { // repère commun au groupe d'angle
      for (const g of r.glyphs) { g.s = g.x * u[0] + g.y * u[1]; g.t = g.x * n[0] + g.y * n[1]; }
      const f = r.glyphs[0], d = f.s - r.s0; r.s0 += d; r.s1 += d; r.v1 += d; r.t = f.t; r.u = u; r.n = n;
    } }
    bucket.sort((a, b) => b.t - a.t);
    let rows = [], cur = null;
    for (const r of bucket) {
      if (cur && Math.abs(cur.t - r.t) <= 0.18 * Math.min(cur.em, r.em)) { cur.runs.push(r); continue; }
      cur = null;
      for (let i = rows.length - 1; i >= 0 && i > rows.length - 6; i--) if (Math.abs(rows[i].t - r.t) <= 0.18 * Math.min(rows[i].em, r.em)) { cur = rows[i]; break; }
      if (cur) cur.runs.push(r); else { cur = { t: r.t, em: r.em, runs: [r] }; rows.push(cur); }
    }
    let lines = [];
    for (const row of rows) { const ls = linesOfRow(row.runs, walls); for (const l of ls) { l.row = row; lines.push(l); } }
    for (const L of lines) L.em = Math.max(...L.runs.map((r) => r.em));

    // Exposants et indices : rattachés à la ligne voisine plus grande, suite par suite
    const byT = lines.slice().sort((a, b) => b.t - a.t);
    for (const S of byT) {
      for (const r of S.runs.slice()) {
        if (r.blank || r.glyphs.length > 12) continue;
        let host = null, bd = 1e9;
        for (const L of byT) {
          if (L === S || L.gone || r.em > 0.84 * L.em) continue;
          const dt = r.t - L.t;
          if (dt > 0.75 * L.em || dt < -0.4 * L.em || Math.abs(dt) < 0.04 * L.em) continue;
          if (r.v1 < L.s0 - 0.3 * L.em || r.s0 > L.s1 + 0.3 * L.em) continue;
          const mid = (r.s0 + r.v1) / 2;
          if (L.runs.some((q) => q.glyphs.some((g) => g.g.uni !== ' ' && mid > g.s + 0.05 * L.em && mid < g.s + g.adv - 0.05 * L.em))) continue;
          const dist = Math.min(Math.abs(r.s0 - L.s1), Math.abs(r.v1 - L.s0));
          if (dist < bd) { bd = dist; host = L; }
        }
        if (!host) continue;
        host.runs.push(r); host.s0 = Math.min(host.s0, r.s0); host.s1 = Math.max(host.s1, r.s1); host.v1 = Math.max(host.v1, r.v1); host.merged = true;
        S.runs.splice(S.runs.indexOf(r), 1);
      }
      if (!S.runs.some((r) => !r.blank)) S.gone = true;
    }
    lines = lines.filter((l) => !l.gone);
    for (const L of lines) {
      if (!L.merged || L.gone) continue;
      for (const M of lines) if (M !== L && !M.gone && M.row === L.row && M.s0 >= L.s1 - 0.7 * L.em && M.s1 > L.s1 && M.s0 - L.s1 < 0.6 * L.em && M.em < 1.6 * L.em) { L.runs.push(...M.runs); L.s1 = Math.max(L.s1, M.s1); L.v1 = Math.max(L.v1, M.v1); M.gone = true; }
    }
    lines = lines.filter((l) => !l.gone && l.runs.some((r) => !r.blank));
    for (const l of lines) l.rules = rules;
    all.push(...lines.filter(finishLine));
  }
  all.forEach((l, i) => { l.id = i; });

  // Blocs : lignes empilées régulièrement
  const blocks = [];
  const groups = new Map();
  for (const l of all) { if (!groups.has(l.key)) groups.set(l.key, []); groups.get(l.key).push(l); }
  for (const ls of groups.values()) {
    ls.sort((a, b) => b.t - a.t || a.s0 - b.s0);
    const pairs = [];
    for (let i = 0; i < ls.length; i++) {
      const B = ls[i];
      for (let j = i - 1; j >= 0; j--) {
        const A = ls[j], d = A.t - B.t, em = Math.max(A.em, B.em);
        if (d > 2.4 * em) { if (d > 80 + 2.4 * em) break; continue; }
        if (d < 0.75 * Math.min(A.em, B.em)) continue;
        const r = A.em / B.em; if (r > 1.16 || r < 0.86) continue;
        const ov = Math.min(A.s1, B.s1) - Math.max(A.s0, B.s0);
        if (ov < 0.3 * Math.min(A.s1 - A.s0, B.s1 - B.s0)) continue;
        const dl = Math.abs(A.s0 - B.s0), dr = Math.abs(A.s1 - B.s1), dc = Math.abs(A.s0 + A.s1 - B.s0 - B.s1) / 2;
        const mk = markerEnd(A), hang = mk !== null && Math.abs(B.s0 - mk) < 0.4 * em;
        const edge = dl < 0.35 * em || dr < 0.35 * em || dc < 0.5 * em;
        const indent = dl < 6 * em && ov > 0.5 * (B.s1 - B.s0);
        if (!edge && !hang && !indent) continue;
        // Un filet entre les deux lignes (bordure de tableau, séparateur) coupe le bloc
        if (A.rules.some((q) => q.t < A.t - 0.36 * A.em && q.t > B.t + 0.8 * B.em && Math.min(q.s1, A.s1, B.s1) - Math.max(q.s0, A.s0, B.s0) > 0)) continue;
        pairs.push({ A, B, d, em, edge, hang });
      }
    }
    pairs.sort((x, y) => x.d / x.em - y.d / y.em);
    for (const { A, B, d, em, edge, hang } of pairs) {
      if (A.next || B.prev) continue;
      if (A.prev && Math.abs(A.prev.t - A.t - d) > 0.22 * em) continue;
      if (B.next && Math.abs(B.t - B.next.t - d) > 0.22 * em) continue;
      if (!edge && !hang && A.prev) continue;
      A.next = B; B.prev = A; A.hang = hang && !edge;
    }
  }
  for (const l of all) if (!l.prev) { const b = { lines: [] }; for (let x = l; x; x = x.next) { x.block = b; b.lines.push(x); } blocks.push(b); }

  // Marges droites des colonnes justifiées, pour reconnaître aussi leurs paragraphes de deux lignes
  const spaceOf = (l) => med(l.chars.map((c, i) => (c.ch === ' ' && i && i + 1 < l.chars.length && l.chars[i + 1].g ? l.chars[i + 1].g.s - (c.g ? c.g.s : c.after.s + c.after.adv) : null)).filter((v) => v !== null));
  const isFull = (l, R, W) => l.s1 > R - 0.7 && l.s1 - l.s0 > Math.max(8 * l.em, 0.6 * W) && (l.text.match(/ /g) || []).length >= 2;
  const units = [];
  for (const b of blocks) {
    const L = b.lines, R = Math.max(...L.map((l) => l.s1)), left = Math.min(...L.map((l) => l.s0)), W = R - left;
    const same = (f) => { let best = 0; for (const l of L) best = Math.max(best, L.filter((x) => Math.abs(f(x) - f(l)) < 0.6).length); return best; };
    const nr = same((l) => l.s1), nl = same((l) => l.s0), nc = same((l) => (l.s0 + l.s1) / 2);
    const full = L.filter((l) => isFull(l, R, W)).length;
    let justified = L.length >= 3 && full >= Math.max(2, Math.floor((L.length - 1) * 0.6)) && nl >= 2;
    if (!justified && L.length === 2 && isFull(L[0], R, W) && L[1].s1 < R + 0.7 && Math.abs(L[0].s0 - L[1].s0) < 3 * L[0].em) {
      // Deux lignes : espaces de la première étirées, ou même marge droite que d'autres lignes pleines
      const a = spaceOf(L[0]), z = spaceOf(L[1]);
      const mates = groups.get(L[0].key).filter((o) => o.block !== b && Math.abs(o.s1 - L[0].s1) < 0.7 && Math.abs(o.s0 - left) < 0.5 * L[0].em && isFull(o, R, W)).length;
      justified = mates >= 2 || (z > 0 && Math.abs(a - z) > 0.035 * L[0].em && L[1].text.includes(' '));
    }
    b.align = L.length < 2 ? null : justified ? 'justify' : nl >= Math.max(nr, nc) ? 'left' : nc > nr ? 'center' : nr >= 2 ? 'right' : 'left';
    if (b.align === 'left' && L.length === 2 && Math.abs(L[0].s0 - L[1].s0) > 0.35 * L[0].em) {
      if (Math.abs(L[0].s0 + L[0].s1 - L[1].s0 - L[1].s1) / 2 < 0.4 * L[0].em) b.align = 'center';
      else if (Math.abs(L[0].s1 - L[1].s1) < 0.3) b.align = 'right';
    }
    // Marge droite réelle de la colonne, vue sur les autres lignes de même bord gauche
    let Rcol = R;
    if (L.length > 1) for (const o of groups.get(L[0].key)) if (Math.abs(o.s0 - left) < 0.5 * L[0].em && o.em > 0.7 * L[0].em && o.em < 1.4 * L[0].em && o.s1 > Rcol) Rcol = o.s1;
    for (let i = 0; i + 1 < L.length; i++) {
      const A = L[i], B = L[i + 1];
      const w = firstWordWidth(B), sp = (A.chars[A.chars.length - 1].g.show.font.spaceWidth || 0.26) * A.em * 0.9;
      const hyph = /[a-zà-ÿ]-$/i.test(A.text) && /^[a-zà-ÿ]/.test(B.text);
      let soft = false;
      const width = A.s1 - A.s0, airy = A.t - B.t > 1.8 * A.em;
      if (airy && A.text.length < 55) soft = false; // cellules de tableau, formulaires
      else if (hyph) soft = true;
      else if (!/ /.test(A.text) && !justified) soft = false; // adresse web, mot isolé
      else if (BULLET.test(B.text)) soft = false;
      else if (b.align !== 'center' && b.align !== 'right' && A.s1 + sp + w <= R + 0.01 * W) soft = false;
      else if (/^[a-zà-ÿœæ(«,;]/.test(B.text) && !/^[a-z][.)]\s/.test(B.text)) soft = true;
      else if (/[,;(«]$|[\wà-ÿ]['\u2019]$/.test(A.text)) soft = true;
      else if (justified && A.s1 > R - 0.7) soft = true;
      else if (b.align !== 'center' && b.align !== 'right' && A.s1 + sp + w <= Rcol) soft = false;
      else if (A.text.length >= 42 && width > 0.8 * W) soft = true;
      // Texte ajouté avec l'app : chaque paragraphe a son propre bloc BT…ET, aucune devinette
      const tag = addedTag(A), mine = tag && addedTag(B) === tag;
      if (mine) soft = A.glyphs[0].show.bt === B.glyphs[0].show.bt;
      A.soft = soft; A.hyph = hyph && soft && !mine;
    }
    let cur = null;
    for (const [i, l] of L.entries()) {
      if (!cur) { cur = { lines: [], block: b }; units.push(cur); }
      cur.lines.push(l); l.unit = cur;
      // Un texte ajouté avec l'app reste d'un seul tenant, retours à la ligne compris
      const tag = addedTag(l);
      if (!l.soft && !(tag && L[i + 1] && addedTag(L[i + 1]) === tag)) cur = null;
    }
  }
  for (const u of units) describe(u, all, geom, units);
  units.forEach((u, i) => { u.id = i; });
  return { units, lines: all, blocks };
}

/** Texte d'une suite de lignes, avec des espaces aux retours automatiques et \n aux retours voulus. */
export function joinLines(lines) {
  let s = '';
  lines.forEach((l, i) => { s += l.text; if (i + 1 < lines.length) s += l.soft ? (l.hyph ? '' : ' ') : '\n'; });
  return s;
}

function dominant(lines) {
  const m = new Map();
  for (const l of lines) for (const c of l.chars) {
    if (!c.g || c.ch === ' ') continue;
    const sh = c.g.show, k = (sh.font ? sh.font.baseName : '') + '|' + Math.round(c.g.em * 10) + '|' + sh.fill.ops + '|' + sh.Tr;
    const e = m.get(k) || { n: 0, g: c.g }; e.n++; m.set(k, e);
  }
  let best = null; for (const e of m.values()) if (!best || e.n > best.n) best = e;
  return { g: best ? best.g : lines[0].glyphs[0], mixed: m.size > 1 };
}

function columnAlign(l, all, geom) {
  let r = 0, c = 0, le = 0, onlyLeft = 0, anyRight = 0;
  const numeric = /\d/.test(l.text) && !/[a-zà-ÿ]{3}/i.test(l.text);
  const w = l.s1 - l.s0, cen = (l.s0 + l.s1) / 2;
  for (const o of all) {
    if (o === l || o.key !== l.key) continue;
    if (Math.abs(o.t - l.t) > 14 * l.em || Math.abs(o.t - l.t) < 0.5 * l.em) continue;
    const dl = Math.abs(o.s0 - l.s0), dr = Math.abs(o.s1 - l.s1), dc = Math.abs((o.s0 + o.s1) / 2 - cen);
    if (dr < 0.8) anyRight++; else if (dl < 0.8) onlyLeft++;
    if (dl < 0.8) le++;
    else if (dr < 0.8 && dl > 0.25 * l.em) r++;
    else if (dc < 0.8 && dl > 0.4 * l.em) c++;
  }
  if (r >= 2 && r > le) return 'right';
  if (numeric && anyRight >= 1 && !onlyLeft) return 'right';
  if (c >= 2 && c > le) return 'center';
  if (l.key === '0' && geom.rot === 0) {
    const pc = (geom.box[0] + geom.box[2]) / 2, pw = geom.box[2] - geom.box[0];
    if (!le && Math.abs(cen - pc) < 1.6 && w < 0.75 * pw && l.s0 > geom.box[0] + 0.14 * pw) return 'center';
  }
  return r === 1 && !le && /\d/.test(l.text) ? 'right' : 'left';
}

export function unitQuad(lines, geom) {
  const { u, n } = lines[0];
  const s0 = Math.min(...lines.map((l) => l.s0)), s1 = Math.max(...lines.map((l) => l.s1));
  const top = Math.max(...lines.map((l) => l.t + 0.82 * l.em)), bot = Math.min(...lines.map((l) => l.t - 0.24 * l.em));
  const P = (s, t) => apply(geom.toView, s * u[0] + t * n[0], s * u[1] + t * n[1]);
  return [P(s0, top), P(s1, top), P(s1, bot), P(s0, bot)];
}

function describe(u, all, geom) {
  const L = u.lines;
  const { g, mixed } = dominant(L);
  const sh = g.show;
  u.text = joinLines(L);
  u.style = { font: sh.font, em: g.em, fill: sh.fill, bold: sh.font.bold || L[0].shadows.length > 0, italic: sh.font.italic, Tr: sh.Tr, mixed };
  u.align = L.length > 1 ? (u.block.align || 'left') : u.block.lines.length >= 3 && (u.block.align === 'right' || u.block.align === 'center') ? u.block.align : columnAlign(L[0], all, geom);
  u.quad = unitQuad(L, geom);
  u.rtl = RTL.test(u.text);
  u.unknown = (u.text.match(/\ufffd/g) || []).length;
  u.invisible = sh.Tr === 3 || sh.Tr === 7;
}
