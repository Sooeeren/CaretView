import { describe, expect, it } from 'vitest';
import { History } from './history';

// A tiny fake "document": a key/value store whose ops return their own inverse.
type Op = { key: string; value: number | null; fail?: boolean };

function setup(opts: { limit?: number } = {}) {
  const doc = new Map<string, number>();
  let clock = 0;
  const apply = async (op: Op): Promise<Op> => {
    if (op.fail) throw new Error('boom');
    const before = doc.get(op.key) ?? null;
    if (op.value === null) doc.delete(op.key);
    else doc.set(op.key, op.value);
    return { key: op.key, value: before };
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
});
