// Node-side PDFium helpers for tests. The app only runs PDFium in the worker; tests run it
// directly so editing behaviour can be checked without a browser.
import { readFileSync } from 'node:fs';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem, type WasmMem } from './wasmmem';

let cached: Promise<WrappedPdfiumModule> | null = null;

/** One shared module per test file: instantiating the WASM is slow. */
export function loadPdfium(): Promise<WrappedPdfiumModule> {
  cached ??= (async () => {
    const bytes = readFileSync(new URL('../../../node_modules/@embedpdf/pdfium/dist/pdfium.wasm', import.meta.url));
    // init wants an ArrayBuffer of exactly the file's bytes, not Node's pooled Buffer.
    const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const m = await init({ wasmBinary });
    m.PDFiumExt_Init();
    return m;
  })();
  return cached;
}

// Views are re-created on every call: they are replaced when WASM memory grows.
export const heap = (m: WrappedPdfiumModule) => (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
// One WasmMem per module; the helpers below keep their (m, ...) signatures for callers.
const mems = new WeakMap<WrappedPdfiumModule, WasmMem>();
const memOf = (m: WrappedPdfiumModule): WasmMem => {
  let mem = mems.get(m);
  if (!mem) mems.set(m, (mem = createMem(m)));
  return mem;
};
const malloc = (m: WrappedPdfiumModule, n: number) => memOf(m).malloc(n);
const free = (m: WrappedPdfiumModule, p: number) => memOf(m).free(p);

/** Run fn with a zeroed scratch buffer. */
export function scratch<T>(m: WrappedPdfiumModule, bytes: number, fn: (ptr: number) => T): T {
  return memOf(m).scratch(bytes, fn);
}

/** UTF-16 string in WASM memory, for FPDF_WIDESTRING parameters. */
export function withWide<T>(m: WrappedPdfiumModule, s: string, fn: (ptr: number) => T): T {
  const bytes = (s.length + 1) * 2;
  return scratch(m, bytes, (p) => {
    m.pdfium.stringToUTF16(s, p, bytes);
    return fn(p);
  });
}

export interface TextSpec {
  text: string;
  x: number;
  y: number;
  /** A PDF standard font name, e.g. "Helvetica". */
  font: string;
  size: number;
}

/** A new document with one 612x792 page holding the given lines; returns the open document. */
export function makeTextDoc(m: WrappedPdfiumModule, lines: TextSpec[]): number {
  const doc = m.FPDF_CreateNewDocument();
  const page = m.FPDFPage_New(doc, 0, 612, 792);
  for (const line of lines) {
    const font = m.FPDFText_LoadStandardFont(doc, line.font);
    const obj = m.FPDFPageObj_CreateTextObj(doc, font, line.size);
    withWide(m, line.text, (p) => m.FPDFText_SetText(obj, p));
    m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, line.x, line.y);
    m.FPDFPage_InsertObject(page, obj);
  }
  m.FPDFPage_GenerateContent(page);
  m.FPDF_ClosePage(page);
  return doc;
}

/**
 * A 612x792 page with, in this order: the text "Hello" (index 0), a 2x2 image drawn 50x40 at
 * (100, 100) (index 1) and a filled red 80x60 rectangle at (300, 400) (index 2). The text is
 * there so object ids are checked to be page indices, not positions among the non-text objects.
 */
export function makeObjectDoc(m: WrappedPdfiumModule): number {
  const doc = makeTextDoc(m, [{ text: 'Hello', x: 72, y: 700, font: 'Helvetica', size: 24 }]);
  const page = m.FPDF_LoadPage(doc, 0);
  const img = m.FPDFPageObj_NewImageObj(doc);
  const bmp = m.FPDFBitmap_Create(2, 2, 0);
  m.FPDFBitmap_FillRect(bmp, 0, 0, 2, 2, 0xff3366cc);
  m.FPDFImageObj_SetBitmap(0, 0, img, bmp);
  m.FPDFBitmap_Destroy(bmp);
  // An image is drawn in the unit square, so its matrix is its size and position.
  m.FPDFPageObj_Transform(img, 50, 0, 0, 40, 100, 100);
  m.FPDFPage_InsertObject(page, img);
  const rect = m.FPDFPageObj_CreateNewRect(300, 400, 80, 60);
  m.FPDFPageObj_SetFillColor(rect, 255, 0, 0, 255);
  m.FPDFPath_SetDrawMode(rect, 1, false); // 1 = fill (alternate rule), no stroke
  m.FPDFPage_InsertObject(page, rect);
  m.FPDFPage_GenerateContent(page);
  m.FPDF_ClosePage(page);
  return doc;
}

/** Serialise the document to bytes (same writer the app uses). */
export function saveDoc(m: WrappedPdfiumModule, doc: number): Uint8Array {
  const writer = m.PDFiumExt_OpenFileWriter();
  try {
    if (!m.PDFiumExt_SaveAsCopy(doc, writer)) throw new Error('Save failed');
    const size = m.PDFiumExt_GetFileWriterSize(writer);
    return scratch(m, size, (ptr) => {
      m.PDFiumExt_GetFileWriterData(writer, ptr, size);
      return heap(m).slice(ptr, ptr + size);
    });
  } finally {
    m.PDFiumExt_CloseFileWriter(writer);
  }
}

/** Open a document from bytes. The buffer must outlive the document, so it is returned for freeing. */
export function openDoc(m: WrappedPdfiumModule, bytes: Uint8Array): { doc: number; close: () => void } {
  const ptr = malloc(m, bytes.length);
  heap(m).set(bytes, ptr);
  const doc = m.FPDF_LoadMemDocument(ptr, bytes.length, '');
  if (!doc) {
    free(m, ptr);
    throw new Error(`Couldn't open document (PDFium error ${m.FPDF_GetLastError()})`);
  }
  return {
    doc,
    close: () => {
      m.FPDF_CloseDocument(doc);
      free(m, ptr);
    },
  };
}

/** The text of one text object, via a text page (PDFium needs one to decode it). */
export function textOf(m: WrappedPdfiumModule, page: number, obj: number): string {
  const tp = m.FPDFText_LoadPage(page);
  try {
    const n = m.FPDFTextObj_GetText(obj, tp, 0, 0);
    if (n <= 2) return '';
    return scratch(m, n, (p) => {
      m.FPDFTextObj_GetText(obj, tp, p, n);
      return m.pdfium.UTF16ToString(p);
    });
  } finally {
    m.FPDFText_ClosePage(tp);
  }
}

/** Render a page to RGBA bytes at 1 pixel per point. */
export function renderPage(m: WrappedPdfiumModule, page: number, w: number, h: number): Uint8Array {
  const bmp = m.FPDFBitmap_Create(w, h, 0);
  try {
    m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
    m.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, 0);
    const buf = m.FPDFBitmap_GetBuffer(bmp);
    return heap(m).slice(buf, buf + w * h * 4);
  } finally {
    m.FPDFBitmap_Destroy(bmp);
  }
}
