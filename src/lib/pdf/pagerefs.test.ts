import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, saveDoc, scratch } from './testkit';
import { clearRefs, collectRefs, restoreRefs } from './pagerefs';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

/**
 * Three pages. Page 2 (index 1) is the target of: a bookmark (XYZ y=700), an old-style
 * /Dests entry "old" (XYZ y=650), a /Names tree entry "new" (Fit) and a link on page 1.
 * Page 2 also has a link of its own, back to page 1 (Fit).
 */
function refsPdf(): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R /Dests << /old [4 0 R /XYZ 0 650 0] >> /Names << /Dests << /Names [(new) [4 0 R /Fit]] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [6 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [7 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] >>',
    '<< /Type /Annot /Subtype /Link /Rect [10 10 100 40] /Dest [4 0 R /XYZ 0 500 0] >>',
    '<< /Type /Annot /Subtype /Link /Rect [10 10 100 40] /A << /S /GoTo /D [3 0 R /Fit] >> >>',
    '<< /Title (Two) /Parent 9 0 R /Dest [4 0 R /XYZ 0 700 0] >>',
    '<< /Type /Outlines /First 8 0 R /Last 8 0 R /Count 1 >>',
  ];
  let s = '%PDF-1.7\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(s.length);
    s += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new TextEncoder().encode(s);
}

const named = (doc: number, name: string) => {
  const d = m.FPDF_GetNamedDestByName(doc, name);
  return d ? m.FPDFDest_GetDestPageIndex(doc, d) : null;
};
const bookmarkPage = (doc: number) => {
  const bm = m.FPDFBookmark_GetFirstChild(doc, 0);
  const d = m.FPDFBookmark_GetDest(doc, bm);
  return d ? m.FPDFDest_GetDestPageIndex(doc, d) : null;
};
const linkTarget = (doc: number, pageIndex: number) => {
  const page = m.FPDF_LoadPage(doc, pageIndex);
  const annot = m.FPDFPage_GetAnnot(page, 0);
  const link = m.FPDFAnnot_GetLink(annot);
  let dest = m.FPDFLink_GetDest(doc, link);
  if (!dest) dest = m.FPDFAction_GetDest(doc, m.FPDFLink_GetAction(link));
  const target = dest ? m.FPDFDest_GetDestPageIndex(doc, dest) : null;
  m.FPDFPage_CloseAnnot(annot);
  m.FPDF_ClosePage(page);
  return target;
};
const importAt = (dest: number, src: number, index: number, at: number) =>
  scratch(m, 4, (p) => {
    new Int32Array((m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, p, 1)[0] = index;
    return m.FPDF_ImportPagesByIndex(dest, src, p, 1, at);
  });

describe('references to a deleted page', () => {
  it('finds every kind of reference', () => {
    const d = openDoc(m, refsPdf());
    const refs = collectRefs(m, d.doc, new Set([1]));
    expect(refs.map((r) => r.kind).sort()).toEqual(['bookmark', 'link', 'link', 'named', 'named']);
    const bm = refs.find((r) => r.kind === 'bookmark')!;
    expect(bm.view.params[1]).toBeCloseTo(700);
    d.close();
  });

  it('clears named destinations on delete and aims everything at the page again on undo', () => {
    const d = openDoc(m, refsPdf());
    const refs = collectRefs(m, d.doc, new Set([1]));
    const trash = m.FPDF_CreateNewDocument();
    expect(importAt(trash, d.doc, 1, 0)).toBeTruthy();
    m.FPDFPage_Delete(d.doc, 1);
    clearRefs(m, d.doc, refs);
    // Names-tree entries can be removed; PDFium has no call that removes an entry from the old
    // catalog /Dests dictionary, so that one dangles until undo.
    expect(named(d.doc, 'new')).toBeNull();
    expect(named(d.doc, 'old')).toBe(-1);

    // Undo: the page comes back as a new object, then the references are re-aimed.
    expect(importAt(d.doc, trash, 0, 1)).toBeTruthy();
    restoreRefs(m, d.doc, refs);
    m.FPDF_CloseDocument(trash);

    const re = openDoc(m, saveDoc(m, d.doc));
    d.close();
    expect(bookmarkPage(re.doc)).toBe(1);
    expect(named(re.doc, 'old')).toBe(1);
    expect(named(re.doc, 'new')).toBe(1);
    expect(linkTarget(re.doc, 0)).toBe(1); // the link on page 1 to the restored page
    expect(linkTarget(re.doc, 1)).toBe(0); // the restored page's own link back to page 1
    re.close();
  });
});
