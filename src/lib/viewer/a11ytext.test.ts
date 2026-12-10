import { describe, expect, it } from 'vitest';
import { textLines } from './a11ytext';

describe('textLines', () => {
  it('splits on every kind of line break and drops blank lines', () => {
    expect(textLines('Title\r\nFirst line\rSecond\n\n  \nLast')).toEqual(['Title', 'First line', 'Second', 'Last']);
  });

  it('collapses runs of whitespace', () => {
    expect(textLines('a \t  b')).toEqual(['a b']);
  });

  it('is empty without text', () => {
    expect(textLines(undefined)).toEqual([]);
    expect(textLines('')).toEqual([]);
  });
});
