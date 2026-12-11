// Find and replace in the page's own text. Each line with a match becomes one setLineText
// (planned by lineedit.ts, so only the words from the first change on are rewritten), and
// all of them together are one undo step. Matching is the same as search (text.ts), but per
// line: a match broken across two lines can't be replaced, so it is counted and reported.
import { findAll, type FindOptions } from '../pdf/text';
import type { EditOp } from '../pdf/protocol';
import { planLineEdit } from './lineedit';
import type { TextLine } from './textlines';

export interface LineChange {
  page: number;
  line: TextLine;
  /** The line's text after the replacement. */
  next: string;
  /** How many matches in this line. */
  hits: number;
}

/** `text` with every match of `query` replaced, and how many there were. */
export function replaceInText(text: string, query: string, replacement: string, opts: FindOptions): { next: string; hits: number } {
  const at = findAll(text, query, opts);
  if (!at.length) return { next: text, hits: 0 };
  let out = '';
  let from = 0;
  for (const i of at) {
    out += text.slice(from, i);
    // Matching ignores case, so keep a capitalised or all-caps word looking that way.
    out += opts.caseSensitive ? replacement : matchCase(text.slice(i, i + query.length), replacement);
    from = i + query.length;
  }
  return { next: out + text.slice(from), hits: at.length };
}

/** "Garden" → "Yard", "GARDEN" → "YARD", anything else as typed. */
export function matchCase(found: string, replacement: string): string {
  const letters = found.replace(/[^\p{L}]/gu, '');
  // A replacement typed with capitals of its own ("iPhone") is meant exactly as typed.
  if (!letters || !replacement || replacement !== replacement.toLowerCase()) return replacement;
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return replacement.toUpperCase();
  const first = letters[0];
  const rest = letters.slice(1);
  if (first !== first.toLowerCase() && rest === rest.toLowerCase())
    return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

/** The lines of one page that change. */
export function planPage(page: number, lines: TextLine[], query: string, replacement: string, opts: FindOptions): LineChange[] {
  if (!query) return [];
  const out: LineChange[] = [];
  for (const line of lines) {
    const { next, hits } = replaceInText(line.text, query, replacement, opts);
    if (hits && next !== line.text) out.push({ page, line, next, hits });
  }
  return out;
}

/** The setLineText operations for the chosen changes. Lines that can't be planned are skipped. */
export function replaceOps(changes: LineChange[]): EditOp[] {
  const ops: EditOp[] = [];
  for (const c of changes) {
    const e = planLineEdit(c.line, c.next);
    if (e) ops.push({ type: 'setLineText', page: c.page, runIds: e.runIds, expect: e.expect, text: e.text });
  }
  return ops;
}
