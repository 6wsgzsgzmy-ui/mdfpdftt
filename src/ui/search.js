// Recherche dans les noms et dans le texte des documents : sans tenir compte des accents, des majuscules ni de la forme des apostrophes, tirets et espaces.
const SAME = { '\u2019': '\'', '\u2018': '\'', '\u02bc': '\'', '\u2032': '\'', '\u201c': '"', '\u201d': '"', '«': '"', '»': '"', '\u2013': '-', '\u2014': '-', '\u2010': '-', '\u2011': '-', '\u2212': '-', œ: 'oe', æ: 'ae', ß: 'ss', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ' }, ODD = new RegExp(`[${Object.keys(SAME).join('')}]`, 'g');
export const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(ODD, (c) => SAME[c]);

const seen = new Map(), simple = (c) => { let p = seen.get(c); if (p === undefined) seen.set(c, p = plain(c)); return p; };
/** Un montant s'écrit 1 284,60 ou 1284,60 : l'espace des milliers ne compte pas. */
const grouped = (t, i) => /[ \u00a0\u202f\u2009]/.test(t[i]) && /\d/.test(t[i - 1] || '') && /^\d{3}(?!\d)/.test(t.slice(i + 1, i + 5)) && !/\d{4}$/.test(t.slice(Math.max(0, i - 4), i));
/** Texte simplifié { flat, at } : `at` donne la place d'origine de chacun de ses signes. */
export function fold(text) {
  let flat = ''; const at = [];
  for (let i = 0; i < text.length; i++) {
    let p = simple(text[i]); if (!p) continue;
    if (/\s/.test(p)) { if (!flat || flat.endsWith(' ') || grouped(text, i)) continue; p = ' '; }
    flat += p; for (let k = 0; k < p.length; k++) at.push(i);
  }
  return { flat, at };
}
const done = new WeakMap();
/** Pages simplifiées, calculées une seule fois. */
export const foldAll = (pages) => { let f = done.get(pages); if (!f) done.set(pages, f = pages.map(fold)); return f; };
export const wordsOf = (query) => fold(query).flat.split(' ').filter(Boolean);

/** Premier passage où se trouvent les mots cherchés (voir `wordsOf`) : { page, before, hit, after }, ou null. */
export function passage(pages, words) {
  let best = null;
  foldAll(pages).forEach(({ flat, at }, page) => {
    if (best && best.n === words.length) return; const here = words.filter((w) => flat.includes(w)); if (!here.length || (best && best.n >= here.length)) return;
    // La suite de mots telle quelle si elle existe, sinon le plus long d'entre eux
    let find = words.join(' '); if (!flat.includes(find)) find = here.sort((x, y) => y.length - x.length)[0]; const k = flat.indexOf(find); best = { n: here.length, page, from: at[k], to: at[k + find.length - 1] + 1 };
  });
  if (!best) return null; const { page, from, to } = best, text = pages[page], tidy = (t) => t.replace(/\s+/g, ' ');
  let a = Math.max(0, from - 34); const z = Math.min(text.length, to + 60); if (a > 0) { const k = text.slice(a, from).search(/\s/); if (k >= 0) a += k + 1; }
  return { page, before: (a ? '…' : '') + tidy(text.slice(a, from)).trimStart(), hit: tidy(text.slice(from, to)), after: tidy(text.slice(to, z)) };
}
