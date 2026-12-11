// Copies what OCR needs out of node_modules into static/ocr/, so the app serves it itself and
// never fetches it from a CDN (tesseract.js's default). Runs before dev, build, check and test.
//
// - worker.min.js: tesseract.js's Web Worker.
// - tesseract-core-*-lstm.{js,wasm}: the engine, with and without wasm SIMD (ocr.ts picks one;
//   older WebKitGTK on Linux has no SIMD). LSTM-only builds: the legacy engine isn't used.
// - lang/<code>.traineddata.gz: the "best_int" models, the accurate ones, integer-quantized.
//
// The output is generated, so it is git-ignored.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The languages bundled with the app; src/lib/ocr/langs.ts lists the same codes. */
const OCR_LANGS = ['eng', 'deu', 'fra', 'spa', 'ita', 'por', 'nld'];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (p: string) => resolve(root, 'node_modules', p);
const out = resolve(root, 'static', 'ocr');

const files: [string, string][] = [
  [nm('tesseract.js/dist/worker.min.js'), 'worker.min.js'],
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm'].flatMap((n): [string, string][] => [
    [nm(`tesseract.js-core/${n}.js`), `${n}.js`],
    [nm(`tesseract.js-core/${n}.wasm`), `${n}.wasm`],
  ]),
  ...OCR_LANGS.map((l): [string, string] => [nm(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`), `lang/${l}.traineddata.gz`]),
];

let copied = 0;
for (const [from, to] of files) {
  const dest = resolve(out, to);
  if (!existsSync(from)) throw new Error(`copy-ocr: ${from} is missing; run npm install`);
  const src = statSync(from);
  if (existsSync(dest)) {
    const d = statSync(dest);
    if (d.size === src.size && d.mtimeMs >= src.mtimeMs) continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(from, dest);
  copied++;
}
if (copied) console.log(`copy-ocr: ${copied} file(s) copied to static/ocr`);
