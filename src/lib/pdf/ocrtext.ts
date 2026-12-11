// The text layer OCR adds to a scanned page: one invisible text object per recognised word,
// laid over the word in the picture, so the page can be searched, selected and copied while it
// looks exactly as before. This is how scanners and Acrobat's "Recognize Text" write it (text
// render mode 3, PDF 32000 §9.3.6).
//
// Each object carries our id in a /Span mark (not /Artifact: OCR text is the page's real
// content, and screen readers skip artifacts), so undo removes exactly what one run added.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { OcrWord } from '../ocr/layout';
import { createMem } from './wasmmem';
import { bounds } from './watermark';
import { markName } from './pageobjects';

const MARK = 'Span';
const ID_KEY = 'CaretViewId'; // the key watermark.ts's removeWatermark looks for
const INVISIBLE = 3; // FPDF_TEXTRENDERMODE_INVISIBLE

/**
 * Lay `words` over the page as invisible text. `fontFor` gives the font to write a word in
 * (a standard font for WinAnsi text, an embedded Unicode one otherwise). Words run level as the
 * page is shown, whatever its /Rotate. Returns how many objects were added.
 */
export function addOcrText(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  id: string,
  words: OcrWord[],
  fontFor: (text: string) => number,
): number {
  const mem = createMem(m);
  // /Rotate turns the page clockwise on screen; text level on screen runs this way in user space.
  const rad = ((m.FPDFPage_GetRotation(page) & 3) * Math.PI) / 2;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const setText = (obj: number, s: string) => {
    const bytes = (s.length + 1) * 2;
    return mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(s, p, bytes), m.FPDFText_SetText(obj, p)));
  };
  let added = 0;
  for (const w of words) {
    const text = w.text.trim();
    if (!text || !(w.size > 0) || !(w.width > 0)) continue;
    const obj = m.FPDFPageObj_CreateTextObj(doc, fontFor(text), w.size);
    if (!obj) continue;
    if (!setText(obj, text)) {
      m.FPDFPageObj_Destroy(obj);
      continue;
    }
    // Measure the word alone, then stretch it to the box the scan shows it in, so a search
    // highlight covers the printed word. The space after it (when another word follows on the
    // line) makes extracted text read as words, whatever gap a reader's heuristic wants.
    const b = bounds(m, obj);
    const natural = b.right - b.left;
    const stretch = natural > 0 ? w.width / natural : 1;
    if (w.space) setText(obj, text + ' ');
    m.FPDFTextObj_SetTextRenderMode(obj, INVISIBLE);
    mem.scratch(24, (p) => {
      mem.f32(p, 6).set([stretch * cos, stretch * sin, -sin, cos, w.x, w.y]);
      m.FPDFPageObj_SetMatrix(obj, p);
    });
    const mk = m.FPDFPageObj_AddMark(obj, MARK);
    if (mk) m.FPDFPageObjMark_SetStringParam(doc, obj, mk, ID_KEY, id);
    m.FPDFPage_InsertObject(page, obj);
    added++;
  }
  if (added) m.FPDFPage_GenerateContent(page);
  return added;
}

const TEXT = 1; // FPDF_PAGEOBJ_TEXT
const FORM = 5; // FPDF_PAGEOBJ_FORM

/**
 * How many text objects on the page are body text, inside form XObjects too. Text marked as an
 * artifact doesn't count: our own watermarks, page numbers and Bates numbers (and Acrobat's) are
 * stamped over scans too, and must not make a scan look as if it had already been read.
 */
export function bodyTextCount(m: WrappedPdfiumModule, page: number): number {
  const mem = createMem(m);
  const artifact = (obj: number) => {
    for (let i = 0, n = m.FPDFPageObj_CountMarks(obj); i < n; i++) if (markName(m, mem, m.FPDFPageObj_GetMark(obj, i)) === 'Artifact') return true;
    return false;
  };
  const count = (obj: number, depth: number): number => {
    if (artifact(obj)) return 0;
    const type = m.FPDFPageObj_GetType(obj);
    if (type === TEXT) return 1;
    if (type !== FORM || depth > 8) return 0;
    let n = 0;
    for (let i = 0, k = m.FPDFFormObj_CountObjects(obj); i < k; i++) n += count(m.FPDFFormObj_GetObject(obj, i), depth + 1);
    return n;
  };
  let n = 0;
  for (let i = 0, k = m.FPDFPage_CountObjects(page); i < k; i++) n += count(m.FPDFPage_GetObject(page, i), 0);
  return n;
}
