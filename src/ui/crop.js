// Recadrage : les quatre coins se déplacent au doigt sur la photo d'origine, avec une loupe.
import { btn, h, toast } from './dom.js';

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const cross = (p, u, q, v) => { const d = u[0] * v[1] - u[1] * v[0]; if (Math.abs(d) < 1e-6) return null; const t = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / d; return [p[0] + u[0] * t, p[1] + u[1] * t]; };

/**
 * `shot` : page à recadrer ; `src` : adresse de la photo d'origine ; `find()` : nouveau repérage automatique.
 * Promesse : { quad, bow, ratio, found } (sans `ratio` : à recalculer), ou null si on renonce.
 */
export function cropPage(shot, src, find) {
  return new Promise((resolve) => {
    const { w, h: H, turn } = shot; let q = shot.quad.map((p) => p.slice()), keep = { bow: shot.bow, ratio: shot.ratio, found: shot.found }, W = 0, Hh = 0, k = 1, ox = 0, oy = 0, drag = null;
    // La photo est montrée dans le sens de la page finie : quart de tour à l'affichage seulement.
    const rw = turn % 2 ? H : w, rh = turn % 2 ? w : H, toView = ([x, y]) => { const [a, b] = turn === 1 ? [H - y, x] : turn === 2 ? [w - x, H - y] : turn === 3 ? [y, w - x] : [x, y]; return [ox + a * k, oy + b * k]; }, toPhoto = ([X, Y]) => { const a = (X - ox) / k, b = (Y - oy) / k; return turn === 1 ? [b, H - a] : turn === 2 ? [w - a, H - b] : turn === 3 ? [w - b, a] : [a, b]; };
    const cv = h('canvas', { 'aria-hidden': 'true' }), shade = h('path', { class: 'shade', 'fill-rule': 'evenodd' }), line = h('path', { class: 'edge' }), svg = h('svg', { class: 'net', 'aria-hidden': 'true' }, shade, line), lens = h('canvas', { class: 'lens', width: 264, height: 264, hidden: true }), names = ['haut gauche', 'haut droit', 'bas droit', 'bas gauche'];
    const dots = names.map((n, i) => h('button', { type: 'button', class: 'dotc', 'aria-label': `Coin ${n}, à déplacer`, 'data-i': i })), bars = [0, 1, 2, 3].map((i) => h('span', { class: 'barc', 'data-s': i }));
    const box = h('div', { class: 'photo' }, cv, svg, ...bars, ...dots, lens), img = new Image();
    const auto = btn('Repérer les bords', { icon: 'wand', class: 'tool', click: async () => { auto.disabled = true; try { const r = await find(); if (!r || !r.found) { toast('Aucune page repérée. Placez les coins à la main.'); return; } q = r.quad.map((p) => p.slice()); keep = r; draw(); } catch (e) { console.error(e); toast('Le repérage n\u2019a pas abouti. Placez les coins à la main.'); } finally { auto.disabled = false; } } });
    const full = btn('Photo entière', { icon: 'frame', class: 'tool', click: () => { q = [[0, 0], [w, 0], [w, H], [0, H]]; keep = { bow: null, ratio: H / w, found: false }; draw(); } });
    const dlg = h('dialog', { class: 'cam crop', 'aria-label': 'Recadrer la page' }, h('header', {}, h('button', { type: 'button', class: 'link', on: { click: () => end(null) } }, 'Annuler'), h('h2', {}, 'Recadrer'), h('button', { type: 'button', class: 'link strong', on: { click: () => end({ quad: q, ...keep }) } }, 'Valider')), box, h('div', { class: 'tools' }, auto, full));
    const end = (v) => { ro.disconnect(); dlg.close(); dlg.remove(); resolve(v); };

    const fit = () => {
      const b = box.getBoundingClientRect(); W = b.width; Hh = b.height; const m = 26; k = Math.min((W - 2 * m) / rw, (Hh - 2 * m) / rh); ox = (W - rw * k) / 2; oy = (Hh - rh * k) / 2; if (!img.naturalWidth || k <= 0) return;
      const d = Math.min(3, devicePixelRatio || 1); cv.width = Math.round(rw * k * d); cv.height = Math.round(rh * k * d); Object.assign(cv.style, { left: ox + 'px', top: oy + 'px', width: rw * k + 'px', height: rh * k + 'px' }); place(cv.getContext('2d'), k * d, 0, 0); draw();
    };
    /** Dessine la photo tournée, à l'échelle s, son coin haut gauche en (dx, dy). */
    const place = (g, s, dx, dy) => { g.imageSmoothingQuality = 'high'; g.save(); g.translate(dx, dy); g.scale(s, s); if (turn === 1) { g.translate(H, 0); g.rotate(Math.PI / 2); } else if (turn === 2) { g.translate(w, H); g.rotate(Math.PI); } else if (turn === 3) { g.translate(0, w); g.rotate(-Math.PI / 2); } g.drawImage(img, 0, 0, w, H); g.restore(); };
    /** Côté k de la page, en suivant la courbure d'une feuille bombée. */
    const side = (i) => {
      const a = q[i], b = q[(i + 1) % 4], cf = keep.bow && keep.bow[i]; if (!cf) return [toView(a)]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]), c = q.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]); let nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l; if ((c[0] - a[0]) * nx + (c[1] - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
      return Array.from({ length: 16 }, (_, j) => { const t = j / 16, u = 2 * t - 1, d = (1 - u * u) * (cf[0] + cf[1] * u + cf[2] * u * u); return toView([a[0] + (b[0] - a[0]) * t + nx * d, a[1] + (b[1] - a[1]) * t + ny * d]); });
    };
    const draw = () => {
      const v = q.map(toView), p = 'M' + [0, 1, 2, 3].flatMap(side).map((z) => z[0].toFixed(1) + ' ' + z[1].toFixed(1)).join('L') + 'Z'; line.setAttribute('d', p); shade.setAttribute('d', `M0 0H${W}V${Hh}H0Z${p}`);
      dots.forEach((d, i) => { d.style.transform = `translate(${v[i][0]}px, ${v[i][1]}px)`; }); bars.forEach((d, i) => { const a = v[i], b = v[(i + 1) % 4], m = mid(a, b); d.style.transform = `translate(${m[0]}px, ${m[1]}px) rotate(${Math.atan2(b[1] - a[1], b[0] - a[0])}rad)`; });
    };
    const zoom = (i) => {
      const g = lens.getContext('2d'), s = 264, d = s / 132, z = Math.max(2.2 * k, 1.1 * k), v = toView(q[i]), f = z * d; g.clearRect(0, 0, s, s); g.fillStyle = '#0d151b'; g.fillRect(0, 0, s, s); place(g, f, s / 2 - (v[0] - ox) / k * f, s / 2 - (v[1] - oy) / k * f);
      g.strokeStyle = '#1c9fd3'; g.lineWidth = 3; g.beginPath(); for (const j of [(i + 3) % 4, (i + 1) % 4]) { const o = toView(q[j]); g.moveTo(s / 2, s / 2); g.lineTo(s / 2 + (o[0] - v[0]) / k * f, s / 2 + (o[1] - v[1]) / k * f); } g.stroke();
      const right = v[0] < W / 2 && v[1] < Hh * 0.45; lens.style.left = right ? 'auto' : '12px'; lens.style.right = right ? '12px' : 'auto'; lens.hidden = false;
    };
    const clamp = (p) => [Math.max(0, Math.min(w, p[0])), Math.max(0, Math.min(H, p[1]))];
    /** Une page reste un quadrilatère convexe : un coin ne passe pas de l'autre côté. */
    const sound = (c) => { let s = 0; for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4], d = c[(i + 2) % 4], z = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]); if (Math.abs(z) < 1e-4 * w * H) return false; if (s && Math.sign(z) !== s) return false; s = Math.sign(z); } return true; };
    const put = (c) => { if (!sound(c)) return; q = c; keep = { bow: null, ratio: 0, found: true }; draw(); };
    box.addEventListener('pointerdown', (e) => {
      if (drag || e.button) return; const b = box.getBoundingClientRect(), p = [e.clientX - b.left, e.clientY - b.top], v = q.map(toView); let best = null;
      v.forEach((c, i) => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < 44 && (!best || d < best.d)) best = { d, corner: i }; });
      if (!best) v.forEach((a, i) => { const m = mid(a, v[(i + 1) % 4]), d = Math.hypot(m[0] - p[0], m[1] - p[1]); if (d < 36 && (!best || d < best.d)) best = { d, side: i }; });
      if (!best) return; e.preventDefault(); drag = { ...best, id: e.pointerId, from: p, q: q.map((c) => c.slice()) }; box.setPointerCapture(e.pointerId); if (best.corner !== undefined) zoom(best.corner);
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return; const b = box.getBoundingClientRect(), d = [e.clientX - b.left - drag.from[0], e.clientY - b.top - drag.from[1]], move = (p) => { const v = toView(p); return toPhoto([v[0] + d[0], v[1] + d[1]]); };
      if (drag.corner !== undefined) { const c = drag.q.map((p) => p.slice()); c[drag.corner] = clamp(move(drag.q[drag.corner])); put(c); zoom(drag.corner); return; }
      // Un côté glisse : ses deux coins suivent les bords voisins.
      const i = drag.side, a = drag.q[i], c = drag.q[(i + 1) % 4], p = drag.q[(i + 3) % 4], n = drag.q[(i + 2) % 4], m = move(mid(a, c)), u = [c[0] - a[0], c[1] - a[1]], a2 = cross(m, u, p, [a[0] - p[0], a[1] - p[1]]), c2 = cross(m, u, n, [c[0] - n[0], c[1] - n[1]]); if (!a2 || !c2) return; const r = drag.q.map((z) => z.slice()); r[i] = clamp(a2); r[(i + 1) % 4] = clamp(c2); put(r);
    });
    const drop = (e) => { if (drag && e.pointerId === drag.id) { drag = null; lens.hidden = true; } }; box.addEventListener('pointerup', drop); box.addEventListener('pointercancel', drop); box.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
    // Au clavier : flèches sur un coin.
    box.addEventListener('keydown', (e) => { const i = e.target.dataset && e.target.dataset.i, s = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (i === undefined || !s) return; e.preventDefault(); const v = toView(q[i]), g = e.shiftKey ? 12 : 3, c = q.map((p) => p.slice()); c[i] = clamp(toPhoto([v[0] + s[0] * g, v[1] + s[1] * g])); put(c); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); end(null); });
    const ro = new ResizeObserver(fit); document.body.append(dlg); dlg.showModal(); ro.observe(box); img.onload = fit; img.onerror = () => { toast('La photo d\u2019origine ne peut pas être lue.'); end(null); }; img.src = src;
  });
}
