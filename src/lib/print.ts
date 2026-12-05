// Printing. The worker draws each page as a picture at printer resolution (encoding it
// off the main thread); the pictures go into a print-only part of the page, and the
// system print dialog (WebView2's on Windows) prints just that. Each page prints on a
// sheet of its own size, so landscape and mixed-size documents come out right.

import { CancelledError, type PdfEngine } from './pdf/engine';

export interface PrintOptions {
  pages: number[];
  /** Comments, highlights, ink and other marks. Form field values always print. */
  annots: boolean;
  dpi: number;
}

const ROOT_ID = 'print-root';

function cleanup() {
  const root = document.getElementById(ROOT_ID);
  if (!root) return;
  for (const img of root.querySelectorAll('img')) URL.revokeObjectURL(img.src);
  root.remove();
}

/**
 * Render the pages, then open the print dialog. Calls onProgress after each page.
 * Rejects with CancelledError if `signal` aborts while pages are being prepared.
 */
export async function printPages(engine: PdfEngine, opts: PrintOptions, onProgress: (done: number) => void, signal: AbortSignal) {
  cleanup();
  const scale = opts.dpi / 72;
  const root = document.createElement('div');
  root.id = ROOT_ID;
  const sizes = new Set<string>();
  let reqId = -1;
  const onAbort = () => engine.cancel([reqId]);
  signal.addEventListener('abort', onAbort);
  try {
    for (const [i, page] of opts.pages.entries()) {
      if (signal.aborted) throw new CancelledError();
      const job = engine.pageImage(page, scale, { annots: opts.annots });
      reqId = job.reqId;
      const { blob, width, height } = await job.promise;
      // Sheet size in points, from the picture actually drawn (rotation included).
      const w = +(width / scale).toFixed(2);
      const h = +(height / scale).toFixed(2);
      const name = `s${Math.round(w * 10)}x${Math.round(h * 10)}`;
      sizes.add(`@page ${name} { size: ${w}pt ${h}pt; margin: 0; }`);
      const sheet = document.createElement('div');
      sheet.className = 'print-sheet';
      sheet.style.cssText = `page: ${name}; width: ${w}pt; height: ${h}pt;`;
      const img = new Image();
      img.alt = '';
      img.src = URL.createObjectURL(blob);
      sheet.append(img);
      root.append(sheet);
      onProgress(i + 1);
    }
  } catch (e) {
    for (const img of root.querySelectorAll('img')) URL.revokeObjectURL(img.src);
    throw e;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  const style = document.createElement('style');
  style.textContent = [...sizes].join('\n');
  root.prepend(style);
  document.body.append(root);
  // Every picture must be decoded before the print preview takes its snapshot.
  await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
  addEventListener('afterprint', cleanup, { once: true });
  window.print();
}
