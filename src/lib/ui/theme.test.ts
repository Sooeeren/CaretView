import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseAccent } from './theme';

// Contrast of the palette in app.css, computed with the WCAG formula, so a token edit that
// drops below the limits fails here instead of in somebody's eyes.
describe('palette contrast', () => {
  const css = readFileSync(resolve(__dirname, '../../app.css'), 'utf8');

  // The block that opens with the theme's selector line; later blocks of the same theme
  // (accents) don't match because they start with a different selector.
  function tokens(theme: string) {
    const head = theme === 'paper' ? ':root,' : `:root[data-theme='${theme}'],`;
    const start = css.indexOf(head);
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    const out: Record<string, string> = {};
    for (const [, k, v] of body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)) out[k] = v;
    return out;
  }
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  // Sepia inherits Paper's danger colour.
  const paper = tokens('paper');
  for (const theme of ['paper', 'sepia', 'ink', 'slate']) {
    const t = { ...paper, ...tokens(theme) };
    it(`${theme}: input borders reach 3:1 on the field background`, () => {
      expect(ratio(t['input-border'], t.bg)).toBeGreaterThanOrEqual(3);
    });
    it(`${theme}: danger text reaches 4.5:1 on the field background`, () => {
      expect(ratio(t.danger, t.bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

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
