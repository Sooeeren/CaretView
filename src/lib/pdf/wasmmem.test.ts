import { describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem } from './wasmmem';

// A fake module whose allocator is out of memory.
const fake = (ptr: number) =>
  ({ pdfium: { wasmExports: { malloc: () => ptr, free: () => {} }, HEAPU8: new Uint8Array(16) } }) as unknown as WrappedPdfiumModule;

describe('createMem', () => {
  it('throws a readable error instead of handing out a null pointer', () => {
    const mem = createMem(fake(0));
    expect(() => mem.malloc(100)).toThrow(/Not enough memory/);
    expect(() => mem.scratch(100, () => 1)).toThrow(/Not enough memory/);
  });
  it('passes real pointers through', () => {
    expect(createMem(fake(8)).malloc(4)).toBe(8);
  });
});
