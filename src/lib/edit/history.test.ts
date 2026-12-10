import { describe, expect, it } from 'vitest';
import { History, UndoGoneError } from './history';

// A tiny fake "document": a key/value store whose ops return their own inverse.
// `gone` fails like an undo whose kept data was discarded; `goneUndo` gives an inverse that does.
type Op = { key: string; value: number | null; fail?: boolean; gone?: boolean; goneUndo?: boolean };

function setup(opts: { limit?: number } = {}) {
  const doc = new Map<string, number>();
  let clock = 0;
  const apply = async (op: Op): Promise<Op> => {
    if (op.fail) throw new Error('boom');
    if (op.gone) throw new UndoGoneError("This edit can't be undone any more");
    const before = doc.get(op.key) ?? null;
    if (op.value === null) doc.delete(op.key);
    else doc.set(op.key, op.value);
    return { key: op.key, value: before, ...(op.goneUndo ? { gone: true } : {}) };
  };
  const h = new History<Op>(apply, { ...opts, now: () => clock });
  return { doc, h, tick: (ms: number) => (clock += ms) };
}

describe('History', () => {
  it('undoes and redoes a single action', async () => {
    const { doc, h } = setup();
    await h.do('Set a', { key: 'a', value: 1 });
    expect(doc.get('a')).toBe(1);
    expect(await h.undo()).toBe(true);
    expect(doc.has('a')).toBe(false);
    expect(await h.redo()).toBe(true);
    expect(doc.get('a')).toBe(1);
  });

  it('treats several ops as one step, undone in reverse order', async () => {
    const { doc, h } = setup();
    await h.do('Two', [
      { key: 'a', value: 1 },
      { key: 'a', value: 2 },
    ]);
    expect(doc.get('a')).toBe(2);
    await h.undo();
    expect(doc.has('a')).toBe(false);
    expect(h.state.canUndo).toBe(false);
  });

  it('rolls back a partly applied action and leaves history unchanged', async () => {
    const { doc, h } = setup();
    await expect(h.do('Bad', [{ key: 'a', value: 1 }, { key: 'b', value: 2, fail: true }])).rejects.toThrow('boom');
    expect(doc.size).toBe(0);
    expect(h.state.canUndo).toBe(false);
  });

  it('merges actions with the same key within a second, but not later', async () => {
    const { doc, h, tick } = setup();
    await h.do('Move', { key: 'x', value: 1 }, 'drag');
    tick(300);
    await h.do('Move', { key: 'x', value: 2 }, 'drag');
    tick(2000);
    await h.do('Move', { key: 'x', value: 3 }, 'drag');
    await h.undo();
    expect(doc.get('x')).toBe(2);
    await h.undo();
    expect(doc.has('x')).toBe(false); // both merged moves undone together
  });

  it('a new action clears redo', async () => {
    const { h } = setup();
    await h.do('A', { key: 'a', value: 1 });
    await h.undo();
    await h.do('B', { key: 'b', value: 1 });
    expect(h.state.canRedo).toBe(false);
  });

  it('tracks dirty state across save, undo and redo', async () => {
    const { h } = setup();
    expect(h.state.dirty).toBe(false);
    await h.do('A', { key: 'a', value: 1 });
    expect(h.state.dirty).toBe(true);
    h.markSaved();
    expect(h.state.dirty).toBe(false);
    await h.undo();
    expect(h.state.dirty).toBe(true);
    await h.redo();
    expect(h.state.dirty).toBe(false);
  });

  it('stays dirty once the save point is lost', async () => {
    const { h } = setup();
    await h.do('A', { key: 'a', value: 1 });
    h.markSaved();
    await h.undo();
    await h.do('B', { key: 'b', value: 1 }); // saved state is no longer reachable
    expect(h.state.dirty).toBe(true);
    await h.undo();
    expect(h.state.dirty).toBe(true);
  });

  it('drops the oldest steps past the limit', async () => {
    const { doc, h } = setup({ limit: 2 });
    for (let i = 1; i <= 3; i++) await h.do(`Set ${i}`, { key: `k${i}`, value: i });
    expect(await h.undo()).toBe(true);
    expect(await h.undo()).toBe(true);
    expect(await h.undo()).toBe(false);
    expect(doc.get('k1')).toBe(1);
    expect(h.state.dirty).toBe(true);
  });

  it('serializes rapid calls', async () => {
    const { doc, h } = setup();
    await h.do('A', { key: 'a', value: 1 });
    await h.do('B', { key: 'a', value: 2 });
    // Fire without awaiting, as quick key presses would.
    const done = [h.undo(), h.undo(), h.redo()];
    await Promise.all(done);
    expect(doc.get('a')).toBe(1);
  });

  it('reports labels to subscribers', async () => {
    const { h } = setup();
    const seen: (string | null)[] = [];
    h.subscribe((s) => seen.push(s.undoLabel));
    await h.do('Highlight', { key: 'a', value: 1 });
    await h.idle();
    expect(seen).toEqual([null, 'Highlight']);
  });

  it('drops an undo step that is gone, and every older one, but keeps redo', async () => {
    const { doc, h } = setup();
    await h.do('Old', { key: 'a', value: 1 });
    await h.do('Lost', { key: 'b', value: 2, goneUndo: true });
    await h.do('New', { key: 'c', value: 3 });
    await h.undo();
    expect(h.state.canRedo).toBe(true);
    await expect(h.undo()).rejects.toBeInstanceOf(UndoGoneError);
    expect(h.state.canUndo).toBe(false);
    expect(Object.fromEntries(doc)).toEqual({ a: 1, b: 2 });
    expect(h.state.redoLabel).toBe('New');
    await h.redo();
    expect(doc.get('c')).toBe(3);
    await h.undo();
    expect(h.state.canUndo).toBe(false);
  });

  it('keeps the document clean when the lost step was the save point', async () => {
    const { h } = setup();
    await h.do('Lost', { key: 'b', value: 2, goneUndo: true });
    h.markSaved();
    await expect(h.undo()).rejects.toBeInstanceOf(UndoGoneError);
    expect(h.state.dirty).toBe(false);
  });

  it('is dirty for good when the save point was older than the lost step', async () => {
    const { h } = setup();
    h.markSaved();
    await h.do('Lost', { key: 'b', value: 2, goneUndo: true });
    await expect(h.undo()).rejects.toBeInstanceOf(UndoGoneError);
    expect(h.state.dirty).toBe(true);
  });

  it('a save point on the redo side stays reachable', async () => {
    const { h } = setup();
    await h.do('Lost', { key: 'b', value: 2, goneUndo: true });
    await h.do('Saved', { key: 'c', value: 3 });
    h.markSaved();
    await h.undo();
    await expect(h.undo()).rejects.toBeInstanceOf(UndoGoneError);
    expect(h.state.dirty).toBe(true);
    await h.redo();
    expect(h.state.dirty).toBe(false);
  });

  it('stays dirty when an edit lands while the save is running', async () => {
    const { h } = setup();
    await h.do('Before', { key: 'a', value: 1 });
    const token = h.mark(); // taken right before the document is serialized
    await h.do('During', { key: 'b', value: 2 });
    h.markSaved(token);
    expect(h.state.dirty).toBe(true);
  });

  it('stays dirty when a merging edit lands while the save is running', async () => {
    const { h, tick } = setup();
    await h.do('Type', { key: 'a', value: 1 }, 'typing');
    const token = h.mark();
    tick(10);
    await h.do('Type', { key: 'a', value: 2 }, 'typing');
    h.markSaved(token);
    expect(h.state.dirty).toBe(true);
  });

  it('is clean when nothing happened during the save', async () => {
    const { h } = setup();
    await h.do('Before', { key: 'a', value: 1 });
    h.markSaved(h.mark());
    expect(h.state.dirty).toBe(false);
  });
});

// Resources kept for undo (like the worker's trashed pages): deleting mints one, restoring
// needs it. History's onDiscard must release only those no held op still names.
describe('History.onDiscard', () => {
  type ROp = { kind: 'del'; key: string } | { kind: 'restore'; key: string; res: number };
  function trashSetup(limit?: number) {
    const keys = new Set(['a', 'b', 'c', 'd']);
    let next = 1;
    const held = new Set<number>();
    const released = new Set<number>();
    const apply = async (op: ROp): Promise<ROp> => {
      if (op.kind === 'del') {
        if (!keys.delete(op.key)) throw new Error('no such key');
        held.add(next);
        return { kind: 'restore', key: op.key, res: next++ };
      }
      if (released.has(op.res)) throw new Error(`resource ${op.res} was released while still needed`);
      keys.add(op.key);
      held.delete(op.res);
      released.add(op.res);
      return { kind: 'del', key: op.key };
    };
    const h = new History<ROp>(apply, {
      limit,
      onDiscard: (dropped, live) => {
        const liveRes = new Set(live.flatMap((o) => (o.kind === 'restore' ? [o.res] : [])));
        for (const o of dropped) if (o.kind === 'restore' && !liveRes.has(o.res) && held.has(o.res)) {
          held.delete(o.res);
          released.add(o.res);
        }
      },
    });
    return { h, keys, held };
  }

  it('releases what a new edit drops from the redo stack, and nothing still needed', async () => {
    const { h, keys, held } = trashSetup();
    await h.do('del a', { kind: 'del', key: 'a' });
    await h.do('del b', { kind: 'del', key: 'b' });
    await h.undo(); // b back; redo would delete it again
    await h.do('del c', { kind: 'del', key: 'c' }); // drops the redo step
    expect(held.size).toBe(2); // a's and c's, both still undoable
    await h.undo();
    await h.undo();
    expect([...keys].sort()).toEqual(['a', 'b', 'c', 'd']);
    await h.redo();
    await h.redo();
    await h.undo();
    await h.undo();
    expect([...keys].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('releases trimmed steps and keeps the rest working', async () => {
    const { h, keys, held } = trashSetup(2);
    for (const k of ['a', 'b', 'c']) await h.do(`del ${k}`, { kind: 'del', key: k });
    expect(held.size).toBe(2); // the first delete fell off the history
    await h.undo();
    await h.undo();
    expect(await h.undo()).toBe(false);
    expect([...keys].sort()).toEqual(['b', 'c', 'd']);
  });

  it('releases on reset', async () => {
    const { h, held } = trashSetup();
    await h.do('del a', { kind: 'del', key: 'a' });
    await h.do('del b', { kind: 'del', key: 'b' });
    h.reset();
    expect(held.size).toBe(0);
  });
});
