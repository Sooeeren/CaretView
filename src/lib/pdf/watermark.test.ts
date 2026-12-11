// Watermarks are page content: they must render, survive a save, carry the Watermark
// artifact mark, and come off again by id (undo) without touching anything else.
import { describe, expect, it } from 'vitest';
import { addWatermark, bandLength, hasWatermark, removeWatermark, type WatermarkSpec } from './watermark';
import { loadPdfium, makeTextDoc, openDoc, renderPage, saveDoc } from './testkit';

const text: WatermarkSpec = { id: 'wm1', text: 'DRAFT', color: [200, 0, 0], opacity: 0.3, scale: 0.8, angle: 45 };

/** Mean of the red minus blue channel over the page: > 0 once red ink is drawn. */
function redness(px: Uint8Array) {
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i + 2] - px[i];
  return sum / (px.length / 4);
}

describe('bandLength', () => {
  it('is the width level, the diagonal at its own angle', () => {
    expect(bandLength(600, 800, 0)).toBeCloseTo(600);
    expect(bandLength(600, 800, Math.PI / 2)).toBeCloseTo(800);
    const diag = Math.atan2(800, 600);
    expect(bandLength(600, 800, diag)).toBeCloseTo(1000);
  });
});

describe('text watermark', () => {
  it('draws, saves with its mark, and comes off by id', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, [{ text: 'Body text', x: 72, y: 700, font: 'Helvetica', size: 12 }]);
    let page = m.FPDF_LoadPage(doc, 0);
    const before = m.FPDFPage_CountObjects(page);
    const plain = redness(renderPage(m, page, 153, 198));
    addWatermark(m, doc, page, text);
    expect(m.FPDFPage_CountObjects(page)).toBe(before + 1);
    // renderPage gives BGRA; red ink raises the R (index 2) channel against blue.
    expect(redness(renderPage(m, page, 153, 198))).toBeGreaterThan(plain + 0.5);
    m.FPDF_ClosePage(page);

    const re = openDoc(m, saveDoc(m, doc));
    page = m.FPDF_LoadPage(re.doc, 0);
    expect(hasWatermark(m, page, 'wm1')).toBe(true);
    expect(removeWatermark(m, page, 'wm1')).toBe(1);
    expect(m.FPDFPage_CountObjects(page)).toBe(before);
    expect(removeWatermark(m, page, 'wm1')).toBe(0);
    m.FPDF_ClosePage(page);
    re.close();
    m.FPDF_CloseDocument(doc);
  });

  it('goes behind the content when asked', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, [{ text: 'Body', x: 72, y: 700, font: 'Helvetica', size: 12 }]);
    const page = m.FPDF_LoadPage(doc, 0);
    addWatermark(m, doc, page, { ...text, id: 'under', behind: true });
    expect(hasWatermark(m, page, 'under')).toBe(true);
    const first = m.FPDFPage_GetObject(page, 0);
    expect(m.FPDFPageObj_CountMarks(first)).toBeGreaterThan(0);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });
});

describe('picture watermark', () => {
  it('draws a picture centred on the page', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, []);
    const page = m.FPDF_LoadPage(doc, 0);
    const pixels = new Uint8Array(4 * 4 * 4).fill(255);
    for (let i = 0; i < pixels.length; i += 4) pixels[i + 1] = pixels[i + 2] = 0; // red
    addWatermark(m, doc, page, { id: 'pic', image: { pixels, width: 4, height: 4 }, color: [0, 0, 0], opacity: 1, scale: 0.5, angle: 0 });
    const obj = m.FPDFPage_GetObject(page, m.FPDFPage_CountObjects(page) - 1);
    const b = new Float32Array(4);
    const p = m.pdfium.wasmExports.malloc(16);
    m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12);
    b.set(new Float32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 4));
    m.pdfium.wasmExports.free(p);
    expect((b[0] + b[2]) / 2).toBeCloseTo(306, 0);
    expect((b[1] + b[3]) / 2).toBeCloseTo(396, 0);
    expect(b[2] - b[0]).toBeCloseTo(306, 0);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });
});
