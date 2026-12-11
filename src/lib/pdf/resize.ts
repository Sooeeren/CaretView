// Convert every page to one paper size: each page becomes a Form XObject, scaled to fit the
// new sheet and centred. (FPDF_ImportNPagesToOne would do this, but with a 1 × 1 grid PDFium
// takes a shortcut and copies the pages unchanged.) Annotations aren't carried over, as with
// N-up: flatten first to keep them.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem } from './wasmmem';

/**
 * Fit a w × h box into a W × H sheet: scale, then the offset that centres it. Pure, for tests.
 */
export function fitCentred(w: number, h: number, W: number, H: number): { k: number; dx: number; dy: number } {
  const k = Math.min(W / w, H / h);
  return { k, dx: (W - w * k) / 2, dy: (H - h * k) / 2 };
}

/**
 * A new document holding `src`'s pages, each on a `width` × `height` sheet (as shown, so a
 * rotated page gets a turned sheet with the same /Rotate). Caller closes the returned doc.
 */
export function resizeDocument(m: WrappedPdfiumModule, src: number, width: number, height: number): number {
  const mem = createMem(m);
  const out = m.FPDF_CreateNewDocument();
  if (!out) throw new Error("Couldn't create the resized document");
  try {
    for (let i = 0, n = m.FPDF_GetPageCount(src); i < n; i++) {
      const page = m.FPDF_LoadPage(src, i);
      if (!page) throw new Error(`Couldn't read page ${i + 1}`);
      let box: number[];
      let rotation: number;
      try {
        box = mem.scratch(16, (p) => (m.FPDFPage_GetMediaBox(page, p, p + 4, p + 8, p + 12) ? [...mem.f32(p, 4)] : [0, 0, m.FPDF_GetPageWidthF(page), m.FPDF_GetPageHeightF(page)]));
        rotation = m.FPDFPage_GetRotation(page);
      } finally {
        m.FPDF_ClosePage(page);
      }
      const [left, bottom, right, top] = box;
      const turned = rotation % 2 === 1;
      // The sheet in the page's own (unrotated) space; /Rotate then turns it as before.
      const [W, H] = turned ? [height, width] : [width, height];
      const xobj = m.FPDF_NewXObjectFromPage(out, src, i);
      if (!xobj) throw new Error(`Couldn't copy page ${i + 1}`);
      try {
        const sheet = m.FPDFPage_New(out, i, W, H);
        try {
          const form = m.FPDF_NewFormObjectFromXObject(xobj);
          const { k, dx, dy } = fitCentred(right - left, top - bottom, W, H);
          // The XObject keeps the page's own coordinates: move its MediaBox corner to 0,0 first.
          m.FPDFPageObj_Transform(form, k, 0, 0, k, dx - left * k, dy - bottom * k);
          m.FPDFPage_InsertObject(sheet, form);
          if (rotation) m.FPDFPage_SetRotation(sheet, rotation);
          if (!m.FPDFPage_GenerateContent(sheet)) throw new Error(`Couldn't draw page ${i + 1}`);
        } finally {
          m.FPDF_ClosePage(sheet);
        }
      } finally {
        m.FPDF_CloseXObject(xobj);
      }
    }
    return out;
  } catch (e) {
    m.FPDF_CloseDocument(out);
    throw e;
  }
}
