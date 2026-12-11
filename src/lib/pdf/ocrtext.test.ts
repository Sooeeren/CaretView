// OCR end to end, without the browser: a text page is rasterised into an image-only "scan",
// Tesseract (the same bundled models the app serves) reads it, and the words are written back
// as invisible text. Then the page must be searchable where the words are printed, look exactly
// as before, and lose every added object on undo, also on a /Rotate 90 page.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createWorker, type Worker } from 'tesseract.js';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, openDoc, renderPage, saveDoc, scratch, withWide } from './testkit';
import { addOcrText, bodyTextCount } from './ocrtext';
import { addWatermark, removeWatermark } from './watermark';
import { layoutWords, type OcrWord, type TessPage } from '../ocr/layout';
import type { PageGeometry, Rotation } from './coords';

const DPI_SCALE = 300 / 72;
const langPath = fileURLToPath(new URL('../../../static/ocr/lang', import.meta.url));

let m: WrappedPdfiumModule;
let tess: Worker;
beforeAll(async () => {
  m = await loadPdfium();
  tess = await createWorker('eng', 1, { langPath, cacheMethod: 'none', gzip: true });
  await tess.setParameters({ user_defined_dpi: '300' });
}, 60_000);
afterAll(async () => {
  await tess?.terminate();
});

// ---- helpers -----------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(type, 4, 'latin1');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** PDFium's BGRA render as an RGB PNG, the kind of picture the app hands Tesseract. */
function png(bgra: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = y * (w * 3 + 1) + 1 + x * 3;
      raw[d] = bgra[s + 2];
      raw[d + 1] = bgra[s + 1];
      raw[d + 2] = bgra[s];
    }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}

/** Render a page as shown (after /Rotate) at `scale` px per point; BGRA. */
function render(page: number, scale: number) {
  const w = Math.round(m.FPDF_GetPageWidthF(page) * scale);
  const h = Math.round(m.FPDF_GetPageHeightF(page) * scale);
  return { px: renderPage(m, page, w, h), w, h };
}

/**
 * A one-page image-only PDF showing `page`'s 300 dpi render: a "scan". With `sideways` the
 * picture is stored turned a quarter and /Rotate 90 shows it upright, as scanners do it.
 */
function scanOf(page: number, sideways = false): number {
  const { px, w, h } = render(page, DPI_SCALE);
  const pw = m.FPDF_GetPageWidthF(page);
  const ph = m.FPDF_GetPageHeightF(page);
  const doc = m.FPDF_CreateNewDocument();
  const out = sideways ? m.FPDFPage_New(doc, 0, ph, pw) : m.FPDFPage_New(doc, 0, pw, ph);
  const img = m.FPDFPageObj_NewImageObj(doc);
  const bmp = m.FPDFBitmap_Create(w, h, 0);
  const buf = m.FPDFBitmap_GetBuffer(bmp);
  heap(m).set(px, buf);
  m.FPDFImageObj_SetBitmap(0, 0, img, bmp);
  m.FPDFBitmap_Destroy(bmp);
  // Shown at /Rotate 90, user (x, y) appears at (y, x) from the top left: the picture's right
  // edge runs up the page and its top is at x = 0.
  if (sideways) m.FPDFPageObj_Transform(img, 0, pw, -ph, 0, ph, 0);
  else m.FPDFPageObj_Transform(img, pw, 0, 0, ph, 0, 0);
  m.FPDFPage_InsertObject(out, img);
  m.FPDFPage_GenerateContent(out);
  if (sideways) m.FPDFPage_SetRotation(out, 1);
  m.FPDF_ClosePage(out);
  return doc;
}

function geometry(page: number): PageGeometry {
  return scratch(m, 16, (p) => {
    m.FPDFPage_GetMediaBox(page, p, p + 4, p + 8, p + 12);
    const [l, b, r, t] = Array.from(new Float32Array(heap(m).buffer, p, 4));
    return { box: { left: l, bottom: b, right: r, top: t }, rotation: (m.FPDFPage_GetRotation(page) & 3) as Rotation };
  });
}

async function ocr(page: number): Promise<OcrWord[]> {
  const { px, w, h } = render(page, DPI_SCALE);
  const r = await tess.recognize(png(px, w, h), {}, { blocks: true });
  return layoutWords(r.data as unknown as TessPage, geometry(page), DPI_SCALE);
}

const helvetica = (doc: number) => {
  const f = m.FPDFText_LoadStandardFont(doc, 'Helvetica');
  return () => f;
};

function pageText(page: number): string {
  const tp = m.FPDFText_LoadPage(page);
  try {
    const n = m.FPDFText_CountChars(tp);
    if (n <= 0) return '';
    return scratch(m, (n + 1) * 2, (p) => {
      m.FPDFText_GetText(tp, 0, n, p);
      return m.pdfium.UTF16ToString(p);
    });
  } finally {
    m.FPDFText_ClosePage(tp);
  }
}

type Box = { left: number; bottom: number; right: number; top: number };

/** The box (user space) around the first match of `query`; null if not found. */
function findBox(page: number, query: string): Box | null {
  const tp = m.FPDFText_LoadPage(page);
  try {
    return withWide(m, query, (q) => {
      const h = m.FPDFText_FindStart(tp, q, 0, 0);
      try {
        if (!m.FPDFText_FindNext(h)) return null;
        const start = m.FPDFText_GetSchResultIndex(h);
        const count = m.FPDFText_GetSchCount(h);
        let l = Infinity, b = Infinity, r = -Infinity, t = -Infinity;
        scratch(m, 32, (p) => {
          for (let i = start; i < start + count; i++) {
            m.FPDFText_GetCharBox(tp, i, p, p + 8, p + 16, p + 24);
            const [cl, cr, cb, ct] = Array.from(new Float64Array(heap(m).buffer, p, 4));
            if (cr <= cl) continue; // a space has no box
            l = Math.min(l, cl);
            r = Math.max(r, cr);
            b = Math.min(b, cb);
            t = Math.max(t, ct);
          }
        });
        return { left: l, bottom: b, right: r, top: t };
      } finally {
        m.FPDFText_FindClose(h);
      }
    });
  } finally {
    m.FPDFText_ClosePage(tp);
  }
}

/** How much of `a` lies inside `b`. */
const covered = (a: Box, b: Box) => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
  return w <= 0 || h <= 0 ? 0 : (w * h) / ((a.right - a.left) * (a.top - a.bottom));
};

// ---- tests -------------------------------------------------------------------------------

describe('OCR text layer', () => {
  const word = readFileSync(new URL('./fixtures/real/word.pdf', import.meta.url));

  for (const sideways of [false, true]) {
    it(`makes a scan searchable where the words are printed${sideways ? ' (/Rotate 90)' : ''}`, async () => {
      const src = openDoc(m, new Uint8Array(word));
      const srcPage = m.FPDF_LoadPage(src.doc, 0);
      const want = findBox(srcPage, 'quick brown');
      expect(want).not.toBeNull();

      const doc = scanOf(srcPage, sideways);
      const page = m.FPDF_LoadPage(doc, 0);
      expect(pageText(page)).toBe('');
      const before = render(page, 1).px;

      const words = await ocr(page);
      expect(addOcrText(m, doc, page, 'ocr-1', words, helvetica(doc))).toBe(words.length);

      // Words come out with spaces between them, in reading order.
      const text = pageText(page).replace(/\s+/g, ' ');
      expect(text).toContain('Quarterly report for the garden club');
      expect(text).toContain('The quick brown fox jumps over the lazy dog.');

      // A search hit sits on the printed words. The rotated scan's user space is the original's
      // turned a quarter, so there the hit must run down the page instead.
      const got = findBox(page, 'quick brown');
      expect(got).not.toBeNull();
      if (!sideways) {
        expect(covered(want!, got!)).toBeGreaterThan(0.6);
        expect(covered(got!, want!)).toBeGreaterThan(0.6);
      } else expect(got!.top - got!.bottom).toBeGreaterThan(got!.right - got!.left);

      // Invisible: the page looks exactly as before.
      expect(Buffer.compare(Buffer.from(render(page, 1).px), Buffer.from(before))).toBe(0);

      // It survives a save and reopen.
      m.FPDF_ClosePage(page);
      const saved = openDoc(m, saveDoc(m, doc));
      const reopened = m.FPDF_LoadPage(saved.doc, 0);
      expect(pageText(reopened).replace(/\s+/g, ' ')).toContain('quick brown fox');
      m.FPDF_ClosePage(reopened);
      saved.close();

      // Undo takes every added object away again.
      const again = m.FPDF_LoadPage(doc, 0);
      expect(removeWatermark(m, again, 'ocr-1')).toBe(words.length);
      expect(pageText(again)).toBe('');
      expect(m.FPDFPage_CountObjects(again)).toBe(1);
      m.FPDF_ClosePage(again);
      m.FPDF_CloseDocument(doc);
      m.FPDF_ClosePage(srcPage);
      src.close();
    }, 60_000);
  }

  it('places words where they are printed, at their size', async () => {
    const src = openDoc(m, new Uint8Array(word));
    const srcPage = m.FPDF_LoadPage(src.doc, 0);
    const doc = scanOf(srcPage);
    const page = m.FPDF_LoadPage(doc, 0);
    const words = await ocr(page);
    for (const t of ['fox', 'Quarterly', 'paragraph']) {
      const w = words.find((x) => x.text === t)!;
      const want = findBox(srcPage, t)!;
      expect(w, t).toBeDefined();
      expect(Math.abs(w.x - want.left), t).toBeLessThan(1.5);
      expect(Math.abs(w.width - (want.right - want.left)) / (want.right - want.left), t).toBeLessThan(0.1);
    }
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
    m.FPDF_ClosePage(srcPage);
    src.close();
  }, 60_000);

  it('keeps letters outside WinAnsi when written in an embedded Unicode font', () => {
    const doc = m.FPDF_CreateNewDocument();
    const page = m.FPDFPage_New(doc, 0, 612, 792);
    const plex = readFileSync(new URL('./fonts/IBMPlexSans-Regular.ttf', import.meta.url));
    const ptr = m.pdfium.wasmExports.malloc(plex.length);
    heap(m).set(plex, ptr);
    const font = m.FPDFText_LoadFont(doc, ptr, plex.length, 2, true);
    const words: OcrWord[] = [
      { text: 'Zażółć', x: 72, y: 700, width: 60, size: 12, space: true },
      { text: 'gęślą', x: 136, y: 700, width: 50, size: 12, space: false },
    ];
    expect(addOcrText(m, doc, page, 'pl', words, () => font)).toBe(2);
    expect(pageText(page).trim()).toBe('Zażółć gęślą');
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
    m.pdfium.wasmExports.free(ptr);
  });

  it('counts our own watermark on a scan as no text, so it can still be read', async () => {
    const src = openDoc(m, new Uint8Array(word));
    const srcPage = m.FPDF_LoadPage(src.doc, 0);
    expect(bodyTextCount(m, srcPage)).toBeGreaterThan(0);
    const doc = scanOf(srcPage);
    const page = m.FPDF_LoadPage(doc, 0);
    addWatermark(m, doc, page, { id: 'wm', text: 'DRAFT', color: [200, 0, 0], opacity: 0.3, scale: 0.8, angle: 45 });
    expect(pageText(page)).toContain('DRAFT');
    expect(bodyTextCount(m, page)).toBe(0);
    const words = await ocr(page);
    addOcrText(m, doc, page, 'ocr', words, helvetica(doc));
    expect(bodyTextCount(m, page)).toBe(words.length);
    m.FPDF_ClosePage(page);
    m.FPDF_CloseDocument(doc);
    m.FPDF_ClosePage(srcPage);
    src.close();
  }, 60_000);
});
