// M8 real-world check: reword a line in PDFs made by real producers (scripts/make-qa-pdfs.ps1),
// save, reopen, then undo and redo. A fixture that wasn't generated on this machine is skipped.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, saveDoc, textOf } from './testkit';
import { applyLineOp, emptyObjectTrash, listTextRuns, type LineOp, type ObjectTrash } from './pageobjects';
import { groupRuns } from '../edit/textlines';
import type { EditOp } from './protocol';

const fixture = (f: string) => new URL(`./fixtures/real/${f}.pdf`, import.meta.url);

function lines(m: WrappedPdfiumModule, doc: number) {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    return groupRuns(listTextRuns(m, page));
  } finally {
    m.FPDF_ClosePage(page);
  }
}

function apply(m: WrappedPdfiumModule, doc: number, op: EditOp, trash: ObjectTrash): EditOp {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    return applyLineOp(m, doc, page, op as LineOp, trash).inverse;
  } finally {
    m.FPDF_ClosePage(page);
  }
}

describe.each(['chrome', 'word'])('real PDF: %s', (name) => {
  it.skipIf(!existsSync(fixture(name)))('rewords a line, survives save and reopen, undoes and redoes', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    let re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const before = lines(m, re.doc);
    const target = before.find((l) => l.text.includes('quick brown fox'));
    expect(target, 'the body line is found').toBeDefined();
    const others = before.filter((l) => l !== target).map((l) => l.text);

    // Only letters the line already prints, so the embedded subset font is kept.
    const text = target!.text.replace('quick brown fox', 'brown quick fox');
    const op: EditOp = { type: 'setLineText', page: 0, runIds: target!.runIds, expect: [...target!.runTexts], text };
    const inverse = apply(m, re.doc, op, trash);

    const saved = saveDoc(m, re.doc);
    re.close();
    re = openDoc(m, saved);
    const after = lines(m, re.doc).map((l) => l.text);
    expect(after).toContain(text);
    for (const o of others) expect(after).toContain(o);
    re.close();

    // Undo and redo run on the live document, like the app's history.
    re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const t2 = lines(m, re.doc).find((l) => l.text === target!.text)!;
    const inv2 = apply(m, re.doc, { ...op, runIds: t2.runIds }, trash);
    apply(m, re.doc, inv2, trash);
    expect(lines(m, re.doc).map((l) => l.text)).toEqual(before.map((l) => l.text));
    const redo = lines(m, re.doc).find((l) => l.text === target!.text)!;
    apply(m, re.doc, { ...op, runIds: redo.runIds, expect: [...redo.runTexts] }, trash);
    expect(lines(m, re.doc).map((l) => l.text)).toContain(text);
    void inverse;
    re.close();
    emptyObjectTrash(m, trash);
  });
});

// Chrome embeds the Japanese line as a subset Identity-H CID font, split over two objects.
// Review Focus 4: SetText into such a font must either read back exactly or be refused.
describe('real PDF: chrome, Japanese line', () => {
  const name = 'chrome';
  const JA = '日本語のテキストを編集します';

  it.skipIf(!existsSync(fixture(name)))('rewords with characters the subset already has, keeping its font, and saves', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    let re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const target = lines(m, re.doc).find((l) => l.text.includes('日'));
    expect(target?.text, 'no space is made up between the two objects').toBe(JA);

    // Characters the line already prints, reordered. Not 日: PDFium decodes it from this font
    // but can't encode it back (see the next test).
    const text = 'テキストの本語を編集します';
    apply(m, re.doc, { type: 'setLineText', page: 0, runIds: target!.runIds, expect: [...target!.runTexts], text }, trash);
    const saved = saveDoc(m, re.doc);
    re.close();
    re = openDoc(m, saved);
    const after = lines(m, re.doc).find((l) => l.text === text);
    expect(after, 'the reworded line survives save and reopen').toBeDefined();
    expect(after!.font.name).toBe(target!.font.name);
    re.close();
    emptyObjectTrash(m, trash);
  });

  it.skipIf(!existsSync(fixture(name)))('names only the character the font cannot encode back, not the whole line', async () => {
    // 日 is printed in the font, so the font plan keeps it; SetText then silently drops it.
    // The read-back check must refuse the edit and blame 日 alone.
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    const re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const before = lines(m, re.doc).map((l) => l.text);
    const target = lines(m, re.doc).find((l) => l.text.includes('日'))!;
    const op: EditOp = { type: 'setLineText', page: 0, runIds: target.runIds, expect: [...target.runTexts], text: '日本語を編集します' };
    expect(() => apply(m, re.doc, op, trash)).toThrow(/can't be used in this font: 日$/);
    expect(lines(m, re.doc).map((l) => l.text)).toEqual(before);
    re.close();
    emptyObjectTrash(m, trash);
  });

  it.skipIf(!existsSync(fixture(name)))('refuses a character the subset lacks, naming it, and changes nothing', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    const re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const before = lines(m, re.doc).map((l) => l.text);
    const target = lines(m, re.doc).find((l) => l.text.includes('日'))!;
    const op: EditOp = { type: 'setLineText', page: 0, runIds: target.runIds, expect: [...target.runTexts], text: '漢字を編集します' };
    expect(() => apply(m, re.doc, op, trash)).toThrow(/can't be used in this font: .*漢/);
    expect(lines(m, re.doc).map((l) => l.text)).toEqual(before);
    re.close();
    emptyObjectTrash(m, trash);
  });
});

// Word writes word spaces as positioning, so its subset fonts have no space glyph. A line
// rewritten in such a font must not draw spaces (they show as boxes): words go one object
// each, with a gap, and the line still reads back with its spaces.
describe('real PDF: word, subset font without a space', () => {
  const name = 'word';
  it.skipIf(!existsSync(fixture(name)))('draws no space characters in the kept font', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    const re = openDoc(m, new Uint8Array(readFileSync(fixture(name))));
    const target = lines(m, re.doc).find((l) => l.text.includes('second paragraph'))!;
    expect(target).toBeDefined();
    const text = target.text.replace('paragraph', 'section');
    apply(m, re.doc, { type: 'setLineText', page: 0, runIds: target.runIds, expect: [...target.runTexts], text }, trash);
    expect(lines(m, re.doc).map((l) => l.text)).toContain(text);
    const page = m.FPDF_LoadPage(re.doc, 0);
    const texts: string[] = [];
    for (let i = 0; i < m.FPDFPage_CountObjects(page); i++) {
      const o = m.FPDFPage_GetObject(page, i);
      if (m.FPDFPageObj_GetType(o) === 1) texts.push(textOf(m, page, o));
    }
    m.FPDF_ClosePage(page);
    const words = texts.filter((t) => text.includes(t.trim()) && !target.runTexts.includes(t));
    expect(words.length).toBeGreaterThan(1);
    for (const t of words) expect(t.trim()).not.toMatch(/\s/);
    re.close();
    emptyObjectTrash(m, trash);
  });
});
