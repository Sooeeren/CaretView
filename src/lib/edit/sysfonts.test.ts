import { describe, expect, it } from 'vitest';
import { faceKey, findFace, fontStem, type SystemFace } from './sysfonts';

const f = (postscript: string, family: string, bold = false, italic = false): SystemFace => ({ postscript, family, bold, italic, path: postscript });
const faces = [
  f('ArialMT', 'Arial'),
  f('Arial-BoldMT', 'Arial', true),
  f('Arial-Black', 'Arial', true),
  f('ArialNarrow-Bold', 'Arial', true),
  f('Arial-ItalicMT', 'Arial', false, true),
  f('Aptos', 'Aptos'),
  f('Aptos-Bold', 'Aptos', true),
  f('AptosDisplay-Bold', 'Aptos', true),
  f('TimesNewRomanPSMT', 'Times New Roman'),
  f('Calibri-Bold', 'Calibri', true),
];

describe('fontStem', () => {
  it('drops subset prefixes, styles and MT/PS', () => {
    expect(fontStem('BCDGEE+Aptos')).toBe('aptos');
    expect(fontStem('ABCDEF+Arial-BoldMT')).toBe('arial');
    expect(fontStem('TimesNewRomanPSMT')).toBe('timesnewroman');
    expect(fontStem('Calibri,Bold')).toBe('calibri');
  });
});

describe('findFace', () => {
  it('finds the same face, and the plain bold rather than Black or Narrow', () => {
    expect(findFace(faces, 'BAAAAA+ArialMT', false, false)?.postscript).toBe('ArialMT');
    expect(findFace(faces, 'BAAAAA+ArialMT', true, false)?.postscript).toBe('Arial-BoldMT');
    expect(findFace(faces, 'BCDGEE+Aptos', true, false)?.postscript).toBe('Aptos-Bold');
    expect(findFace(faces, 'Calibri,Bold', true, false)?.postscript).toBe('Calibri-Bold');
  });
  it('falls back to the family name, and gives null when nothing fits', () => {
    expect(findFace(faces, 'TimesNewRoman', false, false)?.postscript).toBe('TimesNewRomanPSMT');
    expect(findFace(faces, 'Aptos', false, true)).toBeNull();
    expect(findFace(faces, 'Garamond', false, false)).toBeNull();
  });
  it('keys a face by stem and style', () => {
    expect(faceKey('BCDGEE+Aptos', true, false)).toBe('aptos|b');
    expect(faceKey('Arial-BoldMT', false, false)).toBe('arial|');
  });
});
