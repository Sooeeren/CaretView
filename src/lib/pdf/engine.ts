// Main-thread handle to the PDFium worker: promise-based, with cancellable requests,
// streamed search results and a change signal after edits.

import type { AnnotInfo, EditOp, FromWorker, OutlineItem, PageData, PageSize, SearchMatch, ToWorker } from './protocol';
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

export class PdfEngine {
  private worker = new PdfiumWorker();
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private changeListeners = new Set<(pages: number[]) => void>();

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
        p.onProgress?.(msg);
        if (!msg.done) return;
      }
      this.pending.delete(msg.reqId);
      switch (msg.type) {
        case 'opened': return p.resolve(msg.pages);
        case 'rendered': return p.resolve(msg.bitmap);
        case 'pageData': return p.resolve(msg.data);
        case 'annots': return p.resolve(msg.annots);
        case 'outline': return p.resolve(msg.items);
        case 'searchProgress': return p.resolve(undefined);
        case 'applied':
          for (const fn of this.changeListeners) fn(msg.pages);
          return p.resolve(msg.inverse);
        case 'saved': return p.resolve(msg.data);
        case 'error':
          return p.reject(msg.code === 'password' ? new PasswordError(msg.message) : new Error(msg.message));
      }
    };
  }

  private request<T>(build: (reqId: number) => ToWorker, transfer: Transferable[] = [], onProgress?: Pending['onProgress']) {
    const reqId = this.nextId++;
    const promise = new Promise<T>((resolve, reject) => this.pending.set(reqId, { resolve, reject, onProgress }));
    this.worker.postMessage(build(reqId), transfer);
    return { reqId, promise };
  }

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

  allAnnots() {
    return this.request<AnnotInfo[]>((reqId) => ({ type: 'allAnnots', reqId }));
  }

  outline(): Promise<OutlineItem[]> {
    return this.request<OutlineItem[]>((reqId) => ({ type: 'outline', reqId })).promise;
  }

  /** Streams matches through onMatches; the promise settles when the search ends. */
  search(query: string, caseSensitive: boolean, onMatches: (m: SearchMatch[], pagesDone: number) => void, limit = 5000) {
    return this.request<void>(
      (reqId) => ({ type: 'search', reqId, query, caseSensitive, limit }),
      [],
      (msg) => onMatches(msg.matches, msg.pagesDone),
    );
  }

  /** Apply an edit; resolves with its inverse. Listeners hear which pages changed. */
  apply(op: EditOp): Promise<EditOp> {
    return this.request<EditOp>((reqId) => ({ type: 'apply', reqId, op })).promise;
  }

  onChange(fn: (pages: number[]) => void): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  save(): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'save', reqId })).promise;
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
  }
}
