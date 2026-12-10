// WASM memory helpers shared by the PDFium worker and the Node test kit.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';

export interface WasmMem {
  malloc(n: number): number;
  free(p: number): void;
  /** Run fn with a zeroed scratch buffer of `bytes` bytes, freed afterwards. */
  scratch<T>(bytes: number, fn: (p: number) => T): T;
  /** Read `chars` UTF-16 code units starting at `ptr`. */
  utf16(ptr: number, chars: number): string;
  /** Typed views over WASM memory; fresh on every call because growth replaces the buffer. */
  f32(ptr: number, n: number): Float32Array;
  u32(ptr: number, n: number): Uint32Array;
}

export function createMem(m: WrappedPdfiumModule): WasmMem {
  // The heap view is looked up on every access: WASM memory growth replaces it.
  const heap = () => (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const malloc = (n: number): number => {
    const p = m.pdfium.wasmExports.malloc(n);
    // A null pointer would otherwise be written to at address 0, corrupting WASM memory.
    if (!p && n > 0) throw new Error('Not enough memory to do that (the PDF engine ran out of space)');
    return p;
  };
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
    f32: (ptr, n) => new Float32Array(heap().buffer, ptr, n),
    u32: (ptr, n) => new Uint32Array(heap().buffer, ptr, n),
    utf16(ptr, chars) {
      return new TextDecoder('utf-16le').decode(heap().subarray(ptr, ptr + chars * 2));
    },
  };
}
