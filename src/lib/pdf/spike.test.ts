// M8 spike: what PDFium really does when we edit text objects. Task 3 (fontplan) and Task 4
// follow the conclusion below literally.
//
// DECISION (step 5): PDFium gives an OBSERVED signal for a missing glyph, valid for this font.
// After `FPDFText_SetText(obj, wide)`, call `FPDFTextObj_GetText(obj, textPage, buf, len)`
// (textPage from `FPDFText_LoadPage(page)`, loaded AFTER the SetText) and compare with the
// string you set. If it differs, the font cannot show some character: undo the edit.
// SetText itself returns true for a subset font, so its return value is NOT the signal.
// Limits: the read-back drops characters whose code has no Unicode mapping in the font. A
// subset font that keeps a ToUnicode entry for a glyph it does not contain could read back
// intact while drawing the wrong glyph, and only one producer (Chrome/Skia) was tested.
// So Task 3 KEEPS the known-characters rule (a subset font may only reuse characters already
// printed in it) as the safeguard, and the worker's read-back stays as a second check.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, makeTextDoc, openDoc, renderPage, saveDoc, scratch, textOf, withWide } from './testkit';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

const setText = (obj: number, s: string) => withWide(m, s, (p) => m.FPDFText_SetText(obj, p));
const countDiff = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);

describe('PDFium text-object editing', () => {
  // Observed: a standard (non-embedded) font keeps every character, accents included; the text
  // survives saving and reopening unchanged.
  it('standard font SetText round-trips', () => {
    const doc = makeTextDoc(m, [{ text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 24 }]);
    const page = m.FPDF_LoadPage(doc, 0);
    const obj = m.FPDFPage_GetObject(page, 0);
    expect(textOf(m, page, obj)).toBe('Hello');
    expect(setText(obj, 'Héllo wörld')).toBe(true);
    m.FPDFPage_GenerateContent(page);
    m.FPDF_ClosePage(page);
    const bytes = saveDoc(m, doc);
    m.FPDF_CloseDocument(doc);

    const re = openDoc(m, bytes);
    const page2 = m.FPDF_LoadPage(re.doc, 0);
    expect(textOf(m, page2, m.FPDFPage_GetObject(page2, 0))).toBe('Héllo wörld');
    m.FPDF_ClosePage(page2);
    re.close();
  });

  // Observed (fixture: Chrome print, font AAAAAA+ArialMT, embedded subset, 'Hello world' only):
  //  - SetText returns true even when the font lacks the glyphs.
  //  - Read-back is "Hello " : the missing characters "xyzq" are dropped, so the read-back
  //    DIFFERS from what was set. That mismatch is the reliable signal (see DECISION above).
  //  - FPDFFont_GetGlyphWidth succeeds for missing characters too, but returns one identical
  //    fallback width (18 at size 24) for all of them, so it is not a usable signal alone.
  //  - A render still draws something for the missing characters (it differs from "Hello "
  //    alone), so a blind edit would show wrong glyphs rather than nothing.
  //  - The result is the same after save and reopen.
  it('subset font: SetText with a glyph outside the subset', () => {
    const re = openDoc(m, new Uint8Array(readFileSync(new URL('./fixtures/subset.pdf', import.meta.url))));
    const page = m.FPDF_LoadPage(re.doc, 0);
    const obj = m.FPDFPage_GetObject(page, 0);
    const font = m.FPDFTextObj_GetFont(obj);

    const name = scratch(m, 100, (p) => {
      m.FPDFFont_GetBaseFontName(font, p, 100);
      return m.pdfium.UTF8ToString(p);
    });
    expect(name).toMatch(/^[A-Z]{6}\+/); // subset prefix
    expect(m.FPDFFont_GetIsEmbedded(font)).toBe(1);
    expect(textOf(m, page, obj)).toBe('Hello world');

    const width = (ch: string) =>
      scratch(m, 4, (p) => {
        expect(m.FPDFFont_GetGlyphWidth(font, ch.charCodeAt(0), 24, p)).toBe(true);
        return new Float32Array(heap(m).buffer, p, 1)[0];
      });
    const missing = [...'xyzq'].map(width);
    expect(new Set(missing).size).toBe(1);
    expect(width('o')).not.toBe(missing[0]);

    // A string made only of characters already in the subset reads back unchanged.
    expect(setText(obj, 'Hello wor')).toBe(true);
    expect(textOf(m, page, obj)).toBe('Hello wor');
    // ...and so does a new ordering of them.
    expect(setText(obj, 'wold')).toBe(true);
    expect(textOf(m, page, obj)).toBe('wold');

    expect(setText(obj, 'Hello ')).toBe(true);
    m.FPDFPage_GenerateContent(page);
    const plain = renderPage(m, page, 612, 792);

    expect(setText(obj, 'Hello xyzq')).toBe(true);
    expect(textOf(m, page, obj)).toBe('Hello ');
    m.FPDFPage_GenerateContent(page);
    expect(countDiff(plain, renderPage(m, page, 612, 792))).toBeGreaterThan(0);

    const bytes = saveDoc(m, re.doc);
    m.FPDF_ClosePage(page);
    re.close();
    const again = openDoc(m, bytes);
    const page2 = m.FPDF_LoadPage(again.doc, 0);
    expect(textOf(m, page2, m.FPDFPage_GetObject(page2, 0))).toBe('Hello ');
    m.FPDF_ClosePage(page2);
    again.close();
  });

  // Observed: removing an object and inserting it again at index 0 puts it back at the bottom
  // of the z-order; the same object handle is returned for index 0.
  it('InsertObjectAtIndex keeps z-order', () => {
    const doc = makeTextDoc(m, [
      { text: 'one', x: 72, y: 700, font: 'Helvetica', size: 20 },
      { text: 'two', x: 72, y: 650, font: 'Helvetica', size: 20 },
      { text: 'three', x: 72, y: 600, font: 'Helvetica', size: 20 },
    ]);
    const page = m.FPDF_LoadPage(doc, 0);
    const first = m.FPDFPage_GetObject(page, 0);
    const second = m.FPDFPage_GetObject(page, 1);
    expect(m.FPDFPage_RemoveObject(page, first)).toBe(true);
    expect(m.FPDFPage_GetObject(page, 0)).toBe(second);
    expect(m.FPDFPage_InsertObjectAtIndex(page, first, 0)).toBe(true);
    expect(m.FPDFPage_GetObject(page, 0)).toBe(first);
    expect(m.FPDFPage_GetObject(page, 1)).toBe(second);
    expect(m.FPDFPage_CountObjects(page)).toBe(3);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });
});
