import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, makeTextDoc } from './testkit';
import { listTextRuns } from './pageobjects';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

/** Build a document, run fn on its first page, and clean up. */
function withPage<T>(lines: Parameters<typeof makeTextDoc>[1], fn: (page: number) => T): T {
  const doc = makeTextDoc(m, lines);
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    return fn(page);
  } finally {
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  }
}

describe('listTextRuns', () => {
  it('lists two runs with text, bounds and font size', () => {
    const runs = withPage(
      [
        { text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 24 },
        { text: 'World', x: 100, y: 600, font: 'Helvetica', size: 12 },
      ],
      (page) => listTextRuns(m, page),
    );
    expect(runs.map((r) => r.text)).toEqual(['Hello', 'World']);
    expect(runs.map((r) => r.id)).toEqual([0, 1]);
    expect(runs[0].fontSize).toBeCloseTo(24);
    expect(runs[1].fontSize).toBeCloseTo(12);
    expect(runs[0].baseline.x).toBeCloseTo(72);
    expect(runs[0].baseline.y).toBeCloseTo(700);
    // Bounds are the glyph outlines, so they start a little right of the origin.
    expect(Math.abs(runs[0].bounds.left - 72)).toBeLessThan(4);
    expect(runs[0].bounds.right).toBeGreaterThan(runs[0].bounds.left + 20);
    expect(runs[0].bounds.top).toBeGreaterThan(runs[0].bounds.bottom);
    expect(runs[0].angle).toBeCloseTo(0);
    expect(runs[0].font.embedded).toBe(false);
    expect(runs[0].font.subset).toBe(false);
  });

  it('reports bold and serif for Times-Bold', () => {
    const [run] = withPage([{ text: 'Title', x: 72, y: 700, font: 'Times-Bold', size: 18 }], (page) => listTextRuns(m, page));
    expect(run.font.bold).toBe(true);
    expect(run.font.serif).toBe(true);
    expect(run.font.italic).toBe(false);
    expect(run.font.mono).toBe(false);
  });

  it('reports mono for Courier and italic for Times-Italic', () => {
    const [c, i] = withPage(
      [
        { text: 'a', x: 72, y: 700, font: 'Courier', size: 12 },
        { text: 'b', x: 72, y: 600, font: 'Times-Italic', size: 12 },
      ],
      (page) => listTextRuns(m, page),
    );
    expect(c.font.mono).toBe(true);
    expect(c.font.serif).toBe(false);
    expect(i.font.italic).toBe(true);
    expect(i.font.bold).toBe(false);
  });

  it('folds the matrix scale into fontSize', () => {
    const [a, b] = withPage(
      [
        { text: 'a', x: 0, y: 0, font: 'Helvetica', size: 1 },
        { text: 'b', x: 0, y: 0, font: 'Helvetica', size: 10 },
      ],
      (page) => {
        m.FPDFPageObj_Transform(m.FPDFPage_GetObject(page, 0), 12, 0, 0, 12, 0, 0);
        m.FPDFPageObj_Transform(m.FPDFPage_GetObject(page, 1), 2, 0, 0, 2, 0, 0);
        return listTextRuns(m, page);
      },
    );
    expect(a.fontSize).toBeCloseTo(12);
    expect(b.fontSize).toBeCloseTo(20);
  });

  it('reads fill colour', () => {
    const [run] = withPage([{ text: 'Red', x: 72, y: 700, font: 'Helvetica', size: 18 }], (page) => {
      m.FPDFPageObj_SetFillColor(m.FPDFPage_GetObject(page, 0), 200, 10, 30, 255);
      return listTextRuns(m, page);
    });
    expect(run.color).toEqual([200, 10, 30]);
  });

  it('skips invisible text', () => {
    const runs = withPage(
      [
        { text: 'Seen', x: 72, y: 700, font: 'Helvetica', size: 18 },
        { text: 'Hidden', x: 72, y: 600, font: 'Helvetica', size: 18 },
      ],
      (page) => {
        m.FPDFTextObj_SetTextRenderMode(m.FPDFPage_GetObject(page, 1), 3);
        return listTextRuns(m, page);
      },
    );
    expect(runs.map((r) => r.text)).toEqual(['Seen']);
  });

  it('reports angle of a text object rotated 90 degrees', () => {
    const [run] = withPage([{ text: 'Up', x: 72, y: 100, font: 'Helvetica', size: 18 }], (page) => {
      // Rotate about the page origin: a quarter turn counter-clockwise.
      m.FPDFPageObj_Transform(m.FPDFPage_GetObject(page, 0), 0, 1, -1, 0, 0, 0);
      return listTextRuns(m, page);
    });
    expect(run.angle).toBeCloseTo(Math.PI / 2);
    expect(run.fontSize).toBeCloseTo(18);
  });
});
