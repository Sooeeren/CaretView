import { expect, it } from 'vitest';
import { parseUnsaved } from './unsaved';

it('reads the documents that were left with unsaved changes', () => {
  const good = { name: 'a.pdf', path: null, key: 'k' };
  expect(parseUnsaved(JSON.stringify([good, { name: 'b' }, null, { name: 'c', path: 3, key: 'x' }]))).toEqual([good]);
  expect(parseUnsaved('{')).toEqual([]);
  expect(parseUnsaved(null)).toEqual([]);
});
