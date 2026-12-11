import { describe, expect, it } from 'vitest';
import type { TextLine } from './textlines';
import { matchCase, planPage, replaceInText, replaceOps } from './replace';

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

const loose = { caseSensitive: false, wholeWord: false };

describe('replaceInText', () => {
  it('replaces every match and counts them', () => {
    expect(replaceInText('a cat and a cat', 'cat', 'dog', loose)).toEqual({ next: 'a dog and a dog', hits: 2 });
  });
  it('honours whole words and case', () => {
    expect(replaceInText('cat category', 'cat', 'dog', { caseSensitive: false, wholeWord: true }).next).toBe('dog category');
    expect(replaceInText('Cat cat', 'cat', 'dog', { caseSensitive: true, wholeWord: false }).next).toBe('Cat dog');
  });
  it('keeps capitals when matching ignores case', () => {
    expect(replaceInText('Garden and GARDEN and garden', 'garden', 'yard', loose).next).toBe('Yard and YARD and yard');
  });
  it('can replace with nothing', () => {
    expect(replaceInText('very very good', 'very ', '', loose)).toEqual({ next: 'good', hits: 2 });
  });
});

describe('matchCase', () => {
  it('leaves a replacement that has its own capitals alone', () => {
    expect(matchCase('Garden', 'iPhone')).toBe('iPhone');
    expect(matchCase('garden', 'Yard')).toBe('Yard');
  });
});

describe('planPage and replaceOps', () => {
  it('rewrites only lines with a match, from the first changed word', () => {
    const lines = [lineOf('The', 'garden', 'club'), lineOf('No', 'match', 'here')];
    const changes = planPage(3, lines, 'club', 'society', loose);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ page: 3, next: 'The garden society', hits: 1 });
    expect(replaceOps(changes)).toEqual([{ type: 'setLineText', page: 3, runIds: [12], expect: ['club'], text: 'society' }]);
  });
  it('finds nothing for an empty query', () => {
    expect(planPage(0, [lineOf('a')], '', 'b', loose)).toEqual([]);
  });
});
