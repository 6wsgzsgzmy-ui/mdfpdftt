// Affichage des pages avec PDFium (WebAssembly) : le même rendu sur tous les appareils.
import { init } from '@embedpdf/pdfium';

export const ERR = { 1: 'inconnu', 2: 'fichier', 3: 'format', 4: 'motdepasse', 5: 'securite', 6: 'page' };

export class Pdfium {
  static async create(wasmBinary) {
    const m = await init({ wasmBinary });
    m.PDFiumExt_Init();
    return new Pdfium(m);
  }
  constructor(m) { this.m = m; this.x = m.pdfium; this.malloc = this.x.wasmExports.malloc; this.free = this.x.wasmExports.free; }

  /** Ouvre un document ; lève une erreur { code } si le fichier est illisible ou protégé. */
  open(bytes, password = '') {
    const p = this.malloc(bytes.length);
    if (!p) throw Object.assign(new Error('mémoire'), { code: 'memoire' });
    this.x.HEAPU8.set(bytes, p);
    const d = this.m.FPDF_LoadMemDocument(p, bytes.length, password);
    if (!d) { const e = this.m.FPDF_GetLastError(); this.free(p); throw Object.assign(new Error('PDFium ' + e), { code: ERR[e] || 'inconnu' }); }
    const o = { d, p, pages: this.m.FPDF_GetPageCount(d), cur: null, form: 0 };
    if (this.m.FPDF_GetFormType(d) > 0) { // champs de formulaire : dessinés à part par PDFium
      o.info = this.m.PDFiumExt_OpenFormFillInfo(); o.form = this.m.PDFiumExt_InitFormFillEnvironment(d, o.info);
      if (o.form) this.m.FPDF_SetFormFieldHighlightAlpha(o.form, 0);
    }
    return o;
  }
  leave(doc) { if (!doc.cur) return; if (doc.form) this.m.FORM_OnBeforeClosePage(doc.cur.h, doc.form); this.m.FPDF_ClosePage(doc.cur.h); doc.cur = null; }
  close(doc) {
    if (!doc || !doc.d) return;
    this.leave(doc);
    if (doc.form) this.m.PDFiumExt_ExitFormFillEnvironment(doc.form);
    this.m.FPDF_CloseDocument(doc.d); if (doc.info) this.m.PDFiumExt_CloseFormFillInfo(doc.info);
    this.free(doc.p); doc.d = 0; doc.form = 0;
  }

  security(doc) {
    const enc = this.m.EPDF_IsEncrypted(doc.d);
    const perm = this.m.FPDF_GetDocUserPermissions(doc.d) >>> 0, owner = enc && this.m.EPDF_IsOwnerUnlocked(doc.d);
    return { encrypted: !!enc, canEdit: !enc || !!owner || !!(perm & 8), canAssemble: !enc || !!owner || !!(perm & 8) || !!(perm & 1024) };
  }

  page(doc, i) {
    if (doc.cur && doc.cur.i === i) return doc.cur.h;
    this.leave(doc);
    const h = this.m.FPDF_LoadPage(doc.d, i);
    if (h && doc.form) this.m.FORM_OnAfterLoadPage(h, doc.form);
    doc.cur = h ? { i, h } : null;
    return h;
  }
  size(doc, i) { const h = this.page(doc, i); return h ? [this.m.FPDF_GetPageWidthF(h), this.m.FPDF_GetPageHeightF(h)] : [612, 792]; }

  /** Dessine la zone (x, y, w, h) en pixels de la page affichée à l'échelle `scale`. Renvoie du RVBA. */
  render(doc, i, scale, x, y, w, h) {
    const pg = this.page(doc, i);
    if (!pg) return null;
    const [pw, ph] = [this.m.FPDF_GetPageWidthF(pg), this.m.FPDF_GetPageHeightF(pg)];
    const W = Math.max(1, Math.round(pw * scale)), H = Math.max(1, Math.round(ph * scale));
    if (w === undefined) { x = 0; y = 0; w = W; h = H; }
    const ptr = this.malloc(w * h * 4);
    if (!ptr) throw Object.assign(new Error('mémoire'), { code: 'memoire' });
    const bmp = this.m.FPDFBitmap_CreateEx(w, h, 4, ptr, w * 4);
    this.m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
    this.m.FPDF_RenderPageBitmap(bmp, pg, -x, -y, W, H, 0, 0x01 | 0x10);
    if (doc.form) this.m.FPDF_FFLDraw(doc.form, bmp, pg, -x, -y, W, H, 0, 0x01 | 0x10);
    const out = new Uint8ClampedArray(this.x.HEAPU8.buffer, ptr, w * h * 4).slice();
    this.m.FPDFBitmap_Destroy(bmp); this.free(ptr);
    return { data: out, w, h };
  }

  /** Texte brut d'une page ; `bare` : il y a quelque chose à voir (image, tracé), mais pas de texte. */
  text(doc, i) {
    const pg = this.page(doc, i), t = pg && this.m.FPDFText_LoadPage(pg); let s = '';
    if (t) { const n = this.m.FPDFText_CountChars(t); if (n > 0) { const p = this.malloc(2 * n + 2), k = this.m.FPDFText_GetText(t, 0, n, p); s = new TextDecoder('utf-16le').decode(this.x.HEAPU8.slice(p, p + 2 * Math.max(0, k - 1))); this.free(p); } this.m.FPDFText_ClosePage(t); }
    s = s.replace(/\u0000/g, '').replace(/[\ufffe\u0002\u00ad]\s*/g, '').replace(/\r\n?/g, '\n').trim(); return { text: s, bare: s.replace(/\s/g, '').length < 8 && !!pg && this.m.FPDFPage_CountObjects(pg) > 0 };
  }

  /** Réécrit le document (sans chiffrement) : sert à ouvrir un PDF protégé dont on a le mot de passe, ou à réparer un fichier abîmé. */
  rewrite(doc) {
    this.m.EPDF_RemoveEncryption(doc.d);
    const w = this.m.PDFiumExt_OpenFileWriter();
    this.m.FPDF_SaveWithVersion(doc.d, w, 3, 17);
    const n = this.m.PDFiumExt_GetFileWriterSize(w), p = this.malloc(n);
    this.m.PDFiumExt_GetFileWriterData(w, p, n);
    const out = this.x.HEAPU8.slice(p, p + n);
    this.free(p); this.m.PDFiumExt_CloseFileWriter(w);
    return out;
  }
}
