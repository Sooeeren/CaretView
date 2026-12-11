import { describe, expect, it } from 'vitest';
import { clipboardText, copyObjects, nextPaste, placeCopies, PASTE_STEP } from './clipboard';
import type { AnnotSpec } from '../pdf/protocol';

const page = { left: 0, bottom: 0, right: 612, top: 792 };
const box = (id: string, left: number, bottom: number, w = 100, h = 50): AnnotSpec => ({
  id,
  page: 0,
  subtype: 'square',
  color: [255, 0, 0],
  opacity: 1,
  contents: '',
  author: 'me',
  rect: { left, bottom, right: left + w, top: bottom + h },
});
let n = 0;
const ids = () => `new${++n}`;

describe('placeCopies', () => {
  it('gives every copy a new id and the target page', () => {
    const out = placeCopies([box('a', 100, 100)], 3, page, 1, false, ids);
    expect(out[0].id).not.toBe('a');
    expect(out[0].page).toBe(3);
    expect(out[0].rect).toEqual(box('a', 100, 100).rect);
  });

  it('offsets copies pasted where they came from, more for each paste', () => {
    const [one] = placeCopies([box('a', 100, 100)], 0, page, 1, true, ids);
    const [two] = placeCopies([box('a', 100, 100)], 0, page, 2, true, ids);
    expect(one.rect!.left).toBe(100 + PASTE_STEP);
    expect(one.rect!.bottom).toBe(100 - PASTE_STEP);
    expect(two.rect!.left).toBe(100 + 2 * PASTE_STEP);
  });

  it('keeps a group together and on the page', () => {
    const out = placeCopies([box('a', 550, 10), box('b', 400, 20)], 0, page, 1, true, ids);
    const right = Math.max(...out.map((s) => s.rect!.right));
    const bottom = Math.min(...out.map((s) => s.rect!.bottom));
    expect(right).toBeLessThanOrEqual(612);
    expect(bottom).toBeGreaterThanOrEqual(0);
    // Same distance apart as before.
    expect(out[0].rect!.left - out[1].rect!.left).toBe(150);
  });

  it('never moves text markup', () => {
    const hl: AnnotSpec = { ...box('h', 0, 0), subtype: 'highlight', rect: undefined, quads: [10, 20, 50, 20, 10, 10, 50, 10] };
    const [out] = placeCopies([hl], 0, page, 1, true, ids);
    expect(out.quads).toEqual(hl.quads);
  });
});

describe('copy then paste', () => {
  it('counts pastes into the same page and drops undo bookkeeping', () => {
    copyObjects({ specs: [{ ...box('a', 100, 100), popup: page, replies: [] }], page: 0, docKey: 'doc1' });
    const first = nextPaste('doc1', 0, page)!;
    const second = nextPaste('doc1', 0, page)!;
    expect(first[0].rect!.left).toBe(100 + PASTE_STEP);
    expect(second[0].rect!.left).toBe(100 + 2 * PASTE_STEP);
    expect(first[0].popup).toBeUndefined();
    expect(first[0].replies).toBeUndefined();
    // Another tab: same place.
    expect(nextPaste('doc2', 0, page)![0].rect!.left).toBe(100);
  });

  it('describes the copy for the system clipboard', () => {
    expect(clipboardText([{ ...box('a', 0, 0), contents: 'Hi' }])).toBe('Hi');
    expect(clipboardText([box('a', 0, 0), box('b', 0, 0)])).toBe('2 annotations');
  });
});
