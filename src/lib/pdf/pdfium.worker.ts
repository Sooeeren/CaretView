/// <reference lib="webworker" />
// Runs PDFium (WASM) off the main thread. The UI thread only receives finished
// ImageBitmaps (transferred, not copied) and plain data.
//
// All work goes through one priority queue of small tasks, so a long search or an
// annotation scan never delays rendering the pages on screen.

import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import type {
  AnnotInfo,
  AnnotSpec,
  AnnotSubtype,
  EditableSubtype,
  EditOp,
  FieldInfo,
  FieldKind,
  FieldValue,
  FontFamily,
  FontSpec,
  FromWorker,
  LinkInfo,
  OutlineItem,
  PagePattern,
  PageData,
  PageSize,
  PdfRect,
  RGB,
  SearchMatch,
  StampImage,
  ToWorker,
} from './protocol';
import { widenRight, type Rotation } from './coords';
import { outsideWinAnsi } from '../edit/fontplan';
import { createMem, type WasmMem } from './wasmmem';
import { docMdp, saveIncremental } from './save';
import { addPopup, linkReply, popupRect, replyIndices } from './annotlinks';
import { annotId, applySetLink } from './linkannots';
import { addWatermark, removeWatermark } from './watermark';
import { addPageStamps } from './pagestamp';
import { addOcrText, bodyTextCount } from './ocrtext';
import { resizeDocument } from './resize';
import { faceKey } from '../edit/sysfonts';
import { addAttachment, getMeta, listAttachments, readAttachment, removeAttachment, scriptCount, setMeta } from './docdata';
import { clearRefs, collectRefs, restoreRefs, type PageRef } from './pagerefs';
import { missingChars, parseTtf, type Ttf } from './ttf';
import { createGlyphSource, setUnicodeAppearance, type GlyphSource } from './unicodetext';
import plexUrl from './fonts/IBMPlexSans-Regular.ttf?url';
import { assembleText, findAll, type FindOptions } from './text';
import { applyAddPageText, applyAddTextLine, applyLineOp, applyRemovePageText, applyRemoveTextLine, planReflow, applyObjectOp, docSafety, emptyObjectTrash, knownCharsOf, listObjects, listTextRuns, UNDO_GONE, type ObjectTrash } from './pageobjects';

const FPDF_ANNOT = 0x01;
const FPDF_LCD_TEXT = 0x02;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // output RGBA instead of BGRA
const FPDF_PRINTING = 0x800; // draw as for a printer (honours annotations' print flags)
const FPDF_ANNOT_FLAG_PRINT = 1 << 2;
const ERR_PASSWORD = 4;

const SUBTYPE_CODES: Record<number, AnnotSubtype> = {
  1: 'text',
  3: 'freetext',
  4: 'line',
  5: 'square',
  6: 'circle',
  7: 'polygon',
  8: 'polyline',
  9: 'highlight',
  10: 'underline',
  11: 'squiggly',
  12: 'strikeout',
  13: 'stamp',
  15: 'ink',
};
const CREATE_CODES = Object.fromEntries(Object.entries(SUBTYPE_CODES).map(([code, name]) => [name, Number(code)])) as Record<EditableSubtype, number>;
const HIDDEN_SUBTYPES = new Set([2, 16, 20]); // link, popup, form widget

let lib: WrappedPdfiumModule | null = null;
/** Created once PDFium has initialised (see `ready`). */
let mem!: WasmMem;
let doc = 0;
let docPtr = 0; // PDFium reads from this buffer for the document's lifetime
let pendingBytes: Uint8Array | null = null; // kept while waiting for a password
const textCache = new Map<number, string>();
let docPassword = '';
/** PDFium's form environment, set up only for documents that have a form. */
let form = 0;
let formInfo = 0;
/** Field name to the pages holding its widgets; rebuilt after page changes. */
let fieldPages: Map<string, number[]> | null = null;

const ready = (async () => {
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  lib = await init({ wasmBinary });
  lib.PDFiumExt_Init();
  mem = createMem(lib);
})();

/**
 * IBM Plex Sans (bundled, OFL) for text boxes whose text the standard fonts can't show.
 * Loaded up front because edits run synchronously; it's ready long before anyone types.
 */
let plex: Ttf | null = null;
fetch(plexUrl)
  .then((r) => r.arrayBuffer())
  .then((b) => (plex = parseTtf(new Uint8Array(b))))
  .catch(() => {});
let glyphs: GlyphSource | null = null;
/** Plex's outlines, read through PDFium; set up on first use and kept for the worker's life. */
const plexGlyphs = (): GlyphSource => (glyphs ??= createGlyphSource(M(), plex!));

function post(msg: FromWorker, transfer: Transferable[] = []) {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
}

const fail = (reqId: number, e: unknown) =>
  post({ type: 'error', reqId, message: String((e as Error)?.message ?? e) });

// ---- memory helpers -------------------------------------------------------------------

const M = () => lib!;
// Views are re-created every time: they are replaced when WASM memory grows.
const heap = () => (lib!.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
const f32 = (ptr: number, n: number) => new Float32Array(heap().buffer, ptr, n);
const f64 = (ptr: number, n: number) => new Float64Array(heap().buffer, ptr, n);
const i32 = (ptr: number, n: number) => new Int32Array(heap().buffer, ptr, n);
const u32 = (ptr: number, n: number) => new Uint32Array(heap().buffer, ptr, n);
// The helpers below delegate to this.
const malloc = (n: number) => mem.malloc(n);
const free = (p: number) => mem.free(p);

/** A bitmap, or a clear error when PDFium can't allocate it (huge zoom, low memory). */
function createBitmap(w: number, h: number, alpha: 0 | 1): number {
  const bmp = M().FPDFBitmap_Create(w, h, alpha);
  if (!bmp) throw new Error('Not enough memory to draw this page at this size');
  return bmp;
}

/** Run fn with a zeroed scratch buffer of `bytes` bytes. */
const scratch = <T>(bytes: number, fn: (ptr: number) => T): T => mem.scratch(bytes, fn);

/** UTF-16 string in WASM memory, for PDFium's FPDF_WIDESTRING parameters. */
function withWide<T>(s: string, fn: (ptr: number) => T): T {
  const bytes = (s.length + 1) * 2;
  return scratch(bytes, (p) => {
    M().pdfium.stringToUTF16(s, p, bytes);
    return fn(p);
  });
}

/** Call a PDFium "fill this buffer" function that returns the byte length it needs. */
function readWide(fn: (buf: number, len: number) => number): string {
  const n = fn(0, 0);
  if (n <= 2) return '';
  return scratch(n, (p) => {
    fn(p, n);
    return M().pdfium.UTF16ToString(p);
  });
}

function readAscii(fn: (buf: number, len: number) => number): string {
  const n = fn(0, 0);
  if (n <= 1) return '';
  return scratch(n, (p) => {
    fn(p, n);
    return M().pdfium.UTF8ToString(p);
  });
}

function withPage<T>(index: number, fn: (page: number) => T): T {
  const page = M().FPDF_LoadPage(doc, index);
  if (!page) throw new Error(`Couldn't load page ${index + 1}`);
  if (form) M().FORM_OnAfterLoadPage(page, form);
  try {
    return fn(page);
  } finally {
    if (form) M().FORM_OnBeforeClosePage(page, form);
    M().FPDF_ClosePage(page);
  }
}

// ---- document --------------------------------------------------------------------------

// Installed fonts for Edit Text (sysfonts.ts). The bytes outlive documents (the main thread
// sends each face once); each document loads a face the first time an edit needs it, once,
// so it is embedded once however many lines use it. The bytes stay in WASM memory until the
// document closes, in case PDFium reads them lazily.
const fontBytes = new Map<string, Uint8Array>();
const fontHandles = new Map<string, { font: number; ptr: number }>();

function installedFont(name: string, bold: boolean, italic: boolean): number | null {
  const key = faceKey(name, bold, italic);
  const loaded = fontHandles.get(key);
  if (loaded) return loaded.font;
  const bytes = fontBytes.get(key);
  if (!bytes || !doc) return null;
  const ptr = malloc(bytes.length);
  heap().set(bytes, ptr);
  // CID (Identity-H): every character the font has, not only Windows-1252.
  const font = M().FPDFText_LoadFont(doc, ptr, bytes.length, 2, true);
  if (!font) {
    free(ptr);
    return null;
  }
  fontHandles.set(key, { font, ptr });
  return font;
}

/** Before the document closes or is swapped: its loaded faces go with it. */
function dropFonts(): number[] {
  for (const { font } of fontHandles.values()) M().FPDFFont_Close(font);
  const ptrs = [...fontHandles.values()].map((f) => f.ptr);
  fontHandles.clear();
  return ptrs;
}

function closeDoc() {
  if (!lib) return;
  closeExtras();
  closeForm();
  const fontPtrs = dropFonts();
  if (doc) lib.FPDF_CloseDocument(doc);
  fontPtrs.forEach(free);
  if (docPtr) free(docPtr);
  doc = 0;
  docPtr = 0;
  pendingBytes = null;
  textCache.clear();
  queue.length = 0;
}

// Incremental saves are relative to the bytes the document was opened from, which keeps a
// signature's signed range intact. Swapping in a snapshot replaces the document, so after
// that only a full rewrite is possible. `changed` records what kind of edits were applied
// since opening (undo counts too: it changes the file as much as the edit did).
let fromOriginal = false;
const changed = { pages: false, annots: false, forms: false };

function load(bytes: Uint8Array, password: string): PageSize[] {
  const m = M();
  closeExtras();
  closeForm();
  const fontPtrs = dropFonts();
  if (doc) m.FPDF_CloseDocument(doc);
  fontPtrs.forEach(free);
  if (docPtr) free(docPtr);
  // Reset before allocating: if malloc throws, nothing may keep pointing at freed memory.
  doc = 0;
  docPtr = 0;
  docPtr = malloc(bytes.length);
  heap().set(bytes, docPtr);
  doc = m.FPDF_LoadMemDocument(docPtr, bytes.length, password);
  docPassword = password;
  if (!doc) {
    const code = m.FPDF_GetLastError();
    free(docPtr);
    docPtr = 0;
    if (code === ERR_PASSWORD) {
      pendingBytes = bytes;
      const err = new Error(password ? 'That password is incorrect' : 'This PDF is password-protected');
      (err as Error & { code: string }).code = 'password';
      throw err;
    }
    pendingBytes = null;
    const reasons: Record<number, string> = {
      2: "The file couldn't be read",
      3: "It isn't a PDF, or the file is damaged",
      5: 'It uses an unsupported security scheme',
    };
    throw new Error(reasons[code] ?? `PDFium error ${code}`);
  }
  pendingBytes = null;
  textCache.clear();
  fromOriginal = true;
  changed.pages = changed.annots = changed.forms = false;
  openForm();
  return layout();
}

// ---- rendering ---------------------------------------------------------------------------

function render(job: Extract<ToWorker, { type: 'render' }>): ImageBitmap {
  const m = M();
  const { width: w, height: h, region } = job;
  return withPage(job.page, (page) => {
    const bmp = createBitmap(w, h, 1);
    try {
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
      const flags = FPDF_ANNOT | FPDF_LCD_TEXT | FPDF_REVERSE_BYTE_ORDER;
      // For tiles, draw the full-size page shifted so only this tile lands in the bitmap.
      const at = region ? ([-region.x, -region.y, region.fullWidth, region.fullHeight] as const) : ([0, 0, w, h] as const);
      m.FPDF_RenderPageBitmap(bmp, page, ...at, 0, flags);
      // Form widgets are only drawn by the form environment.
      if (form) m.FPDF_FFLDraw(form, bmp, page, ...at, 0, flags);
      const ptr = m.FPDFBitmap_GetBuffer(bmp);
      const pixels = new Uint8ClampedArray(w * h * 4);
      pixels.set(heap().subarray(ptr, ptr + pixels.length));
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
      return canvas.transferToImageBitmap();
    } finally {
      m.FPDFBitmap_Destroy(bmp);
    }
  });
}

/**
 * A whole page drawn for print or export, encoded off the main thread. Form values are
 * always drawn; other annotations only with `annots`.
 */
function pageImage(job: Extract<ToWorker, { type: 'pageImage' }>) {
  const m = M();
  return withPage(job.page, (page) => {
    const w = Math.max(1, Math.round(m.FPDF_GetPageWidthF(page) * job.scale));
    const h = Math.max(1, Math.round(m.FPDF_GetPageHeightF(page) * job.scale));
    const bmp = createBitmap(w, h, 1);
    try {
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
      const flags = (job.annots ? FPDF_ANNOT : 0) | FPDF_PRINTING | FPDF_REVERSE_BYTE_ORDER;
      m.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, flags);
      if (form) m.FPDF_FFLDraw(form, bmp, page, 0, 0, w, h, 0, flags | FPDF_ANNOT);
      const ptr = m.FPDFBitmap_GetBuffer(bmp);
      const pixels = new Uint8ClampedArray(w * h * 4);
      pixels.set(heap().subarray(ptr, ptr + pixels.length));
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
      return { canvas, width: w, height: h };
    } finally {
      m.FPDFBitmap_Destroy(bmp);
    }
  });
}

// ---- text, geometry, links -------------------------------------------------------------------

function pageGeometry(page: number) {
  const m = M();
  const box = scratch(16, (p) => {
    const ok = m.FPDFPage_GetCropBox(page, p, p + 4, p + 8, p + 12) || m.FPDFPage_GetMediaBox(page, p, p + 4, p + 8, p + 12);
    const [left, bottom, right, top] = ok ? f32(p, 4) : [0, 0, 612, 792];
    return { left: Math.min(left, right), bottom: Math.min(bottom, top), right: Math.max(left, right), top: Math.max(bottom, top) };
  });
  return { box, rotation: (m.FPDFPage_GetRotation(page) & 3) as Rotation };
}

/** Text and char boxes of a page's text page `tp` (0 for none). The caller owns `tp`. */
function extractText(tp: number, withBoxes: boolean) {
  const m = M();
  if (!tp) return { text: '', boxes: new Float32Array(0) };
  const n = m.FPDFText_CountChars(tp);
  return scratch(16, (p) =>
    assembleText(
      n,
      (i) => m.FPDFText_GetUnicode(tp, i),
      withBoxes ? (i) => (m.FPDFText_GetLooseCharBox(tp, i, p) ? [...f32(p, 4)] : null) : null,
    ),
  );
}

function destPoint(dest: number): { page: number; y?: number } {
  const m = M();
  const page = m.FPDFDest_GetDestPageIndex(doc, dest);
  const y = scratch(24, (p) => {
    if (!m.FPDFDest_GetLocationInPage(dest, p, p + 4, p + 8, p + 12, p + 16, p + 20)) return undefined;
    const [, hasY] = i32(p, 2);
    return hasY ? f32(p + 16, 1)[0] : undefined;
  });
  return { page, y };
}

function actionTarget(action: number): Partial<LinkInfo> {
  const m = M();
  const kind = m.FPDFAction_GetType(action);
  if (kind === 1) {
    const dest = m.FPDFAction_GetDest(doc, action);
    return dest ? destPoint(dest) : {};
  }
  if (kind === 3) return { uri: readAscii((b, l) => m.FPDFAction_GetURIPath(doc, action, b, l)) };
  return {};
}

function pageLinks(page: number, textPage: number): LinkInfo[] {
  const m = M();
  const links: LinkInfo[] = [];
  // Link annotations.
  scratch(24, (p) => {
    const pos = p; // int start_pos
    const out = p + 4; // FPDF_LINK
    const rect = p + 8; // FS_RECTF
    while (m.FPDFLink_Enumerate(page, pos, out)) {
      const link = u32(out, 1)[0];
      if (!m.FPDFLink_GetAnnotRect(link, rect)) continue;
      const [l, t, r, b] = f32(rect, 4);
      const dest = m.FPDFLink_GetDest(doc, link);
      const target: Partial<LinkInfo> = dest ? destPoint(dest) : m.FPDFLink_GetAction(link) ? actionTarget(m.FPDFLink_GetAction(link)) : {};
      if (target.page === undefined && !target.uri) continue;
      if (target.page !== undefined && target.page < 0) continue; // aimed at a deleted page
      // The annotation's id, so the Link tool can edit or remove it.
      const annot = m.FPDFLink_GetAnnot(page, link);
      let id: string | undefined;
      if (annot) {
        id = annotId(m, annot);
        m.FPDFPage_CloseAnnot(annot);
      }
      links.push({ rects: [{ left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) }], ...target, ...(id && { id }) });
    }
  });
  // Plain-text URLs ("web links") that have no annotation.
  if (textPage) {
    const wl = m.FPDFLink_LoadWebLinks(textPage);
    if (wl) {
      try {
        const count = m.FPDFLink_CountWebLinks(wl);
        scratch(32, (p) => {
          for (let i = 0; i < count; i++) {
            const uri = readWide((b, l) => m.FPDFLink_GetURL(wl, i, b, l / 2) * 2);
            const rects: PdfRect[] = [];
            const n = m.FPDFLink_CountRects(wl, i);
            for (let j = 0; j < n; j++) {
              if (!m.FPDFLink_GetRect(wl, i, j, p, p + 8, p + 16, p + 24)) continue;
              const [l, t, r, b] = f64(p, 4);
              rects.push({ left: l, bottom: Math.min(b, t), right: r, top: Math.max(b, t) });
            }
            if (uri && rects.length) links.push({ rects, uri });
          }
        });
      } finally {
        m.FPDFLink_CloseWebLinks(wl);
      }
    }
  }
  return links;
}

function pageData(index: number): PageData {
  return withPage(index, (page) => {
    const geometry = pageGeometry(page);
    // One text page serves both the text and the web links.
    const tp = M().FPDFText_LoadPage(page);
    try {
      const { text, boxes } = extractText(tp, true);
      textCache.set(index, text);
      return { geometry, text, boxes, links: pageLinks(page, tp) };
    } finally {
      if (tp) M().FPDFText_ClosePage(tp);
    }
  });
}

function pageText(index: number) {
  let t = textCache.get(index);
  if (t === undefined) {
    t = withPage(index, (page) => {
      const tp = M().FPDFText_LoadPage(page);
      try {
        return extractText(tp, false).text;
      } finally {
        if (tp) M().FPDFText_ClosePage(tp);
      }
    });
    textCache.set(index, t);
  }
  return t;
}

// ---- outline ---------------------------------------------------------------------------------

function outline(): OutlineItem[] {
  const m = M();
  let budget = 20000; // guards against cyclic bookmark trees
  const walk = (parent: number, depth: number): OutlineItem[] => {
    const items: OutlineItem[] = [];
    let bm = m.FPDFBookmark_GetFirstChild(doc, parent);
    while (bm && budget-- > 0) {
      const title = readWide((b, l) => m.FPDFBookmark_GetTitle(bm, b, l));
      let dest = m.FPDFBookmark_GetDest(doc, bm);
      if (!dest) {
        const action = m.FPDFBookmark_GetAction(bm);
        if (action && m.FPDFAction_GetType(action) === 1) dest = m.FPDFAction_GetDest(doc, action);
      }
      const target = dest ? destPoint(dest) : { page: -1 };
      items.push({ title: title.trim() || 'Untitled', ...target, children: depth < 32 ? walk(bm, depth + 1) : [] });
      bm = m.FPDFBookmark_GetNextSibling(doc, bm);
    }
    return items;
  };
  return walk(0, 0);
}

// ---- annotations -------------------------------------------------------------------------------
//
// Every annotation type this app makes is written from an AnnotSpec and read back into
// one, so undo can recreate exactly what was removed and moves can rebuild it in place.

/** EPDFAnnot_SetDefaultAppearance's standard fonts: each family in regular, bold, bold italic, italic. */
const FONT_IDS: Record<FontFamily, number> = { courier: 0, helvetica: 4, times: 8 };
const FONT_KEY = 'PDFReaderFont'; // a private number key: PDFium can't read most fonts back from /DA
const BLEND_MULTIPLY = 1;
const BORDER_SOLID = 1;
const BORDER_DASHED = 2;
const LINE_END_NONE = 0;
const LINE_END_OPEN_ARROW = 4;
const FPDF_ANNOT_FLAG_NOZOOM = 1 << 3;
const FPDF_ANNOT_FLAG_NOROTATE = 1 << 4;
const PAGEOBJ_IMAGE = 3;
const BITMAP_BGR = 2;

function fontId(f: FontSpec) {
  return FONT_IDS[f.family] + (f.bold ? (f.italic ? 2 : 1) : f.italic ? 3 : 0);
}

function fontFromId(id: number, size: number): FontSpec {
  const family: FontFamily = id >= 8 ? 'times' : id >= 4 ? 'helvetica' : 'courier';
  const v = id - FONT_IDS[family];
  return { family, size, bold: v === 1 || v === 2, italic: v === 2 || v === 3 };
}

/** Stamp images created this session, by annotation id, so undo restores the original bytes. */
const imageCache = new Map<string, StampImage>();

function pdfDate(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const normRect = (l: number, t: number, r: number, b: number): PdfRect => ({
  left: Math.min(l, r),
  bottom: Math.min(b, t),
  right: Math.max(l, r),
  top: Math.max(b, t),
});

function getRect(annot: number): PdfRect {
  return scratch(16, (p) => {
    M().FPDFAnnot_GetRect(annot, p);
    const [l, t, r, b] = f32(p, 4);
    return normRect(l, t, r, b);
  });
}

function setRect(annot: number, r: PdfRect) {
  scratch(16, (p) => {
    f32(p, 4).set([r.left, r.top, r.right, r.bottom]); // FS_RECTF order
    M().FPDFAnnot_SetRect(annot, p);
  });
}

function getColor(annot: number, type: 0 | 1): RGB | null {
  return scratch(12, (p) => (M().EPDFAnnot_GetColor(annot, type, p, p + 4, p + 8) ? ([...u32(p, 3)] as RGB) : null));
}

// Writes /C and /CA directly; FPDFAnnot_SetColor fails once an appearance exists.
// Callers regenerate the appearance afterwards.
function setColor(annot: number, color: RGB, opacity: number) {
  const m = M();
  m.EPDFAnnot_SetColor(annot, 0, color[0], color[1], color[2]);
  m.EPDFAnnot_SetOpacity(annot, Math.round(Math.max(0, Math.min(1, opacity)) * 255));
}

function borderWidth(annot: number): number | undefined {
  return scratch(12, (p) => (M().FPDFAnnot_GetBorder(annot, p, p + 4, p + 8) ? f32(p + 8, 1)[0] : undefined));
}

function writePoints(pts: number[], fn: (ptr: number, count: number) => void) {
  scratch(pts.length * 4 + 4, (p) => {
    f32(p, pts.length).set(pts);
    fn(p, pts.length / 2);
  });
}

function quadsBounds(q: number[]): PdfRect {
  const xs = q.filter((_, i) => i % 2 === 0);
  const ys = q.filter((_, i) => i % 2 === 1);
  return { left: Math.min(...xs), bottom: Math.min(...ys), right: Math.max(...xs), top: Math.max(...ys) };
}

function pointsBounds(pts: number[], pad: number): PdfRect {
  const b = quadsBounds(pts);
  return { left: b.left - pad, bottom: b.bottom - pad, right: b.right + pad, top: b.top + pad };
}

/** Put a picture into a stamp annotation, scaled to fill its rect. */
function appendImage(page: number, annot: number, img: StampImage, r: PdfRect) {
  const m = M();
  const obj = m.FPDFPageObj_NewImageObj(doc);
  if (!obj) throw new Error("Couldn't create the image");
  const ok = scratch(4, (pages) => {
    u32(pages, 1)[0] = page;
    if (img.kind === 'rgba') {
      const { width: w, height: h } = img;
      const bmp = createBitmap(w, h, 1);
      try {
        // PDFium bitmaps are BGRA.
        const ptr = m.FPDFBitmap_GetBuffer(bmp);
        const stride = m.FPDFBitmap_GetStride(bmp);
        const dst = heap();
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const s = (y * w + x) * 4;
            const d = ptr + y * stride + x * 4;
            dst[d] = img.pixels[s + 2];
            dst[d + 1] = img.pixels[s + 1];
            dst[d + 2] = img.pixels[s];
            dst[d + 3] = img.pixels[s + 3];
          }
        }
        return m.FPDFImageObj_SetBitmap(pages, 1, obj, bmp);
      } finally {
        m.FPDFBitmap_Destroy(bmp);
      }
    }
    return scratch(img.bytes.length, (buf) => {
      heap().set(img.bytes, buf);
      return img.kind === 'png'
        ? m.EPDFImageObj_SetPng(pages, 1, obj, buf, img.bytes.length)
        : m.EPDFImageObj_SetJpeg(pages, 1, obj, buf, img.bytes.length);
    });
  });
  if (!ok) {
    m.FPDFPageObj_Destroy(obj);
    throw new Error("That image couldn't be read");
  }
  m.FPDFImageObj_SetMatrix(obj, r.right - r.left, 0, 0, r.top - r.bottom, r.left, r.bottom);
  if (!m.FPDFAnnot_AppendObject(annot, obj)) throw new Error("Couldn't add the image");
}

/** Read a stamp's picture back as pixels, at its own resolution (capped). */
function extractImage(annot: number, page: number): StampImage | null {
  const m = M();
  if (m.FPDFAnnot_GetObjectCount(annot) !== 1) return null;
  const obj = m.FPDFAnnot_GetObject(annot, 0);
  if (!obj || m.FPDFPageObj_GetType(obj) !== PAGEOBJ_IMAGE) return null;
  const [pw, ph] = scratch(8, (p) => (m.FPDFImageObj_GetImagePixelSize(obj, p, p + 4) ? [...u32(p, 2)] : [0, 0]));
  if (!pw || !ph) return null;
  const k = Math.min(1, Math.sqrt((4096 * 4096) / (pw * ph)));
  const w = Math.max(1, Math.round(pw * k));
  const h = Math.max(1, Math.round(ph * k));
  // Rendering at a 1:1 matrix gives the full-resolution pixels, alpha included.
  m.FPDFImageObj_SetMatrix(obj, w, 0, 0, h, 0, 0);
  const bmp = m.FPDFImageObj_GetRenderedBitmap(doc, page, obj);
  if (!bmp) return null;
  try {
    const bw = m.FPDFBitmap_GetWidth(bmp);
    const bh = m.FPDFBitmap_GetHeight(bmp);
    const stride = m.FPDFBitmap_GetStride(bmp);
    const bpp = m.FPDFBitmap_GetFormat(bmp) === BITMAP_BGR ? 3 : 4;
    const ptr = m.FPDFBitmap_GetBuffer(bmp);
    const src = heap();
    const pixels = new Uint8Array(bw * bh * 4);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const s = ptr + y * stride + x * bpp;
        const d = (y * bw + x) * 4;
        pixels[d] = src[s + 2];
        pixels[d + 1] = src[s + 1];
        pixels[d + 2] = src[s];
        pixels[d + 3] = bpp === 4 ? src[s + 3] : 255;
      }
    }
    return { kind: 'rgba', pixels, width: bw, height: bh };
  } finally {
    m.FPDFBitmap_Destroy(bmp);
  }
}

/** Line breaks and tabs aren't drawn, so they never need a font. */
const LAYOUT_CHARS = /[\r\n\t]/g;

/** Text a standard font can't show is drawn in Plex; true when that's needed. */
const needsPlex = (text: string) => outsideWinAnsi(text.replace(LAYOUT_CHARS, '')).length > 0;

/** Characters no font we have can show (none when the text fits a standard font). */
function unsavableChars(text: string): string[] {
  if (!needsPlex(text)) return [];
  if (!plex) return outsideWinAnsi(text.replace(LAYOUT_CHARS, ''));
  return missingChars(plex, text);
}

/** Refuse text no font we have can show, rather than saving an annotation that draws nothing. */
function rejectUnsavableText(text: string) {
  const bad = unsavableChars(text);
  if (bad.length) throw new Error(`These characters can't be saved in this font: ${bad.join(' ')}`);
}

/** Create an annotation on a loaded page from its description. */
function writeAnnot(page: number, s: AnnotSpec) {
  const m = M();
  // PDFium draws a FreeText with a standard font, which only has WinAnsi characters; other
  // text is drawn in Plex (unicodetext.ts). Refuse what neither can show before touching the page.
  if (s.subtype === 'freetext') rejectUnsavableText(s.contents);
  // EPDFPage_CreateAnnot makes the annotation an indirect object. FPDFPage_CreateAnnot writes it
  // straight into /Annots, and linking a pop-up or a reply to such a dictionary makes PDFium
  // clone it, leaving a duplicate behind.
  const annot = m.EPDFPage_CreateAnnot(page, CREATE_CODES[s.subtype]);
  if (!annot) throw new Error("Couldn't create the annotation");
  let closed = false;
  try {
    const date = pdfDate();
    for (const [k, v] of [
      ['NM', s.id],
      ['Contents', s.contents],
      ['T', s.author],
      ['M', date],
      ['CreationDate', date],
    ])
      if (v) withWide(v, (p) => m.FPDFAnnot_SetStringValue(annot, k, p));
    m.FPDFAnnot_SetFlags(annot, FPDF_ANNOT_FLAG_PRINT | (s.subtype === 'text' ? FPDF_ANNOT_FLAG_NOZOOM | FPDF_ANNOT_FLAG_NOROTATE : 0));
    const width = s.width ?? 1;
    // A FreeText's /C is its background colour, not its text colour (that lives in
    // /DA), so a black /C would fill the whole box. Its fill goes there instead.
    if (s.subtype !== 'freetext') setColor(annot, s.color, s.opacity);
    else m.EPDFAnnot_SetOpacity(annot, Math.round(s.opacity * 255));
    if (s.fill) m.EPDFAnnot_SetColor(annot, s.subtype === 'freetext' ? 0 : 1, s.fill[0], s.fill[1], s.fill[2]);
    if (s.dash) {
      m.EPDFAnnot_SetBorderStyle(annot, BORDER_DASHED, width);
      scratch(8, (p) => {
        f32(p, 2).set([width * 3, width * 2]);
        m.EPDFAnnot_SetBorderDashPattern(annot, p, 2);
      });
    }
    if (s.cloud) m.EPDFAnnot_SetBorderEffect(annot, 1);

    switch (s.subtype) {
      case 'highlight':
      case 'underline':
      case 'strikeout':
      case 'squiggly': {
        const q = s.quads ?? [];
        scratch(32, (p) => {
          for (let i = 0; i + 8 <= q.length; i += 8) {
            f32(p, 8).set(q.slice(i, i + 8));
            m.FPDFAnnot_AppendAttachmentPoints(annot, p);
          }
        });
        setRect(annot, quadsBounds(q));
        break;
      }
      case 'ink':
        for (const stroke of s.ink ?? []) writePoints(stroke, (p, n) => m.FPDFAnnot_AddInkStroke(annot, p, n));
        m.FPDFAnnot_SetBorder(annot, 0, 0, width);
        setRect(annot, pointsBounds((s.ink ?? []).flat(), width));
        break;
      case 'line': {
        const [x1, y1, x2, y2] = s.line!;
        scratch(16, (p) => {
          f32(p, 4).set([x1, y1, x2, y2]);
          m.EPDFAnnot_SetLine(annot, p, p + 8);
        });
        const [a, b] = s.arrows ?? [false, false];
        m.EPDFAnnot_SetLineEndings(annot, a ? LINE_END_OPEN_ARROW : LINE_END_NONE, b ? LINE_END_OPEN_ARROW : LINE_END_NONE);
        m.FPDFAnnot_SetBorder(annot, 0, 0, width);
        setRect(annot, pointsBounds(s.line!, width * 5 + 4));
        break;
      }
      case 'polygon':
      case 'polyline':
        writePoints(s.vertices!, (p, n) => m.EPDFAnnot_SetVertices(annot, p, n));
        m.FPDFAnnot_SetBorder(annot, 0, 0, width);
        setRect(annot, pointsBounds(s.vertices!, width + (s.cloud ? 8 : 0)));
        break;
      case 'freetext': {
        const f = s.font ?? { family: 'helvetica', size: 12 };
        const id = fontId(f);
        m.EPDFAnnot_SetDefaultAppearance(annot, id, f.size, s.color[0], s.color[1], s.color[2]);
        m.EPDFAnnot_SetNumberValue(annot, FONT_KEY, id);
        m.EPDFAnnot_SetTextAlignment(annot, s.align ?? 0);
        // The appearance takes the border width from /BS (default 1), not /Border, so set
        // both: 0 draws no box. A "boxed" text box adds a 1 pt border and a white /C.
        m.FPDFAnnot_SetBorder(annot, 0, 0, s.width ?? 0);
        m.EPDFAnnot_SetBorderStyle(annot, BORDER_SOLID, s.width ?? 0);
        setRect(annot, s.rect!);
        break;
      }
      case 'stamp': {
        setRect(annot, s.rect!);
        if (!s.image) throw new Error('A stamp needs an image');
        appendImage(page, annot, s.image, s.rect!);
        imageCache.set(s.id, s.image);
        return; // AppendObject already generated the appearance
      }
      default:
        // text (sticky note), square, circle
        if (s.subtype !== 'text') m.FPDFAnnot_SetBorder(annot, 0, 0, width);
        setRect(annot, s.rect!);
    }
    if (s.subtype === 'freetext' && plex && needsPlex(s.contents)) {
      // /DA keeps naming the standard font, for readers that rebuild the appearance.
      const f = s.font ?? { family: 'helvetica', size: 12 };
      setUnicodeAppearance(m, annot, plexGlyphs(), {
        rect: s.rect!,
        text: s.contents,
        size: f.size,
        color: s.color,
        opacity: s.opacity,
        fill: s.fill,
        width: s.width ?? 0,
        align: s.align ?? 0,
        bold: f.bold,
        italic: f.italic,
      });
    } else if (s.multiply) m.EPDFAnnot_GenerateAppearanceWithBlend(annot, BLEND_MULTIPLY);
    else m.EPDFAnnot_GenerateAppearance(annot);
  } catch (e) {
    // Don't leave a half-built annotation (no picture, no geometry) behind in the file.
    const index = m.FPDFPage_GetAnnotIndex(page, annot);
    m.FPDFPage_CloseAnnot(annot);
    closed = true;
    if (index >= 0) m.EPDFPage_RemoveAnnot(page, index);
    throw e;
  } finally {
    if (!closed) m.FPDFPage_CloseAnnot(annot);
  }
}

/** Describe an annotation well enough to recreate it, or undefined if this app can't. */
function readSpec(annot: number, code: number, base: Omit<AnnotSpec, 'subtype'>): AnnotSpec | undefined {
  const m = M();
  const subtype = SUBTYPE_CODES[code];
  if (!subtype || subtype === 'other') return undefined;
  const s: AnnotSpec = { ...base, subtype };
  const width = borderWidth(annot);
  const fill = getColor(annot, 1);
  if (fill) s.fill = fill;
  if (scratch(4, (p) => m.EPDFAnnot_GetBorderStyle(annot, p)) === BORDER_DASHED) s.dash = true;
  if (scratch(4, (p) => m.EPDFAnnot_GetBorderEffect(annot, p) && f32(p, 1)[0] > 0)) s.cloud = true;
  switch (subtype) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      if (!s.quads?.length) return undefined;
      break;
    case 'ink': {
      const ink: number[][] = [];
      const n = m.FPDFAnnot_GetInkListCount(annot);
      for (let i = 0; i < n; i++) {
        const count = m.FPDFAnnot_GetInkListPath(annot, i, 0, 0);
        if (count > 0) ink.push(scratch(count * 8, (p) => (m.FPDFAnnot_GetInkListPath(annot, i, p, count), [...f32(p, count * 2)])));
      }
      if (!ink.length) return undefined;
      s.ink = ink;
      s.width = width ?? 1;
      if (m.EPDFAnnot_GetBlendMode(annot) === BLEND_MULTIPLY) s.multiply = true;
      break;
    }
    case 'line': {
      const line = scratch(16, (p) => (m.FPDFAnnot_GetLine(annot, p, p + 8) ? ([...f32(p, 4)] as [number, number, number, number]) : null));
      if (!line) return undefined;
      s.line = line;
      s.width = width ?? 1;
      s.arrows = scratch(8, (p) =>
        m.EPDFAnnot_GetLineEndings(annot, p, p + 4) ? ([...u32(p, 2)].map((e) => e !== LINE_END_NONE) as [boolean, boolean]) : [false, false],
      );
      break;
    }
    case 'polygon':
    case 'polyline': {
      const n = m.FPDFAnnot_GetVertices(annot, 0, 0);
      if (n < 2) return undefined;
      s.vertices = scratch(n * 8, (p) => (m.FPDFAnnot_GetVertices(annot, p, n), [...f32(p, n * 2)]));
      s.width = width ?? 1;
      break;
    }
    case 'freetext': {
      const da = scratch(20, (p) =>
        m.EPDFAnnot_GetDefaultAppearance(annot, p, p + 4, p + 8, p + 12, p + 16) ? { size: f32(p + 4, 1)[0], color: [...u32(p + 8, 3)] as RGB } : null,
      );
      const stored = scratch(4, (p) => (m.FPDFAnnot_GetNumberValue(annot, FONT_KEY, p) ? f32(p, 1)[0] : -1));
      s.font = fontFromId(stored >= 0 ? stored : 4, da?.size || 12);
      s.fill = getColor(annot, 0) ?? null;
      if (da) s.color = da.color;
      s.align = (m.EPDFAnnot_GetTextAlignment(annot) as 0 | 1 | 2) || 0;
      s.width = width ?? 0;
      s.rect = getRect(annot);
      break;
    }
    case 'stamp':
      s.rect = getRect(annot);
      break;
    default:
      s.rect = getRect(annot);
      if (subtype !== 'text') s.width = width ?? 1;
  }
  return s;
}

function readAnnot(annot: number, pageIndex: number): AnnotInfo | null {
  const m = M();
  const code = m.FPDFAnnot_GetSubtype(annot);
  if (HIDDEN_SUBTYPES.has(code)) return null;
  const subtype = SUBTYPE_CODES[code] ?? 'other';
  const str = (key: string) => readWide((b, l) => m.FPDFAnnot_GetStringValue(annot, key, b, l));
  const nm = str('NM');
  const id = nm || `obj:${m.EPDFAnnot_GetObjectNumber(annot)}`;
  const rect = getRect(annot);
  const quads: number[] = [];
  if (m.FPDFAnnot_HasAttachmentPoints(annot)) {
    const n = m.FPDFAnnot_CountAttachmentPoints(annot);
    scratch(32, (p) => {
      for (let i = 0; i < n; i++) if (m.FPDFAnnot_GetAttachmentPoints(annot, i, p)) quads.push(...f32(p, 8));
    });
  }
  // FPDFAnnot_GetColor refuses annotations that already have an appearance stream
  // (that is, nearly all of them), so read /C and /CA with EmbedPDF's getters.
  let color = getColor(annot, 0);
  const opacity = scratch(4, (p) => (m.EPDFAnnot_GetOpacity(annot, p) ? u32(p, 1)[0] / 255 : 1));
  const contents = str('Contents');
  const author = str('T');
  const spec = readSpec(annot, code, { id, page: pageIndex, color: color ?? [0, 0, 0], opacity, contents, author, quads });
  if (spec && !spec.quads?.length) delete spec.quads;
  if (spec?.subtype === 'freetext') color = spec.color;
  // A stamp can be recreated only if its picture can be read back.
  const recreatable =
    subtype !== 'stamp' || (m.FPDFAnnot_GetObjectCount(annot) === 1 && m.FPDFPageObj_GetType(m.FPDFAnnot_GetObject(annot, 0)) === PAGEOBJ_IMAGE);
  return {
    id,
    page: pageIndex,
    subtype,
    rect,
    quads,
    color,
    opacity,
    contents,
    author,
    modified: str('M'),
    // A FreeText whose text no font we have can show would lose its appearance if rebuilt.
    editable: !!spec && recreatable && !(subtype === 'freetext' && unsavableChars(contents).length),
    spec,
  };
}

function pageAnnots(index: number): AnnotInfo[] {
  const m = M();
  return withPage(index, (page) => {
    const out: AnnotInfo[] = [];
    const n = m.FPDFPage_GetAnnotCount(page);
    for (let i = 0; i < n; i++) {
      const annot = m.FPDFPage_GetAnnot(page, i);
      if (!annot) continue;
      try {
        const info = readAnnot(annot, index);
        if (info) out.push(info);
      } finally {
        m.FPDFPage_CloseAnnot(annot);
      }
    }
    return out;
  });
}

function findAnnot(page: number, id: string): number {
  const m = M();
  const annot = id.startsWith('obj:')
    ? m.EPDFPage_GetAnnotByObjectNumber(page, Number(id.slice(4)))
    : withWide(id, (p) => m.EPDFPage_GetAnnotByName(page, p));
  // History treats this code as "this step can't run any more" and drops it, instead of
  // leaving an undo entry that fails every time.
  if (!annot) throw Object.assign(new Error('That annotation no longer exists'), { code: UNDO_GONE });
  return annot;
}

/** What undo needs to recreate an annotation, plus its object number; touches nothing. */
function describeAnnot(pageIndex: number, page: number, id: string): { spec: AnnotSpec; objnum: number } {
  const m = M();
  const annot = findAnnot(page, id);
  try {
    const info = readAnnot(annot, pageIndex);
    if (!info?.editable || !info.spec) throw new Error("This annotation can't be removed yet");
    let spec = info.spec;
    if (spec.subtype === 'stamp') {
      const image = imageCache.get(id) ?? extractImage(annot, page);
      if (!image) throw new Error("This stamp's picture can't be read, so it can't be removed");
      spec = { ...spec, image };
    }
    return { spec, objnum: m.EPDFAnnot_GetObjectNumber(annot) };
  } finally {
    m.FPDFPage_CloseAnnot(annot);
  }
}

/** Remove an annotation and its pop-up window (which would otherwise stay behind, orphaned). */
function deleteAnnotByNumber(page: number, objnum: number) {
  const m = M();
  const annot = m.EPDFPage_GetAnnotByObjectNumber(page, objnum);
  if (!annot) throw new Error("Couldn't remove the annotation");
  const popup = m.FPDFAnnot_GetLinkedAnnot(annot, 'Popup');
  const indices = [m.FPDFPage_GetAnnotIndex(page, annot)];
  if (popup) indices.push(m.FPDFPage_GetAnnotIndex(page, popup));
  if (popup) m.FPDFPage_CloseAnnot(popup);
  m.FPDFPage_CloseAnnot(annot);
  // Highest index first, so removing one doesn't shift the other. EPDFPage_RemoveAnnot also
  // drops the dictionary of one made this session, which a save would otherwise still write
  // (with its text) though nothing points at it; one from the file is left as it was.
  const [first, ...rest] = indices.filter((i) => i >= 0).sort((a, b) => b - a);
  if (first === undefined || !m.EPDFPage_RemoveAnnot(page, first)) throw new Error("Couldn't remove the annotation");
  for (const i of rest) m.EPDFPage_RemoveAnnot(page, i);
}

/** Remove an annotation; returns its full description (with the stamp image) for undo. */
function removeAnnot(pageIndex: number, page: number, id: string): AnnotSpec {
  const { spec, objnum } = describeAnnot(pageIndex, page, id);
  // Replies go with it, or their text stays in the file pointing at nothing. Each comes back
  // on undo with its own pop-up and replies. One we can't describe stays, as before.
  const replies: AnnotSpec[] = [];
  for (const replyId of replyIds(pageIndex, page, id)) {
    try {
      replies.push(removeAnnot(pageIndex, page, replyId));
    } catch {
      /* left in place */
    }
  }
  const annot = findAnnot(page, id);
  let popup: PdfRect | undefined;
  try {
    popup = popupRect(M(), annot);
  } finally {
    M().FPDFPage_CloseAnnot(annot);
  }
  deleteAnnotByNumber(page, objnum);
  // Annotations without /NM get one when recreated, so the inverse must name it.
  const named = spec.id.startsWith('obj:') ? { ...spec, id: crypto.randomUUID() } : spec;
  return { ...named, ...(popup && { popup }), ...(replies.length && { replies }) };
}

/** The ids of the annotations that reply to annotation `id`. */
function replyIds(pageIndex: number, page: number, id: string): string[] {
  const m = M();
  const annot = findAnnot(page, id);
  try {
    return replyIndices(m, page, annot).flatMap((i) => {
      const a = m.FPDFPage_GetAnnot(page, i);
      try {
        const info = readAnnot(a, pageIndex);
        return info ? [info.id] : [];
      } finally {
        m.FPDFPage_CloseAnnot(a);
      }
    });
  } finally {
    m.FPDFPage_CloseAnnot(annot);
  }
}

/** Recreate a deleted annotation with its pop-up and replies, linked as they were. */
function restoreAnnot(page: number, s: AnnotSpec) {
  const m = M();
  writeAnnot(page, s);
  if (!s.popup && !s.replies?.length) return;
  const parent = findAnnot(page, s.id);
  try {
    if (s.popup) addPopup(m, page, parent, s.popup);
    for (const r of s.replies ?? []) {
      restoreAnnot(page, r);
      const child = findAnnot(page, r.id);
      linkReply(m, child, parent);
      m.FPDFPage_CloseAnnot(child);
    }
  } finally {
    m.FPDFPage_CloseAnnot(parent);
  }
}

/** Apply new properties to an annotation; returns the old description for undo. */
/** A text box moved without any other change, its size included. */
function movedTextBox(old: AnnotSpec, next: AnnotSpec): boolean {
  if (old.subtype !== 'freetext' || next.subtype !== 'freetext' || !old.rect || !next.rect) return false;
  const size = (r: PdfRect) => [Math.round((r.right - r.left) * 100), Math.round((r.top - r.bottom) * 100)];
  const [ow, oh] = size(old.rect);
  const [nw, nh] = size(next.rect);
  if (ow !== nw || oh !== nh) return false;
  const rest = (s: AnnotSpec) => JSON.stringify({ ...s, rect: undefined, id: undefined, image: undefined });
  return rest(old) === rest(next);
}

function replaceAnnot(pageIndex: number, page: number, id: string, next: AnnotSpec): AnnotSpec {
  const m = M();
  const annot = findAnnot(page, id);
  let old: AnnotSpec | undefined;
  try {
    old = readAnnot(annot, pageIndex)?.spec;
    if (!old) throw new Error("This annotation can't be changed yet");
    if ((old.subtype === 'stamp' && next.subtype === 'stamp' && !next.image) || movedTextBox(old, next)) {
      // Moving or resizing a picture, or moving a text box: the appearance is mapped onto the
      // new rect, so there's nothing to redraw (and no old copy left behind in the file).
      setRect(annot, next.rect!);
      if (next.contents !== old.contents) withWide(next.contents, (p) => m.FPDFAnnot_SetStringValue(annot, 'Contents', p));
      if (next.opacity !== old.opacity) m.EPDFAnnot_SetOpacity(annot, Math.round(next.opacity * 255));
      withWide(pdfDate(), (p) => m.FPDFAnnot_SetStringValue(annot, 'M', p));
      return old;
    }
  } finally {
    m.FPDFPage_CloseAnnot(annot);
  }
  // Write the new one first: if that fails (a bad image, text that can't be saved) the
  // original is still there, untouched.
  const { spec: removed, objnum } = describeAnnot(pageIndex, page, id);
  const newId = removed.id.startsWith('obj:') ? crypto.randomUUID() : removed.id;
  // The pop-up and the replies belong to the annotation, not to this version of it: move them
  // over before the old one goes. (Reply indices stay valid: the new one is appended last.)
  const oldAnnot = findAnnot(page, id);
  let popup: PdfRect | undefined;
  let replies: number[] = [];
  try {
    popup = popupRect(m, oldAnnot);
    replies = replyIndices(m, page, oldAnnot);
  } finally {
    m.FPDFPage_CloseAnnot(oldAnnot);
  }
  writeAnnot(page, { ...next, id: newId, image: next.image ?? removed.image });
  if (popup || replies.length) {
    // The new one is last on the page. Not by name: it shares its /NM with the old one,
    // which is still there until the end of this function.
    const fresh = m.FPDFPage_GetAnnot(page, m.FPDFPage_GetAnnotCount(page) - 1);
    try {
      if (popup) addPopup(m, page, fresh, popup);
      for (const i of replies) {
        const r = m.FPDFPage_GetAnnot(page, i);
        linkReply(m, r, fresh);
        m.FPDFPage_CloseAnnot(r);
      }
    } finally {
      m.FPDFPage_CloseAnnot(fresh);
    }
  }
  deleteAnnotByNumber(page, objnum);
  // Keep the picture out of history entries: moves never need it.
  const before = { ...removed, id: newId };
  return before.subtype === 'stamp' ? { ...before, image: undefined } : before;
}

// ---- forms ------------------------------------------------------------------------------------------
//
// Values are typed into DOM controls on the main thread and written here when committed,
// so undo stays in the app's history rather than PDFium's.

const FORM_ACROFORM = 1;
const FORM_XFA_FOREGROUND = 3; // XFA with an AcroForm underneath, which is what we fill
const FIELD_KINDS: Record<number, FieldKind> = { 2: 'checkbox', 3: 'radio', 4: 'combo', 5: 'list', 6: 'text' };
const FIELD_READONLY = 1;
const FIELD_MULTILINE = 1 << 12;
const FIELD_PASSWORD = 1 << 13;
const FIELD_CUSTOM = 1 << 18;
const FIELD_MULTISELECT = 1 << 21;

function openForm() {
  const m = M();
  const type = m.FPDF_GetFormType(doc);
  if (type !== FORM_ACROFORM && type !== FORM_XFA_FOREGROUND) return;
  formInfo = m.PDFiumExt_OpenFormFillInfo();
  form = m.PDFiumExt_InitFormFillEnvironment(doc, formInfo);
}

function closeForm() {
  const m = M();
  if (form) m.PDFiumExt_ExitFormFillEnvironment(form);
  if (formInfo) m.PDFiumExt_CloseFormFillInfo(formInfo);
  form = 0;
  formInfo = 0;
  fieldPages = null;
}

function eachAnnot(page: number, fn: (annot: number) => void) {
  const m = M();
  const n = m.FPDFPage_GetAnnotCount(page);
  for (let i = 0; i < n; i++) {
    const annot = m.FPDFPage_GetAnnot(page, i);
    if (!annot) continue;
    try {
      fn(annot);
    } finally {
      m.FPDFPage_CloseAnnot(annot);
    }
  }
}

const fieldName = (annot: number) => readWide((b, l) => M().FPDFAnnot_GetFormFieldName(form, annot, b, l));

function readField(annot: number): FieldInfo | null {
  const m = M();
  const kind = FIELD_KINDS[m.FPDFAnnot_GetFormFieldType(form, annot)];
  if (!kind) return null;
  const flags = m.FPDFAnnot_GetFormFieldFlags(form, annot);
  const options: string[] = [];
  const selected: number[] = [];
  if (kind === 'combo' || kind === 'list') {
    const n = m.FPDFAnnot_GetOptionCount(form, annot);
    for (let k = 0; k < n; k++) {
      options.push(readWide((b, l) => m.FPDFAnnot_GetOptionLabel(form, annot, k, b, l)));
      if (m.FPDFAnnot_IsOptionSelected(form, annot, k)) selected.push(k);
    }
  }
  const isButton = kind === 'checkbox' || kind === 'radio';
  return {
    id: m.EPDFAnnot_GetObjectNumber(annot),
    name: fieldName(annot),
    kind,
    rect: getRect(annot),
    value: readWide((b, l) => m.FPDFAnnot_GetFormFieldValue(form, annot, b, l)),
    checked: isButton && m.FPDFAnnot_IsChecked(form, annot),
    onValue: isButton ? readWide((b, l) => m.FPDFAnnot_GetFormFieldExportValue(form, annot, b, l)) : '',
    options,
    selected,
    readOnly: !!(flags & FIELD_READONLY),
    multiline: kind === 'text' && !!(flags & FIELD_MULTILINE),
    password: kind === 'text' && !!(flags & FIELD_PASSWORD),
    custom: kind === 'combo' && !!(flags & FIELD_CUSTOM),
    multiple: kind === 'list' && !!(flags & FIELD_MULTISELECT),
    maxLength: kind === 'text' ? scratch(4, (p) => (m.FPDFAnnot_GetNumberValue(annot, 'MaxLen', p) ? f32(p, 1)[0] : 0)) : 0,
  };
}

function pageFields(index: number): FieldInfo[] {
  if (!form) return [];
  const out: FieldInfo[] = [];
  withPage(index, (page) =>
    eachAnnot(page, (annot) => {
      const field = readField(annot);
      if (field) out.push(field);
    }),
  );
  return out;
}

function pagesWithField(name: string): number[] {
  if (!fieldPages) {
    fieldPages = new Map();
    const count = M().FPDF_GetPageCount(doc);
    for (let p = 0; p < count; p++)
      for (const f of pageFields(p)) {
        const list = fieldPages.get(f.name) ?? [];
        if (!list.includes(p)) fieldPages.set(f.name, [...list, p]);
      }
  }
  return fieldPages.get(name) ?? [];
}

/** Write a value into a field and redraw its widgets; returns the old value and the pages touched. */
function setField(name: string, value: FieldValue): { old: FieldValue; pages: number[] } {
  const m = M();
  const pages = form ? pagesWithField(name) : [];
  if (!pages.length) throw new Error(`The form field "${name}" is no longer there`);
  const widgets = pages.flatMap(pageFields).filter((f) => f.name === name);
  const first = widgets[0];
  // Choice fields are undone by index, unless they hold typed text that matches no option.
  const old: FieldValue =
    first.kind === 'checkbox' || first.kind === 'radio'
      ? (widgets.find((w) => w.checked)?.onValue ?? 'Off')
      : (first.kind === 'list' || first.kind === 'combo') && (first.selected.length || !first.value)
        ? first.selected
        : first.value;
  // The generated appearance uses a WinAnsi font: other characters would draw as nothing.
  // Characters the field already holds are let through, so undo can put an old value back.
  if (typeof value === 'string' && (first.kind === 'text' || first.kind === 'combo')) {
    const had = new Set(first.value);
    const bad = outsideWinAnsi(value).filter((c) => !had.has(c));
    if (bad.length) throw new Error(`These characters can't be saved in this font: ${bad.join(' ')}`);
  }
  const text = (annot: number, s: string) => {
    if (!withWide(s, (p) => m.EPDFAnnot_SetFormFieldValue(form, annot, p))) throw new Error("Couldn't fill in that field");
  };

  withPage(pages[0], (page) => {
    let done = false;
    eachAnnot(page, (annot) => {
      if (done || fieldName(annot) !== name) return;
      done = true;
      if (typeof value === 'string') return text(annot, value);
      // PDFium clears a combo box only by value, and a list box only by deselecting.
      if (!value.length && first.kind === 'combo') return text(annot, '');
      // Selecting by index keeps stored values that differ from the labels.
      m.FORM_SetFocusedAnnot(form, annot);
      for (let k = 0; k < first.options.length; k++)
        if (value.includes(k) || first.multiple || !value.length) m.FORM_SetIndexSelected(form, page, k, value.includes(k));
      m.FORM_ForceToKillFocus(form);
    });
  });
  for (const p of pages)
    withPage(p, (page) =>
      eachAnnot(page, (annot) => {
        if (fieldName(annot) === name) m.EPDFAnnot_GenerateFormFieldAP(annot);
      }),
    );
  return { old, pages };
}

function flatten(): ArrayBuffer {
  const m = M();
  // Work on a copy: the open document stays editable.
  const bytes = new Uint8Array(saveDoc(doc));
  const ptr = malloc(bytes.length);
  heap().set(bytes, ptr);
  const copy = m.FPDF_LoadMemDocument(ptr, bytes.length, '');
  try {
    if (!copy) throw new Error("Password-protected PDFs can't be flattened yet");
    const count = m.FPDF_GetPageCount(copy);
    for (let i = 0; i < count; i++) {
      const page = m.FPDF_LoadPage(copy, i);
      if (!page) throw new Error(`Couldn't flatten page ${i + 1}`);
      const result = m.FPDFPage_Flatten(page, 1); // 1: as it would print; returns 0 on failure
      m.FPDF_ClosePage(page);
      if (result === 0) throw new Error(`Couldn't flatten page ${i + 1}`);
    }
    return saveDoc(copy);
  } finally {
    if (copy) m.FPDF_CloseDocument(copy);
    free(ptr);
  }
}

// ---- pages ------------------------------------------------------------------------------------------

/**
 * Deleted pages live on here so undo can put them back, annotations and all: one small
 * document per page, so one can be freed (when its undo step is gone) without shifting the
 * others, as deleting a page from a shared document would.
 */
const trashDocs = new Map<number, number>();
let nextTrash = 1;
/** Text objects taken off pages by line edits, kept for undo (see pageobjects.ts). */
const objectTrash: ObjectTrash = new Map();
const sources = new Map<number, { doc: number; ptr: number }>();
let nextSource = 1;

function layout(): PageSize[] {
  const m = M();
  const count = m.FPDF_GetPageCount(doc);
  return scratch(8, (p) => {
    const pages: PageSize[] = [];
    for (let i = 0; i < count; i++) {
      m.FPDF_GetPageSizeByIndexF(doc, i, p);
      const [width, height] = f32(p, 2);
      const label = readWide((b, l) => m.FPDF_GetPageLabel(doc, i, b, l));
      pages.push(label ? { width, height, label } : { width, height });
    }
    return pages;
  });
}

function importPages(dest: number, src: number, indices: number[], at: number) {
  const ok = scratch(indices.length * 4, (p) => {
    i32(p, indices.length).set(indices);
    return M().FPDF_ImportPagesByIndex(dest, src, p, indices.length, at);
  });
  if (!ok) throw new Error("Couldn't copy the pages");
}

/** Copy a page into its own trash document; returns its id. */
function toTrash(index: number): number {
  const t = M().FPDF_CreateNewDocument();
  try {
    importPages(t, doc, [index], 0);
  } catch (e) {
    M().FPDF_CloseDocument(t);
    throw e;
  }
  trashDocs.set(nextTrash, t);
  return nextTrash++;
}

/** Copy a trashed page back into the document at `at`. */
function fromTrash(id: number, at: number) {
  const t = trashDocs.get(id);
  if (!t) throw Object.assign(new Error("That page can't be brought back any more"), { code: UNDO_GONE });
  importPages(doc, t, [0], at);
}

function dropTrash(id: number) {
  const t = trashDocs.get(id);
  if (t) M().FPDF_CloseDocument(t);
  trashDocs.delete(id);
}

/** What undo no longer needs: History let go of every step that named it. */
function release(r: Extract<ToWorker, { type: 'release' }>) {
  const m = M();
  for (const id of r.pages) dropTrash(id);
  for (const id of r.snapshots) snapshots.delete(id);
  for (const id of r.objects) {
    for (const obj of objectTrash.get(id) ?? []) m.FPDFPageObj_Destroy(obj);
    objectTrash.delete(id);
  }
  for (const id of r.images) imageCache.delete(id);
}

/**
 * Bookmarks aimed at a page that was just deleted keep pointing at the removed page object
 * (their page index reads -1). Clear those targets, so they read as plain headings instead of
 * dead links. Named destinations can't be listed or fixed with the available PDFium calls.
 */
function clearDeadBookmarkTargets() {
  const m = M();
  let budget = 20000; // guards against cyclic bookmark trees
  const walk = (parent: number, depth: number) => {
    for (let bm = m.FPDFBookmark_GetFirstChild(doc, parent); bm && budget-- > 0; bm = m.FPDFBookmark_GetNextSibling(doc, bm)) {
      let dest = m.FPDFBookmark_GetDest(doc, bm);
      if (!dest) {
        const action = m.FPDFBookmark_GetAction(bm);
        if (action && m.FPDFAction_GetType(action) === 1) dest = m.FPDFAction_GetDest(doc, action);
      }
      if (dest && m.FPDFDest_GetDestPageIndex(doc, dest) < 0) m.EPDFBookmark_ClearTarget(bm);
      if (depth < 32) walk(bm, depth + 1);
    }
  };
  walk(0, 0);
}

function deletePages(pages: number[]): { items: { trash: number; at: number }[]; refs: PageRef[] } {
  const n = M().FPDF_GetPageCount(doc);
  const list = [...new Set(pages)].filter((p) => p >= 0 && p < n).sort((a, b) => b - a);
  if (list.length >= n) throw new Error('A document needs at least one page');
  // What points at these pages, so undo can aim it at them again (see pagerefs.ts).
  const refs = collectRefs(M(), doc, new Set(list));
  const items = list.map((p) => {
    const t = toTrash(p);
    M().FPDFPage_Delete(doc, p);
    return { trash: t, at: p };
  });
  clearDeadBookmarkTargets();
  clearRefs(M(), doc, refs);
  return { items: items.sort((a, b) => a.at - b.at), refs };
}

function cropBox(page: number): PdfRect | null {
  return scratch(16, (p) => {
    if (!M().FPDFPage_GetCropBox(page, p, p + 4, p + 8, p + 12)) return null;
    const [l, b, r, t] = f32(p, 4);
    return normRect(l, t, r, b);
  });
}

function mediaBox(page: number): PdfRect {
  return scratch(16, (p) => {
    if (!M().FPDFPage_GetMediaBox(page, p, p + 4, p + 8, p + 12)) return { left: 0, bottom: 0, right: 612, top: 792 };
    const [l, b, r, t] = f32(p, 4);
    return normRect(l, t, r, b);
  });
}

/** Ruled, squared or dotted paper for new blank pages. */
function drawPattern(page: number, w: number, h: number, pattern: PagePattern) {
  const m = M();
  if (pattern === 'blank') return;
  const step = pattern === 'lines' ? 24 : 18;
  const margin = 36;
  const stroke = (x0: number, y0: number, x1: number, y1: number) => {
    const path = m.FPDFPageObj_CreateNewPath(x0, y0);
    m.FPDFPath_LineTo(path, x1, y1);
    m.FPDFPageObj_SetStrokeColor(path, 170, 196, 230, 255);
    m.FPDFPageObj_SetStrokeWidth(path, 0.5);
    m.FPDFPath_SetDrawMode(path, 0, true);
    m.FPDFPage_InsertObject(page, path);
  };
  if (pattern === 'lines') {
    for (let y = h - margin - step; y > margin; y -= step) stroke(margin, y, w - margin, y);
  } else if (pattern === 'grid') {
    for (let y = margin; y <= h - margin; y += step) stroke(margin, y, w - margin, y);
    for (let x = margin; x <= w - margin; x += step) stroke(x, margin, x, h - margin);
  } else {
    for (let y = margin; y <= h - margin; y += step)
      for (let x = margin; x <= w - margin; x += step) {
        const dot = m.FPDFPageObj_CreateNewRect(x - 0.6, y - 0.6, 1.2, 1.2);
        m.FPDFPageObj_SetFillColor(dot, 150, 160, 175, 255);
        m.FPDFPath_SetDrawMode(dot, 1, false);
        m.FPDFPage_InsertObject(page, dot);
      }
  }
  m.FPDFPage_GenerateContent(page);
}

/** The box around everything drawn on a page, found by rendering it small. */
function contentBox(index: number): PdfRect | null {
  const m = M();
  return withPage(index, (page) => {
    const scale = 0.5;
    const w = Math.max(1, Math.round(m.FPDF_GetPageWidthF(page) * scale));
    const h = Math.max(1, Math.round(m.FPDF_GetPageHeightF(page) * scale));
    const bmp = createBitmap(w, h, 1);
    try {
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
      m.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, FPDF_ANNOT);
      if (form) m.FPDF_FFLDraw(form, bmp, page, 0, 0, w, h, 0, FPDF_ANNOT);
      const ptr = m.FPDFBitmap_GetBuffer(bmp);
      const stride = m.FPDFBitmap_GetStride(bmp);
      const px = heap();
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < h; y++) {
        const row = ptr + y * stride;
        for (let x = 0; x < w; x++) {
          const i = row + x * 4;
          if (px[i] < 245 || px[i + 1] < 245 || px[i + 2] < 245) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < 0) return null;
      // Device corners back to user space (this handles /Rotate).
      const pts = scratch(16, (p) =>
        [
          [x0, y0],
          [x1 + 1, y1 + 1],
        ].map(([dx, dy]) => {
          m.FPDF_DeviceToPage(page, 0, 0, w, h, 0, dx, dy, p, p + 8);
          return [...f64(p, 2)];
        }),
      );
      const pad = 9;
      const r = normRect(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
      const box = cropBox(page) ?? mediaBox(page);
      return {
        left: Math.max(box.left, r.left - pad),
        bottom: Math.max(box.bottom, r.bottom - pad),
        right: Math.min(box.right, r.right + pad),
        top: Math.min(box.top, r.top + pad),
      };
    } finally {
      m.FPDFBitmap_Destroy(bmp);
    }
  });
}

/** Signed documents still backed by their original bytes are saved as an update. */
function incrementalSave(): boolean {
  return fromOriginal && M().FPDF_GetSignatureCount(doc) > 0;
}

function saveDoc(d: number): ArrayBuffer {
  const m = M();
  const writer = m.PDFiumExt_OpenFileWriter();
  try {
    if (!m.PDFiumExt_SaveAsCopy(d, writer)) throw new Error('Save failed');
    const size = m.PDFiumExt_GetFileWriterSize(writer);
    return scratch(size, (ptr) => {
      m.PDFiumExt_GetFileWriterData(writer, ptr, size);
      return heap().slice(ptr, ptr + size).buffer;
    });
  } finally {
    m.PDFiumExt_CloseFileWriter(writer);
  }
}

function extract(pages: number[]): ArrayBuffer {
  const m = M();
  const out = m.FPDF_CreateNewDocument();
  try {
    importPages(out, doc, pages, 0);
    return saveDoc(out);
  } finally {
    m.FPDF_CloseDocument(out);
  }
}

/**
 * Several pages per sheet, as a new document: the pages are copied in `order` (blanks the
 * size of the first page), then PDFium draws each group of cols × rows onto one sheet.
 * Annotations aren't carried onto the sheets; flatten first to keep them.
 */
function impose(order: number[], cols: number, rows: number, width: number, height: number): ArrayBuffer {
  const m = M();
  const tmp = m.FPDF_CreateNewDocument();
  let out = 0;
  try {
    const first = scratch(8, (p) => (m.FPDF_GetPageSizeByIndexF(doc, 0, p) ? [...f32(p, 2)] : [612, 792]));
    let n = 0;
    for (let i = 0; i < order.length; ) {
      if (order[i] < 0) {
        m.FPDF_ClosePage(m.FPDFPage_New(tmp, n++, first[0], first[1]));
        i++;
        continue;
      }
      // Copy runs of real pages in one call.
      const run: number[] = [];
      while (i < order.length && order[i] >= 0) run.push(order[i++]);
      importPages(tmp, doc, run, n);
      n += run.length;
    }
    out = m.FPDF_ImportNPagesToOne(tmp, width, height, cols, rows);
    if (!out) throw new Error("Couldn't lay out the pages");
    return saveDoc(out);
  } finally {
    if (out) m.FPDF_CloseDocument(out);
    m.FPDF_CloseDocument(tmp);
  }
}

function loadSource(bytes: Uint8Array): { id: number; pages: number } {
  const m = M();
  const ptr = malloc(bytes.length);
  heap().set(bytes, ptr);
  const d = m.FPDF_LoadMemDocument(ptr, bytes.length, '');
  if (!d) {
    free(ptr);
    throw new Error(m.FPDF_GetLastError() === ERR_PASSWORD ? "Password-protected PDFs can't be inserted yet" : "That file isn't a PDF, or it is damaged");
  }
  const id = nextSource++;
  sources.set(id, { doc: d, ptr });
  return { id, pages: m.FPDF_GetPageCount(d) };
}

// Importing a page back doesn't reconnect its widgets to the form (radio buttons stop
// working and other apps no longer see fields), so documents with forms undo a page
// delete from a copy of the whole file.
const snapshots = new Map<number, Uint8Array>();
let nextSnapshot = 1;

function takeSnapshot(): number {
  snapshots.set(nextSnapshot, new Uint8Array(saveDoc(doc)));
  return nextSnapshot++;
}

/** Swap in a snapshot. Unlike load(), keeps what other undo steps rely on. */
function restoreSnapshot(id: number) {
  const m = M();
  const bytes = snapshots.get(id);
  if (!bytes) throw new Error("That page can't be brought back any more");
  const ptr = malloc(bytes.length);
  heap().set(bytes, ptr);
  const next = m.FPDF_LoadMemDocument(ptr, bytes.length, docPassword);
  if (!next) {
    free(ptr);
    throw new Error("Couldn't bring the page back");
  }
  closeForm();
  // Kept text objects belong to the old document and can't move to the new one, so undoing
  // a text edit made before this point reports that it can't be undone any more.
  emptyObjectTrash(m, objectTrash);
  const fontPtrs = dropFonts();
  m.FPDF_CloseDocument(doc);
  fontPtrs.forEach(free);
  free(docPtr);
  doc = next;
  docPtr = ptr;
  fromOriginal = false;
  openForm();
  snapshots.delete(id);
}

function closeExtras() {
  const m = M();
  snapshots.clear();
  for (const s of sources.values()) {
    m.FPDF_CloseDocument(s.doc);
    free(s.ptr);
  }
  sources.clear();
  for (const t of trashDocs.values()) m.FPDF_CloseDocument(t);
  trashDocs.clear();
  // Before the document closes: the objects still point at its fonts.
  emptyObjectTrash(m, objectTrash);
  imageCache.clear();
}

// ---- edits --------------------------------------------------------------------------------------------

/**
 * Check page numbers before an operation changes anything: a stale index (the page was
 * deleted since the request was made) would otherwise throw halfway and leave some pages
 * changed and others not, with no inverse to undo it.
 */
function checkPages(pages: number[], count = M().FPDF_GetPageCount(doc)) {
  for (const p of pages)
    if (!Number.isInteger(p) || p < 0 || p >= count) throw new Error("That page isn't in the document any more");
}

/**
 * Fonts for OCR text: Helvetica for what WinAnsi can encode (nothing embedded, since the text is
 * invisible), the bundled Plex as a Unicode (CID) font for the rest, so Polish or Czech words
 * keep every letter. Plex is embedded once per document, like an installed font.
 */
function ocrFonts() {
  const m = M();
  let helv = 0;
  return {
    fontFor(text: string): number {
      const f = outsideWinAnsi(text).length ? plexFont() : null;
      return f || (helv ||= m.FPDFText_LoadStandardFont(doc, 'Helvetica'));
    },
    close() {
      if (helv) m.FPDFFont_Close(helv);
    },
  };
}

/** The bundled Plex as an embedded Unicode (CID) font in this document, or null before it loaded. */
function plexFont(): number | null {
  if (!plex) return null;
  const key = faceKey('IBMPlexSans', false, false);
  if (!fontBytes.has(key)) fontBytes.set(key, plex.bytes);
  return installedFont('IBMPlexSans', false, false);
}

/** Body text objects on each page (artifacts such as our watermarks and page numbers left out). */
function textCounts(pages: number[]): number[] {
  return pages.map((p) => withPage(p, (page) => bodyTextCount(M(), page)));
}

type Applied = { inverse: EditOp; pages: number[]; layout?: PageSize[]; content?: boolean };

/**
 * Ops on one page applied in order as one step. If one fails, those already applied are taken
 * back (newest first), so the page is as it was. The inverse undoes them newest first.
 */
function applyBatch(page: number, ops: EditOp[]): Applied {
  const inverses: EditOp[] = [];
  try {
    for (const o of ops) inverses.push(apply(o).inverse);
  } catch (e) {
    for (let i = inverses.length - 1; i >= 0; i--) {
      try {
        apply(inverses[i]);
      } catch {
        // Nothing more can be done for this one; the rest still go back.
      }
    }
    throw e;
  }
  return { inverse: { type: 'batch', page, ops: inverses.reverse() }, pages: [page], content: true };
}

function apply(op: EditOp): Applied {
  const m = M();
  if (op.type === 'setField') changed.forms = true;
  else if (op.type === 'addAnnot' || op.type === 'removeAnnot' || op.type === 'setAnnot' || op.type === 'updateAnnot' || op.type === 'setLink') changed.annots = true;
  else changed.pages = true;
  // After page operations every page may have moved: report the new layout.
  const all = () => {
    textCache.clear();
    fieldPages = null;
    const l = layout();
    return { pages: l.map((_, i) => i), layout: l };
  };
  switch (op.type) {
    case 'addAnnot': {
      const a = op.annot;
      // Recreating an annotation that had no /NM: give it one so it can be found again.
      const id = a.id.startsWith('obj:') ? crypto.randomUUID() : a.id;
      withPage(a.page, (page) => restoreAnnot(page, { ...a, id }));
      return { inverse: { type: 'removeAnnot', page: a.page, id }, pages: [a.page] };
    }
    case 'removeAnnot': {
      const spec = withPage(op.page, (page) => removeAnnot(op.page, page, op.id));
      return { inverse: { type: 'addAnnot', annot: spec }, pages: [op.page] };
    }
    case 'setAnnot': {
      const old = withPage(op.page, (page) => replaceAnnot(op.page, page, op.id, op.annot));
      return { inverse: { type: 'setAnnot', page: op.page, id: old.id, annot: old }, pages: [op.page] };
    }
    case 'updateAnnot':
      return withPage(op.page, (page) => {
        const annot = findAnnot(page, op.id);
        let before: AnnotInfo | null;
        try {
          before = readAnnot(annot, op.page);
        } catch (e) {
          m.FPDFPage_CloseAnnot(annot);
          throw e;
        }
        const c = op.changes;
        const old: typeof c = {};
        if (c.contents !== undefined) old.contents = before?.contents ?? '';
        if (c.color) old.color = before?.color ?? [255, 225, 77];
        if (c.opacity !== undefined) old.opacity = before?.opacity ?? 1;
        const restyle = !!c.color || c.opacity !== undefined;
        const inverse: EditOp = { type: 'updateAnnot', page: op.page, id: op.id, changes: old };
        const isMarkup = !!before && ['highlight', 'underline', 'strikeout', 'squiggly'].includes(before.subtype);
        if (restyle && !isMarkup && before?.spec) {
          // Other types keep colour in several places (/DA, /IC, the picture), so rebuild them.
          m.FPDFPage_CloseAnnot(annot);
          const next: AnnotSpec = { ...before.spec, ...(c.color ? { color: c.color } : {}), ...(c.opacity !== undefined ? { opacity: c.opacity } : {}) };
          if (c.contents !== undefined) next.contents = c.contents;
          replaceAnnot(op.page, page, op.id, next);
          return { inverse, pages: [op.page] };
        }
        try {
          if (restyle) setColor(annot, c.color ?? old.color!, c.opacity ?? before?.opacity ?? 1);
          if (c.contents !== undefined) withWide(c.contents, (p) => m.FPDFAnnot_SetStringValue(annot, 'Contents', p));
          withWide(pdfDate(), (p) => m.FPDFAnnot_SetStringValue(annot, 'M', p));
          if (restyle) m.EPDFAnnot_GenerateAppearance(annot);
        } finally {
          m.FPDFPage_CloseAnnot(annot);
        }
        return { inverse, pages: [op.page] };
      });
    case 'setField': {
      const { old, pages } = setField(op.name, op.value);
      return { inverse: { type: 'setField', name: op.name, value: old }, pages };
    }
    case 'rotatePages':
      checkPages(op.pages);
      for (const p of op.pages) withPage(p, (page) => m.FPDFPage_SetRotation(page, (m.FPDFPage_GetRotation(page) + op.quarterTurns) % 4));
      return { inverse: { type: 'rotatePages', pages: op.pages, quarterTurns: (4 - op.quarterTurns) as 1 | 2 | 3 }, ...all() };
    case 'reorderPages': {
      checkPages(op.order);
      if (new Set(op.order).size !== op.order.length) throw new Error("The new page order isn't valid");
      // Move pages one at a time into place; `cur` tracks which original page is where.
      const cur = op.order.map((_, i) => i);
      op.order.forEach((target, i) => {
        const pos = cur.indexOf(target);
        if (pos === i) return;
        const ok = scratch(4, (p) => {
          i32(p, 1)[0] = pos;
          return m.FPDF_MovePages(doc, p, 1, i);
        });
        if (!ok) throw new Error("Couldn't move the pages");
        cur.splice(i, 0, cur.splice(pos, 1)[0]);
      });
      const inverse = new Array<number>(op.order.length);
      op.order.forEach((orig, i) => (inverse[orig] = i));
      return { inverse: { type: 'reorderPages', order: inverse }, ...all() };
    }
    case 'deletePages': {
      const snapshot = form ? takeSnapshot() : 0;
      const { items, refs } = deletePages(op.pages);
      const inverse: EditOp = snapshot
        ? { type: 'restoreSnapshot', id: snapshot, deleted: items.map((i) => i.at) }
        : { type: 'restorePages', items, refs };
      return { inverse, ...all() };
    }
    case 'restoreSnapshot':
      restoreSnapshot(op.id);
      return { inverse: { type: 'deletePages', pages: op.deleted }, ...all() };
    case 'restorePages': {
      const items = [...op.items].sort((a, b) => a.at - b.at);
      for (const it of items) fromTrash(it.trash, it.at);
      if (op.refs?.length) restoreRefs(m, doc, op.refs);
      return { inverse: { type: 'deletePages', pages: items.map((i) => i.at) }, ...all() };
    }
    case 'duplicatePages': {
      const list = [...new Set(op.pages)].sort((a, b) => a - b);
      // The copies' widgets would look like fields but not work as ones.
      if (list.some((p) => pageFields(p).length)) throw new Error("Pages with form fields can't be duplicated yet");
      // Copy via the trash document: importing a document into itself isn't reliable.
      for (let k = list.length - 1; k >= 0; k--) {
        const t = toTrash(list[k]);
        try {
          fromTrash(t, list[k] + 1);
        } finally {
          dropTrash(t); // only a stepping stone here: nothing undoes from it
        }
      }
      return { inverse: { type: 'deletePages', pages: list.map((p, k) => p + k + 1) }, ...all() };
    }
    case 'insertBlankPages':
      if (!Number.isInteger(op.at) || op.at < 0 || op.at > m.FPDF_GetPageCount(doc)) throw new Error("That place in the document doesn't exist any more");
      for (let i = 0; i < op.count; i++) {
        const page = m.FPDFPage_New(doc, op.at + i, op.width, op.height);
        if (!page) throw new Error("Couldn't add a page");
        try {
          drawPattern(page, op.width, op.height, op.pattern);
        } finally {
          m.FPDF_ClosePage(page);
        }
      }
      return { inverse: { type: 'deletePages', pages: Array.from({ length: op.count }, (_, i) => op.at + i) }, ...all() };
    case 'insertPages': {
      const src = sources.get(op.source);
      if (!src) throw new Error('That document is no longer open');
      checkPages(op.pages, m.FPDF_GetPageCount(src.doc));
      if (!Number.isInteger(op.at) || op.at < 0 || op.at > m.FPDF_GetPageCount(doc)) throw new Error("That place in the document doesn't exist any more");
      importPages(doc, src.doc, op.pages, op.at);
      return { inverse: { type: 'deletePages', pages: op.pages.map((_, i) => op.at + i) }, ...all() };
    }
    case 'cropPages': {
      checkPages(op.pages);
      const old = op.pages.map((p, i) =>
        withPage(p, (page) => {
          const before = cropBox(page);
          const r = op.boxes[i] ?? mediaBox(page);
          m.FPDFPage_SetCropBox(page, r.left, r.bottom, r.right, r.top);
          return before;
        }),
      );
      return { inverse: { type: 'cropPages', pages: op.pages, boxes: old }, ...all() };
    }
    case 'widenPages': {
      checkPages(op.pages);
      // Both boxes grow, because readers clip the crop box to the media box.
      const old = op.pages.map((p) =>
        withPage(p, (page) => {
          const media = mediaBox(page);
          const crop = cropBox(page);
          const rotation = (m.FPDFPage_GetRotation(page) & 3) as Rotation;
          const shown = crop ?? media;
          const by = (rotation % 2 ? shown.top - shown.bottom : shown.right - shown.left) * op.fraction;
          const wm = widenRight(media, rotation, by);
          m.FPDFPage_SetMediaBox(page, wm.left, wm.bottom, wm.right, wm.top);
          if (crop) {
            const wc = widenRight(crop, rotation, by);
            m.FPDFPage_SetCropBox(page, wc.left, wc.bottom, wc.right, wc.top);
          }
          return { media, crop };
        }),
      );
      return { inverse: { type: 'setPageBoxes', pages: op.pages, media: old.map((o) => o.media), crop: old.map((o) => o.crop) }, ...all() };
    }
    case 'setLink': {
      checkPages([op.page]);
      const inv = withPage(op.page, (page) => applySetLink(m, doc, page, op));
      // Links come with the page's text data, so that is what must be read again.
      return { inverse: { type: 'setLink', page: op.page, ...inv }, pages: [op.page], content: true };
    }
    case 'addWatermark':
    case 'removeWatermark': {
      checkPages(op.pages);
      const adding = op.type === 'addWatermark';
      const done: number[] = [];
      try {
        for (const p of op.pages) {
          withPage(p, (page) => (adding ? addWatermark(m, doc, page, op.spec) : removeWatermark(m, page, op.spec.id)));
          done.push(p);
        }
      } catch (e) {
        // Take back what was already drawn, so a failure halfway leaves no partial watermark.
        if (adding) for (const p of done) withPage(p, (page) => removeWatermark(m, page, op.spec.id));
        throw e;
      }
      // Text watermarks are text: search must read these pages again.
      for (const p of op.pages) textCache.delete(p);
      const inverse: EditOp = { type: adding ? 'removeWatermark' : 'addWatermark', pages: op.pages, spec: op.spec };
      return { inverse, pages: op.pages, content: true };
    }
    case 'addOcrText':
    case 'removeOcrText': {
      checkPages(op.pages);
      if (op.words.length !== op.pages.length) throw new Error("The recognised words don't match the pages");
      const adding = op.type === 'addOcrText';
      const done: number[] = [];
      const fonts = ocrFonts();
      try {
        op.pages.forEach((p, i) => {
          withPage(p, (page) => (adding ? addOcrText(m, doc, page, op.id, op.words[i], fonts.fontFor) : removeWatermark(m, page, op.id)));
          done.push(p);
        });
      } catch (e) {
        if (adding) for (const p of done) withPage(p, (page) => removeWatermark(m, page, op.id));
        throw e;
      } finally {
        fonts.close();
      }
      for (const p of op.pages) textCache.delete(p);
      const inverse: EditOp = { ...op, type: adding ? 'removeOcrText' : 'addOcrText' };
      return { inverse, pages: op.pages, content: true };
    }
    case 'addAttachment':
      addAttachment(m, doc, op.name, op.data);
      return { inverse: { type: 'removeAttachment', name: op.name }, pages: [] };
    case 'removeAttachment': {
      const data = removeAttachment(m, doc, op.name);
      return { inverse: { type: 'addAttachment', name: op.name, data }, pages: [] };
    }
    case 'setMeta':
      return { inverse: { type: 'setMeta', values: setMeta(m, doc, op.values) }, pages: [] };
    case 'addPageStamps':
    case 'removePageStamps': {
      checkPages(op.pages);
      if (op.texts.length !== op.pages.length) throw new Error("The page texts don't match the pages");
      const adding = op.type === 'addPageStamps';
      const done: number[] = [];
      try {
        op.pages.forEach((p, i) => {
          withPage(p, (page) => (adding ? addPageStamps(m, doc, page, op.style, op.texts[i]) : removeWatermark(m, page, op.style.id)));
          done.push(p);
        });
      } catch (e) {
        if (adding) for (const p of done) withPage(p, (page) => removeWatermark(m, page, op.style.id));
        throw e;
      }
      for (const p of op.pages) textCache.delete(p);
      const inverse: EditOp = { ...op, type: adding ? 'removePageStamps' : 'addPageStamps' };
      return { inverse, pages: op.pages, content: true };
    }
    case 'reflowParagraph': {
      checkPages([op.page]);
      // Planned against the page as it is now, then applied as ordinary line ops.
      return applyBatch(op.page, withPage(op.page, (page) => planReflow(m, doc, page, op, () => crypto.randomUUID())));
    }
    case 'batch':
      checkPages([op.page]);
      return applyBatch(op.page, op.ops);
    case 'addPageText':
    case 'removePageText': {
      const { inverse } = withPage(op.page, (page) =>
        op.type === 'addPageText' ? applyAddPageText(m, doc, page, op, plexFont) : applyRemovePageText(m, page, op),
      );
      textCache.delete(op.page);
      return { inverse, pages: [op.page], content: true };
    }
    case 'addTextLine':
    case 'removeTextLine': {
      const { inverse } = withPage(op.page, (page) => (op.type === 'addTextLine' ? applyAddTextLine(m, doc, page, op) : applyRemoveTextLine(m, page, op)));
      textCache.delete(op.page);
      return { inverse, pages: [op.page], content: true };
    }
    case 'setLineText':
    case 'restoreLine': {
      const { inverse } = withPage(op.page, (page) => applyLineOp(m, doc, page, op, objectTrash, undefined, installedFont));
      // The page's own text changed, not just its annotations: search must read it again.
      textCache.delete(op.page);
      return { inverse, pages: [op.page], content: true };
    }
    case 'transformObjects':
    case 'deleteObjects':
    case 'restoreObjects': {
      const { inverse } = withPage(op.page, (page) => applyObjectOp(m, page, op, objectTrash));
      // A form XObject can hold text, so moving or deleting one can change what search finds.
      textCache.delete(op.page);
      return { inverse, pages: [op.page], content: true };
    }
    case 'setPageBoxes': {
      checkPages(op.pages);
      if (op.media.length < op.pages.length) throw new Error("The page sizes don't match the pages");
      const old = op.pages.map((p, i) =>
        withPage(p, (page) => {
          const before = { media: mediaBox(page), crop: cropBox(page) };
          const r = op.media[i];
          m.FPDFPage_SetMediaBox(page, r.left, r.bottom, r.right, r.top);
          // There's no call to remove a crop box; one equal to the media box looks the same.
          const c = op.crop[i] ?? r;
          m.FPDFPage_SetCropBox(page, c.left, c.bottom, c.right, c.top);
          return before;
        }),
      );
      return { inverse: { type: 'setPageBoxes', pages: op.pages, media: old.map((o) => o.media), crop: old.map((o) => o.crop) }, ...all() };
    }
  }
}

// ---- task queue ----------------------------------------------------------------------------------

interface Task {
  reqId: number;
  priority: number;
  run: () => void;
}
const queue: Task[] = [];
let pumping = false;

// A MessageChannel yields without setTimeout's 4 ms clamp.
const tickChannel = new MessageChannel();
const yieldThen = (fn: () => void) => {
  tickChannel.port1.onmessage = fn;
  tickChannel.port2.postMessage(null);
};

function enqueue(task: Task) {
  queue.push(task);
  if (pumping) return;
  pumping = true;
  yieldThen(function step() {
    if (!queue.length) {
      pumping = false;
      return;
    }
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].priority < queue[best].priority) best = i;
    const task = queue.splice(best, 1)[0];
    try {
      // Without a document the task would otherwise vanish and its request never settle.
      if (doc) task.run();
      else fail(task.reqId, new Error('No document is open'));
    } catch (e) {
      fail(task.reqId, e);
    }
    yieldThen(step);
  });
}

/** Split long work across pages into queue tasks so rendering can interleave. */
function chunked(reqId: number, priority: number, pages: number, perChunk: number, work: (from: number, to: number, last: boolean) => void) {
  const next = (from: number) =>
    enqueue({
      reqId,
      priority,
      run: () => {
        const to = Math.min(pages, from + perChunk);
        work(from, to, to >= pages);
        if (to < pages) next(to);
      },
    });
  next(0);
}

function search(reqId: number, query: string, opts: FindOptions, limit: number) {
  const pages = M().FPDF_GetPageCount(doc);
  let found = 0;
  chunked(reqId, 5e8, pages, 8, (from, to, last) => {
    const matches: SearchMatch[] = [];
    for (let p = from; p < to && found < limit; p++) {
      const text = pageText(p);
      for (const i of findAll(text, query, opts, limit - found)) {
        const cs = Math.max(0, i - 40);
        const context = text.slice(cs, i + query.length + 60).replace(/[\r\n]+/g, ' ');
        matches.push({ page: p, start: i, length: query.length, context, contextStart: i - cs });
        found++;
      }
    }
    const done = last || found >= limit;
    post({ type: 'searchProgress', reqId, matches, pagesDone: to, done });
    if (done) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].reqId === reqId) queue.splice(i, 1);
  });
}

// ---- messages ---------------------------------------------------------------------------------------

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  const reqId = 'reqId' in msg ? msg.reqId : undefined;
  try {
    await ready;
  } catch (e) {
    // PDFium failed to start: say so, instead of leaving the request waiting forever.
    if (reqId !== undefined) fail(reqId, new Error(`The PDF engine couldn't start: ${(e as Error)?.message ?? e}`));
    return;
  }
  try {
    handle(msg);
  } catch (e) {
    // Anything the per-message handlers didn't catch (e.g. a stale document handle).
    if (reqId !== undefined) fail(reqId, e);
  }
};

function handle(msg: ToWorker) {
  const now = (reqId: number, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'password' || code === UNDO_GONE) post({ type: 'error', reqId, message: (e as Error).message, code });
      else fail(reqId, e);
    }
  };
  switch (msg.type) {
    case 'open':
      queue.length = 0;
      now(msg.reqId, () => post({ type: 'opened', reqId: msg.reqId, pages: load(new Uint8Array(msg.data), ''), ...docSafety(M(), doc), encrypted: M().EPDF_IsEncrypted(doc) }));
      break;
    case 'unlock':
      now(msg.reqId, () => {
        if (!pendingBytes) throw new Error('No document is waiting for a password');
        post({ type: 'opened', reqId: msg.reqId, pages: load(pendingBytes, msg.password), ...docSafety(M(), doc), encrypted: M().EPDF_IsEncrypted(doc) });
      });
      break;
    case 'close':
      closeDoc();
      break;
    case 'addFont':
      fontBytes.set(msg.key, msg.data);
      break;
    case 'release':
      // Edits run as their message arrives, so every step this frees has already run.
      if (doc) release(msg);
      break;
    case 'render':
      enqueue({
        reqId: msg.reqId,
        priority: msg.priority,
        run: () => {
          const bitmap = render(msg);
          post({ type: 'rendered', reqId: msg.reqId, page: msg.page, bitmap }, [bitmap]);
        },
      });
      break;
    case 'pageData':
      // Text and links are needed for interaction, so they jump ahead of most renders.
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => {
          const data = pageData(msg.page);
          post({ type: 'pageData', reqId: msg.reqId, data }, [data.boxes.buffer]);
        },
      });
      break;
    case 'annots':
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => post({ type: 'annots', reqId: msg.reqId, annots: pageAnnots(msg.page) }),
      });
      break;
    case 'textRuns':
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => {
          const runs = withPage(msg.page, (page) => listTextRuns(M(), page));
          post({ type: 'textRuns', reqId: msg.reqId, runs, knownChars: knownCharsOf(runs) });
        },
      });
      break;
    case 'pageObjects':
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => post({ type: 'pageObjects', reqId: msg.reqId, objects: withPage(msg.page, (page) => listObjects(M(), page)) }),
      });
      break;
    case 'annotSpecs':
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => {
          // One that can't be described exactly (not editable here) is left out of the copy.
          const specs = withPage(msg.page, (page) =>
            msg.ids.flatMap((id) => {
              try {
                return [describeAnnot(msg.page, page, id).spec];
              } catch {
                return [];
              }
            }),
          );
          post({ type: 'annotSpecs', reqId: msg.reqId, specs });
        },
      });
      break;
    case 'allAnnots': {
      const all: AnnotInfo[] = [];
      chunked(msg.reqId, 6e8, M().FPDF_GetPageCount(doc), 10, (from, to, last) => {
        for (let p = from; p < to; p++) all.push(...pageAnnots(p));
        if (last) post({ type: 'annots', reqId: msg.reqId, annots: all });
      });
      break;
    }
    case 'fields':
      enqueue({
        reqId: msg.reqId,
        priority: -2e9,
        run: () => post({ type: 'fields', reqId: msg.reqId, fields: pageFields(msg.page) }),
      });
      break;
    case 'flatten':
      now(msg.reqId, () => {
        const data = flatten();
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      });
      break;
    case 'outline':
      now(msg.reqId, () => post({ type: 'outline', reqId: msg.reqId, items: doc ? outline() : [] }));
      break;
    case 'search':
      if (!doc) post({ type: 'searchProgress', reqId: msg.reqId, matches: [], pagesDone: 0, done: true });
      else search(msg.reqId, msg.query, { caseSensitive: msg.caseSensitive, wholeWord: msg.wholeWord }, msg.limit);
      break;
    case 'cancel': {
      const ids = new Set(msg.reqIds);
      for (let i = queue.length - 1; i >= 0; i--) if (ids.has(queue[i].reqId)) queue.splice(i, 1);
      break;
    }
    case 'apply':
      now(msg.reqId, () => post({ type: 'applied', reqId: msg.reqId, ...apply(msg.op) }));
      break;
    case 'save':
      now(msg.reqId, () => {
        const data = incrementalSave() ? (saveIncremental(M(), doc).buffer as ArrayBuffer) : saveDoc(doc);
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      });
      break;
    case 'saveMode':
      now(msg.reqId, () => post({ type: 'saveMode', reqId: msg.reqId, incremental: incrementalSave(), ...changed, mdp: docMdp(M(), doc) }));
      break;
    case 'extract':
      now(msg.reqId, () => {
        const data = extract(msg.pages);
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      });
      break;
    case 'docInfo':
      now(msg.reqId, () => post({ type: 'docInfo', reqId: msg.reqId, info: { attachments: listAttachments(M(), doc), meta: getMeta(M(), doc), scripts: scriptCount(M(), doc) } }));
      break;
    case 'attachment':
      now(msg.reqId, () => {
        const data = readAttachment(M(), doc, msg.name);
        post({ type: 'attachment', reqId: msg.reqId, data }, [data.buffer]);
      });
      break;
    case 'impose':
      now(msg.reqId, () => {
        const data = impose(msg.order, msg.cols, msg.rows, msg.width, msg.height);
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      });
      break;
    case 'resize':
      now(msg.reqId, () => {
        const out = resizeDocument(M(), doc, msg.width, msg.height);
        try {
          const data = saveDoc(out);
          post({ type: 'saved', reqId: msg.reqId, data }, [data]);
        } finally {
          M().FPDF_CloseDocument(out);
        }
      });
      break;
    case 'loadSource':
      now(msg.reqId, () => post({ type: 'source', reqId: msg.reqId, ...loadSource(new Uint8Array(msg.data)) }));
      break;
    case 'pageImage':
      enqueue({
        reqId: msg.reqId,
        priority: 7e8, // after what's on screen
        run: () => {
          const { canvas, width, height } = pageImage(msg);
          // Encoding is asynchronous, so other queued work carries on meanwhile.
          canvas
            .convertToBlob({ type: msg.format, quality: msg.quality })
            .then((blob) => post({ type: 'image', reqId: msg.reqId, blob, width, height }))
            .catch((e) => fail(msg.reqId, e));
        },
      });
      break;
    case 'contentBoxes':
      now(msg.reqId, () => post({ type: 'rects', reqId: msg.reqId, rects: msg.pages.map(contentBox) }));
      break;
    case 'textCounts':
      now(msg.reqId, () => post({ type: 'counts', reqId: msg.reqId, counts: textCounts(msg.pages) }));
      break;
  }
}
