// Petite boîte à outils DOM, icônes, feuilles et messages.
export function h(tag, attrs, ...kids) {
  const svg = tag === 'svg' || tag === 'path' || tag === 'polygon' || tag === 'g' || tag === 'circle';
  const e = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (k === 'class') e.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k in e && !svg && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

const P = {
  back: 'M15 4l-8 8 8 8', undo: 'M9 5L4 10l5 5M4 10h10a6 6 0 010 12h-3', redo: 'M15 5l5 5-5 5M20 10H10a6 6 0 000 12h3',
  share: 'M12 15V3M7.5 7L12 2.8 16.5 7M7 11H5v10h14V11h-2', text: 'M5 7V4.5h14V7M12 4.5v15M9 19.5h6', image: 'M3.5 5h17v14h-17zM3.5 16l5-5 4 4 3-3 5 5M15.5 9.2h.01',
  cover: 'M4 7h16v10H4zM4.5 14l7-7M9 17L19 7M15.5 17l4.5-4.5', pages: 'M8 3.5h11v14H8zM5 7v13.5h10.5', plus: 'M12 5v14M5 12h14', trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.2 11v5.5M13.8 11v5.5',
  edit: 'M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19zM14 6.5l3.5 3.5', rotate: 'M19 5v5h-5M18.6 10A7.5 7.5 0 1019.5 14', swap: 'M4 8h13M13.5 4.5L17 8l-3.5 3.5M20 16H7M10.5 12.5L7 16l3.5 3.5',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01', close: 'M6 6l12 12M18 6L6 18', check: 'M4.5 12.5l5 5 10-11', grip: 'M5 9h14M5 15h14', merge: 'M7 3.5v5c0 3 5 3.5 5 7v5M17 3.5v5c0 3-5 3.5-5 7', folder: 'M3.5 6.5h6l2 2.5h9v10h-17z',
  left: 'M4 6h16M4 11h10M4 16h16M4 21h10', center: 'M4 6h16M7 11h10M4 16h16M7 21h10', right: 'M4 6h16M10 11h10M4 16h16M10 21h10', justify: 'M4 6h16M4 11h16M4 16h16M4 21h16',
  style: 'M5.5 16L11 3.5h2L18.5 16M7.8 11.5h8.4M4 20.5h16',
  frame: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', minus: 'M5 12h14', down: 'M6 9.5l6 6 6-6',
  scan: 'M4 8.5V5.5A1.5 1.5 0 015.5 4h3M15.5 4h3A1.5 1.5 0 0120 5.5v3M20 15.5v3a1.5 1.5 0 01-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 014 18.5v-3M3.5 12h17',
  crop: 'M7 3v14h14M3 7h14v14', flash: 'M13 3L5.5 13.5H11L10 21l8-11h-5.5z', search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.3 15.3L20.5 20.5', list: 'M9 6h11.5M9 12h11.5M9 18h11.5M4 6h.01M4 12h.01M4 18h.01', grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  sort: 'M7.5 5v14M4 15.5L7.5 19l3.5-3.5M16.5 19V5M13 8.5L16.5 5 20 8.5', restore: 'M4.5 4.5v5h5M5 9.2A7.6 7.6 0 1112 19.6', newfolder: 'M3.5 6.5h6l2 2.5h9v10h-17zM12 11.3v5.4M9.3 14h5.4', move: 'M3.5 6.5h6l2 2.5h9v10h-17zM8.5 14h6.5M12.6 11.5L15.2 14l-2.6 2.5', letters: 'M6 3.5h8.5L19 8v12.5H6zM14 3.8V8.3h4.7M9 12h7M9 15h7M9 18h4', copy: 'M9 8.5h10.5v12H9zM15 8.5v-5H4.5v12H9', tofiles: 'M3.5 6.5h6l2 2.5h9v10h-17zM12 11.2v5.4M9.5 14.2L12 16.7l2.5-2.5',
  wand: 'M4.5 19.5L14 10M16.5 3.5v4M14.5 5.5h4M19.5 10.5v3M18 12h3M9 4v3M7.5 5.5h3',
};
export const icon = (n, size = 24) => h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'ic' + (n === 'more' ? ' dots' : '') }, h('path', { d: P[n] }));
export const btn = (label, o = {}) => h('button', { type: 'button', class: o.class || 'btn', 'aria-label': o.aria, title: o.aria, disabled: o.disabled, on: { click: o.click } }, o.icon && icon(o.icon, o.size), label && h('span', {}, label));

let toastTimer;
/** Au-dessus des boutons du bas de l'écran affiché, et par-dessus une éventuelle feuille ouverte. */
export function placeToast() {
  const bar = Array.from(document.querySelectorAll('.typer, .tools, .foot, .cam footer')).filter((e) => e.offsetParent !== null && e.offsetHeight).pop();
  document.getElementById('toast').style.bottom = (bar ? Math.min(innerHeight * 0.6, innerHeight - bar.getBoundingClientRect().top) : 20) + 12 + 'px';
}
export function hideToast() { const t = document.getElementById('toast'); clearTimeout(toastTimer); t.hidden = true; try { if (t.hidePopover) t.hidePopover(); } catch { /* déjà fermé */ } }
/** Message bref en bas d'écran, avec une action facultative. */
export function toast(msg, { action, run, ms = 4200, tone } = {}) {
  const t = document.getElementById('toast');
  clearTimeout(toastTimer);
  t.replaceChildren(h('p', {}, msg), action ? h('button', { type: 'button', on: { click: () => { hideToast(); run(); } } }, action) : '');
  placeToast();
  t.dataset.tone = tone || ''; t.hidden = false;
  if (t.showPopover) { try { t.hidePopover(); } catch { /* déjà fermé */ } try { t.showPopover(); } catch { /* affichage simple */ } }
  if (ms) toastTimer = setTimeout(hideToast, ms);
}

/** Feuille modale. `build(close)` renvoie le contenu ; la promesse donne la valeur passée à close. */
export function sheet(title, build, { cancel = 'Fermer', wide = false } = {}) {
  hideToast();
  return new Promise((resolve) => {
    let done = false;
    const close = (v) => { if (done) return; done = true; dlg.classList.add('out'); const end = () => { dlg.close(); dlg.remove(); }; matchMedia('(prefers-reduced-motion: reduce)').matches ? end() : setTimeout(end, 170); resolve(v); };
    const dlg = h('dialog', { class: 'sheet' + (wide ? ' wide' : ''), 'aria-label': title }, h('header', {}, h('h2', {}, title), h('button', { type: 'button', class: 'link', on: { click: () => close(undefined) } }, cancel)));
    dlg.append(h('div', { class: 'body' }, build(close)));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(undefined); });
    document.body.append(dlg); dlg.showModal();
  });
}

/** Choix exclusif, en boutons accolés. */
export function segment(label, choices, value, change) {
  const box = h('div', { class: 'seg wide', role: 'group', 'aria-label': label }); const set = (v) => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === v)); };
  box.append(...choices.map(([v, l]) => h('button', { type: 'button', 'data-v': v, on: { click: () => { if (box.querySelector('[aria-pressed=true]')?.dataset.v === v) return; set(v); change(v); } } }, l))); set(value); box.set = set; return box;
}

export const confirmSheet = (title, text, yes, danger = false) => sheet(title, (close) => [h('p', {}, text), h('button', { type: 'button', class: 'big ' + (danger ? 'danger' : 'primary'), on: { click: () => close(true) } }, yes)], { cancel: 'Annuler' });

export function askText(title, { label, value = '', ok = 'OK', type = 'text', note, error } = {}) {
  return sheet(title, (close) => {
    const inp = h('input', { type, value, 'aria-label': label || title, autocomplete: 'off', autocapitalize: type === 'password' ? 'off' : 'sentences', spellcheck: 'false', enterkeyhint: 'done' });
    setTimeout(() => { inp.focus(); if (type === 'text') inp.select(); }, 60);
    return h('form', { on: { submit: (e) => { e.preventDefault(); close(inp.value); } } }, note && h('p', {}, note), error && h('p', { class: 'err', role: 'alert' }, error), h('label', { class: 'field' }, label && h('span', {}, label), inp), h('button', { type: 'submit', class: 'big primary' }, ok));
  }, { cancel: 'Annuler' });
}

export const fmtSize = (n) => (n < 1024 * 1000 ? Math.max(1, Math.round(n / 1024)) + ' Ko' : (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo');
export const plural = (n, a, b = a + 's') => `${n.toLocaleString('fr-FR')} ${n > 1 ? b : a}`;
export function when(t) {
  const d = new Date(t), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const k = Math.round((day(now) - day(d)) / 864e5);
  if (k === 0) return 'aujourd\u2019hui à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (k === 1) return 'hier';
  return 'le ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** Dessine une image RVBA reçue du moteur. */
export function paint(canvas, im) {
  if (canvas.width !== im.w) canvas.width = im.w;
  if (canvas.height !== im.h) canvas.height = im.h;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.w, im.h), 0, 0);
}

// --- choix de fichiers
/** Place du dernier bouton touché. iOS ouvre son menu (Photothèque, Prendre une photo, Choisir) contre le champ de fichier : ce champ, invisible, est donc posé sur le bouton. */
let spot = null;
if (typeof document !== 'undefined') document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button, a, label'); if (b) { const r = b.getBoundingClientRect(); spot = { left: r.left, top: r.top, width: r.width, height: r.height, at: performance.now() }; } }, true);
/** Ouvre le choix de fichiers d'iOS. `attrs` : attributs du champ (accept, multiple, capture…). Renvoie les fichiers, ou null si on renonce. */
export const pickInput = (attrs) => new Promise((resolve) => {
  const at = spot && spot.width && performance.now() - spot.at < 4000 ? spot : { left: innerWidth / 2 - 22, top: innerHeight - 90, width: 44, height: 44 }, px = (v) => v + 'px';
  const i = h('input', { type: 'file', ...attrs, tabindex: '-1', 'aria-hidden': 'true', style: { position: 'fixed', left: px(at.left), top: px(at.top), width: px(at.width), height: px(at.height), 'min-width': '0', 'min-height': '0', 'max-width': 'none', margin: '0', padding: '0', border: '0', 'box-sizing': 'border-box', opacity: '0', 'pointer-events': 'none' } });
  i.addEventListener('change', () => { resolve(Array.from(i.files)); i.remove(); }); i.addEventListener('cancel', () => { resolve(null); i.remove(); });
  (Array.from(document.querySelectorAll('dialog[open]')).pop() || document.body).append(i);
  const r = i.getBoundingClientRect(); if (Math.abs(r.left - at.left) + Math.abs(r.top - at.top) > 1) { i.style.left = px(2 * at.left - r.left); i.style.top = px(2 * at.top - r.top); } // dans une feuille, la place se compte parfois depuis la feuille
  i.click();
});
export const pickFiles = async (accept, multiple = false) => (await pickInput({ accept, multiple })) || [];
