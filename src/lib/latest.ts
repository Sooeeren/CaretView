/**
 * Run an async task one call at a time. Calls made while it's busy replace each other,
 * and the newest runs next: only the last file asked for is worth opening.
 */
export function latestOnly<T>(task: (value: T) => Promise<unknown>) {
  let busy = false;
  let waiting: { value: T } | null = null;
  return async (value: T) => {
    waiting = { value };
    if (busy) return;
    busy = true;
    try {
      while (waiting) {
        const { value: next }: { value: T } = waiting;
        waiting = null;
        await task(next);
      }
    } finally {
      busy = false;
    }
  };
}
