import { describe, expect, it } from 'vitest';
import { clampMarks, toggleMark } from './pagemarks';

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
});
