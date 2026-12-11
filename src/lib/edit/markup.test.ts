import { describe, expect, it } from 'vitest';
import { escapeMarkup, parseMarkup, sliceSpans, styledRange, toggleMarker } from './markup';

describe('parseMarkup', () => {
  it('plain text is one plain span', () => {
    expect(parseMarkup('Hello world')).toEqual({ plain: 'Hello world', spans: [{ text: 'Hello world' }] });
    expect(parseMarkup('').spans).toEqual([]);
  });

  it('reads `code`, **bold**, *italic* and ***both***', () => {
    expect(parseMarkup('call `printf` now').spans).toEqual([{ text: 'call ' }, { text: 'printf', code: true }, { text: ' now' }]);
    expect(parseMarkup('a **big** deal').spans).toEqual([{ text: 'a ' }, { text: 'big', bold: true }, { text: ' deal' }]);
    expect(parseMarkup('an *odd* one').spans).toEqual([{ text: 'an ' }, { text: 'odd', italic: true }, { text: ' one' }]);
    expect(parseMarkup('***loud***').spans).toEqual([{ text: 'loud', bold: true, italic: true }]);
  });

  it('nests italic in bold', () => {
    expect(parseMarkup('**a *b* c**').spans).toEqual([
      { text: 'a ', bold: true },
      { text: 'b', bold: true, italic: true },
      { text: ' c', bold: true },
    ]);
    expect(parseMarkup('**a *b***').spans).toEqual([
      { text: 'a ', bold: true },
      { text: 'b', bold: true, italic: true },
    ]);
  });

  it('code is literal inside', () => {
    expect(parseMarkup('`a*b*c`').spans).toEqual([{ text: 'a*b*c', code: true }]);
    expect(parseMarkup('**use `x*y`**').spans).toEqual([{ text: 'use ', bold: true }, { text: 'x*y', bold: true, code: true }]);
  });

  it('leaves lone or space-hugging markers as typed', () => {
    expect(parseMarkup('5 * 3 * 2').plain).toBe('5 * 3 * 2');
    expect(parseMarkup('a* not *b').plain).toBe('a* not *b');
    expect(parseMarkup('footnote*').plain).toBe('footnote*');
    expect(parseMarkup('it costs `5').plain).toBe('it costs `5');
    expect(parseMarkup('``').plain).toBe('``');
    expect(parseMarkup('** x**').spans).toEqual([{ text: '** x**' }]);
  });

  it('a backslash keeps a marker literal', () => {
    expect(parseMarkup('\\*not italic\\*').spans).toEqual([{ text: '*not italic*' }]);
    expect(parseMarkup('\\`x\\`').plain).toBe('`x`');
    expect(parseMarkup('a\\\\b').plain).toBe('a\\b');
    // Other backslashes are just backslashes (Windows paths).
    expect(parseMarkup('C:\\Users\\me').plain).toBe('C:\\Users\\me');
  });
});

describe('escapeMarkup', () => {
  it('leaves text that already reads as itself alone', () => {
    expect(escapeMarkup('5 * 3')).toBe('5 * 3');
    expect(escapeMarkup('C:\\Users')).toBe('C:\\Users');
  });

  it('escapes text that would otherwise be read as markers, and round-trips', () => {
    for (const t of ['a *b* c', 'use `x`', '**', 'a\\*b *c*']) {
      const e = escapeMarkup(t);
      const p = parseMarkup(e);
      expect(p.plain).toBe(t);
      expect(p.spans.every((s) => !s.bold && !s.italic && !s.code)).toBe(true);
    }
  });
});

describe('sliceSpans and styledRange', () => {
  const { spans } = parseMarkup('ab **cd** ef');
  it('cuts spans to a stretch of the plain text', () => {
    expect(sliceSpans(spans, 1, 5)).toEqual([{ text: 'b ' }, { text: 'cd', bold: true }]);
    expect(sliceSpans(spans, 0, 0)).toEqual([]);
  });
  it('finds where the styled text is', () => {
    expect(styledRange(spans)).toEqual([3, 5]);
    expect(styledRange(parseMarkup('plain').spans)).toBeNull();
  });
});

describe('toggleMarker', () => {
  it('wraps a selection and selects inside the markers', () => {
    expect(toggleMarker('make this bold', 5, 9, '**')).toEqual({ value: 'make **this** bold', start: 7, end: 11 });
  });
  it('unwraps a selection that is already wrapped', () => {
    expect(toggleMarker('make **this** bold', 7, 11, '**')).toEqual({ value: 'make this bold', start: 5, end: 9 });
    expect(toggleMarker('an *odd* one', 4, 7, '*')).toEqual({ value: 'an odd one', start: 3, end: 6 });
  });
  it('italic inside bold wraps rather than eating a bold star', () => {
    expect(toggleMarker('**word**', 2, 6, '*').value).toBe('***word***');
  });
  it('keeps spaces at the selection edges outside the markers', () => {
    expect(toggleMarker('a big deal', 1, 6, '**').value).toBe('a **big** deal');
  });
});
