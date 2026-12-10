// Appearance for a text box whose text the standard PDF fonts can't show (Cyrillic, Greek,
// Turkish, ...): drawn with the outlines of the bundled IBM Plex Sans.
//
// Why outlines and not text in an embedded font: PDFium's own generator only knows /DA's
// standard fonts, FPDFAnnot_AppendObject refuses FreeText, and the remaining route,
// EPDFAnnot_SetAppearanceFromPage, copies a page into the appearance but loses the
// embedded font on the way (the text then draws as single-byte codes in a fallback font).
// Outlines need no font in the file, so a box costs a few KB. The text itself stays in the
// annotation's /Contents, which is what readers search and edit.
//
// The layout copies PDFium's FreeText appearance, so a box looks the same whichever way it
// is drawn: the border inset, first baseline 0.945 × size below the top, lines 1.169 × size
// apart, wrapped to the inner width.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { PdfRect, RGB } from './protocol';
import { textWidth, wrapLines, type Ttf } from './ttf';
import { createMem } from './wasmmem';

export interface UnicodeBox {
  rect: PdfRect;
  text: string;
  size: number;
  color: RGB;
  opacity: number;
  fill?: RGB | null;
  /** Border width; 0 draws none. */
  width: number;
  align: 0 | 1 | 2;
  bold?: boolean;
  italic?: boolean;
}

const ASCENT = 0.945;
const LEADING = 1.169;
const FONT_TRUETYPE = 2;
const FILL_ALTERNATE = 1;
const FILL_WINDING = 2; // TrueType outlines are drawn with the nonzero rule
const SEG_LINETO = 0;
const SEG_BEZIERTO = 1;
const SEG_MOVETO = 2;
const CLOSE = 3; // our own marker, after a segment that closes its contour

/** One glyph outline at size 1: [op, x, y] triples, op 0 = line, 1 = curve point, 2 = move, 3 = close. */
type Outline = number[];

/** The font loaded once into a private document, only to read glyph outlines from. */
export interface GlyphSource {
  ttf: Ttf;
  outline(cp: number): Outline;
  close(): void;
}

export function createGlyphSource(m: WrappedPdfiumModule, ttf: Ttf): GlyphSource {
  const mem = createMem(m);
  const doc = m.FPDF_CreateNewDocument();
  const ptr = mem.malloc(ttf.bytes.length);
  (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.set(ttf.bytes, ptr);
  const font = m.FPDFText_LoadFont(doc, ptr, ttf.bytes.length, FONT_TRUETYPE, true);
  if (!font) {
    mem.free(ptr);
    m.FPDF_CloseDocument(doc);
    throw new Error("Couldn't load the text box font");
  }
  const cache = new Map<number, Outline>();
  return {
    ttf,
    outline(cp) {
      let o = cache.get(cp);
      if (o) return o;
      o = [];
      // GetGlyphPath takes a Unicode code point; points come back in em units, y up.
      const path = m.FPDFFont_GetGlyphPath(font, cp, 1);
      const n = path ? m.FPDFGlyphPath_CountGlyphSegments(path) : 0;
      mem.scratch(8, (p) => {
        for (let i = 0; i < n; i++) {
          const seg = m.FPDFGlyphPath_GetGlyphPathSegment(path, i);
          if (!seg || !m.FPDFPathSegment_GetPoint(seg, p, p + 4)) continue;
          const [x, y] = mem.f32(p, 2);
          o!.push(m.FPDFPathSegment_GetType(seg), x, y);
          if (m.FPDFPathSegment_GetClose(seg)) o!.push(CLOSE, 0, 0);
        }
      });
      cache.set(cp, o);
      return o;
    },
    close() {
      m.FPDFFont_Close(font);
      m.FPDF_CloseDocument(doc);
      mem.free(ptr);
    },
  };
}

/** Append `text`'s outlines to a path object, the first glyph's origin at (x, y). */
function drawLine(m: WrappedPdfiumModule, path: number, src: GlyphSource, text: string, size: number, x: number, y: number, slant: number) {
  const { ttf } = src;
  let pen = x;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const o = src.outline(cp);
    const at = (i: number): [number, number] => [pen + (o[i + 1] + slant * o[i + 2]) * size, y + o[i + 2] * size];
    for (let i = 0; i < o.length; i += 3) {
      const op = o[i];
      if (op === SEG_MOVETO) m.FPDFPath_MoveTo(path, ...at(i));
      else if (op === SEG_LINETO) m.FPDFPath_LineTo(path, ...at(i));
      else if (op === CLOSE) m.FPDFPath_Close(path);
      else if (op === SEG_BEZIERTO && o[i + 3] === SEG_BEZIERTO && o[i + 6] === SEG_BEZIERTO) {
        // A curve is three points in a row (two controls and the end); only the end can close.
        m.FPDFPath_BezierTo(path, ...at(i), ...at(i + 3), ...at(i + 6));
        i += 6;
      }
    }
    pen += (ttf.advances[ttf.cmap.get(cp) ?? 0] * size) / ttf.unitsPerEm;
  }
}

export function setUnicodeAppearance(m: WrappedPdfiumModule, annot: number, src: GlyphSource, box: UnicodeBox): void {
  const w = Math.abs(box.rect.right - box.rect.left);
  const h = Math.abs(box.rect.top - box.rect.bottom);
  const alpha = Math.round(box.opacity * 255);
  const [r, g, b] = box.color;

  const scratchDoc = m.FPDF_CreateNewDocument();
  if (!scratchDoc) throw new Error("Couldn't draw the text box");
  try {
    const page = m.FPDFPage_New(scratchDoc, 0, w, h);
    if (!page) throw new Error("Couldn't draw the text box");
    try {
      if (box.fill) {
        const bg = m.FPDFPageObj_CreateNewRect(0, 0, w, h);
        m.FPDFPageObj_SetFillColor(bg, box.fill[0], box.fill[1], box.fill[2], alpha);
        m.FPDFPath_SetDrawMode(bg, FILL_ALTERNATE, false);
        m.FPDFPage_InsertObject(page, bg);
      }
      if (box.width > 0) {
        const bw = box.width;
        const frame = m.FPDFPageObj_CreateNewRect(bw / 2, bw / 2, w - bw, h - bw);
        m.FPDFPageObj_SetStrokeColor(frame, r, g, b, alpha);
        m.FPDFPageObj_SetStrokeWidth(frame, bw);
        m.FPDFPath_SetDrawMode(frame, 0, true);
        m.FPDFPage_InsertObject(page, frame);
      }

      const inner = w - 2 * box.width;
      // Italic is the regular weight slanted about 12 degrees; bold adds an outline stroke.
      const slant = box.italic ? 0.21 : 0;
      let y = h - box.width - ASCENT * box.size;
      for (const line of wrapLines(src.ttf, box.text, box.size, inner)) {
        const shown = line.trimEnd();
        if (shown) {
          const lineW = textWidth(src.ttf, shown, box.size);
          const x = box.width + (box.align === 1 ? (inner - lineW) / 2 : box.align === 2 ? inner - lineW : 0);
          const path = m.FPDFPageObj_CreateNewPath(x, y);
          drawLine(m, path, src, shown, box.size, x, y, slant);
          m.FPDFPageObj_SetFillColor(path, r, g, b, alpha);
          if (box.bold) {
            m.FPDFPageObj_SetStrokeColor(path, r, g, b, alpha);
            m.FPDFPageObj_SetStrokeWidth(path, box.size * 0.035);
          }
          m.FPDFPath_SetDrawMode(path, FILL_WINDING, !!box.bold);
          m.FPDFPage_InsertObject(page, path);
        }
        y -= LEADING * box.size;
      }
      if (!m.FPDFPage_GenerateContent(page)) throw new Error("Couldn't draw the text box");
    } finally {
      m.FPDF_ClosePage(page);
    }
    if (!m.EPDFAnnot_SetAppearanceFromPage(annot, scratchDoc, 0)) throw new Error("Couldn't draw the text box");
  } finally {
    m.FPDF_CloseDocument(scratchDoc);
  }
}
