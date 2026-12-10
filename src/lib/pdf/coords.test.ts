import { describe, expect, it } from 'vitest';
import { displaySize, pageRectToView, pageToView, viewRectToPage, viewToPage, widenRight, type PageGeometry, type Rotation } from './coords';

// Letter page with an offset crop box, to catch mistakes that a (0,0) origin hides.
const box = { left: 10, bottom: 20, right: 622, top: 812 }; // 612 x 792
const geo = (rotation: Rotation): PageGeometry => ({ box, rotation });
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe('coords', () => {
  it('swaps display size at 90 and 270 degrees', () => {
    expect(displaySize(geo(0))).toEqual({ width: 612, height: 792 });
    expect(displaySize(geo(1))).toEqual({ width: 792, height: 612 });
    expect(displaySize(geo(2))).toEqual({ width: 612, height: 792 });
    expect(displaySize(geo(3))).toEqual({ width: 792, height: 612 });
  });

  // Where the PDF's top-left corner lands on screen for each clockwise rotation.
  it.each([
    [0, { x: 0, y: 0 }],
    [1, { x: 792, y: 0 }],
    [2, { x: 612, y: 792 }],
    [3, { x: 0, y: 612 }],
  ] as const)('maps the top-left corner at rotation %i', (r, expected) => {
    close(pageToView(geo(r), { x: box.left, y: box.top }, 1), expected);
  });

  it('applies scale', () => {
    close(pageToView(geo(0), { x: box.left + 100, y: box.top - 50 }, 2), { x: 200, y: 100 });
  });

  it.each([0, 1, 2, 3] as const)('round-trips points at rotation %i', (r) => {
    for (const p of [
      { x: 10, y: 20 },
      { x: 300.5, y: 400.25 },
      { x: 622, y: 812 },
      { x: 123, y: 700 },
    ]) {
      close(viewToPage(geo(r), pageToView(geo(r), p, 1.75), 1.75), p);
    }
  });

  it.each([0, 1, 2, 3] as const)('keeps every corner inside the displayed page at rotation %i', (r) => {
    const { width, height } = displaySize(geo(r));
    for (const p of [
      { x: box.left, y: box.bottom },
      { x: box.right, y: box.bottom },
      { x: box.left, y: box.top },
      { x: box.right, y: box.top },
    ]) {
      const v = pageToView(geo(r), p, 1);
      expect([0, width]).toContain(Math.round(v.x));
      expect([0, height]).toContain(Math.round(v.y));
    }
  });

  it.each([0, 1, 2, 3] as const)('round-trips rectangles at rotation %i', (r) => {
    const rect = { left: 100, bottom: 200, right: 250, top: 260 };
    const v = pageRectToView(geo(r), rect, 1.3);
    expect(v.width).toBeGreaterThan(0);
    expect(v.height).toBeGreaterThan(0);
    const back = viewRectToPage(geo(r), v, 1.3);
    expect(back.left).toBeCloseTo(rect.left, 9);
    expect(back.bottom).toBeCloseTo(rect.bottom, 9);
    expect(back.right).toBeCloseTo(rect.right, 9);
    expect(back.top).toBeCloseTo(rect.top, 9);
  });
});

describe('widenRight', () => {
  it('grows the box on the side shown on the right, for every rotation', () => {
    for (const rotation of [0, 1, 2, 3] as Rotation[]) {
      const g: PageGeometry = { box, rotation };
      const wide: PageGeometry = { box: widenRight(box, rotation, 100), rotation };
      // Displayed 100 pt wider, same height.
      expect(displaySize(wide).width).toBeCloseTo(displaySize(g).width + 100);
      expect(displaySize(wide).height).toBeCloseTo(displaySize(g).height);
      // A point on the old page stays where it was on screen, so the new space is on the right.
      const p = { x: 100, y: 300 };
      expect(pageToView(wide, p, 1)).toEqual(pageToView(g, p, 1));
    }
  });

  it('treats rotations outside 0-3 as whole turns, never NaN', () => {
    const odd = (r: number) => ({ box, rotation: r as Rotation });
    const p = { x: 100, y: 200 };
    close(pageToView(odd(4), p, 1.5), pageToView(geo(0), p, 1.5));
    close(pageToView(odd(-1), p, 1.5), pageToView(geo(3), p, 1.5));
    close(viewToPage(odd(5), { x: 30, y: 40 }, 2), viewToPage(geo(1), { x: 30, y: 40 }, 2));
    expect(displaySize(odd(-1))).toEqual(displaySize(geo(3)));
    expect(widenRight(box, 6 as Rotation, 5)).toEqual(widenRight(box, 2, 5));
  });

  it('gives finite numbers for a scale of zero', () => {
    const back = viewToPage(geo(0), { x: 30, y: 40 }, 0);
    expect(Number.isFinite(back.x) && Number.isFinite(back.y)).toBe(true);
    const there = pageToView(geo(0), { x: 30, y: 40 }, 0);
    expect(Number.isFinite(there.x) && Number.isFinite(there.y)).toBe(true);
  });
});
