import { describe, expect, it } from 'vitest';
import { parseSaved } from './tools.svelte';

describe('parseSaved', () => {
  it('falls back to defaults for missing or broken storage', () => {
    for (const s of [null, 'nope', '[]', '3', 'null']) {
      const v = parseSaved(s);
      expect(v.variant).toEqual({});
      expect(v.colors).toEqual({});
      expect(v.opts).toEqual({});
      expect(v.presets.length).toBeGreaterThan(0);
    }
  });

  it('drops values of the wrong shape so later code cannot throw on them', () => {
    const v = parseSaved(
      JSON.stringify({
        variant: { highlight: 'underline', bad: 3 },
        colors: { pen: [1, 2, 3], bad: 'red', short: [1, 2], big: [0, 0, 999] },
        opts: { pen: { width: 3, opacity: 7, fill: 'yes', eraser: 'x', font: { family: 'comic', size: 9 } }, bad: 5 },
        presets: 'oops',
      }),
    );
    expect(v.variant).toEqual({ highlight: 'underline' });
    expect(v.colors).toEqual({ pen: [1, 2, 3] });
    expect(v.opts.pen).toEqual({ width: 3 });
    expect(v.opts.bad).toEqual({});
    expect(Array.isArray(v.presets)).toBe(true);
    expect(() => v.presets.map((p) => ({ ...p }))).not.toThrow();
  });

  it('keeps good presets and skips broken ones', () => {
    const v = parseSaved(JSON.stringify({ presets: [{ color: [1, 2, 3], width: 2 }, null, { color: 'x', width: 1 }] }));
    expect(v.presets).toEqual([{ color: [1, 2, 3], width: 2 }]);
  });

  it('keeps valid options', () => {
    const o = { width: 4, opacity: 0.5, fill: true, dash: false, boxed: true, eraser: 'precise', stamp: 'draft', signature: 2, font: { family: 'times', size: 14, bold: true } };
    expect(parseSaved(JSON.stringify({ opts: { pen: o } })).opts.pen).toEqual(o);
  });
});
