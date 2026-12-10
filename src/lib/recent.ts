// The files opened lately, newest first. Only the desktop app records any: a browser
// never learns a file's path, so it couldn't open one again.

import { samePath, uniquePaths } from './pathkey';
import { safeSet } from './storage';

export const RECENT_MAX = 8;
const KEY = 'pdfreader.recent';

const same = samePath; // Windows paths: case and slash direction don't matter

export const removeRecent = (list: string[], path: string) => list.filter((p) => !same(p, path));
export const addRecent = (list: string[], path: string) => [path, ...removeRecent(list, path)].slice(0, RECENT_MAX);

export function parseRecent(stored: string | null): string[] {
  try {
    const list = JSON.parse(stored ?? '[]');
    return Array.isArray(list) ? uniquePaths(list).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export const loadRecent = () => (typeof localStorage === 'undefined' ? [] : parseRecent(localStorage.getItem(KEY)));
export const storeRecent = (list: string[]) => void safeSet(KEY, JSON.stringify(list));
