// Démarrage, navigation entre écrans, mode hors ligne.
import { h, placeToast, toast } from './dom.js';
import { Editor } from './editor.js';
import { explain, isPdf, isPicture } from './files.js';
import { Home } from './home.js';
import { Merge } from './merge.js';
import { Review } from './review.js';
import { leaveScanner } from './scanner.js';
import * as store from './store.js';

const root = document.getElementById('app');
let screen = null, secret = '', goal = null, joined = { ids: [] }, here = null, prev = null;

const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
/** Retour aux documents : à l'écran d'où l'on vient si c'est lui, sinon directement au bon dossier. */
const goHome = (folder) => { const to = folder ? '#dossier/' + folder : ''; if (history.state && history.state.in && prev === to) { history.back(); return; } history.replaceState(null, '', to || location.pathname); route(); };
/** `to` : passage trouvé par une recherche, { page, words }. */
const openDoc = (id, password = '', to = null) => { secret = password; goal = to; go('#doc/' + id); };
const openPages = (id, to = null) => { goal = to; go('#pages/' + id); };

let nav = Promise.resolve();
function route() {
  leaveScanner();
  nav = nav.then(async () => {
    const hash = location.hash, old = screen; screen = null;
    if (old) await old.close();
    for (const d of document.querySelectorAll('dialog')) d.remove();
    if (hash !== here) { prev = here; here = hash; }
    if (hash) history.replaceState({ in: !!old }, '', hash);
    const m = /^#(doc|pages|dossier)\/(\w+)$/.exec(hash), kind = m && m[1], id = m && m[2];
    try {
      if (kind === 'doc') { const e = screen = new Editor(root, id, { password: secret, goal, home: () => goHome(e.info && e.info.folder) }); }
      else if (kind === 'pages') screen = new Review(root, id, { goal, home: goHome, openDoc: (x, k) => (k === 'pdf' ? openDoc(x) : openPages(x)) });
      else if (hash === '#fusion') { screen = new Merge(root, { ...joined, home: goHome, open: (x) => { history.replaceState({ in: false }, '', '#doc/' + x); route(); } }); joined = { ids: [] }; }
      else screen = new Home(root, { view: kind === 'dossier' ? { folder: id } : hash === '#corbeille' ? { trash: true } : {}, go: (x) => (x ? go(x) : goHome()), open: openDoc, review: (x, draft, to) => openPages(x, to), merge: (ids, folder) => { joined = { ids, folder }; go('#fusion'); }, status });
      secret = ''; goal = null; await screen.open(); placeToast();
    } catch (e) {
      console.error(e);
      if (hash) { toast(e.code === 'absent' ? (kind === 'dossier' ? 'Ce dossier n\u2019existe plus.' : 'Ce document n\u2019est plus dans l\u2019app.') : explain(e), { ms: 7000 }); history.replaceState(null, '', location.pathname); screen = null; setTimeout(route); }
    }
  });
}
window.addEventListener('hashchange', route);

// --- hauteur visible : la mise en page tient toujours au-dessus du clavier
const vv = window.visualViewport;
let full = 0;
function fit() {
  const H = vv ? vv.height : innerHeight, typing = /^(input|textarea)$/i.test(document.activeElement && document.activeElement.tagName) && document.activeElement.type !== 'color';
  full = Math.max(full, H);
  const kb = typing && H < full - 120;
  document.documentElement.style.setProperty('--vh', H + 'px');
  document.documentElement.style.setProperty('--vt', (kb && vv ? vv.offsetTop : 0) + 'px');
  document.documentElement.style.setProperty('--kbh', (vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0) + 'px');
  document.documentElement.classList.toggle('kb', kb);
  if (!kb && (window.scrollY || (vv && vv.offsetTop && !typing))) window.scrollTo(0, 0);
}
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
addEventListener('resize', fit); addEventListener('orientationchange', () => { full = 0; setTimeout(fit, 300); });
document.addEventListener('focusin', () => setTimeout(fit, 60)); document.addEventListener('focusout', () => setTimeout(fit, 60)); fit();

// --- hors ligne
let offline = 'non', foot = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function status(el) {
  if (el) foot = el; if (!foot) return;
  const line = { oui: 'Prêt à fonctionner hors ligne', attente: 'Préparation du mode hors ligne…', non: '' }[offline];
  foot.replaceChildren(...[line && h('p', { class: 'off ' + offline }, line), ios && !standalone && h('p', { class: 'muted' }, 'Pour l\u2019installer\u00a0: touchez Partager dans Safari, puis «\u00a0Sur l\u2019écran d\u2019accueil\u00a0». Ouvrez-la ensuite une première fois avec internet.')].filter(Boolean));
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  offline = 'attente';
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    navigator.serviceWorker.ready.then(() => { offline = 'oui'; status(); });
    const offer = (w) => toast('Une nouvelle version est prête.', { action: 'Mettre à jour', run: () => w.postMessage('maintenant'), ms: 0 });
    if (reg.waiting && had) offer(reg.waiting);
    // L'app reste souvent ouverte des jours sur l'iPhone : on regarde aussi au retour à l'écran.
    let seen = Date.now(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - seen > 36e5) { seen = Date.now(); reg.update().catch(() => {}); } });
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && had) offer(w); }); });
  }).catch((e) => { console.error(e); offline = 'non'; status(); });
  let once = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once) { once = true; location.reload(); } });
}

addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter((x) => isPdf(x) || isPicture(x)); if (f.length && screen instanceof Home) screen.take(f); });
document.addEventListener('gesturestart', (e) => e.preventDefault());

addEventListener('documents', () => { if (screen instanceof Home) screen.refresh(); });
store.sweep().catch((e) => console.warn(e));
route();
