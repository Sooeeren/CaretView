// The annotations that hang off another one: its pop-up window (/Popup) and the replies that
// point back at it (/IRT, "in reply to"). Deleting an annotation must take these along, or
// the reply text and the pop-up stay in the file pointing at nothing; undoing the delete
// must bring them back, linked again. Kept out of the worker so tests can drive it.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { PdfRect } from './protocol';
import { createMem } from './wasmmem';

const POPUP = 16;

function readRect(m: WrappedPdfiumModule, annot: number): PdfRect {
  const mem = createMem(m);
  const p = mem.malloc(16);
  try {
    m.FPDFAnnot_GetRect(annot, p);
    const f = new Float32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 4);
    const [l, t, r, b] = f;
    return { left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) };
  } finally {
    mem.free(p);
  }
}

function writeRect(m: WrappedPdfiumModule, annot: number, r: PdfRect) {
  const mem = createMem(m);
  const p = mem.malloc(16);
  try {
    new Float32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 4).set([r.left, r.top, r.right, r.bottom]);
    m.FPDFAnnot_SetRect(annot, p);
  } finally {
    mem.free(p);
  }
}

/** The rectangle of an annotation's pop-up window, if it has one. */
export function popupRect(m: WrappedPdfiumModule, annot: number): PdfRect | undefined {
  const popup = m.FPDFAnnot_GetLinkedAnnot(annot, 'Popup');
  if (!popup) return undefined;
  try {
    return readRect(m, popup);
  } finally {
    m.FPDFPage_CloseAnnot(popup);
  }
}

/** Give an annotation a pop-up window again, linked both ways as PDF readers expect. */
export function addPopup(m: WrappedPdfiumModule, page: number, annot: number, rect: PdfRect): void {
  const popup = m.EPDFPage_CreateAnnot(page, POPUP);
  if (!popup) return; // a missing pop-up is cosmetic: readers make their own
  try {
    writeRect(m, popup, rect);
    m.EPDFAnnot_SetLinkedAnnot(popup, 'Parent', annot);
    m.EPDFAnnot_SetLinkedAnnot(annot, 'Popup', popup);
  } finally {
    m.FPDFPage_CloseAnnot(popup);
  }
}

/**
 * Indices on `page` of the annotations that reply to `parent`. Compared by position on the
 * page, not object number: an annotation written straight into /Annots has no number.
 */
export function replyIndices(m: WrappedPdfiumModule, page: number, parent: number): number[] {
  const target = m.FPDFPage_GetAnnotIndex(page, parent);
  if (target < 0) return [];
  const out: number[] = [];
  const n = m.FPDFPage_GetAnnotCount(page);
  for (let i = 0; i < n; i++) {
    const a = m.FPDFPage_GetAnnot(page, i);
    if (!a) continue;
    try {
      const irt = m.FPDFAnnot_GetLinkedAnnot(a, 'IRT');
      if (!irt) continue;
      if (m.FPDFPage_GetAnnotIndex(page, irt) === target) out.push(i);
      m.FPDFPage_CloseAnnot(irt);
    } finally {
      m.FPDFPage_CloseAnnot(a);
    }
  }
  return out;
}

/** Point a recreated reply back at its (recreated) parent. */
export function linkReply(m: WrappedPdfiumModule, reply: number, parent: number): boolean {
  return m.EPDFAnnot_SetLinkedAnnot(reply, 'IRT', parent);
}
