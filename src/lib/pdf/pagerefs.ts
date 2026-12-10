// Everything in a document that points at a page: bookmarks, named destinations and link
// annotations. Deleting a page leaves these aimed at a page object that is gone, and undoing
// the delete brings the page back as a new object, so they stay dead even then (pages copied
// back from the trash also lose their own links' targets). So a page delete records every
// reference to the pages it removes, clears what would dangle, and undo points them all at
// the restored pages again, with the same view (XYZ, Fit, FitH, ...). Kept out of the worker
// so tests can drive it.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem } from './wasmmem';

/** A destination's view: PDFium's view type and its parameters (e.g. XYZ: x, y, zoom). */
export interface DestView {
  type: number;
  params: number[];
  /** XYZ only: which of x, y and zoom are given (a missing one keeps the reader's value). */
  has?: [boolean, boolean, boolean];
}

const XYZ = 1;

/** One reference to a page, by page position before the delete. */
export type PageRef =
  | { kind: 'bookmark'; handle: number; page: number; view: DestView }
  | { kind: 'named'; name: string; page: number; view: DestView }
  | { kind: 'link'; host: number; index: number; page: number; view: DestView };

const LINK = 2;
const GOTO = 1;

function viewOf(m: WrappedPdfiumModule, dest: number): DestView {
  const mem = createMem(m);
  const view = mem.scratch(4 + 16, (p) => {
    const type = m.FPDFDest_GetView(dest, p, p + 4);
    const n = Math.min(4, mem.u32(p, 1)[0]);
    return { type, params: [...mem.f32(p + 4, n)] } as DestView;
  });
  if (view.type !== XYZ) return view;
  // XYZ's values can each be null, which GetView doesn't say; GetLocationInPage does.
  return mem.scratch(24, (p) => {
    if (!m.FPDFDest_GetLocationInPage(dest, p, p + 4, p + 8, p + 12, p + 16, p + 20)) return { type: XYZ, params: [0, 0, 0], has: [false, false, false] };
    const flags = mem.u32(p, 3);
    return { type: XYZ, params: [...mem.f32(p + 12, 3)], has: [!!flags[0], !!flags[1], !!flags[2]] };
  });
}

/** A destination aimed at `page`, or 0. The view is rebuilt as it was. */
function makeDest(m: WrappedPdfiumModule, page: number, view: DestView): number {
  // CreateView doesn't build XYZ destinations, the most common kind.
  if (view.type === XYZ) {
    const [hx, hy, hz] = view.has ?? [false, false, false];
    const [x, y, z] = view.params;
    return m.EPDFDest_CreateXYZ(page, hx, x ?? 0, hy, y ?? 0, hz, z ?? 0);
  }
  const mem = createMem(m);
  const dest = mem.scratch(16, (p) => {
    mem.f32(p, view.params.length).set(view.params);
    return m.EPDFDest_CreateView(page, view.type, p, view.params.length);
  });
  return dest || m.EPDFDest_CreateXYZ(page, false, 0, false, 0, false, 0);
}

function linkDest(m: WrappedPdfiumModule, doc: number, annot: number): number {
  const link = m.FPDFAnnot_GetLink(annot);
  if (!link) return 0;
  const dest = m.FPDFLink_GetDest(doc, link);
  if (dest) return dest;
  const action = m.FPDFLink_GetAction(link);
  return action && m.FPDFAction_GetType(action) === GOTO ? m.FPDFAction_GetDest(doc, action) : 0;
}

/**
 * Every reference to the pages in `deleted` (positions before the delete): bookmarks and named
 * destinations aimed at them, links anywhere aimed at them, and the links on those pages
 * (their targets are lost when the pages are copied back).
 */
export function collectRefs(m: WrappedPdfiumModule, doc: number, deleted: Set<number>): PageRef[] {
  const refs: PageRef[] = [];
  let budget = 20000; // guards against cyclic bookmark trees
  const walk = (parent: number, depth: number) => {
    for (let bm = m.FPDFBookmark_GetFirstChild(doc, parent); bm && budget-- > 0; bm = m.FPDFBookmark_GetNextSibling(doc, bm)) {
      let dest = m.FPDFBookmark_GetDest(doc, bm);
      if (!dest) {
        const action = m.FPDFBookmark_GetAction(bm);
        if (action && m.FPDFAction_GetType(action) === GOTO) dest = m.FPDFAction_GetDest(doc, action);
      }
      if (dest) {
        const page = m.FPDFDest_GetDestPageIndex(doc, dest);
        if (deleted.has(page)) refs.push({ kind: 'bookmark', handle: bm, page, view: viewOf(m, dest) });
      }
      if (depth < 32) walk(bm, depth + 1);
    }
  };
  walk(0, 0);

  const mem = createMem(m);
  const count = m.FPDF_CountNamedDests(doc);
  for (let i = 0; i < count; i++) {
    // Two calls: the first asks for the name's size in bytes (UTF-16, with the terminator).
    const size = mem.scratch(4, (lenPtr) => {
      m.FPDF_GetNamedDest(doc, i, 0, lenPtr);
      return mem.u32(lenPtr, 1)[0];
    });
    if (size <= 2 || size > 4096) continue;
    const found = mem.scratch(4 + size, (p) => {
      mem.u32(p, 1)[0] = size;
      const dest = m.FPDF_GetNamedDest(doc, i, p + 4, p);
      return dest ? { dest, name: mem.utf16(p + 4, size / 2 - 1) } : null;
    });
    if (!found) continue;
    const page = m.FPDFDest_GetDestPageIndex(doc, found.dest);
    if (deleted.has(page)) refs.push({ kind: 'named', name: found.name, page, view: viewOf(m, found.dest) });
  }

  const pages = m.FPDF_GetPageCount(doc);
  for (let host = 0; host < pages; host++) {
    const page = m.FPDF_LoadPage(doc, host);
    if (!page) continue;
    try {
      const n = m.FPDFPage_GetAnnotCount(page);
      for (let index = 0; index < n; index++) {
        const annot = m.FPDFPage_GetAnnot(page, index);
        if (!annot) continue;
        try {
          if (m.FPDFAnnot_GetSubtype(annot) !== LINK) continue;
          const dest = linkDest(m, doc, annot);
          if (!dest) continue;
          const target = m.FPDFDest_GetDestPageIndex(doc, dest);
          if (target >= 0 && (deleted.has(target) || deleted.has(host))) refs.push({ kind: 'link', host, index, page: target, view: viewOf(m, dest) });
        } finally {
          m.FPDFPage_CloseAnnot(annot);
        }
      }
    } finally {
      m.FPDF_ClosePage(page);
    }
  }
  return refs;
}

/**
 * After the delete: named destinations to deleted pages would dangle, so they go. PDFium can
 * only remove them from the /Names tree; an entry in the old catalog /Dests dictionary
 * (PDF 1.1) stays, aimed at nothing, as readers handle any dead link.
 */
export function clearRefs(m: WrappedPdfiumModule, doc: number, refs: PageRef[]): void {
  for (const r of refs) if (r.kind === 'named') m.EPDFNamedDest_Remove(doc, r.name);
}

/**
 * A link whose target is a /Dest array can't be re-aimed in place: PDFium has no call to
 * change or remove /Dest, and /Dest wins over an /A action. So the link is rebuilt: same
 * rectangle, border, flags and quad points, with a GoTo action to the restored page.
 */
function rebuildLink(m: WrappedPdfiumModule, doc: number, host: number, index: number, dest: number): void {
  const old = m.FPDFPage_GetAnnot(host, index);
  if (!old) return;
  const mem = createMem(m);
  try {
    if (m.FPDFAnnot_GetSubtype(old) !== LINK) return;
    const link = m.EPDFPage_CreateAnnot(host, LINK);
    if (!link) return;
    try {
      mem.scratch(16, (p) => {
        if (m.FPDFAnnot_GetRect(old, p)) m.FPDFAnnot_SetRect(link, p);
      });
      mem.scratch(12, (p) => {
        if (m.FPDFAnnot_GetBorder(old, p, p + 4, p + 8)) {
          const [h, v, w] = mem.f32(p, 3);
          m.FPDFAnnot_SetBorder(link, h, v, w);
        }
      });
      m.FPDFAnnot_SetFlags(link, m.FPDFAnnot_GetFlags(old));
      const quads = m.FPDFAnnot_CountAttachmentPoints(old);
      for (let q = 0; q < quads; q++)
        mem.scratch(32, (p) => {
          if (m.FPDFAnnot_GetAttachmentPoints(old, q, p)) m.FPDFAnnot_AppendAttachmentPoints(link, p);
        });
      m.EPDFAnnot_SetAction(link, m.EPDFAction_CreateGoTo(doc, dest));
    } finally {
      m.FPDFPage_CloseAnnot(link);
    }
  } finally {
    m.FPDFPage_CloseAnnot(old);
  }
  m.FPDFPage_RemoveAnnot(host, index);
}

/** After undo has put the pages back where they were: aim every reference at them again. */
export function restoreRefs(m: WrappedPdfiumModule, doc: number, refs: PageRef[]): void {
  const pages = new Map<number, number>();
  const pageAt = (i: number) => {
    if (!pages.has(i)) pages.set(i, m.FPDF_LoadPage(doc, i));
    return pages.get(i)!;
  };
  // Links are rebuilt (removed and appended), so take each page's from the highest index
  // down: removing one never shifts the index of another still to do.
  const links = refs.filter((r) => r.kind === 'link').sort((a, b) => a.host - b.host || b.index - a.index);
  const ordered = [...refs.filter((r) => r.kind !== 'link'), ...links];
  try {
    for (const r of ordered) {
      const target = pageAt(r.page);
      if (!target) continue;
      const dest = makeDest(m, target, r.view);
      if (!dest) continue;
      if (r.kind === 'bookmark') m.EPDFBookmark_SetDest(doc, r.handle, dest);
      else if (r.kind === 'named') m.EPDFNamedDest_SetDest(doc, r.name, dest);
      else {
        const host = pageAt(r.host);
        if (host) rebuildLink(m, doc, host, r.index, dest);
      }
    }
  } finally {
    for (const p of pages.values()) if (p) m.FPDF_ClosePage(p);
  }
}
