import { describe, expect, it } from 'vitest';
import { folderOf, isLasting, isWritable, nameOf, parseNames, rememberDoc } from './docnames';
import { samePath, uniquePaths } from './pathkey';

const URI = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2FReport.pdf';

describe('document names', () => {
  it('reads the name of a real path from its end', () => {
    expect(nameOf('C:\\docs\\a.pdf')).toBe('a.pdf');
    expect(folderOf('/home/me/a.pdf')).toBe('/home/me');
  });

  it("prefers Android's own name for a link, and guesses one otherwise", () => {
    expect(nameOf(URI)).toBe('Report.pdf');
    expect(folderOf(URI)).toBe('');
    rememberDoc({ uri: 'content://mail/1', name: 'Invoice.pdf', writable: false, lasting: false });
    expect(nameOf('content://mail/1')).toBe('Invoice.pdf');
    expect(nameOf('content://bad/%E0%A4%A')).toBe('Document.pdf');
  });

  it('knows what may be saved over and listed as recent', () => {
    expect(isWritable('content://mail/1')).toBe(false);
    expect(isLasting('content://mail/1')).toBe(false);
    expect(isWritable('C:\\a.pdf') && isLasting('C:\\a.pdf')).toBe(true);
  });

  it('ignores stored names that make no sense', () => {
    expect(parseNames('nope')).toEqual([]);
    expect(parseNames('[["a","b"],["c"],3]')).toEqual([['a', 'b']]);
  });

  it('compares links exactly, and paths the way Windows does', () => {
    expect(samePath('content://x/A', 'content://x/a')).toBe(false);
    expect(samePath('C:\\A.pdf', 'c:/a.PDF')).toBe(true);
    expect(uniquePaths(['content://x/A', 'content://x/a', 'content://x/A'])).toHaveLength(2);
  });
});
