// Paragraph reflow, run the way the worker runs it: planReflow's line ops applied in order as
// one step (applyBatch), and their inverses newest first to undo.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, makeTextDoc, openDoc, saveDoc } from './testkit';
import { applyAddPageText, applyAddTextLine, applyLineOp, applyRemovePageText, applyRemoveTextLine, emptyObjectTrash, listTextRuns, planReflow, type ObjectTrash } from './pageobjects';
import { readFileSync } from 'node:fs';
import { heap } from './testkit';
import type { EditOp } from './protocol';
import { groupRuns, type TextLine } from '../edit/textlines';
import { findParagraphs, type Paragraph } from '../edit/paragraphs';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

const trash: ObjectTrash = new Map();

/** The bundled Plex loaded into `doc` as a CID font (its bytes stay allocated for the test run). */
const plexBytes = readFileSync(new URL('./fonts/IBMPlexSans-Regular.ttf', import.meta.url));
const unicodeFonts = new Map<number, number>();
function unicode(doc: number): number {
  let f = unicodeFonts.get(doc);
  if (f) return f;
  const ptr = m.pdfium.wasmExports.malloc(plexBytes.length);
  heap(m).set(plexBytes, ptr);
  f = m.FPDFText_LoadFont(doc, ptr, plexBytes.length, 2, true);
  unicodeFonts.set(doc, f);
  return f;
}
afterEach(() => emptyObjectTrash(m, trash));

/** Apply one op the way the worker's apply() would; returns its inverse. */
function apply(doc: number, op: EditOp): EditOp {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    if (op.type === 'batch') return batch(doc, op.ops);
    if (op.type === 'reflowParagraph') return batch(doc, planReflow(m, doc, page, op, () => crypto.randomUUID()));
    if (op.type === 'addTextLine') return applyAddTextLine(m, doc, page, op).inverse;
    if (op.type === 'addPageText') return applyAddPageText(m, doc, page, op, () => unicode(doc)).inverse;
    if (op.type === 'removePageText') return applyRemovePageText(m, page, op).inverse;
    if (op.type === 'removeTextLine') return applyRemoveTextLine(m, page, op).inverse;
    if (op.type === 'setLineText' || op.type === 'restoreLine') return applyLineOp(m, doc, page, op, trash).inverse;
    throw new Error(`not handled here: ${op.type}`);
  } finally {
    m.FPDF_ClosePage(page);
  }
}
function batch(doc: number, ops: EditOp[]): EditOp {
  const inv: EditOp[] = [];
  for (const o of ops) inv.push(apply(doc, o));
  return { type: 'batch', page: 0, ops: inv.reverse() };
}

function linesOf(doc: number): TextLine[] {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    return groupRuns(listTextRuns(m, page));
  } finally {
    m.FPDF_ClosePage(page);
  }
}

const reflow = (p: Paragraph, text: string): EditOp => ({
  type: 'reflowParagraph',
  page: 0,
  lines: p.lines.map((l) => ({ runIds: l.runIds, expect: l.runTexts })),
  text,
  firstLeft: p.firstLeft,
  left: p.left,
  right: p.right,
  leading: p.leading,
});

/** A heading and a three-line paragraph of 12 pt Helvetica at 14 pt leading, 72 pt from the left. */
function paragraphDoc(): number {
  return makeTextDoc(m, [
    { text: 'A heading', x: 72, y: 740, font: 'Helvetica-Bold', size: 18 },
    { text: 'The quick brown fox jumps over the lazy dog and', x: 72, y: 700, font: 'Helvetica', size: 12 },
    { text: 'keeps running across the field until the sun goes', x: 72, y: 686, font: 'Helvetica', size: 12 },
    { text: 'down behind the hills.', x: 72, y: 672, font: 'Helvetica', size: 12 },
  ]);
}

describe('paragraph reflow', () => {
  it('wraps longer text onto more lines at the same leading, font and left edge', () => {
    const doc = paragraphDoc();
    const [p] = findParagraphs(linesOf(doc));
    expect(p.lines).toHaveLength(3);
    const longer = `${p.text} Then it rests, and in the morning it runs all the way back home again, tired but happy.`;
    const inverse = apply(doc, reflow(p, longer));

    const after = linesOf(doc);
    const body = after.filter((l) => l.font.name === 'Helvetica');
    expect(body.length).toBeGreaterThan(3);
    expect(body.map((l) => l.text).join(' ')).toBe(longer);
    body.forEach((l, i) => {
      expect(l.baseline.x).toBeCloseTo(72, 1);
      expect(l.baseline.y).toBeCloseTo(700 - 14 * i, 1);
      expect(l.fontSize).toBeCloseTo(12, 1);
      expect(l.bounds.right).toBeLessThanOrEqual(p.right + 0.5);
    });
    // The heading is untouched.
    expect(after[0].text).toBe('A heading');

    // Undo puts back exactly the three original lines.
    apply(doc, inverse);
    expect(linesOf(doc).map((l) => l.text)).toEqual(['A heading', ...p.lines.map((l) => l.text)]);
    m.FPDF_CloseDocument(doc);
  });

  it('drops the lines shorter text no longer needs, and redo repeats the edit', () => {
    const doc = paragraphDoc();
    const [p] = findParagraphs(linesOf(doc));
    const inverse = apply(doc, reflow(p, 'Short and sweet.'));
    expect(linesOf(doc).map((l) => l.text)).toEqual(['A heading', 'Short and sweet.']);
    const redo = apply(doc, inverse);
    expect(linesOf(doc).map((l) => l.text)).toEqual(['A heading', ...p.lines.map((l) => l.text)]);
    apply(doc, redo);
    expect(linesOf(doc).map((l) => l.text)).toEqual(['A heading', 'Short and sweet.']);
    m.FPDF_CloseDocument(doc);
  });

  it('keeps the result through save and reopen, and undo after redo of a longer edit', () => {
    const doc = paragraphDoc();
    const [p] = findParagraphs(linesOf(doc));
    const text = `${p.text} ${p.text}`;
    const inverse = apply(doc, reflow(p, text));
    const redo = apply(doc, inverse);
    const again = apply(doc, redo);
    const saved = openDoc(m, saveDoc(m, doc));
    const reopened = findParagraphs(linesOf(saved.doc));
    expect(reopened).toHaveLength(1);
    expect(reopened[0].text).toBe(text);
    saved.close();
    apply(doc, again);
    expect(linesOf(doc).map((l) => l.text)).toEqual(['A heading', ...p.lines.map((l) => l.text)]);
    m.FPDF_CloseDocument(doc);
  });

  it('refuses, changing nothing, when the page changed or a letter has no font', () => {
    const doc = paragraphDoc();
    const [p] = findParagraphs(linesOf(doc));
    const stale = reflow(p, 'x');
    if (stale.type === 'reflowParagraph') stale.lines[1].expect = ['something else'];
    expect(() => apply(doc, stale)).toThrow(/changed/);
    // Ł isn't in Windows-1252 and no installed font is offered here: the whole edit is refused.
    expect(() => apply(doc, reflow(p, `${p.text} Łódź`))).toThrow();
    m.FPDF_CloseDocument(doc);
  });
});

describe('adding text to the page', () => {
  const add = (text: string, over: Partial<Extract<EditOp, { type: 'addPageText' }>> = {}): EditOp => ({
    type: 'addPageText',
    page: 0,
    x: 100,
    y: 500,
    text,
    font: 'Times-Roman',
    size: 14,
    color: [0, 0, 200],
    id: crypto.randomUUID(),
    ...over,
  });

  it('writes a line that Edit Text can then change, and undo removes it', () => {
    const doc = paragraphDoc();
    apply(doc, add('Added by hand'));
    const line = linesOf(doc).find((l) => l.text === 'Added by hand')!;
    expect(line).toBeDefined();
    expect(line.baseline.x).toBeCloseTo(100, 1);
    expect(line.baseline.y).toBeCloseTo(500, 1);
    expect(line.fontSize).toBeCloseTo(14, 1);
    expect(line.color).toEqual([0, 0, 200]);
    expect(line.font.serif).toBe(true);
    // It is ordinary page text: the line editor changes it.
    apply(doc, { type: 'setLineText', page: 0, runIds: line.runIds, expect: line.runTexts, text: 'Changed by hand' });
    expect(linesOf(doc).some((l) => l.text === 'Changed by hand')).toBe(true);
    m.FPDF_CloseDocument(doc);

    const doc2 = paragraphDoc();
    const inv2 = apply(doc2, add('Gone again'));
    apply(doc2, inv2);
    expect(linesOf(doc2).some((l) => l.text === 'Gone again')).toBe(false);
    // Redo puts it back.
    apply(doc2, { ...inv2, type: 'addPageText' } as EditOp);
    expect(linesOf(doc2).some((l) => l.text === 'Gone again')).toBe(true);
    m.FPDF_CloseDocument(doc2);
  });

  it('runs level as shown on a rotated page, and writes other scripts in the Unicode font', () => {
    const doc = paragraphDoc();
    const page = m.FPDF_LoadPage(doc, 0);
    m.FPDFPage_SetRotation(page, 1);
    m.FPDF_ClosePage(page);
    apply(doc, add('Zażółć gęślą jaźń'));
    const line = linesOf(doc).find((l) => l.text === 'Zażółć gęślą jaźń')!;
    expect(line).toBeDefined();
    // /Rotate 90 shows user-space up as screen right: level text runs up the user-space page.
    expect(line.angle).toBeCloseTo(Math.PI / 2, 2);
    m.FPDF_CloseDocument(doc);
  });
});

describe('reflow on a real subset font (Word)', () => {
  const word = new Uint8Array(readFileSync(new URL('./fixtures/real/word.pdf', import.meta.url)));
  it('keeps the font, the words and the width', () => {
    const src = openDoc(m, word);
    const lines = linesOf(src.doc);
    const body = lines.filter((l) => l.fontSize < 14);
    expect(body).toHaveLength(2);
    expect(body[0].font.subset).toBe(true);
    // Two lines that are two paragraphs in the source: not offered as one.
    expect(findParagraphs(lines)).toEqual([]);
    const right = Math.max(...body.map((l) => l.bounds.right));
    const text = 'The quick brown fox jumps over the lazy cat. A second paragraph keeps the page from being a single line.';
    apply(src.doc, {
      type: 'reflowParagraph',
      page: 0,
      lines: body.map((l) => ({ runIds: l.runIds, expect: l.runTexts })),
      text,
      firstLeft: body[0].baseline.x,
      left: body[1].baseline.x,
      right,
      leading: body[0].baseline.y - body[1].baseline.y,
    });
    const after = linesOf(src.doc).filter((l) => l.fontSize < 14);
    // Word's trailing-space objects aren't part of a line and stay where they were: compare words.
    expect(after.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim()).toBe(text);
    const words = after.filter((l) => l.text.trim());
    expect(words).toHaveLength(2);
    for (const l of words) {
      expect(l.font.name).toBe(body[0].font.name);
      expect(l.bounds.right).toBeLessThanOrEqual(right + 0.5);
    }
    src.close();
  });
});

