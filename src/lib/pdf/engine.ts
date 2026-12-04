// Main-thread handle to the PDFium worker. Promise-based, with cancellable renders.

import type { FromWorker, PageSize, ToWorker } from './protocol';
import PdfiumWorker from './pdfium.worker?worker';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export class PdfEngine {
  private worker = new PdfiumWorker();
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.reqId);
      if (!p) {
        // Cancelled after rendering started: drop the bitmap's memory right away.
        if (msg.type === 'rendered') msg.bitmap.close();
        return;
      }
      this.pending.delete(msg.reqId);
      switch (msg.type) {
        case 'opened': return p.resolve(msg.pages);
        case 'rendered': return p.resolve(msg.bitmap);
        case 'saved': return p.resolve(msg.data);
        case 'error': return p.reject(new Error(msg.message));
      }
    };
  }

  private send(msg: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(msg, transfer);
  }

  private request<T>(build: (reqId: number) => ToWorker, transfer: Transferable[] = []) {
    const reqId = this.nextId++;
    const promise = new Promise<T>((resolve, reject) => this.pending.set(reqId, { resolve, reject }));
    this.send(build(reqId), transfer);
    return { reqId, promise };
  }

  open(data: ArrayBuffer): Promise<PageSize[]> {
    this.cancelAll();
    return this.request<PageSize[]>((reqId) => ({ type: 'open', reqId, data }), [data]).promise;
  }

  /** Returns a request id (for cancel) and a promise of the rendered bitmap. */
  render(page: number, width: number, height: number, priority: number) {
    return this.request<ImageBitmap>((reqId) => ({ type: 'render', reqId, page, width, height, priority }));
  }

  cancel(reqIds: number[]) {
    if (!reqIds.length) return;
    for (const id of reqIds) {
      this.pending.get(id)?.reject(new CancelledError());
      this.pending.delete(id);
    }
    this.send({ type: 'cancel', reqIds });
  }

  save(): Promise<ArrayBuffer> {
    return this.request<ArrayBuffer>((reqId) => ({ type: 'save', reqId })).promise;
  }

  private cancelAll() {
    this.cancel([...this.pending.keys()]);
  }

  destroy() {
    this.worker.terminate();
  }
}

export class CancelledError extends Error {
  constructor() {
    super('cancelled');
  }
}
