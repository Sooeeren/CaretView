import { describe, expect, it } from 'vitest';
import type { AnnotSpec, EditOp } from '../pdf/protocol';
import { isEmpty, unreferenced } from './resources';

const restorePages = (...trash: number[]): EditOp => ({ type: 'restorePages', items: trash.map((t, at) => ({ trash: t, at })) });

describe('unreferenced', () => {
  it('names what only the dropped ops refer to', () => {
    const dropped: EditOp[] = [restorePages(1, 2), { type: 'restoreSnapshot', id: 7, deleted: [0] }, { type: 'restoreObjects', page: 0, trash: 3, at: [0] }];
    const live: EditOp[] = [restorePages(2)];
    expect(unreferenced(dropped, live)).toEqual({ pages: [1], snapshots: [7], objects: [3], images: [] });
  });

  it('keeps a stamp picture while any held op names that annotation', () => {
    const stamp: AnnotSpec = { id: 's1', page: 0, subtype: 'stamp', color: [0, 0, 0], opacity: 1, contents: '', author: '' };
    const dropped: EditOp[] = [{ type: 'addAnnot', annot: stamp }];
    expect(unreferenced(dropped, [{ type: 'removeAnnot', page: 0, id: 's1' }]).images).toEqual([]);
    expect(unreferenced(dropped, []).images).toEqual(['s1']);
  });

  it('is empty when nothing was dropped', () => {
    expect(isEmpty(unreferenced([], [restorePages(1)]))).toBe(true);
  });
});
