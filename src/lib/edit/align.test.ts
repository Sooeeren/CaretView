import { describe, expect, it } from 'vitest';
import { alignOffsets, distributeOffsets } from './align';

const r = (left: number, bottom: number, w = 10, h = 10) => ({ left, bottom, right: left + w, top: bottom + h });

describe('alignOffsets', () => {
  const rects = [r(0, 0), r(50, 20, 20, 20), r(30, 100)];
  it('lines up left and right edges', () => {
    expect(alignOffsets(rects, 'left')).toEqual([[0, 0], [-50, 0], [-30, 0]]);
    expect(alignOffsets(rects, 'right').map(([dx]) => dx)).toEqual([60, 0, 30]);
  });
  it('lines up tops, bottoms and centres', () => {
    expect(alignOffsets(rects, 'top').map(([, dy]) => dy)).toEqual([100, 70, 0]);
    expect(alignOffsets(rects, 'bottom').map(([, dy]) => dy)).toEqual([0, -20, -100]);
    expect(alignOffsets(rects, 'hcenter').map(([dx]) => dx)).toEqual([30, -25, 0]);
  });
});

describe('distributeOffsets', () => {
  it('evens the gaps and keeps the outer ones', () => {
    const out = distributeOffsets([r(0, 0), r(100, 0), r(20, 0)], 'horizontal');
    expect(out[0]).toEqual([0, 0]);
    expect(out[1]).toEqual([0, 0]);
    expect(out[2]).toEqual([30, 0]); // gaps of 40 either side of the middle one
  });
  it('needs three to do anything', () => {
    expect(distributeOffsets([r(0, 0), r(50, 0)], 'vertical')).toEqual([[0, 0], [0, 0]]);
  });
});
