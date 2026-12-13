// Text pages are read for the words in their pictures: words Tesseract reads on the page's own
// text must be left out, or search would find them twice.
import { describe, expect, it } from 'vitest';
import { layoutWords, onExistingText, textRectsInView, type TessPage } from './layout';
import type { PageGeometry } from '../pdf/coords';

const A4: PageGeometry = { box: { left: 0, bottom: 0, right: 595, top: 842 }, rotation: 0 };

/** Char boxes as PageData sends them: [left, bottom, right, top] per char. */
const boxes = (...b: number[][]) => new Float32Array(b.flat());

describe('textRectsInView', () => {
  it('turns char boxes into picture pixels, top-left origin', () => {
    const [r] = textRectsInView(boxes([100, 800, 110, 812]), A4, 2);
    expect(r).toEqual({ x: 200, y: 60, width: 20, height: 24 });
  });

  it('skips generated characters, which have no size', () => {
    expect(textRectsInView(boxes([100, 800, 110, 812], [0, 0, 0, 0], [5, 5, 5, 5]), A4, 1)).toHaveLength(1);
  });

  it('follows /Rotate', () => {
    const turned: PageGeometry = { ...A4, rotation: 1 };
    const [r] = textRectsInView(boxes([0, 0, 10, 20]), turned, 1);
    // A quarter turn clockwise puts the user-space origin at the top left of the view.
    expect(r).toEqual({ x: 0, y: 0, width: 20, height: 10 });
  });
});

describe('onExistingText', () => {
  const word = { x0: 100, y0: 100, x1: 200, y1: 120 };

  it('is false on a page without text', () => {
    expect(onExistingText(word, [])).toBe(false);
  });

  it('is true when the word lies on the page’s text', () => {
    // Five letters side by side, covering the whole word.
    const letters = Array.from({ length: 5 }, (_, i) => ({ x: 100 + i * 20, y: 98, width: 20, height: 24 }));
    expect(onExistingText(word, letters)).toBe(true);
  });

  it('is false for a word next to text, such as a label beside a caption', () => {
    expect(onExistingText(word, [{ x: 205, y: 100, width: 50, height: 20 }])).toBe(false);
    expect(onExistingText(word, [{ x: 100, y: 125, width: 100, height: 20 }])).toBe(false);
  });

  it('ignores a sliver of overlap from a neighbouring line', () => {
    expect(onExistingText(word, [{ x: 100, y: 118, width: 100, height: 20 }])).toBe(false);
  });
});

describe('layoutWords with existing text', () => {
  const page: TessPage = {
    blocks: [
      {
        paragraphs: [
          {
            lines: [
              {
                bbox: { x0: 100, y0: 100, x1: 400, y1: 120 },
                words: [
                  { text: 'Glucose', confidence: 95, bbox: { x0: 100, y0: 100, x1: 200, y1: 120 } },
                  { text: 'Einfachzucker', confidence: 95, bbox: { x0: 250, y0: 100, x1: 400, y1: 120 } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  it('keeps only the words off the page’s text', () => {
    const text = [{ x: 98, y: 98, width: 104, height: 24 }];
    expect(layoutWords(page, A4, 1, text).map((w) => w.text)).toEqual(['Einfachzucker']);
    expect(layoutWords(page, A4, 1).map((w) => w.text)).toEqual(['Glucose', 'Einfachzucker']);
  });
});
