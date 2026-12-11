import { describe, expect, it } from 'vitest';
import type { TextLine } from './textlines';
import { planLineEdit, wholeLine } from './lineedit';
import { parseMarkup } from './markup';

/** A line of runs (ids 10, 11, ...) joined by single inferred spaces. */
function lineOf(...words: string[]): TextLine {
  let text = '';
  const parts: TextLine['parts'] = [];
  words.forEach((w, i) => {
    if (i) text += ' ';
    parts.push({ start: text.length, end: text.length + w.length, runs: [i] });
    text += w;
  });
  return {
    runIds: words.map((_, i) => 10 + i),
    runTexts: [...words],
    text,
    parts,
    bounds: { left: 0, bottom: 0, right: 100, top: 10 },
    baseline: { x: 0, y: 0 },
    angle: 0,
    fontSize: 10,
    font: { name: 'Helvetica', family: 'Helvetica', flags: 0, embedded: false, subset: false, bold: false, italic: false, serif: false, mono: false },
    color: [0, 0, 0],
    bold: false,
    italic: false,
  };
}

describe('planLineEdit', () => {
  const line = lineOf('The', 'quick', 'brown', 'fox');

  it('nothing changed: no edit', () => {
    expect(planLineEdit(line, line.text)).toBeNull();
  });

  it('a changed word is rewritten with the rest of the line; the words before stay', () => {
    // The rest goes along: new text is rarely the old width, and words left in place after it
    // would be run into or leave a hole.
    expect(planLineEdit(line, 'The quick green fox')).toEqual({ runIds: [12, 13], expect: ['brown', 'fox'], text: 'green fox' });
  });

  it('typing at the end of a word starts at that word', () => {
    expect(planLineEdit(line, 'The quicker brown fox')).toEqual({ runIds: [11, 12, 13], expect: ['quick', 'brown', 'fox'], text: 'quicker brown fox' });
  });

  it('typing at the start of a word starts at that word', () => {
    expect(planLineEdit(line, 'The quick dbrown fox')).toEqual({ runIds: [12, 13], expect: ['brown', 'fox'], text: 'dbrown fox' });
  });

  it('deleting the space after a run starts at that run, joining it to the next', () => {
    expect(planLineEdit(line, 'The quickbrown fox')).toEqual({ runIds: [11, 12, 13], expect: ['quick', 'brown', 'fox'], text: 'quickbrown fox' });
  });

  it('deleting a word starts where it was', () => {
    expect(planLineEdit(line, 'The brown fox')).toEqual({ runIds: [11, 12, 13], expect: ['quick', 'brown', 'fox'], text: 'brown fox' });
  });

  it('a change reaching both ends, or emptying the line, is the whole line', () => {
    expect(planLineEdit(line, 'A quick brown dog')).toEqual(wholeLine(line, 'A quick brown dog'));
    expect(planLineEdit(line, '')).toEqual(wholeLine(line, ''));
  });

  it('a one-run line is always the whole line', () => {
    const one = lineOf('Hello world');
    expect(planLineEdit(one, 'Hello there')).toEqual({ runIds: [10], expect: ['Hello world'], text: 'Hello there' });
  });

  it('a fake-bold copy goes with its run', () => {
    const l = lineOf('Bold', 'text');
    l.runIds = [10, 11, 12];
    l.runTexts = ['Bold', 'text', 'text'];
    l.parts = [
      { start: 0, end: 4, runs: [0] },
      { start: 5, end: 9, runs: [1, 2] },
    ];
    expect(planLineEdit(l, 'Bold texts')).toEqual({ runIds: [11, 12], expect: ['text', 'text'], text: 'texts' });
  });
});

describe('planLineEdit with markup', () => {
  const line = lineOf('The', 'quick', 'brown', 'fox');

  it('styling a word without changing it starts at that word, in spans', () => {
    const { plain, spans } = parseMarkup('The quick **brown** fox');
    expect(planLineEdit(line, plain, spans)).toEqual({
      runIds: [12, 13],
      expect: ['brown', 'fox'],
      text: 'brown fox',
      spans: [{ text: 'brown', bold: true }, { text: ' fox' }],
    });
  });

  it('code typed into a word starts at that word, spans cut to the rewritten text', () => {
    const { plain, spans } = parseMarkup('The `quick()` brown fox');
    expect(planLineEdit(line, plain, spans)).toEqual({
      runIds: [11, 12, 13],
      expect: ['quick', 'brown', 'fox'],
      text: 'quick() brown fox',
      spans: [{ text: 'quick()', code: true }, { text: ' brown fox' }],
    });
  });

  it('plain spans are no spans', () => {
    const { plain, spans } = parseMarkup('The quick green fox');
    expect(planLineEdit(line, plain, spans)).toEqual({ runIds: [12, 13], expect: ['brown', 'fox'], text: 'green fox' });
    expect(planLineEdit(line, line.text, parseMarkup(line.text).spans)).toBeNull();
  });
});
