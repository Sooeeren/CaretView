// Inline formatting typed into the Edit Text line editor. Pure: no PDFium, no DOM.
//
// The editor is a plain text field, so styling part of a line is written the way people
// already write it in chat and Markdown: **bold**, *italic*, `code`. On commit the markers go
// and each stretch is drawn in its own look (code in Courier, as Markdown renders it). Only
// the inline subset: there are no paragraphs or links in a line of a PDF.
//
// Rules, close to CommonMark for these cases:
// - `code` is literal: nothing inside it is read as a marker.
// - An opening * must be followed by a non-space and a closing one preceded by one, so
//   "5 * 3 * 2" stays as it is. ***x*** is bold and italic.
// - A marker with no partner stays as typed. A backslash keeps the next *, ` or \ literal.
import type { TextSpan } from '../pdf/protocol';

export interface Parsed {
  /** The text without markers: what the page will read. */
  plain: string;
  /** Consecutive stretches of `plain`, merged where the look is the same. */
  spans: TextSpan[];
}

type Look = Omit<TextSpan, 'text'>;
const sameLook = (a: Look, b: Look) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.code === !!b.code;

/** Index of the closing run of `n` stars for an opening one ending at `from`; -1 if none. */
function closer(s: string, from: number, n: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === '`') {
      // Skip a code stretch: stars inside it are literal.
      const end = s.indexOf('`', i + 1);
      if (end > 0) i = end;
      continue;
    }
    if (s[i] !== '*') continue;
    let run = 1;
    while (s[i + run] === '*') run++;
    if (run >= n && i > from && !/\s/.test(s[i - 1])) {
      // A longer run closes the inner marker first: "**a *b***" ends italic, then bold.
      return i + run - n;
    }
    i += run - 1;
  }
  return -1;
}

function parseInto(s: string, look: Look, out: TextSpan[]) {
  let buf = '';
  const flush = () => {
    if (!buf) return;
    const last = out[out.length - 1];
    if (last && sameLook(last, look)) last.text += buf;
    else out.push({ text: buf, ...look });
    buf = '';
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[*`\\]/.test(s[i + 1])) {
      buf += s[++i];
      continue;
    }
    if (c === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        const code = s.slice(i + 1, end);
        const last = out[out.length - 1];
        const codeLook = { ...look, code: true };
        if (last && sameLook(last, codeLook)) last.text += code;
        else out.push({ text: code, ...codeLook });
        i = end;
        continue;
      }
    }
    if (c === '*') {
      let run = 1;
      while (s[i + run] === '*') run++;
      // Try the strongest marker first: *** is bold and italic, then ** and *.
      for (const n of [Math.min(run, 3), 2, 1].filter((k, idx, a) => k <= run && a.indexOf(k) === idx)) {
        const open = i + run - n; // the marker is the last n stars of the run
        const after = open + n;
        if (after >= s.length || /\s/.test(s[after])) continue;
        const end = closer(s, after, n);
        if (end < 0) continue;
        buf += s.slice(i, open);
        flush();
        const inner = { ...look, ...(n >= 2 ? { bold: true } : {}), ...(n !== 2 ? { italic: true } : {}) };
        parseInto(s.slice(after, end), inner, out);
        i = end + n - 1;
        run = 0;
        break;
      }
      if (run) {
        buf += s.slice(i, i + run);
        i += run - 1;
      }
      continue;
    }
    buf += c;
  }
  flush();
}

/** Split typed text into its plain text and styled spans. */
export function parseMarkup(input: string): Parsed {
  const spans: TextSpan[] = [];
  parseInto(input, {}, spans);
  return { plain: spans.map((s) => s.text).join(''), spans };
}

/** Whether any span has a look of its own (otherwise the text is plain). */
export const styled = (spans: TextSpan[]) => spans.some((s) => s.bold || s.italic || s.code);

/**
 * Text as the editor should show it so that it parses back to itself: page text with stars or
 * backticks gets backslashes only where they would otherwise be read as markers.
 */
export function escapeMarkup(text: string): string {
  const p = parseMarkup(text);
  if (p.plain === text && !styled(p.spans)) return text;
  return text.replace(/[\\*`]/g, (c) => '\\' + c);
}

/** The spans covering [from, to) of their plain text, cut at the ends. */
export function sliceSpans(spans: TextSpan[], from: number, to: number): TextSpan[] {
  const out: TextSpan[] = [];
  let at = 0;
  for (const s of spans) {
    const a = Math.max(from, at);
    const b = Math.min(to, at + s.text.length);
    if (b > a) out.push({ ...s, text: s.text.slice(a - at, b - at) });
    at += s.text.length;
  }
  return out;
}

/** [first, last) of the plain text that has a look of its own; null if none. */
export function styledRange(spans: TextSpan[]): [number, number] | null {
  let at = 0;
  let first = -1;
  let last = -1;
  for (const s of spans) {
    if (s.bold || s.italic || s.code) {
      if (first < 0) first = at;
      last = at + s.text.length;
    }
    at += s.text.length;
  }
  return first < 0 ? null : [first, last];
}

/**
 * Wrap [start, end) of `value` in `marker` (** or *), or take it off when the selection is
 * already wrapped. Returns the new text and selection.
 */
export function toggleMarker(value: string, start: number, end: number, marker: string): { value: string; start: number; end: number } {
  const n = marker.length;
  const before = value.slice(Math.max(0, start - n), start);
  const after = value.slice(end, end + n);
  // The selection already sits inside the marker: unwrap (not if a longer star run wraps it,
  // which would be the other style, e.g. * inside **).
  const longer = value[start - n - 1] === '*' && value[end + n] === '*' && marker === '*';
  if (before === marker && after === marker && !longer) {
    return { value: value.slice(0, start - n) + value.slice(start, end) + value.slice(end + n), start: start - n, end: end - n };
  }
  const inner = value.slice(start, end);
  // Markers can't hug a space ("** a**" isn't bold), so leave edge spaces outside.
  const lead = inner.length - inner.trimStart().length;
  const trail = inner.length - inner.trimEnd().length;
  const s = start + lead;
  const e = end - trail;
  if (e <= s) return { value, start, end };
  return { value: value.slice(0, s) + marker + value.slice(s, e) + marker + value.slice(e), start: s + n, end: e + n };
}
