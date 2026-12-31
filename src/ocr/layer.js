// Calque de texte invisible posé sur une page numérisée : chaque mot reconnu est écrit à sa place, dans une police proche de l'original.
// C'est lui qui permet de chercher, copier et corriger le texte, ici comme dans Fichiers ou Aperçu.
import { ADVANCES } from './data/advances.js';

export const TAG = 'MDFlu'; // balise du calque, pour le retrouver et le remplacer
export const LEAN = 0.15; // pente admise d'une ligne, de part et d'autre de son milieu, en cadratins
const HIGH = new Map(Array.from('€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ', (c, i) => [c, 128 + i]));
const SAME = { '\u2212': '-', '\u2010': '-', '\u2011': '-', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb00': 'ff', '\ufb03': 'ffi', '\ufb04': 'ffl', '\u2032': "'", '\u2033': '"' };
/** Texte -> octets WinAnsi ; un caractère hors du codage est remplacé par le plus proche, ou retiré. */
export function winAnsi(t) {
  const out = []; for (const ch of t.normalize('NFC')) for (const c of SAME[ch] || ch) { const k = c.codePointAt(0); if (k >= 32 && k < 127 || k >= 160 && k < 256) out.push(k); else if (HIGH.has(c)) out.push(HIGH.get(c)); else for (const d of c.normalize('NFD')) if (d.charCodeAt(0) > 31 && d.charCodeAt(0) < 127) out.push(d.charCodeAt(0)); } return out;
}
const str = (b) => { let s = '('; for (const c of b) s += c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 127 ? String.fromCharCode(c) : '\\' + c.toString(8).padStart(3, '0'); return s + ')'; };
const n2 = (v) => String(+v.toFixed(2)), n4 = (v) => String(+v.toFixed(4));

// Les trois familles de base existent dans tous les lecteurs de PDF ; les autres sont décrites sans être jointes, puisque rien n'est dessiné.
const BASE = { arimo: ['Helvetica', 'Helvetica-Bold'], tinos: ['Times-Roman', 'Times-Bold'], cousine: ['Courier', 'Courier-Bold'] };
const NAMES = { carlito: 'Calibri', caladea: 'Cambria', gelasio: 'Georgia', garamond: 'Garamond', roboto: 'Roboto', opensans: 'OpenSans', lato: 'Lato', montserrat: 'Montserrat', poppins: 'Poppins', inter: 'Inter', comic: 'ComicSansMS' }, SERIF = new Set(['caladea', 'gelasio', 'garamond']);
/** Police du calque, sous forme d'objet : les chaînes sont des noms PDF. */
export function fontOf(face) {
  const [key, w] = face.split('-'), bold = w === 'B'; if (BASE[key]) return { Type: 'Font', Subtype: 'Type1', BaseFont: BASE[key][+bold], Encoding: 'WinAnsiEncoding' };
  const name = NAMES[key] + (bold ? ',Bold' : '');
  return { Type: 'Font', Subtype: 'TrueType', BaseFont: name, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 255, Widths: ADVANCES[face], FontDescriptor: { Type: 'FontDescriptor', FontName: name, Flags: 32 | (SERIF.has(key) ? 2 : 0) | (bold ? 262144 : 0), FontBBox: [-200, -250, 1200, 950], ItalicAngle: 0, Ascent: 900, Descent: -220, CapHeight: 700, StemV: bold ? 140 : 80 } };
}
/** Le même objet, écrit dans la syntaxe du PDF. */
export const written = (v) => (Array.isArray(v) ? '[' + v.map(written).join(' ') + ']' : typeof v === 'object' ? '<< ' + Object.entries(v).map(([k, x]) => `/${k} ${written(x)}`).join(' ') + ' >>' : typeof v === 'string' ? '/' + v : String(v));
/** Matrice qui envoie les pixels d'une lecture vers la page affichée, large de W et haute de H (y vers le bas), même si la page était couchée ou à l'envers. */
export function place(t, W, H) {
  const odd = t.turn % 2, x = W / (odd ? t.h : t.w), y = H / (odd ? t.w : t.h); return [[x, 0, 0, y, 0, 0], [0, -y, x, 0, 0, H], [-x, 0, 0, -y, W, H], [0, y, -x, 0, W, 0]][t.turn || 0];
}
export const facesOf = (lines) => [...new Set(lines.map((l) => (ADVANCES[l.f] ? l.f : 'arimo-R')))];

/**
 * Opérateurs PDF du calque. `lines` : lignes de readPage, en pixels de la page lue à l'endroit.
 * `M` : matrice [a b c d e f] de ces pixels (x à droite, y en bas) vers la page ; `name(police)` : nom de ressource.
 */
export function layer(lines, M, name) {
  const kx = Math.hypot(M[0], M[1]), ky = Math.hypot(M[2], M[3]), u = [M[0] / kx, M[1] / kx], n = [-M[2] / ky, -M[3] / ky], at = (x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]]; let out = '', font = '';
  for (const l of lines) {
    const face = ADVANCES[l.f] ? l.f : 'arimo-R', adv = ADVANCES[face], em = l.s, size = n2(em * ky), x0 = l.w[0][1], x1 = l.w[l.w.length - 1][2], mid = (l.y[0] + l.y[1]) / 2, f = `/${name(face)} ${size} Tf`; if (f !== font) { out += f + '\n'; font = f; }
    l.w.forEach(([t, a, b], i) => {
      const code = winAnsi(t); if (!code.length) return; let w = 0; for (const c of code) w += adv[c - 32] || 500; w = w * em / 1000; const z = Math.max(8, Math.min(400, 100 * (b - a) / w));
      // Chaque mot sur sa ligne de base, même si la ligne penche un peu ; l'écart reste assez petit pour que la ligne en reste une
      const lean = (l.y[1] - l.y[0]) * (((a + b) / 2 - x0) / Math.max(1, x1 - x0) - 0.5), y = mid + Math.max(-LEAN * em, Math.min(LEAN * em, lean)), [px, py] = at(a, y), more = i + 1 < l.w.length;
      out += `${n2(z * kx / ky)} Tz ${n4(u[0])} ${n4(u[1])} ${n4(n[0])} ${n4(n[1])} ${n2(px)} ${n2(py)} Tm ${str(more ? [...code, 32] : code)} Tj\n`;
    });
  }
  return out ? `/${TAG} BMC q BT 3 Tr\n${out}ET Q EMC` : '';
}
