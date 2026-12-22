// Compare file paths the way Windows does: C:/a.pdf, C:\a.pdf and c:\A.PDF are one file.
// Android's content:// links are compared exactly: there two cases are two documents.
// Only for comparing; the path that is shown or opened stays as it was given.

import { isUri } from './docnames';

export const normalisePathKey = (path: string) => (isUri(path) ? path : path.replace(/\\/g, '/').toLowerCase());

export const samePath = (a: string, b: string) => normalisePathKey(a) === normalisePathKey(b);

/** The list without empty entries and without repeats of the same file (the first one wins). */
export function uniquePaths(paths: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    if (typeof p !== 'string' || !p.trim()) continue;
    const key = normalisePathKey(p);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}
