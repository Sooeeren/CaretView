// Edit Text with an installed font: a PDF embeds only the letters it uses, so a new letter
// used to switch the whole line to Helvetica. With the same font installed, the line keeps it.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { heap, loadPdfium, openDoc, saveDoc } from './testkit';
import { applyLineOp, emptyObjectTrash, listTextRuns, type LineOp, type ObjectTrash } from './pageobjects';
import { groupRuns } from '../edit/textlines';
import { fontStem } from '../edit/sysfonts';

const chrome = new URL('./fixtures/real/chrome.pdf', import.meta.url);
const FONTS = 'C:/Windows/Fonts/';
const files: Record<string, string> = { 'arial|': 'arial.ttf', 'arial|b': 'arialbd.ttf' };
const have = existsSync(chrome) && existsSync(FONTS + 'arial.ttf') && existsSync(FONTS + 'arialbd.ttf');

/** A lookup like the worker's: each face loaded once per document. */
function lookup(m: WrappedPdfiumModule, doc: number) {
  const cache = new Map<string, number>();
  return (name: string, bold: boolean, italic: boolean): number | null => {
    const key = `${fontStem(name)}|${bold ? 'b' : ''}${italic ? 'i' : ''}`;
    if (cache.has(key)) return cache.get(key)!;
    if (!files[key]) return null;
    const bytes = new Uint8Array(readFileSync(FONTS + files[key]));
    const p = m.pdfium.wasmExports.malloc(bytes.length);
    heap(m).set(bytes, p);
    const font = m.FPDFText_LoadFont(doc, p, bytes.length, 2, true);
    cache.set(key, font);
    return font;
  };
}

function edit(m: WrappedPdfiumModule, doc: number, trash: ObjectTrash, fonts: ReturnType<typeof lookup>, change: (t: string) => string, extra: object = {}) {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    const line = groupRuns(listTextRuns(m, page)).find((l) => l.text.includes('quick brown'))!;
    const op = { type: 'setLineText', page: 0, runIds: line.runIds, expect: [...line.runTexts], text: change(line.text), ...extra } as LineOp;
    return applyLineOp(m, doc, page, op, trash, undefined, fonts).inverse;
  } finally {
    m.FPDF_ClosePage(page);
  }
}

function lineFonts(m: WrappedPdfiumModule, doc: number) {
  const page = m.FPDF_LoadPage(doc, 0);
  try {
    const runs = listTextRuns(m, page);
    const line = groupRuns(runs).find((l) => l.text.includes('brown'))!;
    return { text: line.text, fonts: [...new Set(runs.filter((r) => line.runIds.includes(r.id)).map((r) => fontStem(r.font.name)))] };
  } finally {
    m.FPDF_ClosePage(page);
  }
}

describe.skipIf(!have)('Edit Text with an installed font', () => {
  it('keeps Arial when a new letter is typed, after save and reopen too', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    const re = openDoc(m, new Uint8Array(readFileSync(chrome)));
    edit(m, re.doc, trash, lookup(m, re.doc), (t) => t + ' Zebra');
    expect(lineFonts(m, re.doc)).toEqual({ text: 'The quick brown fox jumps over the lazy dog. Zebra', fonts: ['arial'] });
    const saved = saveDoc(m, re.doc);
    emptyObjectTrash(m, trash);
    re.close();
    const back = openDoc(m, saved);
    expect(lineFonts(m, back.doc).fonts).toEqual(['arial']);
    back.close();
  });

  it('embeds each face once however many edits use it', async () => {
    const m = await loadPdfium();
    /** FontFile2 streams written after `n` edits that each need Arial. */
    const fontFiles = (n: number) => {
      const trash: ObjectTrash = new Map();
      const re = openDoc(m, new Uint8Array(readFileSync(chrome)));
      const fonts = lookup(m, re.doc);
      for (let i = 0; i < n; i++) edit(m, re.doc, trash, fonts, (t) => t + ' Zebra');
      const saved = new TextDecoder('latin1').decode(saveDoc(m, re.doc));
      emptyObjectTrash(m, trash);
      re.close();
      return saved.match(/\/FontFile2/g)?.length ?? 0;
    };
    expect(fontFiles(3)).toBe(fontFiles(1));
  });

  it('uses the installed bold face when the line is made bold', async () => {
    const m = await loadPdfium();
    const trash: ObjectTrash = new Map();
    const re = openDoc(m, new Uint8Array(readFileSync(chrome)));
    edit(m, re.doc, trash, lookup(m, re.doc), (t) => t, { style: { bold: true } });
    const page = m.FPDF_LoadPage(re.doc, 0);
    const runs = listTextRuns(m, page).filter((r) => r.text.includes('brown'));
    expect(runs.map((r) => r.font.name)).toEqual(['Arial-BoldMT']);
    m.FPDF_ClosePage(page);
    emptyObjectTrash(m, trash);
    re.close();
  });
});
