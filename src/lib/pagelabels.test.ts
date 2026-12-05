import { describe, expect, it } from 'vitest';
import { findPage, hasLabels, pageLabel, pagePosition } from './pagelabels';

const size = { width: 612, height: 792 };
const book = [
  { ...size, label: 'i' },
  { ...size, label: 'ii' },
  { ...size, label: '1' },
  { ...size, label: '2' },
];
const plain = [size, size, size];

describe('page labels', () => {
  it('names pages by label, or by position without one', () => {
    expect(pageLabel(book, 1)).toBe('ii');
    expect(pageLabel(plain, 1)).toBe('2');
    expect(hasLabels(book)).toBe(true);
    expect(hasLabels(plain)).toBe(false);
  });

  it('shows the position next to a label that differs from it', () => {
    expect(pagePosition(book, 0)).toBe('i (1 of 4)');
    expect(pagePosition(plain, 2)).toBe('3 of 3');
  });

  it('finds a typed label before a typed number', () => {
    expect(findPage(book, 'II')).toBe(1);
    expect(findPage(book, '1')).toBe(2); // the page labelled 1, not the first page
    expect(findPage(book, '4')).toBe(3);
    expect(findPage(plain, '3')).toBe(2);
    expect(findPage(plain, '9')).toBeNull();
    expect(findPage(plain, 'x')).toBeNull();
  });
});
