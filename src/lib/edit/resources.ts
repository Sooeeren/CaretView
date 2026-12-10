// What the PDFium worker keeps alive for undo, named by the operations that need it:
// deleted pages (restorePages), whole-document snapshots (restoreSnapshot), text objects
// taken off a page (restoreLine, restoreObjects) and decoded stamp pictures (by annotation
// id). When History lets go of operations, whatever only they referred to can be freed.
// One resource can be named by several operations (an entry's inverse, an older merged
// step), so only ids no operation still held refers to are released.
import type { EditOp } from '../pdf/protocol';

export interface Resources {
  pages: number[];
  snapshots: number[];
  objects: number[];
  images: string[];
}

interface Sets {
  pages: Set<number>;
  snapshots: Set<number>;
  objects: Set<number>;
  images: Set<string>;
}

function collect(ops: EditOp[]): Sets {
  const s: Sets = { pages: new Set(), snapshots: new Set(), objects: new Set(), images: new Set() };
  for (const op of ops) {
    switch (op.type) {
      case 'restorePages':
        for (const it of op.items) s.pages.add(it.trash);
        break;
      case 'restoreSnapshot':
        s.snapshots.add(op.id);
        break;
      case 'restoreLine':
      case 'restoreObjects':
        s.objects.add(op.trash);
        break;
      case 'addAnnot':
        if (op.annot.subtype === 'stamp') s.images.add(op.annot.id);
        break;
      case 'setAnnot':
        s.images.add(op.id);
        if (op.annot.subtype === 'stamp') s.images.add(op.annot.id);
        break;
      case 'removeAnnot':
      case 'updateAnnot':
        s.images.add(op.id);
        break;
    }
  }
  return s;
}

/** The resources named by `dropped` that no operation in `live` still needs. */
export function unreferenced(dropped: EditOp[], live: EditOp[]): Resources {
  const d = collect(dropped);
  const l = collect(live);
  const minus = <T>(a: Set<T>, b: Set<T>) => [...a].filter((x) => !b.has(x));
  return { pages: minus(d.pages, l.pages), snapshots: minus(d.snapshots, l.snapshots), objects: minus(d.objects, l.objects), images: minus(d.images, l.images) };
}

export const isEmpty = (r: Resources) => !r.pages.length && !r.snapshots.length && !r.objects.length && !r.images.length;
