import type { FontInfo, PdfRect, RGB, TextRun } from '../pdf/protocol';

/** A run of text on one baseline, made of one or more PDFium text objects. */
export interface TextLine {
  /** Object ids of the merged runs, in reading order. */
  runIds: number[];
  /**
   * Each run's own text, parallel to runIds. An edit must name these exactly (the worker's
   * stale-page check); `text` can't stand in, because it has inferred spaces between runs.
   */
  runTexts: string[];
  text: string;
  bounds: PdfRect;
  baseline: { x: number; y: number };
  angle: number;
  fontSize: number;
  font: FontInfo;
  color: RGB;
  /** The look on the page: the font's own weight and slant, or a faked one (TextRun). */
  bold: boolean;
  italic: boolean;
  /**
   * Where each shown run's text sits in `text`, in reading order, with the indices (into
   * runIds) of the runs it stands for: its own and any fake-bold or shadow copy of it. Lets an
   * edit rewrite only the runs it touches (lineedit.ts), so the rest keep their exact place.
   */
  parts: { start: number; end: number; runs: number[] }[];
}

// Producers often emit one text object per word or per kerning chunk, so the
// UI would otherwise have dozens of tiny edit targets per sentence.
const SIZE_TOLERANCE = 0.01; // relative
const ANGLE_TOLERANCE = 0.01; // radians
const BASELINE_TOLERANCE = 0.2; // of font size, perpendicular to the baseline
const SPLIT_GAP_EM = 0.6; // this much empty space or more starts a new line
// A gap between two runs reads as a space when it is at least half the font's own space, the
// rule objectTexts uses inside one object. Measured between advance boxes, so side bearings
// don't count: between outlines "1" and "1" are 0.3 em apart in Helvetica with no gap at all.
const SPACE_SHARE = 0.5;
const SPACE_GAP_EM = 0.125; // half a typical space, when the font's own is unknown
const OUTLINE_GAP_EM = 0.15; // the same, between outlines, for runs without advance boxes
const DUPLICATE_EM = 0.1; // same text this close to another run is a fake-bold or shadow copy
// Chinese and Japanese put no spaces between words, so a gap between two such characters is
// layout, not a space. Inventing one would also add a character the subset font lacks,
// which forces a standard-font fallback that can't draw the line at all. Korean uses spaces.
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}　-〿＀-￯]/u;

/** Working state while a line grows; kept in the line's own axes. */
interface Open {
  first: TextRun;
  runs: TextRun[];
  /** Far edge along the baseline direction of everything merged so far. */
  far: number;
  /** Perpendicular offset of the first run's baseline. */
  d: number;
  ux: number;
  uy: number;
}

/** Extent of a rect projected on the axis (ux, uy). */
function project(b: PdfRect, ux: number, uy: number): [number, number] {
  const xs = [b.left * ux, b.right * ux];
  const ys = [b.bottom * uy, b.top * uy];
  return [Math.min(xs[0], xs[1]) + Math.min(ys[0], ys[1]), Math.max(xs[0], xs[1]) + Math.max(ys[0], ys[1])];
}

/** Smallest absolute difference between two angles; +pi and -pi are the same direction. */
function angleDiff(a: number, b: number): number {
  const d = a - b;
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
}

/** Highest run id per line, cached so lineAt does not rescan runIds on every hit-test. */
const topId = new WeakMap<TextLine, number>();

function sameColor(a: RGB, b: RGB): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/**
 * Merges runs that sit on one baseline into editable lines.
 *
 * One sort by position along the baseline, then a greedy merge: each run is
 * checked against the open lines of its font (a bucket scan, so cost grows
 * with runs x lines per font). A 2,000-run, 100-line page is covered by a
 * timing test in textlines.test.ts.
 */
export function groupRuns(runs: TextRun[]): TextLine[] {
  // Position along each run's own baseline axis. Runs that can share a line
  // have angles within a hair of each other, so this order is consistent.
  const keyed = runs.map((run) => {
    const ux = Math.cos(run.angle);
    const uy = Math.sin(run.angle);
    return { run, ux, uy, s: run.baseline.x * ux + run.baseline.y * uy };
  });
  keyed.sort((p, q) => p.s - q.s || p.run.id - q.run.id);

  const byFont = new Map<string, Open[]>();
  const all: Open[] = [];

  for (const { run, ux, uy } of keyed) {
    const d = -run.baseline.x * uy + run.baseline.y * ux;
    // Advance boxes where known, as for spaces (finish): side bearings would make a plain word
    // gap look wider than it is, splitting lines drawn one object per word.
    const [near, far] = project(run.advance ?? run.bounds, ux, uy);
    let bucket = byFont.get(run.font.name);
    if (!bucket) byFont.set(run.font.name, (bucket = []));

    let target: Open | undefined;
    for (let i = bucket.length - 1; i >= 0; i--) {
      const o = bucket[i];
      const f = o.first;
      if (
        Math.abs(f.fontSize - run.fontSize) > SIZE_TOLERANCE * f.fontSize ||
        angleDiff(f.angle, run.angle) > ANGLE_TOLERANCE ||
        !sameColor(f.color, run.color) ||
        !!f.fakeBold !== !!run.fakeBold ||
        !!f.fakeItalic !== !!run.fakeItalic ||
        // Offset measured in the line's own frame so rotated text works too.
        Math.abs(-run.baseline.x * o.uy + run.baseline.y * o.ux - o.d) > BASELINE_TOLERANCE * f.fontSize
      ) continue;
      if ((near - o.far) / f.fontSize < SPLIT_GAP_EM) { target = o; break; }
    }

    if (target) {
      target.runs.push(run);
      target.far = Math.max(target.far, far);
    } else {
      const o: Open = { first: run, runs: [run], far, d, ux, uy };
      bucket.push(o);
      all.push(o);
    }
  }

  const lines = all.map(finish);
  // Top to bottom, then left to right, so the UI sees a stable reading order.
  lines.sort((a, b) => b.baseline.y - a.baseline.y || a.baseline.x - b.baseline.x);
  return lines;
}

/** Whether the gap from `prev` to `next` (both in `first`'s font) is a word space. */
function isSpace(first: TextRun, prevFar: number, near: number, advanced: boolean): boolean {
  const gap = near - prevFar;
  if (!advanced) return gap >= OUTLINE_GAP_EM * first.fontSize;
  const space = first.spaceWidth && first.spaceWidth > 0 ? SPACE_SHARE * first.spaceWidth : SPACE_GAP_EM * first.fontSize;
  return gap >= space;
}

function finish(o: Open): TextLine {
  const { first, runs, ux, uy } = o;
  const bounds = { ...first.bounds };
  let text = first.text;
  // Gaps between advance boxes when every run has one; mixing in outlines would mislead.
  const advanced = runs.every((r) => r.advance);
  const extent = (r: TextRun) => project(advanced ? r.advance! : r.bounds, ux, uy);
  let prevFar = extent(first)[1];
  const parts: TextLine['parts'] = [{ start: 0, end: text.length, runs: [0] }];
  // Fake bold and drop shadows draw the same text twice, a hair apart. Showing both would read
  // "TitleTitle"; the copy still belongs to the line (its id stays in runIds, so an edit
  // removes it) but adds no text.
  const shown: TextRun[] = [first];
  for (let i = 1; i < runs.length; i++) {
    const r = runs[i];
    const [near, far] = extent(r);
    const twin = shown.findIndex((s) => s.text === r.text && Math.hypot(s.baseline.x - r.baseline.x, s.baseline.y - r.baseline.y) <= DUPLICATE_EM * first.fontSize);
    if (twin >= 0) {
      parts[twin].runs.push(i);
      prevFar = Math.max(prevFar, far);
      bounds.left = Math.min(bounds.left, r.bounds.left);
      bounds.bottom = Math.min(bounds.bottom, r.bounds.bottom);
      bounds.right = Math.max(bounds.right, r.bounds.right);
      bounds.top = Math.max(bounds.top, r.bounds.top);
      continue;
    }
    shown.push(r);
    // Spaces are often not drawn at all, only left as a gap between objects.
    const cjk = NO_SPACE_SCRIPT.test(text.slice(-1)) && NO_SPACE_SCRIPT.test(r.text.charAt(0));
    if (isSpace(first, prevFar, near, advanced) && !cjk && !/\s$/.test(text) && !/^\s/.test(r.text)) text += ' ';
    parts.push({ start: text.length, end: text.length + r.text.length, runs: [i] });
    text += r.text;
    prevFar = Math.max(prevFar, far);
    bounds.left = Math.min(bounds.left, r.bounds.left);
    bounds.bottom = Math.min(bounds.bottom, r.bounds.bottom);
    bounds.right = Math.max(bounds.right, r.bounds.right);
    bounds.top = Math.max(bounds.top, r.bounds.top);
  }
  const line: TextLine = {
    runIds: runs.map((r) => r.id),
    runTexts: runs.map((r) => r.text),
    text,
    bounds,
    baseline: { ...first.baseline },
    angle: first.angle,
    fontSize: first.fontSize,
    font: first.font,
    color: first.color,
    bold: first.font.bold || !!first.fakeBold,
    italic: first.font.italic || !!first.fakeItalic,
    parts
  };
  topId.set(line, Math.max(...line.runIds));
  return line;
}

/**
 * The line under a point (PDF points), tolerating `slop` points around its
 * bounds so thin text is easy to hit. Overlaps resolve to the line drawn last.
 */
export function lineAt(lines: TextLine[], x: number, y: number, slop = 2): TextLine | undefined {
  let best: TextLine | undefined;
  let bestTop = -Infinity;
  for (const line of lines) {
    const ux = Math.cos(line.angle);
    const uy = Math.sin(line.angle);
    // Work in the line's own frame: u along the baseline, v perpendicular.
    const local = (px: number, py: number): [number, number] => {
      const dx = px - line.baseline.x;
      const dy = py - line.baseline.y;
      return [dx * ux + dy * uy, -dx * uy + dy * ux];
    };
    const b = line.bounds;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [cx, cy] of [[b.left, b.bottom], [b.right, b.bottom], [b.left, b.top], [b.right, b.top]]) {
      const [u, v] = local(cx, cy);
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const [pu, pv] = local(x, y);
    if (pu < minU - slop || pu > maxU + slop || pv < minV - slop || pv > maxV + slop) continue;
    const top = topId.get(line) ?? Math.max(...line.runIds);
    if (top > bestTop) { bestTop = top; best = line; }
  }
  return best;
}
