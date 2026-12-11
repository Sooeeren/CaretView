// Paragraphs for Edit Text's paragraph mode. A PDF has no paragraphs, only positioned lines, so
// they are inferred: consecutive lines of one look, stacked at a steady leading with a shared
// left edge (the first may be indented). Pure: no PDFium, no DOM.
import type { TextLine } from './textlines';

export interface Paragraph {
  lines: TextLine[];
  /** The lines' text joined into running text (hyphenated line ends joined). */
  text: string;
  /** Left edge of the lines after the first, in user space; the first starts at firstLeft. */
  left: number;
  firstLeft: number;
  /** Right edge of the widest line: the text wraps before it. */
  right: number;
  /** Baseline to baseline. */
  leading: number;
}

const LEFT_SLOP = 1; // pt: left edges this close are aligned
const MAX_INDENT_EM = 4; // a first line can be indented by up to this
const MIN_GAP_EM = 0.9; // baselines closer than this aren't separate lines of one paragraph
const MAX_GAP_EM = 2; // further apart is a paragraph break
const STEADY_EM = 0.1; // leading may vary by this much
const BULLET = /^([•·◦▪‣\-–*]|\d{1,3}[.)]|[a-z][.)])\s/i; // a list item starts its own paragraph

const sameLook = (a: TextLine, b: TextLine) =>
  a.font.name === b.font.name &&
  Math.abs(a.fontSize - b.fontSize) <= 0.01 * Math.max(a.fontSize, b.fontSize) &&
  a.color.every((v, i) => Math.abs(v - b.color[i]) <= 2) &&
  a.bold === b.bold &&
  a.italic === b.italic;

/** Only level text: paragraphs on rotated text or rotated pages aren't inferred yet. */
const level = (l: TextLine) => Math.abs(l.angle) < 0.01;

/** Join line texts into running text: a space between, or none where a word was hyphenated. */
export function joinLines(texts: string[]): string {
  let out = '';
  for (const raw of texts) {
    const t = raw.trim();
    if (!t) continue;
    if (!out) out = t;
    else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(t)) out = out.slice(0, -1) + t;
    else out = `${out} ${t}`;
  }
  return out;
}

/** The paragraphs among `lines` (in reading order, as groupRuns gives them) with 2 or more lines. */
export function findParagraphs(lines: TextLine[]): Paragraph[] {
  const out: Paragraph[] = [];
  let run: TextLine[] = [];
  const flush = () => {
    if (run.length >= 2) out.push(makeParagraph(run));
    run = [];
  };
  for (const l of lines) {
    // Whitespace-only objects (Word writes a line's trailing space as one, in another font) are
    // invisible: they neither join nor break a paragraph.
    if (!l.text.trim()) continue;
    if (!level(l)) {
      flush();
      continue;
    }
    if (run.length && fits(run, l)) run.push(l);
    else {
      flush();
      run = [l];
    }
  }
  flush();
  return out;
}

function fits(run: TextLine[], l: TextLine): boolean {
  const prev = run[run.length - 1];
  if (!sameLook(prev, l) || BULLET.test(l.text.trim())) return false;
  const size = l.fontSize;
  const gap = prev.baseline.y - l.baseline.y;
  if (gap < MIN_GAP_EM * size || gap > MAX_GAP_EM * size) return false;
  if (run.length >= 2 && Math.abs(gap - (run[0].baseline.y - run[1].baseline.y)) > STEADY_EM * size) return false;
  if (run.length === 1) {
    // The second line sets the left edge; the first may sit right of it (an indent).
    const indent = run[0].baseline.x - l.baseline.x;
    return indent > -LEFT_SLOP && indent <= MAX_INDENT_EM * size;
  }
  return Math.abs(l.baseline.x - run[1].baseline.x) <= LEFT_SLOP;
}

function makeParagraph(lines: TextLine[]): Paragraph {
  const gaps = lines
    .slice(1)
    .map((l, i) => lines[i].baseline.y - l.baseline.y)
    .sort((a, b) => a - b);
  return {
    lines,
    text: joinLines(lines.map((l) => l.text)),
    left: lines[1].baseline.x,
    firstLeft: lines[0].baseline.x,
    right: Math.max(...lines.map((l) => l.bounds.right)),
    leading: gaps[Math.floor(gaps.length / 2)],
  };
}

/** The paragraph holding the line with this first run, if any. */
export function paragraphOf(paragraphs: Paragraph[], firstRunId: number): Paragraph | undefined {
  return paragraphs.find((p) => p.lines.some((l) => l.runIds[0] === firstRunId));
}

/**
 * Greedy wrap of `text` into lines no wider than `width` (`firstWidth` for the first), given
 * each word's width and the width of a space. A word wider than a line gets a line of its own;
 * it isn't broken. A newline in the text forces a break.
 */
export function wrapWords(text: string, wordWidth: (w: string) => number, space: number, firstWidth: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    let used = 0;
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const ww = wordWidth(w);
      const room = out.length === 0 ? firstWidth : width;
      if (!line) {
        line = w;
        used = ww;
      } else if (used + space + ww <= room + 0.01) {
        line = `${line} ${w}`;
        used += space + ww;
      } else {
        out.push(line);
        line = w;
        used = ww;
      }
    }
    out.push(line);
  }
  // Empty lines left by trailing newlines go; an empty text stays one (empty) line.
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out;
}
