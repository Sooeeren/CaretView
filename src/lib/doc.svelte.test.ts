import { describe, expect, it, vi } from 'vitest';
import type { FontInfo, PageSize, TextRun } from './pdf/protocol';
import type { PdfEngine } from './pdf/engine';
import { DocState } from './doc.svelte';

const FONT: FontInfo = {
  name: 'Helvetica', family: 'Helvetica', flags: 0, embedded: false,
  subset: false, bold: false, italic: false, serif: false, mono: false
};

const runOf = (id: number, text: string): TextRun => ({
  id, text,
  bounds: { left: 10, bottom: 98, right: 10 + text.length * 5, top: 107 },
  baseline: { x: 10, y: 100 }, angle: 0, fontSize: 10, font: FONT, color: [0, 0, 0]
});

/** Just what DocState's constructor and the text-line methods call. */
function setup() {
  type Listener = (pages: number[], layout: PageSize[] | null, content: boolean) => void;
  let listener: Listener = () => {};
  const textRuns = vi.fn(async (_page: number) => ({
    runs: [runOf(1, 'Hello')],
    knownChars: new Map([['Helvetica', new Set(['H'])]])
  }));
  const engine = {
    onChange: (fn: Listener) => { listener = fn; },
    textRuns,
    fields: async () => [],
    annots: async () => [],
    pageData: async () => ({}),
    cancel: () => {}
  } as unknown as PdfEngine;
  return { doc: new DocState(engine), textRuns, fire: (p: number[], layout: PageSize[] | null, content: boolean) => listener(p, layout, content) };
}

describe('DocState text lines', () => {
  it('ensureTextLines loads a page once', async () => {
    const { doc, textRuns } = setup();
    await Promise.all([doc.ensureTextLines(0), doc.ensureTextLines(0)]);
    await doc.ensureTextLines(0);
    expect(textRuns).toHaveBeenCalledTimes(1);
    const entry = doc.textLines.get(0)!;
    expect(entry.lines).toHaveLength(1);
    expect(entry.lines[0].text).toBe('Hello');
    expect(entry.knownChars.get('Helvetica')?.has('H')).toBe(true);
  });

  it('an edit on a page drops its cached lines', async () => {
    const { doc, fire } = setup();
    await doc.ensureTextLines(0);
    await doc.ensureTextLines(1);
    fire([0], null, true);
    expect(doc.textLines.has(0)).toBe(false);
    expect(doc.textLines.has(1)).toBe(true);
  });

  it('a result that arrives after an edit is ignored', async () => {
    const { doc, fire, textRuns } = setup();
    const pending = doc.ensureTextLines(0);
    fire([0], null, true);
    await pending;
    expect(doc.textLines.has(0)).toBe(false);
    await doc.ensureTextLines(0);
    expect(textRuns).toHaveBeenCalledTimes(2);
    expect(doc.textLines.has(0)).toBe(true);
  });

  it('a layout change clears every page', async () => {
    const { doc, fire } = setup();
    await doc.ensureTextLines(0);
    fire([], [], false);
    expect(doc.textLines.size).toBe(0);
  });

  it('reset() clears every page', async () => {
    const { doc } = setup();
    await doc.ensureTextLines(0);
    await doc.ensureTextLines(1);
    doc.reset([]);
    expect(doc.textLines.size).toBe(0);
  });
});
