// Polices libres fournies avec l'application : choix de la plus proche d'une police de PDF,
// et incorporation dans le document.
import { FAMILIES } from './data/faces.js';
import { parseSfnt } from './fontprog.js';
import { N, PDFHexString } from './obj.js';

const RULES = [
  ['comic', /comic/],
  ['cousine', /courier|cousine|consol|menlo|monaco|typewriter|cmtt|lmmono|mono(?!type)/],
  ['carlito', /calibri|carlito|candara|corbel/],
  ['caladea', /cambria|caladea|constantia/],
  ['gelasio', /georgia|gelasio/],
  ['garamond', /garamond|minion|palatino|bookantiqua|cormorant|baskerville|sabon|caslon|crimson|goudy/],
  ['montserrat', /montserrat|gotham|proximanova|raleway|metropolis/],
  ['poppins', /poppins|centurygothic|futura|avantgarde|questrial|nunito|quicksand|varela/],
  ['opensans', /opensans|notosans|droidsans|segoeui|myriad|sourcesans|frutiger|verdana|dejavusans|tahoma|lucida|trebuchet|firasans|marianne/],
  ['lato', /lato|lumen/],
  ['inter', /^inter|sfpro|sfui|sfns|sanfrancisco|dmsans|worksans|helveticaneue/],
  ['roboto', /roboto|^din|barlow|heebo/],
  ['arimo', /arial|helvetica|arimo|liberationsans|nimbussans|swiss|univers|akzidenz|geneva|franklin/],
  ['tinos', /times|tinos|liberationserif|nimbusrom|^cm[a-z]*\d|^lmroman|^sfrm|^ec[rbt]|stix|serif/],
];
export const FAMILY = new Map(FAMILIES.map((f) => [f.key, f]));

function byName(font) {
  const n = (font.baseName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [k, re] of RULES) if (re.test(n)) return k;
  return null;
}
/** Famille fournie la plus proche, d'après le nom de la police et ses indicateurs. */
export function matchFamily(font) {
  return byName(font) || (font.mono ? 'cousine' : font.serif ? 'tinos' : 'arimo');
}

/** Famille et graisse les plus proches. Quand le nom ne dit rien, on compare les largeurs des lettres. */
export async function similarFace(font, store) {
  if (font.near) return font.near;
  const k = byName(font);
  if (k) return (font.near = { key: k, bold: font.bold });
  const def = { key: matchFamily(font), bold: font.bold };
  const sample = [];
  for (const ch of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789éèàç') { const g = font.encode(ch); if (g && font.used.has(g.code)) sample.push([ch, g.w]); }
  if (sample.length < 6) return def;
  // L'échelle des polices Type 3 est libre : on compare des proportions
  const free = font.subtype === 'Type3'; let best = null;
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  for (const f of FAMILIES) {
    if (f.hidden || !f.faces.R) continue;
    for (const code of ['R', 'B']) {
      let face; try { face = await store.get(f.key + '-' + code); } catch { continue; }
      const p = sample.map(([ch, w]) => [w, (face.encode(ch) || { w: 0.5 }).w]), r = free ? mean(p.map((x) => x[1])) / (mean(p.map((x) => x[0])) || 1) : 1;
      const e = Math.sqrt(mean(p.map(([a, b]) => (a * r - b) ** 2)));
      if (!best || e < best.e) best = { key: f.key, bold: code === 'B', e };
    }
  }
  return (font.near = best && best.e < 0.045 ? { key: best.key, bold: best.bold } : def);
}
export function faceId(key, bold, italic) {
  const f = FAMILY.get(key) || FAMILY.get('arimo');
  const code = (bold ? 'B' : '') + (italic ? 'I' : '') || 'R';
  const c = f.faces[code] ? code : f.faces[bold ? 'B' : 'R'] ? (bold ? 'B' : 'R') : 'R';
  return f.key + '-' + c;
}

export class AppFace {
  constructor(id, bytes) {
    this.id = id; this.bytes = bytes;
    const [key, code] = [id.slice(0, id.lastIndexOf('-')), id.slice(id.lastIndexOf('-') + 1)];
    this.key = key; this.bold = code.includes('B'); this.italic = code.includes('I');
    this.meta = FAMILY.get(key).faces[code];
    const f = parseSfnt(bytes);
    this.f = f; this.cmap = f.cmaps['3,10'] || f.cmaps['3,1'] || f.cmaps['0,3'] || f.cmaps['0,4'];
    this.upm = f.unitsPerEm; this.cache = new Map();
  }
  /** { bytes, w (en cadratins) } ou null */
  encode(ch) {
    let r = this.cache.get(ch);
    if (r === undefined) {
      const c = ch.codePointAt(0);
      const g = this.cmap.get(c) || (c === 0xa0 || c === 0x202f ? this.cmap.get(0x20) : 0);
      r = g ? { bytes: [g >> 8, g & 255], w: this.f.advance(g) / this.upm } : null;
      this.cache.set(ch, r);
    }
    return r;
  }

  /** Crée les objets PDF de la police et renvoie leur référence. */
  embed(ctx) {
    const { f, upm } = this, k = 1000 / upm, name = 'MDFPDF+' + this.meta.ps;
    const file = ctx.register(ctx.flateStream(this.bytes, { Length1: this.bytes.length }));
    const fam = FAMILY.get(this.key);
    const flags = (fam.kind === 'mono' ? 1 : 0) | (fam.kind === 'serif' ? 2 : 0) | 4 | (this.italic ? 64 : 0) | (this.bold ? 262144 : 0);
    const fd = ctx.register(ctx.obj({
      Type: 'FontDescriptor', FontName: name, Flags: flags, FontBBox: [-500, Math.round(f.descent * k), 2000, Math.round(f.ascent * k)],
      ItalicAngle: this.italic ? -12 : 0, Ascent: Math.round(f.ascent * k), Descent: Math.round(f.descent * k), CapHeight: 700,
      StemV: this.bold ? 140 : 80, FontWeight: this.bold ? 700 : 400, FontFile2: file,
    }));
    const W = [];
    for (let g = 0; g < f.numGlyphs; g++) W.push(Math.round(f.advance(g) * k));
    const cid = ctx.register(ctx.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: name, CIDToGIDMap: 'Identity', DW: 1000, W: [0, W], FontDescriptor: fd,
      CIDSystemInfo: { Registry: PDFHexString.fromText('Adobe'), Ordering: PDFHexString.fromText('Identity'), Supplement: 0 },
    }));
    const sys = ctx.lookup(cid).get(N('CIDSystemInfo'));
    sys.set(N('Registry'), PDFHexString.of('41646F6265')); sys.set(N('Ordering'), PDFHexString.of('4964656E74697479'));
    const seen = new Set(), rows = [];
    for (const [u, g] of [...this.cmap].sort((a, b) => a[0] - b[0])) {
      if (seen.has(g) || u === 0xa0) continue;
      seen.add(g);
      const s = String.fromCodePoint(u); let h = '';
      for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
      rows.push(`<${g.toString(16).padStart(4, '0')}> <${h}>`);
    }
    let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
    for (let i = 0; i < rows.length; i += 100) { const p = rows.slice(i, i + 100); cm += `${p.length} beginbfchar\n${p.join('\n')}\nendbfchar\n`; }
    cm += 'endcmap CMapName currentdict /CMap defineresource pop end end';
    const tu = ctx.register(ctx.flateStream(cm, {}));
    return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: tu }));
  }
}

/** Charge les polices à la demande ; `load(fichier)` renvoie une promesse d'octets. */
export class FaceStore {
  constructor(load) { this.load = load; this.map = new Map(); }
  async get(id) {
    let p = this.map.get(id);
    if (!p) {
      const i = id.lastIndexOf('-');
      p = this.load(FAMILY.get(id.slice(0, i)).faces[id.slice(i + 1)].file).then((b) => new AppFace(id, b));
      this.map.set(id, p);
      p.catch(() => this.map.delete(id));
    }
    return p;
  }
}
