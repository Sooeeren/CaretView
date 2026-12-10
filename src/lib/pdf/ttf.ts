// Just enough TrueType to lay out text in the bundled IBM Plex Sans (see unicodetext.ts):
// which characters it has and how wide each is, for line wrapping and alignment.

export interface Ttf {
  bytes: Uint8Array;
  tables: Map<string, { offset: number; length: number }>;
  unitsPerEm: number;
  numGlyphs: number;
  /** Code point to glyph id. */
  cmap: Map<number, number>;
  advances: Uint16Array;
}


export function parseTtf(bytes: Uint8Array): Ttf {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map<string, { offset: number; length: number }>();
  const n = d.getUint16(4);
  for (let i = 0; i < n; i++) {
    const at = 12 + 16 * i;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    tables.set(tag, { offset: d.getUint32(at + 8), length: d.getUint32(at + 12) });
  }
  const t = (tag: string) => {
    const e = tables.get(tag);
    if (!e) throw new Error(`The font has no ${tag} table`);
    return e.offset;
  };
  const unitsPerEm = d.getUint16(t('head') + 18);
  const numGlyphs = d.getUint16(t('maxp') + 4);
  const numHMetrics = d.getUint16(t('hhea') + 34);
  const advances = new Uint16Array(numGlyphs);
  const hmtx = t('hmtx');
  for (let g = 0; g < numGlyphs; g++) advances[g] = d.getUint16(hmtx + 4 * Math.min(g, numHMetrics - 1));
  return { bytes, tables, unitsPerEm, numGlyphs, cmap: readCmap(d, t('cmap')), advances };
}

function readCmap(d: DataView, cmap: number): Map<number, number> {
  const out = new Map<number, number>();
  const n = d.getUint16(cmap + 2);
  let best = -1;
  let bestFormat = 0;
  for (let i = 0; i < n; i++) {
    const pid = d.getUint16(cmap + 4 + 8 * i);
    const eid = d.getUint16(cmap + 6 + 8 * i);
    const off = cmap + d.getUint32(cmap + 8 + 8 * i);
    const format = d.getUint16(off);
    const unicode = (pid === 3 && (eid === 1 || eid === 10)) || pid === 0;
    if (unicode && (format === 12 || (format === 4 && bestFormat !== 12))) {
      best = off;
      bestFormat = format;
    }
  }
  if (best < 0) throw new Error('The font has no Unicode character map');
  if (bestFormat === 12) {
    const groups = d.getUint32(best + 12);
    for (let i = 0; i < groups; i++) {
      const at = best + 16 + 12 * i;
      const start = d.getUint32(at);
      const end = d.getUint32(at + 4);
      const gid = d.getUint32(at + 8);
      for (let c = start; c <= end; c++) out.set(c, gid + c - start);
    }
    return out;
  }
  const segs = d.getUint16(best + 6) / 2;
  const ends = best + 14;
  const starts = ends + 2 * segs + 2;
  const deltas = starts + 2 * segs;
  const ranges = deltas + 2 * segs;
  for (let s = 0; s < segs; s++) {
    const end = d.getUint16(ends + 2 * s);
    const start = d.getUint16(starts + 2 * s);
    const delta = d.getInt16(deltas + 2 * s);
    const range = d.getUint16(ranges + 2 * s);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let g: number;
      if (range === 0) g = (c + delta) & 0xffff;
      else {
        g = d.getUint16(ranges + 2 * s + range + 2 * (c - start));
        if (g) g = (g + delta) & 0xffff;
      }
      if (g) out.set(c, g);
    }
  }
  return out;
}

/** Characters of `text` the font has no glyph for (line breaks and tabs aside). */
export function missingChars(font: Ttf, text: string): string[] {
  const out: string[] = [];
  for (const ch of text) if (!/[\r\n\t]/.test(ch) && !font.cmap.has(ch.codePointAt(0)!) && !out.includes(ch)) out.push(ch);
  return out;
}

/** Width of `text` in points at `size`. */
export function textWidth(font: Ttf, text: string, size: number): number {
  let units = 0;
  for (const ch of text) units += font.advances[font.cmap.get(ch.codePointAt(0)!) ?? 0];
  return (units * size) / font.unitsPerEm;
}

/**
 * Break `text` into lines no wider than `width`: at its own line breaks, then between words,
 * and inside a word only when the word alone is too wide. Trailing spaces stay on their line,
 * as PDFium's own text boxes do.
 */
export function wrapLines(font: Ttf, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of para.match(/\S+\s*|\s+/g) ?? ['']) {
      if (line && textWidth(font, line + word.trimEnd(), size) > width) {
        out.push(line);
        line = '';
      }
      if (!line && textWidth(font, word.trimEnd(), size) > width) {
        // A word wider than the box: break it between characters.
        for (const ch of word) {
          if (line && textWidth(font, line + ch, size) > width && ch.trim()) {
            out.push(line);
            line = '';
          }
          line += ch;
        }
      } else line += word;
    }
    out.push(line);
  }
  return out;
}
