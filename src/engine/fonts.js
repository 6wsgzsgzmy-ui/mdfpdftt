// Polices d'un PDF : décodage (octets -> caractères, largeurs) et encodage inverse
// (caractère -> octets) limité aux caractères réellement présents dans la police.
import { ENCODINGS, STD_WIDTHS, ZAPF_UNICODE, aglLookup } from './data/encodings.js';
import { parseCMap, cidOf } from './cmap.js';
import { parseSfnt, parseCff, parseType1 } from './fontprog.js';
import { PDFArray, PDFDict, PDFName, PDFStream, deref, get, nameOf, numOf, numsOf, streamBytes } from './obj.js';

/** Nom de glyphe -> Unicode ('' si inconnu). */
export function glyphNameToUnicode(name) {
  if (!name || name === '.notdef') return '';
  let u = aglLookup(name);
  if (u !== undefined) return u;
  let m = /^uni([0-9A-Fa-f]{4})+$/.exec(name);
  if (m) { let s = ''; for (let i = 3; i < name.length; i += 4) s += String.fromCharCode(parseInt(name.substr(i, 4), 16)); return s; }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) { const c = parseInt(m[1], 16); return c <= 0x10ffff ? String.fromCodePoint(c) : ''; }
  const dot = name.indexOf('.');
  if (dot > 0) return glyphNameToUnicode(name.slice(0, dot));
  if (name.includes('_')) return name.split('_').map(glyphNameToUnicode).join('');
  return '';
}

const LIG = { '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st' };
const cleanUni = (s) => {
  if (!s) return '';
  let o = '';
  for (const ch of s) {
    if (LIG[ch]) { o += LIG[ch]; continue; }
    const c = ch.codePointAt(0);
    if (c < 32 || c === 0xfffd || c === 0xfeff || (c >= 0x7f && c < 0xa0)) { if (c === 9 || c === 10 || c === 13) o += ' '; continue; }
    if (c === 0xad) { o += '-'; continue; }
    o += c === 0xa0 || (c >= 0x2000 && c <= 0x200a) || c === 0x202f ? ' ' : ch;
  }
  return o.normalize('NFC');
};

// Un caractère absent peut souvent être remplacé par un équivalent typographique présent.
const EQUIV = { '\u2019': ["'"], "'": ['\u2019'], '\u2018': ["'"], '\u201c': ['"'], '\u201d': ['"'], '"': ['\u201d', '\u201c'], '\u2011': ['-'], '\u2010': ['-'], '\u00a0': [' '], '\u202f': [' '] };

const STD_ALIASES = [
  [/^(arial|helvetica|arimo|liberationsans|nimbussans)/, 'Helvetica'],
  [/^(times|timesnewroman|tinos|liberationserif|nimbusroman)/, 'Times'],
  [/^(courier|couriernew|cousine|liberationmono)/, 'Courier'],
  [/^symbol/, 'Symbol'],
  [/^zapfdingbats/, 'ZapfDingbats'],
];

export class PdfFont {
  constructor(ctx, dict, ref) {
    this.ctx = ctx; this.dict = dict; this.ref = ref || null;
    this.subtype = nameOf(get(ctx, dict, 'Subtype')) || 'Type1';
    const bf = nameOf(get(ctx, dict, 'BaseFont')) || nameOf(get(ctx, dict, 'Name')) || '';
    this.subset = /^[A-Z]{6}\+/.test(bf);
    this.baseName = bf.replace(/^[A-Z]{6}\+/, '');
    this.composite = this.subtype === 'Type0';
    this.cache = new Map();
    this.used = new Map(); // code -> nombre d'emplois relevés dans le document
    this.vertical = false;
    let owner = dict;
    if (this.composite) {
      const df = get(ctx, dict, 'DescendantFonts');
      this.desc = df instanceof PDFArray ? deref(ctx, df.get(0)) : df;
      owner = this.desc instanceof PDFDict ? this.desc : dict;
    }
    this.fd = get(ctx, owner, 'FontDescriptor');
    this.flags = numOf(get(ctx, this.fd, 'Flags'), 0);
    const lower = this.baseName.toLowerCase();
    const italicAngle = numOf(get(ctx, this.fd, 'ItalicAngle'), 0);
    const w = numOf(get(ctx, this.fd, 'FontWeight'), 0);
    this.bold = /bold|black|heavy|semibold|demi(?!light)|extrabold/.test(lower) || !!(this.flags & 262144) || w >= 600 || numOf(get(ctx, this.fd, 'StemV'), 0) >= 140;
    this.italic = /italic|oblique|slanted/.test(lower) || (italicAngle !== 0 && Math.abs(italicAngle) < 45) || !!(this.flags & 64);
    this.mono = !!(this.flags & 1) || /mono|courier|consol|typewriter|cmtt/.test(lower);
    this.serif = !!(this.flags & 2) || /times|serif|garamond|georgia|cambria|roman|minion|cmr|cmbx|cmti|palatino|bookman|baskerville/.test(lower);
    if (/sans/.test(lower)) this.serif = false;
    for (const [re, std] of STD_ALIASES) if (re.test(lower.replace(/[^a-z]/g, ''))) { this.std = std; break; }

    // Programme embarqué
    const ff = get(ctx, this.fd, 'FontFile'), ff2 = get(ctx, this.fd, 'FontFile2'), ff3 = get(ctx, this.fd, 'FontFile3');
    this.embedded = !!(ff || ff2 || ff3) || this.subtype === 'Type3';
    this._file = ff2 ? ['sfnt', ff2] : ff3 ? ['ff3', ff3] : ff ? ['type1', ff] : null;

    const tu = get(ctx, dict, 'ToUnicode');
    if (tu instanceof PDFStream) { try { this.toUnicode = parseCMap(streamBytes(tu)).uni; } catch { /* illisible */ } }
    if (this.toUnicode && !this.toUnicode.size) this.toUnicode = null;

    if (this.composite) this._initComposite(); else this._initSimple();
    if (this.subtype === 'Type3') {
      const fm = numsOf(ctx, get(ctx, dict, 'FontMatrix')) || [0.001, 0, 0, 0.001, 0, 0];
      this.wScale = Math.abs(fm[0]) || 0.001;
      this.type3Em = Math.abs(fm[3]) || Math.abs(fm[0]) || 0.001;
      this.charProcs = get(ctx, dict, 'CharProcs');
      const bb = numsOf(ctx, get(ctx, dict, 'FontBBox'));
      // « Cadratin » apparent d'une police Type 3, dont l'échelle est libre
      const h = bb && bb[3] > bb[1] ? (bb[3] - bb[1]) * this.type3Em : 0;
      this.emScale = h > 0 ? h : Math.max(1, this.type3Em * 1000);
    } else { this.wScale = 0.001; this.emScale = 1; }
  }

  /** Programme de police analysé (ou null). */
  get prog() {
    if (this._prog === undefined) {
      this._prog = null;
      if (this._file) {
        try {
          const b = streamBytes(this._file[1]);
          const sfnt = b[0] === 0x4f || (b[0] === 0 && b[1] === 1) || (b[0] === 0x74 && (b[1] === 0x72 || b[1] === 0x74));
          if (sfnt) this._prog = parseSfnt(b);
          else if (this._file[0] === 'ff3' || (b[0] === 1 && b[1] === 0)) this._prog = parseCff(b);
          else if (this._file[0] === 'type1') this._prog = parseType1(b);
        } catch { this._prog = null; }
      }
    }
    return this._prog;
  }

  _initSimple() {
    const { ctx, dict } = this;
    this.first = numOf(get(ctx, dict, 'FirstChar'), 0);
    this.widths = numsOf(ctx, get(ctx, dict, 'Widths'));
    this.missing = numOf(get(ctx, this.fd, 'MissingWidth'), 0);
    const enc = get(ctx, dict, 'Encoding');
    const symbolic = !!(this.flags & 4) && !(this.flags & 32);
    let base = null;
    this.hasEncoding = false;
    if (enc instanceof PDFName) { base = ENCODINGS[nameOf(enc)]; this.hasEncoding = !!base; }
    else if (enc instanceof PDFDict) {
      const be = nameOf(get(ctx, enc, 'BaseEncoding'));
      if (be && ENCODINGS[be]) { base = ENCODINGS[be]; this.hasEncoding = true; }
    }
    if (!base) {
      if (this.std === 'Symbol' && !this._file) base = ENCODINGS.Symbol;
      else if (this.std === 'ZapfDingbats' && !this._file) base = ENCODINGS.ZapfDingbats;
      else if (this._file && this.subtype !== 'TrueType') {
        const p = this.prog;
        if (p && p.kind === 'type1' && p.encoding) { base = new Array(256).fill(''); for (const [c, n] of p.encoding) base[c] = n; }
        else if (p && p.encoding && p.glyphNames) { base = new Array(256).fill(''); for (const [c, g] of p.encoding) base[c] = p.glyphNames[g] || ''; }
        else base = ENCODINGS.StandardEncoding;
      } else if (this.subtype === 'TrueType' && symbolic && this._file) base = null;
      else base = this.subtype === 'TrueType' ? ENCODINGS.WinAnsiEncoding : ENCODINGS.StandardEncoding;
    }
    this.names = base ? base.slice() : new Array(256).fill('');
    this.differences = false;
    const df = get(ctx, enc, 'Differences');
    if (enc instanceof PDFDict && df instanceof PDFArray) {
      let c = 0;
      for (let i = 0; i < df.size(); i++) {
        const o = deref(ctx, df.get(i));
        if (o instanceof PDFName) { if (c < 256) this.names[c] = nameOf(o); c++; this.differences = true; }
        else c = numOf(o, c);
      }
    }
    if (this.std && !this.widths) {
      const key = this.std === 'Helvetica' ? (this.bold ? 'Helvetica-Bold' : 'Helvetica')
        : this.std === 'Times' ? 'Times-' + (this.bold ? (this.italic ? 'BoldItalic' : 'Bold') : this.italic ? 'Italic' : 'Roman') : this.std;
      this.stdW = this.std === 'Courier' ? { get: () => 600 } : STD_WIDTHS[key];
    }
  }

  _initComposite() {
    const { ctx, dict, desc } = this;
    this.dw = numOf(get(ctx, desc, 'DW'), 1000);
    this.w = new Map(); this.wRanges = [];
    const W = get(ctx, desc, 'W');
    if (W instanceof PDFArray) {
      for (let i = 0; i < W.size();) {
        const a = numOf(deref(ctx, W.get(i)), 0), b = deref(ctx, W.get(i + 1));
        if (b instanceof PDFArray) { const l = numsOf(ctx, b); l.forEach((x, k) => this.w.set(a + k, x)); i += 2; }
        else { const e = numOf(b, a), x = numOf(deref(ctx, W.get(i + 2)), 0); if (e - a < 600) for (let k = a; k <= e; k++) this.w.set(k, x); else this.wRanges.push([a, e, x]); i += 3; }
      }
    }
    const enc = get(ctx, dict, 'Encoding');
    this.cmap = null; this.identity = false;
    if (enc instanceof PDFStream) {
      try { this.cmap = parseCMap(streamBytes(enc)); } catch { /* illisible */ }
      const wm = numOf(get(ctx, enc, 'WMode'), 0);
      if (wm === 1 || (this.cmap && this.cmap.vertical)) this.vertical = true;
      if (this.cmap && !this.cmap.cid.size && !this.cmap.cidRanges.length) this.identity = true;
    } else {
      const n = nameOf(enc) || 'Identity-H';
      this.identity = /^Identity/.test(n);
      if (/-V$/.test(n) || n === 'V') this.vertical = true;
      this.predefined = this.identity ? null : n;
    }
    const c2g = get(ctx, desc, 'CIDToGIDMap');
    this.cid2gid = c2g instanceof PDFStream ? streamBytes(c2g) : null;
  }

  /** Découpe une chaîne en codes : [[code, nbOctets], ...] */
  codes(bytes) {
    const out = [];
    if (!this.composite) { for (const c of bytes) out.push([c, 1]); return out; }
    const cs = this.cmap && this.cmap.codespaces.length ? this.cmap.codespaces : null;
    let i = 0;
    while (i < bytes.length) {
      let len = 0;
      if (cs) {
        for (const r of cs) {
          if (i + r.len > bytes.length) continue;
          let ok = true;
          for (let k = 0; k < r.len; k++) if (bytes[i + k] < r.lo[k] || bytes[i + k] > r.hi[k]) { ok = false; break; }
          if (ok) { len = r.len; break; }
        }
      } else if (this.predefined && /RKSJ|GBK|GB-|B5|ETen|KSC|Big5/i.test(this.predefined)) len = bytes[i] < 0x81 ? 1 : 2;
      if (!len) len = Math.min(cs ? cs[0].len : 2, bytes.length - i);
      let c = 0;
      for (let k = 0; k < len; k++) c = c * 256 + bytes[i + k];
      out.push([c, len]); i += len;
    }
    return out;
  }

  /** Informations d'un code : { code, len, w (en cadratins), uni, space } */
  info(code, len = 1) {
    let g = this.cache.get(code);
    if (!g) {
      g = { code, len, w: this._width(code) * this.wScale, uni: this._uni(code), space: len === 1 && code === 32 };
      // Espace insécable : à ne pas couper en fin de ligne
      if (g.uni === ' ') { const u = this.toUnicode && this.toUnicode.get(code); g.nb = u ? u === '\u00a0' || u === '\u202f' : !this.composite && code === 0xa0; }
      this.cache.set(code, g);
    }
    return g;
  }

  _cid(code) {
    if (this.identity || !this.cmap) return code;
    const c = cidOf(this.cmap, code);
    return c === undefined ? 0 : c;
  }

  _width(code) {
    if (this.composite) {
      const cid = this._cid(code);
      const w = this.w.get(cid);
      if (w !== undefined) return w;
      for (const [a, b, x] of this.wRanges) if (cid >= a && cid <= b) return x;
      return this.dw;
    }
    if (this.widths) {
      const w = this.widths[code - this.first];
      return w === undefined ? this.missing : w;
    }
    if (this.stdW) { const w = this.stdW.get(this.names[code] || ''); return w === undefined ? (this.std === 'Courier' ? 600 : 0) : w; }
    const p = this.prog;
    if (p && p.advance) { const g = this._simpleGid(code); if (g > 0) return (p.advance(g) * 1000) / p.unitsPerEm; }
    return this.missing || 500;
  }

  _uni(code) {
    if (this.toUnicode) {
      const u = this.toUnicode.get(code);
      if (u !== undefined) {
        const c = cleanUni(u);
        // Zone à usage privé : la table du PDF ne renseigne pas le vrai caractère.
        if (c && !/^[\ue000-\uf8ff]$/.test(c)) return c;
        if (c === '' && /^[\s\u00a0]*$/.test(u)) return ' ';
      }
    }
    if (this.composite) {
      if (this.predefined && /^Uni/.test(this.predefined)) return cleanUni(String.fromCharCode(code & 0xffff));
      const p = this.prog;
      if (p) {
        const gid = this._gidOf(code);
        if (p.glyphNames && p.glyphNames[gid]) { const u = cleanUni(glyphNameToUnicode(p.glyphNames[gid])); if (u) return u; }
        const r = this._reverseCmap();
        if (r && r.has(gid)) return cleanUni(String.fromCodePoint(r.get(gid)));
      }
      return '';
    }
    if (this.std === 'ZapfDingbats') return cleanUni(ZAPF_UNICODE[code] || '');
    const n = this.names[code];
    if (n) { const u = cleanUni(glyphNameToUnicode(n)); if (u) return u; }
    const p = this.prog;
    if (p && p.cmaps) {
      const gid = this._simpleGid(code);
      if (gid > 0) {
        const r = this._reverseCmap();
        if (r && r.has(gid) && r.get(gid) < 0xe000) return cleanUni(String.fromCodePoint(r.get(gid)));
        if (p.glyphNames && p.glyphNames[gid]) { const u = cleanUni(glyphNameToUnicode(p.glyphNames[gid])); if (u) return u; }
      }
    }
    if (this.subtype === 'Type3' || !this.hasEncoding) {
      // Dernier recours : beaucoup de petites polices utilisent simplement les codes Latin-1.
      if (this.subtype !== 'Type3' && code >= 32 && code < 256 && !n) return cleanUni(glyphNameToUnicode(ENCODINGS.WinAnsiEncoding[code]));
    }
    return '';
  }

  _reverseCmap() {
    if (this._rev === undefined) {
      this._rev = null;
      const p = this.prog;
      const cm = p && p.cmaps && (p.cmaps['3,10'] || p.cmaps['3,1'] || p.cmaps['0,4'] || p.cmaps['0,3'] || p.cmaps['0,1'] || p.cmaps['0,0']);
      if (cm) { this._rev = new Map(); for (const [u, g] of cm) { const o = this._rev.get(g); if (o === undefined || (o > u && u >= 32) || o === 0xa0) this._rev.set(g, u); } }
    }
    return this._rev;
  }

  _gidOf(code) {
    const cid = this._cid(code);
    if (this.cid2gid) return ((this.cid2gid[cid * 2] || 0) << 8) | (this.cid2gid[cid * 2 + 1] || 0);
    const p = this.prog;
    const cff = p && (p.kind === 'cff' ? p : p.cff);
    if (cff && cff.isCID) { const g = cff.cidToGid.get(cid); return g === undefined ? -1 : g; }
    return cid;
  }

  /** Code -> index de glyphe pour une police simple TrueType. */
  _simpleGid(code) {
    const p = this.prog;
    if (!p || !p.cmaps) return -1;
    const m31 = p.cmaps['3,1'], m30 = p.cmaps['3,0'], m10 = p.cmaps['1,0'];
    const n = this.names[code];
    if (n && m31 && (this.hasEncoding || this.differences || !m30)) {
      const u = glyphNameToUnicode(n);
      if (u) { const g = m31.get(u.codePointAt(0)); if (g) return g; }
    }
    if (n && m10 && this.hasEncoding && !m30) {
      const mc = ENCODINGS.MacRomanEncoding.indexOf(n);
      if (mc >= 0) { const g = m10.get(mc); if (g) return g; }
    }
    if (m30) { const g = m30.get(code) || m30.get(0xf000 + code) || m30.get(0xf100 + code); if (g) return g; }
    if (m10) { const g = m10.get(code); if (g) return g; }
    if (n && p.glyphNames) { const g = p.glyphNames.indexOf(n); if (g > 0) return g; }
    return 0;
  }

  /** Le glyphe existe-t-il vraiment dans la police du document ? */
  hasGlyph(code) {
    if (this.subtype === 'Type3') return this.charProcs instanceof PDFDict && !!this.names[code] && !!this.charProcs.get(PDFName.of(this.names[code]));
    const uni = this.info(code, this.composite ? 2 : 1).uni;
    if (!this._file) {
      if (this.composite) return false;
      if (this.widths) { const w = this.widths[code - this.first]; return w !== undefined && w > 0; }
      return !!this.names[code] && this._width(code) > 0;
    }
    const w = this._width(code);
    if (uni === ' ') return w > 0;
    if (!(w > 0)) return false;
    const p = this.prog;
    if (!p) return true; // programme illisible : on se fie aux tables du PDF
    if (this.composite) return p.hasOutline ? p.hasOutline(this._gidOf(code)) : true;
    if (p.kind === 'type1') return p.names.size ? p.names.has(this.names[code]) : true;
    if (p.cmaps && p.kind !== 'opentype-cff') { const g = this._simpleGid(code); return g > 0 && p.hasOutline(g); }
    const cff = p.cff || p;
    if (cff.glyphNames) {
      const n = this.names[code];
      let g = n ? cff.glyphNames.indexOf(n) : -1;
      if (g <= 0 && cff.encoding) g = cff.encoding.get(code) || -1;
      return g > 0 && cff.hasOutline(g);
    }
    return true;
  }

  /** Caractère -> info de glyphe, ou null si la police du document ne le contient pas.
   *  Plusieurs codes peuvent donner la même lettre : on préfère celui que le document utilise. */
  encode(ch) {
    if (!this._rmap) {
      this._rmap = new Map();
      const add = (code, len) => {
        const i = this.info(code, len);
        if (!i.uni || !this.hasGlyph(code)) return;
        const l = this._rmap.get(i.uni); if (l) l.push(i); else this._rmap.set(i.uni, [i]);
      };
      if (this.composite) {
        const len = this.cmap && this.cmap.codespaces.length ? this.cmap.codespaces[0].len : 2;
        if (this.toUnicode) for (const c of this.toUnicode.keys()) add(c, len);
        else if (this.identity && !this.cid2gid) { const r = this._reverseCmap(); if (r) for (const g of r.keys()) add(g, 2); }
      } else for (let c = 0; c < 256; c++) add(c, 1);
    }
    ch = ch.normalize('NFC');
    const pick = (c) => {
      const l = this._rmap.get(c); if (!l) return null;
      if (l.length === 1) return l[0];
      const score = (i) => (this.used.get(i.code) || 0) * 10 + (i.code === c.charCodeAt(0) ? 5 : 0);
      return l.reduce((x, y) => (score(y) > score(x) ? y : x));
    };
    let r = pick(ch);
    if (!r && EQUIV[ch]) for (const e of EQUIV[ch]) { r = pick(e); if (r) break; }
    return r;
  }

  bytesOf(info) {
    const b = [];
    for (let k = info.len - 1; k >= 0; k--) b.push(Math.floor(info.code / 256 ** k) & 255);
    return b;
  }

  get spaceWidth() {
    if (this._sw === undefined) {
      const s = this.encode(' ');
      let w = s ? s.w : 0;
      if (!(w > 0.1 && w < 1)) w = this.mono ? 0.6 : 0.26;
      this._sw = w;
    }
    return this._sw;
  }

  /** Nom lisible de la police, sans suffixes techniques. */
  get label() {
    let n = this.baseName.replace(/[,-](Bold|Italic|Oblique|Regular|Medium|SemiBold|Light|Black|Roman|BoldItalic|BoldOblique|BoldMT|ItalicMT|BoldItalicMT).*$/i, '')
      .replace(/(PSMT|PS|MT)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    if (/^(cid)?font[+_]?/i.test(n) || /^[a-z]?\d+$/i.test(n) || !n) n = '';
    return n;
  }
}
