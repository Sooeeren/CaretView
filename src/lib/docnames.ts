// What the app knows about Android documents. There a document is a content:// link, which
// says nothing readable, so the name Android gave with it is kept beside it. Real paths need
// none of this: their name is their last part.

import { safeSet } from './storage';

export interface DocInfo {
  uri: string;
  name: string;
  /** Saving over it is allowed. */
  writable: boolean;
  /** It can still be opened after the app was closed. */
  lasting: boolean;
}

const KEY = 'pdfreader.docnames';
const MAX = 100;

export const isUri = (path: string) => path.startsWith('content://');

/** This run's answers; whether a document may be written can change, so only names are stored. */
const known = new Map<string, DocInfo>();

export function parseNames(stored: string | null): [string, string][] {
  try {
    const list = JSON.parse(stored ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string').slice(0, MAX);
  } catch {
    return [];
  }
}

const stored = () => parseNames(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));

export function rememberDoc(d: DocInfo) {
  known.set(d.uri, d);
  if (!d.lasting) return;
  safeSet(KEY, JSON.stringify([[d.uri, d.name], ...stored().filter(([uri]) => uri !== d.uri)].slice(0, MAX)));
}

export const docInfo = (path: string) => known.get(path);

/** The file's name, for showing. */
export function nameOf(path: string): string {
  if (!isUri(path)) return path.split(/[\\/]/).pop()!;
  const name = known.get(path)?.name ?? stored().find(([uri]) => uri === path)?.[1];
  if (name) return name;
  try {
    return decodeURIComponent(path).split(/[/:]/).pop() || 'Document.pdf';
  } catch {
    return 'Document.pdf';
  }
}

/** The folder a file is in, or '' where Android doesn't say. */
export const folderOf = (path: string) => (isUri(path) ? '' : path.slice(0, -nameOf(path).length - 1));

/** Whether the file can be opened again after a restart, so Recent and the session may list it. */
export const isLasting = (path: string) => !isUri(path) || (known.get(path)?.lasting ?? true);

/** Whether Save may write over it. */
export const isWritable = (path: string) => !isUri(path) || (known.get(path)?.writable ?? true);
