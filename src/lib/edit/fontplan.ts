// Choosing the font for edited text. Pure: no PDFium, no DOM.
//
// DECISION (from the Task 0 spike, src/lib/pdf/spike.test.ts): PDFium gives an OBSERVED signal
// for a missing glyph, valid for this font. After `FPDFText_SetText(obj, wide)`, call
// `FPDFTextObj_GetText(obj, textPage, buf, len)` (textPage from `FPDFText_LoadPage(page)`,
// loaded AFTER the SetText) and compare with the string you set. If it differs, the font cannot
// show some character: undo the edit. SetText itself returns true for a subset font, so its
// return value is NOT the signal.
// Limits: the read-back drops characters whose code has no Unicode mapping in the font. A
// subset font that keeps a ToUnicode entry for a glyph it does not contain could read back
// intact while drawing the wrong glyph, and only one producer (Chrome/Skia) was tested.
// So this module KEEPS the known-characters rule (a subset font may only reuse characters
// already printed in it) as the safeguard, and the worker's read-back stays as a second check.
import type { FontInfo } from '../pdf/protocol';

export type StandardFont =
  | 'Helvetica'
  | 'Helvetica-Bold'
  | 'Helvetica-Oblique'
  | 'Helvetica-BoldOblique'
  | 'Times-Roman'
  | 'Times-Bold'
  | 'Times-Italic'
  | 'Times-BoldItalic'
  | 'Courier'
  | 'Courier-Bold'
  | 'Courier-Oblique'
  | 'Courier-BoldOblique';

export type FontPlan =
  | { kind: 'keep' }
  | { kind: 'standard'; font: StandardFont }
  /** The same font installed on the computer, embedded whole (a PDFium FPDF_FONT handle). */
  | { kind: 'system'; font: number }
  | { kind: 'unsupported'; chars: string[] };

// Printable Windows-1252: the encoding standard fonts use. 0x80-0x9F are listed explicitly
// because they differ from Latin-1 (and five codes there are undefined).
const WIN_ANSI_HIGH = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export const WIN_ANSI: ReadonlySet<string> = new Set([
  ...Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)),
  ...Array.from(WIN_ANSI_HIGH),
  // 0xA0 (no-break space) and 0xAD (soft hyphen) are left out on purpose: PDFium can't encode
  // them in a standard font and writes 0xFF instead. applySetLineText turns them into ' ' and '-'.
  ...Array.from({ length: 0x100 - 0xa1 }, (_, i) => String.fromCharCode(0xa1 + i)).filter((c) => c !== '­'),
]);

/** The standard font closest in style to `f` (used wherever a fallback font is needed). */
export function standardFontFor(f: FontInfo): StandardFont {
  const family = f.mono ? 'Courier' : f.serif ? 'Times' : 'Helvetica';
  if (family === 'Times') {
    if (f.bold && f.italic) return 'Times-BoldItalic';
    if (f.bold) return 'Times-Bold';
    if (f.italic) return 'Times-Italic';
    return 'Times-Roman';
  }
  if (f.bold && f.italic) return `${family}-BoldOblique`;
  if (f.bold) return `${family}-Bold`;
  if (f.italic) return `${family}-Oblique`;
  return family;
}

/** Characters of `text` (by code point) outside WinAnsi, unique, in order of first appearance. */
export function outsideWinAnsi(text: string): string[] {
  const out: string[] = [];
  for (const ch of text) if (!WIN_ANSI.has(ch) && !out.includes(ch)) out.push(ch);
  return out;
}

export function planFont(font: FontInfo, newText: string, knownChars: ReadonlySet<string>): FontPlan {
  if (newText === '') return { kind: 'keep' };

  if (!font.embedded) {
    // Standard fonts are normally simple WinAnsi-encoded fonts, so that is all they can show.
    const bad = outsideWinAnsi(newText);
    return bad.length ? { kind: 'unsupported', chars: bad } : { kind: 'keep' };
  }

  // A full embedded font may have the glyph; the worker's read-back catches it if not.
  if (!font.subset) return { kind: 'keep' };

  // A plain space counts as known: subset fonts often have no space glyph because producers
  // position words instead, and every space would otherwise force the fallback font.
  let allKnown = true;
  for (const ch of newText) {
    if (ch !== ' ' && !knownChars.has(ch)) {
      allKnown = false;
      break;
    }
  }
  if (allKnown) return { kind: 'keep' };

  const bad = outsideWinAnsi(newText);
  return bad.length ? { kind: 'unsupported', chars: bad } : { kind: 'standard', font: standardFontFor(font) };
}
