// Link annotations the user adds, edits and removes. A link is a /Link annotation with no
// visible border, aimed either at a web address (a URI action) or at a page (a GoTo action
// with an XYZ destination). Editing one is remove-then-add, so undo is the same pair the
// other way round. Kept out of the worker so tests can drive it.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { LinkSpec, PdfRect } from './protocol';
import { createMem } from './wasmmem';

const LINK = 2;
const GOTO = 1;
const URI = 3;

/** /NM if present, otherwise `obj:<object number>`: the same ids the annotation lists use. */
export function annotId(m: WrappedPdfiumModule, annot: number): string {
  const mem = createMem(m);
  const bytes = m.FPDFAnnot_GetStringValue(annot, 'NM', 0, 0);
  const nm = bytes > 2 ? mem.scratch(bytes, (p) => (m.FPDFAnnot_GetStringValue(annot, 'NM', p, bytes), mem.utf16(p, bytes / 2 - 1))) : '';
  return nm || `obj:${m.EPDFAnnot_GetObjectNumber(annot)}`;
}

/** The annotation with this id on `page`, or 0. The caller closes it. */
export function findById(m: WrappedPdfiumModule, page: number, id: string): number {
  if (id.startsWith('obj:')) return m.EPDFPage_GetAnnotByObjectNumber(page, Number(id.slice(4)));
  const mem = createMem(m);
  const bytes = (id.length + 1) * 2;
  return mem.scratch(bytes, (p) => {
    m.pdfium.stringToUTF16(id, p, bytes);
    return m.EPDFPage_GetAnnotByName(page, p);
  });
}

function readRect(m: WrappedPdfiumModule, annot: number): PdfRect {
  const mem = createMem(m);
  return mem.scratch(16, (p) => {
    m.FPDFAnnot_GetRect(annot, p);
    const [l, t, r, b] = mem.f32(p, 4);
    return { left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) };
  });
}

/** Where a destination points: its page index and, when it names one, the y on that page. */
export function destTarget(m: WrappedPdfiumModule, doc: number, dest: number): { page: number; y?: number } {
  const mem = createMem(m);
  const page = m.FPDFDest_GetDestPageIndex(doc, dest);
  const y = mem.scratch(24, (p) => {
    if (!m.FPDFDest_GetLocationInPage(dest, p, p + 4, p + 8, p + 12, p + 16, p + 20)) return undefined;
    const [, hasY] = mem.u32(p, 2);
    return hasY ? mem.f32(p + 16, 1)[0] : undefined;
  });
  return y === undefined ? { page } : { page, y };
}

function uriOf(m: WrappedPdfiumModule, doc: number, action: number): string {
  const mem = createMem(m);
  const n = m.FPDFAction_GetURIPath(doc, action, 0, 0);
  if (n <= 1) return '';
  return mem.scratch(n, (p) => {
    m.FPDFAction_GetURIPath(doc, action, p, n);
    const bytes = (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.subarray(p, p + n - 1);
    return new TextDecoder('latin1').decode(bytes);
  });
}

/** Describe a link annotation, or null if it isn't a link we can recreate. */
export function readLink(m: WrappedPdfiumModule, doc: number, annot: number): LinkSpec | null {
  if (m.FPDFAnnot_GetSubtype(annot) !== LINK) return null;
  const link = m.FPDFAnnot_GetLink(annot);
  if (!link) return null;
  const spec: LinkSpec = { id: annotId(m, annot), rect: readRect(m, annot) };
  const dest = m.FPDFLink_GetDest(doc, link);
  if (dest) return { ...spec, ...destTarget(m, doc, dest) };
  const action = m.FPDFLink_GetAction(link);
  if (!action) return null;
  const kind = m.FPDFAction_GetType(action);
  if (kind === GOTO) {
    const d = m.FPDFAction_GetDest(doc, action);
    return d ? { ...spec, ...destTarget(m, doc, d) } : null;
  }
  if (kind === URI) {
    const uri = uriOf(m, doc, action);
    return uri ? { ...spec, uri } : null;
  }
  return null;
}

/**
 * Web addresses go into the file as 7-bit ASCII (PDF's URI type), so anything else is
 * percent-encoded. A bare "example.com" gets https:// in front, as browsers do.
 */
export function normalizeUri(input: string): string {
  const s = input.trim();
  if (!s) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  return withScheme.replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
}

/** Add a borderless link annotation described by `spec` to `page`. */
export function writeLink(m: WrappedPdfiumModule, doc: number, page: number, spec: LinkSpec): void {
  const mem = createMem(m);
  const annot = m.EPDFPage_CreateAnnot(page, LINK);
  if (!annot) throw new Error("Couldn't add the link");
  try {
    const r = spec.rect;
    mem.scratch(16, (p) => {
      mem.f32(p, 4).set([r.left, r.top, r.right, r.bottom]);
      m.FPDFAnnot_SetRect(annot, p);
    });
    const nmBytes = (spec.id.length + 1) * 2;
    mem.scratch(nmBytes, (p) => {
      m.pdfium.stringToUTF16(spec.id, p, nmBytes);
      m.FPDFAnnot_SetStringValue(annot, 'NM', p);
    });
    m.FPDFAnnot_SetBorder(annot, 0, 0, 0);
    if (spec.uri) {
      const uri = normalizeUri(spec.uri);
      mem.scratch(uri.length + 1, (p) => {
        (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.set(new TextEncoder().encode(uri), p);
        if (!m.FPDFAnnot_SetURI(annot, p)) throw new Error("Couldn't set the link's web address");
      });
    } else if (spec.page !== undefined) {
      if (spec.page < 0 || spec.page >= m.FPDF_GetPageCount(doc)) throw new Error("That page isn't in the document");
      const target = m.FPDF_LoadPage(doc, spec.page);
      if (!target) throw new Error("Couldn't open the link's page");
      try {
        const hasY = spec.y !== undefined;
        const dest = m.EPDFDest_CreateXYZ(target, false, 0, hasY, spec.y ?? 0, false, 0);
        if (!dest || !m.EPDFAnnot_SetAction(annot, m.EPDFAction_CreateGoTo(doc, dest))) throw new Error("Couldn't aim the link at that page");
      } finally {
        m.FPDF_ClosePage(target);
      }
    } else {
      throw new Error('A link needs a web address or a page');
    }
  } catch (e) {
    const i = m.FPDFPage_GetAnnotIndex(page, annot);
    m.FPDFPage_CloseAnnot(annot);
    if (i >= 0) m.EPDFPage_RemoveAnnot(page, i);
    throw e;
  }
  m.FPDFPage_CloseAnnot(annot);
}

/** Remove the link annotation `id` from `page`; returns what undo needs to add it back. */
export function removeLink(m: WrappedPdfiumModule, doc: number, page: number, id: string): LinkSpec {
  const annot = findById(m, page, id);
  if (!annot) throw new Error('That link no longer exists');
  let spec: LinkSpec | null;
  let index: number;
  try {
    spec = readLink(m, doc, annot);
    index = m.FPDFPage_GetAnnotIndex(page, annot);
  } finally {
    m.FPDFPage_CloseAnnot(annot);
  }
  if (!spec) throw new Error("This link can't be changed here");
  if (index < 0 || !m.EPDFPage_RemoveAnnot(page, index)) throw new Error("Couldn't remove the link");
  // A link without /NM gets one when it comes back, so undo can find it again.
  return spec.id.startsWith('obj:') ? { ...spec, id: crypto.randomUUID() } : spec;
}

/** Remove and/or add a link: the one edit operation for links. Returns its inverse. */
export function applySetLink(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  op: { remove?: string; add?: LinkSpec },
): { remove?: string; add?: LinkSpec } {
  const old = op.remove ? removeLink(m, doc, page, op.remove) : undefined;
  if (op.add) {
    try {
      writeLink(m, doc, page, op.add);
    } catch (e) {
      if (old) writeLink(m, doc, page, old); // put the old one back so nothing is lost
      throw e;
    }
  }
  return { ...(op.add && { remove: op.add.id }), ...(old && { add: old }) };
}
