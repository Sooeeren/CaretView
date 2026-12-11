// Links the Link tool adds, edits and removes must survive a save and read back exactly,
// because undo recreates them from what readLink returns.
import { describe, expect, it } from 'vitest';
import { applySetLink, normalizeUri, readLink } from './linkannots';
import { loadPdfium, openDoc, saveDoc } from './testkit';
import type { LinkSpec } from './protocol';

async function twoPages() {
  const m = await loadPdfium();
  const doc = m.FPDF_CreateNewDocument();
  for (let i = 0; i < 2; i++) m.FPDF_ClosePage(m.FPDFPage_New(doc, i, 612, 792));
  return { m, doc };
}

const rect = { left: 72, bottom: 600, right: 272, top: 630 };

describe('normalizeUri', () => {
  it('adds https:// to a bare address and keeps other schemes', () => {
    expect(normalizeUri(' example.com/a ')).toBe('https://example.com/a');
    expect(normalizeUri('mailto:someone@example.com')).toBe('mailto:someone@example.com');
    expect(normalizeUri('http://x.org')).toBe('http://x.org');
  });
  it('percent-encodes characters outside printable ASCII', () => {
    expect(normalizeUri('https://example.com/a b/ü')).toBe('https://example.com/a%20b/%C3%BC');
  });
});

describe('link annotations', () => {
  it('a web link and a page link read back after saving', async () => {
    const { m, doc } = await twoPages();
    const page = m.FPDF_LoadPage(doc, 0);
    applySetLink(m, doc, page, { add: { id: 'web', rect, uri: 'example.com' } });
    applySetLink(m, doc, page, { add: { id: 'toc', rect: { ...rect, bottom: 500, top: 530 }, page: 1, y: 700 } });
    m.FPDF_ClosePage(page);

    const re = openDoc(m, saveDoc(m, doc));
    const p = m.FPDF_LoadPage(re.doc, 0);
    const links: LinkSpec[] = [];
    for (let i = 0; i < m.FPDFPage_GetAnnotCount(p); i++) {
      const a = m.FPDFPage_GetAnnot(p, i);
      const l = readLink(m, re.doc, a);
      if (l) links.push(l);
      m.FPDFPage_CloseAnnot(a);
    }
    expect(links).toHaveLength(2);
    const web = links.find((l) => l.id === 'web')!;
    expect(web.uri).toBe('https://example.com');
    expect(web.rect.left).toBeCloseTo(72);
    expect(web.rect.top).toBeCloseTo(630);
    const toc = links.find((l) => l.id === 'toc')!;
    expect(toc.page).toBe(1);
    expect(toc.y).toBeCloseTo(700);
    m.FPDF_ClosePage(p);
    re.close();
    m.FPDF_CloseDocument(doc);
  });

  it('editing returns an inverse that restores the old link', async () => {
    const { m, doc } = await twoPages();
    const page = m.FPDF_LoadPage(doc, 0);
    applySetLink(m, doc, page, { add: { id: 'a', rect, uri: 'https://old.example' } });

    const inverse = applySetLink(m, doc, page, { remove: 'a', add: { id: 'b', rect, page: 1 } });
    expect(inverse.remove).toBe('b');
    expect(inverse.add?.uri).toBe('https://old.example');
    expect(m.FPDFPage_GetAnnotCount(page)).toBe(1);

    const redo = applySetLink(m, doc, page, inverse);
    expect(redo.remove).toBe('a');
    expect(redo.add?.page).toBe(1);
    const a = m.FPDFPage_GetAnnot(page, 0);
    expect(readLink(m, doc, a)?.uri).toBe('https://old.example');
    m.FPDFPage_CloseAnnot(a);

    // Removing leaves an inverse that only adds.
    const undoRemove = applySetLink(m, doc, page, { remove: 'a' });
    expect(undoRemove).toEqual({ add: expect.objectContaining({ id: 'a' }) });
    expect(m.FPDFPage_GetAnnotCount(page)).toBe(0);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });

  it('refuses a page that is not in the document and adds nothing', async () => {
    const { m, doc } = await twoPages();
    const page = m.FPDF_LoadPage(doc, 0);
    expect(() => applySetLink(m, doc, page, { add: { id: 'x', rect, page: 9 } })).toThrow();
    expect(m.FPDFPage_GetAnnotCount(page)).toBe(0);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
  });
});
