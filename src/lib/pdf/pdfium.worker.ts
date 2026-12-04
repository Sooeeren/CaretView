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
  AnnotSubtype,
  EditOp,
  FromWorker,
  LinkInfo,
  MarkupSubtype,
  OutlineItem,
  PageData,
  PageSize,
  PdfRect,
  RGB,
  SearchMatch,
  ToWorker,
} from './protocol';
import type { Rotation } from './coords';

const FPDF_ANNOT = 0x01;
const FPDF_LCD_TEXT = 0x02;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // output RGBA instead of BGRA
const FPDF_ANNOT_FLAG_PRINT = 1 << 2;
const ERR_PASSWORD = 4;

const SUBTYPE_CODES: Record<number, AnnotSubtype> = {
  1: 'text',
  3: 'freetext',
  4: 'line',
  5: 'square',
  6: 'circle',
  9: 'highlight',
  10: 'underline',
  11: 'squiggly',
  12: 'strikeout',
  13: 'stamp',
  15: 'ink',
};
const MARKUP_CODES: Record<MarkupSubtype, number> = { highlight: 9, underline: 10, squiggly: 11, strikeout: 12 };
const HIDDEN_SUBTYPES = new Set([2, 16, 20]); // link, popup, form widget

let lib: WrappedPdfiumModule | null = null;
let doc = 0;
let docPtr = 0; // PDFium reads from this buffer for the document's lifetime
let pendingBytes: Uint8Array | null = null; // kept while waiting for a password
const textCache = new Map<number, string>();

const ready = (async () => {
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  lib = await init({ wasmBinary });
  lib.PDFiumExt_Init();
})();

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
const malloc = (n: number) => M().pdfium.wasmExports.malloc(n);
const free = (p: number) => M().pdfium.wasmExports.free(p);

/** Run fn with a zeroed scratch buffer of `bytes` bytes. */
function scratch<T>(bytes: number, fn: (ptr: number) => T): T {
  const p = malloc(bytes);
  heap().fill(0, p, p + bytes);
  try {
    return fn(p);
  } finally {
    free(p);
  }
}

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
  try {
    return fn(page);
  } finally {
    M().FPDF_ClosePage(page);
  }
}

// ---- document --------------------------------------------------------------------------

function closeDoc() {
  if (!lib) return;
  if (doc) lib.FPDF_CloseDocument(doc);
  if (docPtr) free(docPtr);
  doc = 0;
  docPtr = 0;
  pendingBytes = null;
  textCache.clear();
  queue.length = 0;
}

function load(bytes: Uint8Array, password: string): PageSize[] {
  const m = M();
  if (doc) m.FPDF_CloseDocument(doc);
  if (docPtr) free(docPtr);
  docPtr = malloc(bytes.length);
  heap().set(bytes, docPtr);
  doc = m.FPDF_LoadMemDocument(docPtr, bytes.length, password);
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
  const count = m.FPDF_GetPageCount(doc);
  return scratch(8, (p) => {
    const pages: PageSize[] = [];
    for (let i = 0; i < count; i++) {
      m.FPDF_GetPageSizeByIndexF(doc, i, p);
      const [width, height] = f32(p, 2);
      pages.push({ width, height });
    }
    return pages;
  });
}

// ---- rendering ---------------------------------------------------------------------------

function render(job: Extract<ToWorker, { type: 'render' }>): ImageBitmap {
  const m = M();
  const { width: w, height: h, region } = job;
  return withPage(job.page, (page) => {
    const bmp = m.FPDFBitmap_Create(w, h, 1);
    try {
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
      const flags = FPDF_ANNOT | FPDF_LCD_TEXT | FPDF_REVERSE_BYTE_ORDER;
      if (region) {
        // Draw the full-size page shifted so only this tile lands in the bitmap.
        m.FPDF_RenderPageBitmap(bmp, page, -region.x, -region.y, region.fullWidth, region.fullHeight, 0, flags);
      } else {
        m.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, flags);
      }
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

function extractText(page: number, withBoxes: boolean) {
  const m = M();
  const tp = m.FPDFText_LoadPage(page);
  if (!tp) return { text: '', boxes: new Float32Array(0) };
  try {
    const n = m.FPDFText_CountChars(tp);
    const boxes = new Float32Array(withBoxes ? n * 4 : 0);
    let text = '';
    scratch(16, (p) => {
      for (let i = 0; i < n; i++) {
        const u = m.FPDFText_GetUnicode(tp, i);
        // Keep exactly one UTF-16 unit per char so indices line up with boxes.
        text += u > 0xffff ? '�' : String.fromCharCode(u);
        if (withBoxes && m.FPDFText_GetLooseCharBox(tp, i, p)) {
          const [l, t, r, b] = f32(p, 4); // FS_RECTF: left, top, right, bottom
          boxes.set([l, Math.min(b, t), r, Math.max(b, t)], i * 4);
        }
      }
    });
    return { text, boxes };
  } finally {
    m.FPDFText_ClosePage(tp);
  }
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
      links.push({ rects: [{ left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) }], ...target });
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
    const { text, boxes } = extractText(page, true);
    textCache.set(index, text);
    const tp = M().FPDFText_LoadPage(page);
    try {
      return { geometry, text, boxes, links: pageLinks(page, tp) };
    } finally {
      if (tp) M().FPDFText_ClosePage(tp);
    }
  });
}

function pageText(index: number) {
  let t = textCache.get(index);
  if (t === undefined) {
    t = withPage(index, (page) => extractText(page, false).text);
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

function pdfDate(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function readAnnot(annot: number, pageIndex: number): AnnotInfo | null {
  const m = M();
  const code = m.FPDFAnnot_GetSubtype(annot);
  if (HIDDEN_SUBTYPES.has(code)) return null;
  const subtype = SUBTYPE_CODES[code] ?? 'other';
  const str = (key: string) => readWide((b, l) => m.FPDFAnnot_GetStringValue(annot, key, b, l));
  const nm = str('NM');
  const id = nm || `obj:${m.EPDFAnnot_GetObjectNumber(annot)}`;
  const rect = scratch(16, (p) => {
    m.FPDFAnnot_GetRect(annot, p);
    const [l, t, r, b] = f32(p, 4);
    return { left: Math.min(l, r), bottom: Math.min(b, t), right: Math.max(l, r), top: Math.max(b, t) };
  });
  const quads: number[] = [];
  if (m.FPDFAnnot_HasAttachmentPoints(annot)) {
    const n = m.FPDFAnnot_CountAttachmentPoints(annot);
    scratch(32, (p) => {
      for (let i = 0; i < n; i++) if (m.FPDFAnnot_GetAttachmentPoints(annot, i, p)) quads.push(...f32(p, 8));
    });
  }
  // FPDFAnnot_GetColor refuses annotations that already have an appearance stream
  // (that is, nearly all of them), so read /C and /CA with EmbedPDF's getters.
  const { color, opacity } = scratch(12, (p) => {
    const color = m.EPDFAnnot_GetColor(annot, 0, p, p + 4, p + 8) ? ([...u32(p, 3)] as RGB) : null;
    const opacity = m.EPDFAnnot_GetOpacity(annot, p) ? u32(p, 1)[0] / 255 : 1;
    return { color, opacity };
  });
  const isMarkup = code in { 9: 1, 10: 1, 11: 1, 12: 1 };
  return {
    id,
    page: pageIndex,
    subtype,
    rect,
    quads,
    color,
    opacity,
    contents: str('Contents'),
    author: str('T'),
    modified: str('M'),
    editable: isMarkup && quads.length >= 8,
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
  if (!annot) throw new Error('That annotation no longer exists');
  return annot;
}

// Writes /C and /CA directly; FPDFAnnot_SetColor fails once an appearance exists.
// Callers regenerate the appearance afterwards.
function setColor(annot: number, color: RGB, opacity: number) {
  const m = M();
  m.EPDFAnnot_SetColor(annot, 0, color[0], color[1], color[2]);
  m.EPDFAnnot_SetOpacity(annot, Math.round(Math.max(0, Math.min(1, opacity)) * 255));
}

function quadsBounds(q: number[]): PdfRect {
  const xs = q.filter((_, i) => i % 2 === 0);
  const ys = q.filter((_, i) => i % 2 === 1);
  return { left: Math.min(...xs), bottom: Math.min(...ys), right: Math.max(...xs), top: Math.max(...ys) };
}

function apply(op: EditOp): { inverse: EditOp; pages: number[] } {
  const m = M();
  switch (op.type) {
    case 'addAnnot': {
      const a = op.annot;
      // Recreating an annotation that had no /NM: give it one so it can be found again.
      const id = a.id.startsWith('obj:') ? crypto.randomUUID() : a.id;
      withPage(a.page, (page) => {
        const annot = m.FPDFPage_CreateAnnot(page, MARKUP_CODES[a.subtype]);
        if (!annot) throw new Error("Couldn't create the annotation");
        try {
          scratch(32, (p) => {
            for (let i = 0; i + 8 <= a.quads.length; i += 8) {
              f32(p, 8).set(a.quads.slice(i, i + 8));
              m.FPDFAnnot_AppendAttachmentPoints(annot, p);
            }
          });
          const r = quadsBounds(a.quads);
          scratch(16, (p) => {
            f32(p, 4).set([r.left, r.top, r.right, r.bottom]); // FS_RECTF order
            m.FPDFAnnot_SetRect(annot, p);
          });
          setColor(annot, a.color, a.opacity);
          m.FPDFAnnot_SetFlags(annot, FPDF_ANNOT_FLAG_PRINT);
          const date = pdfDate();
          for (const [k, v] of [
            ['NM', id],
            ['Contents', a.contents],
            ['T', a.author],
            ['M', date],
            ['CreationDate', date],
          ])
            if (v) withWide(v, (p) => m.FPDFAnnot_SetStringValue(annot, k, p));
          m.EPDFAnnot_GenerateAppearance(annot);
        } finally {
          m.FPDFPage_CloseAnnot(annot);
        }
      });
      return { inverse: { type: 'removeAnnot', page: a.page, id }, pages: [a.page] };
    }
    case 'removeAnnot': {
      return withPage(op.page, (page) => {
        const annot = findAnnot(page, op.id);
        const info = readAnnot(annot, op.page);
        const index = m.FPDFPage_GetAnnotIndex(page, annot);
        m.FPDFPage_CloseAnnot(annot);
        if (!info?.editable || !info.color) throw new Error("This annotation can't be removed yet");
        if (!m.FPDFPage_RemoveAnnot(page, index)) throw new Error("Couldn't remove the annotation");
        return {
          inverse: {
            type: 'addAnnot',
            annot: {
              id: info.id,
              page: op.page,
              subtype: info.subtype as MarkupSubtype,
              quads: info.quads,
              color: info.color,
              opacity: info.opacity,
              contents: info.contents,
              author: info.author,
            },
          },
          pages: [op.page],
        };
      });
    }
    case 'updateAnnot': {
      return withPage(op.page, (page) => {
        const annot = findAnnot(page, op.id);
        try {
          const before = readAnnot(annot, op.page)!;
          const old: typeof op.changes = {};
          const c = op.changes;
          if (c.color || c.opacity !== undefined) {
            old.color = before.color ?? [255, 225, 77];
            old.opacity = before.opacity;
            setColor(annot, c.color ?? old.color, c.opacity ?? before.opacity);
          }
          if (c.contents !== undefined) {
            old.contents = before.contents;
            withWide(c.contents, (p) => m.FPDFAnnot_SetStringValue(annot, 'Contents', p));
          }
          withWide(pdfDate(), (p) => m.FPDFAnnot_SetStringValue(annot, 'M', p));
          if (c.color || c.opacity !== undefined) m.EPDFAnnot_GenerateAppearance(annot);
          return { inverse: { type: 'updateAnnot', page: op.page, id: op.id, changes: old }, pages: [op.page] };
        } finally {
          m.FPDFPage_CloseAnnot(annot);
        }
      });
    }
  }
}

function save(): ArrayBuffer {
  const m = M();
  const writer = m.PDFiumExt_OpenFileWriter();
  try {
    if (!m.PDFiumExt_SaveAsCopy(doc, writer)) throw new Error('Save failed');
    const size = m.PDFiumExt_GetFileWriterSize(writer);
    return scratch(size, (ptr) => {
      m.PDFiumExt_GetFileWriterData(writer, ptr, size);
      return heap().slice(ptr, ptr + size).buffer;
    });
  } finally {
    m.PDFiumExt_CloseFileWriter(writer);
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
      if (doc) task.run();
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

function search(reqId: number, query: string, caseSensitive: boolean, limit: number) {
  const needle = caseSensitive ? query : query.toLowerCase();
  const pages = M().FPDF_GetPageCount(doc);
  let found = 0;
  chunked(reqId, 5e8, pages, 8, (from, to, last) => {
    const matches: SearchMatch[] = [];
    for (let p = from; p < to && found < limit; p++) {
      const text = pageText(p);
      const hay = caseSensitive ? text : text.toLowerCase();
      for (let i = hay.indexOf(needle); i >= 0 && found < limit; i = hay.indexOf(needle, i + needle.length)) {
        const cs = Math.max(0, i - 40);
        const context = text.slice(cs, i + needle.length + 60).replace(/[\r\n]+/g, ' ');
        matches.push({ page: p, start: i, length: needle.length, context, contextStart: i - cs });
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
  await ready;
  const now = (reqId: number, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'password') post({ type: 'error', reqId, message: (e as Error).message, code: 'password' });
      else fail(reqId, e);
    }
  };
  switch (msg.type) {
    case 'open':
      queue.length = 0;
      now(msg.reqId, () => post({ type: 'opened', reqId: msg.reqId, pages: load(new Uint8Array(msg.data), '') }));
      break;
    case 'unlock':
      now(msg.reqId, () => {
        if (!pendingBytes) throw new Error('No document is waiting for a password');
        post({ type: 'opened', reqId: msg.reqId, pages: load(pendingBytes, msg.password) });
      });
      break;
    case 'close':
      closeDoc();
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
    case 'allAnnots': {
      const all: AnnotInfo[] = [];
      chunked(msg.reqId, 6e8, M().FPDF_GetPageCount(doc), 10, (from, to, last) => {
        for (let p = from; p < to; p++) all.push(...pageAnnots(p));
        if (last) post({ type: 'annots', reqId: msg.reqId, annots: all });
      });
      break;
    }
    case 'outline':
      now(msg.reqId, () => post({ type: 'outline', reqId: msg.reqId, items: doc ? outline() : [] }));
      break;
    case 'search':
      if (!doc) post({ type: 'searchProgress', reqId: msg.reqId, matches: [], pagesDone: 0, done: true });
      else search(msg.reqId, msg.query, msg.caseSensitive, msg.limit);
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
        const data = save();
        post({ type: 'saved', reqId: msg.reqId, data }, [data]);
      });
      break;
  }
};
