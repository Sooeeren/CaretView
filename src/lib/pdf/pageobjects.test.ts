import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, makeObjectDoc, makeTextDoc, openDoc, renderPage, saveDoc, scratch } from './testkit';
import { applyLineOp, applyObjectOp, applySetLineText, docSafety, emptyObjectTrash, knownCharsOf, listObjects, listTextRuns, UNDO_GONE, type ObjectOp } from './pageobjects';
import type { EditOp, PageObjectInfo, PdfRect, TextRun } from './protocol';
import { History } from '../edit/history';
import { groupRuns } from '../edit/textlines';
import { planLineEdit } from '../edit/lineedit';
import { parseMarkup } from '../edit/markup';

const SUBSET = new Uint8Array(readFileSync(new URL('./fixtures/subset.pdf', import.meta.url)));

/** A one-page PDF with a Helvetica font /F1 and the given content stream, written by hand. */
function handPdf(content: string, font = 'Helvetica'): Uint8Array {
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`,
    stream(content),
  ]);
}

const stream = (content: string, dict = '') => `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`;

/** A PDF of these objects (numbered from 1, the first being the catalog), written by hand. */
function pdfOf(objs: string[]): Uint8Array {
  let out = '%PDF-1.4\n';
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

  it('leaves out the spaces PDFium infers between objects on one line', () => {
    const runs = withPage(
      [
        { text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 24 },
        { text: 'World', x: 150, y: 700, font: 'Helvetica', size: 24 },
      ],
      (page) => listTextRuns(m, page),
    );
    expect(runs.map((r) => r.text)).toEqual(['Hello', 'World']);
  });

  it('keeps word spaces drawn as a gap inside one object', () => {
    const re = openDoc(m, handPdf('BT /F1 24 Tf 72 700 Td [(Hello) -1000 (world)] TJ ET'));
    const page = m.FPDF_LoadPage(re.doc, 0);
    try {
      expect(listTextRuns(m, page).map((r) => r.text)).toEqual(['Hello world']);
    } finally {
      m.FPDF_ClosePage(page);
      re.close();
    }
  });

  it('reads a kerning gap narrower than half the font’s space as no space', () => {
    // Courier's space is 0.6 em; PDFium alone would read anything over about 0.12 em as one.
    const read = (content: string) => {
      const re = openDoc(m, handPdf(content, 'Courier'));
      const page = m.FPDF_LoadPage(re.doc, 0);
      try {
        return listTextRuns(m, page).map((r) => r.text);
      } finally {
        m.FPDF_ClosePage(page);
        re.close();
      }
    };
    expect(read('BT /F1 20 Tf 72 700 Td [(Hel) -200 (lo)] TJ ET')).toEqual(['Hello']);
    expect(read('BT /F1 20 Tf 72 700 Td [(Hel) -400 (lo)] TJ ET')).toEqual(['Hel lo']);
    // The same with the size in the matrix, as many producers write it.
    expect(read('BT /F1 1 Tf 20 0 0 20 72 700 Tm [(Hel) -200 (lo)] TJ ET')).toEqual(['Hello']);
    expect(read('BT /F1 1 Tf 20 0 0 20 72 700 Tm [(Hel) -400 (lo)] TJ ET')).toEqual(['Hel lo']);
  });

  it('collects the characters printed in each subset font', () => {
    const re = openDoc(m, SUBSET);
    const page = m.FPDF_LoadPage(re.doc, 0);
    try {
      const known = knownCharsOf(listTextRuns(m, page));
      const [name] = Object.keys(known);
      expect(name).toMatch(/^[A-Z]{6}\+ArialMT$/);
      expect([...known[name]].sort().join('')).toBe([...new Set('Hello world')].sort().join(''));
    } finally {
      m.FPDF_ClosePage(page);
      re.close();
    }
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

// The worker loads and closes the page for every edit, so these helpers do the same: trashed
// objects must survive their page being closed and go back into a freshly loaded one.
describe('applySetLineText', () => {
  type Trash = Map<number, number[]>;
  const STALE = 'The page changed since this text was read. Try again.';

  function runs(doc: number): TextRun[] {
    const page = m.FPDF_LoadPage(doc, 0);
    try {
      return listTextRuns(m, page);
    } finally {
      m.FPDF_ClosePage(page);
    }
  }
  const texts = (doc: number) => runs(doc).map((r) => r.text);

  function edit(doc: number, trash: Trash, op: EditOp, known?: ReadonlySet<string>): EditOp {
    const page = m.FPDF_LoadPage(doc, 0);
    try {
      if (op.type !== 'setLineText' && op.type !== 'restoreLine') throw new Error(`not a line op: ${op.type}`);
      return applyLineOp(m, doc, page, op, trash, known).inverse;
    } finally {
      m.FPDF_ClosePage(page);
    }
  }

  /** Save and reopen, so the result is checked as another reader would see it. */
  function reopened<T>(doc: number, fn: (doc: number) => T): T {
    const re = openDoc(m, saveDoc(m, doc));
    try {
      return fn(re.doc);
    } finally {
      re.close();
    }
  }

  function withDoc(lines: Parameters<typeof makeTextDoc>[1], fn: (doc: number, trash: Trash) => void) {
    const doc = makeTextDoc(m, lines);
    const trash: Trash = new Map();
    try {
      fn(doc, trash);
    } finally {
      emptyObjectTrash(m, trash);
      m.FPDF_CloseDocument(doc);
    }
  }

  function withSubset(fn: (doc: number, trash: Trash) => void) {
    const re = openDoc(m, SUBSET);
    const trash: Trash = new Map();
    try {
      fn(re.doc, trash);
    } finally {
      emptyObjectTrash(m, trash);
      re.close();
    }
  }

  const line = (text: string, y: number, font = 'Helvetica', x = 72) => ({
    text,
    x,
    y,
    font,
    size: 24,
  });

  it('in place: standard font text changes, inverse restores it', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      const inv = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello'],
        text: 'Héllo there',
      });
      expect(inv.type).toBe('restoreLine');
      const [run] = runs(doc);
      expect(run.text).toBe('Héllo there');
      expect(run.font.name).toBe('Helvetica');
      expect(run.baseline.x).toBeCloseTo(72);
      expect(run.fontSize).toBeCloseTo(24);
      expect(reopened(doc, texts)).toEqual(['Héllo there']);

      edit(doc, trash, inv);
      expect(texts(doc)).toEqual(['Hello']);
      expect(trash.size).toBe(0);
    });
  });

  it('empty text removes the line, inverse puts the original back at the same index', () => {
    withDoc([line('one', 700), line('two', 650), line('three', 600)], (doc, trash) => {
      const inv = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [1],
        expect: ['two'],
        text: '',
      });
      expect(texts(doc)).toEqual(['one', 'three']);
      expect(trash.size).toBe(1);

      edit(doc, trash, inv);
      expect(runs(doc).map((r) => [r.id, r.text])).toEqual([
        [0, 'one'],
        [1, 'two'],
        [2, 'three'],
      ]);
      expect(trash.size).toBe(0);
      expect(reopened(doc, texts)).toEqual(['one', 'two', 'three']);
    });
  });

  it('several runs become one object; undo restores all of them with their fonts', () => {
    withDoc([line('above', 750), line('Hello', 700), line('World', 700, 'Times-Bold', 150), line('below', 650)], (doc, trash) => {
      const inv = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [1, 2],
        expect: ['Hello', 'World'],
        text: 'Hello brave World',
      });
      const after = runs(doc);
      expect(after.map((r) => r.text)).toEqual(['above', 'Hello brave World', 'below']);
      expect(after[1].font.name).toBe('Helvetica');
      expect(after[1].baseline.x).toBeCloseTo(72);

      edit(doc, trash, inv);
      const back = reopened(doc, runs);
      expect(back.map((r) => r.text)).toEqual(['above', 'Hello', 'World', 'below']);
      expect(back.map((r) => r.font.name)).toEqual(['Helvetica', 'Helvetica', 'Times-Bold', 'Helvetica']);
      expect(back[2].baseline.x).toBeCloseTo(150);
    });
  });

  it('subset font with an unknown character replaces the object with a standard font', () => {
    withSubset((doc, trash) => {
      const [before] = runs(doc);
      expect(before.font.subset).toBe(true);
      const inv = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [before.id],
        expect: ['Hello world'],
        text: 'Hello worlds',
      });
      const [run] = runs(doc);
      expect(run.text).toBe('Hello worlds');
      expect(run.font.name).toBe('Helvetica');
      expect(run.fontSize).toBeCloseTo(before.fontSize, 3);
      expect(run.baseline.x).toBeCloseTo(before.baseline.x, 3);
      expect(run.baseline.y).toBeCloseTo(before.baseline.y, 3);
      expect(run.color).toEqual(before.color);
      expect(reopened(doc, texts)).toEqual(['Hello worlds']);

      edit(doc, trash, inv);
      const [back] = runs(doc);
      expect(back.text).toBe('Hello world');
      expect(back.font.name).toBe(before.font.name);
      expect(back.id).toBe(before.id);
    });
  });

  it('unsupported character throws and changes nothing', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      const bytes = saveDoc(m, doc);
      expect(() =>
        edit(doc, trash, {
          type: 'setLineText',
          page: 0,
          runIds: [0],
          expect: ['Hello'],
          text: 'Hello ☃ 日',
        }),
      ).toThrow(new Error("These characters can't be used in this font: ☃ 日"));
      expect(saveDoc(m, doc)).toEqual(bytes);
      expect(trash.size).toBe(0);
    });
  });

  it('stale expect throws and changes nothing', () => {
    withDoc([line('Hello', 700), line('World', 650)], (doc, trash) => {
      const bytes = saveDoc(m, doc);
      expect(() =>
        edit(doc, trash, {
          type: 'setLineText',
          page: 0,
          runIds: [0],
          expect: ['World'],
          text: 'x',
        }),
      ).toThrow(new Error(STALE));
      expect(() =>
        edit(doc, trash, {
          type: 'setLineText',
          page: 0,
          runIds: [0, 7],
          expect: ['Hello', 'x'],
          text: 'x',
        }),
      ).toThrow(new Error(STALE));
      expect(saveDoc(m, doc)).toEqual(bytes);
      expect(trash.size).toBe(0);
    });
  });

  it('redo after undo reproduces the edit', () => {
    withDoc([line('above', 750), line('Hello', 700), line('World', 700, 'Times-Bold', 150)], (doc, trash) => {
      const op: EditOp = {
        type: 'setLineText',
        page: 0,
        runIds: [1, 2],
        expect: ['Hello', 'World'],
        text: 'Hi all',
      };
      const undo = edit(doc, trash, op);
      const once = runs(doc);
      const redo = edit(doc, trash, undo);
      expect(redo).toMatchObject({
        type: 'setLineText',
        runIds: [1, 2],
        expect: ['Hello', 'World'],
        text: 'Hi all',
      });
      const undo2 = edit(doc, trash, redo);
      expect(runs(doc)).toEqual(once);
      edit(doc, trash, undo2);
      expect(texts(doc)).toEqual(['above', 'Hello', 'World']);
    });
    withSubset((doc, trash) => {
      const undo = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello world'],
        text: 'Bye world',
      });
      const once = runs(doc);
      const redo = edit(doc, trash, undo);
      edit(doc, trash, redo);
      expect(runs(doc)).toEqual(once);
    });
  });

  it('read-back mismatch after SetText reverts and falls back', () => {
    withSubset((doc, trash) => {
      const [before] = runs(doc);
      // Claim "s" is printed in the subset font, so planFont keeps the font and only the
      // read-back after SetText can notice the glyph is missing.
      const known = new Set('Hello worlds');
      const page = m.FPDF_LoadPage(doc, 0);
      let inv: EditOp;
      try {
        inv = applySetLineText(
          m,
          doc,
          page,
          {
            type: 'setLineText',
            page: 0,
            runIds: [0],
            expect: ['Hello world'],
            text: 'Hello worlds',
          },
          trash,
          known,
        ).inverse;
      } finally {
        m.FPDF_ClosePage(page);
      }
      const [run] = runs(doc);
      expect(run.text).toBe('Hello worlds');
      expect(run.font.name).toBe('Helvetica');
      expect(inv).toMatchObject({ type: 'restoreLine', remove: 0, at: [0] });

      edit(doc, trash, inv);
      const [back] = reopened(doc, runs);
      expect(back.text).toBe('Hello world');
      expect(back.font.name).toBe(before.font.name);
    });
  });

  it('colour and fontSize style apply to the result', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello'],
        text: 'Hello',
        style: { color: [255, 0, 0], fontSize: 30 },
      });
      const [run] = reopened(doc, runs);
      expect(run.color).toEqual([255, 0, 0]);
      expect(run.fontSize).toBeCloseTo(30);
      expect(run.baseline.x).toBeCloseTo(72);
      expect(run.baseline.y).toBeCloseTo(700);
    });
    withSubset((doc, trash) => {
      edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello world'],
        text: 'Hello worlds',
        style: { color: [0, 0, 200], fontSize: 9 },
      });
      const [run] = runs(doc);
      expect(run.font.name).toBe('Helvetica');
      expect(run.color).toEqual([0, 0, 200]);
      expect(run.fontSize).toBeCloseTo(9);
    });
  });

  it('style colour + size round-trip through undo and redo', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      const page = m.FPDF_LoadPage(doc, 0);
      m.FPDFPageObj_SetFillColor(m.FPDFPage_GetObject(page, 0), 10, 20, 30, 255);
      m.FPDFPage_GenerateContent(page);
      m.FPDF_ClosePage(page);
      const before = runs(doc);

      const undo = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello'],
        text: 'Howdy',
        style: { color: [255, 0, 0], fontSize: 30 },
      });
      const styled = runs(doc);
      expect(styled[0].color).toEqual([255, 0, 0]);
      expect(styled[0].fontSize).toBeCloseTo(30);

      const redo = edit(doc, trash, undo);
      expect(runs(doc)).toEqual(before);

      edit(doc, trash, redo);
      expect(runs(doc)).toEqual(styled);
    });
  });

  // The style panel merges quick changes to one line into one undo step. Each change replaces
  // the line's objects, so the merged step holds ops on different ids: undo must still walk
  // back to the original, and redo (which runs freshly built ops) to the final look.
  it('restyles merged into one history step undo and redo exactly', async () => {
    const doc = makeTextDoc(m, [
      { text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 12 },
      { text: 'world', x: 110, y: 700, font: 'Helvetica', size: 12 },
      { text: 'Next', x: 72, y: 600, font: 'Helvetica', size: 12 },
    ]);
    const trash: Trash = new Map();
    try {
      const before = runs(doc);
      const history = new History<EditOp>(async (op) => edit(doc, trash, op), { now: () => 0 });
      await history.do('Change text style', { type: 'setLineText', page: 0, runIds: [0, 1], expect: ['Hello', 'world'], text: 'Hello world', style: { color: [255, 0, 0] } }, 'k');
      // The line is now one object where its first run was; 'Next' moved up to index 1.
      expect(texts(doc)).toEqual(['Hello world', 'Next']);
      await history.do('Change text style', { type: 'setLineText', page: 0, runIds: [0], expect: ['Hello world'], text: 'Hello world', style: { fontSize: 30 } }, 'k');
      const after = runs(doc);
      expect(after[0].color).toEqual([255, 0, 0]);
      expect(after[0].fontSize).toBeCloseTo(30);
      expect(history.state.canUndo).toBe(true);

      for (let i = 0; i < 2; i++) {
        await history.undo();
        expect(runs(doc)).toEqual(before);
        expect(history.state.canUndo).toBe(false);
        await history.redo();
        expect(runs(doc)).toEqual(after);
      }
    } finally {
      emptyObjectTrash(m, trash);
      m.FPDF_CloseDocument(doc);
    }
  });

  it('a stale undo throws and changes nothing', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      const undo = edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Hello'],
        text: 'Bye',
      });
      edit(doc, trash, {
        type: 'setLineText',
        page: 0,
        runIds: [0],
        expect: ['Bye'],
        text: 'Other',
      });
      expect(() => edit(doc, trash, undo)).toThrow(new Error(STALE));
      expect(texts(doc)).toEqual(['Other']);
    });
  });
  /** Every character on the page with its origin, as another reader would lay it out. */
  function glyphs(doc: number): string[] {
    const page = m.FPDF_LoadPage(doc, 0);
    const tp = m.FPDFText_LoadPage(page);
    try {
      const out: string[] = [];
      for (let i = 0; i < m.FPDFText_CountChars(tp); i++) {
        if (m.FPDFText_IsGenerated(tp, i) === 1) continue;
        const [x, y] = scratch(m, 16, (p) => (m.FPDFText_GetCharOrigin(tp, i, p, p + 8), [...new Float64Array(heap(m).buffer, p, 2)]));
        out.push(`${String.fromCodePoint(m.FPDFText_GetUnicode(tp, i))}@${x.toFixed(2)},${y.toFixed(2)}`);
      }
      return out;
    } finally {
      m.FPDFText_ClosePage(tp);
      m.FPDF_ClosePage(page);
    }
  }

  it('undo puts a kerned line back exactly, glyph positions included', () => {
    const re = openDoc(m, handPdf('BT /F1 24 Tf 72 700 Td [(He) 80 (llo) -1000 (world)] TJ ET'));
    const trash: Trash = new Map();
    try {
      const before = glyphs(re.doc);
      const undo = edit(re.doc, trash, { type: 'setLineText', page: 0, runIds: [0], expect: ['Hello world'], text: 'Hello there' });
      expect(texts(re.doc)).toEqual(['Hello there']);
      edit(re.doc, trash, undo);
      expect(glyphs(re.doc)).toEqual(before);
      expect(reopened(re.doc, glyphs)).toEqual(before);
    } finally {
      emptyObjectTrash(m, trash);
      re.close();
    }
  });

  /** Every text object's x and its own text, read one by one (the text page drops overlaps). */
  function textObjects(doc: number): [number, string][] {
    const page = m.FPDF_LoadPage(doc, 0);
    try {
      const out: [number, string][] = [];
      for (let i = 0; i < m.FPDFPage_CountObjects(page); i++) {
        const obj = m.FPDFPage_GetObject(page, i);
        if (m.FPDFPageObj_GetType(obj) !== 1) continue;
        const x = scratch(m, 24, (p) => (m.FPDFPageObj_GetMatrix(obj, p), new Float32Array(heap(m).buffer, p, 6)[4]));
        // Moved clear of the others for the read, so it isn't dropped as an overlap.
        m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, 0, -2000);
        const tp = m.FPDFText_LoadPage(page);
        const n = m.FPDFTextObj_GetText(obj, tp, 0, 0);
        const text = scratch(m, n * 2, (p) => (m.FPDFTextObj_GetText(obj, tp, p, n), m.pdfium.UTF16ToString(p)));
        m.FPDFText_ClosePage(tp);
        m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, 0, 2000);
        out.push([Math.round(x * 10) / 10, text]);
      }
      return out;
    } finally {
      m.FPDF_ClosePage(page);
    }
  }

  it('keeps bold faked by overprinting: the copy is redrawn, and undo takes both away', () => {
    // The same text twice, 0.5 pt apart: how many producers fake bold.
    withDoc([line('Title', 700), line('Title', 700, 'Helvetica', 72.5)], (doc, trash) => {
      expect(runs(doc).map((r) => r.text)).toEqual(['Title']); // the copy isn't read as text
      const inv = edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0], expect: ['Title'], text: 'Headline' });
      expect(textObjects(doc)).toEqual([[72, 'Headline'], [72.5, 'Headline']]);
      const redo = edit(doc, trash, inv);
      expect(textObjects(doc)).toEqual([[72, 'Title'], [72.5, 'Title']]);
      edit(doc, trash, redo);
      expect(textObjects(doc)).toEqual([[72, 'Headline'], [72.5, 'Headline']]);
    });
  });

  it('the same word further along is not a fake-bold copy', () => {
    withDoc([line('Go', 700), line('Go', 700, 'Helvetica', 120)], (doc, trash) => {
      edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0, 1], expect: ['Go', 'Go'], text: 'Go Go Go' });
      expect(texts(doc)).toEqual(['Go Go Go']);
    });
  });

  it('an edit in the same font leaves the original object untouched', () => {
    withSubset((doc, trash) => {
      const [before] = runs(doc);
      const undo = edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0], expect: ['Hello world'], text: 'Hello wor' });
      // A subset may have no space glyph to draw, so the words go one object each, with a gap.
      const after = runs(doc);
      expect(after.map((r) => r.text)).toEqual(['Hello', 'wor']);
      expect(groupRuns(after).map((l) => l.text)).toEqual(['Hello wor']);
      for (const run of after) {
        expect(run.font.name).toBe(before.font.name);
        expect(run.fontSize).toBeCloseTo(before.fontSize, 3);
      }
      expect(after[0].baseline.x).toBeCloseTo(before.baseline.x, 3);
      const [kept] = trash.values();
      expect(kept).toHaveLength(1);
      edit(doc, trash, undo);
      expect(runs(doc)).toEqual([before]);
    });
  });

  it('checks the text of every run, not just the first', () => {
    withDoc([line('Hello', 700), line('World', 700, 'Helvetica', 150)], (doc, trash) => {
      const bytes = saveDoc(m, doc);
      expect(() => edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0, 1], expect: ['Hello', 'Wrong'], text: 'x' })).toThrow(new Error(STALE));
      expect(() => edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0, 1], expect: ['Hello'], text: 'x' })).toThrow(new Error(STALE));
      expect(saveDoc(m, doc)).toEqual(bytes);
    });
  });

  it('read-back mismatch with characters no standard font has throws and changes nothing', () => {
    withSubset((doc, trash) => {
      const bytes = saveDoc(m, doc);
      const before = runs(doc);
      const page = m.FPDF_LoadPage(doc, 0);
      try {
        // planFont keeps the font (the bad characters are claimed known); the read-back fails.
        const op = { type: 'setLineText' as const, page: 0, runIds: [0], expect: ['Hello world'], text: 'Hello 日' };
        expect(() => applySetLineText(m, doc, page, op, trash, new Set('Hello 日'))).toThrow(new Error("These characters can't be used in this font: 日"));
      } finally {
        m.FPDF_ClosePage(page);
      }
      expect(runs(doc)).toEqual(before);
      expect(trash.size).toBe(0);
      expect(saveDoc(m, doc)).toEqual(bytes);
    });
  });

  it('an undo whose kept objects are gone throws a recognisable error and changes nothing', () => {
    withDoc([line('Hello', 700)], (doc, trash) => {
      const undo = edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0], expect: ['Hello'], text: 'Bye' });
      emptyObjectTrash(m, trash);
      let err: unknown;
      try {
        edit(doc, trash, undo);
      } catch (e) {
        err = e;
      }
      expect(err).toMatchObject({ message: "This edit can't be undone any more", code: UNDO_GONE });
      expect(texts(doc)).toEqual(['Bye']);
    });
  });
});

describe('page objects (images and drawings)', () => {
  type Trash = Map<number, number[]>;
  const STALE = 'The page changed since this was read. Try again.';
  const IMAGE = { left: 100, bottom: 100, right: 150, top: 140 };
  const RECT = { left: 300, bottom: 400, right: 380, top: 460 };

  function onPage<T>(doc: number, fn: (page: number) => T): T {
    const page = m.FPDF_LoadPage(doc, 0);
    try {
      return fn(page);
    } finally {
      m.FPDF_ClosePage(page);
    }
  }
  const list = (doc: number): PageObjectInfo[] => onPage(doc, (page) => listObjects(m, page));
  const apply = (doc: number, trash: Trash, op: EditOp): EditOp => onPage(doc, (page) => applyObjectOp(m, page, op as ObjectOp, trash).inverse);
  const matrices = (doc: number): number[][] =>
    onPage(doc, (page) => {
      const out: number[][] = [];
      for (let i = 0; i < m.FPDFPage_CountObjects(page); i++) {
        const obj = m.FPDFPage_GetObject(page, i);
        out.push(scratch(m, 24, (p) => (m.FPDFPageObj_GetMatrix(obj, p), [...new Float32Array(heap(m).buffer, p, 6)])));
      }
      return out;
    });

  function withDoc(fn: (doc: number, trash: Trash) => void) {
    const doc = makeObjectDoc(m);
    const trash: Trash = new Map();
    try {
      fn(doc, trash);
    } finally {
      emptyObjectTrash(m, trash);
      m.FPDF_CloseDocument(doc);
    }
  }

  function expectBounds(actual: PdfRect, expected: PdfRect) {
    for (const k of ['left', 'bottom', 'right', 'top'] as const) expect(actual[k]).toBeCloseTo(expected[k], 3);
  }

  it('flags a form XObject that holds text, and not one that only draws', () => {
    const inner = 'BT /F1 12 Tf 0 0 Td (Inside) Tj ET';
    const box = '0 0 50 50 re f';
    const re = openDoc(
      m,
      pdfOf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /T 5 0 R /B 6 0 R >> >> /Contents 4 0 R >>',
        stream('q 1 0 0 1 100 100 cm /T Do Q q 1 0 0 1 300 300 cm /B Do Q'),
        stream(inner, '/Type /XObject /Subtype /Form /BBox [0 0 200 50] /Resources << /Font << /F1 7 0 R >> >>'),
        stream(box, '/Type /XObject /Subtype /Form /BBox [0 0 50 50]'),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      ]),
    );
    const page = m.FPDF_LoadPage(re.doc, 0);
    try {
      const forms = listObjects(m, page).filter((o) => o.kind === 'form');
      expect(forms.map((f) => !!f.hasText)).toEqual([true, false]);
    } finally {
      m.FPDF_ClosePage(page);
      re.close();
    }
  });

  it('lists an image and a rectangle with bounds', () => {
    withDoc((doc) => {
      const objs = list(doc);
      expect(objs.map((o) => [o.id, o.kind])).toEqual([
        [1, 'image'],
        [2, 'path'],
      ]);
      expectBounds(objs[0].bounds, IMAGE);
      expectBounds(objs[1].bounds, RECT);
    });
  });

  it('transform moves and scales bounds as asked and the inverse restores the matrix', () => {
    withDoc((doc, trash) => {
      const before = matrices(doc);
      // Both objects together: x scales by 2, y by 0.5, about the group's corner.
      const from = { left: 100, bottom: 100, right: 380, top: 460 };
      const to = { left: 50, bottom: 200, right: 610, top: 380 };
      const op: EditOp = { type: 'transformObjects', page: 0, ids: [1, 2], kinds: ['image', 'path'], from, to };
      const inverse = apply(doc, trash, op);
      expect(inverse).toEqual({ ...op, from: to, to: from });

      const moved = list(doc);
      expectBounds(moved[0].bounds, { left: 50, bottom: 200, right: 150, top: 220 });
      expectBounds(moved[1].bounds, { left: 450, bottom: 350, right: 610, top: 380 });
      // Written into the content stream, so another reader sees it too.
      const re = openDoc(m, saveDoc(m, doc));
      try {
        expectBounds(list(re.doc)[1].bounds, { left: 450, bottom: 350, right: 610, top: 380 });
      } finally {
        re.close();
      }

      expect(apply(doc, trash, inverse)).toEqual(op);
      const after = matrices(doc);
      after.forEach((mx, i) => mx.forEach((v, j) => expect(Math.abs(v - before[i][j])).toBeLessThan(1e-6)));
    });
  });

  it('transform rejects an empty rectangle and changes nothing', () => {
    withDoc((doc, trash) => {
      const before = matrices(doc);
      const flat = { left: 100, bottom: 100, right: 100, top: 140 };
      expect(() => apply(doc, trash, { type: 'transformObjects', page: 0, ids: [1], kinds: ['image'], from: IMAGE, to: flat })).toThrow();
      expect(() => apply(doc, trash, { type: 'transformObjects', page: 0, ids: [1], kinds: ['image'], from: flat, to: IMAGE })).toThrow();
      expect(matrices(doc)).toEqual(before);
    });
  });

  it('delete then restore puts objects back at their indices', () => {
    withDoc((doc, trash) => {
      // Handles only mean something while one page load lives, so the identity checks share one.
      onPage(doc, (page) => {
        const handles = () => Array.from({ length: m.FPDFPage_CountObjects(page) }, (_, i) => m.FPDFPage_GetObject(page, i));
        const original = handles();
        const undo = applyObjectOp(m, page, { type: 'deleteObjects', page: 0, ids: [2, 1], kinds: ['path', 'image'] }, trash).inverse;
        expect(undo).toMatchObject({ type: 'restoreObjects', page: 0, at: [1, 2] });
        expect(listObjects(m, page)).toEqual([]);
        expect(handles()).toEqual([original[0]]);
        expect(trash.size).toBe(1);

        const redo = applyObjectOp(m, page, undo as ObjectOp, trash).inverse;
        expect(redo).toEqual({ type: 'deleteObjects', page: 0, ids: [1, 2], kinds: ['image', 'path'] });
        // The exact original objects, not copies.
        expect(handles()).toEqual(original);
        expect(trash.size).toBe(0);
      });
      expect(list(doc).map((o) => [o.id, o.kind])).toEqual([
        [1, 'image'],
        [2, 'path'],
      ]);

      // Redo and undo again, each on its own page load as the worker does, checked in the saved file.
      const before = list(doc);
      const undo2 = apply(doc, trash, { type: 'deleteObjects', page: 0, ids: [1, 2], kinds: ['image', 'path'] });
      const re = openDoc(m, saveDoc(m, doc));
      try {
        expect(list(re.doc)).toEqual([]);
      } finally {
        re.close();
      }
      apply(doc, trash, undo2);
      const back = openDoc(m, saveDoc(m, doc));
      try {
        expect(list(back.doc)).toEqual(before);
      } finally {
        back.close();
      }
    });
  });

  it('stale ids are rejected', () => {
    withDoc((doc, trash) => {
      const before = matrices(doc);
      const t = (ids: number[], kinds: PageObjectInfo['kind'][]): EditOp => ({ type: 'transformObjects', page: 0, ids, kinds, from: IMAGE, to: RECT });
      const d = (ids: number[], kinds: PageObjectInfo['kind'][]): EditOp => ({ type: 'deleteObjects', page: 0, ids, kinds });
      for (const op of [
        t([1], ['path']), // kind differs
        t([0], ['image']), // a text object
        t([3], ['image']), // past the end: the object count changed
        t([1, 2], ['image']), // one kind per id
        t([1, 1], ['image', 'image']),
        t([], []),
        d([2], ['image']),
        d([5], ['path']),
        d([1], []),
      ]) {
        expect(() => apply(doc, trash, op)).toThrow(new Error(STALE));
      }
      expect(matrices(doc)).toEqual(before);
      expect(trash.size).toBe(0);
    });
  });

  it('a restore whose kept objects are gone throws a recognisable error', () => {
    withDoc((doc, trash) => {
      const undo = apply(doc, trash, { type: 'deleteObjects', page: 0, ids: [1], kinds: ['image'] });
      emptyObjectTrash(m, trash);
      let err: unknown;
      try {
        apply(doc, trash, undo);
      } catch (e) {
        err = e;
      }
      expect(err).toMatchObject({ code: UNDO_GONE });
      expect(list(doc).map((o) => o.kind)).toEqual(['path']);
    });
  });
});

// Signed and permission-locked documents. The locked case is stubbed: PDFium can't write an
// encrypted file, and a hand-built one would need RC4/AES keys. So the permission bits are
// fed in through a fake module; the plain-document case runs against the real one.
describe('docSafety', () => {
  it('reports zero signatures for a plain document', () => {
    // Saved and reopened: a document built in memory has no parsed permissions, a loaded file does.
    const made = makeTextDoc(m, [{ text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 12 }]);
    const bytes = saveDoc(m, made);
    m.FPDF_CloseDocument(made);
    const opened = openDoc(m, bytes);
    try {
      expect(docSafety(m, opened.doc)).toEqual({ signatures: 0, canModify: true });
    } finally {
      opened.close();
    }
  });

  const stub = (perms: number, sigs = 0) =>
    ({ FPDF_GetDocPermissions: () => perms, FPDF_GetSignatureCount: () => sigs }) as unknown as WrappedPdfiumModule;

  it('reports canModify false for a document with the modify bit cleared', () => {
    expect(docSafety(stub(0xfffffffb), 0).canModify).toBe(false);
    // Printing and copying allowed, modifying not: still locked.
    expect(docSafety(stub(0xfffff0fb), 0).canModify).toBe(false);
  });

  it('allows modifying when the bit is set, including the all-ones value of an unencrypted file', () => {
    expect(docSafety(stub(0xffffffff), 0).canModify).toBe(true);
    expect(docSafety(stub(-1), 0).canModify).toBe(true);
    expect(docSafety(stub(0x4), 0).canModify).toBe(true);
  });

  it('counts signatures, treating an unreadable count as none', () => {
    expect(docSafety(stub(0xffffffff, 2), 0).signatures).toBe(2);
    expect(docSafety(stub(0xffffffff, -1), 0).signatures).toBe(0);
  });
});

describe('edit text: spacing and style', () => {
  type Trash = Map<number, number[]>;

  /** Open bytes, run fn on page 0 with a fresh trash, clean up. */
  function withBytes<T>(bytes: Uint8Array, fn: (doc: number, page: number, trash: Trash) => T): T {
    const re = openDoc(m, bytes);
    const page = m.FPDF_LoadPage(re.doc, 0);
    const trash: Trash = new Map();
    try {
      return fn(re.doc, page, trash);
    } finally {
      emptyObjectTrash(m, trash);
      m.FPDF_ClosePage(page);
      re.close();
    }
  }

  const lineOf = (page: number) => groupRuns(listTextRuns(m, page));
  const firstText = (page: number) => {
    const n = m.FPDFPage_CountObjects(page);
    for (let i = 0; i < n; i++) if (m.FPDFPageObj_GetType(m.FPDFPage_GetObject(page, i)) === 1) return m.FPDFPage_GetObject(page, i);
    throw new Error('no text');
  };
  const ink = (page: number) => {
    const px = renderPage(m, page, 612, 792);
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] < 128) n++;
    return n;
  };

  it('reads no space between two objects that touch, however wide the side bearings', () => {
    // Helvetica's "1" is 0.556 em wide with 0.3 em of side bearing between two of them: as
    // outlines they look a word apart. The second starts exactly where the first one ends.
    const touching = handPdf('BT /F1 20 Tf 72 700 Td (1) Tj ET BT /F1 20 Tf 83.12 700 Td (1) Tj ET');
    expect(withBytes(touching, (_d, page) => lineOf(page).map((l) => l.text))).toEqual(['11']);
    // Measured between outlines, as before, the same two read as "1 1": the reported bug.
    const outlines = withBytes(touching, (_d, page) => groupRuns(listTextRuns(m, page).map(({ advance: _a, ...r }) => r)));
    expect(outlines.map((l) => l.text)).toEqual(['1 1']);
    // A real space (0.278 em) between them still reads as one.
    const spaced = handPdf('BT /F1 20 Tf 72 700 Td (1) Tj ET BT /F1 20 Tf 88.68 700 Td (1) Tj ET');
    expect(withBytes(spaced, (_d, page) => lineOf(page).map((l) => l.text))).toEqual(['1 1']);
  });

  it('a restyle of a line in two touching objects writes no space into it', () => {
    const bytes = handPdf('BT /F1 20 Tf 72 700 Td (Hel) Tj ET BT /F1 20 Tf 87 700 Td (lo) Tj ET');
    withBytes(bytes, (doc, page, trash) => {
      const [l] = lineOf(page);
      expect(l.text).toBe('Hello');
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: l.runIds, expect: l.runTexts, text: l.text, style: { color: [255, 0, 0] } }, trash);
      expect(lineOf(page).map((x) => x.text)).toEqual(['Hello']);
    });
  });

  it('reads bold and italic from the font descriptor when the name says nothing', () => {
    const bytes = pdfOf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /TrueType /BaseFont /Neutral /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>',
      stream('BT /F1 20 Tf 72 700 Td (Plain) Tj ET'),
      '<< /Type /FontDescriptor /FontName /Neutral /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle -12 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 165 >>',
    ]);
    const [run] = withBytes(bytes, (_d, page) => listTextRuns(m, page));
    expect(run.font.bold).toBe(true);
    expect(run.font.italic).toBe(true);
  });

  it('reads weight and slant from abbreviated and TeX font names', () => {
    for (const [name, bold, italic] of [
      ['CMBX10', true, false],
      ['CMTI10', false, true],
      ['CMR10', false, false],
      ['NimbusRomNo9L-Medi', true, false],
      ['MinionPro-It', false, true],
      ['Arial-BoldItalicMT', true, true],
    ] as const) {
      const [run] = withBytes(handPdf('BT /F1 20 Tf 72 700 Td (Abc) Tj ET', name), (_d, page) => listTextRuns(m, page));
      expect([name, run.font.bold, run.font.italic]).toEqual([name, bold, italic]);
    }
  });

  it('bold on draws the line stroked in its own font; undo and bold off take it away', () => {
    withBytes(handPdf('BT /F1 24 Tf 72 700 Td (Plain words) Tj ET'), (doc, page, trash) => {
      const before = ink(page);
      const op: EditOp = { type: 'setLineText', page: 0, runIds: [0], expect: ['Plain words'], text: 'Plain words', style: { bold: true } };
      const undo = applySetLineText(m, doc, page, op as Extract<EditOp, { type: 'setLineText' }>, trash).inverse;
      const [run] = listTextRuns(m, page);
      expect(run.font.name).toBe('Helvetica');
      expect(run.fakeBold).toBe(true);
      expect(groupRuns([run])[0].bold).toBe(true);
      const bolder = ink(page);
      // Visibly heavier, but not a blob (the stroke width is in the page's units).
      expect(bolder).toBeGreaterThan(before * 1.15);
      expect(bolder).toBeLessThan(before * 2);
      applyLineOp(m, doc, page, undo as Extract<EditOp, { type: 'restoreLine' }>, trash);
      expect(listTextRuns(m, page)[0].fakeBold).toBeUndefined();
      // And off again on the faked bold.
      applySetLineText(m, doc, page, op as Extract<EditOp, { type: 'setLineText' }>, trash);
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Plain words'], text: 'Plain words', style: { bold: false } }, trash);
      expect(listTextRuns(m, page)[0].fakeBold).toBeUndefined();
      expect(ink(page)).toBeLessThan(before * 1.05);
    });
  });

  it('italic on slants the line without changing its size; off stands it up again', () => {
    withBytes(handPdf('BT /F1 24 Tf 72 700 Td (Plain) Tj ET'), (doc, page, trash) => {
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Plain'], text: 'Plain', style: { italic: true } }, trash);
      const [run] = listTextRuns(m, page);
      expect(run.fakeItalic).toBe(true);
      expect(run.fontSize).toBeCloseTo(24, 3);
      expect(run.baseline.x).toBeCloseTo(72, 3);
      // An edit that doesn't mention italic keeps it.
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Plain'], text: 'Plainer' }, trash);
      expect(listTextRuns(m, page)[0].fakeItalic).toBe(true);
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Plainer'], text: 'Plainer', style: { italic: false } }, trash);
      const [up] = listTextRuns(m, page);
      expect(up.fakeItalic).toBeUndefined();
      expect(up.fontSize).toBeCloseTo(24, 3);
    });
  });

  it('turning off a real bold or italic face uses the regular standard font', () => {
    withBytes(handPdf('BT /F1 24 Tf 72 700 Td (Strong) Tj ET', 'Times-BoldItalic'), (doc, page, trash) => {
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Strong'], text: 'Strong', style: { bold: false } }, trash);
      expect(listTextRuns(m, page)[0].font).toMatchObject({ bold: false, italic: true, serif: true });
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Strong'], text: 'Strong', style: { italic: false } }, trash);
      expect(listTextRuns(m, page)[0].font).toMatchObject({ name: 'Times-Roman', bold: false, italic: false });
    });
  });

  it('an edit in a line of several objects never runs into the words after it', () => {
    // "The quick brown fox" as four objects, one Helvetica space (5.56 pt) apart.
    const bytes = handPdf('BT /F1 20 Tf 72 700 Td (The) Tj ET BT /F1 20 Tf 112.02 700 Td (quick) Tj ET BT /F1 20 Tf 164.26 700 Td (brown) Tj ET BT /F1 20 Tf 224.28 700 Td (fox) Tj ET');
    for (const [typed, spans] of [
      ['The quickest brown fox', undefined],
      ['The `quick` brown fox', parseMarkup('The `quick` brown fox').spans],
      ['The q brown fox', undefined],
    ] as const) {
      withBytes(bytes, (doc, page, trash) => {
        const [l] = lineOf(page);
        expect(l.text).toBe('The quick brown fox');
        const plain = parseMarkup(typed).plain;
        const e = planLineEdit(l, plain, spans ? [...spans] : undefined)!;
        applySetLineText(m, doc, page, { type: 'setLineText', page: 0, ...e }, trash);
        const runs = listTextRuns(m, page).sort((a, b) => a.advance!.left - b.advance!.left);
        // Untouched words before the change keep their place exactly.
        expect(runs[0]).toMatchObject({ text: 'The' });
        expect(runs[0].advance!.left).toBeCloseTo(72, 1);
        for (let i = 1; i < runs.length; i++) expect(runs[i].advance!.left).toBeGreaterThanOrEqual(runs[i - 1].advance!.right - 0.01);
        // And the page reads the words back with single spaces, no more.
        expect(groupRuns(listTextRuns(m, page)).map((x) => x.text).join(' ')).toBe(plain);
      });
    }
  });

  it('draws spans one after the other: code in Courier, bold stroked; undo and redo exactly', () => {
    withBytes(handPdf('BT /F1 20 Tf 72 700 Td (call printf now) Tj ET'), (doc, page, trash) => {
      const op: EditOp = {
        type: 'setLineText', page: 0, runIds: [0], expect: ['call printf now'], text: 'call printf now',
        spans: [{ text: 'call ' }, { text: 'printf', code: true }, { text: ' ' }, { text: 'now', bold: true }],
      };
      const shape = () =>
        listTextRuns(m, page).map((r) => ({ text: r.text, font: r.font.name, bold: !!r.fakeBold, x: r.advance!.left, end: r.advance!.right, space: r.spaceWidth ?? 0 }));
      const undo = applyLineOp(m, doc, page, op as Extract<EditOp, { type: 'setLineText' }>, trash).inverse;
      const drawn = shape();
      expect(drawn.map(({ text, font, bold }) => [text, font, bold])).toEqual([
        ['call', 'Helvetica', false],
        ['printf', 'Courier', false],
        ['now', 'Helvetica', true],
      ]);
      expect(drawn[0].x).toBeCloseTo(72, 1);
      // Each starts one Helvetica space after the last one ends: read back as words again.
      for (let i = 1; i < drawn.length; i++) expect(drawn[i].x - drawn[i - 1].end).toBeCloseTo(drawn[0].space, 1);
      expect(undo).toMatchObject({ type: 'restoreLine', remove: 0, count: 3, texts: ['call', 'printf', 'now'] });

      const redo = applyLineOp(m, doc, page, undo as Extract<EditOp, { type: 'restoreLine' }>, trash).inverse;
      expect(listTextRuns(m, page).map((r) => [r.text, r.font.name])).toEqual([['call printf now', 'Helvetica']]);
      expect(redo).toMatchObject({ type: 'setLineText', text: 'call printf now', spans: op.spans });
      applyLineOp(m, doc, page, redo as Extract<EditOp, { type: 'setLineText' }>, trash);
      expect(shape()).toEqual(drawn);
    });
  });

  it('spans keep a slanted line slanted, and refuse characters Courier lacks, changing nothing', () => {
    withBytes(handPdf('BT /F1 20 Tf 72 700 Td (keep it) Tj ET'), (doc, page, trash) => {
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['keep it'], text: 'keep it', spans: [{ text: 'keep ', italic: true }, { text: 'it' }] }, trash);
      expect(listTextRuns(m, page).map((r) => [r.text, !!r.fakeItalic])).toEqual([['keep', true], ['it', false]]);
    });
    withBytes(handPdf('BT /F1 20 Tf 72 700 Td (x) Tj ET'), (doc, page, trash) => {
      const op = { type: 'setLineText' as const, page: 0, runIds: [0], expect: ['x'], text: 'x ж', spans: [{ text: 'x ' }, { text: 'ж', code: true }] };
      expect(() => applySetLineText(m, doc, page, op, trash)).toThrow(/can't be used/);
      expect(listTextRuns(m, page).map((r) => r.text)).toEqual(['x']);
      // Spans that don't add up to the text are refused too.
      expect(() => applySetLineText(m, doc, page, { ...op, text: 'y', spans: [{ text: 'x' }] }, trash)).toThrow();
      expect(listTextRuns(m, page).map((r) => r.text)).toEqual(['x']);
    });
  });

  it('an edit keeps an existing bold and italic face, and the stroke width of stroked bold', () => {
    withBytes(handPdf('BT /F1 24 Tf 72 700 Td (Strong) Tj ET', 'Helvetica-BoldOblique'), (doc, page, trash) => {
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Strong'], text: 'Stronger' }, trash);
      expect(listTextRuns(m, page)[0].font).toMatchObject({ bold: true, italic: true });
    });
    withBytes(handPdf('1.5 w BT 2 Tr /F1 24 Tf 72 700 Td (Heavy) Tj ET'), (doc, page, trash) => {
      applySetLineText(m, doc, page, { type: 'setLineText', page: 0, runIds: [0], expect: ['Heavy'], text: 'Heavier' }, trash);
      const obj = firstText(page);
      expect(m.FPDFTextObj_GetTextRenderMode(obj)).toBe(2);
      expect(scratch(m, 4, (p) => (m.FPDFPageObj_GetStrokeWidth(obj, p), new Float32Array(heap(m).buffer, p, 1)[0]))).toBeCloseTo(1.5, 3);
    });
  });
});
