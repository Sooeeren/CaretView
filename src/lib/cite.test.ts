import { describe, expect, it } from 'vitest';
import { citeText } from './cite';

describe('citeText', () => {
  it('quotes the text with the document and page', () => {
    expect(citeText('Smooth  scrolling\nmatters.', 'Design Notes.pdf', 'iv')).toBe('“Smooth scrolling matters.” (Design Notes, p. iv)');
  });
  it('leaves out an empty document name', () => {
    expect(citeText('x', '', '3')).toBe('“x” (p. 3)');
  });
});
