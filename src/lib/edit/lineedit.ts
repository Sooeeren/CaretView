// Which runs of a line an edit has to rewrite. Pure: no PDFium, no DOM.
//
// A setLineText replaces the runs it names with one new object at the first one's place. Sent
// for the whole line, that moves every word after the first run: the gaps between runs (word
// spaces left as positioning, justification, tab stops) collapse into single spaces. So an
// edit starts at the run where the text first changes, and every run before it keeps its
// exact position. It runs on to the end of the line: new text is rarely the old width, and
// runs left in place after it would be overlapped (longer) or leave a hole (shorter).
import type { TextSpan } from '../pdf/protocol';
import { sliceSpans, styled, styledRange } from './markup';
import type { TextLine } from './textlines';

export interface LineEdit {
  runIds: number[];
  expect: string[];
  text: string;
  /** Present when part of the text has a look of its own (inline markup). */
  spans?: TextSpan[];
}

/** Length of the common prefix of a and b. */
function prefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  // Never split a surrogate pair.
  if (i > 0 && i < a.length && /[\uDC00-\uDFFF]/.test(a[i])) i--;
  return i;
}

/**
 * The setLineText that turns `line.text` into `next`: the shown runs from the one where the
 * change starts to the end of the line, with their fake-bold copies. A change attaches to the
 * word it touches; one in the space after a run starts at that run (joining it to the next).
 * Text given a look of its own by `spans` (parsed markup of `next`) counts as changed.
 * null when nothing changed. A whole-line style change goes through wholeLine instead.
 */
export function planLineEdit(line: TextLine, next: string, spans?: TextSpan[]): LineEdit | null {
  const old = line.text;
  const range = spans && styled(spans) ? styledRange(spans) : null;
  if (old === next && !range) return null;
  const parts = line.parts;
  if (!parts?.length || next === '') return wholeLine(line, next, spans);
  // Styled text must fall inside the rewritten stretch, so the unchanged start can't reach it.
  const from = Math.min(prefix(old, next), range ? range[0] : Infinity);
  // The last part starting at or before the change; the rest of the line goes with it.
  let i = 0;
  for (let k = 0; k < parts.length; k++) if (parts[k].start <= from) i = k;
  const start = parts[i].start;
  // Everything from `start` on is rewritten, and the text before it is unchanged.
  const text = next.slice(start);
  if (i === 0) return wholeLine(line, next, spans);
  const idx = parts.slice(i).flatMap((pt) => pt.runs);
  // Reading order first (the new object takes the first run's place), then the copies.
  idx.sort((a, b) => a - b);
  const cut = range ? sliceSpans(spans!, start, next.length) : null;
  return { runIds: idx.map((k) => line.runIds[k]), expect: idx.map((k) => line.runTexts[k]), text, ...(cut && styled(cut) ? { spans: cut } : {}) };
}

/** The setLineText for the whole line. */
export function wholeLine(line: TextLine, text: string, spans?: TextSpan[]): LineEdit {
  return { runIds: [...line.runIds], expect: [...line.runTexts], text, ...(spans && styled(spans) ? { spans } : {}) };
}
