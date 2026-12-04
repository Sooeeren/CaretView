// The bookkeeping behind document tabs, apart from the app so it can be tested.

/** The tab to show once `closing` is gone: the one to its right, else its left. */
export function neighbour<T>(list: T[], closing: T): T | null {
  const i = list.indexOf(closing);
  return list[i + 1] ?? list[i - 1] ?? null;
}

/** The tab before or after the current one, wrapping around. */
export function step<T>(list: T[], current: T, by: 1 | -1): T {
  return list[(list.indexOf(current) + by + list.length) % list.length];
}

/** The tab already showing a file (Windows paths ignore case). */
export function findByPath<T extends { filePath: string | null }>(tabs: T[], path: string): T | undefined {
  const wanted = path.toLowerCase();
  return tabs.find((t) => t.filePath?.toLowerCase() === wanted);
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
