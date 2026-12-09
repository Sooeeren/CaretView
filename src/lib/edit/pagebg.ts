// The paper colour behind a line of text, so the inline editor can cover the old text
// with something that looks like the page. Pure: the caller reads the pixels.
import type { RGB } from '../pdf/protocol';

/** The parts of ImageData this needs (a real ImageData fits; tests build plain objects). */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const WHITE: RGB = [255, 255, 255];

/**
 * The most common colour on the border of `rect` (bitmap pixels). Only the border is read
 * because the inside is mostly glyphs. Each channel is quantised to 8 levels before counting,
 * so anti-aliased shades of one paper colour land in one bucket; the result is that bucket's
 * mean, which stays close to the real colour. White if the rect misses the bitmap.
 */
export function sampleBackground(bitmap: Pixels, rect: { x: number; y: number; width: number; height: number }): RGB {
  const { width: w, height: h, data } = bitmap;
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(w, Math.ceil(rect.x + rect.width)) - 1;
  const y1 = Math.min(h, Math.ceil(rect.y + rect.height)) - 1;
  if (x1 < x0 || y1 < y0) return WHITE;

  // Per bucket: count and channel sums. 512 buckets (8 levels cubed).
  const count = new Uint32Array(512);
  const sums = new Float64Array(512 * 3);
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (data[i + 3] === 0) return; // not painted yet: says nothing about the paper
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    count[k]++;
    sums[k * 3] += r;
    sums[k * 3 + 1] += g;
    sums[k * 3 + 2] += b;
  };
  for (let x = x0; x <= x1; x++) {
    add(x, y0);
    if (y1 !== y0) add(x, y1);
  }
  for (let y = y0 + 1; y < y1; y++) {
    add(x0, y);
    if (x1 !== x0) add(x1, y);
  }

  let best = -1;
  for (let k = 0; k < 512; k++) if (count[k] && (best < 0 || count[k] > count[best])) best = k;
  if (best < 0) return WHITE;
  const n = count[best];
  return [Math.round(sums[best * 3] / n), Math.round(sums[best * 3 + 1] / n), Math.round(sums[best * 3 + 2] / n)];
}
