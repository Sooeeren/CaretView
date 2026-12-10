import { describe, expect, it } from 'vitest';
import { findByPath, neighbour, serial, step } from './tabs';

describe('tabs', () => {
  const list = ['a', 'b', 'c'];

  it('picks the tab to the right after a close, else the one to the left', () => {
    expect(neighbour(list, 'a')).toBe('b');
    expect(neighbour(list, 'c')).toBe('b');
    expect(neighbour(['a'], 'a')).toBeNull();
  });

  it('steps round in both directions', () => {
    expect(step(list, 'c', 1)).toBe('a');
    expect(step(list, 'a', -1)).toBe('c');
  });

  it('finds an open file whatever the case of its path', () => {
    const tabs = [{ filePath: null }, { filePath: 'C:\Docs\A.pdf' }];
    expect(findByPath(tabs, 'c:\docs\a.PDF')).toBe(tabs[1]);
    expect(findByPath(tabs, 'c:\docs\b.pdf')).toBeUndefined();
  });

  it('runs queued calls one after another, even after a failure', async () => {
    const seen: string[] = [];
    const run = serial(async (v: string) => {
      seen.push(`start ${v}`);
      await Promise.resolve();
      seen.push(`end ${v}`);
      if (v === 'a') throw new Error('no');
    });
    const first = run('a').catch(() => {});
    await run('b');
    await first;
    expect(seen).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('has no neighbour for a tab that is not in the list', () => {
    expect(neighbour(list, 'z')).toBeNull();
    expect(neighbour([], 'a')).toBeNull();
  });

  it('steps safely with an empty list or a current tab that is gone', () => {
    expect(step([], 'x', 1)).toBe('x');
    expect(step(list, 'z', 1)).toBe('a');
    expect(step(list, 'z', -1)).toBe('c');
  });

  it('finds an open file whatever its slash direction', () => {
    const tabs = [{ filePath: 'C:\\Docs\\A.pdf' }];
    expect(findByPath(tabs, 'c:/docs/a.pdf')).toBe(tabs[0]);
  });
});
