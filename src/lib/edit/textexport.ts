// The document's text as Markdown or plain text. Lines (textlines.ts) are joined into
// paragraphs where they follow on at the usual line spacing; lines in a clearly larger font
// than the body become headings; bullets and numbered items become list items. Pure.
import type { TextLine } from './textlines';

export interface ExportOptions {
  markdown: boolean;
}

/** The most common font size, weighted by text length: the body text. */
export function bodySize(pages: TextLine[][]): number {
  const weight = new Map<number, number>();
  for (const lines of pages) for (const l of lines) {
    const k = Math.round(l.fontSize * 2) / 2;
    weight.set(k, (weight.get(k) ?? 0) + l.text.length);
  }
  let best = 12;
  let most = -1;
  for (const [k, w] of weight) if (w > most) [best, most] = [k, w];
  return best;
}

/** Heading level for a size relative to the body, or 0 for body text. */
export function headingLevel(size: number, body: number): number {
  const r = size / body;
  return r >= 1.8 ? 1 : r >= 1.4 ? 2 : r >= 1.15 ? 3 : 0;
}

const BULLET = /^[•·◦▪‣\-–*]\s+/;
const NUMBERED = /^(\d{1,3}|[a-z])[.)]\s+/i;

/** Text of the whole document; pages are separated by a blank line (and a rule in Markdown). */
export function exportText(pages: TextLine[][], opts: ExportOptions): string {
  const body = bodySize(pages);
  const out: string[] = [];
  pages.forEach((lines, p) => {
    if (p > 0) out.push('', ...(opts.markdown ? ['---', ''] : []));
    // Reading order: top to bottom, left to right (lines come that way from groupRuns).
    let para = '';
    let prev: TextLine | null = null;
    const flush = () => {
      if (para) out.push(para, '');
      para = '';
    };
    for (const l of lines) {
      const text = l.text.trim();
      if (!text) continue;
      const level = headingLevel(l.fontSize, body);
      const bullet = BULLET.test(text);
      const numbered = NUMBERED.test(text);
      // A new paragraph after a gap bigger than ~1.6 lines, a size change, or a list item.
      const gap = prev ? prev.baseline.y - l.baseline.y : 0;
      const breaks = !prev || level > 0 || headingLevel(prev.fontSize, body) > 0 || bullet || numbered || gap > 1.6 * l.fontSize || gap < 0;
      if (breaks) flush();
      if (level > 0) {
        out.push(opts.markdown ? `${'#'.repeat(level)} ${text}` : text, '');
      } else if (bullet) {
        out.push(opts.markdown ? `- ${text.replace(BULLET, '')}` : text);
      } else if (numbered) {
        out.push(opts.markdown ? text.replace(NUMBERED, (_, n: string) => `${n}. `) : text);
      } else {
        // A word broken at the line end with a hyphen is joined back together.
        para = para ? (para.endsWith('-') && /^[a-z]/.test(text) ? para.slice(0, -1) + text : `${para} ${text}`) : text;
      }
      prev = l;
    }
    flush();
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
