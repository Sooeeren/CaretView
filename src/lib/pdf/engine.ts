// Main-thread handle to the PDFium worker: promise-based, with cancellable requests,
// streamed search results and a change signal after edits.

import type { AnnotInfo, AnnotSpec, DocInfo, EditOp, FieldInfo, FromWorker, OutlineItem, PageData, PageObjectInfo, PageSize, PdfRect, SaveMode, SearchMatch, TextRun, ToWorker } from './protocol';
import type { FindOptions } from './text';
import { UndoGoneError } from '../edit/history';
import PdfiumWorker from './pdfium.worker?worker';

type Pending = {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  onProgress?: (msg: Extract<FromWorker, { type: 'searchProgress' }>) => void;
};

export class CancelledError extends Error {
  constructor() {
    super('cancelled');
  }
}

export class PasswordError extends Error {}

/**
 * Called after every edit with the pages that changed, and the new page sizes when pages were
 * added, removed or moved. `content` is true when the pages' own content changed (their text
 * and layout, not just annotations), so cached page text is stale.
 */
export type ChangeListener = (pages: number[], layout?: PageSize[], content?: boolean) => void;

export class PdfEngine {
  private worker = new PdfiumWorker();
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private changeListeners = new Set<ChangeListener>();

  constructor() {
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.reqId);
      if (!p) {
        // Cancelled after the work started: release the bitmap right away.
        if (msg.type === 'rendered') msg.bitmap.close();
        return;
      }
      if (msg.type === 'searchProgress') {
        try {
          p.onProgress?.(msg);
        } catch (e) {
          console.error('search progress handler failed', e);
        }
        if (!msg.done) return;
      }
      this.pending.delete(msg.reqId);
      switch (msg.type) {
        case 'opened':
          this.safety = { signatures: msg.signatures, canModify: msg.canModify, encrypted: msg.encrypted };
          return p.resolve(msg.pages);
        case 'rendered': return p.resolve(msg.bitmap);
        case 'saveMode': {
          const { type: _t, reqId: _r, ...mode } = msg;
          return p.resolve(mode);
        }
        case 'pageData': return p.resolve(msg.data);
        case 'annots': return p.resolve(msg.annots);
        case 'annotSpecs': return p.resolve(msg.specs);
        case 'docInfo': return p.resolve(msg.info);
        case 'attachment': return p.resolve(msg.data);
        case 'textRuns': return p.resolve({ runs: msg.runs, knownChars: new Map(Object.entries(msg.knownChars).map(([k, v]) => [k, new Set(v)])) });
        case 'pageObjects': return p.resolve(msg.objects);
        case 'outline': return p.resolve(msg.items);
        case 'fields': return p.resolve(msg.fields);
        case 'searchProgress': return p.resolve(undefined);
        case 'applied':
          // Settle first: a throwing listener must not leave the edit's promise hanging
          // (the edit is already done), and must not stop the other listeners.
          p.resolve(msg.inverse);
          for (const fn of this.changeListeners) {
            try {
              fn(msg.pages, msg.layout, msg.content);
            } catch (e) {
              console.error('change listener failed', e);
            }
          }
          return;
        case 'saved': return p.resolve(msg.data);
        case 'source': return p.resolve({ id: msg.id, pages: msg.pages });
        case 'rects': return p.resolve(msg.rects);
        case 'counts': return p.resolve(msg.counts);
        case 'image': return p.resolve({ blob: msg.blob, width: msg.width, height: msg.height });
        case 'error':
          if (msg.code === 'password') return p.reject(new PasswordError(msg.message));
          return p.reject(msg.code === 'undoGone' ? new UndoGoneError(msg.message) : new Error(msg.message));
      }
    };
    // A crashed or unloadable worker never answers: fail every waiting request instead.
    this.worker.onerror = (ev) => {
      ev.preventDefault?.();
      this.rejectAll(new Error(`The PDF engine stopped working${ev.message ? `: ${ev.message}` : ''}`));
    };
    this.worker.onmessageerror = () => this.rejectAll(new Error('The PDF engine sent a message that could not be read'));
  }

  private rejectAll(err: Error) {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(err);
  }

  private request<T>(build: (reqId: number) => ToWorker, transfer: Transferable[] = [], onProgress?: Pending['onProgress']) {
    const reqId = this.nextId++;
    const promise = new Promise<T>((resolve, reject) => this.pending.set(reqId, { resolve, reject, onProgress }));
    this.worker.postMessage(build(reqId), transfer);
    return { reqId, promise };
  }

  /**
   * What the open document says about being changed; read from the last open or unlock.
   * `encrypted`: pages copied out with extract() (extract and split) lose the password.
   */
  safety = { signatures: 0, canModify: true, encrypted: false };

  /** Rejects with PasswordError if the document needs a password; then call unlock(). */
  open(data: ArrayBuffer): Promise<PageSize[]> {
    this.cancel([...this.pending.keys()]);
    return this.request<PageSize[]>((reqId) => ({ type: 'open', reqId, data }), [data]).promise;
  }

  unlock(password: string): Promise<PageSize[]> {
    return this.request<PageSize[]>((reqId) => ({ type: 'unlock', reqId, password })).promise;
  }

  render(page: number, width: number, height: number, priority: number, region?: Extract<ToWorker, { type: 'render' }>['region']) {
    return this.request<ImageBitmap>((reqId) => ({ type: 'render', reqId, page, width, height, priority, region }));
  }

  pageData(page: number): Promise<PageData> {
    return this.request<PageData>((reqId) => ({ type: 'pageData', reqId, page })).promise;
  }

  annots(page: number): Promise<AnnotInfo[]> {
    return this.request<AnnotInfo[]>((reqId) => ({ type: 'annots', reqId, page })).promise;
  }

  /** The visible text objects on a page, and per subset font the characters already printed in it. */
  textRuns(page: number): Promise<{ runs: TextRun[]; knownChars: Map<string, Set<string>> }> {
    return this.request<{ runs: TextRun[]; knownChars: Map<string, Set<string>> }>((reqId) => ({ type: 'textRuns', reqId, page })).promise;
  }

  /** The images and drawings at the top level of a page, for moving, resizing and deleting them. */
  pageObjects(page: number): Promise<PageObjectInfo[]> {
    return this.request<PageObjectInfo[]>((reqId) => ({ type: 'pageObjects', reqId, page })).promise;
  }

  /** Full descriptions of annotations on a page, pictures included (for copying them). */
  annotSpecs(page: number, ids: string[]): Promise<AnnotSpec[]> {
    return this.request<AnnotSpec[]>((reqId) => ({ type: 'annotSpecs', reqId, page, ids })).promise;
  }

  allAnnots() {
    return this.request<AnnotInfo[]>((reqId) => ({ type: 'allAnnots', reqId }));
  }

  /** Form fields on a page (empty for documents without a form). */
  fields(page: number): Promise<FieldInfo[]> {
    return this.request<FieldInfo[]>((reqId) => ({ type: 'fields', reqId, page })).promise;
  }

  /** A copy with fields and annotations drawn into the pages, no longer editable. */
  flatten(): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'flatten', reqId })).promise;
  }

  outline(): Promise<OutlineItem[]> {
    return this.request<OutlineItem[]>((reqId) => ({ type: 'outline', reqId })).promise;
  }

  /** Streams matches through onMatches; the promise settles when the search ends. */
  search(query: string, opts: FindOptions, onMatches: (m: SearchMatch[], pagesDone: number) => void, limit = 5000) {
    return this.request<void>(
      (reqId) => ({ type: 'search', reqId, query, caseSensitive: opts.caseSensitive, wholeWord: opts.wholeWord, limit }),
      [],
      (msg) => onMatches(msg.matches, msg.pagesDone),
    );
  }

  /** Apply an edit; resolves with its inverse. Listeners hear which pages changed. */
  apply(op: EditOp): Promise<EditOp> {
    return this.request<EditOp>((reqId) => ({ type: 'apply', reqId, op })).promise;
  }

  /** Let the worker free what undo no longer needs. Queued after any edit already sent. */
  /** Hand the worker an installed font face for Edit Text (sent before the edit that needs it). */
  addFont(key: string, data: Uint8Array): void {
    this.worker.postMessage({ type: 'addFont', key, data } satisfies ToWorker, [data.buffer]);
  }

  release(r: { pages: number[]; snapshots: number[]; objects: number[]; images: string[] }): void {
    this.worker.postMessage({ type: 'release', ...r } satisfies ToWorker);
  }

  onChange(fn: ChangeListener): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  save(): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'save', reqId })).promise;
  }

  /** How the next save() will be written, and what has changed since the document opened. */
  saveMode(): Promise<SaveMode> {
    return this.request<SaveMode>((reqId) => ({ type: 'saveMode', reqId })).promise;
  }

  /** Copy pages into a new PDF (for extracting and splitting). */
  /** Attachments, metadata and script count. */
  docInfo(): Promise<DocInfo> {
    return this.request<DocInfo>((reqId) => ({ type: 'docInfo', reqId })).promise;
  }

  /** The bytes of an attached file. */
  attachment(name: string): Promise<Uint8Array> {
    return this.request<Uint8Array>((reqId) => ({ type: 'attachment', reqId, name })).promise;
  }

  /** A new PDF with several pages per sheet (see the worker's impose). */
  impose(order: number[], cols: number, rows: number, width: number, height: number): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'impose', reqId, order, cols, rows, width, height })).promise;
  }

  /** A copy with every page scaled onto a width × height sheet. */
  resize(width: number, height: number): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'resize', reqId, width, height })).promise;
  }

  extract(pages: number[]): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'extract', reqId, pages })).promise;
  }

  /** Open another PDF to insert pages from. */
  loadSource(data: ArrayBuffer): Promise<{ id: number; pages: number }> {
    return this.request<{ id: number; pages: number }>((reqId) => ({ type: 'loadSource', reqId, data }), [data]).promise;
  }

  /** The box around each page's visible content (null for blank pages). */
  contentBoxes(pages: number[]): Promise<(PdfRect | null)[]> {
    return this.request<(PdfRect | null)[]>((reqId) => ({ type: 'contentBoxes', reqId, pages })).promise;
  }

  /** How many body text objects each page has (artifacts left out); 0 means it needs OCR to be searchable. */
  textCounts(pages: number[]): Promise<number[]> {
    return this.request<number[]>((reqId) => ({ type: 'textCounts', reqId, pages })).promise;
  }

  /**
   * A whole page as a PNG or JPEG at `scale` pixels per point, encoded in the worker.
   * Without annots, only the page and its form field values are drawn.
   */
  pageImage(page: number, scale: number, opts: { annots: boolean; format?: 'image/png' | 'image/jpeg'; quality?: number }) {
    return this.request<{ blob: Blob; width: number; height: number }>((reqId) => ({
      type: 'pageImage',
      reqId,
      page,
      scale,
      annots: opts.annots,
      format: opts.format ?? 'image/png',
      quality: opts.quality,
    }));
  }

  cancel(reqIds: number[]) {
    if (!reqIds.length) return;
    for (const id of reqIds) {
      this.pending.get(id)?.reject(new CancelledError());
      this.pending.delete(id);
    }
    this.worker.postMessage({ type: 'cancel', reqIds } satisfies ToWorker);
  }

  destroy() {
    this.worker.terminate();
    this.rejectAll(new Error('The PDF engine was shut down'));
  }
}
