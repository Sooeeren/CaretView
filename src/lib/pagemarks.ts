// Your own page bookmarks (Ctrl+D), separate from the document's outline. Kept in the
// app, not in the PDF, so marking a page never makes the file "changed".

const KEY = 'pdfreader.pagemarks';
const MAX_DOCS = 300;

type Store = Record<string, { pages: number[]; t: number }>;

function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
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
  const pages = read()[docKey]?.pages;
  return Array.isArray(pages) ? pages.filter((p) => Number.isInteger(p)) : [];
}

export function storeMarks(docKey: string, marks: number[]) {
  const all = read();
  if (marks.length) all[docKey] = { pages: marks, t: Date.now() };
  else delete all[docKey];
  // Keep the most recently changed documents.
  const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, MAX_DOCS);
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
}
