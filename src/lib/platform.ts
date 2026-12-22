// Where the app is running. The interface is one page everywhere; these say which parts of
// it make sense here.

const inBrowser = typeof window !== 'undefined';

/** Inside the app, on any system (as opposed to a plain browser tab, `npm run dev`). */
export const isTauri = inBrowser && '__TAURI_INTERNALS__' in window;
export const isAndroid = isTauri && /\bAndroid\b/.test(navigator.userAgent);
/** The Windows, Linux or macOS app: real paths, several windows, an installer to update with. */
export const isDesktop = isTauri && !isAndroid;

/**
 * Bars, sheets and gestures made for fingers. Decided once: it is about the device, not the
 * window's width. `npm run dev` with `?touch` shows them in a browser, to work on them there.
 */
export const touchUi = isAndroid || (inBrowser && import.meta.env.DEV && new URLSearchParams(location.search).has('touch'));

/** What the settings and messages call the thing the app runs on. */
export const deviceWord = touchUi ? 'device' : 'computer';

/** Sent on window when a second finger lands: whatever the first one started is given up. */
export const TWO_FINGERS = 'caretview-two-fingers';

/** Instructions written for a mouse, in a finger's words. */
export const forTouch = (text: string) =>
  touchUi
    ? text.replace(/Double-click/g, 'Double-tap').replace(/double-click/g, 'double-tap').replace(/Click/g, 'Tap').replace(/\bclick\b/g, 'tap')
    : text;
