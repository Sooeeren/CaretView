// Page labels: the numbers a book prints on its pages (i, ii, iii, then 1, 2, 3…), read
// from the PDF. Without labels, page numbers simply count from 1.

import type { PageSize } from './pdf/protocol';

/** What to call page `i` (zero-based). */
export const pageLabel = (pages: PageSize[], i: number) => pages[i]?.label || String(i + 1);

/** True when the document's labels differ from plain counting somewhere. */
export const hasLabels = (pages: PageSize[]) => pages.some((p, i) => p.label && p.label !== String(i + 1));

/** "iii (3 of 10)" when the label differs from the position, else "3 of 10". */
export function pagePosition(pages: PageSize[], i: number) {
  const label = pageLabel(pages, i);
  return label === String(i + 1) ? `${i + 1} of ${pages.length}` : `${label} (${i + 1} of ${pages.length})`;
}

/**
 * The page someone typed: a label first ("iv", "A-3"), else a plain page number.
 * Null if neither matches.
 */
export function findPage(pages: PageSize[], text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const byLabel = pages.findIndex((p) => p.label?.toLowerCase() === t);
  if (byLabel >= 0) return byLabel;
  const n = /^\d+$/.test(t) ? Number(t) : NaN;
  return n >= 1 && n <= pages.length ? n - 1 : null;
}
