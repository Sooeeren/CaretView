// Edits must keep what a line carries besides its glyphs (layers, clip, spacing), and must
// never save a character the font can't show. Hand-written PDFs, real PDFium.
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, saveDoc } from './testkit';
import { applySetLineText, emptyObjectTrash, listTextRuns } from './pageobjects';
import { createMem } from './wasmmem';
import type { TextRun } from './protocol';

/** One-page PDF: Helvetica /F1, an optional-content layer /OC1 (OFF by default), given content. */
function handPdf(content: string): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /Properties << /OC1 6 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /OCG /Name (Layer) >>',
  ];
  let out = '%PDF-1.5\n';
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

type Trash = Map<number, number[]>;

/** Run fn on page 0 of a hand-written PDF; the trash is emptied afterwards. */
function withDoc<T>(content: string, fn: (doc: number, page: number, trash: Trash) => T): T {
  const re = openDoc(m, handPdf(content));
  const trash: Trash = new Map();
  const page = m.FPDF_LoadPage(re.doc, 0);
  try {
    return fn(re.doc, page, trash);
  } finally {
    m.FPDF_ClosePage(page);
    emptyObjectTrash(m, trash);
    re.close();
  }
}

const setText = (doc: number, page: number, trash: Trash, expect: string, text: string, style?: { fontSize?: number; color?: [number, number, number] }) =>
  applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: [expect], text, ...(style ? { style } : {}) }, trash);

const width = (r: TextRun) => r.bounds.right - r.bounds.left;

/** Names of the marks on the page object at `id` (as the saved file would carry them). */
function markNames(doc: number, id: number): string[] {
  const mem = createMem(m);
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    const obj = m.FPDFPage_GetObject(page, id);
    const out: string[] = [];
    for (let i = 0; i < m.FPDFPageObj_CountMarks(obj); i++) {
      const mark = m.FPDFPageObj_GetMark(obj, i);
      out.push(
        mem.scratch(128, (p) => {
          const n = mem.scratch(4, (lp) => (m.FPDFPageObjMark_GetName(mark, p, 128, lp) ? mem.u32(lp, 1)[0] : 0));
          return n ? m.pdfium.UTF16ToString(p) : '';
        }),
      );
    }
    return out;
  } finally {
    m.FPDF_ClosePage(page);
  }
}

describe('characters a standard font cannot show', () => {
  it.each([
    ['no-break space', 'a b', 'a b'],
    ['soft hyphen', 'a­b', 'a-b'],
  ])('%s is never saved as y-diaeresis', (_n, typed, saved) => {
    withDoc('BT /F1 24 Tf 72 700 Td (Hello) Tj ET', (doc, page, trash) => {
      setText(doc, page, trash, 'Hello', typed);
      const re = openDoc(m, saveDoc(m, doc));
      const p2 = m.FPDF_LoadPage(re.doc, 0);
      try {
        expect(listTextRuns(m, p2).map((r) => r.text)).toEqual([saved]);
      } finally {
        m.FPDF_ClosePage(p2);
        re.close();
      }
    });
  });
});

describe('layers and clipping', () => {
  it('refuses to edit text on an optional-content layer, changing nothing', () => {
    withDoc('/OC /OC1 BDC BT /F1 24 Tf 72 700 Td (Hidden) Tj ET EMC', (doc, page, trash) => {
      const before = m.FPDFPage_CountObjects(page);
      expect(() => setText(doc, page, trash, 'Hidden', 'Shown')).toThrow(/layer/i);
      expect(m.FPDFPage_CountObjects(page)).toBe(before);
      expect(trash.size).toBe(0);
    });
  });

  it('keeps ordinary marked content (Span with a Lang parameter)', () => {
    withDoc('/Span << /Lang (en) >> BDC BT /F1 24 Tf 72 700 Td (Hello) Tj ET EMC', (doc, page, trash) => {
      expect(markNames(doc, 0)).toEqual(['Span']);
      setText(doc, page, trash, 'Hello', 'Howdy');
      const re = openDoc(m, saveDoc(m, doc));
      try {
        expect(markNames(re.doc, 0)).toEqual(['Span']);
      } finally {
        re.close();
      }
    });
  });

  it('still edits plain, unclipped text', () => {
    withDoc('BT /F1 24 Tf 72 700 Td (Plain) Tj ET', (doc, page, trash) => {
      expect(() => setText(doc, page, trash, 'Plain', 'Other')).not.toThrow();
    });
  });
});

describe('character and word spacing', () => {
  it('a style-only edit keeps the width of a letter-spaced line', () => {
    withDoc('BT /F1 24 Tf 3 Tc 72 700 Td (Spaced) Tj ET', (doc, page, trash) => {
      const [before] = listTextRuns(m, page);
      setText(doc, page, trash, 'Spaced', 'Spaced', { color: [255, 0, 0] });
      const [after] = listTextRuns(m, page);
      expect(width(after)).toBeCloseTo(width(before), 0);
    });
  });

  it('a style-only edit keeps the width of a justified line (Tw)', () => {
    withDoc('BT /F1 24 Tf 10 Tw 72 700 Td (a b c d) Tj ET', (doc, page, trash) => {
      const [before] = listTextRuns(m, page);
      setText(doc, page, trash, 'a b c d', 'a b c d', { color: [0, 0, 255] });
      const [after] = listTextRuns(m, page);
      expect(width(after)).toBeCloseTo(width(before), 0);
    });
  });

  it('plain text is not stretched', () => {
    withDoc('BT /F1 24 Tf 72 700 Td (Plain) Tj ET', (doc, page, trash) => {
      const [before] = listTextRuns(m, page);
      setText(doc, page, trash, 'Plain', 'Plain', { color: [255, 0, 0] });
      const [after] = listTextRuns(m, page);
      expect(width(after)).toBeCloseTo(width(before), 2);
    });
  });
});
