// Lecture minimale des programmes de police embarqués (TrueType, OpenType, CFF, Type 1).
// But : savoir quels caractères existent réellement dans la police d'un PDF,
// parce que la plupart des PDF n'embarquent que les lettres déjà utilisées.

class View {
  constructor(u8) {
    this.u8 = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  }
  u8at(o) { return this.u8[o]; }
  u16(o) { return this.dv.getUint16(o); }
  i16(o) { return this.dv.getInt16(o); }
  u32(o) { return this.dv.getUint32(o); }
  tag(o) { return String.fromCharCode(this.u8[o], this.u8[o + 1], this.u8[o + 2], this.u8[o + 3]); }
}

function parseCmapSubtable(v, o) {
  const map = new Map();
  const fmt = v.u16(o);
  if (fmt === 0) {
    for (let c = 0; c < 256; c++) { const g = v.u8at(o + 6 + c); if (g) map.set(c, g); }
  } else if (fmt === 4) {
    const segX2 = v.u16(o + 6);
    const endO = o + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, rangeO = deltaO + segX2;
    for (let s = 0; s < segX2; s += 2) {
      const end = v.u16(endO + s), start = v.u16(startO + s), delta = v.u16(deltaO + s), ro = v.u16(rangeO + s);
      if (start > end) continue;
      for (let c = start; c <= end && c < 0xffff; c++) {
        let g;
        if (ro === 0) g = (c + delta) & 0xffff;
        else {
          const p = rangeO + s + ro + (c - start) * 2;
          if (p + 1 >= v.u8.length) break;
          g = v.u16(p);
          if (g) g = (g + delta) & 0xffff;
        }
        if (g) map.set(c, g);
      }
    }
  } else if (fmt === 6) {
    const first = v.u16(o + 6), n = v.u16(o + 8);
    for (let i = 0; i < n; i++) { const g = v.u16(o + 10 + i * 2); if (g) map.set(first + i, g); }
  } else if (fmt === 12) {
    const n = v.u32(o + 12);
    for (let i = 0; i < n; i++) {
      const p = o + 16 + i * 12;
      const a = v.u32(p), b = v.u32(p + 4), g = v.u32(p + 8);
      if (b - a > 0x20000) continue;
      for (let c = a; c <= b; c++) map.set(c, g + c - a);
    }
  }
  return map;
}

const MAC_GLYPHS = ('.notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron Lslash lslash Scaron scaron Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior onehalf onequarter threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron dcroat').split(' ');

export function parseSfnt(u8) {
  const v = new View(u8);
  let base = 0;
  if (v.tag(0) === 'ttcf') base = v.u32(12);
  const n = v.u16(base + 4);
  const T = {};
  for (let i = 0; i < n; i++) {
    const p = base + 12 + i * 16;
    T[v.tag(p)] = { o: v.u32(p + 8), l: v.u32(p + 12) };
  }
  const f = { kind: 'truetype', unitsPerEm: 1000, numGlyphs: 0, cmaps: {}, glyphNames: null };
  if (T.head) f.unitsPerEm = v.u16(T.head.o + 18) || 1000;
  if (T.maxp) f.numGlyphs = v.u16(T.maxp.o + 4);
  if (T.hhea && T.hmtx) {
    const nh = v.u16(T.hhea.o + 34);
    f.ascent = v.i16(T.hhea.o + 4);
    f.descent = v.i16(T.hhea.o + 6);
    f.advance = (g) => {
      if (!nh) return 0;
      const p = T.hmtx.o + Math.min(g, nh - 1) * 4;
      return p + 1 < u8.length ? v.u16(p) : 0;
    };
  }
  if (T.cmap) {
    try {
      const k = v.u16(T.cmap.o + 2);
      for (let i = 0; i < k; i++) {
        const p = T.cmap.o + 4 + i * 8;
        const key = v.u16(p) + ',' + v.u16(p + 2);
        try { f.cmaps[key] = parseCmapSubtable(v, T.cmap.o + v.u32(p + 4)); } catch { /* sous-table abîmée */ }
      }
    } catch { /* table abîmée */ }
  }
  if (T['CFF ']) {
    f.cff = parseCff(u8.subarray(T['CFF '].o, T['CFF '].o + T['CFF '].l));
    f.kind = 'opentype-cff';
    f.numGlyphs = f.cff.numGlyphs;
    f.hasOutline = (g) => f.cff.hasOutline(g);
    f.glyphNames = f.cff.glyphNames;
  } else if (T.loca && T.glyf) {
    const long = T.head ? v.i16(T.head.o + 50) === 1 : T.loca.l > (f.numGlyphs + 1) * 2 + 2;
    f.hasOutline = (g) => {
      if (g < 0 || g >= f.numGlyphs) return false;
      const a = T.loca.o + g * (long ? 4 : 2), b = a + (long ? 4 : 2);
      if (b + (long ? 4 : 2) > u8.length) return false;
      return long ? v.u32(b) > v.u32(a) : v.u16(b) > v.u16(a);
    };
  } else f.hasOutline = () => false;
  if (T.post && !f.glyphNames) {
    try {
      const pv = v.u32(T.post.o);
      if (pv === 0x00020000) {
        const ng = v.u16(T.post.o + 32), idx = [];
        for (let i = 0; i < ng; i++) idx.push(v.u16(T.post.o + 34 + i * 2));
        let p = T.post.o + 34 + ng * 2;
        const end = Math.min(T.post.o + T.post.l, u8.length), names = [];
        while (p < end) { const L = u8[p]; names.push(String.fromCharCode(...u8.subarray(p + 1, p + 1 + L))); p += L + 1; }
        f.glyphNames = idx.map((i) => (i < 258 ? MAC_GLYPHS[i] : names[i - 258]) || '');
      } else if (pv === 0x00010000) f.glyphNames = MAC_GLYPHS.slice();
    } catch { /* noms absents */ }
  }
  if (T['OS/2'] && T['OS/2'].l >= 72) {
    f.weight = v.u16(T['OS/2'].o + 4);
    f.typoAscent = v.i16(T['OS/2'].o + 68);
    f.typoDescent = v.i16(T['OS/2'].o + 70);
  }
  return f;
}

const CFF_STD = ('.notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand questiondown grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron exclamsmall Hungarumlautsmall dollaroldstyle dollarsuperior ampersandsmall Acutesmall parenleftsuperior parenrightsuperior twodotenleader onedotenleader zerooldstyle oneoldstyle twooldstyle threeoldstyle fouroldstyle fiveoldstyle sixoldstyle sevenoldstyle eightoldstyle nineoldstyle commasuperior threequartersemdash periodsuperior questionsmall asuperior bsuperior centsuperior dsuperior esuperior isuperior lsuperior msuperior nsuperior osuperior rsuperior ssuperior tsuperior ff ffi ffl parenleftinferior parenrightinferior Circumflexsmall hyphensuperior Gravesmall Asmall Bsmall Csmall Dsmall Esmall Fsmall Gsmall Hsmall Ismall Jsmall Ksmall Lsmall Msmall Nsmall Osmall Psmall Qsmall Rsmall Ssmall Tsmall Usmall Vsmall Wsmall Xsmall Ysmall Zsmall colonmonetary onefitted rupiah Tildesmall exclamdownsmall centoldstyle Lslashsmall Scaronsmall Zcaronsmall Dieresissmall Brevesmall Caronsmall Dotaccentsmall Macronsmall figuredash hypheninferior Ogoneksmall Ringsmall Cedillasmall questiondownsmall oneeighth threeeighths fiveeighths seveneighths onethird twothirds zerosuperior foursuperior fivesuperior sixsuperior sevensuperior eightsuperior ninesuperior zeroinferior oneinferior twoinferior threeinferior fourinferior fiveinferior sixinferior seveninferior eightinferior nineinferior centinferior dollarinferior periodinferior commainferior Agravesmall Aacutesmall Acircumflexsmall Atildesmall Adieresissmall Aringsmall AEsmall Ccedillasmall Egravesmall Eacutesmall Ecircumflexsmall Edieresissmall Igravesmall Iacutesmall Icircumflexsmall Idieresissmall Ethsmall Ntildesmall Ogravesmall Oacutesmall Ocircumflexsmall Otildesmall Odieresissmall OEsmall Oslashsmall Ugravesmall Uacutesmall Ucircumflexsmall Udieresissmall Yacutesmall Thornsmall Ydieresissmall 001.000 001.001 001.002 001.003 Black Bold Book Light Medium Regular Roman Semibold').split(' ');

export function parseCff(u8) {
  let p = u8[2];
  const index = (o) => {
    const count = (u8[o] << 8) | u8[o + 1];
    if (!count) return { items: [], end: o + 2 };
    const sz = u8[o + 2];
    const at = (i) => { let r = 0; for (let k = 0; k < sz; k++) r = r * 256 + u8[o + 3 + i * sz + k]; return r; };
    const base = o + 3 + (count + 1) * sz - 1;
    const items = [];
    for (let i = 0; i < count; i++) items.push([base + at(i), base + at(i + 1)]);
    return { items, end: base + at(count) };
  };
  const dict = (a, b) => {
    const d = {}; let st = [];
    while (a < b) {
      const x = u8[a++];
      if (x <= 21) { let k = x; if (x === 12) k = 1200 + u8[a++]; d[k] = st; st = []; }
      else if (x === 28) { st.push(((u8[a] << 24) >> 16) | u8[a + 1]); a += 2; }
      else if (x === 29) { st.push((u8[a] << 24) | (u8[a + 1] << 16) | (u8[a + 2] << 8) | u8[a + 3]); a += 4; }
      else if (x === 30) {
        let s = ''; const c = '0123456789.EE -';
        for (;;) { const y = u8[a++]; const h = y >> 4, l = y & 15; if (h === 15) break; s += h === 12 ? 'E-' : c[h]; if (l === 15) break; s += l === 12 ? 'E-' : c[l]; if (a > b) break; }
        st.push(parseFloat(s));
      } else if (x >= 32 && x <= 246) st.push(x - 139);
      else if (x >= 247 && x <= 250) st.push((x - 247) * 256 + u8[a++] + 108);
      else if (x >= 251 && x <= 254) st.push(-(x - 251) * 256 - u8[a++] - 108);
    }
    return d;
  };
  const names = index(p); const tops = index(names.end); const strs = index(tops.end);
  const top = dict(...tops.items[0]);
  const sid = (s) => {
    if (s < 391) return CFF_STD[s];
    const it = strs.items[s - 391];
    return it ? String.fromCharCode(...u8.subarray(it[0], it[1])) : '';
  };
  const cs = index(top[17][0]);
  const num = cs.items.length;
  const isCID = !!top[1230];
  const charset = new Array(num).fill(0);
  const co = top[15] ? top[15][0] : 0;
  if (co > 2) {
    p = co; const fmt = u8[p++]; let g = 1;
    if (fmt === 0) while (g < num) { charset[g++] = (u8[p] << 8) | u8[p + 1]; p += 2; }
    else while (g < num && p < u8.length) {
      let f = (u8[p] << 8) | u8[p + 1]; p += 2;
      let left = u8[p++]; if (fmt === 2) left = (left << 8) | u8[p++];
      for (let i = 0; i <= left && g < num; i++) charset[g++] = f++;
    }
  } else if (co === 0) for (let g = 1; g < num; g++) charset[g] = g;
  const glyphNames = isCID ? null : charset.map((s, g) => (g === 0 ? '.notdef' : sid(s)));
  const cidToGid = isCID ? new Map(charset.map((c, g) => [c, g])) : null;
  // Encodage interne : code -> glyphe
  let encoding = null;
  const eo = top[16] ? top[16][0] : 0;
  if (!isCID && eo > 1) {
    encoding = new Map(); p = eo; const fmt = u8[p++];
    if ((fmt & 127) === 0) { const n = u8[p++]; for (let i = 1; i <= n; i++) encoding.set(u8[p++], i); }
    else { const n = u8[p++]; let g = 1; for (let i = 0; i < n; i++) { const f = u8[p++], l = u8[p++]; for (let k = 0; k <= l; k++) encoding.set(f + k, g++); } }
    if (fmt & 128) { const n = u8[p++]; for (let i = 0; i < n; i++) { const c = u8[p++]; const s = (u8[p] << 8) | u8[p + 1]; p += 2; const g = glyphNames.indexOf(sid(s)); if (g > 0) encoding.set(c, g); } }
  }
  return {
    kind: 'cff', numGlyphs: num, isCID, glyphNames, cidToGid, encoding, stdEncoding: eo === 0,
    hasOutline: (g) => g >= 0 && g < num && cs.items[g][1] - cs.items[g][0] > 3,
  };
}

export function parseType1(u8) {
  const latin = (a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s; };
  // Certains fichiers gardent les en-têtes de segments PFB : on les retire.
  if (u8[0] === 0x80) {
    const parts = []; let p = 0;
    while (p + 6 <= u8.length && u8[p] === 0x80 && u8[p + 1] !== 3) {
      const L = u8[p + 2] | (u8[p + 3] << 8) | (u8[p + 4] << 16) | (u8[p + 5] << 24);
      parts.push(u8.subarray(p + 6, p + 6 + L)); p += 6 + L;
    }
    const t = new Uint8Array(parts.reduce((s, a) => s + a.length, 0)); let o = 0;
    for (const a of parts) { t.set(a, o); o += a.length; }
    u8 = t;
  }
  const head = latin(0, Math.min(u8.length, 60000));
  const ei = head.indexOf('eexec');
  const clear = ei > 0 ? head.slice(0, ei) : head;
  const encoding = new Map();
  let std = /\/Encoding\s+StandardEncoding/.test(clear);
  for (const m of clear.matchAll(/dup\s+(\d+)\s*\/([^\s/]+)\s+put/g)) encoding.set(+m[1], m[2]);
  const names = new Set();
  if (ei > 0) {
    let s = ei + 5;
    while (s < u8.length && (u8[s] === 32 || u8[s] === 10 || u8[s] === 13 || u8[s] === 9)) s++;
    let enc = u8.subarray(s);
    const isHex = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
    if (enc.length > 4 && isHex(enc[0]) && isHex(enc[1]) && isHex(enc[2]) && isHex(enc[3])) {
      const o = []; let hi = -1;
      for (const c of enc) { if (!isHex(c)) continue; const d = c <= 57 ? c - 48 : (c | 32) - 87; if (hi < 0) hi = d; else { o.push(hi * 16 + d); hi = -1; } }
      enc = Uint8Array.from(o);
    }
    let r = 55665; const d = new Uint8Array(enc.length);
    for (let i = 0; i < enc.length; i++) { d[i] = enc[i] ^ (r >> 8); r = ((enc[i] + r) * 52845 + 22719) & 0xffff; }
    const find = (str, from) => { outer: for (let i = from; i < d.length - str.length; i++) { for (let k = 0; k < str.length; k++) if (d[i + k] !== str.charCodeAt(k)) continue outer; return i; } return -1; };
    let q = find('/CharStrings', 4);
    if (q > 0) {
      q += 12;
      const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 0;
      let guard = 0;
      while (q < d.length && guard++ < 70000) {
        while (q < d.length && d[q] !== 47) { if (d[q] === 101 && d[q + 1] === 110 && d[q + 2] === 100 && names.size) { q = d.length; break; } q++; }
        if (q >= d.length) break;
        let a = ++q; while (q < d.length && !ws(d[q])) q++;
        let nm = ''; for (let i = a; i < q; i++) nm += String.fromCharCode(d[i]);
        while (ws(d[q])) q++;
        let L = 0, any = false; while (d[q] >= 48 && d[q] <= 57) { L = L * 10 + d[q++] - 48; any = true; }
        if (!any) continue;
        while (ws(d[q])) q++;
        while (q < d.length && !ws(d[q])) q++; // RD ou -|
        q += 1 + L; names.add(nm);
      }
    }
  }
  return { kind: 'type1', names, encoding: encoding.size ? encoding : null, stdEncoding: std };
}
