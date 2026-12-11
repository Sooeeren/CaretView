// Align and distribute several selected annotations. Works on their bounds in PDF page space
// (y up) and returns how far each one moves; the caller turns that into setAnnot edits.
import type { PdfRect } from '../pdf/protocol';

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export type Axis = 'horizontal' | 'vertical';

/** Offsets [dx, dy] that line every rect up with the group's edge or centre. */
export function alignOffsets(rects: PdfRect[], mode: AlignMode): [number, number][] {
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.min(...rects.map((r) => r.bottom));
  const top = Math.max(...rects.map((r) => r.top));
  return rects.map((r) => {
    switch (mode) {
      case 'left':
        return [left - r.left, 0];
      case 'right':
        return [right - r.right, 0];
      case 'hcenter':
        return [(left + right) / 2 - (r.left + r.right) / 2, 0];
      case 'top':
        return [0, top - r.top];
      case 'bottom':
        return [0, bottom - r.bottom];
      default:
        return [0, (bottom + top) / 2 - (r.bottom + r.top) / 2];
    }
  });
}

/**
 * Offsets that space the rects evenly between the two outermost ones (which stay put): equal
 * gaps, in their current order along the axis. Fewer than three: nothing moves.
 */
export function distributeOffsets(rects: PdfRect[], axis: Axis): [number, number][] {
  const out: [number, number][] = rects.map(() => [0, 0]);
  if (rects.length < 3) return out;
  const lo = (r: PdfRect) => (axis === 'horizontal' ? r.left : r.bottom);
  const size = (r: PdfRect) => (axis === 'horizontal' ? r.right - r.left : r.top - r.bottom);
  const order = rects.map((_, i) => i).sort((a, b) => lo(rects[a]) - lo(rects[b]));
  const first = rects[order[0]];
  const last = rects[order[order.length - 1]];
  const span = lo(last) + size(last) - lo(first);
  const total = order.reduce((n, i) => n + size(rects[i]), 0);
  const gap = (span - total) / (order.length - 1);
  let pos = lo(first);
  for (const i of order) {
    const d = pos - lo(rects[i]);
    out[i] = axis === 'horizontal' ? [d, 0] : [0, d];
    pos += size(rects[i]) + gap;
  }
  return out;
}
