// Keeps a text box big enough for its text, so a bigger font or a narrower box
// doesn't cut lines off. Everything is in points.

import type { AnnotSpec, FontSpec } from '../pdf/protocol';

export type Measure = (text: string, font: FontSpec) => number;

export const LINE_HEIGHT = 1.2;
/** Space between the box edge and its text, on each side. */
export const TEXT_PAD = 2;

/** Lines the text takes in `room`, wrapping at spaces and inside over-long words. */
function lineCount(text: string, font: FontSpec, room: number, measure: Measure) {
  let count = 0;
  for (const paragraph of text.split('\n')) {
    let line = '';
    count++;
    for (const word of paragraph.split(' ')) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined, font) <= room) {
        line = joined;
        continue;
      }
      if (line) count++;
      line = '';
      for (const ch of word) {
        if (line && measure(line + ch, font) > room) {
          count++;
          line = ch;
        } else line += ch;
      }
    }
  }
  return count;
}

/** `next` with its box grown (never shrunk) to hold its text. `previous` is the box before the change. */
export function fitTextBox(previous: AnnotSpec, next: AnnotSpec, measure: Measure): AnnotSpec {
  const { rect, font } = next;
  if (!rect || !font) return next;
  let { right, bottom } = rect;
  // Typewriter text (no box) that wasn't wrapping should stay on its lines.
  const bare = !next.fill && !next.width;
  if (bare && previous.rect && previous.font) {
    const room = previous.rect.right - previous.rect.left - 2 * TEXT_PAD;
    const unwrapped = lineCount(previous.contents, previous.font, room + 1, measure) === previous.contents.split('\n').length;
    if (unwrapped) right = Math.max(right, rect.left + 2 * TEXT_PAD + Math.max(...next.contents.split('\n').map((l) => measure(l, font))));
  }
  const lines = lineCount(next.contents, font, right - rect.left - 2 * TEXT_PAD, measure);
  bottom = Math.min(bottom, rect.top - (lines * font.size * LINE_HEIGHT + 2 * TEXT_PAD));
  return { ...next, rect: { left: rect.left, top: rect.top, right, bottom } };
}

export const FONT_CSS: Record<FontSpec['family'], string> = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
};

let context: CanvasRenderingContext2D | null = null;

/** Text width as the browser's matching font would set it. */
export const measureText: Measure = (text, font) => {
  context ??= document.createElement('canvas').getContext('2d');
  context!.font = `${font.italic ? 'italic ' : ''}${font.bold ? 700 : 400} ${font.size}px ${FONT_CSS[font.family]}`;
  return context!.measureText(text).width;
};
