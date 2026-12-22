// Android's Back button. MainActivity asks the page first; false means there was nothing to
// close, and the app goes to the background.

declare global {
  interface Window {
    __caretviewBack?: () => boolean;
  }
}

/** Close the topmost dialog the way Escape would, so each keeps its own rules for that. */
export function closeTopDialog(): boolean {
  const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  // The top layer is in opening order, the document isn't; but a dialog opened from another
  // makes that one inert, so the one that holds the focus is on top.
  const top = open.find((d) => d.contains(document.activeElement)) ?? open.at(-1);
  if (!top) return false;
  if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
  return true;
}

/** `steps` are tried in order; the first that closes something wins. */
export function onBack(steps: (() => boolean)[]): () => void {
  window.__caretviewBack = () => closeTopDialog() || steps.some((s) => s());
  return () => delete window.__caretviewBack;
}
