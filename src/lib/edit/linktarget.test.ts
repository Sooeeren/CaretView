import { describe, expect, it } from 'vitest';
import { describeTarget, linkInput, parseLinkTarget } from './linktarget';
import type { PageSize } from '../pdf/protocol';

const plain: PageSize[] = Array.from({ length: 10 }, () => ({ width: 612, height: 792 }));
const labelled: PageSize[] = plain.map((p, i) => ({ ...p, label: i < 2 ? ['i', 'ii'][i] : String(i - 1) }));

describe('parseLinkTarget', () => {
  it('reads page numbers in the forms people type', () => {
    expect(parseLinkTarget('3', plain)).toEqual({ page: 2 });
    expect(parseLinkTarget('p. 3', plain)).toEqual({ page: 2 });
    expect(parseLinkTarget('Page 10', plain)).toEqual({ page: 9 });
  });
  it('prefers page labels, as the page box does', () => {
    expect(parseLinkTarget('ii', labelled)).toEqual({ page: 1 });
    expect(parseLinkTarget('1', labelled)).toEqual({ page: 2 });
  });
  it('reads web addresses', () => {
    expect(parseLinkTarget('example.com', plain)).toEqual({ uri: 'example.com' });
    expect(parseLinkTarget('https://a.org/x?y=1', plain)).toEqual({ uri: 'https://a.org/x?y=1' });
    expect(parseLinkTarget('mailto:me@example.com', plain)).toEqual({ uri: 'mailto:me@example.com' });
  });
  it('rejects what is neither', () => {
    expect(parseLinkTarget('', plain)).toBeNull();
    expect(parseLinkTarget('page 99', plain)).toBeNull();
    expect(parseLinkTarget('hello world', plain)).toBeNull();
    expect(parseLinkTarget('42', plain)).toBeNull();
  });
});

describe('linkInput and describeTarget', () => {
  it('round-trips a page link through the box', () => {
    const text = linkInput({ page: 1 }, labelled);
    expect(text).toBe('page ii');
    expect(parseLinkTarget(text, labelled)).toEqual({ page: 1 });
  });
  it('says what a click will do', () => {
    expect(describeTarget({ page: 4 }, plain)).toBe('Goes to page 5');
    expect(describeTarget({ uri: 'x.org' }, plain)).toContain('x.org');
    expect(describeTarget(null, plain)).toMatch(/web address/);
  });
});
