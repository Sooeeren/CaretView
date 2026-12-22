// Android: the documents with unsaved changes, so the next start can bring them back. Android
// ends an app in the background without asking, so unlike on a computer this is ordinary, and
// it includes documents another app lent us, which can't be opened again by their link.

import { safeSet } from './storage';

export interface Unsaved {
  name: string;
  /** Null when the document can't be opened again: then only the recovery copy is left. */
  path: string | null;
  key: string;
}

const KEY = 'pdfreader.unsaved';

export function parseUnsaved(stored: string | null): Unsaved[] {
  try {
    const list = JSON.parse(stored ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter(
      (u): u is Unsaved => typeof u?.name === 'string' && typeof u.key === 'string' && (u.path === null || typeof u.path === 'string'),
    );
  } catch {
    return [];
  }
}

export const loadUnsaved = () => parseUnsaved(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export const storeUnsaved = (list: Unsaved[]) => void safeSet(KEY, JSON.stringify(list));
