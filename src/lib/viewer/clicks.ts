// Double and triple clicks, counted by hand: `pointerdown` always reports `detail` 0,
// and cancelling it (as the page overlay does) also suppresses `mousedown`.

const GAP_MS = 500;
const SLOP_PX = 6;

type Press = { timeStamp: number; clientX: number; clientY: number };

/** Returns a function that says which press in a quick run this one is (1, 2, 3…). */
export function clickCounter() {
  let last: Press | null = null;
  let n = 0;
  return (e: Press) => {
    const again = last && e.timeStamp - last.timeStamp < GAP_MS && Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) <= SLOP_PX;
    n = again ? n + 1 : 1;
    last = { timeStamp: e.timeStamp, clientX: e.clientX, clientY: e.clientY };
    return n;
  };
}
