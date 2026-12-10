// The PDFium behaviour that deletePages' bookmark clean-up (pdfium.worker.ts) relies on:
// after a page is deleted, a bookmark aimed at it reads page index -1, and
// EPDFBookmark_ClearTarget turns it into a plain heading. (The worker itself can't be
// imported in Node, so this pins the API contract instead.)
import { describe, expect, it } from 'vitest';
import { loadPdfium, openDoc, saveDoc, withWide } from './testkit';

describe('bookmarks aimed at a deleted page', () => {
  it('read page -1 and can have their target cleared', async () => {
    const m = await loadPdfium();
    const src = m.FPDF_CreateNewDocument();
    for (let i = 0; i < 3; i++) m.FPDF_ClosePage(m.FPDFPage_New(src, i, 612, 792));
    for (let i = 0; i < 3; i++) {
      const bm = withWide(m, `Chapter ${i}`, (p) => m.EPDFBookmark_Create(src, p));
      m.EPDFBookmark_AppendChild(src, 0, bm);
      const page = m.FPDF_LoadPage(src, i);
      m.EPDFBookmark_SetDest(src, bm, m.EPDFDest_CreateXYZ(page, false, 0, true, 700, false, 0));
      m.FPDF_ClosePage(page);
    }
    const re = openDoc(m, saveDoc(m, src));
    const pagesOf = () => {
      const out: number[] = [];
      for (let bm = m.FPDFBookmark_GetFirstChild(re.doc, 0); bm; bm = m.FPDFBookmark_GetNextSibling(re.doc, bm)) {
        const dest = m.FPDFBookmark_GetDest(re.doc, bm);
        if (dest) out.push(m.FPDFDest_GetDestPageIndex(re.doc, dest));
      }
      return out;
    };
    const before = pagesOf();
    expect(before).toContain(1);

    m.FPDFPage_Delete(re.doc, 1);
    expect(pagesOf()).toContain(-1);

    for (let bm = m.FPDFBookmark_GetFirstChild(re.doc, 0); bm; bm = m.FPDFBookmark_GetNextSibling(re.doc, bm)) {
      const dest = m.FPDFBookmark_GetDest(re.doc, bm);
      if (dest && m.FPDFDest_GetDestPageIndex(re.doc, dest) < 0) expect(m.EPDFBookmark_ClearTarget(bm)).toBe(true);
    }
    expect(pagesOf()).not.toContain(-1);
    // The bookmarks that pointed at surviving pages still do (page 2 is now page 1).
    expect(pagesOf()).toContain(0);
    expect(pagesOf()).toContain(1);
    re.close();
  });
});
