import { describe, expect, it } from 'vitest';
import { sampleBackground, type Pixels } from './pagebg';

/** A width x height bitmap filled with one colour (Vitest runs in Node, so no real ImageData). */
function bitmap(width: number, height: number, rgb: [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...rgb, 255], i * 4);
  return { width, height, data };
}

function paint(b: Pixels, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) b.data.set([...rgb, 255], (y * b.width + x) * 4);
}

describe('sampleBackground', () => {
  it('white page returns white', () => {
    expect(sampleBackground(bitmap(40, 20, [255, 255, 255]), { x: 5, y: 5, width: 20, height: 8 })).toEqual([255, 255, 255]);
  });

  it('tinted band returns the tint', () => {
    // A light yellow band across a white page, with the rect inside the band.
    const b = bitmap(60, 40, [255, 255, 255]);
    paint(b, 0, 10, 60, 30, [250, 240, 190]);
    expect(sampleBackground(b, { x: 10, y: 12, width: 30, height: 14 })).toEqual([250, 240, 190]);
  });

  it('text pixels inside the rect are ignored', () => {
    // Black "glyphs" fill most of the rect's inside and even touch its border in places.
    const b = bitmap(60, 40, [255, 255, 255]);
    paint(b, 11, 11, 39, 29, [0, 0, 0]);
    paint(b, 20, 10, 22, 30, [0, 0, 0]);
    expect(sampleBackground(b, { x: 10, y: 10, width: 30, height: 20 })).toEqual([255, 255, 255]);
  });

  it('absorbs anti-aliasing noise by averaging the winning bucket', () => {
    const b = bitmap(30, 30, [250, 250, 250]);
    paint(b, 0, 0, 30, 1, [254, 254, 254]);
    const [r, g, bl] = sampleBackground(b, { x: 0, y: 0, width: 30, height: 30 });
    expect(r).toBeGreaterThan(249);
    expect(r).toBeLessThan(255);
    expect(g).toBe(r);
    expect(bl).toBe(r);
  });

  it('clamps a rect that runs off the bitmap and falls back to white when nothing is left', () => {
    const b = bitmap(10, 10, [200, 0, 0]);
    expect(sampleBackground(b, { x: -5, y: -5, width: 30, height: 30 })).toEqual([200, 0, 0]);
    expect(sampleBackground(b, { x: 50, y: 50, width: 5, height: 5 })).toEqual([255, 255, 255]);
  });
});
