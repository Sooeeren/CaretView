// Recognize Text: reads scanned pages with Tesseract and returns the words to lay over them.
//
// Each page is drawn at 300 dpi by the PDF worker, then read by tesseract.js in Web Workers of
// its own, so the main thread only passes messages along. Everything it loads (worker, engine,
// language models) is served by the app from /ocr/ (scripts/copy-ocr.ts): nothing is fetched
// from the internet, as tesseract.js would by default.
import type Tesseract from 'tesseract.js';
import type { PdfEngine } from '../pdf/engine';
import { layoutWords, textRectsInView, type OcrWord, type TessPage } from './layout';

/** Bundled languages (scripts/copy-ocr.ts copies the same codes). */
export const OCR_LANGS = [
  { code: 'eng', name: 'English' },
  { code: 'deu', name: 'German' },
  { code: 'fra', name: 'French' },
  { code: 'spa', name: 'Spanish' },
  { code: 'ita', name: 'Italian' },
  { code: 'por', name: 'Portuguese' },
  { code: 'nld', name: 'Dutch' },
] as const;

/** Tesseract reads best at about 300 dpi; more costs time without gaining accuracy. */
const DPI = 300;
/** A poster-sized page would make a picture too big for the worker's memory: cap it. */
const MAX_PIXELS = 40e6;

// A tiny module using a SIMD instruction (as wasm-feature-detect checks): older WebKitGTK on
// Linux has no wasm SIMD and needs the plain build.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

export interface OcrProgress {
  /** Pages finished. */
  done: number;
  total: number;
  /** 0 to 1 across the whole run, including pages being read. */
  fraction: number;
}

export interface OcrResult {
  pages: number[];
  words: OcrWord[][];
  /** Pages read that had text of their own: only words outside it (in pictures) were kept. */
  hadText: number;
}

export class OcrCancelled extends Error {
  constructor(readonly partial: OcrResult) {
    super('Text recognition was cancelled');
  }
}

/**
 * Read `pages` in `langs` (e.g. ['eng', 'deu']). Resolves with the words per page, in the order
 * given; pages without any recognised word are left out. `signal` stops the run: it then
 * rejects with OcrCancelled carrying the pages already read.
 */
export async function recognizePages(
  engine: PdfEngine,
  pages: number[],
  langs: string[],
  onProgress: (p: OcrProgress) => void,
  signal: AbortSignal,
): Promise<OcrResult> {
  const { createWorker } = await import('tesseract.js');
  const root = new URL('/ocr/', location.href).href;
  const corePath = `${root}${WebAssembly.validate(SIMD_PROBE) ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js'}`;
  const progress = new Map<number, number>(); // page → 0..1
  const report = () => {
    let sum = 0;
    for (const v of progress.values()) sum += v;
    onProgress({ done: results.size, total: pages.length, fraction: pages.length ? sum / pages.length : 1 });
  };
  const results = new Map<number, OcrWord[]>();
  let hadText = 0;
  const result = (): OcrResult => {
    const done = pages.filter((p) => results.get(p)?.length);
    return { pages: done, words: done.map((p) => results.get(p)!), hadText };
  };

  const workers: Tesseract.Worker[] = [];
  let cancelled = false;
  let ended = false;
  let reqIds: number[] = [];
  // Settles the run early: on Stop, or on an error inside a tesseract.js worker, which it
  // reports through errorHandler instead of rejecting the job that was waiting on it.
  let fail!: (e: unknown) => void;
  const failed = new Promise<never>((_, reject) => (fail = reject));
  failed.catch(() => {});
  const stop = () => {
    cancelled = true;
    engine.cancel(reqIds);
    fail(new Error('stopped'));
  };

  // Two readers on machines with cores to spare: each holds a model and a page picture.
  const cores = navigator.hardwareConcurrency || 2;
  const count = Math.min(pages.length, cores >= 6 ? 2 : 1);
  const plainLangs = Array.from(langs, String); // not a Svelte proxy: postMessage can't clone one
  const queue = [...pages];

  async function reader() {
    let current = -1;
    const w = await createWorker(plainLangs, 1 /* LSTM only */, {
      workerPath: `${root}worker.min.js`,
      corePath,
      langPath: `${root}lang`,
      cacheMethod: 'none',
      gzip: true,
      workerBlobURL: false,
      errorHandler: (e: unknown) => fail(new Error(`Text recognition failed: ${e instanceof Error ? e.message : String(e)}`)),
      logger: (m) => {
        if (current >= 0 && m.status === 'recognizing text') {
          progress.set(current, m.progress);
          report();
        }
      },
    });
    if (ended) return void w.terminate(); // the run was stopped while this one started
    workers.push(w);
    await w.setParameters({ user_defined_dpi: String(DPI) });
    for (let page = queue.shift(); page !== undefined && !cancelled; page = queue.shift()) {
      const { geometry, boxes } = await engine.pageData(page);
      const { box } = geometry;
      const pts = Math.max(1, (box.right - box.left) * (box.top - box.bottom));
      const scale = Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / pts));
      const job = engine.pageImage(page, scale, { annots: false, format: 'image/png' });
      reqIds.push(job.reqId);
      const { blob, width } = await job.promise;
      reqIds = reqIds.filter((r) => r !== job.reqId);
      if (cancelled) return;
      current = page;
      const r = await w.recognize(blob, {}, { blocks: true });
      // Pixels per point actually drawn (the size was rounded to whole pixels).
      const shown = geometry.rotation % 2 ? box.top - box.bottom : box.right - box.left;
      // Pages with text of their own are read for the words in their pictures: words lying on
      // the page's text are left out, so search doesn't find them twice.
      const existing = textRectsInView(boxes, geometry, width / shown);
      if (existing.length) hadText++;
      results.set(page, layoutWords(r.data as unknown as TessPage, geometry, width / shown, existing));
      progress.set(page, 1);
      report();
    }
  }

  signal.addEventListener('abort', stop);
  try {
    if (signal.aborted) stop();
    await Promise.race([Promise.all(Array.from({ length: count }, reader)), failed]);
  } catch (e) {
    if (!cancelled) throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    ended = true;
    void Promise.allSettled(workers.map((w) => w.terminate()));
  }
  if (cancelled) throw new OcrCancelled(result());
  return result();
}
