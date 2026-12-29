// Analyse lexicale des flux de contenu PDF, en conservant la position exacte
// de chaque opérateur : on ne réécrit que les octets concernés par une modification.

export class Name {
  constructor(n) { this.n = n; }
}
export class Dict {
  constructor(map, start, end) { this.map = map; this.start = start; this.end = end; }
  get(k) { return this.map.get(k); }
}

const WS = new Uint8Array(256); // 1 = espace, 2 = délimiteur
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
for (const c of '()<>[]{}/%') WS[c.charCodeAt(0)] = 2;
const HEX = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) HEX[48 + i] = i;
for (let i = 0; i < 6; i++) { HEX[65 + i] = 10 + i; HEX[97 + i] = 10 + i; }

export class Lexer {
  constructor(bytes, pos = 0) {
    this.b = bytes;
    this.p = pos;
    this.s = 0; // début du dernier lexème
  }

  skip() {
    const b = this.b, n = b.length;
    let p = this.p;
    for (;;) {
      while (p < n && WS[b[p]] === 1) p++;
      if (p < n && b[p] === 37) { while (p < n && b[p] !== 10 && b[p] !== 13) p++; continue; }
      break;
    }
    this.p = p;
  }

  /** { v: valeur } pour une opérande, { op: nom } pour un opérateur, null en fin de flux. */
  next() {
    this.skip();
    const b = this.b, n = b.length;
    if (this.p >= n) return null;
    this.s = this.p;
    const c = b[this.p];
    if ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46) return { v: this.number() };
    if (c === 47) return { v: this.name() };
    if (c === 40) return { v: this.string() };
    if (c === 60) { if (b[this.p + 1] === 60) return { v: this.dict() }; return { v: this.hex() }; }
    if (c === 91) return { v: this.array() };
    if (c === 93 || c === 125 || c === 123 || c === 41) { this.p++; return this.next(); }
    if (c === 62) { this.p += b[this.p + 1] === 62 ? 2 : 1; return this.next(); }
    const a = this.p;
    let p = a;
    while (p < n && WS[b[p]] === 0) p++;
    if (p === a) p++;
    this.p = p;
    let s = '';
    for (let i = a; i < p; i++) s += String.fromCharCode(b[i]);
    if (s === 'true') return { v: true };
    if (s === 'false') return { v: false };
    if (s === 'null') return { v: null };
    return { op: s };
  }

  number() {
    const b = this.b, n = b.length;
    let p = this.p, neg = false, r = 0, f = 0, div = 1, dot = false;
    while (p < n && (b[p] === 43 || b[p] === 45)) { if (b[p] === 45) neg = true; p++; }
    for (; p < n; p++) {
      const c = b[p];
      if (c >= 48 && c <= 57) { if (dot) { div *= 10; f = f * 10 + c - 48; } else r = r * 10 + c - 48; }
      else if (c === 46 && !dot) dot = true;
      else if (c === 45) continue; // « 12-34 » produit par certains logiciels : signe parasite ignoré
      else break;
    }
    if (p === this.p) p++;
    this.p = p;
    const v = r + f / div;
    return neg ? -v : v;
  }

  name() {
    const b = this.b, n = b.length;
    let p = this.p + 1, s = '';
    while (p < n && WS[b[p]] === 0) {
      if (b[p] === 35 && HEX[b[p + 1]] >= 0 && HEX[b[p + 2]] >= 0) { s += String.fromCharCode(HEX[b[p + 1]] * 16 + HEX[b[p + 2]]); p += 3; }
      else s += String.fromCharCode(b[p++]);
    }
    this.p = p;
    return new Name(s);
  }

  string() {
    const b = this.b, n = b.length, o = [];
    let p = this.p + 1, d = 1;
    while (p < n) {
      let c = b[p++];
      if (c === 92) {
        c = b[p++];
        if (c === 110) o.push(10); else if (c === 114) o.push(13); else if (c === 116) o.push(9); else if (c === 98) o.push(8); else if (c === 102) o.push(12);
        else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && b[p] >= 48 && b[p] <= 55; k++) v = v * 8 + b[p++] - 48;
          o.push(v & 255);
        } else if (c === 13) { if (b[p] === 10) p++; } else if (c === 10) { /* ligne coupée */ } else if (c !== undefined) o.push(c);
      } else if (c === 40) { d++; o.push(c); } else if (c === 41) { if (--d === 0) break; o.push(c); }
      else if (c === 13) { if (b[p] === 10) p++; o.push(10); }
      else o.push(c);
    }
    this.p = p;
    return Uint8Array.from(o);
  }

  hex() {
    const b = this.b, n = b.length, o = [];
    let p = this.p + 1, hi = -1;
    while (p < n && b[p] !== 62) {
      const h = HEX[b[p++]];
      if (h < 0) continue;
      if (hi < 0) hi = h; else { o.push(hi * 16 + h); hi = -1; }
    }
    if (hi >= 0) o.push(hi * 16);
    this.p = p + 1;
    return Uint8Array.from(o);
  }

  array() {
    const b = this.b, n = b.length, a = [];
    this.p++;
    for (;;) {
      this.skip();
      if (this.p >= n) break;
      if (b[this.p] === 93) { this.p++; break; }
      const t = this.next();
      if (!t) break;
      if (t.op) { if (/^(TJ|Tj|ET|BT|Q|q|Tm|Td)$/.test(t.op)) { this.p -= t.op.length; break; } continue; }
      a.push(t.v);
    }
    return a;
  }

  dict() {
    const b = this.b, n = b.length, m = new Map(), start = this.p;
    this.p += 2;
    for (;;) {
      this.skip();
      if (this.p >= n) break;
      if (b[this.p] === 62) { this.p += b[this.p + 1] === 62 ? 2 : 1; break; }
      const k = this.next();
      if (!k) break;
      if (!(k.v instanceof Name)) continue;
      this.skip();
      if (b[this.p] === 62) break;
      const save = this.p;
      const v = this.next();
      if (!v) break;
      if (v.op) { // référence indirecte ou valeur inattendue : on garde la paire sans l'interpréter
        if (v.op === 'R') continue;
        this.p = save + v.op.length;
        continue;
      }
      m.set(k.v.n, v.v);
    }
    return new Dict(m, start, this.p);
  }

  /** Après l'opérateur ID : renvoie [début, fin] des données et place le curseur après EI. */
  inlineData(expected) {
    const b = this.b, n = b.length;
    let p = this.p;
    if (b[p] === 13 && b[p + 1] === 10) p += 2; else if (WS[b[p]] === 1) p++;
    const start = p;
    const isEnd = (q) => b[q] === 69 && b[q + 1] === 73 && (q + 2 >= n || WS[b[q + 2]] !== 0);
    if (expected > 0) {
      let q = start + expected;
      while (q < n && WS[b[q]] === 1) q++;
      if (isEnd(q)) { this.p = q + 2; return [start, start + expected]; }
    }
    for (let q = start; q < n - 1; q++) {
      if (!isEnd(q) || (q > start && WS[b[q - 1]] !== 1)) continue;
      let ok = true;
      for (let k = q + 2; k < Math.min(n, q + 14); k++) { const c = b[k]; if (c > 126 || (c < 32 && WS[c] !== 1)) { ok = false; break; } }
      if (ok) { this.p = q + 2; return [start, q > start ? q - 1 : q]; }
    }
    this.p = n;
    return [start, n];
  }
}
