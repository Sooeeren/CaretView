import { describe, expect, it } from 'vitest';
import type { FontInfo, TextRun } from '../pdf/protocol';
import { groupRuns, lineAt } from './textlines';

const FONT: FontInfo = {
  name: 'Helvetica', family: 'Helvetica', flags: 0, embedded: false,
  subset: false, bold: false, italic: false, serif: false, mono: false
};

let nextId = 0;
/** An unrotated run of `width` points starting at x, sitting on baseline y. */
function run(text: string, x: number, y: number, width: number, o: Partial<TextRun> = {}): TextRun {
  const fontSize = o.fontSize ?? 10;
  return {
    id: nextId++, text,
    bounds: { left: x, bottom: y - 2, right: x + width, top: y + fontSize * 0.7 },
    baseline: { x, y }, angle: 0, fontSize, font: FONT, color: [0, 0, 0],
    ...o
  };
}

describe('groupRuns', () => {
  it('joins two runs on one baseline with a gap under 0.6 em', () => {
    // 10 pt text, gap of 5 pt = 0.5 em; "Hello" ends at 150, "world" starts at 155.
    const a = run('Hello', 100, 700, 50);
    const b = run('world', 155, 700, 50);
    const lines = groupRuns([a, b]);
    expect(lines).toHaveLength(1);
    expect(lines[0].runIds).toEqual([a.id, b.id]);
    expect(lines[0].bounds.left).toBe(100);
    expect(lines[0].bounds.right).toBe(205);
  });

  it('shows fake-bold and shadow copies once but keeps every id to edit', () => {
    const a = run('Title', 72, 700, 50);
    const b = run('Title', 72.4, 700, 50); // fake bold: same text a hair to the right
    const c = run('Title', 72, 699.5, 50); // shadow below
    const [line] = groupRuns([a, b, c]);
    expect(line.text).toBe('Title');
    expect([...line.runIds].sort((p, q) => p - q)).toEqual([a.id, b.id, c.id]);
    expect(line.runTexts).toEqual(['Title', 'Title', 'Title']);
  });

  it('the same word further along is not a duplicate', () => {
    const a = run('la', 100, 700, 12);
    const b = run('la', 114, 700, 12);
    expect(groupRuns([a, b])[0].text).toBe('la la');
  });

  it('a gap of 1 em or more starts a new line', () => {
    const a = run('Hello', 100, 700, 50);
    const b = run('world', 160, 700, 50); // gap 10 pt = 1 em
    expect(groupRuns([a, b])).toHaveLength(2);
  });

  it('different font size or colour never joins', () => {
    const a = run('Hello', 100, 700, 50);
    const big = run('world', 152, 700, 50, { fontSize: 12 });
    const red = run('world', 152, 700, 50, { color: [255, 0, 0] });
    expect(groupRuns([a, big])).toHaveLength(2);
    expect(groupRuns([a, red])).toHaveLength(2);
  });

  it('baselines more than 20% of the size apart stay separate', () => {
    const a = run('Hello', 100, 700, 50);
    const near = run('world', 152, 701.9, 50); // 1.9 pt < 2 pt (20% of 10)
    const far = run('world', 152, 702.5, 50); // 2.5 pt > 2 pt
    expect(groupRuns([a, near])).toHaveLength(1);
    expect(groupRuns([a, far])).toHaveLength(2);
  });

  it('90 degree text groups along its own axis', () => {
    // Text reads upward: baseline x fixed at 300, y grows. Gap 4 pt = 0.4 em.
    const mk = (text: string, y0: number, len: number) =>
      run(text, 300, y0, 0, {
        angle: Math.PI / 2,
        bounds: { left: 292, right: 300 + 7, bottom: y0, top: y0 + len }
      });
    const a = mk('Up', 100, 30);
    const b = mk('ward', 134, 40);
    const lines = groupRuns([b, a]);
    expect(lines).toHaveLength(1);
    expect(lines[0].runIds).toEqual([a.id, b.id]);
    expect(lines[0].text).toBe('Up ward');
    expect(lines[0].bounds.top).toBe(174);
  });

  it('inserts a space where the gap is between 0.15 and 0.6 em and the text has none', () => {
    const a = run('Hello', 100, 700, 50);
    const spaced = run('world', 152, 700, 50); // 0.2 em
    const tight = run('world', 150.5, 700, 50); // 0.05 em
    const hasSpace = run(' world', 152, 700, 50);
    expect(groupRuns([a, spaced])[0].text).toBe('Hello world');
    expect(groupRuns([a, tight])[0].text).toBe('Helloworld');
    expect(groupRuns([a, hasSpace])[0].text).toBe('Hello world');
  });

  it('never infers a space between Chinese or Japanese runs, which have no word spaces', () => {
    // Chrome splits a Japanese line into two objects with a small gap; a made-up space is a
    // character the subset font lacks, so every reword of that line would be refused.
    const a = run('日', 100, 700, 50);
    const b = run('本語のテキスト', 152, 700, 50); // 0.2 em
    expect(groupRuns([a, b])[0].text).toBe('日本語のテキスト');
    // Latin next to CJK still gets one: a gap there is a real space.
    expect(groupRuns([run('PDF', 100, 700, 50), run('を編集', 152, 700, 50)])[0].text).toBe('PDF を編集');
  });

  it('keeps each run\'s own text, in runIds order, without the inferred spaces', () => {
    // The edit op checks each object's text exactly, so the joined line text won't do.
    const a = run('Hello', 100, 700, 50);
    const b = run('world', 152, 700, 50);
    const lines = groupRuns([b, a]);
    expect(lines[0].text).toBe('Hello world');
    expect(lines[0].runTexts).toEqual(['Hello', 'world']);
    expect(lines[0].runTexts).toHaveLength(lines[0].runIds.length);
  });

  it('groups 180 and 270 degree text along its own axis', () => {
    // 180 deg reads leftward: next run sits at smaller x. Gap 4 pt = 0.4 em.
    const a = run('Left', 300, 500, 0, { angle: Math.PI, bounds: { left: 270, right: 300, bottom: 498, top: 507 } });
    const b = run('ward', 266, 500, 0, { angle: Math.PI, bounds: { left: 226, right: 266 - 0, bottom: 498, top: 507 } });
    b.bounds.right = 266;
    const l180 = groupRuns([b, a]);
    expect(l180).toHaveLength(1);
    expect(l180[0].runIds).toEqual([a.id, b.id]);
    expect(l180[0].text).toBe('Left ward');
    // 270 deg reads downward: next run sits at smaller y.
    const c = run('Down', 300, 400, 0, { angle: -Math.PI / 2, bounds: { left: 293, right: 302, bottom: 370, top: 400 } });
    const d = run('ward', 300, 366, 0, { angle: -Math.PI / 2, bounds: { left: 293, right: 302, bottom: 326, top: 366 } });
    const l270 = groupRuns([d, c]);
    expect(l270).toHaveLength(1);
    expect(l270[0].runIds).toEqual([c.id, d.id]);
    expect(l270[0].text).toBe('Down ward');
  });

  it('treats +pi and -pi as the same direction', () => {
    const bounds = (l: number, r: number) => ({ left: l, right: r, bottom: 498, top: 507 });
    const a = run('Left', 300, 500, 0, { angle: Math.PI, bounds: bounds(270, 300) });
    const b = run('ward', 266, 500, 0, { angle: -Math.PI, bounds: bounds(226, 266) });
    expect(groupRuns([a, b])).toHaveLength(1);
  });

  it('joins overlapping and out-of-order runs (negative gap)', () => {
    const a = run('Hello', 100, 700, 50);
    const b = run('lo', 140, 700, 20); // overlaps a by 10 pt, gap -1 em
    const lines = groupRuns([b, a]);
    expect(lines).toHaveLength(1);
    expect(lines[0].runIds).toEqual([a.id, b.id]);
    expect(lines[0].bounds.right).toBe(160);
    expect(lines[0].text).toBe('Hellolo');
  });

  it('orders lines top to bottom and groups in reading order', () => {
    const low = run('low', 50, 100, 20);
    const high = run('high', 50, 700, 20);
    expect(groupRuns([low, high]).map((l) => l.text)).toEqual(['high', 'low']);
  });

  it('groups a page of 2000 runs quickly', () => {
    const runs: TextRun[] = [];
    for (let l = 0; l < 100; l++) for (let w = 0; w < 20; w++) runs.push(run('word', 50 + w * 28, 800 - l * 12, 24));
    const t = performance.now();
    const lines = groupRuns(runs);
    expect(performance.now() - t).toBeLessThan(50);
    expect(lines).toHaveLength(100);
  });
});

describe('lineAt', () => {
  it('finds the topmost line within slop', () => {
    const under = groupRuns([run('under', 100, 700, 50)])[0];
    const over = groupRuns([run('over', 120, 700, 50)])[0]; // later id, overlaps
    expect(lineAt([under, over], 130, 703)).toBe(over);
    expect(lineAt([under, over], 110, 703)).toBe(under);
    // 1.5 pt left of the bounds is inside the 2 pt slop; 3 pt is outside.
    expect(lineAt([under], 98.5, 703)).toBe(under);
    expect(lineAt([under], 97, 703)).toBeUndefined();
  });

  it('hit-tests rotated text in its own frame', () => {
    const r = run('Up', 300, 100, 0, {
      angle: Math.PI / 2,
      bounds: { left: 292, right: 307, bottom: 100, top: 130 }
    });
    const line = groupRuns([r])[0];
    expect(lineAt([line], 300, 115)).toBe(line);
    expect(lineAt([line], 300, 133)).toBeUndefined();
  });
});

describe('groupRuns: spaces between runs', () => {
  /** A run with an advance box `adv` wide from x, and an outline box inset by `bearing`. */
  function adv(text: string, x: number, width: number, bearing: number, o: Partial<TextRun> = {}): TextRun {
    return run(text, x + bearing, 700, width - 2 * bearing, {
      baseline: { x, y: 700 },
      advance: { left: x, bottom: 698, right: x + width, top: 708 },
      ...o,
    });
  }

  it('touching advance boxes are no space, however far apart the outlines', () => {
    // 10 pt text, outlines 3 pt (0.3 em) apart: the old rule read that as a space.
    const [l] = groupRuns([adv('Hel', 100, 15, 1.5), adv('lo', 115, 8, 1.5)]);
    expect(l.text).toBe('Hello');
  });

  it("a gap of half the font's own space or more is a space", () => {
    const o = { spaceWidth: 6 }; // Courier-like: a wide space
    expect(groupRuns([adv('a', 100, 6, 0, o), adv('b', 108, 6, 0, o)])[0].text).toBe('ab'); // 2 < 3
    expect(groupRuns([adv('a', 100, 6, 0, o), adv('b', 109.5, 6, 0, o)])[0].text).toBe('a b'); // 3.5 >= 3
  });

  it('without a known space width, an eighth of an em is the line', () => {
    expect(groupRuns([adv('a', 100, 6, 0), adv('b', 107, 6, 0)])[0].text).toBe('ab'); // 1 pt = 0.1 em
    expect(groupRuns([adv('a', 100, 6, 0), adv('b', 108, 6, 0)])[0].text).toBe('a b'); // 2 pt = 0.2 em
  });

  it('records where each run sits in the text, copies with their run', () => {
    const a = adv('Hello', 100, 25, 0, { spaceWidth: 2.8 });
    const copy = adv('Hello', 100.3, 25, 0, { spaceWidth: 2.8 });
    const b = adv('world', 128, 25, 0, { spaceWidth: 2.8 });
    const [l] = groupRuns([a, copy, b]);
    expect(l.text).toBe('Hello world');
    expect(l.parts.map((p) => [l.text.slice(p.start, p.end), p.runs.map((i) => l.runIds[i]).sort((x, y) => x - y)])).toEqual([
      ['Hello', [a.id, copy.id]],
      ['world', [b.id]],
    ]);
  });

  it('keeps faked bold and italic apart from upright text, and reports the look', () => {
    const plain = adv('plain', 100, 25, 0);
    const slanted = adv('slant', 126, 25, 0, { fakeItalic: true });
    const lines = groupRuns([plain, slanted]);
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => [l.text, l.bold, l.italic])).toEqual([
      ['plain', false, false],
      ['slant', false, true],
    ]);
    const bold = groupRuns([run('B', 100, 700, 8, { font: { ...FONT, bold: true } })])[0];
    expect(bold.bold).toBe(true);
  });
});
