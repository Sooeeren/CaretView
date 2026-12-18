import { describe, expect, it } from 'vitest';
import { assembleText, caretAt, charUnder, dragReachesText, findAll, lineAt, lineRects, quadsFromRects, rectsFromQuads, textBetween, wordAt, type TextLayer } from './text';

// Two lines of 10pt monospace-ish text: "Hello world" at y 700-710, "Second" at y 680-690,
// separated by a generated \r\n with zero-size boxes, like PDFium produces.
function layer(): TextLayer {
  const lines = [
    { s: 'Hello world', y: 700 },
    { s: 'Second', y: 680 },
  ];
  let text = '';
  const boxes: number[] = [];
  lines.forEach((l, li) => {
    if (li) {
      text += '\r\n';
      boxes.push(0, 0, 0, 0, 0, 0, 0, 0);
    }
    [...l.s].forEach((ch, i) => {
      text += ch;
      boxes.push(100 + i * 6, l.y, 106 + i * 6, l.y + 10);
    });
  });
  return { text, boxes: new Float32Array(boxes) };
}

describe('text layer', () => {
  const t = layer();

  it('puts the caret before or after the nearest char', () => {
    expect(caretAt(t, 101, 705)).toBe(0); // left half of "H"
    expect(caretAt(t, 105, 705)).toBe(1); // right half of "H"
    expect(caretAt(t, 400, 705)).toBe(11); // far right of line 1 -> end of "world"
    expect(caretAt(t, 101, 684)).toBe(13); // start of "Second"
  });

  it('prefers the same line over a closer char vertically', () => {
    expect(caretAt(t, 300, 702)).toBe(11);
  });

  it('finds the char under a point only when there is one', () => {
    expect(charUnder(t, 103, 705)).toBe(0);
    expect(charUnder(t, 103, 695)).toBe(-1);
  });

  it('merges a selection into one rect per line', () => {
    const rects = lineRects(t, 6, 16); // "world\r\nSec"
    expect(rects).toHaveLength(2);
    expect(rects[0]).toEqual({ left: 136, bottom: 700, right: 166, top: 710 });
    expect(rects[1]).toEqual({ left: 100, bottom: 680, right: 118, top: 690 });
  });

  it('finds word and line boundaries', () => {
    expect(wordAt(t, 2)).toEqual([0, 5]);
    expect(wordAt(t, 5)).toEqual([5, 6]); // the space
    expect(lineAt(t, 14)).toEqual([13, 19]);
  });

  it('normalizes generated line breaks when copying', () => {
    expect(textBetween(t, 6, 16)).toBe('world\nSec');
  });

  it('round-trips quads and rects', () => {
    const rects = [{ left: 1, bottom: 2, right: 3, top: 4 }];
    expect(quadsFromRects(rects)).toEqual([1, 4, 3, 4, 1, 2, 3, 2]);
    expect(rectsFromQuads(quadsFromRects(rects))).toEqual(rects);
  });
});

describe('code blocks', () => {
  // Monospace lines as Chrome prints a <pre>: 4.9 pt columns from x 66.8, 12 pt apart.
  // PDFium keeps one space of an indent, at column 0, and the code starts columns later.
  const W = 4.9;
  const X = 66.8;
  function code(lines: { col: number; s: string; spaceAt0?: boolean; boxless?: number[] }[]): TextLayer {
    let text = '';
    const boxes: number[] = [];
    lines.forEach((l, li) => {
      const top = 704 - li * 12;
      if (li) {
        text += '\r\n';
        boxes.push(0, 0, 0, 0, 0, 0, 0, 0);
      }
      if (l.spaceAt0) {
        text += ' ';
        boxes.push(X, top - 11.8, X + W, top);
      }
      [...l.s].forEach((ch, i) => {
        text += ch;
        const x = X + (l.col + i) * W;
        if (l.boxless?.includes(i)) boxes.push(0, 0, 0, 0);
        else boxes.push(x, top - 11.8, x + W, top);
      });
    });
    return { text, boxes: new Float32Array(boxes) };
  }

  it('keeps the caret on the pointer line past the end of a short line', () => {
    // "    }" under a long line: right of the brace, the long line above is nearer
    // vertically than the brace is horizontally.
    const t = code([
      { col: 8, s: 'console.log(msg);', spaceAt0: true },
      { col: 4, s: '}', spaceAt0: true },
    ]);
    const brace = t.text.indexOf('}');
    expect(caretAt(t, 180, 704 - 12 - 2)).toBe(brace + 1);
  });

  it('copies indentation in columns, not as one space', () => {
    const t = code([
      { col: 0, s: 'function greet(name) {' },
      { col: 4, s: '// Say hello', spaceAt0: true },
      { col: 8, s: 'more', spaceAt0: true },
      { col: 0, s: '}' },
    ]);
    expect(textBetween(t, 0, t.text.length)).toBe('function greet(name) {\n    // Say hello\n        more\n}');
  });

  it('sees italic code (leaning boxes) and a lone brace as monospace too', () => {
    // Rows from Chrome's print of a <pre>: an italic comment indented 4 columns, then "    }"
    // under a monospace line. Italic boxes start a little off the column grid.
    const rows: [string, number, number][] = [
      ['x', 66.8, 71.7],
      ['=', 71.7, 76.6],
      ['1', 76.6, 81.5],
      ['\r', 0, 0],
      ['\n', 0, 0],
      [' ', 66.8, 71.7],
      ['/', 86.4, 91.6],
      ['/', 91.3, 96.6],
      [' ', 96.4, 101.4],
      ['S', 101.4, 106.3],
      ['a', 106.3, 111.2],
      ['y', 110.8, 116.2],
      ['\r', 0, 0],
      ['\n', 0, 0],
      [' ', 66.8, 71.7],
      ['}', 86.4, 91.3],
    ];
    let line = 0;
    const boxes = rows.flatMap(([ch, l, r]) => {
      if (ch === '\n') line++;
      return r ? [l, 692 - line * 12, r, 704 - line * 12] : [0, 0, 0, 0];
    });
    const t: TextLayer = { text: rows.map((r) => r[0]).join(''), boxes: new Float32Array(boxes) };
    expect(textBetween(t, 0, t.text.length)).toBe('x=1\n    // Say\n    }');
  });

  it('turns a made-up space between monospace chars into the columns it covers', () => {
    // "x" at column 0, "= 1" from column 4, joined by a space PDFium generated (no box).
    const t = code([{ col: 0, s: 'x   = 1', boxless: [1] }]);
    const gen: TextLayer = { text: 'x = 1', boxes: new Float32Array([...t.boxes.slice(0, 8), ...t.boxes.slice(16)]) };
    expect(textBetween(gen, 0, gen.text.length)).toBe('x   = 1');
  });

  it('keeps single spaces in proportional text, however wide the gap', () => {
    // Justified prose: letters of different widths, a stretched word gap after "is".
    const t: TextLayer = {
      text: 'This is wide',
      boxes: new Float32Array(
        [
          [0, 7],
          [7, 13],
          [13, 16],
          [16, 21],
          [21, 24],
          [24, 27],
          [27, 32],
          [32, 35],
          [45, 54],
          [54, 57],
          [57, 63],
          [63, 69],
        ].flatMap(([l, r]) => [l, 700, r, 710]),
      ),
    };
    expect(textBetween(t, 0, t.text.length)).toBe('This is wide');
  });
});

describe('findAll', () => {
  const t = 'Cat scatter, cat. CATalog cat';
  it('finds every match, ignoring case unless asked', () => {
    expect(findAll(t, 'cat', { caseSensitive: false, wholeWord: false })).toEqual([0, 5, 13, 18, 26]);
    expect(findAll(t, 'cat', { caseSensitive: true, wholeWord: false })).toEqual([5, 13, 26]);
  });
  it('keeps only whole words when asked', () => {
    expect(findAll(t, 'cat', { caseSensitive: false, wholeWord: true })).toEqual([0, 13, 26]);
    expect(findAll('naïvecat été', 'été', { caseSensitive: false, wholeWord: true })).toEqual([9]);
  });
  it('stops at the limit and finds nothing for an empty query', () => {
    expect(findAll(t, 'cat', { caseSensitive: false, wholeWord: false }, 2)).toEqual([0, 5]);
    expect(findAll(t, '', { caseSensitive: false, wholeWord: false })).toEqual([]);
  });
});

describe('findAll case folding', () => {
  const ci = { caseSensitive: false, wholeWord: false };
  it('keeps offsets aligned when a letter changes length in lower case', () => {
    // 'İ'.toLowerCase() is two units long, which used to shift every later offset.
    const text = 'İİ cat';
    expect(findAll(text, 'cat', ci)).toEqual([text.indexOf('cat')]);
    expect(findAll(text, 'CAT', ci)).toEqual([3]);
  });
  it('still folds ordinary case', () => {
    expect(findAll('Straße STRASSE Ünder', 'ünder', ci)).toEqual([15]);
  });
});

describe('assembleText', () => {
  it('keeps characters beyond U+FFFF and keeps boxes aligned with string indices', () => {
    const cps = [0x61, 0x1f600, 0x62, 0x110000];
    const t = assembleText(
      cps.length,
      (i) => cps[i],
      (i) => [10 * i, 20, 10 * i + 8, 10], // PDFium order: left, top, right, bottom
    );
    expect(t.text).toBe('a\u{1F600}b�');
    expect(t.text.length).toBe(5);
    expect(t.boxes.length).toBe(t.text.length * 4);
    // 'b' is string index 3 and still has the box PDFium gave char 2.
    expect([...t.boxes.slice(12, 16)]).toEqual([20, 10, 28, 20]);
    // The emoji's low surrogate has a zero-size box, so hit testing ignores it.
    expect([...t.boxes.slice(8, 12)]).toEqual([0, 0, 0, 0]);
    expect(charUnder(t, 25, 15)).toBe(3);
  });
  it('puts the caret after the whole surrogate pair', () => {
    const t = assembleText(2, (i) => [0x1f600, 0x62][i], (i) => [10 * i, 20, 10 * i + 8, 10]);
    expect(caretAt(t, 7, 15)).toBe(2);
  });
  it('gives no boxes when none are wanted', () => {
    expect(assembleText(1, () => 0x61, null).boxes.length).toBe(0);
  });
});

describe('dragReachesText', () => {
  // Two lines of text 100 pt apart, with a picture between them (nothing at y 300-380).
  const line = (y: number, s: string) => ({ s, boxes: [...s].flatMap((_, i) => [72 + i * 6, y, 78 + i * 6, y + 10]) });
  const a = line(400, 'above');
  const b = line(280, 'below');
  const t: TextLayer = { text: a.s + b.s, boxes: new Float32Array([...a.boxes, ...b.boxes]) };

  it('is false for a drag inside the picture, which snaps to the line above', () => {
    expect(dragReachesText(t, 0, 5, 340, 342)).toBe(false);
  });

  it('is true for a drag along a line of text', () => {
    expect(dragReachesText(t, 0, 5, 405, 405)).toBe(true);
  });

  it('is true for a drag from the picture up into the text', () => {
    expect(dragReachesText(t, 2, 5, 340, 403)).toBe(true);
  });

  it('is true for a drag from the margin down past both lines', () => {
    expect(dragReachesText(t, 0, 10, 420, 270)).toBe(true);
  });
});
