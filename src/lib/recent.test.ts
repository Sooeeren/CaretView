import { describe, expect, it } from 'vitest';
import { addRecent, parseRecent, removeRecent, RECENT_MAX } from './recent';

describe('recent files', () => {
  it('puts the newest first and lists a file once, whatever its case', () => {
    let list = addRecent([], 'C:\\a.pdf');
    list = addRecent(list, 'C:\\b.pdf');
    list = addRecent(list, 'c:\\A.pdf');
    expect(list).toEqual(['c:\\A.pdf', 'C:\\b.pdf']);
  });

  it('keeps a limited number', () => {
    let list: string[] = [];
    for (let i = 0; i < RECENT_MAX + 3; i++) list = addRecent(list, `${i}.pdf`);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]).toBe(`${RECENT_MAX + 2}.pdf`);
  });

  it('removes a file', () => {
    expect(removeRecent(['a.pdf', 'b.pdf'], 'A.PDF')).toEqual(['b.pdf']);
  });

  it('survives bad stored data', () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent('not json')).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a.pdf",3]')).toEqual(['a.pdf']);
  });

  it('treats C:/a.pdf and C:\\a.pdf as one file, and drops empty entries and repeats', () => {
    expect(addRecent(['C:\\a.pdf', 'C:\\b.pdf'], 'c:/A.pdf')).toEqual(['c:/A.pdf', 'C:\\b.pdf']);
    expect(removeRecent(['C:\\a.pdf'], 'C:/a.pdf')).toEqual([]);
    expect(parseRecent('["", "  ", "C:\\\\a.pdf", "c:/A.PDF", "b.pdf"]')).toEqual(['C:\\a.pdf', 'b.pdf']);
  });
});
