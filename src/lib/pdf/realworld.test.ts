// M8 real-world check: reword a line in PDFs made by real producers (scripts/make-qa-pdfs.ps1),
// save, reopen, then undo and redo. A fixture that wasn't generated on this machine is skipped.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, saveDoc } from './testkit';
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
