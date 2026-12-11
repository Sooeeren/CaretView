// Page numbers, headers, footers and Bates numbers drawn as page content: one line of text
// in each chosen position along the top and bottom edges. Placed in the page's frame as it is
// shown, so a page with /Rotate gets them along its visible edges, upright. Marked like
// watermarks (watermark.ts), so undo removes them by id with removeWatermark.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { PdfRect, RGB } from './protocol';
import type { Slot } from '../edit/pagetext';
import { bounds, mark, pageBox } from './watermark';
import { createMem } from './wasmmem';

export interface PageStampStyle {
  id: string;
  font: 'Helvetica' | 'Helvetica-Bold' | 'Times-Roman' | 'Courier';
  size: number;
  color: RGB;
  /** Distance from the page edges, in points. */
  margin: number;
}

/** The user-space point and text angle for a point (x, y) in the shown page's frame. */
export function fromShown(box: PdfRect, rotation: number, x: number, y: number): { u: number; v: number; angle: number } {
  switch (rotation & 3) {
    case 1:
      return { u: box.right - y, v: box.bottom + x, angle: 90 };
    case 2:
      return { u: box.right - x, v: box.top - y, angle: 180 };
    case 3:
      return { u: box.left + y, v: box.top - x, angle: 270 };
    default:
      return { u: box.left + x, v: box.bottom + y, angle: 0 };
  }
}

/** Draw the given texts on one page. */
export function addPageStamps(m: WrappedPdfiumModule, doc: number, page: number, style: PageStampStyle, texts: Partial<Record<Slot, string>>): void {
  const entries = (Object.entries(texts) as [Slot, string][]).filter(([, t]) => t);
  if (!entries.length) return;
  const mem = createMem(m);
  const box = pageBox(m, page);
  const rot = m.FPDFPage_GetRotation(page) & 3;
  const shownW = rot & 1 ? box.top - box.bottom : box.right - box.left;
  const shownH = rot & 1 ? box.right - box.left : box.top - box.bottom;
  const font = m.FPDFText_LoadStandardFont(doc, style.font);
  if (!font) throw new Error("Couldn't load the font");
  const made: number[] = [];
  try {
    for (const [slot, text] of entries) {
      const obj = m.FPDFPageObj_CreateTextObj(doc, font, style.size);
      if (!obj) throw new Error("Couldn't add the page text");
      const bytes = (text.length + 1) * 2;
      mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(text, p, bytes), m.FPDFText_SetText(obj, p)));
      const b = bounds(m, obj);
      const w = b.right - b.left;
      const x = slot[1] === 'l' ? style.margin : slot[1] === 'r' ? shownW - style.margin - w : (shownW - w) / 2;
      // Baseline: the cap height (about 0.72 em) below the top margin, or on the bottom margin.
      const y = slot[0] === 't' ? shownH - style.margin - 0.72 * style.size : style.margin;
      const { u, v, angle } = fromShown(box, rot, x, y);
      const rad = (angle * Math.PI) / 180;
      const cos = Math.round(Math.cos(rad));
      const sin = Math.round(Math.sin(rad));
      mem.scratch(24, (p) => {
        mem.f32(p, 6).set([cos, sin, -sin, cos, u, v]);
        m.FPDFPageObj_SetMatrix(obj, p);
      });
      m.FPDFPageObj_SetFillColor(obj, style.color[0], style.color[1], style.color[2], 255);
      mark(m, doc, obj, style.id, slot[0] === 't' ? 'Header' : 'Footer');
      m.FPDFPage_InsertObject(page, obj);
      made.push(obj);
    }
  } catch (e) {
    for (const o of made) if (m.FPDFPage_RemoveObject(page, o)) m.FPDFPageObj_Destroy(o);
    throw e;
  } finally {
    m.FPDFFont_Close(font);
  }
  m.FPDFPage_GenerateContent(page);
}
