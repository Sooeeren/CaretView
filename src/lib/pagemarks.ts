// Your own page bookmarks (Ctrl+D), separate from the document's outline. Kept in the
// app, not in the PDF, so marking a page never makes the file "changed".

import { safeSet } from './storage';

const KEY = 'pdfreader.pagemarks';
const MAX_DOCS = 300;

type Store = Record<string, { pages: number[]; t: number }>;

/** Sorted, de-duplicated page numbers; anything that is not a page index is dropped. */
export function cleanMarks(pages: unknown): number[] {
  if (!Array.isArray(pages)) return [];
  const ok = pages.filter((p): p is number => Number.isInteger(p) && p >= 0);
  return [...new Set(ok)].sort((a, b) => a - b);
}

/** Only well-formed entries survive: a damaged one must not break sorting or saving. */
function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Store = {};
    for (const [key, e] of Object.entries(v as Record<string, unknown>)) {
      const entry = e as { pages?: unknown; t?: unknown } | null;
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.pages)) continue;
      out[key] = { pages: cleanMarks(entry.pages), t: typeof entry.t === 'number' && Number.isFinite(entry.t) ? entry.t : 0 };
    }
    return out;
  } catch {
    return {};
  }
}

/** Add the page if it isn't marked, remove it if it is; the list stays sorted. */
export function toggleMark(marks: number[], page: number): number[] {
  return marks.includes(page) ? marks.filter((p) => p !== page) : [...marks, page].sort((a, b) => a - b);
}

/** Drop marks on pages that no longer exist. */
export const clampMarks = (marks: number[], count: number) => marks.filter((p) => p >= 0 && p < count);

export function loadMarks(docKey: string): number[] {
  if (typeof localStorage === 'undefined') return [];
  return read()[docKey]?.pages ?? [];
}

export function storeMarks(docKey: string, marks: number[]) {
  const all = read();
  if (marks.length) all[docKey] = { pages: marks, t: Date.now() };
  else delete all[docKey];
  // Keep the most recently changed documents.
  const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, MAX_DOCS);
  safeSet(KEY, JSON.stringify(Object.fromEntries(keep)));
}
