import { describe, expect, it, vi } from 'vitest';
import type { FontInfo, PageSize, TextRun } from './pdf/protocol';
import type { PdfEngine } from './pdf/engine';
import { DocState, textInRects } from './doc.svelte';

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
  const pageObjects = vi.fn(async (_page: number) => [
    { id: 2, kind: 'image' as const, bounds: { left: 0, bottom: 0, right: 50, top: 50 } }
  ]);
  const engine = {
    onChange: (fn: Listener) => { listener = fn; },
    textRuns,
    pageObjects,
    fields: async () => [],
    annots: async () => [],
    pageData: async () => ({}),
    cancel: () => {}
  } as unknown as PdfEngine;
  return { doc: new DocState(engine), textRuns, pageObjects, fire: (p: number[], layout: PageSize[] | null, content: boolean) => listener(p, layout, content) };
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

describe('DocState page objects', () => {
  it('pageObjects loads once and is dropped by an edit', async () => {
    const { doc, fire, pageObjects } = setup();
    await Promise.all([doc.ensurePageObjects(0), doc.ensurePageObjects(0)]);
    await doc.ensurePageObjects(1);
    await doc.ensurePageObjects(0);
    expect(pageObjects).toHaveBeenCalledTimes(2);
    expect(doc.pageObjects.get(0)?.[0].id).toBe(2);
    doc.selectedObject = { page: 0, id: 2, kind: 'image' };

    // Object ids are page object indices, so any content change on the page makes them stale.
    fire([0], null, true);
    expect(doc.pageObjects.has(0)).toBe(false);
    expect(doc.pageObjects.has(1)).toBe(true);
    expect(doc.selectedObject).toBeNull();

    // An annotation-only change leaves the objects alone.
    await doc.ensurePageObjects(0);
    fire([0], null, false);
    expect(doc.pageObjects.has(0)).toBe(true);
    expect(pageObjects).toHaveBeenCalledTimes(3);
  });

  it('a page objects result that arrives after an edit is ignored', async () => {
    const { doc, fire } = setup();
    const pending = doc.ensurePageObjects(0);
    fire([0], null, true);
    await pending;
    expect(doc.pageObjects.has(0)).toBe(false);
  });

  it('a layout change and reset() clear every page and the selection', async () => {
    const { doc, fire } = setup();
    await doc.ensurePageObjects(0);
    doc.selectedObject = { page: 0, id: 2, kind: 'image' };
    fire([], [], false);
    expect(doc.pageObjects.size).toBe(0);
    expect(doc.selectedObject).toBeNull();
    await doc.ensurePageObjects(0);
    doc.reset([]);
    expect(doc.pageObjects.size).toBe(0);
  });
});

describe('DocState signed-document question', () => {
  it('edits made while the question is open share one dialog and its answer', async () => {
    // Typing fast in a signed document started one dialog per edit; the app's dialog keeps
    // only the newest, so every earlier edit was cancelled.
    const { doc } = setup();
    doc.signatures = 1;
    let answer!: (ok: boolean) => void;
    const ask = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
    doc.confirmSignedEdit = ask;
    const a = doc.allowContentEdit();
    const b = doc.allowContentEdit();
    expect(ask).toHaveBeenCalledTimes(1);
    answer(true);
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(doc.contentEditWarned).toBe(true);
    expect(await doc.allowContentEdit()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('a declined question refuses every waiting edit and asks again next time', async () => {
    const { doc } = setup();
    doc.signatures = 2;
    const ask = vi.fn(async () => false);
    doc.confirmSignedEdit = ask;
    expect(await Promise.all([doc.allowContentEdit(), doc.allowContentEdit()])).toEqual([false, false]);
    expect(await doc.allowContentEdit()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('an unsigned document never asks', async () => {
    const { doc } = setup();
    const ask = vi.fn(async () => false);
    doc.confirmSignedEdit = ask;
    expect(await doc.allowContentEdit()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('DocState signed-document question after reopening', () => {
  it('a question left open for the old document neither applies to nor blocks the new one', async () => {
    const { doc } = setup();
    doc.signatures = 1;
    let answerOld!: (ok: boolean) => void;
    doc.confirmSignedEdit = () => new Promise<boolean>((r) => (answerOld = r));
    const old = doc.allowContentEdit();
    doc.reset([]);
    doc.signatures = 1;
    const ask = vi.fn(async () => true);
    doc.confirmSignedEdit = ask;
    expect(await doc.allowContentEdit()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    answerOld(true);
    expect(await old).toBe(false);
  });
});

describe('textInRects', () => {
  it('keeps a space where a marked phrase wraps onto the next line', () => {
    // "far" ends line 1, PDFium's generated \r\n (zero-size boxes), "side" starts line 2.
    const chars: [string, number[]][] = [
      ...[...'far'].map((c, i): [string, number[]] => [c, [10 + i * 5, 100, 15 + i * 5, 110]]),
      ['\r', [25, 105, 25, 105]],
      ['\n', [25, 105, 25, 105]],
      ...[...'side'].map((c, i): [string, number[]] => [c, [10 + i * 5, 80, 15 + i * 5, 90]]),
    ];
    const t = { text: chars.map(([c]) => c).join(''), boxes: Float32Array.from(chars.flatMap(([, b]) => b)) };
    const rects = [{ left: 0, bottom: 99, right: 30, top: 111 }, { left: 0, bottom: 79, right: 40, top: 91 }];
    expect(textInRects(t, rects)).toBe('far side');
  });
});
