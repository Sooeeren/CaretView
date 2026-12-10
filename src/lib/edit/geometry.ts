// Pure geometry for the drawing and editing tools, in PDF user space: smoothing pen
// strokes, hit testing, erasing, and moving or resizing annotation descriptions.
// Kept free of DOM and PDFium so it can be unit-tested.

import type { AnnotSpec, PdfRect } from '../pdf/protocol';
import type { TextLayer } from '../pdf/text';

/** Flat [x, y, x, y, …] point list. */
export type Path = number[];

// ---- strokes ------------------------------------------------------------------------------

/** Ramer–Douglas–Peucker: drop points that lie within `eps` of the simplified line. */
export function simplify(path: Path, eps: number): Path {
  const n = path.length / 2;
  if (n <= 2) return path.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let bestD = eps;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(path[i * 2], path[i * 2 + 1], path[a * 2], path[a * 2 + 1], path[b * 2], path[b * 2 + 1]);
      if (d > bestD) (best = i), (bestD = d);
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out: Path = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(path[i * 2], path[i * 2 + 1]);
  return out;
}

/** Chaikin corner cutting, keeping the end points, so stored strokes look smooth. */
export function smooth(path: Path, iterations = 2): Path {
  let p = path;
  for (let k = 0; k < iterations && p.length >= 6; k++) {
    const out: Path = [p[0], p[1]];
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [x0, y0, x1, y1] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
      out.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1, 0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
    }
    out.push(p[p.length - 2], p[p.length - 1]);
    p = out;
  }
  return p;
}

/** Turn raw pointer samples into a compact, smooth stroke. */
export function cleanStroke(raw: Path, tolerance: number): Path {
  if (raw.length <= 4) return raw.length === 2 ? [raw[0], raw[1], raw[0] + 0.01, raw[1]] : raw.slice();
  return simplify(smooth(simplify(raw, tolerance / 2), 2), tolerance / 4);
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distToPath(path: Path, x: number, y: number, closed = false) {
  if (path.length === 2) return Math.hypot(x - path[0], y - path[1]);
  let best = Infinity;
  const n = path.length;
  for (let i = 0; i + 3 < n; i += 2) best = Math.min(best, distToSegment(x, y, path[i], path[i + 1], path[i + 2], path[i + 3]));
  if (closed && n >= 6) best = Math.min(best, distToSegment(x, y, path[n - 2], path[n - 1], path[0], path[1]));
  return best;
}

export function pointInPolygon(x: number, y: number, poly: Path) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [poly[i], poly[i + 1], poly[j], poly[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Precise eraser: remove the parts of strokes within `radius` of any eraser point.
 * Returns null when nothing was touched, otherwise the surviving pieces.
 */
export function eraseStrokes(strokes: Path[], eraser: Path, radius: number): Path[] | null {
  // A zero (or negative, or NaN) radius erases nothing, and would make densify's step 0.
  if (!(radius > 0)) return null;
  let touched = false;
  const out: Path[] = [];
  for (const s of strokes) {
    if (s.length < 2) continue;
    // Densify so long segments can be cut in the middle.
    const dense = densify(s, radius / 2);
    let piece: Path = [];
    for (let i = 0; i < dense.length; i += 2) {
      const hit = distToPath(eraser, dense[i], dense[i + 1]) <= radius;
      if (hit) {
        touched = true;
        if (piece.length >= 4) out.push(piece);
        piece = [];
      } else piece.push(dense[i], dense[i + 1]);
    }
    if (piece.length >= 4) out.push(piece);
  }
  if (!touched) return null;
  return out.map((p) => simplify(p, 0.15));
}

function densify(path: Path, step: number): Path {
  const out: Path = [path[0], path[1]];
  for (let i = 2; i < path.length; i += 2) {
    const [ax, ay, bx, by] = [path[i - 2], path[i - 1], path[i], path[i + 1]];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
  }
  return out;
}

/**
 * Smart highlighter: a quick, roughly horizontal swipe over one line of text becomes
 * a straight stroke that exactly covers that line's characters. Returns the stroke and
 * the width it should have, or null to keep the stroke as drawn.
 */
export function snapToTextLine(t: TextLayer, stroke: Path): { path: Path; width: number } | null {
  const ys = stroke.filter((_, i) => i % 2 === 1);
  const xs = stroke.filter((_, i) => i % 2 === 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  if (maxX - minX < 6) return null;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(...ys) - Math.min(...ys);
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  let hits = 0;
  for (let i = 0; i < t.text.length; i++) {
    const [l, b, r, tp] = [t.boxes[i * 4], t.boxes[i * 4 + 1], t.boxes[i * 4 + 2], t.boxes[i * 4 + 3]];
    if (r - l < 0.01 || /\s/.test(t.text[i])) continue;
    // Count a character once the swipe covers 40% of it: people stop short of the end.
    const overlap = Math.min(r, maxX) - Math.max(l, minX);
    if (overlap < (r - l) * 0.4 || midY < b - 1 || midY > tp + 1) continue;
    hits++;
    left = Math.min(left, l);
    right = Math.max(right, r);
    bottom = Math.min(bottom, b);
    top = Math.max(top, tp);
  }
  if (hits < 2 || span > (top - bottom) * 1.6) return null;
  const y = (bottom + top) / 2;
  return { path: [left, y, right, y], width: top - bottom };
}

// ---- annotation geometry --------------------------------------------------------------------

export function boundsOf(path: Path, pad = 0): PdfRect {
  let l = Infinity;
  let b = Infinity;
  let r = -Infinity;
  let t = -Infinity;
  for (let i = 0; i < path.length; i += 2) {
    l = Math.min(l, path[i]);
    r = Math.max(r, path[i]);
    b = Math.min(b, path[i + 1]);
    t = Math.max(t, path[i + 1]);
  }
  return { left: l - pad, bottom: b - pad, right: r + pad, top: t + pad };
}

export function unionRects(rects: PdfRect[]): PdfRect {
  return {
    left: Math.min(...rects.map((r) => r.left)),
    bottom: Math.min(...rects.map((r) => r.bottom)),
    right: Math.max(...rects.map((r) => r.right)),
    top: Math.max(...rects.map((r) => r.top)),
  };
}

/** The visible extent of an annotation description (geometry, not stroke width). */
export function specBounds(s: AnnotSpec): PdfRect {
  if (s.ink?.length) return boundsOf(s.ink.flat());
  if (s.line) return boundsOf(s.line);
  if (s.vertices?.length) return boundsOf(s.vertices);
  if (s.quads?.length) return boundsOf(s.quads);
  return s.rect ?? { left: 0, bottom: 0, right: 0, top: 0 };
}

/** Types that can be moved and resized on the page (not text markup). */
export function isMovable(s: AnnotSpec | undefined): boolean {
  return !!s && !['highlight', 'underline', 'strikeout', 'squiggly'].includes(s.subtype);
}

/** Types whose size is fixed (a note is an icon). */
export const fixedSize = (s: AnnotSpec) => s.subtype === 'text';

/**
 * Map an annotation from one box to another: points are scaled linearly, so this
 * covers moving (same size) and resizing. Stroke widths and font sizes are kept.
 */
export function transformSpec(s: AnnotSpec, from: PdfRect, to: PdfRect): AnnotSpec {
  const sx = from.right - from.left > 1e-6 ? (to.right - to.left) / (from.right - from.left) : 1;
  const sy = from.top - from.bottom > 1e-6 ? (to.top - to.bottom) / (from.top - from.bottom) : 1;
  const mx = (x: number) => to.left + (x - from.left) * sx;
  const my = (y: number) => to.bottom + (y - from.bottom) * sy;
  const mapPath = (p: Path) => p.map((v, i) => (i % 2 === 0 ? mx(v) : my(v)));
  const out: AnnotSpec = { ...s };
  if (s.rect) {
    const a = { x: mx(s.rect.left), y: my(s.rect.bottom) };
    const b = { x: mx(s.rect.right), y: my(s.rect.top) };
    out.rect = { left: Math.min(a.x, b.x), bottom: Math.min(a.y, b.y), right: Math.max(a.x, b.x), top: Math.max(a.y, b.y) };
  }
  if (s.ink) out.ink = s.ink.map(mapPath);
  if (s.line) out.line = mapPath(s.line) as [number, number, number, number];
  if (s.vertices) out.vertices = mapPath(s.vertices);
  if (s.quads) out.quads = mapPath(s.quads);
  return out;
}

/**
 * Drag one corner of `from` by (dx, dy) while the opposite corner stays put. The box
 * can shrink to `min` points but never flips over its anchor, and with `keepRatio` it
 * keeps its proportions. `grab` is the corner being held, in page space.
 */
export function resizeFromCorner(from: PdfRect, grab: [number, number], dx: number, dy: number, keepRatio: boolean, min = 8): PdfRect {
  const w = from.right - from.left;
  const h = from.top - from.bottom;
  const ox = grab[0] === from.left ? from.right : from.left;
  const oy = grab[1] === from.top ? from.bottom : from.top;
  const sx = grab[0] === from.left ? -1 : 1; // which side of the anchor the grabbed corner is on
  const sy = grab[1] === from.top ? 1 : -1;
  let nw = Math.max(0, sx * (grab[0] + dx - ox));
  let nh = Math.max(0, sy * (grab[1] + dy - oy));
  if (keepRatio && w > 1e-6 && h > 1e-6) {
    const k = Math.max(nw / w, nh / h, min / Math.min(w, h));
    nw = w * k;
    nh = h * k;
  } else {
    nw = Math.max(nw, min);
    nh = Math.max(nh, min);
  }
  const nx = ox + sx * nw;
  const ny = oy + sy * nh;
  return { left: Math.min(ox, nx), right: Math.max(ox, nx), bottom: Math.min(oy, ny), top: Math.max(oy, ny) };
}

export function translateSpec(s: AnnotSpec, dx: number, dy: number): AnnotSpec {
  const b = specBounds(s);
  return transformSpec(s, b, { left: b.left + dx, bottom: b.bottom + dy, right: b.right + dx, top: b.top + dy });
}

/** How close (in points) a page point is to an annotation's visible marks; 0 = inside a filled area. */
export function distanceTo(s: AnnotSpec, x: number, y: number): number {
  const w = (s.width ?? 1) / 2;
  if (s.ink) return Math.min(...s.ink.map((p) => distToPath(p, x, y))) - w;
  if (s.line) return distToPath(s.line, x, y) - w;
  if (s.vertices) {
    if (s.subtype === 'polygon' && s.fill && pointInPolygon(x, y, s.vertices)) return 0;
    return distToPath(s.vertices, x, y, s.subtype === 'polygon') - w;
  }
  const r = s.rect ?? specBounds(s);
  const inside = x >= r.left && x <= r.right && y >= r.bottom && y <= r.top;
  if ((s.subtype === 'square' || s.subtype === 'circle') && !s.fill) {
    if (s.subtype === 'circle') {
      const rx = (r.right - r.left) / 2;
      const ry = (r.top - r.bottom) / 2;
      const nx = (x - (r.left + rx)) / rx;
      const ny = (y - (r.bottom + ry)) / ry;
      return Math.abs(Math.hypot(nx, ny) - 1) * Math.min(rx, ry) - w;
    }
    const edge = [r.left, r.bottom, r.right, r.bottom, r.right, r.top, r.left, r.top];
    return distToPath(edge, x, y, true) - w;
  }
  if (inside) return 0;
  const dx = Math.max(r.left - x, 0, x - r.right);
  const dy = Math.max(r.bottom - y, 0, y - r.top);
  return Math.hypot(dx, dy);
}

/** Points of a cloud-free regular shape, for live previews of polygons and arrows. */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): Path {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const s = 0.45;
  return [x2 - size * Math.cos(a - s), y2 - size * Math.sin(a - s), x2, y2, x2 - size * Math.cos(a + s), y2 - size * Math.sin(a + s)];
}

/** Snap the end of a line to 45° steps (Shift while drawing). */
export function snapAngle(x0: number, y0: number, x1: number, y1: number): [number, number] {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const a = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 4)) * (Math.PI / 4);
  return [x0 + len * Math.cos(a), y0 + len * Math.sin(a)];
}
