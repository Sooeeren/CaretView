import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, openDoc, saveDoc, scratch, withWide } from './testkit';
import { missingChars, parseTtf, textWidth, wrapLines } from './ttf';
import { createGlyphSource, setUnicodeAppearance, type GlyphSource, type UnicodeBox } from './unicodetext';

let m: WrappedPdfiumModule;
let src: GlyphSource;
let font: GlyphSource['ttf'];
beforeAll(async () => {
  m = await loadPdfium();
  font = parseTtf(new Uint8Array(readFileSync(new URL('./fonts/IBMPlexSans-Regular.ttf', import.meta.url))));
  src = createGlyphSource(m, font);
});

const box = (text: string, top = 700): UnicodeBox => ({
  rect: { left: 100, top, right: 300, bottom: top - 80 },
  text,
  size: 14,
  color: [0, 0, 0],
  opacity: 1,
  width: 1,
  align: 0,
});

/** A one-page document with a FreeText per box, saved. */
function build(boxes: UnicodeBox[]): Uint8Array {
  const doc = m.FPDF_CreateNewDocument();
  m.FPDF_ClosePage(m.FPDFPage_New(doc, 0, 612, 792));
  const page = m.FPDF_LoadPage(doc, 0);
  for (const b of boxes) {
    const a = m.EPDFPage_CreateAnnot(page, 3);
    scratch(m, 16, (p) => {
      new Float32Array(heap(m).buffer, p, 4).set([b.rect.left, b.rect.top, b.rect.right, b.rect.bottom]);
      m.FPDFAnnot_SetRect(a, p);
    });
    withWide(m, b.text, (p) => m.FPDFAnnot_SetStringValue(a, 'Contents', p));
    setUnicodeAppearance(m, a, src, b);
    m.FPDFPage_CloseAnnot(a);
  }
  m.FPDF_ClosePage(page);
  const bytes = saveDoc(m, doc);
  m.FPDF_CloseDocument(doc);
  return bytes;
}

/** Dark pixels in a box's area, with annotations drawn. */
function ink(bytes: Uint8Array, b: UnicodeBox): number {
  const d = openDoc(m, bytes);
  const page = m.FPDF_LoadPage(d.doc, 0);
  const bmp = m.FPDFBitmap_Create(612, 792, 0);
  try {
    m.FPDFBitmap_FillRect(bmp, 0, 0, 612, 792, 0xffffffff);
    m.FPDF_RenderPageBitmap(bmp, page, 0, 0, 612, 792, 0, 1 /* FPDF_ANNOT */);
    const px = heap(m).subarray(m.FPDFBitmap_GetBuffer(bmp));
    let n = 0;
    // Inside the border, so only text counts.
    for (let y = 792 - b.rect.top + 4; y < 792 - b.rect.bottom - 4; y++)
      for (let x = b.rect.left + 4; x < b.rect.right - 4; x++) if (px[(y * 612 + x) * 4] < 128) n++;
    return n;
  } finally {
    m.FPDFBitmap_Destroy(bmp);
    m.FPDF_ClosePage(page);
    d.close();
  }
}

describe('Unicode text boxes', () => {
  it('covers Cyrillic, Greek and Turkish, not CJK', () => {
    expect(missingChars(font, 'Привет Ελληνικά ğüşİı\n')).toEqual([]);
    expect(missingChars(font, '你好')).toEqual(['你', '好']);
  });

  it('wraps between words and inside words too long for a line', () => {
    const lines = wrapLines(font, 'один два три четыре', 14, 60);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(textWidth(font, l.trimEnd(), 14)).toBeLessThanOrEqual(60);
    expect(lines.join('')).toBe('один два три четыре');
    const long = wrapLines(font, 'Ж'.repeat(30), 14, 60);
    expect(long.length).toBeGreaterThan(1);
    expect(long.join('')).toBe('Ж'.repeat(30));
  });

  it('draws accented (composite) letters', () => {
    const b = box('ğüş éàç');
    expect(ink(build([b]), b)).toBeGreaterThan(50);
  });

  it('draws the text and stores it as /Contents', () => {
    const b = box('Привет, мир');
    const bytes = build([b]);
    expect(ink(bytes, b)).toBeGreaterThan(50);
    expect(new TextDecoder('latin1').decode(bytes)).not.toContain('/FontFile');
  });

  it('adds only a few KB per box', () => {
    const one = build([box('Привет мир', 700)]).length;
    const five = build([700, 600, 500, 400, 300].map((t) => box('Привет мир', t))).length;
    expect((five - one) / 4).toBeLessThan(15_000);
  });
});
