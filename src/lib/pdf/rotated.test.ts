// Review Focus 2: on a page with /Rotate, the Edit Text outlines and the inline editor must
// sit on the text. Both place themselves with coords.ts, so check coords.ts against PDFium's
// own page-to-device transform (what renders the page), then reword a line on such a page.
import { describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, makeTextDoc, openDoc, saveDoc, scratch } from './testkit';
import { applyLineOp, emptyObjectTrash, listTextRuns, type ObjectTrash } from './pageobjects';
import { groupRuns, type TextLine } from '../edit/textlines';
import { displaySize, pageToView, type PageGeometry, type Rotation } from './coords';
import type { EditOp } from './protocol';

const SCALE = 4; // device pixels per point: PDFium rounds to whole pixels, so work large
const BOX = { left: 0, bottom: 0, right: 612, top: 792 };

/** A one-line document whose page carries /Rotate 90 * r, saved and reopened. */
function rotatedDoc(m: WrappedPdfiumModule, r: Rotation) {
  const doc = makeTextDoc(m, [{ text: 'Hello rotated page', x: 72, y: 700, font: 'Helvetica', size: 18 }]);
  const page = m.FPDF_LoadPage(doc, 0);
  m.FPDFPage_SetRotation(page, r);
  m.FPDF_ClosePage(page);
  const bytes = saveDoc(m, doc);
  m.FPDF_CloseDocument(doc);
  return openDoc(m, bytes);
}

function withPage<T>(m: WrappedPdfiumModule, doc: number, fn: (page: number) => T): T {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    return fn(page);
  } finally {
    m.FPDF_ClosePage(page);
  }
}

/** Where PDFium draws a user-space point, in device pixels at SCALE. */
function device(m: WrappedPdfiumModule, page: number, g: PageGeometry, x: number, y: number) {
  const { width, height } = displaySize(g);
  return scratch(m, 8, (p) => {
    expect(m.FPDF_PageToDevice(page, 0, 0, Math.round(width * SCALE), Math.round(height * SCALE), 0, x, y, p, p + 4)).toBeTruthy();
    const v = new Int32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 2);
    return { x: v[0], y: v[1] };
  });
}

const line = (m: WrappedPdfiumModule, page: number): TextLine => groupRuns(listTextRuns(m, page))[0];

describe.each([0, 1, 2, 3] as Rotation[])('page with /Rotate %i', (r) => {
  const g: PageGeometry = { box: BOX, rotation: r };

  it('coords.ts puts the line where PDFium draws it', async () => {
    const m = await loadPdfium();
    const re = rotatedDoc(m, r);
    withPage(m, re.doc, (page) => {
      expect(m.FPDFPage_GetRotation(page)).toBe(r);
      const l = line(m, page);
      const b = l.bounds;
      for (const [x, y] of [[b.left, b.bottom], [b.right, b.top], [b.left, b.top], [l.baseline.x, l.baseline.y]]) {
        const ours = pageToView(g, { x, y }, SCALE);
        const theirs = device(m, page, g, x, y);
        expect(Math.abs(ours.x - theirs.x), `x of (${x}, ${y})`).toBeLessThanOrEqual(1);
        expect(Math.abs(ours.y - theirs.y), `y of (${x}, ${y})`).toBeLessThanOrEqual(1);
      }
    });
    re.close();
  });

  it("the editor's baseline angle matches the page's turn", async () => {
    // TextLineEditor rotates itself by the screen direction of the line's baseline.
    const m = await loadPdfium();
    const re = rotatedDoc(m, r);
    withPage(m, re.doc, (page) => {
      const l = line(m, page);
      const ahead = { x: l.baseline.x + 100 * Math.cos(l.angle), y: l.baseline.y + 100 * Math.sin(l.angle) };
      const a = device(m, page, g, l.baseline.x, l.baseline.y);
      const b = device(m, page, g, ahead.x, ahead.y);
      const o = pageToView(g, l.baseline, SCALE);
      const p = pageToView(g, ahead, SCALE);
      const theirs = Math.atan2(b.y - a.y, b.x - a.x);
      const ours = Math.atan2(p.y - o.y, p.x - o.x);
      expect(Math.cos(ours - theirs)).toBeCloseTo(1, 4);
      // A quarter turn clockwise per step of /Rotate (y grows down on screen).
      expect(Math.cos(ours - (r * Math.PI) / 2)).toBeCloseTo(1, 4);
    });
    re.close();
  });

  it('a reworded line keeps its place and the page keeps its rotation after saving', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    let re = rotatedDoc(m, r);
    const before = withPage(m, re.doc, (page) => line(m, page));
    const op: EditOp = { type: 'setLineText', page: 0, runIds: before.runIds, expect: [...before.runTexts], text: 'Hello turned page' };
    withPage(m, re.doc, (page) => applyLineOp(m, re.doc, page, op as Extract<EditOp, { type: 'setLineText' }>, trash));
    const bytes = saveDoc(m, re.doc);
    re.close();
    re = openDoc(m, bytes);
    withPage(m, re.doc, (page) => {
      expect(m.FPDFPage_GetRotation(page)).toBe(r);
      const after = line(m, page);
      expect(after.text).toBe('Hello turned page');
      expect(after.baseline.x).toBeCloseTo(before.baseline.x, 1);
      expect(after.baseline.y).toBeCloseTo(before.baseline.y, 1);
      expect(after.angle).toBeCloseTo(before.angle, 3);
      expect(after.fontSize).toBeCloseTo(before.fontSize, 1);
    });
    re.close();
    emptyObjectTrash(m, trash);
  });
});
