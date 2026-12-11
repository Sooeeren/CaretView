// Copy and paste of annotations (marks, ink, shapes, text boxes, notes, pictures), also
// between tabs. The copies live here, in the app, as full AnnotSpecs (pictures included):
// the system clipboard can't carry them, so copying writes a short text there instead,
// which also tells a later paste that these objects are newer than any picture copied
// before them.
import type { AnnotSpec, PdfRect } from '../pdf/protocol';
import { isMovable, specBounds, translateSpec, unionRects } from './geometry';

export interface Copied {
  specs: AnnotSpec[];
  page: number;
  /** Which document they came from, so pasting into the same one can offset the copy. */
  docKey: string;
}

/** How far each paste onto the same spot moves down and right, in points. */
export const PASTE_STEP = 12;

let held: Copied | null = null;
let pastes = 0;

export function copyObjects(c: Copied) {
  held = { ...c, specs: c.specs.map(strip) };
  pastes = 0;
}

export const copied = (): Copied | null => held;

/** What undo bookkeeping a deleted annotation carries, which a copy must not. */
function strip(s: AnnotSpec): AnnotSpec {
  const { popup: _p, replies: _r, ...rest } = s;
  return rest;
}

/** The text put on the system clipboard for copied objects. */
export function clipboardText(specs: AnnotSpec[]): string {
  const n = specs.length;
  return n === 1 ? (specs[0].contents.trim() || '1 annotation') : `${n} annotations`;
}

/**
 * Copies of `specs` for `page`, with new ids. Pasting where they came from moves them by
 * PASTE_STEP for each paste so they don't land on top; anywhere else they keep their
 * position, moved back inside `box` (the page) if they would stick out. Text markup is
 * tied to the words under it, so it never moves.
 */
export function placeCopies(specs: AnnotSpec[], page: number, box: PdfRect, nth: number, samePlace: boolean, newId: () => string = () => crypto.randomUUID()): AnnotSpec[] {
  const movable = specs.filter(isMovable);
  let dx = samePlace ? PASTE_STEP * nth : 0;
  let dy = samePlace ? -PASTE_STEP * nth : 0;
  if (movable.length) {
    // Move the group as one, so copies keep their layout, then keep it on the page.
    const b = unionRects(movable.map(specBounds));
    dx += Math.max(0, box.left - (b.left + dx)) - Math.max(0, b.right + dx - box.right);
    dy += Math.max(0, box.bottom - (b.bottom + dy)) - Math.max(0, b.top + dy - box.top);
  }
  return specs.map((s) => {
    const moved = isMovable(s) && (dx || dy) ? translateSpec(s, dx, dy) : s;
    return { ...moved, id: newId(), page };
  });
}

/** Copies for a paste into `docKey`'s `page`, counting successive pastes. */
export function nextPaste(docKey: string, page: number, box: PdfRect): AnnotSpec[] | null {
  if (!held) return null;
  const same = held.docKey === docKey && held.page === page;
  pastes = same ? pastes + 1 : pastes;
  return placeCopies(held.specs, page, box, pastes, same);
}
