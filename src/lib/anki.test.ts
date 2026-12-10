import { describe, expect, it } from 'vitest';
import { ankiFile } from './anki';

describe('ankiFile', () => {
  it('writes headers and one row per useful mark', () => {
    const out = ankiFile(
      [
        { quote: 'Light is a wave', note: 'Also a particle!', pageLabel: '3' },
        { quote: null, note: 'Check this table', pageLabel: 'iv' },
        { quote: null, note: '  ', pageLabel: '5' }, // nothing to learn: left out
      ],
      'Physics Notes.pdf',
    );
    const lines = out.trimEnd().split('\n');
    expect(lines.slice(0, 4)).toEqual(['#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags']);
    expect(lines[4]).toBe('Light is a wave\tAlso a particle!<br><small>Physics Notes, p. 3</small>\tPhysics_Notes');
    expect(lines[5]).toBe('Check this table\t<small>Physics Notes, p. iv</small>\tPhysics_Notes');
    expect(lines).toHaveLength(6);
  });

  it('keeps every row on one line with three fields', () => {
    const out = ankiFile([{ quote: 'a\tb\nc "d" <e> & f', note: '', pageLabel: '1' }], 'x.pdf');
    const row = out.trimEnd().split('\n')[4];
    expect(row.split('\t')).toHaveLength(3);
    expect(row.split('\t')[0]).toBe('a b<br>c &quot;d&quot; &lt;e&gt; &amp; f');
  });

  it('escapes a leading # so Anki does not read the row as a comment', () => {
    const out = ankiFile([{ quote: '#hashtag idea', note: '', pageLabel: '1' }], 'a.pdf');
    const row = out.trimEnd().split('\n')[4];
    expect(row.startsWith('&#35;hashtag idea\t')).toBe(true);
  });

  it('turns lone CR, U+2028 and U+0085 into <br> so no field splits its row', () => {
    const out = ankiFile([{ quote: 'a\rb c\u0085d', note: '', pageLabel: '1' }], 'a.pdf');
    expect(out.trimEnd().split('\n')).toHaveLength(5);
    expect(out).toContain('a<br>b<br>c<br>d');
  });
});
