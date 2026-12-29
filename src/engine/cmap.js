// Lecture des CMap (ToUnicode et encodages de polices composites).
import { Lexer, Name } from './lexer.js';

const num = (b) => { let r = 0; for (const x of b) r = r * 256 + x; return r; };
const utf16 = (b) => {
  if (b.length === 1) return String.fromCharCode(b[0]);
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  return s;
};
const bump = (s, k) => {
  if (!k) return s;
  const cps = Array.from(s);
  const last = cps.pop();
  if (last === undefined) return s;
  return cps.join('') + String.fromCodePoint(Math.min(0x10ffff, last.codePointAt(0) + k));
};

/** Renvoie { codespaces:[{len,lo,hi}], uni:Map(code->chaîne), cid:Map(code->cid), cidRanges, vertical } */
export function parseCMap(bytes) {
  const lx = new Lexer(bytes);
  const out = { codespaces: [], uni: new Map(), cid: new Map(), cidRanges: [], vertical: false, use: null };
  let args = [];
  for (;;) {
    const t = lx.next();
    if (t === null) break;
    if (!t.op) { args.push(t.v); if (args.length > 4000) args = args.slice(-2000); continue; }
    const op = t.op;
    if (op === 'endcodespacerange') {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const a = args[i], b = args[i + 1];
        if (a instanceof Uint8Array && b instanceof Uint8Array) out.codespaces.push({ len: a.length, lo: Array.from(a), hi: Array.from(b) });
      }
    } else if (op === 'endbfchar') {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const a = args[i], b = args[i + 1];
        if (a instanceof Uint8Array && b instanceof Uint8Array) out.uni.set(num(a), utf16(b));
      }
    } else if (op === 'endbfrange') {
      for (let i = 0; i + 2 < args.length; i += 3) {
        const a = args[i], b = args[i + 1], c = args[i + 2];
        if (!(a instanceof Uint8Array && b instanceof Uint8Array)) continue;
        const lo = num(a), hi = Math.min(num(b), lo + 0xffff);
        if (Array.isArray(c)) { for (let k = lo; k <= hi; k++) { const u = c[k - lo]; if (u instanceof Uint8Array) out.uni.set(k, utf16(u)); } }
        else if (c instanceof Uint8Array) { const s = utf16(c); for (let k = lo; k <= hi; k++) out.uni.set(k, bump(s, k - lo)); }
      }
    } else if (op === 'endcidchar') {
      for (let i = 0; i + 1 < args.length; i += 2) if (args[i] instanceof Uint8Array) out.cid.set(num(args[i]), args[i + 1]);
    } else if (op === 'endcidrange') {
      for (let i = 0; i + 2 < args.length; i += 3) if (args[i] instanceof Uint8Array) out.cidRanges.push([num(args[i]), num(args[i + 1]), args[i + 2]]);
    } else if (op === 'def') {
      const k = args[args.length - 2];
      if (k instanceof Name && k.n === 'WMode') out.vertical = args[args.length - 1] === 1;
    } else if (op === 'usecmap') {
      const k = args[args.length - 1];
      if (k instanceof Name) out.use = k.n;
    }
    args = [];
  }
  return out;
}

export function cidOf(cm, code) {
  const c = cm.cid.get(code);
  if (c !== undefined) return c;
  for (const [lo, hi, base] of cm.cidRanges) if (code >= lo && code <= hi) return base + code - lo;
  return undefined;
}
