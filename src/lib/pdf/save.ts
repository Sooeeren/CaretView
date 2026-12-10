// Saving a document as an incremental update.
//
// The wrapper's PDFiumExt_SaveAsCopy takes no flags, so it can only rewrite the whole file.
// FPDF_SaveAsCopy takes flags, but wants a FPDF_FILEWRITE struct ({ int version; WriteBlock })
// whose callback we have to supply ourselves: a JS function registered with addFunction.
// With FPDF_INCREMENTAL, PDFium copies the original bytes unchanged and appends only the
// changed objects, a new xref and a trailer. The original bytes are what a digital signature
// hashes (its /ByteRange), so keeping them byte-identical keeps the signature intact.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem } from './wasmmem';

const FPDF_INCREMENTAL = 1;

/** Save as an incremental update: the output starts with the exact bytes the document was loaded from. */
export function saveIncremental(m: WrappedPdfiumModule, doc: number): Uint8Array {
  const mem = createMem(m);
  const heap = () => (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const chunks: Uint8Array[] = [];
  let total = 0;
  // int WriteBlock(FPDF_FILEWRITE*, const void* data, unsigned long size): non-zero means success.
  const writeBlock = m.pdfium.addFunction((_self: number, data: number, size: number) => {
    chunks.push(heap().slice(data, data + size));
    total += size;
    return 1;
  }, 'iiii');
  const writer = mem.malloc(8);
  try {
    m.pdfium.setValue(writer, 1, 'i32'); // version
    m.pdfium.setValue(writer + 4, writeBlock, 'i32');
    if (!m.FPDF_SaveAsCopy(doc, writer, FPDF_INCREMENTAL)) throw new Error('Save failed');
  } finally {
    mem.free(writer);
    m.pdfium.removeFunction(writeBlock);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * The strictest DocMDP permission among the document's certification signatures: 1 allows no
 * changes, 2 form filling and signing, 3 also annotations. 0 when no signature certifies it.
 */
export function docMdp(m: WrappedPdfiumModule, doc: number): 0 | 1 | 2 | 3 {
  let p = 0;
  const n = m.FPDF_GetSignatureCount(doc);
  for (let i = 0; i < n; i++) {
    const sig = m.FPDF_GetSignatureObject(doc, i);
    const v = sig ? m.FPDFSignatureObj_GetDocMDPPermission(sig) : 0;
    if (v >= 1 && v <= 3 && (p === 0 || v < p)) p = v;
  }
  return p as 0 | 1 | 2 | 3;
}
