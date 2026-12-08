import { describe, expect, it } from 'vitest';
import { parseAccent } from './theme';

describe('accent', () => {
  it('keeps a known accent', () => {
    expect(parseAccent('brick')).toBe('brick');
    expect(parseAccent('graphite')).toBe('graphite');
  });

  it('falls back to green for missing or unknown values', () => {
    expect(parseAccent(null)).toBe('green');
    expect(parseAccent('indigo')).toBe('green');
    expect(parseAccent('')).toBe('green');
  });
});
