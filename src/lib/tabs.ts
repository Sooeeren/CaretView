// The bookkeeping behind document tabs, apart from the app so it can be tested.

import { normalisePathKey } from './pathkey';

/** The tab to show once `closing` is gone: the one to its right, else its left. */
export function neighbour<T>(list: T[], closing: T): T | null {
  const i = list.indexOf(closing);
  // Not in the list: there is no "next to it" (indexOf -1 would wrongly give the first tab).
  if (i < 0) return null;
  return list[i + 1] ?? list[i - 1] ?? null;
}

/**
 * The tab before or after the current one, wrapping around. With no tabs there is nothing
 * to move to, so `current` is returned; a `current` outside the list steps to the first
 * tab (forward) or the last (back).
 */
export function step<T>(list: T[], current: T, by: 1 | -1): T {
  if (!list.length) return current;
  const i = list.indexOf(current);
  if (i < 0) return by === 1 ? list[0] : list[list.length - 1];
  return list[(i + by + list.length) % list.length];
}

/** The tab already showing a file (Windows paths ignore case). */
export function findByPath<T extends { filePath: string | null }>(tabs: T[], path: string): T | undefined {
  const wanted = normalisePathKey(path);
  return tabs.find((t) => t.filePath !== null && normalisePathKey(t.filePath) === wanted);
}

/** Run calls one after another, so two files never ask their questions at once. */
export function serial<T>(task: (value: T) => Promise<unknown>) {
  let last: Promise<unknown> = Promise.resolve();
  return (value: T) => {
    const run = last.then(() => task(value));
    last = run.catch(() => {});
    return run;
  };
}
