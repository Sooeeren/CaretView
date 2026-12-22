// Everything belonging to one open document. Each tab has its own PDFium worker, so
// documents can't disturb each other and closing one frees its memory.

import { DocState } from './doc.svelte';
import { History, type HistoryState } from './edit/history';
import { isEmpty, unreferenced } from './edit/resources';
import { recoveryKey } from './files';
import { NavHistory } from './navhistory';
import { PdfEngine } from './pdf/engine';
import { supplyFonts } from './edit/fontsupply';
import type { EditOp } from './pdf/protocol';

let nextId = 1;

export class Tab {
  readonly id = nextId++;
  readonly engine = new PdfEngine();
  readonly doc = new DocState(this.engine);
  readonly history = new History<EditOp>((op) => this.engine.apply(op), {
    // Undo steps that fall off the history free the pages, snapshots and objects the worker
    // kept for them; otherwise a long session holds every deleted page until the tab closes.
    onDiscard: (dropped, live) => {
      const r = unreferenced(dropped, live);
      if (!isEmpty(r)) this.engine.release(r);
    },
  });
  hist = $state<HistoryState>(this.history.state);
  fileName = $state('');
  filePath = $state<string | null>(null);
  /** Where the viewer was, to return there when the tab is shown again. */
  page = $state(0);
  zoom = $state(1);
  fitWidth = $state(true);
  /** Back and forward through jumps; the flags mirror it for the menus. */
  readonly nav = new NavHistory();
  canBack = $state(false);
  /** Pages bookmarked with Ctrl+D (stored in the app, keyed like the reading position). */
  marks = $state<number[]>([]);
  canForward = $state(false);
  /** Fit the page on first showing (the "Fit page" default zoom for a new document). */
  fitPageOnShow = false;
  /** Unsaved changes that came from a recovery file rather than this session's history. */
  restoredDirty = $state(false);
  /** The recovery copy this was restored from, for a document that has no file to go back to. */
  restoredKey: string | null = null;
  /** When it was last in front, to choose which tab goes to sleep (Android). */
  usedAt = Date.now();
  changeCount = 0;
  autosavedAt = 0;
  saving = false;
  private unsubscribe: () => void;

  constructor(onError: (e: unknown) => void) {
    // Edits often carry values read from reactive state (colours, strokes); the worker
    // needs plain data it can clone, so snapshot them here, once, for every caller.
    // Callers that need to know whether the edit applied (the inline text editor) get a
    // boolean; the error itself is reported here, once.
    this.doc.edit = async (label, op, mergeKey) => {
      const ops = $state.snapshot(op) as EditOp | EditOp[];
      const list = Array.isArray(ops) ? ops : [ops];
      // Edit Text: the line's font, installed, goes to the worker first (fontsupply.ts). Only
      // line edits wait, so other edits (key-repeat nudges) keep their order without a pause.
      if (list.some((o) => o.type === 'setLineText')) await supplyFonts(this.engine, this.doc, list);
      return this.history.do(label, ops, mergeKey).then(
        () => true,
        (e) => {
          onError(e);
          return false;
        },
      );
    };
    this.unsubscribe = this.history.subscribe((s) => {
      this.hist = s;
      this.changeCount++;
    });
  }

  syncNav() {
    this.canBack = this.nav.canBack;
    this.canForward = this.nav.canForward;
  }

  get dirty() {
    return this.hist.dirty || this.restoredDirty;
  }

  get recoveryKey() {
    return this.restoredKey ?? recoveryKey(this.filePath ?? `untitled:${this.fileName}`);
  }

  /** Key for the remembered reading position. */
  get positionKey() {
    return this.filePath ?? `${this.fileName}:${this.doc.pages.length}`;
  }

  destroy() {
    this.unsubscribe();
    this.engine.destroy();
  }
}

/**
 * What the interface reads when no document is open. One instance is shared by every
 * "no document" moment, so writes to it (a selection, a focused field) are ignored:
 * otherwise they would leak into the next time nothing is open, or into a new tab.
 */
export const NO_DOC: DocState = new Proxy(new DocState({ onChange: () => () => {} } as unknown as PdfEngine), {
  set: () => true,
  deleteProperty: () => true,
  // Methods and private fields need the real object as `this`, not the proxy.
  get(target, prop) {
    const v = Reflect.get(target, prop, target);
    return typeof v === 'function' ? v.bind(target) : v;
  },
});
