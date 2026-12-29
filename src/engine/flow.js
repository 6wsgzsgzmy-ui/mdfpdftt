// Un bloc de texte change de hauteur : que faut-il décaler ?
// Géométrie pure, le long de l'axe vertical du texte : chaque élément est { a, b, top, bot, text, simple, foot },
// t croissant vers le haut. `simple` : filet ou rectangle, que l'on peut étirer sans le déformer ; `foot` : numéro de page.

/** Rangées rigides : ce qui se chevauche en hauteur bouge ensemble (cellules d'un tableau, puce et texte…). */
function rowsOf(list) {
  const rows = [];
  for (const x of list.slice().sort((p, q) => q.top - p.top)) {
    const r = rows[rows.length - 1];
    if (r && x.top > r.bot + 0.3) { r.items.push(x); r.bot = Math.min(r.bot, x.bot); } else rows.push({ items: [x], top: x.top, bot: x.bot });
  }
  return rows;
}
const over = (x, a, b) => Math.min(x.b, b) - Math.max(x.a, a) > Math.min(1, 0.45 * (x.b - x.a));

/* Ce qui a été décalé, par paliers : [[décalage, profondeur sous le bloc jusqu'où il s'applique (0 : sans limite)], …] */
const level = (S, d) => { for (const [g, h] of S) if (!h || d <= h + 1) return g; return 0; };
const clean = (S) => { const i = S.findIndex((x) => x[0] < 0.4); return i < 0 ? S : S.slice(0, i); };
/** Paliers après un nouvel ajout : A avant, B ajoutés, `grown` hauteur gagnée par le bloc. */
export function addSteps(A, B, grown) {
  const cuts = [...A, ...B].map((x) => x[1] || Infinity).sort((p, q) => p - q).filter((d, i, l) => !i || d - l[i - 1] > 2);
  return clean(cuts.map((d) => [level(A, d - 0.5) + level(B, d - 0.5), d === Infinity ? 0 : d + level(B, d - 0.5) - grown]));
}
/** Paliers après une reprise de `back`, le bas du bloc étant remonté de `up`. */
export const dropSteps = (S, back, up) => clean(S.map(([g, h]) => [g - Math.min(g, back), h ? h + up - Math.min(g, back) : 0]));

/**
 * E : bloc avant modification { a, b, bot } ; grow : hauteur ajoutée, ou reprise si elle est négative ; page : { a, b, top, bot } ; em : corps.
 * Renvoie null si la place manque, sinon { moves: [[élément, décalage]], stretch: [[élément, allongement]], how } où how décrit ce qui
 * a bougé, pour pouvoir le reprendre plus tard : { K: 0 colonne, 1 colonne et tout ce qui suit, 2 rangée de tableau ; L, R: bords
 * de la colonne ; S: paliers }.
 */
export function planShift(items, E, grow, page, em, how) {
  if (grow < 0) return tryShift(items, E, grow, page, em, { large: Infinity, keep: 0, pin: true, back: how });
  // D'abord en gardant les espacements (seul un très grand blanc absorbe), puis en resserrant, enfin en laissant glisser le numéro de page
  for (const pin of [true, false]) for (const [large, keep] of [[3.5, 2.2], [1.6, 1]]) { const r = tryShift(items, E, grow, page, em, { large, keep, pin }); if (r) return r; }
  return null;
}

function tryShift(items, E, grow, page, em, { large, keep, pin, back }) {
  const e = Math.min(14, Math.max(6, em)), tol = 0.3 * e, floor = page.bot + 24, low = page.bot + 60;
  const list = items.filter((x) => !(x.top > page.top - 5 && x.bot < page.bot + 5 && x.b - x.a > 0.5 * (page.b - page.a))); // sans les fonds de page

  /** Fait descendre des rangées de `s`. Un grand blanc absorbe ; un pied de page ou le sol arrête. */
  const settle = (els, from, s, ground) => {
    const moves = []; let left = s, prev = from;
    for (const r of rowsOf(els)) {
      let gap = prev - r.top;
      const foot = (pin && r.items.every((x) => x.foot)) || (r.top < low && r.top - r.bot < 1.6 * e && gap > 1.2 * e);
      if (s < 0) { const v = Math.min(-s, level(back.S, E.bot - r.bot)); if (v < 0.4) break; if (!foot) for (const x of r.items) moves.push([x, -v]); prev = r.bot; continue; }
      if (gap > large * e) { const d = Math.min(left, gap - keep * e); left -= d; gap -= d; }
      if (left < 0.4) return { moves, left: 0, end: r.top };
      if (foot || r.bot - left < ground) return { moves, left: Math.max(0, left - Math.max(0, gap - 0.5 * e)), end: r.top };
      for (const x of r.items) moves.push([x, left]);
      prev = r.bot;
    }
    return { moves, left: s < 0 || moves.length ? 0 : Math.max(0, left - Math.max(0, prev - ground)), end: -Infinity };
  };

  const under = list.filter((x) => x.top <= E.bot + tol && x.bot < E.bot), X = list.filter((x) => x.top > E.bot + tol && x.bot < E.bot - tol);
  const around = X.filter((x) => !x.text && x.a <= E.a + 2 && x.b >= E.b - 2), side = back ? [] : X.filter((x) => !around.includes(x) && !over(x, E.a, E.b));
  let L = -Infinity, R = Infinity, G = -Infinity; // cadre qui entoure le bloc, colonne laissée libre par ses voisins
  for (const x of around) { L = Math.max(L, x.a); R = Math.min(R, x.b); G = Math.max(G, x.bot); }
  for (const x of side) if (x.a >= E.b - 2) R = Math.min(R, x.a); else L = Math.max(L, x.b);
  if (back) { L = back.L || -Infinity; R = back.R || Infinity; }
  const U = under.filter((x) => over(x, L, R)), inside = U.filter((x) => x.a >= L - 2 && x.b <= R + 2);
  const next = Math.max(G, ...U.map((x) => x.top)), T = Math.max(G, ...U.filter((x) => !inside.includes(x)).map((x) => x.top)), mine = inside.filter((x) => x.top > T + 0.3);

  const answer = (moves, stretch, K, end) => {
    const S = [], fin = (x) => (Number.isFinite(x) ? x : 0);
    for (const [x, v] of moves.slice().sort((p, q) => q[0].bot - p[0].bot)) { const l = S[S.length - 1]; if (l && Math.abs(l[0] - v) < 0.01) l[1] = E.bot - x.bot; else S.push([v, E.bot - x.bot]); }
    if (S.length && end === -Infinity) S[S.length - 1][1] = 0;
    return { moves, stretch, how: { K, L: fin(L), R: fin(R), S } };
  };
  /** els : éléments de la colonne ; T : première ligne qui les arrête (filet, bloc plus large, bas du cadre). */
  const attempt = (els, T, table) => {
    const last = els.length ? Math.min(...els.map((x) => x.bot)) : E.bot, pad = Math.min(0.5 * e, Math.max(0, last - T));
    const first = settle(els, E.bot, grow, Math.max(floor, T + pad));
    if (back ? !back.K : first.left < 0.4) return answer(first.moves, [], 0, first.end);
    if (T === -Infinity || around.some((x) => !x.simple && x.bot > T - 1)) return null;
    // Rangée de tableau ou cadre : ses bords s'allongent, tout ce qui se trouve dessous descend
    const s = els.length || back ? grow : grow - Math.max(0, E.bot - T - pad), set = new Set(els);
    const crossing = list.filter((x) => x.top > T + tol && x.bot < T + 2 && !set.has(x)), frame = crossing.filter((x) => x.simple && x.bot < low);
    if (crossing.some((x) => !x.simple && x.bot < T - tol)) return null;
    const rest = settle(list.filter((x) => x.top <= T + tol && x.bot < T + tol && !set.has(x)), T, s, Math.max(floor, ...frame.map((x) => x.bot + tol)));
    if (rest.left >= 0.4) return null;
    const at = (t) => { let v = s; if (t < rest.end) return 0; for (const [x, w] of rest.moves) if (x.top >= t - 1) v = w; return v; };
    const stretch = crossing.filter((x) => x.simple && !frame.includes(x)).map((x) => [x, at(x.bot)]).filter((x) => Math.abs(x[1]) > 0.4);
    return answer([...(back ? first.moves : els.map((x) => [x, grow])), ...rest.moves], stretch, table ? 2 : 1, rest.end);
  };

  if (back) return back.K === 2 ? attempt([], next, true) : attempt(mine, T);
  if (!side.length) return attempt(mine, T);
  // Des voisins sur la même rangée : tableau (toute la largeur bouge) ou colonnes de texte (seule celle-ci bouge) ?
  const flat = (x) => x.text && x.top - x.bot < 1.6 * e, near = mine.filter((x) => flat(x) && x.top > E.bot - 12 * e);
  const paired = near.filter((x) => under.some((y) => flat(y) && !inside.includes(y) && Math.abs(y.top - x.top) < 1.5 && Math.abs(y.bot - x.bot) < 1.5)).length;
  if (side.some((x) => x.simple && (x.b - x.a < 4 || x.top - x.bot < 8 * e)) || (paired > 1 && paired >= 0.6 * near.length)) return attempt([], next, true);
  const r = attempt(mine, T), set = new Set(r ? r.moves.map((m) => m[0]) : []), drawn = under.filter((x) => !x.text);
  const torn = r && drawn.some((x) => set.has(x) && drawn.some((y) => !set.has(y) && x.a < y.b + 1 && y.a < x.b + 1 && x.top > y.bot - 1 && y.top > x.bot - 1));
  return r && !torn ? r : attempt([], next, true);
}
