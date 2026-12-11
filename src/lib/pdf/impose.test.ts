// The PDFium contract the worker's impose() relies on: ImportNPagesToOne puts cols × rows
// source pages on each sheet of the given size, blanks included.
import { describe, expect, it } from 'vitest';
import { bookletOrder } from '../edit/imposition';
import { loadPdfium, scratch } from './testkit';

describe('ImportNPagesToOne', () => {
  it('a 5-page booklet is 4 landscape sheet sides', async () => {
    const m = await loadPdfium();
    const src = m.FPDF_CreateNewDocument();
    for (let i = 0; i < 5; i++) m.FPDF_ClosePage(m.FPDFPage_New(src, i, 595, 842));
    const order = bookletOrder(5);
    const tmp = m.FPDF_CreateNewDocument();
    order.forEach((p, n) => {
      if (p < 0) m.FPDF_ClosePage(m.FPDFPage_New(tmp, n, 595, 842));
      else scratch(m, 4, (ptr) => (new Int32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, ptr, 1).set([p]), m.FPDF_ImportPagesByIndex(tmp, src, ptr, 1, n)));
    });
    expect(m.FPDF_GetPageCount(tmp)).toBe(8);
    const out = m.FPDF_ImportNPagesToOne(tmp, 842, 595, 2, 1);
    expect(out).toBeTruthy();
    expect(m.FPDF_GetPageCount(out)).toBe(4);
    const size = scratch(m, 8, (p) => (m.FPDF_GetPageSizeByIndexF(out, 0, p), [...new Float32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 2)]));
    expect(size[0]).toBeCloseTo(842);
    expect(size[1]).toBeCloseTo(595);
    for (const d of [out, tmp, src]) m.FPDF_CloseDocument(d);
  });
});
