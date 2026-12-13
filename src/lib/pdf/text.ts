// Pure helpers over a page's extracted text: hit-testing, selection rectangles,
// word and line boundaries, and markup quads. All coordinates are PDF user space.

import type { PdfRect } from './protocol';

export interface TextLayer {
  text: string;
  /** [left, bottom, right, top] per char; zero-size boxes are generated chars. */
  boxes: Float32Array;
}

const box = (t: TextLayer, i: number): PdfRect => ({
  left: t.boxes[i * 4],
  bottom: t.boxes[i * 4 + 1],
  right: t.boxes[i * 4 + 2],
  top: t.boxes[i * 4 + 3],
});

const isReal = (b: PdfRect) => b.right - b.left > 0.01 && b.top - b.bottom > 0.01;

/**
 * Caret position (0..n) nearest to a point: before or after the closest char.
 * Returns -1 when the page has no text.
 */
export function caretAt(t: TextLayer, x: number, y: number): number {
  const n = t.text.length;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    const b = box(t, i);
    if (!isReal(b)) continue;
    // Distance to the box, with vertical distance weighted so the same line wins.
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    const dy = y < b.bottom ? b.bottom - y : y > b.top ? y - b.top : 0;
    const score = dx + dy * 4;
    if (score < bestScore) {
      bestScore = score;
      best = i;
      if (score === 0) break;
    }
  }
  if (best < 0) return -1;
  const b = box(t, best);
  if (x <= (b.left + b.right) / 2) return best;
  // Never put the caret between the two halves of a surrogate pair.
  return isHighSurrogate(t.text.charCodeAt(best)) ? best + 2 : best + 1;
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;

/**
 * Build the text layer from PDFium's per-character data. PDFium counts a character
 * beyond U+FFFF as one char, but a JS string holds it as two UTF-16 units, and every
 * index the app uses is a string index. So such a character keeps its real glyph and
 * box on the high surrogate, and its low surrogate gets a zero-size box (which the hit
 * testing above ignores), so `boxes[i]` always belongs to `text[i]`.
 * `boxAt` returns [left, top, right, bottom] (PDFium's order) or null for no box.
 */
export function assembleText(
  count: number,
  unicodeAt: (i: number) => number,
  boxAt: ((i: number) => readonly number[] | null) | null,
): TextLayer {
  let text = '';
  const boxes: number[] = [];
  for (let i = 0; i < count; i++) {
    const u = unicodeAt(i);
    // Out-of-range values (corrupt fonts) would make fromCodePoint throw.
    const ch = u >= 0 && u <= 0x10ffff ? String.fromCodePoint(u) : '�';
    text += ch;
    let rect = [0, 0, 0, 0];
    if (boxAt) {
      const b = boxAt(i);
      if (b) rect = [b[0], Math.min(b[3], b[1]), b[2], Math.max(b[3], b[1])];
    }
    if (boxAt) {
      boxes.push(...rect);
      if (ch.length === 2) boxes.push(0, 0, 0, 0);
    }
  }
  return { text, boxes: new Float32Array(boxes) };
}

/** Index of the char under a point, or -1 (no snapping to nearby text). */
export function charUnder(t: TextLayer, x: number, y: number, slop = 1): number {
  for (let i = 0; i < t.text.length; i++) {
    const b = box(t, i);
    if (isReal(b) && x >= b.left - slop && x <= b.right + slop && y >= b.bottom - slop && y <= b.top + slop) return i;
  }
  return -1;
}

/**
 * Whether a drag from y0 to y1 (user space) reaches any char in [start, end). Both ends of a
 * drag snap to the nearest char anywhere on the page (caretAt), so a drag inside a picture
 * without text would otherwise select the line above or below it. Text counts when it lies
 * within the drag's height (plus `slop`), so starting in the margin still selects the lines
 * dragged past.
 */
export function dragReachesText(t: TextLayer, start: number, end: number, y0: number, y1: number, slop = 2): boolean {
  const lo = Math.min(y0, y1) - slop;
  const hi = Math.max(y0, y1) + slop;
  for (let i = Math.max(0, start); i < Math.min(end, t.text.length); i++) {
    const b = box(t, i);
    if (isReal(b) && b.top >= lo && b.bottom <= hi) return true;
  }
  return false;
}

/** One rectangle per visual line for chars in [start, end). */
export function lineRects(t: TextLayer, start: number, end: number): PdfRect[] {
  const rects: PdfRect[] = [];
  let cur: PdfRect | null = null;
  for (let i = Math.max(0, start); i < Math.min(end, t.text.length); i++) {
    const ch = t.text[i];
    if (ch === '\n' || ch === '\r') {
      cur = null;
      continue;
    }
    const b = box(t, i);
    if (!isReal(b)) continue;
    const mid = (b.bottom + b.top) / 2;
    const h = b.top - b.bottom;
    const sameLine = cur && mid > cur.bottom && mid < cur.top && b.left > cur.left - h && b.left < cur.right + h * 3;
    if (cur && sameLine) {
      cur.left = Math.min(cur.left, b.left);
      cur.right = Math.max(cur.right, b.right);
      cur.bottom = Math.min(cur.bottom, b.bottom);
      cur.top = Math.max(cur.top, b.top);
    } else {
      cur = { ...b };
      rects.push(cur);
    }
  }
  return rects;
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/** [start, end) of the word around char i (or just that char if it isn't a word char). */
export function wordAt(t: TextLayer, i: number): [number, number] {
  if (i < 0 || i >= t.text.length) return [i, i];
  if (!WORD.test(t.text[i])) return [i, i + 1];
  let s = i;
  let e = i + 1;
  while (s > 0 && WORD.test(t.text[s - 1])) s--;
  while (e < t.text.length && WORD.test(t.text[e])) e++;
  return [s, e];
}

/** [start, end) of the visual line containing char i. */
export function lineAt(t: TextLayer, i: number): [number, number] {
  if (i < 0 || i >= t.text.length) return [i, i];
  let s = i;
  let e = i + 1;
  while (s > 0 && !/[\r\n]/.test(t.text[s - 1])) s--;
  while (e < t.text.length && !/[\r\n]/.test(t.text[e])) e++;
  return [s, e];
}

/** Selected text, with PDFium's generated line breaks normalized. */
export function textBetween(t: TextLayer, start: number, end: number): string {
  return t.text.slice(start, end).replace(/\r\n?/g, '\n').replace(/￾|\u0002/g, '');
}

/** Markup quads (UL, UR, LL, LR per rect), the order Acrobat writes. */
export function quadsFromRects(rects: PdfRect[]): number[] {
  return rects.flatMap((r) => [r.left, r.top, r.right, r.top, r.left, r.bottom, r.right, r.bottom]);
}

/** Bounding rectangles of quads, one per quad. */
export function rectsFromQuads(q: number[]): PdfRect[] {
  const out: PdfRect[] = [];
  for (let i = 0; i + 8 <= q.length; i += 8) {
    const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]];
    const ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]];
    out.push({ left: Math.min(...xs), bottom: Math.min(...ys), right: Math.max(...xs), top: Math.max(...ys) });
  }
  return out;
}

export function rectContains(r: PdfRect, x: number, y: number, slop = 0) {
  return x >= r.left - slop && x <= r.right + slop && y >= r.bottom - slop && y <= r.top + slop;
}

export interface FindOptions {
  caseSensitive: boolean;
  /** Only matches with no letter or digit right before or after them. */
  wholeWord: boolean;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Lower-case without ever changing the length: some letters (like 'İ') lower-case to more
 * UTF-16 units, which would shift every later offset away from the original text.
 * Such letters are left as they are (so they only match themselves).
 */
export function foldCase(s: string): string {
  let out = '';
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

/** Start offsets of every match of `query` in `text`, at most `limit` of them. */
export function findAll(text: string, query: string, opts: FindOptions, limit = Infinity): number[] {
  if (!query) return [];
  const hay = opts.caseSensitive ? text : foldCase(text);
  const needle = opts.caseSensitive ? query : foldCase(query);
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0 && out.length < limit; i = hay.indexOf(needle, i + 1)) {
    if (opts.wholeWord && (WORD_CHAR.test(text[i - 1] ?? '') || WORD_CHAR.test(text[i + needle.length] ?? ''))) continue;
    out.push(i);
    i += needle.length - 1; // matches don't overlap
  }
  return out;
}
