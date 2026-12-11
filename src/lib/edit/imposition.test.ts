import { describe, expect, it } from 'vitest';
import { bookletOrder, layoutGrid } from './imposition';

describe('bookletOrder', () => {
  it('orders 8 pages for a folded booklet', () => {
    expect(bookletOrder(8)).toEqual([7, 0, 1, 6, 5, 2, 3, 4]);
  });
  it('pads with blanks to a multiple of four', () => {
    expect(bookletOrder(5)).toEqual([-1, 0, 1, -1, -1, 2, 3, 4]);
    expect(bookletOrder(1)).toEqual([-1, 0, -1, -1]);
  });
  it('uses every page exactly once', () => {
    const o = bookletOrder(13).filter((i) => i >= 0);
    expect([...o].sort((a, b) => a - b)).toEqual([...Array(13).keys()]);
  });
});

describe('layoutGrid', () => {
  it('lays two and booklet side by side on a landscape sheet', () => {
    expect(layoutGrid('two')).toEqual({ cols: 2, rows: 1, landscape: true });
    expect(layoutGrid('booklet').landscape).toBe(true);
    expect(layoutGrid('four')).toEqual({ cols: 2, rows: 2, landscape: false });
  });
});
