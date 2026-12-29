"""Génère src/engine/data/encodings.js : encodages standard, liste de glyphes Adobe, métriques des 14 polices standard.
Dépend de fontTools et reportlab (uniquement au moment de la génération)."""
import importlib, json, os
from fontTools import agl
OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'engine', 'data', 'encodings.js')

def enc(mod, attr):
    m = importlib.import_module('reportlab.pdfbase.' + mod)
    return [n if n and n != '.notdef' else '' for n in getattr(m, attr)]

E = {
    'WinAnsiEncoding': enc('_fontdata_enc_winansi', 'WinAnsiEncoding'),
    'MacRomanEncoding': enc('_fontdata_enc_macroman', 'MacRomanEncoding'),
    'StandardEncoding': enc('_fontdata_enc_standard', 'StandardEncoding'),
    'MacExpertEncoding': enc('_fontdata_enc_macexpert', 'MacExpertEncoding'),
    'Symbol': enc('_fontdata_enc_symbol', 'SymbolEncoding'),
    'ZapfDingbats': enc('_fontdata_enc_zapfdingbats', 'ZapfDingbatsEncoding'),
}
for k, v in E.items():
    assert len(v) == 256, (k, len(v))
# Particularités de WinAnsi prévues par la norme PDF
E['WinAnsiEncoding'][0xA0] = 'space'
E['WinAnsiEncoding'][0xAD] = 'hyphen'
for c in range(0x80, 0xA0):
    if not E['WinAnsiEncoding'][c]:
        E['WinAnsiEncoding'][c] = 'bullet'
E['MacRomanEncoding'][0xCA] = 'space'

# AGL : nom -> code(s) hexadécimaux
items = []
table = dict(agl.LEGACY_AGL2UV)
table.update({k: (v if isinstance(v, (list, tuple)) else (v,)) for k, v in agl.AGL2UV.items()})
for name, uni in sorted(table.items()):
    u = uni if isinstance(uni, (list, tuple)) else [uni]
    items.append(name + ' ' + '.'.join('%x' % x for x in u))

zapf = [agl._zapfDingbatsToUnicode(n) or '' if n else '' for n in E['ZapfDingbats']]

W = {}
for key, mod, attr in [
    ('Helvetica', '_fontdata_widths_helvetica', 'widths'),
    ('Helvetica-Bold', '_fontdata_widths_helveticabold', 'widths'),
    ('Times-Roman', '_fontdata_widths_timesroman', 'widths'),
    ('Times-Bold', '_fontdata_widths_timesbold', 'widths'),
    ('Times-Italic', '_fontdata_widths_timesitalic', 'widths'),
    ('Times-BoldItalic', '_fontdata_widths_timesbolditalic', 'widths'),
    ('Symbol', '_fontdata_widths_symbol', 'widths'),
    ('ZapfDingbats', '_fontdata_widths_zapfdingbats', 'widths')]:
    m = importlib.import_module('reportlab.pdfbase.' + mod)
    W[key] = ' '.join('%s %d' % (k, v) for k, v in sorted(getattr(m, attr).items()) if k != '.notdef')

with open(OUT, 'w', encoding='utf-8') as f:
    f.write('// Fichier généré par tools/gen_encodings.py — ne pas modifier à la main.\n')
    f.write('const split = (s) => s.split(",");\n')
    f.write('export const ENCODINGS = {\n')
    for k, v in E.items():
        f.write('  %s: split(%s),\n' % (k, json.dumps(','.join(v))))
    f.write('};\n')
    f.write('/** ZapfDingbats : code -> Unicode. */\nexport const ZAPF_UNICODE = split(%s);\n' % json.dumps(','.join(zapf)))
    f.write('const pairs = (s) => { const m = new Map(); const a = s.split(" "); for (let i = 0; i < a.length; i += 2) m.set(a[i], +a[i + 1]); return m; };\n')
    f.write('export const STD_WIDTHS = {\n')
    for k, v in W.items():
        f.write('  %s: pairs(%s),\n' % (json.dumps(k), json.dumps(v)))
    f.write('};\n')
    f.write('let agl = null;\nconst AGL = %s;\n' % json.dumps('|'.join(items)))
    f.write('''/** Nom de glyphe -> chaîne Unicode (liste Adobe). */
export function aglLookup(name) {
  if (!agl) {
    agl = new Map();
    for (const it of AGL.split('|')) {
      const [n, h] = it.split(' ');
      agl.set(n, h.split('.').map((x) => String.fromCodePoint(parseInt(x, 16))).join(''));
    }
  }
  return agl.get(name);
}
''')
print('ok', os.path.getsize(OUT), len(items))
