import { describe, expect, it } from 'vitest';
import { editedIndex, pendingApplies, roundSize, sizeInput, stepSize, StyleChain, SIZE_MAX, SIZE_MIN } from './linestyle';

describe('roundSize', () => {
  it('rounds to the nearest half point', () => {
    expect(roundSize(11.04)).toBe(11);
    expect(roundSize(11.3)).toBe(11.5);
    expect(roundSize(11.76)).toBe(12);
  });
});

describe('stepSize', () => {
  it('returns null for a size that is not a number', () => {
    expect(stepSize(NaN, 1)).toBeNull();
    expect(stepSize(Infinity, -1)).toBeNull();
  });
  it('steps one point from the shown size', () => {
    expect(stepSize(11.04, 1)).toBe(12);
    expect(stepSize(11.3, -1)).toBe(10.5);
  });
  it('clamps to the limits', () => {
    expect(stepSize(4.4, -1)).toBe(SIZE_MIN);
    expect(stepSize(199.6, 1)).toBe(SIZE_MAX);
  });
  it('returns null when a limit leaves nothing to change', () => {
    expect(stepSize(SIZE_MIN, -1)).toBeNull();
    expect(stepSize(SIZE_MAX, 1)).toBeNull();
  });
});

describe('sizeInput', () => {
  it('reads a typed size, rounded and clamped', () => {
    expect(sizeInput('13.3', 12)).toBe(13.5);
    expect(sizeInput('13,3', 12)).toBe(13.5);
    expect(sizeInput('1', 12)).toBe(SIZE_MIN);
    expect(sizeInput('900', 12)).toBe(SIZE_MAX);
  });
  it('returns null for nonsense or no change', () => {
    expect(sizeInput('abc', 12)).toBeNull();
    expect(sizeInput('', 12)).toBeNull();
    expect(sizeInput('12.1', 12)).toBeNull();
  });
});

describe('editedIndex', () => {
  it("is the first run's index less the removed objects before it", () => {
    expect(editedIndex([5])).toBe(5);
    expect(editedIndex([5, 6, 7])).toBe(5);
    // Runs in reading order need not be in content order.
    expect(editedIndex([7, 3, 9])).toBe(6);
  });
});

describe('pendingApplies', () => {
  // A style asked for while line [4, 5] was being committed; it landed as object 4.
  const base = { pendingFor: [4, 5], committed: [4, 5], ok: true, index: 4 };
  it("applies to the committed line's successor", () => {
    expect(pendingApplies({ ...base, selected: [4] })).toBe(true);
    // The successor may have merged with a neighbour.
    expect(pendingApplies({ ...base, selected: [3, 4] })).toBe(true);
  });
  it('is dropped when another line was picked meanwhile', () => {
    expect(pendingApplies({ ...base, selected: [7] })).toBe(false);
    expect(pendingApplies({ ...base, selected: null })).toBe(false);
  });
  it('is dropped when it was meant for another line than the one committed', () => {
    expect(pendingApplies({ ...base, pendingFor: [7], selected: [4] })).toBe(false);
    // An object edit (nothing committed on a line) never carries a style over.
    expect(pendingApplies({ ...base, committed: null, selected: [4] })).toBe(false);
  });
  it('after a refusal applies only to the same, unchanged line', () => {
    const refused = { ...base, ok: false, index: null };
    expect(pendingApplies({ ...refused, selected: [4, 5] })).toBe(true);
    expect(pendingApplies({ ...refused, selected: [7] })).toBe(false);
  });
  it('is dropped when the line was deleted', () => {
    expect(pendingApplies({ ...base, index: null, selected: [4] })).toBe(false);
  });
});

describe('StyleChain', () => {
  it('keeps one key while the same line is restyled again', () => {
    const c = new StyleChain();
    const k1 = c.keyFor(0, [4, 5]);
    c.landed(0, 4);
    // The restyled line is now one object at index 4.
    expect(c.keyFor(0, [4])).toBe(k1);
    c.landed(0, 4);
    expect(c.keyFor(0, [4])).toBe(k1);
  });
  it('starts a new key for another line or page', () => {
    const c = new StyleChain();
    const k1 = c.keyFor(0, [4]);
    c.landed(0, 4);
    const k2 = c.keyFor(0, [7]);
    expect(k2).not.toBe(k1);
    c.landed(0, 7);
    expect(c.keyFor(1, [7])).not.toBe(k2);
  });
  it('starts a new key after a refused change', () => {
    const c = new StyleChain();
    const k1 = c.keyFor(0, [4]);
    c.landed(0, null);
    expect(c.keyFor(0, [4])).not.toBe(k1);
  });
});
