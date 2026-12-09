// WASM memory helpers shared by the PDFium worker and the Node test kit.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';

export interface WasmMem {
  malloc(n: number): number;
  free(p: number): void;
  /** Run fn with a zeroed scratch buffer of `bytes` bytes, freed afterwards. */
  scratch<T>(bytes: number, fn: (p: number) => T): T;
  /** Read `chars` UTF-16 code units starting at `ptr`. */
  utf16(ptr: number, chars: number): string;
}

export function createMem(m: WrappedPdfiumModule): WasmMem {
  // The heap view is looked up on every access: WASM memory growth replaces it.
  const heap = () => (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const malloc = (n: number): number => m.pdfium.wasmExports.malloc(n);
  const free = (p: number): void => {
    m.pdfium.wasmExports.free(p);
  };
  return {
    malloc,
    free,
    scratch<T>(bytes: number, fn: (p: number) => T): T {
      const p = malloc(bytes);
      heap().fill(0, p, p + bytes);
      try {
        return fn(p);
      } finally {
        free(p);
      }
    },
    utf16(ptr, chars) {
      return new TextDecoder('utf-16le').decode(heap().subarray(ptr, ptr + chars * 2));
    },
  };
}
