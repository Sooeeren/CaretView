// Conversions between PDF user space and on-screen page coordinates.
//
// PDF user space: points (1/72 in), origin at the crop box's bottom-left, y grows up,
// before the page's /Rotate is applied.
// View space: CSS pixels, origin at the top-left of the page as displayed (after
// rotation), y grows down.
//
// All conversion maths lives here; rotated pages are the classic source of bugs.

export type Rotation = 0 | 1 | 2 | 3; // quarter turns clockwise, as in /Rotate = 90 * r

export interface PageGeometry {
  /** Crop box in user space. */
  box: { left: number; bottom: number; right: number; top: number };
  rotation: Rotation;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Any whole number of quarter turns (also negative or above 3) as 0-3; junk counts as 0. */
export function normRotation(r: number): Rotation {
  return (Number.isFinite(r) ? ((Math.round(r) % 4) + 4) % 4 : 0) as Rotation;
}

export function boxSize(g: PageGeometry) {
  return { width: g.box.right - g.box.left, height: g.box.top - g.box.bottom };
}

/** Size of the page as displayed, in points (width and height swap at 90°/270°). */
export function displaySize(g: PageGeometry) {
  const { width, height } = boxSize(g);
  return normRotation(g.rotation) % 2 === 0 ? { width, height } : { width: height, height: width };
}

/** PDF user space -> view space. `scale` is CSS px per point. */
export function pageToView(g: PageGeometry, p: Point, scale: number): Point {
  const { width: w, height: h } = boxSize(g);
  // Unrotated, y-down.
  const a = p.x - g.box.left;
  const b = h - (p.y - g.box.bottom);
  let x: number, y: number;
  switch (normRotation(g.rotation)) {
    case 0: [x, y] = [a, b]; break;
    case 1: [x, y] = [h - b, a]; break;
    case 2: [x, y] = [w - a, h - b]; break;
    case 3: [x, y] = [b, w - a]; break;
  }
  return { x: x * scale, y: y * scale };
}

/** View space -> PDF user space. Exact inverse of pageToView. */
export function viewToPage(g: PageGeometry, p: Point, scale: number): Point {
  const { width: w, height: h } = boxSize(g);
  // No usable scale (0, negative, NaN) means no usable position: map to the page's view
  // origin rather than spreading NaN or Infinity into layout code.
  const ok = scale > 0 && Number.isFinite(scale);
  const x = ok ? p.x / scale : 0;
  const y = ok ? p.y / scale : 0;
  let a: number, b: number;
  switch (normRotation(g.rotation)) {
    case 0: [a, b] = [x, y]; break;
    case 1: [a, b] = [y, h - x]; break;
    case 2: [a, b] = [w - x, h - y]; break;
    case 3: [a, b] = [w - y, x]; break;
  }
  return { x: a + g.box.left, y: h - b + g.box.bottom };
}

/** A user-space rectangle (any two corners) -> normalized view rectangle. */
export function pageRectToView(g: PageGeometry, r: { left: number; bottom: number; right: number; top: number }, scale: number): Rect {
  const p1 = pageToView(g, { x: r.left, y: r.bottom }, scale);
  const p2 = pageToView(g, { x: r.right, y: r.top }, scale);
  return normalize(p1, p2);
}

/** A view rectangle -> user-space rectangle with left < right and bottom < top. */
export function viewRectToPage(g: PageGeometry, r: Rect, scale: number) {
  const p1 = viewToPage(g, { x: r.x, y: r.y }, scale);
  const p2 = viewToPage(g, { x: r.x + r.width, y: r.y + r.height }, scale);
  return {
    left: Math.min(p1.x, p2.x),
    bottom: Math.min(p1.y, p2.y),
    right: Math.max(p1.x, p2.x),
    top: Math.max(p1.y, p2.y),
  };
}

function normalize(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/**
 * A page box made `by` points wider on the side that shows as the right edge, whatever
 * the page's rotation (for adding a note margin). User-space coordinates of existing
 * content don't change; only the box grows.
 */
export function widenRight(box: { left: number; bottom: number; right: number; top: number }, rotation: Rotation, by: number) {
  // With /Rotate 90 the page turns clockwise: user-space top shows on the right, and so on.
  switch (normRotation(rotation)) {
    case 0:
      return { ...box, right: box.right + by };
    case 1:
      return { ...box, top: box.top + by };
    case 2:
      return { ...box, left: box.left - by };
    case 3:
      return { ...box, bottom: box.bottom - by };
  }
}
