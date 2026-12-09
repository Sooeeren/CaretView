import { describe, expect, it } from 'vitest';
import { DAY_MS, dueForCheck, notesToBlocks } from './updates';

describe('dueForCheck', () => {
  const now = 1_800_000_000_000;

  it('never checks unless the user turned checks on', () => {
    expect(dueForCheck('unasked', null, now)).toBe(false);
    expect(dueForCheck('off', null, now)).toBe(false);
  });

  it('checks once a day at most', () => {
    expect(dueForCheck('on', null, now)).toBe(true);
    expect(dueForCheck('on', now - DAY_MS + 60_000, now)).toBe(false);
    expect(dueForCheck('on', now - DAY_MS, now)).toBe(true);
  });

  it('checks again if the clock went backwards', () => {
    // A last-check time in the future would otherwise block checks for good.
    expect(dueForCheck('on', now + DAY_MS * 5, now)).toBe(true);
  });
});

describe('notesToBlocks', () => {
  it('turns release notes into headings, bullets and paragraphs of plain text', () => {
    const notes = [
      '## New',
      '',
      '- **Edit Text** rewords the text on a page.',
      '* Open with [CaretView](https://example.com) from the right-click menu',
      '',
      'Thanks for trying it.',
      'More on the next line.',
    ].join('\n');
    expect(notesToBlocks(notes)).toEqual([
      { kind: 'h', text: 'New' },
      { kind: 'li', text: 'Edit Text rewords the text on a page.' },
      { kind: 'li', text: 'Open with CaretView from the right-click menu' },
      { kind: 'p', text: 'Thanks for trying it. More on the next line.' },
    ]);
  });

  it('keeps markup as text, so nothing in the notes can become HTML', () => {
    expect(notesToBlocks('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'p', text: '<img src=x onerror=alert(1)>' }]);
  });

  it('gives nothing for empty notes', () => {
    expect(notesToBlocks(undefined)).toEqual([]);
    expect(notesToBlocks('  \n\n')).toEqual([]);
  });
});
