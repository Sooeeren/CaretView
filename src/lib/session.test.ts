import { describe, expect, it } from 'vitest';
import { parseSession } from './session';

describe('parseSession', () => {
  it('reads paths and the front tab', () => {
    expect(parseSession(JSON.stringify({ paths: ['C:\a.pdf', 'C:\b.pdf'], active: 'C:\b.pdf' }))).toEqual({
      paths: ['C:\a.pdf', 'C:\b.pdf'],
      active: 'C:\b.pdf',
    });
  });
  it('ignores junk and a front tab that is not in the list', () => {
    expect(parseSession('nope')).toEqual({ paths: [], active: null });
    expect(parseSession(JSON.stringify({ paths: ['a', 3], active: 'z' }))).toEqual({ paths: ['a'], active: null });
  });

  it('drops empty and repeated paths, whatever their slashes or case', () => {
    const stored = JSON.stringify({ paths: ['', 'C:\\a.pdf', 'c:/A.pdf', 'b.pdf'], active: 'C:/a.pdf' });
    expect(parseSession(stored)).toEqual({ paths: ['C:\\a.pdf', 'b.pdf'], active: 'C:\\a.pdf' });
  });
});
