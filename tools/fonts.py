"""Prépare les polices libres embarquées : sous-ensemble latin complet (accents français, €, guillemets, tirets…).
Usage : python3 tools/fonts.py <dossier node_modules contenant @expo-google-fonts>
Les polices servent à écrire les caractères absents de la police d'origine d'un PDF, et au texte ajouté."""
import json, os, sys
from fontTools import subset
from fontTools.ttLib import TTFont

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fonts')
os.makedirs(OUT, exist_ok=True)

def rng(*r):
    s = set()
    for x in r:
        s.update(range(x[0], x[1] + 1) if isinstance(x, tuple) else [x])
    return s

LATIN = rng((0x20, 0x7E), (0xA0, 0x17F), 0x192, (0x218, 0x21B), 0x2C6, 0x2C7, (0x2D8, 0x2DD), (0x2002, 0x200A), (0x2010, 0x2015),
            (0x2018, 0x201E), (0x2020, 0x2022), 0x2026, 0x202F, 0x2030, 0x2032, 0x2033, 0x2039, 0x203A, 0x2044, (0x2070, 0x208E), 0x20AC,
            0x2116, 0x2122, 0x212E, (0x2190, 0x2195), 0x2202, 0x2206, 0x220F, 0x2211, 0x2212, 0x221A, 0x221E, 0x222B, 0x2248, 0x2260,
            0x2264, 0x2265, 0x25A0, 0x25A1, 0x25AA, 0x25CA, 0x25CB, 0x25CF, 0x1E9E, 0x394, 0x3A9, 0x3BC, 0x3C0)
WIDE = LATIN | rng((0x370, 0x3FF), (0x400, 0x45F), 0x490, 0x491)
SYMBOLS = rng(0x20, (0x2190, 0x21FF), (0x2200, 0x22FF), (0x2460, 0x2473), (0x25A0, 0x25FF), (0x2600, 0x2606), (0x260E, 0x2612), 0x261E,
              (0x2660, 0x2667), 0x2690, 0x2691, 0x26A0, 0x26A1, (0x2701, 0x27BF))

# clé, paquet, préfixe de fichier, nom écrit dans la police, style, noms de police du PDF qu'elle remplace
FAM = [
    ('arimo', 'arimo', 'Arimo', 'Arimo', 'Arial', 'sans', WIDE),
    ('tinos', 'tinos', 'Tinos', 'Tinos', 'Times', 'serif', LATIN),
    ('carlito', 'carlito', 'Carlito', 'Carlito', 'Calibri', 'sans', LATIN),
    ('caladea', 'caladea', 'Caladea', 'Caladea', 'Cambria', 'serif', LATIN),
    ('gelasio', 'gelasio', 'Gelasio', 'Gelasio', 'Georgia', 'serif', LATIN),
    ('garamond', 'eb-garamond', 'EBGaramond', 'EB Garamond', 'Garamond', 'serif', LATIN),
    ('cousine', 'cousine', 'Cousine', 'Cousine', 'Courier', 'mono', LATIN),
    ('roboto', 'roboto', 'Roboto', 'Roboto', 'Roboto', 'sans', LATIN),
    ('opensans', 'open-sans', 'OpenSans', 'Open Sans', 'Open Sans', 'sans', LATIN),
    ('lato', 'lato', 'Lato', 'MDF Lumen', 'Lato', 'sans', LATIN),  # « Lato » est un nom réservé : sous-ensemble renommé
    ('montserrat', 'montserrat', 'Montserrat', 'Montserrat', 'Montserrat', 'sans', LATIN),
    ('poppins', 'poppins', 'Poppins', 'Poppins', 'Poppins', 'sans', LATIN),
    ('inter', 'inter', 'Inter', 'Inter', 'Inter', 'sans', LATIN),
    ('comic', 'comic-relief', 'ComicRelief', 'Comic Relief', 'Comic Sans', 'sans', LATIN),
]
STYLES = [('R', '400Regular', 'Regular'), ('B', '700Bold', 'Bold'), ('I', '400Regular_Italic', 'Italic'), ('BI', '700Bold_Italic', 'Bold Italic')]

def make(src, dst, family, style, unicodes):
    f = TTFont(src)
    o = subset.Options()
    o.layout_features = []; o.hinting = False; o.glyph_names = False; o.notdef_outline = True; o.recalc_bounds = True
    o.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'kern', 'DSIG', 'STAT', 'gasp', 'meta', 'MATH', 'FFTM', 'prep', 'fpgm', 'cvt ']
    o.name_IDs = [0, 1, 2, 4, 6, 13, 14]; o.name_languages = [0x409]
    s = subset.Subsetter(o); s.populate(unicodes=unicodes); s.subset(f)
    ps = (family + '-' + style).replace(' ', '')
    for nid, v in ((1, family), (2, style), (4, family + ' ' + style), (6, ps)):
        f['name'].setName(v, nid, 3, 1, 0x409)
    f['name'].names = [n for n in f['name'].names if n.platformID == 3]
    f['post'].formatType = 3.0
    if 'OS/2' in f: f['OS/2'].fsType = 0
    f.save(dst)
    return ps, os.path.getsize(dst), len(f.getGlyphOrder()), set(f.getBestCmap())

fams, notices, total = [], [], 0
for key, pkg, pre, name, like, kind, uni in FAM:
    faces = {}
    for code, d, st in STYLES:
        p = os.path.join(SRC, '@expo-google-fonts', pkg, d, '%s_%s.ttf' % (pre, d))
        if not os.path.exists(p): continue
        fn = '%s-%s.ttf' % (key, code)
        ps, size, n, cov = make(p, os.path.join(OUT, fn), name, st, uni)
        faces[code] = {'file': fn, 'ps': ps}; total += size
        if code == 'R':
            nm = TTFont(p)['name']; notices.append((name, pre, nm.getDebugName(0)))
            need = rng((0x20, 0x7E), (0xA0, 0xFF), 0x152, 0x153, 0x178, 0x20AC, 0x2019, 0x2026)
            print('%-11s %3d Ko  %4d glyphes  manque %s' % (key, size // 1024, n, ''.join(chr(c) for c in sorted(need - cov))))
    fams.append({'key': key, 'label': like, 'kind': kind, 'faces': faces})
ps, size, n, cov = make('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', os.path.join(OUT, 'symboles-R.ttf'), 'MDF Symboles', 'Regular', SYMBOLS)
total += size
fams.append({'key': 'symboles', 'label': 'Symboles', 'kind': 'symbol', 'hidden': True, 'faces': {'R': {'file': 'symboles-R.ttf', 'ps': ps}}})
print('symboles', size // 1024, 'Ko', n)
with open(os.path.join(OUT, '..', 'src', 'engine', 'data', 'faces.js'), 'w', encoding='utf-8') as f:
    f.write('// Fichier généré par tools/fonts.py — ne pas modifier à la main.\nexport const FAMILIES = %s;\n' % json.dumps(fams, ensure_ascii=False, indent=1))
json.dump(notices, open(os.path.join(OUT, 'notices.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('total', total // 1024, 'Ko')
