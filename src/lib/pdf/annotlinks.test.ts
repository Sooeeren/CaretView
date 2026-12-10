import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, saveDoc, withWide } from './testkit';
import { addPopup, linkReply, popupRect, replyIndices } from './annotlinks';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

const TEXT = 1;
const HIGHLIGHT = 9;

function annotOn(page: number, subtype: number, contents: string): number {
  const a = m.EPDFPage_CreateAnnot(page, subtype);
  withWide(m, contents, (p) => m.FPDFAnnot_SetStringValue(a, 'Contents', p));
  return a;
}

describe('pop-ups and replies', () => {
  it('finds a pop-up and replies, and links recreated ones back', () => {
    const doc = m.FPDF_CreateNewDocument();
    m.FPDF_ClosePage(m.FPDFPage_New(doc, 0, 612, 792));
    let page = m.FPDF_LoadPage(doc, 0);
    const parent = annotOn(page, HIGHLIGHT, 'parent');
    const rect = { left: 300, bottom: 500, right: 480, top: 600 };
    addPopup(m, page, parent, rect);
    const reply = annotOn(page, TEXT, 'a reply');
    expect(linkReply(m, reply, parent)).toBe(true);
    m.FPDFPage_CloseAnnot(reply);
    m.FPDFPage_CloseAnnot(parent);
    m.FPDF_ClosePage(page);

    // Read it back from a saved file, as the worker would see a foreign document.
    const re = openDoc(m, saveDoc(m, doc));
    m.FPDF_CloseDocument(doc);
    page = m.FPDF_LoadPage(re.doc, 0);
    const p0 = m.FPDFPage_GetAnnot(page, 0);
    const got = popupRect(m, p0)!;
    expect(got.left).toBeCloseTo(300);
    expect(got.top).toBeCloseTo(600);
    const replies = replyIndices(m, page, p0);
    m.FPDFPage_CloseAnnot(p0);
    expect(replies).toHaveLength(1);
    const r = m.FPDFPage_GetAnnot(page, replies[0]);
    expect(m.FPDFAnnot_GetSubtype(r)).toBe(TEXT);
    // Nothing replies to the reply.
    expect(replyIndices(m, page, r)).toEqual([]);
    m.FPDFPage_CloseAnnot(r);
    m.FPDF_ClosePage(page);
    re.close();
  });

  it('has no pop-up and no replies for a plain annotation', () => {
    const doc = m.FPDF_CreateNewDocument();
    m.FPDF_ClosePage(m.FPDFPage_New(doc, 0, 612, 792));
    const page = m.FPDF_LoadPage(doc, 0);
    const a = annotOn(page, HIGHLIGHT, 'alone');
    expect(popupRect(m, a)).toBeUndefined();
    expect(replyIndices(m, page, a)).toEqual([]);
    m.FPDFPage_CloseAnnot(a);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });
});
