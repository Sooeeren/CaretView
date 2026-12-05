import { describe, expect, it } from 'vitest';
import { BitmapCache } from './cache';

// 10×10 px = 400 bytes each. Only the size and close() matter to the cache.
const fake = () => {
  const b = { width: 10, height: 10, closed: false, close: () => (b.closed = true) };
  return b;
};
const bitmap = (b: ReturnType<typeof fake>) => b as unknown as ImageBitmap;

describe('BitmapCache', () => {
  it('evicts the least recently used past its budget, but keeps the newest', () => {
    const c = new BitmapCache(800);
    const [a, b, d] = [fake(), fake(), fake()];
    c.set(1, bitmap(a), 1);
    c.set(2, bitmap(b), 1);
    c.touch(1);
    c.set(3, bitmap(d), 1);
    expect(c.peek(2)).toBeUndefined();
    expect(b.closed).toBe(true);
    expect(c.peek(1)).toBeDefined();
    expect(c.usedBytes).toBe(800);

    const tiny = new BitmapCache(100);
    tiny.set(1, bitmap(fake()), 1);
    expect(tiny.peek(1)).toBeDefined();
  });

  it('frees memory at once when the budget shrinks', () => {
    const c = new BitmapCache(2000);
    const all = [fake(), fake(), fake()];
    all.forEach((b, i) => c.set(i, bitmap(b), 1));
    c.setLimit(400);
    expect(c.usedBytes).toBe(400);
    expect(all.map((b) => b.closed)).toEqual([true, true, false]);
    c.setLimit(0);
    expect(c.usedBytes).toBe(0);
  });
});
