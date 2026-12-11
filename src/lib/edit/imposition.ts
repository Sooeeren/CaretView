// Page order for printing several pages per sheet. Pure; the worker lays the pages out
// (FPDF_ImportNPagesToOne) in the order given here, -1 standing for a blank page.

/**
 * Saddle-stitched booklet order for two pages per sheet side, printed double-sided and folded
 * in the middle. The page count is padded to a multiple of four with blanks at the end. For
 * 8 pages: 8 1 | 2 7 | 6 3 | 4 5 — each pair is one side of a sheet, left then right.
 */
export function bookletOrder(count: number): number[] {
  const n = Math.ceil(Math.max(count, 1) / 4) * 4;
  const at = (i: number) => (i < count ? i : -1);
  const out: number[] = [];
  for (let s = 0; s < n / 4; s++) {
    out.push(at(n - 1 - 2 * s), at(2 * s)); // front
    out.push(at(2 * s + 1), at(n - 2 - 2 * s)); // back
  }
  return out;
}

export type Layout = 'two' | 'four' | 'booklet';

/** Columns and rows per sheet, and whether the sheet lies landscape. */
export function layoutGrid(layout: Layout): { cols: number; rows: number; landscape: boolean } {
  if (layout === 'four') return { cols: 2, rows: 2, landscape: false };
  return { cols: 2, rows: 1, landscape: true };
}

export const PAPER = {
  a4: { width: 595.28, height: 841.89, label: 'A4' },
  letter: { width: 612, height: 792, label: 'Letter' },
} as const;

/**
 * Sheet size for converting the whole document to one paper size (a 1 × 1 "imposition"): the
 * paper turned to match most of the pages, so a landscape slide deck stays landscape. Pages
 * of the other orientation are scaled down to fit, centred.
 */
export function resizeSheet(pages: { width: number; height: number }[], paper: keyof typeof PAPER): [number, number] {
  const { width, height } = PAPER[paper];
  const wide = pages.filter((p) => p.width > p.height).length;
  return wide * 2 > pages.length ? [height, width] : [width, height];
}
