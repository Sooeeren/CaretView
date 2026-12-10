// Pure helpers for restyling a text line (Edit Text tool's style panel).

/** Sizes the stepper allows, in points on the page. Below 4 pt text can't be read or picked. */
export const SIZE_MIN = 4;
export const SIZE_MAX = 200;

const clamp = (n: number) => Math.min(SIZE_MAX, Math.max(SIZE_MIN, n));

/** A size as the panel shows it: real sizes are like 11.04 pt, and nobody wants to read that. */
export const roundSize = (pt: number) => Math.round(pt * 2) / 2;

/** One step up or down from the shown size; null when a limit leaves nothing to change. */
export function stepSize(pt: number, dir: 1 | -1): number | null {
  // clamp(NaN) is NaN and NaN === NaN is false, which would read as "a change".
  if (!Number.isFinite(pt)) return null;
  const shown = roundSize(pt);
  const next = clamp(shown + dir);
  return next === shown ? null : next;
}

/** A size typed into the field; null if it isn't a number or wouldn't change what's shown. */
export function sizeInput(text: string, pt: number): number | null {
  // Many locales type a decimal comma ("12,5"); parseFloat would stop at it and read 12.
  const n = Number.parseFloat(text.trim().replace(',', '.'));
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
 * Whether a style change that waited for an edit to settle still applies to the line selected
 * afterwards. It was asked for on `pendingFor` (runIds as the panel showed them); it only
 * carries over when that is the line the edit `committed`, and what's selected now is that
 * line's successor: the line holding the new object `index`, or after a refusal (`ok` false)
 * the unchanged line itself. Anything else (another line picked meanwhile, an object edit,
 * a deleted line) drops it, so a style never lands on a line nobody chose it for.
 */
export function pendingApplies(p: {
  pendingFor: number[];
  committed: number[] | null;
  ok: boolean;
  index: number | null;
  selected: number[] | null;
}): boolean {
  const { pendingFor, committed, ok, index, selected } = p;
  if (!committed || !selected || pendingFor[0] !== committed[0]) return false;
  if (!ok) return selected[0] === committed[0];
  return index !== null && selected.includes(index);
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
