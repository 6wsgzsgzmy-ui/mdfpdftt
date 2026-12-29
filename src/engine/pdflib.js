// Seules les briques utiles de pdf-lib (modèle d'objets et lecture des fichiers) : l'app reste légère.
import PDFParser from '../../node_modules/@cantoo/pdf-lib/es/core/parser/PDFParser.js';
import PDFName from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFName.js';
import PDFNumber from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFNumber.js';
import PDFRawStream from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFRawStream.js';
import PDFRef from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFRef.js';

export { default as PDFContext } from '../../node_modules/@cantoo/pdf-lib/es/core/PDFContext.js';
export { default as PDFArray } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFArray.js';
export { default as PDFBool } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFBool.js';
export { default as PDFDict } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFDict.js';
export { default as PDFHexString } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFHexString.js';
export { default as PDFName } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFName.js';
export { default as PDFNull } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFNull.js';
export { default as PDFNumber } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFNumber.js';
export { default as PDFRawStream } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFRawStream.js';
export { default as PDFRef } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFRef.js';
export { default as PDFStream } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFStream.js';
export { default as PDFString } from '../../node_modules/@cantoo/pdf-lib/es/core/objects/PDFString.js';
export { decodePDFRawStream } from '../../node_modules/@cantoo/pdf-lib/es/core/streams/decode.js';

const LENGTH = PDFName.of('Length'), END = [101, 110, 100, 115, 116, 114, 101, 97, 109]; // « endstream »

/** Quand la longueur d'un flux est donnée par un autre objet, pdf-lib devine sa fin et peut perdre
 *  un octet : on reprend ici la longueur exacte une fois tout le fichier lu. */
class ExactParser extends PDFParser {
  constructor(bytes) { super(bytes, Infinity, false); this.raw = bytes; this.toCheck = []; this.from = -1; }
  findEndOfStreamFallback(p) { this.from = this.bytes.offset(); return super.findEndOfStreamFallback(p); }
  parseDictOrStream(ref) {
    const o = super.parseDictOrStream(ref);
    if (this.from >= 0) { if (o instanceof PDFRawStream && o.dict.get(LENGTH) instanceof PDFRef) this.toCheck.push([o, this.from]); this.from = -1; }
    return o;
  }
  async read() {
    const ctx = await this.parseDocument();
    for (const [st, a] of this.toCheck) {
      const L = ctx.lookup(st.dict.get(LENGTH)); if (!(L instanceof PDFNumber)) continue;
      const n = L.asNumber(); if (n === st.contents.length) continue;
      let q = a + n; while (q < this.raw.length && (this.raw[q] === 10 || this.raw[q] === 13 || this.raw[q] === 32)) q++;
      if (END.every((c, i) => this.raw[q + i] === c)) st.contents = this.raw.slice(a, a + n);
    }
    return ctx;
  }
}
export const readPdf = (bytes) => new ExactParser(bytes).read();
