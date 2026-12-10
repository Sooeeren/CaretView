// Undo/redo for document edits.
//
// Every edit is a serializable operation. Applying an operation returns its inverse,
// computed by whoever applies it (the PDFium worker knows the "before" state), so
// History never has to understand what an operation does.
//
// - One user action can be several operations, undone as one step.
// - Actions with the same mergeKey within MERGE_MS fold into one step (dragging,
//   nudging with arrow keys, typing in a text box).
// - Calls are serialized, so pressing Ctrl+Z quickly can never interleave work.
// - `dirty` tracks whether the document differs from the last save, including
//   after undoing past the save point.

export type Apply<Op> = (op: Op) => Promise<Op>;

/**
 * Thrown by an Apply when an undo step can't run any more (what it needs was discarded).
 * History then drops that step and every older one, which can no longer be reached in order.
 */
export class UndoGoneError extends Error {}

interface Entry<Op> {
  label: string;
  forward: Op[];
  inverse: Op[]; // in the order they must run to undo
  mergeKey?: string;
  time: number;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  dirty: boolean;
}

/** Opaque token from History.mark(). */
export interface SaveMark<Op> {
  readonly entry: Entry<Op> | null;
}

const MERGE_MS = 1000;

export class History<Op> {
  private undoStack: Entry<Op>[] = [];
  private redoStack: Entry<Op>[] = [];
  /** Top of the undo stack at the last save; null = saved with nothing done. */
  private savedAt: Entry<Op> | null = null;
  /** False once the save point has been dropped from history for good. */
  private savedReachable = true;
  /** Step captured by mark(): it must not grow by merging while a save is in flight. */
  private pinned: Entry<Op> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(s: HistoryState) => void>();

  constructor(
    private apply: Apply<Op>,
    private opts: {
      limit?: number;
      now?: () => number;
      /**
       * Operations History no longer holds (steps trimmed or dropped, the ops an undo or redo
       * replaced, a rolled-back action), with every op it still holds: what only the dropped
       * ones refer to can be freed by whoever applies them.
       */
      onDiscard?: (dropped: Op[], live: Op[]) => void;
    } = {},
  ) {}

  /** Apply one user action. If any operation fails, the ones already applied are rolled back. */
  do(label: string, ops: Op | Op[], mergeKey?: string): Promise<void> {
    return this.serial(async () => {
      const forward = Array.isArray(ops) ? ops : [ops];
      let inverses: Op[];
      try {
        inverses = await this.applyAll(forward);
      } catch (e) {
        this.flushDiscarded();
        throw e;
      }
      const entry: Entry<Op> = { label, forward, inverse: inverses.reverse(), mergeKey, time: this.now() };

      const top = this.undoStack.at(-1);
      const merge =
        mergeKey !== undefined &&
        top?.mergeKey === mergeKey &&
        entry.time - top.time < MERGE_MS &&
        top !== this.savedAt && // never merge across a save point
        top !== this.pinned;
      if (merge) {
        top.forward.push(...entry.forward);
        top.inverse.unshift(...entry.inverse);
        top.time = entry.time;
      } else {
        this.undoStack.push(entry);
        this.trim();
      }
      this.dropRedo();
      this.flushDiscarded();
    });
  }

  undo(): Promise<boolean> {
    return this.serial(async () => {
      const entry = this.undoStack.pop();
      if (!entry) return false;
      try {
        // Undoing yields fresh forward ops (ids may have changed), so store those for redo.
        const old = entry.forward;
        entry.forward = (await this.applyAll(entry.inverse)).reverse();
        this.discarded.push(...old);
      } catch (e) {
        if (e instanceof UndoGoneError) this.dropUnreachable(entry);
        else this.undoStack.push(entry);
        this.flushDiscarded();
        throw e;
      }
      entry.mergeKey = undefined;
      this.redoStack.push(entry);
      this.flushDiscarded();
      return true;
    });
  }

  redo(): Promise<boolean> {
    return this.serial(async () => {
      const entry = this.redoStack.pop();
      if (!entry) return false;
      try {
        const old = entry.inverse;
        entry.inverse = (await this.applyAll(entry.forward)).reverse();
        this.discarded.push(...old);
      } catch (e) {
        this.redoStack.push(entry);
        this.flushDiscarded();
        throw e;
      }
      this.undoStack.push(entry);
      this.flushDiscarded();
      return true;
    });
  }

  /**
   * Capture the current position synchronously, right before the document is serialized.
   * Pass it to markSaved so edits made while the save runs keep the document dirty.
   */
  mark(): SaveMark<Op> {
    this.pinned = this.undoStack.at(-1) ?? null;
    return { entry: this.pinned };
  }

  markSaved(mark?: SaveMark<Op>) {
    const entry = mark ? mark.entry : (this.undoStack.at(-1) ?? null);
    this.savedAt = entry;
    // The marked step may have been undone-and-dropped meanwhile: then it can't be reached.
    this.savedReachable = entry === null || this.undoStack.includes(entry) || this.redoStack.includes(entry);
    this.pinned = null;
    this.emit();
  }

  /** Forget everything, e.g. when a new document is opened. */
  reset() {
    for (const e of [...this.undoStack, ...this.redoStack]) this.discarded.push(...e.forward, ...e.inverse);
    this.undoStack = [];
    this.redoStack = [];
    this.flushDiscarded();
    this.savedAt = null;
    this.savedReachable = true;
    this.pinned = null;
    this.emit();
  }

  get state(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: this.undoStack.at(-1)?.label ?? null,
      redoLabel: this.redoStack.at(-1)?.label ?? null,
      dirty: !this.savedReachable || (this.undoStack.at(-1) ?? null) !== this.savedAt,
    };
  }

  /** Called with the current state right away and after every change. */
  subscribe(fn: (s: HistoryState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  /** Resolves once all queued actions have finished. */
  idle(): Promise<void> {
    return this.queue.then(
      () => undefined,
      () => undefined,
    );
  }

  // ---- internals ----------------------------------------------------------------

  private async applyAll(ops: Op[]): Promise<Op[]> {
    const done: Op[] = [];
    try {
      for (const op of ops) done.push(await this.apply(op));
    } catch (e) {
      // Roll back what was applied, newest first, so the document stays consistent.
      for (const inv of done.reverse()) {
        const again = await this.apply(inv).catch(() => null);
        if (again !== null) this.discarded.push(again);
      }
      this.discarded.push(...done);
      throw e;
    }
    return done;
  }

  /**
   * `entry` (just popped) can never be undone, and older steps only make sense after it, so
   * they all go. Redo is untouched: it starts from the current document, which is unchanged.
   */
  private dropUnreachable(entry: Entry<Op>) {
    const dropped = this.undoStack;
    this.undoStack = [];
    for (const e of [...dropped, entry]) this.discarded.push(...e.forward, ...e.inverse);
    // The document now is `entry`'s state, so a save made there still matches it.
    if (this.savedAt === entry) this.savedAt = null;
    else if (this.savedAt === null || dropped.includes(this.savedAt)) this.savedReachable = false;
  }

  private dropRedo() {
    if (this.redoStack.includes(this.savedAt!)) this.savedReachable = false;
    for (const e of this.redoStack) this.discarded.push(...e.forward, ...e.inverse);
    this.redoStack = [];
  }

  private trim() {
    const limit = this.opts.limit ?? 500;
    while (this.undoStack.length > limit) {
      const dropped = this.undoStack.shift()!;
      if (dropped === this.savedAt || this.savedAt === null) this.savedReachable = false;
      this.discarded.push(...dropped.forward, ...dropped.inverse);
    }
  }

  /** Ops let go of during the current call; reported once the stacks are settled. */
  private discarded: Op[] = [];

  private flushDiscarded() {
    if (!this.discarded.length) return;
    const dropped = this.discarded;
    this.discarded = [];
    if (!this.opts.onDiscard) return;
    const live = [...this.undoStack, ...this.redoStack].flatMap((e) => [...e.forward, ...e.inverse]);
    this.opts.onDiscard(dropped, live);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => this.emit(),
      () => this.emit(),
    );
    return run;
  }

  private emit() {
    const s = this.state;
    for (const fn of this.listeners) fn(s);
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }
}
