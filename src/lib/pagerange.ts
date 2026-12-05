// Page ranges as people type them ("1-3, 8, 10-"), for printing and exporting pages.

/**
 * Zero-based page indices, in the order typed, without repeats. Throws an Error with a
 * message for the user when the text isn't a valid range for `count` pages.
 */
export function parseRange(text: string, count: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const parts = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Enter the pages to use, for example 1-3, 8.');
  for (const part of parts) {
    const m = /^(\d*)\s*[-–]\s*(\d*)$/.exec(part) ?? /^(\d+)()$/.exec(part);
    if (!m || (!m[1] && !m[2])) throw new Error(`"${part}" isn't a page or a range of pages.`);
    const single = !part.includes('-') && !part.includes('–');
    const from = m[1] ? Number(m[1]) : 1;
    const to = single ? from : m[2] ? Number(m[2]) : count;
    if (from < 1 || to < 1 || from > count || to > count)
      throw new Error(`"${part}" is outside the document, which has ${count} page${count === 1 ? '' : 's'}.`);
    const step = from <= to ? 1 : -1;
    for (let p = from; ; p += step) {
      if (!seen.has(p - 1)) {
        seen.add(p - 1);
        out.push(p - 1);
      }
      if (p === to) break;
    }
  }
  return out;
}
