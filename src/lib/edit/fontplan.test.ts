import { describe, expect, it } from 'vitest';
import type { FontInfo } from '../pdf/protocol';
import { outsideWinAnsi, planFont, standardFontFor, WIN_ANSI } from './fontplan';

const font = (over: Partial<FontInfo> = {}): FontInfo => ({
  name: 'AAAAAA+Test',
  family: 'Test',
  flags: 0,
  embedded: true,
  subset: true,
  bold: false,
  italic: false,
  serif: false,
  mono: false,
  ...over,
});
const known = (s: string) => new Set(Array.from(s));

describe('planFont', () => {
  it('an empty string keeps', () => {
    expect(planFont(font(), '', known(''))).toEqual({ kind: 'keep' });
  });

  it('non-embedded font keeps', () => {
    expect(planFont(font({ embedded: false, subset: false }), 'Héllo', known(''))).toEqual({ kind: 'keep' });
  });

  it('non-embedded font with a non-WinAnsi character is unsupported', () => {
    const f = font({ embedded: false, subset: false });
    expect(planFont(f, 'a€日本日', known(''))).toEqual({ kind: 'unsupported', chars: ['日', '本'] });
  });

  it('embedded full font keeps', () => {
    expect(planFont(font({ subset: false }), 'anything 日本', known(''))).toEqual({ kind: 'keep' });
  });

  it('subset font keeps when every character is already known', () => {
    expect(planFont(font(), 'Hello', known('Helo'))).toEqual({ kind: 'keep' });
  });

  it('a plain space counts as known for a subset font', () => {
    expect(planFont(font(), 'He llo', known('Helo'))).toEqual({ kind: 'keep' });
  });

  it('subset font with a new character picks Helvetica by default', () => {
    expect(planFont(font(), 'Hex', known('He'))).toEqual({ kind: 'standard', font: 'Helvetica' });
  });

  it('bold-italic serif gives Times-BoldItalic', () => {
    expect(planFont(font({ serif: true, bold: true, italic: true }), 'x', known(''))).toEqual({
      kind: 'standard',
      font: 'Times-BoldItalic',
    });
  });

  it('serif plain gives Times-Roman, bold gives Times-Bold, italic gives Times-Italic', () => {
    const p = (o: Partial<FontInfo>) => planFont(font({ serif: true, ...o }), 'x', known(''));
    expect(p({})).toEqual({ kind: 'standard', font: 'Times-Roman' });
    expect(p({ bold: true })).toEqual({ kind: 'standard', font: 'Times-Bold' });
    expect(p({ italic: true })).toEqual({ kind: 'standard', font: 'Times-Italic' });
  });

  it('mono italic gives Courier-Oblique; mono bold-italic Courier-BoldOblique', () => {
    expect(planFont(font({ mono: true, italic: true }), 'x', known(''))).toEqual({
      kind: 'standard',
      font: 'Courier-Oblique',
    });
    expect(planFont(font({ mono: true, bold: true, italic: true }), 'x', known(''))).toEqual({
      kind: 'standard',
      font: 'Courier-BoldOblique',
    });
    expect(planFont(font({ mono: true }), 'x', known(''))).toEqual({ kind: 'standard', font: 'Courier' });
  });

  it('sans bold and oblique carry over', () => {
    expect(planFont(font({ bold: true }), 'x', known(''))).toEqual({ kind: 'standard', font: 'Helvetica-Bold' });
    expect(planFont(font({ italic: true }), 'x', known(''))).toEqual({ kind: 'standard', font: 'Helvetica-Oblique' });
    expect(planFont(font({ bold: true, italic: true }), 'x', known(''))).toEqual({
      kind: 'standard',
      font: 'Helvetica-BoldOblique',
    });
  });

  it('a character outside WinAnsi with a subset font is unsupported and listed once, in order', () => {
    expect(planFont(font(), 'a日b本日😀', known('ab'))).toEqual({
      kind: 'unsupported',
      chars: ['日', '本', '😀'],
    });
  });

  it('a known character outside WinAnsi keeps', () => {
    expect(planFont(font(), '日本', known('日本'))).toEqual({ kind: 'keep' });
  });
});

describe('standardFontFor', () => {
  it('maps style flags to the same standard font planFont picks', () => {
    expect(standardFontFor(font())).toBe('Helvetica');
    expect(standardFontFor(font({ serif: true, bold: true }))).toBe('Times-Bold');
    expect(standardFontFor(font({ mono: true, italic: true }))).toBe('Courier-Oblique');
    const f = font({ serif: true, italic: true });
    expect(planFont(f, 'x', known(''))).toEqual({ kind: 'standard', font: standardFontFor(f) });
  });
});

describe('outsideWinAnsi', () => {
  it('lists characters a standard font cannot show, once each, in order', () => {
    expect(outsideWinAnsi('a日b😀日')).toEqual(['日', '😀']);
    expect(outsideWinAnsi('Héllo €')).toEqual([]);
  });
});

describe('WIN_ANSI', () => {
  it('has the printable Windows-1252 characters and no control characters', () => {
    for (const c of ['A', '~', ' ', 'é', 'ÿ', '€', '…', '“', '™', 'Ÿ', '¡']) expect(WIN_ANSI.has(c)).toBe(true);
    // No-break space and soft hyphen: PDFium would write 0xFF for them (see applySetLineText).
    for (const c of ['\t', '\n', '日', '😀', '\u0081', ' ', '­']) expect(WIN_ANSI.has(c)).toBe(false);
  });
});
