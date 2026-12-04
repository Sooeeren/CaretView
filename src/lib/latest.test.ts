import { describe, expect, it } from 'vitest';
import { latestOnly } from './latest';

describe('latestOnly', () => {
  it('runs one at a time and keeps only the newest of those waiting', async () => {
    const seen: string[] = [];
    let release!: () => void;
    const run = latestOnly(async (v: string) => {
      seen.push(v);
      if (v === 'a') await new Promise<void>((r) => (release = r));
    });
    const done = run('a');
    run('b');
    run('c');
    expect(seen).toEqual(['a']);
    release();
    await done;
    expect(seen).toEqual(['a', 'c']);
  });

  it('carries on after a failure', async () => {
    const seen: number[] = [];
    const run = latestOnly(async (v: number) => {
      seen.push(v);
      if (v === 1) throw new Error('no');
    });
    await run(1).catch(() => {});
    await run(2);
    expect(seen).toEqual([1, 2]);
  });
});
