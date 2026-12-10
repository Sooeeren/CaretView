// What the screen-reader layer reads for a page. PDFium's text has one line break per visual
// line. Each line becomes its own paragraph: PDFium can't tell wrapped prose from headings,
// columns or table rows, so joining lines would read those wrongly. Blank lines are dropped.
export function textLines(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}
