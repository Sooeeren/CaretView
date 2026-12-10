import { describe, expect, it } from 'vitest';
import { NO_DOC } from './tab.svelte';

describe('NO_DOC', () => {
  it('reads like an empty document', () => {
    expect(NO_DOC.pages).toEqual([]);
    expect(NO_DOC.selection).toBeNull();
    expect(NO_DOC.selectedAnnot).toBeNull();
  });

  it('ignores writes, so the shared instance cannot carry state between "no document" moments', () => {
    NO_DOC.selection = { page: 1, start: 0, end: 3 };
    NO_DOC.selectedAnnot = { page: 0, id: 'x' };
    NO_DOC.contentEditWarned = true;
    expect(NO_DOC.selection).toBeNull();
    expect(NO_DOC.selectedAnnot).toBeNull();
    expect(NO_DOC.contentEditWarned).toBe(false);
  });
});
