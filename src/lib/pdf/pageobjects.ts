// Reading the objects already on a page. Worker-side code: it takes the PDFium module as a
// parameter and must never be imported from the main thread.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { FontInfo, TextRun } from './protocol';
import { createMem } from './wasmmem';

const OBJ_TEXT = 1;
const RENDER_INVISIBLE = 3;

// Font descriptor flags from the PDF spec (table "Font flags").
const FLAG_FIXED_PITCH = 1;
const FLAG_SERIF = 2;
const FLAG_ITALIC = 64;
const FLAG_FORCE_BOLD = 1 << 18;

function readFont(m: WrappedPdfiumModule, font: number): FontInfo {
  const mem = createMem(m);
  const str = (fn: (buf: number, len: number) => number): string => {
    const n = fn(0, 0);
    if (n <= 1) return '';
    return mem.scratch(n, (p) => {
      fn(p, n);
      return m.pdfium.UTF8ToString(p);
    });
  };
  const name = str((b, l) => m.FPDFFont_GetBaseFontName(font, b, l));
  const family = str((b, l) => m.FPDFFont_GetFamilyName(font, b, l));
  const rawFlags = m.FPDFFont_GetFlags(font);
  const flags = rawFlags < 0 ? 0 : rawFlags; // -1 means "no descriptor"
  // Many fonts leave these flags unset and only say so in the name (Arial-BoldMT, Foo-Oblique).
  // The 14 standard fonts have no descriptor at all (PDFium reports just "nonsymbolic"), so
  // Times and Courier would otherwise look sans and proportional. PDFium maps them to a
  // substitute family named "... Serif" / "... Fixed", so the name and family are checked too.
  const label = `${name} ${family}`;
  return {
    name,
    family,
    flags,
    embedded: !!m.FPDFFont_GetIsEmbedded(font),
    subset: /^[A-Z]{6}\+/.test(name),
    bold: (flags & FLAG_FORCE_BOLD) !== 0 || /bold|black|heavy/i.test(name),
    italic: (flags & FLAG_ITALIC) !== 0 || /italic|oblique/i.test(name),
    serif: (flags & FLAG_SERIF) !== 0 || (/times|serif|georgia|garamond|palatino|minion|cambria/i.test(label) && !/sans/i.test(label)),
    mono: (flags & FLAG_FIXED_PITCH) !== 0 || /courier|mono|consolas|fixed/i.test(label),
  };
}

/** All visible, non-empty text objects on the page, in content order. */
export function listTextRuns(m: WrappedPdfiumModule, page: number): TextRun[] {
  const mem = createMem(m);
  const runs: TextRun[] = [];
  // PDFium needs a text page to decode a text object's string.
  const tp = m.FPDFText_LoadPage(page);
  try {
    const count = m.FPDFPage_CountObjects(page);
    for (let id = 0; id < count; id++) {
      const obj = m.FPDFPage_GetObject(page, id);
      if (m.FPDFPageObj_GetType(obj) !== OBJ_TEXT) continue;
      if (m.FPDFTextObj_GetTextRenderMode(obj) === RENDER_INVISIBLE) continue;

      const bytes = m.FPDFTextObj_GetText(obj, tp, 0, 0);
      if (bytes <= 2) continue;
      const text = mem.scratch(bytes, (p) => {
        m.FPDFTextObj_GetText(obj, tp, p, bytes);
        return m.pdfium.UTF16ToString(p);
      });
      if (!text) continue;

      const bounds = mem.scratch(16, (p) => {
        if (!m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12)) return null;
        const [left, bottom, right, top] = mem.f32(p, 4);
        return { left, bottom, right, top };
      });
      if (!bounds) continue;
      const matrix = mem.scratch(24, (p) => (m.FPDFPageObj_GetMatrix(obj, p) ? [...mem.f32(p, 6)] : [1, 0, 0, 1, 0, 0]));
      const rawSize = mem.scratch(4, (p) => (m.FPDFTextObj_GetFontSize(obj, p) ? mem.f32(p, 1)[0] : 0));
      // Many PDFs set `/F1 1 Tf` and scale through the matrix, so the size on the page is the
      // font size times the matrix's vertical scale. hypot(c, d) is the length of the y axis
      // vector, which stays correct under rotation (unlike using d alone).
      const fontSize = rawSize * Math.hypot(matrix[2], matrix[3]);
      const color = mem.scratch(16, (p) => {
        if (!m.FPDFPageObj_GetFillColor(obj, p, p + 4, p + 8, p + 12)) return [0, 0, 0] as [number, number, number];
        const u = mem.u32(p, 3);
        return [u[0], u[1], u[2]] as [number, number, number];
      });
      const fontPtr = m.FPDFTextObj_GetFont(obj);

      runs.push({
        id,
        text,
        bounds,
        baseline: { x: matrix[4], y: matrix[5] },
        angle: Math.atan2(matrix[1], matrix[0]),
        fontSize,
        font: readFont(m, fontPtr),
        color,
      });
    }
  } finally {
    m.FPDFText_ClosePage(tp);
  }
  return runs;
}
