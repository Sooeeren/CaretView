// The tabs open when the app last closed, to reopen them next time (desktop app only:
// a browser never learns a file's path). Written whenever the tabs change, not only
// on close, so a crash doesn't lose them.

import { samePath, uniquePaths } from './pathkey';
import { safeSet } from './storage';

export interface Session {
  paths: string[];
  /** The tab that was in front. */
  active: string | null;
}

const KEY = 'pdfreader.session';

export function parseSession(stored: string | null): Session {
  try {
    const v = JSON.parse(stored ?? 'null');
    const paths = Array.isArray(v?.paths) ? uniquePaths(v.paths) : [];
    const active = typeof v?.active === 'string' ? (paths.find((p) => samePath(p, v.active)) ?? null) : null;
    return { paths, active };
  } catch {
    return { paths: [], active: null };
  }
}

export const loadSession = () => parseSession(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export const storeSession = (s: Session) => void safeSet(KEY, JSON.stringify(s));
