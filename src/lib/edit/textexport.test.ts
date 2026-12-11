import { describe, expect, it } from 'vitest';
import { bodySize, exportText, headingLevel } from './textexport';
import type { TextLine } from './textlines';

const line = (text: string, y: number, size = 11): TextLine => ({
  runIds: [0],
  runTexts: [text],
  text,
  parts: [{ start: 0, end: text.length, runs: [0] }],
  bounds: { left: 72, bottom: y - 2, right: 300, top: y + size },
  baseline: { x: 72, y },
  angle: 0,
  fontSize: size,
  font: { name: 'F', family: 'F', flags: 0, embedded: false, subset: false, bold: false, italic: false, serif: false, mono: false },
  color: [0, 0, 0],
  bold: false,
  italic: false,
});

const page = [
  line('Quarterly report', 760, 22),
  line('The garden club met four times this', 720),
  line('quarter and planted forty trees.', 706),
  line('A new para-', 670),
  line('graph after a gap.', 656),
  line('• First point', 630),
  line('• Second point', 616),
  line('2) Numbered', 600),
];

describe('textexport', () => {
  it('finds the body size and heading levels', () => {
    expect(bodySize([page])).toBe(11);
    expect(headingLevel(22, 11)).toBe(1);
    expect(headingLevel(14, 11)).toBe(3);
    expect(headingLevel(11, 11)).toBe(0);
  });

  it('writes headings, paragraphs and lists in Markdown', () => {
    expect(exportText([page], { markdown: true })).toBe(
      [
        '# Quarterly report',
        '',
        'The garden club met four times this quarter and planted forty trees.',
        '',
        'A new paragraph after a gap.',
        '',
        '- First point',
        '- Second point',
        '2. Numbered',
        '',
      ].join('\n'),
    );
  });

  it('writes plain text without markup, pages apart', () => {
    const txt = exportText([[line('One', 700)], [line('Two', 700)]], { markdown: false });
    expect(txt).toBe('One\n\nTwo\n');
    expect(exportText([[line('One', 700)], [line('Two', 700)]], { markdown: true })).toContain('---');
  });
});
