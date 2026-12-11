// Matching a PDF's font to an installed one, for Edit Text (the list comes from the Rust
// command system_fonts). A PDF names its font by PostScript name, often with a subset prefix
// ("BCDGEE+Aptos", "ABCDEF+Arial-BoldMT", or Word's older "Calibri,Bold"). The family name
// alone can't pick the face: Arial Black and Arial Narrow both report the family "Arial".
// So faces are matched on the PostScript name's stem, preferring the plain style faces.

export interface SystemFace {
  postscript: string;
  family: string;
  bold: boolean;
  italic: boolean;
  path: string;
}

/** "BCDGEE+Arial-BoldMT" → "arial"; "TimesNewRomanPSMT" → "timesnewroman". */
export function fontStem(name: string): string {
  let s = name.replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0];
  for (let k = 0; k < 2; k++) s = s.replace(/(MT|PS)$/, '');
  return s.replace(/\s+/g, '').toLowerCase();
}

/** The style part of a PostScript name: "Arial-BoldMT" → "bold", "Calibri,Bold" → "bold". */
function styleOf(name: string): string {
  const m = /[-,](.*)$/.exec(name.replace(/^[A-Z]{6}\+/, ''));
  return (m?.[1] ?? '').replace(/MT$/, '').toLowerCase();
}

/** Plain styles: a face named one of these is the family's ordinary regular/bold/italic. */
const PLAIN = new Set(['', 'regular', 'roman', 'bold', 'italic', 'oblique', 'bolditalic', 'boldoblique']);

/** Where the worker keeps a loaded face: one key per stem and style. */
export const faceKey = (pdfFontName: string, bold: boolean, italic: boolean) => `${fontStem(pdfFontName)}|${bold ? 'b' : ''}${italic ? 'i' : ''}`;

/** The installed face for a PDF font in the given style, if there is one. */
export function findFace(faces: readonly SystemFace[], pdfFontName: string, bold: boolean, italic: boolean): SystemFace | null {
  const stem = fontStem(pdfFontName);
  if (!stem) return null;
  const styled = (f: SystemFace) => f.bold === bold && f.italic === italic;
  let pool = faces.filter((f) => styled(f) && fontStem(f.postscript) === stem);
  // A PDF naming the font by family ("TimesNewRoman" for "Times New Roman").
  if (!pool.length) pool = faces.filter((f) => styled(f) && f.family.replace(/\s+/g, '').toLowerCase() === stem);
  if (!pool.length) return null;
  const rank = (f: SystemFace) => (PLAIN.has(styleOf(f.postscript)) ? 0 : 1);
  return [...pool].sort((a, b) => rank(a) - rank(b) || a.postscript.length - b.postscript.length)[0];
}
