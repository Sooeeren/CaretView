import { describe, expect, it } from 'vitest';
import { fitCentred, resizeDocument } from './resize';
import { loadPdfium, makeObjectDoc, renderPage, scratch } from './testkit';

describe('fitCentred', () => {
  it('scales to fit and centres the leftover', () => {
    expect(fitCentred(100, 50, 200, 200)).toEqual({ k: 2, dx: 0, dy: 50 });
  });
});

describe('resizeDocument', () => {
  it('puts each page on the new sheet, content scaled into place', async () => {
    const m = await loadPdfium();
    const src = makeObjectDoc(m); // red rect at 300,400 (80 × 60)
    const size = scratch(m, 8, (p) => (m.FPDF_GetPageSizeByIndexF(src, 0, p), [...new Float32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 2)]));
    const [W, H] = [size[0] * 2, size[1]]; // a wide sheet: the page fits by height, centred across
    const out = resizeDocument(m, src, W, H);
    const page = m.FPDF_LoadPage(out, 0);
    expect(m.FPDF_GetPageWidthF(page)).toBeCloseTo(W);
    expect(m.FPDF_GetPageHeightF(page)).toBeCloseTo(H);
    // k = 1, dx = size[0] / 2: the rect's centre moves right by half a page width.
    const pw = Math.round(W);
    const ph = Math.round(H);
    const px = renderPage(m, page, pw, ph);
    const at = (x: number, y: number) => {
      const i = (Math.round(ph - y) * pw + Math.round(x)) * 4;
      return [px[i + 2], px[i + 1], px[i]]; // BGRA → RGB
    };
    expect(at(340 + size[0] / 2, 430)).toEqual([255, 0, 0]);
    expect(at(340, 430)).toEqual([255, 255, 255]);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(out);
    m.FPDF_CloseDocument(src);
  });

  it('keeps a rotated page rotated on a turned sheet', async () => {
    const m = await loadPdfium();
    const src = makeObjectDoc(m);
    const p0 = m.FPDF_LoadPage(src, 0);
    m.FPDFPage_SetRotation(p0, 1);
    m.FPDF_ClosePage(p0);
    const out = resizeDocument(m, src, 842, 595); // landscape as shown
    const page = m.FPDF_LoadPage(out, 0);
    expect(m.FPDFPage_GetRotation(page)).toBe(1);
    expect(m.FPDF_GetPageWidthF(page)).toBeCloseTo(842); // shown size
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(out);
    m.FPDF_CloseDocument(src);
  });
});
