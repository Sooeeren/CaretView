// Watermarks: text or a picture drawn across pages as real page content, so every reader
// shows it and it prints. Each object is marked as a pagination artifact of subtype
// Watermark (PDF 32000 §14.8.2.2), the way Acrobat writes them, so readers and screen readers
// know it isn't body text; our own id in the same mark lets undo remove exactly what one
// watermark added, wherever other edits have since moved the page's objects.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { PdfRect, RGB } from './protocol';
import { createMem } from './wasmmem';

export interface WatermarkSpec {
  id: string;
  /** The text to draw; or */
  text?: string;
  /** a picture (RGBA, unpremultiplied). */
  image?: { pixels: Uint8Array; width: number; height: number };
  /** A standard font for text. */
  font?: 'Helvetica-Bold' | 'Helvetica' | 'Times-Bold' | 'Times-Roman' | 'Courier-Bold';
  color: RGB;
  /** 0 to 1. */
  opacity: number;
  /** How much of the page it spans along its own direction, 0.1 to 1. */
  scale: number;
  /** Degrees, counter-clockwise, as it should look on screen. */
  angle: number;
  /** Drawn under the page's content instead of over it. */
  behind?: boolean;
}

const MARK = 'Artifact';
const ID_KEY = 'CaretViewId';

export function pageBox(m: WrappedPdfiumModule, page: number): PdfRect {
  const mem = createMem(m);
  return mem.scratch(16, (p) => {
    const ok = m.FPDFPage_GetCropBox(page, p, p + 4, p + 8, p + 12) || m.FPDFPage_GetMediaBox(page, p, p + 4, p + 8, p + 12);
    const [l, b, r, t] = ok ? mem.f32(p, 4) : [0, 0, 612, 792];
    return { left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) };
  });
}

export function bounds(m: WrappedPdfiumModule, obj: number): PdfRect {
  const mem = createMem(m);
  return mem.scratch(16, (p) => {
    m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12);
    const [left, bottom, right, top] = mem.f32(p, 4);
    return { left, bottom, right, top };
  });
}

/**
 * The longest a straight band at `rad` (page space) can be while staying inside a w × h box,
 * centred: the diagonal for a diagonal watermark, the width for a level one.
 */
export function bandLength(w: number, h: number, rad: number): number {
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return Math.min(c > 1e-6 ? w / c : Infinity, s > 1e-6 ? h / s : Infinity);
}

/** Mark an object as a pagination artifact of `subtype`, carrying our id. */
export function mark(m: WrappedPdfiumModule, doc: number, obj: number, id: string, subtype = 'Watermark') {
  const mk = m.FPDFPageObj_AddMark(obj, MARK);
  if (!mk) return;
  m.FPDFPageObjMark_SetStringParam(doc, obj, mk, 'Type', 'Pagination');
  m.FPDFPageObjMark_SetStringParam(doc, obj, mk, 'Subtype', subtype);
  m.FPDFPageObjMark_SetStringParam(doc, obj, mk, ID_KEY, id);
}

/** Our watermark id on an object, or null. */
function markId(m: WrappedPdfiumModule, obj: number): string | null {
  const mem = createMem(m);
  for (let i = 0, n = m.FPDFPageObj_CountMarks(obj); i < n; i++) {
    const mk = m.FPDFPageObj_GetMark(obj, i);
    const id = mem.scratch(520, (p) => {
      if (!m.FPDFPageObjMark_GetParamStringValue(mk, ID_KEY, p + 8, 512, p)) return null;
      return m.pdfium.UTF16ToString(p + 8);
    });
    if (id) return id;
  }
  return null;
}

/** Draw the watermark on one page. The page's content is regenerated. */
export function addWatermark(m: WrappedPdfiumModule, doc: number, page: number, spec: WatermarkSpec): void {
  const mem = createMem(m);
  const box = pageBox(m, page);
  const w = box.right - box.left;
  const h = box.top - box.bottom;
  const cx = (box.left + box.right) / 2;
  const cy = (box.bottom + box.top) / 2;
  // /Rotate turns the page clockwise on screen; turn the watermark back so it looks as asked.
  const rad = ((spec.angle + (m.FPDFPage_GetRotation(page) & 3) * 90) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const length = Math.max(0.1, Math.min(1, spec.scale)) * bandLength(w, h, rad);
  const alpha = Math.round(Math.max(0, Math.min(1, spec.opacity)) * 255);
  let obj = 0;

  if (spec.text) {
    const font = m.FPDFText_LoadStandardFont(doc, spec.font ?? 'Helvetica-Bold');
    if (!font) throw new Error("Couldn't load the watermark's font");
    try {
      // Measure at 100 pt, unrotated, then size it to the band.
      const probe = m.FPDFPageObj_CreateTextObj(doc, font, 100);
      if (!probe) throw new Error("Couldn't create the watermark");
      const bytes = (spec.text.length + 1) * 2;
      mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(spec.text!, p, bytes), m.FPDFText_SetText(probe, p)));
      const b = bounds(m, probe);
      m.FPDFPageObj_Destroy(probe);
      const width100 = b.right - b.left;
      if (!(width100 > 0)) throw new Error("The watermark text can't be drawn");
      const size = (100 * length) / width100;
      obj = m.FPDFPageObj_CreateTextObj(doc, font, size);
      if (!obj) throw new Error("Couldn't create the watermark");
      mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(spec.text!, p, bytes), m.FPDFText_SetText(obj, p)));
      // Centre it: back along the band by half its length, and down by half the cap height.
      const tw = (width100 * size) / 100;
      const capHalf = 0.35 * size;
      const ox = cx - (tw / 2) * cos + capHalf * sin;
      const oy = cy - (tw / 2) * sin - capHalf * cos;
      mem.scratch(24, (p) => {
        mem.f32(p, 6).set([cos, sin, -sin, cos, ox, oy]);
        m.FPDFPageObj_SetMatrix(obj, p);
      });
      m.FPDFPageObj_SetFillColor(obj, spec.color[0], spec.color[1], spec.color[2], alpha);
    } finally {
      m.FPDFFont_Close(font);
    }
  } else if (spec.image) {
    const { pixels, width: iw, height: ih } = spec.image;
    obj = m.FPDFPageObj_NewImageObj(doc);
    if (!obj) throw new Error("Couldn't create the watermark");
    const bmp = m.FPDFBitmap_Create(iw, ih, 1);
    if (!bmp) throw new Error('Not enough memory for the watermark picture');
    try {
      const ptr = m.FPDFBitmap_GetBuffer(bmp);
      const stride = m.FPDFBitmap_GetStride(bmp);
      const heap = (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
      const k = alpha / 255;
      for (let y = 0; y < ih; y++)
        for (let x = 0; x < iw; x++) {
          const s = (y * iw + x) * 4;
          const d = ptr + y * stride + x * 4;
          heap[d] = pixels[s + 2];
          heap[d + 1] = pixels[s + 1];
          heap[d + 2] = pixels[s];
          // Opacity goes into the picture's own alpha: every reader honours that.
          heap[d + 3] = Math.round(pixels[s + 3] * k);
        }
      const ok = mem.scratch(4, (p) => {
        mem.u32(p, 1)[0] = page;
        return m.FPDFImageObj_SetBitmap(p, 1, obj, bmp);
      });
      if (!ok) throw new Error("Couldn't set the watermark picture");
    } finally {
      m.FPDFBitmap_Destroy(bmp);
    }
    const iwPt = length;
    const ihPt = (length * ih) / iw;
    // The unit square scaled to the picture, rotated, centred on the page.
    const a = iwPt * cos;
    const b = iwPt * sin;
    const c = -ihPt * sin;
    const d = ihPt * cos;
    const e = cx - (a + c) / 2;
    const f = cy - (b + d) / 2;
    m.FPDFImageObj_SetMatrix(obj, a, b, c, d, e, f);
  } else {
    throw new Error('A watermark needs text or a picture');
  }

  mark(m, doc, obj, spec.id);
  const ok = spec.behind ? m.FPDFPage_InsertObjectAtIndex(page, obj, 0) : (m.FPDFPage_InsertObject(page, obj), true);
  if (!ok) {
    m.FPDFPageObj_Destroy(obj);
    throw new Error("Couldn't add the watermark");
  }
  m.FPDFPage_GenerateContent(page);
}

/** Remove the objects watermark `id` added to the page; returns how many. */
export function removeWatermark(m: WrappedPdfiumModule, page: number, id: string): number {
  let removed = 0;
  for (let i = m.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
    const obj = m.FPDFPage_GetObject(page, i);
    if (markId(m, obj) !== id) continue;
    if (m.FPDFPage_RemoveObject(page, obj)) {
      m.FPDFPageObj_Destroy(obj);
      removed++;
    }
  }
  if (removed) m.FPDFPage_GenerateContent(page);
  return removed;
}

/** Whether the page has text objects marked as watermarks of ours (for tests and checks). */
export const hasWatermark = (m: WrappedPdfiumModule, page: number, id: string): boolean => {
  for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) if (markId(m, m.FPDFPage_GetObject(page, i)) === id) return true;
  return false;
};

