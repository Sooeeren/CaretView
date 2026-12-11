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

  it('a changed word rewrites only its own run', () => {
    expect(planLineEdit(line, 'The quick green fox')).toEqual({ runIds: [12], expect: ['brown'], text: 'green' });
  });

  it('typing at the end of a word attaches to that word', () => {
    expect(planLineEdit(line, 'The quicker brown fox')).toEqual({ runIds: [11], expect: ['quick'], text: 'quicker' });
  });

  it('typing at the start of a word attaches to that word', () => {
    expect(planLineEdit(line, 'The quick dbrown fox')).toEqual({ runIds: [12], expect: ['brown'], text: 'dbrown' });
  });

  it('a change spanning words takes every run it touches', () => {
    expect(planLineEdit(line, 'The slow red fox')).toEqual({ runIds: [11, 12], expect: ['quick', 'brown'], text: 'slow red' });
  });

  it('deleting the space between two runs joins them', () => {
    expect(planLineEdit(line, 'The quickbrown fox')).toEqual({ runIds: [11, 12], expect: ['quick', 'brown'], text: 'quickbrown' });
  });

  it('deleting a word and its space takes the next word along', () => {
    expect(planLineEdit(line, 'The brown fox')).toEqual({ runIds: [11, 12], expect: ['quick', 'brown'], text: 'brown' });
  });

  it('a change reaching both ends, or emptying the line, is the whole line', () => {
    expect(planLineEdit(line, 'A quick brown dog')).toEqual(wholeLine(line, 'A quick brown dog'));
    expect(planLineEdit(line, '')).toEqual(wholeLine(line, ''));
  });

  it('a one-run line is always the whole line', () => {
    const one = lineOf('Hello world');
    expect(planLineEdit(one, 'Hello there')).toEqual({ runIds: [10], expect: ['Hello world'], text: 'Hello there' });
  });

  it('a fake-bold copy goes with its run, in id order', () => {
    const l = lineOf('Bold', 'text');
    l.runIds = [10, 12, 11];
    l.runTexts = ['Bold', 'text', 'Bold'];
    l.parts = [
      { start: 0, end: 4, runs: [0, 2] },
      { start: 5, end: 9, runs: [1] },
    ];
    expect(planLineEdit(l, 'Bolder text')).toEqual({ runIds: [10, 11], expect: ['Bold', 'Bold'], text: 'Bolder' });
  });

  it('never splits a surrogate pair', () => {
    const l = lineOf('a😀', 'b');
    const e = planLineEdit(l, 'a😁 b');
    expect(e?.text).toBe('a😁');
  });
});

describe('planLineEdit with markup', () => {
  const line = lineOf('The', 'quick', 'brown', 'fox');

  it('styling a word without changing it rewrites just that word, in spans', () => {
    const { plain, spans } = parseMarkup('The quick **brown** fox');
    expect(planLineEdit(line, plain, spans)).toEqual({ runIds: [12], expect: ['brown'], text: 'brown', spans: [{ text: 'brown', bold: true }] });
  });

  it('code typed into a word takes the runs it reaches, spans cut to them', () => {
    const { plain, spans } = parseMarkup('The `quick()` brown fox');
    expect(planLineEdit(line, plain, spans)).toEqual({ runIds: [11], expect: ['quick'], text: 'quick()', spans: [{ text: 'quick()', code: true }] });
  });

  it('plain spans are no spans', () => {
    const { plain, spans } = parseMarkup('The quick green fox');
    expect(planLineEdit(line, plain, spans)).toEqual({ runIds: [12], expect: ['brown'], text: 'green' });
    expect(planLineEdit(line, line.text, parseMarkup(line.text).spans)).toBeNull();
  });
});
