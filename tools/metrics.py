"""Mesures des polices de l'app (largeurs, bords et graisse des lettres), pour reconnaître celle d'une page numérisée.
Usage : python3 tools/metrics.py"""
import glob, json, os
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__)); FONTS = os.path.join(HERE, '..', 'fonts'); OUT = os.path.join(HERE, '..', 'src', 'ocr', 'data', 'metrics.js'); ADV = os.path.join(HERE, '..', 'src', 'ocr', 'data', 'advances.js')
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789éèêëàâçùûôîïœÉÈÀÇ'’,.:;-()/€%&\"«»!?+="
KEYS = ['arimo', 'tinos', 'carlito', 'caladea', 'gelasio', 'garamond', 'cousine', 'roboto', 'opensans', 'lato', 'montserrat', 'poppins', 'inter', 'comic']

def measure(path):
    f = TTFont(path); upm = f['head'].unitsPerEm; cm = f.getBestCmap(); gs = f.getGlyphSet(); r = []
    for ch in CHARS:
        g = cm.get(ord(ch))
        if not g: r += [0, 0, 0]; continue
        p = BoundsPen(gs); gs[g].draw(p); b = p.bounds or (0, 0, 0, 0); r += [round(gs[g].width * 1000 / upm), round(b[0] * 1000 / upm), round(b[2] * 1000 / upm)]
    def top(ch): p = BoundsPen(gs); gs[cm[ord(ch)]].draw(p); return round(p.bounds[3] * 1000 / upm)
    # Épaisseur d'un jambage : ce que coupe une ligne horizontale à mi-hauteur du « l »
    ft = ImageFont.truetype(path, 1000); im = Image.new('L', (900, 1400), 0); d = ImageDraw.Draw(im); d.text((200, 1000), 'l', font=ft, fill=255, anchor='ls'); y = 1000 - top('x') // 2; stem = sum(1 for x in range(900) if im.getpixel((x, y)) > 127)
    return {'x': top('x'), 'H': top('H'), 'stem': stem, 'w': r}

def advances(path):
    f = TTFont(path); upm = f['head'].unitsPerEm; cm = f.getBestCmap(); hm = f['hmtx']; r = []
    for c in range(32, 256):
        try: u = ord(bytes([c]).decode('cp1252'))
        except UnicodeDecodeError: u = 0
        g = cm.get(u) or cm.get({0xad: 0x2d, 0xa0: 0x20}.get(u, 0)); r.append(round(hm[g][0] * 1000 / upm) if g else 0)
    return r

out = {}; adv = {}
for k in KEYS:
    for s in ('R', 'B'):
        p = os.path.join(FONTS, f'{k}-{s}.ttf')
        if os.path.exists(p): out[f'{k}-{s}'] = measure(p); adv[f'{k}-{s}'] = advances(p)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w') as fh:
    fh.write('// Fichier généré par tools/metrics.py — ne pas modifier à la main.\n// Par police : hauteur du x et du H, épaisseur du l, puis avance, bord gauche et bord droit de chaque caractère, en millièmes de cadratin.\n')
    fh.write('export const CHARS = ' + json.dumps(CHARS, ensure_ascii=False) + ';\nexport const METRICS = {\n' + ''.join(f"  '{k}': {{ x: {v['x']}, H: {v['H']}, stem: {v['stem']}, w: [{','.join(map(str, v['w']))}] }},\n" for k, v in out.items()) + '};\n')
with open(ADV, 'w') as fh:
    fh.write('// Fichier généré par tools/metrics.py — ne pas modifier à la main.\n// Avance des caractères 32 à 255 (codage WinAnsi) de chaque police, en millièmes de cadratin.\n')
    fh.write('export const ADVANCES = {\n' + ''.join(f"  '{k}': [{','.join(map(str, v))}],\n" for k, v in adv.items()) + '};\n')
print({k: (v['x'], v['H'], v['stem']) for k, v in out.items()})
