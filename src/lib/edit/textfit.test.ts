import { describe, expect, it } from 'vitest';
import type { AnnotSpec } from '../pdf/protocol';
import { fitTextBox } from './textfit';

// Every character is half the font size wide, so the sums are easy to follow.
const measure = (text: string, font: { size: number }) => (text.length * font.size) / 2;

const box = (patch: Partial<AnnotSpec> = {}): AnnotSpec => ({
  id: 'a',
  page: 0,
  subtype: 'freetext',
  color: [0, 0, 0],
  opacity: 1,
  contents: 'aaaa bbbb',
  author: '',
  font: { family: 'helvetica', size: 10 },
  fill: [255, 255, 255],
  width: 1,
  rect: { left: 100, bottom: 80, right: 154, top: 100 },
  ...patch,
});

describe('fitTextBox', () => {
  it('leaves a box that already holds its text', () => {
    expect(fitTextBox(box(), box(), measure).rect).toEqual(box().rect);
  });

  it('grows downwards when a bigger font wraps onto more lines', () => {
    const next = box({ font: { family: 'helvetica', size: 20 } });
    // 50 pt of room holds one 4-letter word of 40 pt per line: two lines of 24 pt, plus padding.
    expect(fitTextBox(box(), next, measure).rect).toEqual({ left: 100, bottom: 48, right: 154, top: 100 });
  });

  it('breaks a word that is wider than the box', () => {
    const next = box({ contents: 'a'.repeat(25) }); // 125 pt in 50 pt of room: 3 lines
    expect(fitTextBox(box(), next, measure).rect!.bottom).toBe(60);
  });

  it('widens bare typed text that was on one line instead of wrapping it', () => {
    const typed = box({ fill: null, width: 0 });
    const next = { ...typed, font: { family: 'helvetica' as const, size: 20 } };
    const rect = fitTextBox(typed, next, measure).rect!;
    expect(rect.right).toBe(194); // 90 pt of text plus padding
    expect(rect.top - rect.bottom).toBe(28);
  });
});
