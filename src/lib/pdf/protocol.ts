// Messages between the main thread and the PDFium worker.

export interface PageSize {
  width: number; // PDF points (1/72 inch)
  height: number;
}

export type ToWorker =
  | { type: 'open'; reqId: number; data: ArrayBuffer }
  | { type: 'close' }
  | {
      type: 'render';
      reqId: number;
      page: number;
      /** Output bitmap size in device pixels. */
      width: number;
      height: number;
      /** Lower number renders first. */
      priority: number;
    }
  | { type: 'cancel'; reqIds: number[] }
  | { type: 'save'; reqId: number };

export type FromWorker =
  | { type: 'opened'; reqId: number; pages: PageSize[] }
  | { type: 'rendered'; reqId: number; page: number; bitmap: ImageBitmap }
  | { type: 'saved'; reqId: number; data: ArrayBuffer }
  | { type: 'error'; reqId: number; message: string };
