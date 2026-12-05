import { describe, expect, it } from 'vitest';
import { parseRange } from './pagerange';

describe('parseRange', () => {
  it('reads single pages, ranges and open ends', () => {
    expect(parseRange('1-3, 8', 10)).toEqual([0, 1, 2, 7]);
    expect(parseRange('9-', 10)).toEqual([8, 9]);
    expect(parseRange('-2', 10)).toEqual([0, 1]);
    expect(parseRange(' 4 ; 2 ', 10)).toEqual([3, 1]);
  });

  it('keeps the typed order, without repeats, and allows backwards ranges', () => {
    expect(parseRange('3-1, 2, 5', 5)).toEqual([2, 1, 0, 4]);
  });

  it('explains mistakes', () => {
    expect(() => parseRange('', 5)).toThrow(/Enter the pages/);
    expect(() => parseRange('abc', 5)).toThrow(/isn't a page/);
    expect(() => parseRange('4-7', 5)).toThrow(/outside the document, which has 5 pages/);
    expect(() => parseRange('0', 5)).toThrow(/outside/);
  });
});
