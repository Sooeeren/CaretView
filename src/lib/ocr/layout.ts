// From what Tesseract read on a page picture to where each word goes in the PDF.
//
// The picture is the page as shown (after /Rotate) at `scale` pixels per point, so its pixel
// boxes are view coordinates; coords.ts turns them into PDF user space.
import { viewToPage, type PageGeometry } from '../pdf/coords';

/** One recognised word, ready to be written as invisible text (ocrtext.ts). */
export interface OcrWord {
  text: string;
  /** Baseline start of the word in PDF user space. */
  x: number;
  y: number;
  /** Width along the line, in points. */
  width: number;
  /** Font size in points. */
  size: number;
  /** Another word follows on the same line. */
  space: boolean;
}

// The parts of tesseract.js's result this needs (its Page → blocks → paragraphs → lines → words).
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface TessWord {
  text: string;
  confidence: number;
  bbox: Box;
}
export interface TessLine {
  words: TessWord[];
  bbox: Box;
  baseline?: Box & { has_baseline?: boolean };
  /** tesseract.js names it rowHeight (its typings say row_height): ascenders to descenders. */
  rowAttributes?: { ascenders: number; descenders: number; rowHeight?: number; row_height?: number };
}
export interface TessPage {
  blocks: { paragraphs: { lines: TessLine[] }[] }[] | null;
}

// Helvetica, the font the words are written in: ascender and descender as share of the size.
const ASCENT = 0.718;
const DESCENT = 0.207;

/**
 * Words worth keeping. Tesseract reads something into photos, rules and specks too: those come
 * back with low confidence and usually without a letter or digit.
 */
export function keepWord(w: TessWord): boolean {
  const text = w.text.trim();
  if (!text) return false;
  if (w.confidence < 20) return false;
  if (w.confidence < 50 && !/[\p{L}\p{N}]/u.test(text)) return false;
  return true;
}

/** Where the line's baseline is at picture x, in pixels; null when Tesseract found none. */
function baselineAt(line: TessLine, x: number): number | null {
  const b = line.baseline;
  if (!b || b.has_baseline === false || !Number.isFinite(b.y0) || !Number.isFinite(b.y1)) return null;
  if (b.x1 === b.x0) return b.y0;
  return b.y0 + ((b.y1 - b.y0) * (x - b.x0)) / (b.x1 - b.x0);
}

/** Font size in pixels for a line, from the heights Tesseract measured. */
function lineSize(line: TessLine): number {
  const h = line.bbox.y1 - line.bbox.y0;
  const row = line.rowAttributes?.rowHeight ?? line.rowAttributes?.row_height ?? 0;
  // The row spans ascenders to descenders, as Helvetica's ascent plus descent does at its size.
  // A line without descenders still gets them counted in the row, unlike in its box.
  const measured = (row > 0 ? row : h) / (ASCENT + DESCENT);
  // A line's box can't be far off its letters' size; guard against odd row estimates.
  return Math.min(Math.max(measured, h * 0.6), h * 1.5);
}

/** The words of a Tesseract page, placed in PDF user space. */
export function layoutWords(page: TessPage, g: PageGeometry, scale: number): OcrWord[] {
  const out: OcrWord[] = [];
  for (const block of page.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines) {
        const words = line.words.filter(keepWord);
        if (!words.length) continue;
        const sizePx = lineSize(line);
        words.forEach((w, i) => {
          const x0 = w.bbox.x0;
          // Fall back to the bottom of the line's box less a descender's depth.
          const base = baselineAt(line, x0) ?? line.bbox.y1 - sizePx * DESCENT;
          const p = viewToPage(g, { x: x0, y: base }, scale);
          out.push({
            text: w.text.trim(),
            x: p.x,
            y: p.y,
            width: (w.bbox.x1 - w.bbox.x0) / scale,
            size: sizePx / scale,
            space: i < words.length - 1,
          });
        });
      }
  return out;
}
