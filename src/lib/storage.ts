// localStorage can refuse a write (storage full, blocked by policy, private mode). Losing a
// remembered preference is better than an exception in the middle of an action, so every
// write goes through here.

/** Save a value; returns false (instead of throwing) when the browser refuses. */
export function safeSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
