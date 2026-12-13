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
