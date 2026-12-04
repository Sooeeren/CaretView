/// <reference lib="webworker" />
// Runs PDFium (WASM) off the main thread. Rendering never blocks scrolling:
// the UI thread only receives finished ImageBitmaps (transferred, not copied).

import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import type { FromWorker, PageSize, ToWorker } from './protocol';

const FPDF_ANNOT = 0x01;
const FPDF_LCD_TEXT = 0x02;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // output RGBA instead of BGRA

let lib: WrappedPdfiumModule | null = null;
let doc = 0;
let docPtr = 0; // PDFium reads from this buffer for the document's lifetime

interface RenderJob {
  reqId: number;
  page: number;
  width: number;
  height: number;
  priority: number;
}
const queue: RenderJob[] = [];
let pumping = false;

const ready = (async () => {
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  lib = await init({ wasmBinary });
  lib.PDFiumExt_Init();
})();

function post(msg: FromWorker, transfer: Transferable[] = []) {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
}

function heap(): Uint8Array {
  // Re-read every time: the heap view is replaced when WASM memory grows.
  return (lib!.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
}

function closeDoc() {
  if (!lib) return;
  if (doc) lib.FPDF_CloseDocument(doc);
  if (docPtr) lib.pdfium.wasmExports.free(docPtr);
  doc = 0;
  docPtr = 0;
  queue.length = 0;
}

function openDoc(data: ArrayBuffer): PageSize[] {
  const m = lib!;
  closeDoc();
  const bytes = new Uint8Array(data);
  docPtr = m.pdfium.wasmExports.malloc(bytes.length);
  heap().set(bytes, docPtr);
  doc = m.FPDF_LoadMemDocument(docPtr, bytes.length, '');
  if (!doc) {
    const code = m.FPDF_GetLastError();
    closeDoc();
    const reasons: Record<number, string> = {
      2: 'File not found or could not be opened',
      3: 'Not a PDF or the file is corrupted',
      4: 'Password-protected PDFs are not supported yet',
      5: 'Unsupported security scheme',
    };
    throw new Error(reasons[code] ?? `PDFium error ${code}`);
  }
  const count = m.FPDF_GetPageCount(doc);
  const sizePtr = m.pdfium.wasmExports.malloc(8);
  const pages: PageSize[] = [];
  for (let i = 0; i < count; i++) {
    m.FPDF_GetPageSizeByIndexF(doc, i, sizePtr);
    pages.push({
      width: m.pdfium.getValue(sizePtr, 'float'),
      height: m.pdfium.getValue(sizePtr + 4, 'float'),
    });
  }
  m.pdfium.wasmExports.free(sizePtr);
  return pages;
}

function renderPage(job: RenderJob): ImageBitmap {
  const m = lib!;
  const { width: w, height: h } = job;
  const page = m.FPDF_LoadPage(doc, job.page);
  if (!page) throw new Error(`Could not load page ${job.page + 1}`);
  const bmp = m.FPDFBitmap_Create(w, h, 1);
  try {
    m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
    m.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, FPDF_ANNOT | FPDF_LCD_TEXT | FPDF_REVERSE_BYTE_ORDER);
    const ptr = m.FPDFBitmap_GetBuffer(bmp);
    const pixels = new Uint8ClampedArray(w * h * 4);
    pixels.set(heap().subarray(ptr, ptr + pixels.length));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
    return canvas.transferToImageBitmap();
  } finally {
    m.FPDFBitmap_Destroy(bmp);
    m.FPDF_ClosePage(page);
  }
}

function saveDoc(): ArrayBuffer {
  const m = lib!;
  const writer = m.PDFiumExt_OpenFileWriter();
  try {
    if (!m.PDFiumExt_SaveAsCopy(doc, writer)) throw new Error('Save failed');
    const size = m.PDFiumExt_GetFileWriterSize(writer);
    const ptr = m.pdfium.wasmExports.malloc(size);
    m.PDFiumExt_GetFileWriterData(writer, ptr, size);
    const out = heap().slice(ptr, ptr + size).buffer;
    m.pdfium.wasmExports.free(ptr);
    return out;
  } finally {
    m.PDFiumExt_CloseFileWriter(writer);
  }
}

// Render one job per macrotask so new requests and cancels can arrive in between.
// A MessageChannel yields without setTimeout's 4 ms clamp.
const tickChannel = new MessageChannel();
const yieldThen = (fn: () => void) => {
  tickChannel.port1.onmessage = fn;
  tickChannel.port2.postMessage(null);
};

function pump() {
  if (pumping) return;
  pumping = true;
  yieldThen(function step() {
    if (!queue.length || !doc) {
      pumping = false;
      return;
    }
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].priority < queue[best].priority) best = i;
    const job = queue.splice(best, 1)[0];
    try {
      const bitmap = renderPage(job);
      post({ type: 'rendered', reqId: job.reqId, page: job.page, bitmap }, [bitmap]);
    } catch (e) {
      post({ type: 'error', reqId: job.reqId, message: String((e as Error).message ?? e) });
    }
    yieldThen(step);
  });
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  await ready;
  switch (msg.type) {
    case 'open':
      try {
        post({ type: 'opened', reqId: msg.reqId, pages: openDoc(msg.data) });
      } catch (e) {
        post({ type: 'error', reqId: msg.reqId, message: String((e as Error).message ?? e) });
      }
      break;
    case 'close':
      closeDoc();
      break;
    case 'render':
      queue.push(msg);
      pump();
      break;
    case 'cancel': {
      const ids = new Set(msg.reqIds);
      for (let i = queue.length - 1; i >= 0; i--) if (ids.has(queue[i].reqId)) queue.splice(i, 1);
      break;
    }
    case 'save':
      try {
        const data = saveDoc();
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      } catch (e) {
        post({ type: 'error', reqId: msg.reqId, message: String((e as Error).message ?? e) });
      }
      break;
  }
};
