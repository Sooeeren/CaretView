import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanMarks, clampMarks, loadMarks, storeMarks, toggleMark } from './pagemarks';

describe('page marks', () => {
  it('toggles a page and keeps the list sorted', () => {
    let m = toggleMark([], 5);
    m = toggleMark(m, 1);
    expect(m).toEqual([1, 5]);
    expect(toggleMark(m, 5)).toEqual([1]);
  });
  it('drops pages past the end', () => {
    expect(clampMarks([0, 3, 9], 4)).toEqual([0, 3]);
  });

  describe('stored data', () => {
    const store = new Map<string, string>();
    beforeEach(() => {
      store.clear();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('cleans a list of marks: no negatives, fractions or duplicates, sorted', () => {
      expect(cleanMarks([5, 1, 1, -2, 2.5, 'x', 3])).toEqual([1, 3, 5]);
      expect(cleanMarks('nope')).toEqual([]);
    });

    it('survives damaged entries when saving and loading', () => {
      store.set('pdfreader.pagemarks', JSON.stringify({ a: null, b: { pages: [2, 2, 1], t: 'x' }, c: 7, d: { pages: [1] } }));
      expect(loadMarks('b')).toEqual([1, 2]);
      expect(loadMarks('a')).toEqual([]);
      expect(() => storeMarks('new', [4])).not.toThrow();
      expect(loadMarks('new')).toEqual([4]);
      expect(loadMarks('b')).toEqual([1, 2]);
    });
  });
});
