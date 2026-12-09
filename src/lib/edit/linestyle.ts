// Pure helpers for restyling a text line (Edit Text tool's style panel).

/** Sizes the stepper allows, in points on the page. Below 4 pt text can't be read or picked. */
export const SIZE_MIN = 4;
export const SIZE_MAX = 200;

const clamp = (n: number) => Math.min(SIZE_MAX, Math.max(SIZE_MIN, n));

/** A size as the panel shows it: real sizes are like 11.04 pt, and nobody wants to read that. */
export const roundSize = (pt: number) => Math.round(pt * 2) / 2;

/** One step up or down from the shown size; null when a limit leaves nothing to change. */
export function stepSize(pt: number, dir: 1 | -1): number | null {
  const shown = roundSize(pt);
  const next = clamp(shown + dir);
  return next === shown ? null : next;
}

/** A size typed into the field; null if it isn't a number or wouldn't change what's shown. */
export function sizeInput(text: string, pt: number): number | null {
  const n = Number.parseFloat(text);
  if (!Number.isFinite(n)) return null;
  const next = clamp(roundSize(n));
  return next === roundSize(pt) ? null : next;
}

/**
 * Where a setLineText puts the new text object: the worker takes the line's objects out and
 * inserts the new one where the first run was, so it's that index less the removed objects
 * that sat before it.
 */
export function editedIndex(runIds: number[]): number {
  const first = runIds[0];
  return first - runIds.filter((id) => id < first).length;
}

/**
 * Picks the undo merge key for style changes. Each change replaces the line's objects, so
 * runIds can't be the key: instead a change continues the chain when it targets the very
 * object the previous change produced. Another line, another page or a refusal starts anew.
 */
export class StyleChain {
  private seq = 0;
  private last: { page: number; index: number } | null = null;

  keyFor(page: number, runIds: number[]): string {
    const l = this.last;
    if (!l || l.page !== page || runIds.length !== 1 || runIds[0] !== l.index) this.seq++;
    this.last = null;
    return `line-style:${this.seq}`;
  }

  /** The change landed as object `index` (null: refused or nothing to follow). */
  landed(page: number, index: number | null) {
    this.last = index === null ? null : { page, index };
  }
}
