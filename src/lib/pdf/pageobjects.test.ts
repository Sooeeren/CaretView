import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, makeTextDoc, openDoc, saveDoc, scratch } from './testkit';
import { applyLineOp, applySetLineText, emptyObjectTrash, knownCharsOf, listTextRuns, UNDO_GONE } from './pageobjects';
import type { EditOp, TextRun } from './protocol';

const SUBSET = new Uint8Array(readFileSync(new URL('./fixtures/subset.pdf', import.meta.url)));

/** A one-page PDF with a Helvetica font /F1 and the given content stream, written by hand. */
function handPdf(content: string): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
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

  it('an edit in the same font leaves the original object untouched', () => {
    withSubset((doc, trash) => {
      const [before] = runs(doc);
      const undo = edit(doc, trash, { type: 'setLineText', page: 0, runIds: [0], expect: ['Hello world'], text: 'Hello wor' });
      const [run] = runs(doc);
      expect(run.text).toBe('Hello wor');
      expect(run.font.name).toBe(before.font.name);
      expect(run.fontSize).toBeCloseTo(before.fontSize, 3);
      expect(run.baseline.x).toBeCloseTo(before.baseline.x, 3);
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
