import { describe, expect, it } from 'vitest';
import { findParagraphs, joinLines, paragraphOf, wrapWords } from './paragraphs';
import type { TextLine } from './textlines';

let nextId = 0;
/** A level line of 12 pt black Helvetica, `x`, `y` its baseline start, 6 pt per character. */
function line(text: string, x: number, y: number, over: Partial<TextLine> = {}): TextLine {
  const id = nextId++;
  const size = over.fontSize ?? 12;
  return {
    runIds: [id],
    runTexts: [text],
    text,
    bounds: { left: x, bottom: y - 0.2 * size, right: x + text.length * 6, top: y + 0.8 * size },
    baseline: { x, y },
    angle: 0,
    fontSize: size,
    font: { name: 'Helvetica', family: 'Helvetica', flags: 0, embedded: false, subset: false, bold: false, italic: false, serif: false, mono: false },
    color: [0, 0, 0],
    bold: false,
    italic: false,
    parts: [{ start: 0, end: text.length, runs: [0] }],
    ...over,
  };
}

describe('findParagraphs', () => {
  it('groups lines at a steady leading with a shared left edge, first line indented', () => {
    const lines = [line('Heading', 72, 760, { fontSize: 18 }), line('The first line is indented and', 90, 720), line('the rest share the left edge of', 72, 706), line('the paragraph.', 72, 692)];
    const [p, ...rest] = findParagraphs(lines);
    expect(rest).toHaveLength(0);
    expect(p.lines).toHaveLength(3);
    expect(p.text).toBe('The first line is indented and the rest share the left edge of the paragraph.');
    expect(p.firstLeft).toBe(90);
    expect(p.left).toBe(72);
    expect(p.leading).toBe(14);
    expect(p.right).toBe(90 + 'The first line is indented and'.length * 6);
    expect(paragraphOf([p], lines[2].runIds[0])).toBe(p);
    expect(paragraphOf([p], lines[0].runIds[0])).toBeUndefined();
  });

  it('breaks on a change of size, colour, left edge, leading, a big gap or a list item', () => {
    const base = () => [line('one two', 72, 700), line('three four', 72, 686)];
    const cases: TextLine[][] = [
      [...base(), line('bigger', 72, 672, { fontSize: 14 })],
      [...base(), line('red', 72, 672, { color: [200, 0, 0] })],
      [...base(), line('indented', 90, 672)],
      [...base(), line('looser', 72, 660)],
      [...base(), line('far below', 72, 600)],
      [...base(), line('• a bullet', 72, 672)],
    ];
    for (const lines of cases) {
      const ps = findParagraphs(lines);
      expect(ps).toHaveLength(1);
      expect(ps[0].lines).toHaveLength(2);
    }
  });

  it('steps over whitespace-only lines', () => {
    const ps = findParagraphs([line('one two', 72, 700), line(' ', 140, 700, { font: { ...line('', 0, 0).font, name: 'Other' } }), line('three four', 72, 686)]);
    expect(ps).toHaveLength(1);
    expect(ps[0].text).toBe('one two three four');
  });

  it('leaves single lines and rotated text alone', () => {
    expect(findParagraphs([line('alone', 72, 700)])).toEqual([]);
    expect(findParagraphs([line('a b', 72, 700, { angle: Math.PI / 2 }), line('c d', 72, 686, { angle: Math.PI / 2 })])).toEqual([]);
  });
});

describe('joinLines', () => {
  it('joins with spaces and mends words hyphenated at a line end', () => {
    expect(joinLines(['A para-', 'graph of text ', ' that wraps'])).toBe('A paragraph of text that wraps');
    // A dash after a number or before a capital isn't a broken word.
    expect(joinLines(['Pages 1-', '4 and Jean-', 'Luc'])).toBe('Pages 1- 4 and Jean- Luc');
  });
});

describe('wrapWords', () => {
  const w = (s: string) => s.length * 6; // 6 pt per character
  it('fills each line up to the width', () => {
    expect(wrapWords('aaa bbb ccc ddd', w, 6, 42, 42)).toEqual(['aaa bbb', 'ccc ddd']);
    expect(wrapWords('aaa bbb ccc ddd', w, 6, 41, 41)).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
  });
  it('uses the first line width for the first line only', () => {
    expect(wrapWords('aaa bbb ccc ddd eee', w, 6, 18, 66)).toEqual(['aaa', 'bbb ccc ddd', 'eee']);
  });
  it('gives an over-long word a line of its own and keeps forced breaks', () => {
    expect(wrapWords('a verylongword b', w, 6, 30, 30)).toEqual(['a', 'verylongword', 'b']);
    expect(wrapWords('one\ntwo three', w, 6, 100, 100)).toEqual(['one', 'two three']);
    expect(wrapWords('', w, 6, 100, 100)).toEqual(['']);
  });
});
