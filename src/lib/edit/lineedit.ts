// Which runs of a line an edit has to rewrite. Pure: no PDFium, no DOM.
//
// A setLineText replaces the runs it names with one new object at the first one's place. Sent
// for the whole line, that moves every word after the first run: the gaps between runs (word
// spaces left as positioning, justification, tab stops) collapse into single spaces. So an
// edit names only the runs whose text changed, and every other run keeps its exact position.
import type { TextLine } from './textlines';

export interface LineEdit {
  runIds: number[];
  expect: string[];
  text: string;
}

/** Length of the common prefix of a and b. */
function prefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  // Never split a surrogate pair.
  if (i > 0 && i < a.length && /[\uDC00-\uDFFF]/.test(a[i])) i--;
  return i;
}

/** Length of the common suffix of a and b, not reaching into the first `skip` characters. */
function suffix(a: string, b: string, skip: number): number {
  let i = 0;
  while (i < a.length - skip && i < b.length - skip && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  if (i > 0 && i < a.length && /[\uD800-\uDBFF]/.test(a[a.length - 1 - i])) i--;
  return i;
}

/**
 * The smallest setLineText that turns `line.text` into `next`: the shown runs from the one
 * where the change starts to the one where it ends, with their fake-bold copies. The change
 * attaches to the word it touches; one in the space between two runs takes both (joining
 * them). null when nothing changed. A style change applies to the whole line, so for that
 * use wholeLine instead.
 */
export function planLineEdit(line: TextLine, next: string): LineEdit | null {
  const old = line.text;
  if (old === next) return null;
  const parts = line.parts;
  if (!parts?.length || next === '') return wholeLine(line, next);
  const p = prefix(old, next);
  const s = suffix(old, next, p);
  const from = p; // changed stretch of the old text: [from, to)
  const to = old.length - s;
  // The last part starting at or before the change, and the first ending at or after it.
  let i = 0;
  for (let k = 0; k < parts.length; k++) if (parts[k].start <= from) i = k;
  let j = parts.length - 1;
  for (let k = parts.length - 1; k >= 0; k--) if (parts[k].end >= to) j = k;
  if (j < i) j = i;
  const start = parts[i].start;
  const end = parts[j].end;
  // [start, end) covers [from, to), so the same stretch of `next` is everything between the
  // unchanged text before `start` and after `end`.
  const text = next.slice(start, next.length - (old.length - end));
  if (i === 0 && j === parts.length - 1) return wholeLine(line, next);
  const idx = parts.slice(i, j + 1).flatMap((pt) => pt.runs);
  // Reading order first (the new object takes the first run's place), then the copies.
  idx.sort((a, b) => a - b);
  return { runIds: idx.map((k) => line.runIds[k]), expect: idx.map((k) => line.runTexts[k]), text };
}

/** The setLineText for the whole line. */
export function wholeLine(line: TextLine, text: string): LineEdit {
  return { runIds: [...line.runIds], expect: [...line.runTexts], text };
}
