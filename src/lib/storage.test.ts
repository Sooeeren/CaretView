import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeSet } from './storage';
import { storeRecent } from './recent';
import { storeSession } from './session';
import { storeMarks } from './pagemarks';

describe('safeSet', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('saves, and reports success', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    expect(safeSet('k', 'v')).toBe(true);
    expect(setItem).toHaveBeenCalledWith('k', 'v');
  });

  it('returns false instead of throwing when storage refuses', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    expect(safeSet('k', 'v')).toBe(false);
    expect(() => storeRecent(['a'])).not.toThrow();
    expect(() => storeSession({ paths: ['a'], active: null })).not.toThrow();
    expect(() => storeMarks('d', [1])).not.toThrow();
  });
});
