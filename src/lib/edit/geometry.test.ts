import { describe, expect, it } from 'vitest';
import type { AnnotSpec } from '../pdf/protocol';
import {
  resizeFromCorner,
  cleanStroke,
  distanceTo,
  eraseStrokes,
  pointInPolygon,
  simplify,
  snapAngle,
  snapToTextLine,
  specBounds,
  transformSpec,
  translateSpec,
} from './geometry';

const base: AnnotSpec = { id: 'a', page: 0, subtype: 'ink', color: [0, 0, 0], opacity: 1, contents: '', author: '' };

describe('stroke clean-up', () => {
  it('simplify drops collinear points but keeps corners', () => {
    expect(simplify([0, 0, 1, 0, 2, 0, 3, 0], 0.1)).toEqual([0, 0, 3, 0]);
    expect(simplify([0, 0, 5, 0, 5, 5], 0.1)).toEqual([0, 0, 5, 0, 5, 5]);
  });

  it('cleanStroke keeps the end points and makes a single tap drawable', () => {
    const raw = [0, 0, 1, 0.1, 2, 0.3, 3, 0.6, 4, 1, 5, 1.5, 6, 2.1];
    const s = cleanStroke(raw, 0.5);
    expect(s.slice(0, 2)).toEqual([0, 0]);
    expect(s.slice(-2)).toEqual([6, 2.1]);
    expect(cleanStroke([3, 4], 0.5)).toHaveLength(4);
  });
});

describe('eraser', () => {
  it('splits a stroke where the eraser crosses it', () => {
    const out = eraseStrokes([[0, 0, 100, 0]], [50, -5, 50, 5], 3)!;
    expect(out).toHaveLength(2);
    expect(Math.max(...out[0].filter((_, i) => i % 2 === 0))).toBeLessThan(48);
    expect(Math.min(...out[1].filter((_, i) => i % 2 === 0))).toBeGreaterThan(52);
  });

  it('returns null when nothing is touched', () => {
    expect(eraseStrokes([[0, 0, 100, 0]], [50, 20], 3)).toBeNull();
  });
});

describe('hit testing', () => {
  it('measures distance to ink strokes minus half the width', () => {
    const s = { ...base, ink: [[0, 0, 100, 0]], width: 4 };
    expect(distanceTo(s, 50, 10)).toBeCloseTo(8);
  });

  it('hits only the border of an unfilled rectangle, but anywhere in a filled one', () => {
    const r = { ...base, subtype: 'square' as const, rect: { left: 0, bottom: 0, right: 100, top: 100 }, width: 2 };
    expect(distanceTo(r, 50, 50)).toBeGreaterThan(40);
    expect(distanceTo(r, 0.5, 50)).toBeLessThan(1);
    expect(distanceTo({ ...r, fill: [1, 2, 3] }, 50, 50)).toBe(0);
  });

  it('point in polygon', () => {
    const tri = [0, 0, 10, 0, 5, 10];
    expect(pointInPolygon(5, 3, tri)).toBe(true);
    expect(pointInPolygon(9, 9, tri)).toBe(false);
  });
});

describe('moving and resizing', () => {
  it('translates every kind of geometry', () => {
    const s = { ...base, ink: [[0, 0, 10, 10]] };
    expect(translateSpec(s, 5, -5).ink).toEqual([[5, -5, 15, 5]]);
    const line = { ...base, subtype: 'line' as const, line: [0, 0, 10, 0] as [number, number, number, number] };
    expect(translateSpec(line, 1, 2).line).toEqual([1, 2, 11, 2]);
  });

  it('scales into a new box and keeps the stroke width', () => {
    const s = { ...base, subtype: 'square' as const, rect: { left: 0, bottom: 0, right: 10, top: 10 }, width: 3 };
    const t = transformSpec(s, specBounds(s), { left: 100, bottom: 100, right: 120, top: 140 });
    expect(t.rect).toEqual({ left: 100, bottom: 100, right: 120, top: 140 });
    expect(t.width).toBe(3);
  });

  it('a flipped target box keeps rects normalised', () => {
    const s = { ...base, subtype: 'square' as const, rect: { left: 0, bottom: 0, right: 10, top: 10 } };
    const t = transformSpec(s, specBounds(s), { left: 10, bottom: 0, right: 0, top: 10 });
    expect(t.rect).toEqual({ left: 0, bottom: 0, right: 10, top: 10 });
  });
});

describe('smart highlighter', () => {
  // Two words on one line: chars 10pt wide, from y=100 to y=112.
  const text = 'ab cd';
  const boxes = new Float32Array(text.length * 4);
  for (let i = 0; i < text.length; i++) boxes.set([i * 10, 100, i * 10 + 9, 112], i * 4);
  const layer = { text, boxes };

  it('snaps a wobbly swipe to the line it covers', () => {
    const r = snapToTextLine(layer, [2, 104, 20, 108, 44, 105])!;
    expect(r.path).toEqual([0, 106, 49, 106]);
    expect(r.width).toBe(12);
  });

  it('leaves tall scribbles alone', () => {
    expect(snapToTextLine(layer, [2, 80, 20, 140, 44, 90])).toBeNull();
  });
});

it('snapAngle rounds to 45 degrees', () => {
  const [x, y] = snapAngle(0, 0, 10, 1);
  expect(y).toBeCloseTo(0);
  expect(x).toBeCloseTo(Math.hypot(10, 1));
});

describe('corner resize', () => {
  const box = { left: 100, bottom: 100, right: 200, top: 150 };
  it('keeps the opposite corner fixed', () => {
    expect(resizeFromCorner(box, [200, 150], 40, 10, false)).toEqual({ left: 100, bottom: 100, right: 240, top: 160 });
    expect(resizeFromCorner(box, [100, 100], -20, -20, false)).toEqual({ left: 80, bottom: 80, right: 200, top: 150 });
  });
  it('keeps proportions', () => {
    const r = resizeFromCorner(box, [200, 150], 100, 0, true);
    expect((r.right - r.left) / (r.top - r.bottom)).toBeCloseTo(2);
    expect(r.left).toBe(100);
    expect(r.bottom).toBe(100);
  });
  it('never collapses or flips past the anchor', () => {
    const r = resizeFromCorner(box, [200, 150], -500, -500, true);
    expect(r.left).toBe(100);
    expect(r.right - r.left).toBeGreaterThanOrEqual(8);
    expect(r.top - r.bottom).toBeGreaterThanOrEqual(8);
  });

  it('treats a zero or negative eraser radius as touching nothing', () => {
    expect(eraseStrokes([[0, 0, 100, 0]], [50, 0], 0)).toBeNull();
    expect(eraseStrokes([[0, 0, 100, 0]], [50, 0], -1)).toBeNull();
    expect(eraseStrokes([[0, 0, 100, 0]], [50, 0], NaN)).toBeNull();
  });

  it('ignores an empty stroke instead of producing NaN points', () => {
    expect(eraseStrokes([[]], [50, 0], 3)).toBeNull();
  });
});
