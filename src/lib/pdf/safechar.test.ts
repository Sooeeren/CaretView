import { describe, expect, it } from 'vitest';
import { safeChar } from './pageobjects';

describe('safeChar', () => {
  it('passes valid code points through', () => {
    expect(safeChar(65)).toBe('A');
    expect(safeChar(0x1f600)).toBe('\u{1f600}');
  });
  it('replaces values that are not code points instead of throwing', () => {
    for (const bad of [-1, 0x110000, NaN, 1.5]) expect(safeChar(bad)).toBe('�');
  });
});
